import { describe, expect, it } from 'vitest';
import { effectiveHp } from '../../src/sim/physics/Damage';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { POGO_HEIGHTS, stompDamage } from '../../src/sim/game/Pogo';
import {
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
  type TeamConfig,
  type UnitState,
} from '../../src/sim/game/Types';
import { WEAPONS } from '../../src/sim/game/Weapons';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const FIRE: PlayerInput = { ...IDLE, fireHeld: true };
const SPACE: PlayerInput = { ...IDLE, jump: true };
const RIGHT: PlayerInput = { ...IDLE, moveX: 1 };
const GROUND = 17 + UNIT_COLLISION_RADIUS;
const START = 40.5;

const team = (name: string): TeamConfig => ({
  name,
  color: '#f00',
  isCpu: false,
  cpuDifficulty: 'normal',
  nations: ['poland', 'usa'],
});

const config = (strip: boolean): MatchConfig => ({
  seed: 'pogo-seed',
  preset: 'shattered_archipelago',
  biome: 'temperate',
  gameMode: strip ? 'side' : 'classic',
  turnSeconds: 45,
  retreatSeconds: 5,
  suddenDeathRound: 0,
  suddenDeathOneHp: false,
  crateIntervalTurns: 0,
  teams: [team('Red'), team('Blue')],
});

function flatten(grid: VoxelGrid): VoxelGrid {
  for (let z = 0; z < (grid.strip ? 1 : grid.sizeZ); z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      // A 3D grid starts out empty; a strip has its own map to clear away.
      for (let y = 0; y < (grid.strip ? grid.sizeY : 17); y++) {
        grid.set(x, y, z, y <= 16 ? VoxelMaterial.DIRT : VoxelMaterial.AIR);
      }
    }
  }
  return grid;
}

/** Flat ground, the active ball at rest at x=40.5 with the Pogo Stick selected, everyone else far away. */
function setup(strip: boolean) {
  const engine = new MatchEngine(config(strip), strip ? undefined : flatten(new VoxelGrid()));
  if (strip) flatten(engine.grid);
  engine.mines.length = 0;
  // Onto the new ground before the first step, or the fall would hurt them.
  for (const u of engine.units) place(u, u.pos.x, GROUND, u.pos.z);
  for (let i = 0; i < 300 && engine.phase !== 'ACTING'; i++) engine.step(IDLE, FIXED_DT);
  const ball = engine.getActiveUnit()!;
  const z = strip ? engine.grid.planeZ : 64.5;
  let n = 0;
  for (const u of engine.units) {
    place(u, u === ball ? START : 90.5 + 6 * n++, GROUND, z);
    u.grounded = true;
    u.settled = true;
  }
  ball.yaw = ball.aimYaw = Math.PI / 2;
  engine.selectWeapon('pogo');
  engine.drainEvents();
  const enemies = engine.units.filter((u) => u.teamIndex !== ball.teamIndex);
  const mate = engine.units.find((u) => u.teamIndex === ball.teamIndex && u !== ball)!;
  return { engine, ball, z, enemies, mate, team: engine.teams[ball.teamIndex] };
}

function place(u: UnitState, x: number, y: number, z: number) {
  u.pos = { x, y, z };
  u.vel = { x: 0, y: 0, z: 0 };
  u.fallStartY = y;
  u.moveState = 'normal';
}

type Rig = ReturnType<typeof setup>;
const tick = (r: Rig, input: PlayerInput = IDLE, n = 1) => {
  for (let i = 0; i < n; i++) r.engine.step(input, FIXED_DT);
};
const riding = (r: Rig) => r.engine.activeTool?.kind === 'pogo';
/** Gets on in mid-air, `drop` blocks above the level of anyone standing at `x`. */
function dropOn(r: Rig, x: number, drop: number) {
  place(r.ball, x, GROUND + drop, r.z);
  r.ball.grounded = false;
  tick(r, FIRE);
  expect(riding(r)).toBe(true);
}
/** Steps until `done`, failing after ten seconds. */
function until(r: Rig, done: () => boolean, input: PlayerInput = IDLE) {
  for (let i = 0; i < 600; i++) {
    if (done()) return;
    r.engine.step(input, FIXED_DT);
  }
  throw new Error('never happened');
}
/** Heights of the next `n` bounces, blocks above standing. `inputs` cycles per bounce. */
function peaks(r: Rig, n: number, input: (bounce: number) => PlayerInput): number[] {
  const out: number[] = [];
  let top = -Infinity;
  let rising = false;
  for (let i = 0; i < 1200 && out.length < n; i++) {
    r.engine.step(input(out.length), FIXED_DT);
    if (r.ball.vel.y > 0) {
      if (!rising) top = -Infinity;
      rising = true;
    }
    top = Math.max(top, r.ball.pos.y - GROUND);
    if (rising && r.ball.vel.y < 0) {
      out.push(top);
      rising = false;
    }
  }
  return out;
}
const near = (got: number[], want: number[]) => {
  expect(got).toHaveLength(want.length);
  got.forEach((h, i) => expect(Math.abs(h - want[i]), `bounce ${i}: ${h}`).toBeLessThan(0.4));
};

describe('stompDamage', () => {
  it('is 15 from 3 blocks or less, 35 from 9 and never over 45', () => {
    expect([1, 3, 9, 12, 40].map((d) => stompDamage(d, WEAPONS.pogo.maxDamage))).toEqual([15, 15, 35, 45, 45]);
  });
});

describe.each([['3D', false], ['Side View', true]] as const)('Pogo Stick in %s', (_name, strip) => {
  it('bounces by itself, 3 blocks high without Space', () => {
    const r = setup(strip);
    tick(r, FIRE);
    expect(riding(r)).toBe(true);
    near(peaks(r, 3, () => IDLE), [3, 3, 3]);
  });

  it('goes higher each time Space is held on landing, up to 9, and back to 3 without it', () => {
    const r = setup(strip);
    tick(r, FIRE);
    expect(POGO_HEIGHTS).toEqual([3, 5, 7, 9]);
    near(peaks(r, 7, (n) => (n < 5 ? SPACE : IDLE)), [3, 5, 7, 9, 9, 3, 3]);
  });

  it('steers with the movement keys and stops over a spot when they are let go', () => {
    const r = setup(strip);
    tick(r, FIRE);
    tick(r, RIGHT, 60);
    expect(r.ball.pos.x).toBeGreaterThan(START + 6);
    tick(r, IDLE, 60);
    const x = r.ball.pos.x;
    tick(r, IDLE, 60);
    expect(Math.abs(r.ball.pos.x - x)).toBeLessThan(0.2);
  });

  it('a landing on the stick never hurts, from any height', () => {
    const r = setup(strip);
    dropOn(r, START, 28);
    const hp = effectiveHp(r.ball);
    until(r, () => r.ball.vel.y > 0);
    expect(effectiveHp(r.ball)).toBe(hp);
    expect(riding(r)).toBe(true);
  });

  it('getting off keeps your shot, and a fall counts from there', () => {
    const r = setup(strip);
    dropOn(r, START, 28);
    const hp = effectiveHp(r.ball);
    expect(r.engine.detachPogo()).toBe(true);
    expect(r.engine.phase).toBe('ACTING');
    until(r, () => r.ball.grounded);
    expect(effectiveHp(r.ball)).toBeLessThan(hp);
  });

  it('after getting off you can fire, and Space still held does not hop', () => {
    const r = setup(strip);
    tick(r, FIRE);
    tick(r, SPACE, 5);
    r.engine.detachPogo();
    until(r, () => r.ball.grounded, SPACE);
    tick(r, SPACE, 20);
    expect(r.ball.grounded).toBe(true);
    expect(r.engine.phase).toBe('ACTING');
    r.engine.selectWeapon('shotgun');
    tick(r);
    tick(r, FIRE);
    expect(r.engine.shotgunShotsLeft).toBe(1);
  });

  it('takes one of 2, once a turn', () => {
    const r = setup(strip);
    expect(r.team.ammo.pogo).toBe(2);
    tick(r, FIRE);
    expect(r.team.ammo.pogo).toBe(1);
    r.engine.detachPogo();
    expect(r.engine.pogoUsedThisTurn).toBe(true);
    r.engine.selectWeapon('pogo');
    expect(r.engine.selectedWeapon).not.toBe('pogo');
  });

  it('landing on an enemy hurts it, throws it away from you and is your attack', () => {
    const r = setup(strip);
    const foe = r.enemies[0];
    place(foe, START + 0.6, GROUND, r.z);
    const hp = effectiveHp(foe);
    dropOn(r, START, 3);
    until(r, () => effectiveHp(foe) < hp);
    expect(hp - effectiveHp(foe)).toBeGreaterThanOrEqual(15);
    expect(hp - effectiveHp(foe)).toBeLessThanOrEqual(17);
    expect(foe.vel.x).toBeGreaterThan(5);
    expect(foe.moveState).toBe('knocked');
    expect(r.ball.vel.y).toBeGreaterThan(5);
    expect(r.engine.activeTool).toBeNull();
    expect(r.engine.phase).toBe('RETREAT');
    expect(r.engine.retreatTimer).toBeGreaterThan(4);
  });

  it('a longer drop hurts more, and Overcharge doubles it', () => {
    const hit = (drop: number, multiplier: number) => {
      const r = setup(strip);
      const foe = r.enemies[0];
      foe.hp = foe.maxHp = 500;
      place(foe, START, GROUND, r.z);
      r.engine.damageMultiplier = multiplier;
      dropOn(r, START, drop);
      until(r, () => r.engine.phase !== 'ACTING');
      return 500 - effectiveHp(foe);
    };
    expect(Math.abs(hit(9, 1) - 35)).toBeLessThanOrEqual(2);
    expect(hit(20, 1)).toBe(45);
    expect(hit(20, 2)).toBe(90);
  });

  it('coming down beside an enemy does nothing', () => {
    const r = setup(strip);
    const foe = r.enemies[0];
    place(foe, START + 1.7, GROUND, r.z);
    const hp = effectiveHp(foe);
    tick(r, FIRE);
    tick(r, IDLE, 200);
    expect(effectiveHp(foe)).toBe(hp);
    expect(riding(r)).toBe(true);
  });

  it('an enemy in a tunnel under your landing spot is safe', () => {
    const r = setup(strip);
    for (let x = 36; x <= 46; x++) {
      for (let y = 12; y <= 14; y++) {
        for (let z = 0; z < (strip ? 1 : r.engine.grid.sizeZ); z++) r.engine.grid.set(x, y, z, VoxelMaterial.AIR);
      }
    }
    const foe = r.enemies[0];
    place(foe, START, 12 + UNIT_COLLISION_RADIUS, r.z);
    const hp = effectiveHp(foe);
    tick(r, FIRE);
    tick(r, SPACE, 300);
    expect(effectiveHp(foe)).toBe(hp);
    expect(riding(r)).toBe(true);
  });

  it('a teammate is only something to bounce off', () => {
    const r = setup(strip);
    place(r.mate, START, GROUND, r.z);
    const hp = effectiveHp(r.mate);
    dropOn(r, START, 3);
    until(r, () => r.ball.vel.y > 0);
    expect(r.ball.pos.y).toBeGreaterThan(GROUND + 1);
    expect(effectiveHp(r.mate)).toBe(hp);
    expect(r.mate.moveState).toBe('normal');
    expect(riding(r)).toBe(true);
  });

  it('a full-height bounce onto someone on the same level does 35', () => {
    const r = setup(strip);
    tick(r, FIRE);
    peaks(r, 4, () => SPACE);
    const foe = r.enemies[0];
    place(foe, r.ball.pos.x, GROUND, r.z);
    const hp = effectiveHp(foe);
    until(r, () => r.engine.phase !== 'ACTING');
    expect(Math.abs(hp - effectiveHp(foe) - 35)).toBeLessThanOrEqual(1);
  });

  it('with two enemies underneath, only the nearer one is hit', () => {
    const r = setup(strip);
    const [close, far] = r.enemies;
    place(close, START - 0.3, GROUND, r.z);
    place(far, START + 0.7, GROUND, r.z);
    const hp = [effectiveHp(close), effectiveHp(far)];
    dropOn(r, START, 3);
    until(r, () => r.engine.phase !== 'ACTING');
    expect(effectiveHp(close)).toBeLessThan(hp[0]);
    expect(effectiveHp(far)).toBe(hp[1]);
  });

  it('a mine set off by the landing that hits someone still leaves the attack its Retreat Time', () => {
    const rig = () => {
      const r = setup(strip);
      place(r.enemies[0], START, GROUND, r.z);
      dropOn(r, START, 3);
      return r;
    };
    const plain = rig();
    let steps = 0;
    until(plain, () => plain.engine.phase !== 'ACTING' || ++steps > 600);
    const r = rig();
    tick(r, IDLE, steps - 1);
    expect(r.engine.phase).toBe('ACTING');
    // Dropped in just before the hit, so both happen in the same step.
    r.engine.mines.push({
      id: 'm', ownerId: '', pos: { x: START, y: 17.4, z: r.z }, vel: { x: 0, y: 0, z: 0 },
      armed: true, armTimer: 0, triggered: false, fuseTimer: 0, grounded: true,
    });
    tick(r);
    expect(r.engine.mines[0].triggered).toBe(true);
    expect(effectiveHp(r.enemies[0])).toBeLessThan(r.enemies[0].maxHp);
    expect(r.engine.phase).toBe('RETREAT');
    expect(r.engine.retreatTimer).toBeGreaterThan(4);
  });

  it('when time runs out in mid-air the turn waits for the landing, unhurt and with no Retreat Time', () => {
    const r = setup(strip);
    tick(r, FIRE);
    tick(r, IDLE, 15);
    expect(r.ball.pos.y).toBeGreaterThan(GROUND + 1);
    const hp = effectiveHp(r.ball);
    r.engine.turnTimer = FIXED_DT / 2;
    tick(r);
    expect(r.engine.phase).toBe('RESOLVING');
    expect(r.engine.activeTool).toBeNull();
    const seen = new Set<string>();
    until(r, () => {
      seen.add(r.engine.phase);
      return r.engine.phase === 'TURN_END';
    });
    expect(seen.has('RETREAT')).toBe(false);
    expect(r.ball.grounded).toBe(true);
    expect(effectiveHp(r.ball)).toBe(hp);
  });

  it('the sea still drowns you', () => {
    const r = setup(strip);
    for (let x = 30; x <= 50; x++) {
      for (let y = 1; y <= 16; y++) {
        for (let z = 0; z < (strip ? 1 : r.engine.grid.sizeZ); z++) r.engine.grid.set(x, y, z, VoxelMaterial.AIR);
      }
    }
    tick(r, FIRE);
    until(r, () => !r.ball.alive);
    expect(r.engine.phase).not.toBe('ACTING');
  });

  it('tells how high each bounce goes', () => {
    const r = setup(strip);
    const seen: number[] = [];
    tick(r, FIRE);
    for (let i = 0; i < 200; i++) {
      tick(r, SPACE);
      for (const e of r.engine.drainEvents() as SimEvent[]) if (e.type === 'JUMP') seen.push(e.pogo ?? -1);
    }
    expect(seen.slice(0, 3)).toEqual([0, 1, 2]);
  });
});
