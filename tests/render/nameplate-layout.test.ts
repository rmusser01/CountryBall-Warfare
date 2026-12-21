import { describe, it, expect } from 'vitest';
import { healthBarLayout, nameplateScale, NAMEPLATE_MIN_PX } from '../../src/render/NameplateSprite';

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

describe('nameplateScale', () => {
  const px = (d: number, vh: number) => (1.8 * nameplateScale(d, 44, vh) * vh) / (2 * d * Math.tan((22 * Math.PI) / 180));
  it('keeps world size up close', () => expect(nameplateScale(20, 44, 1000)).toBe(1));
  it('grows to 40 px at the default max zoom', () => expect(nameplateScale(135, 44, 1000)).toBeCloseTo(2.424, 2));
  it('is never shorter than 40 px', () => { // Review Focus 4: 270 = Large-map max zoom
    for (const d of [22, 72, 135, 270]) for (const vh of [600, 1000, 1440]) expect(px(d, vh)).toBeGreaterThanOrEqual(NAMEPLATE_MIN_PX - 1e-9);
    expect(Number.isFinite(nameplateScale(135, 44, 0))).toBe(true);
  });
});
