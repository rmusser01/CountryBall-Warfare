import { describe, expect, it } from 'vitest';
import { spawnParachuteCrate } from '../../src/sim/game/engine/Items';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import type { MatchConfig, TeamConfig } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

const team = (name: string): TeamConfig => ({
  name,
  color: '#f00',
  isCpu: false,
  cpuDifficulty: 'normal',
  nations: ['usa', 'usa'],
});

const cfg = (over: Partial<MatchConfig>): MatchConfig => ({
  seed: 'sv-1',
  preset: 'shattered_archipelago',
  biome: 'temperate',
  mapSize: 'medium',
  turnSeconds: 45,
  suddenDeathRound: 0,
  suddenDeathOneHp: false,
  crateIntervalTurns: 0,
  teams: [team('A'), team('B')],
  ...over,
});

const fnv = (data: Uint8Array, extra: number[]): string => {
  let h = 2166136261;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 16777619) >>> 0;
  for (const v of extra) h = Math.imul(h ^ Math.round(v * 1000), 16777619) >>> 0;
  return h.toString(16);
};

const fingerprint = (c: MatchConfig): string => {
  const e = new MatchEngine(c);
  return fnv(
    e.grid.rawData(),
    e.units.flatMap((u) => [u.pos.x, u.pos.y, u.pos.z]),
  );
};

// Recorded with 3D structures on (TASK-31) and, for classic, balls starting inland;
// a change here means seeds build different maps or start balls elsewhere
describe('Classic and Forts are unchanged', () => {
  it('classic seeds', () => {
    const got = ['a', 'b'].map((s) => fingerprint(cfg({ seed: s, mapSize: 'small' })));
    expect(got).toEqual(['ebe03c91', 'c88d7e7b']);
  });
  it('forts seeds', () => {
    const got = ['a', 'b'].map((s) => fingerprint(cfg({ seed: s, gameMode: 'forts', mapSize: 'small' })));
    expect(got).toEqual(['503a1571', '1015f831']);
  });
});

const side = (over: Partial<MatchConfig> = {}) => cfg({ gameMode: 'side', ...over });

describe('Side View match', () => {
  it('builds a strip with every unit on the plane', () => {
    const e = new MatchEngine(side());
    expect(e.grid.strip).toBe(true);
    expect([e.grid.sizeX, e.grid.sizeY, e.grid.sizeZ]).toEqual([256, 80, 8]);
    expect(e.stripStyle).not.toBeNull();
    for (const u of e.units) expect(Math.abs(u.pos.z - e.grid.planeZ)).toBeLessThan(1e-9);
  });

  it('ignores a passed non-strip grid', () => {
    const e = new MatchEngine(side(), new VoxelGrid(64, 32, 64));
    expect(e.grid.strip).toBe(true);
    expect(e.grid.sizeX).toBe(256);
  });

  it('same seed and style give the same strip', () => {
    const a = new MatchEngine(side({ stripStyle: 'cavern' }));
    const b = new MatchEngine(side({ stripStyle: 'cavern' }));
    expect(a.stripStyle).toBe('cavern');
    expect(fnv(a.grid.rawData(), [])).toBe(fnv(b.grid.rawData(), []));
  });

  it('wind blows along x with the same mean strength as 3D', () => {
    const roll = (e: MatchEngine) => {
      const out: MatchEngine['wind'][] = [];
      for (let i = 0; i < 200; i++) {
        (e as unknown as { rollWind(): void }).rollWind();
        out.push({ ...e.wind });
      }
      return out;
    };
    const s = roll(new MatchEngine(side()));
    const c = roll(new MatchEngine(cfg({ mapSize: 'small' })));
    for (const w of s) {
      expect(w.z).toBe(0);
      expect(Math.abs(w.x)).toBeLessThanOrEqual(10);
      expect(Math.abs(w.x - Math.cos(w.angle) * w.strength)).toBeLessThan(1e-9);
    }
    expect(s.some((w) => w.x < 0)).toBe(true);
    expect(s.some((w) => w.x > 0)).toBe(true);
    const mean = (a: number[]) => a.reduce((t, v) => t + v, 0) / a.length;
    const ms = mean(s.map((w) => Math.abs(w.x)));
    const mc = mean(c.map((w) => w.strength));
    expect(Math.abs(ms - mc) / mc).toBeLessThan(0.15);
  });

  it('crates start in open sky and land on a floor (cavern)', () => {
    const e = new MatchEngine(side({ stripStyle: 'cavern' }));
    const g = e.grid;
    for (let i = 0; i < 30; i++) {
      expect(spawnParachuteCrate(e)).toBe(true);
      const c = e.crates[e.crates.length - 1];
      const x = Math.floor(c.pos.x);
      expect(g.isSolid(x, Math.floor(c.pos.y), g.planeZ)).toBe(false);
      const floor = g.floorBelow(x, Math.floor(c.pos.y), g.planeZ);
      expect(floor).toBeGreaterThanOrEqual(0);
      expect(floor).toBe(g.getSurfaceY(x, g.planeZ));
    }
  });
});
