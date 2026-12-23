import { afterEach, describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  GENERIC_QUIPS,
  ROSTER,
  ballNames,
  getCustomFlag,
  getNationDef,
  setHiddenCustomFlags,
  pickQuip,
  clearCustomNations,
  registerCustomNations,
  resolveNation,
  registeredCustomNations,
  unregisterCustomNations,
} from '../../src/sim/game/Roster';
import type { CustomCountry, MatchConfig } from '../../src/sim/game/Types';

const atl: CustomCountry = {
  name: 'Atlantis',
  flag: 'a'.repeat(64) + '.png',
  accessory: 'fez',
  quips: { fire: ['Glub!'] },
};

afterEach(() => clearCustomNations());

function config(customNations?: Record<string, CustomCountry>): MatchConfig {
  return {
    seed: 'custom-seed',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    customNations,
    teams: [
      { name: 'Red', color: '#e63946', isCpu: false, cpuDifficulty: 'normal', nations: ['c_atl', 'poland'] },
      { name: 'Blue', color: '#3a86ff', isCpu: false, cpuDifficulty: 'normal', nations: ['uk', 'france'] },
    ],
  };
}

describe('custom nations', () => {
  it('resolves a custom def with generic quips for blank categories', () => {
    const d = resolveNation('c_atl', { c_atl: atl });
    expect(d).toMatchObject({ name: 'Atlantis', shape: 'sphere', accessory: 'fez', capsuleRadius: 1.2, capsuleHeight: 2.4 });
    expect(d.quips.fire).toEqual(['Glub!']);
    expect(d.quips.hurt).toEqual(GENERIC_QUIPS.hurt);
  });

  it('resolves built-ins, placeholders and throws on unknown built-ins', () => {
    expect(resolveNation('poland')).toBe(ROSTER.find((n) => n.id === 'poland'));
    expect(resolveNation('c_missing', {})).toMatchObject({ name: 'Unknown', shape: 'sphere', accessory: 'none' });
    expect(() => resolveNation('constructor')).toThrow('Unknown nation ID');
    expect(resolveNation('c_constructor', {})).toMatchObject({ name: 'Unknown' });
    expect(registeredCustomNations(['constructor', 'c_constructor'])).toEqual({});
    expect(resolveNation('c_missing', {}).quips).toEqual(GENERIC_QUIPS);
    expect(() => resolveNation('atlantis')).toThrow();
    expect(ROSTER).toHaveLength(26);
  });

  it('names balls from the custom map', () => {
    expect(ballNames(['c_atl', 'c_atl'], undefined, { c_atl: atl })).toEqual(['Atlantis', 'Atlantis 2']);
  });

  it('pickQuip falls back to generic lines and consumes one rng call', () => {
    let calls = 0;
    const rng = () => (calls++, 0.5);
    const q = pickQuip('c_atl', 'hurt', rng, { c_atl: atl });
    expect(GENERIC_QUIPS.hurt).toContain(q);
    expect(calls).toBe(1);
  });

  it('getNationDef reads the client registry', () => {
    registerCustomNations({ c_atl: atl });
    expect(getNationDef('c_atl').name).toBe('Atlantis');
  });

  it('engine reads config, not the registry', () => {
    const e = new MatchEngine(config({ c_atl: atl }));
    expect(e.units[0].nationId).toBe('c_atl');
    expect(e.units[0].name).toBe('Atlantis');
    registerCustomNations({ c_atl: atl });
    const e2 = new MatchEngine(config({ c_atl: atl }));
    expect(e2.units[0].name).toBe('Atlantis');
  });
});

describe('client registry', () => {
  it('unregisterCustomNations removes only the named ids', () => {
    registerCustomNations({ c__a: atl, c__b: atl });
    unregisterCustomNations(['c__a']);
    expect(getCustomFlag('c__a')).toBeUndefined();
    expect(getCustomFlag('c__b')).toBe(atl.flag);
  });

  it('merges per id, last write wins', () => {
    registerCustomNations({ c_a: atl });
    registerCustomNations({ c_b: { ...atl, name: 'B' }, c_a: { ...atl, name: 'A2' } });
    expect(getNationDef('c_a').name).toBe('A2');
    expect(getNationDef('c_b').name).toBe('B');
  });

  it('hidden ids lose their flag only', () => {
    registerCustomNations({ c_atl: atl });
    setHiddenCustomFlags(['c_atl']);
    expect(getCustomFlag('c_atl')).toBeUndefined();
    expect(getNationDef('c_atl').name).toBe('Atlantis');
    setHiddenCustomFlags([]);
    expect(getCustomFlag('c_atl')).toBe(atl.flag);
  });
});
