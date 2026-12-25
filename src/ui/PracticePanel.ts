export interface PracticeWind {
  /** 0 is calm, 1 the strongest wind there is. */
  fraction: number;
  /** Where it blows, radians from +x. */
  angle: number;
}

export interface PracticePanelCallbacks {
  onWind: (fraction: number, angle: number) => void;
  onReset: () => void;
  /** Same ground, the other view. */
  onSwitchView: () => void;
  onNewGround: () => void;
}

/** The practice range's own controls: set the wind, or put everything back. */
export class PracticePanel {
  private readonly root = document.createElement('div');
  /** Outlives a reset, so the wind you set comes back with the range. */
  readonly wind: PracticeWind = { fraction: 0, angle: 0 };
  private turnStep = Math.PI / 4;
  private viewButton!: HTMLButtonElement;

  constructor(parent: HTMLElement, callbacks: PracticePanelCallbacks) {
    this.root.className = 'practice-panel hud-interactive';
    this.root.style.display = 'none';

    const select = document.createElement('select');
    select.className = 'practice-wind';
    select.setAttribute('aria-label', 'Wind strength');
    for (const [label, fraction] of [['No wind', 0], ['Light wind', 0.25], ['Medium wind', 0.5], ['Strong wind', 1]] as const) {
      const option = document.createElement('option');
      option.value = String(fraction);
      option.textContent = label;
      select.appendChild(option);
    }
    select.value = '0';
    select.addEventListener('change', () => {
      this.wind.fraction = Number(select.value);
      select.blur(); // or Space and the arrows would drive the list instead of the ball
      callbacks.onWind(this.wind.fraction, this.wind.angle);
    });

    const button = (className: string, label: string, onClick: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn btn-sm ${className}`;
      b.textContent = label;
      b.addEventListener('click', () => {
        b.blur();
        onClick();
      });
      return b;
    };

    this.root.appendChild(select);
    this.root.appendChild(button('practice-turn', 'Turn wind', () => {
      this.wind.angle = (this.wind.angle + this.turnStep) % (Math.PI * 2);
      callbacks.onWind(this.wind.fraction, this.wind.angle);
    }));
    this.root.appendChild(button('practice-reset', 'Reset range', () => callbacks.onReset()));
    this.root.appendChild(button('practice-ground', 'New ground', () => callbacks.onNewGround()));
    this.viewButton = button('practice-view', 'Switch to 3D', () => callbacks.onSwitchView());
    this.root.appendChild(this.viewButton);
    parent.appendChild(this.root);
  }

  /** Side View wind only blows left or right. */
  show(side: boolean): void {
    this.turnStep = side ? Math.PI : Math.PI / 4;
    this.viewButton.textContent = side ? 'Switch to 3D' : 'Switch to Side View';
    this.root.style.display = '';
  }

  hide(): void {
    this.root.style.display = 'none';
  }
}
