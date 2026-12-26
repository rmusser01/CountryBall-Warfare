import { describe, it, expect } from 'vitest';
import {
  FortBuildingKind,
  FortSlotDef,
  VoxelMaterial,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import {
  SUPER_WEAPONS,
  WEAPON_ORDER,
  createFortsTeamAmmo,
} from '../../src/sim/game/Weapons';
import {
  FORT_BUILDING_DEFS,
  measurePadSupport,
  stampFortStructure,
} from '../../src/sim/game/FortBlueprints';

function makeFlatGrid(sizeX = 64, sizeY = 48, sizeZ = 64, groundTopY = 14): VoxelGrid {
  const grid = new VoxelGrid(sizeX, sizeY, sizeZ);
  for (let z = 0; z < sizeZ; z++) {
    for (let x = 0; x < sizeX; x++) {
      grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      for (let y = 1; y <= groundTopY; y++) {
        grid.set(x, y, z, y === groundTopY ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
  }
  return grid;
}

function makeSlot(id: string, x: number, y: number, z: number, extra: Partial<FortSlotDef> = {}): FortSlotDef {
  return {
    id,
    x,
    y,
    z,
    ownerTeamIndex: 0,
    isKeep: false,
    neighbors: [],
    ...extra,
  };
}

describe('VoxelGrid.carveCrater keep-core protection', () => {
  it('skips carving, charring, and speck-pruning voxels protected by isProtectedVoxel', () => {
    const grid = makeFlatGrid(48, 32, 48, 12);

    // Protect a 3x2x3 core right at the blast center
    const isProtected = (x: number, y: number, z: number): boolean =>
      x >= 23 && x <= 25 && y >= 11 && y <= 12 && z >= 23 && z <= 25;

    const { carvedCount } = grid.carveCrater({ x: 24.5, y: 12.5, z: 24.5 }, 5.0, isProtected);
    expect(carvedCount).toBeGreaterThan(0);

    // All protected voxels remain intact and uncharred
    for (let y = 11; y <= 12; y++) {
      for (let z = 23; z <= 25; z++) {
        for (let x = 23; x <= 25; x++) {
          const expected = y === 12 ? VoxelMaterial.GRASS : VoxelMaterial.ROCK;
          expect(grid.get(x, y, z)).toBe(expected);
        }
      }
    }

    // Unprotected neighbor inside blast radius was carved to AIR
    expect(grid.get(21, 12, 24)).toBe(VoxelMaterial.AIR);

    // Bedrock at y = 0 is never carved
    grid.carveCrater({ x: 24.5, y: 1.5, z: 24.5 }, 6.0, isProtected);
    for (let z = 16; z <= 32; z++) {
      for (let x = 16; x <= 32; x++) {
        expect(grid.get(x, 0, z)).toBe(VoxelMaterial.BEDROCK);
      }
    }
  });

  it('protects even an isolated single protected voxel from speck pruning', () => {
    const grid = new VoxelGrid(24, 24, 24);
    grid.set(12, 10, 12, VoxelMaterial.ROCK);
    grid.set(11, 10, 12, VoxelMaterial.ROCK);

    // Blast right on (11, 10, 12), protecting (12, 10, 12) which becomes an isolated speck
    grid.carveCrater({ x: 11.5, y: 10.5, z: 12.5 }, 1.2, (x, y, z) => x === 12 && y === 10 && z === 12);

    expect(grid.get(11, 10, 12)).toBe(VoxelMaterial.AIR);
    expect(grid.get(12, 10, 12)).toBe(VoxelMaterial.ROCK);
  });

  it('keeps identical 2-argument behavior when no predicate is provided', () => {
    const grid = makeFlatGrid(32, 32, 32, 10);
    const { carvedCount } = grid.carveCrater({ x: 16.5, y: 10.5, z: 16.5 }, 3.0);
    expect(carvedCount).toBeGreaterThan(0);
    expect(grid.get(16, 10, 16)).toBe(VoxelMaterial.AIR);
  });
});

describe('createFortsTeamAmmo', () => {
  it('grants unlimited core breach weapons, exact starter tactical kit, and 0 for unlocked/super weapons', () => {
    const ammo = createFortsTeamAmmo('crates');

    // Every WeaponId is present
    for (const id of WEAPON_ORDER) {
      expect(typeof ammo[id]).toBe('number');
    }

    // Unlimited core breach kit (Infinity matches MatchEngine/Protocol/MatchHud convention)
    for (const id of ['bazooka', 'grenade', 'bat', 'poke', 'blowtorch', 'drill'] as const) {
      expect(ammo[id]).toBe(Infinity);
    }

    // Exact starter tactical kit
    expect(ammo.shotgun).toBe(3);
    expect(ammo.smg).toBe(2);
    expect(ammo.uppercut).toBe(2);
    expect(ammo.battle_axe).toBe(1);
    expect(ammo.girder).toBe(3);
    expect(ammo.jetpack).toBe(2);
    expect(ammo.pogo).toBe(2);
    expect(ammo.parachute).toBe(3);
    expect(ammo.teleport).toBe(1);
    expect(ammo.mortar).toBe(1);

    // Building-unlocked and heavy weapons start at 0
    for (const id of [
      'sniper',
      'homing',
      'falcon',
      'airstrike',
      'napalm_strike',
      'cluster',
      'banana',
      'holy_grenade',
      'dynamite',
      'mine',
      'sticky_clay',
      'freeze',
      'babushka',
      'double_damage',
      'low_gravity',
      'radar',
    ] as const) {
      expect(ammo[id]).toBe(0);
    }

    // Super weapons are 0 in crates/off mode
    for (const id of SUPER_WEAPONS) {
      expect(ammo[id]).toBe(0);
    }
  });

  it('grants 1 of each super weapon in sandbox mode without altering non-super starter counts', () => {
    const sandbox = createFortsTeamAmmo('sandbox');
    for (const id of SUPER_WEAPONS) {
      expect(sandbox[id]).toBe(1);
    }
    expect(sandbox.bazooka).toBe(Infinity);
    expect(sandbox.mortar).toBe(1);
    expect(sandbox.sniper).toBe(0);
  });
});

describe('FortBlueprints', () => {
  it('defines metadata for keep and all 6 constructible buildings with spec-compliant HP and tiers', () => {
    const kinds: FortBuildingKind[] = ['keep', 'watchtower', 'turret', 'depot', 'bunker', 'bridge', 'wonder'];
    for (const kind of kinds) {
      const def = FORT_BUILDING_DEFS[kind];
      expect(def).toBeDefined();
      expect(def.name.length).toBeGreaterThan(0);
      expect(def.icon.length).toBeGreaterThan(0);
      expect(def.tip.length).toBeGreaterThan(0);
    }

    expect(FORT_BUILDING_DEFS.keep.hpByLevel[1]).toBe(350);
    expect(FORT_BUILDING_DEFS.keep.footprintHalfXZ).toBe(6);

    expect(FORT_BUILDING_DEFS.watchtower.maxLevel).toBe(2);
    expect(FORT_BUILDING_DEFS.watchtower.hpByLevel).toEqual({ 1: 120, 2: 180 });
    expect(FORT_BUILDING_DEFS.watchtower.heightByLevel).toEqual({ 1: 10, 2: 13 });

    expect(FORT_BUILDING_DEFS.turret.maxLevel).toBe(2);
    expect(FORT_BUILDING_DEFS.turret.hpByLevel).toEqual({ 1: 150, 2: 225 });

    expect(FORT_BUILDING_DEFS.depot.maxLevel).toBe(2);
    expect(FORT_BUILDING_DEFS.depot.hpByLevel).toEqual({ 1: 130, 2: 195 });

    expect(FORT_BUILDING_DEFS.bunker.maxLevel).toBe(2);
    expect(FORT_BUILDING_DEFS.bunker.hpByLevel).toEqual({ 1: 200, 2: 300 });

    expect(FORT_BUILDING_DEFS.bridge.maxLevel).toBe(1);
    expect(FORT_BUILDING_DEFS.bridge.hpByLevel[1]).toBe(140);

    expect(FORT_BUILDING_DEFS.wonder.maxLevel).toBe(1);
    expect(FORT_BUILDING_DEFS.wonder.hpByLevel[1]).toBe(280);
  });

  it('stamps a 13x13 Keep with 7x7x2 reinforced coreProtectedVoxels using only VoxelMaterial 0..7', () => {
    const grid = makeFlatGrid(64, 48, 64, 14);
    const slot = makeSlot('t0_keep', 32, 15, 32, { isKeep: true });
    const res = stampFortStructure(grid, slot, 'keep', 1);

    expect(res.bounds.maxX - res.bounds.minX + 1).toBe(13);
    expect(res.bounds.maxZ - res.bounds.minZ + 1).toBe(13);
    expect(res.coreProtectedVoxels).toHaveLength(7 * 7 * 2);
    expect(res.foundationVoxels.length).toBeGreaterThanOrEqual(7 * 7 * 2);
    expect(res.structureVoxels.length).toBeGreaterThan(res.foundationVoxels.length);

    // Every stamped voxel is solid and uses ONLY allowed existing VoxelMaterial (ROCK/CHARRED/SAND/SNOW)
    const allowed = new Set([VoxelMaterial.ROCK, VoxelMaterial.CHARRED, VoxelMaterial.SAND, VoxelMaterial.SNOW]);
    for (const v of res.structureVoxels) {
      expect(v.y).toBeGreaterThanOrEqual(1);
      const mat = grid.get(v.x, v.y, v.z);
      expect(allowed.has(mat)).toBe(true);
    }

    // Core plinth voxels are inside foundationVoxels and solid in grid
    const foundationKeys = new Set(res.foundationVoxels.map((v) => `${v.x},${v.y},${v.z}`));
    for (const v of res.coreProtectedVoxels) {
      expect(grid.isSolid(v.x, v.y, v.z)).toBe(true);
      expect(foundationKeys.has(`${v.x},${v.y},${v.z}`)).toBe(true);
    }

    // Decorative 1-voxel parapet merlons at top of walls are NOT in foundationVoxels
    for (const v of res.foundationVoxels) {
      expect(v.y).toBeLessThanOrEqual(slot.y + 1);
    }
  });

  it('stamps all 6 constructible buildings (Lv.1 & Lv.2) with speck-prune-safe walls >= 2v thick and materials 0..7', () => {
    const allowed = new Set([VoxelMaterial.ROCK, VoxelMaterial.CHARRED, VoxelMaterial.SAND, VoxelMaterial.SNOW]);
    const cases: Array<{ kind: FortBuildingKind; level: 1 | 2 }> = [
      { kind: 'watchtower', level: 1 },
      { kind: 'watchtower', level: 2 },
      { kind: 'turret', level: 1 },
      { kind: 'turret', level: 2 },
      { kind: 'depot', level: 1 },
      { kind: 'depot', level: 2 },
      { kind: 'bunker', level: 1 },
      { kind: 'bunker', level: 2 },
      { kind: 'wonder', level: 1 },
    ];

    for (const { kind, level } of cases) {
      const grid = makeFlatGrid(64, 48, 64, 14);
      const slot = makeSlot(`slot_${kind}_${level}`, 20, 15, 32);
      const res = stampFortStructure(grid, slot, kind, level);

      expect(res.structureVoxels.length).toBeGreaterThan(20);
      expect(res.foundationVoxels.length).toBeGreaterThan(0);
      expect(res.topY).toBeGreaterThanOrEqual(slot.y + 3);

      // Verify no duplicate structureVoxels and valid materials 0..7
      const seen = new Set<string>();
      for (const v of res.structureVoxels) {
        const key = `${v.x},${v.y},${v.z}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
        expect(v.y).toBeGreaterThanOrEqual(1);
        const mat = grid.get(v.x, v.y, v.z);
        expect(allowed.has(mat)).toBe(true);
      }

      // Every foundation voxel must have >= 2 solid neighbors (speck-prune safe!)
      for (const v of res.foundationVoxels) {
        let neighbors = 0;
        if (grid.isSolid(v.x - 1, v.y, v.z)) neighbors++;
        if (grid.isSolid(v.x + 1, v.y, v.z)) neighbors++;
        if (grid.isSolid(v.x, v.y - 1, v.z)) neighbors++;
        if (grid.isSolid(v.x, v.y + 1, v.z)) neighbors++;
        if (grid.isSolid(v.x, v.y, v.z - 1)) neighbors++;
        if (grid.isSolid(v.x, v.y, v.z + 1)) neighbors++;
        expect(neighbors).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('stamps Bunker with walk-in interiorBounds and >= 2v thick overhead roofVoxels', () => {
    const grid = makeFlatGrid(64, 48, 64, 14);
    const slot = makeSlot('bunker_slot', 18, 15, 32);
    const res = stampFortStructure(grid, slot, 'bunker', 1);

    expect(res.interiorBounds).not.toBeNull();
    expect(res.roofVoxels.length).toBeGreaterThanOrEqual(9 * 2);

    const ib = res.interiorBounds!;
    // Interior is hollow AIR so countryballs can walk inside
    for (let y = ib.minY; y <= ib.maxY; y++) {
      for (let z = ib.minZ; z <= ib.maxZ; z++) {
        for (let x = ib.minX; x <= ib.maxX; x++) {
          expect(grid.get(x, y, z)).toBe(VoxelMaterial.AIR);
        }
      }
    }

    // Directly overhead above every interior column there are >= 2 solid roof voxels
    for (let z = ib.minZ; z <= ib.maxZ; z++) {
      for (let x = ib.minX; x <= ib.maxX; x++) {
        let roofThick = 0;
        for (let y = ib.maxY + 1; y <= res.topY; y++) {
          if (grid.isSolid(x, y, z)) roofThick++;
        }
        expect(roofThick).toBeGreaterThanOrEqual(2);
      }
    }

    // Center-facing side (+X because slot.x=18 < grid.sizeX/2=32) has an open doorway
    expect(grid.get(slot.x + 2, slot.y, slot.z)).toBe(VoxelMaterial.AIR);
    expect(grid.get(slot.x + 3, slot.y, slot.z)).toBe(VoxelMaterial.AIR);
  });

  it('stamps Fort Bridge spanning a chasm with width >= 4, thickness >= 2, <= 1v steps, and no target pad invasion', () => {
    const grid = new VoxelGrid(64, 48, 64);
    // Two mesas separated by a chasm from x = 22..39 (target island rim at x = 40, target 7x7 pad at 41..47)
    for (let z = 0; z < 64; z++) {
      for (let x = 0; x < 64; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
        if (x <= 21 || x >= 40) {
          for (let y = 1; y <= 14; y++) {
            grid.set(x, y, z, VoxelMaterial.ROCK);
          }
        }
      }
    }

    const startSlot = makeSlot('bh_a', 19, 15, 32, { bridgeTargetSlotId: 'bh_b' });
    const endSlot = makeSlot('bh_b', 44, 15, 32);
    const res = stampFortStructure(grid, startSlot, 'bridge', 1, endSlot);

    expect(res.structureVoxels.length).toBeGreaterThan(80);
    expect(res.foundationVoxels.length).toBeGreaterThan(0);

    // Must never invade bridgeTargetSlot's 7x7 footprint [41..47] x [29..35]
    for (const v of res.structureVoxels) {
      const insideTargetPad = Math.abs(v.x - endSlot.x) <= 3 && Math.abs(v.z - endSlot.z) <= 3;
      expect(insideTargetPad).toBe(false);
    }

    // Every x across the chasm up to the target rim (x = 40) has width >= 4, thickness >= 2, and <= 1v vertical step
    let prevDeckY: number | null = null;
    for (let x = 20; x <= 40; x++) {
      let widthCount = 0;
      const centerDeckY = grid.getSurfaceY(x, 32);
      expect(centerDeckY).toBeGreaterThanOrEqual(14);
      if (prevDeckY !== null) {
        expect(Math.abs(centerDeckY - prevDeckY)).toBeLessThanOrEqual(1);
      }
      prevDeckY = centerDeckY;

      for (let z = 28; z <= 36; z++) {
        const sy = grid.getSurfaceY(x, z);
        if (sy >= 13) {
          widthCount++;
          // At least 2 voxels thick vertically
          expect(grid.isSolid(x, sy, z)).toBe(true);
          expect(grid.isSolid(x, sy - 1, z)).toBe(true);
        }
      }
      expect(widthCount).toBeGreaterThanOrEqual(4);
    }
  });

  it('stamps sloped diagonal Fort Bridge with <= 1v adjacent column steps and zero target 7x7 pad invasion', () => {
    const grid = new VoxelGrid(64, 48, 64);
    for (let z = 0; z < 64; z++) {
      for (let x = 0; x < 64; x++) {
        grid.set(x, 0, z, VoxelMaterial.BEDROCK);
      }
    }
    // Elevated start pad around (14, 14) at y = 14 and higher target island around (40, 38) at y = 20
    for (let z = 9; z <= 19; z++) {
      for (let x = 9; x <= 19; x++) {
        for (let y = 1; y <= 14; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }
    for (let z = 33; z <= 45; z++) {
      for (let x = 35; x <= 47; x++) {
        for (let y = 1; y <= 20; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }

    const startSlot = makeSlot('diag_a', 14, 15, 14, { bridgeTargetSlotId: 'diag_b' });
    const endSlot = makeSlot('diag_b', 40, 21, 38);
    const res = stampFortStructure(grid, startSlot, 'bridge', 1, endSlot);

    // Map each stamped (x, z) column to its highest stamped y
    const colTop = new Map<string, { x: number; z: number; maxY: number; minY: number }>();
    for (const v of res.structureVoxels) {
      // Zero invasion into endSlot's 7x7 footprint
      expect(Math.abs(v.x - endSlot.x) <= 3 && Math.abs(v.z - endSlot.z) <= 3).toBe(false);
      const key = `${v.x},${v.z}`;
      const existing = colTop.get(key);
      if (!existing) {
        colTop.set(key, { x: v.x, z: v.z, maxY: v.y, minY: v.y });
      } else {
        if (v.y > existing.maxY) existing.maxY = v.y;
        if (v.y < existing.minY) existing.minY = v.y;
      }
    }

    expect(colTop.size).toBeGreaterThan(60);

    // Every stamped bridge column is >= 2v thick and differs from orthogonal neighbors by <= 1v
    for (const col of colTop.values()) {
      expect(col.maxY - col.minY + 1).toBeGreaterThanOrEqual(2);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nb = colTop.get(`${col.x + dx},${col.z + dz}`);
        if (nb) {
          expect(Math.abs(col.maxY - nb.maxY)).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('rejects a deep crater in measurePadSupport even when an overhead voxel roof/bridge covers the pad', () => {
    const grid = makeFlatGrid(48, 36, 48, 14);
    const slot = makeSlot('roof_masked', 24, 15, 24);

    // Carve an 8-voxel deep crater beneath the pad (down to y = 6)
    for (let z = 21; z <= 27; z++) {
      for (let x = 21; x <= 27; x++) {
        for (let y = 7; y <= 14; y++) {
          grid.set(x, y, z, VoxelMaterial.AIR);
        }
        // Place a solid overhead bridge/ceiling 6 voxels above slot.y
        grid.set(x, 21, z, VoxelMaterial.ROCK);
        grid.set(x, 22, z, VoxelMaterial.ROCK);
      }
    }

    const support = measurePadSupport(grid, slot, 6.0, 2);
    expect(support.buildable).toBe(false);
    expect(support.maxDrop).toBe(8);
    expect(support.submergedRatio).toBe(1);
  });

  it('cleans up Lv.1 Watchtower outer-ring deck voxels on in-place Lv.2 upgrade leaving zero orphans', () => {
    const grid = makeFlatGrid(48, 48, 48, 14);
    const slot = makeSlot('wt_upgrade', 24, 15, 24);

    stampFortStructure(grid, slot, 'watchtower', 1);
    // Confirm Lv.1 deck outer ring existed at dy = 7, 8
    expect(grid.isSolid(26, slot.y + 7, 24)).toBe(true);
    expect(grid.isSolid(26, slot.y + 8, 24)).toBe(true);

    const lv2 = stampFortStructure(grid, slot, 'watchtower', 2);
    const tracked = new Set(lv2.structureVoxels.map((v) => `${v.x},${v.y},${v.z}`));

    // Outer ring in mid-shaft dy = 5..9 must be cleared to AIR
    for (let dy = 5; dy <= 9; dy++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (Math.abs(dx) === 2 || Math.abs(dz) === 2) {
            expect(grid.get(slot.x + dx, slot.y + dy, slot.z + dz)).toBe(VoxelMaterial.AIR);
          }
        }
      }
    }

    // Every solid voxel inside the 5x5 tower column above ground is tracked in lv2.structureVoxels
    for (let y = slot.y; y <= lv2.topY + 2; y++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          const x = slot.x + dx;
          const z = slot.z + dz;
          if (grid.isSolid(x, y, z)) {
            expect(tracked.has(`${x},${y},${z}`)).toBe(true);
          }
        }
      }
    }
  });

  it('pours foundation down over a 4v crater and rejects pads with > 6v crater or > 50% submerged', () => {
    // Case A: 4-voxel crater under pad -> buildable & pours foundation cleanly
    const grid = makeFlatGrid(48, 36, 48, 14);
    const slot = makeSlot('crater_ok', 24, 15, 24);
    for (let z = 22; z <= 26; z++) {
      for (let x = 22; x <= 26; x++) {
        for (let y = 11; y <= 14; y++) {
          grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }

    const okSupport = measurePadSupport(grid, slot, 6.0, 2);
    expect(okSupport.buildable).toBe(true);
    expect(okSupport.maxDrop).toBe(4);
    expect(okSupport.submergedRatio).toBe(0);

    const stamped = stampFortStructure(grid, slot, 'turret', 1);
    expect(stamped.pouredCount).toBeGreaterThanOrEqual(25 * 4);
    // Poured foundation fills back up to slot.y - 1 = 14
    expect(grid.get(24, 14, 24)).toBe(VoxelMaterial.ROCK);
    expect(grid.get(24, 11, 24)).toBe(VoxelMaterial.ROCK);

    // Case B: 7-voxel deep crater -> rejected (maxDrop > 6)
    const deepGrid = makeFlatGrid(48, 36, 48, 14);
    for (let y = 8; y <= 14; y++) {
      deepGrid.set(24, y, 24, VoxelMaterial.AIR);
    }
    const deepSupport = measurePadSupport(deepGrid, slot, 6.0, 2);
    expect(deepSupport.buildable).toBe(false);
    expect(deepSupport.maxDrop).toBe(7);

    // Case C: > 50% of footprint submerged below waterLevel + 1 -> rejected
    const wetGrid = makeFlatGrid(48, 36, 48, 14);
    for (let z = 22; z <= 26; z++) {
      for (let x = 22; x <= 25; x++) {
        for (let y = 7; y <= 14; y++) {
          wetGrid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }
    const wetSupport = measurePadSupport(wetGrid, slot, 6.0, 2);
    expect(wetSupport.buildable).toBe(false);
    expect(wetSupport.submergedRatio).toBeGreaterThan(0.5);
  });
});
