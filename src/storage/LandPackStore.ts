import { GRASS_OVERLAY_TILE, TILE_BYTES, type LandPack } from '../render/LandTiles';
import { decodeBase64, encodeBase64 } from '../sim/editor/CustomMapFormat';
import { resolveDefaultStorage, type StorageLike } from './CustomMapStore';

export const LAND_PACK_KEY = 'cbw:land-pack:v1';

/** The player's own land pictures and what to call them; `name` is '' with none. */
export interface SavedLandPack {
  name: string;
  pack: LandPack;
}

/** Kept on this device only: never sent to a server or another player. */
export function loadLandPack(storage: StorageLike | null = resolveDefaultStorage()): SavedLandPack {
  const none: SavedLandPack = { name: '', pack: {} };
  try {
    const saved = JSON.parse(storage?.getItem(LAND_PACK_KEY) ?? 'null') as { name?: unknown; tiles?: unknown } | null;
    if (!saved || typeof saved.tiles !== 'object' || saved.tiles === null) return none;
    const pack: LandPack = {};
    for (const [key, value] of Object.entries(saved.tiles)) {
      const tile = Number(key);
      const bytes = typeof value === 'string' ? decodeBase64(value) : null;
      if (Number.isInteger(tile) && tile >= 0 && tile <= GRASS_OVERLAY_TILE && bytes?.length === TILE_BYTES) pack[tile] = bytes;
    }
    if (Object.keys(pack).length === 0) return none;
    return { name: typeof saved.name === 'string' ? saved.name.slice(0, 60) : '', pack };
  } catch {
    return none;
  }
}

/** False when it could not be written, so it will be gone after a reload. */
export function saveLandPack(saved: SavedLandPack, storage: StorageLike | null = resolveDefaultStorage()): boolean {
  if (!storage) return false;
  try {
    const tiles = Object.entries(saved.pack).map(([tile, bytes]) => [tile, encodeBase64(bytes!)]);
    if (tiles.length === 0) storage.removeItem(LAND_PACK_KEY);
    else storage.setItem(LAND_PACK_KEY, JSON.stringify({ name: saved.name, tiles: Object.fromEntries(tiles) }));
    return true;
  } catch {
    try {
      storage.removeItem(LAND_PACK_KEY); // or the pack before this one would be back after a reload
    } catch {
      // Storage is blocked altogether.
    }
    return false;
  }
}
