import { describe, expect, it } from 'vitest';
import { cleanMedia, parseSavedTeam } from '../../src/net/TeamLibraryFormat';

const H = 'a'.repeat(64);
const base = {
  name: 'Reds',
  nations: ['poland', 'usa', 'uk'],
  ballNames: ['a'],
  graveStyle: 'cross',
  victorySound: 'cheer',
  loserSound: 'boo',
  media: {},
};

describe('TeamLibraryFormat', () => {
  it('parseSavedTeam refuses unknown nations and trims extra names', () => {
    expect(parseSavedTeam({ ...base, nations: ['atlantis'] }).ok).toBe(false);
    expect(parseSavedTeam({ ...base, nations: [] }).ok).toBe(false);
    expect(parseSavedTeam({ ...base, nations: Array(9).fill('poland') }).ok).toBe(false);
    expect(parseSavedTeam({ ...base, graveStyle: 'lava' }).ok).toBe(false);
    const r = parseSavedTeam({
      ...base,
      name: 'n'.repeat(40),
      ballNames: ['a', 'b', 'c', 'd', 'e'],
    });
    expect(r.ok && r.team.ballNames).toHaveLength(3);
    expect(r.ok && r.team.name).toHaveLength(20);
    const long = parseSavedTeam({ ...base, ballNames: ['x'.repeat(40)] });
    expect(long.ok && long.team.ballNames[0]).toHaveLength(14);
    const m = parseSavedTeam({ ...base, media: { flag: 'x.png', victory: `${H}.png`, loser: `${H}.wav` } });
    expect(m.ok && m.team.media).toEqual({ loser: `${H}.wav` });
  });

  it('parseSavedTeam keeps the balls’ skins and tidies them', () => {
    const r = parseSavedTeam({ ...base, ballSkins: ['tiger', 'plaid', 'classic', 'camo'] });
    expect(r.ok && r.team.ballSkins).toEqual(['tiger']);
    const none = parseSavedTeam({ ...base, ballSkins: 'camo' });
    expect(none.ok && none.team).not.toHaveProperty('ballSkins');
  });

  it('parseSavedTeam handles custom nations', () => {
    const def = { name: 'Free', accessory: 'fez', quips: {} };
    const r = parseSavedTeam({
      ...base,
      nations: ['c_ok', 'poland'],
      customNations: { c_ok: def, c_unused: def },
    });
    expect(r.ok && r.team.customNations).toEqual({ c_ok: def });
    expect(parseSavedTeam({ ...base, nations: ['c_missing'], customNations: { c_ok: def } }).ok).toBe(false);
    expect(parseSavedTeam({ ...base, customNations: { c_ok: def } })).toEqual(parseSavedTeam(base));
    const plain = parseSavedTeam(base);
    expect(plain.ok && plain.team.customNations).toBeUndefined();
  });

  it('cleanMedia checks type per field', () => {
    expect(cleanMedia({ flag: `${H}.png`, grave: `${H}.wav`, victory: `${H}.wav` })).toEqual({
      flag: `${H}.png`,
      victory: `${H}.wav`,
    });
    expect(cleanMedia(null)).toEqual({});
  });
});
