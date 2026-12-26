// Maps in and out of the editor: saving, the autosaved draft, export, import and both playtests.
import { generateMapId, slugifyMapName } from '../storage/CustomMapStore';
import { mapSizeError } from '../sim/editor/CustomMapFormat';
import { EditorSession } from '../sim/editor/EditorSession';
import { clamp } from '../sim/core/math';
import { setHiddenCustomFlags } from '../sim/game/Roster';
import { TEAM_COLORS, type MatchConfig, type TeamConfig } from '../sim/game/Types';
import { UNSAVED_DRAFT_ID } from '../storage/EditorDraftStore';
import { createEditorSaveFlow } from '../ui/editorSaveFlow';
import type { App } from './App';
import { cloneFortSlotDefs } from './MapChoice';

const PLAYTEST_FORT_DEFAULT_TEAMS: ReadonlyArray<{ name: string; nations: string[] }> = [
  { name: 'Allies', nations: ['poland', 'uk', 'usa', 'israel'] },
  { name: 'Axis', nations: ['germany', 'russia', 'nepal', 'reichtangle'] },
  { name: 'Coalition', nations: ['france', 'japan', 'kazakhstan'] },
  { name: 'Entente', nations: ['canada', 'sweden', 'brazil'] },
];

function buildPlaytestFortTeams(
  baseTeams: readonly TeamConfig[],
  teamCount: number,
): TeamConfig[] {
  const clamped = clamp(Math.round(teamCount), 2, 4);
  const teams: TeamConfig[] = [];
  for (let i = 0; i < clamped; i++) {
    const existing = baseTeams[i];
    const fallback = PLAYTEST_FORT_DEFAULT_TEAMS[i] ?? PLAYTEST_FORT_DEFAULT_TEAMS[0];
    teams.push({
      name: existing?.name || fallback.name,
      color: existing?.color || TEAM_COLORS[i % TEAM_COLORS.length],
      isCpu: i > 0,
      cpuDifficulty: existing?.cpuDifficulty ?? 'normal',
      nations: existing?.nations?.length ? [...existing.nations] : [...fallback.nations],
      ...(existing?.ballNames ? { ballNames: [...existing.ballNames] } : {}),
      ...(existing?.ballSkins ? { ballSkins: [...existing.ballSkins] } : {}),
      graveStyle: existing?.graveStyle ?? 'headstone',
      victorySound: existing?.victorySound ?? 'fanfare',
      loserSound: existing?.loserSound ?? 'trombone',
      ...(existing?.media ? { media: { ...existing.media } } : {}),
    });
  }
  return teams;
}

export type EditorFiles = ReturnType<typeof createEditorFiles>;

export function createEditorFiles(app: App) {
  const { save: saveEditorMap, confirmLeave: confirmLeaveEditor } = createEditorSaveFlow({
    session: () => app.editor.session,
    saveMap: (m) => app.mapLibrary.saveMap(m),
    newMapId: generateMapId,
    clearDraft: () => app.draftStore.clear(),
    // The overlay is built after this module, so these stay arrow wrappers.
    toast: (m, e) => app.editorOverlay.showToast(m, e),
    askChoice: (m, c, cb) => app.editorOverlay.askChoice(m, c, cb),
    onSaved: () => {
      if (app.modes.mode === 'setup') app.setupPreview.refreshMaps(app.mapChoice.selectedId);
    },
  });

  const DRAFT_FAILED_TOAST = "Autosave failed: the browser's storage is full or blocked.";
  let draftSaveFailed = false;

  /** Autosave unsaved editor work to the draft slot (no-op when clean). */
  const saveEditorDraft = (): void => {
    const editorSession = app.editor.session;
    if (!editorSession?.dirty) return;
    editorSession.commitStroke();
    draftSaveFailed = !app.draftStore.save(
      editorSession.toCustomMapData(editorSession.mapId ?? UNSAVED_DRAFT_ID),
    );
    if (draftSaveFailed) app.editorOverlay.showToast(DRAFT_FAILED_TOAST, true);
  };

  /** Offers to resume an autosaved map instead of what was asked for; `reenter` runs once the player has chosen. */
  const offerDraft = (
    fromCustomMapId: string | null | undefined,
    reenter: (resumed: boolean) => void,
  ): boolean => {
    const editorSession = app.editor.session;
    const reusesLive =
      editorSession !== null &&
      (fromCustomMapId === undefined ||
        (typeof fromCustomMapId === 'string' && editorSession.mapId === fromCustomMapId));
    const draft = reusesLive ? null : app.draftStore.load();
    if (draft) {
      app.editorOverlay.askChoice(
        `Resume your unsaved map \u201C${draft.map.name}\u201D?`,
        [
          { id: 'resume', label: 'Resume', primary: true },
          { id: 'discard', label: 'Discard' },
        ],
        (id) => {
          if (id === 'resume') {
            const resumed = EditorSession.fromCustomMap(draft.map, draft.grid);
            if (draft.map.id === UNSAVED_DRAFT_ID) resumed.mapId = null;
            resumed.dirty = true;
            app.editor.adopt(resumed);
            reenter(true);
          } else {
            app.draftStore.clear();
            reenter(false);
          }
        },
      );
      return true;
    }
    return false;
  };

  const exportMap = (): void => {
    const editorSession = app.editor.session;
    if (!editorSession) return;
    editorSession.commitStroke();
    const mapData = editorSession.toCustomMapData(editorSession.mapId ?? generateMapId());
    const json = app.mapLibrary.exportMapJson(mapData);
    const tooLarge = mapSizeError(json);
    if (tooLarge) {
      app.editorOverlay.showToast(tooLarge, true);
      return;
    }
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slugifyMapName(mapData.name)}.cbmap`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    app.editorOverlay.showToast(`Exported ${link.download}`);
  };

  const importMap = async (rawJson: string): Promise<void> => {
    const imported = await app.mapLibrary.importMapJson(rawJson);
    if (!imported.ok) {
      app.editorOverlay.showToast(imported.error, true);
      return;
    }
    if (app.modes.mode !== 'editor') return;
    // Importing replaces the session: never silently discard unsaved edits
    confirmLeaveEditor(() => {
      const keepRadius = app.editor.session?.radius ?? 0;
      const next = EditorSession.fromCustomMap(imported.map, imported.grid);
      next.radius = keepRadius;
      app.editor.adopt(next);
      app.setupPreview.refreshMaps(app.mapChoice.selectedId);
      app.editor.refreshBoard();
      app.editorOverlay.showToast(`Imported "${imported.map.name}"!`);
    });
  };

  const playMap = (): void => {
    const editorSession = app.editor.session;
    if (!editorSession) return;
    editorSession.commitStroke();
    if (!editorSession.hasPlayableDryLand(2)) {
      app.editorOverlay.showToast('Add dry terrain above water level before playing!', true);
      return;
    }

    app.editor.holdViewForPlaytest();

    const mapName = editorSession.name.trim() || 'Untitled Island';
    app.mapChoice.active = {
      grid: editorSession.grid.clone(),
      spawns: editorSession.spawns.map((pin) => ({ ...pin })),
      fortSlots: editorSession.fortSlots.length > 0 ? cloneFortSlotDefs(editorSession.fortSlots) : null,
      waterLevel: editorSession.waterLevel,
      id: editorSession.mapId ?? undefined,
      name: mapName,
      biome: editorSession.biome,
      mapSize: editorSession.mapSize,
    };

    const baseConfig = app.setupOverlay.getCurrentConfig();
    setHiddenCustomFlags([]);
    const matchConfig: MatchConfig = {
      ...baseConfig,
      gameMode: editorSession.grid.strip ? 'side' : 'classic',
      biome: editorSession.biome,
      mapSize: editorSession.mapSize,
      customWaterLevel: editorSession.waterLevel,
      customSpawns: editorSession.spawns.map((pin) => ({ ...pin })),
      customMapId: editorSession.mapId ?? undefined,
      customMapName: mapName,
      customNations: app.countryLibrary.customNationsFor(
        baseConfig.teams.flatMap((t) => t.nations),
      ),
    };
    delete matchConfig.customFortSlots;
    app.modes.playtest(matchConfig, editorSession.grid.clone());
  };

  const playtestForts = (): void => {
    const editorSession = app.editor.session;
    if (!editorSession) return;
    editorSession.commitStroke();
    const validation = editorSession.getFortValidation();
    if (!validation.ready || validation.teamCount < 2) {
      app.editorOverlay.showToast(
        validation.issues[0] ?? 'Need at least 2 valid team Keeps before playtesting Forts!',
        true,
      );
      return;
    }

    app.editor.holdViewForPlaytest();

    const mapName = editorSession.name.trim() || 'Untitled Island';
    app.mapChoice.active = {
      grid: editorSession.grid.clone(),
      spawns: editorSession.spawns.map((pin) => ({ ...pin })),
      fortSlots: cloneFortSlotDefs(editorSession.fortSlots),
      waterLevel: editorSession.waterLevel,
      id: editorSession.mapId ?? undefined,
      name: mapName,
      biome: editorSession.biome,
      mapSize: editorSession.mapSize,
    };

    const baseConfig = app.setupOverlay.getCurrentConfig();
    const playtestTeams = buildPlaytestFortTeams(baseConfig.teams, validation.teamCount);
    setHiddenCustomFlags([]);
    const matchConfig: MatchConfig = {
      ...baseConfig,
      gameMode: 'forts',
      biome: editorSession.biome,
      mapSize: editorSession.mapSize,
      teams: playtestTeams,
      customWaterLevel: editorSession.waterLevel,
      customSpawns: editorSession.spawns.map((pin) => ({ ...pin })),
      customFortSlots: cloneFortSlotDefs(editorSession.fortSlots),
      customMapId: editorSession.mapId ?? undefined,
      customMapName: mapName,
      customNations: app.countryLibrary.customNationsFor(
        playtestTeams.flatMap((t) => t.nations),
      ),
    };
    app.modes.playtest(matchConfig, editorSession.grid.clone());
  };

  return {
    save: saveEditorMap,
    saveDraft: saveEditorDraft,
    repeatDraftWarning(): void {
      if (draftSaveFailed && app.editor.session?.dirty) app.editorOverlay.showToast(DRAFT_FAILED_TOAST, true);
    },
    offerDraft,
    exportMap,
    importMap,
    playMap,
    playtestForts,
    backToSetup: (): void => confirmLeaveEditor(() => app.modes.returnToSetup()),
  };
}
