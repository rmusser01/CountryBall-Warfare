import { parseClientMessage, type RoomConfigPatch } from '../net/Protocol';
import { parseSavedTeam } from '../net/TeamLibraryFormat';
import { TEAM_COLORS, type CustomCountry, type TeamConfig } from '../sim/game/Types';
import { resolveDefaultStorage, type StorageLike } from './CustomMapStore';

export const AUDIO_KEY = 'cbw:audio:v1';
export const SETUP_KEY = 'cbw:setup:v1';

export interface AudioPrefs {
  volume: number;
  muted: boolean;
}

/** Custom Match as the player left it. */
export interface SavedSetup {
  config: RoomConfigPatch;
  customMapId: string | null;
  teams: TeamConfig[];
  /** Definitions of the custom countries the teams use. */
  customNations: Record<string, CustomCountry>;
}

function read(key: string, storage: StorageLike | null): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(storage?.getItem(key) ?? 'null');
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown, storage: StorageLike | null): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // Best-effort; a full or blocked storage must not break the screen.
  }
}

export function loadAudio(storage: StorageLike | null = resolveDefaultStorage()): AudioPrefs | null {
  const o = read(AUDIO_KEY, storage);
  return o && typeof o.volume === 'number' && typeof o.muted === 'boolean'
    ? { volume: o.volume, muted: o.muted }
    : null;
}

export function saveAudio(prefs: AudioPrefs, storage: StorageLike | null = resolveDefaultStorage()): void {
  write(AUDIO_KEY, prefs, storage);
}

function parseTeam(raw: unknown): { team: TeamConfig; customNations: Record<string, CustomCountry> } | null {
  const parsed = parseSavedTeam(raw);
  if (!parsed.ok) return null;
  const o = raw as Record<string, unknown>;
  const color = TEAM_COLORS.find((c) => c === o.color);
  if (!color) return null;
  const { customNations = {}, ...team } = parsed.team;
  return {
    team: {
      ...team,
      color,
      isCpu: o.isCpu === true,
      cpuDifficulty: o.cpuDifficulty === 'easy' || o.cpuDifficulty === 'hard' ? o.cpuDifficulty : 'normal',
    },
    customNations,
  };
}

/**
 * Null when nothing usable is saved. Each rule is checked on its own with the lobby's validator, so one
 * from an older version is dropped without losing the rest; teams are all kept or none.
 */
export function loadSetup(storage: StorageLike | null = resolveDefaultStorage()): SavedSetup | null {
  const o = read(SETUP_KEY, storage);
  if (!o) return null;
  const config: Record<string, unknown> = {};
  for (const [key, value] of Object.entries((o.config ?? {}) as Record<string, unknown>)) {
    const res = parseClientMessage(JSON.stringify({ type: 'update_room_config', [key]: value }));
    if (res.ok && key in res.msg) config[key] = (res.msg as unknown as Record<string, unknown>)[key];
  }
  const rawTeams = Array.isArray(o.teams) ? o.teams : [];
  const nations = (o.customNations ?? {}) as Record<string, unknown>;
  const teams = rawTeams.map((t) => parseTeam({ ...(t as object), customNations: nations }));
  const ok = teams.length >= 2 && teams.length <= TEAM_COLORS.length && teams.every((t) => t !== null);
  return {
    config,
    customMapId: typeof o.customMapId === 'string' ? o.customMapId : null,
    teams: ok ? teams.map((t) => t!.team) : [],
    customNations: ok ? Object.assign({}, ...teams.map((t) => t!.customNations)) : {},
  };
}

export function saveSetup(setup: SavedSetup, storage: StorageLike | null = resolveDefaultStorage()): void {
  write(SETUP_KEY, setup, storage);
}
