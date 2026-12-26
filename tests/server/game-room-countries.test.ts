import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { GameRoom } from '../../server/GameRoom';
import type { ServerMessage } from '../../src/net/Protocol';
import type { CustomCountry } from '../../src/sim/game/Types';
import { teamSizeCap } from '../../src/sim/game/TeamRules';

class FakeServerSocket {
  readyState: number = WebSocket.OPEN;
  sent: ServerMessage[] = [];
  send(raw: string): void {
    this.sent.push(JSON.parse(raw) as ServerMessage);
  }
  close(): void {
    this.readyState = WebSocket.CLOSED;
  }
  asWs(): WebSocket {
    return this as unknown as WebSocket;
  }
}

const FLAG = `${'a'.repeat(64)}.png`;
const country = (name: string): CustomCountry => ({ name, accessory: 'none', flag: FLAG, quips: {} });
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(second: 'cpu' | 'human' = 'cpu', slots = 2) {
  const known: Record<string, CustomCountry> = { ok: country('Okland'), b: country('Bland') };
  const room = new GameRoom({
    roomCode: 'CTY23C',
    loadLibraryCountry: async (id) => known[id] ?? null,
    loadLibraryTeam: async () => ({
      name: 'Saved',
      nations: ['uk', 'c_ok'],
      ballNames: ['', ''],
      graveStyle: 'headstone',
      victorySound: 'fanfare',
      loserSound: 'trombone',
      media: { flag: FLAG },
      customNations: { c_ok: known.ok },
    }),
  });
  const ws = new FakeServerSocket();
  const id = room.addHostPlayer(ws.asWs(), 'Host');
  room.handleMessage(id, {
    type: 'update_room_config',
    teamSlots: [{ kind: 'human' }, { kind: second }, ...Array(slots - 2).fill({ kind: 'cpu' })],
  });
  const state = () =>
    ws.sent.filter((m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state').pop()!;
  const lastError = () =>
    ws.sent.filter((m): m is Extract<ServerMessage, { type: 'error' }> => m.type === 'error').pop();
  return { room, ws, id, state, lastError };
}

describe('GameRoom custom countries', () => {
  it('lobby teams 3 and 4 default to the new-country presets (owner 2A)', () => {
    const { room, state } = setup('cpu', 4);
    expect(state().teamSlots[2].nations).toEqual(['spain', 'netherlands', 'switzerland', 'greece', 'turkey']);
    expect(state().teamSlots[3].nations).toEqual(['mexico', 'egypt', 'india', 'australia', 'south_korea']);
    expect(state().teamSlots[0].nations).toEqual(['poland', 'usa', 'uk']);
    room.close();
  });

  it('add_library_country appends the nation and stores the definition', async () => {
    const { room, id, state } = setup();
    room.handleMessage(id, { type: 'add_library_country', countryId: 'ok' });
    await flush();
    const slot = state().teamSlots[0];
    expect(slot.nations.at(-1)).toBe('c_ok');
    expect(slot.customNations.c_ok.name).toBe('Okland');
    room.close();
  });

  it('answers COUNTRY_NOT_FOUND and TEAM_FULL', async () => {
    const { room, id, state, lastError } = setup();
    room.handleMessage(id, { type: 'add_library_country', countryId: 'nope' });
    await flush();
    expect(lastError()?.code).toBe('COUNTRY_NOT_FOUND');
    for (let i = 0; i < 8; i++) room.handleMessage(id, { type: 'add_library_country', countryId: 'ok' });
    await flush();
    const n = state().teamSlots[0].nations.length;
    room.handleMessage(id, { type: 'add_library_country', countryId: 'b' });
    await flush();
    expect(lastError()?.code).toBe('TEAM_FULL');
    expect(state().teamSlots[0].nations).toHaveLength(n);
    room.close();
  });

  it.each([3, 4])('the team-full cap follows the team count (%i teams)', async (n) => {
    const { room, id, state, lastError } = setup('cpu', n);
    const cap = teamSizeCap(n);
    for (let i = 0; i < cap; i++) room.handleMessage(id, { type: 'add_library_country', countryId: 'ok' });
    await flush();
    expect(state().teamSlots[0].nations).toHaveLength(cap);
    room.handleMessage(id, { type: 'add_library_country', countryId: 'b' });
    await flush();
    expect(lastError()?.code).toBe('TEAM_FULL');
    expect(state().teamSlots[0].nations).toHaveLength(cap);
    room.close();
  });

  it('leaving resets the slot', async () => {
    const { room, state } = setup('human');
    const ws2 = new FakeServerSocket();
    const j = room.joinPlayer(ws2.asWs(), 'Two');
    if (!j.ok) throw new Error('join failed');
    room.handleMessage(j.playerId, { type: 'select_team', teamIndex: 1 });
    room.handleMessage(j.playerId, { type: 'load_library_team', teamId: 't' });
    await flush();
    expect(state().teamSlots[1]).toMatchObject({ media: { flag: FLAG } });
    expect(state().teamSlots[1].nations).toContain('c_ok');
    room.handleSocketClose(j.playerId, ws2.asWs());
    expect(state().teamSlots[1]).toMatchObject({ playerId: null, media: {}, customNations: {} });
    expect(state().teamSlots[1].nations).not.toContain('c_ok');
    room.close();
  });

  it('moving to another slot resets the one left behind', async () => {
    const { room, id, state } = setup('human');
    room.handleMessage(id, { type: 'load_library_team', teamId: 't' });
    await flush();
    expect(state().teamSlots[0].customNations.c_ok).toBeDefined();
    room.handleMessage(id, { type: 'select_team', teamIndex: 1 });
    expect(state().teamSlots[0]).toMatchObject({ playerId: null, media: {}, customNations: {} });
    expect(state().teamSlots[0].nations).not.toContain('c_ok');
    room.close();
  });

  it('starting a match prunes unused custom nations', async () => {
    const { room, ws, id, state } = setup();
    room.handleMessage(id, { type: 'add_library_country', countryId: 'ok' });
    room.handleMessage(id, { type: 'add_library_country', countryId: 'b' });
    await flush();
    room.handleMessage(id, {
      type: 'update_team_roster',
      nations: state().teamSlots[0].nations.filter((x) => x !== 'c_b'),
    });
    room.handleMessage(id, { type: 'start_match' });
    const init = ws.sent.find((m): m is Extract<ServerMessage, { type: 'match_init' }> => m.type === 'match_init')!;
    expect(Object.keys(init.config.customNations ?? {})).toEqual(['c_ok']);
    room.close();
  });

  it('lands nowhere if the player switched slots during the load', async () => {
    const { room, id, state } = setup('human');
    room.handleMessage(id, { type: 'add_library_country', countryId: 'ok' });
    room.handleMessage(id, { type: 'select_team', teamIndex: 1 });
    await flush();
    for (const s of state().teamSlots) {
      expect(s.nations).not.toContain('c_ok');
      expect(s.customNations).toEqual({});
    }
    room.close();
  });

  it('update_team_roster cannot add a custom id, but can reorder and remove (pruning)', async () => {
    const { room, id, state, lastError } = setup();
    room.handleMessage(id, { type: 'add_library_country', countryId: 'ok' });
    await flush();
    const before = state().teamSlots[0].nations;
    room.handleMessage(id, { type: 'update_team_roster', nations: [...before, 'c_new'] });
    expect(lastError()?.code).toBe('CUSTOM_NATION_NOT_ALLOWED');
    expect(state().teamSlots[0].nations).toEqual(before);
    // A rejected patch must not touch anything, media included (rejection does not broadcast, so force one).
    room.handleMessage(id, { type: 'load_library_team', teamId: 't' });
    await flush();
    const loaded = state().teamSlots[0].nations;
    room.handleMessage(id, { type: 'update_team_roster', removeMedia: ['flag'], nations: [...loaded, 'c_new'] });
    room.handleMessage(id, { type: 'update_team_roster', name: 'Probe' });
    expect(state().teamSlots[0]).toMatchObject({ media: { flag: FLAG }, nations: loaded });
    room.handleMessage(id, { type: 'add_library_country', countryId: 'b' });
    await flush();
    room.handleMessage(id, { type: 'update_team_roster', nations: [...before].reverse() });
    expect(state().teamSlots[0].customNations.c_ok).toBeDefined();
    room.handleMessage(id, { type: 'update_team_roster', nations: ['uk'] });
    expect(state().teamSlots[0].customNations).toEqual({});
    room.close();
  });

  it('load_library_team copies embedded definitions', async () => {
    const { room, id, state } = setup();
    room.handleMessage(id, { type: 'load_library_team', teamId: 't' });
    await flush();
    expect(state().teamSlots[0].customNations.c_ok.name).toBe('Okland');
    room.close();
  });

  it('resets on leaving the slot, and on kind change; falls back to defaults', async () => {
    const { room, id, state } = setup('human');
    room.handleMessage(id, { type: 'load_library_team', teamId: 't' });
    await flush();
    room.handleMessage(id, { type: 'select_team', teamIndex: 1 });
    expect(state().teamSlots[0].nations).toEqual(['uk']);
    expect(state().teamSlots[0].customNations).toEqual({});

    room.handleMessage(id, { type: 'update_team_roster', nations: ['uk'] });
    room.handleMessage(id, { type: 'add_library_country', countryId: 'ok' });
    await flush();
    room.handleMessage(id, { type: 'update_team_roster', nations: ['c_ok'] });
    room.handleMessage(id, { type: 'select_team', teamIndex: 0 });
    const s1 = state().teamSlots[1];
    expect(s1.customNations).toEqual({});
    expect(s1.nations.length).toBeGreaterThan(0);
    expect(s1.nations.some((n) => n.startsWith('c_'))).toBe(false);
    room.close();
  });

  it('match config carries exactly the used custom nations', async () => {
    const { room, ws, id } = setup('human');
    room.handleMessage(id, { type: 'add_library_country', countryId: 'ok' });
    await flush();
    const ws2 = new FakeServerSocket();
    const j = room.joinPlayer(ws2.asWs(), 'Two');
    if (!j.ok) throw new Error('join failed');
    room.handleMessage(j.playerId, { type: 'select_team', teamIndex: 1 });
    room.handleMessage(j.playerId, { type: 'add_library_country', countryId: 'b' });
    await flush();
    room.handleMessage(j.playerId, { type: 'set_ready', ready: true });
    room.handleMessage(id, { type: 'start_match' });
    const init = ws.sent.find((m): m is Extract<ServerMessage, { type: 'match_init' }> => m.type === 'match_init')!;
    expect(Object.keys(init.config.customNations ?? {}).sort()).toEqual(['c_b', 'c_ok']);
    room.close();
  });
});

describe('GameRoom ball skins', () => {
  it('keeps the picked skins, and drops them when the balls change without any', () => {
    const { room, id, state } = setup();
    room.handleMessage(id, { type: 'update_team_roster', ballSkins: ['classic', 'tiger'] });
    expect(state().teamSlots[0].ballSkins).toEqual(['classic', 'tiger']);
    room.handleMessage(id, { type: 'update_team_roster', nations: ['poland', 'usa'], ballSkins: ['camo'] });
    expect(state().teamSlots[0].ballSkins).toEqual(['camo']);
    room.handleMessage(id, { type: 'update_team_roster', nations: ['usa'] });
    expect(state().teamSlots[0].ballSkins ?? []).toEqual([]);
    room.close();
  });

  it('keeps each skin with its ball when a custom country is added', async () => {
    const { room, id, state } = setup();
    room.handleMessage(id, { type: 'update_team_roster', nations: ['poland'], ballSkins: ['frost'] });
    room.handleMessage(id, { type: 'add_library_country', countryId: 'ok' });
    await flush();
    expect(state().teamSlots[0].nations).toEqual(['poland', 'c_ok']);
    expect(state().teamSlots[0].ballSkins).toEqual(['frost']);
    room.close();
  });
});
