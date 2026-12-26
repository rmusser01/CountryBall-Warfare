# Modularize the game code (design)

Date: 2026-12-25. Approved by the owner in conversation the same day. Measured on `origin/main` at 52bbb68.

## Why

Four files hold most of the game and most of the changes, so features built at the same time collide in them and each change means reading thousands of lines. The owner asked for clean code, modules and clean separation. (That collisions are the main reason is my reading, not the owner's words.)

| File | Lines | What is tangled |
|---|---|---|
| `src/main.ts` | 5,835 | About 5,400 lines are one function, `bootstrap()`, sharing 71 `let` variables. No test loads it. 81 commits touched it since 22 December. |
| `src/sim/game/MatchEngine.ts` | 5,757 | Turn flow plus every weapon, tool, projectile, mine and crate |
| `src/sim/ai/CpuPlanner.ts` | 5,209 | One method, `buildCandidateQueue`, is 1,155 lines |
| `src/render/EffectsRenderer.ts` | 4,785 | Shared materials, models, per-frame syncing and about 40 effects |

The layers are mostly sound: `src/sim` never imports UI, rendering or networking. Inside `src/sim`, terrain and physics import upward from `sim/game` and `sim/editor`, and `MatchEngine` imports from `sim/editor`.

## Goals

- Each of the four files keeps one job; the rest moves into files named after what they do.
- Lower layers never import higher ones, and a test keeps it so.
- The game plays exactly as before.

## Not goals

- No gameplay, balance, look, network message or saved-map change. A bug found on the way is written down and fixed in its own PR.
- No new dependency, framework, event bus, plugin registry or dependency-injection container.
- No splitting of long files that do one job: `SoundEngine`, `Protocol`, `CountryShapes`, `GameRoom`, `EditorSession`, the overlays, `style.css`.
- No file-length rule. Length was a symptom here, not the target.

## Approaches

- **A, step by step behind recorded matches (chosen).** One PR per step, each only moving code. Slower to finish; each step is easy to check and to undo.
- **B, rewrite around events or plugins.** Would look cleaner on paper, but changes behaviour everywhere at once and adds indirection.
- **C, one large PR.** Would conflict with every other branch and could not be reviewed.

## How it works

### 1. Safety net

- **Recorded matches.** Fixed-seed CPU matches in classic, fog, Side View and Forts, plus a sweep that fires every weapon (49 after the merges). Each is reduced to a hash of its events, regular state snapshots and final terrain. The hashes are committed and every later step must reproduce them. Whole matches run on Apple silicon only, because long matches drift apart between processors; GitHub checks the weapon sweep.
  - Prototyped on 52bbb68: two runs matched exactly. The four matches took about 6 seconds in total and the sweep under 2 seconds in three parallel parts. The CPU matches alone fired only about 15 weapons, which is why the sweep exists.
- **Browser smoke check.** A script for `main.ts`, which no test covers: play a local turn, pause, edit and playtest a map, open an online room. It uses the Playwright copy already on this machine, so it is run by hand and not on GitHub.

### 2. Boundaries

Order inside `src/sim`, lowest first: `core`, then `voxel` and `physics` (these two may use each other), then `game`, then `editor` and `ai`.

- `sim/core/Types.ts` takes the shared types and constants. `sim/game/Types.ts` keeps `MatchView` and what depends on it, and re-exports `core`, so existing imports keep working and other branches do not conflict.
- `sim/core/math.ts` replaces the copied helpers (`clamp` exists in 25 files).
- Small helpers that terrain and physics borrow move down next to their users.
- A test reads every import and fails on a wrong-way one.

### 3. `main.ts`

Becomes wiring plus the start of the frame loop. The rest moves to `src/app/`, one file per job: player controls, placement, match drawing, setup preview, editor, online lobby, switching between modes. Each piece of state belongs to one module, and only that module writes it.

### 4. `MatchEngine`

Keeps match state and turn flow. Weapons, tools, projectiles, mines and crates, blasts and spawning move to `src/sim/game/engine/`, as plain functions that receive the engine through a narrow interface, `EngineCore`. `CritterSystem` takes callbacks for the same purpose; weapons need about 25 of them, so one interface replaces the list.

### 5. `CpuPlanner`, then `EffectsRenderer`

- The planner keeps its stages (think, move, aim, fire). Candidate shots split by weapon family; scoring, rollouts, terrain checks and fort decisions get their own files.
- Effects split into shared materials, models by kind, previews and effects by kind.

## Constraints

- Code waits until PRs 69, 77, 79, 80 and 81 are merged. The hashes are recorded after that, since those PRs change gameplay.
- No feature work on a file while it is being split. If gameplay merges mid-way, re-record the hashes on `main` first, never on the refactor branch.
- Order of random draws, entity ids and events must not change: online play, replays and seeds depend on it.
- Server and browser share `src/sim`, so nothing there may use browser features.
- No deploy without the owner's word.

## Checks for every PR

Recorded matches unchanged, full `npm test`, `npm run build`; also the browser smoke check when `src/app`, `src/main.ts` or `src/render` changed.

## Left to the builder

Exact helper placement within the named files, and small naming choices. After the five PRs merge, functions they add go to the module that owns the same kind of thing (shoes with movement, gun game with turn flow).
