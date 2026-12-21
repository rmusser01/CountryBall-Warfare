import {
  ConstructibleFortKind,
  FortBounds,
  FortBuildingKind,
  FortSlotDef,
  Vec3,
  VoxelMaterial,
  WeaponId,
} from './Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';

export const MAX_PAD_DROP = 6;
export const MAX_PAD_SUBMERGED_RATIO = 0.5;

export interface FortAmmoGrant {
  weaponId: WeaponId;
  amount: number;
  /** Granted only when Fog of War is enabled. */
  fogOnly?: boolean;
}

export interface FortBuildingDef {
  kind: FortBuildingKind;
  name: string;
  icon: string;
  maxLevel: 1 | 2;
  hpByLevel: Readonly<Record<1 | 2, number>>;
  footprintHalfXZ: number;
  heightByLevel: Readonly<Record<1 | 2, number>>;
  unlockAmmoByLevel: Readonly<Record<1 | 2, readonly FortAmmoGrant[]>>;
  tip: string;
}

export const FORT_CONSTRUCTIBLE_KINDS: readonly ConstructibleFortKind[] = [
  'watchtower',
  'turret',
  'depot',
  'bunker',
  'bridge',
  'wonder',
];

export const FORT_BUILDING_DEFS: Readonly<Record<FortBuildingKind, FortBuildingDef>> = {
  keep: {
    kind: 'keep',
    name: 'Citadel Keep',
    icon: '🏰',
    maxLevel: 1,
    hpByLevel: { 1: 350, 2: 350 },
    footprintHalfXZ: 6,
    heightByLevel: { 1: 10, 2: 10 },
    unlockAmmoByLevel: { 1: [], 2: [] },
    tip: 'Heart of your stronghold. If your Keep falls, your entire squad is eliminated!',
  },
  watchtower: {
    kind: 'watchtower',
    name: 'Watchtower',
    icon: '🗼',
    maxLevel: 2,
    hpByLevel: { 1: 120, 2: 180 },
    footprintHalfXZ: 2,
    heightByLevel: { 1: 10, 2: 13 },
    unlockAmmoByLevel: {
      1: [
        { weaponId: 'sniper', amount: 2 },
        { weaponId: 'homing', amount: 1 },
        { weaponId: 'radar', amount: 1, fogOnly: true },
      ],
      2: [
        { weaponId: 'sniper', amount: 2 },
        { weaponId: 'homing', amount: 1 },
        { weaponId: 'falcon', amount: 1 },
      ],
    },
    tip: 'Expands Fog vision from an elevated tower. Unlocks Sniper, Homing, Radar & Carrier Falcon.',
  },
  turret: {
    kind: 'turret',
    name: 'Artillery Turret',
    icon: '🎯',
    maxLevel: 2,
    hpByLevel: { 1: 150, 2: 225 },
    footprintHalfXZ: 2,
    heightByLevel: { 1: 5, 2: 7 },
    unlockAmmoByLevel: {
      1: [
        { weaponId: 'mortar', amount: 2 },
        { weaponId: 'airstrike', amount: 1 },
      ],
      2: [
        { weaponId: 'airstrike', amount: 1 },
        { weaponId: 'napalm_strike', amount: 1 },
        { weaponId: 'mortar', amount: 1 },
      ],
    },
    tip: 'Fires automatic overwatch shells at visible enemies after their shot. Unlocks Mortar & Airstrikes.',
  },
  depot: {
    kind: 'depot',
    name: 'Supply Depot',
    icon: '📦',
    maxLevel: 2,
    hpByLevel: { 1: 130, 2: 195 },
    footprintHalfXZ: 3,
    heightByLevel: { 1: 5, 2: 7 },
    unlockAmmoByLevel: {
      1: [
        { weaponId: 'cluster', amount: 2 },
        { weaponId: 'dynamite', amount: 1 },
      ],
      2: [
        { weaponId: 'banana', amount: 1 },
        { weaponId: 'holy_grenade', amount: 1 },
      ],
    },
    tip: 'Resupplies siege munitions each turn while connected. Unlocks Cluster, Dynamite, Potassium & Choir Orb.',
  },
  bunker: {
    kind: 'bunker',
    name: 'Fortified Bunker',
    icon: '🛡️',
    maxLevel: 2,
    hpByLevel: { 1: 200, 2: 300 },
    footprintHalfXZ: 3,
    heightByLevel: { 1: 5, 2: 6 },
    unlockAmmoByLevel: {
      1: [
        { weaponId: 'mine', amount: 2 },
        { weaponId: 'sticky_clay', amount: 2 },
        { weaponId: 'freeze', amount: 1 },
      ],
      2: [
        { weaponId: 'babushka', amount: 1 },
        { weaponId: 'double_damage', amount: 1 },
        { weaponId: 'low_gravity', amount: 1 },
      ],
    },
    tip: 'Thick steel-capped shelter (-35% / -50% damage inside while roof holds). Unlocks Mines, Freeze & Buffs.',
  },
  bridge: {
    kind: 'bridge',
    name: 'Fort Bridge',
    icon: '🌉',
    maxLevel: 1,
    hpByLevel: { 1: 140, 2: 140 },
    footprintHalfXZ: 2,
    heightByLevel: { 1: 4, 2: 4 },
    unlockAmmoByLevel: { 1: [], 2: [] },
    tip: 'Arched stone causeway linking a bridgehead slot across chasms to contested territory (separate cap of 2).',
  },
  wonder: {
    kind: 'wonder',
    name: 'Grand Wonder',
    icon: '🏛️',
    maxLevel: 1,
    hpByLevel: { 1: 280, 2: 280 },
    footprintHalfXZ: 3,
    heightByLevel: { 1: 12, 2: 12 },
    unlockAmmoByLevel: { 1: [], 2: [] },
    tip: 'Hold connected for 3 rounds to win! Globally revealed in Fog. Requires ≥ 2 other connected buildings.',
  },
};

export interface PadSupportResult {
  buildable: boolean;
  maxDrop: number;
  submergedRatio: number;
}

/**
 * Evaluates terrain support beneath a slot pad footprint (`[-halfXZ .. +halfXZ]`).
 * Scans downward from `slot.y - 1` so overhead roofs or bridges cannot mask craters beneath the pad.
 * Returns `buildable: false` if more than 50% of columns are submerged (`surfaceY < waterLevel + 1`)
 * or if any column drops more than 6 voxels below `slot.y - 1`.
 */
export function measurePadSupport(
  grid: VoxelGrid,
  slot: FortSlotDef,
  waterLevel: number,
  halfXZ = 2,
): PadSupportResult {
  const cx = Math.floor(slot.x);
  const baseY = Math.floor(slot.y);
  const cz = Math.floor(slot.z);
  const r = Math.max(0, Math.floor(halfXZ));
  const expectedGroundY = Math.min(grid.sizeY - 1, baseY - 1);
  const minDrySurfaceY = waterLevel + 1;

  let totalCols = 0;
  let submergedCols = 0;
  let maxDrop = 0;

  for (let dz = -r; dz <= r; dz++) {
    for (let dx = -r; dx <= r; dx++) {
      totalCols++;
      const x = cx + dx;
      const z = cz + dz;
      let surfY = -1;
      if (x >= 0 && x < grid.sizeX && z >= 0 && z < grid.sizeZ && expectedGroundY >= 0) {
        for (let y = expectedGroundY; y >= 0; y--) {
          if (grid.isSolid(x, y, z)) {
            surfY = y;
            break;
          }
        }
      }
      if (surfY < minDrySurfaceY) {
        submergedCols++;
      }
      const drop = surfY < 0 ? Math.max(expectedGroundY, MAX_PAD_DROP + 1) : Math.max(0, expectedGroundY - surfY);
      if (drop > maxDrop) {
        maxDrop = drop;
      }
    }
  }

  const submergedRatio = totalCols > 0 ? submergedCols / totalCols : 1;
  const inVerticalRange = baseY >= 2 && baseY < grid.sizeY - 2;
  const buildable =
    inVerticalRange &&
    submergedRatio <= MAX_PAD_SUBMERGED_RATIO &&
    maxDrop <= MAX_PAD_DROP;

  return { buildable, maxDrop, submergedRatio };
}

export interface StampedFortResult {
  bounds: FortBounds;
  foundationVoxels: Vec3[];
  structureVoxels: Vec3[];
  coreProtectedVoxels: Vec3[];
  roofVoxels: Vec3[];
  interiorBounds: FortBounds | null;
  topY: number;
  pouredCount: number;
}

interface StampOptions {
  foundation?: boolean;
  core?: boolean;
  roof?: boolean;
}

class BlueprintStamper {
  private readonly structure = new Map<string, Vec3>();
  private readonly foundation = new Map<string, Vec3>();
  private readonly core = new Map<string, Vec3>();
  private readonly roof = new Map<string, Vec3>();

  minX = Infinity;
  minY = Infinity;
  minZ = Infinity;
  maxX = -Infinity;
  maxY = -Infinity;
  maxZ = -Infinity;
  pouredCount = 0;

  constructor(private readonly grid: VoxelGrid) {}

  private key(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
  }

  private inBounds(x: number, y: number, z: number): boolean {
    return (
      x >= 0 &&
      x < this.grid.sizeX &&
      z >= 0 &&
      z < this.grid.sizeZ &&
      y >= 1 &&
      y < this.grid.sizeY
    );
  }

  set(x: number, y: number, z: number, mat: VoxelMaterial, opts: StampOptions = {}): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (!this.inBounds(ix, iy, iz)) return;
    if (mat === VoxelMaterial.BEDROCK || mat === VoxelMaterial.AIR) return;

    this.grid.set(ix, iy, iz, mat);
    const k = this.key(ix, iy, iz);
    const v: Vec3 = { x: ix, y: iy, z: iz };
    this.structure.set(k, v);
    if (opts.foundation) this.foundation.set(k, v);
    if (opts.core) this.core.set(k, v);
    if (opts.roof) this.roof.set(k, v);

    if (ix < this.minX) this.minX = ix;
    if (iy < this.minY) this.minY = iy;
    if (iz < this.minZ) this.minZ = iz;
    if (ix > this.maxX) this.maxX = ix;
    if (iy > this.maxY) this.maxY = iy;
    if (iz > this.maxZ) this.maxZ = iz;
  }

  clear(x: number, y: number, z: number): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (!this.inBounds(ix, iy, iz)) return;

    this.grid.set(ix, iy, iz, VoxelMaterial.AIR);
    const k = this.key(ix, iy, iz);
    this.structure.delete(k);
    this.foundation.delete(k);
    this.core.delete(k);
    this.roof.delete(k);
  }

  /**
   * Pours a solid `ROCK` column straight down from `topPourY` until hitting solid terrain,
   * up to `maxDepth` voxels deep, never modifying `y = 0`.
   */
  pourColumn(x: number, topPourY: number, z: number, maxDepth = MAX_PAD_DROP): void {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    if (ix < 0 || ix >= this.grid.sizeX || iz < 0 || iz >= this.grid.sizeZ) return;

    const startY = Math.min(this.grid.sizeY - 1, Math.floor(topPourY));
    const stopY = Math.max(1, startY - maxDepth + 1);
    for (let y = startY; y >= stopY; y--) {
      if (this.grid.isSolid(ix, y, iz)) {
        break;
      }
      this.set(ix, y, iz, VoxelMaterial.ROCK, { foundation: true });
      this.pouredCount++;
    }
  }

  pourFootprint(cx: number, baseY: number, cz: number, halfXZ: number): void {
    const topPourY = baseY - 1;
    if (topPourY < 1) return;
    for (let dz = -halfXZ; dz <= halfXZ; dz++) {
      for (let dx = -halfXZ; dx <= halfXZ; dx++) {
        this.pourColumn(cx + dx, topPourY, cz + dz, MAX_PAD_DROP);
      }
    }
  }

  finalize(fallbackX: number, fallbackY: number, fallbackZ: number, interiorBounds: FortBounds | null): StampedFortResult {
    const bounds: FortBounds =
      this.structure.size > 0
        ? {
            minX: this.minX,
            minY: this.minY,
            minZ: this.minZ,
            maxX: this.maxX,
            maxY: this.maxY,
            maxZ: this.maxZ,
          }
        : {
            minX: fallbackX,
            minY: fallbackY,
            minZ: fallbackZ,
            maxX: fallbackX,
            maxY: fallbackY,
            maxZ: fallbackZ,
          };

    return {
      bounds,
      foundationVoxels: Array.from(this.foundation.values()),
      structureVoxels: Array.from(this.structure.values()),
      coreProtectedVoxels: Array.from(this.core.values()),
      roofVoxels: Array.from(this.roof.values()),
      interiorBounds,
      topY: bounds.maxY,
      pouredCount: this.pouredCount,
    };
  }
}

function stampKeep(stamper: BlueprintStamper, cx: number, baseY: number, cz: number): void {
  const half = 6;
  stamper.pourFootprint(cx, baseY, cz, half);

  // 13x13x2 base plinth with inner 7x7x2 reinforced core plinth
  for (let dy = 0; dy <= 1; dy++) {
    const y = baseY + dy;
    for (let dz = -half; dz <= half; dz++) {
      for (let dx = -half; dx <= half; dx++) {
        const cheb = Math.max(Math.abs(dx), Math.abs(dz));
        const isCore = cheb <= 3;
        const isTrim = cheb === 3 || (dy === 1 && Math.abs(dx) === half && Math.abs(dz) === half);
        const mat = isTrim ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK;
        stamper.set(cx + dx, y, cz + dz, mat, { foundation: true, core: isCore });
      }
    }
  }

  // Outer 2-voxel-thick curtain walls (dy = 2..5) + 3x3 corner bastions (dy = 2..6)
  for (let dy = 2; dy <= 5; dy++) {
    const y = baseY + dy;
    for (let dz = -half; dz <= half; dz++) {
      for (let dx = -half; dx <= half; dx++) {
        const ax = Math.abs(dx);
        const az = Math.abs(dz);
        const onCurtain = ax >= 5 || az >= 5;
        const onCornerBastion = ax >= 4 && az >= 4;
        if (onCurtain || onCornerBastion) {
          const isTrim = dy === 5 && onCornerBastion && (ax === 6 || az === 6);
          stamper.set(cx + dx, y, cz + dz, isTrim ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK);
        }
      }
    }
  }

  // Corner bastion crowns & outer decorative parapet merlons at dy = 6 (excluded from foundationVoxels)
  const parapetY = baseY + 6;
  for (let dz = -half; dz <= half; dz++) {
    for (let dx = -half; dx <= half; dx++) {
      const ax = Math.abs(dx);
      const az = Math.abs(dz);
      if (ax >= 4 && az >= 4) {
        const mat = ax === 6 || az === 6 ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK;
        stamper.set(cx + dx, parapetY, cz + dz, mat);
      } else if ((ax === half || az === half) && (dx + dz) % 2 === 0) {
        stamper.set(cx + dx, parapetY, cz + dz, VoxelMaterial.SAND);
      }
    }
  }

  // Central 5x5 Citadel Tower (dy = 2..8) + 3x3 crown pedestal (dy = 9)
  for (let dy = 2; dy <= 8; dy++) {
    const y = baseY + dy;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const ax = Math.abs(dx);
        const az = Math.abs(dz);
        let mat = VoxelMaterial.ROCK;
        if (dy === 8) {
          mat = ax === 2 || az === 2 ? VoxelMaterial.SAND : VoxelMaterial.ROCK;
        } else if ((dy === 4 || dy === 7) && ax === 2 && az === 2) {
          mat = VoxelMaterial.CHARRED;
        }
        stamper.set(cx + dx, y, cz + dz, mat);
      }
    }
  }

  // Central pedestal (3x3 solid) + decorative corner finials at dy = 9
  const crownY = baseY + 9;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      stamper.set(cx + dx, crownY, cz + dz, VoxelMaterial.ROCK);
    }
  }
  for (const sx of [-2, 2]) {
    for (const sz of [-2, 2]) {
      stamper.set(cx + sx, crownY, cz + sz, VoxelMaterial.CHARRED);
    }
  }
}

function stampWatchtower(stamper: BlueprintStamper, cx: number, baseY: number, cz: number, level: 1 | 2): void {
  const half = 2;
  const height = FORT_BUILDING_DEFS.watchtower.heightByLevel[level];
  stamper.pourFootprint(cx, baseY, cz, half);

  // Solid 5x5 base plinth (dy = 0..1)
  for (let dy = 0; dy <= 1; dy++) {
    const y = baseY + dy;
    for (let dz = -half; dz <= half; dz++) {
      for (let dx = -half; dx <= half; dx++) {
        const isCorner = Math.abs(dx) === half && Math.abs(dz) === half;
        const mat = isCorner && dy === 1 ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK;
        stamper.set(cx + dx, y, cz + dz, mat, { foundation: true });
      }
    }
  }

  // Solid 3x3 masonry tower shaft (3 voxels thick everywhere, speck-prune safe)
  const deckStartDy = height - 3;
  for (let dy = 2; dy < deckStartDy; dy++) {
    const y = baseY + dy;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const isBand = dy % 3 === 0 && (Math.abs(dx) === 1 && Math.abs(dz) === 1);
        const mat = isBand ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK;
        stamper.set(cx + dx, y, cz + dz, mat);
      }
    }
    // Lv.2 gets heavy 2-wide lower corner buttresses on dy = 2..4, and cleans up
    // any Lv.1 outer-ring deck/merlon voxels in dy = 5..deckStartDy - 1 on in-place upgrade.
    if (level === 2 && dy <= 4) {
      for (const sx of [-2, 2]) {
        for (const sz of [-1, 0, 1]) {
          stamper.set(cx + sx, y, cz + sz, VoxelMaterial.CHARRED);
          stamper.set(cx + sz, y, cz + sx, VoxelMaterial.CHARRED);
        }
      }
    } else if (level === 2 && dy >= 5) {
      for (let dz = -half; dz <= half; dz++) {
        for (let dx = -half; dx <= half; dx++) {
          if (Math.abs(dx) === half || Math.abs(dz) === half) {
            stamper.clear(cx + dx, y, cz + dz);
          }
        }
      }
    }
  }

  // Flared 5x5x2 observation deck (2 voxels thick)
  for (let dy = deckStartDy; dy <= deckStartDy + 1; dy++) {
    const y = baseY + dy;
    for (let dz = -half; dz <= half; dz++) {
      for (let dx = -half; dx <= half; dx++) {
        const onRim = Math.abs(dx) === half || Math.abs(dz) === half;
        let mat = VoxelMaterial.ROCK;
        if (dy === deckStartDy + 1 && onRim) {
          mat = level === 2 ? VoxelMaterial.SNOW : VoxelMaterial.SAND;
        }
        stamper.set(cx + dx, y, cz + dz, mat);
      }
    }
  }

  // Decorative top parapet merlons at dy = height - 1 (excluded from foundationVoxels)
  const topY = baseY + height - 1;
  for (let dz = -half; dz <= half; dz++) {
    for (let dx = -half; dx <= half; dx++) {
      const ax = Math.abs(dx);
      const az = Math.abs(dz);
      if ((ax === half || az === half) && (ax === half && az === half || dx === 0 || dz === 0)) {
        stamper.set(cx + dx, topY, cz + dz, level === 2 ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK);
      }
    }
  }
}

function stampTurret(stamper: BlueprintStamper, cx: number, baseY: number, cz: number, level: 1 | 2): void {
  const half = 2;
  const height = FORT_BUILDING_DEFS.turret.heightByLevel[level];
  stamper.pourFootprint(cx, baseY, cz, half);

  // Armored 5x5 plinth (dy = 0..1)
  for (let dy = 0; dy <= 1; dy++) {
    const y = baseY + dy;
    for (let dz = -half; dz <= half; dz++) {
      for (let dx = -half; dx <= half; dx++) {
        const isCorner = Math.abs(dx) === half && Math.abs(dz) === half;
        stamper.set(cx + dx, y, cz + dz, isCorner ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK, {
          foundation: true,
        });
      }
    }
  }

  // Solid 5x5 armored casemate body (dy = 2..height - 2)
  for (let dy = 2; dy <= height - 2; dy++) {
    const y = baseY + dy;
    for (let dz = -half; dz <= half; dz++) {
      for (let dx = -half; dx <= half; dx++) {
        const onEdge = Math.abs(dx) === half || Math.abs(dz) === half;
        const isArmorBand = onEdge && (dy === height - 2 || (level === 2 && dy === 3));
        stamper.set(cx + dx, y, cz + dz, isArmorBand ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK);
      }
    }
  }

  // Top 3x3 steel gun mount ring at dy = height - 1
  const mountY = baseY + height - 1;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const mat = dx === 0 && dz === 0 && level === 2 ? VoxelMaterial.SAND : VoxelMaterial.CHARRED;
      stamper.set(cx + dx, mountY, cz + dz, mat);
    }
  }
}

function stampDepot(stamper: BlueprintStamper, cx: number, baseY: number, cz: number, level: 1 | 2): void {
  const half = 3;
  const height = FORT_BUILDING_DEFS.depot.heightByLevel[level];
  stamper.pourFootprint(cx, baseY, cz, half);

  // 7x7 solid base slab (dy = 0..1)
  for (let dy = 0; dy <= 1; dy++) {
    const y = baseY + dy;
    for (let dz = -half; dz <= half; dz++) {
      for (let dx = -half; dx <= half; dx++) {
        const isCorner = Math.abs(dx) === half && Math.abs(dz) === half;
        const mat = isCorner ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK;
        stamper.set(cx + dx, y, cz + dz, mat, { foundation: true });
      }
    }
  }

  // Solid 5x5 fortified supply house core (dy = 2..height - 2) + thick 2v supply crate stacks on flanks
  for (let dy = 2; dy <= height - 2; dy++) {
    const y = baseY + dy;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const onRim = Math.abs(dx) === 2 || Math.abs(dz) === 2;
        const mat = onRim && dy === 2 ? VoxelMaterial.SAND : VoxelMaterial.ROCK;
        stamper.set(cx + dx, y, cz + dz, mat);
      }
    }
    // Stacked supply crates along X flanks (dy = 2, backed by 5x5 wall so >= 2v thick)
    if (dy === 2) {
      for (const sx of [-3, 3]) {
        for (let dz = -1; dz <= 1; dz++) {
          stamper.set(cx + sx, y, cz + dz, VoxelMaterial.SAND);
        }
      }
    }
  }

  // Thick 2-voxel fortified roof (dy = height - 2 .. height - 1)
  const roofY = baseY + height - 1;
  for (let dz = -2; dz <= 2; dz++) {
    for (let dx = -2; dx <= 2; dx++) {
      const isTrim = level === 2 && (Math.abs(dx) <= 1 && Math.abs(dz) <= 1);
      stamper.set(cx + dx, roofY, cz + dz, isTrim ? VoxelMaterial.SAND : VoxelMaterial.CHARRED);
    }
  }
}

function stampBunker(
  stamper: BlueprintStamper,
  grid: VoxelGrid,
  cx: number,
  baseY: number,
  cz: number,
  level: 1 | 2,
): FortBounds {
  const half = 3;
  stamper.pourFootprint(cx, baseY, cz, half);

  // Pick doorway facing map center
  const toCenterX = grid.sizeX * 0.5 - cx;
  const toCenterZ = grid.sizeZ * 0.5 - cz;
  let doorSide: '+x' | '-x' | '+z' | '-z';
  if (Math.abs(toCenterX) >= Math.abs(toCenterZ)) {
    doorSide = toCenterX >= 0 ? '+x' : '-x';
  } else {
    doorSide = toCenterZ >= 0 ? '+z' : '-z';
  }

  const isDoorway = (dx: number, dz: number): boolean => {
    switch (doorSide) {
      case '+x':
        return dx >= 2 && Math.abs(dz) <= 1;
      case '-x':
        return dx <= -2 && Math.abs(dz) <= 1;
      case '+z':
        return dz >= 2 && Math.abs(dx) <= 1;
      case '-z':
        return dz <= -2 && Math.abs(dx) <= 1;
    }
  };

  // Perimeter 2-voxel-thick walls (dy = 0..2), leaving 3x3x3 hollow interior + walk-in doorway
  for (let dy = 0; dy <= 2; dy++) {
    const y = baseY + dy;
    for (let dz = -half; dz <= half; dz++) {
      for (let dx = -half; dx <= half; dx++) {
        const inside = Math.abs(dx) <= 1 && Math.abs(dz) <= 1;
        if (inside || isDoorway(dx, dz)) {
          stamper.clear(cx + dx, y, cz + dz);
          continue;
        }
        const isCorner = Math.abs(dx) >= 2 && Math.abs(dz) >= 2;
        const mat = isCorner && dy === 2 ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK;
        stamper.set(cx + dx, y, cz + dz, mat, { foundation: dy <= 1 });
      }
    }
  }

  // Thick steel-trimmed overhead roof: 2v thick at Lv.1 (dy = 3..4), 3v thick dome at Lv.2 (dy = 3..5)
  for (let dz = -half; dz <= half; dz++) {
    for (let dx = -half; dx <= half; dx++) {
      stamper.set(cx + dx, baseY + 3, cz + dz, VoxelMaterial.ROCK, { roof: true });
      stamper.set(cx + dx, baseY + 4, cz + dz, VoxelMaterial.CHARRED, { roof: true });
    }
  }
  if (level === 2) {
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const mat = Math.abs(dx) <= 1 && Math.abs(dz) <= 1 ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK;
        stamper.set(cx + dx, baseY + 5, cz + dz, mat, { roof: true });
      }
    }
  }

  return {
    minX: cx - 1,
    minY: baseY,
    minZ: cz - 1,
    maxX: cx + 1,
    maxY: baseY + 2,
    maxZ: cz + 1,
  };
}

function stampBridge(
  stamper: BlueprintStamper,
  grid: VoxelGrid,
  slot: FortSlotDef,
  bridgeTargetSlot?: FortSlotDef | null,
): void {
  const x0 = Math.floor(slot.x);
  const y0 = Math.floor(slot.y);
  const z0 = Math.floor(slot.z);

  const fallbackTargetX = x0 + (x0 < grid.sizeX * 0.5 ? 12 : -12);
  const rawX1 = bridgeTargetSlot
    ? Math.floor(bridgeTargetSlot.x)
    : Math.max(2, Math.min(grid.sizeX - 3, fallbackTargetX));
  const rawY1 = bridgeTargetSlot ? Math.floor(bridgeTargetSlot.y) : y0;
  const rawZ1 = bridgeTargetSlot ? Math.floor(bridgeTargetSlot.z) : z0;

  const fullDx = rawX1 - x0;
  const fullDz = rawZ1 - z0;
  const fullDist = Math.max(1, Math.hypot(fullDx, fullDz));
  const dirX = fullDx / fullDist;
  const dirZ = fullDz / fullDist;
  const perpX = -dirZ;
  const perpZ = dirX;

  // Stop at the outer rim of bridgeTargetSlot's 7x7 footprint (halfXZ = 3) so collapsing a
  // bridge never carves the target slot's pad or an opposing bridge's anchor.
  const targetStopTrim = bridgeTargetSlot && fullDist > 6 ? 4 : 0;
  const spanDist = Math.max(2, fullDist - targetStopTrim);
  const endX = x0 + dirX * spanDist;
  const endZ = z0 + dirZ * spanDist;

  // Flush entry at y0 - 1, gentle 1-voxel-stepped arch, flush exit at rawY1 - 1.
  // Compute one integer deckY per 1-voxel horizontal advance so any two adjacent deck
  // columns differ by at most 1 vertical voxel at any angle or slope.
  const startDeckY = Math.max(2, y0 - 1);
  const endDeckY = Math.max(2, rawY1 - 1);
  const archLift = Math.min(3, Math.max(1, Math.floor(spanDist / 10)));
  const stationCount = Math.max(2, Math.ceil(spanDist));

  const stationDeckY: number[] = [];
  let prevY = startDeckY;
  for (let k = 0; k <= stationCount; k++) {
    const t = k / stationCount;
    let clampedY = Math.round(startDeckY + (endDeckY - startDeckY) * t + Math.sin(t * Math.PI) * archLift);
    if (k > 0) {
      if (clampedY > prevY + 1) clampedY = prevY + 1;
      if (clampedY < prevY - 1) clampedY = prevY - 1;
    }
    clampedY = Math.max(2, Math.min(grid.sizeY - 3, clampedY));
    stationDeckY.push(clampedY);
    prevY = clampedY;
  }

  // Collect deduplicated deck columns first so each (vx, vz) gets one exact projection-indexed deckY
  const deckColumns = new Map<string, { vx: number; vz: number; isEdge: boolean; isAnchorEnd: boolean }>();
  const sampleSteps = Math.max(10, Math.ceil(spanDist * 2.5));
  for (let i = 0; i <= sampleSteps; i++) {
    const t = i / sampleSteps;
    const fx = x0 + (endX - x0) * t;
    const fz = z0 + (endZ - z0) * t;
    const isAnchorEnd = t <= 0.18 || t >= 0.82;

    // 5-voxel-wide deck (lat -2..+2 sampled at 0.5 intervals to prevent diagonal gaps)
    for (let lat = -2; lat <= 2; lat += 0.5) {
      const vx = Math.round(fx + perpX * lat);
      const vz = Math.round(fz + perpZ * lat);
      // Never invade bridgeTargetSlot's 7x7 footprint [rawX1 - 3 .. rawX1 + 3] x [rawZ1 - 3 .. rawZ1 + 3]
      if (bridgeTargetSlot && Math.abs(vx - rawX1) <= 3 && Math.abs(vz - rawZ1) <= 3) {
        continue;
      }
      const isEdge = Math.abs(lat) >= 1.75;
      const key = `${vx},${vz}`;
      const existing = deckColumns.get(key);
      if (!existing) {
        deckColumns.set(key, { vx, vz, isEdge, isAnchorEnd });
      } else {
        // Interior deck wins over outer edge trim; anchor end flag is sticky
        existing.isEdge = existing.isEdge && isEdge;
        existing.isAnchorEnd = existing.isAnchorEnd || isAnchorEnd;
      }
    }
  }

  for (const col of deckColumns.values()) {
    const proj = (col.vx - x0) * dirX + (col.vz - z0) * dirZ;
    const stationIdx = Math.max(0, Math.min(stationCount, Math.round(proj)));
    const deckY = stationDeckY[stationIdx];

    // Top deck surface (ROCK road, CHARRED steel edge trim) + solid CHARRED under-truss (thickness >= 2)
    stamper.set(col.vx, deckY, col.vz, col.isEdge ? VoxelMaterial.CHARRED : VoxelMaterial.ROCK, {
      foundation: col.isAnchorEnd,
    });
    stamper.set(col.vx, deckY - 1, col.vz, VoxelMaterial.CHARRED, {
      foundation: col.isAnchorEnd,
    });

    // Pour solid stone anchor piers down to terrain at both bridgeheads
    if (col.isAnchorEnd) {
      stamper.pourColumn(col.vx, deckY - 2, col.vz, MAX_PAD_DROP);
    }
  }
}

function stampWonder(stamper: BlueprintStamper, cx: number, baseY: number, cz: number): void {
  const half = 3;
  stamper.pourFootprint(cx, baseY, cz, half);

  // Tier 1: 7x7x2 stepped stone monument base with golden (SAND) trim (dy = 0..1)
  for (let dy = 0; dy <= 1; dy++) {
    const y = baseY + dy;
    for (let dz = -half; dz <= half; dz++) {
      for (let dx = -half; dx <= half; dx++) {
        const onRim = Math.abs(dx) === half || Math.abs(dz) === half;
        const mat = dy === 1 && onRim ? VoxelMaterial.SAND : VoxelMaterial.ROCK;
        stamper.set(cx + dx, y, cz + dz, mat, { foundation: true });
      }
    }
  }

  // Tier 2: 5x5x3 marble/stone colonnade (dy = 2..4)
  for (let dy = 2; dy <= 4; dy++) {
    const y = baseY + dy;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const onRim = Math.abs(dx) === 2 || Math.abs(dz) === 2;
        let mat = VoxelMaterial.ROCK;
        if (dy === 4 && onRim) mat = VoxelMaterial.SAND;
        else if (dy === 3 && onRim) mat = VoxelMaterial.SNOW;
        stamper.set(cx + dx, y, cz + dz, mat);
      }
    }
  }

  // Tier 3: 3x3x3 sanctuary (dy = 5..7)
  for (let dy = 5; dy <= 7; dy++) {
    const y = baseY + dy;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const mat = dy === 7 ? VoxelMaterial.SAND : VoxelMaterial.SNOW;
        stamper.set(cx + dx, y, cz + dz, mat);
      }
    }
  }

  // Spire: 2x2x4 thick golden-trimmed obelisk spire (dy = 8..11, >= 2v thick everywhere)
  for (let dy = 8; dy <= 11; dy++) {
    const y = baseY + dy;
    for (let dz = 0; dz <= 1; dz++) {
      for (let dx = 0; dx <= 1; dx++) {
        const mat = dy >= 10 || dy === 8 ? VoxelMaterial.SAND : VoxelMaterial.SNOW;
        stamper.set(cx + dx, y, cz + dz, mat);
      }
    }
  }
}

/**
 * Stamps a destructible voxel Fort structure into `grid` at `slot`, automatically pouring
 * solid `ROCK` foundation columns up to 6 voxels deep over craters (never modifying `y = 0`),
 * using strictly existing `VoxelMaterial` values (`ROCK`, `CHARRED`, `SAND`, `SNOW`).
 */
export function stampFortStructure(
  grid: VoxelGrid,
  slot: FortSlotDef,
  kind: FortBuildingKind,
  level: 1 | 2,
  bridgeTargetSlot?: FortSlotDef | null,
): StampedFortResult {
  const cx = Math.floor(slot.x);
  const baseY = Math.floor(slot.y);
  const cz = Math.floor(slot.z);
  const clampedLevel: 1 | 2 = level === 2 && FORT_BUILDING_DEFS[kind].maxLevel === 2 ? 2 : 1;

  const stamper = new BlueprintStamper(grid);
  let interiorBounds: FortBounds | null = null;

  switch (kind) {
    case 'keep':
      stampKeep(stamper, cx, baseY, cz);
      break;
    case 'watchtower':
      stampWatchtower(stamper, cx, baseY, cz, clampedLevel);
      break;
    case 'turret':
      stampTurret(stamper, cx, baseY, cz, clampedLevel);
      break;
    case 'depot':
      stampDepot(stamper, cx, baseY, cz, clampedLevel);
      break;
    case 'bunker':
      interiorBounds = stampBunker(stamper, grid, cx, baseY, cz, clampedLevel);
      break;
    case 'bridge':
      stampBridge(stamper, grid, slot, bridgeTargetSlot);
      break;
    case 'wonder':
      stampWonder(stamper, cx, baseY, cz);
      break;
  }

  return stamper.finalize(cx, baseY, cz, interiorBounds);
}
