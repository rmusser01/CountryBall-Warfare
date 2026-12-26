import { describe, it, expect } from 'vitest';
import { clientLibraryApiBase, normalizeBasePath, withAppBasePath } from '../../src/net/LibraryApi';
import { MAX_CBMAP_BYTES, serializeCustomMap } from '../../src/sim/editor/CustomMapFormat';
import { VoxelMaterial, MAP_SIZE_PRESETS } from '../../src/sim/game/Types';
import { generateFortArena } from '../../src/sim/voxel/FortMapGenerator';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { CustomMapStore, type StorageLike } from '../../src/storage/CustomMapStore';
import { LIBRARY_UNREACHABLE_ERROR, MapLibrary } from '../../src/storage/MapLibrary';
import { loadPlayerName, savePlayerName } from '../../src/storage/PlayerName';

class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.data.set(k, v);
  }
  removeItem(k: string): void {
    this.data.delete(k);
  }
}

function makeMap(id: string, name = id, updatedAt = 1700000000000) {
  const sz = MAP_SIZE_PRESETS.small;
  const grid = new VoxelGrid(sz.sizeX, sz.sizeY, sz.sizeZ);
  grid.set(64, 0, 64, VoxelMaterial.BEDROCK);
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

interface Item {
  id: string;
  savedBy: string;
  savedAt: number;
  data: ReturnType<typeof makeMap>;
}

function fakeServer() {
  const items = new Map<string, Item>();
  const trashed = new Set<string>();
  const s = {
    items,
    trashed,
    down: false,
    readOnly: false,
    mode: 'ok' as 'ok' | 'html' | '500',
    failPutOnce: new Set<string>(),
    putStatus: 0,
    getCount: 0,
    putCount: new Map<string, number>(),
    gate: null as Promise<void> | null,
    /** Holds GETs: each body is snapshotted on arrival and sent when the returned function is called. */
    holdGet(): () => void {
      let release!: () => void;
      s.gate = new Promise<void>((r) => (release = r));
      return release;
    },
    reset() {
      items.clear();
      trashed.clear();
    },
    fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (s.down) throw new TypeError('fetch failed');
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      const method = init?.method ?? 'GET';
      const url = String(input);
      if (method === 'GET') {
        s.getCount++;
        if (s.mode === 'html') {
          return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
        }
        if (s.mode === '500') return json({ error: 'boom' }, 500);
        const res = json({
          items: [...items.values()],
          trashedIds: [...trashed],
          ...(s.readOnly ? { readOnly: true } : {}),
        });
        await s.gate;
        return res;
      }
      const id = url.slice(url.lastIndexOf('/') + 1);
      if (method === 'PUT') {
        s.putCount.set(id, (s.putCount.get(id) ?? 0) + 1);
        if (s.putStatus) return json({ error: 'Library is full (256 MB).' }, s.putStatus);
        if (s.failPutOnce.delete(id)) throw new TypeError('fetch failed');
        const body = JSON.parse(init!.body as string);
        const item = { id, savedBy: body.savedBy, savedAt: Date.now(), data: body.data };
        items.set(id, item);
        return json({ item });
      }
      if (method === 'DELETE') {
        if (!items.delete(id)) return json({ error: 'nope' }, 404);
        trashed.add(id);
        return new Response(null, { status: 204 });
      }
      return json({ error: 'bad' }, 400);
    }) as typeof fetch,
  };
  return s;
}

function setup(server = fakeServer(), mem = new MemoryStorage()) {
  const local = new CustomMapStore(mem);
  const lib = new MapLibrary({ local, savedBy: () => 'Robert', fetchFn: server.fetchFn });
  return { server, mem, local, lib };
}

describe('MapLibrary', () => {
  it('offline when unreachable: browser storage works as before', async () => {
    const { server, local, lib } = setup();
    server.down = true;
    await lib.refresh();
    expect(lib.online).toBe(false);
    const map = makeMap('map_a');
    expect((await lib.saveMap(map)).ok).toBe(true);
    expect(local.listMaps().map((m) => m.id)).toEqual(['map_a']);
    expect(lib.loadMap('map_a').ok).toBe(true);
    expect((await lib.deleteMap('map_a')).ok).toBe(true);
    expect(local.listMaps()).toEqual([]);
  });

  it('offline when /api answers HTML or 500', async () => {
    const { server, lib } = setup();
    server.mode = 'html';
    await lib.refresh();
    expect(lib.online).toBe(false);
    server.mode = '500';
    await lib.refresh();
    expect(lib.online).toBe(false);
  });

  it('online lists server items with savedBy and loads them', async () => {
    const { server, lib } = setup();
    server.items.set('map_s', { id: 'map_s', savedBy: 'Ann', savedAt: 1, data: makeMap('map_s') });
    await lib.refresh();
    expect(lib.online).toBe(true);
    expect(lib.listMaps()[0].savedBy).toBe('Ann');
    const r = lib.loadMap('map_s');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.grid.sizeX).toBe(MAP_SIZE_PRESETS.small.sizeX);
    }
    expect(lib.loadMap('zzz')).toEqual({ ok: false, error: 'Saved map "zzz" was not found.' });
  });

  it('online listing keeps a side view map tagged as one', async () => {
    const { server, lib } = setup();
    const data = { ...makeMap('map_side'), version: 3 as const, view: 'side' as const };
    server.items.set('map_side', { id: 'map_side', savedBy: 'Ann', savedAt: 1, data });
    await lib.refresh();
    expect(lib.listMaps()[0]).toMatchObject({ id: 'map_side', view: 'side', savedBy: 'Ann' });
  });

  it('online save goes to the server only', async () => {
    const { server, local, lib } = setup();
    await lib.refresh();
    const res = await lib.saveMap(makeMap('map_a'));
    expect(res.ok).toBe(true);
    expect(server.items.get('map_a')!.savedBy).toBe('Robert');
    expect(local.listMaps()).toEqual([]);
    expect(lib.listMaps().map((m) => m.id)).toContain('map_a');
  });

  it('refuses a map over the 2 MB limit without sending it to the server', async () => {
    const { server, lib } = setup();
    await lib.refresh();
    const big = { ...makeMap('map_a'), voxelsRleBase64: 'A'.repeat(MAX_CBMAP_BYTES) };
    expect(await lib.saveMap(big)).toEqual({ ok: false, error: expect.stringContaining('2 MB') });
    expect(server.items.size).toBe(0);
  });

  it('does not upload a browser map that is over the limit', async () => {
    const { server, mem, local, lib } = setup();
    const map = makeMap('map_a');
    local.saveMap(map);
    // Real block data over the limit: every voxel differs from its neighbour, so nothing compresses.
    const sz = MAP_SIZE_PRESETS.medium;
    const grid = new VoxelGrid(sz.sizeX, sz.sizeY, sz.sizeZ);
    for (let x = 0; x < sz.sizeX; x++) {
      for (let y = 0; y < sz.sizeY; y++) {
        for (let z = 0; z < sz.sizeZ; z++) {
          grid.set(x, y, z, (x + y + z) % 2 ? VoxelMaterial.GRASS : VoxelMaterial.BEDROCK);
        }
      }
    }
    const big = serializeCustomMap({ ...map, mapSize: 'medium', grid });
    expect(JSON.stringify(big).length).toBeGreaterThan(MAX_CBMAP_BYTES);
    mem.setItem('cbw:map:map_a', JSON.stringify(big));
    expect(local.loadMap('map_a').ok).toBe(true);
    await lib.refresh();
    expect(server.putCount.size).toBe(0);
  });

  it('unsafe ids are stored under a safe id', async () => {
    const { server, lib } = setup();
    await lib.refresh();
    const res = await lib.saveMap(makeMap('my map!'));
    expect(res.ok && res.meta.id).toBe('my_map_');
    expect(server.items.has('my_map_')).toBe(true);
  });

  it('after going online, failures report an error and never write locally', async () => {
    const { server, local, lib } = setup();
    await lib.refresh();
    server.items.set('map_s', { id: 'map_s', savedBy: 'Ann', savedAt: 1, data: makeMap('map_s') });
    await lib.refresh();
    const before = lib.listMaps();
    server.down = true;
    await lib.refresh();
    expect(lib.online).toBe(true);
    expect(lib.listMaps()).toEqual(before);
    expect(await lib.saveMap(makeMap('map_x'))).toEqual({ ok: false, error: LIBRARY_UNREACHABLE_ERROR });
    expect(local.listMaps()).toEqual([]);
  });

  async function withBrowserMaps() {
    const ctx = setup();
    ctx.local.saveMap(makeMap('map_a'));
    ctx.local.saveMap(makeMap('map_b'));
    await ctx.lib.refresh();
    return ctx;
  }

  it('online refresh uploads browser maps the server lacks and keeps them', async () => {
    const { server, local, lib } = await withBrowserMaps();
    expect([...server.items.keys()].sort()).toEqual(['map_a', 'map_b']);
    expect(server.items.get('map_a')!.savedBy).toBe('Robert');
    expect(local.listMaps()).toHaveLength(2);
    await lib.refresh();
    expect(server.putCount.get('map_a')).toBe(1);
    expect(server.putCount.get('map_b')).toBe(1);
  });

  it('a newer browser copy of a live map is re-uploaded once', async () => {
    const server = fakeServer();
    server.items.set('map_a', { id: 'map_a', savedBy: 'Ann', savedAt: 1, data: makeMap('map_a', 'A', 1000) });
    server.items.set('map_b', { id: 'map_b', savedBy: 'Ann', savedAt: 1, data: makeMap('map_b', 'B', 2000) });
    server.items.set('map_c', { id: 'map_c', savedBy: 'Ann', savedAt: 1, data: makeMap('map_c', 'C', 3000) });
    const { local, lib } = setup(server);
    local.saveMap(makeMap('map_a', 'A new', 1500));
    local.saveMap(makeMap('map_b', 'B same', 2000));
    local.saveMap(makeMap('map_c', 'C old', 2500));
    await lib.refresh();
    expect(server.putCount.get('map_a')).toBe(1);
    expect(server.putCount.get('map_b')).toBeUndefined();
    expect(server.putCount.get('map_c')).toBeUndefined();
    expect(lib.loadMap('map_a')).toMatchObject({ ok: true, map: { name: 'A new' } });
    await lib.refresh();
    expect(server.putCount.get('map_a')).toBe(1);
  });

  it('a map deleted on the server is not re-uploaded', async () => {
    const { server, mem, lib } = await withBrowserMaps();
    await lib.deleteMap('map_a');
    const lib2 = new MapLibrary({ local: new CustomMapStore(mem), savedBy: () => 'Robert', fetchFn: server.fetchFn });
    await lib2.refresh();
    expect(server.items.has('map_a')).toBe(false);
  });

  it('a failed upload retries next time without duplicates', async () => {
    const server = fakeServer();
    server.failPutOnce.add('map_b');
    const { local, lib } = setup(server);
    local.saveMap(makeMap('map_a'));
    local.saveMap(makeMap('map_b'));
    await lib.refresh();
    expect([...server.items.keys()]).toEqual(['map_a']);
    await lib.refresh();
    expect([...server.items.keys()].sort()).toEqual(['map_a', 'map_b']);
  });

  it('import gets a fresh id when the id is taken', async () => {
    const { server, lib } = setup();
    server.items.set('map_a', { id: 'map_a', savedBy: 'Ann', savedAt: 1, data: makeMap('map_a') });
    await lib.refresh();
    const res = await lib.importMapJson(JSON.stringify(makeMap('map_a', 'Another map')));
    expect(res.ok && res.meta.id).not.toBe('map_a');
    expect(res.ok).toBe(true);
    expect(server.items.size).toBe(2);
  });

  it.each(['online', 'offline', 'read-only'])('importing the same file again uses the map already there (%s)', async (mode) => {
    const { server, lib } = setup();
    if (mode === 'offline') server.down = true;
    if (mode === 'read-only') {
      server.readOnly = true;
      server.items.set('map_a', { id: 'map_a', savedBy: 'Ann', savedAt: 1, data: makeMap('map_a') });
    }
    await lib.refresh();
    const { grid, slots, waterLevel } = generateFortArena('same-file', 'twin_citadels', 'temperate', 'small', 2);
    const fort = serializeCustomMap({
      id: 'my fort!', // not an id the library can keep
      name: 'Fort',
      mapSize: 'small',
      biome: 'temperate',
      waterLevel,
      spawns: [{ id: 's', x: 60, y: 9, z: 60, teamIndex: 1 }],
      grid,
      fortSlots: slots,
      updatedAt: 5,
    });
    for (const file of [makeMap('map_a'), fort]) {
      const first = await lib.importMapJson(JSON.stringify(file));
      const count = lib.listMaps().length;
      const again = await lib.importMapJson(JSON.stringify({ ...file, updatedAt: 9 }));
      expect(again.ok && first.ok && again.meta.id === first.meta.id && again.map.id === first.map.id).toBe(true);
      expect(lib.listMaps()).toHaveLength(count);
    }
    expect(lib.listMaps()).toHaveLength(2);
    expect(server.items.size).toBe({ online: 2, offline: 0, 'read-only': 1 }[mode]);

    // Other blocks under the same name make it another map
    await lib.importMapJson(JSON.stringify({ ...makeMap('map_b', 'map_a'), voxelsRleBase64: fort.voxelsRleBase64 }));
    expect(lib.listMaps()).toHaveLength(3);
  });

  it('server error text is surfaced', async () => {
    const { server, lib } = setup();
    await lib.refresh();
    server.putStatus = 507;
    expect(await lib.saveMap(makeMap('map_a'))).toEqual({ ok: false, error: 'Library is full (256 MB).' });
  });

  it('player name round-trip', () => {
    const mem = new MemoryStorage();
    savePlayerName('  Robert  ', mem);
    expect(loadPlayerName(mem)).toBe('Robert');
    savePlayerName('', mem);
    expect(loadPlayerName(mem)).toBeNull();
    expect(loadPlayerName(null)).toBeNull();
  });

  it('a fresh empty library is refilled from the browser', async () => {
    const { server, mem } = await withBrowserMaps();
    server.reset();
    const lib2 = new MapLibrary({ local: new CustomMapStore(mem), savedBy: () => 'Robert', fetchFn: server.fetchFn });
    await lib2.refresh();
    expect([...server.items.keys()].sort()).toEqual(['map_a', 'map_b']);
  });

  it('overlapping refreshes share one request', async () => {
    const { server, local, lib } = setup();
    local.saveMap(makeMap('map_a'));
    local.saveMap(makeMap('map_b'));
    const p1 = lib.refresh();
    const p2 = lib.refresh();
    await Promise.all([p1, p2]);
    expect(server.getCount).toBe(1);
    expect(server.putCount.get('map_a')).toBe(1);
    expect(server.putCount.get('map_b')).toBe(1);
  });

  async function refreshHeld(ctx = setup()) {
    ctx.server.items.set('map_a', { id: 'map_a', savedBy: 'Ann', savedAt: 1, data: makeMap('map_a') });
    await ctx.lib.refresh();
    const release = ctx.server.holdGet();
    return { ...ctx, release, refreshing: ctx.lib.refresh() };
  }

  it('a delete during a refresh stays deleted', async () => {
    const { lib, release, refreshing } = await refreshHeld();
    expect((await lib.deleteMap('map_a')).ok).toBe(true);
    release();
    await refreshing;
    expect(lib.listMaps().map((m) => m.id)).toEqual([]);
  });

  it('a delete during a refresh is not undone by the browser copy upload', async () => {
    const ctx = setup();
    ctx.local.saveMap(makeMap('map_a'));
    const { server, lib, release, refreshing } = await refreshHeld(ctx);
    expect((await lib.deleteMap('map_a')).ok).toBe(true);
    release();
    await refreshing;
    expect(server.items.has('map_a')).toBe(false);
    expect(lib.listMaps().map((m) => m.id)).toEqual([]);
  });

  it('a delete while the browser copy is mid-upload stays deleted', async () => {
    const server = fakeServer();
    const inner = server.fetchFn;
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    server.fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await inner(input, init);
      if (init?.method === 'PUT') await held;
      return res;
    }) as typeof fetch;
    const { local, lib } = setup(server);
    local.saveMap(makeMap('map_a'));
    const refreshing = lib.refresh();
    await new Promise((done) => setTimeout(done, 0));
    expect(server.putCount.get('map_a')).toBe(1);
    expect((await lib.deleteMap('map_a')).ok).toBe(true);
    release();
    await refreshing;
    expect(lib.listMaps().map((m) => m.id)).toEqual([]);
  });

  it('a save while the browser copy uploads keeps the save', async () => {
    const server = fakeServer();
    const inner = server.fetchFn;
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let puts = 0;
    server.fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await inner(input, init);
      if (init?.method === 'PUT' && ++puts === 1) await held;
      return res;
    }) as typeof fetch;
    const { local, lib } = setup(server);
    local.saveMap(makeMap('map_a'));
    const refreshing = lib.refresh();
    await new Promise((done) => setTimeout(done, 0));
    expect(server.putCount.get('map_a')).toBe(1);
    expect((await lib.saveMap(makeMap('map_a', 'Mine'))).ok).toBe(true);
    release();
    await refreshing;
    expect(lib.listMaps().map((m) => m.name)).toEqual(['Mine']);
  });

  it('a save during a refresh survives it', async () => {
    const { lib, release, refreshing } = await refreshHeld();
    expect((await lib.saveMap(makeMap('map_new'))).ok).toBe(true);
    release();
    await refreshing;
    expect(lib.listMaps().map((m) => m.id)).toContain('map_new');
  });

  it('a newer copy in the refresh beats an older pending save', async () => {
    const { server, lib } = setup();
    await lib.refresh();
    server.items.set('map_a', { id: 'map_a', savedBy: 'Ann', savedAt: Date.now() + 60_000, data: makeMap('map_a', 'Theirs') });
    const release = server.holdGet();
    const refreshing = lib.refresh();
    expect((await lib.saveMap(makeMap('map_a', 'Mine'))).ok).toBe(true);
    release();
    await refreshing;
    expect(lib.listMaps().map((m) => m.name)).toEqual(['Theirs']);
  });

  it('exposes fortTeamCount on online listMaps() from cached value or structural fortSlots fallback', async () => {
    const { server, lib } = setup();
    const arena2 = generateFortArena('lib-fort-2t', 'twin_citadels', 'temperate', 'small', 2);
    const fortData = serializeCustomMap({
      id: 'fort_srv',
      name: 'Server Fort',
      mapSize: 'small',
      biome: 'temperate',
      waterLevel: arena2.waterLevel,
      spawns: [],
      grid: arena2.grid,
      fortSlots: arena2.slots,
      updatedAt: 1700000001000,
    });
    const fortNoCachedCount = { ...fortData, id: 'fort_srv_fb' };
    delete fortNoCachedCount.fortTeamCount;

    server.items.set('fort_srv', { id: 'fort_srv', savedBy: 'Ann', savedAt: 1, data: fortData });
    server.items.set('fort_srv_fb', { id: 'fort_srv_fb', savedBy: 'Bob', savedAt: 2, data: fortNoCachedCount });
    server.items.set('classic_srv', { id: 'classic_srv', savedBy: 'Cal', savedAt: 3, data: makeMap('classic_srv') });

    await lib.refresh();
    const metas = new Map(lib.listMaps().map((m) => [m.id, m]));
    expect(metas.get('fort_srv')?.fortTeamCount).toBe(2);
    expect(metas.get('fort_srv_fb')?.fortTeamCount).toBe(2);
    expect(metas.get('classic_srv')?.fortTeamCount).toBe(0);
  });

  it('read-only server library skips auto-upload, merges shared + local maps, and saves locally', async () => {
    const { server, local, lib } = setup();
    server.readOnly = true;
    server.items.set('srv_map', { id: 'srv_map', savedBy: 'Admin', savedAt: 10, data: makeMap('srv_map', 'Shared Arena', 100) });
    local.saveMap(makeMap('local_map', 'My Local Map', 200));

    await lib.refresh();
    expect(lib.online).toBe(true);
    expect(lib.readOnly).toBe(true);
    // Must not attempt to PUT local maps to a read-only server
    expect(server.putCount.size).toBe(0);

    // Merged listing shows both local and shared server maps
    expect(lib.listMaps().map((m) => m.id)).toEqual(['local_map', 'srv_map']);
    expect(lib.loadMap('srv_map').ok).toBe(true);
    expect(lib.loadMap('local_map').ok).toBe(true);

    // Saving a new map writes to local browser storage, not the server
    const saved = await lib.saveMap(makeMap('new_local', 'Browser Island', 300));
    expect(saved.ok).toBe(true);
    expect(server.putCount.size).toBe(0);
    expect(local.listMaps().map((m) => m.id)).toContain('new_local');

    // Deleting a local map works; deleting a shared server-only map fails cleanly
    expect((await lib.deleteMap('new_local')).ok).toBe(true);
    const delSrv = await lib.deleteMap('srv_map');
    expect(delSrv.ok).toBe(false);
  });
});

describe('subpath URL helpers', () => {
  it('normalizes base paths and resolves /ws and /api/library under subpaths', () => {
    expect(normalizeBasePath(undefined)).toBe('/');
    expect(normalizeBasePath('/')).toBe('/');
    expect(normalizeBasePath('/game/polandball')).toBe('/game/polandball/');
    expect(normalizeBasePath('game/polandball/')).toBe('/game/polandball/');

    expect(withAppBasePath('/ws', '/')).toBe('/ws');
    expect(withAppBasePath('/ws', '/game/polandball')).toBe('/game/polandball/ws');
    expect(clientLibraryApiBase('/')).toBe('/api/library');
    expect(clientLibraryApiBase('/game/polandball/')).toBe('/game/polandball/api/library');
  });
});
