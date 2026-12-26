import * as THREE from 'three';
import { FOG_EXPLORED, FOG_VISIBLE } from '../sim/game/FogOfWar';
import { GRID_X, GRID_Z, type Vec3 } from '../sim/game/Types';

const TARGET_UNEXPLORED = 0.0;
const TARGET_EXPLORED = 0.52;
const TARGET_VISIBLE = 1.0;
const FOG_LERP_RATE = 9.0;

type ShaderSource = THREE.WebGLProgramParametersWithUniforms;

/** Adds a shader change to a material after any it already has; `key` keeps differently patched programs apart. */
export function chainShaderPatch(material: THREE.Material, key: string, patch: (shader: ShaderSource) => void): void {
  const before = material.onBeforeCompile;
  const keyBefore = Object.hasOwn(material, 'customProgramCacheKey') ? `${material.customProgramCacheKey()}|` : '';
  material.customProgramCacheKey = () => keyBefore + key;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    patch(shader);
  };
  material.needsUpdate = true;
}

/**
 * Manages the smoothly interpolated GPU Fog of War DataTexture (dynamically resizable
 * for 128/192/256 boards) and injects world-XZ fog + optional Tabletop 4×4 Bayer roof-cutaway
 * fragment shader hooks into terrain and ocean materials.
 */
export class FogTextureController {
  texture: THREE.DataTexture;

  private smoothValues: Float32Array;
  private gpuBytes: Uint8Array;
  private sizeX: number;
  private sizeZ: number;
  private readonly uniforms: {
    uFogMap: { value: THREE.DataTexture };
    uFogEnabled: { value: number };
    uFogOutline: { value: number };
    uFogGridSize: { value: THREE.Vector2 };
    uCutawayEnabled: { value: number };
    uCutawayPos: { value: THREE.Vector3 };
  };
  private disposed = false;

  constructor(sizeX = GRID_X, sizeZ = GRID_Z) {
    this.sizeX = sizeX;
    this.sizeZ = sizeZ;

    const count = sizeX * sizeZ;
    this.smoothValues = new Float32Array(count);
    this.smoothValues.fill(TARGET_VISIBLE);

    this.gpuBytes = new Uint8Array(count);
    this.gpuBytes.fill(255);

    this.texture = this.createDataTexture(this.gpuBytes, sizeX, sizeZ);

    this.uniforms = {
      uFogMap: { value: this.texture },
      uFogEnabled: { value: 0.0 },
      uFogOutline: { value: 1.0 },
      uFogGridSize: { value: new THREE.Vector2(sizeX, sizeZ) },
      uCutawayEnabled: { value: 0.0 },
      uCutawayPos: { value: new THREE.Vector3(0, 0, 0) },
    };
  }

  private createDataTexture(bytes: Uint8Array, width: number, height: number): THREE.DataTexture {
    const tex = new THREE.DataTexture(
      bytes,
      width,
      height,
      THREE.RedFormat,
      THREE.UnsignedByteType,
    );
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.flipY = false;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  /** Resizes the fog DataTexture for a new board size, disposing the old GPU texture. */
  resize(sizeX: number, sizeZ: number): void {
    if (this.disposed) return;
    if (sizeX === this.sizeX && sizeZ === this.sizeZ) return;

    this.texture.dispose();

    this.sizeX = sizeX;
    this.sizeZ = sizeZ;
    const count = sizeX * sizeZ;
    this.smoothValues = new Float32Array(count);
    this.smoothValues.fill(TARGET_VISIBLE);
    this.gpuBytes = new Uint8Array(count);
    this.gpuBytes.fill(255);

    this.texture = this.createDataTexture(this.gpuBytes, sizeX, sizeZ);
    this.uniforms.uFogMap.value = this.texture;
    this.uniforms.uFogGridSize.value.set(sizeX, sizeZ);
  }

  /** Enables or disables the GPU fog shader globally (always 0 during Setup / Match Over). */
  setEnabled(enabled: boolean): void {
    this.uniforms.uFogEnabled.value = enabled ? 1.0 : 0.0;
  }

  isEnabled(): boolean {
    return this.uniforms.uFogEnabled.value > 0.5;
  }

  /** Terrain shapes show under unexplored fog (off in Forts Mode so bases stay hidden). */
  setTerrainOutline(enabled: boolean): void {
    this.uniforms.uFogOutline.value = enabled ? 1.0 : 0.0;
  }

  isTerrainOutlineEnabled(): boolean {
    return this.uniforms.uFogOutline.value > 0.5;
  }

  /** Toggles the Tabletop-only 4×4 Bayer roof-cutaway cylinder centered on `focusPos`. */
  setCutaway(enabled: boolean, focusPos?: Vec3): void {
    this.uniforms.uCutawayEnabled.value = enabled ? 1.0 : 0.0;
    if (focusPos) {
      this.uniforms.uCutawayPos.value.set(focusPos.x, focusPos.y, focusPos.z);
    }
  }

  isCutawayEnabled(): boolean {
    return this.uniforms.uCutawayEnabled.value > 0.5;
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

    const srcLen = fogGrid.length;
    for (let i = 0; i < len; i++) {
      const state = i < srcLen ? fogGrid[i] : FOG_VISIBLE;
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
    const srcLen = fogGrid ? fogGrid.length : 0;
    const blend = 1 - Math.exp(-FOG_LERP_RATE * Math.max(0, Math.min(dt, 0.1)));
    let changed = false;

    for (let i = 0; i < len; i++) {
      const state = fogGrid && i < srcLen ? fogGrid[i] : FOG_VISIBLE;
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
   * Hooks the world-XZ fog shader (and optional Tabletop 4×4 Bayer roof-cutaway for terrain)
   * onto any Three.js standard/lambert/phong material without relying on internal
   * `#include <worldpos_vertex>` defines.
   */
  applyToMaterial(
    material: THREE.Material,
    cacheKeySuffix: string,
    enableCutaway = false,
    terrainOutline = false,
  ): void {
    const sharedUniforms = this.uniforms;
    const key = `fog-of-war-${cacheKeySuffix}-${enableCutaway ? 'cutaway-' : ''}${terrainOutline ? 'outline-' : ''}v2`;
    chainShaderPatch(material, key, (shader) => {
      shader.uniforms.uFogMap = sharedUniforms.uFogMap;
      shader.uniforms.uFogEnabled = sharedUniforms.uFogEnabled;
      shader.uniforms.uFogGridSize = sharedUniforms.uFogGridSize;
      if (terrainOutline) shader.uniforms.uFogOutline = sharedUniforms.uFogOutline;
      if (enableCutaway) {
        shader.uniforms.uCutawayEnabled = sharedUniforms.uCutawayEnabled;
        shader.uniforms.uCutawayPos = sharedUniforms.uCutawayPos;
      }

      shader.vertexShader = `varying vec3 vFogWorldPos;\n${terrainOutline ? 'varying vec3 vFogWorldNormal;\n' : ''}${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vFogWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;${
          terrainOutline ? '\n        vFogWorldNormal = normalize(mat3(modelMatrix) * objectNormal);' : ''
        }`,
      );

      const cutawayDecl = enableCutaway
        ? `uniform float uCutawayEnabled;\nuniform vec3 uCutawayPos;\n`
        : '';

      const cutawaySnippet = enableCutaway
        ? `if (uCutawayEnabled > 0.5) {
            float horizDist = length(vFogWorldPos.xz - uCutawayPos.xz);
            if (horizDist < 10.5) {
              if (vFogWorldPos.y > uCutawayPos.y + 2.8) {
                float edgeFade = 1.0 - smoothstep(8.0, 10.5, horizDist);
                float discardProb = 0.85 * edgeFade;
                vec2 bCoord = mod(floor(gl_FragCoord.xy), 4.0);
                float bx0 = mod(bCoord.x, 2.0);
                float by0 = mod(bCoord.y, 2.0);
                float bx1 = floor(bCoord.x * 0.5);
                float by1 = floor(bCoord.y * 0.5);
                float b2Lo = 2.0 * abs(bx0 - by0) + by0;
                float b2Hi = 2.0 * abs(bx1 - by1) + by1;
                float bayer = (4.0 * b2Lo + b2Hi + 0.5) / 16.0;
                if (bayer < discardProb) {
                  discard;
                }
                float rim = (1.0 - smoothstep(uCutawayPos.y + 2.8, uCutawayPos.y + 3.4, vFogWorldPos.y)) * edgeFade;
                gl_FragColor.rgb += vec3(0.24, 0.18, 0.09) * rim;
              } else {
                float innerBoost = 1.0 - smoothstep(8.5, 10.5, horizDist);
                gl_FragColor.rgb += (gl_FragColor.rgb * 0.22 + vec3(0.05, 0.055, 0.06)) * innerBoost;
              }
            }
          }\n`
        : '';

      const mistSnippet = terrainOutline
        ? `vec3 fogN = normalize(vFogWorldNormal);
            float faceShade = max(fogN.y, 0.0) * 1.0 + abs(fogN.x) * 0.6 + abs(fogN.z) * 0.45;
            vec3 unexploredMist = vec3(0.11, 0.14, 0.19) * mix(1.0, 0.7 + 0.9 * faceShade, uFogOutline);`
        : 'vec3 unexploredMist = vec3(0.11, 0.14, 0.19);';

      shader.fragmentShader =
        `uniform sampler2D uFogMap;
uniform float uFogEnabled;
uniform vec2 uFogGridSize;
${cutawayDecl}${terrainOutline ? 'uniform float uFogOutline;\nvarying vec3 vFogWorldNormal;\n' : ''}varying vec3 vFogWorldPos;\n${shader.fragmentShader}`.replace(
          '#include <tonemapping_fragment>',
          `${cutawaySnippet}if (uFogEnabled > 0.5) {
            vec2 fogUv = clamp(vFogWorldPos.xz / uFogGridSize, 0.004, 0.996);
            float fogVis = texture2D(uFogMap, fogUv).r;
            ${mistSnippet}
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
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.texture.dispose();
  }
}
