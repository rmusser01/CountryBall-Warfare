import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RulesControl } from '../../src/ui/RulesControl';
import { RULE_SETS, UNLIMITED } from '../../src/sim/game/Rules';

class El {
  className = '';
  type = '';
  value = '';
  placeholder = '';
  open = false;
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  children: El[] = [];
  private text = '';
  private on: Record<string, () => void> = {};
  classList = { toggle: (c: string, v: boolean) => void (this.dataset[`cls-${c}`] = String(v)) };
  constructor(readonly tag: string) {}
  set textContent(v: string) { this.text = v; this.children = []; }
  get textContent(): string { return this.text; }
  appendChild(c: El) { this.children.push(c); return c; }
  setAttribute() {}
  addEventListener(type: string, fn: () => void) { this.on[type] = fn; }
  blur() {}
  fire(type: string) { this.on[type]?.(); }
  all(test: (e: El) => boolean): El[] {
    return [...(test(this) ? [this] : []), ...this.children.flatMap((c) => c.all(test))];
  }
  one(cls: string): El { return this.all((e) => e.className.split(' ').includes(cls))[0]; }
}

beforeEach(() => vi.stubGlobal('document', { createElement: (tag: string) => new El(tag) }));
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  const onChange = vi.fn();
  const control = new RulesControl(onChange, storage);
  control.set({ startHp: 100, ammo: {} });
  const root = control.root as unknown as El;
  const sets = root.one('rules-set');
  const ammo = (id: string) => root.all((e) => e.dataset.weapon === id)[0];
  const pick = (el: El, value: string) => {
    el.value = value;
    el.fire('change');
  };
  const options = () => sets.children.map((o) => o.value);
  return { control, onChange, root, sets, ammo, pick, options };
}

describe('rules control', () => {
  it('shows the standard rules and applies a built-in set', () => {
    const { onChange, sets, pick } = setup();
    expect(sets.value).toBe('Standard');
    pick(sets, 'Quick fight');
    expect(onChange).toHaveBeenLastCalledWith(RULE_SETS['Quick fight']);
  });

  it('changes health and one weapon at a time', () => {
    const { onChange, root, sets, ammo, pick } = setup();
    root.all((e) => e.dataset.startHp === '200')[0].fire('click');
    expect(onChange).toHaveBeenLastCalledWith({ startHp: 200, ammo: {} });
    pick(ammo('bazooka'), String(UNLIMITED));
    pick(ammo('mine'), '5');
    expect(onChange).toHaveBeenLastCalledWith({ startHp: 200, ammo: { bazooka: UNLIMITED, mine: 5 } });
    expect(sets.value).toBe(''); // your own mix
    pick(ammo('bazooka'), ''); // back to usual
    expect(onChange).toHaveBeenLastCalledWith({ startHp: 200, ammo: { mine: 5 } });
  });

  it('saves your own set under a name, and deletes it', () => {
    const { control, root, sets, options } = setup();
    control.set({ startHp: 25, ammo: { mine: 5 } });
    root.one('rules-name').value = '  Minefield ';
    root.one('rules-save-btn').fire('click');
    expect(options()).toContain('Minefield');
    expect(sets.value).toBe('Minefield');
    expect(root.one('rules-delete-btn').style.display).toBe('');
    root.one('rules-delete-btn').fire('click');
    expect(options()).not.toContain('Minefield');
    expect(sets.value).toBe('');
  });
});
