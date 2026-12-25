import { describe, it, expect } from 'vitest';
import { spendDirectionKeys } from '../../src/ui/spentKeys';

describe('spendDirectionKeys', () => {
  it('takes held direction keys out of play and leaves the rest', () => {
    const held = new Set(['KeyW', 'ArrowLeft', 'KeyD', 'KeyF', 'Space']);
    const spent = new Set<string>();
    spendDirectionKeys(held, spent);
    expect([...held].sort()).toEqual(['KeyF', 'Space']);
    expect([...spent].sort()).toEqual(['ArrowLeft', 'KeyD', 'KeyW']);
  });
});
