import { describe, it, expect } from 'vitest';
import { GamepadInput, PAD, nearestInDirection, pickPad, type PadMode } from '../../src/ui/gamepad';

function rig(start: PadMode | null = 'play', seen = true) {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false }));
  const axes = [0, 0, 0, 0];
  const log: string[] = [];
  const state = { mode: start, charging: false, plugged: true, target: false };
  const pad = new GamepadInput({
    read: () => (state.plugged ? { buttons, axes } : null),
    mode: () => state.mode,
    charging: () => state.charging,
    retarget: () => {
      if (!state.target) return false;
      state.target = false;
      log.push('retarget');
      return true;
    },
    key: (type, code) => log.push(`${type === 'keydown' ? '+' : '-'}${code}`),
    skipTurn: () => log.push('skipTurn'),
    focus: (dir) => log.push(`focus:${dir}`),
    activate: () => log.push('activate'),
    aim: (dx, dy) => log.push(`aim:${Math.round(dx)},${Math.round(dy)}`),
    click: () => log.push('click'),
    leave: (mode) => log.push(`leave:${mode}`),
  });
  if (seen) pad.update(0); // a frame at rest, as after the press that wakes it
  return {
    state,
    axes,
    press: (i: number, on = true) => (buttons[i]!.pressed = on),
    /** What one frame did. */
    step: (dt = 0.1) => {
      log.length = 0;
      pad.update(dt);
      return [...log];
    },
  };
}

describe('GamepadInput in play', () => {
  it('holds the key for as long as the button is held', () => {
    const r = rig();
    r.press(PAD.RT);
    expect(r.step()).toEqual(['+KeyF']);
    expect(r.step()).toEqual([]);
    r.press(PAD.RT, false);
    expect(r.step()).toEqual(['-KeyF']);
  });

  it('walks and tilts with the left stick or the d-pad, past a dead zone', () => {
    const r = rig();
    r.axes[0] = 0.2; // a stick at rest is rarely quite centred
    r.axes[1] = -0.2;
    expect(r.step()).toEqual([]);
    r.axes[0] = -0.9;
    r.axes[1] = -0.9;
    expect(r.step().sort()).toEqual(['+KeyA', '+KeyW']);
    r.axes[0] = 0;
    r.axes[1] = 0;
    r.press(PAD.RIGHT);
    r.press(PAD.DOWN);
    expect(r.step().sort()).toEqual(['+KeyD', '+KeyS', '-KeyA', '-KeyW']);
  });

  it('looks around with the right stick', () => {
    const r = rig();
    r.axes[2] = 1;
    r.axes[3] = 1;
    expect(r.step().sort()).toEqual(['+ArrowDown', '+ArrowRight']);
  });

  it('maps the face buttons, shoulders and start', () => {
    for (const [button, code] of [
      [PAD.A, 'Space'],
      [PAD.B, 'KeyX'],
      [PAD.X, 'KeyG'],
      [PAD.Y, 'Tab'],
      [PAD.LB, 'KeyT'],
      [PAD.RB, 'KeyR'],
      [PAD.L3, 'KeyV'],
      [PAD.R3, 'KeyH'],
      [PAD.START, 'Escape'],
    ] as const) {
      const r = rig();
      r.press(button);
      expect(r.step()).toEqual([`+${code}`]);
    }
  });

  it('uses B to drop a charging shot', () => {
    const r = rig();
    r.state.charging = true;
    r.press(PAD.B);
    expect(r.step()).toEqual(['+Escape']);
    r.state.charging = false; // the shot is gone: releasing still lets go of the same key
    r.press(PAD.B, false);
    expect(r.step()).toEqual(['-Escape']);
  });

  it('holds Shift with the left trigger, ahead of a jump pressed with it', () => {
    const r = rig();
    r.press(PAD.LT);
    r.press(PAD.A);
    expect(r.step()).toEqual(['+ShiftLeft', '+Space']);
  });

  it('skips the turn only when Back is held down', () => {
    const r = rig();
    r.press(PAD.SELECT);
    expect(r.step(0.3)).toEqual([]);
    r.press(PAD.SELECT, false);
    expect(r.step(0.3)).toEqual([]);
    r.press(PAD.SELECT);
    expect(r.step(0.5)).toEqual([]);
    // not the Backspace key, which needs a second press: the hold is this one's check
    expect(r.step(0.5)).toEqual(['skipTurn']);
    expect(r.step(2)).toEqual([]);
  });

  it('lets go of everything when it is unplugged', () => {
    const r = rig();
    r.press(PAD.RT);
    r.step();
    r.state.plugged = false;
    expect(r.step()).toEqual(['-KeyF', 'leave:play']);
  });

  it('does nothing with the press that first wakes it', () => {
    const r = rig('play', false);
    r.press(PAD.A);
    expect(r.step()).toEqual([]);
  });
});

describe('GamepadInput mistakes it must not make', () => {
  it('does not fire a strike on an A press before the crosshair has been moved', () => {
    const r = rig('play');
    r.state.mode = 'pick'; // a turn starting with last turn's airstrike still selected
    r.step();
    r.press(PAD.A);
    expect(r.step()).toEqual(['aim:0,0']);
    r.press(PAD.A, false);
    r.axes[0] = 1;
    r.step();
    r.axes[0] = 0;
    r.press(PAD.A);
    expect(r.step()).toEqual(['click']);
  });

  it('cancels a charging shot when the controller drops out, instead of firing it', () => {
    const r = rig();
    r.press(PAD.RT);
    r.step();
    r.state.charging = true;
    r.state.plugged = false;
    expect(r.step()).toEqual(['+Escape', '-Escape', '-KeyF', 'leave:play']);
  });

  it('does not open the weapon list (which fires) while a shot charges', () => {
    const r = rig();
    r.state.charging = true;
    r.press(PAD.Y);
    expect(r.step()).toEqual([]);
  });

  it('lets B pick a homing target again', () => {
    const r = rig();
    r.state.target = true;
    r.press(PAD.B);
    expect(r.step()).toEqual(['retarget']);
  });

  it('aims without walking when the stick is a little off straight', () => {
    const r = rig();
    r.axes[0] = 0.4;
    r.axes[1] = -0.92;
    expect(r.step()).toEqual(['+KeyW']);
    r.axes[0] = 0.7; // a real diagonal is both
    r.axes[1] = -0.7;
    expect(r.step()).toEqual(['+KeyD']);
  });

  it('does not flicker when the stick rests at the edge of the dead zone', () => {
    const r = rig();
    r.axes[0] = 0.36;
    expect(r.step()).toEqual(['+KeyD']);
    r.axes[0] = 0.33;
    expect(r.step()).toEqual([]);
    r.axes[0] = 0.2;
    expect(r.step()).toEqual(['-KeyD']);
  });
});

describe('pickPad', () => {
  const pad = (index: number, down = false, mapping = 'standard') => ({
    index,
    mapping,
    buttons: [{ pressed: down }],
    axes: [0, 0],
  });

  it('takes the controller being used, not just the first one', () => {
    const idle = pad(0);
    const busy = pad(1, true);
    expect(pickPad([idle, busy], null)).toBe(busy);
    expect(pickPad([pad(0), pad(1)], 1)?.index).toBe(1); // stays with the last one used
    expect(pickPad([null, pad(1)], null)?.index).toBe(1);
    expect(pickPad([pad(0, true, '')], null)).toBeNull();
  });
});

describe('GamepadInput changing screens', () => {
  it('releases its keys and ignores what is still held until it is let go', () => {
    const r = rig();
    r.press(PAD.Y);
    r.step();
    r.state.mode = 'menu'; // the weapon list opened
    expect(r.step()).toEqual(['-Tab', 'leave:play']);
    expect(r.step()).toEqual([]);
    r.press(PAD.Y, false);
    r.step();
    r.press(PAD.A);
    expect(r.step()).toEqual(['activate']);
    r.state.mode = 'play'; // picked: A is still down and must not jump
    expect(r.step()).toEqual(['leave:menu']);
    r.press(PAD.A, false);
    expect(r.step()).toEqual([]);
    r.press(PAD.A);
    expect(r.step()).toEqual(['+Space']);
  });
});

describe('GamepadInput in menus', () => {
  it('moves the highlight once per push, and backs out with B or Start', () => {
    const r = rig('menu');
    r.axes[1] = 1;
    expect(r.step()).toEqual(['focus:down']);
    expect(r.step()).toEqual([]);
    r.axes[1] = 0;
    r.press(PAD.LEFT);
    expect(r.step()).toEqual(['focus:left']);
    r.press(PAD.LEFT, false);
    r.press(PAD.B);
    expect(r.step()).toEqual(['+Escape']);
  });
});

describe('GamepadInput picking a target', () => {
  it('moves the crosshair with the left stick or d-pad and clicks with A', () => {
    const r = rig('pick');
    r.axes[0] = 1;
    expect(r.step(0.1)).toEqual(['aim:60,0']);
    r.axes[0] = 0;
    r.press(PAD.UP);
    expect(r.step(0.1)).toEqual(['aim:0,-60']);
    r.press(PAD.UP, false);
    r.press(PAD.A);
    expect(r.step()).toEqual(['click']);
    expect(r.step()).toEqual([]);
  });

  it('asks for the crosshair as soon as a spot is wanted', () => {
    const r = rig('play');
    r.state.mode = 'pick';
    expect(r.step()).toEqual(['leave:play', 'aim:0,0']);
  });

  it('still pans with the right stick and reaches the weapons', () => {
    const r = rig('pick');
    r.axes[2] = -1;
    r.press(PAD.B);
    expect(r.step().sort()).toEqual(['+ArrowLeft', '+Tab']);
  });
});

describe('nearestInDirection', () => {
  // a row of three with one button below the middle
  const at = (x: number, y: number) => ({ left: x, top: y, width: 10, height: 10 });
  const rects = [at(0, 0), at(20, 0), at(40, 0), at(20, 20)];

  it('steps to the closest button that way, preferring one in line', () => {
    expect(nearestInDirection(rects, 0, 'right')).toBe(1);
    expect(nearestInDirection(rects, 2, 'left')).toBe(1);
    expect(nearestInDirection(rects, 1, 'down')).toBe(3);
    expect(nearestInDirection(rects, 3, 'up')).toBe(1);
  });

  it('stays put at the edge and starts at the first button', () => {
    expect(nearestInDirection(rects, 0, 'left')).toBe(0);
    expect(nearestInDirection(rects, -1, 'down')).toBe(0);
  });
});
