import { describe, it, expect } from 'vitest';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { MAX_CBMAP_BYTES, MAX_CUSTOM_SPAWNS, parseCustomMapJson } from '../../src/sim/editor/CustomMapFormat';
import { VoxelMaterial } from '../../src/sim/game/Types';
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
});
