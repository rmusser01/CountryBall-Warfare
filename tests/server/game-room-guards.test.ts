import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { GameRoom } from '../../server/GameRoom';
import type { ServerMessage } from '../../src/net/Protocol';
import { serializeCustomMap } from '../../src/sim/editor/CustomMapFormat';
import { VoxelMaterial } from '../../src/sim/game/Types';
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

describe('GameRoom final-fix guards', () => {
  it('ignores preset, biome, and mapSize patches in handleUpdateRoomConfig while a custom map is active', () => {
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

    // Attempt to mutate preset, biome, mapSize alongside a valid match rule (turnSeconds)
    room.handleMessage(hostId, {
      type: 'update_room_config',
      preset: 'fortress_mesa',
      biome: 'desert',
      mapSize: 'large',
      turnSeconds: 60,
    });

    const statesAfter = hostWs.sent.filter(
      (m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state',
    );
    const latest = statesAfter[statesAfter.length - 1];
    expect(latest.configSummary.preset).toBe(prevPreset);
    expect(latest.configSummary.biome).toBe('alpine');
    expect(latest.configSummary.mapSize).toBe('small');
    expect(latest.configSummary.turnSeconds).toBe(60);

    // Clearing the custom map allows updating preset/biome/mapSize again
    room.handleMessage(hostId, { type: 'set_custom_map', mapJson: null });
    room.handleMessage(hostId, {
      type: 'update_room_config',
      preset: 'fortress_mesa',
      biome: 'desert',
      mapSize: 'medium',
    });
    const statesCleared = hostWs.sent.filter(
      (m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state',
    );
    const cleared = statesCleared[statesCleared.length - 1];
    expect(cleared.configSummary.preset).toBe('fortress_mesa');
    expect(cleared.configSummary.biome).toBe('desert');
    expect(cleared.configSummary.mapSize).toBe('medium');

    room.close();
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
