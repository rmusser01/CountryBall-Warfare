import { clientLibraryApiBase, type LibraryItem } from '../net/LibraryApi';
import { ASSET_ID_RE, parseSavedTeam, type SavedTeam } from '../net/TeamLibraryFormat';
import { libraryHttpError, libraryRequest } from './MapLibrary';

type Fail = { ok: false; error: string };

/** Server-backed team library. Reads are synchronous from a cache filled by refresh(). */
export class TeamLibrary {
  private readonly savedBy: () => string;
  private readonly fetchFn: typeof fetch;
  private isOnline = false;
  private isReadOnly = false;
  private cache = new Map<string, LibraryItem<SavedTeam>>();
  private inflight: Promise<void> | null = null;
  /** Saves (item) and deletes (null) completed while a refresh is in flight; they win over its older list. */
  private pendingWrites: Map<string, LibraryItem<SavedTeam> | null> | null = null;

  constructor(opts: { savedBy: () => string; fetchFn?: typeof fetch }) {
    this.savedBy = opts.savedBy;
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
    let raw: unknown[];
    let readOnly = false;
    try {
      const res = await this.fetchFn(`${clientLibraryApiBase()}/teams`, { signal: AbortSignal.timeout(15000) });
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) {
        this.isOnline = false;
        return;
      }
      const body = await res.json();
      if (!body || !Array.isArray(body.items)) {
        this.isOnline = false;
        return;
      }
      raw = body.items;
      readOnly = body.readOnly === true;
    } catch {
      this.isOnline = false;
      return;
    }
    this.isOnline = true;
    this.isReadOnly = readOnly;
    this.cache = new Map();
    for (const it of raw) {
      const item = cleanItem(it);
      if (item) this.cache.set(item.id, item);
    }
    for (const [id, item] of this.pendingWrites) {
      if (!item) this.cache.delete(id);
      else if (!((this.cache.get(id)?.savedAt ?? 0) > item.savedAt)) this.cache.set(id, item);
    }
  }

  list(): LibraryItem<SavedTeam>[] {
    return [...this.cache.values()].sort((a, b) => b.savedAt - a.savedAt);
  }

  async save(team: SavedTeam, id?: string): Promise<{ ok: true; id: string } | Fail> {
    const tid = id ?? newTeamId();
    const r = await libraryRequest(this.fetchFn, `${clientLibraryApiBase()}/teams/${encodeURIComponent(tid)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ savedBy: this.savedBy(), data: team }),
    });
    if ('error' in r) return { ok: false, error: r.error };
    if (!r.res.ok) return { ok: false, error: await libraryHttpError(r.res) };
    try {
      const item = cleanItem((await r.res.json())?.item);
      if (item) {
        this.cache.set(item.id, item);
        this.pendingWrites?.set(item.id, item);
        return { ok: true, id: item.id };
      }
    } catch {
      // fall through
    }
    return { ok: false, error: `Server library error (${r.res.status}).` };
  }

  async remove(id: string): Promise<{ ok: true } | Fail> {
    const r = await libraryRequest(this.fetchFn, `${clientLibraryApiBase()}/teams/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if ('error' in r) return { ok: false, error: r.error };
    if (r.res.status !== 204 && r.res.status !== 404) return { ok: false, error: await libraryHttpError(r.res) };
    this.cache.delete(id);
    this.pendingWrites?.set(id, null);
    return { ok: true };
  }

  async uploadAsset(bytes: Blob, type: 'image/png' | 'audio/wav'): Promise<{ ok: true; id: string } | Fail> {
    const r = await libraryRequest(this.fetchFn, `${clientLibraryApiBase()}/assets`, {
      method: 'POST',
      headers: { 'Content-Type': type },
      body: bytes,
    });
    if ('error' in r) return { ok: false, error: r.error };
    if (!r.res.ok) return { ok: false, error: await libraryHttpError(r.res) };
    try {
      const body = await r.res.json();
      if (typeof body?.id === 'string' && ASSET_ID_RE.test(body.id)) return { ok: true, id: body.id };
    } catch {
      // fall through
    }
    return { ok: false, error: 'Server library error.' };
  }
}

/** Re-validates a server item; returns it with the cleaned team as data, or null. */
function cleanItem(it: unknown): LibraryItem<SavedTeam> | null {
  if (typeof it !== 'object' || it === null) return null;
  const o = it as Record<string, unknown>;
  if (typeof o.id !== 'string') return null;
  const parsed = parseSavedTeam(o.data);
  if (!parsed.ok) return null;
  return {
    id: o.id,
    savedBy: typeof o.savedBy === 'string' ? o.savedBy : '',
    savedAt: typeof o.savedAt === 'number' ? o.savedAt : 0,
    data: parsed.team,
  };
}

export function newTeamId(): string {
  return `team_${Date.now().toString(36)}_${randomSuffix()}`;
}

function randomSuffix(): string {
  let s = '';
  for (let i = 0; i < 4; i++) s += Math.floor(Math.random() * 36).toString(36);
  return s;
}
