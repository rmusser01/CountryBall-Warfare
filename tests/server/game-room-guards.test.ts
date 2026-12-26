import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { GameRoom } from '../../server/GameRoom';
import { parseServerMessage, type ServerMessage } from '../../src/net/Protocol';
import { parseCustomMapJson, serializeCustomMap } from '../../src/sim/editor/CustomMapFormat';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import type { MatchEngine } from '../../src/sim/game/MatchEngine';
import { DEFAULT_ISLAND_PRESET, VoxelMaterial, type FortSlotDef } from '../../src/sim/game/Types';
import { WEAPONS } from '../../src/sim/game/Weapons';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

class FakeServerSocket {
  readyState: number = WebSocket.OPEN;
  sent: ServerMessage[] = [];

  send(raw: string): void {
    this.sent.push(JSON.parse(raw) as ServerMessage);
  }

  close(): void {
    this.readyState = WebSocket.CLOSED;
  }

  asWs(): WebSocket {
    return this as unknown as WebSocket;
  }
}

function makeValidCustomMapJson(): string {
  const grid = new VoxelGrid(128, 64, 128);
  for (let z = 20; z <= 100; z++) {
    for (let x = 20; x <= 100; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      for (let y = 1; y < 14; y++) {
        grid.set(x, y, z, VoxelMaterial.DIRT);
      }
      grid.set(x, 14, z, VoxelMaterial.GRASS);
    }
  }
  return JSON.stringify(
    serializeCustomMap({
      id: 'custom_guard_test',
      name: 'Alpine Citadel',
      mapSize: 'small',
      biome: 'alpine',
      waterLevel: 6,
      spawns: [
        { id: 's0', x: 35, y: 15, z: 35, teamIndex: 0 },
        { id: 's1', x: 85, y: 15, z: 85, teamIndex: 1 },
      ],
      updatedAt: 1,
      grid,
    }),
  );
}

function makeFortReadyCustomMapJson(teamCount: 2 | 3 | 4 = 2): string {
  const grid = new VoxelGrid(128, 64, 128);
  for (let z = 10; z <= 118; z++) {
    for (let x = 10; x <= 118; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      for (let y = 1; y < 14; y++) {
        grid.set(x, y, z, VoxelMaterial.DIRT);
      }
      grid.set(x, 14, z, VoxelMaterial.GRASS);
    }
  }

  const keepCoords: Array<[number, number]> = [
    [24, 28],
    [104, 28],
    [24, 100],
    [104, 100],
  ];
  const fortSlots: FortSlotDef[] = [];
  for (let t = 0; t < teamCount; t++) {
    const [kx, kz] = keepCoords[t];
    fortSlots.push({
      id: `t${t}_keep`,
      x: kx,
      y: 15,
      z: kz,
      ownerTeamIndex: t,
      isKeep: true,
      neighbors: [],
    });
  }
  fortSlots.push(
    {
      id: 't0_s1',
      x: 40,
      y: 15,
      z: 28,
      ownerTeamIndex: 0,
      isKeep: false,
      neighbors: [],
      bridgeTargetSlotId: 'mid_0',
    },
    {
      id: 't1_s1',
      x: 88,
      y: 15,
      z: 28,
      ownerTeamIndex: 1,
      isKeep: false,
      neighbors: [],
    },
    {
      id: 'mid_0',
      x: 64,
      y: 15,
      z: 28,
      ownerTeamIndex: null,
      isKeep: false,
      neighbors: [],
    },
  );

  return JSON.stringify(
    serializeCustomMap({
      id: `custom_fort_${teamCount}t`,
      name: `Custom ${teamCount}T Fort`,
      mapSize: 'small',
      biome: 'temperate',
      waterLevel: 6,
      spawns: [
        { id: 's0', x: 24, y: 15, z: 42, teamIndex: 0 },
        { id: 's1', x: 104, y: 15, z: 42, teamIndex: 1 },
      ],
      fortSlots,
      updatedAt: 2,
      grid,
    }),
  );
}

function makeSideMapJson(): string {
  const { grid } = new EditorSession({ mapSize: 'small', biome: 'alpine', view: 'side' });
  return JSON.stringify(
    serializeCustomMap({ id: 'side_guard', name: 'Strip', mapSize: 'small', biome: 'alpine', waterLevel: 6, spawns: [], grid }),
  );
}

describe('GameRoom and side view maps', () => {
  const open = () => {
    const room = new GameRoom({ roomCode: 'SV23CD' });
    const ws = new FakeServerSocket();
    const host = room.addHostPlayer(ws.asWs(), 'Host');
    const send = (msg: Parameters<GameRoom['handleMessage']>[1]) => room.handleMessage(host, msg);
    const last = <T extends ServerMessage['type']>(type: T) =>
      ws.sent.filter((m): m is Extract<ServerMessage, { type: T }> => m.type === type).at(-1);
    send({ type: 'update_room_config', teamSlots: [{ kind: 'human' }, { kind: 'cpu', cpuDifficulty: 'normal' }] });
    return { room, send, last };
  };

  it('a side room accepts a side map and starts on it', () => {
    const { room, send, last } = open();
    send({ type: 'update_room_config', gameMode: 'side' });
    send({ type: 'set_custom_map', mapJson: makeSideMapJson() });
    expect(last('room_state')!.customMapSummary).toMatchObject({ name: 'Strip', view: 'side', mapSize: 'small' });
    send({ type: 'start_match' });
    const { engine } = room as unknown as { engine: { grid: VoxelGrid; config: { gameMode: string } } };
    const file = parseCustomMapJson(makeSideMapJson());
    if (!file.ok) throw new Error(file.error);
    expect([engine.config.gameMode, engine.grid.strip]).toEqual(['side', true]);
    expect(engine.grid.rawData()).toEqual(file.grid.rawData());
    room.close();
  });

  it('a map of the wrong kind is refused', () => {
    for (const [gameMode, mapJson] of [
      ['side', makeValidCustomMapJson()],
      ['classic', makeSideMapJson()],
    ] as const) {
      const { room, send, last } = open();
      send({ type: 'update_room_config', gameMode });
      send({ type: 'set_custom_map', mapJson });
      expect(last('error')).toMatchObject({ code: 'INVALID_MAP', message: 'That map is for a different game mode.' });
      expect(last('room_state')!.customMapSummary).toBeNull();
      room.close();
    }
  });

  it('changing mode drops a map that does not fit', () => {
    for (const [from, mapJson, to] of [
      ['side', makeSideMapJson(), 'classic'],
      ['classic', makeValidCustomMapJson(), 'side'],
    ] as const) {
      const { room, send, last } = open();
      send({ type: 'update_room_config', gameMode: from });
      send({ type: 'set_custom_map', mapJson });
      expect(last('room_state')!.customMapSummary).not.toBeNull();
      send({ type: 'update_room_config', gameMode: to });
      expect(last('room_state')!.customMapSummary).toBeNull();
      room.close();
    }
  });
});

describe('GameRoom final-fix guards', () => {
  it('ignores preset, biome, mapSize, and countryMap patches in handleUpdateRoomConfig while a custom map is active', () => {
    const room = new GameRoom({ roomCode: 'AB23CD' });
    const hostWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');

    room.handleMessage(hostId, { type: 'set_custom_map', mapJson: makeValidCustomMapJson() });

    const statesBefore = hostWs.sent.filter(
      (m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state',
    );
    const afterCustom = statesBefore[statesBefore.length - 1];
    expect(afterCustom.customMapSummary?.name).toBe('Alpine Citadel');
    expect(afterCustom.configSummary.biome).toBe('alpine');
    expect(afterCustom.configSummary.mapSize).toBe('small');
    const prevPreset = afterCustom.configSummary.preset;

    // Attempt to mutate preset, biome, mapSize, and countryMap alongside a valid match rule (turnSeconds)
    room.handleMessage(hostId, {
      type: 'update_room_config',
      preset: 'country',
      countryMap: { layout: 'single', countries: ['japan'] },
      biome: 'desert',
      mapSize: 'large',
      turnSeconds: 60,
    });

    const statesAfter = hostWs.sent.filter(
      (m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state',
    );
    const latest = statesAfter[statesAfter.length - 1];
    expect(latest.configSummary.preset).toBe(prevPreset);
    expect(latest.configSummary.countryMap).toBeUndefined();
    expect(latest.configSummary.biome).toBe('alpine');
    expect(latest.configSummary.mapSize).toBe('small');
    expect(latest.configSummary.turnSeconds).toBe(60);

    // Clearing the custom map allows updating preset/biome/mapSize/countryMap again
    room.handleMessage(hostId, { type: 'set_custom_map', mapJson: null });
    room.handleMessage(hostId, {
      type: 'update_room_config',
      preset: 'canyon_mesa',
      biome: 'desert',
      mapSize: 'medium',
      countryMap: { layout: 'single', countries: ['japan'] },
    });
    const statesCleared = hostWs.sent.filter(
      (m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state',
    );
    const cleared = statesCleared[statesCleared.length - 1];
    expect(cleared.configSummary.preset).toBe('canyon_mesa');
    expect(cleared.configSummary.biome).toBe('desert');
    expect(cleared.configSummary.mapSize).toBe('medium');
    expect(cleared.configSummary.countryMap).toEqual({ layout: 'single', countries: ['japan'] });

    room.close();
  });

  it('starts matches with a 5s retreat by default and passes the host setting through', () => {
    for (const [patch, expected] of [[undefined, 5], [3, 3], [0, 0]] as const) {
      const room = new GameRoom({ roomCode: 'CD45EG' });
      const hostId = room.addHostPlayer(new FakeServerSocket().asWs(), 'Host');
      room.handleMessage(hostId, {
        type: 'update_room_config',
        teamSlots: [{ kind: 'human' }, { kind: 'cpu', cpuDifficulty: 'normal' }],
        ...(patch === undefined ? {} : { retreatSeconds: patch }),
      });
      room.handleMessage(hostId, { type: 'start_match' });
      const engine = (room as unknown as { engine: { config: { retreatSeconds?: number } } }).engine;
      expect(engine.config.retreatSeconds).toBe(expected);
      room.close();
    }
  });

  it('a release report is not lost when another input arrives before the next tick', () => {
    const room = new GameRoom({ roomCode: 'CD45EG' });
    const hostId = room.addHostPlayer(new FakeServerSocket().asWs(), 'Host');
    room.handleMessage(hostId, {
      type: 'update_room_config',
      teamSlots: [{ kind: 'human' }, { kind: 'cpu', cpuDifficulty: 'normal' }],
    });
    room.handleMessage(hostId, { type: 'start_match' });
    const internal = room as unknown as { stepSimulationOnce: () => void };
    const engine = (
      room as unknown as {
        engine: {
          phase: string;
          chargeRatio: number;
          projectiles: { vel: { x: number; y: number; z: number } }[];
        };
      }
    ).engine;
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) internal.stepSimulationOnce();
    expect(engine.phase).toBe('ACTING');

    room.handleMessage(hostId, { type: 'action', kind: 'select_weapon', weaponId: 'bazooka' });
    const input = (seq: number, fire: boolean, extra: { releaseCharge?: number } = {}) =>
      room.handleMessage(hostId, {
        type: 'input',
        seq,
        moveX: 0,
        moveZ: 0,
        jumpPressed: false,
        jumpHeld: false,
        firePressed: fire,
        fireHeld: fire,
        aimMode: 'absolute',
        aimYaw: 0,
        aimPitch: 0,
        ...extra,
      });
    input(1, true);
    for (let i = 0; i < 30; i++) internal.stepSimulationOnce();
    const report = engine.chargeRatio + 0.02;
    input(2, false, { releaseCharge: report });
    input(3, false); // no report: must not wipe the latched one
    internal.stepSimulationOnce();

    const v = engine.projectiles[0].vel;
    const def = WEAPONS.bazooka;
    const ratio = (Math.hypot(v.x, v.y, v.z) - def.minSpeed) / (def.maxSpeed - def.minSpeed);
    expect(ratio).toBeCloseTo(report, 3);
  });

  it('applies absolute aim once (allowing walk-heading to turn smoothly) and drops duplicate seq <= lastSeq', () => {
    const room = new GameRoom({ roomCode: 'CD45EF' });
    const hostWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');

    // Team 1 as CPU so Host can start immediately
    room.handleMessage(hostId, {
      type: 'update_room_config',
      teamSlots: [{ kind: 'human' }, { kind: 'cpu', cpuDifficulty: 'normal' }],
    });
    room.handleMessage(hostId, { type: 'start_match' });

    const internal = room as unknown as {
      engine: NonNullable<GameRoom['engine' & keyof GameRoom]>;
      stepSimulationOnce: () => void;
    };
    const engine = (room as unknown as { engine: { phase: string; getActiveUnit: () => { yaw: number; aimYaw: number } | null } }).engine;

    // Advance out of TURN_INTRO into ACTING
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
      internal.stepSimulationOnce();
    }
    expect(engine.phase).toBe('ACTING');

    // Send seq=1 with absolute aimYaw=0, then duplicate seq=1 with aimYaw=2.0 (must be ignored!)
    room.handleMessage(hostId, {
      type: 'input',
      seq: 1,
      moveX: 0,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      firePressed: false,
      fireHeld: false,
      aimMode: 'absolute',
      aimYaw: 0,
      aimPitch: 0,
    });
    room.handleMessage(hostId, {
      type: 'input',
      seq: 1,
      moveX: 0,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      firePressed: false,
      fireHeld: false,
      aimMode: 'absolute',
      aimYaw: 2.0,
      aimPitch: 0.5,
    });

    internal.stepSimulationOnce();
    expect(engine.getActiveUnit()!.aimYaw).toBeCloseTo(0, 4);

    // Now walk east (moveX=1, moveZ=0 -> targetYaw = +PI/2) with delta 0/0 across 15 ticks
    room.handleMessage(hostId, {
      type: 'input',
      seq: 2,
      moveX: 1,
      moveZ: 0,
      jumpPressed: false,
      jumpHeld: false,
      firePressed: false,
      fireHeld: false,
      aimMode: 'delta',
      aimYaw: 0,
      aimPitch: 0,
    });
    for (let i = 0; i < 15; i++) {
      internal.stepSimulationOnce();
    }
    // Walk heading should have turned smoothly toward +PI/2 (not stuck at 0!)
    expect(engine.getActiveUnit()!.aimYaw).toBeGreaterThan(0.8);

    room.close();
  });

  it('a collapse that changes a very large number of blocks at once reaches the players', () => {
    const room = new GameRoom({ roomCode: 'CD45EH' });
    const socket = new FakeServerSocket();
    const hostId = room.addHostPlayer(socket.asWs(), 'Host');
    room.handleMessage(hostId, {
      type: 'update_room_config',
      teamSlots: [{ kind: 'human' }, { kind: 'cpu', cpuDifficulty: 'normal' }],
    });
    room.handleMessage(hostId, { type: 'start_match' });
    const internal = room as unknown as { engine: MatchEngine; stepSimulationOnce: () => void };
    internal.stepSimulationOnce();
    const { grid } = internal.engine;
    let n = 0;
    for (let y = grid.sizeY - 1; n < 100_000; y--) for (let z = 0; z < grid.sizeZ; z++) for (let x = 0; x < grid.sizeX; x++, n++) grid.set(x, y, z, VoxelMaterial.WOOD);
    socket.sent.length = 0;
    internal.stepSimulationOnce();
    const tick = socket.sent.find((m) => m.type === 'match_tick') as Extract<ServerMessage, { type: 'match_tick' }>;
    expect(tick.voxelDeltas!.length).toBeGreaterThan(190_000);
    room.close();
  });

  it('shotgun: F held past the first shell does not fire the second; a new press does', () => {
    const room = new GameRoom({ roomCode: 'CD45EF' });
    const hostId = room.addHostPlayer(new FakeServerSocket().asWs(), 'Host');
    room.handleMessage(hostId, {
      type: 'update_room_config',
      teamSlots: [{ kind: 'human' }, { kind: 'cpu', cpuDifficulty: 'normal' }],
    });
    room.handleMessage(hostId, { type: 'start_match' });
    const { engine, stepSimulationOnce } = room as unknown as { engine: MatchEngine; stepSimulationOnce: () => void };
    const step = (n: number) => { for (let i = 0; i < n; i++) stepSimulationOnce.call(room); };
    for (let i = 0; i < 240 && engine.phase !== 'ACTING'; i++) step(1);
    engine.selectWeapon('shotgun');
    let seq = 0;
    const fire = (firePressed: boolean, fireHeld: boolean) =>
      room.handleMessage(hostId, {
        type: 'input', seq: ++seq, moveX: 0, moveZ: 0, jumpPressed: false, jumpHeld: false,
        firePressed, fireHeld, aimMode: 'absolute', aimYaw: 0, aimPitch: 1.2,
      });
    fire(true, true);
    for (let i = 0; i < 20; i++) { step(3); fire(false, true); } // the client repeats what is held
    expect([engine.phase, engine.shotgunShotsLeft]).toEqual(['ACTING', 1]);
    fire(false, false);
    step(1);
    fire(true, true);
    step(1);
    expect(engine.shotgunShotsLeft).not.toBe(1);
    expect(engine.phase).not.toBe('ACTING');
    room.close();
  });

  it('clears pendingHumanReclaim when a reconnected player disconnects again before TURN_END', () => {
    const room = new GameRoom({ roomCode: 'EF67GH', graceMs: 50 });
    const hostWs = new FakeServerSocket();
    const guestWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');
    const joinRes = room.joinPlayer(guestWs.asWs(), 'Guest');
    expect(joinRes.ok).toBe(true);
    if (!joinRes.ok) return;

    const guestAssigned = guestWs.sent.find(
      (m): m is Extract<ServerMessage, { type: 'session_assigned' }> =>
        m.type === 'session_assigned',
    )!;

    room.handleMessage(joinRes.playerId, { type: 'set_ready', ready: true });
    room.handleMessage(hostId, { type: 'start_match' });

    const internal = room as unknown as {
      engine: { phase: string; activeTeamIndex: number; teams: Array<{ isCpu: boolean }> };
      onGraceExpired: (playerId: string) => void;
    };

    // Simulate Guest's turn with CPU takeover active mid-ACTING
    internal.engine.phase = 'ACTING';
    internal.engine.activeTeamIndex = 1;
    room.handleSocketClose(joinRes.playerId, guestWs.asWs());
    internal.onGraceExpired(joinRes.playerId);

    // Guest reconnects mid-turn -> pendingHumanReclaim becomes true
    const guestWs2 = new FakeServerSocket();
    const reconn = room.joinPlayer(guestWs2.asWs(), 'Guest', guestAssigned.reconnectToken);
    expect(reconn.ok).toBe(true);

    const statesReconn = hostWs.sent.filter(
      (m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state',
    );
    const guestAfterReconn = statesReconn[statesReconn.length - 1].players.find(
      (p) => p.playerId === joinRes.playerId,
    )!;
    expect(guestAfterReconn.pendingHumanReclaim).toBe(true);

    // Guest disconnects again before TURN_END -> pendingHumanReclaim must clear to false
    room.handleSocketClose(joinRes.playerId, guestWs2.asWs());
    const statesAfterDrop = hostWs.sent.filter(
      (m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state',
    );
    const guestAfterDrop = statesAfterDrop[statesAfterDrop.length - 1].players.find(
      (p) => p.playerId === joinRes.playerId,
    )!;
    expect(guestAfterDrop.connected).toBe(false);
    expect(guestAfterDrop.pendingHumanReclaim).toBe(false);

    room.close();
  });
});

describe('GameRoom: a player who drops out and comes back', () => {
  type Msg<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
  const last = <T extends ServerMessage['type']>(ws: FakeServerSocket, type: T) =>
    ws.sent.filter((m): m is Msg<T> => m.type === type).at(-1);

  function playing(graceMs?: number) {
    const room = new GameRoom({ roomCode: 'DR23CD', ...(graceMs !== undefined && { graceMs }) });
    const hostWs = new FakeServerSocket();
    const guestWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');
    const joined = room.joinPlayer(guestWs.asWs(), 'Guest');
    if (!joined.ok) throw new Error(joined.message);
    const guestId = joined.playerId;
    room.handleMessage(guestId, { type: 'set_ready', ready: true });
    room.handleMessage(hostId, { type: 'start_match' });
    const internal = room as unknown as { engine: MatchEngine; stepSimulationOnce: () => void; transitionToMatchOver: () => void };
    const step = (n: number) => { for (let i = 0; i < n; i++) internal.stepSimulationOnce.call(room); };
    const { engine } = internal;
    const untilActing = () => { step(1); for (let i = 0; i < 1500 && engine.phase !== 'ACTING'; i++) step(1); };
    untilActing();
    const back = (ws: FakeServerSocket, name: string) => {
      const next = new FakeServerSocket();
      const res = room.joinPlayer(next.asWs(), name, last(ws, 'session_assigned')!.reconnectToken);
      return { ws: next, res };
    };
    return { room, engine, step, untilActing, back, hostWs, hostId, guestWs, guestId, end: () => internal.transitionToMatchOver.call(room) };
  }

  it('gets the time back that was cut from the turn, less the time away', () => {
    const { room, engine, step, back, hostWs, hostId } = playing();
    expect(engine.activeTeamIndex).toBe(0);
    engine.turnTimer = 40;
    room.handleSocketClose(hostId, hostWs.asWs());
    expect(engine.turnTimer).toBe(10);
    step(120);
    const { ws, res } = back(hostWs, 'Host');
    expect(res.ok).toBe(true);
    expect(engine.turnTimer).toBeCloseTo(38, 0);
    expect(last(ws, 'match_init')!.snapshot.turnTimer).toBeCloseTo(38, 0);
    // dropping out again and again earns nothing
    room.handleSocketClose(hostId, ws.asWs());
    expect(engine.turnTimer).toBe(10);
    back(hostWs, 'Host');
    expect(engine.turnTimer).toBeCloseTo(38, 0);
    room.close();
  });

  it('gets no time from a turn that is over, and all of it in a turn that began without them', () => {
    const { room, engine, step, untilActing, back, hostWs, hostId, guestWs, guestId } = playing();
    room.handleSocketClose(hostId, hostWs.asWs());
    engine.skipTurn();
    room.handleSocketClose(guestId, guestWs.asWs());
    step(1);
    untilActing();
    expect(engine.activeTeamIndex).toBe(1);
    expect(engine.turnTimer).toBeLessThanOrEqual(10);
    back(hostWs, 'Host'); // not their turn: nothing changes
    expect(engine.turnTimer).toBeLessThanOrEqual(10);
    back(guestWs, 'Guest');
    expect(engine.turnTimer).toBeGreaterThan(40);
    room.close();
  });

  it('keeps the seat of a player who reloads on the end screen', () => {
    const { room, back, end, hostWs, hostId, guestWs, guestId } = playing();
    end();
    room.handleSocketClose(guestId, guestWs.asWs());
    const guest = back(guestWs, 'Guest');
    expect(guest.res.ok).toBe(true);
    expect(last(guest.ws, 'match_init')).toBeDefined();
    room.handleSocketClose(hostId, hostWs.asWs());
    const host = back(hostWs, 'Host');
    expect(host.res.ok).toBe(true);
    expect(last(host.ws, 'room_state')!.players.map((p) => [p.name, p.connected, p.isHost])).toEqual([
      ['Host', true, true],
      ['Guest', true, false],
    ]);
    room.close();
  });

  it('keeps it too when the match ends, or the room goes back to its lobby, during the reload', () => {
    const { room, back, end, hostWs, hostId, guestWs, guestId } = playing();
    room.handleSocketClose(guestId, guestWs.asWs());
    end();
    const guest = back(guestWs, 'Guest');
    expect(guest.res.ok).toBe(true);
    expect(last(guest.ws, 'room_state')!.status).toBe('MATCH_OVER');
    room.handleSocketClose(guestId, guest.ws.asWs());
    room.handleMessage(hostId, { type: 'rematch' });
    room.handleMessage(hostId, { type: 'start_match' });
    expect(last(hostWs, 'room_state')!.status).toBe('LOBBY'); // not without them
    const again = back(guestWs, 'Guest');
    expect(again.res.ok).toBe(true);
    expect(last(again.ws, 'room_state')!.players.map((p) => [p.name, p.connected, p.ready])).toContainEqual(['Guest', true, false]);
    room.close();
  });

  it('gives the seat up in the lobby as well, and lets an absent host keep the role until then', async () => {
    const { room, end, hostWs, hostId, guestWs, guestId } = playing(30);
    end();
    room.handleSocketClose(guestId, guestWs.asWs());
    room.handleMessage(hostId, { type: 'rematch' });
    await new Promise((r) => setTimeout(r, 60));
    expect(last(hostWs, 'room_state')!.players.map((p) => p.name)).toEqual(['Host']);
    room.close();

    const two = playing();
    two.end();
    two.room.handleSocketClose(two.hostId, two.hostWs.asWs());
    two.room.handleMessage(two.guestId, { type: 'leave_room' });
    expect(two.room.isClosed()).toBe(false);
    expect(last(two.back(two.hostWs, 'Host').ws, 'room_state')!.players.map((p) => [p.name, p.isHost])).toEqual([['Host', true]]);
    two.room.close();
  });

  it('gives the seat up when they do not come back to the end screen, and closes an empty room', async () => {
    const { room, end, hostWs, hostId, guestWs, guestId } = playing(30);
    end();
    room.handleSocketClose(hostId, hostWs.asWs());
    await new Promise((r) => setTimeout(r, 60));
    expect(last(guestWs, 'room_state')!.players.map((p) => [p.name, p.isHost])).toEqual([['Guest', true]]);
    room.handleSocketClose(guestId, guestWs.asWs());
    expect(room.isClosed()).toBe(false);
    await new Promise((r) => setTimeout(r, 60));
    expect(room.isClosed()).toBe(true);
  });
});

describe('GameRoom team identity', () => {
  function lobby(slots: number) {
    const room = new GameRoom({ roomCode: 'ID23CD' });
    const hostWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');
    room.handleMessage(hostId, {
      type: 'update_room_config',
      teamSlots: [{ kind: 'human' }, ...Array.from({ length: slots - 1 }, () => ({ kind: 'cpu' as const }))],
    });
    return { room, hostWs, hostId };
  }
  const lastState = (ws: FakeServerSocket) =>
    ws.sent.filter((m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state').pop()!;

  it('gives default slots the default identity', () => {
    const { room, hostWs } = lobby(2);
    expect(lastState(hostWs).teamSlots[0]).toMatchObject({
      ballNames: [],
      graveStyle: 'headstone',
      victorySound: 'fanfare',
      loserSound: 'trombone',
    });
    room.close();
  });

  it('applies a full update to the owner slot and broadcasts it', () => {
    const { room, hostWs, hostId } = lobby(2);
    room.handleMessage(hostId, {
      type: 'update_team_roster',
      nations: ['poland', 'usa'],
      ballNames: ['Bolek', ''],
      graveStyle: 'obelisk',
      victorySound: 'airhorn',
      loserSound: 'raspberry',
    });
    expect(lastState(hostWs).teamSlots[0]).toMatchObject({
      nations: ['poland', 'usa'],
      ballNames: ['Bolek', ''],
      graveStyle: 'obelisk',
      victorySound: 'airhorn',
      loserSound: 'raspberry',
    });
    room.close();
  });

  it('an applied roster patch echoes its seq', () => {
    const { room, hostWs, hostId } = lobby(2);
    room.handleMessage(hostId, { type: 'update_team_roster', nations: ['poland', 'usa'], ballNames: ['', ''], seq: 5 });
    expect(lastState(hostWs).teamSlots[0].rosterSeq).toBe(5);
    room.close();
  });

  describe('a vacated slot resets rosterSeq', () => {
    const twoHumans = () => {
      const l = lobby(2);
      l.room.handleMessage(l.hostId, {
        type: 'update_room_config',
        teamSlots: [{ kind: 'human' }, { kind: 'human' }],
      });
      return l;
    };
    const patch = (room: GameRoom, id: string, seq: number) =>
      room.handleMessage(id, { type: 'update_team_roster', nations: ['uk', 'usa'], ballNames: ['', ''], seq });

    it('when its owner switches team', () => {
      const { room, hostWs, hostId } = twoHumans();
      patch(room, hostId, Number.MAX_SAFE_INTEGER);
      expect(lastState(hostWs).teamSlots[0].rosterSeq).toBe(Number.MAX_SAFE_INTEGER);
      room.handleMessage(hostId, { type: 'select_team', teamIndex: 1 });
      expect(lastState(hostWs).teamSlots[0].rosterSeq).toBe(0);
      const guestWs = new FakeServerSocket();
      const guest = room.joinPlayer(guestWs.asWs(), 'Guest');
      patch(room, guest.ok ? guest.playerId : '', 1);
      expect(lastState(hostWs).teamSlots[0]).toMatchObject({ rosterSeq: 1, nations: ['uk', 'usa'] });
      room.close();
    });

    it('when its owner leaves', () => {
      const { room, hostWs } = twoHumans();
      const g1 = room.joinPlayer(new FakeServerSocket().asWs(), 'G1');
      const g1Id = g1.ok ? g1.playerId : '';
      patch(room, g1Id, Number.MAX_SAFE_INTEGER);
      room.handleMessage(g1Id, { type: 'leave_room' });
      expect(lastState(hostWs).teamSlots[1].rosterSeq).toBe(0);
      const g2 = room.joinPlayer(new FakeServerSocket().asWs(), 'G2');
      patch(room, g2.ok ? g2.playerId : '', 1);
      expect(lastState(hostWs).teamSlots[1]).toMatchObject({ rosterSeq: 1, nations: ['uk', 'usa'] });
      room.close();
    });
  });

  it("an old tab's nations-only update clears ball names", () => {
    const { room, hostWs, hostId } = lobby(2);
    room.handleMessage(hostId, { type: 'update_team_roster', ballNames: ['Bolek'], graveStyle: 'flag' });
    room.handleMessage(hostId, { type: 'update_team_roster', nations: ['uk', 'usa'] });
    expect(lastState(hostWs).teamSlots[0]).toMatchObject({ ballNames: [], graveStyle: 'flag' });
    room.close();
  });

  it('start_match cuts rosters to the 4-team cap', () => {
    const { room, hostWs, hostId } = lobby(4);
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    room.handleMessage(hostId, {
      type: 'update_team_roster',
      nations: Array(8).fill('poland'),
      ballNames: names,
      graveStyle: 'statue',
      victorySound: 'cheer',
      loserSound: 'boo',
    });
    room.handleMessage(hostId, { type: 'start_match' });
    const init = hostWs.sent.find(
      (m): m is Extract<ServerMessage, { type: 'match_init' }> => m.type === 'match_init',
    )!;
    expect(init.config.teams[0]).toMatchObject({
      ballNames: names.slice(0, 6),
      graveStyle: 'statue',
      victorySound: 'cheer',
      loserSound: 'boo',
    });
    expect(init.config.teams[0].nations).toHaveLength(6);
    room.close();
  });
});

describe('GameRoom team library', () => {
  const A = `${'a'.repeat(64)}.png`;
  const B = `${'b'.repeat(64)}.png`;
  const rec = {
    name: 'Saved',
    nations: ['uk', 'usa'],
    ballNames: ['Bo', ''],
    graveStyle: 'obelisk' as const,
    victorySound: 'airhorn' as const,
    loserSound: 'raspberry' as const,
    media: { flag: A },
  };
  function setup(loadLibraryTeam?: (id: string) => Promise<typeof rec | null>, second: 'cpu' | 'human' = 'cpu') {
    const room = new GameRoom({ roomCode: 'LIB23C', loadLibraryTeam });
    const ws = new FakeServerSocket();
    const id = room.addHostPlayer(ws.asWs(), 'Host');
    room.handleMessage(id, {
      type: 'update_room_config',
      teamSlots: [{ kind: 'human' }, { kind: second }],
    });
    const lastState = () =>
      ws.sent.filter((m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state').pop()!;
    const lastError = () =>
      ws.sent.filter((m): m is Extract<ServerMessage, { type: 'error' }> => m.type === 'error').pop();
    return { room, ws, id, lastState, lastError };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('ball names beyond the roster are dropped', () => {
    const { room, id, lastState } = setup();
    room.handleMessage(id, { type: 'update_team_roster', ballNames: ['a', 'b', 'c', 'd'] });
    expect(lastState().teamSlots[0].nations).toHaveLength(3);
    expect(lastState().teamSlots[0].ballNames).toEqual(['a', 'b', 'c']);
    room.handleMessage(id, { type: 'update_team_roster', nations: ['poland'], ballNames: ['a', 'b'] });
    expect(lastState().teamSlots[0].ballNames).toEqual(['a']);
    room.close();
  });

  it('removeMedia deletes exactly the named keys', async () => {
    const { room, ws, id, lastState } = setup(async () => ({ ...rec, media: { flag: A, grave: B } }));
    room.handleMessage(id, { type: 'load_library_team', teamId: 't1' });
    await flush();
    const errors = () => ws.sent.filter((m) => m.type === 'error').length;
    const before = errors();
    room.handleMessage(id, { type: 'update_team_roster', name: 'Kept', removeMedia: ['grave'] });
    expect(errors()).toBe(before);
    expect(lastState().teamSlots[0].media).toEqual({ flag: A });
    expect(lastState().teamSlots[0].name).toBe('Kept');
    room.close();
  });

  it('removeMedia of a key the slot lacks is a no-op', async () => {
    const { room, id, lastState } = setup(async () => ({ ...rec }));
    room.handleMessage(id, { type: 'load_library_team', teamId: 't1' });
    await flush();
    room.handleMessage(id, { type: 'update_team_roster', removeMedia: ['loser'] });
    expect(lastState().teamSlots[0].media).toEqual({ flag: A });
    room.close();
  });

  it("a roster patch without media keeps the slot's media", async () => {
    const { room, id, lastState } = setup(async () => ({ ...rec }));
    room.handleMessage(id, { type: 'load_library_team', teamId: 't1' });
    await flush();
    room.handleMessage(id, { type: 'update_team_roster', name: 'Renamed' });
    expect(lastState().teamSlots[0].name).toBe('Renamed');
    expect(lastState().teamSlots[0].media).toEqual({ flag: A });
    room.close();
  });

  it('load_library_team copies the record, and a missing id leaves the slot unchanged', async () => {
    let next: typeof rec | null = { ...rec };
    const { room, ws, id, lastState, lastError } = setup(async () => next);
    room.handleMessage(id, { type: 'load_library_team', teamId: 't1' });
    await flush();
    expect(lastState().teamSlots[0]).toMatchObject({
      name: 'Saved',
      nations: ['uk', 'usa'],
      ballNames: ['Bo', ''],
      graveStyle: 'obelisk',
      victorySound: 'airhorn',
      loserSound: 'raspberry',
      media: { flag: A },
    });
    next = { ...rec, name: 'Changed' };
    expect(lastState().teamSlots[0].name).toBe('Saved');
    next = null;
    room.handleMessage(id, { type: 'load_library_team', teamId: 't2' });
    await flush();
    expect(lastError()?.code).toBe('TEAM_NOT_FOUND');
    expect(lastState().teamSlots[0].name).toBe('Saved');
    void ws;
    room.close();
  });

  it('answers TEAM_NOT_FOUND without a loader', async () => {
    const { room, id, lastError } = setup();
    room.handleMessage(id, { type: 'load_library_team', teamId: 't1' });
    await flush();
    expect(lastError()?.code).toBe('TEAM_NOT_FOUND');
    room.close();
  });

  it('does not touch the slot if the player left while the loader was pending', async () => {
    let release!: (t: typeof rec) => void;
    const { room, id, lastState } = setup(() => new Promise((r) => (release = r)), 'human');
    room.handleMessage(id, { type: 'load_library_team', teamId: 't1' });
    room.handleMessage(id, { type: 'select_team', teamIndex: 1 });
    release({ ...rec });
    await flush();
    expect(lastState().teamSlots[0].name).not.toBe('Saved');
    expect(lastState().teamSlots[1].name).not.toBe('Saved');
    room.close();
  });

  it('slot media is cleared when its owner moves away, and when the slot becomes CPU', async () => {
    const { room, id, lastState } = setup(async () => ({ ...rec }), 'human');
    room.handleMessage(id, { type: 'load_library_team', teamId: 't1' });
    await flush();
    expect(lastState().teamSlots[0].media).toEqual({ flag: A });
    room.handleMessage(id, { type: 'select_team', teamIndex: 1 });
    expect(lastState().teamSlots[0].media).toEqual({});
    room.handleMessage(id, { type: 'load_library_team', teamId: 't1' });
    await flush();
    room.handleMessage(id, { type: 'select_team', teamIndex: 0 });
    room.handleMessage(id, { type: 'update_room_config', teamSlots: [{ kind: 'human' }, { kind: 'cpu' }] });
    expect(lastState().teamSlots[1].media).toEqual({});
  });

  it('start_match copies media into the match config', async () => {
    const { room, ws, id } = setup(async () => ({ ...rec }));
    room.handleMessage(id, { type: 'load_library_team', teamId: 't1' });
    await flush();
    room.handleMessage(id, { type: 'start_match' });
    const init = ws.sent.find((m): m is Extract<ServerMessage, { type: 'match_init' }> => m.type === 'match_init')!;
    expect(init.config.teams[0].media).toEqual({ flag: A });
    room.close();
  });
});

describe('GameRoom Wave 4 super weapons integration', () => {
  it('propagates superWeapons config, handles fire_super_strike action, and dispatches CPU triggerSuperStrike', () => {
    const room = new GameRoom({ roomCode: 'SUP42X' });
    const hostWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');

    // Default configSummary.superWeapons is 'crates'
    const initialState = hostWs.sent.find(
      (m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state',
    )!;
    expect(initialState.configSummary.superWeapons).toBe('crates');

    // Update room config to sandbox + CPU opponent
    room.handleMessage(hostId, {
      type: 'update_room_config',
      superWeapons: 'sandbox',
      teamSlots: [{ kind: 'human' }, { kind: 'cpu', cpuDifficulty: 'normal' }],
    });
    const updatedStates = hostWs.sent.filter(
      (m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state',
    );
    expect(updatedStates[updatedStates.length - 1].configSummary.superWeapons).toBe('sandbox');

    room.handleMessage(hostId, { type: 'start_match' });
    const init = hostWs.sent.find(
      (m): m is Extract<ServerMessage, { type: 'match_init' }> => m.type === 'match_init',
    )!;
    expect(init.config.superWeapons).toBe('sandbox');

    const internal = room as unknown as {
      engine: {
        phase: string;
        activeTeamIndex: number;
        selectedWeapon: string;
        teams: Array<{ isCpu: boolean; ammo: Record<string, number> }>;
        activeDisasters: Array<{ kind: string }>;
        selectWeapon: (w: string) => void;
      };
      cpuPlanner: { tick: () => unknown };
      stepSimulationOnce: () => void;
    };

    // Advance into ACTING
    for (let i = 0; i < 120 && internal.engine.phase !== 'ACTING'; i++) {
      internal.stepSimulationOnce();
    }
    expect(internal.engine.phase).toBe('ACTING');
    expect(internal.engine.teams[0].ammo.obelisk).toBe(1);

    // Human selects obelisk and fires super strike via action message
    room.handleMessage(hostId, { type: 'action', kind: 'select_weapon', weaponId: 'obelisk' });

    // Out-of-bounds y or x === sizeX must be rejected without consuming ammo or firing
    room.handleMessage(hostId, {
      type: 'action',
      kind: 'fire_super_strike',
      target: { x: 64, y: 1e9, z: 64 },
    });
    room.handleMessage(hostId, {
      type: 'action',
      kind: 'fire_super_strike',
      target: { x: 64, y: -5, z: 64 },
    });
    room.handleMessage(hostId, {
      type: 'action',
      kind: 'fire_super_strike',
      target: { x: 128, y: 18, z: 64 },
    });
    expect(internal.engine.phase).toBe('ACTING');
    expect(internal.engine.activeDisasters).toHaveLength(0);
    expect(internal.engine.teams[0].ammo.obelisk).toBe(1);

    room.handleMessage(hostId, {
      type: 'action',
      kind: 'fire_super_strike',
      target: { x: 64, y: 18, z: 64 },
    });
    expect(internal.engine.phase).toBe('RESOLVING');
    expect(internal.engine.activeDisasters.some((d) => d.kind === 'obelisk')).toBe(true);
    expect(internal.engine.teams[0].ammo.obelisk).toBe(0);

    // Now test CPU triggerSuperStrike dispatch on CPU team 1
    internal.engine.activeDisasters.length = 0;
    internal.engine.activeTeamIndex = 1;
    internal.engine.phase = 'ACTING';

    // Guard: if CPU requests a weapon with 0 ammo while another super is already selected, do NOT misfire the prior weapon
    internal.engine.selectWeapon('bomb_500kg');
    internal.engine.teams[1].ammo.orbital_laser = 0;
    internal.cpuPlanner = {
      tick: () => ({
        moveX: 0,
        moveZ: 0,
        jump: false,
        aimDeltaYaw: 0,
        aimDeltaPitch: 0,
        fireHeld: false,
        triggerSuperStrike: {
          weaponId: 'orbital_laser',
          target: { x: 64, y: 18, z: 64 },
        },
      }),
    };
    internal.stepSimulationOnce();
    expect(internal.engine.activeDisasters).toHaveLength(0);
    expect(internal.engine.teams[1].ammo.bomb_500kg).toBe(1);

    internal.engine.teams[1].ammo.orbital_laser = 1;
    internal.stepSimulationOnce();
    expect(internal.engine.activeDisasters.some((d) => d.kind === 'orbital_laser')).toBe(true);
    expect(internal.engine.teams[1].ammo.orbital_laser).toBe(0);

    room.close();
  });
});

describe('GameRoom Forts Mode integration & authoritative guards', () => {
  it('defaults to classic/twin_citadels, clears custom map when switching to forts, and starts Forts matches with RLE terrain', () => {
    const room = new GameRoom({ roomCode: 'FRT23A' });
    const hostWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');

    const latestRoomState = () =>
      hostWs.sent
        .filter((m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state')
        .pop()!;

    expect(latestRoomState().configSummary.gameMode).toBe('classic');
    expect(latestRoomState().configSummary.fortTemplate).toBe('twin_citadels');

    // Load a custom map, then switch to Forts -> custom map must be cleared!
    room.handleMessage(hostId, { type: 'set_custom_map', mapJson: makeValidCustomMapJson() });
    expect(latestRoomState().customMapSummary).not.toBeNull();

    room.handleMessage(hostId, {
      type: 'update_room_config',
      gameMode: 'forts',
      fortTemplate: 'siege_causeway',
      mapSize: 'small',
      teamSlots: [{ kind: 'human' }, { kind: 'cpu', cpuDifficulty: 'normal' }],
    });
    expect(latestRoomState().configSummary.gameMode).toBe('forts');
    expect(latestRoomState().configSummary.fortTemplate).toBe('siege_causeway');
    expect(latestRoomState().customMapSummary).toBeNull();

    // Reverse guard: uploading a custom map while in Forts mode reverts gameMode back to 'classic'
    room.handleMessage(hostId, { type: 'set_custom_map', mapJson: makeValidCustomMapJson() });
    expect(latestRoomState().configSummary.gameMode).toBe('classic');
    expect(latestRoomState().customMapSummary).not.toBeNull();

    // Switch back to Forts mode for match start verification
    room.handleMessage(hostId, {
      type: 'update_room_config',
      gameMode: 'forts',
      fortTemplate: 'siege_causeway',
      mapSize: 'small',
    });
    expect(latestRoomState().configSummary.gameMode).toBe('forts');
    expect(latestRoomState().customMapSummary).toBeNull();

    room.handleMessage(hostId, { type: 'start_match' });
    const init = hostWs.sent.find(
      (m): m is Extract<ServerMessage, { type: 'match_init' }> => m.type === 'match_init',
    )!;
    expect(init.config.gameMode).toBe('forts');
    expect(init.config.fortTemplate).toBe('siege_causeway');
    expect(init.terrain.kind).toBe('rle');
    expect(init.snapshot.forts).not.toBeNull();
    expect(init.snapshot.forts!.buildings.some((b) => b.kind === 'keep')).toBe(true);

    room.close();
  });

  it('cycle_unit switches the ball for the player whose turn it is, and nobody else', () => {
    const room = new GameRoom({ roomCode: 'PCK23B' });
    const hostId = room.addHostPlayer(new FakeServerSocket().asWs(), 'Host');
    const guest = room.joinPlayer(new FakeServerSocket().asWs(), 'Guest');
    expect(guest.ok).toBe(true);
    if (!guest.ok) return;
    room.handleMessage(guest.playerId, { type: 'set_ready', ready: true });
    room.handleMessage(hostId, { type: 'start_match' });
    const internal = room as unknown as {
      engine: { phase: string; activeUnitId: string | null; activeTeamIndex: number };
      stepSimulationOnce: () => void;
    };
    for (let i = 0; i < 300 && internal.engine.phase !== 'ACTING'; i++) internal.stepSimulationOnce();
    expect(internal.engine.activeTeamIndex).toBe(0);
    const first = internal.engine.activeUnitId;

    room.handleMessage(guest.playerId, { type: 'action', kind: 'cycle_unit' });
    expect(internal.engine.activeUnitId).toBe(first);
    room.handleMessage(hostId, { type: 'action', kind: 'cycle_unit' });
    expect(internal.engine.activeUnitId).not.toBe(first);
  });

  it('authoritatively executes valid fort_build/upgrade/repair, rejects out-of-turn/duplicate actions, and dispatches CPU fortAction', () => {
    const room = new GameRoom({ roomCode: 'FRT45B' });
    const hostWs = new FakeServerSocket();
    const guestWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');
    const joinRes = room.joinPlayer(guestWs.asWs(), 'Guest');
    expect(joinRes.ok).toBe(true);
    if (!joinRes.ok) return;

    room.handleMessage(hostId, {
      type: 'update_room_config',
      gameMode: 'forts',
      fortTemplate: 'twin_citadels',
      mapSize: 'small',
    });
    room.handleMessage(joinRes.playerId, { type: 'set_ready', ready: true });
    room.handleMessage(hostId, { type: 'start_match' });

    const internal = room as unknown as {
      engine: {
        phase: string;
        activeTeamIndex: number;
        forts: {
          fortActionUsedThisTurn: boolean;
          slots: Array<{
            id: string;
            ownerTeamIndex: number | null;
            isKeep: boolean;
            buildingId: string | null;
            connectedTeams: number[];
          }>;
          buildings: Array<{ id: string; slotId: string; kind: string; teamIndex: number; level: number; hp: number }>;
        } | null;
        teams: Array<{ isCpu: boolean }>;
      };
      cpuPlanner: { tick: () => unknown };
      stepSimulationOnce: () => void;
    };

    for (let i = 0; i < 120 && internal.engine.phase !== 'ACTING'; i++) {
      internal.stepSimulationOnce();
    }
    expect(internal.engine.phase).toBe('ACTING');
    expect(internal.engine.activeTeamIndex).toBe(0);

    const t0OpenSlot = internal.engine.forts!.slots.find(
      (s) => s.ownerTeamIndex === 0 && !s.isKeep && s.buildingId === null && s.connectedTeams.includes(0),
    )!;
    const t1OpenSlot = internal.engine.forts!.slots.find(
      (s) => s.ownerTeamIndex === 1 && !s.isKeep && s.buildingId === null && s.connectedTeams.includes(1),
    )!;

    // Out-of-turn Guest fort_build must be rejected
    room.handleMessage(joinRes.playerId, {
      type: 'action',
      kind: 'fort_build',
      slotId: t1OpenSlot.id,
      building: 'watchtower',
    });
    expect(internal.engine.forts!.buildings.some((b) => b.slotId === t1OpenSlot.id)).toBe(false);

    // Host builds watchtower on own connected slot -> succeeds & triggers immediate broadcast with voxelDeltas!
    const ticksBefore = hostWs.sent.filter((m) => m.type === 'match_tick').length;
    room.handleMessage(hostId, {
      type: 'action',
      kind: 'fort_build',
      slotId: t0OpenSlot.id,
      building: 'watchtower',
    });
    internal.stepSimulationOnce();
    expect(internal.engine.forts!.buildings.some((b) => b.slotId === t0OpenSlot.id && b.kind === 'watchtower')).toBe(
      true,
    );
    expect(internal.engine.forts!.fortActionUsedThisTurn).toBe(true);

    const ticksAfter = hostWs.sent.filter(
      (m): m is Extract<ServerMessage, { type: 'match_tick' }> => m.type === 'match_tick',
    );
    expect(ticksAfter.length).toBeGreaterThan(ticksBefore);
    const latestTick = ticksAfter[ticksAfter.length - 1];
    expect(latestTick.events.some((e) => e.type === 'FORT_BUILDING_BUILT')).toBe(true);
    expect((latestTick.voxelDeltas?.length ?? 0)).toBeGreaterThan(0);

    // Duplicate fort action on same turn must be rejected
    const builtId = internal.engine.forts!.buildings.find((b) => b.slotId === t0OpenSlot.id)!.id;
    room.handleMessage(hostId, {
      type: 'action',
      kind: 'fort_upgrade',
      buildingId: builtId,
    });
    expect(internal.engine.forts!.buildings.find((b) => b.id === builtId)!.level).toBe(1);

    // Positive fort_upgrade on Team 0's next turn -> upgrades Lv.1 -> Lv.2 + immediate broadcast
    const fortSys = internal.engine as unknown as {
      fortSystem: {
        onTurnStart: (t: number, r: () => number, a: Record<string, number>) => void;
        buildingMap: Map<string, { state: { hp: number } }>;
      };
      teams: Array<{ ammo: Record<string, number> }>;
    };
    fortSys.fortSystem.onTurnStart(0, () => 0.5, fortSys.teams[0].ammo);
    const ticksBeforeUpgrade = hostWs.sent.filter((m) => m.type === 'match_tick').length;
    room.handleMessage(hostId, {
      type: 'action',
      kind: 'fort_upgrade',
      buildingId: builtId,
    });
    internal.stepSimulationOnce();
    expect(internal.engine.forts!.buildings.find((b) => b.id === builtId)!.level).toBe(2);
    const ticksAfterUpgrade = hostWs.sent.filter(
      (m): m is Extract<ServerMessage, { type: 'match_tick' }> => m.type === 'match_tick',
    );
    expect(ticksAfterUpgrade.length).toBeGreaterThan(ticksBeforeUpgrade);
    expect(
      ticksAfterUpgrade[ticksAfterUpgrade.length - 1].events.some(
        (e) => e.type === 'FORT_BUILDING_BUILT' && e.level === 2,
      ),
    ).toBe(true);

    // Positive fort_repair on Team 0's next turn -> restores HP, sets repair cooldown, broadcasts immediately
    const t0Keep = internal.engine.forts!.buildings.find(
      (b) => b.teamIndex === 0 && b.kind === 'keep',
    )!;
    fortSys.fortSystem.buildingMap.get(t0Keep.id)!.state.hp = 200;
    fortSys.fortSystem.onTurnStart(0, () => 0.5, fortSys.teams[0].ammo);
    const ticksBeforeRepair = hostWs.sent.filter((m) => m.type === 'match_tick').length;
    room.handleMessage(hostId, {
      type: 'action',
      kind: 'fort_repair',
      buildingId: t0Keep.id,
    });
    internal.stepSimulationOnce();
    expect(internal.engine.forts!.buildings.find((b) => b.id === t0Keep.id)!.hp).toBeGreaterThan(
      200,
    );
    expect(
      (internal.engine.forts as unknown as { repairCooldownByTeam: number[] })
        .repairCooldownByTeam[0],
    ).toBeGreaterThan(0);
    const ticksAfterRepair = hostWs.sent.filter(
      (m): m is Extract<ServerMessage, { type: 'match_tick' }> => m.type === 'match_tick',
    );
    expect(ticksAfterRepair.length).toBeGreaterThan(ticksBeforeRepair);
    expect(
      ticksAfterRepair[ticksAfterRepair.length - 1].events.some(
        (e) => e.type === 'FORT_BUILDING_REPAIRED',
      ),
    ).toBe(true);

    // CPU fortAction dispatch on server loop (take over Team 1 as CPU)
    internal.engine.teams[1].isCpu = true;
    internal.engine.activeTeamIndex = 1;
    fortSys.fortSystem.onTurnStart(1, () => 0.5, fortSys.teams[1].ammo);

    internal.cpuPlanner = {
      tick: () => ({
        moveX: 0,
        moveZ: 0,
        jump: false,
        aimDeltaYaw: 0,
        aimDeltaPitch: 0,
        fireHeld: false,
        fortAction: { action: 'build', slotId: t1OpenSlot.id, building: 'turret' },
      }),
    };
    const ticksBeforeCpu = hostWs.sent.filter((m) => m.type === 'match_tick').length;
    internal.stepSimulationOnce();
    expect(internal.engine.forts!.buildings.some((b) => b.slotId === t1OpenSlot.id && b.kind === 'turret')).toBe(
      true,
    );
    expect(hostWs.sent.filter((m) => m.type === 'match_tick').length).toBeGreaterThan(ticksBeforeCpu);

    room.close();
  });

  it('sets customMapSummary.fortTeamCount, preserves Forts mode in both orders for Fort-ready .cbmap, and still reverts/clears Classic-only maps', () => {
    const room = new GameRoom({ roomCode: 'FRT88C' });
    const hostWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');

    const latestRoomState = () =>
      hostWs.sent
        .filter((m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state')
        .pop()!;

    // 1. Classic-only custom map has fortTeamCount === 0, clears when switching to forts, reverts forts -> classic
    room.handleMessage(hostId, { type: 'set_custom_map', mapJson: makeValidCustomMapJson() });
    expect(latestRoomState().customMapSummary?.fortTeamCount).toBe(0);

    room.handleMessage(hostId, { type: 'update_room_config', gameMode: 'forts' });
    expect(latestRoomState().configSummary.gameMode).toBe('forts');
    expect(latestRoomState().customMapSummary).toBeNull();

    // 2. Order A (forts -> set_custom_map): Fort-ready 2-Keep .cbmap preserves gameMode: 'forts'!
    room.handleMessage(hostId, {
      type: 'set_custom_map',
      mapJson: makeFortReadyCustomMapJson(2),
    });
    expect(latestRoomState().configSummary.gameMode).toBe('forts');
    expect(latestRoomState().customMapSummary?.name).toBe('Custom 2T Fort');
    expect(latestRoomState().customMapSummary?.fortTeamCount).toBe(2);

    // 3. Order B (set_custom_map -> forts): uploading in classic then switching to forts keeps the Fort-ready map!
    room.handleMessage(hostId, { type: 'set_custom_map', mapJson: null });
    room.handleMessage(hostId, { type: 'update_room_config', gameMode: 'classic' });
    room.handleMessage(hostId, {
      type: 'set_custom_map',
      mapJson: makeFortReadyCustomMapJson(2),
    });
    expect(latestRoomState().configSummary.gameMode).toBe('classic');
    expect(latestRoomState().customMapSummary?.fortTeamCount).toBe(2);

    room.handleMessage(hostId, { type: 'update_room_config', gameMode: 'forts' });
    expect(latestRoomState().configSummary.gameMode).toBe('forts');
    expect(latestRoomState().customMapSummary?.name).toBe('Custom 2T Fort');
    expect(latestRoomState().customMapSummary?.fortTeamCount).toBe(2);

    // 4. Uploading a Classic-only map while in Forts still reverts back to 'classic'
    room.handleMessage(hostId, { type: 'set_custom_map', mapJson: makeValidCustomMapJson() });
    expect(latestRoomState().configSummary.gameMode).toBe('classic');
    expect(latestRoomState().customMapSummary?.fortTeamCount).toBe(0);

    // 5. Tampered map JSON claiming fortTeamCount: 4 without valid fortSlots gets authoritative fortTeamCount === 0
    room.handleMessage(hostId, { type: 'update_room_config', gameMode: 'forts' });
    const tampered = JSON.parse(makeValidCustomMapJson()) as Record<string, unknown>;
    tampered.fortTeamCount = 4;
    room.handleMessage(hostId, { type: 'set_custom_map', mapJson: JSON.stringify(tampered) });
    expect(latestRoomState().customMapSummary?.fortTeamCount).toBe(0);
    expect(latestRoomState().configSummary.gameMode).toBe('classic');

    room.close();
  });

  it('non-destructively refuses start_match when teamSlots.length > fortTeamCount on a custom Fort map', () => {
    const room = new GameRoom({ roomCode: 'FRT99D' });
    const hostWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');

    const latestRoomState = () =>
      hostWs.sent
        .filter((m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state')
        .pop()!;
    const lastError = () =>
      hostWs.sent
        .filter((m): m is Extract<ServerMessage, { type: 'error' }> => m.type === 'error')
        .pop();

    // Configure 3 teams and Forts mode, then upload a 2-Keep Fort map
    room.handleMessage(hostId, {
      type: 'update_room_config',
      gameMode: 'forts',
      teamSlots: [
        { kind: 'human' },
        { kind: 'cpu', cpuDifficulty: 'normal' },
        { kind: 'cpu', cpuDifficulty: 'normal' },
      ],
    });
    room.handleMessage(hostId, {
      type: 'set_custom_map',
      mapJson: makeFortReadyCustomMapJson(2),
    });

    // Team slots must NOT be silently deleted
    expect(latestRoomState().teamSlots).toHaveLength(3);
    expect(latestRoomState().configSummary.gameMode).toBe('forts');
    expect(latestRoomState().customMapSummary?.fortTeamCount).toBe(2);

    // start_match must be refused with clear actionable error
    room.handleMessage(hostId, { type: 'start_match' });
    expect(room.getStatus()).toBe('LOBBY');
    expect(hostWs.sent.some((m) => m.type === 'match_init')).toBe(false);
    expect(lastError()?.message).toBe(
      'This custom Fort map supports up to 2 teams — remove extra teams or switch to Classic',
    );
    expect(latestRoomState().teamSlots).toHaveLength(3);

    // Removing the 3rd team allows start_match to proceed cleanly
    room.handleMessage(hostId, {
      type: 'update_room_config',
      teamSlots: [{ kind: 'human' }, { kind: 'cpu', cpuDifficulty: 'normal' }],
    });
    room.handleMessage(hostId, { type: 'start_match' });
    expect(room.getStatus()).toBe('PLAYING');
    expect(hostWs.sent.some((m) => m.type === 'match_init')).toBe(true);

    room.close();
  });

  it('starts authoritative online Forts match on custom Fort .cbmap with zero-spoiler match_init (customFortSlots stripped) and Fog-redacted snapshot.forts', () => {
    const room = new GameRoom({ roomCode: 'FRT77E', graceMs: 5000 });
    const hostWs = new FakeServerSocket();
    const guestWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');
    const joinRes = room.joinPlayer(guestWs.asWs(), 'Guest');
    expect(joinRes.ok).toBe(true);
    if (!joinRes.ok) return;

    const guestAssigned = guestWs.sent.find(
      (m): m is Extract<ServerMessage, { type: 'session_assigned' }> =>
        m.type === 'session_assigned',
    )!;

    room.handleMessage(hostId, {
      type: 'update_room_config',
      gameMode: 'forts',
      fogOfWar: true,
      fogVisionRadius: 24,
    });
    room.handleMessage(hostId, {
      type: 'set_custom_map',
      mapJson: makeFortReadyCustomMapJson(2),
    });
    room.handleMessage(joinRes.playerId, { type: 'set_ready', ready: true });
    room.handleMessage(hostId, { type: 'start_match' });

    expect(room.getStatus()).toBe('PLAYING');

    // Verify server-side engine booted fresh Keeps on the custom Fort slots
    const internal = room as unknown as {
      engine: {
        config: { customFortSlots?: FortSlotDef[] };
        forts: {
          slots: Array<{ id: string; x: number; z: number; isKeep: boolean; ownerTeamIndex: number | null }>;
          buildings: Array<{ id: string; slotId: string; kind: string; teamIndex: number; alive: boolean }>;
        } | null;
      };
    };
    expect(internal.engine.config.customFortSlots?.length).toBeGreaterThanOrEqual(2);
    expect(internal.engine.forts).not.toBeNull();
    const serverKeeps = internal.engine.forts!.buildings.filter((b) => b.kind === 'keep' && b.alive);
    expect(serverKeeps).toHaveLength(2);
    expect(serverKeeps.map((k) => k.slotId).sort()).toEqual(['t0_keep', 't1_keep']);

    // Verify BOTH clients' match_init messages pass Protocol validation and STRIP customFortSlots
    const hostInit = hostWs.sent.find(
      (m): m is Extract<ServerMessage, { type: 'match_init' }> => m.type === 'match_init',
    )!;
    const guestInit = guestWs.sent.find(
      (m): m is Extract<ServerMessage, { type: 'match_init' }> => m.type === 'match_init',
    )!;
    expect(hostInit).toBeDefined();
    expect(guestInit).toBeDefined();
    expect(parseServerMessage(JSON.stringify(hostInit)).ok).toBe(true);
    expect(parseServerMessage(JSON.stringify(guestInit)).ok).toBe(true);

    // Zero-spoiler Spec §6.1: customFortSlots MUST be omitted/undefined on the wire
    expect(hostInit.config.customFortSlots).toBeUndefined();
    expect('customFortSlots' in hostInit.config).toBe(false);
    expect(guestInit.config.customFortSlots).toBeUndefined();
    expect('customFortSlots' in guestInit.config).toBe(false);
    expect(hostInit.config.gameMode).toBe('forts');
    expect(hostInit.config.customMapName).toBe('Custom 2T Fort');
    expect(hostInit.terrain.kind).toBe('rle');

    // Fog-redacted snapshot.forts delivers own Keep while hiding distant enemy Keep
    expect(hostInit.snapshot.forts).not.toBeNull();
    expect(hostInit.snapshot.forts!.buildings.some((b) => b.slotId === 't0_keep')).toBe(true);
    expect(hostInit.snapshot.forts!.buildings.some((b) => b.slotId === 't1_keep')).toBe(false);
    expect(hostInit.snapshot.forts!.slots.some((s) => s.id === 't1_keep')).toBe(false);

    expect(guestInit.snapshot.forts).not.toBeNull();
    expect(guestInit.snapshot.forts!.buildings.some((b) => b.slotId === 't1_keep')).toBe(true);
    expect(guestInit.snapshot.forts!.buildings.some((b) => b.slotId === 't0_keep')).toBe(false);
    expect(guestInit.snapshot.forts!.slots.some((s) => s.id === 't0_keep')).toBe(false);

    // Reconnect match_init MUST ALSO strip customFortSlots (zero-spoiler on reconnect too!)
    room.handleSocketClose(joinRes.playerId, guestWs.asWs());
    const guestWs2 = new FakeServerSocket();
    const reconn = room.joinPlayer(guestWs2.asWs(), 'Guest', guestAssigned.reconnectToken);
    expect(reconn.ok).toBe(true);
    const reconnInit = guestWs2.sent.find(
      (m): m is Extract<ServerMessage, { type: 'match_init' }> => m.type === 'match_init',
    )!;
    expect(reconnInit).toBeDefined();
    expect(reconnInit.config.customFortSlots).toBeUndefined();
    expect('customFortSlots' in reconnInit.config).toBe(false);
    expect(reconnInit.snapshot.forts!.buildings.some((b) => b.slotId === 't0_keep')).toBe(false);

    room.close();
  });
});

describe('GameRoom organic & country map config lifecycle', () => {
  const lastRoomState = (ws: FakeServerSocket) =>
    ws.sent
      .filter((m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state')
      .pop()!;

  it('defaults to DEFAULT_ISLAND_PRESET, auto-initializes countryMap on country switch, preserves across toggles, and deep-clones', () => {
    const room = new GameRoom({ roomCode: 'CNT234' });
    const hostWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');

    expect(lastRoomState(hostWs).configSummary.preset).toBe(DEFAULT_ISLAND_PRESET);
    expect(lastRoomState(hostWs).configSummary.countryMap).toBeUndefined();

    // Switching to 'country' without countryMap auto-initializes { layout: 'single', countries: ['italy'] }
    room.handleMessage(hostId, { type: 'update_room_config', preset: 'country' });
    expect(lastRoomState(hostWs).configSummary.preset).toBe('country');
    expect(lastRoomState(hostWs).configSummary.countryMap).toEqual({
      layout: 'single',
      countries: ['italy'],
    });

    // Patching with explicit countryMap clones incoming array so external mutation has no effect
    const incomingCountries: Array<'italy' | 'japan'> = ['italy', 'japan'];
    room.handleMessage(hostId, {
      type: 'update_room_config',
      countryMap: { layout: 'joined', countries: incomingCountries },
    });
    incomingCountries.push('italy');

    // Deep-clone check on buildRoomStatePayload()
    const internal = room as unknown as {
      buildRoomStatePayload: () => {
        configSummary: { countryMap?: { layout: string; countries: string[] } };
      };
    };
    const snap1 = internal.buildRoomStatePayload();
    expect(snap1.configSummary.countryMap).toEqual({
      layout: 'joined',
      countries: ['italy', 'japan'],
    });
    snap1.configSummary.countryMap!.countries[0] = 'brazil';
    const snap2 = internal.buildRoomStatePayload();
    expect(snap2.configSummary.countryMap).toEqual({
      layout: 'joined',
      countries: ['italy', 'japan'],
    });

    // Switching away to a procedural preset preserves countryMap; toggling back restores it
    room.handleMessage(hostId, { type: 'update_room_config', preset: 'fjord_strait' });
    expect(lastRoomState(hostWs).configSummary.preset).toBe('fjord_strait');
    expect(lastRoomState(hostWs).configSummary.countryMap).toEqual({
      layout: 'joined',
      countries: ['italy', 'japan'],
    });

    room.handleMessage(hostId, { type: 'update_room_config', preset: 'country' });
    expect(lastRoomState(hostWs).configSummary.preset).toBe('country');
    expect(lastRoomState(hostWs).configSummary.countryMap).toEqual({
      layout: 'joined',
      countries: ['italy', 'japan'],
    });

    room.close();
  });

  it('broadcasts concrete resolved terrain.countryMap on start_match and rematch with useTeamCountries: true', () => {
    const room = new GameRoom({ roomCode: 'CTM567' });
    const hostWs = new FakeServerSocket();
    const hostId = room.addHostPlayer(hostWs.asWs(), 'Host');

    room.handleMessage(hostId, {
      type: 'update_room_config',
      preset: 'country',
      countryMap: { layout: 'islands', countries: [], useTeamCountries: true },
      teamSlots: [{ kind: 'human' }, { kind: 'cpu', cpuDifficulty: 'normal' }],
    });
    room.handleMessage(hostId, {
      type: 'update_team_roster',
      nations: ['japan', 'italy'],
    });

    room.handleMessage(hostId, { type: 'start_match' });

    const firstInit = hostWs.sent
      .filter((m): m is Extract<ServerMessage, { type: 'match_init' }> => m.type === 'match_init')
      .pop()!;
    expect(firstInit).toBeDefined();
    expect(firstInit.config.preset).toBe('country');
    expect(firstInit.config.countryMap).toEqual({
      layout: 'islands',
      countries: [],
      useTeamCountries: true,
    });
    expect(firstInit.terrain.kind).toBe('procedural');
    if (firstInit.terrain.kind === 'procedural') {
      expect(firstInit.terrain.preset).toBe('country');
      expect(firstInit.terrain.countryMap).toEqual({
        layout: 'islands',
        countries: ['japan', 'france'],
      });
    }
    expect(parseServerMessage(JSON.stringify(firstInit)).ok).toBe(true);

    // Transition to MATCH_OVER, trigger rematch -> LOBBY, change team nation, and start_match again
    const internal = room as unknown as {
      transitionToMatchOver: () => void;
    };
    internal.transitionToMatchOver();
    room.handleMessage(hostId, { type: 'rematch' });
    expect(room.getStatus()).toBe('LOBBY');
    expect(lastRoomState(hostWs).configSummary.countryMap).toEqual({
      layout: 'islands',
      countries: [],
      useTeamCountries: true,
    });

    room.handleMessage(hostId, {
      type: 'update_team_roster',
      nations: ['brazil', 'mexico'],
    });
    room.handleMessage(hostId, { type: 'start_match' });

    const inits = hostWs.sent.filter(
      (m): m is Extract<ServerMessage, { type: 'match_init' }> => m.type === 'match_init',
    );
    expect(inits).toHaveLength(2);
    const rematchInit = inits[1];
    expect(rematchInit.terrain.kind).toBe('procedural');
    if (rematchInit.terrain.kind === 'procedural') {
      expect(rematchInit.terrain.countryMap).toEqual({
        layout: 'islands',
        countries: ['brazil', 'france'],
      });
    }
    expect(parseServerMessage(JSON.stringify(rematchInit)).ok).toBe(true);

    room.close();
  });
});
