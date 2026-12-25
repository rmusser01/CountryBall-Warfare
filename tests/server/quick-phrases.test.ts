import { afterEach, describe, expect, it, vi } from 'vitest';
import type WebSocket from 'ws';
import { GameRoom } from '../../server/GameRoom';
import { parseClientMessage } from '../../src/net/Protocol';
import { PHRASES } from '../../src/net/Phrases';

class Socket {
  readyState = 1;
  sent: Array<{ type: string; events?: Array<Record<string, unknown>> }> = [];
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() {}
  phrases() {
    return this.sent.flatMap((m) => m.events ?? []).filter((e) => e.type === 'SPEECH' && e.phrase === true);
  }
}

function match(fogOfWar: boolean) {
  const room = new GameRoom({ roomCode: 'SAY23B' });
  const host = new Socket();
  const guest = new Socket();
  const hostId = room.addHostPlayer(host as unknown as WebSocket, 'Host');
  const joined = room.joinPlayer(guest as unknown as WebSocket, 'Guest');
  if (!joined.ok) throw new Error('join failed');
  room.handleMessage(hostId, { type: 'update_room_config', fogOfWar });
  room.handleMessage(joined.playerId, { type: 'set_ready', ready: true });
  room.handleMessage(hostId, { type: 'start_match' });
  const internal = room as unknown as {
    engine: {
      phase: string;
      units: Array<{ id: string; teamIndex: number }>;
      fog: { isPointVisible: () => boolean };
    };
    stepSimulationOnce: () => void;
  };
  const step = (n = 1) => { for (let i = 0; i < n; i++) internal.stepSimulationOnce(); };
  for (let i = 0; i < 300 && internal.engine.phase !== 'ACTING'; i++) step();
  const say = (who: string, index: number) => {
    room.handleMessage(who, { type: 'action', kind: 'phrase', index });
    step();
  };
  const teamOf = (unitId: unknown) => internal.engine.units.find((u) => u.id === unitId)?.teamIndex;
  return { hostId, guestId: joined.playerId, host, guest, say, teamOf, engine: internal.engine };
}

afterEach(() => vi.restoreAllMocks());

describe('quick phrases online', () => {
  it('reads a phrase action and rejects numbers off the list', () => {
    const parse = (index: number) => parseClientMessage(JSON.stringify({ type: 'action', kind: 'phrase', index }));
    expect(parse(0).ok).toBe(true);
    for (const bad of [-1, PHRASES.length, 1.5]) expect(parse(bad).ok).toBe(false);
  });

  it('puts the phrase over the sender’s ball for everyone, even out of turn', () => {
    const { guestId, host, guest, say, teamOf } = match(false);
    say(guestId, 1);
    for (const socket of [host, guest]) {
      expect(socket.phrases()).toHaveLength(1);
      expect(socket.phrases()[0].text).toBe(PHRASES[1]);
      expect(teamOf(socket.phrases()[0].unitId)).toBe(1);
    }
  });

  it('lets each player say one every three seconds', () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { hostId, guestId, host, say } = match(false);
    say(hostId, 0);
    say(hostId, 2);
    expect(host.phrases()).toHaveLength(1);
    say(guestId, 3); // the other player has their own limit
    expect(host.phrases()).toHaveLength(2);
    now += 3000;
    say(hostId, 2);
    expect(host.phrases()).toHaveLength(3);
  });

  it('does not reveal a ball hidden by fog', () => {
    const { guestId, host, guest, say, engine } = match(true);
    // maps are random, so say who can see whom rather than hoping the balls spawned apart
    vi.spyOn(engine.fog, 'isPointVisible').mockReturnValue(false);
    say(guestId, 0);
    expect(guest.phrases()).toHaveLength(1);
    expect(host.phrases()).toHaveLength(0);
  });
});
