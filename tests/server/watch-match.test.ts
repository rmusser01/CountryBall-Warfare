import { describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import { GameRoom } from '../../server/GameRoom';
import { parseClientMessage, parseServerMessage } from '../../src/net/Protocol';

interface Msg {
  type: string;
  code?: string;
  localTeamIndex?: number | null;
  status?: string;
  players?: Array<{ name: string; watching?: boolean; teamIndex: number | null; isHost: boolean }>;
  events?: Array<{ type: string }>;
}

class Socket {
  readyState = 1;
  raw: string[] = [];
  sent: Msg[] = [];
  send(data: string) { this.raw.push(data); this.sent.push(JSON.parse(data)); }
  close() {}
  of(type: string) { return this.sent.filter((m) => m.type === type); }
}
const ws = (s: Socket) => s as unknown as WebSocket;

function running(fogOfWar = false) {
  const room = new GameRoom({ roomCode: 'WATCHB' });
  const host = new Socket();
  const guest = new Socket();
  const hostId = room.addHostPlayer(ws(host), 'Host');
  const joined = room.joinPlayer(ws(guest), 'Guest');
  if (!joined.ok) throw new Error('join failed');
  room.handleMessage(hostId, { type: 'update_room_config', fogOfWar });
  room.handleMessage(joined.playerId, { type: 'set_ready', ready: true });
  room.handleMessage(hostId, { type: 'start_match' });
  const internal = room as unknown as {
    engine: { phase: string; activeTeamIndex: number; units: Array<{ pos: { x: number } }> };
    stepSimulationOnce: () => void;
  };
  const step = (n = 1) => { for (let i = 0; i < n; i++) internal.stepSimulationOnce(); };
  for (let i = 0; i < 300 && internal.engine.phase !== 'ACTING'; i++) step();
  const watch = (name = 'Nosy') => {
    const socket = new Socket();
    const result = room.joinPlayer(ws(socket), name, undefined, true);
    return { socket, result, id: result.ok ? result.playerId : '' };
  };
  const tokenOf = (socket: Socket) => (socket.of('session_assigned')[0] as { reconnectToken?: string }).reconnectToken!;
  /** A second socket presenting that token, as a refresh or a dropped connection does. */
  const comeBack = (token: string) => {
    const socket = new Socket();
    return { socket, result: room.joinPlayer(ws(socket), 'Nosy', token) };
  };
  const endMatch = () => {
    internal.engine.phase = 'MATCH_OVER';
    internal.stepSimulationOnce();
  };
  return { room, host, guest, hostId, guestId: joined.playerId, internal, step, watch, tokenOf, comeBack, endMatch };
}

describe('watching a match in progress', () => {
  it('reads the watch flag on a join', () => {
    const res = parseClientMessage(
      JSON.stringify({ type: 'join_room', roomCode: 'WATCHB', playerName: 'N', watch: true }),
    );
    expect(res.ok && res.msg.type === 'join_room' && res.msg.watch).toBe(true);
  });

  it('refuses a plain join as before, and lets you watch instead', () => {
    const { room, host, watch, step } = running();
    const plain = room.joinPlayer(ws(new Socket()), 'Late');
    expect(plain).toMatchObject({ ok: false, code: 'MATCH_IN_PROGRESS' });

    const { socket, result } = watch();
    expect(result.ok).toBe(true);
    const init = socket.raw.find((m) => m.includes('"match_init"'))!;
    expect(parseServerMessage(init).ok).toBe(true);
    expect(socket.of('match_init')[0].localTeamIndex).toBe(-1);
    step(30);
    expect(socket.of('match_tick').length).toBeGreaterThan(0);
    expect(parseServerMessage(socket.raw.find((m) => m.includes('"match_tick"'))!).ok).toBe(true);
    const listed = host.of('room_state').at(-1)!.players!.find((p) => p.name === 'Nosy');
    expect(listed).toMatchObject({ watching: true, teamIndex: null, isHost: false });
  });

  it('ignores anything a watcher tries to do', () => {
    const { room, host, internal, watch, step } = running();
    const { id } = watch();
    const before = internal.engine.activeTeamIndex;
    room.handleMessage(id, { type: 'action', kind: 'skip_turn' });
    room.handleMessage(id, { type: 'action', kind: 'phrase', index: 0 });
    room.handleMessage(id, { type: 'update_room_config', turnSeconds: 20 });
    step();
    expect(internal.engine.activeTeamIndex).toBe(before);
    expect(internal.engine.phase).toBe('ACTING');
    expect(host.of('match_tick').flatMap((m) => m.events ?? []).some((e) => e.type === 'SPEECH' && (e as { phrase?: boolean }).phrase)).toBe(false);
  });

  it('cannot watch a fog of war match, so nobody can spy through it', () => {
    const { watch } = running(true);
    const { socket, result } = watch();
    expect(result).toMatchObject({ ok: false, code: 'WATCH_UNAVAILABLE' });
    expect(socket.sent).toHaveLength(0);
  });

  it('does not count watchers as players in the match', () => {
    const { room, hostId, guestId, watch } = running();
    watch();
    expect(room.getConnectedHumanCount()).toBe(2);
    room.handleMessage(guestId, { type: 'leave_room' });
    room.handleMessage(hostId, { type: 'leave_room' });
    expect(room.getConnectedHumanCount()).toBe(0);
  });

  it('gives a watcher an open seat in the next match', () => {
    const { room, host, hostId, guestId, internal, watch } = running();
    const { socket, id } = watch();
    room.handleMessage(guestId, { type: 'leave_room' });
    internal.engine.phase = 'MATCH_OVER';
    internal.stepSimulationOnce();
    room.handleMessage(hostId, { type: 'rematch' });
    const me = host.of('room_state').at(-1)!.players!.find((p) => p.name === 'Nosy')!;
    expect(me.watching).toBeFalsy();
    expect(me.teamIndex).toBe(1);
    room.handleMessage(id, { type: 'set_ready', ready: true });
    room.handleMessage(hostId, { type: 'start_match' });
    expect(socket.of('match_init').at(-1)!.localTeamIndex).toBe(1);
  });

  it('a watcher who comes back with their token is only ever a watcher', () => {
    const { room, watch, tokenOf, comeBack } = running();
    const first = watch();
    const again = comeBack(tokenOf(first.socket));
    expect(again.result).toMatchObject({ ok: true, replacedSocket: first.socket });
    expect(again.socket.of('match_init')[0].localTeamIndex).toBe(-1);
    expect(room.getConnectedHumanCount()).toBe(2);
  });

  it('a watcher’s token shows nothing once the next match has fog', () => {
    const { room, hostId, guestId, watch, tokenOf, comeBack, endMatch } = running();
    const first = watch();
    endMatch();
    room.handleMessage(hostId, { type: 'rematch' });
    room.handleMessage(hostId, { type: 'update_room_config', fogOfWar: true });
    room.handleMessage(guestId, { type: 'set_ready', ready: true });
    room.handleMessage(hostId, { type: 'start_match' });
    // told why they are not seeing it
    expect(first.socket.of('notice').at(-1)).toMatchObject({ text: expect.stringContaining('fog of war') });
    const again = comeBack(tokenOf(first.socket));
    expect(again.result).toMatchObject({ ok: false, code: 'WATCH_UNAVAILABLE' });
    expect(again.socket.of('match_init')).toHaveLength(0);
  });

  it('lets a watcher whose connection dropped watch again', () => {
    const { room, watch, tokenOf, comeBack } = running();
    const first = watch();
    room.handleSocketClose(first.id, ws(first.socket));
    const again = comeBack(tokenOf(first.socket));
    expect(again.result.ok).toBe(true);
    expect(again.socket.of('match_init')[0].localTeamIndex).toBe(-1);
  });

  it('can be watched from the end screen too', () => {
    const { watch, endMatch } = running();
    endMatch();
    const { result, socket } = watch();
    expect(result.ok).toBe(true);
    expect(socket.of('match_init')[0].localTeamIndex).toBe(-1);
  });

  it('hands the room to a watcher when every player has left the lobby', () => {
    const { room, host, hostId, guestId, watch, endMatch } = running();
    const { socket, id } = watch();
    endMatch();
    room.handleMessage(hostId, { type: 'rematch' });
    room.handleMessage(guestId, { type: 'leave_room' });
    room.handleMessage(hostId, { type: 'leave_room' });
    expect(host.sent.length).toBeGreaterThan(0);
    const me = socket.of('room_state').at(-1)!.players!;
    expect(me).toEqual([expect.objectContaining({ name: 'Nosy', isHost: true })]);
    expect(me[0].watching).toBeFalsy();
    room.handleMessage(id, { type: 'update_room_config', turnSeconds: 20 });
    expect((socket.of('room_state').at(-1) as { configSummary?: { turnSeconds: number } }).configSummary?.turnSeconds).toBe(20);
    expect(room.getConnectedHumanCount()).toBe(1);
  });
});
