import { VoxelMaterial } from '../../src/sim/game/Types';
import { GRASS_OVERLAY_TILE, GRASS_SIDE_TILE, TILE_BYTES, TILE_COUNT } from '../../src/render/LandTiles';
import type { SavedLandPack } from '../../src/storage/LandPackStore';
import type { LandTexturesDeps } from '../../src/ui/LandTexturesControl';
import { practiceConfig } from '../../src/sim/game/Practice';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { TEAM_COLORS, type MatchConfig, type MatchView, type TeamConfig, type UnitState } from '../../src/sim/game/Types';
import { QUICK_BAR_WEAPONS, WEAPON_ORDER } from '../../src/sim/game/Weapons';
import { EndOverlay } from '../../src/ui/EndOverlay';
import { isFortBuildTargetValid, pickFortTarget } from '../../src/ui/FortTargeting';
import { MatchHud } from '../../src/ui/MatchHud';
import { SetupOverlay } from '../../src/ui/SetupOverlay';
import { buildTeamMediaControls, type TeamMediaDeps } from '../../src/ui/TeamMediaControls';
import { MAX_TOTAL_BALLS, teamSizeCap } from '../../src/sim/game/TeamRules';
import { registerCustomNations } from '../../src/sim/game/Roster';
import { RadarOverlay } from '../../src/ui/RadarOverlay';
import { SpeechBubbles } from '../../src/ui/SpeechBubbles';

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
  placeholder = '';
  src = '';
  alt = '';
  min = '';
  max = '';
  step = '';
  maxLength = 0;
  accept = '';
  files: Array<{ text: () => Promise<string> }> | null = null;
  offsetWidth = 0;
  offsetHeight = 0;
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
    this.children = [];
  }

  get innerHTML(): string {
    return this.textContent;
  }

  set innerHTML(val: string) {
    if (val === '') {
      for (const child of this.children) {
        child.parentNode = null;
      }
      this.children = [];
      this._textContent = '';
    }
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

  getContext(): null {
    return null; // canvases draw nothing here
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

function findAll(
  root: FakeElement,
  predicate: (el: FakeElement) => boolean,
): FakeElement[] {
  return root.findAll(predicate);
}

function createFakeDocument(): { createElement: (tag: string) => FakeElement } {
  return {
    createElement(tag: string): FakeElement {
      return new FakeElement(tag);
    },
  };
}

function makeTestConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'ui-test-seed',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 10,
    suddenDeathOneHp: false,
    crateIntervalTurns: 3,
    teams: [
      {
        name: 'Allies',
        color: TEAM_COLORS[0],
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['poland', 'uk'],
      },
      {
        name: 'Axis',
        color: TEAM_COLORS[1],
        isCpu: true,
        cpuDifficulty: 'normal',
        nations: ['germany', 'reichtangle'],
      },
    ],
    ...overrides,
  };
}

describe('UI Overlays (Task 10)', () => {
  const originalDocument = (globalThis as { document?: unknown }).document;

  beforeEach(() => {
    (globalThis as { document?: unknown }).document = createFakeDocument();
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { document?: unknown }).document = originalDocument;
  });

  describe('SetupOverlay', () => {
    describe('Side View', () => {
      const mk = (cb: Partial<ConstructorParameters<typeof SetupOverlay>[1]> = {}) => {
        const parent = new FakeElement('div');
        const onPreviewChange = vi.fn();
        const setup = new SetupOverlay(parent as unknown as HTMLElement, {
          onPreviewChange,
          onStartMatch: vi.fn(),
          ...cb,
        });
        const modeBtn = (id: string) => parent.find((el) => el.dataset.gameMode === id)!;
        const field = (label: string) =>
          parent.find((el) => el.classList.contains('setup-field') && el.textContent.startsWith(label))!;
        const pills = () => parent.findAll((el) => el.dataset.stripStyle !== undefined);
        const fogBox = () =>
          parent.find((el) => el.classList.contains('setup-checkbox-row') && el.textContent.includes('Fog of War'))!
            .children[0];
        return { parent, setup, onPreviewChange, modeBtn, field, pills, fogBox };
      };

      it('lists three modes and shows style pills with Random active only in Side View', () => {
        const { parent, modeBtn, pills, setup } = mk();
        expect(parent.findAll((el) => el.dataset.gameMode !== undefined).map((b) => b.textContent)).toEqual([
          'Classic Skirmish',
          'Forts Siege',
          'Side View',
        ]);
        expect(pills()).toHaveLength(27);
        expect(pills().every((p) => p.parentNode!.parentNode!.style.display === 'none')).toBe(true);
        modeBtn('side').click();
        expect(pills().slice(0, 9).map((p) => p.textContent)).toEqual([
          'Random', 'Spire field', 'Construction site', 'Cavern', 'Sea stacks', 'Split islands', 'Grotto', 'Twin forts', 'Lagoon',
        ]);
        expect(pills()[0].parentNode!.parentNode!.style.display).not.toBe('none');
        expect(pills().map((p) => p.classList.contains('active'))).toEqual([true, ...Array(26).fill(false)]);
        pills()[3].click();
        expect(setup.getCurrentConfig().stripStyle).toBe('cavern');
        expect(setup.getPreviewParams().stripStyle).toBe('cavern');
      });

      it('hides the 3D map and Forts choices, keeps map size, and restores them on Classic', () => {
        const { modeBtn, field, parent } = mk();
        modeBtn('side').click();
        expect(field('Terrain').style.display).toBe('none');
        expect(field('Fort Template').style.display).toBe('none');
        expect(parent.find((el) => el.classList.contains('setup-custom-maps'))!.style.display).not.toBe('none');
        expect(field('Map Size').style.display).not.toBe('none');
        modeBtn('classic').click();
        expect(field('Terrain').style.display).not.toBe('none');
        expect(parent.find((el) => el.classList.contains('setup-custom-maps'))!.style.display).not.toBe('none');
      });

      it('turns fog off on entry and lets the player turn it back on', () => {
        const { modeBtn, fogBox, setup } = mk();
        expect(setup.getCurrentConfig().fogOfWar).toBe(true);
        modeBtn('side').click();
        expect(setup.getCurrentConfig().fogOfWar).toBe(false);
        expect(fogBox().checked).toBe(false);
        fogBox().checked = true;
        fogBox().dispatch('change');
        expect(setup.getCurrentConfig().fogOfWar).toBe(true);
        modeBtn('side').click(); // already side: no change
        expect(setup.getCurrentConfig().fogOfWar).toBe(true);
      });

      it('map size pills show the strip width in Side View and the 3D width otherwise', () => {
        const { modeBtn, parent } = mk();
        const medium = () => parent.find((el) => el.dataset.mapSize === 'medium')!.textContent;
        expect(medium()).toContain('192');
        modeBtn('side').click();
        expect(medium()).toContain('256');
        modeBtn('classic').click();
        expect(medium()).toContain('192');
      });

      it('carries gameMode side and stripStyle in params and config, and previews per style', () => {
        const { modeBtn, pills, setup, onPreviewChange } = mk();
        modeBtn('side').click();
        expect(setup.getPreviewParams()).toMatchObject({ gameMode: 'side', stripStyle: 'random' });
        expect(setup.getCurrentConfig()).toMatchObject({ gameMode: 'side', stripStyle: 'random' });
        const n = onPreviewChange.mock.calls.length;
        pills()[1].click();
        expect(onPreviewChange).toHaveBeenCalledTimes(n + 1);
        expect(onPreviewChange).toHaveBeenLastCalledWith(expect.objectContaining({ stripStyle: 'spires' }));
        modeBtn('classic').click();
        expect(setup.getCurrentConfig().stripStyle).toBeUndefined();
      });

      it('Rope Anchors (Off / Everywhere) starts Off and reaches the match config in every mode', () => {
        const { parent, modeBtn, field, setup } = mk();
        const pills = () => parent.findAll((el) => el.dataset.ropeAnchors !== undefined);
        const on = () => pills().map((p) => p.classList.contains('active'));
        expect(pills().map((p) => [p.dataset.ropeAnchors, p.textContent])).toEqual([
          ['off', 'Off'],
          ['everywhere', 'Everywhere'],
        ]);
        expect(field('Rope Anchors').style.display).not.toBe('none');
        expect(on()).toEqual([true, false]);
        expect(setup.getCurrentConfig().ropeAnchors).toBeUndefined(); // 3D configs are as they were
        expect(setup.getPreviewParams().ropeAnchors).toBeUndefined();
        pills()[1].click();
        expect(on()).toEqual([false, true]);
        for (const mode of ['classic', 'forts', 'side']) {
          modeBtn(mode).click();
          expect(field('Rope Anchors').style.display).not.toBe('none');
          expect(setup.getCurrentConfig().ropeAnchors).toBe(true);
          expect(setup.getPreviewParams().ropeAnchors).toBe(true);
        }
        pills()[0].click();
        expect(setup.getCurrentConfig().ropeAnchors).toBe(false); // Side View says so either way
      });

      it('the map preview changes when it does', () => {
        const { parent, modeBtn, onPreviewChange } = mk();
        const pill = (v: string) => parent.find((el) => el.dataset.ropeAnchors === v)!;
        modeBtn('side').click();
        const n = onPreviewChange.mock.calls.length;
        pill('everywhere').click();
        expect(onPreviewChange).toHaveBeenCalledTimes(n + 1);
        expect(onPreviewChange).toHaveBeenLastCalledWith(expect.objectContaining({ ropeAnchors: true }));
        pill('everywhere').click(); // unchanged: no new preview
        expect(onPreviewChange).toHaveBeenCalledTimes(n + 1);
        pill('off').click();
        expect(onPreviewChange).toHaveBeenCalledTimes(n + 2);
        expect(onPreviewChange).toHaveBeenLastCalledWith(expect.objectContaining({ ropeAnchors: false }));
      });

      it('Sea (Random / Normal / Deep) starts Random, is there in every mode, and changes the preview', () => {
        const { parent, modeBtn, field, setup, onPreviewChange } = mk();
        const pills = () => parent.findAll((el) => el.dataset.sea !== undefined);
        const on = () => pills().map((p) => p.classList.contains('active'));
        expect(pills().map((p) => [p.dataset.sea, p.textContent])).toEqual([
          ['random', 'Random'],
          ['normal', 'Normal'],
          ['deep', 'Deep'],
        ]);
        expect(on()).toEqual([true, false, false]);
        expect(setup.getCurrentConfig().sea).toBe('random');
        const n = onPreviewChange.mock.calls.length;
        pills()[2].click();
        expect(on()).toEqual([false, false, true]);
        expect(onPreviewChange).toHaveBeenCalledTimes(n + 1);
        for (const mode of ['classic', 'side', 'forts']) {
          modeBtn(mode).click();
          expect(field('Sea').style.display).not.toBe('none');
          expect(setup.getCurrentConfig().sea).toBe('deep');
          expect(setup.getPreviewParams().sea).toBe('deep');
        }
        pills()[1].click();
        expect(setup.getCurrentConfig().sea).toBe('normal');
      });

      it('the Lagoon always has a deep sea, so the rule is shown as Deep and shut', () => {
        const { parent, modeBtn } = mk();
        const pills = () => parent.findAll((el) => el.dataset.sea !== undefined);
        const style = (id: string) => parent.find((el) => el.dataset.stripStyle === id)!;
        modeBtn('side').click();
        style('lagoon').click();
        expect(pills().map((p) => [p.classList.contains('active'), p.disabled])).toEqual([[false, true], [false, true], [true, true]]);
        style('spires').click();
        expect(pills().map((p) => [p.classList.contains('active'), p.disabled])).toEqual([[true, false], [false, false], [false, false]]);
        style('reef').click(); // a named map built from it
        expect(pills().map((p) => [p.classList.contains('active'), p.disabled])).toEqual([[false, true], [false, true], [true, true]]);
      });

      it('says that the Grotto has no weapons from the sky', () => {
        const { parent, modeBtn } = mk();
        const style = (id: string) => parent.find((el) => el.dataset.stripStyle === id)!;
        const hint = () => parent.find((el) => el.className === 'setup-footer-hint')!.textContent;
        modeBtn('side').click();
        style('grotto').click();
        expect(hint()).toContain('no airstrikes');
        style('islands').click();
        expect(hint()).not.toContain('no airstrikes');
        style('shafts').click(); // a named map built from it
        expect(hint()).toContain('no airstrikes');
      });

      it('clears a selected custom map when Side View is chosen', () => {
        const onSelectCustomMap = vi.fn();
        const { setup, modeBtn } = mk({ onSelectCustomMap });
        setup.setCustomMaps(
          [{ id: 'm1', name: 'Bunker', mapSize: 'small', biome: 'alpine', waterLevel: 6, spawnCount: 4, updatedAt: 1 }],
          'm1',
        );
        expect(setup.getCurrentConfig().customMapId).toBe('m1');
        modeBtn('side').click();
        expect(onSelectCustomMap).toHaveBeenLastCalledWith(null);
        setup.setCustomMaps([], null);
        expect(setup.getCurrentConfig().customMapId).toBeUndefined();
      });

      const meta = { biome: 'alpine' as const, waterLevel: 6, spawnCount: 4, updatedAt: 1, mapSize: 'small' as const };
      const both = [
        { ...meta, id: 'flat', name: 'Island' },
        { ...meta, id: 'strip', name: 'Strip', view: 'side' as const },
      ];

      it('lists only the maps that fit the mode, and drops a picked one that no longer does', () => {
        const onSelectCustomMap = vi.fn();
        const { parent, setup, modeBtn } = mk({ onSelectCustomMap });
        const chips = () => parent.findAll((el) => el.dataset.customMapId !== undefined).map((el) => el.dataset.customMapId);
        const generated = () => parent.find((el) => el.dataset.customMap === 'procedural')!.textContent;
        setup.setCustomMaps(both, null);
        expect([chips(), generated()]).toEqual([['flat'], 'Procedural Island']);

        modeBtn('side').click();
        expect([chips(), generated()]).toEqual([['strip'], 'Generated strip']);
        parent.find((el) => el.dataset.customMapId === 'strip')!.click();
        expect(onSelectCustomMap).toHaveBeenLastCalledWith('strip');
        const config = setup.getCurrentConfig();
        expect([config.gameMode, config.customMapId, config.mapSize]).toEqual(['side', 'strip', 'small']);
        expect(parent.findAll((el) => el.dataset.ropeAnchors !== undefined).map((b) => b.disabled)).toEqual([true, true]);
        expect(parent.findAll((el) => el.dataset.sea !== undefined).map((b) => b.disabled)).toEqual([true, true, true]);
        expect(config.sea).toBeUndefined(); // the map brings its own water

        modeBtn('forts').click();
        expect(onSelectCustomMap).toHaveBeenLastCalledWith(null);
        expect([setup.getCurrentConfig().customMapId, chips()]).toEqual([undefined, ['flat']]);
      });

      it('Quick Play leaves a picked side view map behind', () => {
        const onStartMatch = vi.fn();
        const { parent, setup, modeBtn } = mk({ onStartMatch });
        const before = setup.getCurrentConfig();
        setup.setCustomMaps(both, null);
        modeBtn('side').click();
        parent.find((el) => el.dataset.customMapId === 'strip')!.click();
        parent.find((el) => el.classList.contains('setup-quickplay-btn'))!.click();
        const sent = onStartMatch.mock.calls[0][0] as MatchConfig;
        expect([sent.gameMode, sent.customMapId, sent.customWaterLevel]).toEqual(['classic', undefined, undefined]);
        expect([sent.mapSize, sent.biome]).toEqual([before.mapSize, before.biome]);
      });

      it('does not keep a selection handed to it for the wrong mode', () => {
        const { setup, modeBtn } = mk();
        setup.setCustomMaps(both, 'strip');
        expect(setup.getCurrentConfig().customMapId).toBeUndefined();
        modeBtn('side').click();
        setup.setCustomMaps(both, 'flat');
        expect(setup.getCurrentConfig().customMapId).toBeUndefined();
      });

      it('emits a different preview for side vs classic (via the preview callback) and between styles', () => {
        const { modeBtn, pills, onPreviewChange } = mk();
        modeBtn('side').click();
        const a = onPreviewChange.mock.calls.length;
        expect(a).toBeGreaterThan(0);
        pills()[1].click();
        pills()[2].click();
        expect(onPreviewChange.mock.calls.length).toBe(a + 2);
        pills()[2].click(); // same style again: no new preview
        expect(onPreviewChange.mock.calls.length).toBe(a + 2);
      });
    });

    it('remembers Custom Match, applies it when reopened, and can reset it', () => {
      const data = new Map<string, string>();
      const storage = {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => void data.set(k, v),
        removeItem: (k: string) => void data.delete(k),
      };
      const open = () => {
        const parent = new FakeElement('div');
        const onStartMatch = vi.fn();
        const setup = new SetupOverlay(parent as unknown as HTMLElement, {
          onPreviewChange: vi.fn(),
          onStartMatch,
          storage,
        });
        const click = (cls: string) => parent.find((el) => el.classList.contains(cls))!.click();
        return { parent, setup, onStartMatch, click };
      };

      const first = open();
      const fresh = first.setup.getCurrentConfig();
      first.click('setup-custom-btn');
      first.parent.find((el) => el.dataset.gameMode === 'forts')!.click();
      first.parent.find((el) => el.dataset.turnSeconds === '60')!.click();
      first.parent.find((el) => el.textContent === '+ Add Team')!.click();
      first.click('setup-start-btn');
      const played = first.setup.getCurrentConfig();

      const second = open();
      expect(second.setup.getCurrentConfig()).toEqual(fresh); // Quick Play is unaffected until Custom Match opens
      second.click('setup-custom-btn');
      expect(second.setup.getCurrentConfig()).toEqual(played);
      second.click('setup-reset-btn');
      expect(second.setup.getCurrentConfig()).toEqual(fresh);

      const third = open();
      third.click('setup-custom-btn');
      expect(third.setup.getCurrentConfig()).toEqual(fresh);
    });

    it('Custom Match remembers it, and Reset to defaults turns it off', () => {
      const data = new Map<string, string>();
      const storage = {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => void data.set(k, v),
        removeItem: (k: string) => void data.delete(k),
      };
      const open = () => {
        const parent = new FakeElement('div');
        const setup = new SetupOverlay(parent as unknown as HTMLElement, {
          onPreviewChange: vi.fn(),
          onStartMatch: vi.fn(),
          storage,
        });
        const click = (cls: string) => parent.find((el) => el.classList.contains(cls))!.click();
        click('setup-custom-btn');
        return { parent, setup, click };
      };

      const first = open();
      first.parent.find((el) => el.dataset.gameMode === 'side')!.click();
      first.parent.find((el) => el.dataset.ropeAnchors === 'everywhere')!.click();
      first.parent.find((el) => el.dataset.sea === 'deep')!.click();
      first.click('setup-start-btn');

      const second = open();
      expect(second.setup.getCurrentConfig().ropeAnchors).toBe(true);
      expect(second.setup.getCurrentConfig().sea).toBe('deep');
      second.click('setup-reset-btn');
      second.parent.find((el) => el.dataset.gameMode === 'side')!.click();
      expect(second.setup.getCurrentConfig().ropeAnchors).toBe(false);
      expect(second.setup.getCurrentConfig().sea).toBe('random');
    });

    it('starts a Side View practice range on the remembered ground from the title screen', () => {
      const parent = new FakeElement('div');
      const onStartMatch = vi.fn();
      const storage = { getItem: () => 'my-range', setItem: () => {}, removeItem: () => {} };
      new SetupOverlay(parent as unknown as HTMLElement, { onPreviewChange: vi.fn(), onStartMatch, storage });
      parent.find((el) => el.classList.contains('setup-practice-btn'))!.click();
      expect(onStartMatch.mock.calls[0][0]).toMatchObject({ practice: true, gameMode: 'side', seed: 'my-range' });
    });

    it('the title screen\'s Side View button starts with the usual rules', () => {
      const parent = new FakeElement('div');
      const onStartMatch = vi.fn();
      new SetupOverlay(parent as unknown as HTMLElement, { onPreviewChange: vi.fn(), onStartMatch });
      parent.find((el) => el.dataset.gameMode === 'side')!.click();
      parent.find((el) => el.dataset.ropeAnchors === 'everywhere')!.click();
      parent.find((el) => el.dataset.sea === 'deep')!.click();
      parent.find((el) => el.classList.contains('setup-sideview-btn'))!.click();
      expect(onStartMatch.mock.calls[0][0].ropeAnchors).toBe(false);
      expect(onStartMatch.mock.calls[0][0].sea).toBe('random');
    });

    it('falls back to the generated island when the saved map is gone', () => {
      const storage = {
        getItem: () => JSON.stringify({ config: {}, customMapId: 'deleted', teams: [] }),
        setItem: () => {},
        removeItem: () => {},
      };
      const parent = new FakeElement('div');
      const setup = new SetupOverlay(parent as unknown as HTMLElement, {
        onPreviewChange: vi.fn(),
        onStartMatch: vi.fn(),
        storage,
      });
      parent.find((el) => el.classList.contains('setup-custom-btn'))!.click();
      expect(setup.getCurrentConfig().customMapId).toBeUndefined();
    });

    it('offers Retreat Time and starts the match with it, 5s unless changed', () => {
      const parent = new FakeElement('div');
      const onStartMatch = vi.fn();
      new SetupOverlay(parent as unknown as HTMLElement, { onPreviewChange: vi.fn(), onStartMatch });
      const pill = (sec: string) => parent.find((el) => el.dataset.retreatSeconds === sec)!;
      expect(pill('0').textContent).toBe('Off');
      expect(pill('5').classList.contains('active')).toBe(true);
      pill('10').click();
      expect(pill('10').classList.contains('active')).toBe(true);
      parent.find((el) => el.classList.contains('setup-start-btn'))!.click();
      expect(onStartMatch.mock.calls[0][0].retreatSeconds).toBe(10);
    });

    it('offers Ball Select and starts the match with it, on unless changed', () => {
      const parent = new FakeElement('div');
      const onStartMatch = vi.fn();
      new SetupOverlay(parent as unknown as HTMLElement, { onPreviewChange: vi.fn(), onStartMatch });
      const pill = (v: string) => parent.find((el) => el.dataset.ballSelect === v)!;
      expect(pill('on').classList.contains('active')).toBe(true);
      pill('off').click();
      expect(pill('off').classList.contains('active')).toBe(true);
      parent.find((el) => el.classList.contains('setup-start-btn'))!.click();
      expect(onStartMatch.mock.calls[0][0].ballSelect).toBe(false);
    });

    it('offers Gun game, off unless chosen, with 50 health while it is on', () => {
      const parent = new FakeElement('div');
      const onStartMatch = vi.fn();
      new SetupOverlay(parent as unknown as HTMLElement, { onPreviewChange: vi.fn(), onStartMatch });
      const pill = (v: string) => parent.find((el) => el.dataset.gunGame === v)!;
      const start = () => {
        parent.find((el) => el.classList.contains('setup-start-btn'))!.click();
        return onStartMatch.mock.calls.at(-1)![0];
      };
      expect(pill('off').classList.contains('active')).toBe(true);
      expect(start()).toMatchObject({ gunGame: false, startHp: 100 });
      pill('on').click();
      expect(pill('on').classList.contains('active')).toBe(true);
      expect(start()).toMatchObject({ gunGame: true, startHp: 50 });
      pill('off').click();
      expect(start()).toMatchObject({ gunGame: false, startHp: 100 });
    });

    it('debounces seed input by 250ms while Preset/Biome/Randomize trigger instant preview', () => {
      vi.useFakeTimers();
      const parent = new FakeElement('div');
      const onPreviewChange = vi.fn();
      const onStartMatch = vi.fn();

      const setup = new SetupOverlay(parent as unknown as HTMLElement, {
        onPreviewChange,
        onStartMatch,
      });

      const seedInput = parent.find((el) => el.classList.contains('seed-input'))!;
      expect(seedInput).toBeDefined();

      // Rapid typing should coalesce into a single debounced callback after 250ms
      seedInput.value = 'clay-1';
      seedInput.dispatch('input');
      vi.advanceTimersByTime(150);
      seedInput.value = 'clay-123';
      seedInput.dispatch('input');
      vi.advanceTimersByTime(249);
      expect(onPreviewChange).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(onPreviewChange).toHaveBeenCalledTimes(1);
      expect(onPreviewChange).toHaveBeenLastCalledWith({
        seed: 'clay-123',
        preset: 'shattered_archipelago',
        biome: 'temperate',
        mapSize: 'medium',
        gameMode: 'classic',
        fortTemplate: 'twin_citadels',
        teamCount: 2,
        sea: 'random',
      });

      // Preset & Biome fire immediately
      const fjordBtn = parent.find((el) => el.dataset.preset === 'fjord_strait')!;
      fjordBtn.click();
      expect(onPreviewChange).toHaveBeenCalledTimes(2);
      expect(onPreviewChange).toHaveBeenLastCalledWith({
        seed: 'clay-123',
        preset: 'fjord_strait',
        biome: 'temperate',
        mapSize: 'medium',
        gameMode: 'classic',
        fortTemplate: 'twin_citadels',
        teamCount: 2,
        sea: 'random',
      });

      const volcanicBtn = parent.find((el) => el.dataset.biome === 'volcanic')!;
      volcanicBtn.click();
      expect(onPreviewChange).toHaveBeenCalledTimes(3);
      expect(onPreviewChange).toHaveBeenLastCalledWith({
        seed: 'clay-123',
        preset: 'fjord_strait',
        biome: 'volcanic',
        mapSize: 'medium',
        gameMode: 'classic',
        fortTemplate: 'twin_citadels',
        teamCount: 2,
        sea: 'random',
      });

      // Randomize cancels any pending seed debounce and fires immediately
      seedInput.value = 'pending-seed';
      seedInput.dispatch('input');
      const randBtn = parent.find(
        (el) => el.tagName === 'BUTTON' && el.textContent.includes('Randomize'),
      )!;
      randBtn.click();
      expect(onPreviewChange).toHaveBeenCalledTimes(4);
      expect(randBtn.blurCount).toBe(1);

      vi.advanceTimersByTime(500);
      expect(onPreviewChange).toHaveBeenCalledTimes(4);

      setup.dispose();
    });

    it('starts Side View from the title screen whatever Custom Match is set to', () => {
      const parent = new FakeElement('div');
      const onStartMatch = vi.fn();
      const setup = new SetupOverlay(parent as unknown as HTMLElement, {
        onPreviewChange: vi.fn(),
        onStartMatch,
      });
      const sideBtn = parent.find((el) => el.classList.contains('setup-sideview-btn'))!;
      const expectSideView = () => {
        sideBtn.click();
        const config = onStartMatch.mock.lastCall![0] as MatchConfig;
        expect(config).toEqual(
          expect.objectContaining({ gameMode: 'side', stripStyle: 'random', fogOfWar: false }),
        );
        expect(config.teams[0].nations).toEqual(['poland', 'uk', 'usa', 'israel']);
        expect(config.teams[1].nations).toEqual(['germany', 'russia', 'nepal', 'reichtangle']);
        expect(config.teams[0].isCpu).toBe(false);
        expect(config.teams[1].isCpu).toBe(true);
        expect(config.teams[1].cpuDifficulty).toBe('normal');
        expect(config.customMapId).toBeUndefined();
        expect(config.customMapName).toBeUndefined();
        expect(config.customWaterLevel).toBeUndefined();
      };

      expectSideView();

      parent.find((el) => el.dataset.gameMode === 'forts')!.click();
      expectSideView();
      expect(setup.getCurrentConfig().gameMode).toBe('forts');

      setup.setCustomMaps(
        [
          {
            id: 'map-1',
            name: 'My Arena',
            mapSize: 'medium',
            biome: 'temperate',
            waterLevel: 5,
            spawnCount: 4,
            updatedAt: 1,
          },
        ],
        null,
      );
      parent.find((el) => el.dataset.customMapId === 'map-1')!.click();
      expect(setup.getCurrentConfig().customMapId).toBe('map-1');
      expectSideView();
      expect(setup.getCurrentConfig().customMapId).toBe('map-1');

      setup.dispose();
    });

    it('starts Side View on a fresh seed and the setup biome and size, leaving Custom Match alone', () => {
      const parent = new FakeElement('div');
      const onStartMatch = vi.fn();
      const setup = new SetupOverlay(parent as unknown as HTMLElement, {
        onPreviewChange: vi.fn(),
        onStartMatch,
      });
      const before = setup.getCurrentConfig();
      setup.setCustomMaps(
        [
          {
            id: 'map-1',
            name: 'Big Volcano',
            mapSize: 'large',
            biome: 'volcanic',
            waterLevel: 5,
            spawnCount: 4,
            updatedAt: 1,
          },
        ],
        null,
      );
      parent.find((el) => el.dataset.customMapId === 'map-1')!.click();
      const sideBtn = parent.find((el) => el.classList.contains('setup-sideview-btn'))!;
      sideBtn.click();
      sideBtn.click();
      const [first, second] = onStartMatch.mock.calls.map((c) => c[0] as MatchConfig);
      expect(first.seed).not.toBe(before.seed);
      expect(second.seed).not.toBe(first.seed);
      expect(first.biome).toBe(before.biome);
      expect(first.mapSize).toBe(before.mapSize);
      expect(setup.getCurrentConfig().seed).toBe(before.seed);
    });

    it('launches curated Allies vs Axis on Quick Play and enforces 2-4 teams & 1-8 countryballs (6 with 4 teams)', () => {
      const parent = new FakeElement('div');
      const onStartMatch = vi.fn();
      const setup = new SetupOverlay(parent as unknown as HTMLElement, {
        onPreviewChange: vi.fn(),
        onStartMatch,
      });

      // Quick Play curated default roster
      const quickBtn = parent.find((el) => el.classList.contains('setup-quickplay-btn'))!;
      quickBtn.click();
      expect(onStartMatch).toHaveBeenCalledTimes(1);
      const qpConfig = onStartMatch.mock.calls[0][0] as MatchConfig;
      expect(qpConfig.teams).toHaveLength(2);
      expect(qpConfig.teams[0].nations).toEqual(['poland', 'uk', 'usa', 'israel']);
      expect(qpConfig.teams[1].nations).toEqual(['germany', 'russia', 'nepal', 'reichtangle']);
      expect(qpConfig.teams[0].isCpu).toBe(false);
      expect(qpConfig.teams[1].isCpu).toBe(true);
      expect(qpConfig.crateIntervalTurns).toBe(2);

      // Add up to 4 teams
      const addTeamBtn = parent.find(
        (el) => el.tagName === 'BUTTON' && el.textContent.includes('+ Add Team'),
      )!;
      addTeamBtn.click();
      addTeamBtn.click();
      expect(setup.getCurrentConfig().teams).toHaveLength(4);
      expect(addTeamBtn.disabled).toBe(true);

      // Verify shape badges exist in expanded nation picker
      const badges = parent
        .findAll((el) => el.classList.contains('nation-shape-badge'))
        .map((el) => el.textContent);
      expect(badges).toEqual(expect.arrayContaining(['CUBE', 'BRICK', 'RAWR', 'SLAB']));

      // Add nations up to max 5 on the currently open team (team 4 started with 5 nations)
      for (let i = 0; i < 4; i++) {
        const polandPick = parent.find((el) => el.dataset.nationId === 'poland');
        if (polandPick && !polandPick.disabled) polandPick.click();
      }
      expect(setup.getCurrentConfig().teams[3].nations).toHaveLength(6);

      setup.dispose();
    });

    describe('team library', () => {
      const ASSET = 'a'.repeat(64) + '.png';
      const CLIP = 'b'.repeat(64) + '.wav';
      const saved = (n: number) => ({
        id: 'team_x',
        savedBy: 'Zed',
        savedAt: 1,
        data: {
          name: 'Saved <b>Crew',
          nations: Array.from({ length: n }, () => 'poland'),
          ballNames: ['Bolek'],
          graveStyle: 'obelisk' as const,
          victorySound: 'airhorn' as const,
          loserSound: 'raspberry' as const,
          media: { grave: ASSET, victory: CLIP },
        },
      });
      const mk = (online: boolean, cb: Record<string, unknown> = {}) => {
        const parent = new FakeElement('div');
        const items = [saved(8)];
        const teamLibrary = {
          online: () => online,
          list: () => items,
          save: vi.fn(async () => ({ ok: true as const, id: 'team_new' })),
          remove: vi.fn(async () => {
            items.length = 0;
            return { ok: true as const };
          }),
        };
        const media = {
          canRecord: true,
          uploadPicture: vi.fn(async () => ASSET),
          uploadClip: vi.fn(async () => CLIP),
          record: vi.fn(async () => null),
        };
        const setup = new SetupOverlay(parent as unknown as HTMLElement, {
          onPreviewChange: vi.fn(),
          onStartMatch: vi.fn(),
          teamLibrary,
          media,
          ...cb,
        });
        return { parent, setup, teamLibrary, media };
      };
      const lab = (p: FakeElement, prefix: string) =>
        p.findAll((el) => (el.attributes['aria-label'] ?? '').startsWith(prefix));
      const flush = () => new Promise((r) => setTimeout(r, 0));
      const loadFirst = (p: FakeElement) => {
        lab(p, 'Load a saved team into')[0].click();
        p.find((el) => (el.attributes['aria-label'] ?? '').startsWith('Load team '))!.click();
      };

      it('library controls are hidden when the library is offline', () => {
        const { parent } = mk(false);
        expect(lab(parent, 'Load a saved team into')).toHaveLength(0);
        expect(lab(parent, 'Save team')).toHaveLength(0);
        expect(lab(parent, 'Upload flag picture')).toHaveLength(0);
      });

      it('saving a new card creates a team', async () => {
        const { parent, teamLibrary } = mk(true);
        lab(parent, 'Save team')[0].click();
        await flush();
        expect(teamLibrary.save).toHaveBeenCalledTimes(1);
        const [team, id] = teamLibrary.save.mock.calls[0] as unknown as [{ graveStyle: string; media: object }, unknown];
        expect(id).toMatch(/^team_/); // assigned before the request, so a second Save overwrites
        expect(team.graveStyle).toBe('headstone');
        expect(team.media).toEqual({});
        expect(parent.find((el) => el.textContent === 'Saved ✓')).toBeDefined();
        lab(parent, 'Save team')[0].click();
        await flush();
        expect((teamLibrary.save.mock.calls as unknown[][])[1][1]).toBe(id);
      });

      it('a save answering after a Load leaves the loaded team\u2019s id on the card', async () => {
        const { parent, teamLibrary } = mk(true);
        let answer!: (r: { ok: true; id: string }) => void;
        teamLibrary.save.mockImplementationOnce(() => new Promise((r) => (answer = r)));
        lab(parent, 'Save team')[0].click();
        const first = (teamLibrary.save.mock.calls as unknown[][])[0][1] as string;
        loadFirst(parent);
        answer({ ok: true, id: first });
        await flush();
        lab(parent, 'Save team')[0].click();
        await flush();
        expect((teamLibrary.save.mock.calls as unknown[][])[1][1]).toBe('team_x');
      });

      it('loading a saved team fills the card, and Save overwrites that id', async () => {
        const { parent, setup, teamLibrary } = mk(true);
        const before = setup.getCurrentConfig().teams[0];
        loadFirst(parent);
        const t = setup.getCurrentConfig().teams[0];
        expect(t.name).toBe('Saved <b>Crew');
        expect(t.nations).toHaveLength(8);
        expect(t.ballNames).toEqual(['Bolek']);
        expect([t.graveStyle, t.victorySound, t.loserSound]).toEqual(['obelisk', 'airhorn', 'raspberry']);
        expect(t.media).toEqual({ grave: ASSET, victory: CLIP });
        expect([t.color, t.isCpu]).toEqual([before.color, before.isCpu]);
        lab(parent, 'Save team')[0].click();
        await flush();
        expect((teamLibrary.save.mock.calls as unknown[][])[0][1]).toBe('team_x');
      });

      it('loading an 8-ball team with 4 teams shows the cap note', () => {
        const { parent } = mk(true);
        const add = () => parent.find((el) => el.tagName === 'BUTTON' && el.textContent.includes('+ Add Team'))!.click();
        add();
        add();
        loadFirst(parent);
        expect(parent.find((el) => el.classList.contains('team-over-cap-note'))!.textContent).toBe(
          'Only the first 6 play with 4 teams.',
        );
      });

      it('uploading a grave picture sets media.grave and selects "Uploaded picture"; a built-in clears it', async () => {
        const { parent, setup, media } = mk(true);
        // first image input is the flag row, second the grave row
        const graveInput = parent.findAll((el) => el.type === 'file' && el.accept === 'image/*')[1];
        graveInput.files = [{ text: async () => '' }];
        graveInput.dispatch('change');
        await flush();
        expect(media.uploadPicture).toHaveBeenCalledTimes(1);
        expect(setup.getCurrentConfig().teams[0].media).toEqual({ grave: ASSET });
        const sel = lab(parent, 'Grave style for')[0];
        expect(sel.value).toBe('uploaded');
        expect(sel.children.find((o) => o.value === 'uploaded')!.textContent).toBe('Uploaded picture');
        sel.value = 'cross';
        sel.dispatch('change');
        expect(setup.getCurrentConfig().teams[0].media).toBeUndefined();
        expect(sel.children.find((o) => o.value === 'uploaded')).toBeUndefined();
      });

      it('shows an upload error in the status line and previews an uploaded clip by url', async () => {
        const onPreviewTeamSound = vi.fn();
        const { parent, media } = mk(true, { onPreviewTeamSound });
        media.uploadClip.mockRejectedValueOnce(new Error('That file is too big.'));
        const clipInput = parent.findAll((el) => el.type === 'file' && el.accept === 'audio/*')[0];
        clipInput.files = [{ text: async () => '' }];
        clipInput.dispatch('change');
        await flush();
        expect(parent.find((el) => el.textContent === 'That file is too big.')).toBeDefined();
        loadFirst(parent);
        lab(parent, 'Preview victory sound')[0].click();
        expect(onPreviewTeamSound).toHaveBeenCalledWith('victory', 'airhorn', `/api/library/assets/${CLIP}`);
      });

      it('a re-render during a pending upload keeps controls disabled and the status, and a Load cannot clobber it', async () => {
        const { parent, setup, media } = mk(true);
        let done!: (id: string) => void;
        media.uploadPicture.mockImplementationOnce(() => new Promise<string>((r) => (done = r)));
        const graveInput = parent.findAll((el) => el.type === 'file' && el.accept === 'image/*')[1];
        graveInput.files = [{ text: async () => '' }];
        graveInput.dispatch('change');
        await flush();
        setup.refreshTeamLibrary();
        const upload = lab(parent, 'Upload grave picture')[0];
        expect(upload.disabled).toBe(true);
        expect(lab(parent, 'Load a saved team into')[0].disabled).toBe(true);
        expect(parent.find((el) => el.textContent === 'Uploading\u2026')).toBeDefined();
        lab(parent, 'Load a saved team into')[0].click();
        done(ASSET);
        await flush();
        expect(setup.getCurrentConfig().teams[0].media).toEqual({ grave: ASSET });
        expect(setup.getCurrentConfig().teams[0].name).not.toBe('Saved <b>Crew');
        expect(lab(parent, 'Upload grave picture')[0].disabled).toBe(false);
      });

      it('config carries media', () => {
        const { parent, setup } = mk(true);
        expect(setup.getCurrentConfig().teams[0].media).toBeUndefined();
        loadFirst(parent);
        expect(setup.getCurrentConfig().teams[0].media).toEqual({ grave: ASSET, victory: CLIP });
      });

      it('two-click delete in the library menu', async () => {
        const { parent, teamLibrary } = mk(true);
        lab(parent, 'Load a saved team into')[0].click();
        const del = lab(parent, 'Delete saved team')[0];
        del.click();
        expect(teamLibrary.remove).not.toHaveBeenCalled();
        expect(del.textContent).toBe('Delete?');
        expect(del.getAttribute('aria-label')).toBe('Confirm delete saved team Saved <b>Crew');
        del.click();
        await flush();
        expect(teamLibrary.remove).toHaveBeenCalledWith('team_x');
        expect(lab(parent, 'Load team ')).toHaveLength(0);
      });

      it('a failed team delete resets the button and shows why, and the error survives a re-render', async () => {
        const { parent, setup, teamLibrary } = mk(true);
        teamLibrary.remove.mockResolvedValueOnce({ ok: false, error: 'Server library is read-only.' } as never);
        teamLibrary.remove.mockRejectedValueOnce('boom');
        lab(parent, 'Load a saved team into')[0].click();
        const del = lab(parent, 'Delete saved team')[0];
        for (const why of ['Server library is read-only.', 'Delete failed.']) {
          del.click(); // arms again: a reset button never deletes on one click
          expect(del.textContent).toBe('Delete?');
          del.click();
          expect(del.disabled).toBe(true);
          await flush();
          expect(del.textContent).toBe('\u00d7');
          expect(del.disabled).toBe(false);
          expect(del.getAttribute('aria-label')).toBe('Delete saved team Saved <b>Crew');
          expect(parent.find((el) => el.classList.contains('team-library-status'))!.textContent).toBe(why);
        }
        expect(teamLibrary.remove).toHaveBeenCalledTimes(2);
        setup.refreshTeamLibrary();
        expect(parent.find((el) => el.classList.contains('team-library-status'))!.textContent).toBe('Delete failed.');
      });

      it('a save that finishes after a re-render updates the new row', async () => {
        const { parent, setup, teamLibrary } = mk(true);
        let done!: (v: { ok: true; id: string }) => void;
        teamLibrary.save.mockImplementationOnce(() => new Promise((r) => (done = r)));
        lab(parent, 'Save team')[0].click();
        setup.refreshTeamLibrary();
        const status = () => parent.find((el) => el.classList.contains('team-library-status'))!;
        expect(status().textContent).toBe('Saving\u2026');
        done({ ok: true, id: 'team_new' });
        await flush();
        expect(status().textContent).toBe('Saved \u2713');
      });

      it('"Saved ✓" clears on the next re-render', async () => {
        const { parent, setup } = mk(true);
        lab(parent, 'Save team')[0].click();
        await flush();
        const status = () => parent.find((el) => el.classList.contains('team-library-status'))!;
        expect(status().textContent).toBe('Saved \u2713');
        setup.refreshTeamLibrary();
        expect(status().textContent).toBe('');
      });

      it('saving twice before the first save answers stores one team', async () => {
        const { parent, setup, teamLibrary } = mk(true);
        teamLibrary.save.mockImplementationOnce(() => new Promise<never>(() => {}));
        lab(parent, 'Save team')[0].click();
        setup.refreshTeamLibrary();
        lab(parent, 'Save team')[0].click();
        await flush();
        const [first, second] = (teamLibrary.save.mock.calls as unknown[][]).map((c) => c[1]);
        expect(first).toMatch(/^team_/);
        expect(second).toBe(first);
      });

      it('the media status line is a live region', () => {
        const { parent } = mk(true);
        expect(parent.find((el) => el.classList.contains('team-media-status'))!.getAttribute('role')).toBe('status');
      });

      it('library messages are said by one persistent announcer', async () => {
        const { parent, setup, teamLibrary } = mk(true);
        const announcers = () => parent.findAll((el) => el.classList.contains('sr-only') && el.getAttribute('role') === 'status');
        expect(announcers()).toHaveLength(1);
        const first = announcers()[0];
        expect(parent.find((el) => el.classList.contains('team-library-status'))!.getAttribute('role')).toBeNull();
        // Written in the same tick as a re-render: still said.
        lab(parent, 'Save team')[0].click();
        setup.refreshTeamLibrary();
        expect(announcers()).toEqual([first]);
        expect(first.textContent).toBe('Saving\u2026');
        await flush();
        expect(first.textContent).toBe('Saved \u2713');
        // The same message twice still changes the text, so it is said again.
        teamLibrary.remove.mockResolvedValue({ ok: false, error: 'No room.' } as never);
        lab(parent, 'Load a saved team into')[0].click();
        const del = lab(parent, 'Delete saved team')[0];
        const said: string[] = [];
        for (let i = 0; i < 2; i++) {
          del.click();
          del.click();
          await flush();
          said.push(first.textContent);
        }
        expect(said[0]).not.toBe(said[1]);
        expect(said.map((t) => t.trim())).toEqual(['No room.', 'No room.']);
      });

      const mkControls = (over: Partial<TeamMediaDeps> = {}) => {
        const team: TeamConfig = makeTestConfig().teams[0];
        const deps: TeamMediaDeps = {
          canRecord: true,
          uploadPicture: vi.fn(async () => null),
          uploadClip: vi.fn(async () => null),
          record: vi.fn(async () => null),
          onChange: vi.fn(),
          jobs: new WeakMap(),
          ...over,
        };
        const root = buildTeamMediaControls(team, deps) as unknown as FakeElement;
        return {
          team,
          deps,
          buttons: root.findAll((el) => el.tagName === 'BUTTON'),
          status: root.find((el) => el.classList.contains('team-media-status'))!,
        };
      };

      it('Rec is absent when recording is unavailable', () => {
        expect(mkControls().buttons.some((b) => b.textContent === '\u25cf Rec')).toBe(true);
        expect(mkControls({ canRecord: false }).buttons.some((b) => b.textContent === '\u25cf Rec')).toBe(false);
      });

      it('recording shows Recording\u2026, then Uploading\u2026, then sets the clip', async () => {
        let recorded!: (b: Blob) => void;
        let uploaded!: (id: string) => void;
        const { team, deps, buttons, status } = mkControls({
          record: () => new Promise<Blob>((r) => (recorded = r)),
          uploadClip: () => new Promise<string>((r) => (uploaded = r)),
        });
        buttons.find((b) => b.textContent === '\u25cf Rec')!.click();
        expect(status.textContent).toBe('Recording\u2026');
        expect(buttons.every((b) => b.disabled)).toBe(true);
        recorded(new Blob(['x']));
        await flush();
        expect(status.textContent).toBe('Uploading\u2026');
        uploaded('v.wav');
        await flush();
        expect(team.media?.victory).toBe('v.wav');
        expect(deps.onChange).toHaveBeenCalled();
        expect(buttons.some((b) => b.disabled)).toBe(false);
      });

      it('a cancelled recording changes nothing', async () => {
        const { team, deps, buttons, status } = mkControls();
        buttons.find((b) => b.textContent === '\u25cf Rec')!.click();
        await flush();
        expect(team.media?.victory).toBeUndefined();
        expect(deps.uploadClip).not.toHaveBeenCalled();
        expect(deps.jobs.get(team)).toEqual({ busy: false, msg: '' });
        expect(status.textContent).toBe('');
        expect(buttons.some((b) => b.disabled)).toBe(false);
      });
    });

    describe('custom countries', () => {
      const FLAGA = 'a'.repeat(64) + '.png';
      const country = (n: string) => ({ name: n, flag: FLAGA, accessory: 'fez' as const, quips: {} });
      const mk = (online = true) => {
        const parent = new FakeElement('div');
        const items = [
          { id: 'k1', nationId: 'c_k1', country: country('Kappa') },
          { id: 'k2', nationId: 'c_k2', country: country('Lambda') },
        ];
        registerCustomNations({ c_k1: country('Kappa'), c_k2: country('Lambda'), c_k3: country('Mu') });
        const countryLibrary = {
          online: () => online,
          list: () => items,
          save: vi.fn(async () => {
            items.push({ id: 'k3', nationId: 'c_k3', country: country('Mu') });
            return { ok: true as const, id: 'k3' };
          }),
          remove: vi.fn(async () => ({ ok: true })),
        };
        const uploadPicture = vi.fn(async () => FLAGA as string | null);
        const setup = new SetupOverlay(parent as unknown as HTMLElement, {
          onPreviewChange: vi.fn(),
          onStartMatch: vi.fn(),
          countryLibrary,
          media: { canRecord: false, uploadPicture, uploadClip: vi.fn(), record: vi.fn() },
        });
        parent.findAll((el) => el.classList.contains('roster-add-toggle'))[0].click();
        return { parent, setup, countryLibrary };
      };
      const lab = (p: FakeElement, l: string) => p.findAll((el) => el.attributes['aria-label'] === l);
      const tiles = (p: FakeElement) => p.findAll((el) => el.classList.contains('nation-pick-btn'));
      const flush = () => new Promise((r) => setTimeout(r, 0));

      it('shows a tile per library country plus a New country tile; clicking adds it', () => {
        const { parent, setup } = mk();
        expect(tiles(parent).filter((t) => !t.classList.contains('nation-pick-new'))).toHaveLength(28);
        expect(parent.findAll((el) => el.classList.contains('nation-pick-new'))).toHaveLength(1);
        parent.find((el) => el.dataset.nationId === 'c_k1')!.click();
        expect(setup.getCurrentConfig().teams[0].nations.at(-1)).toBe('c_k1');
        const chip = parent.find((el) => el.classList.contains('roster-chip') && el.textContent.includes('Kappa'))!;
        expect(chip).toBeDefined();
        expect(chip.find((e) => e.src === `/api/library/assets/${FLAGA}`)).toBeDefined();
      });

      it('x arms for 3s then deletes without adding the country', async () => {
        vi.useFakeTimers();
        const { parent, countryLibrary, setup } = mk();
        const before = setup.getCurrentConfig().teams[0].nations.length;
        const del = lab(parent, 'Delete country Kappa')[0];
        del.click();
        expect(del.textContent).toBe('Delete?');
        vi.advanceTimersByTime(3100);
        expect(del.textContent).toBe('×');
        del.click();
        expect(countryLibrary.remove).not.toHaveBeenCalled();
        lab(parent, 'Confirm delete country Kappa')[0].click();
        expect(countryLibrary.remove).toHaveBeenCalledWith('k1');
        expect(setup.getCurrentConfig().teams[0].nations).toHaveLength(before);
      });

      it('a failed country delete re-arms the button and says why', async () => {
        const { parent, countryLibrary } = mk();
        countryLibrary.remove.mockResolvedValueOnce({ ok: false });
        countryLibrary.remove.mockRejectedValueOnce(new Error('boom'));
        const notice = () => parent.find((el) => el.classList.contains('nation-picker-notice'))!;
        for (let i = 0; i < 2; i++) {
          const del = lab(parent, 'Delete country Kappa')[0];
          del.click();
          del.click();
          await flush();
          expect(del.textContent).toBe('\u00d7');
          expect(del.disabled).toBe(false);
          expect(notice().textContent).toBe('Country delete failed.');
          expect(parent.find((el) => el.dataset.nationId === 'c_k1')).toBeDefined();
        }
        expect(countryLibrary.remove).toHaveBeenCalledTimes(2);
      });

      it('saving a country into a full team says it was not added', async () => {
        const { parent, setup } = mk();
        for (let i = 0; i < 6; i++) parent.find((el) => el.dataset.nationId === 'poland')!.click();
        const before = [...setup.getCurrentConfig().teams[0].nations];
        expect(before).toHaveLength(8);
        parent.find((el) => el.classList.contains('nation-pick-new'))!.click();
        const name = lab(parent, 'Country name')[0];
        name.value = 'Mu';
        name.dispatch('input');
        const file = lab(parent, 'Flag picture')[0];
        file.files = [{ text: async () => '' }];
        file.dispatch('change');
        await flush();
        lab(parent, 'Save country')[0].click();
        await flush();
        expect(setup.getCurrentConfig().teams[0].nations).toEqual(before);
        expect(parent.find((el) => el.classList.contains('nation-picker-notice'))!.textContent).toBe(
          'Saved to your library, but the team is full.',
        );
      });

      it('a failed country delete says so under the country tiles', async () => {
        const { parent, countryLibrary } = mk();
        countryLibrary.remove.mockResolvedValueOnce({ ok: false });
        lab(parent, 'Delete country Kappa')[0].click();
        lab(parent, 'Confirm delete country Kappa')[0].click();
        await flush();
        const status = () => parent.findAll((el) => el.classList.contains('nation-picker-notice'))[0];
        expect(status().textContent).toBe('Country delete failed.');
        expect(status().classList.contains('error')).toBe(true); // (pin)
        expect(parent.find((el) => el.classList.contains('custom-map-notice'))!.textContent).toBe('');
        parent.find((el) => el.dataset.nationId === 'poland')!.click();
        expect(status().textContent).toBe('');
      });

      it('a country delete that fails after the picker closed falls back to the custom-maps notice', async () => {
        const { parent, countryLibrary } = mk();
        let resolve!: (v: { ok: boolean }) => void;
        countryLibrary.remove.mockReturnValueOnce(new Promise((r) => (resolve = r)));
        lab(parent, 'Delete country Kappa')[0].click();
        lab(parent, 'Confirm delete country Kappa')[0].click();
        parent.findAll((el) => el.classList.contains('roster-add-toggle'))[0].click();
        expect(parent.findAll((el) => el.classList.contains('nation-picker-notice'))).toHaveLength(0);
        resolve({ ok: false });
        await flush();
        expect(parent.find((el) => el.classList.contains('custom-map-notice'))!.textContent).toBe('Country delete failed.');
      });

      it('saving into a full team says so under the country tiles, and it clears on the next re-render', async () => {
        const { parent, setup } = mk();
        for (let i = 0; i < 6; i++) parent.find((el) => el.dataset.nationId === 'poland')!.click();
        parent.find((el) => el.classList.contains('nation-pick-new'))!.click();
        const name = lab(parent, 'Country name')[0];
        name.value = 'Mu';
        name.dispatch('input');
        const file = lab(parent, 'Flag picture')[0];
        file.files = [{ text: async () => '' }];
        file.dispatch('change');
        await flush();
        lab(parent, 'Save country')[0].click();
        await flush();
        const status = () => parent.findAll((el) => el.classList.contains('nation-picker-notice'))[0];
        expect(status().textContent).toBe('Saved to your library, but the team is full.');
        setup.refreshTeamLibrary();
        expect(status().textContent).toBe('');
      });

      it('New country is disabled offline', () => {
        const { parent } = mk(false);
        const n = parent.find((el) => el.classList.contains('nation-pick-new'))!;
        expect(n.disabled).toBe(true);
        expect(n.title).toBe("Needs the game server's library");
      });

      it('saving a new country adds it to the open team', async () => {
        const { parent, setup } = mk();
        parent.find((el) => el.classList.contains('nation-pick-new'))!.click();
        const name = lab(parent, 'Country name')[0];
        name.value = 'Mu';
        name.dispatch('input');
        const file = lab(parent, 'Flag picture')[0];
        file.files = [{ text: async () => '' }];
        file.dispatch('change');
        await flush();
        lab(parent, 'Save country')[0].click();
        await flush();
        expect(setup.getCurrentConfig().teams[0].nations.at(-1)).toBe('c_k3');
        expect(lab(parent, 'Country name')).toHaveLength(0);
        expect(tiles(parent).filter((t) => !t.classList.contains('nation-pick-new'))).toHaveLength(29);
      });

      it('opening New country on another team moves the editor, keeping fields, and saves to that team', async () => {
        const { parent, setup, countryLibrary } = mk();
        let resolve!: (v: { ok: true; id: string }) => void;
        countryLibrary.save.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
        const openTeam = (i: number) => {
          const t = parent.findAll(
            (el) => el.classList.contains('roster-add-toggle') && !el.classList.contains('roster-names-toggle'),
          );
          if (t[i].textContent.startsWith('+')) t[i].click();
        };
        const newTile = () => parent.find((el) => el.classList.contains('nation-pick-new'))!;
        newTile().click();
        const name = lab(parent, 'Country name')[0];
        name.value = 'Mu';
        name.dispatch('input');
        const file = lab(parent, 'Flag picture')[0];
        file.files = [{ text: async () => '' }];
        file.dispatch('change');
        await flush();
        lab(parent, 'Save country')[0].click();
        openTeam(1);
        newTile().click();
        expect(lab(parent, 'Country name')).toHaveLength(1);
        expect(lab(parent, 'Country name')[0].value).toBe('Mu');
        const before = setup.getCurrentConfig().teams.map((t) => t.nations.length);
        resolve({ ok: true, id: 'k3' });
        await flush();
        const after = setup.getCurrentConfig().teams;
        expect(after[1].nations.at(-1)).toBe('c_k3');
        expect(after[0].nations).toHaveLength(before[0]);
      });

      it('removing the team the editor is on moves it to the first team, keeping fields', () => {
        const { parent } = mk();
        parent.find((el) => el.tagName === 'BUTTON' && el.textContent.includes('+ Add Team'))!.click();
        parent.find((el) => el.classList.contains('nation-pick-new'))!.click();
        lab(parent, 'Country name')[0].value = 'Draft';
        parent.findAll((el) => (el.attributes['aria-label'] ?? '').startsWith('Remove '))[2].click();
        expect(lab(parent, 'Country name')).toHaveLength(1);
        expect(lab(parent, 'Country name')[0].value).toBe('Draft');
      });

      it('keeps editor fields across a setup re-render', () => {
        const { parent, setup } = mk();
        parent.find((el) => el.classList.contains('nation-pick-new'))!.click();
        lab(parent, 'Country name')[0].value = 'Draft';
        setup.refreshTeamLibrary();
        expect(lab(parent, 'Country name')[0].value).toBe('Draft');
      });
    });

    describe('team identity', () => {
      const mk = (cb: Record<string, unknown> = {}) => {
        const parent = new FakeElement('div');
        const setup = new SetupOverlay(parent as unknown as HTMLElement, {
          onPreviewChange: vi.fn(),
          onStartMatch: vi.fn(),
          ...cb,
        });
        return { parent, setup };
      };
      const byLabel = (p: FakeElement, prefix: string) =>
        p.findAll((el) => (el.attributes['aria-label'] ?? '').startsWith(prefix));
      const grow = (p: FakeElement, teamIdx: number, n: number) => {
        const toggles = () => p.findAll((el) => el.classList.contains('roster-add-toggle'));
        if (toggles()[teamIdx].textContent.startsWith('+')) toggles()[teamIdx].click();
        for (let i = 0; i < n; i++) {
          const pick = p.find((el) => el.dataset.nationId === 'poland')!;
          pick.click();
        }
      };
      const add = (p: FakeElement) =>
        p.find((el) => el.tagName === 'BUTTON' && el.textContent.includes('+ Add Team'))!.click();

      const played = { played: 1, won: 1, damage: 0, wonWith: ['poland'] };
      const pick = (p: FakeElement, label: string, value: string) => {
        const select = p.find((el) => el.attributes['aria-label'] === label)!;
        select.value = value;
        select.dispatch('change');
      };
      const openNames = (p: FakeElement) => p.find((el) => el.textContent === '\u270E Names & skins')!.click();

      it('lists locked skins with how to unlock them', () => {
        const { parent } = mk({ skinProgress: () => played });
        openNames(parent);
        const select = byLabel(parent, 'Skin for ')[0];
        const option = (id: string) => select.findAll((el) => el.tagName === 'OPTION' && el.value === id)[0];
        expect(option('camo').disabled).toBe(false);
        expect(option('camo').textContent).toBe('Camo');
        expect(option('tiger').disabled).toBe(true);
        expect(option('tiger').textContent).toBe('Tiger (finish 10 matches)');
        expect(option('golden').disabled).toBe(false); // ball 1 is Poland
      });

      it('dresses one ball, and keeps each skin with its ball when another leaves', () => {
        const { parent, setup } = mk({ skinProgress: () => played });
        openNames(parent);
        const name = setup.getCurrentConfig().teams[0].name;
        pick(parent, `Skin for ${name} ball 1`, 'golden');
        pick(parent, `Skin for ${name} ball 3`, 'frost');
        expect(setup.getCurrentConfig().teams[0].ballSkins).toEqual(['golden', 'classic', 'frost']);
        parent.findAll((el) => el.classList.contains('roster-chip'))[1].click();
        expect(setup.getCurrentConfig().teams[0].ballSkins).toEqual(['golden', 'frost']);
      });

      it('dresses the whole team at once, leaving out balls that have not unlocked the skin', () => {
        const { parent, setup } = mk({ skinProgress: () => played });
        const { name, nations } = setup.getCurrentConfig().teams[0];
        pick(parent, `Team skin for ${name}`, 'camo');
        expect(setup.getCurrentConfig().teams[0].ballSkins).toEqual(nations.map(() => 'camo'));
        pick(parent, `Team skin for ${name}`, 'golden'); // won with Poland only
        expect(setup.getCurrentConfig().teams[0].ballSkins).toEqual(
          nations.map((n) => (n === 'poland' ? 'golden' : 'camo')),
        );
        pick(parent, `Team skin for ${name}`, 'classic');
        expect(setup.getCurrentConfig().teams[0]).not.toHaveProperty('ballSkins');
      });

      it('grows a 2-team roster to 8 and ignores a 9th pick', () => {
        const { parent, setup } = mk();
        grow(parent, 0, 6);
        expect(setup.getCurrentConfig().teams[0].nations).toHaveLength(8);
        expect(parent.find((el) => el.textContent === 'Done (8/8)')).toBeDefined();
        parent.find((el) => el.dataset.nationId === 'poland')!.click();
        expect(setup.getCurrentConfig().teams[0].nations).toHaveLength(8);
      });

      it('adding a 4th team caps 8-ball rosters and removing it restores them', () => {
        const { parent, setup } = mk();
        grow(parent, 0, 4);
        add(parent);
        add(parent);
        const note = parent.find((el) => el.classList.contains('team-over-cap-note'))!;
        expect(note.textContent).toBe('Only the first 6 play with 4 teams.');
        expect(setup.getCurrentConfig().teams[0].nations).toHaveLength(6);
        byLabel(parent, 'Remove ')[3].click();
        expect(parent.find((el) => el.classList.contains('team-over-cap-note'))).toBeUndefined();
        byLabel(parent, 'Remove ')[2].click();
        expect(setup.getCurrentConfig().teams[0].nations).toHaveLength(8);
      });

      it('removing a middle ball keeps the other names in place', () => {
        const { parent, setup } = mk();
        parent.find((el) => el.textContent === '\u270E Names & skins')!.click();
        const inputs = () => byLabel(parent, 'Name for ');
        inputs()[0].value = 'A';
        inputs()[0].dispatch('input');
        inputs()[2].value = 'C';
        inputs()[2].dispatch('input');
        parent.findAll((el) => el.classList.contains('roster-chip'))[1].click();
        const t = setup.getCurrentConfig().teams[0];
        expect(t.nations).toEqual(['poland', 'usa', 'israel']);
        expect(t.ballNames).toEqual(['A', 'C']);
      });

      it('typing a ball name refreshes chips and placeholders in place', () => {
        const { parent } = mk();
        // team 0 default: poland, uk, usa, israel -> add a 2nd Poland
        grow(parent, 0, 1);
        parent.find((el) => el.textContent === '\u270E Names & skins')!.click();
        const inputs = () => byLabel(parent, 'Name for ');
        const before = inputs()[0];
        expect(inputs()[4].placeholder).toBe('Poland 2');
        before.value = 'Bolek';
        before.dispatch('input');
        expect(inputs()[0]).toBe(before);
        const chips = parent.findAll((el) => el.classList.contains('roster-chip'));
        expect(chips[0].textContent).toContain('Bolek');
        expect(inputs()[4].placeholder).toBe('Poland');
      });

      it('pickers set grave and sounds, and preview calls back', () => {
        const onPreviewTeamSound = vi.fn();
        const { parent, setup } = mk({ onPreviewTeamSound });
        const d = setup.getCurrentConfig().teams[0];
        expect([d.graveStyle, d.victorySound, d.loserSound]).toEqual(['headstone', 'fanfare', 'trombone']);
        const sel = (p: string) => byLabel(parent, p)[0];
        sel('Grave style for').value = 'obelisk';
        sel('Grave style for').dispatch('change');
        sel('Victory sound for').value = 'airhorn';
        sel('Victory sound for').dispatch('change');
        sel('Loser sound for').value = 'raspberry';
        sel('Loser sound for').dispatch('change');
        const t = setup.getCurrentConfig().teams[0];
        expect([t.graveStyle, t.victorySound, t.loserSound]).toEqual(['obelisk', 'airhorn', 'raspberry']);
        byLabel(parent, 'Preview victory sound')[0].click();
        expect(onPreviewTeamSound).toHaveBeenCalledWith('victory', 'airhorn');
        byLabel(parent, 'Preview loser sound')[0].click();
        expect(onPreviewTeamSound).toHaveBeenCalledWith('loser', 'raspberry');
      });

      it('Setup Roster and Names toggles report aria-expanded', () => {
        const { parent } = mk();
        for (const cls of ['roster-add-toggle', 'roster-names-toggle']) {
          const find = () => parent.find((el) => el.classList.contains(cls))!;
          const open = find().getAttribute('aria-expanded') === 'true';
          find().click();
          expect(find().getAttribute('aria-expanded')).toBe(String(!open));
          find().click();
          expect(find().getAttribute('aria-expanded')).toBe(String(open));
        }
      });

      it('Setup previews and ball names name the team', () => {
        const { parent, setup } = mk();
        const n = setup.getCurrentConfig().teams[0].name;
        expect(byLabel(parent, `Preview victory sound for ${n}`)).toHaveLength(1);
        expect(byLabel(parent, `Preview loser sound for ${n}`)).toHaveLength(1);
        parent.find((el) => el.textContent === '\u270E Names & skins')!.click();
        expect(byLabel(parent, `Name for ${n} ball 1`)).toHaveLength(1);
      });

      it('Setup over-cap label is clamped and chips say who sits out', () => {
        const { parent } = mk();
        grow(parent, 0, 4);
        add(parent);
        add(parent);
        const toggle = parent.find((el) => el.classList.contains('roster-add-toggle'))!;
        expect(toggle.textContent).toBe('+ Roster (6/6)');
        const chips = parent.findAll((el) => el.classList.contains('roster-chip')).slice(0, 8);
        expect(chips[6].title.endsWith('(sits out: only the first 6 play)')).toBe(true);
        expect(chips[5].title.includes('sits out')).toBe(false);
        expect(chips[0].title).toBe('Click to remove Poland');
      });

      it('Setup crowding warning on a small custom map (pins)', () => {
        const { parent, setup } = mk();
        add(parent); add(parent);
        grow(parent, 0, 2);
        grow(parent, 1, 2);
        grow(parent, 2, 1);
        setup.setCustomMaps(
          [{ id: 'm1', name: 'Bunker', mapSize: 'small', biome: 'alpine', waterLevel: 6, spawnCount: 4, updatedAt: 1 }],
          'm1',
        );
        const warn = parent.find((el) => el.classList.contains('crowding-warning'))!;
        expect(warn.style.display).not.toBe('none');
        expect(warn.textContent).toContain('Crowded');
      });

      it('3rd and 4th team presets field the ten new countries within the caps', () => {
        const { parent, setup } = mk();
        add(parent); add(parent);
        const t = setup.getCurrentConfig().teams;
        expect(t[2]).toMatchObject({ name: 'Coalition', nations: ['spain', 'netherlands', 'switzerland', 'greece', 'turkey'] });
        expect(t[3]).toMatchObject({ name: 'Entente', nations: ['mexico', 'egypt', 'india', 'australia', 'south_korea'] });
        expect(t.every((team) => team.nations.length <= teamSizeCap(4))).toBe(true);
        expect(t.reduce((s, team) => s + team.nations.length, 0)).toBeLessThanOrEqual(MAX_TOTAL_BALLS);
      });

      it('adding a team after removing Coalition brings Coalition back, not a second Entente', () => {
        const { parent, setup } = mk();
        add(parent); add(parent);
        parent.findAll((el) => el.classList.contains('team-remove-btn'))[0].click(); // first removable card = Coalition
        add(parent);
        expect(setup.getCurrentConfig().teams.map((t) => t.name).slice(2).sort()).toEqual(['Coalition', 'Entente']);
      });

      it('warns about crowding only on a Small map', () => {
        const { parent } = mk();
        add(parent);
        grow(parent, 0, 2);
        grow(parent, 1, 2);
        grow(parent, 2, 1);
        const warn = () => parent.find((el) => el.classList.contains('crowding-warning'))!;
        parent.find((el) => el.dataset.mapSize === 'small')!.click();
        expect(warn().style.display).not.toBe('none');
        expect(warn().textContent).toBe('\u26A0 Crowded: 18 balls on a Small map');
        parent.find((el) => el.dataset.mapSize === 'medium')!.click();
        expect(warn().style.display).toBe('none');
      });
    });

    describe('country maps, biome suggestions, and preview deduplication', () => {
      it('applies stateless suggested biomes on Single Country selection and preserves manual biome overrides', () => {
        const parent = new FakeElement('div');
        const onPreviewChange = vi.fn();
        const setup = new SetupOverlay(parent as unknown as HTMLElement, {
          onPreviewChange,
          onStartMatch: vi.fn(),
        });

        // Start in Procedural with manual Alpine biome
        parent.find((el) => el.dataset.biome === 'alpine')!.click();
        expect(setup.getCurrentConfig().biome).toBe('alpine');

        // Enter Single Country -> defaults to Italy (defaultBiome: temperate) and auto-switches biome
        parent.find((el) => el.dataset.mapMode === 'single')!.click();
        expect(setup.getCurrentConfig().preset).toBe('country');
        expect(setup.getCurrentConfig().countryMap).toEqual({
          layout: 'single',
          countries: ['italy'],
        });
        expect(setup.getCurrentConfig().biome).toBe('temperate');

        // Click Egypt -> auto-switches to desert (biome matched previous suggestion 'temperate')
        parent.find((el) => el.dataset.countryId === 'egypt')!.click();
        expect(setup.getCurrentConfig().countryMap).toEqual({
          layout: 'single',
          countries: ['egypt'],
        });
        expect(setup.getCurrentConfig().biome).toBe('desert');

        // Click Japan -> auto-switches to volcanic
        parent.find((el) => el.dataset.countryId === 'japan')!.click();
        expect(setup.getCurrentConfig().biome).toBe('volcanic');

        // Manually override biome to Alpine
        parent.find((el) => el.dataset.biome === 'alpine')!.click();
        expect(setup.getCurrentConfig().biome).toBe('alpine');

        // Click Egypt -> manual Alpine biome is preserved!
        parent.find((el) => el.dataset.countryId === 'egypt')!.click();
        expect(setup.getCurrentConfig().countryMap).toEqual({
          layout: 'single',
          countries: ['egypt'],
        });
        expect(setup.getCurrentConfig().biome).toBe('alpine');

        // Leave Single Country to Procedural and re-enter -> re-enables auto-suggestion
        parent.find((el) => el.dataset.mapMode === 'procedural')!.click();
        expect(setup.getCurrentConfig().preset).toBe('shattered_archipelago');
        expect(setup.getCurrentConfig().countryMap).toBeUndefined();

        parent.find((el) => el.dataset.mapMode === 'single')!.click();
        expect(setup.getCurrentConfig().countryMap).toEqual({
          layout: 'single',
          countries: ['egypt'],
        });
        expect(setup.getCurrentConfig().biome).toBe('desert');

        setup.dispose();
      });

      it('supports Country Mix (Islands/Joined, Match Team Countries, Random Mix) and deduplicates previews on team edits', () => {
        const parent = new FakeElement('div');
        const onPreviewChange = vi.fn();
        const setup = new SetupOverlay(parent as unknown as HTMLElement, {
          onPreviewChange,
          onStartMatch: vi.fn(),
        });

        // Switch to Country Mix
        parent.find((el) => el.dataset.mapMode === 'mix')!.click();
        expect(onPreviewChange).toHaveBeenCalledTimes(1);
        expect(setup.getCurrentConfig().preset).toBe('country');
        expect(setup.getCurrentConfig().countryMap).toEqual({
          layout: 'islands',
          countries: ['poland', 'germany'],
        });

        // Switch layout to Joined
        parent.find((el) => el.dataset.countryLayout === 'joined')!.click();
        expect(onPreviewChange).toHaveBeenCalledTimes(2);
        expect(setup.getCurrentConfig().countryMap).toEqual({
          layout: 'joined',
          countries: ['poland', 'germany'],
        });

        // Enable Match Team Countries
        const teamCb = parent.find((el) => el.dataset.mapAction === 'team-countries')!;
        teamCb.checked = true;
        teamCb.dispatch('change');
        // Note: initial default teams start with poland & germany, so resolved countries match ['poland', 'germany']
        expect(setup.getCurrentConfig().countryMap?.useTeamCountries).toBe(true);
        const callsBeforeUnrelated = onPreviewChange.mock.calls.length;

        // Unrelated team edits (ball name, grave style, opening Names drawer) MUST NOT trigger preview rebuild
        parent.find((el) => el.textContent === '\u270E Names & skins')!.click();
        const ballInput = parent.find(
          (el) => (el.attributes['aria-label'] ?? '').startsWith('Name for '),
        )!;
        ballInput.value = 'WingedOne';
        ballInput.dispatch('input');
        const graveSel = parent.find(
          (el) => (el.attributes['aria-label'] ?? '').startsWith('Grave style for'),
        )!;
        graveSel.value = 'cross';
        graveSel.dispatch('change');
        expect(onPreviewChange).toHaveBeenCalledTimes(callsBeforeUnrelated);

        // Removing Poland (slot 0) from Team 0 changes Team 0's first country from Poland -> UK,
        // which MUST immediately refresh the 3D preview!
        const firstChip = parent.findAll((el) => el.classList.contains('roster-chip'))[0];
        firstChip.click();
        expect(onPreviewChange).toHaveBeenCalledTimes(callsBeforeUnrelated + 1);
        expect(onPreviewChange).toHaveBeenLastCalledWith(
          expect.objectContaining({
            preset: 'country',
            resolvedCountryMap: {
              layout: 'joined',
              countries: ['uk', 'germany'],
            },
          }),
        );

        // Random Mix auto-unchecks Match Team Countries and rolls concrete countries matching team count
        const randMixBtn = parent.find((el) => el.dataset.mapAction === 'random-mix')!;
        randMixBtn.click();
        expect(teamCb.checked).toBe(false);
        const cfg = setup.getCurrentConfig();
        expect(cfg.countryMap?.useTeamCountries).toBeUndefined();
        expect(cfg.countryMap?.countries).toHaveLength(2);

        setup.dispose();
      });
    });
  });

  describe('MatchHud', () => {
    describe('wind compass', () => {
      function windHud(wind: { x: number; z: number; strength: number }, yaw?: number) {
        const parent = new FakeElement('div');
        const hud = new MatchHud(parent as unknown as HTMLElement, {
          onSelectWeapon: vi.fn(),
          onToggleCamera: vi.fn(),
          onToggleFps: vi.fn(),
          onSkipTurn: vi.fn(),
          onOpenPause: vi.fn(),
          onToggleMute: vi.fn(),
        });
        const engine = new MatchEngine(makeTestConfig());
        (engine as unknown as { wind: typeof wind }).wind = wind;
        if (yaw !== undefined) hud.setViewYaw(yaw);
        hud.show();
        hud.update(engine, 'tabletop', false);
        return {
          arrow: parent.find((el) => el.classList.contains('hud-wind-arrow'))!.style.transform,
          north: parent.find((el) => el.classList.contains('hud-wind-north'))!.style.transform,
          text: parent.find((el) => el.classList.contains('hud-wind-text'))!.textContent,
        };
      }

      it('the compass is north-up by default', () => {
        const r = windHud({ x: 1, z: 0, strength: 5 });
        expect(r.arrow).toBe('rotate(0deg)');
        expect(r.north.startsWith('rotate(-90deg)')).toBe(true);
      });

      it('facing east, an east wind points up and north sits on the left', () => {
        const r = windHud({ x: 1, z: 0, strength: 5 }, Math.PI / 2);
        expect(r.arrow).toBe('rotate(-90deg)');
        expect(r.north.startsWith('rotate(180deg)')).toBe(true);
      });

      it('facing south, an east wind points left and north sits at the bottom', () => {
        const r = windHud({ x: 1, z: 0, strength: 5 }, 0);
        expect(r.arrow).toBe('rotate(180deg)');
        expect(r.north.startsWith('rotate(90deg)')).toBe(true);
      });

      it('the wind text shows strength and compass label without an arrow', () => {
        expect(windHud({ x: 0, z: -1, strength: 10 }).text).toBe('100% N');
      });
    });

    describe('aim angle and last-shot mark', () => {
      function aimHud(mode: 'tabletop' | 'fps' | 'side', setup?: (e: MatchEngine) => void) {
        const parent = new FakeElement('div');
        const hud = new MatchHud(parent as unknown as HTMLElement, {
          onSelectWeapon: vi.fn(),
          onToggleCamera: vi.fn(),
          onToggleFps: vi.fn(),
          onSkipTurn: vi.fn(),
          onOpenPause: vi.fn(),
          onToggleMute: vi.fn(),
        });
        const engine = new MatchEngine(makeTestConfig());
        for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
          engine.step(
            { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
            1 / 60,
          );
        }
        setup?.(engine);
        hud.show();
        hud.update(engine, mode, false);
        const angle = parent.find((el) => el.classList.contains('hud-aim-angle'))!;
        const mark = parent.find((el) => el.classList.contains('charge-bar-mark'))!;
        return { angle, mark };
      }

      it('sits inside the weapon card, not floating over the board above it', () => {
        const { angle } = aimHud('side');
        expect((angle as any).parentNode.classList.contains('hud-weapon-card')).toBe(true);
      });

      it.each(['tabletop', 'fps', 'side'] as const)('shows the pitch in signed degrees in %s', (mode) => {
        const up = aimHud(mode, (e) => {
          e.getActiveUnit()!.aimPitch = (32 * Math.PI) / 180;
        });
        expect(up.angle.style.display).not.toBe('none');
        expect(up.angle.textContent).toBe('+32°');
        const down = aimHud(mode, (e) => {
          e.getActiveUnit()!.aimPitch = (-10 * Math.PI) / 180;
        });
        expect(down.angle.textContent).toBe('-10°');
      });

      it('hides the angle while a placement weapon is selected, shows it for the bazooka', () => {
        const pick = (w: string) =>
          aimHud('tabletop', (e) => {
            e.getActiveUnit()!.aimPitch = 0.3;
            e.selectedWeapon = w as never;
          }).angle;
        expect(pick('airstrike').style.display).toBe('none');
        expect(pick('bazooka').style.display).not.toBe('none');
      });

      it('hides the angle while the turn is not the local player acting', () => {
        const r = aimHud('tabletop', (e) => {
          (e as unknown as { phase: string }).phase = 'RESOLVING';
        });
        expect(r.angle.style.display).toBe('none');
      });

      it('puts the mark at the active unit lastShotPower and hides it without one', () => {
        const withMark = aimHud('tabletop', (e) => {
          e.getActiveUnit()!.lastShotPower = 0.6;
        });
        expect(withMark.mark.style.display).not.toBe('none');
        expect(withMark.mark.style.left).toBe('60%');
        expect(aimHud('tabletop').mark.style.display).toBe('none');
      });

      it('hides the mark on the fuel and dig meters', () => {
        for (const tool of [
          { kind: 'jetpack', fuel: 3, maxFuel: 6, thrusting: false },
          { kind: 'drill', timeLeft: 2, maxTime: 4 },
        ]) {
          const r = aimHud('tabletop', (e) => {
            e.getActiveUnit()!.lastShotPower = 0.6;
            (e as unknown as { activeTool: object }).activeTool = tool;
          });
          expect(r.mark.style.display).toBe('none');
        }
      });

      it('lists the Side View keys in Side View and the 3D keys otherwise', () => {
        const parent = new FakeElement('div');
        const hud = new MatchHud(parent as unknown as HTMLElement, {
          onSelectWeapon: vi.fn(),
          onToggleCamera: vi.fn(),
          onToggleFps: vi.fn(),
          onSkipTurn: vi.fn(),
          onOpenPause: vi.fn(),
          onToggleMute: vi.fn(),
        });
        const keys = () =>
          parent.find((el) => el.classList.contains('hud-controls-legend'))!.children.map((c) => c.textContent);
        hud.show();
        hud.update(new MatchEngine({ ...makeTestConfig(), gameMode: 'side', mapSize: 'small' }), 'side', false);
        expect(keys()).toContain('Right-drag');
        expect(keys()).toContain('A D');
        expect(keys()).toContain('Arrows / drag');
        for (const threeD of ['WASD', 'V', 'C', 'B']) expect(keys()).not.toContain(threeD);
        hud.update(new MatchEngine(makeTestConfig()), 'tabletop', false);
        expect(keys()).toContain('WASD');
        expect(keys()).toContain('V');
        expect(keys()).not.toContain('Right-drag');
      });

      it('lists hop, backflip and the rope key in both views', () => {
        const parent = new FakeElement('div');
        const hud = new MatchHud(parent as unknown as HTMLElement, {
          onSelectWeapon: vi.fn(),
          onToggleCamera: vi.fn(),
          onToggleFps: vi.fn(),
          onSkipTurn: vi.fn(),
          onOpenPause: vi.fn(),
          onToggleMute: vi.fn(),
        });
        // The legend is pairs of <kbd>key</kbd><span>what it does</span>.
        const rows = () => {
          const cells = parent
            .find((el) => el.classList.contains('hud-controls-legend'))!
            .children.map((c) => c.textContent);
          return cells.flatMap((c, i) => (i % 2 === 0 ? [`${c}=${cells[i + 1]}`] : []));
        };
        hud.show();
        for (const engine of [
          new MatchEngine({ ...makeTestConfig(), gameMode: 'side', mapSize: 'small' }),
          new MatchEngine(makeTestConfig()),
        ]) {
          hud.update(engine, 'tabletop', false);
          for (const row of ['Space=Hop / jump', 'Space ×2=Backflip', '9=Rope', 'Hold Space=Speed up CPU turn']) {
            expect(rows()).toContain('Space / Shift=Swim up / down');
          expect(rows()).toContain(row);
          }
          expect(rows().some((r) => r.includes('I K') || r.startsWith('I J K L='))).toBe(true);
          for (const row of ['Tab=Arsenal', 'T=Switch ball']) expect(rows()).toContain(row);
          expect(rows()).toContain('Backspace=End retreat (×2: skip turn)');
          expect(rows().some((r) => r.includes('Cycle weapon'))).toBe(false);
        }
        expect(rows()).toContain('I J K L=Aim');
        // 3D: the mouse turns the view; the arrows slide it
        for (const row of ['Drag / Q E=Turn camera', 'Z=Free look', 'Arrows=Slide view']) expect(rows()).toContain(row);
      });

      it('the skip button ends the retreat, and says so', () => {
        const parent = new FakeElement('div');
        const onSkipTurn = vi.fn();
        const hud = new MatchHud(parent as unknown as HTMLElement, {
          onSelectWeapon: vi.fn(),
          onSkipTurn,
          onToggleCamera: vi.fn(),
          onToggleFps: vi.fn(),
          onOpenPause: vi.fn(),
          onToggleMute: vi.fn(),
        });
        hud.show();
        const engine = new MatchEngine(makeTestConfig());
        const skip = parent.find((el) => el.classList.contains('hud-skip-btn'))!;
        const at = (phase: typeof engine.phase) => {
          engine.phase = phase;
          hud.update(engine, 'tabletop', false);
          return [skip.disabled, skip.find((el) => el.classList.contains('hab-label'))!.textContent];
        };
        expect(at('ACTING')).toEqual([false, 'Skip turn']);
        expect(at('RETREAT')).toEqual([false, 'End turn']);
        skip.click();
        expect(onSkipTurn).toHaveBeenCalledTimes(1);
        expect(at('RESOLVING')).toEqual([true, 'Skip turn']);
      });

      it('free look: lit button, a prompt saying how to stop, and no first-person reticle', () => {
        const parent = new FakeElement('div');
        const onToggleLook = vi.fn();
        const hud = new MatchHud(parent as unknown as HTMLElement, {
          onSelectWeapon: vi.fn(),
          onToggleCamera: vi.fn(),
          onToggleLook,
          onSkipTurn: vi.fn(),
          onOpenPause: vi.fn(),
          onToggleMute: vi.fn(),
        });
        const engine = new MatchEngine(makeTestConfig());
        engine.phase = 'ACTING';
        const btn = parent.find((el) => el.title.includes('[Z]'))!;
        const prompt = parent.find((el) => el.classList.contains('hud-airstrike-prompt'))!;
        const reticle = parent.find((el) => el.classList.contains('fps-reticle'))!;
        hud.show();
        hud.update(engine, 'fps', false, true);
        expect(btn.classList.contains('active')).toBe(false);
        expect(reticle.style.display).toBe('flex');
        hud.update(engine, 'fps', false, true, null, 'flat', null, true);
        expect(btn.classList.contains('active')).toBe(true);
        expect(prompt.textContent).toContain('FREE LOOK');
        expect(prompt.textContent).toContain('[Z]');
        expect(prompt.style.display).toBe('block');
        expect(reticle.style.display).toBe('none');
        btn.click();
        expect(onToggleLook).toHaveBeenCalledTimes(1);
      });

      it('side-view compass: opposite winds give arrows 180 degrees apart', () => {
        const rot = (x: number) => {
          const parent = new FakeElement('div');
          const hud = new MatchHud(parent as unknown as HTMLElement, {
            onSelectWeapon: vi.fn(),
            onToggleCamera: vi.fn(),
            onToggleFps: vi.fn(),
            onSkipTurn: vi.fn(),
            onOpenPause: vi.fn(),
            onToggleMute: vi.fn(),
          });
          const engine = new MatchEngine(makeTestConfig());
          (engine as unknown as { wind: object }).wind = { x, z: 0, strength: 5 };
          hud.setViewYaw(Math.PI);
          hud.show();
          hud.update(engine, 'side', false);
          return parent.find((el) => el.classList.contains('hud-wind-arrow'))!.style.transform;
        };
        // At view yaw pi world +x is screen-right, which is the dial's rotate(0deg).
        expect(rot(5)).toBe('rotate(0deg)');
        expect(rot(-5)).toBe('rotate(180deg)');
      });
    });

    it('shows no clock on a practice range', () => {
      const parent = new FakeElement('div');
      const hud = new MatchHud(parent as unknown as HTMLElement, {
        onSelectWeapon: vi.fn(),
        onToggleCamera: vi.fn(),
        onSkipTurn: vi.fn(),
        onOpenPause: vi.fn(),
        onToggleMute: vi.fn(),
      });
      const engine = new MatchEngine(practiceConfig('range', 'classic'));
      hud.show();
      hud.update(engine, 'tabletop', false);
      expect(parent.find((el) => el.classList.contains('hud-timer'))!.textContent).toBe('PRACTICE');
    });

    it('tells a watcher they are watching, and who else is', () => {
      const parent = new FakeElement('div');
      const hud = new MatchHud(parent as unknown as HTMLElement, {
        onSelectWeapon: vi.fn(),
        onToggleCamera: vi.fn(),
        onSkipTurn: vi.fn(),
        onOpenPause: vi.fn(),
        onToggleMute: vi.fn(),
      });
      const engine = new MatchEngine(makeTestConfig());
      hud.show();
      hud.update(engine, 'tabletop', false, false, null, 'flat', {
        roomCode: 'ABCDEF',
        pingMs: null,
        watching: true,
        watchers: ['Nosy', 'Peeper'],
      });
      const find = (name: string) => parent.find((el) => el.classList.contains(name))!;
      expect(find('hud-net-pill').textContent).toBe('ROOM ABCDEF · Watching');
      // hoverable, so the names can be read
      expect(find('hud-net-pill').classList.contains('hud-interactive')).toBe(true);
      expect(find('hud-net-pill').title).toBe('Watching: Nosy, Peeper');
      expect(parent.textContent).not.toContain('Opponent');
      expect(parent.textContent).not.toContain('Your turn');
    });

    it('reuses button DOM nodes across updates and blurs every clickable button on click', () => {
      const parent = new FakeElement('div');
      const onSelectWeapon = vi.fn();
      const onToggleCamera = vi.fn();
      const onToggleFps = vi.fn();
      const onSkipTurn = vi.fn();
      const onOpenPause = vi.fn();
      const onToggleMute = vi.fn();

      const hud = new MatchHud(parent as unknown as HTMLElement, {
        onSelectWeapon,
        onToggleCamera,
        onToggleFps,
        onSkipTurn,
        onOpenPause,
        onToggleMute,
      });

      const engine = new MatchEngine(makeTestConfig());
      // Advance past TURN_INTRO into ACTING
      for (let i = 0; i < 90; i++) {
        engine.step({
          moveX: 0,
          moveZ: 0,
          jump: false,
          aimDeltaYaw: 0,
          aimDeltaPitch: 0,
          fireHeld: false,
        });
      }

      const editorBtn = parent.find((el) => el.className.includes('hud-editor-btn'))!;
      hud.show(true);
      expect(editorBtn.style.display).toBe(''); // a test match from the Level Editor
      hud.show();
      expect(editorBtn.style.display).toBe('none');
      hud.update(engine, 'tabletop', false);

      const initialButtons = parent.findAll((el) => el.tagName === 'BUTTON');
      // 9 quick-bar slots + arsenal drawer items + Arsenal toggle + Build toggle + 6 Fort cards + Upgrade + Repair + [?] + Cam + FPS + Look + Skip + Mute + Menu + Editor + Skip hints + Close arsenal (touch)
      expect(initialButtons.length).toBe(QUICK_BAR_WEAPONS.length + WEAPON_ORDER.length + 20);

      // Update again — exact same button instances must remain
      hud.update(engine, 'behind', true);
      const afterButtons = parent.findAll((el) => el.tagName === 'BUTTON');
      expect(afterButtons.length).toBe(initialButtons.length);
      for (let i = 0; i < initialButtons.length; i++) {
        expect(afterButtons[i]).toBe(initialButtons[i]);
      }

      // Click every button and verify blur() is called on every single one
      for (const btn of afterButtons) {
        btn.disabled = false;
        btn.click();
        expect(btn.blurCount).toBeGreaterThanOrEqual(1);
      }

      expect(onSelectWeapon).toHaveBeenCalledTimes(QUICK_BAR_WEAPONS.length + WEAPON_ORDER.length);
      expect(onToggleCamera).toHaveBeenCalledTimes(1);
      expect(onToggleFps).toHaveBeenCalledTimes(1);
      expect(onSkipTurn).toHaveBeenCalledTimes(1);
      expect(onToggleMute).toHaveBeenCalledTimes(1);
      expect(onOpenPause).toHaveBeenCalledTimes(1);

      // Verify FPS crosshair reticle visibility & pitch readout
      hud.update(engine, 'fps', false, true);
      const fpsReticle = parent.find((el) => el.classList.contains('fps-reticle'))!;
      expect(fpsReticle.style.display).toBe('flex');
      engine.selectedWeapon = 'sniper';
      hud.update(engine, 'fps', false, true, 63.2, 'flat', null, false, 4);
      expect(parent.find((el) => el.classList.contains('fps-range-readout'))!.textContent).toBe('RNG 63m · Zoom 4.0×');
      hud.update(engine, 'tabletop', false, false);
      expect(fpsReticle.style.display).toBe('none');

      // Check urgent timer, retreat, airstrike prompt, and shotgun ammo formatting
      engine.selectedWeapon = 'airstrike';
      engine.turnTimer = 7.4;
      hud.update(engine, 'tabletop', false);
      const timerEl = parent.find((el) => el.classList.contains('hud-timer'))!;
      expect(timerEl.classList.contains('hud-timer-urgent')).toBe(true);
      const airstrikePrompt = parent.find((el) => el.classList.contains('hud-airstrike-prompt'))!;
      expect(airstrikePrompt.style.display).toBe('block');

      engine.phase = 'RETREAT';
      engine.retreatTimer = 3.2;
      hud.update(engine, 'tabletop', false);
      expect(timerEl.textContent).toBe('RETREAT 4s');
      expect(timerEl.classList.contains('hud-timer-retreat')).toBe(true);

      engine.phase = 'ACTING';
      engine.selectedWeapon = 'shotgun';
      engine.shotgunShotsLeft = 1;
      hud.update(engine, 'tabletop', false);
      const weaponLine = parent.find((el) => el.classList.contains('hud-line-weapon'))!;
      expect(weaponLine.textContent).toContain('1/2 shots');

      // Weapon hotbar locks non-active slots during TURN_END and CRATE_DROP
      engine.selectedWeapon = 'bazooka';
      engine.shotgunShotsLeft = 2;
      for (const lockedPhase of ['TURN_END', 'CRATE_DROP'] as const) {
        engine.phase = lockedPhase;
        hud.update(engine, 'tabletop', false);
        const grenadeBtn = parent.find((el) => el.dataset.weaponId === 'grenade')!;
        expect(grenadeBtn.disabled).toBe(true);
        expect(grenadeBtn.classList.contains('locked')).toBe(true);
      }

      // Jetpack slot locks/disables after jetpackUsedThisTurn === true when not actively flying
      engine.phase = 'ACTING';
      engine.selectedWeapon = 'bazooka';
      engine.jetpackUsedThisTurn = true;
      hud.update(engine, 'tabletop', false);
      const jetpackBtn = parent.find((el) => el.dataset.weaponId === 'jetpack')!;
      expect(jetpackBtn.disabled).toBe(true);
      expect(jetpackBtn.classList.contains('locked')).toBe(true);

      hud.dispose();
    });
  });

  describe('SpeechBubbles', () => {
    function makeUnit(id: string, x: number, y: number, z: number): UnitState {
      return {
        id,
        teamIndex: 0,
        nationId: 'poland',
        name: 'Poland',
        hp: 100,
        maxHp: 150,
        alive: true,
        poisoned: false,
        frozen: false,
        pos: { x, y, z },
        vel: { x: 0, y: 0, z: 0 },
        yaw: 0,
        aimYaw: 0,
        aimPitch: 0,
        grounded: true,
        settled: true,
        sleepTimer: 0,
        fallStartY: y,
        eyeState: 'idle',
        hurtTimer: 0,
        capsuleRadius: 1.2,
        capsuleHeight: 2.4,
      };
    }

    it('caps at 3 concurrent bubbles, deduplicates by unitId, clamps margins, hides behind camera, and expires after 2.2s', () => {
      const parent = new FakeElement('div');
      const bubbles = new SpeechBubbles(parent as unknown as HTMLElement);

      const camera = new THREE.PerspectiveCamera(50, 1280 / 720, 0.1, 300);
      camera.position.set(0, 10, 30);
      camera.lookAt(0, 10, 0);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();

      const units: UnitState[] = [
        makeUnit('u1', 0, 8, 0),
        makeUnit('u2', 50, 8, 0), // far right -> clamped to width - 16
        makeUnit('u3', 0, 8, 60), // behind camera -> hidden
        makeUnit('u4', -50, 8, 0), // far left -> clamped to 16
      ];

      // Push 4 bubbles -> max 3 concurrent (u1 evicted)
      bubbles.push('u1', 'first!', '#e63946');
      bubbles.push('u2', 'second!', '#3a86ff');
      bubbles.push('u3', 'behind!', '#ffb703');
      bubbles.push('u4', 'fourth!', '#2ec4b6');

      const layer = parent.children[0];
      expect(layer.children).toHaveLength(3);
      expect(layer.children.map((c) => c.textContent)).toEqual(['second!', 'behind!', 'fourth!']);

      // Deduplicate u2 -> still 3 bubbles, text replaced
      bubbles.push('u2', 'updated!', '#3a86ff');
      expect(layer.children).toHaveLength(3);
      expect(layer.children.map((c) => c.textContent)).toEqual(['behind!', 'fourth!', 'updated!']);

      bubbles.update(0.2, units, camera, 1280, 720);

      const behindEl = layer.children.find((c) => c.textContent === 'behind!')!;
      const leftEl = layer.children.find((c) => c.textContent === 'fourth!')!;
      const rightEl = layer.children.find((c) => c.textContent === 'updated!')!;

      expect(behindEl.style.display).toBe('none');
      expect(leftEl.style.display).toBe('block');
      expect(rightEl.style.display).toBe('block');
      expect(parseFloat(leftEl.style.left)).toBeGreaterThanOrEqual(16);
      expect(parseFloat(rightEl.style.left)).toBeLessThanOrEqual(1280 - 16);

      // Advance past 2.2s lifetime -> all expired and removed
      bubbles.update(2.1, units, camera, 1280, 720);
      expect(layer.children).toHaveLength(0);

      bubbles.dispose();
    });
  });

  describe('EndOverlay', () => {
    it('supports pause modal controls and match over podium (winner & draw)', () => {
      const parent = new FakeElement('div');
      const onResume = vi.fn();
      const onRestartSameSeed = vi.fn();
      const onNewIsland = vi.fn();
      const onBackToSetup = vi.fn();
      const onVolumeChange = vi.fn();
      const onMuteToggle = vi.fn();

      const overlay = new EndOverlay(parent as unknown as HTMLElement, {
        onResume,
        onRestartSameSeed,
        onNewIsland,
        onBackToSetup,
        onVolumeChange,
        onMuteToggle,
      });

      expect(overlay.isOpen()).toBe(false);
      expect(overlay.isPauseOpen()).toBe(false);

      overlay.showPause(0.65, false);
      expect(overlay.isOpen()).toBe(true);
      expect(overlay.isPauseOpen()).toBe(true);

      const slider = parent.find((el) => el.classList.contains('volume-slider'))!;
      expect(slider.value).toBe('65');
      slider.value = '40';
      slider.dispatch('input');
      expect(onVolumeChange).toHaveBeenCalledWith(0.4);

      const resumeBtn = parent.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Resume')!;
      resumeBtn.click();
      expect(onResume).toHaveBeenCalledTimes(1);
      expect(resumeBtn.blurCount).toBe(1);

      const muteBtn = parent.find(
        (el) => el.tagName === 'BUTTON' && el.textContent.includes('Mute Audio'),
      )!;
      muteBtn.click();
      expect(onMuteToggle).toHaveBeenCalledTimes(1);
      expect(muteBtn.textContent).toContain('Unmute Audio');

      // Match over winner state
      const engine = new MatchEngine(makeTestConfig());
      engine.phase = 'MATCH_OVER';
      engine.winnerTeamIndex = 0;
      engine.isDraw = false;
      engine.stats.totalDamageByTeam[0] = 185;
      engine.stats.biggestSingleHit = { unitName: 'Reichtangle', damage: 70 };
      engine.stats.drownings = 2;
      engine.stats.shotsFired = 9;
      engine.stats.cratesCollected = 1;

      overlay.showMatchOver(engine);
      expect(overlay.isOpen()).toBe(true);
      expect(overlay.isPauseOpen()).toBe(false);

      const banner = parent.find((el) => el.classList.contains('victory-banner'))!;
      expect(banner.textContent).toContain('Allies WINS!');
      expect(banner.textContent).toMatch(/^🏆 Allies WINS!$/);
      expect(parent.textContent).toContain('185 dmg');
      expect(parent.textContent).toContain('70 dmg (Reichtangle)');

      // Uploaded flag replaces the country flag in the banner
      const flagId = 'd'.repeat(64) + '.png';
      engine.config.teams[0].media = { flag: flagId };
      overlay.showMatchOver(engine);
      expect(
        parent.find((el) => el.classList.contains('victory-team-flag'))!.src.endsWith(`/api/library/assets/${flagId}`),
      ).toBe(true);

      // Newly unlocked skins are named, and only when there are any
      expect(parent.find((el) => el.classList.contains('skin-unlocks'))).toBeUndefined();
      overlay.showMatchOver(engine, { unlocked: ['Camo', 'Golden Poland'] });
      expect(parent.find((el) => el.classList.contains('skin-unlocks'))!.textContent).toBe(
        'New skins unlocked: Camo, Golden Poland',
      );

      // Match over draw state
      engine.winnerTeamIndex = null;
      engine.isDraw = true;
      overlay.showMatchOver(engine);
      const drawBanner = parent.find((el) => el.classList.contains('victory-banner'))!;
      expect(drawBanner.textContent).toBe('DRAW — MUTUAL ANNIHILATION!');

      const rematchBtn = parent.find(
        (el) => el.tagName === 'BUTTON' && el.textContent === 'Rematch (New Island)',
      )!;
      rematchBtn.click();
      expect(onNewIsland).toHaveBeenCalledTimes(1);
      expect(rematchBtn.blurCount).toBe(1);

      overlay.hide();
      expect(overlay.isOpen()).toBe(false);
      expect(overlay.isPauseOpen()).toBe(false);

      overlay.dispose();
    });
  });
});

describe('Map Size selector and 4-category Arsenal Drawer', () => {
  const originalDocument = (globalThis as { document?: unknown }).document;

  beforeEach(() => {
    (globalThis as { document?: unknown }).document = createFakeDocument();
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { document?: unknown }).document = originalDocument;
  });

  it('SetupOverlay defaults mapSize to medium and emits preview/start changes', () => {
    const root = new FakeElement('div');
    const onPreviewChange = vi.fn();
    const onStartMatch = vi.fn();
    const overlay = new SetupOverlay(root as unknown as HTMLElement, {
      onPreviewChange,
      onStartMatch,
    });

    expect(overlay.getPreviewParams().mapSize).toBe('medium');
    const largeBtn = findAll(root, (el) => el.dataset.mapSize === 'large')[0];
    expect(largeBtn).toBeDefined();
    largeBtn.click();
    expect(onPreviewChange).toHaveBeenCalledWith(expect.objectContaining({ mapSize: 'large' }));
    expect(largeBtn.blurCount).toBeGreaterThan(0);

    const startBtn = findAll(root, (el) => el.className.includes('setup-start-btn'))[0];
    startBtn.click();
    expect(onStartMatch).toHaveBeenCalledWith(expect.objectContaining({ mapSize: 'large' }));
    overlay.dispose();
  });

  it('panelRects skips the banner, the reticle and empty panels', () => {
    const root = new FakeElement('div');
    const noop = vi.fn();
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon: noop,
      onToggleCamera: noop,
      onToggleFps: noop,
      onSkipTurn: noop,
      onOpenPause: noop,
      onToggleMute: noop,
      onDetachJetpack: noop,
    });
    const layer = root.children[0];
    const rect = (w: number) => ({ left: 0, top: 0, right: w, bottom: w }) as DOMRect;
    const kids = layer.children as unknown as Array<{ className: string; getBoundingClientRect: () => DOMRect }>;
    kids.forEach((c) => (c.getBoundingClientRect = () => rect(0)));
    const banner = kids.find((c) => c.className.includes('hud-turn-banner'))!;
    const reticle = kids.find((c) => c.className.includes('fps-reticle'))!;
    const plain = kids.filter((c) => c !== banner && c !== reticle);
    banner.getBoundingClientRect = () => rect(50);
    reticle.getBoundingClientRect = () => rect(60);
    plain[0].getBoundingClientRect = () => rect(10);
    plain[1].getBoundingClientRect = () => rect(20);
    expect(hud.panelRects().map((r) => r.right)).toEqual([10, 20]);
    hud.dispose();
  });

  it('panelRects measures at most every 250 ms', () => {
    const root = new FakeElement('div');
    const noop = vi.fn();
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon: noop,
      onToggleCamera: noop,
      onToggleFps: noop,
      onSkipTurn: noop,
      onOpenPause: noop,
      onToggleMute: noop,
      onDetachJetpack: noop,
    });
    let calls = 0;
    (root.children[0].children as unknown as Array<{ getBoundingClientRect: () => DOMRect }>).forEach((c) => {
      c.getBoundingClientRect = () => {
        calls++;
        return { left: 0, top: 0, right: 5, bottom: 5 } as DOMRect;
      };
    });
    hud.panelRects(0);
    const first = calls;
    expect(first).toBeGreaterThan(0);
    hud.panelRects(200);
    expect(calls).toBe(first);
    hud.panelRects(260);
    expect(calls).toBe(first * 2);
    hud.dispose();
  });

  it('MatchHud names no keys outside the Controls list and the arsenal', () => {
    const root = new FakeElement('div');
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon: vi.fn(),
      onToggleCamera: vi.fn(),
      onToggleFps: vi.fn(),
      onSkipTurn: vi.fn(),
      onOpenPause: vi.fn(),
      onToggleMute: vi.fn(),
    });
    hud.show();
    const engine = new MatchEngine(makeTestConfig());
    const reference = new Set(
      ['hud-controls-legend', 'arsenal-drawer'].flatMap((cls) =>
        root.find((el) => el.classList.contains(cls))!.findAll(() => true)),
    );
    const named = () =>
      root.findAll((el) => !reference.has(el) && el.children.length === 0 &&
        (el.tagName === 'KBD' || /\[|\b(Backspace|WASD|Esc|Tab|(hold|press) Space)\b/i.test(el.textContent)))
        .map((el) => el.textContent);
    for (const phase of ['TURN_INTRO', 'ACTING', 'RETREAT'] as const) {
      engine.phase = phase;
      for (const cpu of [false, true]) {
        engine.teams[engine.activeTeamIndex].isCpu = cpu;
        for (const id of WEAPON_ORDER) {
          engine.selectedWeapon = id;
          hud.update(engine, 'tabletop', false);
          expect(named(), `${phase} ${id}`).toEqual([]);
        }
      }
    }
    // what a weapon does stays on its card; how to work it does not
    engine.selectedWeapon = 'sniper';
    hud.update(engine, 'tabletop', false);
    expect(root.find((el) => el.classList.contains('hud-line-tip'))!.textContent).toBe('Pinpoint 105-voxel hitscan shot.');
    hud.dispose();
  });

  it('MatchHud gets off the Pogo Stick on a click and locks it once used', () => {
    const root = new FakeElement('div');
    const onDetachPogo = vi.fn();
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon: vi.fn(),
      onToggleCamera: vi.fn(),
      onSkipTurn: vi.fn(),
      onOpenPause: vi.fn(),
      onToggleMute: vi.fn(),
      onDetachPogo,
    });
    const engine = new MatchEngine(makeTestConfig());
    engine.phase = 'ACTING';
    engine.selectWeapon('pogo');
    engine.pogoUsedThisTurn = true;
    engine.activeTool = { kind: 'pogo', bounce: 1, topY: 20 };
    hud.update(engine, 'tabletop', false, false, null);

    const prompt = findAll(root, (el) => el.className.includes('hud-airstrike-prompt'))[0];
    expect(prompt.style.display).toBe('none');
    const tile = root.find((el) => el.dataset.weaponId === 'pogo')!;
    expect(tile.disabled).toBe(false);
    tile.click();
    expect(onDetachPogo).toHaveBeenCalledTimes(1);

    engine.activeTool = null;
    engine.selectedWeapon = 'bazooka';
    hud.update(engine, 'tabletop', false, false, null);
    expect(tile.disabled).toBe(true);
    expect(tile.classList.contains('locked')).toBe(true);
    hud.dispose();
  });

  it('MatchHud renders 9 quick-bar slots, toggles the full-roster Arsenal drawer, and displays FPS Sniper range', () => {
    const root = new FakeElement('div');
    const onSelectWeapon = vi.fn();
    const onDetachJetpack = vi.fn();
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon,
      onToggleCamera: vi.fn(),
      onToggleFps: vi.fn(),
      onSkipTurn: vi.fn(),
      onOpenPause: vi.fn(),
      onToggleMute: vi.fn(),
      onDetachJetpack,
    });

    const quickSlots = findAll(root, (el) => el.className.includes('weapon-slot'));
    expect(quickSlots).toHaveLength(9);

    expect(hud.isArsenalDrawerOpen()).toBe(false);
    hud.toggleArsenalDrawer();
    expect(hud.isArsenalDrawerOpen()).toBe(true);

    const drawerItems = findAll(root, (el) => el.className.includes('arsenal-item'));
    expect(drawerItems).toHaveLength(WEAPON_ORDER.length);

    const bananaBtn = drawerItems.find((el) => el.dataset.weaponId === 'banana')!;
    expect(bananaBtn.textContent).toContain('Potassium Cluster');

    const holyBtn = drawerItems.find((el) => el.dataset.weaponId === 'holy_grenade')!;
    expect(holyBtn.textContent).toContain('Sacred Choir Orb');

    for (const wave1Id of [
      'napalm_strike',
      'molotov',
      'mustard_gas',
      'sticky_clay',
      'smg',
      'uppercut',
      'poke',
      'battle_axe',
    ] as const) {
      expect(drawerItems.some((el) => el.dataset.weaponId === wave1Id)).toBe(true);
    }

    for (const [wave2Id, wave2Name] of [
      ['ram', 'Woolly Ram'],
      ['hussar', 'Winged Hussar'],
      ['babushka', 'Babushka Walker'],
      ['bison', 'Bison Stampede'],
      ['falcon', 'Carrier Falcon'],
    ] as const) {
      const btn = drawerItems.find((el) => el.dataset.weaponId === wave2Id);
      expect(btn).toBeDefined();
      expect(btn!.textContent).toContain(wave2Name);
    }

    for (const [wave3Id, wave3Name] of [
      ['girder', 'Steel Bridge'],
      ['parachute', 'Glide Chute'],
      ['freeze', 'Permafrost Shell'],
      ['low_gravity', 'Lunar Boots'],
      ['double_damage', 'Overcharge'],
    ] as const) {
      const btn = drawerItems.find((el) => el.dataset.weaponId === wave3Id);
      expect(btn).toBeDefined();
      expect(btn!.textContent).toContain(wave3Name);
    }

    holyBtn.click();
    expect(onSelectWeapon).toHaveBeenCalledWith('holy_grenade');
    expect(holyBtn.blurCount).toBeGreaterThan(0);
    expect(hud.isArsenalDrawerOpen()).toBe(false);

    const engine = new MatchEngine({
      seed: 'hud-sniper',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      teams: [
        { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
        { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['germany'] },
      ],
    });
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
      engine.step({ moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false }, 1 / 60);
    }
    engine.selectWeapon('sniper');
    hud.update(engine, 'fps', false, true, 74.2);
    const rangeEl = findAll(root, (el) => el.className.includes('fps-range-readout'))[0];
    expect(rangeEl.textContent).toContain('74m');

    // Non-quick-bar weapon highlights Arsenal toggle button with short-name badge
    engine.selectWeapon('holy_grenade');
    hud.update(engine, 'tabletop', false, false, null);
    const arsenalToggle = findAll(root, (el) => el.className.includes('arsenal-toggle-btn'))[0];
    expect(arsenalToggle.textContent).toContain('ORB');
    expect(arsenalToggle.classList.contains('active')).toBe(true);

    // Jetpack fuel meter + clicking active jetpack pill calls onDetachJetpack
    engine.selectWeapon('jetpack');
    engine.activeTool = { kind: 'jetpack', fuel: 4.5, maxFuel: 6.0, thrusting: true };
    hud.update(engine, 'tabletop', false, false, null);
    const chargeFill = findAll(root, (el) => el.className.includes('charge-bar-fill'))[0];
    expect(chargeFill.classList.contains('fuel-mode')).toBe(true);
    expect(chargeFill.style.width).toBe('75%');
    const promptEl = findAll(root, (el) => el.className.includes('hud-airstrike-prompt'))[0];
    expect(promptEl.style.display).toBe('block');
    expect(promptEl.textContent).toContain('JETPACK FUEL 75%');
    const jetSlot = quickSlots.find((el) => el.dataset.weaponId === 'jetpack')!;
    expect(jetSlot.disabled).toBe(false);
    jetSlot.click();
    expect(onDetachJetpack).toHaveBeenCalledTimes(1);

    // Blowtorch dig timer meter
    engine.activeTool = {
      kind: 'blowtorch',
      timeLeft: 1.75,
      maxTime: 3.5,
      distSinceCarve: 0,
      burnCooldowns: {},
    };
    hud.update(engine, 'tabletop', false, false, null);
    expect(chargeFill.classList.contains('dig-mode')).toBe(true);
    expect(chargeFill.style.width).toBe('50%');
    expect(promptEl.style.display).toBe('none');

    // Homing, Napalm Strike & Teleport contextual prompts
    engine.activeTool = null;
    engine.selectWeapon('homing');
    hud.update(engine, 'tabletop', false, false, null);
    expect(promptEl.textContent).toContain('HOMING MISSILE');
    expect(promptEl.textContent).toContain('Click a target');
    engine.setHomingTarget({ x: 30, y: 12, z: 30 });
    hud.update(engine, 'tabletop', false, false, null);
    expect(promptEl.textContent).toContain('Target locked');

    engine.selectWeapon('napalm_strike');
    hud.update(engine, 'tabletop', false, false, null);
    expect(promptEl.style.display).toBe('block');
    expect(promptEl.textContent).toContain('Napalm Strike');
    const fpsBtn = findAll(root, (el) => el.tagName === 'BUTTON' && el.textContent.includes('FPS'))[0];
    expect(fpsBtn.disabled).toBe(true);

    engine.selectWeapon('teleport');
    hud.update(engine, 'tabletop', false, false, null);
    expect(promptEl.textContent).toContain('TELEPORT');
    expect(fpsBtn.disabled).toBe(true);

    hud.dispose();
  });

  it('MatchHud displays .hud-poison-badge when active unit is poisoned and hides it otherwise', () => {
    const root = new FakeElement('div');
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon: vi.fn(),
      onToggleCamera: vi.fn(),
      onToggleFps: vi.fn(),
      onSkipTurn: vi.fn(),
      onOpenPause: vi.fn(),
      onToggleMute: vi.fn(),
    });

    const engine = new MatchEngine({
      seed: 'hud-poison',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      teams: [
        { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
        { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['germany'] },
      ],
    });
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
      engine.step({ moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false }, 1 / 60);
    }

    const activeUnit = engine.getActiveUnit()!;
    expect(activeUnit).toBeDefined();

    // Not poisoned -> hidden
    activeUnit.poisoned = false;
    hud.update(engine, 'tabletop', false, false, null);
    const badge = findAll(root, (el) => el.classList.contains('hud-poison-badge'))[0];
    expect(badge).toBeDefined();
    expect(badge.textContent).toContain('☠');
    expect(badge.title).toBe('Poisoned (-5 HP/turn)');
    expect(badge.style.display).toBe('none');

    // Poisoned and alive -> visible
    activeUnit.poisoned = true;
    hud.update(engine, 'tabletop', false, false, null);
    expect(badge.style.display).not.toBe('none');

    // Dead -> hidden even if poisoned flag is set
    activeUnit.alive = false;
    hud.update(engine, 'tabletop', false, false, null);
    expect(badge.style.display).toBe('none');

    hud.dispose();
  });

  it('MatchHud displays Carrier Falcon placement prompt, and none for a live Ram / Winged Hussar', () => {
    const root = new FakeElement('div');
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon: vi.fn(),
      onToggleCamera: vi.fn(),
      onToggleFps: vi.fn(),
      onSkipTurn: vi.fn(),
      onOpenPause: vi.fn(),
      onToggleMute: vi.fn(),
    });

    const makeActingEngine = (seed: string): MatchEngine => {
      const engine = new MatchEngine({
        seed,
        preset: 'shattered_archipelago',
        biome: 'temperate',
        turnSeconds: 45,
        suddenDeathRound: 0,
        suddenDeathOneHp: false,
        crateIntervalTurns: 0,
        teams: [
          { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
          { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['germany'] },
        ],
      });
      for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
        engine.step(
          { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
          1 / 60,
        );
      }
      return engine;
    };

    const promptEl = findAll(root, (el) => el.className.includes('hud-airstrike-prompt'))[0];
    const fpsBtn = findAll(root, (el) => el.tagName === 'BUTTON' && el.textContent.includes('FPS'))[0];

    // 1. Carrier Falcon placement prompt (unlocked -> locked)
    const falconEngine = makeActingEngine('hud-falcon');
    falconEngine.selectWeapon('falcon');
    hud.update(falconEngine, 'tabletop', false, false, null);
    expect(promptEl.style.display).toBe('block');
    expect(promptEl.textContent).toBe(
      'CARRIER FALCON · Click a target to lock · Drag to pan',
    );
    expect(fpsBtn.disabled).toBe(true); // the target is picked from above; first person comes back once it is set

    expect(falconEngine.setHomingTarget({ x: 32, y: 14, z: 32 })).toBe(true);
    hud.update(falconEngine, 'tabletop', false, false, null);
    expect(fpsBtn.disabled).toBe(false);
    expect(promptEl.style.display).toBe('block');
    expect(promptEl.textContent).toBe('CARRIER FALCON · Target locked');

    // 2. Woolly Ram, steered: nothing to say
    const ramEngine = makeActingEngine('hud-ram');
    ramEngine.selectWeapon('ram');
    ramEngine.step(
      { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: true },
      1 / 60,
    );
    expect(ramEngine.activeTool?.kind).toBe('critter_control');
    expect(ramEngine.getControlledCritter()?.kind).toBe('ram');
    hud.update(ramEngine, 'tabletop', false, false, null);
    expect(promptEl.style.display).toBe('none');
    expect(fpsBtn.disabled).toBe(true);

    // 3. Winged Hussar, on the ground and flying
    const hussarEngine = makeActingEngine('hud-hussar');
    hussarEngine.selectWeapon('hussar');
    hussarEngine.step(
      { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: true },
      1 / 60,
    );
    expect(hussarEngine.activeTool?.kind).toBe('critter_control');
    expect(hussarEngine.getControlledCritter()?.kind).toBe('hussar');
    expect(hussarEngine.getControlledCritter()?.flying).toBe(false);
    hud.update(hussarEngine, 'tabletop', false, false, null);
    expect(promptEl.style.display).toBe('none');
    expect(fpsBtn.disabled).toBe(true);

    // Advance past CRITTER_ACTION_GRACE with Space released, then press Space to unfold wings
    for (let i = 0; i < 18; i++) {
      hussarEngine.step(
        { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
        1 / 60,
      );
    }
    hussarEngine.step(
      { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: true },
      1 / 60,
    );
    expect(hussarEngine.getControlledCritter()?.flying).toBe(true);
    hud.update(hussarEngine, 'tabletop', false, false, null);
    expect(promptEl.style.display).toBe('none');
    expect(fpsBtn.disabled).toBe(true);

    hud.dispose();
  });

  it('MatchHud renders Wave 3 buff badges (2× DMG, LOW-G, ❄ ICE, CHUTE ARMED) and hides them when inactive or fog-hidden', () => {
    const root = new FakeElement('div');
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon: vi.fn(),
      onToggleCamera: vi.fn(),
      onToggleFps: vi.fn(),
      onSkipTurn: vi.fn(),
      onOpenPause: vi.fn(),
      onToggleMute: vi.fn(),
    });

    const engine = new MatchEngine({
      seed: 'hud-wave3-buffs',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      fogOfWar: true,
      teams: [
        { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
        { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['germany'] },
      ],
    });
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
      engine.step(
        { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
        1 / 60,
      );
    }

    const activeUnit = engine.getActiveUnit()!;
    expect(activeUnit).toBeDefined();

    hud.update(engine, 'tabletop', false, false, null);

    const lineUnit = findAll(root, (el) => el.classList.contains('hud-line-unit'))[0];
    expect(lineUnit).toBeDefined();

    const overchargeBadge = lineUnit.find((el) => el.classList.contains('hud-buff-overcharge'))!;
    const lowgBadge = lineUnit.find((el) => el.classList.contains('hud-buff-lowg'))!;
    const iceBadge = lineUnit.find((el) => el.classList.contains('hud-buff-ice'))!;
    const chuteBadge = lineUnit.find((el) => el.classList.contains('hud-buff-chute'))!;

    expect(overchargeBadge).toBeDefined();
    expect(overchargeBadge.tagName).toBe('SPAN');
    expect(overchargeBadge.textContent).toBe('2× DMG');
    expect(overchargeBadge.style.display).toBe('none');

    expect(lowgBadge).toBeDefined();
    expect(lowgBadge.tagName).toBe('SPAN');
    expect(lowgBadge.textContent).toBe('LOW-G');
    expect(lowgBadge.style.display).toBe('none');

    expect(iceBadge).toBeDefined();
    expect(iceBadge.tagName).toBe('SPAN');
    expect(iceBadge.textContent).toBe('❄ ICE');
    expect(iceBadge.style.display).toBe('none');

    expect(chuteBadge).toBeDefined();
    expect(chuteBadge.tagName).toBe('SPAN');
    expect(chuteBadge.textContent).toBe('CHUTE ARMED');
    expect(chuteBadge.style.display).toBe('none');

    // Activate all 4 buffs while visible
    engine.damageMultiplier = 2;
    engine.lowGravityActive = true;
    activeUnit.frozen = true;
    engine.parachuteArmed = true;
    engine.activeTool = null;
    hud.update(engine, 'tabletop', false, false, null);

    expect(overchargeBadge.style.display).not.toBe('none');
    expect(lowgBadge.style.display).not.toBe('none');
    expect(iceBadge.style.display).not.toBe('none');
    expect(chuteBadge.style.display).not.toBe('none');

    // Chute Armed hides once actively gliding
    engine.activeTool = { kind: 'parachute' };
    hud.update(engine, 'tabletop', false, false, null);
    expect(chuteBadge.style.display).toBe('none');
    engine.activeTool = null;

    // Ice badge hides when unit is dead
    activeUnit.alive = false;
    hud.update(engine, 'tabletop', false, false, null);
    expect(iceBadge.style.display).toBe('none');
    activeUnit.alive = true;

    // All buff badges hide when active unit is shrouded by Fog of War
    const fogSpy = vi.spyOn(engine.fog, 'isUnitVisibleToTeam').mockReturnValue(false);
    hud.update(engine, 'tabletop', false, false, null);
    expect(overchargeBadge.style.display).toBe('none');
    expect(lowgBadge.style.display).toBe('none');
    expect(iceBadge.style.display).toBe('none');
    expect(chuteBadge.style.display).toBe('none');
    fogSpy.mockRestore();

    hud.dispose();
  });

  it('MatchHud shows the worn shoes and their turns, greys that pair out, and says to get ashore', () => {
    const root = new FakeElement('div');
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon: vi.fn(),
      onToggleCamera: vi.fn(),
      onToggleFps: vi.fn(),
      onSkipTurn: vi.fn(),
      onOpenPause: vi.fn(),
      onToggleMute: vi.fn(),
    });
    const engine = new MatchEngine({
      seed: 'hud-shoes',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      fogOfWar: true,
      teams: [
        { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
        { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['germany'] },
      ],
    });
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
      engine.step({ moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false }, 1 / 60);
    }
    const unit = engine.getActiveUnit()!;
    const refresh = () => hud.update(engine, 'tabletop', false, false, null);
    refresh();
    const badge = findAll(root, (el) => el.classList.contains('hud-buff-shoes'))[0];
    const slot = (id: string) => findAll(root, (el) => el.dataset.weaponId === id || el.dataset.weapon === id)[0] as unknown as HTMLButtonElement;
    const prompt = (text: RegExp) => findAll(root, (el) => text.test(el.textContent) && el.style.display !== 'none').length > 0;
    expect(badge.style.display).toBe('none');
    expect(slot('water_shoes').disabled).toBe(false);

    unit.shoes = { kind: 'water_shoes', turns: 2 };
    refresh();
    expect(badge.style.display).not.toBe('none');
    expect(badge.textContent).toBe('🤿 2');
    expect(slot('water_shoes').disabled).toBe(true);
    expect(slot('running_shoes').disabled).toBe(false);
    expect(prompt(/UNDER WATER/)).toBe(false);

    engine.waterLevel = unit.pos.y + 3;
    engine.selectWeapon('bazooka');
    refresh();
    expect(prompt(/UNDER WATER · 4 of 6 deep/)).toBe(true);
    expect(prompt(/Bazooka doesn't work here/)).toBe(true);
    expect(prompt(/Get ashore/)).toBe(false); // it may stay down for the other teams' turns
    expect(['bazooka', 'shotgun', 'running_shoes', 'jetpack'].map((id) => slot(id).disabled)).toEqual([true, true, true, true]);
    expect(['bat', 'uppercut', 'poke', 'battle_axe', 'torpedo', 'depth_charge'].map((id) => slot(id).disabled)).toEqual(Array(6).fill(false));

    unit.shoes = { kind: 'scuba', turns: 1 };
    engine.selectWeapon('bat');
    refresh();
    expect(prompt(/^UNDER WATER · 4 deep · Last turn: get ashore before it ends$/)).toBe(true); // no key names: they are in the Controls list
    expect(prompt(/doesn't work here/)).toBe(false);

    vi.spyOn(engine.fog, 'isUnitVisibleToTeam').mockReturnValue(false);
    refresh();
    expect(badge.style.display).toBe('none');
    hud.dispose();
  });

  it('MatchHud locks spent Wave 3 free-action utilities and supports parachute detach callback', () => {
    const root = new FakeElement('div');
    const onSelectWeapon = vi.fn();
    const onDetachParachute = vi.fn();
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon,
      onToggleCamera: vi.fn(),
      onToggleFps: vi.fn(),
      onSkipTurn: vi.fn(),
      onOpenPause: vi.fn(),
      onToggleMute: vi.fn(),
      onDetachParachute,
    });

    const engine = new MatchEngine({
      seed: 'hud-wave3-lockouts',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      teams: [
        { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
        { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['germany'] },
      ],
    });
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
      engine.step(
        { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
        1 / 60,
      );
    }

    const drawerItems = findAll(root, (el) => el.className.includes('arsenal-item'));
    const girderBtn = drawerItems.find((el) => el.dataset.weaponId === 'girder')!;
    const parachuteBtn = drawerItems.find((el) => el.dataset.weaponId === 'parachute')!;
    const lowgBtn = drawerItems.find((el) => el.dataset.weaponId === 'low_gravity')!;
    const doubleDmgBtn = drawerItems.find((el) => el.dataset.weaponId === 'double_damage')!;

    // Initially enabled
    engine.selectedWeapon = 'bazooka';
    hud.update(engine, 'tabletop', false, false, null);
    expect(girderBtn.disabled).toBe(false);
    expect(parachuteBtn.disabled).toBe(false);
    expect(lowgBtn.disabled).toBe(false);
    expect(doubleDmgBtn.disabled).toBe(false);

    // Mark all 4 free actions as spent this turn -> all 4 disable & lock
    engine.bridgeUsedThisTurn = true;
    engine.parachuteUsedThisTurn = true;
    engine.lowGravityUsedThisTurn = true;
    engine.doubleDamageUsedThisTurn = true;
    hud.update(engine, 'tabletop', false, false, null);

    expect(girderBtn.disabled).toBe(true);
    expect(girderBtn.classList.contains('locked')).toBe(true);
    expect(parachuteBtn.disabled).toBe(true);
    expect(parachuteBtn.classList.contains('locked')).toBe(true);
    expect(lowgBtn.disabled).toBe(true);
    expect(lowgBtn.classList.contains('locked')).toBe(true);
    expect(doubleDmgBtn.disabled).toBe(true);
    expect(doubleDmgBtn.classList.contains('locked')).toBe(true);

    // While actively gliding, parachute drawer button stays enabled and clicking it triggers onDetachParachute
    engine.activeTool = { kind: 'parachute' };
    hud.update(engine, 'tabletop', false, false, null);
    expect(parachuteBtn.disabled).toBe(false);
    expect(parachuteBtn.classList.contains('active')).toBe(true);
    parachuteBtn.click();
    expect(onDetachParachute).toHaveBeenCalledTimes(1);
    expect(onSelectWeapon).not.toHaveBeenCalled();

    hud.dispose();
  });

  it('MatchHud renders Steel Bridge shape banners, disables FPS Aim for girder, and renders Glide Chute banners', () => {
    const root = new FakeElement('div');
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon: vi.fn(),
      onToggleCamera: vi.fn(),
      onToggleFps: vi.fn(),
      onSkipTurn: vi.fn(),
      onOpenPause: vi.fn(),
      onToggleMute: vi.fn(),
    });

    const engine = new MatchEngine({
      seed: 'hud-wave3-banners',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      turnSeconds: 45,
      suddenDeathRound: 0,
      suddenDeathOneHp: false,
      crateIntervalTurns: 0,
      teams: [
        { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
        { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['germany'] },
      ],
    });
    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
      engine.step(
        { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
        1 / 60,
      );
    }

    const promptEl = findAll(root, (el) => el.className.includes('hud-airstrike-prompt'))[0];
    const fpsBtn = findAll(root, (el) => el.tagName === 'BUTTON' && el.textContent.includes('FPS'))[0];

    // Steel Bridge: default ('flat'), 'ramp', 'wall' + disables FPS Aim
    engine.selectWeapon('girder');
    hud.update(engine, 'tabletop', false, false, null);
    expect(promptEl.style.display).toBe('block');
    expect(promptEl.textContent).toBe(
      'STEEL BRIDGE · Click to place · Flat Bridge · Drag to pan',
    );
    expect(fpsBtn.disabled).toBe(true);

    hud.update(engine, 'tabletop', false, false, null, 'ramp');
    expect(promptEl.textContent).toBe(
      'STEEL BRIDGE · Click to place · 30° Ramp · Drag to pan',
    );
    expect(fpsBtn.disabled).toBe(true);

    hud.update(engine, 'tabletop', false, false, null, 'wall');
    expect(promptEl.textContent).toBe(
      'STEEL BRIDGE · Click to place · Blast Wall · Drag to pan',
    );
    expect(fpsBtn.disabled).toBe(true);

    // Glide Chute armed banner
    engine.selectWeapon('parachute');
    engine.parachuteArmed = true;
    hud.update(engine, 'tabletop', false, false, null);
    expect(promptEl.style.display).toBe('block');
    expect(promptEl.textContent).toBe('GLIDE CHUTE ARMED · Step/jump off a ledge to glide!');
    expect(fpsBtn.disabled).toBe(false);

    // Gliding: nothing to say
    engine.activeTool = { kind: 'parachute' };
    hud.update(engine, 'tabletop', false, false, null);
    expect(promptEl.style.display).toBe('none');

    hud.dispose();
  });

  it('MatchHud shows the rope prompt, hanging or selected, in both views', () => {
    for (const side of [false, true]) {
      const root = new FakeElement('div');
      const hud = new MatchHud(root as unknown as HTMLElement, {
        onSelectWeapon: vi.fn(),
        onToggleCamera: vi.fn(),
        onToggleFps: vi.fn(),
        onSkipTurn: vi.fn(),
        onOpenPause: vi.fn(),
        onToggleMute: vi.fn(),
      });
      const engine = new MatchEngine(
        side ? { ...makeTestConfig(), gameMode: 'side', mapSize: 'small' } : makeTestConfig(),
      );
      engine.phase = 'ACTING';
      engine.selectedWeapon = 'rope';
      const promptEl = findAll(root, (el) => el.className.includes('hud-airstrike-prompt'))[0];
      const prompt = () => {
        hud.update(engine, side ? 'side' : 'tabletop', false);
        expect(promptEl.style.display).toBe('block');
        return promptEl.textContent;
      };

      expect(prompt()).toBe(
        side ? 'ROPE · 5 latches left' : 'ROPE · 5 latches left · point at a block',
      );
      engine.ropeLatchesLeft = 1;
      expect(prompt()).toBe(
        side ? 'ROPE · 1 latch left' : 'ROPE · 1 latch left · point at a block',
      );
      engine.ropeLatchesLeft = 4;
      engine.activeTool = {
        kind: 'rope',
        pivots: [{ x: 0, y: 30, z: 0 }],
        length: 5,
        pull: 0,
        reeling: false,
        swung: true,
        standing: false,
        restTime: 0,
      };
      expect(prompt()).toBe('ROPE · 4 latches left');
      engine.activeTool = null;
      engine.ropeLatchesLeft = 0;
      expect(prompt()).toBe('ROPE · no latches left this turn');
      hud.dispose();
    }
  });
});

describe('SetupOverlay Custom Maps & EndOverlay Edit Map controls', () => {
  const originalDocument = (globalThis as { document?: unknown }).document;

  beforeEach(() => {
    (globalThis as { document?: unknown }).document = createFakeDocument();
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { document?: unknown }).document = originalDocument;
  });

  it('SetupOverlay exposes Level Editor button, Custom Maps library, disables procedural fields on custom select, and blurs buttons', async () => {
    const root = new FakeElement('div');
    const onOpenEditor = vi.fn();
    const onSelectCustomMap = vi.fn();
    const onEditCustomMap = vi.fn();
    const onDeleteCustomMap = vi.fn();
    const onImportCustomMapFile = vi.fn();

    const setup = new SetupOverlay(root as unknown as HTMLElement, {
      onPreviewChange: vi.fn(),
      onStartMatch: vi.fn(),
      onOpenEditor,
      onSelectCustomMap,
      onEditCustomMap,
      onDeleteCustomMap,
      onImportCustomMapFile,
    });

    const editorBtn = root.find((el) => el.classList.contains('setup-editor-btn'))!;
    expect(editorBtn).toBeDefined();
    expect(editorBtn.textContent).toContain('Level Editor');
    editorBtn.click();
    expect(onOpenEditor).toHaveBeenCalledTimes(1);
    expect(editorBtn.blurCount).toBe(1);

    setup.setCustomMaps(
      [
        {
          id: 'map_alpha',
          name: 'Bunker Ridge',
          mapSize: 'small',
          biome: 'alpine',
          waterLevel: 6.5,
          spawnCount: 4,
          updatedAt: 1000,
        },
        {
          id: 'map_beta',
          name: 'Volcano Ring',
          mapSize: 'large',
          biome: 'volcanic',
          waterLevel: 8.0,
          spawnCount: 2,
          updatedAt: 900,
        },
      ],
      null,
    );

    const alphaSelectBtn = root.find((el) => el.dataset.customMapId === 'map_alpha')!;
    expect(alphaSelectBtn).toBeDefined();
    alphaSelectBtn.click();
    expect(onSelectCustomMap).toHaveBeenCalledWith('map_alpha');
    expect(alphaSelectBtn.blurCount).toBe(1);

    // Selecting a custom map disables procedural controls visually & functionally
    const seedInput = root.find((el) => el.classList.contains('seed-input'))!;
    const fjordBtn = root.find((el) => el.dataset.preset === 'fjord_strait')!;
    const singleModeBtn = root.find((el) => el.dataset.mapMode === 'single')!;
    const japanChip = root.find((el) => el.dataset.countryId === 'japan')!;
    expect(seedInput.disabled).toBe(true);
    expect(fjordBtn.disabled).toBe(true);
    expect(singleModeBtn.disabled).toBe(true);
    expect(japanChip.disabled).toBe(true);
    expect(setup.getCurrentConfig().customMapId).toBe('map_alpha');
    expect(setup.getCurrentConfig().customMapName).toBe('Bunker Ridge');

    // Edit & Delete buttons on custom map chips
    const editAlphaBtn = root.find((el) => el.dataset.editCustomMap === 'map_alpha')!;
    editAlphaBtn.click();
    expect(onEditCustomMap).toHaveBeenCalledWith('map_alpha');
    expect(editAlphaBtn.blurCount).toBe(1);

    const deleteBetaBtn = root.find((el) => el.dataset.deleteCustomMap === 'map_beta')!;
    deleteBetaBtn.click();
    deleteBetaBtn.click();
    expect(onDeleteCustomMap).toHaveBeenCalledWith('map_beta');
    expect(deleteBetaBtn.blurCount).toBe(2);

    // Import .cbmap file input
    const importInput = root.find((el) => el.tagName === 'INPUT' && el.type === 'file')!;
    importInput.files = [{ text: async () => '{"version":1,"id":"imp"}' }];
    importInput.dispatch('change');
    await Promise.resolve();
    expect(onImportCustomMapFile).toHaveBeenCalledWith('{"version":1,"id":"imp"}');

    // Switching back to Procedural Island re-enables procedural controls
    const procBtn = root.find((el) => el.dataset.customMap === 'procedural')!;
    procBtn.click();
    expect(onSelectCustomMap).toHaveBeenCalledWith(null);
    expect(procBtn.blurCount).toBe(1);
    expect(seedInput.disabled).toBe(false);
    expect(fjordBtn.disabled).toBe(false);
    expect(singleModeBtn.disabled).toBe(false);
    expect(japanChip.disabled).toBe(false);
    expect(setup.getCurrentConfig().customMapId).toBeUndefined();

    setup.dispose();
  });

  it('setup map chip shows who saved it', () => {
    const root = new FakeElement('div');
    const setup = new SetupOverlay(root as unknown as HTMLElement, {
      onPreviewChange: vi.fn(),
      onStartMatch: vi.fn(),
      onOpenEditor: vi.fn(),
      onSelectCustomMap: vi.fn(),
      onEditCustomMap: vi.fn(),
      onDeleteCustomMap: vi.fn(),
      onImportCustomMapFile: vi.fn(),
    });
    const meta = {
      id: 'map_a',
      name: 'A',
      mapSize: 'small' as const,
      biome: 'alpine' as const,
      waterLevel: 6,
      spawnCount: 2,
      updatedAt: 1,
    };
    setup.setCustomMaps([{ ...meta, savedBy: 'Ann' }], null);
    const by = root.find((el) => el.classList.contains('custom-map-by'))!;
    expect(by.textContent).toBe('by Ann');
    setup.setCustomMaps([meta], null);
    expect(root.find((el) => el.classList.contains('custom-map-by'))).toBeUndefined();
    setup.dispose();
  });

  it('setup delete asks once before deleting', () => {
    const onDeleteCustomMap = vi.fn();
    const root = new FakeElement('div');
    const setup = new SetupOverlay(root as unknown as HTMLElement, {
      onPreviewChange: vi.fn(),
      onStartMatch: vi.fn(),
      onOpenEditor: vi.fn(),
      onSelectCustomMap: vi.fn(),
      onEditCustomMap: vi.fn(),
      onDeleteCustomMap,
      onImportCustomMapFile: vi.fn(),
    });
    setup.setCustomMaps(
      [
        {
          id: 'map_a',
          name: 'A',
          mapSize: 'small',
          biome: 'alpine',
          waterLevel: 6,
          spawnCount: 2,
          updatedAt: 1,
        },
      ],
      null,
    );
    const btn = root.find((el) => el.dataset.deleteCustomMap === 'map_a')!;
    btn.click();
    expect(onDeleteCustomMap).not.toHaveBeenCalled();
    expect(btn.textContent).toBe('Delete?');
    expect(btn.getAttribute('aria-label')).toBe('Confirm delete A');
    btn.click();
    expect(onDeleteCustomMap).toHaveBeenCalledTimes(1);
    expect(onDeleteCustomMap).toHaveBeenCalledWith('map_a');
    setup.dispose();
  });

  it('SetupOverlay.showCustomMapNotice displays inline error/success messages and auto-clears after 4s', () => {
    vi.useFakeTimers();
    const root = new FakeElement('div');
    const setup = new SetupOverlay(root as unknown as HTMLElement, {
      onPreviewChange: vi.fn(),
      onStartMatch: vi.fn(),
    });

    const notice = root.find((el) => el.classList.contains('custom-map-notice'))!;
    expect(notice).toBeDefined();
    expect(notice.style.display).toBe('none');

    setup.showCustomMapNotice('Invalid .cbmap', true);
    expect(notice.style.display).toBe('block');
    expect(notice.textContent).toBe('Invalid .cbmap');
    expect(notice.classList.contains('error')).toBe(true);

    vi.advanceTimersByTime(4000);
    expect(notice.style.display).toBe('none');
    expect(notice.classList.contains('error')).toBe(false);

    setup.showCustomMapNotice('Imported "Alpine Fortress"!');
    expect(notice.style.display).toBe('block');
    expect(notice.textContent).toBe('Imported "Alpine Fortress"!');
    expect(notice.classList.contains('error')).toBe(false);

    setup.dispose();
  });

  it('EndOverlay shows Restart Custom Map & Edit Map in pause and Rematch (Same Map) & Edit Map in match over', () => {
    const parent = new FakeElement('div');
    const onRestartSameSeed = vi.fn();
    const onEditMap = vi.fn();
    const onBackToSetup = vi.fn();

    const overlay = new EndOverlay(parent as unknown as HTMLElement, {
      onResume: vi.fn(),
      onRestartSameSeed,
      onNewIsland: vi.fn(),
      onBackToSetup,
      onEditMap,
      onVolumeChange: vi.fn(),
      onMuteToggle: vi.fn(),
    });

    // Pause on custom map
    overlay.showPause(0.8, false, true);
    const restartCustomBtn = parent.find(
      (el) => el.tagName === 'BUTTON' && el.textContent === 'Restart Custom Map',
    )!;
    const pauseEditBtn = parent.find(
      (el) => el.tagName === 'BUTTON' && el.textContent === 'Edit Map',
    )!;
    expect(restartCustomBtn).toBeDefined();
    expect(pauseEditBtn).toBeDefined();

    // Match-ending pause actions arm on the first click and fire on the confirming second click
    restartCustomBtn.click();
    expect(onRestartSameSeed).not.toHaveBeenCalled();
    expect(restartCustomBtn.classList.contains('confirming')).toBe(true);
    restartCustomBtn.click();
    expect(onRestartSameSeed).toHaveBeenCalledTimes(1);
    expect(restartCustomBtn.blurCount).toBe(2);
    expect(restartCustomBtn.textContent).toBe('Restart Custom Map');

    pauseEditBtn.click();
    pauseEditBtn.click();
    expect(onEditMap).toHaveBeenCalledTimes(1);
    expect(pauseEditBtn.blurCount).toBe(2);

    // A test match from the Level Editor goes back on the first click
    overlay.showPause(0.8, false, true, { testMatch: true });
    parent.findAll((el) => el.tagName === 'BUTTON' && el.textContent === 'Edit Map').at(-1)!.click();
    expect(onEditMap).toHaveBeenCalledTimes(2);

    // Match Over on custom map
    const customEngine = new MatchEngine(
      makeTestConfig({
        customMapId: 'map_custom_1',
        customMapName: 'Bunker Ridge',
      }),
    );
    customEngine.phase = 'MATCH_OVER';
    customEngine.winnerTeamIndex = 0;
    overlay.showMatchOver(customEngine);

    const rematchSameBtn = parent.find(
      (el) => el.tagName === 'BUTTON' && el.textContent === 'Rematch (Same Map)',
    )!;
    const endEditBtn = parent.find(
      (el) => el.tagName === 'BUTTON' && el.textContent === 'Edit Map',
    )!;
    const backBtn = parent.find(
      (el) => el.tagName === 'BUTTON' && el.textContent === 'Back to Setup',
    )!;

    expect(rematchSameBtn).toBeDefined();
    expect(endEditBtn).toBeDefined();
    expect(backBtn).toBeDefined();

    rematchSameBtn.click();
    expect(onRestartSameSeed).toHaveBeenCalledTimes(2);
    expect(rematchSameBtn.blurCount).toBe(1);

    endEditBtn.click();
    expect(onEditMap).toHaveBeenCalledTimes(3);
    expect(endEditBtn.blurCount).toBe(1);

    backBtn.click();
    expect(onBackToSetup).toHaveBeenCalledTimes(1);
    expect(backBtn.blurCount).toBe(1);

    overlay.dispose();
  });
});

describe('Online Multiplayer UI & MatchView adaptation', () => {
  const originalDocument = (globalThis as { document?: unknown }).document;

  beforeEach(() => {
    (globalThis as { document?: unknown }).document = createFakeDocument();
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { document?: unknown }).document = originalDocument;
  });

  function makeRemoteHumanView(
    engine: MatchEngine,
    opts: {
      localTeamIndex?: number | null;
      viewerTeamIndex?: number | null;
      localControls?: boolean;
      redactActiveUnit?: boolean;
    } = {},
  ): MatchView {
    const localTeamIndex = opts.localTeamIndex ?? 0;
    const viewerTeamIndex = opts.viewerTeamIndex ?? null;
    const localControls = opts.localControls ?? false;
    const redactActiveUnit = opts.redactActiveUnit ?? false;

    return {
      get config() {
        return engine.config;
      },
      get grid() {
        return engine.grid;
      },
      get fog() {
        return engine.fog;
      },
      get phase() {
        return engine.phase;
      },
      get roundNumber() {
        return engine.roundNumber;
      },
      get turnCount() {
        return engine.turnCount;
      },
      get waterLevel() {
        return engine.waterLevel;
      },
      get suddenDeathActive() {
        return engine.suddenDeathActive;
      },
      get wind() {
        return engine.wind;
      },
      get teams() {
        return engine.teams;
      },
      get units() {
        return engine.units;
      },
      get projectiles() {
        return engine.projectiles;
      },
      get mines() {
        return engine.mines;
      },
      get crates() {
        return engine.crates;
      },
      get fireEmbers() {
        return engine.fireEmbers;
      },
      get gasClouds() {
        return engine.gasClouds;
      },
      forts: null,
      get activeTeamIndex() {
        return engine.activeTeamIndex;
      },
      get activeUnitId() {
        return redactActiveUnit ? null : engine.activeUnitId;
      },
      get turnTimer() {
        return engine.turnTimer;
      },
      get retreatTimer() {
        return engine.retreatTimer;
      },
      get selectedWeapon() {
        return engine.selectedWeapon;
      },
      get fuseSeconds() {
        return engine.fuseSeconds;
      },
      get isCharging() {
        return engine.isCharging;
      },
      get chargeRatio() {
        return engine.chargeRatio;
      },
      get ropeLatchesLeft() {
        return engine.ropeLatchesLeft;
      },
      get shotgunShotsLeft() {
        return engine.shotgunShotsLeft;
      },
      get activeTool() {
        return engine.activeTool;
      },
      get jetpackUsedThisTurn() {
        return engine.jetpackUsedThisTurn;
      },
      get pogoUsedThisTurn() {
        return engine.pogoUsedThisTurn;
      },
      get activeCritters() {
        return engine.activeCritters;
      },
      get activeDisasters() {
        return engine.activeDisasters;
      },
      get bridgeUsedThisTurn() {
        return engine.bridgeUsedThisTurn;
      },
      get parachuteUsedThisTurn() {
        return engine.parachuteUsedThisTurn;
      },
      get parachuteArmed() {
        return engine.parachuteArmed;
      },
      get lowGravityActive() {
        return engine.lowGravityActive;
      },
      get lowGravityUsedThisTurn() {
        return engine.lowGravityUsedThisTurn;
      },
      get damageMultiplier() {
        return engine.damageMultiplier;
      },
      get radarScan() {
        return engine.radarScan;
      },
      get doubleDamageUsedThisTurn() {
        return engine.doubleDamageUsedThisTurn;
      },
      get homingTarget() {
        return engine.homingTarget;
      },
      get winnerTeamIndex() {
        return engine.winnerTeamIndex;
      },
      get isDraw() {
        return engine.isDraw;
      },
      get stats() {
        return engine.stats;
      },
      getActiveUnit() {
        return redactActiveUnit ? null : engine.getActiveUnit();
      },
      getTeamTotalHp(teamIndex: number) {
        return engine.getTeamTotalHp(teamIndex);
      },
      getViewerTeamIndex() {
        return viewerTeamIndex;
      },
      getHazardFocusPoint() {
        return engine.getHazardFocusPoint();
      },
      getControlledCritter() {
        return engine.getControlledCritter();
      },
      getCritterFocusPoint() {
        return engine.getCritterFocusPoint();
      },
      getDisasterFocusPoint() {
        return engine.getDisasterFocusPoint();
      },
      getFortFocusPoint() {
        return null;
      },
      validateTeleportTarget(hitPoint, hitNormal, viewerTeam) {
        return engine.validateTeleportTarget(hitPoint, hitNormal, viewerTeam);
      },
      getLocalTeamIndex() {
        return localTeamIndex;
      },
      isLocalPlayerControllingTurn() {
        return localControls;
      },
    };
  }

  it('MatchHud locks controls, hides opponent weapon/ammo, shows Hidden when activeUnitId is null, and renders network pill + banner', () => {
    const root = new FakeElement('div');
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon: vi.fn(),
      onToggleCamera: vi.fn(),
      onToggleFps: vi.fn(),
      onSkipTurn: vi.fn(),
      onOpenPause: vi.fn(),
      onToggleMute: vi.fn(),
    });

    const engine = new MatchEngine(
      makeTestConfig({
        teams: [
          {
            name: 'Allies',
            color: TEAM_COLORS[0],
            isCpu: false,
            cpuDifficulty: 'normal',
            nations: ['poland'],
          },
          {
            name: 'Axis',
            color: TEAM_COLORS[1],
            isCpu: false,
            cpuDifficulty: 'normal',
            nations: ['germany'],
          },
        ],
      }),
    );

    for (let i = 0; i < 120 && engine.phase !== 'ACTING'; i++) {
      engine.step(
        { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
        1 / 60,
      );
    }

    // Switch to remote human team (Axis, isCpu: false)
    engine.activeTeamIndex = 1;
    const axisUnit = engine.units.find((u) => u.teamIndex === 1)!;
    engine.activeUnitId = axisUnit.id;
    engine.selectedWeapon = 'airstrike';
    engine.isCharging = true;
    engine.chargeRatio = 0.7;
    engine.turnTimer = 28.2;

    // Open arsenal drawer first to verify it auto-closes on remote turn
    hud.toggleArsenalDrawer();
    expect(hud.isArsenalDrawerOpen()).toBe(true);

    const visibleRemoteView = makeRemoteHumanView(engine, {
      localTeamIndex: 0,
      viewerTeamIndex: null,
      localControls: false,
      redactActiveUnit: false,
    });

    hud.update(visibleRemoteView, 'tabletop', false, true, null, 'flat', {
      roomCode: 'K7M4QX',
      pingMs: 24,
      bannerText: 'Axis disconnected — 45s to reconnect',
      bannerWarn: true,
    });

    expect(hud.isArsenalDrawerOpen()).toBe(false);

    const timerEl = root.find((el) => el.classList.contains('hud-timer'))!;
    expect(timerEl.textContent).toBe("Axis's Turn · 29s");

    const unitLine = root.find((el) => el.classList.contains('hud-line-unit'))!;
    expect(unitLine.textContent).toContain(axisUnit.name);
    expect(unitLine.textContent).toContain('Axis');
    expect(unitLine.textContent).not.toContain('CPU');

    const weaponLine = root.find((el) => el.classList.contains('hud-line-weapon'))!;
    expect(weaponLine.textContent).toBe('Opponent Turn');
    const tipLine = root.find((el) => el.classList.contains('hud-line-tip'))!;
    expect(tipLine.textContent).toBe('Waiting for Axis...');

    // Controls locked on remote human turn
    const weaponButtons = root.findAll((el) => el.classList.contains('weapon-slot'));
    expect(weaponButtons.every((b) => b.disabled)).toBe(true);
    const arsenalToggle = root.find((el) => el.classList.contains('arsenal-toggle-btn'))!;
    expect(arsenalToggle.disabled).toBe(true);
    const skipBtn = root.find((el) => el.classList.contains('hud-skip-btn'))!;
    expect(skipBtn.disabled).toBe(true);
    const fpsBtn = root.find((el) => el.tagName === 'BUTTON' && el.textContent.includes('FPS'))!;
    expect(fpsBtn.disabled).toBe(true);

    // Hotbar & Arsenal still display the local team's own real ammo (including ∞) even when opponent ammo is redacted to 0
    for (const k of Object.keys(engine.teams[1].ammo) as Array<keyof (typeof engine.teams)[1]['ammo']>) {
      engine.teams[1].ammo[k] = 0;
    }
    engine.teams[0].ammo.bazooka = Infinity;
    engine.teams[0].ammo.grenade = 4;
    hud.update(visibleRemoteView, 'tabletop', false, true, null, 'flat', {
      roomCode: 'K7M4QX',
      pingMs: 24,
      bannerText: 'Axis disconnected — 45s to reconnect',
      bannerWarn: true,
    });
    const bazookaSlot = root.find(
      (el) => el.classList.contains('weapon-slot') && el.dataset.weaponId === 'bazooka',
    )!;
    const grenadeSlot = root.find(
      (el) => el.classList.contains('weapon-slot') && el.dataset.weaponId === 'grenade',
    )!;
    expect(bazookaSlot.textContent).toContain('∞');
    expect(grenadeSlot.textContent).toContain('4');
    expect(bazookaSlot.disabled).toBe(true);
    expect(grenadeSlot.disabled).toBe(true);

    // Charge bar, placement prompt, and FPS reticle stay hidden on remote human turn
    const chargeWrap = root.find((el) => el.classList.contains('charge-bar-wrap'))!;
    expect(chargeWrap.classList.contains('hidden-meter')).toBe(true);
    const promptEl = root.find((el) => el.classList.contains('hud-airstrike-prompt'))!;
    expect(promptEl.style.display).toBe('none');
    const fpsReticle = root.find((el) => el.classList.contains('fps-reticle'))!;
    expect(fpsReticle.style.display).toBe('none');

    // Network pill & banner rendered
    const netPill = root.find((el) => el.classList.contains('hud-net-pill'))!;
    expect(netPill.style.display).not.toBe('none');
    expect(netPill.textContent).toBe('ROOM K7M4QX · 24ms');
    const netBanner = root.find((el) => el.classList.contains('hud-net-banner'))!;
    expect(netBanner.style.display).not.toBe('none');
    expect(netBanner.textContent).toBe('Axis disconnected — 45s to reconnect');

    // Fog redacted activeUnitId === null
    const shroudedView = makeRemoteHumanView(engine, {
      localTeamIndex: 0,
      viewerTeamIndex: 0,
      localControls: false,
      redactActiveUnit: true,
    });
    hud.update(shroudedView, 'tabletop', false, false, null, 'flat', null);

    expect(unitLine.textContent).toContain('Hidden');
    expect(unitLine.textContent).toContain('Axis');
    const hpSpan = root.find((el) => el.classList.contains('hud-unit-hp'))!;
    expect(hpSpan.textContent).toBe('???');
    expect(weaponLine.textContent).toBe('??? (Shrouded in Fog)');
    expect(netPill.style.display).toBe('none');
    expect(netBanner.style.display).toBe('none');

    hud.dispose();
  });

  it('EndOverlay adapts Pause and Match Over modals for online mode (Host vs Guest)', () => {
    const parent = new FakeElement('div');
    const onBackToSetup = vi.fn();
    const onReturnToLobby = vi.fn();

    const overlay = new EndOverlay(parent as unknown as HTMLElement, {
      onResume: vi.fn(),
      onRestartSameSeed: vi.fn(),
      onNewIsland: vi.fn(),
      onBackToSetup,
      onReturnToLobby,
      onEditMap: vi.fn(),
      onVolumeChange: vi.fn(),
      onMuteToggle: vi.fn(),
    });

    // Online Pause
    overlay.showPause(0.7, false, true, { isOnline: true });
    expect(parent.textContent).toContain('Match continues live on server');
    expect(parent.find((el) => el.tagName === 'BUTTON' && el.textContent.includes('Restart'))).toBeUndefined();
    expect(parent.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Edit Map')).toBeUndefined();
    expect(parent.find((el) => el.tagName === 'BUTTON' && el.textContent === 'New Random Island')).toBeUndefined();

    const leaveMatchBtn = parent.find(
      (el) => el.tagName === 'BUTTON' && el.textContent === 'Leave Match',
    )!;
    expect(leaveMatchBtn).toBeDefined();
    // Leaving a live match is a two-click confirm, like the other match-ending actions
    leaveMatchBtn.click();
    expect(onBackToSetup).not.toHaveBeenCalled();
    expect(leaveMatchBtn.classList.contains('confirming')).toBe(true);
    leaveMatchBtn.click();
    expect(onBackToSetup).toHaveBeenCalledTimes(1);
    expect(leaveMatchBtn.blurCount).toBe(2);

    // Online Match Over (Host)
    const engine = new MatchEngine(makeTestConfig());
    engine.phase = 'MATCH_OVER';
    engine.winnerTeamIndex = 0;
    const view = makeRemoteHumanView(engine, { localTeamIndex: 0, localControls: true });

    overlay.showMatchOver(view, { isOnline: true, isHost: true });
    const returnBtn = parent.find(
      (el) => el.tagName === 'BUTTON' && el.textContent === 'Return to Lobby',
    )!;
    const leaveRoomBtn = parent.find(
      (el) => el.tagName === 'BUTTON' && el.textContent === 'Leave Room',
    )!;
    expect(returnBtn).toBeDefined();
    expect(returnBtn.disabled).toBe(false);
    expect(leaveRoomBtn).toBeDefined();
    expect(parent.find((el) => el.tagName === 'BUTTON' && el.textContent.includes('Rematch'))).toBeUndefined();

    returnBtn.click();
    expect(onReturnToLobby).toHaveBeenCalledTimes(1);
    expect(returnBtn.blurCount).toBe(1);

    leaveRoomBtn.click();
    expect(onBackToSetup).toHaveBeenCalledTimes(2);
    expect(leaveRoomBtn.blurCount).toBe(1);

    // Online Match Over (Guest)
    overlay.showMatchOver(view, { isOnline: true, isHost: false });
    const waitingBtn = parent.find(
      (el) => el.tagName === 'BUTTON' && el.textContent === 'Waiting for Host...',
    )!;
    expect(waitingBtn).toBeDefined();
    expect(waitingBtn.disabled).toBe(true);
    expect(
      parent.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Leave Room'),
    ).toBeDefined();

    overlay.dispose();
  });

  it('SetupOverlay exposes Online Multiplayer button and Rejoin Room banner', () => {
    const root = new FakeElement('div');
    const onOpenMultiplayer = vi.fn();
    const onRejoinRoom = vi.fn();

    const setup = new SetupOverlay(root as unknown as HTMLElement, {
      onPreviewChange: vi.fn(),
      onStartMatch: vi.fn(),
      onOpenMultiplayer,
      onRejoinRoom,
    });

    const mpBtn = root.find((el) => el.classList.contains('setup-mp-btn'))!;
    expect(mpBtn).toBeDefined();
    expect(mpBtn.textContent).toContain('Online Multiplayer');
    mpBtn.click();
    expect(onOpenMultiplayer).toHaveBeenCalledTimes(1);
    expect(mpBtn.blurCount).toBe(1);

    const rejoinBanner = root.find((el) => el.classList.contains('setup-rejoin-banner'))!;
    expect(rejoinBanner).toBeDefined();
    expect(rejoinBanner.style.display).toBe('none');

    setup.setRejoinRoomCode('K7M4QX');
    expect(rejoinBanner.style.display).not.toBe('none');
    expect(rejoinBanner.textContent).toContain('Active Match: Room K7M4QX');

    const rejoinBtn = rejoinBanner.find(
      (el) => el.tagName === 'BUTTON' && el.textContent === 'Rejoin',
    )!;
    expect(rejoinBtn).toBeDefined();
    rejoinBtn.click();
    expect(onRejoinRoom).toHaveBeenCalledTimes(1);
    expect(rejoinBtn.blurCount).toBe(1);

    setup.setRejoinRoomCode(null);
    expect(rejoinBanner.style.display).toBe('none');

    setup.dispose();
  });
  it('RadarOverlay renders one arrow per ping, hides on null, clears', () => {
    const parent = new FakeElement('div');
    const overlay = new RadarOverlay(parent as unknown as HTMLElement);
    const cam = new THREE.PerspectiveCamera(44, 16 / 10);
    cam.lookAt(0, 0, -1);
    cam.updateMatrixWorld(true);
    const scan = {
      origin: { x: 0, y: 0, z: 0 },
      pings: [{ bearing: 0, distance: 40 }, { bearing: 3, distance: 60 }],
    };
    overlay.update(scan, cam, 1600, 1000);
    const arrows = () => findAll(parent, (el) => el.className.includes('radar-arrow'));
    expect(arrows()).toHaveLength(2);
    expect(findAll(parent, (el) => el.className.includes('radar-distance'))[0].textContent).toBe('~40m');
    overlay.update(null, cam, 1600, 1000);
    expect(arrows().every((a) => a.style.display === 'none')).toBe(true);
    overlay.clear();
    expect(arrows()).toHaveLength(0);
  });

  it('RadarOverlay says "No hidden enemies" only for an empty scan; clear() hides it', () => {
    const parent = new FakeElement('div');
    const overlay = new RadarOverlay(parent as unknown as HTMLElement);
    const cam = new THREE.PerspectiveCamera(44, 16 / 10);
    cam.lookAt(0, 0, -1);
    cam.updateMatrixWorld(true);
    const o = { x: 0, y: 0, z: 0 };
    const hint = () => parent.find((el) => el.className === 'radar-hint')!;
    overlay.update({ origin: o, pings: [] }, cam, 1600, 1000);
    expect(hint().style.display).toBe('');
    expect(hint().textContent).toBe('No hidden enemies');
    overlay.update({ origin: o, pings: [{ bearing: 0, distance: 40 }] }, cam, 1600, 1000);
    expect(hint().style.display).toBe('none');
    overlay.update({ origin: o, pings: [] }, cam, 1600, 1000);
    overlay.clear();
    expect(hint().style.display).toBe('none');
  });

  it('MatchHud radar slot is hidden without fog, visible with fog, spent after a scan', () => {
    const root = new FakeElement('div');
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon: vi.fn(), onToggleCamera: vi.fn(), onToggleFps: vi.fn(),
      onSkipTurn: vi.fn(), onOpenPause: vi.fn(), onToggleMute: vi.fn(),
    });
    const mk = (fogOfWar: boolean) => {
      const e = new MatchEngine(makeTestConfig({ fogOfWar }));
      for (let i = 0; i < 120 && e.phase !== 'ACTING'; i++) {
        e.step({ moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false }, 1 / 60);
      }
      return e;
    };
    const slot = () =>
      findAll(root, (el) => el.className.includes('arsenal-item')).find((el) => el.dataset.weaponId === 'radar')!;
    hud.update(mk(false), 'tabletop', false, false, null);
    expect((slot() as unknown as { hidden: boolean }).hidden).toBe(true);
    const fogEngine = mk(true);
    hud.update(fogEngine, 'tabletop', false, false, null);
    expect((slot() as unknown as { hidden: boolean }).hidden).toBe(false);
    fogEngine.radarScan = { origin: { x: 0, y: 0, z: 0 }, pings: [] };
    hud.update(fogEngine, 'tabletop', false, false, null);
    expect(slot().classList.contains('locked')).toBe(true);
    expect(slot().disabled).toBe(true);
    hud.dispose();
  });

  it('MatchHud renders SUPER tag, Crate only tooltips, super-strike banners, and disables FPS Aim for placement supers', () => {
    const root = new FakeElement('div');
    const hud = new MatchHud(root as unknown as HTMLElement, {
      onSelectWeapon: vi.fn(),
      onToggleCamera: vi.fn(),
      onToggleFps: vi.fn(),
      onSkipTurn: vi.fn(),
      onOpenPause: vi.fn(),
      onToggleMute: vi.fn(),
    });

    const cratesEngine = new MatchEngine(makeTestConfig({ superWeapons: 'crates' }));
    for (let i = 0; i < 120 && cratesEngine.phase !== 'ACTING'; i++) {
      cratesEngine.step(
        { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
        1 / 60,
      );
    }

    const grotto = new MatchEngine(makeTestConfig({ gameMode: 'side', stripStyle: 'grotto' }));
    hud.update(grotto, 'tabletop', false);
    const airstrike = findAll(root, (el) => el.classList.contains('arsenal-item')).find((el) => el.dataset.weaponId === 'airstrike')!;
    expect([airstrike.disabled, airstrike.title]).toEqual([true, 'Airstrike — needs open sky, and this map has a roof']);

    hud.update(cratesEngine, 'tabletop', false);

    const superIds = ['obelisk', 'orbital_laser', 'bomb_500kg', 'meteor_barrage', 'earthquake', 'nuke'] as const;
    for (const id of superIds) {
      const btn = findAll(root, (el) => el.classList.contains('arsenal-item')).find(
        (el) => el.dataset.weaponId === id,
      )!;
      expect(btn).toBeDefined();
      const tag = btn.find((el) => el.classList.contains('aitem-super-tag'));
      expect(tag).toBeDefined();
      expect(tag!.textContent).toBe('SUPER');
      expect(btn.title).toBe('Crate only');
    }

    // In Sandbox mode, teams start with 1 of each super weapon -> normal name — tip title
    const sandboxEngine = new MatchEngine(makeTestConfig({ superWeapons: 'sandbox' }));
    for (let i = 0; i < 120 && sandboxEngine.phase !== 'ACTING'; i++) {
      sandboxEngine.step(
        { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
        1 / 60,
      );
    }
    hud.update(sandboxEngine, 'tabletop', false);

    for (const id of superIds) {
      const btn = findAll(root, (el) => el.classList.contains('arsenal-item')).find(
        (el) => el.dataset.weaponId === id,
      )!;
      expect(btn.title).not.toBe('Crate only');
      expect(btn.title).toContain(' — ');
    }

    // Placement banners and disabled FPS Aim button for obelisk, orbital_laser, bomb_500kg
    const promptEl = root.find((el) => el.classList.contains('hud-airstrike-prompt'))!;
    const fpsBtn = root.find(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('FPS Aim'),
    )!;
    expect(fpsBtn).toBeDefined();

    const expectedBanners: ReadonlyArray<[typeof superIds[number], string]> = [
      ['obelisk', 'MARBLE OBELISK · Click to drop · Drag to pan'],
      ['orbital_laser', 'ORBITAL LASER · Click to lock target · Drag to pan'],
      ['bomb_500kg', '500KG BOMB · Click to call in strike · Drag to pan'],
    ];
    for (const [weaponId, banner] of expectedBanners) {
      sandboxEngine.selectedWeapon = weaponId;
      hud.update(sandboxEngine, 'tabletop', false);
      expect(promptEl.style.display).toBe('block');
      expect(promptEl.textContent).toBe(banner);
      expect(fpsBtn.disabled).toBe(true);
    }

    // Switching back to bazooka re-enables FPS Aim
    sandboxEngine.selectedWeapon = 'bazooka';
    hud.update(sandboxEngine, 'tabletop', false);
    expect(fpsBtn.disabled).toBe(false);

    hud.dispose();
  });

  it('SetupOverlay Super Weapons selector defaults to crates, switches to off/sandbox, persists into config, and blurs on click', () => {
    const parent = new FakeElement('div');
    const setup = new SetupOverlay(parent as unknown as HTMLElement, {
      onPreviewChange: vi.fn(),
      onStartMatch: vi.fn(),
    });

    const cratesBtn = parent.find((el) => el.dataset.superWeapons === 'crates')!;
    const offBtn = parent.find((el) => el.dataset.superWeapons === 'off')!;
    const sandboxBtn = parent.find((el) => el.dataset.superWeapons === 'sandbox')!;

    expect(cratesBtn).toBeDefined();
    expect(offBtn).toBeDefined();
    expect(sandboxBtn).toBeDefined();
    expect(cratesBtn.classList.contains('active')).toBe(true);
    expect(setup.getCurrentConfig().superWeapons).toBe('crates');

    sandboxBtn.click();
    expect(sandboxBtn.blurCount).toBe(1);
    expect(sandboxBtn.classList.contains('active')).toBe(true);
    expect(cratesBtn.classList.contains('active')).toBe(false);
    expect(setup.getCurrentConfig().superWeapons).toBe('sandbox');

    offBtn.click();
    expect(offBtn.blurCount).toBe(1);
    expect(offBtn.classList.contains('active')).toBe(true);
    expect(setup.getCurrentConfig().superWeapons).toBe('off');

    setup.dispose();
  });

  describe('Forts Mode UI (SetupOverlay & MatchHud)', () => {
    it('SetupOverlay toggles Forts Siege, swaps Island Preset for Fort Templates, auto-bumps small->medium while preserving large, clears custom map & reverts on custom map pick, updates preview on team count change, keeps Quick Play classic, and blurs buttons', () => {
      const parent = new FakeElement('div');
      const onPreviewChange = vi.fn();
      const onStartMatch = vi.fn();
      const onSelectCustomMap = vi.fn();

      const setup = new SetupOverlay(parent as unknown as HTMLElement, {
        onPreviewChange,
        onStartMatch,
        onSelectCustomMap,
      });

      const classicBtn = parent.find((el) => el.dataset.gameMode === 'classic')!;
      const fortsBtn = parent.find((el) => el.dataset.gameMode === 'forts')!;
      const twinCitadelsBtn = parent.find((el) => el.dataset.fortTemplate === 'twin_citadels')!;
      const causewayBtn = parent.find((el) => el.dataset.fortTemplate === 'siege_causeway')!;
      const bastionBtn = parent.find((el) => el.dataset.fortTemplate === 'highland_bastion')!;
      const smallBtn = parent.find((el) => el.dataset.mapSize === 'small')!;
      const largeBtn = parent.find((el) => el.dataset.mapSize === 'large')!;
      const presetBtn = parent.find((el) => el.dataset.preset === 'shattered_archipelago')!;

      expect(classicBtn).toBeDefined();
      expect(fortsBtn).toBeDefined();
      expect(twinCitadelsBtn).toBeDefined();
      expect(causewayBtn).toBeDefined();
      expect(bastionBtn).toBeDefined();

      // Default is Classic Skirmish
      expect(classicBtn.classList.contains('active')).toBe(true);
      expect(fortsBtn.classList.contains('active')).toBe(false);
      expect(setup.getCurrentConfig().gameMode).toBe('classic');
      expect(setup.getCurrentConfig().fortTemplate).toBe('twin_citadels');
      expect(setup.getPreviewParams()).toMatchObject({
        gameMode: 'classic',
        fortTemplate: 'twin_citadels',
        teamCount: 2,
      });

      // Terrain & Countries field visible in Classic; Fort Template field hidden
      expect(presetBtn).toBeDefined();
      const mapSelectorEl = parent.find((el) => el.classList.contains('map-selector'))!;
      const presetField = mapSelectorEl.parentNode!;
      const fortTemplateField = twinCitadelsBtn.parentNode!.parentNode!;
      expect(presetField.style.display).not.toBe('none');
      expect(fortTemplateField.style.display).toBe('none');

      // Small -> Forts auto-bumps mapSize small -> medium
      smallBtn.click();
      expect(setup.getCurrentConfig().mapSize).toBe('small');

      fortsBtn.click();
      expect(fortsBtn.blurCount).toBe(1);
      expect(fortsBtn.classList.contains('active')).toBe(true);
      expect(setup.getCurrentConfig().gameMode).toBe('forts');
      expect(setup.getCurrentConfig().mapSize).toBe('medium');
      expect(presetField.style.display).toBe('none');
      expect(fortTemplateField.style.display).not.toBe('none');
      expect(parent.textContent).toContain('Add ≥ 2 Keep markers in Level Editor for Forts Siege');

      // Explicit Large choice is preserved when toggling Classic -> Forts
      classicBtn.click();
      expect(classicBtn.blurCount).toBe(1);
      largeBtn.click();
      expect(setup.getCurrentConfig().mapSize).toBe('large');
      fortsBtn.click();
      expect(setup.getCurrentConfig().mapSize).toBe('large');

      // Selecting Fort Template updates config, preview, and blurs
      causewayBtn.click();
      expect(causewayBtn.blurCount).toBe(1);
      expect(causewayBtn.classList.contains('active')).toBe(true);
      expect(setup.getCurrentConfig().fortTemplate).toBe('siege_causeway');
      expect(onPreviewChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          gameMode: 'forts',
          fortTemplate: 'siege_causeway',
          mapSize: 'large',
          teamCount: 2,
        }),
      );

      // Adding a team in Forts emits immediate preview with teamCount: 3
      const addTeamBtn = parent.find((el) => el.tagName === 'BUTTON' && el.textContent.includes('+ Add Team'))!;
      addTeamBtn.click();
      expect(onPreviewChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          gameMode: 'forts',
          fortTemplate: 'siege_causeway',
          teamCount: 3,
        }),
      );

      // Removing a team in Forts emits immediate preview with teamCount: 2
      const removeTeamBtn = parent.find((el) => el.classList.contains('team-remove-btn'))!;
      expect(removeTeamBtn).toBeDefined();
      removeTeamBtn.click();
      expect(onPreviewChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          gameMode: 'forts',
          fortTemplate: 'siege_causeway',
          teamCount: 2,
        }),
      );

      // Quick Play ALWAYS launches Classic Skirmish even if Custom Match was set to Forts
      const quickPlayBtn = parent.find((el) => el.classList.contains('setup-quickplay-btn'))!;
      quickPlayBtn.click();
      expect(onStartMatch).toHaveBeenLastCalledWith(
        expect.objectContaining({ gameMode: 'classic' }),
      );

      // Custom map interaction: selecting a custom map switches back to Classic; toggling Forts clears custom map
      setup.setCustomMaps(
        [
          {
            id: 'map-1',
            name: 'My Arena',
            mapSize: 'medium',
            biome: 'temperate',
            waterLevel: 5,
            spawnCount: 4,
            updatedAt: 1,
          },
        ],
        null,
      );
      const customMapBtn = parent.find((el) => el.dataset.customMapId === 'map-1')!;
      customMapBtn.click();
      expect(setup.getCurrentConfig().gameMode).toBe('classic');
      expect(onSelectCustomMap).toHaveBeenLastCalledWith('map-1');

      fortsBtn.click();
      expect(setup.getCurrentConfig().gameMode).toBe('forts');
      expect(setup.getCurrentConfig().customMapId).toBeUndefined();
      expect(onSelectCustomMap).toHaveBeenLastCalledWith(null);

      setup.dispose();
    });

    it('SetupOverlay supports dual-mode Fort-ready custom maps with gold FORTS badge and non-destructive team-count guard', () => {
      const parent = new FakeElement('div');
      const onPreviewChange = vi.fn();
      const onStartMatch = vi.fn();
      const onSelectCustomMap = vi.fn();

      const setup = new SetupOverlay(parent as unknown as HTMLElement, {
        onPreviewChange,
        onStartMatch,
        onSelectCustomMap,
      });

      setup.setCustomMaps(
        [
          {
            id: 'classic-only',
            name: 'Classic Isle',
            mapSize: 'medium',
            biome: 'temperate',
            waterLevel: 6,
            spawnCount: 4,
            fortTeamCount: 0,
            updatedAt: 1,
          },
          {
            id: 'fort-2t',
            name: 'Twin Keep Isle',
            mapSize: 'medium',
            biome: 'alpine',
            waterLevel: 6,
            spawnCount: 4,
            fortTeamCount: 2,
            updatedAt: 2,
          },
        ],
        null,
      );

      // Gold badge appears ONLY on Fort-ready custom map
      const classicChip = parent.find((el) => el.dataset.customMapId === 'classic-only')!;
      const fortChip = parent.find((el) => el.dataset.customMapId === 'fort-2t')!;
      expect(classicChip.find((el) => el.classList.contains('custom-map-forts-badge'))).toBeUndefined();
      const badge = fortChip.find((el) => el.classList.contains('custom-map-forts-badge'))!;
      expect(badge).toBeDefined();
      expect(badge.textContent).toContain('🏰 FORTS (2T)');

      // Add a 3rd team BEFORE selecting the 2T custom Fort map
      const addTeamBtn = parent.find((el) => el.tagName === 'BUTTON' && el.textContent.includes('+ Add Team'))!;
      addTeamBtn.click();
      expect(setup.getCurrentConfig().teams).toHaveLength(3);

      // Select Fort-ready custom map, then toggle Forts Siege -> map stays selected, procedural fields hidden!
      fortChip.click();
      expect(fortChip.blurCount).toBe(1);
      expect(onSelectCustomMap).toHaveBeenLastCalledWith('fort-2t');
      onSelectCustomMap.mockClear();

      const fortsBtn = parent.find((el) => el.dataset.gameMode === 'forts')!;
      const classicBtn = parent.find((el) => el.dataset.gameMode === 'classic')!;
      fortsBtn.click();
      expect(fortsBtn.blurCount).toBe(1);
      expect(setup.getCurrentConfig().gameMode).toBe('forts');
      expect(setup.getCurrentConfig().customMapId).toBe('fort-2t');
      expect(onSelectCustomMap).not.toHaveBeenCalled();

      // Procedural controls hidden when Fort-ready custom map is active in Forts Siege
      const procFields = parent.find((el) => el.classList.contains('setup-procedural-fields'))!;
      expect(procFields.style.display).toBe('none');

      // Non-destructive team-count guard: 3 teams are PRESERVED, Add Team & Start Match disabled, inline warning shown
      expect(setup.getCurrentConfig().teams).toHaveLength(3);
      expect(addTeamBtn.disabled).toBe(true);
      const startBtn = parent.find((el) => el.classList.contains('setup-start-btn'))!;
      expect(startBtn.disabled).toBe(true);
      expect(parent.textContent).toContain(
        'This custom Fort map supports up to 2 teams — remove extra teams or switch to Classic',
      );
      startBtn.click();
      expect(onStartMatch).not.toHaveBeenCalled();

      // Removing extra team down to 2 clears warning and re-enables Start Match (Add Team stays disabled at 2/2)
      const removeTeamBtn = parent.find((el) => el.classList.contains('team-remove-btn'))!;
      removeTeamBtn.click();
      expect(setup.getCurrentConfig().teams).toHaveLength(2);
      expect(startBtn.disabled).toBe(false);
      expect(addTeamBtn.disabled).toBe(true);

      // Switching back to Classic keeps Fort map selected and re-enables Add Team
      classicBtn.click();
      expect(setup.getCurrentConfig().gameMode).toBe('classic');
      expect(setup.getCurrentConfig().customMapId).toBe('fort-2t');
      expect(addTeamBtn.disabled).toBe(false);
      expect(procFields.style.display).not.toBe('none');

      // Selecting Classic-only custom map then toggling Forts clears it with concise hint
      const classicChip2 = parent.find((el) => el.dataset.customMapId === 'classic-only')!;
      classicChip2.click();
      fortsBtn.click();
      expect(setup.getCurrentConfig().customMapId).toBeUndefined();
      expect(onSelectCustomMap).toHaveBeenLastCalledWith(null);
      expect(parent.textContent).toContain('Add ≥ 2 Keep markers in Level Editor for Forts Siege');

      setup.dispose();
    });

    it('MatchHud hides Build button and Keep/Wonder badges in Classic Skirmish', () => {
      const parent = new FakeElement('div');
      const hud = new MatchHud(parent as unknown as HTMLElement, {
        onSelectWeapon: vi.fn(),
        onToggleCamera: vi.fn(),
        onSkipTurn: vi.fn(),
        onOpenPause: vi.fn(),
        onToggleMute: vi.fn(),
      });

      const classicEngine = new MatchEngine(makeTestConfig({ gameMode: 'classic' }));
      for (let i = 0; i < 120 && classicEngine.phase !== 'ACTING'; i++) {
        classicEngine.step(
          { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
          1 / 60,
        );
      }

      hud.show();
      hud.update(classicEngine, 'tabletop', false);

      const buildToggle = parent.find((el) => el.dataset.fortBuildToggle !== undefined)!;
      expect(buildToggle).toBeDefined();
      expect(buildToggle.style.display).toBe('none');

      const keepBadges = findAll(parent, (el) => el.classList.contains('tp-keep-badge'));
      for (const b of keepBadges) {
        expect(b.style.display).toBe('none');
      }
      const wonderBadges = findAll(parent, (el) => el.classList.contains('tp-wonder-badge'));
      for (const b of wonderBadges) {
        expect(b.style.display).toBe('none');
      }

      hud.dispose();
    });

    it('MatchHud in Forts Siege shows inline Keep HP / Fog ? / Wonder badge, Fort Build Tray with 6 cards + Upgrade + Repair, disables states, invokes callbacks & blurs, shows placement banners and siege toasts', () => {
      vi.useFakeTimers();
      const parent = new FakeElement('div');
      const onFortSelectBuild = vi.fn();
      const onFortSelectUpgrade = vi.fn();
      const onFortSelectRepair = vi.fn();
      const onFortCancelPlacement = vi.fn();
      const onFortTrayToggle = vi.fn();

      const hud = new MatchHud(parent as unknown as HTMLElement, {
        onSelectWeapon: vi.fn(),
        onToggleCamera: vi.fn(),
        onSkipTurn: vi.fn(),
        onOpenPause: vi.fn(),
        onToggleMute: vi.fn(),
        onFortSelectBuild,
        onFortSelectUpgrade,
        onFortSelectRepair,
        onFortCancelPlacement,
        onFortTrayToggle,
      });

      const fortsEngine = new MatchEngine(
        makeTestConfig({
          gameMode: 'forts',
          fortTemplate: 'twin_citadels',
          mapSize: 'medium',
          fogOfWar: true,
          fogVisionRadius: 24,
        }),
      );
      for (let i = 0; i < 120 && fortsEngine.phase !== 'ACTING'; i++) {
        fortsEngine.step(
          { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
          1 / 60,
        );
      }

      hud.show();
      hud.update(fortsEngine, 'tabletop', false);

      // 1. Inline Keep HP on TeamPanel headers: own team shows Keep HP, unspotted enemy shows 🏰 ?
      const keepBadges = findAll(parent, (el) => el.classList.contains('tp-keep-badge'));
      expect(keepBadges.length).toBe(2);
      expect(keepBadges[0].style.display).not.toBe('none');
      expect(keepBadges[0].textContent).toContain('🏰');
      expect(keepBadges[0].textContent).toContain('350');
      expect(keepBadges[1].style.display).not.toBe('none');
      expect(keepBadges[1].textContent).toContain('🏰 ?');

      // 2. Build toggle visible & enabled during human ACTING
      const buildToggle = parent.find((el) => el.dataset.fortBuildToggle !== undefined)!;
      expect(buildToggle.style.display).not.toBe('none');
      expect(buildToggle.disabled).toBe(false);
      expect(buildToggle.textContent).toContain('Build');

      // Open Build Tray via click -> blurs, notifies toggle, auto-closes Arsenal if open
      hud.toggleArsenalDrawer();
      expect(hud.isArsenalDrawerOpen()).toBe(true);
      buildToggle.click();
      expect(buildToggle.blurCount).toBe(1);
      expect(hud.isFortBuildTrayOpen()).toBe(true);
      expect(hud.isArsenalDrawerOpen()).toBe(false);
      expect(onFortTrayToggle).toHaveBeenCalledWith(true);

      // 3. Single-row Fort Build Tray contains 6 building cards + Upgrade + Repair
      const fortCards = findAll(parent, (el) => el.dataset.fortKind !== undefined);
      expect(fortCards.map((c) => c.dataset.fortKind)).toEqual([
        'watchtower',
        'turret',
        'depot',
        'bunker',
        'bridge',
        'wonder',
      ]);

      // Watchtower card shows "1st: +unlock" pill initially and is enabled
      const watchtowerCard = fortCards.find((c) => c.dataset.fortKind === 'watchtower')!;
      expect(watchtowerCard.disabled).toBe(false);
      expect(watchtowerCard.textContent).toContain('1st: +unlock');

      // Wonder card is disabled initially ("Need 2 buildings")
      const wonderCard = fortCards.find((c) => c.dataset.fortKind === 'wonder')!;
      expect(wonderCard.disabled).toBe(true);
      expect(wonderCard.title).toContain('Need 2 buildings');

      // Upgrade & Repair buttons exist
      const upgradeBtn = parent.find((el) => el.dataset.fortAction === 'upgrade')!;
      const repairBtn = parent.find((el) => el.dataset.fortAction === 'repair')!;
      expect(upgradeBtn).toBeDefined();
      expect(repairBtn).toBeDefined();
      expect(upgradeBtn.disabled).toBe(true); // No Lv.1 buildings built yet
      expect(repairBtn.disabled).toBe(true); // Keep is at full HP

      // Clicking Watchtower invokes callback, blurs, and sets placement banner
      watchtowerCard.click();
      expect(watchtowerCard.blurCount).toBe(1);
      expect(onFortSelectBuild).toHaveBeenCalledWith('watchtower');
      hud.update(fortsEngine, 'tabletop', false);
      const promptEl = parent.find((el) => el.classList.contains('hud-airstrike-prompt'))!;
      expect(promptEl.style.display).toBe('block');
      expect(promptEl.textContent).toBe(
        'FORT BUILD (WATCHTOWER) · Click a highlighted slot',
      );

      // Placement banner for Upgrade & Repair
      hud.setFortPlacementMode('upgrade');
      hud.update(fortsEngine, 'tabletop', false);
      expect(promptEl.textContent).toBe(
        'FORT UPGRADE (LV.2) · Click a connected Lv.1 building',
      );
      hud.setFortPlacementMode('repair');
      hud.update(fortsEngine, 'tabletop', false);
      expect(promptEl.textContent).toBe(
        'FORT REPAIR (+30% HP) · Click a damaged building or Keep',
      );
      hud.setFortPlacementMode(null);

      // 4. Test mocked Forts state: Wonder countdown badge, Repair CD, Sudden Death lockout, fortActionUsedThisTurn
      const baseForts = fortsEngine.forts!;
      const wonderView = {
        ...fortsEngine,
        phase: 'ACTING',
        suddenDeathActive: false,
        isLocalPlayerControllingTurn: () => true,
        getViewerTeamIndex: () => 0,
        getLocalTeamIndex: () => 0,
        getActiveUnit: () => fortsEngine.getActiveUnit(),
        getControlledCritter: () => null,
        forts: {
          ...baseForts,
          repairCooldownByTeam: [2, 0],
          wonderTurnsLeftByTeam: [2, null],
          unlockedTiersByTeam: [['watchtower:1'], []],
        },
      } as unknown as MatchView;
      hud.update(wonderView, 'tabletop', false);

      const wonderBadges = findAll(parent, (el) => el.classList.contains('tp-wonder-badge'));
      expect(wonderBadges[0].style.display).not.toBe('none');
      expect(wonderBadges[0].textContent).toContain('🏛️ 2T');
      expect(wonderBadges[1].style.display).toBe('none');
      expect(repairBtn.disabled).toBe(true);
      expect(repairBtn.textContent).toContain('CD: 2r');
      // Watchtower unlock pill hidden once unlocked
      const wtUnlockPill = watchtowerCard.find((el) => el.classList.contains('fort-card-unlock'));
      expect(wtUnlockPill?.style.display).toBe('none');

      // Sudden Death disables Repair with clear label
      const sdView = {
        ...wonderView,
        suddenDeathActive: true,
        forts: { ...baseForts, repairCooldownByTeam: [0, 0] },
      } as unknown as MatchView;
      hud.update(sdView, 'tabletop', false);
      expect(repairBtn.disabled).toBe(true);
      expect(repairBtn.textContent).toContain('Off in Sudden Death');

      // After fortActionUsedThisTurn, Build button disables, shows "Built ✓", and tray auto-closes
      const spentView = {
        ...wonderView,
        forts: { ...baseForts, fortActionUsedThisTurn: true },
      } as unknown as MatchView;
      hud.update(spentView, 'tabletop', false);
      expect(buildToggle.disabled).toBe(true);
      expect(buildToggle.textContent).toContain('Built ✓');
      expect(hud.isFortBuildTrayOpen()).toBe(false);

      // Mid-Shotgun burst (shot #1 fired, shotgunShotsLeft = 1) disables Build and auto-closes Fort Build Tray
      hud.openFortBuildTray();
      expect(hud.isFortBuildTrayOpen()).toBe(true);
      const shotgunBurstView = {
        ...wonderView,
        selectedWeapon: 'shotgun' as const,
        shotgunShotsLeft: 1,
        forts: { ...baseForts, fortActionUsedThisTurn: false },
      } as unknown as MatchView;
      hud.update(shotgunBurstView, 'tabletop', false);
      expect(buildToggle.disabled).toBe(true);
      expect(hud.isFortBuildTrayOpen()).toBe(false);

      // Online Fog: enemy Keep omitted from snapshot shows 🏰 ? until markKeepDestroyed(1) flips it to 🏰 0
      const redactedOnlineFogView = {
        ...wonderView,
        forts: {
          ...baseForts,
          buildings: baseForts.buildings.filter((b) => b.teamIndex === 0),
        },
      } as unknown as MatchView;
      hud.update(redactedOnlineFogView, 'tabletop', false);
      expect(keepBadges[1].textContent).toBe('🏰 ?');

      hud.markKeepDestroyed(1);
      hud.update(redactedOnlineFogView, 'tabletop', false);
      expect(keepBadges[1].textContent).toBe('🏰 0');
      expect(keepBadges[1].classList.contains('destroyed')).toBe(true);

      // 5. Siege Toasts show and auto-fade after 3s
      hud.showSiegeToast('Axis KEEP DESTROYED!', 'danger');
      const toastEl = parent.find((el) => el.classList.contains('hud-siege-toast'))!;
      expect(toastEl).toBeDefined();
      expect(toastEl.style.display).not.toBe('none');
      expect(toastEl.textContent).toBe('Axis KEEP DESTROYED!');

      vi.advanceTimersByTime(3100);
      expect(toastEl.style.display).toBe('none');

      hud.dispose();
    });

    it('pickFortTarget snaps Build to open connected slots within 6.5v (bridge requires bridgeTargetSlotId) and resolves Upgrade/Repair via padded 3D bounds (+1.5v) before horizontal 6.5v fallback', () => {
      const fortsEngine = new MatchEngine(
        makeTestConfig({
          gameMode: 'forts',
          fortTemplate: 'twin_citadels',
          mapSize: 'medium',
          fogOfWar: false,
        }),
      );
      for (let i = 0; i < 120 && fortsEngine.phase !== 'ACTING'; i++) {
        fortsEngine.step(
          { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
          1 / 60,
        );
      }
      const fortState = fortsEngine.forts!;
      const openHomeSlot = fortState.slots.find(
        (s) => !s.isKeep && s.connectedTeams.includes(0) && s.buildingId === null && !s.bridgeTargetSlotId,
      )!;
      expect(openHomeSlot).toBeDefined();

      // Within 6.5v snaps to slot
      const nearPick = pickFortTarget(
        { x: openHomeSlot.x + 4, y: openHomeSlot.y, z: openHomeSlot.z + 4 }, // ~5.66v <= 6.5v
        { mode: 'build', kind: 'watchtower' },
        fortState,
        0,
      );
      expect(nearPick?.kind).toBe('slot');
      if (nearPick?.kind === 'slot') {
        expect(nearPick.slot.id).toBe(openHomeSlot.id);
        expect(nearPick.bridgeTargetSlot).toBeNull();
      }

      // Far away (> 6.5v from all slots) returns null
      const farPick = pickFortTarget(
        { x: -100, y: 10, z: -100 },
        { mode: 'build', kind: 'watchtower' },
        fortState,
        0,
      );
      expect(farPick).toBeNull();

      // Bridge pick requires bridgeTargetSlotId and returns bridgeTargetSlot
      const rawBridgeSlot = fortState.slots.find(
        (s) => s.ownerTeamIndex === 0 && Boolean(s.bridgeTargetSlotId),
      )!;
      expect(rawBridgeSlot).toBeDefined();
      const connectedBridgeState = {
        ...fortState,
        slots: fortState.slots.map((s) =>
          s.id === rawBridgeSlot.id ? { ...s, connectedTeams: [0] } : s,
        ),
      };
      const nonBridgePick = pickFortTarget(
        { x: openHomeSlot.x, y: openHomeSlot.y, z: openHomeSlot.z },
        { mode: 'build', kind: 'bridge' },
        connectedBridgeState,
        0,
      );
      if (nonBridgePick?.kind === 'slot') {
        expect(nonBridgePick.slot.bridgeTargetSlotId).toBeTruthy();
      }
      const bridgePick = pickFortTarget(
        { x: rawBridgeSlot.x + 1, y: rawBridgeSlot.y, z: rawBridgeSlot.z },
        { mode: 'build', kind: 'bridge' },
        connectedBridgeState,
        0,
      );
      expect(bridgePick?.kind).toBe('slot');
      if (bridgePick?.kind === 'slot') {
        expect(bridgePick.slot.id).toBe(rawBridgeSlot.id);
        expect(bridgePick.bridgeTargetSlot?.id).toBe(rawBridgeSlot.bridgeTargetSlotId);
      }

      // Build a Lv.1 Watchtower so we can test Upgrade & Repair picking
      const built = fortsEngine.fortActionBuild(openHomeSlot.id, 'watchtower');
      expect(built).toBe(true);
      const afterBuildState = fortsEngine.forts!;
      const tower = afterBuildState.buildings.find(
        (b) => b.teamIndex === 0 && b.kind === 'watchtower',
      )!;
      expect(tower).toBeDefined();

      // Upgrade: inside 3D bounds padded by +1.5v
      const boundsPick = pickFortTarget(
        { x: tower.bounds.maxX + 1.2, y: tower.bounds.maxY + 1.2, z: tower.pos.z },
        { mode: 'upgrade' },
        afterBuildState,
        0,
      );
      expect(boundsPick?.kind).toBe('building');
      if (boundsPick?.kind === 'building') {
        expect(boundsPick.building.id).toBe(tower.id);
      }

      // Upgrade: horizontal fallback within 6.5v
      const fallbackPick = pickFortTarget(
        { x: tower.pos.x + 5.5, y: tower.pos.y + 30, z: tower.pos.z },
        { mode: 'upgrade' },
        afterBuildState,
        0,
      );
      expect(fallbackPick?.kind).toBe('building');
      if (fallbackPick?.kind === 'building') {
        expect(fallbackPick.building.id).toBe(tower.id);
      }

      // Repair: full HP building is not eligible; damaged Keep IS eligible
      const fullRepairPick = pickFortTarget(
        { x: tower.pos.x, y: tower.pos.y, z: tower.pos.z },
        { mode: 'repair' },
        afterBuildState,
        0,
      );
      expect(fullRepairPick).toBeNull();

      const ownKeep = afterBuildState.buildings.find((b) => b.teamIndex === 0 && b.kind === 'keep')!;
      const damagedState = {
        ...afterBuildState,
        buildings: afterBuildState.buildings.map((b) =>
          b.id === ownKeep.id ? { ...b, hp: ownKeep.maxHp - 80 } : b,
        ),
      };
      const repairKeepPick = pickFortTarget(
        { x: ownKeep.bounds.maxX + 1.0, y: ownKeep.bounds.minY, z: ownKeep.pos.z },
        { mode: 'repair' },
        damagedState,
        0,
      );
      expect(repairKeepPick?.kind).toBe('building');
      if (repairKeepPick?.kind === 'building') {
        expect(repairKeepPick.building.id).toBe(ownKeep.id);
      }
    });

    it('isFortBuildTargetValid validates intact pads and rejects >6v cratered pads, over-cap builds, Wonder without 2 buildings, and visible enemy unit blockers', () => {
      const fortsEngine = new MatchEngine(
        makeTestConfig({
          gameMode: 'forts',
          fortTemplate: 'twin_citadels',
          mapSize: 'medium',
          fogOfWar: false,
        }),
      );
      for (let i = 0; i < 120 && fortsEngine.phase !== 'ACTING'; i++) {
        fortsEngine.step(
          { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false },
          1 / 60,
        );
      }

      const fortState = fortsEngine.forts!;
      const openSlot = fortState.slots.find(
        (s) => !s.isKeep && s.connectedTeams.includes(0) && s.buildingId === null && !s.bridgeTargetSlotId,
      )!;
      expect(openSlot).toBeDefined();

      // 1. Valid open connected slot
      expect(isFortBuildTargetValid(fortsEngine, openSlot, 'watchtower', 0)).toBe(true);

      // 2. Wonder rejected without >= 2 connected buildings
      expect(isFortBuildTargetValid(fortsEngine, openSlot, 'wonder', 0)).toBe(false);

      // 3. Over building cap (5/5) rejected
      const ownKeep = fortState.buildings.find((b) => b.teamIndex === 0 && b.kind === 'keep')!;
      const cappedBuildings = Array.from({ length: 5 }, (_, idx) => ({
        ...ownKeep,
        id: `fake_wt_${idx}`,
        slotId: `fake_slot_${idx}`,
        kind: 'watchtower' as const,
        alive: true,
        isolated: false,
      }));
      const cappedView = {
        ...fortsEngine,
        getViewerTeamIndex: () => 0,
        forts: {
          ...fortState,
          buildings: [...fortState.buildings, ...cappedBuildings],
        },
      } as unknown as MatchView;
      expect(isFortBuildTargetValid(cappedView, openSlot, 'watchtower', 0)).toBe(false);

      // 4. Visible alive enemy unit standing inside prospective footprint rejected
      const enemyUnit = fortsEngine.units.find((u) => u.alive && u.teamIndex === 1)!;
      const origEnemyPos = { ...enemyUnit.pos };
      enemyUnit.pos = { x: openSlot.x, y: openSlot.y + 1, z: openSlot.z };
      expect(isFortBuildTargetValid(fortsEngine, openSlot, 'watchtower', 0)).toBe(false);
      enemyUnit.pos = origEnemyPos;
      expect(isFortBuildTargetValid(fortsEngine, openSlot, 'watchtower', 0)).toBe(true);

      // 5. >6v crater carved beneath pad rejected
      const cx = Math.floor(openSlot.x);
      const cz = Math.floor(openSlot.z);
      const baseY = Math.floor(openSlot.y);
      for (let y = Math.max(1, baseY - 8); y <= baseY; y++) {
        fortsEngine.grid.set(cx, y, cz, 0);
      }
      expect(isFortBuildTargetValid(fortsEngine, openSlot, 'watchtower', 0)).toBe(false);
    });
  });

});

describe('Land textures in Custom Match', () => {
  const originalDocument = (globalThis as { document?: unknown }).document;
  beforeEach(() => {
    (globalThis as { document?: unknown }).document = createFakeDocument();
  });
  afterEach(() => {
    (globalThis as { document?: unknown }).document = originalDocument;
  });

  const tile = (v: number): Uint8Array => new Uint8Array(TILE_BYTES).fill(v);
  function open(start: SavedLandPack = { name: '', pack: {} }, saves = true) {
    let current = start;
    const landTextures: LandTexturesDeps = {
      get: () => current,
      set: vi.fn((next: SavedLandPack) => {
        current = next;
        return saves;
      }),
      readPack: vi.fn(async () => ({ [VoxelMaterial.DIRT]: tile(1), [GRASS_SIDE_TILE]: tile(2), [GRASS_OVERLAY_TILE]: tile(3) })),
      readPicture: vi.fn(async () => tile(4)),
    };
    const parent = new FakeElement('div');
    new SetupOverlay(parent as unknown as HTMLElement, { onPreviewChange: vi.fn(), onStartMatch: vi.fn(), storage: null, landTextures });
    const root = parent.find((el) => el.className === 'land-textures')!;
    const button = (label: string) => root.find((el) => el.tagName === 'BUTTON' && (el.textContent === label || el.getAttribute('aria-label') === label))!;
    const pick = async (opener: string, name: string): Promise<void> => {
      const input = root.findAll((el) => el.type === 'file')[opener === 'Import pack…' ? 0 : 1];
      input.click = () => {
        input.files = [{ name } as never];
        input.dispatch('change');
      };
      button(opener).click();
      await new Promise((r) => setTimeout(r, 0));
    };
    const status = () => root.find((el) => el.getAttribute('role') === 'status')!.textContent;
    return { landTextures, root, button, pick, status, current: () => current };
  }

  it('is left out where nobody passes it', () => {
    const parent = new FakeElement('div');
    new SetupOverlay(parent as unknown as HTMLElement, { onPreviewChange: vi.fn(), onStartMatch: vi.fn(), storage: null });
    expect(parent.find((el) => el.className === 'land-textures')).toBeUndefined();
  });

  it('shows one tile per block type, imports a pack and resets it', async () => {
    const ui = open();
    expect(ui.root.findAll((el) => el.tagName === 'CANVAS')).toHaveLength(TILE_COUNT);
    expect(ui.button('Reset').disabled).toBe(true);
    await ui.pick('Import pack…', 'Faithful 32x.zip');
    expect(ui.current().name).toBe('Faithful 32x');
    expect(Object.keys(ui.current().pack)).toHaveLength(3);
    expect(ui.status()).toContain('Faithful 32x');
    ui.button('Reset').click();
    expect(ui.current()).toEqual({ name: '', pack: {} });
    expect(ui.button('Reset').disabled).toBe(true);
  });

  it('changes a single block, and a picture for the grass side drops the pack overlay', async () => {
    const ui = open({ name: 'Faithful', pack: { [VoxelMaterial.DIRT]: tile(1), [GRASS_OVERLAY_TILE]: tile(3) } });
    await ui.pick('Rock: choose a picture', 'me.jpg');
    expect(ui.current().pack[VoxelMaterial.ROCK]).toEqual(tile(4));
    expect(ui.current().pack[VoxelMaterial.DIRT]).toEqual(tile(1));
    expect(ui.current().pack[GRASS_OVERLAY_TILE]).toEqual(tile(3));
    await ui.pick('Grass side: choose a picture', 'me.jpg');
    expect(ui.current().pack[GRASS_SIDE_TILE]).toEqual(tile(4));
    expect(ui.current().pack[GRASS_OVERLAY_TILE]).toBeUndefined();
  });

  it('says what went wrong and keeps the old textures', async () => {
    const ui = open({ name: 'Faithful', pack: { [VoxelMaterial.DIRT]: tile(1) } });
    vi.mocked(ui.landTextures.readPack).mockRejectedValueOnce(new Error("That isn't a .zip file."));
    await ui.pick('Import pack…', 'notes.txt');
    expect(ui.status()).toBe("That isn't a .zip file.");
    expect(ui.landTextures.set).not.toHaveBeenCalled();
    expect(ui.button('Import pack…').disabled).toBe(false);
  });

  it('warns when the browser has no room to remember them', async () => {
    const ui = open(undefined, false);
    await ui.pick('Import pack…', 'big.zip');
    expect(ui.status()).toContain('until you close the game');
    ui.button('Reset').click();
    expect(ui.status()).not.toContain('until you close the game');
  });
});
