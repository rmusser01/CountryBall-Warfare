import { getAppBasePath, withAppBasePath } from './LibraryApi';
import {
  parseServerMessage,
  REPLACED_CLOSE_REASON,
  type ClientMessage,
  type RoomStatePayload,
  type ServerMessage,
} from './Protocol';

declare const __BUILD_ID__: string | undefined;

export const CLIENT_BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';
export const NET_SESSION_STORAGE_KEY = 'cbw_net_session_v1';
const NET_SEAT_STORAGE_KEY = 'cbw_net_seat_v1';
/** A seat kept longer than this belongs to a match that is long over. */
const SEAT_MAX_AGE_MS = 2 * 3600_000;
export const CONNECT_TIMEOUT_MS = 5_000;
export const PING_INTERVAL_MS = 5_000;
export const CONNECT_TIMEOUT_ERROR =
  "Could not reach multiplayer server. Start with 'npm run dev:mp' or 'npm start'.";

const DEFAULT_RECONNECT_BACKOFF_MS: readonly number[] = [1_000, 2_000, 4_000, 5_000];
const WS_OPEN_STATE = 1;

const TERMINAL_RECONNECT_ERROR_CODES = new Set<string>([
  'KICKED',
  'INVALID_TOKEN',
  'ROOM_NOT_FOUND',
  'SESSION_EXPIRED',
  'ROOM_CLOSED',
  'VERSION_MISMATCH',
  'WATCH_UNAVAILABLE',
]);

export interface SavedNetSession {
  roomCode: string;
  reconnectToken: string;
  playerName: string;
  serverUrl?: string;
}

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface NetworkClientCallbacks {
  onSessionAssigned?: (msg: Extract<ServerMessage, { type: 'session_assigned' }>) => void;
  onRoomState?: (state: RoomStatePayload) => void;
  onMatchInit?: (msg: Extract<ServerMessage, { type: 'match_init' }>) => void;
  onMatchTick?: (msg: Extract<ServerMessage, { type: 'match_tick' }>) => void;
  onNotice?: (text: string, level: 'info' | 'warn') => void;
  onError?: (code: string, message: string) => void;
  onConnectionStateChange?: (state: ConnectionState) => void;
}

export interface WebSocketLike {
  readonly readyState: number;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface NetworkClientOptions {
  webSocketFactory?: (url: string) => WebSocketLike;
  storage?: StorageLike | null;
  /** Outlives the tab, so a new one can take back a seat in a running match. */
  seatStorage?: StorageLike | null;
  connectTimeoutMs?: number;
  pingIntervalMs?: number;
  reconnectBackoffMs?: readonly number[];
  now?: () => number;
}

export function resolveDefaultServerUrl(basePath: string = getAppBasePath()): string {
  if (typeof window !== 'undefined' && window.location && window.location.host) {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}${withAppBasePath('/ws', basePath)}`;
  }
  return 'ws://127.0.0.1:8787/ws';
}

function normalizeServerUrl(serverUrl?: string): string {
  if (!serverUrl || serverUrl.trim().length === 0) {
    return resolveDefaultServerUrl();
  }
  const trimmed = serverUrl.trim();
  if (trimmed.startsWith('ws://') || trimmed.startsWith('wss://')) {
    return trimmed;
  }
  if (trimmed.startsWith('http://')) {
    return `ws://${trimmed.slice('http://'.length)}`;
  }
  if (trimmed.startsWith('https://')) {
    return `wss://${trimmed.slice('https://'.length)}`;
  }
  return trimmed.includes('/') ? `ws://${trimmed}` : `ws://${trimmed}/ws`;
}

function getBrowserStorage(kind: 'sessionStorage' | 'localStorage'): StorageLike | null {
  try {
    if (typeof globalThis[kind] !== 'undefined') {
      return globalThis[kind];
    }
  } catch {
    // Ignore restricted browser storage environments
  }
  return null;
}

function defaultWebSocketFactory(url: string): WebSocketLike {
  return new WebSocket(url) as unknown as WebSocketLike;
}

/**
 * Browser WebSocket client with 5s connect timeout, RTT heartbeat,
 * `sessionStorage` reconnect token persistence, and capped exponential backoff
 * (`1s -> 2s -> 4s -> 5s`) for unexpected mid-match drops.
 */
export class NetworkClient {
  private readonly callbacks: NetworkClientCallbacks;
  private readonly webSocketFactory: (url: string) => WebSocketLike;
  private readonly storage: StorageLike | null;
  private readonly seatStorage: StorageLike | null;
  private readonly connectTimeoutMs: number;
  private readonly pingIntervalMs: number;
  private readonly reconnectBackoffMs: readonly number[];
  private readonly now: () => number;

  private ws: WebSocketLike | null = null;
  private connectionState: ConnectionState = 'disconnected';
  private currentServerUrl: string | undefined;
  private pingMs: number | null = null;
  private localPlayerId: string | null = null;
  private roomCode: string | null = null;
  private roomState: RoomStatePayload | null = null;
  private lastPlayerName = 'Player';
  /** The seat asked for by the last join, if any. */
  private joinToken: string | undefined;

  private connectTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private pingIntervalId: ReturnType<typeof setInterval> | null = null;
  private reconnectTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;

  private intentionalDisconnect = false;
  private suppressAutoReconnect = false;
  private disposed = false;
  private rejectPendingConnect: ((reason: Error) => void) | null = null;

  constructor(callbacks: NetworkClientCallbacks = {}, options: NetworkClientOptions = {}) {
    this.callbacks = callbacks;
    this.webSocketFactory = options.webSocketFactory ?? defaultWebSocketFactory;
    this.storage = options.storage !== undefined ? options.storage : getBrowserStorage('sessionStorage');
    this.seatStorage = options.seatStorage !== undefined ? options.seatStorage : getBrowserStorage('localStorage');
    this.connectTimeoutMs = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    this.pingIntervalMs = options.pingIntervalMs ?? PING_INTERVAL_MS;
    this.reconnectBackoffMs =
      options.reconnectBackoffMs && options.reconnectBackoffMs.length > 0
        ? options.reconnectBackoffMs
        : DEFAULT_RECONNECT_BACKOFF_MS;
    this.now = options.now ?? (() => Date.now());
  }

  connect(serverUrl?: string): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new Error('NetworkClient has been disposed'));
    }

    this.clearReconnectTimer();
    this.intentionalDisconnect = false;
    this.suppressAutoReconnect = false;
    this.reconnectAttempt = 0;

    const normalizedUrl = normalizeServerUrl(serverUrl);
    this.currentServerUrl = serverUrl && serverUrl.trim().length > 0 ? normalizedUrl : undefined;

    return this.openSocket(normalizedUrl, false);
  }

  disconnect(intentional = true): void {
    this.clearConnectTimeout();
    this.clearPingInterval();
    this.clearReconnectTimer();

    if (intentional) {
      this.intentionalDisconnect = true;
      this.suppressAutoReconnect = true;
    }

    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close(1000, 'client disconnect');
      } catch {
        // Ignore close errors on already-closed sockets
      }
    }

    this.cancelPendingConnect(new Error('Connection cancelled'));
    this.setConnectionState('disconnected');
  }

  send(msg: ClientMessage): boolean {
    if (msg.type === 'create_room' || msg.type === 'join_room') {
      this.lastPlayerName = msg.playerName;
      this.joinToken = msg.type === 'join_room' ? msg.reconnectToken : undefined;
    } else if (msg.type === 'leave_room') {
      this.suppressAutoReconnect = true;
      this.clearReconnectTimer();
      this.clearSavedSession();
      this.roomState = null;
      this.roomCode = null;
    }

    if (!this.isConnected() || !this.ws) {
      return false;
    }

    try {
      // A custom server is built separately, so "reload the page" could never fix a mismatch there:
      // it gets the 'dev' wildcard (never refused), while a frame with no buildId is always refused.
      const frame =
        msg.type === 'create_room' || msg.type === 'join_room'
          ? { ...msg, buildId: this.currentServerUrl === undefined ? CLIENT_BUILD_ID : 'dev' }
          : msg;
      this.ws.send(JSON.stringify(frame));
      return true;
    } catch {
      return false;
    }
  }

  isConnected(): boolean {
    return (
      this.connectionState === 'connected' &&
      this.ws !== null &&
      this.ws.readyState === WS_OPEN_STATE
    );
  }

  getConnectionState(): ConnectionState {
    return this.connectionState;
  }

  getPingMs(): number | null {
    return this.pingMs;
  }

  getLocalPlayerId(): string | null {
    return this.localPlayerId;
  }

  getRoomCode(): string | null {
    return this.roomCode;
  }

  getRoomState(): RoomStatePayload | null {
    return this.roomState;
  }

  /** This tab's own seat. */
  getSavedSession(): SavedNetSession | null {
    return this.readSession(this.storage, NET_SESSION_STORAGE_KEY);
  }

  /** This tab's own seat, or else the one a closed tab of this browser had in a running match. */
  getLastSeat(): SavedNetSession | null {
    return this.getSavedSession() ?? this.readSession(this.seatStorage, NET_SEAT_STORAGE_KEY);
  }

  private readSession(storage: StorageLike | null, key: string): SavedNetSession | null {
    if (!storage) return null;
    try {
      const raw = storage.getItem(key);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return null;
      }
      const rec = parsed as Record<string, unknown>;
      if (
        typeof rec.roomCode !== 'string' ||
        rec.roomCode.length === 0 ||
        typeof rec.reconnectToken !== 'string' ||
        rec.reconnectToken.length === 0 ||
        typeof rec.playerName !== 'string' ||
        rec.playerName.length === 0
      ) {
        return null;
      }
      if (rec.serverUrl !== undefined && typeof rec.serverUrl !== 'string') {
        return null;
      }
      if (typeof rec.savedAt === 'number' && Date.now() - rec.savedAt > SEAT_MAX_AGE_MS) return null;
      return rec.serverUrl !== undefined
        ? {
            roomCode: rec.roomCode,
            reconnectToken: rec.reconnectToken,
            playerName: rec.playerName,
            serverUrl: rec.serverUrl,
          }
        : {
            roomCode: rec.roomCode,
            reconnectToken: rec.reconnectToken,
            playerName: rec.playerName,
          };
    } catch {
      return null;
    }
  }

  clearSavedSession(): void {
    this.dropKeptSeat(this.getSavedSession()?.reconnectToken);
    this.dropKeptSeat(this.joinToken);
    try {
      this.storage?.removeItem(NET_SESSION_STORAGE_KEY);
    } catch {
      // Ignore storage failures
    }
  }

  /** Call as the tab closes: leaves its seat in a running match to the next tab of this browser. */
  keepSeat(): void {
    const room = this.roomState;
    const seat = this.getSavedSession();
    if (!seat || room?.status !== 'PLAYING' || !this.canAutoReconnect()) return;
    if (room.players.find((p) => p.playerId === this.localPlayerId)?.watching) return;
    try {
      this.seatStorage?.setItem(NET_SEAT_STORAGE_KEY, JSON.stringify({ ...seat, savedAt: Date.now() }));
    } catch {
      // Ignore storage quota or security errors
    }
  }

  /** Only that seat: another room's may still be waiting for its player. */
  private dropKeptSeat(token: string | undefined): void {
    if (!token || this.readSession(this.seatStorage, NET_SEAT_STORAGE_KEY)?.reconnectToken !== token) return;
    try {
      this.seatStorage?.removeItem(NET_SEAT_STORAGE_KEY);
    } catch {
      // Ignore storage failures
    }
  }

  dispose(): void {
    this.disposed = true;
    this.disconnect(true);
    this.roomState = null;
    this.roomCode = null;
    this.localPlayerId = null;
    this.pingMs = null;
  }

  private saveSession(session: SavedNetSession): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(NET_SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // Ignore storage quota or security errors
    }
  }

  private setConnectionState(next: ConnectionState): void {
    if (this.connectionState === next) return;
    this.connectionState = next;
    this.callbacks.onConnectionStateChange?.(next);
  }

  private clearConnectTimeout(): void {
    if (this.connectTimeoutId !== null) {
      clearTimeout(this.connectTimeoutId);
      this.connectTimeoutId = null;
    }
  }

  private clearPingInterval(): void {
    if (this.pingIntervalId !== null) {
      clearInterval(this.pingIntervalId);
      this.pingIntervalId = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimeoutId !== null) {
      clearTimeout(this.reconnectTimeoutId);
      this.reconnectTimeoutId = null;
    }
  }

  private startPingLoop(): void {
    this.clearPingInterval();
    this.pingIntervalId = setInterval(() => {
      if (this.isConnected()) {
        this.send({ type: 'ping', clientTime: this.now() });
      }
    }, this.pingIntervalMs);
  }

  private cancelPendingConnect(reason: Error): void {
    const rejectPending = this.rejectPendingConnect;
    if (rejectPending) {
      this.rejectPendingConnect = null;
      rejectPending(reason);
    }
  }

  private openSocket(url: string, isAutoReconnect: boolean): Promise<void> {
    this.clearConnectTimeout();
    this.clearPingInterval();
    this.cancelPendingConnect(new Error('Connection superseded'));

    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      prev.onopen = null;
      prev.onmessage = null;
      prev.onerror = null;
      prev.onclose = null;
      try {
        prev.close();
      } catch {
        // Ignore close errors
      }
    }

    this.setConnectionState(isAutoReconnect ? 'reconnecting' : 'connecting');

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let opened = false;
      let socket: WebSocketLike;

      const cancelSelf = (reason: Error) => {
        if (settled) return;
        settled = true;
        if (this.rejectPendingConnect === cancelSelf) {
          this.rejectPendingConnect = null;
        }
        reject(reason);
      };

      const finishResolve = () => {
        if (settled) return;
        settled = true;
        if (this.rejectPendingConnect === cancelSelf) {
          this.rejectPendingConnect = null;
        }
        resolve();
      };

      const finishReject = (code: string, message: string) => {
        if (settled) return;
        settled = true;
        if (this.rejectPendingConnect === cancelSelf) {
          this.rejectPendingConnect = null;
        }
        this.clearConnectTimeout();
        if (!isAutoReconnect) {
          this.callbacks.onError?.(code, message);
        }
        reject(new Error(message));
      };

      this.rejectPendingConnect = cancelSelf;

      try {
        socket = this.webSocketFactory(url);
      } catch {
        this.setConnectionState('disconnected');
        finishReject('CONNECT_ERROR', CONNECT_TIMEOUT_ERROR);
        return;
      }

      this.ws = socket;

      this.connectTimeoutId = setTimeout(() => {
        if (this.ws !== socket || opened) return;
        this.ws = null;
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        try {
          socket.close();
        } catch {
          // Ignore close errors
        }

        if (isAutoReconnect && this.canAutoReconnect()) {
          this.scheduleAutoReconnect();
          finishResolve();
          return;
        }

        this.setConnectionState('disconnected');
        finishReject('CONNECT_TIMEOUT', CONNECT_TIMEOUT_ERROR);
      }, this.connectTimeoutMs);

      socket.onopen = () => {
        if (this.ws !== socket || this.disposed) return;
        opened = true;
        this.clearConnectTimeout();
        this.reconnectAttempt = 0;
        this.setConnectionState('connected');
        this.startPingLoop();

        if (isAutoReconnect) {
          const saved = this.getSavedSession();
          if (saved) {
            this.send({
              type: 'join_room',
              roomCode: saved.roomCode,
              playerName: saved.playerName,
              reconnectToken: saved.reconnectToken,
            });
          }
        }

        this.send({ type: 'ping', clientTime: this.now() });
        finishResolve();
      };

      socket.onmessage = (event) => {
        if (this.ws !== socket || this.disposed) return;
        if (typeof event.data !== 'string') return;
        const parsed = parseServerMessage(event.data);
        if (!parsed.ok) return;
        this.handleServerMessage(parsed.msg);
      };

      socket.onerror = () => {
        // Browser WebSocket always follows onerror with onclose; keep handling unified in onclose.
      };

      socket.onclose = (event) => {
        if (this.ws !== socket) return;
        // Another tab took this seat over: reconnecting would only take it back and forth
        if (event?.reason === REPLACED_CLOSE_REASON) this.suppressAutoReconnect = true;
        this.ws = null;
        this.clearConnectTimeout();
        this.clearPingInterval();

        if (!opened && !isAutoReconnect) {
          this.setConnectionState('disconnected');
          finishReject('CONNECT_FAILED', CONNECT_TIMEOUT_ERROR);
          return;
        }

        if (this.canAutoReconnect()) {
          finishResolve();
          this.scheduleAutoReconnect();
          return;
        }

        this.setConnectionState('disconnected');
        finishResolve();
      };
    });
  }

  private canAutoReconnect(): boolean {
    return (
      !this.disposed &&
      !this.intentionalDisconnect &&
      !this.suppressAutoReconnect &&
      (this.roomState?.status === 'PLAYING' || this.roomState?.status === 'MATCH_OVER') &&
      this.getSavedSession() !== null
    );
  }

  private scheduleAutoReconnect(): void {
    if (!this.canAutoReconnect()) {
      this.setConnectionState('disconnected');
      return;
    }

    this.clearReconnectTimer();
    const delayIdx = Math.min(this.reconnectAttempt, this.reconnectBackoffMs.length - 1);
    const delayMs = this.reconnectBackoffMs[delayIdx];
    this.reconnectAttempt++;
    this.setConnectionState('reconnecting');

    this.reconnectTimeoutId = setTimeout(() => {
      this.reconnectTimeoutId = null;
      if (!this.canAutoReconnect()) {
        this.setConnectionState('disconnected');
        return;
      }
      const saved = this.getSavedSession();
      const targetUrl = normalizeServerUrl(this.currentServerUrl ?? saved?.serverUrl);
      void this.openSocket(targetUrl, true).catch(() => {
        // Handled inside openSocket / onclose
      });
    }, delayMs);
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'pong': {
        this.pingMs = Math.max(0, Math.round(this.now() - msg.clientTime));
        break;
      }

      case 'session_assigned': {
        this.roomCode = msg.roomCode;
        this.localPlayerId = msg.playerId;
        this.suppressAutoReconnect = false;
        this.saveSession(
          this.currentServerUrl !== undefined
            ? {
                roomCode: msg.roomCode,
                reconnectToken: msg.reconnectToken,
                playerName: this.lastPlayerName,
                serverUrl: this.currentServerUrl,
              }
            : {
                roomCode: msg.roomCode,
                reconnectToken: msg.reconnectToken,
                playerName: this.lastPlayerName,
              },
        );
        this.dropKeptSeat(msg.reconnectToken); // taken again
        this.callbacks.onSessionAssigned?.(msg);
        break;
      }

      case 'room_state': {
        this.roomCode = msg.roomCode;
        this.roomState = msg;
        if (this.localPlayerId) {
          const me = msg.players.find((p) => p.playerId === this.localPlayerId);
          if (me) {
            this.lastPlayerName = me.name;
          }
        }
        this.callbacks.onRoomState?.(msg);
        break;
      }

      case 'match_init': {
        this.callbacks.onMatchInit?.(msg);
        break;
      }

      case 'match_tick': {
        this.callbacks.onMatchTick?.(msg);
        break;
      }

      case 'notice': {
        this.callbacks.onNotice?.(msg.text, msg.level);
        break;
      }

      case 'error': {
        if (TERMINAL_RECONNECT_ERROR_CODES.has(msg.code)) {
          this.suppressAutoReconnect = true;
          this.clearReconnectTimer();
          this.clearSavedSession();
          this.disconnect(true);
        }
        this.callbacks.onError?.(msg.code, msg.message);
        break;
      }
    }
  }
}
