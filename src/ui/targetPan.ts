import type { Vec3, WeaponId } from '../sim/game/Types';

export function isSuperStrikeWeapon(
  weaponId: WeaponId,
): weaponId is 'obelisk' | 'orbital_laser' | 'bomb_500kg' {
  return weaponId === 'obelisk' || weaponId === 'orbital_laser' || weaponId === 'bomb_500kg';
}

export function isTabletopForcedWeapon(weaponId: WeaponId, sideView = false): boolean {
  if (sideView) return false; // Side View has one camera
  return (
    weaponId === 'airstrike' ||
    weaponId === 'napalm_strike' ||
    weaponId === 'teleport' ||
    weaponId === 'girder' ||
    isSuperStrikeWeapon(weaponId)
  );
}

/** True while the weapon needs a picked target, in either view (never the side-aware camera result). */
export function isAwaitingTarget(
  weaponId: WeaponId,
  homingTarget: Vec3 | null | undefined,
): boolean {
  if (isTabletopForcedWeapon(weaponId)) return true;
  return (weaponId === 'homing' || weaponId === 'falcon') && !homingTarget;
}

/** Edge scrolling: pointer within `margin` px of a screen edge pans that way. */
export function edgePanInput(
  x: number,
  y: number,
  width: number,
  height: number,
  margin = 24,
): { forward: -1 | 0 | 1; right: -1 | 0 | 1 } {
  const right = x < margin ? -1 : x > width - margin ? 1 : 0;
  const forward = y < margin ? 1 : y > height - margin ? -1 : 0;
  return { forward, right };
}

/**
 * What a drag does in the Tabletop and Side View cameras. 3D: turns the view around the ball, but left-drag
 * slides the map while a target is being picked. Middle and Shift drags always slide; Side View cannot turn.
 */
export function dragAction(
  mode: 'tabletop' | 'side',
  button: number,
  shift: boolean,
  picking: boolean,
): 'orbit' | 'pan' {
  if (button === 1 || shift) return 'pan';
  return button === 2 || (mode === 'tabletop' && !picking) ? 'orbit' : 'pan';
}

/** Only these cameras can roam free; behind and FPS stay glued to the ball. */
export function isFreeTargetCamera(mode: 'tabletop' | 'behind' | 'fps' | 'side'): boolean {
  return mode === 'tabletop' || mode === 'side';
}
