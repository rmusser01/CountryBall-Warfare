# LAN HTTPS and 8c Leftovers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close TASK-16 (closed without code: https already comes from Apache on rmusser.net) and fix TASK-23's two leftovers: a stale upload no longer refuses a lobby edit, and Setup's two notices appear on the team card.

**Architecture:** One server guard change in `GameRoom.handleUpdateTeamRoster`, and one Setup helper that writes to the card's existing `.team-library-status` line. The client protocol doesn't change.

**Tech Stack:** TypeScript, vitest 3 (node environment, `FakeElement` DOM fakes), Node `ws` server.

**Spec:** `docs/superpowers/specs/2026-12-22-lan-https-and-leftovers-design.md`

## Global Constraints
- **Where to work:** only in `.worktrees/lan-https` (branch `feat/lan-https`).
- **Forbidden commands:** never run `git stash`, `deploy.sh`, `ssh` or `rsync`. Subagents start no servers. The controller uses port 8791 with `HOST=127.0.0.1` and a scratch `DATA_DIR`, never 8787.
- **Files:** only the ones each task lists. No new files except this plan.
- **User text:** set with `textContent` only.
- **Media rule:** a patch may keep or remove media, and never add or swap it. Media enters only through `load_library_team`.
- **Copy:** `Country delete failed.` and `Saved to your library, but the team is full.`
- **TDD:** write the test, see it fail, then fix. Run tests with `--testTimeout=60000`.
- **Commit trailer:** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

## Review Focus
1. A patch whose media has one key equal to the server's value and one stale key (the server has none): it keeps the first, drops the second, and applies the rest of the patch. Task 1 test.
2. A patch with a stale key and a swapped key together: the whole edit is refused and nothing changes. Task 1 test.
3. The full-team notice is written after `renderTeams()`, so it lands on the new card's line and not on a detached one. Task 2 test.
4. A card with no status line (team library offline or missing) still shows both messages in the custom-maps notice. Task 2: the existing tests, updated for the new copy.
5. A card notice clears on the next re-render. Task 2 test.

---

### Task 1: A stale media key is dropped, not refused (TASK-23 #1)

**Files:**
- Modify: `server/GameRoom.ts`, the media block in `handleUpdateTeamRoster` (~993–1005)
- Test: `tests/server/game-room-guards.test.ts`, next to `'update_team_roster media may only remove'` (~443)

**Interfaces:** none new.

- [ ] **Step 1: Write the failing tests.** In the existing `setup()` the loaded record has `media: { flag: A }`.
  - `'a stale media key the server no longer has is dropped, not refused'`:
    1. Load `t1`, then send `{ type: 'update_team_roster', name: 'Kept', media: { flag: A, grave: B } }`.
    2. Expect no new error, `media` equal to `{ flag: A }` and `name` equal to `'Kept'`.
  - `'a stale key next to a swapped key still refuses the edit'`:
    1. Load `t1`, then send `{ type: 'update_team_roster', name: 'Nope', media: { flag: B, grave: A } }`.
    2. Expect `lastError()?.code === 'MEDIA_NOT_ALLOWED'`, `media` still `{ flag: A }` and `name` still `'Saved'`.
  - The existing `'update_team_roster media may only remove'` test must keep passing unchanged, since a swap is still refused.
- [ ] **Step 2: Run** `npx vitest run tests/server/game-room-guards.test.ts --testTimeout=60000`. Expected: the first new test FAILS with `MEDIA_NOT_ALLOWED`. The second may already pass; mark it `(pin)`.
- [ ] **Step 3: Change the media block.**
  - Refuse only when `slot.media[k] !== undefined && patch.media[k] !== undefined && patch.media[k] !== slot.media[k]`.
  - Then set `slot.media` to the keys whose patch value equals the slot's current value.
  - Update the comment to say: a patch may keep or remove; a key the server no longer has is dropped (a stale patch); a swap is refused.
- [ ] **Step 4: Run** the same command. Expected: all PASS.
- [ ] **Step 5: Commit** with `fix(server): a lobby edit carrying an upload the server already dropped is applied without it (TASK-23)`.

### Task 2: Setup notices on the team card (TASK-23 #2)

**Files:**
- Modify: `src/ui/SetupOverlay.ts`. Country delete is at ~1706 and the full-team save at ~1746, both inside the nation-picker builder, where `team` is the card's team (`ed.team` in `onDone`).
- Test: `tests/ui/ui-overlays.test.ts`, in the custom-countries describe (the `mk` at ~684 and the tests at ~740–780).

**Interfaces:**
- Produces: `private teamNotice(team: TeamConfig, text: string, isError = false): void`.
  - If the team has a live status span (`this.libraryStatusEl.get(team)`), it writes `text` there with `textContent`. It does not store it in `libraryStatus`.
  - Otherwise it calls `this.showCustomMapNotice(text, isError)`.

- [ ] **Step 1: Write the failing tests.**
  - Give the countries `mk` an optional online `teamLibrary` (copy the minimal shape from the team-library `mk` at ~388: `online`, `list`, `save`, `remove`). Leave the default without it, so the existing tests keep covering the fallback.
  - `'with a team library, a failed country delete says so on the team card'`:
    1. Make `countryLibrary.remove` resolve `{ ok: false }`.
    2. Arm and click the delete for `Kappa`, then flush.
    3. The first card's `.team-library-status` reads `'Country delete failed.'`, and the custom-maps notice's text is `''` (`showCustomMapNotice` sets text and `display: block`; unused, it stays empty).
  - `'with a team library, saving into a full team says so on the team card, and it clears on the next re-render'`:
    1. Use the same flow as the existing full-team test.
    2. The status line, found again after the save's re-render, reads `'Saved to your library, but the team is full.'`.
    3. Then `setup.refreshTeamLibrary()`, and it reads `''`.
  - Update the existing fallback test at ~753 to expect `'Country delete failed.'`.
- [ ] **Step 2: Run** `npx vitest run tests/ui/ui-overlays.test.ts --testTimeout=60000`. Expected: the new tests and the updated one FAIL.
- [ ] **Step 3: Implement.**
  - Add `teamNotice`.
  - Country delete failure: `this.teamNotice(team, 'Country delete failed.', true)`.
  - Full team: call `this.renderTeams()` first, then `this.teamNotice(t, 'Saved to your library, but the team is full.')`. Keep the single `renderTeams()` call for the other paths.
- [ ] **Step 4: Run** `npx vitest run tests/ui --testTimeout=60000` and `npm run typecheck`. Expected: all PASS, typecheck clean.
- [ ] **Step 5: Run the full suite:** `npx vitest run --testTimeout=60000`. If a long file (country-shapes, wave4, island generator) times out, re-run it alone.
- [ ] **Step 6: Commit** with `fix(setup): country delete and full-team messages show on the team card (TASK-23)`.

### Task 3: Controller: check, backlog, finish

- [ ] **Step 1:** Run `npm run build` and confirm `dist/build-id.txt` exists.
- [ ] **Step 2: Browser check.** Start a scratch server with `HOST=127.0.0.1 PORT=8791 DATA_DIR=<scratch>`, then use headless Chrome:
  - In Setup with the team library online, give the first team 8 balls and 4 teams, then save a new country (with a flag file). The first card's status line shows the full-team message.
  - Restart the server with `LIBRARY_READ_ONLY=1` and the same data. Deleting that country shows `Country delete failed.` on the card.
  - Quick Play runs with no page errors.
  - Stop only the server I started.
- [ ] **Step 3: Backlog.**
  - **TASK-16:** Done, with a final summary saying it was closed without code. Include the spec's evidence and the bare-IP fallback note.
  - **TASK-23:** Done, with a summary.
  - Commit with `chore(backlog): close TASK-16 (Apache https covers recording) and TASK-23`.
- [ ] **Step 4:** Final review, then the finishing menu.
