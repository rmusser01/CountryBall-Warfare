import * as THREE from 'three';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';
import { chainShaderPatch, type FogTextureController } from './FogShader';

const DEPTH_SPAN = 12; // blocks down to the darkest blue
const SHORE_SPAN = 4; // blocks out from land that foam can reach
const RECOMPUTE_SECONDS = 0.1;
const RIPPLE_PX = 128;

/**
 * Two bytes a column: how deep the sea is (255 = `DEPTH_SPAN` blocks or more), and how near land at the waterline is
 * (255 = here, 0 = `SHORE_SPAN` blocks away or more).
 */
export function computeShore(grid: VoxelGrid, waterLevel: number, out: Uint8Array): void {
  const { sizeX, sizeY, sizeZ } = grid;
  const data = grid.rawData();
  const layer = sizeX * sizeZ;
  // The block the surface cuts through. A draining sea eases down and stops a hair above its level, hence the margin
  const surfaceY = Math.ceil(waterLevel - 0.02) - 1;
  const shoreStep = 255 / SHORE_SPAN;

  for (let i = 0; i < layer; i++) {
    let y = Math.min(surfaceY, sizeY - 1);
    while (y >= 0 && data[y * layer + i] === 0) y--;
    const land = y === surfaceY;
    out[i * 2] = land ? 0 : Math.max(0, Math.min(255, Math.round(((waterLevel - y - 1) / DEPTH_SPAN) * 255)));
    out[i * 2 + 1] = land ? 255 : 0;
  }

  // Nearness spreads outwards in two sweeps, straight steps costing 1 and diagonal ones 1.4
  const spread = (i: number, from: number, cost: number): void => {
    const v = out[from * 2 + 1] - shoreStep * cost;
    if (v > out[i * 2 + 1]) out[i * 2 + 1] = v;
  };
  for (const dir of [1, -1]) {
    for (let n = 0; n < layer; n++) {
      const i = dir === 1 ? n : layer - 1 - n;
      const x = i % sizeX;
      const z = (i - x) / sizeX;
      const back = x - dir >= 0 && x - dir < sizeX;
      const ahead = x + dir >= 0 && x + dir < sizeX;
      if (back) spread(i, i - dir, 1);
      if (z - dir < 0 || z - dir >= sizeZ) continue;
      const row = i - dir * sizeX;
      spread(i, row, 1);
      if (back) spread(i, row - dir, 1.4);
      if (ahead) spread(i, row + dir, 1.4);
    }
  }
}

/** A repeating picture of small waves: slope in red and green, height in blue. */
function makeRipples(): THREE.DataTexture {
  const waves: Array<[fx: number, fy: number, phase: number, size: number]> = [];
  for (let i = 0; i < 14; i++) {
    const angle = i * 2.399963; // the golden angle, so no direction stands out
    const f = 2 + (i % 7);
    const fx = Math.round(Math.cos(angle) * f);
    const fy = Math.round(Math.sin(angle) * f);
    waves.push([fx, fy, i * 1.7, 1 / Math.hypot(fx, fy)]);
  }
  const data = new Uint8Array(RIPPLE_PX * RIPPLE_PX * 4);
  for (let i = 0; i < RIPPLE_PX * RIPPLE_PX; i++) {
    const u = ((i % RIPPLE_PX) / RIPPLE_PX) * Math.PI * 2;
    const v = (Math.floor(i / RIPPLE_PX) / RIPPLE_PX) * Math.PI * 2;
    let h = 0;
    let sx = 0;
    let sy = 0;
    for (const [fx, fy, phase, size] of waves) {
      const a = fx * u + fy * v + phase;
      h += Math.sin(a) * size;
      sx += Math.cos(a) * fx * size;
      sy += Math.cos(a) * fy * size;
    }
    const byte = (n: number): number => Math.max(0, Math.min(255, Math.round(127.5 + n * 127.5)));
    data.set([byte(sx / 6), byte(sy / 6), byte(h / 2.5), 255], i * 4);
  }
  const texture = new THREE.DataTexture(data, RIPPLE_PX, RIPPLE_PX);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function makeShoreTexture(sizeX: number, sizeZ: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Uint8Array(sizeX * sizeZ * 2), sizeX, sizeZ, THREE.RGFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/** The sea's look: shallow to deep colours, foam along land, moving ripples. Draws nothing itself. */
export class WaterLook {
  shoreTexture = makeShoreTexture(1, 1);
  private readonly ripples = makeRipples();
  private readonly uniforms = {
    uShore: { value: this.shoreTexture },
    uRipple: { value: this.ripples },
    uWaterTime: { value: 0 },
    uWaterY: { value: 0 },
  };
  private doneRevision = -1;
  private doneLevel = NaN;
  private doneAt = -Infinity;

  /** Call every frame. `revision` changes whenever the land does. */
  update(grid: VoxelGrid | null, revision: number, waterLevel: number, time: number): void {
    this.uniforms.uWaterTime.value = time;
    this.uniforms.uWaterY.value = waterLevel;
    if (!grid) return;
    const { width, height } = this.shoreTexture.image;
    const resized = width !== grid.sizeX || height !== grid.sizeZ;
    if (!resized) {
      if (revision === this.doneRevision && Math.abs(waterLevel - this.doneLevel) < 0.01) return;
      if (Math.abs(time - this.doneAt) < RECOMPUTE_SECONDS) return;
    } else {
      this.shoreTexture.dispose();
      this.shoreTexture = this.uniforms.uShore.value = makeShoreTexture(grid.sizeX, grid.sizeZ);
    }
    computeShore(grid, waterLevel, this.shoreTexture.image.data as Uint8Array);
    this.shoreTexture.needsUpdate = true;
    this.doneRevision = revision;
    this.doneLevel = waterLevel;
    this.doneAt = time;
  }

  /** Gives `material` the fog of war and, under it, the sea's look. */
  applyTo(material: THREE.MeshPhongMaterial, fog: FogTextureController): void {
    fog.applyToMaterial(material, 'ocean', false);
    chainShaderPatch(material, 'water-look', (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      // Side View's sea also has an upright front face, coloured by depth below the surface
      shader.vertexShader = `varying float vSeaFront;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n        vSeaFront = step(0.9, abs(normal.z));',
      );
      shader.fragmentShader = `#define OPEN_SEA_ALPHA 0.78
uniform sampler2D uShore;
uniform sampler2D uRipple;
uniform float uWaterTime;
uniform float uWaterY;
varying float vSeaFront;
${shader.fragmentShader}`
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
        bool seaFront = vSeaFront > 0.5;
        vec2 seaAt = vFogWorldPos.xz;
        vec2 seaPixel = (floor(seaAt * 8.0) + 0.5) / 8.0; // foam in the blocks' own pixel size
        vec2 shoreData = texture2D(uShore, seaPixel / uFogGridSize).rg;
        float below = max(uWaterY - vFogWorldPos.y, 0.0);
        // How well the sea is known here, and everywhere foam could have come from
        float seaKnown = 1.0;
        float seaNear = 1.0;
        if (uFogEnabled > 0.5) {
          seaKnown = texture2D(uFogMap, clamp(seaAt / uFogGridSize, 0.004, 0.996)).r;
          seaNear = seaKnown;
          for (int i = 0; i < 8; i++) {
            float turn = float(i) * 0.7853982;
            vec2 there = seaAt + vec2(cos(turn), sin(turn)) * 4.0;
            seaNear = min(seaNear, texture2D(uFogMap, clamp(there / uFogGridSize, 0.004, 0.996)).r);
          }
          seaKnown = smoothstep(0.05, 0.48, seaKnown);
          seaNear = smoothstep(0.05, 0.48, seaNear);
        }
        // Side View's front stops short of the darkest blue, so balls under water stand out
        float seaDepth = seaFront
          ? min(below / 12.0, 0.55)
          : mix(
              texture2D(uShore, (floor(seaAt) + 0.5) / uFogGridSize).r, // this column alone, telling nothing of the next
              texture2D(uShore, seaAt / uFogGridSize).r,
              seaNear
            );
        vec3 rippleA = texture2D(uRipple, seaAt / 26.0 + uWaterTime * vec2(0.013, 0.009)).rgb;
        vec3 rippleB = texture2D(uRipple, seaAt.yx / 11.0 - uWaterTime * vec2(0.021, 0.014)).rgb;
        vec3 seaColor = mix(vec3(0.17, 0.72, 0.68), vec3(0.02, 0.33, 0.62), smoothstep(0.0, 0.3, seaDepth));
        seaColor = mix(seaColor, vec3(0.008, 0.13, 0.36), smoothstep(0.25, 1.0, seaDepth));
        diffuseColor.rgb = seaColor;
        diffuseColor.a = seaFront ? OPEN_SEA_ALPHA : mix(0.5, OPEN_SEA_ALPHA, smoothstep(0.0, 0.25, seaDepth));
        float foam;
        if (seaFront) {
          float crest = 0.22 + 0.13 * sin(floor(vFogWorldPos.x * 8.0) / 8.0 * 1.3 + uWaterTime * 1.6);
          foam = 1.0 - step(crest, floor(below * 8.0) / 8.0);
        } else {
          float swell = texture2D(uRipple, seaPixel / 9.0 + uWaterTime * vec2(0.03, -0.02)).b;
          float offShore = (1.0 - shoreData.g) * 4.0;
          float edge = 0.75 + swell * 0.6;
          // Land level with the sea gets a thin film of water as the waves pass over
          diffuseColor.a = mix(0.28, diffuseColor.a, step(0.42, offShore));
          float outer = 1.7 + swell * 1.1 + 0.25 * sin(uWaterTime * 0.8);
          foam = offShore < 0.42 ? 0.0 : offShore < edge ? 1.0 : (abs(offShore - outer) < 0.13 && swell > 0.45 ? 0.5 : 0.0);
        }
        foam *= seaNear; // foam beside the mist would give away a coast inside it
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.97, 1.0), foam * 0.85);
        diffuseColor.a = mix(diffuseColor.a, 0.92, foam);
        // Nothing under the mist may show through as a thinner or thicker sea
        diffuseColor.a = mix(OPEN_SEA_ALPHA, diffuseColor.a, seaKnown);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
        if (!seaFront) {
          vec2 slope = (rippleA.rg + rippleB.rg - 1.0) * 0.2 * (1.0 - foam);
          normal = normalize(normal + (viewMatrix * vec4(-slope.x, 0.0, -slope.y, 0.0)).xyz);
        }`,
        )
        .replace(
          '#include <opaque_fragment>',
          `if (!seaFront) {
          float glance = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 4.0);
          outgoingLight = mix(outgoingLight, vec3(0.62, 0.8, 0.92), glance * 0.35 * (1.0 - foam));
        }
        #include <opaque_fragment>`,
        );
    });
  }

  dispose(): void {
    this.shoreTexture.dispose();
    this.ripples.dispose();
  }
}
