# CountryBall Warfare — Design Specification

**Date:** 2026-12-14  
**Stack:** TypeScript, Three.js, Vite, Vitest (Web Browser)  
**Concept:** A turn-based Worms 3D artillery game featuring `/r/polandball`-style countryballs battling across procedural, fully destructible 3D voxel islands framed in a tabletop diorama ocean.

---

## 1. Architecture & Module Boundaries

The codebase enforces a strict separation between headless deterministic simulation (`src/sim/`) and rendering, audio, and UI (`src/render/`, `src/audio/`, `src/ui/`). Nothing inside `src/sim/` imports Three.js, DOM APIs, or Web Audio, allowing the entire physics, terrain, turn-state, weapon, and AI layer to run deterministically under Vitest.

```text
src/
├── sim/
│   ├── voxel/
│   │   ├── VoxelGrid.ts          # 128×64×128 Uint8Array grid, crater carving, speck cleanup
│   │   ├── IslandGenerator.ts    # Seeded procedural islands (4 presets × 4 biomes)
│   │   └── SpawnValidator.ts     # Safe dry-footprint spawn placement & team interleaving
│   ├── physics/
│   │   ├── VoxelRaycast.ts       # 3D DDA voxel traversal for Shotgun & line-of-sight
│   │   ├── PhysicsStepper.ts     # Fixed 1/60s swept substepping, 1-voxel step-up, knockback
│   │   └── Explosion.ts          # Crater carving, radial damage falloff, chain reactions
│   ├── game/
│   │   ├── Types.ts              # Immutable configs, unit/projectile/crate/mine/turn types
│   │   ├── Roster.ts             # 16 canon nations (shapes, accessories, quips, flag specs)
│   │   ├── Weapons.ts            # 8 weapon definitions + launch/detonation rules
│   │   └── MatchEngine.ts        # Turn state machine, wind, crates, Sudden Death, stats
│   └── ai/
│       └── CpuPlanner.ts         # Time-sliced ballistic rollout solver + target/safety scoring
├── render/
│   ├── VoxelMesher.ts            # Chunked face-culled BufferGeometry + 4-corner vertex AO
│   ├── DioramaScene.ts           # Three.js scene, studio lighting, animated ocean, wooden frame
│   ├── FlagCanvas.ts             # Procedural MS-Paint style flag canvases (equatorial + per-face)
│   ├── CountryballMesh.ts        # 16 canon geometries, beveled ink outlines, eyes, accessories
│   ├── EffectsRenderer.ts        # Explosions, smoke, voxel rubble, water splashes, aim & airstrike guides
│   ├── NameplateSprite.ts        # Cached canvas THREE.Sprite nameplates + team ground rings
│   └── HybridCamera.ts           # Tabletop Orbit, Behind-Ball Aim (with occlusion fade), Follow-Cam
├── audio/
│   └── SoundEngine.ts            # Procedural Web Audio synth + DynamicsCompressorNode
├── ui/
│   ├── SetupOverlay.ts           # Quick Play, custom 2–4 teams, 16-nation picker, map/rules
│   ├── MatchHud.ts               # Screenshot-inspired outlined HUD, timer, hotbar, power gauge
│   ├── SpeechBubbles.ts          # Rate-limited (max 3) comic speech bubble overlay
│   └── EndOverlay.ts             # Pause menu + Victory/Draw podium & match stats
└── main.ts                       # Bootstrap, input wiring, fixed-timestep loop, scene handoff
```

### Data Flow
- `main.ts` collects normalized input state (keyboard + mouse/trackpad) and steps `MatchEngine` at a fixed `FIXED_DT = 1 / 60` seconds (clamping frame delta to `<= 0.1s` to avoid spiral-of-death on tab switch).
- `MatchEngine` mutates simulation state and appends structured `SimEvent[]` records (`EXPLOSION`, `CRATER_CARVED`, `UNIT_DAMAGED`, `UNIT_DROWNED`, `WEAPON_FIRED`, `BOUNCE`, `MINE_TRIGGERED`, `CRATE_COLLECTED`, `SUDDEN_DEATH`, `SPEECH`, `MATCH_ENDED`).
- `render/`, `audio/`, and `ui/` consume the snapshot + drained `SimEvent[]` each render frame with interpolation alpha, re-meshing dirty voxel chunks, spawning VFX/SFX/bubbles, and updating HUD readouts.

---

## 2. Voxel World, Destruction & Procedural Islands

### Grid & Chunk Layout
- **Dimensions:** `128 (X) × 64 (Y) × 128 (Z)` stored in a flat `Uint8Array` (~1 MB).
- **Material IDs:** `0=AIR`, `1=GRASS`, `2=DIRT`, `3=ROCK`, `4=SAND`, `5=SNOW`, `6=CHARRED`, `7=BEDROCK` (unbreakable floor at `y = 0`).
- **Open Sky Boundary:** Queries with `y >= 64` always return `AIR` so high-arc rockets, grenades, and airstrikes fly freely above the grid. Queries outside `0 <= x < 128` or `0 <= z < 128` return `AIR`, and units/projectiles exiting `x/z` beyond a 12-voxel ocean margin are eliminated.
- **Chunks:** Partitioned into `8 × 8` vertical columns of `16 × 64 × 16` voxels (`64` chunks max). Empty ocean-only chunks emit no mesh.

### Meshing & Tabletop Diorama
- **Face-Culled Meshing:** Each dirty chunk builds a single `BufferGeometry` emitting only faces adjacent to `AIR`. All chunks share one matte `MeshLambertMaterial({ vertexColors: true })` (plus directional shadow mapping).
- **Baked Corner AO & Tonal Variance:** Each face vertex computes 4-neighbor voxel ambient occlusion and applies deterministic per-voxel lightness jitter (±4%) so terrain blocks read with crisp tabletop diorama depth.
- **Border Invalidation:** Whenever an explosion carves a sphere of radius `R` (with 1-voxel `CHARRED` rim), the dirty region expands by **+1 voxel padding** (`R + 2`) on X and Z before flagging intersecting chunks, ensuring boundary faces and neighbor AO never leave seams.
- **Floating-Speck Pruning:** Immediately after carving, a local pass over the `(R + 2)` bounding box prunes isolated 1–2 voxel fragments (voxels with ≤1 solid 6-neighbor) and emits them as visual rubble particle events.
- **Diorama Frame:** The `128 × 128` board sits in a stylized animated translucent water plane starting at `waterLevel = 6.0`, framed by a beveled wooden tabletop border against a warm matte studio background.

### Seeded Procedural Island Generator
- Uses a deterministic PRNG (`Mulberry32` seeded from a string/number) + 2D/3D simplex noise so identical seeds produce bit-for-bit identical islands.
- **Edge Falloff Mask:** Smoothly tapers elevation to underwater within `8` voxels of all four borders so islands always float cleanly inside the wooden frame.
- **Slope Terracing:** Gently quantizes steep height gradients so natural hills form climbable 1-voxel steps rather than impassable sheer cliffs everywhere, while targeted 3D noise carves occasional small arches/overhangs.
- **4 Island Presets:**
  1. `Archipelago` — 3–5 mid-sized connected/nearby islands with narrow water channels.
  2. `Twin Peaks` — Two high mountainous landmasses separated by a central strait.
  3. `Atoll` — Ring-shaped island enclosing a central lagoon.
  4. `Fortress Mesa` — Broad terraced central plateau with steep coastal ledges and carved alcoves.
- **4 Biomes:** `Temperate` (lush green/sand/grey rock), `Alpine` (snow peaks/slate/pine), `Desert` (ochre dunes/sandstone/oasis), `Volcanic` (basalt/obsidian/ash).
- **Spawn Validator:** Scans for candidate dry surface tiles (`y >= waterLevel + 2`) with a clear `3 × 4 × 3` headroom column and solid `3 × 3` support footprint, then selects spawn positions maximizing minimum spacing while interleaving teams across the map.

---

## 3. Physics & Simulation Loop

- **Fixed Timestep:** `FIXED_DT = 1 / 60s`. All velocities, gravity (`32 voxels/s²`), wind acceleration, fuse countdowns, and turn clocks advance strictly in fixed ticks.
- **Unit Scale & Hitboxes:**
  - Movement/terrain collision uses a uniform sphere of radius `1.2` voxels so every countryball (including non-spherical canon shapes) climbs 1-voxel steps and navigates craters consistently without snagging.
  - Weapon hit detection uses a per-unit vertical capsule matching its canon silhouette (`radius 1.2`, `height 2.4` for spheres, `3.2` for Reichtangle, `1.5` wide radius for Kazakhstan) so shots never pass unfairly through visible geometry.
- **Anti-Tunneling Movement & Projectiles:**
  - Moving units and projectiles advance via **swept sub-stepping** whenever `|v| * dt > 0.4` voxels.
  - **3D DDA Voxel Raycast** handles instant Shotgun traces, Airstrike surface targeting, and camera occlusion checks with zero tunneling through 1-voxel walls.
- **Movement, Step-Up & Jump:**
  - Ground movement applies crisp horizontal velocity (`9.5 voxels/s`), automatically stepping up 1-voxel ledges when headroom is clear.
  - Jump (`[J]` or `[Shift]`) imparts an upward+forward impulse (`vy = 13.5`) capable of clearing ~2.5-voxel cliffs.
- **Settling, Fall Damage & Drowning:**
  - Units with `speed < 0.08` voxels/s on solid ground for `0.25s` snap to `settled = true` to prevent micro-jitter stalls.
  - Falling more than `14` voxels (`9` until 2026-12-25) onto solid ground deals `floor((fallDist - 14) * 2.5)` fall damage (capped at `35`) and ends `ACTING` if suffered by the active ball.
  - Any unit whose center drops below `waterLevel` is immediately drowned (`HP = 0`, splash event, comic drowning quip).
  - **Non-Unit Water & Gravity Rules:** Projectiles, bomblets, mines, and crates crossing `y < waterLevel` immediately splash and are removed cleanly. Mines and crates also obey gravity/falling physics during `RESOLVING` if ground beneath them is carved away.
- **Explosion Damage & Knockback:**
  - Radial falloff within `blastRadius`: `damage = round(maxDmg * (1 - 0.85 * (dist / blastRadius)))` (minimum `5` if inside radius).
  - Knockback impulse points radially outward with a `+0.45` upward vertical bias so blasts launch countryballs in classic high Worms arcs.

---

## 4. Countryball Roster, `/r/polandball` Visuals & Audio

### 16-Nation Roster
| Nation | Shape | Signature Accessory | Sample Quips |
|---|---|---|---|
| **Poland** | Sphere (upside-down red-on-top) | Toilet plunger | `"kurwa!"`, `"cannot into space!"` |
| **USA** | Sphere | Black sunglasses | `"FREEDOM!"`, `"need oil!"` |
| **UK** | Sphere | Top hat + monocle | `"tally ho!"`, `"jolly good!"` |
| **France** | Sphere | Dark beret | `"hon hon!"`, `"sacré bleu!"` |
| **Germany** | Sphere | Pickelhaube | `"ordnung!"`, `"wörk wörk!"` |
| **Russia** | Sphere | Ushanka | `"xaxaxa!"`, `"cyka!"` |
| **Japan** | Sphere | Headband (hachimaki) | `"nani?!"`, `"kawaii!"` |
| **Italy** | Sphere | Chef hat | `"mamma mia!"`, `"pasta!"` |
| **Brazil** | Sphere | — | `"huehuehue!"`, `"gibe clay!"` |
| **Canada** | Sphere | Coonskin/beanie cap | `"sorry eh!"`, `"oof sorry!"` |
| **Sweden** | Sphere | Viking horns | `"börk börk!"`, `"ikea!"` |
| **Ukraine** | Sphere | — | `"slava!"`, `"gib salo!"` |
| **Israel** | Cube + wireframe hypercube aura | — | `"4D physics!"`, `"shalom!"` |
| **Kazakhstan** | Wide brick (`1.25×` width) | — | `"greatest potassium!"`, `"brick stronk!"` |
| **Nepal** | Double-pennant "Nepalrawr" + white teeth | — | `"RAWR!"`, `"GRRR!"` |
| **Reichtangle** | Tall vertical slab (`1.35×` height) | Pinprick white eyes | `"guten tag..."`, `"anschluss zeit..."` |

### Visual Craft & Canon Fidelity
- **Procedural MS-Paint Flags (`FlagCanvas.ts`):** Drawn once onto offscreen `<canvas>` with subtle hand-drawn line wobble. Spheres use `512×256` equatorial-safe layouts (emblems centered in the front band with aspect compensation to avoid polar pinching). Non-spherical shapes use dedicated per-face canvases so stripes and motifs wrap cleanly on all faces.
- **Canon Rules & Dynamic Eyes:** Pure white eyes with thick black outlines — no pupils, no limbs, and no mouths (except Nepalrawr's jagged white teeth). Eyes live on the front facing the unit's yaw and switch automatically: `IDLE` (periodic blink), `AIMING` (angry angled brows/squint), `PANIC` (wide eyes when airborne/falling), `HURT` (spiral/dizzy), `DEAD` (`X` eyes).
- **Beveled Smooth-Normal Ink Outlines:** Non-spherical meshes use subtle bevels and averaged smooth vertex normals for the inverted-hull black ink pass (extruded along vertex normals, never uniform scaling), guaranteeing unbroken comic outlines with zero split corners.
- **Upright Wobble Movement:** Moving units preserve upright flag/eye orientation, animating via squash-and-stretch hops and velocity lean while smoothly rotating yaw toward movement/aim direction.
- **Team Readability & Overlays:** Each team has a bold signature color (`#e63946`, `#3a86ff`, `#ffb703`, `#2ec4b6`) displayed on a subtle ground ring under every ball (pulsing on the active ball), cached canvas `THREE.Sprite` nameplates (`Name + HP`, rebuilt only when HP changes), and the HUD team bars. Speech bubbles are capped at **3 concurrent bubbles** (~2.2s fade, clamped inside the viewport).
- **GPU Resource Lifecycle & Context Recovery:** `VoxelMesher` disposes replaced chunk `BufferGeometry` objects on every re-mesh and map reset; `FlagCanvas` caches the 16 nation textures once globally for the lifetime of the app; `NameplateSprite` disposes old `CanvasTexture`s when updating or removing units; `DioramaScene` listens for `webglcontextlost` and displays a friendly recovery notice.

### Procedural Web Audio (`SoundEngine.ts`)
- Pure Web Audio API synthesis unlocked on first click/keypress, routed through a master `DynamicsCompressorNode` (preventing speaker clipping during Cluster/Airstrike barrages) with voice caps and ±8% pitch variation.
- Effects: scaled sub-bass + filtered noise explosions, charge-up oscillator hum, grenade metallic clinks, mine warning beeps, punchy shotgun crack, whistling airstrike drops, water splashes, crate pickup chime, playful hop boing, and Sudden Death foghorn. Includes mute toggle and master volume slider.

---

## 5. Turn Loop, Arsenal, Crates, Sudden Death & CPU AI

### Turn State Machine (`MatchEngine.ts`)
1. **`CRATE_DROP` (optional, ~1.5s) → `TURN_INTRO` (1.2s):** When scheduled and safe dry tiles exist, a parachuting crate spawns at `landingY + 18` descending at `12 v/s` (~1.5s) before handing off to `TURN_INTRO`. Turns strictly alternate **by team** (each team advancing its own round-robin unit queue independently), update Wind (random 2D horizontal vector `0–100%`), and pan camera to the active unit.
2. **`ACTING` (default 45s, configurable `30/45/60s`):** Active player/CPU moves, jumps, switches weapon, adjusts fuse, aims, and fires (or skips).
   - **Self-Damage Interrupt:** If the active unit triggers an armed Proximity Mine (brief `1.5s` scramble) or takes fall/explosion damage during `ACTING`, control ends immediately and transitions to `RESOLVING`.
   - **Shotgun 2-Shot Rule:** After Shotgun Shot 1, active weapon locks to Shotgun, waits briefly for knockback/drown settle, and returns to `ACTING` for Shot 2 (or ends turn on Shot 2 / timeout).
3. **`RETREAT` (Placed Weapons Only):**
   - Triggered by **Dynamite (`5s`)** and **Proximity Mine (`3s`)**. Camera stays on the fleeing active ball while fuses tick in parallel. Any damage to the active ball cancels `RETREAT` immediately into `RESOLVING`.
   - Fired projectiles (**Bazooka, Grenade, Cluster, Airstrike**) and **Baseball Bat** skip `RETREAT` and go directly into `RESOLVING` with action follow-cam.
4. **`RESOLVING`:** Advances physics until all active projectiles, bomblets, exploding crates, triggered mines (which trigger whenever any alive unit enters `3.2` voxels during `ACTING`, `RETREAT`, or `RESOLVING`), falling mines/crates, and knocked-back units are settled or drowned. Enforces a **15s safety timeout** (since last explosion/spawn) that forcefully resolves stuck projectiles/units so turns can never soft-lock.
5. **`TURN_END` (1.2s):** Commits turn damage summary & stats. Tracks round completion via `nextAliveTeamIndex <= prevTeamIndex` (independent of whether Team 0 is still alive); on round wrap, applies **Sudden Death** water rise if active (smooth `1.0s` ocean rise + simultaneous drowning check for fair Draws). Checks Victory (`1` team alive) or Draw (`0` teams alive) before advancing.

### Arsenal (8 Weapons + Dedicated Skip)
| # | Weapon | Ammo | Behavior & Stats |
|---|---|---|---|
| 1 | **Bazooka** | `∞` | Hold-to-charge (`12–42 v/s`), affected by wind, explodes on impact. `R=4.5`, max `45` dmg. |
| 2 | **Grenade** | `∞` | Hold-to-charge (`10–36 v/s`), ignores wind, bounces (`0.55` restitution), `1–5s` fuse (`F`). `R=4.5`, max `45` dmg. |
| 3 | **Cluster Bomb** | `3` | Bouncing `1–5s` fuse; primary blast (`R=2.5`, `15` dmg) carves cavity then fans **5 bomblets** upward (`50°–75°` pitch, `0.12s` arm grace), each `R=2.6`, `20` dmg. |
| 4 | **Shotgun** | `∞` | **2 shots/turn**, instant 3D DDA raycast (`45` range), crisp knockback + tiny crater (`R=1.6`), `25` dmg/shot. |
| 5 | **Airstrike** | `2` | Raycast surface reticle + 5-dot sweep preview (`[R]` rotates angle). Drops **5 bombs** from `y=75` (slightly wind-drifted, hits cave roofs naturally), each `R=3.5`, `30` dmg. |
| 6 | **Dynamite** | `2` | Drops at feet with `5s` fuse + `5s` retreat. Huge crater (`R=6.5`), max `70` dmg. |
| 7 | **Proximity Mine** | `3` | Drops at feet, arms in `3s`, persists across turns. Triggers within `3.2` voxels (`1.5s` rapid beep), `R=4.0`, `45` dmg; chain-reacts to explosions. |
| 8 | **Baseball Bat** | `∞` | Melee arc (`3.5` voxel reach) launching nearby enemies along aim vector (`+upward` lift), `30` dmg + massive knockback. |

- **Muzzle Safety:** Projectiles spawn at `ballCenter + aimDir * (ballRadius + 0.6)` with a `0.15s` shooter-ignore window (still detonating immediately if the muzzle is jammed into a solid wall).

### Crates & Sudden Death
- **Crates:** Every 2 turns (max 4 active), drops a **Health Crate** (`+25 HP`, starting HP `100`, capped at `150`) or **Weapon Crate** (`+1` ammo to a limited weapon) via parachute onto valid dry ground (`>= waterLevel + 2`). Rolling into a crate collects it; shooting/blasting a crate destroys it in a small `R=2.5`, `20` dmg explosion.
- **Sudden Death:** Configurable trigger round (`6 / 10 / 15 / Off`, default `10`), plus optional `1 HP Sudden Death` toggle. Plays foghorn + warning banner and raises `waterLevel` by `+2.5` voxels once per full round.

### CPU AI (`CpuPlanner.ts`)
- **Time-Sliced Planning:** Spreads trajectory search (~6–10 candidate rollouts per frame over ~15–20 frames) during a lively `"..."` thinking bubble so the main thread never hitches.
- **Scoring & Weapon Choice:** Evaluates enemy targets by low HP, cliff/ocean knockoff potential, cluster density, and friendly-fire penalties. Chooses Bat/Dynamite at point-blank, Shotgun for clear cliff shots, Airstrike for covered/clustered targets, and Bazooka/Grenade via forward-simulated `sim/` wind & voxel rollouts.
- **Difficulty Tiers & Safety:** Applies aim/power jitter by tier (`Easy`, `Normal`, `Hard`). Pre-shot repositioning checks cliff drops and armed mines so CPU balls do not suicide. Visibly rotates aim arrow and charges power bar before firing.

---

## 6. Hybrid Camera, Controls & UI/HUD

### Hybrid Camera (`HybridCamera.ts`)
- **Tabletop Orbit (Default):** Frames the active ball on turn start; **Left-drag OR Right-drag** orbits (except Left-click in Airstrike placement), **Shift+drag** or middle-drag pans, **wheel/pinch** zooms, `[H]` recenters on active ball. Suppresses canvas `contextmenu`.
- **Behind-the-Ball Aim (`[C]` toggle):** Over-the-shoulder view with visible cursor (no Pointer Lock, preventing `[Esc]` hijacks and keeping HUD/Airstrike clicks seamless). Left-drag or right-drag on the canvas rotates aim yaw & pitch directly (with the chase camera tracking smoothly behind the aim vector), alongside a 3D aim arrow and short launch-tangent dots. Performs a padded voxel raycast along the camera arm and smoothly fades the active ball to `35%` opacity if tight crater walls pull the camera within `3` voxels.
- **Action Follow-Cam (Automatic in `RESOLVING`):** Tracks projectiles/airstrike zone/launched victims with brief impact hold and subtle camera shake while still allowing user orbit/zoom.

### Controls & Input Hygiene
- `[W A S D]` roll/hop relative to camera/aim yaw (smoothly rotating the ball's facing & aim yaw along motion) | `[J]` / `[Shift]` jump | `[Arrows]` rotate facing + aim yaw in place and adjust elevation pitch (clamped to `[-45°, +85°]` to prevent gimbal flip; mouse drag also rotates aim in Behind-Ball mode)
- `[Space]` hold to charge, release to fire (holds cleanly at `100%`; auto-releases if turn timer expires; **`[Esc]` or right-click while charging cancels safely**)
- `[Q/E]` or `[1–8]` weapon | `[F]` fuse (`1–5s`) | `[R]` rotate Airstrike sweep | `[C]` toggle camera | `[Backspace]` skip turn | `[Esc]` pause menu
- All HUD buttons `.blur()` immediately on click so `Space` never re-triggers UI buttons; `preventDefault()` applies to game keys only when no `<input>` is focused; `window.blur` clears all held keys to prevent stuck movement.

### UI Screens (`src/ui/`)
- **Setup Overlay (over live rotating 3D island):** One-click **Quick Play** (Human vs. CPU) plus full Team Builder (2–4 teams, Human or CPU difficulty, custom colors, 1–5 countryballs from the 16-nation roster with mini flags & shape badges) and Map/Rules controls (Preset, Biome, debounced `250ms` Seed input + Randomize, Turn Timer, Sudden Death). Pressing **Start / Quick Play** reuses the live `VoxelWorld` and Three.js scene directly for zero-stutter launch.
- **In-Game HUD:** Clean high-contrast outlined text inspired by the reference screenshot:
  - *Top-left:* Active team, countryball name, `(CPU)` tag, HP, weapon + fuse + ammo, 1-line tip, Wind direction & `%`, Team total HP bars, collapsible controls legend (`[?]`).
  - *Top-center:* Turn timer (pulses red `< 10s`), round counter, Sudden Death alerts.
  - *Bottom-center:* Compact weapon hotbar (`1–8`), hold-to-charge power meter, Camera & Skip buttons.
- **Pause & End Screens:** Pause menu (Resume, Volume/Mute, Restart Same Seed, New Island, Back to Setup) and End Screen podium with winner comic quip, match stats (most damage, biggest single blast, drownings, shots fired), and instant Rematch.

---

## 7. Verification & Testing Strategy

1. **Headless Unit & Integration Suite (Vitest on `src/sim/`):**
   - `VoxelGrid`: bounds (`y >= 64` open air), crater carving, `+1` border-chunk invalidation, isolated speck pruning.
   - `IslandGenerator` & `SpawnValidator`: seed determinism, dry-margin water framing, valid dry spawns across all `4 × 4` preset/biome combinations.
   - `PhysicsStepper` & `VoxelRaycast`: 3D DDA wall hits, swept anti-tunneling, 1-voxel step-up, jump clearance, fall damage, drowning, explosion knockback lift.
   - `MatchEngine` & `Weapons`: full turn cycle, Shotgun 2-shot lock, Dynamite retreat & cancel-on-damage, Proximity Mine persistence & chain-reaction, Cluster 5-bomblet umbrella spread, Crate pickup/detonation, Sudden Death round-aligned water rise & simultaneous Draw, 15s resolving timeout.
   - `CpuPlanner`: valid trajectory selection, cliff/mine safety, time-sliced completion without stalls.
2. **Build & Live Browser Verification:**
   - TypeScript strict typecheck (`tsc --noEmit`), production Vite bundle (`npm run build`), and interactive visual verification in the live browser (setup flow, Quick Play, camera modes, weapon firing, crater carving, Polandball shapes/accessories/eyes/bubbles, CPU turn execution, and console error audit).
