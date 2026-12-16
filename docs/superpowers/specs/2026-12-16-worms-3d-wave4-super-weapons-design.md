# Worms 3D Arsenal Port — Wave 4 Design Spec (Cataclysmic & Super Weapons)

**Date:** 2026-12-16  
**Branch:** `feat/countryball-warfare`  
**Scope:** Wave 4 of 4 — six crate-only super weapons (four Worms 3D cataclysms plus backlog `TASK-1` Orbital Laser and `TASK-2` 500KG Bomb), expanding the arsenal from **36 → 42 weapons**.

---

## 1. Goals & Non-Goals

### Goals
1. Add 6 super weapons: **Marble Obelisk** (*Concrete Donkey*), **Tectonic Tremor** (*Earthquake*), **Fallout Surge** (*Nuclear Test*), **Meteor Barrage** (*Armageddon*), **Orbital Laser** (`TASK-1`), **500KG Bomb** (`TASK-2`).
2. Super weapons start at **0 ammo** and come from rare weapon crates by default, with a Setup option to turn them off or start with 1 each (sandbox / playtesting).
3. Put multi-stage disaster simulation in a new pure-TypeScript **`DisasterSystem`** (`src/sim/game/DisasterSystem.ts`), following the `HazardSystem` / `CritterSystem` pattern.
4. Keep all invariants:
   - `src/sim/` stays pure TypeScript and deterministic (`FIXED_DT = 1/60`, seeded RNG, no `Math.random()`).
   - No Pointer Lock in matches.
   - Fog-of-War zero-spoiler gating on all new events and visuals.
   - Strict GPU `.dispose()` on all new meshes/materials.
   - `y = 0` bedrock is never carved.
5. Mark backlog `TASK-1` and `TASK-2` Done when Wave 4 ships.

### Non-Goals
- Laser sweeping (vertical column only).
- Terrain collapse / falling voxel physics.
- Forts Mode (`TASK-3`).

---

## 2. Roster, Category & Acquisition

### 2.1 New `WeaponCategory`: `'super'`
- Extend `WeaponCategory` with `'super'`.
- Add a 5th `WEAPON_CATEGORIES` entry: `{ id: 'super', label: 'Super Weapons', accent: '#facc15', weapons: [...] }`.
- Final layout (42): Artillery 6 / Explosives & Chaos 14 / Precision & Melee 7 / Digging & Mobility 9 / **Super Weapons 6**.
- `WEAPON_ORDER` appends the 6 super weapons at the end. `QUICK_BAR_WEAPONS` is unchanged.

### 2.2 Weapons

All six: `category: 'super'`, `initialAmmo: 0`, `chargeable: false`, `shotsPerTurn: 1`, `retreatSeconds: 0`, `windFactor: 0`, `bounces: false`, `hasFuse: false`. All end the turn by entering `RESOLVING` once launched.

| `WeaponId` | Name | `shortName` | Targeting | `blastRadius` / `maxDamage` / `knockback` | Mechanic |
|---|---|---|---|---|---|
| `obelisk` | **Marble Obelisk** | `OBL` | Tabletop click | `6.0` / `75` / `30` | Drops vertically from `sizeY - 2` at `-30 v/s`. Each impact carves `R = 6.0` and rebounds `vel.y = +14`. Repeats up to **6 slams** or until impact `y <= 2`. Per-unit damage cap **95** per obelisk. |
| `earthquake` | **Tectonic Tremor** | `EQK` | Instant `[Space]` | — | `3.0s` island-wide quake. Every `0.15s`, each alive non-frozen grounded unit gets a seeded random horizontal jolt (`5..9 v/s`) plus `vel.y += 3.5`, unsettling it. Ungrounded mines and crates also get a jolt. Fall damage and drowning apply normally. |
| `nuke` | **Fallout Surge** | `NUK` | Instant `[Space]` | — | Every alive, non-frozen **enemy** unit becomes `poisoned` and takes immediate radiation `min(5, hp - 1)` (floor 1 HP). Then `raiseWaterLevel(3.5)` (shared helper; drowns anyone below the new line, including your own team). |
| `meteor_barrage` | **Meteor Barrage** | `MTR` | Instant `[Space]` | `4.5` / `45` / `24` | Meteor count by map size (**Small 10 / Medium 13 / Large 16**). Launched every `0.24s` at dry-land targets sampled with the seeded RNG (`findSpawnPoints`-style land cells). They come in diagonally at `38 v/s` from a fixed island-wide azimuth. Each impact explodes and calls `hazards.spawnFireBurst(pos, 2, ...)`. |
| `orbital_laser` | **Orbital Laser** | `LSR` | Tabletop click | `3.6` / `85` (cap) / `14` | **Lock phase** `1.1s` (reticle, no damage). **Beam phase** `2.0s`: starting at the top solid surface, carve `R = 3.6` every `0.12s` while descending `2v` per step down toward `y = 1`, charring rim voxels. Units within `3.6v` horizontal of the column axis take `12` per burn tick (`0.3s` cooldown per unit, per-unit cap **85**) plus `14` outward knockback. |
| `bomb_500kg` | **500KG Bomb** | `500` | Tabletop click | **`10.0`** / `100` / `48` | **Beacon** `0.45s` → **dive** from `sizeY + 20` at `70°` from horizontal, offset along a seeded yaw, at `55 v/s` → **embedded** pause `0.75s` (emits `DISASTER_WARNING`; nearby units' `eyeState = 'panic'`) → detonation `R = 10.0` (damage radius ≈ **14.3v**), `100 maxDamage`, `48` knockback. |

### 2.3 Acquisition — `MatchConfig.superWeapons`
- New optional field: `superWeapons?: 'off' | 'crates' | 'sandbox'` (default **`'crates'`**).
  - `'off'`: never added to crates; ammo stays 0.
  - `'crates'`: rare crate drops (below).
  - `'sandbox'`: each team starts with **1** of each super weapon *and* they can still drop from crates.
- **Weighted crate roll** in `spawnParachuteCrate()`: for weapon crates, when `superWeapons !== 'off'` and `rng() < SUPER_WEAPON_CRATE_CHANCE (0.06)`, pick uniformly from the 6 super weapons. Otherwise pick uniformly from the existing 30-weapon `CRATE_WEAPON_POOL` (unchanged).
- `SetupOverlay` gets a **Super Weapons** select (`Rare Crates` / `Off` / `Sandbox (start with 1)`), stored in `MatchConfig` and carried through rematch / `cloneMatchConfig`.

### 2.4 Overcharge Interaction
`damageMultiplier` (Overcharge `2×`) applies to super weapon explosions and direct/burn damage through the existing single source of truth (`triggerExplosion` / `applyDirectDamage`). Radiation and poison are excluded (`'poison'` source). Per-unit damage caps (Obelisk 95, Laser 85) are tracked in **post-multiplier** damage with the cap scaled by the multiplier (`cap × damageMultiplier`), so Overcharge still doubles the effective cap (see §5.1).

---

## 3. Architecture

### 3.1 Types (`src/sim/game/Types.ts`)
- `WeaponId` += `'obelisk' | 'earthquake' | 'nuke' | 'meteor_barrage' | 'orbital_laser' | 'bomb_500kg'`.
- `WeaponCategory` += `'super'`.
- `MatchConfig.superWeapons?: 'off' | 'crates' | 'sandbox'`.
- ```ts
  export type DisasterKind = 'obelisk' | 'earthquake' | 'meteor_barrage' | 'orbital_laser' | 'bomb_500kg';

  export interface DisasterState {
    id: string;
    kind: DisasterKind;
    ownerId: string;
    ownerTeamIndex: number;
    phase: 'lock' | 'beam' | 'falling' | 'embedded' | 'quake' | 'barrage' | 'done';
    timer: number;            // seconds remaining in current phase
    age: number;
    target: Vec3;             // placement target (or island center for instant kinds)
    pos: Vec3;                // current falling object / beam head position
    vel: Vec3;
    slamsLeft: number;        // obelisk
    tickTimer: number;        // earthquake jolt / laser carve / meteor launch interval
    meteorsLeft: number;      // meteor_barrage
    damageDealt: Record<string, number>;   // per-unit pre-multiplier damage (cap)
    burnCooldowns: Record<string, number>; // laser per-unit cooldown
  }
  ```
- Meteors themselves are ordinary `ProjectileState` entries (`weaponId: 'meteor_barrage'`, `isMeteor: true`), spawned by `DisasterSystem` through a callback, so existing projectile physics, camera focus and VFX trails apply.
- New `SimEvent`s:
  ```ts
  | { type: 'DISASTER_WARNING'; kind: DisasterKind; pos: Vec3; ownerTeamIndex: number }
  | { type: 'OBELISK_SLAM'; pos: Vec3 }
  | { type: 'EARTHQUAKE_TICK'; intensity: number }
  | { type: 'NUKE_DETONATED'; waterLevel: number; teamIndex: number }
  | { type: 'LASER_TICK'; pos: Vec3; topY: number }
  | { type: 'BOMB_EMBEDDED'; pos: Vec3 }
  ```

### 3.2 `DisasterSystem` (`src/sim/game/DisasterSystem.ts`, pure TS)
- `readonly disasters: DisasterState[]`
- `start(kind, owner, target, grid, rng, mapSize): DisasterState`
- `step(dt, grid, units, rng, callbacks): void`, with callbacks:
  ```ts
  interface DisasterCallbacks {
    explode(pos: Vec3, radius: number, maxDamage: number, knockback: number, ownerTeamIndex: number, source: string, capFor?: DisasterState): void;
    directDamage(unit: UnitState, amount: number, ownerTeamIndex: number, source: string): void;
    spawnMeteor(origin: Vec3, vel: Vec3, ownerId: string): void;
    emit(ev: SimEvent): void;
    shake(amount: number): void; // optional; MatchEngine may translate to events
  }
  ```
- `hasActiveDisasters(): boolean`, `getFocusPoint(): Vec3 | null` (bomb / laser / obelisk position; `null` for earthquake), `clear(): void`.
- Per-unit caps: `explode` receives `capFor`; `MatchEngine` passes remaining post-multiplier cap per unit into `applyExplosion(..., remainingDamage)` (see §5.1).
- Laser burn uses `burnCooldowns` (0.3s) and the 85 cap.
- Earthquake jolt direction: `angle = rng() * 2π`, magnitude `5 + rng() * 4`. Frozen units are skipped.

### 3.3 `MatchEngine` Integration
- `private readonly disasters = new DisasterSystem()`; getters `activeDisasters`, `getDisasterFocusPoint()`.
- **`raiseWaterLevel(delta: number): void`** — extracted from `applySuddenDeathStep()`. Clamps to `grid.sizeY * 0.6`, drowns alive units below the line, and removes submerged mines and crates. `applySuddenDeathStep()` now calls it.
- **Placement method:** `fireSuperStrike(target: Vec3): boolean` for `obelisk`, `orbital_laser`, `bomb_500kg`. Validates `ACTING`, selected weapon, ammo > 0, `activeTool === null`, finite in-board target. Unexplored targets ARE allowed (matching Airstrike / Napalm Strike; see §5.8). Consumes ammo, `disasters.start(...)`, emits `WEAPON_FIRED` + `DISASTER_WARNING`, `enterResolving()`.
- **Instant weapons** in `handleActingWeaponInput()` on `firePressed`: `earthquake`, `meteor_barrage` → `disasters.start(...)` + `enterResolving()`. `nuke` → immediate radiation/poison on enemies, `raiseWaterLevel(3.5)`, emit `NUKE_DETONATED` + `WEAPON_FIRED`, `enterResolving()`.
- `stepResolving()` steps `disasters`. `allCalm` requires `!disasters.hasActiveDisasters()`. The safety timeout calls `disasters.clear()`.
- Meteors detonate through existing projectile flow (`detonateProjectile`: `isMeteor` → `triggerExplosion(R 4.5, 45, 24)` + `hazards.spawnFireBurst(pos, 2, ...)`).
- Crate roll per §2.3. `'sandbox'` sets initial super ammo to 1 in team creation.
- Every `fog.update(...)` already passes projectiles (meteors scout like projectiles). The beacon/laser targets get `revealExplosionToTeams` on impact as existing explosions do.

### 3.4 `CpuPlanner`
All super candidates are ammo-gated and Fog-compliant, scored against unfrozen visible enemies only.
- **Obelisk / Orbital Laser / 500KG:** target = best visible enemy cluster centroid. Reject if any ally within the damage radius (Obelisk 8.85v, Laser 5v, 500KG **14.3v**) or the active unit within **18v** (500KG) / 10v (others). Fire via a new `CpuCommand.triggerSuperStrike?: { target: Vec3; weaponId: 'obelisk' | 'orbital_laser' | 'bomb_500kg' }`. Score 80–95 by expected damage.
- **Fallout Surge:** only if every alive allied unit stands ≥ `waterLevel + 3.5 + 5` and alive unfrozen enemies ≥ 2 (or any enemy within 4v above the new water line). Score 88.
- **Tectonic Tremor:** only if the mean "edge proximity" of visible enemies (distance to nearest drop ≥ 4v or water) is lower than allies' by ≥ 3v. Score 70.
- **Meteor Barrage:** only if alive enemies ≥ 2 and allied units ≤ enemies. Score 72.

### 3.5 Rendering, Camera, Audio, HUD, `main.ts`
- **`EffectsRenderer`:** marble obelisk mesh (fluted column + gilded cap), orbital lock reticle (rotating cyan rings) and glowing beam cylinder (height from `topY` to `sizeY + 30`), red 500KG beacon pillar, finned warhead with blinking glint during `embedded`, multi-tier mushroom cloud + shockwave on bomb detonation, flaming meteor mesh + trail for `isMeteor` projectiles, green-amber full-island nuke flash. Placement previews: `setSuperStrikePreview(visible, kind, target)` with gold / cyan / red rings at the correct damage radius. All fog-gated by `isPointVisible`, all disposed.
- **`HybridCamera`:** `resolveActionFocus` checks `engine.getDisasterFocusPoint()` (fog-gated) after projectiles. `main.ts` calls `hybridCamera.addShake(...)` on `EARTHQUAKE_TICK` (0.35), `OBELISK_SLAM` (0.8), `BOMB_EMBEDDED` (0.2), 500KG `EXPLOSION` radius ≥ 10 (1.6), and `NUKE_DETONATED` (1.2).
- **`SoundEngine`:** marble thud + crack, seismic sub-rumble per tick, Geiger crackle + siren swell, orbital charge whine → laser roar, jet screech → deep sub-bass 500KG boom, meteor whoosh. All procedural.
- **`MatchHud`:** 5th "Super Weapons" drawer column with gold accent. Drawer grid becomes `repeat(auto-fit, minmax(170px, 1fr))` so 5 columns fit at 1280px and wrap gracefully at ≤1024px. Empty super slots show a `title="Crate only"` tooltip and a small gold `SUPER` tag. Placement banners: `MARBLE OBELISK · Click to drop`, `ORBITAL LASER · Click to lock target`, `500KG BOMB · Click to call in strike`. `[V] FPS Aim` disabled for the 3 placement supers.
- **`main.ts`:** add `obelisk`, `orbital_laser`, `bomb_500kg` to `isTabletopForcedWeapon`, `getPlacementMode` (`'super_strike'`), `fireHeld` exclusion, `pointerup` → `engine.fireSuperStrike(hit.point)`. CPU `triggerSuperStrike` dispatch. Fog gating for new events:
  - `DISASTER_WARNING`: visible if `ownerTeamIndex === viewerTeam` or `isPointVisible(pos)`.
  - `OBELISK_SLAM`, `LASER_TICK`, `BOMB_EMBEDDED`: `isPointVisible(pos)`.
  - `EARTHQUAKE_TICK`, `NUKE_DETONATED`: always visible (island-wide). Individual `POISON_TICK` / `UNIT_DAMAGED` stay gated as before.
- **`SetupOverlay`:** Super Weapons select (§2.3).

---

## 4. Testing & Verification

1. **`tests/sim/disaster-system.test.ts`:** Obelisk slams ≤ 6 times descending and never carves `y = 0`; per-unit 95 cap; earthquake jolts unfrozen grounded units only and ends after 3.0s; meteor count per map size and land-only targets; laser lock 1.1s then stepped descent with 85 cap and burn cooldown; 500KG beacon → dive → 0.75s embed → R 10 detonation preserving bedrock.
2. **`tests/sim/wave4-super-weapons.test.ts` (MatchEngine):** 0 starting ammo by default; `'sandbox'` grants 1 each; `'off'` never drops supers; weighted crate roll ~6% over many seeds; `fireSuperStrike` rejects unexplored/out-of-board targets and no-ammo; Fallout Surge poisons only non-frozen enemies, floors at 1 HP, raises water 3.5 and drowns units below; `raiseWaterLevel` shared with sudden death (existing sudden death tests stay green); `RESOLVING` waits for disasters; the safety timeout clears them; Overcharge doubles super damage and caps scale.
3. **CPU tests:** nuke refused when own units are near the waterline; 500KG never aimed within 18v of self or 14.3v of an ally; tremor only when enemies are closer to edges.
4. **Render / audio / UI tests:** new meshes, previews, fog gating, `.dispose()`; all 6 events produce sound without throwing; drawer shows 42 weapons across 5 columns with "Crate only" tooltips; super-strike banners; Setup select persists into `MatchConfig`.
5. **Gate:** `npm test && npm run build`. Browser verification in **Sandbox** mode: `ARSENAL (42)` with 5 columns and no clipping, call in a 500KG Bomb (beacon → embed → mushroom cloud), fire Orbital Laser, zero console/WebGL errors, and check frame pacing on a **Large** map.
6. Mark backlog `TASK-1` and `TASK-2` Done via `backlog-py`.

---

## 5. Review Refinements (binding; override earlier sections on conflict)

### 5.1 Per-Unit Damage Caps in `applyExplosion`
- Extend `applyExplosion(grid, units, center, radius, maxDamage, knockback, remainingDamage?: Record<string, number>)`.
- When `remainingDamage` is provided and contains `unit.id`:
  - `damage = Math.min(computedDamage, Math.max(0, remainingDamage[unit.id]))` — **no** `MIN_EXPLOSION_DAMAGE` floor when capped.
  - Decrement `remainingDamage[unit.id]` by the applied damage.
  - Knockback still applies even when damage is 0.
- Caps are post-multiplier: `DisasterSystem` initializes per-unit remaining cap lazily as `cap × damageMultiplier` the first time a unit is hit by that disaster instance. Laser burn ticks (direct damage) clamp against the same remaining cap.
- Chain-reaction explosions (mines/crates) triggered by a disaster do **not** use the cap.

### 5.2 Panic Eyes via `updateUnitEyes`
- `DisasterSystem` does not set `eyeState`. Instead `MatchEngine.updateUnitEyes()` adds disaster proximity to `nearDanger`: within **14v** of an `embedded` / `falling` 500KG bomb, within **8v** horizontal of an active laser column (lock or beam), within **8v** of a falling Obelisk.

### 5.3 Earthquake Wakes Units
- Each jolt sets `vel` as specified **and** `settled = false`, `sleepTimer = 0`, `grounded = false`, `fallStartY = pos.y`.

### 5.4 500KG Dive Start & Swept Collision
- Start point = target offset back along the seeded yaw by `(startY - target.y) / tan(70°)`, then clamped to `[2, sizeX-3] × [2, sizeZ-3]` horizontally (direction recomputed to aim at the target).
- The bomb moves via swept `raycastVoxels` + `raycastUnits` each step; it embeds at the **first** solid voxel or unit it hits (overhangs, Steel Bridges and roofs stop it). Entering water (`y < waterLevel`) → splash, no detonation, disaster ends.

### 5.5 Water-Line Limits (Laser & Obelisk)
- Laser descent floor: `max(1, Math.floor(waterLevel) - 1)`; beam continues burning for the remaining beam time without further carving once the floor is reached.
- Obelisk: if an impact point is below `waterLevel`, emit `SPLASH` and end (no further slams).

### 5.6 Sandbox Ammo & CPU Super Throttle
- `createInitialTeamAmmo(superWeapons: 'off' | 'crates' | 'sandbox' = 'crates')`: super weapons get `1` in sandbox, else `0`.
- `CpuPlanner` super-weapon throttle: per CPU team, at most **one super weapon every 2 rounds** (track `lastSuperRound` per team inside `CpuPlanner`, keyed by team index), and only when expected damage ≥ **60** or ≥ **2** unfrozen visible targets are hit.

### 5.7 Meteor Targeting & Camera
- `DisasterSystem.start('meteor_barrage')` calls `findSpawnPoints(grid, count, waterLevel, rng)` **once**; if fewer than `count` points return, fill the remainder with seeded random columns whose `getSurfaceY >= waterLevel + 1` (max 64 attempts each; skip if none).
- Meteor projectiles carry `isMeteor: true`. `HybridCamera.resolveActionFocus` excludes `isMeteor` projectiles from the projectile centroid; while a `meteor_barrage` disaster is active, `getDisasterFocusPoint()` returns the island center and the camera holds a pulled-back view.

### 5.8 Drawer Layout & Unexplored Targeting
- `.arsenal-grid`: `grid-template-columns: repeat(5, minmax(0, 1fr))`; ≤ 1100px → `repeat(3, …)`; ≤ 760px → `repeat(2, …)`. Update UI tests that count categories/columns (4 → 5).
- `fireSuperStrike` accepts unexplored targets (matching Airstrike / Napalm Strike). Only Steel Bridge and Teleport require explored ground.
