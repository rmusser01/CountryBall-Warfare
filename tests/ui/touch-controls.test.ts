import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TouchControls, touchWording } from '../../src/ui/TouchControls';

type Handler = (e: { pointerId: number; preventDefault(): void }) => void;

class El {
  className = '';
  type = '';
  textContent = '';
  style: Record<string, string> = {};
  children: El[] = [];
  private on: Record<string, Handler> = {};
  appendChild(c: El) { this.children.push(c); return c; }
  setAttribute() {}
  setPointerCapture() {}
  addEventListener(type: string, fn: Handler) { this.on[type] = fn; }
  fire(type: string, pointerId = 1) { this.on[type]?.({ pointerId, preventDefault: () => {} }); }
  one(label: string): El {
    const all = (e: El): El[] => [e, ...e.children.flatMap(all)];
    return all(this).find((e) => e.textContent === label)!;
  }
}

beforeEach(() => vi.stubGlobal('document', { createElement: () => new El() }));
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const parent = new El();
  const log: string[] = [];
  const state = { charging: false };
  const controls = new TouchControls(parent as unknown as HTMLElement, {
    key: (type, code) => log.push(`${type === 'keydown' ? '+' : '-'}${code}`),
    cancelShot: () => {
      if (!state.charging) return false;
      state.charging = false;
      log.push('cancel');
      return true;
    },
  });
  controls.show(true);
  return { controls, log, state, root: parent.children[0]! };
}

describe('TouchControls', () => {
  it('the Long button holds Shift then Space, and lets go the other way round', () => {
    const { root, log } = setup();
    root.one('Long').fire('pointerdown');
    expect(log).toEqual(['+ShiftLeft', '+Space']);
    root.one('Long').fire('pointerup');
    expect(log).toEqual(['+ShiftLeft', '+Space', '-Space', '-ShiftLeft']);
  });

  it('holds a key for as long as the finger is down', () => {
    const { root, log } = setup();
    root.one('◀').fire('pointerdown');
    expect(log).toEqual(['+KeyA']);
    root.one('◀').fire('pointerup');
    root.one('◀').fire('lostpointercapture'); // follows every release
    expect(log).toEqual(['+KeyA', '-KeyA']);
  });

  it('presses the key for each button', () => {
    for (const [label, code] of [
      ['▶', 'KeyD'], ['▲', 'KeyW'], ['▼', 'KeyS'], ['Jump', 'Space'], ['Fire', 'KeyF'],
      ['Ball', 'KeyT'], ['Fuse', 'KeyG'], ['Flip', 'KeyR'], ['Drop', 'KeyX'],
    ] as const) {
      const { root, log } = setup();
      root.one(label).fire('pointerdown');
      expect(log).toEqual([`+${code}`]);
    }
  });

  it('takes two fingers at once', () => {
    const { root, log } = setup();
    root.one('▶').fire('pointerdown', 1);
    root.one('Fire').fire('pointerdown', 2);
    root.one('▶').fire('pointerup', 1);
    expect(log).toEqual(['+KeyD', '+KeyF', '-KeyD']);
  });

  it('cancels a charging shot when the touch is taken away, instead of firing it', () => {
    const { root, log, state } = setup();
    root.one('Fire').fire('pointerdown');
    state.charging = true;
    root.one('Fire').fire('pointercancel'); // a call comes in, or a system swipe
    expect(log).toEqual(['+KeyF', 'cancel', '-KeyF']);
  });

  it('cancels a charging shot with Drop, a second finger having no other way', () => {
    const { root, log, state } = setup();
    root.one('Fire').fire('pointerdown', 1);
    state.charging = true;
    root.one('Drop').fire('pointerdown', 2);
    root.one('Drop').fire('pointerup', 2);
    expect(log).toEqual(['+KeyF', 'cancel']);
  });

  it('lets go of everything when it is hidden, and shows again', () => {
    const { controls, root, log } = setup();
    root.one('▲').fire('pointerdown');
    controls.show(false);
    expect(log).toEqual(['+KeyW', '-KeyW']);
    expect(root.style.display).toBe('none');
    controls.show(true);
    expect(root.style.display).toBe('');
  });

  it('starts hidden', () => {
    const parent = new El();
    new TouchControls(parent as unknown as HTMLElement, { key: () => {}, cancelShot: () => false });
    expect(parent.children[0]!.style.display).toBe('none');
  });
});

describe('touchWording', () => {
  it('names the on-screen buttons instead of keys, and says tap', () => {
    for (const [keys, touch] of [
      ['ROPE · 5 latches left · [F] fire', 'ROPE · 5 latches left · Fire: fire'],
      ['ROPE · [A/D] swing · [Q/E] climb · [Space] let go', 'ROPE · ◀▶: swing · ▲▼: climb · Jump: let go'],
      ['POGO STICK · hold [Space] higher · [X] get off', 'POGO STICK · hold Jump higher · Drop: get off'],
      ['JETPACK · [WASD] steer · [X] detach', 'JETPACK · ◀▶▲▼: steer · Drop: detach'],
      ['TUNNELING · [A D / I J K L] steer', 'TUNNELING · ◀▶▲▼: steer'],
      ['Click island to drop Airstrike · [R] rotate sweep', 'Tap island to drop Airstrike · Flip: rotate sweep'],
      ['HOMING MISSILE · Left-click target to lock · [F] launch', 'HOMING MISSILE · Tap target to lock · Fire: launch'],
      ['STEEL BRIDGE · Click to place · [G] shape (ARCH)', 'STEEL BRIDGE · Tap to place · Fuse: shape (ARCH)'],
      // mid sentence, as the weapon tips write it, there is no colon
      ['Left-click target to lock beacon, then hold [F] to launch.', 'Tap target to lock beacon, then hold Fire to launch.'],
      ['Press [G] for 1–5s fuse.', 'Press Fuse for 1–5s fuse.'],
      ['Free action (1/turn): click to place bridge.', 'Free action (1/turn): tap to place bridge.'],
      ['fly with [WASD/Arrows]!', 'fly with ◀▶▲▼!'],
      ['Red · CPU turn · hold Space to speed up', 'Red · CPU turn · hold Jump to speed up'],
    ]) {
      expect(touchWording(keys!)).toBe(touch);
    }
  });
});
