import { describe, expect, it } from 'vitest';
import { cleanSkins, isSkinId, NO_PROGRESS, recordMatch, skinUnlocked, SKIN_IDS } from '../../src/sim/game/Skins';
import { loadSkinProgress, newUnlocks, playedTeams, recordFinishedMatch, SKINS_KEY } from '../../src/storage/SkinProgress';
import type { MatchConfig, MatchView } from '../../src/sim/game/Types';

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const unlockedFor = (p: typeof NO_PROGRESS, nation = 'poland') => SKIN_IDS.filter((s) => skinUnlocked(s, p, nation));

/** Only what recordFinishedMatch reads. Team 0 is Poland + USA, team 1 is UK. */
const view = (winner: number | null, damage = [120, 40], shotsFired = 9) =>
  ({
    winnerTeamIndex: winner,
    isDraw: winner === null,
    turnCount: 7,
    stats: { totalDamageByTeam: damage, shotsFired },
    units: [
      { teamIndex: 0, nationId: 'poland' },
      { teamIndex: 0, nationId: 'usa' },
      { teamIndex: 1, nationId: 'uk' },
    ],
  }) as unknown as MatchView;

describe('skin unlock rules', () => {
  it('starts with only the classic flag', () => {
    expect(unlockedFor(NO_PROGRESS)).toEqual(['classic']);
  });

  it('opens each skin at its own mark', () => {
    const p = (over: Partial<typeof NO_PROGRESS>) => ({ ...NO_PROGRESS, ...over });
    expect(unlockedFor(p({ played: 1 }))).toEqual(['classic', 'camo']);
    expect(unlockedFor(p({ damage: 499 }))).toEqual(['classic']);
    expect(unlockedFor(p({ damage: 500 }))).toEqual(['classic', 'warpaint']);
    expect(unlockedFor(p({ won: 1 }))).toEqual(['classic', 'frost']);
    expect(unlockedFor(p({ played: 10 }))).toEqual(['classic', 'camo', 'tiger']);
    expect(unlockedFor(p({ won: 5 }))).toEqual(['classic', 'frost', 'midnight']);
  });

  it('unlocks Golden only for a country you have won with', () => {
    const p = { ...NO_PROGRESS, wonWith: ['poland'] };
    expect(skinUnlocked('golden', p, 'poland')).toBe(true);
    expect(skinUnlocked('golden', p, 'usa')).toBe(false);
  });

  it('counts a win with its countries, and a loss without them', () => {
    const win = recordMatch(NO_PROGRESS, { won: true, damage: 30, nations: ['poland', 'poland'] });
    expect(win).toEqual({ played: 1, won: 1, damage: 30, wonWith: ['poland'] });
    const loss = recordMatch(win, { won: false, damage: 12.6, nations: ['uk'] });
    expect(loss).toEqual({ played: 2, won: 1, damage: 43, wonWith: ['poland'] });
  });

  it('names what a match newly unlocked', () => {
    const after = recordMatch(NO_PROGRESS, { won: true, damage: 0, nations: ['poland'] });
    expect(newUnlocks(NO_PROGRESS, after, ['poland'])).toEqual(['Camo', 'Frost', 'Golden Poland']);
    expect(newUnlocks(after, after, ['poland'])).toEqual([]);
  });

  it('cleans a picked list: unknown skins become classic, trailing classics drop', () => {
    expect(isSkinId('tiger')).toBe(true);
    expect(isSkinId('plaid')).toBe(false);
    expect(cleanSkins(['plaid', 'tiger', 'classic', ''])).toEqual(['classic', 'tiger']);
    expect(cleanSkins(['camo', 'camo', 'camo'], 2)).toEqual(['camo', 'camo']);
    expect(cleanSkins(undefined)).toEqual([]);
    expect(cleanSkins('camo')).toEqual([]);
  });
});

describe('which teams count as yours', () => {
  const config = (practice?: boolean) =>
    ({ practice, teams: [{ isCpu: false }, { isCpu: true }, { isCpu: false }] }) as unknown as MatchConfig;

  it('on this computer: the human teams', () => {
    expect(playedTeams(config(), null)).toEqual([0, 2]);
  });

  it('online: your own slot, and nothing while watching', () => {
    expect(playedTeams(config(), 1)).toEqual([1]);
    expect(playedTeams(config(), -1)).toEqual([]);
  });

  it('never in the practice range', () => {
    expect(playedTeams(config(true), null)).toEqual([]);
  });
});

describe('saved skin progress', () => {
  it('starts empty and ignores junk', () => {
    const storage = memory();
    expect(loadSkinProgress(storage)).toEqual(NO_PROGRESS);
    storage.setItem(SKINS_KEY, 'not json');
    expect(loadSkinProgress(storage)).toEqual(NO_PROGRESS);
    storage.setItem(SKINS_KEY, '{"played":"many","won":-3,"damage":1e999,"wonWith":[1,"uk"]}');
    expect(loadSkinProgress(storage)).toEqual({ ...NO_PROGRESS, wonWith: ['uk'] });
  });

  it('records a finished match for your teams', () => {
    const storage = memory();
    expect(recordFinishedMatch(view(0), [0], { storage })).toEqual(['Camo', 'Frost', 'Golden Poland', 'Golden USA']);
    expect(loadSkinProgress(storage)).toEqual({ played: 1, won: 1, damage: 120, wonWith: ['poland', 'usa'] });
    recordFinishedMatch(view(0), [1], { storage });
    expect(loadSkinProgress(storage)).toEqual({ played: 2, won: 1, damage: 160, wonWith: ['poland', 'usa'] });
  });

  it('gives a shared screen the win of whichever of its teams won', () => {
    const storage = memory();
    recordFinishedMatch(view(1), [0, 1], { storage });
    expect(loadSkinProgress(storage)).toEqual({ played: 1, won: 1, damage: 160, wonWith: ['uk'] });
  });

  it('counts a draw as played only', () => {
    const storage = memory();
    recordFinishedMatch(view(null), [0], { storage });
    expect(loadSkinProgress(storage)).toMatchObject({ played: 1, won: 0, wonWith: [] });
  });

  it('records nothing when you played no team', () => {
    const storage = memory();
    expect(recordFinishedMatch(view(0), [], { storage })).toEqual([]);
    expect(loadSkinProgress(storage)).toEqual(NO_PROGRESS);
  });

  it('counts an online match once, so rejoining its end screen adds nothing', () => {
    const storage = memory();
    recordFinishedMatch(view(0), [0], { storage, room: 'ABC' });
    expect(recordFinishedMatch(view(0), [0], { storage, room: 'ABC' })).toEqual([]);
    expect(loadSkinProgress(storage).played).toBe(1);
  });

  it('tells a rematch with the same damage, and the other seat, apart', () => {
    const storage = memory();
    recordFinishedMatch(view(0), [0], { storage, room: 'ABC' });
    recordFinishedMatch(view(0, [120, 40], 10), [0], { storage, room: 'ABC' });
    expect(loadSkinProgress(storage).played).toBe(2);
    recordFinishedMatch(view(0, [120, 40], 10), [1], { storage, room: 'ABC' }); // a second tab in the same browser
    expect(loadSkinProgress(storage).played).toBe(3);
  });
});
