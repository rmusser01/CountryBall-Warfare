import { describe, it, expect } from 'vitest';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { EditorHistory } from '../../src/sim/editor/EditorHistory';
import {
  MAX_CBMAP_BYTES,
  MAX_CUSTOM_FORT_SLOTS,
  MAX_CUSTOM_SPAWNS,
  encodeVoxelsRle,
  parseCustomMapJson,
} from '../../src/sim/editor/CustomMapFormat';
import { getFortMaxBridgeSpan } from '../../src/sim/editor/FortSlotGraph';
import { VoxelMaterial, type FortTemplateId } from '../../src/sim/game/Types';
import { generateIsland } from '../../src/sim/voxel/IslandGenerator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

describe('EditorSession brushes, undo/redo, templates & spawn pins', () => {
  it('dirty = true counts an edit; dirty = false does not', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const n = s.editCount;
    s.dirty = true;
    expect(s.editCount).toBe(n + 1);
    s.dirty = false;
    expect(s.editCount).toBe(n + 1);
    expect(s.dirty).toBe(false);
    const y = s.grid.getSurfaceY(64, 64);
    s.tool = 'add';
    s.beginStroke();
    s.applyDab({ x: 64.5, y: y + 1, z: 64.5 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -0.5, z: 1 }, true);
    s.commitStroke();
    expect(s.editCount).toBe(n + 2);
    expect(s.dirty).toBe(true);
  });

  it('supports Add with drag spacing, Smart Auto-Grass buried cleanup, Carve, Paint, Raise, Flatten, and Tunnel', () => {
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const baseY = session.grid.getSurfaceY(64, 64);
    expect(baseY).toBeGreaterThan(session.waterLevel);

    // 1. Add with GRASS + autoGrass -> top voxel GRASS, buried old GRASS becomes DIRT
    session.tool = 'add';
    session.shape = 'sphere';
    session.material = VoxelMaterial.GRASS;
    session.radius = 3;
    session.autoGrass = true;

    session.beginStroke();
    const firstChanged = session.applyDab(
      { x: 64.5, y: baseY + 1, z: 64.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -0.5, z: 1 },
      true,
    );
    expect(firstChanged).toBeGreaterThan(0);
    // Tiny drag move (< 0.55 * radius) should be throttled (0 changes)
    const throttled = session.applyDab(
      { x: 65.0, y: baseY + 1, z: 64.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -0.5, z: 1 },
      false,
    );
    expect(throttled).toBe(0);
    session.commitStroke();

    const newTop = session.grid.getSurfaceY(64, 64);
    expect(newTop).toBeGreaterThan(baseY);
    expect(session.grid.get(64, newTop, 64)).toBe(VoxelMaterial.GRASS);
    expect(session.grid.get(64, baseY, 64)).toBe(VoxelMaterial.DIRT); // buried grass cleaned!

    // Undo restores exact prior surface including previously buried GRASS
    expect(session.undo().gridChanged).toBe(true);
    expect(session.grid.getSurfaceY(64, 64)).toBe(baseY);
    expect(session.grid.get(64, baseY, 64)).toBe(VoxelMaterial.GRASS);
    expect(session.redo().gridChanged).toBe(true);
    expect(session.grid.getSurfaceY(64, 64)).toBe(newTop);
    expect(session.grid.get(64, baseY, 64)).toBe(VoxelMaterial.DIRT);

    // 2. Tunnel (Level XZ mode ignores steep downward camera pitch)
    session.tool = 'tunnel';
    session.tunnelMode = 'level';
    session.radius = 2;
    session.beginStroke();
    session.applyDab(
      { x: 64.5, y: baseY - 2, z: 64.5 },
      { x: -1, y: 0, z: 0 },
      { x: 0.7, y: -0.7, z: 0 },
      true,
    );
    session.commitStroke();
    // Horizontal bore carved along +X at y = baseY - 2, NOT down into seabed
    expect(session.grid.isSolid(68, baseY - 2, 64)).toBe(false);
    expect(session.grid.get(68, 0, 64)).toBe(VoxelMaterial.BEDROCK);

    // 3. Paint recolors without adding voxels
    session.tool = 'paint';
    session.material = VoxelMaterial.SNOW;
    session.beginStroke();
    session.applyDab(
      { x: 50.5, y: baseY + 0.5, z: 50.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -1, z: 0 },
      true,
    );
    session.commitStroke();
    expect(session.grid.get(50, baseY, 50)).toBe(VoxelMaterial.SNOW);
    expect(session.grid.get(50, baseY + 1, 50)).toBe(VoxelMaterial.AIR);

    // 4. Flatten locks targetY and brings neighboring columns to targetY
    session.tool = 'flatten';
    session.radius = 3;
    session.beginStroke(baseY + 2);
    session.applyDab(
      { x: 40.5, y: baseY + 2, z: 40.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -1, z: 0 },
      true,
    );
    session.commitStroke();
    expect(session.grid.getSurfaceY(40, 40)).toBe(baseY + 2);

    // 5. Raise lifts columns by +1 and cleans buried GRASS -> DIRT
    session.tool = 'raise';
    session.material = VoxelMaterial.GRASS;
    session.autoGrass = true;
    session.radius = 2;
    const beforeRaiseY = session.grid.getSurfaceY(75, 75);
    expect(session.grid.get(75, beforeRaiseY, 75)).toBe(VoxelMaterial.GRASS);
    session.beginStroke();
    session.applyDab(
      { x: 75.5, y: beforeRaiseY + 0.5, z: 75.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -1, z: 0 },
      true,
    );
    session.commitStroke();
    expect(session.grid.getSurfaceY(75, 75)).toBe(beforeRaiseY + 1);
    expect(session.grid.get(75, beforeRaiseY + 1, 75)).toBe(VoxelMaterial.GRASS);
    expect(session.grid.get(75, beforeRaiseY, 75)).toBe(VoxelMaterial.DIRT);

    // 6. Carve removes terrain while respecting y = 0 bedrock
    session.tool = 'carve';
    session.shape = 'cube';
    session.radius = 2;
    session.beginStroke();
    session.applyDab(
      { x: 75.5, y: beforeRaiseY + 1, z: 75.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -1, z: 0 },
      true,
    );
    session.commitStroke();
    expect(session.grid.isSolid(75, beforeRaiseY + 1, 75)).toBe(false);
    expect(session.grid.get(75, 0, 75)).toBe(VoxelMaterial.BEDROCK);
  });

  it('supports Tunnel free 3D mode, cylinder shape, and strictly clamps writes away from bedrock and outer borders', () => {
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const baseY = session.grid.getSurfaceY(64, 64);

    // Free-mode tunnel angled downward carves diagonally along 3D cameraDir
    session.tool = 'tunnel';
    session.tunnelMode = 'free';
    session.radius = 2;
    session.beginStroke();
    session.applyDab(
      { x: 64.5, y: baseY, z: 64.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0.7071, y: -0.7071, z: 0 },
      true,
    );
    session.commitStroke();
    // At distance ~3.5 along (0.707, -0.707, 0): (67, baseY - 2, 64) should be carved
    expect(session.grid.isSolid(67, baseY - 2, 64)).toBe(false);

    // Carve right at bedrock & outer boundary never breaks y = 0 or x = 0 / x = sizeX - 1
    session.tool = 'carve';
    session.shape = 'cylinder';
    session.radius = 4;
    session.beginStroke();
    session.applyDab({ x: 0.5, y: 0.5, z: 0.5 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -1, z: 0 }, true);
    session.commitStroke();
    expect(session.grid.get(0, 0, 0)).toBe(VoxelMaterial.BEDROCK);
    expect(session.grid.get(1, 0, 1)).toBe(VoxelMaterial.BEDROCK);

    // Add right at ceiling / edge never writes y >= sizeY - 2 or x === 0
    session.tool = 'add';
    session.shape = 'cube';
    session.material = VoxelMaterial.ROCK;
    session.radius = 4;
    session.beginStroke();
    session.applyDab(
      { x: 0.5, y: session.grid.sizeY - 1, z: 0.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -1, z: 0 },
      true,
    );
    session.commitStroke();
    expect(session.grid.get(0, session.grid.sizeY - 3, 0)).toBe(VoxelMaterial.AIR);
    expect(session.grid.get(1, session.grid.sizeY - 2, 1)).toBe(VoxelMaterial.AIR);
    expect(session.grid.get(1, session.grid.sizeY - 1, 1)).toBe(VoxelMaterial.AIR);
  });

  it('makes starter template wipes undoable via RLE snapshots and preserves edits on center-copy resize', () => {
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    expect(session.hasPlayableDryLand(2)).toBe(true);

    // Blank Ocean wipe is undoable!
    session.applyBlankOceanTemplate();
    expect(session.hasPlayableDryLand(2)).toBe(false);
    expect(session.undo().gridChanged).toBe(true);
    expect(session.hasPlayableDryLand(2)).toBe(true);

    // Procedural template wipe is also undoable and restores previous biome & voxels
    session.applyProceduralTemplate('alpine_ridge', 'alpine', 'test-seed-1');
    expect(session.biome).toBe('alpine');
    expect(session.hasPlayableDryLand(2)).toBe(true);
    const undoProc = session.undo();
    expect(undoProc.gridChanged).toBe(true);
    expect(undoProc.biomeChanged).toBe(true);
    expect(session.biome).toBe('temperate');

    // Country template generation is also undoable via Ctrl+Z (undo()) and restores prior voxels & biome
    const beforeCountryRaw = new Uint8Array(session.grid.rawData());
    const bytesEqual = (a: Uint8Array, b: Uint8Array): boolean => {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
      }
      return true;
    };
    session.applyProceduralTemplate('country', 'volcanic', 'country-editor-seed', {
      layout: 'single',
      countries: ['japan'],
    });
    expect(session.biome).toBe('volcanic');
    expect(session.hasPlayableDryLand(2)).toBe(true);
    expect(bytesEqual(session.grid.rawData(), beforeCountryRaw)).toBe(false);
    const undoCountry = session.undo();
    expect(undoCountry.gridChanged).toBe(true);
    expect(undoCountry.biomeChanged).toBe(true);
    expect(session.biome).toBe('temperate');
    expect(bytesEqual(session.grid.rawData(), beforeCountryRaw)).toBe(true);

    // Center-copy resize Small -> Medium preserves center island & translates spawn pin
    const topY = session.grid.getSurfaceY(64, 64);
    session.placeOrToggleSpawn({ x: 64.5, y: topY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 });
    expect(session.spawns).toHaveLength(1);

    expect(session.wouldCropSolidTerrain('medium')).toBe(false);
    session.resizeMapSize('medium');
    expect(session.grid.sizeX).toBe(192);
    expect(session.grid.getSurfaceY(96, 96)).toBe(topY);
    expect(session.spawns[0].x).toBe(96.5);
    expect(session.spawns[0].z).toBe(96.5);
    expect(session.history.canUndo).toBe(true);

    // Building dry terrain near Medium border triggers wouldCropSolidTerrain('small')
    session.grid.set(10, 12, 10, VoxelMaterial.ROCK);
    expect(session.wouldCropSolidTerrain('small')).toBe(true);
  });

  it('resize is one undo step and undo/redo swap the grid size back', () => {
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const topY = session.grid.getSurfaceY(40, 40);
    session.tool = 'paint';
    session.material = VoxelMaterial.SNOW;
    session.beginStroke();
    session.applyDab({ x: 40.5, y: topY + 0.5, z: 40.5 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -0.5, z: 1 }, true);
    session.commitStroke();
    expect(session.grid.get(40, topY, 40)).toBe(VoxelMaterial.SNOW);
    const cy = session.grid.getSurfaceY(64, 64);
    session.placeOrToggleSpawn({ x: 64.5, y: cy + 1, z: 64.5 }, { x: 0, y: 1, z: 0 });
    session.resizeMapSize('medium');

    const u1 = session.undo();
    expect(u1.sizeChanged).toBe(true);
    expect(session.grid.sizeX).toBe(128);
    expect(session.mapSize).toBe('small');
    expect(session.spawns[0].x).toBe(64.5);
    expect(session.grid.getSurfaceY(64, 64)).toBe(cy);
    session.undo();
    session.undo();
    expect(session.grid.get(40, topY, 40)).toBe(VoxelMaterial.GRASS);
    session.redo();
    session.redo();
    const r = session.redo();
    expect(r.sizeChanged).toBe(true);
    expect(session.grid.sizeX).toBe(192);
    expect(session.spawns[0].x).toBe(96.5);
    expect(session.grid.get(72, topY, 72)).toBe(VoxelMaterial.SNOW);
  });

  it('resize during an open stroke commits it first', () => {
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const y = session.grid.getSurfaceY(64, 64);
    session.tool = 'add';
    session.beginStroke();
    session.applyDab({ x: 64.5, y: y + 1, z: 64.5 }, { x: 0, y: 1, z: 0 }, { x: 0, y: -0.5, z: 1 }, true);
    session.resizeMapSize('medium');
    expect(session.history.undoCount).toBe(2);
    session.undo();
    session.undo();
    expect(session.grid.sizeX).toBe(128);
    expect(session.grid.getSurfaceY(64, 64)).toBe(y);
  });

  it('enforces spawn pin toggle (<1.8v), minimum spacing (<2.5v), max cap (20), top-face & headroom rules, and real-time submerged validation', () => {
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const topY = session.grid.getSurfaceY(64, 64);

    // Side face (hitNormal.y <= 0.5) rejected
    expect(
      session.placeOrToggleSpawn({ x: 64.5, y: topY + 1, z: 64.5 }, { x: 1, y: 0, z: 0 }).action,
    ).toBe('rejected');

    expect(
      session.placeOrToggleSpawn({ x: 64.5, y: topY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 }).action,
    ).toBe('placed');
    // Too close (2.0v away -> between 1.8 and 2.5 -> rejected)
    expect(
      session.placeOrToggleSpawn({ x: 66.5, y: topY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 }).action,
    ).toBe('rejected');
    // Valid second pin 5v away
    expect(
      session.placeOrToggleSpawn({ x: 69.5, y: topY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 }).action,
    ).toBe('placed');
    expect(session.spawns).toHaveLength(2);
    expect(session.getValidSpawnCount()).toBe(2);

    // Blocking headroom marks pin blocked
    session.grid.set(69, topY + 2, 64, VoxelMaterial.ROCK);
    expect(session.validateSpawnPin(session.spawns[1])).toBe('blocked');
    expect(session.getValidSpawnCount()).toBe(1);
    session.grid.set(69, topY + 2, 64, VoxelMaterial.AIR);

    // Raising water above pin marks it submerged
    session.setWaterLevelPreview(topY + 2);
    expect(session.validateSpawnPin(session.spawns[0])).toBe('submerged');
    expect(session.getValidSpawnCount()).toBe(0);

    // Clicking within 1.8v of existing pin removes it (even while submerged)
    expect(
      session.placeOrToggleSpawn({ x: 64.8, y: topY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 }).action,
    ).toBe('removed');
    expect(session.spawns).toHaveLength(1);

    // Undo restores removed spawn pin
    expect(session.undo().spawnsChanged).toBe(true);
    expect(session.spawns).toHaveLength(2);

    // Reset water and test MAX_CUSTOM_SPAWNS (20) cap
    session.commitWaterLevel(topY + 2, 6.0);
    expect(session.waterLevel).toBe(6.0);
    let placed = session.spawns.length;
    for (let z = 44; z <= 84 && placed < MAX_CUSTOM_SPAWNS + 2; z += 4) {
      for (let x = 44; x <= 84 && placed < MAX_CUSTOM_SPAWNS + 2; x += 4) {
        const res = session.placeOrToggleSpawn(
          { x: x + 0.5, y: topY + 1, z: z + 0.5 },
          { x: 0, y: 1, z: 0 },
        );
        if (res.action === 'placed') placed++;
      }
    }
    expect(session.spawns).toHaveLength(MAX_CUSTOM_SPAWNS);
    // 21st placement rejected
    const overCap = session.placeOrToggleSpawn(
      { x: 80.5, y: topY + 1, z: 80.5 },
      { x: 0, y: 1, z: 0 },
    );
    expect(overCap.action).toBe('rejected');
  });

  it('caps EditorHistory at 40 entries FIFO, marks only touched chunks dirty on undo/redo, and round-trips CustomMapData', () => {
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const baseY = session.grid.getSurfaceY(64, 64);

    // Drain initial dirty chunks
    session.grid.drainDirtyChunks();

    // Perform 45 distinct water commits -> FIFO caps at 40
    for (let i = 0; i < 45; i++) {
      const before = 2 + (i % 10) * 0.5;
      const after = before + 0.5;
      session.commitWaterLevel(before, after);
    }
    expect(session.history.undoCount).toBe(40);

    // Sparse voxel edit in chunk (4, 4) -> undo only marks local chunk(s) dirty, NOT all 64 chunks
    session.tool = 'paint';
    session.material = VoxelMaterial.ROCK;
    session.radius = 1;
    session.beginStroke();
    session.applyDab(
      { x: 68.5, y: baseY + 0.5, z: 68.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -1, z: 0 },
      true,
    );
    session.commitStroke();
    session.grid.drainDirtyChunks();

    expect(session.undo().gridChanged).toBe(true);
    const dirtyAfterUndo = session.grid.drainDirtyChunks();
    expect(dirtyAfterUndo.length).toBeGreaterThan(0);
    expect(dirtyAfterUndo.length).toBeLessThanOrEqual(4);

    // Serialization round-trip via toCustomMapData & fromCustomMap
    session.name = 'My Fortress';
    const exported = session.toCustomMapData('fort_01');
    const parsed = parseCustomMapJson(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const restored = EditorSession.fromCustomMap(parsed.map, parsed.grid);
      expect(restored.mapId).toBe('fort_01');
      expect(restored.name).toBe('My Fortress');
      expect(restored.grid.getSurfaceY(64, 64)).toBe(baseY);
      expect(restored.dirty).toBe(false);
    }
  });

  it('aligns hasPlayableDryLand elevation bounds with SpawnValidator (rejects y === floor(waterLevel), accepts y >= waterLevel + 1)', () => {
    const session = new EditorSession({
      mapSize: 'small',
      biome: 'temperate',
      starter: 'ocean',
      waterLevel: 6.0,
    });
    expect(session.hasPlayableDryLand(2)).toBe(false);

    // Build two spaced columns topped exactly at y === Math.floor(waterLevel) (6) -> rejected
    const waterFloorY = Math.floor(session.waterLevel);
    for (let y = 2; y <= waterFloorY; y++) {
      session.grid.set(50, y, 50, VoxelMaterial.SAND);
      session.grid.set(70, y, 70, VoxelMaterial.SAND);
    }
    expect(session.hasPlayableDryLand(2)).toBe(false);

    // Build two spaced columns above sizeY - 8 (e.g. y = sizeY - 7) -> also rejected by SpawnValidator cap
    const tooHighY = session.grid.sizeY - 7;
    session.grid.set(55, tooHighY, 55, VoxelMaterial.ROCK);
    session.grid.set(75, tooHighY, 75, VoxelMaterial.ROCK);
    expect(session.hasPlayableDryLand(2)).toBe(false);

    // Raise the two interior columns to y === waterLevel + 1 (7) -> passes!
    session.grid.set(50, waterFloorY + 1, 50, VoxelMaterial.GRASS);
    session.grid.set(70, waterFloorY + 1, 70, VoxelMaterial.GRASS);
    expect(session.hasPlayableDryLand(2)).toBe(true);
  });

  it('flushes active brush strokes before undo(), redo(), and template wipes so subsequent commitStroke() cannot corrupt history', () => {
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const baseY = session.grid.getSurfaceY(64, 64);

    // 1. Mid-stroke undo() commits and undoes the in-progress stroke; trailing commitStroke() is a no-op
    session.tool = 'add';
    session.material = VoxelMaterial.ROCK;
    session.radius = 2;
    session.beginStroke();
    const addedMidStroke = session.applyDab(
      { x: 64.5, y: baseY + 1, z: 64.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -1, z: 0 },
      true,
    );
    expect(addedMidStroke).toBeGreaterThan(0);
    expect(session.grid.getSurfaceY(64, 64)).toBeGreaterThan(baseY);

    const undoMid = session.undo();
    expect(undoMid.applied).toBe(true);
    expect(undoMid.gridChanged).toBe(true);
    expect(session.grid.getSurfaceY(64, 64)).toBe(baseY);
    expect(session.history.canRedo).toBe(true);

    // Pointer-up commitStroke() after mid-stroke undo must not push stale deltas or wipe redoStack
    expect(session.commitStroke()).toBe(0);
    expect(session.history.canRedo).toBe(true);
    expect(session.history.undoCount).toBe(0);

    // Redo restores the flushed mid-stroke sculpt cleanly
    expect(session.redo().gridChanged).toBe(true);
    const sculptedY = session.grid.getSurfaceY(64, 64);
    expect(sculptedY).toBeGreaterThan(baseY);

    // 2. Mid-stroke applyBlankOceanTemplate() commits the stroke before capturing snapshot
    session.beginStroke();
    const paintChanged = session.applyDab(
      { x: 50.5, y: baseY + 1, z: 50.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -1, z: 0 },
      true,
    );
    expect(paintChanged).toBeGreaterThan(0);
    const secondSculptY = session.grid.getSurfaceY(50, 50);

    session.applyBlankOceanTemplate();
    expect(session.hasPlayableDryLand(2)).toBe(false);
    // Trailing commitStroke() must be a no-op and leave history intact
    expect(session.commitStroke()).toBe(0);

    // Undo #1 restores pre-wipe grid (including the mid-stroke sculpt at (50, 50))
    expect(session.undo().gridChanged).toBe(true);
    expect(session.grid.getSurfaceY(50, 50)).toBe(secondSculptY);
    expect(session.grid.getSurfaceY(64, 64)).toBe(sculptedY);

    // Undo #2 undoes the flushed mid-stroke sculpt at (50, 50) cleanly
    expect(session.undo().gridChanged).toBe(true);
    expect(session.grid.getSurfaceY(50, 50)).toBe(baseY);
    expect(session.grid.getSurfaceY(64, 64)).toBe(sculptedY);
  });

  it('shrinks Medium to Small strictly within editable interior bounds so edges (x/z = 0, 127) and ceiling (y >= 62) stay free of y >= 2 solid voxels', () => {
    const session = new EditorSession({ mapSize: 'medium', biome: 'temperate', starter: 'ocean' });

    // Single voxel placed right on what would become Small's uncarvable edge (nx = 0 -> x = 32) or ceiling (y = 62)
    session.grid.set(32, 12, 96, VoxelMaterial.ROCK);
    expect(session.wouldCropSolidTerrain('small')).toBe(true);
    session.grid.set(32, 12, 96, VoxelMaterial.AIR);

    session.grid.set(96, 62, 96, VoxelMaterial.ROCK);
    expect(session.wouldCropSolidTerrain('small')).toBe(true);
    session.grid.set(96, 62, 96, VoxelMaterial.AIR);

    // Fill the entire Medium grid above y = 1 (including edges and y = 62..69)
    const raw = session.grid.rawData();
    const layer = session.grid.sizeX * session.grid.sizeZ;
    raw.fill(VoxelMaterial.ROCK, layer * 2, layer * (session.grid.sizeY - 2));
    expect(session.wouldCropSolidTerrain('small')).toBe(true);

    expect(session.resizeMapSize('small')).toBe(true);
    expect(session.grid.sizeX).toBe(128);
    expect(session.grid.sizeY).toBe(64);
    expect(session.grid.sizeZ).toBe(128);

    // Outer border columns (x = 0, x = 127, z = 0, z = 127) must have BEDROCK at y=0, SAND at y=1, and AIR for all y >= 2
    let borderBedrockErr = 0;
    let borderSandErr = 0;
    let borderAirErr = 0;
    for (let z = 0; z < 128; z++) {
      for (const x of [0, 127]) {
        if (session.grid.get(x, 0, z) !== VoxelMaterial.BEDROCK) borderBedrockErr++;
        if (session.grid.get(x, 1, z) !== VoxelMaterial.SAND) borderSandErr++;
        for (let y = 2; y < 64; y++) {
          if (session.grid.get(x, y, z) !== VoxelMaterial.AIR) borderAirErr++;
        }
      }
    }
    for (let x = 0; x < 128; x++) {
      for (const z of [0, 127]) {
        if (session.grid.get(x, 0, z) !== VoxelMaterial.BEDROCK) borderBedrockErr++;
        if (session.grid.get(x, 1, z) !== VoxelMaterial.SAND) borderSandErr++;
        for (let y = 2; y < 64; y++) {
          if (session.grid.get(x, y, z) !== VoxelMaterial.AIR) borderAirErr++;
        }
      }
    }
    expect(borderBedrockErr).toBe(0);
    expect(borderSandErr).toBe(0);
    expect(borderAirErr).toBe(0);

    // Ceiling layers y >= 62 must be completely free of solid voxels
    let ceilingSolidCount = 0;
    for (let y = 62; y < 64; y++) {
      for (let z = 0; z < 128; z++) {
        for (let x = 0; x < 128; x++) {
          if (session.grid.get(x, y, z) !== VoxelMaterial.AIR) ceilingSolidCount++;
        }
      }
    }
    expect(ceilingSolidCount).toBe(0);

    // Editable interior corners & center were preserved
    expect(session.grid.get(1, 2, 1)).toBe(VoxelMaterial.ROCK);
    expect(session.grid.get(64, 61, 64)).toBe(VoxelMaterial.ROCK);
    expect(session.grid.get(126, 61, 126)).toBe(VoxelMaterial.ROCK);
  });

  it('supports Minecraft Creative 1x1 block place, break, eye-guard, bedrock protection, pick, and single-stroke undo', () => {
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const topY = session.grid.getSurfaceY(64, 64);
    expect(session.grid.get(64, topY, 64)).toBe(VoxelMaterial.GRASS);

    // 1. Place two 1x1 GRASS blocks in one stroke -> top is GRASS, buried previous GRASS -> DIRT
    session.material = VoxelMaterial.GRASS;
    session.autoGrass = true;
    session.beginStroke();
    expect(session.placeSingleVoxel(64, topY + 1, 64)).toBe(true);
    expect(session.placeSingleVoxel(65, topY + 1, 64)).toBe(true);
    // Eye-guard rejects placing on top of camera eye
    expect(session.placeSingleVoxel(66, topY + 1, 64, { x: 66.5, y: topY + 1.5, z: 64.5 })).toBe(false);
    // Placing on top of y=0 BEDROCK at y=1 is allowed
    expect(session.placeSingleVoxel(10, 1, 10)).toBe(true);
    expect(session.commitStroke()).toBeGreaterThanOrEqual(4);

    expect(session.grid.get(64, topY + 1, 64)).toBe(VoxelMaterial.GRASS);
    expect(session.grid.get(64, topY, 64)).toBe(VoxelMaterial.DIRT);
    expect(session.grid.get(66, topY + 1, 64)).toBe(VoxelMaterial.AIR);

    // Single Ctrl+Z undoes the entire held placement stroke including buried grass restoration
    expect(session.undo().gridChanged).toBe(true);
    expect(session.grid.get(64, topY + 1, 64)).toBe(VoxelMaterial.AIR);
    expect(session.grid.get(65, topY + 1, 64)).toBe(VoxelMaterial.AIR);
    expect(session.grid.get(64, topY, 64)).toBe(VoxelMaterial.GRASS);

    // 2. Break protects y=0 BEDROCK and breaks editable voxels cleanly
    session.beginStroke();
    expect(session.breakSingleVoxel(64, 0, 64)).toBe(false);
    expect(session.grid.get(64, 0, 64)).toBe(VoxelMaterial.BEDROCK);
    expect(session.breakSingleVoxel(64, topY, 64)).toBe(true);
    expect(session.commitStroke()).toBe(1);
    expect(session.grid.get(64, topY, 64)).toBe(VoxelMaterial.AIR);

    // 3. Pick block samples paintable material and ignores AIR/BEDROCK
    session.grid.set(60, topY, 60, VoxelMaterial.SNOW);
    expect(session.pickMaterialAt(60, topY, 60)).toBe(VoxelMaterial.SNOW);
    expect(session.material).toBe(VoxelMaterial.SNOW);
    expect(session.pickMaterialAt(60, topY + 5, 60)).toBeNull();
    expect(session.pickMaterialAt(60, 0, 60)).toBeNull();
  });

  it('initializes a country starter via EditorSession constructor options matching generateIsland', () => {
    const seed = 'editor-ctor-italy';
    const session = new EditorSession({
      mapSize: 'small',
      biome: 'temperate',
      starter: 'procedural',
      preset: 'country',
      countryMap: { layout: 'single', countries: ['italy'] },
      seed,
    });
    expect(session.hasPlayableDryLand(2)).toBe(true);

    const expectedGrid = new VoxelGrid();
    generateIsland(expectedGrid, {
      seed,
      preset: 'country',
      biome: 'temperate',
      waterLevel: session.waterLevel,
      countryMap: { layout: 'single', countries: ['italy'] },
    });

    const a = session.grid.rawData();
    const b = expectedGrid.rawData();
    expect(a.length).toBe(b.length);
    let diff = -1;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        diff = i;
        break;
      }
    }
    expect(diff).toBe(-1);
  });

  it.each([
    'shattered_archipelago',
    'fjord_strait',
    'alpine_ridge',
    'canyon_mesa',
    'peninsula_bay',
    'country',
  ] as const)('a rolled Large %s island stays under the map size cap', (preset) => {
    const s = new EditorSession({
      mapSize: 'large',
      starter: 'procedural',
      preset,
      ...(preset === 'country' ? { countryMap: { layout: 'single', countries: ['italy'] } } : {}),
      seed: 'cap-' + preset,
    });
    expect(JSON.stringify(s.toCustomMapData('cap')).length).toBeLessThan(MAX_CBMAP_BYTES);
  });

  it('a side-face click puts the pin on the first valid spot above that column, once', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const topY = s.grid.getSurfaceY(64, 64);
    const side = { x: 65, y: topY - 2.5, z: 64.5 };
    const res = s.placeOrToggleSpawn(side, { x: 1, y: 0, z: 0 });
    expect(res.action).toBe('placed');
    expect(res.pin).toMatchObject({ x: 64.5, y: topY + 1, z: 64.5 });
    expect(s.placeOrToggleSpawn(side, { x: 1, y: 0, z: 0 }).action).toBe('rejected');
    expect(s.spawns).toHaveLength(1);
  });

  it('a pin at the foot of a cliff does not block a side click that lands on top', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const topY = s.grid.getSurfaceY(64, 64);
    for (let y = topY + 1; y <= topY + 5; y++) s.grid.set(70, y, 64, VoxelMaterial.ROCK);
    s.placeOrToggleSpawn({ x: 68.5, y: topY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 });
    const res = s.placeOrToggleSpawn({ x: 70, y: topY + 2.5, z: 64.5 }, { x: -1, y: 0, z: 0 });
    expect(res.pin).toMatchObject({ x: 70.5, y: topY + 6, z: 64.5 });
    expect(s.spawns).toHaveLength(2);
  });

  it('a side click with no dry spot above, or a ceiling click, places nothing', () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const topY = s.grid.getSurfaceY(64, 64);
    expect(
      s.placeOrToggleSpawn({ x: 64.5, y: topY - 2, z: 64.5 }, { x: 0, y: -1, z: 0 }).action,
    ).toBe('rejected');
    s.applyBlankOceanTemplate();
    const res = s.placeOrToggleSpawn({ x: 65, y: 0.5, z: 64.5 }, { x: 1, y: 0, z: 0 });
    expect(res).toMatchObject({ action: 'rejected', reason: 'No room for a spawn pin above that block.' });
    expect(s.spawns).toHaveLength(0);
  });
});

function createFlatFortGrid(sizeX = 128, sizeY = 64, sizeZ = 128, topY = 14): VoxelGrid {
  const grid = new VoxelGrid(sizeX, sizeY, sizeZ);
  const data = grid.rawData();
  const slice = sizeX * sizeZ;
  data.fill(VoxelMaterial.BEDROCK, 0, slice);
  for (let y = 1; y <= topY; y++) {
    const mat = y === topY ? VoxelMaterial.GRASS : VoxelMaterial.ROCK;
    data.fill(mat, y * slice, (y + 1) * slice);
  }
  grid.markAllDirty();
  return grid;
}

describe('EditorSession Fort authoring tools, Mirror-X, Undo/Redo, starters & terrain/water sync', () => {
  it('places, relocates, toggles Keeps and Build Slots with non-mutating previews, overlap & cap enforcement', () => {
    const grid = createFlatFortGrid(128, 64, 128, 14);
    const session = new EditorSession({
      mapSize: 'small',
      biome: 'temperate',
      waterLevel: 6,
      grid,
    });

    // Keep tool clamps null ownerTeam to Team 0
    session.setTool('fort_keep');
    session.fortOwnerTeam = null;
    const keepPreview = session.previewFortPlacement({ x: 24.5, y: 15, z: 64.5 });
    expect(keepPreview.valid).toBe(true);
    expect(keepPreview.action).toBe('place');
    expect(keepPreview.primary?.ownerTeamIndex).toBe(0);
    expect(keepPreview.primary?.isKeep).toBe(true);
    expect(session.fortSlots).toHaveLength(0); // preview never mutates

    // Board margin (< 6) rejected
    const edgePreview = session.previewFortPlacement({ x: 4.5, y: 15, z: 64.5 });
    expect(edgePreview.valid).toBe(false);
    expect(edgePreview.action).toBe('reject');

    // Place Team 0 Keep at (24, 64)
    const v0 = session.fortSlotsVersion;
    const placeK0 = session.toggleFortKeep({ x: 24.5, y: 15, z: 64.5 });
    expect(placeK0.action).toBe('placed');
    expect(session.fortSlots).toHaveLength(1);
    expect(session.fortSlotsVersion).toBeGreaterThan(v0);

    // Relocating Team 0 Keep nearby (e.g. 6v away, < 11v from old position!) replaces old Keep cleanly
    const relocateK0 = session.toggleFortKeep({ x: 30.5, y: 15, z: 64.5 });
    expect(relocateK0.action).toBe('placed');
    expect(session.fortSlots).toHaveLength(1);
    expect(session.fortSlots[0].x).toBe(30);

    // Team 1 Keep overlapping (< 11 Chebyshev) Team 0 Keep is rejected
    session.fortOwnerTeam = 1;
    const overlapK1 = session.toggleFortKeep({ x: 38.5, y: 15, z: 64.5 });
    expect(overlapK1.action).toBe('rejected');
    expect(overlapK1.reason).toContain('Overlaps Keep');

    // Valid Team 1 Keep at (98, 64) makes map Fort-ready for 2 teams
    expect(session.toggleFortKeep({ x: 98.5, y: 15, z: 64.5 }).action).toBe('placed');
    const report = session.getFortValidation();
    expect(report.ready).toBe(true);
    expect(report.teamCount).toBe(2);

    // Build Slots: Team 0 + Neutral, with non-overlap (< 11 from Keep, < 8 from Slot)
    session.setTool('fort_slot');
    session.fortOwnerTeam = 0;
    expect(session.toggleFortSlot({ x: 38.5, y: 15, z: 64.5 }).action).toBe('rejected'); // < 11 from Keep at 30
    expect(session.toggleFortSlot({ x: 44.5, y: 15, z: 64.5 }).action).toBe('placed');
    expect(session.toggleFortSlot({ x: 50.5, y: 15, z: 64.5 }).action).toBe('rejected'); // < 8 from slot at 44

    session.fortOwnerTeam = null;
    const placeNeutral = session.toggleFortSlot({ x: 64.5, y: 15, z: 64.5 });
    expect(placeNeutral.action).toBe('placed');
    expect(placeNeutral.primary?.ownerTeamIndex).toBeNull();

    // Toggling existing slot within 3.5v removes it
    const removeNeutral = session.toggleFortSlot({ x: 66.5, y: 15, z: 64.5 });
    expect(removeNeutral.action).toBe('removed');
    expect(session.fortSlots.some((s) => s.ownerTeamIndex === null)).toBe(false);

    // Toggling existing Keep within 4.5v removes it
    session.setTool('fort_keep');
    expect(session.toggleFortKeep({ x: 101.5, y: 15, z: 64.5 }).action).toBe('removed');
    expect(session.fortSlots.filter((s) => s.isKeep)).toHaveLength(1);

    // Steep/submerged pad rejected with Flatten hint
    for (let z = 80; z <= 96; z++) {
      for (let x = 80; x <= 96; x++) {
        for (let y = 2; y <= 14; y++) {
          session.grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }
    const submergedKeep = session.previewFortPlacement({ x: 88.5, y: 15, z: 88.5 });
    expect(submergedKeep.valid).toBe(false);
    expect(submergedKeep.reason).toContain('Flatten');

    // MAX_CUSTOM_FORT_SLOTS (36) enforcement
    const capSession = new EditorSession({
      mapSize: 'small',
      biome: 'temperate',
      waterLevel: 6,
      grid: createFlatFortGrid(128, 64, 128, 14),
    });
    capSession.setTool('fort_slot');
    capSession.fortOwnerTeam = null;
    for (let z = 12; z <= 112 && capSession.fortSlots.length < MAX_CUSTOM_FORT_SLOTS; z += 10) {
      for (let x = 12; x <= 112 && capSession.fortSlots.length < MAX_CUSTOM_FORT_SLOTS; x += 10) {
        capSession.toggleFortSlot({ x: x + 0.5, y: 15, z: z + 0.5 });
      }
    }
    expect(capSession.fortSlots).toHaveLength(MAX_CUSTOM_FORT_SLOTS);
    const overCap = capSession.toggleFortSlot({ x: 112.5, y: 15, z: 112.5 });
    expect(overCap.action).toBe('rejected');
    expect(overCap.reason).toContain('Max 36 slots');
  });

  it('supports fort_bridge 2-click link/unlink, span guard, and removes dangling links when slots are deleted', () => {
    const grid = createFlatFortGrid(128, 64, 128, 14);
    // Carve water trench at x = 52..56 so land auto-link cannot connect x=44 and x=64
    for (let z = 20; z <= 108; z++) {
      for (let x = 52; x <= 56; x++) {
        for (let y = 3; y <= 14; y++) {
          grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }

    const session = new EditorSession({
      mapSize: 'small',
      biome: 'temperate',
      waterLevel: 6,
      grid,
    });

    session.setTool('fort_keep');
    session.fortOwnerTeam = 0;
    session.toggleFortKeep({ x: 24.5, y: 15, z: 64.5 });

    session.setTool('fort_slot');
    session.fortOwnerTeam = 0;
    const sA = session.toggleFortSlot({ x: 44.5, y: 15, z: 64.5 }).primary!;
    session.fortOwnerTeam = null;
    const sB = session.toggleFortSlot({ x: 64.5, y: 15, z: 64.5 }).primary!;
    const sFar = session.toggleFortSlot({ x: 110.5, y: 15, z: 64.5 }).primary!;

    // Land auto-link blocked by water trench
    expect(session.fortSlots.find((s) => s.id === sA.id)!.neighbors).not.toContain(sB.id);

    session.setTool('fort_bridge');
    // Keep cannot start a bridge
    expect(session.clickFortBridge({ x: 24.5, y: 15, z: 64.5 }).action).toBe('rejected');
    expect(session.fortBridgeSourceId).toBeNull();

    // Select source slot sA
    expect(session.clickFortBridge({ x: 44.5, y: 15, z: 64.5 }).action).toBe('selected_source');
    expect(session.fortBridgeSourceId).toBe(sA.id);

    // Target beyond max bridge span (36 on Small) is rejected while keeping source selected
    expect(Math.hypot(sFar.x - sA.x, sFar.z - sA.z)).toBeGreaterThan(getFortMaxBridgeSpan(128));
    expect(session.clickFortBridge({ x: 110.5, y: 15, z: 64.5 }).action).toBe('rejected');
    expect(session.fortBridgeSourceId).toBe(sA.id);

    // Click same slot cancels selection
    expect(session.clickFortBridge({ x: 44.5, y: 15, z: 64.5 }).action).toBe('cancelled');
    expect(session.fortBridgeSourceId).toBeNull();

    // Select sA -> link to sB across water trench
    session.clickFortBridge({ x: 44.5, y: 15, z: 64.5 });
    const linkRes = session.clickFortBridge({ x: 64.5, y: 15, z: 64.5 });
    expect(linkRes.action).toBe('linked');
    expect(session.fortBridgeSourceId).toBeNull();
    const linkedA = session.fortSlots.find((s) => s.id === sA.id)!;
    const linkedB = session.fortSlots.find((s) => s.id === sB.id)!;
    expect(linkedA.bridgeTargetSlotId).toBe(sB.id);
    expect(linkedA.neighbors).toContain(sB.id);
    expect(linkedB.neighbors).toContain(sA.id);

    // Clicking sA -> sB again unlinks them
    session.clickFortBridge({ x: 44.5, y: 15, z: 64.5 });
    const unlinkRes = session.clickFortBridge({ x: 64.5, y: 15, z: 64.5 });
    expect(unlinkRes.action).toBe('unlinked');
    expect(session.fortSlots.find((s) => s.id === sA.id)!.bridgeTargetSlotId).toBeUndefined();
    expect(session.fortSlots.find((s) => s.id === sA.id)!.neighbors).not.toContain(sB.id);

    // Re-link A -> B, then click reverse B -> A to verify bidirectional preview & unlink
    session.clickFortBridge({ x: 44.5, y: 15, z: 64.5 });
    expect(session.clickFortBridge({ x: 64.5, y: 15, z: 64.5 }).action).toBe('linked');
    expect(session.clickFortBridge({ x: 64.5, y: 15, z: 64.5 }).action).toBe('selected_source');
    const reversePreview = session.previewFortPlacement({ x: 44.5, y: 15, z: 64.5 });
    expect(reversePreview.valid).toBe(true);
    expect(reversePreview.action).toBe('unlink');
    const reverseUnlink = session.clickFortBridge({ x: 44.5, y: 15, z: 64.5 });
    expect(reverseUnlink.action).toBe('unlinked');
    expect(session.fortSlots.find((s) => s.id === sA.id)!.bridgeTargetSlotId).toBeUndefined();
    expect(session.fortSlots.find((s) => s.id === sB.id)!.bridgeTargetSlotId).toBeUndefined();
    expect(session.fortSlots.find((s) => s.id === sA.id)!.neighbors).not.toContain(sB.id);

    // Re-link and then delete target sB -> dangling bridgeTargetSlotId on sA must be cleared
    session.clickFortBridge({ x: 44.5, y: 15, z: 64.5 });
    session.clickFortBridge({ x: 64.5, y: 15, z: 64.5 });
    session.setTool('fort_slot');
    expect(session.toggleFortSlot({ x: 64.5, y: 15, z: 64.5 }).action).toBe('removed');
    expect(session.fortSlots.find((s) => s.id === sA.id)!.bridgeTargetSlotId).toBeUndefined();
  });

  it('enforces Mirror-X atomic placement/removal, footprint-aware center-seam rules, and shared-center bridge mirroring', () => {
    const grid = createFlatFortGrid(128, 64, 128, 14);
    const session = new EditorSession({
      mapSize: 'small',
      biome: 'temperate',
      waterLevel: 6,
      grid,
    });
    session.fortMirrorX = true;

    // 1. Keep center-seam rule: |x - 63.5| < 6 (e.g. x = 58 -> |58 - 63.5| = 5.5 < 6) rejected
    session.setTool('fort_keep');
    session.fortOwnerTeam = 0;
    const keepSeamReject = session.toggleFortKeep({ x: 58.5, y: 15, z: 64.5 });
    expect(keepSeamReject.action).toBe('rejected');
    expect(keepSeamReject.reason).toContain('Too close to center to mirror');

    // Valid mirrored Keep at x = 24 -> places Team 0 at x=24 and Team 1 at x=103 atomically
    const keepPair = session.toggleFortKeep({ x: 24.5, y: 15, z: 64.5 });
    expect(keepPair.action).toBe('placed');
    expect(keepPair.primary?.ownerTeamIndex).toBe(0);
    expect(keepPair.primary?.x).toBe(24);
    expect(keepPair.mirrored?.ownerTeamIndex).toBe(1);
    expect(keepPair.mirrored?.x).toBe(103);
    expect(session.fortSlots).toHaveLength(2);
    expect(session.getFortValidation().ready).toBe(true);
    expect(session.getFortValidation().teamCount).toBe(2);

    // 2. Team Build Slot center-seam rule: |x - 63.5| < 4.5 (e.g. x = 60 -> 3.5 < 4.5) rejected
    session.setTool('fort_slot');
    session.fortOwnerTeam = 0;
    const teamSeamReject = session.toggleFortSlot({ x: 60.5, y: 15, z: 64.5 });
    expect(teamSeamReject.action).toBe('rejected');
    expect(teamSeamReject.reason).toContain('Too close to center to mirror');

    // Valid mirrored Team Build Slot at x = 44 -> places Team 0 at x=44 and Team 1 at x=83
    const slotPair = session.toggleFortSlot({ x: 44.5, y: 15, z: 64.5 });
    expect(slotPair.action).toBe('placed');
    expect(slotPair.primary?.x).toBe(44);
    expect(slotPair.primary?.ownerTeamIndex).toBe(0);
    expect(slotPair.mirrored?.x).toBe(83);
    expect(slotPair.mirrored?.ownerTeamIndex).toBe(1);
    expect(session.fortSlots).toHaveLength(4);

    // 3. Neutral Build Slot within < 4.5 of center places ONE single shared centered slot (no duplicate!)
    session.fortOwnerTeam = null;
    const centerNeutral = session.toggleFortSlot({ x: 62.5, y: 15, z: 64.5 });
    expect(centerNeutral.action).toBe('placed');
    expect(centerNeutral.primary?.ownerTeamIndex).toBeNull();
    expect(centerNeutral.primary?.x).toBe(64);
    expect(centerNeutral.mirrored).toBeNull();
    expect(session.fortSlots).toHaveLength(5);

    // 4. Shared-center bridge mirroring: A (x=44) -> center_0 (x=64) also links A' (x=83) -> center_0 atomically!
    const slotA = slotPair.primary!;
    const slotAPrime = slotPair.mirrored!;
    const centerSlot = centerNeutral.primary!;
    session.setTool('fort_bridge');
    session.clickFortBridge({ x: slotA.x, y: 15, z: slotA.z });
    const mirrorBridge = session.clickFortBridge({ x: centerSlot.x, y: 15, z: centerSlot.z });
    expect(mirrorBridge.action).toBe('linked');
    expect(session.fortSlots.find((s) => s.id === slotA.id)!.bridgeTargetSlotId).toBe(centerSlot.id);
    expect(session.fortSlots.find((s) => s.id === slotAPrime.id)!.bridgeTargetSlotId).toBe(centerSlot.id);

    // Single Undo reverts BOTH mirrored bridge links atomically
    const undoBridge = session.undo();
    expect(undoBridge.fortSlotsChanged).toBe(true);
    expect(session.fortSlots.find((s) => s.id === slotA.id)!.bridgeTargetSlotId).toBeUndefined();
    expect(session.fortSlots.find((s) => s.id === slotAPrime.id)!.bridgeTargetSlotId).toBeUndefined();

    // Redo restores BOTH mirrored bridge links atomically
    const redoBridge = session.redo();
    expect(redoBridge.fortSlotsChanged).toBe(true);
    expect(session.fortSlots.find((s) => s.id === slotA.id)!.bridgeTargetSlotId).toBe(centerSlot.id);
    expect(session.fortSlots.find((s) => s.id === slotAPrime.id)!.bridgeTargetSlotId).toBe(centerSlot.id);

    // Clicking A -> center_0 again unlinks BOTH A and A' atomically
    session.clickFortBridge({ x: slotA.x, y: 15, z: slotA.z });
    const mirrorUnlink = session.clickFortBridge({ x: centerSlot.x, y: 15, z: centerSlot.z });
    expect(mirrorUnlink.action).toBe('unlinked');
    expect(session.fortSlots.find((s) => s.id === slotA.id)!.bridgeTargetSlotId).toBeUndefined();
    expect(session.fortSlots.find((s) => s.id === slotAPrime.id)!.bridgeTargetSlotId).toBeUndefined();

    // Reverse bidirectional mirrored unlink: link A -> center_0 (and A' -> center_0), then unlink via center_0 -> A
    session.clickFortBridge({ x: slotA.x, y: 15, z: slotA.z });
    expect(session.clickFortBridge({ x: centerSlot.x, y: 15, z: centerSlot.z }).action).toBe('linked');
    session.clickFortBridge({ x: centerSlot.x, y: 15, z: centerSlot.z });
    expect(session.previewFortPlacement({ x: slotA.x, y: 15, z: slotA.z }).action).toBe('unlink');
    const reverseCenterUnlink = session.clickFortBridge({ x: slotA.x, y: 15, z: slotA.z });
    expect(reverseCenterUnlink.action).toBe('unlinked');
    expect(session.fortSlots.find((s) => s.id === slotA.id)!.bridgeTargetSlotId).toBeUndefined();
    expect(session.fortSlots.find((s) => s.id === slotAPrime.id)!.bridgeTargetSlotId).toBeUndefined();

    // Reverse bidirectional mirrored unlink on non-centered mirrored pair (A -> B + A' -> B', unlinked via B -> A)
    session.setTool('fort_slot');
    session.fortOwnerTeam = 0;
    const slotBPair = session.toggleFortSlot({ x: 44.5, y: 15, z: 48.5 });
    const slotB = slotBPair.primary!;
    const slotBPrime = slotBPair.mirrored!;
    session.setTool('fort_bridge');
    session.clickFortBridge({ x: slotA.x, y: 15, z: slotA.z });
    expect(session.clickFortBridge({ x: slotB.x, y: 15, z: slotB.z }).action).toBe('linked');
    expect(session.fortSlots.find((s) => s.id === slotA.id)!.bridgeTargetSlotId).toBe(slotB.id);
    expect(session.fortSlots.find((s) => s.id === slotAPrime.id)!.bridgeTargetSlotId).toBe(slotBPrime.id);

    session.clickFortBridge({ x: slotB.x, y: 15, z: slotB.z });
    expect(session.previewFortPlacement({ x: slotA.x, y: 15, z: slotA.z }).action).toBe('unlink');
    const reverseMirroredUnlink = session.clickFortBridge({ x: slotA.x, y: 15, z: slotA.z });
    expect(reverseMirroredUnlink.action).toBe('unlinked');
    expect(session.fortSlots.find((s) => s.id === slotA.id)!.bridgeTargetSlotId).toBeUndefined();
    expect(session.fortSlots.find((s) => s.id === slotAPrime.id)!.bridgeTargetSlotId).toBeUndefined();

    // Remove the temporary slotB pair so the remainder of the test sees the original 5 slots
    session.setTool('fort_slot');
    session.toggleFortSlot({ x: slotB.x, y: 15, z: slotB.z });

    // 5. Mirror-X atomic removal removes BOTH Team slots at once, and single Undo restores both
    session.setTool('fort_slot');
    const remPair = session.toggleFortSlot({ x: slotA.x, y: 15, z: slotA.z });
    expect(remPair.action).toBe('removed');
    expect(remPair.mirrored?.id).toBe(slotAPrime.id);
    expect(session.fortSlots).toHaveLength(3);
    expect(session.undo().fortSlotsChanged).toBe(true);
    expect(session.fortSlots).toHaveLength(5);
  });

  it('auto-snaps Fort slots to terrain edits & Undo/Redo and live re-links on water-level changes & Undo', () => {
    const grid = createFlatFortGrid(128, 64, 128, 14);
    // Carve a low causeway dip (topY = 8) between x=48..56 so raising water to 8 floods the land link!
    for (let z = 54; z <= 74; z++) {
      for (let x = 48; x <= 56; x++) {
        for (let y = 9; y <= 14; y++) {
          grid.set(x, y, z, VoxelMaterial.AIR);
        }
      }
    }

    const session = new EditorSession({
      mapSize: 'small',
      biome: 'temperate',
      waterLevel: 6,
      grid,
    });

    session.setTool('fort_slot');
    session.fortOwnerTeam = 0;
    const sWest = session.toggleFortSlot({ x: 40.5, y: 15, z: 64.5 }).primary!;
    const sEast = session.toggleFortSlot({ x: 64.5, y: 15, z: 64.5 }).primary!;

    // At waterLevel = 6, causeway topY = 8 >= 7 is dry -> linked!
    expect(session.fortSlots.find((s) => s.id === sWest.id)!.neighbors).toContain(sEast.id);
    expect(session.fortSlots.find((s) => s.id === sWest.id)!.y).toBe(15);

    // 1. Sculpting terrain up under sWest auto-snaps sWest.y on commitStroke() and reverts on undo()
    const vBeforeSculpt = session.fortSlotsVersion;
    session.setTool('raise');
    session.radius = 4;
    session.beginStroke();
    session.applyDab(
      { x: 40.5, y: 14.5, z: 64.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -1, z: 0 },
      true,
    );
    session.commitStroke();
    expect(session.grid.getSurfaceY(40, 64)).toBe(15);
    expect(session.fortSlots.find((s) => s.id === sWest.id)!.y).toBe(16);
    expect(session.fortSlotsVersion).toBeGreaterThan(vBeforeSculpt);

    const vBeforeUndoSculpt = session.fortSlotsVersion;
    const undoSculpt = session.undo();
    expect(undoSculpt.gridChanged).toBe(true);
    expect(session.grid.getSurfaceY(40, 64)).toBe(14);
    expect(session.fortSlots.find((s) => s.id === sWest.id)!.y).toBe(15);
    expect(session.fortSlotsVersion).toBeGreaterThan(vBeforeUndoSculpt);

    const redoSculpt = session.redo();
    expect(redoSculpt.gridChanged).toBe(true);
    expect(session.fortSlots.find((s) => s.id === sWest.id)!.y).toBe(16);

    // 2. Water-level live re-link & Undo sync (Spec §6.2)
    const vBeforeWater = session.fortSlotsVersion;
    session.setWaterLevelPreview(8.0);
    expect(session.fortSlotsVersion).toBeGreaterThan(vBeforeWater);
    // At waterLevel = 8, causeway topY = 8 < 9 is submerged -> land link broken!
    expect(session.fortSlots.find((s) => s.id === sWest.id)!.neighbors).not.toContain(sEast.id);

    session.commitWaterLevel(6.0, 8.0);
    expect(session.fortSlots.find((s) => s.id === sWest.id)!.neighbors).not.toContain(sEast.id);

    // Undo water change -> water returns to 6.0, land link restored, fortSlotsVersion bumped!
    const vBeforeUndoWater = session.fortSlotsVersion;
    const undoWater = session.undo();
    expect(undoWater.waterChanged).toBe(true);
    expect(session.waterLevel).toBe(6.0);
    expect(session.fortSlots.find((s) => s.id === sWest.id)!.neighbors).toContain(sEast.id);
    expect(session.fortSlotsVersion).toBeGreaterThan(vBeforeUndoWater);
  });

  it('loads all 3 Fort templates with bare Keep plateaus, undoable snapshots, and lossless .cbmap round-trips', () => {
    const templates: FortTemplateId[] = ['twin_citadels', 'siege_causeway', 'highland_bastion'];

    for (const tpl of templates) {
      const session = new EditorSession({
        mapSize: 'small',
        biome: 'temperate',
        starter: 'flat',
      });
      const initialSurfY = session.grid.getSurfaceY(64, 64);

      session.loadFortTemplate(tpl, 2, `seed-${tpl}`);
      const report = session.getFortValidation();
      expect(report.ready).toBe(true);
      expect(report.teamCount).toBe(2);
      expect(session.spawns.length).toBeGreaterThanOrEqual(4);

      // Keep plateaus must be BARE (no Keep voxel walls stamped above keep.y)
      const keeps = session.fortSlots.filter((s) => s.isKeep);
      expect(keeps).toHaveLength(2);
      for (const keep of keeps) {
        expect(session.grid.get(keep.x, keep.y, keep.z)).toBe(VoxelMaterial.AIR);
        expect(session.grid.get(keep.x, keep.y + 3, keep.z)).toBe(VoxelMaterial.AIR);
      }

      // Record explicit bridge links before round-trip
      const origBridges = session.fortSlots
        .filter((s) => s.bridgeTargetSlotId !== undefined)
        .map((s) => `${s.id}->${s.bridgeTargetSlotId}`)
        .sort();

      // Round-trip through .cbmap JSON
      const exported = session.toCustomMapData(`fort_${tpl}`);
      expect(exported.fortTeamCount).toBe(2);
      expect(exported.fortSlots?.length).toBe(session.fortSlots.length);

      const parsed = parseCustomMapJson(JSON.stringify(exported));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        const restored = EditorSession.fromCustomMap(parsed.map, parsed.grid);
        const restoredReport = restored.getFortValidation();
        expect(restoredReport.ready).toBe(true);
        expect(restoredReport.teamCount).toBe(2);
        const restoredBridges = restored.fortSlots
          .filter((s) => s.bridgeTargetSlotId !== undefined)
          .map((s) => `${s.id}->${s.bridgeTargetSlotId}`)
          .sort();
        expect(restoredBridges).toEqual(origBridges);
      }

      // Undo restores prior flat island & empty fortSlots; Redo restores Fort template
      const undoRes = session.undo();
      expect(undoRes.gridChanged).toBe(true);
      expect(undoRes.fortSlotsChanged).toBe(true);
      expect(session.fortSlots).toHaveLength(0);
      expect(session.grid.getSurfaceY(64, 64)).toBe(initialSurfY);

      const redoRes = session.redo();
      expect(redoRes.gridChanged).toBe(true);
      expect(redoRes.fortSlotsChanged).toBe(true);
      expect(session.getFortValidation().ready).toBe(true);
    }

    // Constructor fort_template starter supports 4 teams & resizeMapSize translates Fort slots
    const starter4T = new EditorSession({
      mapSize: 'small',
      biome: 'alpine',
      starter: 'fort_template',
      fortTemplate: 'siege_causeway',
      fortTeamCount: 4,
      seed: 'starter-4t',
    });
    expect(starter4T.getFortValidation().ready).toBe(true);
    expect(starter4T.getFortValidation().teamCount).toBe(4);
    const firstKeepBeforeResize = { ...starter4T.fortSlots.find((s) => s.isKeep)! };
    expect(starter4T.resizeMapSize('medium')).toBe(true);
    const firstKeepAfterResize = starter4T.fortSlots.find((s) => s.id === firstKeepBeforeResize.id)!;
    expect(firstKeepAfterResize.x).toBe(firstKeepBeforeResize.x + 32);
    expect(firstKeepAfterResize.z).toBe(firstKeepBeforeResize.z + 32);

    // Classic map (0 fortSlots) omits fortSlots & fortTeamCount from toCustomMapData()
    const classicSession = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const classicData = classicSession.toCustomMapData('classic_1');
    expect(classicData.fortSlots).toBeUndefined();
    expect(classicData.fortTeamCount).toBeUndefined();
  });

  it('clears stale fortBridgeSourceId on tool switch, referenced slot removal, undo/redo, clearFortSlots, and template load (Spec §6.5)', () => {
    const grid = createFlatFortGrid(128, 64, 128, 14);
    const session = new EditorSession({
      mapSize: 'small',
      biome: 'temperate',
      waterLevel: 6,
      grid,
    });

    session.setTool('fort_slot');
    session.fortOwnerTeam = 0;
    const s1 = session.toggleFortSlot({ x: 40.5, y: 15, z: 64.5 }).primary!;
    const s2 = session.toggleFortSlot({ x: 60.5, y: 15, z: 64.5 }).primary!;

    // 1. Tool switch via setTool() and via .tool setter clears fortBridgeSourceId
    session.setTool('fort_bridge');
    session.clickFortBridge({ x: s1.x, y: 15, z: s1.z });
    expect(session.fortBridgeSourceId).toBe(s1.id);
    session.setTool('add');
    expect(session.fortBridgeSourceId).toBeNull();

    session.tool = 'fort_bridge';
    session.clickFortBridge({ x: s1.x, y: 15, z: s1.z });
    expect(session.fortBridgeSourceId).toBe(s1.id);
    session.tool = 'carve';
    expect(session.fortBridgeSourceId).toBeNull();

    // 2. Undo clears fortBridgeSourceId (and Redo too)
    session.setTool('fort_bridge');
    session.clickFortBridge({ x: s2.x, y: 15, z: s2.z });
    expect(session.fortBridgeSourceId).toBe(s2.id);
    session.undo();
    expect(session.fortBridgeSourceId).toBeNull();
    session.redo();
    expect(session.fortBridgeSourceId).toBeNull();

    // 3. Removing referenced slot clears fortBridgeSourceId
    session.clickFortBridge({ x: s1.x, y: 15, z: s1.z });
    expect(session.fortBridgeSourceId).toBe(s1.id);
    session.toggleFortSlot({ x: s1.x, y: 15, z: s1.z });
    expect(session.fortBridgeSourceId).toBeNull();

    // 4. clearFortSlots() clears fortBridgeSourceId and is undoable
    session.clickFortBridge({ x: s2.x, y: 15, z: s2.z });
    expect(session.fortBridgeSourceId).toBe(s2.id);
    expect(session.clearFortSlots()).toBe(true);
    expect(session.fortSlots).toHaveLength(0);
    expect(session.fortBridgeSourceId).toBeNull();
    expect(session.undo().fortSlotsChanged).toBe(true);
    expect(session.fortSlots).toHaveLength(1);

    // 5. Loading template clears fortBridgeSourceId
    session.clickFortBridge({ x: s2.x, y: 15, z: s2.z });
    expect(session.fortBridgeSourceId).toBe(s2.id);
    session.loadFortTemplate('twin_citadels', 2, 'clear-guard-seed');
    expect(session.fortBridgeSourceId).toBeNull();
  });

  it('caches getFortValidation() across idle frames and invalidates on fort edits, water-level changes, terrain edits, and undo/redo', () => {
    const grid = createFlatFortGrid(128, 64, 128, 14);
    const session = new EditorSession({
      mapSize: 'small',
      biome: 'temperate',
      waterLevel: 6,
      grid,
    });
    session.loadFortTemplate('twin_citadels', 2, 'cache-test');

    // Repeated calls without edits return the exact cached report object
    const repA = session.getFortValidation();
    const repB = session.getFortValidation();
    expect(repA).toBe(repB);
    expect(repA.ready).toBe(true);

    // Raising water level invalidates cache
    session.setWaterLevelPreview(14);
    const repWater = session.getFortValidation();
    expect(repWater).not.toBe(repA);
    expect(session.getFortValidation()).toBe(repWater);

    session.setWaterLevelPreview(6);
    const repRestored = session.getFortValidation();
    expect(repRestored).not.toBe(repWater);
    expect(repRestored.ready).toBe(true);

    // Mid-stroke terrain mutation invalidates cache immediately
    const keep = session.fortSlots.find((s) => s.isKeep)!;
    session.setTool('carve');
    session.radius = 5;
    session.beginStroke();
    session.applyDab(
      { x: keep.x + 0.5, y: keep.y - 1, z: keep.z + 0.5 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: -1, z: 0 },
      true,
    );
    const repMidStroke = session.getFortValidation();
    expect(repMidStroke).not.toBe(repRestored);

    session.commitStroke();
    const repAfterCommit = session.getFortValidation();
    expect(repAfterCommit).not.toBe(repMidStroke);

    // Undo restores validity and invalidates cache
    session.undo();
    const repAfterUndo = session.getFortValidation();
    expect(repAfterUndo).not.toBe(repAfterCommit);
    expect(repAfterUndo.ready).toBe(true);
  });
});

describe('EditorHistory failed apply and editable bounds', () => {
  const setup = () => {
    const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    const good = EditorHistory.captureSnapshot(s);
    const corrupt = { ...good, voxelsRle: encodeVoxelsRle(new Uint8Array(4)) };
    return { s, good, corrupt };
  };

  it('a failed undo keeps its history entry', () => {
    const { s, good, corrupt } = setup();
    s.history.clear();
    s.history.pushSnapshot(corrupt, good);
    const n = s.history.undoCount;
    expect(s.undo().applied).toBe(false);
    expect(s.history.undoCount).toBe(n);
    expect(s.history.redoCount).toBe(0);
  });

  it('a failed redo keeps its history entry', () => {
    const { s, good, corrupt } = setup();
    s.history.clear();
    s.history.pushSnapshot(good, corrupt);
    expect(s.undo().applied).toBe(true);
    expect(s.history.redoCount).toBe(1);
    expect(s.redo().applied).toBe(false);
    expect(s.history.redoCount).toBe(1);
  });

  it('isEditableVoxelCoord rejects the border and out-of-range coordinates', () => {
    const { s } = setup();
    const g = s.grid;
    expect(s.isEditableVoxelCoord(1, 1, 1)).toBe(true);
    expect(s.isEditableVoxelCoord(0.5, 5, 5)).toBe(false);
    expect(s.isEditableVoxelCoord(g.sizeX - 1, 5, 5)).toBe(false);
    expect(s.isEditableVoxelCoord(g.sizeX - 2, 5, g.sizeZ - 2)).toBe(true);
    expect(s.isEditableVoxelCoord(5, 0, 5)).toBe(false);
    expect(s.isEditableVoxelCoord(5, g.sizeY - 2, 5)).toBe(false);
    expect(s.isEditableVoxelCoord(5, 5, -3)).toBe(false);
  });

  describe('EditorHistory byte budget', () => {
    // 50 indices (200 B) + two 100 B arrays = 400 B per step
    const push = (h: EditorHistory) =>
      h.pushVoxels(Uint32Array.from({ length: 50 }, (_, i) => i), new Uint8Array(100), new Uint8Array(100));
    const state = () => {
      const s = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
      return { grid: s.grid, spawns: [], waterLevel: s.waterLevel, biome: s.biome, mapSize: s.mapSize };
    };

    it('history drops the oldest steps past the byte budget', () => {
      const h = new EditorHistory(40, 1000);
      push(h);
      push(h);
      push(h);
      expect(h.undoCount).toBe(2);
      const st = state();
      expect(h.undo(st).applied).toBe(true);
      expect(h.undo(st).applied).toBe(true);
      expect(h.canUndo).toBe(false);
    });

    it('one step bigger than the budget is still undoable', () => {
      const h = new EditorHistory(40, 100);
      push(h);
      expect(h.undoCount).toBe(1);
      expect(h.undo(state()).applied).toBe(true);
    });
  });
});

