import { describe, expect, it } from 'vitest';
import { DisasterSystem, EARTHQUAKE_JOLT_MAX, EARTHQUAKE_JOLT_MIN, EARTHQUAKE_JOLT_VY } from '../../src/sim/game/DisasterSystem';
import { HazardSystem } from '../../src/sim/game/HazardSystem';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { holdOnPlane, planarDir, snapYawToPlane } from '../../src/sim/voxel/StripPlane';
import {
  FIXED_DT,
  type MatchConfig,
  type PlayerInput,
  type TeamConfig,
  type Vec3,
  type WeaponId,
} from '../../src/sim/game/Types';
import { createRng } from '../../src/sim/voxel/Prng';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };
const FIRE: PlayerInput = { ...IDLE, fireHeld: true };
const ticks = (s: number) => Math.ceil(s / FIXED_DT);

const team = (name: string): TeamConfig => ({
  name,
  color: '#f00',
  isCpu: false,
  cpuDifficulty: 'normal',
  nations: ['usa', 'usa'],
});

const sideEngine = (over: Partial<MatchConfig> = {}) =>
  new MatchEngine({
    seed: 'plane-1',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    gameMode: 'side',
    mapSize: 'small',
    stripStyle: 'spires',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    teams: [team('A'), team('B')],
    ...over,
  });

type Body = { pos: Vec3; vel: Vec3 };

function bodies(e: MatchEngine): [string, Body][] {
  return [
    ...e.units.map((u): [string, Body] => ['unit', u]),
    ...e.projectiles.map((p): [string, Body] => [p.isBomblet ? 'fragment' : p.weaponId, p]),
    ...e.activeCritters.map((c): [string, Body] => [c.flying ? `${c.kind}:flying` : c.kind, c]),
    ...e.fireEmbers.map((f): [string, Body] => ['ember', f]),
    ...e.crates.map((c): [string, Body] => ['crate', c]),
    ...e.mines.map((m): [string, Body] => ['mine', m]),
    ...e.activeDisasters.map((d): [string, Body] => [`disaster:${d.kind}`, d]),
  ];
}

/** Steps the engine, checking every moving body after every tick. Records the kinds seen. */
class Run {
  readonly seen = new Set<string>();
  /** Each projectile's velocity at the end of the tick it appeared. */
  readonly launch = new Map<string, Vec3>();
  offPlane: string | null = null;
  private tick = 0;
  constructor(readonly e: MatchEngine) {}

  step(n: number, input: PlayerInput = IDLE): this {
    const planeZ = this.e.grid.planeZ;
    for (let i = 0; i < n; i++) {
      this.e.step(input, FIXED_DT);
      this.e.drainEvents();
      this.tick++;
      for (const p of this.e.projectiles) if (!this.launch.has(p.id)) this.launch.set(p.id, { ...p.vel });
      for (const [kind, b] of bodies(this.e)) {
        this.seen.add(kind);
        if (this.offPlane === null && (Math.abs(b.pos.z - planeZ) >= 1e-9 || Math.abs(b.vel.z) >= 1e-9)) {
          this.offPlane = `${kind} at tick ${this.tick}: pos.z=${b.pos.z} vel.z=${b.vel.z}`;
        }
      }
    }
    return this;
  }

  until(pred: () => boolean, maxSeconds: number): this {
    for (let i = 0; i < ticks(maxSeconds) && !pred(); i++) this.step(1);
    return this;
  }

  /** Readies the active unit and aims it off the plane on purpose: the sim must hold everything anyway. */
  arm(weapon: WeaponId): this {
    this.until(() => this.e.phase === 'ACTING', 5);
    this.e.setActiveAim(0.3, 0.7);
    this.e.teams[this.e.activeTeamIndex].ammo[weapon] = 5;
    this.e.selectWeapon(weapon);
    expect(this.e.selectedWeapon).toBe(weapon);
    return this;
  }

  /** Charges a throw for ~0.33 s and releases it. */
  shoot(weapon: WeaponId): this {
    return this.arm(weapon).step(20, FIRE).step(1);
  }
}

function expectOnPlane(r: Run, ...kinds: string[]): void {
  for (const k of kinds) expect(r.seen.has(k), `${k} existed`).toBe(true);
  expect(r.offPlane).toBeNull();
}

/** Knocks a body off the plane between ticks; the next step must put it back. */
function knock(b: Body): void {
  b.pos.z += 0.7;
  b.vel.z = 3;
}

describe('StripPlane helpers', () => {
  const strip = new VoxelGrid(16, 16, 8, { strip: true });
  const cube = new VoxelGrid(16, 16, 16);

  it('holdOnPlane pins z on strips only', () => {
    const pos = { x: 1, y: 2, z: 3 };
    const vel = { x: 4, y: 5, z: 6 };
    holdOnPlane(cube, pos, vel);
    expect([pos.z, vel.z]).toEqual([3, 6]);
    holdOnPlane(strip, pos, vel);
    expect([pos, vel]).toEqual([{ x: 1, y: 2, z: 4 }, { x: 4, y: 5, z: 0 }]);
  });

  it('planarDir flattens and renormalises on strips, with a ±x fallback', () => {
    expect(planarDir(strip, { x: 0.3, y: 0.4, z: 0.9 })).toEqual({ x: 0.6, y: 0.8, z: 0 });
    expect(planarDir(strip, { x: 0, y: 0, z: 1 })).toEqual({ x: 1, y: 0, z: 0 });
    expect(planarDir(strip, { x: -1e-12, y: 0, z: -1 })).toEqual({ x: -1, y: 0, z: 0 });
    expect(planarDir(cube, { x: 0.3, y: 0.4, z: 0.9 })).toEqual({ x: 0.3, y: 0.4, z: 0.9 });
  });

  it('snapYawToPlane picks the ±x yaw on the same side', () => {
    expect(snapYawToPlane(0.3)).toBe(Math.PI / 2);
    expect(snapYawToPlane(0)).toBe(Math.PI / 2);
    expect(snapYawToPlane(-2)).toBe(-Math.PI / 2);
  });
});

describe('Side View holds everything on the centre plane', () => {
  it('bazooka', () => {
    expectOnPlane(new Run(sideEngine()).shoot('bazooka').step(ticks(6)), 'bazooka', 'unit');
  });

  it('grenade', () => {
    expectOnPlane(new Run(sideEngine()).shoot('grenade').step(ticks(6)), 'grenade');
  });

  it('cluster and its fragments, fanned along the strip', () => {
    const r = new Run(sideEngine()).shoot('cluster').step(ticks(8));
    expectOnPlane(r, 'cluster', 'fragment');
    const vx = [...r.launch].filter(([id]) => id.startsWith('bomblet')).map(([, v]) => Math.abs(v.x));
    expect(new Set(vx).size).toBeGreaterThanOrEqual(3);
    expect(Math.min(...vx)).toBeLessThan(0.5 * Math.max(...vx));
    // Slower than any all-±x launch (pitch ≤ 75°, speed ≥ 11): some fragment heads near the middle.
    expect(Math.min(...vx)).toBeLessThan(Math.cos((75 * Math.PI) / 180) * 11);
  });

  it('a fire burst fans along the strip: each ember keeps its 3D x speed', () => {
    const strip = sideEngine().grid;
    const centre = { x: 40, y: 30, z: strip.planeZ + 1 };
    const side = new HazardSystem();
    side.spawnFireBurst(centre, 12, 0, createRng('fan'), strip);
    const solid = new HazardSystem();
    solid.spawnFireBurst(centre, 12, 0, createRng('fan'));
    side.fireEmbers.forEach((e, i) => {
      expect(e.vel.x).toBe(solid.fireEmbers[i].vel.x);
      expect(Math.abs(e.vel.z)).toBeLessThan(1e-9);
      expect(Math.abs(e.pos.z - strip.planeZ)).toBeLessThan(1e-9);
    });
    expect(new Set(side.fireEmbers.map((e) => Math.abs(e.vel.x))).size).toBeGreaterThan(1);
  });

  it('molotov and its embers', () => {
    expectOnPlane(new Run(sideEngine()).shoot('molotov').step(ticks(8)), 'molotov', 'ember');
  });

  it('napalm strike bombs and embers, even for an off-plane target', () => {
    const r = new Run(sideEngine()).arm('napalm_strike');
    const a = r.e.getActiveUnit()!;
    const target = { x: a.pos.x + 12, y: 0, z: r.e.grid.planeZ + 1.5 };
    expect(r.e.fireNapalmStrike(target, 0.3)).toBe(true);
    expectOnPlane(r.step(ticks(8)), 'napalm_strike', 'ember');
  });

  it('walker critter', () => {
    expectOnPlane(new Run(sideEngine()).arm('babushka').step(1, FIRE).step(ticks(7)), 'babushka');
  });

  it('hussar, on foot and in flight', () => {
    const r = new Run(sideEngine()).arm('hussar').step(1, FIRE).step(ticks(0.4)).step(1, FIRE);
    expectOnPlane(r.step(ticks(4)), 'hussar', 'hussar:flying');
  });

  it('dropped crate, parachuting and knocked off the plane', () => {
    const r = new Run(sideEngine({ crateIntervalTurns: 1 })).arm('bazooka');
    r.e.skipTurn();
    r.until(() => r.e.phase === 'CRATE_DROP', 5).until(() => r.e.phase === 'ACTING', 15);
    expect(r.e.crates.length).toBeGreaterThan(0);
    knock(r.e.crates[0]);
    expectOnPlane(r.step(ticks(1)), 'crate');
  });

  it.each(['obelisk', 'bomb_500kg'] as const)('%s aimed off the plane', (w) => {
    const r = new Run(sideEngine()).arm(w);
    const a = r.e.getActiveUnit()!;
    expect(r.e.fireSuperStrike({ x: a.pos.x + 6, y: a.pos.y, z: r.e.grid.planeZ + 2.5 })).toBe(true);
    expectOnPlane(r.step(ticks(5)), `disaster:${w}`);
  });

  it('earthquake jolts at full strength along x', () => {
    const e = sideEngine();
    const rng = createRng('quake');
    const quake = new DisasterSystem();
    quake.start('earthquake', e.units[0], { x: 0, y: 0, z: 0 }, e.grid, e.waterLevel, rng);
    for (const u of e.units) u.vel = { x: 0, y: 0, z: 0 };
    const none = () => {};
    // every roll 0.5: each jolt is half a turn (−x) at the middle strength
    quake.step(FIXED_DT, e.grid, e.units, e.waterLevel, () => 0.5, 1, {
      explode: none,
      directDamage: none,
      spawnMeteor: none,
      emit: none,
    });
    const jolt = { x: -(EARTHQUAKE_JOLT_MIN + EARTHQUAKE_JOLT_MAX) / 2, y: EARTHQUAKE_JOLT_VY, z: 0 };
    expect(e.units.map((u) => u.vel)).toEqual(e.units.map(() => jolt));
  });

  it('meteor barrage', () => {
    const r = new Run(sideEngine()).arm('meteor_barrage').step(1, FIRE).step(ticks(6));
    expectOnPlane(r, 'disaster:meteor_barrage', 'meteor_barrage');
  });

  it('mine, knocked off the plane', () => {
    const r = new Run(sideEngine()).arm('mine').step(1, FIRE);
    expect(r.e.mines.length).toBe(1);
    knock(r.e.mines[0]);
    expectOnPlane(r.step(ticks(2)), 'mine');
  });
});
