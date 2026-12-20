import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamConfig } from '../../src/sim/game/Types';

vi.mock('../../src/render/FlagCanvas', () => ({
  getMiniFlagDataUrl: (id: string) => {
    if (id === 'nowhere') throw new Error('unknown');
    return `data:mini-${id}`;
  },
}));

import { flagImg, teamFlagImg, visibleMedia } from '../../src/ui/teamMedia';
import { loadShowOthersMedia, saveShowOthersMedia } from '../../src/storage/MediaPrefs';

const A = 'a'.repeat(64) + '.png';
const B = 'b'.repeat(64) + '.png';
const team = (name: string, media?: TeamConfig['media'], nations = ['poland']): TeamConfig => ({
  name,
  color: '#fff',
  isCpu: false,
  cpuDifficulty: 'normal',
  nations,
  ...(media ? { media } : {}),
});

class FakeImg {
  className = '';
  src = '';
  alt = '';
  hidden = false;
  onerror: (() => void) | null = null;
}

beforeEach(() => {
  (globalThis as { document?: unknown }).document = { createElement: () => new FakeImg() };
});
afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
});

describe('visibleMedia', () => {
  it('strips media from other teams only when hidden online', () => {
    const teams = [team('a', { flag: A }), team('b', { flag: B, grave: B })];
    const out = visibleMedia(teams, 1, false);
    expect(out[0].media).toBeUndefined();
    expect(out[1].media).toEqual({ flag: B, grave: B });
    expect(teams[0].media).toEqual({ flag: A });
    expect(visibleMedia(teams, null, false)).toBe(teams);
    expect(visibleMedia(teams, 1, true)).toBe(teams);
  });
});

describe('flagImg', () => {
  it('uses the uploaded flag url', () => {
    const img = teamFlagImg(team('a', { flag: A }), 'x') as unknown as FakeImg;
    expect(img.src.endsWith(`/api/library/assets/${A}`)).toBe(true);
  });

  it('a failed flag swaps to the country flag exactly once', () => {
    const img = flagImg(A, 'poland', 'x') as unknown as FakeImg;
    const handler = img.onerror!;
    handler();
    expect(img.src).toBe('data:mini-poland');
    expect(img.onerror).toBeNull();
    img.src = 'changed';
    img.onerror?.();
    expect(img.src).toBe('changed');
  });

  it('hides when the upload fails and there is no country flag', () => {
    const img = flagImg(A, 'nowhere', 'x') as unknown as FakeImg;
    img.onerror!();
    expect(img.hidden).toBe(true);
  });

  it('returns null with neither', () => {
    expect(flagImg(undefined, 'nowhere', 'x')).toBeNull();
  });
});

describe('MediaPrefs', () => {
  it('defaults to show and round-trips', () => {
    const m = new Map<string, string>();
    const s = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
    expect(loadShowOthersMedia(s)).toBe(true);
    saveShowOthersMedia(false, s);
    expect(m.get('cbw:show-others-media:v1')).toBe('0');
    expect(loadShowOthersMedia(s)).toBe(false);
    saveShowOthersMedia(true, s);
    expect(loadShowOthersMedia(s)).toBe(true);
  });
});
