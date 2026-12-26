import type { TeamConfig } from './Types';

export const MAX_TOTAL_BALLS = 24;
export const MAX_BALLS_PER_TEAM = 8;
export const MIN_BALLS_PER_TEAM = 1;

export function teamSizeCap(teamCount: number): number {
  return Math.min(MAX_BALLS_PER_TEAM, Math.floor(MAX_TOTAL_BALLS / Math.max(1, teamCount)));
}

/** A copy of the team with nations (and custom names) cut to the per-team cap. */
export function capTeamRoster(team: TeamConfig, teamCount: number): TeamConfig {
  const cap = teamSizeCap(teamCount);
  const capped: TeamConfig = { ...team, nations: team.nations.slice(0, cap) };
  if (team.ballNames) capped.ballNames = team.ballNames.slice(0, cap);
  if (team.ballSkins) capped.ballSkins = team.ballSkins.slice(0, cap);
  return capped;
}

/** Preset rosters for the 3rd and 4th team, shared by local setup and the online lobby. */
export const EXTRA_TEAM_NATIONS: readonly (readonly string[])[] = [
  ['spain', 'netherlands', 'switzerland', 'greece', 'turkey'],
  ['mexico', 'egypt', 'india', 'australia', 'south_korea'],
];
