import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { TEAM_COLORS, type MatchConfig, type MatchView, type UnitState } from '../../src/sim/game/Types';
import { QUICK_BAR_WEAPONS, WEAPON_ORDER } from '../../src/sim/game/Weapons';
import { EndOverlay } from '../../src/ui/EndOverlay';
import { MatchHud } from '../../src/ui/MatchHud';
import { SetupOverlay } from '../../src/ui/SetupOverlay';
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
      });

      const volcanicBtn = parent.find((el) => el.dataset.biome === 'volcanic')!;
      volcanicBtn.click();
      expect(onPreviewChange).toHaveBeenCalledTimes(3);
      expect(onPreviewChange).toHaveBeenLastCalledWith({
        seed: 'clay-123',
        preset: 'fjord_strait',
        biome: 'volcanic',
        mapSize: 'medium',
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
        expect(id).toBeUndefined();
        expect(team.graveStyle).toBe('headstone');
        expect(team.media).toEqual({});
        expect(parent.find((el) => el.textContent === 'Saved ✓')).toBeDefined();
        lab(parent, 'Save team')[0].click();
        await flush();
        expect((teamLibrary.save.mock.calls as unknown[][])[1][1]).toBe('team_new');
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
        parent.find((el) => el.textContent === '\u270E Names')!.click();
        const inputs = () => byLabel(parent, 'Name for ball ');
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
        parent.find((el) => el.textContent === '\u270E Names')!.click();
        const inputs = () => byLabel(parent, 'Name for ball ');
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
        parent.find((el) => el.textContent === '\u270E Names')!.click();
        const ballInput = parent.find(
          (el) => (el.attributes['aria-label'] ?? '').startsWith('Name for ball '),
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

      hud.show();
      hud.update(engine, 'tabletop', false);

      const initialButtons = parent.findAll((el) => el.tagName === 'BUTTON');
      // 8 quick-bar slots + 26 arsenal drawer items + Arsenal toggle + [?] + Cam + FPS + Skip + Mute + Menu
      expect(initialButtons.length).toBe(QUICK_BAR_WEAPONS.length + WEAPON_ORDER.length + 7);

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

  it('MatchHud renders 8 quick-bar slots, toggles the full-roster Arsenal drawer, and displays FPS Sniper range', () => {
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
    expect(quickSlots).toHaveLength(8);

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
    expect(promptEl.textContent).toContain('TUNNELING');

    // Homing, Napalm Strike & Teleport contextual prompts
    engine.activeTool = null;
    engine.selectWeapon('homing');
    hud.update(engine, 'tabletop', false, false, null);
    expect(promptEl.textContent).toContain('HOMING MISSILE');
    expect(promptEl.textContent).toContain('unlocked');
    engine.setHomingTarget({ x: 30, y: 12, z: 30 });
    hud.update(engine, 'tabletop', false, false, null);
    expect(promptEl.textContent).toContain('LOCKED');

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

  it('MatchHud displays Carrier Falcon placement prompt and live Ram / Winged Hussar critter control banners', () => {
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
      'CARRIER FALCON · Left-click target to lock (unlocked) · [F] launch',
    );
    expect(fpsBtn.disabled).toBe(false);

    expect(falconEngine.setHomingTarget({ x: 32, y: 14, z: 32 })).toBe(true);
    hud.update(falconEngine, 'tabletop', false, false, null);
    expect(promptEl.style.display).toBe('block');
    expect(promptEl.textContent).toBe('CARRIER FALCON · Target locked · Press [F] to launch');

    // 2. Woolly Ram live critter control banner
    const ramEngine = makeActingEngine('hud-ram');
    ramEngine.selectWeapon('ram');
    ramEngine.step(
      { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: true },
      1 / 60,
    );
    expect(ramEngine.activeTool?.kind).toBe('critter_control');
    expect(ramEngine.getControlledCritter()?.kind).toBe('ram');
    hud.update(ramEngine, 'tabletop', false, false, null);
    expect(promptEl.style.display).toBe('block');
    expect(promptEl.textContent).toBe('WOOLLY RAM · [F] Detonate');
    expect(fpsBtn.disabled).toBe(true);

    // 3. Winged Hussar ground -> flying live critter control banners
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
    expect(promptEl.style.display).toBe('block');
    expect(promptEl.textContent).toBe('WINGED HUSSAR · [F] Unfold Wings');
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
    expect(promptEl.style.display).toBe('block');
    expect(promptEl.textContent).toBe('WINGED HUSSAR · [WASD/Arrows] Steer · [F] Detonate');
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
      'STEEL BRIDGE · Click to place · [R] rotate · [G] shape (Flat Bridge)',
    );
    expect(fpsBtn.disabled).toBe(true);

    hud.update(engine, 'tabletop', false, false, null, 'ramp');
    expect(promptEl.textContent).toBe(
      'STEEL BRIDGE · Click to place · [R] rotate · [G] shape (30° Ramp)',
    );
    expect(fpsBtn.disabled).toBe(true);

    hud.update(engine, 'tabletop', false, false, null, 'wall');
    expect(promptEl.textContent).toBe(
      'STEEL BRIDGE · Click to place · [R] rotate · [G] shape (Blast Wall)',
    );
    expect(fpsBtn.disabled).toBe(true);

    // Glide Chute armed banner
    engine.selectWeapon('parachute');
    engine.parachuteArmed = true;
    hud.update(engine, 'tabletop', false, false, null);
    expect(promptEl.style.display).toBe('block');
    expect(promptEl.textContent).toBe('GLIDE CHUTE ARMED · Step/jump off a ledge to glide!');
    expect(fpsBtn.disabled).toBe(false);

    // Glide Chute active banner
    engine.activeTool = { kind: 'parachute' };
    hud.update(engine, 'tabletop', false, false, null);
    expect(promptEl.style.display).toBe('block');
    expect(promptEl.textContent).toBe('GLIDE CHUTE · [WASD] steer · [X] detach');

    hud.dispose();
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
    expect(onEditMap).toHaveBeenCalledTimes(2);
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
      get shotgunShotsLeft() {
        return engine.shotgunShotsLeft;
      },
      get activeTool() {
        return engine.activeTool;
      },
      get jetpackUsedThisTurn() {
        return engine.jetpackUsedThisTurn;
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
      ['obelisk', 'MARBLE OBELISK · Click to drop'],
      ['orbital_laser', 'ORBITAL LASER · Click to lock target'],
      ['bomb_500kg', '500KG BOMB · Click to call in strike'],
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

});
