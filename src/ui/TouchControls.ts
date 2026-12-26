// On-screen buttons for phones and tablets. Like the game controller, they press the keys the
// keyboard does, so the match needs no second set of rules.

export interface TouchControlsDeps {
  key(type: 'keydown' | 'keyup', code: string): void;
  /** Drop a charging shot without firing it. False if none was charging. */
  cancelShot(): boolean;
}

/** [label, key, extra class] per cluster: walk and aim, jump and fire, and the rarer ones. */
const CLUSTERS: ReadonlyArray<[string, ReadonlyArray<[string, string, string?]>]> = [
  ['touch-move', [['▲', 'KeyW', 'up'], ['◀', 'KeyA', 'left'], ['▶', 'KeyD', 'right'], ['▼', 'KeyS', 'down']]],
  ['touch-act', [['Jump', 'Space', 'jump'], ['Fire', 'KeyF', 'fire'], ['Long', 'ShiftLeft+Space', 'long']]],
  ['touch-extra', [['Ball', 'KeyT'], ['Fuse', 'KeyG'], ['Flip', 'KeyR'], ['Drop', 'KeyX']]],
];

const BUTTON_FOR: Record<string, string> = {
  F: 'Fire', R: 'Flip', G: 'Fuse', X: 'Drop', Space: 'Jump',
  'A/D': '◀▶', 'W/S': '▲▼', '↑/↓': '▲▼', 'Q/E': '▲▼',
  WASD: '◀▶▲▼', 'WASD/Arrows': '◀▶▲▼', 'A D / I J K L': '◀▶▲▼', 'WASD / I J K L': '◀▶▲▼',
};

/** A match prompt in touch words: "[R] rotate" names the Flip button, and a click is a tap. */
export function touchWording(prompt: string): string {
  return prompt
    .replace(/(^|· )?\[([^\]]+)\]/g, (all, start: string | undefined, key: string) => {
      const name = BUTTON_FOR[key];
      if (!name) return all;
      // a colon where the key heads its part of the prompt, none in the middle of a sentence
      return start === undefined ? name : `${start}${name}:`;
    })
    .replace(/\bhold Space\b/g, 'hold Jump')
    .replace(/\b(Left-click|Click)\b/g, 'Tap')
    .replace(/\bclick\b/g, 'tap');
}

export class TouchControls {
  private readonly root: HTMLElement;
  /** Finger holding each pressed key. */
  private readonly held = new Map<string, number>();

  constructor(
    parent: HTMLElement,
    private readonly deps: TouchControlsDeps,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'touch-controls';
    this.root.style.display = 'none';
    for (const [cluster, buttons] of CLUSTERS) {
      const group = document.createElement('div');
      group.className = cluster;
      for (const [label, code, extra] of buttons) group.appendChild(this.button(label, code, extra));
      this.root.appendChild(group);
    }
    parent.appendChild(this.root);
  }

  show(on: boolean): void {
    const display = on ? '' : 'none';
    if (this.root.style.display === display) return;
    this.root.style.display = display;
    if (!on) for (const code of [...this.held.keys()]) this.release(code);
  }

  private button(label: string, code: string, extra?: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = extra ? `touch-btn touch-${extra}` : 'touch-btn';
    button.textContent = label;
    button.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press is just a hold
    button.addEventListener('pointerdown', (e) => {
      e.preventDefault(); // no focus, no text selection
      // a second finger clicks nothing on the page, so Drop is how a charge is called off
      if (code === 'KeyX' && this.deps.cancelShot()) return;
      if (this.held.has(code)) return;
      button.setPointerCapture(e.pointerId); // the finger may slide off the button
      this.held.set(code, e.pointerId);
      for (const key of code.split('+')) this.deps.key('keydown', key);
    });
    const lift = (e: PointerEvent): void => {
      if (this.held.get(code) === e.pointerId) this.release(code);
    };
    button.addEventListener('pointerup', lift);
    button.addEventListener('lostpointercapture', lift);
    button.addEventListener('pointercancel', (e) => {
      // the touch was taken away, not lifted: a charging shot must not fire itself
      if (code === 'KeyF' && this.held.get(code) === e.pointerId) this.deps.cancelShot();
      lift(e);
    });
    return button;
  }

  private release(code: string): void {
    this.held.delete(code);
    for (const key of code.split('+').reverse()) this.deps.key('keyup', key);
  }
}
