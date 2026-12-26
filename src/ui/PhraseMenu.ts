import { PHRASES } from '../net/Phrases';
import { resolveDefaultStorage, type StorageLike } from '../storage/CustomMapStore';

export const PHRASES_MUTED_KEY = 'cbw:phrases-muted:v1';

export function loadPhrasesMuted(storage: StorageLike | null = resolveDefaultStorage()): boolean {
  try {
    return storage?.getItem(PHRASES_MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

/** The "say something" button and its short list, for online matches. */
export class PhraseMenu {
  readonly root: HTMLDivElement;
  private readonly list: HTMLDivElement;
  private open = false;
  private turn = -1;

  constructor(
    parent: HTMLElement,
    private readonly say: (index: number) => void,
    private readonly storage: StorageLike | null = resolveDefaultStorage(),
  ) {
    this.root = document.createElement('div');
    this.root.className = 'phrase-menu hud-interactive';
    const button = (label: string, className: string, onClick: () => void): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = className;
      b.textContent = label;
      b.addEventListener('click', () => {
        b.blur(); // Space must go on jumping, not press this again
        onClick();
      });
      return b;
    };

    const toggle = button('💬 Say', 'phrase-toggle', () => this.toggle());
    toggle.title = 'Say something [P]';
    this.root.appendChild(toggle);
    this.list = document.createElement('div');
    this.list.className = 'phrase-list';
    PHRASES.forEach((phrase, i) => {
      this.list.appendChild(button(`${i + 1}  ${phrase}`, 'phrase-item', () => this.choose(i)));
    });
    const muteLabel = (): string => (loadPhrasesMuted(this.storage) ? 'Unmute others' : 'Mute others');
    const mute = button(muteLabel(), 'phrase-item phrase-mute', () => {
      try {
        this.storage?.setItem(PHRASES_MUTED_KEY, loadPhrasesMuted(this.storage) ? '0' : '1');
      } catch {
        // Best-effort.
      }
      mute.textContent = muteLabel();
    });
    this.list.appendChild(mute);
    this.list.style.display = 'none';
    this.root.appendChild(this.list);
    parent.appendChild(this.root);
  }

  /** Call each frame: the menu is for online matches, and a new turn shuts it. */
  sync(online: boolean, turn: number): void {
    this.root.style.display = online ? '' : 'none';
    if (!online || turn !== this.turn) this.close();
    this.turn = turn;
  }

  toggle(): void {
    if (this.root.style.display !== 'none') this.setOpen(!this.open);
  }

  /** Closes the list; false if it was not open. */
  close(): boolean {
    const was = this.open;
    this.setOpen(false);
    return was;
  }

  /** A number key: picks that phrase if the list is open. */
  pick(number: number): boolean {
    if (!this.open || number < 1 || number > PHRASES.length) return false;
    this.choose(number - 1);
    return true;
  }

  private choose(index: number): void {
    this.setOpen(false);
    this.say(index);
  }

  private setOpen(open: boolean): void {
    this.open = open;
    this.list.style.display = open ? 'flex' : 'none';
  }
}
