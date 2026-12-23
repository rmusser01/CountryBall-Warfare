import type { MatchEngine } from '../game/MatchEngine';
import type { UnitState } from '../game/Types';

/** Each view made here, mapped to the real match behind it. */
const realEngineOf = new WeakMap<MatchEngine, MatchEngine>();

/**
 * The match as a player on `teamIndex` could see it. With fog off it is the match itself.
 * With fog on: own units and enemies in vision are the real objects; remembered enemies are
 * copies at their last-seen spot (still, never frozen or poisoned); never-seen enemies are left
 * out; mines and crates appear only where the team has vision. Writes go to the real match.
 */
export function cpuViewOf(engine: MatchEngine, teamIndex: number): MatchEngine {
  const fog = engine.fog;
  if (!fog.enabled || realEngineOf.has(engine)) return engine;

  const remembered = new Map(
    fog.getLastKnownEnemyPositions(teamIndex, engine.units).map((m) => [m.unitId, m.pos]),
  );
  const units: UnitState[] = [];
  for (const u of engine.units) {
    if (fog.isUnitVisibleToTeam(teamIndex, u)) {
      units.push(u);
      continue;
    }
    const pos = remembered.get(u.id);
    if (pos) units.push({ ...u, pos, vel: { x: 0, y: 0, z: 0 }, frozen: false, poisoned: false });
  }
  const mines = engine.mines.filter((m) => fog.isPointVisible(teamIndex, m.pos));
  const crates = engine.crates.filter((c) => fog.isPointVisible(teamIndex, c.pos));

  const view = new Proxy(engine, {
    get(t, p, receiver) {
      if (p === 'units') return units;
      if (p === 'mines') return mines;
      if (p === 'crates') return crates;
      return Reflect.get(t, p, receiver);
    },
  });
  realEngineOf.set(view, engine);
  return view;
}

/** The real match behind a view from `cpuViewOf`, or the argument itself. */
export function engineOf(view: MatchEngine): MatchEngine {
  return realEngineOf.get(view) ?? view;
}
