import { CpuPlanner } from '../sim/ai/CpuPlanner';
import { MatchEngine } from '../sim/game/MatchEngine';
import {
  FIXED_DT,
  type BridgeShape,
  type ConstructibleFortKind,
  type MatchView,
  type PlayerInput,
  type SimEvent,
  type Vec3,
  type WeaponId,
} from '../sim/game/Types';
import { usesHeldJump } from '../sim/game/Pogo';
import { WEAPONS } from '../sim/game/Weapons';
import type { NetworkClient } from './NetworkClient';
import type { ClientMessage } from './Protocol';
import type { RemoteMatchView } from './RemoteMatchView';

const MAX_ACCUMULATOR = FIXED_DT * 6;
const INPUT_SEND_INTERVAL = 1 / 20;
const MOVE_CHANGE_EPSILON = 0.25;
const MOVE_ACTIVE_EPSILON = 0.01;

const IDLE_INPUT: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export interface NetworkMessageSender {
  send(msg: ClientMessage): unknown;
}

export interface ActiveMatchSession {
  readonly mode: 'local' | 'online';
  readonly view: MatchView;
  step(frameDt: number, humanInput: PlayerInput | null): SimEvent[];
  selectWeapon(weapon: WeaponId): boolean;
  cycleWeapon(delta: -1 | 1): boolean;
  cycleUnit(): boolean;
  cycleFuse(): void;
  skipTurn(): void;
  cancelCharge(): void;
  setHomingTarget(target: Vec3): void;
  clearHomingTarget(): void;
  detachJetpack(): boolean;
  detachPogo(): boolean;
  detachParachute(): boolean;
  placeSteelBridge(hitPoint: Vec3, yaw: number, shape: BridgeShape): boolean;
  executeTeleport(hitPoint: Vec3, hitNormal: Vec3): boolean;
  fireAirstrike(target: Vec3, sweepYaw: number): boolean;
  fireNapalmStrike(target: Vec3, sweepYaw: number): boolean;
  fireSuperStrike(target: Vec3): boolean;
  fortBuild(slotId: string, building: ConstructibleFortKind): boolean;
  fortUpgrade(buildingId: string): boolean;
  fortRepair(buildingId: string): boolean;
  setLocalAim?(yaw: number, pitch: number): void;
  isCpuThinking?(): boolean;
  drainEvents?(): SimEvent[];
  dispose(): void;
}

/**
 * Local single-player / hotseat session wrapping `MatchEngine`, `CpuPlanner`,
 * and a `FIXED_DT` simulation accumulator.
 */
export class LocalMatchSession implements ActiveMatchSession {
  readonly mode = 'local' as const;
  readonly engine: MatchEngine;
  readonly view: MatchView;

  private readonly cpuPlanner: CpuPlanner;
  private accumulator = 0;

  constructor(engine: MatchEngine, cpuPlanner: CpuPlanner = new CpuPlanner()) {
    this.engine = engine;
    this.view = engine;
    this.cpuPlanner = cpuPlanner;
  }

  private isMatchOver(): boolean {
    return this.engine.phase === 'MATCH_OVER';
  }

  step(frameDt: number, humanInput: PlayerInput | null): SimEvent[] {
    if (this.isMatchOver() || frameDt <= 0) {
      return this.engine.drainEvents();
    }

    this.accumulator = Math.min(this.accumulator + frameDt, MAX_ACCUMULATOR);
    const collected: SimEvent[] = [];
    let firstHumanSubstep = true;

    while (this.accumulator >= FIXED_DT) {
      this.accumulator -= FIXED_DT;

      const activeTeam = this.engine.teams[this.engine.activeTeamIndex];
      const isCpu = Boolean(activeTeam?.isCpu);

      if (isCpu && (this.engine.phase === 'ACTING' || this.engine.phase === 'RETREAT')) {
        const cmd = this.cpuPlanner.tick(this.engine);

        if (cmd.fortAction) {
          if (cmd.fortAction.action === 'build') {
            this.engine.fortActionBuild(cmd.fortAction.slotId, cmd.fortAction.building);
          } else if (cmd.fortAction.action === 'upgrade') {
            this.engine.fortActionUpgrade(cmd.fortAction.buildingId);
          } else if (cmd.fortAction.action === 'repair') {
            this.engine.fortActionRepair(cmd.fortAction.buildingId);
          }
          this.engine.step(IDLE_INPUT, FIXED_DT);
        } else if (cmd.triggerSkip) {
          this.engine.skipTurn();
        } else if (cmd.triggerAirstrike) {
          const fired =
            cmd.triggerAirstrike.weaponId === 'napalm_strike'
              ? this.engine.fireNapalmStrike(
                  cmd.triggerAirstrike.target,
                  cmd.triggerAirstrike.sweepYaw,
                )
              : this.engine.fireAirstrike(
                  cmd.triggerAirstrike.target,
                  cmd.triggerAirstrike.sweepYaw,
                );
          if (!fired) {
            this.engine.step(IDLE_INPUT, FIXED_DT);
          }
        } else if (cmd.triggerTeleport) {
          this.engine.selectWeapon('teleport');
          if (!this.engine.executeTeleport(cmd.triggerTeleport, { x: 0, y: 1, z: 0 })) this.engine.skipTurn();
        } else if (cmd.triggerSuperStrike) {
          this.engine.selectWeapon(cmd.triggerSuperStrike.weaponId);
          const fired =
            this.engine.selectedWeapon === cmd.triggerSuperStrike.weaponId &&
            this.engine.fireSuperStrike(cmd.triggerSuperStrike.target);
          if (!fired) {
            this.engine.step(IDLE_INPUT, FIXED_DT);
          }
        } else {
          this.engine.step(cmd, FIXED_DT);
        }
      } else if (!isCpu && (this.engine.phase === 'ACTING' || this.engine.phase === 'RETREAT')) {
        const tickInput: PlayerInput =
          humanInput === null
            ? IDLE_INPUT
            : firstHumanSubstep
              ? humanInput
              : {
                  moveX: humanInput.moveX,
                  moveZ: humanInput.moveZ,
                  jump: usesHeldJump(this.engine.activeTool) ? humanInput.jump : false,
                  aimDeltaYaw: 0,
                  aimDeltaPitch: 0,
                  fireHeld: humanInput.fireHeld,
                  strafe: humanInput.strafe,
                  // Held like movement. `backflip` is a press, so it stays with the first step.
                  reel: humanInput.reel,
                };
        firstHumanSubstep = false;
        this.engine.step(tickInput, FIXED_DT);
      } else {
        this.engine.step(IDLE_INPUT, FIXED_DT);
      }

      const tickEvents = this.engine.drainEvents();
      if (tickEvents.length > 0) {
        collected.push(...tickEvents);
      }

      if (this.isMatchOver()) {
        break;
      }
    }

    return collected;
  }

  selectWeapon(weapon: WeaponId): boolean {
    this.engine.selectWeapon(weapon);
    return this.engine.selectedWeapon === weapon;
  }

  cycleUnit(): boolean {
    return this.engine.cycleUnit();
  }

  cycleWeapon(delta: -1 | 1): boolean {
    const prev = this.engine.selectedWeapon;
    this.engine.cycleWeapon(delta);
    return this.engine.selectedWeapon !== prev;
  }

  cycleFuse(): void {
    this.engine.cycleFuse();
  }

  skipTurn(): void {
    this.engine.skipTurn();
  }

  cancelCharge(): void {
    this.engine.cancelCharge();
  }

  setHomingTarget(target: Vec3): void {
    this.engine.setHomingTarget(target);
  }

  clearHomingTarget(): void {
    this.engine.clearHomingTarget();
  }

  detachJetpack(): boolean {
    return this.engine.detachJetpack();
  }

  detachPogo(): boolean {
    return this.engine.detachPogo();
  }

  detachParachute(): boolean {
    return this.engine.detachParachute();
  }

  placeSteelBridge(hitPoint: Vec3, yaw: number, shape: BridgeShape): boolean {
    return this.engine.placeSteelBridge(hitPoint, yaw, shape);
  }

  executeTeleport(hitPoint: Vec3, hitNormal: Vec3): boolean {
    return this.engine.executeTeleport(hitPoint, hitNormal);
  }

  fireAirstrike(target: Vec3, sweepYaw: number): boolean {
    return this.engine.fireAirstrike(target, sweepYaw);
  }

  fireNapalmStrike(target: Vec3, sweepYaw: number): boolean {
    return this.engine.fireNapalmStrike(target, sweepYaw);
  }

  fireSuperStrike(target: Vec3): boolean {
    return this.engine.fireSuperStrike(target);
  }

  fortBuild(slotId: string, building: ConstructibleFortKind): boolean {
    return this.engine.fortActionBuild(slotId, building);
  }

  fortUpgrade(buildingId: string): boolean {
    return this.engine.fortActionUpgrade(buildingId);
  }

  fortRepair(buildingId: string): boolean {
    return this.engine.fortActionRepair(buildingId);
  }

  setLocalAim(yaw: number, pitch: number): void {
    this.engine.setActiveAim(yaw, pitch);
  }

  isCpuThinking(): boolean {
    const activeTeam = this.engine.teams[this.engine.activeTeamIndex];
    if (!activeTeam?.isCpu) return false;
    if (this.engine.phase !== 'ACTING' && this.engine.phase !== 'RETREAT') return false;
    return this.cpuPlanner.isThinking();
  }

  drainEvents(): SimEvent[] {
    return this.engine.drainEvents();
  }

  dispose(): void {
    this.accumulator = 0;
  }
}

/**
 * Counts inputs for the whole page, not per session: a reconnect starts a new session, and the server
 * ignores any number not above the last one it saw, which can be one the old session sent on its way out.
 */
let inputSeq = 0;

/**
 * Online multiplayer session wrapping `NetworkClient` and `RemoteMatchView`.
 * Sends `input` packets immediately on digital edge changes and at a 20Hz steady
 * heartbeat while the local player controls the active turn, and routes discrete
 * weapon commands to `action` messages.
 */
export class OnlineMatchSession implements ActiveMatchSession {
  readonly mode = 'online' as const;
  readonly client: NetworkMessageSender;
  readonly remoteView: RemoteMatchView;
  readonly view: MatchView;

  private sendAccumulator = 0;
  private prevFireHeld = false;
  private prevJumpHeld = false;
  private prevMoveX = 0;
  private prevMoveZ = 0;
  private prevReel = 0;
  private prevBackflip = false;
  private pendingJumpPressed = false;
  private pendingFirePressed = false;
  private pendingAimDeltaYaw = 0;
  private pendingAimDeltaPitch = 0;
  private aimDirty = false;

  constructor(client: NetworkClient | NetworkMessageSender, view: RemoteMatchView) {
    this.client = client;
    this.remoteView = view;
    this.view = view;
  }

  step(frameDt: number, humanInput: PlayerInput | null): SimEvent[] {
    this.remoteView.advanceInterpolation(frameDt);

    const controlling =
      this.remoteView.isLocalPlayerControllingTurn() &&
      (this.remoteView.phase === 'ACTING' || this.remoteView.phase === 'RETREAT');

    if (!controlling) {
      this.resetInputTracking();
      return this.remoteView.drainEvents();
    }

    const input = humanInput ?? IDLE_INPUT;
    // SMG bursts and live critter steering send raw aim deltas (the unit's own aim is locked)
    const isSmgBurst =
      this.remoteView.activeTool?.kind === 'smg' ||
      this.remoteView.activeTool?.kind === 'critter_control';
    const isDrill = this.remoteView.activeTool?.kind === 'drill';

    if (isSmgBurst) {
      this.pendingAimDeltaYaw += input.aimDeltaYaw;
      this.pendingAimDeltaPitch += input.aimDeltaPitch;
      this.aimDirty = false;
    } else {
      this.pendingAimDeltaYaw = 0;
      this.pendingAimDeltaPitch = 0;
      if (!isDrill && (input.aimDeltaYaw !== 0 || input.aimDeltaPitch !== 0)) {
        const active = this.remoteView.getActiveUnit();
        if (active) {
          this.remoteView.setLocalAim(
            active.aimYaw + input.aimDeltaYaw,
            active.aimPitch + input.aimDeltaPitch,
          );
          this.aimDirty = true;
        }
      }
    }

    const fireHeld = Boolean(input.fireHeld);
    const jumpHeld = Boolean(input.jump);
    const moveX = clamp(input.moveX, -1, 1);
    const moveZ = clamp(input.moveZ, -1, 1);
    const reel = clamp(input.reel ?? 0, -1, 1);
    const backflip = Boolean(input.backflip);

    const tool = this.remoteView.activeTool;
    if (
      !isSmgBurst &&
      !isDrill &&
      !this.remoteView.isCharging &&
      // Swinging doesn't turn the aim, so the server has none to show. Walking with the rope on does.
      !(tool?.kind === 'rope' && !tool.standing) &&
      Math.hypot(moveX, moveZ) > 0.1 &&
      !this.aimDirty
    ) {
      this.remoteView.clearLocalAimOverride();
    }

    if (fireHeld && !this.prevFireHeld) {
      this.pendingFirePressed = true;
    }
    if (jumpHeld && !this.prevJumpHeld) {
      this.pendingJumpPressed = true;
    }
    const backflipEdge = backflip && !this.prevBackflip;

    const fireEdge = fireHeld !== this.prevFireHeld;
    const jumpEdge = jumpHeld !== this.prevJumpHeld;
    const prevMoveMag = Math.hypot(this.prevMoveX, this.prevMoveZ);
    const curMoveMag = Math.hypot(moveX, moveZ);
    const moveStartedOrStopped =
      (prevMoveMag < MOVE_ACTIVE_EPSILON) !== (curMoveMag < MOVE_ACTIVE_EPSILON);
    const moveDelta = Math.hypot(moveX - this.prevMoveX, moveZ - this.prevMoveZ);
    const moveChanged = moveStartedOrStopped || moveDelta > MOVE_CHANGE_EPSILON;

    this.sendAccumulator += Math.max(0, frameDt);
    const heartbeatDue = this.sendAccumulator >= INPUT_SEND_INTERVAL;

    this.prevFireHeld = fireHeld;
    this.prevJumpHeld = jumpHeld;
    this.prevBackflip = backflip;

    if (fireEdge || jumpEdge || backflipEdge || reel !== this.prevReel || moveChanged || heartbeatDue) {
      this.prevReel = reel;
      this.sendAccumulator = 0;
      this.prevMoveX = moveX;
      this.prevMoveZ = moveZ;

      let aimMode: 'absolute' | 'delta';
      let aimYaw: number;
      let aimPitch: number;

      if (isSmgBurst) {
        aimMode = 'delta';
        aimYaw = this.pendingAimDeltaYaw;
        aimPitch = this.pendingAimDeltaPitch;
        this.pendingAimDeltaYaw = 0;
        this.pendingAimDeltaPitch = 0;
      } else if (!isDrill && this.aimDirty) {
        aimMode = 'absolute';
        const active = this.remoteView.getActiveUnit();
        aimYaw = active ? active.aimYaw : 0;
        aimPitch = active ? active.aimPitch : 0;
        this.aimDirty = false;
      } else {
        aimMode = 'delta';
        aimYaw = 0;
        aimPitch = 0;
      }

      inputSeq++;
      this.client.send({
        type: 'input',
        seq: inputSeq,
        moveX,
        moveZ,
        jumpPressed: this.pendingJumpPressed,
        jumpHeld,
        firePressed: this.pendingFirePressed,
        fireHeld,
        ...(!fireHeld && input.releaseCharge !== undefined && { releaseCharge: input.releaseCharge }),
        aimMode,
        aimYaw,
        aimPitch,
        strafe: Boolean(input.strafe),
        reel,
        backflipPressed: backflipEdge,
        longJumpPressed: this.pendingJumpPressed && Boolean(input.longJump),
      });

      this.pendingJumpPressed = false;
      this.pendingFirePressed = false;
    }

    return this.remoteView.drainEvents();
  }

  private canSwitchWeapon(): boolean {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return false;
    if (this.remoteView.phase !== 'ACTING' && this.remoteView.phase !== 'TURN_INTRO') {
      return false;
    }
    if (this.remoteView.isCharging) return false;
    if (this.remoteView.activeTool !== null) return false;
    if (
      this.remoteView.phase === 'ACTING' &&
      this.remoteView.selectedWeapon === 'shotgun' &&
      this.remoteView.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn
    ) {
      return false;
    }
    return true;
  }

  selectWeapon(weapon: WeaponId): boolean {
    if (!this.canSwitchWeapon()) return false;
    if (
      weapon === 'jetpack' &&
      this.remoteView.jetpackUsedThisTurn &&
      this.remoteView.activeTool?.kind !== 'jetpack'
    ) {
      return false;
    }
    if (weapon === 'pogo' && this.remoteView.pogoUsedThisTurn) return false;
    if (weapon === 'radar' && this.remoteView.radarScan !== null) return false;
    if (this.remoteView.getActiveUnit()?.shoes?.kind === weapon) return false; // already on
    const localIdx = this.remoteView.getLocalTeamIndex();
    const localTeam =
      localIdx !== null
        ? this.remoteView.teams[localIdx]
        : this.remoteView.teams[this.remoteView.activeTeamIndex];
    if (!localTeam || (localTeam.ammo[weapon] ?? 0) <= 0) {
      return false;
    }
    this.client.send({ type: 'action', kind: 'select_weapon', weaponId: weapon });
    return true;
  }

  cycleUnit(): boolean {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return false;
    this.client.send({ type: 'action', kind: 'cycle_unit' }); // the server decides whether it may
    return true;
  }

  cycleWeapon(delta: -1 | 1): boolean {
    if (!this.canSwitchWeapon()) return false;
    const localIdx = this.remoteView.getLocalTeamIndex();
    const localTeam =
      localIdx !== null
        ? this.remoteView.teams[localIdx]
        : this.remoteView.teams[this.remoteView.activeTeamIndex];
    if (!localTeam) return false;
    this.client.send({ type: 'action', kind: 'cycle_weapon', delta: delta < 0 ? -1 : 1 });
    return true;
  }

  cycleFuse(): void {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return;
    this.client.send({ type: 'action', kind: 'cycle_fuse' });
  }

  skipTurn(): void {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return;
    this.client.send({ type: 'action', kind: 'skip_turn' });
  }

  cancelCharge(): void {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return;
    this.client.send({ type: 'action', kind: 'cancel_charge' });
  }

  setHomingTarget(target: Vec3): void {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return;
    this.client.send({
      type: 'action',
      kind: 'set_homing_target',
      target: { x: target.x, y: target.y, z: target.z },
    });
  }

  clearHomingTarget(): void {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return;
    this.client.send({ type: 'action', kind: 'clear_homing_target' });
  }

  detachJetpack(): boolean {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return false;
    if (this.remoteView.phase !== 'ACTING' || this.remoteView.activeTool?.kind !== 'jetpack') {
      return false;
    }
    this.client.send({ type: 'action', kind: 'detach_jetpack' });
    return true;
  }

  detachPogo(): boolean {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return false;
    if (this.remoteView.phase !== 'ACTING' || this.remoteView.activeTool?.kind !== 'pogo') {
      return false;
    }
    this.client.send({ type: 'action', kind: 'detach_pogo' });
    return true;
  }

  detachParachute(): boolean {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return false;
    if (this.remoteView.phase !== 'ACTING' || this.remoteView.activeTool?.kind !== 'parachute') {
      return false;
    }
    this.client.send({ type: 'action', kind: 'detach_parachute' });
    return true;
  }

  placeSteelBridge(hitPoint: Vec3, yaw: number, shape: BridgeShape): boolean {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return false;
    if (
      this.remoteView.phase !== 'ACTING' ||
      this.remoteView.selectedWeapon !== 'girder' ||
      this.remoteView.bridgeUsedThisTurn ||
      this.remoteView.activeTool !== null
    ) {
      return false;
    }
    this.client.send({
      type: 'action',
      kind: 'place_bridge',
      hitPoint: { x: hitPoint.x, y: hitPoint.y, z: hitPoint.z },
      yaw,
      shape,
    });
    return true;
  }

  executeTeleport(hitPoint: Vec3, hitNormal: Vec3): boolean {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return false;
    if (
      this.remoteView.phase !== 'ACTING' ||
      this.remoteView.selectedWeapon !== 'teleport' ||
      this.remoteView.activeTool !== null
    ) {
      return false;
    }
    const check = this.remoteView.validateTeleportTarget(
      hitPoint,
      hitNormal,
      this.remoteView.getLocalTeamIndex(),
    );
    if (!check.valid) return false;

    this.client.send({
      type: 'action',
      kind: 'execute_teleport',
      hitPoint: { x: hitPoint.x, y: hitPoint.y, z: hitPoint.z },
      hitNormal: { x: hitNormal.x, y: hitNormal.y, z: hitNormal.z },
    });
    return true;
  }

  fireAirstrike(target: Vec3, sweepYaw: number): boolean {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return false;
    if (
      this.remoteView.phase !== 'ACTING' ||
      this.remoteView.selectedWeapon !== 'airstrike' ||
      this.remoteView.activeTool !== null
    ) {
      return false;
    }
    this.client.send({
      type: 'action',
      kind: 'fire_airstrike',
      target: { x: target.x, y: target.y, z: target.z },
      sweepYaw,
    });
    return true;
  }

  fireNapalmStrike(target: Vec3, sweepYaw: number): boolean {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return false;
    if (
      this.remoteView.phase !== 'ACTING' ||
      this.remoteView.selectedWeapon !== 'napalm_strike' ||
      this.remoteView.activeTool !== null
    ) {
      return false;
    }
    this.client.send({
      type: 'action',
      kind: 'fire_napalm_strike',
      target: { x: target.x, y: target.y, z: target.z },
      sweepYaw,
    });
    return true;
  }

  fireSuperStrike(target: Vec3): boolean {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return false;
    if (
      this.remoteView.phase !== 'ACTING' ||
      (this.remoteView.selectedWeapon !== 'obelisk' &&
        this.remoteView.selectedWeapon !== 'orbital_laser' &&
        this.remoteView.selectedWeapon !== 'bomb_500kg') ||
      this.remoteView.activeTool !== null
    ) {
      return false;
    }
    this.client.send({
      type: 'action',
      kind: 'fire_super_strike',
      target: { x: target.x, y: target.y, z: target.z },
    });
    return true;
  }

  private canSendFortAction(): boolean {
    if (!this.remoteView.isLocalPlayerControllingTurn()) return false;
    if (this.remoteView.phase !== 'ACTING') return false;
    if (this.remoteView.activeTool !== null || this.remoteView.isCharging) return false;
    if (
      this.remoteView.selectedWeapon === 'shotgun' &&
      this.remoteView.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn
    ) {
      return false;
    }
    const forts = this.remoteView.forts;
    if (forts === null || forts.fortActionUsedThisTurn) return false;
    return true;
  }

  fortBuild(slotId: string, building: ConstructibleFortKind): boolean {
    if (!this.canSendFortAction() || slotId.trim().length === 0) return false;
    this.client.send({ type: 'action', kind: 'fort_build', slotId, building });
    return true;
  }

  fortUpgrade(buildingId: string): boolean {
    if (!this.canSendFortAction() || buildingId.trim().length === 0) return false;
    this.client.send({ type: 'action', kind: 'fort_upgrade', buildingId });
    return true;
  }

  fortRepair(buildingId: string): boolean {
    if (!this.canSendFortAction() || buildingId.trim().length === 0) return false;
    this.client.send({ type: 'action', kind: 'fort_repair', buildingId });
    return true;
  }

  setLocalAim(yaw: number, pitch: number): void {
    this.remoteView.setLocalAim(yaw, pitch);
    if (
      Number.isFinite(yaw) &&
      Number.isFinite(pitch) &&
      this.remoteView.isLocalPlayerControllingTurn() &&
      (this.remoteView.phase === 'ACTING' || this.remoteView.phase === 'RETREAT') &&
      this.remoteView.activeTool?.kind !== 'smg' &&
      this.remoteView.activeTool?.kind !== 'drill' &&
      this.remoteView.activeTool?.kind !== 'critter_control'
    ) {
      this.aimDirty = true;
    }
  }

  isCpuThinking(): boolean {
    return false;
  }

  drainEvents(): SimEvent[] {
    return this.remoteView.drainEvents();
  }

  dispose(): void {
    this.resetInputTracking();
  }

  private resetInputTracking(): void {
    this.sendAccumulator = 0;
    this.prevFireHeld = false;
    this.prevJumpHeld = false;
    this.prevMoveX = 0;
    this.prevMoveZ = 0;
    this.prevReel = 0;
    this.prevBackflip = false;
    this.pendingJumpPressed = false;
    this.pendingFirePressed = false;
    this.pendingAimDeltaYaw = 0;
    this.pendingAimDeltaPitch = 0;
    this.aimDirty = false;
  }
}
