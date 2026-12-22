import { describe, expect, it } from 'vitest';
import { LIBRARY_UNREACHABLE_ERROR } from '../../src/storage/MapLibrary';
import { TeamLibrary } from '../../src/storage/TeamLibrary';
import { MAX_PICTURE_SOURCE_BYTES, preparePicture } from '../../src/ui/PicturePrep';
import type { SavedTeam } from '../../src/net/TeamLibraryFormat';

const H = 'a'.repeat(64);
const team: SavedTeam = {
  name: 'Reds',
  nations: ['poland', 'usa'],
  ballNames: ['a'],
  graveStyle: 'cross',
  victorySound: 'cheer',
  loserSound: 'boo',
  media: {},
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('TeamLibrary', () => {
  it('offline when unreachable: lists nothing and online is false', async () => {
    const lib = new TeamLibrary({ savedBy: () => 'x', fetchFn: async () => { throw new Error('down'); } });
    await lib.refresh();
    expect(lib.online).toBe(false);
    expect(lib.list()).toEqual([]);
    expect((await lib.save(team)).ok).toBe(false);
  });

  it('a failed refresh after a good one goes offline', async () => {
    const good = async () => json({ items: [], trashedIds: [] });
    const bad = [
      async () => json({ error: 'boom' }, 500),
      async () => json({ nope: 1 }),
      async (): Promise<Response> => { throw new Error('down'); },
    ];
    let next: () => Promise<Response> = good;
    const lib = new TeamLibrary({ savedBy: () => 'x', fetchFn: () => next() });
    for (const fail of bad) {
      next = good;
      await lib.refresh();
      expect(lib.online).toBe(true);
      next = fail;
      await lib.refresh();
      expect(lib.online).toBe(false);
    }
  });

  it('save sends savedBy and data, and lists it', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = (async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      if (init.method === 'PUT') {
        const b = JSON.parse(init.body as string);
        return json({ item: { id: url.split('/').pop(), savedBy: b.savedBy, savedAt: 5, data: b.data } });
      }
      return json({ items: [], trashedIds: [] });
    }) as unknown as typeof fetch;
    const lib = new TeamLibrary({ savedBy: () => 'Bob', fetchFn });
    await lib.refresh();
    const r = await lib.save(team);
    expect(r.ok).toBe(true);
    const put = calls.find((c) => c.init.method === 'PUT')!;
    expect(put.url).toMatch(/^\/api\/library\/teams\/team_[0-9a-z]+_[a-z0-9]{4}$/);
    expect(JSON.parse(put.init.body as string)).toEqual({ savedBy: 'Bob', data: team });
    expect(lib.list().map((i) => i.data.name)).toEqual(['Reds']);
  });

  it('list drops invalid items and sorts newest first', async () => {
    const fetchFn = (async () =>
      json({
        items: [
          { id: 'a', savedBy: '', savedAt: 1, data: team },
          { id: 'b', savedBy: '', savedAt: 9, data: team },
          { id: 'c', savedBy: '', savedAt: 5, data: { nope: 1 } },
        ],
        trashedIds: [],
      })) as unknown as typeof fetch;
    const lib = new TeamLibrary({ savedBy: () => 'x', fetchFn });
    await lib.refresh();
    expect(lib.list().map((i) => i.id)).toEqual(['b', 'a']);
  });

  it('remove deletes', async () => {
    const fetchFn = (async (_u: string, init: RequestInit = {}) =>
      init.method === 'DELETE'
        ? new Response(null, { status: 204 })
        : json({ items: [{ id: 'a', savedBy: '', savedAt: 1, data: team }], trashedIds: [] })) as unknown as typeof fetch;
    const lib = new TeamLibrary({ savedBy: () => 'x', fetchFn });
    await lib.refresh();
    expect(lib.list()).toHaveLength(1);
    expect(await lib.remove('a')).toEqual({ ok: true });
    expect(lib.list()).toHaveLength(0);
  });

  it('uploadAsset posts the bytes with the type and returns the id', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return json({ id: `${H}.png` });
    }) as unknown as typeof fetch;
    const lib = new TeamLibrary({ savedBy: () => 'x', fetchFn });
    const blob = new Blob(['hi']);
    expect(await lib.uploadAsset(blob, 'image/png')).toEqual({ ok: true, id: `${H}.png` });
    expect(seen!.url).toBe('/api/library/assets');
    expect(seen!.init.method).toBe('POST');
    expect(seen!.init.body).toBe(blob);
    expect((seen!.init.headers as Record<string, string>)['Content-Type']).toBe('image/png');
  });

  it('uploadAsset rejects a bad id reply', async () => {
    const lib = new TeamLibrary({ savedBy: () => 'x', fetchFn: (async () => json({ id: '../x' })) as unknown as typeof fetch });
    expect(await lib.uploadAsset(new Blob(['x']), 'audio/wav')).toEqual({ ok: false, error: 'Server library error.' });
  });

  it('server errors come back as messages', async () => {
    const lib = new TeamLibrary({ savedBy: () => 'x', fetchFn: (async () => json({ error: 'Not a picture or sound.' }, 415)) as unknown as typeof fetch });
    expect(await lib.uploadAsset(new Blob(['x']), 'image/png')).toEqual({ ok: false, error: 'Not a picture or sound.' });
  });

  it('upload network failure maps to unreachable', async () => {
    const lib = new TeamLibrary({ savedBy: () => 'x', fetchFn: async () => { throw new Error('x'); } });
    expect(await lib.uploadAsset(new Blob(['x']), 'image/png')).toEqual({ ok: false, error: LIBRARY_UNREACHABLE_ERROR });
  });
});

describe('size guards', () => {
  it('preparePicture refuses huge files before decoding', async () => {
    const fake = { size: MAX_PICTURE_SOURCE_BYTES + 1 } as Blob;
    await expect(preparePicture(fake)).rejects.toThrow('That file is too big.');
  });
});

describe('refresh races', () => {
  describe('writes during a refresh', () => {
    const gated = (listItems: unknown[]) => {
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      const fetchFn = (async (url: string, init: RequestInit = {}) => {
        if (init.method === 'PUT') {
          const b = JSON.parse(init.body as string);
          return json({ item: { id: url.split('/').pop(), savedBy: b.savedBy, savedAt: 5, data: b.data } });
        }
        if (init.method === 'DELETE') return new Response(null, { status: 204 });
        await held;
        return json({ items: listItems, trashedIds: [] });
      }) as unknown as typeof fetch;
      return { release, lib: new TeamLibrary({ savedBy: () => 'x', fetchFn }) };
    };

    it('a delete during refresh stays deleted', async () => {
      const { lib, release } = gated([{ id: 'a', savedBy: '', savedAt: 1, data: team }]);
      const refreshing = lib.refresh();
      expect((await lib.remove('a')).ok).toBe(true);
      release();
      await refreshing;
      expect(lib.list().map((i) => i.id)).toEqual([]);
    });

    it('a save during refresh survives it', async () => {
      const { lib, release } = gated([]);
      const refreshing = lib.refresh();
      const r = await lib.save(team, 'a');
      expect(r.ok).toBe(true);
      release();
      await refreshing;
      expect(lib.list().map((i) => i.id)).toEqual(['a']);
    });

    it('a newer copy in the refresh beats an older pending save', async () => {
      const { lib, release } = gated([{ id: 'a', savedBy: '', savedAt: 9, data: { ...team, name: 'Newer' } }]);
      const refreshing = lib.refresh();
      await lib.save(team, 'a');
      release();
      await refreshing;
      expect(lib.list().map((i) => i.data.name)).toEqual(['Newer']);
    });
  });
});
