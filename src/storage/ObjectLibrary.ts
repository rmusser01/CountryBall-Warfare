/** Saved editor objects, kept in this browser under one key. */
import { parseObject, serializeObject, type EditorObject, type ObjectShape } from '../sim/editor/EditorObject';
import { resolveDefaultStorage, type StorageLike } from './CustomMapStore';

const KEY = 'cbw:editor-objects:v1';
const MAX_NAME_LENGTH = 40;

type Result = { ok: true } | { ok: false; error: string };

export class ObjectLibrary {
  constructor(private readonly storage: StorageLike | null = resolveDefaultStorage()) {}

  /** Oldest first; entries this version cannot read are skipped. */
  list(): EditorObject[] {
    return this.entries().map(parseObject).filter((o): o is EditorObject => o !== null);
  }

  add(shape: ObjectShape): { ok: true; object: EditorObject } | { ok: false; error: string } {
    const names = new Set(this.list().map((o) => o.name));
    let n = 1;
    while (names.has(`Object ${n}`)) n++;
    const id = `obj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const object: EditorObject = { ...shape, id, name: `Object ${n}` };
    const res = this.write([...this.entries(), serializeObject(object)], 'Browser storage is full. The object was not saved.');
    return res.ok ? { ok: true, object } : res;
  }

  /** A blank name keeps the old one. */
  rename(id: string, name: string): Result {
    const trimmed = name.trim().slice(0, MAX_NAME_LENGTH);
    if (!trimmed) return { ok: true };
    return this.write(
      this.entries().map((e) => (hasId(e, id) ? { ...(e as object), name: trimmed } : e)),
      'Browser storage is full. The new name was not saved.',
    );
  }

  remove(id: string): Result {
    return this.write(this.entries().filter((e) => !hasId(e, id)), 'The object could not be deleted.');
  }

  /** The stored array as it is, so writes carry entries this version cannot read. */
  private entries(): unknown[] {
    try {
      const data: unknown = JSON.parse(this.storage?.getItem(KEY) ?? '[]');
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  private write(entries: unknown[], error: string): Result {
    try {
      if (!this.storage) return { ok: false, error: 'This browser has no storage for objects.' };
      this.storage.setItem(KEY, JSON.stringify(entries));
      return { ok: true };
    } catch {
      return { ok: false, error };
    }
  }
}

function hasId(entry: unknown, id: string): boolean {
  return typeof entry === 'object' && entry !== null && (entry as { id?: unknown }).id === id;
}
