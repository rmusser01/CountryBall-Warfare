import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPhrasesMuted, PhraseMenu } from '../../src/ui/PhraseMenu';
import { PHRASES } from '../../src/net/Phrases';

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

function setup() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  const parent = new El();
  const say = vi.fn();
  const menu = new PhraseMenu(parent as unknown as HTMLElement, say, storage);
  const [toggle, list] = parent.children[0].children;
  return { menu, say, storage, toggle, list };
}

describe('phrase menu', () => {
  it('opens a short list and sends the one you pick', () => {
    const { say, toggle, list } = setup();
    expect(list.style.display).toBe('none');
    toggle.press();
    expect(list.style.display).toBe('flex');
    list.children[2].press();
    expect(say).toHaveBeenCalledWith(2);
    expect(list.style.display).toBe('none');
  });

  it('takes number keys only while open', () => {
    const { menu, say } = setup();
    expect(menu.pick(1)).toBe(false);
    menu.toggle();
    expect(menu.pick(PHRASES.length + 1)).toBe(false);
    expect(menu.pick(1)).toBe(true);
    expect(say).toHaveBeenCalledWith(0);
    expect(menu.close()).toBe(false);
  });

  it('remembers that phrases are muted', () => {
    const { storage, list } = setup();
    const mute = list.children[PHRASES.length];
    expect(loadPhrasesMuted(storage)).toBe(false);
    mute.press();
    expect(loadPhrasesMuted(storage)).toBe(true);
    expect(mute.textContent).toMatch(/Unmute/);
  });
});

describe('phrase menu between turns and matches', () => {
  it('cannot be opened once you are no longer online', () => {
    const { menu, say, list } = setup();
    menu.sync(true, 3);
    menu.toggle();
    menu.sync(false, 1); // a local match now
    expect(list.style.display).toBe('none');
    menu.toggle();
    expect(menu.pick(2)).toBe(false); // 2 must pick a weapon
    expect(say).not.toHaveBeenCalled();
  });

  it('shuts when the turn changes, so number keys pick weapons again', () => {
    const { menu } = setup();
    menu.sync(true, 3);
    menu.toggle();
    menu.sync(true, 3);
    expect(menu.pick(1)).toBe(true);
    menu.toggle();
    menu.sync(true, 4);
    expect(menu.pick(1)).toBe(false);
  });
});

