import { UNLIMITED } from './Rules';
import type { MatchConfig } from './Types';
import { WEAPON_ORDER } from './Weapons';

/**
 * A place to learn shots: one ball of yours, a few targets that never fight back, every weapon
 * without limit, no clock and no wind until you set some.
 */
export function practiceConfig(seed: string, mode: 'classic' | 'side'): MatchConfig {
  return {
    seed,
    practice: true,
    gameMode: mode,
    preset: 'shattered_archipelago',
    biome: 'temperate',
    mapSize: 'small',
    ...(mode === 'side' ? { stripStyle: 'random' as const, ropeAnchors: true } : {}),
    turnSeconds: 45, // never counts down
    retreatSeconds: 0,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    fogOfWar: false,
    ammo: Object.fromEntries(WEAPON_ORDER.map((id) => [id, UNLIMITED])),
    teams: [
      { name: 'You', color: '#e63946', isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
      {
        name: 'Targets',
        color: '#3a86ff',
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['germany', 'france', 'japan', 'uk'],
      },
    ],
  };
}
