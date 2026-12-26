import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  closeAfterWarning,
  createGameServer,
  readBuildId,
  type GameServerHandle,
} from '../../server/index';
import { MATCH_LOST_TO_UPDATE_MESSAGE } from '../../server/RoomManager';
import {
  decodeBase64,
  decodeVoxelsRle,
  serializeCustomMap,
} from '../../src/sim/editor/CustomMapFormat';
import {
  VoxelMaterial,
  type CustomSpawnPin,
  type SimEvent,
} from '../../src/sim/game/Types';
import type { MatchEngine } from '../../src/sim/game/MatchEngine';
import { WEAPONS } from '../../src/sim/game/Weapons';
import { RemoteMatchView } from '../../src/net/RemoteMatchView';
import { getBoardPreset, seaOf } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { groundWithoutAnchor } from '../../src/sim/voxel/RopeAnchors';
import { drawStripTerrain, generateStrip } from '../../src/sim/voxel/StripGenerator';
import {
  parseServerMessage,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  VERSION_MISMATCH_MESSAGE,
  type ClientMessage,
  type FilteredMatchSnapshot,
  type RoomStatePayload,
  type ServerMessage,
} from '../../src/net/Protocol';

type TestServerHandle = GameServerHandle;

class TestWsClient {
  readonly ws: WebSocket;
  readonly messages: ServerMessage[] = [];
  readonly rawFrames: string[] = [];
  closed = false;
  closeCode: number | null = null;
  private waiters: Array<{
    predicate: (msg: ServerMessage) => boolean;
    resolve: (msg: ServerMessage) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data) => {
      const raw = typeof data === 'string' ? data : data.toString('utf8');
      this.rawFrames.push(raw);
      const parsed = parseServerMessage(raw);
      if (!parsed.ok) {
        throw new Error(`Server sent invalid message: ${parsed.error} -> ${raw.slice(0, 200)}`);
      }
      const msg = parsed.msg;
      this.messages.push(msg);

      for (let i = this.waiters.length - 1; i >= 0; i--) {
        const w = this.waiters[i];
        if (w.predicate(msg)) {
          clearTimeout(w.timer);
          this.waiters.splice(i, 1);
          w.resolve(msg);
        }
      }
    });

    ws.on('close', (code) => {
      this.closed = true;
      this.closeCode = code;
    });
  }

  static connect(port: number): Promise<TestWsClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const client = new TestWsClient(ws);
      ws.once('open', () => resolve(client));
      ws.once('error', (err) => reject(err));
    });
  }

  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  waitFor<T extends ServerMessage = ServerMessage>(
    predicate: (msg: ServerMessage) => boolean,
    timeoutMs = 8_000,
    startIndex = 0,
    label = '',
  ): Promise<T> {
    for (let i = startIndex; i < this.messages.length; i++) {
      if (predicate(this.messages[i])) {
        return Promise.resolve(this.messages[i] as T);
      }
    }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.timer === timer);
        if (idx >= 0) this.waiters.splice(idx, 1);
        const lastSnap = this.latestSnapshot();
        reject(
          new Error(
            `Timed out waiting for WS message${label ? ` (${label})` : ''} after ${timeoutMs}ms (received ${this.messages.length} msgs, last=${JSON.stringify(this.messages[this.messages.length - 1]?.type)}, phase=${lastSnap?.phase}, activeTeam=${lastSnap?.activeTeamIndex}, turnTimer=${lastSnap?.turnTimer?.toFixed(2)}, isCharging=${lastSnap?.isCharging})`,
          ),
        );
      }, timeoutMs);

      this.waiters.push({
        predicate,
        resolve: resolve as (msg: ServerMessage) => void,
        reject,
        timer,
      });
    });
  }

  waitForNext<T extends ServerMessage = ServerMessage>(
    predicate: (msg: ServerMessage) => boolean,
    timeoutMs = 8_000,
    label = '',
  ): Promise<T> {
    return this.waitFor<T>(predicate, timeoutMs, this.messages.length, label);
  }

  waitForClose(timeoutMs = 5_000): Promise<number> {
    if (this.closed) return Promise.resolve(this.closeCode ?? 1000);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for WS close')), timeoutMs);
      this.ws.once('close', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
  }

  latestRoomState(): RoomStatePayload | null {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.type === 'room_state') return m;
    }
    return null;
  }

  latestSnapshot(): FilteredMatchSnapshot | null {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.type === 'match_tick' || m.type === 'match_init') return m.snapshot;
    }
    return null;
  }

  close(): void {
    for (const w of this.waiters) clearTimeout(w.timer);
    this.waiters = [];
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }

  terminate(): void {
    for (const w of this.waiters) clearTimeout(w.timer);
    this.waiters = [];
    this.ws.terminate();
  }
}

function httpGet(
  port: number,
  urlPath: string,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: urlPath,
        method: 'GET',
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function buildTwoIslandCustomMap(options: {
  name?: string;
  p0?: { x: number; z: number; radius?: number; height?: number };
  p1?: { x: number; z: number; radius?: number; height?: number };
  bridge?: boolean;
  build?: (grid: VoxelGrid) => void;
}): { mapJson: string; grid: VoxelGrid } {
  const grid = new VoxelGrid(128, 64, 128);
  // Bedrock floor at y = 0
  for (let z = 0; z < 128; z++) {
    for (let x = 0; x < 128; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
    }
  }

  const p0 = { x: options.p0?.x ?? 42, z: options.p0?.z ?? 64, radius: options.p0?.radius ?? 10, height: options.p0?.height ?? 14 };
  const p1 = { x: options.p1?.x ?? 86, z: options.p1?.z ?? 64, radius: options.p1?.radius ?? 10, height: options.p1?.height ?? 14 };

  const stampPlatform = (cx: number, cz: number, r: number, topY: number) => {
    for (let z = cz - r; z <= cz + r; z++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if ((x - cx) * (x - cx) + (z - cz) * (z - cz) <= r * r) {
          for (let y = 1; y <= topY; y++) {
            grid.set(x, y, z, y === topY ? VoxelMaterial.GRASS : VoxelMaterial.DIRT);
          }
        }
      }
    }
  };

  stampPlatform(p0.x, p0.z, p0.radius, p0.height);
  stampPlatform(p1.x, p1.z, p1.radius, p1.height);

  if (options.bridge) {
    const minX = Math.min(p0.x, p1.x);
    const maxX = Math.max(p0.x, p1.x);
    for (let x = minX; x <= maxX; x++) {
      for (let z = p0.z - 4; z <= p0.z + 4; z++) {
        for (let y = 1; y <= p0.height; y++) {
          grid.set(x, y, z, y === p0.height ? VoxelMaterial.GRASS : VoxelMaterial.DIRT);
        }
      }
    }
  }

  options.build?.(grid);

  const spawns: CustomSpawnPin[] = [
    { id: 'sp0', x: p0.x + 0.5, y: p0.height + 1, z: p0.z + 0.5, teamIndex: 0 },
    { id: 'sp1', x: p1.x + 0.5, y: p1.height + 1, z: p1.z + 0.5, teamIndex: 1 },
  ];

  const data = serializeCustomMap({
    id: 'test-two-island',
    name: options.name ?? 'Twin Forts',
    mapSize: 'small',
    biome: 'desert',
    waterLevel: 6.0,
    spawns,
    grid,
  });

  return { mapJson: JSON.stringify(data), grid };
}

describe('Authoritative Multiplayer Server Integration', () => {
  const activeServers: TestServerHandle[] = [];
  const activeClients: TestWsClient[] = [];
  const tempDirs: string[] = [];

  async function startServer(
    opts: Parameters<typeof createGameServer>[0] = {},
  ): Promise<TestServerHandle> {
    const srv = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      buildId: 'dev',
      ...opts,
    });
    activeServers.push(srv);
    return srv;
  }

  async function connectClient(port: number): Promise<TestWsClient> {
    const client = await TestWsClient.connect(port);
    activeClients.push(client);
    return client;
  }

  afterEach(async () => {
    for (const c of activeClients.splice(0)) {
      c.terminate();
    }
    for (const s of activeServers.splice(0)) {
      await s.close();
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('healthz counts matches being played, and a restart warns their players before closing', async () => {
    const srv = await startServer();
    const host = await connectClient(srv.port);
    const guest = await connectClient(srv.port);
    host.send({ type: 'create_room', playerName: 'Host' });
    const { roomCode } = await host.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    expect(JSON.parse((await httpGet(srv.port, '/healthz')).body)).toEqual({ ok: true, matches: 0 });

    guest.send({ type: 'join_room', roomCode, playerName: 'Guest' });
    await guest.waitFor((m) => m.type === 'session_assigned');
    guest.send({ type: 'set_ready', ready: true });
    await host.waitFor((m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready));
    host.send({ type: 'start_match' });
    await guest.waitFor((m) => m.type === 'match_init');
    expect(JSON.parse((await httpGet(srv.port, '/healthz')).body)).toEqual({ ok: true, matches: 1 });

    const closing = closeAfterWarning(srv, 300);
    await guest.waitFor((m) => m.type === 'notice' && m.text.includes('server restarts'));
    expect(guest.closed).toBe(false);
    await closing;
    await guest.waitForClose();
  });

  it('a rejoin to a match lost in a restart says so', async () => {
    const srv = await startServer({ buildId: 'b2' });
    const client = await connectClient(srv.port);
    const rejoin = { type: 'join_room', roomCode: 'ABCDEF', playerName: 'P', reconnectToken: 'x'.repeat(32) } as const;

    for (const [buildId, expected] of [
      ['b1', MATCH_LOST_TO_UPDATE_MESSAGE],
      ['b2', 'That match is over: the server restarted or the room closed.'],
    ]) {
      const next = client.waitForNext(() => true);
      client.send({ ...rejoin, buildId });
      expect(await next).toMatchObject({ type: 'error', message: expected });
    }
  });

  it('a client from another build is refused with VERSION_MISMATCH', async () => {
    const srv = await startServer({ buildId: 'b1' });
    const client = await connectClient(srv.port);
    const frames: ClientMessage[] = [
      { type: 'create_room', playerName: 'Old', buildId: 'old' },
      { type: 'join_room', roomCode: 'ABCDEF', playerName: 'Old', buildId: 'old' },
    ];
    for (const frame of frames) {
      const next = client.waitForNext(() => true);
      client.send(frame);
      expect(await next).toEqual({
        type: 'error',
        code: 'VERSION_MISMATCH',
        message: VERSION_MISMATCH_MESSAGE,
      });
    }
    expect(client.messages.some((m) => m.type === 'session_assigned')).toBe(false);
    expect(srv.roomManager.getRoomCount()).toBe(0);
  });

  it('a client that sends no build id is refused with VERSION_MISMATCH', async () => {
    const srv = await startServer({ buildId: 'b1' });
    const client = await connectClient(srv.port);
    const next = client.waitForNext(() => true);
    client.send({ type: 'create_room', playerName: 'NoId' });
    expect(await next).toEqual({
      type: 'error',
      code: 'VERSION_MISMATCH',
      message: VERSION_MISMATCH_MESSAGE,
    });
    expect(client.messages.some((m) => m.type === 'session_assigned')).toBe(false);
    expect(srv.roomManager.getRoomCount()).toBe(0);
  });

  it('a dev server lets a client with no build id in', async () => {
    const srv = await startServer({ buildId: 'dev' });
    const client = await connectClient(srv.port);
    client.send({ type: 'create_room', playerName: 'NoId' });
    await client.waitFor((m) => m.type === 'session_assigned');
  });

  it('a matching build id gets in', async () => {
    const srv = await startServer({ buildId: 'b1' });
    const client = await connectClient(srv.port);
    client.send({ type: 'create_room', playerName: 'Same', buildId: 'b1' });
    await client.waitFor((m) => m.type === 'session_assigned');
  });

  it('readBuildId reads dist/build-id.txt, else dev', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbw-build-id-'));
    tempDirs.push(dir);
    expect(readBuildId(dir)).toBe('dev');
    fs.writeFileSync(path.join(dir, 'build-id.txt'), ' k3x9\n');
    expect(readBuildId(dir)).toBe('k3x9');
    fs.writeFileSync(path.join(dir, 'build-id.txt'), '');
    expect(readBuildId(dir)).toBe('dev');
  });

  it('1. Lobby lifecycle: create, join, team claim, roster update, ready reset, shrink guard, kick, start 2H and 4T(2H+2CPU)', async () => {
    const srv = await startServer();
    const host = await connectClient(srv.port);
    const guest1 = await connectClient(srv.port);
    const guest2 = await connectClient(srv.port);

    // Host creates room
    host.send({ type: 'create_room', playerName: 'HostOne' });
    const hostSession = await host.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    expect(hostSession.roomCode).toHaveLength(ROOM_CODE_LENGTH);
    for (const ch of hostSession.roomCode) {
      expect(ROOM_CODE_ALPHABET).toContain(ch);
    }
    expect(hostSession.reconnectToken).toMatch(/^[0-9a-f]{32}$/);
    expect(hostSession.localTeamIndex).toBe(0);

    const initialRoomState = await host.waitFor<Extract<ServerMessage, { type: 'room_state' }>>(
      (m) => m.type === 'room_state',
    );
    expect(initialRoomState.status).toBe('LOBBY');
    expect(initialRoomState.hostPlayerId).toBe(hostSession.playerId);
    // Reconnect token must NEVER leak in room_state
    expect(JSON.stringify(initialRoomState)).not.toContain(hostSession.reconnectToken);

    // Expand to 3 human slots so guest1 and guest2 can both join
    host.send({
      type: 'update_room_config',
      teamSlots: [{ kind: 'human' }, { kind: 'human' }, { kind: 'human' }],
    });
    await host.waitForNext((m) => m.type === 'room_state' && m.teamSlots.length === 3);

    // Guest 1 joins
    guest1.send({ type: 'join_room', roomCode: hostSession.roomCode, playerName: 'GuestOne' });
    const g1Session = await guest1.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    expect(g1Session.localTeamIndex).toBe(1);

    // Guest 2 joins
    guest2.send({ type: 'join_room', roomCode: hostSession.roomCode, playerName: 'GuestTwo' });
    const g2Session = await guest2.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    expect(g2Session.localTeamIndex).toBe(2);

    // Guest 1 updates roster (name + nations)
    guest1.send({
      type: 'update_team_roster',
      name: 'Tea Brigade',
      nations: ['uk', 'canada'],
    });
    const afterRoster = await host.waitForNext<Extract<ServerMessage, { type: 'room_state' }>>(
      (m) => m.type === 'room_state' && m.teamSlots[1]?.name === 'Tea Brigade',
    );
    expect(afterRoster.teamSlots[1].nations).toEqual(['uk', 'canada']);

    // Guest 1 readies up
    guest1.send({ type: 'set_ready', ready: true });
    await host.waitForNext(
      (m) =>
        m.type === 'room_state' &&
        m.players.some((p) => p.playerId === g1Session.playerId && p.ready),
    );

    // Host attempts to shrink teamSlots while Guest 2 occupies slot 2 -> SLOT_OCCUPIED
    host.send({
      type: 'update_room_config',
      teamSlots: [{ kind: 'human' }, { kind: 'human' }],
    });
    const shrinkErr = await host.waitForNext<Extract<ServerMessage, { type: 'error' }>>(
      (m) => m.type === 'error',
    );
    expect(shrinkErr.code).toBe('SLOT_OCCUPIED');

    // Host updates rules -> resets Guest 1 ready to false
    host.send({ type: 'update_room_config', turnSeconds: 30, fogOfWar: false });
    const afterConfig = await guest1.waitForNext<Extract<ServerMessage, { type: 'room_state' }>>(
      (m) => m.type === 'room_state' && m.configSummary.turnSeconds === 30,
    );
    expect(afterConfig.players.find((p) => p.playerId === g1Session.playerId)?.ready).toBe(false);

    // Host kicks Guest 2 -> Guest 2 receives KICKED error and closes
    const g2ClosePromise = guest2.waitForClose();
    host.send({ type: 'kick_player', playerId: g2Session.playerId });
    const kickErr = await guest2.waitFor<Extract<ServerMessage, { type: 'error' }>>(
      (m) => m.type === 'error' && m.code === 'KICKED',
    );
    expect(kickErr.code).toBe('KICKED');
    await g2ClosePromise;

    // Guest 1 swaps to slot 2, then back to slot 1
    guest1.send({ type: 'select_team', teamIndex: 2 });
    await host.waitForNext(
      (m) => m.type === 'room_state' && m.teamSlots[2]?.playerId === g1Session.playerId,
    );
    guest1.send({ type: 'select_team', teamIndex: 1 });
    await host.waitForNext(
      (m) => m.type === 'room_state' && m.teamSlots[1]?.playerId === g1Session.playerId,
    );

    // Now configure 4 teams (2 Human + 2 CPU)
    host.send({
      type: 'update_room_config',
      seed: 'lobby-4t-seed',
      teamSlots: [
        { kind: 'human' },
        { kind: 'human' },
        { kind: 'cpu', cpuDifficulty: 'easy' },
        { kind: 'cpu', cpuDifficulty: 'normal' },
      ],
    });
    await guest1.waitForNext((m) => m.type === 'room_state' && m.teamSlots.length === 4);

    // Attempting start_match while Guest 1 is NOT ready -> NOT_READY
    host.send({ type: 'start_match' });
    const notReadyErr = await host.waitForNext<Extract<ServerMessage, { type: 'error' }>>(
      (m) => m.type === 'error',
    );
    expect(notReadyErr.code).toBe('NOT_READY');

    // Guest 1 readies up -> Host starts 4-team (2H + 2CPU) match!
    guest1.send({ type: 'set_ready', ready: true });
    await host.waitForNext(
      (m) =>
        m.type === 'room_state' &&
        m.players.some((p) => p.playerId === g1Session.playerId && p.ready),
    );

    host.send({ type: 'start_match' });
    const [hostInit, guestInit] = await Promise.all([
      host.waitFor<Extract<ServerMessage, { type: 'match_init' }>>((m) => m.type === 'match_init'),
      guest1.waitFor<Extract<ServerMessage, { type: 'match_init' }>>((m) => m.type === 'match_init'),
    ]);

    expect(hostInit.localTeamIndex).toBe(0);
    expect(guestInit.localTeamIndex).toBe(1);
    expect(hostInit.config.teams).toHaveLength(4);
    expect(hostInit.config.teams[0].isCpu).toBe(false);
    expect(hostInit.config.teams[1].isCpu).toBe(false);
    expect(hostInit.config.teams[2].isCpu).toBe(true);
    expect(hostInit.config.teams[3].isCpu).toBe(true);
    expect(hostInit.terrain.kind).toBe('procedural');
  });

  it('2. Real multi-turn combat over WebSocket: Player 1 aims/charges/fires Bazooka -> matching voxelDeltas & EXPLOSION -> turn hands off to Player 2 -> Player 2 fires cleanly', async () => {
    const srv = await startServer();
    const p1 = await connectClient(srv.port);
    const p2 = await connectClient(srv.port);

    p1.send({ type: 'create_room', playerName: 'Alpha' });
    const s1 = await p1.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    p2.send({ type: 'join_room', roomCode: s1.roomCode, playerName: 'Bravo' });
    await p2.waitFor((m) => m.type === 'session_assigned');

    // Use a deterministic two-island custom map with a bridge so firing straight down/forward guarantees immediate terrain crater
    const { mapJson } = buildTwoIslandCustomMap({ bridge: true });
    p1.send({ type: 'set_custom_map', mapJson });
    await p2.waitForNext((m) => m.type === 'room_state' && m.customMapSummary !== null);

    p1.send({ type: 'update_team_roster', nations: ['poland'] });
    p2.send({ type: 'update_team_roster', nations: ['usa'] });
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext(
      (m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready),
    );

    p1.send({ type: 'start_match' });
    const [init1, init2] = await Promise.all([
      p1.waitFor<Extract<ServerMessage, { type: 'match_init' }>>((m) => m.type === 'match_init'),
      p2.waitFor<Extract<ServerMessage, { type: 'match_init' }>>((m) => m.type === 'match_init'),
    ]);

    expect(init1.terrain.kind).toBe('rle');
    expect(init2.terrain.kind).toBe('rle');

    // Wait for Team 0 ACTING
    await p1.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'ACTING' && m.snapshot.activeTeamIndex === 0,
      6_000,
    );

    // Player 1 aims slightly down along the bridge (+X) and fires Bazooka
    p1.send({ type: 'action', kind: 'select_weapon', weaponId: 'bazooka' });
    p1.send({
      type: 'input',
      seq: 1,
      moveX: 0,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      firePressed: true,
      fireHeld: true,
      aimMode: 'absolute',
      aimYaw: Math.PI / 2,
      aimPitch: -0.15,
    });

    // Wait for half charge on the server: a near-instant release (a loaded host) drops the rocket
    // ~3 blocks out and the blast can throw the shooter off its island, ending the match.
    await p1.waitForNext(
      (m) => m.type === 'match_tick' && m.snapshot.isCharging && m.snapshot.chargeRatio >= 0.5,
      8_000,
    );

    // Release fire to launch bazooka!
    const p1IdxBeforeFire = p1.messages.length;
    const p2IdxBeforeFire = p2.messages.length;
    p1.send({
      type: 'input',
      seq: 2,
      moveX: 0,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      firePressed: false,
      fireHeld: false,
      aimMode: 'absolute',
      aimYaw: Math.PI / 2,
      aimPitch: -0.15,
    });

    // Both clients must receive EXPLOSION and voxelDeltas
    const [p1ExpTick, p2ExpTick] = await Promise.all([
      p1.waitFor<Extract<ServerMessage, { type: 'match_tick' }>>(
        (m) =>
          m.type === 'match_tick' &&
          m.events.some((e: SimEvent) => e.type === 'EXPLOSION') &&
          Array.isArray(m.voxelDeltas) &&
          m.voxelDeltas.length > 0,
        8_000,
        p1IdxBeforeFire,
      ),
      p2.waitFor<Extract<ServerMessage, { type: 'match_tick' }>>(
        (m) =>
          m.type === 'match_tick' &&
          m.events.some((e: SimEvent) => e.type === 'EXPLOSION') &&
          Array.isArray(m.voxelDeltas) &&
          m.voxelDeltas.length > 0,
        8_000,
        p2IdxBeforeFire,
      ),
    ]);

    expect(p1ExpTick.voxelDeltas).toEqual(p2ExpTick.voxelDeltas);

    // Turn hands off to Player 2 (Team 1 ACTING)
    await p2.waitFor(
      (m) =>
        m.type === 'match_tick' &&
        m.snapshot.phase === 'ACTING' &&
        m.snapshot.activeTeamIndex === 1,
      10_000,
      p2IdxBeforeFire,
    );

    // Player 2 fires Bazooka toward -X
    p2.send({ type: 'action', kind: 'select_weapon', weaponId: 'bazooka' });
    p2.send({
      type: 'input',
      seq: 1,
      moveX: 0,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      firePressed: true,
      fireHeld: true,
      aimMode: 'absolute',
      aimYaw: -Math.PI / 2,
      aimPitch: -0.25,
    });

    await p2.waitForNext((m) => m.type === 'match_tick' && m.snapshot.isCharging, 4_000);

    const p1IdxBeforeP2Fire = p1.messages.length;
    const p2IdxBeforeP2Fire = p2.messages.length;
    p2.send({
      type: 'input',
      seq: 2,
      moveX: 0,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      firePressed: false,
      fireHeld: false,
      aimMode: 'absolute',
      aimYaw: -Math.PI / 2,
      aimPitch: -0.25,
    });

    const [p1P2Exp, p2P2Exp] = await Promise.all([
      p1.waitFor<Extract<ServerMessage, { type: 'match_tick' }>>(
        (m) =>
          m.type === 'match_tick' &&
          m.events.some((e: SimEvent) => e.type === 'EXPLOSION') &&
          Array.isArray(m.voxelDeltas) &&
          m.voxelDeltas.length > 0,
        8_000,
        p1IdxBeforeP2Fire,
      ),
      p2.waitFor<Extract<ServerMessage, { type: 'match_tick' }>>(
        (m) =>
          m.type === 'match_tick' &&
          m.events.some((e: SimEvent) => e.type === 'EXPLOSION') &&
          Array.isArray(m.voxelDeltas) &&
          m.voxelDeltas.length > 0,
        8_000,
        p2IdxBeforeP2Fire,
      ),
    ]);

    expect(p1P2Exp.voxelDeltas).toEqual(p2P2Exp.voxelDeltas);
  });

  /** Player 1 charges a bazooka to the cap (server charge exactly 1), releases, and returns the shot's charge ratio. */
  async function shootAtFullCharge(opts: {
    staleReport?: number;
    releaseCharge?: number;
  }): Promise<number> {
    const srv = await startServer();
    const p1 = await connectClient(srv.port);
    const p2 = await connectClient(srv.port);
    p1.send({ type: 'create_room', playerName: 'Alpha' });
    const s1 = await p1.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    p2.send({ type: 'join_room', roomCode: s1.roomCode, playerName: 'Bravo' });
    await p2.waitFor((m) => m.type === 'session_assigned');
    const { mapJson } = buildTwoIslandCustomMap({ bridge: true });
    p1.send({ type: 'set_custom_map', mapJson });
    await p2.waitForNext((m) => m.type === 'room_state' && m.customMapSummary !== null);
    p1.send({ type: 'update_team_roster', nations: ['poland'] });
    p2.send({ type: 'update_team_roster', nations: ['usa'] });
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext((m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready));
    p1.send({ type: 'start_match' });
    await p1.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'ACTING' && m.snapshot.activeTeamIndex === 0,
      6_000,
    );
    p1.send({ type: 'action', kind: 'select_weapon', weaponId: 'bazooka' });
    const base = {
      type: 'input' as const,
      moveX: 0,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      aimMode: 'absolute' as const,
      aimYaw: Math.PI / 2,
      aimPitch: 0.6,
    };
    let seq = 0;
    if (opts.staleReport !== undefined) {
      // A report with no shot to apply to must not survive into the next shot.
      p1.send({ ...base, seq: ++seq, firePressed: false, fireHeld: false, releaseCharge: opts.staleReport });
    }
    p1.send({ ...base, seq: ++seq, firePressed: true, fireHeld: true });
    await p1.waitForNext((m) => m.type === 'match_tick' && m.snapshot.isCharging && m.snapshot.chargeRatio >= 1, 8_000);
    const idx = p1.messages.length;
    p1.send({ ...base, seq: ++seq, firePressed: false, fireHeld: false, releaseCharge: opts.releaseCharge });
    const tick = await p1.waitFor<Extract<ServerMessage, { type: 'match_tick' }>>(
      (m) => m.type === 'match_tick' && m.snapshot.projectiles.length > 0,
      8_000,
      idx,
    );
    const def = WEAPONS.bazooka;
    // Gravity only touches y, and the aim is due +X, so vel.x / cos(pitch) is the launch speed.
    const speed = tick.snapshot.projectiles[0].vel.x / Math.cos(0.6);
    return (speed - def.minSpeed) / (def.maxSpeed - def.minSpeed);
  }

  it('15a. a release report within the window sets the shot power; a stale report never reaches a later shot', async () => {
    expect(await shootAtFullCharge({ releaseCharge: 0.95 })).toBeCloseTo(0.95, 2);
    expect(await shootAtFullCharge({ staleReport: 0.95 })).toBeCloseTo(1, 2);
  });

  it('3. Wire-level Fog of War leak test: hidden Player 2 unit, holy_grenade selection, and JUMP event NEVER appear in Player 1 raw WS JSON', async () => {
    const srv = await startServer();
    const p1 = await connectClient(srv.port);
    const p2 = await connectClient(srv.port);

    p1.send({ type: 'create_room', playerName: 'FogHost' });
    const s1 = await p1.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    p2.send({ type: 'join_room', roomCode: s1.roomCode, playerName: 'FogGuest' });
    await p2.waitFor((m) => m.type === 'session_assigned');

    // Place islands far apart: (22, 22) vs (106, 106) -> distance ~118 voxels >> fogVisionRadius (14)
    const { mapJson } = buildTwoIslandCustomMap({
      name: 'Fog Archipelago',
      p0: { x: 22, z: 22, radius: 8, height: 12 },
      p1: { x: 106, z: 106, radius: 8, height: 12 },
    });
    p1.send({ type: 'set_custom_map', mapJson });
    await p2.waitForNext((m) => m.type === 'room_state' && m.customMapSummary !== null);

    p1.send({ type: 'update_room_config', fogOfWar: true, fogVisionRadius: 14 });
    p1.send({ type: 'update_team_roster', nations: ['poland'] });
    p2.send({ type: 'update_team_roster', nations: ['reichtangle'] });
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext(
      (m) =>
        m.type === 'room_state' &&
        m.configSummary.fogOfWar &&
        m.players.some((p) => !p.isHost && p.ready),
    );

    p1.send({ type: 'start_match' });
    const [init1, init2] = await Promise.all([
      p1.waitFor<Extract<ServerMessage, { type: 'match_init' }>>((m) => m.type === 'match_init'),
      p2.waitFor<Extract<ServerMessage, { type: 'match_init' }>>((m) => m.type === 'match_init'),
    ]);

    expect(init1.fogRle).toBeTruthy();
    expect(init2.fogRle).toBeTruthy();
    // Initial snapshot for P1 must NOT include P2's unit
    expect(init1.snapshot.units.every((u) => u.teamIndex === 0)).toBe(true);

    // Wait for P1 ACTING, then P1 skips turn so P2 acts under Fog
    await p1.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'ACTING' && m.snapshot.activeTeamIndex === 0,
      6_000,
    );
    p1.send({ type: 'action', kind: 'skip_turn' });

    // Wait for P2 ACTING
    await p2.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'ACTING' && m.snapshot.activeTeamIndex === 1,
      8_000,
    );

    const p1RawStart = p1.rawFrames.length;
    const p2MsgStart = p2.messages.length;

    // Player 2 selects secret weapon holy_grenade and jumps + begins charging
    p2.send({ type: 'action', kind: 'select_weapon', weaponId: 'holy_grenade' });
    p2.send({
      type: 'input',
      seq: 1,
      moveX: 0,
      moveZ: 0,
      jumpPressed: true,
      jumpHeld: false,
      firePressed: false,
      fireHeld: false,
      aimMode: 'absolute',
      aimYaw: 0,
      aimPitch: 0.3,
    });

    // Confirm P2 itself observes holy_grenade AND the JUMP event
    await p2.waitFor(
      (m) =>
        m.type === 'match_tick' &&
        m.snapshot.selectedWeapon === 'holy_grenade',
      4_000,
      p2MsgStart,
    );
    await p2.waitFor(
      (m) => m.type === 'match_tick' && m.events.some((e: SimEvent) => e.type === 'JUMP'),
      4_000,
      p2MsgStart,
    );

    // Wait for a couple more match_ticks to arrive at P1 during P2's hidden turn
    const p1TickCount = p1.messages.filter((m) => m.type === 'match_tick').length;
    await p1.waitFor(
      () => p1.messages.filter((m) => m.type === 'match_tick').length >= p1TickCount + 3,
      4_000,
    );

    // Inspect EVERY raw wire frame sent to Player 1 since P2 started acting!
    const p1FramesDuringP2Turn = p1.rawFrames.slice(p1RawStart);
    expect(p1FramesDuringP2Turn.length).toBeGreaterThan(0);

    for (const raw of p1FramesDuringP2Turn) {
      expect(raw).not.toContain('t1_u0');
      expect(raw).not.toContain('reichtangle');
      expect(raw).not.toContain('"selectedWeapon":"holy_grenade"');
      expect(raw).not.toContain('"JUMP"');
      // P2's coordinates around (106.5, ..., 106.5) must never appear
      expect(raw).not.toContain('106.5');
    }

    // Also verify snapshot activeUnitId & opponent ammo/weapon are redacted while P2 is hidden
    const p1Latest = p1.latestSnapshot();
    expect(p1Latest?.activeTeamIndex).toBe(1);
    expect(p1Latest?.activeUnitId).toBeNull();
    expect(p1Latest?.selectedWeapon).toBe('bazooka');
    expect(p1Latest?.teams[1]?.ammo).toEqual({});
    expect(p1Latest?.units.every((u) => u.teamIndex === 0)).toBe(true);
  });

  it('4. Custom .cbmap upload & sync: room_state carries only customMapSummary (no raw voxels) and Guest match_init decodes to bit-identical VoxelGrid', async () => {
    const srv = await startServer();
    const host = await connectClient(srv.port);
    const guest = await connectClient(srv.port);

    host.send({ type: 'create_room', playerName: 'MapHost' });
    const sHost = await host.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    guest.send({ type: 'join_room', roomCode: sHost.roomCode, playerName: 'MapGuest' });
    await guest.waitFor((m) => m.type === 'session_assigned');

    // Verify invalid all-water custom map is rejected with INVALID_MAP
    const emptyGrid = new VoxelGrid(128, 64, 128);
    const emptyMapJson = JSON.stringify(
      serializeCustomMap({
        id: 'bad-map',
        name: 'All Water',
        mapSize: 'small',
        biome: 'temperate',
        waterLevel: 6,
        spawns: [],
        grid: emptyGrid,
      }),
    );
    host.send({ type: 'set_custom_map', mapJson: emptyMapJson });
    const badMapErr = await host.waitForNext<Extract<ServerMessage, { type: 'error' }>>(
      (m) => m.type === 'error',
    );
    expect(badMapErr.code).toBe('INVALID_MAP');

    // Upload valid custom map
    const { mapJson, grid: uploadedGrid } = buildTwoIslandCustomMap({ name: 'Bit-Exact Fort' });
    const guestRawBefore = guest.rawFrames.length;
    host.send({ type: 'set_custom_map', mapJson });

    const guestRoomState = await guest.waitForNext<Extract<ServerMessage, { type: 'room_state' }>>(
      (m) => m.type === 'room_state' && m.customMapSummary !== null,
    );
    expect(guestRoomState.customMapSummary).toMatchObject({
      name: 'Bit-Exact Fort',
      mapSize: 'small',
      biome: 'desert',
      waterLevel: 6.0,
      spawnCount: 2,
    });
    expect(guestRoomState.customMapSummary!.byteSize).toBeGreaterThan(0);

    // Ensure room_state raw JSON NEVER contains raw voxelsRle
    const roomStateRaw = guest.rawFrames.slice(guestRawBefore).join('\n');
    expect(roomStateRaw).not.toContain('voxelsRle');
    expect(roomStateRaw).not.toContain('voxelsRleBase64');

    // Start match and verify Guest match_init decodes to bit-identical VoxelGrid
    guest.send({ type: 'set_ready', ready: true });
    await host.waitForNext(
      (m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready),
    );
    host.send({ type: 'start_match' });

    const guestInit = await guest.waitFor<Extract<ServerMessage, { type: 'match_init' }>>(
      (m) => m.type === 'match_init',
    );
    expect(guestInit.terrain.kind).toBe('rle');
    if (guestInit.terrain.kind !== 'rle') throw new Error('Expected RLE terrain');

    const rleBytes = decodeBase64(guestInit.terrain.voxelsRle);
    expect(rleBytes).not.toBeNull();
    const expectedLen =
      guestInit.terrain.sizeX * guestInit.terrain.sizeY * guestInit.terrain.sizeZ;
    const decoded = decodeVoxelsRle(rleBytes!, expectedLen);
    expect(decoded).not.toBeNull();
    expect(Buffer.compare(Buffer.from(decoded!), Buffer.from(uploadedGrid.rawData()))).toBe(0);
  });

  it('4b. A built map of brick, concrete, glass and wood reaches the guest block for block', async () => {
    const srv = await startServer();
    const host = await connectClient(srv.port);
    const guest = await connectClient(srv.port);
    host.send({ type: 'create_room', playerName: 'Builder' });
    const sHost = await host.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    guest.send({ type: 'join_room', roomCode: sHost.roomCode, playerName: 'Visitor' });
    await guest.waitFor((m) => m.type === 'session_assigned');

    const materials = [VoxelMaterial.BRICK, VoxelMaterial.CONCRETE, VoxelMaterial.GLASS, VoxelMaterial.WOOD];
    const { mapJson, grid } = buildTwoIslandCustomMap({
      build: (g) => materials.forEach((m, i) => {
        for (let y = 15; y <= 18; y++) g.set(47, y, 60 + i * 2, m);
      }),
    });
    host.send({ type: 'set_custom_map', mapJson });
    await guest.waitForNext((m) => m.type === 'room_state' && m.customMapSummary !== null);
    guest.send({ type: 'set_ready', ready: true });
    await host.waitForNext((m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready));
    host.send({ type: 'start_match' });

    const init = await guest.waitFor<Extract<ServerMessage, { type: 'match_init' }>>(
      (m) => m.type === 'match_init',
    );
    if (init.terrain.kind !== 'rle') throw new Error('Expected RLE terrain');
    const { sizeX, sizeY, sizeZ, voxelsRle } = init.terrain;
    const decoded = decodeVoxelsRle(decodeBase64(voxelsRle)!, sizeX * sizeY * sizeZ)!;
    expect(Buffer.compare(Buffer.from(decoded), Buffer.from(grid.rawData()))).toBe(0);
    for (const m of materials) expect(decoded.includes(m)).toBe(true);
  });

  it('5a. Unexpected mid-match drop cancels charge, caps turnTimer <= 10, starts grace; reconnect within grace restores RLE terrain (with crater) & state', async () => {
    const srv = await startServer({ graceMs: 3_000 });
    const p1 = await connectClient(srv.port);
    const p2 = await connectClient(srv.port);

    p1.send({ type: 'create_room', playerName: 'DropHost' });
    const s1 = await p1.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    p2.send({ type: 'join_room', roomCode: s1.roomCode, playerName: 'DropGuest' });
    const s2 = await p2.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );

    const { mapJson, grid: originalGrid } = buildTwoIslandCustomMap({ bridge: true });
    p1.send({ type: 'set_custom_map', mapJson });
    await p2.waitForNext((m) => m.type === 'room_state' && m.customMapSummary !== null);
    // Pinned seed: a random one can end the match on P1's opening shot, so team 1's turn never comes
    p1.send({ type: 'update_room_config', turnSeconds: 45, seed: 'a66e8ce1' });
    p1.send({ type: 'update_team_roster', nations: ['poland'] });
    p2.send({ type: 'update_team_roster', nations: ['usa'] });
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext(
      (m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready),
    );
    p1.send({ type: 'start_match' });
    await Promise.all([
      p1.waitFor((m) => m.type === 'match_init'),
      p2.waitFor((m) => m.type === 'match_init'),
    ]);

    // Turn 1: P1 fires bazooka to carve a crater. It aims away from the bridge, so the blast knocks P1
    // along the bridge (where its skid stays on land) rather than off the island's far edge into the sea.
    await p1.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'ACTING' && m.snapshot.activeTeamIndex === 0,
      6_000,
    );
    p1.send({
      type: 'input',
      seq: 1,
      moveX: 0,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      firePressed: true,
      fireHeld: true,
      aimMode: 'absolute',
      aimYaw: -Math.PI / 2,
      aimPitch: -0.2,
    });
    await p1.waitForNext((m) => m.type === 'match_tick' && m.snapshot.isCharging, 4_000);
    p1.send({
      type: 'input',
      seq: 2,
      moveX: 0,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      firePressed: false,
      fireHeld: false,
      aimMode: 'absolute',
      aimYaw: -Math.PI / 2,
      aimPitch: -0.2,
    });

    // Wait for crater explosion and handoff to Team 1 (P2)
    await p1.waitFor(
      (m) =>
        m.type === 'match_tick' &&
        Array.isArray(m.voxelDeltas) &&
        m.voxelDeltas.length > 0,
      8_000,
    );
    await p2.waitFor(
      (m) =>
        m.type === 'match_tick' &&
        m.snapshot.phase === 'ACTING' &&
        m.snapshot.activeTeamIndex === 1,
      10_000,
    );

    // P2 begins charging bazooka (turnTimer is ~44s), then abruptly drops connection!
    p2.send({
      type: 'input',
      seq: 1,
      moveX: 0,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      firePressed: true,
      fireHeld: true,
      aimMode: 'absolute',
      aimYaw: -Math.PI / 2,
      aimPitch: 0.2,
    });
    await p2.waitForNext((m) => m.type === 'match_tick' && m.snapshot.isCharging, 4_000, 'p2-charging');

    const p1IdxAtDrop = p1.messages.length;
    p2.terminate();

    // P1 observes room_state showing P2 offline with graceEndsAt set
    const dropRoomState = await p1.waitFor<Extract<ServerMessage, { type: 'room_state' }>>(
      (m) =>
        m.type === 'room_state' &&
        m.players.some((p) => p.playerId === s2.playerId && !p.connected && p.graceEndsAt !== null),
      4_000,
      p1IdxAtDrop,
      'p1-drop-room-state',
    );
    expect(dropRoomState.players.find((p) => p.playerId === s2.playerId)?.cpuTakeover).toBe(false);

    // P1 observes turnTimer capped <= 10 and charge cancelled
    const afterDropTick = await p1.waitFor<Extract<ServerMessage, { type: 'match_tick' }>>(
      (m) =>
        m.type === 'match_tick' &&
        m.snapshot.activeTeamIndex === 1 &&
        !m.snapshot.isCharging &&
        m.snapshot.turnTimer <= 10.01,
      4_000,
      p1IdxAtDrop,
      'p1-after-drop-tick',
    );
    expect(afterDropTick.snapshot.isCharging).toBe(false);
    expect(afterDropTick.snapshot.turnTimer).toBeLessThanOrEqual(10.01);

    // P2 reconnects within grace window with reconnectToken
    const p1IdxBeforeRejoin = p1.messages.length;
    const p2Reconnected = await connectClient(srv.port);
    p2Reconnected.send({
      type: 'join_room',
      roomCode: s1.roomCode,
      playerName: 'DropGuest',
      reconnectToken: s2.reconnectToken,
    });

    const rejoinSession = await p2Reconnected.waitFor<
      Extract<ServerMessage, { type: 'session_assigned' }>
    >((m) => m.type === 'session_assigned');
    expect(rejoinSession.playerId).toBe(s2.playerId);
    expect(rejoinSession.localTeamIndex).toBe(1);

    const rejoinInit = await p2Reconnected.waitFor<Extract<ServerMessage, { type: 'match_init' }>>(
      (m) => m.type === 'match_init',
    );
    expect(rejoinInit.terrain.kind).toBe('rle');
    expect(rejoinInit.snapshotTick).toBeGreaterThan(0);

    // Verify RLE terrain includes the crater (differs from pristine originalGrid)
    if (rejoinInit.terrain.kind !== 'rle') throw new Error('Expected RLE terrain on reconnect');
    const rleBytes = decodeBase64(rejoinInit.terrain.voxelsRle)!;
    const decoded = decodeVoxelsRle(
      rleBytes,
      rejoinInit.terrain.sizeX * rejoinInit.terrain.sizeY * rejoinInit.terrain.sizeZ,
    )!;
    expect(Buffer.compare(Buffer.from(decoded), Buffer.from(originalGrid.rawData()))).not.toBe(0);

    // Verify room_state cleared graceEndsAt
    const restoredRoom = await p1.waitFor<Extract<ServerMessage, { type: 'room_state' }>>(
      (m) =>
        m.type === 'room_state' &&
        m.players.some((p) => p.playerId === s2.playerId && p.connected && p.graceEndsAt === null),
      4_000,
      p1IdxBeforeRejoin,
    );
    expect(restoredRoom.players.find((p) => p.playerId === s2.playerId)?.cpuTakeover).toBe(false);
  });

  it('5b. Grace expiry flips team to Normal CPU & migrates Host; mid-turn reconnect sets pendingHumanReclaim and reclaims cleanly at TURN_END', async () => {
    const srv = await startServer({ graceMs: 250 });
    const host = await connectClient(srv.port);
    const guest = await connectClient(srv.port);

    host.send({ type: 'create_room', playerName: 'OrigHost' });
    const sHost = await host.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    guest.send({ type: 'join_room', roomCode: sHost.roomCode, playerName: 'NewHost' });
    const sGuest = await guest.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );

    const { mapJson } = buildTwoIslandCustomMap({ bridge: true });
    host.send({ type: 'set_custom_map', mapJson });
    await guest.waitForNext((m) => m.type === 'room_state' && m.customMapSummary !== null);
    host.send({ type: 'update_team_roster', nations: ['poland'] });
    guest.send({ type: 'update_team_roster', nations: ['usa'] });
    guest.send({ type: 'set_ready', ready: true });
    await host.waitForNext(
      (m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready),
    );
    host.send({ type: 'start_match' });
    await Promise.all([
      host.waitFor((m) => m.type === 'match_init'),
      guest.waitFor((m) => m.type === 'match_init'),
    ]);

    // Wait for Team 0 (OrigHost) ACTING
    await guest.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'ACTING' && m.snapshot.activeTeamIndex === 0,
      6_000,
    );

    // OrigHost abruptly drops -> graceMs is 250ms
    const guestIdxAtDrop = guest.messages.length;
    host.terminate();

    // Wait for grace expiry: Host migrates to Guest & Team 0 flips to Normal CPU
    const takeoverRoom = await guest.waitFor<Extract<ServerMessage, { type: 'room_state' }>>(
      (m) =>
        m.type === 'room_state' &&
        m.hostPlayerId === sGuest.playerId &&
        m.players.some((p) => p.playerId === sHost.playerId && p.cpuTakeover),
      5_000,
      guestIdxAtDrop,
    );
    expect(takeoverRoom.hostPlayerId).toBe(sGuest.playerId);

    const cpuTick = await guest.waitFor<Extract<ServerMessage, { type: 'match_tick' }>>(
      (m) =>
        m.type === 'match_tick' &&
        m.snapshot.teams[0]?.isCpu === true &&
        m.snapshot.teams[0]?.cpuDifficulty === 'normal',
      5_000,
      guestIdxAtDrop,
    );
    expect(cpuTick.snapshot.teams[0].isCpu).toBe(true);
    expect(cpuTick.snapshot.teams[0].cpuDifficulty).toBe('normal');

    // Immediately reconnect OrigHost while Team 0's takeover CPU is still mid-turn (ACTING/RETREAT/RESOLVING)
    const hostRejoined = await connectClient(srv.port);
    hostRejoined.send({
      type: 'join_room',
      roomCode: sHost.roomCode,
      playerName: 'OrigHost',
      reconnectToken: sHost.reconnectToken,
    });

    const reclaimRoom = await hostRejoined.waitFor<Extract<ServerMessage, { type: 'room_state' }>>(
      (m) =>
        m.type === 'room_state' &&
        m.players.some((p) => p.playerId === sHost.playerId && p.connected),
      5_000,
    );
    const rejoinedEntry = reclaimRoom.players.find((p) => p.playerId === sHost.playerId)!;
    // Since Team 0 CPU is mid-turn, pendingHumanReclaim should be set (unless the CPU finished in <10ms, which takes ~1s+)
    expect(rejoinedEntry.pendingHumanReclaim).toBe(true);

    // Wait for CPU's turn to reach TURN_END and reclaim control cleanly!
    const afterReclaimRoom = await hostRejoined.waitFor<
      Extract<ServerMessage, { type: 'room_state' }>
    >(
      (m) =>
        m.type === 'room_state' &&
        m.players.some(
          (p) =>
            p.playerId === sHost.playerId &&
            p.connected &&
            !p.cpuTakeover &&
            !p.pendingHumanReclaim,
        ),
      15_000,
    );
    expect(
      afterReclaimRoom.players.find((p) => p.playerId === sHost.playerId)?.cpuTakeover,
    ).toBe(false);

    // Confirm match_tick now shows Team 0 back to human (isCpu === false)
    const humanRestoredTick = await hostRejoined.waitFor<
      Extract<ServerMessage, { type: 'match_tick' }>
    >((m) => m.type === 'match_tick' && m.snapshot.teams[0]?.isCpu === false, 5_000);
    expect(humanRestoredTick.snapshot.teams[0].isCpu).toBe(false);
  });

  it('5c. Intentional leave_room immediately hands team to Normal CPU without waiting for grace timeout', async () => {
    const srv = await startServer({ graceMs: 60_000 });
    const host = await connectClient(srv.port);
    const guest = await connectClient(srv.port);

    host.send({ type: 'create_room', playerName: 'StayHost' });
    const sHost = await host.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    guest.send({ type: 'join_room', roomCode: sHost.roomCode, playerName: 'Leaver' });
    await guest.waitFor((m) => m.type === 'session_assigned');

    guest.send({ type: 'set_ready', ready: true });
    await host.waitForNext(
      (m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready),
    );
    host.send({ type: 'start_match' });
    await Promise.all([
      host.waitFor((m) => m.type === 'match_init'),
      guest.waitFor((m) => m.type === 'match_init'),
    ]);

    const hostIdxBeforeLeave = host.messages.length;
    const t0 = Date.now();
    guest.send({ type: 'leave_room' });

    const cpuTick = await host.waitFor<Extract<ServerMessage, { type: 'match_tick' }>>(
      (m) =>
        m.type === 'match_tick' &&
        m.snapshot.teams[1]?.isCpu === true &&
        m.snapshot.teams[1]?.cpuDifficulty === 'normal',
      3_000,
      hostIdxBeforeLeave,
    );
    const elapsed = Date.now() - t0;
    expect(cpuTick.snapshot.teams[1].isCpu).toBe(true);
    expect(elapsed).toBeLessThan(3_000); // Well below 60_000ms graceMs!
  });

  it('6. MATCH_OVER full Fog reveal + Host rematch back to LOBBY + static HTTP traversal returns 404', async () => {
    // Prepare a temp distDir with an index.html and a disallowed .env file
    const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbw-dist-'));
    tempDirs.push(distDir);
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>OK</body></html>');
    fs.writeFileSync(path.join(distDir, '.env'), 'SECRET=1');

    const srv = await startServer({ distDir });

    // Static HTTP checks
    const okRes = await httpGet(srv.port, '/');
    expect(okRes.status).toBe(200);
    expect(okRes.headers['content-type']).toContain('text/html');
    expect(okRes.body).toContain('OK');

    fs.writeFileSync(path.join(distDir, 'a.mp3'), 'ID3');
    expect((await httpGet(srv.port, '/a.mp3')).headers['content-type']).toBe('audio/mpeg');

    const trav1 = await httpGet(srv.port, '/../../package.json');
    expect(trav1.status).toBe(404);

    const trav2 = await httpGet(srv.port, '/%2e%2e/%2e%2e/package.json');
    expect(trav2.status).toBe(404);

    const disallowedExt = await httpGet(srv.port, '/.env');
    expect(disallowedExt.status).toBe(404);

    // Set up a 2-human Fog of War match on narrow pedestals so Player 1 walks right into water -> instant MATCH_OVER!
    const p1 = await connectClient(srv.port);
    const p2 = await connectClient(srv.port);

    p1.send({ type: 'create_room', playerName: 'RematchHost' });
    const s1 = await p1.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    p2.send({ type: 'join_room', roomCode: s1.roomCode, playerName: 'RematchGuest' });
    await p2.waitFor((m) => m.type === 'session_assigned');

    const { mapJson } = buildTwoIslandCustomMap({
      name: 'Tiny Pedestals',
      p0: { x: 24, z: 24, radius: 3, height: 9 },
      p1: { x: 102, z: 102, radius: 5, height: 12 },
    });
    p1.send({ type: 'set_custom_map', mapJson });
    await p2.waitForNext((m) => m.type === 'room_state' && m.customMapSummary !== null);

    p1.send({ type: 'update_room_config', fogOfWar: true, fogVisionRadius: 14 });
    p1.send({ type: 'update_team_roster', nations: ['poland'] });
    p2.send({ type: 'update_team_roster', nations: ['germany'] });
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext(
      (m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready),
    );

    p1.send({ type: 'start_match' });
    const init1 = await p1.waitFor<Extract<ServerMessage, { type: 'match_init' }>>(
      (m) => m.type === 'match_init',
    );
    // Before MATCH_OVER, P1 only sees its own unit (Team 1 is hidden in Fog)
    expect(init1.snapshot.units).toHaveLength(1);
    expect(init1.snapshot.units[0].teamIndex).toBe(0);

    // Wait for Team 0 ACTING, then walk off the 3-voxel pedestal into water!
    await p1.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'ACTING' && m.snapshot.activeTeamIndex === 0,
      6_000,
    );
    p1.send({
      type: 'input',
      seq: 1,
      moveX: 1,
      moveZ: 0,
      jumpPressed: true,
      jumpHeld: false,
      firePressed: false,
      fireHeld: false,
      aimMode: 'absolute',
      aimYaw: Math.PI / 2,
      aimPitch: 0,
    });

    // Wait for MATCH_OVER tick on P1 -> full Fog reveal must now expose BOTH teams' units!
    const matchOverTick = await p1.waitFor<Extract<ServerMessage, { type: 'match_tick' }>>(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'MATCH_OVER',
      10_000,
    );
    expect(matchOverTick.snapshot.winnerTeamIndex).toBe(1);
    expect(matchOverTick.snapshot.units).toHaveLength(2);
    expect(matchOverTick.snapshot.units.some((u) => u.teamIndex === 1 && u.nationId === 'germany')).toBe(
      true,
    );

    // Room status transitions to MATCH_OVER
    await p1.waitFor(
      (m) => m.type === 'room_state' && m.status === 'MATCH_OVER',
      5_000,
    );

    // Host sends rematch -> both players return to LOBBY preserving players & teams
    const p1IdxBeforeRematch = p1.messages.length;
    const p2IdxBeforeRematch = p2.messages.length;
    p1.send({ type: 'rematch' });

    const [p1Lobby, p2Lobby] = await Promise.all([
      p1.waitFor<Extract<ServerMessage, { type: 'room_state' }>>(
        (m) => m.type === 'room_state' && m.status === 'LOBBY',
        5_000,
        p1IdxBeforeRematch,
      ),
      p2.waitFor<Extract<ServerMessage, { type: 'room_state' }>>(
        (m) => m.type === 'room_state' && m.status === 'LOBBY',
        5_000,
        p2IdxBeforeRematch,
      ),
    ]);

    expect(p1Lobby.players).toHaveLength(2);
    expect(p2Lobby.players).toHaveLength(2);
    expect(p1Lobby.players.every((p) => p.connected && !p.ready)).toBe(true);
  });

  it('limits how often one socket can start watching', async () => {
    const srv = await startServer();
    const [host, guest, nosy] = [await connectClient(srv.port), await connectClient(srv.port), await connectClient(srv.port)];
    const next = (c: TestWsClient, type: ServerMessage['type']) => c.waitForNext((m) => m.type === type);
    let pending = next(host, 'session_assigned');
    host.send({ type: 'create_room', playerName: 'Host' });
    const { roomCode } = (await pending) as Extract<ServerMessage, { type: 'session_assigned' }>;
    pending = next(guest, 'session_assigned');
    guest.send({ type: 'join_room', roomCode, playerName: 'Guest' });
    await pending;
    pending = next(guest, 'room_state');
    guest.send({ type: 'set_ready', ready: true });
    await pending;
    pending = next(host, 'match_init');
    host.send({ type: 'start_match' });
    await pending;

    let refused = '';
    for (let i = 0; i < 12 && !refused; i++) {
      pending = nosy.waitForNext((m) => m.type === 'session_assigned' || m.type === 'error');
      nosy.send({ type: 'join_room', roomCode, playerName: 'Nosy', watch: true });
      const answer = await pending;
      if (answer.type === 'error') refused = answer.code;
      else nosy.send({ type: 'leave_room' });
    }
    expect(refused).toBe('RATE_LIMITED');
  });

  it('7. Caps, rate limits, ping/pong, invalid token, empty lobby eviction, and all-offline grace expiry cleanup', async () => {
    const srv = await startServer({
      maxRooms: 1,
      graceMs: 150,
      idleLobbyMs: 120,
    });

    const c1 = await connectClient(srv.port);
    const c2 = await connectClient(srv.port);

    // Ping / pong echo
    c1.send({ type: 'ping', clientTime: 123456 });
    const pong = await c1.waitFor<Extract<ServerMessage, { type: 'pong' }>>(
      (m) => m.type === 'pong',
    );
    expect(pong.clientTime).toBe(123456);

    // Create 1 room -> hits maxRooms: 1
    c1.send({ type: 'create_room', playerName: 'OnlyHost' });
    const s1 = await c1.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );

    c2.send({ type: 'create_room', playerName: 'BlockedHost' });
    const fullErr = await c2.waitForNext<Extract<ServerMessage, { type: 'error' }>>(
      (m) => m.type === 'error',
    );
    expect(fullErr.code).toBe('SERVER_FULL');

    // Invalid reconnect token returns INVALID_TOKEN
    c2.send({
      type: 'join_room',
      roomCode: s1.roomCode,
      playerName: 'Spoofer',
      reconnectToken: '00000000000000000000000000000000',
    });
    const badTokErr = await c2.waitForNext<Extract<ServerMessage, { type: 'error' }>>(
      (m) => m.type === 'error',
    );
    expect(badTokErr.code).toBe('INVALID_TOKEN');

    // Failed join_room cap (10/min -> 11th returns RATE_LIMITED; 1 already failed above)
    for (let i = 0; i < 9; i++) {
      c2.send({ type: 'join_room', roomCode: 'ZZZZZZ', playerName: 'Prober' });
      const err = await c2.waitForNext<Extract<ServerMessage, { type: 'error' }>>(
        (m) => m.type === 'error',
      );
      expect(err.code).toBe('ROOM_NOT_FOUND');
    }
    c2.send({ type: 'join_room', roomCode: 'ZZZZZZ', playerName: 'Prober' });
    const rateErr = await c2.waitForNext<Extract<ServerMessage, { type: 'error' }>>(
      (m) => m.type === 'error',
    );
    expect(rateErr.code).toBe('RATE_LIMITED');

    // Disconnect only host in LOBBY -> empty lobby evicts after idleLobbyMs (120ms)
    c1.terminate();
    await new Promise((r) => setTimeout(r, 250));
    expect(srv.roomManager.getRoomCount()).toBe(0);

    // Start a 1-Human + 1-CPU match, then disconnect only human -> all grace expire closes room
    const c3 = await connectClient(srv.port);
    c3.send({ type: 'create_room', playerName: 'SoloHost' });
    const s3 = await c3.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    c3.send({
      type: 'update_room_config',
      teamSlots: [{ kind: 'human' }, { kind: 'cpu', cpuDifficulty: 'easy' }],
    });
    await c3.waitForNext((m) => m.type === 'room_state' && m.teamSlots[1]?.kind === 'cpu');
    c3.send({ type: 'start_match' });
    await c3.waitFor((m) => m.type === 'match_init');
    expect(srv.roomManager.getRoomCount()).toBe(1);
    expect(srv.roomManager.getRoom(s3.roomCode)?.getStatus()).toBe('PLAYING');

    c3.terminate();
    await new Promise((r) => setTimeout(r, 300));
    expect(srv.roomManager.getRoomCount()).toBe(0);
  });

  it('8a. Opponent reconnect while active player is charging does NOT prematurely release active player weapon', async () => {
    const srv = await startServer({ graceMs: 5_000 });
    const p1 = await connectClient(srv.port);
    const p2 = await connectClient(srv.port);

    p1.send({ type: 'create_room', playerName: 'Charger' });
    const s1 = await p1.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    p2.send({ type: 'join_room', roomCode: s1.roomCode, playerName: 'Dropper' });
    const s2 = await p2.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );

    const { mapJson } = buildTwoIslandCustomMap({ bridge: true });
    p1.send({ type: 'set_custom_map', mapJson });
    await p2.waitForNext((m) => m.type === 'room_state' && m.customMapSummary !== null);
    p1.send({ type: 'update_team_roster', nations: ['poland'] });
    p2.send({ type: 'update_team_roster', nations: ['usa'] });
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext(
      (m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready),
    );

    p1.send({ type: 'start_match' });
    await Promise.all([
      p1.waitFor((m) => m.type === 'match_init'),
      p2.waitFor((m) => m.type === 'match_init'),
    ]);

    // Wait for Team 0 (P1) ACTING
    await p1.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'ACTING' && m.snapshot.activeTeamIndex === 0,
      6_000,
    );

    // P2 drops offline during P1's turn
    const p1IdxAtDrop = p1.messages.length;
    p2.terminate();
    await p1.waitFor(
      (m) => m.type === 'room_state' && m.players.some((p) => p.playerId === s2.playerId && !p.connected),
      4_000,
      p1IdxAtDrop,
    );

    // P1 begins charging Bazooka (1.1s charge duration)
    p1.send({
      type: 'input',
      seq: 1,
      moveX: 0,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      firePressed: true,
      fireHeld: true,
      aimMode: 'absolute',
      aimYaw: Math.PI / 2,
      aimPitch: 0.25,
    });
    await p1.waitForNext((m) => m.type === 'match_tick' && m.snapshot.isCharging, 4_000);

    // While P1 is actively holding charge, P2 reconnects!
    const p1IdxBeforeRejoin = p1.messages.length;
    const p2Rejoined = await connectClient(srv.port);
    p2Rejoined.send({
      type: 'join_room',
      roomCode: s1.roomCode,
      playerName: 'Dropper',
      reconnectToken: s2.reconnectToken,
    });
    await p2Rejoined.waitFor((m) => m.type === 'match_init', 4_000);

    // Wait for 3 more match_ticks (~150ms) while P1 is still holding fireHeld: true
    const ticksAfterRejoinStart = p1.messages
      .slice(p1IdxBeforeRejoin)
      .filter((m) => m.type === 'match_tick').length;
    await p1.waitFor(
      () =>
        p1.messages
          .slice(p1IdxBeforeRejoin)
          .filter((m) => m.type === 'match_tick').length >=
        ticksAfterRejoinStart + 3,
      4_000,
    );

    // P1 must STILL be charging in ACTING — no premature WEAPON_FIRED!
    const ticksSinceRejoin = p1.messages
      .slice(p1IdxBeforeRejoin)
      .filter((m): m is Extract<ServerMessage, { type: 'match_tick' }> => m.type === 'match_tick');
    expect(ticksSinceRejoin.length).toBeGreaterThanOrEqual(3);
    for (const t of ticksSinceRejoin) {
      expect(t.events.some((e) => e.type === 'WEAPON_FIRED')).toBe(false);
      expect(t.snapshot.phase).toBe('ACTING');
      expect(t.snapshot.isCharging).toBe(true);
    }

    // Now P1 releases fire -> Bazooka fires cleanly
    const p1IdxBeforeRelease = p1.messages.length;
    p1.send({
      type: 'input',
      seq: 2,
      moveX: 0,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      firePressed: false,
      fireHeld: false,
      aimMode: 'absolute',
      aimYaw: Math.PI / 2,
      aimPitch: 0.25,
    });
    const firedTick = await p1.waitFor<Extract<ServerMessage, { type: 'match_tick' }>>(
      (m) => m.type === 'match_tick' && m.events.some((e) => e.type === 'WEAPON_FIRED'),
      4_000,
      p1IdxBeforeRelease,
    );
    expect(firedTick.events.some((e) => e.type === 'WEAPON_FIRED')).toBe(true);
  });

  it('8b. Reconnecting during MATCH_OVER does NOT cancel finishedRoomTimer eviction', async () => {
    const srv = await startServer({ finishedRoomMs: 400 });
    const p1 = await connectClient(srv.port);
    const p2 = await connectClient(srv.port);

    p1.send({ type: 'create_room', playerName: 'EndHost' });
    const s1 = await p1.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    p2.send({ type: 'join_room', roomCode: s1.roomCode, playerName: 'EndGuest' });
    const s2 = await p2.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );

    const { mapJson } = buildTwoIslandCustomMap({
      name: 'Fast End',
      p0: { x: 24, z: 24, radius: 3, height: 9 },
      p1: { x: 102, z: 102, radius: 5, height: 12 },
    });
    p1.send({ type: 'set_custom_map', mapJson });
    await p2.waitForNext((m) => m.type === 'room_state' && m.customMapSummary !== null);
    p1.send({ type: 'update_team_roster', nations: ['poland'] });
    p2.send({ type: 'update_team_roster', nations: ['germany'] });
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext(
      (m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready),
    );
    p1.send({ type: 'start_match' });
    await Promise.all([
      p1.waitFor((m) => m.type === 'match_init'),
      p2.waitFor((m) => m.type === 'match_init'),
    ]);

    // Walk P1 into water to trigger MATCH_OVER
    await p1.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'ACTING' && m.snapshot.activeTeamIndex === 0,
      6_000,
    );
    p1.send({
      type: 'input',
      seq: 1,
      moveX: 1,
      moveZ: 0,
      jumpPressed: true,
      jumpHeld: false,
      firePressed: false,
      fireHeld: false,
      aimMode: 'absolute',
      aimYaw: Math.PI / 2,
      aimPitch: 0,
    });

    await p1.waitFor((m) => m.type === 'room_state' && m.status === 'MATCH_OVER', 10_000);
    expect(srv.roomManager.getRoomCount()).toBe(1);

    // P2 reconnects (replaces socket with valid reconnectToken) during MATCH_OVER
    const p2Rejoined = await connectClient(srv.port);
    p2Rejoined.send({
      type: 'join_room',
      roomCode: s1.roomCode,
      playerName: 'EndGuest',
      reconnectToken: s2.reconnectToken,
    });
    const rejoinInit = await p2Rejoined.waitFor<Extract<ServerMessage, { type: 'match_init' }>>(
      (m) => m.type === 'match_init',
      4_000,
    );
    expect(rejoinInit.snapshot.phase).toBe('MATCH_OVER');

    // finishedRoomTimer (400ms) must STILL evict the room!
    await new Promise((r) => setTimeout(r, 550));
    expect(srv.roomManager.getRoomCount()).toBe(0);
  });

  // ---- Side View online ----
  type RoomStateMsg = Extract<ServerMessage, { type: 'room_state' }>;
  type MatchInitMsg = Extract<ServerMessage, { type: 'match_init' }>;

  async function openSideRoom(
    srv: TestServerHandle,
    config: Record<string, unknown> = {},
    rosters = false,
  ) {
    const p1 = await connectClient(srv.port);
    const p2 = await connectClient(srv.port);
    p1.send({ type: 'create_room', playerName: 'SideHost' });
    const s1 = await p1.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    p2.send({ type: 'join_room', roomCode: s1.roomCode, playerName: 'SideGuest' });
    const s2 = await p2.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    p1.send({ type: 'update_room_config', gameMode: 'side', seed: 'side-online-1' });
    await p2.waitForNext((m) => m.type === 'room_state' && m.configSummary.gameMode === 'side');
    if (Object.keys(config).length > 0) {
      p1.send({ type: 'update_room_config', ...config });
      await p2.waitForNext((m) => m.type === 'room_state' && m.configSummary.fogOfWar === config.fogOfWar);
    }
    p1.send({
      type: 'update_team_roster',
      nations: ['poland', 'usa'],
      ...(rosters ? { ballNames: ['Alpha1', 'Alpha2'] } : {}),
    });
    p2.send({
      type: 'update_team_roster',
      nations: ['usa', 'poland'],
      ...(rosters ? { ballNames: ['Bravo1', 'Bravo2'] } : {}),
    });
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext((m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready));
    return { p1, p2, s1, s2 };
  }

  const replay = (init: MatchInitMsg, msgs: ServerMessage[]): RemoteMatchView => {
    const view = new RemoteMatchView();
    view.applyMatchInit(init);
    for (const m of msgs) if (m.type === 'match_tick') view.applyTick(m);
    return view;
  };

  const sameGrid = (a: Uint8Array, b: Uint8Array) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

  it('9. Side View room: config and style travel, strip RLE init, shot deltas keep both clients equal to the server, reconnect restores the strip', async () => {
    const srv = await startServer({ graceMs: 5_000 });
    const { p1, p2, s1, s2 } = await openSideRoom(srv);
    p1.send({ type: 'update_room_config', stripStyle: 'cavern' });
    const rs = await p2.waitForNext<RoomStateMsg>(
      (m) => m.type === 'room_state' && m.configSummary.stripStyle === 'cavern',
    );
    expect(rs.configSummary.gameMode).toBe('side');
    await p1.waitFor((m) => m.type === 'room_state' && m.configSummary.stripStyle === 'cavern');
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext((m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready));

    p1.send({ type: 'start_match' });
    const [init1, init2] = await Promise.all([
      p1.waitFor<MatchInitMsg>((m) => m.type === 'match_init'),
      p2.waitFor<MatchInitMsg>((m) => m.type === 'match_init'),
    ]);
    expect(init1.config.gameMode).toBe('side');
    expect(init1.config.stripStyle).toBe('cavern');
    expect(init1.terrain.kind).toBe('rle');
    if (init1.terrain.kind !== 'rle') throw new Error('Expected RLE');
    expect(init1.terrain.sizeZ).toBe(8);
    const decoded = decodeVoxelsRle(
      decodeBase64(init1.terrain.voxelsRle)!,
      init1.terrain.sizeX * init1.terrain.sizeY * init1.terrain.sizeZ,
    )!;
    expect(decoded).not.toBeNull();
    const pristine = replay(init1, []);
    expect(pristine.grid.strip).toBeTruthy();
    expect(sameGrid(pristine.grid.rawData(), decoded)).toBe(true);

    await p1.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'ACTING' && m.snapshot.activeTeamIndex === 0,
      6_000,
    );
    const input = (seq: number, fire: boolean) =>
      ({
        type: 'input', seq, moveX: 0, moveZ: 0, jumpPressed: false, jumpHeld: false,
        firePressed: fire, fireHeld: fire, aimMode: 'absolute', aimYaw: Math.PI / 2, aimPitch: -0.5,
      }) as const;
    p1.send({ type: 'action', kind: 'select_weapon', weaponId: 'bazooka' });
    p1.send(input(1, true));
    await p1.waitForNext((m) => m.type === 'match_tick' && m.snapshot.isCharging, 8_000);
    p1.send(input(2, false));
    await p1.waitFor(
      (m) => m.type === 'match_tick' && Array.isArray(m.voxelDeltas) && m.voxelDeltas.length > 0,
      10_000,
    );
    await p2.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'ACTING' && m.snapshot.activeTeamIndex === 1,
      15_000,
    );

    const room = srv.roomManager.getRoom(s1.roomCode) as unknown as { engine: { grid: VoxelGrid } };
    let v1 = replay(init1, p1.messages);
    let v2 = replay(init2, p2.messages);
    for (let i = 0; i < 30 && !sameGrid(v1.grid.rawData(), room.engine.grid.rawData()); i++) {
      await new Promise((r) => setTimeout(r, 100));
      v1 = replay(init1, p1.messages);
      v2 = replay(init2, p2.messages);
    }
    expect(sameGrid(v1.grid.rawData(), pristine.grid.rawData())).toBe(false);
    expect(sameGrid(v1.grid.rawData(), v2.grid.rawData())).toBe(true);
    expect(sameGrid(v1.grid.rawData(), room.engine.grid.rawData())).toBe(true);

    // Reconnect (Review Focus 2): P2 gets the current strip, steel intact.
    p2.terminate();
    await p1.waitForNext(
      (m) => m.type === 'room_state' && m.players.some((p) => p.playerId === s2.playerId && !p.connected),
    );
    const p2b = await connectClient(srv.port);
    p2b.send({ type: 'join_room', roomCode: s1.roomCode, playerName: 'SideGuest', reconnectToken: s2.reconnectToken });
    const reInit = await p2b.waitFor<MatchInitMsg>((m) => m.type === 'match_init');
    expect(reInit.terrain.kind).toBe('rle');
    expect(reInit.config.gameMode).toBe('side');
    const re = replay(reInit, []);
    expect(re.grid.strip).toBeTruthy();
    const steel = (g: VoxelGrid) => g.rawData().reduce((n, v) => n + (v === VoxelMaterial.STEEL ? 1 : 0), 0);
    expect(steel(re.grid)).toBe(steel(pristine.grid));
    expect(steel(re.grid)).toBeGreaterThan(0);
    expect(sameGrid(re.grid.rawData(), room.engine.grid.rawData())).toBe(true);
  });

  it('with it on in a 3D room, both clients and the server have the same island', async () => {
    const srv = await startServer();
    const { p1, p2, s1 } = await openSideRoom(srv);
    p1.send({ type: 'update_room_config', gameMode: 'classic', ropeAnchors: true });
    await p2.waitForNext((m) => m.type === 'room_state' && m.configSummary.gameMode === 'classic' && m.configSummary.ropeAnchors);
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext((m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready));
    p1.send({ type: 'start_match' });
    const [init1, init2] = await Promise.all([
      p1.waitFor<MatchInitMsg>((m) => m.type === 'match_init'),
      p2.waitFor<MatchInitMsg>((m) => m.type === 'match_init'),
    ]);
    expect(init1.config.ropeAnchors).toBe(true);
    // sent whole: rocks are placed by ray maths, which browsers need not round alike
    expect(init1.terrain.kind).toBe('rle');
    const room = srv.roomManager.getRoom(s1.roomCode) as unknown as { engine: { grid: VoxelGrid } };
    const server = room.engine.grid;
    expect(sameGrid(replay(init1, []).grid.rawData(), server.rawData())).toBe(true);
    expect(sameGrid(replay(init2, []).grid.rawData(), server.rawData())).toBe(true);
  });

  it.each([
    ['a deep sea in 3D', { gameMode: 'classic', sea: 'deep' }],
    ['a random sea in 3D', { gameMode: 'classic', sea: 'random' }],
    ['a deep sea in Side View', { sea: 'deep' }],
    ['a random sea in Forts', { gameMode: 'forts', sea: 'random' }],
    ['the Lagoon', { stripStyle: 'lagoon' }],
  ] as const)('%s reaches both clients whole, water and all', async (_name, patch) => {
    const srv = await startServer();
    const { p1, p2, s1 } = await openSideRoom(srv);
    p1.send({ type: 'update_room_config', ...patch });
    await p2.waitForNext((m) => m.type === 'room_state' && Object.entries(patch).every(([k, v]) => (m.configSummary as unknown as Record<string, unknown>)[k] === v));
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext((m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready));
    p1.send({ type: 'start_match' });
    const inits = await Promise.all([p1, p2].map((p) => p.waitFor<MatchInitMsg>((m) => m.type === 'match_init')));
    const room = srv.roomManager.getRoom(s1.roomCode) as unknown as { engine: { grid: VoxelGrid; waterLevel: number } };
    const { grid, waterLevel } = room.engine;
    const side = inits[0].config.gameMode === 'side' ? 'side' : 'classic';
    const normal = getBoardPreset(side, inits[0].config.mapSize!);
    expect([grid.sizeY, waterLevel]).toEqual([normal.sizeY + 16, normal.initialWaterLevel + 12]);
    for (const init of inits) {
      expect(seaOf(init.config)).not.toBe('normal');
      const view = replay(init, []);
      expect(view.waterLevel).toBe(waterLevel);
      expect(sameGrid(view.grid.rawData(), grid.rawData())).toBe(true);
    }
  });

  it('with it on, both clients and the server have the same strip', async () => {
    const srv = await startServer();
    const { p1, p2, s1 } = await openSideRoom(srv);
    p1.send({ type: 'update_room_config', stripStyle: 'spires', ropeAnchors: true, sea: 'normal' });
    await p2.waitForNext((m) => m.type === 'room_state' && m.configSummary.ropeAnchors);
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext((m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready));
    p1.send({ type: 'start_match' });
    const [init1, init2] = await Promise.all([
      p1.waitFor<MatchInitMsg>((m) => m.type === 'match_init'),
      p2.waitFor<MatchInitMsg>((m) => m.type === 'match_init'),
    ]);
    expect(init1.config.ropeAnchors).toBe(true);

    const room = srv.roomManager.getRoom(s1.roomCode) as unknown as { engine: { grid: VoxelGrid } };
    const server = room.engine.grid;
    expect(sameGrid(replay(init1, []).grid.rawData(), server.rawData())).toBe(true);
    expect(sameGrid(replay(init2, []).grid.rawData(), server.rawData())).toBe(true);

    const preset = getBoardPreset('side', init1.config.mapSize!);
    const opts = {
      seed: init1.config.seed,
      style: 'spires' as const,
      biome: init1.config.biome,
      waterLevel: preset.initialWaterLevel,
    };
    const strip = (ropeAnchors: boolean) => {
      const grid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ, { strip: true });
      return { grid, ...generateStrip(grid, { ...opts, ropeAnchors }) };
    };
    const again = strip(true);
    expect(sameGrid(again.grid.rawData(), server.rawData())).toBe(true);
    expect(sameGrid(strip(false).grid.rawData(), server.rawData())).toBe(false);
    const { plane } = drawStripTerrain(preset.sizeX, preset.sizeY, opts);
    const isLand = (x: number, y: number) => plane[y * preset.sizeX + x] !== 0;
    expect(groundWithoutAnchor(again.grid, opts.waterLevel, isLand)).toEqual([]);
  });

  it('10. Switching to Side View turns fog off and clears a custom map; custom maps are refused in Side View', async () => {
    const srv = await startServer();
    const host = await connectClient(srv.port);
    host.send({ type: 'create_room', playerName: 'H' });
    const s = await host.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    const guest = await connectClient(srv.port);
    guest.send({ type: 'join_room', roomCode: s.roomCode, playerName: 'G' });
    await guest.waitFor((m) => m.type === 'session_assigned');
    guest.send({ type: 'set_ready', ready: true });
    const { mapJson } = buildTwoIslandCustomMap({});
    host.send({ type: 'update_room_config', fogOfWar: true });
    host.send({ type: 'set_custom_map', mapJson });
    await host.waitForNext((m) => m.type === 'room_state' && m.customMapSummary !== null);
    expect(host.latestRoomState()!.configSummary.fogOfWar).toBe(true);

    host.send({ type: 'update_room_config', gameMode: 'side' });
    const side = await host.waitForNext<RoomStateMsg>(
      (m) => m.type === 'room_state' && m.configSummary.gameMode === 'side',
    );
    expect(side.configSummary.fogOfWar).toBe(false);
    expect(side.customMapSummary).toBeNull();

    // A 3D map is refused in Side View.
    host.send({ type: 'set_custom_map', mapJson });
    const err = await host.waitForNext<Extract<ServerMessage, { type: 'error' }>>((m) => m.type === 'error');
    expect(err.code).toBe('INVALID_MAP');
    expect(host.latestRoomState()!.customMapSummary).toBeNull();

    // Fog may be turned on again while already in Side View.
    host.send({ type: 'update_room_config', fogOfWar: true });
    await host.waitForNext((m) => m.type === 'room_state' && m.configSummary.fogOfWar === true);
    expect(host.latestRoomState()!.configSummary.gameMode).toBe('side');

    // A start request that still combines them is refused (state forced; the handlers prevent it).
    const room = srv.roomManager.getRoom(s.roomCode) as unknown as { customMapSummary: unknown };
    room.customMapSummary = { name: 'x', mapSize: 'small', biome: 'temperate', waterLevel: 6, spawnCount: 2, byteSize: 1 };
    guest.send({ type: 'set_ready', ready: true });
    await host.waitForNext((m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready));
    const before = host.messages.length;
    host.send({ type: 'start_match' });
    const startErr = await host.waitFor<Extract<ServerMessage, { type: 'error' }>>(
      (m) => m.type === 'error',
      4_000,
      before,
    );
    expect(startErr.code).toBe('INVALID_CONFIG');
  });

  it('11. Fog-on Side View: the snapshot hides out-of-range enemies while every ball is still named', async () => {
    const srv = await startServer();
    const { p1, p2 } = await openSideRoom(srv, { fogOfWar: true, fogVisionRadius: 10 }, true);
    expect(p1.latestRoomState()!.configSummary.fogOfWar).toBe(true);
    p1.send({ type: 'start_match' });
    const [init1, init2] = await Promise.all([
      p1.waitFor<MatchInitMsg>((m) => m.type === 'match_init'),
      p2.waitFor<MatchInitMsg>((m) => m.type === 'match_init'),
    ]);
    expect(init1.fogRle).toBeTruthy();
    expect(init1.snapshot.units.length).toBeGreaterThan(0);
    expect(init1.snapshot.units.every((u) => u.teamIndex === 0)).toBe(true);
    expect(init2.snapshot.units.every((u) => u.teamIndex === 1)).toBe(true);
    for (const init of [init1, init2]) {
      expect(init.config.teams.map((t) => t.ballNames)).toEqual([
        ['Alpha1', 'Alpha2'],
        ['Bravo1', 'Bravo2'],
      ]);
    }
    const roster = p1.latestRoomState()!.teamSlots.map((t) => t.ballNames);
    expect(roster).toEqual([['Alpha1', 'Alpha2'], ['Bravo1', 'Bravo2']]);
  });

  /** Player 1 on turn on the two-island map, with a ceiling of blocks 10 above its ball. */
  async function openRopeRoom(opts: { fog?: boolean; graceMs?: number } = {}) {
    const srv = await startServer({ graceMs: opts.graceMs ?? 60_000 });
    const p1 = await connectClient(srv.port);
    const p2 = await connectClient(srv.port);
    p1.send({ type: 'create_room', playerName: 'Alpha' });
    const s1 = await p1.waitFor<Extract<ServerMessage, { type: 'session_assigned' }>>(
      (m) => m.type === 'session_assigned',
    );
    p2.send({ type: 'join_room', roomCode: s1.roomCode, playerName: 'Bravo' });
    await p2.waitFor((m) => m.type === 'session_assigned');
    const { mapJson } = opts.fog
      ? buildTwoIslandCustomMap({ p0: { x: 22, z: 22 }, p1: { x: 106, z: 106 } })
      : buildTwoIslandCustomMap({});
    p1.send({ type: 'set_custom_map', mapJson });
    await p2.waitForNext((m) => m.type === 'room_state' && m.customMapSummary !== null);
    if (opts.fog) p1.send({ type: 'update_room_config', fogOfWar: true, fogVisionRadius: 14 });
    p1.send({ type: 'update_team_roster', nations: ['poland'] });
    p2.send({ type: 'update_team_roster', nations: ['usa'] });
    p2.send({ type: 'set_ready', ready: true });
    await p1.waitForNext((m) => m.type === 'room_state' && m.players.some((p) => !p.isHost && p.ready));
    p1.send({ type: 'start_match' });
    await p1.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.phase === 'ACTING' && m.snapshot.activeTeamIndex === 0,
      6_000,
    );
    const { engine } = srv.roomManager.getRoom(s1.roomCode) as unknown as { engine: MatchEngine };
    engine.mines.length = 0;
    const ball = engine.getActiveUnit()!;
    const y = Math.floor(ball.pos.y) + 10;
    for (let x = -3; x <= 3; x++) {
      for (let z = -3; z <= 3; z++) engine.grid.set(Math.floor(ball.pos.x) + x, y, Math.floor(ball.pos.z) + z, VoxelMaterial.STEEL);
    }
    let seq = 0;
    const send = (client: TestWsClient, extra: Partial<Extract<ClientMessage, { type: 'input' }>> = {}) =>
      client.send({
        type: 'input', seq: ++seq, moveX: 0, moveZ: 0, jumpPressed: false, jumpHeld: false,
        firePressed: false, fireHeld: false, aimMode: 'delta', aimYaw: 0, aimPitch: 0, ...extra,
      });
    return { p1, p2, engine, ball, send };
  }

  type Tick = Extract<ServerMessage, { type: 'match_tick' }>;
  const ticksFrom = (c: TestWsClient, from = 0) => c.messages.slice(from).filter((m): m is Tick => m.type === 'match_tick');
  const ropeOf = (m: ServerMessage) =>
    m.type === 'match_tick' && m.snapshot.activeTool?.kind === 'rope' ? m.snapshot.activeTool : null;

  /** Picks the rope, fires it straight up and waits until the pull has the ball in the air. */
  async function swing(rig: Awaited<ReturnType<typeof openRopeRoom>>) {
    const { p1, ball, send } = rig;
    p1.send({ type: 'action', kind: 'select_weapon', weaponId: 'rope' });
    send(p1, { firePressed: true, aimMode: 'absolute', aimYaw: Math.PI / 2, aimPitch: 1.4 });
    await p1.waitFor<Tick>((m) => ropeOf(m)?.standing === false, 8_000, 0, 'swinging');
    expect(ball.grounded).toBe(false);
  }

  it('a rope swing looks the same to both players', async () => {
    const rig = await openRopeRoom();
    const { p1, p2, send } = rig;
    await swing(rig);
    const length = ropeOf([...p1.messages].reverse().find((m) => ropeOf(m))!)!.length;
    send(p1, { reel: 1 });
    await p1.waitFor((m) => (ropeOf(m)?.length ?? Infinity) < length - 1, 8_000, 0, 'reeled in');
    send(p1, { jumpPressed: true });
    const from = p1.messages.length;
    const off = await p1.waitFor<Tick>(
      (m) => m.type === 'match_tick' && m.snapshot.activeTool === null, 8_000, from, 'let go',
    );
    await p2.waitFor((m) => m.type === 'match_tick' && m.tick >= off.tick, 8_000);
    const seen = (c: TestWsClient) =>
      new Map(ticksFrom(c).filter((m) => m.tick <= off.tick).map((m) => [m.tick, m.snapshot.activeTool]));
    const [a, b] = [seen(p1), seen(p2)];
    const shared = [...a.keys()].filter((t) => b.has(t));
    expect(shared.filter((t) => a.get(t)?.kind === 'rope').length).toBeGreaterThan(3);
    expect(shared.map((t) => b.get(t))).toEqual(shared.map((t) => a.get(t)));
    expect(b.get(off.tick)).toBeNull();
  });

  it('with fog on, the opponent\'s raw messages never contain "kind":"rope" or "weaponId":"rope"', async () => {
    const rig = await openRopeRoom({ fog: true });
    const { p1, p2, send } = rig;
    await swing(rig);
    send(p1, { reel: 1 });
    await p2.waitForNext((m) => m.type === 'match_tick');
    send(p1, { jumpPressed: true });
    const from = p1.messages.length;
    const off = await p1.waitFor<Tick>(
      (m) => m.type === 'match_tick' && m.snapshot.activeTool === null, 8_000, from, 'let go',
    );
    await p2.waitFor((m) => m.type === 'match_tick' && m.tick >= off.tick, 8_000);
    const mine = p1.rawFrames.join('\n');
    expect(mine).toContain('"kind":"rope"');
    expect(mine).toContain('"weaponId":"rope"');
    const theirs = p2.rawFrames.join('\n');
    expect(theirs).not.toContain('"kind":"rope"');
    expect(theirs).not.toContain('"weaponId":"rope"');
    expect(ticksFrom(p2).every((m) => m.snapshot.ropeLatchesLeft === 5)).toBe(true);
    expect(p1.latestSnapshot()!.ropeLatchesLeft).toBe(4);
  });

  const pogoOf = (m: ServerMessage) =>
    m.type === 'match_tick' && m.snapshot.activeTool?.kind === 'pogo' ? m.snapshot.activeTool : null;

  /** Gets on the Pogo Stick and holds Space until the second bounce, 5 blocks high. */
  async function bounce({ p1, send }: Awaited<ReturnType<typeof openRopeRoom>>) {
    p1.send({ type: 'action', kind: 'select_weapon', weaponId: 'pogo' });
    send(p1, { firePressed: true });
    await p1.waitFor((m) => pogoOf(m)?.bounce === 0, 8_000, 0, 'on the stick');
    send(p1, { jumpPressed: true, jumpHeld: true });
    await p1.waitFor((m) => pogoOf(m)?.bounce === 1, 8_000, 0, 'higher bounce');
  }

  it.each([false, true])('the Pogo Stick works online and fog hides it (fog %s)', async (fog) => {
    const rig = await openRopeRoom({ fog });
    const { p1, p2 } = rig;
    await bounce(rig);
    const from = p1.messages.length;
    p1.send({ type: 'action', kind: 'detach_pogo' });
    const off = await p1.waitFor<Tick>(
      (m) => m.type === 'match_tick' && m.snapshot.activeTool === null, 8_000, from, 'got off',
    );
    expect(off.snapshot.phase).toBe('ACTING');
    expect(off.snapshot.pogoUsedThisTurn).toBe(true);
    expect(off.snapshot.teams[0].ammo.pogo).toBe(1);
    await p2.waitFor((m) => m.type === 'match_tick' && m.tick >= off.tick, 8_000);
    const theirs = p2.rawFrames.join('\n');
    for (const sign of ['"kind":"pogo"', '"weaponId":"pogo"', '"pogoUsedThisTurn":true']) {
      expect(theirs.includes(sign), sign).toBe(!fog);
    }
  });

  it('a player leaving mid-bounce: the CPU takes over without the stick and the turn ends', async () => {
    const rig = await openRopeRoom();
    const { p1, p2 } = rig;
    await bounce(rig);
    const from = p2.messages.length;
    p1.send({ type: 'leave_room' });
    const taken = await p2.waitFor<Tick>(
      (m) => m.type === 'match_tick' && m.snapshot.teams[0].isCpu, 8_000, from, 'CPU takeover',
    );
    expect(taken.snapshot.activeTool).toBeNull();
    await p2.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.activeTeamIndex === 1, 30_000, from, 'turn ends',
    );
  });

  it('jump and backflip in one batch still make a backflip', async () => {
    const { p1, ball, send } = await openRopeRoom();
    const id = ball.id;
    const start = ball.pos.y;
    const from = p1.messages.length;
    send(p1, { jumpPressed: true, backflipPressed: true });
    await p1.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.units.find((u) => u.id === id)!.pos.y > start + 4.5,
      8_000, from, 'flip peak',
    );
  });

  it('a backflip followed by a plain input before the next tick still flips', async () => {
    const rig = await openRopeRoom();
    const { p1, ball, send } = rig;
    const id = ball.id;
    const start = ball.pos.y;
    const from = p1.messages.length;
    // Both frames leave in one go, so the server reads them before it ticks.
    send(p1, { jumpPressed: true, backflipPressed: true });
    send(p1, { backflipPressed: false });
    await p1.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.units.find((u) => u.id === id)!.pos.y > start + 4.5,
      8_000, from, 'flip peak',
    );
  });

  it.each(['leaving', 'timing out'])('a player %s mid-swing: the CPU takes over, the rope lets go, the turn ends', async (how) => {
    const rig = await openRopeRoom({ graceMs: how === 'leaving' ? 60_000 : 200 });
    const { p1, p2 } = rig;
    await swing(rig);
    const from = p2.messages.length;
    if (how === 'leaving') p1.send({ type: 'leave_room' });
    else p1.terminate();
    const taken = await p2.waitFor<Tick>(
      (m) => m.type === 'match_tick' && m.snapshot.teams[0].isCpu, 8_000, from, 'CPU takeover',
    );
    expect(taken.snapshot.activeTool).toBeNull();
    await p2.waitFor(
      (m) => m.type === 'match_tick' && m.snapshot.activeTeamIndex === 1, 30_000, from, 'turn ends',
    );
  });
});
