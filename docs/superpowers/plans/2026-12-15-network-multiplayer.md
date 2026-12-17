# CountryBall Warfare 3D — Network Multiplayer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build authoritative Node.js WebSocket multiplayer for CountryBall Warfare 3D with private 6-char room codes, 2–4 teams mixing remote humans and CPU bots, procedural and custom `.cbmap` maps, true server-side Fog of War, sparse voxel delta sync, and 60s mid-match disconnect/reconnect with CPU takeover.

**Architecture:** The Node.js WebSocket server (`server/`) executes the existing pure-TypeScript simulation (`src/sim/`) directly at fixed `60Hz`, records opt-in sparse voxel deltas on `VoxelGrid`, and broadcasts per-team Fog-redacted snapshots at `20Hz` plus immediate event/voxel-delta pushes. Browser clients mirror server state through `RemoteMatchView` (implementing a narrow read-only `MatchView` interface shared with `MatchEngine`), interpolate entities at `60fps`, keep camera/aiming responsive locally, and integrate with `main.ts` via a uniform `ActiveMatchSession` seam so local hotseat/CPU/Editor remain completely untouched.

**Tech Stack:** TypeScript 5.8, Three.js 0.174, Vite 6.2, Vitest 3.0, `ws` (Node WebSocket server), `tsx` (dev runner), `esbuild` (via Vite, for bundling `dist-server/index.js`).

**Spec:** `docs/superpowers/specs/2026-12-15-network-multiplayer-design.md`

## Global Constraints

- `src/sim/` MUST remain 100% pure TypeScript with ZERO imports of `three`, `ws`, Node built-ins, DOM (`window`/`document`), or `src/net/`.
- `src/net/Protocol.ts`, `src/net/FogFilter.ts`, and `src/net/RemoteMatchView.ts` MUST NOT import `ws`, `three`, or DOM globals.
- All UI overlays (`LobbyOverlay`, `SetupOverlay`, `MatchHud`, `EndOverlay`) MUST render user-provided strings (player names, team names, room codes, custom map names, errors) strictly with `.textContent` — zero `innerHTML` string interpolation.
- Max WebSocket frame size is `2.5 MB` (`2_621_440` bytes); room codes are 6 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`; max `32` rooms, max `4` human players per room, per-socket rate limit `60` burst / `35/s` sustained, failed `join_room` cap `10/min`.
- Reconnect tokens live in `sessionStorage` (`cbw_net_session_v1`), never `localStorage`, never appear in broadcast `room_state`, and are verified with `crypto.timingSafeEqual`.
- Single-player local hotseat, CPU skirmish, Setup preview, and Level Editor MUST preserve 100% existing behavior (`npm test` all existing 220 tests stay green).
- Development happens in an isolated git worktree (`superpowers:using-git-worktrees`) on branch `feat/network-multiplayer` off `main`.

---

## File Structure Map

| File | Action | Responsibility |
|---|---|---|
| `package.json` | Modify | Add `ws`, `@types/ws`, `@types/node`, `tsx` + `dev:server`, `dev:mp`, `build:server`, `start`, updated `typecheck`/`build` |
| `tsconfig.server.json` | Create | Strict Node ESM typecheck config for `server/`, `src/sim/`, `src/net/Protocol.ts`, `src/net/FogFilter.ts` |
| `vite.config.ts` | Modify | Proxy `/ws` (`ws: true`) to `http://127.0.0.1:${process.env.WS_PORT || 8787}` |
| `.gitignore` | Modify | Ignore `dist-server/` |
| `scripts/dev-mp.mjs` | Create | Starts Vite `--host` + `tsx watch server/index.ts` and forwards `SIGINT`/`SIGTERM` cleanly |
| `src/sim/game/Types.ts` | Modify | Export narrow read-only `MatchView` interface |
| `src/sim/voxel/VoxelGrid.ts` | Modify | Add opt-in `enableDeltaTracking()`, `drainVoxelDeltas()`, `applyVoxelDeltas()` |
| `src/sim/game/FogOfWar.ts` | Modify | Add `replaceTeamGrid(teamIndex, data)` and `consumeTeamDirty(teamIndex)` |
| `src/sim/game/MatchEngine.ts` | Modify | Implement `MatchView` (`getLocalTeamIndex()`, `isLocalPlayerControllingTurn()`) + safe `setActiveAim(yaw, pitch)` |
| `src/net/Protocol.ts` | Create | Shared Client↔Server message unions, constants, and zero-dependency runtime parsers/validators |
| `src/net/FogFilter.ts` | Create | Pure `buildTeamSnapshot()`, `filterTeamEvents()`, `encodeFogGridRle()`, `decodeFogGridRle()` |
| `src/net/RemoteMatchView.ts` | Create | Client `MatchView` mirror, 20Hz→60fps entity interpolation, teleport/reveal snap, local aim override, `validateTeleportTarget()` |
| `src/net/NetworkClient.ts` | Create | Browser WebSocket client, `5s` connect timeout, `sessionStorage` token, ping/pong RTT, backoff auto-reconnect |
| `src/net/MatchSession.ts` | Create | `ActiveMatchSession` seam + `LocalMatchSession` & `OnlineMatchSession` |
| `server/GameRoom.ts` | Create | Room state machine (`LOBBY → PLAYING → MATCH_OVER → LOBBY`), 60Hz sim loop, 20Hz broadcast, grace timers, CPU takeover & safe reclaim |
| `server/RoomManager.ts` | Create | 6-char room code generator, room cap, per-socket rate limits, heartbeat, idle cleanup |
| `server/index.ts` | Create | Traversal-safe static `dist/` HTTP server + `/ws` WebSocket server + `createGameServer()` factory |
| `src/render/HybridCamera.ts` | Modify | Accept `MatchView`; guard FPS mode with `isLocalPlayerControllingTurn()` |
| `src/render/EffectsRenderer.ts` | Modify | Accept `MatchView`; guard trajectory preview with `isLocalPlayerControllingTurn()` |
| `src/ui/MatchHud.ts` | Modify | Accept `MatchView`; gate controls by `isLocalPlayerControllingTurn()`, show `"<Team>'s Turn"` / `"<Team> · Hidden"`, add online pill & notice bar |
| `src/ui/EndOverlay.ts` | Modify | Accept `MatchView`; add `{ isOnline, isHost }` modes for Pause & Match Over |
| `src/ui/SetupOverlay.ts` | Modify | Add `Online Multiplayer` button + `Rejoin Room <CODE>` banner |
| `src/ui/LobbyOverlay.ts` | Create | Create/Join Room + live Room Lobby UI over rotating 3D preview |
| `src/style.css` | Modify | Styles for LobbyOverlay, Setup Online/Rejoin controls, and MatchHud network pill/banner |
| `src/main.ts` | Modify | Integrate `ActiveMatchSession`, `LobbyOverlay`, lazy `unitVisuals` create/hide, `match_init` immediate fog sync, `?join=` & auto-rejoin |
| `tests/net/voxel-delta.test.ts` | Create | Unit tests for `VoxelGrid` delta sync, `FogOfWar` dirty/replace, `MatchEngine.setActiveAim` |
| `tests/net/protocol.test.ts` | Create | Unit tests for protocol validation, malformed/oversized rejection |
| `tests/net/fog-filter.test.ts` | Create | Unit tests for server-side Fog redaction & `MATCH_OVER` full reveal |
| `tests/net/remote-match-view.test.ts` | Create | Unit tests for interpolation, teleport/reveal snap, `snapshotTick` guard, viewer/control invariants |
| `tests/server/multiplayer-integration.test.ts` | Create | Real WebSocket server integration tests (lobby, combat, Fog wire leak audit, custom map, disconnect/reconnect/CPU takeover/reclaim, rematch) |
| `tests/ui/lobby-overlay.test.ts` | Create | Unit tests for `LobbyOverlay` DOM interactions & XSS safety |
| `tests/ui/ui-overlays.test.ts` | Modify | Add unit tests for online `MatchHud`, online `EndOverlay`, and Setup Rejoin banner |

---

### Task 1: Server Tooling & Pure Simulation Hooks (`MatchView`, `VoxelGrid` Deltas, `FogOfWar` Sync, `MatchEngine.setActiveAim`)

**Files:**
- Modify: `package.json`, `vite.config.ts`, `.gitignore`
- Create: `tsconfig.server.json`, `scripts/dev-mp.mjs`
- Modify: `src/sim/game/Types.ts:320-400`, `src/sim/voxel/VoxelGrid.ts:10-220`, `src/sim/game/FogOfWar.ts:47-245`, `src/sim/game/MatchEngine.ts:650-735,955-990`
- Test: `tests/net/voxel-delta.test.ts`

**Interfaces:**
- Consumes: existing `VoxelGrid`, `FogOfWar`, `MatchEngine`, `Types.ts`.
- Produces:
  - `export interface MatchView` in `src/sim/game/Types.ts` (includes `getLocalTeamIndex(): number | null` and `isLocalPlayerControllingTurn(): boolean`).
  - `VoxelGrid.enableDeltaTracking(): void`, `VoxelGrid.drainVoxelDeltas(): number[]`, `VoxelGrid.applyVoxelDeltas(deltas: readonly number[]): void`.
  - `FogOfWar.replaceTeamGrid(teamIndex: number, data: Uint8Array): void`, `FogOfWar.consumeTeamDirty(teamIndex: number): boolean`.
  - `MatchEngine.getLocalTeamIndex(): null`, `MatchEngine.isLocalPlayerControllingTurn(): boolean`, `MatchEngine.setActiveAim(yaw: number, pitch: number): void`.

- [ ] **Step 1: Install server dependencies and add tooling configs**

Run:
```bash
npm install ws
npm install -D @types/ws @types/node tsx
```

Create `tsconfig.server.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "skipLibCheck": true,
    "isolatedModules": true,
    "esModuleInterop": true,
    "noEmit": true,
    "lib": ["ES2022"],
    "types": ["node"]
  },
  "include": [
    "server/**/*.ts",
    "src/sim/**/*.ts",
    "src/net/Protocol.ts",
    "src/net/FogFilter.ts"
  ]
}
```

Create `scripts/dev-mp.mjs`:
```js
import { spawn } from 'node:child_process';

const wsPort = process.env.WS_PORT || '8787';
const children = [
  spawn('npx', ['tsx', 'watch', 'server/index.ts'], {
    stdio: 'inherit',
    env: { ...process.env, PORT: wsPort },
  }),
  spawn('npx', ['vite', '--host'], {
    stdio: 'inherit',
    env: { ...process.env, WS_PORT: wsPort },
  }),
];

let exiting = false;
function shutdown(code = 0) {
  if (exiting) return;
  exiting = true;
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
for (const child of children) {
  child.on('exit', (code) => {
    if (!exiting) shutdown(code ?? 0);
  });
}
```

Update `vite.config.ts` to add `/ws` proxy:
```ts
import { defineConfig } from 'vitest/config';

const wsPort = process.env.WS_PORT || '8787';

export default defineConfig({
  server: {
    port: 5173,
    open: false,
    proxy: {
      '/ws': {
        target: `http://127.0.0.1:${wsPort}`,
        ws: true,
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
```

Update `.gitignore` to include `dist-server/`.
Update `package.json` scripts:
```json
"dev": "vite",
"dev:server": "tsx watch server/index.ts",
"dev:mp": "node scripts/dev-mp.mjs",
"build:server": "npx esbuild server/index.ts --bundle --platform=node --format=esm --packages=external --outfile=dist-server/index.js",
"build": "npm run typecheck && vite build && npm run build:server",
"start": "node dist-server/index.js",
"preview": "vite preview",
"test": "vitest run",
"test:watch": "vitest",
"typecheck": "tsc --noEmit && tsc -p tsconfig.server.json --noEmit"
```
(Note: `build:server` and `tsconfig.server.json` will validate once `server/index.ts` is created in Task 5; until then `tsc --noEmit` continues passing.)

- [ ] **Step 2: Write failing unit tests in `tests/net/voxel-delta.test.ts`**

Create `tests/net/voxel-delta.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { FogOfWar, FOG_EXPLORED, FOG_VISIBLE } from '../../src/sim/game/FogOfWar';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  AIM_PITCH_MAX,
  AIM_PITCH_MIN,
  FIXED_DT,
  TEAM_COLORS,
  VoxelMaterial,
  type MatchConfig,
  type MatchView,
} from '../../src/sim/game/Types';

function makeFlatGrid(surfaceY = 14): VoxelGrid {
  const grid = new VoxelGrid(64, 48, 64);
  for (let x = 8; x < 56; x++) {
    for (let z = 8; z < 56; z++) {
      for (let y = 0; y <= surfaceY; y++) {
        grid.set(x, y, z, y === 0 ? VoxelMaterial.BEDROCK : y === surfaceY ? VoxelMaterial.GRASS : VoxelMaterial.DIRT);
      }
    }
  }
  return grid;
}

describe('Pure simulation multiplayer hooks', () => {
  it('VoxelGrid delta tracking reproduces bit-identical terrain across set, carveCrater, and speck pruning', () => {
    const serverGrid = makeFlatGrid(16);
    const clientGrid = serverGrid.clone();

    serverGrid.enableDeltaTracking();
    serverGrid.set(20, 16, 20, VoxelMaterial.CHARRED);
    serverGrid.set(20, 16, 20, VoxelMaterial.CHARRED); // no-op should not emit duplicate
    serverGrid.carveCrater({ x: 32, y: 16, z: 32 }, 4.5);
    // Floating 1-voxel speck above a second crater to exercise speck pruning
    serverGrid.set(36, 17, 36, VoxelMaterial.ROCK);
    serverGrid.carveCrater({ x: 36, y: 15, z: 36 }, 2.2);

    const deltas = serverGrid.drainVoxelDeltas();
    expect(deltas.length).toBeGreaterThan(0);
    expect(deltas.length % 2).toBe(0);
    expect(serverGrid.drainVoxelDeltas()).toHaveLength(0);

    clientGrid.drainDirtyChunks();
    clientGrid.applyVoxelDeltas(deltas);
    expect(clientGrid.drainDirtyChunks().length).toBeGreaterThan(0);
    expect(Array.from(clientGrid.rawData())).toEqual(Array.from(serverGrid.rawData()));
  });

  it('FogOfWar tracks per-team dirty changes and supports replaceTeamGrid for remote clients', () => {
    const fog = new FogOfWar(2, true, 18, 64, 64);
    expect(fog.consumeTeamDirty(0)).toBe(true); // initial state dirty
    expect(fog.consumeTeamDirty(0)).toBe(false);

    fog.addTemporaryReveal(0, { x: 20, y: 10, z: 20 }, 6, 2.0);
    expect(fog.consumeTeamDirty(0)).toBe(true);
    expect(fog.consumeTeamDirty(1)).toBe(false);

    const remoteFog = new FogOfWar(2, true, 18, 64, 64);
    const srcGrid = new Uint8Array(fog.getGrid(0)!);
    remoteFog.replaceTeamGrid(0, srcGrid);
    expect(remoteFog.getCellState(0, 20, 20)).toBe(FOG_VISIBLE);
    srcGrid[0] = FOG_EXPLORED; // mutating source buffer must not mutate internal grid
    expect(remoteFog.getCellState(0, 0, 0)).not.toBe(FOG_EXPLORED);
  });

  it('MatchEngine satisfies MatchView and clamps setActiveAim while respecting phase/tool locks', () => {
    const grid = makeFlatGrid(14);
    const config: MatchConfig = {
      seed: 'aim-hook',
      preset: 'archipelago',
      biome: 'temperate',
      turnSeconds: 45,
      suddenDeathRound: 10,
      suddenDeathOneHp: false,
      crateIntervalTurns: 3,
      teams: [
        { name: 'Red', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
        { name: 'Blue', color: TEAM_COLORS[1], isCpu: true, cpuDifficulty: 'normal', nations: ['usa'] },
      ],
    };
    const engine = new MatchEngine(config, grid);
    const view: MatchView = engine;
    expect(view.getLocalTeamIndex()).toBeNull();
    expect(view.isLocalPlayerControllingTurn()).toBe(true);

    // Ignored during TURN_INTRO
    const active = engine.getActiveUnit()!;
    const initialYaw = active.aimYaw;
    engine.setActiveAim(1.25, 0.5);
    expect(active.aimYaw).toBe(initialYaw);

    // Applied and clamped during ACTING
    for (let i = 0; i < 60 && engine.phase !== 'ACTING'; i++) {
      engine.step({ moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false }, FIXED_DT);
    }
    expect(engine.phase).toBe('ACTING');
    engine.setActiveAim(1.25, 99);
    expect(active.aimYaw).toBeCloseTo(1.25, 5);
    expect(active.aimPitch).toBeCloseTo(AIM_PITCH_MAX, 5);
    engine.setActiveAim(-0.75, -99);
    expect(active.aimPitch).toBeCloseTo(AIM_PITCH_MIN, 5);

    // Ignored for NaN
    engine.setActiveAim(Number.NaN, 0.2);
    expect(active.aimYaw).toBeCloseTo(-0.75, 5);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/net/voxel-delta.test.ts`
Expected: FAIL (`enableDeltaTracking is not a function`, `consumeTeamDirty is not a function`, `setActiveAim is not a function`).

- [ ] **Step 4: Implement `MatchView`, `VoxelGrid` delta hooks, `FogOfWar` dirty/replace hooks, and `MatchEngine.setActiveAim`**

In `src/sim/game/Types.ts`, add `export interface MatchView` (at end of file):
```ts
export interface MatchView {
  readonly grid: import('../voxel/VoxelGrid').VoxelGrid;
  readonly config: MatchConfig;
  readonly fog: import('./FogOfWar').FogOfWar;
  readonly phase: TurnPhase;
  readonly roundNumber: number;
  readonly turnCount: number;
  readonly waterLevel: number;
  readonly suddenDeathActive: boolean;
  readonly wind: WindState;
  readonly teams: readonly TeamState[];
  readonly units: readonly UnitState[];
  readonly projectiles: readonly ProjectileState[];
  readonly mines: readonly MineState[];
  readonly crates: readonly CrateState[];
  readonly fireEmbers: readonly FireEmberState[];
  readonly gasClouds: readonly GasCloudState[];
  readonly activeTeamIndex: number;
  readonly activeUnitId: string | null;
  readonly turnTimer: number;
  readonly retreatTimer: number;
  readonly selectedWeapon: WeaponId;
  readonly fuseSeconds: number;
  readonly isCharging: boolean;
  readonly chargeRatio: number;
  readonly shotgunShotsLeft: number;
  readonly activeTool: ActiveToolState | null;
  readonly jetpackUsedThisTurn: boolean;
  readonly homingTarget: Vec3 | null;
  readonly winnerTeamIndex: number | null;
  readonly isDraw: boolean;
  readonly stats: MatchStats;
  getActiveUnit(): UnitState | null;
  getTeamTotalHp(teamIndex: number): number;
  getViewerTeamIndex(): number | null;
  getLocalTeamIndex(): number | null;
  isLocalPlayerControllingTurn(): boolean;
  getHazardFocusPoint(): Vec3 | null;
  validateTeleportTarget(
    hitPoint: Vec3,
    hitNormal: Vec3,
    viewerTeam: number | null,
  ): { valid: boolean; landingPos: Vec3 };
}
```

In `src/sim/voxel/VoxelGrid.ts`:
- Add `private deltaMap: Map<number, number> | null = null;`
- Add `private writeVoxel(idx: number, mat: VoxelMaterial): void { if (this.data[idx] === mat) return; this.data[idx] = mat; if (this.deltaMap !== null) this.deltaMap.set(idx, mat); }`
- Use `this.writeVoxel(idx, mat)` in `set()` and all 3 mutation sites in `carveCrater()`.
- Add `enableDeltaTracking(): void`, `drainVoxelDeltas(): number[]`, and `applyVoxelDeltas(deltas: readonly number[]): void` (computing `ix`, `iz` from `idx` and calling `markVoxelBorderDirty(ix, iz)`).

In `src/sim/game/FogOfWar.ts`:
- Add `private readonly dirtyTeams: boolean[];` initialized to `true` per team.
- In `update()`, snapshot previous cell value during downgrade + `stampCircle` so `this.dirtyTeams[t] = true` whenever any byte in `this.grids[t]` actually changed (compare previous copy or track changes inside `downgrade` + `stampCircle` — simplest and exact: before downgrading grid `t`, keep a tiny `prevGrid` scratch buffer per team or compare byte-by-byte after step 5 so downgrading `2 -> 1` and re-stamping `1 -> 2` on stationary units does **NOT** falsely mark dirty!).
- Add `consumeTeamDirty(teamIndex: number): boolean` and `replaceTeamGrid(teamIndex: number, data: Uint8Array): void` (validating `data.length === this.sizeX * this.sizeZ`, copying via `.set(data)`, setting `dirtyTeams[teamIndex] = true`).

In `src/sim/game/MatchEngine.ts`:
- Declare `export class MatchEngine implements MatchView`.
- Add:
  ```ts
  getLocalTeamIndex(): number | null {
    return null;
  }

  isLocalPlayerControllingTurn(): boolean {
    const activeTeam = this.teams[this.activeTeamIndex];
    return Boolean(activeTeam && !activeTeam.isCpu);
  }

  setActiveAim(yaw: number, pitch: number): void {
    if (this.phase !== 'ACTING' && this.phase !== 'RETREAT') return;
    if (this.activeTool?.kind === 'smg' || this.activeTool?.kind === 'drill') return;
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return;
    const active = this.getActiveUnit();
    if (!active || !active.alive) return;
    active.aimYaw = yaw;
    active.aimPitch = Math.max(AIM_PITCH_MIN, Math.min(AIM_PITCH_MAX, pitch));
  }
  ```

- [ ] **Step 5: Run tests to verify pass**

Run: `npx vitest run tests/net/voxel-delta.test.ts`
Expected: PASS (3/3 tests).

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json vite.config.ts .gitignore tsconfig.server.json scripts/dev-mp.mjs src/sim/game/Types.ts src/sim/voxel/VoxelGrid.ts src/sim/game/FogOfWar.ts src/sim/game/MatchEngine.ts tests/net/voxel-delta.test.ts
git commit -m "feat(sim,net): add server tooling, MatchView interface, VoxelGrid delta tracking, and FogOfWar sync hooks"
```

---

### Task 2: Shared Wire Protocol & Strict Runtime Validators (`src/net/Protocol.ts`)

**Files:**
- Create: `src/net/Protocol.ts`
- Test: `tests/net/protocol.test.ts`

**Interfaces:**
- Consumes: types from `src/sim/game/Types.ts` (`BiomeId`, `CpuDifficulty`, `IslandPreset`, `MapSizeId`, `MatchConfig`, `MatchStats`, `SimEvent`, `TurnPhase`, `UnitState`, `Vec3`, `WeaponId`, `WindState`, `ProjectileState`, `MineState`, `CrateState`, `FireEmberState`, `GasCloudState`, `ActiveToolState`), `WEAPONS` from `src/sim/game/Weapons.ts`, `ROSTER` from `src/sim/game/Roster.ts`.
- Produces:
  - Constants: `MAX_WS_PAYLOAD_BYTES = 2_621_440`, `ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'`, `ROOM_CODE_LENGTH = 6`, `MAX_PLAYER_NAME_LEN = 20`, `MAX_TEAM_NAME_LEN = 20`.
  - Types: `ClientMessage`, `ServerMessage`, `RoomStatePayload`, `RoomTeamSlotState`, `RoomPlayerPublicState`, `CustomMapSummary`, `RoomConfigSummary`, `TeamSnapshot`, `FilteredMatchSnapshot`, `MatchTerrainInit`, `ClientActionPayload`, `ClientInputPayload`.
  - Functions: `parseClientMessage(raw: string): { ok: true; msg: ClientMessage } | { ok: false; error: string }`, `parseServerMessage(raw: string): { ok: true; msg: ServerMessage } | { ok: false; error: string }`, `sanitizeDisplayName(raw: unknown, fallback: string, maxLen?: number): string`, `isValidRoomCode(code: unknown): code is string`.

- [ ] **Step 1: Write failing tests in `tests/net/protocol.test.ts`**

Create `tests/net/protocol.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import {
  MAX_WS_PAYLOAD_BYTES,
  isValidRoomCode,
  parseClientMessage,
  parseServerMessage,
  sanitizeDisplayName,
} from '../../src/net/Protocol';

describe('Network Protocol Validators', () => {
  it('accepts valid client lobby, input, and action messages', () => {
    const create = parseClientMessage(JSON.stringify({ type: 'create_room', playerName: '  Poland  ' }));
    expect(create.ok).toBe(true);
    if (create.ok && create.msg.type === 'create_room') {
      expect(create.msg.playerName).toBe('Poland');
    }

    const join = parseClientMessage(
      JSON.stringify({ type: 'join_room', roomCode: 'k7m4qx', playerName: 'Germany', reconnectToken: 'abc123' }),
    );
    expect(join.ok).toBe(true);
    if (join.ok && join.msg.type === 'join_room') {
      expect(join.msg.roomCode).toBe('K7M4QX');
      expect(join.msg.reconnectToken).toBe('abc123');
    }

    const input = parseClientMessage(
      JSON.stringify({
        type: 'input',
        seq: 42,
        moveX: 2.5,
        moveZ: -2.5,
        jumpPressed: true,
        jumpHeld: false,
        firePressed: true,
        fireHeld: true,
        aimMode: 'absolute',
        aimYaw: 1.2,
        aimPitch: 0.3,
      }),
    );
    expect(input.ok).toBe(true);
    if (input.ok && input.msg.type === 'input') {
      // Horizontal movement clamped to [-1, 1]
      expect(input.msg.moveX).toBe(1);
      expect(input.msg.moveZ).toBe(-1);
    }

    const action = parseClientMessage(
      JSON.stringify({
        type: 'action',
        action: { kind: 'fire_napalm_strike', target: { x: 40, y: 16, z: 40 }, sweepYaw: 0.5 },
      }),
    );
    expect(action.ok).toBe(true);
  });

  it('rejects malformed JSON, oversized payloads, invalid weapons, NaN coordinates, and invalid room codes', () => {
    expect(parseClientMessage('{bad json').ok).toBe(false);
    expect(parseClientMessage('x'.repeat(MAX_WS_PAYLOAD_BYTES + 10)).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ type: 'unknown_msg' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ type: 'join_room', roomCode: '0O1I!!', playerName: 'A' })).ok).toBe(false);
    expect(
      parseClientMessage(
        JSON.stringify({ type: 'action', action: { kind: 'select_weapon', weaponId: 'orbital_nuke' } }),
      ).ok,
    ).toBe(false);
    expect(
      parseClientMessage(
        JSON.stringify({
          type: 'input',
          seq: 1,
          moveX: Number.NaN,
          moveZ: 0,
          jumpPressed: false,
          jumpHeld: false,
          firePressed: false,
          fireHeld: false,
          aimMode: 'absolute',
          aimYaw: 0,
          aimPitch: 0,
        }),
      ).ok,
    ).toBe(false);
    expect(isValidRoomCode('K7M4QX')).toBe(true);
    expect(isValidRoomCode('K7M4Q0')).toBe(false); // 0 excluded from alphabet
    expect(sanitizeDisplayName('   <b>Evil</b>   ', 'Player', 10)).toBe('<b>Evil</b');
  });

  it('validates server pong, notice, error, and session_assigned messages', () => {
    const sess = parseServerMessage(
      JSON.stringify({
        type: 'session_assigned',
        roomCode: 'K7M4QX',
        playerId: 'p1',
        reconnectToken: 'deadbeef',
        localTeamIndex: 0,
      }),
    );
    expect(sess.ok).toBe(true);
    expect(parseServerMessage(JSON.stringify({ type: 'pong', clientTime: 12345 })).ok).toBe(true);
    expect(parseServerMessage(JSON.stringify({ type: 'error', code: 'ROOM_FULL', message: 'Full' })).ok).toBe(true);
    expect(parseServerMessage(JSON.stringify({ type: 'bogus' })).ok).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/net/protocol.test.ts`
Expected: FAIL (cannot resolve `../../src/net/Protocol`).

- [ ] **Step 3: Implement `src/net/Protocol.ts`**

Implement every message type from Spec Section 3.1 & 3.2 with strict runtime type guards (`isRecord`, `isFiniteNumber`, `isVec3`, `isWeaponId`, `isNationId`, `isBiome`, `isPreset`, `isMapSize`, `isCpuDifficulty`, `parseClientAction`), clamping `moveX`/`moveZ` to `[-1, 1]`, normalizing `roomCode` to uppercase, validating against `ROOM_CODE_ALPHABET`, and checking `raw.length <= MAX_WS_PAYLOAD_BYTES` before `JSON.parse`.

- [ ] **Step 4: Run test to verify pass**

Run: `npx vitest run tests/net/protocol.test.ts`
Expected: PASS (3/3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/net/Protocol.ts tests/net/protocol.test.ts
git commit -m "feat(net): add shared WebSocket wire protocol and runtime validators"
```

---

### Task 3: Server-Side Fog-of-War Snapshot & Event Redactor (`src/net/FogFilter.ts`)

**Files:**
- Create: `src/net/FogFilter.ts`
- Test: `tests/net/fog-filter.test.ts`

**Interfaces:**
- Consumes: `MatchEngine`, `FogOfWar`, `encodeVoxelsRle`, `decodeVoxelsRle`, `encodeBase64`, `decodeBase64` (`src/sim/editor/CustomMapFormat.ts`), `FilteredMatchSnapshot`, `TeamSnapshot` (`src/net/Protocol.ts`).
- Produces:
  - `buildTeamSnapshot(engine: MatchEngine, viewerTeamIndex: number): FilteredMatchSnapshot`
  - `filterTeamEvents(engine: MatchEngine, events: readonly SimEvent[], viewerTeamIndex: number): SimEvent[]`
  - `encodeFogGridRle(fog: FogOfWar, teamIndex: number): string | null`
  - `decodeFogGridRle(b64: string, expectedLength: number): Uint8Array | null`

- [ ] **Step 1: Write failing tests in `tests/net/fog-filter.test.ts`**

Create `tests/net/fog-filter.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import {
  FIXED_DT,
  TEAM_COLORS,
  VoxelMaterial,
  type MatchConfig,
  type SimEvent,
} from '../../src/sim/game/Types';
import {
  buildTeamSnapshot,
  decodeFogGridRle,
  encodeFogGridRle,
  filterTeamEvents,
} from '../../src/net/FogFilter';

function setupFogMatch(): MatchEngine {
  const grid = new VoxelGrid(128, 64, 128);
  for (let x = 10; x < 118; x++) {
    for (let z = 10; z < 118; z++) {
      for (let y = 0; y <= 14; y++) {
        grid.set(x, y, z, y === 0 ? VoxelMaterial.BEDROCK : VoxelMaterial.GRASS);
      }
    }
  }
  const config: MatchConfig = {
    seed: 'fog-filter-test',
    preset: 'archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 10,
    suddenDeathOneHp: false,
    crateIntervalTurns: 3,
    fogOfWar: true,
    fogVisionRadius: 20,
    teams: [
      { name: 'Allies', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
      { name: 'Axis', color: TEAM_COLORS[1], isCpu: false, cpuDifficulty: 'normal', nations: ['germany'] },
    ],
  };
  const engine = new MatchEngine(config, grid);
  // Place Team 0 far away from Team 1 (> 70 voxels apart, outside 20v vision)
  engine.units[0].pos = { x: 24.5, y: 16.2, z: 24.5 };
  engine.units[1].pos = { x: 100.5, y: 16.2, z: 100.5 };
  engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
  for (let i = 0; i < 60 && engine.phase !== 'ACTING'; i++) {
    engine.step({ moveX: 0, moveZ: 0, jump: false, aimDeltaYaw: 0, aimDeltaPitch: 0, fireHeld: false }, FIXED_DT);
  }
  return engine;
}

describe('Server-side FogFilter', () => {
  it('omits hidden enemy units, redacts opponent weapon/ammo/charge/activeUnitId, and preserves team totalHp', () => {
    const engine = setupFogMatch();
    // Switch active turn to Team 1 (hidden from Team 0)
    engine.activeTeamIndex = 1;
    engine.activeUnitId = engine.units[1].id;
    engine.selectWeapon('holy_grenade');
    engine.isCharging = true;
    engine.chargeRatio = 0.7;

    const snap0 = buildTeamSnapshot(engine, 0);
    // Team 0 must NOT see Team 1's hidden unit or activeUnitId or secret weapon
    expect(snap0.units.map((u) => u.teamIndex)).toEqual([0]);
    expect(snap0.activeUnitId).toBeNull();
    expect(snap0.selectedWeapon).toBe('bazooka');
    expect(snap0.isCharging).toBe(false);
    expect(snap0.chargeRatio).toBe(0);
    // Team 0 sees own ammo, opponent ammo redacted, team totalHp preserved
    expect(Object.keys(snap0.teams[0].ammo).length).toBeGreaterThan(0);
    expect(Object.keys(snap0.teams[1].ammo)).toHaveLength(0);
    expect(snap0.teams[1].totalHp).toBe(100);

    // Team 1 sees its own active unit & secret weapon
    const snap1 = buildTeamSnapshot(engine, 1);
    expect(snap1.activeUnitId).toBe(engine.units[1].id);
    expect(snap1.selectedWeapon).toBe('holy_grenade');
    expect(snap1.isCharging).toBe(true);
  });

  it('filters hidden SimEvents and reveals everything when phase === MATCH_OVER', () => {
    const engine = setupFogMatch();
    const hiddenEvents: SimEvent[] = [
      { type: 'JUMP', pos: { x: 100.5, y: 16.2, z: 100.5 } },
      { type: 'FIRE_TICK', unitId: engine.units[1].id, pos: { x: 100.5, y: 16.2, z: 100.5 }, amount: 4 },
      { type: 'TURN_STARTED', teamIndex: 1, unitId: engine.units[1].id, roundNumber: 1 },
      { type: 'JUMP', pos: { x: 24.5, y: 16.2, z: 24.5 } },
    ];
    const filteredForTeam0 = filterTeamEvents(engine, hiddenEvents, 0);
    expect(filteredForTeam0.map((e) => e.type)).toEqual(['TURN_STARTED', 'JUMP']);
    // TURN_STARTED for hidden enemy must redact unitId so it doesn't leak nation
    expect(filteredForTeam0[0].type === 'TURN_STARTED' && filteredForTeam0[0].unitId).toBe('');

    // MATCH_OVER disables redaction so Victory Podium renders all units
    engine.phase = 'MATCH_OVER';
    engine.winnerTeamIndex = 1;
    const endSnap = buildTeamSnapshot(engine, 0);
    expect(endSnap.units).toHaveLength(2);
  });

  it('round-trips Fog grid via RLE + Base64 cleanly', () => {
    const engine = setupFogMatch();
    const b64 = encodeFogGridRle(engine.fog, 0);
    expect(b64).not.toBeNull();
    const decoded = decodeFogGridRle(b64!, engine.fog.sizeX * engine.fog.sizeZ);
    expect(decoded).not.toBeNull();
    expect(Array.from(decoded!)).toEqual(Array.from(engine.fog.getGrid(0)!));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/net/fog-filter.test.ts`
Expected: FAIL (cannot resolve `../../src/net/FogFilter`).

- [ ] **Step 3: Implement `src/net/FogFilter.ts`**

Implement `buildTeamSnapshot`, `filterTeamEvents`, `encodeFogGridRle`, and `decodeFogGridRle` following Spec Section 4.1 (note also redacting `TURN_STARTED.unitId` to `''` when the acting unit is hidden from `viewerTeamIndex`, and keeping `stats` on `MATCH_OVER`).

- [ ] **Step 4: Run test to verify pass**

Run: `npx vitest run tests/net/fog-filter.test.ts`
Expected: PASS (3/3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/net/FogFilter.ts tests/net/fog-filter.test.ts
git commit -m "feat(net): add server-side FogFilter for per-team snapshots and events"
```

---

### Task 4: Client-Side `RemoteMatchView`, `NetworkClient` & `ActiveMatchSession`

**Files:**
- Create: `src/net/RemoteMatchView.ts`, `src/net/NetworkClient.ts`, `src/net/MatchSession.ts`
- Test: `tests/net/remote-match-view.test.ts`

**Interfaces:**
- Consumes: `MatchView`, `MatchEngine`, `CpuPlanner`, `VoxelGrid`, `generateIsland`, `FogOfWar`, `decodeBase64`, `decodeVoxelsRle`, `Protocol.ts`, `decodeFogGridRle`.
- Produces:
  - `RemoteMatchView implements MatchView`: `applyMatchInit(init)`, `applyTick(tickMsg)`, `advanceInterpolation(frameDt)`, `setLocalAim(yaw, pitch)`, `drainEvents(): SimEvent[]`.
  - `NetworkClient`: `connect(url?)`, `disconnect(intentional?)`, `send(msg)`, `getSavedSession()`, `clearSavedSession()`, `getPingMs()`, `isConnected()`, event callbacks (`onRoomState`, `onSessionAssigned`, `onMatchInit`, `onMatchTick`, `onNotice`, `onError`, `onConnectionStateChange`).
  - `ActiveMatchSession` + `LocalMatchSession` + `OnlineMatchSession` in `src/net/MatchSession.ts`.

- [ ] **Step 1: Write failing tests in `tests/net/remote-match-view.test.ts`**

Create `tests/net/remote-match-view.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { TEAM_COLORS, VoxelMaterial, type MatchConfig } from '../../src/sim/game/Types';
import { buildTeamSnapshot, encodeFogGridRle } from '../../src/net/FogFilter';
import { RemoteMatchView } from '../../src/net/RemoteMatchView';
import { encodeBase64, encodeVoxelsRle } from '../../src/sim/editor/CustomMapFormat';

function makeInitEngine(): MatchEngine {
  const grid = new VoxelGrid(64, 48, 64);
  for (let x = 8; x < 56; x++) {
    for (let z = 8; z < 56; z++) {
      for (let y = 0; y <= 14; y++) {
        grid.set(x, y, z, y === 0 ? VoxelMaterial.BEDROCK : VoxelMaterial.GRASS);
      }
    }
  }
  grid.enableDeltaTracking();
  const config: MatchConfig = {
    seed: 'rmv-test',
    preset: 'archipelago',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 10,
    suddenDeathOneHp: false,
    crateIntervalTurns: 3,
    fogOfWar: true,
    fogVisionRadius: 24,
    teams: [
      { name: 'Allies', color: TEAM_COLORS[0], isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
      { name: 'Axis', color: TEAM_COLORS[1], isCpu: false, cpuDifficulty: 'normal', nations: ['usa'] },
    ],
  };
  return new MatchEngine(config, grid);
}

describe('RemoteMatchView', () => {
  it('applies RLE match_init, ignores stale ticks, interpolates movement, and snaps on teleport (>6v)', () => {
    const engine = makeInitEngine();
    engine.phase = 'ACTING';
    engine.activeTeamIndex = 0;
    engine.units[0].pos = { x: 20.5, y: 16.2, z: 20.5 };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const view = new RemoteMatchView();
    view.applyMatchInit({
      type: 'match_init',
      snapshotTick: 10,
      localTeamIndex: 0,
      config: engine.config,
      terrain: {
        kind: 'rle',
        sizeX: engine.grid.sizeX,
        sizeY: engine.grid.sizeY,
        sizeZ: engine.grid.sizeZ,
        voxelsRle: encodeBase64(encodeVoxelsRle(engine.grid.rawData())),
      },
      snapshot: buildTeamSnapshot(engine, 0),
      fogRle: encodeFogGridRle(engine.fog, 0),
    });

    expect(view.getLocalTeamIndex()).toBe(0);
    expect(view.isLocalPlayerControllingTurn()).toBe(true);
    expect(view.getViewerTeamIndex()).toBe(0);

    // Stale tick <= 10 must be dropped
    engine.units[0].pos = { x: 23.5, y: 16.2, z: 20.5 };
    view.applyTick({ type: 'match_tick', tick: 9, snapshot: buildTeamSnapshot(engine, 0), events: [] });
    expect(view.units[0].pos.x).toBeCloseTo(20.5, 3);

    // Tick 13 moves unit +2v -> midpoint interpolation at half step
    engine.units[0].pos = { x: 22.5, y: 16.2, z: 20.5 };
    view.applyTick({ type: 'match_tick', tick: 13, snapshot: buildTeamSnapshot(engine, 0), events: [] });
    view.advanceInterpolation(0.025);
    expect(view.units[0].pos.x).toBeGreaterThan(20.6);
    expect(view.units[0].pos.x).toBeLessThan(22.5);

    // Teleport (>6v jump) snaps immediately without smearing
    engine.units[0].pos = { x: 40.5, y: 16.2, z: 40.5 };
    view.applyTick({ type: 'match_tick', tick: 16, snapshot: buildTeamSnapshot(engine, 0), events: [] });
    view.advanceInterpolation(0.001);
    expect(view.units[0].pos.x).toBeCloseTo(40.5, 2);

    // Remote human opponent's turn disables local control while keeping viewer locked to team 0
    engine.activeTeamIndex = 1;
    view.applyTick({ type: 'match_tick', tick: 19, snapshot: buildTeamSnapshot(engine, 0), events: [] });
    expect(view.isLocalPlayerControllingTurn()).toBe(false);
    expect(view.getViewerTeamIndex()).toBe(0);

    // MATCH_OVER clears viewerTeamIndex to null for full Victory Podium reveal
    engine.phase = 'MATCH_OVER';
    view.applyTick({ type: 'match_tick', tick: 22, snapshot: buildTeamSnapshot(engine, 0), events: [] });
    expect(view.getViewerTeamIndex()).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/net/remote-match-view.test.ts`
Expected: FAIL (cannot resolve `../../src/net/RemoteMatchView`).

- [ ] **Step 3: Implement `RemoteMatchView.ts`, `NetworkClient.ts`, and `MatchSession.ts`**

- `src/net/RemoteMatchView.ts`:
  - Implements `MatchView`, holds synced `VoxelGrid`, `FogOfWar`, `prevSnapshot` / `nextSnapshot`, `interpElapsed` / `interpDuration = 0.055`, snaps when an entity ID wasn't in `prevSnapshot` OR `dist > 6.0`, runs pure `validateTeleportTarget` against `this.grid` + `this.fog`, overrides active unit `aimYaw`/`aimPitch` locally when `isLocalPlayerControllingTurn() && activeTool?.kind !== 'smg'`, and exposes `drainEvents()`.
- `src/net/NetworkClient.ts`:
  - Defaults WebSocket URL to `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`, supports custom URL override, `5_000ms` connect timeout returning actionable error (`"Could not reach multiplayer server. Start with 'npm run dev:mp' or 'npm start'."`), persists `cbw_net_session_v1` in `sessionStorage`, pings every `5_000ms` to compute `pingMs`, and auto-reconnects with capped backoff (`1s → 2s → 4s → 5s`) when unexpectedly closed during `PLAYING`.
- `src/net/MatchSession.ts`:
  - `ActiveMatchSession` interface, `LocalMatchSession` (wrapping `MatchEngine` + `CpuPlanner` + `FIXED_DT` accumulator), and `OnlineMatchSession` (wrapping `NetworkClient` + `RemoteMatchView`, sending immediate `input` on digital edge changes + 20Hz steady heartbeat, latching `jumpPressed`/`firePressed`, routing discrete actions to `action` messages).

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/net/remote-match-view.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/net/RemoteMatchView.ts src/net/NetworkClient.ts src/net/MatchSession.ts tests/net/remote-match-view.test.ts
git commit -m "feat(net): add RemoteMatchView interpolation, NetworkClient reconnect, and ActiveMatchSession seam"
```

---

### Task 5: Authoritative Node.js WebSocket Server (`server/GameRoom.ts`, `server/RoomManager.ts`, `server/index.ts`)

**Files:**
- Create: `server/GameRoom.ts`, `server/RoomManager.ts`, `server/index.ts`
- Test: `tests/server/multiplayer-integration.test.ts`

**Interfaces:**
- Consumes: `MatchEngine`, `CpuPlanner`, `VoxelGrid`, `generateIsland`, `findSpawnPoints`, `parseCustomMapJson`, `encodeVoxelsRle`, `encodeBase64`, `Protocol.ts`, `FogFilter.ts`, `ws`, Node `http`/`crypto`/`fs`/`path`.
- Produces:
  - `export interface GameServerOptions { port?: number; host?: string; distDir?: string; graceMs?: number; heartbeatMs?: number; idleLobbyMs?: number; finishedRoomMs?: number; }`
  - `export function createGameServer(options?: GameServerOptions): Promise<{ server: http.Server; wss: WebSocketServer; port: number; roomManager: RoomManager; close: () => Promise<void> }>`

- [ ] **Step 1: Write failing real-WebSocket integration tests in `tests/server/multiplayer-integration.test.ts`**

Create `tests/server/multiplayer-integration.test.ts` covering all 6 scenarios from Spec Section 7.2 using real `ws` clients against `createGameServer({ port: 0, graceMs: 250, heartbeatMs: 60_000 })`:
1. Lobby lifecycle: create room, join by 6-char code, team claim, nation roster update, non-host Ready reset on Host rule change, team shrink rejection when slot occupied, kick, Start Match (2-Human and 4-team 2-Human + 2-CPU).
2. Real multi-turn combat over WebSocket: Player 1 selects Bazooka, aims, charges, fires -> both clients receive matching `voxelDeltas` & `EXPLOSION` events -> turn hands off to Player 2 -> Player 2 fires cleanly.
3. End-to-end wire-level Fog of War leak test: inspect raw WS JSON strings sent to Player 1 during Player 2's hidden turn -> assert Player 2's unit coordinates, `holy_grenade`, and hidden `JUMP` event NEVER appear in Player 1's wire messages until revealed.
4. Custom `.cbmap` upload & sync: Host sends `set_custom_map`; assert `room_state` has only `customMapSummary` (no raw voxels) and Guest's `match_init` decodes to a bit-identical `VoxelGrid`.
5. Mid-match disconnect, reconnect within grace, CPU takeover after grace (`graceMs: 250`), safe `pendingHumanReclaim` at `TURN_END`, intentional `leave_room` immediate CPU handoff, and Host migration.
6. `MATCH_OVER` full unit/stats reveal + Host `rematch` returning connected players to `LOBBY`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/server/multiplayer-integration.test.ts`
Expected: FAIL (cannot resolve `../../server/index`).

- [ ] **Step 3: Implement `server/GameRoom.ts`, `server/RoomManager.ts`, and `server/index.ts`**

- `server/GameRoom.ts`:
  - Full `LOBBY → PLAYING → MATCH_OVER → LOBBY` state machine with `setInterval` fixed `60Hz` simulation (using `Date.now()` accumulator clamped to `MAX_ACCUMULATOR = 0.1`), `20Hz` (every 3 ticks) fog-filtered `match_tick` broadcast + immediate push on phase transitions / weapon fire / explosions / `voxelDeltas`.
  - Rising-edge `jumpPressed` & `firePressed` latching for 1 server tick so fast taps never drop.
  - `set_custom_map` validation via `parseCustomMapJson()` + `findSpawnPoints(grid, 2, map.waterLevel, createRng('validate'))`.
  - Disconnect handling: `LOBBY`/`MATCH_OVER` immediate removal + Host migration; `PLAYING` unexpected drop cancels charge, clears input, caps turn timer to `Math.min(turnTimer, 10)`, starts `graceMs` timer -> Normal CPU takeover + Host migration -> safe `pendingHumanReclaim` at `TURN_END` if player later reconnects; `PLAYING` intentional `leave_room` skips grace and immediately hands off to Normal CPU; pauses 60Hz loop when 0 humans connected and evicts room if all grace timers expire.
- `server/RoomManager.ts`:
  - `crypto.randomBytes` 6-char codes, `crypto.timingSafeEqual` token verification, max `32` rooms, per-socket token bucket (`60` burst / `35/s` sustained), per-socket failed `join_room` cap (`10/min`), heartbeat ping/pong (`heartbeatMs`), idle lobby/finished eviction.
- `server/index.ts`:
  - `createGameServer(options)` + CLI entrypoint guarded by `process.argv[1]` check so importing `server/index.ts` in Vitest never auto-binds port 8787!
  - Traversal-safe static file server for `dist/` via `fileURLToPath(import.meta.url)` + `resolved.startsWith(distRoot + path.sep)` + allowlisted MIME types.

- [ ] **Step 4: Run integration tests & typecheck**

Run: `npx vitest run tests/server/multiplayer-integration.test.ts && npm run typecheck`
Expected: PASS (all integration tests green, 0 TypeScript errors across both `tsconfig.json` and `tsconfig.server.json`).

- [ ] **Step 5: Commit**

```bash
git add server/GameRoom.ts server/RoomManager.ts server/index.ts tests/server/multiplayer-integration.test.ts
git commit -m "feat(server): add authoritative Node.js WebSocket server, RoomManager, and GameRoom"
```

---

### Task 6: Adapt Renderers & Existing UI Overlays for `MatchView` & Online Mode

**Files:**
- Modify: `src/render/HybridCamera.ts`, `src/render/EffectsRenderer.ts`, `src/ui/MatchHud.ts`, `src/ui/EndOverlay.ts`, `src/ui/SetupOverlay.ts`
- Test: `tests/ui/ui-overlays.test.ts`

**Interfaces:**
- Consumes: `MatchView` (`src/sim/game/Types.ts`).
- Produces:
  - `HybridCamera.update(camera, view: MatchView | null, grid, dt)` using `view.isLocalPlayerControllingTurn()`.
  - `EffectsRenderer.syncEntities(view: MatchView, ...)` using `view.isLocalPlayerControllingTurn()`.
  - `MatchHud.update(view: MatchView, camMode, muted, fpsActive?, fpsTargetDistance?, netStatus?: { roomCode: string; pingMs: number | null; bannerText?: string | null })`.
  - `EndOverlay.showPause(volume, muted, isCustomMap?, opts?: { isOnline?: boolean })` and `EndOverlay.showMatchOver(view: MatchView, opts?: { isOnline?: boolean; isHost?: boolean })` with `onReturnToLobby?: () => void` callback.
  - `SetupOverlayCallbacks` gains `onOpenMultiplayer?: () => void` and `onRejoinRoom?: () => void`; `SetupOverlay.setRejoinRoomCode(code: string | null)`.

- [ ] **Step 1: Write failing tests in `tests/ui/ui-overlays.test.ts`**

Add a `describe('Online Multiplayer UI adaptations')` block in `tests/ui/ui-overlays.test.ts` testing:
1. `MatchHud`: when `isLocalPlayerControllingTurn()` is `false` for a remote human team (`isCpu: false`), weapon slots/Arsenal/Skip are disabled, top-center shows `"<TeamName>'s Turn"`, top-left shows `"<TeamName> · Hidden"` when `activeUnitId === null`, and `netStatus` renders `ROOM K7M4QX · 24ms` + disconnect banner.
2. `EndOverlay`: `showPause(..., { isOnline: true })` hides `Restart`/`New Island`/`Edit Map` and shows `Leave Match` + `"Match continues live on server"`; `showMatchOver(view, { isOnline: true, isHost: true })` shows `Return to Lobby` & `Leave Room`, while `{ isOnline: true, isHost: false }` disables `Waiting for Host...`.
3. `SetupOverlay`: clicking `Online Multiplayer` fires `onOpenMultiplayer`, and `setRejoinRoomCode('K7M4QX')` reveals the Rejoin banner firing `onRejoinRoom`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/ui-overlays.test.ts`
Expected: FAIL on the new assertions.

- [ ] **Step 3: Implement updates in `HybridCamera.ts`, `EffectsRenderer.ts`, `MatchHud.ts`, `EndOverlay.ts`, `SetupOverlay.ts`**

Update each file cleanly with `MatchView` parameter types and `isLocalPlayerControllingTurn()` checks.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/ui/ui-overlays.test.ts tests/render/hybrid-camera.test.ts tests/render/effects-renderer.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/render/HybridCamera.ts src/render/EffectsRenderer.ts src/ui/MatchHud.ts src/ui/EndOverlay.ts src/ui/SetupOverlay.ts tests/ui/ui-overlays.test.ts
git commit -m "feat(render,ui): adapt HybridCamera, EffectsRenderer, MatchHud, EndOverlay, and SetupOverlay for MatchView and online mode"
```

---

### Task 7: Lobby Overlay UI & Styling (`src/ui/LobbyOverlay.ts`, `src/style.css`)

**Files:**
- Create: `src/ui/LobbyOverlay.ts`
- Modify: `src/style.css`
- Test: `tests/ui/lobby-overlay.test.ts`

**Interfaces:**
- Consumes: `RoomStatePayload`, `CustomMapMeta`, `ROSTER`, `getMiniFlagDataUrl`, `MAP_SIZE_PRESETS`, `TEAM_COLORS`.
- Produces:
  - `export interface LobbyOverlayCallbacks { onCreateRoom(playerName, serverUrl?); onJoinRoom(roomCode, playerName, serverUrl?); onLeaveRoom(); onUpdateConfig(patch); onSelectCustomMap(mapId: string | null); onImportCustomMapFile(rawJson: string); onSelectTeam(teamIndex: number); onUpdateTeamRoster(name: string, nations: string[]); onSetReady(ready: boolean); onKickPlayer(playerId: string); onStartMatch(); onBackToSetup(); }`
  - `export class LobbyOverlay`: `show(prefillJoinCode?)`, `hide()`, `isOpen()`, `setConnectionStatus(text, isError?)`, `setCustomMaps(maps: readonly CustomMapMeta[])`, `syncRoomState(room: RoomStatePayload, localPlayerId: string)`, `dispose()`.

- [ ] **Step 1: Write failing tests in `tests/ui/lobby-overlay.test.ts`**

Create `tests/ui/lobby-overlay.test.ts` using the repo's fake DOM harness (matching `tests/ui/ui-overlays.test.ts`) verifying:
- Entry view: Create Room & Join Room callbacks, `?join=CODE` prefill, error display via `.textContent` (verifying `<img onerror=...>` stays literal text, zero XSS).
- Room view: Host sees Start Match (disabled with reason when Guest not ready or empty human slot, enabled when all ready), Host map/rule controls emit `onUpdateConfig`, Guest sees read-only summary + `Custom Map: <Name>` badge + `Ready / Unready` toggle, Team slot Claim/Kick buttons fire callbacks, Copy Room Code button works cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/lobby-overlay.test.ts`
Expected: FAIL (cannot resolve `../../src/ui/LobbyOverlay`).

- [ ] **Step 3: Implement `src/ui/LobbyOverlay.ts` and add styles in `src/style.css`**

Follow the exact pinned-header / scrollable-grid / pinned-footer visual pattern of `SetupOverlay` so it never clips on `992×996` viewports, plus styles for `.hud-net-pill`, `.hud-net-banner`, `.setup-rejoin-banner`, and `.lobby-*` classes.

- [ ] **Step 4: Run test to verify pass**

Run: `npx vitest run tests/ui/lobby-overlay.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/LobbyOverlay.ts src/style.css tests/ui/lobby-overlay.test.ts
git commit -m "feat(ui): add LobbyOverlay and multiplayer HUD styling"
```

---

### Task 8: Wire `main.ts` to `ActiveMatchSession` + `LobbyOverlay`, Full Suite Verification & Live 2-Tab Browser Multiplayer Playtest

**Files:**
- Modify: `src/main.ts`

**Interfaces:**
- Consumes: `ActiveMatchSession`, `LocalMatchSession`, `OnlineMatchSession`, `NetworkClient`, `LobbyOverlay`, updated `SetupOverlay`/`MatchHud`/`EndOverlay`/`HybridCamera`/`EffectsRenderer`.
- Produces: Complete end-to-end local + online CountryBall Warfare 3D application.

- [ ] **Step 1: Refactor `main.ts` match lifecycle to use `ActiveMatchSession` & wire `LobbyOverlay`**

Key wiring invariants in `src/main.ts`:
1. Extend `appMode` to `'setup' | 'lobby' | 'editor' | 'match'`.
2. Replace direct `engine` / `cpuPlanner` calls inside match loop & input handlers with `session: ActiveMatchSession | null` (`const view = session?.view ?? null;`).
3. Make `syncAllUnitVisuals()` lazily create missing `CountryballMesh` + `NameplateSprite` entries whenever a newly revealed `unit.id` appears in `view.units`, and hide (`visible = false`) any cached `unitVisuals` absent from `view.units`.
4. On `NetworkClient` `onMatchInit`: switch `appMode = 'match'`, resize board via `ensureBoardSize()`, set biome, sync dirty chunks (`diorama.mesher.syncDirtyChunks(view.grid)`), call `diorama.fogTexture.setEnabled(viewerTeam !== null)` + `diorama.fogTexture.resetImmediate(...)`, call `hybridCamera.resetOrbit()` and recenter on active/own unit, show `MatchHud`, hide `LobbyOverlay` & `SetupOverlay`.
5. Keep online `[Esc]` Pause menu non-blocking for server ticks (still tick `OnlineMatchSession` interpolation & process server events while local Pause menu is open, only blocking local keyboard/mouse weapon inputs).
6. Support `?join=<CODE>` URL parameter to auto-open `LobbyOverlay` prefilled, and check `networkClient.getSavedSession()` on load to show the `Rejoin Room <CODE>` banner (auto-attempting silent rejoin if the user refreshed mid-match).
7. Cleanly dispose `OnlineMatchSession` & send `leave_room` on `Leave Match` / `Leave Room`; handle Host `rematch` transitioning back to `LobbyOverlay`.

- [ ] **Step 2: Run full typecheck, full unit & integration test suite, and production build**

Run:
```bash
npm run typecheck
npm test
npm run build
```
Expected:
- `typecheck`: 0 errors across client (`tsconfig.json`) and server (`tsconfig.server.json`).
- `npm test`: ALL test suites passing (existing 24 suites + all new `tests/net/`, `tests/server/`, `tests/ui/lobby-overlay.test.ts` suites).
- `npm run build`: clean Vite `dist/` bundle AND clean `dist-server/index.js` bundle.

- [ ] **Step 3: Smoke test production server (`npm start`)**

Run `PORT=8789 node dist-server/index.js`, verify `GET http://127.0.0.1:8789/` returns HTTP 200 HTML, `GET http://127.0.0.1:8789/../../package.json` returns HTTP 404 (traversal guard), and stop server cleanly.

- [ ] **Step 4: Live 2-Tab Browser Multiplayer Verification**

Launch `npm run dev:mp` and verify in two concurrent browser tabs (`Tab 1 = Host`, `Tab 2 = Guest`):
1. Tab 1 opens `Online Multiplayer` → `Create Room` → gets 6-char room code → configures Fog of War ON & 2 Human teams.
2. Tab 2 opens `Online Multiplayer` → enters room code → `Join Room` → edits roster → clicks `Ready`.
3. Tab 1 clicks `Start Match` → both tabs load the exact same island with separate Fog of War views and zero console errors.
4. Tab 1 fires Bazooka / Molotov → both tabs display synchronized explosions/craters → turn hands off cleanly to Tab 2 (Tab 1 shows `"Axis's Turn"` with locked controls, Tab 2 gains control and fires back).
5. Refresh Tab 2 (`F5`) mid-match → Tab 2 seamlessly rejoins with synchronized craters, Fog, and unit HP, zero console/page errors.

- [ ] **Step 5: Commit**

```bash
git add src/main.ts
git commit -m "feat(app): wire OnlineMatchSession, LobbyOverlay, and dynamic Fog visuals into main app"
```
