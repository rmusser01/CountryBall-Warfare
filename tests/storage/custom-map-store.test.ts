import { describe, it, expect } from 'vitest';
import { serializeCustomMap } from '../../src/sim/editor/CustomMapFormat';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import {
  CustomMapStore,
  generateMapId,
  slugifyMapName,
  type StorageLike,
} from '../../src/storage/CustomMapStore';

class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();
  failNextSet = false;
  failOnKey: string | null = null;

  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }

  setItem(k: string, v: string): void {
    if (this.failNextSet || (this.failOnKey !== null && k === this.failOnKey)) {
      this.failNextSet = false;
      this.failOnKey = null;
      throw new Error('QuotaExceededError');
    }
    this.data.set(k, v);
  }

  removeItem(k: string): void {
    this.data.delete(k);
  }
}

function makeSampleMap(id: string, name: string, updatedAt = 1700000000000) {
  const grid = new VoxelGrid(128, 64, 128);
  grid.set(64, 0, 64, VoxelMaterial.BEDROCK);
  grid.set(64, 10, 64, VoxelMaterial.GRASS);
  return serializeCustomMap({
    id,
    name,
    mapSize: 'small',
    biome: 'temperate',
    waterLevel: 6.0,
    spawns: [],
    grid,
    updatedAt,
  });
}

describe('CustomMapStore atomic persistence & import safety', () => {
  it('saves, lists, loads, updates in place, and deletes maps cleanly', () => {
    const mem = new MemoryStorage();
    const store = new CustomMapStore(mem);
    const map = makeSampleMap('map_a', 'Fort Poland');

    expect(store.saveMap(map).ok).toBe(true);
    expect(store.listMaps()).toHaveLength(1);
    expect(store.listMaps()[0].name).toBe('Fort Poland');

    const loaded = store.loadMap('map_a');
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.grid.get(64, 10, 64)).toBe(VoxelMaterial.GRASS);
    }

    // Update in place
    expect(store.saveMap({ ...map, name: 'Fort Poland II', updatedAt: 1700000005000 }).ok).toBe(
      true,
    );
    expect(store.listMaps()).toHaveLength(1);
    expect(store.listMaps()[0].name).toBe('Fort Poland II');

    store.deleteMap('map_a');
    expect(store.listMaps()).toHaveLength(0);
    expect(mem.getItem('cbw:map:map_a')).toBeNull();
  });

  it('never leaves an orphan index entry on QuotaExceededError and recovers cleanly from corrupt payloads', () => {
    const mem = new MemoryStorage();
    const store = new CustomMapStore(mem);
    mem.failNextSet = true;
    const res = store.saveMap(makeSampleMap('map_fail', 'Too Big'));
    expect(res.ok).toBe(false);
    expect(store.listMaps()).toHaveLength(0);

    // Corrupt payload recovery
    store.saveMap(makeSampleMap('map_corrupt', 'Broken'));
    mem.setItem('cbw:map:map_corrupt', '{corrupt');
    expect(store.loadMap('map_corrupt').ok).toBe(false);
    store.deleteMap('map_corrupt');
    expect(store.listMaps()).toHaveLength(0);
  });

  it('assigns a fresh ID on import collision so existing saved maps are never overwritten', () => {
    const mem = new MemoryStorage();
    const store = new CustomMapStore(mem);
    const original = makeSampleMap('map_shared', 'Original');
    store.saveMap(original);

    const importedJson = store.exportMapJson({ ...original, name: 'Friend Version' });
    const imported = store.importMapJson(importedJson);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.map.id).not.toBe('map_shared');
    expect(store.listMaps()).toHaveLength(2);
    expect(store.loadMap('map_shared').ok).toBe(true);
  });

  it('rolls back newly written payload if updating the index fails', () => {
    const mem = new MemoryStorage();
    const store = new CustomMapStore(mem);
    mem.failOnKey = 'cbw:custom-maps:v1';

    const res = store.saveMap(makeSampleMap('map_rollback', 'Index Fail'));
    expect(res.ok).toBe(false);
    expect(mem.getItem('cbw:map:map_rollback')).toBeNull();
    expect(store.listMaps()).toHaveLength(0);
  });

  it('returns maps sorted by updatedAt descending (most recent first)', () => {
    const mem = new MemoryStorage();
    const store = new CustomMapStore(mem);

    store.saveMap(makeSampleMap('map_old', 'Old Map', 1000));
    store.saveMap(makeSampleMap('map_new', 'New Map', 3000));
    store.saveMap(makeSampleMap('map_mid', 'Mid Map', 2000));

    expect(store.listMaps().map((m) => m.id)).toEqual(['map_new', 'map_mid', 'map_old']);
  });

  it('recovers gracefully when index JSON is corrupt or storage is null / throws on globalThis.localStorage', () => {
    const mem = new MemoryStorage();
    mem.setItem('cbw:custom-maps:v1', '{not valid json');
    const storeWithCorruptIndex = new CustomMapStore(mem);
    expect(storeWithCorruptIndex.listMaps()).toEqual([]);

    const nullStore = new CustomMapStore(null);
    expect(nullStore.listMaps()).toEqual([]);
    expect(nullStore.saveMap(makeSampleMap('x', 'No Storage')).ok).toBe(false);
    expect(nullStore.loadMap('x').ok).toBe(false);
    expect(nullStore.importMapJson(nullStore.exportMapJson(makeSampleMap('x', 'No Storage'))).ok).toBe(
      false,
    );

    // Privacy-mode browser simulation where accessing globalThis.localStorage throws
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: localStorage disabled');
      },
    });
    try {
      const privacyStore = new CustomMapStore();
      expect(privacyStore.listMaps()).toEqual([]);
      expect(privacyStore.saveMap(makeSampleMap('x', 'Blocked')).ok).toBe(false);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
      } else {
        delete (globalThis as Record<string, unknown>).localStorage;
      }
    }
  });

  it('rejects invalid .cbmap imports cleanly without altering existing maps', () => {
    const mem = new MemoryStorage();
    const store = new CustomMapStore(mem);
    store.saveMap(makeSampleMap('map_safe', 'Safe Island'));

    const badImport = store.importMapJson('{"version":999}');
    expect(badImport.ok).toBe(false);
    expect(store.listMaps()).toHaveLength(1);
  });

  it('generates valid unique IDs and safe filename slugs', () => {
    const a = generateMapId();
    const b = generateMapId();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThan(4);
    expect(a.length).toBeLessThanOrEqual(64);
    expect(/^[a-z0-9_-]+$/i.test(a)).toBe(true);

    expect(slugifyMapName('Fort Poland II!')).toBe('fort-poland-ii');
    expect(slugifyMapName('   ---   ')).toBe('custom-map');
    expect(slugifyMapName('Åland Archipelago 2026')).toBe('aland-archipelago-2026');
  });

  it('restores previous payload if updating an existing map fails on index write', () => {
    const mem = new MemoryStorage();
    const store = new CustomMapStore(mem);
    store.saveMap(makeSampleMap('map_existing', 'Original Name', 1000));

    mem.failOnKey = 'cbw:custom-maps:v1';
    const res = store.saveMap(makeSampleMap('map_existing', 'Failed Update', 2000));
    expect(res.ok).toBe(false);

    const loaded = store.loadMap('map_existing');
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.map.name).toBe('Original Name');
    }
    expect(store.listMaps()[0].name).toBe('Original Name');
  });
});
