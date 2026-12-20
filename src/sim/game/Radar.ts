import type { FogOfWar } from './FogOfWar';
import type { RadarScan, UnitState, Vec3 } from './Types';

export const RADAR_BEARING_JITTER = (10 * Math.PI) / 180;
export const RADAR_DISTANCE_STEP = 10;

/** One vague ping per living enemy the team cannot currently see. */
export function scanRadar(
  origin: Vec3,
  teamIndex: number,
  units: readonly UnitState[],
  fog: Pick<FogOfWar, 'isUnitVisibleToTeam'>,
  rng: () => number,
): RadarScan {
  const pings = [];
  for (const u of units) {
    if (!u.alive || u.teamIndex === teamIndex || fog.isUnitVisibleToTeam(teamIndex, u)) continue;
    const dx = u.pos.x - origin.x;
    const dz = u.pos.z - origin.z;
    pings.push({
      bearing: Math.atan2(dz, dx) + (rng() * 2 - 1) * RADAR_BEARING_JITTER,
      distance: Math.max(
        RADAR_DISTANCE_STEP,
        Math.round(Math.hypot(dx, dz) / RADAR_DISTANCE_STEP) * RADAR_DISTANCE_STEP,
      ),
    });
  }
  pings.sort((a, b) => a.bearing - b.bearing);
  return { origin: { ...origin }, pings };
}
