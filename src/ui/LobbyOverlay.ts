import {
  MAX_PLAYER_NAME_LEN,
  MAX_TEAM_NAME_LEN,
  ROOM_CODE_LENGTH,
  type RoomStatePayload,
  type RoomConfigPatch,
  type TeamIdentityPatch,
  type RoomTeamSlotConfig,
  type RoomTeamSlotState,
} from '../net/Protocol';
import { UNIT_START_HP } from '../sim/game/Types';
import { GUN_GAME_HINT, GUN_GAME_HP } from '../sim/game/GunGame';
import { describeRules, ruleSetName } from '../sim/game/Rules';
import { RulesControl } from './RulesControl';
import { sanitizeDisplayName } from '../net/DisplayName';
import { getMiniFlagDataUrl } from '../render/FlagCanvas';
import { cleanSkins, type SkinId, type SkinProgress } from '../sim/game/Skins';
import { loadSkinProgress } from '../storage/SkinProgress';
import { buildSkinSelect } from './SkinSelect';
import { ballNames, getNationDef, MAX_BALL_NAME_LEN, ROSTER, setHiddenCustomFlags } from '../sim/game/Roster';
import { MIN_BALLS_PER_TEAM, teamSizeCap } from '../sim/game/TeamRules';
import {
  CROWDED_SMALL_MAP_BALLS,
  GRAVE_LABELS,
  LOSER_LABELS,
  VICTORY_LABELS,
} from './teamIdentityLabels';
import {
  getBoardPreset,
  SEA_LABELS,
  type SeaDepth,
  seaOf,
  type BiomeId,
  type CpuDifficulty,
  type FortTemplateId,
  type GameMode,
  type MapSizeId,
  type NationShape,
  INSIDE_MAP_HINT,
  STRIP_STYLE_GROUPS,
  STRIP_STYLE_LABELS,
  stripBase,
  type SuperWeaponMode,
  GRAVE_STYLES,
  LOSER_SOUNDS,
  VICTORY_SOUNDS,
  type LoserSoundId,
  type VictorySoundId,
} from '../sim/game/Types';
import {
  getCountryShapeDef,
  isCountryMapId,
  resolveCountryMap,
} from '../sim/voxel/CountryShapes';
import { mapFitsMode, type CustomMapMeta } from '../storage/CustomMapStore';
import { loadPlayerName, savePlayerName } from '../storage/PlayerName';
import type { CountryEntry } from '../storage/CountryLibrary';
import type { LibraryItem } from '../net/LibraryApi';
import { assetUrl, type SavedTeam } from '../net/TeamLibraryFormat';
import {
  formatMapSummary,
  MapSelectorControl,
  type MapSelectionChange,
} from './MapSelectorControl';
import { buildTeamLibraryMenu } from './TeamLibraryMenu';
import { flagImg } from './teamMedia';

export interface LobbyOverlayCallbacks {
  onCreateRoom: (playerName: string, serverUrl?: string) => void;
  onJoinRoom: (roomCode: string, playerName: string, serverUrl?: string) => void;
  onLeaveRoom: () => void;
  onUpdateConfig: (patch: RoomConfigPatch) => void;
  onSelectCustomMap: (mapId: string | null) => void;
  onImportCustomMapFile: (rawJson: string) => void;
  onSelectTeam: (teamIndex: number) => void;
  /** Returns whether the message was sent. */
  onUpdateTeamRoster: (patch: Partial<TeamIdentityPatch>) => boolean;
  onPreviewTeamSound?: (kind: 'victory' | 'loser', id: VictorySoundId | LoserSoundId, clipUrl?: string) => void;
  /** Ask the server to copy a saved team into our own slot. */
  onLoadLibraryTeam?: (teamId: string) => void;
  teamLibraryItems?: () => LibraryItem<SavedTeam>[];
  onAddLibraryCountry?: (countryId: string) => void;
  countryLibraryItems?: () => CountryEntry[];
  onShowOthersMediaChange?: (show: boolean) => void;
  onSetReady: (ready: boolean) => void;
  onKickPlayer: (playerId: string) => void;
  onStartMatch: () => void;
  /** What the player has unlocked; the saved progress when left out. */
  skinProgress?: () => SkinProgress;
  onBackToSetup: () => void;
  onReload?: () => void;
}

// unregistered on purpose: resolves to the grey placeholder
const HIDDEN_FLAG_ID = 'c_hidden';
const MIN_TEAMS = 2;
const MAX_TEAMS = 4;
const SEED_DEBOUNCE_MS = 250;
const COPY_RESET_MS = 1500;

const GAME_MODES: ReadonlyArray<{ id: GameMode; label: string }> = [
  { id: 'classic', label: 'Classic Skirmish' },
  { id: 'forts', label: 'Forts Siege' },
  { id: 'side', label: 'Side View' },
];


const FORT_TEMPLATES: ReadonlyArray<{ id: FortTemplateId; label: string }> = [
  { id: 'twin_citadels', label: 'Twin Citadels' },
  { id: 'siege_causeway', label: 'Siege Causeway' },
  { id: 'highland_bastion', label: 'Highland Bastion' },
];
const MAP_SIZE_ORDER: readonly MapSizeId[] = ['small', 'medium', 'large'];

const BIOMES: ReadonlyArray<{ id: BiomeId; label: string }> = [
  { id: 'temperate', label: 'Temperate' },
  { id: 'alpine', label: 'Alpine' },
  { id: 'desert', label: 'Desert' },
  { id: 'volcanic', label: 'Volcanic' },
];

const TURN_TIMERS = [30, 45, 60] as const;
const RETREAT_TIMES = [0, 3, 5, 10] as const;

const SUDDEN_DEATH_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 6, label: '6' },
  { value: 10, label: '10' },
  { value: 15, label: '15' },
  { value: 0, label: 'Off' },
];

const FOG_VISION_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 22, label: 'Tight' },
  { value: 30, label: 'Standard' },
  { value: 40, label: 'Wide' },
];

const SUPER_WEAPON_OPTIONS: ReadonlyArray<{
  value: SuperWeaponMode;
  label: string;
  title: string;
  ariaLabel?: string;
}> = [
  { value: 'crates', label: 'Rare Crates', title: 'Super weapons drop from rare supply crates' },
  { value: 'off', label: 'Off', title: 'Disable super weapons' },
  {
    value: 'sandbox',
    label: 'Sandbox',
    title: 'Start with 1 of each super weapon',
    ariaLabel: 'Sandbox — Start with 1 of each super weapon',
  },
];

const SHAPE_BADGES: Partial<Record<NationShape, string>> = {
  cube: 'CUBE',
  brick: 'BRICK',
  pennant: 'RAWR',
  slab: 'SLAB',
};

const SIZE_SHORT_BADGE: Record<MapSizeId, string> = {
  small: 'S',
  medium: 'M',
  large: 'L',
};

const SEED_WORDS = [
  'clay',
  'plunger',
  'island',
  'voxel',
  'bork',
  'fjord',
  'ridge',
  'mesa',
  'kurwa',
  'potassium',
] as const;

function generateRandomSeed(): string {
  const word = SEED_WORDS[Math.floor(Math.random() * SEED_WORDS.length)];
  const num = Math.floor(1000 + Math.random() * 9000);
  return `${word}-${num}`;
}

function blurTarget(e: Event): void {
  const el = e.currentTarget as HTMLElement | null;
  if (el && typeof el.blur === 'function') {
    el.blur();
  }
}

function safeMiniFlagUrl(nationId: string, skin?: SkinId): string {
  try {
    return getMiniFlagDataUrl(nationId, skin);
  } catch {
    return '';
  }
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

function formatFortTemplateLabel(id: FortTemplateId): string {
  return FORT_TEMPLATES.find((t) => t.id === id)?.label ?? id;
}
function formatBiomeLabel(id: BiomeId): string {
  return BIOMES.find((b) => b.id === id)?.label ?? id;
}

function formatDifficultyLabel(diff: CpuDifficulty): string {
  if (diff === 'easy') return 'Easy';
  if (diff === 'hard') return 'Hard';
  return 'Normal';
}

function encodeSlotController(slot: RoomTeamSlotState): string {
  if (slot.kind === 'human') return 'human';
  return `cpu_${slot.cpuDifficulty}`;
}

function decodeSlotController(value: string): RoomTeamSlotConfig {
  if (value === 'human') return { kind: 'human' };
  if (value === 'cpu_easy') return { kind: 'cpu', cpuDifficulty: 'easy' };
  if (value === 'cpu_hard') return { kind: 'cpu', cpuDifficulty: 'hard' };
  return { kind: 'cpu', cpuDifficulty: 'normal' };
}

function getVisionLabel(radius: number): string {
  const found = FOG_VISION_OPTIONS.find((o) => o.value === radius);
  return found ? found.label : `${radius}m`;
}

function formatSuperWeaponsLabel(mode: SuperWeaponMode): string {
  return SUPER_WEAPON_OPTIONS.find((o) => o.value === mode)?.label ?? 'Rare Crates';
}

function buildInviteUrl(roomCode: string): string {
  if (typeof window !== 'undefined' && window.location) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('join', roomCode);
      return url.toString();
    } catch {
      // Fallback below
    }
  }
  return `?join=${roomCode}`;
}

function writeClipboard(text: string): boolean {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => {
      // Clipboard write may require permission in restricted contexts
    });
    return true;
  }
  return false;
}

function getStartBlockReason(room: RoomStatePayload): string | null {
  if (room.teamSlots.length < MIN_TEAMS || room.teamSlots.length > MAX_TEAMS) {
    return 'Match requires 2 to 4 teams.';
  }

  if (room.configSummary.gameMode === 'forts' && room.customMapSummary !== null) {
    const fortTeamCount = room.customMapSummary.fortTeamCount ?? 0;
    if (fortTeamCount < 2) {
      return 'Add ≥ 2 Keep markers in Level Editor for Forts Siege';
    }
    if (room.teamSlots.length > fortTeamCount) {
      return `This custom Fort map supports up to ${fortTeamCount} teams — remove extra teams or switch to Classic`;
    }
  }

  let connectedHumanCount = 0;
  for (const slot of room.teamSlots) {
    if (slot.kind === 'human') {
      if (slot.playerId === null) {
        return `Team ${slot.teamIndex + 1} is an unclaimed human slot.`;
      }
      const occupant = room.players.find((p) => p.playerId === slot.playerId);
      if (!occupant || !occupant.connected) {
        return `Team ${slot.teamIndex + 1} player is disconnected.`;
      }
      connectedHumanCount++;
      if (occupant.playerId !== room.hostPlayerId && !occupant.ready) {
        return `Waiting for ${occupant.name} to be ready.`;
      }
    }
  }

  for (const p of room.players) {
    if (p.connected && !p.watching && p.teamIndex === null) {
      return `${p.name} has not claimed a team slot yet.`;
    }
  }

  if (connectedHumanCount < 1) {
    return 'At least 1 connected human player is required.';
  }

  return null;
}

export class LobbyOverlay {
  private readonly parent: HTMLElement;
  private readonly callbacks: LobbyOverlayCallbacks;
  private readonly root: HTMLDivElement;
  private rulesControl: RulesControl | null = null;
  private readonly container: HTMLDivElement;
  private readonly mapSelector: MapSelectorControl;

  private open = false;
  private room: RoomStatePayload | null = null;
  private localPlayerId: string | null = null;
  private customMaps: CustomMapMeta[] = [];

  private playerNameDraft = loadPlayerName() ?? 'Commander';
  private joinCodeDraft = '';
  private serverUrlDraft = '';
  private advancedOpen = false;
  private statusText = '';
  private statusIsError = false;
  private statusReload = false;
  private statusWatch: (() => void) | null = null;
  private openPickerTeamIndex: number | null = null;
  private teamNameDraft: { teamIndex: number; serverName: string; draftValue: string; sent?: string } | null = null;
  /** Unsent ball-name edits keyed `${teamIndex}:${ballIndex}`; dropped when the shown nations change. */
  private ballNameDrafts = new Map<string, string>();
  /** The last roster edit sent and not yet echoed (slot rosterSeq < seq): shown instead of the server's roster. */
  private pendingRoster: { teamIndex: number; seq: number; nations: string[]; ballNames: string[]; ballSkins: SkinId[] } | null = null;
  private lastSentSeq = 0;
  private openNamesTeams = new Set<number>();
  private showOthersMedia = true;
  private openLibraryMenuTeam: number | null = null;

  private statusEl: HTMLDivElement | null = null;
  private joinCodeInput: HTMLInputElement | null = null;
  private playerNameInput: HTMLInputElement | null = null;
  private serverUrlInput: HTMLInputElement | null = null;
  private serverUrlRow: HTMLDivElement | null = null;
  private importMapInput: HTMLInputElement | null = null;

  private seedDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private copyTimers: Array<ReturnType<typeof setTimeout>> = [];

  constructor(parent: HTMLElement, callbacks: LobbyOverlayCallbacks) {
    this.parent = parent;
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'lobby-overlay';
    this.root.style.display = 'none';

    this.container = document.createElement('div');
    this.container.className = 'panel-card lobby-container';
    this.root.appendChild(this.container);

    this.mapSelector = new MapSelectorControl({
      allowTeamCountries: true,
      getTeamCount: () => this.room?.teamSlots.length ?? MIN_TEAMS,
      onChange: (change) => this.handleHostMapChange(change),
    });

    this.parent.appendChild(this.root);
    this.render();
  }

  show(prefillJoinCode?: string | null): void {
    this.open = true;
    if (prefillJoinCode && prefillJoinCode.trim()) {
      this.joinCodeDraft = prefillJoinCode.trim().toUpperCase().slice(0, ROOM_CODE_LENGTH);
      if (this.joinCodeInput) {
        this.joinCodeInput.value = this.joinCodeDraft;
      }
    }
    this.root.style.display = 'flex';
  }

  hide(): void {
    this.open = false;
    this.clearTimers();
    this.root.style.display = 'none';
  }

  isOpen(): boolean {
    return this.open;
  }

  setConnectionStatus(text: string, isError = false, reload = false): void {
    this.statusText = text;
    this.statusIsError = isError;
    this.statusReload = reload;
    this.statusWatch = null;
    this.syncStatusElement();
  }

  /** A join refused because the match has started: say so, and offer to watch it instead. */
  offerWatch(message: string, watch: () => void): void {
    this.setConnectionStatus(message, true);
    this.statusWatch = watch;
    this.syncStatusElement();
  }

  setCustomMaps(maps: readonly CustomMapMeta[]): void {
    this.customMaps = [...maps];
    if (this.room !== null) {
      this.render();
    }
  }

  setShowOthersMedia(show: boolean): void {
    this.showOthersMedia = show;
    if (this.room?.status === 'LOBBY') this.syncHiddenFlags();
    if (this.room !== null) this.render();
  }

  /** Custom flags used only by other teams are hidden while "show others' media" is off. */
  private syncHiddenFlags(): void {
    const slots = this.room?.teamSlots ?? [];
    const own = (s: RoomTeamSlotState) => this.localPlayerId !== null && s.playerId === this.localPlayerId;
    const mine = new Set(slots.filter(own).flatMap((s) => s.nations));
    setHiddenCustomFlags(
      this.showOthersMedia ? [] : slots.filter((s) => !own(s)).flatMap((s) => s.nations).filter((id) => !mine.has(id)),
    );
  }

  /** Saved teams arrived: redraw so the Load button appears. */
  refreshTeamLibrary(): void {
    if (this.room !== null) this.render();
  }

  syncRoomState(room: RoomStatePayload | null, localPlayerId: string | null): void {
    const prevWasRoom = this.room !== null;
    const prevNations = this.room?.teamSlots.map((s) => this.shownSlot(s.teamIndex)?.nations);
    this.room = room;
    this.localPlayerId = localPlayerId;
    // The pending edit goes once the server has applied it, or once it can no longer apply.
    const p = this.pendingRoster;
    const ps = p ? room?.teamSlots[p.teamIndex] : undefined;
    if (p && !(room?.status === 'LOBBY' && ps && ps.playerId === localPlayerId && (ps.rosterSeq ?? 0) < p.seq)) {
      this.pendingRoster = null;
    }
    // Outside the lobby, match_init owns the hidden set (a leaver's slot reset must not reveal flags).
    if (room?.status === 'LOBBY') this.syncHiddenFlags();

    if (room === null) {
      this.openPickerTeamIndex = null;
      this.teamNameDraft = null;
      this.ballNameDrafts.clear();
      this.openNamesTeams.clear();
      this.clearSeedDebounce();
      if (prevWasRoom) {
        this.render();
      }
      return;
    }

    const cfg = room.configSummary;
    const resolvedTeamCountries = resolveCountryMap(
      { layout: 'islands', countries: [], useTeamCountries: true },
      room.teamSlots,
      cfg.seed,
    ).countries;
    const isHost = localPlayerId !== null && localPlayerId === room.hostPlayerId;
    this.mapSelector.setState(cfg.preset, cfg.countryMap, resolvedTeamCountries);
    this.mapSelector.setDisabled(room.customMapSummary !== null || !isHost);

    if (this.teamNameDraft !== null) {
      const draftedSlot = room.teamSlots[this.teamNameDraft.teamIndex];
      if (
        !draftedSlot ||
        draftedSlot.playerId === null ||
        draftedSlot.playerId !== localPlayerId ||
        draftedSlot.name !== this.teamNameDraft.serverName
      ) {
        this.teamNameDraft = null;
      }
    }

    if (room.status !== 'LOBBY') {
      // Unsent drafts would otherwise reappear as if saved after the match.
      this.teamNameDraft = null;
      this.ballNameDrafts.clear();
    }

    for (const [key, draft] of [...this.ballNameDrafts]) {
      const [t, j] = key.split(':').map(Number);
      const slot = this.shownSlot(t);
      if (
        !slot ||
        slot.playerId !== localPlayerId ||
        JSON.stringify(slot.nations) !== JSON.stringify(prevNations?.[t]) ||
        // Keep in step with editRoster's normalisation: drop once the shown roster has caught up.
        (slot.ballNames[j] ?? '') === draft.trim().slice(0, MAX_BALL_NAME_LEN).trim()
      ) {
        this.ballNameDrafts.delete(key);
      }
    }

    if (this.openPickerTeamIndex !== null) {
      const slot = room.teamSlots[this.openPickerTeamIndex];
      if (!slot || slot.playerId === null || slot.playerId !== localPlayerId) {
        this.openPickerTeamIndex = null;
      }
    }

    this.render();
  }

  /** Show the server's roster again: an edit may have been refused, or the connection dropped. */
  dropPendingRoster(): void {
    const p = this.pendingRoster;
    if (!p) return;
    this.pendingRoster = null;
    this.clearBallNameDrafts(p.teamIndex);
    this.render();
  }

  private clearBallNameDrafts(teamIndex: number): void {
    for (const key of [...this.ballNameDrafts.keys()]) {
      if (key.startsWith(`${teamIndex}:`)) this.ballNameDrafts.delete(key);
    }
  }

  dispose(): void {
    this.open = false;
    this.clearTimers();
    if (this.root.parentNode) {
      this.root.parentNode.removeChild(this.root);
    }
  }

  private clearSeedDebounce(): void {
    if (this.seedDebounceTimer !== null) {
      clearTimeout(this.seedDebounceTimer);
      this.seedDebounceTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearSeedDebounce();
    for (const timer of this.copyTimers) {
      clearTimeout(timer);
    }
    this.copyTimers = [];
  }

  private syncStatusElement(): void {
    if (!this.statusEl) return;
    this.statusEl.textContent = this.statusText;
    this.statusEl.classList.toggle('error', this.statusIsError);
    if (this.room === null) {
      this.statusEl.style.display = this.statusText ? 'block' : 'none';
    } else {
      this.statusEl.style.display = 'inline-flex';
      if (!this.statusText) {
        this.statusEl.textContent = 'Connected';
      }
    }
    if (this.statusReload) {
      const reload = document.createElement('button');
      reload.type = 'button';
      reload.className = 'btn btn-sm lobby-status-reload';
      reload.textContent = 'Reload';
      reload.setAttribute('aria-label', 'Reload the page');
      reload.addEventListener('click', () => this.callbacks.onReload?.());
      this.statusEl.appendChild(reload);
    }
    const watch = this.statusWatch;
    if (watch) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-sm lobby-status-watch';
      button.textContent = 'Watch instead';
      button.addEventListener('click', () => watch());
      this.statusEl.appendChild(button);
    }
  }

  private render(): void {
    const active = (document as { activeElement?: unknown }).activeElement as
      | (HTMLElement & Partial<HTMLInputElement>)
      | null
      | undefined;
    const focused = active?.dataset?.focusKey
      ? { key: active.dataset.focusKey, start: active.selectionStart ?? null, end: active.selectionEnd ?? null }
      : null;
    this.clearTimers();
    this.container.textContent = '';
    this.statusEl = null;
    this.joinCodeInput = null;
    this.playerNameInput = null;
    this.serverUrlInput = null;
    this.serverUrlRow = null;
    this.importMapInput = null;

    if (this.room === null) {
      this.renderEntryView();
    } else {
      this.renderRoomView(this.room);
    }
    this.syncStatusElement();
    if (focused) {
      const el = this.root.querySelector(`[data-focus-key="${focused.key}"]`) as HTMLInputElement | null;
      if (el) {
        try {
          el.focus();
          if (el.tagName === 'INPUT' && focused.start !== null && focused.end !== null) el.setSelectionRange(focused.start, focused.end);
        } catch {
          // non-text input or detached: focus is best effort
        }
      }
    }
  }

  /** Ball names as the player currently sees them: unsent drafts over the shown roster's values. */
  private effectiveBallNames(slot: RoomTeamSlotState): string[] {
    return slot.nations.map(
      (_, i) => this.ballNameDrafts.get(`${slot.teamIndex}:${i}`) ?? slot.ballNames[i] ?? '',
    );
  }

  /** A team's roster as shown now: the pending edit, if it is this team's, over the server's slot. */
  private shownSlot(teamIndex: number): RoomTeamSlotState | undefined {
    const slot = this.room?.teamSlots[teamIndex];
    const p = this.pendingRoster;
    return slot && p?.teamIndex === teamIndex
      ? { ...slot, nations: p.nations, ballNames: p.ballNames, ballSkins: p.ballSkins }
      : slot;
  }

  /**
   * A roster edit (pick, chip remove, ball-name or skin change), applied to the roster shown at the moment of the edit so
   * edits inside one round trip build on each other. The patch is complete on its own (nations, plus names aligned
   * to them) and carries a seq; the sent roster stays shown until the server echoes that seq as rosterSeq.
   * `edit` returns null to send nothing.
   */
  private editRoster(
    teamIndex: number,
    edit: (nations: string[], names: string[], skins: SkinId[]) => [string[], string[], SkinId[]?] | null,
  ): boolean {
    const shown = this.shownSlot(teamIndex);
    const skins = shown?.nations.map((_, i): SkinId => shown.ballSkins?.[i] ?? 'classic');
    const next = shown && skins && edit(shown.nations, this.effectiveBallNames(shown), skins);
    if (!shown || !next) return false;
    const [nations, names, nextSkins = skins] = next;
    const ballSkins = cleanSkins(nextSkins, nations.length);
    const ballNames = nations.map((_, i) => (names[i] ?? '').trim().slice(0, MAX_BALL_NAME_LEN));
    const seq = Math.max(this.lastSentSeq, shown.rosterSeq ?? 0) + 1;
    // A patch with nations and no skins means all classic, so that case sends none.
    if (!this.callbacks.onUpdateTeamRoster({ nations, ballNames, ...(ballSkins.length > 0 && { ballSkins }), seq })) return false;
    this.lastSentSeq = seq;
    this.pendingRoster = { teamIndex, seq, nations, ballNames, ballSkins };
    this.clearBallNameDrafts(teamIndex);
    return true;
  }

  private getEffectiveServerUrl(): string | undefined {
    const trimmed = this.serverUrlDraft.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  private getEffectivePlayerName(): string {
    const trimmed = this.playerNameDraft.trim();
    return trimmed.length > 0 ? trimmed : 'Commander';
  }

  private renderEntryView(): void {
    // Pinned Header
    const header = document.createElement('div');
    header.className = 'setup-header lobby-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'setup-title-wrap';

    const title = document.createElement('h1');
    title.className = 'setup-title hud-outline';
    title.textContent = 'Online Multiplayer';

    const subtitle = document.createElement('div');
    subtitle.className = 'setup-subtitle';
    subtitle.textContent = 'Host a private room or join friends with a 6-character code';

    titleWrap.appendChild(title);
    titleWrap.appendChild(subtitle);

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn lobby-back-btn';
    backBtn.textContent = '← Back to Setup';
    backBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.callbacks.onBackToSetup();
    });

    header.appendChild(titleWrap);
    header.appendChild(backBtn);
    this.container.appendChild(header);

    // Scrollable Body
    const body = document.createElement('div');
    body.className = 'lobby-entry-body';

    // Player Name
    const nameField = document.createElement('div');
    nameField.className = 'setup-field lobby-name-field';
    const nameLabel = document.createElement('label');
    nameLabel.className = 'setup-label';
    nameLabel.textContent = 'Player Name';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'setup-input lobby-player-name-input';
    nameInput.maxLength = MAX_PLAYER_NAME_LEN;
    nameInput.value = this.playerNameDraft;
    nameInput.placeholder = 'Commander';
    nameInput.setAttribute('data-testid', 'lobby-player-name-input');
    nameInput.setAttribute('aria-label', 'Player Name');
    nameInput.addEventListener('input', () => {
      this.playerNameDraft = nameInput.value;
      savePlayerName(nameInput.value);
    });
    this.playerNameInput = nameInput;

    nameField.appendChild(nameLabel);
    nameField.appendChild(nameInput);
    body.appendChild(nameField);

    // Two side-by-side cards
    const entryGrid = document.createElement('div');
    entryGrid.className = 'lobby-entry-grid';

    // Card 1: Host a Match
    const hostCard = document.createElement('section');
    hostCard.className = 'setup-section lobby-entry-card';

    const hostTitle = document.createElement('h2');
    hostTitle.className = 'setup-section-title';
    hostTitle.textContent = 'Host a Match';

    const hostDesc = document.createElement('p');
    hostDesc.className = 'lobby-card-desc';
    hostDesc.textContent =
      'Create a private lobby, customize map rules & teams, and share the 6-char room code.';

    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.className = 'btn btn-primary lobby-create-btn';
    createBtn.textContent = 'Create Room';
    createBtn.setAttribute('data-testid', 'lobby-create-btn');
    createBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (this.playerNameInput) this.playerNameDraft = this.playerNameInput.value;
      if (this.serverUrlInput) this.serverUrlDraft = this.serverUrlInput.value;
      this.callbacks.onCreateRoom(this.getEffectivePlayerName(), this.getEffectiveServerUrl());
    });

    hostCard.appendChild(hostTitle);
    hostCard.appendChild(hostDesc);
    hostCard.appendChild(createBtn);

    // Card 2: Join by Room Code
    const joinCard = document.createElement('section');
    joinCard.className = 'setup-section lobby-entry-card';

    const joinTitle = document.createElement('h2');
    joinTitle.className = 'setup-section-title';
    joinTitle.textContent = 'Join by Room Code';

    const joinDesc = document.createElement('p');
    joinDesc.className = 'lobby-card-desc';
    joinDesc.textContent = 'Enter the 6-character code shared by the room host.';

    const joinRow = document.createElement('div');
    joinRow.className = 'lobby-join-row';

    const codeInput = document.createElement('input');
    codeInput.type = 'text';
    codeInput.className = 'setup-input lobby-code-input';
    codeInput.maxLength = ROOM_CODE_LENGTH;
    codeInput.value = this.joinCodeDraft;
    codeInput.placeholder = 'K7M4QX';
    codeInput.setAttribute('data-testid', 'lobby-join-code-input');
    codeInput.setAttribute('aria-label', 'Room Code');
    codeInput.addEventListener('input', () => {
      const upper = codeInput.value.toUpperCase();
      codeInput.value = upper;
      this.joinCodeDraft = upper;
    });
    this.joinCodeInput = codeInput;

    const joinBtn = document.createElement('button');
    joinBtn.type = 'button';
    joinBtn.className = 'btn lobby-join-btn';
    joinBtn.textContent = 'Join Room';
    joinBtn.setAttribute('data-testid', 'lobby-join-btn');
    joinBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (this.playerNameInput) this.playerNameDraft = this.playerNameInput.value;
      if (this.joinCodeInput) this.joinCodeDraft = this.joinCodeInput.value;
      if (this.serverUrlInput) this.serverUrlDraft = this.serverUrlInput.value;

      const code = this.joinCodeDraft.trim().toUpperCase();
      if (!code) {
        this.setConnectionStatus('Enter a 6-character room code.', true);
        return;
      }
      this.callbacks.onJoinRoom(code, this.getEffectivePlayerName(), this.getEffectiveServerUrl());
    });

    joinRow.appendChild(codeInput);
    joinRow.appendChild(joinBtn);
    joinCard.appendChild(joinTitle);
    joinCard.appendChild(joinDesc);
    joinCard.appendChild(joinRow);

    entryGrid.appendChild(hostCard);
    entryGrid.appendChild(joinCard);
    body.appendChild(entryGrid);

    // Collapsible Advanced: Custom Server URL
    const advWrap = document.createElement('div');
    advWrap.className = 'lobby-advanced-wrap';

    const advToggle = document.createElement('button');
    advToggle.type = 'button';
    advToggle.className = 'btn btn-sm lobby-adv-toggle';
    advToggle.textContent = this.advancedOpen
      ? '▾ Advanced: Custom Server URL'
      : '▸ Advanced: Custom Server URL';

    const serverRow = document.createElement('div');
    serverRow.className = 'lobby-server-url-row';
    serverRow.style.display = this.advancedOpen ? 'flex' : 'none';
    this.serverUrlRow = serverRow;

    const urlInput = document.createElement('input');
    urlInput.type = 'text';
    urlInput.className = 'setup-input lobby-server-url-input';
    urlInput.value = this.serverUrlDraft;
    urlInput.placeholder = 'Default (same host /ws)';
    urlInput.setAttribute('data-testid', 'lobby-server-url-input');
    urlInput.setAttribute('aria-label', 'Custom Server URL');
    urlInput.addEventListener('input', () => {
      this.serverUrlDraft = urlInput.value;
    });
    this.serverUrlInput = urlInput;

    advToggle.addEventListener('click', (e) => {
      blurTarget(e);
      this.advancedOpen = !this.advancedOpen;
      advToggle.textContent = this.advancedOpen
        ? '▾ Advanced: Custom Server URL'
        : '▸ Advanced: Custom Server URL';
      if (this.serverUrlRow) {
        this.serverUrlRow.style.display = this.advancedOpen ? 'flex' : 'none';
      }
    });

    serverRow.appendChild(urlInput);
    advWrap.appendChild(advToggle);
    advWrap.appendChild(serverRow);
    body.appendChild(advWrap);

    // Status / Error Banner
    const status = document.createElement('div');
    status.className = 'lobby-status';
    status.setAttribute('role', 'status');
    this.statusEl = status;
    body.appendChild(status);

    this.container.appendChild(body);
  }

  private renderRoomView(room: RoomStatePayload): void {
    const isHost = this.localPlayerId !== null && this.localPlayerId === room.hostPlayerId;
    const localPlayer =
      this.localPlayerId !== null
        ? (room.players.find((p) => p.playerId === this.localPlayerId) ?? null)
        : null;

    // Pinned Top Bar
    const header = document.createElement('div');
    header.className = 'setup-header lobby-header';

    const roomBarLeft = document.createElement('div');
    roomBarLeft.className = 'lobby-room-bar-left';

    const roomCodeEl = document.createElement('div');
    roomCodeEl.className = 'lobby-room-code hud-outline';
    roomCodeEl.textContent = `ROOM: ${room.roomCode}`;
    roomCodeEl.setAttribute('data-testid', 'lobby-room-code');

    const copyCodeBtn = document.createElement('button');
    copyCodeBtn.type = 'button';
    copyCodeBtn.className = 'btn btn-sm';
    copyCodeBtn.textContent = 'Copy Code';
    copyCodeBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (writeClipboard(room.roomCode)) {
        copyCodeBtn.textContent = 'Copied!';
        const timer = setTimeout(() => {
          copyCodeBtn.textContent = 'Copy Code';
        }, COPY_RESET_MS);
        this.copyTimers.push(timer);
      }
    });

    const copyLinkBtn = document.createElement('button');
    copyLinkBtn.type = 'button';
    copyLinkBtn.className = 'btn btn-sm';
    copyLinkBtn.textContent = 'Copy Invite Link';
    copyLinkBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (writeClipboard(buildInviteUrl(room.roomCode))) {
        copyLinkBtn.textContent = 'Copied!';
        const timer = setTimeout(() => {
          copyLinkBtn.textContent = 'Copy Invite Link';
        }, COPY_RESET_MS);
        this.copyTimers.push(timer);
      }
    });

    const statusPill = document.createElement('div');
    statusPill.className = 'lobby-status lobby-status-pill';
    statusPill.setAttribute('role', 'status');
    this.statusEl = statusPill;

    roomBarLeft.appendChild(roomCodeEl);
    roomBarLeft.appendChild(copyCodeBtn);
    roomBarLeft.appendChild(copyLinkBtn);
    roomBarLeft.appendChild(statusPill);

    const showOthersLabel = document.createElement('label');
    showOthersLabel.className = 'lobby-show-others';
    const showOthersBox = document.createElement('input');
    showOthersBox.type = 'checkbox';
    showOthersBox.checked = this.showOthersMedia;
    showOthersBox.dataset.focusKey = 'show-others';
    showOthersBox.setAttribute('aria-label', "Show other players' pictures and sounds");
    showOthersBox.addEventListener('change', () => {
      this.callbacks.onShowOthersMediaChange?.(showOthersBox.checked);
    });
    const showOthersText = document.createElement('span');
    showOthersText.textContent = "Show other players' pictures and sounds";
    showOthersLabel.appendChild(showOthersBox);
    showOthersLabel.appendChild(showOthersText);
    roomBarLeft.appendChild(showOthersLabel);

    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'btn lobby-leave-btn';
    leaveBtn.textContent = 'Leave Room';
    leaveBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.callbacks.onLeaveRoom();
    });

    header.appendChild(roomBarLeft);
    header.appendChild(leaveBtn);
    this.container.appendChild(header);

    // Scrollable 2-Column Grid
    const grid = document.createElement('div');
    grid.className = 'setup-grid lobby-room-grid';

    grid.appendChild(isHost ? this.buildHostMapRulesSection(room) : this.buildGuestMapRulesSection(room));
    grid.appendChild(this.buildTeamSlotsSection(room, isHost));

    this.container.appendChild(grid);

    // Pinned Footer
    const footer = document.createElement('div');
    footer.className = 'setup-footer lobby-footer';

    const footerHint = document.createElement('div');
    footerHint.className = 'setup-footer-hint lobby-footer-hint';

    if (isHost) {
      const blockReason = getStartBlockReason(room);
      footerHint.textContent = blockReason ?? 'All players ready — launch when ready!';

      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'btn btn-primary setup-start-btn lobby-start-btn';
      startBtn.textContent = 'Start Match';
      startBtn.disabled = blockReason !== null;
      startBtn.setAttribute('data-testid', 'lobby-start-btn');
      startBtn.addEventListener('click', (e) => {
        blurTarget(e);
        this.callbacks.onStartMatch();
      });

      footer.appendChild(footerHint);
      footer.appendChild(startBtn);
    } else {
      const isReady = Boolean(localPlayer?.ready);
      footerHint.textContent = isReady
        ? 'Ready! Waiting for Host to start the match.'
        : 'Claim a slot, edit your roster, and click Ready.';

      const readyBtn = document.createElement('button');
      readyBtn.type = 'button';
      readyBtn.className = isReady
        ? 'btn setup-start-btn lobby-ready-btn active'
        : 'btn btn-primary setup-start-btn lobby-ready-btn';
      readyBtn.textContent = isReady ? 'Not Ready' : 'Ready';
      readyBtn.setAttribute('data-testid', 'lobby-ready-btn');
      readyBtn.addEventListener('click', (e) => {
        blurTarget(e);
        this.callbacks.onSetReady(!isReady);
      });

      footer.appendChild(footerHint);
      footer.appendChild(readyBtn);
    }

    this.container.appendChild(footer);
  }

  private buildHostMapRulesSection(room: RoomStatePayload): HTMLElement {
    const section = document.createElement('section');
    section.className = 'setup-section';

    const head = document.createElement('div');
    head.className = 'setup-section-head';
    const heading = document.createElement('h2');
    heading.className = 'setup-section-title';
    heading.textContent = 'Map & Rules';
    head.appendChild(heading);
    section.appendChild(head);

    const cfg = room.configSummary;
    const isCustom = room.customMapSummary !== null;
    const customFortCount = room.customMapSummary?.fortTeamCount ?? 0;
    const isForts = cfg.gameMode === 'forts';
    const isSide = cfg.gameMode === 'side';
    const isFortCustom = isForts && isCustom && customFortCount >= 2;

    // Game Mode selector (Classic Skirmish vs Forts Siege)
    const modeField = document.createElement('div');
    modeField.className = 'setup-field';
    const modeLabel = document.createElement('span');
    modeLabel.className = 'setup-label';
    modeLabel.textContent = 'Game Mode';
    const modeGroup = document.createElement('div');
    modeGroup.className = 'pill-group';
    for (const item of GAME_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = item.label;
      btn.dataset.gameMode = item.id;
      btn.classList.toggle('active', cfg.gameMode === item.id);
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (cfg.gameMode === item.id) return;
        if (item.id === 'forts' && !(isCustom && customFortCount >= 2) && cfg.mapSize === 'small') {
          this.callbacks.onUpdateConfig({ gameMode: 'forts', mapSize: 'medium' });
        } else {
          this.callbacks.onUpdateConfig({ gameMode: item.id });
        }
      });
      modeGroup.appendChild(btn);
    }
    modeField.appendChild(modeLabel);
    modeField.appendChild(modeGroup);
    section.appendChild(modeField);

    // Custom Maps selector + Import .cbmap
    const customField = document.createElement('div');
    customField.className = 'setup-field setup-custom-maps';

    const customHead = document.createElement('div');
    customHead.className = 'custom-maps-head';

    const customLabel = document.createElement('span');
    customLabel.className = 'setup-label';
    customLabel.textContent = 'Map Source';

    const importInput = document.createElement('input');
    importInput.type = 'file';
    importInput.accept = '.cbmap,.json,application/json';
    importInput.style.display = 'none';
    importInput.addEventListener('change', () => {
      const files = importInput.files;
      const file = files && files.length > 0 ? files[0] : null;
      if (file) {
        readFileText(
          file,
          (rawJson) => {
            this.callbacks.onImportCustomMapFile(rawJson);
          },
          () => {
            this.setConnectionStatus('Failed to read .cbmap file.', true);
          },
        );
      }
      importInput.value = '';
    });
    this.importMapInput = importInput;

    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'btn btn-sm setup-import-map-btn';
    importBtn.textContent = 'Import .cbmap';
    importBtn.addEventListener('click', (e) => {
      blurTarget(e);
      this.importMapInput?.click();
    });

    customHead.appendChild(customLabel);
    customHead.appendChild(importBtn);
    customHead.appendChild(importInput);
    customField.appendChild(customHead);

    const mapsList = document.createElement('div');
    mapsList.className = 'custom-maps-list';

    const procBtn = document.createElement('button');
    procBtn.type = 'button';
    procBtn.className = 'pill-btn custom-map-procedural-btn';
    procBtn.dataset.customMap = 'procedural';
    procBtn.textContent = isSide ? 'Generated strip' : 'Procedural';
    procBtn.classList.toggle('active', !isCustom);
    procBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (!isCustom) return;
      this.callbacks.onSelectCustomMap(null);
    });
    mapsList.appendChild(procBtn);

    for (const map of this.customMaps.filter((m) => mapFitsMode(m, cfg.gameMode))) {
      const isSelected =
        room.customMapSummary !== null &&
        room.customMapSummary.name === map.name &&
        room.customMapSummary.mapSize === map.mapSize &&
        room.customMapSummary.biome === map.biome;

      const mapBtn = document.createElement('button');
      mapBtn.type = 'button';
      mapBtn.className = 'pill-btn lobby-custom-map-btn';
      mapBtn.classList.toggle('active', isSelected);
      mapBtn.dataset.customMapId = map.id;
      mapBtn.title = `${map.name} (${getBoardPreset(map.view, map.mapSize).label} · ${formatBiomeLabel(map.biome)})`;
      if (map.view === 'side') mapBtn.title += ' · Side View';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'custom-map-name';
      nameSpan.textContent = map.name;

      const sizeSpan = document.createElement('span');
      sizeSpan.className = 'custom-map-size-tag';
      sizeSpan.textContent = SIZE_SHORT_BADGE[map.mapSize];

      mapBtn.appendChild(nameSpan);
      mapBtn.appendChild(sizeSpan);
      if ((map.fortTeamCount ?? 0) >= 2) {
        const fortsBadge = document.createElement('span');
        fortsBadge.className = 'custom-map-forts-badge';
        fortsBadge.textContent = `🏰 FORTS (${map.fortTeamCount}T)`;
        mapBtn.appendChild(fortsBadge);
        mapBtn.title += ` · Forts (${map.fortTeamCount}T)`;
      }
      if (map.savedBy) {
        const bySpan = document.createElement('span');
        bySpan.className = 'custom-map-by';
        bySpan.textContent = `by ${map.savedBy}`;
        mapBtn.appendChild(bySpan);
        mapBtn.title += ` · saved by ${map.savedBy}`;
      }
      mapBtn.addEventListener('click', (e) => {
        blurTarget(e);
        this.callbacks.onSelectCustomMap(map.id);
      });
      mapsList.appendChild(mapBtn);
    }

    customField.appendChild(mapsList);

    if (isForts && !isFortCustom) {
      const fortsNote = document.createElement('div');
      fortsNote.className = 'setup-forts-custom-note';
      fortsNote.textContent = 'Add ≥ 2 Keep markers in Level Editor for Forts Siege';
      customField.appendChild(fortsNote);
    }

    if (room.customMapSummary !== null) {
      const badge = document.createElement('div');
      badge.className = 'lobby-custom-map-badge';
      badge.setAttribute('data-testid', 'lobby-custom-map-badge');
      const labelSpan = document.createElement('span');
      labelSpan.textContent = `Custom Map: ${room.customMapSummary.name} (${getBoardPreset(room.customMapSummary.view, room.customMapSummary.mapSize).label} · ${formatBiomeLabel(room.customMapSummary.biome)})`;
      badge.appendChild(labelSpan);
      if (customFortCount >= 2) {
        const fortsBadge = document.createElement('span');
        fortsBadge.className = 'custom-map-forts-badge';
        fortsBadge.textContent = `🏰 FORTS (${customFortCount}T)`;
        badge.appendChild(fortsBadge);
      }
      customField.appendChild(badge);
    }

    section.appendChild(customField);

    // Procedural fields
    const procFields = document.createElement('div');
    procFields.className = 'setup-procedural-fields';
    procFields.classList.toggle('procedural-disabled', isCustom);

    // Fort Template (Forts Siege) or Terrain & Country Map Selector (Classic)
    if (isSide) {
      const styleField = document.createElement('div');
      styleField.className = 'setup-field';
      for (const { title, ids } of STRIP_STYLE_GROUPS) {
        const label = document.createElement('span');
        label.className = 'setup-label';
        label.textContent = title;
        const group = document.createElement('div');
        group.className = 'pill-group';
        for (const id of ids) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'pill-btn';
          btn.textContent = STRIP_STYLE_LABELS[id];
          btn.dataset.stripStyle = id;
          btn.classList.toggle('active', cfg.stripStyle === id);
          btn.addEventListener('click', (e) => {
            blurTarget(e);
            if (cfg.stripStyle === id) return;
            this.callbacks.onUpdateConfig({ stripStyle: id });
          });
          group.appendChild(btn);
        }
        styleField.appendChild(label);
        styleField.appendChild(group);
      }
      if (stripBase(cfg.stripStyle) === 'grotto') {
        const note = document.createElement('div');
        note.className = 'setup-forts-custom-note';
        note.textContent = INSIDE_MAP_HINT;
        styleField.appendChild(note);
      }
      procFields.appendChild(styleField);
    } else if (isForts) {
      const fortField = document.createElement('div');
      fortField.className = 'setup-field';
      const fortLabel = document.createElement('span');
      fortLabel.className = 'setup-label';
      fortLabel.textContent = 'Fort Template';
      const fortGroup = document.createElement('div');
      fortGroup.className = 'pill-group';
      for (const item of FORT_TEMPLATES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pill-btn';
        btn.textContent = item.label;
        btn.dataset.fortTemplate = item.id;
        btn.classList.toggle('active', cfg.fortTemplate === item.id);
        btn.disabled = isCustom;
        btn.addEventListener('click', (e) => {
          blurTarget(e);
          if (isCustom || cfg.fortTemplate === item.id) return;
          this.callbacks.onUpdateConfig({ fortTemplate: item.id });
        });
        fortGroup.appendChild(btn);
      }
      fortField.appendChild(fortLabel);
      fortField.appendChild(fortGroup);
      procFields.appendChild(fortField);
    } else {
      const presetField = document.createElement('div');
      presetField.className = 'setup-field';
      const presetLabel = document.createElement('span');
      presetLabel.className = 'setup-label';
      presetLabel.textContent = 'Terrain & Countries';
      presetField.appendChild(presetLabel);
      presetField.appendChild(this.mapSelector.root);
      procFields.appendChild(presetField);
    }

    // Rope anchors
    const ropeField = document.createElement('div');
    ropeField.className = 'setup-field';
    const ropeLabel = document.createElement('span');
    ropeLabel.className = 'setup-label';
    ropeLabel.textContent = 'Rope Anchors';
    const ropeGroup = document.createElement('div');
    ropeGroup.className = 'pill-group';
    for (const on of [false, true]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = on ? 'Everywhere' : 'Off';
      btn.dataset.ropeAnchors = on ? 'everywhere' : 'off';
      btn.classList.toggle('active', cfg.ropeAnchors === on);
      btn.disabled = isCustom; // a saved map plays as drawn
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (isCustom || cfg.ropeAnchors === on) return;
        this.callbacks.onUpdateConfig({ ropeAnchors: on });
      });
      ropeGroup.appendChild(btn);
    }
    ropeField.appendChild(ropeLabel);
    ropeField.appendChild(ropeGroup);
    procFields.appendChild(ropeField);

    // Sea
    const seaField = document.createElement('div');
    seaField.className = 'setup-field';
    const seaLabel = document.createElement('span');
    seaLabel.className = 'setup-label';
    seaLabel.textContent = 'Sea';
    const seaGroup = document.createElement('div');
    seaGroup.className = 'pill-group';
    const lagoon = isSide && stripBase(cfg.stripStyle) === 'lagoon'; // always deep
    for (const sea of Object.keys(SEA_LABELS) as SeaDepth[]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = SEA_LABELS[sea];
      btn.dataset.sea = sea;
      btn.classList.toggle('active', (lagoon ? 'deep' : cfg.sea) === sea);
      btn.disabled = isCustom || lagoon;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (isCustom || lagoon || cfg.sea === sea) return;
        this.callbacks.onUpdateConfig({ sea });
      });
      seaGroup.appendChild(btn);
    }
    seaField.appendChild(seaLabel);
    seaField.appendChild(seaGroup);
    procFields.appendChild(seaField);

    // Map Size
    const mapSizeField = document.createElement('div');
    mapSizeField.className = 'setup-field';
    const mapSizeLabel = document.createElement('span');
    mapSizeLabel.className = 'setup-label';
    mapSizeLabel.textContent = 'Map Size';
    const mapSizeGroup = document.createElement('div');
    mapSizeGroup.className = 'pill-group';
    for (const id of MAP_SIZE_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = getBoardPreset(cfg.gameMode, id).label;
      btn.dataset.mapSize = id;
      btn.classList.toggle('active', cfg.mapSize === id);
      btn.disabled = isCustom;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (isCustom || cfg.mapSize === id) return;
        this.callbacks.onUpdateConfig({ mapSize: id });
      });
      mapSizeGroup.appendChild(btn);
    }
    mapSizeField.appendChild(mapSizeLabel);
    mapSizeField.appendChild(mapSizeGroup);
    procFields.appendChild(mapSizeField);

    // Biome
    const biomeField = document.createElement('div');
    biomeField.className = 'setup-field';
    const biomeLabel = document.createElement('span');
    biomeLabel.className = 'setup-label';
    biomeLabel.textContent = 'Biome';
    const biomeGroup = document.createElement('div');
    biomeGroup.className = 'pill-group';
    for (const item of BIOMES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = item.label;
      btn.dataset.biome = item.id;
      btn.classList.toggle('active', cfg.biome === item.id);
      btn.disabled = isCustom;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (isCustom || cfg.biome === item.id) return;
        this.callbacks.onUpdateConfig({ biome: item.id });
      });
      biomeGroup.appendChild(btn);
    }
    biomeField.appendChild(biomeLabel);
    biomeField.appendChild(biomeGroup);
    procFields.appendChild(biomeField);

    // Seed
    const seedField = document.createElement('div');
    seedField.className = 'setup-field';
    const seedLabel = document.createElement('label');
    seedLabel.className = 'setup-label';
    seedLabel.textContent = 'Island Seed';
    const seedRow = document.createElement('div');
    seedRow.className = 'seed-row';

    const seedInput = document.createElement('input');
    seedInput.type = 'text';
    seedInput.className = 'setup-input seed-input';
    seedInput.value = cfg.seed;
    seedInput.maxLength = 32;
    seedInput.disabled = isCustom;
    seedInput.setAttribute('aria-label', 'Island Seed');
    seedInput.addEventListener('input', () => {
      if (isCustom) return;
      this.clearSeedDebounce();
      const val = seedInput.value;
      this.seedDebounceTimer = setTimeout(() => {
        this.seedDebounceTimer = null;
        this.callbacks.onUpdateConfig({ seed: val.trim() || 'clay-1914' });
      }, SEED_DEBOUNCE_MS);
    });
    seedInput.addEventListener('change', () => {
      if (isCustom) return;
      this.clearSeedDebounce();
      this.callbacks.onUpdateConfig({ seed: seedInput.value.trim() || 'clay-1914' });
    });

    const randomSeedBtn = document.createElement('button');
    randomSeedBtn.type = 'button';
    randomSeedBtn.className = 'btn btn-sm';
    randomSeedBtn.textContent = '🎲 Randomize';
    randomSeedBtn.disabled = isCustom;
    randomSeedBtn.addEventListener('click', (e) => {
      blurTarget(e);
      if (isCustom) return;
      this.clearSeedDebounce();
      const nextSeed = generateRandomSeed();
      seedInput.value = nextSeed;
      this.callbacks.onUpdateConfig({ seed: nextSeed });
    });

    seedRow.appendChild(seedInput);
    seedRow.appendChild(randomSeedBtn);
    seedField.appendChild(seedLabel);
    seedField.appendChild(seedRow);
    procFields.appendChild(seedField);

    if (!isFortCustom) {
      section.appendChild(procFields);
    }

    // Turn Timer & Sudden Death
    const rulesRow = document.createElement('div');
    rulesRow.className = 'setup-rules-row';

    const timerField = document.createElement('div');
    timerField.className = 'setup-field';
    const timerLabel = document.createElement('span');
    timerLabel.className = 'setup-label';
    timerLabel.textContent = 'Turn Timer';
    const timerGroup = document.createElement('div');
    timerGroup.className = 'pill-group';
    for (const sec of TURN_TIMERS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = `${sec}s`;
      btn.dataset.turnSeconds = String(sec);
      btn.classList.toggle('active', cfg.turnSeconds === sec);
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (cfg.turnSeconds === sec) return;
        this.callbacks.onUpdateConfig({ turnSeconds: sec });
      });
      timerGroup.appendChild(btn);
    }
    timerField.appendChild(timerLabel);
    timerField.appendChild(timerGroup);

    const retreatField = document.createElement('div');
    retreatField.className = 'setup-field';
    const retreatLabel = document.createElement('span');
    retreatLabel.className = 'setup-label';
    retreatLabel.textContent = 'Retreat Time';
    const retreatGroup = document.createElement('div');
    retreatGroup.className = 'pill-group';
    for (const sec of RETREAT_TIMES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = sec ? `${sec}s` : 'Off';
      btn.dataset.retreatSeconds = String(sec);
      btn.classList.toggle('active', cfg.retreatSeconds === sec);
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (cfg.retreatSeconds === sec) return;
        this.callbacks.onUpdateConfig({ retreatSeconds: sec });
      });
      retreatGroup.appendChild(btn);
    }
    retreatField.appendChild(retreatLabel);
    retreatField.appendChild(retreatGroup);

    const ballField = document.createElement('div');
    ballField.className = 'setup-field';
    const ballLabel = document.createElement('span');
    ballLabel.className = 'setup-label';
    ballLabel.textContent = 'Ball Select (T)';
    const ballGroup = document.createElement('div');
    ballGroup.className = 'pill-group';
    for (const on of [false, true]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = on ? 'On' : 'Off';
      btn.dataset.ballSelect = on ? 'on' : 'off';
      btn.classList.toggle('active', cfg.ballSelect === on);
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (cfg.ballSelect === on) return;
        this.callbacks.onUpdateConfig({ ballSelect: on });
      });
      ballGroup.appendChild(btn);
    }
    ballField.appendChild(ballLabel);
    ballField.appendChild(ballGroup);

    const gunField = document.createElement('div');
    gunField.className = 'setup-field';
    gunField.style.display = cfg.gameMode === 'forts' ? 'none' : '';
    const gunLabel = document.createElement('span');
    gunLabel.className = 'setup-label';
    gunLabel.textContent = 'Gun game';
    gunLabel.title = GUN_GAME_HINT;
    const gunGroup = document.createElement('div');
    gunGroup.className = 'pill-group';
    for (const on of [false, true]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = on ? 'On' : 'Off';
      btn.dataset.gunGame = on ? 'on' : 'off';
      btn.title = GUN_GAME_HINT;
      btn.classList.toggle('active', cfg.gunGame === on);
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (cfg.gunGame === on) return;
        // played on less health; turning it off gives the usual health back
        const startHp = on ? GUN_GAME_HP : cfg.startHp === GUN_GAME_HP ? UNIT_START_HP : cfg.startHp;
        this.callbacks.onUpdateConfig({ gunGame: on, startHp });
      });
      gunGroup.appendChild(btn);
    }
    gunField.appendChild(gunLabel);
    gunField.appendChild(gunGroup);

    const sdField = document.createElement('div');
    sdField.className = 'setup-field';
    const sdLabel = document.createElement('span');
    sdLabel.className = 'setup-label';
    sdLabel.textContent = 'Sudden Death';
    const sdGroup = document.createElement('div');
    sdGroup.className = 'pill-group';
    for (const opt of SUDDEN_DEATH_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = opt.label;
      btn.dataset.suddenDeath = String(opt.value);
      btn.classList.toggle('active', cfg.suddenDeathRound === opt.value);
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (cfg.suddenDeathRound === opt.value) return;
        this.callbacks.onUpdateConfig({ suddenDeathRound: opt.value });
      });
      sdGroup.appendChild(btn);
    }
    sdField.appendChild(sdLabel);
    sdField.appendChild(sdGroup);

    rulesRow.appendChild(timerField);
    rulesRow.appendChild(retreatField);
    rulesRow.appendChild(ballField);
    rulesRow.appendChild(gunField);
    rulesRow.appendChild(sdField);
    section.appendChild(rulesRow);

    // kept across redraws, so the open weapon list and a half-typed name stay put
    this.rulesControl ??= new RulesControl((rules) => this.callbacks.onUpdateConfig({ ...rules }));
    this.rulesControl.set(cfg);
    section.appendChild(this.rulesControl.root);

    // 1 HP Sudden Death checkbox
    const oneHpRow = document.createElement('label');
    oneHpRow.className = 'setup-checkbox-row';
    const oneHpCheckbox = document.createElement('input');
    oneHpCheckbox.type = 'checkbox';
    oneHpCheckbox.checked = cfg.suddenDeathOneHp;
    oneHpCheckbox.addEventListener('change', () => {
      this.callbacks.onUpdateConfig({ suddenDeathOneHp: oneHpCheckbox.checked });
    });
    const oneHpText = document.createElement('span');
    oneHpText.textContent = '1 HP Sudden Death (drop balls to 1 HP)';
    oneHpRow.appendChild(oneHpCheckbox);
    oneHpRow.appendChild(oneHpText);
    section.appendChild(oneHpRow);

    // Fog of War & Vision Range
    const fogRow = document.createElement('label');
    fogRow.className = 'setup-checkbox-row';
    const fogCheckbox = document.createElement('input');
    fogCheckbox.type = 'checkbox';
    fogCheckbox.checked = cfg.fogOfWar;
    fogCheckbox.addEventListener('change', () => {
      this.callbacks.onUpdateConfig({ fogOfWar: fogCheckbox.checked });
    });
    const fogText = document.createElement('span');
    fogText.textContent = 'Fog of War (server-redacted allied vision)';
    fogRow.appendChild(fogCheckbox);
    fogRow.appendChild(fogText);
    section.appendChild(fogRow);

    const visionField = document.createElement('div');
    visionField.className = 'setup-field';
    const visionLabel = document.createElement('span');
    visionLabel.className = 'setup-label';
    visionLabel.textContent = 'Vision Range';
    const visionGroup = document.createElement('div');
    visionGroup.className = 'pill-group';
    for (const opt of FOG_VISION_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = opt.label;
      btn.dataset.fogVision = String(opt.value);
      btn.classList.toggle('active', cfg.fogVisionRadius === opt.value);
      btn.disabled = !cfg.fogOfWar;
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (!cfg.fogOfWar || cfg.fogVisionRadius === opt.value) return;
        this.callbacks.onUpdateConfig({ fogVisionRadius: opt.value });
      });
      visionGroup.appendChild(btn);
    }
    visionField.appendChild(visionLabel);
    visionField.appendChild(visionGroup);
    section.appendChild(visionField);

    // Super Weapons
    const superField = document.createElement('div');
    superField.className = 'setup-field';
    const superLabel = document.createElement('span');
    superLabel.className = 'setup-label';
    superLabel.textContent = 'Super Weapons';
    const superGroup = document.createElement('div');
    superGroup.className = 'pill-group';
    for (const opt of SUPER_WEAPON_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = opt.label;
      btn.dataset.superWeapons = opt.value;
      btn.title = opt.title;
      if (opt.ariaLabel) {
        btn.setAttribute('aria-label', opt.ariaLabel);
      }
      btn.classList.toggle('active', cfg.superWeapons === opt.value);
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (cfg.superWeapons === opt.value) return;
        this.callbacks.onUpdateConfig({ superWeapons: opt.value });
      });
      superGroup.appendChild(btn);
    }
    superField.appendChild(superLabel);
    superField.appendChild(superGroup);
    section.appendChild(superField);

    // Team Count (2 / 3 / 4)
    const teamCountField = document.createElement('div');
    teamCountField.className = 'setup-field';
    const teamCountLabel = document.createElement('span');
    teamCountLabel.className = 'setup-label';
    teamCountLabel.textContent = 'Team Count';
    const teamCountGroup = document.createElement('div');
    teamCountGroup.className = 'pill-group';

    const highestOccupiedCount = room.teamSlots.reduce(
      (max, slot, idx) => (slot.playerId !== null ? Math.max(max, idx + 1) : max),
      0,
    );
    const maxFortTeams = isFortCustom ? Math.min(MAX_TEAMS, customFortCount) : MAX_TEAMS;

    for (const count of [2, 3, 4] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn';
      btn.textContent = `${count} Teams`;
      btn.dataset.teamCount = String(count);
      btn.classList.toggle('active', room.teamSlots.length === count);
      const exceedsFortCap = count > maxFortTeams;
      btn.disabled = count < highestOccupiedCount || exceedsFortCap;
      if (count < highestOccupiedCount) {
        btn.title = 'Kick or move players out of higher slots before shrinking teams';
      } else if (exceedsFortCap) {
        btn.title = `This custom Fort map supports up to ${customFortCount} teams`;
      }
      btn.addEventListener('click', (e) => {
        blurTarget(e);
        if (room.teamSlots.length === count || count < highestOccupiedCount || exceedsFortCap) {
          return;
        }
        const nextSlots: RoomTeamSlotConfig[] = [];
        for (let i = 0; i < count; i++) {
          const existing = room.teamSlots[i];
          if (existing) {
            nextSlots.push({ kind: existing.kind, cpuDifficulty: existing.cpuDifficulty });
          } else {
            nextSlots.push({ kind: 'cpu', cpuDifficulty: 'normal' });
          }
        }
        this.callbacks.onUpdateConfig({ teamSlots: nextSlots });
      });
      teamCountGroup.appendChild(btn);
    }

    teamCountField.appendChild(teamCountLabel);
    teamCountField.appendChild(teamCountGroup);
    section.appendChild(teamCountField);

    return section;
  }

  private handleHostMapChange(change: MapSelectionChange): void {
    const room = this.room;
    if (!room || room.customMapSummary !== null) return;
    if (this.localPlayerId === null || this.localPlayerId !== room.hostPlayerId) return;

    const cfg = room.configSummary;
    const wasSingleCountry =
      cfg.preset === 'country' && cfg.countryMap?.layout === 'single';
    const isNextSingleCountry =
      change.preset === 'country' && change.countryMap?.layout === 'single';

    const patch: RoomConfigPatch = {
      preset: change.preset,
    };

    if (change.countryMap) {
      patch.countryMap = {
        ...change.countryMap,
        countries: [...change.countryMap.countries],
      };
    }

    const prevCountry = wasSingleCountry ? cfg.countryMap?.countries[0] : undefined;
    const prevDefaultBiome =
      prevCountry && isCountryMapId(prevCountry)
        ? getCountryShapeDef(prevCountry).defaultBiome
        : null;

    if (isNextSingleCountry && change.suggestedBiome) {
      const shouldSuggest = !wasSingleCountry || cfg.biome === prevDefaultBiome;
      if (shouldSuggest && change.suggestedBiome !== cfg.biome) {
        patch.biome = change.suggestedBiome;
      }
    }

    this.callbacks.onUpdateConfig(patch);
  }

  private buildGuestMapRulesSection(room: RoomStatePayload): HTMLElement {
    const section = document.createElement('section');
    section.className = 'setup-section';

    const head = document.createElement('div');
    head.className = 'setup-section-head';
    const heading = document.createElement('h2');
    heading.className = 'setup-section-title';
    heading.textContent = 'Map & Rules';
    const badge = document.createElement('span');
    badge.className = 'lobby-readonly-tag';
    badge.textContent = 'Host Controlled';
    head.appendChild(heading);
    head.appendChild(badge);
    section.appendChild(head);

    if (room.customMapSummary !== null) {
      const map = room.customMapSummary;
      const mapBadge = document.createElement('div');
      mapBadge.className = 'lobby-custom-map-badge';
      mapBadge.setAttribute('data-testid', 'lobby-custom-map-badge');
      const labelSpan = document.createElement('span');
      labelSpan.textContent = `Custom Map: ${map.name} (${getBoardPreset(map.view, map.mapSize).label} · ${formatBiomeLabel(map.biome)})`;
      mapBadge.appendChild(labelSpan);
      if ((map.fortTeamCount ?? 0) >= 2) {
        const fortsBadge = document.createElement('span');
        fortsBadge.className = 'custom-map-forts-badge';
        fortsBadge.textContent = `🏰 FORTS (${map.fortTeamCount}T)`;
        mapBadge.appendChild(fortsBadge);
      }
      section.appendChild(mapBadge);
    }

    const cfg = room.configSummary;
    const summary = document.createElement('div');
    summary.className = 'lobby-summary-list';

    const isForts = cfg.gameMode === 'forts';
    const isSide = cfg.gameMode === 'side';
    const modeRow = document.createElement('div');
    modeRow.className = 'lobby-summary-row';
    const modeKey = document.createElement('span');
    modeKey.className = 'lobby-summary-key';
    modeKey.textContent = 'Game Mode';
    const modeVal = document.createElement('span');
    modeVal.className = 'lobby-summary-val';
    modeVal.textContent = GAME_MODES.find((m) => m.id === cfg.gameMode)?.label ?? 'Classic Skirmish';
    modeRow.appendChild(modeKey);
    modeRow.appendChild(modeVal);
    summary.appendChild(modeRow);

    if (room.customMapSummary === null && !isForts && !isSide) {
      const resolved =
        cfg.preset === 'country'
          ? resolveCountryMap(cfg.countryMap, room.teamSlots, cfg.seed)
          : null;
      const mapRow = document.createElement('div');
      mapRow.className = 'lobby-summary-row lobby-summary-row-map';

      const k = document.createElement('span');
      k.className = 'lobby-summary-key';
      k.textContent = 'Map';

      const valWrap = document.createElement('div');
      valWrap.className = 'lobby-summary-val lobby-summary-map-val';

      const summaryText = document.createElement('span');
      summaryText.textContent = formatMapSummary(
        cfg.preset,
        cfg.countryMap,
        resolved?.countries,
      );
      valWrap.appendChild(summaryText);

      if (resolved && resolved.countries.length > 0) {
        const flagsWrap = document.createElement('div');
        flagsWrap.className = 'lobby-map-flags';
        for (const countryId of resolved.countries) {
          const def = getCountryShapeDef(countryId);
          const chip = document.createElement('span');
          chip.className = 'country-mix-chip readonly';
          chip.dataset.lobbyMapCountry = countryId;

          const flag = document.createElement('img');
          flag.className = 'country-chip-flag';
          flag.src = safeMiniFlagUrl(countryId);
          flag.alt = def.name;

          const name = document.createElement('span');
          name.className = 'country-mix-name';
          name.textContent = def.name;

          chip.appendChild(flag);
          chip.appendChild(name);
          flagsWrap.appendChild(chip);
        }
        valWrap.appendChild(flagsWrap);
      }

      mapRow.appendChild(k);
      mapRow.appendChild(valWrap);
      summary.appendChild(mapRow);
    }

    const rows: Array<[string, string]> = room.customMapSummary
      ? [
          ['Map Size', getBoardPreset(room.customMapSummary.view, room.customMapSummary.mapSize).label],
          ['Biome', formatBiomeLabel(room.customMapSummary.biome)],
        ]
      : [
          ...(isForts ? ([['Fort Arena', formatFortTemplateLabel(cfg.fortTemplate)]] as Array<[string, string]>) : []),
          ...(isSide ? ([['Strip Style', STRIP_STYLE_LABELS[cfg.stripStyle]]] as Array<[string, string]>) : []),
          ['Rope Anchors', cfg.ropeAnchors ? 'Everywhere' : 'Off'],
          ['Sea', SEA_LABELS[seaOf(cfg)]],
          ['Map Size', getBoardPreset(cfg.gameMode, cfg.mapSize).label],
          ['Biome', formatBiomeLabel(cfg.biome)],
          ['Island Seed', cfg.seed],
        ];

    rows.push(
      ['Turn Timer', `${cfg.turnSeconds}s`],
      ['Retreat Time', cfg.retreatSeconds ? `${cfg.retreatSeconds}s` : 'Off'],
      ['Ball Select', cfg.ballSelect ? 'On' : 'Off'],
      ['Gun game', cfg.gunGame ? 'On' : 'Off'],
      ['Rules', `${ruleSetName(cfg, {}) ?? 'Custom'} · ${describeRules(cfg)}`],
      [
        'Sudden Death',
        cfg.suddenDeathRound > 0
          ? `Round ${cfg.suddenDeathRound}${cfg.suddenDeathOneHp ? ' (1 HP)' : ''}`
          : 'Off',
      ],
      ['Fog of War', cfg.fogOfWar ? `On (${getVisionLabel(cfg.fogVisionRadius)})` : 'Off'],
      ['Super Weapons', formatSuperWeaponsLabel(cfg.superWeapons)],
      ['Teams', `${room.teamSlots.length}`],
    );

    for (const [label, value] of rows) {
      const row = document.createElement('div');
      row.className = 'lobby-summary-row';
      const k = document.createElement('span');
      k.className = 'lobby-summary-key';
      k.textContent = label;
      const v = document.createElement('span');
      v.className = 'lobby-summary-val';
      v.textContent = value;
      row.appendChild(k);
      row.appendChild(v);
      summary.appendChild(row);
    }

    section.appendChild(summary);
    return section;
  }

  private buildTeamSlotsSection(room: RoomStatePayload, isHost: boolean): HTMLElement {
    const section = document.createElement('section');
    section.className = 'setup-section';

    const head = document.createElement('div');
    head.className = 'setup-section-head';
    const heading = document.createElement('h2');
    heading.className = 'setup-section-title';
    heading.textContent = `Team Slots (${room.teamSlots.length})`;
    head.appendChild(heading);
    section.appendChild(head);

    // Unassigned players (if any)
    const unassigned = room.players.filter((p) => p.teamIndex === null);
    if (unassigned.length > 0) {
      const bar = document.createElement('div');
      bar.className = 'lobby-unassigned-bar';

      const label = document.createElement('span');
      label.className = 'lobby-unassigned-label';
      label.textContent = 'Unassigned:';
      bar.appendChild(label);

      for (const p of unassigned) {
        const chip = document.createElement('span');
        chip.className = 'lobby-unassigned-chip';
        chip.textContent = p.watching ? `${p.name} (watching)` : p.name;
        bar.appendChild(chip);
        if (isHost && p.playerId !== room.hostPlayerId) {
          const kickBtn = document.createElement('button');
          kickBtn.type = 'button';
          kickBtn.className = 'btn btn-sm team-remove-btn';
          kickBtn.textContent = 'Kick';
          kickBtn.setAttribute('data-testid', `lobby-kick-${p.playerId}`);
          kickBtn.addEventListener('click', (e) => {
            blurTarget(e);
            this.callbacks.onKickPlayer(p.playerId);
          });
          bar.appendChild(kickBtn);
        }
      }
      section.appendChild(bar);
    }

    const list = document.createElement('div');
    list.className = 'team-list';

    const playersById = new Map(room.players.map((p) => [p.playerId, p]));
    const teamCount = room.teamSlots.length;
    const cap = teamSizeCap(teamCount);

    for (const serverSlot of room.teamSlots) {
      const slot = this.shownSlot(serverSlot.teamIndex) ?? serverSlot;
      const occupant = slot.playerId ? (playersById.get(slot.playerId) ?? null) : null;
      const isOwnSlot =
        this.localPlayerId !== null && slot.playerId !== null && slot.playerId === this.localPlayerId;
      const isHostSlot = occupant !== null && occupant.playerId === room.hostPlayerId;

      const card = document.createElement('div');
      card.className = isOwnSlot ? 'team-card lobby-slot-card mine' : 'team-card lobby-slot-card';
      card.style.borderLeftColor = slot.color;
      card.dataset.teamIndex = String(slot.teamIndex);

      // Header row
      const cardHead = document.createElement('div');
      cardHead.className = 'team-card-head';

      const colorDot = document.createElement('span');
      colorDot.className = 'team-color-dot';
      colorDot.style.backgroundColor = slot.color;
      cardHead.appendChild(colorDot);

      const headFlag = flagImg(this.shownMedia(slot, isOwnSlot).flag, slot.nations[0], 'tp-team-flag');
      if (headFlag) cardHead.appendChild(headFlag);

      let teamNameInput: HTMLInputElement | null = null;
      if (isOwnSlot) {
        teamNameInput = document.createElement('input');
        teamNameInput.type = 'text';
        teamNameInput.className = 'setup-input team-name-input lobby-team-name-input';
        teamNameInput.value =
          this.teamNameDraft && this.teamNameDraft.teamIndex === slot.teamIndex
            ? this.teamNameDraft.draftValue
            : slot.name;
        teamNameInput.maxLength = MAX_TEAM_NAME_LEN;
        teamNameInput.setAttribute('aria-label', `Team ${slot.teamIndex + 1} name`);
        teamNameInput.dataset.focusKey = `team-name-${slot.teamIndex}`;
        teamNameInput.addEventListener('input', () => {
          this.teamNameDraft = {
            teamIndex: slot.teamIndex,
            serverName: slot.name,
            draftValue: teamNameInput!.value,
            sent: this.teamNameDraft?.teamIndex === slot.teamIndex ? this.teamNameDraft.sent : undefined,
          };
        });
        teamNameInput.addEventListener('change', () => {
          const nextName = sanitizeDisplayName(teamNameInput!.value, slot.name, MAX_TEAM_NAME_LEN);
          // Before the echo, compare with what was last sent, not the server's old name.
          const sent = this.teamNameDraft?.teamIndex === slot.teamIndex ? this.teamNameDraft.sent : undefined;
          if (nextName === (sent ?? slot.name)) {
            this.teamNameDraft = sent === undefined ? null : { teamIndex: slot.teamIndex, serverName: slot.name, draftValue: nextName, sent };
            teamNameInput!.value = nextName;
            return;
          }
          this.teamNameDraft = {
            teamIndex: slot.teamIndex,
            serverName: slot.name,
            draftValue: nextName,
            sent: nextName,
          };
          this.callbacks.onUpdateTeamRoster({ name: nextName });
        });
        cardHead.appendChild(teamNameInput);
      } else {
        const nameSpan = document.createElement('span');
        nameSpan.className = 'lobby-team-name';
        nameSpan.textContent = slot.name;
        cardHead.appendChild(nameSpan);
      }

      // Occupant badge
      const badgeWrap = document.createElement('div');
      badgeWrap.className = 'lobby-occupant-wrap';

      if (slot.kind === 'cpu') {
        const badge = document.createElement('span');
        badge.className = 'lobby-occupant-badge cpu';
        badge.textContent = `CPU (${formatDifficultyLabel(slot.cpuDifficulty)})`;
        badgeWrap.appendChild(badge);
      } else if (occupant !== null) {
        const badge = document.createElement('span');
        badge.className = isHostSlot ? 'lobby-occupant-badge host' : 'lobby-occupant-badge human';
        badge.textContent = isHostSlot ? `${occupant.name} (Host)` : occupant.name;
        badgeWrap.appendChild(badge);

        if (!isHostSlot && occupant.ready) {
          const readyTag = document.createElement('span');
          readyTag.className = 'lobby-ready-badge';
          readyTag.textContent = 'Ready ✓';
          badgeWrap.appendChild(readyTag);
        }
        if (!occupant.connected) {
          const dcTag = document.createElement('span');
          dcTag.className = 'lobby-dc-badge';
          dcTag.textContent = 'Reconnecting...';
          badgeWrap.appendChild(dcTag);
        }
      } else {
        const openTag = document.createElement('span');
        openTag.className = 'lobby-occupant-badge open';
        openTag.textContent = 'Open Human Slot';
        badgeWrap.appendChild(openTag);

        const claimBtn = document.createElement('button');
        claimBtn.type = 'button';
        claimBtn.className = 'btn btn-sm btn-primary lobby-claim-btn';
        claimBtn.textContent = 'Claim Slot';
        claimBtn.setAttribute('data-testid', `lobby-claim-slot-${slot.teamIndex}`);
        claimBtn.addEventListener('click', (e) => {
          blurTarget(e);
          this.callbacks.onSelectTeam(slot.teamIndex);
        });
        badgeWrap.appendChild(claimBtn);
      }

      cardHead.appendChild(badgeWrap);

      // Host controls: Human/CPU selector (except Host's own slot) + Kick button on guests
      if (isHost && !isHostSlot) {
        const ctrlSelect = document.createElement('select');
        ctrlSelect.className = 'setup-select team-ctrl-select';
        ctrlSelect.setAttribute('aria-label', `Team ${slot.teamIndex + 1} controller`);
        ctrlSelect.disabled = slot.playerId !== null;
        if (slot.playerId !== null) {
          ctrlSelect.title = 'Kick player before switching slot to CPU';
        }

        const opts: ReadonlyArray<{ value: string; label: string }> = [
          { value: 'human', label: 'Human' },
          { value: 'cpu_easy', label: 'CPU Easy' },
          { value: 'cpu_normal', label: 'CPU Normal' },
          { value: 'cpu_hard', label: 'CPU Hard' },
        ];
        for (const opt of opts) {
          const optEl = document.createElement('option');
          optEl.value = opt.value;
          optEl.textContent = opt.label;
          ctrlSelect.appendChild(optEl);
        }
        ctrlSelect.value = encodeSlotController(slot);
        ctrlSelect.addEventListener('change', () => {
          const nextSlotCfg = decodeSlotController(ctrlSelect.value);
          const nextSlots: RoomTeamSlotConfig[] = room.teamSlots.map((s, idx) =>
            idx === slot.teamIndex
              ? nextSlotCfg
              : { kind: s.kind, cpuDifficulty: s.cpuDifficulty },
          );
          this.callbacks.onUpdateConfig({ teamSlots: nextSlots });
        });
        cardHead.appendChild(ctrlSelect);

        if (occupant !== null) {
          const kickBtn = document.createElement('button');
          kickBtn.type = 'button';
          kickBtn.className = 'btn btn-sm team-remove-btn lobby-kick-btn';
          kickBtn.textContent = 'Kick';
          kickBtn.setAttribute('data-testid', `lobby-kick-${occupant.playerId}`);
          kickBtn.addEventListener('click', (e) => {
            blurTarget(e);
            this.callbacks.onKickPlayer(occupant.playerId);
          });
          cardHead.appendChild(kickBtn);
        }
      }

      card.appendChild(cardHead);

      // Roster chips row
      const rosterRow = document.createElement('div');
      rosterRow.className = 'team-roster-row';

      const shownNames = ballNames(slot.nations, this.effectiveBallNames(slot));
      const chipLabels: HTMLSpanElement[] = [];
      const nameInputs: HTMLInputElement[] = [];

      slot.nations.forEach((nationId, idx) => {
        const nation = getNationDef(nationId);
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'roster-chip';
        chip.disabled = !isOwnSlot || slot.nations.length <= MIN_BALLS_PER_TEAM;
        const shown = shownNames[idx];
        chip.title = !isOwnSlot
          ? shown
          : slot.nations.length > MIN_BALLS_PER_TEAM
            ? `Click to remove ${shown}`
            : `${shown} (minimum 1 countryball per team)`;
        if (idx >= cap) chip.title += ` (sits out: only the first ${cap} play)`;

        const flagUrl = safeMiniFlagUrl(nation.id, slot.ballSkins?.[idx]);
        if (flagUrl) {
          const img = document.createElement('img');
          img.className = 'roster-chip-flag';
          img.src = flagUrl;
          img.alt = nation.name;
          chip.appendChild(img);
        }

        const label = document.createElement('span');
        label.textContent = shownNames[idx];
        chipLabels.push(label);
        chip.appendChild(label);

        if (isOwnSlot && slot.nations.length > MIN_BALLS_PER_TEAM) {
          const x = document.createElement('span');
          x.className = 'roster-chip-x';
          x.textContent = '×';
          chip.appendChild(x);
        }

        if (isOwnSlot) {
          chip.addEventListener('click', (e) => {
            blurTarget(e);
            const sent = this.editRoster(slot.teamIndex, (nations, names, skins) =>
              nations.length <= MIN_BALLS_PER_TEAM
                ? null
                : [nations.filter((_, i) => i !== idx), names.filter((_, i) => i !== idx), skins.filter((_, i) => i !== idx)],
            );
            if (sent) this.render();
          });
        }

        rosterRow.appendChild(chip);
      });

      if (isOwnSlot) {
        const isPickerOpen = this.openPickerTeamIndex === slot.teamIndex;
        const togglePickerBtn = document.createElement('button');
        togglePickerBtn.type = 'button';
        togglePickerBtn.className = 'roster-add-toggle';
        togglePickerBtn.textContent = isPickerOpen
          ? `Done (${Math.min(slot.nations.length, cap)}/${cap})`
          : `+ Roster (${Math.min(slot.nations.length, cap)}/${cap})`;
        togglePickerBtn.setAttribute('aria-expanded', String(isPickerOpen));
        togglePickerBtn.addEventListener('click', (e) => {
          blurTarget(e);
          this.openPickerTeamIndex = isPickerOpen ? null : slot.teamIndex;
          this.render();
        });
        rosterRow.appendChild(togglePickerBtn);

        const isNamesOpen = this.openNamesTeams.has(slot.teamIndex);
        const namesToggle = document.createElement('button');
        namesToggle.type = 'button';
        namesToggle.className = 'roster-add-toggle roster-names-toggle';
        namesToggle.textContent = '\u270E Names & skins';
        namesToggle.setAttribute('aria-expanded', String(isNamesOpen));
        namesToggle.addEventListener('click', (e) => {
          blurTarget(e);
          if (isNamesOpen) this.openNamesTeams.delete(slot.teamIndex);
          else this.openNamesTeams.add(slot.teamIndex);
          this.render();
        });
        rosterRow.appendChild(namesToggle);
      }

      card.appendChild(rosterRow);

      if (slot.nations.length > cap) {
        const note = document.createElement('div');
        note.className = 'team-over-cap-note';
        note.textContent = `Only the first ${cap} play with ${teamCount} teams.`;
        card.appendChild(note);
      }

      if (isOwnSlot && this.openNamesTeams.has(slot.teamIndex)) {
        const namesRow = document.createElement('div');
        namesRow.className = 'team-names-row';
        slot.nations.forEach((_id, j) => {
          const key = `${slot.teamIndex}:${j}`;
          const input = document.createElement('input');
          input.type = 'text';
          input.className = 'setup-input ball-name-input';
          input.maxLength = MAX_BALL_NAME_LEN;
          input.placeholder = shownNames[j];
          input.value = this.ballNameDrafts.get(key) ?? slot.ballNames[j] ?? '';
          input.setAttribute('aria-label', `Name for ${slot.name} ball ${j + 1}`);
          input.dataset.focusKey = `ball-name-${slot.teamIndex}-${j}`;
          input.addEventListener('input', () => {
            this.ballNameDrafts.set(key, input.value);
            // Refresh in place (no re-render) so focus survives Tab between boxes.
            const shown = this.shownSlot(slot.teamIndex) ?? slot;
            const resolved = ballNames(shown.nations, this.effectiveBallNames(shown));
            chipLabels.forEach((l, i) => {
              l.textContent = resolved[i];
            });
            nameInputs.forEach((inp, i) => {
              inp.placeholder = resolved[i];
            });
          });
          // No re-render here: `change` fires while focus is still in this box (see above).
          input.addEventListener('change', () => this.editRoster(slot.teamIndex, (nations, names) => [nations, names]));
          nameInputs.push(input);
          const look = document.createElement('div');
          look.className = 'team-ball-look';
          look.appendChild(input);
          const select = buildSkinSelect({
            label: `Skin for ${slot.name} ball ${j + 1}`,
            nations: slot.nations,
            skins: slot.ballSkins,
            ball: j,
            progress: this.skinProgress(),
            onPick: (picked) => {
              if (this.editRoster(slot.teamIndex, (nations, names) => [nations, names, picked])) this.render();
            },
          });
          select.dataset.focusKey = `ball-skin-${slot.teamIndex}-${j}`;
          look.appendChild(select);
          namesRow.appendChild(look);
        });
        card.appendChild(namesRow);
      }

      card.appendChild(isOwnSlot ? this.buildIdentityRow(slot) : this.buildIdentityLine(slot));
      if (isOwnSlot && slot.kind === 'human') this.appendLibraryLoader(card, slot);

      // Expandable nation picker grid (own slot only)
      if (isOwnSlot && this.openPickerTeamIndex === slot.teamIndex) {
        const pickerGrid = document.createElement('div');
        pickerGrid.className = 'nation-picker-grid';
        const isFull = slot.nations.length >= cap;

        for (const nation of ROSTER) {
          const pickBtn = document.createElement('button');
          pickBtn.type = 'button';
          pickBtn.className = 'nation-pick-btn';
          pickBtn.disabled = isFull;
          pickBtn.dataset.nationId = nation.id;
          pickBtn.title = isFull
            ? `Team full (${cap} max with ${teamCount} teams)`
            : `Add ${nation.name} to ${slot.name}`;

          const flagUrl = safeMiniFlagUrl(nation.id);
          if (flagUrl) {
            const img = document.createElement('img');
            img.className = 'nation-pick-flag';
            img.src = flagUrl;
            img.alt = nation.name;
            pickBtn.appendChild(img);
          }

          const nameSpan = document.createElement('span');
          nameSpan.className = 'nation-pick-name';
          nameSpan.textContent = nation.name;
          pickBtn.appendChild(nameSpan);

          const shapeBadge = SHAPE_BADGES[nation.shape];
          if (shapeBadge) {
            const badge = document.createElement('span');
            badge.className = 'nation-shape-badge';
            badge.textContent = shapeBadge;
            pickBtn.appendChild(badge);
          }

          pickBtn.addEventListener('click', (e) => {
            blurTarget(e);
            const sent = this.editRoster(slot.teamIndex, (nations, names) =>
              nations.length >= cap ? null : [[...nations, nation.id], [...names, '']],
            );
            if (sent) this.render();
          });

          pickerGrid.appendChild(pickBtn);
        }

        for (const entry of this.callbacks.countryLibraryItems?.() ?? []) {
          const pickBtn = document.createElement('button');
          pickBtn.type = 'button';
          pickBtn.className = 'nation-pick-btn nation-pick-custom';
          pickBtn.disabled = isFull;
          pickBtn.title = isFull
            ? `Team full (${cap} max with ${teamCount} teams)`
            : `Add ${entry.country.name} to ${slot.name}`;
          // Hidden pictures stay hidden: placeholder instead of the uploaded flag.
          // (an unregistered custom id resolves to the grey "Unknown" placeholder)
          const flagUrl = this.showOthersMedia
            ? assetUrl(entry.country.flag!)
            : safeMiniFlagUrl(HIDDEN_FLAG_ID);
          if (flagUrl) {
            const img = document.createElement('img');
            img.className = 'nation-pick-flag';
            img.src = flagUrl;
            img.alt = entry.country.name;
            pickBtn.appendChild(img);
          }
          const nameSpan = document.createElement('span');
          nameSpan.className = 'nation-pick-name';
          nameSpan.textContent = `\u2605 ${entry.country.name}`;
          pickBtn.appendChild(nameSpan);
          pickBtn.addEventListener('click', (e) => {
            blurTarget(e);
            if (slot.nations.length >= cap) return;
            // ponytail: add_library_country (like load_library_team) resolves on the server asynchronously and isn't in
            // pendingRoster, so a quick pick right after it can drop the added country; route it through pendingRoster
            // once the server applies it synchronously. Any server error also drops pendingRoster (OnlineLobby), falling back
            // to the server's roster.
            this.callbacks.onAddLibraryCountry?.(entry.id);
          });
          pickerGrid.appendChild(pickBtn);
        }

        card.appendChild(pickerGrid);
      }

      list.appendChild(card);
    }

    section.appendChild(list);

    const size = room.customMapSummary?.mapSize ?? room.configSummary.mapSize;
    const total = room.teamSlots.reduce((sum, t) => sum + Math.min(t.nations.length, cap), 0);
    if (size === 'small' && total > CROWDED_SMALL_MAP_BALLS) {
      const warn = document.createElement('div');
      warn.className = 'crowding-warning';
      warn.textContent = `\u26A0 Crowded: ${total} balls on a Small map`;
      section.appendChild(warn);
    }
    if (
      room.configSummary.gameMode === 'forts' &&
      room.customMapSummary !== null &&
      (room.customMapSummary.fortTeamCount ?? 0) >= 2 &&
      room.teamSlots.length > (room.customMapSummary.fortTeamCount ?? 0)
    ) {
      const fortCap = room.customMapSummary.fortTeamCount!;
      const fortWarn = document.createElement('div');
      fortWarn.className = 'setup-fort-team-warning';
      fortWarn.setAttribute('role', 'alert');
      fortWarn.textContent = `This custom Fort map supports up to ${fortCap} teams — remove extra teams or switch to Classic`;
      section.appendChild(fortWarn);
    }
    return section;
  }

  private buildIdentityLine(slot: RoomTeamSlotState): HTMLDivElement {
    const line = document.createElement('div');
    line.className = 'lobby-team-identity';
    const m = this.shownMedia(slot, false);
    const grave = m.grave ? 'Uploaded picture' : GRAVE_LABELS[slot.graveStyle];
    const win = m.victory ? 'Uploaded clip' : VICTORY_LABELS[slot.victorySound];
    const lose = m.loser ? 'Uploaded clip' : LOSER_LABELS[slot.loserSound];
    line.textContent = `${grave} \u00B7 ${win} / ${lose}`;
    return line;
  }

  /** Display only: other players' media is blanked when hidden; room state is never touched. */
  private shownMedia(slot: RoomTeamSlotState, isOwnSlot: boolean): RoomTeamSlotState['media'] {
    return isOwnSlot || this.showOthersMedia ? slot.media : {};
  }

  private appendLibraryLoader(card: HTMLElement, slot: RoomTeamSlotState): void {
    const items = this.callbacks.teamLibraryItems?.() ?? [];
    if (items.length === 0 || !this.callbacks.onLoadLibraryTeam) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm lobby-load-team-btn';
    btn.textContent = '\u{1F4DA} Load saved team';
    btn.addEventListener('click', (e) => {
      blurTarget(e);
      this.openLibraryMenuTeam = this.openLibraryMenuTeam === slot.teamIndex ? null : slot.teamIndex;
      this.render();
    });
    card.appendChild(btn);
    if (this.openLibraryMenuTeam === slot.teamIndex) {
      card.appendChild(
        buildTeamLibraryMenu({
          // Hidden pictures stay hidden here too: show the country flag, leave the library's own items alone.
          items: this.showOthersMedia
            ? items
            : items.map((it) => ({ ...it, data: { ...it.data, media: { ...it.data.media, flag: undefined } } })),
          onPick: (id) => {
            this.openLibraryMenuTeam = null;
            this.callbacks.onLoadLibraryTeam?.(id);
            this.render();
          },
        }),
      );
    }
  }

  private skinProgress(): SkinProgress {
    return this.callbacks.skinProgress?.() ?? loadSkinProgress();
  }

  private buildIdentityRow(slot: RoomTeamSlotState): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'team-identity-row';
    const skinField = document.createElement('label');
    skinField.className = 'team-identity-field';
    const skinText = document.createElement('span');
    skinText.textContent = 'Team skin';
    skinField.appendChild(skinText);
    const skinSelect = buildSkinSelect({
      label: `Team skin for ${slot.name}`,
      nations: slot.nations,
      skins: slot.ballSkins,
      progress: this.skinProgress(),
      onPick: (picked) => {
        if (this.editRoster(slot.teamIndex, (nations, names) => [nations, names, picked])) this.render();
      },
    });
    skinSelect.dataset.focusKey = `team-skin-${slot.teamIndex}`;
    skinField.appendChild(skinSelect);
    row.appendChild(skinField);
    const field = <T extends string>(
      label: string,
      aria: string,
      ids: readonly T[],
      labels: Record<T, string>,
      current: T,
      key: 'graveStyle' | 'victorySound' | 'loserSound',
      previewAria?: string,
      kind?: 'victory' | 'loser',
      uploaded?: { label: string; media: 'grave' | 'victory' | 'loser' },
    ): void => {
      const wrap = document.createElement('label');
      wrap.className = 'team-identity-field';
      const text = document.createElement('span');
      text.textContent = label;
      const select = document.createElement('select');
      select.className = 'setup-select';
      select.dataset.focusKey = `${key}-${slot.teamIndex}`;
      select.setAttribute('aria-label', `${aria} for ${slot.name}`);
      for (const id of ids) {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = labels[id];
        select.appendChild(opt);
      }
      const hasUploaded = !!uploaded && !!slot.media[uploaded.media];
      if (uploaded && hasUploaded) {
        const opt = document.createElement('option');
        opt.value = 'uploaded';
        opt.textContent = uploaded.label;
        select.appendChild(opt);
      }
      select.value = hasUploaded ? 'uploaded' : current;
      select.addEventListener('change', () => {
        if (select.value === 'uploaded') return;
        this.callbacks.onUpdateTeamRoster({ [key]: select.value, ...(hasUploaded && uploaded ? { removeMedia: [uploaded.media] } : {}) });
      });
      wrap.appendChild(text);
      wrap.appendChild(select);
      if (previewAria && kind) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-sm sound-preview-btn';
        btn.textContent = '\u25B6';
        btn.setAttribute('aria-label', `${previewAria} ${slot.name}`);
        btn.addEventListener('click', (e) => {
          blurTarget(e);
          if (select.value === 'uploaded') {
            const clip = slot.media[kind];
            const builtIn = kind === 'victory' ? slot.victorySound : slot.loserSound;
            if (clip) this.callbacks.onPreviewTeamSound?.(kind, builtIn, assetUrl(clip));
            return;
          }
          this.callbacks.onPreviewTeamSound?.(kind, select.value as VictorySoundId | LoserSoundId);
        });
        wrap.appendChild(btn);
      }
      row.appendChild(wrap);
    };
    field('Grave', 'Grave style', GRAVE_STYLES, GRAVE_LABELS, slot.graveStyle, 'graveStyle', undefined, undefined, { label: 'Uploaded picture', media: 'grave' });
    field('Win', 'Victory sound', VICTORY_SOUNDS, VICTORY_LABELS, slot.victorySound, 'victorySound', 'Preview victory sound for', 'victory', { label: 'Uploaded clip', media: 'victory' });
    field('Lose', 'Loser sound', LOSER_SOUNDS, LOSER_LABELS, slot.loserSound, 'loserSound', 'Preview loser sound for', 'loser', { label: 'Uploaded clip', media: 'loser' });
    return row;
  }
}
