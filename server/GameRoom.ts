import { cleanCustomNations } from '../src/net/CountryLibraryFormat';
import { PHRASE_COOLDOWN_MS, PHRASES } from '../src/net/Phrases';
import type { SavedTeam } from '../src/net/TeamLibraryFormat';
import crypto from 'node:crypto';
import WebSocket from 'ws';
import {
  buildTeamSnapshot,
  encodeFogGridRle,
  filterTeamEvents,
} from '../src/net/FogFilter';
import {
  type ClientActionPayload,
  type ClientInputPayload,
  type ClientMessage,
  type CustomMapSummary,
  type MatchTerrainInit,
  type RoomConfigPatch,
  type RoomConfigSummary,
  type RoomPlayerPublicState,
  type RoomStatePayload,
  type RoomStatus,
  type RoomTeamSlotState,
  type ServerMessage,
  type TeamIdentityPatch,
} from '../src/net/Protocol';
import { CpuPlanner } from '../src/sim/ai/CpuPlanner';
import {
  encodeBase64,
  encodeVoxelsRle,
  parseCustomMapJson,
  type CustomMapData,
} from '../src/sim/editor/CustomMapFormat';
import { validateCustomFortSlots } from '../src/sim/voxel/FortSlotGraph';
import { DEFAULT_FOG_VISION_RADIUS } from '../src/sim/game/FogOfWar';
import { GUN_GAME_HP } from '../src/sim/game/GunGame';
import { MatchEngine } from '../src/sim/game/MatchEngine';
import { customNationId, isCustomNationId } from '../src/sim/game/Roster';
import { EXTRA_TEAM_NATIONS, capTeamRoster, teamSizeCap } from '../src/sim/game/TeamRules';
import {
  DEFAULT_ISLAND_PRESET,
  FIXED_DT,
  type CustomCountry,
  TEAM_COLORS,
  type CountryMapConfig,
  type MatchConfig,
  type PlayerInput,
  type SimEvent,
  type TurnPhase,
  UNIT_START_HP,
} from '../src/sim/game/Types';
import { createRng } from '../src/sim/voxel/Prng';
import { findSpawnPoints } from '../src/sim/voxel/SpawnValidator';
import type { VoxelGrid } from '../src/sim/voxel/VoxelGrid';

const DEFAULT_GRACE_MS = 60_000;
const DEFAULT_IDLE_LOBBY_MS = 60_000;
const DEFAULT_FINISHED_ROOM_MS = 600_000;
const MAX_HUMAN_PLAYERS = 4;
const MAX_WATCHERS = 8;
const SIM_INTERVAL_MS = 16;
const MAX_SIM_ACCUMULATOR = FIXED_DT * 6;
const BROADCAST_TICK_STRIDE = 3; // 60Hz / 3 = 20Hz
const OFFLINE_TURN_TIMER_CAP = 10;
/** Long enough to reload on the end screen, short enough that nobody is stuck waiting for an absent host. */
const MATCH_OVER_GRACE_MS = 10_000;

const DEFAULT_TEAM_NAMES = ['Red Squad', 'Blue Squad', 'Gold Squad', 'Teal Squad'] as const;
const DEFAULT_TEAM_NATIONS: readonly (readonly string[])[] = [
  ['poland', 'usa', 'uk'],
  ['france', 'germany', 'japan'],
  EXTRA_TEAM_NATIONS[0],
  EXTRA_TEAM_NATIONS[1],
];
const defaultNations = (teamIndex: number): string[] => [...(DEFAULT_TEAM_NATIONS[teamIndex] ?? DEFAULT_TEAM_NATIONS[0])];

const IDLE_INPUT: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

const IMMEDIATE_EVENT_TYPES = new Set<SimEvent['type']>([
  'EXPLOSION',
  'WEAPON_FIRED',
  'UNIT_DAMAGED',
  'UNIT_DROWNED',
  'MINE_TRIGGERED',
  'TELEPORT',
  'TURN_STARTED',
  'MATCH_ENDED',
  'FIRE_SHATTER',
  'GAS_RELEASE',
  'JUMP',
  'SHOTGUN_TRACE',
  'SNIPER_TRACE',
  'SMG_TRACE',
  'MELEE_STRIKE',
  'BAT_SWING',
  'DISASTER_WARNING',
  'OBELISK_SLAM',
  'BOMB_EMBEDDED',
  'NUKE_DETONATED',
  'FORT_BUILDING_BUILT',
  'FORT_BUILDING_REPAIRED',
  'FORT_BUILDING_COLLAPSED',
  'FORT_KEEP_DESTROYED',
  'FORT_TURRET_FIRE',
  'FORT_DEPOT_RESUPPLY',
  'FORT_WONDER_TICK',
]);

interface RoomPlayer {
  playerId: string;
  name: string;
  reconnectToken: string;
  teamIndex: number | null;
  ready: boolean;
  connected: boolean;
  socket: WebSocket | null;
  joinedOrder: number;
  graceEndsAt: number | null;
  graceTimer: ReturnType<typeof setTimeout> | null;
  cpuTakeover: boolean;
  pendingHumanReclaim: boolean;
  /** Joined a running match to look on: has no team and cannot act. */
  watching?: boolean;
}

interface HumanInputState {
  lastSeq: number;
  moveX: number;
  moveZ: number;
  jumpHeld: boolean;
  fireHeld: boolean;
  latchedJumpPressed: boolean;
  latchedFirePressed: boolean;
  latchedBackflipPressed: boolean;
  latchedLongJumpPressed: boolean;
  reel: number;
  /** Client-reported charge from a release input, held until the next tick consumes it. */
  latchedReleaseCharge: number | undefined;
  aimMode: 'absolute' | 'delta';
  aimYaw: number;
  aimPitch: number;
  pendingAimDeltaYaw: number;
  pendingAimDeltaPitch: number;
  hasPendingAbsoluteAim: boolean;
  strafe: boolean;
}

export interface GameRoomOptions {
  roomCode: string;
  graceMs?: number;
  idleLobbyMs?: number;
  finishedRoomMs?: number;
  onClose?: (roomCode: string) => void;
  /** Resolves a saved team from the server's own library; null = not found. */
  loadLibraryTeam?: (id: string) => Promise<SavedTeam | null>;
  /** Resolves a custom country from the server's own library; null = not found. */
  loadLibraryCountry?: (id: string) => Promise<CustomCountry | null>;
}

export type JoinRoomResult =
  | { ok: true; playerId: string; replacedSocket: WebSocket | null; watching?: boolean }
  | { ok: false; code: string; message: string };

function createEmptyHumanInput(): HumanInputState {
  return {
    lastSeq: -1,
    moveX: 0,
    moveZ: 0,
    jumpHeld: false,
    fireHeld: false,
    latchedJumpPressed: false,
    latchedFirePressed: false,
    latchedBackflipPressed: false,
    latchedLongJumpPressed: false,
    reel: 0,
    latchedReleaseCharge: undefined,
    aimMode: 'absolute',
    aimYaw: 0,
    aimPitch: 0,
    pendingAimDeltaYaw: 0,
    pendingAimDeltaPitch: 0,
    hasPendingAbsoluteAim: false,
    strafe: false,
  };
}

function tokensEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendJson(ws: WebSocket | null, msg: ServerMessage): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // Ignore transient send failures; close handler will clean up
  }
}

function cloneCountryMapConfig(cfg: CountryMapConfig): CountryMapConfig {
  return {
    layout: cfg.layout,
    countries: cfg.countries.slice(),
    ...(cfg.useTeamCountries ? { useTeamCountries: true } : {}),
  };
}

function createDefaultSlot(
  teamIndex: number,
  kind: 'human' | 'cpu',
  cpuDifficulty: 'easy' | 'normal' | 'hard' = 'normal',
): RoomTeamSlotState {
  return {
    teamIndex,
    kind,
    cpuDifficulty,
    name: DEFAULT_TEAM_NAMES[teamIndex] ?? `Team ${teamIndex + 1}`,
    color: TEAM_COLORS[teamIndex] ?? TEAM_COLORS[0],
    nations: defaultNations(teamIndex),
    ballNames: [],
    graveStyle: 'headstone',
    victorySound: 'fanfare',
    loserSound: 'trombone',
    media: {},
    customNations: {},
    playerId: null,
    rosterSeq: 0,
  };
}

/** Drops a slot's custom nations (and their names); falls back to the slot's defaults if none are left. */
function resetCustomNations(slot: RoomTeamSlotState): void {
  if (slot.nations.some(isCustomNationId)) {
    const keep = slot.nations.flatMap((n, i) => (isCustomNationId(n) ? [] : [i]));
    if (slot.ballNames.length > 0) slot.ballNames = keep.map((i) => slot.ballNames[i] ?? '');
    if (slot.ballSkins) slot.ballSkins = keep.map((i) => slot.ballSkins![i] ?? 'classic');
    slot.nations = keep.map((i) => slot.nations[i]);
    if (slot.nations.length === 0) {
      slot.nations = defaultNations(slot.teamIndex);
      slot.ballNames = [];
      delete slot.ballSkins;
    }
  }
  slot.customNations = {};
}

/**
 * Authoritative multiplayer room managing the `LOBBY -> PLAYING -> MATCH_OVER -> LOBBY`
 * lifecycle, 60Hz fixed-timestep `MatchEngine` loop, 20Hz per-team Fog-filtered broadcasts,
 * custom `.cbmap` validation, mid-match grace reconnects, Normal CPU takeover, and safe reclaim.
 */
export class GameRoom {
  readonly roomCode: string;

  private readonly graceMs: number;
  private readonly idleLobbyMs: number;
  private readonly finishedRoomMs: number;
  private readonly loadLibraryTeam?: (id: string) => Promise<SavedTeam | null>;
  private readonly loadLibraryCountry?: (id: string) => Promise<CustomCountry | null>;
  private readonly onCloseCallback?: (roomCode: string) => void;

  private status: RoomStatus = 'LOBBY';
  private hostPlayerId = '';
  private nextJoinOrder = 1;
  private readonly watcherTokens = new Set<string>();
  private closed = false;

  private configSummary: RoomConfigSummary = {
    gameMode: 'classic',
    stripStyle: 'random',
    ropeAnchors: false,
    sea: 'random',
    fortTemplate: 'twin_citadels',
    preset: DEFAULT_ISLAND_PRESET,
    biome: 'temperate',
    mapSize: 'small',
    seed: crypto.randomBytes(4).toString('hex'),
    turnSeconds: 45,
    retreatSeconds: 5,
    ballSelect: true,
    gunGame: false,
    startHp: 100,
    ammo: {},
    suddenDeathRound: 10,
    suddenDeathOneHp: false,
    crateIntervalTurns: 3,
    fogOfWar: false,
    fogVisionRadius: DEFAULT_FOG_VISION_RADIUS,
    superWeapons: 'crates',
  };

  private customGrid: VoxelGrid | null = null;
  private customMapData: CustomMapData | null = null;
  private customMapSummary: CustomMapSummary | null = null;

  private teamSlots: RoomTeamSlotState[] = [
    createDefaultSlot(0, 'human', 'normal'),
    createDefaultSlot(1, 'human', 'normal'),
  ];

  private readonly players = new Map<string, RoomPlayer>();

  // Active match runtime
  private engine: MatchEngine | null = null;
  private cpuPlanner: CpuPlanner = new CpuPlanner();
  private simInterval: ReturnType<typeof setInterval> | null = null;
  private lastSimStepMs = 0;
  private simAccumulator = 0;
  private tick = 0;
  private ticksSinceBroadcast = 0;
  private pendingEvents: SimEvent[] = [];
  private readonly lastPhraseAt = new Map<number, number>();
  private pendingVoxelDeltas: number[] = [];
  private forceImmediateBroadcast = false;
  private humanInput: HumanInputState = createEmptyHumanInput();
  /** Time taken off the running turn while its player was away. */
  private clockCut: { turn: number; seconds: number } | null = null;

  // Room eviction timers
  private idleLobbyTimer: ReturnType<typeof setTimeout> | null = null;
  private finishedRoomTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: GameRoomOptions) {
    this.roomCode = options.roomCode;
    this.graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
    this.idleLobbyMs = options.idleLobbyMs ?? DEFAULT_IDLE_LOBBY_MS;
    this.finishedRoomMs = options.finishedRoomMs ?? DEFAULT_FINISHED_ROOM_MS;
    this.loadLibraryTeam = options.loadLibraryTeam;
    this.loadLibraryCountry = options.loadLibraryCountry;
    this.onCloseCallback = options.onClose;
  }

  getStatus(): RoomStatus {
    return this.status;
  }

  isClosed(): boolean {
    return this.closed;
  }

  getConnectedHumanCount(): number {
    let count = 0;
    for (const p of this.players.values()) {
      if (p.connected && !p.watching) count++;
    }
    return count;
  }

  /** Creates the initial Host player in this newly created room. */
  addHostPlayer(ws: WebSocket, playerName: string): string {
    const playerId = this.generatePlayerId();
    const reconnectToken = this.generateReconnectToken();

    const player: RoomPlayer = {
      playerId,
      name: playerName,
      reconnectToken,
      teamIndex: 0,
      ready: false,
      connected: true,
      socket: ws,
      joinedOrder: this.nextJoinOrder++,
      graceEndsAt: null,
      graceTimer: null,
      cpuTakeover: false,
      pendingHumanReclaim: false,
    };

    this.players.set(playerId, player);
    this.hostPlayerId = playerId;
    this.teamSlots[0].playerId = playerId;
    this.clearIdleTimers();

    sendJson(ws, {
      type: 'session_assigned',
      roomCode: this.roomCode,
      playerId,
      reconnectToken,
      localTeamIndex: player.teamIndex,
    });
    this.broadcastRoomState();
    return playerId;
  }

  /** Joins as a new player in LOBBY or reconnects an existing player via `reconnectToken`. */
  joinPlayer(ws: WebSocket, playerName: string, reconnectToken?: string, watch = false): JoinRoomResult {
    if (this.closed) {
      return { ok: false, code: 'ROOM_CLOSED', message: 'Room is closed.' };
    }

    // a watcher has no team to take back: outside the lobby their token only starts them watching again
    let returningWatcher = false;
    let replacedSocket: WebSocket | null = null;
    if (reconnectToken !== undefined) {
      const held = [...this.players.values()].find((p) => tokensEqual(p.reconnectToken, reconnectToken));
      returningWatcher = held ? held.watching === true && this.status !== 'LOBBY' : this.watcherTokens.has(reconnectToken);
      if (!returningWatcher) return this.handleReconnect(ws, playerName, reconnectToken);
      this.watcherTokens.delete(reconnectToken);
      if (held) {
        replacedSocket = held.socket !== ws ? held.socket : null;
        this.players.delete(held.playerId);
      }
      watch = true;
    }

    if (this.status !== 'LOBBY') {
      if (watch) {
        const result = this.addWatcher(ws, playerName);
        return result.ok ? { ...result, replacedSocket } : result;
      }
      return {
        ok: false,
        code: 'MATCH_IN_PROGRESS',
        message: 'Match is already in progress.',
      };
    }

    const openSlot = this.teamSlots.find((s) => s.kind === 'human' && s.playerId === null);
    const staysWatching = returningWatcher && !openSlot;
    if (!staysWatching && [...this.players.values()].filter((p) => !p.watching).length >= MAX_HUMAN_PLAYERS) {
      return { ok: false, code: 'ROOM_FULL', message: 'Room is full.' };
    }

    const playerId = this.generatePlayerId();
    const token = this.generateReconnectToken();
    const assignedTeamIndex = openSlot ? openSlot.teamIndex : null;

    const player: RoomPlayer = {
      playerId,
      name: playerName,
      reconnectToken: token,
      teamIndex: assignedTeamIndex,
      ready: false,
      connected: true,
      socket: ws,
      joinedOrder: this.nextJoinOrder++,
      graceEndsAt: null,
      graceTimer: null,
      cpuTakeover: false,
      pendingHumanReclaim: false,
      watching: staysWatching,
    };

    this.players.set(playerId, player);
    if (openSlot) {
      openSlot.playerId = playerId;
    }
    if (!this.hostPlayerId || !this.players.has(this.hostPlayerId)) {
      this.hostPlayerId = playerId;
    }
    this.clearIdleTimers();

    sendJson(ws, {
      type: 'session_assigned',
      roomCode: this.roomCode,
      playerId,
      reconnectToken: token,
      localTeamIndex: player.teamIndex,
    });
    this.broadcastRoomState();
    return { ok: true, playerId, replacedSocket: null };
  }

  private addWatcher(ws: WebSocket, playerName: string): JoinRoomResult {
    const engine = this.engine;
    if (!engine) return { ok: false, code: 'ROOM_CLOSED', message: 'Room is closed.' };
    // Any feed a watcher gets, a player could open in a second window to spy with.
    if (engine.fog.enabled) {
      return { ok: false, code: 'WATCH_UNAVAILABLE', message: 'This match uses fog of war, so it can’t be watched.' };
    }
    if ([...this.players.values()].filter((p) => p.watching).length >= MAX_WATCHERS) {
      return { ok: false, code: 'ROOM_FULL', message: 'Too many people are already watching.' };
    }
    const player: RoomPlayer = {
      playerId: this.generatePlayerId(),
      name: playerName,
      reconnectToken: this.generateReconnectToken(),
      teamIndex: null,
      ready: false,
      connected: true,
      socket: ws,
      joinedOrder: this.nextJoinOrder++,
      graceEndsAt: null,
      graceTimer: null,
      cpuTakeover: false,
      pendingHumanReclaim: false,
      watching: true,
    };
    this.players.set(player.playerId, player);
    sendJson(ws, {
      type: 'session_assigned',
      roomCode: this.roomCode,
      playerId: player.playerId,
      reconnectToken: player.reconnectToken,
      localTeamIndex: null,
    });
    this.broadcastRoomState();
    this.sendMatchInitToPlayer(player, -1, this.buildRleTerrainInit(engine.grid));
    this.broadcastNotice(`${player.name} is watching`, 'info');
    return { ok: true, playerId: player.playerId, replacedSocket: null, watching: true };
  }

  private handleReconnect(
    ws: WebSocket,
    playerName: string,
    reconnectToken: string,
  ): JoinRoomResult {
    let matched: RoomPlayer | null = null;
    for (const candidate of this.players.values()) {
      if (tokensEqual(candidate.reconnectToken, reconnectToken)) {
        matched = candidate;
        break;
      }
    }

    if (!matched) {
      return {
        ok: false,
        code: 'INVALID_TOKEN',
        message: 'Invalid or expired reconnect token.',
      };
    }

    const replacedSocket = matched.socket && matched.socket !== ws ? matched.socket : null;
    matched.socket = ws;
    matched.connected = true;
    if (this.status === 'LOBBY') {
      matched.name = playerName;
    }
    this.clearPlayerGraceTimer(matched);
    this.clearIdleLobbyTimer();

    if (this.status === 'PLAYING' && this.engine) {
      if (matched.cpuTakeover && matched.teamIndex !== null) {
        const team = this.engine.teams[matched.teamIndex];
        const isMidTurn =
          this.engine.activeTeamIndex === matched.teamIndex &&
          (this.engine.phase === 'ACTING' ||
            this.engine.phase === 'RETREAT' ||
            this.engine.phase === 'RESOLVING');

        if (isMidTurn) {
          matched.pendingHumanReclaim = true;
          this.broadcastNotice(
            `${matched.name} reconnected — reclaiming control next turn`,
            'info',
          );
        } else {
          matched.cpuTakeover = false;
          matched.pendingHumanReclaim = false;
          if (team) {
            team.isCpu = false;
          }
          if (matched.teamIndex === this.engine.activeTeamIndex) {
            this.resetHumanInput();
          }
          this.forceImmediateBroadcast = true;
          this.broadcastNotice(`${matched.name} reclaimed control`, 'info');
        }
      } else {
        if (matched.teamIndex === this.engine.activeTeamIndex) {
          this.resetHumanInput();
          this.giveBackClock(this.engine);
        }
        this.broadcastNotice(`${matched.name} reconnected`, 'info');
      }

      if (this.simInterval === null && this.engine.phase !== 'MATCH_OVER') {
        this.startSimLoop();
      }
    }

    sendJson(ws, {
      type: 'session_assigned',
      roomCode: this.roomCode,
      playerId: matched.playerId,
      reconnectToken: matched.reconnectToken,
      localTeamIndex: matched.teamIndex,
    });
    this.broadcastRoomState();

    if ((this.status === 'PLAYING' || this.status === 'MATCH_OVER') && this.engine) {
      const teamIdx = matched.teamIndex ?? 0;
      const terrain = this.buildRleTerrainInit(this.engine.grid);
      this.sendMatchInitToPlayer(matched, teamIdx, terrain);
      if (this.engine.fog.enabled) {
        this.engine.fog.consumeTeamDirty(teamIdx);
      }
    }

    return { ok: true, playerId: matched.playerId, replacedSocket };
  }

  /** Handles all room-scoped client messages for a connected player. */
  handleMessage(playerId: string, msg: ClientMessage): void {
    if (this.closed) return;
    const player = this.players.get(playerId);
    if (!player || !player.connected) return;
    if (player.watching && this.status !== 'LOBBY' && msg.type !== 'leave_room') return;

    switch (msg.type) {
      case 'leave_room':
        this.handleLeaveRoom(player);
        break;
      case 'update_room_config':
        this.handleUpdateRoomConfig(player, msg);
        break;
      case 'set_custom_map':
        this.handleSetCustomMap(player, msg.mapJson);
        break;
      case 'select_team':
        this.handleSelectTeam(player, msg.teamIndex);
        break;
      case 'update_team_roster':
        this.handleUpdateTeamRoster(player, msg);
        break;
      case 'load_library_team':
        this.handleLoadLibraryTeam(player, msg.teamId).catch((err) => {
          console.error('load_library_team failed', err);
        });
        break;
      case 'add_library_country':
        this.handleAddLibraryCountry(player, msg.countryId).catch((err) => {
          console.error('add_library_country failed', err);
        });
        break;
      case 'set_ready':
        this.handleSetReady(player, msg.ready);
        break;
      case 'kick_player':
        this.handleKickPlayer(player, msg.playerId);
        break;
      case 'start_match':
        this.handleStartMatch(player);
        break;
      case 'rematch':
        this.handleRematch(player);
        break;
      case 'input':
        this.handleInput(player, msg);
        break;
      case 'action':
        this.handleAction(player, msg);
        break;
      default:
        break;
    }
  }

  /** Handles unexpected WebSocket close for a bound player socket. */
  handleSocketClose(playerId: string, closingSocket: WebSocket): void {
    if (this.closed) return;
    const player = this.players.get(playerId);
    if (!player) return;
    // Ignore close events from stale sockets that were already replaced by a reconnect
    if (player.socket !== closingSocket) return;

    player.socket = null;
    if (player.watching) return this.removeWatcher(player);

    if (this.status === 'LOBBY') return this.giveUpSeat(player);

    // A drop in a match, or on its end screen, holds the seat for a while
    player.connected = false;
    player.pendingHumanReclaim = false;
    this.holdSeat(player);

    if (
      this.status === 'PLAYING' &&
      this.engine &&
      player.teamIndex !== null &&
      this.engine.activeTeamIndex === player.teamIndex &&
      !this.engine.teams[player.teamIndex]?.isCpu
    ) {
      this.resetHumanInput();
      this.engine.cancelCharge();
      this.capOfflineClock(this.engine);
      this.forceImmediateBroadcast = true;
    }

    if (this.getConnectedHumanCount() === 0) {
      this.stopSimLoop();
    }

    this.broadcastNotice(`${player.name} disconnected — waiting for reconnect`, 'warn');
    this.broadcastRoomState();
  }

  /** Permanently closes this room, stops timers/loops, and releases `VoxelGrid`. */
  close(): void {
    if (this.closed) return;
    this.closed = true;

    this.stopSimLoop();
    this.clearIdleTimers();

    for (const player of this.players.values()) {
      this.clearPlayerGraceTimer(player);
      if (player.watching && player.connected) {
        sendJson(player.socket, { type: 'error', code: 'ROOM_CLOSED', message: 'The match you were watching has ended.' });
      }
      player.socket = null;
      player.connected = false;
    }
    this.players.clear();
    this.engine = null;
    this.customGrid = null;
    this.customMapData = null;

    if (this.onCloseCallback) {
      this.onCloseCallback(this.roomCode);
    }
  }

  private removeWatcher(player: RoomPlayer): void {
    this.watcherTokens.add(player.reconnectToken);
    // ponytail: the last 64 departed watchers can come back by token; more than that is churn
    if (this.watcherTokens.size > 64) this.watcherTokens.delete(this.watcherTokens.values().next().value!);
    player.socket = null;
    player.connected = false;
    this.players.delete(player.playerId);
    this.broadcastRoomState();
  }

  private handleLeaveRoom(player: RoomPlayer): void {
    if (player.watching) return this.removeWatcher(player);
    const name = player.name;
    const teamIndex = player.teamIndex;
    this.clearPlayerGraceTimer(player);
    player.socket = null;
    player.connected = false;

    if (this.status !== 'PLAYING') return this.giveUpSeat(player);

    // PLAYING: intentional leave skips grace and immediately hands team to Normal CPU
    this.removePlayerRecord(player);

    if (this.engine && teamIndex !== null) {
      const team = this.engine.teams[teamIndex];
      if (team) {
        team.isCpu = true;
        team.cpuDifficulty = 'normal';
      }
      if (this.engine.activeTeamIndex === teamIndex) {
        this.resetHumanInput();
        this.engine.cancelCharge();
        this.engine.releaseRope();
        this.engine.detachPogo();
        this.cpuPlanner.resetForTurn(this.engine);
      }
      this.forceImmediateBroadcast = true;
    }

    this.migrateHostIfNeeded();

    if (this.getConnectedHumanCount() === 0) {
      if (!this.hasActiveGraceTimers()) {
        this.close();
        return;
      }
      this.stopSimLoop();
    }

    this.broadcastNotice(`${name} left — Normal CPU took over`, 'warn');
    this.broadcastRoomState();
    this.flushImmediateTickIfPlaying();
  }

  private holdSeat(player: RoomPlayer): void {
    this.clearPlayerGraceTimer(player);
    const graceMs = this.status === 'MATCH_OVER' ? Math.min(this.graceMs, MATCH_OVER_GRACE_MS) : this.graceMs;
    player.graceEndsAt = Date.now() + graceMs;
    player.graceTimer = setTimeout(() => this.onGraceExpired(player.playerId), graceMs);
  }

  /** Outside a running match: takes the player out of the room, and closes it when nobody is left. */
  private giveUpSeat(player: RoomPlayer): void {
    this.removePlayerRecord(player);
    this.migrateHostIfNeeded();
    if (this.getConnectedHumanCount() > 0) {
      this.broadcastNotice(`${player.name} left the room`, 'info');
      this.broadcastRoomState();
    } else if (this.status === 'LOBBY') {
      this.scheduleIdleLobbyEviction();
    } else if (!this.hasActiveGraceTimers()) {
      this.close();
    }
  }

  /** Nobody should wait a whole turn for a player who is away. */
  private capOfflineClock(engine: MatchEngine): void {
    const seconds = engine.turnTimer - OFFLINE_TURN_TIMER_CAP;
    if (seconds <= 0) return;
    engine.turnTimer = OFFLINE_TURN_TIMER_CAP;
    this.clockCut = { turn: engine.turnCount, seconds };
  }

  /** Back within the same turn: the clock then stands where it would have without the drop. */
  private giveBackClock(engine: MatchEngine): void {
    if (this.clockCut?.turn === engine.turnCount && engine.turnTimer > 0) {
      engine.turnTimer += this.clockCut.seconds;
    }
    this.clockCut = null;
  }

  private onGraceExpired(playerId: string): void {
    if (this.closed) return;
    const player = this.players.get(playerId);
    if (!player || player.connected) return;
    if (this.status !== 'PLAYING') return this.giveUpSeat(player);

    player.graceTimer = null;
    player.graceEndsAt = null;
    player.cpuTakeover = true;
    player.pendingHumanReclaim = false;

    if (this.engine && player.teamIndex !== null) {
      const team = this.engine.teams[player.teamIndex];
      if (team) {
        team.isCpu = true;
        team.cpuDifficulty = 'normal';
      }
      if (this.engine.activeTeamIndex === player.teamIndex) {
        this.resetHumanInput();
        this.engine.cancelCharge();
        this.engine.releaseRope();
        this.engine.detachPogo();
        this.cpuPlanner.resetForTurn(this.engine);
      }
      this.forceImmediateBroadcast = true;
    }

    if (player.playerId === this.hostPlayerId) {
      this.migrateHostIfNeeded();
    }

    if (this.getConnectedHumanCount() === 0 && !this.hasActiveGraceTimers()) {
      this.close();
      return;
    }

    this.broadcastNotice(`${player.name} timed out — Normal CPU took over`, 'warn');
    this.broadcastRoomState();
    this.flushImmediateTickIfPlaying();
  }

  private handleUpdateRoomConfig(player: RoomPlayer, patch: RoomConfigPatch): void {
    if (!this.requireHost(player)) return;
    if (!this.requireStatus(player, 'LOBBY')) return;

    if (patch.teamSlots !== undefined) {
      // Reject shrinking if a dropped slot holds a connected human
      for (let i = patch.teamSlots.length; i < this.teamSlots.length; i++) {
        const slot = this.teamSlots[i];
        if (slot.playerId !== null) {
          sendJson(player.socket, {
            type: 'error',
            code: 'SLOT_OCCUPIED',
            message: `Cannot remove Team ${i + 1} while a player occupies it.`,
          });
          return;
        }
      }

      // Reject switching an occupied human slot to CPU
      for (let i = 0; i < Math.min(patch.teamSlots.length, this.teamSlots.length); i++) {
        const existing = this.teamSlots[i];
        const nextCfg = patch.teamSlots[i];
        if (existing.playerId !== null && nextCfg.kind === 'cpu') {
          sendJson(player.socket, {
            type: 'error',
            code: 'SLOT_OCCUPIED',
            message: `Cannot convert Team ${i + 1} to CPU while a player occupies it.`,
          });
          return;
        }
      }

      const nextSlots: RoomTeamSlotState[] = [];
      for (let i = 0; i < patch.teamSlots.length; i++) {
        const cfg = patch.teamSlots[i];
        const prev = this.teamSlots[i];
        if (prev) {
          const next = {
            ...prev,
            teamIndex: i,
            kind: cfg.kind,
            media: cfg.kind === prev.kind ? prev.media : {},
            cpuDifficulty: cfg.cpuDifficulty ?? prev.cpuDifficulty,
          };
          if (cfg.kind !== prev.kind) resetCustomNations(next);
          nextSlots.push(next);
        } else {
          nextSlots.push(createDefaultSlot(i, cfg.kind, cfg.cpuDifficulty ?? 'normal'));
        }
      }
      this.teamSlots = nextSlots;
    }

    if (patch.gameMode !== undefined) {
      const enteringSide = patch.gameMode === 'side' && this.configSummary.gameMode !== 'side';
      this.configSummary.gameMode = patch.gameMode;
      // Fog starts off on entering Side View
      if (enteringSide) this.configSummary.fogOfWar = false;
      // A custom map that does not fit the new mode is dropped: side view maps are Side View only
      if (
        this.customMapSummary !== null &&
        (!this.customMapFitsMode() ||
          (patch.gameMode === 'forts' && (this.customMapSummary.fortTeamCount ?? 0) < 2))
      ) {
        this.customGrid = null;
        this.customMapData = null;
        this.customMapSummary = null;
      }
    }
    if (patch.stripStyle !== undefined) this.configSummary.stripStyle = patch.stripStyle;
    if (patch.ropeAnchors !== undefined) this.configSummary.ropeAnchors = patch.ropeAnchors;
    if (patch.sea !== undefined) this.configSummary.sea = patch.sea;
    if (patch.fortTemplate !== undefined) {
      this.configSummary.fortTemplate = patch.fortTemplate;
    }

    if (this.customMapSummary === null) {
      if (patch.preset !== undefined) this.configSummary.preset = patch.preset;
      if (patch.biome !== undefined) this.configSummary.biome = patch.biome;
      if (patch.mapSize !== undefined) this.configSummary.mapSize = patch.mapSize;
      if (patch.countryMap !== undefined) {
        this.configSummary.countryMap = cloneCountryMapConfig(patch.countryMap);
      }
      if (this.configSummary.preset === 'country' && this.configSummary.countryMap === undefined) {
        this.configSummary.countryMap = { layout: 'single', countries: ['italy'] };
      }
    }
    if (patch.seed !== undefined) this.configSummary.seed = patch.seed;
    if (patch.turnSeconds !== undefined) this.configSummary.turnSeconds = patch.turnSeconds;
    if (patch.retreatSeconds !== undefined) this.configSummary.retreatSeconds = patch.retreatSeconds;
    if (patch.ballSelect !== undefined) this.configSummary.ballSelect = patch.ballSelect;
    if (patch.gunGame !== undefined) this.configSummary.gunGame = patch.gunGame;
    if (patch.startHp !== undefined) this.configSummary.startHp = patch.startHp;
    if (patch.ammo !== undefined) this.configSummary.ammo = patch.ammo;
    if (patch.suddenDeathRound !== undefined) {
      this.configSummary.suddenDeathRound = patch.suddenDeathRound;
    }
    if (patch.suddenDeathOneHp !== undefined) {
      this.configSummary.suddenDeathOneHp = patch.suddenDeathOneHp;
    }
    if (patch.crateIntervalTurns !== undefined) {
      this.configSummary.crateIntervalTurns = patch.crateIntervalTurns;
    }
    if (patch.fogOfWar !== undefined) this.configSummary.fogOfWar = patch.fogOfWar;
    if (patch.fogVisionRadius !== undefined) {
      this.configSummary.fogVisionRadius = patch.fogVisionRadius;
    }
    if (patch.superWeapons !== undefined) {
      this.configSummary.superWeapons = patch.superWeapons;
    }
    // Forts has no gun game, however the host got there
    if (this.configSummary.gameMode === 'forts' && this.configSummary.gunGame) {
      this.configSummary.gunGame = false;
      if (this.configSummary.startHp === GUN_GAME_HP) this.configSummary.startHp = UNIT_START_HP;
    }

    this.resetNonHostReady();
    this.broadcastRoomState();
  }

  private customMapFitsMode(): boolean {
    return (this.customMapSummary?.view === 'side') === (this.configSummary.gameMode === 'side');
  }

  private handleSetCustomMap(player: RoomPlayer, mapJson: string | null): void {
    if (!this.requireHost(player)) return;
    if (!this.requireStatus(player, 'LOBBY')) return;

    if (mapJson === null) {
      this.customGrid = null;
      this.customMapData = null;
      this.customMapSummary = null;
      this.resetNonHostReady();
      this.broadcastRoomState();
      return;
    }

    const parsed = parseCustomMapJson(mapJson);
    if (!parsed.ok) {
      sendJson(player.socket, {
        type: 'error',
        code: 'INVALID_MAP',
        message: parsed.error,
      });
      return;
    }

    if ((parsed.map.view === 'side') !== (this.configSummary.gameMode === 'side')) {
      sendJson(player.socket, {
        type: 'error',
        code: 'INVALID_MAP',
        message: 'That map is for a different game mode.',
      });
      return;
    }

    const validSpawns = findSpawnPoints(
      parsed.grid,
      2,
      parsed.map.waterLevel,
      createRng('validate-custom'),
    );
    if (validSpawns.length < 2) {
      sendJson(player.socket, {
        type: 'error',
        code: 'INVALID_MAP',
        message: 'Custom map must have at least 2 valid dry spawn points above water level.',
      });
      return;
    }

    const fortTeamCount =
      parsed.map.fortSlots && parsed.map.fortSlots.length > 0
        ? validateCustomFortSlots(parsed.map.fortSlots, parsed.grid, parsed.map.waterLevel)
            .teamCount
        : 0;

    this.customGrid = parsed.grid;
    this.customMapData = parsed.map;
    this.customMapSummary = {
      name: parsed.map.name,
      mapSize: parsed.map.mapSize,
      ...(parsed.map.view ? { view: parsed.map.view } : {}),
      biome: parsed.map.biome,
      waterLevel: parsed.map.waterLevel,
      spawnCount: parsed.map.spawns.length,
      byteSize: Buffer.byteLength(mapJson, 'utf8'),
      fortTeamCount,
    };
    if (this.configSummary.gameMode === 'forts' && fortTeamCount < 2) {
      this.configSummary.gameMode = 'classic';
    }
    this.configSummary.biome = parsed.map.biome;
    this.configSummary.mapSize = parsed.map.mapSize;

    this.resetNonHostReady();
    this.broadcastRoomState();
  }

  private handleSelectTeam(player: RoomPlayer, teamIndex: number): void {
    if (!this.requireStatus(player, 'LOBBY')) return;
    const targetSlot = this.teamSlots[teamIndex];
    if (!targetSlot) {
      sendJson(player.socket, {
        type: 'error',
        code: 'INVALID_TEAM',
        message: 'Selected team slot does not exist.',
      });
      return;
    }
    if (targetSlot.kind !== 'human') {
      sendJson(player.socket, {
        type: 'error',
        code: 'SLOT_OCCUPIED',
        message: 'That team slot is assigned to a CPU.',
      });
      return;
    }
    if (targetSlot.playerId !== null && targetSlot.playerId !== player.playerId) {
      sendJson(player.socket, {
        type: 'error',
        code: 'SLOT_OCCUPIED',
        message: 'That team slot is already occupied.',
      });
      return;
    }

    if (player.teamIndex !== null && player.teamIndex !== teamIndex) {
      const prevSlot = this.teamSlots[player.teamIndex];
      if (prevSlot && prevSlot.playerId === player.playerId) {
        this.vacateSlot(prevSlot);
      }
      if (player.playerId !== this.hostPlayerId) {
        player.ready = false;
      }
    }

    if (targetSlot.playerId === null) {
      targetSlot.media = {};
      resetCustomNations(targetSlot);
    }
    targetSlot.playerId = player.playerId;
    player.teamIndex = teamIndex;
    player.watching = false;
    this.broadcastRoomState();
  }

  private handleUpdateTeamRoster(
    player: RoomPlayer,
    patch: Partial<TeamIdentityPatch>,
  ): void {
    if (!this.requireStatus(player, 'LOBBY')) return;
    if (player.teamIndex === null) {
      sendJson(player.socket, {
        type: 'error',
        code: 'NO_TEAM',
        message: 'Claim a team slot before editing a roster.',
      });
      return;
    }

    const slot = this.teamSlots[player.teamIndex];
    if (!slot || slot.playerId !== player.playerId) {
      sendJson(player.socket, {
        type: 'error',
        code: 'FORBIDDEN',
        message: 'You can only edit your own team roster.',
      });
      return;
    }

    // Custom nations only enter via add_library_country / load_library_team; a patch may keep, drop or reorder them.
    if (patch.nations?.some((n) => isCustomNationId(n) && !slot.nations.includes(n))) {
      sendJson(player.socket, {
        type: 'error',
        code: 'CUSTOM_NATION_NOT_ALLOWED',
        message: 'Custom countries can only come from the library.',
      });
      return;
    }
    // Custom media only enters via load_library_team; a patch can only remove it, by name.
    for (const k of patch.removeMedia ?? []) delete slot.media[k];
    if (patch.name !== undefined) slot.name = patch.name;
    if (patch.nations !== undefined) {
      slot.nations = patch.nations.slice();
      // Names and skins are parallel to nations; an update that changes nations without them resets them.
      slot.ballNames = [];
      delete slot.ballSkins;
    }
    if (patch.ballNames !== undefined) slot.ballNames = patch.ballNames.slice(0, slot.nations.length);
    if (patch.ballSkins !== undefined) slot.ballSkins = patch.ballSkins.slice(0, slot.nations.length);
    if (patch.nations !== undefined) slot.customNations = cleanCustomNations(slot.customNations, slot.nations);
    if (patch.graveStyle !== undefined) slot.graveStyle = patch.graveStyle;
    if (patch.victorySound !== undefined) slot.victorySound = patch.victorySound;
    if (patch.loserSound !== undefined) slot.loserSound = patch.loserSound;
    if (patch.seq !== undefined) slot.rosterSeq = patch.seq;
    this.broadcastRoomState();
  }

  /** The player's own claimed human LOBBY slot, or null. */
  private ownLobbySlot(player: RoomPlayer): RoomTeamSlotState | null {
    if (this.closed || this.status !== 'LOBBY' || player.teamIndex === null) return null;
    const slot = this.teamSlots[player.teamIndex];
    return slot && slot.playerId === player.playerId && slot.kind === 'human' ? slot : null;
  }

  private async handleLoadLibraryTeam(player: RoomPlayer, teamId: string): Promise<void> {
    if (!this.requireStatus(player, 'LOBBY')) return;
    const before = this.ownLobbySlot(player);
    if (!before) {
      sendJson(player.socket, {
        type: 'error',
        code: 'FORBIDDEN',
        message: 'Claim a human team slot before loading a saved team.',
      });
      return;
    }
    const saved = this.loadLibraryTeam ? await this.loadLibraryTeam(teamId) : null;
    const slot = this.ownLobbySlot(player);
    if (!slot || slot !== before) return;
    if (!saved) {
      sendJson(player.socket, {
        type: 'error',
        code: 'TEAM_NOT_FOUND',
        message: 'That saved team was not found.',
      });
      return;
    }
    slot.name = saved.name;
    slot.nations = saved.nations.slice();
    slot.ballNames = saved.ballNames.slice();
    slot.ballSkins = saved.ballSkins?.slice();
    slot.graveStyle = saved.graveStyle;
    slot.victorySound = saved.victorySound;
    slot.loserSound = saved.loserSound;
    slot.media = { ...saved.media };
    slot.customNations = cleanCustomNations(saved.customNations, slot.nations);
    this.broadcastRoomState();
  }

  private async handleAddLibraryCountry(player: RoomPlayer, countryId: string): Promise<void> {
    if (!this.requireStatus(player, 'LOBBY')) return;
    const before = this.ownLobbySlot(player);
    const fail = (code: string, message: string) => sendJson(player.socket, { type: 'error', code, message });
    if (!before) return fail('FORBIDDEN', 'Claim a human team slot before adding a country.');
    const cap = teamSizeCap(this.teamSlots.length);
    if (before.nations.length >= cap) return fail('TEAM_FULL', 'Your team is full.');
    const country = this.loadLibraryCountry ? await this.loadLibraryCountry(countryId) : null;
    const slot = this.ownLobbySlot(player);
    if (!slot || slot !== before) return;
    if (!country) return fail('COUNTRY_NOT_FOUND', 'That country was not found.');
    if (slot.nations.length >= teamSizeCap(this.teamSlots.length)) return fail('TEAM_FULL', 'Your team is full.');
    const nid = customNationId(countryId);
    slot.nations.push(nid);
    if (slot.ballNames.length > 0) slot.ballNames.push('');
    slot.customNations[nid] = country;
    this.broadcastRoomState();
  }

  private handleSetReady(player: RoomPlayer, ready: boolean): void {
    if (!this.requireStatus(player, 'LOBBY')) return;
    if (player.playerId === this.hostPlayerId) return;
    player.ready = ready;
    this.broadcastRoomState();
  }

  private handleKickPlayer(host: RoomPlayer, targetPlayerId: string): void {
    if (!this.requireHost(host)) return;
    if (!this.requireStatus(host, 'LOBBY')) return;

    if (targetPlayerId === host.playerId) {
      sendJson(host.socket, {
        type: 'error',
        code: 'INVALID_TARGET',
        message: 'Host cannot kick themselves.',
      });
      return;
    }

    const target = this.players.get(targetPlayerId);
    if (!target) {
      sendJson(host.socket, {
        type: 'error',
        code: 'PLAYER_NOT_FOUND',
        message: 'Target player not found.',
      });
      return;
    }

    const targetSocket = target.socket;
    const targetName = target.name;
    this.removePlayerRecord(target);

    if (targetSocket) {
      sendJson(targetSocket, {
        type: 'error',
        code: 'KICKED',
        message: 'You were kicked from the room by the Host.',
      });
      try {
        targetSocket.close(1000, 'kicked');
      } catch {
        // Ignore already-closed sockets
      }
    }

    this.broadcastNotice(`${targetName} was kicked`, 'warn');
    this.broadcastRoomState();
  }

  private handleStartMatch(host: RoomPlayer): void {
    if (!this.requireHost(host)) return;
    if (!this.requireStatus(host, 'LOBBY')) return;

    if (this.teamSlots.length < 2 || this.teamSlots.length > 4) {
      sendJson(host.socket, {
        type: 'error',
        code: 'INVALID_CONFIG',
        message: 'Match requires 2 to 4 teams.',
      });
      return;
    }

    let connectedHumanCount = 0;
    for (const slot of this.teamSlots) {
      if (slot.kind === 'human') {
        if (slot.playerId === null) {
          sendJson(host.socket, {
            type: 'error',
            code: 'UNCLAIMED_SLOT',
            message: `Team ${slot.teamIndex + 1} is an unclaimed human slot.`,
          });
          return;
        }
        const occupant = this.players.get(slot.playerId);
        if (!occupant || !occupant.connected) {
          sendJson(host.socket, {
            type: 'error',
            code: 'UNCLAIMED_SLOT',
            message: `Team ${slot.teamIndex + 1} player is not connected.`,
          });
          return;
        }
        connectedHumanCount++;
        if (occupant.playerId !== this.hostPlayerId && !occupant.ready) {
          sendJson(host.socket, {
            type: 'error',
            code: 'NOT_READY',
            message: `${occupant.name} is not ready yet.`,
          });
          return;
        }
      }
    }

    for (const p of this.players.values()) {
      if (p.connected && p.teamIndex === null && !p.watching) {
        sendJson(host.socket, {
          type: 'error',
          code: 'NOT_READY',
          message: `${p.name} has not claimed a team slot yet.`,
        });
        return;
      }
    }

    if (connectedHumanCount < 1) {
      sendJson(host.socket, {
        type: 'error',
        code: 'INVALID_CONFIG',
        message: 'At least one human player is required to start.',
      });
      return;
    }

    if (this.configSummary.gameMode === 'forts' && this.customMapSummary !== null) {
      const fortTeamCount = this.customMapSummary.fortTeamCount ?? 0;
      if (fortTeamCount < this.teamSlots.length) {
        sendJson(host.socket, {
          type: 'error',
          code: 'INVALID_CONFIG',
          message: `This custom Fort map supports up to ${fortTeamCount} teams — remove extra teams or switch to Classic`,
        });
        return;
      }
    }

    if (this.customMapSummary !== null && !this.customMapFitsMode()) {
      sendJson(host.socket, {
        type: 'error',
        code: 'INVALID_CONFIG',
        message: 'That map is for a different game mode.',
      });
      return;
    }

    const isCustom = this.customGrid !== null && this.customMapData !== null;
    const isCustomForts =
      isCustom &&
      this.configSummary.gameMode === 'forts' &&
      Array.isArray(this.customMapData!.fortSlots) &&
      this.customMapData!.fortSlots.length > 0;
    const matchConfig: MatchConfig = {
      seed: this.configSummary.seed,
      preset: this.configSummary.preset,
      biome: isCustom ? this.customMapData!.biome : this.configSummary.biome,
      gameMode:
        isCustom && this.configSummary.gameMode !== 'side'
          ? isCustomForts
            ? 'forts'
            : 'classic'
          : this.configSummary.gameMode,
      fortTemplate: this.configSummary.fortTemplate,
      ...(this.configSummary.gameMode === 'side'
        ? { stripStyle: this.configSummary.stripStyle, ropeAnchors: this.configSummary.ropeAnchors }
        : !isCustom && this.configSummary.ropeAnchors
          ? { ropeAnchors: true }
          : {}),
      ...(isCustom ? {} : { sea: this.configSummary.sea }),
      mapSize: isCustom ? this.customMapData!.mapSize : this.configSummary.mapSize,
      ...(isCustom
        ? {
            customWaterLevel: this.customMapData!.waterLevel,
            customSpawns: this.customMapData!.spawns.map((s) => ({ ...s })),
            ...(isCustomForts
              ? {
                  customFortSlots: this.customMapData!.fortSlots!.map((s) => ({
                    ...s,
                    neighbors: s.neighbors.slice(),
                  })),
                }
              : {}),
            customMapId: this.customMapData!.id,
            customMapName: this.customMapData!.name,
          }
        : this.configSummary.countryMap
          ? { countryMap: cloneCountryMapConfig(this.configSummary.countryMap) }
          : {}),
      turnSeconds: this.configSummary.turnSeconds,
      retreatSeconds: this.configSummary.retreatSeconds,
      ballSelect: this.configSummary.ballSelect,
      gunGame: this.configSummary.gunGame,
      startHp: this.configSummary.startHp,
      ammo: { ...this.configSummary.ammo },
      suddenDeathRound: this.configSummary.suddenDeathRound,
      suddenDeathOneHp: this.configSummary.suddenDeathOneHp,
      crateIntervalTurns: this.configSummary.crateIntervalTurns,
      fogOfWar: this.configSummary.fogOfWar,
      fogVisionRadius: this.configSummary.fogVisionRadius,
      superWeapons: this.configSummary.superWeapons,
      teams: this.teamSlots.map((slot) =>
        capTeamRoster(
          {
            name: slot.name,
            color: slot.color,
            isCpu: slot.kind === 'cpu',
            cpuDifficulty: slot.cpuDifficulty,
            nations: slot.nations.slice(),
            ballNames: slot.ballNames.slice(),
            ...(slot.ballSkins && { ballSkins: slot.ballSkins.slice() }),
            graveStyle: slot.graveStyle,
            victorySound: slot.victorySound,
            loserSound: slot.loserSound,
            media: { ...slot.media },
          },
          this.teamSlots.length,
        ),
      ),
    };

    // Only ids the (capped) teams still use; the server is the sole source of definitions.
    matchConfig.customNations = cleanCustomNations(
      Object.assign({}, ...this.teamSlots.map((s) => s.customNations)),
      matchConfig.teams.flatMap((t) => t.nations),
    );

    const matchGrid = isCustom ? this.customGrid!.clone() : undefined;
    this.engine = new MatchEngine(matchConfig, matchGrid);
    this.engine.grid.enableDeltaTracking();
    this.cpuPlanner = new CpuPlanner();
    this.tick = 0;
    this.ticksSinceBroadcast = 0;
    this.pendingEvents = [];
    this.pendingVoxelDeltas = [];
    this.forceImmediateBroadcast = false;
    this.resetHumanInput();
    this.clockCut = null;
    this.clearIdleTimers();

    for (const p of this.players.values()) {
      p.cpuTakeover = false;
      p.pendingHumanReclaim = false;
      p.graceEndsAt = null;
      this.clearPlayerGraceTimer(p);
    }

    this.status = 'PLAYING';
    this.broadcastRoomState();

    const terrainInit: MatchTerrainInit =
      isCustom || matchConfig.gameMode === 'forts' || matchConfig.gameMode === 'side' ||
      // rocks are placed by ray maths, which browsers need not round alike: send the map itself
      matchConfig.ropeAnchors
        ? this.buildRleTerrainInit(this.engine.grid)
        : {
            kind: 'procedural',
            seed: matchConfig.seed,
            preset: matchConfig.preset,
            biome: matchConfig.biome,
            mapSize: matchConfig.mapSize ?? 'small',
            waterLevel: this.engine.waterLevel,
            ...(this.engine.resolvedCountryMap
              ? {
                  countryMap: {
                    layout: this.engine.resolvedCountryMap.layout,
                    countries: this.engine.resolvedCountryMap.countries.slice(),
                  },
                }
              : {}),
          };

    for (const p of this.players.values()) {
      if (p.connected && p.teamIndex !== null) {
        this.sendMatchInitToPlayer(p, p.teamIndex, terrainInit);
      } else if (p.connected && p.watching) {
        if (this.engine.fog.enabled) {
          sendJson(p.socket, { type: 'notice', text: 'This match uses fog of war, so it can’t be watched.', level: 'warn' });
        } else {
          this.sendMatchInitToPlayer(p, -1, terrainInit);
        }
      }
    }

    if (this.engine.fog.enabled) {
      for (let t = 0; t < this.engine.teams.length; t++) {
        this.engine.fog.consumeTeamDirty(t);
      }
    }

    if (this.engine.phase === 'MATCH_OVER') {
      this.transitionToMatchOver();
      return;
    }

    this.startSimLoop();
  }

  private handleRematch(host: RoomPlayer): void {
    if (!this.requireHost(host)) return;
    if (!this.requireStatus(host, 'MATCH_OVER')) return;

    this.clearIdleTimers();
    this.stopSimLoop();
    this.engine = null;
    this.cpuPlanner = new CpuPlanner();
    this.tick = 0;
    this.ticksSinceBroadcast = 0;
    this.pendingEvents = [];
    this.pendingVoxelDeltas = [];
    this.forceImmediateBroadcast = false;
    this.resetHumanInput();

    // Remove players who are gone and reset ready/takeover state for the rest; a reload may still be under way
    for (const p of Array.from(this.players.values())) {
      if (!p.connected && p.graceTimer === null) {
        this.removePlayerRecord(p);
      } else {
        p.ready = false;
        p.cpuTakeover = false;
        p.pendingHumanReclaim = false;
      }
    }

    this.seatWatchers(); // in the order they arrived

    this.status = 'LOBBY';
    this.broadcastRoomState();
  }

  private handleInput(player: RoomPlayer, msg: ClientInputPayload): void {
    if (this.status !== 'PLAYING' || !this.engine) return;
    if (this.engine.phase !== 'ACTING' && this.engine.phase !== 'RETREAT') return;
    if (player.teamIndex === null || player.teamIndex !== this.engine.activeTeamIndex) return;
    const activeTeam = this.engine.teams[this.engine.activeTeamIndex];
    if (!activeTeam || activeTeam.isCpu) return;

    if (msg.seq <= this.humanInput.lastSeq) {
      return;
    }
    this.humanInput.lastSeq = msg.seq;
    this.humanInput.moveX = msg.moveX;
    this.humanInput.moveZ = msg.moveZ;
    this.humanInput.jumpHeld = msg.jumpHeld;
    // Held inputs are cleared when a shot resolves; F still down from before that is not a new press
    this.humanInput.fireHeld = msg.fireHeld && (msg.firePressed || this.humanInput.fireHeld);
    this.humanInput.strafe = msg.strafe === true;
    this.humanInput.reel = msg.reel ?? 0;
    if (msg.backflipPressed) {
      this.humanInput.latchedBackflipPressed = true;
    }
    if (msg.longJumpPressed) {
      this.humanInput.latchedLongJumpPressed = true;
    }
    if (msg.jumpPressed) {
      this.humanInput.latchedJumpPressed = true;
    }
    if (msg.firePressed) {
      this.humanInput.latchedFirePressed = true;
    }
    if (msg.releaseCharge !== undefined && !msg.fireHeld) {
      this.humanInput.latchedReleaseCharge = msg.releaseCharge;
    }

    if (msg.aimMode === 'absolute') {
      this.humanInput.aimMode = 'absolute';
      this.humanInput.aimYaw = msg.aimYaw;
      this.humanInput.aimPitch = msg.aimPitch;
      this.humanInput.hasPendingAbsoluteAim = true;
      this.humanInput.pendingAimDeltaYaw = 0;
      this.humanInput.pendingAimDeltaPitch = 0;
    } else {
      this.humanInput.aimMode = 'delta';
      this.humanInput.pendingAimDeltaYaw += msg.aimYaw;
      this.humanInput.pendingAimDeltaPitch += msg.aimPitch;
    }
  }

  /** Says a ready-made phrase over one of the player's balls; fog filters it like other speech. */
  private handlePhrase(player: RoomPlayer, index: number): void {
    const engine = this.engine;
    if (!engine || player.teamIndex === null) return;
    const now = Date.now();
    if (now - (this.lastPhraseAt.get(player.teamIndex) ?? -Infinity) < PHRASE_COOLDOWN_MS) return;
    const active = engine.getActiveUnit();
    const unit =
      active?.alive && active.teamIndex === player.teamIndex
        ? active
        : engine.units.find((u) => u.alive && u.teamIndex === player.teamIndex);
    if (!unit) return;
    this.lastPhraseAt.set(player.teamIndex, now);
    const teamColor = engine.teams[player.teamIndex].color;
    this.pendingEvents.push({ type: 'SPEECH', unitId: unit.id, text: PHRASES[index], teamColor, phrase: true });
    this.forceImmediateBroadcast = true;
  }

  private handleAction(player: RoomPlayer, action: ClientActionPayload): void {
    if (this.status !== 'PLAYING' || !this.engine) return;
    if (action.kind === 'phrase') return this.handlePhrase(player, action.index); // any time, any turn
    if (this.engine.phase === 'MATCH_OVER') return;
    if (player.teamIndex === null || player.teamIndex !== this.engine.activeTeamIndex) return;
    const activeTeam = this.engine.teams[this.engine.activeTeamIndex];
    if (!activeTeam || activeTeam.isCpu) return;

    switch (action.kind) {
      case 'select_weapon':
        this.engine.selectWeapon(action.weaponId);
        this.forceImmediateBroadcast = true;
        break;
      case 'cycle_weapon':
        this.engine.cycleWeapon(action.delta);
        this.forceImmediateBroadcast = true;
        break;
      case 'cycle_unit':
        this.engine.cycleUnit();
        this.forceImmediateBroadcast = true;
        break;
      case 'cycle_fuse':
        this.engine.cycleFuse();
        this.forceImmediateBroadcast = true;
        break;
      case 'skip_turn':
        this.engine.skipTurn();
        this.forceImmediateBroadcast = true;
        break;
      case 'cancel_charge':
        this.engine.cancelCharge();
        this.forceImmediateBroadcast = true;
        break;
      case 'set_homing_target': {
        const { x, y, z } = action.target;
        if (
          x >= 0 &&
          x < this.engine.grid.sizeX &&
          z >= 0 &&
          z < this.engine.grid.sizeZ &&
          y >= 0 &&
          y <= this.engine.grid.sizeY + 24
        ) {
          this.engine.setHomingTarget(action.target);
          this.forceImmediateBroadcast = true;
        }
        break;
      }
      case 'clear_homing_target':
        this.engine.clearHomingTarget();
        this.forceImmediateBroadcast = true;
        break;
      case 'detach_jetpack':
        if (this.engine.detachJetpack()) {
          this.forceImmediateBroadcast = true;
        }
        break;
      case 'detach_pogo':
        if (this.engine.detachPogo()) {
          this.forceImmediateBroadcast = true;
        }
        break;
      case 'detach_parachute':
        if (this.engine.detachParachute()) {
          this.forceImmediateBroadcast = true;
        }
        break;
      case 'place_bridge':
        if (this.engine.placeSteelBridge(action.hitPoint, action.yaw, action.shape)) {
          this.forceImmediateBroadcast = true;
        }
        break;
      case 'execute_teleport':
        if (this.engine.executeTeleport(action.hitPoint, action.hitNormal)) {
          this.forceImmediateBroadcast = true;
        }
        break;
      case 'fire_airstrike':
        if (this.engine.fireAirstrike(action.target, action.sweepYaw)) {
          this.forceImmediateBroadcast = true;
        }
        break;
      case 'fire_napalm_strike':
        if (this.engine.fireNapalmStrike(action.target, action.sweepYaw)) {
          this.forceImmediateBroadcast = true;
        }
        break;
      case 'fire_super_strike': {
        const { x, y, z } = action.target;
        if (
          x >= 0 &&
          x < this.engine.grid.sizeX &&
          z >= 0 &&
          z < this.engine.grid.sizeZ &&
          y >= 0 &&
          y <= this.engine.grid.sizeY + 24 &&
          this.engine.fireSuperStrike(action.target)
        ) {
          this.forceImmediateBroadcast = true;
        }
        break;
      }
      case 'fort_build':
        if (this.engine.fortActionBuild(action.slotId, action.building)) {
          this.forceImmediateBroadcast = true;
        }
        break;
      case 'fort_upgrade':
        if (this.engine.fortActionUpgrade(action.buildingId)) {
          this.forceImmediateBroadcast = true;
        }
        break;
      case 'fort_repair':
        if (this.engine.fortActionRepair(action.buildingId)) {
          this.forceImmediateBroadcast = true;
        }
        break;
    }
  }

  private startSimLoop(): void {
    if (this.simInterval !== null) return;
    this.lastSimStepMs = Date.now();
    this.simAccumulator = 0;
    this.simInterval = setInterval(() => {
      this.pumpSimulation();
    }, SIM_INTERVAL_MS);
  }

  private stopSimLoop(): void {
    if (this.simInterval !== null) {
      clearInterval(this.simInterval);
      this.simInterval = null;
    }
    this.simAccumulator = 0;
  }

  private pumpSimulation(): void {
    if (this.closed || this.status !== 'PLAYING' || !this.engine) {
      this.stopSimLoop();
      return;
    }

    const now = Date.now();
    const dtSec = Math.max(0, (now - this.lastSimStepMs) / 1000);
    this.lastSimStepMs = now;
    this.simAccumulator = Math.min(this.simAccumulator + dtSec, MAX_SIM_ACCUMULATOR);

    while (this.simAccumulator >= FIXED_DT) {
      this.simAccumulator -= FIXED_DT;
      this.stepSimulationOnce();
      if (this.closed || this.status !== 'PLAYING' || !this.engine) {
        return;
      }
    }
  }

  private stepSimulationOnce(): void {
    const engine = this.engine;
    if (!engine) return;

    const prevPhase: TurnPhase = engine.phase;
    const prevTurnCount = engine.turnCount;
    const prevActiveTeam = engine.activeTeamIndex;

    const activeTeam = engine.teams[engine.activeTeamIndex];
    const isCpu = Boolean(activeTeam?.isCpu);

    if (isCpu && (engine.phase === 'ACTING' || engine.phase === 'RETREAT')) {
      const cmd = this.cpuPlanner.tick(engine);
      if (cmd.fortAction) {
        let executed = false;
        if (cmd.fortAction.action === 'build') {
          executed = engine.fortActionBuild(cmd.fortAction.slotId, cmd.fortAction.building);
        } else if (cmd.fortAction.action === 'upgrade') {
          executed = engine.fortActionUpgrade(cmd.fortAction.buildingId);
        } else if (cmd.fortAction.action === 'repair') {
          executed = engine.fortActionRepair(cmd.fortAction.buildingId);
        }
        if (executed) {
          this.forceImmediateBroadcast = true;
        }
        engine.step(IDLE_INPUT, FIXED_DT);
      } else if (cmd.triggerSkip) {
        engine.skipTurn();
      } else if (cmd.triggerAirstrike) {
        const fired =
          cmd.triggerAirstrike.weaponId === 'napalm_strike'
            ? engine.fireNapalmStrike(cmd.triggerAirstrike.target, cmd.triggerAirstrike.sweepYaw)
            : engine.fireAirstrike(cmd.triggerAirstrike.target, cmd.triggerAirstrike.sweepYaw);
        if (!fired) {
          engine.step(IDLE_INPUT, FIXED_DT);
        }
      } else if (cmd.triggerTeleport) {
        engine.selectWeapon('teleport');
        if (!engine.executeTeleport(cmd.triggerTeleport, { x: 0, y: 1, z: 0 })) engine.skipTurn();
      } else if (cmd.triggerSuperStrike) {
        engine.selectWeapon(cmd.triggerSuperStrike.weaponId);
        const fired =
          engine.selectedWeapon === cmd.triggerSuperStrike.weaponId &&
          engine.fireSuperStrike(cmd.triggerSuperStrike.target);
        if (!fired) {
          engine.step(IDLE_INPUT, FIXED_DT);
        }
      } else {
        engine.step(cmd, FIXED_DT);
      }
    } else if (!isCpu && (engine.phase === 'ACTING' || engine.phase === 'RETREAT')) {
      const activeOwner = this.findPlayerByTeam(engine.activeTeamIndex);
      if (!activeOwner || !activeOwner.connected) {
        // Disconnected human in grace period: hold completely still
        engine.step(IDLE_INPUT, FIXED_DT);
      } else {
        const tickInput = this.consumeHumanTickInput(engine);
        engine.step(tickInput, FIXED_DT);
      }
    } else {
      engine.step(IDLE_INPUT, FIXED_DT);
    }

    this.tick++;
    this.ticksSinceBroadcast++;

    // Clear held inputs on turn/phase boundaries so inputs never bleed across turns
    if (
      engine.turnCount !== prevTurnCount ||
      engine.activeTeamIndex !== prevActiveTeam ||
      (prevPhase !== engine.phase &&
        (engine.phase === 'RESOLVING' ||
          engine.phase === 'TURN_END' ||
          engine.phase === 'TURN_INTRO' ||
          engine.phase === 'MATCH_OVER'))
    ) {
      this.resetHumanInput();
    }

    // If entering ACTING while active human is offline in grace, cap turnTimer to 10s
    if (prevPhase !== 'ACTING' && engine.phase === 'ACTING') {
      const curTeam = engine.teams[engine.activeTeamIndex];
      if (curTeam && !curTeam.isCpu) {
        const owner = this.findPlayerByTeam(engine.activeTeamIndex);
        if (owner && !owner.connected) {
          this.capOfflineClock(engine);
        }
      }
    }

    // Safe post-takeover human reclaim cleanly at TURN_END
    if (engine.phase === 'TURN_END') {
      this.processPendingHumanReclaims(engine);
    }

    // Drain events & voxel deltas
    const events = engine.drainEvents();
    if (events.length > 0) {
      this.pendingEvents.push(...events);
    }
    const deltas = engine.grid.drainVoxelDeltas();
    if (deltas.length > 0) {
      this.pendingVoxelDeltas = this.pendingVoxelDeltas.concat(deltas); // too many for push(...) when a lot of sand falls
    }

    const phaseChanged = prevPhase !== engine.phase;
    const hasImmediateEvent = this.pendingEvents.some((ev) => IMMEDIATE_EVENT_TYPES.has(ev.type));
    const shouldBroadcast =
      phaseChanged ||
      this.pendingVoxelDeltas.length > 0 ||
      hasImmediateEvent ||
      this.forceImmediateBroadcast ||
      this.ticksSinceBroadcast >= BROADCAST_TICK_STRIDE ||
      engine.phase === 'MATCH_OVER';

    if (shouldBroadcast) {
      this.broadcastMatchTick();
    }

    if (engine.phase === 'MATCH_OVER') {
      this.transitionToMatchOver();
    }
  }

  private consumeHumanTickInput(engine: MatchEngine): PlayerInput {
    let aimDeltaYaw = 0;
    let aimDeltaPitch = 0;

    if (this.humanInput.hasPendingAbsoluteAim) {
      engine.setActiveAim(this.humanInput.aimYaw, this.humanInput.aimPitch);
      this.humanInput.hasPendingAbsoluteAim = false;
    }
    if (this.humanInput.pendingAimDeltaYaw !== 0 || this.humanInput.pendingAimDeltaPitch !== 0) {
      aimDeltaYaw = this.humanInput.pendingAimDeltaYaw;
      aimDeltaPitch = this.humanInput.pendingAimDeltaPitch;
      this.humanInput.pendingAimDeltaYaw = 0;
      this.humanInput.pendingAimDeltaPitch = 0;
    }

    const jump = this.humanInput.jumpHeld || this.humanInput.latchedJumpPressed;
    const fireHeld = this.humanInput.fireHeld || this.humanInput.latchedFirePressed;
    this.humanInput.latchedJumpPressed = false;
    this.humanInput.latchedFirePressed = false;
    const backflip = this.humanInput.latchedBackflipPressed;
    this.humanInput.latchedBackflipPressed = false;
    const longJump = this.humanInput.latchedLongJumpPressed;
    this.humanInput.latchedLongJumpPressed = false;
    // Only meaningful on the tick that sees the release; cleared either way so it can't reach a later shot.
    const releaseCharge = fireHeld ? undefined : this.humanInput.latchedReleaseCharge;
    this.humanInput.latchedReleaseCharge = undefined;

    return {
      moveX: this.humanInput.moveX,
      moveZ: this.humanInput.moveZ,
      jump,
      aimDeltaYaw,
      aimDeltaPitch,
      fireHeld,
      releaseCharge,
      strafe: this.humanInput.strafe,
      reel: this.humanInput.reel,
      backflip,
      longJump,
    };
  }

  private processPendingHumanReclaims(engine: MatchEngine): void {
    let reclaimedAny = false;
    for (const player of this.players.values()) {
      if (player.connected && player.pendingHumanReclaim && player.teamIndex !== null) {
        player.pendingHumanReclaim = false;
        player.cpuTakeover = false;
        const team = engine.teams[player.teamIndex];
        if (team) {
          team.isCpu = false;
        }
        this.resetHumanInput();
        this.forceImmediateBroadcast = true;
        reclaimedAny = true;
        this.broadcastNotice(`${player.name} reclaimed control`, 'info');
      }
    }
    if (reclaimedAny) {
      this.broadcastRoomState();
    }
  }

  private broadcastMatchTick(): void {
    const engine = this.engine;
    if (!engine) return;

    const eventsBatch = this.pendingEvents;
    const deltasBatch = this.pendingVoxelDeltas;
    this.pendingEvents = [];
    this.pendingVoxelDeltas = [];
    this.ticksSinceBroadcast = 0;
    this.forceImmediateBroadcast = false;

    const fogRleByTeam = new Map<number, string>();
    if (engine.fog.enabled) {
      for (const p of this.players.values()) {
        if (!p.connected || p.teamIndex === null) continue;
        if (fogRleByTeam.has(p.teamIndex)) continue;
        if (engine.fog.consumeTeamDirty(p.teamIndex)) {
          const encoded = encodeFogGridRle(engine.fog, p.teamIndex);
          if (encoded !== null) {
            fogRleByTeam.set(p.teamIndex, encoded);
          }
        }
      }
    }

    for (const p of this.players.values()) {
      // -1 is nobody's team: watchers exist only without fog, where that sees everything
      const viewer = p.teamIndex ?? (p.watching && !engine.fog.enabled ? -1 : null);
      if (!p.connected || viewer === null) continue;
      const snapshot = buildTeamSnapshot(engine, viewer);
      const events = filterTeamEvents(engine, eventsBatch, viewer);
      const fogRle = fogRleByTeam.get(viewer);
      const msg: Extract<ServerMessage, { type: 'match_tick' }> = {
        type: 'match_tick',
        tick: this.tick,
        snapshot,
        events,
        ...(deltasBatch.length > 0 ? { voxelDeltas: deltasBatch } : {}),
        ...(fogRle !== undefined ? { fogRle } : {}),
      };
      sendJson(p.socket, msg);
    }
  }

  private flushImmediateTickIfPlaying(): void {
    if (this.status !== 'PLAYING' || !this.engine) return;
    if (this.getConnectedHumanCount() === 0) return;
    this.tick++;
    this.broadcastMatchTick();
  }

  private transitionToMatchOver(): void {
    this.stopSimLoop();
    this.status = 'MATCH_OVER';

    for (const p of Array.from(this.players.values())) {
      if (p.graceTimer !== null) {
        this.holdSeat(p);
      } else if (!p.connected) {
        this.removePlayerRecord(p);
      }
    }

    this.migrateHostIfNeeded();

    if (this.getConnectedHumanCount() === 0 && !this.hasActiveGraceTimers()) {
      this.close();
      return;
    }

    this.broadcastRoomState();
    this.scheduleFinishedRoomEviction();
  }

  private sendMatchInitToPlayer(
    player: RoomPlayer,
    teamIndex: number,
    terrain: MatchTerrainInit,
  ): void {
    if (!this.engine) return;
    // Spec §6.1: Strip customFortSlots before sending match_init so enemy Keep/Slot
    // coordinates never leak across the wire ahead of Fog of War.
    const clientConfig: MatchConfig = { ...this.engine.config };
    delete clientConfig.customFortSlots;
    sendJson(player.socket, {
      type: 'match_init',
      snapshotTick: this.tick,
      localTeamIndex: teamIndex,
      config: clientConfig,
      terrain,
      snapshot: buildTeamSnapshot(this.engine, teamIndex),
      fogRle: encodeFogGridRle(this.engine.fog, teamIndex),
    });
  }

  private buildRleTerrainInit(grid: VoxelGrid): MatchTerrainInit {
    return {
      kind: 'rle',
      sizeX: grid.sizeX,
      sizeY: grid.sizeY,
      sizeZ: grid.sizeZ,
      voxelsRle: encodeBase64(encodeVoxelsRle(grid.rawData())),
    };
  }

  private buildRoomStatePayload(): RoomStatePayload {
    const players: RoomPlayerPublicState[] = Array.from(this.players.values())
      .sort((a, b) => a.joinedOrder - b.joinedOrder)
      .map((p) => ({
        playerId: p.playerId,
        name: p.name,
        teamIndex: p.teamIndex,
        isHost: p.playerId === this.hostPlayerId,
        ...(p.watching ? { watching: true } : {}),
        ready: p.ready,
        connected: p.connected,
        graceEndsAt: p.graceEndsAt,
        cpuTakeover: p.cpuTakeover,
        pendingHumanReclaim: p.pendingHumanReclaim,
      }));

    return {
      roomCode: this.roomCode,
      status: this.status,
      hostPlayerId: this.hostPlayerId,
      configSummary: {
        ...this.configSummary,
        ...(this.configSummary.countryMap
          ? { countryMap: cloneCountryMapConfig(this.configSummary.countryMap) }
          : {}),
      },
      customMapSummary: this.customMapSummary ? { ...this.customMapSummary } : null,
      teamSlots: this.teamSlots.map((slot) => ({
        ...slot,
        nations: slot.nations.slice(),
        customNations: { ...slot.customNations },
      })),
      players,
    };
  }

  private broadcastRoomState(): void {
    const payload = this.buildRoomStatePayload();
    const msg: Extract<ServerMessage, { type: 'room_state' }> = {
      type: 'room_state',
      ...payload,
    };
    for (const p of this.players.values()) {
      if (p.connected) {
        sendJson(p.socket, msg);
      }
    }
  }

  broadcastNotice(text: string, level: 'info' | 'warn'): void {
    const msg: Extract<ServerMessage, { type: 'notice' }> = {
      type: 'notice',
      text,
      level,
    };
    for (const p of this.players.values()) {
      if (p.connected) {
        sendJson(p.socket, msg);
      }
    }
  }

  private seatWatchers(): void {
    for (const p of this.players.values()) {
      const seat = p.watching ? this.teamSlots.find((s) => s.kind === 'human' && s.playerId === null) : undefined;
      if (!seat) continue;
      seat.playerId = p.playerId;
      p.teamIndex = seat.teamIndex;
      p.watching = false;
    }
  }

  private migrateHostIfNeeded(): void {
    if (this.status === 'LOBBY' && this.getConnectedHumanCount() === 0) {
      this.seatWatchers();
      for (const p of this.players.values()) p.watching = false;
    }

    const currentHost = this.players.get(this.hostPlayerId);
    if (currentHost && (currentHost.connected || currentHost.graceTimer !== null)) {
      return;
    }

    let oldest: RoomPlayer | null = null;
    for (const p of this.players.values()) {
      if (!p.connected || p.watching) continue;
      if (!oldest || p.joinedOrder < oldest.joinedOrder) {
        oldest = p;
      }
    }

    if (oldest) {
      this.hostPlayerId = oldest.playerId;
      if (this.status === 'LOBBY') {
        oldest.ready = false;
      }
      this.broadcastNotice(`${oldest.name} is now the Host`, 'info');
    }
  }

  /** The next occupant starts a fresh roster sequence; a leftover seq would outrun their patches. */
  private vacateSlot(slot: RoomTeamSlotState): void {
    slot.playerId = null;
    slot.media = {};
    slot.rosterSeq = 0;
    resetCustomNations(slot);
  }

  private removePlayerRecord(player: RoomPlayer): void {
    this.clearPlayerGraceTimer(player);
    if (player.teamIndex !== null) {
      const slot = this.teamSlots[player.teamIndex];
      if (slot && slot.playerId === player.playerId) {
        this.vacateSlot(slot);
      }
    }
    this.players.delete(player.playerId);
  }

  private findPlayerByTeam(teamIndex: number): RoomPlayer | null {
    for (const p of this.players.values()) {
      if (p.teamIndex === teamIndex) return p;
    }
    return null;
  }

  private hasActiveGraceTimers(): boolean {
    for (const p of this.players.values()) {
      if (p.graceTimer !== null) return true;
    }
    return false;
  }

  private clearPlayerGraceTimer(player: RoomPlayer): void {
    if (player.graceTimer !== null) {
      clearTimeout(player.graceTimer);
      player.graceTimer = null;
    }
    player.graceEndsAt = null;
  }

  private resetNonHostReady(): void {
    for (const p of this.players.values()) {
      if (p.playerId !== this.hostPlayerId) {
        p.ready = false;
      }
    }
  }

  private resetHumanInput(): void {
    this.humanInput = createEmptyHumanInput();
  }

  private requireHost(player: RoomPlayer): boolean {
    if (player.playerId !== this.hostPlayerId) {
      sendJson(player.socket, {
        type: 'error',
        code: 'FORBIDDEN',
        message: 'Only the Host can perform this action.',
      });
      return false;
    }
    return true;
  }

  private requireStatus(player: RoomPlayer, expected: RoomStatus): boolean {
    if (this.status !== expected) {
      sendJson(player.socket, {
        type: 'error',
        code: 'INVALID_STATE',
        message: `Action is only allowed in ${expected} state.`,
      });
      return false;
    }
    return true;
  }

  private scheduleIdleLobbyEviction(): void {
    this.clearIdleTimers();
    this.idleLobbyTimer = setTimeout(() => {
      if (!this.closed && this.status === 'LOBBY' && this.getConnectedHumanCount() === 0) {
        this.close();
      }
    }, this.idleLobbyMs);
  }

  private scheduleFinishedRoomEviction(): void {
    this.clearIdleTimers();
    this.finishedRoomTimer = setTimeout(() => {
      if (!this.closed && this.status === 'MATCH_OVER') {
        this.close();
      }
    }, this.finishedRoomMs);
  }

  private clearIdleLobbyTimer(): void {
    if (this.idleLobbyTimer !== null) {
      clearTimeout(this.idleLobbyTimer);
      this.idleLobbyTimer = null;
    }
  }

  private clearIdleTimers(): void {
    this.clearIdleLobbyTimer();
    if (this.finishedRoomTimer !== null) {
      clearTimeout(this.finishedRoomTimer);
      this.finishedRoomTimer = null;
    }
  }

  private generatePlayerId(): string {
    return `p_${crypto.randomBytes(8).toString('hex')}`;
  }

  private generateReconnectToken(): string {
    return crypto.randomBytes(16).toString('hex');
  }
}
