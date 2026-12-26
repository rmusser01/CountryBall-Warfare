/** Plays a seeded match headless and hashes everything that happened in it. */
import { createHash } from 'node:crypto';
import { LocalMatchSession } from '../../src/net/MatchSession';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  FIXED_DT,
  type MatchConfig,
  type PlayerInput,
  type TeamConfig,
  type TurnPhase,
  type Vec3,
  type WeaponId,
} from '../../src/sim/game/Types';

const MATCH_STEPS = 21_600;
const TOOL_STEPS = 1_500;

export function recordCpuMatch(cfg: MatchConfig): { hash: string; phase: TurnPhase } {
  const engine = new MatchEngine(cfg);
  const session = new LocalMatchSession(engine);
  const hash = createHash('sha256');

  for (let i = 0; i < MATCH_STEPS && engine.phase !== 'MATCH_OVER'; i++) {
    const events = session.step(FIXED_DT, null);
    if (events.length) hash.update(JSON.stringify(events));
    if (i % 30 === 0) {
      const { phase, units, projectiles, mines, crates, wind, waterLevel } = engine;
      hash.update(JSON.stringify([phase, units, projectiles, mines, crates, wind, waterLevel]));
    }
  }
  hash.update(engine.grid.rawData());
  return { hash: hash.digest('hex'), phase: engine.phase };
}

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };

/** These only work on an enemy that is right there. */
const CLOSE_RANGE: readonly WeaponId[] = [
  'bat', 'uppercut', 'poke', 'battle_axe', 'dynamite', 'mine', 'smg', 'shotgun', 'blowtorch',
];

const team = (name: string, color: string, nations: string[]): TeamConfig => ({
  name,
  color,
  isCpu: false,
  cpuDifficulty: 'normal',
  nations,
});

/** The weapons that are aimed at a spot rather than fired with the fire button. */
function useOnMap(engine: MatchEngine, id: WeaponId, target: Vec3): void {
  const { pos } = engine.getActiveUnit()!;
  switch (id) {
    case 'homing':
    case 'falcon':
      engine.setHomingTarget(target);
      break;
    case 'airstrike':
      engine.fireAirstrike(target, 0.4);
      break;
    case 'napalm_strike':
      engine.fireNapalmStrike(target, 0.4);
      break;
    case 'obelisk':
    case 'orbital_laser':
    case 'bomb_500kg':
      engine.fireSuperStrike(target);
      break;
    case 'teleport':
      for (let d = 3; d <= 19; d++) {
        const x = pos.x + d;
        const spot = { x, y: engine.grid.getSurfaceY(x, pos.z) + 1, z: pos.z };
        if (engine.executeTeleport(spot, { x: 0, y: 1, z: 0 })) return;
      }
      break;
    case 'girder':
      for (let d = 2; d <= 13; d++) {
        for (let up = 0; up <= 2; up++) {
          if (engine.placeSteelBridge({ x: pos.x + d, y: pos.y + up, z: pos.z }, 0, 'flat')) return;
        }
      }
      break;
  }
}

/** One turn in which a human picks the weapon, uses it, walks and jumps. */
export function recordWeapon(id: WeaponId): { hash: string; fired: boolean } {
  const engine = new MatchEngine({
    seed: 'sweep',
    preset: 'shattered_archipelago',
    biome: 'temperate',
    mapSize: 'small',
    gameMode: 'classic',
    turnSeconds: 12,
    suddenDeathRound: 0,
    suddenDeathOneHp: false,
    crateIntervalTurns: 0,
    superWeapons: 'sandbox',
    fogOfWar: id === 'radar',
    teams: [team('A', '#e63946', ['usa', 'uk']), team('B', '#3a86ff', ['poland', 'germany'])],
  });
  const hash = createHash('sha256');
  let fired = false;
  const step = (input: Partial<PlayerInput> = {}) => {
    engine.step({ ...IDLE, ...input });
    const events = engine.drainEvents();
    if (events.some((e) => e.type === 'WEAPON_FIRED' && e.weaponId === id)) fired = true;
    if (events.length) hash.update(JSON.stringify(events));
  };

  for (let i = 0; i < 600 && engine.phase !== 'ACTING'; i++) step();
  for (const t of engine.teams) t.ammo[id] = 5;
  const me = engine.getActiveUnit()!;
  const foe = engine.units.find((u) => u.teamIndex !== me.teamIndex)!;
  if (CLOSE_RANGE.includes(id)) {
    foe.pos = { x: me.pos.x + Math.sin(me.aimYaw) * 1.9, y: me.pos.y, z: me.pos.z + Math.cos(me.aimYaw) * 1.9 };
  }
  engine.selectWeapon(id);
  const turn = engine.turnCount;
  useOnMap(engine, id, { ...foe.pos });
  if (id === 'parachute') {
    me.pos.y += 14;
    me.grounded = false;
  }
  if (id === 'rope') step({ aimDeltaPitch: 0.7 });

  for (let i = 0; i < TOOL_STEPS && engine.turnCount === turn; i++) {
    step({ fireHeld: i >= 2 && i < 40, moveZ: i > 60 && i < 160 ? 1 : 0, jump: i === 100 });
    if (i % 15 === 0) {
      const { phase, units, projectiles, mines, activeTool, activeCritters } = engine;
      hash.update(JSON.stringify([phase, units, projectiles, mines, activeTool, activeCritters]));
    }
  }
  hash.update(engine.grid.rawData());
  return { hash: hash.digest('hex'), fired };
}
