import { parseCustomMapJson, type CustomMapData } from '../sim/editor/CustomMapFormat';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';
import { resolveDefaultStorage, type StorageLike } from './CustomMapStore';

export const EDITOR_DRAFT_KEY = 'cbw:editor-draft:v1';
/** Map id used in a draft when the map was never saved. */
export const UNSAVED_DRAFT_ID = 'unsaved-draft';

/** Single-slot autosave of the editor's unsaved work. Never throws. */
export class EditorDraftStore {
  private readonly storage: StorageLike | null;

  constructor(storage?: StorageLike | null) {
    this.storage = storage === undefined ? resolveDefaultStorage() : storage;
  }

  save(map: CustomMapData): boolean {
    if (!this.storage) return false;
    try {
      this.storage.setItem(EDITOR_DRAFT_KEY, JSON.stringify(map));
      return true;
    } catch {
      return false;
    }
  }

  load(): { map: CustomMapData; grid: VoxelGrid } | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(EDITOR_DRAFT_KEY);
      if (raw === null) return null;
      // No size limit: unsaved work that Save refuses as too large must still come back.
      const parsed = parseCustomMapJson(raw, Infinity);
      if (parsed.ok) return { map: parsed.map, grid: parsed.grid };
    } catch {
      /* fall through to clear */
    }
    this.clear();
    return null;
  }

  clear(): void {
    try {
      this.storage?.removeItem(EDITOR_DRAFT_KEY);
    } catch {
      /* ignore */
    }
  }
}
