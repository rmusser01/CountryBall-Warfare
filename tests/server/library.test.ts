import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createGameServer, loadValidCountry, loadValidTeam, type GameServerHandle } from '../../server/index';
import { LibraryStore, MAX_LIBRARY_BODY_BYTES, resolveDataDir, sniffAsset } from '../../server/Library';
import { parseSavedTeam } from '../../src/net/TeamLibraryFormat';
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

describe('loadValidTeam', () => {
  const good = { name: 'Ok', nations: ['uk'], ballNames: [''], graveStyle: 'headstone', victorySound: 'fanfare', loserSound: 'trombone', media: {} };
  const lib = (data: unknown) => ({ get: async () => ({ data }) }) as never;
  it('returns null for a malformed stored record and the team for a good one', async () => {
    expect(await loadValidTeam(lib({ name: 'Bad', nations: 'uk' }), 'x')).toBeNull();
    expect(await loadValidTeam(lib(null), 'x')).toBeNull();
    expect(await loadValidTeam({ get: async () => null } as never, 'x')).toBeNull();
    expect((await loadValidTeam(lib(good), 'x'))?.name).toBe('Ok');
  });
});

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

  it('a map whose terrain does not parse is not listed, and lists again once its file is fixed', async () => {
    const dir = tmp();
    const store = new LibraryStore({ dataDir: dir });
    await store.put('maps', 'map_a', mapBody('map_a'));
    const file = path.join(dir, 'maps', 'map_a.json');
    const good = fs.readFileSync(file, 'utf8');
    const bad = JSON.parse(good);
    bad.data.voxelsRleBase64 = 'not-rle';
    fs.writeFileSync(file, JSON.stringify(bad));
    fs.utimesSync(file, new Date(5_000), new Date(5_000));
    expect((await store.list('maps')).map((i) => i.id)).toEqual([]);
    fs.writeFileSync(file, good);
    fs.utimesSync(file, new Date(9_000), new Date(9_000));
    expect((await store.list('maps')).map((i) => i.id)).toEqual(['map_a']);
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
    expect((await fetch(`${base}/api/library/bogus`)).status).toBe(404);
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

  it('hand-edited files with bad data or a mismatched id are skipped', async () => {
    const dir = tmp();
    const { base, put, list } = await start(dir);
    await put('m_good', mapBody('m_good'));
    const maps = path.join(dir, 'maps');
    fs.writeFileSync(path.join(maps, 'm_bad.json'), JSON.stringify({ id: 'm_bad', savedAt: 1, savedBy: 'x', data: { name: 'x' } }));
    fs.copyFileSync(path.join(maps, 'm_good.json'), path.join(maps, 'm_twin.json'));
    const huge = JSON.parse(fs.readFileSync(path.join(maps, 'm_good.json'), 'utf8'));
    fs.writeFileSync(path.join(maps, 'm_huge.json'), JSON.stringify({ ...huge, id: 'm_huge', data: { ...huge.data, mapSize: 'huge' } }));
    fs.mkdirSync(path.join(dir, 'teams'));
    fs.writeFileSync(
      path.join(dir, 'teams', 'team_bad.json'),
      JSON.stringify({ id: 'team_bad', savedAt: 1, savedBy: 'x', data: { name: 'Reds' } }),
    );
    expect((await list()).items.map((i: any) => i.id)).toEqual(['m_good']);
    const teams = await fetch(`${base}/api/library/teams`);
    expect(teams.status).toBe(200);
    expect(((await teams.json()) as any).items).toEqual([]);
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

// ---- saved teams and assets ----
function png(w = 2, h = 2): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)]);
  };
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', Buffer.from([1, 2, 3])),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
function wav(opts: { rate?: number; ch?: number; bits?: number; seconds?: number; dataFirst?: boolean } = {}): Buffer {
  const { rate = 22050, ch = 1, bits = 16, seconds = 1 } = opts;
  const dataLen = Math.round(rate * seconds) * 2;
  const fmt = Buffer.alloc(24);
  fmt.write('fmt ', 0);
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8);
  fmt.writeUInt16LE(ch, 10);
  fmt.writeUInt32LE(rate, 12);
  fmt.writeUInt32LE(rate * 2, 16);
  fmt.writeUInt16LE(2, 20);
  fmt.writeUInt16LE(bits, 22);
  const dh = Buffer.alloc(8);
  dh.write('data', 0);
  dh.writeUInt32LE(dataLen, 4);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0);
  head.writeUInt32LE(4 + 24 + 8 + dataLen, 4);
  head.write('WAVE', 8);
  return Buffer.concat([head, ...(opts.dataFirst ? [dh, Buffer.alloc(dataLen), fmt] : [fmt, dh, Buffer.alloc(dataLen)])]);
}
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const teamData = (media: Record<string, string> = {}) => ({
  name: 'Reds',
  nations: ['poland', 'usa'],
  ballNames: ['A', 'B'],
  graveStyle: 'cross',
  victorySound: 'cheer',
  loserSound: 'boo',
  media,
});
const upload = (base: string, body: Buffer | string) =>
  fetch(`${base}/api/library/assets`, { method: 'POST', body: typeof body === 'string' ? body : new Uint8Array(body) });
const putTeam = (base: string, id: string, data: unknown) =>
  fetch(`${base}/api/library/teams/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ savedBy: 'Robert', data }),
  });

describe('teams and assets', () => {
  it('teams kind saves, lists, trashes', async () => {
    const dir = tmp();
    const { base } = await start(dir);
    expect((await putTeam(base, 't1', teamData())).status).toBe(200);
    const { items } = (await (await fetch(`${base}/api/library/teams`)).json()) as any;
    expect(items[0]).toMatchObject({ id: 't1', savedBy: 'Robert' });
    expect(items[0].data.id).toBeUndefined();
    expect((await putTeam(base, 't2', { ...teamData(), nations: ['atlantis'] })).status).toBe(400);
    expect((await fetch(`${base}/api/library/teams/t1`, { method: 'DELETE' })).status).toBe(204);
    expect(fs.readdirSync(path.join(dir, 'trash', 'teams'))).toHaveLength(1);
  });

  it('team body over 48 KB -> 413', async () => {
    const { base } = await start(tmp());
    expect((await putTeam(base, 't1', { ...teamData(), pad: 'x'.repeat(49 * 1024) })).status).toBe(413);
  });

  it('saving a team drops media ids whose file is missing', async () => {
    const { base } = await start(tmp());
    const { id } = (await (await upload(base, png())).json()) as any;
    const ghost = `${'a'.repeat(64)}.png`;
    expect((await putTeam(base, 't1', teamData({ flag: id, grave: ghost }))).status).toBe(200);
    const { items } = (await (await fetch(`${base}/api/library/teams`)).json()) as any;
    expect(items[0].data.media).toEqual({ flag: id });
  });

  it('asset upload stores by content hash and dedupes', async () => {
    const dir = tmp();
    const { base } = await start(dir);
    const bytes = png();
    const r = await upload(base, bytes);
    expect(r.status).toBe(200);
    const { id } = (await r.json()) as any;
    expect(id).toBe(`${sha(bytes)}.png`);
    expect(fs.existsSync(path.join(dir, 'assets', id))).toBe(true);
    const n = fs.readdirSync(path.join(dir, 'assets')).length;
    expect(((await (await upload(base, bytes)).json()) as any).id).toBe(id);
    expect(fs.readdirSync(path.join(dir, 'assets'))).toHaveLength(n);
    const g = await fetch(`${base}/api/library/assets/${id}`);
    expect(g.status).toBe(200);
    expect(g.headers.get('content-type')).toBe('image/png');
    expect(g.headers.get('cache-control')).toContain('immutable');
    expect(g.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await g.arrayBuffer()).equals(bytes)).toBe(true);
  });

  it('asset upload refuses non-PNG/WAV bytes, oversized PNG dimensions and bad WAVs', async () => {
    const { base } = await start(tmp());
    expect((await upload(base, 'hello world, not media at all')).status).toBe(415);
    expect((await upload(base, png(2000, 10))).status).toBe(415);
    expect((await upload(base, wav({ seconds: 3.2 }))).status).toBe(415);
    expect((await upload(base, wav({ ch: 2 }))).status).toBe(415);
    expect((await upload(base, wav({ dataFirst: true }))).status).toBe(415);
    expect((await upload(base, Buffer.alloc(400 * 1024))).status).toBe(413);
  });

  it('sniffAsset is bounds-safe on truncated input', () => {
    expect(sniffAsset(png().subarray(0, 20)).ok).toBe(false);
    const w = wav();
    expect(sniffAsset(w.subarray(0, w.length - 5)).ok).toBe(false);
    expect(sniffAsset(w.subarray(0, 30)).ok).toBe(false);
    expect(sniffAsset(w)).toEqual({ ok: true, ext: 'wav' });
  });

  it('a valid 3 s WAV is accepted', async () => {
    const { base } = await start(tmp());
    const r = await upload(base, wav({ seconds: 3 }));
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).id).toMatch(/\.wav$/);
  });

  it('asset GET with a bad id -> 400; unknown id -> 404; other methods refused', async () => {
    const { base } = await start(tmp());
    expect((await fetch(`${base}/api/library/assets/nope`)).status).toBe(400);
    expect((await fetch(`${base}/api/library/assets/${'b'.repeat(64)}.png`)).status).toBe(404);
    expect((await fetch(`${base}/api/library/assets`)).status).toBe(405);
    expect((await fetch(`${base}/api/library/assets/${'b'.repeat(64)}.png`, { method: 'DELETE' })).status).toBe(405);
  });

  it('asset upload that would pass the cap -> 507', async () => {
    const store = new LibraryStore({ dataDir: tmp(), maxTotalBytes: 50 });
    expect(await store.putAsset(png())).toMatchObject({ ok: false, status: 507 });
  });

  it('get returns the stored team record and null for an unknown id', async () => {
    const dir = tmp();
    const store = new LibraryStore({ dataDir: dir });
    await store.put('teams', 't1', { savedBy: 'R', data: teamData() });
    const p = parseSavedTeam(teamData());
    expect((await store.get('teams', 't1'))?.data).toEqual(p.ok && p.team);
    expect(await store.get('teams', 'nope')).toBeNull();
  });
});

describe('sniffAsset edge cases', () => {
  const side = { ok: false, error: 'Picture must be 1-1024 px per side.' };
  const format = { ok: false, error: 'Sound must be PCM mono 16-bit, 8-48 kHz.' };
  const noData = { ok: false, error: 'Sound has no usable data chunk.' };
  // wav() layout: RIFF header 0-11, `fmt ` chunk 12-35, `data` chunk from 36.
  const patched = (b: Buffer, patch: (b: Buffer) => void) => (patch(b), b);

  it('PNG header and size limits', () => {
    expect(sniffAsset(patched(png(), (b) => b.write('IHDX', 12)))).toEqual({ ok: false, error: 'Bad PNG header.' });
    expect(sniffAsset(png(0, 10))).toEqual(side);
    expect(sniffAsset(png(1024, 1024))).toEqual({ ok: true, ext: 'png' });
    expect(sniffAsset(png(1025, 1))).toEqual(side);
  });

  it('WAV rate, bit depth and format limits', () => {
    expect(sniffAsset(wav({ rate: 8000 }))).toEqual({ ok: true, ext: 'wav' });
    expect(sniffAsset(wav({ rate: 48000 }))).toEqual({ ok: true, ext: 'wav' });
    expect(sniffAsset(wav({ rate: 7999 }))).toEqual(format);
    expect(sniffAsset(wav({ rate: 48001 }))).toEqual(format);
    expect(sniffAsset(wav({ bits: 8 }))).toEqual(format);
    expect(sniffAsset(patched(wav(), (b) => b.writeUInt16LE(3, 20)))).toEqual(format);
  });

  it('WAV chunk walking', () => {
    // A fmt chunk that really is 14 bytes long (2 bytes spliced out), so only the size guard can stop it.
    const short = wav();
    short.writeUInt32LE(14, 16);
    expect(sniffAsset(Buffer.concat([short.subarray(0, 34), short.subarray(36)]))).toEqual(noData);
    const list = Buffer.alloc(12); // id, size 3, 3 bytes of body, 1 pad byte
    list.write('LIST', 0);
    list.writeUInt32LE(3, 4);
    const w = wav();
    expect(sniffAsset(Buffer.concat([w.subarray(0, 36), list, w.subarray(36)]))).toEqual({ ok: true, ext: 'wav' });
    expect(sniffAsset(patched(wav(), (b) => b.write('WAVX', 8)))).toEqual({
      ok: false,
      error: 'Only PNG pictures and WAV sounds are accepted.',
    });
    expect(sniffAsset(wav().subarray(0, 36))).toEqual(noData);
  });
});

describe('countries', () => {
  const putCountry = (base: string, id: string, data: unknown) =>
    fetch(`${base}/api/library/countries/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ savedBy: 'Robert', data }),
    });

  it('is write-once (live and trash), checks the flag asset, caps the body, lists', async () => {
    const { base } = await start(tmp());
    const { id: flag } = (await (await upload(base, png())).json()) as any;
    const c = { name: 'Okland', accessory: 'none', flag, quips: {} };
    expect((await putCountry(base, 'country_c1', c)).status).toBe(200);
    expect((await putCountry(base, 'country_c1', c)).status).toBe(409);
    const { items } = (await (await fetch(`${base}/api/library/countries`)).json()) as any;
    expect(items[0]).toMatchObject({ id: 'country_c1', data: { name: 'Okland' } });
    expect((await fetch(`${base}/api/library/countries/country_c1`, { method: 'DELETE' })).status).toBe(204);
    expect((await putCountry(base, 'country_c1', c)).status).toBe(409);
    expect((await putCountry(base, 'country_c2', { ...c, flag: `${'a'.repeat(64)}.png` })).status).toBe(400);
    expect((await putCountry(base, 'hidden', c)).status).toBe(400);
    expect((await putCountry(base, '_draft', c)).status).toBe(400);
    expect((await putCountry(base, 'country_c4', { name: 'X', accessory: 'none', quips: {} })).status).toBe(400);
    expect((await putCountry(base, 'country_c3', { ...c, pad: 'x'.repeat(5000) })).status).toBe(413);
  });

  it('a team PUT drops a missing flag from embedded customNations', async () => {
    const { base } = await start(tmp());
    const ghost = `${'a'.repeat(64)}.png`;
    const data = { ...teamData(), nations: ['uk', 'c_x'], ballNames: ['', ''], customNations: { c_x: { name: 'X', accessory: 'none', flag: ghost, quips: {} } } };
    expect((await putTeam(base, 't1', data)).status).toBe(200);
    const { items } = (await (await fetch(`${base}/api/library/teams`)).json()) as any;
    expect(items[0].data.customNations.c_x.flag).toBeUndefined();
    expect(items[0].data.customNations.c_x.name).toBe('X');
  });

  it('loadValidCountry returns null for malformed and the country for a good one', async () => {
    const lib = (data: unknown) => ({ get: async () => ({ data }) }) as never;
    expect(await loadValidCountry(lib({ name: '' }), 'x')).toBeNull();
    const f = `${'b'.repeat(64)}.png`;
    expect(await loadValidCountry(lib({ name: 'Ok', accessory: 'none', flag: f, quips: {} }), 'x')).toMatchObject({ name: 'Ok', flag: f });
  });
});

describe('read-only library and subpath hosting', () => {
  it('blocks public writes when libraryReadOnly is enabled and allows Bearer token writes when configured', async () => {
    const dir = tmp();
    const h = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: dir,
      libraryReadOnly: true,
      libraryWriteToken: 'super-secret-token',
    });
    servers.push(h);
    const base = `http://127.0.0.1:${h.port}`;

    // Public GET works and advertises readOnly: true
    const listRes = await fetch(`${base}/api/library/maps`);
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toMatchObject({ items: [], readOnly: true });

    // Unauthenticated PUT / POST / DELETE are rejected with 403
    const unauthPut = await fetch(`${base}/api/library/maps/map_ro`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(mapBody('map_ro')),
    });
    expect(unauthPut.status).toBe(403);

    const unauthAsset = await fetch(`${base}/api/library/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    });
    expect(unauthAsset.status).toBe(403);

    // Wrong token is also rejected
    const badTokenPut = await fetch(`${base}/api/library/maps/map_ro`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong' },
      body: JSON.stringify(mapBody('map_ro')),
    });
    expect(badTokenPut.status).toBe(403);

    // Valid Bearer token succeeds for PUT and DELETE
    const authPut = await fetch(`${base}/api/library/maps/map_ro`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer super-secret-token',
      },
      body: JSON.stringify(mapBody('map_ro')),
    });
    expect(authPut.status).toBe(200);

    const unauthDel = await fetch(`${base}/api/library/maps/map_ro`, { method: 'DELETE' });
    expect(unauthDel.status).toBe(403);

    const authDel = await fetch(`${base}/api/library/maps/map_ro`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer super-secret-token' },
    });
    expect(authDel.status).toBe(204);
  });

  it('serves healthz, redirects bare basePath, and handles subpath API requests', async () => {
    const dir = tmp();
    const h = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      dataDir: dir,
      basePath: '/game/polandball',
      libraryReadOnly: true,
    });
    servers.push(h);
    const base = `http://127.0.0.1:${h.port}`;

    const redirectRes = await fetch(`${base}/game/polandball?join=ABC123`, { redirect: 'manual' });
    expect(redirectRes.status).toBe(301);
    expect(redirectRes.headers.get('location')).toBe('/game/polandball/?join=ABC123');

    const healthRoot = await fetch(`${base}/healthz`);
    expect(healthRoot.status).toBe(200);
    expect(await healthRoot.json()).toEqual({ ok: true, matches: 0 });

    const healthSub = await fetch(`${base}/game/polandball/healthz`);
    expect(healthSub.status).toBe(200);
    expect(await healthSub.json()).toEqual({ ok: true, matches: 0 });

    const apiSub = await fetch(`${base}/game/polandball/api/library/maps`);
    expect(apiSub.status).toBe(200);
    expect(await apiSub.json()).toMatchObject({ items: [], readOnly: true });
  });
});
