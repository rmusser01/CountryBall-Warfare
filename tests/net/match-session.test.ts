import { describe, expect, it, vi } from 'vitest';
import { LocalMatchSession, OnlineMatchSession } from '../../src/net/MatchSession';
import type { ClientMessage } from '../../src/net/Protocol';
import type { RemoteMatchView } from '../../src/net/RemoteMatchView';
import type { CpuCommand, CpuPlanner } from '../../src/sim/ai/CpuPlanner';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { FIXED_DT, TEAM_COLORS, type MatchConfig, type PlayerInput, type UnitState } from '../../src/sim/game/Types';

const IDLE_INPUT: PlayerInput = {
  moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false,
};

function makeConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'session-super-test',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    mapSize: 'small',
    turnSeconds: 45,
    suddenDeathRound: 10,
    suddenDeathOneHp: false,
    crateIntervalTurns: 3,
    fogOfWar: false,
    superWeapons: 'sandbox',
    teams: [
      {
        name: 'Allies',
        color: TEAM_COLORS[0],
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['poland', 'uk'],
      },
      {
        name: 'Axis',
        color: TEAM_COLORS[1],
        isCpu: true,
        cpuDifficulty: 'normal',
        nations: ['germany', 'russia'],
      },
    ],
    ...overrides,
  };
}

function advanceToActing(engine: MatchEngine): void {
  for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
    engine.step(
      { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
      FIXED_DT,
    );
  }
}

describe('MatchSession Wave 4 super strikes', () => {
  it('LocalMatchSession.fireSuperStrike fires selected super strike and consumes ammo', () => {
    const engine = new MatchEngine(makeConfig());
    advanceToActing(engine);
    const session = new LocalMatchSession(engine);

    expect(session.selectWeapon('bomb_500kg')).toBe(true);
    expect(session.fireSuperStrike({ x: 64, y: 18, z: 64 })).toBe(true);
    expect(engine.phase).toBe('RESOLVING');
    expect(engine.activeDisasters.some((d) => d.kind === 'bomb_500kg')).toBe(true);
    expect(engine.teams[0].ammo.bomb_500kg).toBe(0);

    session.dispose();
  });

  it('LocalMatchSession.step dispatches CPU cmd.triggerSuperStrike and falls back cleanly when rejected', () => {
    const engine = new MatchEngine(
      makeConfig({
        teams: [
          {
            name: 'CPU Alpha',
            color: TEAM_COLORS[0],
            isCpu: true,
            cpuDifficulty: 'normal',
            nations: ['poland'],
          },
          {
            name: 'Human Beta',
            color: TEAM_COLORS[1],
            isCpu: false,
            cpuDifficulty: 'normal',
            nations: ['uk'],
          },
        ],
      }),
    );
    advanceToActing(engine);

    const superCmd: CpuCommand = {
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
    };
    const stubPlanner = {
      tick: vi.fn(() => superCmd),
      isThinking: () => false,
    } as unknown as CpuPlanner;

    const session = new LocalMatchSession(engine, stubPlanner);
    const events = session.step(FIXED_DT, null);

    expect(engine.selectedWeapon).toBe('orbital_laser');
    expect(engine.phase).toBe('RESOLVING');
    expect(engine.activeDisasters.some((d) => d.kind === 'orbital_laser')).toBe(true);
    expect(events.some((ev) => ev.type === 'DISASTER_WARNING')).toBe(true);

    // Fallback when selectWeapon fails (0 ammo on requested weapon while another super is selected):
    // must NOT misfire the previously selected weapon and must still step simulation cleanly
    engine.phase = 'ACTING';
    engine.selectWeapon('bomb_500kg');
    expect(engine.selectedWeapon).toBe('bomb_500kg');
    const prevTimer = engine.turnTimer;
    session.step(FIXED_DT, null);
    expect(engine.teams[0].ammo.bomb_500kg).toBe(1);
    expect(engine.activeDisasters.some((d) => d.kind === 'bomb_500kg')).toBe(false);
    expect(engine.turnTimer).toBeLessThan(prevTimer);

    session.dispose();
  });

  it('goes on counting its inputs after a reconnect, so the server does not take them for old ones', () => {
    const sent: ClientMessage[] = [];
    const client = { send: (msg: ClientMessage) => sent.push(msg) };
    const view = {
      phase: 'ACTING',
      activeTool: null,
      isLocalPlayerControllingTurn: () => true,
      advanceInterpolation: vi.fn(),
      drainEvents: () => [],
      getActiveUnit: () => null,
      clearLocalAimOverride: vi.fn(),
    } as unknown as RemoteMatchView;
    const seqs = () => sent.flatMap((m) => (m.type === 'input' ? [m.seq] : []));

    const before = new OnlineMatchSession(client, view);
    for (let i = 0; i < 30; i++) before.step(0.05, { ...IDLE_INPUT, moveX: 1 });
    const last = seqs().at(-1)!;
    new OnlineMatchSession(client, view).step(0.05, { ...IDLE_INPUT, moveX: 1 });
    expect(seqs().at(-1)).toBe(last + 1);
  });

  it('OnlineMatchSession.fireSuperStrike sends fire_super_strike action only when controlling ACTING with placement super', () => {
    const sent: ClientMessage[] = [];
    const mockClient = { send: vi.fn((msg: ClientMessage) => sent.push(msg)) };
    const mockView = {
      phase: 'ACTING',
      selectedWeapon: 'obelisk',
      activeTool: null,
      isLocalPlayerControllingTurn: vi.fn(() => true),
      advanceInterpolation: vi.fn(),
      drainEvents: vi.fn(() => []),
    } as unknown as RemoteMatchView;

    const session = new OnlineMatchSession(mockClient, mockView);

    expect(session.fireSuperStrike({ x: 30, y: 14, z: 50 })).toBe(true);
    expect(sent).toEqual([
      { type: 'action', kind: 'fire_super_strike', target: { x: 30, y: 14, z: 50 } },
    ]);

    // Accepts orbital_laser and bomb_500kg too
    (mockView as unknown as { selectedWeapon: string }).selectedWeapon = 'orbital_laser';
    expect(session.fireSuperStrike({ x: 10, y: 12, z: 14 })).toBe(true);
    (mockView as unknown as { selectedWeapon: string }).selectedWeapon = 'bomb_500kg';
    expect(session.fireSuperStrike({ x: 15, y: 12, z: 16 })).toBe(true);
    expect(sent).toHaveLength(3);

    // Rejects non-placement weapons, non-ACTING phase, activeTool !== null, or non-controlling turn
    (mockView as unknown as { selectedWeapon: string }).selectedWeapon = 'bazooka';
    expect(session.fireSuperStrike({ x: 1, y: 2, z: 3 })).toBe(false);

    (mockView as unknown as { selectedWeapon: string }).selectedWeapon = 'obelisk';
    (mockView as unknown as { phase: string }).phase = 'RESOLVING';
    expect(session.fireSuperStrike({ x: 1, y: 2, z: 3 })).toBe(false);

    (mockView as unknown as { phase: string }).phase = 'ACTING';
    (mockView as unknown as { activeTool: unknown }).activeTool = { kind: 'jetpack' };
    expect(session.fireSuperStrike({ x: 1, y: 2, z: 3 })).toBe(false);

    (mockView as unknown as { activeTool: unknown }).activeTool = null;
    (mockView.isLocalPlayerControllingTurn as ReturnType<typeof vi.fn>).mockReturnValue(false);
    expect(session.fireSuperStrike({ x: 1, y: 2, z: 3 })).toBe(false);

    expect(sent).toHaveLength(3);
    session.dispose();
  });
});

describe('MatchSession Forts Mode actions & CPU fortAction dispatch', () => {
  it('LocalMatchSession delegates fortBuild, fortUpgrade, and fortRepair to MatchEngine', () => {
    const engine = new MatchEngine(
      makeConfig({
        gameMode: 'forts',
        fortTemplate: 'twin_citadels',
        mapSize: 'small',
      }),
    );
    advanceToActing(engine);
    const session = new LocalMatchSession(engine);

    const openSlot = engine.forts!.slots.find(
      (s) => s.ownerTeamIndex === 0 && !s.isKeep && s.buildingId === null && s.connectedTeams.includes(0),
    )!;
    expect(openSlot).toBeDefined();

    // Free action builds a watchtower and stays in ACTING
    expect(session.fortBuild(openSlot.id, 'watchtower')).toBe(true);
    expect(engine.phase).toBe('ACTING');
    expect(engine.forts!.fortActionUsedThisTurn).toBe(true);
    const built = engine.forts!.buildings.find((b) => b.slotId === openSlot.id)!;
    expect(built.kind).toBe('watchtower');

    // Second fort action same turn is rejected
    expect(session.fortUpgrade(built.id)).toBe(false);
    expect(session.fortRepair(built.id)).toBe(false);

    session.dispose();
  });

  it('LocalMatchSession.step dispatches CPU cmd.fortAction before weapon commands', () => {
    const engine = new MatchEngine(
      makeConfig({
        gameMode: 'forts',
        fortTemplate: 'twin_citadels',
        mapSize: 'small',
        teams: [
          {
            name: 'CPU Alpha',
            color: TEAM_COLORS[0],
            isCpu: true,
            cpuDifficulty: 'normal',
            nations: ['poland'],
          },
          {
            name: 'Human Beta',
            color: TEAM_COLORS[1],
            isCpu: false,
            cpuDifficulty: 'normal',
            nations: ['uk'],
          },
        ],
      }),
    );
    advanceToActing(engine);

    const openSlot = engine.forts!.slots.find(
      (s) => s.ownerTeamIndex === 0 && !s.isKeep && s.buildingId === null && s.connectedTeams.includes(0),
    )!;

    const fortCmd: CpuCommand = {
      moveX: 0,
      moveZ: 0,
      jump: false,
      aimDeltaYaw: 0,
      aimDeltaPitch: 0,
      fireHeld: false,
      fortAction: { action: 'build', slotId: openSlot.id, building: 'depot' },
      triggerSkip: true, // fortAction must run BEFORE triggerSkip!
    };
    const stubPlanner = {
      tick: vi.fn(() => fortCmd),
      isThinking: () => false,
    } as unknown as CpuPlanner;

    const session = new LocalMatchSession(engine, stubPlanner);
    const events = session.step(FIXED_DT, null);

    expect(engine.forts!.buildings.some((b) => b.slotId === openSlot.id && b.kind === 'depot')).toBe(
      true,
    );
    expect(events.some((ev) => ev.type === 'FORT_BUILDING_BUILT')).toBe(true);
    expect(engine.phase).toBe('ACTING');

    session.dispose();
  });

  it('OnlineMatchSession sends fort_build/upgrade/repair without local voxel mutation and enforces guards', () => {
    const sent: ClientMessage[] = [];
    const mockClient = { send: vi.fn((msg: ClientMessage) => sent.push(msg)) };
    const mockView = {
      phase: 'ACTING',
      activeTool: null,
      isCharging: false,
      selectedWeapon: 'bazooka',
      shotgunShotsLeft: 2,
      forts: {
        slots: [],
        buildings: [],
        fortActionUsedThisTurn: false,
        repairCooldownByTeam: [0, -1],
        wonderTurnsLeftByTeam: [null, null],
        unlockedTiersByTeam: [[], []],
      },
      isLocalPlayerControllingTurn: vi.fn(() => true),
      advanceInterpolation: vi.fn(),
      drainEvents: vi.fn(() => []),
    } as unknown as RemoteMatchView;

    const session = new OnlineMatchSession(mockClient, mockView);

    expect(session.fortBuild('t0_s1', 'watchtower')).toBe(true);
    expect(session.fortUpgrade('b_1')).toBe(true);
    expect(session.fortRepair('b_keep_0')).toBe(true);
    expect(sent).toEqual([
      { type: 'action', kind: 'fort_build', slotId: 't0_s1', building: 'watchtower' },
      { type: 'action', kind: 'fort_upgrade', buildingId: 'b_1' },
      { type: 'action', kind: 'fort_repair', buildingId: 'b_keep_0' },
    ]);
    // No optimistic mutation of fortActionUsedThisTurn
    expect(mockView.forts!.fortActionUsedThisTurn).toBe(false);

    // Rejects when fortActionUsedThisTurn === true
    (mockView.forts as { fortActionUsedThisTurn: boolean }).fortActionUsedThisTurn = true;
    expect(session.fortBuild('t0_s1', 'turret')).toBe(false);
    expect(session.fortUpgrade('b_1')).toBe(false);
    expect(session.fortRepair('b_keep_0')).toBe(false);

    // Rejects when forts === null (Classic mode)
    (mockView as unknown as { forts: unknown }).forts = null;
    expect(session.fortBuild('t0_s1', 'turret')).toBe(false);

    // Rejects when charging, activeTool !== null, phase !== ACTING, or not controlling
    (mockView as unknown as { forts: unknown }).forts = {
      slots: [],
      buildings: [],
      fortActionUsedThisTurn: false,
      repairCooldownByTeam: [0, 0],
      wonderTurnsLeftByTeam: [null, null],
      unlockedTiersByTeam: [[], []],
    };
    (mockView as unknown as { isCharging: boolean }).isCharging = true;
    expect(session.fortBuild('t0_s1', 'turret')).toBe(false);
    (mockView as unknown as { isCharging: boolean }).isCharging = false;

    (mockView as unknown as { activeTool: unknown }).activeTool = { kind: 'jetpack' };
    expect(session.fortUpgrade('b_1')).toBe(false);
    (mockView as unknown as { activeTool: unknown }).activeTool = null;

    (mockView as unknown as { phase: string }).phase = 'RESOLVING';
    expect(session.fortRepair('b_keep_0')).toBe(false);
    (mockView as unknown as { phase: string }).phase = 'ACTING';

    (mockView.isLocalPlayerControllingTurn as ReturnType<typeof vi.fn>).mockReturnValue(false);
    expect(session.fortBuild('t0_s1', 'turret')).toBe(false);

    expect(sent).toHaveLength(3);
    session.dispose();
  });
});

describe('MatchSession rope and backflip', () => {
  const still: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };

  it('a local frame of several steps keeps reeling but flips once', () => {
    const engine = new MatchEngine(makeConfig());
    advanceToActing(engine);
    const session = new LocalMatchSession(engine);
    const step = vi.spyOn(engine, 'step');
    session.step(FIXED_DT * 3.5, { ...still, reel: 1, backflip: true });
    expect(step.mock.calls.map(([i]) => i.reel)).toEqual([1, 1, 1]);
    expect(step.mock.calls.map(([i]) => Boolean(i.backflip))).toEqual([true, false, false]);
    session.dispose();
  });

  function online(tool: { kind: 'rope'; standing: boolean } | null = null) {
    const sent: Extract<ClientMessage, { type: 'input' }>[] = [];
    const view = {
      phase: 'ACTING',
      activeTool: tool,
      isCharging: false,
      isLocalPlayerControllingTurn: () => true,
      advanceInterpolation: vi.fn(),
      drainEvents: () => [],
      getActiveUnit: () => ({ aimYaw: 0, aimPitch: 0 }) as UnitState,
      setLocalAim: vi.fn(),
      clearLocalAimOverride: vi.fn(),
    };
    const session = new OnlineMatchSession(
      { send: (m: ClientMessage) => { if (m.type === 'input') sent.push(m); } },
      view as unknown as RemoteMatchView,
    );
    return { sent, view, session };
  }
  // Short enough that the 20 Hz heartbeat never fires, so every message is one sent at once.
  const DT = 0.001;

  it('online, a reel change is sent at once, and one double press sends backflipPressed once', () => {
    const { sent, session } = online();
    session.step(DT, still);
    expect(sent).toHaveLength(0);
    session.step(DT, { ...still, reel: 1 });
    session.step(DT, { ...still, reel: 1 });
    expect(sent.map((m) => m.reel)).toEqual([1]);
    session.step(DT, still);
    expect(sent.map((m) => m.reel)).toEqual([1, 0]);

    sent.length = 0;
    session.step(DT, { ...still, backflip: true });
    session.step(DT, still);
    session.step(0.06, still);
    expect(sent.map((m) => m.backflipPressed)).toEqual([true, false]);
  });

  it('online, a long jump goes as a jump press flagged long, once', () => {
    const { sent, session } = online();
    session.step(DT, { ...still, jump: true, longJump: true });
    session.step(DT, still);
    session.step(0.06, still);
    expect([sent[0]!.jumpPressed, sent[0]!.longJumpPressed]).toEqual([true, true]);
    expect(sent.filter((m) => m.longJumpPressed)).toHaveLength(1);
  });

  it('online, moving keeps the local aim while the rope is out', () => {
    const roped = online({ kind: 'rope', standing: false });
    roped.session.step(DT, { ...still, moveX: 1 });
    expect(roped.view.clearLocalAimOverride).not.toHaveBeenCalled();
    const free = online();
    free.session.step(DT, { ...still, moveX: 1 });
    expect(free.view.clearLocalAimOverride).toHaveBeenCalled();
  });

  it('online, walking with the rope attached drops the local aim: the server turns the ball', () => {
    const walking = online({ kind: 'rope', standing: true });
    walking.session.step(DT, { ...still, moveX: 1 });
    expect(walking.view.clearLocalAimOverride).toHaveBeenCalled();
  });
});
