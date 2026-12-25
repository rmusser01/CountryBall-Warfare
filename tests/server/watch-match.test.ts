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
  return { room, host, guest, hostId, guestId: joined.playerId, internal, step, watch };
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
});
