// Projectiles in flight: how one is launched, flies, sticks, guides itself and goes off.
import { clamp, distance3, getAimDirection, normalize3, rotateDirectionToward } from '../../core/math';
import { stepFallingObject, stepProjectile, TORPEDO_SPEED } from '../../physics/PhysicsStepper';
import { holdOnPlane } from '../../voxel/StripPlane';
import { GAS_CLOUD_RADIUS } from '../HazardSystem';
import { UNIT_COLLISION_RADIUS, type ProjectileState, type UnitState, type Vec3 } from '../Types';
import { SKIPPING_WEAPONS, WEAPONS } from '../Weapons';
import { revealExplosionToTeams, triggerExplosion } from './Blasts';
import type { EngineCore } from './EngineCore';
import { LOW_GRAVITY_SCALE } from './Movement';

export const DYNAMITE_RADIUS = 0.45;
const CLUSTER_BOMBLET_COUNT = 5;
const CLUSTER_BOMBLET_RADIUS = 2.6;
const CLUSTER_BOMBLET_DAMAGE = 20;
const CLUSTER_BOMBLET_KNOCKBACK = 18;
export const DEFAULT_SAFETY_FUSE = 12.0;
/** Seconds a Depth Charge let go under water waits on the bottom, as long as its retreat. */
const DEPTH_CHARGE_WAIT = WEAPONS.depth_charge.retreatSeconds;
const MORTAR_SHRAPNEL_COUNT = 4;
const MORTAR_SHRAPNEL_RADIUS = 2.4;
const MORTAR_SHRAPNEL_DAMAGE = 18;
const MORTAR_SHRAPNEL_KNOCKBACK = 15;
const BANANA_MINI_COUNT = 6;
const BANANA_MINI_RADIUS = 3.8;
const BANANA_MINI_DAMAGE = 40;
const BANANA_MINI_KNOCKBACK = 26;
const HOLY_CHOIR_DURATION = 1.4;
export const HOMING_CLIMB_SECONDS = 0.35;
/** Projectiles spawn this far along the aim from the aim origin, which sits this high above the unit. */
export const MUZZLE_OFFSET = 1.3;
export const AIM_ORIGIN_HEIGHT = 0.35;
const HOMING_MAX_STEER_SECONDS = 3.5;
const HOMING_TURN_RATE = 4.5;
const HOMING_PROXIMITY_DETONATE = 1.4;
const POLAND_CLIMB_SECONDS = 1.1;
const POLAND_DIVE_SPEED = 52;
const STICKY_SURFACE_OFFSET = 0.28;
const MOLOTOV_EMBER_COUNT = 12;
const NAPALM_EMBER_COUNT = 6;
export const METEOR_BLAST_RADIUS = 4.5;
export const METEOR_DAMAGE = 45;
export const METEOR_KNOCKBACK = 24;
const METEOR_EMBER_COUNT = 2;

/** The one way a projectile enters the match. Side View pins it to the plane from its spawn tick. */
export function addProjectile(m: EngineCore, p: ProjectileState): void {
  holdOnPlane(m.grid, p.pos, p.vel);
  m.projectiles.push(p);
}

export function stepProjectiles(m: EngineCore, dt: number): void {
  if (m.projectiles.length === 0) return;

  const remaining: ProjectileState[] = [];
  const newlySpawned: ProjectileState[] = [];

  for (const proj of m.projectiles) {
    if (proj.isStickyClay && proj.stuck) {
      if (
        proj.stuckVoxel &&
        !m.grid.isSolid(proj.stuckVoxel.x, proj.stuckVoxel.y, proj.stuckVoxel.z)
      ) {
        proj.stuck = false;
        proj.stuckVoxel = undefined;
      } else {
        proj.age += dt;
        proj.fuse -= dt;
        if (proj.fuse <= 0) {
          detonateProjectile(m, proj, newlySpawned);
          continue;
        }
        remaining.push(proj);
        continue;
      }
    }

    if (proj.weaponId === 'dynamite') {
      proj.age += dt;
      proj.fuse -= dt;
      const fall = stepFallingObject(
        m.grid,
        proj.pos,
        proj.vel,
        DYNAMITE_RADIUS,
        m.waterLevel,
        dt,
      );
      if (fall.drowned) {
        m.events.push({ type: 'SPLASH', pos: { ...proj.pos } });
        continue;
      }
      if (proj.fuse <= 0) {
        detonateProjectile(m, proj, newlySpawned);
        continue;
      }
      remaining.push(proj);
      continue;
    }

    // Homing Missile active guidance
    if (proj.weaponId === 'homing' && proj.homingTarget && proj.age >= HOMING_CLIMB_SECONDS) {
      proj.homingElapsed = (proj.homingElapsed ?? 0) + dt;
      if (proj.homingElapsed <= HOMING_MAX_STEER_SECONDS) {
        if (distance3(proj.pos, proj.homingTarget) <= HOMING_PROXIMITY_DETONATE) {
          detonateProjectile(m, proj, newlySpawned);
          continue;
        }
        const toTarget = normalize3({
          x: proj.homingTarget.x - proj.pos.x,
          y: proj.homingTarget.y - proj.pos.y,
          z: proj.homingTarget.z - proj.pos.z,
        });
        const curSpeed = Math.max(24, Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z));
        const curDir = normalize3(proj.vel);
        const nextDir = rotateDirectionToward(curDir, toTarget, HOMING_TURN_RATE * dt);
        proj.vel.x = nextDir.x * curSpeed;
        proj.vel.y = nextDir.y * curSpeed;
        proj.vel.z = nextDir.z * curSpeed;
        proj.gravityScale = 0.08;
      } else {
        proj.gravityScale = m.lowGravityActive ? LOW_GRAVITY_SCALE : 1;
      }
    }

    // Poland Space Rocket corkscrew climb -> apex sputter -> nose-dive
    if (proj.weaponId === 'poland_rocket' && proj.polandPhase === 'climb') {
      if (proj.age >= POLAND_CLIMB_SECONDS) {
        proj.polandPhase = 'dive';
        m.events.push({
          type: 'POLAND_ROCKET_APEX',
          pos: { ...proj.pos },
          ownerId: proj.ownerId,
        });
        const owner = m.units.find((u) => u.id === proj.ownerId);
        const ownerTeam = owner ? m.teams[owner.teamIndex] : undefined;
        m.events.push({
          type: 'SPEECH',
          unitId: proj.ownerId,
          text: 'oh kurwa...',
          teamColor: ownerTeam ? ownerTeam.color : '#ffffff',
        });
        if (proj.polandTarget) {
          const sy = m.grid.getSurfaceY(proj.polandTarget.x, proj.polandTarget.z);
          const aimTarget: Vec3 = {
            x: proj.polandTarget.x,
            y: sy >= 0 ? sy + 1 : m.waterLevel,
            z: proj.polandTarget.z,
          };
          const diveDir = normalize3({
            x: aimTarget.x - proj.pos.x,
            y: aimTarget.y - proj.pos.y,
            z: aimTarget.z - proj.pos.z,
          });
          proj.vel.x = diveDir.x * POLAND_DIVE_SPEED;
          proj.vel.y = diveDir.y * POLAND_DIVE_SPEED;
          proj.vel.z = diveDir.z * POLAND_DIVE_SPEED;
        }
        proj.gravityScale = 0.25;
      } else {
        proj.gravityScale = 0;
        proj.polandSpinPhase = (proj.polandSpinPhase ?? 0) + dt * 16;
        proj.vel.x = Math.cos(proj.polandSpinPhase) * 3.5;
        proj.vel.y = 26;
        proj.vel.z = Math.sin(proj.polandSpinPhase) * 3.5;
      }
    }

    const skips = proj.skips;
    const dry = proj.pos.y >= m.waterLevel;
    const res = stepProjectile(m.grid, m.units, proj, m.wind, m.waterLevel, dt);
    if (proj.skips !== skips) {
      m.events.push({ type: 'SPLASH', pos: { x: proj.pos.x, y: m.waterLevel, z: proj.pos.z }, skip: proj.skips });
    } else if (dry && !res.drowned && proj.pos.y < m.waterLevel) {
      m.events.push({ type: 'SPLASH', pos: { ...proj.pos, y: m.waterLevel } }); // a Torpedo or Depth Charge goes on down
    }
    if (res.hit || res.bounced || res.drowned || proj.rolling) m.shotLanded = true;
    if (res.bounced) {
      m.events.push({ type: 'BOUNCE', pos: { ...proj.pos } });
    }
    if (res.drowned) {
      m.events.push({ type: 'SPLASH', pos: { ...proj.pos } });
      continue;
    }

    // Post-step proximity detonate for actively homing missile
    if (
      proj.weaponId === 'homing' &&
      proj.homingTarget &&
      proj.age >= HOMING_CLIMB_SECONDS &&
      (proj.homingElapsed ?? 0) <= HOMING_MAX_STEER_SECONDS &&
      distance3(proj.pos, proj.homingTarget) <= HOMING_PROXIMITY_DETONATE
    ) {
      detonateProjectile(m, proj, newlySpawned);
      continue;
    }

    if (proj.isStickyClay) {
      if (res.hit && res.hitUnitId) {
        detonateProjectile(m, proj, newlySpawned);
        continue;
      }
      if (res.hit && res.hitPoint) {
        const n = res.normal ?? { x: 0, y: 1, z: 0 };
        proj.pos = {
          x: res.hitPoint.x + n.x * STICKY_SURFACE_OFFSET,
          y: res.hitPoint.y + n.y * STICKY_SURFACE_OFFSET,
          z: res.hitPoint.z + n.z * STICKY_SURFACE_OFFSET,
        };
        proj.vel = { x: 0, y: 0, z: 0 };
        proj.stuck = true;
        proj.stuckVoxel = res.hitVoxel ? { ...res.hitVoxel } : undefined;
        m.events.push({ type: 'STICKY_ATTACH', pos: { ...proj.pos } });
        if (proj.fuse <= 0) {
          detonateProjectile(m, proj, newlySpawned);
          continue;
        }
        remaining.push(proj);
        continue;
      }
      if (proj.fuse <= 0) {
        detonateProjectile(m, proj, newlySpawned);
        continue;
      }
      remaining.push(proj);
      continue;
    }

    if (proj.bounces) {
      // Timed bouncing explosives (grenade, cluster, banana, holy grenade) wait for fuse; deflect gently off units
      if (res.hit) {
        proj.vel.x *= -0.35;
        proj.vel.z *= -0.35;
        proj.vel.y = Math.max(2, Math.abs(proj.vel.y) * 0.25);

        // Nudge projectile clear of the hit unit's capsule surface to prevent consecutive-tick BOUNCE spam
        if (res.hitUnitId) {
          const hitUnit = m.units.find((u) => u.id === res.hitUnitId);
          if (hitUnit) {
            const dx = proj.pos.x - hitUnit.pos.x;
            const dz = proj.pos.z - hitUnit.pos.z;
            const hDist = Math.hypot(dx, dz);
            if (hDist > 1e-4) {
              const nx = dx / hDist;
              const nz = dz / hDist;
              proj.pos.x += nx * 0.14;
              proj.pos.z += nz * 0.14;
            } else {
              proj.pos.y += 0.14;
            }
          }
        }

        m.events.push({ type: 'BOUNCE', pos: { ...proj.pos } });
      }

      if (proj.isHolyGrenade && !proj.holySinging) {
        const speed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z);
        const settled =
          speed < 1.2 && m.grid.isSolid(proj.pos.x, proj.pos.y - 0.5, proj.pos.z);
        if (settled || proj.fuse <= HOLY_CHOIR_DURATION) {
          proj.holySinging = true;
          proj.fuse = HOLY_CHOIR_DURATION;
          m.events.push({ type: 'HOLY_CHOIR', pos: { ...proj.pos } });
          m.resolveIdleTimer = 0;
        }
      }

      if (proj.fuse <= 0) {
        detonateProjectile(m, proj, newlySpawned);
        continue;
      }
    } else if (proj.weaponId === 'depth_charge' && proj.gravityScale === 0 && proj.age < DEPTH_CHARGE_WAIT && res.hit && !res.hitUnitId) {
      // let go by a ball at the bottom: it lies there until that ball has had time to get away
    } else if (res.hit || proj.fuse <= 0) {
      detonateProjectile(m, proj, newlySpawned);
      continue;
    }

    remaining.push(proj);
  }

  m.projectiles = remaining;
  // Side View: the hold keeps each fragment's 3D x speed, so a full-circle split fans along the strip.
  for (const p of newlySpawned) addProjectile(m, p);
}

export function detonateProjectile(m: EngineCore, proj: ProjectileState, newlySpawned: ProjectileState[]): void {
  m.shotLanded = true;
  const owner = m.units.find((u) => u.id === proj.ownerId);
  const attackerTeam =
    proj.ownerTeamIndex !== undefined ? proj.ownerTeamIndex : owner ? owner.teamIndex : null;
  const ownerTeamIndex = attackerTeam ?? -1;

  if (proj.isMolotov) {
    m.events.push({
      type: 'FIRE_SHATTER',
      pos: { ...proj.pos },
      count: MOLOTOV_EMBER_COUNT,
    });
    m.hazards.spawnFireBurst(proj.pos, MOLOTOV_EMBER_COUNT, ownerTeamIndex, m.rng, m.grid);
    triggerExplosion(m, proj.pos, 1.8, 10, 10, attackerTeam, 'molotov');
    return;
  }

  if (proj.isNapalmCanister) {
    m.events.push({
      type: 'FIRE_SHATTER',
      pos: { ...proj.pos },
      count: NAPALM_EMBER_COUNT,
    });
    m.hazards.spawnFireBurst(proj.pos, NAPALM_EMBER_COUNT, ownerTeamIndex, m.rng, m.grid);
    triggerExplosion(m, proj.pos, 2.0, 12, 10, attackerTeam, 'napalm_strike');
    return;
  }

  if (proj.isMeteor) {
    triggerExplosion(
      m,
      proj.pos,
      METEOR_BLAST_RADIUS,
      METEOR_DAMAGE,
      METEOR_KNOCKBACK,
      attackerTeam,
      'meteor_barrage',
    );
    m.hazards.spawnFireBurst(proj.pos, METEOR_EMBER_COUNT, ownerTeamIndex, m.rng, m.grid);
    return;
  }

  if (proj.isMustardGas) {
    m.events.push({
      type: 'GAS_RELEASE',
      pos: { ...proj.pos },
      radius: GAS_CLOUD_RADIUS,
    });
    m.hazards.spawnGasCloud(proj.pos, ownerTeamIndex);
    revealExplosionToTeams(m, proj.pos, GAS_CLOUD_RADIUS, attackerTeam);
    m.resolveIdleTimer = 0;
    return;
  }

  const knockback = proj.knockbackStrength ?? WEAPONS[proj.weaponId].knockbackStrength;

  triggerExplosion(
    m,
    proj.pos,
    proj.blastRadius,
    proj.maxDamage,
    knockback,
    attackerTeam,
    proj.isTurretShell ? 'fort_turret' : proj.weaponId,
  );

  if (proj.isClusterParent) {
    const baseAngle = m.rng() * Math.PI * 2;
    for (let i = 0; i < CLUSTER_BOMBLET_COUNT; i++) {
      const azimuth =
        baseAngle + (i * Math.PI * 2) / CLUSTER_BOMBLET_COUNT + (m.rng() - 0.5) * 0.25;
      const pitchDeg = 50 + m.rng() * 25;
      const pitch = (pitchDeg * Math.PI) / 180;
      const speed = 11 + m.rng() * 4;
      const cosP = Math.cos(pitch);

      newlySpawned.push({
        id: m.nextId('bomblet'),
        weaponId: 'cluster',
        ownerId: proj.ownerId,
        pos: { x: proj.pos.x, y: proj.pos.y + 0.8, z: proj.pos.z },
        vel: {
          x: Math.cos(azimuth) * cosP * speed,
          y: Math.sin(pitch) * speed,
          z: Math.sin(azimuth) * cosP * speed,
        },
        fuse: DEFAULT_SAFETY_FUSE,
        age: 0,
        bounces: false,
        bounceRestitution: 0,
        windFactor: 0,
        blastRadius: CLUSTER_BOMBLET_RADIUS,
        maxDamage: CLUSTER_BOMBLET_DAMAGE,
        knockbackStrength: CLUSTER_BOMBLET_KNOCKBACK,
        isBomblet: true,
      });
    }
    m.resolveIdleTimer = 0;
  }

  if (proj.isMortarParent) {
    const baseAngle = m.rng() * Math.PI * 2;
    for (let i = 0; i < MORTAR_SHRAPNEL_COUNT; i++) {
      const azimuth =
        baseAngle + (i * Math.PI * 2) / MORTAR_SHRAPNEL_COUNT + (m.rng() - 0.5) * 0.2;
      const pitchDeg = 55 + m.rng() * 17;
      const pitch = (pitchDeg * Math.PI) / 180;
      const speed = 10 + m.rng() * 4;
      const cosP = Math.cos(pitch);

      newlySpawned.push({
        id: m.nextId('shrapnel'),
        weaponId: 'mortar',
        ownerId: proj.ownerId,
        pos: { x: proj.pos.x, y: proj.pos.y + 0.8, z: proj.pos.z },
        vel: {
          x: Math.cos(azimuth) * cosP * speed,
          y: Math.sin(pitch) * speed,
          z: Math.sin(azimuth) * cosP * speed,
        },
        fuse: DEFAULT_SAFETY_FUSE,
        age: 0,
        bounces: false,
        bounceRestitution: 0,
        windFactor: 0,
        blastRadius: MORTAR_SHRAPNEL_RADIUS,
        maxDamage: MORTAR_SHRAPNEL_DAMAGE,
        knockbackStrength: MORTAR_SHRAPNEL_KNOCKBACK,
        isBomblet: true,
      });
    }
    m.resolveIdleTimer = 0;
  }

  if (proj.isBananaParent) {
    const baseAngle = m.rng() * Math.PI * 2;
    for (let i = 0; i < BANANA_MINI_COUNT; i++) {
      const azimuth =
        baseAngle + (i * Math.PI * 2) / BANANA_MINI_COUNT + (m.rng() - 0.5) * 0.2;
      const pitchDeg = 48 + m.rng() * 22;
      const pitch = (pitchDeg * Math.PI) / 180;
      const speed = 11 + m.rng() * 5;
      const cosP = Math.cos(pitch);

      newlySpawned.push({
        id: m.nextId('minibanana'),
        weaponId: 'banana',
        ownerId: proj.ownerId,
        pos: { x: proj.pos.x, y: proj.pos.y + 0.8, z: proj.pos.z },
        vel: {
          x: Math.cos(azimuth) * cosP * speed,
          y: Math.sin(pitch) * speed,
          z: Math.sin(azimuth) * cosP * speed,
        },
        fuse: 0.6 + i * 0.14,
        age: 0,
        bounces: true,
        bounceRestitution: 0.78,
        windFactor: 0,
        blastRadius: BANANA_MINI_RADIUS,
        maxDamage: BANANA_MINI_DAMAGE,
        knockbackStrength: BANANA_MINI_KNOCKBACK,
        isBomblet: true,
      });
    }
    m.resolveIdleTimer = 0;
  }
}

export function releaseChargedWeapon(m: EngineCore, active: UnitState): void {
  const team = m.teams[m.activeTeamIndex];
  const weaponId = m.selectedWeapon;
  const def = WEAPONS[weaponId];
  if (!team || team.ammo[weaponId] <= 0) {
    m.isCharging = false;
    m.chargeRatio = 0;
    return;
  }

  if (Number.isFinite(team.ammo[weaponId])) {
    team.ammo[weaponId]--;
  }
  if (def.chargeable) active.lastShotPower = clamp(m.chargeRatio, 0, 1);

  if (weaponId === 'poland_rocket') {
    const dist = def.minSpeed + (def.maxSpeed - def.minSpeed) * clamp(m.chargeRatio, 0, 1);
    const wobbleX = (m.rng() * 2 - 1) * 3;
    const wobbleZ = (m.rng() * 2 - 1) * 3;
    const targetX = clamp(
      active.pos.x + Math.sin(active.aimYaw) * dist + wobbleX,
      4,
      m.grid.sizeX - 5,
    );
    const targetZ = clamp(
      active.pos.z + Math.cos(active.aimYaw) * dist + wobbleZ,
      4,
      m.grid.sizeZ - 5,
    );
    const surfaceY = m.grid.getSurfaceY(targetX, targetZ);
    const targetY = surfaceY >= 0 ? surfaceY + 1 : m.waterLevel;
    const spawnPos: Vec3 = {
      x: active.pos.x,
      y: active.pos.y + 1.2,
      z: active.pos.z,
    };

    addProjectile(m, {
      id: m.nextId('proj'),
      weaponId,
      ownerId: active.id,
      pos: spawnPos,
      vel: { x: 0, y: 26, z: 0 },
      fuse: DEFAULT_SAFETY_FUSE,
      age: 0,
      bounces: false,
      bounceRestitution: 0,
      windFactor: 0,
      blastRadius: def.blastRadius,
      maxDamage: def.maxDamage,
      knockbackStrength: def.knockbackStrength,
      polandPhase: 'climb',
      polandTarget: { x: targetX, y: targetY, z: targetZ },
      polandSpinPhase: 0,
      gravityScale: 0,
      skips: 0,
    });

    m.isCharging = false;
    m.chargeRatio = 0;
    m.stats.shotsFired++;
    m.events.push({
      type: 'WEAPON_FIRED',
      unitId: active.id,
      weaponId,
      pos: { ...spawnPos },
    });
    m.events.push({
      type: 'SPEECH',
      unitId: active.id,
      text: 'POLAN CAN INTO SPACE?!',
      teamColor: team.color,
    });
    m.enterResolving();
    return;
  }

  const aimDir = getAimDirection(active.aimYaw, active.aimPitch);
  const under = m.isActiveUnderWater();
  const dropped = under && weaponId === 'depth_charge';
  const speed = dropped ? 0 : under ? TORPEDO_SPEED : def.minSpeed + (def.maxSpeed - def.minSpeed) * clamp(m.chargeRatio, 0, 1);

  const baseOrigin: Vec3 = {
    x: active.pos.x,
    y: active.pos.y + AIM_ORIGIN_HEIGHT,
    z: active.pos.z,
  };
  const offsetOrigin: Vec3 = dropped
    ? { ...active.pos, y: active.pos.y - UNIT_COLLISION_RADIUS - 0.4 }
    : {
        x: baseOrigin.x + aimDir.x * MUZZLE_OFFSET,
        y: baseOrigin.y + aimDir.y * MUZZLE_OFFSET,
        z: baseOrigin.z + aimDir.z * MUZZLE_OFFSET,
      };
  if (under) {
    // the tube stays in the water
    baseOrigin.y = Math.min(baseOrigin.y, m.waterLevel - 0.4);
    offsetOrigin.y = Math.min(offsetOrigin.y, m.waterLevel - 0.4);
  }
  const spawnPos = m.grid.isSolid(offsetOrigin.x, offsetOrigin.y, offsetOrigin.z)
    ? baseOrigin
    : offsetOrigin;

  const isHoly = weaponId === 'holy_grenade';
  const fuse = isHoly ? def.defaultFuse : def.hasFuse ? m.fuseSeconds : DEFAULT_SAFETY_FUSE;
  const homingTarget =
    weaponId === 'homing' && m.homingTarget ? { ...m.homingTarget } : undefined;
  if (weaponId === 'homing') {
    m.homingTarget = null;
  }

  addProjectile(m, {
    id: m.nextId('proj'),
    weaponId,
    ownerId: active.id,
    pos: spawnPos,
    vel: {
      x: aimDir.x * speed,
      y: aimDir.y * speed,
      z: aimDir.z * speed,
    },
    fuse,
    age: 0,
    bounces: def.bounces,
    bounceRestitution: def.bounceRestitution,
    skips: SKIPPING_WEAPONS.has(weaponId) ? 0 : undefined,
    windFactor: def.windFactor,
    blastRadius: def.blastRadius,
    maxDamage: def.maxDamage,
    knockbackStrength: def.knockbackStrength,
    isClusterParent: weaponId === 'cluster',
    isMortarParent: weaponId === 'mortar',
    isBananaParent: weaponId === 'banana',
    isHolyGrenade: isHoly || undefined,
    holySinging: isHoly ? false : undefined,
    homingTarget,
    homingElapsed: weaponId === 'homing' ? 0 : undefined,
    gravityScale: under ? 0 : m.lowGravityActive ? LOW_GRAVITY_SCALE : undefined,
    isMolotov: weaponId === 'molotov' || undefined,
    isMustardGas: weaponId === 'mustard_gas' || undefined,
    isStickyClay: weaponId === 'sticky_clay' || undefined,
  });

  m.isCharging = false;
  m.chargeRatio = 0;
  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId,
    pos: { ...spawnPos },
  });
  m.emitQuip(active, 'fire');
  if (weaponId === 'depth_charge') m.enterRetreat(m.attackRetreatSeconds()); // it sinks for a while
  else m.enterResolving();
}
