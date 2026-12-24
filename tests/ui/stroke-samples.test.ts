import { describe, expect, it } from 'vitest';
import { strokeSamples } from '../../src/ui/strokeSamples';

describe('strokeSamples', () => {
  it('fills the gap between two pointer positions', () => {
    expect(strokeSamples({ x: 0, y: 0 }, { x: 12, y: 0 })).toEqual([
      { x: 4, y: 0 },
      { x: 8, y: 0 },
      { x: 12, y: 0 },
    ]);
  });
  it('gives the end point for no movement', () => {
    expect(strokeSamples({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual([{ x: 5, y: 5 }]);
  });
  it('caps a huge jump and still ends at the pointer', () => {
    const s = strokeSamples({ x: 0, y: 0 }, { x: 3000, y: 0 });
    expect(s).toHaveLength(64);
    expect(s[63]).toEqual({ x: 3000, y: 0 });
  });
});
