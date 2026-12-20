import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createGameServer, type GameServerHandle } from '../../server/index';
import { LibraryStore, MAX_LIBRARY_BODY_BYTES, resolveDataDir } from '../../server/Library';
import { serializeCustomMap } from '../../src/sim/editor/CustomMapFormat';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

function smallMap(id: string, name: string) {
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
    updatedAt: 1700000000000,
  });
}

const dirs: string[] = [];
const servers: GameServerHandle[] = [];
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cbw-lib-'));
  dirs.push(d);
  return d;
}
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function start(dataDir: string) {
  const h = await createGameServer({ port: 0, host: '127.0.0.1', dataDir });
  servers.push(h);
  const base = `http://127.0.0.1:${h.port}`;
  const put = (id: string, body: unknown, headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
    fetch(`${base}/api/library/maps/${id}`, {
      method: 'PUT',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  const list = async () => (await fetch(`${base}/api/library/maps`)).json() as Promise<any>;
  return { base, put, list };
}
const mapBody = (id: string, savedBy = 'Robert') => ({ savedBy, data: smallMap(id, 'Island A') });

describe('server library', () => {
  it('PUT then GET returns the item with savedBy and a server savedAt', async () => {
    const dir = tmp();
    const { put, list } = await start(dir);
    const r = await put('map_a', mapBody('map_a'));
    expect(r.status).toBe(200);
    const { item } = (await r.json()) as any;
    expect(item.savedBy).toBe('Robert');
    expect(typeof item.savedAt).toBe('number');
    const got = await list();
    expect(got.items).toHaveLength(1);
    expect(got.items[0].data.name).toBe('Island A');
    expect(fs.existsSync(path.join(dir, 'maps', 'map_a.json'))).toBe(true);
  });

  it('the URL id wins over data.id', async () => {
    const { put } = await start(tmp());
    const r = await put('map_b', mapBody('other'));
    expect(((await r.json()) as any).item.data.id).toBe('map_b');
  });

  it('list is newest-saved first', async () => {
    const times = [1000, 2000];
    const store = new LibraryStore({ dataDir: tmp(), now: () => times.shift() ?? 3000 });
    await store.put('maps', 'old', mapBody('old'));
    await store.put('maps', 'new', mapBody('new'));
    expect((await store.list('maps')).map((i) => i.id)).toEqual(['new', 'old']);
  });

  it('saving over an item keeps the previous version in trash', async () => {
    const dir = tmp();
    const { put, list } = await start(dir);
    await put('map_a', mapBody('map_a', 'Ann'));
    await put('map_a', mapBody('map_a', 'Ben'));
    const got = await list();
    expect(got.items).toHaveLength(1);
    expect(got.items[0].savedBy).toBe('Ben');
    const trash = fs.readdirSync(path.join(dir, 'trash', 'maps'));
    expect(trash).toHaveLength(1);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'trash', 'maps', trash[0]!), 'utf8')).savedBy).toBe('Ann');
  });

  it('DELETE moves the item to trash', async () => {
    const dir = tmp();
    const { base, put, list } = await start(dir);
    await put('map_a', mapBody('map_a'));
    const del = () => fetch(`${base}/api/library/maps/map_a`, { method: 'DELETE' });
    expect((await del()).status).toBe(204);
    const got = await list();
    expect(got.items).toEqual([]);
    expect(got.trashedIds).toEqual(['map_a']);
    expect(fs.readdirSync(path.join(dir, 'trash', 'maps'))).toHaveLength(1);
    expect((await del()).status).toBe(404);
  });

  it('hostile ids are refused and nothing is written', async () => {
    const dir = tmp();
    const { put } = await start(dir);
    for (const id of ['..%2F..%2Fpwn', '%2E%2E', 'a'.repeat(65), 'caf%C3%A9', 'a.b']) {
      const r = await put(id, mapBody('x'));
      expect([400, 404]).toContain(r.status);
    }
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(fs.existsSync(path.join(dir, '..', 'pwn.json'))).toBe(false);
  });

  it('invalid map data -> 400 and nothing written', async () => {
    const { put, list } = await start(tmp());
    const r = await put('m', { savedBy: 'R', data: { version: 99 } });
    expect(r.status).toBe(400);
    expect(((await r.json()) as any).error).toContain('Unsupported map version');
    expect((await list()).items).toEqual([]);
  });

  it('body over the limit -> 413 and nothing written', async () => {
    const { put, list } = await start(tmp());
    const r = await put('m', 'x'.repeat(MAX_LIBRARY_BODY_BYTES + 1));
    expect(r.status).toBe(413);
    expect((await list()).items).toEqual([]);
  });

  it('malformed JSON -> 400', async () => {
    const { put } = await start(tmp());
    expect((await put('m', '{"savedBy":')).status).toBe(400);
  });

  it('mutations need JSON and get no CORS', async () => {
    const { base, put } = await start(tmp());
    expect((await put('m', mapBody('m'), { 'Content-Type': 'text/plain' })).status).toBe(415);
    const o = await fetch(`${base}/api/library/maps`, { method: 'OPTIONS' });
    expect(o.status).toBe(405);
    expect(o.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('unknown kinds and routes -> 404', async () => {
    const { base } = await start(tmp());
    expect((await fetch(`${base}/api/library/teams`)).status).toBe(404);
    expect((await fetch(`${base}/api/nope`)).status).toBe(404);
  });

  it('oldest trash is removed first at the cap, then 507', async () => {
    const dir = tmp();
    const opts = { dataDir: dir, now: () => 5000 };
    await new LibraryStore(opts).put('maps', 'a', mapBody('a'));
    const S = fs.statSync(path.join(dir, 'maps', 'a.json')).size;
    const store = new LibraryStore({ ...opts, maxTotalBytes: Math.floor(3.5 * S) });
    expect((await store.put('maps', 'a', mapBody('a'))).ok).toBe(true);
    expect((await store.put('maps', 'b', mapBody('b'))).ok).toBe(true);
    expect((await store.put('maps', 'c', mapBody('c'))).ok).toBe(true);
    expect(fs.readdirSync(path.join(dir, 'trash', 'maps'))).toEqual([]);
    const d = await store.put('maps', 'd', mapBody('d'));
    expect(d).toMatchObject({ ok: false, status: 507 });
    expect((d as { error: string }).error).toMatch(/Library is full/);
    expect(fs.existsSync(path.join(dir, 'maps', 'd.json'))).toBe(false);
  });

  it('a refused save leaves the trash alone', async () => {
    const dir = tmp();
    const opts = { dataDir: dir, now: () => 5000 };
    const big = new LibraryStore(opts);
    await big.put('maps', 'a', mapBody('a'));
    const S = fs.statSync(path.join(dir, 'maps', 'a.json')).size;
    await big.put('maps', 'b', mapBody('b'));
    await big.put('maps', 'a', mapBody('a'));
    const trash = fs.readdirSync(path.join(dir, 'trash', 'maps'));
    expect(trash).toHaveLength(1);
    const small = new LibraryStore({ ...opts, maxTotalBytes: Math.floor(2.5 * S) });
    expect(await small.put('maps', 'c', mapBody('c'))).toMatchObject({ ok: false, status: 507 });
    expect(fs.readdirSync(path.join(dir, 'trash', 'maps'))).toEqual(trash);
  });

  it('resolveDataDir honours DATA_DIR, else uses the home folder', () => {
    const prev = process.env.DATA_DIR;
    try {
      process.env.DATA_DIR = '/x/y';
      expect(resolveDataDir()).toBe('/x/y');
      delete process.env.DATA_DIR;
      expect(resolveDataDir()).toBe(path.join(os.homedir(), '.countryball-warfare', 'data'));
    } finally {
      if (prev === undefined) delete process.env.DATA_DIR;
      else process.env.DATA_DIR = prev;
    }
  });

  it('evicts trash by trash time, not by last-saved time', async () => {
    const dir = tmp();
    let t = 1000;
    const opts = { dataDir: dir, now: () => t };
    const first = new LibraryStore(opts);
    await first.put('maps', 'old', mapBody('old'));
    await first.put('maps', 'kep', mapBody('kep'));
    const S = fs.statSync(path.join(dir, 'maps', 'old.json')).size;
    const store = new LibraryStore({ ...opts, maxTotalBytes: Math.floor(3.5 * S) });
    t = 5000;
    await store.put('maps', 'kep', mapBody('kep'));
    t = 9000;
    expect(await store.remove('maps', 'old')).toBe(true);
    t = 9500;
    expect((await store.put('maps', 'new', mapBody('new'))).ok).toBe(true);
    const left = fs.readdirSync(path.join(dir, 'trash', 'maps'));
    expect(left).toHaveLength(1);
    expect(left[0]).toMatch(/^old\.9000-/);
  });

  it('no data folder until the first write', async () => {
    const dir = path.join(tmp(), 'nope');
    const { base } = await start(dir);
    const r = await fetch(`${base}/api/library/maps`);
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).items).toEqual([]);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('corrupt files are skipped', async () => {
    const dir = tmp();
    const { put, list } = await start(dir);
    await put('good', mapBody('good'));
    fs.writeFileSync(path.join(dir, 'maps', 'bad.json'), '{');
    const got = await list();
    expect(got.items.map((i: any) => i.id)).toEqual(['good']);
  });

  it('disk errors answer 500 and the server keeps running', async () => {
    const dir = tmp();
    const file = path.join(dir, 'afile');
    fs.writeFileSync(file, 'x');
    const { base, put } = await start(file);
    const r = await put('m', mapBody('m'));
    expect(r.status).toBe(500);
    expect(typeof ((await r.json()) as any).error).toBe('string');
    await expect(fetch(`${base}/api/library/maps`)).resolves.toBeDefined();
    await expect(fetch(`${base}/`)).resolves.toBeDefined();
  });
});
