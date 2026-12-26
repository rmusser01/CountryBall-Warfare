import { describe, it, expect } from 'vitest';
import { spendDirectionKeys } from '../../src/ui/spentKeys';
import { reelKeys, releaseSpentKeys } from '../../src/ui/ropeKeys';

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

  it('when the rope lets go in Side View, the swing arrows are spent too', () => {
    const held = new Set(['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight', 'KeyW']);
    spendDirectionKeys(held, new Set(), releaseSpentKeys(true));
    expect([...held].sort()).toEqual(['KeyA', 'KeyD']);
  });

  it('when the rope lets go in 3D, the arrows that look and aim stay live', () => {
    const held = new Set(['ArrowLeft', 'ArrowRight', 'KeyW', 'ArrowUp', 'KeyQ']);
    spendDirectionKeys(held, new Set(), releaseSpentKeys(false));
    expect([...held].sort()).toEqual(['ArrowLeft', 'ArrowRight', 'KeyW']);
  });
});
