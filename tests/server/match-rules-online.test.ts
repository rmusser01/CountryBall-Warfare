import { describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import { GameRoom } from '../../server/GameRoom';
import { parseClientMessage, parseServerMessage } from '../../src/net/Protocol';

const socket = () => ({ readyState: 1, send() {}, close() {} }) as unknown as WebSocket;

describe('match rules online', () => {
  it('are set by the host and used by the match', () => {
    const room = new GameRoom({ roomCode: 'RUL39B' });
    const hostId = room.addHostPlayer(socket(), 'Host');
    const joined = room.joinPlayer(socket(), 'Guest');
    if (!joined.ok) throw new Error('join failed');
    // a guest cannot change them
    room.handleMessage(joined.playerId, { type: 'update_room_config', startHp: 25 });
    room.handleMessage(hostId, { type: 'update_room_config', startHp: 200, ammo: { bazooka: 2 } });
    room.handleMessage(joined.playerId, { type: 'set_ready', ready: true });
    room.handleMessage(hostId, { type: 'start_match' });
    const engine = (room as unknown as {
      engine: { units: Array<{ hp: number }>; teams: Array<{ ammo: { bazooka: number } }> };
    }).engine;
    expect(engine.units.every((u) => u.hp === 200)).toBe(true);
    expect(engine.teams.map((t) => t.ammo.bazooka)).toEqual([2, 2]);
  });
});

describe('gun game online', () => {
  it('refuses a switch that is not on or off', () => {
    const send = (gunGame: unknown) =>
      parseClientMessage(JSON.stringify({ type: 'update_room_config', gunGame }));
    expect(send('yes').ok).toBe(false);
    const ok = send(true);
    expect(ok.ok && ok.msg).toMatchObject({ gunGame: true });
  });

  it('starts on the ladder and tells every player each team its step, fog or not', () => {
    const room = new GameRoom({ roomCode: 'RUL39B' });
    const sent: string[] = [];
    const recording = { readyState: 1, send: (m: string) => sent.push(m), close() {} } as unknown as WebSocket;
    const hostId = room.addHostPlayer(socket(), 'Host');
    const joined = room.joinPlayer(recording, 'Guest');
    if (!joined.ok) throw new Error('join failed');
    room.handleMessage(hostId, { type: 'update_room_config', gunGame: true, startHp: 50, fogOfWar: true });
    room.handleMessage(joined.playerId, { type: 'set_ready', ready: true });
    room.handleMessage(hostId, { type: 'start_match' });
    const snapshots = sent.flatMap((raw) => {
      const parsed = parseServerMessage(raw);
      expect(parsed.ok).toBe(true);
      return parsed.ok && 'snapshot' in parsed.msg && parsed.msg.snapshot ? [parsed.msg.snapshot] : [];
    });
    expect(snapshots.length).toBeGreaterThan(0);
    expect(snapshots.at(-1)!.teams.map((t) => t.gunStep)).toEqual([0, 0]);
  });
});

describe('gun game online, forts', () => {
  it('is switched off, with the usual health back, when the host picks Forts', () => {
    const room = new GameRoom({ roomCode: 'RUL39B' });
    const hostId = room.addHostPlayer(socket(), 'Host');
    room.handleMessage(hostId, { type: 'update_room_config', gunGame: true, startHp: 50 });
    room.handleMessage(hostId, { type: 'update_room_config', gameMode: 'forts', mapSize: 'medium' });
    const { configSummary } = room as unknown as { configSummary: { gunGame: boolean; startHp: number } };
    expect(configSummary).toMatchObject({ gunGame: false, startHp: 100 });
  });
});
