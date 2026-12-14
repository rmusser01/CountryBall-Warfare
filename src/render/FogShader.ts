import * as THREE from 'three';
import { FOG_EXPLORED, FOG_VISIBLE } from '../sim/game/FogOfWar';
import { GRID_X, GRID_Z } from '../sim/game/Types';

const TARGET_UNEXPLORED = 0.0;
const TARGET_EXPLORED = 0.52;
const TARGET_VISIBLE = 1.0;
const FOG_LERP_RATE = 9.0;

/**
 * Manages the smoothly interpolated 128×128 GPU Fog of War DataTexture and
 * injects a safe world-XZ fragment shader hook into terrain and ocean materials.
 */
export class FogTextureController {
  readonly texture: THREE.DataTexture;

  private readonly smoothValues: Float32Array;
  private readonly gpuBytes: Uint8Array;
  private readonly uniforms: {
    uFogMap: { value: THREE.DataTexture };
    uFogEnabled: { value: number };
    uFogGridSize: { value: THREE.Vector2 };
  };
  private disposed = false;

  constructor() {
    const count = GRID_X * GRID_Z;
    this.smoothValues = new Float32Array(count);
    this.smoothValues.fill(TARGET_VISIBLE);

    this.gpuBytes = new Uint8Array(count);
    this.gpuBytes.fill(255);

    this.texture = new THREE.DataTexture(
      this.gpuBytes,
      GRID_X,
      GRID_Z,
      THREE.RedFormat,
      THREE.UnsignedByteType,
    );
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.flipY = false;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;

    this.uniforms = {
      uFogMap: { value: this.texture },
      uFogEnabled: { value: 0.0 },
      uFogGridSize: { value: new THREE.Vector2(GRID_X, GRID_Z) },
    };
  }

  /** Enables or disables the GPU fog shader globally (always 0 during Setup / Match Over). */
  setEnabled(enabled: boolean): void {
    this.uniforms.uFogEnabled.value = enabled ? 1.0 : 0.0;
  }

  isEnabled(): boolean {
    return this.uniforms.uFogEnabled.value > 0.5;
  }

  /** Immediately snaps the fog texture to match `fogGrid` (zero transition leak on team switch). */
  resetImmediate(fogGrid: Uint8Array | null): void {
    if (this.disposed) return;

    const len = this.gpuBytes.length;
    if (!fogGrid) {
      this.smoothValues.fill(TARGET_VISIBLE);
      this.gpuBytes.fill(255);
      this.texture.needsUpdate = true;
      return;
    }

    for (let i = 0; i < len; i++) {
      const state = fogGrid[i];
      const target =
        state === FOG_VISIBLE
          ? TARGET_VISIBLE
          : state === FOG_EXPLORED
            ? TARGET_EXPLORED
            : TARGET_UNEXPLORED;
      this.smoothValues[i] = target;
      this.gpuBytes[i] = Math.round(target * 255);
    }
    this.texture.needsUpdate = true;
  }

  /** Smoothly eases the fog texture toward `fogGrid` so vision clouds part organically at 60/120 FPS. */
  update(fogGrid: Uint8Array | null, dt: number): void {
    if (this.disposed || this.uniforms.uFogEnabled.value < 0.5) return;

    const len = this.gpuBytes.length;
    const blend = 1 - Math.exp(-FOG_LERP_RATE * Math.max(0, Math.min(dt, 0.1)));
    let changed = false;

    for (let i = 0; i < len; i++) {
      const state = fogGrid ? fogGrid[i] : FOG_VISIBLE;
      const target =
        state === FOG_VISIBLE
          ? TARGET_VISIBLE
          : state === FOG_EXPLORED
            ? TARGET_EXPLORED
            : TARGET_UNEXPLORED;

      let cur = this.smoothValues[i];
      const diff = target - cur;
      if (Math.abs(diff) > 0.002) {
        cur = Math.abs(diff) < 0.006 ? target : cur + diff * blend;
        this.smoothValues[i] = cur;
      }

      const byteVal = Math.max(0, Math.min(255, Math.round(cur * 255)));
      if (byteVal !== this.gpuBytes[i]) {
        this.gpuBytes[i] = byteVal;
        changed = true;
      }
    }

    if (changed) {
      this.texture.needsUpdate = true;
    }
  }

  /**
   * Hooks the world-XZ fog shader onto any Three.js standard/lambert/phong material
   * without relying on internal `#include <worldpos_vertex>` defines.
   */
  applyToMaterial(material: THREE.Material, cacheKeySuffix: string): void {
    const sharedUniforms = this.uniforms;
    material.customProgramCacheKey = () => `fog-of-war-${cacheKeySuffix}-v1`;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uFogMap = sharedUniforms.uFogMap;
      shader.uniforms.uFogEnabled = sharedUniforms.uFogEnabled;
      shader.uniforms.uFogGridSize = sharedUniforms.uFogGridSize;

      shader.vertexShader = `varying vec3 vFogWorldPos;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vFogWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

      shader.fragmentShader =
        `uniform sampler2D uFogMap;
uniform float uFogEnabled;
uniform vec2 uFogGridSize;
varying vec3 vFogWorldPos;\n${shader.fragmentShader}`.replace(
          '#include <tonemapping_fragment>',
          `if (uFogEnabled > 0.5) {
            vec2 fogUv = clamp(vFogWorldPos.xz / uFogGridSize, 0.004, 0.996);
            float fogVis = texture2D(uFogMap, fogUv).r;
            vec3 unexploredMist = vec3(0.11, 0.14, 0.19);
            float luma = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
            vec3 exploredDim = mix(vec3(luma), gl_FragColor.rgb, 0.44) * vec3(0.42, 0.48, 0.58);
            float tExplored = smoothstep(0.05, 0.48, fogVis);
            float tVisible = smoothstep(0.55, 0.96, fogVis);
            vec3 fogColor = mix(unexploredMist, exploredDim, tExplored);
            fogColor = mix(fogColor, gl_FragColor.rgb, tVisible);
            gl_FragColor.rgb = fogColor;
          }
          #include <tonemapping_fragment>`,
        );
    };
    material.needsUpdate = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.texture.dispose();
  }
}
