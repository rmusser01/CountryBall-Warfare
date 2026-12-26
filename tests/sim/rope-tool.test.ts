import { describe, expect, it } from 'vitest';
import { CRATE_WEAPON_POOL, MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
  type TeamConfig,
  type Vec3,
} from '../../src/sim/game/Types';
import { ROPE_LATCHES, ROPE_REST_SECONDS } from '../../src/sim/game/Weapons';
import { GRAVITY } from '../../src/sim/physics/PhysicsStepper';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const FIRE: PlayerInput = { ...IDLE, fireHeld: true };
const SPACE: PlayerInput = { ...IDLE, jump: true };
const GROUND = 17 + UNIT_COLLISION_RADIUS;
const START = 40.5;
const CEILING = 32;
const UP = 1.3;

const team = (name: string): TeamConfig => ({
  name,
  color: '#f00',
  isCpu: false,
  cpuDifficulty: 'normal',
  nations: ['poland', 'usa'],
});

const config = (gameMode: 'classic' | 'side' | 'forts'): MatchConfig => ({
  seed: 'rope-seed',
  preset: 'shattered_archipelago',
  biome: 'temperate',
  gameMode,
  turnSeconds: 45,
  retreatSeconds: 5,
  suddenDeathRound: 0,
  suddenDeathOneHp: false,
  crateIntervalTurns: 0,
  teams: [team('Red'), team('Blue')],
});

function fill(grid: VoxelGrid, x0: number, x1: number, y0: number, y1: number, material = VoxelMaterial.DIRT) {
  for (let z = 0; z < (grid.strip ? 1 : grid.sizeZ); z++) {
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) grid.set(x, y, z, material);
    }
  }
}

function flatten(grid: VoxelGrid): VoxelGrid {
  fill(grid, 0, grid.sizeX - 1, 0, grid.sizeY - 1, VoxelMaterial.AIR);
  fill(grid, grid.strip ? 0 : 12, grid.strip ? grid.sizeX - 1 : 115, 0, 16);
  return grid;
}

/** Active ball at rest at x=40.5 facing +x with the rope selected, a ceiling above (unless `open`). */
function setup(strip: boolean, open = false) {
  // Side View builds its own strip and ignores a grid passed in, so flatten that one.
  const engine = new MatchEngine(config(strip ? 'side' : 'classic'), strip ? undefined : flatten(new VoxelGrid()));
  if (strip) flatten(engine.grid);
  if (!open) fill(engine.grid, 20, 70, CEILING, CEILING);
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
  ball.yaw = ball.aimYaw = Math.PI / 2;
  ball.aimPitch = UP;
  engine.selectWeapon('rope');
  engine.drainEvents();
  return { engine, ball, z };
}

type Rig = ReturnType<typeof setup>;
const tick = (r: Rig, input: PlayerInput = IDLE, n = 1) => {
  for (let i = 0; i < n; i++) r.engine.step(input, FIXED_DT);
};
const roping = (r: Rig) => r.engine.activeTool?.kind === 'rope';
const tool = (r: Rig) => {
  const t = r.engine.activeTool;
  if (t?.kind !== 'rope') throw new Error('no rope out');
  return t;
};
const fired = (events: SimEvent[]) => events.filter((e) => e.type === 'WEAPON_FIRED').length;

/** Fires from the ground at the ceiling and waits until the pull has lifted the ball. */
function hang(r: Rig) {
  tick(r, FIRE);
  tick(r, IDLE, 30);
  expect(roping(r)).toBe(true);
  expect(r.ball.grounded).toBe(false);
  r.engine.drainEvents();
}

/** Puts the ball somewhere with a velocity, as if it had flown there. */
function place(r: Rig, pos: Partial<Vec3>, vel: Partial<Vec3> = {}) {
  Object.assign(r.ball.pos, pos);
  r.ball.vel = { x: 0, y: 0, z: 0, ...vel };
  r.ball.grounded = false;
  r.ball.settled = false;
  r.ball.fallStartY = r.ball.pos.y;
  const t = r.engine.activeTool;
  if (t?.kind === 'rope') {
    t.pivots = [{ x: r.ball.pos.x, y: CEILING - 0.05, z: r.ball.pos.z }];
    t.length = t.pivots[0].y - r.ball.pos.y;
    t.pull = 0;
  }
}

function land(r: Rig, input: PlayerInput = IDLE) {
  for (let i = 0; i < 400; i++) {
    tick(r, input);
    if (r.ball.grounded) return;
  }
  throw new Error('never landed');
}

const mine = (pos: Vec3, fuseTimer: number, triggered: boolean) => ({
  id: 'trap',
  ownerId: 'enemy',
  pos: { ...pos },
  vel: { x: 0, y: 0, z: 0 },
  armed: true,
  armTimer: 0,
  triggered,
  fuseTimer,
  grounded: false,
});

describe('getting the rope', () => {
  it('every team has unlimited rope in Classic, Forts and Side View; crates never hold it', () => {
    for (const mode of ['classic', 'forts', 'side'] as const) {
      const engine = new MatchEngine(config(mode));
      for (const t of engine.teams) expect(t.ammo.rope).toBe(Infinity);
    }
    expect(CRATE_WEAPON_POOL).not.toContain('rope');
  });
});

describe.each([
  ['strip', true],
  ['3D', false],
])('the rope (%s)', (_name, strip) => {
  it('F sticks it and uses a latch; a miss uses none; the sixth latch is refused', () => {
    const r = setup(strip);
    r.ball.aimPitch = 0;
    tick(r, FIRE);
    expect(r.engine.activeTool).toBeNull();
    expect(r.engine.ropeLatchesLeft).toBe(ROPE_LATCHES);
    expect(fired(r.engine.drainEvents())).toBe(1);

    r.ball.aimPitch = UP;
    for (let i = 1; i <= ROPE_LATCHES; i++) {
      tick(r);
      tick(r, FIRE);
      expect(roping(r)).toBe(true);
      expect(r.engine.ropeLatchesLeft).toBe(ROPE_LATCHES - i);
      // Nothing but the shot says where the rope went: fog hides that one event.
      expect(r.engine.drainEvents().map((e) => e.type)).toEqual(['WEAPON_FIRED']);
      expect(r.engine.releaseRope()).toBe(true);
      land(r);
      r.engine.drainEvents();
    }
    tick(r);
    tick(r, FIRE);
    expect(r.engine.activeTool).toBeNull();
    expect(r.engine.drainEvents()).toEqual([]);
    expect(r.engine.selectedWeapon).toBe('rope');
  });

  it('latches are back to 5 next turn', () => {
    const r = setup(strip);
    hang(r);
    r.engine.skipTurn();
    for (let i = 0; i < 600 && !(r.engine.phase === 'ACTING' && r.engine.getActiveUnit() !== r.ball); i++) tick(r);
    expect(r.engine.phase).toBe('ACTING');
    expect(r.engine.ropeLatchesLeft).toBe(ROPE_LATCHES);
  });

  it('it passes through balls, crates and mines', () => {
    const r = setup(strip);
    r.ball.aimPitch = Math.PI / 4;
    const at = (d: number): Vec3 => ({ x: START + d, y: GROUND + d, z: r.z });
    const other = r.engine.units.find((u) => u !== r.ball)!;
    other.pos = at(4);
    r.engine.crates.push({
      id: 'box',
      pos: at(7),
      vel: { x: 0, y: 0, z: 0 },
      type: 'health',
      grounded: false,
      parachuting: false,
    } as unknown as MatchEngine['crates'][number]);
    r.engine.mines.push({ ...mine(at(10), 1.5, false), armed: false, armTimer: 9 });
    tick(r, FIRE);
    expect(tool(r).pivots[0].y).toBeCloseTo(CEILING - 0.05);
  });

  it.each([
    ['Space', SPACE],
    ['a second Space press', { ...IDLE, backflip: true }],
    ['F', FIRE],
  ])('%s lets go with all speed kept, and the same press does nothing else', (_key, press) => {
    const r = setup(strip);
    hang(r);
    place(r, { y: 23 }, { x: 8, y: 2 });
    tick(r, press);
    expect(r.engine.activeTool).toBeNull();
    expect(r.ball.vel.x).toBeCloseTo(8);
    expect(r.ball.vel.y).toBeCloseTo(2 - GRAVITY * FIXED_DT);
    tick(r, press, 10);
    expect(r.ball.vel.x).toBeCloseTo(8);
    expect(r.ball.vel.y).toBeCloseTo(2 - 11 * GRAVITY * FIXED_DT);
    expect(r.engine.activeTool).toBeNull();
    expect(r.engine.ropeLatchesLeft).toBe(ROPE_LATCHES - 1);
    expect(r.engine.drainEvents().filter((e) => e.type === 'WEAPON_FIRED' || e.type === 'JUMP')).toEqual([]);
    // Held on until it lands: still no hop.
    land(r, press);
    tick(r, press, 3);
    expect(r.ball.grounded).toBe(true);
  });

  it('a key held since before the shot does not let go', () => {
    const r = setup(strip);
    tick(r, SPACE);
    tick(r, { ...SPACE, fireHeld: true });
    tick(r, { ...SPACE, fireHeld: true }, 10);
    expect(roping(r)).toBe(true);
  });

  it('letting go at 20 b/s while the ball touches flat ground keeps 20 b/s', () => {
    const r = setup(strip);
    hang(r);
    place(r, { y: GROUND }, { x: 20 });
    r.ball.grounded = true;
    tick(r, SPACE);
    expect(r.ball.vel.x).toBeCloseTo(20);
  });

  it('time running out while skimming the ground waits for the landing', () => {
    const r = setup(strip);
    hang(r);
    place(r, { y: GROUND }, { x: 20 });
    r.ball.grounded = true;
    r.engine.turnTimer = FIXED_DT / 2;
    tick(r);
    expect(r.engine.activeTool).toBeNull();
    expect(r.engine.phase).toBe('RESOLVING');
    expect(r.ball.vel.x).toBeCloseTo(20, 0);
  });

  it('F again in mid-air latches again; a new latch resets the fall', () => {
    const r = setup(strip);
    hang(r);
    place(r, { y: 28 });
    r.engine.releaseRope();
    for (let i = 0; i < 100 && r.ball.pos.y > 21; i++) tick(r);
    tick(r, FIRE);
    expect(roping(r)).toBe(true);
    expect(r.engine.ropeLatchesLeft).toBe(ROPE_LATCHES - 2);
    tick(r);
    r.engine.releaseRope();
    land(r);
    expect(r.ball.pendingDamage ?? 0).toBe(0);
  });

  it('fall damage counts from the release point or the top of the arc after it', () => {
    const fall = (y: number, vy: number) => {
      const r = setup(strip);
      hang(r);
      place(r, { y }, { y: vy });
      r.engine.releaseRope();
      fill(r.engine.grid, 20, 70, CEILING, CEILING, VoxelMaterial.AIR); // room for the arc
      land(r);
      return r.ball.pendingDamage ?? 0;
    };
    expect(fall(GROUND + 12, 0)).toBe(0);
    expect(fall(GROUND + 12, 16)).toBeGreaterThan(0); // 4 more blocks up first
    expect(fall(GROUND + 18, 0)).toBeGreaterThan(0);
  });

  it('no weapon change or shot while hanging; both work in mid-air after letting go', () => {
    const r = setup(strip);
    hang(r);
    place(r, { y: 28 });
    r.engine.selectWeapon('shotgun');
    r.engine.cycleWeapon(1);
    expect(r.engine.selectedWeapon).toBe('rope');
    r.engine.releaseRope();
    tick(r);
    r.engine.selectWeapon('shotgun');
    tick(r, FIRE);
    expect(r.ball.grounded).toBe(false);
    expect(r.engine.shotgunShotsLeft).toBe(1);
  });

  it('lets go after resting 0.3 s, but only after it has swung', () => {
    const r = setup(strip);
    fill(r.engine.grid, 50, 50, 17, 25);
    r.ball.aimPitch = 0;
    tick(r, FIRE);
    tick(r, IDLE, 60);
    expect(roping(r)).toBe(true);
    r.ball.pos.y += 1;
    r.ball.grounded = false;
    let resting = 0;
    for (let i = 0; i < 200 && roping(r); i++) {
      tick(r);
      const speed = Math.hypot(r.ball.vel.x, r.ball.vel.y, r.ball.vel.z);
      if (r.ball.grounded && speed < 0.5) resting += FIXED_DT;
    }
    expect(r.engine.activeTool).toBeNull();
    expect(resting).toBeGreaterThan(ROPE_REST_SECONDS - 2 * FIXED_DT);
    expect(resting).toBeLessThan(ROPE_REST_SECONDS + 4 * FIXED_DT);
    expect(r.engine.phase).toBe('ACTING');
  });

  it('walking with it attached does not count as resting, even against the end of the rope', () => {
    const r = setup(strip);
    fill(r.engine.grid, 50, 50, 17, 25);
    r.ball.aimPitch = 0;
    tick(r, FIRE);
    tool(r).swung = true;
    tick(r, { ...IDLE, moveX: -1 }, 90);
    expect(roping(r)).toBe(true);
    expect(r.ball.pos.x).toBeGreaterThan(START - 1); // the rope holds it
  });

  describe('climbing', () => {
    const TOP = 31;
    const CLIMB: PlayerInput = { ...IDLE, reel: 1 };
    const AWAY: PlayerInput = { ...CLIMB, moveX: -1 };

    /** Fires at (46, `y`) on whatever stands there and holds "up" until the rope is off and the ball down again. */
    function climb(r: Rig, y: number, after = CLIMB) {
      r.ball.aimPitch = Math.atan2(y - r.ball.pos.y, 46 - START);
      tick(r, FIRE);
      tick(r);
      expect(roping(r)).toBe(true);
      for (let i = 0; i < 180 && roping(r); i++) tick(r, CLIMB);
      if (!roping(r)) land(r, after);
    }

    it.each([
      ['a cliff', 60, 17],
      ['a wall one block wide', 46, 17],
      ['a shelf two blocks thick, from below its edge', 60, TOP - 2],
    ])('holding "up" takes the ball onto %s', (_name, x1, y0) => {
      const r = setup(strip, true);
      fill(r.engine.grid, 46, x1, y0, TOP - 1);
      climb(r, TOP - 1.5);
      expect(r.ball.pos.y).toBeCloseTo(TOP + UNIT_COLLISION_RADIUS, 1);
      expect(r.ball.pos.x).toBeGreaterThan(46);
      expect(r.ball.pos.x).toBeLessThan(47.5);
    });

    it('keys still down from the climb do not spoil the hop onto the edge, nor does a double Space', () => {
      for (const after of [AWAY, { ...CLIMB, jump: true, backflip: true }]) {
        const r = setup(strip, true);
        fill(r.engine.grid, 46, 60, 17, TOP - 1);
        r.ball.aimPitch = Math.atan2(TOP - 1.5 - r.ball.pos.y, 46 - START);
        tick(r, FIRE);
        for (let i = 0; i < 180 && !(i > 1 && !roping(r)); i++) tick(r, CLIMB);
        tick(r, CLIMB);
        tick(r, after, 12); // the hop
        for (let i = 0; i < 60 && !r.ball.grounded; i++) tick(r);
        expect(r.ball.pos.y).toBeCloseTo(TOP + UNIT_COLLISION_RADIUS, 1);
      }
    });

    it('stays on the ledge while a swing key is still down, and rolls once it is pressed again', () => {
      const r = setup(strip, true);
      fill(r.engine.grid, 46, 60, 17, TOP - 1);
      climb(r, TOP - 1.5, AWAY);
      const x = r.ball.pos.x;
      const yaw = r.ball.aimYaw;
      tick(r, AWAY, 60);
      expect(r.ball.pos.x).toBeCloseTo(x, 1);
      expect(r.ball.pos.y).toBeCloseTo(TOP + UNIT_COLLISION_RADIUS, 1);
      expect(r.ball.aimYaw).toBeCloseTo(yaw, 5);
      tick(r);
      tick(r, AWAY, 60);
      expect(r.ball.pos.y).toBeLessThan(TOP);
    });

    it('gets onto a ledge one block deep with rock behind it', () => {
      const r = setup(strip, true);
      fill(r.engine.grid, 46, 46, 17, TOP - 1);
      fill(r.engine.grid, 47, 60, 17, TOP + 10);
      climb(r, TOP - 1.5);
      expect(r.ball.pos.y).toBeCloseTo(TOP + UNIT_COLLISION_RADIUS, 1);
    });

    it.each([0, 1, 2])('stands still where the hop lands, with a step %i high behind the ledge', (step) => {
      const r = setup(strip, true);
      fill(r.engine.grid, 46, 46, 17, TOP - 1);
      fill(r.engine.grid, 47, 60, 17, TOP - 1 + step);
      climb(r, TOP - 1.5);
      const { x } = r.ball.pos;
      tick(r, IDLE, 45);
      expect(Math.abs(r.ball.pos.x - x)).toBeLessThan(0.1);
    });

    it('hops up a step it stands against, though the hold is out of arm\'s length', () => {
      const r = setup(strip, true);
      fill(r.engine.grid, 42, 43, 17, 17);
      fill(r.engine.grid, 44, 60, 17, 18);
      r.ball.aimPitch = Math.atan2(18.6 - r.ball.pos.y, 44 - START);
      tick(r, FIRE);
      for (let i = 0; i < 180 && !(i > 1 && !roping(r)); i++) tick(r, CLIMB);
      land(r);
      expect(r.ball.pos.y).toBeCloseTo(19 + UNIT_COLLISION_RADIUS, 1);
    });

    it('holding "up" with nowhere to go does not drop the rope', () => {
      const r = setup(strip, true);
      fill(r.engine.grid, 30, 60, 19, 30);
      r.ball.aimPitch = 0.3;
      tick(r, FIRE);
      tick(r);
      tool(r).swung = true;
      tick(r, CLIMB, 120);
      expect(roping(r)).toBe(true);
    });

    it('with the edge far above the hold it stays hanging there', () => {
      const r = setup(strip, true);
      fill(r.engine.grid, 46, 60, 17, TOP + 10);
      climb(r, TOP - 1.5);
      expect(roping(r)).toBe(true);
      expect(r.ball.pos.y).toBeGreaterThan(TOP - 4);
      expect(r.ball.pos.y).toBeLessThan(TOP);
    });
  });

  it('low gravity applies to the swing', () => {
    const r = setup(strip);
    hang(r);
    r.engine.lowGravityActive = true;
    place(r, { y: 23 });
    tool(r).length += 5;
    tick(r);
    expect(r.ball.vel.y).toBeGreaterThan(-0.75 * GRAVITY * FIXED_DT);
  });

  it('hurt: lets go and the turn moves on', () => {
    const r = setup(strip);
    hang(r);
    place(r, { y: 23 });
    r.engine.mines.push(mine({ ...r.ball.pos, x: r.ball.pos.x + 1.5 }, FIXED_DT / 2, true));
    tick(r);
    expect(r.ball.pendingDamage).toBeGreaterThan(0);
    expect(r.engine.activeTool).toBeNull();
    expect(r.engine.phase).toBe('RESOLVING');
  });

  it('a mine set off: lets go into the retreat, where steering does what it should to the aim', () => {
    const r = setup(strip);
    hang(r);
    place(r, { y: 23 });
    r.engine.mines.push(mine({ ...r.ball.pos, x: r.ball.pos.x + 1.5 }, 1.5, false));
    tick(r);
    expect(r.engine.activeTool).toBeNull();
    expect(r.engine.phase).toBe('RETREAT');
    const yaw = r.ball.aimYaw;
    const back = { ...IDLE, moveX: -1 };
    tick(r, back, 5);
    expect(r.ball.grounded).toBe(false);
    if (strip) expect(r.ball.aimYaw).toBeCloseTo(-yaw);
    else expect(r.ball.aimYaw).toBe(yaw);
  });

  it.each(['time running out', 'skipping'])('%s while hanging: the ball lands, then the turn passes', (how) => {
    const r = setup(strip);
    hang(r);
    place(r, { y: 23 });
    if (how === 'skipping') r.engine.skipTurn();
    else {
      r.engine.turnTimer = FIXED_DT / 2;
      tick(r);
    }
    expect(r.engine.activeTool).toBeNull();
    expect(r.engine.phase).toBe('RESOLVING');
    for (let i = 0; i < 600 && r.engine.phase === 'RESOLVING'; i++) tick(r);
    expect(r.engine.phase).toBe('TURN_END');
    expect(r.ball.grounded).toBe(true);
  });

  it('using it does not end the turn and is not counted in shotsFired', () => {
    const r = setup(strip);
    hang(r);
    expect(r.engine.phase).toBe('ACTING');
    expect(r.engine.getActiveUnit()).toBe(r.ball);
    expect(r.engine.turnTimer).toBeLessThan(45);
    expect(r.engine.stats.shotsFired).toBe(0);
  });

  it('it cannot be fired in the retreat window', () => {
    const r = setup(strip);
    r.engine['enterRetreat'](5);
    tick(r, FIRE);
    expect(r.engine.activeTool).toBeNull();
    expect(r.engine.drainEvents()).toEqual([]);
  });

  it.each(['hanging', 'standing'])('drowns once, %s', (how) => {
    const r = setup(strip);
    if (how === 'hanging') hang(r);
    else {
      fill(r.engine.grid, 50, 50, 17, 25);
      r.ball.aimPitch = 0;
      tick(r, FIRE);
    }
    r.engine.drainEvents();
    r.engine.waterLevel = r.ball.pos.y + 1;
    tick(r);
    const drowned = r.engine.drainEvents().filter((e) => e.type === 'UNIT_DROWNED' && e.unitId === r.ball.id);
    expect(drowned).toHaveLength(1);
    expect(r.ball.alive).toBe(false);
    expect(r.engine.activeTool).toBeNull();
    expect(r.engine.phase).toBe('RESOLVING');
  });

  it('releaseRope does nothing with no rope out', () => {
    expect(setup(strip).engine.releaseRope()).toBe(false);
  });
});

describe('facing and aim', () => {
  it('in 3D neither swinging nor steering after letting go turns the aim, until it lands', () => {
    const r = setup(false);
    hang(r);
    place(r, { y: 26 });
    const yaw = r.ball.aimYaw;
    const side = { ...IDLE, moveZ: 1 };
    tick(r, side, 10);
    expect(r.ball.aimYaw).toBe(yaw);
    expect(r.ball.yaw).toBe(yaw);
    tick(r, { ...side, aimDeltaYaw: 0.2 });
    expect(r.ball.aimYaw).toBeCloseTo(yaw + 0.2);
    r.engine.releaseRope();
    for (let i = 0; i < 400 && !r.ball.grounded; i++) {
      tick(r, side);
      expect(r.ball.aimYaw).toBeCloseTo(yaw + 0.2);
    }
    expect(r.ball.grounded).toBe(true);
    tick(r, side, 10);
    expect(r.ball.aimYaw).toBeLessThan(yaw - 0.5);
  });

  it('in 3D the keys turn the aim again on landing, even with a jetpack still on', () => {
    const r = setup(false);
    hang(r);
    place(r, { y: 23 });
    r.engine.releaseRope();
    tick(r);
    r.engine.selectWeapon('jetpack');
    tick(r, FIRE);
    expect(r.engine.activeTool?.kind).toBe('jetpack');
    land(r);
    const yaw = r.ball.aimYaw;
    tick(r, { ...IDLE, moveZ: 1 }, 10);
    expect(r.engine.activeTool?.kind).toBe('jetpack');
    expect(r.ball.aimYaw).toBeLessThan(yaw - 0.5);
    expect(r.ball.yaw).toBeLessThan(yaw - 0.5);
  });

  it('on a strip A/D turns the ball while hanging', () => {
    const r = setup(true);
    hang(r);
    place(r, { y: 26 });
    tick(r, { ...IDLE, moveX: -1 });
    expect(r.ball.aimYaw).toBeCloseTo(-Math.PI / 2);
  });
});
