import type { MatchView } from '../sim/game/Types';

export const CPU_FAST_FORWARD = 4;

/** How many times normal speed a local match runs: faster only while Space is held on a CPU turn. */
export function fastForwardFactor(
  view: Pick<MatchView, 'teams' | 'activeTeamIndex'>,
  spaceHeld: boolean,
): number {
  return spaceHeld && view.teams[view.activeTeamIndex]?.isCpu ? CPU_FAST_FORWARD : 1;
}
