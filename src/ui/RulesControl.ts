import {
  AMMO_CHOICES,
  HP_CHOICES,
  RULE_SETS,
  ruleSetName,
  UNLIMITED,
  type MatchRules,
} from '../sim/game/Rules';
import type { WeaponId } from '../sim/game/Types';
import { WEAPON_ORDER, WEAPONS } from '../sim/game/Weapons';
import { resolveDefaultStorage, type StorageLike } from '../storage/CustomMapStore';
import { deleteRuleSet, loadRuleSets, saveRuleSet } from '../storage/RuleSets';

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

/**
 * Starting health, weapon ammo and named rule sets. One element that is updated in place, so the
 * open weapon list and a half-typed name survive the screen redrawing around it.
 */
export class RulesControl {
  readonly root = make('div', 'setup-field rules-field');
  private readonly setSelect = make('select', 'rules-set');
  private readonly hpButtons = new Map<number, HTMLButtonElement>();
  private readonly ammoSelects = new Map<WeaponId, HTMLSelectElement>();
  private readonly summary = make('summary');
  private readonly nameInput = make('input', 'rules-name');
  private readonly deleteBtn: HTMLButtonElement;
  private rules: MatchRules = { startHp: 100, ammo: {} };
  private listed = '';

  constructor(
    private readonly onChange: (rules: MatchRules) => void,
    private readonly storage: StorageLike | null = resolveDefaultStorage(),
  ) {
    const button = (label: string, className: string, onClick: () => void): HTMLButtonElement => {
      const b = make('button', className, label);
      b.type = 'button';
      b.addEventListener('click', () => {
        b.blur();
        onClick();
      });
      return b;
    };

    this.root.appendChild(make('span', 'setup-label', 'Rules (health and ammo)'));
    this.setSelect.setAttribute('aria-label', 'Rule set');
    this.setSelect.dataset.focusKey = 'rules-set';
    this.setSelect.addEventListener('change', () => {
      const set = { ...RULE_SETS, ...loadRuleSets(this.storage) }[this.setSelect.value];
      if (set) this.change(set);
    });
    this.root.appendChild(this.setSelect);

    const health = make('div', 'pill-group');
    for (const hp of HP_CHOICES) {
      const b = button(`${hp} HP`, 'pill-btn', () => this.change({ ...this.rules, startHp: hp }));
      b.dataset.startHp = String(hp);
      this.hpButtons.set(hp, b);
      health.appendChild(b);
    }
    this.root.appendChild(health);

    const details = make('details', 'rules-weapons');
    details.appendChild(this.summary);
    const grid = make('div', 'rules-grid');
    for (const id of WEAPON_ORDER) {
      const row = make('label', 'rules-weapon');
      row.appendChild(make('span', '', WEAPONS[id].name));
      const select = make('select');
      select.dataset.weapon = id;
      select.dataset.focusKey = `rules-ammo-${id}`;
      for (const n of [null, ...AMMO_CHOICES]) {
        const option = make('option', '', n === null ? 'Usual' : n === UNLIMITED ? '∞' : String(n));
        option.value = n === null ? '' : String(n);
        select.appendChild(option);
      }
      select.addEventListener('change', () => {
        const ammo = { ...this.rules.ammo };
        if (select.value === '') delete ammo[id];
        else ammo[id] = Number(select.value);
        this.change({ ...this.rules, ammo });
      });
      this.ammoSelects.set(id, select);
      row.appendChild(select);
      grid.appendChild(row);
    }
    details.appendChild(grid);
    this.root.appendChild(details);

    const save = make('div', 'rules-save');
    this.nameInput.type = 'text';
    this.nameInput.placeholder = 'Name these rules';
    this.nameInput.maxLength = 24;
    this.nameInput.dataset.focusKey = 'rules-name';
    save.appendChild(this.nameInput);
    save.appendChild(
      button('Save set', 'pill-btn rules-save-btn', () => {
        const name = this.nameInput.value.trim();
        saveRuleSet(name, this.rules, this.storage);
        this.nameInput.value = '';
        this.nameInput.placeholder = Object.hasOwn(RULE_SETS, name) ? 'That name is built in' : 'Name these rules';
        this.set(this.rules, name);
      }),
    );
    this.deleteBtn = button('Delete set', 'pill-btn rules-delete-btn', () => {
      deleteRuleSet(this.setSelect.value, this.storage);
      this.set(this.rules);
    });
    save.appendChild(this.deleteBtn);
    this.root.appendChild(save);
  }

  /** Shows these rules without reporting a change. */
  set(rules: MatchRules, chosen = this.setSelect.value): void {
    this.rules = { startHp: rules.startHp, ammo: { ...rules.ammo } };
    const saved = loadRuleSets(this.storage);
    const names = [...Object.keys(RULE_SETS), ...Object.keys(saved)];
    if (names.join('\n') !== this.listed) {
      this.listed = names.join('\n');
      this.setSelect.textContent = '';
      for (const name of [...names, '']) {
        const option = make('option', '', name || 'Custom');
        option.value = name;
        this.setSelect.appendChild(option);
      }
    }
    const current = ruleSetName(this.rules, saved, chosen) ?? '';
    this.setSelect.value = current;
    this.deleteBtn.style.display = Object.hasOwn(saved, current) ? '' : 'none';
    for (const [hp, b] of this.hpButtons) b.classList.toggle('active', hp === rules.startHp);
    for (const [id, select] of this.ammoSelects) select.value = String(rules.ammo[id] ?? '');
    const changed = Object.keys(rules.ammo).length;
    this.summary.textContent = changed ? `Weapon ammo (${changed} changed)` : 'Weapon ammo';
  }

  private change(rules: MatchRules): void {
    this.set(rules);
    this.onChange(this.rules);
  }
}
