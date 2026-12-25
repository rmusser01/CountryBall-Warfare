import { describe, expect, it } from 'vitest';
import { CPU_FAST_FORWARD, fastForwardFactor } from '../../src/ui/fastForward';

describe('fast-forwarding CPU turns', () => {
  const teams = [{ isCpu: false }, { isCpu: true }] as never;

  it('speeds up only a CPU turn, and only while Space is held', () => {
    expect(fastForwardFactor({ teams, activeTeamIndex: 1 }, true)).toBe(CPU_FAST_FORWARD);
    expect(fastForwardFactor({ teams, activeTeamIndex: 1 }, false)).toBe(1);
    expect(fastForwardFactor({ teams, activeTeamIndex: 0 }, true)).toBe(1);
  });
});
