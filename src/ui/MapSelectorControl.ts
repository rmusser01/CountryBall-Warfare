import { getMiniFlagDataUrl } from '../render/FlagCanvas';
import {
  COUNTRY_MAP_IDS,
  PROCEDURAL_PRESETS,
  type BiomeId,
  type CountryMapConfig,
  type CountryMapId,
  type IslandPreset,
  type ProceduralPreset,
} from '../sim/game/Types';
import { getCountryShapeDef, isCountryMapId } from '../sim/voxel/CountryShapes';

export type MapSelectorMode = 'procedural' | 'single' | 'mix';

export const PROCEDURAL_PRESET_OPTIONS: ReadonlyArray<{
  id: ProceduralPreset;
  label: string;
}> = [
  { id: 'shattered_archipelago', label: 'Archipelago' },
  { id: 'fjord_strait', label: 'Fjord Strait' },
  { id: 'alpine_ridge', label: 'Alpine Ridge' },
  { id: 'canyon_mesa', label: 'Canyon Mesa' },
  { id: 'peninsula_bay', label: 'Peninsula Bay' },
];

const PROCEDURAL_LABEL_MAP = new Map<ProceduralPreset, string>(
  PROCEDURAL_PRESET_OPTIONS.map((opt) => [opt.id, opt.label]),
);

const PROCEDURAL_PRESET_SET = new Set<string>(PROCEDURAL_PRESETS);

function isProceduralPreset(value: string): value is ProceduralPreset {
  return PROCEDURAL_PRESET_SET.has(value);
}

export interface MapSelectionChange {
  preset: IslandPreset;
  countryMap?: CountryMapConfig;
  suggestedBiome?: BiomeId;
}

export interface MapSelectorOptions {
  compact?: boolean;
  allowTeamCountries?: boolean;
  getTeamCount?: () => number;
  onChange: (change: MapSelectionChange) => void;
}

function blurTarget(e: Event): void {
  const el = e.currentTarget as HTMLElement | null;
  if (el && typeof el.blur === 'function') {
    el.blur();
  }
}

function safeMiniFlagUrl(countryId: CountryMapId): string {
  try {
    return getMiniFlagDataUrl(countryId);
  } catch {
    return '';
  }
}

function countryDisplayName(id: CountryMapId): string {
  return getCountryShapeDef(id).name;
}

function pickRandomDistinctCountries(count: number): CountryMapId[] {
  const pool = [...COUNTRY_MAP_IDS];
  const n = Math.min(pool.length, Math.max(1, count));
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(Math.random() * (pool.length - i));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, n);
}

/**
 * Formats a concise, human-readable map summary for Lobby guest cards,
 * Editor status toasts, and match headers.
 */
export function formatMapSummary(
  preset: IslandPreset,
  countryMap?: CountryMapConfig,
  resolvedCountries?: readonly CountryMapId[],
): string {
  if (preset !== 'country') {
    return PROCEDURAL_LABEL_MAP.get(preset) ?? preset;
  }

  const layout = countryMap?.layout ?? 'single';
  const effectiveIds: CountryMapId[] = countryMap?.useTeamCountries
    ? (resolvedCountries ?? []).filter(isCountryMapId)
    : resolvedCountries && resolvedCountries.length > 0
      ? resolvedCountries.filter(isCountryMapId)
      : (countryMap?.countries ?? []).filter(isCountryMapId);

  if (layout === 'single') {
    const first = effectiveIds[0];
    return first ? `Country: ${countryDisplayName(first)}` : 'Country Map';
  }

  const layoutLabel = layout === 'joined' ? 'Joined' : 'Islands';
  const joinedNames = effectiveIds.map(countryDisplayName).join(' + ');

  if (countryMap?.useTeamCountries) {
    return joinedNames
      ? `Team Countries (${layoutLabel}): ${joinedNames}`
      : `Team Countries (${layoutLabel})`;
  }

  return joinedNames ? `${joinedNames} (${layoutLabel})` : `Country Mix (${layoutLabel})`;
}

/**
 * Shared pure-DOM map selector component supporting Procedural landforms,
 * Single Country maps, and 2–4 Country Mix maps (Islands / Joined / Team Countries).
 *
 * Strictly `.textContent`-only (zero `innerHTML`) and compatible with the
 * minimal Node fake-DOM test harness.
 */
export class MapSelectorControl {
  readonly root: HTMLDivElement;

  private readonly compact: boolean;
  private readonly allowTeamCountries: boolean;
  private readonly getTeamCount?: () => number;
  private readonly onChange: (change: MapSelectionChange) => void;

  private mode: MapSelectorMode = 'procedural';
  private lastProceduralPreset: ProceduralPreset = 'shattered_archipelago';
  private singleCountry: CountryMapId = 'italy';
  private mixLayout: 'islands' | 'joined' = 'islands';
  private mixCountries: CountryMapId[] = ['poland', 'germany'];
  private useTeamCountries = false;
  private resolvedTeamCountries: CountryMapId[] = [];
  private disabled = false;
  private singleTrayOpen = false;
  private mixPickerOpen = false;

  // Persistent DOM references
  private readonly modeButtons = new Map<MapSelectorMode, HTMLButtonElement>();
  private readonly presetButtons = new Map<ProceduralPreset, HTMLButtonElement>();
  private readonly countryChipButtons = new Map<CountryMapId, HTMLButtonElement>();
  private readonly mixLayoutButtons = new Map<'islands' | 'joined', HTMLButtonElement>();

  private readonly proceduralPanelEl: HTMLDivElement;
  private readonly singlePanelEl: HTMLDivElement;
  private readonly mixPanelEl: HTMLDivElement;

  private readonly singleActiveFlagEl: HTMLImageElement;
  private readonly singleActiveNameEl: HTMLSpanElement;
  private readonly singleRandomBtn: HTMLButtonElement;
  private readonly singleTrayToggleBtn: HTMLButtonElement | null;
  private readonly singlePickerSlotEl: HTMLDivElement;

  private readonly randomMixBtn: HTMLButtonElement;
  private readonly teamCountriesCheckbox: HTMLInputElement | null;
  private readonly mixChipsEl: HTMLDivElement;
  private readonly mixPickerSlotEl: HTMLDivElement;

  private readonly countryGridEl: HTMLDivElement;

  constructor(options: MapSelectorOptions) {
    this.compact = Boolean(options.compact);
    this.allowTeamCountries = this.compact ? false : Boolean(options.allowTeamCountries);
    this.getTeamCount = options.getTeamCount;
    this.onChange = options.onChange;

    this.root = document.createElement('div');
    this.root.className = this.compact
      ? 'map-selector map-selector-compact'
      : 'map-selector';

    // 1. 3-way Mode Bar
    const modeBar = document.createElement('div');
    modeBar.className = 'map-mode-bar pill-group';
    const modes: ReadonlyArray<{ id: MapSelectorMode; label: string }> = [
      { id: 'procedural', label: 'Procedural' },
      { id: 'single', label: 'Single Country' },
      { id: 'mix', label: 'Country Mix' },
    ];
    for (const entry of modes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.dataset.mapMode = entry.id;
      btn.textContent = entry.label;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.disabled || this.mode === entry.id) return;
        this.mode = entry.id;
        if (entry.id !== 'mix') {
          this.mixPickerOpen = false;
        }
        this.syncDom();
        this.emitChange();
      });
      this.modeButtons.set(entry.id, btn);
      modeBar.appendChild(btn);
    }
    this.root.appendChild(modeBar);

    // 2. Shared 25-country chip grid (moved cleanly between Single and Mix picker slots)
    this.countryGridEl = document.createElement('div');
    this.countryGridEl.className = 'country-chip-grid';
    for (const id of COUNTRY_MAP_IDS) {
      const def = getCountryShapeDef(id);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'country-chip';
      chip.dataset.countryId = id;
      chip.title = def.name;

      const flag = document.createElement('img');
      flag.className = 'country-chip-flag';
      flag.src = safeMiniFlagUrl(id);
      flag.alt = def.name;

      const label = document.createElement('span');
      label.className = 'country-chip-name';
      label.textContent = def.name;

      chip.appendChild(flag);
      chip.appendChild(label);
      chip.addEventListener('click', (e) => {
        blurTarget(e);
        this.handleCountryChipClick(id);
      });

      this.countryChipButtons.set(id, chip);
      this.countryGridEl.appendChild(chip);
    }

    // 3. Procedural Panel
    this.proceduralPanelEl = document.createElement('div');
    this.proceduralPanelEl.className = 'map-preset-grid pill-group';
    for (const opt of PROCEDURAL_PRESET_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.dataset.preset = opt.id;
      btn.textContent = opt.label;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.disabled) return;
        if (this.mode === 'procedural' && this.lastProceduralPreset === opt.id) return;
        this.mode = 'procedural';
        this.lastProceduralPreset = opt.id;
        this.syncDom();
        this.emitChange();
      });
      this.presetButtons.set(opt.id, btn);
      this.proceduralPanelEl.appendChild(btn);
    }
    this.root.appendChild(this.proceduralPanelEl);

    // 4. Single Country Panel
    this.singlePanelEl = document.createElement('div');
    this.singlePanelEl.className = 'map-single-panel';

    const activeRow = document.createElement('div');
    activeRow.className = 'country-active-row';

    const activePill = document.createElement('div');
    activePill.className = 'country-active-pill';

    this.singleActiveFlagEl = document.createElement('img');
    this.singleActiveFlagEl.className = 'country-chip-flag';

    this.singleActiveNameEl = document.createElement('span');
    this.singleActiveNameEl.className = 'country-active-name';

    activePill.appendChild(this.singleActiveFlagEl);
    activePill.appendChild(this.singleActiveNameEl);
    activeRow.appendChild(activePill);

    const activeActions = document.createElement('div');
    activeActions.className = 'country-active-actions';

    if (this.compact) {
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn btn-sm country-tray-toggle';
      toggleBtn.dataset.mapAction = 'toggle-country-tray';
      toggleBtn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.disabled) return;
        this.singleTrayOpen = !this.singleTrayOpen;
        this.syncDom();
      });
      this.singleTrayToggleBtn = toggleBtn;
      activeActions.appendChild(toggleBtn);
    } else {
      this.singleTrayToggleBtn = null;
    }

    this.singleRandomBtn = document.createElement('button');
    this.singleRandomBtn.type = 'button';
    this.singleRandomBtn.className = 'btn btn-sm country-random-btn';
    this.singleRandomBtn.dataset.mapAction = 'random-single';
    this.singleRandomBtn.title = 'Pick a random country';
    this.singleRandomBtn.textContent = this.compact ? '🎲' : '🎲 Random';
    this.singleRandomBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (this.disabled) return;
      const candidates = COUNTRY_MAP_IDS.filter((id) => id !== this.singleCountry);
      const pool = candidates.length > 0 ? candidates : COUNTRY_MAP_IDS;
      this.singleCountry = pool[Math.floor(Math.random() * pool.length)];
      this.mode = 'single';
      this.syncDom();
      this.emitChange();
    });
    activeActions.appendChild(this.singleRandomBtn);

    activeRow.appendChild(activeActions);
    this.singlePanelEl.appendChild(activeRow);

    this.singlePickerSlotEl = document.createElement('div');
    this.singlePickerSlotEl.className = 'country-picker-slot';
    this.singlePickerSlotEl.appendChild(this.countryGridEl);
    this.singlePanelEl.appendChild(this.singlePickerSlotEl);

    this.root.appendChild(this.singlePanelEl);

    // 5. Country Mix Panel
    this.mixPanelEl = document.createElement('div');
    this.mixPanelEl.className = 'map-mix-panel';

    const mixBar = document.createElement('div');
    mixBar.className = 'country-mix-bar';

    const layoutGroup = document.createElement('div');
    layoutGroup.className = 'pill-group';
    const layouts: ReadonlyArray<{ id: 'islands' | 'joined'; label: string }> = [
      { id: 'islands', label: 'Islands' },
      { id: 'joined', label: 'Joined' },
    ];
    for (const entry of layouts) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.dataset.countryLayout = entry.id;
      btn.textContent = entry.label;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.disabled || this.mixLayout === entry.id) return;
        this.mixLayout = entry.id;
        this.mode = 'mix';
        this.syncDom();
        this.emitChange();
      });
      this.mixLayoutButtons.set(entry.id, btn);
      layoutGroup.appendChild(btn);
    }
    mixBar.appendChild(layoutGroup);

    this.randomMixBtn = document.createElement('button');
    this.randomMixBtn.type = 'button';
    this.randomMixBtn.className = 'btn btn-sm country-random-btn';
    this.randomMixBtn.dataset.mapAction = 'random-mix';
    this.randomMixBtn.title = 'Roll a random mix of countries';
    this.randomMixBtn.textContent = this.compact ? '🎲 Mix' : '🎲 Random Mix';
    this.randomMixBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.handleRandomMixClick();
    });
    mixBar.appendChild(this.randomMixBtn);
    this.mixPanelEl.appendChild(mixBar);

    if (this.allowTeamCountries) {
      const teamRow = document.createElement('label');
      teamRow.className = 'country-team-toggle';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'toggle-switch country-team-checkbox';
      cb.dataset.mapAction = 'team-countries';
      cb.addEventListener('change', () => {
        if (this.disabled) {
          cb.checked = this.useTeamCountries;
          return;
        }
        this.useTeamCountries = cb.checked;
        if (this.useTeamCountries) {
          this.mixPickerOpen = false;
        }
        this.mode = 'mix';
        this.syncDom();
        this.emitChange();
      });
      this.teamCountriesCheckbox = cb;

      const labelSpan = document.createElement('span');
      labelSpan.className = 'country-team-toggle-label';
      labelSpan.textContent = 'Match Team Countries';

      teamRow.appendChild(cb);
      teamRow.appendChild(labelSpan);
      this.mixPanelEl.appendChild(teamRow);
    } else {
      this.teamCountriesCheckbox = null;
    }

    this.mixChipsEl = document.createElement('div');
    this.mixChipsEl.className = 'country-mix-chips';
    this.mixPanelEl.appendChild(this.mixChipsEl);

    this.mixPickerSlotEl = document.createElement('div');
    this.mixPickerSlotEl.className = 'country-picker-slot';
    this.mixPanelEl.appendChild(this.mixPickerSlotEl);

    this.root.appendChild(this.mixPanelEl);

    this.syncDom();
  }

  /**
   * Synchronizes the control UI to external state without triggering `onChange`.
   */
  setState(
    preset: IslandPreset,
    countryMap?: CountryMapConfig,
    resolvedTeamCountries?: readonly CountryMapId[],
  ): void {
    if (resolvedTeamCountries !== undefined) {
      this.resolvedTeamCountries = resolvedTeamCountries.filter(isCountryMapId);
    }

    if (countryMap) {
      if (countryMap.layout === 'single') {
        const first = countryMap.countries[0];
        if (first && isCountryMapId(first)) {
          this.singleCountry = first;
        }
      } else {
        this.mixLayout = countryMap.layout === 'joined' ? 'joined' : 'islands';
        this.useTeamCountries =
          this.allowTeamCountries && Boolean(countryMap.useTeamCountries);
        const valid = countryMap.countries.filter(isCountryMapId).slice(0, 4);
        if (valid.length >= 2) {
          this.mixCountries = valid;
        }
      }
    }

    if (preset === 'country') {
      if (
        countryMap &&
        (countryMap.layout === 'islands' || countryMap.layout === 'joined')
      ) {
        this.mode = 'mix';
      } else {
        this.mode = 'single';
      }
    } else if (isProceduralPreset(preset)) {
      this.mode = 'procedural';
      this.lastProceduralPreset = preset;
    }

    if (this.mode !== 'mix' || this.useTeamCountries || this.mixCountries.length >= 4) {
      this.mixPickerOpen = false;
    }

    this.syncDom();
  }

  /**
   * Updates the read-only team country chips displayed when `Match Team Countries` is active.
   */
  setResolvedTeamCountries(countries: readonly CountryMapId[]): void {
    this.resolvedTeamCountries = countries.filter(isCountryMapId);
    if (this.mode === 'mix' && this.useTeamCountries) {
      this.renderMixChips();
    }
  }

  /**
   * Propagates disabled state across every interactive button and input in the control.
   */
  setDisabled(disabled: boolean): void {
    this.disabled = disabled;
    this.root.classList.toggle('is-disabled', disabled);
    this.syncDisabledState();
  }

  /**
   * Returns a cloned snapshot of the active selection.
   */
  getState(): { preset: IslandPreset; countryMap?: CountryMapConfig } {
    if (this.mode === 'procedural') {
      return { preset: this.lastProceduralPreset };
    }
    if (this.mode === 'single') {
      return {
        preset: 'country',
        countryMap: {
          layout: 'single',
          countries: [this.singleCountry],
        },
      };
    }
    if (this.allowTeamCountries && this.useTeamCountries) {
      return {
        preset: 'country',
        countryMap: {
          layout: this.mixLayout,
          countries: [...this.mixCountries],
          useTeamCountries: true,
        },
      };
    }
    return {
      preset: 'country',
      countryMap: {
        layout: this.mixLayout,
        countries: [...this.mixCountries],
      },
    };
  }

  private handleCountryChipClick(id: CountryMapId): void {
    if (this.disabled) return;
    if (this.mode === 'mix') {
      if (this.useTeamCountries || this.mixCountries.length >= 4) return;
      this.mixCountries.push(id);
      if (this.mixCountries.length >= 4) {
        this.mixPickerOpen = false;
      }
      this.syncDom();
      this.emitChange();
      return;
    }

    this.mode = 'single';
    this.singleCountry = id;
    if (this.compact) {
      this.singleTrayOpen = false;
    }
    this.syncDom();
    this.emitChange();
  }

  private handleRandomMixClick(): void {
    if (this.disabled) return;
    if (this.useTeamCountries) {
      this.useTeamCountries = false;
    }
    this.mixPickerOpen = false;

    const targetCount = this.allowTeamCountries
      ? Math.max(2, Math.min(4, Math.floor(this.getTeamCount ? this.getTeamCount() : 2)))
      : 2 + Math.floor(Math.random() * 2);

    this.mixCountries = pickRandomDistinctCountries(targetCount);
    this.mode = 'mix';
    this.syncDom();
    this.emitChange();
  }

  private emitChange(): void {
    const state = this.getState();
    const change: MapSelectionChange = {
      preset: state.preset,
      ...(state.countryMap ? { countryMap: state.countryMap } : {}),
      ...(this.mode === 'single'
        ? { suggestedBiome: getCountryShapeDef(this.singleCountry).defaultBiome }
        : {}),
    };
    this.onChange(change);
  }

  private syncDom(): void {
    // Mode bar active state
    for (const [modeId, btn] of this.modeButtons) {
      btn.classList.toggle('active', this.mode === modeId);
    }

    // Panel visibility
    this.proceduralPanelEl.style.display = this.mode === 'procedural' ? '' : 'none';
    this.singlePanelEl.style.display = this.mode === 'single' ? '' : 'none';
    this.mixPanelEl.style.display = this.mode === 'mix' ? '' : 'none';

    // Procedural preset highlight
    for (const [presetId, btn] of this.presetButtons) {
      btn.classList.toggle('active', this.lastProceduralPreset === presetId);
    }

    // Single Country active pill & tray
    const singleDef = getCountryShapeDef(this.singleCountry);
    this.singleActiveFlagEl.src = safeMiniFlagUrl(this.singleCountry);
    this.singleActiveFlagEl.alt = singleDef.name;
    this.singleActiveNameEl.textContent = singleDef.name;

    if (this.singleTrayToggleBtn) {
      this.singleTrayToggleBtn.textContent = this.singleTrayOpen ? 'Hide ▴' : 'Pick ▾';
    }

    // Move shared 25-country grid into the active mode's picker slot
    const desiredSlot =
      this.mode === 'mix' ? this.mixPickerSlotEl : this.singlePickerSlotEl;
    if (this.countryGridEl.parentNode !== desiredSlot) {
      if (this.countryGridEl.parentNode) {
        this.countryGridEl.parentNode.removeChild(this.countryGridEl);
      }
      desiredSlot.appendChild(this.countryGridEl);
    }

    this.singlePickerSlotEl.style.display =
      !this.compact || this.singleTrayOpen ? '' : 'none';
    this.mixPickerSlotEl.style.display =
      this.mode === 'mix' && !this.useTeamCountries && this.mixPickerOpen ? '' : 'none';

    // Highlight country chips for active mode
    for (const [id, chip] of this.countryChipButtons) {
      const active =
        this.mode === 'mix'
          ? !this.useTeamCountries && this.mixCountries.includes(id)
          : id === this.singleCountry;
      chip.classList.toggle('active', active);
    }

    // Country Mix layout pills & team toggle
    for (const [layoutId, btn] of this.mixLayoutButtons) {
      btn.classList.toggle('active', this.mixLayout === layoutId);
    }
    if (this.teamCountriesCheckbox) {
      this.teamCountriesCheckbox.checked = this.useTeamCountries;
    }

    this.renderMixChips();
    this.syncDisabledState();
  }

  private renderMixChips(): void {
    this.mixChipsEl.textContent = '';

    if (this.allowTeamCountries && this.useTeamCountries) {
      if (this.resolvedTeamCountries.length === 0) {
        const hint = document.createElement('span');
        hint.className = 'country-mix-hint';
        hint.textContent = 'Auto-matched to teams';
        this.mixChipsEl.appendChild(hint);
        return;
      }

      for (const id of this.resolvedTeamCountries) {
        const name = countryDisplayName(id);
        const chip = document.createElement('span');
        chip.className = 'country-mix-chip readonly';
        chip.dataset.teamCountry = id;

        const flag = document.createElement('img');
        flag.className = 'country-chip-flag';
        flag.src = safeMiniFlagUrl(id);
        flag.alt = name;

        const label = document.createElement('span');
        label.className = 'country-mix-name';
        label.textContent = name;

        chip.appendChild(flag);
        chip.appendChild(label);
        this.mixChipsEl.appendChild(chip);
      }
      return;
    }

    const canRemove = this.mixCountries.length > 2;
    for (let i = 0; i < this.mixCountries.length; i++) {
      const id = this.mixCountries[i];
      const name = countryDisplayName(id);

      const chip = document.createElement('span');
      chip.className = 'country-mix-chip';
      chip.dataset.mixCountry = id;
      chip.dataset.mixSlot = String(i);

      const flag = document.createElement('img');
      flag.className = 'country-chip-flag';
      flag.src = safeMiniFlagUrl(id);
      flag.alt = name;

      const label = document.createElement('span');
      label.className = 'country-mix-name';
      label.textContent = name;

      chip.appendChild(flag);
      chip.appendChild(label);

      if (canRemove) {
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'country-mix-remove';
        removeBtn.dataset.mapAction = 'remove-country';
        removeBtn.dataset.mixIndex = String(i);
        removeBtn.title = `Remove ${name}`;
        removeBtn.textContent = '×';
        removeBtn.disabled = this.disabled;
        const removeIndex = i;
        removeBtn.addEventListener('click', (e) => {
          blurTarget(e);
          if (this.disabled || this.useTeamCountries || this.mixCountries.length <= 2) {
            return;
          }
          this.mixCountries.splice(removeIndex, 1);
          this.syncDom();
          this.emitChange();
        });
        chip.appendChild(removeBtn);
      }

      this.mixChipsEl.appendChild(chip);
    }

    if (this.mixCountries.length < 4) {
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'roster-add-toggle country-mix-add';
      addBtn.dataset.mapAction = 'add-country';
      addBtn.textContent = this.mixPickerOpen ? 'Done' : '+ Add';
      addBtn.disabled = this.disabled;
      addBtn.addEventListener('click', (e) => {
        blurTarget(e);
        if (this.disabled || this.useTeamCountries || this.mixCountries.length >= 4) {
          return;
        }
        this.mixPickerOpen = !this.mixPickerOpen;
        this.syncDom();
      });
      this.mixChipsEl.appendChild(addBtn);
    }
  }

  private syncDisabledState(): void {
    for (const btn of this.modeButtons.values()) {
      btn.disabled = this.disabled;
    }
    for (const btn of this.presetButtons.values()) {
      btn.disabled = this.disabled;
    }
    for (const chip of this.countryChipButtons.values()) {
      chip.disabled = this.disabled;
    }
    for (const btn of this.mixLayoutButtons.values()) {
      btn.disabled = this.disabled;
    }

    this.singleRandomBtn.disabled = this.disabled;
    if (this.singleTrayToggleBtn) {
      this.singleTrayToggleBtn.disabled = this.disabled;
    }
    this.randomMixBtn.disabled = this.disabled;
    if (this.teamCountriesCheckbox) {
      this.teamCountriesCheckbox.disabled = this.disabled;
    }

    // Re-sync dynamic buttons inside mixChipsEl (remove buttons & + Add)
    const walkDisable = (node: Element): void => {
      if (node.tagName === 'BUTTON') {
        (node as HTMLButtonElement).disabled = this.disabled;
      } else if (node.tagName === 'INPUT') {
        (node as HTMLInputElement).disabled = this.disabled;
      }
      const children = node.children;
      for (let i = 0; i < children.length; i++) {
        walkDisable(children[i]);
      }
    };
    walkDisable(this.mixChipsEl);
  }
}
