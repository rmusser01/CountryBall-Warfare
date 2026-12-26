import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetBanner } from '../../src/app/NetBanner';

describe('NetBanner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('showFor clears after 5 seconds', () => {
    const banner = new NetBanner();
    banner.showFor('hi', true);
    vi.advanceTimersByTime(4999);
    expect([banner.text, banner.warn]).toEqual(['hi', true]);
    vi.advanceTimersByTime(1);
    expect([banner.text, banner.warn]).toEqual([null, false]);
  });

  it('a second showFor gets its own 5 seconds', () => {
    const banner = new NetBanner();
    banner.showFor('first');
    vi.advanceTimersByTime(3000);
    banner.showFor('second');
    vi.advanceTimersByTime(3000);
    expect(banner.text).toBe('second');
  });

  it('hold stays', () => {
    const banner = new NetBanner();
    banner.hold('hi');
    vi.advanceTimersByTime(60_000);
    expect([banner.text, banner.warn]).toEqual(['hi', false]);
  });

  it('hold after showFor cancels the timer', () => {
    const banner = new NetBanner();
    banner.showFor('hi');
    banner.hold('lost', true);
    vi.advanceTimersByTime(60_000);
    expect([banner.text, banner.warn]).toEqual(['lost', true]);
  });

  it('clear empties it and cancels the timer', () => {
    const banner = new NetBanner();
    banner.showFor('hi', true);
    banner.clear();
    expect([banner.text, banner.warn]).toEqual([null, false]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
