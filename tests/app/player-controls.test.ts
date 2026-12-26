import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/app/App';
import { createPlayerControls } from '../../src/app/PlayerControls';
import type { ActiveMatchSession } from '../../src/net/MatchSession';

function setup() {
  let ours = true;
  const unit = { id: 'u1', alive: true, pos: { x: 5, y: 40, z: 5 }, aimYaw: 0, aimPitch: 0, grounded: true };
  const view = {
    phase: 'ACTING',
    isLocalPlayerControllingTurn: () => ours,
    getActiveUnit: () => unit,
    activeTool: null,
    selectedWeapon: 'bazooka',
    homingTarget: null,
    isCharging: false,
    grid: { strip: false },
    waterLevel: 0,
    turnCount: 1,
    activeUnitId: 'u1',
    forts: null,
  };
  const session = { mode: 'local', view } as unknown as ActiveMatchSession;
  const app = {
    modes: { mode: 'match', session, paused: false },
    placement: { fort: null, clearFort: vi.fn(), clearHover: vi.fn(), mode: () => null },
    camera: { mode: 'tabletop', freeLook: false, aimScale: 1, getCameraYaw: () => 0 },
    endOverlay: { isOpen: () => false },
    matchHud: {
      isArsenalDrawerOpen: () => false,
      isFortBuildTrayOpen: () => false,
      pickPhrase: () => false,
    },
    drag: { active: false },
    pointer: { at: null, over: false },
    sound: { updateChargeHum: vi.fn() },
  } as unknown as App;
  const controls = createPlayerControls(app);
  const press = (code: string) => controls.keyDown({ code, repeat: false, shiftKey: false } as KeyboardEvent);
  return { controls, press, session, notOurTurn: () => (ours = false) };
}

describe('player controls', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
  });
  const input = () => t.controls.buildInput(t.session, 1 / 60);

  it('a held key moves the ball until the window loses focus', () => {
    t.press('KeyD');
    expect(Math.hypot(input().moveX, input().moveZ)).toBeGreaterThan(0);
    t.controls.blur();
    expect(Math.hypot(input().moveX, input().moveZ)).toBe(0);
    expect(t.controls.held.size).toBe(0);
  });

  it('delivers a jump press once', () => {
    t.press('Space');
    expect(input().jump).toBe(true);
    expect(input().jump).toBe(false);
  });

  it('reset clears a pending jump', () => {
    t.press('Space');
    t.controls.reset();
    expect(input().jump).toBe(false);
  });

  it('nobody is controlling on a turn that is not ours', () => {
    expect(t.controls.isHumanControlling()).toBe(true);
    t.notOurTurn();
    expect(t.controls.isHumanControlling()).toBe(false);
  });
});
