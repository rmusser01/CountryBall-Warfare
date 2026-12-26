import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VERSION_MISMATCH_MESSAGE, type RoomStatePayload } from '../../src/net/Protocol';
import type { CustomMapMeta } from '../../src/storage/CustomMapStore';
import { clearCustomNations, getCustomFlag, registerCustomNations, setHiddenCustomFlags } from '../../src/sim/game/Roster';
import { LobbyOverlay, type LobbyOverlayCallbacks } from '../../src/ui/LobbyOverlay';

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
  maxLength = 0;
  accept = '';
  files: Array<{ text: () => Promise<string> }> | null = null;
  blurCount = 0;
  selectionStart = 0;
  selectionEnd = 0;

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

  focus(): void {
    fakeDoc.activeElement = this;
  }

  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  querySelector(selector: string): FakeElement | null {
    const m = /^\[data-focus-key="(.*)"\]$/.exec(selector);
    if (!m) throw new Error(`unsupported selector ${selector}`);
    return this.find((el) => el.dataset.focusKey === m[1]) ?? null;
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

const fakeDoc: { activeElement: FakeElement | null; createElement: (tag: string) => FakeElement } = {
  activeElement: null,
  createElement(tag: string): FakeElement {
    return new FakeElement(tag);
  },
};

function createFakeDocument(): typeof fakeDoc {
  fakeDoc.activeElement = null;
  return fakeDoc;
}

function makeCallbacks(overrides: Partial<LobbyOverlayCallbacks> = {}): LobbyOverlayCallbacks {
  return {
    onCreateRoom: vi.fn(),
    onJoinRoom: vi.fn(),
    onLeaveRoom: vi.fn(),
    onUpdateConfig: vi.fn(),
    onSelectCustomMap: vi.fn(),
    onImportCustomMapFile: vi.fn(),
    onSelectTeam: vi.fn(),
    onUpdateTeamRoster: vi.fn(() => true),
    onSetReady: vi.fn(),
    onKickPlayer: vi.fn(),
    onStartMatch: vi.fn(),
    onBackToSetup: vi.fn(),
    ...overrides,
  };
}

function makeRoomState(overrides: Partial<RoomStatePayload> = {}): RoomStatePayload {
  return {
    roomCode: 'K7M4QX',
    status: 'LOBBY',
    hostPlayerId: 'p1',
    configSummary: {
      gameMode: 'classic',
      stripStyle: 'random',
      ropeAnchors: false,
      sea: 'normal',
      fortTemplate: 'twin_citadels',
      preset: 'shattered_archipelago',
      biome: 'temperate',
      mapSize: 'medium',
      seed: 'clay-1914',
      turnSeconds: 45,
      retreatSeconds: 5,
      ballSelect: true,
      gunGame: false,
      startHp: 100,
      ammo: {},
      suddenDeathRound: 10,
      suddenDeathOneHp: false,
      crateIntervalTurns: 2,
      fogOfWar: true,
      fogVisionRadius: 30,
      superWeapons: 'crates',
    },
    customMapSummary: null,
    teamSlots: [
      {
        teamIndex: 0,
        kind: 'human',
        cpuDifficulty: 'normal',
        name: 'Allies',
        color: '#e63946',
        nations: ['poland', 'uk'],
        ballNames: [],
        graveStyle: 'headstone',
        victorySound: 'fanfare',
        loserSound: 'trombone',
        media: {},
        customNations: {},
        playerId: 'p1',
      },
      {
        teamIndex: 1,
        kind: 'human',
        cpuDifficulty: 'normal',
        name: 'Axis',
        color: '#3a86ff',
        nations: ['germany', 'russia'],
        ballNames: [],
        graveStyle: 'headstone',
        victorySound: 'fanfare',
        loserSound: 'trombone',
        media: {},
        customNations: {},
        playerId: 'p2',
      },
    ],
    players: [
      {
        playerId: 'p1',
        name: 'HostCmd',
        teamIndex: 0,
        isHost: true,
        ready: true,
        connected: true,
        graceEndsAt: null,
        cpuTakeover: false,
        pendingHumanReclaim: false,
      },
      {
        playerId: 'p2',
        name: 'GuestTwo',
        teamIndex: 1,
        isHost: false,
        ready: false,
        connected: true,
        graceEndsAt: null,
        cpuTakeover: false,
        pendingHumanReclaim: false,
      },
    ],
    ...overrides,
  };
}

describe('LobbyOverlay', () => {
  const originalDocument = (globalThis as { document?: unknown }).document;

  beforeEach(() => {
    (globalThis as { document?: unknown }).document = createFakeDocument();
  });

  afterEach(() => {
    (globalThis as { document?: unknown }).document = originalDocument;
    vi.unstubAllGlobals();
    clearCustomNations();
    setHiddenCustomFlags([]);
  });

  it('lists an unseated watcher as watching, and they do not hold up Start', () => {
    const parent = new FakeElement('div');
    const lobby = new LobbyOverlay(parent as unknown as HTMLElement, makeCallbacks());
    lobby.show();
    const base = makeRoomState();
    const host = base.players[0];
    const watcher = { ...host, playerId: 'w1', name: 'Nosy', teamIndex: null, isHost: false, ready: false, watching: true };
    lobby.syncRoomState(
      {
        ...base,
        hostPlayerId: host.playerId,
        teamSlots: base.teamSlots.map((slot, i) =>
          i === host.teamIndex ? slot : { ...slot, kind: 'cpu' as const, playerId: null },
        ),
        players: [host, watcher],
      },
      host.playerId,
    );
    expect(parent.textContent).toContain('Nosy (watching)');
    expect(parent.find((el) => el.getAttribute('data-testid') === 'lobby-start-btn')!.disabled).toBe(false);
  });

  it('offers to watch a match that has already started', () => {
    const onWatch = vi.fn();
    const parent = new FakeElement('div');
    const lobby = new LobbyOverlay(parent as unknown as HTMLElement, makeCallbacks());
    lobby.show();
    lobby.offerWatch('Match is already in progress.', onWatch);
    const button = () => parent.find((el) => el.classList.contains('lobby-status-watch')) ?? null;
    expect(button()?.textContent).toBe('Watch instead');
    button()!.click();
    expect(onWatch).toHaveBeenCalledOnce();
    lobby.setConnectionStatus('Connecting...');
    expect(button()).toBeNull();
  });

  it('a reload status shows a Reload button that survives re-render', () => {
    const parent = new FakeElement('div');
    const onReload = vi.fn();
    const lobby = new LobbyOverlay(parent as unknown as HTMLElement, makeCallbacks({ onReload }));
    lobby.show();
    const button = () => parent.find((el) => el.classList.contains('lobby-status-reload'));

    lobby.setConnectionStatus(VERSION_MISMATCH_MESSAGE, true, true);
    expect(parent.textContent).toContain(VERSION_MISMATCH_MESSAGE);
    expect(button()!.textContent).toBe('Reload');
    expect(button()!.getAttribute('aria-label')).toBe('Reload the page');
    button()!.click();
    expect(onReload).toHaveBeenCalledTimes(1);

    lobby.syncRoomState(makeRoomState(), 'p1');
    lobby.syncRoomState(null, null);
    expect(button()!.textContent).toBe('Reload');
    lobby.dispose();
  });

  it('a later status clears the Reload button', () => {
    const parent = new FakeElement('div');
    const lobby = new LobbyOverlay(parent as unknown as HTMLElement, makeCallbacks());
    lobby.show();
    lobby.setConnectionStatus(VERSION_MISMATCH_MESSAGE, true, true);
    lobby.setConnectionStatus('Connecting...');
    expect(parent.find((el) => el.classList.contains('lobby-status-reload'))).toBeUndefined();
    lobby.dispose();
  });

  it('lobby remembers the player name', () => {
    const store = new Map<string, string>([['cbw:player-name:v1', 'Ann']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    const parent = new FakeElement('div');
    const lobby = new LobbyOverlay(parent as unknown as HTMLElement, makeCallbacks());
    lobby.show();
    const nameInput = parent.find((el) => el.getAttribute('data-testid') === 'lobby-player-name-input')!;
    expect(nameInput.value).toBe('Ann');
    nameInput.value = 'Ben';
    nameInput.dispatch('input');
    expect(store.get('cbw:player-name:v1')).toBe('Ben');
    lobby.dispose();
  });

  it('renders entry view, prefills uppercase join code, emits create/join with playerName & serverUrl, and prevents XSS in status', () => {
    const parent = new FakeElement('div');
    const cbs = makeCallbacks();
    const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);

    expect(lobby.isOpen()).toBe(false);
    lobby.show('k7m4qx');
    expect(lobby.isOpen()).toBe(true);

    const joinCodeInput = parent.find((el) => el.getAttribute('data-testid') === 'lobby-join-code-input')!;
    expect(joinCodeInput).toBeDefined();
    expect(joinCodeInput.value).toBe('K7M4QX');

    const nameInput = parent.find((el) => el.getAttribute('data-testid') === 'lobby-player-name-input')!;
    expect(nameInput.value).toBe('Commander');
    expect(nameInput.maxLength).toBe(20);
    nameInput.value = '  PolanMaster  ';

    // Reveal advanced server URL override
    const advBtn = parent.find(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Custom Server URL'),
    )!;
    advBtn.click();
    expect(advBtn.blurCount).toBe(1);

    const serverUrlInput = parent.find(
      (el) => el.getAttribute('data-testid') === 'lobby-server-url-input',
    )!;
    expect(serverUrlInput.placeholder).toBe('Default (same host /ws)');
    serverUrlInput.value = '  wss://play.example.com/ws  ';

    const createBtn = parent.find((el) => el.getAttribute('data-testid') === 'lobby-create-btn')!;
    createBtn.click();
    expect(createBtn.blurCount).toBe(1);
    expect(cbs.onCreateRoom).toHaveBeenCalledWith('PolanMaster', 'wss://play.example.com/ws');

    joinCodeInput.value = ' ab34xy ';
    const joinBtn = parent.find((el) => el.getAttribute('data-testid') === 'lobby-join-btn')!;
    joinBtn.click();
    expect(joinBtn.blurCount).toBe(1);
    expect(cbs.onJoinRoom).toHaveBeenCalledWith('AB34XY', 'PolanMaster', 'wss://play.example.com/ws');

    // Back to setup
    const backBtn = parent.find(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Back to Setup'),
    )!;
    backBtn.click();
    expect(backBtn.blurCount).toBe(1);
    expect(cbs.onBackToSetup).toHaveBeenCalledTimes(1);

    // XSS safety in setConnectionStatus
    const xssPayload = '<img src=x onerror=alert(1)>';
    lobby.setConnectionStatus(xssPayload, true);
    const statusEl = parent.find((el) => el.classList.contains('lobby-status'))!;
    expect(statusEl.classList.contains('error')).toBe(true);
    expect(statusEl.textContent).toBe(xssPayload);
    expect(statusEl.children).toHaveLength(0);

    lobby.hide();
    expect(lobby.isOpen()).toBe(false);
    lobby.dispose();
  });

  it('lobby map button shows who saved it', () => {
    const parent = new FakeElement('div');
    const lobby = new LobbyOverlay(parent as unknown as HTMLElement, makeCallbacks());
    const meta: CustomMapMeta = {
      id: 'map-1',
      name: 'Fort',
      mapSize: 'small',
      biome: 'alpine',
      waterLevel: 6,
      spawnCount: 4,
      updatedAt: 1000,
    };
    lobby.setCustomMaps([{ ...meta, savedBy: 'Ann' }]);
    lobby.show();
    lobby.syncRoomState(makeRoomState(), 'p1');
    const btn = parent.find((el) => el.classList.contains('lobby-custom-map-btn'))!;
    expect(btn.find((el) => el.classList.contains('custom-map-by'))!.textContent).toBe('by Ann');
    lobby.setCustomMaps([meta]);
    const btn2 = parent.find((el) => el.classList.contains('lobby-custom-map-btn'))!;
    expect(btn2.find((el) => el.classList.contains('custom-map-by'))).toBeUndefined();
    lobby.dispose();
  });

  it('renders Host room view, gates Start Match until guests ready & slots filled, and emits config/custom-map/kick/start callbacks', () => {
    const parent = new FakeElement('div');
    const cbs = makeCallbacks();
    const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
    const customMaps: CustomMapMeta[] = [
      {
        id: 'map-1',
        name: '<script>Fort</script>',
        mapSize: 'small',
        biome: 'alpine',
        waterLevel: 6,
        spawnCount: 4,
        updatedAt: 1000,
      },
    ];
    lobby.setCustomMaps(customMaps);
    lobby.show();

    // 1. Guest not ready -> Start Match disabled with reason
    const roomUnready = makeRoomState();
    lobby.syncRoomState(roomUnready, 'p1');

    const codeBadge = parent.find((el) => el.getAttribute('data-testid') === 'lobby-room-code')!;
    expect(codeBadge.textContent).toContain('K7M4QX');

    let startBtn = parent.find((el) => el.getAttribute('data-testid') === 'lobby-start-btn')!;
    expect(startBtn.disabled).toBe(true);
    expect(parent.textContent).toContain('GuestTwo');

    // 2. Open human slot -> Start Match disabled with reason
    const roomOpenSlot = makeRoomState({
      teamSlots: [
        ...roomUnready.teamSlots.map((s, idx) => (idx === 1 ? { ...s, playerId: null } : s)),
      ],
      players: [roomUnready.players[0]],
    });
    lobby.syncRoomState(roomOpenSlot, 'p1');
    startBtn = parent.find((el) => el.getAttribute('data-testid') === 'lobby-start-btn')!;
    expect(startBtn.disabled).toBe(true);

    // 3. All guests ready & all human slots claimed -> Start Match enabled
    const roomReady = makeRoomState({
      players: [
        roomUnready.players[0],
        { ...roomUnready.players[1], ready: true },
      ],
    });
    lobby.syncRoomState(roomReady, 'p1');
    startBtn = parent.find((el) => el.getAttribute('data-testid') === 'lobby-start-btn')!;
    expect(startBtn.disabled).toBe(false);
    startBtn.click();
    expect(startBtn.blurCount).toBe(1);
    expect(cbs.onStartMatch).toHaveBeenCalledTimes(1);

    // Host controls: update config (Preset, Turn Timer, Team Count)
    const fjordBtn = parent.find((el) => el.dataset.preset === 'fjord_strait')!;
    fjordBtn.click();
    expect(cbs.onUpdateConfig).toHaveBeenCalledWith({ preset: 'fjord_strait' });

    const timer60Btn = parent.find((el) => el.dataset.turnSeconds === '60')!;
    timer60Btn.click();
    expect(cbs.onUpdateConfig).toHaveBeenCalledWith({ turnSeconds: 60 });

    parent.find((el) => el.dataset.retreatSeconds === '10')!.click();
    expect(cbs.onUpdateConfig).toHaveBeenCalledWith({ retreatSeconds: 10 });

    parent.find((el) => el.dataset.ballSelect === 'off')!.click();
    expect(cbs.onUpdateConfig).toHaveBeenCalledWith({ ballSelect: false });

    parent.find((el) => el.dataset.gunGame === 'on')!.click();
    expect(cbs.onUpdateConfig).toHaveBeenCalledWith({ gunGame: true, startHp: 50 });

    const teams3Btn = parent.find((el) => el.dataset.teamCount === '3')!;
    teams3Btn.click();
    expect(cbs.onUpdateConfig).toHaveBeenCalledWith({
      teamSlots: [
        { kind: 'human', cpuDifficulty: 'normal' },
        { kind: 'human', cpuDifficulty: 'normal' },
        { kind: 'cpu', cpuDifficulty: 'normal' },
      ],
    });

    // Select custom map (name rendered safely as textContent)
    const customMapBtn = parent.find((el) => el.dataset.customMapId === 'map-1')!;
    expect(customMapBtn.textContent).toContain('<script>Fort</script>');
    expect(customMapBtn.find((c) => c.tagName === 'SCRIPT')).toBeUndefined();
    customMapBtn.click();
    expect(cbs.onSelectCustomMap).toHaveBeenCalledWith('map-1');

    // Kick guest
    const kickBtn = parent.find((el) => el.getAttribute('data-testid') === 'lobby-kick-p2')!;
    kickBtn.click();
    expect(kickBtn.blurCount).toBe(1);
    expect(cbs.onKickPlayer).toHaveBeenCalledWith('p2');

    // Host switches open slot 1 to CPU Hard (slot 0 is Host's own slot so it has no selector)
    const ctrlSelects = parent.findAll((el) => el.classList.contains('team-ctrl-select'));
    expect(ctrlSelects).toHaveLength(1);
    lobby.syncRoomState(roomOpenSlot, 'p1');
    const openSelect = parent.find((el) => el.classList.contains('team-ctrl-select'))!;
    expect(openSelect.disabled).toBe(false);
    openSelect.value = 'cpu_hard';
    openSelect.dispatch('change');
    expect(cbs.onUpdateConfig).toHaveBeenCalledWith({
      teamSlots: [
        { kind: 'human', cpuDifficulty: 'normal' },
        { kind: 'cpu', cpuDifficulty: 'hard' },
      ],
    });

    // Leave room
    const leaveBtn = parent.find(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Leave Room'),
    )!;
    leaveBtn.click();
    expect(cbs.onLeaveRoom).toHaveBeenCalledTimes(1);

    lobby.dispose();
  });

  it('renders Guest room view with read-only custom map badge, slot claim, own team roster editing, and Ready toggle', () => {
    const parent = new FakeElement('div');
    const cbs = makeCallbacks();
    const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
    lobby.show();

    const roomForGuest = makeRoomState({
      customMapSummary: {
        name: 'Fortress',
        mapSize: 'large',
        biome: 'volcanic',
        waterLevel: 8,
        spawnCount: 4,
        byteSize: 2048,
      },
      teamSlots: [
        {
          teamIndex: 0,
          kind: 'human',
          cpuDifficulty: 'normal',
          name: 'Allies',
          color: '#e63946',
          nations: ['poland', 'uk'],
          ballNames: [],
          graveStyle: 'headstone',
          victorySound: 'fanfare',
          loserSound: 'trombone',
          media: {},
          customNations: {},
          playerId: 'p1',
        },
        {
          teamIndex: 1,
          kind: 'human',
          cpuDifficulty: 'normal',
          name: 'Axis',
          color: '#3a86ff',
          nations: ['germany', 'russia'],
          ballNames: [],
          graveStyle: 'headstone',
          victorySound: 'fanfare',
          loserSound: 'trombone',
          media: {},
          customNations: {},
          playerId: 'p2',
        },
        {
          teamIndex: 2,
          kind: 'human',
          cpuDifficulty: 'normal',
          name: 'Coalition',
          color: '#ffb703',
          nations: ['france'],
          ballNames: [],
          graveStyle: 'headstone',
          victorySound: 'fanfare',
          loserSound: 'trombone',
          media: {},
          customNations: {},
          playerId: null,
        },
      ],
    });
    lobby.syncRoomState(roomForGuest, 'p2');

    // Read-only custom map summary & no Host Start button
    expect(parent.textContent).toContain('Custom Map: Fortress');
    expect(parent.find((el) => el.getAttribute('data-testid') === 'lobby-start-btn')).toBeUndefined();
    expect(parent.find((el) => el.dataset.preset === 'fjord_strait')).toBeUndefined();

    // Claim open human slot 2
    const claimBtn = parent.find((el) => el.getAttribute('data-testid') === 'lobby-claim-slot-2')!;
    claimBtn.click();
    expect(claimBtn.blurCount).toBe(1);
    expect(cbs.onSelectTeam).toHaveBeenCalledWith(2);

    // Edit own team roster: rename team
    const ownNameInput = parent.find((el) => el.classList.contains('lobby-team-name-input'))!;
    ownNameInput.value = 'Axis Elite';
    ownNameInput.dispatch('change');
    expect(cbs.onUpdateTeamRoster).toHaveBeenCalledWith({ name: 'Axis Elite' });

    // Expand nation picker on own slot and add a nation
    const rosterToggleBtn = parent.find((el) => el.classList.contains('roster-add-toggle'))!;
    rosterToggleBtn.click();
    const polandPick = parent.find((el) => el.dataset.nationId === 'poland')!;
    expect(polandPick).toBeDefined();
    polandPick.click();
    expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith(
      { nations: ['germany', 'russia', 'poland'], ballNames: ['', '', ''], seq: 1 },
    );

    // Remove a nation chip from own slot: built on the poland pick, not yet echoed
    const ownSlotCard = parent.find((el) => el.dataset.teamIndex === '1')!;
    const ownChips = ownSlotCard.findAll((el) => el.classList.contains('roster-chip'));
    expect(ownChips[0].disabled).toBe(false);
    ownChips[0].click();
    expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith(
      { nations: ['russia', 'poland'], ballNames: ['', ''], seq: 2 },
    );

    // Toggle Ready -> Not Ready
    const readyBtn = parent.find((el) => el.getAttribute('data-testid') === 'lobby-ready-btn')!;
    expect(readyBtn.textContent).toBe('Ready');
    readyBtn.click();
    expect(readyBtn.blurCount).toBe(1);
    expect(cbs.onSetReady).toHaveBeenCalledWith(true);

    lobby.syncRoomState(
      {
        ...roomForGuest,
        players: [
          roomForGuest.players[0],
          { ...roomForGuest.players[1], ready: true },
        ],
      },
      'p2',
    );
    const readyBtnAfter = parent.find((el) => el.getAttribute('data-testid') === 'lobby-ready-btn')!;
    expect(readyBtnAfter.textContent).toBe('Not Ready');
    readyBtnAfter.click();
    expect(cbs.onSetReady).toHaveBeenCalledWith(false);

    lobby.dispose();
  });
  describe('team identity', () => {
    const slot = (i: number, over: Record<string, unknown> = {}) => ({
      teamIndex: i,
      kind: 'human' as const,
      cpuDifficulty: 'normal' as const,
      name: `T${i}`,
      color: '#e63946',
      nations: ['poland', 'uk', 'france'],
      ballNames: ['Ann', '', 'Cy'],
      graveStyle: 'headstone' as const,
      victorySound: 'fanfare' as const,
      loserSound: 'trombone' as const,
      media: {},
      customNations: {},
      playerId: `p${i + 1}`,
      ...over,
    });
    const room = (slots: ReturnType<typeof slot>[], over: Partial<RoomStatePayload> = {}) =>
      makeRoomState({
        teamSlots: slots,
        players: slots.map((_s, i) => ({
          playerId: `p${i + 1}`,
          name: `P${i + 1}`,
          teamIndex: i,
          isHost: i === 0,
          ready: false,
          connected: true,
          graceEndsAt: null,
          cpuTakeover: false,
          pendingHumanReclaim: false,
        })),
        ...over,
      });
    const setup = (r: RoomStatePayload, me = 'p1', over: Partial<LobbyOverlayCallbacks> = {}) => {
      const parent = new FakeElement('div');
      const cbs = makeCallbacks(over);
      const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
      lobby.show();
      lobby.syncRoomState(r, me);
      return { parent, cbs, lobby };
    };
    const byAria = (p: FakeElement, a: string) => p.find((el) => el.getAttribute('aria-label') === a)!;

    it('picking a grave sends only the grave', () => {
      const { parent, cbs } = setup(room([slot(0), slot(1)]));
      const sel = byAria(parent, 'Grave style for T0');
      sel.value = 'cross';
      sel.dispatch('change');
      expect(cbs.onUpdateTeamRoster).toHaveBeenCalledWith({ graveStyle: 'cross' });
    });

    it("two quick dropdown edits don't undo each other", () => {
      const { parent, cbs } = setup(room([slot(0), slot(1)]));
      const g = byAria(parent, 'Grave style for T0');
      g.value = 'cross';
      g.dispatch('change');
      const v = byAria(parent, 'Victory sound for T0');
      v.value = 'drumroll';
      v.dispatch('change');
      const patch = vi.mocked(cbs.onUpdateTeamRoster).mock.lastCall![0];
      expect(patch).toEqual({ victorySound: 'drumroll' });
    });

    it('a skin pick sends the roster with its skins, and they follow the balls', () => {
      const skinProgress = () => ({ played: 1, won: 1, damage: 0, wonWith: ['poland'] });
      const { parent, cbs } = setup(
        room([slot(0, { nations: ['poland', 'usa', 'uk'], ballNames: [] }), slot(1)]),
        'p1',
        { skinProgress },
      );
      parent.find((el) => el.classList.contains('roster-names-toggle'))!.click();
      const select = byAria(parent, 'Skin for T0 ball 3');
      select.value = 'camo';
      select.dispatch('change');
      expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith({
        nations: ['poland', 'usa', 'uk'],
        ballNames: ['', '', ''],
        ballSkins: ['classic', 'classic', 'camo'],
        seq: 1,
      });
      const chips = parent.find((el) => el.dataset.teamIndex === '0')!.findAll((el) => el.classList.contains('roster-chip'));
      chips[0].click();
      expect(vi.mocked(cbs.onUpdateTeamRoster).mock.lastCall![0]).toMatchObject({
        nations: ['usa', 'uk'],
        ballSkins: ['classic', 'camo'],
      });
      const team = byAria(parent, 'Team skin for T0');
      team.value = 'frost';
      team.dispatch('change');
      expect(vi.mocked(cbs.onUpdateTeamRoster).mock.lastCall![0]).toMatchObject({ ballSkins: ['frost', 'frost'] });
    });

    it('removing a chip sends nations and the aligned ball names', () => {
      const { parent, cbs } = setup(room([slot(0, { nations: ['poland', 'usa', 'uk'], ballNames: ['A', '', 'C'] }), slot(1)]));
      const chips = parent.find((el) => el.dataset.teamIndex === '0')!.findAll((el) => el.classList.contains('roster-chip'));
      chips[1].click();
      expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith({ nations: ['poland', 'uk'], ballNames: ['A', 'C'], seq: 1 });
    });

    it('a ball-name edit sends the names with their roster and a seq', () => {
      const { parent, cbs } = setup(room([slot(0), slot(1)]));
      parent.find((el) => el.classList.contains('roster-names-toggle'))!.click();
      const box = byAria(parent, 'Name for T0 ball 1');
      box.value = '  Zed  ';
      box.dispatch('input');
      box.dispatch('change');
      const patch = vi.mocked(cbs.onUpdateTeamRoster).mock.lastCall![0];
      expect(Object.keys(patch).sort()).toEqual(['ballNames', 'nations', 'seq']);
      expect(patch.ballNames).toEqual(['Zed', '', 'Cy']);
    });

    it("a team name with control characters doesn't linger", () => {
      const { parent, cbs } = setup(room([slot(0, { name: 'Alpha' }), slot(1)]));
      const input = byAria(parent, 'Team 1 name');
      input.value = 'Te\u0001am';
      input.dispatch('input');
      input.dispatch('change');
      expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith({ name: 'Team' });
      vi.mocked(cbs.onUpdateTeamRoster).mockClear();
      // No pending send: a fresh box whose text sanitizes to the current name sends nothing.
      const fresh = setup(room([slot(0, { name: 'Alpha' }), slot(1)]));
      const again = byAria(fresh.parent, 'Team 1 name');
      again.value = 'Alpha\t';
      again.dispatch('input');
      again.dispatch('change');
      expect(fresh.cbs.onUpdateTeamRoster).not.toHaveBeenCalled();
      expect(byAria(fresh.parent, 'Team 1 name').value).toBe('Alpha');
    });

    it('retyping the original name before the echo still sends it', () => {
      const { parent, cbs } = setup(room([slot(0, { name: 'Alpha' }), slot(1)]));
      for (const v of ['Foo', 'Alpha']) {
        const box = byAria(parent, 'Team 1 name');
        box.value = v;
        box.dispatch('input');
        box.dispatch('change');
      }
      expect(cbs.onUpdateTeamRoster).toHaveBeenCalledTimes(2);
      expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith({ name: 'Alpha' });
    });

    it('the team-name box keeps focus across re-renders (pins)', () => {
      const r = room([slot(0), slot(1)]);
      const { parent, lobby } = setup(r);
      const box = parent.find((el) => el.dataset.focusKey === 'team-name-0')!;
      box.value = 'Alphx';
      box.dispatch('input');
      box.focus();
      box.setSelectionRange(2, 3);
      lobby.syncRoomState({ ...r, status: 'LOBBY' }, 'p1');
      const after = parent.find((el) => el.dataset.focusKey === 'team-name-0')!;
      expect(after).not.toBe(box);
      expect(fakeDoc.activeElement).toBe(after);
      expect([after.selectionStart, after.selectionEnd]).toEqual([2, 3]);
    });

    it('Roster and Names toggles report aria-expanded', () => {
      const { parent } = setup(room([slot(0), slot(1)]));
      for (const cls of ['roster-add-toggle', 'roster-names-toggle']) {
        const find = () => parent.find((el) => el.classList.contains(cls))!;
        expect(find().getAttribute('aria-expanded')).toBe('false');
        find().click();
        expect(find().getAttribute('aria-expanded')).toBe('true');
        find().click();
      }
    });

    it('preview and ball-name labels name the team', () => {
      const { parent } = setup(room([slot(0), slot(1)]));
      expect(byAria(parent, 'Preview victory sound for T0')).toBeDefined();
      expect(byAria(parent, 'Preview loser sound for T0')).toBeDefined();
      parent.find((el) => el.classList.contains('roster-names-toggle'))!.click();
      expect(byAria(parent, 'Name for T0 ball 1')).toBeDefined();
    });

    it('an over-cap roster label is clamped', () => {
      const nations = ['poland', 'uk', 'france', 'germany', 'russia', 'usa', 'japan', 'italy'];
      const { parent } = setup(
        room([0, 1, 2, 3].map((i) => slot(i, { nations, ballNames: [] }))),
      );
      const card = parent.find((el) => el.dataset.teamIndex === '0')!;
      expect(card.find((el) => el.classList.contains('roster-add-toggle'))!.textContent).toBe('+ Roster (6/6)');
      const chips = card.findAll((el) => el.classList.contains('roster-chip'));
      expect(chips[6].title.endsWith('(sits out: only the first 6 play)')).toBe(true);
      expect(chips[5].title.includes('sits out')).toBe(false);
    });

    it('a deleted custom country still renders its chip', () => {
      const { parent } = setup(room([slot(0, { nations: ['poland', 'c_gone'], ballNames: [] }), slot(1)]));
      const chips = parent.find((el) => el.dataset.teamIndex === '0')!.findAll((el) => el.classList.contains('roster-chip'));
      expect(chips).toHaveLength(2);
      expect(chips[1].title).toContain('Click to remove');
    });

    it('warns about crowding on a small custom map', () => {
      const { parent } = setup(
        room([0, 1, 2, 3].map((i) => slot(i, { nations: ['poland', 'uk', 'france', 'germany', 'russia'], ballNames: [] })), {
          customMapSummary: { name: 'Bunker', mapSize: 'small', biome: 'alpine', waterLevel: 6, spawnCount: 4, byteSize: 512 },
        }),
      );
      expect(parent.find((el) => el.classList.contains('crowding-warning'))!.textContent).toBe(
        '\u26A0 Crowded: 20 balls on a Small map',
      );
    });

    it("a name edit's patch carries no media", () => {
      const { parent, cbs } = setup(room([slot(0, { media: { grave: 'g.png' } }), slot(1)]));
      const input = byAria(parent, 'Team 1 name');
      input.value = 'Renamed';
      input.dispatch('input');
      input.dispatch('change');
      const patch = vi.mocked(cbs.onUpdateTeamRoster).mock.lastCall![0];
      expect(patch.name).toBe('Renamed');
      expect('removeMedia' in patch).toBe(false);
      expect('media' in patch).toBe(false);
    });

    it('a typed ball name is sent on change with the other drafts applied', () => {
      const { parent, cbs } = setup(room([slot(0), slot(1)]));
      parent.find((el) => el.classList.contains('roster-names-toggle'))!.click();
      const box = byAria(parent, 'Name for T0 ball 2');
      box.value = 'A very long name indeed';
      box.dispatch('input');
      box.dispatch('change');
      expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith(
        expect.objectContaining({ ballNames: ['Ann', 'A very long na', 'Cy'] }),
      );
    });

    it('removing a middle ball sends names shifted with it', () => {
      const { parent, cbs } = setup(room([slot(0), slot(1)]));
      const chips = parent.find((el) => el.dataset.teamIndex === '0')!.findAll((el) => el.classList.contains('roster-chip'));
      chips[1].click();
      expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith(
        expect.objectContaining({ nations: ['poland', 'france'], ballNames: ['Ann', 'Cy'] }),
      );
    });

    describe('fast roster edits', () => {
      const own = { nations: ['germany', 'russia'], ballNames: [] };
      const chips = (p: FakeElement) =>
        p.find((el) => el.dataset.teamIndex === '0')!.findAll((el) => el.classList.contains('roster-chip'));
      const openPicker = (p: FakeElement) => p.find((el) => el.classList.contains('roster-add-toggle'))!.click();
      const openNames = (p: FakeElement) => p.find((el) => el.classList.contains('roster-names-toggle'))!.click();
      const pick = (p: FakeElement, id: string) => p.find((el) => el.dataset.nationId === id)!.click();
      const type = (box: FakeElement, v: string) => {
        box.value = v;
        box.dispatch('input');
      };

      it('two quick picks both land', () => {
        const { parent, cbs } = setup(room([slot(0, own), slot(1)]));
        openPicker(parent);
        pick(parent, 'poland');
        pick(parent, 'france');
        expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith({
          nations: ['germany', 'russia', 'poland', 'france'],
          ballNames: ['', '', '', ''],
          seq: 2,
        });
        expect(chips(parent)).toHaveLength(4);
      });

      it('a chip remove then a name edit keep the name on its ball', () => {
        const { parent, cbs } = setup(room([slot(0, own), slot(1)]));
        openNames(parent);
        chips(parent)[0].click();
        const box = byAria(parent, 'Name for T0 ball 1');
        type(box, 'Bob');
        box.dispatch('change');
        expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith({ nations: ['russia'], ballNames: ['Bob'], seq: 2 });
      });

      it("the server's roster wins once it catches up", () => {
        const { parent, cbs, lobby } = setup(room([slot(0, own), slot(1)]));
        openPicker(parent);
        pick(parent, 'poland');
        lobby.syncRoomState(room([slot(0, { nations: ['germany', 'poland'], ballNames: [], rosterSeq: 1 }), slot(1)]), 'p1');
        const shown = chips(parent);
        expect(shown).toHaveLength(2);
        expect(shown[0].title).toContain('Germany');
        expect(shown[1].title).toContain('Poland');
        shown[1].click();
        expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith({ nations: ['germany'], ballNames: [''], seq: 2 });
      });

      it("dropPendingRoster shows the server's roster again", () => {
        const { parent, lobby } = setup(room([slot(0, own), slot(1)]));
        openPicker(parent);
        pick(parent, 'poland');
        lobby.dropPendingRoster();
        expect(chips(parent)).toHaveLength(2);
      });

      it('a send that fails stores no pending roster', () => {
        const { parent, cbs } = setup(room([slot(0, own), slot(1)]), 'p1', { onUpdateTeamRoster: vi.fn(() => false) });
        openPicker(parent);
        pick(parent, 'poland');
        expect(chips(parent)).toHaveLength(2);
        pick(parent, 'france');
        expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith({
          nations: ['germany', 'russia', 'france'],
          ballNames: ['', '', ''],
          seq: 1,
        });
      });

      it("seq starts above the slot's rosterSeq", () => {
        const { parent, cbs } = setup(room([slot(0, { ...own, rosterSeq: 7 }), slot(1)]));
        openPicker(parent);
        pick(parent, 'poland');
        expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith(expect.objectContaining({ seq: 8 }));
      });

      it("the echo keeps a name typed into a new ball's box", () => {
        const { parent, lobby } = setup(room([slot(0, own), slot(1)]));
        openPicker(parent);
        pick(parent, 'poland');
        openNames(parent);
        type(byAria(parent, 'Name for T0 ball 3'), 'Pip');
        lobby.syncRoomState(
          room([slot(0, { nations: ['germany', 'russia', 'poland'], ballNames: [], rosterSeq: 1 }), slot(1)]),
          'p1',
        );
        expect(byAria(parent, 'Name for T0 ball 3').value).toBe('Pip');
      });

      it('a pick after a chip remove does not inherit an old draft', () => {
        const { parent, cbs } = setup(room([slot(0, own), slot(1)]));
        openNames(parent);
        type(byAria(parent, 'Name for T0 ball 2'), 'Bob');
        chips(parent)[0].click();
        openPicker(parent);
        pick(parent, 'poland');
        expect(vi.mocked(cbs.onUpdateTeamRoster).mock.lastCall![0].ballNames).toEqual(['Bob', '']);
      });

      it('a ball-name change does not re-render', () => {
        const { parent } = setup(room([slot(0, own), slot(1)]));
        openNames(parent);
        const box = byAria(parent, 'Name for T0 ball 1');
        type(box, 'Zed');
        box.dispatch('change');
        expect(byAria(parent, 'Name for T0 ball 1')).toBe(box);
      });

      it('typing in the next box keeps a sent name on its chip', () => {
        const { parent } = setup(room([slot(0, own), slot(1)]));
        openNames(parent);
        const box = byAria(parent, 'Name for T0 ball 1');
        type(box, 'Zed');
        box.dispatch('change');
        type(byAria(parent, 'Name for T0 ball 2'), 'Ivan');
        expect(chips(parent).map((c) => c.textContent)).toEqual(['Zed×', 'Ivan×']);
      });
    });

    it('hide() drops a pending seed edit', () => {
      vi.useFakeTimers();
      try {
        const { parent, cbs, lobby } = setup(room([slot(0), slot(1)]));
        const seed = byAria(parent, 'Island Seed');
        seed.value = 'new-seed';
        seed.dispatch('input');
        lobby.hide();
        vi.advanceTimersByTime(5000);
        expect(cbs.onUpdateConfig).not.toHaveBeenCalled();
        expect(lobby.isOpen()).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('a room update keeps focus and caret in a ball-name box', () => {
      const r = room([slot(0), slot(1)]);
      const { parent, lobby } = setup(r);
      parent.find((el) => el.classList.contains('roster-names-toggle'))!.click();
      const box = parent.find((el) => el.dataset.focusKey === 'ball-name-0-0')!;
      box.value = 'Annx';
      box.dispatch('input');
      box.focus();
      box.setSelectionRange(2, 3);
      lobby.syncRoomState({ ...r, status: 'LOBBY' }, 'p1');
      const after = parent.find((el) => el.dataset.focusKey === 'ball-name-0-0')!;
      expect(after).not.toBe(box);
      expect(fakeDoc.activeElement).toBe(after);
      expect([after.selectionStart, after.selectionEnd]).toEqual([2, 3]);
      expect(after.value).toBe('Annx');
    });

    it('own echo keeps the name being typed in the next box', () => {
      const r = room([slot(0, { ballNames: ['', '', ''] }), slot(1)]);
      const { parent, cbs, lobby } = setup(r);
      parent.find((el) => el.classList.contains('roster-names-toggle'))!.click();
      const box1 = byAria(parent, 'Name for T0 ball 1');
      box1.value = 'A';
      box1.dispatch('input');
      box1.dispatch('change');
      const box2 = byAria(parent, 'Name for T0 ball 2');
      box2.value = 'Bo';
      box2.dispatch('input');
      lobby.syncRoomState(room([slot(0, { ballNames: ['A', '', ''] }), slot(1)]), 'p1');
      const after = byAria(parent, 'Name for T0 ball 2');
      expect(after.value).toBe('Bo');
      after.dispatch('change');
      expect(cbs.onUpdateTeamRoster).toHaveBeenLastCalledWith(
        expect.objectContaining({ ballNames: ['A', 'Bo', ''] }),
      );
    });

    it('unsent drafts are dropped when the match starts', () => {
      const r = room([slot(0), slot(1)]);
      const { parent, lobby } = setup(r);
      parent.find((el) => el.classList.contains('roster-names-toggle'))!.click();
      const box = byAria(parent, 'Name for T0 ball 2');
      box.value = 'Zed';
      box.dispatch('input');
      lobby.syncRoomState({ ...r, status: 'PLAYING' }, 'p1');
      lobby.syncRoomState({ ...r, status: 'LOBBY' }, 'p1');
      expect(byAria(parent, 'Name for T0 ball 2').value).toBe('');
    });

    it('another player slot shows resolved names and a read-only identity line', () => {
      const { parent } = setup(
        room([slot(0), slot(1, { graveStyle: 'obelisk', victorySound: 'airhorn', loserSound: 'boo' }), slot(2)]),
        'p3',
      );
      const card = parent.find((el) => el.dataset.teamIndex === '1')!;
      expect(card.find((el) => el.classList.contains('lobby-team-identity'))!.textContent).toBe(
        'Obelisk · Air horn / Hecklers',
      );
      expect(card.textContent).toContain('Ann');
      expect(card.findAll((el) => el.tagName === 'INPUT' || el.tagName === 'SELECT')).toHaveLength(0);
    });

    it('shows cap (n/6) with 4 teams and the over-cap note for an 8-ball slot', () => {
      const eight = ['poland', 'uk', 'france', 'germany', 'russia', 'poland', 'uk', 'france'];
      const { parent } = setup(
        room([slot(0, { nations: eight, ballNames: [] }), slot(1), slot(2), slot(3)]),
      );
      const toggle = parent.find((el) => el.classList.contains('roster-add-toggle'))!;
      expect(toggle.textContent).toBe('+ Roster (6/6)');
      expect(parent.find((el) => el.classList.contains('team-over-cap-note'))!.textContent).toBe(
        'Only the first 6 play with 4 teams.',
      );
      toggle.click();
      const pick = parent.find((el) => el.dataset.nationId === 'poland')!;
      expect(pick.title).toBe('Team full (6 max with 4 teams)');
    });

    it('warns about crowding on a small map', () => {
      const { parent } = setup(
        room([0, 1, 2, 3].map((i) => slot(i, { nations: ['poland', 'uk', 'france', 'germany', 'russia'], ballNames: [] })), {
          configSummary: { ...makeRoomState().configSummary, mapSize: 'small' },
        }),
      );
      expect(parent.find((el) => el.classList.contains('crowding-warning'))!.textContent).toBe(
        '\u26A0 Crowded: 20 balls on a Small map',
      );
    });

    describe('library countries', () => {
      const FLAG = 'c'.repeat(64) + '.png';
      const def = (name: string, flag?: string) => ({ name, accessory: 'none', flag, quips: {} }) as never;
      const entry = { id: 'x', nationId: 'c_x', country: { name: 'Xland', flag: FLAG, quips: {} } } as never;
      const mk = (r: RoomStatePayload, over: Partial<LobbyOverlayCallbacks> = {}) => {
        for (const s of r.teamSlots) registerCustomNations(s.customNations as never);
        const parent = new FakeElement('div');
        const cbs = makeCallbacks({ countryLibraryItems: () => [entry], onAddLibraryCountry: vi.fn(), ...over });
        const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
        lobby.show();
        lobby.syncRoomState(r, 'p1');
        return { parent, cbs, lobby };
      };
      const openPicker = (p: FakeElement) =>
        p.find((el) => el.classList.contains('roster-add-toggle'))?.click();
      const tile = (p: FakeElement) => p.find((el) => el.classList.contains('nation-pick-custom'));

      it('picker shows library tiles; click adds by id, not via roster update', () => {
        const { parent, cbs } = mk(room([slot(0), slot(1)]));
        openPicker(parent);
        const t = tile(parent)!;
        expect(t.textContent).toContain('Xland');
        expect(t.textContent).toContain('\u2605');
        t.click();
        expect(cbs.onAddLibraryCountry).toHaveBeenCalledWith('x');
        expect(cbs.onUpdateTeamRoster).not.toHaveBeenCalled();
      });

      it('tiles are disabled when the team is full', () => {
        const { parent } = mk(room([slot(0, { nations: Array(10).fill('poland') }), slot(1)]));
        openPicker(parent);
        expect(tile(parent)!.disabled).toBe(true);
      });

      it('custom chip shows the name; unknown id renders Unknown', () => {
        const { parent } = mk(
          room([slot(0, { nations: ['c_x', 'c_missing'], ballNames: [], customNations: { c_x: def('Xland') } }), slot(1)]),
        );
        const chips = parent.find((el) => el.dataset.teamIndex === '0')!.findAll((el) => el.classList.contains('roster-chip'));
        expect(chips[0].title).toContain('Xland');
        expect(chips[1].title).toContain('Unknown');
      });

      it('hiding others media: placeholder on tiles and other slots chips, own chips keep flag', () => {
        const r = room([
          slot(0, { nations: ['c_x'], ballNames: [], customNations: { c_x: def('Xland', FLAG) } }),
          slot(1, { nations: ['c_y'], ballNames: [], customNations: { c_y: def('Yland', FLAG) } }),
        ]);
        const { parent, lobby } = mk(r);
        const srcs = (i: string) =>
          parent.find((el) => el.dataset.teamIndex === i)!.findAll((el) => el.classList.contains('roster-chip-flag')).map((e) => e.src);
        expect(srcs('1')[0]).toContain(FLAG);
        lobby.setShowOthersMedia(false);
        expect(getCustomFlag('c_y')).toBeUndefined();
        expect(getCustomFlag('c_x')).toBe(FLAG);
        expect(srcs('1')[0] ?? '').not.toContain(FLAG);
        expect(srcs('0')[0]).toContain(FLAG);
        openPicker(parent);
        expect(tile(parent)!.find((el) => el.tagName === 'IMG')?.src ?? '').not.toContain(FLAG);
        lobby.setShowOthersMedia(true);
        expect(tile(parent)!.find((el) => el.tagName === 'IMG')!.src).toContain(FLAG);
        expect(getCustomFlag('c_y')).toBe(FLAG);
      });

      it('during a match the lobby leaves the hidden set to match_init', () => {
        const r = room([
          slot(0, { nations: ['c_x'], ballNames: [], customNations: { c_x: def('Xland', FLAG) } }),
          slot(1, { nations: ['c_y'], ballNames: [], customNations: { c_y: def('Yland', FLAG) } }),
        ]);
        const { lobby } = mk(r);
        lobby.setShowOthersMedia(false);
        setHiddenCustomFlags(['c_y']); // as match_init does
        const left = room([slot(0, { nations: ['c_x'], ballNames: [] }), slot(1)]); // c_y's owner left
        for (const status of ['PLAYING', 'MATCH_OVER'] as const) {
          lobby.syncRoomState({ ...left, status }, 'p1');
          expect(getCustomFlag('c_y')).toBeUndefined();
        }
        lobby.setShowOthersMedia(true);
        expect(getCustomFlag('c_y')).toBeUndefined();
      });
    });

    describe('saved teams and others\' media', () => {
      const FLAG = 'a'.repeat(64) + '.png';
      const CLIP = 'b'.repeat(64) + '.wav';
      const item = { id: 't1', savedBy: 'Zed', savedAt: 1, data: { name: 'Saved', nations: ['poland'], ballNames: [''], graveStyle: 'headstone', victorySound: 'fanfare', loserSound: 'trombone', media: {} } };
      const withCbs = (r: RoomStatePayload, over: Partial<LobbyOverlayCallbacks> = {}) => {
        const parent = new FakeElement('div');
        const cbs = makeCallbacks(over);
        const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
        lobby.show();
        lobby.syncRoomState(r, 'p1');
        return { parent, cbs, lobby };
      };
      const loadBtn = (p: FakeElement) => p.find((el) => el.tagName === 'BUTTON' && el.textContent.includes('Load saved team'));

      it('own slot can load a saved team', () => {
        const onLoadLibraryTeam = vi.fn();
        const { parent } = withCbs(room([slot(0), slot(1)]), {
          onLoadLibraryTeam,
          teamLibraryItems: () => [item] as never,
        });
        loadBtn(parent)!.click();
        parent.find((el) => el.classList.contains('team-library-pick'))!.click();
        expect(onLoadLibraryTeam).toHaveBeenCalledWith('t1');
        expect(parent.find((el) => el.classList.contains('team-library-menu'))).toBeUndefined();
      });

      it('hide-others strips uploaded flags from the load menu rows', () => {
        const flagged = { ...item, data: { ...item.data, media: { flag: FLAG } } };
        const items = [flagged];
        const open = (hide: boolean) => {
          const { parent, lobby } = withCbs(room([slot(0), slot(1)]), { onLoadLibraryTeam: vi.fn(), teamLibraryItems: () => items as never });
          lobby.setShowOthersMedia(!hide);
          loadBtn(parent)!.click();
          return parent.find((el) => el.classList.contains('team-library-pick'))!.find((el) => el.tagName === 'IMG');
        };
        expect(open(false)?.src).toContain(FLAG);
        expect(open(true)?.src ?? '').not.toContain(FLAG);
        expect(flagged.data.media.flag).toBe(FLAG);
      });

      it('no load button without saved teams', () => {
        const { parent } = withCbs(room([slot(0), slot(1)]), { onLoadLibraryTeam: vi.fn(), teamLibraryItems: () => [] });
        expect(loadBtn(parent)).toBeUndefined();
      });

      it('choosing a built-in grave removes the uploaded picture by name', () => {
        const { parent, cbs } = withCbs(room([slot(0, { media: { grave: FLAG, victory: CLIP } }), slot(1)]));
        const sel = byAria(parent, 'Grave style for T0');
        expect(sel.value).toBe('uploaded');
        sel.value = 'cross';
        sel.dispatch('change');
        expect(cbs.onUpdateTeamRoster).toHaveBeenCalledWith(
          expect.objectContaining({ graveStyle: 'cross', removeMedia: ['grave'] }),
        );
      });

      it('choosing a built-in grave over the uploaded picture still sends removeMedia', () => {
        const { parent, cbs } = withCbs(room([slot(0, { media: { grave: FLAG } }), slot(1)]));
        const sel = byAria(parent, 'Grave style for T0');
        sel.value = 'cross';
        sel.dispatch('change');
        expect(vi.mocked(cbs.onUpdateTeamRoster).mock.lastCall![0].removeMedia).toEqual(['grave']);
      });

      it('a built-in pick on a field with no upload sends no removeMedia', () => {
        const { parent, cbs } = withCbs(room([slot(0, { media: { victory: CLIP } }), slot(1)]));
        const sel = byAria(parent, 'Grave style for T0');
        sel.value = 'cross';
        sel.dispatch('change');
        const patch = vi.mocked(cbs.onUpdateTeamRoster).mock.lastCall![0];
        expect(patch.graveStyle).toBe('cross');
        expect('removeMedia' in patch).toBe(false);
        expect('media' in patch).toBe(false);
      });

      it('the show-others checkbox keeps focus across re-render', () => {
        let lobbyRef: LobbyOverlay | null = null;
        const { parent, lobby } = withCbs(room([slot(0), slot(1)]), {
          onShowOthersMediaChange: (show) => lobbyRef!.setShowOthersMedia(show),
        });
        lobbyRef = lobby;
        const find = () => byAria(parent, "Show other players' pictures and sounds");
        const box = find();
        expect(box.dataset.focusKey).toBe('show-others');
        box.focus();
        box.checked = false;
        box.dispatch('change');
        const after = find();
        expect(after).not.toBe(box);
        expect(after.checked).toBe(false);
        expect(fakeDoc.activeElement).toBe(after);
      });

      it('previewing an uploaded clip passes its url', () => {
        const onPreviewTeamSound = vi.fn();
        const { parent } = withCbs(room([slot(0, { media: { victory: CLIP } }), slot(1)]), { onPreviewTeamSound });
        parent.find((el) => el.getAttribute('aria-label') === 'Preview victory sound for T0')!.click();
        expect(onPreviewTeamSound).toHaveBeenCalledWith('victory', 'fanfare', expect.stringContaining(CLIP));
      });

      const headSrcs = (p: FakeElement, idx: string) =>
        p.find((el) => el.dataset.teamIndex === idx)!.findAll((el) => el.classList.contains('tp-team-flag')).map((e) => e.src);

      it('hide-others shows the country flag for other slots', () => {
        const r = room([slot(0, { media: { flag: FLAG } }), slot(1, { media: { flag: FLAG, grave: FLAG } })]);
        const { parent, lobby } = withCbs(r);
        expect(headSrcs(parent, '1')[0]).toContain(FLAG);
        lobby.setShowOthersMedia(false);
        expect((headSrcs(parent, '1')[0] ?? '')).not.toContain(FLAG);
        expect(headSrcs(parent, '0')[0]).toContain(FLAG);
        const line = parent.find((el) => el.dataset.teamIndex === '1')!.find((el) => el.classList.contains('lobby-team-identity'))!;
        expect(line.textContent).not.toContain('Uploaded');
      });

      it('other slot identity line says uploaded when shown', () => {
        const { parent } = withCbs(room([slot(0), slot(1, { media: { grave: FLAG, loser: CLIP } })]));
        const line = parent.find((el) => el.dataset.teamIndex === '1')!.find((el) => el.classList.contains('lobby-team-identity'))!;
        expect(line.textContent).toContain('Uploaded picture');
        expect(line.textContent).toContain('Uploaded clip');
      });

      it('the checkbox reports changes and reflects the stored value', () => {
        const onShowOthersMediaChange = vi.fn();
        const { parent, lobby } = withCbs(room([slot(0), slot(1)]), { onShowOthersMediaChange });
        const box = parent.find((el) => el.getAttribute('aria-label') === "Show other players' pictures and sounds")!;
        expect(box.checked).toBe(true);
        box.checked = false;
        box.dispatch('change');
        expect(onShowOthersMediaChange).toHaveBeenCalledWith(false);
        lobby.setShowOthersMedia(false);
        expect(parent.find((el) => el.getAttribute('aria-label') === "Show other players' pictures and sounds")!.checked).toBe(false);
      });
    });
    it('exposes Super Weapons controls for host and summary row for guest', () => {
      const parent = new FakeElement('div');
      const cbs = makeCallbacks();
      const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
      lobby.show();

      // Host view
      const hostRoom = makeRoomState();
      lobby.syncRoomState(hostRoom, 'p1');
      const cratesBtn = parent.find((el) => el.dataset.superWeapons === 'crates')!;
      const sandboxBtn = parent.find((el) => el.dataset.superWeapons === 'sandbox')!;
      const offBtn = parent.find((el) => el.dataset.superWeapons === 'off')!;
      expect(cratesBtn).toBeDefined();
      expect(sandboxBtn).toBeDefined();
      expect(offBtn).toBeDefined();
      expect(cratesBtn.classList.contains('active')).toBe(true);

      sandboxBtn.click();
      expect(sandboxBtn.blurCount).toBe(1);
      expect(cbs.onUpdateConfig).toHaveBeenCalledWith({ superWeapons: 'sandbox' });

      // Non-host (guest) summary view
      const guestRoom = makeRoomState({
        configSummary: {
          ...makeRoomState().configSummary,
          superWeapons: 'sandbox',
        },
      });
      lobby.syncRoomState(guestRoom, 'p2');
      const rows = parent.findAll((el) => el.classList.contains('lobby-summary-row'));
      const superRow = rows.find((r) => r.textContent.includes('Super Weapons'));
      expect(superRow).toBeDefined();
      expect(superRow!.textContent).toContain('Sandbox');

      lobby.dispose();
    });

    it('exposes Forts Mode & Fort Template controls for host (auto-bumping small->medium, hiding Terrain & Countries, blurring buttons) and shows Game Mode / Fort Arena summary for guests', () => {
      const parent = new FakeElement('div');
      const cbs = makeCallbacks();
      const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
      lobby.show();

      // Host in Classic with mapSize: 'small'
      const smallClassicRoom = makeRoomState({
        configSummary: {
          ...makeRoomState().configSummary,
          gameMode: 'classic',
          mapSize: 'small',
        },
      });
      lobby.syncRoomState(smallClassicRoom, 'p1');

      const classicBtn = parent.find((el) => el.dataset.gameMode === 'classic')!;
      const fortsBtn = parent.find((el) => el.dataset.gameMode === 'forts')!;
      expect(classicBtn).toBeDefined();
      expect(fortsBtn).toBeDefined();
      expect(classicBtn.classList.contains('active')).toBe(true);
      expect(parent.find((el) => el.dataset.preset === 'shattered_archipelago')).toBeDefined();
      expect(parent.find((el) => el.dataset.fortTemplate === 'twin_citadels')).toBeUndefined();

      // Switching from Classic(small) -> Forts emits { gameMode: 'forts', mapSize: 'medium' } and blurs
      fortsBtn.click();
      expect(fortsBtn.blurCount).toBe(1);
      expect(cbs.onUpdateConfig).toHaveBeenCalledWith({
        gameMode: 'forts',
        mapSize: 'medium',
      });

      // Switching from Classic(large) -> Forts preserves mapSize: 'large' (only sends { gameMode: 'forts' })
      const largeClassicRoom = makeRoomState({
        configSummary: {
          ...makeRoomState().configSummary,
          gameMode: 'classic',
          mapSize: 'large',
        },
      });
      lobby.syncRoomState(largeClassicRoom, 'p1');
      const fortsFromLargeBtn = parent.find((el) => el.dataset.gameMode === 'forts')!;
      fortsFromLargeBtn.click();
      expect(fortsFromLargeBtn.blurCount).toBe(1);
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({ gameMode: 'forts' });

      // Host in Forts Siege sees Fort Template pills and hides Terrain & Countries selector
      const fortsRoom = makeRoomState({
        configSummary: {
          ...makeRoomState().configSummary,
          gameMode: 'forts',
          fortTemplate: 'twin_citadels',
          mapSize: 'large',
        },
      });
      lobby.syncRoomState(fortsRoom, 'p1');

      expect(parent.find((el) => el.dataset.preset === 'shattered_archipelago')).toBeUndefined();
      const twinBtn = parent.find((el) => el.dataset.fortTemplate === 'twin_citadels')!;
      const causewayBtn = parent.find((el) => el.dataset.fortTemplate === 'siege_causeway')!;
      const bastionBtn = parent.find((el) => el.dataset.fortTemplate === 'highland_bastion')!;
      expect(twinBtn).toBeDefined();
      expect(causewayBtn).toBeDefined();
      expect(bastionBtn).toBeDefined();
      expect(twinBtn.classList.contains('active')).toBe(true);
      expect(parent.textContent).toContain('Add ≥ 2 Keep markers in Level Editor for Forts Siege');

      causewayBtn.click();
      expect(causewayBtn.blurCount).toBe(1);
      expect(cbs.onUpdateConfig).toHaveBeenCalledWith({ fortTemplate: 'siege_causeway' });

      // Guest summary view in Forts Siege shows Game Mode: Forts Siege and Fort Arena: Siege Causeway (no Map row)
      const guestFortsRoom = makeRoomState({
        configSummary: {
          ...makeRoomState().configSummary,
          gameMode: 'forts',
          fortTemplate: 'siege_causeway',
        },
      });
      lobby.syncRoomState(guestFortsRoom, 'p2');
      const rows = parent.findAll((el) => el.classList.contains('lobby-summary-row'));
      const modeRow = rows.find((r) => r.textContent.includes('Game Mode'));
      const arenaRow = rows.find((r) => r.textContent.includes('Fort Arena'));
      const mapRowForts = parent.find((el) => el.classList.contains('lobby-summary-row-map'));
      expect(modeRow).toBeDefined();
      expect(modeRow!.textContent).toContain('Forts Siege');
      expect(arenaRow).toBeDefined();
      expect(arenaRow!.textContent).toContain('Siege Causeway');
      expect(mapRowForts).toBeUndefined();

      // Guest summary view in Classic Skirmish shows Game Mode: Classic Skirmish and Map row
      lobby.syncRoomState(makeRoomState(), 'p2');
      const classicRows = parent.findAll((el) => el.classList.contains('lobby-summary-row'));
      expect(classicRows.find((r) => r.textContent.includes('Game Mode'))?.textContent).toContain(
        'Classic Skirmish',
      );
      expect(parent.find((el) => el.classList.contains('lobby-summary-row-map'))).toBeDefined();

      lobby.dispose();
    });

    it('offers Side View with strip styles: host patches mode and style, hides Forts/preset fields; guests see a read-only summary', () => {
      const parent = new FakeElement('div');
      const cbs = makeCallbacks();
      const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
      lobby.show();

      lobby.syncRoomState(makeRoomState(), 'p1');
      const sideBtn = parent.find((el) => el.dataset.gameMode === 'side')!;
      expect(sideBtn.textContent).toBe('Side View');
      expect(parent.find((el) => el.dataset.stripStyle === 'cavern')).toBeUndefined();
      sideBtn.click();
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({ gameMode: 'side' });

      const sideRoom = makeRoomState({
        configSummary: { ...makeRoomState().configSummary, gameMode: 'side', stripStyle: 'cavern' },
      });
      lobby.syncRoomState(sideRoom, 'p1');
      expect(parent.find((el) => el.dataset.preset === 'shattered_archipelago')).toBeUndefined();
      expect(parent.find((el) => el.dataset.fortTemplate === 'twin_citadels')).toBeUndefined();
      expect(parent.find((el) => el.dataset.stripStyle === 'cavern')!.classList.contains('active')).toBe(true);
      parent.find((el) => el.dataset.stripStyle === 'spires')!.click();
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({ stripStyle: 'spires' });
      parent.find((el) => el.dataset.stripStyle === 'great_hall')!.click(); // a named map
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({ stripStyle: 'great_hall' });

      lobby.syncRoomState(sideRoom, 'p2');
      expect(parent.find((el) => el.dataset.stripStyle !== undefined)).toBeUndefined();
      const rows = parent.findAll((el) => el.classList.contains('lobby-summary-row'));
      expect(rows.find((r) => r.textContent.includes('Game Mode'))?.textContent).toContain('Side View');
      expect(rows.find((r) => r.textContent.includes('Strip Style'))?.textContent).toContain('Cavern');

      lobby.dispose();
    });

    it('offers Rope Anchors in 3D modes too, and says so to guests', () => {
      const parent = new FakeElement('div');
      const cbs = makeCallbacks();
      const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
      lobby.show();
      for (const gameMode of ['classic', 'forts'] as const) {
        const room = makeRoomState({ configSummary: { ...makeRoomState().configSummary, gameMode, ropeAnchors: false } });
        lobby.syncRoomState(room, 'p1');
        parent.find((el) => el.dataset.ropeAnchors === 'everywhere')!.click();
        expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({ ropeAnchors: true });
        lobby.syncRoomState(room, 'p2');
        const rows = parent.findAll((el) => el.classList.contains('lobby-summary-row'));
        expect(rows.find((r) => r.textContent.includes('Rope Anchors'))?.textContent).toContain('Off');
      }
      lobby.dispose();
    });

    it('offers a host only the maps that fit the mode: side view maps in Side View', () => {
      const parent = new FakeElement('div');
      const lobby = new LobbyOverlay(parent as unknown as HTMLElement, makeCallbacks());
      lobby.show();
      const base = { biome: 'temperate' as const, waterLevel: 6, spawnCount: 4, updatedAt: 1, mapSize: 'small' as const };
      lobby.setCustomMaps([
        { ...base, id: 'flat', name: 'Island' },
        { ...base, id: 'strip', name: 'Strip', view: 'side' },
      ]);
      const chips = () => parent.findAll((el) => el.dataset.customMapId !== undefined).map((el) => el.dataset.customMapId);
      const generated = () => parent.find((el) => el.dataset.customMap === 'procedural')!.textContent;

      lobby.syncRoomState(makeRoomState(), 'p1');
      expect([chips(), generated()]).toEqual([['flat'], 'Procedural']);

      const sideRoom = makeRoomState({ configSummary: { ...makeRoomState().configSummary, gameMode: 'side' } });
      lobby.syncRoomState(sideRoom, 'p1');
      expect([chips(), generated()]).toEqual([['strip'], 'Generated strip']);
      expect(parent.find((el) => el.dataset.customMapId === 'strip')!.title).toContain('Small (192)');
      lobby.dispose();
    });

    it('Sea (Random / Normal / Deep) is patched by the host and read by guests, in Forts too', () => {
      const parent = new FakeElement('div');
      const cbs = makeCallbacks();
      const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
      lobby.show();
      const pills = () => parent.findAll((el) => el.dataset.sea !== undefined);
      const row = () => parent.findAll((el) => el.classList.contains('lobby-summary-row')).find((r) => r.textContent.startsWith('Sea'));
      const room = (patch: object) => makeRoomState({ configSummary: { ...makeRoomState().configSummary, ...patch } });

      lobby.syncRoomState(room({}), 'p1');
      expect(pills().map((p) => [p.textContent, p.classList.contains('active')])).toEqual([['Random', false], ['Normal', true], ['Deep', false]]);
      pills()[2].click();
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({ sea: 'deep' });
      lobby.syncRoomState(room({ sea: 'deep' }), 'p2');
      expect(row()?.textContent).toContain('Deep');

      const lagoon = room({ gameMode: 'side', stripStyle: 'lagoon' });
      lobby.syncRoomState(lagoon, 'p1');
      expect(pills().map((p) => [p.classList.contains('active'), p.disabled])).toEqual([[false, true], [false, true], [true, true]]);
      lobby.syncRoomState(lagoon, 'p2');
      expect(row()?.textContent).toContain('Deep');

      const forts = room({ gameMode: 'forts', sea: 'random' });
      lobby.syncRoomState(forts, 'p1');
      expect(pills().map((p) => [p.classList.contains('active'), p.disabled])).toEqual([[true, false], [false, false], [false, false]]);
      lobby.syncRoomState(forts, 'p2');
      expect(row()?.textContent).toContain('Random');
      lobby.dispose();
    });

    it('Rope Anchors (Off / Everywhere) starts Off and is patched by the host', () => {
      const parent = new FakeElement('div');
      const cbs = makeCallbacks();
      const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
      lobby.show();
      const pills = () => parent.findAll((el) => el.dataset.ropeAnchors !== undefined);
      const rows = () => parent.findAll((el) => el.classList.contains('lobby-summary-row'));
      const room = (ropeAnchors: boolean) =>
        makeRoomState({
          configSummary: { ...makeRoomState().configSummary, gameMode: 'side', ropeAnchors },
        });

      lobby.syncRoomState(room(false), 'p1');
      expect(pills().map((p) => [p.dataset.ropeAnchors, p.textContent])).toEqual([
        ['off', 'Off'],
        ['everywhere', 'Everywhere'],
      ]);
      expect(pills().map((p) => p.classList.contains('active'))).toEqual([true, false]);
      pills()[1].click();
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({ ropeAnchors: true });

      lobby.syncRoomState(room(true), 'p1');
      expect(pills().map((p) => p.classList.contains('active'))).toEqual([false, true]);
      pills()[0].click();
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({ ropeAnchors: false });

      // Only the host changes it; the guest reads it in the summary.
      lobby.syncRoomState(room(true), 'p2');
      expect(pills()).toHaveLength(0);
      const labels = rows().map((r) => r.textContent);
      const at = labels.findIndex((t) => t.includes('Rope Anchors'));
      expect(labels[at]).toContain('Everywhere');
      expect(labels[at - 1]).toContain('Strip Style');

      lobby.dispose();
    });

    it('emits one atomic patch for Host Single Country + suggested biome and preserves manual biome overrides', () => {
      const parent = new FakeElement('div');
      const cbs = makeCallbacks();
      const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
      lobby.show();

      const baseRoom = makeRoomState({
        configSummary: {
          ...makeRoomState().configSummary,
          preset: 'shattered_archipelago',
          biome: 'alpine',
        },
      });
      lobby.syncRoomState(baseRoom, 'p1');

      // Entering Single Country from Procedural auto-suggests Italy's temperate biome in ONE atomic patch
      parent.find((el) => el.dataset.mapMode === 'single')!.click();
      expect(cbs.onUpdateConfig).toHaveBeenCalledTimes(1);
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({
        preset: 'country',
        countryMap: { layout: 'single', countries: ['italy'] },
        biome: 'temperate',
      });

      // Server echoes Single Country (Italy, temperate)
      lobby.syncRoomState(
        makeRoomState({
          configSummary: {
            ...baseRoom.configSummary,
            preset: 'country',
            countryMap: { layout: 'single', countries: ['italy'] },
            biome: 'temperate',
          },
        }),
        'p1',
      );

      // Clicking Egypt sends ONE atomic patch updating countryMap + suggested desert biome
      parent.find((el) => el.dataset.countryId === 'egypt')!.click();
      expect(cbs.onUpdateConfig).toHaveBeenCalledTimes(2);
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({
        preset: 'country',
        countryMap: { layout: 'single', countries: ['egypt'] },
        biome: 'desert',
      });

      // Host manually overrides biome to Volcanic and server echoes it
      lobby.syncRoomState(
        makeRoomState({
          configSummary: {
            ...baseRoom.configSummary,
            preset: 'country',
            countryMap: { layout: 'single', countries: ['egypt'] },
            biome: 'desert',
          },
        }),
        'p1',
      );
      parent.find((el) => el.dataset.biome === 'volcanic')!.click();
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({ biome: 'volcanic' });
      lobby.syncRoomState(
        makeRoomState({
          configSummary: {
            ...baseRoom.configSummary,
            preset: 'country',
            countryMap: { layout: 'single', countries: ['egypt'] },
            biome: 'volcanic',
          },
        }),
        'p1',
      );

      // Switching to Switzerland preserves manual Volcanic biome (no biome key in patch)
      parent.find((el) => el.dataset.countryId === 'switzerland')!.click();
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({
        preset: 'country',
        countryMap: { layout: 'single', countries: ['switzerland'] },
      });

      lobby.dispose();
    });

    it('derives Single Country biome suggestions statelessly across rapid pre-echo clicks and host migration', () => {
      const parent = new FakeElement('div');
      const cbs = makeCallbacks();
      const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
      lobby.show();

      // 1. Rapid back-to-back Single Country clicks before server echo:
      // Room is on Italy (defaultBiome: temperate) with biome: temperate.
      const italyRoom = makeRoomState({
        configSummary: {
          ...makeRoomState().configSummary,
          preset: 'country',
          countryMap: { layout: 'single', countries: ['italy'] },
          biome: 'temperate',
        },
      });
      lobby.syncRoomState(italyRoom, 'p1');

      // First click: Egypt -> suggests desert
      parent.find((el) => el.dataset.countryId === 'egypt')!.click();
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({
        preset: 'country',
        countryMap: { layout: 'single', countries: ['egypt'] },
        biome: 'desert',
      });

      // Second click BEFORE server echo: room is still Italy/temperate, so Japan still suggests volcanic!
      parent.find((el) => el.dataset.countryId === 'japan')!.click();
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({
        preset: 'country',
        countryMap: { layout: 'single', countries: ['japan'] },
        biome: 'volcanic',
      });

      // 2. Guest-to-Host migration: p2 inherits a room on Egypt (defaultBiome: desert)
      // with manual Alpine biome -> switching to Japan preserves Alpine without overwriting biome.
      const migratedRoom = makeRoomState({
        hostPlayerId: 'p2',
        configSummary: {
          ...makeRoomState().configSummary,
          preset: 'country',
          countryMap: { layout: 'single', countries: ['egypt'] },
          biome: 'alpine',
        },
      });
      lobby.syncRoomState(migratedRoom, 'p2');
      parent.find((el) => el.dataset.countryId === 'japan')!.click();
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({
        preset: 'country',
        countryMap: { layout: 'single', countries: ['japan'] },
      });

      lobby.dispose();
    });

    it('supports Host Country Mix, disables MapSelectorControl under custom maps, and syncs live team-country chips for Guests', () => {
      const parent = new FakeElement('div');
      const cbs = makeCallbacks();
      const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
      lobby.show();

      const hostRoom = makeRoomState();
      lobby.syncRoomState(hostRoom, 'p1');

      // Host switches to Country Mix and enables Match Team Countries
      parent.find((el) => el.dataset.mapMode === 'mix')!.click();
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({
        preset: 'country',
        countryMap: { layout: 'islands', countries: ['poland', 'germany'] },
      });

      const teamCb = parent.find((el) => el.dataset.mapAction === 'team-countries')!;
      teamCb.checked = true;
      teamCb.dispatch('change');
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({
        preset: 'country',
        countryMap: {
          layout: 'islands',
          countries: ['poland', 'germany'],
          useTeamCountries: true,
        },
      });

      // Custom map disables MapSelectorControl in Host view
      lobby.syncRoomState(
        makeRoomState({
          customMapSummary: {
            name: 'Bunker',
            mapSize: 'small',
            biome: 'alpine',
            waterLevel: 6,
            spawnCount: 4,
            byteSize: 512,
          },
        }),
        'p1',
      );
      expect(parent.find((el) => el.dataset.mapMode === 'single')!.disabled).toBe(true);
      expect(parent.find((el) => el.dataset.preset === 'fjord_strait')!.disabled).toBe(true);

      // Guest read-only view displays formatted summary + live resolved team-country flag chips
      const mixRoom = makeRoomState({
        configSummary: {
          ...makeRoomState().configSummary,
          preset: 'country',
          countryMap: {
            layout: 'islands',
            countries: [],
            useTeamCountries: true,
          },
        },
      });
      lobby.syncRoomState(mixRoom, 'p2');
      const mapRow = parent.find((el) => el.classList.contains('lobby-summary-row-map'))!;
      expect(mapRow.textContent).toContain('Team Countries (Islands): Poland + Germany');
      let flagChips = parent.findAll((el) => Boolean(el.dataset.lobbyMapCountry));
      expect(flagChips.map((el) => el.dataset.lobbyMapCountry)).toEqual(['poland', 'germany']);

      // When a teammate updates their roster to Japan, Guest flag chips & summary refresh immediately
      const updatedMixRoom = makeRoomState({
        ...mixRoom,
        teamSlots: mixRoom.teamSlots.map((slot, idx) =>
          idx === 1 ? { ...slot, nations: ['japan', 'italy'] } : slot,
        ),
      });
      lobby.syncRoomState(updatedMixRoom, 'p2');
      const updatedMapRow = parent.find((el) => el.classList.contains('lobby-summary-row-map'))!;
      expect(updatedMapRow.textContent).toContain('Team Countries (Islands): Poland + Japan');
      flagChips = parent.findAll((el) => Boolean(el.dataset.lobbyMapCountry));
      expect(flagChips.map((el) => el.dataset.lobbyMapCountry)).toEqual(['poland', 'japan']);

      lobby.dispose();
    });

    it('renders gold FORTS badge on Fort-ready custom maps, preserves Fort-ready custom map on Forts Siege, hides procedural Fort Template, and enforces non-destructive team-count guard', () => {
      const parent = new FakeElement('div');
      const cbs = makeCallbacks();
      const lobby = new LobbyOverlay(parent as unknown as HTMLElement, cbs);
      lobby.setCustomMaps([
        {
          id: 'classic-map',
          name: 'Plain Island',
          mapSize: 'small',
          biome: 'temperate',
          waterLevel: 6,
          spawnCount: 4,
          fortTeamCount: 0,
          updatedAt: 1,
        },
        {
          id: 'fort-map-2t',
          name: 'Twin Bastion',
          mapSize: 'small',
          biome: 'alpine',
          waterLevel: 6,
          spawnCount: 4,
          fortTeamCount: 2,
          updatedAt: 2,
        },
      ]);
      lobby.show();

      // 1. Host with Fort-ready custom map attached in Classic -> badge on picker & summary card; clicking Forts Siege sends { gameMode: 'forts' } (keeps custom map!)
      const hostClassicWithFortMap = makeRoomState({
        configSummary: {
          ...makeRoomState().configSummary,
          gameMode: 'classic',
          mapSize: 'small',
        },
        customMapSummary: {
          name: 'Twin Bastion',
          mapSize: 'small',
          biome: 'alpine',
          waterLevel: 6,
          spawnCount: 4,
          byteSize: 1024,
          fortTeamCount: 2,
        },
      });
      lobby.syncRoomState(hostClassicWithFortMap, 'p1');

      const plainBtn = parent.find((el) => el.dataset.customMapId === 'classic-map')!;
      const fortMapBtn = parent.find((el) => el.dataset.customMapId === 'fort-map-2t')!;
      expect(plainBtn.find((el) => el.classList.contains('custom-map-forts-badge'))).toBeUndefined();
      const pickerBadge = fortMapBtn.find((el) => el.classList.contains('custom-map-forts-badge'))!;
      expect(pickerBadge).toBeDefined();
      expect(pickerBadge.textContent).toContain('🏰 FORTS (2T)');

      const summaryBadge = parent.find((el) => el.getAttribute('data-testid') === 'lobby-custom-map-badge')!;
      expect(summaryBadge.textContent).toContain('🏰 FORTS (2T)');

      const fortsBtn = parent.find((el) => el.dataset.gameMode === 'forts')!;
      fortsBtn.click();
      expect(fortsBtn.blurCount).toBe(1);
      expect(cbs.onUpdateConfig).toHaveBeenLastCalledWith({ gameMode: 'forts' });

      // 2. Host in Forts Siege with 3 ready teams on a 2T custom Fort map -> hides Fort Template, disables 3/4 team pills, warns & disables Start Match without deleting teams
      const threeTeamSlots = [
        ...makeRoomState().teamSlots,
        {
          teamIndex: 2,
          kind: 'cpu' as const,
          cpuDifficulty: 'normal' as const,
          name: 'Coalition',
          color: '#ffb703',
          nations: ['france', 'japan'],
          ballNames: [],
          graveStyle: 'headstone' as const,
          victorySound: 'fanfare' as const,
          loserSound: 'trombone' as const,
          media: {},
          customNations: {},
          playerId: null,
        },
      ];
      const hostFortsOverCap = makeRoomState({
        configSummary: {
          ...makeRoomState().configSummary,
          gameMode: 'forts',
          mapSize: 'small',
        },
        customMapSummary: {
          name: 'Twin Bastion',
          mapSize: 'small',
          biome: 'alpine',
          waterLevel: 6,
          spawnCount: 4,
          byteSize: 1024,
          fortTeamCount: 2,
        },
        teamSlots: threeTeamSlots,
        players: [
          makeRoomState().players[0],
          { ...makeRoomState().players[1], ready: true },
        ],
      });
      lobby.syncRoomState(hostFortsOverCap, 'p1');

      // Procedural Fort Template controls hidden
      expect(parent.find((el) => el.dataset.fortTemplate === 'twin_citadels')).toBeUndefined();

      // Team count pills > 2 disabled
      const teams3Btn = parent.find((el) => el.dataset.teamCount === '3')!;
      const teams4Btn = parent.find((el) => el.dataset.teamCount === '4')!;
      expect(teams3Btn.disabled).toBe(true);
      expect(teams4Btn.disabled).toBe(true);

      // Start Match disabled with inline warning
      const startBtn = parent.find((el) => el.getAttribute('data-testid') === 'lobby-start-btn')!;
      expect(startBtn.disabled).toBe(true);
      expect(parent.textContent).toContain(
        'This custom Fort map supports up to 2 teams — remove extra teams or switch to Classic',
      );

      // 3. Reducing to 2 teams re-enables Start Match & Guest view also shows FORTS badge
      const hostFortsValid = {
        ...hostFortsOverCap,
        teamSlots: hostFortsOverCap.teamSlots.slice(0, 2),
      };
      lobby.syncRoomState(hostFortsValid, 'p1');
      const startBtnOk = parent.find((el) => el.getAttribute('data-testid') === 'lobby-start-btn')!;
      expect(startBtnOk.disabled).toBe(false);

      lobby.syncRoomState(hostFortsValid, 'p2');
      const guestSummaryBadge = parent.find((el) => el.getAttribute('data-testid') === 'lobby-custom-map-badge')!;
      expect(guestSummaryBadge.textContent).toContain('🏰 FORTS (2T)');

      lobby.dispose();
    });
  });
});
