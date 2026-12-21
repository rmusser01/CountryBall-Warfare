# Forts Mode — Part 1 (Core Siege & Stronghold Warfare) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a playable **Forts Siege** game mode across local play, CPU AI, and authoritative online multiplayer with 3 procedural 3D voxel Fort templates (`2–4` teams), destructible voxel Keeps & 6 constructible buildings, foundation collapse physics, connected territory slots, Watchtower Fog-of-War vision, and multi-path victory conditions.

**Architecture:** Three pure-TypeScript simulation modules (`FortMapGenerator`, `FortBlueprints`, `FortSystem`) isolate all Forts terrain generation, voxel stamping, territory connectivity, integrity/collapse, overwatch, and victory rules cleanly from Classic Skirmish (`MatchEngine.forts` is `null` in Classic mode). Stamping/collapsing directly into `VoxelGrid` automatically syncs fort geometry online via existing `voxel_delta` replication, while `MatchView`, `Protocol.ts`, `FogFilter.ts`, `RemoteMatchView`, `MatchSession`, `GameRoom`, `FortRenderer`, `SoundEngine`, `SetupOverlay`, `LobbyOverlay`, `MatchHud`, and `main.ts` wire local & online UX end-to-end.

**Tech Stack:** TypeScript, Three.js, Web Audio API, Vite, Vitest, Node.js WebSocket server (`ws`).

**Spec:** `docs/superpowers/specs/2026-12-20-forts-mode-core-design.md` (Section 8 "Review Refinements" is binding and overrides earlier sections on conflict).

## Global Constraints

- `src/sim/` MUST remain 100% pure TypeScript: zero `three`, DOM, Web Audio, `btoa`/`atob`, `Buffer`, or `Math.random()`. Fixed `FIXED_DT = 1/60`, deterministic seeded RNG only.
- No Pointer Lock in match mode.
- `y = 0` bedrock (`VoxelMaterial.BEDROCK`) is never carved by generation, foundation pours, explosions, digging, or collapses.
- Use ONLY existing `VoxelMaterial` enum values (`0..7`: `ROCK`, `CHARRED`, `SAND`, `SNOW`, etc.); never add new enum values.
- All structural Fort blueprint walls, piers, and Fort Bridge decks are **≥ 2 voxels thick** (speck-prune safe); decorative 1-voxel parapet merlons are excluded from `foundationVoxels`.
- Classic Skirmish isolation: when `config.gameMode !== 'forts'`, `MatchEngine.forts === null` and `FilteredMatchSnapshot.forts === null`.
- Zero-spoiler Fog-of-War gating across local & online snapshots, events, visuals, and audio (exception: alive connected **Wonders** reveal a `10v` radius globally to all teams).
- Strict GPU `.dispose()` on all geometries, materials, and cached badge `CanvasTexture`s.
- Every UI button calls `.blur()` on click; hotkeys (`[B]`, `[Esc]`, `[Tab]`) yield when `isEditableElementFocused()`.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/sim/game/Types.ts` | `GameMode`, `FortTemplateId`, `FortBuildingKind`, `FortSlotDef`, `FortSlotState`, `FortBuildingState`, `FortStateView`, 8 `FORT_*` `SimEvent`s, `ProjectileState.isTurretShell`/`ownerTeamIndex`, `MatchConfig.gameMode`/`fortTemplate`, `MatchView.forts`/`getFortFocusPoint`. |
| `src/sim/voxel/VoxelGrid.ts` | Optional `isProtectedVoxel?: (x: number, y: number, z: number) => boolean` predicate on `carveCrater` for Keep reinforced core plinth protection. |
| `src/sim/game/Weapons.ts` | `createFortsTeamAmmo(superWeapons)` returning Forts Core Breach Kit starter ammo. |
| `src/sim/game/FortBlueprints.ts` *(new)* | Pure voxel stampers for `13×13` Keep (with `7×7×2` core plinth) and 6 buildings (Lv.1/Lv.2), crater foundation pour (≤ 6v), safe clearance checks, and blueprint metadata. |
| `src/sim/voxel/FortMapGenerator.ts` *(new)* | Procedural Fort arena generator (`twin_citadels`, `siege_causeway`, `highland_bastion`) for 2–4 teams across Small/Medium/Large. |
| `src/sim/game/FogOfWar.ts` | Optional 6th parameter `extraVisionSources` on `update(...)` for Watchtowers (team-scoped, scaled) and Wonders (global `10v`). |
| `src/sim/game/FortSystem.ts` *(new)* | Pure-TS Forts simulation: territory BFS, Build/Upgrade/Repair, caps/cooldowns, one-time unlock tiers, damage/integrity/collapse queue, Bunker shelter, Watchtower/Wonder vision, Turret overwatch state machine, Sudden Death degradation, victory detection. |
| `src/sim/game/MatchEngine.ts` | Delegates to `FortSystem` when `gameMode === 'forts'`, exposes `fortActionBuild`/`Upgrade`/`Repair`, `forts`, `getFortFocusPoint()`, Keep elimination & Wonder short-circuit. |
| `src/sim/ai/CpuPlanner.ts` | `CpuCommand.fortAction`, single-attempt pre-attack builder AI, Fog-compliant exposed-parapet siege targeting for Wonders/Keeps/buildings. |
| `src/net/Protocol.ts`, `FogFilter.ts`, `RemoteMatchView.ts`, `MatchSession.ts`, `server/GameRoom.ts` | Online `gameMode`/`fortTemplate` config, `fort_build`/`upgrade`/`repair` actions, Fog-redacted `FilteredMatchSnapshot.forts` & 8 `FORT_*` events, `ProjectileState.ownerTeamIndex`, local + server CPU `fortAction`. |
| `src/render/FortRenderer.ts` *(new)* | 3D slot pads, hover ghost & bridge previews, Keep banners, Turret barrels, Wonder beacons, cached Fog-gated badges, build/collapse/turret VFX with `.dispose()`. |
| `src/render/HybridCamera.ts`, `src/audio/SoundEngine.ts` | Camera focus on Turret overwatch (`getFortFocusPoint`) & `ownerTeamIndex` projectile ownership; procedural Web Audio SFX for all 8 `FORT_*` events. |
| `src/ui/SetupOverlay.ts`, `LobbyOverlay.ts`, `MatchHud.ts`, `src/style.css`, `src/main.ts` | Game Mode & Fort Template selectors + 3D Preview, inline Keep HP & Wonder countdown in `TeamPanel`, `[B]` Fort Build Tray, `pickFortTarget`, hotkey/modal precedence, trauma shake, Fog event gating, toasts. |

---

### Task 1: Core Fort Types, `VoxelGrid` Keep-Core Guard, Forts Starter Ammo, `FortBlueprints` & `FortMapGenerator`

**Files:**
- Modify: `src/sim/game/Types.ts`, `src/sim/voxel/VoxelGrid.ts`, `src/sim/game/Weapons.ts`
- Create: `src/sim/game/FortBlueprints.ts`, `src/sim/voxel/FortMapGenerator.ts`
- Test: `tests/sim/fort-map-generator.test.ts` *(new)*, `tests/sim/fort-blueprints.test.ts` *(new)*

**Interfaces:**
- Consumes: `VoxelGrid`, `VoxelMaterial`, `MAP_SIZE_PRESETS`, `createRng`, `createNoise2D`, `findSpawnPoints`.
- Produces:
  - `GameMode`, `FortTemplateId`, `FortBuildingKind`, `FortSlotDef`, `FortSlotState`, `FortBuildingState`, `FortStateView`, `FortActionCommand`, 8 `FORT_*` `SimEvent`s, `MatchConfig.gameMode`/`fortTemplate`, `ProjectileState.isTurretShell`/`ownerTeamIndex`. *(Do NOT add required fields to `MatchView` yet — Task 5 adds `forts` & `getFortFocusPoint` to `MatchView` together with `RemoteMatchView` so `tsc --noEmit` stays green at every task.)*
  - `VoxelGrid.carveCrater(center: Vec3, radius: number, isProtectedVoxel?: (x: number, y: number, z: number) => boolean)`
  - `createFortsTeamAmmo(superWeapons?: SuperWeaponMode): Record<WeaponId, number>`
  - `FORT_BUILDING_DEFS`, `stampFortStructure(grid, slot, kind, level, bridgeTargetSlot?)` returning `{ bounds, foundationVoxels, structureVoxels, coreProtectedVoxels, roofVoxels, interiorBounds?, topY, pouredCount }`, `measurePadSupport(grid, slot, waterLevel)` returning `{ buildable, maxDrop, submergedRatio }`
  - `generateFortArena(seed, template, biome, mapSize, teamCount): GeneratedFortArena`

- [ ] **Step 1: Write failing tests (`tests/sim/fort-blueprints.test.ts` and `tests/sim/fort-map-generator.test.ts`)**
  - Test `carveCrater` skips voxels where `isProtectedVoxel(x, y, z)` returns `true` while carving unprotected neighbors normally and never carving `y = 0`.
  - Test `createFortsTeamAmmo('crates')` grants `-1` for `bazooka/grenade/bat/poke/blowtorch/drill`, exact starter counts for tactical kit, `0` for building-unlocked heavy/super weapons; `'sandbox'` grants `1` per super weapon.
  - Test `stampFortStructure` for `keep` (`13×13`, `7×7×2` `coreProtectedVoxels`) and all 6 constructible buildings (`watchtower`, `turret`, `depot`, `bunker`, `bridge`, `wonder`, Lv.1 & Lv.2): uses ONLY `VoxelMaterial` `0..7`, structural walls/bridges ≥ 2v thick, pours foundation down to solid ground over a 4v crater, rejects `measurePadSupport` when crater > 6v or > 50% submerged.
  - Test `generateFortArena` across all 3 templates (`twin_citadels`, `siege_causeway`, `highland_bastion`), team counts `2`, `3`, `4`, and sizes `small`/`medium`/`large`: deterministic by seed, `y = 0` bedrock 100% intact, ≥ 8v diggable subterranean mass beneath every Keep, valid connected slot graph (each team has 1 Keep + 5 home slots; `siege_causeway` has 1–2 neutral center slots reachable via `bridgeTargetSlotId`), valid spawn anchors, symmetry on `twin_citadels`/`siege_causeway`.
- [ ] **Step 2: Run targeted Vitest to confirm failure**
  - Run: `npx vitest run tests/sim/fort-blueprints.test.ts tests/sim/fort-map-generator.test.ts`
  - Expected: FAIL (modules/exports not defined yet).
- [ ] **Step 3: Implement `Types.ts`, `VoxelGrid.ts`, `Weapons.ts`, `FortBlueprints.ts`, and `FortMapGenerator.ts`**
  - Keep `src/sim/` 100% pure TS and deterministic.
- [ ] **Step 4: Run targeted tests + `npx tsc --noEmit`**
  - Run: `npx vitest run tests/sim/fort-blueprints.test.ts tests/sim/fort-map-generator.test.ts tests/sim/roster-weapons.test.ts && npx tsc --noEmit`
  - Expected: PASS, 0 TS errors.
- [ ] **Step 5: Commit**
  - `git commit -m "feat(sim): add Forts Mode types, blueprints, starter ammo, keep-core guard, and FortMapGenerator"`

---

### Task 2: Pure-TS `FortSystem` & `FogOfWar` Extra Vision Sources

**Files:**
- Modify: `src/sim/game/FogOfWar.ts`
- Create: `src/sim/game/FortSystem.ts`
- Test: `tests/sim/fort-system.test.ts` *(new)*

**Interfaces:**
- Consumes: Task 1 types, `FORT_BUILDING_DEFS`, `stampFortStructure`, `measurePadSupport`, `FogOfWar`, `raycastVoxels`.
- Produces:
  - `FogOfWar.update(units, projectiles, waterLevel, dt, critters?, extraVisionSources?: ReadonlyArray<{ teamIndex: number | null; pos: Vec3; radius: number }>)`
  - `class FortSystem`:
    - `readonly view: FortStateView` (plus `getSnapshot(): FortStateView`)
    - `initializeKeeps(grid, waterLevel): void`
    - `isProtectedKeepVoxel(x, y, z): boolean`
    - `buildOnSlot(slotId, kind, teamIndex, grid, units, waterLevel, rng, teamAmmo, superWeaponsMode, fogEnabled): { ok: boolean; events: SimEvent[] }`
    - `upgradeBuilding(buildingId, teamIndex, grid, units, waterLevel, teamAmmo, fogEnabled): { ok: boolean; events: SimEvent[] }`
    - `repairBuilding(buildingId, teamIndex, grid, suddenDeathActive): { ok: boolean; events: SimEvent[] }`
    - `onRoundStart(grid, suddenDeathActive): { collapses: FortCollapseDescriptor[]; destroyedKeepTeams: number[]; events: SimEvent[] }`
    - `onTurnStart(teamIndex, rng, teamAmmo): { wonderWinnerTeamIndex: number | null; events: SimEvent[] }`
    - `onExplosion(center, radius, maxDamage, source, grid): { collapses: FortCollapseDescriptor[]; destroyedKeepTeams: number[]; events: SimEvent[] }`
    - `onVoxelDamage(hitPos, damage, source, grid): { collapses: FortCollapseDescriptor[]; destroyedKeepTeams: number[]; events: SimEvent[] }`
    - `reconcileTerrain(grid): { collapses: FortCollapseDescriptor[]; destroyedKeepTeams: number[]; events: SimEvent[] }`
    - `getBunkerDamageMultiplier(unit, grid): number`
    - `getExtraVisionSources(fogBaseRadius: number, waterLevel: number): Array<{ teamIndex: number | null; pos: Vec3; radius: number }>`
    - `resetTurnOverwatch(): void`
    - `stepOverwatch(dt, activeTeamIndex, actingUnit, turnSkipped, grid, units, fog): { active: boolean; focusPoint: Vec3 | null; firedShell: FortTurretShellSpec | null; events: SimEvent[] }`
    - `getFocusPoint(): Vec3 | null`

- [ ] **Step 1: Write failing tests (`tests/sim/fort-system.test.ts`)**
  - Territory BFS connectivity + isolation when intermediate building or Fort Bridge collapses.
  - Build/Upgrade/Repair rules: 1 free action/turn, 5-building cap, separate 2-bridge cap, Wonder requires ≥ 2 other connected non-Keep buildings & max 1/team.
  - Anti-farming: 1st Lv.1 & 1st Lv.2 build grants unlock ammo; rebuilding after destruction does NOT re-grant unlock ammo.
  - Cooldowns: 2-round `ruinCooldown` decremented by `onRoundStart()` (tested on both home slot and neutral contested slot); 3-round `repairCooldown` disabled in Sudden Death.
  - Safe placement: enemy unit blocks build; friendly unit inside AABB lifts onto roof; friendly unit in tunnel below `baseY - 1` is untouched; blocked roof headroom rejects build; crater > 6v marks `slot.destroyed = true`.
  - Damage & Collapse: `1.25×` siege multiplier, normal building collapses at `< 35%` foundation / `< 25%` structure / `hp <= 0`; Keep core plinth resists carving when `hp > 50%` and collapses at `hp <= 0` or `(< 20% foundation && hp <= 50%)`; bounded chain-collapse queue prevents re-entrancy.
  - Bunker shelter: `-35%` (Lv.1) / `-50%` (Lv.2) inside interior AABB **only** when solid roof voxel exists overhead; blasting roof removes bonus.
  - Fog vision: Watchtower scales with `baseVisionRadius` (`max(26, round(base * 1.15))` / `max(36, round(base * 1.45))` + elevation); Wonder reveals `10v` globally (`teamIndex: null`) to all teams in `FogOfWar.update`.
  - Turret overwatch: `'ready' → 'telegraphing' (0.35s, FORT_TURRET_FIRE) → 'done'`; skips skipped/dead turns, Fog-hidden targets, occluded arcs, and friendly-fire targets within `blastRadius + 2`.
  - Sudden Death `-15%` degradation runs on `onRoundStart` before `onTurnStart` ticks Wonder countdown `3 → 2 → 1 → 0`.
- [ ] **Step 2: Run test to confirm failure**
  - Run: `npx vitest run tests/sim/fort-system.test.ts`
- [ ] **Step 3: Implement `FogOfWar.ts` extraVisionSources + `FortSystem.ts`**
- [ ] **Step 4: Run targeted tests + `npx tsc --noEmit`**
  - Run: `npx vitest run tests/sim/fort-system.test.ts tests/sim/fog-of-war.test.ts && npx tsc --noEmit`
- [ ] **Step 5: Commit**
  - `git commit -m "feat(sim): implement FortSystem and FogOfWar extra vision sources"`

---

### Task 3: `MatchEngine` Forts Mode Integration

**Files:**
- Modify: `src/sim/game/MatchEngine.ts`
- Test: `tests/sim/forts-match-engine.test.ts` *(new)*

**Interfaces:**
- Consumes: `FortMapGenerator`, `FortSystem`, `createFortsTeamAmmo`.
- Produces on `MatchEngine`:
  - `get forts(): FortStateView | null`
  - `getFortFocusPoint(): Vec3 | null`
  - `fortActionBuild(slotId: string, kind: Exclude<FortBuildingKind, 'keep'>): boolean`
  - `fortActionUpgrade(buildingId: string): boolean`
  - `fortActionRepair(buildingId: string): boolean`
  - Clean integration across explosion carving (`isProtectedKeepVoxel`), building damage, Bunker shelter reduction, hitscan/melee/digging voxel damage, Watchtower/Wonder Fog updates, Turret overwatch projectile (`isTurretShell: true`, `ownerTeamIndex`), Keep collapse team elimination (including self-Keep destruction in 3–4 team matches), and Wonder victory short-circuit to `MATCH_OVER`.

- [ ] **Step 1: Write failing tests (`tests/sim/forts-match-engine.test.ts`)**
  - Classic Skirmish (`gameMode: 'classic'` / omitted): `engine.forts === null`, unchanged starting ammo and behavior.
  - Forts Siege boot: generates Fort arena, stamps Keeps, spawns units on courtyards, grants Forts starter kit, Watchtower/Wonder vision integrated into `engine.fog`.
  - Free-action build during `ACTING`: `fortActionBuild` succeeds once, keeps phase in `ACTING`, allows weapon fire same turn, blocks second fort action same turn, rejects during `isCharging` / `activeTool !== null` / `RESOLVING`.
  - Keep destruction win condition (2-team immediate win, 3-team eliminates only the defeated team and continues, self-Keep destruction on own turn ends turn cleanly without soft-locking).
  - Wonder 3-round countdown short-circuits directly to `MATCH_OVER` (never enters `TURN_INTRO`) and pauses if isolated or destroyed.
  - Bunker overhead shelter reduces real `triggerExplosion` damage; blasting roof removes it.
  - Turret overwatch fires a real `ProjectileState` (`isTurretShell: true`, `ownerTeamIndex`) during `RESOLVING` after enemy shot settles, and attributes damage to the turret's team in `engine.stats.totalDamageByTeam`.
- [ ] **Step 2: Run test to confirm failure**
  - Run: `npx vitest run tests/sim/forts-match-engine.test.ts`
- [ ] **Step 3: Implement `MatchEngine.ts` Forts integration**
- [ ] **Step 4: Run Forts + existing sim regression tests + `npx tsc --noEmit`**
  - Run: `npx vitest run tests/sim/forts-match-engine.test.ts tests/sim/match-engine.test.ts tests/sim/wave4-super-weapons.test.ts && npx tsc --noEmit`
- [ ] **Step 5: Commit**
  - `git commit -m "feat(sim): integrate FortSystem into MatchEngine with zero Classic Skirmish impact"`

---

### Task 4: Forts-Aware `CpuPlanner`

**Files:**
- Modify: `src/sim/ai/CpuPlanner.ts`
- Test: `tests/sim/cpu-planner.test.ts`

**Interfaces:**
- Consumes: `MatchEngine.forts`, `FortBuildingState`, `FortSlotState`.
- Produces: `CpuCommand.fortAction?: FortActionCommand`, pre-attack build heuristic (single attempt via `attemptedFortActionThisTurn`), and Fog-compliant exterior-parapet siege targeting for enemy Wonders, Keeps, and buildings.

- [ ] **Step 1: Write failing tests in `tests/sim/cpu-planner.test.ts`**
  - CPU emits `cmd.fortAction` on turn start in Forts mode (repairs damaged Keep < 65% HP, builds Wonder when ≥ 2 buildings exist, builds Watchtower/Depot/Turret early, upgrades when at cap).
  - Single-attempt guard: if `fortAction` is not consumed / fails, CPU proceeds to normal movement/firing instead of stalling in a retry loop.
  - Siege targeting: CPU targets Fog-visible enemy Wonder (highest priority) and enemy Keep at exposed exterior coordinates; ignores Fog-hidden enemy Keep/buildings (except globally revealed Wonders).
- [ ] **Step 2: Run test to confirm failure**
  - Run: `npx vitest run tests/sim/cpu-planner.test.ts`
- [ ] **Step 3: Implement Forts planning & targeting in `CpuPlanner.ts`**
- [ ] **Step 4: Run tests + `npx tsc --noEmit`**
  - Run: `npx vitest run tests/sim/cpu-planner.test.ts && npx tsc --noEmit`
- [ ] **Step 5: Commit**
  - `git commit -m "feat(ai): add Forts Mode building heuristics and siege target scoring to CpuPlanner"`

---

### Task 5: Multiplayer Protocol, `FogFilter`, `RemoteMatchView`, `MatchSession` & Server `GameRoom`

**Files:**
- Modify: `src/sim/game/Types.ts` (add `readonly forts: FortStateView | null; getFortFocusPoint(): Vec3 | null;` to `MatchView`)
- Modify: `src/net/Protocol.ts`, `src/net/FogFilter.ts`, `src/net/RemoteMatchView.ts`, `src/net/MatchSession.ts`, `server/GameRoom.ts`
- Update mocks/tests: `tests/net/protocol.test.ts`, `tests/net/fog-filter.test.ts`, `tests/net/remote-match-view.test.ts`, `tests/net/match-session.test.ts`, `tests/server/game-room-guards.test.ts` (and add `forts: null, getFortFocusPoint: () => null` to existing `MatchView` test mocks in `effects-renderer.test.ts`, `hybrid-camera.test.ts`, `ui-overlays.test.ts`).

**Interfaces:**
- Consumes: `MatchEngine.forts`, `MatchEngine.fortAction*`, `CpuCommand.fortAction`.
- Produces:
  - `MatchView.forts`, `MatchView.getFortFocusPoint()`
  - `RoomConfigPatch`/`RoomConfigSummary` `gameMode` + `fortTemplate`
  - `ClientActionPayload` `fort_build` / `fort_upgrade` / `fort_repair`
  - `ActiveMatchSession.fortBuild/Upgrade/Repair` (local + online without optimistic voxel mutation)
  - `FilteredMatchSnapshot.forts` (Fog-redacted: hides unspotted enemy slots/buildings, redacts other teams' `repairCooldown` to `-1` and `unlockedTiers` to `[]`, always reveals alive connected Wonders)
  - `FogFilter.isSimEventRevealed` for all 8 `FORT_*` events + `ProjectileState.ownerTeamIndex` check
  - `LocalMatchSession` & `GameRoom` CPU `cmd.fortAction` execution + server `IMMEDIATE_EVENT_TYPES` & authoritative action guards.

- [ ] **Step 1: Write failing tests across `tests/net/*.test.ts` and `tests/server/game-room-guards.test.ts`**
  - `Protocol`: validates `gameMode`/`fortTemplate` in room config, `fort_build`/`upgrade`/`repair` actions, `FilteredMatchSnapshot.forts`, and all 8 `FORT_*` events.
  - `FogFilter`: redacts unseen enemy buildings/slots/cooldowns/tiers, reveals Wonders globally, gates all 8 `FORT_*` events, honors `ProjectileState.ownerTeamIndex`.
  - `RemoteMatchView`: clones/syncs `forts`, exposes `getFortFocusPoint()`.
  - `MatchSession` & `GameRoom`: local + online `fortBuild/Upgrade/Repair`, CPU `cmd.fortAction` dispatch, rejects invalid/out-of-turn/duplicate server fort actions, propagates `gameMode`/`fortTemplate` into started matches.
- [ ] **Step 2: Run targeted net/server tests to confirm failure**
  - Run: `npx vitest run tests/net/ tests/server/`
- [ ] **Step 3: Implement across `Types.ts`, `Protocol.ts`, `FogFilter.ts`, `RemoteMatchView.ts`, `MatchSession.ts`, and `GameRoom.ts`**
- [ ] **Step 4: Run net/server tests + both TypeScript configs (`tsc --noEmit` & `tsc -p tsconfig.server.json --noEmit`)**
  - Run: `npx vitest run tests/net/ tests/server/ && npx tsc --noEmit && npx tsc -p tsconfig.server.json --noEmit`
- [ ] **Step 5: Commit**
  - `git commit -m "feat(net,server): wire Forts Mode config, Fog-redacted snapshots, actions, and CPU fort execution"`

---

### Task 6: 3D `FortRenderer`, `HybridCamera` Overwatch Focus & `SoundEngine` Procedural SFX

**Files:**
- Create: `src/render/FortRenderer.ts`
- Modify: `src/render/HybridCamera.ts`, `src/audio/SoundEngine.ts`
- Test: `tests/render/fort-renderer.test.ts` *(new)*, `tests/render/hybrid-camera.test.ts`, `tests/audio/sound-engine.test.ts`

**Interfaces:**
- Consumes: `MatchView.forts`, `MatchView.getFortFocusPoint()`, `FORT_*` `SimEvent`s, `ProjectileState.ownerTeamIndex`.
- Produces:
  - `class FortRenderer`: `readonly group: THREE.Group`, `sync(view, time, viewerTeam, hoveredBuildingId?)`, `setBuildPreview(visible, slot, kind, valid, bridgeTargetSlot?)`, `handleEvents(events)`, `update(dt)`, `clear()`, `dispose()`.
  - `HybridCamera.resolveActionFocus`: uses `p.ownerTeamIndex` when present, tracks Fog-gated `engine.getFortFocusPoint()` during Turret overwatch telegraph.
  - `SoundEngine.handleEvents`: procedural synthesis for all 8 `FORT_*` events (throttled damage crunch, rising Wonder bell toll, safe no-op when muted/no AudioContext).

- [ ] **Step 1: Write failing tests (`fort-renderer.test.ts`, `hybrid-camera.test.ts`, `sound-engine.test.ts`)**
  - `FortRenderer`: renders octagonal slot pads by state (connected/ruin/isolated/destroyed), hover ghost & bridge previews, Keep banners, rotating Turret barrels, Wonder beacons, cached `CanvasTexture` badges (only shown for Keeps/Wonders/damaged/isolated/hovered; redrawn only when state changes), Fog gating, transient VFX for `FORT_BUILDING_BUILT`/`COLLAPSED`/`KEEP_DESTROYED`/`TURRET_FIRE`, strict `.dispose()` spy verification.
  - `HybridCamera`: focuses `getFortFocusPoint()` when visible (Fog-gated) and respects `ProjectileState.ownerTeamIndex`.
  - `SoundEngine`: all 8 `FORT_*` events synthesize audio cleanly without throwing and no-op when muted/disposed.
- [ ] **Step 2: Run targeted render/audio tests to confirm failure**
  - Run: `npx vitest run tests/render/fort-renderer.test.ts tests/render/hybrid-camera.test.ts tests/audio/sound-engine.test.ts`
- [ ] **Step 3: Implement `FortRenderer.ts`, `HybridCamera.ts`, and `SoundEngine.ts`**
- [ ] **Step 4: Run targeted tests + `npx tsc --noEmit`**
  - Run: `npx vitest run tests/render/fort-renderer.test.ts tests/render/hybrid-camera.test.ts tests/audio/sound-engine.test.ts && npx tsc --noEmit`
- [ ] **Step 5: Commit**
  - `git commit -m "feat(render,audio): add FortRenderer 3D visuals, turret overwatch camera focus, and Forts SFX"`

---

### Task 7: Setup & Lobby Selectors, HUD Build Tray & Keep/Wonder Badges, `main.ts` Wiring & Full Verification

**Files:**
- Modify: `src/ui/SetupOverlay.ts`, `src/ui/LobbyOverlay.ts`, `src/ui/MatchHud.ts`, `src/style.css`, `src/main.ts`
- Test: `tests/ui/ui-overlays.test.ts`, `tests/ui/lobby-overlay.test.ts`

**Interfaces:**
- Consumes: `FortRenderer`, `ActiveMatchSession.fortBuild/Upgrade/Repair`, `MatchView.forts`, `generateFortArena`, `FortSystem.initializeKeeps` (for Setup 3D preview).
- Produces:
  - `SetupOverlay` & `LobbyOverlay`: `Game Mode` (`classic` / `forts`, `data-game-mode`) and `Fort Template` (`twin_citadels` / `siege_causeway` / `highland_bastion`, `data-fort-template`) selectors, auto-bump `small → medium` on Forts toggle (preserving `medium`/`large`), custom-map Part-2 clearing note, extended `PreviewParams` (`gameMode`, `fortTemplate`, `teamCount`).
  - `MatchHud` & `style.css`: inline Keep HP (`🏰 350` / `🏰 ?`) and Wonder countdown (`🏛️ 2T`) on `TeamPanel` header rows (4-team safe at `1280×800`), `"Build (B)"` toggle button + single-row Fort Build Tray (6 building cards + Upgrade + Repair + unlock/cap/cooldown tooltips), siege toast announcements, `.blur()` on every button.
  - `main.ts`: `pickFortTarget` (`6.5v` slot snap for Build; `bounds + 1.5v` pad first for Upgrade/Repair), `FortRenderer` mounting & preview loop, `diorama.mesher.syncDirtyChunks` after local builds/collapses, `[B]`/`[Tab]`/`[Esc]` modal precedence, `fireHeld` & weapon preview suppression during Fort placement, `isSimEventVisuallyRevealed` for all 8 `FORT_*` events, trauma shake (`0.9` building collapse, `1.5` Keep destroyed), Setup 3D Fort preview rendering.

- [ ] **Step 1: Write failing UI tests in `tests/ui/ui-overlays.test.ts` and `tests/ui/lobby-overlay.test.ts`**
  - `SetupOverlay`: toggles `classic` ↔ `forts`, swaps preset pills to 3 Fort templates, bumps `small → medium` while keeping `large`, clears custom map on Forts toggle, persists `gameMode`/`fortTemplate` in `getCurrentConfig()` and `PreviewParams`, blurs buttons on click.
  - `LobbyOverlay`: host edits `gameMode` & `fortTemplate` via `onUpdateConfig`, guest renders mode/template summary.
  - `MatchHud`: hides Fort Build button & Keep badges in Classic mode; shows inline Keep HP (`🏰 350` / `🏰 ?` in Fog), pulsing Wonder countdown (`🏛️ 2T`), opens/closes Fort Build Tray (`6` buildings + Upgrade + Repair), disables after `fortActionUsedThisTurn`, disables Wonder until ≥ 2 buildings and Repair during cooldown/Sudden Death, fires callbacks & `.blur()`.
- [ ] **Step 2: Run UI tests to confirm failure**
  - Run: `npx vitest run tests/ui/ui-overlays.test.ts tests/ui/lobby-overlay.test.ts`
- [ ] **Step 3: Implement `SetupOverlay.ts`, `LobbyOverlay.ts`, `MatchHud.ts`, `style.css`, and `main.ts`**
- [ ] **Step 4: Run FULL verification suite**
  - Run: `npm test && npx tsc --noEmit && npx tsc -p tsconfig.server.json --noEmit && npm run build`
  - Expected: 100% test pass (0 failures), 0 TS errors, clean client & server builds.
- [ ] **Step 5: Commit**
  - `git commit -m "feat(app,ui): wire Forts Mode into Setup, Lobby, HUD Build Tray, and main app"`
- [ ] **Step 6: Final Whole-Branch Pro Review + Live Browser Playtest**
  - Verify `Forts Siege` (`Twin Citadels`) live in browser: 3D preview, Keeps, `[B]` Build Tray, constructing a Watchtower & firing same turn, damaging/collapsing a structure, 0 JS/WebGL errors, plus quick Classic Skirmish smoke check.
  - Update `TASK-3` notes in backlog noting Part 1 Complete (keeping `TASK-3` In Progress or splitting Part 2 Level Editor Fort Authoring clearly per user preference).
