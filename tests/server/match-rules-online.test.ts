import { describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import { GameRoom } from '../../server/GameRoom';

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
