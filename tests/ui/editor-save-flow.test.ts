import { describe, expect, it, vi } from 'vitest';
import type { CustomMapData } from '../../src/sim/editor/CustomMapFormat';
import {
  createEditorSaveFlow,
  KEPT_EDITING_TOAST,
  type EditorSaveFlowDeps,
} from '../../src/ui/editorSaveFlow';

class FakeSession {
  mapId: string | null = 'map_1';
  name = 'Isle';
  editCount = 0;
  private dirtyFlag = false;
  get dirty(): boolean {
    return this.dirtyFlag;
  }
  set dirty(v: boolean) {
    this.dirtyFlag = v;
    if (v) this.editCount++;
  }
  pendingStroke = false;
  commitStroke(): number {
    if (!this.pendingStroke) return 0;
    this.pendingStroke = false;
    this.dirty = true;
    return 1;
  }
  toCustomMapData(id?: string): CustomMapData {
    return { id, name: this.name } as CustomMapData;
  }
}

type SaveResult = Awaited<ReturnType<EditorSaveFlowDeps['saveMap']>>;

function setup(session = new FakeSession()) {
  let live: FakeSession | null = session;
  let resolve!: (r: SaveResult) => void;
  const deps = {
    session: () => live,
    saveMap: vi.fn(
      (_map: CustomMapData) =>
        new Promise<SaveResult>((r) => {
          resolve = r;
        }),
    ),
    newMapId: () => 'new_id',
    clearDraft: vi.fn(),
    toast: vi.fn(),
    askChoice: vi.fn<EditorSaveFlowDeps['askChoice']>(),
    onSaved: vi.fn(),
  };
  const flow = createEditorSaveFlow(deps);
  return {
    session,
    deps,
    flow,
    swapSession: (s: FakeSession | null) => {
      live = s;
    },
    finishSave: async (r: SaveResult = { ok: true, meta: { id: 'map_1' } }) => {
      resolve(r);
      await new Promise((done) => setTimeout(done, 0));
    },
    choose: (id: string) => deps.askChoice.mock.calls[0][2](id),
  };
}

function dirtySession(): FakeSession {
  const s = new FakeSession();
  s.dirty = true;
  return s;
}

describe('editor save flow', () => {
  it('save names an unnamed map, clears dirty and the draft, and toasts Saved!', async () => {
    const s = dirtySession();
    s.mapId = null;
    s.name = '  ';
    const t = setup(s);

    const done = t.flow.save();
    expect(t.deps.saveMap).toHaveBeenCalledWith({ id: 'new_id', name: 'Untitled Island' });
    await t.finishSave({ ok: true, meta: { id: 'new_id' } });

    expect(await done).toBe(true);
    expect(s.mapId).toBe('new_id');
    expect(s.dirty).toBe(false);
    expect(t.deps.clearDraft).toHaveBeenCalledTimes(1);
    expect(t.deps.toast).toHaveBeenCalledWith('Saved!');
    expect(t.deps.onSaved).toHaveBeenCalled();
  });

  it('edits made during a save stay unsaved', async () => {
    const t = setup(dirtySession());

    void t.flow.save();
    t.session.dirty = true;
    await t.finishSave();

    expect(t.session.dirty).toBe(true);
    expect(t.deps.clearDraft).not.toHaveBeenCalled();
  });

  it('a failed save toasts the error and keeps dirty', async () => {
    const t = setup(dirtySession());

    const done = t.flow.save();
    await t.finishSave({ ok: false, error: 'Disk full' });

    expect(await done).toBe(false);
    expect(t.deps.toast).toHaveBeenCalledWith('Disk full', true);
    expect(t.session.dirty).toBe(true);
    expect(t.deps.clearDraft).not.toHaveBeenCalled();
  });

  it('two saves in flight share one request', async () => {
    const t = setup(dirtySession());

    const a = t.flow.save();
    const b = t.flow.save();
    await t.finishSave();

    expect(t.deps.saveMap).toHaveBeenCalledTimes(1);
    expect(await a).toBe(true);
    expect(await b).toBe(true);
  });

  it('the draft is kept when the session changed during the save', async () => {
    const t = setup(dirtySession());

    void t.flow.save();
    t.swapSession(new FakeSession());
    await t.finishSave();

    expect(t.deps.clearDraft).not.toHaveBeenCalled();
  });

  it('leaving a clean editor proceeds without asking', () => {
    const t = setup();
    const proceed = vi.fn();

    t.flow.confirmLeave(proceed);

    expect(proceed).toHaveBeenCalledTimes(1);
    expect(t.deps.askChoice).not.toHaveBeenCalled();
  });

  it('Save then leave proceeds after the save', async () => {
    const t = setup(dirtySession());
    const proceed = vi.fn();

    t.flow.confirmLeave(proceed);
    t.choose('save');
    expect(proceed).not.toHaveBeenCalled();
    await t.finishSave();

    expect(proceed).toHaveBeenCalledTimes(1);
  });

  it('Save then leave stays, with a toast, when you edited during the save', async () => {
    const t = setup(dirtySession());
    const proceed = vi.fn();

    t.flow.confirmLeave(proceed);
    t.choose('save');
    t.session.dirty = true;
    await t.finishSave();

    expect(t.deps.toast.mock.lastCall).toEqual([KEPT_EDITING_TOAST]);
    expect(proceed).not.toHaveBeenCalled();
    expect(t.deps.askChoice).toHaveBeenCalledTimes(1);
    expect(t.session.dirty).toBe(true);
  });

  it('Save then leave stays when a brush stroke is still held as the save finishes', async () => {
    const t = setup(dirtySession());
    const proceed = vi.fn();

    t.flow.confirmLeave(proceed);
    t.choose('save');
    t.session.pendingStroke = true;
    await t.finishSave();

    expect(t.deps.toast.mock.lastCall).toEqual([KEPT_EDITING_TOAST]);
    expect(proceed).not.toHaveBeenCalled();
    expect(t.session.dirty).toBe(true);
  });

  it('a failed Save does not leave', async () => {
    const t = setup(dirtySession());
    const proceed = vi.fn();

    t.flow.confirmLeave(proceed);
    t.choose('save');
    await t.finishSave({ ok: false, error: 'Disk full' });

    expect(proceed).not.toHaveBeenCalled();
  });

  it('Discard clears the draft, marks clean, and leaves', () => {
    const t = setup(dirtySession());
    const proceed = vi.fn();

    t.flow.confirmLeave(proceed);
    t.choose('discard');

    expect(t.deps.clearDraft).toHaveBeenCalledTimes(1);
    expect(t.session.dirty).toBe(false);
    expect(proceed).toHaveBeenCalledTimes(1);
    expect(t.deps.saveMap).not.toHaveBeenCalled();
  });

  it('Cancel does nothing', () => {
    const t = setup(dirtySession());
    const proceed = vi.fn();

    t.flow.confirmLeave(proceed);
    t.choose('cancel');

    expect(proceed).not.toHaveBeenCalled();
    expect(t.session.dirty).toBe(true);
    expect(t.deps.saveMap).not.toHaveBeenCalled();
    expect(t.deps.clearDraft).not.toHaveBeenCalled();
  });
});
