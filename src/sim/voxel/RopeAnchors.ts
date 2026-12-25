/**
 * The "Rope Anchors" setting: adds small floating rocks until every stretch of walkable ground has
 * a block to rope to. Side View strips first, 3D maps below.
 */
import { UNIT_COLLISION_RADIUS, VoxelMaterial, type Vec3 } from '../game/Types';
import type { Rng } from '../game/HazardSystem';
import { ROPE_REACH } from '../physics/RopePhysics';
import { raycastVoxels } from '../physics/VoxelRaycast';
import { STRIP_SEA_MARGIN } from './StripGenerator';
import { floatingProfile, stampProfile, type PlacedStructure, type Profile2D } from './Structures';
import { revolve, type Shape3D, type Structure3D } from './Structures3D';
import type { VoxelGrid } from './VoxelGrid';

/** A block closer than this is no hold. */
const MIN_HOLD_DISTANCE = 3;
const MIN_ELEVATION_DEG = 30;
const RAY_STEP_DEG = 2.5;
/** Ground this close to the map's top needs no anchor. */
const EXEMPT_ROWS_BELOW_TOP = 20;
const EMPTY_TOP_ROWS = 3;
const MIN_ROCK_WIDTH = 5;
const MAX_ROCK_WIDTH = 7;
/** Share of the strip's columns the added rocks may cover. */
const MAX_COVER = 0.2;
/** Random rocks tried for a spot, `up` rows above it and at most `aside` columns to either side. */
const RANDOM = { tries: 60, minUp: 10, maxUp: 24, aside: 14, clearBelow: 8 };
/** The fallback: every position in a wider box, sea margins included, with the smallest rock. */
const SCAN = { minUp: 4, maxUp: 24, aside: 22, clearBelow: 4 };

/** A walkable place: column `x`, with its ground's top at height `y`. */
interface Spot {
  x: number;
  y: number;
}

interface Rock {
  profile: Profile2D;
  x0: number;
  y0: number;
}

/** Unit vectors on the strip plane from MIN_ELEVATION_DEG up to straight up, both sides. */
const RAYS: Vec3[] = [];
for (let deg = MIN_ELEVATION_DEG; deg <= 90; deg += RAY_STEP_DEG) {
  const rad = (deg * Math.PI) / 180;
  RAYS.push({ x: Math.cos(rad), y: Math.sin(rad), z: 0 });
  if (deg < 90) RAYS.push({ x: -Math.cos(rad), y: Math.sin(rad), z: 0 });
}
/** A rock's centre must be a little steeper than the lowest ray, so that rays really meet it. */
const MIN_AIM_SINE = Math.sin((MIN_ELEVATION_DEG * Math.PI) / 180) + 0.02;

const ballCentre = (grid: VoxelGrid, s: Spot): Vec3 => ({ x: s.x + 0.5, y: s.y + UNIT_COLLISION_RADIUS, z: grid.planeZ });

/** False when some ray finds a hold, and also when every ray hits too close (a low tunnel: exempt). */
function isOutOfReach(grid: VoxelGrid, spot: Spot): boolean {
  const from = ballCentre(grid, spot);
  let anyFree = false;
  for (const dir of RAYS) {
    const ray = raycastVoxels(grid, from, dir, ROPE_REACH);
    if (!ray.hit) anyFree = true;
    else if (ray.distance >= MIN_HOLD_DISTANCE) return false;
  }
  return anyFree;
}

/** Whether the block at `(x, y)` is the map's own land, not part of a structure or an added rock. */
type IsLand = (x: number, y: number) => boolean;

/** Dry walkable land between the sea margins that has no block to rope to. The tops of everything else are exempt. */
export function groundWithoutAnchor(grid: VoxelGrid, waterLevel: number, isLand: IsLand): Spot[] {
  const z = Math.floor(grid.planeZ);
  const out: Spot[] = [];
  for (let x = STRIP_SEA_MARGIN; x < grid.sizeX - STRIP_SEA_MARGIN; x++)
    for (let y = Math.max(1, Math.ceil(waterLevel)); y < grid.sizeY - EXEMPT_ROWS_BELOW_TOP; y++) {
      const walkable = grid.isSolid(x, y - 1, z) && !grid.isSolid(x, y, z) && !grid.isSolid(x, y + 1, z);
      if (walkable && isLand(x, y - 1) && isOutOfReach(grid, { x, y })) out.push({ x, y });
    }
  return out;
}

/** Whether a rope from `spot` aimed at the rock's centre would get there. */
function serves(grid: VoxelGrid, { profile, x0, y0 }: Rock, spot: Spot): boolean {
  const from = ballCentre(grid, spot);
  const dir = { x: x0 + profile.width / 2 - from.x, y: y0 + profile.height / 2 - from.y, z: 0 };
  const distance = Math.hypot(dir.x, dir.y);
  if (distance > ROPE_REACH - 1 || dir.y < distance * MIN_AIM_SINE) return false;
  return !raycastVoxels(grid, from, dir, distance - profile.width / 2 - 0.5).hit;
}

/**
 * Adds floating rocks (5 to 7 wide) until no ground is left out of reach, or nothing more fits.
 * Marks their columns in `grid.structureColumns`, so spawns avoid them. Returns the rocks.
 */
export function addRopeAnchors(
  grid: VoxelGrid,
  rng: Rng,
  waterLevel: number,
  isLand: IsLand,
): PlacedStructure[] {
  const z = Math.floor(grid.planeZ);
  const rocks: PlacedStructure[] = [];
  const covered = new Set<number>();
  const maxCovered = Math.floor(grid.sizeX * MAX_COVER);
  const randomInt = (lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));

  const betweenMargins = ({ profile, x0 }: Rock) =>
    x0 >= STRIP_SEA_MARGIN && x0 + profile.width <= grid.sizeX - STRIP_SEA_MARGIN;

  /** On the map and under the top rows, touching nothing, and within the cover limit. */
  const fits = ({ profile: { width, height }, x0, y0 }: Rock, clearBelow: number): boolean => {
    if (x0 < 0 || x0 + width > grid.sizeX) return false;
    if (y0 + height > grid.sizeY - EMPTY_TOP_ROWS) return false;
    let newColumns = 0;
    for (let x = x0; x < x0 + width; x++) if (!covered.has(x)) newColumns++;
    if (covered.size + newColumns > maxCovered) return false;
    // Not so close under an earlier rock that it loses its clear rows.
    if (rocks.some((r) => x0 <= r.x0 + r.width && x0 + width >= r.x0 && y0 < r.y0 && y0 + height + SCAN.clearBelow > r.y0))
      return false;
    for (let x = x0 - 1; x <= x0 + width; x++)
      for (let y = y0 - clearBelow; y <= y0 + height; y++) if (grid.isSolid(x, y, z)) return false;
    return true;
  };

  /** Of some random rocks that fit and serve `target`, the one serving the most ground in `pending`. */
  const randomRock = (target: Spot, pending: readonly Spot[]): Rock | undefined => {
    let best: Rock | undefined;
    let bestCount = 0;
    for (let i = 0; i < RANDOM.tries; i++) {
      const profile = floatingProfile(rng, randomInt(MIN_ROCK_WIDTH, MAX_ROCK_WIDTH));
      const x0 = target.x + randomInt(-RANDOM.aside, RANDOM.aside) - Math.floor(profile.width / 2);
      const rock = { profile, x0, y0: target.y + randomInt(RANDOM.minUp, RANDOM.maxUp) };
      if (!betweenMargins(rock) || !fits(rock, RANDOM.clearBelow) || !serves(grid, rock, target)) continue;
      const count = pending.filter((s) => serves(grid, rock, s)).length;
      if (count > bestCount) [best, bestCount] = [rock, count];
    }
    return best;
  };

  /** Whether the rock, once there, would give `spot` a hold by the real rays. Leaves the grid as it was. */
  const wouldHold = ({ profile, x0, y0 }: Rock, spot: Spot): boolean => {
    stampProfile(grid, profile, x0, y0);
    const holds = !isOutOfReach(grid, spot);
    // `fits` saw only air there, so clearing the profile's cells restores the grid.
    for (let y = 0; y < profile.height; y++)
      for (let x = 0; x < profile.width; x++)
        if (profile.cells[y * profile.width + x]) grid.set(x0 + x, y0 + y, z, VoxelMaterial.AIR);
    return holds;
  };

  /**
   * The lowest, leftmost position where the smallest rock fits and holds `target`, between the margins if any does.
   * Only then over a sea margin: land at the ends of the strip has nothing else in reach.
   */
  const scannedRock = (target: Spot): Rock | undefined => {
    const profile = floatingProfile(rng, MIN_ROCK_WIDTH);
    let overSea: Rock | undefined;
    for (let up = SCAN.minUp; up <= SCAN.maxUp; up++)
      for (let aside = -SCAN.aside; aside <= SCAN.aside; aside++) {
        const rock = { profile, x0: target.x + aside - Math.floor(profile.width / 2), y0: target.y + up };
        const overLand = betweenMargins(rock);
        if ((!overLand && overSea) || !fits(rock, SCAN.clearBelow) || !wouldHold(rock, target)) continue;
        if (overLand) return rock;
        overSea = rock;
      }
    return overSea;
  };

  let pending = groundWithoutAnchor(grid, waterLevel, isLand);
  while (pending.length > 0) {
    const rock = randomRock(pending[0], pending) ?? scannedRock(pending[0]);
    if (!rock) {
      pending = pending.slice(1); // nothing fits here: groundWithoutAnchor will still report it
      continue;
    }
    const { profile, x0, y0 } = rock;
    stampProfile(grid, profile, x0, y0);
    rocks.push({ kind: 'floating', x0, y0, width: profile.width, height: profile.height });
    for (let x = x0; x < x0 + profile.width; x++) covered.add(x);
    pending = pending.filter((s) => isOutOfReach(grid, s));
  }
  const marks = (grid.structureColumns ??= new Uint8Array(grid.sizeX * grid.sizeZ));
  for (const x of covered) for (let row = 0; row < grid.sizeZ; row++) marks[row * grid.sizeX + x] = 1;
  return rocks;
}

/** 3D: aims from straight up down to the lowest that counts, all the way round. */
const FAN: Vec3[] = [{ x: 0, y: 1, z: 0 }];
for (let deg = 80; deg >= MIN_ELEVATION_DEG; deg -= 10) {
  const up = Math.sin((deg * Math.PI) / 180);
  const out = Math.cos((deg * Math.PI) / 180);
  for (let turn = 0; turn < 360; turn += 15) {
    const rad = (turn * Math.PI) / 180;
    FAN.push({ x: Math.sin(rad) * out, y: up, z: Math.cos(rad) * out });
  }
}
/** How high over the ground a rock is tried, and how far to the side; ahead of the scan first. */
const HEIGHTS = [12, 16, 8, 20, 24, 5];
const ASIDE: [number, number][] = [[6, 10], [0, 10], [10, 0], [0, 0], [-8, 8], [10, -6], [-10, 0], [0, -10], [-8, -8]];
// Then rings further out, for ground beside a fort's keep, where nothing may hang overhead.
for (const r of [16, 21, 25])
  for (let i = 0; i < 16; i++)
    ASIDE.push([Math.round(r * Math.cos((i * Math.PI) / 8)), Math.round(r * Math.sin((i * Math.PI) / 8))]);

/**
 * The 3D counterpart of `addRopeAnchors`: every dry column top gets something to rope to, except
 * ground too near the map's top and the tops of structures. Marks the rocks' columns in
 * `grid.structureColumns`, so spawns avoid them.
 */
export function addRopeAnchors3D(
  grid: VoxelGrid,
  rng: Rng,
  opts: {
    waterLevel: number;
    keepClear?: (x: number, z: number) => boolean;
    /** Mirrored arenas: every rock gets its copy across the middle. */
    mirrorX?: boolean;
  },
): Structure3D[] {
  const { sizeX, sizeY, sizeZ } = grid;
  const { waterLevel, keepClear, mirrorX } = opts;
  const covered = (grid.structureColumns ??= new Uint8Array(sizeX * sizeZ));
  const rocks: Structure3D[] = [];

  let pending: Vec3[] = [];
  for (let z = 0; z < sizeZ; z++)
    for (let x = 0; x < sizeX; x++) {
      const y = grid.getSurfaceY(x, z) + 1;
      if (y >= Math.max(1, waterLevel) && y < sizeY - EXEMPT_ROWS_BELOW_TOP && !covered[z * sizeX + x])
        pending.push({ x: x + 0.5, y: y + UNIT_COLLISION_RADIUS, z: z + 0.5 });
    }

  // Nothing is solid above this, so no ray need climb past it.
  let ceiling = 0;
  for (let z = 0; z < sizeZ; z++) for (let x = 0; x < sizeX; x++) ceiling = Math.max(ceiling, grid.getSurfaceY(x, z) + 1);

  const holds = (from: Vec3, dir: Vec3, reach: number): boolean => {
    const rise = dir.y / Math.hypot(dir.x, dir.y, dir.z);
    const ray = raycastVoxels(grid, from, dir, Math.min(reach, (ceiling - from.y) / rise));
    return ray.hit && ray.distance >= MIN_HOLD_DISTANCE;
  };

  /** Air around it and four rows under it, on the map, and off anything that must stay clear. */
  const fits = (s: Shape3D, x0: number, y0: number, z0: number): boolean => {
    if (x0 < 1 || z0 < 1 || x0 + s.w >= sizeX || z0 + s.d >= sizeZ || y0 + s.h > sizeY - 2) return false;
    for (let z = z0 - 1; z <= z0 + s.d; z++)
      for (let x = x0 - 1; x <= x0 + s.w; x++) {
        const under = x >= x0 && x < x0 + s.w && z >= z0 && z < z0 + s.d;
        if (under && keepClear?.(x, z)) return false;
        for (let y = y0 - SCAN.clearBelow; y <= y0 + s.h; y++) if (grid.isSolid(x, y, z)) return false;
      }
    return true;
  };

  /** Stamps a rock near `spot` and returns where it went (two places when mirrored). */
  const placeNear = (spot: Vec3, width: number): Structure3D[] => {
    const s = revolve(floatingProfile(rng, width));
    for (const up of HEIGHTS)
      for (const [dx, dz] of ASIDE) {
        let x0 = Math.floor(spot.x) + dx - (s.w >> 1);
        const z0 = Math.floor(spot.z) + dz - (s.d >> 1);
        const y0 = Math.floor(spot.y) + up;
        const straddles = mirrorX && x0 <= sizeX / 2 && x0 + s.w >= sizeX / 2;
        if (straddles && s.w % 2) continue; // an odd one cannot be its own mirror image
        if (straddles) x0 = (sizeX - s.w) / 2;
        const sides = mirrorX && !straddles ? [x0, sizeX - x0 - s.w] : [x0];
        const centre = (left: number) => ({ x: left + s.w / 2 - spot.x, y: y0 + s.h / 2 - spot.y, z: z0 + s.d / 2 - spot.z });
        const serving = sides.some((left) => {
          const to = centre(left);
          const distance = Math.hypot(to.x, to.y, to.z);
          return distance < ROPE_REACH - 1 && to.y >= distance * MIN_AIM_SINE;
        });
        if (!serving || !sides.every((left) => fits(s, left, y0, z0))) continue;
        ceiling = Math.max(ceiling, y0 + s.h);
        return sides.map((left) => {
          for (let y = 0; y < s.h; y++)
            for (let z = 0; z < s.d; z++)
              for (let x = 0; x < s.w; x++) {
                const material = s.cells[(y * s.d + z) * s.w + x];
                if (!material) continue;
                grid.set(left + x, y0 + y, z0 + z, material);
                covered[(z0 + z) * sizeX + left + x] = 1;
              }
          return { kind: 'floating', x0: left, y0, z0, w: s.w, h: s.h, d: s.d };
        });
      }
    return [];
  };

  /** Whether an aim at the rock's middle sticks to something. */
  const serves = (r: Structure3D, from: Vec3): boolean => {
    const to = { x: r.x0 + r.w / 2 - from.x, y: r.y0 + r.h / 2 - from.y, z: r.z0 + r.d / 2 - from.z };
    const distance = Math.hypot(to.x, to.y, to.z);
    return distance < ROPE_REACH - 1 && to.y >= distance * MIN_AIM_SINE && holds(from, to, distance);
  };

  for (let next = 0; next < pending.length; next++) {
    const spot = pending[next];
    if (FAN.some((dir) => holds(spot, dir, ROPE_REACH))) continue;
    // Even widths when mirrored, so a rock straddling the middle is its own copy. A smaller one if need be.
    let added = placeNear(spot, mirrorX ? 6 : MIN_ROCK_WIDTH + Math.floor(rng() * 3));
    if (added.length === 0) added = placeNear(spot, MIN_ROCK_WIDTH);
    if (added.length === 0) continue; // nothing fits above here
    rocks.push(...added);
    // One ray each settles most of the ground still waiting, before any of it needs the whole fan.
    pending = pending.slice(next + 1).filter((p) => !added.some((r) => serves(r, p)));
    next = -1;
  }
  return rocks;
}
