# Underwater Battles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deep seas, scuba gear for swimming freely, and two weapons that work under water, so balls can fight down there.

**Architecture:** A deep sea is the ordinary map lifted 12 blocks with the seabed dug down to 15, done in one step after the ordinary generator, so a seed keeps its island. Scuba gear is a fifth kind of shoes. Swimming is its own short branch in the walking step. Torpedo and Depth Charge are ordinary shots with their own rule once they are below the surface.

**Tech Stack:** TypeScript, vitest, three.js, Vite. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-25-underwater-battles-design.md` (approved 2026-12-25)

## Global Constraints

- **Sea: Normal / Deep**, for 3D and Side View maps. Deep: 15 blocks deep, land and surface 12 higher, the shore one block down at a time. Editor maps keep their maker's water; Forts stay as they are.
- **Lagoon**, a Side View style: two shores with a deep sea between them, whatever the Sea rule says.
- **Scuba Tank & Flippers:** 1 each team, 3 of the ball's turns, any depth, 7 blocks a second every way. Space up, Shift down. Let go: hangs still. Never out into the air. Takes the shoes' single place. In crates.
- **Water shoes and scuba:** a ball may stay under between turns; it drowns only if its gear runs out while it is under. The "Get ashore" message only on the last turn.
- **Usable under water:** Baseball Bat, Dragon Uppercut, Diplomatic Poke, Nordic Battle Axe, Torpedo, Depth Charge. Everything else is shut and greyed out.
- **Torpedo:** 2 each team, a Bazooka's blast (4.5 wide, 45 damage), straight in any direction, through water only. Fired from land into the sea it levels out and runs on.
- **Depth Charge:** 2 each team, sinks slowly, bursts on a ball or the bottom, a bit stronger than a Grenade (50) with a wider blast (5.5).
- A ball hit under water is thrown less far and takes no fall damage.
- Computer players don't dive. They use Torpedoes and Depth Charges against a ball under water.

## Review Focus

- A ball hanging in mid-water never counts as come to rest, so a turn never ends or takes the 20-second safety time.
- Gear that runs out on another team's turn, or a ball knocked deeper or out of the water by a blast.
- The sea rising in sudden death with divers in it; a match that can't end because the last ball sits in the deep.
- Online: the deep map arriving whole, and swimming up and down reaching the server.
- A ball at the surface next to a shore it can't climb, or swimming under an overhang or into a cave.

---

### Task 1: Deep seas

**Files:** Create `src/sim/voxel/DeepSea.ts`, `tests/sim/deep-sea.test.ts`. Modify `Types.ts`, `IslandGenerator.ts`, `StripGenerator.ts`, `MatchEngine.ts`.

**Produces:** `MatchConfig.deepSea?: boolean`; `DEEP_SEA_LIFT = 12`, `DEEP_SEA_ROOM = 16` (added board height); `getBoardPreset(mode, size, deepSea?)`; `sinkSeabed(from: VoxelGrid, to: VoxelGrid, waterLevel: number): void` (`waterLevel` is the shallow map's); generators take `deepSea?: boolean`; `StripStyleId` gains `'lagoon'`; `isDeepSea(config): boolean` (the rule or the Lagoon style).

- [ ] Failing tests: same land shape 12 higher for a seed; open sea 15 deep; no step over one block from the shore to the bottom; every size, every preset, both modes; Lagoon has two shores and a deep middle; spawns are dry; forts and saved maps are untouched; Random never picks Lagoon.
- [ ] Implement; run the generator, strip, structure and spawn tests; commit.

### Task 2: The rule in the menus and online

**Files:** `SetupOverlay.ts`, `LobbyOverlay.ts`, `lobbyPreview.ts`, `main.ts`, `Protocol.ts`, `GameRoom.ts`, `EditorOverlay.ts` (no Lagoon there). Tests beside the Rope Anchors ones in `tests/ui`, `tests/net`, `tests/server`.

**Consumes:** Task 1's names. Follows `ropeAnchors` field by field.

- [ ] Failing tests, implement, run, commit.

### Task 3: Scuba gear and swimming

**Files:** `Shoes.ts`, `Types.ts`, `Weapons.ts`, `PhysicsStepper.ts`, `MatchEngine.ts`, `main.ts`, `MatchHud.ts`, `CountryballMesh.ts`, `CpuPlanner.ts`. Test: `tests/sim/underwater.test.ts`.

**Produces:** `ShoeId` gains `'scuba'`; `SHOE_TURNS_FOR(kind)`; `SWIM_SPEED = 7`; `PlayerInput.reel` also swims up and down; `UNDERWATER_WEAPONS: ReadonlySet<WeaponId>`; `stepUnitMovement(..., onFoot, swim = 0)`.

- [ ] Failing tests: the numbers above; hangs still and counts as at rest; can't leave the water upward; climbs a one-block shore; stays under between turns; drowns when the last turn ends under water; blast throws it less far; hand weapons work, others don't; a computer player that takes over a swimming ball gets ashore.
- [ ] Implement; run; commit.

### Task 4: Torpedo and Depth Charge

**Files:** `Types.ts`, `Weapons.ts`, `PhysicsStepper.ts`, `MatchEngine.ts`, `EffectsRenderer.ts`, `SoundEngine.ts`, `MatchHud.ts`, `Protocol.ts`. Test: `tests/sim/underwater.test.ts`.

- [ ] Failing tests: straight line in every direction; stays under the surface; from land it levels out, a steeper dive runs deeper; the Depth Charge sinks slowly and bursts on a ball or the bottom; damage and blast; neither hits its own ball as it leaves; both views.
- [ ] Implement; run; commit.

### Task 5: Computer players against divers

**Files:** `CpuPlanner.ts`. Test: `tests/sim/underwater.test.ts`.

- [ ] Failing tests: with only a diver to shoot at, the computer player picks a Torpedo or Depth Charge and hits it; with none left it still ends its turn; it never uses them on dry land.
- [ ] Implement; run; commit.

### Task 6: Whole check

- [ ] Typecheck, build, whole suite in four parts; play every piece in the real game in 3D and Side View and one online match; one fresh review; one fix pass.
