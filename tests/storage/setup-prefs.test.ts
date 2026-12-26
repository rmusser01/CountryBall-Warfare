import { describe, expect, it } from 'vitest';
import { loadAudio, loadSetup, saveAudio, saveSetup, AUDIO_KEY, SETUP_KEY } from '../../src/storage/SetupPrefs';
import { TEAM_COLORS } from '../../src/sim/game/Types';

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const team = (color: string, nations: string[]) => ({
  name: 'Reds',
  color,
  isCpu: true,
  cpuDifficulty: 'hard' as const,
  nations,
  ballNames: ['Zed'],
  graveStyle: 'cross' as const,
  victorySound: 'cheer' as const,
  loserSound: 'boo' as const,
});

describe('saved preferences', () => {
  it('round-trips volume and mute, and ignores junk', () => {
    const storage = memory();
    expect(loadAudio(storage)).toBeNull();
    saveAudio({ volume: 0.3, muted: true }, storage);
    expect(loadAudio(storage)).toEqual({ volume: 0.3, muted: true });
    storage.setItem(AUDIO_KEY, '{"volume":"loud"}');
    expect(loadAudio(storage)).toBeNull();
    storage.setItem(AUDIO_KEY, 'not json');
    expect(loadAudio(storage)).toBeNull();
  });

  it('drops only the rules it no longer understands', () => {
    const storage = memory();
    storage.setItem(SETUP_KEY, JSON.stringify({ config: { gameMode: 'forts', turnSeconds: 9999, gone: 1, seed: 's' } }));
    expect(loadSetup(storage)).toMatchObject({ config: { gameMode: 'forts', seed: 's' }, teams: [], customMapId: null });
    expect(Object.keys(loadSetup(storage)!.config)).toEqual(['gameMode', 'seed']);
  });

  it.each([['ropeAnchors', true], ['sea', 'deep']])('keeps a saved %s, but only one it knows', (key, value) => {
    const storage = memory();
    storage.setItem(SETUP_KEY, JSON.stringify({ config: { [key]: value } }));
    expect(loadSetup(storage)!.config).toEqual({ [key]: value });
    storage.setItem(SETUP_KEY, JSON.stringify({ config: { [key]: 'yes' } }));
    expect(loadSetup(storage)!.config).toEqual({});
  });

  it('keeps teams only when every one of them is still usable', () => {
    const storage = memory();
    const teams = [team(TEAM_COLORS[0], ['poland']), team(TEAM_COLORS[1], ['usa'])];
    saveSetup({ config: {}, customMapId: 'm1', teams, customNations: {} }, storage);
    expect(loadSetup(storage)!.teams).toMatchObject(teams);
    saveSetup({ config: {}, customMapId: null, teams: [teams[0], team(TEAM_COLORS[1], ['atlantis'])], customNations: {} }, storage);
    expect(loadSetup(storage)!.teams).toEqual([]);
    storage.setItem(SETUP_KEY, '{"teams":[null,5],"config":null}');
    expect(loadSetup(storage)).toMatchObject({ config: {}, teams: [] });
  });
});

describe('saved skins', () => {
  it('come back with the team', () => {
    const storage = memory();
    const teams = [
      { ...team(TEAM_COLORS[0], ['poland', 'usa']), ballSkins: ['classic' as const, 'camo' as const] },
      team(TEAM_COLORS[1], ['uk']),
    ];
    saveSetup({ config: {}, customMapId: null, teams, customNations: {} }, storage);
    expect(loadSetup(storage)!.teams.map((t) => t.ballSkins)).toEqual([['classic', 'camo'], undefined]);
  });
});
