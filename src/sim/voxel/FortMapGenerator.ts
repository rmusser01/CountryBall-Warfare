import { sinkSeabed } from './DeepSea';
import {
  BiomeId,
  DEEP_SEA_LIFT,
  DEEP_SEA_ROOM,
  FortSlotDef,
  FortTemplateId,
  MAP_SIZE_PRESETS,
  MapSizeId,
  type SeaDepth,
  Vec3,
  VoxelMaterial,
} from '../game/Types';
import { PATCH_NOISE } from './IslandGenerator';
import { createNoise2D, createRng } from './Prng';
import { addRopeAnchors3D } from './RopeAnchors';
import { placeStructures3D } from './Structures3D';
import { recomputeFortSlotNeighbors } from '../editor/FortSlotGraph';
import { VoxelGrid } from './VoxelGrid';

export interface GeneratedFortArena {
  grid: VoxelGrid;
  waterLevel: number;
  slots: FortSlotDef[];
  teamSpawnAnchors: Vec3[][];
}

export interface StrongholdSpec {
  teamIndex: number;
  centerX: number;
  centerZ: number;
  /** Unit vector pointing from stronghold center toward map center. */
  fwdX: number;
  fwdZ: number;
  /** Perpendicular unit vector (`(-fwdZ, fwdX)`). */
  rightX: number;
  rightZ: number;
  plateauRadius: number;
  keepTopY: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function fbm2D(
  noise: (x: number, y: number) => number,
  x: number,
  z: number,
  octaves = 3,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function pickBiomeMaterial(
  biome: BiomeId,
  y: number,
  topY: number,
  slope: number,
  pocketNoise: number,
  waterLevel: number,
): VoxelMaterial {
  if (y === 0) return VoxelMaterial.BEDROCK;
  const depth = topY - y;

  switch (biome) {
    case 'temperate':
      if (topY <= waterLevel + 2) {
        return depth <= 2 ? VoxelMaterial.SAND : VoxelMaterial.ROCK;
      }
      if (depth > 4) {
        return VoxelMaterial.ROCK;
      }
      if (depth === 0) {
        return slope >= 3 ? VoxelMaterial.ROCK : VoxelMaterial.GRASS;
      }
      return VoxelMaterial.DIRT;

    case 'alpine':
      if (topY < waterLevel + 4 || depth > 3 || slope >= 3) {
        return VoxelMaterial.ROCK;
      }
      if (depth === 0) {
        return pocketNoise > PATCH_NOISE ? VoxelMaterial.ICE : VoxelMaterial.SNOW;
      }
      return VoxelMaterial.DIRT;

    case 'desert':
      if (depth === 0 && topY > waterLevel + 2 && pocketNoise > PATCH_NOISE) {
        return VoxelMaterial.OIL;
      }
      if (depth <= 2 || topY <= waterLevel + 5) {
        return VoxelMaterial.SAND;
      }
      if (depth <= 6) {
        return VoxelMaterial.DIRT;
      }
      return VoxelMaterial.ROCK;

    case 'volcanic':
      if (depth === 0 || topY <= waterLevel + 3) {
        if (slope >= 2.5 && topY > waterLevel + 4) return VoxelMaterial.ROCK;
        return depth === 0 && topY > waterLevel + 3 && pocketNoise > PATCH_NOISE ? VoxelMaterial.OIL : VoxelMaterial.CHARRED;
      }
      if (depth <= 3 && pocketNoise > 0.15) {
        return VoxelMaterial.DIRT;
      }
      return VoxelMaterial.ROCK;
  }
}

function linkSymmetric(slots: Map<string, FortSlotDef>, idA: string, idB: string): void {
  const a = slots.get(idA);
  const b = slots.get(idB);
  if (!a || !b || idA === idB) return;
  if (!a.neighbors.includes(idB)) a.neighbors.push(idB);
  if (!b.neighbors.includes(idA)) b.neighbors.push(idA);
}

/** Columns structures stay out of: round slots and spawn anchors, and along every walkway between slots. */
function fortKeepClear(
  grid: VoxelGrid,
  slots: readonly FortSlotDef[],
  anchors: readonly Vec3[],
  waterLevel: number,
): (x: number, z: number) => boolean {
  // The editor re-links walkways from the ground, so clear those lines as well as the generator's own
  const relinked = slots.map((s) => ({ ...s }));
  recomputeFortSlotNeighbors(relinked, grid, waterLevel);
  const byId = new Map(slots.map((s) => [s.id, s]));
  const lines = [...slots, ...relinked].flatMap((s) =>
    s.neighbors.map((id) => [byId.get(s.id)!, byId.get(id)!] as const),
  );
  const round = [
    ...slots.map((s) => ({ x: s.x, z: s.z, r: s.isKeep ? 14 : 8 })),
    ...anchors.map((a) => ({ x: Math.floor(a.x), z: Math.floor(a.z), r: 4 })),
  ];
  return (x, z) =>
    round.some((c) => Math.max(Math.abs(x - c.x), Math.abs(z - c.z)) <= c.r) ||
    lines.some(([a, b]) => {
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1);
      const ex = a.x + t * dx - x;
      const ez = a.z + t * dz - z;
      return ex * ex + ez * ez <= 16;
    });
}

/**
 * Flattens a solid rectangular pad `[minX..maxX] × [minZ..maxZ]` to `padTopY`
 * (filling solid `ROCK`/`DIRT` down to `y = 1`, preserving `y = 0` `BEDROCK`, clearing air above).
 */
function flattenPadRect(
  grid: VoxelGrid,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  padTopY: number,
  biome: BiomeId,
  waterLevel: number,
): void {
  const x0 = Math.max(1, Math.floor(minX));
  const x1 = Math.min(grid.sizeX - 2, Math.floor(maxX));
  const z0 = Math.max(1, Math.floor(minZ));
  const z1 = Math.min(grid.sizeZ - 2, Math.floor(maxZ));
  const targetY = clamp(Math.floor(padTopY), Math.ceil(waterLevel) + 2, grid.sizeY - 16);

  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      // Preserve y = 0 BEDROCK; fill 1..targetY solid
      for (let y = 1; y <= targetY; y++) {
        const mat = pickBiomeMaterial(biome, y, targetY, 0, 0, waterLevel);
        grid.set(x, y, z, mat);
      }
      // Clear above padTopY so slot is open sky
      for (let y = targetY + 1; y < grid.sizeY; y++) {
        if (grid.get(x, y, z) !== VoxelMaterial.AIR) {
          grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }
  }
}

/**
 * Stamps a thick (`width = 5`, `thickness = 3`) destructible arched stone causeway
 * between `(x0, y0, z0)` and `(x1, y1, z1)`, never modifying `y = 0`.
 */
function stampArchSpan(
  grid: VoxelGrid,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  archLift: number,
  halfWidth: number,
  mirrorTwoTeam: boolean,
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const dist = Math.max(1, Math.hypot(dx, dz));
  const perpX = -dz / dist;
  const perpZ = dx / dist;
  const steps = Math.max(12, Math.ceil(dist * 2.5));

  const placeVoxel = (vx: number, vy: number, vz: number, mat: VoxelMaterial): void => {
    if (vy < 1 || vy >= grid.sizeY - 1) return;
    if (vx < 1 || vx >= grid.sizeX - 1 || vz < 1 || vz >= grid.sizeZ - 1) return;
    grid.set(vx, vy, vz, mat);
    if (mirrorTwoTeam) {
      grid.set(grid.sizeX - 1 - vx, vy, vz, mat);
    }
  };

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const fx = x0 + dx * t;
    const fz = z0 + dz * t;
    const deckY = clamp(
      Math.round(y0 + (y1 - y0) * t + Math.sin(t * Math.PI) * archLift),
      3,
      grid.sizeY - 12,
    );

    for (let lat = -halfWidth; lat <= halfWidth; lat += 0.5) {
      const vx = Math.round(fx + perpX * lat);
      const vz = Math.round(fz + perpZ * lat);
      const isEdge = Math.abs(lat) >= halfWidth - 0.3;
      placeVoxel(vx, deckY, vz, isEdge ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK);
      placeVoxel(vx, deckY - 1, vz, VoxelMaterial.ROCK);
      placeVoxel(vx, deckY - 2, vz, VoxelMaterial.DIRT);
    }
  }
}

/**
 * Stamps low 2-voxel-thick stone outer battlement breastworks along the enemy-facing
 * rim of a stronghold plateau (never blocking slots or bridgeheads).
 */
function stampPlateauBattlement(
  grid: VoxelGrid,
  sh: StrongholdSpec,
  slots: readonly FortSlotDef[],
  mirrorTwoTeam: boolean,
): void {
  const rInner = sh.plateauRadius - 2.2;
  const rOuter = sh.plateauRadius - 0.5;
  const minX = Math.max(2, Math.floor(sh.centerX - sh.plateauRadius));
  const maxX = Math.min(grid.sizeX - 3, Math.ceil(sh.centerX + sh.plateauRadius));
  const minZ = Math.max(2, Math.floor(sh.centerZ - sh.plateauRadius));
  const maxZ = Math.min(grid.sizeZ - 3, Math.ceil(sh.centerZ + sh.plateauRadius));

  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - sh.centerX;
      const dz = z - sh.centerZ;
      const dist = Math.hypot(dx, dz);
      if (dist < rInner || dist > rOuter) continue;

      // Only along the enemy-facing front arc (leaving bridgehead gap open at center)
      const fwdDot = (dx * sh.fwdX + dz * sh.fwdZ) / Math.max(0.001, dist);
      const rightAbs = Math.abs(dx * sh.rightX + dz * sh.rightZ);
      if (fwdDot < 0.35 || rightAbs < 4.5) continue;

      // Stay clear of every slot pad
      let nearSlot = false;
      for (const s of slots) {
        if (Math.hypot(x - s.x, z - s.z) < (s.isKeep ? 8.5 : 4.5)) {
          nearSlot = true;
          break;
        }
      }
      if (nearSlot) continue;

      const surfY = grid.getSurfaceY(x, z);
      if (surfY < sh.keepTopY - 3 || surfY >= grid.sizeY - 4) continue;

      const place = (px: number, py: number, pz: number, mat: VoxelMaterial): void => {
        grid.set(px, py, pz, mat);
        if (mirrorTwoTeam) {
          grid.set(grid.sizeX - 1 - px, py, pz, mat);
        }
      };

      place(x, surfY + 1, z, VoxelMaterial.ROCK);
      if ((Math.floor(rightAbs) % 3) !== 0) {
        place(x, surfY + 2, z, VoxelMaterial.ROCK);
      }
    }
  }
}

export function collectTeamSpawnAnchors(
  grid: VoxelGrid,
  sh: StrongholdSpec,
  keepSlot: FortSlotDef,
  teamSlots: readonly FortSlotDef[],
  slotScale: number,
  waterLevel: number,
): Vec3[] {
  const minDryY = Math.ceil(waterLevel) + 1;
  const anchors: Vec3[] = [];

  const isValidAnchor = (ix: number, iz: number): Vec3 | null => {
    if (ix < 4 || ix >= grid.sizeX - 4 || iz < 4 || iz >= grid.sizeZ - 4) return null;
    // Keep 13x13 wall outer face is at +-7; require >= 8 so countryballs (radius 1.2) have >= 1.5v clearance
    if (Math.max(Math.abs(ix - keepSlot.x), Math.abs(iz - keepSlot.z)) < 8) return null;
    // Stay clear of other team slots' center pads so initial balls don't block Turn-1 builds
    for (const s of teamSlots) {
      if (s.isKeep) continue;
      if (Math.max(Math.abs(ix - s.x), Math.abs(iz - s.z)) <= 2) return null;
    }

    const surfY = grid.getSurfaceY(ix, iz);
    if (surfY < minDryY || surfY >= grid.sizeY - 6) return null;
    if (
      grid.get(ix, surfY + 1, iz) !== VoxelMaterial.AIR ||
      grid.get(ix, surfY + 2, iz) !== VoxelMaterial.AIR ||
      grid.get(ix, surfY + 3, iz) !== VoxelMaterial.AIR
    ) {
      return null;
    }

    for (const existing of anchors) {
      const ex = Math.floor(existing.x);
      const ez = Math.floor(existing.z);
      if (Math.hypot(ix - ex, iz - ez) < 2.2) return null;
    }

    return { x: ix + 0.5, y: surfY + 1, z: iz + 0.5 };
  };

  // Primary courtyard & inner flank positions in stronghold local frame (all >= 8 Chebyshev from Keep at fwd=-9)
  const localOffsets: ReadonlyArray<readonly [number, number]> = [
    [2.5, -3.5],
    [2.5, 3.5],
    [4.5, 0],
    [7.5, -3.5],
    [7.5, 3.5],
    [9.5, 0],
    [1.0, -7.5],
    [1.0, 7.5],
    [-1.5, -6.5],
    [-1.5, 6.5],
  ];

  for (const [fwd, right] of localOffsets) {
    const ix = Math.round(sh.centerX + (sh.fwdX * fwd + sh.rightX * right) * slotScale);
    const iz = Math.round(sh.centerZ + (sh.fwdZ * fwd + sh.rightZ * right) * slotScale);
    const pt = isValidAnchor(ix, iz);
    if (pt) anchors.push(pt);
    if (anchors.length >= 8) break;
  }

  // Deterministic spiral fallback around stronghold plateau if fewer than 6 anchors found
  if (anchors.length < 6) {
    const scanR = Math.ceil(sh.plateauRadius) + 2;
    for (let r = 9; r <= scanR && anchors.length < 6; r += 2) {
      for (let step = 0; step < 24 && anchors.length < 6; step++) {
        const angle = (step / 24) * Math.PI * 2;
        const ix = Math.round(keepSlot.x + Math.cos(angle) * r);
        const iz = Math.round(keepSlot.z + Math.sin(angle) * r);
        const pt = isValidAnchor(ix, iz);
        if (pt) anchors.push(pt);
      }
    }
  }

  return anchors;
}

/**
 * Deterministically generates a playable 3D voxel Fort Siege arena for 2–4 teams across
 * `twin_citadels`, `siege_causeway`, and `highland_bastion` templates and Small/Medium/Large sizes.
 * Guarantees 100% intact `y = 0` `BEDROCK`, >= 8v diggable subterranean terrain beneath every Keep,
 * symmetric undirected slot adjacency, buildable pads, and >= 6 dry courtyard spawn anchors per team.
 */
export function generateFortArena(
  seed: string,
  template: FortTemplateId,
  biome: BiomeId,
  mapSize: MapSizeId,
  teamCount: number,
  ropeAnchors?: boolean,
  sea: SeaDepth = 'normal',
): GeneratedFortArena {
  if (sea !== 'normal') {
    const flat = generateFortArena(seed, template, biome, mapSize, teamCount, ropeAnchors);
    const { sizeX, sizeY, sizeZ } = flat.grid;
    const grid = new VoxelGrid(sizeX, sizeY + DEEP_SEA_ROOM, sizeZ);
    sinkSeabed(flat.grid, grid, flat.waterLevel, sea === 'random' ? seed : null);
    const lifted = <T extends Vec3>(p: T): T => ({ ...p, y: p.y + DEEP_SEA_LIFT });
    return {
      grid,
      waterLevel: flat.waterLevel + DEEP_SEA_LIFT,
      slots: flat.slots.map(lifted),
      teamSpawnAnchors: flat.teamSpawnAnchors.map((team) => team.map(lifted)),
    };
  }
  const preset = MAP_SIZE_PRESETS[mapSize] ?? MAP_SIZE_PRESETS.medium;
  const teams = clamp(Math.floor(teamCount), 2, 4);
  const grid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ);
  const waterLevel = preset.initialWaterLevel;

  const sizeX = grid.sizeX;
  const sizeY = grid.sizeY;
  const sizeZ = grid.sizeZ;
  const scaleXZ = sizeX / 128;
  const slotScale = mapSize === 'small' ? 1.0 : mapSize === 'medium' ? 1.32 : 1.65;
  const midX = (sizeX - 1) * 0.5;
  const midZ = (sizeZ - 1) * 0.5;
  const seabedBase = Math.max(2.0, waterLevel - 3.5);
  const borderMargin = Math.max(5, Math.round(sizeX * 0.045));
  const borderTaper = Math.max(7, Math.round(sizeX * 0.06));
  const maxWaterSubmergedY = Math.floor(waterLevel) - 1;

  // Base plateau elevation guarantees >= 14..18 voxels of solid diggable mass above y = 0 bedrock
  const basePlateauTopY = clamp(
    Math.ceil(waterLevel) + (mapSize === 'small' ? 11 : mapSize === 'medium' ? 13 : 15),
    15,
    sizeY - 22,
  );

  const rng = createRng(`${seed}:${template}:${biome}:${mapSize}:${teams}`);
  const noise2D = createNoise2D(createRng(Math.floor(rng() * 0xffffffff)));

  const isSymmetricTemplate = template === 'twin_citadels' || template === 'siege_causeway';
  const mirrorTwoTeam = isSymmetricTemplate && teams === 2;

  // 1. Place team stronghold specs around the arena
  const strongholds: StrongholdSpec[] = [];
  const strongDist =
    teams === 2
      ? Math.round(37 * scaleXZ)
      : teams === 3
        ? Math.round(38 * scaleXZ)
        : Math.round(42 * scaleXZ);
  const plateauRadius =
    teams === 2 ? 23.5 * scaleXZ : teams === 3 ? 21.5 * scaleXZ : 21.0 * scaleXZ;

  for (let t = 0; t < teams; t++) {
    let centerX: number;
    let centerZ: number;
    let fwdX: number;
    let fwdZ: number;

    if (teams === 2) {
      const westX = Math.round(midX - strongDist);
      centerX = t === 0 ? westX : sizeX - 1 - westX;
      centerZ = Math.floor(midZ);
      fwdX = t === 0 ? 1 : -1;
      fwdZ = 0;
    } else if (teams === 3) {
      const angle = -Math.PI * 0.5 + (t * Math.PI * 2) / 3;
      centerX = Math.round(midX + Math.cos(angle) * strongDist);
      centerZ = Math.round(midZ + Math.sin(angle) * strongDist);
      fwdX = -Math.cos(angle);
      fwdZ = -Math.sin(angle);
    } else {
      const angle = -Math.PI * 0.75 + t * (Math.PI * 0.5);
      centerX = Math.round(midX + Math.cos(angle) * strongDist);
      centerZ = Math.round(midZ + Math.sin(angle) * strongDist);
      fwdX = -Math.cos(angle);
      fwdZ = -Math.sin(angle);
    }

    const rightX = -fwdZ;
    const rightZ = fwdX;
    // Balanced keep elevation band for highland_bastion (within +-2 voxels)
    const keepDelta = template === 'highland_bastion' ? Math.round((rng() - 0.5) * 4) : 0;
    const keepTopY = clamp(basePlateauTopY + keepDelta, Math.ceil(waterLevel) + 10, sizeY - 20);

    strongholds.push({
      teamIndex: t,
      centerX,
      centerZ,
      fwdX,
      fwdZ,
      rightX,
      rightZ,
      plateauRadius,
      keepTopY,
    });
  }

  // 2. Define central contested island(s)
  const centerIsletRadius =
    template === 'siege_causeway'
      ? (mapSize === 'small' ? 11.5 : 15.5) * scaleXZ
      : (mapSize === 'small' ? 9.5 : 11.5) * scaleXZ;
  const centerTopY = clamp(
    basePlateauTopY - (template === 'twin_citadels' ? 2 : 1),
    Math.ceil(waterLevel) + 8,
    sizeY - 20,
  );

  const neutralSlotCoords: Array<{ id: string; x: number; z: number; topY: number }> = [];
  if (template === 'siege_causeway' && mapSize !== 'small') {
    const offset = Math.round(10 * scaleXZ);
    if (teams === 2) {
      const cx = Math.floor(sizeX / 2);
      const cz = Math.floor(midZ);
      neutralSlotCoords.push(
        { id: 'center_0', x: cx, z: cz - offset, topY: centerTopY },
        { id: 'center_1', x: cx, z: cz + offset, topY: centerTopY },
      );
    } else {
      const cx = Math.floor(sizeX / 2);
      const cz = Math.floor(midZ);
      neutralSlotCoords.push(
        { id: 'center_0', x: cx - Math.round(offset * 0.7), z: cz, topY: centerTopY },
        { id: 'center_1', x: cx + Math.round(offset * 0.7), z: cz, topY: centerTopY },
      );
    }
  } else {
    neutralSlotCoords.push({
      id: 'center_0',
      x: Math.floor(sizeX / 2),
      z: Math.floor(midZ),
      topY: centerTopY,
    });
  }

  // Asymmetric ridge lobes for highland_bastion
  const bastionRidges: Array<{ x: number; z: number; r: number; h: number }> = [];
  if (template === 'highland_bastion') {
    const ridgeCount = 6;
    for (let i = 0; i < ridgeCount; i++) {
      const a = rng() * Math.PI * 2;
      const dist = (14 + rng() * 24) * scaleXZ;
      bastionRidges.push({
        x: midX + Math.cos(a) * dist,
        z: midZ + Math.sin(a) * dist,
        r: (9 + rng() * 6) * scaleXZ,
        h: (rng() > 0.35 ? 1 : -1) * (4 + rng() * 5),
      });
    }
  }

  // 3. Evaluate continuous terrain heightfield
  const heights = new Int16Array(sizeX * sizeZ);
  const pocketCache = new Float32Array(sizeX * sizeZ);
  const noiseFreq = 0.032 / Math.sqrt(scaleXZ);

  const sampleHeightAt = (x: number, z: number): number => {
    // Edge falloff for underwater diorama border
    const edgeDist = Math.min(x, sizeX - 1 - x, z, sizeZ - 1 - z);
    const edgeMask = smoothstep(borderMargin, borderMargin + borderTaper, edgeDist);

    let maxLand = seabedBase;

    // Stronghold plateaus
    for (const sh of strongholds) {
      const d = Math.hypot(x - sh.centerX, z - sh.centerZ);
      const crown = smoothstep(sh.plateauRadius + 5 * scaleXZ, sh.plateauRadius - 2.5 * scaleXZ, d);
      const h = seabedBase + crown * (sh.keepTopY - seabedBase);
      if (h > maxLand) maxLand = h;
    }

    // Central contested island(s)
    for (const ns of neutralSlotCoords) {
      const d = Math.hypot(x - ns.x, z - ns.z);
      const rad = template === 'siege_causeway' && mapSize !== 'small' ? 9.5 * scaleXZ : centerIsletRadius;
      const crown = smoothstep(rad + 4.5 * scaleXZ, rad - 2 * scaleXZ, d);
      const h = seabedBase + crown * (ns.topY - seabedBase);
      if (h > maxLand) maxLand = h;
    }

    // Center island bridge bar between center_0 and center_1 on medium/large siege_causeway
    if (neutralSlotCoords.length === 2) {
      const a = neutralSlotCoords[0];
      const b = neutralSlotCoords[1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = Math.max(1, abx * abx + abz * abz);
      const t = clamp(((x - a.x) * abx + (z - a.z) * abz) / lenSq, 0, 1);
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const segD = Math.hypot(x - px, z - pz);
      const ridge = smoothstep(8 * scaleXZ, 3 * scaleXZ, segD);
      const h = seabedBase + ridge * (centerTopY - 1 - seabedBase);
      if (h > maxLand) maxLand = h;
    }

    // Terrain detail noise (symmetric for twin_citadels/siege_causeway, free for highland_bastion)
    let nx = x;
    let nz = z;
    if (mirrorTwoTeam) {
      nx = Math.min(x, sizeX - 1 - x);
    } else if (isSymmetricTemplate && teams > 2) {
      const r = Math.hypot(x - midX, z - midZ);
      const sector = (Math.PI * 2) / teams;
      let a = Math.atan2(z - midZ, x - midX);
      if (a < 0) a += Math.PI * 2;
      const folded = a % sector;
      nx = midX + Math.cos(folded) * r;
      nz = midZ + Math.sin(folded) * r;
    }

    const detailAmp = template === 'highland_bastion' ? 3.2 : 1.8;
    let raw = maxLand + fbm2D(noise2D, nx * noiseFreq, nz * noiseFreq, 3) * detailAmp;

    // Highland Bastion asymmetrical ridges & canyons
    if (template === 'highland_bastion') {
      for (const ridge of bastionRidges) {
        const d = Math.hypot(x - ridge.x, z - ridge.z);
        const w = smoothstep(ridge.r, 0, d);
        raw += w * ridge.h;
      }
    }

    const masked = seabedBase + Math.max(0, raw - seabedBase) * edgeMask;
    let h = Math.round(masked);
    if (x < borderMargin || x > sizeX - 1 - borderMargin || z < borderMargin || z > sizeZ - 1 - borderMargin) {
      h = Math.min(h, maxWaterSubmergedY);
    }
    return clamp(h, 1, sizeY - 16);
  };

  for (let z = 0; z < sizeZ; z++) {
    const rowOffset = z * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const idx = rowOffset + x;
      const sx = mirrorTwoTeam ? Math.min(x, sizeX - 1 - x) : x;
      heights[idx] = sampleHeightAt(sx, z);
      pocketCache[idx] = noise2D(sx * 0.12 + 31.7, z * 0.12 - 19.3);
    }
  }

  // 4. Write base voxel columns (strictly preserving y = 0 BEDROCK)
  const data = grid.rawData();
  const sliceStride = sizeX * sizeZ;
  for (let z = 0; z < sizeZ; z++) {
    const rowOffset = z * sizeX;
    const prevRow = (z > 0 ? z - 1 : 0) * sizeX;
    const nextRow = (z < sizeZ - 1 ? z + 1 : sizeZ - 1) * sizeX;
    for (let x = 0; x < sizeX; x++) {
      const idx = rowOffset + x;
      const topY = heights[idx];
      const hL = heights[rowOffset + (x > 0 ? x - 1 : 0)];
      const hR = heights[rowOffset + (x < sizeX - 1 ? x + 1 : sizeX - 1)];
      const hD = heights[prevRow + x];
      const hU = heights[nextRow + x];
      const slope = Math.max(Math.abs(hL - hR), Math.abs(hD - hU)) * 0.5;
      const pocket = pocketCache[idx];

      data[idx] = VoxelMaterial.BEDROCK;
      let colIdx = idx + sliceStride;
      for (let y = 1; y <= topY; y++, colIdx += sliceStride) {
        data[colIdx] = pickBiomeMaterial(biome, y, topY, slope, pocket, waterLevel);
      }
    }
  }

  // 5. Construct FortSlotDefs (1 Keep + 5 home slots per team + neutral contested center slots)
  const slotMap = new Map<string, FortSlotDef>();
  const neutralSlots: FortSlotDef[] = [];

  for (const ns of neutralSlotCoords) {
    const padHalf = 4;
    if (mirrorTwoTeam) {
      // Flatten symmetric rectangle around midX so exact mirror symmetry holds
      const leftX = Math.floor(midX) - padHalf;
      const rightX = Math.ceil(midX) + padHalf;
      flattenPadRect(grid, leftX, rightX, ns.z - padHalf, ns.z + padHalf, ns.topY, biome, waterLevel);
    } else {
      flattenPadRect(grid, ns.x - padHalf, ns.x + padHalf, ns.z - padHalf, ns.z + padHalf, ns.topY, biome, waterLevel);
    }

    const slot: FortSlotDef = {
      id: ns.id,
      x: ns.x,
      y: ns.topY + 1,
      z: ns.z,
      ownerTeamIndex: null,
      isKeep: false,
      neighbors: [],
    };
    slotMap.set(slot.id, slot);
    neutralSlots.push(slot);
  }
  if (neutralSlots.length === 2) {
    linkSymmetric(slotMap, neutralSlots[0].id, neutralSlots[1].id);
  }

  // Local slot layout relative to stronghold center: [suffix, fwd, right, isKeep, padHalfXZ]
  // Spaced so every (keep, slot) pair has Chebyshev >= 11 and every (slot, slot) pair has
  // Chebyshev >= 8 across all 2/3/4-team rotation angles and small/medium/large sizes.
  const teamSlotTemplates: ReadonlyArray<readonly [string, number, number, boolean, number]> = [
    ['keep', -9, 0, true, 7],
    ['s1', -1, -14.5, false, 3],
    ['s2', -1, 14.5, false, 3],
    ['s3', 10, -11, false, 3],
    ['s4', 10, 11, false, 3],
    ['s5', 17, 0, false, 3],
  ];

  // For mirrorTwoTeam, compute Team 0 slot coords first, then exact-mirror for Team 1
  const team0Coords = new Map<string, { x: number; z: number; topY: number }>();

  for (const sh of strongholds) {
    const t = sh.teamIndex;
    const prefix = `t${t}`;

    for (const [suffix, fwd, right, isKeep, padHalf] of teamSlotTemplates) {
      let sx: number;
      let sz: number;
      let padTopY: number;

      if (mirrorTwoTeam && t === 1) {
        const ref = team0Coords.get(suffix)!;
        sx = sizeX - 1 - ref.x;
        sz = ref.z;
        padTopY = ref.topY;
      } else {
        sx = clamp(
          Math.round(sh.centerX + (sh.fwdX * fwd + sh.rightX * right) * slotScale),
          padHalf + 2,
          sizeX - 3 - padHalf,
        );
        sz = clamp(
          Math.round(sh.centerZ + (sh.fwdZ * fwd + sh.rightZ * right) * slotScale),
          padHalf + 2,
          sizeZ - 3 - padHalf,
        );
        const slotDelta =
          !isKeep && template === 'highland_bastion' ? Math.round((rng() - 0.5) * 4) : 0;
        padTopY = clamp(sh.keepTopY + slotDelta, Math.ceil(waterLevel) + 8, sizeY - 18);

        if (mirrorTwoTeam && t === 0) {
          team0Coords.set(suffix, { x: sx, z: sz, topY: padTopY });
        }
      }

      flattenPadRect(grid, sx - padHalf, sx + padHalf, sz - padHalf, sz + padHalf, padTopY, biome, waterLevel);

      const id = `${prefix}_${suffix}`;
      const slot: FortSlotDef = {
        id,
        x: sx,
        y: padTopY + 1,
        z: sz,
        ownerTeamIndex: t,
        isKeep,
        neighbors: [],
      };
      slotMap.set(id, slot);
    }

    // Symmetric undirected home territory graph
    linkSymmetric(slotMap, `${prefix}_keep`, `${prefix}_s1`);
    linkSymmetric(slotMap, `${prefix}_keep`, `${prefix}_s2`);
    linkSymmetric(slotMap, `${prefix}_s1`, `${prefix}_s3`);
    linkSymmetric(slotMap, `${prefix}_s2`, `${prefix}_s4`);
    linkSymmetric(slotMap, `${prefix}_s3`, `${prefix}_s4`);
    linkSymmetric(slotMap, `${prefix}_s3`, `${prefix}_s5`);
    linkSymmetric(slotMap, `${prefix}_s4`, `${prefix}_s5`);

    // Bridgehead slot s5 connects to nearest neutral contested slot
    const bridgehead = slotMap.get(`${prefix}_s5`)!;
    let nearestNeutral = neutralSlots[0];
    let bestDist = Infinity;
    for (const ns of neutralSlots) {
      const d = Math.hypot(bridgehead.x - ns.x, bridgehead.z - ns.z);
      if (d < bestDist) {
        bestDist = d;
        nearestNeutral = ns;
      }
    }
    bridgehead.bridgeTargetSlotId = nearestNeutral.id;
    linkSymmetric(slotMap, bridgehead.id, nearestNeutral.id);
  }

  const allSlots = Array.from(slotMap.values());

  // 6. Stamp template-specific architectural terrain features
  if (template === 'twin_citadels') {
    // Low stone parapet breastworks along enemy-facing mesa edges
    const loopCount = mirrorTwoTeam ? 1 : strongholds.length;
    for (let i = 0; i < loopCount; i++) {
      stampPlateauBattlement(grid, strongholds[i], allSlots, mirrorTwoTeam);
    }
  } else if (template === 'siege_causeway') {
    // Destructible arched land-bridges converging on the central island
    const loopCount = mirrorTwoTeam ? 1 : strongholds.length;
    for (let i = 0; i < loopCount; i++) {
      const sh = strongholds[i];
      const s3 = slotMap.get(`t${sh.teamIndex}_s3`)!;
      const s4 = slotMap.get(`t${sh.teamIndex}_s4`)!;
      const targetA = neutralSlots[0];
      const targetB = neutralSlots.length > 1 ? neutralSlots[1] : neutralSlots[0];
      // Flank arched causeways approaching the central island (destructible with explosives!)
      const startAx = Math.round(s3.x + sh.fwdX * 5);
      const startAz = Math.round(s3.z + sh.fwdZ * 5);
      const endAx = Math.round(targetA.x - sh.fwdX * 5);
      const endAz = Math.round(targetA.z - sh.fwdZ * 5);
      stampArchSpan(
        grid,
        startAx,
        Math.max(Math.ceil(waterLevel) + 4, s3.y - 4),
        startAz,
        endAx,
        Math.max(Math.ceil(waterLevel) + 4, targetA.y - 3),
        endAz,
        2,
        2,
        mirrorTwoTeam,
      );

      if (neutralSlots.length > 1 || teams === 2) {
        const startBx = Math.round(s4.x + sh.fwdX * 5);
        const startBz = Math.round(s4.z + sh.fwdZ * 5);
        const endBx = Math.round(targetB.x - sh.fwdX * 5);
        const endBz = Math.round(targetB.z - sh.fwdZ * 5);
        stampArchSpan(
          grid,
          startBx,
          Math.max(Math.ceil(waterLevel) + 4, s4.y - 4),
          startBz,
          endBx,
          Math.max(Math.ceil(waterLevel) + 4, targetB.y - 3),
          endBz,
          2,
          2,
          mirrorTwoTeam,
        );
      }
    }
  } else if (template === 'highland_bastion') {
    // Seeded natural stone arches spanning mid-field canyons
    for (let i = 0; i < strongholds.length; i++) {
      const sh = strongholds[i];
      const s3 = slotMap.get(`t${sh.teamIndex}_s3`)!;
      const ns = neutralSlots[0];
      const sx = Math.round(s3.x + sh.fwdX * 5);
      const sz = Math.round(s3.z + sh.fwdZ * 5);
      const ex = Math.round(ns.x - sh.fwdX * 4);
      const ez = Math.round(ns.z - sh.fwdZ * 4);
      stampArchSpan(grid, sx, s3.y - 3, sz, ex, ns.y - 2, ez, 3, 2, false);
    }
  }

  // Re-ensure all slot pads are clean & flat after stamping terrain features
  for (const s of allSlots) {
    const padHalf = s.isKeep ? 7 : 3;
    if (mirrorTwoTeam && s.ownerTeamIndex === null) {
      flattenPadRect(grid, Math.floor(midX) - 4, Math.ceil(midX) + 4, s.z - 4, s.z + 4, s.y - 1, biome, waterLevel);
    } else {
      flattenPadRect(grid, s.x - padHalf, s.x + padHalf, s.z - padHalf, s.z + padHalf, s.y - 1, biome, waterLevel);
    }
  }

  // 7. Collect >= 6 dry, solid courtyard spawn anchors per team
  const teamSpawnAnchors: Vec3[][] = [];
  for (const sh of strongholds) {
    const keepSlot = slotMap.get(`t${sh.teamIndex}_keep`)!;
    const teamSlots = allSlots.filter((s) => s.ownerTeamIndex === sh.teamIndex);
    teamSpawnAnchors.push(
      collectTeamSpawnAnchors(grid, sh, keepSlot, teamSlots, slotScale, waterLevel),
    );
  }

  // 8. Structures go last, well away from anything Forts needs
  const clearOf = {
    waterLevel,
    keepClear: fortKeepClear(grid, allSlots, teamSpawnAnchors.flat(), waterLevel),
    mirrorX: mirrorTwoTeam,
  };
  placeStructures3D(grid, createRng(`${seed}:structures:${template}:${biome}:${mapSize}:${teams}`), clearOf);
  if (ropeAnchors) {
    addRopeAnchors3D(grid, createRng(`${seed}:rope-anchors:${template}:${biome}:${mapSize}:${teams}`), clearOf);
  }

  grid.markAllDirty();

  return {
    grid,
    waterLevel,
    slots: allSlots,
    teamSpawnAnchors,
  };
}
