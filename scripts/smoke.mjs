#!/usr/bin/env node
/**
 * E2E smoke (SPEC §13) — playwright-core against `wrangler dev` on :8787
 * serving the BUILT assets (dist/client) with the seeded local D1 and
 * AUTH_TOKEN from .dev.vars.
 *
 * Covers every §13 smoke item:
 *  1. boot → onboarding: create password (recovery token) → Today due count
 *  2. review: reveal → grade → next, persisted across reload
 *  3. graph (React Flow map, Phase 1 spec §8, via window.__matmindGraph): a first
 *     open shows the whole map, >10 positions each named in full and every
 *     line drawn, and Overview brings it back, a first position tap dives from
 *     Map to Region, a tap opens a position, names each of its techniques
 *     in full and brings its card (Notes, Focus, Arrange), a click (hardware
 *     event order: mousedown, mouseup and click in one task) on a technique
 *     the half sheet would cover opens the non-modal sheet (#id + ?t=, no
 *     dialog:modal) AND moves the camera so it stays visible, at peek
 *     Overview and Lists hit-test above the sheet, a real click above the
 *     sheet closes it, back / Escape peel, #entry_to_slx selects on a hash
 *     change AND on a cold document load, a position written by another client
 *     is placed and drawn, React Flow onError list empty; at 1280 px the
 *     toolbar, Overview and − / + hit-test clear of the desktop side panel,
 *     which holds the lists; at 840–874 px the Library pane head keeps every
 *     position name whole, its actions beside the name when it fits on one
 *     line next to them, else under
 * 3b–3g. the graph's learning modes (Phase 2 spec §7.3): focus mode, its
 *     controls and "Path to…", recall (masked names, the recall card, Got it →
 *     a review_log row with quality 4 and Missed → 1, `advances` as
 *     canAdvanceSrs applied it), a tour (reveal → finish → a rehearsal_log
 *     row, mode 'chain'; the summary sheet) plus `?nav=tonight`, the
 *     fill-in-the-map quiz, the map's search and its tools by hand, the
 *     mastery lens and its legend — Dexie read directly (`idbRows`)
 *  4. capture offline (CDP offline), after a Clear and its Undo, the note kept
 *     over a look at Today and a reload → inbox item
 *     exists → back online syncs; that note, discarded from Today's way to the
 *     Inbox, comes back by Undo, then from the Inbox's "Discarded" list
 *  5. offline reload still renders Today (app-shell precache proof)
 *  6. share-target /capture?text=hello&title=T prefills merged draft
 *     (online AND offline)
 *  7. manifest: display / icons (192+512 maskable) / share_target.action
 *  7b. an update met in the middle of a deploy (a server and a device of its
 *     own, lib/releases.mjs): refused, and the app still opens offline; the
 *     next check installs it, two windows left open all along both say so,
 *     and only the one whose Reload is tapped reloads
 *  8. inbox → "Convert manually" → prefilled technique editor (F8→F7 seam);
 *     the modal editor sheet recedes the page to 0.96, never itself or the tab bar
 *  9. settings export downloads a zip
 *  9b. Off the mat: Today's card ticks today's run (a club week written to
 *     the device makes every weekday a run day) and this week's row reaches
 *     the server, then "Add your log" opens the run's log, shown and
 *     focused; the timer's "Log to my week" ticks the HIIT and opens its
 *     log; a weigh-in typed offline survives a reload, then syncs (each
 *     idempotent: a session an earlier run ticked this week is unticked
 *     first)
 *  9c. your belt: another one picked in Settings reaches the server, Today
 *     draws it and Rules answers for it, each after a reload
 *
 * Prereqs: a seeded and filled local D1
 * (`npx wrangler d1 migrations apply matmind --local`, `npm run migrate`,
 * then `npm run content:fill:local` — 0006 and 0008 over the fresh seed, SPEC §12).
 * `npm run smoke` builds dist/client first with VITE_SMOKE=1 — the graph's
 * smoke hook exists only in such a build (or dev, or vitest) — and, once this
 * script exits, rebuilds it as a plain production build, so a bare `wrangler deploy`
 * never ships the hook (SPEC §13). Re-run through `npm run smoke`.
 * Before wrangler starts, a pre-flight checks that the local D1 has
 * `graph_layout` (0005, Phase 5 spec §2.7). A failed run leaves its
 * screenshot in scripts/smoke-failure.png (gitignored).
 */
/* global window, navigator, location, document, CSS, URLSearchParams, Event, MouseEvent, PointerEvent, getComputedStyle -- page.evaluate callbacks run in the browser */
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import {
  ROOT,
  assert,
  assertLocalD1Migrated,
  dumpFailure,
  ensureWeeklyTheme,
  findChromium,
  idbCount,
  idbRows,
  idbWrite,
  loginViaUi,
  queueCount,
  REVIEW_BUTTON,
  todayHero,
  portInUse,
  readAuthToken,
  results,
  sleep,
  startWrangler,
  step,
  waitFor,
  waitForServer,
  within,
} from './lib/harness.mjs';
import { NEXT_MARK, startReleases } from './lib/releases.mjs';

const PORT = 8787;
const BASE = `http://127.0.0.1:${PORT}`;

// Helpers (step, polling, chromium, wrangler, IndexedDB reads, login, the
// failure dump) live in scripts/lib/harness.mjs, shared with graph-perf.mjs.

// ─── Main ────────────────────────────────────────────────────────────────────

const token = readAuthToken();
assert(
  existsSync(join(ROOT, 'dist', 'client', 'index.html')),
  'dist/client/index.html missing — run `npm run smoke` (it builds with VITE_SMOKE=1)',
);
assert(
  existsSync(join(ROOT, '.wrangler', 'state')),
  'local D1 state missing — run migrations apply + npm run migrate + npm run content:fill:local first',
);

console.log('MatMind smoke — SPEC §13');

// Refuse to run against someone else's server on the port.
if (await portInUse(BASE)) {
  console.error(`port ${PORT} is already in use — stop the other server first`);
  process.exit(1);
}

// Spec §2.7 (R3): the local D1 must have 0005's graph_layout before any push.
assertLocalD1Migrated();

const wrangler = startWrangler({ port: PORT });

let browser = null;
let exitCode = 0;
const consoleTail = [];

try {
  const passwordSet = await waitForServer(BASE);
  console.log('   wrangler dev is up');

  browser = await chromium.launch({ executablePath: findChromium(), headless: true });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    acceptDownloads: true,
    serviceWorkers: 'allow',
  });
  const page = await context.newPage();
  page.on('console', (msg) => {
    consoleTail.push(`[${msg.type()}] ${msg.text()}`);
    if (consoleTail.length > 60) consoleTail.shift();
  });
  page.setDefaultTimeout(30_000);

  const uniqueNote = `smoke offline note ${Date.now()}`;

  // ── 1. Boot → onboarding: create/reset password → pick the weekly theme →
  // Today's queue count ──────────────────────────────────────────────────────
  // Fresh D1 shows the create form directly; a re-run against a DB that
  // already has a password goes through the "Forgot password?" reset path —
  // both exercise the recovery-token → create-password flow (§5). The theme
  // is picked through the UI (the picker sheet, SPEC §7 "Weekly theme"): the
  // first 12 positions, so repeated runs in one week never drain the queue.
  const PASSWORD = 'smoke-password-1';
  let dueBefore = 0;
  let sessionToken = '';
  await step(
    'boot → onboarding: create password → pick a theme → Today shows its queue',
    async () => {
      sessionToken = await loginViaUi(page, { base: BASE, token, password: PASSWORD, passwordSet });
      await ensureWeeklyTheme(page);
      const label = await page.getByRole('button', { name: REVIEW_BUTTON }).textContent();
      dueBefore = queueCount(label);
      assert(dueBefore > 0, `expected a seeded theme queue, got the button "${label}"`);
      assert(sessionToken !== '', 'no session token stored after onboarding');
    },
  );

  // ── 1b. Fresh context: wrong password rejected, right password unlocks ───
  await step('login: wrong password rejected, correct password unlocks', async () => {
    const ctx2 = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const p2 = await ctx2.newPage();
    await p2.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await p2.getByLabel('Password', { exact: true }).fill('definitely-wrong');
    await p2.getByRole('button', { name: 'Unlock' }).click();
    await p2
      .getByRole('alert')
      .filter({ hasText: /Wrong password/ })
      .waitFor({ timeout: 20_000 });
    await p2.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await p2.getByRole('button', { name: 'Unlock' }).click();
    await todayHero(p2).waitFor({ state: 'visible', timeout: 60_000 });
    await ctx2.close();
  });

  // ── SW active + controlled page (needed for the offline steps) ───────────
  await step('service worker installs and controls the page', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitFor(
      () => page.evaluate(() => navigator.serviceWorker.controller !== null),
      'page never became SW-controlled',
    );
  });

  // ── 2. Review: reveal → grade → next; persists across reload ─────────────
  await step('review: reveal → grade → next card', async () => {
    const before = await idbCount(page, 'review_log');
    await page.goto(`${BASE}/review`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Reveal', exact: true }).click();
    await page.getByRole('group', { name: 'Grade 0 to 5' }).waitFor();
    await page.getByRole('button', { name: /4\s*Good/ }).click();
    // Next card front (or session summary for a 1-card queue) appears.
    await Promise.race([
      page.getByRole('button', { name: 'Reveal', exact: true }).waitFor(),
      page
        .getByText(/Session complete|reviewed/i)
        .first()
        .waitFor(),
    ]);
    const after = await waitFor(
      async () => ((await idbCount(page, 'review_log')) === before + 1 ? before + 1 : null),
      'review_log row was not written',
    );
    assert(after === before + 1, 'review_log count mismatch');
  });

  await step('review grade persists across reload', async () => {
    const count = await idbCount(page, 'review_log');
    await page.reload({ waitUntil: 'domcontentloaded' });
    const after = await idbCount(page, 'review_log');
    assert(after === count, `review_log lost rows across reload (${count} → ${after})`);
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    const review = page.getByRole('button', { name: REVIEW_BUTTON });
    await review.waitFor();
    const dueNow = queueCount(await review.textContent());
    // The graded card was asked this week and is not due again today.
    assert(
      dueNow === dueBefore - 1,
      `queue count should drop by 1 after grading (${dueBefore} → ${dueNow})`,
    );
  });

  // ── 3. Graph (Phase 1 spec §8): positions, expand, sheet, non-modal ───────
  // Driven through `window.__matmindGraph`, which no production build has:
  // a `VITE_SMOKE=1` build does (`npm run smoke` makes one). Hard-won details
  // (T6/T7 browser passes):
  // - `ready` fires BEFORE the skeleton worker replies: wait for RENDERED
  //   position nodes, never for `ready` alone;
  // - a first open shows the whole map when it fits, "Overview" whenever it is
  //   asked: at Map tier on the phone, where a technique is a bead without a
  //   name and cannot be tapped, so a REAL click on one needs the camera at
  //   Detail first;
  // - `mountedIds()` includes positions: children = the ids a tap ADDED,
  //   filtered to rendered `.react-flow__node-technique`, and every real click
  //   is hit-tested with `elementFromPoint` first;
  // - the pane tap is delayed 250 ms by the tap classifier, and a map still
  //   gliding can slide a disc under the point: let the reveal spring settle,
  //   re-pick a bare-pane point and retry up to 3×;
  // - a closed sheet leaves the DOM only after its ~500 ms exit.
  const hook = (fn, arg) => page.evaluate(fn, arg);

  /**
   * A ready store whose skeleton has landed AND rendered position nodes (the
   * hook's `ready` alone lies). `onlyRenderVisibleElements` is on, so only a
   * fit-all view renders every position; a deep link lands zoomed in.
   */
  async function graphReady(minRendered) {
    await waitFor(
      () => page.evaluate(() => window.__matmindGraph !== undefined),
      'window.__matmindGraph missing — the build must set VITE_SMOKE=1 (npm run smoke does)',
      30_000,
    );
    await waitFor(
      () =>
        page.evaluate(
          (min) =>
            window.__matmindGraph?.ready === true &&
            window.__matmindGraph.getState().layoutStatus === 'ready' &&
            window.__matmindGraph.positionCount > 10 &&
            document.querySelectorAll('.react-flow__node-position').length >= min,
          minRendered,
        ),
      `graph never rendered ${minRendered}+ position nodes`,
      30_000,
    );
  }

  /** Resolves once the viewport transform has held still for ~300 ms. */
  async function cameraSettled(message) {
    let last = null;
    let still = 0;
    await waitFor(
      async () => {
        const now = await page.evaluate(
          () => document.querySelector('.react-flow__viewport')?.style.transform ?? '',
        );
        still = now === last ? still + 1 : 0;
        last = now;
        return still >= 3;
      },
      message,
      10_000,
      100,
    );
  }

  /** The first sample point in the free area above the sheet that is BARE pane. */
  function panePoint() {
    return page.evaluate(() => {
      const stage = document.querySelector('.g-stage')?.getBoundingClientRect();
      if (!stage) return null;
      const band = document.querySelector('.g-toolbar')?.getBoundingClientRect();
      const sheet = document.querySelector('.k-sheet')?.getBoundingClientRect();
      const top = Math.max(stage.top, band ? band.bottom : stage.top) + 12;
      const bottom = Math.min(stage.bottom, sheet ? sheet.top : stage.bottom) - 12;
      for (let y = top; y <= bottom; y += 16) {
        for (let x = stage.left + 70; x <= stage.right - 70; x += 16) {
          const el = document.elementFromPoint(x, y);
          if (el?.classList.contains('react-flow__pane')) return { x, y };
        }
      }
      return null;
    });
  }

  const viewportTransform = () =>
    page.evaluate(() => document.querySelector('.react-flow__viewport')?.style.transform ?? '');

  /** Where a control is, and whether a tap at its centre reaches it. */
  const whereIs = (locator) =>
    locator.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        left: Math.round(r.left),
        right: Math.round(r.right),
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        hit: hit !== null && (hit === el || el.contains(hit)),
      };
    });

  let expandedPosition = '';
  let technique = { id: '', name: '' };
  /** The positions whose name is not whole and inside the stage (every one has to be). */
  async function cutNames() {
    const names = await page.evaluate(() => {
      const stage = document.querySelector('.g-stage').getBoundingClientRect();
      return [...document.querySelectorAll('.n-station .n-name')].map((el) => {
        const r = el.getBoundingClientRect();
        const whole =
          r.width > 0 &&
          el.scrollWidth <= el.clientWidth + 1 &&
          r.left >= stage.left &&
          r.right <= stage.right;
        return { name: el.textContent, whole };
      });
    });
    const count = await hook(() => window.__matmindGraph.positionCount);
    assert(names.length === count, `${names.length} names for ${count} positions`);
    return names.filter((n) => !n.whole).map((n) => n.name);
  }

  await step(
    'first open: the whole map, every position named; Overview brings it back',
    async () => {
      await page.goto(`${BASE}/graph`, { waitUntil: 'domcontentloaded' });
      // The seed's map fits a phone with its stations still targets, so a first
      // open shows all of it; a bigger one would start on Today's suggestion
      // (motion/camera.ts `home`, tests/graph-camera.test.ts).
      await graphReady(11);
      await cameraSettled('the camera never settled after the first open');
      const count = await hook(() => window.__matmindGraph.positionCount);
      assert(count > 10, `expected >10 positions, got ${count}`);
      await waitFor(
        () =>
          page.evaluate(() => {
            const lines = [...document.querySelectorAll('.g-lines .g-line[data-line]')];
            return lines.length > 10 && lines.every((line) => line.getAttribute('d'));
          }),
        "the map's lines were never drawn (the worker's plan never came?)",
      );
      const landing = await cutNames();
      assert(landing.length === 0, `names cut or off the screen at first: ${landing.join(', ')}`);
      // Close in on one position, then the whole map again, one tap away.
      const home = await hook(() => window.__matmindGraph.homeSuggestion);
      assert(
        home !== null,
        'the seed has a rehearse suggestion, so a bigger map would have a home',
      );
      await hook(
        (id) =>
          window.__matmindGraph.dispatch({ type: 'camera/request', goal: { kind: 'detail', id } }),
        home,
      );
      await waitFor(
        () => hook(() => window.__matmindGraph.tier === 'detail'),
        `the camera never closed in on ${home}`,
      );
      await cameraSettled('the camera never settled on a position');
      await page.getByRole('button', { name: 'Overview', exact: true }).click();
      await cameraSettled('the camera never settled after Overview');
      await graphReady(11);
      const back = await cutNames();
      assert(back.length === 0, `names cut or off the screen on the overview: ${back.join(', ')}`);
    },
  );

  await step('a first position tap at Map tier dives to Region (first use, F1)', async () => {
    // Overview left the phone at Map tier, where techniques have no names and
    // take no tap: opening a position there must also bring the camera to Region.
    const tier = () => page.evaluate(() => document.querySelector('.react-flow')?.dataset.tier);
    assert((await tier()) === 'map', `expected Overview at Map tier, got ${await tier()}`);
    const first = await hook(() => Object.keys(window.__matmindGraph.layout())[0]);
    await hook((p) => window.__matmindGraph.tap(p), first);
    await waitFor(
      async () => (await tier()) !== 'map',
      `tapping ${first} at Map tier left the camera at Map (its techniques stay nameless)`,
    );
    await cameraSettled('camera did not settle after the Map → Region dive');
    // Collapse it again so the next step starts from a clean map.
    await hook((p) => window.__matmindGraph.tap(p), first);
    await waitFor(
      () => hook((p) => !window.__matmindGraph.getState().mounted.has(p), first),
      `second tap on ${first} did not collapse (and unmount) it`,
    );
  });

  await step(
    'tap a closed position: it opens, its techniques named, its card says what to do',
    async () => {
      const positions = await hook(() => Object.keys(window.__matmindGraph.layout()));
      for (const id of positions) {
        const state = await hook(() => ({
          expanded: window.__matmindGraph.expanded,
          before: window.__matmindGraph.mountedIds(),
        }));
        if (state.expanded.includes(id)) continue;
        await hook((p) => window.__matmindGraph.tap(p), id);
        await waitFor(
          () =>
            hook(
              (p) =>
                window.__matmindGraph.expanded.includes(p) &&
                window.__matmindGraph.selectedId === p,
              id,
            ),
          `tap on ${id} did not expand + select it`,
        );
        const children = await hook(
          ({ before }) => {
            const known = new Set(before);
            return window.__matmindGraph
              .mountedIds()
              .filter(
                (m) =>
                  !known.has(m) &&
                  document.querySelector(`.react-flow__node-technique[data-id="${CSS.escape(m)}"]`),
              );
          },
          { before: state.before },
        );
        if (children.length > 0) {
          expandedPosition = id;
          break;
        }
        await hook((p) => window.__matmindGraph.tap(p), id); // childless: collapse, try the next
      }
      assert(expandedPosition !== '', 'no position with techniques could be expanded');
      // What used to wait behind a long press: named buttons, on the card in hand.
      const card = page.getByRole('region', { name: 'In hand' });
      for (const name of ['Notes', 'Focus', 'Arrange positions']) {
        const at = await whereIs(card.getByRole('button', { name, exact: true }));
        assert(at.hit, `the position's card: "${name}" is covered`);
        assert(at.height >= 44 && at.width >= 44, `"${name}" is ${at.width} × ${at.height} px`);
      }
      // Every technique of it is named, in full: nothing is cut, nothing left out.
      await cameraSettled('camera did not settle on the open position');
      const names = await page.evaluate(() =>
        [...document.querySelectorAll('.react-flow__node-technique')].map((node) => {
          const label = node.querySelector('.n-label-text');
          const name = node.querySelector('.n-stop')?.getAttribute('aria-label') ?? '';
          return {
            name,
            whole:
              label !== null &&
              label.textContent.trim() === name &&
              label.scrollWidth <= label.clientWidth + 1 &&
              getComputedStyle(label).visibility === 'visible',
          };
        }),
      );
      assert(names.length > 0, 'the open position shows no technique');
      const cut = names.filter((n) => !n.whole).map((n) => n.name);
      assert(cut.length === 0, `techniques not named in full: ${cut.join(', ')}`);
    },
  );

  await step(
    'real click on a technique opens the sheet: #id + ?t=, no modal dialog, camera reveals it',
    async () => {
      // A bead of the overview takes no tap: come to Detail, then click for real.
      await hook(
        (p) =>
          window.__matmindGraph.dispatch({
            type: 'camera/request',
            goal: { kind: 'detail', id: p },
          }),
        expandedPosition,
      );
      await waitFor(
        () => hook(() => window.__matmindGraph.tier === 'detail'),
        'camera never reached the Detail tier',
      );
      await cameraSettled('camera did not settle at Detail');
      // Prefer a disc the HALF sheet is about to cover: the camera then has to
      // move, which is what a real click used to break (d3 reports a click as a
      // gesture, and its deferred end re-based the camera, killing the reveal).
      // The sheet stops at the tab bar, so its top is 55 % of the STAGE up.
      const target = await hook((posId) => {
        const band = document.querySelector('.g-toolbar')?.getBoundingClientRect().bottom ?? 0;
        const stage = document.querySelector('.g-stage')?.getBoundingClientRect();
        if (!stage) return null;
        const sheetTop = stage.bottom - Math.round(stage.height * 0.55);
        const known = new Set(Object.keys(window.__matmindGraph.layout()));
        let best = null;
        for (const id of window.__matmindGraph.mountedIds()) {
          if (known.has(id)) continue;
          const node = document.querySelector(
            `.react-flow__node-technique[data-id="${CSS.escape(id)}"]`,
          );
          const disc = node?.querySelector('.n-stop');
          if (!disc) continue;
          const r = disc.getBoundingClientRect();
          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;
          if (y < band || y > stage.bottom - 8 || x < 0 || x > window.innerWidth) continue;
          const hit = document.elementFromPoint(x, y)?.closest('.react-flow__node');
          if (hit?.getAttribute('data-id') !== id) continue;
          const covered = y - r.height / 2 > sheetTop;
          if (best === null || (covered && !best.covered)) {
            best = {
              id,
              name: disc.getAttribute('aria-label') ?? id,
              x,
              y,
              posId,
              covered,
              sheetTop,
            };
          }
        }
        return best;
      }, expandedPosition);
      assert(target !== null, `no hit-testable technique disc of ${expandedPosition} on screen`);
      assert(
        target.covered,
        `no technique of ${expandedPosition} sits where the half sheet will open (top ${target.sheetTop})`,
      );
      technique = { id: target.id, name: target.name };
      const before = await viewportTransform();
      // A hardware click delivers mousedown, mouseup AND click in ONE task,
      // so a timer that mouseup queues (React Flow's deferred onMoveEnd) runs
      // AFTER the click has started its camera move — the ordering the old
      // hand-over broke. Playwright's CDP click splits them across tasks and
      // hides the bug, so the sequence is dispatched here in one task, on the
      // element the point hit-tests to.
      await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        if (el === null) return;
        const init = {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
          clientX: x,
          clientY: y,
          button: 0,
        };
        const pointer = { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true };
        el.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }));
        el.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }));
        el.dispatchEvent(new PointerEvent('pointerup', pointer));
        el.dispatchEvent(new MouseEvent('mouseup', init));
        el.dispatchEvent(new MouseEvent('click', { ...init, detail: 1 }));
      }, target);
      await waitFor(
        () => hook((id) => window.__matmindGraph.sheet?.id === id, target.id),
        `clicking ${target.id} did not open its sheet`,
      );
      await page
        .locator('.k-sheet')
        .getByText(target.name, { exact: false })
        .first()
        .waitFor({ state: 'visible', timeout: 15_000 });
      await waitFor(
        () =>
          page.evaluate(
            (id) =>
              decodeURIComponent(location.hash) === `#${id}` &&
              new URLSearchParams(location.search).get('t') === id,
            target.id,
          ),
        `URL did not become ?t=${target.id}#${target.id}`,
      );
      const modal = await page.evaluate(() => ({
        modal: document.querySelector('dialog:modal') !== null,
        backdrop: document.querySelector('.k-sheet-backdrop') !== null,
      }));
      assert(!modal.modal, 'a dialog:modal is open while the graph sheet is up (§1 CORRECTION)');
      assert(!modal.backdrop, 'the graph sheet rendered a scrim — it must be non-modal');
      // The sheet rests at half ABOVE the tab bar (F4), and the camera moved the
      // clicked technique clear of it.
      await waitFor(
        () =>
          page.evaluate(
            (top) =>
              Math.abs(
                (document.querySelector('.k-sheet')?.getBoundingClientRect().top ?? -1e6) - top,
              ) <= 2,
            target.sheetTop,
          ),
        `the half sheet did not settle at ${target.sheetTop}px (the tab bar must not cover it)`,
      );
      await cameraSettled('camera did not settle after revealing the clicked technique');
      const after = await page.evaluate((id) => {
        const disc = document
          .querySelector(`.react-flow__node-technique[data-id="${CSS.escape(id)}"] .n-stop`)
          ?.getBoundingClientRect();
        return disc ? disc.bottom : null;
      }, target.id);
      assert(
        (await viewportTransform()) !== before,
        'the camera never moved: the click that opened the sheet left its technique under it',
      );
      assert(
        after !== null && after <= target.sheetTop,
        `the clicked technique still sits under the sheet (disc bottom ${after}, sheet top ${target.sheetTop})`,
      );
    },
  );

  await step('phone: at peek, Overview and Lists sit above the sheet (plan §4.5)', async () => {
    // The lists "stay reachable at peek height". The sheet's detents sit
    // above the tab bar, so at peek its whole 88 px covers the bottom band
    // the map's buttons rest in: they have to ride above it.
    const geometry = await page.evaluate(() => {
      const handle = document.querySelector('.k-sheet .k-sheet__handle')?.getBoundingClientRect();
      const sheet = document.querySelector('.k-sheet')?.getBoundingClientRect();
      const stage = document.querySelector('.g-stage')?.getBoundingClientRect();
      return handle && sheet && stage
        ? {
            x: handle.left + handle.width / 2,
            y: handle.top + handle.height / 2,
            sheetTop: sheet.top,
            stageBottom: stage.bottom,
          }
        : null;
    });
    assert(geometry !== null, 'no open graph sheet with a drag handle');
    const peekTop = geometry.stageBottom - 88;
    await page.mouse.move(geometry.x, geometry.y);
    await page.mouse.down();
    await page.mouse.move(geometry.x, geometry.y + (peekTop - geometry.sheetTop), { steps: 24 });
    await sleep(250); // no fling: the release decides by position
    await page.mouse.move(geometry.x, geometry.y + (peekTop - geometry.sheetTop) + 1);
    await page.mouse.up();
    await waitFor(
      () => hook(() => window.__matmindGraph.getState().sheet?.detent === 'peek'),
      'dragging the sheet down did not rest it at peek',
    );
    await waitFor(
      () =>
        page.evaluate(
          (top) =>
            Math.abs(
              (document.querySelector('.k-sheet')?.getBoundingClientRect().top ?? -1e6) - top,
            ) <= 2,
          peekTop,
        ),
      `the peek sheet did not settle at ${peekTop}px`,
    );
    for (const name of ['Overview', 'Lists']) {
      const button = page.getByRole('button', { name, exact: true });
      await waitFor(
        async () => (await button.count()) === 1 && (await whereIs(button)).hit,
        `"${name}" is covered by the peek sheet (or missing)`,
        5_000,
      );
      const at = await whereIs(button);
      assert(at.bottom <= peekTop, `"${name}" runs under the peek sheet's top edge`);
    }
    // Two fingers do it on a touch screen: − / + only when Map tools asks for them.
    assert(
      (await page.getByRole('button', { name: 'Zoom in', exact: true }).count()) === 0,
      '− / + stand on a touch map nobody asked them on',
    );
  });

  await step('real click on the map above the sheet closes it (non-modal, D2)', async () => {
    await cameraSettled('camera did not settle after the sheet opened');
    let closed = false;
    for (let attempt = 1; attempt <= 3 && !closed; attempt++) {
      const point = await panePoint();
      assert(point !== null, 'no bare-pane point above the sheet');
      await page.mouse.click(point.x, point.y);
      // +250 ms pane-tap classifier delay, then the peel.
      closed =
        (await within(() => hook(() => window.__matmindGraph.sheet === null), 1_500, 100)) !== null;
      if (!closed) await cameraSettled('camera did not settle between pane taps');
    }
    assert(closed, 'three real clicks above the sheet did not close it');
    assert(
      await hook((id) => window.__matmindGraph.selectedId === id, technique.id),
      'the pane tap peeled more than the sheet (selection lost)',
    );
    // Closing POPS the entry the sheet pushed (no duplicate for back to land
    // on), and the landed entry is rewritten asynchronously: wait for it.
    await waitFor(
      () =>
        page.evaluate(
          (id) =>
            new URLSearchParams(location.search).get('t') === null &&
            decodeURIComponent(location.hash) === `#${id}`,
          technique.id,
        ),
      'closing the sheet did not leave /graph#<id> without ?t=',
    );
    await waitFor(
      () => page.evaluate(() => document.querySelector('.k-sheet') === null),
      'the sheet never left the DOM',
      5_000,
    );
  });

  await step('back closes a reopened sheet; Escape peels one layer', async () => {
    await hook((id) => window.__matmindGraph.tap(id), technique.id);
    await waitFor(
      () =>
        page.evaluate((id) => new URLSearchParams(location.search).get('t') === id, technique.id),
      'reopening the technique did not push ?t=',
    );
    await page.goBack();
    await waitFor(
      () =>
        page.evaluate(
          (id) =>
            location.pathname === '/graph' &&
            !location.search.includes('t=') &&
            window.__matmindGraph?.sheet === null &&
            window.__matmindGraph.selectedId === id,
          technique.id,
        ),
      'history back did not close the sheet on /graph',
    );
    await hook((id) => window.__matmindGraph.tap(id), technique.id);
    await waitFor(() => hook(() => window.__matmindGraph.sheet !== null), 'sheet did not reopen');
    await page.keyboard.press('Escape');
    await waitFor(
      () =>
        hook(
          (id) => window.__matmindGraph.sheet === null && window.__matmindGraph.selectedId === id,
          technique.id,
        ),
      'Escape did not peel exactly the sheet',
    );
    const errors = await hook(() => window.__matmindGraph.errors);
    assert(errors.length === 0, `React Flow errors: ${errors.join(' | ')}`);
  });

  await step('position sheet → Open in Library stays on Library; back retraces', async () => {
    // The card's Notes, through the reducer: it pushes the sheet's own marked
    // `?p=` entry — the entry a closing sheet pops with history.back().
    await hook(
      (id) => window.__matmindGraph.dispatch({ type: 'sheet/openPosition', id }),
      expandedPosition,
    );
    await waitFor(
      () =>
        page.evaluate(
          (id) => new URLSearchParams(location.search).get('p') === id,
          expandedPosition,
        ),
      `opening the position sheet did not push ?p=${expandedPosition}`,
    );
    const open = page.locator('.k-sheet').getByRole('button', { name: 'Open in Library' });
    await open.waitFor({ state: 'visible', timeout: 15_000 });
    await open.click();
    const library = `/library/${encodeURIComponent(expandedPosition)}`;
    await waitFor(
      () => page.evaluate((path) => location.pathname === path, library),
      `Open in Library did not reach ${library}`,
    );
    // The button closes the sheet AND navigates in one handler. A pop of the
    // sheet's entry left queued under the router's push would traverse OFF
    // Library a moment later, so it has to still be there after a while.
    await sleep(1_000);
    const where = await page.evaluate(() => location.pathname + location.search + location.hash);
    assert(where === library, `Open in Library bounced to ${where}`);
    // Back retraces the step: the graph, with the sheet the user left from.
    await page.goBack();
    await waitFor(
      () =>
        page.evaluate(
          (id) => location.pathname === '/graph' && window.__matmindGraph?.sheet?.id === id,
          expandedPosition,
        ),
      'history back from Library did not return to the graph with the position sheet',
    );
    // Close it so the next step starts from a sheet-less `/graph#id` (its
    // goto must stay a same-document hash change).
    await page.keyboard.press('Escape');
    await waitFor(
      () =>
        page.evaluate(
          () =>
            window.__matmindGraph?.sheet === null && location.search === '' && location.hash !== '',
        ),
      'closing the reopened position sheet did not leave /graph#<id>',
    );
  });

  await step('hash change to /graph#entry_to_slx selects the node (same document)', async () => {
    // Only the fragment changes here, so this is a same-document navigation:
    // the mounted screen's hashchange listener handles it.
    await page.goto(`${BASE}/graph#entry_to_slx`, { waitUntil: 'domcontentloaded' });
    await graphReady(1); // the link lands zoomed in on its target
    await waitFor(
      () => hook(() => window.__matmindGraph.selectedId === 'entry_to_slx'),
      'deep link did not select entry_to_slx',
    );
    await waitFor(
      () =>
        page.evaluate(
          () => document.querySelector('.react-flow__node[data-id="entry_to_slx"]') !== null,
        ),
      'entry_to_slx is not rendered after the deep link',
    );
    const errors = await hook(() => window.__matmindGraph.errors);
    assert(errors.length === 0, `React Flow errors: ${errors.join(' | ')}`);
  });

  await step('cold load of /graph#entry_to_slx selects the node (new document)', async () => {
    // A shared link opened fresh: App boot, the screen mounting, `ready` carrying the link, the layout from Dexie. A
    // different pathname first, so the goto is a real document load.
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      window.__smokePreviousDocument = true;
    });
    await page.goto(`${BASE}/graph#entry_to_slx`, { waitUntil: 'domcontentloaded' });
    assert(
      await page.evaluate(() => window.__smokePreviousDocument === undefined),
      'the goto did not load a new document',
    );
    await graphReady(1);
    await waitFor(
      () => hook(() => window.__matmindGraph.selectedId === 'entry_to_slx'),
      'the cold deep link did not select entry_to_slx',
    );
    await waitFor(
      () =>
        page.evaluate(
          () => document.querySelector('.react-flow__node[data-id="entry_to_slx"]') !== null,
        ),
      'entry_to_slx is not rendered after the cold deep link',
    );
    const errors = await hook(() => window.__matmindGraph.errors);
    assert(errors.length === 0, `React Flow errors: ${errors.join(' | ')}`);
  });

  await step('a position written by another client is placed and drawn (reconcile)', async () => {
    // Another tab / a sync writes through its own Dexie; the app's live query
    // hears it over Dexie's BroadcastChannel, exactly like a second tab. The
    // reconcile of that emission must see the NEW view (it used to reduce
    // against the previous one and never place the position).
    await page.addScriptTag({ path: join(ROOT, 'node_modules/dexie/dist/dexie.js') });
    const id = 'smoke_new_position';
    const write = (op) =>
      page.evaluate(
        async ({ pid, kind }) => {
          const db = new window.Dexie('matmind');
          await db.open();
          const now = new Date().toISOString();
          if (kind === 'put') {
            await db.table('positions').put({
              id: pid,
              name: 'Smoke new position',
              kind: 'position',
              type: 'top',
              notes_md: '',
              sort_order: 999,
              created_at: now,
              updated_at: now,
              deleted_at: null,
            });
          } else {
            await db.table('positions').delete(pid);
          }
          db.close();
        },
        { pid: id, kind: op },
      );
    await write('put');
    await waitFor(
      () => hook((pid) => pid in window.__matmindGraph.layout(), id),
      'the new position never got a layout point (reconcile ran against a stale view)',
    );
    await hook((pid) => window.__matmindGraph.dispatch({ type: 'navigate', id: pid }), id);
    await waitFor(
      () =>
        page.evaluate(
          (pid) =>
            document.querySelector(`.react-flow__node-position[data-id="${CSS.escape(pid)}"]`) !==
            null,
          id,
        ),
      'the new position was placed but never drawn',
    );
    await write('delete');
    await waitFor(
      () =>
        hook(
          (pid) =>
            !(pid in window.__matmindGraph.layout()) && window.__matmindGraph.selectedId !== pid,
          id,
        ),
      'the deleted position kept its layout point or its selection',
    );
    const errors = await hook(() => window.__matmindGraph.errors);
    assert(errors.length === 0, `React Flow errors: ${errors.join(' | ')}`);
  });

  await step('desktop 1280: the floating chrome stays clear of the side panel', async () => {
    // At ≥ 1024 px the 400 px panel runs the full height over the map, so
    // every control that floats over the map has to stop at its left edge
    // (`.g-screen--panel`). A regression here hid Filters / Map actions under
    // the panel at every desktop width without failing any phone step.
    const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const dp = await desk.newPage();
      await dp.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await dp.getByLabel('Password', { exact: true }).fill(PASSWORD);
      await dp.getByRole('button', { name: 'Unlock' }).click();
      await todayHero(dp).waitFor({ state: 'visible', timeout: 60_000 });
      // exact: Today's drill card also links "See on the map" (Phase 3 T-5).
      await dp.getByRole('link', { name: 'Graph', exact: true }).click();
      await waitFor(
        () =>
          dp.evaluate(
            () =>
              document.querySelector('.g-screen--panel .g-panel') !== null &&
              document.querySelectorAll('.react-flow__node-position').length > 0,
          ),
        'the desktop graph never rendered its map beside the panel',
        30_000,
      );
      const panel = await whereIs(dp.locator('.g-panel'));
      for (const [role, name] of [
        ['searchbox', 'Search the map'],
        ['button', 'Filters'],
        ['button', 'Tools'],
        ['button', 'Overview'],
        ['button', 'Zoom out'],
        ['button', 'Zoom in'],
      ]) {
        const control = dp.getByRole(role, { name, exact: true });
        await control.waitFor({ state: 'visible', timeout: 15_000 });
        const at = await whereIs(control);
        assert(at.hit, `"${name}" is covered: elementFromPoint misses it`);
        assert(
          at.right <= panel.left,
          `"${name}" runs under the panel (right ${at.right} > panel ${panel.left})`,
        );
      }
      // Nothing in hand: the panel holds the lists, so the map needs no button for them.
      await dp.locator('.g-panel').getByRole('tab', { name: /^Due/ }).waitFor({ timeout: 15_000 });
      assert(
        (await dp.getByRole('button', { name: 'Lists', exact: true }).count()) === 0,
        'a Lists button beside the panel that shows them',
      );
    } finally {
      await desk.close();
    }
  });

  await step('desktop 840–874: the Library pane head keeps every position name whole', async () => {
    // ≥ 840 px the pane's labelled "New technique" and the pencil share the
    // head with the position name. At 840–874 px they left the name ~112 px,
    // and `overflow-wrap: anywhere` split "Competition & Progression"
    // mid-word (follow-up A5, round 1). The head now wraps: the actions stay
    // beside a name that fits on one line next to them, and drop under it,
    // right-aligned, otherwise. Every name is measured in the live head (the
    // h2's text node is swapped in place) at each width of the tight band.
    const band = await browser.newContext({ viewport: { width: 840, height: 800 } });
    try {
      const lp = await band.newPage();
      await lp.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await lp.getByLabel('Password', { exact: true }).fill(PASSWORD);
      await lp.getByRole('button', { name: 'Unlock' }).click();
      await todayHero(lp).waitFor({ state: 'visible', timeout: 60_000 });
      await waitFor(
        async () => (await idbCount(lp, 'positions')) > 0,
        'no position reached IndexedDB at 840 px',
      );
      const live = (await idbRows(lp, 'positions')).filter((row) => row.deleted_at === null);
      assert(live.length > 0, 'no live position to open in the Library');
      await lp.goto(`${BASE}/library/${encodeURIComponent(live[0].id)}`, {
        waitUntil: 'domcontentloaded',
      });
      const newTechnique = lp.getByRole('button', { name: 'New technique', exact: true });
      await newTechnique.waitFor({ state: 'visible', timeout: 30_000 });
      await lp.locator('.lb-pane__head .lb-pane__title').waitFor({ timeout: 30_000 });
      // The data's names plus the two the regression was found with.
      const names = [
        ...new Set([
          ...live.map((row) => row.name),
          'Competition & Progression',
          'Headquarters',
          'Standing',
        ]),
      ];
      for (const width of [840, 844, 852, 860, 874]) {
        await lp.setViewportSize({ width, height: 800 });
        await lp.evaluate(
          () =>
            new Promise((resolve) =>
              window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)),
            ),
        );
        const report = await lp.evaluate((list) => {
          const head = document.querySelector('.lb-pane__head');
          const heading = head?.querySelector('.lb-pane__heading');
          const title = head?.querySelector('.lb-pane__title');
          const subtitle = head?.querySelector('.lb-pane__subtitle');
          const actions = head?.querySelector('.lb-pane__actions');
          const node = title?.firstChild;
          if (!head || !heading || !title || !actions || !node || node.nodeType !== 3) {
            return { missing: true, rows: [] };
          }
          const oneLine = (el) => {
            el.style.whiteSpace = 'nowrap';
            const range = document.createRange();
            range.selectNodeContents(el);
            const w = range.getBoundingClientRect().width;
            el.style.whiteSpace = '';
            return w;
          };
          const lineHeight = parseFloat(window.getComputedStyle(title).lineHeight);
          const gap = parseFloat(window.getComputedStyle(head).columnGap);
          const saved = node.data;
          const rows = list.map((name) => {
            node.data = name;
            const h = head.getBoundingClientRect();
            const g = heading.getBoundingClientRect();
            const a = actions.getBoundingClientRect();
            const broken = [];
            for (const m of name.matchAll(/\S+/g)) {
              const range = document.createRange();
              range.setStart(node, m.index);
              range.setEnd(node, m.index + m[0].length);
              const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
              if (tops.size > 1) broken.push(m[0]);
            }
            const want = Math.max(oneLine(title), subtitle ? oneLine(subtitle) : 0);
            return {
              name,
              broken,
              lines: Math.round(title.getBoundingClientRect().height / lineHeight),
              fitsPane: want <= h.width,
              // Beside iff the heading's one-line width fits next to the actions;
              // `edge` skips a sub-pixel tie.
              fitsBeside: want + gap + a.width <= h.width,
              edge: Math.abs(want + gap + a.width - h.width) < 1,
              beside: a.top < g.bottom,
              inside: a.left >= h.left - 0.5 && a.right <= h.right + 0.5,
              flushRight: Math.abs(h.right - a.right) <= 1,
            };
          });
          node.data = saved;
          return {
            missing: false,
            rows,
            overflow: document.documentElement.scrollWidth - window.innerWidth,
          };
        }, names);
        assert(!report.missing, `${width}px: the Library pane head is missing`);
        assert(
          report.overflow <= 0,
          `${width}px: the page scrolls sideways (${report.overflow}px)`,
        );
        for (const r of report.rows) {
          const at = `${width}px "${r.name}"`;
          assert(r.broken.length === 0, `${at}: breaks inside ${r.broken.join(', ')}`);
          assert(
            !r.fitsPane || r.lines === 1,
            `${at}: wraps to ${r.lines} lines in a pane it fits`,
          );
          assert(
            r.edge || r.beside === r.fitsBeside,
            `${at}: actions ${r.beside ? 'beside' : 'under'} the name, expected ${
              r.fitsBeside ? 'beside' : 'under'
            }`,
          );
          assert(r.inside && r.flushRight, `${at}: the actions leave the head's right edge`);
        }
        const button = await newTechnique.evaluate((el) => ({
          text: el.textContent?.trim() ?? '',
          height: el.getBoundingClientRect().height,
        }));
        assert(
          button.text === 'New technique' && button.height >= 44,
          `${width}px: "New technique" lost its label or its 44px (${JSON.stringify(button)})`,
        );
      }
    } finally {
      await band.close();
    }
  });

  // ── 3b. Focus mode (Phase 2 spec §7.3 #1) ─────────────────────────────────
  // The learning modes are driven through `window.__matmindGraph` like step 3,
  // and every write is read back from IndexedDB with `idbRows` (there is no
  // window hook onto Dexie). The mode surfaces live in a lazily loaded chunk,
  // so every DOM assertion waits for its element.
  /** React Flow's onError list must stay empty after every mode step. */
  /** review_log / rehearsal_log rows the learning modes wrote (checked on the server after 3g). */
  const learnWrites = [];
  async function noFlowErrors() {
    const errors = await hook(() => window.__matmindGraph.errors);
    assert(errors.length === 0, `React Flow errors: ${errors.join(' | ')}`);
  }

  await step(
    'focus mode: focus/set → degree 1, its position open, its controls in hand',
    async () => {
      await page.goto(`${BASE}/graph`, { waitUntil: 'domcontentloaded' });
      await graphReady(1);
      await hook(() =>
        window.__matmindGraph.dispatch({ type: 'focus/set', id: 'half_guard_bottom' }),
      );
      await waitFor(
        () =>
          hook(
            () =>
              window.__matmindGraph.focus?.id === 'half_guard_bottom' &&
              window.__matmindGraph.focus.degree === 1 &&
              window.__matmindGraph.expanded.includes('half_guard_bottom'),
          ),
        'focus/set did not focus half_guard_bottom at degree 1 with its techniques open',
      );
      const card = page.getByRole('region', { name: 'In hand' });
      for (const name of ['1 step', '2 steps', 'Path to…']) {
        await card.getByText(name, { exact: true }).waitFor({ state: 'visible', timeout: 15_000 });
      }
      assert(
        (await card
          .getByRole('button', { name: 'Focus', exact: true })
          .getAttribute('aria-pressed')) === 'true',
        'the card does not say its position is in focus',
      );
      // "Path to…", the end tapped for real: the path, its length, Rehearse.
      await card.getByRole('button', { name: 'Path to…' }).click();
      await card.getByText('Tap where you want to get to').waitFor({ timeout: 15_000 });
      await hook(() => window.__matmindGraph.tap('back_control'));
      await card
        .getByRole('button', { name: 'Rehearse', exact: true })
        .waitFor({ timeout: 15_000 });
      await card.getByRole('button', { name: 'Close the path' }).click();
      await hook(() => window.__matmindGraph.dispatch({ type: 'focus/clear' }));
      await waitFor(
        () => hook(() => window.__matmindGraph.focus === null),
        'focus/clear did not leave focus mode',
      );
      await noFlowErrors();
    },
  );

  // ── 3c. Recall mode (§7.3 #2): Got it → 4, Missed → 1, advances as applied ─
  /** The review_log row a grade wrote, once it lands (rows before = `before`). */
  async function newReviewRow(before, id) {
    return waitFor(
      async () =>
        (await idbRows(page, 'review_log')).find(
          (row) => row.technique_id === id && !before.some((b) => b.id === row.id),
        ) ?? null,
      `no review_log row was written for ${id}`,
    );
  }
  /**
   * `advances` is decided by canAdvanceSrs inside repo.recordReview — never
   * predicted here. What the smoke CAN check is that the write applied it:
   * an advancing row moved srs_state to this review, a logged-only one did not
   * (the gate files an advance only as the first of its Paris day, the one the
   * fold counts, so rows a past run left in the local D1 change nothing).
   */
  async function assertAdvancesApplied(row) {
    const srs = (await idbRows(page, 'srs_state')).find((r) => r.technique_id === row.technique_id);
    assert(row.advances === 0 || row.advances === 1, `advances ${row.advances} is not 0/1`);
    const moved = srs !== undefined && srs.last_review === row.reviewed_at;
    assert(
      moved === (row.advances === 1),
      `review_log advances=${row.advances} but srs_state.last_review ${moved ? 'moved' : 'did not move'} (${srs?.last_review} vs ${row.reviewed_at})`,
    );
  }

  await step(
    'recall: masked names → card → Got it writes quality 4, Missed quality 1',
    async () => {
      await hook(() => window.__matmindGraph.dispatch({ type: 'recall/toggle' }));
      await waitFor(
        () => hook(() => window.__matmindGraph.recall.on),
        'recall/toggle did not turn recall on',
      );
      await hook(() =>
        window.__matmindGraph.dispatch({ type: 'navigate', id: 'half_guard_bottom' }),
      );
      await waitFor(
        () =>
          page.evaluate(
            () => document.querySelectorAll('button[aria-label^="Hidden technique"]').length > 1,
          ),
        'recall mode shows no masked technique (button[aria-label^="Hidden technique"])',
      );
      const hidden = await hook(() => {
        const g = window.__matmindGraph;
        const known = new Set(Object.keys(g.layout()));
        const revealed = new Set(g.recall.revealed);
        return g.mountedIds().filter((id) => !known.has(id) && !revealed.has(id));
      });
      assert(hidden.length >= 2, `need two hidden techniques, got ${hidden.join(', ')}`);
      for (const [id, hit, quality] of [
        [hidden[0], true, 4],
        [hidden[1], false, 1],
      ]) {
        const before = await idbRows(page, 'review_log');
        await hook((t) => window.__matmindGraph.tap(t), id);
        await waitFor(
          () =>
            page.evaluate(
              () =>
                document.querySelector('.g-recall-card')?.textContent.includes('Reveal') === true,
            ),
          `tapping hidden ${id} did not open a recall card with Reveal`,
        );
        await hook(() => window.__matmindGraph.dispatch({ type: 'recall/reveal' }));
        await hook((h) => window.__matmindGraph.dispatch({ type: 'recall/grade', hit: h }), hit);
        const row = await newReviewRow(before, id);
        learnWrites.push(row.id);
        assert(
          row.quality === quality,
          `${hit ? 'Got it' : 'Missed'} wrote quality ${row.quality}, want ${quality}`,
        );
        await assertAdvancesApplied(row);
        await waitFor(
          () => hook(() => window.__matmindGraph.getState().recall.pending === null),
          'the recall card did not close after its grade was recorded',
        );
      }
      await hook(() => window.__matmindGraph.dispatch({ type: 'recall/toggle', on: false }));
      await waitFor(() => hook(() => !window.__matmindGraph.recall.on), 'recall did not turn off');
      await noFlowErrors();
    },
  );

  // ── 3d. Tour (§7.3 #3) + ?nav=tonight ──────────────────────────────────────
  await step(
    "tour: reveal → finish logs rehearsal_log mode 'chain'; summary; ?nav=tonight",
    async () => {
      const before = await idbRows(page, 'rehearsal_log');
      await hook(() =>
        window.__matmindGraph.dispatch({
          type: 'tour/start',
          startId: 'half_guard_bottom',
          targetId: 'back_control',
          origin: 'pick',
        }),
      );
      await waitFor(
        () => hook(() => window.__matmindGraph.tour?.phase === 'ask'),
        'tour/start did not start a tour in the ask phase',
      );
      await waitFor(
        () => page.evaluate(() => document.querySelector('.g-tour-head') !== null),
        'the tour step card never rendered',
      );
      await hook(() => window.__matmindGraph.dispatch({ type: 'tour/reveal' }));
      await waitFor(
        () => hook(() => window.__matmindGraph.tour?.phase === 'shown'),
        'reveal failed',
      );
      await hook(() => window.__matmindGraph.dispatch({ type: 'tour/finish' }));
      const row = await waitFor(
        async () =>
          (await idbRows(page, 'rehearsal_log')).find((r) => !before.some((b) => b.id === r.id)) ??
          null,
        'tour/finish wrote no rehearsal_log row',
      );
      assert(row.mode === 'chain', `rehearsal_log mode ${row.mode}, want 'chain'`);
      learnWrites.push(row.id);
      assert(
        Number.isInteger(row.duration_s) && row.duration_s >= 1,
        `duration_s ${row.duration_s}`,
      );
      await waitFor(
        () => page.evaluate(() => document.querySelector('.g-tour-summary') !== null),
        'the tour summary (.g-tour-summary) never showed',
      );
      await hook(() => window.__matmindGraph.dispatch({ type: 'tour/closeSummary' }));
      await waitFor(
        () => hook(() => window.__matmindGraph.tour === null),
        'closeSummary kept the tour',
      );
      // Today's drill link: `?nav=tonight` opens quick-nav on its Tonight tab.
      await page.goto(`${BASE}/graph?nav=tonight`, { waitUntil: 'domcontentloaded' });
      await graphReady(1);
      await waitFor(
        () =>
          hook(() => {
            const s = window.__matmindGraph.getState();
            return s.quickNav && s.quickNavTab === 'tonight';
          }),
        '?nav=tonight did not open quick-nav on Tonight',
      );
      await page
        .getByText('This week’s theme')
        .first()
        .waitFor({ state: 'visible', timeout: 15_000 });
      await hook(() => window.__matmindGraph.dispatch({ type: 'quickNav/set', open: false }));
      await noFlowErrors();
    },
  );

  // ── 3e. Fill-in-the-map quiz (§7.3 #4) ─────────────────────────────────────
  await step('quiz: "Where does …" in hand; picking the answer is correct', async () => {
    await hook(() => window.__matmindGraph.dispatch({ type: 'quiz/start' }));
    await waitFor(
      () =>
        page.evaluate(
          () => document.querySelector('.g-quiz')?.textContent.includes('Where does') === true,
        ),
      'the quiz card (.g-quiz "Where does …") never rendered',
    );
    const before = await idbRows(page, 'review_log');
    const tech = await hook(() => {
      const quiz = window.__matmindGraph.getState().quiz;
      window.__matmindGraph.dispatch({ type: 'quiz/pick', positionId: quiz.questions[0].answer });
      return quiz.questions[0].tech;
    });
    await waitFor(
      () => hook(() => window.__matmindGraph.getState().quiz?.results[0]?.correct === true),
      'picking the answer did not record a correct result',
    );
    // A correct pick is a successful retrieval of the leads-to link: quality 4.
    const row = await newReviewRow(before, tech);
    assert(row.quality === 4, `a correct quiz pick wrote quality ${row.quality}, want 4`);
    await assertAdvancesApplied(row);
    learnWrites.push(row.id);
    await hook(() => window.__matmindGraph.dispatch({ type: 'quiz/exit' }));
    await waitFor(() => hook(() => window.__matmindGraph.quiz === null), 'quiz/exit kept the quiz');
    await noFlowErrors();
  });

  // ── 3f. The map's search and its tools, by hand ────────────────────────────
  await step('map search: the matches are listed, the rest dims; a tap opens one', async () => {
    const field = page.getByRole('searchbox', { name: 'Search the map' });
    await field.fill('knee sl');
    const found = page.locator('.g-find');
    const row = found.getByRole('button', { name: /Knee Slide/ }).first();
    await row.waitFor({ state: 'visible', timeout: 15_000 });
    await waitFor(
      () =>
        hook(() => {
          const ids = window.__matmindGraph.getState().found;
          return ids !== null && ids.size > 0;
        }),
      'the words were listed but never dimmed the map',
    );
    await row.click();
    const opened = await waitFor(
      () => hook(() => window.__matmindGraph.sheet?.id ?? null),
      'a tap on a result opened nothing',
    );
    await page
      .locator('.k-sheet')
      .getByText('Knee Slide', { exact: false })
      .first()
      .waitFor({ state: 'visible', timeout: 15_000 });
    assert(
      (await field.inputValue()) === '',
      'the words stayed in the field after a result opened',
    );
    assert(
      await hook((id) => window.__matmindGraph.selectedId === id, opened),
      'the result opened its sheet but is not selected on the map',
    );
    await page.keyboard.press('Escape');
    await waitFor(() => hook(() => window.__matmindGraph.sheet === null), 'the sheet stayed open');
    await noFlowErrors();
  });

  await step('map tools: every tool in its group; Arrange by hand, then Done', async () => {
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    const tools = page.locator('.k-sheet');
    for (const name of ['Learn', 'Flow', 'Arrange', 'View']) {
      await tools.getByRole('heading', { name, exact: true }).waitFor({ timeout: 15_000 });
    }
    for (const name of [
      'Recall mode',
      'Fill in the map',
      'Mastery lens',
      'Chain player',
      'Arrange positions',
      'Auto-arrange',
      'Fit to screen',
      'Expand all',
      'Collapse all',
      'Zoom buttons',
    ]) {
      await tools.getByText(name, { exact: true }).waitFor({ state: 'visible', timeout: 5_000 });
    }
    await tools.getByText('Arrange positions', { exact: true }).click();
    const done = page.getByRole('button', { name: 'Done', exact: true });
    await done.waitFor({ state: 'visible', timeout: 15_000 });
    assert(await hook(() => window.__matmindGraph.getState().arrange), 'Arrange did not start');
    await waitFor(
      async () => (await whereIs(done)).hit,
      'the tools sheet still covers Done',
      5_000,
    );
    await done.click();
    await waitFor(
      () => hook(() => !window.__matmindGraph.getState().arrange),
      'Done did not end it',
    );
    await noFlowErrors();
  });

  // ── 3g. Mastery lens (§7.3 #5) ─────────────────────────────────────────────
  await step('mastery lens: .react-flow.is-lens + a 4-swatch legend', async () => {
    await hook(() => window.__matmindGraph.dispatch({ type: 'lens/toggle' }));
    await waitFor(
      () =>
        page.evaluate(
          () =>
            document.querySelector('.react-flow.is-lens') !== null &&
            document.querySelectorAll('.g-legend .g-legend-swatch').length === 4,
        ),
      'lens/toggle did not put .is-lens on the map and a 4-swatch .g-legend up',
    );
    await hook(() => window.__matmindGraph.dispatch({ type: 'lens/toggle' }));
    await waitFor(() => hook(() => !window.__matmindGraph.lens), 'the lens did not toggle off');
    await noFlowErrors();
  });

  await step(
    'learning writes sync: the outbox drains, nothing dead-lettered, the server has them',
    async () => {
      // The worker validates every pushed row against the sync mutation schema:
      // a grade or a rehearsal the graph wrote in a shape the server rejects
      // would be dead-lettered instead of reaching the other device.
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await waitFor(
        async () => (await idbCount(page, 'outbox')) === 0,
        'the learning writes never left the outbox',
        45_000,
        500,
      );
      const dead = await idbCount(page, 'deadLetter');
      assert(dead === 0, `${dead} write(s) dead-lettered by the server`);
      const res = await fetch(`${BASE}/api/sync/bootstrap`, {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert(res.ok, `bootstrap fetch failed (${res.status})`);
      const dump = await res.text();
      assert(learnWrites.length >= 4, `expected 4+ learning writes, got ${learnWrites.length}`);
      for (const id of learnWrites) assert(dump.includes(id), `the server has no row ${id}`);
    },
  );

  // ── 9. Settings export downloads a zip ────────────────────────────────────
  await step('settings export downloads a zip', async () => {
    await page.goto(`${BASE}/settings`, { waitUntil: 'domcontentloaded' });
    const downloadPromise = page.waitForEvent('download', { timeout: 30_000 });
    await page.getByRole('button', { name: /Download backup/ }).click();
    const download = await downloadPromise;
    assert(
      download.suggestedFilename().endsWith('.zip'),
      `expected .zip, got ${download.suggestedFilename()}`,
    );
    const dir = mkdtempSync(join(tmpdir(), 'matmind-smoke-'));
    const file = join(dir, download.suggestedFilename());
    await download.saveAs(file);
    const head = readFileSync(file).subarray(0, 2).toString('latin1');
    assert(head === 'PK', `download is not a zip (magic "${head}")`);
  });

  // ── Online share-target prefill ───────────────────────────────────────────
  await step('share-target prefills merged draft (online)', async () => {
    await page.goto(`${BASE}/capture?text=hello&title=T`, { waitUntil: 'domcontentloaded' });
    const textarea = page.getByLabel('Capture note');
    await waitFor(
      async () => (await textarea.inputValue()) === 'T\nhello',
      `merged draft mismatch: got ${JSON.stringify(await textarea.inputValue())}`,
    );
  });

  // ── 4. Capture OFFLINE → inbox item exists ────────────────────────────────
  await step('offline: capture note → saved to inbox', async () => {
    await context.setOffline(true);
    const textarea = page.getByLabel('Capture note');
    const holds = (text, message) =>
      waitFor(async () => (await textarea.inputValue()) === text, message);
    // Clear stands beside Save, so what it takes can come back.
    await page.getByRole('button', { name: 'Clear draft' }).click();
    await holds('', 'Clear left the draft');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await holds('T\nhello', 'Undo did not bring the draft back');
    await textarea.fill(uniqueNote);
    // A look at another screen, then a reload: the note is still there. Saved,
    // it is let go of (step 6 finds the shared text alone).
    await page.getByRole('link', { name: 'Today' }).first().click();
    await todayHero(page).waitFor({ timeout: 15_000 });
    await page.goBack();
    await holds(uniqueNote, 'leaving Capture lost the note');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await holds(uniqueNote, 'a reload lost the note');
    await page.getByRole('button', { name: 'Save to inbox' }).click();
    await page.getByText('Saved to inbox').waitFor({ timeout: 15_000 });
    const pending = await idbCount(page, 'inbox_items');
    assert(pending > 0, 'no inbox_items row after offline save');
  });

  await step('offline: inbox lists the captured item', async () => {
    await page.getByRole('button', { name: 'View in inbox' }).click();
    await page.getByText(uniqueNote.slice(0, 40), { exact: false }).first().waitFor({
      timeout: 15_000,
    });
  });

  // ── 5. Offline reload renders Today (precache proof) ─────────────────────
  await step('offline reload still renders Today (app shell precached)', async () => {
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await todayHero(page).waitFor({ timeout: 30_000 });
  });

  // ── 5b. Search from any screen, still offline (SPEC §7 Search) ────────────
  await step('offline search: a result opens, Back brings the results, then the page', async () => {
    const sheet = page.getByRole('dialog', { name: 'Search' });
    const field = sheet.getByRole('searchbox');
    const first = (name) => sheet.getByRole('button', { name }).first();
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    // The keyboard is up at once, and the deck's own abbreviation is enough.
    await waitFor(
      () => field.evaluate((el) => el === document.activeElement),
      'the search opened without the focus in its field',
    );
    await field.fill('slx');
    await first(/^Single Leg X/).click();
    await page.waitForURL(/\/library\/single_leg_x$/, { timeout: 15_000 });
    await sheet.waitFor({ state: 'detached', timeout: 15_000 });
    await page.getByRole('heading', { name: 'Single Leg X', level: 1 }).waitFor();
    await page.goBack();
    await first(/^Single Leg X/).waitFor({ timeout: 15_000 });
    assert((await field.inputValue()) === 'slx', 'Back lost the words that were searched');
    await page.goBack();
    await sheet.waitFor({ state: 'detached', timeout: 15_000 });
    assert(new URL(page.url()).pathname === '/', `Back left Today for ${page.url()}`);
    await todayHero(page).waitFor();
    // A concept opens where it stands, then its techniques on the map.
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await field.fill('torque');
    await first(/^Torque/).click();
    await first(/on the map$/).click();
    await page.waitForURL(/\/graph\?concept=torque$/, { timeout: 15_000 });
    await sheet.waitFor({ state: 'detached', timeout: 15_000 });
  });

  // ── 6. Offline share-target prefill ───────────────────────────────────────
  await step('offline share-target /capture?text=hello&title=T prefills', async () => {
    await page.goto(`${BASE}/capture?text=hello&title=T`, { waitUntil: 'domcontentloaded' });
    const textarea = page.getByLabel('Capture note');
    await waitFor(
      async () => (await textarea.inputValue()) === 'T\nhello',
      `offline merged draft mismatch: got ${JSON.stringify(await textarea.inputValue())}`,
    );
  });

  // ── Back online → outbox drains to the server ─────────────────────────────
  await step('back online: capture syncs to the server', async () => {
    await context.setOffline(false);
    // Belt and suspenders — CDP fires window 'online', but don't rely on it.
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await waitFor(
      async () => (await idbCount(page, 'outbox')) === 0,
      'outbox did not drain after coming back online',
      45_000,
      500,
    );
    const res = await fetch(`${BASE}/api/sync/bootstrap`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    assert(res.ok, `bootstrap fetch failed (${res.status})`);
    const dump = await res.text();
    assert(dump.includes(uniqueNote), 'server bootstrap does not contain the captured note');
    // Step 1's pick reached the server too (migration 0007, the push path).
    assert(dump.includes('"weekly_themes"'), 'server bootstrap has no weekly_themes table');
    assert(dump.includes('"week_start"'), 'server bootstrap holds no weekly theme pick');
  });

  // ── 9b. Off the mat (SPEC §7): Today's tick syncs, the timer logs, an offline weigh-in stays ──
  /** This week's stored value of an off-mat input on this device (undefined: no row). */
  async function storedThisWeek(key) {
    const { monday } = localWeek();
    const rows = await idbRows(page, 'offmat_entries');
    return rows.find((r) => r.scope === monday && r.key === key)?.value;
  }
  /**
   * This week's session box, unticked first if an earlier run of the smoke
   * ticked it — and the untick STORED before anything reloads the page (the
   * box shows unticked at once, its write lands a moment later).
   */
  async function offmatBox(name, session) {
    const box = page.getByRole('checkbox', { name: `${name} done` });
    await box.waitFor({ timeout: 30_000 });
    if (await box.isChecked()) {
      await box.click();
      await waitFor(async () => !(await box.isChecked()), `${name} would not untick`);
      await waitFor(
        async () => [undefined, 'null'].includes(await storedThisWeek(`done.${session}`)),
        `${name}'s untick was never stored`,
        15_000,
      );
    }
    return box;
  }
  /** Today's weekday (0 = Monday) and this week's Monday, on this machine's clock. */
  function localWeek(now = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    const wd = (now.getDay() + 6) % 7;
    const m = new Date(now.getFullYear(), now.getMonth(), now.getDate() - wd);
    return { wd, monday: `${m.getFullYear()}-${pad(m.getMonth() + 1)}-${pad(m.getDate())}` };
  }
  /**
   * A club week that makes today a run day, whatever the weekday: the four
   * club days after tomorrow, the big sparring on the first of them, so the
   * runs take the two free days left (today and the day before), never the
   * sparring's eve (tomorrow). Raw IndexedDB rows: device-only, never synced.
   */
  function runDayProfile(wd) {
    const at = new Date().toISOString();
    const row = (key, value) => ({
      scope: 'profile',
      key,
      value: JSON.stringify(value),
      updated_at: at,
      updated_seq: 0,
    });
    return [
      row('club.s1.day', (wd + 2) % 7),
      row('club.s2.day', (wd + 3) % 7),
      row('club.s3.day', (wd + 4) % 7),
      row('club.s4.day', (wd + 5) % 7),
      row('spar', 's1'),
    ];
  }

  await step("off the mat: Today's card ticks today's run, and it reaches the server", async () => {
    const since = new Date().toISOString();
    const { wd, monday } = localWeek();
    await idbWrite(page, 'offmat_entries', { put: runDayProfile(wd) });
    // A reload: Dexie's live queries see a raw IndexedDB write only then.
    await page.goto(`${BASE}/offmat`, { waitUntil: 'domcontentloaded' });
    await offmatBox('HIIT 20/10', 'hiit'); // for the timer step after this one
    await offmatBox('4×4 run #1', 'run1');
    await offmatBox('4×4 run #2', 'run2');
    await offmatBox('Strength circuit #1', 'force1');
    await offmatBox('Strength circuit #2', 'force2');
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    // Two sessions today (the run and its circuit): the button names the run.
    const mark = page.getByRole('button', { name: /^Mark 4×4 run #\d done$/ });
    await mark.waitFor({ timeout: 30_000 });
    const n = /#(\d)/.exec((await mark.textContent()) ?? '')?.[1];
    assert(n !== undefined, "Today's card names no run to mark");
    await mark.click();
    // Stored on the device (in the same transaction as its outbox op), then pushed.
    await waitFor(
      async () => (await storedThisWeek(`done.run${n}`)) === String(wd),
      `the tick of 4×4 run #${n} was never stored`,
      15_000,
    );
    await waitFor(
      async () => (await idbCount(page, 'outbox')) === 0,
      'the tick never left the outbox',
      45_000,
      500,
    );
    assert((await idbCount(page, 'deadLetter')) === 0, 'the server refused an off-mat write');
    const res = await fetch(`${BASE}/api/sync/bootstrap`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    assert(res.ok, `bootstrap fetch failed (${res.status})`);
    const rows = (await res.json()).changes?.offmat_entries ?? [];
    const tick = rows.find((r) => r.scope === monday && r.key === `done.run${n}`);
    assert(
      tick !== undefined && tick.value === String(wd) && tick.updated_at >= since,
      `this week's tick of 4×4 run #${n} never reached the server (${JSON.stringify(tick)})`,
    );
    // The circuit next, once the button lets go of the run; then "Add your
    // log" opens the run's log in the week, shown and focused.
    await page.getByRole('button', { name: 'Mark done', exact: true }).click({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Add your log' }).click();
    await page.waitForURL(/\/offmat$/, { timeout: 15_000 });
    await page.locator(`#om-log-run${n}`).waitFor({ state: 'visible', timeout: 15_000 });
    await waitFor(
      async () => await page.evaluate((id) => document.activeElement?.id === id, `om-log-run${n}`),
      "the run's log never took focus",
    );
  });

  await step('off the mat: the timer\'s "Log to my week" ticks the HIIT', async () => {
    await page.getByRole('radio', { name: 'Timer', exact: true }).click();
    await page.getByRole('radio', { name: /HIIT 20\/10/ }).click();
    // Under way, the view switch steps aside; its cross leads back to the week, the timer going.
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.getByRole('button', { name: /^Back to my week/ }).click();
    await page.getByRole('button', { name: /^Open the timer/ }).click({ timeout: 15_000 });
    const log = page.getByRole('button', { name: 'Log to my week' });
    for (let i = 0; i < 60 && (await log.count()) === 0; i += 1) {
      await page.getByRole('button', { name: 'Next step' }).click();
    }
    await log.click();
    await page.waitForURL(/\/offmat$/, { timeout: 15_000 });
    const box = page.getByRole('checkbox', { name: 'HIIT 20/10 done' });
    await waitFor(async () => await box.isChecked(), 'the HIIT never showed ticked');
    await page.locator('#om-log-hiit').waitFor({ timeout: 15_000 });
  });

  await step('off the mat: a weigh-in typed offline survives a reload', async () => {
    // A tenth that is never 0 ("71.0" is stored and shown as 71), compared as numbers.
    const t = Date.now();
    const kg = Number(`${70 + (t % 10)}.${1 + (t % 9)}`);
    const shown = async () =>
      Number((await page.locator('#om-weight-fasted').inputValue()).replace(',', '.'));
    await context.setOffline(true);
    const fasted = page.locator('#om-weight-fasted');
    await fasted.fill(String(kg).replace('.', ','));
    await fasted.press('Tab');
    // Stored on the device (the blur's write landed), waiting in the outbox.
    await waitFor(
      async () =>
        (await idbRows(page, 'offmat_entries')).some(
          (r) => r.key === 'weight.fasted' && JSON.parse(r.value) === kg,
        ),
      `the offline weigh-in (${kg} kg) was never stored`,
      15_000,
    );
    await page.goto(`${BASE}/offmat`, { waitUntil: 'domcontentloaded' });
    await waitFor(
      async () => (await shown()) === kg,
      `the offline weigh-in (${kg} kg) was not there after the reload`,
      30_000,
    );
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await waitFor(
      async () => (await idbCount(page, 'outbox')) === 0,
      'the weigh-in never left the outbox once back online',
      45_000,
      500,
    );
  });

  // ── The Library's field is the app's search (SPEC §7 Library) ────────────
  await step('library: its search opens a technique, and Back brings the words back', async () => {
    await page.goto(`${BASE}/library`, { waitUntil: 'domcontentloaded' });
    const field = page.getByRole('searchbox', { name: /^Search techniques/ });
    await field.fill('slx');
    const found = page.locator('.lb-results');
    const row = found.getByRole('button', { name: /SLX|Single Leg X/ });
    await waitFor(async () => (await row.count()) > 1, '"slx" found no technique', 30_000);
    // Never in a search: the way to the rules, the positions' order, the deck's upkeep.
    assert(
      (await page.getByRole('button', { name: 'Find duplicates' }).count()) === 0,
      'the tools stayed under the results',
    );
    const technique = (await idbRows(page, 'techniques')).find((t) => t.id === 'entry_to_slx');
    assert(technique !== undefined, 'the seeded deck has no entry_to_slx');
    await found.getByRole('button', { name: technique.name }).first().click();
    await page.waitForURL(/\/technique\/entry_to_slx/, { timeout: 15_000 });
    await page.getByRole('heading', { name: technique.name, level: 1 }).waitFor();
    await page.goBack();
    await page.waitForURL(/\/library\?q=slx$/, { timeout: 15_000 });
    await waitFor(async () => (await field.inputValue()) === 'slx', 'Back lost the words', 15_000);
    await found.getByRole('button', { name: technique.name }).first().waitFor();
  });

  // ── Rules (SPEC §7 "Rules") ──────────────────────────────────────────────
  /** Answers the Rules question on screen: its first option, or an "explain it" card graded 3. */
  const answerRuleQuestion = async () => {
    await page.locator('.ru-q').waitFor({ timeout: 15_000 });
    const option = page.locator('.ru-q__option').first();
    if ((await option.count()) > 0) {
      await option.click();
    } else {
      await page.getByRole('button', { name: 'Show the key points' }).click();
      await page.locator('.k-graderow button[data-q="3"]').click();
    }
    await page.locator('.ru-q__feedback').waitFor({ timeout: 15_000 });
  };

  await step(
    'rules: Library → Rules → a division → one drill answer, stored, synced, kept on reload',
    async () => {
      const since = new Date().toISOString();
      await page.goto(`${BASE}/library`, { waitUntil: 'domcontentloaded' });
      await page
        .getByRole('navigation', { name: 'Also in the Library' })
        .getByRole('link', { name: /^Rules/ })
        .click({ timeout: 30_000 });
      await page.waitForURL(/\/rules$/, { timeout: 15_000 });
      // "Can I…?" answers at once, whatever the division (a previous run's synced profile may hold one).
      await page.getByRole('button', { name: 'Knee bar', exact: true }).click({ timeout: 30_000 });
      await page.locator('.ru-cani__name', { hasText: 'Knee bar' }).waitFor({ timeout: 15_000 });
      const change = page.getByRole('button', { name: 'Change your division' });
      const set = page.getByRole('button', { name: 'Set your division' });
      await waitFor(
        async () => (await change.count()) > 0 || (await set.count()) > 0,
        'the Rules hub never showed its division',
        30_000,
      );
      if ((await change.count()) === 0) {
        await set.click();
        const save = page.getByRole('button', { name: 'Save', exact: true });
        await page.getByRole('dialog').getByLabel('Belt', { exact: true }).selectOption('blue');
        await page.getByLabel('Year of birth', { exact: true }).fill('1993');
        await save.click();
        await change.waitFor({ timeout: 15_000 });
      }
      const answered = new Date().toISOString();
      // The hub's Start: one tap from the first question.
      await page.getByRole('button', { name: /^Start · / }).click({ timeout: 30_000 });
      await answerRuleQuestion();
      // Stored on the device (with its outbox op), then pushed.
      const mine = async () =>
        (await idbRows(page, 'rule_review_log')).find((r) => r.reviewed_at >= answered)?.id;
      await waitFor(
        async () => (await mine()) !== undefined,
        'the drill answer was never stored',
        15_000,
      );
      const id = await mine();
      await waitFor(
        async () => (await idbCount(page, 'outbox')) === 0,
        'the drill answer never left the outbox',
        45_000,
        500,
      );
      assert((await idbCount(page, 'deadLetter')) === 0, 'the server refused a rule answer');
      const res = await fetch(`${BASE}/api/sync/bootstrap`, {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert(res.ok, `bootstrap fetch failed (${res.status})`);
      const rows = (await res.json()).changes?.rule_review_log ?? [];
      assert(
        rows.some((r) => r.id === id && r.reviewed_at >= since),
        `the drill answer never reached the server (${rows.length} rows)`,
      );
      await page.goto(`${BASE}/rules/drill`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: /^Start · / }).waitFor({ timeout: 30_000 });
      assert(
        (await idbRows(page, 'rule_review_log')).some((r) => r.id === id),
        'the drill answer was not there after the reload',
      );
    },
  );

  await step('rules offline: a rulebook opens and a drill answer waits in the outbox', async () => {
    await context.setOffline(true);
    await page.goto(`${BASE}/rules/ibjjf`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'For you', exact: true }).waitFor({ timeout: 30_000 });
    const answered = new Date().toISOString();
    await page.goto(`${BASE}/rules/drill`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /^Start · / }).click({ timeout: 30_000 });
    await answerRuleQuestion();
    await waitFor(
      async () => (await idbRows(page, 'rule_review_log')).some((r) => r.reviewed_at >= answered),
      'the offline drill answer was never stored',
      15_000,
    );
    assert((await idbCount(page, 'outbox')) > 0, 'the offline answer is not waiting in the outbox');
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await waitFor(
      async () => (await idbCount(page, 'outbox')) === 0,
      'the offline drill answer never left the outbox once back online',
      45_000,
      500,
    );
  });

  await step(
    "rules: a question due puts Today's Rules card up, and it opens on the question",
    async () => {
      // An answer from a month ago (due since): a raw write, seen after a reload.
      await idbWrite(page, 'rule_review_log', {
        put: [
          {
            id: '01SMOKERULEDUE00000000000A',
            item_id: 'ibjjf.points.mount',
            item_rev: 1,
            quality: 4,
            advances: 1,
            answer: '4',
            reviewed_at: new Date(Date.now() - 30 * 86_400_000).toISOString(),
            updated_seq: 0,
          },
        ],
      });
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await page
        .getByRole('navigation', { name: 'Also waiting' })
        .getByRole('link', { name: /^Rules.*questions? due/ })
        .click({ timeout: 30_000 });
      await page.waitForURL(/\/rules\/drill\?start=1$/, { timeout: 15_000 });
      await page.locator('.ru-q').waitFor({ timeout: 30_000 });
    },
  );

  // ── Your belt: one synced input, whichever screen reads it (SPEC §3, §7) ──
  await step(
    'belt: picked in Settings, drawn on Today, answered for in Rules, synced, kept on reload',
    async () => {
      const since = new Date().toISOString();
      await page.goto(`${BASE}/settings`, { waitUntil: 'domcontentloaded' });
      const list = page.getByRole('combobox', { name: 'Belt', exact: true });
      await list.waitFor({ timeout: 30_000 });
      // One it is not: the Rules steps set blue, an earlier run left its own.
      const [belt, name] =
        (await list.inputValue()) === 'purple' ? ['black', 'Black'] : ['purple', 'Purple'];
      await list.selectOption(belt);
      await page.locator(`.st-belt[data-belt="${belt}"]`).waitFor({ timeout: 15_000 });
      const stored = async () =>
        (await idbRows(page, 'offmat_entries')).find(
          (row) => row.scope === 'profile' && row.key === 'belt',
        )?.value;
      await waitFor(
        async () => (await stored()) === JSON.stringify(belt),
        'the belt was never stored',
        15_000,
      );
      await waitFor(
        async () => (await idbCount(page, 'outbox')) === 0,
        'the belt never left the outbox',
        45_000,
        500,
      );
      assert((await idbCount(page, 'deadLetter')) === 0, 'the server refused the belt');
      const res = await fetch(`${BASE}/api/sync/bootstrap`, {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert(res.ok, `bootstrap fetch failed (${res.status})`);
      const row = ((await res.json()).changes?.offmat_entries ?? []).find(
        (r) => r.scope === 'profile' && r.key === 'belt',
      );
      assert(
        row !== undefined && row.value === JSON.stringify(belt) && row.updated_at >= since,
        `the belt never reached the server (${JSON.stringify(row)})`,
      );
      // Each page below is a reload: what they show is what is stored.
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      const drawn = page.getByRole('img', { name: `${name} belt: ` });
      await drawn.waitFor({ timeout: 30_000 });
      assert(
        (await drawn.getAttribute('data-belt')) === belt,
        `Today names the ${belt} belt and draws another`,
      );
      await page.goto(`${BASE}/rules`, { waitUntil: 'domcontentloaded' });
      await page
        .locator('.ru-division__line', { hasText: `${name} · ` })
        .waitFor({ timeout: 30_000 });
      await page.goto(`${BASE}/settings`, { waitUntil: 'domcontentloaded' });
      await list.waitFor({ timeout: 30_000 });
      assert((await list.inputValue()) === belt, 'Settings forgot the belt after a reload');
    },
  );

  // ── 8a. A discarded note comes back (SPEC §7 Inbox) ──────────────────────
  await step(
    'inbox: from Today, a discarded note comes back by Undo, then by its list',
    async () => {
      const status = async () =>
        (await idbRows(page, 'inbox_items')).find((item) => item.raw_text === uniqueNote)?.status;
      const discard = async () => {
        await page.getByRole('button', { name: uniqueNote }).click({ timeout: 30_000 });
        await page.getByRole('heading', { name: 'Inbox note', level: 1 }).waitFor();
        await page.getByRole('button', { name: 'Discard note' }).click();
        await page.waitForURL(/\/inbox$/, { timeout: 15_000 });
        await waitFor(async () => (await status()) === 'discarded', 'the note was not discarded');
      };
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('link', { name: /notes? to file$/ }).click({ timeout: 30_000 });
      await page.waitForURL(/\/inbox$/, { timeout: 15_000 });
      await discard();
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await waitFor(async () => (await status()) === 'pending', 'Undo did not bring the note back');
      await discard();
      await page.getByRole('button', { name: /^Discarded/ }).click();
      await page.getByRole('button', { name: `Restore “${uniqueNote}”` }).click();
      await waitFor(async () => (await status()) === 'pending', 'Restore did not bring it back');
      await page.getByRole('button', { name: uniqueNote }).waitFor();
    },
  );

  // ── 8. Inbox → Convert manually → prefilled editor (F8 → F7 seam) ────────
  await step('inbox → convert manually → prefilled technique editor', async () => {
    await page.goto(`${BASE}/inbox`, { waitUntil: 'domcontentloaded' });
    await page.getByText(uniqueNote.slice(0, 40), { exact: false }).first().click();
    await page.getByRole('button', { name: 'Convert manually' }).first().click();
    await page.waitForURL(/\/library/, { timeout: 15_000 });
    const nameInput = page.getByLabel('Technique name');
    await nameInput.waitFor({ timeout: 15_000 });
    const value = await nameInput.inputValue();
    assert(
      value.includes('smoke offline note'),
      `editor name not prefilled (got ${JSON.stringify(value)})`,
    );
    // The editor is a modal Sheet: the page behind recedes to 0.96 (plan §3.2)
    // while the sheet (top layer) and the tab bar keep their full size.
    await page.waitForFunction(
      () => {
        const el = document.querySelector('.k-page');
        if (el === null) return false;
        const m = new window.DOMMatrixReadOnly(window.getComputedStyle(el).transform);
        return Math.abs(m.a - 0.96) < 0.002 && Math.abs(m.d - 0.96) < 0.002;
      },
      null,
      { timeout: 5_000 },
    );
    const backdrop = await page.evaluate(() => {
      const sheet = document.querySelector('dialog.k-sheet-dialog .k-sheet');
      const tabbar = document.querySelector('.k-tabbar');
      return {
        attr: document.documentElement.hasAttribute('data-sheet-modal'),
        modal: document.querySelector('dialog.k-sheet-dialog:modal') !== null,
        sheetW: sheet?.getBoundingClientRect().width ?? 0,
        tabW: tabbar?.getBoundingClientRect().width ?? 0,
        vw: window.innerWidth,
      };
    });
    assert(
      backdrop.attr && backdrop.modal,
      `no native modal backdrop: ${JSON.stringify(backdrop)}`,
    );
    assert(
      Math.abs(backdrop.sheetW - Math.min(backdrop.vw, 640)) < 1 &&
        Math.abs(backdrop.tabW - backdrop.vw) < 1,
      `the sheet or the tab bar scaled with the page: ${JSON.stringify(backdrop)}`,
    );
  });

  // ── 8b. A sign-in rejection mid-edit (SPEC §5 "401") ─────────────────────
  // The shell is hidden under the unlock screen, not unmounted: no modal is
  // left in the top layer (the form takes the password), and after the login
  // the open editor is back as typed. It used to be thrown away.
  await step(
    'a 401 mid-edit: the unlock form works, then the editor is back as typed',
    async () => {
      const nameInput = page.getByLabel('Technique name');
      const typed = `smoke typed before the 401 ${Date.now()}`;
      await nameInput.fill(typed);
      // What the api client dispatches on a 401 for the stored token
      // (api/client.ts AUTH_REQUIRED_EVENT, its detail the token sent).
      await page.evaluate(() =>
        window.dispatchEvent(
          new window.CustomEvent('matmind:auth-required', {
            detail: { token: window.localStorage.getItem('matmind.session') },
          }),
        ),
      );
      const password = page.getByLabel('Password', { exact: true });
      await password.waitFor({ state: 'visible', timeout: 15_000 });
      assert(
        await page.evaluate(() => document.querySelector('dialog:modal') === null),
        'a hidden sheet kept its modal dialog open: the unlock form is inert',
      );
      await password.fill(PASSWORD);
      await page.getByRole('button', { name: 'Unlock' }).click();
      await nameInput.waitFor({ state: 'visible', timeout: 60_000 });
      const after = await nameInput.inputValue();
      assert(
        after === typed,
        `the editor lost what was typed before the 401 (got ${JSON.stringify(after)})`,
      );
      assert(
        await page.evaluate(() => document.querySelector('dialog.k-sheet-dialog:modal') !== null),
        'the editor sheet did not open again as a modal',
      );
    },
  );

  // ── 9. The dedup check (SPEC §3 "One card per move per position") ────────
  // A card made for this run, so repeated runs never grow a real card's notes.
  const dedupName = `Smoke Dedup ${Date.now()}`;
  const liveCard = async () =>
    (await idbRows(page, 'techniques')).find((t) => t.deleted_at == null && t.name === dedupName);
  await step('library: a repeated name offers Add to it — no _2 card', async () => {
    const position = (await idbRows(page, 'positions'))
      .filter((p) => p.deleted_at == null && p.kind === 'position')
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))[0];
    assert(position !== undefined, 'no live position');
    const editor = `${BASE}/library/${encodeURIComponent(position.id)}?new=1`;
    await page.goto(editor, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Technique name').fill(dedupName);
    await page.getByLabel('Notes (markdown)').fill('- Smoke first line');
    await page.getByRole('button', { name: 'Save' }).click();
    await waitFor(async () => (await liveCard()) !== undefined, 'the run card was not created');
    // The same name again: the line says so, Save is off, "Add to it instead".
    await page.goto(editor, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Technique name').fill(dedupName);
    await page.getByLabel('Notes (markdown)').fill('- Smoke first line\n- Smoke second line');
    await page.getByText('is already a card in', { exact: false }).waitFor();
    assert(
      await page.getByRole('button', { name: 'Save' }).isDisabled(),
      'Save stayed on for a name that repeats a card of the position',
    );
    await page.getByRole('button', { name: 'Add to it instead' }).click();
    await page.getByText('Added 1 new line', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Save' }).click();
    await waitFor(async () => {
      const rows = (await idbRows(page, 'techniques')).filter(
        (t) => t.deleted_at == null && t.name === dedupName,
      );
      return rows.length === 1 && rows[0].notes_md === '- Smoke first line\n\n- Smoke second line';
    }, 'the new line did not go into the card once (or a second card appeared)');
  });

  await step('inbox: a repeat goes into its card, a question holds Apply', async () => {
    const card = await liveCard();
    assert(card !== undefined, 'the run card is missing');
    const proposal = {
      summary: 'Smoke dedup proposal.',
      targets: [
        {
          positionId: card.position_id,
          entries: [
            { action: 'new', name: dedupName, notesMd: '- Smoke second line\n- Smoke third line' },
            {
              action: 'new',
              name: `${dedupName} Maybe`,
              notesMd: '- Smoke maybe line',
              maybeSameAs: card.id,
              reason: 'It may be the same smoke move.',
            },
          ],
        },
      ],
    };
    // No AI in the smoke: the structure call answers with this proposal.
    await context.route('**/api/ai/structure', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(proposal),
      }),
    );
    try {
      await page.goto(`${BASE}/capture`, { waitUntil: 'domcontentloaded' });
      await page.getByLabel('Capture note').fill(`smoke dedup capture ${Date.now()}`);
      await page.getByRole('button', { name: 'Save to inbox' }).click();
      await page.getByRole('button', { name: 'Structure now' }).click();
      await page.waitForURL(/\/inbox\?item=/, { timeout: 30_000 });
      await page.getByRole('heading', { name: `Add to “${dedupName}”` }).waitFor();
      await page.getByText('Answer 1 question to apply.').waitFor();
      const apply = page.getByRole('button', { name: /^Apply/ });
      assert(await apply.isDisabled(), 'Apply stayed on with a question open');
      await page.getByRole('button', { name: 'No, keep both' }).click();
      await waitFor(async () => !(await apply.isDisabled()), 'Apply stayed off after the answer');
      await apply.click();
      await waitFor(async () => {
        const rows = (await idbRows(page, 'techniques')).filter((t) => t.deleted_at == null);
        const into = rows.find((t) => t.name === dedupName);
        return (
          into !== undefined &&
          into.notes_md === '- Smoke first line\n\n- Smoke second line\n\n- Smoke third line' &&
          !rows.some((t) => t.id === `${into.id}_2`) &&
          rows.some((t) => t.name === `${dedupName} Maybe`)
        );
      }, 'the repeat did not go into its card once (or the kept card is missing)');
    } finally {
      await context.unroute('**/api/ai/structure');
    }
  });

  await step('deck check: a repeat is merged for you; Undo brings both back', async () => {
    const card = await liveCard();
    assert(card !== undefined, 'the run card is missing');
    const now = new Date().toISOString();
    // The run card filed twice under one name (straight into the mirror).
    const twin = {
      ...card,
      id: `${card.id}_twin`,
      name: dedupName.toUpperCase(),
      notes_md: '',
      trigger: null,
      cue: null,
      created_at: now,
      updated_at: now,
    };
    delete twin.updated_seq;
    await idbWrite(page, 'techniques', { put: [twin] });
    // No AI in the smoke: the judge calls every pair it is asked about two moves.
    await context.route('**/api/ai/dedup', async (route) => {
      const request = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          verdicts: request.pairs.map((pair) => ({
            key: pair.key,
            reason: 'Two moves.',
            relation: 'distinct',
            confidence: 'high',
          })),
        }),
      });
    });
    try {
      await page.goto(`${BASE}/library`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Find duplicates' }).click();
      const item = page.locator('.dk-items > li', { hasText: twin.name });
      await item.getByText(`“${twin.name}” went into “${dedupName}”`).waitFor({ timeout: 30_000 });
      const row = async () => (await idbRows(page, 'techniques')).find((t) => t.id === twin.id);
      await waitFor(async () => (await row())?.deleted_at != null, 'the repeat was not merged');
      await item.getByRole('button', { name: 'Undo', exact: true }).click();
      await item
        .getByRole('heading', { name: `Are “${dedupName}” and “${twin.name}” the same card?` })
        .waitFor();
      await waitFor(async () => (await row())?.deleted_at == null, 'Undo did not bring it back');
      // Merged by hand this time, so the run leaves no twin behind.
      // Exact: the twin's name is the card's in capitals, and names match case-blind.
      await item.getByRole('button', { name: `Merge into “${dedupName}”`, exact: true }).click();
      await item.getByText(`“${twin.name}” went into “${dedupName}”`).waitFor();
      await waitFor(async () => (await row())?.deleted_at != null, 'the merge by hand failed');
      await page.getByRole('button', { name: 'Close', exact: true }).click();
    } finally {
      await context.unroute('**/api/ai/dedup');
    }
  });

  await step(
    'format check: Tidy puts the run card in the house format; Undo puts it back',
    async () => {
      const card = await liveCard();
      assert(card !== undefined, 'the run card is missing');
      const untidy = '- If he posts: frame\n- Come up on the elbow';
      const tidy = '- **If he posts:** frame\n- Come up on the elbow';
      const row = async () => (await idbRows(page, 'techniques')).find((t) => t.id === card.id);
      // Written untidy through the editor, as the owner would: a real outbox op,
      // so the check's own sync keeps it (a raw mirror write would be pulled over).
      const position = encodeURIComponent(card.position_id);
      await page.goto(`${BASE}/library/${position}?edit=${encodeURIComponent(card.id)}`, {
        waitUntil: 'domcontentloaded',
      });
      await page.getByLabel('Notes (markdown)').fill(untidy);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await waitFor(
        async () => (await row())?.notes_md === untidy,
        'the untidy notes were not saved',
      );
      await page.goto(`${BASE}/library`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Check formatting' }).click();
      // Only the run card's item: never "Tidy all" (the local D1 holds the seeded deck).
      const item = page.locator('.fc-items > li', { hasText: card.name });
      await item.getByText('A tidy: 1 condition in bold.').waitFor({ timeout: 30_000 });
      await item.getByRole('button', { name: 'Tidy', exact: true }).click();
      await waitFor(async () => (await row())?.notes_md === tidy, 'Tidy did not write the notes');
      await item.getByRole('button', { name: 'Undo', exact: true }).click();
      await waitFor(async () => (await row())?.notes_md === untidy, 'Undo did not put them back');
      // Tidied again, so the run leaves its card in the house format.
      await item.getByRole('button', { name: 'Tidy', exact: true }).click();
      await waitFor(async () => (await row())?.notes_md === tidy, 'the second Tidy failed');
      await page.getByRole('button', { name: 'Close', exact: true }).click();
    },
  );

  await step(
    'format check: Fix with AI applies the advice, every word kept; Undo puts it back',
    async () => {
      const card = await liveCard();
      assert(card !== undefined, 'the run card is missing');
      const numbered = '1. Smoke grip first\n2. Smoke pull second';
      const fixed = '- Smoke grip first\n- Smoke pull second';
      const row = async () => (await idbRows(page, 'techniques')).find((t) => t.id === card.id);
      // Numbered lines (advice the tidy never fixes), saved through the editor.
      const position = encodeURIComponent(card.position_id);
      await page.goto(`${BASE}/library/${position}?edit=${encodeURIComponent(card.id)}`, {
        waitUntil: 'domcontentloaded',
      });
      await page.getByLabel('Notes (markdown)').fill(numbered);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await waitFor(
        async () => (await row())?.notes_md === numbered,
        'the numbered notes were not saved',
      );
      // No AI in the smoke: the fix answers with the same words as steps (the
      // sheet checks the word rule again before it writes).
      const asked = [];
      await context.route('**/api/ai/format', async (route) => {
        asked.push(route.request().postDataJSON());
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ notesMd: fixed }),
        });
      });
      try {
        await page.goto(`${BASE}/library`, { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'Check formatting' }).click();
        // Only the run card's item: never "Fix all" (the local D1 holds the seeded deck).
        const item = page.locator('.fc-items > li', { hasText: card.name });
        const fix = item.getByRole('button', { name: 'Fix with AI', exact: true });
        await fix.waitFor({ timeout: 30_000 });
        await fix.click();
        await waitFor(async () => (await row())?.notes_md === fixed, 'Fix with AI did not write');
        assert(
          asked.length === 1 && asked[0].name === card.name && asked[0].notesMd === numbered,
          `the fix asked for ${JSON.stringify(asked)}`,
        );
        await item.getByText('Fixed with AI: 2 numbered lines as steps.').waitFor();
        await item.getByRole('button', { name: 'Undo', exact: true }).click();
        await waitFor(async () => (await row())?.notes_md === numbered, 'Undo did not put it back');
        // Fixed again, so the run leaves its card in the house format with no advice.
        await fix.click();
        await waitFor(async () => (await row())?.notes_md === fixed, 'the second fix failed');
        await page.getByRole('button', { name: 'Close', exact: true }).click();
      } finally {
        await context.unroute('**/api/ai/format');
      }
    },
  );

  await step(
    'video links: a Drive link with a typed start and a timed YouTube link reach the card and the server',
    async () => {
      const card = await liveCard();
      assert(card !== undefined, 'the run card is missing');
      const driveId = 'SmokeDriveFile0000000000000000001';
      const youtubeId = 'SmokeVidA01';
      await page.goto(`${BASE}/technique/${encodeURIComponent(card.id)}`, {
        waitUntil: 'domcontentloaded',
      });
      await page.getByRole('radio', { name: 'Video' }).click();
      const link = page.getByLabel('Video link');
      const start = page.getByLabel('Start at', { exact: true });
      // A Drive share link carries no start: typed, as on a keyboard without ":".
      await link.fill(`https://drive.google.com/file/d/${driveId}/view?usp=sharing`);
      await start.fill('12.30');
      await page.getByText('Google Drive · starts at 12:30').waitFor();
      await page.getByRole('button', { name: 'Add video' }).click();
      // Drive's own player opens at the start, in a square box on this touch
      // screen (Drive's phone player hides its play/pause in a wider one); its
      // link promises no time.
      const facade = page.getByRole('button', { name: 'Play Google Drive video from 12:30' });
      await facade.waitFor();
      const box = await facade.boundingBox();
      assert(
        box !== null && box.width > 0 && Math.abs(box.width - box.height) < 1,
        `the Drive facade is not square on a touch screen (${JSON.stringify(box)})`,
      );
      const open = page.getByRole('link', { name: /^Open in Drive(?! at)/ });
      await open.waitFor();
      const href = await open.getAttribute('href');
      assert(
        href === `https://drive.google.com/file/d/${driveId}/view?t=750`,
        `Open in Drive goes to ${href}`,
      );
      // Played in the square card, Drive's player is laid out 576 px wide (its
      // compact layout: the controls under the picture) and zoomed onto it.
      await facade.click();
      const player = page.locator('iframe[title="Google Drive video"]');
      await player.waitFor();
      await waitFor(
        async () => (await player.evaluate((el) => el.offsetWidth)) === 576,
        'the Drive player never laid out 576 px wide',
      );
      const fitted = await player.evaluate((el) => {
        const frame = el.parentElement.getBoundingClientRect();
        const shown = el.getBoundingClientRect();
        return { frame: [frame.width, frame.height], shown: [shown.width, shown.height] };
      });
      assert(
        fitted.frame[0] < 576 &&
          Math.abs(fitted.shown[0] - fitted.frame[0]) < 1 &&
          Math.abs(fitted.shown[1] - fitted.frame[1]) < 1,
        `the Drive player is not scaled onto its frame (${JSON.stringify(fitted)})`,
      );
      // A timed YouTube link fills the box itself.
      await link.fill(`https://youtu.be/${youtubeId}?t=90`);
      await waitFor(
        async () => (await start.inputValue()) === '1:30',
        'a timed paste did not fill Start at',
      );
      await page.getByRole('button', { name: 'Add video' }).click();
      await page.getByRole('button', { name: 'Play YouTube video from 1:30' }).waitFor();
      // Synced: nothing refused, and the server holds both urls with their starts.
      await waitFor(
        async () => (await idbCount(page, 'outbox')) === 0,
        'the video links never left the outbox',
        45_000,
        500,
      );
      assert((await idbCount(page, 'deadLetter')) === 0, 'the server refused a video link');
      const res = await fetch(`${BASE}/api/sync/bootstrap`, {
        headers: { Authorization: `Bearer ${sessionToken}` },
      });
      assert(res.ok, `bootstrap fetch failed (${res.status})`);
      const urls = ((await res.json()).changes?.media ?? [])
        .filter((m) => m.owner_id === card.id && m.deleted_at == null)
        .map((m) => m.url);
      for (const url of [
        `https://drive.google.com/file/d/${driveId}/view?t=750`,
        `https://www.youtube.com/watch?v=${youtubeId}&t=90`,
      ]) {
        assert(urls.includes(url), `the server does not hold ${url} (${JSON.stringify(urls)})`);
      }
    },
  );

  // ── 7. Manifest assertions ────────────────────────────────────────────────
  await step('manifest: display, maskable 192+512 icons, share_target', async () => {
    const res = await fetch(`${BASE}/manifest.webmanifest`);
    assert(res.ok, `manifest fetch failed (${res.status})`);
    const manifest = await res.json();
    assert(manifest.display === 'standalone', `display=${manifest.display}`);
    const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
    const has = (size, purpose) =>
      icons.some(
        (icon) =>
          icon.sizes === `${size}x${size}` &&
          (purpose === undefined || (icon.purpose ?? '').includes(purpose)),
      );
    assert(has(192), 'missing 192x192 icon');
    assert(has(512), 'missing 512x512 icon');
    assert(has(192, 'maskable'), 'missing maskable 192x192 icon');
    assert(has(512, 'maskable'), 'missing maskable 512x512 icon');
    assert(
      manifest.share_target?.action === '/capture',
      `share_target.action=${manifest.share_target?.action}`,
    );
  });

  // ── 7b. An update met in the middle of a deploy (SPEC §11) ────────────────
  await step('an update met mid-deploy: refused; the next one is announced', async () => {
    const release = await startReleases(join(ROOT, 'dist', 'client'));
    const device = await browser.newContext();
    try {
      await device.clock.install();
      const open = async () => {
        const opened = await device.newPage();
        await opened.goto(release.base);
        return opened;
      };
      const mine = await open();
      await mine.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
      await mine.reload();
      const other = await open();
      for (const opened of [mine, other]) {
        await opened.waitForFunction(() => navigator.serviceWorker.controller !== null);
      }
      await mine.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        window.__updates = [];
        registration.addEventListener('updatefound', () => {
          window.__updates.push(registration.installing);
        });
      });
      // How each attempt ended. There may be several: opening a window checks too.
      const attempts = async () => {
        const states = await mine.evaluate(() => window.__updates.map((worker) => worker.state));
        return states.filter((state) => state !== 'installing');
      };
      // Back to the app half an hour later: its own update check. Both windows
      // are past the first minute, after which workbox-window hears one update.
      const comeBack = async () => {
        await device.clock.fastForward(31 * 60_000);
        await mine.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      };
      const ready = (opened) => opened.getByText('New version ready', { exact: true });

      release.show('mid');
      await comeBack();
      await waitFor(
        async () => (await attempts()).length > 0,
        'mid-deploy: the app never tried to update',
      );
      assert(
        (await attempts()).every((state) => state === 'redundant'),
        'a half-deployed release was installed',
      );
      assert((await ready(mine).count()) === 0, 'a refused update was announced');
      await device.setOffline(true);
      const offline = await open();
      await offline.getByRole('button', { name: 'Unlock' }).waitFor();
      await offline.close();
      await device.setOffline(false);

      release.show('next');
      await comeBack();
      for (const opened of [mine, other]) await ready(opened).waitFor();
      await mine.getByRole('button', { name: 'Reload' }).click();
      await mine.locator(NEXT_MARK).waitFor({ state: 'attached' });
      await other.getByText('Updated — reload to use the new version', { exact: true }).waitFor();
      assert((await other.locator(NEXT_MARK).count()) === 0, 'the other window reloaded unasked');
    } finally {
      await device.close();
      release.stop();
    }
  });

  // ── 8. LAST — a newer bundle's database: this window stops syncing (SPEC §4
  // downgrade caveat). It leaves IndexedDB upgraded, so nothing may follow. ──
  await step('a database a newer bundle upgraded: this window stops syncing', async () => {
    // Another bundle upgrades IndexedDB one Dexie version past this one (a
    // store more). This window's Dexie closes on `versionchange` and reopens
    // at the installed version, no VersionError — and its `verno` keeps the
    // declared 7: only the native version tells (the first check read
    // `verno` and never fired: B4 review round 1).
    const upgraded = await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const probe = window.indexedDB.open('matmind');
          probe.onerror = () => reject(new Error('the probe open failed'));
          probe.onsuccess = () => {
            const next = (Math.floor(probe.result.version / 10) + 1) * 10;
            probe.result.close();
            const up = window.indexedDB.open('matmind', next);
            up.onupgradeneeded = () => up.result.createObjectStore('smoke_newer_bundle');
            up.onblocked = () => reject(new Error('the upgrade was blocked'));
            up.onerror = () => reject(new Error('the upgrade failed'));
            up.onsuccess = () => {
              up.result.close();
              resolve(next);
            };
          };
        }),
    );
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page
      .getByText('This window runs an older version of MatMind: reload it to sync.')
      .waitFor({ timeout: 15_000 });
    const seen = await page.evaluate(() => ({
      verno: window.__matmindDb.verno,
      native: window.__matmindDb.backendDB()?.version,
    }));
    assert(seen.native === upgraded, `Dexie reopened at ${seen.native}, not ${upgraded}`);
    assert(
      seen.verno < upgraded / 10,
      `Dexie's verno now follows the installed version (${seen.verno}): the check may read it again`,
    );
  });

  console.log(`\nSmoke: ${results.length}/${results.length} steps passed.`);
} catch (err) {
  exitCode = 1;
  console.error(`\nSMOKE FAILED: ${err instanceof Error ? err.message : String(err)}`);
  // Untracked + gitignored: a failed run never dirties the tree.
  await dumpFailure({
    browser,
    consoleTail,
    log: wrangler.log(),
    shotPath: join(ROOT, 'scripts', 'smoke-failure.png'),
  });
} finally {
  if (browser) await browser.close().catch(() => undefined);
  await wrangler.stop();
}

process.exit(exitCode);
