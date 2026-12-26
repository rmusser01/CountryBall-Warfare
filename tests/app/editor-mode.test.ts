import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/app/App';
import { createEditorMode } from '../../src/app/EditorMode';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

// Fly view over a floor, painting with the left button held. The repeat timer runs on frame time
// (repeatHeld), not on a clock, so it is driven by hand here.
function paint() {
  vi.stubGlobal('document', { activeElement: null });
  vi.stubGlobal('HTMLElement', class {});
  const grid = new VoxelGrid();
  for (let x = 0; x <= 20; x++) {
    for (let z = 0; z <= 20; z++) {
      for (let y = 0; y <= 5; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
    }
  }
  const session = new EditorSession({ grid, waterLevel: 4 });
  session.radius = 0.5; // one block a dab
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(10.5, 30, 10.5);
  camera.up.set(0, 0, -1);
  camera.lookAt(10.5, 0, 10.5);
  camera.updateMatrixWorld();
  const nothing = () => {};
  const app = {
    modes: { mode: 'editor' },
    controls: { isPointerLocked: () => true, exitPointerLockSafe: nothing },
    diorama: {
      camera,
      canvas: {},
      mesher: { syncDirtyChunks: nothing },
      fogTexture: { setCutaway: nothing },
      setFogForViewDistance: nothing,
    },
    camera: {
      setEditorFlyMode: nothing,
      setMinDistance: nothing,
      getEditorFlyPosition: () => camera.position,
      getOrbitView: () => ({ distance: 0 }),
    },
    editorRenderer: { updateBlockCursor: nothing, setFortHoverPreview: nothing, setVisible: nothing },
    editorOverlay: { setFortHoverHint: nothing, hide: nothing, showToast: nothing },
  } as unknown as App;
  const editor = createEditorMode(app);
  editor.adopt(session);
  editor.callbacks.onToggleCreativeFly!();
  editor.pointerDown({ button: 0 } as PointerEvent);
  editor.repeatHeld(1, true); // one repeat, so the stroke has more than the first block
  expect(session.history.undoCount).toBe(0); // still one open stroke
  return { editor, session };
}

/** One undo step, and holding on adds nothing more. */
function expectStrokeOver({ editor, session }: ReturnType<typeof paint>) {
  expect(session.history.undoCount).toBe(1);
  const blocks = session.grid.rawData().slice();
  editor.repeatHeld(10, true);
  expect(session.history.undoCount).toBe(1);
  // not toEqual: it takes seconds over a million cells
  expect(session.grid.rawData().every((block, i) => block === blocks[i])).toBe(true);
}

describe('editor mode', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ends a stroke as one undo step and stops repeating when the pointer lock is lost', () => {
    const stroke = paint();
    stroke.editor.pointerLockLost();
    expectStrokeOver(stroke);
  });

  it('does the same when the editor is left', () => {
    const stroke = paint();
    stroke.editor.leave();
    expectStrokeOver(stroke);
  });
});
