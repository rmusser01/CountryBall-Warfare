import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FirstHints, type HintView } from '../../src/ui/FirstHints';

class El {
  className = '';
  textContent = '';
  type = '';
  style: Record<string, string> = {};
  children: El[] = [];
  private click = () => {};
  appendChild(c: El) { this.children.push(c); return c; }
  addEventListener(_t: string, fn: () => void) { this.click = fn; }
  blur() {}
  press() { this.click(); }
}

beforeEach(() => vi.stubGlobal('document', { createElement: () => new El() }));
afterEach(() => vi.unstubAllGlobals());

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};

function setup(storage = memory()) {
  const parent = new El();
  const hints = new FirstHints(parent as unknown as HTMLElement, storage);
  const unit = { pos: { x: 10, y: 5, z: 10 }, aimYaw: 0, aimPitch: 0, hp: 100 };
  const view = {
    phase: 'ACTING' as HintView['phase'],
    turnCount: 1,
    activeUnitId: 'u1',
    selectedWeapon: 'bazooka' as HintView['selectedWeapon'],
    isCharging: false,
    activeTool: null as HintView['activeTool'],
    local: true,
    isLocalPlayerControllingTurn: () => view.local,
    getActiveUnit: () => unit,
  };
  const root = parent.children[0];
  const text = () => (root.style.display === 'none' ? '' : root.children[0].textContent);
  const tick = (mode: 'tabletop' | 'side' = 'tabletop') => {
    hints.update(view, mode);
    return text();
  };
  hints.start();
  return { hints, storage, unit, view, tick, skip: () => root.children[1].press() };
}

describe('first-match hints', () => {
  it('teaches moving, aiming, picking a weapon and charging, one at a time', () => {
    const { unit, view, tick } = setup();
    expect(tick()).toMatch(/W A S D/);
    unit.pos.x += 2;
    expect(tick()).toMatch(/I J K L/);
    unit.aimPitch += 0.3;
    expect(tick()).toMatch(/weapon/);
    view.selectedWeapon = 'grenade';
    expect(tick()).toMatch(/Hold F/);
    view.isCharging = true;
    expect(tick()).toBe('');
  });

  it('on the rope it says how to climb, swing and let go, not to press F again', () => {
    const { view, tick } = setup();
    view.selectedWeapon = 'rope';
    view.activeTool = { kind: 'rope' };
    expect(tick()).toBe('Swing with W A S D, Q up, E down, Space lets go');
    expect(tick('side')).toBe('Swing with A D, Q up, E down, Space lets go');
    view.activeTool = null;
    expect(tick()).toMatch(/Roll/);
  });

  it('counts turning on the spot as aiming, but not the turn that walking brings', () => {
    const { unit, tick } = setup();
    tick();
    unit.pos.x += 2;
    unit.aimYaw += 1; // walking turns the ball
    expect(tick()).toMatch(/I J K L/);
    expect(tick()).toMatch(/I J K L/);
    unit.aimYaw += 0.3;
    expect(tick()).toMatch(/weapon/);
  });

  it('words them for Side View', () => {
    const { tick } = setup();
    expect(tick('side')).toMatch(/A and D/);
  });

  it('stays quiet when it is not your turn', () => {
    const { view, tick } = setup();
    view.local = false;
    expect(tick()).toBe('');
    view.local = true;
    view.phase = 'RESOLVING';
    expect(tick()).toBe('');
  });

  it('skips them all, and they do not come back on a later match', () => {
    const storage = memory();
    const first = setup(storage);
    first.tick();
    first.skip();
    expect(first.tick()).toBe('');
    expect(setup(storage).tick()).toBe('');
  });

  it('counts a match where a hint was shown as the first match', () => {
    const storage = memory();
    setup(storage).tick();
    expect(setup(storage).tick()).toBe('');
  });
});

describe('first-match hints after review', () => {
  const atFireHint = (weapon: HintView['selectedWeapon']) => {
    const game = setup();
    game.tick();
    game.unit.pos.x += 2;
    game.tick();
    game.unit.aimPitch += 0.3;
    game.tick();
    game.view.selectedWeapon = weapon;
    return { ...game, words: game.tick() };
  };

  it('tells you how to use the weapon you picked', () => {
    expect(atFireHint('grenade').words).toMatch(/Hold F to charge/);
    for (const clicked of ['airstrike', 'napalm_strike', 'teleport', 'girder', 'obelisk'] as const) {
      expect(atFireHint(clicked).words).toMatch(/Click the island/);
    }
    for (const pressed of ['shotgun', 'dynamite', 'falcon'] as const) {
      expect(atFireHint(pressed).words).toMatch(/[Pp]ress F/);
      expect(atFireHint(pressed).words).not.toMatch(/charge/);
    }
  });

  it('keeps the fire hint when a fall ends your turn', () => {
    const { unit, view, tick } = atFireHint('grenade');
    unit.hp -= 20;
    view.phase = 'RESOLVING';
    tick();
    view.phase = 'ACTING';
    view.turnCount++;
    expect(tick()).toMatch(/Hold F/);
  });

  it('counts a shot that needs no charging', () => {
    const { view, tick } = atFireHint('shotgun');
    view.phase = 'RETREAT';
    tick();
    view.phase = 'ACTING';
    view.turnCount++;
    expect(tick()).toBe('');
  });

  it('does not count being blown about as learning to walk', () => {
    const { unit, view, tick } = setup();
    tick();
    view.phase = 'RESOLVING';
    unit.pos.x += 5;
    tick();
    view.phase = 'ACTING';
    view.turnCount++;
    expect(tick()).toMatch(/W A S D/);
  });
});

