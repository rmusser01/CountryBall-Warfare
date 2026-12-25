import { mapSizeError, parseCustomMapJson, type CustomMapData } from '../sim/editor/CustomMapFormat';
import { countStructuralFortTeams } from '../sim/editor/FortSlotGraph';
import { MAP_SIZE_PRESETS, type BiomeId, type MapSizeId } from '../sim/game/Types';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';

const INDEX_KEY = 'cbw:custom-maps:v1';
const MAP_KEY_PREFIX = 'cbw:map:';

const VALID_BIOMES: ReadonlySet<string> = new Set<BiomeId>([
  'temperate',
  'alpine',
  'desert',
  'volcanic',
]);

let idCounter = 0;

/** Side view maps are for Side View only, 3D maps for every other mode. */
export const mapFitsMode = (map: { view?: 'side' }, mode: string | undefined): boolean =>
  (map.view === 'side') === (mode === 'side');

export interface CustomMapMeta {
  id: string;
  name: string;
  mapSize: MapSizeId;
  /** Set for side view maps. */
  view?: 'side';
  biome: BiomeId;
  waterLevel: number;
  spawnCount: number;
  updatedAt: number;
  /** Valid Forts team count (`0` = Classic-only, `2..4` = Forts-ready). */
  fortTeamCount?: number;
  /** Who saved it; set only for maps that came from the server library. */
  savedBy?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function resolveDefaultStorage(): StorageLike | null {
  try {
    const storage = (globalThis as { localStorage?: StorageLike }).localStorage;
    return storage ?? null;
  } catch {
    return null;
  }
}

function mapPayloadKey(id: string): string {
  return `${MAP_KEY_PREFIX}${id}`;
}

function formatError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

export function resolveFortTeamCount(
  map: Pick<CustomMapData, 'fortTeamCount' | 'fortSlots'>,
): number {
  if (
    typeof map.fortTeamCount === 'number' &&
    Number.isInteger(map.fortTeamCount) &&
    map.fortTeamCount >= 0 &&
    map.fortTeamCount <= 4
  ) {
    return map.fortTeamCount;
  }
  return countStructuralFortTeams(map.fortSlots);
}

export function extractMeta(map: CustomMapData): CustomMapMeta {
  return {
    id: map.id,
    name: map.name,
    mapSize: map.mapSize,
    ...(map.view ? { view: map.view } : {}),
    biome: map.biome,
    waterLevel: map.waterLevel,
    spawnCount: map.spawns.length,
    updatedAt: map.updatedAt,
    fortTeamCount: resolveFortTeamCount(map),
  };
}

function isValidMeta(raw: unknown): raw is CustomMapMeta {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    obj.id.length > 0 &&
    typeof obj.name === 'string' &&
    typeof obj.mapSize === 'string' &&
    Object.prototype.hasOwnProperty.call(MAP_SIZE_PRESETS, obj.mapSize) &&
    (obj.view === undefined || obj.view === 'side') &&
    typeof obj.biome === 'string' &&
    VALID_BIOMES.has(obj.biome) &&
    typeof obj.waterLevel === 'number' &&
    Number.isFinite(obj.waterLevel) &&
    typeof obj.spawnCount === 'number' &&
    Number.isInteger(obj.spawnCount) &&
    obj.spawnCount >= 0 &&
    typeof obj.updatedAt === 'number' &&
    Number.isFinite(obj.updatedAt) &&
    (obj.fortTeamCount === undefined ||
      (typeof obj.fortTeamCount === 'number' &&
        Number.isInteger(obj.fortTeamCount) &&
        obj.fortTeamCount >= 0 &&
        obj.fortTeamCount <= 4))
  );
}

/**
 * Generates a unique, storage-safe custom map identifier.
 */
export function generateMapId(): string {
  idCounter = (idCounter + 1) & 0xffff;
  const timestamp = Date.now().toString(36);
  const seq = idCounter.toString(36);
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    const rand = cryptoApi.randomUUID().replace(/-/g, '').slice(0, 8);
    return `map_${timestamp}_${seq}_${rand}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `map_${timestamp}_${seq}_${rand}`;
}

/**
 * Converts a display map name into a clean, filename-safe ASCII slug.
 */
export function slugifyMapName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug.length > 0 ? slug : 'custom-map';
}

/**
 * Atomic localStorage persistence and `.cbmap` import/export manager for custom maps.
 * Always writes `cbw:map:<id>` before updating `cbw:custom-maps:v1` so failed writes
 * never leave orphan index entries.
 */
export class CustomMapStore {
  private readonly storage: StorageLike | null;

  constructor(storage?: StorageLike | null) {
    this.storage = storage === undefined ? resolveDefaultStorage() : storage;
  }

  private readIndex(): CustomMapMeta[] {
    if (!this.storage) return [];
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(INDEX_KEY);
    } catch {
      return [];
    }
    if (!raw) return [];

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
    if (!Array.isArray(parsed)) return [];

    const byId = new Map<string, CustomMapMeta>();
    for (const entry of parsed) {
      if (!isValidMeta(entry)) continue;
      const prev = byId.get(entry.id);
      if (!prev || entry.updatedAt >= prev.updatedAt) {
        byId.set(entry.id, entry);
      }
    }

    return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  private hasStoredPayload(id: string): boolean {
    if (!this.storage) return false;
    try {
      return this.storage.getItem(mapPayloadKey(id)) !== null;
    } catch {
      return false;
    }
  }

  listMaps(): CustomMapMeta[] {
    return this.readIndex();
  }

  saveMap(
    map: CustomMapData,
  ): { ok: true; meta: CustomMapMeta } | { ok: false; error: string } {
    if (!this.storage) {
      return { ok: false, error: 'Local storage is unavailable.' };
    }
    if (!map.id || map.id.trim().length === 0) {
      return { ok: false, error: 'Map ID is required.' };
    }

    const payloadKey = mapPayloadKey(map.id);
    const existingIndex = this.readIndex();
    const wasInIndex = existingIndex.some((m) => m.id === map.id);
    let prevPayload: string | null = null;
    if (wasInIndex) {
      try {
        prevPayload = this.storage.getItem(payloadKey);
      } catch {
        prevPayload = null;
      }
    }

    const meta = extractMeta(map);
    const payloadJson = JSON.stringify(map);
    const tooLarge = mapSizeError(payloadJson);
    if (tooLarge) {
      return { ok: false, error: tooLarge };
    }

    // Atomic step 1: write payload before touching the index.
    try {
      this.storage.setItem(payloadKey, payloadJson);
    } catch (err) {
      return { ok: false, error: formatError(err, 'Failed to save map payload.') };
    }

    // Atomic step 2: update index; roll back payload if index write fails.
    const nextIndex = existingIndex.filter((m) => m.id !== map.id);
    nextIndex.push(meta);
    nextIndex.sort((a, b) => b.updatedAt - a.updatedAt);

    try {
      this.storage.setItem(INDEX_KEY, JSON.stringify(nextIndex));
    } catch (err) {
      if (!wasInIndex) {
        try {
          this.storage.removeItem(payloadKey);
        } catch {
          // Best-effort rollback
        }
      } else if (prevPayload !== null) {
        try {
          this.storage.setItem(payloadKey, prevPayload);
        } catch {
          // Best-effort rollback
        }
      }
      return { ok: false, error: formatError(err, 'Failed to update map index.') };
    }

    return { ok: true, meta };
  }

  loadMap(
    id: string,
  ): { ok: true; map: CustomMapData; grid: VoxelGrid } | { ok: false; error: string } {
    if (!this.storage) {
      return { ok: false, error: 'Local storage is unavailable.' };
    }

    let raw: string | null = null;
    try {
      raw = this.storage.getItem(mapPayloadKey(id));
    } catch (err) {
      return { ok: false, error: formatError(err, 'Failed to read saved map.') };
    }

    if (raw === null) {
      return { ok: false, error: `Saved map "${id}" was not found.` };
    }

    // No size limit on our own copy: a map saved over it must still open, so it can be trimmed.
    return parseCustomMapJson(raw, Infinity);
  }

  deleteMap(id: string): void {
    if (!this.storage) return;

    const nextIndex = this.readIndex().filter((m) => m.id !== id);
    try {
      this.storage.setItem(INDEX_KEY, JSON.stringify(nextIndex));
    } catch {
      // Continue attempting payload removal even if index write fails.
    }

    try {
      this.storage.removeItem(mapPayloadKey(id));
    } catch {
      // Ignore storage removal errors.
    }
  }

  importMapJson(
    rawJson: string,
  ):
    | { ok: true; map: CustomMapData; grid: VoxelGrid; meta: CustomMapMeta }
    | { ok: false; error: string } {
    const parsed = parseCustomMapJson(rawJson);
    if (!parsed.ok) {
      return parsed;
    }

    if (!this.storage) {
      return { ok: false, error: 'Local storage is unavailable.' };
    }

    const existingIds = new Set(this.readIndex().map((m) => m.id));
    let finalId = parsed.map.id;
    if (!finalId || existingIds.has(finalId) || this.hasStoredPayload(finalId)) {
      do {
        finalId = generateMapId();
      } while (existingIds.has(finalId) || this.hasStoredPayload(finalId));
    }

    const mapToSave: CustomMapData = {
      ...parsed.map,
      id: finalId,
      updatedAt: Date.now(),
    };

    const saved = this.saveMap(mapToSave);
    if (!saved.ok) {
      return saved;
    }

    return {
      ok: true,
      map: mapToSave,
      grid: parsed.grid,
      meta: saved.meta,
    };
  }

  exportMapJson(map: CustomMapData): string {
    // Compact, like the saved copy: indentation could push a map that saved over the import limit.
    return JSON.stringify(map);
  }
}
