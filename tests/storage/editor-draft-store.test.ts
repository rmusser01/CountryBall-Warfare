import { describe, it, expect } from 'vitest';
import { MAX_CBMAP_BYTES, serializeCustomMap } from '../../src/sim/editor/CustomMapFormat';
import { MAP_SIZE_PRESETS, VoxelMaterial, type MapSizeId } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import type { StorageLike } from '../../src/storage/CustomMapStore';
import { EDITOR_DRAFT_KEY, EditorDraftStore } from '../../src/storage/EditorDraftStore';

function memStorage(): StorageLike {
  const d = new Map<string, string>();
  return {
    getItem: (k) => d.get(k) ?? null,
    setItem: (k, v) => void d.set(k, v),
    removeItem: (k) => void d.delete(k),
  };
}

function sampleMap() {
  const size = Object.keys(MAP_SIZE_PRESETS).sort(
    (a, b) =>
      MAP_SIZE_PRESETS[a as MapSizeId].sizeX - MAP_SIZE_PRESETS[b as MapSizeId].sizeX,
  )[0] as MapSizeId;
  const p = MAP_SIZE_PRESETS[size];
  const grid = new VoxelGrid(p.sizeX, p.sizeY, p.sizeZ);
  grid.set(1, 0, 1, VoxelMaterial.BEDROCK);
  grid.set(1, 5, 1, VoxelMaterial.GRASS);
  return serializeCustomMap({
    id: 'm1', name: 'Test Isle', mapSize: size, biome: 'temperate', waterLevel: 6, spawns: [], grid,
  });
}

describe('EditorDraftStore', () => {
  it('round-trips a draft', () => {
    const store = new EditorDraftStore(memStorage());
    expect(store.load()).toBeNull();
    expect(store.save(sampleMap())).toBe(true);
    const back = store.load()!;
    expect(back.map.name).toBe(sampleMap().name);
    expect(back.grid.rawData().length).toBeGreaterThan(0);
    store.clear();
    expect(store.load()).toBeNull();
  });
  it('keeps an unsaved draft that is over the save limit', () => {
    const store = new EditorDraftStore(memStorage());
    const big = { ...sampleMap(), pad: 'x'.repeat(MAX_CBMAP_BYTES) };
    expect(store.save(big)).toBe(true);
    expect(store.load()?.map.name).toBe(big.name);
  });
  it('save returns false when storage throws', () => {
    const s = memStorage();
    s.setItem = () => { throw new Error('QuotaExceededError'); };
    expect(new EditorDraftStore(s).save(sampleMap())).toBe(false);
  });
  it('drops a corrupt draft', () => {
    const s = memStorage();
    s.setItem(EDITOR_DRAFT_KEY, '{nope');
    const store = new EditorDraftStore(s);
    expect(store.load()).toBeNull();
    expect(s.getItem(EDITOR_DRAFT_KEY)).toBeNull();
  });
  it('is inert without storage', () => {
    const store = new EditorDraftStore(null);
    expect(store.save(sampleMap())).toBe(false);
    expect(store.load()).toBeNull();
    store.clear();
  });
});
