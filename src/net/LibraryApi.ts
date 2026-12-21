/** Shared (server + client) contract for the LAN map library. No DOM types: the server imports this. */

export const LIBRARY_API_BASE = '/api/library';
export const LIBRARY_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** Country ids are client-generated `country_...`; this keeps `hidden` / `_draft` out of c_<id> space. */
export const COUNTRY_ID_RE = /^country_[A-Za-z0-9_-]{1,56}$/;

/** Replaces every char outside [A-Za-z0-9_-] with `_` and caps at 64. Returns '' for empty input. */
export function toLibraryId(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
}

export interface LibraryItem<T = unknown> {
  id: string;
  savedBy: string;
  savedAt: number;
  data: T;
}
