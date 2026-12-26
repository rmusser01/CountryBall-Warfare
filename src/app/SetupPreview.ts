// The island behind the setup screen (and behind the lobby), and the board it stands on.
import { resolveCountryMap } from '../sim/voxel/CountryShapes';
import { generateFortArena } from '../sim/voxel/FortMapGenerator';
import { recomputeFortSlotNeighbors, validateCustomFortSlots } from '../sim/voxel/FortSlotGraph';
import { generateIsland } from '../sim/voxel/IslandGenerator';
import { generateStrip, resolveStripStyle } from '../sim/voxel/StripGenerator';
import { VoxelGrid } from '../sim/voxel/VoxelGrid';
import { clamp } from '../sim/core/math';
import { FortSystem } from '../sim/game/FortSystem';
import {
  DEFAULT_ISLAND_PRESET,
  getBoardPreset,
  seaOf,
  type FortSlotDef,
  type GameMode,
  type MapSizeId,
  type SeaDepth,
} from '../sim/game/Types';
import type { PreviewParams } from '../ui/SetupOverlay';
import type { App, AppMode } from './App';
import { cloneFortSlotDefs } from './MapChoice';

export function stampPreviewFortsOnClone(
  templateGrid: VoxelGrid,
  fortSlots: readonly FortSlotDef[] | null,
  waterLevel: number,
  teamCount: number,
): VoxelGrid {
  const clonedGrid = templateGrid.clone();
  if (!fortSlots || fortSlots.length === 0) {
    return clonedGrid;
  }
  const validation = validateCustomFortSlots(fortSlots, clonedGrid, waterLevel);
  if (!validation.ready || validation.teamCount < 2) {
    return clonedGrid;
  }
  const effectiveTeamCount = clamp(Math.round(teamCount || 2), 2, validation.teamCount);
  const filteredRaw = fortSlots.filter(
    (s) => s.ownerTeamIndex === null || s.ownerTeamIndex < effectiveTeamCount,
  );
  const activeIds = new Set(filteredRaw.map((s) => s.id));
  const activeSlots: FortSlotDef[] = filteredRaw.map((s) => {
    const cloned: FortSlotDef = {
      id: s.id,
      x: s.x,
      y: s.y,
      z: s.z,
      ownerTeamIndex: s.ownerTeamIndex,
      isKeep: s.isKeep,
      neighbors: [],
    };
    if (!s.isKeep && s.bridgeTargetSlotId && activeIds.has(s.bridgeTargetSlotId)) {
      cloned.bridgeTargetSlotId = s.bridgeTargetSlotId;
    }
    return cloned;
  });
  recomputeFortSlotNeighbors(activeSlots, clonedGrid, waterLevel);
  const previewForts = new FortSystem(activeSlots, effectiveTeamCount);
  previewForts.initializeKeeps(clonedGrid, waterLevel);
  return clonedGrid;
}

export type SetupPreview = ReturnType<typeof createSetupPreview>;

export function createSetupPreview(app: App) {
  let previewGrid = new VoxelGrid();
  let previewCountryOwnerMask: Int8Array | null = null;
  let previewParams: PreviewParams = {
    seed: 'clay-1914',
    preset: DEFAULT_ISLAND_PRESET,
    biome: 'temperate',
    mapSize: 'medium',
    gameMode: 'classic',
    fortTemplate: 'twin_citadels',
    teamCount: 2,
  };
  let previewGridDirty = false;

  const ensureBoardSize = (mapSize?: MapSizeId, baseWaterLevel?: number, gameMode?: GameMode, sea?: SeaDepth) => {
    const preset = getBoardPreset(gameMode, mapSize, sea);
    const targetWater = baseWaterLevel ?? preset.initialWaterLevel;
    const style = gameMode === 'side' ? 'side' : 'tabletop';
    const cur = app.diorama.getBoardSize();
    if (
      cur.sizeX !== preset.sizeX ||
      cur.sizeY !== preset.sizeY ||
      cur.sizeZ !== preset.sizeZ ||
      cur.style !== style
    ) {
      app.diorama.resizeBoard(preset.sizeX, preset.sizeY, preset.sizeZ, targetWater, style);
    } else {
      app.diorama.setBaseWaterLevel(targetWater);
    }
    app.camera.setBoardSize(
      preset.sizeX,
      preset.sizeY,
      preset.sizeZ,
      preset.maxOrbitDistance,
      preset.setupOrbitDistance,
    );
    return preset;
  };

  const build = (params: PreviewParams): void => {
    const resolvedCountryMap =
      params.gameMode !== 'forts' && params.preset === 'country'
        ? (params.resolvedCountryMap ?? resolveCountryMap(params.countryMap, [], params.seed))
        : undefined;
    previewParams = {
      seed: params.seed,
      preset: params.preset,
      biome: params.biome,
      mapSize: params.mapSize,
      gameMode: params.gameMode,
      fortTemplate: params.fortTemplate,
      teamCount: params.teamCount,
      ...(params.stripStyle ? { stripStyle: params.stripStyle } : {}),
      ropeAnchors: params.ropeAnchors,
      sea: params.sea,
      ...(params.countryMap
        ? {
            countryMap: {
              ...params.countryMap,
              countries: [...params.countryMap.countries],
            },
          }
        : {}),
      ...(resolvedCountryMap
        ? {
            resolvedCountryMap: {
              layout: resolvedCountryMap.layout,
              countries: [...resolvedCountryMap.countries],
            },
          }
        : {}),
    };

    if (
      app.modes.mode === 'setup' &&
      app.mapChoice.selectedId !== null &&
      app.mapChoice.active !== null
    ) {
      const mapSize = app.mapChoice.active.mapSize ?? params.mapSize;
      const biome = app.mapChoice.active.biome ?? params.biome;
      const customPreset = ensureBoardSize(
        mapSize,
        app.mapChoice.active.waterLevel,
        app.mapChoice.active.grid.strip ? 'side' : undefined,
      );
      const waterLevel = app.mapChoice.active.waterLevel ?? customPreset.initialWaterLevel;
      const clonedPreview =
        params.gameMode === 'forts' && app.mapChoice.active.fortSlots && app.mapChoice.active.fortSlots.length > 0
          ? stampPreviewFortsOnClone(
              app.mapChoice.active.grid,
              app.mapChoice.active.fortSlots,
              waterLevel,
              params.teamCount,
            )
          : app.mapChoice.active.grid.clone();
      previewGrid = clonedPreview;
      previewCountryOwnerMask = null;
      previewGridDirty = true;
      app.diorama.mesher.setBiome(biome);
      clonedPreview.markAllDirty();
      app.diorama.mesher.syncDirtyChunks(clonedPreview);
      app.diorama.setWaterLevel(waterLevel, true);
      app.diorama.fogTexture.setEnabled(false);
      app.diorama.fogTexture.setCutaway(false);
      app.diorama.fogTexture.resetImmediate(null);
      return;
    }

    const sea = seaOf(params);
    const preset = ensureBoardSize(params.mapSize, undefined, params.gameMode, sea);
    app.diorama.mesher.setBiome(params.biome);
    let waterLevel = preset.initialWaterLevel;
    if (params.gameMode === 'side') {
      // Same seed and resolved style as MatchEngine will use at match start.
      previewGrid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ, { strip: true });
      generateStrip(previewGrid, {
        seed: params.seed,
        style: resolveStripStyle(params.stripStyle, params.seed),
        biome: params.biome,
        waterLevel,
        ropeAnchors: params.ropeAnchors,
        sea,
      });
      previewCountryOwnerMask = null;
    } else if (params.gameMode === 'forts') {
      const teamCount = clamp(Math.round(params.teamCount || 2), 2, 4);
      const arena = generateFortArena(
        params.seed,
        params.fortTemplate,
        params.biome,
        params.mapSize,
        teamCount,
        params.ropeAnchors,
        sea,
      );
      const fortPreviewSystem = new FortSystem(arena.slots, teamCount);
      fortPreviewSystem.initializeKeeps(arena.grid, arena.waterLevel);
      previewGrid = arena.grid;
      previewCountryOwnerMask = null;
      waterLevel = arena.waterLevel;
    } else {
      previewGrid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ);
      const genRes = generateIsland(previewGrid, {
        seed: params.seed,
        preset: params.preset,
        biome: params.biome,
        waterLevel: preset.initialWaterLevel,
        countryMap: resolvedCountryMap,
        ropeAnchors: params.ropeAnchors,
        sea,
      });
      previewCountryOwnerMask = genRes.countryOwnerMask;
    }
    app.diorama.mesher.syncDirtyChunks(previewGrid);
    app.diorama.setWaterLevel(waterLevel, true);
    app.diorama.fogTexture.setEnabled(false);
    app.diorama.fogTexture.setCutaway(false);
    app.diorama.fogTexture.resetImmediate(null);
    previewGridDirty = false;
  };

  const refreshMaps = (selectedId: string | null = app.mapChoice.selectedId): void => {
    const maps = app.mapLibrary.listMaps();
    const validSelected =
      selectedId !== null && maps.some((m) => m.id === selectedId) ? selectedId : null;
    app.setupOverlay.setCustomMaps(maps, validSelected);
    // The overlay refuses a map that does not fit its mode: take its word for what is picked
    app.mapChoice.selectedId = app.setupOverlay.getCurrentConfig().customMapId ?? null;
  };

  const loadCustom = (mapId: string): boolean => {
    const loaded = app.mapLibrary.loadMap(mapId);
    if (!loaded.ok) {
      app.mapChoice.selectedId = null;
      app.mapChoice.clear();
      refreshMaps(null);
      build(app.setupOverlay.getPreviewParams());
      return false;
    }

    app.mapChoice.selectedId = loaded.map.id;
    app.mapChoice.active = {
      grid: loaded.grid,
      spawns: loaded.map.spawns.map((pin) => ({ ...pin })),
      fortSlots:
        loaded.map.fortSlots && loaded.map.fortSlots.length > 0
          ? cloneFortSlotDefs(loaded.map.fortSlots)
          : null,
      waterLevel: loaded.map.waterLevel,
      id: loaded.map.id,
      name: loaded.map.name,
      biome: loaded.map.biome,
      mapSize: loaded.map.mapSize,
    };

    previewCountryOwnerMask = null;
    build(app.setupOverlay.getPreviewParams());
    return true;
  };

  /**
   * Re-sync the shared library, then re-render only if the player is still in `mode`.
   * In setup, a selected map that vanished or changed on the server is reloaded so
   * nobody plays a stale or deleted map.
   */
  const refreshLibraryFor = (mode: AppMode): void => {
    const selectedBefore = app.mapChoice.selectedId;
    const updatedBefore = app.mapLibrary.listMaps().find((m) => m.id === selectedBefore)?.updatedAt;
    void Promise.all([app.countryLibrary.refresh(), app.teamLibrary.refresh()]).then(() => {
      if (mode === 'setup' && app.modes.mode === 'setup') app.setupOverlay.refreshTeamLibrary();
      if (mode === 'lobby' && app.modes.mode === 'lobby') app.lobbyOverlay.refreshTeamLibrary();
    });
    void app.mapLibrary.refresh().then(() => {
      if (app.modes.mode !== mode) return;
      if (mode === 'lobby') {
        app.lobbyOverlay.setCustomMaps(app.mapLibrary.listMaps());
        return;
      }
      const sel = app.mapChoice.selectedId;
      if (sel !== null && sel === selectedBefore) {
        const now = app.mapLibrary.listMaps().find((m) => m.id === sel);
        if (!now || now.updatedAt !== updatedBefore) {
          refreshMaps(sel); // it may be gone, or now be the other kind of map
          if (app.mapChoice.selectedId !== null) {
            loadCustom(sel);
          } else {
            app.mapChoice.clear();
            build(app.setupOverlay.getPreviewParams());
          }
          return;
        }
      }
      refreshMaps(app.mapChoice.selectedId);
    });
  };

  return {
    build,
    loadCustom,
    refreshMaps,
    refreshLibraryFor,
    ensureBoardSize,
    markDirty(): void {
      previewGridDirty = true;
    },
    /** A match or the lobby put something else on the board: take what is given, and count the preview as used. */
    adopt(next: { grid?: VoxelGrid; ownerMask?: Int8Array | null; params?: PreviewParams }): void {
      if (next.grid) previewGrid = next.grid;
      if (next.ownerMask !== undefined) previewCountryOwnerMask = next.ownerMask;
      if (next.params) previewParams = next.params;
      previewGridDirty = true;
    },
    get grid(): VoxelGrid {
      return previewGrid;
    },
    get params(): PreviewParams {
      return previewParams;
    },
    get ownerMask(): Int8Array | null {
      return previewCountryOwnerMask;
    },
    /** The board no longer shows what `params` describe. */
    get dirty(): boolean {
      return previewGridDirty;
    },
  };
}
