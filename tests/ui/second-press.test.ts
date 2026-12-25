import { describe, expect, it } from 'vitest';
import { secondPress } from '../../src/ui/secondPress';

describe('ending your turn with Backspace', () => {
  it('takes a second press within the time', () => {
    const press = secondPress(2000);
    expect(press('1:a', 0)).toBe(false);
    expect(press('1:a', 1500)).toBe(true);
    expect(press('1:a', 1600), 'a third press starts over').toBe(false);
  });

  it('starts over when the second press is late', () => {
    const press = secondPress(2000);
    press('1:a', 0);
    expect(press('1:a', 2500)).toBe(false);
    expect(press('1:a', 3000)).toBe(true);
  });

  it('never carries a press into the next turn', () => {
    const press = secondPress(2000);
    press('1:a', 0);
    expect(press('2:b', 100)).toBe(false);
  });
});
