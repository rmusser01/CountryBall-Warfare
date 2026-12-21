/** Shared (server + client) custom-country format. Pure: no DOM types. */
import { CUSTOM_NATION_RE, GENERIC_QUIPS, MAX_BALL_NAME_LEN } from '../sim/game/Roster';
import type { AccessoryId, CustomCountry, QuipCategory } from '../sim/game/Types';
import { sanitizeDisplayName } from './Protocol';
import { ASSET_ID_RE } from './TeamLibraryFormat';

export const MAX_COUNTRY_BODY_BYTES = 4096;
export const MAX_QUIPS_PER_CATEGORY = 3;
export const MAX_QUIP_LEN = 60;

export type CountryErrorCode = 'COUNTRY_NOT_FOUND' | 'TEAM_FULL' | 'CUSTOM_NATION_NOT_ALLOWED';

export const ACCESSORY_IDS: readonly AccessoryId[] = [
  'none', 'plunger', 'sunglasses', 'tophat_monocle', 'beret', 'pickelhaube', 'ushanka',
  'headband', 'chefhat', 'coonskin', 'viking', 'montera', 'sombrero', 'tulip_clogs',
  'army_knife', 'laurel', 'fez', 'nemes', 'cricket_bat', 'cork_hat', 'headset',
];

export function parseCustomCountry(
  raw: unknown,
  opts: { requireFlag?: boolean } = {},
): { ok: true; country: CustomCountry } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'Country must be an object' };
  const o = raw as Record<string, unknown>;
  const name = sanitizeDisplayName(o.name, '', MAX_BALL_NAME_LEN);
  if (!name) return { ok: false, error: 'Invalid country name' };
  if (typeof o.accessory !== 'string' || !(ACCESSORY_IDS as readonly string[]).includes(o.accessory)) {
    return { ok: false, error: 'Invalid accessory' };
  }
  const country: CustomCountry = { name, accessory: o.accessory as AccessoryId, quips: {} };
  if (o.flag === undefined || o.flag === null) {
    if (opts.requireFlag) return { ok: false, error: 'Flag required' };
  } else if (typeof o.flag === 'string' && ASSET_ID_RE.test(o.flag) && o.flag.endsWith('.png')) {
    country.flag = o.flag;
  } else {
    return { ok: false, error: 'Invalid flag' };
  }
  const q = typeof o.quips === 'object' && o.quips !== null ? (o.quips as Record<string, unknown>) : {};
  for (const cat of Object.keys(GENERIC_QUIPS) as QuipCategory[]) {
    const lines = q[cat];
    if (!Array.isArray(lines)) continue;
    const clean = lines
      .filter((l): l is string => typeof l === 'string')
      .map((l) => sanitizeDisplayName(l, '', MAX_QUIP_LEN))
      .filter((l) => l.length > 0)
      .slice(0, MAX_QUIPS_PER_CATEGORY);
    if (clean.length > 0) country.quips[cat] = clean;
  }
  return { ok: true, country };
}

/** Lenient: drops invalid keys/entries, and ids not in `usedIds` when given. */
export function cleanCustomNations(
  raw: unknown,
  usedIds?: readonly string[],
): Record<string, CustomCountry> {
  const out: Record<string, CustomCountry> = {};
  if (typeof raw !== 'object' || raw === null) return out;
  for (const [id, entry] of Object.entries(raw)) {
    if (!CUSTOM_NATION_RE.test(id) || (usedIds && !usedIds.includes(id))) continue;
    const r = parseCustomCountry(entry);
    if (r.ok) out[id] = r.country;
  }
  return out;
}
