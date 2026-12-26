import { describe, expect, it } from 'vitest';
import { inferBoardSize, lobbyPreviewKey } from '../../src/ui/lobbyPreview';

const base = {
  gameMode: 'classic' as const,
  stripStyle: 'random' as const,
  ropeAnchors: false,
  sea: 'normal' as const,
  fortTemplate: 'twin_citadels',
  preset: 'shattered_archipelago',
  biome: 'temperate',
  mapSize: 'medium',
  seed: 's1',
};

describe('lobbyPreviewKey', () => {
  it('keeps the classic format and changes with mode and strip style', () => {
    expect(lobbyPreviewKey(base, 2, 'c')).toBe(
      'proc:classic|normal|twin_citadels|2|shattered_archipelago|temperate|medium|s1|c',
    );
    const side = lobbyPreviewKey({ ...base, gameMode: 'side' }, 2, 'c');
    const cave = lobbyPreviewKey({ ...base, gameMode: 'side', stripStyle: 'cavern' }, 2, 'c');
    const forts = lobbyPreviewKey({ ...base, gameMode: 'forts' }, 2, 'c');
    expect(new Set([lobbyPreviewKey(base, 2, 'c'), side, cave, forts]).size).toBe(4);
    expect(lobbyPreviewKey({ ...base, stripStyle: 'cavern' }, 2, 'c')).toBe(lobbyPreviewKey(base, 2, 'c'));
  });
});

describe('lobbyPreviewKey rope anchors', () => {
  it('the map preview changes when it does, in every mode', () => {
    for (const gameMode of ['classic', 'forts', 'side'] as const) {
      const cfg = { ...base, gameMode };
      expect(lobbyPreviewKey({ ...cfg, ropeAnchors: true }, 2, 'c')).not.toBe(lobbyPreviewKey(cfg, 2, 'c'));
    }
  });
});

it('the lobby map preview changes with the sea', () => {
  for (const gameMode of ['classic', 'side', 'forts'] as const) {
    const cfg = { ...base, gameMode };
    expect(lobbyPreviewKey({ ...cfg, sea: 'deep' }, 2, 'c')).not.toBe(lobbyPreviewKey(cfg, 2, 'c'));
  }
});

describe('inferBoardSize', () => {
  it('reads strip and island widths per mode, and config wins', () => {
    expect([192, 256, 352].map((w) => inferBoardSize('side', w))).toEqual(['small', 'medium', 'large']);
    expect([128, 192, 256].map((w) => inferBoardSize('classic', w))).toEqual(['small', 'medium', 'large']);
    expect(inferBoardSize('side', 192, 'large')).toBe('large');
  });
});
