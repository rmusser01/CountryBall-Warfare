// Game controller support. The controller presses the same keys the keyboard does, so the match
// needs no second set of rules; only menus (no keys there) and target picking (mouse) differ.

/** menu: title, pause, end screen, weapon list. pick: the weapon needs a spot clicked. */
export type PadMode = 'menu' | 'play' | 'pick';
export type PadDir = 'up' | 'down' | 'left' | 'right';

export interface PadSnapshot {
  buttons: readonly { pressed: boolean }[];
  axes: readonly number[];
}

/** Button numbers of the browser's "standard" layout. */
export const PAD = {
  A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7,
  SELECT: 8, START: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15,
} as const;

const DEAD_ZONE = 0.35;
/** A direction already held lets go lower down, so a drifting stick cannot flicker. */
const DEAD_ZONE_RELEASE = 0.25;
/** Crosshair speed at full tilt, CSS px per second. */
const AIM_SPEED = 600;
/** How close to the screen edge the crosshair goes; more than the mouse's edge-scroll margin. */
const EDGE = 32;
/** Back must be held this long: a skipped turn cannot be taken back. */
const SKIP_HOLD_SECONDS = 0.7;

type Control = PadDir | `look-${PadDir}` | 'a' | 'b' | 'x' | 'y' | 'lb' | 'rb' | 'lt' | 'rt' | 'select' | 'start' | 'l3' | 'r3';

const BUTTONS: ReadonlyArray<[Control, number]> = [
  // ahead of A: Shift has to be down when a jump pressed on the same frame arrives
  ['lt', PAD.LT], ['a', PAD.A], ['b', PAD.B], ['x', PAD.X], ['y', PAD.Y], ['lb', PAD.LB], ['rb', PAD.RB],
  ['rt', PAD.RT], ['select', PAD.SELECT], ['start', PAD.START], ['l3', PAD.L3], ['r3', PAD.R3],
  ['up', PAD.UP], ['down', PAD.DOWN], ['left', PAD.LEFT], ['right', PAD.RIGHT],
];

const LOOK = {
  'look-up': 'ArrowUp',
  'look-down': 'ArrowDown',
  'look-left': 'ArrowLeft',
  'look-right': 'ArrowRight',
} as const;
const SHARED = { x: 'KeyG', rb: 'KeyR', lb: 'KeyT', y: 'Tab', start: 'Escape', r3: 'KeyH', ...LOOK };

/** Which key each control holds down. B in play depends on whether a shot is charging. */
const KEYS: Record<PadMode, Partial<Record<Control, string>>> = {
  play: {
    ...SHARED,
    left: 'KeyA', right: 'KeyD', up: 'KeyW', down: 'KeyS',
    a: 'Space', b: 'KeyX', rt: 'KeyF', lt: 'ShiftLeft', l3: 'KeyV',
  },
  pick: { ...SHARED, b: 'Tab' },
  menu: { b: 'Escape', start: 'Escape', y: 'Tab' },
};

export interface PadDeps {
  read(): PadSnapshot | null;
  /** null: ignore the controller. */
  mode(): PadMode | null;
  charging(): boolean;
  /** Drop the homing target so another can be picked. False if there is none to drop. */
  retarget(): boolean;
  key(type: 'keydown' | 'keyup', code: string): void;
  skipTurn(): void;
  /** Menus: move the highlight, and press the highlighted button. */
  focus(dir: PadDir): void;
  activate(): void;
  /** Target picking: move the crosshair (0, 0 only shows it), and click where it is. */
  aim(dx: number, dy: number): void;
  click(): void;
  /** The screen changed: clear anything that belonged to the old mode. */
  leave(mode: PadMode): void;
}

const axisValue = (v: number | undefined): number => (Math.abs(v ?? 0) > DEAD_ZONE ? (v as number) : 0);

export class GamepadInput {
  private mode: PadMode | null = null;
  private down = new Set<Control>();
  /** Still held from another screen: does nothing until released. */
  private stale = new Set<Control>();
  private keys = new Map<Control, string>();
  private selectSeconds = 0;
  /** The crosshair has been moved since it appeared, so A may fire at it. */
  private aimed = false;

  constructor(private readonly deps: PadDeps) {}

  /** Call once a frame. */
  update(dt: number): void {
    const pad = this.deps.read();
    const mode = pad ? this.deps.mode() : null;
    const now = new Set<Control>();
    if (pad) {
      for (const [control, i] of BUTTONS) if (pad.buttons[i]?.pressed) now.add(control);
      const tilt = (axis: number, neg: Control, pos: Control): void => {
        const v = pad.axes[axis] ?? 0;
        const control = v < 0 ? neg : pos;
        // a push that is mostly the other way (aiming, say) must not also walk
        const other = Math.abs(pad.axes[axis ^ 1] ?? 0);
        const zone = this.down.has(control) ? DEAD_ZONE_RELEASE : DEAD_ZONE;
        if (Math.abs(v) > zone && Math.abs(v) >= other / 2) now.add(control);
      };
      tilt(0, 'left', 'right');
      tilt(1, 'up', 'down');
      tilt(2, 'look-left', 'look-right');
      tilt(3, 'look-up', 'look-down');
    } else if (this.keys.has('rt') && this.deps.charging()) {
      // the controller dropped out mid charge: letting go of RT would fire, so cancel first
      this.deps.key('keydown', 'Escape');
      this.deps.key('keyup', 'Escape');
    }

    if (mode !== this.mode) {
      for (const control of [...this.keys.keys()]) this.release(control);
      if (this.mode) this.deps.leave(this.mode);
      // the first screen seen counts too: a button held while plugging in is not a press
      this.stale = new Set(now);
      this.mode = mode;
      this.selectSeconds = 0;
      this.aimed = false;
      if (mode === 'pick') this.deps.aim(0, 0);
    }
    for (const control of this.stale) if (!now.has(control)) this.stale.delete(control);

    for (const control of [...this.keys.keys()]) if (!now.has(control)) this.release(control);
    const pressed = [...now].filter((c) => !this.down.has(c) && !this.stale.has(c));
    this.down = now;
    if (!pad || !mode) return;

    for (const control of pressed) {
      if (mode === 'menu' && (control === 'up' || control === 'down' || control === 'left' || control === 'right')) {
        this.deps.focus(control);
      } else if (mode === 'menu' && control === 'a') {
        this.deps.activate();
      } else if (mode === 'pick' && control === 'a') {
        // A is also jump and fast forward: a stray press must not fire where nobody aimed
        if (this.aimed) this.deps.click();
        else this.deps.aim(0, 0);
      } else if (mode === 'play' && control === 'y' && this.deps.charging()) {
        continue; // opening the weapon list would loose the shot
      } else {
        let code = KEYS[mode][control];
        if (mode === 'play' && control === 'b') {
          if (this.deps.charging()) code = 'Escape';
          else if (this.deps.retarget()) continue;
        }
        if (code) {
          this.keys.set(control, code);
          this.deps.key('keydown', code);
        }
      }
    }

    if (mode === 'pick') {
      // the d-pad moves at full speed, the stick as far as it is pushed
      const along = (stick: number, neg: Control, pos: Control): number => {
        if (this.stale.has(neg) || this.stale.has(pos)) return 0;
        const dpad = (pad.buttons[PAD[pos.toUpperCase() as 'UP']]?.pressed ? 1 : 0) -
          (pad.buttons[PAD[neg.toUpperCase() as 'UP']]?.pressed ? 1 : 0);
        return dpad || axisValue(stick);
      };
      const dx = along(pad.axes[0] ?? 0, 'left', 'right');
      const dy = along(pad.axes[1] ?? 0, 'up', 'down');
      if (dx !== 0 || dy !== 0) {
        this.aimed = true;
        this.deps.aim(dx * AIM_SPEED * dt, dy * AIM_SPEED * dt);
      }
    }

    if (mode !== 'menu' && now.has('select') && !this.stale.has('select')) {
      const before = this.selectSeconds;
      this.selectSeconds += dt;
      if (before < SKIP_HOLD_SECONDS && this.selectSeconds >= SKIP_HOLD_SECONDS) {
        this.deps.skipTurn();
      }
    } else {
      this.selectSeconds = 0;
    }
  }

  private release(control: Control): void {
    const code = this.keys.get(control)!;
    this.keys.delete(control);
    this.deps.key('keyup', code);
  }
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The button to highlight next: the closest one that way, preferring one in line with the current one. */
export function nearestInDirection(boxes: readonly Box[], from: number, dir: PadDir): number {
  const here = boxes[from];
  if (!here) return 0;
  const centre = (b: Box): [number, number] => [b.left + b.width / 2, b.top + b.height / 2];
  const [x, y] = centre(here);
  const horizontal = dir === 'left' || dir === 'right';
  const sign = dir === 'right' || dir === 'down' ? 1 : -1;
  let best = from;
  let bestScore = Infinity;
  boxes.forEach((box, i) => {
    const [bx, by] = centre(box);
    const along = sign * (horizontal ? bx - x : by - y);
    if (i === from || along <= 0) return;
    const score = along + 2 * Math.abs(horizontal ? by - y : bx - x);
    if (score < bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}

/** The screens with buttons, topmost first: only the first one showing can be moved around in. */
const MENUS = ['.overlay-backdrop', '.arsenal-drawer', '.lobby-overlay', '.setup-overlay', '.editor-overlay'];

const showing = (el: Element): boolean => el.getClientRects().length > 0;

const menuButtons = (): HTMLButtonElement[] => {
  for (const selector of MENUS) {
    const menu = [...document.querySelectorAll(selector)].find(showing);
    if (menu) return [...menu.querySelectorAll<HTMLButtonElement>('button:not([disabled])')].filter(showing);
  }
  return [];
};

interface FoundPad extends PadSnapshot {
  index: number;
  mapping: string;
}

/** The standard controller in use: one being touched, else the last one used, else the first. */
export function pickPad<T extends FoundPad>(pads: readonly (T | null)[], last: number | null): T | null {
  const standard = pads.filter((p): p is T => p?.mapping === 'standard');
  return (
    standard.find((p) => p.buttons.some((b) => b.pressed) || p.axes.some((v) => axisValue(v) !== 0)) ??
    standard.find((p) => p.index === last) ??
    standard[0] ??
    null
  );
}

/** Wires the controller to the page. Returns the per-frame update. */
export function connectGamepad(
  canvas: HTMLElement,
  mode: () => PadMode | null,
  charging: () => boolean,
  retarget: () => boolean,
  skipTurn: () => void,
): (dt: number) => void {
  let lastPad: number | null = null;
  let highlighted: HTMLButtonElement | null = null;
  const highlight = (button: HTMLButtonElement | null): void => {
    highlighted?.classList.remove('pad-focus');
    highlighted = button;
    button?.classList.add('pad-focus');
    button?.focus();
  };

  const crosshair = document.createElement('div');
  crosshair.className = 'pad-crosshair';
  crosshair.style.display = 'none';
  document.body.appendChild(crosshair);
  let at: { x: number; y: number } | null = null;
  // whether the controller was the last thing touched: a mouse player never sees the crosshair
  let inUse = false;
  const hideCrosshair = (): void => {
    crosshair.style.display = 'none';
    at = null;
  };
  window.addEventListener('pointermove', (e) => {
    if (!e.isTrusted) return;
    inUse = false;
    hideCrosshair();
  });

  const mouse = (target: EventTarget, type: string): void => {
    target.dispatchEvent(new PointerEvent(type, { clientX: at!.x, clientY: at!.y, button: 0, bubbles: true }));
  };
  const moveTo = (dx: number, dy: number): void => {
    const r = canvas.getBoundingClientRect();
    at ??= { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    // kept clear of the edges, where a resting pointer would scroll the view for ever
    at.x = Math.min(r.right - EDGE, Math.max(r.left + EDGE, at.x + dx));
    at.y = Math.min(r.bottom - EDGE, Math.max(r.top + EDGE, at.y + dy));
    crosshair.style.display = 'block';
    crosshair.style.left = `${at.x}px`;
    crosshair.style.top = `${at.y}px`;
    mouse(canvas, 'pointermove');
  };

  const input = new GamepadInput({
    read: () => {
      const pad = pickPad<Gamepad>(navigator.getGamepads?.() ?? [], lastPad);
      lastPad = pad?.index ?? lastPad;
      return pad;
    },
    mode,
    charging,
    retarget,
    skipTurn: () => {
      inUse = true;
      skipTurn();
    },
    key: (type, code) => {
      if (type === 'keydown') inUse = true;
      window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
    },
    focus: (dir) => {
      inUse = true;
      const buttons = menuButtons();
      const from = highlighted ? buttons.indexOf(highlighted) : -1;
      highlight(buttons[nearestInDirection(buttons.map((b) => b.getBoundingClientRect()), from, dir)] ?? null);
    },
    activate: () => {
      inUse = true;
      const buttons = menuButtons();
      if (highlighted && buttons.includes(highlighted)) highlighted.click();
      else highlight(buttons[0] ?? null);
    },
    aim: (dx, dy) => {
      if (dx !== 0 || dy !== 0) inUse = true;
      if (inUse) moveTo(dx, dy);
    },
    click: () => {
      inUse = true;
      // never fire at a spot that was not on screen
      if (!at) return moveTo(0, 0);
      moveTo(0, 0);
      mouse(canvas, 'pointerdown');
      mouse(canvas, 'pointerup');
    },
    leave: (old) => {
      if (old === 'menu') {
        highlighted?.blur();
        highlight(null);
      }
      if (old === 'pick' && at) {
        mouse(window, 'pointermove'); // off the canvas: no edge scrolling from where it was
        hideCrosshair();
      }
    },
  });
  return (dt) => input.update(dt);
}
