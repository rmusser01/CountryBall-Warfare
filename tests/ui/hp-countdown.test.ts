import { describe, expect, it } from 'vitest';
import { HpCountdown, pendingTint } from '../../src/ui/hpCountdown';

describe('HpCountdown', () => {
  it('counts down over time and rises at once', () => {
    const c = new HpCountdown();
    expect(c.next('a', 100, 0)).toBe(100);
    expect(c.next('a', 40, 500)).toBe(70);
    expect(c.next('a', 40, 5000)).toBe(40);
    expect(c.next('a', 90, 5001)).toBe(90);
  });
});

describe('pendingTint', () => {
  it('tints only the pending end of the bar', () => {
    expect(pendingTint(80, 0)).toBe('');
    expect(pendingTint(80, 20)).toContain('transparent 75%');
    expect(pendingTint(80, 80)).toContain('transparent 0%');
  });
});
