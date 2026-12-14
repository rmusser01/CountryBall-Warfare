# CountryBall Warfare — Sub-Project 1 Design Spec: Bigger Maps, Tunneling & 18-Weapon Arsenal

**Date:** 2026-12-14  
**Scope:** Sub-Project 1 of 2 (sets up dynamic multi-size voxel worlds, underground tunneling/digging mechanics, and an expanded 18-weapon Worms 3D × `/r/polandball` arsenal; Sub-Project 2 will build the Interactive 3D Voxel Level Editor on top of this map format).  
**Base Branch / Worktree:** `feat/countryball-warfare` (`/Users/macbook-dev/Documents/GitHub/CountryBall-Warfare/.worktrees/countryball-warfare`)

---

## 1. Architecture Overview & Global Constraints

All existing architectural invariants remain strictly enforced:
- `src/sim/` MUST NOT import `three`, `window`, `document`, or Web Audio APIs.
- Fixed simulation timestep: `FIXED_DT = 1 / 60` seconds; frame delta clamped to `<= 0.1s`.
- No Pointer Lock anywhere; all HUD/drawer buttons `.blur()` immediately on click; `'Tab'` added to `GAME_PREVENT_DEFAULT_CODES`.
- Strict GPU resource hygiene: dispose old chunk `BufferGeometry`s, tabletop frame/ocean geometries & materials, and Fog `DataTexture` whenever map dimensions change.
- Authentic `/r/polandball` canon preserved across all new weapons and animations.

---

## 2. Bigger Maps & Dynamic World Scaling

### Selectable Map Size Presets
```ts
export type MapSizeId = 'small' | 'medium' | 'large';

export const MAP_SIZE_PRESETS: Record<MapSizeId, {
  id: MapSizeId;
  label: string;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  initialWaterLevel: number;
  fogVisionScale: number;
  maxOrbitDistance: number;
  setupOrbitDistance: number;
}> = {
  small:  { id: 'small',  label: 'Small (128)',  sizeX: 128, sizeY: 64, sizeZ: 128, initialWaterLevel: 6.0, fogVisionScale: 1.00, maxOrbitDistance: 135, setupOrbitDistance: 92  },
  medium: { id: 'medium', label: 'Medium (192)', sizeX: 192, sizeY: 72, sizeZ: 192, initialWaterLevel: 7.0, fogVisionScale: 1.15, maxOrbitDistance: 195, setupOrbitDistance: 132 },
  large:  { id: 'large',  label: 'Large (256)',  sizeX: 256, sizeY: 80, sizeZ: 256, initialWaterLevel: 8.0, fogVisionScale: 1.30, maxOrbitDistance: 260, setupOrbitDistance: 175 },
};
```
- `MatchConfig` gains optional `mapSize?: MapSizeId` (defaulting to `'small'` when omitted in existing headless unit tests for 100% backward compatibility, while `SetupOverlay` defaults to `'medium'`).

### Dynamic Dimension Propagation
- **`VoxelGrid(sizeX = 128, sizeY = 64, sizeZ = 128)`:** Stores flat `Uint8Array(sizeX * sizeY * sizeZ)` indexed by `(y * sizeZ + z) * sizeX + x`, with `chunksX = sizeX / 16`, `chunksZ = sizeZ / 16` (`64 / 144 / 256` chunks). `y >= sizeY` always returns `AIR`; `y < 0` returns `BEDROCK`; `y = 0` is unbreakable `BEDROCK`.
- **`IslandGenerator`:** Accepts `waterLevel` (`6.0 / 7.0 / 8.0`, defaulting to `6.0`) via `generateIsland(grid, { seed, preset, biome, waterLevel })` and reads `grid.sizeX / sizeY / sizeZ` dynamically, scaling beach/sand coastlines around `waterLevel`, island lobe count, atoll radii, mesa plateaus, border water margin (`Math.round(sizeX * 0.055)`), and peak heights (`~30 / ~42 / ~54`) with thicker underground rock layers for deep tunneling. Restricts 3D overhang noise strictly to the solid subsurface band (`y ∈ [minArchY .. topY - 3]`, skipping ~85% of voxels so Large `256×80×256` generation finishes in `< 90ms`).
- **`SpawnValidator`:** Reads `grid.sizeX / sizeY / sizeZ` dynamically (`y <= grid.sizeY - 8`, dynamic border inset) and bounds greedy farthest-point spread to a playable tactical radius (`Math.min(grid.sizeX * 0.72, 165)`) so 2-ball teams on Large maps don't spawn 220 voxels apart at opposite ocean corners.
- **`PhysicsStepper`:** `isOutOfBoard(pos, grid)` checks against `grid.sizeX` and `grid.sizeZ` (`BOARD_OUT_MARGIN = 12`).
- **`FogOfWar` & `FogTextureController`:**
  - `FogOfWar(teamCount, enabled, baseVisionRadius, sizeX = 128, sizeZ = 128)` allocates `sizeX × sizeZ` grids dynamically and applies `preset.fogVisionScale`.
  - `FogTextureController.resize(sizeX, sizeZ)` disposes the old `DataTexture`, creates a new `sizeX × sizeZ` `RedFormat` `DataTexture` (`flipY = false`, `LinearFilter`, `ClampToEdgeWrapping`), and atomically updates `uFogMap.value` and `uFogGridSize.value`.
- **`VoxelMesher`:** Tracks `(lastChunksX, lastChunksZ)`; whenever chunk grid dimensions change, clears & disposes all old chunk meshes before meshing the new grid so chunk slot indices (`cx + cz * chunksX`) never collide.
- **`DioramaScene.resizeBoard(sizeX, sizeY, sizeZ)`:** Rebuilds & disposes the wooden tabletop border rails, seabed slab, animated ocean plane + turquoise under-layer, scales `camera.far = Math.max(500, diag * 2.4)`, `scene.fog.near = diag * 1.15`, `scene.fog.far = diag * 2.25`, and scales directional sun position & shadow frustum (`halfDiag = Math.ceil(diag * 0.54)`) so shadows and clarity span the entire `256×256` board with zero clipping.
- **`HybridCamera`:** Reads `grid.sizeX / sizeY / sizeZ` dynamically for board clamping, Tabletop max zoom (`135 / 195 / 260`), and Setup preview orbit center `(sizeX * 0.5, 14 + (sizeY - 64) * 0.25, sizeZ * 0.5)` and distance (`92 / 132 / 175`).
- **Dynamic Sky Heights:** Airstrike drop height derives from `grid.sizeY + 14` (`78 / 86 / 94`) and downward preview raycast uses `grid.sizeY + 24`.

---

## 3. Tunneling, Digging & Underground Camera

### Active Tool State (`MatchEngine.ts`)
Adds a clean `activeTool` state inside `ACTING` (locks weapon switching while active; terminates cleanly on damage, mine trigger, water contact, turn timeout, or early cancel):
```ts
export type ActiveToolState =
  | { kind: 'blowtorch'; timeLeft: number; distSinceCarve: number; burnCooldowns: Record<string, number> }
  | { kind: 'drill'; timeLeft: number; distSinceCarve: number }
  | { kind: 'jetpack'; fuel: number; maxFuel: number; usedThisTurn: boolean };
```

### Blowtorch (`blowtorch`, 3 per team)
- **Activation & Cancel:** Press `[Space]` to ignite for up to `2.6s`; press `[Space]` again (edge-triggered) to stop early.
- **Tunnel Carving & Uphill/Downhill Movement:**
  - Clamps active tunnel pitch to **`[-32°, +32°]`** (`tan(32°) ≈ 0.62`, guaranteeing every carved voxel step is `<= 1` voxel tall and walkable later).
  - Drives the active countryball smoothly along the carved centerline at `6.5 v/s` (temporarily overriding gravity so uphill tunnels climb smoothly instead of stalling), carving an `R = 2.0` tunnel (`4.0` voxels wide — fits Reichtangle and Kazakhstan) every `0.75` voxels of travel (~8 carves/sec, silky 60/120 FPS).
  - Steerable mid-tunnel with `[Arrows]` / `[A/D]` or mouse drag in Behind/FPS; continuously resets `unit.fallStartY = unit.pos.y`.
  - **Open-Air Auto-Stop:** If the nozzle carves `0` voxels AND empty air extends `> 1.5` voxels below the ball's feet (breaking out of a cliff face), stops Blowtorch immediately and hands off to normal gravity/falling (`RESOLVING`).
  - **Offensive Roast:** Any alive unit within `3.0` voxels in front of the nozzle (`dot > 0.35`) takes `15` damage + light push on a `0.55s` per-unit burn cooldown (emits `UNIT_DAMAGED`).
  - **Completion:** Ends on solid ground into a `2.5s` `RETREAT` window (or `RESOLVING` if airborne/damaged).

### Pneumatic Drill (`drill`, 3 per team)
- **Activation & Cancel:** Press `[Space]` to drill straight downward for up to `2.6s`; press `[Space]` again to stop early.
- **Shaft Carving:** Carves a `4.4`-voxel-wide (`R = 2.2`) vertical shaft at `5.5 v/s` descent (every `0.75` voxels), continuously resetting `unit.fallStartY = unit.pos.y` and `unit.vel = 0` so there is zero phantom fall damage.
- **Safety Auto-Stops:** Automatically halts if reaching `BEDROCK` (`y <= 1 + UNIT_COLLISION_RADIUS`), approaching water (`pos.y <= waterLevel + 1.5`), or punching through the bottom of an arch into open air (entering `RESOLVING` to fall cleanly).
- **Completion:** Ends on solid ground into a `2.5s` `RETREAT` window.

### Underground-Safe Camera & Tabletop Roof-Cutaway
- **Helper `hasRoofOverhead(grid, pos)`:** Scans upward from `Math.floor(pos.y + 2)` to `Math.min(grid.sizeY - 1, Math.floor(pos.y + 26))`; returns `true` if any solid voxel blocks overhead.
- **FPS (`[V]`) & Behind-the-Ball (`[C]`):** Navigate directly inside carved `4`-voxel tunnels (`camera.near = 0.15`, padded occlusion raycast + `35%` opacity fade).
- **Tabletop Orbit Local Roof-Cutaway (`FogShader.ts` / `VoxelMesher.ts`):**
  - Adds `uCutawayEnabled (0..1)` and `uCutawayPos (vec3)` uniforms to `VoxelMesher`'s terrain shader. Strictly sets `uCutawayEnabled = 0.0` in **FPS** and **Behind-the-Ball** modes so tunnel ceilings stay solid when navigating inside tunnels; enables cutaway (`1.0`) ONLY in **Tabletop Orbit** mode when the active visible unit has `hasRoofOverhead(grid, active.pos) === true`.
  - Inside a `10.5`-voxel horizontal cylinder above `uCutawayPos.y + 2.8`, applies a `4×4` Bayer ordered dither cutout (~`85%` transparent ghost roof with subtle warm rim highlight at `y ≈ uCutawayPos.y + 2.8`) AND gently boosts ambient brightness (`+0.18`) for tunnel interior fragments below `uCutawayPos.y + 2.8` so carved tunnels never turn pitch-dark under directional roof shadows!

---

## 4. Expanded 18-Weapon Arsenal, Weapon Drawer UI, VFX/Audio & CPU AI

### Complete 18-Weapon Roster (`WeaponCategory`: `'artillery' | 'explosives' | 'precision' | 'utility'`)
Existing 8 weapons stay intact (with **Bazooka** `maxSpeed` raised `42 → 48 v/s` for ~72-voxel reach on Medium/Large maps):

| Category | ID | Name | Ammo | Key Stats & Behavior |
|---|---|---|---|---|
| **Artillery** | `bazooka` | Bazooka | `∞` | `min 12 / max 48`, wind `1.0`, `R=4.5`, `45` dmg |
| **Artillery** | `mortar` | Mortar | `3` | `min 18 / max 58` (~105-voxel range!), wind `0.4`. Primary `R=3.5, 35` dmg + splits into **4 upward shrapnel shells** (`R=2.4, 18` dmg each). |
| **Artillery** | `homing` | Homing Missile | `2` | Left-click terrain/enemy to place green lock beacon (still fires straight if unlocked). Charge `14–42`, climbs `0.35s`, then steers toward lock at `4.5 rad/s` (wind `0`, max `3.5s` homing cap, `1.4`-voxel proximity detonate). `R=4.5, 45` dmg. |
| **Artillery** | `airstrike` | Airstrike | `2` | 5 bombs from `grid.sizeY + 14`, wind `0.05`, `R=3.5, 30` dmg each. |
| **Explosives** | `grenade` | Grenade | `∞` | Bouncing `0.55`, `1–5s` fuse, `R=4.5, 45` dmg. |
| **Explosives** | `cluster` | Cluster Bomb | `3` | Bouncing `0.55`, `1–5s` fuse, primary `R=2.5, 15` dmg + 5 bomblets (`R=2.6, 20` dmg). |
| **Explosives** | `banana` | Banana Bomb | `1` | High-bounce `0.78`, `1–5s` fuse, primary `R=3.5, 30` dmg + **6 bouncing mini-bananas** with staggered `0.6s–1.3s` fuses (`R=3.8, 40` dmg each). |
| **Explosives** | `holy_grenade` | Holy Hand Grenade | `1` | Heavy low-bounce `0.38`, `4.5s` fuse. Enters `1.4s` *"Hallelujah!"* singing phase + golden halo when settled (`speed < 1.2 && grounded`) OR at `fuse <= 1.4s`, then massive `R=8.5, 95` dmg crater! |
| **Explosives** | `poland_rocket` | Poland Space Rocket | `1` | Charge target range `25–95` voxels along `aimYaw`. Corkscrews skyward `1.1s` (*"POLAN CAN INTO SPACE?!"*), sputters at apex (*"oh kurwa..."*), then nose-dives onto aimed zone (±3-voxel wobble) for `R=7.0, 80` dmg! |
| **Explosives** | `dynamite` | Dynamite | `2` | Drop at feet, `5s` fuse + `5s` retreat, `R=6.5, 70` dmg. |
| **Explosives** | `mine` | Proximity Mine | `3` | Drop at feet, `3s` arm + `3s` retreat, `R=4.0, 45` dmg. |
| **Precision** | `shotgun` | Shotgun | `∞` | 2 instant shots/turn, `45` range, `R=1.6, 25` dmg. |
| **Precision** | `sniper` | Sniper Rifle | `3` | 1 precision hitscan shot, `105` range, `R=1.2, 45` dmg + crisp knockback. Displays live target distance readout on FPS reticle! |
| **Precision** | `bat` | Baseball Bat | `∞` | Melee `4.4` reach, `30` dmg + `34` knockback. |
| **Utility** | `blowtorch` | Blowtorch | `3` | Tunnel along aim (`[-32°, +32°]`), `R=2.0`, `2.6s`, `15` burn dmg/pulse. |
| **Utility** | `drill` | Pneumatic Drill | `3` | Bore straight down, `R=2.2`, `2.6s`, bedrock/water/open-air auto-stop. |
| **Utility** | `jetpack` | Jetpack | `2` | `100%` fuel (`4.5s` thrust, max 1 use/turn). `[Space]`/`[J]` thrusts upward, `[WASD]` glides; resets `fallStartY` while `vy >= -4` for soft landings; `[X]` (or clicking the active Jetpack pill) or empty fuel detaches back to normal `ACTING` (suppressing fire until `[Space]` released) so you can still fire a weapon that turn! `[Esc]` remains reserved strictly for Pause Menu / Charge Cancel. |
| **Utility** | `teleport` | Teleport | `2` | Click explored/visible dry ground validated directly at the raycast hit top face (`hit.normal.y > 0.5`, `gy >= waterLevel + 0.5`, solid voxel beneath, `3` clear `AIR` voxels above — NOT `grid.getSurfaceY()`, so open cave floors work cleanly) — cyan valid ring / red invalid ring — beams countryball cleanly and enters `TURN_END`. |

### Categorized Worms Weapon Drawer & Unified Placement Controls (`MatchHud.ts`, `main.ts`)
- Bottom bar displays an 8-slot Quick Bar (`Bazooka, Grenade, Shotgun, Sniper, Mortar, Blowtorch, Drill, Jetpack`) plus a prominent **`[Tab] Arsenal (18)`** toggle button!
- Pressing **`[Tab]`** (or clicking `Arsenal`) toggles a crisp translucent **4-category drawer** (*Artillery*, *Explosives & Chaos*, *Precision & Melee*, *Digging & Mobility*) showing all 18 weapons/tools with category colors, ammo badges, disabled states, and hover/active tips; selecting any weapon closes the drawer and blurs cleanly.
- Displays live **Fuel Bar** (for Jetpack, with prompt `JETPACK FUEL 78% · [Space]/[J] thrust · [WASD] steer · [X] detach`) or **Dig Timer Bar** (for Blowtorch/Drill) in place of the Charge Bar when an active tool is running, plus contextual top-center prompts for Homing lock-on and Teleport placement.
- Replaces `isAirstrikePlacementActive()` in `src/main.ts` with a unified `getPlacementMode(): 'airstrike' | 'homing' | 'teleport' | null` helper: a short left-click places/fires while dragging still orbits freely; selecting `airstrike` or `teleport` auto-switches to Tabletop Orbit, whereas `homing` allows lock-on in any camera mode.

### VFX, Audio & CPU AI
- **New `SimEvent`s:** `HOLY_CHOIR` (triggers 4-voice *"Hallelujah!"* synth chord + golden radiant ring), `TOOL_TICK` (torch flame cone / drill dust / jetpack twin plumes + continuous looped synth noise), `TELEPORT` (cyan particle column + sci-fi warp chime), `SNIPER_TRACE` (crisp crimson-white beam + high-powered rifle crack), `POLAND_ROCKET_APEX` (black sputter smoke + `"oh kurwa..."` speech bubble).
- **Weapon Crates:** Drop pool expanded to all limited weapons & tools (`cluster, mortar, homing, airstrike, sniper, banana, holy_grenade, poland_rocket, dynamite, mine, blowtorch, drill, jetpack, teleport`).
- **`CpuPlanner`:** Evaluates **Sniper Rifle** (`40–102` voxel clear LOS!), **Mortar** (long-range targets beyond Bazooka reach), **Homing Missile** (covered targets with sky clearance), and **Holy Hand Grenade / Banana Bomb** (high-value multi-enemy clusters) within the existing time-sliced `8 rollouts/tick` budget, fully respecting Fog of War!

---

## 5. Verification Strategy
1. **Vitest Suite (`src/sim/`, `src/render/`, `src/audio/`, `src/ui/`):**
   - Dynamic map sizes (`128 / 192 / 256`): `VoxelGrid`, `IslandGenerator` performance & spawn safety across all 3 sizes, `FogOfWar` sizing & vision scaling.
   - Tunneling: Blowtorch uphill/horizontal carving, `[-32°, +32°]` pitch clamp, burn cooldown, open-air breakout; Drill vertical shaft, zero phantom fall damage, bedrock/water stops.
   - All 10 new weapons/tools: Mortar 4-shrapnel split, Homing Missile steering + anti-orbit cap + unlocked fallback, Sniper `105` range, Banana Bomb 6 staggered mini-bananas, Holy Hand Grenade guaranteed `1.4s` choir + `R=8.5` blast, Poland Space Rocket apex & dive, Jetpack thrust + soft-landing + post-detach shooting, Teleport fog/headroom validation.
   - UI & Render: `FogTextureController.resize()`, Roof-Cutaway uniform toggle, Weapon Drawer `[Tab]` toggle & 18-weapon selection.
2. **Typecheck, Production Build & Live Browser Verification:**
   - `npm test && npm run build` (0 TS errors, all suites green).
   - Live browser verification: switch Map Size (`Medium 192` & `Large 256`), open `[Tab]` Arsenal drawer, tunnel into a mountain with Blowtorch & Drill (verifying Tabletop Roof-Cutaway + FPS inside tunnel!), fly with Jetpack, fire Holy Hand Grenade & Poland Space Rocket, and confirm zero WebGL/console errors.
