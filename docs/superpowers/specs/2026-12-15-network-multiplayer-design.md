# CountryBall Warfare 3D — Network Multiplayer Design Spec

**Date:** 2026-12-15
**Status:** Approved Design (Pending Final Spec Review)
**Target PR:** Follow-up PR on `main` (after PR #1)

---

## 1. Overview & Goals

Add real-time, turn-based **Network Multiplayer** to CountryBall Warfare 3D using an **authoritative Node.js WebSocket server** that directly executes the existing pure-TypeScript simulation (`src/sim/`).

### v1 Scope
- **Hosting & Connection:** Self-hosted Node.js WebSocket server (`ws`) running locally, over LAN, or on a VPS. Single-origin setup in dev (Vite `/ws` proxy) and production (Node serves static `dist/` + upgrades `/ws` on one port), with an optional custom server URL override in the UI.
- **Lobbies & Rooms:** Private 6-character room codes (`Create Room` / `Join Room`), supporting `2–4` teams mixing remote Human players and optional CPU bots (`Easy` / `Normal` / `Hard`), with both procedural islands and Host-uploaded custom `.cbmap` maps.
- **True Server-Side Fog of War:** When Fog of War is enabled, hidden enemy units, enemy weapon/ammo/charge/aim state, hidden mines/crates/projectiles/hazards, and unrevealed `SimEvent`s are never sent over the wire to teams that cannot see them.
- **Disconnect & Reconnect:** Browser `sessionStorage` reconnect token with a `60s` mid-match grace window, automatic client reconnect backoff on transient drops, seamless full-state rejoin, safe CPU takeover after grace expiry, and safe next-turn human reclaim.
- **Zero Regression to Single-Player:** Local hotseat, CPU skirmish, Setup 3D preview, and the 3D Voxel Level Editor continue operating identically with zero network dependency.

### Explicit Non-Goals (YAGNI for v1)
- Public matchmaking, ranked ELO, persistent user accounts, or chat moderation.
- WebRTC / NAT traversal / STUN / TURN peer-to-peer relays.
- Full client-side simulation prediction & rollback of `VoxelGrid` / `MatchEngine`.
- Per-team `VoxelGrid` cloning on the server for hidden terrain-delta secrecy (documented trade-off in Section 4.2).

---

## 2. System Architecture & Module Boundaries

### 2.1 Strict Acyclic Dependency DAG

```
src/sim/            Pure TypeScript simulation (ZERO DOM, Three.js, ws, Node, or src/net imports)
  └── Types.ts      Adds narrow read-only MatchView interface satisfied natively by MatchEngine
  └── VoxelGrid.ts  Adds opt-in sparse delta recorder (off by default, zero single-player cost)
  └── FogOfWar.ts   Adds replaceTeamGrid() + per-team dirty flag for efficient fog sync
  └── MatchEngine.ts Adds safe setActiveAim(yaw, pitch) respecting phase/tool locks

src/net/            Transport-agnostic client networking + shared protocol
  ├── Protocol.ts        Message schemas + strict zero-dependency runtime validators (shared with server)
  ├── FogFilter.ts       Pure per-team Fog-of-War snapshot & SimEvent redactor (shared with server)
  ├── RemoteMatchView.ts Implements MatchView on client; 20Hz -> 60fps interpolation + local grid/fog sync
  ├── NetworkClient.ts   Browser WebSocket wrapper (connect timeout, heartbeat, backoff auto-reconnect, sessionStorage token)
  └── MatchSession.ts    Uniform ActiveMatchSession interface + LocalMatchSession & OnlineMatchSession

src/render/ & src/ui/
  ├── HybridCamera.ts, EffectsRenderer.ts, MatchHud.ts, EndOverlay.ts -> accept MatchView
  ├── SetupOverlay.ts    Adds Online Multiplayer button + Rejoin Room banner
  └── LobbyOverlay.ts    Create/Join Room UI + live room lobby over rotating 3D island preview

server/             Node.js authoritative game server (imports src/sim/, src/net/Protocol, src/net/FogFilter, ws, Node builtins)
  ├── index.ts           HTTP static server (dist/) + ws WebSocket server + graceful shutdown
  ├── RoomManager.ts     6-char room code registry, capacity/rate limits, idle cleanup, token lookup
  └── GameRoom.ts        Room state machine (LOBBY -> PLAYING -> MATCH_OVER -> LOBBY), 60Hz sim loop, 20Hz broadcast, grace timers

scripts/
  └── dev-mp.mjs         Launches Vite (--host) + tsx watch server/index.ts with clean SIGINT teardown
```

### 2.2 Client Session Seam (`MatchView` & `ActiveMatchSession`)

To avoid tangling `if (online)` conditionals across `main.ts` (2,848 LOC) and to fix hotseat assumptions across `MatchHud`, `HybridCamera`, and `EffectsRenderer`:

1. **`MatchView` (`src/sim/game/Types.ts`):**
   - Exposes the read-only properties and query helpers consumed by rendering and UI: `config`, `grid`, `fog`, `phase`, `roundNumber`, `turnCount`, `waterLevel`, `suddenDeathActive`, `wind`, `teams`, `units`, `projectiles`, `mines`, `crates`, `fireEmbers`, `gasClouds`, `activeTeamIndex`, `activeUnitId`, `turnTimer`, `retreatTimer`, `selectedWeapon`, `fuseSeconds`, `isCharging`, `chargeRatio`, `shotgunShotsLeft`, `activeTool`, `jetpackUsedThisTurn`, `homingTarget`, `winnerTeamIndex`, `isDraw`, `stats`, `getActiveUnit()`, `getTeamTotalHp(teamIndex)`, `getViewerTeamIndex()`, `getHazardFocusPoint()`, `validateTeleportTarget(...)`.
   - Adds two explicit ownership methods:
     - `getLocalTeamIndex(): number | null` — returns `null` in local hotseat, or the bound team index in online multiplayer.
     - `isLocalPlayerControllingTurn(): boolean` — in `MatchEngine`, returns `!activeTeam?.isCpu`; in `RemoteMatchView`, returns `activeTeamIndex === localTeamIndex && !activeTeam?.isCpu`.
   - `MatchHud`, `HybridCamera`, `EffectsRenderer`, and `main.ts` use `view.isLocalPlayerControllingTurn()` instead of `!activeTeam.isCpu` so remote human turns never unlock local weapon buttons, show enemy weapon/charge HUD, or lock the camera into FPS inside an opponent's countryball.
   - `RemoteMatchView.getViewerTeamIndex()` returns `!this.fog.enabled || this.phase === 'MATCH_OVER' ? null : this.localTeamIndex` (staying locked to the player's own team across all opponent turns, and clearing Fog across the entire battlefield on `MATCH_OVER` so the Victory Podium shows the full island).

2. **`ActiveMatchSession` (`src/net/MatchSession.ts`):**
   - Uniform session interface used by `main.ts`: `readonly mode: 'local' | 'online'`, `readonly view: MatchView`, `step(frameDt: number, humanInput: PlayerInput | null): SimEvent[]`, `selectWeapon`, `cycleWeapon`, `cycleFuse`, `skipTurn`, `cancelCharge`, `setHomingTarget`, `clearHomingTarget`, `detachJetpack`, `executeTeleport`, `fireAirstrike`, `fireNapalmStrike`, `dispose()`.
   - `LocalMatchSession` wraps `MatchEngine` + `CpuPlanner` with the existing `FIXED_DT` accumulator.
   - `OnlineMatchSession` wraps `NetworkClient` + `RemoteMatchView`, sending inputs/commands to the server only when `view.isLocalPlayerControllingTurn()` is true, and ticking client interpolation each render frame.

### 2.3 Opt-In Voxel Delta Tracking (`src/sim/voxel/VoxelGrid.ts`)

`VoxelGrid` gains a minimal, opt-in sparse delta recorder:
- `enableDeltaTracking(): void` allocates `private deltaMap = new Map<number, number>()`.
- The 4 voxel mutation sites (`set()`, and the carve/char/speck-prune writes in `carveCrater()`) record `deltaMap.set(idx, newMat)` when `deltaMap !== null` and the material actually changed.
- `drainVoxelDeltas(): number[]` returns a flat interleaved `[idx0, mat0, idx1, mat1, ...]` array and clears `deltaMap`.
- `applyVoxelDeltas(deltas: readonly number[]): void` applies the flat pairs to `this.data` and marks owning + border chunks dirty via `markVoxelBorderDirty()`.
- Cost in single-player / Level Editor: a single null check (zero allocation, zero runtime overhead). Cost on server: `O(changed voxels)` per crater/tunnel/scorch instead of scanning 5.24M bytes.

---

## 3. Wire Protocol (`src/net/Protocol.ts`)

All messages are UTF-8 JSON frames over WebSocket (`/ws`), validated by strict zero-dependency runtime guards on both ends. Max WebSocket payload is `2.5 MB` (`MAX_WS_PAYLOAD_BYTES = 2_621_440`).

### 3.1 Client → Server Messages

| `type` | Payload | Rules & Validation |
|---|---|---|
| `create_room` | `{ playerName: string }` | Sanitized 1–20 chars. Creates room, assigns Host + Team 0. |
| `join_room` | `{ roomCode: string, playerName: string, reconnectToken?: string }` | 6-char uppercase code. If `reconnectToken` provided, verified via `crypto.timingSafeEqual` against stored token. |
| `leave_room` | `{}` | Intentional leave. In `LOBBY`/`MATCH_OVER`: removes player immediately. In `PLAYING`: skips grace timer and immediately hands team to Normal CPU. |
| `update_room_config` | `{ preset?, biome?, mapSize?, seed?, turnSeconds?, suddenDeathRound?, suddenDeathOneHp?, crateIntervalTurns?, fogOfWar?, fogVisionRadius?, teamSlots?: Array<{ kind: 'human' \| 'cpu', cpuDifficulty?: CpuDifficulty }> }` | Host only, `LOBBY` only. Resets non-host `ready = false`. Rejects shrinking `teamSlots` if dropped slot holds a connected player. |
| `set_custom_map` | `{ mapJson: string \| null }` | Host only, `LOBBY` only. `null` clears back to procedural. Non-null validated via `parseCustomMapJson()` + `findSpawnPoints()` (at least 2 valid dry spawns above `waterLevel`). Resets non-host `ready = false`. |
| `select_team` | `{ teamIndex: number }` | `LOBBY` only. Claims an open `human` slot and frees previous slot. |
| `update_team_roster` | `{ name?: string, nations?: string[] }` | `LOBBY` only. Updates caller's own team name (1–20 chars) and `1–5` valid canon nation IDs. |
| `set_ready` | `{ ready: boolean }` | `LOBBY` only, non-host players. |
| `kick_player` | `{ playerId: string }` | Host only, `LOBBY` only, cannot kick self. Closes target socket with reason. |
| `start_match` | `{}` | Host only, `LOBBY` only. Requires `2–4` teams, ≥ 1 human player, all claimed non-host humans ready, zero unclaimed `human` slots. |
| `rematch` | `{}` | Host only, `MATCH_OVER` only. Transitions room back to `LOBBY` keeping connected players & teams. |
| `input` | `{ seq: number, moveX: number, moveZ: number, jumpPressed: boolean, jumpHeld: boolean, firePressed: boolean, fireHeld: boolean, aimMode: 'absolute' \| 'delta', aimYaw: number, aimPitch: number }` | Accepted **only** during `PLAYING` (`ACTING` / `RETREAT`) from the active team's human socket. Sent at 20Hz steady PLUS immediately on any `fireHeld` / `jump` / movement edge. Rising-edge `jumpPressed` and `firePressed` are latched on server for one 60Hz tick so sub-50ms taps never drop. |
| `action` | `{ kind: 'select_weapon', weaponId } \| { kind: 'cycle_weapon', delta: -1 \| 1 } \| { kind: 'cycle_fuse' } \| { kind: 'skip_turn' } \| { kind: 'cancel_charge' } \| { kind: 'set_homing_target', target: Vec3 } \| { kind: 'clear_homing_target' } \| { kind: 'detach_jetpack' } \| { kind: 'execute_teleport', hitPoint: Vec3, hitNormal: Vec3 } \| { kind: 'fire_airstrike', target: Vec3, sweepYaw: number } \| { kind: 'fire_napalm_strike', target: Vec3, sweepYaw: number }` | Accepted **only** during `PLAYING` from the active team's human socket. All coordinates and angles validated finite and in bounds by `MatchEngine`. |
| `ping` | `{ clientTime: number }` | Server replies immediately with `pong` echoing `clientTime`. |

### 3.2 Server → Client Messages

| `type` | Payload | Notes |
|---|---|---|
| `session_assigned` | `{ roomCode, playerId, reconnectToken, localTeamIndex }` | Sent privately ONLY to the joining/creating socket (never broadcast). |
| `room_state` | `{ roomCode, status: 'LOBBY' \| 'PLAYING' \| 'MATCH_OVER', hostPlayerId, configSummary, customMapSummary: CustomMapSummary \| null, teamSlots: RoomTeamSlotState[], players: RoomPlayerPublicState[] }` | Never includes `reconnectToken` or raw `.cbmap` voxels. Includes `connected`, `graceEndsAt`, `cpuTakeover`, `pendingHumanReclaim`, `ready`. |
| `match_init` | `{ snapshotTick: number, localTeamIndex: number, config: MatchConfig, terrain: { kind: 'procedural', seed, preset, biome, mapSize, waterLevel } \| { kind: 'rle', sizeX, sizeY, sizeZ, voxelsRle: string }, snapshot: FilteredMatchSnapshot, fogRle: string \| null }` | Sent once at match start and on every mid-match reconnect. Client discards any `match_tick` with `tick <= snapshotTick`. |
| `match_tick` | `{ tick: number, snapshot: FilteredMatchSnapshot, events: SimEvent[], voxelDeltas?: number[], fogRle?: string }` | Broadcast at `20Hz` (every 3 server ticks) plus immediate push on phase transitions, weapon fires, and explosions. `voxelDeltas` omitted when empty; `fogRle` (encoded via `CustomMapFormat`'s exported `encodeVoxelsRle` + `encodeBase64`) encoded and sent only when `FogOfWar.consumeTeamDirty(teamIndex)` is true. |
| `notice` | `{ text: string, level: 'info' \| 'warn' }` | Transient room notifications (disconnect countdown, CPU takeover, reclaim next turn, host migration). |
| `error` | `{ code: string, message: string }` | Structured client-displayable errors (`ROOM_NOT_FOUND`, `ROOM_FULL`, `INVALID_TOKEN`, `NOT_READY`, `SLOT_OCCUPIED`, `INVALID_MAP`, `RATE_LIMITED`, etc.). |
| `pong` | `{ clientTime: number }` | Used for live HUD latency readout (`ms`). |

---

## 4. Server-Side Fog of War, Synchronization & Client Interpolation

### 4.1 Server-Side Fog Redaction (`src/net/FogFilter.ts`)

`buildTeamSnapshot(engine, viewerTeamIndex)` and `filterTeamEvents(engine, events, viewerTeamIndex)` enforce true server-side Fog of War whenever `engine.fog.enabled && engine.phase !== 'MATCH_OVER'`:

- **Units:** Include all own-team units (alive or dead) plus enemy units currently `engine.fog.isUnitVisibleToTeam(viewerTeamIndex, unit)`. Hidden enemies are **omitted** from `snapshot.units`.
- **Active Unit ID:** If `activeUnit` belongs to another team and is not visible to `viewerTeamIndex`, set `snapshot.activeUnitId = null` (prevents leaking which enemy nation is acting). `MatchHud` displays `"<TeamName> · Hidden"` when `activeUnit === null` during active turn phases.
- **Turn Secrets:** If `engine.activeTeamIndex !== viewerTeamIndex`, redact `selectedWeapon` to `'bazooka'`, `isCharging = false`, `chargeRatio = 0`, `homingTarget = null`, `fuseSeconds = 3`, `shotgunShotsLeft = 2`, and omit `activeTool` if the active unit is hidden.
- **Team Ammo & Total HP:** Redact opponent `ammo` maps to empty `{}` while including server-computed `totalHp` on each `TeamSnapshot` (matching single-player `MatchHud`'s Worms-style team HP display without exposing hidden individual unit HP).
- **Entities:** Include own-team projectiles plus enemy projectiles whose `pos` is `FOG_VISIBLE`. Include `mines`, `crates`, `fireEmbers`, and `gasClouds` only when `isPointVisible(viewerTeamIndex, entity.pos)`.
- **SimEvents:** Filter every `SimEvent` through the exact visibility rules already verified in `main.ts` (`isSimEventVisuallyRevealed`), keeping global lifecycle events (`TURN_STARTED`, `SUDDEN_DEATH`, `MATCH_ENDED`, overhead `WEAPON_FIRED` airstrike/napalm whistle) and redacting all hidden tactical/impact/hazard/speech/audio events before transmission.
- **Full Reveal on `MATCH_OVER`:** When `engine.phase === 'MATCH_OVER'`, Fog redaction turns off completely so every player receives all units and full match statistics for the Victory Podium (`EndOverlay`).

### 4.2 Terrain Delta Trade-Off
The server maintains **one** authoritative `VoxelGrid` per room (5 MB on Large `256×80×256` maps) rather than 4 per-team terrain copies (20 MB/room). Sparse `voxelDeltas` are broadcast to all clients as terrain is carved/scorched, while the client GPU `FogShader` keeps `UNEXPLORED` terrain masked visually. All gameplay entities, weapons, ammo, aim, and `SimEvent`s remain 100% server-side Fog-protected.

### 4.3 Aiming, Interpolation & Dynamic Unit Visuals (`src/net/RemoteMatchView.ts`, `src/main.ts`)
- **Aiming responsiveness:**
  - When `isLocalPlayerControllingTurn()` is true and `activeTool?.kind !== 'smg'`, the client updates local `aimYaw`/`aimPitch` immediately at 60fps from mouse/keyboard input and sends `aimMode: 'absolute'`. Server applies it via `MatchEngine.setActiveAim(yaw, pitch)` (which enforces finite bounds, `[AIM_PITCH_MIN, AIM_PITCH_MAX]`, and phase/tool locks so `RESOLVING`/`TURN_INTRO`/`smg`/`drill` cannot be overwritten).
  - During an active SMG burst (`activeTool?.kind === 'smg'`), the client sends `aimMode: 'delta'` so server-applied recoil kick stays authoritative without rubber-banding.
- **Entity interpolation (`~60ms` buffer):**
  - `RemoteMatchView` retains `(prevSnapshot, nextSnapshot)` and linearly interpolates positions of `units`, `projectiles`, `crates`, `fireEmbers`, and `gasClouds` at 60fps.
  - Entities snap immediately (no lerp smear) when newly appearing in the snapshot (emerging from Fog or spawning) or when position delta exceeds `6.0` voxels (e.g., `Teleport`).
- **Dynamic unit mesh lifecycle & initial Fog sync (`src/main.ts`):**
  - `syncAllUnitVisuals()` lazily instantiates `CountryballMesh` + `NameplateSprite` whenever a previously unseen `unit.id` enters `view.units` (e.g., enemy emerging from Fog) and sets `visible = false` for any cached `unitVisuals` entry absent from the current snapshot.
  - On `match_init` (including mid-match reconnect), the client decodes/builds `VoxelGrid`, calls `diorama.mesher.syncDirtyChunks(grid)`, populates `FogOfWar.replaceTeamGrid(...)`, and calls `diorama.fogTexture.resetImmediate(...)` so the board never flashes bright for one frame before Fog applies.
- **Local hover feedback:**
  - Placement rings (`Airstrike`, `Napalm Strike`, `Homing Missile`, `Teleport`) validate and render locally at 60fps against `RemoteMatchView.grid` + `RemoteMatchView.fog`, while the server re-validates authoritatively on click.

---

## 5. Lobby, Room Lifecycle, Reconnect & Security (`server/`)

### 5.1 Room Registry & Safety Limits (`server/RoomManager.ts`)
- **Room codes:** 6 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` via `crypto.randomBytes`.
- **Caps & rate limits:** Max `32` concurrent rooms, max `4` human players per room, `2.5 MB` max WS payload, per-socket token bucket (`60` burst / `35/s` sustained), and per-socket failed `join_room` cap (`10` failures/min).
- **Heartbeat & idle eviction:** Server pings every `5s` and closes unresponsive sockets after `15s`. Empty lobbies evict after `60s`; `MATCH_OVER` rooms evict after `10m` (or immediately when all humans leave).
- **Injectable timers for tests:** `RoomManager` / `GameRoom` accept optional `{ graceMs, heartbeatMs, idleLobbyMs }` overrides (defaulting to `60_000`, `5_000`, `60_000`) so automated tests verify timeouts in milliseconds.

### 5.2 Disconnect, Reconnect & CPU Takeover (`server/GameRoom.ts`)
- **Session storage:** Client saves `{ roomCode, reconnectToken, playerName, serverUrl }` in `sessionStorage` under `cbw_net_session_v1` (survives `F5` tab reload and allows testing 2–4 independent players in separate tabs on the same browser).
- **Seat of a closed tab (2026-12-25):** A tab that closes during `PLAYING` also leaves its seat in `localStorage` (`cbw_net_seat_v1`, at most 2 h). A new tab never takes it by itself: only through the Rejoin banner or by joining that room code. The seat of an open tab is never stored, so players in separate tabs stay separate.
- **`MATCH_OVER` disconnects (2026-12-25):** The seat is held for `10s`, so a reload finds the end screen again.
- **`LOBBY` disconnects:** Socket close removes the player immediately (freeing their slot and migrating Host to the oldest remaining connected human if needed).
- **Intentional `leave_room` during `PLAYING`:** Clears `sessionStorage`, immediately converts the player's team to `Normal` CPU (skipping the `60s` wait), and migrates Host immediately if they were Host.
- **Unexpected drop during `PLAYING`:**
  1. Server marks player `connected = false`, sets `graceEndsAt = now + graceMs`, immediately clears held inputs, and calls `engine.cancelCharge()` (no accidental foot-fire or cliff walk).
  2. If it is currently that disconnected player's turn, cap remaining `turnTimer` to `Math.min(turnTimer, 10)` so the room doesn't stall for 45s while still letting a fast reload beat the turn clock. Coming back within the same turn returns the time that was cut (2026-12-25).
  3. Client (`NetworkClient`) keeps the match view open with a `"Connection lost — reconnecting..."` banner (plus a `Leave Match` escape button) and auto-retries `join_room` with `{ roomCode, reconnectToken }` using capped backoff (`1s → 2s → 4s → 5s`).
  4. **Reconnect within `60s`:** Server binds the new socket, clears the grace timer, and sends `room_state` + `match_init` (full RLE `VoxelGrid`, team Fog grid, current snapshot at `snapshotTick`).
  5. **Grace expires (`60s`):** Team flips to `isCpu = true` (`Normal` difficulty), Host migrates if needed, and match continues cleanly.
  6. **Post-takeover human reclaim:** If the player reconnects later before `MATCH_OVER`, they reclaim immediately if their team is not mid-turn; if the takeover CPU is currently executing `ACTING`/`RETREAT`/`RESOLVING`, server sets `pendingHumanReclaim = true`, notifies `"Reclaiming control next turn"`, and hands control back cleanly at `TURN_END`.
  7. **All humans offline:** Server pauses the 60Hz loop while grace timers tick; if all grace timers expire with 0 humans connected, the room closes and frees its `VoxelGrid`.

### 5.3 Static File Serving Safety (`server/index.ts`)
- Resolve `dist/` via `path.dirname(fileURLToPath(import.meta.url))` (compatible with Node 18/20/22+ from both `server/index.ts` and `dist-server/index.js`).
- Strip query strings, resolve with `path.resolve`, strictly assert `resolved.startsWith(distRoot + path.sep)` (preventing directory traversal), serve only allowlisted static MIME types (`.html`, `.js`, `.css`, `.png`, `.svg`, `.ico`, `.json`, `.woff2`), and return clean `404` responses without leaking paths or stack traces.

---

## 6. UI Flows & Dev/Prod Tooling

### 6.1 UI Additions
- **`SetupOverlay.ts`:** Adds `Online Multiplayer` button in the Setup header plus a `Rejoin Room <CODE>` banner when `cbw_net_session_v1` exists in `sessionStorage` (with automatic rejoin attempt on mid-match refresh and silent fallback to Setup if expired).
- **`LobbyOverlay.ts`:**
  - Entry view: Player Name, `Create Room`, `Join Room` (6-char code + optional `?join=CODE` query param auto-fill), collapsible `Server URL` override (defaults to current origin `/ws`), `5s` connect timeout with actionable error (`"Could not reach multiplayer server. Start with 'npm run dev:mp' or 'npm start'."`).
  - Room view over rotating 3D preview: Copyable Room Code pill, Host-editable map/rules (or custom map picker from `CustomMapStore` / `.cbmap` import; Guests see matching biome preview + `"Custom Map: <Name>"` badge until `match_init`), `2–4` Team Slots with claim/kick/Human↔CPU toggles and own-team nation editor, `Ready / Unready` (Guests), `Start Match` (Host).
- **`MatchHud.ts` & `EndOverlay.ts`:**
  - Compact top-right network pill (`ROOM <CODE> · 24ms`) and disconnect/reconnect/reclaim status toast bar.
  - Remote human turns display `"<TeamName>'s Turn"` (or `"<TeamName> · Hidden"` under Fog) with weapon/skip/charge controls disabled.
  - Online `[Esc]` Pause menu (`EndOverlay.showPause(..., { isOnline: true })`) hides `Restart`/`New Island`/`Edit Map` and offers Volume, Mute, and `Leave Match` (explicitly noting the match continues live on the server).
  - Online `EndOverlay.showMatchOver(..., { isOnline: true, isHost })` replaces local restart buttons with `Return to Lobby` (Host triggers `rematch`; Guests see `"Waiting for Host..."`) and `Leave Room`.

### 6.2 Scripts, Dependencies & Config
- **Dependencies:** `ws` (runtime), `@types/ws`, `@types/node`, `tsx` (devDependencies).
- **`tsconfig.server.json`:** Strict Node ESM typecheck config covering `server/**/*.ts`, `src/sim/**/*.ts`, `src/net/Protocol.ts`, `src/net/FogFilter.ts`.
- **`vite.config.ts`:** Proxies `/ws` (`ws: true`) to `http://127.0.0.1:${process.env.WS_PORT || 8787}`.
- **`.gitignore`:** Adds `dist-server/`.
- **`package.json` scripts:**
  - `typecheck`: `tsc --noEmit && tsc -p tsconfig.server.json --noEmit`
  - `dev:server`: `tsx watch server/index.ts`
  - `dev:mp`: `node scripts/dev-mp.mjs` (runs Vite `--host` + `dev:server` with clean `SIGINT` teardown)
  - `build:server`: bundles `server/index.ts` → `dist-server/index.js` via existing `esbuild` (`--bundle --platform=node --format=esm --packages=external`)
  - `build`: `npm run typecheck && vite build && npm run build:server`
  - `start`: `node dist-server/index.js`

---

## 7. Automated & Live Multiplayer Testing Plan

### 7.1 Unit Tests (`tests/net/`)
- `tests/net/protocol.test.ts`: validates every client/server message type, rejects malformed/out-of-range/oversized payloads, verifies constant-time token matching.
- `tests/net/fog-filter.test.ts`: verifies server-side Fog redaction (omitted hidden enemies, redacted `activeUnitId`, redacted opponent weapon/ammo/charge/homing, filtered `SimEvent`s, accurate `totalHp`, full reveal on `MATCH_OVER`).
- `tests/net/voxel-delta.test.ts`: verifies `VoxelGrid` delta recording (`set`, `carveCrater`, speck pruning) produces bit-identical client grids after explosions, blowtorch tunneling, and fire scorching.
- `tests/net/remote-match-view.test.ts`: verifies 20Hz → 60fps interpolation, teleport/reveal snap (`>6v`), `snapshotTick` ordering guard, `isLocalPlayerControllingTurn()`, and `getViewerTeamIndex()`.

### 7.2 Real WebSocket Integration Tests (`tests/server/multiplayer-integration.test.ts`)
Spins up the real Node `GameServer` on `port: 0` with real `ws` clients and fast injectable timers (`graceMs: 250`):
1. **Lobby & Roster Lifecycle:** Create room, join by 6-char code, team slot claim/swap, nation roster update, non-host Ready reset on host rule change, team-count shrink guard, kick, Start Match.
2. **2-Human & 4-Team (2 Human + 2 CPU) Multi-Turn Combat:** Aim, charge, fire Bazooka & Molotov over WebSocket; assert matching crater voxel deltas, damage, events, and turn rotation across all clients.
3. **Wire-Level Server-Side Fog of War Leak Audit:** Inspect raw WebSocket frames received by Player 1 during Player 2's hidden turn and assert zero hidden enemy coordinates, `activeUnitId`, weapon selections, or hidden `SimEvent`s leak across the wire until revealed.
4. **Custom `.cbmap` Map Sync:** Host uploads custom `.cbmap`; verify `room_state` carries only lightweight metadata and Guest's `match_init` produces a bit-identical `VoxelGrid`.
5. **Disconnect, Reconnect, CPU Takeover & Host Migration:**
   - Mid-match disconnect cancels active charge, caps turn timer, and starts grace countdown.
   - Reconnect within grace restores full RLE terrain (including prior craters), Fog grid, and unit state seamlessly.
   - Grace expiry flips team to Normal CPU and migrates Host; subsequent reconnect sets `pendingHumanReclaim` when mid-turn and cleanly reclaims control on `TURN_END`.
   - Intentional `leave_room` immediately hands team to CPU without waiting for grace timeout.
6. **Post-Match Rematch:** Verify full unit/stats reveal on `MATCH_OVER` and Host `rematch` cleanly returning connected players to `LOBBY`.

### 7.3 Live 2-Tab Browser Multiplayer Verification
Launch `npm run dev:mp` and verify in two concurrent browser tabs (Tab 1 = Host, Tab 2 = Guest):
- Create room in Tab 1 → copy 6-char room code → join in Tab 2 → Ready → Start Match.
- Play multiple turns across both tabs (verifying synchronized craters, Fog of War separation between tabs, local aiming/firing, turn handoff, and `F5` mid-match tab refresh reconnect) with zero console or page errors.
