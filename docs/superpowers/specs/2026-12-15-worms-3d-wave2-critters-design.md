# Worms 3D Arsenal Port — Wave 2 Design Spec (Walking & Flying Critters)

**Date:** 2026-12-15  
**Branch:** `feat/countryball-warfare`  
**Scope:** Wave 2 of 4 — Autonomous ground-hopping, enemy-seeking, and player-steerable flying critters, expanding the arsenal from **26 → 31 weapons**.

---

## 1. Goals & Non-Goals

### Goals
1. Expand the arsenal from **26 → 31 weapons** by porting 5 iconic Worms 3D critter weapons with original Polandball / CountryBall-flavored names: **Woolly Ram** (*Sheep*), **Winged Hussar** (*Super Sheep*), **Babushka Walker** (*Old Woman*), **Bison Stampede** (*Mad Cows*), and **Carrier Falcon** (*Homing Pigeon*).
2. Introduce a clean, pure-TypeScript **`CritterSystem`** (`src/sim/game/CritterSystem.ts`) mirroring Wave 1's `HazardSystem` so ground traversal, staggered multi-critter spawns, 3D player-steered flight, and obstacle-clearing arched homing stay modular and independently unit-testable.
3. Deliver classic Worms 3D live player control for **Woolly Ram** (`[Space]` remote detonation) and **Winged Hussar** (`[Space]` unfold wings → `[WASD/Arrows]` 3D flight steering → `[Space]` detonate) with a non-destructive behind-the-Hussar Chase Cam and live `16v` Fog-of-War scouting.
4. Maintain all core invariants:
   - `src/sim/` remains 100% pure TypeScript (zero `three`, DOM, or Web Audio imports) and deterministic (`FIXED_DT = 1/60s`, seeded `Rng`, zero `Math.random()`).
   - Zero Pointer Lock in live matches (`appMode === 'match'`).
   - Zero-spoiler Fog-of-War gating on all new `SimEvent`s, rendered critters, and camera focus.
   - Strict GPU `.dispose()` cleanup on all new 3D critter meshes and transient VFX.

### Non-Goals (Deferred to Waves 3–4)
- **Wave 3:** Construction & tactical buffs (*Steel Bridge / Girder*, *Glide Chute / Parachute*, *Permafrost Shell / Freeze*, *Lunar Boots / Low Gravity*, *Overcharge / Double Damage*).
- **Wave 4:** Cataclysmic & super weapons (*Marble Obelisk / Concrete Donkey*, *Tectonic Tremor / Earthquake*, *Fallout Surge / Nuclear Test*, *Meteor Barrage*, plus backlog `TASK-1` Orbital Laser and `TASK-2` 500KG Bomb).

---

## 2. Weapon Roster & Categories (26 → 31 Weapons)

| `WeaponId` | Worms 3D Equivalent | Display Name | `shortName` | Category | Initial Ammo | Crate Pool | Key Stats & Behavior |
|---|---|---|---|---|---|---|---|
| `ram` | Sheep | **Woolly Ram** | `RAM` | `explosives` | `2` | Yes | Ground hopper (`speed = 9.0 v/s`, hops every `0.55s` with `vel.y = 9.5`, climbs 1-voxel steps, reverses yaw on steep walls with `0.18s` bounce cooldown). Player-controlled in `ACTING`: press `[Space]` (`age >= 0.25s`, rising edge) to remote-detonate, or auto-detonates on `8.0s` fuse (`R = 6.5v`, `75 maxDamage`, `34` knockback). Drowns cleanly in water. |
| `hussar` | Super Sheep | **Winged Hussar** | `HSR` | `explosives` | `1` | Yes | Launches hopping like Woolly Ram (`8.0s` ground fuse). Press `[Space]` (`age >= 0.25s`, rising edge) to unfold feathered Polish Hussar wings (`flying = true`, `7.0s` flight fuel, `18.0 v/s` flight speed, live `16v` Fog-of-War scouting, automatic Chase Cam). Steer yaw (`[A/D]`/`Left/Right`) and pitch (`[W/S]`/`Up/Down`, clamped `±72°`). Detonates on terrain contact, unit hit, rising-edge `[Space]` (`flightAge >= 0.25s`), or fuel expiry (`R = 7.0v`, `80 maxDamage`, `36` knockback). Drowns if steered into water. |
| `babushka` | Old Woman | **Babushka Walker** | `BAB` | `explosives` | `2` | Yes | Fire-and-forget slow walker (`speed = 4.5 v/s`, subtle shuffle bob, climbs 1-voxel steps, turns around at steep walls). Enters `RESOLVING` immediately; detonates on enemy contact (`age >= 0.45s` owner grace, `contactRadius = 1.65v`) or `5.5s` fuse (`R = 6.0v`, `70 maxDamage`, `32` knockback). |
| `bison` | Mad Cows | **Bison Stampede** | `BSN` | `explosives` | `1` | Yes | Fire-and-forget wave of **3 charging bison** staggered at `0s`, `0.55s`, `1.10s` (`speed = 11.5 v/s`, light charging hops `vel.y = 6.5`). Each bison detonates on enemy contact (`age >= 0.45s` owner grace), steep wall collision (does not bounce — rams straight into walls!), or `6.0s` fuse (`R = 4.5v`, `45 maxDamage`, `24` knockback each). Pending spawns cancel if thrower dies mid-wave. |
| `falcon` | Homing Pigeon | **Carrier Falcon** | `FLC` | `artillery` | `2` | Yes | Uses unified Homing target-lock beacon (left-click visible terrain/unit → press `[Space]`, `chargeable: false`). Pressing `[Space]` without a locked target does nothing (no ammo spent). Launches upward, climbs over terrain hills/cliffs maintaining `+8v` clearance above local surface (`max(targetY + 8, localSurfaceY + 8)`), then swoops down onto the locked target (`speed = 18.0 v/s`, `10.0s` max flight fuse, `R = 5.0v`, `55 maxDamage`, `26` knockback). |

### Category Layout (`WEAPON_CATEGORIES`, 31 Total)
- **Artillery (6):** `bazooka`, `mortar`, `homing`, `falcon`, `airstrike`, `napalm_strike`
- **Explosives & Chaos (14):** `grenade`, `cluster`, `banana`, `holy_grenade`, `poland_rocket`, `molotov`, `mustard_gas`, `sticky_clay`, `ram`, `hussar`, `babushka`, `bison`, `dynamite`, `mine`
- **Precision & Melee (7):** `shotgun`, `sniper`, `smg`, `bat`, `uppercut`, `poke`, `battle_axe`
- **Digging & Mobility (4):** `blowtorch`, `drill`, `jetpack`, `teleport`

`CRATE_WEAPON_POOL` expands from `20 → 25` finite-ammo weapons (adding `ram`, `hussar`, `babushka`, `bison`, `falcon`).

---

## 3. Architecture & Simulation Design

### 3.1 New Pure-TS Module: `src/sim/game/CritterSystem.ts`

#### Data Types (exported in `src/sim/game/Types.ts`)
```ts
export type CritterKind = 'ram' | 'hussar' | 'babushka' | 'bison' | 'falcon';

export interface CritterState {
  id: string;
  kind: CritterKind;
  ownerId: string;
  ownerTeamIndex: number;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
  age: number;
  fuse: number;
  grounded: boolean;
  flying: boolean;
  flightAge: number;
  hopCooldown: number;
  wallBounceCooldown: number;
  blastRadius: number;
  maxDamage: number;
  knockbackStrength: number;
  targetPos?: Vec3; // Carrier Falcon locked target
  falconPhase?: 'climb' | 'cruise' | 'dive';
}
```

Add `ActiveToolState` variant in `src/sim/game/Types.ts`:
```ts
| {
    kind: 'critter_control';
    critterId: string;
    critterKind: 'ram' | 'hussar';
  }
```

Add 3 new `SimEvent` variants in `src/sim/game/Types.ts`:
```ts
| { type: 'CRITTER_HOP'; kind: CritterKind; pos: Vec3 }
| { type: 'CRITTER_WING_DEPLOY'; critterId: string; pos: Vec3 }
| { type: 'CRITTER_LAUNCH'; kind: CritterKind; pos: Vec3 }
```

#### `CritterSystem` Constants & Methods
- **Constants:**
  - `CRITTER_RADIUS = 0.85`, `CRITTER_GRAVITY = 30`, `CRITTER_OWNER_GRACE = 0.45`, `CRITTER_ACTION_GRACE = 0.25`, `CRITTER_WALL_COOLDOWN = 0.18`.
  - `RAM_SPEED = 9.0`, `RAM_HOP_VY = 9.5`, `RAM_HOP_INTERVAL = 0.55`, `RAM_FUSE = 8.0`.
  - `HUSSAR_FLIGHT_SPEED = 18.0`, `HUSSAR_FLIGHT_FUEL = 7.0`, `HUSSAR_MAX_PITCH = (72 * Math.PI) / 180`.
  - `BABUSHKA_SPEED = 4.5`, `BABUSHKA_FUSE = 5.5`.
  - `BISON_COUNT = 3`, `BISON_STAGGER = 0.55`, `BISON_SPEED = 11.5`, `BISON_HOP_VY = 6.5`, `BISON_FUSE = 6.0`.
  - `FALCON_SPEED = 18.0`, `FALCON_CLEARANCE = 8.0`, `FALCON_TURN_RATE = 4.2`, `FALCON_FUSE = 10.0`, `FALCON_PROXIMITY = 1.5`.
  - `CRITTER_FOG_RADIUS = 12`, `HUSSAR_FLYING_FOG_RADIUS = 16`.
- **`spawnCritter(kind, owner, spawnPos, yaw, targetPos?): CritterState`**
  - Computes safe spawn point `1.4v` forward along `yaw` if unobstructed (falling back to `owner.pos` if a wall is immediately in front).
  - For `'bison'`, immediately spawns Bison #1 and queues 2 `PendingCritterSpawn` entries (`delay = 0.55s`, `1.10s`) referencing `ownerId`, `ownerTeamIndex`, snapshot `origin`, and `yaw`.
- **`applyControlInput(critterId, aimDeltaYaw, aimDeltaPitch, firePressed, callbacks): boolean`**
  - Handles live control for `'ram'` and `'hussar'`:
    - If `critter.kind === 'ram'`: if `firePressed && critter.age >= CRITTER_ACTION_GRACE`, detonate immediately and return `true`.
    - If `critter.kind === 'hussar'`:
      - While `!critter.flying`: if `firePressed && critter.age >= CRITTER_ACTION_GRACE`, set `critter.flying = true`, `critter.flightAge = 0`, `critter.fuse = HUSSAR_FLIGHT_FUEL`, `critter.pitch = 0.25`, boost `vel` along `(yaw, pitch) * HUSSAR_FLIGHT_SPEED`, emit `CRITTER_WING_DEPLOY`.
      - While `critter.flying`: apply `critter.yaw = wrapAngle(critter.yaw + aimDeltaYaw)` and `critter.pitch = clamp(critter.pitch + aimDeltaPitch, -HUSSAR_MAX_PITCH, HUSSAR_MAX_PITCH)`. If `firePressed && critter.flightAge >= CRITTER_ACTION_GRACE`, detonate immediately and return `true`.
- **`step(dt, grid, units, mines, waterLevel, callbacks): void`**
  - **Pending Bison Spawns:** Decrement delays; if owner unit is still alive, spawn next Bison (if owner died, drop remaining pending spawns cleanly!).
  - **Ground Walkers (`ram`, ground `hussar`, `babushka`, `bison`):**
    - Apply gravity (`CRITTER_GRAVITY`), horizontal forward motion (`sin(yaw) * speed`, `cos(yaw) * speed`), 1-voxel step-up when hitting a 1-voxel ledge, and wall check when blocked by a 2+ voxel wall:
      - `bison`: detonate immediately on steep wall collision!
      - `ram` / ground `hussar` / `babushka`: if `wallBounceCooldown <= 0`, reverse heading (`yaw = wrapAngle(yaw + Math.PI)`), set `wallBounceCooldown = 0.18s`.
    - Periodic hops when grounded (`ram`/`hussar` `vel.y = 9.5`, `bison` `vel.y = 6.5`, emitting `CRITTER_HOP`).
    - Enemy contact check (`babushka`, `bison`): for any alive unit (`u.id !== ownerId || critter.age >= CRITTER_OWNER_GRACE`) within `1.65v`, detonate immediately!
    - Armed mine trigger: any critter passing within `1.4v` of an armed untriggered mine triggers it!
    - Water check (`pos.y <= waterLevel + 0.15` or out of board): drown cleanly (`onDrown`), remove critter (no explosion).
    - Fuse expiry (`fuse <= 0`): detonate!
  - **Flying `Winged Hussar` (`flying === true`):**
    - Advance `flightAge += dt`, `fuse -= dt`.
    - Soft-clamp flying altitude to `y <= grid.sizeY + 10` (clamping upward pitch to `<= 0` when at ceiling so it never escapes the skybox).
    - Move along `getAimDirection(yaw, pitch) * HUSSAR_FLIGHT_SPEED` with swept raycast collision check (`raycastVoxels` + `raycastUnits` ignoring `ownerId` for `age < CRITTER_OWNER_GRACE`).
    - Horizontal out-of-board (`x/z` outside `[-6..sizeX+6]`) or water (`y <= waterLevel + 0.15`) → drown cleanly (no explosion).
    - Terrain hit, unit hit, or `fuse <= 0` → detonate (`R = 7.0v`, `80 maxDamage`, `36` knockback)!
  - **Arched `Carrier Falcon` (`kind === 'falcon'`):**
    - Three smooth phases toward `targetPos`:
      1. `'climb'`: rises steeply (`pitch ≈ +60°`) until `pos.y >= Math.max(startY + 8, localSurfaceY + FALCON_CLEARANCE)`.
      2. `'cruise'`: flies horizontally toward `targetPos` while probing `grid.getSurfaceY` at **3 lookahead distances (`+3v`, `+7v`, `+12v`)** ahead along the horizontal heading and maintaining `desiredY = Math.max(targetPos.y + FALCON_CLEARANCE, maxAheadSurfaceY + FALCON_CLEARANCE)` so it climbs smoothly *before* sheer cliffs, transitioning to `'dive'` once horizontal distance `<= 10v`.
      3. `'dive'`: steers sharply toward `targetPos` (`FALCON_TURN_RATE * 1.6`), detonating on proximity (`<= 1.5v`), terrain impact (swept `raycastVoxels`), unit hit, or `fuse <= 0`.
- **`hasActiveCritters(): boolean`** → `this.critters.length > 0 || this.pendingSpawns.length > 0`.
- **`getCritterById(id: string): CritterState | null`**
- **`getFocusPoint(): Vec3 | null`** → returns active controlled critter pos or first active critter pos.
- **`clear(): void`** → clears both `critters` and `pendingSpawns`.

### 3.2 `MatchEngine.ts` & `FogOfWar.ts` Integration
- **`FogOfWar.update(units, projectiles, waterLevel, dt, critters = [])`:**
  - Stamp `critter.kind === 'hussar' && critter.flying ? HUSSAR_FLYING_FOG_RADIUS (16) : CRITTER_FOG_RADIUS (12)` around every active critter for `critter.ownerTeamIndex` so friendly critters scout Fog of War live and share vision with allies!
- **`MatchEngine.ts`:**
  - Add `private readonly critters = new CritterSystem();`, getters `get activeCritters(): readonly CritterState[]`, `getControlledCritter(): CritterState | null`, `getCritterFocusPoint(): Vec3 | null`.
  - Allow `setHomingTarget(pos)` for BOTH `'homing'` and `'falcon'`.
  - Launching `'ram'` or `'hussar'` consumes 1 ammo, spawns the critter, sets `this.activeTool = { kind: 'critter_control', critterId: critter.id, critterKind: kind }`, emits `WEAPON_FIRED` + `CRITTER_LAUNCH`, and pauses `this.turnTimer` while `activeTool.kind === 'critter_control'`.
  - Inside `stepActiveTool()` (`case 'critter_control':`):
    - Lock thrower movement (`stepAllUnits({ x: 0, z: 0 }, false, dt)`), step mines/crates/hazards.
    - Pass `firePressed = input.fireHeld && !this.prevFireHeld`, `input.aimDeltaYaw`, `input.aimDeltaPitch` to `this.critters.applyControlInput(...)`.
    - Step `this.critters.step(dt, ...)` (so the controlled Ram/Hussar hops/flies live!).
    - As soon as `getCritterById(tool.critterId) === null` (detonated or drowned) or thrower died: clear `this.activeTool = null` and call `this.enterResolving()`.
  - Launching `'babushka'`, `'bison'`, or `'falcon'` (only if `this.homingTarget !== null`!) consumes 1 ammo, spawns critter(s), clears `homingTarget` for `'falcon'`, emits `WEAPON_FIRED` + `CRITTER_LAUNCH`, and immediately calls `this.enterResolving()`.
  - In `stepResolving(dt)`: step `this.critters.step(...)`, include `!this.critters.hasActiveCritters()` in `allCalm`, and call `this.critters.clear()` inside `forceSettleResolving()` on `RESOLVING_SAFETY_TIMEOUT`.
  - Pass `this.critters.critters` into every `this.fog.update(...)` call!

### 3.3 `CpuPlanner.ts` Integration
- **Live Critter Control (`engine.activeTool?.kind === 'critter_control'`):**
  - If controlling `'ram'`: check live distance from the Ram to all visible enemies & allies; press `fireHeld: true` (rising edge) once `critter.age >= 0.3` and nearest visible enemy is within `3.8v` (and no ally is closer than `4.5v`).
  - If controlling `'hussar'`:
    - While `!critter.flying`: once `critter.age >= 0.4`, press `fireHeld: true` to unfold wings!
    - While `critter.flying`: steer smoothly toward the target visible enemy's `(yaw, pitch)` using `aimDeltaYaw` & `aimDeltaPitch`, and press `fireHeld: true` if within `3.2v` of a visible enemy (away from allies).
- **Candidate Generation (ammo-gated, Fog-of-War compliant):**
  - **`falcon`:** Strongly favored when target visible enemy is **behind a wall or ridge** (blocked straight-line LOS!) and has open sky overhead — locks `homingTarget` and fires!
  - **`ram` / `babushka` / `bison`:** Evaluated for ground-walkable lines (`dist ∈ [8..38v]`, checking ground continuity along forward ray so CPU doesn't walk them straight into immediate water!).
  - **`hussar`:** Evaluated against high-value visible enemies (`dist >= 14v`) with open sky above the attacker.

### 3.4 Rendering, Camera, Audio, HUD & `main.ts`
- **`EffectsRenderer.ts`:**
  - Add `critterGroup` (`name = 'critters'`) rendering distinct stylized low-poly 3D models synced from `engine.activeCritters` (fog-gated by `viewerTeam === null || engine.fog.isPointVisible(viewerTeam, c.pos)`):
    - **Woolly Ram:** Fluffy white body spheres, charcoal face, curved gold horns, bouncing legs.
    - **Winged Hussar:** White ram/ball body with crimson Polish cape & twin animated feathered Hussar wings that spread wide and flap when `flying === true`!
    - **Babushka Walker:** Stylized scarfed babushka sphere with bright floral kerchief & cane, waddling side-to-side.
    - **Bison Stampede:** Bulky dark-brown horned bison charging with dust puff trail.
    - **Carrier Falcon:** Sleek golden-brown falcon with flapping swept wings & red ribbon.
  - Handle `CRITTER_HOP`, `CRITTER_WING_DEPLOY` (burst of white-and-gold feathers!), and `CRITTER_LAUNCH` transient VFX; dispose all geometries/materials in `dispose()`.
  - Extend `setHomingBeacon` to render for both `'homing'` and `'falcon'`.
- **`HybridCamera.ts`:**
  - Check `const controlled = engine.getControlledCritter()` **before** the `fps` / `behind` / `tabletop` branches in `HybridCamera.update()` so launching a Woolly Ram or Winged Hussar from FPS/Behind/Orbited Tabletop always follows the critter seamlessly without mutating `this.mode`:
    - If `controlled.kind === 'hussar' && controlled.flying` and `(viewerTeam === null || controlled.ownerTeamIndex === viewerTeam)`: smoothly position behind-the-Hussar Chase Cam `9.0v` behind and `3.5v` above flight heading with `raycastVoxels` terrain pull-in (so it never clips inside cliffs), looking `10v` ahead of the Hussar.
    - Else (ground controlled Ram/Hussar or fog-visible enemy critter): smoothly track `controlled.pos` via orbit transform (`activeUnitOpacity = 1.0, hideActiveIndicators = false, fpsActive = false`).
  - During `RESOLVING`: if `projectiles.length === 0`, prioritize `engine.getCritterFocusPoint()` (fog-gated) before `engine.getHazardFocusPoint()`.
- **`SoundEngine.ts`:**
  - Synthesize procedural SFX for `CRITTER_HOP` (light sheep bleat / hoof thump), `CRITTER_WING_DEPLOY` (heroic brassy chord + wing whoosh), and `CRITTER_LAUNCH` (kind-specific: ram baa, babushka mutter, bison snort/moo, falcon screech).
- **`MatchHud.ts` & `main.ts`:**
  - `main.ts`:
    - When `activeEngine.activeTool?.kind === 'critter_control'`, map right-handed steering explicitly: `KeyA / ArrowLeft -> +2.4 rad/s` (turn LEFT), `KeyD / ArrowRight -> -2.4 rad/s` (turn RIGHT), `KeyW / ArrowUp -> +1.9 rad/s` (climb UP), `KeyS / ArrowDown -> -1.9 rad/s` (dive DOWN), locking `moveX = moveZ = 0`, `jump = false`.
    - Add `'falcon'` to `getPlacementMode()` (`'homing'` placement mode), `setHomingBeacon` (including scanning `engine.activeCritters.find((c) => c.kind === 'falcon' && c.targetPos)` during `RESOLVING`!), and `MatchHud` lock banner (`CARRIER FALCON · Left-click target to lock · [Space] launch`).
    - Gate `CRITTER_HOP`, `CRITTER_WING_DEPLOY`, and `CRITTER_LAUNCH` in `isSimEventVisuallyRevealed()`.
  - `MatchHud.ts`: Show live control prompt banner while `engine.activeTool?.kind === 'critter_control'` (`WOOLLY RAM · [Space] Detonate`, `WINGED HUSSAR · [Space] Unfold Wings`, or `WINGED HUSSAR · [WASD/Arrows] Steer · [Space] Detonate`).

---

## 4. Testing & Verification Plan

1. **New Pure-Sim Unit Tests (`tests/sim/critter-system.test.ts` & `tests/sim/wave2-critters.test.ts`):**
   - `CritterSystem`: 1-voxel step-up, wall reversal with `0.18s` cooldown (`ram`/`babushka`), wall-impact detonation (`bison`), owner `0.45s` grace period, `[Space]` `0.25s` arming grace + rising-edge guard, water drowning (no explosion), armed mine triggering, staggered 3-bison spawning + cancel on owner death, Winged Hussar 3D steering + fuel expiry, Carrier Falcon terrain-cresting climb → cruise → dive.
   - `MatchEngine` integration: `activeTool.kind === 'critter_control'` pauses `turnTimer`, live `FogOfWar` `16v` scouting for flying Hussar (`12v` for ground/falcon), `RESOLVING` waits for `hasActiveCritters()`, `RESOLVING_SAFETY_TIMEOUT` clears critters, Falcon requires `homingTarget` (doesn't waste ammo unlocked).
   - `CpuPlanner` integration: CPU unfolds & steers Winged Hussar toward visible enemy, remote-detonates Woolly Ram near target, selects Carrier Falcon over blocking cliffs.
2. **Render, Camera, Audio & UI Tests:**
   - Update weapon count assertions (`26 → 31`, crate pool `20 → 25`) in `tests/sim/roster-weapons.test.ts`, `tests/sim/expanded-weapons.test.ts`, and `tests/ui/ui-overlays.test.ts`.
   - Extend `tests/render/effects-renderer.test.ts` (all 5 critter meshes, fog gating, feather burst VFX, `.dispose()`), `tests/render/hybrid-camera.test.ts` (Hussar chase cam + non-destructive mode restoration), and `tests/audio/sound-engine.test.ts` (all 3 critter SFX events).
3. **Full Verification Gate:**
   - `npm test && npm run build` (all test files passing, 0 TypeScript/Vite errors).
   - Live browser verification (`browser` subagent, `Model: "flash"`): verify `ARSENAL (31)` drawer with all 5 new critters (`Woolly Ram`, `Winged Hussar`, `Babushka Walker`, `Bison Stampede`, `Carrier Falcon`), launch **Winged Hussar** → unfold wings → live Chase Cam + control banner, verify zero console/WebGL errors, and inspect host-verified screenshot.
