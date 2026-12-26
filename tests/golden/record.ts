/** Plays a seeded match headless and hashes everything that happened in it; also what the CPU considers. */
import { createHash } from 'node:crypto';
import { CpuPlanner, type CpuCommand } from '../../src/sim/ai/CpuPlanner';
import { cpuViewOf } from '../../src/sim/ai/CpuView';
import { LocalMatchSession } from '../../src/net/MatchSession';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { isSubmerged, swims } from '../../src/sim/physics/Shoes';
import {
  FIXED_DT,
  type MatchConfig,
  type PlayerInput,
  type TeamConfig,
  type TurnPhase,
  type UnitState,
  type Vec3,
  type WeaponId,
} from '../../src/sim/game/Types';

const MATCH_STEPS = 21_600;
const TOOL_STEPS = 1_500;

export function recordCpuMatch(cfg: MatchConfig): { hash: string; phase: TurnPhase } {
  const engine = new MatchEngine(cfg);
  const session = new LocalMatchSession(engine);
  const hash = createHash('sha256');
  const sample = () => {
    const { phase, units, projectiles, mines, crates, wind, waterLevel } = engine;
    hash.update(JSON.stringify([phase, units, projectiles, mines, crates, wind, waterLevel]));
  };

  for (let i = 0; i < MATCH_STEPS && engine.phase !== 'MATCH_OVER'; i++) {
    const events = session.step(FIXED_DT, null);
    if (events.length) hash.update(JSON.stringify(events));
    if (i % 30 === 0) sample();
  }
  sample();
  hash.update(engine.grid.rawData());
  return { hash: hash.digest('hex'), phase: engine.phase };
}

const IDLE: PlayerInput = { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false };

/** These only work on an enemy that is right there, or straight ahead. */
const CLOSE_RANGE: readonly WeaponId[] = [
  'bat', 'uppercut', 'poke', 'battle_axe', 'dynamite', 'mine', 'smg', 'shotgun', 'sniper', 'blowtorch',
];

/** More presses of fire: the shotgun's second shot; the hussar's wings, then its bang. */
const PRESS_AGAIN: readonly WeaponId[] = ['shotgun', 'hussar'];

/** Used under water, so on a map with a deep sea. */
const SEA_RUNS: readonly WeaponId[] = ['scuba', 'torpedo', 'depth_charge'];

/** A spot in the open sea, this deep and clear for `run` blocks towards +x. */
function openWater(engine: MatchEngine, run: number, deep: number): Vec3 {
  const { grid, waterLevel } = engine;
  const clear = (x: number, z: number) => {
    for (let dx = 0; dx <= run; dx++) {
      for (let dy = 1; dy <= deep; dy++) if (grid.isSolid(x + dx, waterLevel - dy, z)) return false;
    }
    return true;
  };
  for (let z = 4.5; z < grid.sizeZ - 4; z++) {
    for (let x = 4.5; x + run < grid.sizeX - 4; x++) if (clear(x, z)) return { x, y: waterLevel - 3, z };
  }
  throw new Error('no open water');
}

/** Puts a ball there in diving gear. */
function dive(unit: UnitState, pos: Vec3): void {
  unit.shoes = { kind: 'scuba', turns: 3 };
  unit.pos = { ...pos };
  unit.grounded = false;
}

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

/**
 * One turn in which a human picks the weapon, aims at an enemy, uses it, walks and jumps.
 * `seen` counts the events, damage to the enemy also by its source (`UNIT_DAMAGED:bat:foe`,
 * which under water counts only while that ball is under water too), and
 * holds what no event reports: DUG (terrain changed), ROSE, ROPE_HELD, and for the
 * scuba gear SWAM (moved while under water) and SURFACED (then came back up).
 */
export function recordWeapon(id: WeaponId): { hash: string; fired: boolean; shots: number; seen: Record<string, number> } {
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
    sea: SEA_RUNS.includes(id) ? 'deep' : 'normal',
    teams: [team('A', '#e63946', ['usa', 'uk']), team('B', '#3a86ff', ['poland', 'germany'])],
  });
  const hash = createHash('sha256');
  let fired = false;
  const seen: Record<string, number> = {};
  const count = (key: string) => (seen[key] = (seen[key] ?? 0) + 1);
  let foe: UnitState | undefined;
  const step = (input: Partial<PlayerInput> = {}) => {
    engine.step({ ...IDLE, ...input });
    const events = engine.drainEvents();
    for (const e of events) {
      count(e.type);
      // The shooter's own blast must not pass for a hit.
      if (e.type === 'UNIT_DAMAGED' && foe && e.unitId === foe.id) {
        if (!SEA_RUNS.includes(id) || isSubmerged(foe, engine.waterLevel)) count(`${e.type}:${e.source}:foe`);
      }
      if (e.type === 'WEAPON_FIRED' && e.weaponId === id) fired = true;
    }
    if (events.length) hash.update(JSON.stringify(events));
  };

  for (let i = 0; i < 600 && engine.phase !== 'ACTING'; i++) step();
  for (const t of engine.teams) t.ammo[id] = 5;
  const me = engine.getActiveUnit()!;
  foe = engine.units.find((u) => u.teamIndex !== me.teamIndex)!;
  if (CLOSE_RANGE.includes(id)) {
    // Any nearer and the shotgun's own blast ends the turn before the second shot.
    const gap = id === 'shotgun' ? 4 : 1.9;
    foe.pos = { x: me.pos.x + Math.sin(me.aimYaw) * gap, y: me.pos.y, z: me.pos.z + Math.cos(me.aimYaw) * gap };
  }
  // The Torpedo runs level at a diver; the Depth Charge is let go from above one.
  if (id === 'torpedo' || id === 'depth_charge') {
    const spot = openWater(engine, 8, 13);
    dive(me, spot);
    dive(foe, id === 'torpedo' ? { ...spot, x: spot.x + 8 } : { ...spot, y: spot.y - 8 });
  }
  const sea = id === 'scuba' ? openWater(engine, 8, 13) : null;
  engine.selectWeapon(id);
  // A flat lob at the enemy lands on the island; straight ahead is mostly sea.
  // The rope aims up instead, at something to hang from.
  if (!CLOSE_RANGE.includes(id) && !SEA_RUNS.includes(id) && id !== 'rope') {
    engine.setActiveAim(Math.atan2(foe.pos.x - me.pos.x, foe.pos.z - me.pos.z), 0.2);
  }
  const ground = engine.grid.rawData().slice();
  const turn = engine.turnCount;
  useOnMap(engine, id, { ...foe.pos });
  if (id === 'parachute') {
    me.pos.y += 14;
    me.grounded = false;
  }
  if (id === 'rope') engine.setActiveAim(-0.3, 0.45); // at the hill nearby
  if (id === 'torpedo') engine.setActiveAim(Math.PI / 2, 0); // +x, where the diver is

  const startY = me.pos.y;
  const sample = () => {
    const { phase, units, projectiles, mines, activeTool, activeCritters } = engine;
    hash.update(JSON.stringify([phase, units, projectiles, mines, activeTool, activeCritters]));
  };
  for (let i = 0; i < TOOL_STEPS && engine.turnCount === turn; i++) {
    const fireHeld = (i >= 2 && i < 40) || (PRESS_AGAIN.includes(id) && ((i >= 50 && i < 52) || (i >= 70 && i < 72)));
    // Once the gear is on, the ball is put in the sea, swims along and down, then comes up.
    if (sea && i === 40) Object.assign(me, { pos: { ...sea, y: sea.y - 3 }, grounded: false });
    const reel = sea && i > 60 ? (i < 160 ? -1 : 1) : 0;
    step({ fireHeld, moveX: sea && i > 60 && i < 160 ? 1 : 0, moveZ: !sea && i > 60 && i < 160 ? 1 : 0, jump: i === 100, reel });
    if (sea && me.alive && swims(me, engine.waterLevel)) {
      if (me.pos.x > sea.x + 3) seen.SWAM = 1;
      if (seen.SWAM && me.pos.y > sea.y) seen.SURFACED = 1;
    }
    if (me.pos.y > startY + 3) seen.ROSE = 1;
    if (engine.activeTool?.kind === 'rope') seen.ROPE_HELD = 1;
    if (i % 15 === 0) sample();
  }
  sample();
  const after = engine.grid.rawData();
  if (after.some((v, i) => v !== ground[i])) seen.DUG = 1;
  hash.update(after);
  return { hash: hash.digest('hex'), fired, shots: engine.stats.shotsFired, seen };
}

/** Every field, keys sorted; JSON would write -Infinity and NaN as null and drop the sign of -0. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : Number.isFinite(v) ? v : String(v);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, (v as Record<string, unknown>)[k]]));
  });
}

export interface Considered {
  weaponId: WeaponId;
  targetUnitId: string;
}

/** What the planner keeps to itself and the recording reads: the one place to change when it moves. */
interface PlannerInsides {
  candidateQueue: Considered[];
  evaluateCandidate(view: MatchEngine, active: UnitState, cand: Considered): number;
  topTargets: { unit: UnitState; priority: number }[];
  topBuildings: { building: { id: string }; aimPoint: Vec3; priority: number; bonus: number }[];
  chosenPlan: { weaponId: WeaponId; skip: boolean; teleportTo?: Vec3 } | null;
  moveTarget: Vec3 | null;
}

/** The planner thinks for at most 20 ticks, after one for a Forts action. */
const THINK_TICKS = 25;

/**
 * Starts the computer player on this turn and hashes what it considers: its targets, every
 * candidate in order, each one's score (also those it would run out of time for), then the
 * commands it gives while thinking and the plan it settles on.
 */
export function recordThinking(engine: MatchEngine, planner = new CpuPlanner()) {
  const state = () => {
    const { phase, units, teams, mines, crates, projectiles, wind } = engine;
    return stable([phase, units, teams, mines, crates, projectiles, wind]);
  };
  const before = state();
  const ground = engine.grid.rawData().slice();
  const insides = planner as unknown as PlannerInsides;

  planner.resetForTurn(engine);
  const view = cpuViewOf(engine, engine.activeTeamIndex);
  const active = view.getActiveUnit()!;
  const queue = [...insides.candidateQueue];
  const scores = queue.map((c) => insides.evaluateCandidate(view, active, c));
  const targets = insides.topTargets.map((t) => [t.unit.id, t.priority]);
  const buildings = insides.topBuildings.map((b) => [b.building.id, b.aimPoint, b.priority, b.bonus]);

  const commands: CpuCommand[] = [];
  do commands.push(planner.tick(engine));
  while (planner.isThinking() && commands.length < THINK_TICKS);
  const plan = insides.chosenPlan;

  return {
    hash: createHash('sha256')
      .update(stable([targets, buildings, queue, scores, commands, plan, insides.moveTarget]))
      .digest('hex'),
    queue,
    scores,
    commands,
    plan,
    moveTarget: insides.moveTarget,
    untouched: state() === before && engine.grid.rawData().every((v, i) => v === ground[i]),
  };
}
