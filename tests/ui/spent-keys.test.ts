import { describe, it, expect } from 'vitest';
import { spendDirectionKeys } from '../../src/ui/spentKeys';
import { reelKeys } from '../../src/ui/ropeKeys';

describe('spendDirectionKeys', () => {
  it('takes held direction keys out of play and leaves the rest', () => {
    const held = new Set(['KeyW', 'ArrowLeft', 'KeyD', 'KeyF', 'Space']);
    const spent = new Set<string>();
    spendDirectionKeys(held, spent);
    expect([...held].sort()).toEqual(['KeyF', 'Space']);
    expect([...spent].sort()).toEqual(['ArrowLeft', 'KeyD', 'KeyW']);
  });

  it('spending only the reel keys leaves A and D held', () => {
    const held = new Set(['KeyW', 'KeyA', 'KeyD', 'ArrowDown', 'ArrowLeft']);
    const spent = new Set<string>();
    spendDirectionKeys(held, spent, reelKeys(true));
    expect([...held].sort()).toEqual(['ArrowLeft', 'KeyA', 'KeyD']);
    expect([...spent].sort()).toEqual(['ArrowDown', 'KeyW']);
  });
});
