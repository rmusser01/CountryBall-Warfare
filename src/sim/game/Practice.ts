import { UNLIMITED } from './Rules';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import { standingSpots } from '../voxel/SpawnValidator';
import { RANGE_STYLES, resolveStripStyle } from '../voxel/StripGenerator';
import type { MatchConfig, Vec3 } from './Types';
import { WEAPON_ORDER } from './Weapons';

/** Short, medium and long: how far each practice target stands from your ball, in blocks. */
export const RANGES = [12, 26, 44];

/**
 * Where you stand, then a target at each range, all off toward +x. Empty when the ground can't
 * hold them, so the usual spawns stay.
 */
export function rangeSpots(grid: VoxelGrid, waterLevel: number): Vec3[] {
  let free = standingSpots(grid, waterLevel);
  const take = (cost: (s: Vec3) => number): Vec3 | undefined => {
    const best = free.reduce<Vec3 | undefined>((a, b) => (!a || cost(b) < cost(a) ? b : a), undefined);
    if (best) free = free.filter((s) => Math.hypot(s.x - best.x, s.z - best.z) > 3);
    return best;
  };
  const me = take((s) => Math.hypot(s.x - grid.sizeX * 0.3, grid.strip ? 0 : s.z - grid.sizeZ / 2) + s.y); // low ground, not a perch
  if (!me) return [];
  const targets = RANGES.map((range) =>
    take((s) =>
      Math.abs(Math.hypot(s.x - me.x, s.z - me.z) - range) +
      0.3 * Math.abs(s.z - me.z) +
      Math.abs(s.y - me.y) +
      (s.x > me.x ? 0 : 1000)),
  );
  return targets.every((t) => t !== undefined) ? [me, ...(targets as Vec3[])] : [];
}

/**
 * A place to learn shots: one ball of yours, three targets that never fight back, every weapon
 * without limit, no clock and no wind until you set some.
 */
export function practiceConfig(seed: string, mode: 'classic' | 'side'): MatchConfig {
  return {
    seed,
    practice: true,
    gameMode: mode,
    preset: 'shattered_archipelago',
    biome: 'temperate',
    mapSize: 'small',
    ...(mode === 'side' ? { stripStyle: resolveStripStyle('random', seed, RANGE_STYLES), ropeAnchors: true } : {}),
    turnSeconds: 45, // never counts down
    retreatSeconds: 0,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar: false,
    ammo: Object.fromEntries(WEAPON_ORDER.map((id) => [id, UNLIMITED])),
    teams: [
      { name: 'You', color: '#e63946', isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
      {
        name: 'Targets',
        color: '#3a86ff',
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['germany', 'france', 'japan'],
      },
    ],
  };
}
