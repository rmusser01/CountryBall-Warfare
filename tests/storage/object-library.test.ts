import { describe, it, expect } from 'vitest';
import type { StorageLike } from '../../src/storage/CustomMapStore';
import { ObjectLibrary } from '../../src/storage/ObjectLibrary';
import type { ObjectShape } from '../../src/sim/editor/EditorObject';

const KEY = 'cbw:editor-objects:v1';

class MemoryStorage implements StorageLike {
  readonly items = new Map<string, string>();
  full = false;
  getItem(key: string) { return this.items.get(key) ?? null; }
  setItem(key: string, value: string) {
    if (this.full) throw new Error('QuotaExceededError');
    this.items.set(key, value);
  }
  removeItem(key: string) { this.items.delete(key); }
}

const shape = (material = 9): ObjectShape => ({ w: 2, h: 1, d: 1, voxels: Uint8Array.from([material, 0]) });

const add = (lib: ObjectLibrary, s = shape()) => {
  const res = lib.add(s);
  if (!res.ok) throw new Error(res.error);
  return res.object;
};

describe('ObjectLibrary', () => {
  it('keeps objects across instances: add, rename, remove', () => {
    const storage = new MemoryStorage();
    const first = new ObjectLibrary(storage);
    const a = add(first);
    const b = add(first, shape(11));
    expect(a.id).not.toBe(b.id);
    expect(first.rename(a.id, '  House  ').ok).toBe(true);
    const second = new ObjectLibrary(storage);
    expect(second.list().map((o) => o.name)).toEqual(['House', 'Object 2']);
    expect(second.list()[1]).toEqual(b);
    expect(second.remove(a.id).ok).toBe(true);
    expect(new ObjectLibrary(storage).list().map((o) => o.id)).toEqual([b.id]);
  });

  it('names new objects with the lowest free number', () => {
    const lib = new ObjectLibrary(new MemoryStorage());
    const one = add(lib);
    expect(one.name).toBe('Object 1');
    expect(add(lib).name).toBe('Object 2');
    lib.remove(one.id);
    expect(add(lib).name).toBe('Object 1');
  });

  it('a blank name keeps the old one and a long one is cut at 40', () => {
    const lib = new ObjectLibrary(new MemoryStorage());
    const o = add(lib);
    lib.rename(o.id, '   ');
    expect(lib.list()[0].name).toBe('Object 1');
    lib.rename(o.id, 'x'.repeat(60));
    expect(lib.list()[0].name).toBe('x'.repeat(40));
  });

  it('full storage is reported and keeps what was there', () => {
    const storage = new MemoryStorage();
    const lib = new ObjectLibrary(storage);
    add(lib);
    storage.full = true;
    expect(lib.add(shape())).toEqual({ ok: false, error: 'Browser storage is full. The object was not saved.' });
    expect(lib.list()).toHaveLength(1);
  });

  it('an entry it cannot read is skipped but not erased', () => {
    const storage = new MemoryStorage();
    storage.setItem(KEY, JSON.stringify([{ v: 9, id: 'future', name: 'Object 1' }]));
    const lib = new ObjectLibrary(storage);
    expect(lib.list()).toEqual([]);
    add(lib);
    expect(lib.list()).toHaveLength(1);
    expect(JSON.parse(storage.getItem(KEY)!)[0]).toMatchObject({ v: 9, id: 'future' });
  });

  it('survives junk at its key and missing storage', () => {
    const storage = new MemoryStorage();
    storage.setItem(KEY, 'not json');
    expect(new ObjectLibrary(storage).list()).toEqual([]);
    storage.setItem(KEY, '{"a":1}');
    expect(new ObjectLibrary(storage).list()).toEqual([]);
    const none = new ObjectLibrary(null);
    expect(none.list()).toEqual([]);
    expect(none.add(shape()).ok).toBe(false);
  });
});
