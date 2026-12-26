import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { FortRenderer } from '../../src/render/FortRenderer';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { FORT_BUILDING_DEFS } from '../../src/sim/game/FortBlueprints';
import {
  GRID_X,
  GRID_Z,
  VoxelMaterial,
  type FortBuildingState,
  type FortSlotState,
  type FortStateView,
  type MatchConfig,
  type MatchView,
  type SimEvent,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

interface MockCanvas2DRecord {
  canvas: {
    width: number;
    height: number;
    getContext: (kind: string) => CanvasRenderingContext2D | null;
  };
  ctx: {
    clearRect: ReturnType<typeof vi.fn>;
    fillText: ReturnType<typeof vi.fn>;
    fillRect: ReturnType<typeof vi.fn>;
  };
}

function createMockCanvasFactory() {
  const created: MockCanvas2DRecord[] = [];

  const createCanvas = () => {
    const ctx = {
      fillStyle: '#000000',
      strokeStyle: '#000000',
      lineWidth: 1,
      lineJoin: 'round',
      font: 'bold 20px sans-serif',
      textAlign: 'left',
      textBaseline: 'middle',
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      clip: vi.fn(),
      strokeText: vi.fn(),
      fillText: vi.fn(),
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: (kind: string) => (kind === '2d' ? (ctx as unknown as CanvasRenderingContext2D) : null),
    };
    const record: MockCanvas2DRecord = { canvas, ctx };
    created.push(record);
    return canvas;
  };

  return { created, createCanvas };
}

function createFlatGrid(surfaceY = 14): VoxelGrid {
  const grid = new VoxelGrid();
  for (let x = 20; x < GRID_X - 20; x++) {
    for (let z = 20; z < GRID_Z - 20; z++) {
      for (let y = 0; y <= surfaceY; y++) {
        grid.set(x, y, z, y === surfaceY ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
  }
  return grid;
}

function createBaseConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 'fort-renderer-test',
    preset: 'canyon_mesa',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 8,
    suddenDeathOneHp: false,
    crateIntervalTurns: 3,
    teams: [
      { name: 'Red', color: '#e63946', isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
      { name: 'Blue', color: '#3a86ff', isCpu: true, cpuDifficulty: 'normal', nations: ['usa'] },
    ],
    ...overrides,
  };
}

function makeSlot(overrides: Partial<FortSlotState> & { id: string }): FortSlotState {
  return {
    x: 40,
    y: 15,
    z: 40,
    ownerTeamIndex: 0,
    isKeep: false,
    neighbors: [],
    ruinCooldown: 0,
    destroyed: false,
    buildingId: null,
    connectedTeams: [0],
    ...overrides,
  };
}

function makeBuilding(
  overrides: Partial<FortBuildingState> & { id: string; slotId: string; kind: FortBuildingState['kind'] },
): FortBuildingState {
  const def = FORT_BUILDING_DEFS[overrides.kind];
  const level = overrides.level ?? 1;
  const pos = overrides.pos ?? { x: 40, y: 15, z: 40 };
  const half = def.footprintHalfXZ;
  const height = def.heightByLevel[level];
  const maxHp = overrides.maxHp ?? def.hpByLevel[level];
  return {
    teamIndex: 0,
    level,
    hp: overrides.hp ?? maxHp,
    maxHp,
    pos,
    bounds: overrides.bounds ?? {
      minX: pos.x - half,
      minY: pos.y,
      minZ: pos.z - half,
      maxX: pos.x + half,
      maxY: pos.y + height - 1,
      maxZ: pos.z + half,
    },
    foundationRatio: 1,
    structureRatio: 1,
    isolated: false,
    alive: true,
    ...overrides,
  };
}

function createMockMatchView(
  forts: FortStateView | null,
  configOverrides: Partial<MatchConfig> = {},
): { view: MatchView; engine: MatchEngine } {
  const grid = createFlatGrid(14);
  const engine = new MatchEngine(createBaseConfig(configOverrides), grid);
  const view: MatchView = {
    config: engine.config,
    grid: engine.grid,
    fog: engine.fog,
    phase: engine.phase,
    roundNumber: engine.roundNumber,
    turnCount: engine.turnCount,
    waterLevel: engine.waterLevel,
    suddenDeathActive: engine.suddenDeathActive,
    wind: engine.wind,
    teams: engine.teams,
    units: engine.units,
    projectiles: engine.projectiles,
    mines: engine.mines,
    crates: engine.crates,
    fireEmbers: engine.fireEmbers,
    gasClouds: engine.gasClouds,
    activeCritters: engine.activeCritters,
    activeDisasters: engine.activeDisasters,
    forts,
    activeTeamIndex: engine.activeTeamIndex,
    activeUnitId: engine.activeUnitId,
    turnTimer: engine.turnTimer,
    retreatTimer: engine.retreatTimer,
    selectedWeapon: engine.selectedWeapon,
    fuseSeconds: engine.fuseSeconds,
    isCharging: engine.isCharging,
    chargeRatio: engine.chargeRatio,
    shotgunShotsLeft: engine.shotgunShotsLeft,
    ropeLatchesLeft: engine.ropeLatchesLeft,
    activeTool: engine.activeTool,
    jetpackUsedThisTurn: engine.jetpackUsedThisTurn,
    pogoUsedThisTurn: engine.pogoUsedThisTurn,
    bridgeUsedThisTurn: engine.bridgeUsedThisTurn,
    parachuteUsedThisTurn: engine.parachuteUsedThisTurn,
    parachuteArmed: engine.parachuteArmed,
    lowGravityActive: engine.lowGravityActive,
    lowGravityUsedThisTurn: engine.lowGravityUsedThisTurn,
    damageMultiplier: engine.damageMultiplier,
    doubleDamageUsedThisTurn: engine.doubleDamageUsedThisTurn,
    radarScan: engine.radarScan,
    homingTarget: engine.homingTarget,
    winnerTeamIndex: engine.winnerTeamIndex,
    isDraw: engine.isDraw,
    stats: engine.stats,
    getActiveUnit: () => engine.getActiveUnit(),
    getTeamTotalHp: (idx) => engine.getTeamTotalHp(idx),
    getViewerTeamIndex: () => engine.getViewerTeamIndex(),
    getHazardFocusPoint: () => engine.getHazardFocusPoint(),
    getControlledCritter: () => engine.getControlledCritter(),
    getCritterFocusPoint: () => engine.getCritterFocusPoint(),
    getDisasterFocusPoint: () => engine.getDisasterFocusPoint(),
    getFortFocusPoint: () => engine.getFortFocusPoint(),
    validateTeleportTarget: (hp, hn, vt) => engine.validateTeleportTarget(hp, hn, vt),
    getLocalTeamIndex: () => engine.getLocalTeamIndex(),
    isLocalPlayerControllingTurn: () => engine.isLocalPlayerControllingTurn(),
  };
  return { view, engine };
}

function makeFortState(slots: FortSlotState[], buildings: FortBuildingState[]): FortStateView {
  return {
    slots,
    buildings,
    fortActionUsedThisTurn: false,
    repairCooldownByTeam: [0, 0],
    wonderTurnsLeftByTeam: [null, null],
    unlockedTiersByTeam: [[], []],
  };
}

describe('FortRenderer', () => {
  const origDocument = globalThis.document;
  let canvasFactory: ReturnType<typeof createMockCanvasFactory>;

  beforeEach(() => {
    canvasFactory = createMockCanvasFactory();
    (globalThis as unknown as { document: unknown }).document = {
      createElement: (tag: string) => {
        if (tag === 'canvas') return canvasFactory.createCanvas();
        return {};
      },
    };
  });

  afterEach(() => {
    (globalThis as unknown as { document: unknown }).document = origDocument;
    vi.restoreAllMocks();
  });

  it('hides root group and clears visuals in Classic Skirmish (view.forts === null)', () => {
    const renderer = new FortRenderer();
    const forts = makeFortState(
      [makeSlot({ id: 's_keep', isKeep: true, buildingId: 'b_keep' })],
      [makeBuilding({ id: 'b_keep', slotId: 's_keep', kind: 'keep' })],
    );
    const { view: fortView } = createMockMatchView(forts);
    renderer.sync(fortView, 1.0, 0);
    expect(renderer.group.visible).toBe(true);
    expect(renderer.accentGroup.children.length).toBeGreaterThan(0);
    expect(renderer.badgeGroup.children.length).toBeGreaterThan(0);

    const { view: classicView } = createMockMatchView(null);
    renderer.sync(classicView, 1.1, 0);
    expect(renderer.group.visible).toBe(false);
    expect(renderer.padGroup.children.length).toBe(0);
    expect(renderer.accentGroup.children.length).toBe(0);
    expect(renderer.badgeGroup.children.length).toBe(0);

    renderer.dispose();
  });

  it('renders tactical slot pads across all 5 states (connected, unconnected, ruin, occupied, destroyed)', () => {
    const renderer = new FortRenderer();
    const slots: FortSlotState[] = [
      makeSlot({ id: 'slot_conn', x: 32, z: 32, connectedTeams: [0], buildingId: null }),
      makeSlot({ id: 'slot_iso', x: 42, z: 32, connectedTeams: [], buildingId: null }),
      makeSlot({ id: 'slot_ruin', x: 52, z: 32, connectedTeams: [0], ruinCooldown: 2, buildingId: null }),
      makeSlot({ id: 'slot_occ', x: 62, z: 32, connectedTeams: [0], buildingId: 'b_depot' }),
      makeSlot({ id: 'slot_dead', x: 72, z: 32, connectedTeams: [], destroyed: true, buildingId: null }),
    ];
    const buildings: FortBuildingState[] = [
      makeBuilding({ id: 'b_depot', slotId: 'slot_occ', kind: 'depot', pos: { x: 62, y: 15, z: 32 } }),
    ];
    const { view } = createMockMatchView(makeFortState(slots, buildings));
    renderer.sync(view, 0.5, 0);

    const byId = new Map<string, THREE.Object3D>();
    for (const child of renderer.padGroup.children) {
      byId.set(child.userData.slotId as string, child);
    }

    const conn = byId.get('slot_conn')!;
    const iso = byId.get('slot_iso')!;
    const ruin = byId.get('slot_ruin')!;
    const occ = byId.get('slot_occ')!;
    const dead = byId.get('slot_dead')!;

    expect(conn).toBeDefined();
    expect(conn.visible).toBe(true);
    expect(conn.userData.padState).toBe('connected');
    expect(conn.position.y).toBeCloseTo(15.08, 2);

    expect(iso.visible).toBe(true);
    expect(iso.userData.padState).toBe('unconnected');
    const isoRing = iso.getObjectByName('pad-ring') as THREE.Mesh;
    expect((isoRing.material as THREE.MeshBasicMaterial).color.getHexString()).toBe('64748b');

    expect(ruin.visible).toBe(true);
    expect(ruin.userData.padState).toBe('ruin');
    const ruinRing = ruin.getObjectByName('pad-ring') as THREE.Mesh;
    expect((ruinRing.material as THREE.MeshBasicMaterial).color.getHexString()).toBe('f59e0b');

    expect(occ.userData.padState).toBe('occupied');
    const occRing = occ.getObjectByName('pad-ring') as THREE.Mesh;
    expect(occ.visible === false || occRing.visible === false).toBe(true);

    expect(dead.visible).toBe(true);
    expect(dead.userData.padState).toBe('destroyed');
    const deadRing = dead.getObjectByName('pad-ring') as THREE.Mesh;
    const deadCross = dead.getObjectByName('pad-destroyed-x')!;
    expect(deadRing.visible).toBe(false);
    expect(deadCross.visible).toBe(true);

    renderer.dispose();
  });

  it('renders build ghost preview with valid/invalid colors and bridge span preview stopped 4v before target', () => {
    const renderer = new FortRenderer();
    const slotA = makeSlot({ id: 's_a', x: 40, y: 15, z: 60, bridgeTargetSlotId: 's_b' });
    const slotB = makeSlot({ id: 's_b', x: 64, y: 15, z: 60 });

    // Hidden initially
    expect(renderer.previewGroup.visible).toBe(false);

    // Valid watchtower preview -> green (#22c55e)
    renderer.setBuildPreview(true, slotA, 'watchtower', true);
    expect(renderer.previewGroup.visible).toBe(true);
    const boxMesh = renderer.previewGroup.getObjectByName('preview-footprint') as THREE.Mesh;
    const wireMesh = renderer.previewGroup.getObjectByName('preview-wireframe') as THREE.LineSegments;
    const bridgeMesh = renderer.previewGroup.getObjectByName('preview-bridge-span') as THREE.Mesh;
    expect(boxMesh).toBeDefined();
    expect(wireMesh).toBeDefined();
    expect((boxMesh.material as THREE.MeshBasicMaterial).color.getHexString()).toBe('22c55e');
    const wtDef = FORT_BUILDING_DEFS.watchtower;
    expect(boxMesh.scale.x).toBe(wtDef.footprintHalfXZ * 2 + 1);
    expect(boxMesh.scale.y).toBe(wtDef.heightByLevel[1]);
    expect(bridgeMesh.visible).toBe(false);

    // Invalid bunker preview -> red (#ef4444)
    renderer.setBuildPreview(true, slotA, 'bunker', false);
    expect((boxMesh.material as THREE.MeshBasicMaterial).color.getHexString()).toBe('ef4444');
    expect(boxMesh.scale.x).toBe(FORT_BUILDING_DEFS.bunker.footprintHalfXZ * 2 + 1);

    // Bridge preview with target slot -> bridge span strip stretched from slotA toward slotB, stopped 4v before target
    // fullDist = 24, targetStopTrim = 4 => spanDist = 20, midpoint x = 40 + 10 = 50
    renderer.setBuildPreview(true, slotA, 'bridge', true, slotB);
    expect(bridgeMesh.visible).toBe(true);
    expect(bridgeMesh.scale.z).toBeCloseTo(20, 2);
    expect(bridgeMesh.position.x).toBeCloseTo(50, 2);
    expect(bridgeMesh.position.z).toBeCloseTo(60, 2);

    // Hide preview
    renderer.setBuildPreview(false, null, null, false);
    expect(renderer.previewGroup.visible).toBe(false);

    renderer.dispose();
  });

  it('renders animated 3D accents for Keep, Turret (including aim on fire), Wonder (dims when isolated), and Watchtower', () => {
    const renderer = new FortRenderer();
    const keep = makeBuilding({ id: 'b_keep', slotId: 's_keep', kind: 'keep', pos: { x: 30, y: 15, z: 30 } });
    const turret = makeBuilding({ id: 'b_turret', slotId: 's_turret', kind: 'turret', pos: { x: 40, y: 15, z: 30 } });
    const wonder = makeBuilding({ id: 'b_wonder', slotId: 's_wonder', kind: 'wonder', pos: { x: 50, y: 15, z: 30 } });
    const watch = makeBuilding({ id: 'b_watch', slotId: 's_watch', kind: 'watchtower', pos: { x: 60, y: 15, z: 30 } });

    const forts = makeFortState(
      [
        makeSlot({ id: 's_keep', x: 30, z: 30, isKeep: true, buildingId: 'b_keep' }),
        makeSlot({ id: 's_turret', x: 40, z: 30, buildingId: 'b_turret' }),
        makeSlot({ id: 's_wonder', x: 50, z: 30, buildingId: 'b_wonder' }),
        makeSlot({ id: 's_watch', x: 60, z: 30, buildingId: 'b_watch' }),
      ],
      [keep, turret, wonder, watch],
    );
    const { view } = createMockMatchView(forts);

    renderer.sync(view, 0.2, 0);
    const keepAccent = renderer.accentGroup.getObjectByName('fort-accent-keep-b_keep')!;
    const turretAccent = renderer.accentGroup.getObjectByName('fort-accent-turret-b_turret')!;
    const wonderAccent = renderer.accentGroup.getObjectByName('fort-accent-wonder-b_wonder')!;
    const watchAccent = renderer.accentGroup.getObjectByName('fort-accent-watchtower-b_watch')!;

    expect(keepAccent).toBeDefined();
    expect(turretAccent).toBeDefined();
    expect(wonderAccent).toBeDefined();
    expect(watchAccent).toBeDefined();

    // Keep flagpole sits atop maxY + 1 and pennant sways with time
    expect(keepAccent.position.y).toBeCloseTo(keep.bounds.maxY + 1, 2);
    const pennantPivot = keepAccent.getObjectByName('keep-pennant-pivot')!;
    const sway1 = pennantPivot.rotation.y;
    renderer.sync(view, 1.4, 0);
    expect(pennantPivot.rotation.y).not.toBeCloseTo(sway1, 3);

    // Turret aims toward targetPos on FORT_TURRET_FIRE
    const barrelPivot = turretAccent.getObjectByName('turret-barrel-pivot')!;
    renderer.handleEvents([
      {
        type: 'FORT_TURRET_FIRE',
        buildingId: 'b_turret',
        teamIndex: 0,
        from: { x: 40, y: turret.bounds.maxY + 0.8, z: 30 },
        targetPos: { x: 60, y: 16, z: 30 }, // +X direction => yaw = +PI/2
      },
    ]);
    renderer.sync(view, 1.5, 0);
    expect(barrelPivot.rotation.y).toBeCloseTo(Math.PI / 2, 1);

    // Wonder halo rotates & dims when isolated
    const wonderHalo = wonderAccent.getObjectByName('wonder-halo') as THREE.Mesh;
    const brightOpacity = (wonderHalo.material as THREE.MeshBasicMaterial).opacity;
    const watchBeacon = watchAccent.getObjectByName('watchtower-beacon') as THREE.Mesh;
    const brightBeaconOpacity = (watchBeacon.material as THREE.MeshBasicMaterial).opacity;

    wonder.isolated = true;
    watch.isolated = true;
    renderer.sync(view, 2.0, 0);
    expect((wonderHalo.material as THREE.MeshBasicMaterial).opacity).toBeLessThan(brightOpacity);
    expect((watchBeacon.material as THREE.MeshBasicMaterial).opacity).toBeLessThan(brightBeaconOpacity);

    renderer.dispose();
  });

  it('caches world badges (redraws ONLY on state change) and enforces visibility rules & headless safety', () => {
    const renderer = new FortRenderer();
    const keep = makeBuilding({ id: 'b_keep', slotId: 's_keep', kind: 'keep', pos: { x: 30, y: 15, z: 30 } });
    const depot = makeBuilding({ id: 'b_depot', slotId: 's_depot', kind: 'depot', pos: { x: 42, y: 15, z: 30 } });
    const wonder = makeBuilding({ id: 'b_wonder', slotId: 's_wonder', kind: 'wonder', pos: { x: 54, y: 15, z: 30 } });

    const forts = makeFortState(
      [
        makeSlot({ id: 's_keep', x: 30, z: 30, isKeep: true, buildingId: 'b_keep' }),
        makeSlot({ id: 's_depot', x: 42, z: 30, buildingId: 'b_depot' }),
        makeSlot({ id: 's_wonder', x: 54, z: 30, buildingId: 'b_wonder' }),
      ],
      [keep, depot, wonder],
    );
    const { view } = createMockMatchView(forts);

    // Initial sync: Keep & Wonder get visible badges; full-HP connected unhovered Depot does NOT
    renderer.sync(view, 0.1, 0, null);
    expect(renderer.badgeGroup.getObjectByName('fort-badge-b_keep')?.visible).toBe(true);
    expect(renderer.badgeGroup.getObjectByName('fort-badge-b_wonder')?.visible).toBe(true);
    const depotBadgeHidden = renderer.badgeGroup.getObjectByName('fort-badge-b_depot');
    expect(depotBadgeHidden === undefined || depotBadgeHidden.visible === false).toBe(true);

    // Multiple syncs with identical state MUST NOT redraw cached CanvasTextures
    const drawCountsAfterFirst = canvasFactory.created.map((c) => c.ctx.clearRect.mock.calls.length);
    expect(drawCountsAfterFirst.every((n) => n === 1)).toBe(true);

    renderer.sync(view, 0.2, 0, null);
    renderer.sync(view, 0.3, 0, null);
    expect(canvasFactory.created.map((c) => c.ctx.clearRect.mock.calls.length)).toEqual(drawCountsAfterFirst);

    // Changing Keep HP triggers exactly 1 redraw on Keep's cached badge canvas
    keep.hp = 290;
    renderer.sync(view, 0.4, 0, null);
    expect(canvasFactory.created[0].ctx.clearRect.mock.calls.length).toBe(2);
    expect(canvasFactory.created[1].ctx.clearRect.mock.calls.length).toBe(1);

    // Hovering full-HP Depot shows its badge; unhovering hides it; damaging or isolating shows it
    renderer.sync(view, 0.5, 0, 'b_depot');
    expect(renderer.badgeGroup.getObjectByName('fort-badge-b_depot')?.visible).toBe(true);

    renderer.sync(view, 0.6, 0, null);
    expect(renderer.badgeGroup.getObjectByName('fort-badge-b_depot')?.visible).toBe(false);

    depot.hp = depot.maxHp - 15;
    renderer.sync(view, 0.7, 0, null);
    expect(renderer.badgeGroup.getObjectByName('fort-badge-b_depot')?.visible).toBe(true);

    depot.hp = depot.maxHp;
    depot.isolated = true;
    renderer.sync(view, 0.8, 0, null);
    expect(renderer.badgeGroup.getObjectByName('fort-badge-b_depot')?.visible).toBe(true);

    renderer.dispose();

    // Headless environment without document / 2D canvas never throws
    delete (globalThis as unknown as { document?: unknown }).document;
    const headlessRenderer = new FortRenderer();
    expect(() => headlessRenderer.sync(view, 0.1, 0, 'b_depot')).not.toThrow();
    expect(headlessRenderer.badgeGroup.getObjectByName('fort-badge-b_keep')?.visible).toBe(true);
    expect(() => headlessRenderer.dispose()).not.toThrow();
  });

  it('enforces zero-spoiler Fog-of-War gating while globally revealing alive connected enemy Wonders', () => {
    const renderer = new FortRenderer();
    const friendlySlot = makeSlot({ id: 's_t0', x: 30, z: 30, ownerTeamIndex: 0, connectedTeams: [0], buildingId: 'b_t0_keep' });
    const enemyKeepSlot = makeSlot({ id: 's_t1_keep', x: 96, z: 96, ownerTeamIndex: 1, connectedTeams: [1], buildingId: 'b_t1_keep', isKeep: true });
    const enemyOpenSlot = makeSlot({ id: 's_t1_open', x: 90, z: 96, ownerTeamIndex: 1, connectedTeams: [1], buildingId: null });
    const enemyWonderSlot = makeSlot({ id: 's_t1_wonder', x: 96, z: 86, ownerTeamIndex: 1, connectedTeams: [1], buildingId: 'b_t1_wonder' });

    const friendlyKeep = makeBuilding({ id: 'b_t0_keep', slotId: 's_t0', kind: 'keep', teamIndex: 0, pos: { x: 30, y: 15, z: 30 } });
    const enemyKeep = makeBuilding({ id: 'b_t1_keep', slotId: 's_t1_keep', kind: 'keep', teamIndex: 1, pos: { x: 96, y: 15, z: 96 } });
    const enemyWonder = makeBuilding({ id: 'b_t1_wonder', slotId: 's_t1_wonder', kind: 'wonder', teamIndex: 1, pos: { x: 96, y: 15, z: 86 }, isolated: false });

    const forts = makeFortState(
      [friendlySlot, enemyKeepSlot, enemyOpenSlot, enemyWonderSlot],
      [friendlyKeep, enemyKeep, enemyWonder],
    );
    const { view, engine } = createMockMatchView(forts, { fogOfWar: true, fogVisionRadius: 16 });
    engine.units[0].pos = { x: 30, y: 16, z: 30 };
    engine.units[1].pos = { x: 96, y: 16, z: 96 };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    renderer.sync(view, 0.5, 0);

    // Friendly Keep is visible
    expect(renderer.accentGroup.getObjectByName('fort-accent-keep-b_t0_keep')?.visible).toBe(true);
    expect(renderer.badgeGroup.getObjectByName('fort-badge-b_t0_keep')?.visible).toBe(true);

    // Unspotted enemy open slot, enemy Keep accent, and enemy Keep badge are hidden
    const enemyOpenPad = renderer.padGroup.children.find((c) => c.userData.slotId === 's_t1_open');
    expect(enemyOpenPad === undefined || enemyOpenPad.visible === false).toBe(true);
    const enemyKeepAccent = renderer.accentGroup.getObjectByName('fort-accent-keep-b_t1_keep');
    expect(enemyKeepAccent === undefined || enemyKeepAccent.visible === false).toBe(true);
    const enemyKeepBadge = renderer.badgeGroup.getObjectByName('fort-badge-b_t1_keep');
    expect(enemyKeepBadge === undefined || enemyKeepBadge.visible === false).toBe(true);

    // Alive connected enemy Wonder IS globally visible!
    expect(renderer.accentGroup.getObjectByName('fort-accent-wonder-b_t1_wonder')?.visible).toBe(true);
    expect(renderer.badgeGroup.getObjectByName('fort-badge-b_t1_wonder')?.visible).toBe(true);

    // Isolated enemy Wonder outside Fog vision is hidden again
    enemyWonder.isolated = true;
    renderer.sync(view, 0.6, 0);
    const isolatedWonderAccent = renderer.accentGroup.getObjectByName('fort-accent-wonder-b_t1_wonder');
    const isolatedWonderBadge = renderer.badgeGroup.getObjectByName('fort-badge-b_t1_wonder');
    expect(isolatedWonderAccent === undefined || isolatedWonderAccent.visible === false).toBe(true);
    expect(isolatedWonderBadge === undefined || isolatedWonderBadge.visible === false).toBe(true);

    renderer.dispose();
  });

  it('prevents Fog slot color/occupancy/ruin leaks on neutral slots for local viewers', () => {
    const renderer = new FortRenderer();
    // (a) Spotted neutral slot near team 0 (x=36,z=30) that is connected ONLY to enemy team 1
    const spottedNeutral = makeSlot({
      id: 's_neutral_spotted',
      x: 36,
      z: 30,
      ownerTeamIndex: null,
      connectedTeams: [1],
      buildingId: null,
    });
    // (b) Unspotted neutral slot far from team 0 (x=96,z=96) that is connected to team 0 (via bridge),
    //     but has an unspotted enemy building on it AND another unspotted neutral slot with ruinCooldown/destroyed
    const unspottedNeutralEnemyBldg = makeSlot({
      id: 's_neutral_unspotted_bldg',
      x: 96,
      z: 96,
      ownerTeamIndex: null,
      connectedTeams: [0, 1],
      buildingId: 'b_t1_depot',
    });
    const unspottedNeutralRuin = makeSlot({
      id: 's_neutral_unspotted_ruin',
      x: 92,
      z: 96,
      ownerTeamIndex: null,
      connectedTeams: [0],
      ruinCooldown: 2,
      destroyed: false,
      buildingId: null,
    });
    const unspottedNeutralDestroyed = makeSlot({
      id: 's_neutral_unspotted_dead',
      x: 88,
      z: 96,
      ownerTeamIndex: null,
      connectedTeams: [0],
      ruinCooldown: 0,
      destroyed: true,
      buildingId: null,
    });
    const enemyDepot = makeBuilding({
      id: 'b_t1_depot',
      slotId: 's_neutral_unspotted_bldg',
      kind: 'depot',
      teamIndex: 1,
      pos: { x: 96, y: 15, z: 96 },
    });

    const forts = makeFortState(
      [spottedNeutral, unspottedNeutralEnemyBldg, unspottedNeutralRuin, unspottedNeutralDestroyed],
      [enemyDepot],
    );
    const { view, engine } = createMockMatchView(forts, { fogOfWar: true, fogVisionRadius: 16 });
    engine.units[0].pos = { x: 30, y: 16, z: 30 };
    engine.units[1].pos = { x: 96, y: 16, z: 96 };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    renderer.sync(view, 0.5, 0);

    const byId = new Map<string, THREE.Object3D>();
    for (const child of renderer.padGroup.children) {
      byId.set(child.userData.slotId as string, child);
    }

    // (a) Spotted neutral slot connected to unspotted enemy renders slate 'unconnected' (NOT enemy blue #3a86ff)
    const spottedPad = byId.get('s_neutral_spotted')!;
    expect(spottedPad).toBeDefined();
    expect(spottedPad.visible).toBe(true);
    expect(spottedPad.userData.padState).toBe('unconnected');
    const spottedRing = spottedPad.getObjectByName('pad-ring') as THREE.Mesh;
    expect((spottedRing.material as THREE.MeshBasicMaterial).color.getHexString()).toBe('64748b');

    // (b) Unspotted neutral slots connected to team 0 do NOT leak enemy occupancy, ruinCooldown, or destroyed state
    const unspottedBldgPad = byId.get('s_neutral_unspotted_bldg')!;
    expect(unspottedBldgPad.visible).toBe(true);
    expect(unspottedBldgPad.userData.padState).toBe('connected');

    const unspottedRuinPad = byId.get('s_neutral_unspotted_ruin')!;
    expect(unspottedRuinPad.visible).toBe(true);
    expect(unspottedRuinPad.userData.padState).toBe('connected');

    const unspottedDeadPad = byId.get('s_neutral_unspotted_dead')!;
    expect(unspottedDeadPad.visible).toBe(true);
    expect(unspottedDeadPad.userData.padState).toBe('connected');

    renderer.dispose();
  });

  it('deduplicates Keep collapse VFX when FORT_BUILDING_COLLAPSED (kind: keep) and FORT_KEEP_DESTROYED arrive together', () => {
    const singleKeepRenderer = new FortRenderer();
    singleKeepRenderer.handleEvents([
      { type: 'FORT_KEEP_DESTROYED', teamIndex: 1, pos: { x: 80, y: 15, z: 80 } },
    ]);
    const expectedVfxCount = singleKeepRenderer.vfxGroup.children.length;
    expect(expectedVfxCount).toBeGreaterThan(0);

    const batchRenderer = new FortRenderer();
    batchRenderer.handleEvents([
      {
        type: 'FORT_BUILDING_COLLAPSED',
        buildingId: 'b_keep_1',
        slotId: 's_keep_1',
        kind: 'keep',
        teamIndex: 1,
        pos: { x: 80, y: 15, z: 80 },
      },
      { type: 'FORT_KEEP_DESTROYED', teamIndex: 1, pos: { x: 80, y: 15, z: 80 } },
    ]);
    expect(batchRenderer.vfxGroup.children.length).toBe(expectedVfxCount);

    singleKeepRenderer.dispose();
    batchRenderer.dispose();
  });

  it('spawns, animates, expires, and disposes transient VFX for FORT_* events', () => {
    const renderer = new FortRenderer();
    const events: SimEvent[] = [
      { type: 'FORT_BUILDING_BUILT', buildingId: 'b1', slotId: 's1', kind: 'watchtower', teamIndex: 0, level: 1, pos: { x: 40, y: 15, z: 40 } },
      { type: 'FORT_BUILDING_REPAIRED', buildingId: 'b1', teamIndex: 0, hpRestored: 36, pos: { x: 40, y: 15, z: 40 } },
      { type: 'FORT_BUILDING_COLLAPSED', buildingId: 'b2', slotId: 's2', kind: 'depot', teamIndex: 0, pos: { x: 45, y: 15, z: 40 } },
      { type: 'FORT_KEEP_DESTROYED', teamIndex: 1, pos: { x: 80, y: 15, z: 80 } },
      { type: 'FORT_TURRET_FIRE', buildingId: 'b3', teamIndex: 0, from: { x: 40, y: 20, z: 40 }, targetPos: { x: 64, y: 16, z: 40 } },
      { type: 'FORT_WONDER_TICK', teamIndex: 0, turnsLeft: 2, pos: { x: 50, y: 26, z: 40 } },
    ];

    renderer.handleEvents(events);
    expect(renderer.vfxGroup.children.length).toBeGreaterThanOrEqual(6);

    const matDisposeSpy = vi.spyOn(THREE.Material.prototype, 'dispose');

    // Step 0.4s -> turret beam (0.35s) should expire & dispose while longer effects remain
    renderer.update(0.4);
    const midCount = renderer.vfxGroup.children.length;
    expect(midCount).toBeGreaterThan(0);
    expect(matDisposeSpy).toHaveBeenCalled();

    // Step another 2.0s -> all transient VFX expire & clear vfxGroup cleanly
    renderer.update(2.0);
    expect(renderer.vfxGroup.children.length).toBe(0);

    renderer.dispose();
  });

  it('strictly disposes per-building textures/materials on collapse, clear(), and shared GPU resources on dispose()', () => {
    const renderer = new FortRenderer();
    const keep = makeBuilding({ id: 'b_keep', slotId: 's_keep', kind: 'keep', pos: { x: 30, y: 15, z: 30 } });
    const wonder = makeBuilding({ id: 'b_wonder', slotId: 's_wonder', kind: 'wonder', pos: { x: 50, y: 15, z: 30 } });
    const openSlot = makeSlot({ id: 's_open', x: 40, z: 30, buildingId: null, connectedTeams: [0] });

    const forts = makeFortState(
      [
        makeSlot({ id: 's_keep', x: 30, z: 30, isKeep: true, buildingId: 'b_keep' }),
        makeSlot({ id: 's_wonder', x: 50, z: 30, buildingId: 'b_wonder' }),
        openSlot,
      ],
      [keep, wonder],
    );
    const { view } = createMockMatchView(forts);
    renderer.sync(view, 0.2, 0);

    const texDisposeSpy = vi.spyOn(THREE.Texture.prototype, 'dispose');
    const matDisposeSpy = vi.spyOn(THREE.Material.prototype, 'dispose');
    const geoDisposeSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');

    // Collapse wonder -> immediately disposes its cached CanvasTexture + SpriteMaterial + accent materials
    wonder.alive = false;
    renderer.sync(view, 0.3, 0);
    expect(texDisposeSpy).toHaveBeenCalledTimes(1);
    expect(matDisposeSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(renderer.accentGroup.getObjectByName('fort-accent-wonder-b_wonder')).toBeUndefined();
    expect(renderer.badgeGroup.getObjectByName('fort-badge-b_wonder')).toBeUndefined();

    // Spawn transient VFX, then clear() -> disposes remaining Keep badge texture/material, slot materials, & VFX
    renderer.handleEvents([
      { type: 'FORT_WONDER_TICK', teamIndex: 0, turnsLeft: 1, pos: { x: 50, y: 20, z: 30 } },
    ]);
    const texCallsBeforeClear = texDisposeSpy.mock.calls.length;
    const matCallsBeforeClear = matDisposeSpy.mock.calls.length;
    renderer.clear();
    expect(texDisposeSpy.mock.calls.length).toBeGreaterThan(texCallsBeforeClear);
    expect(matDisposeSpy.mock.calls.length).toBeGreaterThan(matCallsBeforeClear);
    expect(renderer.padGroup.children.length).toBe(0);
    expect(renderer.accentGroup.children.length).toBe(0);
    expect(renderer.badgeGroup.children.length).toBe(0);
    expect(renderer.vfxGroup.children.length).toBe(0);

    // dispose() disposes all shared geometries & materials and is idempotent
    const geoCallsBeforeDispose = geoDisposeSpy.mock.calls.length;
    const matCallsBeforeDispose = matDisposeSpy.mock.calls.length;
    renderer.dispose();
    expect(geoDisposeSpy.mock.calls.length).toBeGreaterThan(geoCallsBeforeDispose);
    expect(matDisposeSpy.mock.calls.length).toBeGreaterThan(matCallsBeforeDispose);

    const geoAfterFirst = geoDisposeSpy.mock.calls.length;
    renderer.dispose();
    expect(geoDisposeSpy.mock.calls.length).toBe(geoAfterFirst);
  });
});
