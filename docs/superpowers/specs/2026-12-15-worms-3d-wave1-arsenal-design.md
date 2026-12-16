# Worms 3D Arsenal Port — Wave 1 Design Spec

**Date:** 2026-12-15  
**Branch:** `feat/countryball-warfare`  
**Scope:** Wave 1 of 4 (Firearms, Melee, Throwables & Status Hazards — expanding the arsenal from **18 → 26 weapons** and renaming iconic Worms-specific weapons to Polandball / CountryBall-flavored equivalents).

---

## 1. Goals & Non-Goals

### Goals
1. Expand the arsenal from **18 → 26 weapons** by porting 8 iconic Worms 3D firearms, melee attacks, throwables, and hazard weapons with original Polandball / CountryBall-flavored names.
2. Rename the 2 existing Worms-specific weapons (`Banana Bomb` → **Potassium Cluster**, `Holy Hand Grenade` → **Sacred Choir Orb**) while keeping internal `WeaponId` keys (`'banana'`, `'holy_grenade'`) unchanged for backwards compatibility.
3. Introduce a clean, pure-TypeScript **`HazardSystem`** (`src/sim/game/HazardSystem.ts`) managing burning napalm embers, toxic gas clouds, and per-turn poison ticks so `MatchEngine.ts` stays modular and Waves 2–4 can reuse the hazard architecture.
4. Maintain 100% compliance with existing invariants:
   - `src/sim/` remains pure TypeScript (zero `three`, DOM, or Web Audio imports).
   - Fixed `FIXED_DT = 1/60s` deterministic simulation.
   - Zero-spoiler Fog of War gating on all new `SimEvent`s, hazards, and visuals.
   - Zero Pointer Lock in live matches.
   - Full GPU `.dispose()` cleanup in `EffectsRenderer` and `CountryballMesh`.

### Non-Goals (Deferred to Waves 2–4)
- **Wave 2:** Autonomous walking & flying critters (*Woolly Ram / Sheep*, *Winged Hussar / Super Sheep*, *Babushka Walker / Old Woman*, *Bison Stampede / Mad Cows*, *Carrier Falcon / Homing Pigeon*).
- **Wave 3:** Construction & tactical buffs (*Steel Bridge / Girder*, *Glide Chute / Parachute*, *Permafrost Shell / Freeze*, *Lunar Boots / Low Gravity*, *Overcharge / Double Damage*).
- **Wave 4:** Cataclysmic & super weapons (*Marble Obelisk / Concrete Donkey*, *Tectonic Tremor / Earthquake*, *Fallout Surge / Nuclear Test*, *Meteor Barrage*, plus backlog `TASK-1` Orbital Laser and `TASK-2` 500KG Bomb).

---

## 2. Weapon Roster & Naming

### 2.1 Existing Weapon Display Renames
Internal `WeaponId` values remain `'banana'` and `'holy_grenade'` so existing configs, ammo records, and tests stay intact:

| Internal `WeaponId` | Old Display Name | New Display Name | `shortName` | Updated Tip |
|---|---|---|---|---|
| `banana` | Banana Bomb | **Potassium Cluster** | `POT` | High-bounce potassium chaos! Splits into 6 bouncing mini-clusters. |
| `holy_grenade` | Holy Hand Grenade | **Sacred Choir Orb** | `ORB` | Sings a celestial choir before carving a massive 8.5-voxel crater. |

### 2.2 Eight New Wave 1 Weapons

| `WeaponId` | Worms 3D Equivalent | Display Name | `shortName` | Category | Initial Ammo | Crate Pool | Key Stats & Behavior |
|---|---|---|---|---|---|---|---|
| `smg` | Uzi | **Submachine Gun** | `SMG` | `precision` | `3` | Yes | 10-round rapid hitscan burst over `0.80s` (`0.08s`/shot), `5 dmg`/hit, `6` knockback/hit, `55v` range, `0.9v` micro-chip on terrain hit, slight deterministic cone spread + `+0.014 rad`/shot upward recoil kick. Aim remains steerable during burst; movement locked; `turnTimer` paused during burst. |
| `uppercut` | Fire Punch | **Dragon Uppercut** | `UPR` | `precision` | `Infinity` | No | Flaming leaping melee uppercut: attacker leaps upward (`vel.y = 13`, peak `~2.6v`, safely below fall-damage threshold), carves a `R = 2.0v` overhead/forward clearance pocket (preserving `y = 0` bedrock), and strikes enemies in a `2.8v` front/vertical cone for `30 dmg` + `32` upward-forward knockback. |
| `poke` | Prod | **Diplomatic Poke** | `POK` | `precision` | `Infinity` | No | Close-range `0 dmg` comedic shove (`2.6v` reach) applying `16` horizontal + slight upward (`+0.25`) knockback to tip foes off cliff edges into the ocean. |
| `battle_axe` | Viking Axe | **Nordic Battle Axe** | `AXE` | `precision` | `2` | Yes | Close-range heavy melee cleave (`2.7v` reach) dealing `Math.max(1, Math.floor(target.hp / 2))` damage (halves current HP; drops `100 → 50`, `1 → 0`) with `12` knockback. |
| `molotov` | Petrol Bomb | **Molotov Cocktail** | `MOL` | `explosives` | `3` | Yes | Chargeable thrown glass bottle (`minSpeed = 10`, `maxSpeed = 36`, `windFactor = 0.15`, no fuse). Shatters on first terrain or unit impact into **12 burning napalm embers** fanning outward, plus a small `1.8v` (`10 dmg`, `10` knockback) impact splash. |
| `napalm_strike` | Napalm Strike | **Napalm Strike** | `NAP` | `artillery` | `1` | Yes | Tabletop placement airstrike (`[R]` rotates sweep) dropping **5 incendiary canisters** with strong wind drift (`windFactor = 0.75`). Each canister shatters on impact into **6 burning napalm embers** (up to 30 embers) + small `2.0v` (`12 dmg`, `10` knockback) burst. |
| `mustard_gas` | Gas Canister / Skunk | **Mustard Canister** | `GAS` | `explosives` | `2` | Yes | Chargeable bouncing canister (`minSpeed = 10`, `maxSpeed = 36`, `bounces = true`, `bounceRestitution = 0.45`, `[F]` cycles `1–5s` fuse, `defaultFuse = 3`). On fuse expiry, releases a `R = 5.5v` toxic green gas cloud lasting `3.2s` that poisons any alive unit inside (including thrower if point-blank). |
| `sticky_clay` | Sticky Bomb | **Sticky Clay** | `STK` | `explosives` | `3` | Yes | Chargeable sticky explosive (`minSpeed = 10`, `maxSpeed = 36`, `[F]` cycles `1–5s` fuse, `defaultFuse = 3`). On first terrain contact, sticks firmly (`stuck = true`, `stuckVoxel = hitVoxel`, `vel = {0,0,0}`) to walls, ceilings, overhangs, or floors until fuse hits `0`, blasting `R = 5.0v`, `55 maxDamage`, `28` knockback. Unsticks automatically if `stuckVoxel` is destroyed beforehand. |

### 2.3 Category Layout (`WEAPON_CATEGORIES`)
All 26 weapons stay cleanly organized in the existing 4-category `[Tab]` Arsenal drawer:
- **Artillery (5):** `bazooka`, `mortar`, `homing`, `airstrike`, `napalm_strike`
- **Explosives & Chaos (10):** `grenade`, `cluster`, `banana`, `holy_grenade`, `poland_rocket`, `molotov`, `mustard_gas`, `sticky_clay`, `dynamite`, `mine`
- **Precision & Melee (7):** `shotgun`, `sniper`, `smg`, `bat`, `uppercut`, `poke`, `battle_axe`
- **Digging & Mobility (4):** `blowtorch`, `drill`, `jetpack`, `teleport`

`QUICK_BAR_WEAPONS` remains unchanged (8 core slots `[1–8]`).

---

## 3. Architecture & Data Flow

### 3.1 New Pure-TS Module: `src/sim/game/HazardSystem.ts`
To keep `MatchEngine.ts` maintainable and independently testable, all persistent resolution hazard simulation lives in `src/sim/game/HazardSystem.ts` (zero DOM/Three imports).

#### Data Types (exported in `src/sim/game/Types.ts`)
```ts
export interface FireEmberState {
  id: string;
  ownerTeamIndex: number;
  pos: Vec3;
  vel: Vec3;
  life: number;
  maxLife: number;
  grounded: boolean;
  lastScorchedKey: string | null; // "ix,iz" — scorches each cell at most once
  burnCooldowns: Record<string, number>; // unitId -> seconds until next burn tick
}

export interface GasCloudState {
  id: string;
  ownerTeamIndex: number;
  pos: Vec3;
  radius: number;
  life: number;
  maxLife: number;
  affectedUnitIds: string[]; // each unit takes initial -5 HP + poisoned once per cloud
}
```

#### `HazardSystem` Responsibilities & Constants
- **Constants:**
  - `MAX_ACTIVE_FIRE_EMBERS = 36` (FIFO eviction of oldest ember if cap exceeded).
  - `FIRE_EMBER_LIFETIME = 3.0` seconds (±`0.35s` deterministic jitter).
  - `FIRE_EMBER_GRAVITY = 28`, `FIRE_EMBER_BURN_RADIUS = 1.65`, `FIRE_EMBER_BURN_DAMAGE = 4`, `FIRE_EMBER_BURN_COOLDOWN = 0.35`, `FIRE_EMBER_SLIDE_KNOCKBACK = 6.5`.
  - `GAS_CLOUD_RADIUS = 5.5`, `GAS_CLOUD_LIFETIME = 3.2`, `POISON_TICK_DAMAGE = 5`.
- **`spawnFireBurst(center, count, ownerTeamIndex, rng)`:** Spawns `count` burning embers radiating upward/outward with deterministic speeds (`4..11 v/s` horizontal, `4..9 v/s` vertical) and trims oldest embers past `MAX_ACTIVE_FIRE_EMBERS`.
- **`spawnGasCloud(center, ownerTeamIndex)`:** Adds a `GasCloudState` centered at `center`.
- **`step(dt, grid, units, waterLevel, wind, callbacks)`:**
  - **Fire Embers:**
    - Apply gravity + light wind (`wind * 0.25`) while airborne; settle on solid terrain with slight downhill slide (`grounded = true`), extinguish immediately on entering water (`pos.y <= waterLevel + 0.15`, emitting `SPLASH` only sparingly or silently extinguishing).
    - **Single-Scorch Optimization:** When grounded at `(ix, iz)`, if `lastScorchedKey !== "${ix},${iz}"`, convert the top solid voxel beneath the ember from `GRASS | DIRT | SAND | SNOW` to `VoxelMaterial.CHARRED` (never modifying `BEDROCK` or `AIR`, zero crater carving) and update `lastScorchedKey`. This eliminates chunk-remesh storms.
    - **Unit Burn Ticks & Mine Chain Reactions:** For each alive unit within `FIRE_EMBER_BURN_RADIUS`, decrement per-unit cooldown; when `<= 0`, deal `FIRE_EMBER_BURN_DAMAGE` (`4`), apply small upward/outward nudge (`vel.y += 4.0`, horizontal slide), reset cooldown to `0.35s`, and emit `FIRE_TICK`. Also trigger any nearby armed `MineState` within `1.2v` of a burning ember so Molotov/Napalm + Mine combos work authentically.
  - **Gas Clouds:**
    - Decrement `life`; drift gently with `wind * 0.12`.
    - For each alive unit within `cloud.radius`, if `!cloud.affectedUnitIds.includes(unit.id)`:
      - Record `unit.id` in `cloud.affectedUnitIds`.
      - Set `unit.poisoned = true`.
      - Apply `Math.min(POISON_TICK_DAMAGE, Math.max(0, unit.hp - 1))` immediate poison damage (floors at `1 HP`) and emit `POISON_TICK`.
- **`applyTurnEndPoisonTicks(units, callbacks)`:**
  - Called once on `enterTurnEnd()` before advancing teams.
  - For every alive unit with `unit.poisoned === true`:
    - `const dmg = Math.min(POISON_TICK_DAMAGE, Math.max(0, unit.hp - 1));`
    - If `dmg > 0`, reduce `unit.hp -= dmg`, set `unit.hurtTimer = 0.6`, emit `UNIT_DAMAGED` (with `source: 'poison'`) and `POISON_TICK`.
    - Never reduces HP below `1` (even in Sudden Death 1-HP mode).
- **`hasActiveHazards(): boolean`:** Returns `this.fireEmbers.length > 0 || this.gasClouds.length > 0`.
- **`getFocusCentroid(): Vec3 | null`:** Returns the average position of active embers/clouds for smooth `HybridCamera` tracking during `RESOLVING`.

---

### 3.2 `Types.ts` & `MatchEngine.ts` Extensions

#### `UnitState`
- Add `poisoned: boolean;` (initialized to `false`).
- Health Crate pickup (`checkCratePickups`) clears `unit.poisoned = false` in addition to restoring `+25 HP`!

#### `ActiveToolState`
Add an `smg` variant:
```ts
| {
    kind: 'smg';
    shotsRemaining: number;
    shotCooldown: number;
    shotsFired: number;
  }
```
- While `this.activeTool?.kind === 'smg'`:
  - `turnTimer` is **paused** (not decremented) so a `0.8s` burst never gets truncated mid-clip.
  - Movement & jump are locked (`moveDir = {0, 0}`, `jump = false`), while `applyUnitLookAndHeading(active, input, dt, false)` stays active so the player can sweep aim or compensate for recoil.
  - Every `0.08s`, fires 1 hitscan round (`SMG_RANGE = 55`) with deterministic cone jitter (`±0.032 rad` yaw/pitch) from `this.rng`, applies `+0.014 rad` upward recoil pitch kick (clamped to `AIM_PITCH_MAX`), emits `SMG_TRACE`, deals `5 dmg` + `6` knockback on unit hit, or carves a tiny `0.9v` chip on terrain hit, and checks chain reactions.
  - Transitions into `enterResolving()` once `shotsRemaining <= 0` or if `active` is damaged/drowned.

#### `ProjectileState`
Add optional fields:
- `stuck?: boolean;`
- `stuckVoxel?: Vec3;`
- `isMolotov?: boolean;`
- `isNapalmCanister?: boolean;`
- `isMustardGas?: boolean;`
- `isStickyClay?: boolean;`

#### Sticky Clay Physics (`PhysicsStepper.ts` + `MatchEngine.ts`)
- Extend `stepProjectile()` in `src/sim/physics/PhysicsStepper.ts` to include `hitVoxel?: Vec3` (`voxelHit.voxel`) on terrain impact so `Sticky Clay` captures exact integer coordinates without floating-point rounding drift.
- When a `isStickyClay` projectile impacts solid terrain (`hit.hit`):
  - Snap `proj.pos` slightly off the surface (`hit.point + hit.normal * 0.28`), zero `proj.vel`, set `proj.stuck = true`, and record `proj.stuckVoxel = hit.hitVoxel ? { ...hit.hitVoxel } : undefined`.
  - On each subsequent tick while `proj.stuck`:
    - If `proj.stuckVoxel && !this.grid.isSolid(proj.stuckVoxel.x, proj.stuckVoxel.y, proj.stuckVoxel.z)`, set `proj.stuck = false` so gravity resumes!
    - Always tick `proj.fuse -= dt`; when `proj.fuse <= 0`, detonate (`R = 5.0v`, `55 maxDamage`, `28` knockback).
  - If `isStickyClay` hits a unit directly while flying, detonate immediately with full damage so direct throws feel rewarding.

#### Melee Weapons (`uppercut`, `poke`, `battle_axe`)
All three are instant (`chargeable: false`, `firePressed`) close-range attacks during `ACTING`:
- **`uppercut` (Dragon Uppercut):**
  - Attacker gains `vel.y = 13.0`, forward hop `vel.x/z += forward * 3.0`, `grounded = false`, `settled = false`, `fallStartY = active.pos.y`.
  - Carves overhead clearance pocket (`R = 2.2v`) centered at `active.pos + forward * 0.6 + up * 2.0` (clearing both directly overhead ceilings and slightly forward while preserving `y = 0` bedrock via `grid.carveCrater`).
  - Finds all other alive units within `2.8v` front/vertical cone (`dot >= 0.05 || dist <= 1.6`, `dy ∈ [-1.5, 3.2]`): deals `30 dmg`, applies strong upward + forward knockback (`normalize(forward * 0.55 + up * 0.85) * 32`), emits `MELEE_STRIKE` (`kind: 'uppercut'`), enters `RESOLVING`.
- **`poke` (Diplomatic Poke):**
  - Finds nearest other alive unit within `2.6v` in front (`dot >= 0.15`): deals `0 dmg` (no `UNIT_DAMAGED` event), applies `normalize(forward + up * 0.25) * 16` velocity, sets `grounded = false`, `settled = false`, `fallStartY = target.pos.y`, emits `MELEE_STRIKE` (`kind: 'poke'`), enters `RESOLVING`.
- **`battle_axe` (Nordic Battle Axe):**
  - Consumes 1 ammo. Finds nearest other alive unit within `2.7v` in front (`dot >= 0.1`): computes `dmg = Math.max(1, Math.floor(target.hp / 2))`, applies `applyDirectDamage(target, dmg, active.teamIndex, 'battle_axe')` + `12` knockback (`normalize(forward + up * 0.3) * 12`), emits `MELEE_STRIKE` (`kind: 'battle_axe'`), enters `RESOLVING`.

#### Napalm Strike (`fireNapalmStrike(target, sweepYaw)`)
- Shares the exact placement & validation flow of `fireAirstrike()`, consuming 1 `napalm_strike` ammo.
- Spawns 5 airborne `isNapalmCanister` projectiles spaced along `sweepYaw` at `y = grid.sizeY - 2` with `windFactor = 0.75`.
- Each canister shatters on terrain/unit impact via `HazardSystem.spawnFireBurst(hitPos, 6, ownerTeamIndex, rng)` + a small `2.0v` (`12 dmg`, `10` knockback) impact pop.

#### `RESOLVING` Phase Integration
- `stepResolving(dt)` steps `this.hazards.step(...)` alongside projectiles, mines, and crates.
- `allCalm` requires `!this.hazards.hasActiveHazards()` in addition to no projectiles, no triggered mines, and all units settled (guarded by `RESOLVING_SAFETY_TIMEOUT = 15.0s`, which explicitly calls `this.hazards.clear()` alongside clearing `this.projectiles`).
- Expose `readonly fireEmbers: readonly FireEmberState[]` and `readonly gasClouds: readonly GasCloudState[]` getters on `MatchEngine` for `EffectsRenderer` and `HybridCamera`.

#### New `SimEvent` Variants
```ts
| { type: 'SMG_TRACE'; from: Vec3; to: Vec3 }
| { type: 'MELEE_STRIKE'; kind: 'uppercut' | 'poke' | 'battle_axe'; unitId: string; pos: Vec3; dir: Vec3; hitUnitId?: string }
| { type: 'FIRE_SHATTER'; pos: Vec3; count: number }
| { type: 'GAS_RELEASE'; pos: Vec3; radius: number }
| { type: 'FIRE_TICK'; unitId: string; pos: Vec3; amount: number }
| { type: 'POISON_TICK'; unitId: string; pos: Vec3; amount: number }
| { type: 'STICKY_ATTACH'; pos: Vec3 }
```

---

## 4. Rendering, Audio, Fog of War, UI & AI

### 4.1 `EffectsRenderer.ts` & `CountryballMesh.ts`
- **Projectiles:** Distinct low-poly 3D meshes for `molotov` (amber bottle + flaming rag wick), `napalm_strike` (orange-striped incendiary canister), `mustard_gas` (olive-green bio-canister with hazard band), and `sticky_clay` (squishy crimson putty lump with blinking LED fuse).
- **Fire Embers (Zero Dynamic Point Lights):** Pooled shared emissive orange/yellow spheres + flickering upward flame sprites in `EffectsRenderer` (capped at `36`, zero `THREE.PointLight`s), hidden when `!fog.isPointVisible(viewerTeam, ember.pos)`.
- **Gas Clouds:** Soft translucent toxic-green clustered spheres pulsing gently over `3.2s` lifetime, gated by `fog.isPointVisible(viewerTeam, cloud.pos)`.
- **Melee & SMG VFX:**
  - `SMG_TRACE`: quick golden-white tracer line (`0.09s` fade) + muzzle spark.
  - `MELEE_STRIKE`: flaming upward vortex ring (`uppercut`), cheeky white cartoon finger/prod pop (`poke`), metallic silver-red cleave arc (`battle_axe`).
- **Napalm Strike Preview:** `setAirstrikePreview(..., isNapalm?: boolean)` tints the 5-bomb placement corridor fiery orange (`#f97316`) when `napalm_strike` is selected.
- **Poisoned Countryballs (`CountryballMesh.ts`):** When `unit.poisoned && unit.alive`, subtly blend a sickly green emissive tint onto the countryball body and pulse a small green toxic halo/dot above or around the ball (using shared disposable material/geometry, hidden in FPS first-person self-view).
- **Camera Tracking (`HybridCamera.ts`):** During `RESOLVING`, if no projectiles remain but `engine.hazards.getFocusCentroid()` is non-null (and fog-visible), track the hazard centroid smoothly.

### 4.2 `SoundEngine.ts`
Synthesized Web Audio effects (pure oscillators + filtered noise, zero external audio assets):
- `SMG_TRACE` → crisp punchy rapid chatter pop.
- `FIRE_SHATTER` → glass-clink high noise burst + low whoosh ignition.
- `GAS_RELEASE` → bandpass-filtered hissing release.
- `STICKY_ATTACH` → wet pitch-dropping squelch thud.
- `MELEE_STRIKE`:
  - `uppercut` → rising fiery whoosh + punch crack.
  - `poke` → comical light boop/squeak.
  - `battle_axe` → deep metallic clang/cleave.
- `POISON_TICK` → bubbling low-pass bloop.

### 4.3 `main.ts` Integration
- Add `'napalm_strike'` to `isTabletopForcedWeapon()`, `getPlacementMode()`, and the `fireHeld` exclusion list in `buildHumanTickInput()` (alongside `'airstrike'` and `'teleport'`). Short left-click fires `engine.fireNapalmStrike(hit.point, airstrikeSweepYaw)` and `[R]` rotates sweep.
- Route CPU `cmd.triggerAirstrike` with `weaponId?: 'airstrike' | 'napalm_strike'` to `engine.fireNapalmStrike()` when `weaponId === 'napalm_strike'`.
- Gate all 7 new `SimEvent` types inside `isSimEventVisuallyRevealed(ev, viewerTeam)` so Fog of War never leaks unseen enemies via poison ticks, fire ticks, gas clouds, or off-screen tracers.

### 4.4 `MatchHud.ts` & `style.css`
- Update `.arsenal-drawer` with `max-height: calc(100vh - 140px); overflow-y: auto;` so all 26 weapons fit comfortably on laptop/720p screens without clipping.
- Display a subtle green biohazard/poison badge (`☠`) next to poisoned unit HP in the active unit HUD bar when the active unit is poisoned.

### 4.5 `CpuPlanner.ts`
- Extend `CpuCommand.triggerAirstrike` with `weaponId?: 'airstrike' | 'napalm_strike'`.
- When `engine.activeTool?.kind === 'smg'` is active during `ACTING`, early-return a steady-aim recoil-tracking command so the CPU finishes its 10-round burst cleanly without re-entering thinking.
- Teach `CpuPlanner` to evaluate the 8 new Wave 1 weapons safely:
  - Adjacent enemy (`dist <= 2.7v`): prefer `battle_axe` if enemy `hp >= 65`, `poke` if enemy is perched near a drop-off/water, or `uppercut` for high vertical knockback.
  - Clear mid-range line-of-sight (`dist <= 45v`): consider `smg` when bazooka/shotgun are blocked or low-clearance.
  - Medium parabolic arcs (`dist >= 12v`, safely away from self!): score `molotov`, `mustard_gas`, and `sticky_clay` (never throw fire/gas at point-blank `< 9v` into self).
  - Clustered visible enemies (`>= 2` targets): consider `napalm_strike` alongside `airstrike`.

---

## 5. Testing & Verification Plan

1. **New Unit Tests (`tests/sim/wave1-weapons.test.ts`):**
   - `HazardSystem`: ember cap (`<= 36`), single-scorch-per-cell `CHARRED` conversion (preserving `BEDROCK`), water extinguishment, ember burn cooldown + damage, gas cloud single-application poison, `TURN_END` poison tick (`-5 HP`, strictly floors at `1 HP`), Health Crate poison cure.
   - `Submachine Gun`: fires all 10 rounds even when `turnTimer` starts at `0.2s`, pauses timer during burst, applies recoil & hitscan damage, transitions to `RESOLVING`.
   - `Dragon Uppercut`: carves overhead clearance without breaking `y = 0` bedrock, deals `30 dmg` + upward knockback, attacker takes no self-fall-damage on flat ground.
   - `Diplomatic Poke`: deals `0 dmg` and shoves adjacent target horizontally off a ledge.
   - `Nordic Battle Axe`: halves target HP (`100 → 50`, `51 → 26`, `1 → 0`) and consumes ammo.
   - `Molotov Cocktail` & `Napalm Strike`: spawn burning embers on impact, respect wind drift on Napalm, scorch surface terrain to `CHARRED`, and hold `RESOLVING` until extinguished.
   - `Mustard Canister`: bounces with fuse, emits `GAS_RELEASE`, poisons caught units, ticks `-5 HP` at `TURN_END`, cured by Health Crate.
   - `Sticky Clay`: sticks to vertical wall / overhang (`stuck = true`), unsticks and falls when `stuckVoxel` is destroyed, detonates on fuse expiry with `5.0v` crater.
2. **Existing Test Updates:**
   - Update weapon count assertions (`18 → 26`) in `tests/sim/roster-weapons.test.ts` and `tests/ui/ui-overlays.test.ts`.
   - Update `tests/sim/cpu-planner.test.ts` & `tests/render/effects-renderer.test.ts` & `tests/audio/sound-engine.test.ts` to cover new weapons, VFX disposal, and audio handlers.
3. **Full Verification Gate:**
   - `npm test` (all test files passing under default timeout).
   - `npm run build` (`tsc --noEmit && vite build`, zero errors).
   - Live browser verification via `browser` subagent (`Model: "flash"`): open match, open `[Tab]` Arsenal drawer showing all 26 weapons (including renamed **Potassium Cluster** & **Sacred Choir Orb** and all 8 new weapons), select & fire Wave 1 weapons (`Molotov Cocktail`, `Submachine Gun`, `Napalm Strike` preview), verify zero console/WebGL errors, and inspect screenshot.
