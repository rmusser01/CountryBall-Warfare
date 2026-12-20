import { resolveDefaultStorage, type StorageLike } from './CustomMapStore';

export const PLAYER_NAME_KEY = 'cbw:player-name:v1';

export function loadPlayerName(storage: StorageLike | null = resolveDefaultStorage()): string | null {
  try {
    return storage?.getItem(PLAYER_NAME_KEY)?.trim() || null;
  } catch {
    return null;
  }
}

export function savePlayerName(name: string, storage: StorageLike | null = resolveDefaultStorage()): void {
  try {
    storage?.setItem(PLAYER_NAME_KEY, name.trim());
  } catch {
    // Best-effort; a full or blocked storage must not break typing.
  }
}
