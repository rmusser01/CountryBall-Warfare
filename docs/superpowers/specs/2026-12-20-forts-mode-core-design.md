# Forts Mode — Part 1 (Core Siege & Stronghold Warfare) Design Spec

**Date:** 2026-12-20  
**Branch:** `feat/forts-mode`  
**Backlog Reference:** `TASK-3` (Part 1 of 2 — Core Forts Mode; Part 2 covers Level Editor `.cbmap` Fort authoring)  
**Scope:** Add a playable **Forts Siege** game mode across local single-player/hotseat, CPU AI, and authoritative online multiplayer, featuring procedural 3D voxel strongholds, destructible voxel Keeps and buildings, foundation collapse physics, connected territory slots, Fog-of-War synergy, and anti-stalemate pacing.

---

## 1. Goals & Non-Goals

### Goals
1. **Dedicated Forts Game Mode (`MatchConfig.gameMode = 'forts'`):** Coexists cleanly with `Classic Skirmish` (`'classic'`, default) with zero behavioral, protocol, or performance regression to Classic matches.
2. **Procedural Voxel Fort Arenas (`2–4` Teams):** Three dedicated templates (`twin_citadels`, `siege_causeway`, `highland_bastion`) across `small`, `medium` (default for Forts), and `large` maps, with diggable subterranean terrain beneath every stronghold and solid `y = 0` bedrock.
3. **Snappy Free-Build + Attack Turn Loop:** Once per turn during `ACTING` (before firing), a player can click a connected territory slot to **Build**, **Upgrade (Lv.1 → Lv.2)**, or **Repair** 1 structure as a free action — then still move and fire a weapon on the same turn.
4. **True Destructible Voxel Buildings & Foundation Collapse:** Keeps and all 6 constructible buildings stamp directly into `VoxelGrid` (replicating online via existing `voxel_delta`). Players can blast wall breaches, strip Bunker roofs, or tunnel beneath foundations with Blowtorch/Drill to trigger dramatic rubble collapses.
5. **Connected Territory Graph & Arsenal Progression:** Teams start with a capable Core Breach Kit and earn one-time tier unlocks plus ongoing bonuses (Watchtower Fog vision, Artillery Turret overwatch, Supply Depot resupply, Bunker overhead shelter, Fort Bridge gap-crossing links, Wonder 3-round countdown).
6. **Anti-Stalemate Pacing & Multi-Path Victory:** Win by destroying enemy Keeps, eliminating all enemy countryballs, or holding a globally revealed Wonder for 3 rounds; enforced by building caps, 2-round ruin cooldowns, 3-round repair cooldowns, and Sudden Death `-15%` fort degradation.
7. **Full Local, CPU & Online Multiplayer Parity:** Dedicated `FortSystem`, Forts-aware `CpuPlanner`, `FortRenderer`, procedural SFX, HUD Build Tray & Keep/Wonder badges, Setup/Lobby selectors, and Fog-redacted online snapshots/actions.

### Non-Goals (Deferred to Part 2 or Out of Scope)
- Level Editor placement/export of Fort Keep & Slot markers in `.cbmap` files (**Part 2**).
- Custom Maps running in Forts Mode (in Part 1, selecting `Forts Siege` clears any custom map; selecting a custom map switches back to `Classic Skirmish`).
- Falling loose voxel physics / dynamic rigid-body debris blocks (collapses clear structure voxels and fire a rubble explosion + particle burst).
- Per-building resource currencies (turn economy is intentionally clean: 1 free action per turn + slot/building caps + cooldowns).

---

## 2. Hard Invariants

- **`src/sim/` stays 100% pure TypeScript:** Zero `three`, DOM, Web Audio, `btoa`/`atob`, `Buffer`, or `Math.random()`. All randomness uses the match's seeded RNG; fixed simulation timestep `FIXED_DT = 1/60`.
- **No Pointer Lock in matches:** Fort Build Tray and slot placement use Tabletop Orbit click-raycasting only.
- **`y = 0` bedrock is never carved** by map generation, foundation pours, digging, explosions, or building collapses.
- **Classic Skirmish isolation:** When `config.gameMode !== 'forts'`, `MatchEngine.forts` is `null` and `FilteredMatchSnapshot.forts` is `null`.
- **Zero-spoiler Fog of War:** Unspotted enemy Keeps, buildings, slots, repair cooldowns, and unlocked tiers never leak visually, auditorily, or over the network — with the explicit gameplay exception that alive, connected **Wonders** are globally revealed to all teams.
- **Strict GPU `.dispose()`:** All geometries, materials, and cached badge `CanvasTexture`s created by `FortRenderer` are disposed on collapse, `clear()`, and `dispose()`.
- **UI discipline:** Every button calls `.blur()` on click; hotkeys (`[B]`, `[Esc]`, `[Tab]`) yield when `isEditableElementFocused()`.

---

## 3. Fort Arenas, Keeps, Territory Graph & Win Conditions

### 3.1 Procedural Fort Templates (`src/sim/voxel/FortMapGenerator.ts`)
`generateFortArena(seed, template, biome, mapSize, teamCount)` returns:
```ts
export interface GeneratedFortArena {
  grid: VoxelGrid;
  waterLevel: number;
  slots: FortSlotDef[];
  teamSpawnAnchors: Vec3[][];
}
```
- **Team layout scaling (`2–4` teams):**
  - **2 teams:** West vs East opposing strongholds.
  - **3 teams:** 3 strongholds arranged at 120° around a central basin.
  - **4 teams:** 4 quadrant strongholds (NW, NE, SW, SE) facing across central straits/causeways.
- **Templates:**
  1. **`twin_citadels` (Symmetrical):** Elevated fortified mesas separated by a deep strait/valley, each with a Keep courtyard, outer battlement wall with embrasures, flank terraces, and a cliff-edge bridgehead.
  2. **`siege_causeway` (Symmetrical + Contested Center):** Strongholds linked by destructible arched causeways converging on a central island holding **1–2 neutral contested slots** (`ownerTeamIndex: null`).
  3. **`highland_bastion` (Asymmetrical):** Seeded multi-tier fortress plateaus, canyons, and flanking stone arches with equal slot counts and balanced Keep elevation bands per team.
- **Diggable Subterranean Mass:** Every stronghold plateau sits atop at least `8–12` voxels of destructible dirt/stone above `y = 0` bedrock (`MAT_BEDROCK`) so Blowtorch/Drill tunneling under Keeps and walls is always viable.
- **Team Spawns:** Each team's countryballs spawn on/around their Keep courtyard and inner battlements (validated with `SpawnValidator` fallbacks).

### 3.2 Keeps (Citadels) & Territory Slot Graph
- **Keep (Citadel):** Stamped on each team's home Keep slot (`isKeep: true`) at match start:
  - **Max HP:** `350`
  - **Footprint:** Wide `13×13` base with crenellated outer walls, central tower, team flag banner, and an inner `7×7×2` reinforced core plinth (`ROCK`/`CHARRED`) that resists explosion carving while `keep.hp > keep.maxHp * 0.50` (Blowtorch/Drill still excavate normally).
  - **Keep Collapse Rule (anti-one-shot & anti-floating protection):** Collapses when **`hp <= 0`** OR **`(foundationRemaining / foundationTotal < 0.20 && hp <= maxHp * 0.50)`**. Because the inner core plinth resists single-blast carving above `50%` HP, a Turn-1 500KG Bomb blows off battlements and drops the Keep to `225/350` HP without leaving it floating or cheesing a 1-shot kill; once below `50%` HP, the plinth cracks and collapses cleanly.
- **Territory Slots (`FortSlotDef`):**
  - Each team starts with `5` connected home slots radiating outward from its Keep (`neighbors: string[]` undirected graph), plus `1–2` contested center/flank slots reachable via bridgehead links.
  - **Connectivity (BFS):** A slot is **connected** to Team `T` if there is a path from Team `T`'s alive Keep through Team `T`'s alive buildings (direct Keep neighbors are always connected while the Keep stands).
  - **Bridgehead Links:** A slot with `bridgeTargetSlotId` only connects to `bridgeTargetSlotId` while a **Fort Bridge** stands on that slot. Destroying an intermediate building or Fort Bridge cuts off downstream buildings, marking them **`isolated: true`** (passive bonuses paused, Wonder countdown frozen; structure remains physically standing until destroyed or reconnected).
- **Anti-Stalemate Caps & Cooldowns:**
  - **Active Building Cap:** Max **5** active non-Keep, non-Bridge buildings per team at once.
  - **Fort Bridge Cap:** Separate cap of **2** active Fort Bridges per team (does not consume the 5-building budget).
  - **Free Action Limit:** Max **1** fort action (`build`, `upgrade`, or `repair`) per turn during `ACTING` before firing.
  - **Repair Cooldown:** Restores `+30%` max HP (and patches missing outer masonry up to current blueprint) with a **3-round cooldown per team** (ticks down on `onTurnStart(teamIndex)`). **Disabled once Sudden Death begins.**
  - **Ruin Cooldown:** Collapsed building slots enter a **2-round Ruin Cooldown** (`ruinCooldown = 2`, decremented for ALL slots once per full round at `onRoundStart()` so neutral contested slots tick down cleanly too).

### 3.3 Win Conditions & Sudden Death Degradation
1. **Citadel Destruction:** When a team's Keep collapses, its rubble blast (`R = 7.5`, `60` dmg, `34` knockback) fires and all surviving countryballs on that team are immediately eliminated. In 3–4 team matches, remaining teams continue; if the active team destroys its own Keep, the turn cleanly ends via `TURN_END` without soft-locking.
2. **Total Elimination:** All opposing countryballs eliminated.
3. **Wonder Victory:** Holding a connected **Wonder** for **3 full rounds** (ticks `3 → 2 → 1 → 0` at the start of the owner's subsequent turns, **after** Sudden Death degradation is applied so a collapsing Wonder never wins) wins the match immediately.
- **Sudden Death Siege Degradation:** On every Sudden Death round, all alive Keeps and Fort buildings lose **`15%` of max HP** and reconcile collapses, and Repairs are disabled.

---

## 4. Buildings, Voxel Blueprints, Collapse & Arsenal

### 4.1 The 6 Constructible Buildings (`src/sim/game/FortBlueprints.ts`)

| `FortBuildingKind` | Name | HP (Lv.1 / Lv.2) | Voxel Blueprint | Live Bonus & One-Time Tier Unlock Ammo |
|---|---|---|---|---|
| `watchtower` | **Watchtower** | `120` / `180` | Slender `5×5` stone tower (`h=10/13`, walls ≥ 2v thick) with parapet & ramp | **Fog Vision Source:** `max(26, round(baseVisionRadius * 1.15))` (Lv.1) / `max(36, round(baseVisionRadius * 1.45))` (Lv.2) + tower-top elevation bonus. **1st Lv.1:** `+2 Sniper`, `+1 Homing`, `+1 Radar` (if Fog on). **1st Lv.2:** `+2 Sniper`, `+1 Homing`, `+1 Falcon`. |
| `turret` | **Artillery Turret** | `150` / `225` | Reinforced `5×5` bastion + 3D rotating gun barrel | **Overwatch Fire:** Up to 1 connected turret per enemy turn fires a counter-shell (`20` dmg `R 2.6` at `32v` Lv.1; `30` dmg `R 3.2` at `42v` Lv.2) at the active Fog-visible enemy if unobstructed & FF-safe. **1st Lv.1:** `+2 Mortar`, `+1 Airstrike`. **1st Lv.2:** `+1 Airstrike`, `+1 Napalm Strike`, `+1 Mortar`. |
| `depot` | **Supply Depot** | `130` / `195` | `6×6` fortified supply house with crate stacks | **Round Resupply:** On owner `onTurnStart` while connected, grants `+1` (Lv.1) or `+2` (Lv.2) deterministic seeded siege ammo (`Cluster`, `Dynamite`, `Molotov`, `Mustard Gas`, `Ram`, `Bison`; Lv.2 adds `Potassium Cluster`, `Sacred Choir Orb`, `Hussar`). **1st Lv.1:** `+2 Cluster`, `+1 Dynamite`. **1st Lv.2:** `+1 Potassium Cluster`, `+1 Sacred Choir Orb`. |
| `bunker` | **Fortified Bunker** | `200` / `300` | `6×6` steel-capped stone dome with walk-in front doorway | **Roof-Required Shelter:** Units inside interior AABB **with ≥ 1 solid Bunker roof voxel overhead** take **-35%** (Lv.1) / **-50%** (Lv.2) incoming blast & direct damage. **1st Lv.1:** `+2 Mine`, `+2 Sticky Clay`, `+1 Permafrost Shell`. **1st Lv.2:** `+1 Babushka`, `+1 Overcharge`, `+1 Lunar Boots`. |
| `bridge` | **Fort Bridge** | `140` *(single tier)* | Arched 1-voxel-stepped masonry/steel span linking `slot → bridgeTargetSlotId` | **Gap Crossing & Territory Link:** Walkable causeway for countryballs; connects `bridgeTargetSlotId` into team territory. Buildable only on slots with `bridgeTargetSlotId`. Separate cap of 2 per team. |
| `wonder` | **Grand Wonder** | `280` *(single tier)* | `7×7` stepped monument + golden spire (requires ≥ 2 other connected buildings; max 1/team) | **3-Round Victory Countdown** + **globally revealed in Fog of War** (`10v` vision radius to all teams). **1st build:** `+1` seeded Super Weapon (when `config.superWeapons !== 'off'`). |

### 4.2 Starting Forts Arsenal (`createFortsTeamAmmo()`)
- **Unlimited (`-1`):** `bazooka`, `grenade`, `bat`, `poke`, `blowtorch`, `drill`.
- **Starter Tactical Kit:** `shotgun (3)`, `smg (2)`, `uppercut (2)`, `battle_axe (1)`, `girder (3)`, `jetpack (2)`, `parachute (3)`, `teleport (1)`, `mortar (1)`.
- All other weapons start at `0` (earned via building unlocks/Depot resupply or normal parachute crates; if `config.superWeapons === 'sandbox'`, super weapons still start at `1` each for playtesting).
- **Anti-Farming Rule:** Immediate unlock ammo is granted **once per `(teamIndex, kind, level)`** tracked in `unlockedTiersByTeam`. Rebuilding a destroyed building restores its live structure/passive without re-granting burst ammo.

### 4.3 Placement Validation, Crater Foundation Pour & Safe Lift-Up
When constructing on a slot:
1. Slot must be connected to `teamIndex`, unoccupied (`buildingId === null`), `ruinCooldown === 0`, `!destroyed`, and within building/bridge caps (`wonder` additionally requires ≥ 2 other connected non-Keep buildings and no existing Wonder for that team).
2. **Crater Check & Foundation Pour:** Measure solid terrain depth beneath the pad footprint.
   - If `> 50%` of pad columns are submerged (`surfaceY < waterLevel + 1`) or drop `> 6` voxels below `slot.y`, mark `slot.destroyed = true` and reject placement.
   - Otherwise, `FortBlueprints` automatically pours a solid stone foundation column down from `slot.y` to existing terrain (up to `6` voxels deep, never touching `y = 0` bedrock) so buildings never float over bomb craters.
3. **Enemy Blocking & Friendly Safe Lift-Up:**
   - Reject if any alive **enemy** unit intersects the new building's 3D AABB (`[baseY - 1 .. topY + 1]`).
   - For any alive **friendly** unit intersecting the new building's 3D AABB (never units safely tunneling beneath `baseY - 1`), verify solid-free headroom at `(unit.x, topY + 1.5, unit.z)` — reject if blocked by an overhead roof/bridge, otherwise gently lift the friendly unit onto the new roof/terrace.

### 4.4 Destructible Voxel Damage & Collapse Mechanics
- **Building HP Damage:**
  - **Explosions:** Buildings whose `bounds` intersect `center ± (radius * 1.45)` take `Math.round(maxDamage * falloff * siegeMult)` where breaching/siege sources (`dynamite`, `mortar`, `airstrike`, `napalm_strike`, `obelisk`, `bomb_500kg`, `orbital_laser`, `battle_axe`, `drill`, `blowtorch`) use `siegeMult = 1.25`, others `1.0`.
  - **Hitscan / Melee / Digging Tools:** Hitting a voxel inside a building's `structureVoxels` applies direct structure damage (`shotgun`/`smg`/`sniper`/`blowtorch`/`drill`/`laser`).
- **Voxel Integrity Reconcile (`FortSystem.reconcileTerrain(grid)`):**
  - Run after every explosion, tool carve, or disaster tick.
  - Computes `foundationRatio = aliveFoundationVoxels / totalFoundationVoxels` and `structureRatio = aliveStructureVoxels / totalStructureVoxels`.
  - **Normal buildings collapse** when `hp <= 0 || foundationRatio < 0.35 || structureRatio < 0.25`.
  - **Keeps collapse** when `hp <= 0 || (foundationRatio < 0.20 && hp <= maxHp * 0.50)`.
- **Bounded Collapse Queue (`max 16` steps):**
  - Marks `building.alive = false` immediately (preventing re-entrancy/double-collapse).
  - Clears all remaining `structureVoxels` from `VoxelGrid` (automatically recording `voxel_delta`).
  - Sets `slot.buildingId = null` and `slot.ruinCooldown = 2` (for non-Keep slots).
  - Triggers rubble explosion at building center (`R = 4.5` / `35` dmg / `22` knockback for buildings; `R = 7.5` / `60` dmg / `34` knockback for Keeps) — any secondary collapses enqueue cleanly.
  - Emits `FORT_BUILDING_COLLAPSED` (and `FORT_KEEP_DESTROYED` for Keeps) and recomputes territory connectivity BFS immediately.

---

## 5. Simulation, CPU AI & Multiplayer Architecture

### 5.1 Types & Events (`src/sim/game/Types.ts`)
- `export type GameMode = 'classic' | 'forts';`
- `export type FortTemplateId = 'twin_citadels' | 'siege_causeway' | 'highland_bastion';`
- `export type FortBuildingKind = 'keep' | 'watchtower' | 'turret' | 'depot' | 'bunker' | 'bridge' | 'wonder';`
- `MatchConfig`: optional `gameMode?: GameMode` (default `'classic'`), `fortTemplate?: FortTemplateId` (default `'twin_citadels'`).
- `MatchView`: `readonly forts: FortStateView | null; getFortFocusPoint(): Vec3 | null;`
- `ProjectileState`: optional `isTurretShell?: boolean`, optional `ownerTeamIndex?: number` (checked ahead of `units.find(u => u.id === p.ownerId)` in `FogFilter`, `HybridCamera`, and `MatchEngine` damage stats so turret shells attribute cleanly without unit lookup).
- `SimEvent` (+8):
  - `{ type: 'FORT_BUILDING_BUILT'; buildingId: string; slotId: string; kind: FortBuildingKind; teamIndex: number; level: 1 | 2; pos: Vec3 }`
  - `{ type: 'FORT_BUILDING_REPAIRED'; buildingId: string; teamIndex: number; hpRestored: number; pos: Vec3 }`
  - `{ type: 'FORT_BUILDING_DAMAGED'; buildingId: string; teamIndex: number; damage: number; hp: number; maxHp: number; pos: Vec3 }`
  - `{ type: 'FORT_BUILDING_COLLAPSED'; buildingId: string; slotId: string; kind: FortBuildingKind; teamIndex: number; pos: Vec3 }`
  - `{ type: 'FORT_KEEP_DESTROYED'; teamIndex: number; pos: Vec3 }`
  - `{ type: 'FORT_TURRET_FIRE'; buildingId: string; teamIndex: number; from: Vec3; targetPos: Vec3 }`
  - `{ type: 'FORT_DEPOT_RESUPPLY'; teamIndex: number; weaponIds: WeaponId[]; pos: Vec3 }`
  - `{ type: 'FORT_WONDER_TICK'; teamIndex: number; turnsLeft: number; pos: Vec3 }`

### 5.2 `FortSystem` & `MatchEngine` Lifecycle
- **`FogOfWar.update`:** Add optional 6th parameter `extraVisionSources?: ReadonlyArray<{ teamIndex: number | null; pos: Vec3; radius: number }>` (`teamIndex: null` = revealed to all teams, used for alive connected **Wonders** at `10v`; `teamIndex: number` = connected **Watchtowers** at `26v` / `36v`).
- **Turret Overwatch State Machine (per turn, reset on `TURN_STARTED`):**
  - `overwatchState: 'ready' | 'telegraphing' | 'done'`, `overwatchTimer: number`.
  - Runs inside `MatchEngine.stepResolving()` once projectiles, critters, and disasters have settled and `overwatchState === 'ready'`.
  - Skips (`'done'`) if the turn was skipped, the active unit died, or the match ended.
  - Otherwise finds the closest connected enemy Turret whose range (`32v`/`42v`) covers the alive active unit, whose team has Fog visibility of that unit, and whose ballistic arc has clear LOS + no friendly unit/building within `blastRadius + 2` of target.
  - Enters `'telegraphing'` for `0.35s`, emits `FORT_TURRET_FIRE`, exposes turret/target focus to `HybridCamera.resolveActionFocus`, then fires a real `ProjectileState` (`isTurretShell: true`), sets `overwatchState = 'done'`, and lets normal `RESOLVING` settle.
- **`onTurnStart` Ordering:** (1) On round increment: tick `onRoundStart()` (`ruinCooldown--`) and if Sudden Death active, run `onSuddenDeathRound(grid)` (degrade `-15%` + collapse checks). (2) On team turn start: tick `repairCooldownByTeam[team]`, run connected Depot resupply, then tick connected Wonder countdown (`3 → 2 → 1 → 0`) only if Wonder & Keep remain alive and connected. If Wonder reaches `0`, immediately emit `FORT_WONDER_TICK (0)` + `MATCH_ENDED`, set `winnerTeamIndex = team`, and transition directly to `MATCH_OVER` (short-circuiting `TURN_INTRO` / `ACTING`).

### 5.3 Forts-Aware `CpuPlanner` (`src/sim/ai/CpuPlanner.ts`)
- **`CpuCommand.fortAction`:**
  ```ts
  fortAction?:
    | { action: 'build'; slotId: string; building: Exclude<FortBuildingKind, 'keep'> }
    | { action: 'upgrade'; buildingId: string }
    | { action: 'repair'; buildingId: string };
  ```
- Track `attemptedFortActionThisTurn` (reset on turn change) so a CPU attempts its free pre-attack build at most once per turn (never stalling on retries):
  1. Repair Keep if `hp / maxHp < 0.65` (off cooldown, pre-Sudden Death).
  2. Build **Wonder** on a safe inner slot once ≥ 2 connected buildings exist.
  3. Build **Watchtower** early if Fog enabled and 0 Watchtowers.
  4. Build **Depot**, **Turret**, **Bridge** (if contested slot reachable), or **Bunker**.
  5. Upgrade Lv.1 `turret` / `depot` / `watchtower` when at building cap.
- **Siege Target Scoring (Fog-Compliant):** Evaluates visible enemy **Wonders** (+65 priority), **Keeps** (+45; +70 when `< 40%` HP), and **Turrets/Depots/Watchtowers** (+25) alongside enemy countryballs, aiming at exposed exterior parapet/wall points (`upper face`) rather than buried centers so LOS raycasts succeed cleanly.

### 5.4 Online Multiplayer Sync (`Protocol.ts`, `FogFilter.ts`, `RemoteMatchView.ts`, `MatchSession.ts`, `server/GameRoom.ts`)
- **`RoomConfigPatch` / `RoomConfigSummary`:** Add `gameMode` (`'classic' | 'forts'`) and `fortTemplate` (`'twin_citadels' | 'siege_causeway' | 'highland_bastion'`).
- **`ClientActionPayload` & `ActiveMatchSession`:** Add `fort_build`, `fort_upgrade`, and `fort_repair` actions. `OnlineMatchSession` sends them to the server without optimistic local voxel mutation; `GameRoom.handleAction` validates authoritatively, executes on `MatchEngine`, and sets `forceImmediateBroadcast = true` so `voxel_delta` + `snapshot.forts` stream immediately.
- **CPU Execution Parity:** Both `LocalMatchSession.step()` and `GameRoom` CPU loop dispatch `cmd.fortAction` before stepping turn input.
- **`FogFilter.ts` Redaction:**
  - `snapshot.forts`: includes all friendly slots/buildings, **all alive connected Wonders**, and only Fog-visible enemy slots/buildings. Redacts other teams' `repairCooldown` (`-1`), `unlockedTiers` (`[]`), and unspotted enemy slot occupancy (`buildingId: null`, enemy `connectedTeams` stripped).
  - Events: `FORT_KEEP_DESTROYED` and `FORT_WONDER_TICK` are always revealed; `FORT_DEPOT_RESUPPLY` is owner-only; `FORT_BUILDING_*` and `FORT_TURRET_FIRE` require `teamIndex === viewerTeam` or `isPointVisible(viewerTeam, pos)` (or `from`/`targetPos` for Turret).

---

## 6. Rendering, Audio, HUD, Setup & Controls

### 6.1 `FortRenderer` (`src/render/FortRenderer.ts`)
- Synced every frame from `view.forts` + `viewerTeam`:
  - **Slot Pads:** Surface-aligned octagonal tactical pads — pulsing team accent when connected & open, charred amber during ruin cooldown, muted dashed grey when isolated, dark scorched X when destroyed.
  - **Hover Ghost Preview:** Translucent footprint wireframe (green valid / red invalid) + bridge arch preview during fort placement mode.
  - **3D Voxel Accents:** Team banner flag on Keeps, rotating gun barrel + muzzle flash on Turrets, rotating gold halo/motes on Wonders (dims when isolated).
  - **Cached World Badges:** Lightweight `CanvasTexture` sprites redrawn ONLY when `hp`, `foundationRatio`, `isolated`, or `level` changes (strictly `.dispose()`d on collapse/`clear()`/`dispose()`). Shown only for **Keeps**, **Wonders**, **damaged/isolated buildings**, or the **hovered building**.
  - **VFX & Camera Shake:** Construction shimmer/dust, rubble collapse plumes + shake (`0.9` building, `1.5` Keep), `0.35s` turret lock beam.

### 6.2 Procedural Audio (`src/audio/SoundEngine.ts`)
- Synthesizes all 8 `FORT_*` events cleanly via Web Audio API (no-ops when muted/disposed/no AudioContext): stone thud + chime (`BUILT`), anvil chime (`REPAIRED`), throttled masonry crunch (`DAMAGED`), cascading crumble + Keep horn (`COLLAPSED` / `KEEP_DESTROYED`), lock chirp + cannon thump (`TURRET_FIRE`), crate rattle (`DEPOT_RESUPPLY`), rising bell toll (`WONDER_TICK`).

### 6.3 HUD, Build Tray, Setup & Hotkeys (`MatchHud.ts`, `SetupOverlay.ts`, `LobbyOverlay.ts`, `main.ts`, `style.css`)
- **Setup & Online Lobby:**
  - **Game Mode** pill selector (`Classic Skirmish` / `Forts Siege`, `data-game-mode="classic|forts"`).
  - In `Forts Siege`, Island Preset pills swap to the 3 **Fort Templates** (`Twin Citadels`, `Siege Causeway`, `Highland Bastion`, `data-fort-template`), Map Size auto-bumps `Small → Medium` (preserving an explicit `Medium` or `Large` choice), custom maps clear with an inline Part-2 note, and `PreviewParams` (`gameMode`, `fortTemplate`, `teamCount`) updates the live 3D Setup Preview turntable (debounced 250ms on seed edits).
- **Match HUD (`Forts Siege` only):**
  - Inline Keep HP (`🏰 350` or `🏰 ?` in Fog) and pulsing gold Wonder countdown (`🏛️ 2T`) right on each team's compact header row in `TeamPanel` (zero 4-team overflow at `1280×800`).
  - **"Build (`B`)"** toggle button beside **Arsenal (`Tab`)** during human `ACTING` (`"Built ✓"` once spent), opening a single-row **Fort Build Tray** (6 building cards + `Upgrade Lv.2` + `Repair +30%` with cooldown/lockout tooltips; forces Tabletop camera).
  - **Click Targeting (`pickFortTarget`):** Build snaps to nearest open connected slot within `6.5v`; Upgrade/Repair hits eligible friendly building 3D `bounds` (+`1.5v` pad) first, falling back to nearest eligible building within `6.5v`.
  - **Modal/Hotkey Precedence:** `[Esc]` cancels active Fort placement → closes Fort Build Tray → closes Arsenal Drawer → opens Pause Menu. Opening Build Tray auto-closes Arsenal and vice versa; active Fort placement suppresses `fireHeld` and weapon placement previews. All buttons `.blur()` on click.
  - **Siege Announcements:** Brief top toast for `FORT_KEEP_DESTROYED`, `FORT_WONDER_TICK`, and `FORT_DEPOT_RESUPPLY`.

---

## 7. Verification & Acceptance Criteria (`TASK-3` Part 1)

1. **Simulation Tests:**
   - `tests/sim/fort-map-generator.test.ts`: 2/3/4 teams across all 3 templates & Small/Medium/Large, symmetry for `twin_citadels`/`siege_causeway`, `y = 0` bedrock preserved, diggable subterranean terrain, valid connected slot graph, deterministic seeding.
   - `tests/sim/fort-system.test.ts`: Build/Upgrade/Repair rules, 1 free action/turn, 5-building cap + separate 2-bridge cap, one-time tier ammo grants (no rebuild farming), 2-round ruin cooldown (home & neutral slots), crater foundation pour & `> 6v` destroyed pads, friendly safe lift-up (no tunnel yank / ceiling clip), normal `< 35%` foundation collapse vs Keep (`hp <= 0` or `< 20%` & `hp <= 50%`), bounded chain-collapse queue, Bunker roof-required damage reduction, Watchtower Fog vision + Wonder global `10v` reveal, Turret overwatch `0.35s` telegraph / single-shot / FF guard, Sudden Death `-15%` degradation ordered before Wonder tick, and all 3 win conditions (Keep destroyed, self-Keep destroyed in 3-team match, Wonder 3-round countdown, total elimination).
   - `tests/sim/cpu-planner.test.ts`: Forts CPU free build action, no retry loop, exposed parapet targeting, Wonder/Keep priority, Fog compliance.
2. **Render / Audio / Net / UI Tests:**
   - `tests/render/fort-renderer.test.ts`: slot pad states, hover ghost preview, Keep/Turret/Wonder accents, cached badge updates, Fog gating, strict `.dispose()`.
   - `tests/audio/sound-engine.test.ts`: all 8 `FORT_*` SFX events synthesize cleanly.
   - `tests/net/fog-filter.test.ts`, `tests/net/protocol.test.ts`, `tests/net/match-session.test.ts`, `tests/server/game-room-guards.test.ts`: Forts Fog redaction (hidden enemy slots/cooldowns/tiers, global Wonders), `fort_build`/`fort_upgrade`/`fort_repair` validation, online `gameMode`/`fortTemplate`, server CPU `fortAction`.
   - `tests/ui/ui-overlays.test.ts`, `tests/ui/lobby-overlay.test.ts`: Mode & Fort Template selectors, custom map interaction, Fort Build Tray, Keep/Wonder inline badges, button `.blur()`.
3. **Full Gate & Live Browser Playtest:**
   - `npm test`, `tsc --noEmit`, `tsc -p tsconfig.server.json --noEmit`, and `npm run build` all green with 0 failures.
   - Live browser playtest in `Forts Siege` (`Twin Citadels`): verify 3D preview & voxel Keeps, build a Watchtower + fire on the same turn via `[B]`, damage/collapse a structure, verify 0 JS/WebGL console errors, and confirm `Classic Skirmish` remains unaffected.

---

## 8. Review Refinements (Binding)

1. **Existing `VoxelMaterial` Palette Only (`0..7`):** All Fort blueprints stamp strictly with existing `VoxelMaterial` values — `ROCK` (fort stone masonry), `CHARRED` (iron/steel trim on Bunkers, Turrets, Keep plinths, and Bridges), and `SAND` / `SNOW` (monument/parapet accents). No new enum values are added, keeping `VoxelMesher`, `Protocol.ts` voxel validation, and `.cbmap` serialization unchanged.
2. **Speck-Prune-Safe Wall Thickness:** All structural blueprint walls, piers, and Fort Bridge decks are **≥ 2 voxels thick** so `VoxelGrid.carveCrater`'s `SPECK_PRUNE_PASSES` cannot disintegrate thin structures on grazing hits. Decorative 1-voxel parapet merlons are excluded from `foundationVoxels`.
3. **Keep Reinforced Core Plinth (`13×13` Keep, `7×7×2` Core):** `VoxelGrid.carveCrater` accepts an optional `isProtectedVoxel?: (x: number, y: number, z: number) => boolean` predicate. While an alive Keep has `hp > maxHp * 0.50`, its inner `7×7×2` core plinth voxels are protected from explosion carving (Blowtorch/Drill still excavate normally). Once `hp <= maxHp * 0.50`, protection drops so the Keep can collapse cleanly without ever floating over a single-shot 500KG crater.
4. **Scaled Watchtower Fog Vision:** Watchtower vision scales with `fog.baseVisionRadius` (`max(26, round(base * 1.15))` Lv.1; `max(36, round(base * 1.45))` Lv.2) plus elevation bonus from the tower parapet so Watchtowers always out-see ground balls on Small, Medium, and Large maps.
5. **Projectile Team Ownership for Turret Overwatch:** `ProjectileState.ownerTeamIndex?: number` is set on turret overwatch shells and checked before `units.find(u => u.id === p.ownerId)` in `FogFilter.ts`, `HybridCamera.ts`, and `MatchEngine.ts` damage stats.
6. **Wonder Victory Short-Circuit:** When `onTurnStart` ticks a connected Wonder to `0` (after Sudden Death degradation), `MatchEngine` immediately emits `FORT_WONDER_TICK (0)` + `MATCH_ENDED` and transitions to `MATCH_OVER` without entering `TURN_INTRO` or `ACTING`.
7. **Setup Map Size Preservation:** Toggling into `Forts Siege` bumps `Small → Medium` only; an explicit `Medium` or `Large` choice is preserved.
