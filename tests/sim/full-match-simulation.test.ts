import { describe, expect, it } from 'vitest';
import { CpuPlanner } from '../../src/sim/ai/CpuPlanner';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  TEAM_COLORS,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
} from '../../src/sim/game/Types';

const IDLE_INPUT: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

function stepCpuMatchTick(engine: MatchEngine, planner: CpuPlanner): SimEvent[] {
  const activeTeam = engine.teams[engine.activeTeamIndex];
  if (activeTeam?.isCpu && (engine.phase === 'ACTING' || engine.phase === 'RETREAT')) {
    const cmd = planner.tick(engine);
    if (cmd.triggerSkip) {
      engine.skipTurn();
    } else if (cmd.triggerAirstrike) {
      const fired =
        cmd.triggerAirstrike.weaponId === 'napalm_strike'
          ? engine.fireNapalmStrike(
              cmd.triggerAirstrike.target,
              cmd.triggerAirstrike.sweepYaw,
            )
          : engine.fireAirstrike(
              cmd.triggerAirstrike.target,
              cmd.triggerAirstrike.sweepYaw,
            );
      if (!fired) {
        engine.step(IDLE_INPUT, FIXED_DT);
      }
    } else {
      engine.step(cmd, FIXED_DT);
    }
  } else {
    engine.step(IDLE_INPUT, FIXED_DT);
  }
  return engine.drainEvents();
}

function assertAllUnitsFinite(engine: MatchEngine): void {
  for (const unit of engine.units) {
    expect(Number.isFinite(unit.pos.x)).toBe(true);
    expect(Number.isFinite(unit.pos.y)).toBe(true);
    expect(Number.isFinite(unit.pos.z)).toBe(true);
    expect(Number.isFinite(unit.vel.x)).toBe(true);
    expect(Number.isFinite(unit.vel.y)).toBe(true);
    expect(Number.isFinite(unit.vel.z)).toBe(true);
    expect(Number.isFinite(unit.hp)).toBe(true);
  }
}

describe('Full Match Headless Endurance Simulation', () => {
  it('completes a full 2-team CPU-vs-CPU match to MATCH_OVER with zero throws or soft-locks', () => {
    const config: MatchConfig = {
      seed: 'endurance-peninsula-volcanic-1',
      preset: 'peninsula_bay',
      biome: 'volcanic',
      turnSeconds: 20,
      suddenDeathRound: 3,
      suddenDeathOneHp: true,
      crateIntervalTurns: 3,
      teams: [
        {
          name: 'Team Poland-Israel',
          color: TEAM_COLORS[0],
          isCpu: true,
          cpuDifficulty: 'normal',
          nations: ['poland', 'israel'],
        },
        {
          name: 'Team Kazakhstan-Nepal',
          color: TEAM_COLORS[1],
          isCpu: true,
          cpuDifficulty: 'normal',
          nations: ['kazakhstan', 'nepal'],
        },
      ],
    };

    const engine = new MatchEngine(config);
    const planner = new CpuPlanner();
    const maxTicks = 10800; // 180s simulated time at 60Hz

    let matchEndedEvents = 0;
    let turnStartedEvents = 0;
    let ticksRun = 0;

    for (let tick = 0; tick < maxTicks; tick++) {
      ticksRun++;
      const events = stepCpuMatchTick(engine, planner);
      for (const ev of events) {
        if (ev.type === 'MATCH_ENDED') matchEndedEvents++;
        if (ev.type === 'TURN_STARTED') turnStartedEvents++;
      }

      if (tick % 300 === 0) {
        assertAllUnitsFinite(engine);
      }

      if (engine.phase === 'MATCH_OVER') {
        break;
      }
    }

    assertAllUnitsFinite(engine);
    expect(engine.phase).toBe('MATCH_OVER');
    expect(engine.winnerTeamIndex !== null || engine.isDraw === true).toBe(true);
    expect(matchEndedEvents).toBe(1);
    expect(turnStartedEvents).toBeGreaterThanOrEqual(1);
    expect(engine.stats.shotsFired).toBeGreaterThan(0);
    expect(ticksRun).toBeLessThanOrEqual(maxTicks);
  });

  it('runs a 4-team CPU match smoothly across multiple turns and team rotations', () => {
    const config: MatchConfig = {
      seed: 'endurance-4team-archipelago',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      turnSeconds: 20,
      suddenDeathRound: 5,
      suddenDeathOneHp: false,
      crateIntervalTurns: 2,
      teams: [
        {
          name: 'Red',
          color: TEAM_COLORS[0],
          isCpu: true,
          cpuDifficulty: 'normal',
          nations: ['poland', 'israel'],
        },
        {
          name: 'Blue',
          color: TEAM_COLORS[1],
          isCpu: true,
          cpuDifficulty: 'normal',
          nations: ['kazakhstan', 'nepal'],
        },
        {
          name: 'Gold',
          color: TEAM_COLORS[2],
          isCpu: true,
          cpuDifficulty: 'normal',
          nations: ['reichtangle', 'usa'],
        },
        {
          name: 'Teal',
          color: TEAM_COLORS[3],
          isCpu: true,
          cpuDifficulty: 'normal',
          nations: ['uk', 'japan'],
        },
      ],
    };

    const engine = new MatchEngine(config);
    const planner = new CpuPlanner();
    const teamsSeen = new Set<number>();
    const unitsSeen = new Set<string>();

    // Seed initial turn team/unit from initial events
    for (const ev of engine.drainEvents()) {
      if (ev.type === 'TURN_STARTED') {
        teamsSeen.add(ev.teamIndex);
        unitsSeen.add(ev.unitId);
      }
    }

    const maxTicks = 5400; // 90s simulated time
    for (let tick = 0; tick < maxTicks; tick++) {
      const events = stepCpuMatchTick(engine, planner);
      for (const ev of events) {
        if (ev.type === 'TURN_STARTED') {
          teamsSeen.add(ev.teamIndex);
          unitsSeen.add(ev.unitId);
        }
      }

      if (tick % 300 === 0) {
        assertAllUnitsFinite(engine);
      }

      if (engine.phase === 'MATCH_OVER') {
        break;
      }

      // Once we've observed multiple rounds and all 4 teams rotating cleanly, we can stop early
      if (engine.roundNumber >= 2 && teamsSeen.size === 4 && engine.turnCount >= 5) {
        break;
      }
    }

    assertAllUnitsFinite(engine);
    expect(teamsSeen.size).toBe(4);
    expect(unitsSeen.size).toBeGreaterThanOrEqual(4);
    expect(engine.turnCount).toBeGreaterThanOrEqual(4);
    expect(engine.roundNumber).toBeGreaterThanOrEqual(2);
    expect(engine.stats.shotsFired).toBeGreaterThan(0);
  });
});
