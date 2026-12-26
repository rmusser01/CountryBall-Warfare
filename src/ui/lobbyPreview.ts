import type { GameMode, MapSizeId, StripStyleChoice } from '../sim/game/Types';
import { getBoardPreset } from '../sim/game/Types';

interface PreviewKeyCfg {
  gameMode: GameMode;
  stripStyle: StripStyleChoice;
  ropeAnchors: boolean;
  deepSea: boolean;
  fortTemplate: string;
  preset: string;
  biome: string;
  mapSize: string;
  seed: string;
}

/** Cache key for the lobby's procedural preview; style only counts in Side View. */
export function lobbyPreviewKey(cfg: PreviewKeyCfg, teamCount: number, countryKey: string): string {
  const style = (cfg.gameMode === 'side' ? `${cfg.stripStyle}|` : '') + (cfg.ropeAnchors ? 'ropes|' : '') + (cfg.deepSea ? 'deep|' : '');
  return `proc:${cfg.gameMode}|${style}${cfg.fortTemplate}|${teamCount}|${cfg.preset}|${cfg.biome}|${cfg.mapSize}|${cfg.seed}|${countryKey}`;
}

/** Board size of a match: the config's size, else the preset of this mode whose width matches. */
export function inferBoardSize(
  gameMode: GameMode | undefined,
  sizeX: number,
  configMapSize?: MapSizeId,
): MapSizeId {
  return (
    configMapSize ??
    (['small', 'medium', 'large'] as const).find((id) => getBoardPreset(gameMode, id).sizeX === sizeX) ??
    'medium'
  );
}
