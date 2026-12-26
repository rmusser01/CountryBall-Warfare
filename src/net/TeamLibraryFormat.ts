import { cleanSkins, type SkinId } from '../sim/game/Skins';
/** Shared (server + client) saved-team format and media ids. Pure: no DOM types. */
import { CUSTOM_NATION_RE, MAX_BALL_NAME_LEN, ROSTER } from '../sim/game/Roster';
import { MAX_BALLS_PER_TEAM } from '../sim/game/TeamRules';
import {
  GRAVE_STYLES,
  LOSER_SOUNDS,
  VICTORY_SOUNDS,
  type CustomCountry,
  type GraveStyle,
  type LoserSoundId,
  type TeamMedia,
  type VictorySoundId,
} from '../sim/game/Types';
import { cleanCustomNations } from './CountryLibraryFormat';
import { MAX_TEAM_NAME_LEN, sanitizeDisplayName } from './DisplayName';
import { ASSET_ID_RE, clientLibraryApiBase } from './LibraryApi';

export { ASSET_ID_RE };
export const MAX_ASSET_BYTES = 320 * 1024;
export const MAX_TEAM_BODY_BYTES = 48 * 1024;

export function assetUrl(id: string): string {
  return `${clientLibraryApiBase()}/assets/${id}`;
}

export interface SavedTeam {
  name: string;
  nations: string[];
  ballNames: string[];
  ballSkins?: SkinId[];
  graveStyle: GraveStyle;
  victorySound: VictorySoundId;
  loserSound: LoserSoundId;
  media: TeamMedia;
  /** Definitions for the custom nations in `nations`; absent for built-in-only teams. */
  customNations?: Record<string, CustomCountry>;
}

const MEDIA_EXT: Record<keyof TeamMedia, string> = {
  flag: '.png',
  grave: '.png',
  victory: '.wav',
  loser: '.wav',
};

/** Keeps only fields that are valid asset ids of the right type; everything else is dropped. */
export function cleanMedia(raw: unknown): TeamMedia {
  const out: TeamMedia = {};
  if (typeof raw !== 'object' || raw === null) return out;
  const r = raw as Record<string, unknown>;
  for (const k of Object.keys(MEDIA_EXT) as (keyof TeamMedia)[]) {
    const v = r[k];
    if (typeof v === 'string' && ASSET_ID_RE.test(v) && v.endsWith(MEDIA_EXT[k])) out[k] = v;
  }
  return out;
}

const NATION_IDS = new Set<string>(ROSTER.map((n) => n.id));

export function parseSavedTeam(
  raw: unknown,
): { ok: true; team: SavedTeam } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'Team must be an object' };
  const o = raw as Record<string, unknown>;
  const nations = o.nations;
  if (
    !Array.isArray(nations) ||
    nations.length < 1 ||
    nations.length > MAX_BALLS_PER_TEAM ||
    !nations.every((n) => typeof n === 'string' && (NATION_IDS.has(n) || CUSTOM_NATION_RE.test(n)))
  ) {
    return { ok: false, error: 'Invalid nations list' };
  }
  const customNations = cleanCustomNations(o.customNations, nations as string[]);
  if (!(nations as string[]).every((n) => NATION_IDS.has(n) || n in customNations)) {
    return { ok: false, error: 'Missing custom country definition' };
  }
  const names = Array.isArray(o.ballNames) ? o.ballNames : [];
  if (!names.every((n) => typeof n === 'string')) return { ok: false, error: 'Invalid ball names' };
  const skins = cleanSkins(o.ballSkins, nations.length);
  if (!(GRAVE_STYLES as readonly unknown[]).includes(o.graveStyle)) return { ok: false, error: 'Invalid grave style' };
  if (!(VICTORY_SOUNDS as readonly unknown[]).includes(o.victorySound)) return { ok: false, error: 'Invalid victory sound' };
  if (!(LOSER_SOUNDS as readonly unknown[]).includes(o.loserSound)) return { ok: false, error: 'Invalid loser sound' };
  return {
    ok: true,
    team: {
      name: sanitizeDisplayName(o.name, 'Team', MAX_TEAM_NAME_LEN),
      nations: nations as string[],
      ballNames: (names as string[])
        .slice(0, nations.length)
        .map((n) => sanitizeDisplayName(n, '', MAX_BALL_NAME_LEN)),
      ...(skins.length > 0 && { ballSkins: skins }),
      graveStyle: o.graveStyle as GraveStyle,
      victorySound: o.victorySound as VictorySoundId,
      loserSound: o.loserSound as LoserSoundId,
      media: cleanMedia(o.media),
      ...(Object.keys(customNations).length > 0 ? { customNations } : {}),
    },
  };
}
