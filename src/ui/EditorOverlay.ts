import type { EditorObject } from '../sim/editor/EditorObject';
import { READY_MADE } from '../sim/editor/ReadyMadeObjects';
import { HIDDEN_ON_STRIPS } from '../sim/editor/EditorSession';
import { editorControlsHelp, editorToolHelp, toolHasSize, toolUsesMaterial } from './editorKeys';
import { CUSTOM_WATER_MAX, CUSTOM_WATER_MIN } from '../sim/editor/CustomMapFormat';
import type { EditorSession, EditorStarterId, SpawnPinStatus } from '../sim/editor/EditorSession';
import { isHillTool } from '../sim/editor/VoxelBrush';
import { BLAST_REACH } from '../sim/voxel/VoxelGrid';
import type { BrushShape, EditorToolId, TunnelMode } from '../sim/editor/VoxelBrush';
import {
  COUNTRY_MAP_IDS,
  MAP_SIZE_PRESETS,
  STRIP_STYLE_LABELS,
  stripBase,
  TEAM_COLORS,
  getBoardPreset,
  VoxelMaterial,
  type BiomeId,
  type CountryMapConfig,
  type FortTemplateId,
  type IslandPreset,
  type MapSizeId,
  type StripStyleChoice,
  type Vec3,
} from '../sim/game/Types';
import { MapSelectorControl, PROCEDURAL_PRESET_OPTIONS } from './MapSelectorControl';

export interface EditorOverlayCallbacks {
  onNameChange: (name: string) => void;
  onSelectTool: (tool: EditorToolId) => void;
  onSelectShape: (shape: BrushShape) => void;
  onRadiusChange: (radius: number) => void;
  onBoxHeightChange: (height: number) => void;
  onBoxHollowChange: (hollow: boolean) => void;
  onSelectMaterial: (material: VoxelMaterial) => void;
  onToggleAutoGrass: (enabled: boolean) => void;
  onToggleTunnelMode: (mode: TunnelMode) => void;
  onSelectSpawnTeam: (teamIndex: number | null) => void;
  onSelectFortOwner?: (ownerTeam: number | null) => void;
  onToggleFortMirrorX?: (enabled: boolean) => void;
  onNewObject?: () => void;
  onPickObject?: (id: string) => void;
  onRenameObject?: (id: string, name: string) => void;
  onDeleteObject?: (id: string) => void;
  onTurnObject?: () => void;
  onFlipObject?: () => void;
  onMirrorMap?: () => void;
  onClearFortMarkers?: () => void;
  onToggleXray: () => void;
  onToggleCentreLine: () => void;
  onSquareUp: () => void;
  onToggleCreativeFly?: () => void;
  onSelectMapSize: (size: MapSizeId) => void;
  onSelectBiome: (biome: BiomeId) => void;
  onWaterPreview: (waterLevel: number) => void;
  onWaterCommit: (beforeY: number, afterY: number) => void;
  onApplyTemplate: (template: EditorStarterId) => void;
  onLoadFortTemplate?: (template: FortTemplateId, teamCount: 2 | 3 | 4) => void;
  onRoll: (preset: IslandPreset, countryMap?: CountryMapConfig) => void;
  onSelectView: (view: 'side' | '3d') => void;
  onRollStrip: (style: StripStyleChoice) => void;
  onRemoveSpawn: (spawnId: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onExport: () => void;
  onImportFile: (rawJson: string) => void;
  onPlayMap: () => void;
  onPlaytestForts?: () => void;
  onBackToSetup: () => void;
}

const TOOLS: ReadonlyArray<{ id: EditorToolId; label: string; title: string }> = [
  { id: 'add', label: 'Add', title: 'Add voxels (Hotkey 1)' },
  { id: 'carve', label: 'Carve', title: 'Carve voxels away (Hotkey 2)' },
  { id: 'tunnel', label: 'Tunnel', title: 'Bore a tunnel into terrain (Hotkey 3)' },
  { id: 'paint', label: 'Paint', title: 'Paint surface material (Hotkey 4)' },
  { id: 'raise', label: 'Raise', title: 'Raise, lower or smooth the ground (Hotkey 5, again for the next)' },
  { id: 'flatten', label: 'Flatten', title: 'Flatten terrain to clicked height (Hotkey 6)' },
  { id: 'spawn', label: 'Spawn', title: 'Place or remove Spawn Pins (Hotkey 7)' },
  { id: 'fort_keep', label: 'Keep', title: 'Place or remove Team Keep Marker (Hotkey 8)' },
  { id: 'fort_slot', label: 'Slot', title: 'Place or remove Fort Build Slot (Hotkey 9)' },
  { id: 'fort_bridge', label: 'Bridge', title: 'Link or unlink Fort Bridgeheads (Hotkey 0)' },
  { id: 'box', label: 'Box', title: 'Drag out floors and walls (Hotkey B)' },
  { id: 'objects', label: 'Objects', title: 'Save and stamp your own objects (Hotkey O)' },
  { id: 'move', label: 'Move', title: 'Drag around something to pick it up, click to drop it (Hotkey G)' },
];

const HILLS: ReadonlyArray<{ id: EditorToolId; label: string; title: string }> = [
  { id: 'raise', label: 'Raise', title: 'Hold to grow a hill: round with a Sphere, sheer with a Cube or Cylinder' },
  { id: 'lower', label: 'Lower', title: 'Hold to sink the ground: round with a Sphere, sheer with a Cube or Cylinder' },
  { id: 'smooth', label: 'Smooth', title: 'Hold to even out steps and sharp edges' },
];

const SHAPES: ReadonlyArray<{ id: BrushShape; label: string }> = [
  { id: 'sphere', label: 'Sphere' },
  { id: 'cube', label: 'Cube' },
  { id: 'cylinder', label: 'Cylinder' },
];

const MATERIALS: ReadonlyArray<{ id: VoxelMaterial; label: string }> = [
  { id: VoxelMaterial.GRASS, label: 'Grass' },
  { id: VoxelMaterial.DIRT, label: 'Dirt' },
  { id: VoxelMaterial.ROCK, label: 'Rock' },
  { id: VoxelMaterial.SAND, label: 'Sand' },
  { id: VoxelMaterial.SNOW, label: 'Snow' },
  { id: VoxelMaterial.ICE, label: 'Ice' },
  { id: VoxelMaterial.OIL, label: 'Oil' },
  { id: VoxelMaterial.CHARRED, label: 'Charred' },
  { id: VoxelMaterial.BRICK, label: 'Brick' },
  { id: VoxelMaterial.CONCRETE, label: 'Concrete' },
  { id: VoxelMaterial.GLASS, label: 'Glass' },
  { id: VoxelMaterial.WOOD, label: 'Wood' },
  { id: VoxelMaterial.STEEL, label: 'Steel' },
];

/** A block button's tooltip: how the block stands up to a blast, in words, from the game's own table. */
function blockTip({ id, label }: { id: VoxelMaterial; label: string }): string {
  const reach = BLAST_REACH[id] ?? 1;
  const stands =
    reach > 1.25 ? 'very weak' : reach > 1 ? 'weak' : reach === 1 ? 'average' : reach > 0.7 ? 'tough' : reach > 0.55 ? 'very tough' : 'the toughest';
  const falls = id === VoxelMaterial.SAND ? '. Falls and slides when the blocks beside or under it are blown away' : '';
  return `${label}: ${stands} against explosions${falls}`;
}

/** Brush size in blocks across for a stored radius (0 and 0.5 are both one block). */
const blocksAcross = (radius: number): number => Math.max(1, Math.round(radius * 2));
const blocksText = (n: number): string => (n === 1 ? '1 block' : `${n} blocks`);
const sizeText = (radius: number): string => blocksText(blocksAcross(radius));

const SHARED_SWATCHES: Record<number, string> = {
  [VoxelMaterial.BRICK]: '#b5543f',
  [VoxelMaterial.CONCRETE]: '#b9bcc0',
  [VoxelMaterial.GLASS]: '#9fd0e8',
  [VoxelMaterial.WOOD]: '#a9743f',
  [VoxelMaterial.ICE]: '#8bdcf8',
  [VoxelMaterial.OIL]: '#4b3288',
};

const SWATCH_COLORS_BY_BIOME: Record<BiomeId, Record<number, string>> = {
  temperate: {
    [VoxelMaterial.GRASS]: '#5eb842',
    [VoxelMaterial.DIRT]: '#9a6b42',
    [VoxelMaterial.ROCK]: '#7b848e',
    [VoxelMaterial.SAND]: '#e6cc86',
    [VoxelMaterial.SNOW]: '#edf4fa',
    [VoxelMaterial.CHARRED]: '#3a3638',
    ...SHARED_SWATCHES,
    [VoxelMaterial.STEEL]: '#8fa3b8',
  },
  alpine: {
    [VoxelMaterial.GRASS]: '#4f8f52',
    [VoxelMaterial.DIRT]: '#7d644d',
    [VoxelMaterial.ROCK]: '#6f7a88',
    [VoxelMaterial.SAND]: '#b7b09d',
    [VoxelMaterial.SNOW]: '#f2f7fc',
    [VoxelMaterial.CHARRED]: '#34343a',
    ...SHARED_SWATCHES,
    [VoxelMaterial.STEEL]: '#8da0b8',
  },
  desert: {
    [VoxelMaterial.GRASS]: '#8fa848',
    [VoxelMaterial.DIRT]: '#c27e49',
    [VoxelMaterial.ROCK]: '#9c6644',
    [VoxelMaterial.SAND]: '#e8c374',
    [VoxelMaterial.SNOW]: '#f2ece1',
    [VoxelMaterial.CHARRED]: '#3c302c',
    ...SHARED_SWATCHES,
    [VoxelMaterial.STEEL]: '#93a1b0',
  },
  volcanic: {
    [VoxelMaterial.GRASS]: '#5f6b47',
    [VoxelMaterial.DIRT]: '#b84a27',
    [VoxelMaterial.ROCK]: '#4f535b',
    [VoxelMaterial.SAND]: '#6b6560',
    [VoxelMaterial.SNOW]: '#cfd4db',
    [VoxelMaterial.CHARRED]: '#2b272c',
    ...SHARED_SWATCHES,
    [VoxelMaterial.STEEL]: '#7d8ea3',
  },
};

const MAP_SIZES: ReadonlyArray<{ id: MapSizeId; shortLabel: string }> = [
  { id: 'small', shortLabel: 'Small' },
  { id: 'medium', shortLabel: 'Medium' },
  { id: 'large', shortLabel: 'Large' },
];

const BIOMES: ReadonlyArray<{ id: BiomeId; label: string }> = [
  { id: 'temperate', label: 'Temperate' },
  { id: 'alpine', label: 'Alpine' },
  { id: 'desert', label: 'Desert' },
  { id: 'volcanic', label: 'Volcanic' },
];

/** Fills the Controls list from "key: what it does" lines: the picked tool's first, then every key. */
function fillControls(list: HTMLElement, tool: string, all: string): void {
  if (list.dataset.shown === tool + all) return;
  list.dataset.shown = tool + all;
  list.textContent = '';
  for (const [help, cls] of [[tool, 'editor-controls-tool'], [all, 'hud-controls-action']]) {
    for (const line of help.split(' · ')) {
      const at = line.indexOf(': ');
      const key = document.createElement('kbd');
      key.className = 'kbd';
      key.textContent = line.slice(0, at);
      const action = document.createElement('span');
      action.className = cls;
      action.textContent = line.slice(at + 2);
      list.appendChild(key);
      list.appendChild(action);
    }
  }
}

const TEMPLATES: ReadonlyArray<{ id: Extract<EditorStarterId, 'flat' | 'ocean'>; label: string }> = [
  { id: 'flat', label: 'Flat Island' },
  { id: 'ocean', label: 'Blank Ocean' },
];

const SPAWN_TEAM_OPTIONS: ReadonlyArray<{ value: number | null; key: string; label: string; color?: string }> = [
  { value: null, key: 'any', label: 'Any' },
  { value: 0, key: '0', label: 'T1', color: TEAM_COLORS[0] },
  { value: 1, key: '1', label: 'T2', color: TEAM_COLORS[1] },
  { value: 2, key: '2', label: 'T3', color: TEAM_COLORS[2] },
  { value: 3, key: '3', label: 'T4', color: TEAM_COLORS[3] },
];

const FORT_OWNER_OPTIONS: ReadonlyArray<{ value: number | null; key: string; label: string; color: string }> = [
  { value: 0, key: '0', label: 'Team 1', color: TEAM_COLORS[0] },
  { value: 1, key: '1', label: 'Team 2', color: TEAM_COLORS[1] },
  { value: 2, key: '2', label: 'Team 3', color: TEAM_COLORS[2] },
  { value: 3, key: '3', label: 'Team 4', color: TEAM_COLORS[3] },
  { value: null, key: 'neutral', label: 'Neutral', color: '#facc15' },
];

const FORT_STARTER_TEMPLATES: ReadonlyArray<{ id: FortTemplateId; label: string }> = [
  { id: 'twin_citadels', label: 'Twin Citadels' },
  { id: 'siege_causeway', label: 'Siege Causeway' },
  { id: 'highland_bastion', label: 'Highland Bastion' },
];

const FORT_STARTER_TEAM_COUNTS = [2, 3, 4] as const;

const TOAST_DURATION_MS = 3200;

function blurTarget(e: Event): void {
  const el = e.currentTarget as HTMLElement | null;
  if (el && typeof el.blur === 'function') {
    el.blur();
  }
}

function bindButtonClick(btn: HTMLButtonElement, handler: (e: Event) => void): void {
  btn.addEventListener('click', (e) => {
    blurTarget(e);
    handler(e);
  });
}

function railButton(cls: string, text: string, title: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `pill-btn editor-toggle-btn ${cls}`;
  btn.textContent = text;
  btn.title = title;
  bindButtonClick(btn, onClick);
  return btn;
}

function readFileText(
  file: File,
  onText: (text: string) => void,
  onError?: () => void,
): void {
  if (typeof file.text === 'function') {
    void file
      .text()
      .then(onText)
      .catch(() => {
        onError?.();
      });
    return;
  }
  if (typeof FileReader !== 'undefined') {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onText(reader.result);
      } else {
        onError?.();
      }
    };
    reader.onerror = () => {
      onError?.();
    };
    reader.readAsText(file);
  }
}

function formatSpawnStatusBadge(status: SpawnPinStatus): { text: string; cls: string } {
  switch (status) {
    case 'valid':
      return { text: 'OK', cls: 'valid' };
    case 'submerged':
      return { text: 'Wet', cls: 'invalid' };
    case 'blocked':
      return { text: 'Blocked', cls: 'invalid' };
    case 'out_of_bounds':
      return { text: 'OOB', cls: 'invalid' };
  }
}

export class EditorOverlay {
  private readonly parent: HTMLElement;
  private readonly callbacks: EditorOverlayCallbacks;
  private readonly root: HTMLDivElement;

  private open = false;
  private rightCollapsed = false;
  private lastAutoGrass = true;
  private lastFortMirrorX = false;
  private selectedFortStarterTemplate: FortTemplateId = 'twin_citadels';
  private selectedFortStarterTeams: 2 | 3 | 4 = 2;
  private lastSyncedWaterLevel = 6.0;
  private waterBefore: number | null = null;
  private waterDragging = false;
  private lastSpawnSignature = '';
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  // Top Bar refs
  private nameInput!: HTMLInputElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private flyModeBtn!: HTMLButtonElement;
  private squareUpBtn!: HTMLButtonElement;
  private playBtn!: HTMLButtonElement;
  private playtestFortsBtn!: HTMLButtonElement;
  private teamSizes: readonly number[] = [];
  private hillGroupEl!: HTMLElement;
  private readonly hillButtons = new Map<EditorToolId, HTMLButtonElement>();
  private importFileInput!: HTMLInputElement;

  // Left Tool Rail refs
  private readonly toolButtons = new Map<EditorToolId, HTMLButtonElement>();
  private readonly shapeButtons = new Map<BrushShape, HTMLButtonElement>();
  private readonly materialButtons = new Map<VoxelMaterial, HTMLButtonElement>();
  private readonly materialChips = new Map<VoxelMaterial, HTMLSpanElement>();
  private readonly tunnelButtons = new Map<TunnelMode, HTMLButtonElement>();
  private readonly spawnTeamButtons = new Map<string, HTMLButtonElement>();
  private readonly fortOwnerButtons = new Map<string, HTMLButtonElement>();
  private shapeGroupEl!: HTMLDivElement;
  private radiusGroupEl!: HTMLDivElement;
  private boxGroupEl!: HTMLDivElement;
  private boxHeightSlider!: HTMLInputElement;
  private objectsGroupEl!: HTMLDivElement;
  private objectListEl!: HTMLDivElement;
  private objectNewBtn!: HTMLButtonElement;
  private objectTurnBtn!: HTMLButtonElement;
  private objectFlipBtn!: HTMLButtonElement;
  private mirrorBtn!: HTMLButtonElement;
  private readonly objectUseButtons = new Map<string, HTMLButtonElement>();
  private readonly readyButtons = new Map<string, HTMLButtonElement>();
  private lastPickedObject: string | null = null;
  private boxHeightReadoutEl!: HTMLSpanElement;
  private boxHollowBtn!: HTMLButtonElement;
  private lastBoxHollow = false;
  private radiusSlider!: HTMLInputElement;
  private radiusReadoutEl!: HTMLSpanElement;
  private materialGroupEl!: HTMLDivElement;
  private autoGrassGroupEl!: HTMLDivElement;
  private autoGrassBtn!: HTMLButtonElement;
  private tunnelGroupEl!: HTMLDivElement;
  private spawnTeamGroupEl!: HTMLDivElement;
  private fortContextGroupEl!: HTMLDivElement;
  private fortOwnerSectionEl!: HTMLDivElement;
  private fortMirrorBtn!: HTMLButtonElement;
  private fortClearBtn!: HTMLButtonElement;
  private fortReadinessGroupEl!: HTMLDivElement;
  private fortReadinessEl!: HTMLDivElement;
  private xrayBtn!: HTMLButtonElement;
  private centreLineBtn!: HTMLButtonElement;

  // Right Map Panel refs
  private rightPanelEl!: HTMLElement;
  private rightBodyEl!: HTMLDivElement;
  private rightToggleBtn!: HTMLButtonElement;
  private readonly mapSizeButtons = new Map<MapSizeId, HTMLButtonElement>();
  private readonly biomeButtons = new Map<BiomeId, HTMLButtonElement>();
  private readonly fortStarterTemplateButtons = new Map<FortTemplateId, HTMLButtonElement>();
  private readonly fortStarterTeamButtons = new Map<2 | 3 | 4, HTMLButtonElement>();
  private waterSlider!: HTMLInputElement;
  private waterReadoutEl!: HTMLSpanElement;
  private mapSelector!: MapSelectorControl;
  private readonly viewButtons = new Map<'3d' | 'side', HTMLButtonElement>();
  private readonly stripStyleButtons = new Map<StripStyleChoice, HTMLButtonElement>();
  private stripStylesEl!: HTMLDivElement;
  private stripStyle: StripStyleChoice = 'random';
  private strip = false;
  private fortStarterEl!: HTMLDivElement;
  private boxHeightEl!: HTMLDivElement;
  private xraySectionEl!: HTMLDivElement;
  private spawnListHeadingEl!: HTMLSpanElement;
  private spawnListEl!: HTMLDivElement;

  // Bottom Status Strip & Creative Fly refs
  private cursorCoordsEl!: HTMLSpanElement;
  private statusSpawnsEl!: HTMLSpanElement;
  private dirtyBadgeEl!: HTMLSpanElement;
  private fortHoverHintEl!: HTMLSpanElement;
  private toastEl!: HTMLSpanElement;
  private controlsEl!: HTMLDivElement;
  private crosshairEl!: HTMLDivElement;
  private flyPromptEl!: HTMLDivElement;
  private reachHintEl!: HTMLDivElement;
  private hotbarEl!: HTMLDivElement;
  private readonly hotbarButtons = new Map<VoxelMaterial, HTMLButtonElement>();
  private readonly hotbarSwatches = new Map<VoxelMaterial, HTMLSpanElement>();
  private hotbarMetaEl!: HTMLSpanElement;

  constructor(parent: HTMLElement, callbacks: EditorOverlayCallbacks) {
    this.parent = parent;
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'editor-overlay';
    this.root.style.display = 'none';

    this.buildDom();
    this.parent.appendChild(this.root);
  }

  private buildDom(): void {
    this.root.appendChild(this.buildTopBar());
    this.root.appendChild(this.buildLeftToolRail());
    this.root.appendChild(this.buildRightMapPanel());
    this.root.appendChild(this.buildCreativeHud());
    this.root.appendChild(this.buildBottomStatusBar());
    this.root.appendChild(this.controlsEl);
  }

  private buildTopBar(): HTMLElement {
    const bar = document.createElement('header');
    bar.className = 'editor-topbar';

    // Map Name Input
    this.nameInput = document.createElement('input');
    this.nameInput.type = 'text';
    this.nameInput.className = 'setup-input editor-name-input';
    this.nameInput.maxLength = 40;
    this.nameInput.placeholder = 'Untitled Island';
    this.nameInput.setAttribute('aria-label', 'Map Name');
    this.nameInput.addEventListener('input', () => {
      this.callbacks.onNameChange(this.nameInput.value);
    });
    bar.appendChild(this.nameInput);

    // Undo / Redo group
    const historyGroup = document.createElement('div');
    historyGroup.className = 'editor-topbar-group';

    this.undoBtn = document.createElement('button');
    this.undoBtn.type = 'button';
    this.undoBtn.className = 'btn btn-sm editor-undo-btn';
    this.undoBtn.textContent = '↶ Undo (0)';
    this.undoBtn.title = 'Undo (Ctrl+Z)';
    this.undoBtn.disabled = true;
    bindButtonClick(this.undoBtn, () => this.callbacks.onUndo());

    this.redoBtn = document.createElement('button');
    this.redoBtn.type = 'button';
    this.redoBtn.className = 'btn btn-sm editor-redo-btn';
    this.redoBtn.textContent = '↷ Redo (0)';
    this.redoBtn.title = 'Redo (Ctrl+Y / Ctrl+Shift+Z)';
    this.redoBtn.disabled = true;
    bindButtonClick(this.redoBtn, () => this.callbacks.onRedo());

    historyGroup.appendChild(this.undoBtn);
    historyGroup.appendChild(this.redoBtn);
    bar.appendChild(historyGroup);

    // Persistence group: Save, Export, Import .cbmap
    const fileGroup = document.createElement('div');
    fileGroup.className = 'editor-topbar-group';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-sm editor-save-btn';
    saveBtn.textContent = 'Save';
    saveBtn.title = 'Save to the map library (Ctrl+S)';
    bindButtonClick(saveBtn, () => this.callbacks.onSave());

    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'btn btn-sm editor-export-btn';
    exportBtn.textContent = 'Export';
    exportBtn.title = 'Download .cbmap file';
    bindButtonClick(exportBtn, () => this.callbacks.onExport());

    this.importFileInput = document.createElement('input');
    this.importFileInput.type = 'file';
    this.importFileInput.accept = '.cbmap,.json,application/json';
    this.importFileInput.className = 'editor-file-input';
    this.importFileInput.style.display = 'none';
    this.importFileInput.addEventListener('change', () => {
      const files = this.importFileInput.files;
      const file = files && files.length > 0 ? files[0] : null;
      if (file) {
        readFileText(
          file,
          (rawJson) => {
            this.callbacks.onImportFile(rawJson);
          },
          () => {
            this.showToast('Failed to read map file.', true);
          },
        );
      }
      this.importFileInput.value = '';
    });

    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'btn btn-sm editor-import-btn';
    importBtn.textContent = 'Import .cbmap';
    importBtn.title = 'Import a .cbmap file';
    bindButtonClick(importBtn, () => {
      this.importFileInput.click();
    });

    fileGroup.appendChild(saveBtn);
    fileGroup.appendChild(exportBtn);
    fileGroup.appendChild(importBtn);
    fileGroup.appendChild(this.importFileInput);
    bar.appendChild(fileGroup);

    // Primary Creative Fly + Play Map + Back group
    const navGroup = document.createElement('div');
    navGroup.className = 'editor-topbar-group editor-topbar-right';

    this.flyModeBtn = document.createElement('button');
    this.flyModeBtn.type = 'button';
    this.flyModeBtn.className = 'btn btn-sm editor-fly-btn';
    this.flyModeBtn.textContent = 'Orbit';
    this.flyModeBtn.title = 'Toggle Minecraft Creative Fly mode (Hotkey V)';
    bindButtonClick(this.flyModeBtn, () => this.callbacks.onToggleCreativeFly?.());

    this.playtestFortsBtn = document.createElement('button');
    this.playtestFortsBtn.type = 'button';
    this.playtestFortsBtn.className = 'btn btn-primary btn-sm editor-playtest-forts-btn';
    this.playtestFortsBtn.dataset.editorPlaytestForts = '1';
    this.playtestFortsBtn.textContent = '🏰 Playtest Forts';
    this.playtestFortsBtn.title = 'Playtest this map in Forts Siege mode';
    this.playtestFortsBtn.style.display = 'none';
    bindButtonClick(this.playtestFortsBtn, () => this.callbacks.onPlaytestForts?.());

    this.playBtn = document.createElement('button');
    this.playBtn.type = 'button';
    this.playBtn.className = 'btn btn-primary btn-sm editor-play-btn';
    this.playBtn.textContent = '▶ Play Map';
    this.playBtn.title = 'Test and play this custom map';
    bindButtonClick(this.playBtn, () => this.callbacks.onPlayMap());

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn btn-sm editor-back-btn';
    backBtn.textContent = '← Back';
    backBtn.title = 'Return to Setup';
    bindButtonClick(backBtn, () => this.callbacks.onBackToSetup());

    this.squareUpBtn = document.createElement('button');
    this.squareUpBtn.type = 'button';
    this.squareUpBtn.className = 'btn btn-sm editor-square-up-btn';
    this.squareUpBtn.textContent = 'Square Up';
    this.squareUpBtn.title = 'Turn the view square to the board; again for the next side (Hotkey C)';
    bindButtonClick(this.squareUpBtn, () => this.callbacks.onSquareUp());

    navGroup.appendChild(this.squareUpBtn);
    navGroup.appendChild(this.flyModeBtn);
    navGroup.appendChild(this.playtestFortsBtn);
    navGroup.appendChild(this.playBtn);
    navGroup.appendChild(backBtn);
    bar.appendChild(navGroup);

    return bar;
  }

  private buildLeftToolRail(): HTMLElement {
    const rail = document.createElement('aside');
    rail.className = 'editor-left-rail';

    // 7 Sculpting / Placement Tools
    const toolsSection = document.createElement('div');
    toolsSection.className = 'editor-rail-section';
    const toolsLabel = document.createElement('div');
    toolsLabel.className = 'editor-section-label';
    toolsLabel.textContent = 'Tools';
    const toolsGrid = document.createElement('div');
    toolsGrid.className = 'editor-tool-grid';

    for (const tool of TOOLS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'editor-tool-btn';
      btn.dataset.editorTool = tool.id;
      btn.title = tool.title;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'editor-tool-name';
      nameSpan.textContent = tool.label;

      btn.appendChild(nameSpan);
      bindButtonClick(btn, () => this.callbacks.onSelectTool(tool.id));

      this.toolButtons.set(tool.id, btn);
      toolsGrid.appendChild(btn);
    }

    toolsSection.appendChild(toolsLabel);
    toolsSection.appendChild(toolsGrid);
    rail.appendChild(toolsSection);

    // Raise / Lower / Smooth (one place in the tool list)
    this.hillGroupEl = document.createElement('div');
    this.hillGroupEl.className = 'editor-rail-section';
    const hillLabel = document.createElement('div');
    hillLabel.className = 'editor-section-label';
    hillLabel.textContent = 'Ground';
    const hillPills = document.createElement('div');
    hillPills.className = 'pill-group editor-pill-row';
    for (const hill of HILLS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn editor-pill-sm';
      btn.dataset.hillTool = hill.id;
      btn.textContent = hill.label;
      btn.title = hill.title;
      bindButtonClick(btn, () => this.callbacks.onSelectTool(hill.id));
      this.hillButtons.set(hill.id, btn);
      hillPills.appendChild(btn);
    }
    this.hillGroupEl.appendChild(hillLabel);
    this.hillGroupEl.appendChild(hillPills);
    rail.appendChild(this.hillGroupEl);

    // Brush Shape (3 pills)
    this.shapeGroupEl = document.createElement('div');
    this.shapeGroupEl.className = 'editor-rail-section editor-shape-group';
    const shapeLabel = document.createElement('div');
    shapeLabel.className = 'editor-section-label';
    shapeLabel.textContent = 'Brush Shape';
    const shapePills = document.createElement('div');
    shapePills.className = 'pill-group editor-pill-row';

    for (const shape of SHAPES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn editor-pill-sm';
      btn.dataset.brushShape = shape.id;
      btn.textContent = shape.label;
      bindButtonClick(btn, () => this.callbacks.onSelectShape(shape.id));
      this.shapeButtons.set(shape.id, btn);
      shapePills.appendChild(btn);
    }

    this.shapeGroupEl.appendChild(shapeLabel);
    this.shapeGroupEl.appendChild(shapePills);
    rail.appendChild(this.shapeGroupEl);

    // Size slider (1-20 blocks; stored as a radius)
    this.radiusGroupEl = document.createElement('div');
    this.radiusGroupEl.className = 'editor-rail-section editor-size-group';
    const radiusHead = document.createElement('div');
    radiusHead.className = 'editor-slider-head';
    const radiusLabel = document.createElement('span');
    radiusLabel.className = 'editor-section-label';
    radiusLabel.textContent = 'Size';
    radiusLabel.title = 'Hotkeys [ and ]';
    this.radiusReadoutEl = document.createElement('span');
    this.radiusReadoutEl.className = 'editor-slider-value';
    this.radiusReadoutEl.textContent = sizeText(3);
    radiusHead.appendChild(radiusLabel);
    radiusHead.appendChild(this.radiusReadoutEl);

    this.radiusSlider = document.createElement('input');
    this.radiusSlider.type = 'range';
    this.radiusSlider.className = 'editor-slider editor-radius-slider';
    // Blocks across; the session keeps radius = size / 2
    this.radiusSlider.min = '1';
    this.radiusSlider.max = '20';
    this.radiusSlider.step = '1';
    this.radiusSlider.value = '6';
    this.radiusSlider.setAttribute('aria-label', 'Brush Size');
    this.radiusSlider.addEventListener('input', () => {
      const next = Number(this.radiusSlider.value) / 2;
      this.radiusReadoutEl.textContent = sizeText(next);
      this.callbacks.onRadiusChange(next);
    });
    this.radiusSlider.addEventListener('change', (e) => {
      blurTarget(e);
    });
    this.radiusSlider.addEventListener('pointerup', (e) => {
      blurTarget(e);
    });

    this.radiusGroupEl.appendChild(radiusHead);
    this.radiusGroupEl.appendChild(this.radiusSlider);
    rail.appendChild(this.radiusGroupEl);

    // Box tool: height and four-walls switch (in place of Shape and Size)
    this.boxGroupEl = document.createElement('div');
    this.boxGroupEl.className = 'editor-rail-section editor-box-group';
    this.boxGroupEl.style.display = 'none';
    const heightHead = document.createElement('div');
    heightHead.className = 'editor-slider-head';
    const heightLabel = document.createElement('span');
    heightLabel.className = 'editor-section-label';
    heightLabel.textContent = 'Height';
    heightLabel.title = 'Hotkeys [ and ]';
    this.boxHeightReadoutEl = document.createElement('span');
    this.boxHeightReadoutEl.className = 'editor-slider-value';
    heightHead.appendChild(heightLabel);
    heightHead.appendChild(this.boxHeightReadoutEl);
    this.boxHeightSlider = document.createElement('input');
    this.boxHeightSlider.type = 'range';
    this.boxHeightSlider.className = 'editor-slider editor-box-height-slider';
    this.boxHeightSlider.min = '1';
    this.boxHeightSlider.max = '40';
    this.boxHeightSlider.step = '1';
    this.boxHeightSlider.value = '5';
    this.boxHeightSlider.setAttribute('aria-label', 'Box Height');
    this.boxHeightSlider.addEventListener('input', () => {
      const next = Number(this.boxHeightSlider.value);
      this.boxHeightReadoutEl.textContent = blocksText(next);
      this.callbacks.onBoxHeightChange(next);
    });
    this.boxHeightSlider.addEventListener('change', (e) => blurTarget(e));
    this.boxHeightSlider.addEventListener('pointerup', (e) => blurTarget(e));
    this.boxHollowBtn = document.createElement('button');
    this.boxHollowBtn.type = 'button';
    this.boxHollowBtn.className = 'pill-btn editor-toggle-btn editor-box-hollow-btn';
    this.boxHollowBtn.textContent = 'Hollow: OFF';
    this.boxHollowBtn.title = 'Fill only the four walls, with no floor or roof';
    bindButtonClick(this.boxHollowBtn, () => this.callbacks.onBoxHollowChange(!this.lastBoxHollow));
    this.boxHeightEl = document.createElement('div');
    this.boxHeightEl.className = 'editor-rail-section editor-box-height';
    this.boxHeightEl.appendChild(heightHead);
    this.boxHeightEl.appendChild(this.boxHeightSlider);
    this.boxGroupEl.appendChild(this.boxHeightEl);
    this.boxGroupEl.appendChild(this.boxHollowBtn);
    rail.appendChild(this.boxGroupEl);

    // Objects tool: the saved objects and how the picked one is turned
    this.objectsGroupEl = document.createElement('div');
    this.objectsGroupEl.className = 'editor-rail-section editor-objects-group';
    this.objectsGroupEl.style.display = 'none';
    this.objectNewBtn = railButton('editor-object-new', 'New object', 'Drag around something you built to save it', () =>
      this.callbacks.onNewObject?.(),
    );
    this.objectListEl = document.createElement('div');
    this.objectListEl.className = 'editor-object-list';
    const turnRow = document.createElement('div');
    turnRow.className = 'editor-object-row';
    this.objectTurnBtn = railButton('editor-object-turn', 'Turn', 'Turn the picked object a quarter (Hotkey R)', () =>
      this.callbacks.onTurnObject?.(),
    );
    this.objectFlipBtn = railButton('editor-object-flip', 'Flip', 'Flip the picked object left to right (Hotkey T)', () =>
      this.callbacks.onFlipObject?.(),
    );
    turnRow.appendChild(this.objectTurnBtn);
    turnRow.appendChild(this.objectFlipBtn);
    this.objectsGroupEl.appendChild(this.objectNewBtn);
    this.objectsGroupEl.appendChild(this.objectListEl);
    this.objectsGroupEl.appendChild(turnRow);
    for (const group of ['City', 'Suburb', 'Fort'] as const) {
      const label = document.createElement('div');
      label.className = 'editor-section-label editor-object-group';
      label.textContent = group;
      const grid = document.createElement('div');
      grid.className = 'editor-ready-grid';
      for (const { id, name } of READY_MADE.filter((o) => o.group === group)) {
        const btn = railButton('editor-object-ready', name, `Stamp: ${name}`, () => this.callbacks.onPickObject?.(id));
        this.readyButtons.set(id, btn);
        grid.appendChild(btn);
      }
      this.objectsGroupEl.appendChild(label);
      this.objectsGroupEl.appendChild(grid);
    }
    rail.appendChild(this.objectsGroupEl);
    this.setObjects([]);

    // Material swatches
    this.materialGroupEl = document.createElement('div');
    this.materialGroupEl.className = 'editor-rail-section';
    const matLabel = document.createElement('div');
    matLabel.className = 'editor-section-label';
    matLabel.textContent = 'Material';
    matLabel.title = 'Hotkeys Q and E';
    const matGrid = document.createElement('div');
    matGrid.className = 'editor-material-grid';

    for (const mat of MATERIALS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'material-swatch';
      btn.dataset.material = String(mat.id);
      btn.title = blockTip(mat);

      const chip = document.createElement('span');
      chip.className = 'material-swatch-chip';
      chip.style.backgroundColor = SWATCH_COLORS_BY_BIOME.temperate[mat.id];

      const label = document.createElement('span');
      label.className = 'material-swatch-label';
      label.textContent = mat.label;

      btn.appendChild(chip);
      btn.appendChild(label);
      bindButtonClick(btn, () => this.callbacks.onSelectMaterial(mat.id));

      this.materialButtons.set(mat.id, btn);
      this.materialChips.set(mat.id, chip);
      matGrid.appendChild(btn);
    }

    this.materialGroupEl.appendChild(matLabel);
    this.materialGroupEl.appendChild(matGrid);
    rail.appendChild(this.materialGroupEl);

    // Contextual Toggle: Auto-Grass
    this.autoGrassGroupEl = document.createElement('div');
    this.autoGrassGroupEl.className = 'editor-rail-section';
    this.autoGrassBtn = document.createElement('button');
    this.autoGrassBtn.type = 'button';
    this.autoGrassBtn.className = 'pill-btn editor-toggle-btn editor-autograss-btn';
    this.autoGrassBtn.textContent = 'Auto-Grass: ON';
    this.autoGrassBtn.title = 'Automatically cap exposed tops with grass and bury grass under dirt';
    bindButtonClick(this.autoGrassBtn, () => {
      this.callbacks.onToggleAutoGrass(!this.lastAutoGrass);
    });
    this.autoGrassGroupEl.appendChild(this.autoGrassBtn);
    rail.appendChild(this.autoGrassGroupEl);

    // Contextual Toggle: Tunnel Mode (Level / Free 3D)
    this.tunnelGroupEl = document.createElement('div');
    this.tunnelGroupEl.className = 'editor-rail-section';
    const tunnelLabel = document.createElement('div');
    tunnelLabel.className = 'editor-section-label';
    tunnelLabel.textContent = 'Tunnel Axis';
    const tunnelPills = document.createElement('div');
    tunnelPills.className = 'pill-group editor-pill-row';

    const tunnelModes: ReadonlyArray<{ id: TunnelMode; label: string }> = [
      { id: 'level', label: 'Level' },
      { id: 'free', label: 'Free 3D' },
    ];
    for (const mode of tunnelModes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn editor-pill-sm';
      btn.dataset.tunnelMode = mode.id;
      btn.textContent = mode.label;
      bindButtonClick(btn, () => this.callbacks.onToggleTunnelMode(mode.id));
      this.tunnelButtons.set(mode.id, btn);
      tunnelPills.appendChild(btn);
    }

    this.tunnelGroupEl.appendChild(tunnelLabel);
    this.tunnelGroupEl.appendChild(tunnelPills);
    rail.appendChild(this.tunnelGroupEl);

    // Contextual Toggle: Spawn Team (Any / T1-T4)
    this.spawnTeamGroupEl = document.createElement('div');
    this.spawnTeamGroupEl.className = 'editor-rail-section';
    const spawnTeamLabel = document.createElement('div');
    spawnTeamLabel.className = 'editor-section-label';
    spawnTeamLabel.textContent = 'Spawn Team';
    const spawnTeamPills = document.createElement('div');
    spawnTeamPills.className = 'pill-group editor-pill-row';

    for (const opt of SPAWN_TEAM_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn editor-pill-sm';
      btn.dataset.spawnTeam = opt.key;

      if (opt.color) {
        const dot = document.createElement('span');
        dot.className = 'editor-team-dot';
        dot.style.backgroundColor = opt.color;
        btn.appendChild(dot);
      }

      const txt = document.createElement('span');
      txt.textContent = opt.label;
      btn.appendChild(txt);

      bindButtonClick(btn, () => this.callbacks.onSelectSpawnTeam(opt.value));
      this.spawnTeamButtons.set(opt.key, btn);
      spawnTeamPills.appendChild(btn);
    }

    this.spawnTeamGroupEl.appendChild(spawnTeamLabel);
    this.spawnTeamGroupEl.appendChild(spawnTeamPills);

    // Spawn Pins List
    const spawnSec = document.createElement('div');
    spawnSec.className = 'editor-rail-section editor-spawn-section';
    this.spawnListHeadingEl = document.createElement('span');
    this.spawnListHeadingEl.className = 'editor-section-label';
    this.spawnListHeadingEl.textContent = 'Spawn Pins (0)';

    this.spawnListEl = document.createElement('div');
    this.spawnListEl.className = 'editor-spawn-list';

    spawnSec.appendChild(this.spawnListHeadingEl);
    spawnSec.appendChild(this.spawnListEl);
    this.spawnTeamGroupEl.appendChild(spawnSec);
    rail.appendChild(this.spawnTeamGroupEl);

    // Contextual Fort Authoring Panel (shown when tool is fort_keep | fort_slot | fort_bridge)
    this.fortContextGroupEl = document.createElement('div');
    this.fortContextGroupEl.className = 'editor-rail-section editor-fort-context';
    this.fortContextGroupEl.style.display = 'none';

    this.fortOwnerSectionEl = document.createElement('div');
    this.fortOwnerSectionEl.className = 'editor-rail-section';
    const fortOwnerLabel = document.createElement('div');
    fortOwnerLabel.className = 'editor-section-label';
    fortOwnerLabel.textContent = 'Fort Owner';
    const fortOwnerPills = document.createElement('div');
    fortOwnerPills.className = 'pill-group editor-pill-row';

    for (const opt of FORT_OWNER_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn editor-pill-sm';
      btn.dataset.fortOwner = opt.key;

      const dot = document.createElement('span');
      dot.className = 'editor-team-dot';
      dot.style.backgroundColor = opt.color;
      btn.appendChild(dot);

      const txt = document.createElement('span');
      txt.textContent = opt.label;
      btn.appendChild(txt);

      bindButtonClick(btn, () => this.callbacks.onSelectFortOwner?.(opt.value));
      this.fortOwnerButtons.set(opt.key, btn);
      fortOwnerPills.appendChild(btn);
    }

    this.fortOwnerSectionEl.appendChild(fortOwnerLabel);
    this.fortOwnerSectionEl.appendChild(fortOwnerPills);
    this.fortContextGroupEl.appendChild(this.fortOwnerSectionEl);

    this.fortMirrorBtn = document.createElement('button');
    this.fortMirrorBtn.type = 'button';
    this.fortMirrorBtn.className = 'pill-btn editor-toggle-btn editor-fort-mirror-btn';
    this.fortMirrorBtn.dataset.fortMirrorX = 'false';
    this.fortMirrorBtn.textContent = 'Mirror X: OFF';
    this.fortMirrorBtn.title = 'Mirror Keep, Slot, and Bridge placement symmetrically across X (Hotkey M)';
    bindButtonClick(this.fortMirrorBtn, () => {
      this.callbacks.onToggleFortMirrorX?.(!this.lastFortMirrorX);
    });
    this.fortContextGroupEl.appendChild(this.fortMirrorBtn);

    this.fortClearBtn = document.createElement('button');
    this.fortClearBtn.type = 'button';
    this.fortClearBtn.className = 'btn btn-sm editor-fort-clear-btn';
    this.fortClearBtn.dataset.fortClear = '1';
    this.fortClearBtn.textContent = 'Clear Fort Markers';
    this.fortClearBtn.title = 'Remove all Fort Keep and Build Slot markers (undoable via Ctrl+Z)';
    this.fortClearBtn.disabled = true;
    bindButtonClick(this.fortClearBtn, () => this.callbacks.onClearFortMarkers?.());
    this.fortContextGroupEl.appendChild(this.fortClearBtn);

    rail.appendChild(this.fortContextGroupEl);

    // Live Forts Readiness Badge & Issues
    this.fortReadinessGroupEl = document.createElement('div');
    this.fortReadinessGroupEl.className = 'editor-rail-section editor-fort-readiness-section';
    this.fortReadinessGroupEl.style.display = 'none';
    this.fortReadinessEl = document.createElement('div');
    this.fortReadinessEl.className = 'editor-fort-readiness';
    this.fortReadinessEl.dataset.fortReadiness = 'not-ready';
    this.fortReadinessEl.textContent = 'Need at least 2 team Keeps (Team 1 & Team 2)';
    this.fortReadinessGroupEl.appendChild(this.fortReadinessEl);
    rail.appendChild(this.fortReadinessGroupEl);

    this.centreLineBtn = railButton('editor-centre-line-btn', '', 'Show the line Mirror map copies across (Hotkey L)', () =>
      this.callbacks.onToggleCentreLine(),
    );
    const centreLineSection = document.createElement('div');
    centreLineSection.className = 'editor-rail-section editor-view-section';
    centreLineSection.appendChild(this.centreLineBtn);
    rail.appendChild(centreLineSection);

    // X-Ray toggle (always visible in tool rail)
    const xraySection = document.createElement('div');
    xraySection.className = 'editor-rail-section editor-xray-section';
    this.xrayBtn = document.createElement('button');
    this.xrayBtn.type = 'button';
    this.xrayBtn.className = 'pill-btn editor-toggle-btn editor-xray-btn';
    this.xrayBtn.textContent = 'X-Ray: OFF';
    this.xrayBtn.title = 'Toggle translucent surface X-Ray to inspect tunnels and caves (Hotkey U)';
    bindButtonClick(this.xrayBtn, () => this.callbacks.onToggleXray());
    xraySection.appendChild(this.xrayBtn);
    this.xraySectionEl = xraySection;
    rail.appendChild(xraySection);

    return rail;
  }

  /** Rebuilds the object list. Called only when the list changes, so typing a name is not interrupted. */
  setObjects(objects: readonly EditorObject[]): void {
    this.objectListEl.innerHTML = '';
    this.objectUseButtons.clear();
    if (objects.length === 0) {
      this.objectListEl.textContent = 'No objects yet. Press New object, then drag around something you built.';
      return;
    }
    this.objectListEl.textContent = '';
    for (const { id, name } of objects) {
      const row = document.createElement('div');
      row.className = 'editor-object-row';
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'editor-object-name';
      input.value = name;
      input.maxLength = 40;
      input.setAttribute('aria-label', 'Object name');
      input.addEventListener('change', () => this.callbacks.onRenameObject?.(id, input.value));
      const use = railButton('editor-object-use', 'Use', 'Stamp this object', () => this.callbacks.onPickObject?.(id));
      let confirming = false;
      const del = railButton('editor-object-delete', 'Delete', 'Delete this object', () => {
        if (confirming) {
          this.callbacks.onDeleteObject?.(id);
          return;
        }
        confirming = true;
        del.textContent = 'Sure?';
      });
      this.objectUseButtons.set(id, use);
      row.appendChild(input);
      row.appendChild(use);
      row.appendChild(del);
      this.objectListEl.appendChild(row);
    }
    this.markPickedObject();
  }

  private markPickedObject(): void {
    for (const [id, btn] of [...this.objectUseButtons, ...this.readyButtons]) {
      btn.classList.toggle('active', id === this.lastPickedObject);
    }
  }

  private buildRightMapPanel(): HTMLElement {
    this.rightPanelEl = document.createElement('aside');
    this.rightPanelEl.className = 'editor-right-panel';

    const head = document.createElement('div');
    head.className = 'editor-right-head';

    const title = document.createElement('span');
    title.className = 'editor-panel-title';
    title.textContent = 'Map Settings';

    this.rightToggleBtn = document.createElement('button');
    this.rightToggleBtn.type = 'button';
    this.rightToggleBtn.className = 'btn btn-sm editor-panel-toggle';
    this.rightToggleBtn.textContent = '▸';
    this.rightToggleBtn.title = 'Collapse Map Settings panel';
    bindButtonClick(this.rightToggleBtn, () => {
      this.rightCollapsed = !this.rightCollapsed;
      this.rightPanelEl.classList.toggle('collapsed', this.rightCollapsed);
      this.rightBodyEl.style.display = this.rightCollapsed ? 'none' : 'flex';
      this.rightToggleBtn.textContent = this.rightCollapsed ? '◂' : '▸';
      this.rightToggleBtn.title = this.rightCollapsed
        ? 'Expand Map Settings panel'
        : 'Collapse Map Settings panel';
    });

    head.appendChild(title);
    head.appendChild(this.rightToggleBtn);
    this.rightPanelEl.appendChild(head);

    this.rightBodyEl = document.createElement('div');
    this.rightBodyEl.className = 'editor-right-body';

    // Generate: compact MapSelectorControl (Procedural / Single Country / Country Mix), Map Size, Biome, Roll + Surprise
    const genSec = document.createElement('div');
    genSec.className = 'editor-rail-section editor-generate-section';
    const genLabel = document.createElement('div');
    genLabel.className = 'editor-section-label';
    genLabel.textContent = 'Generate';

    this.mapSelector = new MapSelectorControl({
      compact: true,
      allowTeamCountries: false,
      onChange: () => {
        // Explicit Roll button triggers terrain replacement to prevent accidental overwrites
      },
    });

    genSec.appendChild(genLabel);

    // 3D island or side view strip
    const viewPills = document.createElement('div');
    viewPills.className = 'pill-group editor-pill-row';
    for (const [id, label] of [['3d', '3D'], ['side', 'Side View']] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn editor-pill-sm';
      btn.dataset.editorView = id;
      btn.textContent = label;
      btn.title = 'Start a new map of this kind (Ctrl+Z to undo)';
      bindButtonClick(btn, () => this.callbacks.onSelectView(id));
      this.viewButtons.set(id, btn);
      viewPills.appendChild(btn);
    }
    genSec.appendChild(viewPills);

    this.stripStylesEl = document.createElement('div');
    this.stripStylesEl.className = 'pill-group editor-pill-row editor-strip-styles';
    this.stripStylesEl.style.display = 'none';
    for (const id of Object.keys(STRIP_STYLE_LABELS) as StripStyleChoice[]) {
      if (stripBase(id) === 'lagoon') continue; // needs the taller board that editor maps don't have
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn editor-pill-sm';
      btn.dataset.editorStripStyle = id;
      btn.textContent = STRIP_STYLE_LABELS[id];
      btn.classList.toggle('active', id === this.stripStyle);
      bindButtonClick(btn, () => {
        this.stripStyle = id;
        for (const [key, other] of this.stripStyleButtons) other.classList.toggle('active', key === id);
      });
      this.stripStyleButtons.set(id, btn);
      this.stripStylesEl.appendChild(btn);
    }
    genSec.appendChild(this.stripStylesEl);
    genSec.appendChild(this.mapSelector.root);

    // Map Size
    const sizeSec = document.createElement('div');
    sizeSec.className = 'editor-rail-section';
    const sizeLabel = document.createElement('div');
    sizeLabel.className = 'editor-section-label';
    sizeLabel.textContent = 'Map Size';
    const sizePills = document.createElement('div');
    sizePills.className = 'pill-group editor-pill-row';

    for (const item of MAP_SIZES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn editor-pill-sm';
      btn.dataset.editorMapSize = item.id;
      btn.textContent = item.shortLabel;
      btn.title = MAP_SIZE_PRESETS[item.id].label;
      bindButtonClick(btn, () => this.callbacks.onSelectMapSize(item.id));
      this.mapSizeButtons.set(item.id, btn);
      sizePills.appendChild(btn);
    }

    sizeSec.appendChild(sizeLabel);
    sizeSec.appendChild(sizePills);
    genSec.appendChild(sizeSec);

    // Biome
    const biomeSec = document.createElement('div');
    biomeSec.className = 'editor-rail-section';
    const biomeLabel = document.createElement('div');
    biomeLabel.className = 'editor-section-label';
    biomeLabel.textContent = 'Biome';
    const biomePills = document.createElement('div');
    biomePills.className = 'pill-group editor-pill-row';

    for (const item of BIOMES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn editor-pill-sm';
      btn.dataset.editorBiome = item.id;
      btn.textContent = item.label;
      bindButtonClick(btn, () => this.callbacks.onSelectBiome(item.id));
      this.biomeButtons.set(item.id, btn);
      biomePills.appendChild(btn);
    }

    biomeSec.appendChild(biomeLabel);
    biomeSec.appendChild(biomePills);
    genSec.appendChild(biomeSec);

    const rollActions = document.createElement('div');
    rollActions.className = 'pill-group editor-pill-row';

    const rollBtn = document.createElement('button');
    rollBtn.type = 'button';
    rollBtn.className = 'btn btn-primary btn-sm editor-roll-btn';
    rollBtn.dataset.editorGenerate = 'true';
    rollBtn.textContent = '🎲 Roll';
    rollBtn.title = 'Generate selected landform or country map (Ctrl+Z to undo)';
    bindButtonClick(rollBtn, () => {
      if (this.strip) return this.callbacks.onRollStrip(this.stripStyle);
      const state = this.mapSelector.getState();
      this.callbacks.onRoll(state.preset, state.countryMap);
    });

    const surpriseBtn = document.createElement('button');
    surpriseBtn.type = 'button';
    surpriseBtn.className = 'btn btn-sm editor-surprise-btn';
    surpriseBtn.dataset.editorShape = 'surprise';
    surpriseBtn.textContent = '✨ Surprise';
    surpriseBtn.title = 'Roll a random landform or country map (Ctrl+Z to undo)';
    bindButtonClick(surpriseBtn, () => {
      if (this.strip) return this.callbacks.onRollStrip('random');
      // UI-layer randomness only; never enters src/sim.
      const r = Math.random();
      if (r < 0.5) {
        const preset =
          PROCEDURAL_PRESET_OPTIONS[Math.floor(Math.random() * PROCEDURAL_PRESET_OPTIONS.length)].id;
        this.mapSelector.setState(preset, undefined);
        this.callbacks.onRoll(preset);
      } else {
        const countryId = COUNTRY_MAP_IDS[Math.floor(Math.random() * COUNTRY_MAP_IDS.length)];
        const countryMap: CountryMapConfig = { layout: 'single', countries: [countryId] };
        this.mapSelector.setState('country', countryMap);
        this.callbacks.onRoll('country', countryMap);
      }
    });

    rollActions.appendChild(rollBtn);
    rollActions.appendChild(surpriseBtn);
    genSec.appendChild(rollActions);
    this.rightBodyEl.appendChild(genSec);

    // Water Level slider (2..14, step 0.5) with debounced commit on change
    const waterSec = document.createElement('div');
    waterSec.className = 'editor-rail-section';
    const waterHead = document.createElement('div');
    waterHead.className = 'editor-slider-head';
    const waterLabel = document.createElement('span');
    waterLabel.className = 'editor-section-label';
    waterLabel.textContent = 'Water Level';
    this.waterReadoutEl = document.createElement('span');
    this.waterReadoutEl.className = 'editor-slider-value';
    this.waterReadoutEl.textContent = '6.0';
    waterHead.appendChild(waterLabel);
    waterHead.appendChild(this.waterReadoutEl);

    this.waterSlider = document.createElement('input');
    this.waterSlider.type = 'range';
    this.waterSlider.className = 'editor-slider editor-water-slider';
    this.waterSlider.min = String(CUSTOM_WATER_MIN);
    this.waterSlider.max = String(CUSTOM_WATER_MAX);
    this.waterSlider.step = '0.5';
    this.waterSlider.value = '6';
    this.waterSlider.setAttribute('aria-label', 'Water Level');

    this.waterSlider.addEventListener('pointerdown', () => {
      if (this.waterBefore === null) {
        this.waterBefore = this.lastSyncedWaterLevel;
      }
    });

    this.waterSlider.addEventListener('input', () => {
      if (this.waterBefore === null) {
        this.waterBefore = this.lastSyncedWaterLevel;
      }
      this.waterDragging = true;
      const val = Number(this.waterSlider.value);
      this.waterReadoutEl.textContent = val.toFixed(1);
      this.callbacks.onWaterPreview(val);
    });

    this.waterSlider.addEventListener('change', (e) => {
      const after = Number(this.waterSlider.value);
      const before = this.waterBefore ?? this.lastSyncedWaterLevel;
      this.waterBefore = null;
      this.waterDragging = false;
      this.lastSyncedWaterLevel = after;
      this.waterReadoutEl.textContent = after.toFixed(1);
      this.callbacks.onWaterCommit(before, after);
      blurTarget(e);
    });

    this.waterSlider.addEventListener('pointerup', (e) => {
      blurTarget(e);
    });

    this.waterSlider.addEventListener('blur', () => {
      if (!this.waterDragging) {
        this.waterBefore = null;
      }
    });

    waterSec.appendChild(waterHead);
    waterSec.appendChild(this.waterSlider);
    this.rightBodyEl.appendChild(waterSec);

    // Start Over: Flat Island & Blank Ocean quick templates
    const tmplSec = document.createElement('div');
    const mirrorSec = document.createElement('div');
    mirrorSec.className = 'editor-rail-section';
    this.mirrorBtn = railButton('editor-mirror-btn', 'Mirror map', 'Copy one half of the map onto the other', () =>
      this.callbacks.onMirrorMap?.(),
    );
    mirrorSec.appendChild(this.mirrorBtn);
    this.rightBodyEl.appendChild(mirrorSec);

    tmplSec.className = 'editor-rail-section';
    const tmplLabel = document.createElement('div');
    tmplLabel.className = 'editor-section-label';
    tmplLabel.textContent = 'Start Over';
    const tmplRow = document.createElement('div');
    tmplRow.className = 'pill-group editor-pill-row editor-quick-templates';

    for (const item of TEMPLATES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn editor-pill-sm';
      btn.dataset.editorTemplate = item.id;
      btn.textContent = item.label;
      bindButtonClick(btn, () => this.callbacks.onApplyTemplate(item.id));
      tmplRow.appendChild(btn);
    }

    tmplSec.appendChild(tmplLabel);
    tmplSec.appendChild(tmplRow);

    // Fort Arena Starter subsection
    const fortStarterWrap = document.createElement('div');
    fortStarterWrap.className = 'editor-fort-starter';

    const fortStarterLabel = document.createElement('div');
    fortStarterLabel.className = 'editor-section-label';
    fortStarterLabel.textContent = 'Fort Arena Starter';

    const fortTmplRow = document.createElement('div');
    fortTmplRow.className = 'pill-group editor-pill-row';
    for (const item of FORT_STARTER_TEMPLATES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn editor-pill-sm';
      btn.dataset.fortStarterTemplate = item.id;
      btn.textContent = item.label;
      bindButtonClick(btn, () => {
        this.selectedFortStarterTemplate = item.id;
        this.syncFortStarterDom();
      });
      this.fortStarterTemplateButtons.set(item.id, btn);
      fortTmplRow.appendChild(btn);
    }

    const fortTeamRow = document.createElement('div');
    fortTeamRow.className = 'pill-group editor-pill-row';
    for (const count of FORT_STARTER_TEAM_COUNTS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn editor-pill-sm';
      btn.dataset.fortStarterTeams = String(count);
      btn.textContent = `${count} Teams`;
      bindButtonClick(btn, () => {
        this.selectedFortStarterTeams = count;
        this.syncFortStarterDom();
      });
      this.fortStarterTeamButtons.set(count, btn);
      fortTeamRow.appendChild(btn);
    }

    const loadFortStarterBtn = document.createElement('button');
    loadFortStarterBtn.type = 'button';
    loadFortStarterBtn.className = 'btn btn-sm editor-fort-starter-load-btn';
    loadFortStarterBtn.dataset.fortStarterLoad = '1';
    loadFortStarterBtn.textContent = '🏰 Load Fort Starter';
    loadFortStarterBtn.title = 'Generate a Fort Arena starter with Keep & Build Slot markers (undoable via Ctrl+Z)';
    bindButtonClick(loadFortStarterBtn, () => {
      this.callbacks.onLoadFortTemplate?.(
        this.selectedFortStarterTemplate,
        this.selectedFortStarterTeams,
      );
    });

    fortStarterWrap.appendChild(fortStarterLabel);
    fortStarterWrap.appendChild(fortTmplRow);
    fortStarterWrap.appendChild(fortTeamRow);
    fortStarterWrap.appendChild(loadFortStarterBtn);
    this.fortStarterEl = fortStarterWrap;
    this.syncFortStarterDom();

    tmplSec.appendChild(fortStarterWrap);
    this.rightBodyEl.appendChild(tmplSec);

    this.rightPanelEl.appendChild(this.rightBodyEl);
    return this.rightPanelEl;
  }

  private buildCreativeHud(): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'editor-creative-hud';

    // Crisp Minecraft center crosshair (visible only while Pointer-Locked in Creative Fly)
    this.crosshairEl = document.createElement('div');
    this.crosshairEl.className = 'editor-crosshair';
    this.crosshairEl.style.display = 'none';
    const crossH = document.createElement('div');
    crossH.className = 'editor-crosshair-h';
    const crossV = document.createElement('div');
    crossV.className = 'editor-crosshair-v';
    this.crosshairEl.appendChild(crossH);
    this.crosshairEl.appendChild(crossV);

    // Unlocked Creative Fly prompt pill
    this.flyPromptEl = document.createElement('div');
    this.flyPromptEl.className = 'editor-fly-prompt hud-outline';
    this.flyPromptEl.textContent = 'Creative Fly · Click viewport to fly & build';
    this.flyPromptEl.style.display = 'none';

    this.reachHintEl = document.createElement('div');
    this.reachHintEl.className = 'editor-reach-hint hud-outline';
    this.reachHintEl.textContent = 'Out of reach — fly closer';
    this.reachHintEl.style.display = 'none';

    // Bottom Material Hotbar, one slot per material
    this.hotbarEl = document.createElement('div');
    this.hotbarEl.className = 'editor-hotbar';
    this.hotbarEl.style.display = 'none';

    MATERIALS.forEach((mat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'editor-hotbar-slot';
      btn.dataset.hotbarMaterial = String(mat.id);
      btn.title = `${mat.label} (Q / E)`;

      const swatch = document.createElement('span');
      swatch.className = 'editor-hotbar-swatch';
      swatch.style.backgroundColor = SWATCH_COLORS_BY_BIOME.temperate[mat.id] ?? '#888888';

      const nameEl = document.createElement('span');
      nameEl.className = 'editor-hotbar-label';
      nameEl.textContent = mat.label;

      btn.appendChild(swatch);
      btn.appendChild(nameEl);
      bindButtonClick(btn, () => this.callbacks.onSelectMaterial(mat.id));

      this.hotbarButtons.set(mat.id, btn);
      this.hotbarSwatches.set(mat.id, swatch);
      this.hotbarEl.appendChild(btn);
    });

    this.hotbarMetaEl = document.createElement('span');
    this.hotbarMetaEl.className = 'editor-hotbar-meta';
    this.hotbarMetaEl.textContent = '1×1';
    this.hotbarEl.appendChild(this.hotbarMetaEl);

    wrap.appendChild(this.crosshairEl);
    wrap.appendChild(this.reachHintEl);
    wrap.appendChild(this.flyPromptEl);
    wrap.appendChild(this.hotbarEl);
    return wrap;
  }

  private buildBottomStatusBar(): HTMLElement {
    const bar = document.createElement('footer');
    bar.className = 'editor-status-bar';

    const leftMeta = document.createElement('div');
    leftMeta.className = 'editor-status-meta';

    this.cursorCoordsEl = document.createElement('span');
    this.cursorCoordsEl.className = 'editor-status-item editor-cursor-coords';
    this.cursorCoordsEl.textContent = 'XYZ: —';

    this.statusSpawnsEl = document.createElement('span');
    this.statusSpawnsEl.className = 'editor-status-item';
    this.statusSpawnsEl.textContent = 'Spawns: 0 (auto)';

    this.dirtyBadgeEl = document.createElement('span');
    this.dirtyBadgeEl.className = 'editor-dirty-badge';
    this.dirtyBadgeEl.textContent = 'Saved';

    leftMeta.appendChild(this.cursorCoordsEl);
    leftMeta.appendChild(this.statusSpawnsEl);
    leftMeta.appendChild(this.dirtyBadgeEl);

    this.fortHoverHintEl = document.createElement('span');
    this.fortHoverHintEl.className = 'editor-fort-hover-hint';
    this.fortHoverHintEl.dataset.fortHoverHint = '1';
    this.fortHoverHintEl.style.display = 'none';

    this.toastEl = document.createElement('span');
    this.toastEl.className = 'editor-toast';
    this.toastEl.style.display = 'none';

    // Every key, only when asked for (the list sits above the bar, which clips)
    this.controlsEl = document.createElement('div');
    this.controlsEl.className = 'hud-controls-legend editor-controls-list';
    this.controlsEl.style.display = 'none';
    const controlsBtn = document.createElement('button');
    controlsBtn.type = 'button';
    controlsBtn.className = 'hud-controls-toggle editor-controls-toggle';
    controlsBtn.textContent = '⌨ Controls';
    controlsBtn.title = 'Show or hide every key';
    controlsBtn.setAttribute('aria-expanded', 'false');
    bindButtonClick(controlsBtn, () => {
      const open = this.controlsEl.style.display === 'none';
      this.controlsEl.style.display = open ? 'grid' : 'none';
      controlsBtn.classList.toggle('active', open);
      controlsBtn.setAttribute('aria-expanded', String(open));
    });

    bar.appendChild(leftMeta);
    bar.appendChild(this.fortHoverHintEl);
    bar.appendChild(this.toastEl);
    bar.appendChild(controlsBtn);
    return bar;
  }

  private syncFortStarterDom(): void {
    for (const [id, btn] of this.fortStarterTemplateButtons) {
      btn.classList.toggle('active', id === this.selectedFortStarterTemplate);
    }
    for (const [count, btn] of this.fortStarterTeamButtons) {
      btn.classList.toggle('active', count === this.selectedFortStarterTeams);
    }
  }

  setFortHoverHint(text: string | null): void {
    const trimmed = text?.trim() ?? '';
    if (!trimmed) {
      this.fortHoverHintEl.textContent = '';
      this.fortHoverHintEl.style.display = 'none';
      return;
    }
    this.fortHoverHintEl.textContent = trimmed;
    this.fortHoverHintEl.style.display = 'inline-flex';
  }

  show(): void {
    this.open = true;
    this.root.style.display = 'block';
  }

  hide(): void {
    this.open = false;
    this.waterBefore = null;
    this.waterDragging = false;
    this.setFortHoverHint(null);
    this.root.style.display = 'none';
  }

  isOpen(): boolean {
    return this.open;
  }

  /** Balls in each team of the match a test play would start. */
  setTeamSizes(sizes: readonly number[]): void {
    this.teamSizes = sizes;
  }

  /** Syncs the compact terrain selector to an external preset/country choice (e.g. from Setup). */
  setTerrainSelection(preset: IslandPreset, countryMap?: CountryMapConfig): void {
    this.mapSelector.setState(preset, countryMap);
  }

  sync(
    session: EditorSession,
    xrayEnabled: boolean,
    cursorPos: Vec3 | null,
    creativeFly = false,
    pointerLocked = false,
    fastFly = false,
    outOfReach = false,
    centreLine = true,
  ): void {
    // Top bar: Map Name, Creative Fly mode & Undo/Redo counts
    const activeEl = (document as { activeElement?: unknown }).activeElement;
    if (activeEl !== this.nameInput && this.nameInput.value !== session.name) {
      this.nameInput.value = session.name;
    }

    // A side view map has no depth to orbit, fly or look into, and no Forts
    const strip = session.grid.strip;
    this.strip = strip;
    for (const [id, btn] of this.viewButtons) btn.classList.toggle('active', (id === 'side') === strip);
    this.stripStylesEl.style.display = strip ? 'flex' : 'none';
    this.mapSelector.root.style.display = strip ? 'none' : '';
    for (const id of HIDDEN_ON_STRIPS) this.toolButtons.get(id)!.style.display = strip ? 'none' : '';
    this.flyModeBtn.style.display = strip ? 'none' : '';
    this.squareUpBtn.style.display = strip || creativeFly ? 'none' : '';
    this.centreLineBtn.classList.toggle('active', centreLine);
    this.centreLineBtn.textContent = centreLine ? 'Centre Line: ON' : 'Centre Line: OFF';
    this.xraySectionEl.style.display = strip ? 'none' : '';
    this.fortStarterEl.style.display = strip ? 'none' : '';
    this.boxHeightEl.style.display = strip ? 'none' : '';
    for (const [id, btn] of this.mapSizeButtons) btn.title = getBoardPreset(strip ? 'side' : undefined, id).label;

    this.flyModeBtn.classList.toggle('active', creativeFly);
    this.flyModeBtn.textContent = creativeFly ? '✈ Creative' : 'Orbit';

    this.crosshairEl.style.display = creativeFly && pointerLocked ? 'block' : 'none';
    this.reachHintEl.style.display = creativeFly && pointerLocked && outOfReach ? 'block' : 'none';
    this.flyPromptEl.style.display = creativeFly && !pointerLocked ? 'block' : 'none';
    this.hotbarEl.style.display = creativeFly ? 'flex' : 'none';

    const isFortTool =
      session.tool === 'fort_keep' ||
      session.tool === 'fort_slot' ||
      session.tool === 'fort_bridge';

    fillControls(
      this.controlsEl,
      editorToolHelp(session.tool, creativeFly, strip, session.carrying !== null),
      editorControlsHelp(creativeFly, strip),
    );

    this.undoBtn.disabled = !session.history.canUndo;
    this.undoBtn.textContent = `↶ Undo (${session.history.undoCount})`;
    this.redoBtn.disabled = !session.history.canRedo;
    this.redoBtn.textContent = `↷ Redo (${session.history.redoCount})`;

    const fortValidation = session.getFortValidation();
    this.playtestFortsBtn.style.display = fortValidation.ready ? '' : 'none';
    this.playBtn.textContent = fortValidation.ready ? '▶ Playtest Classic' : '▶ Play Map';
    this.playBtn.classList.toggle('btn-primary', !fortValidation.ready);

    // Left tool rail: Tools, Shapes, Radius, Materials, Contextual toggles
    for (const [id, btn] of this.toolButtons) {
      btn.classList.toggle('active', id === session.tool || (id === 'raise' && isHillTool(session.tool)));
    }
    this.hillGroupEl.style.display = isHillTool(session.tool) ? 'flex' : 'none';
    for (const [id, btn] of this.hillButtons) btn.classList.toggle('active', id === session.tool);

    const isBox = session.tool === 'box';
    const isObjects = session.tool === 'objects';
    const usesBrush = toolHasSize(session.tool);
    const usesShape = usesBrush && session.tool !== 'tunnel';
    const usesMaterial = toolUsesMaterial(session.tool);
    const usesAutoGrass =
      session.tool === 'add' || session.tool === 'raise' || session.tool === 'flatten';

    this.shapeGroupEl.style.display = usesShape ? 'flex' : 'none';
    this.radiusGroupEl.style.display = usesBrush ? 'flex' : 'none';
    this.boxGroupEl.style.display = isBox ? 'flex' : 'none';
    this.boxHeightSlider.value = String(session.boxHeight);
    this.boxHeightReadoutEl.textContent = blocksText(session.boxHeight);
    this.lastBoxHollow = session.boxHollow;
    this.boxHollowBtn.classList.toggle('active', session.boxHollow);
    this.boxHollowBtn.textContent = session.boxHollow ? 'Hollow: ON' : 'Hollow: OFF';
    this.objectsGroupEl.style.display = isObjects ? 'flex' : 'none';
    this.objectNewBtn.classList.toggle('active', session.capturingObject);
    this.lastPickedObject = session.stampShape?.id ?? null;
    this.markPickedObject();
    this.objectTurnBtn.disabled = session.stampShape === null;
    this.objectFlipBtn.disabled = session.stampShape === null;
    this.mirrorBtn.classList.toggle('active', session.mirrorPicking);
    this.materialGroupEl.style.display = usesMaterial ? 'flex' : 'none';
    this.autoGrassGroupEl.style.display = usesAutoGrass ? 'flex' : 'none';
    this.tunnelGroupEl.style.display = session.tool === 'tunnel' ? 'flex' : 'none';
    this.spawnTeamGroupEl.style.display = session.tool === 'spawn' ? 'flex' : 'none';
    this.fortContextGroupEl.style.display = isFortTool ? 'flex' : 'none';
    this.fortOwnerSectionEl.style.display =
      session.tool === 'fort_keep' || session.tool === 'fort_slot' ? 'flex' : 'none';
    this.fortReadinessGroupEl.style.display =
      isFortTool || session.fortSlots.length > 0 ? 'flex' : 'none';

    const activeFortOwnerKey =
      session.tool === 'fort_keep'
        ? String(session.fortOwnerTeam === null ? 0 : session.fortOwnerTeam)
        : session.fortOwnerTeam === null
          ? 'neutral'
          : String(session.fortOwnerTeam);
    for (const [key, btn] of this.fortOwnerButtons) {
      if (key === 'neutral') {
        btn.style.display = session.tool === 'fort_slot' ? 'inline-flex' : 'none';
      }
      btn.classList.toggle('active', key === activeFortOwnerKey);
    }

    this.lastFortMirrorX = session.fortMirrorX;
    this.fortMirrorBtn.dataset.fortMirrorX = String(session.fortMirrorX);
    this.fortMirrorBtn.classList.toggle('active', session.fortMirrorX);
    this.fortMirrorBtn.textContent = session.fortMirrorX ? 'Mirror X: ON' : 'Mirror X: OFF';
    this.fortClearBtn.disabled = session.fortSlots.length === 0;

    this.fortReadinessEl.classList.toggle('ready', fortValidation.ready);
    this.fortReadinessEl.dataset.fortReadiness = fortValidation.ready ? 'ready' : 'not-ready';
    if (fortValidation.ready) {
      this.fortReadinessEl.textContent = `🏰 Ready for ${fortValidation.teamCount}-Team Forts`;
      this.fortReadinessEl.title = `Valid Forts Siege map for 2–${fortValidation.teamCount} teams`;
    } else {
      const primaryIssue =
        fortValidation.issues[0] ?? 'Need at least 2 team Keeps (Team 1 & Team 2)';
      this.fortReadinessEl.textContent = primaryIssue;
      this.fortReadinessEl.title = fortValidation.issues.join('\n') || primaryIssue;
    }

    for (const [id, btn] of this.shapeButtons) {
      btn.classList.toggle('active', id === session.shape);
    }

    this.radiusSlider.value = String(blocksAcross(session.radius));
    this.radiusReadoutEl.textContent = sizeText(session.radius);

    const biomeSwatches = SWATCH_COLORS_BY_BIOME[session.biome] ?? SWATCH_COLORS_BY_BIOME.temperate;
    for (const [mat, btn] of this.materialButtons) {
      btn.classList.toggle('active', mat === session.material);
      const chip = this.materialChips.get(mat);
      if (chip) {
        chip.style.backgroundColor = biomeSwatches[mat] ?? '#888888';
      }
    }

    for (const [mat, btn] of this.hotbarButtons) {
      btn.classList.toggle('active', mat === session.material);
      const sw = this.hotbarSwatches.get(mat);
      if (sw) {
        sw.style.backgroundColor = biomeSwatches[mat] ?? '#888888';
      }
    }
    const sizeLabel = sizeText(session.radius);
    const toolTag =
      session.tool !== 'add' && session.tool !== 'carve' ? ` · ${session.tool.toUpperCase()}` : '';
    const speedTag = fastFly ? ' · 2.2×' : '';
    this.hotbarMetaEl.textContent = `${sizeLabel}${toolTag}${speedTag}`;

    this.lastAutoGrass = session.autoGrass;
    this.autoGrassBtn.classList.toggle('active', session.autoGrass);
    this.autoGrassBtn.textContent = session.autoGrass ? 'Auto-Grass: ON' : 'Auto-Grass: OFF';

    for (const [mode, btn] of this.tunnelButtons) {
      btn.classList.toggle('active', mode === session.tunnelMode);
    }

    const activeTeamKey = session.spawnTeamIndex === null ? 'any' : String(session.spawnTeamIndex);
    for (const [key, btn] of this.spawnTeamButtons) {
      btn.classList.toggle('active', key === activeTeamKey);
    }

    this.xrayBtn.classList.toggle('active', xrayEnabled);
    this.xrayBtn.textContent = xrayEnabled ? 'X-Ray: ON' : 'X-Ray: OFF';

    // Right map panel: Map Size, Biome, Water Level, Spawn Pins
    for (const [id, btn] of this.mapSizeButtons) {
      btn.classList.toggle('active', id === session.mapSize);
    }
    for (const [id, btn] of this.biomeButtons) {
      btn.classList.toggle('active', id === session.biome);
    }

    if (!this.waterDragging) {
      this.lastSyncedWaterLevel = session.waterLevel;
      this.waterSlider.value = String(session.waterLevel);
      this.waterReadoutEl.textContent = session.waterLevel.toFixed(1);
    }

    // Spawn pins list & status counts
    const totalSpawns = session.spawns.length;
    const badSpawns = totalSpawns - session.getValidSpawnCount();
    const balls = this.teamSizes.reduce((sum, n) => sum + n, 0);
    const withoutPin = session.ballsWithoutPin(this.teamSizes);
    const pinned = `${balls - withoutPin.reduce((sum, n) => sum + n, 0)}/${balls}`;
    this.spawnListHeadingEl.textContent =
      totalSpawns > 0
        ? `Spawn Pins (${pinned} balls)`
        : 'Spawn Pins (0)';

    this.syncSpawnListDom(session, withoutPin);

    // Bottom status bar
    if (cursorPos) {
      this.cursorCoordsEl.textContent = `XYZ: ${Math.floor(cursorPos.x)}, ${Math.floor(cursorPos.y)}, ${Math.floor(cursorPos.z)}`;
    } else {
      this.cursorCoordsEl.textContent = 'XYZ: —';
    }

    this.statusSpawnsEl.textContent =
      totalSpawns > 0
        ? `Spawns: ${pinned} balls have a pin${badSpawns > 0 ? ` · ${badSpawns} bad` : ''}`
        : 'Spawns: 0 (auto)';

    this.dirtyBadgeEl.classList.toggle('unsaved', session.dirty);
    this.dirtyBadgeEl.textContent = session.dirty ? '● Unsaved' : 'Saved';
  }

  private syncSpawnListDom(session: EditorSession, withoutPin: readonly number[]): void {
    const parts: string[] = [];
    const statuses: SpawnPinStatus[] = [];

    for (let i = 0; i < session.spawns.length; i++) {
      const pin = session.spawns[i];
      const status = session.validateSpawnPin(pin);
      statuses.push(status);
      parts.push(`${pin.id}:${Math.floor(pin.x)},${Math.round(pin.y)},${Math.floor(pin.z)}:${pin.teamIndex ?? 'a'}:${status}`);
    }

    const sig = `${parts.join('|')}/${withoutPin.join()}`;
    if (sig === this.lastSpawnSignature && this.spawnListEl.children.length > 0) {
      return;
    }
    this.lastSpawnSignature = sig;
    this.spawnListEl.innerHTML = '';

    if (session.spawns.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'editor-spawn-empty';
      empty.textContent = 'None placed (auto-spawns used).';
      this.spawnListEl.appendChild(empty);
      return;
    }

    // On top, where a list long enough to scroll still shows them
    withoutPin.forEach((count, t) => {
      if (count === 0) return;
      const row = document.createElement('div');
      row.className = 'editor-spawn-row editor-spawn-missing';
      row.textContent = `T${t + 1}: ${count} ${count === 1 ? 'ball has' : 'balls have'} no pin`;
      row.title = 'The game picks a spot for a ball without a pin';
      this.spawnListEl.appendChild(row);
    });

    for (let i = 0; i < session.spawns.length; i++) {
      const pin = session.spawns[i];
      const status = statuses[i];
      const badgeInfo = formatSpawnStatusBadge(status);

      const row = document.createElement('div');
      row.className = 'editor-spawn-row';

      const teamTag = document.createElement('span');
      teamTag.className = 'editor-spawn-team';
      if (pin.teamIndex !== null && TEAM_COLORS[pin.teamIndex]) {
        const dot = document.createElement('span');
        dot.className = 'editor-team-dot';
        dot.style.backgroundColor = TEAM_COLORS[pin.teamIndex];
        teamTag.appendChild(dot);
        const label = document.createElement('span');
        label.textContent = `T${pin.teamIndex + 1}`;
        teamTag.appendChild(label);
      } else {
        teamTag.textContent = 'Any';
      }

      const coords = document.createElement('span');
      coords.className = 'editor-spawn-coords';
      coords.textContent = `${Math.floor(pin.x)},${Math.round(pin.y)},${Math.floor(pin.z)}`;

      const statusBadge = document.createElement('span');
      statusBadge.className = `editor-spawn-badge ${badgeInfo.cls}`;
      statusBadge.textContent = badgeInfo.text;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'editor-spawn-remove';
      delBtn.dataset.removeSpawn = pin.id;
      delBtn.textContent = '×';
      delBtn.title = `Remove spawn pin ${pin.id}`;
      bindButtonClick(delBtn, () => this.callbacks.onRemoveSpawn(pin.id));

      row.appendChild(teamTag);
      row.appendChild(coords);
      row.appendChild(statusBadge);
      row.appendChild(delBtn);
      this.spawnListEl.appendChild(row);
    }
  }

  showToast(msg: string, isError = false): void {
    this.clearToastTimer();
    this.toastEl.textContent = msg;
    this.toastEl.classList.toggle('error', isError);
    this.toastEl.style.display = 'inline-flex';
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      this.toastEl.style.display = 'none';
    }, TOAST_DURATION_MS);
  }

  /** In-page modal with one button per choice; removes itself, then reports the choice. */
  askChoice(
    message: string,
    choices: readonly { id: string; label: string; primary?: boolean }[],
    onChoice: (id: string) => void,
  ): void {
    const backdrop = document.createElement('div');
    backdrop.className = 'overlay-backdrop';
    const card = document.createElement('div');
    card.className = 'panel-card modal-card';
    const text = document.createElement('p');
    text.textContent = message;
    card.appendChild(text);
    const actions = document.createElement('div');
    actions.className = 'pause-actions';
    for (const c of choices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = c.primary ? 'btn btn-primary btn-lg' : 'btn btn-lg';
      btn.textContent = c.label;
      btn.addEventListener('click', () => {
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
        onChoice(c.id);
      });
      actions.appendChild(btn);
    }
    card.appendChild(actions);
    backdrop.appendChild(card);
    this.parent.appendChild(backdrop);
  }

  private clearToastTimer(): void {
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  dispose(): void {
    this.clearToastTimer();
    this.open = false;
    this.waterBefore = null;
    this.waterDragging = false;
    if (this.root.parentNode) {
      this.root.parentNode.removeChild(this.root);
    }
  }
}
