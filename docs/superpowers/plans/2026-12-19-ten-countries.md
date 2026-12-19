# Ten More Countries Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add ten playable countries, each with a flag drawn in code, its own 3D prop, and quips: Spain, Mexico, Netherlands, Switzerland, Greece, Turkey, Egypt, India, Australia, South Korea.

**Architecture:** A country is one `NationDef` entry in `src/sim/game/Roster.ts`. Its flag is a `case` in `drawFlagArt` (`src/render/FlagCanvas.ts`), which draws three modes: `'sphere'` (512×256 wrap, front centre at x = w/2), `'flat'` (square box faces and palettes) and `'mini'` (64×42 badges). Its prop is a `case` in `CountryballMesh.buildAccessory` (`src/render/CountryballMesh.ts`), keyed by `AccessoryId`. The picker, protocol validation, nameplates, team panel and quips all read `ROSTER`, so nothing else changes.

**Tech Stack:** TypeScript, three.js 0.174 (toon materials), Canvas 2D, vitest 3 (node env, mock canvas in `tests/render/countryball-render.test.ts`).

**Spec:** `docs/superpowers/specs/2026-12-17-readability-teams-radar-editor-design.md` §4 "Piece 3 — Ten more countries" (constraints §2). Branch `feat/countries`, stacked on `feat/radar` (PR #7).

## Global Constraints

- Ten countries, each with **flag art drawn in code, a prop, and quips**. Prop per country, as the spec has it: Spain matador hat, Mexico sombrero, Netherlands tulip and clogs, Switzerland Swiss army knife, Greece laurel wreath, Turkey fez, Egypt pharaoh headdress, India cricket bat, Australia cork hat, South Korea gaming headset.
- Australia is "upside down like Poland": `upsideDown: true`, and its flag is drawn rotated 180°. Poland's rule is the same: the flag art is upside down, the ball and its prop are not.
- All ten are `shape: 'sphere'`, `capsuleRadius: 1.2`, `capsuleHeight: 2.4`. Append them after `reichtangle` in this order. Ids and names are as listed in Task 1.
- Every new three.js geometry and material goes through `buildAccessory`'s existing `addPart`, `toon(...)`, `basic(...)` and `trackMaterial` helpers, so it fades with the ball and is disposed with it. The flags reuse the cached textures and need no new caching.
- No part of a prop rises above the UK top hat (≈ y 3.14 in the ball's body space). The name tag and health bar sit just above it, at ≈ y 3.55.
- Quips are verbatim from Task 1, two per category, `'fire' | 'hurt' | 'drown' | 'victory' | 'crate'`. They are good-natured, about food, sport, landmarks and language, with nothing about war, religion or politics.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Every test runs inside vitest's 5 s default. Never push, and never use port 8787.

## Review Focus

1. **A prop hides the face.** Eyes sit at (±0.36, 1.35, 1.18), radius 0.23, on a 1.2-radius body centred at y = 1.2. Props that could cover them: the headset mic, the nemes lappets, the sombrero brim from the Tabletop camera above, the montera. Pinned by the Task 2 test `new props stay below the top hat and never block the eyes`, which casts rays at each eye from the front and from 35° above, and by the Task 3 gallery.
2. **Mexico vs Italy at badge size.** Both are green-white-red vertical tricolours, so Mexico's emblem must show in `'mini'` mode. Pinned by the Task 1 test `mexico mini flag draws an emblem colour Italy does not use` and by the gallery.
3. **Emblems on the back of the sphere.** In `'sphere'` mode the front is x ≈ w/2, and x = 0/w is the back seam. A canton or emblem drawn at flat-mode coordinates lands out of sight. Cases at risk: Greece's canton, Turkey's crescent, Australia's canton and stars after the 180° turn, Korea's taegeuk, India's chakra, Switzerland's cross. Pinned by the Task 1 test `sphere-mode emblems are centred on the front half` and by the gallery.
4. **Props that don't fade.** A material created with `new THREE.Mesh*Material` directly, outside `toon`/`basic`/`trackMaterial`, stays opaque on a dead or crater-faded ball and leaks on dispose. Pinned by the Task 2 test `new props fade with the ball`.
5. **The picker with 26 countries.** The 4-column `.nation-picker-grid` grows from 4 to 7 rows. Pinned by the Task 3 capture of the setup screen's open picker. Fix only if it overflows its card.

---

### Task 1: Ten nations with flags and quips

**Files:**
- Modify: `src/sim/game/Types.ts` (`AccessoryId` union, ~line 99)
- Modify: `src/sim/game/Roster.ts` (append 10 entries after `reichtangle`)
- Modify: `src/render/FlagCanvas.ts` (10 `case`s in `drawFlagArt`, plus helpers; update the "16 flags" doc comment)
- Modify (comments only): `src/ui/SetupOverlay.ts:1168` and `src/ui/LobbyOverlay.ts:1521`, from "16-nation picker" to "nation picker"
- Test: `tests/sim/roster-weapons.test.ts`, `tests/render/countryball-render.test.ts`, `tests/net/protocol.test.ts`

**Interfaces:**
- Produces: `AccessoryId` gains `'montera' | 'sombrero' | 'tulip_clogs' | 'army_knife' | 'laurel' | 'fez' | 'nemes' | 'cricket_bat' | 'cork_hat' | 'headset'`. Task 2 builds one prop per value.
- Produces (FlagCanvas, module-private): `drawStar(ctx, cx, cy, outerR, innerR, points, color, rng, jitter): void`, built on `drawWobblyPolygon` (first point straight up). `drawUnionJackFlat(ctx, x, y, w, h, rng, jitter): void` is extracted from the UK case's `else` branch, and UK's flat/mini drawing then calls it. UK output must not change. Its diagonal stripes run edge to edge, so the helper clips to its own rectangle (`save`, rectangle path, `clip`, draw, `restore`). Without the clip, Australia's canton bleeds across the blue field.

| id | name | accessory | quips (fire / hurt / drown / victory / crate) |
|---|---|---|---|
| `spain` | Spain | `montera` | 'olé!', '¡La Tomatina!' / '¡ay, mi paella!', '¡qué dolor!' / 'paella overboard!', 'glub... olé?' / '¡olé olé olé!', 'tiki-taka victory!' / 'paella delivery!', '¡gracias!' |
| `mexico` | Mexico | `sombrero` | '¡ándale!', 'extra spicy delivery!' / '¡ay ay ay!', 'my taco!' / 'too much salsa!', 'glub... ¡ay!' / '¡viva México!', 'fiesta time!' / 'piñata!', 'tacos for everyone!' |
| `netherlands` | Netherlands | `tulip_clogs` | 'tulip launcher!', 'going Dutch on you!' / 'my clogs!', 'au, mijn kaas!' / 'below sea level anyway!', 'build a dam!' / 'lekker!', 'orange wins!' / 'stroopwafels!', 'cheese wheel!' |
| `switzerland` | Switzerland | `army_knife` | 'precision-engineered!', 'perfectly on time!' / 'that was not neutral!', 'my watch!' / 'landlocked, help!', 'chocolate is melting!' / 'neutral... and winning!', 'right on schedule!' / 'chocolate!', 'secret vault crate!' |
| `greece` | Greece | `laurel` | 'this is philosophy!', 'olive barrage!' / 'opa... ow!', 'my columns!' / 'Poseidon, help!', 'glub... opa?' / 'opa!', 'Olympic gold!' / 'feta delivery!', 'gyros for all!' |
| `turkey` | Turkey | `fez` | 'kebab express!', 'delight incoming!' / 'my fez!', 'ow, my çay!' / 'Bosphorus too deep!', 'glub glub çay!' / 'sultan of victory!', 'çay for everyone!' / 'baklava!', 'fresh simit!' |
| `egypt` | Egypt | `nemes` | 'pyramid power!', 'sandstorm incoming!' / 'my pyramids!', 'curse of the clay!' / 'the Nile is wet!', 'in de-Nile!' / 'eternal glory!', 'pharaoh approves!' / 'treasure of the tomb!', 'koshari!' |
| `india` | India | `cricket_bat` | 'howzat!', 'six runs!' / 'arey!', 'that was a no-ball!' / 'monsoon season!', 'rain stopped play!' / 'century scored!', 'jai ho!' / 'chai time!', 'samosa supply!' |
| `australia` | Australia | `cork_hat` (+ `upsideDown: true`) | 'crikey!', "g'day, incoming!" / 'strewth!', 'drop bear got me!' / 'saltwater croc!', 'glub, mate!' / 'good on ya!', 'no worries, mate!' / 'vegemite!', 'snag on the barbie!' |
| `south_korea` | South Korea | `headset` | 'gg ez!', 'skill shot!' / 'aigoo!', 'lag! that was lag!' / 'need respawn!', 'glub... aigoo!' / 'GG WP!', 'fighting!' / 'kimchi supply!', 'loot box!' |

Flags. All modes are needed. "Front" means centred at x = w/2 in `'sphere'` mode. In `'mini'` mode, keep a simplified emblem and drop fine detail.

| id | field | emblem / detail |
|---|---|---|
| spain | horizontal red `#c60b1e` / yellow `#ffc400` / red, 1 : 2 : 1 | none |
| mexico | vertical green `#006847` / white / red `#ce1126` (sphere: `drawSphereVerticalTricolor`, as Italy) | front centre: brown `#8c5a2b` eagle (an oval body plus two wing triangles) over a green `#3a7d22` wreath arc, height ≈ 0.3h (flat) or 0.24h (sphere); still drawn in mini |
| netherlands | horizontal red `#ae1c28` / white / blue `#21468b` thirds | none |
| switzerland | red `#da291c` | white cross at front centre, arms 0.6h long and 0.19h thick (flat). Sphere uses the same pixel size in h, so it stays square on the ball |
| greece | 9 horizontal stripes starting blue `#0d5eaf`, alternating with white | blue canton 5 stripes tall with a white cross; flat: top-left, square; sphere: front-left, at the USA canton's rectangle (`w*0.31, h*0.21, w*0.195, h*0.32`) |
| turkey | red `#e30a17` | white crescent (white circle radius r, then a red circle radius 0.8r offset +0.25r in x) and a white 5-point `drawStar` to its right; r = 0.25h (flat); sphere crescent centred at `w*0.48` |
| egypt | horizontal red `#ce1126` / white / black `#000000` thirds | gold `#c09300` eagle in the white band (a shield plus two wing triangles), height ≈ 0.28h |
| india | horizontal saffron `#ff9933` / white / green `#138808` thirds | navy `#000080` chakra at front centre: ring radius 0.13h, line width ≈ 0.02h, plus 24 spokes (12 in mini) |
| australia | blue `#012169` | `drawUnionJackFlat` canton (top-left quarter in flat; front-left at the USA canton rectangle in sphere); white 7-point Commonwealth star under the canton; Southern Cross: four 7-point stars plus one small 5-point star on the right half (sphere: right of front centre). Then rotate the whole drawing 180° (`ctx.translate(w, h); ctx.rotate(Math.PI)` around the drawing, inside `save`/`restore`) |
| south_korea | white `#ffffff` | front-centre taegeuk radius 0.2h: red `#cd2e3a` top half and blue `#0047a0` bottom half, with the S-curve from two half-radius circles (red on the left, blue on the right). Four black trigrams at the diagonals, 3 bars each, turned to face the centre: top-left ☰ all solid, top-right ☵ split/solid/split, bottom-left ☲ solid/split/solid, bottom-right ☷ all split. In mini, all bars are solid |

- [ ] **Step 1: Write the failing tests**

In `tests/sim/roster-weapons.test.ts`, change the count test to 26, keep its `nonSpheres` assertion as is, and add:

```ts
const NEW_IDS = ['spain', 'mexico', 'netherlands', 'switzerland', 'greece', 'turkey', 'egypt', 'india', 'australia', 'south_korea'];

it('appends the ten new spherical nations, each with its own prop and full quips', () => {
  expect(ROSTER.slice(16).map((n) => n.id)).toEqual(NEW_IDS);
  expect(new Set(ROSTER.map((n) => n.id)).size).toBe(ROSTER.length);
  expect(new Set(ROSTER.slice(16).map((n) => n.accessory)).size).toBe(10);
  for (const id of NEW_IDS) {
    const n = getNationDef(id);
    expect(n.shape).toBe('sphere');
    expect(n.accessory).not.toBe('none');
    for (const cat of ['fire', 'hurt', 'drown', 'victory', 'crate'] as const) {
      expect(n.quips[cat]).toHaveLength(2);
      expect(n.quips[cat].every((q) => q.length > 0)).toBe(true);
    }
  }
  expect(getNationDef('australia').upsideDown).toBe(true);
  expect(getNationDef('south_korea').name).toBe('South Korea');
});
```

In `tests/render/countryball-render.test.ts`, update the "all 16 nations" count to 26 (and the test names), and add to `describe('FlagCanvas')`:

```ts
const fills = (canvas: unknown) =>
  new Set((canvas as MockCanvasElement).ops.filter((o) => o.op === 'fill' || o.op === 'fillRect').map((o) => o.fillStyle));

it('every nation draws a real flag in every mode (two or more colours, never the grey fallback)', () => {
  for (const nation of ROSTER) {
    for (const tex of [getSphereFlagTexture(nation.id), getFlatFlagTexture(nation.id)]) {
      const used = fills(tex.image);
      expect(used.size, nation.id).toBeGreaterThanOrEqual(2);
      expect(used.has('#dddddd'), nation.id).toBe(false);
    }
  }
});

it('mexico mini flag draws an emblem colour Italy does not use', () => {
  getMiniFlagDataUrl('mexico'); // mini canvases are cached and not kept on a texture: find it among createdCanvases
  const mini = createdCanvases.find((c) => c.width === 64 && c.height === 42 && fills(c).has('#006847'));
  expect(mini).toBeDefined();
  expect(fills(mini).has('#8c5a2b')).toBe(true); // eagle brown; Italy's flag never uses it
});

// x-extent of every path (and fillRect) painted in `color`, by fill or stroke
const emblemXs = (canvas: unknown, color: string): number[] => {
  const xs: number[] = [];
  let path: number[] = [];
  for (const o of (canvas as MockCanvasElement).ops) {
    const a = o.args as number[];
    if (o.op === 'beginPath') path = [];
    else if (o.op === 'moveTo' || o.op === 'lineTo') path.push(a[0]);
    else if (o.op === 'arc') path.push(a[0] - a[2], a[0] + a[2]);
    else if ((o.op === 'fill' || o.op === 'stroke') && o.fillStyle === color) xs.push(...path);
    else if (o.op === 'fillRect' && o.fillStyle === color) xs.push(a[0], a[0] + a[2]);
  }
  return xs;
};

it('sphere-mode emblems are centred on the front half', () => {
  const cases: [string, string][] = [
    ['switzerland', '#ffffff'], ['turkey', '#ffffff'], ['india', '#000080'], ['south_korea', '#cd2e3a'], ['mexico', '#8c5a2b'],
  ];
  for (const [id, color] of cases) {
    const xs = emblemXs(getSphereFlagTexture(id).image, color);
    expect(xs.length, id).toBeGreaterThan(0);
    expect(Math.min(...xs), id).toBeGreaterThanOrEqual(0.25 * 512);
    expect(Math.max(...xs), id).toBeLessThanOrEqual(0.75 * 512);
  }
});
```

The test file's mock 2D context records only `clearRect, fillRect, beginPath, closePath, moveTo, lineTo, quadraticCurveTo, bezierCurveTo, arc, fill, stroke, clip, save, restore, translate, rotate, fillText, strokeText`. If the flags call anything else (`rect` for the canton clip, `ellipse` for ovals), add it to the mock as a recorded op, and count `ellipse` in `emblemXs` the same way as `arc` (x ± rx). Draw ovals with `ellipse`, not `scale`: coordinates under `scale` are recorded unscaled and would fool `emblemXs`.

Australia is left out of this test on purpose. Its 180° turn is a canvas transform, so recorded coordinates are pre-rotation. The Task 3 gallery checks it instead.

In `tests/net/protocol.test.ts`, next to the `'atlantis'` rejection:

```ts
expect(parseClientMessage(JSON.stringify({ type: 'update_team_roster', nations: ['south_korea', 'australia'] })).ok).toBe(true);
```

- [ ] **Step 2: Run the tests and verify they fail**

Run: `npx vitest run tests/sim/roster-weapons.test.ts tests/render/countryball-render.test.ts tests/net/protocol.test.ts`
Expected: FAIL. The roster length is 16, the new ids are missing, and the protocol rejects `south_korea`.

- [ ] **Step 3: Add the `AccessoryId` values and the 10 `ROSTER` entries from the table**

- [ ] **Step 4: Add `drawStar`, extract `drawUnionJackFlat`, and add the 10 `drawFlagArt` cases from the flag table**

- [ ] **Step 5: Run the tests and verify they pass**

Run: `npx vitest run tests/sim/roster-weapons.test.ts tests/render/countryball-render.test.ts tests/net/protocol.test.ts tests/ui && npm run typecheck`
Expected: all pass, 0 type errors. The tests/ui picker tests still pass with 26 buttons.

- [ ] **Step 6: Commit**

```bash
git add src/sim/game/Types.ts src/sim/game/Roster.ts src/render/FlagCanvas.ts tests/sim/roster-weapons.test.ts tests/render/countryball-render.test.ts tests/net/protocol.test.ts
git commit -m "feat(roster): ten new countries with code-drawn flags and quips"
```

---

### Task 2: Ten props

**Files:**
- Modify: `src/render/CountryballMesh.ts` (`buildAccessory` switch, before `case 'none'`; update the "16 canon" class comment)
- Test: `tests/render/countryball-render.test.ts`

**Interfaces:**
- Consumes: the `AccessoryId` values from Task 1.
- Produces: each prop is one `THREE.Group` named `acc-<accessoryId>` (for example `acc-cork_hat`), added to `this.bodyGroup`. Piece 6 will offer these props for custom countries by `AccessoryId`.

Body: radius 1.2 centred at y = 1.2, so the top of the head is ≈ y 2.35 and the front is +z. Eyes sit at (±0.36, 1.35, 1.18), radius 0.23; nothing may sit in front of them. Use the existing hats for placement: beret `y 2.18`, pickelhaube `y 1.98`, plunger side-mount `(1.05, 1.55, -0.35)`.

| accessory | look | colours |
|---|---|---|
| `montera` | Matador hat on top: a flattened black ellipsoid crown, wider side-to-side, with a round lobe on each side | black `0x1a1a1a`, gold trim band `0xd4a017` |
| `sombrero` | Wide brim (radius ≈ 1.5, thin) with a cone crown and a band. Tilt it back ≈ 0.15 rad so the brim clears the eyes | straw `0xe2b84a`, band red `0xce1126` + green `0x006847` |
| `tulip_clogs` | A red tulip (stem plus a cup of 3–4 petals) side-mounted like the plunger, and two small wooden clogs under the ball at x ±0.45, y ≈ 0.1 | stem `0x3a7d22`, petals `0xe0245e`, clogs `0xf2c14e` |
| `army_knife` | A red handle box with a white cross on it and an open steel blade, side-mounted like the plunger | handle `0xda291c`, cross `0xffffff`, blade `0xc9ced6` |
| `laurel` | A ring of small green leaf ellipsoids around the top of the head, y ≈ 1.95, radius ≈ 0.95, tied at the back | leaves `0x6b8e23`, tie `0xd4a017` |
| `fez` | A red truncated cone (bottom radius ≈ 0.5, top ≈ 0.42, height ≈ 0.7) on top, plus a black tassel cord hanging over one side | fez `0xc8102e`, tassel `0x111111` |
| `nemes` | A striped headcloth over the top and back of the head (a half shell), with two flat lappets hanging beside the cheeks at x ±1.3 (the body surface is at ≈ ±1.25 there), z ≤ 0.6 so they stay behind the eyes, and a small gold uraeus bump at the front above the eyes (y ≥ 1.75) | gold `0xe8b923`, blue `0x1d3f9a` stripes |
| `cricket_bat` | A flat willow blade box with a round handle and a grip, side-mounted like the plunger | blade `0xe8c88a`, grip `0x1e3a8a` |
| `cork_hat` | An outback hat with a brown brim and crown, and 5 corks hanging on strings around the front and sides of the brim. Corks in front of the face must hang above y 1.65 | hat `0x8b5a2b`, cork `0xc8a26a`, string `0x3b2a1a` |
| `headset` | A headband arc over the top (a partial torus), ear cups at x ±1.3 (just outside the body), y ≈ 1.3, and a mic boom from the left cup curving forward to the side of the mouth, with its tip at x ≤ -0.55 and y ≤ 1.0 so it misses the eyes. Add an RGB accent ring on each cup | band and cups `0x222222`, accent `0x22d3ee` (`basic`) |

- [ ] **Step 1: Write the failing test**

Add to `describe('CountryballMesh')`:

```ts
it('builds a named prop for each new nation, and the prop fades with the ball', () => {
  for (const id of ['spain', 'mexico', 'netherlands', 'switzerland', 'greece', 'turkey', 'egypt', 'india', 'australia', 'south_korea']) {
    const nation = getNationDef(id);
    const mesh = new CountryballMesh(id, '#e63946');
    const prop = mesh.root.getObjectByName(`acc-${nation.accessory}`);
    expect(prop, id).toBeDefined();
    const mats: THREE.Material[] = [];
    prop!.traverse((o) => { if ((o as THREE.Mesh).isMesh) mats.push((o as THREE.Mesh).material as THREE.Material); });
    expect(mats.length, id).toBeGreaterThan(0);
    mesh.sync(makeUnitState(id), false, 0, 0.35);
    for (const m of mats) expect(m.opacity, id).toBeLessThanOrEqual(0.36);
    mesh.dispose();
  }
});
```

```ts
it('new props stay below the top hat and never block the eyes', () => {
  const uk = new CountryballMesh('uk', '#e63946');
  uk.root.updateMatrixWorld(true);
  const hatTop = new THREE.Box3().setFromObject(uk.root.getObjectByName('acc-tophat')!).max.y;
  uk.dispose();
  const ray = new THREE.Raycaster();
  const dirs = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0.57, 0.82)]; // front, 35° above
  for (const id of NEW_IDS) {
    const mesh = new CountryballMesh(id, '#e63946');
    mesh.root.updateMatrixWorld(true);
    const prop = mesh.root.getObjectByName(`acc-${getNationDef(id).accessory}`)!;
    expect(new THREE.Box3().setFromObject(prop).max.y, id).toBeLessThanOrEqual(hatTop + 0.05);
    for (const x of [-0.36, 0.36]) {
      const eye = prop.parent!.localToWorld(new THREE.Vector3(x, 1.35, 1.18));
      for (const dir of dirs) {
        ray.set(eye.clone().addScaledVector(dir, 10), dir.clone().negate());
        const blocking = ray.intersectObject(prop, true).filter((h) => h.distance < 10 - 0.23);
        expect(blocking, `${id} eye ${x} from ${dir.y > 0 ? 'above' : 'front'}`).toHaveLength(0);
      }
    }
    mesh.dispose();
  }
});
```

Hoist the ten ids into a file-level `const NEW_IDS` that both tests use. Import `getNationDef` from Roster if it isn't already imported.

- [ ] **Step 2: Run the test and verify it fails**

Run: `npx vitest run tests/render/countryball-render.test.ts -t "named prop"`
Expected: FAIL on `acc-montera` being undefined. Then run `-t "top hat"`, which also fails, because there is no prop yet.

- [ ] **Step 3: Add the 10 `case`s to `buildAccessory` from the table**

- [ ] **Step 4: Run the tests and verify they pass**

Run: `npx vitest run tests/render && npm run typecheck`
Expected: all pass, including the existing all-ROSTER construct/sync/dispose test.

- [ ] **Step 5: Commit**

```bash
git add src/render/CountryballMesh.ts tests/render/countryball-render.test.ts
git commit -m "feat(render): props for the ten new countries"
```

---

### Task 3: Visual check (controller)

No product code. The controller runs this with headless Playwright against `npx vite --port 8791` in the worktree.

- [ ] **Step 1: Ball gallery.** Open `http://127.0.0.1:8791/`. In `page.evaluate`, dynamically `import('/src/render/CountryballMesh.ts')`. Then import three.js from the exact URL Vite rewrote in that module's served source: fetch it and match `/node_modules/.vite/deps/three.js?v=…`. Both sides then share one three.js instance; a second copy breaks rendering. Then then render each of the 10 new balls in a row on a new 2000×460 canvas: front view, then a three-quarter view from above (the Tabletop angle). Screenshot both. Check that:
  - every prop is recognisable and none covers the eyes (Review Focus 1);
  - Mexico shows its emblem (2);
  - every emblem and canton faces front, including Australia's after the 180° turn (3).
- [ ] **Step 2: Picker.** On the setup screen, open a team's nation picker and screenshot it. Check that the 26 buttons fit the card (5).
- [ ] **Step 3: Fix what fails.** Tune only coordinates, sizes and colours in the owning case. Commit as `tune(render): new country props and flags`, then re-run the two tests the case touches.
- [ ] **Step 4: Clean up.** Stop the 8791 server.
