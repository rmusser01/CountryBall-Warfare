import type { GraveStyle, LoserSoundId, VictorySoundId } from '../sim/game/Types';

export const GRAVE_LABELS: Record<GraveStyle, string> = {
  headstone: 'Headstone',
  cross: 'Wooden cross',
  flag: 'Planted flag',
  statue: 'Stone statue',
  obelisk: 'Obelisk',
  helmet: 'Helmet & mound',
};

export const VICTORY_LABELS: Record<VictorySoundId, string> = {
  fanfare: 'Brass fanfare',
  cheer: 'Crowd cheer',
  airhorn: 'Air horn',
};

export const LOSER_LABELS: Record<LoserSoundId, string> = {
  trombone: 'Sad trombone',
  boo: 'Crowd boo',
  raspberry: 'Raspberry',
};

/** Above this many balls on a Small map the setup screen and lobby show a crowding warning. */
export const CROWDED_SMALL_MAP_BALLS = 16;
