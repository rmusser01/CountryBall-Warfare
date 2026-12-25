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
  const panel = new PracticePanel(parent as unknown as HTMLElement, { onWind, onReset });
  const root = parent.children[0];
  return { panel, root, onWind, onReset };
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

  it('sets the wind, turns it an eighth at a time, and remembers it', () => {
    const { panel, root, onWind } = setup();
    panel.show(false);
    const strength = root.one('practice-wind');
    strength.value = '0.5';
    strength.fire('change');
    expect(onWind).toHaveBeenLastCalledWith(0.5, 0);
    root.one('practice-turn').fire('click');
    expect(onWind).toHaveBeenLastCalledWith(0.5, Math.PI / 4);
    expect(panel.wind).toEqual({ fraction: 0.5, angle: Math.PI / 4 });
  });

  it('turns the wind right round in Side View', () => {
    const { panel, root, onWind } = setup();
    panel.show(true);
    root.one('practice-turn').fire('click');
    expect(onWind).toHaveBeenLastCalledWith(0, Math.PI);
  });

  it('resets on request', () => {
    const { root, onReset } = setup();
    root.one('practice-reset').fire('click');
    expect(onReset).toHaveBeenCalledOnce();
  });
});
