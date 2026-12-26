import { clientLibraryApiBase, toLibraryId, type LibraryItem } from '../net/LibraryApi';
import { mapSizeError, parseCustomMapJson, type CustomMapData } from '../sim/editor/CustomMapFormat';
import {
  generateMapId,
  extractMeta,
  type CustomMapMeta,
  type CustomMapStore,
} from './CustomMapStore';

export const LIBRARY_UNREACHABLE_ERROR = "Couldn't reach the server library; try again.";

type Fail = { ok: false; error: string };

export async function libraryRequest(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<{ res: Response } | { error: string }> {
  try {
    return { res: await fetchFn(url, { ...init, signal: AbortSignal.timeout(20000) }) };
  } catch {
    return { error: LIBRARY_UNREACHABLE_ERROR };
  }
}

export async function libraryHttpError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (body && typeof body.error === 'string') return body.error;
  } catch {
    // fall through
  }
  return `Server library error (${res.status}).`;
}

/**
 * Map library: the server's shared library when reachable, else the browser's CustomMapStore.
 * Reads are synchronous and served from a cache filled by refresh().
 */
export class MapLibrary {
  private readonly local: CustomMapStore;
  private readonly savedBy: () => string;
  private readonly fetchFn: typeof fetch;
  private isOnline = false;
  private isReadOnly = false;
  private cache = new Map<string, LibraryItem<CustomMapData>>();
  private inflight: Promise<void> | null = null;
  /** Saves (item) and deletes (null) completed while a refresh is in flight; they win over its older list. */
  private pendingWrites: Map<string, LibraryItem<CustomMapData> | null> | null = null;

  constructor(opts: { local: CustomMapStore; savedBy: () => string; fetchFn?: typeof fetch }) {
    this.local = opts.local;
    this.savedBy = opts.savedBy;
    // Lazy, so constructing without a global fetch never throws.
    this.fetchFn = opts.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  }

  get online(): boolean {
    return this.isOnline;
  }

  get readOnly(): boolean {
    return this.isReadOnly;
  }

  refresh(): Promise<void> {
    this.inflight ??= this.doRefresh().finally(() => {
      this.inflight = null;
      this.pendingWrites = null;
    });
    return this.inflight;
  }

  private async doRefresh(): Promise<void> {
    this.pendingWrites = new Map();
    let items: LibraryItem<CustomMapData>[];
    let trashed: Set<string>;
    let readOnly = false;
    try {
      const res = await this.fetchFn(`${clientLibraryApiBase()}/maps`, { signal: AbortSignal.timeout(15000) });
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return;
      const body = await res.json();
      if (!body || !Array.isArray(body.items)) return;
      items = body.items;
      trashed = new Set(Array.isArray(body.trashedIds) ? body.trashedIds : []);
      readOnly = body.readOnly === true;
    } catch {
      return;
    }
    this.isOnline = true;
    this.isReadOnly = readOnly;
    this.cache = new Map(items.map((it) => [it.id, it]));
    for (const [id, item] of this.pendingWrites) {
      if (!item) this.cache.delete(id);
      else if (!((this.cache.get(id)?.savedAt ?? 0) > item.savedAt)) this.cache.set(id, item);
    }
    if (!readOnly) {
      await this.uploadBrowserMaps(trashed);
    }
  }

  /** Copies browser maps the server lacks (and never trashed), or has older, up; browser copies are kept. */
  private async uploadBrowserMaps(trashed: Set<string>): Promise<void> {
    for (const meta of this.local.listMaps()) {
      const sid = toLibraryId(meta.id);
      const live = sid ? this.cache.get(sid) : undefined;
      // The fetched trashedIds predate a delete made during this refresh.
      if (!sid || this.pendingWrites?.get(sid) === null) continue;
      if (live ? live.data.updatedAt >= meta.updatedAt : trashed.has(sid)) continue;
      const loaded = this.local.loadMap(meta.id);
      // An over-limit map still opens locally, but the server would refuse it on every refresh.
      if (!loaded.ok || mapSizeError(JSON.stringify(loaded.map))) continue;
      const res = await this.put(sid, loaded.map);
      if (res.ok && !this.pendingWrites?.has(sid)) this.cache.set(sid, res.item);
    }
  }

  private async put(
    id: string,
    data: CustomMapData,
  ): Promise<{ ok: true; item: LibraryItem<CustomMapData> } | Fail> {
    const r = await libraryRequest(this.fetchFn, `${clientLibraryApiBase()}/maps/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ savedBy: this.savedBy(), data }),
    });
    if ('error' in r) return { ok: false, error: r.error };
    if (!r.res.ok) return { ok: false, error: await libraryHttpError(r.res) };
    try {
      const body = await r.res.json();
      if (body?.item) return { ok: true, item: body.item };
    } catch {
      // fall through
    }
    return { ok: false, error: `Server library error (${r.res.status}).` };
  }

  listMaps(): CustomMapMeta[] {
    if (!this.isOnline) return this.local.listMaps();
    const serverMaps: CustomMapMeta[] = [...this.cache.values()].map(({ id, savedBy, data }) => ({
      ...extractMeta(data),
      id,
      savedBy,
    }));
    if (!this.isReadOnly) return serverMaps;
    const localMaps = this.local.listMaps();
    const localIds = new Set(localMaps.map((m) => m.id));
    return [...localMaps, ...serverMaps.filter((m) => !localIds.has(m.id))].sort(
      (a, b) => b.updatedAt - a.updatedAt,
    );
  }

  loadMap(id: string): ReturnType<CustomMapStore['loadMap']> {
    if (!this.isOnline) return this.local.loadMap(id);
    if (this.isReadOnly) {
      const localRes = this.local.loadMap(id);
      if (localRes.ok) return localRes;
    }
    const item = this.cache.get(id);
    if (!item) return { ok: false, error: `Saved map "${id}" was not found.` };
    return parseCustomMapJson(JSON.stringify(item.data));
  }

  async saveMap(map: CustomMapData): Promise<{ ok: true; meta: CustomMapMeta } | Fail> {
    if (!this.isOnline || this.isReadOnly) return this.local.saveMap(map);
    const tooLarge = mapSizeError(JSON.stringify(map));
    if (tooLarge) return { ok: false, error: tooLarge };
    const id = toLibraryId(map.id) || generateMapId();
    const res = await this.put(id, map);
    if (!res.ok) return res;
    this.cache.set(id, res.item);
    this.pendingWrites?.set(id, res.item);
    const meta = this.listMaps().find((m) => m.id === id);
    return meta ? { ok: true, meta } : { ok: false, error: 'Server library error.' };
  }

  async deleteMap(id: string): Promise<{ ok: true } | Fail> {
    if (!this.isOnline) {
      this.local.deleteMap(id);
      return { ok: true };
    }
    if (this.isReadOnly) {
      const hasLocal = this.local.listMaps().some((m) => m.id === id);
      if (hasLocal) {
        this.local.deleteMap(id);
        return { ok: true };
      }
      if (this.cache.has(id)) {
        return { ok: false, error: 'Server library is read-only.' };
      }
      return { ok: true };
    }
    const r = await libraryRequest(this.fetchFn, `${clientLibraryApiBase()}/maps/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if ('error' in r) return { ok: false, error: r.error };
    if (r.res.status !== 204 && r.res.status !== 404) {
      return { ok: false, error: await libraryHttpError(r.res) };
    }
    this.cache.delete(id);
    this.pendingWrites?.set(id, null);
    return { ok: true };
  }

  async importMapJson(raw: string): Promise<ReturnType<CustomMapStore['importMapJson']>> {
    const parsed = parseCustomMapJson(raw);
    if (!parsed.ok) return parsed;
    const same = this.findSame(parsed.map);
    if (same) return same;
    if (!this.isOnline || this.isReadOnly) return this.local.importMapJson(raw);
    let id = parsed.map.id;
    if (toLibraryId(id) !== id || !id || this.cache.has(id)) id = generateMapId();
    const map: CustomMapData = { ...parsed.map, id, updatedAt: Date.now() };
    const saved = await this.saveMap(map);
    if (!saved.ok) return saved;
    return { ok: true, map, grid: parsed.grid, meta: saved.meta };
  }

  /** A listed map that differs only in id and save time, so importing a file again adds no copy. */
  private findSame(map: CustomMapData) {
    const content = (m: CustomMapData) => JSON.stringify({ ...m, id: '', updatedAt: 0 });
    for (const meta of this.listMaps()) {
      if (meta.name !== map.name) continue;
      const saved = this.loadMap(meta.id);
      if (saved.ok && content(saved.map) === content(map)) return { ...saved, meta };
    }
    return null;
  }

  exportMapJson(map: CustomMapData): string {
    return this.local.exportMapJson(map);
  }
}
