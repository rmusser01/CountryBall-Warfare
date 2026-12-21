import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COUNTRY_MAP_IDS,
  PROCEDURAL_PRESETS,
  type CountryMapId,
} from '../../src/sim/game/Types';
import { getCountryShapeDef } from '../../src/sim/voxel/CountryShapes';
import {
  MapSelectorControl,
  PROCEDURAL_PRESET_OPTIONS,
  formatMapSummary,
  type MapSelectionChange,
} from '../../src/ui/MapSelectorControl';

class FakeClassList {
  private readonly set = new Set<string>();

  constructor(private readonly sync: (value: string) => void) {}

  setFromString(value: string): void {
    this.set.clear();
    for (const part of value.split(/\s+/)) {
      if (part) this.set.add(part);
    }
  }

  add(...tokens: string[]): void {
    for (const t of tokens) {
      if (t) this.set.add(t);
    }
    this.sync(Array.from(this.set).join(' '));
  }

  remove(...tokens: string[]): void {
    for (const t of tokens) {
      this.set.delete(t);
    }
    this.sync(Array.from(this.set).join(' '));
  }

  toggle(token: string, force?: boolean): boolean {
    const shouldHave = force !== undefined ? force : !this.set.has(token);
    if (shouldHave) this.set.add(token);
    else this.set.delete(token);
    this.sync(Array.from(this.set).join(' '));
    return shouldHave;
  }

  contains(token: string): boolean {
    return this.set.has(token);
  }
}

let innerHtmlSetCount = 0;

class FakeElement {
  readonly tagName: string;
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  readonly classList: FakeClassList;
  private _className = '';
  private _textContent = '';

  type = '';
  value = '';
  checked = false;
  disabled = false;
  title = '';
  src = '';
  alt = '';
  blurCount = 0;

  private readonly listeners = new Map<string, Array<(e: unknown) => void>>();

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
    this.classList = new FakeClassList((joined) => {
      this._className = joined;
    });
  }

  get className(): string {
    return this._className;
  }

  set className(val: string) {
    this._className = val;
    this.classList.setFromString(val);
  }

  get textContent(): string {
    if (this.children.length === 0) {
      return this._textContent;
    }
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  set textContent(val: string) {
    this._textContent = val;
    for (const child of this.children) {
      child.parentNode = null;
    }
    this.children = [];
  }

  get innerHTML(): string {
    return this.textContent;
  }

  set innerHTML(_val: string) {
    innerHtmlSetCount++;
    throw new Error('MapSelectorControl must never assign innerHTML');
  }

  appendChild(child: FakeElement): FakeElement {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child: FakeElement): FakeElement {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }

  addEventListener(type: string, handler: (e: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  dispatch(type: string): void {
    const list = this.listeners.get(type) ?? [];
    for (const fn of list) {
      fn({ currentTarget: this, target: this });
    }
  }

  click(): void {
    if (this.disabled) return;
    this.dispatch('click');
  }

  blur(): void {
    this.blurCount++;
  }

  findAll(predicate: (el: FakeElement) => boolean): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (node: FakeElement): void => {
      if (predicate(node)) out.push(node);
      for (const child of node.children) visit(child);
    };
    visit(this);
    return out;
  }

  find(predicate: (el: FakeElement) => boolean): FakeElement | undefined {
    return this.findAll(predicate)[0];
  }
}

function createFakeDocument(): { createElement: (tag: string) => FakeElement } {
  return {
    createElement(tag: string): FakeElement {
      return new FakeElement(tag);
    },
  };
}

function asFake(el: unknown): FakeElement {
  return el as FakeElement;
}

describe('MapSelectorControl', () => {
  const originalDocument = (globalThis as { document?: unknown }).document;

  beforeEach(() => {
    innerHtmlSetCount = 0;
    (globalThis as { document?: unknown }).document = createFakeDocument();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    (globalThis as { document?: unknown }).document = originalDocument;
  });

  it('renders 3 mode buttons, 5 procedural presets, and all 25 country chips with mini-flags and zero innerHTML', () => {
    const onChange = vi.fn();
    const ctrl = new MapSelectorControl({ allowTeamCountries: true, onChange });
    const root = asFake(ctrl.root);

    const modeButtons = root.findAll((el) => el.dataset.mapMode !== undefined);
    expect(modeButtons.map((b) => b.dataset.mapMode)).toEqual([
      'procedural',
      'single',
      'mix',
    ]);

    const presetButtons = root.findAll((el) => el.dataset.preset !== undefined);
    expect(presetButtons).toHaveLength(5);
    expect(presetButtons.map((b) => b.dataset.preset)).toEqual([...PROCEDURAL_PRESETS]);
    expect(PROCEDURAL_PRESET_OPTIONS.map((o) => o.id)).toEqual([...PROCEDURAL_PRESETS]);

    const countryChips = root.findAll((el) => el.dataset.countryId !== undefined);
    expect(countryChips).toHaveLength(25);
    expect(countryChips.map((c) => c.dataset.countryId)).toEqual([...COUNTRY_MAP_IDS]);

    for (const chip of countryChips) {
      const id = chip.dataset.countryId as CountryMapId;
      const img = chip.find((el) => el.tagName === 'IMG');
      expect(img).toBeDefined();
      expect(chip.textContent).toContain(getCountryShapeDef(id).name);
    }

    expect(innerHtmlSetCount).toBe(0);
  });

  it('preserves previous procedural preset, single country, and mix selections across mode switches', () => {
    const changes: MapSelectionChange[] = [];
    const ctrl = new MapSelectorControl({
      allowTeamCountries: true,
      onChange: (c) => changes.push(c),
    });
    const root = asFake(ctrl.root);

    // 1. Pick fjord_strait in procedural mode (clicking active preset again is a no-op)
    root.find((el) => el.dataset.preset === 'fjord_strait')!.click();
    expect(changes.at(-1)).toEqual({ preset: 'fjord_strait' });
    const countAfterFjord = changes.length;
    root.find((el) => el.dataset.preset === 'fjord_strait')!.click();
    expect(changes).toHaveLength(countAfterFjord);

    // 2. Switch to single mode and pick Japan
    root.find((el) => el.dataset.mapMode === 'single')!.click();
    expect(changes.at(-1)?.preset).toBe('country');
    expect(changes.at(-1)?.countryMap?.layout).toBe('single');
    expect(changes.at(-1)?.suggestedBiome).toBeDefined();

    root.find((el) => el.dataset.countryId === 'japan')!.click();
    expect(changes.at(-1)).toEqual({
      preset: 'country',
      countryMap: { layout: 'single', countries: ['japan'] },
      suggestedBiome: 'volcanic',
    });

    // 3. Switch to mix mode, set joined, and add france
    root.find((el) => el.dataset.mapMode === 'mix')!.click();
    expect(changes.at(-1)?.preset).toBe('country');
    expect(changes.at(-1)?.countryMap?.layout).toBe('islands');

    root.find((el) => el.dataset.countryLayout === 'joined')!.click();
    expect(changes.at(-1)?.countryMap?.layout).toBe('joined');

    root.find((el) => el.dataset.mapAction === 'add-country')!.click();
    root.find((el) => el.dataset.countryId === 'france')!.click();
    const savedMix = changes.at(-1)?.countryMap;
    expect(savedMix?.layout).toBe('joined');
    expect(savedMix?.countries).toHaveLength(3);
    expect(savedMix?.countries[2]).toBe('france');

    // 4. Switch back to procedural -> restores fjord_strait
    root.find((el) => el.dataset.mapMode === 'procedural')!.click();
    expect(changes.at(-1)).toEqual({ preset: 'fjord_strait' });
    expect(ctrl.getState()).toEqual({ preset: 'fjord_strait' });

    // 5. Switch back to single -> restores japan + volcanic
    root.find((el) => el.dataset.mapMode === 'single')!.click();
    expect(changes.at(-1)).toEqual({
      preset: 'country',
      countryMap: { layout: 'single', countries: ['japan'] },
      suggestedBiome: 'volcanic',
    });

    // 6. Switch back to mix -> restores joined + 3 countries including france
    root.find((el) => el.dataset.mapMode === 'mix')!.click();
    expect(changes.at(-1)).toEqual({
      preset: 'country',
      countryMap: savedMix,
    });
  });

  it('Single Country: emits suggestedBiome on chip click and rolls a different concrete country on Random', () => {
    const changes: MapSelectionChange[] = [];
    const ctrl = new MapSelectorControl({
      allowTeamCountries: true,
      onChange: (c) => changes.push(c),
    });
    const root = asFake(ctrl.root);

    root.find((el) => el.dataset.mapMode === 'single')!.click();

    root.find((el) => el.dataset.countryId === 'switzerland')!.click();
    expect(changes.at(-1)).toEqual({
      preset: 'country',
      countryMap: { layout: 'single', countries: ['switzerland'] },
      suggestedBiome: 'alpine',
    });

    root.find((el) => el.dataset.countryId === 'egypt')!.click();
    expect(changes.at(-1)).toEqual({
      preset: 'country',
      countryMap: { layout: 'single', countries: ['egypt'] },
      suggestedBiome: 'desert',
    });

    // Random rolls a concrete CountryMapId different from current ('egypt')
    const prev = ctrl.getState().countryMap?.countries[0];
    expect(prev).toBe('egypt');
    root.find((el) => el.dataset.mapAction === 'random-single')!.click();
    const randomChange = changes.at(-1)!;
    expect(randomChange.preset).toBe('country');
    expect(randomChange.countryMap?.layout).toBe('single');
    expect(randomChange.countryMap?.countries).toHaveLength(1);
    const rolledId = randomChange.countryMap!.countries[0];
    expect(COUNTRY_MAP_IDS).toContain(rolledId);
    expect(rolledId).not.toBe('egypt');
    expect(randomChange.suggestedBiome).toBe(getCountryShapeDef(rolledId).defaultBiome);
  });

  it('Country Mix: toggles Islands/Joined, adds up to 4, removes down to 2, supports Match Team Countries, and Random Mix', () => {
    let teamCount = 3;
    const changes: MapSelectionChange[] = [];
    const ctrl = new MapSelectorControl({
      allowTeamCountries: true,
      getTeamCount: () => teamCount,
      onChange: (c) => changes.push(c),
    });
    const root = asFake(ctrl.root);

    root.find((el) => el.dataset.mapMode === 'mix')!.click();

    // Initially 2 countries -> remove buttons hidden/absent
    expect(root.findAll((el) => el.dataset.mapAction === 'remove-country')).toHaveLength(0);

    // Toggle layout Islands <-> Joined
    const joinedBtn = root.find((el) => el.dataset.countryLayout === 'joined')!;
    const islandsBtn = root.find((el) => el.dataset.countryLayout === 'islands')!;
    joinedBtn.click();
    expect(changes.at(-1)?.countryMap?.layout).toBe('joined');
    expect(joinedBtn.classList.contains('active')).toBe(true);
    expect(islandsBtn.classList.contains('active')).toBe(false);

    islandsBtn.click();
    expect(changes.at(-1)?.countryMap?.layout).toBe('islands');
    expect(islandsBtn.classList.contains('active')).toBe(true);

    // Add countries up to 4 (including duplicate mirror country)
    root.find((el) => el.dataset.mapAction === 'add-country')!.click();
    root.find((el) => el.dataset.countryId === 'italy')!.click();
    expect(ctrl.getState().countryMap?.countries).toHaveLength(3);
    expect(root.findAll((el) => el.dataset.mapAction === 'remove-country')).toHaveLength(3);

    root.find((el) => el.dataset.countryId === 'italy')!.click();
    expect(ctrl.getState().countryMap?.countries).toHaveLength(4);
    expect(ctrl.getState().countryMap?.countries.slice(-2)).toEqual(['italy', 'italy']);
    // At 4 countries, + Add button is not available
    expect(root.find((el) => el.dataset.mapAction === 'add-country')).toBeUndefined();

    // Remove down to 2
    root.findAll((el) => el.dataset.mapAction === 'remove-country')[3].click();
    expect(ctrl.getState().countryMap?.countries).toHaveLength(3);
    root.findAll((el) => el.dataset.mapAction === 'remove-country')[2].click();
    expect(ctrl.getState().countryMap?.countries).toHaveLength(2);
    expect(root.findAll((el) => el.dataset.mapAction === 'remove-country')).toHaveLength(0);

    // Toggle Match Team Countries ON and render resolved team chips
    ctrl.setResolvedTeamCountries(['poland', 'usa', 'japan']);
    const teamToggle = root.find((el) => el.dataset.mapAction === 'team-countries')!;
    teamToggle.checked = true;
    teamToggle.dispatch('change');

    expect(changes.at(-1)?.countryMap?.useTeamCountries).toBe(true);
    const teamChips = root.findAll((el) => el.dataset.teamCountry !== undefined);
    expect(teamChips.map((c) => c.dataset.teamCountry)).toEqual(['poland', 'usa', 'japan']);
    // No manual remove or add buttons while Match Team Countries is active
    expect(root.find((el) => el.dataset.mapAction === 'add-country')).toBeUndefined();
    expect(root.findAll((el) => el.dataset.mapAction === 'remove-country')).toHaveLength(0);

    // Random Mix unchecks Match Team Countries and rolls clamp(teamCount, 2, 4) distinct countries
    teamCount = 3;
    root.find((el) => el.dataset.mapAction === 'random-mix')!.click();
    expect(teamToggle.checked).toBe(false);
    const mix3 = changes.at(-1)!.countryMap!;
    expect(mix3.useTeamCountries).toBeFalsy();
    expect(mix3.countries).toHaveLength(3);
    expect(new Set(mix3.countries).size).toBe(3);

    // Clamp upper bound (teamCount = 6 -> 4)
    teamCount = 6;
    root.find((el) => el.dataset.mapAction === 'random-mix')!.click();
    const mix4 = changes.at(-1)!.countryMap!;
    expect(mix4.countries).toHaveLength(4);
    expect(new Set(mix4.countries).size).toBe(4);

    // Clamp lower bound (teamCount = 1 -> 2)
    teamCount = 1;
    root.find((el) => el.dataset.mapAction === 'random-mix')!.click();
    const mix2 = changes.at(-1)!.countryMap!;
    expect(mix2.countries).toHaveLength(2);
    expect(new Set(mix2.countries).size).toBe(2);
  });

  it('Country Mix Random Mix rolls 2-3 distinct countries when allowTeamCountries is false', () => {
    const changes: MapSelectionChange[] = [];
    const ctrl = new MapSelectorControl({
      allowTeamCountries: false,
      onChange: (c) => changes.push(c),
    });
    const root = asFake(ctrl.root);

    root.find((el) => el.dataset.mapMode === 'mix')!.click();
    expect(root.find((el) => el.dataset.mapAction === 'team-countries')).toBeUndefined();

    for (let i = 0; i < 8; i++) {
      root.find((el) => el.dataset.mapAction === 'random-mix')!.click();
      const rolled = changes.at(-1)!.countryMap!.countries;
      expect(rolled.length).toBeGreaterThanOrEqual(2);
      expect(rolled.length).toBeLessThanOrEqual(3);
      expect(new Set(rolled).size).toBe(rolled.length);
    }
  });

  it('setDisabled(true/false) cleanly disables and re-enables every interactive button and input', () => {
    const onChange = vi.fn();
    const ctrl = new MapSelectorControl({ allowTeamCountries: true, onChange });
    const root = asFake(ctrl.root);

    // Put mix mode with 3 countries so remove buttons are also present
    ctrl.setState('country', { layout: 'islands', countries: ['poland', 'germany', 'japan'] });

    const interactives = (): FakeElement[] =>
      root.findAll((el) => el.tagName === 'BUTTON' || el.tagName === 'INPUT');

    expect(interactives().length).toBeGreaterThan(30);

    ctrl.setDisabled(true);
    for (const el of interactives()) {
      expect(el.disabled).toBe(true);
    }

    // Clicking a disabled control does not fire onChange
    root.find((el) => el.dataset.mapMode === 'procedural')!.click();
    root.find((el) => el.dataset.mapAction === 'random-mix')!.click();
    expect(onChange).not.toHaveBeenCalled();

    ctrl.setDisabled(false);
    for (const el of interactives()) {
      expect(el.disabled).toBe(false);
    }

    root.find((el) => el.dataset.mapMode === 'procedural')!.click();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('compact: true omits Match Team Countries and uses collapsible country picker tray', () => {
    const changes: MapSelectionChange[] = [];
    const ctrl = new MapSelectorControl({
      compact: true,
      allowTeamCountries: true, // compact should still omit team countries
      onChange: (c) => changes.push(c),
    });
    const root = asFake(ctrl.root);

    expect(root.classList.contains('map-selector-compact')).toBe(true);
    expect(root.find((el) => el.dataset.mapAction === 'team-countries')).toBeUndefined();

    // Switch to single mode -> tray starts collapsed
    root.find((el) => el.dataset.mapMode === 'single')!.click();
    const toggleBtn = root.find((el) => el.dataset.mapAction === 'toggle-country-tray')!;
    expect(toggleBtn).toBeDefined();

    const chipGrid = root.find((el) => el.classList.contains('country-chip-grid'))!;
    expect(chipGrid.parentNode?.style.display).toBe('none');

    // Open tray
    toggleBtn.click();
    expect(chipGrid.parentNode?.style.display).not.toBe('none');

    // Pick a country -> emits change and auto-collapses tray
    root.find((el) => el.dataset.countryId === 'greece')!.click();
    expect(changes.at(-1)).toEqual({
      preset: 'country',
      countryMap: { layout: 'single', countries: ['greece'] },
      suggestedBiome: 'volcanic',
    });
    expect(chipGrid.parentNode?.style.display).toBe('none');
  });

  it('setState syncs without firing onChange, preserves disabled state, and getState returns cloned arrays', () => {
    const onChange = vi.fn();
    const ctrl = new MapSelectorControl({ allowTeamCountries: true, onChange });
    const root = asFake(ctrl.root);

    ctrl.setDisabled(true);
    ctrl.setState(
      'country',
      { layout: 'joined', countries: ['spain', 'mexico', 'brazil'], useTeamCountries: false },
    );

    expect(onChange).not.toHaveBeenCalled();
    const snapshot = ctrl.getState();
    expect(snapshot).toEqual({
      preset: 'country',
      countryMap: { layout: 'joined', countries: ['spain', 'mexico', 'brazil'] },
    });

    // Mutating returned snapshot does not mutate internal control state
    snapshot.countryMap!.countries.push('japan');
    expect(ctrl.getState().countryMap?.countries).toEqual(['spain', 'mexico', 'brazil']);

    // Dynamic remove buttons created during setState remain disabled
    const removeBtns = root.findAll((el) => el.dataset.mapAction === 'remove-country');
    expect(removeBtns).toHaveLength(3);
    for (const btn of removeBtns) {
      expect(btn.disabled).toBe(true);
    }

    // Passing resolvedTeamCountries directly via setState renders read-only team chips
    ctrl.setState(
      'country',
      { layout: 'islands', countries: [], useTeamCountries: true },
      ['uk', 'canada'],
    );
    expect(onChange).not.toHaveBeenCalled();
    const teamChips = root.findAll((el) => el.dataset.teamCountry !== undefined);
    expect(teamChips.map((c) => c.dataset.teamCountry)).toEqual(['uk', 'canada']);
  });

  it('formatMapSummary formats readable labels for Procedural, Single Country, and Country Mix', () => {
    expect(formatMapSummary('shattered_archipelago')).toBe('Archipelago');
    expect(formatMapSummary('fjord_strait')).toBe('Fjord Strait');
    expect(formatMapSummary('alpine_ridge')).toBe('Alpine Ridge');
    expect(formatMapSummary('canyon_mesa')).toBe('Canyon Mesa');
    expect(formatMapSummary('peninsula_bay')).toBe('Peninsula Bay');

    expect(
      formatMapSummary('country', { layout: 'single', countries: ['italy'] }),
    ).toBe('Country: Italy');

    expect(
      formatMapSummary('country', { layout: 'islands', countries: ['poland', 'germany'] }),
    ).toBe('Poland + Germany (Islands)');

    expect(
      formatMapSummary('country', { layout: 'joined', countries: ['italy', 'japan'] }),
    ).toBe('Italy + Japan (Joined)');

    expect(
      formatMapSummary(
        'country',
        { layout: 'islands', countries: [], useTeamCountries: true },
        ['poland', 'usa'],
      ),
    ).toBe('Team Countries (Islands): Poland + USA');

    expect(
      formatMapSummary('country', { layout: 'joined', countries: [], useTeamCountries: true }),
    ).toBe('Team Countries (Joined)');

    // useTeamCountries: true ignores stale manual countries when resolvedCountries is omitted
    expect(
      formatMapSummary('country', {
        layout: 'islands',
        countries: ['poland', 'germany'],
        useTeamCountries: true,
      }),
    ).toBe('Team Countries (Islands)');
  });

  it('explicitly removes countryGridEl from old parent before reparenting between single and mix slots', () => {
    const ctrl = new MapSelectorControl({ allowTeamCountries: true, onChange: vi.fn() });
    const root = asFake(ctrl.root);
    const grid = root.find((el) => el.classList.contains('country-chip-grid'))!;
    const singleSlot = grid.parentNode!;
    const removeSpy = vi.spyOn(singleSlot, 'removeChild');

    // Switch to mix -> explicitly calls removeChild on singleSlot before appending to mixSlot
    root.find((el) => el.dataset.mapMode === 'mix')!.click();
    expect(removeSpy).toHaveBeenCalledWith(grid);
    expect(singleSlot.children).not.toContain(grid);
    expect(root.findAll((el) => el.classList.contains('country-chip-grid'))).toHaveLength(1);

    // Switch back to single -> explicitly calls removeChild on mixSlot
    const mixSlot = grid.parentNode!;
    const mixRemoveSpy = vi.spyOn(mixSlot, 'removeChild');
    root.find((el) => el.dataset.mapMode === 'single')!.click();
    expect(mixRemoveSpy).toHaveBeenCalledWith(grid);
    expect(mixSlot.children).not.toContain(grid);
    expect(root.findAll((el) => el.classList.contains('country-chip-grid'))).toHaveLength(1);
  });
});
