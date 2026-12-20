import { describe, expect, it } from 'vitest';
import {
  ACCESSORY_IDS,
  cleanCustomNations,
  parseCustomCountry,
} from '../../src/net/CountryLibraryFormat';

const H = 'a'.repeat(64);
const ok = { name: 'Freedonia', accessory: 'fez', flag: `${H}.png`, quips: { fire: ['Boom'] } };

describe('CountryLibraryFormat', () => {
  it('lists all 21 accessories', () => {
    expect(ACCESSORY_IDS).toHaveLength(21);
    expect(ACCESSORY_IDS).toContain('none');
  });

  it('cleans the name and refuses empty or bad accessory', () => {
    const r = parseCustomCountry({ ...ok, name: '  \u0007' + 'n'.repeat(30) });
    expect(r.ok && r.country.name).toBe('n'.repeat(14));
    expect(parseCustomCountry({ ...ok, name: ' ' }).ok).toBe(false);
    expect(parseCustomCountry({ ...ok, accessory: 'crown' }).ok).toBe(false);
    expect(parseCustomCountry(null).ok).toBe(false);
  });

  it('checks the flag', () => {
    expect(parseCustomCountry({ ...ok, flag: undefined }, { requireFlag: true }).ok).toBe(false);
    expect(parseCustomCountry({ ...ok, flag: 'x.wav' }).ok).toBe(false);
    expect(parseCustomCountry({ ...ok, flag: '../a.png' }).ok).toBe(false);
    expect(parseCustomCountry({ ...ok, flag: `${H}.wav` }).ok).toBe(false);
    const r = parseCustomCountry({ ...ok, flag: undefined });
    expect(r.ok && r.country.flag).toBeUndefined();
  });

  it('bounds quips and drops extras', () => {
    const r = parseCustomCountry({
      ...ok,
      extra: 1,
      quips: { fire: ['a', 'b', 'c', 'd'], hurt: ['x'.repeat(90), '  ', 5], bogus: ['z'] },
    });
    expect(r.ok && r.country).toEqual({
      name: 'Freedonia',
      accessory: 'fez',
      flag: `${H}.png`,
      quips: { fire: ['a', 'b', 'c'], hurt: ['x'.repeat(60)] },
    });
  });

  it('cleanCustomNations keeps only valid c_ entries and honours usedIds', () => {
    const raw = { c_ok: ok, bad: ok, c_x: { name: '' } };
    expect(Object.keys(cleanCustomNations(raw))).toEqual(['c_ok']);
    expect(cleanCustomNations(raw, [])).toEqual({});
    expect(Object.keys(cleanCustomNations(raw, ['c_ok']))).toEqual(['c_ok']);
    expect(cleanCustomNations(5)).toEqual({});
  });
});
