import crypto from 'node:crypto';
import WebSocket, { type RawData, type WebSocketServer } from 'ws';
import {
  isBuildMismatch,
  MAX_WS_PAYLOAD_BYTES,
  parseClientMessage,
  REPLACED_CLOSE_REASON,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  VERSION_MISMATCH_MESSAGE,
  type ServerMessage,
} from '../src/net/Protocol';
import { GameRoom } from './GameRoom';
import type { SavedTeam } from '../src/net/TeamLibraryFormat';
import type { CustomCountry } from '../src/sim/game/Types';

export const MATCH_LOST_TO_UPDATE_MESSAGE =
  'The game was updated and your match is over. Reload the page to keep playing.';

const DEFAULT_MAX_ROOMS = 32;
const DEFAULT_GRACE_MS = 60_000;
const DEFAULT_HEARTBEAT_MS = 5_000;
const DEFAULT_IDLE_LOBBY_MS = 60_000;
const DEFAULT_FINISHED_ROOM_MS = 600_000;

const TOKEN_BUCKET_BURST = 60;
const TOKEN_BUCKET_REFILL_PER_SEC = 35;
const FAILED_JOIN_WINDOW_MS = 60_000;
const MAX_FAILED_JOINS_PER_MIN = 10;

export interface RoomManagerOptions {
  maxRooms?: number;
  graceMs?: number;
  heartbeatMs?: number;
  idleLobbyMs?: number;
  finishedRoomMs?: number;
  /** Build the served client came from; `'dev'` accepts any. */
  buildId?: string;
  loadLibraryTeam?: (id: string) => Promise<SavedTeam | null>;
  loadLibraryCountry?: (id: string) => Promise<CustomCountry | null>;
}

interface SocketSession {
  ws: WebSocket;
  roomCode: string | null;
  playerId: string | null;
  lastPongAt: number;
  tokens: number;
  lastTokenRefillAt: number;
  failedJoinTimestamps: number[];
}

function sendJson(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // Ignore transient send errors
  }
}

function rawDataByteLength(data: RawData): number {
  if (typeof data === 'string') {
    return Buffer.byteLength(data, 'utf8');
  }
  if (Buffer.isBuffer(data)) {
    return data.byteLength;
  }
  if (Array.isArray(data)) {
    let total = 0;
    for (const buf of data) total += buf.byteLength;
    return total;
  }
  return data.byteLength;
}

function rawDataToString(data: RawData): string {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

/**
 * Manages active `GameRoom` instances, 6-character cryptographic room codes,
 * connection heartbeats, per-socket token-bucket rate limiting, and failed-join caps.
 */
export class RoomManager {
  private readonly maxRooms: number;
  private readonly graceMs: number;
  private readonly heartbeatMs: number;
  private readonly idleLobbyMs: number;
  private readonly finishedRoomMs: number;
  private readonly buildId: string;
  private readonly loadLibraryTeam?: (id: string) => Promise<SavedTeam | null>;
  private readonly loadLibraryCountry?: (id: string) => Promise<CustomCountry | null>;

  private readonly rooms = new Map<string, GameRoom>();
  private readonly sessions = new Map<WebSocket, SocketSession>();
  private heartbeatInterval: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  constructor(options: RoomManagerOptions = {}) {
    this.maxRooms = options.maxRooms ?? DEFAULT_MAX_ROOMS;
    this.graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
    this.heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.idleLobbyMs = options.idleLobbyMs ?? DEFAULT_IDLE_LOBBY_MS;
    this.finishedRoomMs = options.finishedRoomMs ?? DEFAULT_FINISHED_ROOM_MS;
    this.buildId = options.buildId ?? 'dev';
    this.loadLibraryTeam = options.loadLibraryTeam;
    this.loadLibraryCountry = options.loadLibraryCountry;

    this.heartbeatInterval = setInterval(() => {
      this.runHeartbeat();
    }, this.heartbeatMs);
  }

  /** Attaches connection handling to a `WebSocketServer`. */
  attach(wss: WebSocketServer): void {
    wss.on('connection', (ws: WebSocket) => {
      this.handleConnection(ws);
    });
  }

  /** Registers an incoming WebSocket connection. */
  handleConnection(ws: WebSocket): void {
    if (this.disposed) {
      ws.close(1001, 'server shutting down');
      return;
    }

    const now = Date.now();
    const session: SocketSession = {
      ws,
      roomCode: null,
      playerId: null,
      lastPongAt: now,
      tokens: TOKEN_BUCKET_BURST,
      lastTokenRefillAt: now,
      failedJoinTimestamps: [],
    };
    this.sessions.set(ws, session);

    ws.on('pong', () => {
      session.lastPongAt = Date.now();
    });

    ws.on('message', (data: RawData) => {
      this.handleRawMessage(session, data);
    });

    ws.on('close', () => {
      this.handleClose(session);
    });

    ws.on('error', () => {
      // Errors are followed by close; prevent unhandled error crashes
    });
  }

  getRoom(roomCode: string): GameRoom | undefined {
    return this.rooms.get(roomCode);
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  /** Matches being played right now: what a restart would cut off. */
  getLiveMatchCount(): number {
    let count = 0;
    for (const room of this.rooms.values()) {
      if (room.getStatus() === 'PLAYING') count++;
    }
    return count;
  }

  /** Shows `text` to every connected player, in a match or a lobby. */
  announce(text: string): void {
    for (const room of this.rooms.values()) {
      room.broadcastNotice(text, 'warn');
    }
  }

  /** Tears down heartbeat timer, all active rooms, and all client sockets. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.heartbeatInterval !== null) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }

    for (const room of Array.from(this.rooms.values())) {
      room.close();
    }
    this.rooms.clear();

    for (const session of Array.from(this.sessions.values())) {
      try {
        session.ws.terminate();
      } catch {
        // Ignore
      }
    }
    this.sessions.clear();
  }

  private handleRawMessage(session: SocketSession, data: RawData): void {
    if (this.disposed) return;

    if (rawDataByteLength(data) > MAX_WS_PAYLOAD_BYTES) {
      sendJson(session.ws, {
        type: 'error',
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Message exceeds maximum payload size.',
      });
      return;
    }

    if (!this.consumeRateToken(session)) {
      sendJson(session.ws, {
        type: 'error',
        code: 'RATE_LIMITED',
        message: 'Too many messages sent too quickly.',
      });
      return;
    }

    const raw = rawDataToString(data);
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) {
      sendJson(session.ws, {
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: parsed.error,
      });
      return;
    }

    const msg = parsed.msg;
    session.lastPongAt = Date.now();

    if (msg.type === 'ping') {
      sendJson(session.ws, { type: 'pong', clientTime: msg.clientTime });
      return;
    }

    // Before any room lookup, so a reconnect after a deploy says this rather than ROOM_NOT_FOUND.
    if (
      (msg.type === 'create_room' || msg.type === 'join_room') &&
      isBuildMismatch(msg.buildId, this.buildId)
    ) {
      // A rejoin after a deploy: the room went with the old server, so say that too.
      const lostMatch =
        msg.type === 'join_room' && msg.reconnectToken !== undefined && !this.rooms.has(msg.roomCode);
      sendJson(session.ws, {
        type: 'error',
        code: 'VERSION_MISMATCH',
        message: lostMatch ? MATCH_LOST_TO_UPDATE_MESSAGE : VERSION_MISMATCH_MESSAGE,
      });
      return;
    }

    if (msg.type === 'create_room') {
      this.handleCreateRoom(session, msg.playerName);
      return;
    }

    if (msg.type === 'join_room') {
      this.handleJoinRoom(session, msg.roomCode, msg.playerName, msg.reconnectToken, msg.watch);
      return;
    }

    if (session.roomCode === null || session.playerId === null) {
      sendJson(session.ws, {
        type: 'error',
        code: 'NOT_IN_ROOM',
        message: 'You must create or join a room first.',
      });
      return;
    }

    const room = this.rooms.get(session.roomCode);
    if (!room || room.isClosed()) {
      session.roomCode = null;
      session.playerId = null;
      sendJson(session.ws, {
        type: 'error',
        code: 'ROOM_CLOSED',
        message: 'Room is no longer active.',
      });
      return;
    }

    if (msg.type === 'leave_room') {
      const pid = session.playerId;
      session.roomCode = null;
      session.playerId = null;
      room.handleMessage(pid, msg);
      return;
    }

    room.handleMessage(session.playerId, msg);
  }

  private handleCreateRoom(session: SocketSession, playerName: string): void {
    if (session.roomCode !== null && session.playerId !== null) {
      const existing = this.rooms.get(session.roomCode);
      if (existing && !existing.isClosed()) {
        sendJson(session.ws, {
          type: 'error',
          code: 'ALREADY_IN_ROOM',
          message: 'Leave your current room before creating a new one.',
        });
        return;
      }
      session.roomCode = null;
      session.playerId = null;
    }

    if (this.rooms.size >= this.maxRooms) {
      sendJson(session.ws, {
        type: 'error',
        code: 'SERVER_FULL',
        message: 'Maximum active rooms reached. Try again later.',
      });
      return;
    }

    const roomCode = this.generateUniqueRoomCode();
    if (!roomCode) {
      sendJson(session.ws, {
        type: 'error',
        code: 'SERVER_FULL',
        message: 'Unable to allocate room code.',
      });
      return;
    }

    const room = new GameRoom({
      roomCode,
      graceMs: this.graceMs,
      idleLobbyMs: this.idleLobbyMs,
      finishedRoomMs: this.finishedRoomMs,
      loadLibraryTeam: this.loadLibraryTeam,
      loadLibraryCountry: this.loadLibraryCountry,
      onClose: (code) => {
        this.rooms.delete(code);
      },
    });
    this.rooms.set(roomCode, room);

    const playerId = room.addHostPlayer(session.ws, playerName);
    session.roomCode = roomCode;
    session.playerId = playerId;
  }

  private handleJoinRoom(
    session: SocketSession,
    roomCode: string,
    playerName: string,
    reconnectToken?: string,
    watch?: boolean,
  ): void {
    if (this.isJoinRateLimited(session)) {
      sendJson(session.ws, {
        type: 'error',
        code: 'RATE_LIMITED',
        message: 'Too many failed join attempts. Please wait a minute.',
      });
      return;
    }

    if (session.roomCode !== null && session.playerId !== null) {
      const existing = this.rooms.get(session.roomCode);
      if (existing && !existing.isClosed()) {
        sendJson(session.ws, {
          type: 'error',
          code: 'ALREADY_IN_ROOM',
          message: 'Leave your current room before joining another.',
        });
        return;
      }
      session.roomCode = null;
      session.playerId = null;
    }

    const room = this.rooms.get(roomCode);
    if (!room || room.isClosed()) {
      this.recordFailedJoin(session);
      sendJson(session.ws, {
        type: 'error',
        code: 'ROOM_NOT_FOUND',
        message: reconnectToken
          ? 'That match is over: the server restarted or the room closed.'
          : `Room ${roomCode} was not found.`,
      });
      return;
    }

    const result = room.joinPlayer(session.ws, playerName, reconnectToken, watch);
    if (!result.ok) {
      this.recordFailedJoin(session);
      sendJson(session.ws, {
        type: 'error',
        code: result.code,
        message: result.message,
      });
      return;
    }

    // watching sends a whole map, so it counts against the same per-minute limit as a failed join
    if (result.watching) this.recordFailedJoin(session);

    if (result.replacedSocket) {
      const oldSession = this.sessions.get(result.replacedSocket);
      if (oldSession) {
        oldSession.roomCode = null;
        oldSession.playerId = null;
      }
      try {
        result.replacedSocket.close(1000, REPLACED_CLOSE_REASON);
      } catch {
        // Ignore
      }
    }

    session.roomCode = roomCode;
    session.playerId = result.playerId;
  }

  private handleClose(session: SocketSession): void {
    this.sessions.delete(session.ws);
    if (session.roomCode !== null && session.playerId !== null) {
      const room = this.rooms.get(session.roomCode);
      if (room && !room.isClosed()) {
        room.handleSocketClose(session.playerId, session.ws);
      }
    }
    session.roomCode = null;
    session.playerId = null;
  }

  private consumeRateToken(session: SocketSession): boolean {
    const now = Date.now();
    const elapsedSec = Math.max(0, (now - session.lastTokenRefillAt) / 1000);
    session.tokens = Math.min(
      TOKEN_BUCKET_BURST,
      session.tokens + elapsedSec * TOKEN_BUCKET_REFILL_PER_SEC,
    );
    session.lastTokenRefillAt = now;
    if (session.tokens < 1) {
      return false;
    }
    session.tokens -= 1;
    return true;
  }

  private isJoinRateLimited(session: SocketSession): boolean {
    const cutoff = Date.now() - FAILED_JOIN_WINDOW_MS;
    while (session.failedJoinTimestamps.length > 0 && session.failedJoinTimestamps[0] < cutoff) {
      session.failedJoinTimestamps.shift();
    }
    return session.failedJoinTimestamps.length >= MAX_FAILED_JOINS_PER_MIN;
  }

  private recordFailedJoin(session: SocketSession): void {
    const now = Date.now();
    session.failedJoinTimestamps.push(now);
    const cutoff = now - FAILED_JOIN_WINDOW_MS;
    while (session.failedJoinTimestamps.length > 0 && session.failedJoinTimestamps[0] < cutoff) {
      session.failedJoinTimestamps.shift();
    }
  }

  private runHeartbeat(): void {
    const now = Date.now();
    const deadCutoff = 3 * this.heartbeatMs;

    for (const session of Array.from(this.sessions.values())) {
      if (now - session.lastPongAt >= deadCutoff) {
        try {
          session.ws.terminate();
        } catch {
          // Ignore
        }
        continue;
      }

      if (session.ws.readyState === WebSocket.OPEN) {
        try {
          session.ws.ping();
        } catch {
          // Ignore
        }
      }
    }
  }

  private generateUniqueRoomCode(): string | null {
    const alphabetLen = ROOM_CODE_ALPHABET.length; // 32 (power of 2 -> unbiased with & 31)
    for (let attempt = 0; attempt < 64; attempt++) {
      const bytes = crypto.randomBytes(ROOM_CODE_LENGTH);
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        code += ROOM_CODE_ALPHABET[bytes[i] % alphabetLen];
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    return null;
  }
}
