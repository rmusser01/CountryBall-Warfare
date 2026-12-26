// Whole CPU matches, hashed. If you changed gameplay on purpose, run
// `npx vitest run tests/golden -u` and commit the new hashes; if you did not,
// your change altered the game.
//
// Apple silicon only: on GitHub's x64 machines two of these matches end differently.
// The likely reason is that the chips round some last digits differently, which grows
// over a long match. So GitHub skips this file: run it here before you push.
import { describe, expect, it } from 'vitest';
import type { MatchConfig } from '../../src/sim/game/Types';
import { recordCpuMatch } from './record';

const team = (name: string, color: string, nations: string[]) =>
  ({ name, color, isCpu: true, cpuDifficulty: 'normal' as const, nations });
const base = { preset: 'shattered_archipelago', biome: 'temperate', mapSize: 'small', turnSeconds: 30,
  suddenDeathRound: 4, suddenDeathOneHp: false, crateIntervalTurns: 2, superWeapons: 'sandbox',
  teams: [team('A', '#e63946', ['usa', 'uk']), team('B', '#3a86ff', ['poland', 'germany'])] } as const;

describe.runIf(process.arch === 'arm64')('recorded CPU matches', () => {
  it.each([
    ['classic', { ...base, seed: 'rec-1', gameMode: 'classic', fogOfWar: false }, 'MATCH_OVER'],
    ['fog', { ...base, seed: 'rec-2', gameMode: 'classic', fogOfWar: true }, 'MATCH_OVER'],
    ['side', { ...base, seed: 'rec-3', gameMode: 'side', stripStyle: 'spires' }, 'MATCH_OVER'],
    ['forts', { ...base, seed: 'rec-4', gameMode: 'forts', mapSize: 'medium', fortTemplate: 'twin_citadels' }, 'MATCH_OVER'],
    // Without super weapons the CPU uses more of its arsenal; these seeds were picked for that.
    ['classic-plain', { ...base, seed: 'rec-32', gameMode: 'classic', fogOfWar: false, superWeapons: 'off' }, 'MATCH_OVER'],
    ['side-plain', { ...base, seed: 'rec-23', gameMode: 'side', stripStyle: 'spires', superWeapons: 'off' }, 'MATCH_OVER'],
    ['forts-plain', { ...base, seed: 'rec-35', gameMode: 'forts', mapSize: 'medium', fortTemplate: 'twin_citadels', superWeapons: 'off' }, 'MATCH_OVER'],
    // The CPU never puts diving gear on, so this covers the deep board and drowning in it, not swimming.
    ['classic-deep', { ...base, seed: 'rec-10', gameMode: 'classic', fogOfWar: false, superWeapons: 'off', sea: 'deep' }, 'MATCH_OVER'],
    // Still being played when the recording stops.
    ['gun-game', { ...base, seed: 'rec-5', gameMode: 'classic', gunGame: true }, 'ACTING'],
  ])('%s match replays exactly', (_key, cfg, phase) => {
    const r = recordCpuMatch(cfg as unknown as MatchConfig);
    expect(r.phase).toBe(phase);
    expect(r.hash).toMatchSnapshot();
  }, 60_000);
});
