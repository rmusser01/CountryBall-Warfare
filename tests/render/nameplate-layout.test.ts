import { describe, it, expect } from 'vitest';
import { healthBarLayout } from '../../src/render/NameplateSprite';

describe('healthBarLayout', () => {
  it('lays out a full bar with a tick every 10 HP', () => {
    const l = healthBarLayout(100, 100);
    expect(l.fill).toBe(1);
    expect(l.ticks).toHaveLength(9);
    expect(l.ticks[0]).toBeCloseTo(0.1);
  });
  it('shows the lost chunk as ghost', () => {
    const l = healthBarLayout(60, 100);
    expect(l.fill).toBeCloseTo(0.6);
    expect(l.ghost).toBe(1);
  });
  it('extends the scale above 100 HP and flags critical below 25', () => {
    expect(healthBarLayout(130, 130).ticks).toHaveLength(12);
    expect(healthBarLayout(24, 24).critical).toBe(true);
    expect(healthBarLayout(0, 0).critical).toBe(false);
    expect(healthBarLayout(0, 0).fill).toBe(0);
  });
});
