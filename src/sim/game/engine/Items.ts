// Mines and crates: how they fall, trigger and are picked up, and what a weapon crate can hold.
import { distance3 } from '../../core/math';
import { stepFallingObject } from '../../physics/PhysicsStepper';
import { SHOES } from '../../physics/Shoes';
import { findSpawnPoints } from '../../voxel/SpawnValidator';
import type { MineState, UnitState, WeaponId } from '../Types';
import { SUPER_WEAPONS, WEAPONS } from '../Weapons';
import { triggerExplosion } from './Blasts';
import type { EngineCore } from './EngineCore';
import { stepAllUnits } from './Movement';

const CRATE_PICKUP_DIST = 2.2;
const CRATE_HEALTH_AMOUNT = 25;
const CRATE_DROP_HEIGHT = 18;
const CRATE_PARACHUTE_SPEED = 12;
const CRATE_RADIUS = 0.85;
export const MINE_RADIUS = 0.55;
const MINE_TRIGGER_DIST = 3.2;
export const MINE_FUSE_TIME = 1.5;
const SUPER_WEAPON_CRATE_CHANCE = 0.06;

export const CRATE_WEAPON_POOL: readonly WeaponId[] = [
  'cluster',
  'mortar',
  'homing',
  'falcon',
  'airstrike',
  'napalm_strike',
  'sniper',
  'smg',
  'battle_axe',
  'banana',
  'holy_grenade',
  'poland_rocket',
  'molotov',
  'mustard_gas',
  'sticky_clay',
  'torpedo',
  'depth_charge',
  'ram',
  'hussar',
  'babushka',
  'bison',
  'dynamite',
  'mine',
  'blowtorch',
  'drill',
  'jetpack',
  'pogo',
  'teleport',
  'girder',
  'parachute',
  'freeze',
  'low_gravity',
  'double_damage',
  'radar',
  ...SHOES,
];

/** Fog-off matches never roll radar, so existing seeds draw identical crates. */
export const CRATE_WEAPON_POOL_NO_FOG: readonly WeaponId[] = CRATE_WEAPON_POOL.filter((w) => w !== 'radar');

export function stepMines(m: EngineCore, dt: number, allowTriggerAndDetonate: boolean): boolean {
  let triggeredAny = false;
  const toDetonate: MineState[] = [];

  for (let i = m.mines.length - 1; i >= 0; i--) {
    const mine = m.mines[i];
    const fall = stepFallingObject(
      m.grid,
      mine.pos,
      mine.vel,
      MINE_RADIUS,
      m.waterLevel,
      dt,
    );
    mine.grounded = fall.grounded;

    if (fall.drowned) {
      m.events.push({ type: 'SPLASH', pos: { ...mine.pos } });
      m.mines.splice(i, 1);
      continue;
    }

    if (!mine.armed) {
      mine.armTimer = Math.max(0, mine.armTimer - dt);
      if (mine.armTimer <= 0) {
        mine.armed = true;
      }
    }

    if (!allowTriggerAndDetonate) continue;

    if (mine.armed && !mine.triggered) {
      const nearUnit = m.units.some(
        (u) => u.alive && distance3(u.pos, mine.pos) <= MINE_TRIGGER_DIST,
      );
      if (nearUnit) {
        mine.triggered = true;
        mine.fuseTimer = MINE_FUSE_TIME;
        triggeredAny = true;
        m.resolveIdleTimer = 0;
        m.events.push({
          type: 'MINE_TRIGGERED',
          mineId: mine.id,
          pos: { ...mine.pos },
        });
      }
    }

    if (mine.triggered) {
      mine.fuseTimer -= dt;
      if (mine.fuseTimer <= 0) {
        toDetonate.push(mine);
        m.mines.splice(i, 1);
      }
    }
  }

  for (const mine of toDetonate) {
    const owner = m.units.find((u) => u.id === mine.ownerId);
    const attackerTeam = owner ? owner.teamIndex : null;
    triggerExplosion(
      m,
      mine.pos,
      WEAPONS.mine.blastRadius,
      WEAPONS.mine.maxDamage,
      WEAPONS.mine.knockbackStrength,
      attackerTeam,
      'mine',
    );
  }

  return triggeredAny;
}

export function stepCrates(m: EngineCore, dt: number): void {
  for (let i = m.crates.length - 1; i >= 0; i--) {
    const crate = m.crates[i];
    if (crate.parachuting) continue;

    const fall = stepFallingObject(
      m.grid,
      crate.pos,
      crate.vel,
      CRATE_RADIUS,
      m.waterLevel,
      dt,
    );
    crate.grounded = fall.grounded;

    if (fall.drowned) {
      m.events.push({ type: 'SPLASH', pos: { ...crate.pos } });
      m.crates.splice(i, 1);
    }
  }
}

export function stepCrateDrop(m: EngineCore, dt: number): void {
  m.phaseTimer -= dt;
  let anyParachuting = false;

  for (let i = m.crates.length - 1; i >= 0; i--) {
    const crate = m.crates[i];
    if (!crate.parachuting) continue;

    crate.vel.x = 0;
    crate.vel.y = -CRATE_PARACHUTE_SPEED;
    crate.vel.z = 0;
    crate.pos.y -= CRATE_PARACHUTE_SPEED * dt;

    if (crate.pos.y < m.waterLevel) {
      m.events.push({ type: 'SPLASH', pos: { ...crate.pos } });
      m.crates.splice(i, 1);
      continue;
    }

    const surfaceY = m.grid.getSurfaceY(crate.pos.x, crate.pos.z);
    const landingCenterY = surfaceY >= 0 ? surfaceY + 1 + CRATE_RADIUS : -Infinity;

    if (
      (surfaceY >= 0 && crate.pos.y <= landingCenterY) ||
      m.grid.isSolid(crate.pos.x, crate.pos.y - CRATE_RADIUS, crate.pos.z)
    ) {
      if (surfaceY >= 0) {
        crate.pos.y = landingCenterY;
      }
      crate.vel.y = 0;
      crate.parachuting = false;
      crate.grounded = true;
    } else {
      anyParachuting = true;
    }
  }

  stepAllUnits(m, { x: 0, z: 0 }, false, dt);

  if (!anyParachuting || m.phaseTimer <= 0) {
    for (let i = m.crates.length - 1; i >= 0; i--) {
      const crate = m.crates[i];
      if (!crate.parachuting) continue;
      const surfaceY = m.grid.getSurfaceY(crate.pos.x, crate.pos.z);
      crate.parachuting = false;
      crate.vel = { x: 0, y: 0, z: 0 };
      if (surfaceY >= 0 && surfaceY + 1 >= m.waterLevel) {
        crate.pos.y = surfaceY + 1 + CRATE_RADIUS;
        crate.grounded = true;
      } else {
        m.events.push({ type: 'SPLASH', pos: { ...crate.pos } });
        m.crates.splice(i, 1);
      }
    }
    m.beginTurnIntro();
  }
}

export function checkCratePickups(m: EngineCore): void {
  for (let i = m.crates.length - 1; i >= 0; i--) {
    const crate = m.crates[i];
    if (crate.parachuting) continue;

    let collector: UnitState | null = null;
    let bestDist = CRATE_PICKUP_DIST;
    for (const unit of m.units) {
      if (!unit.alive) continue;
      const dist = distance3(unit.pos, crate.pos);
      if (dist <= bestDist) {
        bestDist = dist;
        collector = unit;
      }
    }

    if (!collector) continue;

    m.crates.splice(i, 1);
    m.stats.cratesCollected++;

    if (crate.kind === 'health') {
      collector.hp = Math.min(collector.maxHp, collector.hp + CRATE_HEALTH_AMOUNT);
      collector.poisoned = false;
    } else if (crate.weaponId) {
      const team = m.teams[collector.teamIndex];
      if (team && Number.isFinite(team.ammo[crate.weaponId])) {
        team.ammo[crate.weaponId] += 1;
      }
    }

    m.events.push({
      type: 'CRATE_COLLECTED',
      unitId: collector.id,
      pos: { ...crate.pos },
      kind: crate.kind,
      weaponId: crate.weaponId,
    });
    m.emitQuip(collector, 'crate');
  }
}

export function spawnParachuteCrate(m: EngineCore): boolean {
  let spots = findSpawnPoints(m.grid, m.grid.strip ? 24 : 1, m.waterLevel, m.rng);
  if (spots.length === 0) return false;
  if (m.grid.strip) {
    // Open sky only: nothing solid above the landing spot. Else drop on the highest column.
    const g = m.grid;
    const open = spots.filter((s) => g.getSurfaceY(Math.floor(s.x), g.planeZ) === Math.floor(s.y) - 1);
    if (open.length > 0) spots = open;
    else {
      const row = Math.floor(g.planeZ) * g.sizeX;
      let bestX = 0;
      let bestY = -Infinity;
      for (let x = 0; x < g.sizeX; x++) {
        const y = g.getSurfaceY(x, g.planeZ);
        if (!g.structureColumns?.[row + x] && y > bestY) [bestX, bestY] = [x, y];
      }
      spots = [{ x: bestX + 0.5, y: g.getSurfaceY(bestX, g.planeZ) + 1, z: g.planeZ }];
    }
  }
  const sp = spots[0];
  let dropY = sp.y + CRATE_DROP_HEIGHT;
  if (m.roofed) {
    // lowered from the roof, however near it is
    dropY = sp.y + CRATE_RADIUS;
    while (dropY < sp.y + CRATE_DROP_HEIGHT && !m.grid.isSolid(sp.x, dropY + 2, sp.z)) dropY++;
  }

  const isHealth = m.gunGame || m.rng() < 0.5; // a weapon crate would break the ladder
  let weaponId: WeaponId | undefined;
  if (!isHealth) {
    const superMode = m.config.superWeapons ?? 'crates';
    const pool = crateWeaponPool(m);
    const supers = m.usable(SUPER_WEAPONS);
    weaponId =
      superMode !== 'off' && m.rng() < SUPER_WEAPON_CRATE_CHANCE
        ? supers[Math.floor(m.rng() * supers.length)]
        : pool[Math.floor(m.rng() * pool.length)];
  }

  m.crates.push({
    id: m.nextId('crate'),
    kind: isHealth ? 'health' : 'weapon',
    weaponId,
    pos: { x: sp.x, y: dropY, z: sp.z },
    vel: { x: 0, y: -CRATE_PARACHUTE_SPEED, z: 0 },
    parachuting: true,
    grounded: false,
  });

  return true;
}

/** What a weapon crate can hold in this match. */
export function crateWeaponPool(m: EngineCore): WeaponId[] {
  const pool = m.config.fogOfWar ? CRATE_WEAPON_POOL : CRATE_WEAPON_POOL_NO_FOG;
  return m.usable(pool.filter((w) => w !== 'ice_shoes' || m.hasIce));
}
