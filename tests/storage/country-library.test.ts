import { afterEach, describe, expect, it } from 'vitest';
import { CountryLibrary } from '../../src/storage/CountryLibrary';
import { clearCustomNations, getNationDef } from '../../src/sim/game/Roster';
import type { CustomCountry } from '../../src/sim/game/Types';

const flag = 'a'.repeat(64) + '.png';
const atl: CustomCountry = { name: 'Atlantis', flag, accessory: 'fez', quips: { fire: ['Glub!'] } };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => clearCustomNations());

describe('CountryLibrary', () => {
  it('refresh lists valid countries newest first and registers them', async () => {
    const fetchFn = (async () =>
      json({
        items: [
          { id: 'country_old', savedBy: 'x', savedAt: 1, data: atl },
          { id: 'hidden', savedBy: 'x', savedAt: 8, data: atl },
          { id: 'bad', savedBy: 'x', savedAt: 9, data: { name: '' } },
          { id: 'country_new', savedBy: 'x', savedAt: 5, data: { ...atl, name: 'Newland' } },
        ],
        trashedIds: [],
      })) as unknown as typeof fetch;
    const lib = new CountryLibrary({ savedBy: () => 'x', fetchFn });
    await lib.refresh();
    expect(lib.online).toBe(true);
    expect(lib.list().map((c) => c.id)).toEqual(['country_new', 'country_old']);
    expect(lib.list()[0].nationId).toBe('c_country_new');
    expect(getNationDef('c_country_old').name).toBe('Atlantis');
    expect(lib.customNationsFor(['c_country_old', 'poland', 'c_zzz'])).toEqual({ c_country_old: atl });
  });

  it('save PUTs the cleaned country under a fresh id each time and registers it', async () => {
    const urls: string[] = [];
    const bodies: any[] = [];
    const fetchFn = (async (url: string, init: RequestInit = {}) => {
      urls.push(url);
      const b = JSON.parse(init.body as string);
      bodies.push(b);
      return json({ item: { id: url.split('/').pop(), savedBy: b.savedBy, savedAt: 5, data: b.data } });
    }) as unknown as typeof fetch;
    const lib = new CountryLibrary({ savedBy: () => 'Bob', fetchFn });
    const a = await lib.save({ ...atl, name: '  Atlantis ' });
    const b = await lib.save(atl);
    expect(a.ok && b.ok).toBe(true);
    expect(urls[0]).toMatch(/\/api\/library\/countries\/country_/);
    expect(urls[0]).not.toBe(urls[1]);
    expect(bodies[0]).toEqual({ savedBy: 'Bob', data: atl });
    expect(getNationDef(`c_${(a as { id: string }).id}`).name).toBe('Atlantis');
    expect(lib.list()).toHaveLength(2);
  });

  it('save rejects a country without a flag and retries once on 409', async () => {
    let puts = 0;
    const fetchFn = (async (url: string, init: RequestInit = {}) => {
      puts++;
      if (puts === 1) return json({ error: 'Country id already used.' }, 409);
      const b = JSON.parse(init.body as string);
      return json({ item: { id: url.split('/').pop(), savedBy: 'x', savedAt: 1, data: b.data } });
    }) as unknown as typeof fetch;
    const lib = new CountryLibrary({ savedBy: () => 'x', fetchFn });
    expect((await lib.save({ ...atl, flag: undefined })).ok).toBe(false);
    expect(puts).toBe(0);
    expect((await lib.save(atl)).ok).toBe(true);
    expect(puts).toBe(2);
  });

  it('remove DELETEs and drops from the list but keeps the registry', async () => {
    const calls: string[] = [];
    const fetchFn = (async (url: string, init: RequestInit = {}) => {
      calls.push(`${init.method ?? 'GET'} ${url}`);
      if (init.method === 'DELETE') return new Response(null, { status: 204 });
      return json({ items: [{ id: 'country_k', savedBy: 'x', savedAt: 1, data: atl }], trashedIds: [] });
    }) as unknown as typeof fetch;
    const lib = new CountryLibrary({ savedBy: () => 'x', fetchFn });
    await lib.refresh();
    expect((await lib.remove('country_k')).ok).toBe(true);
    expect(calls).toContain('DELETE /api/library/countries/country_k');
    expect(lib.list()).toEqual([]);
    expect(getNationDef('c_country_k').name).toBe('Atlantis');
  });

  it('offline: failed refresh leaves list empty and online false', async () => {
    const lib = new CountryLibrary({ savedBy: () => 'x', fetchFn: async () => { throw new Error('down'); } });
    await lib.refresh();
    expect(lib.online).toBe(false);
    expect(lib.list()).toEqual([]);
  });
});
