/** Shared (server + client) contract for the LAN map library. No DOM types: the server imports this. */

export const LIBRARY_API_BASE = '/api/library';
export const LIBRARY_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** Country ids are client-generated `country_...`; this keeps `hidden` / `_draft` out of c_<id> space. */
export const COUNTRY_ID_RE = /^country_[A-Za-z0-9_-]{1,56}$/;
export const ASSET_ID_RE = /^[0-9a-f]{64}\.(png|wav)$/;

/** Normalizes a URL base path to `/` or `/foo/bar/`. */
export function normalizeBasePath(raw?: string): string {
  const trimmed = (raw ?? '/').trim();
  if (!trimmed || trimmed === '/') return '/';
  const stripped = trimmed.replace(/^\/+|\/+$/g, '');
  return stripped.length > 0 ? `/${stripped}/` : '/';
}

/** Reads the Vite base URL (defaults to `/` in Node/test runtimes). */
export function getAppBasePath(): string {
  const viteBase = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL;
  return normalizeBasePath(viteBase);
}

/** Prefixes an app-root path (e.g. `/ws`, `/api/library`) with the configured base path. */
export function withAppBasePath(appPath: string, basePath: string = getAppBasePath()): string {
  const normalizedBase = normalizeBasePath(basePath);
  const cleanPath = appPath.startsWith('/') ? appPath : `/${appPath}`;
  if (normalizedBase === '/') return cleanPath;
  return `${normalizedBase.slice(0, -1)}${cleanPath}`;
}

export function clientLibraryApiBase(basePath: string = getAppBasePath()): string {
  return withAppBasePath(LIBRARY_API_BASE, basePath);
}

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
