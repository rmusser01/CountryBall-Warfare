import { resolveDefaultStorage, type StorageLike } from '../storage/CustomMapStore';
import type { CameraMode } from '../render/HybridCamera';
import type { MatchView, WeaponId } from '../sim/game/Types';
import { WEAPONS } from '../sim/game/Weapons';
import { isSuperStrikeWeapon } from './targetPan';

export const FIRST_HINTS_KEY = 'cbw:first-hints-seen:v1';

export interface HintView {
  phase: MatchView['phase'];
  turnCount: number;
  activeUnitId: string | null;
  selectedWeapon: MatchView['selectedWeapon'];
  isCharging: boolean;
  activeTool: { kind: string } | null;
  isLocalPlayerControllingTurn(): boolean;
  getActiveUnit(): { pos: { x: number; z: number }; aimYaw: number; aimPitch: number; hp: number } | null;
}

type Hint = 'move' | 'aim' | 'weapon' | 'fire';

const ropeText = (mode: CameraMode): string =>
  `Swing with ${mode === 'side' ? 'A D' : 'W A S D'}, Q up, E down, Space lets go`;

/** How the chosen weapon is used: not all of them charge, or even use F. */
function fireText(weapon: WeaponId): string {
  if (
    weapon === 'airstrike' || weapon === 'napalm_strike' || weapon === 'teleport' ||
    weapon === 'girder' || isSuperStrikeWeapon(weapon)
  ) {
    return 'Click the island to use it';
  }
  if (weapon === 'homing') return 'Click a target, then hold F to charge and let go';
  if (weapon === 'falcon') return 'Click a target, then press F';
  return WEAPONS[weapon].chargeable ? 'Hold F to charge your shot, let go to fire' : 'Press F to use it';
}

function hintText(hint: Hint, mode: CameraMode, weapon: WeaponId): string {
  switch (hint) {
    case 'move':
      return mode === 'side' ? 'Roll with A and D, jump with Space' : 'Roll with W A S D, jump with Space';
    case 'aim':
      if (mode === 'side') return 'Aim with W S or I K, or drag with the right mouse button';
      return mode === 'tabletop' ? 'Aim with I J K L' : 'Aim with I J K L, the arrows or by dragging';
    case 'weapon':
      return 'Pick a weapon with the number keys, or press Tab for all of them';
    case 'fire':
      return fireText(weapon);
  }
}

interface Baseline {
  turn: number;
  unit: string;
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  weapon: string;
  hp: number;
}

/** A first-time player's prompts, one at a time, each gone once they have done it. */
export class FirstHints {
  private readonly root: HTMLDivElement;
  private readonly text: HTMLSpanElement;
  private left: Hint[] = [];
  private base: Baseline | null = null;
  private last: { x: number; z: number } | null = null;

  constructor(parent: HTMLElement, private readonly storage: StorageLike | null = resolveDefaultStorage()) {
    this.root = document.createElement('div');
    this.root.className = 'first-hint hud-interactive';
    this.text = document.createElement('span');
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'first-hint-skip';
    skip.textContent = 'Skip hints';
    skip.addEventListener('click', () => {
      skip.blur(); // Space must go on jumping, not press this again
      this.left = [];
      this.markSeen();
    });
    this.root.appendChild(this.text);
    this.root.appendChild(skip);
    this.root.style.display = 'none';
    parent.appendChild(this.root);
  }

  /** Call as a match starts. */
  start(): void {
    let seen = false;
    try {
      seen = this.storage?.getItem(FIRST_HINTS_KEY) === '1';
    } catch {
      // Storage blocked: show them.
    }
    this.left = seen ? [] : ['move', 'aim', 'weapon', 'fire'];
    this.base = null;
    this.root.style.display = 'none';
  }

  update(view: HintView, mode: CameraMode): void {
    if (this.left.length === 0) {
      this.root.style.display = 'none';
      return;
    }
    const unit = view.getActiveUnit();
    const mine = view.isLocalPlayerControllingTurn() && unit !== null && view.activeUnitId !== null;
    if (mine) this.notice(view, unit);
    const hint = mine && view.phase === 'ACTING' ? this.left[0] : undefined;
    this.root.style.display = hint ? 'flex' : 'none';
    if (!hint) return;
    const roping = view.activeTool?.kind === 'rope';
    const words = roping ? ropeText(mode) : hintText(hint, mode, view.selectedWeapon);
    if (this.text.textContent !== words) this.text.textContent = words;
    this.markSeen();
  }

  /** Crosses off whatever the player has done since their turn began. */
  private notice(view: HintView, unit: NonNullable<ReturnType<HintView['getActiveUnit']>>): void {
    const { x, z } = unit.pos;
    const b = this.base;
    if (!b || b.turn !== view.turnCount || b.unit !== view.activeUnitId) {
      this.base = {
        turn: view.turnCount, unit: view.activeUnitId!, x, z,
        yaw: unit.aimYaw, pitch: unit.aimPitch, weapon: view.selectedWeapon, hp: unit.hp,
      };
      this.last = { x, z };
      return;
    }
    // Walking turns the ball, so a new heading counts as aiming only while it stands still.
    const still = this.last !== null && Math.hypot(x - this.last.x, z - this.last.z) < 0.01;
    this.last = { x, z };
    if (!still) b.yaw = unit.aimYaw;
    // only on your own feet: a blast that throws you is not walking
    if (view.phase === 'ACTING' && Math.hypot(x - b.x, z - b.z) > 0.8) this.done('move');
    if (Math.abs(unit.aimPitch - b.pitch) > 0.08 || Math.abs(unit.aimYaw - b.yaw) > 0.08) this.done('aim');
    if (view.selectedWeapon !== b.weapon) this.done('weapon');
    // a turn that ends with you hurt ended by a fall or a mine, not by you firing
    const ended = view.phase === 'RETREAT' || view.phase === 'RESOLVING';
    if (view.isCharging || (ended && unit.hp >= b.hp)) this.done('fire');
  }

  private done(hint: Hint): void {
    this.left = this.left.filter((h) => h !== hint);
  }

  private markSeen(): void {
    try {
      this.storage?.setItem(FIRST_HINTS_KEY, '1');
    } catch {
      // Best-effort.
    }
  }
}
