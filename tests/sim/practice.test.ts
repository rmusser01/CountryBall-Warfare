import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { practiceConfig, RANGES } from '../../src/sim/game/Practice';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { ROPE_LATCHES } from '../../src/sim/game/Weapons';
import { DEFAULT_PRACTICE_SEED, loadPracticeSeed, savePracticeSeed } from '../../src/storage/PracticeSeed';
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
  it('has one ball of yours, three targets and every weapon without limit', () => {
    const { engine, targets } = range();
    expect(engine.units.filter((u) => u.teamIndex === 0)).toHaveLength(1);
    expect(targets).toHaveLength(3);
    expect(engine.teams[0].ammo.holy_grenade).toBe(Infinity);
    expect(engine.teams[0].ammo.rope).toBe(Infinity);
  });

  it('stands the targets at short, medium and long range on the same ground every time', () => {
    for (const mode of ['classic', 'side'] as const) {
      const spots = () => new MatchEngine(practiceConfig('practice', mode)).units.map((u) => ({ ...u.pos }));
      const [me, ...others] = spots();
      const reach = others.map((t) => Math.hypot(t.x - me.x, t.z - me.z));
      RANGES.forEach((range, i) => expect(Math.abs(reach[i] - range)).toBeLessThan(6));
      for (const t of others) expect(t.x).toBeGreaterThan(me.x); // all one way, in front of you
      expect(spots()).toEqual([me, ...others]);
    }
  });

  it('keeps the targets near your own height, not up on a floating rock', () => {
    for (const seed of [DEFAULT_PRACTICE_SEED, 'practice', 'range']) {
      const [me, ...others] = new MatchEngine(practiceConfig(seed, 'side')).units;
      for (const t of others) expect(Math.abs(t.pos.y - me.pos.y)).toBeLessThan(9);
    }
  });

  it('stays on open ground: never a style with a roof, islands or high perches', () => {
    for (let i = 0; i < 40; i++) expect(['spires', 'construction', 'cavern']).toContain(practiceConfig(`r${i}`, 'side').stripStyle);
  });

  it('faces your ball at the targets', () => {
    const { engine, targets } = range('side');
    const me = engine.units[0];
    expect(Math.sin(me.aimYaw)).toBeGreaterThan(0.9);
    expect(targets[0].pos.x).toBeGreaterThan(me.pos.x);
  });

  it('lets you fire again as soon as the shot has settled', () => {
    const { engine, step } = range();
    engine.skipTurn();
    step(80); // the short pause at a turn's end, and no intro after it
    expect(engine.turnCount).toBe(1);
    expect(engine.phase).toBe('ACTING');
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
    me.shoes = { kind: 'water_shoes', turns: 2 };
    nextTurn();
    expect(me.alive).toBe(true);
    expect(me.shoes).toBeUndefined();
    expect(engine.getActiveUnit()).toBe(me);
  });

  it('drains the flood after a nuke, so nobody is left drowning', () => {
    const { engine, nextTurn } = range();
    const water = engine.waterLevel;
    engine.raiseWaterLevel(100); // several nukes' worth: everything goes under
    expect(engine.units.some((u) => u.alive)).toBe(false);
    for (let i = 0; i < 2000 && !engine.units.every((u) => u.alive); i++) engine.step(IDLE);
    expect(engine.waterLevel).toBe(water);
    nextTurn();
    expect(engine.units.every((u) => u.alive)).toBe(true);
  });

  it('puts a target back under a rock that hangs over its spot, not on top of it', () => {
    const { engine, targets, nextTurn } = range('side');
    const t = targets[0];
    const home = { ...t.pos };
    const [x, z] = [Math.floor(home.x), Math.floor(home.z)];
    engine.grid.set(x, Math.floor(home.y) + 6, z, VoxelMaterial.ROCK);
    t.alive = false;
    t.hp = 0;
    nextTurn();
    expect(t.pos.y).toBeLessThan(home.y + 1);
  });

  it('hands out separate places when the usual ones are gone', () => {
    const { engine, targets, nextTurn } = range();
    for (const u of targets) {
      for (let y = 1; y < engine.grid.sizeY; y++) engine.grid.set(Math.floor(u.pos.x), y, Math.floor(u.pos.z), VoxelMaterial.AIR);
      u.alive = false;
      u.hp = 0;
    }
    nextTurn();
    for (const a of targets) {
      for (const b of targets) if (a !== b) expect(Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z)).toBeGreaterThan(2);
    }
  });

  it('never runs out of rope latches or once-a-turn tools', () => {
    const { engine, step } = range();
    engine.ropeLatchesLeft = 0;
    engine.jetpackUsedThisTurn = true;
    engine.parachuteUsedThisTurn = true;
    step();
    expect(engine.ropeLatchesLeft).toBe(ROPE_LATCHES);
    expect([engine.jetpackUsedThisTurn, engine.parachuteUsedThisTurn]).toEqual([false, false]);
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

describe('the remembered practice ground', () => {
  it('is the same on every visit until you roll another', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
    expect(loadPracticeSeed(storage)).toBe(DEFAULT_PRACTICE_SEED);
    savePracticeSeed('another', storage);
    expect(loadPracticeSeed(storage)).toBe('another');
    expect(loadPracticeSeed(null)).toBe(DEFAULT_PRACTICE_SEED);
  });
});

