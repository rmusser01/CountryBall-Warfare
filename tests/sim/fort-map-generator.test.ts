import { describe, it, expect } from 'vitest';
import {
  BiomeId,
  FortTemplateId,
  MAP_SIZE_PRESETS,
  MapSizeId,
  VoxelMaterial,
} from '../../src/sim/game/Types';
import { measurePadSupport } from '../../src/sim/game/FortBlueprints';
import { generateFortArena } from '../../src/sim/voxel/FortMapGenerator';

describe('FortMapGenerator', () => {
  const TEMPLATES: FortTemplateId[] = ['twin_citadels', 'siege_causeway', 'highland_bastion'];
  const SIZES: MapSizeId[] = ['small', 'medium', 'large'];
  const TEAM_COUNTS = [2, 3, 4];

  it('is 100% deterministic for identical seed/template/biome/size/teamCount', () => {
    const a = generateFortArena('fort-seed-42', 'twin_citadels', 'temperate', 'small', 2);
    const b = generateFortArena('fort-seed-42', 'twin_citadels', 'temperate', 'small', 2);

    expect(a.waterLevel).toBe(b.waterLevel);
    expect(a.slots).toEqual(b.slots);
    expect(a.teamSpawnAnchors).toEqual(b.teamSpawnAnchors);
    const rawA = a.grid.rawData();
    const rawB = b.grid.rawData();
    expect(rawA.length).toBe(rawB.length);
    let identical = true;
    for (let i = 0; i < rawA.length; i++) {
      if (rawA[i] !== rawB[i]) {
        identical = false;
        break;
      }
    }
    expect(identical).toBe(true);
  });

  it('generates valid bedrock, diggable subterranean mass, connected slots, and spawns across all templates & team counts', () => {
    const biomes: BiomeId[] = ['temperate', 'alpine', 'desert', 'volcanic'];
    let biomeIdx = 0;

    for (const template of TEMPLATES) {
      for (const teamCount of TEAM_COUNTS) {
        const biome = biomes[biomeIdx++ % biomes.length];
        const arena = generateFortArena(`seed-${template}-${teamCount}`, template, biome, 'small', teamCount);

        expect(arena.grid.sizeX).toBe(MAP_SIZE_PRESETS.small.sizeX);
        expect(arena.grid.sizeY).toBe(MAP_SIZE_PRESETS.small.sizeY);
        expect(arena.grid.sizeZ).toBe(MAP_SIZE_PRESETS.small.sizeZ);
        expect(arena.waterLevel).toBe(MAP_SIZE_PRESETS.small.initialWaterLevel);

        // 1. y = 0 is 100% BEDROCK across entire grid and all voxels use ONLY 0..8 (steel)
        const raw = arena.grid.rawData();
        const sliceStride = arena.grid.sizeX * arena.grid.sizeZ;
        let bedrockIntact = true;
        for (let i = 0; i < sliceStride; i++) {
          if (raw[i] !== VoxelMaterial.BEDROCK) {
            bedrockIntact = false;
            break;
          }
        }
        expect(bedrockIntact).toBe(true);

        let allValidMaterials = true;
        for (let i = 0; i < raw.length; i++) {
          if (raw[i] > VoxelMaterial.STEEL && raw[i] !== VoxelMaterial.ICE && raw[i] !== VoxelMaterial.OIL) {
            allValidMaterials = false;
            break;
          }
        }
        expect(allValidMaterials).toBe(true);

        // 2. Slot structure: each team has 1 Keep + 5 home slots, plus symmetric undirected neighbors
        const slotById = new Map(arena.slots.map((s) => [s.id, s]));
        expect(slotById.size).toBe(arena.slots.length);

        for (const s of arena.slots) {
          for (const nId of s.neighbors) {
            const neighbor = slotById.get(nId);
            expect(neighbor).toBeDefined();
            expect(neighbor!.neighbors).toContain(s.id);
          }
          if (s.bridgeTargetSlotId) {
            expect(slotById.has(s.bridgeTargetSlotId)).toBe(true);
          }
          // Every slot pad must be dry and buildable at full building halfXZ (6 for Keep, 3 for 7x7 buildings)
          const support = measurePadSupport(arena.grid, s, arena.waterLevel, s.isKeep ? 6 : 3);
          expect(support.buildable).toBe(true);
        }

        for (let t = 0; t < teamCount; t++) {
          const teamSlots = arena.slots.filter((s) => s.ownerTeamIndex === t);
          const keeps = teamSlots.filter((s) => s.isKeep);
          expect(keeps).toHaveLength(1);
          expect(teamSlots).toHaveLength(6); // 1 Keep + 5 home slots

          const keep = keeps[0];
          // Must have at least 1 bridgehead linking to a contested slot
          const bridgeheads = teamSlots.filter((s) => Boolean(s.bridgeTargetSlotId));
          expect(bridgeheads.length).toBeGreaterThanOrEqual(1);

          // At least 8 voxels of solid diggable subterranean mass above y = 0 beneath every Keep
          let diggableCount = 0;
          for (let y = 1; y < keep.y; y++) {
            const mat = arena.grid.get(keep.x, y, keep.z);
            if (mat !== VoxelMaterial.AIR && mat !== VoxelMaterial.BEDROCK) {
              diggableCount++;
            }
          }
          expect(diggableCount).toBeGreaterThanOrEqual(8);

          // All 5 home slots are reachable from Keep via home slots in neighbors
          const visited = new Set<string>([keep.id]);
          const queue = [keep.id];
          while (queue.length > 0) {
            const cur = slotById.get(queue.shift()!)!;
            for (const nId of cur.neighbors) {
              const n = slotById.get(nId)!;
              if (n.ownerTeamIndex === t && !visited.has(nId)) {
                visited.add(nId);
                queue.push(nId);
              }
            }
          }
          expect(visited.size).toBe(6);

          // Valid dry, solid teamSpawnAnchors (>= 6 per team, outside Keep's 13x13 footprint)
          const anchors = arena.teamSpawnAnchors[t];
          expect(anchors.length).toBeGreaterThanOrEqual(6);
          for (const a of anchors) {
            const ix = Math.floor(a.x);
            const iz = Math.floor(a.z);
            const surfY = arena.grid.getSurfaceY(ix, iz);
            expect(surfY).toBeGreaterThanOrEqual(Math.ceil(arena.waterLevel) + 1);
            expect(Math.floor(a.y)).toBe(surfY + 1);
            expect(arena.grid.get(ix, surfY + 1, iz)).toBe(VoxelMaterial.AIR);
            expect(arena.grid.get(ix, surfY + 2, iz)).toBe(VoxelMaterial.AIR);
            // Outside Keep 13x13 wall face (+-7) with >= 1.5v clearance for countryball collision radius
            expect(Math.max(Math.abs(ix - keep.x), Math.abs(iz - keep.z))).toBeGreaterThanOrEqual(8);
          }
        }
      }
    }
  });

  it('scales across small, medium, and large map presets and places 2 contested slots on medium/large siege_causeway', () => {
    for (const size of SIZES) {
      const arena = generateFortArena('size-check', 'siege_causeway', 'alpine', size, 2);
      const preset = MAP_SIZE_PRESETS[size];
      expect(arena.grid.sizeX).toBe(preset.sizeX);
      expect(arena.grid.sizeY).toBe(preset.sizeY);
      expect(arena.grid.sizeZ).toBe(preset.sizeZ);
      expect(arena.waterLevel).toBe(preset.initialWaterLevel);

      const neutralSlots = arena.slots.filter((s) => s.ownerTeamIndex === null);
      if (size === 'small') {
        expect(neutralSlots.length).toBeGreaterThanOrEqual(1);
        expect(neutralSlots.length).toBeLessThanOrEqual(2);
      } else {
        expect(neutralSlots).toHaveLength(2);
      }
    }
  });

  it('produces mirror-symmetric terrain and keeps for 2-team twin_citadels and siege_causeway', () => {
    for (const template of ['twin_citadels', 'siege_causeway'] as const) {
      const arena = generateFortArena('symmetry-test', template, 'temperate', 'small', 2);
      const { grid } = arena;
      const keep0 = arena.slots.find((s) => s.ownerTeamIndex === 0 && s.isKeep)!;
      const keep1 = arena.slots.find((s) => s.ownerTeamIndex === 1 && s.isKeep)!;

      expect(keep0.y).toBe(keep1.y);
      expect(keep0.x + keep1.x).toBe(grid.sizeX - 1);
      expect(keep0.z).toBe(keep1.z);

      // Sample across the grid to verify mirror symmetry
      for (let z = 12; z < grid.sizeZ - 12; z += 4) {
        for (let x = 12; x < grid.sizeX / 2; x += 4) {
          const mirrorX = grid.sizeX - 1 - x;
          expect(grid.getSurfaceY(x, z)).toBe(grid.getSurfaceY(mirrorX, z));
        }
      }
    }
  });

  it('produces seeded asymmetrical highland_bastion with balanced Keep elevation bands', () => {
    const arena = generateFortArena('asymm-bastion-7', 'highland_bastion', 'desert', 'medium', 2);
    const keep0 = arena.slots.find((s) => s.ownerTeamIndex === 0 && s.isKeep)!;
    const keep1 = arena.slots.find((s) => s.ownerTeamIndex === 1 && s.isKeep)!;

    // Balanced keep elevation band (within 4 voxels of each other)
    expect(Math.abs(keep0.y - keep1.y)).toBeLessThanOrEqual(4);

    // Truly asymmetrical terrain (at least some mirrored samples differ)
    let diffCount = 0;
    for (let z = 24; z < arena.grid.sizeZ - 24; z += 6) {
      for (let x = 24; x < arena.grid.sizeX / 2 - 6; x += 6) {
        const mirrorX = arena.grid.sizeX - 1 - x;
        if (arena.grid.getSurfaceY(x, z) !== arena.grid.getSurfaceY(mirrorX, z)) {
          diffCount++;
        }
      }
    }
    expect(diffCount).toBeGreaterThan(5);
  });

  it('enforces non-overlapping Keep/slot footprints, buildable pads (halfXZ 6/3), and spawn clearance >= 8 across ALL templates, team counts, and sizes', () => {
    for (const template of TEMPLATES) {
      for (const mapSize of SIZES) {
        for (const teamCount of TEAM_COUNTS) {
          const arena = generateFortArena(
            `matrix-${template}-${mapSize}-${teamCount}`,
            template,
            'temperate',
            mapSize,
            teamCount,
          );

          // 1. Every slot pad is buildable at full footprint radius (6 for Keep, 3 for 7x7 buildings)
          for (const s of arena.slots) {
            const halfXZ = s.isKeep ? 6 : 3;
            const support = measurePadSupport(arena.grid, s, arena.waterLevel, halfXZ);
            expect(support.buildable).toBe(true);
            expect(s.x - halfXZ).toBeGreaterThanOrEqual(1);
            expect(s.x + halfXZ).toBeLessThanOrEqual(arena.grid.sizeX - 2);
            expect(s.z - halfXZ).toBeGreaterThanOrEqual(1);
            expect(s.z + halfXZ).toBeLessThanOrEqual(arena.grid.sizeZ - 2);
          }

          // 2. Pairwise Chebyshev separation: (keep, any) >= 11, (nonKeep, nonKeep) >= 8
          for (let i = 0; i < arena.slots.length; i++) {
            const a = arena.slots[i];
            for (let j = i + 1; j < arena.slots.length; j++) {
              const b = arena.slots[j];
              const cheb = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
              const minRequired = a.isKeep || b.isKeep ? 11 : 8;
              expect(cheb).toBeGreaterThanOrEqual(minRequired);
            }
          }

          // 3. Spawn anchors have >= 8 Chebyshev clearance from their Keep
          for (let t = 0; t < teamCount; t++) {
            const keep = arena.slots.find((s) => s.ownerTeamIndex === t && s.isKeep)!;
            expect(arena.teamSpawnAnchors[t].length).toBeGreaterThanOrEqual(6);
            for (const anchor of arena.teamSpawnAnchors[t]) {
              const cheb = Math.max(
                Math.abs(Math.floor(anchor.x) - keep.x),
                Math.abs(Math.floor(anchor.z) - keep.z),
              );
              expect(cheb).toBeGreaterThanOrEqual(8);
            }
          }
        }
      }
    }
  });
});
