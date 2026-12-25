import { resolveDefaultStorage, type StorageLike } from './CustomMapStore';

export const SHOT_GHOST_KEY = 'cbw:shot-ghost:v1';

export function loadShotGhost(storage: StorageLike | null = resolveDefaultStorage()): boolean {
  try {
    return storage?.getItem(SHOT_GHOST_KEY) !== '0';
  } catch {
    return true;
  }
}

export function saveShotGhost(on: boolean, storage: StorageLike | null = resolveDefaultStorage()): void {
  try {
    storage?.setItem(SHOT_GHOST_KEY, on ? '1' : '0');
  } catch {
    // Best-effort.
  }
}
