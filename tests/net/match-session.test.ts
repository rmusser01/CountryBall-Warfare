import { describe, expect, it, vi } from 'vitest';
import { LocalMatchSession, OnlineMatchSession } from '../../src/net/MatchSession';
import type { ClientMessage } from '../../src/net/Protocol';
import type { RemoteMatchView } from '../../src/net/RemoteMatchView';
import type { CpuCommand, CpuPlanner } from '../../src/sim/ai/CpuPlanner';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { FIXED_DT, TEAM_COLORS, type MatchConfig } from '../../src/sim/game/Types';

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
