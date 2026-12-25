import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PracticePanel } from '../../src/ui/PracticePanel';

class El {
  className = '';
  type = '';
  value = '';
  style: Record<string, string> = {};
  children: El[] = [];
  textContent = '';
  private on: Record<string, () => void> = {};
  appendChild(c: El) { this.children.push(c); return c; }
  setAttribute() {}
  addEventListener(type: string, fn: () => void) { this.on[type] = fn; }
  blur() {}
  fire(type: string) { this.on[type]?.(); }
  one(cls: string): El {
    const all = (e: El): El[] => [e, ...e.children.flatMap(all)];
    return all(this).find((e) => e.className.split(' ').includes(cls))!;
  }
}

beforeEach(() => vi.stubGlobal('document', { createElement: () => new El() }));
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const parent = new El();
  const onWind = vi.fn();
  const onReset = vi.fn();
  const onSwitchView = vi.fn();
  const onNewGround = vi.fn();
  const panel = new PracticePanel(parent as unknown as HTMLElement, { onWind, onReset, onSwitchView, onNewGround });
  const root = parent.children[0];
  return { panel, root, onWind, onReset, onSwitchView, onNewGround };
}

describe('practice panel', () => {
  it('is hidden until a practice range starts', () => {
    const { panel, root } = setup();
    expect(root.style.display).toBe('none');
    panel.show(false);
    expect(root.style.display).toBe('');
    panel.hide();
    expect(root.style.display).toBe('none');
  });

  it('steps the wind up, turns it an eighth at a time, and remembers it', () => {
    const { panel, root, onWind } = setup();
    panel.show(false);
    const strength = root.one('practice-wind');
    expect(strength.textContent).toBe('No wind');
    strength.fire('click');
    strength.fire('click');
    expect(strength.textContent).toBe('Medium wind');
    expect(onWind).toHaveBeenLastCalledWith(0.5, 0);
    root.one('practice-turn').fire('click');
    expect(onWind).toHaveBeenLastCalledWith(0.5, Math.PI / 4);
    expect(panel.wind).toEqual({ fraction: 0.5, angle: Math.PI / 4 });
    strength.fire('click');
    strength.fire('click'); // past the strongest, back to calm
    expect(onWind).toHaveBeenLastCalledWith(0, Math.PI / 4);
  });

  it('turns the wind right round in Side View', () => {
    const { panel, root, onWind } = setup();
    panel.show(true);
    root.one('practice-turn').fire('click');
    expect(onWind).toHaveBeenLastCalledWith(0, Math.PI);
  });

  it('switches view, naming the one you would go to, and rolls new ground', () => {
    const { panel, root, onSwitchView, onNewGround } = setup();
    panel.show(true);
    expect(root.one('practice-view').textContent).toBe('Switch to 3D');
    panel.show(false);
    expect(root.one('practice-view').textContent).toBe('Switch to Side View');
    root.one('practice-view').fire('click');
    root.one('practice-ground').fire('click');
    expect(onSwitchView).toHaveBeenCalledOnce();
    expect(onNewGround).toHaveBeenCalledOnce();
  });

  it('resets on request', () => {
    const { root, onReset } = setup();
    root.one('practice-reset').fire('click');
    expect(onReset).toHaveBeenCalledOnce();
  });
});
