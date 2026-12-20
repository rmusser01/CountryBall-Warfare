import { resolveDefaultStorage, type StorageLike } from './CustomMapStore';

export const SHOW_OTHERS_MEDIA_KEY = 'cbw:show-others-media:v1';

export function loadShowOthersMedia(storage: StorageLike | null = resolveDefaultStorage()): boolean {
  try {
    return storage?.getItem(SHOW_OTHERS_MEDIA_KEY) !== '0';
  } catch {
    return true;
  }
}

export function saveShowOthersMedia(v: boolean, storage: StorageLike | null = resolveDefaultStorage()): void {
  try {
    storage?.setItem(SHOW_OTHERS_MEDIA_KEY, v ? '1' : '0');
  } catch {
    // Best-effort.
  }
}
