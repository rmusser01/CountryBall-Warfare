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
  fanfare: 'Royal fanfare',
  fanfare2: 'Brass lick',
  fanfare3: 'Win jingle',
  fanfare4: 'Grand finale',
  cheer: 'Happy crowd',
  cheer2: 'Three cheers',
  cheer3: 'Stadium applause',
  cheer4: 'Warm applause',
  airhorn: 'Air horn',
  airhorn2: 'Truck horn',
  airhorn3: 'Party horn',
  airhorn4: 'Ferry horn',
  airhorn5: 'Ship horn',
};

export const LOSER_LABELS: Record<LoserSoundId, string> = {
  trombone: 'Sad trombone',
  trombone2: 'Womp womp',
  trombone3: 'Wah wah',
  trombone4: 'Last gasp',
  trombone5: 'Big fail',
  boo: 'Hecklers',
  boo2: 'Angry crowd',
  boo3: 'Fight night boos',
  boo4: 'Boo and hiss',
  raspberry: 'Raspberry',
};

/** Above this many balls on a Small map the setup screen and lobby show a crowding warning. */
export const CROWDED_SMALL_MAP_BALLS = 16;
