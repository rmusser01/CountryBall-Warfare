import { getNationDef } from '../sim/game/Roster';
import { recordMatch, SKIN_IDS, SKINS, skinUnlocked, type SkinProgress } from '../sim/game/Skins';
import type { MatchConfig, MatchView } from '../sim/game/Types';
import { resolveDefaultStorage, type StorageLike } from './CustomMapStore';

export const SKINS_KEY = 'cbw:skins:v1';

type Saved = SkinProgress & { lastKey?: string };

function read(storage: StorageLike | null): Saved {
  let o: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(storage?.getItem(SKINS_KEY) ?? 'null');
    if (typeof v === 'object' && v !== null) o = v as Record<string, unknown>;
  } catch {
    // unreadable: start over
  }
  const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  return {
    played: count(o.played),
    won: count(o.won),
    damage: count(o.damage),
    wonWith: Array.isArray(o.wonWith) ? o.wonWith.filter((n): n is string => typeof n === 'string') : [],
    ...(typeof o.lastKey === 'string' && { lastKey: o.lastKey }),
  };
}

export function loadSkinProgress(storage: StorageLike | null = resolveDefaultStorage()): SkinProgress {
  const { lastKey: _, ...progress } = read(storage);
  return progress;
}

/** Names of what `after` opens that `before` had not; Golden is named per country. */
export function newUnlocks(before: SkinProgress, after: SkinProgress, nations: string[]): string[] {
  const names = SKIN_IDS.filter((s) => s !== 'golden' && !skinUnlocked(s, before, '') && skinUnlocked(s, after, ''))
    .map((s) => SKINS[s].name);
  for (const n of new Set(nations)) {
    if (!skinUnlocked('golden', before, n) && skinUnlocked('golden', after, n)) {
      names.push(`${SKINS.golden.name} ${getNationDef(n).name}`);
    }
  }
  return names;
}

/**
 * The teams whose result is yours: your slot online (`localTeamIndex`, -1 while watching), every
 * human team on a shared screen (null). The practice range counts for nothing.
 */
export function playedTeams(config: MatchConfig, localTeamIndex: number | null): number[] {
  if (config.practice) return [];
  if (localTeamIndex !== null) return localTeamIndex >= 0 ? [localTeamIndex] : [];
  return config.teams.flatMap((t, i) => (t.isCpu ? [] : [i]));
}

/**
 * Count a finished match for the teams you played and return the names of anything newly unlocked.
 * With an online `room`, meeting the same end again (a reload, a rejoin) counts nothing.
 */
export function recordFinishedMatch(
  view: MatchView,
  myTeams: number[],
  opts: { storage?: StorageLike | null; room?: string | null } = {},
): string[] {
  const storage = opts.storage === undefined ? resolveDefaultStorage() : opts.storage;
  if (myTeams.length === 0) return [];
  const { lastKey, ...before } = read(storage);
  // Seat and shot count keep two tabs, and two rematches with the same damage, apart.
  const key =
    opts.room == null
      ? undefined
      : [opts.room, myTeams, view.winnerTeamIndex, view.turnCount, view.stats.shotsFired, view.stats.totalDamageByTeam].join('|');
  if (key !== undefined && key === lastKey) return [];

  const winner = view.isDraw ? null : view.winnerTeamIndex;
  const won = winner !== null && myTeams.includes(winner);
  // Golden goes to the countries of the team that won, not of every team you played.
  const nations = view.units.filter((u) => (won ? u.teamIndex === winner : false)).map((u) => u.nationId);
  const damage = myTeams.reduce((sum, t) => sum + (view.stats.totalDamageByTeam[t] ?? 0), 0);
  const after = recordMatch(before, { won, damage, nations });

  try {
    storage?.setItem(SKINS_KEY, JSON.stringify({ ...after, lastKey: key }));
  } catch {
    // Best-effort; a full or blocked storage must not break the end screen.
  }
  return newUnlocks(before, after, nations);
}
