import * as THREE from 'three';
import type { Vec3 } from '../sim/game/Types';

// ponytail: throwaway spike. CPU-simulated THREE.Points fire, toggled with ?particles so it can be
// compared in play against the pooled-mesh fire. No tests; keep or drop after the owner plays it.

/** True when the page URL has ?particles: fire renders through FireParticles instead of meshes. */
export const PARTICLE_FIRE =
  typeof location !== 'undefined' && new URLSearchParams(location.search).has('particles');

const VERT = /* glsl */ `
attribute float size;
attribute vec4 rgba;
uniform float uHalfHeight;
varying vec4 vColor;
void main() {
  vColor = rgba;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * uHalfHeight * projectionMatrix[1][1] / -mv.z;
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
  Ember,
  Spark,
  Droplet,
  Flash,
  Smoke,
}

const G = 9.8;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const lin = (hex: string) => new THREE.Color(hex); // ColorManagement converts to linear

// Flame colour ramp: yellow -> orange -> red -> soot, in linear space (normal blending, so saturated)
const FLAME_STOPS = [lin('#ffe45c'), lin('#ff9a1f'), lin('#f0401a'), lin('#5c120b')];
const SMOLDER = lin('#a3220f');
const SPARK = lin('#ffe58a');
const SMOKE_LIGHT = lin('#6b6b73');
const SMOKE_DARK = lin('#2e2e33');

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
  private readonly kind: Uint8Array;
  private next = 0;
  private live = 0;
  /** Called with a droplet's position each frame it flies, to leave a burning trail. */
  trail: ((x: number, y: number, z: number) => void) | null = null;

  constructor(
    private readonly cap: number,
    blending: THREE.Blending,
    name: string,
  ) {
    this.pos = new Float32Array(cap * 3);
    this.rgba = new Float32Array(cap * 4);
    this.size = new Float32Array(cap);
    this.vel = new Float32Array(cap * 3);
    this.age = new Float32Array(cap);
    this.life = new Float32Array(cap);
    this.scale = new Float32Array(cap);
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
      blending,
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
    this.age[i] = 0;
    this.life[i] = life;
    this.scale[i] = scale;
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
      if (k === Kind.Flame || k === Kind.Ember) {
        vy += 2.4 * dt; // buoyant
        const drag = 1 - 2.5 * dt;
        vx *= drag;
        vz *= drag;
      } else if (k === Kind.Spark) {
        vy -= G * 0.45 * dt;
      } else if (k === Kind.Droplet) {
        vy -= G * 0.8 * dt;
        if (this.trail && Math.random() < 0.55) {
          this.trail(this.pos[p], this.pos[p + 1], this.pos[p + 2]);
        }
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
    } else if (k === Kind.Ember) {
      this.rgba[c] = SMOLDER.r;
      this.rgba[c + 1] = SMOLDER.g;
      this.rgba[c + 2] = SMOLDER.b;
      a = 0.6 * Math.min(1, t * 6) * (1 - t);
      size = s * (1 - 0.4 * t);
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
    this.rgba[c + 3] = a;
    this.size[i] = size;
  }

  clear(): void {
    this.life.fill(0);
    this.age.fill(0);
    this.size.fill(0);
    this.live = 0;
    this.geo.attributes.size.needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}

/** Particle fire: rising flame licks, sparks and smoke per ember, and a splash burst on shatter. */
export class FireParticles {
  readonly group = new THREE.Group();
  private readonly fire = new ParticlePool(4096, THREE.NormalBlending, 'fire-particles');
  private readonly smoke = new ParticlePool(768, THREE.NormalBlending, 'fire-smoke-particles');

  constructor() {
    this.group.name = 'particle-fire';
    // smoke first so fire draws over it
    this.smoke.points.renderOrder = 1;
    this.fire.points.renderOrder = 2;
    this.group.add(this.smoke.points, this.fire.points);
    this.fire.trail = (x, y, z) =>
      this.fire.spawn(Kind.Flame, x, y, z, rand(-0.2, 0.2), rand(0, 0.4), rand(-0.2, 0.2), rand(0.25, 0.4), rand(0.5, 0.8));
  }

  /** Emit this frame's particles for one visible ember. */
  emitEmber(pos: Vec3, flameScale: number, smoldering: boolean, dt: number): void {
    const n = (rate: number) => Math.floor(rate * dt + Math.random());
    if (smoldering) {
      for (let i = n(10); i > 0; i--) {
        this.fire.spawn(Kind.Ember, pos.x + rand(-0.3, 0.3), pos.y + 0.05, pos.z + rand(-0.3, 0.3), 0, rand(0.3, 0.6), 0, rand(0.5, 0.8), rand(0.5, 0.8));
      }
      for (let i = n(3); i > 0; i--) this.puff(pos, 0.3);
      return;
    }
    const s = Math.max(0.3, flameScale);
    for (let i = n(55); i > 0; i--) {
      const ang = Math.random() * Math.PI * 2;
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
        s * rand(0.9, 1.35),
      );
    }
    for (let i = n(4); i > 0; i--) {
      this.fire.spawn(Kind.Spark, pos.x, pos.y + 0.4, pos.z, rand(-1, 1), rand(2.5, 4.5), rand(-1, 1), rand(0.5, 0.9), rand(0.18, 0.26));
    }
    for (let i = n(4); i > 0; i--) this.puff(pos, 1.0);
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
      const ang = (i / drops) * Math.PI * 2 + Math.random() * 0.4;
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

  private puff(pos: Vec3, height: number): void {
    this.smoke.spawn(
      Kind.Smoke,
      pos.x + rand(-0.25, 0.25),
      pos.y + height,
      pos.z + rand(-0.25, 0.25),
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
  }

  clear(): void {
    this.fire.clear();
    this.smoke.clear();
  }

  dispose(): void {
    this.fire.dispose();
    this.smoke.dispose();
  }
}

function randomDir(): [number, number, number] {
  const z = rand(-1, 1);
  const a = Math.random() * Math.PI * 2;
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(a), z, r * Math.sin(a)];
}
