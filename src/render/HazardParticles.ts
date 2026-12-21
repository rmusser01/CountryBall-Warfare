import * as THREE from 'three';
import { UNIT_COLLISION_RADIUS } from '../sim/game/Types';
import type { FireEmberState, GasCloudState, Vec3 } from '../sim/game/Types';
import {
  FIRE_EMBER_BURN_RADIUS,
  GAS_CLOUD_VERTICAL_SCALE,
  GAS_WIND_DRIFT_FACTOR,
} from '../sim/game/HazardSystem';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';

// CPU-simulated THREE.Points for fire (a carpet over the whole burn area) and gas (a haze that fills
// the cloud volume).

export const FIRE_POOL_SIZE = 4096;
export const SMOKE_POOL_SIZE = 768;
export const GAS_POOL_SIZE = 2048;
/** How far inside a gas cloud's edge the haze centres stay, so soft sprites do not spill past it. */
export const GAS_HAZE_INSET = 1.5;
/** Multiplies every per-second particle rate; one-shot bursts are not scaled. */
export const PARTICLE_DENSITY = 1;
/** Gas haze puffs per second per cloud (prewarm spawns 2.4 s worth). */
export const GAS_RATE = 110;

const VERT = /* glsl */ `
attribute float size;
attribute vec4 rgba;
uniform float uHalfHeight;
varying vec4 vColor;
void main() {
  vColor = rgba;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vColor.a *= smoothstep(0.6, 2.0, -mv.z);
  gl_PointSize = min(size * uHalfHeight * projectionMatrix[1][1] / -mv.z, uHalfHeight * 0.3);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
varying vec4 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = vColor.a * (1.0 - smoothstep(0.15, 1.0, d));
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor.rgb, a);
  #include <colorspace_fragment>
}`;

const enum Kind {
  Flame,
  Spark,
  Droplet,
  Flash,
  Smoke,
  Gas,
}

const G = 9.8;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const lin = (hex: string) => new THREE.Color(hex); // ColorManagement converts to linear

// Flame colour ramp: yellow -> orange -> red -> soot, in linear space (normal blending, so saturated)
const FLAME_STOPS = [lin('#ffe45c'), lin('#ff9a1f'), lin('#f0401a'), lin('#5c120b')];
const SPARK = lin('#ffe58a');
const SMOKE_LIGHT = lin('#6b6b73');
const SMOKE_DARK = lin('#2e2e33');
const GAS_NEAR = lin('#a3e635');
const GAS_FAR = lin('#65a30d');

/** One THREE.Points with a fixed ring buffer; the oldest particle is overwritten when full. */
class ParticlePool {
  readonly points: THREE.Points;
  private readonly geo = new THREE.BufferGeometry();
  private readonly mat: THREE.ShaderMaterial;
  private readonly pos: Float32Array;
  private readonly rgba: Float32Array;
  private readonly size: Float32Array;
  private readonly vel: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly scale: Float32Array;
  private readonly fade: Float32Array;
  private readonly drift: Float32Array; // seconds of undamped wind drift left
  driftX = 0;
  driftZ = 0;
  private readonly kind: Uint8Array;
  private next = 0;
  private live = 0;
  get liveCount(): number {
    return this.live;
  }

  /** Called with a droplet's position each frame it flies, to leave a burning trail. */
  trail: ((x: number, y: number, z: number) => void) | null = null;

  constructor(
    private readonly cap: number,
    name: string,
  ) {
    this.pos = new Float32Array(cap * 3);
    this.rgba = new Float32Array(cap * 4);
    this.size = new Float32Array(cap);
    this.vel = new Float32Array(cap * 3);
    this.age = new Float32Array(cap);
    this.life = new Float32Array(cap);
    this.scale = new Float32Array(cap);
    this.fade = new Float32Array(cap);
    this.drift = new Float32Array(cap);
    this.kind = new Uint8Array(cap);
    const dyn = (arr: Float32Array, n: number) =>
      new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', dyn(this.pos, 3));
    this.geo.setAttribute('rgba', dyn(this.rgba, 4));
    this.geo.setAttribute('size', dyn(this.size, 1));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uHalfHeight: { value: 400 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.name = name;
    this.points.frustumCulled = false;
    const buf = new THREE.Vector2();
    this.points.onBeforeRender = (renderer) => {
      this.mat.uniforms.uHalfHeight.value = renderer.getDrawingBufferSize(buf).y * 0.5;
    };
  }

  spawn(
    kind: Kind,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    scale: number,
    fade = 1,
    age = 0,
    drift = 0,
  ): void {
    const i = this.next;
    this.next = (i + 1) % this.cap;
    if (!(this.age[i] < this.life[i])) this.live++;
    this.kind[i] = kind;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.age[i] = age;
    this.life[i] = life;
    this.scale[i] = scale;
    this.fade[i] = fade;
    this.drift[i] = drift;
  }

  update(dt: number): void {
    if (this.live === 0) return;
    let live = 0;
    for (let i = 0; i < this.cap; i++) {
      if (!(this.age[i] < this.life[i])) continue;
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (t >= 1) {
        this.size[i] = 0;
        this.rgba[i * 4 + 3] = 0;
        continue;
      }
      live++;
      const p = i * 3;
      const k = this.kind[i];
      let vx = this.vel[p];
      let vy = this.vel[p + 1];
      let vz = this.vel[p + 2];
      if (k === Kind.Flame) {
        vy += 2.4 * dt; // buoyant
        const drag = 1 - 2.5 * dt;
        vx *= drag;
        vz *= drag;
      } else if (k === Kind.Spark) {
        vy -= G * 0.45 * dt;
      } else if (k === Kind.Droplet) {
        vy -= G * 0.8 * dt;
        if (this.trail && Math.random() < 30 * PARTICLE_DENSITY * dt) {
          this.trail(this.pos[p], this.pos[p + 1], this.pos[p + 2]);
        }
      } else if (k === Kind.Gas) {
        const drag = 1 - 0.3 * dt;
        vx *= drag;
        vy *= drag;
        vz *= drag;
      } else if (k === Kind.Flash) {
        const drag = 1 - 5 * dt;
        vx *= drag;
        vy = vy * drag + 1.2 * dt;
        vz *= drag;
      } else {
        vy += 0.25 * dt;
        const drag = 1 - 0.8 * dt;
        vx *= drag;
        vz *= drag;
      }
      this.vel[p] = vx;
      this.vel[p + 1] = vy;
      this.vel[p + 2] = vz;
      this.pos[p] += vx * dt;
      this.pos[p + 1] += vy * dt;
      this.pos[p + 2] += vz * dt;
      const d = Math.min(dt, this.drift[i]);
      if (d > 0) {
        this.pos[p] += this.driftX * d;
        this.pos[p + 2] += this.driftZ * d;
        this.drift[i] -= d;
      }
      this.look(i, k, t);
    }
    this.live = live;
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.rgba.needsUpdate = true;
    this.geo.attributes.size.needsUpdate = true;
  }

  private look(i: number, k: Kind, t: number): void {
    const s = this.scale[i];
    const c = i * 4;
    let a: number;
    let size: number;
    if (k === Kind.Flame || k === Kind.Flash || k === Kind.Droplet) {
      // walk the 4-stop ramp; flashes run hotter (start further up the ramp for less time)
      const f = Math.min(2.999, t * 3);
      const j = Math.floor(f);
      const u = f - j;
      const c0 = FLAME_STOPS[j];
      const c1 = FLAME_STOPS[j + 1];
      this.rgba[c] = c0.r + (c1.r - c0.r) * u;
      this.rgba[c + 1] = c0.g + (c1.g - c0.g) * u;
      this.rgba[c + 2] = c0.b + (c1.b - c0.b) * u;
      if (k === Kind.Flash) {
        a = 0.95 * (1 - t) * (1 - t);
        size = s * (0.6 + 1.4 * Math.sqrt(t));
      } else if (k === Kind.Droplet) {
        a = 1 - t * t * t;
        size = s * (1 - 0.5 * t);
      } else {
        a = 0.95 * Math.min(1, t * 10) * (1 - t * t);
        size = s * (1 - 0.65 * t);
      }
    } else if (k === Kind.Gas) {
      this.rgba[c] = GAS_NEAR.r + (GAS_FAR.r - GAS_NEAR.r) * t;
      this.rgba[c + 1] = GAS_NEAR.g + (GAS_FAR.g - GAS_NEAR.g) * t;
      this.rgba[c + 2] = GAS_NEAR.b + (GAS_FAR.b - GAS_NEAR.b) * t;
      a = 0.32 * Math.min(1, 4 * t) * (1 - t);
      size = s;
    } else if (k === Kind.Spark) {
      this.rgba[c] = SPARK.r;
      this.rgba[c + 1] = SPARK.g;
      this.rgba[c + 2] = SPARK.b;
      a = 1 - t;
      size = s * (1 - 0.6 * t);
    } else {
      this.rgba[c] = SMOKE_LIGHT.r + (SMOKE_DARK.r - SMOKE_LIGHT.r) * t;
      this.rgba[c + 1] = SMOKE_LIGHT.g + (SMOKE_DARK.g - SMOKE_LIGHT.g) * t;
      this.rgba[c + 2] = SMOKE_LIGHT.b + (SMOKE_DARK.b - SMOKE_LIGHT.b) * t;
      a = 0.5 * Math.min(1, t * 4) * (1 - t);
      size = s * (0.5 + 1.5 * t);
    }
    this.rgba[c + 3] = a * this.fade[i];
    this.size[i] = size;
  }

  clear(): void {
    this.life.fill(0);
    this.age.fill(0);
    this.size.fill(0);
    this.rgba.fill(0);
    this.live = 0;
    this.geo.attributes.size.needsUpdate = true;
    this.geo.attributes.rgba.needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}

const TAU = Math.PI * 2;
const scratch: Vec3 = { x: 0, y: 0, z: 0 };
const lip: Vec3 = { x: 0, y: 0, z: 0 };

/**
 * Where a ball dropped at (x, z) comes to rest (centre y), mirroring the sim's resting rule: every
 * column whose footprint is within the ball radius holds it up at y + 1 + sqrt(R^2 - h^2).
 * Scans [topBlockY - 3, topBlockY + 1] (so a wall's second block counts); returns -Infinity when no
 * column has a solid block there. `support`, when given, gets the nearest point of the winning
 * column's top face.
 */
export function ballRestY(grid: VoxelGrid, x: number, z: number, topBlockY: number, support?: Vec3): number {
  const r = UNIT_COLLISION_RADIUS;
  let best = -Infinity;
  for (let ix = Math.floor(x - r); ix <= Math.floor(x + r); ix++) {
    for (let iz = Math.floor(z - r); iz <= Math.floor(z + r); iz++) {
      const hx = x - Math.min(ix + 1, Math.max(ix, x));
      const hz = z - Math.min(iz + 1, Math.max(iz, z));
      const h2 = hx * hx + hz * hz;
      if (h2 >= r * r) continue;
      for (let y = topBlockY + 1; y >= topBlockY - 3; y--) {
        if (grid.isSolid(ix, y, iz)) {
          const rest = y + 1 + Math.sqrt(r * r - h2);
          if (rest > best) {
            best = rest;
            if (support) {
              support.x = Math.min(ix + 1, Math.max(ix, x));
              support.y = y + 1;
              support.z = Math.min(iz + 1, Math.max(iz, z));
            }
          }
          break;
        }
      }
    }
  }
  return best;
}

/**
 * Picks a point in an ember's burn disc and reports whether a ball dropped there would burn
 * (rests within the burn radius and above water). `out` gets the ground (or water surface) point.
 */
export function sampleBurnSpot(
  grid: VoxelGrid,
  center: Vec3,
  waterLevel: number,
  u1: number,
  u2: number,
  out: Vec3,
): boolean {
  const r = FIRE_EMBER_BURN_RADIUS * Math.sqrt(u1);
  const th = TAU * u2;
  const x = center.x + r * Math.cos(th);
  const z = center.z + r * Math.sin(th);
  const fy = Math.floor(center.y);
  let sy = NaN;
  for (let y = fy - 1; y >= fy - 3; y--) {
    if (grid.isSolid(x, y, z) && !grid.isSolid(x, y + 1, z)) {
      sy = y + 1;
      break;
    }
  }
  const restY = ballRestY(grid, x, z, fy, lip);
  if (!(restY > waterLevel)) return false;
  if (Math.hypot(x - center.x, z - center.z, restY - center.y) > FIRE_EMBER_BURN_RADIUS) return false;
  if (Number.isNaN(sy)) {
    // no ground under the spot within 3 blocks: draw on the lip the ball would perch on
    out.x = lip.x;
    out.y = Math.max(lip.y, waterLevel);
    out.z = lip.z;
    return true;
  }
  out.x = x;
  out.y = Math.max(sy, waterLevel);
  out.z = z;
  return true;
}

/** A point uniform inside the cloud's inset ellipsoid; direction from (u1, u2), distance cbrt(u3). */
export function sampleGasPoint(
  cloud: Pick<GasCloudState, 'pos' | 'radius'>,
  u1: number,
  u2: number,
  u3: number,
  out: Vec3,
): void {
  const rh = Math.max(0.5, cloud.radius - GAS_HAZE_INSET);
  const rv = Math.max(0.5, cloud.radius * GAS_CLOUD_VERTICAL_SCALE - GAS_HAZE_INSET);
  const dy = 1 - 2 * u1;
  const ring = Math.sqrt(1 - dy * dy);
  const a = TAU * u2;
  const d = Math.cbrt(u3);
  out.x = cloud.pos.x + ring * Math.cos(a) * rh * d;
  out.y = cloud.pos.y + dy * rv * d;
  out.z = cloud.pos.z + ring * Math.sin(a) * rh * d;
}

/** Particle fire and gas: flame carpets over burn areas, droplet bursts, and haze that fills gas clouds. */
export class HazardParticles {
  readonly group = new THREE.Group();
  private readonly fire = new ParticlePool(FIRE_POOL_SIZE, 'fire-particles');
  private readonly smoke = new ParticlePool(SMOKE_POOL_SIZE, 'fire-smoke-particles');
  private readonly gas = new ParticlePool(GAS_POOL_SIZE, 'gas-particles');

  constructor() {
    this.group.name = 'hazard-particles';
    // gas behind smoke behind fire
    this.gas.points.renderOrder = 3;
    this.smoke.points.renderOrder = 4;
    this.fire.points.renderOrder = 5;
    this.group.add(this.gas.points, this.smoke.points, this.fire.points);
    this.fire.trail = (x, y, z) =>
      this.fire.spawn(Kind.Flame, x, y, z, rand(-0.2, 0.2), rand(0, 0.4), rand(-0.2, 0.2), rand(0.25, 0.4), rand(0.5, 0.8));
  }

  /** Emit this frame's particles for one visible ember. */
  emitEmber(
    ember: Pick<FireEmberState, 'pos' | 'grounded' | 'life'>,
    grid: VoxelGrid,
    waterLevel: number,
    dt: number,
  ): void {
    const pos = ember.pos;
    const burnOut = Math.min(1, ember.life);
    for (let i = rate(40, dt); i > 0; i--) {
      const ang = Math.random() * TAU;
      const r = Math.sqrt(Math.random()) * 0.38;
      this.fire.spawn(
        Kind.Flame,
        pos.x + Math.cos(ang) * r,
        pos.y + rand(0, 0.15),
        pos.z + Math.sin(ang) * r,
        -Math.cos(ang) * r * 0.8, // lean in so the flame tapers to a tip
        rand(0.9, 1.7),
        -Math.sin(ang) * r * 0.8,
        rand(0.45, 0.75),
        rand(0.9, 1.35) * burnOut,
      );
    }
    if (!ember.grounded) return;
    for (let i = rate(130, dt); i > 0; i--) {
      if (!sampleBurnSpot(grid, pos, waterLevel, Math.random(), Math.random(), scratch)) continue;
      this.fire.spawn(
        Kind.Flame,
        scratch.x,
        scratch.y + rand(0, 0.15),
        scratch.z,
        rand(-0.15, 0.15),
        rand(0.9, 1.7),
        rand(-0.15, 0.15),
        rand(0.45, 0.75),
        rand(0.85, 1.3) * burnOut,
      );
    }
    for (let i = rate(6, dt); i > 0; i--) {
      if (!sampleBurnSpot(grid, pos, waterLevel, Math.random(), Math.random(), scratch)) continue;
      this.puff(scratch.x, scratch.y + 0.8, scratch.z);
    }
    for (let i = rate(4, dt); i > 0; i--) {
      this.fire.spawn(Kind.Spark, pos.x, pos.y + 0.4, pos.z, rand(-1, 1), rand(2.5, 4.5), rand(-1, 1), rand(0.5, 0.9), rand(0.18, 0.26));
    }
  }

  /** Emit this frame's haze for a gas cloud. `prewarm` fills the volume at once (cloud just seen). */
  emitGasCloud(
    cloud: Pick<GasCloudState, 'pos' | 'radius' | 'life'>,
    fade: number,
    wind: { x: number; z: number },
    grid: VoxelGrid,
    waterLevel: number,
    dt: number,
    prewarm = false,
  ): void {
    const n = prewarm ? Math.round(GAS_RATE * 2.4 * PARTICLE_DENSITY) : rate(GAS_RATE, dt);
    // ponytail: one wind for every cloud, as in the sim (global wind, fixed during a turn)
    this.gas.driftX = wind.x * GAS_WIND_DRIFT_FACTOR;
    this.gas.driftZ = wind.z * GAS_WIND_DRIFT_FACTOR;
    for (let i = 0; i < n; i++) {
      sampleGasPoint(cloud, Math.random(), Math.random(), Math.random(), scratch);
      if (scratch.y < waterLevel || grid.isSolid(scratch.x, scratch.y, scratch.z)) continue;
      const life = rand(2, 2.8);
      this.gas.spawn(
        Kind.Gas,
        scratch.x,
        scratch.y,
        scratch.z,
        rand(-0.12, 0.12),
        rand(-0.04, 0.12),
        rand(-0.12, 0.12),
        life,
        rand(2.2, 3.2),
        fade,
        prewarm ? Math.random() * life : 0,
        Math.max(0, cloud.life),
      );
    }
  }

  /** Gas canister burst: puffs flung out to the haze edge. */
  gasBurst(pos: Vec3, radius: number): void {
    const reach = Math.max(0.5, radius - GAS_HAZE_INSET);
    for (let i = 0; i < 48; i++) {
      const [dx, dy, dz] = randomDir();
      const life = rand(1.2, 1.8);
      const sp = reach / (life * 0.85); // drag eats about 15% of the travel
      this.gas.spawn(Kind.Gas, pos.x, pos.y, pos.z, dx * sp, dy * sp * GAS_CLOUD_VERTICAL_SCALE, dz * sp, life, rand(1.4, 2.2));
    }
  }

  /** Napalm canister shatter: hot flash, a fountain of burning droplets with trails, sparks, smoke. */
  burst(pos: Vec3, count: number): void {
    const y = pos.y + 0.4;
    for (let i = 0; i < 16; i++) {
      const [dx, dy, dz] = randomDir();
      const sp = rand(1.5, 4);
      this.fire.spawn(Kind.Flash, pos.x, y, pos.z, dx * sp, Math.abs(dy) * sp, dz * sp, rand(0.35, 0.55), rand(2.2, 3.4));
    }
    const drops = Math.max(36, Math.min(64, Math.round(count * 4)));
    for (let i = 0; i < drops; i++) {
      const ang = (i / drops) * TAU + Math.random() * 0.4;
      const sp = rand(3, 9);
      this.fire.spawn(Kind.Droplet, pos.x, y, pos.z, Math.cos(ang) * sp, rand(4, 10), Math.sin(ang) * sp, rand(0.6, 0.95), rand(0.45, 0.65));
    }
    for (let i = 0; i < 28; i++) {
      const [dx, dy, dz] = randomDir();
      const sp = rand(5, 10);
      this.fire.spawn(Kind.Spark, pos.x, y, pos.z, dx * sp, Math.abs(dy) * sp + 2, dz * sp, rand(0.4, 0.8), rand(0.18, 0.26));
    }
    for (let i = 0; i < 10; i++) {
      this.smoke.spawn(Kind.Smoke, pos.x + rand(-0.8, 0.8), y + rand(0.3, 1.2), pos.z + rand(-0.8, 0.8), rand(-0.4, 0.4), rand(1.2, 2.2), rand(-0.4, 0.4), rand(1.6, 2.4), rand(1.4, 2.2));
    }
  }

  private puff(x: number, y: number, z: number): void {
    this.smoke.spawn(
      Kind.Smoke,
      x + rand(-0.25, 0.25),
      y,
      z + rand(-0.25, 0.25),
      rand(-0.15, 0.15),
      rand(0.9, 1.4),
      rand(-0.15, 0.15),
      rand(1.4, 2.0),
      rand(0.8, 1.2),
    );
  }

  update(dt: number): void {
    this.fire.update(dt);
    this.smoke.update(dt);
    this.gas.update(dt);
  }

  liveCounts(): { fire: number; smoke: number; gas: number } {
    return { fire: this.fire.liveCount, smoke: this.smoke.liveCount, gas: this.gas.liveCount };
  }

  clear(): void {
    this.fire.clear();
    this.smoke.clear();
    this.gas.clear();
  }

  dispose(): void {
    this.fire.dispose();
    this.smoke.dispose();
    this.gas.dispose();
  }
}

/** Whole particles to spawn this frame for a per-second rate (density-scaled, fractional part random). */
function rate(perSecond: number, dt: number): number {
  return Math.floor(perSecond * PARTICLE_DENSITY * dt + Math.random());
}

function randomDir(): [number, number, number] {
  const z = rand(-1, 1);
  const a = Math.random() * TAU;
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(a), z, r * Math.sin(a)];
}
