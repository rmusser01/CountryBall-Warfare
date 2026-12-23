import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  FIRE_POOL_SIZE,
  GAS_RATE,
  HazardParticles,
  sampleBurnSpot,
  sampleGasPoint,
} from '../../src/render/HazardParticles';
import { FIRE_EMBER_BURN_RADIUS, GAS_CLOUD_VERTICAL_SCALE } from '../../src/sim/game/HazardSystem';
import { stepFallingObject } from '../../src/sim/physics/PhysicsStepper';
import { UNIT_COLLISION_RADIUS, VoxelMaterial } from '../../src/sim/game/Types';
import type { Vec3 } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const B = FIRE_EMBER_BURN_RADIUS;
const R = UNIT_COLLISION_RADIUS;
/** Horizontal burn reach to a ball resting on the ember's ground (ember 0.1 above it). */
const REACH = Math.sqrt(B ** 2 - (R - 0.1) ** 2);

/** Solid columns 0..h-1 for x, z in 20..60. */
function heights(h: (x: number, z: number) => number): VoxelGrid {
  const g = new VoxelGrid();
  for (let x = 20; x < 60; x++)
    for (let z = 20; z < 60; z++)
      for (let y = 0; y < h(x, z); y++) g.set(x, y, z, VoxelMaterial.ROCK);
  return g;
}

const flat = () => heights(() => 15);
const oneDrop = () => heights((x) => (x >= 41 ? 14 : 15));
const wallTerrain = () => heights((x) => (x <= 39 ? 16 : 15));

/** (u1, u2) that make sampleBurnSpot pick the point (dx, dz) from the ember. */
function toU(dx: number, dz: number): [number, number] {
  const r = Math.hypot(dx, dz);
  return [(r / B) ** 2, (((Math.atan2(dz, dx) / (2 * Math.PI)) % 1) + 1) % 1];
}

/** Lattice offsets inside the burn radius, never on a block boundary. */
function lattice(): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = -9; i < 9; i++)
    for (let k = -9; k < 9; k++) {
      const dx = (i + 0.25) * 0.2;
      const dz = (k + 0.25) * 0.2;
      if (Math.hypot(dx, dz) <= B) pts.push([dx, dz]);
    }
  return pts;
}

function seeded(seed: number): void {
  let s = seed;
  vi.spyOn(Math, 'random').mockImplementation(() => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  });
}

afterEach(() => vi.restoreAllMocks());

function attr(h: HazardParticles, name: string, key: 'position' | 'size' | 'rgba'): Float32Array {
  const pts = h.group.getObjectByName(name) as THREE.Points;
  return pts.geometry.getAttribute(key).array as Float32Array;
}

const ember = (x: number, y: number, z: number, grounded = true, life = 4) => ({
  pos: { x, y, z },
  grounded,
  life,
});

describe('burn spots', () => {
  it('match where a dropped ball actually burns', () => {
    const solidAt = (g: VoxelGrid, ys: number, x0: number, x1: number) => {
      for (let x = x0; x <= x1; x++) for (let z = x0; z <= x1; z++) g.set(x, ys, z, VoxelMaterial.ROCK);
    };
    const cases: Array<{ name: string; g: VoxelGrid; ex: number; h: number; drop?: number }> = [
      { name: 'flat', g: flat(), ex: 40.5, h: 15 },
      { name: '1-drop', g: oneDrop(), ex: 40.5, h: 15 },
      { name: '2-drop', g: heights((x) => (x >= 41 ? 13 : 15)), ex: 40.5, h: 15 },
      { name: 'step up', g: wallTerrain(), ex: 40.5, h: 15 },
      { name: 'wall', g: wallTerrain(), ex: 40.02, h: 15 },
      { name: 'stairs', g: heights((x) => 15 - Math.max(0, x - 40)), ex: 40.5, h: 15 },
      { name: 'pillar 1', g: heights((x, z) => (x === 40 && z === 40 ? 16 : 15)), ex: 40.5, h: 16 },
      { name: 'pillar 2', g: heights((x, z) => (x === 40 && z === 40 ? 16 : 14)), ex: 40.5, h: 16 },
      { name: 'cave roof', g: flat(), ex: 40.5, h: 15 },
      { name: '3-drop', g: heights((x) => (x >= 41 ? 12 : 15)), ex: 40.5, h: 15 },
      { name: '4-drop', g: heights((x) => (x >= 41 ? 11 : 15)), ex: 40.5, h: 15 },
      { name: '2-high wall', g: heights((x) => (x <= 39 ? 17 : 15)), ex: 40.5, h: 15, drop: 3.5 }, // 2.5 would start inside the wall top
    ];
    solidAt(cases[8].g, 19, 37, 44);

    for (const { name, g, ex, h, drop } of cases) {
      const ez = 40.5;
      const ey = h + 0.1;
      const center: Vec3 = { x: ex, y: ey, z: ez };
      const out: Vec3 = { x: 0, y: 0, z: 0 };
      let over = 0;
      let miss = 0;
      let badY = 0;
      for (const [dx, dz] of lattice()) {
        const [u1, u2] = toU(dx, dz);
        const drawn = sampleBurnSpot(g, center, 0, u1, u2, out);
        if (drawn && name === 'flat' && out.y !== 15) badY++;
        const pos = { x: ex + dx, y: ey + (drop ?? 2.5), z: ez + dz };
        const vel = { x: 0, y: 0, z: 0 };
        for (let s = 0; s < 400; s++) {
          const res = stepFallingObject(g, pos, vel, R, -100, 1 / 60);
          if (res.grounded && vel.y === 0 && s > 5) break;
        }
        const burned = Math.hypot(pos.x - ex, pos.y - ey, pos.z - ez) <= B;
        if (drawn && !burned) over++;
        if (burned && !drawn) miss++;
      }
      expect({ name, over, miss, badY }).toEqual({ name, over: 0, miss: 0, badY: 0 });
    }
  });

  it('a drop of 4+ blocks draws its flames on the lip', () => {
    const g = heights((x) => (x >= 41 ? 11 : 15)); const c = { x: 40.5, y: 15.1, z: 40.5 }; const out = { x: 0, y: 0, z: 0 };
    let lip = 0;
    for (const [dx, dz] of lattice()) { const [u1, u2] = toU(dx, dz);
      if (sampleBurnSpot(g, c, 0, u1, u2, out) && 40.5 + dx >= 41) { lip++; expect(out.x).toBeLessThanOrEqual(41); expect(out.y).toBe(15); } }
    expect(lip).toBeGreaterThan(0);
  });
  it('lip flames respect the water', () => { // Review Focus 5
    const g = heights((x) => (x >= 41 ? 11 : 15)); const c = { x: 40.5, y: 15.1, z: 40.5 }; const out = { x: 0, y: 0, z: 0 };
    let wet = 0;
    for (const [dx, dz] of lattice()) { const [u1, u2] = toU(dx, dz);
      if (sampleBurnSpot(g, c, 14.5, u1, u2, out) && 40.5 + dx >= 41) { wet++; expect(out.y).toBe(15); }
      expect(sampleBurnSpot(g, c, 16.5, u1, u2, out)).toBe(false); }
    expect(wet).toBeGreaterThan(0);
  });
  it('flames keep a ball radius from a wall 2+ blocks high', () => {
    const g = heights((x) => (x <= 39 ? 17 : 15)); const c = { x: 40.5, y: 15.1, z: 40.5 }; const out = { x: 0, y: 0, z: 0 };
    let nearest = Infinity;
    for (const [dx, dz] of lattice()) { const [u1, u2] = toU(dx, dz);
      if (sampleBurnSpot(g, c, 0, u1, u2, out)) nearest = Math.min(nearest, out.x - 40); }
    expect(nearest).toBeGreaterThanOrEqual(R - 1e-9);
    expect(nearest).toBeLessThan(R + 0.2);
  });

  it('shoreline: shallow underwater ground burns on the water surface, drowning ground does not', () => {
    const g = oneDrop();
    const center: Vec3 = { x: 40.5, y: 15.1, z: 40.5 };
    const out: Vec3 = { x: 0, y: 0, z: 0 };
    let wet = 0;
    for (const [dx, dz] of lattice()) {
      const [u1, u2] = toU(dx, dz);
      if (sampleBurnSpot(g, center, 14.5, u1, u2, out) && Math.floor(40.5 + dx) >= 41) {
        wet++;
        expect(out.y).toBe(14.5);
      }
      expect(sampleBurnSpot(g, center, 16.5, u1, u2, out)).toBe(false);
    }
    expect(wet).toBeGreaterThan(0);
  });
});

describe('gas', () => {
  it('haze stops with its cloud when the drift ends', () => {
    seeded(7);
    const g = new HazardParticles();
    g.emitGasCloud({ pos: { x: 40, y: 15, z: 40 }, radius: 5.5, life: 0.5 }, 1, { x: 10, z: 0 }, new VoxelGrid(), 0, 0.5);
    const n = g.liveCounts().gas; const before = Float32Array.from(attr(g, 'gas-particles', 'position'));
    for (let i = 0; i < 60; i++) g.update(1 / 60);
    const after = attr(g, 'gas-particles', 'position'); let max = -Infinity;
    let min = Infinity;
    for (let i = 0; i < n; i++) { const dx = after[i * 3] - before[i * 3]; max = Math.max(max, dx); min = Math.min(min, dx); }
    expect(max).toBeLessThanOrEqual(0.6 + 0.12); // cloud moves 10·0.12·0.5 = 0.6; jitter adds ≤ 0.104
    expect(min).toBeGreaterThanOrEqual(0.6 - 0.12); // puffs never drift back once the timer runs out
    g.dispose();
  });

  it('points stay inside the inset haze volume', () => {
    const cloud = { pos: { x: 40, y: 15, z: 40 }, radius: 5.5 };
    const ry = cloud.radius * GAS_CLOUD_VERTICAL_SCALE - 1.5;
    const out: Vec3 = { x: 0, y: 0, z: 0 };
    let tall = false;
    for (let a = 0; a <= 10; a++)
      for (let b = 0; b < 12; b++)
        for (let c = 0; c <= 10; c++) {
          sampleGasPoint(cloud, a / 10, b / 12, c / 10, out);
          const dx = out.x - 40;
          const dy = out.y - 15;
          const dz = out.z - 40;
          expect((dx / 4) ** 2 + (dy / ry) ** 2 + (dz / 4) ** 2).toBeLessThanOrEqual(1 + 1e-9);
          if (Math.abs(dy) > 1.2) tall = true;
        }
    expect(tall).toBe(true);
  });

  it('puffs never start inside the ground or under water, and move with a drifting cloud', () => {
    const cloud = { pos: { x: 40, y: 15, z: 40 }, radius: 5.5, life: 0 };
    const wind = { x: 0, z: 0 };
    const live = (h: HazardParticles) => {
      const n = h.liveCounts().gas;
      return { n, p: attr(h, 'gas-particles', 'position') };
    };
    const grid = flat();
    const h = new HazardParticles();
    h.emitGasCloud(cloud, 1, wind, grid, 0, 0.5);
    let { n, p } = live(h);
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      expect(grid.isSolid(p[i * 3], p[i * 3 + 1], p[i * 3 + 2])).toBe(false);
    }
    h.dispose();

    const w = new HazardParticles();
    w.emitGasCloud(cloud, 1, wind, grid, 16, 0.5);
    ({ n, p } = live(w));
    for (let i = 0; i < n; i++) expect(p[i * 3 + 1]).toBeGreaterThanOrEqual(16);
    w.dispose();

    const shift = (life: number) => {
      seeded(7);
      const g = new HazardParticles();
      g.emitGasCloud({ ...cloud, life }, 1, { x: 10, z: 0 }, new VoxelGrid(), 0, 0.5);
      const before = Float32Array.from(live(g).p);
      const count = g.liveCounts().gas;
      for (let i = 0; i < 60; i++) g.update(1 / 60);
      const after = live(g).p;
      let sum = 0;
      for (let i = 0; i < count; i++) sum += after[i * 3] - before[i * 3];
      g.dispose();
      vi.restoreAllMocks();
      return sum / count;
    };
    expect(shift(2)).toBeGreaterThan(0.8);
    expect(Math.abs(shift(0))).toBeLessThan(0.3);
  });

  it('prewarm fills a cloud at once', () => {
    const h = new HazardParticles();
    const cloud = { pos: { x: 40, y: 15, z: 40 }, radius: 5.5, life: 0 };
    h.emitGasCloud(cloud, 1, { x: 0, z: 0 }, new VoxelGrid(), 0, 0, true);
    const full = Math.round(GAS_RATE * 2.4);
    expect(h.liveCounts().gas).toBe(full);
    h.update(1.5);
    expect(h.liveCounts().gas).toBeGreaterThan(0);
    expect(h.liveCounts().gas).toBeLessThan(full);
    h.dispose();
  });

  it('is thinner for fewer turns left', () => {
    const maxAlpha = (fade: number) => {
      seeded(11);
      const h = new HazardParticles();
      const cloud = { pos: { x: 40, y: 15, z: 40 }, radius: 5.5, life: 0 };
      h.emitGasCloud(cloud, fade, { x: 0, z: 0 }, new VoxelGrid(), 0, 0.5);
      h.update(0.3);
      const rgba = attr(h, 'gas-particles', 'rgba');
      let m = 0;
      for (let i = 3; i < rgba.length; i += 4) m = Math.max(m, rgba[i]);
      h.dispose();
      vi.restoreAllMocks();
      return m;
    };
    expect(maxAlpha(0.4) / maxAlpha(1)).toBeCloseTo(0.4, 3);
  });
});

describe('fire', () => {
  it('every ember shows a core flame, even against a wall or in the air', () => {
    for (const e of [ember(40.02, 15.1, 40.5), ember(40, 30, 40, false)]) {
      const h = new HazardParticles();
      for (let i = 0; i < 30; i++) h.emitEmber(e, wallTerrain(), 0, 1 / 30);
      expect(h.liveCounts().fire).toBeGreaterThan(0);
      h.dispose();
    }
  });

  it('a grounded ember spawns its flames across its burn area', () => {
    const h = new HazardParticles();
    const grid = flat();
    for (let i = 0; i < 30; i++) h.emitEmber(ember(40.5, 15.1, 40.5), grid, 0, 1 / 30);
    const n = h.liveCounts().fire;
    const p = attr(h, 'fire-particles', 'position');
    let far = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(p[i * 3] - 40.5, p[i * 3 + 2] - 40.5);
      far = Math.max(far, d);
      expect(d).toBeLessThanOrEqual(REACH + 0.01);
      expect(p[i * 3 + 1]).toBeGreaterThanOrEqual(15);
      expect(p[i * 3 + 1]).toBeLessThanOrEqual(15.6);
    }
    expect(far).toBeGreaterThan(1.0);
    h.dispose();
  });

  it('a dying ember keeps its carpet with smaller flames', () => {
    const run = (life: number) => {
      seeded(3);
      const h = new HazardParticles();
      const grid = flat();
      for (let i = 0; i < 30; i++) h.emitEmber(ember(40.5, 15.1, 40.5, true, life), grid, 0, 1 / 30);
      h.update(0.001);
      const n = h.liveCounts().fire;
      const size = attr(h, 'fire-particles', 'size');
      let sum = 0;
      for (let i = 0; i < n; i++) sum += size[i];
      h.dispose();
      vi.restoreAllMocks();
      return { n, mean: sum / n };
    };
    const healthy = run(4);
    const dying = run(0.5);
    expect(dying.n).toBe(healthy.n);
    expect(dying.mean / healthy.mean).toBeLessThan(0.7);
  });

  it('droplet trails do not depend on frame rate', () => {
    const peak = (dt: number) => {
      const h = new HazardParticles();
      h.burst({ x: 40, y: 15, z: 40 }, 12);
      let m = 0;
      for (let t = 0; t < 1.5; t += dt) {
        h.update(dt);
        m = Math.max(m, h.liveCounts().fire);
      }
      h.dispose();
      return m;
    };
    const ratio = peak(1 / 60) / peak(1 / 144);
    expect(ratio).toBeGreaterThanOrEqual(0.75);
    expect(ratio).toBeLessThanOrEqual(1.33);
  });

  it('a steady molotov uses under half the fire pool; clear() leaves nothing, not even alpha', () => {
    const h = new HazardParticles();
    const grid = flat();
    for (let f = 0; f < 300; f++) {
      for (let i = 0; i < 12; i++) h.emitEmber(ember(30.5 + i * 2, 15.1, 40.5), grid, 0, 1 / 60);
      h.update(1 / 60);
    }
    expect(h.liveCounts().fire).toBeLessThan(FIRE_POOL_SIZE / 2);
    h.emitGasCloud({ pos: { x: 40, y: 15, z: 40 }, radius: 5.5, life: 0 }, 1, { x: 0, z: 0 }, grid, 0, 0.5);
    h.clear();
    expect(h.liveCounts()).toEqual({ fire: 0, smoke: 0, gas: 0 });
    for (const name of ['gas-particles', 'fire-smoke-particles', 'fire-particles']) {
      const rgba = attr(h, name, 'rgba');
      for (let i = 3; i < rgba.length; i += 4) expect(rgba[i]).toBe(0);
    }
    h.dispose();
    expect(() => h.dispose()).not.toThrow();
  });
});
