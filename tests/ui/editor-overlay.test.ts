import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { READY_MADE } from '../../src/sim/editor/ReadyMadeObjects';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { EDITOR_TOOL_KEYS, editorControlsHelp, editorToolHelp } from '../../src/ui/editorKeys';
import { EditorOverlay, type EditorOverlayCallbacks } from '../../src/ui/EditorOverlay';

// Minimal FakeElement harness matching tests/ui/ui-overlays.test.ts
class FakeClassList {
  private readonly s = new Set<string>();
  constructor(private readonly sync: (v: string) => void) {}
  setFromString(v: string) { this.s.clear(); for (const p of v.split(/\s+/)) if (p) this.s.add(p); }
  add(...t: string[]) { for (const x of t) if (x) this.s.add(x); this.sync([...this.s].join(' ')); }
  remove(...t: string[]) { for (const x of t) this.s.delete(x); this.sync([...this.s].join(' ')); }
  toggle(t: string, f?: boolean) { const on = f ?? !this.s.has(t); on ? this.s.add(t) : this.s.delete(t); this.sync([...this.s].join(' ')); return on; }
  contains(t: string) { return this.s.has(t); }
}

class FakeEl {
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  readonly classList: FakeClassList;
  private _cls = '';
  private _text = '';
  type = '';
  value = '';
  checked = false;
  disabled = false;
  title = '';
  placeholder = '';
  min = '';
  max = '';
  step = '';
  maxLength = 0;
  accept = '';
  files: Array<{ text: () => Promise<string> }> | null = null;
  blurCount = 0;
  clickCount = 0;
  private readonly listeners = new Map<string, Array<(e: unknown) => void>>();
  constructor(readonly tagName: string) { this.classList = new FakeClassList((v) => { this._cls = v; }); }
  get className() { return this._cls; }
  set className(v: string) { this._cls = v; this.classList.setFromString(v); }
  get textContent() { return this.children.length === 0 ? this._text : this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v: string) { this._text = v; this.children = []; }
  get innerHTML() { return this.textContent; }
  set innerHTML(v: string) { if (v === '') { this.children = []; this._text = ''; } }
  appendChild(c: FakeEl) { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c: FakeEl) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; }
  setAttribute(k: string, v: string) { this.attributes[k] = v; }
  getAttribute(k: string) { return this.attributes[k] ?? null; }
  addEventListener(t: string, fn: (e: unknown) => void) { const l = this.listeners.get(t) ?? []; l.push(fn); this.listeners.set(t, l); }
  dispatch(t: string) { for (const fn of this.listeners.get(t) ?? []) fn({ currentTarget: this, target: this }); }
  click() {
    this.clickCount++;
    if (!this.disabled) this.dispatch('click');
  }
  blur() { this.blurCount++; }
}

function findAll(root: FakeEl, pred: (e: FakeEl) => boolean): FakeEl[] {
  const out: FakeEl[] = [];
  const walk = (n: FakeEl) => { if (pred(n)) out.push(n); for (const c of n.children) walk(c); };
  walk(root);
  return out;
}

function makeCallbacks(overrides: Partial<EditorOverlayCallbacks> = {}): EditorOverlayCallbacks {
  return {
    onNameChange: vi.fn(),
    onSelectTool: vi.fn(),
    onSelectShape: vi.fn(),
    onRadiusChange: vi.fn(),
    onBoxHeightChange: vi.fn(),
    onBoxHollowChange: vi.fn(),
    onSelectMaterial: vi.fn(),
    onToggleAutoGrass: vi.fn(),
    onToggleTunnelMode: vi.fn(),
    onSelectSpawnTeam: vi.fn(),
    onToggleXray: vi.fn(),
    onToggleCentreLine: vi.fn(),
    onSquareUp: vi.fn(),
    onSelectMapSize: vi.fn(),
    onSelectBiome: vi.fn(),
    onWaterPreview: vi.fn(),
    onWaterCommit: vi.fn(),
    onApplyTemplate: vi.fn(),
    onRoll: vi.fn(),
    onSelectView: vi.fn(),
    onRollStrip: vi.fn(),
    onRemoveSpawn: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onSave: vi.fn(),
    onExport: vi.fn(),
    onImportFile: vi.fn(),
    onPlayMap: vi.fn(),
    onBackToSetup: vi.fn(),
    ...overrides,
  };
}

describe('EditorOverlay two-zone UI & debounced water slider', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { createElement: (tag: string) => new FakeEl(tag.toUpperCase()) });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows Height and Hollow for the Box tool in place of Shape and Size', () => {
    const root = new FakeEl('DIV');
    const cbs = makeCallbacks();
    const overlay = new EditorOverlay(root as unknown as HTMLElement, cbs);
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    overlay.show();

    const find = (cls: string) => findAll(root, (e) => e.className.includes(cls))[0];
    const boxBtn = findAll(root, (e) => e.dataset.editorTool === 'box')[0];
    boxBtn.click();
    expect(cbs.onSelectTool).toHaveBeenCalledWith('box');

    session.tool = 'box';
    session.boxHeight = 12;
    session.boxHollow = true;
    overlay.sync(session, false, null);
    const group = find('editor-box-group');
    const height = find('editor-box-height-slider');
    const hollow = find('editor-box-hollow-btn');
    const shapeGroup = find('editor-shape-group');
    const sizeGroup = find('editor-size-group');
    expect([group.style.display, shapeGroup.style.display, sizeGroup.style.display]).toEqual(['flex', 'none', 'none']);
    expect([height.min, height.max, height.value]).toEqual(['1', '40', '12']);
    expect(hollow.textContent).toBe('Hollow: ON');

    height.value = '20';
    height.dispatch('input');
    expect(cbs.onBoxHeightChange).toHaveBeenCalledWith(20);
    hollow.click();
    expect(cbs.onBoxHollowChange).toHaveBeenCalledWith(false);

    session.tool = 'add';
    overlay.sync(session, false, null);
    expect([group.style.display, shapeGroup.style.display, sizeGroup.style.display]).toEqual(['none', 'flex', 'flex']);
    overlay.dispose();
  });

  it('offers 3D / Side View, and on a side view map strip styles in place of the 3D-only controls', () => {
    const root = new FakeEl('DIV');
    const onSelectView = vi.fn();
    const onRollStrip = vi.fn();
    const onRoll = vi.fn();
    const overlay = new EditorOverlay(root as unknown as HTMLElement, makeCallbacks({ onSelectView, onRollStrip, onRoll }));
    overlay.show();
    const all = (pred: (e: FakeEl) => boolean) => findAll(root, pred);
    const one = (cls: string) => all((e) => e.className.split(' ').includes(cls))[0];
    const view = (id: string) => all((e) => e.dataset.editorView === id)[0];
    const shown = (e: FakeEl) => e.style.display !== 'none';
    const tool = (id: string) => all((e) => e.dataset.editorTool === id)[0];

    const threeD = new EditorSession({ mapSize: 'small', biome: 'temperate' });
    overlay.sync(threeD, false, null);
    expect(view('3d').classList.contains('active')).toBe(true);
    expect(shown(one('editor-strip-styles'))).toBe(false);
    view('side').click();
    expect(onSelectView).toHaveBeenCalledWith('side');

    const side = new EditorSession({ mapSize: 'small', biome: 'temperate', view: 'side' });
    side.tool = 'box';
    overlay.sync(side, false, null);
    expect(view('side').classList.contains('active')).toBe(true);
    for (const id of ['tunnel', 'fort_keep', 'fort_slot', 'fort_bridge']) expect([id, shown(tool(id))]).toEqual([id, false]);
    for (const cls of ['editor-fort-starter', 'editor-playtest-forts-btn', 'editor-fly-btn', 'editor-xray-section', 'editor-box-height'])
      expect([cls, shown(one(cls))]).toEqual([cls, false]);
    expect([shown(one('editor-box-hollow-btn')), shown(one('editor-strip-styles'))]).toEqual([true, true]);
    expect(all((e) => e.dataset.editorMapSize === 'small')[0].title).toBe('Small (192)');

    expect(all((e) => e.dataset.editorStripStyle === 'lagoon')).toEqual([]); // no room for its sea on an editor map
    all((e) => e.dataset.editorStripStyle === 'cavern')[0].click();
    one('editor-roll-btn').click();
    expect(onRollStrip).toHaveBeenLastCalledWith('cavern');
    one('editor-surprise-btn').click();
    expect(onRollStrip).toHaveBeenLastCalledWith('random');
    expect(onRoll).not.toHaveBeenCalled();

    overlay.sync(threeD, false, null);
    expect([shown(tool('tunnel')), shown(one('editor-fort-starter')), shown(one('editor-box-height'))]).toEqual([true, true, true]);
    overlay.dispose();
  });

  it('renders 7 tools, blurs buttons on click, and commits water level only on change', () => {
    const root = new FakeEl('DIV');
    const onSelectTool = vi.fn();
    const onWaterPreview = vi.fn();
    const onWaterCommit = vi.fn();
    const onPlayMap = vi.fn();

    const overlay = new EditorOverlay(
      root as unknown as HTMLElement,
      makeCallbacks({
        onSelectTool,
        onWaterPreview,
        onWaterCommit,
        onPlayMap,
      }),
    );

    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    overlay.show();
    overlay.sync(session, false, { x: 64, y: 12, z: 64 });

    const toolBtns = findAll(root, (e) => Boolean(e.dataset.editorTool));
    expect(toolBtns).toHaveLength(13);
    toolBtns[2].click(); // tunnel
    expect(onSelectTool).toHaveBeenCalledWith('tunnel');
    expect(toolBtns[2].blurCount).toBeGreaterThan(0);

    const waterSlider = findAll(root, (e) => e.className.includes('editor-water-slider'))[0];
    waterSlider.value = '10.5';
    waterSlider.dispatch('input');
    expect(onWaterPreview).toHaveBeenCalledWith(10.5);
    expect(onWaterCommit).not.toHaveBeenCalled();
    waterSlider.dispatch('change');
    expect(onWaterCommit).toHaveBeenCalledWith(6.0, 10.5);
    expect(waterSlider.blurCount).toBeGreaterThan(0);

    const playBtn = findAll(root, (e) => e.className.includes('editor-play-btn'))[0];
    playBtn.click();
    expect(onPlayMap).toHaveBeenCalledTimes(1);
    expect(playBtn.blurCount).toBeGreaterThan(0);
    overlay.dispose();
  });

  it('wires shapes, radius, materials, contextual toggles, right panel, spawns, topbar actions, and blurs every button', async () => {
    vi.useFakeTimers();
    const root = new FakeEl('DIV');
    const cbs = makeCallbacks();
    const overlay = new EditorOverlay(root as unknown as HTMLElement, cbs);
    overlay.setTeamSizes([2, 2]);
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat', name: 'Fort Clay' });

    expect(overlay.isOpen()).toBe(false);
    overlay.show();
    expect(overlay.isOpen()).toBe(true);

    // Add a valid spawn pin & push a water history step so undo count > 0
    const surfY = session.grid.getSurfaceY(64, 64);
    session.placeOrToggleSpawn({ x: 64.5, y: surfY + 1, z: 64.5 }, { x: 0, y: 1, z: 0 });
    session.commitWaterLevel(6.0, 7.0);
    session.undo(); // Now both undoCount and redoCount >= 1

    overlay.sync(session, true, { x: 32.4, y: 11.8, z: 48.1 });

    // Top bar: map name input & undo/redo counts
    const nameInput = findAll(root, (e) => e.className.includes('editor-name-input'))[0];
    expect(nameInput.value).toBe('Fort Clay');
    nameInput.value = 'New Clay Fort';
    nameInput.dispatch('input');
    expect(cbs.onNameChange).toHaveBeenCalledWith('New Clay Fort');

    const undoBtn = findAll(root, (e) => e.className.includes('editor-undo-btn'))[0];
    const redoBtn = findAll(root, (e) => e.className.includes('editor-redo-btn'))[0];
    expect(undoBtn.disabled).toBe(false);
    expect(redoBtn.disabled).toBe(false);
    expect(undoBtn.textContent).toContain('(1)');
    expect(redoBtn.textContent).toContain('(1)');

    // Shapes (3), Materials (6), Map Sizes (3), Biomes (4), Templates (3)
    const shapeBtns = findAll(root, (e) => Boolean(e.dataset.brushShape));
    expect(shapeBtns).toHaveLength(3);
    shapeBtns[1].click();
    expect(cbs.onSelectShape).toHaveBeenCalledWith('cube');

    const matBtns = findAll(root, (e) => Boolean(e.dataset.material));
    expect(matBtns).toHaveLength(13);
    matBtns[2].click(); // ROCK
    expect(cbs.onSelectMaterial).toHaveBeenCalledWith(VoxelMaterial.ROCK);

    const radiusSlider = findAll(root, (e) => e.className.includes('editor-radius-slider'))[0];
    // Size is blocks across (radius * 2): 1..20, default radius 3 = 6 blocks
    expect([radiusSlider.min, radiusSlider.max, radiusSlider.value]).toEqual(['1', '20', '6']);
    const readout = findAll(root, (e) => e.className === 'editor-slider-value')[0];
    expect(readout.textContent).toBe('6 blocks');
    radiusSlider.value = '8';
    radiusSlider.dispatch('input');
    expect(cbs.onRadiusChange).toHaveBeenCalledWith(4);
    expect(readout.textContent).toBe('8 blocks');
    session.radius = 0.5;
    overlay.sync(session, true, { x: 32.4, y: 11.8, z: 48.1 });
    expect(radiusSlider.value).toBe('1');
    expect(readout.textContent).toBe('1 block');
    radiusSlider.dispatch('change');
    expect(radiusSlider.blurCount).toBeGreaterThan(0);

    // Contextual toggles
    const autoGrassBtn = findAll(root, (e) => e.className.includes('editor-autograss-btn'))[0];
    autoGrassBtn.click();
    expect(cbs.onToggleAutoGrass).toHaveBeenCalledWith(false);

    const freeTunnelBtn = findAll(root, (e) => e.dataset.tunnelMode === 'free')[0];
    freeTunnelBtn.click();
    expect(cbs.onToggleTunnelMode).toHaveBeenCalledWith('free');

    const spawnTeamBtn = findAll(root, (e) => e.dataset.spawnTeam === '1')[0];
    spawnTeamBtn.click();
    expect(cbs.onSelectSpawnTeam).toHaveBeenCalledWith(1);

    const xrayBtn = findAll(root, (e) => e.className.includes('editor-xray-btn'))[0];
    expect(xrayBtn.classList.contains('active')).toBe(true);
    xrayBtn.click();
    expect(cbs.onToggleXray).toHaveBeenCalledTimes(1);

    findAll(root, (e) => e.className.includes('editor-centre-line-btn'))[0].click();
    expect(cbs.onToggleCentreLine).toHaveBeenCalledTimes(1);
    findAll(root, (e) => e.className.includes('editor-square-up-btn'))[0].click();
    expect(cbs.onSquareUp).toHaveBeenCalledTimes(1);

    // Collapsible right panel toggle
    const rightPanel = findAll(root, (e) => e.className.includes('editor-right-panel'))[0];
    const toggleBtn = findAll(root, (e) => e.className.includes('editor-panel-toggle'))[0];
    toggleBtn.click();
    expect(rightPanel.classList.contains('collapsed')).toBe(true);
    toggleBtn.click();
    expect(rightPanel.classList.contains('collapsed')).toBe(false);

    // Map size, biome, templates
    const largeBtn = findAll(root, (e) => e.dataset.editorMapSize === 'large')[0];
    largeBtn.click();
    expect(cbs.onSelectMapSize).toHaveBeenCalledWith('large');

    const volcanicBtn = findAll(root, (e) => e.dataset.editorBiome === 'volcanic')[0];
    volcanicBtn.click();
    expect(cbs.onSelectBiome).toHaveBeenCalledWith('volcanic');

    const oceanBtn = findAll(root, (e) => e.dataset.editorTemplate === 'ocean')[0];
    oceanBtn.click();
    expect(cbs.onApplyTemplate).toHaveBeenCalledWith('ocean');

    // Spawn pin removal
    const removeSpawnBtn = findAll(root, (e) => Boolean(e.dataset.removeSpawn))[0];
    expect(removeSpawnBtn).toBeDefined();
    removeSpawnBtn.click();
    expect(cbs.onRemoveSpawn).toHaveBeenCalledWith(session.spawns[0].id);

    // Import file input
    const fileInput = findAll(root, (e) => e.tagName === 'INPUT' && e.type === 'file')[0];
    fileInput.files = [{ text: async () => '{"version":1}' }];
    fileInput.dispatch('change');
    await Promise.resolve();
    expect(cbs.onImportFile).toHaveBeenCalledWith('{"version":1}');

    // Status bar & toast
    const statusBar = findAll(root, (e) => e.className.includes('editor-status-bar'))[0];
    expect(statusBar.textContent).toContain('32');
    expect(statusBar.textContent).toContain('1/4 balls have a pin');
    const missing = findAll(root, (e) => e.className.includes('editor-spawn-missing')).map((e) => e.textContent);
    expect(missing).toHaveLength(2);
    expect(missing.join()).toMatch(/T1: \d balls? ha(s|ve) no pin/);
    overlay.showToast('Map saved!', false);
    const toast = findAll(root, (e) => e.className.includes('editor-toast'))[0];
    expect(toast.textContent).toBe('Map saved!');
    expect(toast.classList.contains('error')).toBe(false);
    overlay.showToast('Storage full', true);
    expect(toast.classList.contains('error')).toBe(true);
    vi.advanceTimersByTime(4000);
    expect(toast.style.display).toBe('none');

    // Every single button in EditorOverlay must call blur() on click
    const allButtons = findAll(root, (e) => e.tagName === 'BUTTON');
    expect(allButtons.length).toBeGreaterThanOrEqual(25);
    for (const btn of allButtons) {
      btn.disabled = false;
      const beforeBlur = btn.blurCount;
      btn.click();
      expect(btn.blurCount).toBe(beforeBlur + 1);
    }

    overlay.hide();
    expect(overlay.isOpen()).toBe(false);
    overlay.dispose();
  });

  it('says on each block button how it stands up to explosions, and that sand falls', () => {
    const root = new FakeEl('DIV');
    new EditorOverlay(root as unknown as HTMLElement, makeCallbacks()).show();
    const tip = (id: VoxelMaterial) => findAll(root, (e) => e.className.includes('material-swatch') && e.dataset.material === String(id))[0].title;
    expect(tip(VoxelMaterial.GLASS)).toBe('Glass: very weak against explosions');
    expect(tip(VoxelMaterial.SAND)).toBe('Sand: weak against explosions. Falls and slides when the blocks beside or under it are blown away');
    expect(tip(VoxelMaterial.SNOW)).toBe('Snow: weak against explosions');
    expect(tip(VoxelMaterial.WOOD)).toBe('Wood: average against explosions');
    expect(tip(VoxelMaterial.BRICK)).toBe('Brick: tough against explosions');
    expect(tip(VoxelMaterial.CONCRETE)).toBe('Concrete: very tough against explosions');
    expect(tip(VoxelMaterial.STEEL)).toBe('Steel: the toughest against explosions');
  });

  it('toggles Creative Fly button, shows crosshair when pointer-locked, and renders the Material Hotbar + 1x1 readout', () => {
    const root = new FakeEl('DIV');
    const onToggleCreativeFly = vi.fn();
    const onSelectMaterial = vi.fn();
    const overlay = new EditorOverlay(root as unknown as HTMLElement, {
      ...makeCallbacks(),
      onToggleCreativeFly,
      onSelectMaterial,
    });
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    session.radius = 0;

    overlay.show();
    overlay.sync(session, false, { x: 64, y: 14, z: 64 }, false, false, false);

    const flyBtn = findAll(root, (e) => e.className.includes('editor-fly-btn'))[0];
    const crosshair = findAll(root, (e) => e.className === 'editor-crosshair')[0];
    const flyPrompt = findAll(root, (e) => e.className.includes('editor-fly-prompt'))[0];
    const hotbar = findAll(root, (e) => e.className === 'editor-hotbar')[0];

    expect(crosshair.style.display).toBe('none');
    expect(flyPrompt.style.display).toBe('none');
    expect(hotbar.style.display).toBe('none');

    flyBtn.click();
    expect(onToggleCreativeFly).toHaveBeenCalledTimes(1);
    expect(flyBtn.blurCount).toBeGreaterThan(0);

    // Sync in Creative Fly (unlocked) -> prompt & hotbar visible, crosshair hidden
    overlay.sync(session, false, { x: 64, y: 14, z: 64 }, true, false, false);
    expect(flyBtn.classList.contains('active')).toBe(true);
    expect(flyPrompt.style.display).toBe('block');
    expect(crosshair.style.display).toBe('none');
    expect(hotbar.style.display).toBe('flex');

    // Sync in Creative Fly (pointer-locked + fast fly) -> crosshair visible, prompt hidden
    overlay.sync(session, false, { x: 64, y: 14, z: 64 }, true, true, true);
    expect(crosshair.style.display).toBe('block');
    expect(flyPrompt.style.display).toBe('none');
    expect(hotbar.textContent).toContain('1 block');
    expect(hotbar.textContent).toContain('2.2×');

    const hotbarSlots = findAll(root, (e) => Boolean(e.dataset.hotbarMaterial));
    expect(hotbarSlots).toHaveLength(13);
    hotbarSlots[4].click(); // SNOW
    expect(onSelectMaterial).toHaveBeenCalledWith(VoxelMaterial.SNOW);
    expect(hotbarSlots[4].blurCount).toBeGreaterThan(0);
    for (const slot of hotbarSlots) {
      expect(slot.children.some((c) => c.className === 'editor-hotbar-key')).toBe(false);
    }
    expect(hotbarSlots[0].title).toBe('Grass (Q / E)');

    const list = findAll(root, (e) => e.className.includes('editor-controls-list'))[0];
    const rows = () => list.children.flatMap((c, i) => (i % 2 ? [] : [`${c.textContent}: ${list.children[i + 1].textContent}`])).join(' · ');
    const expected = (carrying = false, fly = false) =>
      `${editorToolHelp(session.tool, fly, false, carrying)} · ${editorControlsHelp(fly)}`;
    expect(rows()).toBe(expected(false, true));
    overlay.sync(session, false, null, false);
    expect(rows()).toBe(expected());
    session.tool = 'box';
    overlay.sync(session, false, null, false);
    expect(rows()).toBe(expected());
    session.tool = 'move';
    overlay.sync(session, false, null, false);
    expect(rows()).toBe(expected());
    // The drag starts level with the ground, so the ground is all it would need to catch: start a block lower
    session.startBox({ point: { x: 64.5, y: 8, z: 64.5 }, normal: { x: 0, y: 1, z: 0 } });
    expect(session.finishCapture()?.ok).toBe(true);
    overlay.sync(session, false, null, false);
    expect(rows()).toBe(expected(true));

    overlay.dispose();
  });

  it('names keys only in the Controls list, which stays shut until asked for', () => {
    const root = new FakeEl('DIV');
    const overlay = new EditorOverlay(root as unknown as HTMLElement, makeCallbacks());
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    overlay.show();
    const list = findAll(root, (e) => e.className.includes('editor-controls-list'))[0];
    const toggle = findAll(root, (e) => e.className.includes('editor-controls-toggle'))[0];
    for (const fly of [false, true]) {
      for (const tool of EDITOR_TOOL_KEYS) {
        session.tool = tool;
        overlay.sync(session, false, null, fly);
        const named = findAll(root, (e) => e.children.length === 0 && (e.tagName === 'KBD' || /\[[^\]]+\]/.test(e.textContent)));
        expect(named.filter((e) => !list.children.includes(e)).map((e) => e.textContent)).toEqual([]);
      }
    }
    const before = [...list.children];
    overlay.sync(session, false, null, true);
    expect(list.children.every((c, k) => c === before[k])).toBe(true); // nothing changed: left alone
    expect(list.style.display).toBe('none');
    toggle.click();
    expect(list.style.display).toBe('grid');
    toggle.click();
    expect(list.style.display).toBe('none');
    overlay.dispose();
  });

  it('shows the out-of-reach hint only when locked in fly and out of reach', () => {
    const root = new FakeEl('DIV');
    const overlay = new EditorOverlay(root as unknown as HTMLElement, makeCallbacks());
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    overlay.show();
    const hint = () => findAll(root, (e) => e.className.includes('editor-reach-hint'))[0];
    overlay.sync(session, false, null, true, true, false, true);
    expect(hint().style.display).toBe('block');
    expect(hint().textContent).toBe('Out of reach — fly closer');
    overlay.sync(session, false, null, true, true, false, false);
    expect(hint().style.display).toBe('none');
    overlay.sync(session, false, null, true, false, false, true);
    expect(hint().style.display).toBe('none');
    overlay.dispose();
  });

  it('askChoice renders one button per choice and reports the click', () => {
    const root = new FakeEl('DIV');
    const overlay = new EditorOverlay(root as unknown as HTMLElement, makeCallbacks());
    const onChoice = vi.fn();
    overlay.askChoice('You have unsaved changes.', [
      { id: 'save', label: 'Save', primary: true },
      { id: 'discard', label: 'Discard' },
      { id: 'cancel', label: 'Cancel' },
    ], onChoice);
    const labels = (): string[] =>
      findAll(root, (e) => e.className.includes('modal-card')).flatMap((m) =>
        findAll(m, (e) => e.tagName === 'BUTTON').map((b) => b.textContent));
    for (const l of ['Save', 'Discard', 'Cancel']) expect(labels()).toContain(l);
    expect(root.textContent).toContain('You have unsaved changes.');
    findAll(root, (e) => e.tagName === 'BUTTON' && e.textContent === 'Discard' && e.className.includes('btn-lg'))[0].click();
    expect(onChoice).toHaveBeenCalledWith('discard');
    for (const l of ['Save', 'Discard', 'Cancel']) expect(labels()).not.toContain(l);
  });

  it('renders Fort tools (8/9/0), Fort context panel, Mirror X, Clear, live Readiness, hover hint, Fort Arena starter, and Playtest Forts button (all blurring on click)', () => {
    const root = new FakeEl('DIV');
    const onSelectTool = vi.fn();
    const onSelectFortOwner = vi.fn();
    const onToggleFortMirrorX = vi.fn();
    const onClearFortMarkers = vi.fn();
    const onLoadFortTemplate = vi.fn();
    const onPlaytestForts = vi.fn();

    const overlay = new EditorOverlay(
      root as unknown as HTMLElement,
      makeCallbacks({
        onSelectTool,
        onSelectFortOwner,
        onToggleFortMirrorX,
        onClearFortMarkers,
        onLoadFortTemplate,
        onPlaytestForts,
      }),
    );

    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    overlay.show();
    overlay.sync(session, false, { x: 64, y: 12, z: 64 });

    // 1. 3 Fort tools present right below Spawn (7 -> 8, 9, 0)
    const toolBtns = findAll(root, (e) => Boolean(e.dataset.editorTool));
    expect(toolBtns.map((b) => b.dataset.editorTool)).toEqual([
      'add',
      'carve',
      'tunnel',
      'paint',
      'raise',
      'flatten',
      'spawn',
      'fort_keep',
      'fort_slot',
      'fort_bridge',
      'box',
      'objects',
      'move',
    ]);
    const keepToolBtn = toolBtns.find((b) => b.dataset.editorTool === 'fort_keep')!;
    const slotToolBtn = toolBtns.find((b) => b.dataset.editorTool === 'fort_slot')!;
    const bridgeToolBtn = toolBtns.find((b) => b.dataset.editorTool === 'fort_bridge')!;
    expect(keepToolBtn.textContent).toContain('Keep');
    expect(slotToolBtn.textContent).toContain('Slot');
    expect(bridgeToolBtn.textContent).toContain('Bridge');

    // Raise, Lower and Smooth share one place in the list
    const raiseBtn = toolBtns.find((b) => b.dataset.editorTool === 'raise')!;
    const smoothPill = findAll(root, (e) => e.dataset.hillTool === 'smooth')[0];
    session.tool = 'smooth';
    overlay.sync(session, false, null);
    expect([raiseBtn.classList.contains('active'), smoothPill.classList.contains('active')]).toEqual([true, true]);
    smoothPill.click();
    expect(onSelectTool).toHaveBeenLastCalledWith('smooth');
    session.tool = 'add';
    overlay.sync(session, false, null);

    keepToolBtn.click();
    expect(onSelectTool).toHaveBeenCalledWith('fort_keep');
    expect(keepToolBtn.blurCount).toBe(1);

    // Initially Playtest Forts is hidden (0 Keeps)
    const playtestFortsBtn = findAll(root, (e) => e.dataset.editorPlaytestForts !== undefined)[0];
    expect(playtestFortsBtn).toBeDefined();
    expect(playtestFortsBtn.style.display).toBe('none');

    // 2. Switch session to fort_keep -> Fort context panel visible, Neutral owner hidden, Clear disabled, Readiness shows not-ready issue
    session.tool = 'fort_keep';
    overlay.sync(session, false, { x: 64, y: 12, z: 64 });

    const ownerBtns = findAll(root, (e) => e.dataset.fortOwner !== undefined);
    expect(ownerBtns.map((b) => b.dataset.fortOwner)).toEqual(['0', '1', '2', '3', 'neutral']);
    const neutralOwnerBtn = ownerBtns.find((b) => b.dataset.fortOwner === 'neutral')!;
    expect(neutralOwnerBtn.style.display).toBe('none');

    const team2OwnerBtn = ownerBtns.find((b) => b.dataset.fortOwner === '1')!;
    team2OwnerBtn.click();
    expect(onSelectFortOwner).toHaveBeenCalledWith(1);
    expect(team2OwnerBtn.blurCount).toBe(1);

    // Mirror X toggle
    const mirrorBtn = findAll(root, (e) => e.dataset.fortMirrorX !== undefined)[0];
    expect(mirrorBtn).toBeDefined();
    expect(mirrorBtn.classList.contains('active')).toBe(false);
    mirrorBtn.click();
    expect(onToggleFortMirrorX).toHaveBeenCalledWith(true);
    expect(mirrorBtn.blurCount).toBe(1);

    session.fortMirrorX = true;
    overlay.sync(session, false, { x: 64, y: 12, z: 64 });
    expect(mirrorBtn.classList.contains('active')).toBe(true);

    // Clear Fort Markers disabled when fortSlots is empty
    const clearFortBtn = findAll(root, (e) => e.dataset.fortClear !== undefined)[0];
    expect(clearFortBtn).toBeDefined();
    expect(clearFortBtn.disabled).toBe(true);

    // Readiness badge shows not-ready hint
    const readinessEl = findAll(root, (e) => e.dataset.fortReadiness !== undefined)[0];
    expect(readinessEl).toBeDefined();
    expect(readinessEl.classList.contains('ready')).toBe(false);
    expect(readinessEl.textContent).toContain('Keep');

    // 3. Switch session to fort_slot -> Neutral owner pill becomes visible and fires null
    session.tool = 'fort_slot';
    overlay.sync(session, false, { x: 64, y: 12, z: 64 });
    const fortOwnerSection = team2OwnerBtn.parentNode!.parentNode!;
    expect(fortOwnerSection.style.display).not.toBe('none');
    expect(neutralOwnerBtn.style.display).not.toBe('none');
    neutralOwnerBtn.click();
    expect(onSelectFortOwner).toHaveBeenCalledWith(null);
    expect(neutralOwnerBtn.blurCount).toBe(1);

    // 3b. Switch session to fort_bridge -> Fort Owner section hidden while Mirror X & Clear remain visible
    session.tool = 'fort_bridge';
    overlay.sync(session, false, { x: 64, y: 12, z: 64 });
    expect(fortOwnerSection.style.display).toBe('none');

    // Play button defaults to '▶ Play Map' when not Forts-ready
    const playBtn = findAll(root, (e) => e.className.includes('editor-play-btn'))[0];
    expect(playBtn.textContent).toBe('▶ Play Map');

    // 4. Hover status hint
    overlay.setFortHoverHint('Overlaps Keep');
    const statusBar = findAll(root, (e) => e.className.includes('editor-status-bar'))[0];
    expect(statusBar.textContent).toContain('Overlaps Keep');
    overlay.setFortHoverHint(null);
    expect(statusBar.textContent).not.toContain('Overlaps Keep');

    // 5. Fort Arena starter row in right panel
    const causewayStarterBtn = findAll(
      root,
      (e) => e.dataset.fortStarterTemplate === 'siege_causeway',
    )[0];
    const teams3StarterBtn = findAll(root, (e) => e.dataset.fortStarterTeams === '3')[0];
    const loadStarterBtn = findAll(root, (e) => e.dataset.fortStarterLoad !== undefined)[0];
    expect(causewayStarterBtn).toBeDefined();
    expect(teams3StarterBtn).toBeDefined();
    expect(loadStarterBtn).toBeDefined();

    causewayStarterBtn.click();
    expect(causewayStarterBtn.blurCount).toBe(1);
    teams3StarterBtn.click();
    expect(teams3StarterBtn.blurCount).toBe(1);
    loadStarterBtn.click();
    expect(loadStarterBtn.blurCount).toBe(1);
    expect(onLoadFortTemplate).toHaveBeenCalledWith('siege_causeway', 3);

    // 6. Load a valid 2-team Fort template -> Readiness turns green, Clear enables, Playtest Forts shows & Play button switches to '▶ Playtest Classic'
    session.loadFortTemplate('twin_citadels', 2);
    overlay.sync(session, false, { x: 64, y: 12, z: 64 });

    expect(playBtn.textContent).toBe('▶ Playtest Classic');
    expect(clearFortBtn.disabled).toBe(false);
    clearFortBtn.click();
    expect(onClearFortMarkers).toHaveBeenCalledTimes(1);
    expect(clearFortBtn.blurCount).toBe(1);

    expect(readinessEl.classList.contains('ready')).toBe(true);
    expect(readinessEl.textContent).toContain('🏰 Ready for 2-Team Forts');

    expect(playtestFortsBtn.style.display).not.toBe('none');
    playtestFortsBtn.click();
    expect(onPlaytestForts).toHaveBeenCalledTimes(1);
    expect(playtestFortsBtn.blurCount).toBe(1);

    // Clearing fort slots toggles Play button back to '▶ Play Map' and hides Playtest Forts
    session.clearFortSlots();
    overlay.sync(session, false, { x: 64, y: 12, z: 64 });
    expect(playBtn.textContent).toBe('▶ Play Map');
    expect(playtestFortsBtn.style.display).toBe('none');

    overlay.dispose();
  });

  it('lists spawn pins in the left rail, not the right panel', () => {
    const root = new FakeEl('DIV');
    new EditorOverlay(root as unknown as HTMLElement, makeCallbacks());
    const find = (el: FakeEl, cls: string): FakeEl | undefined =>
      el.classList.contains(cls) ? el : el.children.map((c) => find(c, cls)).find(Boolean);
    expect(find(find(root, 'editor-left-rail')!, 'editor-spawn-section')).toBeDefined();
    expect(find(find(root, 'editor-right-panel')!, 'editor-spawn-section')).toBeUndefined();
  });

  describe('Generate panel', () => {
    const build = () => {
      const root = new FakeEl('DIV');
      const cbs = makeCallbacks();
      const overlay = new EditorOverlay(root as unknown as HTMLElement, cbs);
      overlay.show();
      const roll = () => findAll(root, (e) => e.tagName === 'BUTTON' && e.className.includes('editor-roll-btn'))[0];
      const surprise = () => findAll(root, (e) => e.dataset.editorShape === 'surprise')[0];
      return { root, cbs, overlay, roll, surprise };
    };

    it('embeds compact MapSelectorControl alongside size, biome, Roll, and Surprise', () => {
      const { root, roll, surprise, overlay } = build();
      const sec = findAll(root, (e) => e.className.includes('editor-generate-section'))[0];
      expect(findAll(sec, (e) => e.dataset.editorMapSize !== undefined)).toHaveLength(3);
      expect(findAll(sec, (e) => e.dataset.editorBiome !== undefined)).toHaveLength(4);
      expect(findAll(sec, (e) => e.dataset.mapAction === 'team-countries')).toHaveLength(0);
      expect(roll().textContent).toBe('🎲 Roll');
      expect(surprise().textContent).toBe('✨ Surprise');
      overlay.dispose();
    });

    it('rolls picked organic landform, Single Country, and Country Mix Joined and blurs', () => {
      const { root, cbs, roll, overlay } = build();

      // Procedural landform
      findAll(root, (e) => e.dataset.preset === 'canyon_mesa')[0].click();
      roll().click();
      expect(roll().blurCount).toBe(1);
      expect(cbs.onRoll).toHaveBeenLastCalledWith('canyon_mesa', undefined);

      // Single Country
      findAll(root, (e) => e.dataset.mapMode === 'single')[0].click();
      findAll(root, (e) => e.dataset.mapAction === 'toggle-country-tray')[0].click();
      findAll(root, (e) => e.dataset.countryId === 'japan')[0].click();
      roll().click();
      expect(cbs.onRoll).toHaveBeenLastCalledWith('country', {
        layout: 'single',
        countries: ['japan'],
      });

      // Country Mix Joined
      findAll(root, (e) => e.dataset.mapMode === 'mix')[0].click();
      findAll(root, (e) => e.dataset.countryLayout === 'joined')[0].click();
      roll().click();
      expect(cbs.onRoll).toHaveBeenLastCalledWith('country', {
        layout: 'joined',
        countries: ['poland', 'germany'],
      });

      overlay.dispose();
    });

    it('Surprise picks a random organic landform or country per click', () => {
      const { cbs, surprise, overlay } = build();
      const spy = vi.spyOn(Math, 'random');
      try {
      // Procedural branch (r < 0.5, index 0 -> shattered_archipelago)
      spy.mockReturnValueOnce(0.1).mockReturnValueOnce(0);
      surprise().click();
      expect(cbs.onRoll).toHaveBeenLastCalledWith('shattered_archipelago');
      // Country branch (r >= 0.5, index 0 -> poland)
      spy.mockReturnValueOnce(0.8).mockReturnValueOnce(0);
      surprise().click();
      expect(cbs.onRoll).toHaveBeenLastCalledWith('country', {
        layout: 'single',
        countries: ['poland'],
      });
      } finally {
        spy.mockRestore();
        overlay.dispose();
      }
    });

    it('drops the Procedural starter and renames the section Start Over', () => {
      const { root, cbs, overlay } = build();
      expect(findAll(root, (e) => e.dataset.editorTemplate === 'procedural')).toHaveLength(0);
      const flatBtn = findAll(root, (e) => e.dataset.editorTemplate === 'flat')[0];
      const oceanBtn = findAll(root, (e) => e.dataset.editorTemplate === 'ocean')[0];
      expect(flatBtn).toBeDefined();
      expect(oceanBtn).toBeDefined();
      expect(root.textContent).toContain('Start Over');
      flatBtn.click();
      expect(cbs.onApplyTemplate).toHaveBeenCalledWith('flat');
      overlay.dispose();
    });
  });
});

describe('EditorOverlay saved objects and map mirror', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { createElement: (tag: string) => new FakeEl(tag.toUpperCase()) });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const object = (id: string, name: string) => ({ id, name, w: 1, h: 1, d: 1, voxels: Uint8Array.from([9]) });

  const setup = () => {
    const root = new FakeEl('DIV');
    const cbs = makeCallbacks({
      onNewObject: vi.fn(),
      onPickObject: vi.fn(),
      onRenameObject: vi.fn(),
      onDeleteObject: vi.fn(),
      onTurnObject: vi.fn(),
      onFlipObject: vi.fn(),
      onMirrorMap: vi.fn(),
    });
    const overlay = new EditorOverlay(root as unknown as HTMLElement, cbs);
    const session = new EditorSession({ mapSize: 'small', biome: 'temperate', starter: 'flat' });
    overlay.show();
    const all = (cls: string) => findAll(root, (e) => e.classList.contains(cls));
    const find = (cls: string) => all(cls)[0];
    return { root, cbs, overlay, session, all, find };
  };

  it('shows the Objects group only for the Objects tool', () => {
    const { root, cbs, overlay, session, find } = setup();
    findAll(root, (e) => e.dataset.editorTool === 'objects')[0].click();
    expect(cbs.onSelectTool).toHaveBeenCalledWith('objects');
    overlay.sync(session, false, null);
    expect(find('editor-objects-group').style.display).toBe('none');
    session.tool = 'objects';
    overlay.sync(session, false, null);
    expect(find('editor-objects-group').style.display).toBe('flex');
    expect(find('editor-shape-group').style.display).toBe('none');
    expect(find('editor-size-group').style.display).toBe('none');
  });

  it('says how to start when there are no objects', () => {
    const { overlay, find } = setup();
    overlay.setObjects([]);
    expect(find('editor-object-list').textContent).toBe(
      'No objects yet. Press New object, then drag around something you built.',
    );
  });

  it('New, Turn, Flip and Mirror call back, and show their state', () => {
    const { cbs, overlay, session, find } = setup();
    session.tool = 'objects';
    overlay.sync(session, false, null);
    expect(find('editor-object-turn').disabled).toBe(true);
    find('editor-object-new').click();
    expect(cbs.onNewObject).toHaveBeenCalled();
    session.startObjectCapture();
    overlay.sync(session, false, null);
    expect(find('editor-object-new').classList.contains('active')).toBe(true);
    session.stampShape = object('a', 'House');
    overlay.sync(session, false, null);
    find('editor-object-turn').click();
    find('editor-object-flip').click();
    expect(cbs.onTurnObject).toHaveBeenCalled();
    expect(cbs.onFlipObject).toHaveBeenCalled();
    find('editor-mirror-btn').click();
    expect(cbs.onMirrorMap).toHaveBeenCalled();
    session.mirrorPicking = true;
    overlay.sync(session, false, null);
    expect(find('editor-mirror-btn').classList.contains('active')).toBe(true);
  });

  it('lists objects; Use and rename report the id, and the picked one is marked', () => {
    const { cbs, overlay, session, all } = setup();
    overlay.setObjects([object('a', 'House'), object('b', 'Tower')]);
    const names = all('editor-object-name');
    expect(names.map((n) => n.value)).toEqual(['House', 'Tower']);
    all('editor-object-use')[1].click();
    expect(cbs.onPickObject).toHaveBeenCalledWith('b');
    names[0].value = 'Cottage';
    names[0].dispatch('change');
    expect(cbs.onRenameObject).toHaveBeenCalledWith('a', 'Cottage');
    session.tool = 'objects';
    session.stampShape = object('b', 'Tower');
    overlay.sync(session, false, null);
    expect(all('editor-object-use').map((u) => u.classList.contains('active'))).toEqual([false, true]);
  });

  it('lists the ready-made pieces by group, and keeps the picked one marked', () => {
    const { cbs, overlay, session, all } = setup();
    const ready = () => all('editor-object-ready');
    const active = () => ready().filter((b) => b.classList.contains('active')).map((b) => b.textContent);
    expect(all('editor-object-group').map((e) => e.textContent)).toEqual(['City', 'Suburb', 'Fort']);
    expect(ready().map((b) => b.textContent)).toEqual(READY_MADE.map((o) => o.name));
    ready()[0].click();
    expect(cbs.onPickObject).toHaveBeenCalledWith('ready_skyscraper');
    // the Keep tool places a team marker; a building must not look like it
    expect(ready().map((b) => b.textContent)).not.toContain('Keep');

    session.tool = 'objects';
    session.stampShape = READY_MADE[0];
    overlay.setObjects([object('a', 'House')]); // a change to your own list leaves these alone
    overlay.sync(session, false, null);
    expect(active()).toEqual(['Skyscraper']);
  });

  it('Delete needs a second click', () => {
    const { cbs, overlay, all } = setup();
    overlay.setObjects([object('a', 'House')]);
    const del = all('editor-object-delete')[0];
    del.click();
    expect(del.textContent).toBe('Sure?');
    expect(cbs.onDeleteObject).not.toHaveBeenCalled();
    del.click();
    expect(cbs.onDeleteObject).toHaveBeenCalledWith('a');
  });

  it('sync leaves the name boxes alone while you type', () => {
    const { overlay, session, all } = setup();
    overlay.setObjects([object('a', 'House')]);
    const name = all('editor-object-name')[0];
    name.value = 'Cott';
    session.tool = 'objects';
    overlay.sync(session, false, null);
    expect(all('editor-object-name')[0]).toBe(name);
    expect(name.value).toBe('Cott');
  });
});
