import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
  type TeamConfig,
  type UnitState,
} from '../../src/sim/game/Types';
import { applyKnockback, stepUnitMovement } from '../../src/sim/physics/PhysicsStepper';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const JUMP: PlayerInput = { ...IDLE, jump: true };
const FLIP: PlayerInput = { ...IDLE, backflip: true };
const GROUND = 17 + UNIT_COLLISION_RADIUS;
const START = 40.5;

const team = (name: string): TeamConfig => ({
  name,
  color: '#f00',
  isCpu: false,
  cpuDifficulty: 'normal',
  nations: ['poland', 'usa'],
});

/** Flattens `grid` to ground with its top at y=17; `extra` adds blocks on top, by x. */
function flatten(grid: VoxelGrid, extra: (x: number) => number = () => 0): VoxelGrid {
  for (let z = 0; z < (grid.strip ? 1 : grid.sizeZ); z++) {
    for (let x = 0; x < grid.sizeX; x++) {
      const inside = grid.strip || (x >= 12 && x <= 115 && z >= 12 && z <= 115);
      const top = inside ? 17 + extra(x) : 1;
      for (let y = 0; y < grid.sizeY; y++) {
        grid.set(x, y, z, y === 0 ? VoxelMaterial.BEDROCK : y < top ? VoxelMaterial.DIRT : VoxelMaterial.AIR);
      }
    }
  }
  return grid;
}

/** Active ball at rest at x=40.5 facing `yaw`, everyone else far out of the way. */
function setup(strip: boolean, yaw = Math.PI / 2, extra?: (x: number) => number) {
  const config: MatchConfig = {
    seed: 'leap-seed',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    gameMode: strip ? 'side' : 'classic',
    turnSeconds: 45,
    retreatSeconds: 5,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    teams: [team('Red'), team('Blue')],
  };
  // Side View builds its own strip and ignores a grid passed in, so flatten that one.
  const engine = new MatchEngine(config, strip ? undefined : flatten(new VoxelGrid(), extra));
  if (strip) flatten(engine.grid, extra);
  engine.mines.length = 0;
  for (let i = 0; i < 300 && engine.phase !== 'ACTING'; i++) engine.step(IDLE, FIXED_DT);
  const ball = engine.getActiveUnit()!;
  const z = strip ? engine.grid.planeZ : 64.5;
  let n = 0;
  for (const u of engine.units) {
    u.pos = u === ball ? { x: START, y: GROUND, z } : { x: 90.5 + 6 * n++, y: GROUND, z: strip ? z : 20.5 };
    u.vel = { x: 0, y: 0, z: 0 };
    u.fallStartY = u.pos.y;
    u.grounded = true;
    u.settled = true;
  }
  ball.yaw = ball.aimYaw = yaw;
  ball.aimPitch = 0;
  engine.drainEvents();
  const face = { x: Math.sin(yaw), z: strip ? 0 : Math.cos(yaw) };
  const walk: PlayerInput = { ...IDLE, moveX: face.x, moveZ: face.z };
  return { engine, ball, face, walk };
}

type Rig = ReturnType<typeof setup>;
const tick = (r: Rig, input: PlayerInput = IDLE) => r.engine.step(input, FIXED_DT);
const ahead = (r: Rig, from: { x: number; z: number }) =>
  (r.ball.pos.x - from.x) * r.face.x + (r.ball.pos.z - from.z) * r.face.z;
const speedAhead = (r: Rig) => r.ball.vel.x * r.face.x + r.ball.vel.z * r.face.z;

/** Steps with `input` until the ball lands; returns its highest point. */
function land(r: Rig, input: PlayerInput = IDLE): number {
  let peak = r.ball.pos.y;
  for (let i = 0; i < 400; i++) {
    tick(r, input);
    peak = Math.max(peak, r.ball.pos.y);
    if (r.ball.grounded) return peak;
  }
  throw new Error('never landed');
}

describe.each([
  ['strip', true, -Math.PI / 2],
  ['3D', false, 0.6],
])('hop and backflip (%s)', (_name, strip, yaw) => {
  it('standing hop lands 3.6–4.2 blocks ahead, the way the ball faces', () => {
    const r = setup(strip, yaw);
    const from = { ...r.ball.pos };
    tick(r, JUMP);
    land(r);
    expect(ahead(r, from)).toBeGreaterThan(3.6);
    expect(ahead(r, from)).toBeLessThan(4.2);
    const side = (r.ball.pos.x - from.x) * r.face.z - (r.ball.pos.z - from.z) * r.face.x;
    expect(Math.abs(side)).toBeLessThan(0.05);
    expect(r.ball.yaw).toBeCloseTo(yaw);
  });

  it('a jump while walking is the same as before', () => {
    const r = setup(strip, yaw);
    for (let i = 0; i < 20; i++) tick(r, r.walk);
    const plain: UnitState = structuredClone(r.ball);
    const move = { x: r.walk.moveX, z: r.walk.moveZ };
    for (let i = 0; i < 90; i++) {
      tick(r, { ...r.walk, jump: i === 0 });
      stepUnitMovement(r.engine.grid, plain, move, i === 0, r.engine.waterLevel, FIXED_DT);
      expect(r.ball.pos).toEqual(plain.pos);
    }
  });

  it.each([1, 9, 18])('backflip pressed after %i ticks, standing and walking', (after) => {
    for (const walking of [false, true]) {
      const r = setup(strip, yaw);
      const keys = walking ? r.walk : IDLE;
      for (let i = 0; i < 20; i++) tick(r, keys);
      const from = { ...r.ball.pos };
      tick(r, { ...keys, jump: true });
      for (let i = 1; i < after; i++) tick(r, keys);
      tick(r, { ...keys, backflip: true });
      const peak = land(r, keys);
      expect(peak - from.y).toBeGreaterThan(4.6);
      expect(peak - from.y).toBeLessThan(5.1);
      expect(ahead(r, from)).toBeGreaterThan(-3.2);
      expect(ahead(r, from)).toBeLessThan(-2.8);
    }
  });

  it('a key pressed during the flip does nothing before the top and steers after it', () => {
    const r = setup(strip, yaw);
    tick(r, JUMP);
    tick(r, FLIP);
    tick(r);
    const flight = speedAhead(r);
    while (r.ball.vel.y > 1) {
      tick(r, r.walk);
      expect(speedAhead(r)).toBeCloseTo(flight);
    }
    for (let i = 0; i < 20; i++) tick(r, r.walk);
    expect(speedAhead(r)).toBeGreaterThan(flight + 1);
  });

  it('a key held since before the flip does nothing until pressed again', () => {
    const r = setup(strip, yaw);
    tick(r, { ...r.walk, jump: true });
    tick(r, { ...r.walk, backflip: true });
    for (let i = 0; i < 45; i++) tick(r, r.walk);
    expect(r.ball.vel.y).toBeLessThan(0);
    const flight = speedAhead(r);
    expect(flight).toBeLessThan(0);
    tick(r);
    for (let i = 0; i < 10; i++) tick(r, r.walk);
    expect(speedAhead(r)).toBeGreaterThan(flight + 1);
  });

  it('charging a shot does not count as letting go of the key', () => {
    const r = setup(strip, yaw);
    r.engine.selectWeapon('bazooka');
    r.ball.aimPitch = 1.2;
    tick(r, { ...r.walk, jump: true });
    tick(r, { ...r.walk, backflip: true });
    for (let i = 0; i < 20; i++) tick(r, { ...r.walk, fireHeld: true });
    expect(r.engine.isCharging).toBe(true);
    for (let i = 0; i < 30; i++) tick(r, r.walk);
    expect(r.engine.isCharging).toBe(false);
    expect(speedAhead(r)).toBeLessThan(0);
  });

  it.each(['ACTING', 'RETREAT'])('movement keys turn the ball only after the top of the flip (%s)', (phase) => {
    const r = setup(strip, yaw);
    if (phase === 'RETREAT') r.engine['enterRetreat'](5);
    const back: PlayerInput = { ...IDLE, moveX: -r.walk.moveX, moveZ: -r.walk.moveZ };
    const facing = { yaw: r.ball.yaw, aimYaw: r.ball.aimYaw };
    tick(r, JUMP);
    tick(r, FLIP);
    while (r.ball.vel.y > 1) {
      tick(r, back);
      expect({ yaw: r.ball.yaw, aimYaw: r.ball.aimYaw }).toEqual(facing);
    }
    for (let i = 0; i < 10; i++) tick(r, back);
    expect(r.engine.phase).toBe(phase);
    expect(Math.abs(r.ball.yaw - facing.yaw)).toBeGreaterThan(1);
    expect(Math.abs(r.ball.aimYaw - facing.aimYaw)).toBeGreaterThan(1);
  });

  it.each(['ACTING', 'RETREAT'])('a key held since before the flip stops turning the ball (%s)', (phase) => {
    const r = setup(strip, yaw);
    if (phase === 'RETREAT') r.engine['enterRetreat'](5);
    const back: PlayerInput = { ...IDLE, moveX: -r.walk.moveX, moveZ: -r.walk.moveZ };
    tick(r, JUMP);
    tick(r, back);
    tick(r, { ...back, backflip: true });
    const facing = { yaw: r.ball.yaw, aimYaw: r.ball.aimYaw };
    for (let i = 0; i < 45; i++) tick(r, back);
    expect(r.ball.vel.y).toBeLessThan(0);
    expect({ yaw: r.ball.yaw, aimYaw: r.ball.aimYaw }).toEqual(facing);
  });

  it('no second flip, and none while knocked or charging', () => {
    const again = setup(strip, yaw);
    tick(again, JUMP);
    tick(again, FLIP);
    for (let i = 0; i < 10; i++) tick(again);
    const vy = again.ball.vel.y;
    tick(again, FLIP);
    expect(again.ball.vel.y).toBeLessThan(vy);

    const knocked = setup(strip, yaw);
    tick(knocked, JUMP);
    applyKnockback(knocked.ball, { x: 0, y: 0, z: 0 });
    const before = knocked.ball.vel.y;
    tick(knocked, FLIP);
    expect(knocked.ball.vel.y).toBeLessThan(before);

    const charging = setup(strip, yaw);
    charging.engine.selectWeapon('bazooka');
    tick(charging, { ...IDLE, fireHeld: true });
    tick(charging, { ...IDLE, fireHeld: true, jump: true, backflip: true });
    expect(charging.engine.isCharging).toBe(true);
    expect(charging.ball.pos.y).toBeCloseTo(GROUND, 1);
  });

  it('a backflip press with no hop to turn does what Space does', () => {
    const space = setup(strip, yaw);
    const press = setup(strip, yaw);
    tick(space, JUMP);
    tick(press, FLIP);
    land(space);
    land(press);
    expect(press.ball.pos).toEqual(space.ball.pos);
  });

  it('jump and backflip in one step make a backflip', () => {
    const r = setup(strip, yaw);
    tick(r, { ...JUMP, backflip: true });
    expect(land(r) - GROUND).toBeGreaterThan(4.5);
  });

  it('neither move hurts on level ground', () => {
    for (const second of [IDLE, FLIP]) {
      const r = setup(strip, yaw);
      const hp = r.ball.hp;
      tick(r, JUMP);
      tick(r, second);
      land(r);
      expect(r.ball.hp).toBe(hp);
    }
  });

  it('both work in the retreat window', () => {
    const hop = setup(strip, yaw);
    hop.engine['enterRetreat'](5);
    const from = { ...hop.ball.pos };
    tick(hop, JUMP);
    land(hop);
    expect(ahead(hop, from)).toBeGreaterThan(3.6);

    const flip = setup(strip, yaw);
    tick(flip, JUMP);
    flip.engine['enterRetreat'](5);
    tick(flip, FLIP);
    expect(land(flip) - GROUND).toBeGreaterThan(4.6);
    expect(ahead(flip, from)).toBeLessThan(-2.8);
  });

  it('a flip sends JUMP with flipUnitId; a hop sends JUMP without it', () => {
    const r = setup(strip, yaw);
    const jumps = () => r.engine.drainEvents().filter((e) => e.type === 'JUMP');
    tick(r, JUMP);
    expect(jumps()).toEqual([{ type: 'JUMP', pos: expect.anything() }]);
    tick(r, FLIP);
    expect(jumps()).toEqual([{ type: 'JUMP', pos: expect.anything(), flipUnitId: r.ball.id }]);
  });
});

it('aiming still works during a flip', () => {
  const r = setup(false, 0.6);
  tick(r, JUMP);
  tick(r, FLIP);
  const { aimYaw, aimPitch } = r.ball;
  tick(r, { ...r.walk, aimDeltaYaw: 0.1, aimDeltaPitch: 0.1 });
  expect(r.ball.aimYaw).toBeCloseTo(aimYaw + 0.1);
  expect(r.ball.aimPitch).toBeCloseTo(aimPitch + 0.1);
});

describe.each([
  ['strip', true],
  ['3D', false],
])('hop and backflip over terrain (%s)', (_name, strip) => {
  it('a standing hop climbs a 2-block step', () => {
    const r = setup(strip, Math.PI / 2, (x) => (x >= 42 ? 2 : 0));
    tick(r, JUMP);
    land(r);
    expect(r.ball.pos.y).toBeCloseTo(GROUND + 2, 1);
    expect(r.ball.pos.x).toBeGreaterThan(42);
  });

  it('a movement key during the hop takes over for good', () => {
    const r = setup(strip);
    tick(r, JUMP);
    for (let i = 0; i < 5; i++) tick(r);
    for (let i = 0; i < 5; i++) tick(r, { ...IDLE, moveX: -1 });
    const steered = r.ball.vel.x;
    expect(steered).toBeLessThan(3);
    for (let i = 0; i < 10; i++) tick(r);
    expect(r.ball.vel.x).toBeCloseTo(steered);
  });

  it('a backflip reaches a 4-block ledge 3 blocks behind', () => {
    const r = setup(strip, Math.PI / 2, (x) => (x <= 38 ? 4 : 0));
    tick(r, JUMP);
    tick(r, FLIP);
    land(r);
    expect(r.ball.pos.y).toBeCloseTo(GROUND + 4, 1);
    expect(r.ball.pos.x).toBeLessThan(39);
  });
});

describe.each([
  ['strip', true, -Math.PI / 2],
  ['3D', false, 0.6],
])('long jump (%s)', (_name, strip, yaw) => {
  const long = (input: PlayerInput): PlayerInput => ({ ...input, jump: true, longJump: true });

  /** Long jumps while walking and rides it out until the skid is over. */
  function longJump(r: Rig, during: PlayerInput = IDLE) {
    tick(r, r.walk); // the take-off is from a walk
    const from = { ...r.ball.pos };
    tick(r, long(r.walk));
    const peak = land(r, during);
    const landed = ahead(r, from);
    for (let i = 0; i < 40; i++) tick(r, during);
    return { from, peak: peak - from.y, landed, rest: ahead(r, from) };
  }

  it('goes about 13 blocks, about 2 high, and does no damage', () => {
    const r = setup(strip, yaw);
    const hp = r.ball.hp;
    const { peak, landed, rest } = longJump(r, r.walk);
    expect(landed).toBeGreaterThan(11);
    expect(landed).toBeLessThan(13.5);
    expect(rest - landed).toBeGreaterThan(0.5); // the skid
    expect(peak).toBeGreaterThan(1.7);
    expect(peak).toBeLessThan(2.6);
    expect(r.ball.hp).toBe(hp);
  });

  it('cannot be steered or stopped on the way', () => {
    const free = longJump(setup(strip, yaw));
    const r = setup(strip, yaw);
    const back: PlayerInput = { ...IDLE, moveX: -r.walk.moveX, moveZ: -r.walk.moveZ };
    expect(longJump(r, back).landed).toBeCloseTo(free.landed, 5);
  });

  it('skids for half a second: no walking or jumping, then both again', () => {
    const r = setup(strip, yaw);
    tick(r, r.walk);
    tick(r, long(r.walk));
    land(r);
    for (let i = 0; i < 15; i++) tick(r, i === 5 ? { ...r.walk, jump: true } : r.walk);
    expect(r.ball.grounded).toBe(true);
    expect(speedAhead(r)).toBeLessThan(5.5);
    for (let i = 0; i < 30; i++) tick(r, r.walk);
    expect(speedAhead(r)).toBeGreaterThan(8);
    tick(r, { ...r.walk, jump: true });
    expect(r.ball.grounded).toBe(false);
  });

  it('from standing still is a backflip', () => {
    const r = setup(strip, yaw);
    r.engine.drainEvents();
    tick(r, long(IDLE));
    const flips = r.engine.drainEvents().filter((e) => e.type === 'JUMP' && e.flipUnitId === r.ball.id);
    const peak = land(r);
    expect(flips).toHaveLength(1);
    expect(peak - GROUND).toBeGreaterThan(4.5);
    expect(ahead(r, { x: START, z: strip ? r.engine.grid.planeZ : 64.5 })).toBeLessThan(-2.5);
  });

  it('pressed just before landing still happens', () => {
    const r = setup(strip, yaw);
    tick(r, { ...r.walk, jump: true });
    while (!(r.ball.vel.y < 0 && r.ball.pos.y < GROUND + 0.6)) tick(r, r.walk);
    tick(r, long(r.walk));
    while (!r.ball.grounded) tick(r, r.walk);
    const from = { ...r.ball.pos };
    tick(r, r.walk);
    land(r, r.walk);
    expect(ahead(r, from)).toBeGreaterThan(11);
  });

  it('a shot fired mid-flight leaves no skid for later', () => {
    const r = setup(strip, yaw);
    tick(r, r.walk);
    tick(r, long(r.walk));
    r.engine.selectWeapon('bazooka');
    r.ball.aimPitch = 1.45; // high enough that the rocket is still flying when the ball has landed
    for (let i = 0; i < 8; i++) tick(r, { ...IDLE, fireHeld: true });
    for (let i = 0; i < 900 && r.engine.phase !== 'RETREAT'; i++) tick(r);
    expect(r.engine.phase).toBe('RETREAT');
    const at = { ...r.ball.pos };
    expect(r.ball.grounded).toBe(true);
    for (let i = 0; i < 40; i++) tick(r);
    expect(ahead(r, at)).toBeCloseTo(0, 2);
  });

  it('a backflip pressed in flight does not stretch it', () => {
    const free = longJump(setup(strip, yaw));
    const flipped = longJump(setup(strip, yaw), FLIP);
    expect(flipped.landed).toBeCloseTo(free.landed, 5);
    expect(flipped.peak).toBeCloseTo(free.peak, 5);
  });

  it('pressed just before landing is still long when the button stays down a tick (online)', () => {
    const r = setup(strip, yaw);
    tick(r, { ...r.walk, jump: true });
    while (!(r.ball.vel.y < 0 && r.ball.pos.y < GROUND + 1)) tick(r, r.walk);
    tick(r, long(r.walk));
    tick(r, { ...r.walk, jump: true });
    while (!r.ball.grounded) tick(r, r.walk);
    const from = { ...r.ball.pos };
    tick(r, r.walk);
    land(r, r.walk);
    expect(ahead(r, from)).toBeGreaterThan(11);
  });

  it('a step down during the skid does not end it early', () => {
    const r = setup(strip, yaw);
    tick(r, r.walk);
    tick(r, long(r.walk));
    land(r);
    tick(r, r.walk);
    r.ball.pos.y += 1;
    r.ball.grounded = false;
    for (let i = 0; i < 20; i++) tick(r, r.walk);
    expect(r.ball.grounded).toBe(true);
    expect(speedAhead(r)).toBeLessThan(5.5);
  });
});
