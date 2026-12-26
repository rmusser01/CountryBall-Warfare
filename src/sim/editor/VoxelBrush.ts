import { Vec3, VoxelMaterial } from '../game/Types';
import { VoxelGrid } from '../voxel/VoxelGrid';

export type EditorToolId =
  | 'add'
  | 'carve'
  | 'tunnel'
  | 'paint'
  | 'raise'
  | 'lower'
  | 'smooth'
  | 'flatten'
  | 'spawn'
  | 'fort_keep'
  | 'fort_slot'
  | 'fort_bridge'
  | 'box'
  | 'objects'
  | 'move';
/** They share key 5, in this order, and work on the ground's height while the button is held. */
export const HILL_TOOLS: readonly EditorToolId[] = ['raise', 'lower', 'smooth'];
export const isHillTool = (tool: EditorToolId): boolean => HILL_TOOLS.includes(tool);

export type BrushShape = 'sphere' | 'cube' | 'cylinder';
export type TunnelMode = 'level' | 'free';

export interface BrushDabParams {
  tool: Exclude<EditorToolId, 'spawn' | 'fort_keep' | 'fort_slot' | 'fort_bridge' | 'box' | 'objects' | 'move'>;
  shape: BrushShape;
  material: VoxelMaterial;
  radius: number;
  center: Vec3;
  hitNormal: Vec3;
  cameraDir: Vec3;
  autoGrass: boolean;
  tunnelMode: TunnelMode;
  flattenTargetY?: number;
  /** Raise, Lower and Smooth: the part blocks each column has still to move. Kept for the whole stroke. */
  lift?: Map<number, number>;
}

export type VoxelChangeRecorder = (
  idx: number,
  before: VoxelMaterial,
  after: VoxelMaterial,
) => void;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampInt(v: number, lo: number, hi: number): number {
  const n = Math.floor(v);
  return n < lo ? lo : n > hi ? hi : n;
}

function voxelIndex(grid: VoxelGrid, x: number, y: number, z: number): number {
  return (y * grid.sizeZ + z) * grid.sizeX + x;
}

/**
 * Tests whether a voxel-center offset `(dx, dy, dz)` falls inside the brush shape of `radius`.
 */
export function isInsideShape(
  dx: number,
  dy: number,
  dz: number,
  radius: number,
  shape: BrushShape,
): boolean {
  switch (shape) {
    case 'sphere':
      return dx * dx + dy * dy + dz * dz <= radius * radius;
    case 'cube':
      return Math.abs(dx) <= radius && Math.abs(dy) <= radius && Math.abs(dz) <= radius;
    case 'cylinder':
      return dx * dx + dz * dz <= radius * radius && Math.abs(dy) <= radius;
  }
}

function isInsideHorizontalFootprint(
  dx: number,
  dz: number,
  radius: number,
  shape: BrushShape,
): boolean {
  if (shape === 'cube') {
    return Math.abs(dx) <= radius && Math.abs(dz) <= radius;
  }
  return dx * dx + dz * dz <= radius * radius;
}

function writeClampedVoxel(
  grid: VoxelGrid,
  x: number,
  y: number,
  z: number,
  after: VoxelMaterial,
  record: VoxelChangeRecorder,
): boolean {
  if (
    x < 1 ||
    x > grid.sizeX - 2 ||
    y < 1 ||
    y > grid.sizeY - 3 ||
    z < 1 ||
    z > grid.sizeZ - 2
  ) {
    return false;
  }

  const before = grid.get(x, y, z);
  if (before === after || before === VoxelMaterial.BEDROCK) {
    return false;
  }

  grid.set(x, y, z, after);
  record(voxelIndex(grid, x, y, z), before, after);
  return true;
}

function cleanBuriedGrass(
  grid: VoxelGrid,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  record: VoxelChangeRecorder,
): number {
  const yLo = Math.max(1, minY - 1);
  const yHi = Math.min(grid.sizeY - 3, maxY);
  let changed = 0;

  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      for (let y = yLo; y <= yHi; y++) {
        if (grid.get(x, y, z) === VoxelMaterial.GRASS && grid.isSolid(x, y + 1, z)) {
          if (writeClampedVoxel(grid, x, y, z, VoxelMaterial.DIRT, record)) {
            changed++;
          }
        }
      }
    }
  }

  return changed;
}

function resolveTunnelDirection(
  cameraDir: Vec3,
  hitNormal: Vec3,
  tunnelMode: TunnelMode,
): Vec3 {
  if (tunnelMode === 'level') {
    const camLen = Math.hypot(cameraDir.x, cameraDir.z);
    if (camLen > 1e-5) {
      return { x: cameraDir.x / camLen, y: 0, z: cameraDir.z / camLen };
    }
    const normLen = Math.hypot(-hitNormal.x, -hitNormal.z);
    if (normLen > 1e-5) {
      return { x: -hitNormal.x / normLen, y: 0, z: -hitNormal.z / normLen };
    }
    return { x: 1, y: 0, z: 0 };
  }

  const camLen = Math.hypot(cameraDir.x, cameraDir.y, cameraDir.z);
  if (camLen > 1e-5) {
    return { x: cameraDir.x / camLen, y: cameraDir.y / camLen, z: cameraDir.z / camLen };
  }
  const normLen = Math.hypot(-hitNormal.x, -hitNormal.y, -hitNormal.z);
  if (normLen > 1e-5) {
    return { x: -hitNormal.x / normLen, y: -hitNormal.y / normLen, z: -hitNormal.z / normLen };
  }
  return { x: 0, y: -1, z: 0 };
}

function applyAdd(
  grid: VoxelGrid,
  params: BrushDabParams,
  record: VoxelChangeRecorder,
): number {
  const { center, radius, shape, material, autoGrass } = params;
  if (material === VoxelMaterial.AIR || material === VoxelMaterial.BEDROCK) {
    return 0;
  }

  const minX = clampInt(center.x - radius, 1, grid.sizeX - 2);
  const maxX = clampInt(Math.ceil(center.x + radius), 1, grid.sizeX - 2);
  const minY = clampInt(center.y - radius, 1, grid.sizeY - 3);
  const maxY = clampInt(Math.ceil(center.y + radius), 1, grid.sizeY - 3);
  const [minZ, maxZ] = footprintZ(grid, center, radius);

  const smartGrass = autoGrass && material === VoxelMaterial.GRASS;
  let changed = 0;

  for (let z = minZ; z <= maxZ; z++) {
    const dz = grid.strip ? 0 : z + 0.5 - center.z;
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - center.x;
      let depth = grid.isSolid(x, maxY + 1, z) ? 1 : 0;

      for (let y = maxY; y >= minY; y--) {
        const dy = y + 0.5 - center.y;
        const alreadySolid = grid.isSolid(x, y, z);

        if (!isInsideShape(dx, dy, dz, radius, shape)) {
          depth = alreadySolid ? Math.max(1, depth + 1) : 0;
          continue;
        }

        if (alreadySolid) {
          depth = Math.max(1, depth + 1);
          continue;
        }

        let placedMat = material;
        if (smartGrass) {
          const exposedTop = !grid.isSolid(x, y + 1, z);
          if (exposedTop) {
            placedMat = VoxelMaterial.GRASS;
            depth = 1;
          } else {
            placedMat = depth <= 3 ? VoxelMaterial.DIRT : VoxelMaterial.ROCK;
            depth++;
          }
        } else {
          depth++;
        }

        if (writeClampedVoxel(grid, x, y, z, placedMat, record)) {
          changed++;
        }
      }
    }
  }

  if (autoGrass) {
    changed += cleanBuriedGrass(grid, minX, maxX, minY, maxY, minZ, maxZ, record);
  }

  return changed;
}

function applyCarve(
  grid: VoxelGrid,
  params: BrushDabParams,
  record: VoxelChangeRecorder,
): number {
  const { center, radius, shape } = params;
  const minX = clampInt(center.x - radius, 1, grid.sizeX - 2);
  const maxX = clampInt(Math.ceil(center.x + radius), 1, grid.sizeX - 2);
  const minY = clampInt(center.y - radius, 1, grid.sizeY - 3);
  const maxY = clampInt(Math.ceil(center.y + radius), 1, grid.sizeY - 3);
  const [minZ, maxZ] = footprintZ(grid, center, radius);

  let changed = 0;
  for (let y = minY; y <= maxY; y++) {
    const dy = y + 0.5 - center.y;
    for (let z = minZ; z <= maxZ; z++) {
      const dz = grid.strip ? 0 : z + 0.5 - center.z;
      for (let x = minX; x <= maxX; x++) {
        const dx = x + 0.5 - center.x;
        if (!isInsideShape(dx, dy, dz, radius, shape)) continue;
        if (grid.isSolid(x, y, z)) {
          if (writeClampedVoxel(grid, x, y, z, VoxelMaterial.AIR, record)) {
            changed++;
          }
        }
      }
    }
  }

  return changed;
}

function applyTunnel(
  grid: VoxelGrid,
  params: BrushDabParams,
  record: VoxelChangeRecorder,
): number {
  const { center, radius, cameraDir, hitNormal, tunnelMode } = params;
  const dir = resolveTunnelDirection(cameraDir, hitNormal, tunnelMode);
  const length = radius * 2.5;
  const endX = center.x + dir.x * length;
  const endY = center.y + dir.y * length;
  const endZ = center.z + dir.z * length;

  const minX = clampInt(Math.min(center.x, endX) - radius, 1, grid.sizeX - 2);
  const maxX = clampInt(Math.ceil(Math.max(center.x, endX) + radius), 1, grid.sizeX - 2);
  const minY = clampInt(Math.min(center.y, endY) - radius, 1, grid.sizeY - 3);
  const maxY = clampInt(Math.ceil(Math.max(center.y, endY) + radius), 1, grid.sizeY - 3);
  const minZ = clampInt(Math.min(center.z, endZ) - radius, 1, grid.sizeZ - 2);
  const maxZ = clampInt(Math.ceil(Math.max(center.z, endZ) + radius), 1, grid.sizeZ - 2);

  const rSq = radius * radius;
  let changed = 0;

  for (let y = minY; y <= maxY; y++) {
    const py = y + 0.5;
    for (let z = minZ; z <= maxZ; z++) {
      const pz = z + 0.5;
      for (let x = minX; x <= maxX; x++) {
        if (!grid.isSolid(x, y, z)) continue;
        const px = x + 0.5;
        const vx = px - center.x;
        const vy = py - center.y;
        const vz = pz - center.z;
        const t = clamp(vx * dir.x + vy * dir.y + vz * dir.z, 0, length);
        const qx = vx - dir.x * t;
        const qy = vy - dir.y * t;
        const qz = vz - dir.z * t;
        if (qx * qx + qy * qy + qz * qz <= rSq) {
          if (writeClampedVoxel(grid, x, y, z, VoxelMaterial.AIR, record)) {
            changed++;
          }
        }
      }
    }
  }

  return changed;
}

function applyPaint(
  grid: VoxelGrid,
  params: BrushDabParams,
  record: VoxelChangeRecorder,
): number {
  const { center, radius, shape, material } = params;
  if (material === VoxelMaterial.AIR || material === VoxelMaterial.BEDROCK) {
    return 0;
  }

  const minX = clampInt(center.x - radius, 1, grid.sizeX - 2);
  const maxX = clampInt(Math.ceil(center.x + radius), 1, grid.sizeX - 2);
  const minY = clampInt(center.y - radius, 1, grid.sizeY - 3);
  const maxY = clampInt(Math.ceil(center.y + radius), 1, grid.sizeY - 3);
  const [minZ, maxZ] = footprintZ(grid, center, radius);

  let changed = 0;
  for (let y = minY; y <= maxY; y++) {
    const dy = y + 0.5 - center.y;
    for (let z = minZ; z <= maxZ; z++) {
      const dz = grid.strip ? 0 : z + 0.5 - center.z;
      for (let x = minX; x <= maxX; x++) {
        const dx = x + 0.5 - center.x;
        if (!isInsideShape(dx, dy, dz, radius, shape)) continue;
        if (grid.isSolid(x, y, z)) {
          if (writeClampedVoxel(grid, x, y, z, material, record)) {
            changed++;
          }
        }
      }
    }
  }

  return changed;
}

/**
 * Rows a dab covers. A strip needs one, as a write there fills the whole depth: touching a column
 * twice would record it under two indices, and undo would then put back a half-made value.
 */
function footprintZ(grid: VoxelGrid, center: Vec3, radius: number): [number, number] {
  if (grid.strip) return [Math.floor(grid.planeZ), Math.floor(grid.planeZ)];
  return [
    clampInt(center.z - radius, 1, grid.sizeZ - 2),
    clampInt(Math.ceil(center.z + radius), 1, grid.sizeZ - 2),
  ];
}

/** The height Raise and Flatten work from: a column's top in 3D, the ground at `y` on a strip. */
function groundUnder(grid: VoxelGrid, x: number, y: number, z: number): number {
  return grid.strip ? grid.groundAt(x, y, z) : grid.getSurfaceY(x, z);
}

/** How much of a dab reaches a column: a Sphere makes a round hill, the other shapes sheer sides. */
function hillShare(dx: number, dz: number, radius: number, shape: BrushShape): number {
  if (!isInsideHorizontalFootprint(dx, dz, radius, shape)) return 0;
  return shape === 'sphere' ? (1 - (dx * dx + dz * dz) / (radius * radius)) ** 2 : 1;
}

/** Whether a column is due its next whole block. Starting half way there, a first click shows at once. */
function dueBlock(lift: Map<number, number>, column: number, share: number): boolean {
  const before = lift.get(column) ?? 0.5;
  lift.set(column, before + share);
  return Math.floor(before + share) > Math.floor(before);
}

/** Takes a column down to `toY`. Grass, sand and snow stay on top. */
function lowerColumn(
  grid: VoxelGrid,
  x: number,
  z: number,
  fromY: number,
  toY: number,
  record: VoxelChangeRecorder,
): number {
  const cover = grid.get(x, fromY, z);
  let changed = 0;
  for (let y = fromY; y > toY; y--) {
    if (writeClampedVoxel(grid, x, y, z, VoxelMaterial.AIR, record)) changed++;
  }
  const covers = cover === VoxelMaterial.GRASS || cover === VoxelMaterial.SAND || cover === VoxelMaterial.SNOW;
  if (changed > 0 && covers && grid.isSolid(x, toY, z) && writeClampedVoxel(grid, x, toY, z, cover, record)) changed++;
  return changed;
}

function applyLower(grid: VoxelGrid, params: BrushDabParams, record: VoxelChangeRecorder): number {
  const { center, radius, shape, lift = new Map() } = params;
  const minX = clampInt(center.x - radius, 1, grid.sizeX - 2);
  const maxX = clampInt(Math.ceil(center.x + radius), 1, grid.sizeX - 2);
  const [minZ, maxZ] = footprintZ(grid, center, radius);

  let changed = 0;
  for (let z = minZ; z <= maxZ; z++) {
    const dz = grid.strip ? 0 : z + 0.5 - center.z;
    for (let x = minX; x <= maxX; x++) {
      const share = hillShare(x + 0.5 - center.x, dz, radius, shape);
      if (share === 0 || !dueBlock(lift, z * grid.sizeX + x, share)) continue;
      const surfY = groundUnder(grid, x, center.y, z);
      if (surfY >= 1) changed += lowerColumn(grid, x, z, surfY, surfY - 1, record);
    }
  }
  return changed;
}

/** Moves each column toward the average height of the 5 by 5 around it (5 along a strip). */
function applySmooth(grid: VoxelGrid, params: BrushDabParams, record: VoxelChangeRecorder): number {
  const { center, radius, shape, lift = new Map() } = params;
  const minX = clampInt(center.x - radius, 1, grid.sizeX - 2);
  const maxX = clampInt(Math.ceil(center.x + radius), 1, grid.sizeX - 2);
  const [minZ, maxZ] = footprintZ(grid, center, radius);
  const reachZ = grid.strip ? 0 : 2;

  // Heights before this dab, or columns already done would pull on the rest. They include part
  // blocks: rounded each time, a slope would stop wearing down or come out bumpy.
  const width = maxX - minX + 5;
  const heights: number[] = [];
  for (let z = minZ - reachZ; z <= maxZ + reachZ; z++) {
    for (let x = minX - 2; x <= maxX + 2; x++) {
      heights.push(groundUnder(grid, x, center.y, z) + (lift.get(z * grid.sizeX + x) ?? 0));
    }
  }

  let changed = 0;
  for (let z = minZ; z <= maxZ; z++) {
    const dz = grid.strip ? 0 : z + 0.5 - center.z;
    for (let x = minX; x <= maxX; x++) {
      const share = hillShare(x + 0.5 - center.x, dz, radius, shape);
      const at = (z - minZ + reachZ) * width + (x - minX + 2);
      const height = heights[at];
      const surfY = Math.round(height);
      if (share === 0 || surfY < 1) continue;

      let sum = 0;
      let count = 0;
      for (let oz = -reachZ; oz <= reachZ; oz++) {
        for (let ox = -2; ox <= 2; ox++) {
          const h = heights[at + oz * width + ox];
          if (h < 0) continue; // off the map
          sum += h;
          count++;
        }
      }
      const exact = clamp(height + (sum / count - height) * share, 1, grid.sizeY - 3);
      const goal = Math.round(exact);
      // Just short of half, so rounding the sum always gives back the block it stands on
      lift.set(z * grid.sizeX + x, clamp(exact - goal, -0.499, 0.499));
      if (goal < surfY) {
        changed += lowerColumn(grid, x, z, surfY, goal, record);
      } else if (goal > surfY) {
        const top = grid.get(x, surfY, z);
        const under = top === VoxelMaterial.GRASS ? VoxelMaterial.DIRT : top;
        for (let y = surfY; y <= goal; y++) {
          if (writeClampedVoxel(grid, x, y, z, y === goal ? top : under, record)) changed++;
        }
      }
    }
  }
  return changed;
}

function applyRaise(
  grid: VoxelGrid,
  params: BrushDabParams,
  record: VoxelChangeRecorder,
): number {
  const { center, radius, shape, material, autoGrass, lift = new Map() } = params;
  const fillMat =
    material !== VoxelMaterial.AIR && material !== VoxelMaterial.BEDROCK
      ? material
      : VoxelMaterial.GRASS;

  const minX = clampInt(center.x - radius, 1, grid.sizeX - 2);
  const maxX = clampInt(Math.ceil(center.x + radius), 1, grid.sizeX - 2);
  const [minZ, maxZ] = footprintZ(grid, center, radius);
  const maxAllowedY = grid.sizeY - 3;

  let changed = 0;
  for (let z = minZ; z <= maxZ; z++) {
    const dz = grid.strip ? 0 : z + 0.5 - center.z;
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - center.x;
      const share = hillShare(dx, dz, radius, shape);
      if (share === 0 || !dueBlock(lift, z * grid.sizeX + x, share)) continue;

      const surfY = groundUnder(grid, x, center.y, z);
      if (surfY < 0 || surfY >= maxAllowedY) continue;

      const nextY = surfY + 1;
      const topMat =
        autoGrass && fillMat === VoxelMaterial.GRASS ? VoxelMaterial.GRASS : fillMat;

      if (writeClampedVoxel(grid, x, nextY, z, topMat, record)) {
        changed++;
        if (autoGrass && surfY >= 1 && grid.get(x, surfY, z) === VoxelMaterial.GRASS) {
          if (writeClampedVoxel(grid, x, surfY, z, VoxelMaterial.DIRT, record)) {
            changed++;
          }
        }
      }
    }
  }

  return changed;
}

function applyFlatten(
  grid: VoxelGrid,
  params: BrushDabParams,
  record: VoxelChangeRecorder,
): number {
  const { center, radius, shape, material, autoGrass } = params;
  const maxAllowedY = grid.sizeY - 3;
  const rawTarget = params.flattenTargetY ?? Math.floor(center.y);
  const targetY = clamp(Math.round(rawTarget), 1, maxAllowedY);

  const minX = clampInt(center.x - radius, 1, grid.sizeX - 2);
  const maxX = clampInt(Math.ceil(center.x + radius), 1, grid.sizeX - 2);
  const [minZ, maxZ] = footprintZ(grid, center, radius);

  const smartGrass = autoGrass && material === VoxelMaterial.GRASS;
  const fallbackFill =
    material !== VoxelMaterial.AIR && material !== VoxelMaterial.BEDROCK
      ? material
      : VoxelMaterial.DIRT;

  let changed = 0;
  for (let z = minZ; z <= maxZ; z++) {
    const dz = grid.strip ? 0 : z + 0.5 - center.z;
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - center.x;
      if (!isInsideHorizontalFootprint(dx, dz, radius, shape)) continue;

      const surfY = groundUnder(grid, x, targetY, z);
      if (surfY > targetY) {
        for (let y = surfY; y > targetY; y--) {
          if (writeClampedVoxel(grid, x, y, z, VoxelMaterial.AIR, record)) {
            changed++;
          }
        }
      } else if (surfY < targetY) {
        const startY = Math.max(1, surfY + 1);
        for (let y = startY; y <= targetY; y++) {
          let mat = fallbackFill;
          if (smartGrass) {
            const depth = targetY - y;
            mat =
              depth === 0
                ? VoxelMaterial.GRASS
                : depth <= 3
                  ? VoxelMaterial.DIRT
                  : VoxelMaterial.ROCK;
          }
          if (writeClampedVoxel(grid, x, y, z, mat, record)) {
            changed++;
          }
        }
        if (autoGrass && surfY >= 1 && grid.get(x, surfY, z) === VoxelMaterial.GRASS) {
          if (writeClampedVoxel(grid, x, surfY, z, VoxelMaterial.DIRT, record)) {
            changed++;
          }
        }
      }
    }
  }

  return changed;
}

/**
 * Applies a single pure-TypeScript sculpting brush dab to `grid`, clamping all writes to
 * `x ∈ [1 .. sizeX - 2]`, `y ∈ [1 .. sizeY - 3]`, `z ∈ [1 .. sizeZ - 2]` (never breaking
 * `y = 0` bedrock) and reporting every voxel transition via `record`.
 */
export function applyBrushDab(
  grid: VoxelGrid,
  params: BrushDabParams,
  record: VoxelChangeRecorder,
): number {
  const radius = Math.max(0.5, params.radius);
  const effectiveParams: BrushDabParams =
    radius === params.radius ? params : { ...params, radius };

  switch (effectiveParams.tool) {
    case 'add':
      return applyAdd(grid, effectiveParams, record);
    case 'carve':
      return applyCarve(grid, effectiveParams, record);
    case 'tunnel':
      return applyTunnel(grid, effectiveParams, record);
    case 'paint':
      return applyPaint(grid, effectiveParams, record);
    case 'raise':
      return applyRaise(grid, effectiveParams, record);
    case 'lower':
      return applyLower(grid, effectiveParams, record);
    case 'smooth':
      return applySmooth(grid, effectiveParams, record);
    case 'flatten':
      return applyFlatten(grid, effectiveParams, record);
  }
}
