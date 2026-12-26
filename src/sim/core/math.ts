// Small maths shared by the whole game.
import type { Vec3 } from './Types';

export const DEG_TO_RAD = Math.PI / 180;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function wrapAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  const twoPi = Math.PI * 2;
  const r = ((((a + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
  return r === -Math.PI ? Math.PI : r;
}

export function scale3(v: Vec3, k: number): Vec3 {
  return { x: v.x * k, y: v.y * k, z: v.z * k };
}

export function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len <= 1e-8) {
    return { x: 0, y: 1, z: 0 };
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function getAimDirection(yaw: number, pitch: number): Vec3 {
  const cosP = Math.cos(pitch);
  return {
    x: Math.sin(yaw) * cosP,
    y: Math.sin(pitch),
    z: Math.cos(yaw) * cosP,
  };
}

export function distance3(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function rotateDirectionToward(curDir: Vec3, targetDir: Vec3, maxAngle: number): Vec3 {
  const dot = clamp(
    curDir.x * targetDir.x + curDir.y * targetDir.y + curDir.z * targetDir.z,
    -1,
    1,
  );
  const angle = Math.acos(dot);
  if (angle <= maxAngle || angle < 1e-6) {
    return targetDir;
  }
  if (angle < Math.PI - 1e-4) {
    const sinA = Math.sin(angle);
    const w0 = Math.sin(angle - maxAngle) / sinA;
    const w1 = Math.sin(maxAngle) / sinA;
    return normalize3({
      x: curDir.x * w0 + targetDir.x * w1,
      y: curDir.y * w0 + targetDir.y * w1,
      z: curDir.z * w0 + targetDir.z * w1,
    });
  }
  const ref = Math.abs(curDir.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const ortho = normalize3({
    x: curDir.y * ref.z - curDir.z * ref.y,
    y: curDir.z * ref.x - curDir.x * ref.z,
    z: curDir.x * ref.y - curDir.y * ref.x,
  });
  const c = Math.cos(maxAngle);
  const s = Math.sin(maxAngle);
  return normalize3({
    x: curDir.x * c + ortho.x * s,
    y: curDir.y * c + ortho.y * s,
    z: curDir.z * c + ortho.z * s,
  });
}
