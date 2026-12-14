import * as THREE from 'three';
import { GRID_X, GRID_Z, INITIAL_WATER_LEVEL } from '../sim/game/Types';
import { FogTextureController } from './FogShader';
import { VoxelMesher } from './VoxelMesher';

const WATER_SEGMENTS = 48;
const WATER_LERP_RATE = 3.5;

const BACKDROP_HEX = '#e7d3be';
const WALNUT_MAIN_HEX = '#7c5132';
const WALNUT_TRIM_HEX = '#5a3921';
const SEABED_HEX = '#162838';

const FRAME_BOTTOM_Y = -2.0;
const FRAME_TOP_Y = 7.2;
const WATER_UNDERLAYER_Y = 1.2;

/**
 * Owns the Three.js WebGLRenderer, studio diorama lighting, wooden tabletop border frame,
 * animated translucent ocean with Sudden Death water level transitions, VoxelMesher group,
 * and WebGL context-lost recovery UX.
 */
export class DioramaScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly mesher: VoxelMesher;
  readonly fogTexture: FogTextureController;
  readonly canvas: HTMLCanvasElement;

  private readonly container: HTMLElement;
  private readonly waterGeometry: THREE.PlaneGeometry;
  private readonly waterMesh: THREE.Mesh;
  private readonly waterBaseX: Float32Array;
  private readonly waterBaseZ: Float32Array;
  private readonly disposables: Array<{ dispose(): void }> = [];

  private currentWaterLevel = INITIAL_WATER_LEVEL;
  private targetWaterLevel = INITIAL_WATER_LEVEL;
  private contextLost = false;
  private contextLostBanner: HTMLDivElement | null = null;

  private readonly handleContextLost: (event: Event) => void;
  private readonly handleContextRestored: () => void;
  private readonly handleWindowResize: () => void;

  constructor(container: HTMLElement) {
    this.container = container;

    // Renderer configured for crisp studio-lit voxel diorama
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    this.canvas = this.renderer.domElement;
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.container.appendChild(this.canvas);

    // Scene & studio tabletop backdrop
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(BACKDROP_HEX);
    this.scene.fog = new THREE.Fog(BACKDROP_HEX, 180, 340);

    // Camera with clean default tabletop diorama vantage
    const { width, height } = this.measureContainer();
    this.camera = new THREE.PerspectiveCamera(44, width / height, 0.15, 500);
    this.camera.position.set(148, 78, 148);
    this.camera.lookAt(GRID_X * 0.5, 10, GRID_Z * 0.5);
    this.renderer.setSize(width, height, false);

    // Studio lighting rig
    this.setupLighting();

    // GPU Fog of War shader texture (disabled by default during Setup preview)
    this.fogTexture = new FogTextureController();

    // Chunked AO voxel terrain group
    this.mesher = new VoxelMesher('temperate');
    this.fogTexture.applyToMaterial(this.mesher.getMaterial(), 'terrain');
    this.scene.add(this.mesher.group);

    // Physical wooden tabletop border frame & seabed slab
    this.buildTabletopFrame();

    // Animated stylized ocean + bright shallow turquoise under-layer
    const ocean = this.buildOcean();
    this.waterGeometry = ocean.waterGeometry;
    this.waterMesh = ocean.waterMesh;
    this.waterBaseX = ocean.baseX;
    this.waterBaseZ = ocean.baseZ;

    // WebGL context loss & restore listeners
    this.handleContextLost = (event: Event) => {
      event.preventDefault();
      this.contextLost = true;
      this.showContextLostBanner();
    };
    this.handleContextRestored = () => {
      this.contextLost = false;
      this.hideContextLostBanner();
      this.resize();
    };
    this.handleWindowResize = () => {
      this.resize();
    };

    this.canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    window.addEventListener('resize', this.handleWindowResize);
  }

  private measureContainer(): { width: number; height: number } {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth || 1);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight || 1);
    return { width, height };
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight('#fff8ee', '#8ea8c3', 0.95);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight('#fff5e4', 1.55);
    sun.position.set(115, 110, 95);
    sun.target.position.set(GRID_X * 0.5, 12, GRID_Z * 0.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -85;
    sun.shadow.camera.right = 85;
    sun.shadow.camera.top = 85;
    sun.shadow.camera.bottom = -85;
    sun.shadow.camera.near = 20;
    sun.shadow.camera.far = 280;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.04;
    this.scene.add(sun);
    this.scene.add(sun.target);

    const rim = new THREE.DirectionalLight('#b5d8ff', 0.35);
    rim.position.set(-45, 70, -40);
    rim.target.position.set(GRID_X * 0.5, 12, GRID_Z * 0.5);
    this.scene.add(rim);
    this.scene.add(rim.target);
  }

  private buildTabletopFrame(): void {
    const frameGroup = new THREE.Group();
    frameGroup.name = 'tabletop-border-frame';

    const walnutMat = new THREE.MeshStandardMaterial({
      color: WALNUT_MAIN_HEX,
      roughness: 0.72,
      metalness: 0.04,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: WALNUT_TRIM_HEX,
      roughness: 0.78,
      metalness: 0.05,
    });
    const seabedMat = new THREE.MeshLambertMaterial({
      color: SEABED_HEX,
    });
    this.disposables.push(walnutMat, trimMat, seabedMat);

    const addFrameTier = (
      thickness: number,
      yBottom: number,
      yTop: number,
      material: THREE.Material,
    ): void => {
      const height = yTop - yBottom;
      const cy = (yBottom + yTop) * 0.5;

      const nsGeo = new THREE.BoxGeometry(GRID_X + thickness * 2, height, thickness);
      const ewGeo = new THREE.BoxGeometry(thickness, height, GRID_Z);
      this.disposables.push(nsGeo, ewGeo);

      const north = new THREE.Mesh(nsGeo, material);
      north.position.set(GRID_X * 0.5, cy, -thickness * 0.5);

      const south = new THREE.Mesh(nsGeo, material);
      south.position.set(GRID_X * 0.5, cy, GRID_Z + thickness * 0.5);

      const west = new THREE.Mesh(ewGeo, material);
      west.position.set(-thickness * 0.5, cy, GRID_Z * 0.5);

      const east = new THREE.Mesh(ewGeo, material);
      east.position.set(GRID_X + thickness * 0.5, cy, GRID_Z * 0.5);

      for (const rail of [north, south, west, east]) {
        rail.castShadow = true;
        rail.receiveShadow = true;
        frameGroup.add(rail);
      }
    };

    // Stepped walnut molding framing [0..128] × [0..128] from y = -2.0 to y = 7.2
    addFrameTier(4.8, FRAME_BOTTOM_Y, -1.1, trimMat); // Lower plinth lip
    addFrameTier(4.2, -1.1, 6.6, walnutMat); // Main walnut rails
    addFrameTier(3.6, 6.6, FRAME_TOP_Y, trimMat); // Upper darker bevel cap

    // Dark seabed slab sealing beneath y = 0 flush with bottom of frame
    const seabedHeight = Math.abs(FRAME_BOTTOM_Y);
    const seabedGeo = new THREE.BoxGeometry(GRID_X, seabedHeight, GRID_Z);
    this.disposables.push(seabedGeo);

    const seabed = new THREE.Mesh(seabedGeo, seabedMat);
    seabed.position.set(GRID_X * 0.5, -seabedHeight * 0.5, GRID_Z * 0.5);
    seabed.receiveShadow = true;
    seabed.name = 'seabed-slab';
    frameGroup.add(seabed);

    this.scene.add(frameGroup);
  }

  private buildOcean(): {
    waterGeometry: THREE.PlaneGeometry;
    waterMesh: THREE.Mesh;
    baseX: Float32Array;
    baseZ: Float32Array;
  } {
    // Subtle turquoise shallow foam/depth under-layer at y = 1.2
    const underGeo = new THREE.PlaneGeometry(GRID_X, GRID_Z, 1, 1);
    underGeo.rotateX(-Math.PI / 2);
    const underMat = new THREE.MeshLambertMaterial({
      color: '#38d3c9',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.fogTexture.applyToMaterial(underMat, 'underwater');
    this.disposables.push(underGeo, underMat);

    const underMesh = new THREE.Mesh(underGeo, underMat);
    underMesh.position.set(GRID_X * 0.5, WATER_UNDERLAYER_Y, GRID_Z * 0.5);
    underMesh.receiveShadow = true;
    underMesh.renderOrder = 1;
    underMesh.name = 'ocean-shallow-underlayer';
    this.scene.add(underMesh);

    // Translucent azure water plane (128 × 128, 48 × 48 segments)
    const waterGeometry = new THREE.PlaneGeometry(GRID_X, GRID_Z, WATER_SEGMENTS, WATER_SEGMENTS);
    waterGeometry.rotateX(-Math.PI / 2);

    const posAttr = waterGeometry.attributes.position as THREE.BufferAttribute;
    const count = posAttr.count;
    const baseX = new Float32Array(count);
    const baseZ = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      baseX[i] = posAttr.getX(i);
      baseZ[i] = posAttr.getZ(i);
    }

    const waterMat = new THREE.MeshPhongMaterial({
      color: '#1e96d8',
      emissive: '#0a4366',
      emissiveIntensity: 0.22,
      specular: '#d8f3ff',
      shininess: 85,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.fogTexture.applyToMaterial(waterMat, 'ocean');
    this.disposables.push(waterGeometry, waterMat);

    const waterMesh = new THREE.Mesh(waterGeometry, waterMat);
    waterMesh.position.set(GRID_X * 0.5, INITIAL_WATER_LEVEL, GRID_Z * 0.5);
    waterMesh.receiveShadow = true;
    waterMesh.renderOrder = 2;
    waterMesh.name = 'ocean-surface';
    this.scene.add(waterMesh);

    return { waterGeometry, waterMesh, baseX, baseZ };
  }

  /** Sets the target ocean surface height (smoothly interpolated in `update`, or snapped immediately). */
  setWaterLevel(y: number, immediate = false): void {
    this.targetWaterLevel = y;
    if (immediate) {
      this.currentWaterLevel = y;
      this.waterMesh.position.y = y;
    }
  }

  /** Animates ocean wave undulation and smoothly lerps water height toward `targetWaterLevel`. */
  update(time: number, dt: number): void {
    const safeDt = Math.max(0, Math.min(dt, 0.1));
    const alpha = 1 - Math.exp(-WATER_LERP_RATE * safeDt);
    this.currentWaterLevel += (this.targetWaterLevel - this.currentWaterLevel) * alpha;
    this.waterMesh.position.y = this.currentWaterLevel;

    const posAttr = this.waterGeometry.attributes.position as THREE.BufferAttribute;
    const count = posAttr.count;
    const bx = this.waterBaseX;
    const bz = this.waterBaseZ;

    for (let i = 0; i < count; i++) {
      const x = bx[i];
      const z = bz[i];
      const wave =
        Math.sin(x * 0.14 + time * 1.65) * 0.14 +
        Math.cos(z * 0.17 - time * 1.25) * 0.11 +
        Math.sin((x + z) * 0.09 + time * 0.9) * 0.07;
      posAttr.setY(i, wave);
    }

    posAttr.needsUpdate = true;
    this.waterGeometry.computeVertexNormals();
  }

  /** Renders the scene unless the WebGL context is currently lost. */
  render(): void {
    if (this.contextLost) return;
    this.renderer.render(this.scene, this.camera);
  }

  /** Resizes the renderer and updates camera aspect ratio to match the container. */
  resize(): void {
    const { width, height } = this.measureContainer();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private showContextLostBanner(): void {
    if (!this.contextLostBanner) {
      const banner = document.createElement('div');
      banner.className = 'context-lost-banner';
      banner.setAttribute('role', 'alert');
      banner.textContent =
        'WebGL graphics context lost — waiting to restore. Please wait or reload the page if this persists.';
      this.container.appendChild(banner);
      this.contextLostBanner = banner;
    } else {
      this.contextLostBanner.style.display = 'block';
    }
  }

  private hideContextLostBanner(): void {
    if (this.contextLostBanner) {
      this.contextLostBanner.style.display = 'none';
    }
  }

  /** Releases all GPU resources, event listeners, and DOM elements owned by this scene. */
  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored, false);
    window.removeEventListener('resize', this.handleWindowResize);

    if (this.contextLostBanner && this.contextLostBanner.parentElement) {
      this.contextLostBanner.parentElement.removeChild(this.contextLostBanner);
    }
    this.contextLostBanner = null;

    this.mesher.dispose();
    this.fogTexture.dispose();

    for (const resource of this.disposables) {
      resource.dispose();
    }
    this.disposables.length = 0;

    this.renderer.dispose();
    if (this.canvas.parentElement) {
      this.canvas.parentElement.removeChild(this.canvas);
    }
  }
}
