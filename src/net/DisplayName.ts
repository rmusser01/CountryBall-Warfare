/** Display-name limits and cleaning. Imports nothing, so the protocol and library formats can all use it. */

export const MAX_PLAYER_NAME_LEN = 20;
export const MAX_TEAM_NAME_LEN = 20;

/**
 * Trim, strip control characters, and bound display names to 1..maxLen characters.
 */
export function sanitizeDisplayName(
  raw: unknown,
  fallback: string,
  maxLen = MAX_PLAYER_NAME_LEN,
): string {
  if (typeof raw !== 'string') return fallback;
  const limit = Math.max(1, Math.floor(maxLen));
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (cleaned.length === 0) return fallback;
  const sliced = cleaned.slice(0, limit).trim();
  return sliced.length > 0 ? sliced : fallback;
}
