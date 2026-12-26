// Explosions and damage: blasts and their chain reactions, what a hit records, and what settles at the turn's end.
import { distance3 } from '../../core/math';
import { addPendingDamage } from '../../physics/Damage';
import { applyExplosion } from '../../physics/Explosion';
import { FORT_MAX_COLLAPSE_QUEUE, type FortDamageResult } from '../FortSystem';
import { DEATH_ANIM_SECONDS, type UnitState, type Vec3, type WeaponId } from '../Types';
import { WEAPONS } from '../Weapons';
import type { EngineCore } from './EngineCore';

const CRATE_BLAST_RADIUS = 3.0;
const CRATE_BLAST_DAMAGE = 25;
const CRATE_BLAST_KNOCKBACK = 18;
const CHAIN_REACTION_PADDING = 1.0;

interface PendingExplosion {
  pos: Vec3;
  radius: number;
  maxDamage: number;
  knockback: number;
  attackerTeamIndex: number | null;
  source: string;
}

export function triggerExplosion(
  m: EngineCore,
  center: Vec3,
  radius: number,
  maxDamage: number,
  knockback: number,
  attackerTeamIndex: number | null,
  source: string,
  remainingDamage?: Record<string, number>,
): void {
  const queue: PendingExplosion[] = [
    { pos: { ...center }, radius, maxDamage, knockback, attackerTeamIndex, source },
  ];
  // Per-unit caps (post-multiplier) apply to the primary blast only, never to chain reactions.
  let caps = remainingDamage;

  while (queue.length > 0) {
    const current = queue.shift()!;
    m.resolveIdleTimer = 0;

    const applyActiveMult =
      current.source !== 'fort_collapse' && current.source !== 'fort_turret';
    const mult = applyActiveMult ? m.damageMultiplier : 1;
    const effectiveMaxDamage = current.maxDamage > 0 ? Math.round(current.maxDamage * mult) : 0;

    const { rubble, hits } = applyExplosion(
      m.grid,
      m.units,
      current.pos,
      current.radius,
      effectiveMaxDamage,
      current.knockback,
      caps,
      {
        breaksAsUsual: WEAPONS[current.source as WeaponId]?.category === 'super',
        ...(m.fortSystem && {
          isProtectedVoxel: (x, y, z) => m.fortSystem!.isProtectedKeepVoxel(x, y, z),
          getDamageMultiplier: (u) => m.fortSystem!.getBunkerDamageMultiplier(u, m.grid),
        }),
      },
    );
    caps = undefined;

    revealExplosionToTeams(m, current.pos, current.radius, current.attackerTeamIndex);

    m.events.push({
      type: 'EXPLOSION',
      pos: { ...current.pos },
      radius: current.radius,
      maxDamage: effectiveMaxDamage,
      rubble,
    });

    for (const hit of hits) {
      const unit = m.units.find((u) => u.id === hit.unitId);
      if (!unit || hit.damage <= 0) continue;
      recordDamageOutcome(m, unit, hit.damage, current.attackerTeamIndex, current.source);
    }

    if (m.fortSystem) {
      const fortRes = m.fortSystem.onExplosion(
        current.pos,
        current.radius,
        effectiveMaxDamage,
        current.source,
        m.grid,
      );
      processFortDamageResult(m, fortRes, current.attackerTeamIndex);
    }

    collectChainReactions(m, current.pos, current.radius, current.attackerTeamIndex, queue);
  }
}

export function triggerChainReactions(
  m: EngineCore,
  center: Vec3,
  radius: number,
  attackerTeamIndex: number | null,
): void {
  const queue: PendingExplosion[] = [];
  collectChainReactions(m, center, radius, attackerTeamIndex, queue);
  for (const next of queue) {
    triggerExplosion(
      m,
      next.pos,
      next.radius,
      next.maxDamage,
      next.knockback,
      next.attackerTeamIndex,
      next.source,
    );
  }
}

export function collectChainReactions(
  m: EngineCore,
  center: Vec3,
  radius: number,
  attackerTeamIndex: number | null,
  queue: PendingExplosion[],
): void {
  const triggerRadius = radius + CHAIN_REACTION_PADDING;

  for (let i = m.mines.length - 1; i >= 0; i--) {
    const mine = m.mines[i];
    if (distance3(mine.pos, center) <= triggerRadius) {
      m.mines.splice(i, 1);
      queue.push({
        pos: { ...mine.pos },
        radius: WEAPONS.mine.blastRadius,
        maxDamage: WEAPONS.mine.maxDamage,
        knockback: WEAPONS.mine.knockbackStrength,
        attackerTeamIndex,
        source: 'mine',
      });
    }
  }

  for (let i = m.crates.length - 1; i >= 0; i--) {
    const crate = m.crates[i];
    if (distance3(crate.pos, center) <= triggerRadius) {
      m.crates.splice(i, 1);
      queue.push({
        pos: { ...crate.pos },
        radius: CRATE_BLAST_RADIUS,
        maxDamage: CRATE_BLAST_DAMAGE,
        knockback: CRATE_BLAST_KNOCKBACK,
        attackerTeamIndex,
        source: 'crate',
      });
    }
  }
}

export function revealExplosionToTeams(
  m: EngineCore,
  pos: Vec3,
  radius: number,
  attackerTeamIndex: number | null,
): void {
  if (!m.fog.enabled) return;
  const revealRadius = Math.max(12, radius * 2.2);
  if (attackerTeamIndex !== null) {
    m.fog.addTemporaryReveal(attackerTeamIndex, pos, revealRadius);
  }
  for (const team of m.teams) {
    if (team.index === attackerTeamIndex) continue;
    if (m.fog.isNearVisibleArea(team.index, pos, 16)) {
      m.fog.addTemporaryReveal(team.index, pos, Math.max(10, radius * 1.8));
    }
  }
}

export function applyDirectDamage(
  m: EngineCore,
  unit: UnitState,
  damage: number,
  attackerTeamIndex: number | null,
  source: string,
): void {
  if (!unit.alive || unit.frozen || damage <= 0) return;
  let scaledDamage =
    source !== 'fall' && source !== 'poison'
      ? Math.round(damage * m.damageMultiplier)
      : damage;
  if (m.fortSystem && source !== 'poison' && source !== 'fall') {
    const bunkerMult = m.fortSystem.getBunkerDamageMultiplier(unit, m.grid);
    if (bunkerMult !== 1) {
      scaledDamage = Math.max(1, Math.round(scaledDamage * bunkerMult));
    }
  }
  if (scaledDamage <= 0) return;
  const lost = addPendingDamage(unit, scaledDamage);
  if (lost > 0) recordDamageOutcome(m, unit, lost, attackerTeamIndex, source);
}

export function recordDamageOutcome(
  m: EngineCore,
  unit: UnitState,
  damage: number,
  attackerTeamIndex: number | null,
  source: string,
): void {
  unit.hurtTimer = 1.0;
  unit.eyeState = 'hurt';

  if (
    attackerTeamIndex !== null &&
    attackerTeamIndex >= 0 &&
    attackerTeamIndex < m.stats.totalDamageByTeam.length &&
    attackerTeamIndex !== unit.teamIndex
  ) {
    m.stats.totalDamageByTeam[attackerTeamIndex] += damage;
  }

  if (damage > m.stats.biggestSingleHit.damage) {
    m.stats.biggestSingleHit = { unitName: unit.name, damage };
  }

  if (unit.id === m.activeUnitId) {
    m.activeUnitDamagedThisTurn = true;
  }

  m.events.push({
    type: 'UNIT_DAMAGED',
    unitId: unit.id,
    pos: { ...unit.pos },
    damage,
    killed: false,
    source,
  });
  m.emitQuip(unit, 'hurt');
}

/** Takes off what the turn's hits recorded, all at once; balls that reach zero die now. */
export function settleDamage(m: EngineCore): void {
  for (const unit of m.units) {
    const pending = unit.pendingDamage;
    if (!pending) continue;
    unit.pendingDamage = 0;
    if (!unit.alive) continue;
    unit.hp = Math.max(0, unit.hp - pending);
    if (unit.hp > 0) continue;
    unit.alive = false;
    unit.frozen = false;
    unit.settled = true;
    unit.moveState = 'normal';
    unit.vel = { x: 0, y: 0, z: 0 };
    unit.eyeState = 'dead';
    m.deathHoldTimer = DEATH_ANIM_SECONDS;
    // The hit already showed its number, so this one only reports the death.
    m.events.push({
      type: 'UNIT_DAMAGED',
      unitId: unit.id,
      pos: { ...unit.pos },
      damage: 0,
      killed: true,
      source: 'settle',
    });
  }
}

export function processFortDamageResult(
  m: EngineCore,
  res: FortDamageResult,
  ownerTeamIndex: number | null,
): void {
  if (res.events.length > 0) {
    m.events.push(...res.events);
  }

  for (const defeatedTeam of res.destroyedKeepTeams) {
    eliminateTeamUnitsFromKeepCollapse(m, defeatedTeam);
  }

  if (res.collapses.length > 0 && m.fortCollapseDepth < FORT_MAX_COLLAPSE_QUEUE) {
    m.fortCollapseDepth++;
    try {
      for (const collapse of res.collapses) {
        triggerExplosion(
          m,
          collapse.pos,
          collapse.radius,
          collapse.maxDamage,
          collapse.knockback,
          ownerTeamIndex,
          'fort_collapse',
        );
      }
    } finally {
      m.fortCollapseDepth--;
    }
  }

  if (res.collapses.length > 0 || res.destroyedKeepTeams.length > 0) {
    m.updateFog(0);
  }
}

export function eliminateTeamUnitsFromKeepCollapse(m: EngineCore, teamIndex: number): void {
  for (const unit of m.units) {
    if (!unit.alive || unit.teamIndex !== teamIndex) continue;
    const dmg = unit.hp;
    unit.pendingDamage = 0;
    unit.hp = 0;
    unit.alive = false;
    unit.frozen = false;
    unit.settled = true;
    unit.moveState = 'normal';
    unit.vel = { x: 0, y: 0, z: 0 };
    unit.eyeState = 'dead';
    m.deathHoldTimer = DEATH_ANIM_SECONDS;
    if (unit.id === m.activeUnitId) {
      m.activeUnitDamagedThisTurn = true;
    }
    m.events.push({
      type: 'UNIT_DAMAGED',
      unitId: unit.id,
      pos: { ...unit.pos },
      damage: dmg,
      killed: true,
      source: 'fort_keep_collapse',
    });
  }
}

export function reconcileFortTerrain(m: EngineCore, ownerTeamIndex: number | null): void {
  if (!m.fortSystem) return;
  const res = m.fortSystem.reconcileTerrain(m.grid);
  processFortDamageResult(m, res, ownerTeamIndex);
}

export function getProtectedKeepVoxelPredicate(m: EngineCore):
  | ((x: number, y: number, z: number) => boolean)
  | undefined {
  return m.fortSystem
    ? (x: number, y: number, z: number) => m.fortSystem!.isProtectedKeepVoxel(x, y, z)
    : undefined;
}
