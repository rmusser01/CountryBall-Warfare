// node scripts/smoke.mjs <url>
// Plays the built game in a real browser and checks what happens: nothing else loads main.ts.
// PLAYWRIGHT_DIR is an installed `playwright` package, CHROME_PATH a Chrome executable.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const [url] = process.argv.slice(2);
const { PLAYWRIGHT_DIR, CHROME_PATH } = process.env;
for (const [name, value] of Object.entries({ PLAYWRIGHT_DIR, CHROME_PATH, 'the url argument': url })) {
  if (!value) {
    console.error(`smoke: ${name} is missing`);
    process.exit(1);
  }
}
const { chromium } = createRequire(import.meta.url)(PLAYWRIGHT_DIR);
const errors = [];

/** Three.js announces every scene it makes to this hook, so the balls can be read without a hook in src/. */
function watchScenes() {
  const scenes = [];
  window.__THREE_DEVTOOLS__ = new EventTarget();
  window.__THREE_DEVTOOLS__.addEventListener('observe', (e) => e.detail.isScene && scenes.push(e.detail));
  window.smokeObject = (name) => scenes.map((s) => s.getObjectByName(name)).find(Boolean);
}

async function openGame(browser, name) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  context.setDefaultTimeout(20000);
  await context.addInitScript(watchScenes);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.stack ?? e}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: console.error: ${m.text()}`));
  await page.goto(url);
  return page;
}

/** Polls until `probe` gives something truthy and returns it. `what` is the failure message. */
async function until(what, probe, timeout = 20000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out after ${Math.round(timeout / 1000)} s waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const visible = (page, selector) => page.locator(selector).first().isVisible();
/** Text of the first match, '' when it is not on screen. */
const text = async (page, selector) =>
  (await visible(page, selector)) ? (await page.locator(selector).first().textContent()) ?? '' : '';
/** Seconds on the turn clock; NaN while it shows anything else (PRACTICE, RETREAT, CPU THINKING). */
const clock = async (page) => Number(/(?:^|· )(\d+)s$/.exec(await text(page, '.hud-timer'))?.[1] ?? NaN);
/** Waits for that much game time to pass, which also shows the match is running. */
async function gameSeconds(page, seconds) {
  const from = await clock(page);
  await until(`the turn clock to run ${seconds} s on from ${from}s`, async () => (await clock(page)) <= from - seconds);
}
/** Lets the game draw that many frames. */
const frames = (page, n) =>
  page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
  }, n);
/** The clock has started to count down: the intro is over and someone is playing. */
const acting = (page, full) =>
  until('a turn to be under way (clock counting down)', async () => (await clock(page)) < full);
const paused = (page) => visible(page, '.overlay-backdrop');
/** The balls on the board: where each one is, and how many name labels there are. */
const board = (page) =>
  page.evaluate(() => {
    const units = window.smokeObject('units-root')?.children ?? [];
    return {
      balls: units.filter((o) => o.name.startsWith('countryball-')).map((o) => ({ x: o.position.x, z: o.position.z })),
      labels: units.filter((o) => o.name.startsWith('nameplate-')).length,
    };
  });
/** The furthest any ball has moved since `from`. */
const moved = async (page, from) =>
  Math.max(...(await board(page)).balls.map((b, i) => Math.hypot(b.x - from.balls[i].x, b.z - from.balls[i].z)));

/** Holds F until the power meter is part full, then lets go. */
async function chargeAndFire(page) {
  await page.keyboard.down('KeyF');
  await until('the power meter to fill while F is held', () =>
    page.evaluate(() => parseFloat(document.querySelector('.charge-bar-fill').style.width) >= 25));
  await page.keyboard.up('KeyF');
}

/** Custom Match: two humans, one ball each, super weapons off. */
async function match(browser) {
  const page = await openGame(browser, 'match');
  await page.click('.setup-custom-btn');
  for (const select of await page.locator('.team-ctrl-select').all()) await select.selectOption('human');
  const second = page.locator('.roster-chip[data-slot="1"]');
  while (await second.count()) await second.first().click();
  await page.click('[data-super-weapons="off"]');
  await page.click('[data-map-size="small"]');
  await page.click('[data-turn-seconds="45"]');
  await page.fill('.seed-input', 'smoke-1'); // the same island and wind every run
  await page.click('.setup-start-btn');
  await until('the match HUD', () => visible(page, '.hud-timer'));
  assert.equal((await board(page)).balls.length, 2, 'a 1v1 match puts two balls on the board');
  await acting(page, 45);

  const firstTeam = await text(page, '.hud-unit-team');
  await chargeAndFire(page);
  await until('the retreat clock after firing', async () => (await text(page, '.hud-timer')).startsWith('RETREAT'));
  await until("the other team's turn", async () => (await text(page, '.hud-unit-team')) !== firstTeam && (await clock(page)) < 45);

  const start = await board(page);
  await page.keyboard.down('KeyD');
  await until('the ball to walk while D is held', async () => (await moved(page, start)) > 0.4);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
  });
  await frames(page, 15); // the step it was taking lands
  const stopped = await board(page);
  await frames(page, 45); // short: a ball that walks on can reach the sea and end the turn
  const drift = await moved(page, stopped);
  assert.ok(drift < 0.05, `D stayed stuck after the window lost focus: the ball went on ${drift.toFixed(2)} blocks`);
  await page.keyboard.up('KeyD');
  await page.keyboard.down('KeyD');
  await until('the ball to walk again on a new press of D (else a wall had stopped it, not the blur)', async () =>
    (await moved(page, stopped)) > 0.4);
  await page.keyboard.up('KeyD');

  await page.keyboard.press('Escape');
  await until('Escape to open the pause menu', async () => (await text(page, '.modal-title')) === 'PAUSED');
  await page.click('button:text-is("Resume")');
  await until('Resume to close the pause menu', async () => !(await paused(page)));
  await gameSeconds(page, 1);
  await page.keyboard.press('Escape');
  await page.click('.pause-actions button:has-text("Back to Setup")');
  await page.click('.pause-actions button:has-text("Back to Setup")'); // the confirming click
  await until('the setup screen', () => visible(page, '.setup-start-btn'));
  assert.equal(await visible(page, '.hud-timer'), false, 'the match HUD is still up on the title screen');
  assert.deepEqual(await board(page), { balls: [], labels: 0 }, 'balls are left over on the title screen');
  await page.click('.setup-back-btn');
  await until('the title menu', () => visible(page, '.setup-menu'));
}

/** The map as the editor would save it. */
async function exportMap(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('.editor-export-btn')]);
  const { id, createdAt, updatedAt, ...map } = JSON.parse(await readFile(await download.path(), 'utf8'));
  return JSON.stringify(map);
}
const undoCount = async (page) => Number(/\((\d+)\)/.exec(await text(page, '.editor-undo-btn'))?.[1] ?? NaN);
const undoSteps = (page, n, what) => until(`${what} (Undo (${n}))`, async () => (await undoCount(page)) === n);
const terrainSize = (page) =>
  page.evaluate(() =>
    window.smokeObject('voxel-terrain').children.reduce((n, m) => n + (m.geometry.attributes.position?.count ?? 0), 0));
const locked = (page) => page.evaluate(() => document.pointerLockElement !== null);

async function editor(browser) {
  const page = await openGame(browser, 'editor');
  const fullTurn = Number(await page.locator('[data-turn-seconds].active').getAttribute('data-turn-seconds'));
  await page.click('.setup-editor-btn');
  await until('the editor', () => visible(page, '.editor-undo-btn'));
  const clean = await exportMap(page);

  await page.mouse.click(640, 360);
  await undoSteps(page, 1, 'a click on the island to place a block');
  const built = await exportMap(page);
  assert.notEqual(built, clean, 'the click made an undo step but left the map unchanged');
  await page.click('.editor-undo-btn');
  await undoSteps(page, 0, 'Undo to take the block away');
  assert.equal(await exportMap(page), clean, 'Undo did not restore the map');
  await page.click('.editor-redo-btn');
  await undoSteps(page, 1, 'Redo to put the block back');
  assert.equal(await exportMap(page), built, 'Redo did not put the block back');

  await page.click('.editor-fly-btn');
  await page.mouse.click(640, 360); // the first click only captures the mouse
  await until('Fly view to capture the mouse', () => locked(page));
  await frames(page, 2); // the camera moves to Fly view with the next frame; a press before that aims from the old spot
  let size = await terrainSize(page);
  await page.mouse.down();
  await until('the held button to paint', async () => (await terrainSize(page)) !== size);
  size = await terrainSize(page);
  await page.keyboard.down('KeyD'); // fly sideways, so the stroke reaches new ground
  await until('the stroke to go on painting as the view flies', async () => (await terrainSize(page)) !== size);
  await page.keyboard.up('KeyD');
  await page.evaluate(() => document.exitPointerLock()); // what Esc does
  await until('the mouse capture to end', async () => !(await locked(page)));
  // the button is still down: only losing the capture can have ended the stroke
  await undoSteps(page, 2, 'losing the mouse capture to end the stroke as one undo step');
  await page.mouse.up();
  assert.equal(await undoCount(page), 2, 'letting go after the capture was lost added another undo step');
  await page.click('.editor-undo-btn');
  await undoSteps(page, 1, 'one Undo to take back the stroke');
  assert.equal(await exportMap(page), built, 'one Undo did not remove the whole stroke');

  const playtest = async () => {
    await page.click('.editor-play-btn');
    await until('the playtest HUD', () => visible(page, '.hud-timer'));
    assert.equal(await text(page, '.hud-timer'), `${fullTurn}s`, 'a playtest does not start with a full turn timer');
    assert.equal(await paused(page), false, 'a playtest starts with the pause menu up');
    await acting(page, fullTurn);
    const { balls, labels } = await board(page);
    assert.ok(labels > 0 && labels === balls.length, `${balls.length} balls but ${labels} name labels`);
    return labels;
  };
  const first = await playtest();
  await gameSeconds(page, 1);
  await page.keyboard.press('Escape'); // leave from the pause menu, so a stuck pause would show next time
  await until('the pause menu in the playtest', () => paused(page));
  await page.click('.end-edit-map-btn');
  await until('the editor again', () => visible(page, '.editor-play-btn'));
  assert.deepEqual(await board(page), { balls: [], labels: 0 }, 'balls are left over in the editor');
  assert.equal(await playtest(), first, 'the second playtest has a different number of name labels');
}

async function side(browser) {
  const page = await openGame(browser, 'side');
  await page.click('.setup-practice-btn');
  await until('the practice range', async () => (await text(page, '.hud-timer')) === 'PRACTICE');
  assert.equal(await text(page, '.practice-view'), 'Switch to 3D', 'the practice range is not in Side View');
  assert.ok((await text(page, '.hud-weapon-name')).startsWith('Bazooka'), 'the range does not start with the bazooka');

  // Practice ammo is endless, so the shot shows as the last-shot mark on the power meter.
  const marked = () => page.evaluate(() => document.querySelector('.charge-bar-mark').style.display !== 'none');
  assert.equal(await marked(), false, 'there is a last-shot mark before any shot');
  await chargeAndFire(page);
  await until('the bazooka shot to leave its last-shot mark', marked);

  // And the shotgun counts its shells.
  await page.click('button[data-weapon-id="shotgun"]:visible');
  const shells = async (n) => (await text(page, '.hud-weapon-ammo')) === `${n}/2 shots`;
  await until('the shotgun in hand with 2/2 shots', () => shells(2));
  await page.keyboard.press('KeyF', { delay: 100 });
  await until('the shot count to drop to 1/2', () => shells(1));
}

async function online(browser) {
  const host = await openGame(browser, 'online host');
  const guest = await openGame(browser, 'online guest');
  await host.click('.setup-mp-btn');
  await host.click('[data-testid="lobby-create-btn"]');
  const code = await until('a room code', async () => /[A-Z0-9]{6}\s*$/.exec(await text(host, '.lobby-room-code'))?.[0].trim())
    .catch(async (e) => {
      throw new Error(`${e.message} (the lobby says "${await text(host, '.lobby-status')}")`);
    });
  await guest.click('.setup-mp-btn');
  await guest.fill('.lobby-code-input', code);
  await guest.click('[data-testid="lobby-join-btn"]');
  await guest.click('[data-testid="lobby-ready-btn"]');
  await host.click('[data-testid="lobby-start-btn"]'); // waits until the button is enabled
  // as a player: the pill of someone who came back as a spectator ends in "Watching"
  const inMatch = async (page) => {
    const pill = await text(page, '.hud-net-pill');
    return pill.startsWith(`ROOM ${code}`) && !pill.endsWith('· Watching');
  };
  await until('both players in the match', async () => (await inMatch(host)) && (await inMatch(guest)));
  await until('a turn to be under way', async () => (await clock(guest)) < 45);
  const before = await board(guest);
  const teams = await guest.locator('.tp-panel').textContent();

  const reloaded = Date.now(); // the 10 s cover the reload itself
  await guest.reload({ timeout: 10000 });
  await until(
    `the reloaded page to be back in room ${code} as a player, 10 s after the reload`,
    async () => (await inMatch(guest)) && (await board(guest)).balls.length === before.balls.length && (await clock(guest)) > 0,
    10000 - (Date.now() - reloaded),
  );
  assert.equal(await guest.locator('.tp-panel').textContent(), teams, 'the reloaded page shows different teams');
  await gameSeconds(guest, 2);
}

const started = Date.now();
const scenarios = [match, editor, side, online];
const unfinished = new Set(scenarios.map((run) => run.name));
// A page stuck in a loop never answers page.evaluate, which has no time limit of its own.
// Playwright kills its Chrome when the process exits.
const LIMIT_S = 180;
setTimeout(() => {
  console.error(`FAIL: not finished after ${LIMIT_S} s: ${[...unfinished].join(', ') || 'closing the browser'}`);
  process.exit(1);
}, LIMIT_S * 1000).unref();
const browser = await chromium.launch({ executablePath: CHROME_PATH, args: ['--use-angle=metal', '--enable-gpu'] });
const failed = [];
await Promise.all(
  scenarios.map(async (run) => {
    try {
      await run(browser);
      console.log(`ok   ${run.name} (${Math.round((Date.now() - started) / 1000)} s)`);
    } catch (e) {
      failed.push(run.name);
      console.error(`FAIL ${run.name}: ${e.message}`);
    }
    unfinished.delete(run.name);
  }),
);
await browser.close();
for (const e of errors) console.error(`page error in ${e}`);
if (failed.length || errors.length) {
  console.error(`smoke failed: ${failed.length} of ${scenarios.length} scenarios, ${errors.length} page errors`);
  process.exit(1);
}
console.log(`${scenarios.length} scenarios passed`);
