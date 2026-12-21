import { clientLibraryApiBase, COUNTRY_ID_RE, type LibraryItem } from '../net/LibraryApi';
import { parseCustomCountry } from '../net/CountryLibraryFormat';
import { customNationId, registerCustomNations, registeredCustomNations } from '../sim/game/Roster';
import type { CustomCountry } from '../sim/game/Types';
import { libraryHttpError, libraryRequest } from './MapLibrary';

type Fail = { ok: false; error: string };
export interface CountryEntry {
  id: string;
  nationId: string;
  country: CustomCountry;
}

let seq = 0;
/** Time + counter + Math.random (no crypto: LAN http is not a secure context). */
function generateCountryId(): string {
  seq = (seq + 1) & 0xffff;
  return `country_${Date.now().toString(36)}_${seq.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Server-backed country library. Reads are synchronous from a cache filled by refresh(). */
export class CountryLibrary {
  private readonly savedBy: () => string;
  private readonly fetchFn: typeof fetch;
  private isOnline = false;
  private isReadOnly = false;
  private cache = new Map<string, LibraryItem<CustomCountry>>();
  private inflight: Promise<void> | null = null;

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
    });
    return this.inflight;
  }

  private async doRefresh(): Promise<void> {
    let raw: unknown[];
    let readOnly = false;
    try {
      const res = await this.fetchFn(`${clientLibraryApiBase()}/countries`, { signal: AbortSignal.timeout(15000) });
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return;
      const body = await res.json();
      if (!body || !Array.isArray(body.items)) return;
      raw = body.items;
      readOnly = body.readOnly === true;
    } catch {
      return;
    }
    this.isOnline = true;
    this.isReadOnly = readOnly;
    this.cache = new Map();
    for (const it of raw) {
      const item = cleanItem(it);
      if (item) this.cache.set(item.id, item);
    }
    this.register();
  }

  private register(): void {
    registerCustomNations(Object.fromEntries([...this.cache.values()].map((i) => [customNationId(i.id), i.data])));
  }

  list(): CountryEntry[] {
    return [...this.cache.values()]
      .sort((a, b) => b.savedAt - a.savedAt)
      .map((i) => ({ id: i.id, nationId: customNationId(i.id), country: i.data }));
  }

  async save(country: CustomCountry): Promise<{ ok: true; id: string } | Fail> {
    const parsed = parseCustomCountry(country, { requireFlag: true });
    if (!parsed.ok) return { ok: false, error: parsed.error };
    let last: Fail = { ok: false, error: 'Server library error.' };
    for (let attempt = 0; attempt < 2; attempt++) {
      const id = generateCountryId();
      const r = await libraryRequest(this.fetchFn, `${clientLibraryApiBase()}/countries/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ savedBy: this.savedBy(), data: parsed.country }),
      });
      if ('error' in r) return { ok: false, error: r.error };
      if (r.res.status === 409) {
        last = { ok: false, error: await libraryHttpError(r.res) };
        continue;
      }
      if (!r.res.ok) return { ok: false, error: await libraryHttpError(r.res) };
      try {
        const item = cleanItem((await r.res.json())?.item);
        if (item) {
          this.cache.set(item.id, item);
          this.register();
          return { ok: true, id: item.id };
        }
      } catch {
        // fall through
      }
      return { ok: false, error: `Server library error (${r.res.status}).` };
    }
    return last;
  }

  /** Does not unregister: saved teams may still use the id. */
  async remove(id: string): Promise<{ ok: boolean }> {
    const r = await libraryRequest(this.fetchFn, `${clientLibraryApiBase()}/countries/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if ('error' in r || (r.res.status !== 204 && r.res.status !== 404)) return { ok: false };
    this.cache.delete(id);
    return { ok: true };
  }

  /** Definitions for the given nation ids, read from the client registry. */
  customNationsFor(nationIds: readonly string[]): Record<string, CustomCountry> {
    return registeredCustomNations(nationIds);
  }
}

function cleanItem(it: unknown): LibraryItem<CustomCountry> | null {
  if (typeof it !== 'object' || it === null) return null;
  const o = it as Record<string, unknown>;
  if (typeof o.id !== 'string' || !COUNTRY_ID_RE.test(o.id)) return null;
  const parsed = parseCustomCountry(o.data, { requireFlag: true });
  if (!parsed.ok) return null;
  return {
    id: o.id,
    savedBy: typeof o.savedBy === 'string' ? o.savedBy : '',
    savedAt: typeof o.savedAt === 'number' ? o.savedAt : 0,
    data: parsed.country,
  };
}
