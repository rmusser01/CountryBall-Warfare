import { describe, expect, it } from 'vitest';
import { computeBridgeVoxels, validateBridgePlacement } from '../../src/sim/game/BridgeBuilder';
import { eliminateTeamUnitsFromKeepCollapse } from '../../src/sim/game/engine/Blasts';
import { drownUnit } from '../../src/sim/game/engine/Movement';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { raycastUnits, raycastVoxels } from '../../src/sim/physics/VoxelRaycast';
import {
  AIM_PITCH_MIN,
  aimPitchMinFor,
  FIXED_DT,
  SIDE_AIM_PITCH_MIN,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type GameMode,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
  type TeamConfig,
  type UnitState,
  type Vec3,
  type WeaponId,
} from '../../src/sim/game/Types';

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const FIRE: PlayerInput = { ...IDLE, fireHeld: true };
const LEFT = -Math.PI / 2;
const RIGHT = Math.PI / 2;
const TORCH_UP = (60 * Math.PI) / 180;
const TORCH_DOWN = (-32 * Math.PI) / 180;

const team = (name: string): TeamConfig => ({
  name,
  color: '#f00',
  isCpu: false,
  cpuDifficulty: 'normal',
  nations: ['usa', 'usa'],
});

const engineFor = (gameMode: GameMode, over: Partial<MatchConfig> = {}) =>
  new MatchEngine({
    seed: 'facing-1',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    gameMode,
    mapSize: 'small',
    stripStyle: 'spires',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    teams: [team('A'), team('B')],
    ...over,
  });

/** Today's 3D heading blend, copied from MatchEngine so a change there shows up here. */
function wrapAngle(a: number): number {
  const twoPi = Math.PI * 2;
  const r = ((((a + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
  return r === -Math.PI ? Math.PI : r;
}

function acting(e: MatchEngine): UnitState {
  for (let i = 0; i < 600 && e.phase !== 'ACTING'; i++) e.step(IDLE);
  expect(e.phase).toBe('ACTING');
  return e.getActiveUnit()!;
}

function arm(e: MatchEngine, weapon: WeaponId): UnitState {
  const active = acting(e);
  e.teams[e.activeTeamIndex].ammo[weapon] = 5;
  e.selectWeapon(weapon);
  expect(e.selectedWeapon).toBe(weapon);
  return active;
}

function face(u: UnitState, yaw: number): void {
  u.yaw = yaw;
  u.aimYaw = yaw;
}

const eventsOf = <T extends SimEvent['type']>(e: MatchEngine, type: T) =>
  e.drainEvents().filter((ev): ev is Extract<SimEvent, { type: T }> => ev.type === type);

describe('Side View facing', () => {
  it('snaps to ±x on walk input and ignores yaw deltas', () => {
    const e = engineFor('side');
    const a = acting(e);
    face(a, RIGHT);
    e.step({ ...IDLE, moveX: -1 });
    expect(a.yaw).toBe(LEFT);
    expect(a.aimYaw).toBe(LEFT);
    e.step({ ...IDLE, aimDeltaYaw: 0.4 });
    expect(a.yaw).toBe(LEFT);
    expect(a.aimYaw).toBe(LEFT);
  });

  it('3D facing still blends toward the walk direction (owner condition)', () => {
    const e = engineFor('classic');
    const a = acting(e);
    const y0 = RIGHT;
    face(a, y0);
    e.step({ ...IDLE, moveX: -1 }, FIXED_DT);
    const expected = wrapAngle(y0 + wrapAngle(Math.atan2(-1, 0) - y0) * Math.min(1, 12 * FIXED_DT));
    expect(a.yaw).toBe(expected);
    expect(a.aimYaw).toBe(expected);
    expect(Math.abs(Math.sin(a.yaw))).toBeLessThan(0.95);
  });

  it('the server ignores off-plane input: z movement and client yaw', () => {
    const e = engineFor('side');
    const a = acting(e);
    face(a, LEFT);
    e.setActiveAim(0.3, 0.2);
    expect(a.yaw).toBe(LEFT);
    expect(a.aimYaw).toBe(LEFT);
    expect(a.aimPitch).toBe(0.2);
    for (let i = 0; i < 30; i++) {
      e.step({ ...IDLE, moveZ: 1 });
      expect(Math.abs(a.pos.z - e.grid.planeZ)).toBeLessThan(1e-9);
      expect(a.yaw).toBe(LEFT);
      expect(a.aimYaw).toBe(LEFT);
    }
  });

  it('a side bazooka shot keeps the full horizontal speed of the same 3D shot', () => {
    const launch = (mode: GameMode): Vec3 => {
      const e = engineFor(mode);
      arm(e, 'bazooka');
      e.setActiveAim(0.3, 0.4);
      for (let i = 0; i < 20; i++) e.step(FIRE);
      e.step(IDLE); // releases; projectiles first move next tick, so this is the launch velocity
      expect(e.projectiles).toHaveLength(1);
      return { ...e.projectiles[0].vel };
    };
    const side = launch('side');
    const solid = launch('classic');
    expect(Math.abs(Math.abs(side.x) - Math.hypot(solid.x, solid.z))).toBeLessThan(1e-9);
    expect(side.y).toBe(solid.y);
    expect(side.z).toBe(0);
  });
});

describe('Side View aim pitch', () => {
  it('reaches −85° in Side View and stays at AIM_PITCH_MIN in 3D', () => {
    expect(SIDE_AIM_PITCH_MIN).toBe((-85 * Math.PI) / 180);
    expect(aimPitchMinFor(true)).toBe(SIDE_AIM_PITCH_MIN);
    expect(aimPitchMinFor(false)).toBe(AIM_PITCH_MIN);
    for (const [mode, min] of [
      ['side', SIDE_AIM_PITCH_MIN],
      ['classic', AIM_PITCH_MIN],
    ] as const) {
      const e = engineFor(mode);
      const a = acting(e);
      e.step({ ...IDLE, aimDeltaPitch: -10 });
      expect(a.aimPitch, mode).toBe(min);
      a.aimPitch = 0;
      e.setActiveAim(a.aimYaw, -10);
      expect(a.aimPitch, mode).toBe(min);
    }
  });

  it('the blowtorch keeps its own +60°/−32° limits and ignores aimDeltaYaw', () => {
    const e = engineFor('side');
    const a = arm(e, 'blowtorch');
    face(a, RIGHT);
    e.step(FIRE);
    expect(e.activeTool?.kind).toBe('blowtorch');
    e.step({ ...IDLE, aimDeltaPitch: 10 });
    expect(a.aimPitch).toBe(TORCH_UP);
    e.step({ ...IDLE, aimDeltaPitch: -10, aimDeltaYaw: 0.4 });
    expect(a.aimPitch).toBe(TORCH_DOWN);
    expect(a.yaw).toBe(RIGHT);
    expect(a.aimYaw).toBe(RIGHT);
  });

  it('A/D turns the blowtorch round mid-burn and keeps the tilt', () => {
    const e = engineFor('side');
    const a = arm(e, 'blowtorch');
    face(a, RIGHT);
    e.step(FIRE);
    for (let i = 0; i < 30; i++) e.step(IDLE);
    e.step({ ...IDLE, aimDeltaPitch: 0.2 });
    const tilt = a.aimPitch;
    const x0 = a.pos.x;

    e.step({ ...IDLE, moveX: -1 });
    for (let i = 0; i < 30; i++) e.step(IDLE);

    expect(a.yaw).toBe(LEFT);
    expect(a.aimYaw).toBe(LEFT);
    expect(a.aimPitch).toBe(tilt);
    expect(a.pos.x).toBeLessThan(x0);
    expect(e.activeTool?.kind).toBe('blowtorch');

    e.step({ ...IDLE, moveX: 1 });
    expect(a.yaw).toBe(RIGHT);
  });
});

describe('turning round without walking', () => {
  it('turnOnly turns the ball to the pressed side and leaves it where it stands', () => {
    const e = engineFor('side');
    const a = acting(e);
    face(a, RIGHT);
    for (let i = 0; i < 30; i++) e.step(IDLE);
    const x0 = a.pos.x;
    e.step({ ...IDLE, moveX: -1, turnOnly: true });
    for (let i = 0; i < 30; i++) e.step(IDLE);
    expect(a.yaw).toBe(LEFT);
    expect(a.pos.x).toBeCloseTo(x0, 2);
  });
});

describe('a ball that dies while knocked', () => {
  it.each([
    ['drowning', (e: MatchEngine, u: UnitState) => drownUnit(e, u)],
    ['its keep collapsing', (e: MatchEngine, u: UnitState) => eliminateTeamUnitsFromKeepCollapse(e, u.teamIndex)],
  ])('is no longer knocked after %s', (_how, die) => {
    const e = engineFor('side');
    const a = acting(e);
    a.moveState = 'knocked';
    die(e, a);
    expect(a.alive).toBe(false);
    expect(a.moveState).toBe('normal');
  });
});

describe('Side View action payloads stay on the strip', () => {
  for (const weapon of ['airstrike', 'napalm_strike'] as const) {
    it(`${weapon} with sweep yaw 0 (along z) sweeps along ±x`, () => {
      const e = engineFor('side');
      const a = arm(e, weapon);
      const target = { x: a.pos.x, y: 0, z: 0 };
      const fired = weapon === 'airstrike' ? e.fireAirstrike(target, 0) : e.fireNapalmStrike(target, 0);
      expect(fired).toBe(true);
      const bombs = e.projectiles.filter((p) => p.weaponId === weapon);
      expect(bombs).toHaveLength(5);
      expect(new Set(bombs.map((b) => b.pos.x.toFixed(3))).size).toBe(5);
      for (const b of bombs) expect(Math.abs(b.pos.z - e.grid.planeZ)).toBeLessThan(1e-9);
    });
  }

  it('a super strike warning carries the plane target', () => {
    const e = engineFor('side');
    const a = arm(e, 'bomb_500kg');
    e.drainEvents();
    expect(e.fireSuperStrike({ x: a.pos.x + 10, y: 20, z: 0 })).toBe(true);
    const [warning] = eventsOf(e, 'DISASTER_WARNING');
    expect(warning.pos.z).toBe(e.grid.planeZ);
  });

  // Bridge yaw 0 runs the span along +x. A wall at yaw 0 is thin in x and spans the strip's depth.
  for (const [shape, yaw, snapped, span] of [
    ['flat', 0.3, 0, { x: 9, z: 3 }],
    ['ramp', Math.PI - 0.3, Math.PI, { x: 9, z: 3 }],
    ['wall', 0.3, 0, { x: 2, z: 7 }],
  ] as const) {
    it(`place_bridge ${shape} at yaw ${yaw.toFixed(2)} places and builds along ±x`, () => {
      const e = engineFor('side');
      const a = arm(e, 'girder');
      const planeZ = e.grid.planeZ;
      let spot: Vec3 | null = null;
      for (let dx = 8; dx < 60 && !spot; dx++) {
        const x = a.pos.x + dx < e.grid.sizeX - 8 ? a.pos.x + dx : a.pos.x - dx;
        const c = { x, y: e.grid.getSurfaceY(x, planeZ) + 4, z: planeZ };
        if (validateBridgePlacement(c, snapped, shape, e.grid, e.waterLevel, e.units, e.fog, a.teamIndex).valid) {
          spot = c;
        }
      }
      expect(spot).not.toBeNull();
      e.drainEvents();
      expect(e.placeSteelBridge({ ...spot!, z: 0 }, yaw, shape)).toBe(true);
      const [placed] = eventsOf(e, 'BRIDGE_PLACED');
      expect(placed.yaw).toBe(snapped);
      expect(placed.pos.z).toBe(planeZ);
      const voxels = computeBridgeVoxels(placed.pos, placed.yaw, shape);
      expect(new Set(voxels.map((v) => v.x)).size).toBe(span.x);
      expect(new Set(voxels.map((v) => v.z)).size).toBe(span.z);
      for (const v of voxels) expect(e.grid.isSolid(v.x, v.y, v.z)).toBe(true);
    });
  }

  it('a teleport with z = 0 lands on the plane', () => {
    const e = engineFor('side');
    const a = arm(e, 'teleport');
    const planeZ = e.grid.planeZ;
    let hit: Vec3 | null = null;
    for (let dx = 6; dx < 80 && !hit; dx++) {
      const x = Math.floor(a.pos.x + dx < e.grid.sizeX - 4 ? a.pos.x + dx : a.pos.x - dx) + 0.5;
      const top = e.grid.getSurfaceY(x, planeZ);
      const c = { x, y: top + 1, z: planeZ };
      if (e.validateTeleportTarget(c, { x: 0, y: 1, z: 0 }, a.teamIndex).valid) hit = c;
    }
    expect(hit).not.toBeNull();
    expect(e.executeTeleport({ ...hit!, z: 0 }, { x: 0, y: 1, z: 0 })).toBe(true);
    expect(a.pos.z).toBe(planeZ);
  });

  for (const weapon of ['homing', 'falcon'] as const) {
    it(`a ${weapon} target with z = 0 moves to the plane`, () => {
      const e = engineFor('side');
      const a = arm(e, weapon);
      expect(e.setHomingTarget({ x: a.pos.x + 20, y: 30, z: 0 })).toBe(true);
      expect(e.homingTarget!.z).toBe(e.grid.planeZ);
    });
  }
});

describe('Side View SMG', () => {
  it('every ray stays on the plane and hits as often as the same burst with planar jitter', () => {
    const e = engineFor('side', { seed: 'smg-plane-6' });
    const a = arm(e, 'smg');
    const g = e.grid;
    const floor = 20;
    for (let x = 0; x < g.sizeX; x++) {
      for (let y = 1; y < g.sizeY; y++) g.set(x, y, 0, y < floor ? VoxelMaterial.ROCK : VoxelMaterial.AIR);
    }
    const y = floor + UNIT_COLLISION_RADIUS;
    const enemy = e.units.find((u) => u.teamIndex !== a.teamIndex)!;
    e.units.forEach((u, i) => {
      u.pos = { x: u === a ? 40.5 : u === enemy ? 70.5 : 150.5 + i * 6, y, z: g.planeZ };
      u.vel = { x: 0, y: 0, z: 0 };
    });
    face(a, RIGHT);
    a.aimPitch = 0;
    e.drainEvents();
    e.step(FIRE);
    expect(e.activeTool?.kind).toBe('smg');

    let rays = 0;
    let hits = 0;
    let planarHits = 0;
    for (let t = 0; t < 120 && e.activeTool?.kind === 'smg'; t++) {
      e.step(IDLE);
      const events = e.drainEvents();
      hits += events.filter((ev) => ev.type === 'UNIT_DAMAGED' && ev.source === 'smg').length;
      for (const ev of events) {
        if (ev.type !== 'SMG_TRACE') continue;
        rays++;
        const d = { x: ev.to.x - ev.from.x, y: ev.to.y - ev.from.y, z: ev.to.z - ev.from.z };
        expect(Math.abs(d.z) / Math.hypot(d.x, d.y, d.z)).toBeLessThan(1e-9);
        // The same ray with its z dropped, cast against this tick's world (one shot per tick).
        const flat = { x: d.x, y: d.y, z: 0 };
        const unitHit = raycastUnits(e.units, ev.from, flat, 55, a.id);
        const voxelHit = raycastVoxels(g, ev.from, flat, 55);
        if (unitHit && (!voxelHit.hit || unitHit.distance <= voxelHit.distance)) planarHits++;
      }
    }
    expect(rays).toBe(10);
    expect(planarHits).toBeGreaterThan(0);
    expect(hits).toBe(planarHits);
  });
});
