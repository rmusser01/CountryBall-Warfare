import type { CustomMapData } from '../sim/editor/CustomMapFormat';
import type { EditorSession } from '../sim/editor/EditorSession';

export const KEPT_EDITING_TOAST = 'Saved, but you edited during the save, so you are still in the editor.';

export type SaveFlowSession = Pick<
  EditorSession,
  'mapId' | 'name' | 'editCount' | 'dirty' | 'commitStroke' | 'toCustomMapData'
>;

export interface EditorSaveFlowDeps {
  session(): SaveFlowSession | null;
  saveMap(map: CustomMapData): Promise<{ ok: true; meta: { id: string } } | { ok: false; error: string }>;
  newMapId(): string;
  clearDraft(): void;
  toast(msg: string, isError?: boolean): void;
  askChoice(
    message: string,
    choices: readonly { id: string; label: string; primary?: boolean }[],
    onChoice: (id: string) => void,
  ): void;
  onSaved(): void;
}

export function createEditorSaveFlow(deps: EditorSaveFlowDeps): {
  save(): Promise<boolean>;
  confirmLeave(proceed: () => void): void;
} {
  let saveInFlight: Promise<boolean> | null = null;

  const doSave = async (): Promise<boolean> => {
    const session = deps.session();
    if (!session) return false;
    session.commitStroke();
    if (!session.mapId) {
      session.mapId = deps.newMapId();
    }
    const cleanName = session.name.trim() || 'Untitled Island';
    session.name = cleanName;
    const mapData = session.toCustomMapData(session.mapId);
    const editsAtStart = session.editCount;
    const saved = await deps.saveMap(mapData);
    if (saved.ok) {
      session.mapId = saved.meta.id;
      // Edits made while the save was in flight stay unsaved.
      if (session.editCount === editsAtStart) {
        session.dirty = false;
        // The draft slot is shared: only clear it if this session is still the live one.
        if (deps.session() === session) deps.clearDraft();
      }
      deps.onSaved();
      deps.toast('Saved!');
      return true;
    }
    deps.toast(saved.error, true);
    return false;
  };

  const save = (): Promise<boolean> => {
    if (saveInFlight) return saveInFlight;
    const p = doSave().finally(() => {
      saveInFlight = null;
    });
    saveInFlight = p;
    return p;
  };

  // Save / Discard / Cancel when the editor has unsaved edits, then run proceed
  const confirmLeave = (proceed: () => void): void => {
    if (!deps.session()?.dirty) {
      proceed();
      return;
    }
    deps.askChoice(
      'You have unsaved changes.',
      [
        { id: 'save', label: 'Save', primary: true },
        { id: 'discard', label: 'Discard' },
        { id: 'cancel', label: 'Cancel' },
      ],
      (id) => {
        if (id === 'save') {
          void save().then((ok) => {
            if (!ok) return;
            // A brush stroke still held only marks the session dirty once committed.
            deps.session()?.commitStroke();
            // Edits landed during the save: stay, so the next leave asks again.
            if (deps.session()?.dirty) deps.toast(KEPT_EDITING_TOAST);
            else proceed();
          });
        } else if (id === 'discard') {
          deps.clearDraft();
          const session = deps.session();
          if (session) session.dirty = false;
          proceed();
        }
      },
    );
  };

  return { save, confirmLeave };
}
