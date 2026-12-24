import * as THREE from 'three';
import { GRID_X, GRID_Y, GRID_Z, INITIAL_WATER_LEVEL } from '../sim/game/Types';
import { FogTextureController } from './FogShader';
import { VoxelMesher } from './VoxelMesher';

const WATER_LERP_RATE = 3.5;

const BACKDROP_HEX = '#e7d3be';
const WALNUT_MAIN_HEX = '#7c5132';
const WALNUT_TRIM_HEX = '#5a3921';
const SEABED_HEX = '#162838';
const SIDE_BACKDROP_HEX = '#1a212c';

const FRAME_BOTTOM_Y = -2.0;
const FRAME_TOP_Y = 7.2;
const FRAME_CAP_HEIGHT = 0.6;
const WATER_UNDERLAYER_Y = 1.2;
// Side View: a dark wall this far behind the strip (big enough to fill any view), and the sea's front face
const SIDE_BACKDROP_GAP = 16;
const SIDE_BACKDROP_SIZE = 8192;
const SIDE_WATER_FRONT_GAP = 0.5; // in front of the strip's front voxel faces, clear of z-fighting
const SIDE_FOG_SPAN = 64; // haze depth past the board: the backdrop, SIDE_BACKDROP_GAP behind, is ~25% hazed
const CAMERA_NEAR = 0.15;
const tmpLookDir = new THREE.Vector3();

/** 'tabletop': the walnut-framed diorama. 'side' (Side View strips): no frame, a sea front face, a dark backdrop. */
export type BoardStyle = 'tabletop' | 'side';

const BASE_DIAG = Math.hypot(GRID_X, GRID_Z);

/**
 * Owns the Three.js WebGLRenderer, studio diorama lighting, wooden tabletop border frame,
 * animated translucent ocean with Sudden Death water level transitions, VoxelMesher group,
 * dynamic board resizing with strict GPU disposal, and WebGL context-lost recovery UX.
 */
export class DioramaScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly mesher: VoxelMesher;
  readonly fogTexture: FogTextureController;
  readonly canvas: HTMLCanvasElement;

  private readonly container: HTMLElement;
  private sunLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;

  private boardGroup: THREE.Group | null = null;
  private boardDisposables: Array<{ dispose(): void }> = [];
  private boardSizeX = GRID_X;
  private boardSizeY = GRID_Y;
  private boardSizeZ = GRID_Z;
  private boardStyle: BoardStyle = 'tabletop';
  private baseWaterLevel = INITIAL_WATER_LEVEL;
  private builtFrameTopY = Math.max(FRAME_TOP_Y, INITIAL_WATER_LEVEL + 1.4);

  private waterGeometry!: THREE.PlaneGeometry;
  private waterMesh!: THREE.Mesh;
  private waterBaseX!: Float32Array;
  private waterBaseZ!: Float32Array;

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
    this.camera = new THREE.PerspectiveCamera(44, width / height, CAMERA_NEAR, 500);
    this.camera.position.set(148, 78, 148);
    this.camera.lookAt(GRID_X * 0.5, 10, GRID_Z * 0.5);
    this.renderer.setSize(width, height, false);

    // Studio lighting rig
    this.setupLighting();

    // GPU Fog of War shader texture (disabled by default during Setup preview)
    this.fogTexture = new FogTextureController();

    // Chunked AO voxel terrain group (terrain receives Tabletop 4×4 Bayer roof-cutaway hook)
    this.mesher = new VoxelMesher('temperate');
    this.fogTexture.applyToMaterial(this.mesher.getMaterial(), 'terrain', true, true);
    this.scene.add(this.mesher.group);

    // Physical wooden tabletop border frame, seabed slab, and animated stylized ocean
    this.rebuildBoardGeometry(GRID_X, GRID_Y, GRID_Z);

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
    this.sunLight = sun;

    const rim = new THREE.DirectionalLight('#b5d8ff', 0.35);
    rim.position.set(-45, 70, -40);
    rim.target.position.set(GRID_X * 0.5, 12, GRID_Z * 0.5);
    this.scene.add(rim);
    this.scene.add(rim.target);
    this.rimLight = rim;
  }

  /** Returns the current board dimensions and style. */
  getBoardSize(): { sizeX: number; sizeY: number; sizeZ: number; style: BoardStyle } {
    return {
      sizeX: this.boardSizeX,
      sizeY: this.boardSizeY,
      sizeZ: this.boardSizeZ,
      style: this.boardStyle,
    };
  }

  private computeFrameTopY(waterLevel: number): number {
    return Math.max(FRAME_TOP_Y, waterLevel + 1.4);
  }

  /**
   * Updates the walnut tabletop frame's base water level (`frameTopY = Math.max(7.2, level + 1.4)`),
   * rebuilding the frame and disposing previous GPU geometries/materials only when height changes.
   */
  setBaseWaterLevel(baseWaterLevel: number): void {
    if (!Number.isFinite(baseWaterLevel)) return;
    this.baseWaterLevel = baseWaterLevel;
    const newFrameTop = this.computeFrameTopY(baseWaterLevel);
    if (Math.abs(newFrameTop - this.builtFrameTopY) > 0.05) {
      this.resizeBoard(this.boardSizeX, this.boardSizeY, this.boardSizeZ, baseWaterLevel, this.boardStyle);
    }
  }

  /**
   * Rebuilds the tabletop frame (or the Side View backdrop), seabed slab, ocean plane, fog texture,
   * camera far plane, studio fog bounds, and directional shadow frustum for a new board size (and
   * optional base water level), disposing all replaced GPU geometries, materials, and textures.
   */
  resizeBoard(
    sizeX: number,
    sizeY: number,
    sizeZ: number,
    baseWaterLevel?: number,
    style: BoardStyle = 'tabletop',
  ): void {
    if (baseWaterLevel !== undefined && Number.isFinite(baseWaterLevel)) {
      this.baseWaterLevel = baseWaterLevel;
    }
    this.boardStyle = style;
    this.disposeBoardResources();
    this.rebuildBoardGeometry(sizeX, sizeY, sizeZ);
    this.fogTexture.resize(sizeX, sizeZ);

    const diag = Math.hypot(sizeX, sizeZ);
    this.camera.near = CAMERA_NEAR; // Side View's fitSideFog raises it
    this.camera.far = Math.max(500, diag * 2.4);
    this.camera.updateProjectionMatrix();

    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = diag * 1.15;
      this.scene.fog.far = diag * 2.25;
    }

    const cx = sizeX * 0.5;
    const cy = 12 + (sizeY - 64) * 0.25;
    const cz = sizeZ * 0.5;
    const lightScale = diag / BASE_DIAG;

    this.sunLight.target.position.set(cx, cy, cz);
    this.sunLight.position.set(cx + 51 * lightScale, cy + 98 * lightScale, cz + 31 * lightScale);
    this.sunLight.target.updateMatrixWorld();

    const halfDiag = Math.ceil(diag * 0.54);
    this.sunLight.shadow.camera.left = -halfDiag;
    this.sunLight.shadow.camera.right = halfDiag;
    this.sunLight.shadow.camera.top = halfDiag;
    this.sunLight.shadow.camera.bottom = -halfDiag;
    this.sunLight.shadow.camera.far = Math.max(280, diag * 1.75);
    this.sunLight.shadow.camera.updateProjectionMatrix();

    this.rimLight.target.position.set(cx, cy, cz);
    this.rimLight.position.set(cx - 109 * lightScale, cy + 58 * lightScale, cz - 104 * lightScale);
    this.rimLight.target.updateMatrixWorld();
  }

  /** Haze for a camera pulled `distance` back over the board; 0 restores the board's own range. */
  setFogForViewDistance(distance: number): void {
    const diag = Math.hypot(this.boardSizeX, this.boardSizeZ);
    const near = Math.max(diag * 1.15, distance);
    this.setFogRange(near, Math.max(diag * 2.25, near + diag * 1.1));
  }

  /** Sets the scene haze range (Side View sizes it per frame); the camera's far plane is kept at least `far`. */
  setFogRange(near: number, far: number): void {
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = near;
      this.scene.fog.far = far;
    }
    if (this.camera.far < far) {
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Side View, every frame, for any camera (the side camera or the setup turntable): the haze starts at the
   * board's farthest view depth, so the whole strip stays clear and only the backdrop fades; the near plane sits at
   * half the board's nearest view depth, for depth precision when far out. A tabletop board is left alone.
   */
  fitSideFog(): void {
    if (this.boardStyle !== 'side') return;
    const d = this.camera.getWorldDirection(tmpLookDir);
    const p = this.camera.position;
    const hx = this.boardSizeX * 0.5;
    const hy = this.boardSizeY * 0.5;
    const hz = this.boardSizeZ * 0.5;
    const centreDepth = (hx - p.x) * d.x + (hy - p.y) * d.y + (hz - p.z) * d.z;
    const reach = hx * Math.abs(d.x) + hy * Math.abs(d.y) + hz * Math.abs(d.z);
    this.setFogRange(centreDepth + reach, centreDepth + reach + SIDE_FOG_SPAN);
    const near = Math.max(CAMERA_NEAR, (centreDepth - reach) * 0.5);
    if (Math.abs(near - this.camera.near) > 1e-3) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
  }

  private disposeBoardResources(): void {
    for (const resource of this.boardDisposables) {
      resource.dispose();
    }
    this.boardDisposables.length = 0;

    if (this.boardGroup) {
      this.scene.remove(this.boardGroup);
      this.boardGroup = null;
    }
  }

  private rebuildBoardGeometry(sizeX: number, sizeY: number, sizeZ: number): void {
    this.boardSizeX = sizeX;
    this.boardSizeY = sizeY;
    this.boardSizeZ = sizeZ;

    const group = new THREE.Group();
    group.name = 'diorama-board';
    this.boardGroup = group;
    this.scene.add(group);

    if (this.boardStyle === 'side') {
      this.buildSideBackdrop(sizeX, sizeY, group);
    } else {
      this.buildTabletopFrame(sizeX, sizeZ, group);
    }

    const ocean = this.buildOcean(sizeX, sizeZ, group);
    this.waterGeometry = ocean.waterGeometry;
    this.waterMesh = ocean.waterMesh;
    this.waterBaseX = ocean.baseX;
    this.waterBaseZ = ocean.baseZ;
  }

  private buildTabletopFrame(sizeX: number, sizeZ: number, parent: THREE.Group): void {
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
    this.boardDisposables.push(walnutMat, trimMat, seabedMat);

    const addFrameTier = (
      thickness: number,
      yBottom: number,
      yTop: number,
      material: THREE.Material,
    ): void => {
      const height = yTop - yBottom;
      const cy = (yBottom + yTop) * 0.5;

      const nsGeo = new THREE.BoxGeometry(sizeX + thickness * 2, height, thickness);
      const ewGeo = new THREE.BoxGeometry(thickness, height, sizeZ);
      this.boardDisposables.push(nsGeo, ewGeo);

      const north = new THREE.Mesh(nsGeo, material);
      north.position.set(sizeX * 0.5, cy, -thickness * 0.5);

      const south = new THREE.Mesh(nsGeo, material);
      south.position.set(sizeX * 0.5, cy, sizeZ + thickness * 0.5);

      const west = new THREE.Mesh(ewGeo, material);
      west.position.set(-thickness * 0.5, cy, sizeZ * 0.5);

      const east = new THREE.Mesh(ewGeo, material);
      east.position.set(sizeX + thickness * 0.5, cy, sizeZ * 0.5);

      for (const rail of [north, south, west, east]) {
        rail.castShadow = true;
        rail.receiveShadow = true;
        frameGroup.add(rail);
      }
    };

    const frameTopY = this.computeFrameTopY(this.baseWaterLevel);
    this.builtFrameTopY = frameTopY;
    const capBottomY = frameTopY - FRAME_CAP_HEIGHT;

    // Stepped walnut molding framing [0..sizeX] × [0..sizeZ] from y = -2.0 to frameTopY
    addFrameTier(4.8, FRAME_BOTTOM_Y, -1.1, trimMat); // Lower plinth lip
    addFrameTier(4.2, -1.1, capBottomY, walnutMat); // Main walnut rails
    addFrameTier(3.6, capBottomY, frameTopY, trimMat); // Upper darker bevel cap

    // Dark seabed slab sealing beneath y = 0 flush with bottom of frame
    const seabedHeight = Math.abs(FRAME_BOTTOM_Y);
    const seabedGeo = new THREE.BoxGeometry(sizeX, seabedHeight, sizeZ);
    this.boardDisposables.push(seabedGeo);

    const seabed = new THREE.Mesh(seabedGeo, seabedMat);
    seabed.position.set(sizeX * 0.5, -seabedHeight * 0.5, sizeZ * 0.5);
    seabed.receiveShadow = true;
    seabed.name = 'seabed-slab';
    frameGroup.add(seabed);

    parent.add(frameGroup);
  }

  /** Side View: a plain dark wall behind the strip (render only), so holes through the strip read as holes. */
  private buildSideBackdrop(sizeX: number, sizeY: number, parent: THREE.Group): void {
    const geo = new THREE.PlaneGeometry(SIDE_BACKDROP_SIZE, SIDE_BACKDROP_SIZE);
    const mat = new THREE.MeshBasicMaterial({ color: SIDE_BACKDROP_HEX });
    this.boardDisposables.push(geo, mat);
    const backdrop = new THREE.Mesh(geo, mat);
    backdrop.position.set(sizeX * 0.5, sizeY * 0.5, -SIDE_BACKDROP_GAP);
    backdrop.name = 'side-backdrop';
    parent.add(backdrop);
  }

  private buildOcean(
    sizeX: number,
    sizeZ: number,
    parent: THREE.Group,
  ): {
    waterGeometry: THREE.PlaneGeometry;
    waterMesh: THREE.Mesh;
    baseX: Float32Array;
    baseZ: Float32Array;
  } {
    // Subtle turquoise shallow foam/depth under-layer at y = 1.2
    const underGeo = new THREE.PlaneGeometry(sizeX, sizeZ, 1, 1);
    underGeo.rotateX(-Math.PI / 2);
    const underMat = new THREE.MeshLambertMaterial({
      color: '#38d3c9',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.fogTexture.applyToMaterial(underMat, 'underwater', false);
    this.boardDisposables.push(underGeo, underMat);

    const underMesh = new THREE.Mesh(underGeo, underMat);
    underMesh.position.set(sizeX * 0.5, WATER_UNDERLAYER_Y, sizeZ * 0.5);
    underMesh.receiveShadow = true;
    underMesh.renderOrder = 1;
    underMesh.name = 'ocean-shallow-underlayer';
    parent.add(underMesh);

    // Translucent azure water plane scaled to board dimensions
    const waterSegments = Math.min(72, Math.max(24, Math.round(sizeX * 0.375)));
    const waterGeometry = new THREE.PlaneGeometry(sizeX, sizeZ, waterSegments, waterSegments);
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
    this.fogTexture.applyToMaterial(waterMat, 'ocean', false);
    this.boardDisposables.push(waterGeometry, waterMat);

    const waterMesh = new THREE.Mesh(waterGeometry, waterMat);
    waterMesh.position.set(sizeX * 0.5, this.currentWaterLevel, sizeZ * 0.5);
    waterMesh.receiveShadow = true;
    waterMesh.renderOrder = 2;
    waterMesh.name = 'ocean-surface';
    parent.add(waterMesh);

    if (this.boardStyle === 'side') {
      // The surface is edge-on from the side camera, so the sea shows as a front face. It hangs from the
      // surface (riding the water level as a child) down past the strip's bottom.
      const frontGeo = new THREE.PlaneGeometry(sizeX, this.boardSizeY);
      frontGeo.translate(0, -this.boardSizeY * 0.5, 0);
      this.boardDisposables.push(frontGeo);
      const front = new THREE.Mesh(frontGeo, waterMat);
      front.position.set(0, 0, sizeZ * 0.5 + SIDE_WATER_FRONT_GAP);
      front.renderOrder = 2;
      front.name = 'ocean-front-face';
      waterMesh.add(front);
    }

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
    this.disposeBoardResources();

    this.renderer.dispose();
    if (this.canvas.parentElement) {
      this.canvas.parentElement.removeChild(this.canvas);
    }
  }
}
