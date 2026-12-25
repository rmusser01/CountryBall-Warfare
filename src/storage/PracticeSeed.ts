import { resolveDefaultStorage, type StorageLike } from './CustomMapStore';

/** The practice ground you keep coming back to, so its shots can be learned. */
export const DEFAULT_PRACTICE_SEED = 'target practice'; // flat, mostly open sky in Side View
const KEY = 'cbw:practice-seed:v1';

export function loadPracticeSeed(storage: StorageLike | null = resolveDefaultStorage()): string {
  try {
    return storage?.getItem(KEY) || DEFAULT_PRACTICE_SEED;
  } catch {
    return DEFAULT_PRACTICE_SEED; // blocked storage
  }
}

export function savePracticeSeed(seed: string, storage: StorageLike | null = resolveDefaultStorage()): void {
  try {
    storage?.setItem(KEY, seed);
  } catch {
    // Best-effort.
  }
}
