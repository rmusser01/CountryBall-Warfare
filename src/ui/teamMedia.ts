import { getMiniFlagDataUrl } from '../render/FlagCanvas';
import { assetUrl } from '../net/TeamLibraryFormat';
import type { TeamConfig } from '../sim/game/Types';

export function safeMiniFlagUrl(nationId: string): string {
  try {
    return getMiniFlagDataUrl(nationId);
  } catch {
    return '';
  }
}

/** Online "hide others' pictures": drop media from every team except our own. */
export function visibleMedia(
  teams: TeamConfig[],
  ownTeamIndex: number | null,
  showOthers: boolean,
): TeamConfig[] {
  if (showOthers || ownTeamIndex === null) return teams;
  return teams.map((t, i) => {
    if (i === ownTeamIndex || !t.media) return t;
    const { media: _media, ...rest } = t;
    return rest;
  });
}

/**
 * Flag image: the uploaded picture when `assetId` is set, else the nation's mini flag.
 * A failed upload swaps to the mini flag once; with none available the image hides.
 */
export function flagImg(
  assetId: string | undefined,
  nationId: string | null | undefined,
  className: string,
): HTMLImageElement | null {
  const mini = nationId ? safeMiniFlagUrl(nationId) : '';
  if (!assetId && !mini) return null;
  const img = document.createElement('img');
  img.className = className;
  img.alt = '';
  if (!assetId) {
    img.src = mini;
    return img;
  }
  img.src = assetUrl(assetId);
  img.onerror = () => {
    img.onerror = null; // swap once; a failing fallback must not loop
    if (mini) img.src = mini;
    else img.hidden = true;
  };
  return img;
}

export function teamFlagImg(team: TeamConfig, className: string): HTMLImageElement | null {
  return flagImg(team.media?.flag, team.nations[0], className);
}
