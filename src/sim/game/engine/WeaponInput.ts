// What the active ball's fire button does with the selected weapon, and each tick of the tool that is out.
import { clamp } from '../../core/math';
import { isShoes, shoeTurns } from '../../physics/Shoes';
import { scanRadar } from '../Radar';
import { BLOWTORCH_PITCH_MAX, BLOWTORCH_PITCH_MIN, type PlayerInput, type ShoeId, type TeamState, type UnitState } from '../Types';
import { WEAPONS } from '../Weapons';
import {
  BLOWTORCH_CARVE_STEP,
  BLOWTORCH_DURATION,
  DRILL_CARVE_STEP,
  DRILL_DURATION,
  stepBlowtorch,
  stepDrill,
} from './DigTools';
import type { EngineCore } from './EngineCore';
import { SMG_SHOT_COUNT, fireShotgun, fireSniper, stepSmg } from './Guns';
import { dropDynamite, dropMine, performBattleAxe, performPoke, performUppercut, swingBat } from './Melee';
import {
  JETPACK_MAX_FUEL,
  bouncePogo,
  deployParachute,
  fireRope,
  stepCritterControl,
  stepJetpack,
  stepParachute,
  stepPogo,
  stepRopeTool,
} from './MoveTools';
import { releaseChargedWeapon } from './Projectiles';
import { fireFalloutSurge, launchDisaster } from './Strikes';

export const CHARGE_DURATION = 1.1;
/** Online: a client-reported release charge counts only within this much hold time of the server's. */
export const CHARGE_REPORT_WINDOW_SECONDS = 0.08;

export function handleActingWeaponInput(m: EngineCore, active: UnitState, input: PlayerInput, dt: number): void {
  const team = m.teams[m.activeTeamIndex];
  if (!team) return;

  if (m.weaponsBlocked()) {
    m.cancelCharge();
    return;
  }

  const weaponId = m.selectedWeapon;
  const def = WEAPONS[weaponId];
  const shotgunPaidBurstContinuation =
    weaponId === 'shotgun' &&
    m.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn &&
    m.shotgunShotsLeft > 0;
  if (team.ammo[weaponId] <= 0 && !shotgunPaidBurstContinuation) return;

  const firePressed = input.fireHeld && !m.prevFireHeld;

  // Under water a ball just lets a Depth Charge go; a throw it was charging as it fell in is off.
  const dropping = weaponId === 'depth_charge' && m.isActiveUnderWater();
  if (dropping) m.cancelCharge();
  if (def.chargeable && !dropping) {
    if (input.fireHeld && !m.chargeSuppressed) {
      m.isCharging = true;
      m.chargeRatio = Math.min(1, m.chargeRatio + dt / CHARGE_DURATION);
    } else if (m.isCharging && !input.fireHeld) {
      const reported = input.releaseCharge;
      // Window is in seconds of hold time, so scale the ratio gap by the charge duration.
      if (
        reported !== undefined &&
        Math.abs(reported - m.chargeRatio) * CHARGE_DURATION <= CHARGE_REPORT_WINDOW_SECONDS
      ) {
        m.chargeRatio = reported;
      }
      releaseChargedWeapon(m, active);
    }
    return;
  }

  if (!firePressed) return;
  if (isShoes(weaponId)) {
    putOnShoes(m, active, team, weaponId);
    return;
  }

  switch (weaponId) {
    case 'shotgun':
      fireShotgun(m, active, team);
      break;
    case 'dynamite':
      dropDynamite(m, active, team);
      break;
    case 'mine':
      dropMine(m, active, team);
      break;
    case 'bat':
      swingBat(m, active);
      break;
    case 'uppercut':
      performUppercut(m, active, team);
      break;
    case 'poke':
      performPoke(m, active);
      break;
    case 'battle_axe':
      performBattleAxe(m, active, team);
      break;
    case 'smg':
      if (Number.isFinite(team.ammo.smg)) {
        team.ammo.smg--;
      }
      m.activeTool = {
        kind: 'smg',
        shotsRemaining: SMG_SHOT_COUNT,
        shotCooldown: 0,
        shotsFired: 0,
      };
      m.stats.shotsFired++;
      m.events.push({
        type: 'WEAPON_FIRED',
        unitId: active.id,
        weaponId: 'smg',
        pos: { ...active.pos },
      });
      m.emitQuip(active, 'fire');
      break;
    case 'blowtorch':
      if (Number.isFinite(team.ammo.blowtorch)) {
        team.ammo.blowtorch--;
      }
      active.aimPitch = clamp(active.aimPitch, BLOWTORCH_PITCH_MIN, BLOWTORCH_PITCH_MAX);
      m.torchCutting = true;
      m.activeTool = {
        kind: 'blowtorch',
        timeLeft: BLOWTORCH_DURATION,
        maxTime: BLOWTORCH_DURATION,
        distSinceCarve: BLOWTORCH_CARVE_STEP,
        burnCooldowns: {},
      };
      m.stats.shotsFired++;
      m.events.push({
        type: 'WEAPON_FIRED',
        unitId: active.id,
        weaponId: 'blowtorch',
        pos: { ...active.pos },
      });
      m.emitQuip(active, 'fire');
      break;
    case 'drill':
      if (Number.isFinite(team.ammo.drill)) {
        team.ammo.drill--;
      }
      m.activeTool = {
        kind: 'drill',
        timeLeft: DRILL_DURATION,
        maxTime: DRILL_DURATION,
        distSinceCarve: DRILL_CARVE_STEP,
      };
      m.stats.shotsFired++;
      m.events.push({
        type: 'WEAPON_FIRED',
        unitId: active.id,
        weaponId: 'drill',
        pos: { ...active.pos },
      });
      m.emitQuip(active, 'fire');
      break;
    case 'jetpack':
      if (m.jetpackUsedThisTurn) break;
      if (Number.isFinite(team.ammo.jetpack)) {
        team.ammo.jetpack--;
      }
      m.jetpackUsedThisTurn = true;
      m.activeTool = {
        kind: 'jetpack',
        fuel: JETPACK_MAX_FUEL,
        maxFuel: JETPACK_MAX_FUEL,
        thrusting: true,
      };
      m.events.push({
        type: 'WEAPON_FIRED',
        unitId: active.id,
        weaponId: 'jetpack',
        pos: { ...active.pos },
      });
      break;
    case 'pogo':
      if (m.pogoUsedThisTurn) break;
      if (Number.isFinite(team.ammo.pogo)) team.ammo.pogo--;
      m.pogoUsedThisTurn = true;
      m.activeTool = { kind: 'pogo', bounce: 0, topY: active.pos.y };
      m.events.push({ type: 'WEAPON_FIRED', unitId: active.id, weaponId: 'pogo', pos: { ...active.pos } });
      if (active.grounded) bouncePogo(m, active, m.activeTool, 0);
      break;
    case 'rope':
      fireRope(m, active);
      break;
    case 'teleport':
      // Fired explicitly via executeTeleport(hitPoint, hitNormal)
      break;
    case 'girder':
      // Fired explicitly via placeSteelBridge(hitPoint, yaw, shape)
      break;
    case 'parachute':
      if (m.parachuteUsedThisTurn || team.ammo.parachute <= 0) break;
      if (!active.grounded) {
        deployParachute(m, active, team);
      } else {
        m.parachuteArmed = !m.parachuteArmed;
      }
      break;
    case 'freeze':
      if (Number.isFinite(team.ammo.freeze)) {
        team.ammo.freeze--;
      }
      for (const u of m.units) {
        if (u.alive && u.teamIndex === m.activeTeamIndex) {
          u.frozen = true;
        }
      }
      m.unitCommitted = true;
      m.events.push({
        type: 'WEAPON_FIRED',
        unitId: active.id,
        weaponId: 'freeze',
        pos: { ...active.pos },
      });
      m.events.push({
        type: 'BUFF_ACTIVATED',
        kind: 'freeze',
        unitId: active.id,
        teamIndex: m.activeTeamIndex,
        pos: { ...active.pos },
      });
      m.emitQuip(active, 'fire');
      m.endTurnIdle(active);
      break;
    case 'low_gravity':
      if (m.lowGravityUsedThisTurn) break;
      if (Number.isFinite(team.ammo.low_gravity)) {
        team.ammo.low_gravity--;
      }
      m.lowGravityActive = true;
      m.lowGravityUsedThisTurn = true;
      m.unitCommitted = true;
      m.events.push({
        type: 'WEAPON_FIRED',
        unitId: active.id,
        weaponId: 'low_gravity',
        pos: { ...active.pos },
      });
      m.events.push({
        type: 'BUFF_ACTIVATED',
        kind: 'low_gravity',
        unitId: active.id,
        teamIndex: m.activeTeamIndex,
        pos: { ...active.pos },
      });
      m.chargeSuppressed = true;
      m.selectPostFreeActionWeapon(team);
      break;
    case 'double_damage':
      if (m.doubleDamageUsedThisTurn) break;
      if (Number.isFinite(team.ammo.double_damage)) {
        team.ammo.double_damage--;
      }
      m.damageMultiplier = 2;
      m.doubleDamageUsedThisTurn = true;
      m.unitCommitted = true;
      m.events.push({
        type: 'WEAPON_FIRED',
        unitId: active.id,
        weaponId: 'double_damage',
        pos: { ...active.pos },
      });
      m.events.push({
        type: 'BUFF_ACTIVATED',
        kind: 'double_damage',
        unitId: active.id,
        teamIndex: m.activeTeamIndex,
        pos: { ...active.pos },
      });
      m.chargeSuppressed = true;
      m.selectPostFreeActionWeapon(team);
      break;
    case 'radar':
      if (m.radarScan) break;
      m.radarScan = scanRadar(active.pos, active.teamIndex, m.units, m.fog, m.rng);
      // owner 2A: an empty scan keeps the charge
      if (m.radarScan.pings.length > 0 && Number.isFinite(team.ammo.radar)) {
        team.ammo.radar--;
      }
      m.unitCommitted = true;
      m.events.push({
        type: 'WEAPON_FIRED',
        unitId: active.id,
        weaponId: 'radar',
        pos: { ...active.pos },
      });
      m.events.push({
        type: 'BUFF_ACTIVATED',
        kind: 'radar',
        unitId: active.id,
        teamIndex: m.activeTeamIndex,
        pos: { ...active.pos },
      });
      m.chargeSuppressed = true;
      m.selectPostFreeActionWeapon(team);
      break;
    case 'airstrike':
      // Fired explicitly via fireAirstrike(target, sweepYaw)
      break;
    case 'napalm_strike':
      // Fired explicitly via fireNapalmStrike(target, sweepYaw)
      break;
    case 'bazooka':
    case 'mortar':
    case 'homing':
    case 'grenade':
    case 'cluster':
    case 'banana':
    case 'holy_grenade':
    case 'poland_rocket':
    case 'molotov':
    case 'mustard_gas':
    case 'sticky_clay':
      // Handled in chargeable branch above
      break;
    case 'torpedo':
    case 'depth_charge':
      releaseChargedWeapon(m, active);
      break;
    case 'sniper':
      fireSniper(m, active, team);
      break;
    case 'ram':
    case 'hussar': {
      if (Number.isFinite(team.ammo[weaponId])) {
        team.ammo[weaponId]--;
      }
      const critter = m.critters.spawnCritter(weaponId, active, m.grid, active.aimYaw);
      m.activeTool = {
        kind: 'critter_control',
        critterId: critter.id,
        critterKind: weaponId,
      };
      m.stats.shotsFired++;
      m.events.push({
        type: 'WEAPON_FIRED',
        unitId: active.id,
        weaponId,
        pos: { ...active.pos },
      });
      m.events.push({
        type: 'CRITTER_LAUNCH',
        kind: weaponId,
        pos: { ...critter.pos },
      });
      m.emitQuip(active, 'fire');
      m.updateFog(0);
      break;
    }
    case 'babushka':
    case 'bison': {
      if (Number.isFinite(team.ammo[weaponId])) {
        team.ammo[weaponId]--;
      }
      const critter = m.critters.spawnCritter(weaponId, active, m.grid, active.aimYaw);
      m.stats.shotsFired++;
      m.events.push({
        type: 'WEAPON_FIRED',
        unitId: active.id,
        weaponId,
        pos: { ...active.pos },
      });
      m.events.push({
        type: 'CRITTER_LAUNCH',
        kind: weaponId,
        pos: { ...critter.pos },
      });
      m.emitQuip(active, 'fire');
      m.enterResolving();
      break;
    }
    case 'falcon': {
      if (m.homingTarget === null) {
        return;
      }
      if (Number.isFinite(team.ammo.falcon)) {
        team.ammo.falcon--;
      }
      const lockedTarget = { ...m.homingTarget };
      m.homingTarget = null;
      const critter = m.critters.spawnCritter(
        'falcon',
        active,
        m.grid,
        active.aimYaw,
        lockedTarget,
      );
      m.stats.shotsFired++;
      m.events.push({
        type: 'WEAPON_FIRED',
        unitId: active.id,
        weaponId: 'falcon',
        pos: { ...active.pos },
      });
      m.events.push({
        type: 'CRITTER_LAUNCH',
        kind: 'falcon',
        pos: { ...critter.pos },
      });
      m.emitQuip(active, 'fire');
      m.enterResolving();
      break;
    }
    case 'earthquake':
    case 'meteor_barrage':
      if (Number.isFinite(team.ammo[weaponId])) {
        team.ammo[weaponId]--;
      }
      launchDisaster(m, weaponId, active, {
        x: m.grid.sizeX / 2,
        y: m.waterLevel,
        z: m.grid.sizeZ / 2,
      });
      break;
    case 'nuke':
      fireFalloutSurge(m, active, team);
      break;
    case 'obelisk':
    case 'orbital_laser':
    case 'bomb_500kg':
      // Fired explicitly via fireSuperStrike(target)
      break;
  }
}

export function stepActiveTool(m: EngineCore, active: UnitState, input: PlayerInput, dt: number): void {
  const tool = m.activeTool;
  if (!tool) return;

  switch (tool.kind) {
    case 'blowtorch':
      stepBlowtorch(m, active, tool, input, dt);
      break;
    case 'drill':
      stepDrill(m, active, tool, input, dt);
      break;
    case 'jetpack':
      stepJetpack(m, active, tool, input, dt);
      break;
    case 'smg':
      stepSmg(m, active, tool, input, dt);
      break;
    case 'critter_control':
      stepCritterControl(m, active, tool, input, dt);
      break;
    case 'parachute':
      stepParachute(m, active, input, dt);
      break;
    case 'pogo':
      stepPogo(m, active, tool, input, dt);
      break;
    case 'rope':
      stepRopeTool(m, active, tool, input, dt);
      break;
  }
}

export function putOnShoes(m: EngineCore, active: UnitState, team: TeamState, kind: ShoeId): void {
  if (active.shoes?.kind === kind) return;
  team.ammo[kind]--; // Infinity stays Infinity
  active.shoes = { kind, turns: shoeTurns(kind) };
  m.unitCommitted = true;
  m.events.push({ type: 'WEAPON_FIRED', unitId: active.id, weaponId: kind, pos: { ...active.pos } });
  m.events.push({ type: 'BUFF_ACTIVATED', kind: 'shoes', unitId: active.id, teamIndex: m.activeTeamIndex, pos: { ...active.pos } });
  m.chargeSuppressed = true;
  m.selectPostFreeActionWeapon(team);
}
