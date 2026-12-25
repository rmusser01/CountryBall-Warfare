import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { practiceConfig } from '../../src/sim/game/Practice';
import { fullHp, type PlayerInput } from '../../src/sim/game/Types';

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };

function range(mode: 'classic' | 'side' = 'classic') {
  const engine = new MatchEngine(practiceConfig('range', mode));
  const step = (n = 1) => { for (let i = 0; i < n; i++) engine.step(IDLE); };
  const untilActing = () => { for (let i = 0; i < 900 && engine.phase !== 'ACTING'; i++) step(); };
  /** Ends this turn and waits for the next one to start. */
  const nextTurn = () => {
    const turn = engine.turnCount;
    engine.skipTurn();
    for (let i = 0; i < 2000 && (engine.turnCount === turn || engine.phase !== 'ACTING'); i++) step();
    expect(engine.turnCount).toBe(turn + 1);
  };
  untilActing();
  const targets = engine.units.filter((u) => u.teamIndex === 1);
  return { engine, step, untilActing, nextTurn, targets };
}

describe('practice range', () => {
  it('has one ball of yours, several targets and every weapon without limit', () => {
    const { engine, targets } = range();
    expect(engine.units.filter((u) => u.teamIndex === 0)).toHaveLength(1);
    expect(targets.length).toBeGreaterThanOrEqual(3);
    expect(engine.teams[0].ammo.holy_grenade).toBe(Infinity);
    expect(engine.teams[0].ammo.rope).toBe(Infinity);
  });

  it('has no turn clock', () => {
    const { engine, step } = range();
    const before = engine.turnTimer;
    step(60 * 90);
    expect(engine.phase).toBe('ACTING');
    expect(engine.turnTimer).toBe(before);
  });

  it('gives every turn back to you', () => {
    const { engine, nextTurn } = range();
    for (let i = 0; i < 3; i++) {
      nextTurn();
      expect(engine.activeTeamIndex).toBe(0);
    }
  });

  it('brings beaten targets back at full health, and never ends', () => {
    const { engine, targets, nextTurn } = range();
    for (const t of targets) { t.alive = false; t.hp = 0; }
    nextTurn();
    expect(engine.phase).toBe('ACTING');
    expect(targets.every((t) => t.alive && t.hp === fullHp(t))).toBe(true);
    for (const t of targets) expect(t.pos.y).toBeGreaterThan(engine.waterLevel);
    targets[0].hp = 1;
    nextTurn();
    expect(targets[0].hp).toBe(fullHp(targets[0]));
  });

  it('brings your own ball back too', () => {
    const { engine, nextTurn } = range('side');
    const me = engine.units.find((u) => u.teamIndex === 0)!;
    me.alive = false;
    me.hp = 0;
    nextTurn();
    expect(me.alive).toBe(true);
    expect(engine.getActiveUnit()).toBe(me);
  });

  it('has no wind until you set it, and keeps what you set', () => {
    const { engine, nextTurn } = range();
    expect(engine.wind.strength).toBe(0);
    engine.setPracticeWind(0.5, Math.PI / 2);
    nextTurn();
    expect(engine.wind.strength).toBeCloseTo(5);
    expect(engine.wind.z).toBeCloseTo(5);
    engine.setPracticeWind(0, 0);
    expect(engine.wind.strength).toBe(0);
  });

  it('keeps Side View wind along the strip', () => {
    const { engine } = range('side');
    engine.setPracticeWind(1, Math.PI);
    expect([engine.wind.x, engine.wind.z]).toEqual([-10, 0]);
  });

  it('leaves the wind of a real match alone', () => {
    const engine = new MatchEngine({ ...practiceConfig('range', 'classic'), practice: false });
    const before = { ...engine.wind };
    engine.setPracticeWind(1, 0);
    expect(engine.wind).toEqual(before);
  });
});
