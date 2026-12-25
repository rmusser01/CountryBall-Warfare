/**
 * The "Rope Anchors" setting for Side View strips: adds small floating rocks until every stretch of
 * walkable ground has a block to rope to.
 */
import { UNIT_COLLISION_RADIUS, VoxelMaterial, type Vec3 } from '../game/Types';
import type { Rng } from '../game/HazardSystem';
import { ROPE_REACH } from '../physics/RopePhysics';
import { raycastVoxels } from '../physics/VoxelRaycast';
import { STRIP_SEA_MARGIN } from './StripGenerator';
import { floatingProfile, stampProfile, type PlacedStructure, type Profile2D } from './Structures';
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
