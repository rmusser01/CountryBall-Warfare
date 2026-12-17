# Worms 3D Arsenal Port — Wave 3 Design Spec (Tactical Utilities & Buffs)

**Date:** 2026-12-15  
**Branch:** `feat/countryball-warfare`  
**Scope:** Wave 3 of 4 — Real-time 3D voxel construction, canopy slow-fall physics, team-wide freeze armor, turn-wide gravity scaling, and 2× damage overcharge, expanding the arsenal from **31 → 36 weapons**.

---

## 1. Goals & Non-Goals

### Goals
1. Expand the arsenal from **31 → 36 weapons** by porting 5 iconic Worms 3D utility & buff items into the **Digging & Mobility** (`utility`) category (balancing all 4 categories: `6 / 14 / 7 / 9`):
   - **Steel Bridge** (*Girder*)
   - **Glide Chute** (*Parachute*)
   - **Permafrost Shell** (*Freeze*)
   - **Lunar Boots** (*Low Gravity*)
   - **Overcharge** (*Double Damage*)
2. Implement **Free-Action Builder & Buff** turn pacing: **Steel Bridge** (1/turn), **Glide Chute** (1/turn), **Lunar Boots** (1/turn), and **Overcharge** (1/turn) do **not** end your turn, letting players bridge, glide, or power up and attack in the same turn; **Permafrost Shell** encases the entire team in 1-round invulnerable ice armor and ends the turn immediately.
3. Extract rotatable 3D voxel bridge footprint generation, validation, and stamping into a pure-TypeScript **`BridgeBuilder`** helper (`src/sim/game/BridgeBuilder.ts`) shared identically between simulation and the 3D ghost preview.
4. Maintain all core invariants:
   - `src/sim/` remains 100% pure TypeScript (zero `three`, DOM, or Web Audio imports) and deterministic (`FIXED_DT = 1/60s`, seeded `Rng`, zero `Math.random()`).
   - Zero Pointer Lock in live matches (`appMode === 'match'`).
   - Zero-spoiler Fog-of-War gating on all new `SimEvent`s, visuals, and audio (`sound.handleEvents(visibleEvents)`).
   - Strict GPU `.dispose()` cleanup on all new geometries and materials.

### Non-Goals (Deferred to Wave 4)
- **Wave 4:** Cataclysmic & super weapons (*Marble Obelisk / Concrete Donkey*, *Tectonic Tremor / Earthquake*, *Fallout Surge / Nuclear Test*, *Meteor Barrage*, plus backlog `TASK-1` Orbital Laser and `TASK-2` 500KG Bomb).

---

## 2. Weapon Roster & Categories (31 → 36 Weapons)

| `WeaponId` | Worms 3D Equivalent | Display Name | `shortName` | Category | Initial Ammo | Crate Pool | Turn-Ending | Key Mechanics |
|---|---|---|---|---|---|---|---|---|
| `girder` | Girder | **Steel Bridge** | `BRG` | `utility` | `3` | Yes | **No** (1/turn) | Tabletop click-placement inside Fog-explored area (`[R]` rotates yaw in `30°` steps, `[F]` cycles **Flat Bridge** `9×1×3`, **30° Ramp** `9×5×3`, **Blast Wall** `7×5×2`). Stamps destructible `VoxelMaterial.ROCK` voxels (never buries alive units, breaks bedrock, or goes below water). Auto-selects `'bazooka'` after placement and locks `girder` for the rest of the turn. |
| `parachute` | Parachute | **Glide Chute** | `CHT` | `utility` | `3` | Yes | **No** (1/turn) | Press `[Space]` while airborne to immediately open canopy (consumes 1 ammo), OR press `[Space]` while grounded to arm (`parachuteArmed = true`, 0 ammo spent yet) so stepping/jumping off a cliff auto-deploys once `!grounded && vel.y < -2.5`! Caps fall speed at `-4.5 v/s`, resets `fallStartY` continuously (`0` fall damage), steers gently with `[WASD]` + `0.45×` wind drift, auto-detaches on ground contact or `[X]` (`parachuteUsedThisTurn = true`). |
| `freeze` | Freeze | **Permafrost Shell** | `FRZ` | `utility` | `1` | Yes | **Yes** | Encases all alive teammates on `activeTeamIndex` in translucent ice armor (`unit.frozen = true`) until your team's next `beginTurnIntro()`. Frozen units take **0 damage** and **0 knockback** from blasts, firearms, melee, fall damage, fire, and poison — but still drown if terrain underneath collapses into water. Ends turn immediately (`enterTurnEnd()`). |
| `low_gravity` | Low Gravity | **Lunar Boots** | `LNR` | `utility` | `2` | Yes | **No** (1/turn) | Activates `lowGravityActive = true` (`gravityScale = 0.48`) for the remainder of the current turn (`lowGravityUsedThisTurn = true`). Boosts jump apex from `~2.85v` to `~5.93v`, softens fall-damage impact (`landedFallDist * 0.48`), and lofts ballistic projectiles fired during the turn (`0.48×` gravity without overriding special `homing` / `poland_rocket` guidance). Resets at `TURN_END`. |
| `double_damage` | Double Damage | **Overcharge** | `OVR` | `utility` | `1` | Yes | **No** (1/turn) | Activates `damageMultiplier = 2` for the remainder of the current turn (`doubleDamageUsedThisTurn = true`). Doubles outgoing weapon, explosion, fire, and critter damage in a single place (`applyDirectDamage()` excluding `'fall'`/`'poison'`, and `triggerExplosion()`), preventing any `4×` double-stacking. Resets at `TURN_END`. |

### Category Layout (`WEAPON_CATEGORIES`, 36 Total)
- **Artillery (6):** `bazooka`, `mortar`, `homing`, `falcon`, `airstrike`, `napalm_strike`
- **Explosives & Chaos (14):** `grenade`, `cluster`, `banana`, `holy_grenade`, `poland_rocket`, `molotov`, `mustard_gas`, `sticky_clay`, `ram`, `hussar`, `babushka`, `bison`, `dynamite`, `mine`
- **Precision & Melee (7):** `shotgun`, `sniper`, `smg`, `bat`, `uppercut`, `poke`, `battle_axe`
- **Digging & Mobility (9):** `blowtorch`, `drill`, `jetpack`, `teleport`, `girder`, `parachute`, `freeze`, `low_gravity`, `double_damage`

`CRATE_WEAPON_POOL` expands from `25 → 30` finite-ammo weapons (adding `girder`, `parachute`, `freeze`, `low_gravity`, `double_damage`).

---

## 3. Architecture & Simulation Design

### 3.1 New Pure-TS Helper: `src/sim/game/BridgeBuilder.ts`

#### Exported Types (in `src/sim/game/Types.ts`)
```ts
export type BridgeShape = 'flat' | 'ramp' | 'wall';
```
- Extend `WeaponId` with `'girder' | 'parachute' | 'freeze' | 'low_gravity' | 'double_damage'`.
- Extend `UnitState` with `frozen: boolean;` (initialized to `false`).
- Extend `ActiveToolState` with:
  ```ts
  | {
      kind: 'parachute';
    }
  ```
- Extend `SimEvent` with 4 new variants:
  ```ts
  | { type: 'BRIDGE_PLACED'; pos: Vec3; yaw: number; shape: BridgeShape; voxelCount: number }
  | { type: 'CHUTE_DEPLOYED'; unitId: string; pos: Vec3 }
  | { type: 'BUFF_ACTIVATED'; kind: 'freeze' | 'low_gravity' | 'double_damage'; unitId: string; teamIndex: number; pos: Vec3 }
  | { type: 'UNIT_THAWED'; unitId: string; pos: Vec3 }
  ```

#### `BridgeBuilder` API (`src/sim/game/BridgeBuilder.ts`)
- **Shape Presets (integer local voxel offsets before yaw rotation):**
  - `'flat'` (Flat Bridge): length `9` (`lx ∈ [-4..4]`), thickness `1` (`ly = 0`), width `3` (`lz ∈ [-1..1]`).
  - `'ramp'` (30° Ramp): length `9` (`lx ∈ [-4..4]`), stepped height `ly = Math.floor((lx + 4) * 0.5)` (`0..4`, plus 1 voxel thickness beneath each step where `ly > 0` so there are zero diagonal gaps!), width `3` (`lz ∈ [-1..1]`).
  - `'wall'` (Blast Wall): width `7` (`lz ∈ [-3..3]`), height `5` (`ly ∈ [0..4]`), thickness `2` (`lx ∈ [0..1]`).
- **`computeBridgeVoxels(center: Vec3, yaw: number, shape: BridgeShape): Vec3[]`:**
  - Rotates each local `(lx, ly, lz)` around Y by `yaw` (snapping to unique integer `(gx, gy, gz)` via `Math.round` + deduplication key `"gx,gy,gz"`), anchored at `base = { x: Math.round(center.x), y: Math.floor(center.y), z: Math.round(center.z) }`.
- **`validateBridgePlacement(center, yaw, shape, grid, waterLevel, units, fog, viewerTeam): { valid: boolean; voxels: Vec3[] }`:**
  - Computes `voxels = computeBridgeVoxels(center, yaw, shape)`.
  - Partial overlap with existing solid cliff voxels IS allowed (so clicking a cliff wall anchors a horizontal cantilever bridge over a chasm cleanly!), while requiring at least 1 empty voxel (`emptyCount >= 1`) so players can never waste a bridge burying 100% of it inside solid rock.
  - Rejects (`valid: false`) if:
    - `voxels.length === 0` or `emptyCount === 0`, OR
    - Any voxel has `gx < 1 || gx >= grid.sizeX - 1 || gz < 1 || gz >= grid.sizeZ - 1 || gy < 1 || gy >= grid.sizeY - 2` (protects `y = 0` bedrock and ceiling margin), OR
    - Any voxel has `gy < Math.floor(waterLevel)`, OR
    - Fog is enabled and `!fog.isPointExplored(viewerTeam, center)`, OR
    - Any voxel center `(gx + 0.5, gy + 0.5, gz + 0.5)` lies within `UNIT_COLLISION_RADIUS + 0.6` (`1.8v`) of any alive `UnitState.pos` (prevents burying countryballs inside solid rock!).
- **`stampBridgeVoxels(grid: VoxelGrid, voxels: readonly Vec3[]): number`:**
  - Writes `VoxelMaterial.ROCK` to every non-solid voxel in `voxels` (skipping already-solid voxels & `y = 0` bedrock), returning count of newly placed voxels.

### 3.2 `PhysicsStepper.ts`, `Explosion.ts` & `HazardSystem.ts` Updates
- **`stepUnitMovement(grid, unit, moveDir, jump, waterLevel, dt, gravityScale = 1.0)`:**
  - Applies `GRAVITY * gravityScale * dt` (default `1.0`, backwards-compatible!).
  - Scales fall damage using `effectiveFallDist = landedFallDist * gravityScale` so Lunar Boots (`0.48×`) soften landings cleanly.
  - When `unit.frozen === true`, `fallDamage = 0` (immune to fall damage while frozen; drowning still kills!).
- **`applyExplosion(...)` in `src/sim/physics/Explosion.ts`:**
  - Guard `if (!unit.alive || unit.frozen) continue;` (0 damage, 0 knockback impulse!).
- **`HazardSystem.ts`:**
  - Guard `if (!unit.alive || unit.frozen) continue;` at the top of the unit loops in `stepFireEmbers()`, `stepGasClouds()`, and `applyTurnEndPoisonTicks()` so frozen units take 0 ember knockback, 0 fire burn, and 0 poison!

### 3.3 `MatchEngine.ts` & `HazardSystem.ts` Integration
- **New Public State Fields on `MatchEngine`:**
  - `bridgeUsedThisTurn = false;`
  - `parachuteUsedThisTurn = false;`
  - `parachuteArmed = false;`
  - `lowGravityActive = false;`
  - `lowGravityUsedThisTurn = false;`
  - `damageMultiplier = 1;`
  - `doubleDamageUsedThisTurn = false;`
  - Reset all 7 turn flags cleanly in `beginTurnIntro()` (and reset `lowGravityActive = false; damageMultiplier = 1; parachuteArmed = false;` in `enterTurnEnd()`).
- **Thaw Lifecycle in `beginTurnIntro()`:**
  - Before emitting `TURN_STARTED`, thaw every unit belonging to `this.activeTeamIndex`: if `unit.frozen`, set `unit.frozen = false` and emit `{ type: 'UNIT_THAWED', unitId: unit.id, pos: { ...unit.pos } }`.
- **Single-Source-of-Truth `Overcharge` (`2×`) & `Permafrost` Immunity:**
  - In `applyDirectDamage(unit, amount, attackerTeamIndex, source)`:
    - If `!unit.alive || unit.frozen` → return immediately (`0` damage!).
    - Compute `const scaledAmount = source !== 'fall' && source !== 'poison' ? Math.round(amount * this.damageMultiplier) : amount;`
  - In `triggerExplosion(pos, radius, maxDamage, knockback, attackerTeamIndex, source)`:
    - Compute `const effectiveMaxDamage = Math.round(maxDamage * this.damageMultiplier);` and pass to `applyExplosion(...)` (which already skips `unit.frozen`).
  - Guard `!target.frozen` before adding velocity knockback in ALL direct-hit & melee paths: `stepBlowtorch`, `fireShotgun`, `fireSniper`, `stepSmg`, `swingBat`, `performUppercut`, `performPoke`, and `performBattleAxe`!
  - Global `suddenDeathOneHp` still sets all alive units to `1 HP` regardless of freeze (preventing a frozen team from permanently dodging Sudden Death 1-HP), while `unit.frozen` continues blocking all combat/hazard/fall damage until thaw.
  - In `selectWeapon(weaponId)`: reject re-selecting spent per-turn free-action utilities (`girder` when `bridgeUsedThisTurn`, `parachute` when `parachuteUsedThisTurn`, `low_gravity` when `lowGravityUsedThisTurn`, `double_damage` when `doubleDamageUsedThisTurn`) matching `jetpackUsedThisTurn`.
- **`placeSteelBridge(hitPoint: Vec3, yaw: number, shape: BridgeShape): boolean`:**
  - Validates `phase === 'ACTING'`, `selectedWeapon === 'girder'`, `activeTool === null`, `!bridgeUsedThisTurn`, `team.ammo.girder > 0`, and `validateBridgePlacement(...)`.
  - Consumes 1 `girder` ammo, stamps voxels via `stampBridgeVoxels(this.grid, check.voxels)`, sets `bridgeUsedThisTurn = true`, emits `WEAPON_FIRED` + `BRIDGE_PLACED`, auto-selects `'bazooka'` (fallback to first available weapon), does **NOT** end the turn!
- **Glide Chute (`parachute`):**
  - `selectWeapon()`: clears `parachuteArmed = false` when switching away from `'parachute'`.
  - In `handleActingWeaponInput()` (`case 'parachute':`):
    - If `parachuteUsedThisTurn || team.ammo.parachute <= 0`: return.
    - If `!active.grounded`: immediately consume 1 ammo, set `activeTool = { kind: 'parachute' }`, `parachuteArmed = false`, `active.vel.y = Math.max(active.vel.y, -4.5)`, `active.fallStartY = active.pos.y`, emit `WEAPON_FIRED` + `CHUTE_DEPLOYED`.
    - Else (grounded): toggle `parachuteArmed = !parachuteArmed` (0 ammo spent until auto-deploy!).
  - In `stepActing()`: if `this.parachuteArmed && this.selectedWeapon === 'parachute' && !this.parachuteUsedThisTurn && !active.grounded && active.vel.y < -2.5 && team.ammo.parachute > 0`:
    - Auto-deploy canopy! Consume 1 ammo, set `activeTool = { kind: 'parachute' }`, `parachuteArmed = false`, `active.vel.y = Math.max(active.vel.y, -4.5)`, `active.fallStartY = active.pos.y`, emit `WEAPON_FIRED` + `CHUTE_DEPLOYED`.
  - In `stepActiveTool()` (`case 'parachute':`):
    - Apply gentle horizontal steering (`[WASD]` at `5.5 v/s`) + wind drift (`this.wind.x * 0.45`, `this.wind.z * 0.45`), cap downward velocity `active.vel.y = Math.max(active.vel.y, -4.5)`, continuously set `active.fallStartY = active.pos.y`.
    - Step units, crates, pickups, and mines; if `active.grounded` OR `active` drowned/damaged:
      - Clear `activeTool = null`, set `parachuteUsedThisTurn = true`; if damaged/drowned enter `RESOLVING`, else remain in `ACTING` and auto-select `'bazooka'` so the player can immediately fire!
  - Add `detachParachute()` (matching `detachJetpack()`, bound to `[X]`): clears `activeTool = null`, sets `parachuteUsedThisTurn = true`, preserves `active.fallStartY = active.pos.y`, stays in `ACTING`.
  - Guard `skipTurn()` during `activeTool?.kind === 'parachute'`.
- **Instant Buffs (`freeze`, `low_gravity`, `double_damage`):**
  - `'freeze'`: consumes 1 ammo, sets `u.frozen = true` on every alive unit of `activeTeamIndex`, emits `WEAPON_FIRED` + `BUFF_ACTIVATED` (`kind: 'freeze'`), emits `'fire'` quip, and immediately calls `this.enterTurnEnd()`.
  - `'low_gravity'`: if `!lowGravityUsedThisTurn`, consumes 1 ammo, sets `lowGravityActive = true`, `lowGravityUsedThisTurn = true`, emits `WEAPON_FIRED` + `BUFF_ACTIVATED` (`kind: 'low_gravity'`), auto-selects `'bazooka'`, stays in `ACTING`.
  - `'double_damage'`: if `!doubleDamageUsedThisTurn`, consumes 1 ammo, sets `damageMultiplier = 2`, `doubleDamageUsedThisTurn = true`, emits `WEAPON_FIRED` + `BUFF_ACTIVATED` (`kind: 'double_damage'`), auto-selects `'bazooka'`, stays in `ACTING`.
- **Lunar Boots Projectile Scaling:**
  - When `this.lowGravityActive` is true, newly fired ballistic projectiles in `releaseChargedWeapon()` start with `gravityScale = 0.48` (still allowing `homing` and `poland_rocket` guidance phases to set their own `gravityScale` as usual).

### 3.4 `CpuPlanner.ts` Integration
- **Free-Action Buff Chaining:**
  - Before picking a regular attack, when `!engine.doubleDamageUsedThisTurn && team.ammo.double_damage > 0` and a high-value visible target (or `>= 2` clustered targets, or an enemy with `hp >= 55`) is available, CPU selects `'double_damage'` and presses `fireHeld: true`. On the very next tick, seeing `engine.doubleDamageUsedThisTurn === true` (turn still in `ACTING`!), `CpuPlanner` cleanly resets into `THINKING` to fire its real weapon with `2×` damage!
  - Similarly, when `!engine.lowGravityUsedThisTurn && team.ammo.low_gravity > 0` and the nearest visible enemy is very distant (`>= 52v`) with no sniper/airstrike/mortar/falcon, CPU can activate `'low_gravity'` and re-think for a lofted bazooka/grenade arc!
  - **Defensive `Permafrost Shell` (`freeze`):** When `team.ammo.freeze > 0`, the active CPU unit is low HP (`<= 45`) or outnumbered, and no strong lethal attack (`score >= 55`) is found, CPU can activate `'freeze'` to protect its squad for 1 round!
  - All candidate scorers strictly ignore frozen enemies (`if (u.frozen) continue;` in explosion/weapon damage scoring — don't waste ammo shooting an immune ice cube unless blasting the floor under it!).

### 3.5 Rendering, Audio, HUD & `main.ts`
- **`EffectsRenderer.ts`:**
  - **`setBridgePreview(visible, voxels, valid)`:** Renders a pooled group of translucent green (`#22c55e`) or red (`#ef4444`) 1×1×1 wireframe/solid preview cubes at the exact voxel coordinates returned by `validateBridgePlacement()`, guaranteeing 1-to-1 parity with stamped voxels!
  - **Glide Chute Canopy:** When `engine.activeTool?.kind === 'parachute'` and active unit is visible, render a striped translucent dome canopy + 4 suspension lines floating cleanly above `active.pos` (hidden in FPS self-view, cleanly disposed).
  - **Transient VFX:** Handle `BRIDGE_PLACED` (metallic dust sparks), `CHUTE_DEPLOYED` (white air pop ring), `BUFF_ACTIVATED` (`freeze` icy ring, `low_gravity` cyan ascending ring, `double_damage` golden burst ring), and `UNIT_THAWED` (ice shard pop).
- **`CountryballMesh.ts`:**
  - **Permafrost Shell Visual:** Translucent pale-cyan faceted ice cube/shell (`name = 'ice-shell'`) encasing the countryball whenever `unit.alive && unit.frozen && !hideActiveIndicators` (cleanly tracked & disposed).
  - **Overcharge & Lunar Boots Aura:** Pass optional `activeBuffs?: { overcharge: boolean; lowGravity: boolean }` to `CountryballMesh.sync(...)`: golden pulsing ring (`name = 'overcharge-aura'`) on the active unit when `overcharge`, cyan under-ring (`name = 'lowg-aura'`) when `lowGravity`, both hidden when `hideActiveIndicators` and cleanly disposed!
- **`SoundEngine.ts`:**
  - Synthesize procedural SFX for `BRIDGE_PLACED` (metallic clang/thud), `CHUTE_DEPLOYED` (cloth snap + breeze), `BUFF_ACTIVATED` (`freeze` crystalline chime, `low_gravity` rising sci-fi hum, `double_damage` heroic power-up chord), and `UNIT_THAWED` (crisp ice crackle).
- **`MatchHud.ts` & `style.css`:**
  - Render crisp active buff badges next to the active unit line: `2× DMG` (gold), `LOW-G` (cyan), `❄ ICE` (ice blue), `CHUTE ARMED` (emerald).
  - Lock/dim spent free-action utility slots (`girder`, `parachute`, `low_gravity`, `double_damage`) once used this turn (matching `jetpackUsedThisTurn`).
  - Placement/tool banners:
    - `girder`: `'STEEL BRIDGE · Click to place · [R] rotate · [F] shape (Flat / Ramp / Wall)'` (displaying active shape name!).
    - `parachute` armed: `'GLIDE CHUTE ARMED · Step/jump off a ledge to glide!'`
    - `parachute` active: `'GLIDE CHUTE · [WASD] steer · [X] detach'`
- **`main.ts`:**
  - Add `'girder'` to `isTabletopForcedWeapon()`, `getPlacementMode()`, `buildHumanTickInput()` `fireHeld` exclusion, `[R]` yaw rotation (`bridgeYaw += Math.PI / 6`), `[F]` shape cycling (`'flat' -> 'ramp' -> 'wall'`), and `pointerup` click handler calling `engine.placeSteelBridge(hit.point, bridgeYaw, bridgeShape)` + immediate `diorama.mesher.syncDirtyChunks(engine.grid)`.
  - Extend `[X]` hotkey to call `engine.detachParachute()` when `engine.activeTool?.kind === 'parachute'`.
  - Gate all 4 new `SimEvent`s (`BRIDGE_PLACED`, `CHUTE_DEPLOYED`, `BUFF_ACTIVATED`, `UNIT_THAWED`) in `isSimEventVisuallyRevealed(ev, viewerTeam)`.

---

## 4. Testing & Verification Plan

1. **New Pure-Sim Unit Tests (`tests/sim/bridge-builder.test.ts` & `tests/sim/wave3-utilities.test.ts`):**
   - `BridgeBuilder`: flat/ramp/wall voxel footprints, yaw rotation, bedrock/bounds/water/fog-unexplored/unit-burial validation, `stampBridgeVoxels` ROCK stamping & destructibility.
   - `MatchEngine` Wave 3 utilities:
     - `Steel Bridge`: stamps destructible ROCK voxels without ending turn, caps at 1/turn (`bridgeUsedThisTurn`), rejects burying an alive unit or unexplored fog, auto-switches to `'bazooka'`.
     - `Glide Chute`: armed on ground auto-deploys when walking off a ledge, mid-air `[Space]` deploys immediately, caps fall velocity (`>= -4.5`), zero fall damage on high cliff drop, auto-detaches on landing or `[X]` without ending turn.
     - `Permafrost Shell`: freezes all alive teammates, ends turn immediately, blocks blast/direct/melee/fire/poison damage AND knockback (`0 dmg`, `0 kb`), still drowns if dropped into water, and thaws cleanly on the team's next `beginTurnIntro()`.
     - `Lunar Boots`: halves gravity (`0.48×`), increases jump apex (`> 4.5v`), softens fall damage, lofts projectiles, resets at `TURN_END`, does not end turn.
     - `Overcharge`: exact `2×` damage (never `4×`!) on Bazooka explosion and Shotgun/Sniper/Melee hits, excludes fall & poison damage, resets at `TURN_END`, does not end turn.
2. **AI, Render, Audio & UI Tests:**
   - Extend `tests/sim/cpu-planner.test.ts` (CPU chains `double_damage -> attack` in same turn without looping, skips shooting immune frozen enemies, uses `freeze` defensively).
   - Extend `tests/render/effects-renderer.test.ts` (bridge preview cubes, parachute canopy, 4 new SFX events, `.dispose()`), `tests/render/countryball-render.test.ts` (`ice-shell`, `overcharge-aura`, `lowg-aura`, `.dispose()`), `tests/audio/sound-engine.test.ts`, and `tests/ui/ui-overlays.test.ts` (`31 → 36` drawer items, buff badges, spent lockouts, Steel Bridge & Glide Chute banners).
3. **Full Verification Gate:**
   - `npm test && npm run build` (all test files passing, 0 TypeScript/Vite errors).
   - Live browser verification (`browser` subagent, `Model: "flash"`): verify `ARSENAL (36)` drawer (0 clipped buttons, all 5 new utilities), test **Overcharge** (`2× DMG` badge, turn stays active) + **Steel Bridge** placement banner & 3D ghost preview + **Permafrost Shell** icy shell on teammates, and verify zero JS/WebGL console errors.
