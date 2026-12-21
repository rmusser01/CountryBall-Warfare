import * as THREE from 'three';
import { registerCustomNations } from '../sim/game/Roster';
import type { AccessoryId } from '../sim/game/Types';
import { CountryballMesh } from './CountryballMesh';

export interface CountryPreview {
  readonly element: HTMLElement;
  update(draft: { flag?: string; accessory: AccessoryId }): void;
  dispose(): void;
}

const SIZE = 160;
const DRAFT_ID = 'c__draft';
const TURN_RAD_PER_S = 0.6;

/** A small turning ball showing the editor's draft, or null when WebGL is unavailable. */
export function createCountryPreview(): CountryPreview | null {
  let renderer: THREE.WebGLRenderer;
  try {
    if (typeof document === 'undefined') return null;
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(SIZE, SIZE, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  const canvas = renderer.domElement;
  canvas.style.width = `${SIZE}px`;
  canvas.style.height = `${SIZE}px`;

  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  // Radius-1.2 ball plus a prop above it: look slightly up from the ball's centre.
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 50);
  camera.position.set(0, 0.6, 6.5);
  camera.lookAt(0, 0.4, 0);

  let mesh: CountryballMesh | null = null;
  let raf = 0;
  let last = 0;
  let disposed = false;

  const drop = (): void => {
    if (!mesh) return;
    scene.remove(mesh.root);
    mesh.dispose();
    mesh = null;
  };
  const frame = (t: number): void => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    // Detached or under a display:none ancestor (setup hidden, match running): idle, and
    // restart the delta on resume so the ball doesn't jump. Only dispose ends the loop.
    if (!canvas.isConnected || canvas.getClientRects().length === 0) {
      last = t;
      return;
    }
    if (mesh) mesh.root.rotation.y += ((t - last) / 1000) * TURN_RAD_PER_S;
    last = t;
    renderer.render(scene, camera);
  };
  last = performance.now();
  raf = requestAnimationFrame(frame);

  return {
    element: canvas,
    update(draft) {
      // ponytail: c__draft stays registered after dispose (no per-id removal; clearing would wipe the library). No team uses it.
      registerCustomNations({ [DRAFT_ID]: { name: 'Preview', flag: draft.flag, accessory: draft.accessory, quips: {} } });
      drop();
      mesh = new CountryballMesh(DRAFT_ID, '#ffffff');
      scene.add(mesh.root);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      drop();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
