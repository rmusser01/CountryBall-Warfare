import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  getBoardPreset, seaOf, VoxelMaterial as M,
  type BiomeId, type MapSizeId, type MatchConfig, type SeaDepth, type StripStyleId, type TeamConfig,
} from '../../src/sim/game/Types';
import { SKY_WEAPONS } from '../../src/sim/game/Weapons';
import { createRng } from '../../src/sim/voxel/Prng';
import { findSpawnPoints } from '../../src/sim/voxel/SpawnValidator';
import { generateStrip, resolveStripStyle } from '../../src/sim/voxel/StripGenerator';
import { STRIP_SEA_MARGIN } from '../../src/sim/voxel/StripPlane';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const STYLES: StripStyleId[] = ['stacks', 'islands', 'grotto', 'twin_forts'];
const SIZES: MapSizeId[] = ['small', 'medium', 'large'];
const BIOMES: BiomeId[] = ['temperate', 'alpine', 'desert', 'volcanic'];
const SEEDS = Array.from({ length: 12 }, (_, i) => `style-${i}`);
const Z = 4;

function make(style: StripStyleId, size: MapSizeId, seed: string, sea: SeaDepth = 'normal', ropeAnchors = false) {
  const board = getBoardPreset('side', size, sea);
  const water = board.initialWaterLevel;
  const grid = new VoxelGrid(board.sizeX, board.sizeY, board.sizeZ, { strip: true });
  const biome = BIOMES[Number(seed.split('-')[1]) % 4];
  generateStrip(grid, { seed, style, biome, waterLevel: water, sea, ropeAnchors });
  return { grid, water, label: `${style} ${size} ${seed} ${sea}` };
}

/** Separate pieces of land at the waterline. */
function landCount(g: VoxelGrid, water: number): number {
  let count = 0;
  for (let x = 1; x < g.sizeX; x++) if (g.isSolid(x, water, Z) && !g.isSolid(x - 1, water, Z)) count++;
  return count;
}

describe.each(STYLES)('the %s style', (style) => {
  it.each(SIZES)('%s: builds a sound map with 24 starts from every seed', (size) => {
    for (const seed of SEEDS) {
      const { grid, water, label } = make(style, size, seed);
      const data = grid.rawData();
      const { sizeX: W, sizeY: H, sizeZ: D } = grid;
      expect(Buffer.compare(data, make(style, size, seed).grid.rawData()), label).toBe(0);
      for (let y = 0; y < H; y++) {
        const first = data.subarray(y * D * W, (y * D + 1) * W);
        const last = data.subarray((y * D + D - 1) * W, (y * D + D) * W);
        expect(Buffer.compare(first, last), `${label} y=${y}`).toBe(0);
      }
      expect(data.includes(255), label).toBe(false); // no ground left without a material
      for (let x = 0; x < W; x++) expect(grid.get(x, 0, Z), label).toBe(M.BEDROCK);
      expect(findSpawnPoints(grid, 24, water, createRng(seed)), label).toHaveLength(24);
      if (style === 'grotto') continue;
      for (let i = 0; i < STRIP_SEA_MARGIN; i++) {
        for (const x of [i, W - 1 - i]) expect(grid.getSurfaceY(x, Z), label).toBeLessThan(water);
      }
      for (let x = 0; x < W; x++) expect(grid.getSurfaceY(x, Z), label).toBeLessThan(H - 2);
    }
  });

  it('works with every sea and with rope anchors', () => {
    for (const sea of ['deep', 'random'] as const) {
      const { grid, water, label } = make(style, 'small', 'style-1', sea, true);
      expect(grid.roofed, label).toBe(style === 'grotto');
      expect(findSpawnPoints(grid, 24, water, createRng('s')), label).toHaveLength(24);
    }
  });
});

it('differs from seed to seed, and Random can pick all four', () => {
  for (const style of STYLES) {
    const maps = SEEDS.filter((_, i) => i % 4 === 0).map((s) => Buffer.from(make(style, 'small', s).grid.rawData()).toString('latin1'));
    expect(new Set(maps).size, style).toBe(maps.length);
  }
  const picked = new Set(Array.from({ length: 200 }, (_, i) => resolveStripStyle('random', `r${i}`)));
  for (const style of STYLES) expect(picked.has(style), style).toBe(true);
});

describe('what makes each style', () => {
  it('sea stacks stand on one island, with room to walk under their caps', () => {
    for (const size of SIZES) for (const seed of SEEDS) {
      const { grid: g, water, label } = make('stacks', size, seed);
      expect(landCount(g, water), label).toBe(1);
      let under = 0;
      for (let x = 0; x < g.sizeX; x++) {
        const floor = g.floorBelow(x, water + g.sizeY * 0.3, Z);
        if (floor > water && g.getSurfaceY(x, Z) > floor + 8) under++;
      }
      expect(under, label).toBeGreaterThan(20);
    }
  });

  it('split islands are two to four, each with sea between', () => {
    const seen = new Set<number>();
    for (const size of SIZES) for (const seed of SEEDS) {
      const { grid, water, label } = make('islands', size, seed);
      const n = landCount(grid, water);
      expect(n, label).toBeGreaterThanOrEqual(2);
      expect(n, label).toBeLessThanOrEqual(4);
      seen.add(n);
    }
    expect(seen.size).toBe(3);
  });

  // where the rooms are, as a share of the width, and how far up it is from the lowest one to the roof
  it.each([
    { style: 'twin_forts' as const, from: 0.18, wide: 0.12, rise: 27 },
    { style: 'keeps' as const, from: 0.16, wide: 0.14, rise: 36 },
    { style: 'bunkers' as const, from: 0.19, wide: 0.12, rise: 18 },
  ])('twin forts mirror each other, and a ball can walk up from cellar to roof: $style', ({ style, from, wide, rise }) => {
    for (const size of SIZES) for (const seed of SEEDS) {
      const { grid: g, water, label } = make(style, size, seed);
      for (let y = 0; y < g.sizeY; y++) for (let x = 0; x < g.sizeX / 2; x++) {
        if (g.get(x, y, Z) !== g.get(g.sizeX - 1 - x, y, Z)) throw new Error(`${label}: not mirrored at ${x},${y}`);
      }
      expect(landCount(g, water), label).toBe(3); // the islet between them too
      const open = (x: number, y: number) => g.isSolid(x, y, Z) && [1, 2, 3].every((h) => !g.isSolid(x, y + h, Z));
      const lowest = (x: number) => {
        let y = Math.floor(water);
        while (!open(x, y)) y++;
        return y;
      };
      const inside = Array.from({ length: Math.round(g.sizeX * wide) }, (_, i) => Math.round(g.sizeX * from) + i);
      const cellar = Math.min(...inside.map(lowest));
      const floor = inside.filter((x) => lowest(x) === cellar);
      // from both ends of the cellar: steps of up to 2, drops, and level hops over a gap
      for (const x0 of [floor[0], floor[floor.length - 1]]) {
        const seen = new Set<number>();
        const stack = [[x0, cellar]];
        let highest = 0;
        while (stack.length) {
          const [x, y] = stack.pop()!;
          if (seen.has(y * g.sizeX + x)) continue;
          seen.add(y * g.sizeX + x);
          highest = Math.max(highest, y);
          for (const way of [-1, 1]) {
            for (let ny = y - 12; ny <= y + 2; ny++) if (ny > water && open(x + way, ny)) stack.push([x + way, ny]);
            for (let k = 1; k <= 6 && [1, 2, 3, 4].every((h) => !g.isSolid(x + way * k, y + h, Z)); k++) {
              if (open(x + way * k, y)) stack.push([x + way * k, y]);
            }
          }
        }
        expect(highest, label).toBeGreaterThanOrEqual(cellar + rise);
      }
    }
  });

  it('the grotto is one closed cave that no blast can open', () => {
    for (const size of SIZES) for (const seed of SEEDS) {
      const { grid: g, label } = make('grotto', size, seed);
      expect(g.roofed, label).toBe(true);
    }
    const { grid: g } = make('grotto', 'small', 'style-0');
    for (let x = 0; x < g.sizeX; x += 4) g.carveCrater({ x, y: g.sizeY - 2, z: g.planeZ }, 9);
    for (let y = 0; y < g.sizeY; y += 4) for (const x of [1, g.sizeX - 2]) g.carveCrater({ x, y, z: g.planeZ }, 9);
    expect(g.roofed).toBe(true);
    for (let y = 0; y < g.sizeY; y++) for (const x of [0, g.sizeX - 1]) expect(g.isSolid(x, y, Z)).toBe(true);
  });
});

const team = (name: string): TeamConfig => ({ name, color: '#f00', isCpu: false, cpuDifficulty: 'normal', nations: ['usa', 'usa', 'usa', 'usa'] });
const match = (over: Partial<MatchConfig> = {}, grid?: VoxelGrid) => new MatchEngine({
  seed: 'inside', preset: 'shattered_archipelago', biome: 'temperate', mapSize: 'small', gameMode: 'side', stripStyle: 'grotto',
  turnSeconds: 45, suddenDeathRound: 0, suddenDeathOneHp: false, crateIntervalTurns: 0, teams: [team('A'), team('B')], ...over,
}, grid);
const sky = [...SKY_WEAPONS];

describe('an inside map', () => {
  it('has no weapons from the sky, whatever the rules give', () => {
    const over = { superWeapons: 'full' as never, ammo: { airstrike: 3, napalm_strike: -1, bomb_500kg: 2 } };
    for (const t of match(over).teams) for (const id of sky) expect(t.ammo[id], id).toBe(0);
    expect(match({ ...over, stripStyle: 'cavern' }).teams[0].ammo.airstrike).toBe(3);
  });

  it('starts every ball in the cave', () => {
    for (const seed of SEEDS) for (const sea of ['normal', 'deep'] as const) {
      const e = match({ seed, sea });
      expect(e.grid.roofed, seed).toBe(true);
      expect(seaOf(e.config)).toBe(sea);
      for (const u of e.units) {
        expect(u.pos.y).toBeGreaterThan(e.waterLevel);
        expect(u.pos.y).toBeLessThan(e.grid.sizeY - 6);
      }
    }
  });

  it('lowers its crates from the roof onto a cave floor, and none holds a sky weapon', () => {
    const e = match({ superWeapons: 'crates' });
    const inner = e as unknown as { spawnParachuteCrate(): boolean; stepCrateDrop(dt: number): void; phaseTimer: number };
    const g = e.grid;
    for (let i = 0; i < 300; i++) {
      expect(inner.spawnParachuteCrate()).toBe(true);
      const c = e.crates.pop()!;
      if (c.weaponId) expect(sky).not.toContain(c.weaponId);
      if (i % 10) continue;
      expect(g.isSolid(c.pos.x, c.pos.y, Z)).toBe(false);
      const floor = g.floorBelow(c.pos.x, c.pos.y, Z);
      e.crates.push(c);
      inner.phaseTimer = 2.5;
      for (let k = 0; k < 200 && c.parachuting; k++) inner.stepCrateDrop(1 / 60);
      expect(Math.abs(c.pos.y - floor - 1.85)).toBeLessThan(0.3);
      e.crates.length = 0;
    }
  });

  it('stays an inside map when it is a saved one', () => {
    const { grid } = make('grotto', 'small', 'style-3');
    const e = match({ customWaterLevel: 6, ammo: { airstrike: 5 } }, grid);
    expect(e.grid).toBe(grid);
    expect(e.teams[0].ammo.airstrike).toBe(0);
  });
});

it('getSurfaceY sees past a roof, but not on a 3D map', () => {
  for (const strip of [true, false]) {
    const g = new VoxelGrid(16, 32, 8, { strip });
    for (let z = 0; z < 8; z++) for (let x = 0; x < 16; x++) {
      for (let y = 0; y < 32; y++) if (y < 5 || y > 25 || x === 9) g.set(x, y, z, M.ROCK);
    }
    expect(g.roofed).toBe(strip);
    expect(g.getSurfaceY(3, 4)).toBe(strip ? 4 : 31);
    expect(g.getSurfaceY(9, 4)).toBe(31); // a wall from bottom to top
  }
});
