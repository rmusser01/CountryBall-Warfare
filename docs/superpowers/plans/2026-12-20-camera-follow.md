# Camera Follows Your Ball (Tabletop) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In Tabletop view, rotating the camera no longer stops it following your ball. Moving your ball on your own turn brings the camera back after a pan.

**Architecture:** A render-only change in `HybridCamera`.
- `orbit()` stops setting `userControlledThisTurn`.
- The Tabletop branch of `update()` remembers the active ball's position from the last frame.
- When the ball has moved on a turn the local player controls (ACTING or RETREAT), it clears `userControlledThisTurn`, and the existing ease brings the view back.

**Tech Stack:** TypeScript, three.js 0.174, vitest 3 (node env).

**Spec:** `docs/superpowers/specs/2026-12-20-camera-follow-design.md`

## Global Constraints

- `src/sim` stays untouched. This is a render-only change.
- **Unchanged:**
  - Behind, FPS Aim, the action cam (RESOLVING / CRATE_DROP), the critter cams, `zoom()`, H (`recenter`) and the editor camera.
  - Turns you don't control: a pan still holds.
- Anti-goal: the camera must not jitter or bob on a ball that is standing still. Movement counts only above `FOLLOW_MOVE_EPSILON = 0.01` world units since the last frame.
- Anti-goal: the view is not pulled away from where the player panned while their ball is not moving.
- Work in `/Users/macbook-dev/Documents/GitHub/CountryBall-Warfare/.worktrees/camera-follow`, branch `feat/camera-follow`, from `main`.
- Never start anything on port 8787, which is the live LAN game. Use 8791 for any check server.

## Review Focus

1. **A ball resting after a pan on your own turn** (ACTING, no movement): the camera stays exactly where the player panned. Pinned by Task 1 test `holds a pan while your ball stands still`.
2. **A CPU turn where the ball walks after you pan:** the camera holds, so a spectator can look elsewhere. Pinned by Task 1 test `holds a pan on a turn you do not control even when the ball moves`.
3. **Rotating, then walking across the screen:** the ball stays centred after the ease. Before the fix it ends about 0.35 of the half-screen off centre. Pinned by Task 1 test `keeps following your ball after you rotate the view`.
4. **Walking right after a pan:** the view comes back to the ball, so the ball can't walk off screen. Pinned by Task 1 test `walking after a pan brings the camera back to your ball`.
5. **Resting jitter and online play (checked while reviewing the plan):**
   - A probe on all four island presets found that a resting ball moves exactly 0 per tick in ACTING, so `FOLLOW_MOVE_EPSILON` never fires at rest.
   - Online, `RemoteMatchView` holds a resting ball steady between server updates (from = to) and interpolates a walking ball every frame, so the same rule works online.
6. **Switching Behind → Tabletop mid-turn after walking:** the stale last position counts as movement and turns following on, which is harmless because Behind already syncs the target. No test, by ruling: there's no user-visible difference.

---

### Task 1: Tabletop keeps following through rotation and re-follows on movement

**Files:**
- Modify: `src/render/HybridCamera.ts`:
  - `orbit()` at about :339-343;
  - the fields at about :102-104;
  - the turn-tracking block at about :480-489;
  - the Tabletop branch at about :719-731.
- Test: `tests/render/hybrid-camera.test.ts`. Rename the title of the existing test at :93 from `...after manual pan/orbit` to `...after manual pan`; its body already uses only `pan`.

**Interfaces:**
- Consumes: `MatchView.isLocalPlayerControllingTurn()`, `MatchView.phase`, `MatchView.getActiveUnit()`. These are existing. `MatchEngine.isLocalPlayerControllingTurn()` is false when the active team `isCpu`.
- Produces: no new public API. Adds a private field `lastFollowPos: Vec3 | null` and a module constant `FOLLOW_MOVE_EPSILON = 0.01`.

- [ ] **Step 1: Write the failing tests** in `tests/render/hybrid-camera.test.ts`, inside `describe('HybridCamera')`.

  - **Helper:** `function onScreen(cam, p): { x: number; y: number }` returns `new THREE.Vector3(p.x, p.y, p.z).project(cam)` as `{x, y}` (NDC; the centre is 0,0). Call `cam.updateMatrixWorld()` before projecting.
  - **Setup for each test:**
    - `createFlatGrid(14)` and `new MatchEngine(createTestConfig(), grid)`;
    - `active = engine.getActiveUnit()!` with `active.pos = { x: 64, y: 16, z: 64 }`;
    - `engine.phase = 'ACTING'` unless the test says otherwise;
    - `cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500)` and `hybrid = new HybridCamera()`;
    - `hybrid.recenter(active.pos)`, then 60 updates at `1 / 60` so the view settles.

  ```ts
  it('keeps following your ball after you rotate the view', () => {
    // setup as above, then:
    hybrid.orbit(150, -50); // yaw ≈ -0.25: the camera looks along -z, so +x walking crosses the screen
    for (let i = 0; i < 90; i++) {
      active.pos = { x: active.pos.x + 0.2, y: active.pos.y, z: active.pos.z };
      hybrid.update(cam, engine, grid, 1 / 60);
    }
    for (let i = 0; i < 90; i++) hybrid.update(cam, engine, grid, 1 / 60);
    const p = onScreen(cam, active.pos);
    expect(Math.abs(p.x)).toBeLessThan(0.1);
    expect(Math.abs(p.y)).toBeLessThan(0.1);
  });

  it('walking after a pan brings the camera back to your ball', () => {
    // setup as above, then:
    hybrid.pan(400, 0);
    for (let i = 0; i < 30; i++) hybrid.update(cam, engine, grid, 1 / 60);
    expect(Math.abs(onScreen(cam, active.pos).x)).toBeGreaterThan(0.2); // the pan moved the view off the ball
    for (let i = 0; i < 60; i++) {
      active.pos = { x: active.pos.x + 0.1, y: active.pos.y, z: active.pos.z };
      hybrid.update(cam, engine, grid, 1 / 60);
    }
    for (let i = 0; i < 90; i++) hybrid.update(cam, engine, grid, 1 / 60);
    const p = onScreen(cam, active.pos);
    expect(Math.abs(p.x)).toBeLessThan(0.1);
    expect(Math.abs(p.y)).toBeLessThan(0.1);
  });

  it('holds a pan while your ball stands still', () => {
    // setup as above, then:
    hybrid.pan(400, 0);
    hybrid.update(cam, engine, grid, 1 / 60);
    const held = cam.position.clone();
    for (let i = 0; i < 90; i++) hybrid.update(cam, engine, grid, 1 / 60);
    expect(cam.position.distanceTo(held)).toBeLessThan(0.01);
  });

  it('holds a pan on a turn you do not control even when the ball moves', () => {
    // setup as above, but build the engine from a config whose teams are both isCpu: true,
    // so engine.isLocalPlayerControllingTurn() is false; then:
    hybrid.pan(400, 0);
    hybrid.update(cam, engine, grid, 1 / 60);
    const held = cam.position.clone();
    for (let i = 0; i < 60; i++) {
      active.pos = { x: active.pos.x + 0.1, y: active.pos.y, z: active.pos.z };
      hybrid.update(cam, engine, grid, 1 / 60);
    }
    expect(cam.position.distanceTo(held)).toBeLessThan(0.01);
  });
  ```

- [ ] **Step 2: Run the tests to verify they fail**

  Run: `npx vitest run tests/render/hybrid-camera.test.ts`
  Expected:
  - FAIL in `keeps following your ball after you rotate the view` and `walking after a pan brings the camera back to your ball`, where the ball's projected x is far from 0;
  - the two "holds a pan" tests already pass.

- [ ] **Step 3: Implement the change in `src/render/HybridCamera.ts`**

  - **`orbit()`:** remove `this.userControlledThisTurn = true;`. Leave `pan()`, `panWorld()` and `adjustTargetY()` as they are.
  - **New field:** add `private lastFollowPos: Vec3 | null = null;` beside `userControlledThisTurn`.
  - **Turn tracking:** in the block that resets `userControlledThisTurn` on `enteredTurnIntro || activeUnitChanged`, also set `this.lastFollowPos = null`.
  - **Tabletop branch**, before the existing follow `if`:
    - if `isHumanActingOrRetreat && active && active.alive && this.lastFollowPos` and `Math.hypot(active.pos.x - lastFollowPos.x, active.pos.y - lastFollowPos.y, active.pos.z - lastFollowPos.z) > FOLLOW_MOVE_EPSILON`, then set `this.userControlledThisTurn = false`;
    - then set `this.lastFollowPos = active ? { ...active.pos } : null`.
  - **New constant:** add `const FOLLOW_MOVE_EPSILON = 0.01;` beside the other camera constants, with the comment `// world units a ball must move between frames to re-engage Tabletop follow after a pan`.

- [ ] **Step 4: Run the tests to verify they pass**

  Run: `npx vitest run tests/render/hybrid-camera.test.ts`
  Expected: all tests in the file pass, including the renamed pan test.

  Then run: `npm run typecheck && npm test`
  Expected: typecheck exits 0 and all test files pass.

- [ ] **Step 5: Commit**

  ```bash
  git add src/render/HybridCamera.ts tests/render/hybrid-camera.test.ts
  git commit -m "feat(camera): Tabletop keeps following your ball through rotation and after you walk

  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  ```

### Task 2: Controller-run browser check

The controller runs this itself; it is not dispatched. Run `npm run build`, then start `PORT=8791 HOST=127.0.0.1 DATA_DIR=<scratch> node dist-server/index.js`.

- [ ] **Step 1:** With headless Playwright at 1280×720, start a local match against a CPU. If the CPU moves first, wait for your team's turn. On your turn:
  1. left-drag about 300 px sideways to rotate the view;
  2. hold W for 2 s (Tabletop walking is relative to the camera);
  3. take a screenshot.

  Expected: your ball (the one with the active marker) is near the centre of the screen.
- [ ] **Step 2:** Shift-drag to pan away, wait 1 s and take a screenshot. Expected: the view stays panned.

  Then hold W for 2 s and take a screenshot. Expected: the view is back on the ball.
- [ ] **Step 3:** Expected: no page errors. Stop the check server by its id.
