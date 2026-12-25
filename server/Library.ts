/*
 * Shared map library storage. Live maps: <data dir>/maps/<id>.json. The default data dir is
 * ~/.countryball-warfare/data (outside any checkout); override it with DATA_DIR.
 * Replaced/deleted versions go to <data dir>/trash/maps/<id>.<stamp>-<hex>.json. To restore one,
 * move it back to maps/<id>.json (the id is the text before the first dot).
 * Emptying trash by hand (or cap eviction) lets a browser's old copy of a deleted map upload again.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { COUNTRY_ID_RE, LIBRARY_API_BASE, LIBRARY_ID_RE, type LibraryItem } from '../src/net/LibraryApi';
import { MAX_COUNTRY_BODY_BYTES, parseCustomCountry } from '../src/net/CountryLibraryFormat';
import { sanitizeDisplayName } from '../src/net/Protocol';
import {
  ASSET_ID_RE,
  MAX_ASSET_BYTES,
  MAX_TEAM_BODY_BYTES,
  parseSavedTeam,
} from '../src/net/TeamLibraryFormat';
import { MAX_CBMAP_BYTES, parseCustomMapJson } from '../src/sim/editor/CustomMapFormat';
import { MAP_SIZE_PRESETS } from '../src/sim/game/Types';

export const MAX_LIBRARY_BODY_BYTES = MAX_CBMAP_BYTES + 16 * 1024;
export const DEFAULT_MAX_LIBRARY_BYTES = 256 * 1024 * 1024;

export function resolveDataDir(): string {
  return process.env.DATA_DIR ?? path.join(os.homedir(), '.countryball-warfare', 'data');
}

export type LibraryKind = 'maps' | 'teams' | 'countries';
const KINDS: readonly string[] = ['maps', 'teams', 'countries'];
const MAX_BODY: Record<LibraryKind, number> = {
  maps: MAX_LIBRARY_BODY_BYTES,
  teams: MAX_TEAM_BODY_BYTES,
  countries: MAX_COUNTRY_BODY_BYTES,
};

type PutResult =
  | { ok: true; item: LibraryItem }
  | { ok: false; status: 400 | 409 | 507; error: string };

export type AssetResult =
  | { ok: true; id: string }
  | { ok: false; status: 413 | 415 | 507; error: string };

const MAX_PNG_SIDE = 1024;
const MAX_WAV_SECONDS = 3.05;

/** Decides the asset type from the bytes alone (never from a client header or name). */
export function sniffAsset(b: Buffer): { ok: true; ext: 'png' | 'wav' } | { ok: false; error: string } {
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) {
    if (b.toString('latin1', 12, 16) !== 'IHDR') return { ok: false, error: 'Bad PNG header.' };
    const w = b.readUInt32BE(16);
    const h = b.readUInt32BE(20);
    if (w < 1 || h < 1 || w > MAX_PNG_SIDE || h > MAX_PNG_SIDE) {
      return { ok: false, error: `Picture must be 1-${MAX_PNG_SIDE} px per side.` };
    }
    return { ok: true, ext: 'png' };
  }
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE') {
    let rate = 0;
    let pos = 12;
    while (pos + 8 <= b.length) {
      const type = b.toString('latin1', pos, pos + 4);
      const size = b.readUInt32LE(pos + 4);
      const body = pos + 8;
      if (type === 'fmt ') {
        if (size < 16 || body + 16 > b.length) break;
        rate = b.readUInt32LE(body + 4);
        if (b.readUInt16LE(body) !== 1 || b.readUInt16LE(body + 2) !== 1 || b.readUInt16LE(body + 14) !== 16 || rate < 8000 || rate > 48000) {
          return { ok: false, error: 'Sound must be PCM mono 16-bit, 8-48 kHz.' };
        }
      } else if (type === 'data') {
        if (!rate) return { ok: false, error: 'Sound has no format chunk before its data.' };
        if (body + size > b.length) return { ok: false, error: 'Sound data is truncated.' };
        if (size > Math.ceil(MAX_WAV_SECONDS * rate) * 2) return { ok: false, error: 'Sound is longer than 3 seconds.' };
        return { ok: true, ext: 'wav' };
      }
      pos = body + size + (size & 1);
    }
    return { ok: false, error: 'Sound has no usable data chunk.' };
  }
  return { ok: false, error: 'Only PNG pictures and WAV sounds are accepted.' };
}

/** True when a stored file's data is usable by the clients that list it. */
function validLibraryData(kind: LibraryKind, data: unknown): boolean {
  if (kind === 'teams') return parseSavedTeam(data).ok;
  if (kind === 'countries') return parseCustomCountry(data).ok;
  // The terrain is checked separately (LibraryStore.list), once per file change.
  const m = (data ?? {}) as Record<string, unknown>;
  return (
    [m.name, m.mapSize, m.biome].every((v) => typeof v === 'string') &&
    // The lobby map list reads MAP_SIZE_PRESETS[mapSize].label, so an unknown size would break it.
    Object.prototype.hasOwnProperty.call(MAP_SIZE_PRESETS, m.mapSize as string) &&
    (m.view === undefined || m.view === 'side') &&
    [m.waterLevel, m.updatedAt].every((v) => typeof v === 'number') &&
    Array.isArray(m.spawns) &&
    (m.fortSlots === undefined || Array.isArray(m.fortSlots))
  );
}

export class LibraryStore {
  private readonly dataDir: string;
  private readonly maxTotalBytes: number;
  private readonly now: () => number;
  private chain: Promise<unknown> = Promise.resolve();
  /** Whether each listed map's terrain parsed, by file name; re-checked when the file's mtime or size changes. */
  private readonly mapChecks = new Map<string, { mtimeMs: number; size: number; ok: boolean }>();

  constructor(opts: { dataDir: string; maxTotalBytes?: number; now?: () => number }) {
    this.dataDir = opts.dataDir;
    this.maxTotalBytes = opts.maxTotalBytes ?? DEFAULT_MAX_LIBRARY_BYTES;
    this.now = opts.now ?? Date.now;
  }

  isKind(k: string): k is LibraryKind {
    return KINDS.includes(k);
  }

  private liveDir(kind: LibraryKind): string {
    return path.join(this.dataDir, kind);
  }

  assetPath(id: string): string {
    return path.join(this.assetsDir(), id);
  }

  private assetsDir(): string {
    return path.join(this.dataDir, 'assets');
  }

  private trashDir(kind: LibraryKind): string {
    return path.join(this.dataDir, 'trash', kind);
  }

  /** All mutations run one at a time; a failed one never poisons the chain. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  async list(kind: LibraryKind): Promise<LibraryItem[]> {
    const names = await readdirOrEmpty(this.liveDir(kind));
    const items: LibraryItem[] = [];
    const seen = new Set<string>();
    for (const name of names) {
      if (!name.endsWith('.json') || !LIBRARY_ID_RE.test(name.slice(0, -5))) continue;
      try {
        const file = path.join(this.liveDir(kind), name);
        const st = kind === 'maps' ? await fs.promises.stat(file) : null;
        const item = JSON.parse(await fs.promises.readFile(file, 'utf8')) as LibraryItem;
        if (typeof item?.id !== 'string' || typeof item.savedAt !== 'number') {
          throw new Error('bad shape');
        }
        if (item.id !== name.slice(0, -5) || !validLibraryData(kind, item.data)) {
          throw new Error('bad data');
        }
        if (st) {
          seen.add(name);
          let c = this.mapChecks.get(name);
          if (!c || c.mtimeMs !== st.mtimeMs || c.size !== st.size) {
            c = { mtimeMs: st.mtimeMs, size: st.size, ok: parseCustomMapJson(JSON.stringify(item.data)).ok };
            this.mapChecks.set(name, c);
          }
          if (!c.ok) throw new Error('bad terrain');
        }
        items.push(item);
      } catch {
        console.warn(`Library: skipping unreadable file ${kind}/${name}`);
      }
    }
    if (kind === 'maps') for (const name of this.mapChecks.keys()) if (!seen.has(name)) this.mapChecks.delete(name);
    return items.sort((a, b) => b.savedAt - a.savedAt);
  }

  async trashedIds(kind: LibraryKind): Promise<string[]> {
    const names = await readdirOrEmpty(this.trashDir(kind));
    return [...new Set(names.map((n) => n.split('.')[0] ?? ''))].filter(Boolean);
  }

  async get(kind: LibraryKind, id: string): Promise<LibraryItem | null> {
    if (!LIBRARY_ID_RE.test(id)) return null;
    try {
      return JSON.parse(
        await fs.promises.readFile(path.join(this.liveDir(kind), `${id}.json`), 'utf8'),
      ) as LibraryItem;
    } catch {
      return null;
    }
  }

  /** Makes room for `extra` bytes (oldest trash of `trashKind` goes first). Returns an error text if still over the cap. */
  private async ensureRoom(trashKind: LibraryKind, extra: number): Promise<string | null> {
    let total = (await dirSize(this.dataDir)) + extra;
    const trashBytes = await dirSize(this.trashDir(trashKind));
    if (total - trashBytes <= this.maxTotalBytes && total > this.maxTotalBytes) {
      for (const f of await oldestFirst(this.trashDir(trashKind))) {
        if (total <= this.maxTotalBytes) break;
        const size = (await fs.promises.stat(f)).size;
        await fs.promises.unlink(f);
        total -= size;
      }
    }
    if (total <= this.maxTotalBytes) return null;
    return `Library is full (${Math.round(this.maxTotalBytes / (1024 * 1024))} MB).`;
  }

  /** Stores a picture/sound under its content hash; the name is never client-supplied. */
  putAsset(bytes: Buffer): Promise<AssetResult> {
    return this.serial(async () => {
      if (bytes.length > MAX_ASSET_BYTES) return { ok: false, status: 413, error: 'File too large.' };
      const sniff = sniffAsset(bytes);
      if (!sniff.ok) return { ok: false, status: 415, error: sniff.error };
      const id = `${createHash('sha256').update(bytes).digest('hex')}.${sniff.ext}`;
      const finalPath = path.join(this.assetsDir(), id);
      if (await exists(finalPath)) return { ok: true, id };

      await fs.promises.mkdir(this.assetsDir(), { recursive: true });
      await fs.promises.mkdir(this.trashDir('teams'), { recursive: true });
      const full = await this.ensureRoom('teams', bytes.length);
      if (full) return { ok: false, status: 507, error: full };

      const tmp = `${finalPath}.${randomBytes(4).toString('hex')}.tmp`;
      try {
        await fs.promises.writeFile(tmp, bytes);
        await fs.promises.rename(tmp, finalPath);
      } catch (err) {
        await fs.promises.unlink(tmp).catch(() => undefined);
        throw err;
      }
      return { ok: true, id };
    });
  }

  put(kind: LibraryKind, id: string, body: unknown): Promise<PutResult> {
    return this.serial(async () => {
      const b = (body ?? {}) as { savedBy?: unknown; data?: unknown };
      let data: unknown;
      if (kind === 'maps') {
        const parsed = parseCustomMapJson(JSON.stringify(b.data ?? null));
        if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
        data = { ...parsed.map, id };
      } else if (kind === 'countries') {
        // Write-once: a country id is never reused, even after delete (teams embed copies by id).
        if ((await exists(path.join(this.liveDir(kind), `${id}.json`))) || (await this.trashedIds(kind)).includes(id)) {
          return { ok: false, status: 409, error: 'Country id already used.' };
        }
        const parsed = parseCustomCountry(b.data, { requireFlag: true });
        if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
        if (!(await exists(path.join(this.assetsDir(), parsed.country.flag as string)))) {
          return { ok: false, status: 400, error: 'Flag picture not found.' };
        }
        data = parsed.country;
      } else {
        const parsed = parseSavedTeam(b.data);
        if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
        const team = parsed.team;
        for (const c of Object.values(team.customNations ?? {})) {
          if (c.flag && !(await exists(path.join(this.assetsDir(), c.flag)))) delete c.flag;
        }
        for (const k of Object.keys(team.media) as (keyof typeof team.media)[]) {
          if (!(await exists(path.join(this.assetsDir(), team.media[k] as string)))) delete team.media[k];
        }
        data = team;
      }

      const stamp = this.now();
      const item: LibraryItem = {
        id,
        savedBy: sanitizeDisplayName(b.savedBy, 'Player'),
        savedAt: stamp,
        data,
      };
      const text = JSON.stringify(item);

      await fs.promises.mkdir(this.liveDir(kind), { recursive: true });
      await fs.promises.mkdir(this.trashDir(kind), { recursive: true });

      const full = await this.ensureRoom(kind, Buffer.byteLength(text));
      if (full) return { ok: false, status: 507, error: full };

      const finalPath = path.join(this.liveDir(kind), `${id}.json`);
      const tmp = `${finalPath}.${randomBytes(4).toString('hex')}.tmp`;
      try {
        await fs.promises.writeFile(tmp, text);
        if (await exists(finalPath)) {
          await fs.promises.copyFile(finalPath, this.trashPath(kind, id, stamp));
        }
        await fs.promises.rename(tmp, finalPath);
      } catch (err) {
        await fs.promises.unlink(tmp).catch(() => undefined);
        throw err;
      }
      return { ok: true, item };
    });
  }

  remove(kind: LibraryKind, id: string): Promise<boolean> {
    return this.serial(async () => {
      const finalPath = path.join(this.liveDir(kind), `${id}.json`);
      if (!(await exists(finalPath))) return false;
      await fs.promises.mkdir(this.trashDir(kind), { recursive: true });
      await fs.promises.rename(finalPath, this.trashPath(kind, id, this.now()));
      return true;
    });
  }

  private trashPath(kind: LibraryKind, id: string, stamp: number): string {
    return path.join(this.trashDir(kind), `${id}.${stamp}-${randomBytes(4).toString('hex')}.json`);
  }
}

const exists = (p: string): Promise<boolean> => fs.promises.access(p).then(() => true, () => false);

async function readdirOrEmpty(dir: string): Promise<string[]> {
  try {
    return await fs.promises.readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

async function dirSize(dir: string): Promise<number> {
  let sum = 0;
  for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    sum += e.isDirectory() ? await dirSize(p) : (await fs.promises.stat(p)).size;
  }
  return sum;
}

/** Oldest trash first, by the stamp in `<id>.<stamp>-<hex>.json` (not mtime: rename keeps the old one). */
async function oldestFirst(dir: string): Promise<string[]> {
  const stamp = (n: string) => Number(n.split('.')[1]?.split('-')[0]) || 0;
  const names = (await fs.promises.readdir(dir)).sort(
    (a, b) => stamp(a) - stamp(b) || (a < b ? -1 : a > b ? 1 : 0),
  );
  return names.map((n) => path.join(dir, n));
}

function sendJson(res: http.ServerResponse, status: number, body?: unknown): void {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (status === 204) {
    res.writeHead(204, headers);
    res.end();
    return;
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

/** Reads the body; resolves null when it exceeded the limit (rest is drained, socket kept for the 413). */
function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let tooBig = false;
    req.on('data', (c: Buffer) => {
      bytes += c.length;
      if (bytes > limit) {
        tooBig = true;
        chunks.length = 0;
      } else if (!tooBig) {
        chunks.push(c);
      }
    });
    req.on('end', () => resolve(tooBig ? null : Buffer.concat(chunks)));
    req.on('error', reject);
    req.on('aborted', () => reject(new Error('Client aborted request.')));
  });
}

export interface LibraryAuthOptions {
  readOnly?: boolean;
  writeToken?: string;
}

function tokensEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function isWriteAuthorized(req: http.IncomingMessage, auth?: LibraryAuthOptions): boolean {
  const readOnly = Boolean(auth?.readOnly);
  const writeToken = auth?.writeToken?.trim() ?? '';
  if (!readOnly && !writeToken) return true;
  if (!writeToken) return false;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    if (tokensEqual(authHeader.slice('Bearer '.length).trim(), writeToken)) return true;
  }
  const tokenHeader = req.headers['x-library-token'];
  if (typeof tokenHeader === 'string' && tokensEqual(tokenHeader.trim(), writeToken)) {
    return true;
  }
  return false;
}

export async function handleLibraryRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  store: LibraryStore,
  pathname: string,
  auth?: LibraryAuthOptions,
): Promise<void> {
  try {
    await route(req, res, store, pathname, auth);
  } catch (err) {
    console.error('Library error:', err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Server library error.' });
    else res.end();
  }
}

async function route(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  store: LibraryStore,
  pathname: string,
  auth?: LibraryAuthOptions,
): Promise<void> {
  const method = req.method ?? 'GET';
  const rest = pathname.startsWith(`${LIBRARY_API_BASE}/`)
    ? pathname.slice(LIBRARY_API_BASE.length + 1).split('/')
    : [];
  const [kind = '', id, ...extra] = rest;
  if (kind === 'assets') return routeAsset(req, res, store, method, id, extra, auth);
  if (!store.isKind(kind) || extra.length > 0 || id === '') {
    req.resume();
    return sendJson(res, 404, { error: 'Not found.' });
  }

  if (id === undefined) {
    if (method !== 'GET') {
      req.resume();
      return sendJson(res, 405, { error: 'Method not allowed.' });
    }
    const [items, trashedIds] = await Promise.all([store.list(kind), store.trashedIds(kind)]);
    const publicReadOnly = Boolean(auth?.readOnly || auth?.writeToken?.trim());
    return sendJson(res, 200, publicReadOnly ? { items, trashedIds, readOnly: true } : { items, trashedIds });
  }

  if (method !== 'PUT' && method !== 'DELETE') {
    req.resume();
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }
  if (!isWriteAuthorized(req, auth)) {
    req.resume();
    return sendJson(res, 403, { error: 'Server library is read-only.' });
  }
  if (!LIBRARY_ID_RE.test(id) || (kind === 'countries' && method === 'PUT' && !COUNTRY_ID_RE.test(id))) {
    req.resume();
    return sendJson(res, 400, { error: 'Invalid id.' });
  }

  if (method === 'DELETE') {
    req.resume();
    if (await store.remove(kind, id)) return sendJson(res, 204);
    return sendJson(res, 404, { error: 'Not found.' });
  }

  if (!(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
    req.resume();
    return sendJson(res, 415, { error: 'Content-Type must be application/json.' });
  }
  const raw = await readBody(req, MAX_BODY[kind]);
  if (raw === null) return sendJson(res, 413, { error: 'Request body too large.' });

  let body: unknown;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    return sendJson(res, 400, { error: 'Invalid JSON.' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return sendJson(res, 400, { error: 'Body must be a JSON object.' });
  }
  const result = await store.put(kind, id, body);
  if (!result.ok) return sendJson(res, result.status, { error: result.error });
  return sendJson(res, 200, { item: result.item });
}

const ASSET_TYPES: Record<string, string> = { png: 'image/png', wav: 'audio/wav' };

async function routeAsset(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  store: LibraryStore,
  method: string,
  id: string | undefined,
  extra: string[],
  auth?: LibraryAuthOptions,
): Promise<void> {
  if (extra.length > 0) {
    req.resume();
    return sendJson(res, 404, { error: 'Not found.' });
  }
  if (id === undefined && method === 'POST') {
    if (!isWriteAuthorized(req, auth)) {
      req.resume();
      return sendJson(res, 403, { error: 'Server library is read-only.' });
    }
    const raw = await readBody(req, MAX_ASSET_BYTES);
    if (raw === null) return sendJson(res, 413, { error: 'File too large.' });
    const r = await store.putAsset(raw);
    return r.ok ? sendJson(res, 200, { id: r.id }) : sendJson(res, r.status, { error: r.error });
  }
  req.resume();
  if (id === undefined || method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed.' });
  if (!ASSET_ID_RE.test(id)) return sendJson(res, 400, { error: 'Invalid id.' });
  let buf: Buffer;
  try {
    buf = await fs.promises.readFile(store.assetPath(id));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return sendJson(res, 404, { error: 'Not found.' });
    throw err;
  }
  res.writeHead(200, {
    'Content-Type': ASSET_TYPES[id.slice(-3)] ?? 'application/octet-stream',
    'Content-Length': buf.length,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(buf);
}
