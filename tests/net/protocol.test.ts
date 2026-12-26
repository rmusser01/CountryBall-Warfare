import { describe, expect, it } from 'vitest';
import {
  MAX_PLAYER_NAME_LEN,
  MAX_TEAM_NAME_LEN,
  MAX_WS_PAYLOAD_BYTES,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  isBuildMismatch,
  isValidRoomCode,
  parseClientMessage,
  parseServerMessage,
  sanitizeDisplayName,
  type ClientActionPayload,
  type FilteredMatchSnapshot,
  type RoomStatePayload,
  type ServerMessage,
} from '../../src/net/Protocol';
import { MAX_CUSTOM_FORT_SLOTS } from '../../src/sim/voxel/FortSlotGraph';
import {
  COUNTRY_MAP_IDS,
  DEFAULT_ISLAND_PRESET,
  PROCEDURAL_PRESETS,
  type DisasterState,
  type FortSlotDef,
  type MatchConfig,
  type SimEvent,
  type UnitState,
} from '../../src/sim/game/Types';

function makeUnit(overrides: Partial<UnitState> = {}): UnitState {
  return {
    id: 'u1',
    teamIndex: 0,
    nationId: 'poland',
    name: 'Poland 1',
    hp: 100,
    maxHp: 150,
    alive: true,
    poisoned: false,
    frozen: false,
    pos: { x: 40, y: 18, z: 40 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    grounded: true,
    settled: true,
    sleepTimer: 0,
    fallStartY: 18,
    eyeState: 'idle',
    hurtTimer: 0,
    capsuleRadius: 1.2,
    capsuleHeight: 2.4,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<FilteredMatchSnapshot> = {}): FilteredMatchSnapshot {
  return {
    phase: 'ACTING',
    roundNumber: 1,
    turnCount: 1,
    waterLevel: 6,
    suddenDeathActive: false,
    wind: { x: 1.2, z: -0.5, strength: 1.3, angle: 0.4 },
    teams: [
      {
        index: 0,
        name: 'Red',
        color: '#e63946',
        isCpu: false,
        cpuDifficulty: 'normal',
        ammo: { bazooka: Infinity, mortar: 3 },
        nextUnitCursor: 1,
        totalHp: 100,
      },
      {
        index: 1,
        name: 'Blue',
        color: '#3a86ff',
        isCpu: true,
        cpuDifficulty: 'normal',
        ammo: {},
        nextUnitCursor: 0,
        totalHp: 100,
      },
    ],
    units: [makeUnit()],
    projectiles: [],
    mines: [],
    crates: [],
    fireEmbers: [],
    gasClouds: [],
    critters: [],
    disasters: [],
    forts: null,
    activeTeamIndex: 0,
    activeUnitId: 'u1',
    turnTimer: 42.5,
    retreatTimer: 0,
    selectedWeapon: 'bazooka',
    fuseSeconds: 3,
    isCharging: false,
    chargeRatio: 0,
    shotgunShotsLeft: 2,
    ropeLatchesLeft: 5,
    activeTool: null,
    jetpackUsedThisTurn: false,
    pogoUsedThisTurn: false,
    bridgeUsedThisTurn: false,
    parachuteUsedThisTurn: false,
    parachuteArmed: false,
    lowGravityActive: false,
    lowGravityUsedThisTurn: false,
    damageMultiplier: 1,
    doubleDamageUsedThisTurn: false,
    homingTarget: null,
    radarScan: null,
    winnerTeamIndex: null,
    isDraw: false,
    stats: {
      totalDamageByTeam: [0, 0],
      biggestSingleHit: { unitName: 'None', damage: 0 },
      drownings: 0,
      shotsFired: 0,
      cratesCollected: 0,
    },
    ...overrides,
  };
}

function makeRoomStatePayload(overrides: Partial<RoomStatePayload> = {}): RoomStatePayload {
  return {
    roomCode: 'AB23CD',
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
      mapSize: 'small',
      seed: 'seed-1',
      turnSeconds: 45,
      retreatSeconds: 5,
      ballSelect: true,
      gunGame: false,
      startHp: 100,
      ammo: {},
      suddenDeathRound: 8,
      suddenDeathOneHp: false,
      crateIntervalTurns: 2,
      fogOfWar: true,
      fogVisionRadius: 34,
      superWeapons: 'crates',
    },
    customMapSummary: null,
    teamSlots: [
      {
        teamIndex: 0,
        kind: 'human',
        cpuDifficulty: 'normal',
        name: 'Red',
        color: '#e63946',
        nations: ['poland'],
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
        kind: 'cpu',
        cpuDifficulty: 'normal',
        name: 'Blue',
        color: '#3a86ff',
        nations: ['uk'],
        ballNames: ['Bolek'],
        graveStyle: 'cross',
        victorySound: 'cheer',
        loserSound: 'boo',
        media: {},
        customNations: {},
        playerId: null,
      },
    ],
    players: [
      {
        playerId: 'p1',
        name: 'Alice',
        teamIndex: 0,
        isHost: true,
        ready: true,
        connected: true,
        graceEndsAt: null,
        cpuTakeover: false,
        pendingHumanReclaim: false,
      },
    ],
    ...overrides,
  };
}

function makeMatchConfig(): MatchConfig {
  return {
    seed: 'seed-1',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    mapSize: 'small',
    turnSeconds: 45,
    suddenDeathRound: 8,
    suddenDeathOneHp: false,
    crateIntervalTurns: 2,
    fogOfWar: true,
    fogVisionRadius: 34,
    teams: [
      {
        name: 'Red',
        color: '#e63946',
        isCpu: false,
        cpuDifficulty: 'normal',
        nations: ['poland'],
      },
      {
        name: 'Blue',
        color: '#3a86ff',
        isCpu: true,
        cpuDifficulty: 'normal',
        nations: ['uk'],
      },
    ],
  };
}

describe('Protocol constants & helpers', () => {
  it('exports exact protocol constants', () => {
    expect(MAX_WS_PAYLOAD_BYTES).toBe(2_621_440);
    expect(ROOM_CODE_ALPHABET).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
    expect(ROOM_CODE_LENGTH).toBe(6);
    expect(MAX_PLAYER_NAME_LEN).toBe(20);
    expect(MAX_TEAM_NAME_LEN).toBe(20);
    expect(ROOM_CODE_ALPHABET).not.toMatch(/[0O1I]/);
  });

  it('sanitizes display names with trimming, maxLen, control-char removal, and fallback', () => {
    expect(sanitizeDisplayName('  Alice  ', 'Player')).toBe('Alice');
    expect(sanitizeDisplayName('   ', 'Player')).toBe('Player');
    expect(sanitizeDisplayName(12345, 'Player')).toBe('Player');
    expect(sanitizeDisplayName('A'.repeat(30), 'Player')).toHaveLength(MAX_PLAYER_NAME_LEN);
    expect(sanitizeDisplayName('CustomName', 'Team', 6)).toBe('Custom');
    expect(sanitizeDisplayName('Bo\x00\nb\x7f', 'Player')).toBe('Bob');
  });

  it('validates 6-char room codes against alphabet', () => {
    expect(isValidRoomCode('AB23CD')).toBe(true);
    expect(isValidRoomCode('ZZZZ99')).toBe(true);
    expect(isValidRoomCode('ab23cd')).toBe(false);
    expect(isValidRoomCode('AB01OI')).toBe(false);
    expect(isValidRoomCode('AB02CD')).toBe(false);
    expect(isValidRoomCode('ABOCD2')).toBe(false);
    expect(isValidRoomCode('AB12CD')).toBe(false);
    expect(isValidRoomCode('ABI2CD')).toBe(false);
    expect(isValidRoomCode('ABC23')).toBe(false);
    expect(isValidRoomCode('ABC2345')).toBe(false);
    expect(isValidRoomCode(null)).toBe(false);
  });
});

describe('parseClientMessage — strafe input flag', () => {
  it('passes strafe through, defaults it to false, and rejects non-boolean values', () => {
    const input = (extra: Record<string, unknown>) =>
      parseClientMessage(
        JSON.stringify({
          type: 'input',
          seq: 1,
          moveX: 1,
          moveZ: 0,
          jumpPressed: false,
          jumpHeld: false,
          firePressed: false,
          fireHeld: false,
          aimMode: 'delta',
          aimYaw: 0,
          aimPitch: 0,
          ...extra,
        }),
      );
    const on = input({ strafe: true });
    expect(on.ok && on.msg.type === 'input' && on.msg.strafe).toBe(true);
    const off = input({});
    expect(off.ok && off.msg.type === 'input' && off.msg.strafe).toBe(false);
    expect(input({ strafe: 'yes' }).ok).toBe(false);
  });
});

describe('parseClientMessage — ball names', () => {
  const roster = (ballNames: unknown) =>
    parseClientMessage(JSON.stringify({ type: 'update_team_roster', ballNames }));
  it('are cleaned and capped on the wire', () => {
    const ok = roster(['  a\u0001 ']);
    expect(ok.ok && ok.msg).toMatchObject({ ballNames: ['a'] });
    expect(roster(Array(9).fill('x')).ok).toBe(false);
  });
});

describe('parseClientMessage — Wave 3 actions', () => {
  it('accepts detach_parachute and well-formed place_bridge, rejects bad bridge shapes', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'action', kind: 'detach_parachute' })).ok).toBe(
      true,
    );
    const bridge = (shape: unknown) =>
      parseClientMessage(
        JSON.stringify({
          type: 'action',
          kind: 'place_bridge',
          hitPoint: { x: 40, y: 17, z: 40 },
          yaw: 0.5,
          shape,
        }),
      );
    expect(bridge('ramp').ok).toBe(true);
    expect(bridge('tower').ok).toBe(false);
    expect(bridge(undefined).ok).toBe(false);
  });
});

describe('parseClientMessage — valid messages', () => {
  it('parses all lobby messages', () => {
    const createRes = parseClientMessage(
      JSON.stringify({ type: 'create_room', playerName: '  Commander  ' }),
    );
    expect(createRes).toEqual({
      ok: true,
      msg: { type: 'create_room', playerName: 'Commander' },
    });

    const joinRes = parseClientMessage(
      JSON.stringify({
        type: 'join_room',
        roomCode: '  ab23cd ',
        playerName: 'Guest',
        reconnectToken: 'tok-123',
      }),
    );
    expect(joinRes).toEqual({
      ok: true,
      msg: {
        type: 'join_room',
        roomCode: 'AB23CD',
        playerName: 'Guest',
        reconnectToken: 'tok-123',
      },
    });

    expect(parseClientMessage(JSON.stringify({ type: 'leave_room' }))).toEqual({
      ok: true,
      msg: { type: 'leave_room' },
    });

    const cfgRes = parseClientMessage(
      JSON.stringify({
        type: 'update_room_config',
        preset: 'fjord_strait',
        biome: 'volcanic',
        mapSize: 'medium',
        seed: 'new-seed',
        turnSeconds: 60,
        suddenDeathRound: 10,
        suddenDeathOneHp: true,
        crateIntervalTurns: 3,
        fogOfWar: false,
        fogVisionRadius: 48,
        teamSlots: [
          { kind: 'human' },
          { kind: 'cpu', cpuDifficulty: 'hard' },
          { kind: 'cpu', cpuDifficulty: 'easy' },
        ],
      }),
    );
    expect(cfgRes.ok).toBe(true);

    expect(parseClientMessage(JSON.stringify({ type: 'set_custom_map', mapJson: null }))).toEqual({
      ok: true,
      msg: { type: 'set_custom_map', mapJson: null },
    });
    expect(
      parseClientMessage(JSON.stringify({ type: 'set_custom_map', mapJson: '{"version":1}' })),
    ).toEqual({
      ok: true,
      msg: { type: 'set_custom_map', mapJson: '{"version":1}' },
    });

    expect(parseClientMessage(JSON.stringify({ type: 'select_team', teamIndex: 2 }))).toEqual({
      ok: true,
      msg: { type: 'select_team', teamIndex: 2 },
    });

    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'update_team_roster',
          name: '  Poland Stronk  ',
          nations: ['poland', 'ukraine', 'usa'],
        }),
      ),
    ).toEqual({
      ok: true,
      msg: {
        type: 'update_team_roster',
        name: 'Poland Stronk',
        nations: ['poland', 'ukraine', 'usa'],
      },
    });

    expect(parseClientMessage(JSON.stringify({ type: 'set_ready', ready: true }))).toEqual({
      ok: true,
      msg: { type: 'set_ready', ready: true },
    });

    expect(parseClientMessage(JSON.stringify({ type: 'kick_player', playerId: 'p2' }))).toEqual({
      ok: true,
      msg: { type: 'kick_player', playerId: 'p2' },
    });

    expect(parseClientMessage(JSON.stringify({ type: 'start_match' }))).toEqual({
      ok: true,
      msg: { type: 'start_match' },
    });

    expect(parseClientMessage(JSON.stringify({ type: 'rematch' }))).toEqual({
      ok: true,
      msg: { type: 'rematch' },
    });

    expect(parseClientMessage(JSON.stringify({ type: 'ping', clientTime: 12345.5 }))).toEqual({
      ok: true,
      msg: { type: 'ping', clientTime: 12345.5 },
    });
  });

  it('parses input and clamps moveX/moveZ to [-1, 1]', () => {
    const res = parseClientMessage(
      JSON.stringify({
        type: 'input',
        seq: 7,
        moveX: 2.5,
        moveZ: -4.2,
        jumpPressed: true,
        jumpHeld: true,
        firePressed: false,
        fireHeld: true,
        aimMode: 'absolute',
        aimYaw: 1.25,
        aimPitch: 0.35,
      }),
    );
    expect(res).toEqual({
      ok: true,
      msg: {
        type: 'input',
        seq: 7,
        moveX: 1,
        moveZ: -1,
        jumpPressed: true,
        jumpHeld: true,
        firePressed: false,
        fireHeld: true,
        aimMode: 'absolute',
        aimYaw: 1.25,
        aimPitch: 0.35,
        strafe: false,
        reel: 0,
        backflipPressed: false,
        longJumpPressed: false,
      },
    });
  });

  it('parses all 11 action kinds', () => {
    const actions: ClientActionPayload[] = [
      { kind: 'select_weapon', weaponId: 'holy_grenade' },
      { kind: 'cycle_weapon', delta: -1 },
      { kind: 'cycle_weapon', delta: 1 },
      { kind: 'cycle_unit' },
      { kind: 'cycle_fuse' },
      { kind: 'skip_turn' },
      { kind: 'cancel_charge' },
      { kind: 'set_homing_target', target: { x: 10, y: 20, z: 30 } },
      { kind: 'clear_homing_target' },
      { kind: 'detach_jetpack' },
      { kind: 'detach_pogo' },
      {
        kind: 'execute_teleport',
        hitPoint: { x: 50, y: 16, z: 50 },
        hitNormal: { x: 0, y: 1, z: 0 },
      },
      { kind: 'fire_airstrike', target: { x: 64, y: 20, z: 64 }, sweepYaw: 0.5 },
      { kind: 'fire_napalm_strike', target: { x: 64, y: 20, z: 64 }, sweepYaw: -1.1 },
    ];

    for (const action of actions) {
      const res = parseClientMessage(JSON.stringify({ type: 'action', ...action }));
      expect(res).toEqual({
        ok: true,
        msg: { type: 'action', ...action },
      });
    }
  });
});

describe('parseClientMessage — rejections', () => {
  it('rejects oversized payloads BEFORE JSON.parse', () => {
    const oversizedInvalidJson = '{not-json' + 'x'.repeat(MAX_WS_PAYLOAD_BYTES);
    const res = parseClientMessage(oversizedInvalidJson);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.toLowerCase()).toContain('size');
    }
  });

  it('rejects malformed JSON, non-objects, and unknown message types', () => {
    expect(parseClientMessage('{bad json').ok).toBe(false);
    expect(parseClientMessage('[]').ok).toBe(false);
    expect(parseClientMessage('"hello"').ok).toBe(false);
    expect(parseClientMessage('null').ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ type: 'nuke_server' })).ok).toBe(false);
  });

  it('rejects invalid room codes including 0/O/1/I and wrong lengths', () => {
    for (const badCode of ['AB01CD', 'ABOCDE', 'AB1CDE', 'ABICDE', 'ABC', 'ABCDEFG', '']) {
      const res = parseClientMessage(
        JSON.stringify({ type: 'join_room', roomCode: badCode, playerName: 'Guest' }),
      );
      expect(res.ok).toBe(false);
    }
  });

  it('rejects unknown weapon IDs and invalid cycle_weapon deltas', () => {
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'action', kind: 'select_weapon', weaponId: 'laser_cannon' }),
      ).ok,
    ).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ type: 'action', kind: 'cycle_weapon', delta: 0 })).ok,
    ).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ type: 'action', kind: 'cycle_weapon', delta: 2 })).ok,
    ).toBe(false);
  });

  it('rejects invalid nation IDs and out-of-bounds nation counts', () => {
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'update_team_roster', nations: ['atlantis'] }),
      ).ok,
    ).toBe(false);
    expect(parseClientMessage(JSON.stringify({ type: 'update_team_roster', nations: ['south_korea', 'australia'] })).ok).toBe(true);
    expect(
      parseClientMessage(JSON.stringify({ type: 'update_team_roster', nations: [] })).ok,
    ).toBe(false);
    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'update_team_roster',
          nations: Array(9).fill('poland'),
        }),
      ).ok,
    ).toBe(false);
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'update_team_roster', nations: Array(8).fill('poland') }),
      ).ok,
    ).toBe(true);
  });

  it('update_team_roster takes known skins only', () => {
    const roster = (ballSkins: unknown) => parseClientMessage(JSON.stringify({ type: 'update_team_roster', ballSkins }));
    const ok = roster(['tiger', 'classic', 'camo']);
    expect(ok.ok && ok.msg).toMatchObject({ ballSkins: ['tiger', 'classic', 'camo'] });
    expect(roster(['plaid']).ok).toBe(false);
    expect(roster('camo').ok).toBe(false);
    expect(roster(Array(9).fill('camo')).ok).toBe(false);
  });

  it('update_team_roster cleans and limits ball names', () => {
    const res = parseClientMessage(
      JSON.stringify({
        type: 'update_team_roster',
        ballNames: ['Bo\u0007lek', 'x'.repeat(30), ''],
      }),
    );
    expect(res).toEqual({
      ok: true,
      msg: { type: 'update_team_roster', ballNames: ['Bolek', 'x'.repeat(14), ''] },
    });
    const bad = (ballNames: unknown) =>
      parseClientMessage(JSON.stringify({ type: 'update_team_roster', ballNames })).ok;
    expect(bad(['ok', 5])).toBe(false);
    expect(bad(Array(9).fill('a'))).toBe(false);
    expect(bad('Bolek')).toBe(false);
  });

  it('update_team_roster checks grave style and sounds against their lists', () => {
    const ok = (f: object) =>
      parseClientMessage(JSON.stringify({ type: 'update_team_roster', ...f })).ok;
    expect(ok({ graveStyle: 'obelisk' })).toBe(true);
    expect(ok({ graveStyle: 'lava' })).toBe(false);
    expect(ok({ victorySound: 'airhorn' })).toBe(true);
    expect(ok({ victorySound: 'trombone' })).toBe(false);
    expect(ok({ loserSound: 'raspberry' })).toBe(true);
    expect(ok({ loserSound: 'fanfare' })).toBe(false);
  });

  it('room_state without media is accepted as empty; bad media ids are dropped', () => {
    const A = `${'a'.repeat(64)}.png`;
    const parse = (media: unknown) => {
      const payload = makeRoomStatePayload();
      const slot = payload.teamSlots[0] as unknown as Record<string, unknown>;
      if (media === undefined) delete slot.media;
      else slot.media = media;
      return parseServerMessage(JSON.stringify({ type: 'room_state', ...payload }));
    };
    const none = parse(undefined);
    expect(none.ok).toBe(true);
    if (none.ok && none.msg.type === 'room_state') expect(none.msg.teamSlots[0].media).toEqual({});
    const dirty = parse({ flag: A, grave: 'nope', victory: 5 });
    if (dirty.ok && dirty.msg.type === 'room_state') expect(dirty.msg.teamSlots[0].media).toEqual({ flag: A });
    else throw new Error('rejected');
  });

  it('validates the identity fields of room_state slots and match_init teams', () => {
    const payload = makeRoomStatePayload();
    payload.teamSlots[0].graveStyle = 'lava' as never;
    expect(parseServerMessage(JSON.stringify({ type: 'room_state', ...payload })).ok).toBe(false);

    const initWith = (team: object) => {
      const config = makeMatchConfig();
      config.teams[0] = { ...config.teams[0], ...team };
      return parseServerMessage(
        JSON.stringify({
          type: 'match_init',
          snapshotTick: 0,
          localTeamIndex: 0,
          config,
          terrain: { kind: 'procedural', seed: 's', preset: 'shattered_archipelago', biome: 'temperate', mapSize: 'small', waterLevel: 6 },
          snapshot: makeSnapshot(),
          fogRle: null,
        }),
      ).ok;
    };
    expect(initWith({})).toBe(true);
    expect(initWith({ ballNames: ['Bolek'], graveStyle: 'flag', victorySound: 'cheer', loserSound: 'boo' })).toBe(true);
    expect(initWith({ ballNames: 5 })).toBe(false);
    expect(initWith({ ballSkins: ['camo'] })).toBe(true);
    expect(initWith({ ballSkins: ['plaid'] })).toBe(false);
    expect(initWith({ graveStyle: 'lava' })).toBe(false);
  });

  it('parseClientMessage accepts load_library_team with a library id only', () => {
    const p = (teamId: string) => parseClientMessage(JSON.stringify({ type: 'load_library_team', teamId })).ok;
    expect(p('team_1')).toBe(true);
    expect(p('../x')).toBe(false);
    expect(p('')).toBe(false);
  });

  it('custom nations in client and server messages', () => {
    const roster = (nations: string[]) => parseClientMessage(JSON.stringify({ type: 'update_team_roster', nations })).ok;
    expect(roster(['c_abc', 'poland'])).toBe(true);
    expect(roster(['atlantis'])).toBe(false);
    expect(roster(['c_'])).toBe(false);
    const add = (countryId: string) => parseClientMessage(JSON.stringify({ type: 'add_library_country', countryId })).ok;
    expect(add('country_1')).toBe(true);
    expect(add('../x')).toBe(false);

    const payload = makeRoomStatePayload();
    delete (payload.teamSlots[0] as unknown as Record<string, unknown>).customNations;
    const rs = parseServerMessage(JSON.stringify({ type: 'room_state', ...payload }));
    expect(rs.ok && rs.msg.type === 'room_state' && rs.msg.teamSlots[0].customNations).toEqual({});

    const def = { name: 'Free', accessory: 'fez', quips: {} };
    const config = makeMatchConfig();
    config.teams[0] = { ...config.teams[0], nations: ['c_ok'] };
    (config as unknown as Record<string, unknown>).customNations = { c_ok: def, c_gone: def, bad: def, c_x: 5 };
    const init = (cfg: object) =>
      parseServerMessage(
        JSON.stringify({
          type: 'match_init',
          snapshotTick: 0,
          localTeamIndex: 0,
          config: cfg,
          terrain: { kind: 'procedural', seed: 's', preset: 'shattered_archipelago', biome: 'temperate', mapSize: 'small', waterLevel: 6 },
          snapshot: makeSnapshot(),
          fogRle: null,
        }),
      );
    const res = init(config);
    expect(res.ok && res.msg.type === 'match_init' && res.msg.config.customNations).toEqual({ c_ok: def });
    const none = init(makeMatchConfig());
    expect(none.ok && none.msg.type === 'match_init' && none.msg.config.customNations).toEqual({});
  });

  it('update_team_roster parses removeMedia', () => {
    const parse = (extra: object) => parseClientMessage(JSON.stringify({ type: 'update_team_roster', ...extra }));
    expect(parse({ removeMedia: ['grave', 'grave', 'victory'] })).toEqual({
      ok: true,
      msg: { type: 'update_team_roster', removeMedia: ['grave', 'victory'] },
    });
    expect(parse({ removeMedia: ['nope'] }).ok).toBe(false);
    expect(parse({ removeMedia: 'grave' }).ok).toBe(false);
    expect(parse({ media: { flag: `${'b'.repeat(64)}.png` } })).toEqual({ ok: true, msg: { type: 'update_team_roster' } });
  });

  it('update_team_roster takes a whole non-negative seq; a room_state slot without rosterSeq gets 0', () => {
    const parse = (seq: unknown) => parseClientMessage(JSON.stringify({ type: 'update_team_roster', seq }));
    expect(parse(3)).toEqual({ ok: true, msg: { type: 'update_team_roster', seq: 3 } });
    for (const bad of [-1, 1.5, '2']) expect(parse(bad).ok).toBe(false);
    const rosterSeq = (payload: object) => {
      const rs = parseServerMessage(JSON.stringify({ type: 'room_state', ...payload }));
      return rs.ok && rs.msg.type === 'room_state' ? rs.msg.teamSlots[0].rosterSeq : 'rejected';
    };
    expect(rosterSeq(makeRoomStatePayload())).toBe(0);
    const withSeq = makeRoomStatePayload();
    withSeq.teamSlots[0].rosterSeq = 4;
    expect(rosterSeq(withSeq)).toBe(4);
  });

  it('validateMatchConfig keeps valid media and drops bad ids', () => {
    const H = 'c'.repeat(64);
    const config = makeMatchConfig();
    config.teams[0] = { ...config.teams[0], media: { flag: `${H}.png`, grave: 'nope', victory: `${H}.png` } };
    const res = parseServerMessage(
      JSON.stringify({
        type: 'match_init',
        snapshotTick: 0,
        localTeamIndex: 0,
        config,
        terrain: { kind: 'procedural', seed: 's', preset: 'shattered_archipelago', biome: 'temperate', mapSize: 'small', waterLevel: 6 },
        snapshot: makeSnapshot(),
        fogRle: null,
      }),
    );
    expect(res.ok && res.msg.type === 'match_init' && res.msg.config.teams[0].media).toEqual({ flag: `${H}.png` });
  });

  it('rejects non-finite numbers (NaN/Infinity serialized as null or strings) in inputs and Vec3s', () => {
    // JSON.stringify turns NaN and Infinity into null
    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'input',
          seq: 1,
          moveX: NaN,
          moveZ: 0,
          jumpPressed: false,
          jumpHeld: false,
          firePressed: false,
          fireHeld: false,
          aimMode: 'absolute',
          aimYaw: 0,
          aimPitch: 0,
        }),
      ).ok,
    ).toBe(false);

    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'input',
          seq: 1,
          moveX: 0,
          moveZ: 0,
          jumpPressed: false,
          jumpHeld: false,
          firePressed: false,
          fireHeld: false,
          aimMode: 'delta',
          aimYaw: Infinity,
          aimPitch: 0,
        }),
      ).ok,
    ).toBe(false);

    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'action',
          kind: 'set_homing_target',
          target: { x: 10, y: NaN, z: 20 },
        }),
      ).ok,
    ).toBe(false);

    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'action',
          kind: 'fire_airstrike',
          target: { x: 10, y: 20, z: 30 },
          sweepYaw: 'NaN',
        }),
      ).ok,
    ).toBe(false);
  });

  it('rejects absurd angle magnitudes (> 100 rad) in input and airstrike/napalm actions', () => {
    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'input',
          seq: 1,
          moveX: 0,
          moveZ: 0,
          jumpPressed: false,
          jumpHeld: false,
          firePressed: false,
          fireHeld: false,
          aimMode: 'absolute',
          aimYaw: 1e20,
          aimPitch: 0,
        }),
      ).ok,
    ).toBe(false);

    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'input',
          seq: 2,
          moveX: 0,
          moveZ: 0,
          jumpPressed: false,
          jumpHeld: false,
          firePressed: false,
          fireHeld: false,
          aimMode: 'absolute',
          aimYaw: 0,
          aimPitch: -101,
        }),
      ).ok,
    ).toBe(false);

    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'action',
          kind: 'fire_airstrike',
          target: { x: 20, y: 15, z: 20 },
          sweepYaw: 1e20,
        }),
      ).ok,
    ).toBe(false);

    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'action',
          kind: 'fire_napalm_strike',
          target: { x: 20, y: 15, z: 20 },
          sweepYaw: -150,
        }),
      ).ok,
    ).toBe(false);
  });

  it('rejects out-of-range teamIndex, teamSlots, and config numeric bounds', () => {
    expect(
      parseClientMessage(JSON.stringify({ type: 'select_team', teamIndex: -1 })).ok,
    ).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ type: 'select_team', teamIndex: 4 })).ok,
    ).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ type: 'select_team', teamIndex: 1.5 })).ok,
    ).toBe(false);

    expect(
      parseClientMessage(
        JSON.stringify({ type: 'update_room_config', teamSlots: [{ kind: 'human' }] }),
      ).ok,
    ).toBe(false);
    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'update_room_config',
          teamSlots: [
            { kind: 'human' },
            { kind: 'cpu' },
            { kind: 'cpu' },
            { kind: 'cpu' },
            { kind: 'cpu' },
          ],
        }),
      ).ok,
    ).toBe(false);

    for (const bad of [-1, 11]) {
      expect(
        parseClientMessage(JSON.stringify({ type: 'update_room_config', retreatSeconds: bad })).ok,
      ).toBe(false);
    }
    expect(parseClientMessage(JSON.stringify({ type: 'update_room_config', retreatSeconds: 0 }))).toMatchObject({
      ok: true,
      msg: { retreatSeconds: 0 },
    });
    expect(
      parseClientMessage(JSON.stringify({ type: 'update_room_config', turnSeconds: 9 })).ok,
    ).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ type: 'update_room_config', turnSeconds: 121 })).ok,
    ).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ type: 'update_room_config', suddenDeathRound: 51 })).ok,
    ).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ type: 'update_room_config', crateIntervalTurns: 21 })).ok,
    ).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ type: 'update_room_config', fogVisionRadius: 9 })).ok,
    ).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ type: 'update_room_config', fogVisionRadius: 97 })).ok,
    ).toBe(false);
  });
});

describe('pending damage in snapshots', () => {
  const tick = (pendingDamage: number) =>
    parseServerMessage(
      JSON.stringify({
        type: 'match_tick',
        tick: 1,
        snapshot: makeSnapshot({ units: [makeUnit({ pendingDamage })] }),
        events: [],
        voxelDeltas: [],
        fogRle: 'CCCC',
      }),
    );

  it('keeps it, and rejects a negative amount', () => {
    const ok = tick(35);
    expect(ok).toMatchObject({ ok: true });
    expect(ok.ok && ok.msg.type === 'match_tick' && ok.msg.snapshot.units[0].pendingDamage).toBe(35);
    expect(tick(-1).ok).toBe(false);
  });
});

describe('shoes in snapshots', () => {
  const tick = (shoes: unknown) =>
    parseServerMessage(
      JSON.stringify({
        type: 'match_tick',
        tick: 1,
        snapshot: makeSnapshot({ units: [{ ...makeUnit({}), shoes } as ReturnType<typeof makeUnit>] }),
        events: [],
        voxelDeltas: [],
        fogRle: 'CCCC',
      }),
    );

  it('come through, and bad ones are refused', () => {
    const ok = tick({ kind: 'ice_shoes', turns: 2 });
    expect(ok.ok && ok.msg.type === 'match_tick' && ok.msg.snapshot.units[0].shoes).toEqual({ kind: 'ice_shoes', turns: 2 });
    expect(tick(undefined).ok).toBe(true);
    for (const bad of [null, 'ice_shoes', { kind: 'bazooka', turns: 1 }, { kind: 'ice_shoes' }, { kind: 'ice_shoes', turns: -1 }, { kind: 'ice_shoes', turns: 1.5 }]) {
      expect(tick(bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('parseServerMessage', () => {
  it('parses all valid ServerMessage variants and restores Infinity ammo from JSON null', () => {
    const messages: ServerMessage[] = [
      {
        type: 'session_assigned',
        roomCode: 'AB23CD',
        playerId: 'p1',
        reconnectToken: 'secret-token',
        localTeamIndex: 0,
      },
      {
        type: 'room_state',
        ...makeRoomStatePayload(),
      },
      {
        type: 'match_init',
        snapshotTick: 0,
        localTeamIndex: 0,
        config: makeMatchConfig(),
        terrain: {
          kind: 'procedural',
          seed: 'seed-1',
          preset: 'shattered_archipelago',
          biome: 'temperate',
          mapSize: 'small',
          waterLevel: 6,
        },
        snapshot: makeSnapshot(),
        fogRle: null,
      },
      {
        type: 'match_init',
        snapshotTick: 120,
        localTeamIndex: 1,
        config: makeMatchConfig(),
        terrain: {
          kind: 'rle',
          sizeX: 128,
          sizeY: 64,
          sizeZ: 128,
          voxelsRle: 'AAAA',
        },
        snapshot: makeSnapshot(),
        fogRle: 'BBBB',
      },
      {
        type: 'match_tick',
        tick: 123,
        snapshot: makeSnapshot(),
        events: [
          { type: 'TURN_STARTED', teamIndex: 0, unitId: 'u1', roundNumber: 1 },
          {
            type: 'EXPLOSION',
            pos: { x: 40, y: 18, z: 40 },
            radius: 4.5,
            maxDamage: 45,
            rubble: [{ x: 41, y: 19, z: 40 }],
          },
        ] satisfies SimEvent[],
        voxelDeltas: [100, 0, 101, 6],
        fogRle: 'CCCC',
      },
      { type: 'notice', text: 'Player 2 disconnected', level: 'warn' },
      { type: 'error', code: 'ROOM_NOT_FOUND', message: 'Room not found' },
      { type: 'pong', clientTime: 98765 },
    ];

    for (const msg of messages) {
      const res = parseServerMessage(JSON.stringify(msg));
      expect(res.ok).toBe(true);
      if (res.ok && res.msg.type === 'match_init') {
        expect(res.msg.snapshot.teams[0].ammo.bazooka).toBe(Infinity);
        expect(res.msg.snapshot.teams[0].ammo.mortar).toBe(3);
      }
    }
  });

  it('rejects invalid or corrupted ServerMessages', () => {
    expect(parseServerMessage('{bad').ok).toBe(false);
    expect(parseServerMessage('x'.repeat(MAX_WS_PAYLOAD_BYTES + 1)).ok).toBe(false);
    expect(parseServerMessage(JSON.stringify({ type: 'unknown_server_msg' })).ok).toBe(false);
    expect(parseServerMessage(JSON.stringify({ type: 'pong', clientTime: null })).ok).toBe(false);
    expect(
      parseServerMessage(JSON.stringify({ type: 'notice', text: 'hi', level: 'fatal' })).ok,
    ).toBe(false);
    expect(
      parseServerMessage(JSON.stringify({ type: 'error', code: '', message: 'bad' })).ok,
    ).toBe(false);
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'session_assigned',
          roomCode: 'BAD01O',
          playerId: 'p1',
          reconnectToken: 'tok',
          localTeamIndex: 0,
        }),
      ).ok,
    ).toBe(false);
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'room_state',
          ...makeRoomStatePayload({ roomCode: 'BAD' }),
        }),
      ).ok,
    ).toBe(false);
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 10,
          snapshot: makeSnapshot({ selectedWeapon: 'invalid_weapon' as never }),
          events: [],
        }),
      ).ok,
    ).toBe(false);
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 10,
          snapshot: makeSnapshot(),
          events: [],
          voxelDeltas: [100],
        }),
      ).ok,
    ).toBe(false);
  });

  it('accepts a gas cloud with turnEndsLeft and rejects one without', () => {
    const cloud = {
      id: 'g1',
      ownerTeamIndex: 0,
      pos: { x: 25, y: 14, z: 25 },
      radius: 5.5,
      life: 3,
      maxLife: 3.2,
      affectedUnitIds: [] as string[],
      turnEndsLeft: 3,
    };
    const parse = (c: object) =>
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 1,
          snapshot: makeSnapshot({ gasClouds: [c as never] }),
          events: [],
        }),
      ).ok;
    expect(parse(cloud)).toBe(true);
    const { turnEndsLeft: _omit, ...missing } = cloud;
    expect(parse(missing)).toBe(false);
    expect(parse({ ...cloud, turnEndsLeft: 9 })).toBe(false);
  });

});

describe('snapshot radarScan validation', () => {
  const ok = (radarScan: unknown) =>
    parseServerMessage(
      JSON.stringify({
        type: 'match_tick',
        tick: 10,
        snapshot: makeSnapshot({ radarScan: radarScan as never }),
        events: [],
      }),
    ).ok;
  const origin = { x: 1, y: 2, z: 3 };
  it('accepts null and a valid scan', () => {
    expect(ok(null)).toBe(true);
    expect(ok({ origin, pings: [{ bearing: 0.1, distance: 30 }] })).toBe(true);
    expect(ok({ origin, pings: [] })).toBe(true);
  });
  it('rejects malformed scans', () => {
    expect(ok('x')).toBe(false);
    expect(ok({ origin, pings: 'x' })).toBe(false);
    expect(ok({ origin, pings: Array.from({ length: 65 }, () => ({ bearing: 0, distance: 10 })) })).toBe(false);
    expect(ok({ origin, pings: [{ bearing: null, distance: 10 }] })).toBe(false); // NaN serializes as null
    expect(ok({ origin, pings: [{ bearing: 0, distance: -1 }] })).toBe(false);
    expect(ok({ origin: { x: 1 }, pings: [] })).toBe(false);
  });
  it('rejects a missing radarScan', () => {
    const snap = makeSnapshot() as unknown as Record<string, unknown>;
    delete snap.radarScan;
    expect(parseServerMessage(JSON.stringify({ type: 'match_tick', tick: 10, snapshot: snap, events: [] })).ok).toBe(false);
  });
});

describe('Wave 4 disaster & event protocol validation', () => {
  const validDisaster: DisasterState = {
    id: 'disaster_1',
    kind: 'bomb_500kg',
    ownerId: 'u1',
    ownerTeamIndex: 0,
    phase: 'embedded',
    timer: 0.75,
    age: 1.5,
    target: { x: 40, y: 16, z: 40 },
    pos: { x: 40, y: 16.5, z: 40 },
    vel: { x: 0, y: 0, z: 0 },
    slamsLeft: 0,
    tickTimer: 0,
    meteorsLeft: 0,
    meteorTargets: [],
    remainingCap: {},
    burnCooldowns: {},
    carveFloorY: 0,
  };

  it('validates snapshot disasters array and rejects malformed disaster entries', () => {
    const okTick = parseServerMessage(
      JSON.stringify({
        type: 'match_tick',
        tick: 12,
        snapshot: makeSnapshot({ disasters: [validDisaster] }),
        events: [],
      }),
    );
    expect(okTick.ok).toBe(true);

    const badKind = parseServerMessage(
      JSON.stringify({
        type: 'match_tick',
        tick: 12,
        snapshot: makeSnapshot({ disasters: [{ ...validDisaster, kind: 'tsunami' } as never] }),
        events: [],
      }),
    );
    expect(badKind.ok).toBe(false);

    const badPhase = parseServerMessage(
      JSON.stringify({
        type: 'match_tick',
        tick: 12,
        snapshot: makeSnapshot({ disasters: [{ ...validDisaster, phase: 'orbiting' } as never] }),
        events: [],
      }),
    );
    expect(badPhase.ok).toBe(false);
  });

  it('validates all 6 Wave 4 SimEvents and rejects malformed payloads', () => {
    const validEvents: SimEvent[] = [
      { type: 'DISASTER_WARNING', kind: 'orbital_laser', pos: { x: 20, y: 16, z: 20 }, ownerTeamIndex: 0 },
      { type: 'OBELISK_SLAM', pos: { x: 22, y: 16, z: 22 } },
      { type: 'EARTHQUAKE_TICK', intensity: 1 },
      { type: 'NUKE_DETONATED', waterLevel: 9.5, teamIndex: 1 },
      { type: 'LASER_TICK', pos: { x: 24, y: 14, z: 24 }, topY: 16 },
      { type: 'BOMB_EMBEDDED', pos: { x: 26, y: 16, z: 26 } },
    ];
    const okRes = parseServerMessage(
      JSON.stringify({
        type: 'match_tick',
        tick: 13,
        snapshot: makeSnapshot(),
        events: validEvents,
      }),
    );
    expect(okRes.ok).toBe(true);

    // Malformed DISASTER_WARNING (bad kind)
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 14,
          snapshot: makeSnapshot(),
          events: [{ type: 'DISASTER_WARNING', kind: 'invalid', pos: { x: 1, y: 2, z: 3 }, ownerTeamIndex: 0 }],
        }),
      ).ok,
    ).toBe(false);

    // Malformed NUKE_DETONATED (missing waterLevel)
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 15,
          snapshot: makeSnapshot(),
          events: [{ type: 'NUKE_DETONATED', teamIndex: 0 }],
        }),
      ).ok,
    ).toBe(false);

    // Malformed EARTHQUAKE_TICK (missing intensity)
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 16,
          snapshot: makeSnapshot(),
          events: [{ type: 'EARTHQUAKE_TICK' }],
        }),
      ).ok,
    ).toBe(false);
  });

  it('parses fire_super_strike action and validates superWeapons in room config & room_state', () => {
    const okAction = parseClientMessage(
      JSON.stringify({
        type: 'action',
        kind: 'fire_super_strike',
        target: { x: 40, y: 16, z: 42 },
      }),
    );
    expect(okAction).toEqual({
      ok: true,
      msg: { type: 'action', kind: 'fire_super_strike', target: { x: 40, y: 16, z: 42 } },
    });

    const badAction = parseClientMessage(
      JSON.stringify({
        type: 'action',
        kind: 'fire_super_strike',
        target: { x: 40, y: 'bad', z: 42 },
      }),
    );
    expect(badAction.ok).toBe(false);

    const okPatch = parseClientMessage(
      JSON.stringify({ type: 'update_room_config', superWeapons: 'sandbox' }),
    );
    expect(okPatch).toEqual({
      ok: true,
      msg: { type: 'update_room_config', superWeapons: 'sandbox' },
    });

    const badPatch = parseClientMessage(
      JSON.stringify({ type: 'update_room_config', superWeapons: 'chaos' }),
    );
    expect(badPatch.ok).toBe(false);

    const validRoom = makeRoomStatePayload();
    const okRoomState = parseServerMessage(
      JSON.stringify({ type: 'room_state', ...validRoom }),
    );
    expect(okRoomState.ok).toBe(true);

    const badRoomState = parseServerMessage(
      JSON.stringify({
        type: 'room_state',
        ...validRoom,
        configSummary: { ...validRoom.configSummary, superWeapons: 'invalid' },
      }),
    );
    expect(badRoomState.ok).toBe(false);
  });
});

describe('Forts Mode protocol validation', () => {
  const validFortState = {
    slots: [
      {
        id: 't0_keep',
        x: 30,
        y: 16,
        z: 64,
        ownerTeamIndex: 0,
        isKeep: true,
        neighbors: ['t0_s1'],
        ruinCooldown: 0,
        destroyed: false,
        buildingId: 'b_keep_0',
        connectedTeams: [0],
      },
      {
        id: 't0_s1',
        x: 42,
        y: 16,
        z: 64,
        ownerTeamIndex: 0,
        isKeep: false,
        neighbors: ['t0_keep'],
        bridgeTargetSlotId: 'mid_0',
        ruinCooldown: 0,
        destroyed: false,
        buildingId: null,
        connectedTeams: [0],
      },
    ],
    buildings: [
      {
        id: 'b_keep_0',
        slotId: 't0_keep',
        kind: 'keep' as const,
        teamIndex: 0,
        level: 1 as const,
        hp: 350,
        maxHp: 350,
        pos: { x: 30, y: 16, z: 64 },
        bounds: { minX: 24, minY: 16, minZ: 58, maxX: 36, maxY: 26, maxZ: 70 },
        foundationRatio: 1,
        structureRatio: 1,
        isolated: false,
        alive: true,
      },
    ],
    fortActionUsedThisTurn: false,
    repairCooldownByTeam: [0, -1],
    wonderTurnsLeftByTeam: [null, 2],
    unlockedTiersByTeam: [['watchtower:1'], []],
  };

  it('validates gameMode and fortTemplate in update_room_config, room_state, and match_init config', () => {
    const okPatch = parseClientMessage(
      JSON.stringify({
        type: 'update_room_config',
        gameMode: 'forts',
        fortTemplate: 'siege_causeway',
      }),
    );
    expect(okPatch).toEqual({
      ok: true,
      msg: { type: 'update_room_config', gameMode: 'forts', fortTemplate: 'siege_causeway' },
    });

    expect(
      parseClientMessage(JSON.stringify({ type: 'update_room_config', gameMode: 'deathmatch' })).ok,
    ).toBe(false);
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'update_room_config', fortTemplate: 'lava_castle' }),
      ).ok,
    ).toBe(false);

    const validRoom = makeRoomStatePayload();
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'room_state',
          ...validRoom,
          configSummary: {
            ...validRoom.configSummary,
            gameMode: 'forts',
            fortTemplate: 'highland_bastion',
          },
        }),
      ).ok,
    ).toBe(true);

    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'room_state',
          ...validRoom,
          configSummary: { ...validRoom.configSummary, gameMode: 'invalid' },
        }),
      ).ok,
    ).toBe(false);

    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'room_state',
          ...validRoom,
          configSummary: { ...validRoom.configSummary, fortTemplate: 'invalid' },
        }),
      ).ok,
    ).toBe(false);

    // MatchConfig validation in match_init
    const fortConfig = {
      ...makeMatchConfig(),
      gameMode: 'forts' as const,
      fortTemplate: 'twin_citadels' as const,
    };
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_init',
          snapshotTick: 0,
          localTeamIndex: 0,
          config: fortConfig,
          terrain: {
            kind: 'rle',
            sizeX: 128,
            sizeY: 64,
            sizeZ: 128,
            voxelsRle: 'AAAA',
          },
          snapshot: { ...makeSnapshot(), forts: validFortState },
          fogRle: null,
        }),
      ).ok,
    ).toBe(true);

    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_init',
          snapshotTick: 0,
          localTeamIndex: 0,
          config: { ...fortConfig, gameMode: 'bad_mode' },
          terrain: { kind: 'rle', sizeX: 128, sizeY: 64, sizeZ: 128, voxelsRle: 'AAAA' },
          snapshot: { ...makeSnapshot(), forts: null },
          fogRle: null,
        }),
      ).ok,
    ).toBe(false);
  });

  it('parses fort_build, fort_upgrade, and fort_repair actions and rejects invalid IDs or keep builds', () => {
    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'action',
          kind: 'fort_build',
          slotId: 't0_s1',
          building: 'watchtower',
        }),
      ),
    ).toEqual({
      ok: true,
      msg: { type: 'action', kind: 'fort_build', slotId: 't0_s1', building: 'watchtower' },
    });

    expect(
      parseClientMessage(
        JSON.stringify({ type: 'action', kind: 'fort_upgrade', buildingId: 'b_1' }),
      ),
    ).toEqual({
      ok: true,
      msg: { type: 'action', kind: 'fort_upgrade', buildingId: 'b_1' },
    });

    expect(
      parseClientMessage(
        JSON.stringify({ type: 'action', kind: 'fort_repair', buildingId: 'b_keep_0' }),
      ),
    ).toEqual({
      ok: true,
      msg: { type: 'action', kind: 'fort_repair', buildingId: 'b_keep_0' },
    });

    // Reject keep as constructible kind, empty/whitespace/oversized IDs, and unknown kinds
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'action', kind: 'fort_build', slotId: 't0_s1', building: 'keep' }),
      ).ok,
    ).toBe(false);
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'action', kind: 'fort_build', slotId: '   ', building: 'turret' }),
      ).ok,
    ).toBe(false);
    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'action',
          kind: 'fort_build',
          slotId: 'x'.repeat(65),
          building: 'turret',
        }),
      ).ok,
    ).toBe(false);
    expect(
      parseClientMessage(JSON.stringify({ type: 'action', kind: 'fort_upgrade', buildingId: '' }))
        .ok,
    ).toBe(false);
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'action', kind: 'fort_repair', buildingId: 'x'.repeat(65) }),
      ).ok,
    ).toBe(false);
  });

  it('takes a skipping shot and its splash, and refuses nonsense skip numbers', () => {
    const tick = (skips: unknown, skip: unknown) => parseServerMessage(JSON.stringify({
      type: 'match_tick', tick: 1,
      snapshot: {
        ...makeSnapshot(),
        projectiles: [{
          id: 'p1', weaponId: 'bazooka', ownerId: 'u1', pos: { x: 1, y: 2, z: 3 }, vel: { x: 1, y: 2, z: 3 }, fuse: 3, age: 1,
          bounces: false, windFactor: 1, blastRadius: 3, maxDamage: 40, skips,
        }],
      },
      events: [{ type: 'SPLASH', pos: { x: 1, y: 2, z: 3 }, skip }],
    })).ok;
    for (const n of [1, 2, 3, 4]) expect(tick(n, n), `skip ${n}`).toBe(true);
    expect(tick(0, undefined)).toBe(true);
    expect(tick(undefined, undefined)).toBe(true);
    for (const bad of [-1, 5, 1.5, '1', null]) {
      expect(tick(bad, 1), `skips ${bad}`).toBe(false);
      expect(tick(1, bad), `skip ${bad}`).toBe(false);
    }
    expect(tick(1, 0)).toBe(false);
  });

  it('validates FilteredMatchSnapshot.forts, turret shell projectile fields, and all 8 FORT_* SimEvents', () => {
    const fortEvents: SimEvent[] = [
      {
        type: 'FORT_BUILDING_BUILT',
        buildingId: 'b1',
        slotId: 't0_s1',
        kind: 'watchtower',
        teamIndex: 0,
        level: 1,
        pos: { x: 42, y: 16, z: 64 },
      },
      {
        type: 'FORT_BUILDING_REPAIRED',
        buildingId: 'b_keep_0',
        teamIndex: 0,
        hpRestored: 105,
        pos: { x: 30, y: 16, z: 64 },
      },
      {
        type: 'FORT_BUILDING_DAMAGED',
        buildingId: 'b1',
        teamIndex: 0,
        damage: 40,
        hp: 80,
        maxHp: 120,
        pos: { x: 42, y: 16, z: 64 },
      },
      {
        type: 'FORT_BUILDING_COLLAPSED',
        buildingId: 'b1',
        slotId: 't0_s1',
        kind: 'watchtower',
        teamIndex: 0,
        pos: { x: 42, y: 16, z: 64 },
      },
      {
        type: 'FORT_KEEP_DESTROYED',
        teamIndex: 1,
        pos: { x: 150, y: 16, z: 64 },
      },
      {
        type: 'FORT_TURRET_FIRE',
        buildingId: 'b_turret_1',
        teamIndex: 1,
        from: { x: 140, y: 22, z: 64 },
        targetPos: { x: 100, y: 18, z: 64 },
      },
      {
        type: 'FORT_DEPOT_RESUPPLY',
        teamIndex: 0,
        weaponIds: ['cluster', 'dynamite'],
        pos: { x: 38, y: 16, z: 58 },
      },
      {
        type: 'FORT_WONDER_TICK',
        teamIndex: 1,
        turnsLeft: 2,
        pos: { x: 146, y: 16, z: 70 },
      },
    ];

    const turretProjectile = {
      id: 'proj_turret_1',
      weaponId: 'bazooka' as const,
      ownerId: 'b_turret_1',
      ownerTeamIndex: 1,
      isTurretShell: true,
      pos: { x: 120, y: 24, z: 64 },
      vel: { x: -20, y: 2, z: 0 },
      fuse: 5,
      age: 0.2,
      bounces: false,
      windFactor: 0,
      blastRadius: 2.6,
      maxDamage: 20,
    };

    const okTick = parseServerMessage(
      JSON.stringify({
        type: 'match_tick',
        tick: 42,
        snapshot: {
          ...makeSnapshot(),
          forts: validFortState,
          projectiles: [turretProjectile],
        },
        events: fortEvents,
      }),
    );
    expect(okTick.ok).toBe(true);

    // Reject invalid ProjectileState.ownerTeamIndex / isTurretShell
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 43,
          snapshot: {
            ...makeSnapshot(),
            forts: null,
            projectiles: [{ ...turretProjectile, ownerTeamIndex: 9 }],
          },
          events: [],
        }),
      ).ok,
    ).toBe(false);
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 43,
          snapshot: {
            ...makeSnapshot(),
            forts: null,
            projectiles: [{ ...turretProjectile, isTurretShell: 'yes' }],
          },
          events: [],
        }),
      ).ok,
    ).toBe(false);

    // Reject missing or malformed snapshot.forts
    const missingForts = makeSnapshot() as unknown as Record<string, unknown>;
    delete missingForts.forts;
    expect(
      parseServerMessage(
        JSON.stringify({ type: 'match_tick', tick: 44, snapshot: missingForts, events: [] }),
      ).ok,
    ).toBe(false);

    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 45,
          snapshot: {
            ...makeSnapshot(),
            forts: { ...validFortState, repairCooldownByTeam: [-2, 0] },
          },
          events: [],
        }),
      ).ok,
    ).toBe(false);

    // Reject negative building HP and >4 connectedTeams on a slot
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 45,
          snapshot: {
            ...makeSnapshot(),
            forts: {
              ...validFortState,
              buildings: [{ ...validFortState.buildings[0], hp: -5 }],
            },
          },
          events: [],
        }),
      ).ok,
    ).toBe(false);
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 45,
          snapshot: {
            ...makeSnapshot(),
            forts: {
              ...validFortState,
              slots: [{ ...validFortState.slots[0], connectedTeams: [0, 1, 2, 3, 0] }],
            },
          },
          events: [],
        }),
      ).ok,
    ).toBe(false);

    // Reject malformed FORT_* events
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 46,
          snapshot: { ...makeSnapshot(), forts: null },
          events: [
            {
              type: 'FORT_DEPOT_RESUPPLY',
              teamIndex: 0,
              weaponIds: ['not_a_weapon'],
              pos: { x: 1, y: 2, z: 3 },
            },
          ],
        }),
      ).ok,
    ).toBe(false);

    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'match_tick',
          tick: 47,
          snapshot: { ...makeSnapshot(), forts: null },
          events: [
            {
              type: 'FORT_TURRET_FIRE',
              buildingId: 'b1',
              teamIndex: 1,
              from: { x: 1, y: 2, z: 3 },
            },
          ],
        }),
      ).ok,
    ).toBe(false);
  });

  it('validates CustomMapSummary.fortTeamCount (undefined & 0..4 pass; -1, 5, 1.5, non-numbers rejected)', () => {
    const baseSummary = {
      name: 'Twin Fort',
      mapSize: 'small' as const,
      biome: 'alpine' as const,
      waterLevel: 6,
      spawnCount: 4,
      byteSize: 2048,
    };

    const parseWithSummary = (summary: Record<string, unknown>) =>
      parseServerMessage(
        JSON.stringify({
          type: 'room_state',
          ...makeRoomStatePayload(),
          customMapSummary: summary,
        }),
      );

    // Omitted fortTeamCount (backward compatibility)
    expect(parseWithSummary(baseSummary).ok).toBe(true);

    // Integers 0..4 pass
    for (const count of [0, 1, 2, 3, 4]) {
      const res = parseWithSummary({ ...baseSummary, fortTeamCount: count });
      expect(res.ok).toBe(true);
      if (res.ok && res.msg.type === 'room_state') {
        expect(res.msg.customMapSummary?.fortTeamCount).toBe(count);
      }
    }

    // Invalid values rejected
    for (const bad of [-1, 5, 1.5, '2', null, NaN, Infinity]) {
      expect(parseWithSummary({ ...baseSummary, fortTeamCount: bad }).ok).toBe(false);
    }
  });

  it('validates optional MatchConfig.customFortSlots cleanly while allowing undefined', () => {
    const validSlots: FortSlotDef[] = [
      {
        id: 't0_keep',
        x: 28,
        y: 15,
        z: 32,
        ownerTeamIndex: 0,
        isKeep: true,
        neighbors: ['t0_s1'],
      },
      {
        id: 't0_s1',
        x: 44,
        y: 15,
        z: 32,
        ownerTeamIndex: 0,
        isKeep: false,
        neighbors: ['t0_keep', 'mid_0'],
        bridgeTargetSlotId: 'mid_0',
      },
      {
        id: 'mid_0',
        x: 64,
        y: 15,
        z: 32,
        ownerTeamIndex: null,
        isKeep: false,
        neighbors: ['t0_s1'],
      },
    ];

    const parseWithCustomFortSlots = (customFortSlots: unknown) => {
      const cfg = {
        ...makeMatchConfig(),
        gameMode: 'forts' as const,
        ...(customFortSlots !== undefined ? { customFortSlots } : {}),
      };
      return parseServerMessage(
        JSON.stringify({
          type: 'match_init',
          snapshotTick: 0,
          localTeamIndex: 0,
          config: cfg,
          terrain: { kind: 'rle', sizeX: 128, sizeY: 64, sizeZ: 128, voxelsRle: 'AAAA' },
          snapshot: makeSnapshot(),
          fogRle: null,
        }),
      );
    };

    // Omitted (standard zero-spoiler match_init) passes
    expect(parseWithCustomFortSlots(undefined).ok).toBe(true);
    // Valid customFortSlots array passes
    expect(parseWithCustomFortSlots(validSlots).ok).toBe(true);
    expect(parseWithCustomFortSlots([]).ok).toBe(true);

    // Non-array and > MAX_CUSTOM_FORT_SLOTS rejected
    expect(parseWithCustomFortSlots('not-an-array').ok).toBe(false);
    expect(
      parseWithCustomFortSlots(
        Array.from({ length: MAX_CUSTOM_FORT_SLOTS + 1 }, (_, i) => ({
          ...validSlots[2],
          id: `s_${i}`,
        })),
      ).ok,
    ).toBe(false);

    // Malformed individual slot fields rejected
    expect(parseWithCustomFortSlots([{ ...validSlots[0], id: '' }]).ok).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[0], id: '   ' }]).ok).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[0], id: 'x'.repeat(65) }]).ok).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[0], x: NaN }]).ok).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[0], y: Infinity }]).ok).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[0], z: '32' }]).ok).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[0], isKeep: 'yes' }]).ok).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[0], ownerTeamIndex: -1 }]).ok).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[0], ownerTeamIndex: 4 }]).ok).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[0], ownerTeamIndex: 1.5 }]).ok).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[0], neighbors: 't0_s1' }]).ok).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[0], neighbors: [123] }]).ok).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[1], bridgeTargetSlotId: '' }]).ok).toBe(false);
    expect(
      parseWithCustomFortSlots([{ ...validSlots[1], bridgeTargetSlotId: 'b'.repeat(65) }]).ok,
    ).toBe(false);
    expect(parseWithCustomFortSlots([{ ...validSlots[1], bridgeTargetSlotId: 99 }]).ok).toBe(false);
  });
});

describe('organic presets & countryMap protocol validation', () => {
  it('accepts all 5 procedural presets plus country and rejects legacy circular preset names', () => {
    for (const preset of [...PROCEDURAL_PRESETS, 'country'] as const) {
      expect(
        parseClientMessage(JSON.stringify({ type: 'update_room_config', preset })).ok,
      ).toBe(true);

      const roomState = makeRoomStatePayload();
      roomState.configSummary.preset = preset;
      expect(
        parseServerMessage(JSON.stringify({ type: 'room_state', ...roomState })).ok,
      ).toBe(true);
    }

    for (const legacy of ['archipelago', 'twin_peaks', 'atoll', 'fortress_mesa']) {
      expect(
        parseClientMessage(JSON.stringify({ type: 'update_room_config', preset: legacy })).ok,
      ).toBe(false);

      const roomState = makeRoomStatePayload();
      roomState.configSummary.preset = legacy as never;
      expect(
        parseServerMessage(JSON.stringify({ type: 'room_state', ...roomState })).ok,
      ).toBe(false);

      const config = makeMatchConfig();
      config.preset = legacy as never;
      expect(
        parseServerMessage(
          JSON.stringify({
            type: 'match_init',
            snapshotTick: 0,
            localTeamIndex: 0,
            config,
            terrain: {
              kind: 'procedural',
              seed: 's',
              preset: legacy,
              biome: 'temperate',
              mapSize: 'small',
              waterLevel: 6,
            },
            snapshot: makeSnapshot(),
            fogRle: null,
          }),
        ).ok,
      ).toBe(false);
    }
  });

  it('validates update_room_config countryMap shapes strictly', () => {
    const parsePatch = (countryMap: unknown) =>
      parseClientMessage(JSON.stringify({ type: 'update_room_config', preset: 'country', countryMap }));

    // Valid single country (normalizes omitting useTeamCountries: false)
    expect(parsePatch({ layout: 'single', countries: ['italy'] })).toEqual({
      ok: true,
      msg: {
        type: 'update_room_config',
        preset: 'country',
        countryMap: { layout: 'single', countries: ['italy'] },
      },
    });
    expect(parsePatch({ layout: 'single', countries: ['japan'], useTeamCountries: false })).toEqual({
      ok: true,
      msg: {
        type: 'update_room_config',
        preset: 'country',
        countryMap: { layout: 'single', countries: ['japan'] },
      },
    });

    // Valid every real CountryMapId
    for (const id of COUNTRY_MAP_IDS) {
      expect(parsePatch({ layout: 'single', countries: [id] }).ok).toBe(true);
    }

    // Valid islands & joined with 2..4 countries including duplicates
    expect(parsePatch({ layout: 'islands', countries: ['poland', 'poland'] })).toEqual({
      ok: true,
      msg: {
        type: 'update_room_config',
        preset: 'country',
        countryMap: { layout: 'islands', countries: ['poland', 'poland'] },
      },
    });
    expect(
      parsePatch({ layout: 'joined', countries: ['italy', 'japan', 'uk', 'france'] }).ok,
    ).toBe(true);

    // Valid islands & joined with useTeamCountries: true (0..4 countries)
    expect(parsePatch({ layout: 'islands', countries: [], useTeamCountries: true })).toEqual({
      ok: true,
      msg: {
        type: 'update_room_config',
        preset: 'country',
        countryMap: { layout: 'islands', countries: [], useTeamCountries: true },
      },
    });
    expect(
      parsePatch({ layout: 'joined', countries: ['poland', 'germany'], useTeamCountries: true }).ok,
    ).toBe(true);
    expect(
      parsePatch({
        layout: 'islands',
        countries: ['poland', 'germany', 'usa', 'uk'],
        useTeamCountries: true,
      }).ok,
    ).toBe(true);

    // Rejections
    expect(parsePatch(null).ok).toBe(false);
    expect(parsePatch('italy').ok).toBe(false);
    expect(parsePatch({ layout: 'grid', countries: ['italy'] }).ok).toBe(false);
    expect(parsePatch({ layout: 'single', countries: [] }).ok).toBe(false);
    expect(parsePatch({ layout: 'single', countries: ['italy', 'japan'] }).ok).toBe(false);
    expect(
      parsePatch({ layout: 'single', countries: ['italy'], useTeamCountries: true }).ok,
    ).toBe(false);
    expect(parsePatch({ layout: 'single', countries: ['reichtangle'] }).ok).toBe(false);
    expect(parsePatch({ layout: 'single', countries: ['atlantis'] }).ok).toBe(false);
    expect(parsePatch({ layout: 'islands', countries: [] }).ok).toBe(false);
    expect(parsePatch({ layout: 'islands', countries: ['poland'] }).ok).toBe(false);
    expect(
      parsePatch({ layout: 'joined', countries: ['poland', 'usa', 'uk', 'france', 'italy'] }).ok,
    ).toBe(false);
    expect(
      parsePatch({
        layout: 'islands',
        countries: ['poland', 'usa', 'uk', 'france', 'italy'],
        useTeamCountries: true,
      }).ok,
    ).toBe(false);
    expect(
      parsePatch({ layout: 'islands', countries: ['poland', 'reichtangle'] }).ok,
    ).toBe(false);
    expect(
      parsePatch({ layout: 'islands', countries: ['poland', 'usa'], useTeamCountries: 'yes' }).ok,
    ).toBe(false);
    expect(parsePatch({ layout: 'islands', countries: 'poland' }).ok).toBe(false);
  });

  it('validates room_state configSummary.countryMap and match_init config/terrain countryMap', () => {
    const validRoom = makeRoomStatePayload();
    validRoom.configSummary.preset = 'country';
    validRoom.configSummary.countryMap = { layout: 'joined', countries: ['italy', 'japan'] };
    expect(parseServerMessage(JSON.stringify({ type: 'room_state', ...validRoom })).ok).toBe(true);

    const invalidRoom = makeRoomStatePayload();
    invalidRoom.configSummary.preset = 'country';
    invalidRoom.configSummary.countryMap = {
      layout: 'single',
      countries: ['italy'],
      useTeamCountries: true,
    };
    expect(parseServerMessage(JSON.stringify({ type: 'room_state', ...invalidRoom })).ok).toBe(
      false,
    );

    const makeCountryMatchInit = (
      configCountryMap: unknown,
      terrainCountryMap: unknown,
      preset: string = 'country',
    ) => {
      const config = {
        ...makeMatchConfig(),
        preset,
        ...(configCountryMap !== undefined ? { countryMap: configCountryMap } : {}),
      };
      const terrain = {
        kind: 'procedural' as const,
        seed: 'country-seed',
        preset,
        biome: 'temperate' as const,
        mapSize: 'small' as const,
        waterLevel: 6,
        ...(terrainCountryMap !== undefined ? { countryMap: terrainCountryMap } : {}),
      };
      return parseServerMessage(
        JSON.stringify({
          type: 'match_init',
          snapshotTick: 0,
          localTeamIndex: 0,
          config,
          terrain,
          snapshot: makeSnapshot(),
          fogRle: null,
        }),
      );
    };

    // Valid single, islands (with duplicates), and joined resolved terrain.countryMap
    expect(
      makeCountryMatchInit(
        { layout: 'single', countries: ['italy'] },
        { layout: 'single', countries: ['italy'] },
      ).ok,
    ).toBe(true);
    expect(
      makeCountryMatchInit(
        { layout: 'islands', countries: [], useTeamCountries: true },
        { layout: 'islands', countries: ['poland', 'poland'] },
      ).ok,
    ).toBe(true);
    expect(
      makeCountryMatchInit(
        { layout: 'joined', countries: ['italy', 'japan', 'uk'] },
        { layout: 'joined', countries: ['italy', 'japan', 'uk'] },
      ).ok,
    ).toBe(true);

    // Procedural non-country preset without countryMap is valid
    expect(makeCountryMatchInit(undefined, undefined, DEFAULT_ISLAND_PRESET).ok).toBe(true);

    // Country preset REQUIRES a valid concrete ResolvedCountryMap in terrain.countryMap
    expect(makeCountryMatchInit({ layout: 'single', countries: ['italy'] }, undefined).ok).toBe(
      false,
    );
    expect(
      makeCountryMatchInit(
        { layout: 'islands', countries: [], useTeamCountries: true },
        { layout: 'islands', countries: [] },
      ).ok,
    ).toBe(false);
    expect(
      makeCountryMatchInit(
        { layout: 'islands', countries: ['poland', 'germany'] },
        { layout: 'islands', countries: ['poland'] },
      ).ok,
    ).toBe(false);
    expect(
      makeCountryMatchInit(
        { layout: 'single', countries: ['italy'] },
        { layout: 'single', countries: ['italy', 'japan'] },
      ).ok,
    ).toBe(false);
    expect(
      makeCountryMatchInit(
        { layout: 'single', countries: ['italy'] },
        { layout: 'single', countries: ['reichtangle'] },
      ).ok,
    ).toBe(false);

    // Invalid config.countryMap rejected even when terrain.countryMap is valid
    expect(
      makeCountryMatchInit(
        { layout: 'single', countries: ['italy'], useTeamCountries: true },
        { layout: 'single', countries: ['italy'] },
      ).ok,
    ).toBe(false);
  });
});

describe('build-id check', () => {
  it('isBuildMismatch only flags two real, different ids', () => {
    expect(isBuildMismatch(undefined, 'b1')).toBe(true);
    expect(isBuildMismatch(undefined, 'dev')).toBe(false);
    expect(isBuildMismatch('dev', 'b1')).toBe(false);
    expect(isBuildMismatch('b1', 'dev')).toBe(false);
    expect(isBuildMismatch('b1', 'b1')).toBe(false);
    expect(isBuildMismatch('b0', 'b1')).toBe(true);
  });

  it('create_room and join_room keep a valid buildId', () => {
    for (const frame of [
      { type: 'create_room', playerName: 'A' },
      { type: 'join_room', roomCode: 'ABCDEF', playerName: 'A' },
      { type: 'join_room', roomCode: 'ABCDEF', playerName: 'A', reconnectToken: 'tok' },
    ]) {
      const res = parseClientMessage(JSON.stringify({ ...frame, buildId: 'abc123' }));
      expect(res.ok && res.msg).toEqual({ ...frame, buildId: 'abc123' });
    }
  });

  it('a bad buildId is rejected', () => {
    for (const buildId of [5, '', 'x'.repeat(65)]) {
      for (const frame of [
        { type: 'create_room', playerName: 'A' },
        { type: 'join_room', roomCode: 'ABCDEF', playerName: 'A' },
      ]) {
        expect(parseClientMessage(JSON.stringify({ ...frame, buildId }))).toEqual({
          ok: false,
          error: 'Invalid buildId',
        });
      }
    }
  });
});

describe('Side View config', () => {
  const patch = (extra: Record<string, unknown>) =>
    parseClientMessage(JSON.stringify({ type: 'update_room_config', ...extra }));

  it('accepts gameMode side and every strip style, rejects an unknown one', () => {
    expect(patch({ gameMode: 'side' }).ok).toBe(true);
    for (const stripStyle of ['random', 'spires', 'construction', 'cavern', 'stacks', 'islands', 'grotto', 'twin_forts', 'great_hall']) {
      const res = patch({ gameMode: 'side', stripStyle });
      expect(res.ok && res.msg.type === 'update_room_config' && res.msg.stripStyle).toBe(stripStyle);
    }
    expect(patch({ stripStyle: 'lava' }).ok).toBe(false);
  });

  it('validates a side room_state and rejects a bad stripStyle', () => {
    const payload = makeRoomStatePayload();
    payload.configSummary = { ...payload.configSummary, gameMode: 'side', stripStyle: 'cavern' };
    expect(parseServerMessage(JSON.stringify({ type: 'room_state', ...payload })).ok).toBe(true);
    const bad = { ...payload, configSummary: { ...payload.configSummary, stripStyle: 'lava' } };
    expect(parseServerMessage(JSON.stringify({ type: 'room_state', ...bad })).ok).toBe(false);
  });
});

describe.each([['ropeAnchors', [true, false], 'yes'], ['sea', ['random', 'normal', 'deep'], true]] as const)('%s config', (key, good, bad) => {
  it('takes only its own values', () => {
    const patch = (value: unknown) =>
      parseClientMessage(JSON.stringify({ type: 'update_room_config', [key]: value }));
    for (const value of good) {
      const res = patch(value);
      expect(res.ok && res.msg.type === 'update_room_config' && res.msg[key]).toBe(value);
    }
    expect(patch(bad).ok).toBe(false);

    const payload = makeRoomStatePayload();
    const state = (value: unknown) =>
      parseServerMessage(
        JSON.stringify({ type: 'room_state', ...payload, configSummary: { ...payload.configSummary, [key]: value } }),
      ).ok;
    expect(state(good[0])).toBe(true);
    expect(state(bad)).toBe(false);
    expect(state(undefined)).toBe(false);
  });
});

it('knows the Lagoon', () => {
  expect(parseClientMessage(JSON.stringify({ type: 'update_room_config', stripStyle: 'lagoon' })).ok).toBe(true);
});

describe('parseClientMessage — releaseCharge', () => {
  const input = (extra: Record<string, unknown>) =>
    parseClientMessage(
      JSON.stringify({
        type: 'input',
        seq: 1,
        moveX: 0,
        moveZ: 0,
        jumpPressed: false,
        jumpHeld: false,
        firePressed: false,
        fireHeld: false,
        aimMode: 'delta',
        aimYaw: 0,
        aimPitch: 0,
        ...extra,
      }),
    );
  it('passes a value in 0..1 through and rejects anything else', () => {
    const ok = input({ releaseCharge: 0.4 });
    expect(ok).toMatchObject({ ok: true });
    expect(ok.ok && ok.msg.type === 'input' && ok.msg.releaseCharge).toBe(0.4);
    const none = input({});
    expect(none.ok && none.msg.type === 'input' && none.msg.releaseCharge).toBeUndefined();
    for (const bad of [-0.1, 1.1, 'x', null]) expect(input({ releaseCharge: bad }).ok).toBe(false);
  });
});

describe('unit lastShotPower', () => {
  const parse = (lastShotPower?: unknown) =>
    parseServerMessage(
      JSON.stringify({
        type: 'match_init',
        snapshotTick: 0,
        localTeamIndex: 0,
        config: makeMatchConfig(),
        terrain: { kind: 'procedural', seed: 's', preset: 'shattered_archipelago', biome: 'temperate', mapSize: 'small', waterLevel: 6 },
        snapshot: makeSnapshot({ units: [makeUnit({ lastShotPower } as Partial<UnitState>)] }),
        fogRle: null,
      }),
    ).ok;

  it('accepts a missing or 0..1 value and rejects anything else', () => {
    expect(parse()).toBe(true);
    expect(parse(0.6)).toBe(true);
    for (const bad of [-0.1, 1.1, 'x', null]) expect(parse(bad)).toBe(false);
  });
});

describe('rope on the wire', () => {
  const input = (extra: Record<string, unknown>) =>
    parseClientMessage(
      JSON.stringify({
        type: 'input', seq: 1, moveX: 0, moveZ: 0, jumpPressed: false, jumpHeld: false,
        firePressed: false, fireHeld: false, aimMode: 'delta', aimYaw: 0, aimPitch: 0, ...extra,
      }),
    );

  it('accepts input with and without reel and backflipPressed; refuses reel 2 and a string', () => {
    expect(input({})).toMatchObject({ ok: true, msg: { reel: 0, backflipPressed: false } });
    expect(input({ reel: -1, backflipPressed: true })).toMatchObject({ ok: true, msg: { reel: -1, backflipPressed: true } });
    for (const bad of [{ reel: 2 }, { reel: -1.1 }, { reel: '1' }, { reel: null }, { backflipPressed: 'yes' }]) {
      expect(input(bad).ok).toBe(false);
    }
  });

  it('accepts longJumpPressed and refuses a string', () => {
    expect(input({})).toMatchObject({ ok: true, msg: { longJumpPressed: false } });
    expect(input({ longJumpPressed: true })).toMatchObject({ ok: true, msg: { longJumpPressed: true } });
    expect(input({ longJumpPressed: 'yes' }).ok).toBe(false);
  });

  const rope = {
    kind: 'rope', swung: true, standing: false, restTime: 0,
    pivots: [{ x: 1, y: 2, z: 3 }], length: 5, pull: 0, reeling: false,
  };
  const parse = (snapshot: Record<string, unknown>) =>
    parseServerMessage(
      JSON.stringify({
        type: 'match_tick', tick: 1, events: [],
        snapshot: { ...makeSnapshot(), ...snapshot },
      }),
    ).ok;

  it('accepts a rope tool with 1–16 pivots; refuses 0, 17, NaN and a missing `reeling`', () => {
    const pivots = (n: number) => Array.from({ length: n }, () => ({ x: 1, y: 2, z: 3 }));
    expect(parse({ activeTool: rope })).toBe(true);
    expect(parse({ activeTool: { ...rope, pivots: pivots(16) } })).toBe(true);
    for (const bad of [
      { pivots: pivots(0) },
      { pivots: pivots(17) },
      { pivots: [{ x: NaN, y: 2, z: 3 }] },
      { pivots: 'no' },
      { length: NaN },
      { pull: undefined },
      { restTime: 'x' },
      { reeling: undefined },
      { swung: 1 },
      { standing: undefined },
    ]) {
      expect(parse({ activeTool: { ...rope, ...bad } }), JSON.stringify(bad)).toBe(false);
    }
  });

  it('accepts a pogo tool on one of its four bounces, and wants to know if it was used', () => {
    const pogo = { kind: 'pogo', bounce: 0, topY: 20.5 };
    for (const bounce of [0, 3]) expect(parse({ activeTool: { ...pogo, bounce } })).toBe(true);
    for (const bad of [{ bounce: -1 }, { bounce: 4 }, { bounce: 1.5 }, { bounce: undefined }, { topY: NaN }, { topY: 'x' }]) {
      expect(parse({ activeTool: { ...pogo, ...bad } }), JSON.stringify(bad)).toBe(false);
    }
    expect(parse({ pogoUsedThisTurn: true })).toBe(true);
    for (const bad of [undefined, 1]) expect(parse({ pogoUsedThisTurn: bad })).toBe(false);
  });

  it('wants the latches left, 0 to 5', () => {
    for (const ok of [0, 5]) expect(parse({ ropeLatchesLeft: ok })).toBe(true);
    for (const bad of [undefined, -1, 6, 1.5]) expect(parse({ ropeLatchesLeft: bad })).toBe(false);
  });
});
