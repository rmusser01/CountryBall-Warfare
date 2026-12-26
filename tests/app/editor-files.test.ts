import { afterEach, describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/app/App';
import { createEditorFiles } from '../../src/app/EditorFiles';
import { createEditorMode } from '../../src/app/EditorMode';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { EDITOR_DRAFT_KEY, EditorDraftStore } from '../../src/storage/EditorDraftStore';

/** Stands for any part of the app: reads and calls do nothing, except what `real` names. */
function stub(real: object = {}): any {
  return new Proxy(function () {}, {
    get: (_, key) => (key in real ? (real as any)[key] : key === Symbol.toPrimitive ? () => 0 : stub()),
    apply: () => stub(),
  });
}

function setup() {
  const storage = new Map<string, string>();
  let full = false;
  const draftStore = new EditorDraftStore({
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => {
      if (full) throw new Error('QuotaExceededError');
      storage.set(key, value);
    },
    removeItem: (key) => void storage.delete(key),
  });
  const showToast = vi.fn();
  const restoreOrbitView = vi.fn();
  // filled in as main.ts does: each module reads the others when it is called
  const real: Record<string, unknown> = {
    draftStore,
    editorOverlay: stub({ showToast }),
    camera: stub({ restoreOrbitView }),
  };
  const app = stub(real) as App;
  const editor = createEditorMode(app);
  const files = createEditorFiles(app);
  real.editor = editor;
  real.editorFiles = files;
  const session = new EditorSession({ grid: new VoxelGrid(), waterLevel: 4 });
  session.dirty = true;
  editor.adopt(session);
  return {
    editor,
    files,
    session,
    storage,
    showToast,
    restoreOrbitView,
    fill: (on: boolean) => (full = on),
  };
}

const WARNING = ["Autosave failed: the browser's storage is full or blocked.", true];

describe('editor files', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('warns when a draft cannot be saved, again on return, and stops once a save works', () => {
    const { files, storage, showToast, fill } = setup();
    fill(true);
    files.saveDraft();
    expect(showToast.mock.calls).toEqual([WARNING]);
    files.repeatDraftWarning();
    expect(showToast.mock.calls).toEqual([WARNING, WARNING]);

    fill(false);
    showToast.mockClear();
    files.saveDraft();
    files.repeatDraftWarning();
    expect(storage.has(EDITOR_DRAFT_KEY)).toBe(true);
    expect(showToast).not.toHaveBeenCalled();
  });

  it('drops the session: saved as a draft, then no session and no view to go back to', () => {
    vi.stubGlobal('window', { innerWidth: 1000 });
    for (const dropped of [false, true]) {
      const { editor, session, storage, restoreOrbitView } = setup();
      editor.holdViewForPlaytest();
      if (dropped) {
        editor.drop();
        expect(editor.session).toBeNull();
        expect(storage.has(EDITOR_DRAFT_KEY)).toBe(true);
        editor.adopt(session);
      }
      editor.enter();
      expect(restoreOrbitView).toHaveBeenCalledTimes(dropped ? 0 : 1);
    }
  });
});
