/*
 * Shared map library storage. Live maps: <data dir>/maps/<id>.json. The default data dir is
 * ~/.countryball-warfare/data (outside any checkout); override it with DATA_DIR.
 * Replaced/deleted versions go to <data dir>/trash/maps/<id>.<stamp>-<hex>.json. To restore one,
 * move it back to maps/<id>.json (the id is the text before the first dot).
 * Emptying trash by hand (or cap eviction) lets a browser's old copy of a deleted map upload again.
 */

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { LIBRARY_API_BASE, LIBRARY_ID_RE, type LibraryItem } from '../src/net/LibraryApi';
import { sanitizeDisplayName } from '../src/net/Protocol';
import { MAX_CBMAP_BYTES, parseCustomMapJson } from '../src/sim/editor/CustomMapFormat';

export const MAX_LIBRARY_BODY_BYTES = MAX_CBMAP_BYTES + 16 * 1024;
export const DEFAULT_MAX_LIBRARY_BYTES = 256 * 1024 * 1024;

export function resolveDataDir(): string {
  return process.env.DATA_DIR ?? path.join(os.homedir(), '.countryball-warfare', 'data');
}

export type LibraryKind = 'maps';
const KINDS: readonly string[] = ['maps'];

type PutResult =
  | { ok: true; item: LibraryItem }
  | { ok: false; status: 400 | 507; error: string };

export class LibraryStore {
  private readonly dataDir: string;
  private readonly maxTotalBytes: number;
  private readonly now: () => number;
  private chain: Promise<unknown> = Promise.resolve();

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
    for (const name of names) {
      if (!name.endsWith('.json') || !LIBRARY_ID_RE.test(name.slice(0, -5))) continue;
      try {
        const item = JSON.parse(
          await fs.promises.readFile(path.join(this.liveDir(kind), name), 'utf8'),
        ) as LibraryItem;
        if (typeof item?.id !== 'string' || typeof item.savedAt !== 'number') {
          throw new Error('bad shape');
        }
        items.push(item);
      } catch {
        console.warn(`Library: skipping unreadable file ${kind}/${name}`);
      }
    }
    return items.sort((a, b) => b.savedAt - a.savedAt);
  }

  async trashedIds(kind: LibraryKind): Promise<string[]> {
    const names = await readdirOrEmpty(this.trashDir(kind));
    return [...new Set(names.map((n) => n.split('.')[0] ?? ''))].filter(Boolean);
  }

  put(kind: LibraryKind, id: string, body: unknown): Promise<PutResult> {
    return this.serial(async () => {
      const b = (body ?? {}) as { savedBy?: unknown; data?: unknown };
      const parsed = parseCustomMapJson(JSON.stringify(b.data ?? null));
      if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };

      const stamp = this.now();
      const item: LibraryItem = {
        id,
        savedBy: sanitizeDisplayName(b.savedBy, 'Player'),
        savedAt: stamp,
        data: { ...parsed.map, id },
      };
      const text = JSON.stringify(item);

      await fs.promises.mkdir(this.liveDir(kind), { recursive: true });
      await fs.promises.mkdir(this.trashDir(kind), { recursive: true });

      let total = (await dirSize(this.dataDir)) + Buffer.byteLength(text);
      const trashBytes = await dirSize(this.trashDir(kind));
      if (total - trashBytes <= this.maxTotalBytes && total > this.maxTotalBytes) {
        for (const f of await oldestFirst(this.trashDir(kind))) {
          if (total <= this.maxTotalBytes) break;
          const size = (await fs.promises.stat(f)).size;
          await fs.promises.unlink(f);
          total -= size;
        }
      }
      if (total > this.maxTotalBytes) {
        const mb = Math.round(this.maxTotalBytes / (1024 * 1024));
        return { ok: false, status: 507, error: `Library is full (${mb} MB).` };
      }

      const finalPath = path.join(this.liveDir(kind), `${id}.json`);
      const tmp = `${finalPath}.${randomBytes(4).toString('hex')}.tmp`;
      try {
        await fs.promises.writeFile(tmp, text);
        if (fs.existsSync(finalPath)) {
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
      if (!fs.existsSync(finalPath)) return false;
      await fs.promises.mkdir(this.trashDir(kind), { recursive: true });
      await fs.promises.rename(finalPath, this.trashPath(kind, id, this.now()));
      return true;
    });
  }

  private trashPath(kind: LibraryKind, id: string, stamp: number): string {
    return path.join(this.trashDir(kind), `${id}.${stamp}-${randomBytes(4).toString('hex')}.json`);
  }
}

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
function readBody(req: http.IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let tooBig = false;
    req.on('data', (c: Buffer) => {
      bytes += c.length;
      if (bytes > MAX_LIBRARY_BODY_BYTES) {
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

export async function handleLibraryRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  store: LibraryStore,
  pathname: string,
): Promise<void> {
  try {
    await route(req, res, store, pathname);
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
): Promise<void> {
  const method = req.method ?? 'GET';
  const rest = pathname.startsWith(`${LIBRARY_API_BASE}/`)
    ? pathname.slice(LIBRARY_API_BASE.length + 1).split('/')
    : [];
  const [kind = '', id, ...extra] = rest;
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
    return sendJson(res, 200, { items, trashedIds });
  }

  if (method !== 'PUT' && method !== 'DELETE') {
    req.resume();
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }
  if (!LIBRARY_ID_RE.test(id)) {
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
  const raw = await readBody(req);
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
