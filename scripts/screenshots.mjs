#!/usr/bin/env node
/**
 * Screenshots (Phase 5 spec §4.3): regenerates the fifteen committed PNGs in
 * docs/screenshots/ from the built app. docs/GUIDE.md shows most of them as
 * they are; scripts/readme-art.mjs puts them in the README's pictures, so run
 * `npm run readme:art` after this. Manual only (`npm run screenshots`), never
 * part of `npm run smoke`: it rewrites committed binaries.
 *
 * Against `wrangler dev` on :8787 serving the BUILT assets (dist/client, any
 * build: the walk uses no dev hook) with the local D1 (never --remote), it
 * logs in through the onboarding UI, lets bootstrap and the app-start sync
 * finish, then walks fifteen targets on a 393 × 851 touch phone (the map: a
 * 1440 × 900 window):
 *
 * | file             | theme | state                                                    |
 * | today.png        | dark  | due ring, weeks on track, drill plan, Off the mat's card |
 * | graph.png        | dark  | a position expanded, its technique's sheet at half       |
 * | map.png          | dark  | the whole map on a desktop, that technique at its side   |
 * | review-front.png | dark  | the due queue's first card: the situation, to answer     |
 * | review.png       | dark  | the same card revealed: its steps, its cue, the grades   |
 * | rehearse.png     | dark  | phase 1 of the 4-phase timer, countdown running          |
 * | rehearse-2…4.png | dark  | phases 2, 3 and 4 of the same session                    |
 * | offmat.png       | dark  | Off the mat's week: belt, essentials, strip, a D-10 note |
 * | offmat-timer.png | dark  | the HIIT 20/10 timer, 8 s into its first move            |
 * | rules.png        | dark  | the Rules drill: a knee-reaping question, answered       |
 * | capture.png      | dark  | two rough lines typed after class                        |
 * | inbox.png        | dark  | those lines as a proposal: an add to a card, a new card  |
 * | today-light.png  | light | the same Today                                           |
 *
 * The showcase cards are the deck's `classic_sweep` (the graph: Single
 * Leg X expanded, its sheet at half with the P12 "2/3 days toward mastered"
 * line) and `deep_x_back_take` (tonight's drill, the first card due and the
 * rehearsal), each with a data-driven fallback. The deep link leaves most of
 * the fan under the sheet, so one real pane drag centres the position and its
 * fan above it (`frameFan`).
 *
 * Asset size (OQ8): deviceScaleFactor 2, so each PNG is 786 × 1702, twice the
 * 393 × 851 CSS viewport the README shows at `width="290"`. Chosen over DPR 1
 * (the old assets, soft on HiDPI screens) at about four times the bytes.
 *
 * Determinism (the same PNGs on every run, byte noise aside):
 * - The data is a fixture in THIS throwaway profile, never in the D1 or its
 *   seed files. After bootstrap the script replaces the profile's Dexie
 *   `srs_state`, `review_log`, `rehearsal_log` and `inbox_items` with rows it
 *   derives from the live positions and techniques (FNV-1a picks, no
 *   Math.random) and clears `graph_layout`, so the map is the deterministic
 *   skeleton. The seeded D1 starts every card new, and smoke runs leave
 *   whatever grades they made; the fixture gives the map a real mastery ramp
 *   (new → learning → reviewing → mastered, some due, two areas fading) that
 *   does not depend on either. Raw IndexedDB writes: no outbox op is queued.
 * - The cards the smoke and the a11y pass leave in a used local D1 (named by
 *   them) are dropped from the profile too: no picture depends on past runs.
 * - The proposal in the Inbox is a fixture as well, written by hand to the
 *   structure prompt's rules (the note's own words, nothing invented): no
 *   picture costs an AI call.
 * - The clock is pinned: Playwright's clock is installed at FIXED_NOW, a
 *   Thursday (a training day) evening in Europe/Paris, with an en-US locale,
 *   so the greeting, the date line, due-ness and the week are the same on
 *   every run. The spec's other route to determinism, hiding the sync pill
 *   and the wall-clock copy, would leave holes in the Today header; a pinned
 *   clock and a stubbed sync (next item) keep them, deterministic.
 * - The API is cut after bootstrap. `POST /api/sync` is answered by a stub
 *   (every op acked, no changes, the cursor echoed), so Today's sync word has
 *   nothing to say and nothing this profile does can reach the local D1; every
 *   other `/api/*` request is aborted.
 * - `reducedMotion: 'reduce'` on the context, so camera moves are cuts and no
 *   spring is mid-flight; each shot also waits for fonts and for every finite
 *   animation to finish. The Rehearse countdown is stepped on the paused
 *   clock (`clock.runFor`), so it always shows the same second.
 * - The service worker is blocked (no precache traffic during a shot).
 *
 * Prereqs: a built dist/client (`npm run build`), the local D1 migrated
 * (`npx wrangler d1 migrations apply matmind --local`) and seeded: with the
 * demo deck (`npm run demo:seed`), which the committed pictures show, or
 * with the legacy seed and its fill (`npm run migrate`, then
 * `npm run content:fill:local` — the 0006 drafted situations and reference
 * pages, then the 0008 Standing retag, over the fresh seed, SPEC §12), .dev.vars
 * with AUTH_TOKEN. The local password is reset to the
 * smoke's through the recovery path, like smoke, graph:perf and a11y. A
 * failed run leaves $TMPDIR/matmind-screenshots-failure.png.
 */
/* global window, document, CSS -- page.evaluate callbacks run in the browser */
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import {
  ROOT,
  assert,
  assertLocalD1Migrated,
  dumpFailure,
  findChromium,
  idbRows,
  idbWrite,
  loginViaUi,
  portInUse,
  readAuthToken,
  REVIEW_BUTTON,
  sleep,
  startWrangler,
  themeRowForThisWeek,
  waitFor,
  waitForServer,
} from './lib/harness.mjs';

const PORT = 8787;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'smoke-password-1'; // the smoke's, so no run resets another's
const OUT_DIR = join(ROOT, 'docs', 'screenshots');
const FAILURE_SHOT = join(tmpdir(), 'matmind-screenshots-failure.png');

/** CSS viewport of the committed PNGs (not smoke's 390 × 844). */
const VIEWPORT = { width: 393, height: 851 };
/** OQ8: DPR 2 → 786 × 1702 assets (see the header). */
const DEVICE_SCALE = 2;
/** Thursday 1 October 2026, 18:30 in Paris: a training day, evening. */
const FIXED_NOW = '2026-10-01T16:30:00.000Z';
/** Local midnight of that week's Monday (CEST, +02:00, until 25 October). */
const THIS_MONDAY = '2026-09-28T00:00:00+02:00';
const TIMEZONE = 'Europe/Paris';
const LOCALE = 'en-US';

/**
 * Off the mat's week (SPEC §7), a fixture in this profile only, like the
 * others: Tuesday's 4×4 #1 and circuit #1 done with their log, Monday's and
 * Wednesday's club sessions rated, a weigh-in, the max heart rate, and a
 * competition at D-10 (its build phase), so Today's card and the Week view
 * show a week under way. Thursday's HIIT is what today holds.
 */
function offmatFixture() {
  const monday = THIS_MONDAY.slice(0, 10);
  const at = isoAt(NOW_MS - DAY_MS);
  const row = (scope, key, value) => ({
    scope,
    key,
    value: JSON.stringify(value),
    updated_at: at,
    updated_seq: 0,
  });
  const comp = 'comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VA';
  return [
    row(monday, 'done.run1', 1),
    row(monday, 'rpe.run1', 8),
    row(monday, 'dist.run1.0', 950),
    row(monday, 'dist.run1.1', 940),
    row(monday, 'dist.run1.2', 960),
    row(monday, 'dist.run1.3', 930),
    row(monday, 'hr.run1.end', 176),
    row(monday, 'hr.run1.after', 141),
    row(monday, 'done.force1', 1),
    row(monday, 'rpe.force1', 7),
    row(monday, 'rpe.s1', 6),
    row(monday, 'rpe.s2', 7),
    row(monday, 'weight.fasted', 80.7),
    row(monday, 'weight.afternoon', 81.9),
    row(comp, 'name', 'Autumn Open'),
    row(comp, 'date', '2026-10-11'),
    row(comp, 'type', 'ibjjf-gi'),
    row(comp, 'state', 'active'),
    row('profile', 'fcmax', 186),
    // The athlete's division (the Rules section): a blue belt born in 1993.
    row('profile', 'belt', 'blue'),
    row('profile', 'born', 1993),
  ];
}

/** Preferred showcase ids (the legacy seed's), each with a data-driven fallback. */
const PREFERRED = {
  /** The graph shot: its position is expanded, its sheet open at half. */
  graphTechnique: 'classic_sweep',
  /** Tonight's drill (Today), the review card and the rehearsal. */
  drillTechnique: 'deep_x_back_take',
};

/** The desktop window of map.png: the rail, the map and the technique's panel. */
const DESKTOP = { width: 1440, height: 900 };

/** A card the smoke or the a11y pass made in this local D1 (`smoke_…`, `a11y_…`). */
const isLeftover = (t) => /^(?:smoke|a11y)_/.test(t.id);

/** The note of capture.png, as someone types it after class. */
const ROUGH_NOTE = `knee slide from half. underhook first or he takes my back. if he frames on my shoulder, back step!!

new one from coach, body lock pass: hands low on his back, squeeze my knees, walk to the side`;

/**
 * That note once the AI has read it: the `proposed` row inbox.png opens. Kept
 * to the structure prompt's rules (src/worker/ai/prompts.ts): the note's own
 * words split into steps, the move the deck has added to its card, the other
 * one new, no situation or cue the note does not state.
 */
function proposedNote() {
  // Yesterday evening, after class: an age in hours, which a slow run does not change.
  const typed = NOW_MS - (21 * 60 + 30) * 60_000;
  const at = isoAt(typed);
  return {
    id: ulidAt(typed, 1),
    raw_text: ROUGH_NOTE,
    source: 'typed',
    status: 'proposed',
    proposal_json: JSON.stringify({
      summary: 'Two details for Knee Slide, and a new pass.',
      targets: [
        {
          positionId: 'half_guard_top',
          entries: [
            {
              action: 'new',
              name: 'Body Lock Pass',
              notesMd: '- Hands low on his back\n- Squeeze my knees\n- Walk to the side',
              metadata: { type: 'pass' },
            },
            {
              action: 'append',
              techniqueId: 'knee_slide',
              name: 'Knee Slide',
              notesMd:
                '- Underhook first or he takes my back\n- **If he frames on my shoulder:** back step',
              reason: 'The same knee slide from Half Guard Top, with two details it did not have.',
            },
          ],
        },
      ],
    }),
    created_at: at,
    updated_at: at,
    deleted_at: null,
  };
}

const DAY_MS = 86_400_000;
const NOW_MS = Date.parse(FIXED_NOW);
const isoAt = (ms) => new Date(ms).toISOString();

// ─── Fixture (pure: live rows in, srs_state + review_log out) ───────────────

/** FNV-1a, 32-bit: a stable per-id pick. */
function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * SM-2 states the fixture hands out, each one row shape. `lastAgo` is days
 * before FIXED_NOW; next_review = last_review + interval, or FIXED_NOW +
 * `nextIn` days for a card never reviewed (a new card is in the queue once
 * its next_review has passed — legacy semantics, `isDue`). `due` is one day
 * overdue; `overdue` is 11 days over (retrievability 0.9^(19/8) ≈ 0.78, a
 * fading area); `drill` is the most overdue card, so it heads the Review
 * queue. Fill level follows the interval (graph encoding): < 7 d learning,
 * < 22 d reviewing, else mastered.
 */
const STATES = {
  new: { reps: 0, interval: 0, ease: 2.5, lastAgo: null, nextIn: 3 },
  fresh: { reps: 0, interval: 0, ease: 2.5, lastAgo: null, nextIn: -1 },
  learning1: { reps: 1, interval: 1, ease: 2.5, lastAgo: 0.4 },
  learning2: { reps: 2, interval: 3, ease: 2.36, lastAgo: 1 },
  reviewing: { reps: 3, interval: 9, ease: 2.46, lastAgo: 3 },
  reviewing2: { reps: 4, interval: 18, ease: 2.6, lastAgo: 6 },
  mastered: { reps: 5, interval: 34, ease: 2.7, lastAgo: 9 },
  mastered2: { reps: 6, interval: 58, ease: 2.8, lastAgo: 20 },
  due: { reps: 2, interval: 3, ease: 2.18, lastAgo: 4 },
  overdue: { reps: 3, interval: 8, ease: 2.08, lastAgo: 19 },
  drill: { reps: 3, interval: 7, ease: 1.7, lastAgo: 21 },
};

/** The default pick, weighted toward a map that is partly learned. */
const POOL = [
  'new',
  'new',
  'fresh',
  'learning1',
  'learning2',
  'reviewing',
  'reviewing',
  'reviewing2',
  'mastered',
  'mastered',
  'mastered2',
  'due',
];

/**
 * The rest of the expanded position's fan, in name order: with the two
 * showcase cards (learning, and a reviewing card that is due) every fill
 * level is on screen.
 */
const RAMP = ['mastered', 'new', 'reviewing2', 'mastered2', 'learning1', 'reviewing'];

function srsRow(techniqueId, stateName) {
  const s = STATES[stateName];
  const last = s.lastAgo === null ? null : NOW_MS - s.lastAgo * DAY_MS;
  const next = last === null ? NOW_MS + s.nextIn * DAY_MS : last + s.interval * DAY_MS;
  return {
    technique_id: techniqueId,
    ease_factor: s.ease,
    interval_days: s.interval,
    repetitions: s.reps,
    next_review: isoAt(next),
    last_review: last === null ? null : isoAt(last),
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: isoAt(NOW_MS - 30 * DAY_MS),
  };
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** A valid, deterministic ULID: 48-bit time + an 80-bit counter. */
function ulidAt(ms, n) {
  let time = '';
  let t = ms;
  for (let i = 0; i < 10; i += 1) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  let rand = '';
  let r = n;
  for (let i = 0; i < 16; i += 1) {
    rand = CROCKFORD[r % 32] + rand;
    r = Math.floor(r / 32);
  }
  return time + rand;
}

/**
 * Local midnights of the active days: three complete weeks at five days (the
 * default target), then Monday to Wednesday of this week — with the three
 * reviews logged today, Today reads "3 weeks on track · this week 4/5".
 */
function activityDays() {
  const thisMonday = Date.parse(THIS_MONDAY);
  const days = [];
  for (const week of [3, 2, 1]) {
    for (const offset of [0, 1, 2, 3, 5])
      days.push(thisMonday - week * 7 * DAY_MS + offset * DAY_MS);
  }
  for (const offset of [0, 1, 2]) days.push(thisMonday + offset * DAY_MS);
  return days;
}

/**
 * The profile's fixture: an srs_state row for every live technique, and a
 * review_log that fills the weeks on track. Deterministic in the D1's
 * positions and techniques.
 */
function buildFixture(positions, techniques) {
  const livePositions = new Map(
    positions.filter((p) => p.deleted_at === null).map((p) => [p.id, p]),
  );
  const alive = techniques
    .filter((t) => t.deleted_at === null && livePositions.has(t.position_id))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  assert(
    alive.length > 20,
    `only ${alive.length} live techniques — run \`npm run migrate\`, then \`npm run content:fill:local\``,
  );
  const byPosition = new Map();
  for (const t of alive) {
    const list = byPosition.get(t.position_id) ?? [];
    list.push(t);
    byPosition.set(t.position_id, list);
  }
  /**
   * Drawn on the map (shared/graph.ts `isOnMap`): a `kind='position'` position's
   * gameplan technique that is not a reference page (`type = 'reference'`,
   * shared/reviewCard.ts — plain JS here, so the rule is copied, not imported).
   */
  const onMap = (t) =>
    livePositions.get(t.position_id)?.kind === 'position' &&
    t.in_gameplan === 1 &&
    t.type !== 'reference';
  const fanOf = (positionId) =>
    (byPosition.get(positionId) ?? []).filter(onMap).sort((a, b) => a.name.localeCompare(b.name));

  const graphTechnique =
    alive.find((t) => t.id === PREFERRED.graphTechnique && onMap(t)) ??
    [...alive].filter(onMap).sort((a, b) => {
      const size = (t) => fanOf(t.position_id).length;
      return size(b) - size(a) || a.name.localeCompare(b.name);
    })[0];
  assert(graphTechnique !== undefined, 'no technique on the map');
  const drillTechnique =
    alive.find((t) => t.id === PREFERRED.drillTechnique && onMap(t) && t.priority === 1) ??
    alive.find((t) => onMap(t) && t.priority === 1 && t.id !== graphTechnique.id) ??
    alive.find((t) => t.id !== graphTechnique.id);
  assert(drillTechnique !== undefined, 'no drill technique');

  // Two fading areas: map positions away from the showcase, picked by hash.
  const fading = new Set(
    [...livePositions.values()]
      .filter((p) => p.kind === 'position' && (byPosition.get(p.id)?.length ?? 0) >= 2)
      .filter((p) => p.id !== graphTechnique.position_id && p.id !== drillTechnique.position_id)
      .sort((a, b) => fnv1a(a.id) - fnv1a(b.id) || (a.id < b.id ? -1 : 1))
      .slice(0, 2)
      .map((p) => p.id),
  );

  const stateOf = new Map();
  const fan = fanOf(graphTechnique.position_id);
  fan
    .filter((t) => t.id !== graphTechnique.id && t.id !== drillTechnique.id)
    .forEach((t, i) => stateOf.set(t.id, RAMP[i % RAMP.length]));
  for (const t of alive) {
    if (stateOf.has(t.id)) continue;
    stateOf.set(t.id, fading.has(t.position_id) ? 'overdue' : POOL[fnv1a(t.id) % POOL.length]);
  }
  // The showcase rows last, so they win: "2/3 days toward mastered" in the
  // graph sheet, and the weakest due A-game card for tonight's drill.
  stateOf.set(graphTechnique.id, 'learning2');
  stateOf.set(drillTechnique.id, 'drill');

  const srs = alive.map((t) => srsRow(t.id, stateOf.get(t.id)));

  const reviewed = alive.filter((t) => STATES[stateOf.get(t.id)].reps > 0);
  const reviews = [];
  let n = 0;
  for (const dayStart of activityDays()) {
    const perDay = 2 + (n % 3);
    for (let i = 0; i < perDay; i += 1) {
      // 19:00 local on each past day, a staggered minute per review.
      const at = dayStart + 19 * 3_600_000 + i * 60_000;
      const technique = reviewed[(n * 7 + i) % reviewed.length];
      reviews.push(logRow(at, n * 10 + i, technique.id));
    }
    n += 1;
  }
  // Today: three reviews at lunchtime (12:15 local).
  for (let i = 0; i < 3; i += 1) {
    const technique = reviewed[(n * 7 + i) % reviewed.length];
    reviews.push(logRow(NOW_MS - 6.25 * 3_600_000 + i * 60_000, n * 10 + i, technique.id));
  }

  return {
    srs,
    reviews,
    graphTechnique,
    drillTechnique,
    fanIds: [graphTechnique.position_id, ...fan.map((t) => t.id)],
    fading: [...fading],
  };
}

function logRow(ms, n, techniqueId) {
  return {
    id: ulidAt(ms, n),
    technique_id: techniqueId,
    quality: 4,
    advances: 1,
    recalled_text: null,
    ai_suggested_quality: null,
    reviewed_at: isoAt(ms),
  };
}

// ─── Page helpers ────────────────────────────────────────────────────────────

/**
 * Fonts loaded, no finite animation running, then two stable frames of the
 * layout (polled from Node: nothing here relies on the page's own timers,
 * which the paused clock of the Rehearse shot stops).
 */
async function settle(page, timeoutMs = 8_000) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const deadline = Date.now() + timeoutMs;
  let last = '';
  let stable = 0;
  while (Date.now() < deadline) {
    const probe = await page.evaluate(() => {
      const running = document
        .getAnimations()
        .some(
          (a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity,
        );
      const vp = document.querySelector('.react-flow__viewport');
      const sheet = document.querySelector('.k-sheet');
      const box = sheet?.getBoundingClientRect();
      return JSON.stringify({
        running,
        vp: vp?.getAttribute('style') ?? '',
        sheet: box ? [Math.round(box.top), Math.round(box.height)] : null,
        text: document.body.innerText.length,
      });
    });
    const parsed = JSON.parse(probe);
    if (!parsed.running && probe === last) stable += 1;
    else stable = 0;
    if (stable >= 2) break;
    last = probe;
    await sleep(250);
  }
  await sleep(300);
}

const go = (page, path) => page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });

async function shoot(page, file) {
  const path = join(OUT_DIR, file);
  await page.screenshot({ path, fullPage: false, animations: 'disabled', caret: 'hide' });
  const size = statSync(path).size;
  console.log(`   ${file}  ${(size / 1024).toFixed(1)} KiB`);
}

/**
 * Bring `line` of the rehearsal on screen. On a stepped clock its fade starts
 * ahead of the browser's own timeline and would not land for minutes: end it
 * by hand, then let the app mount the next one.
 */
async function landPrompt(page, line) {
  const prompt = page.locator('.rh-prompt__line', { hasText: line });
  for (let i = 0; i < 8; i += 1) {
    await page.evaluate(() => {
      const prompts = document.querySelector('.rh-prompts');
      for (const fade of prompts?.getAnimations({ subtree: true }) ?? []) fade.finish();
    });
    await sleep(100);
    await page.clock.runFor(20);
  }
  assert(await prompt.isVisible(), `the rehearsal shows "${line}"`);
}

/** The sync has settled on the stub's answer: it has nothing left to say. */
async function syncQuiet(page) {
  await page.locator('.k-pagehead .k-pill').waitFor({ state: 'detached', timeout: 20_000 });
}

async function today(page) {
  await go(page, '/');
  await page.getByRole('button', { name: REVIEW_BUTTON }).waitFor();
  await page.locator('.td-drill').waitFor();
  await page.locator('.td-fading').waitFor();
  await syncQuiet(page);
  await settle(page);
}

/**
 * The deep link leaves the camera on the selected technique, with most of its
 * position's fan under the half sheet. One real pane drag (a user pan, not an
 * app camera move) centres the position and its fan in the band between the
 * toolbar and the sheet. The drag starts on bare pane, never on a node — a
 * node drag would be a layout write.
 */
async function frameFan(page, ids) {
  const plan = await page.evaluate(
    ({ ids, toolbarBottom }) => {
      const boxes = ids
        .map((id) => document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`))
        .filter((el) => el !== null)
        // The node and everything drawn in it: a technique's label overhangs its disc.
        .flatMap((el) => [el, ...el.querySelectorAll('*')])
        .map((el) => el.getBoundingClientRect())
        .filter((b) => b.width > 0 && b.height > 0);
      const sheetTop = document.querySelector('.k-sheet')?.getBoundingClientRect().top ?? 0;
      if (boxes.length === 0 || sheetTop === 0) return null;
      const left = Math.min(...boxes.map((b) => b.left));
      const right = Math.max(...boxes.map((b) => b.right));
      const top = Math.min(...boxes.map((b) => b.top));
      const bottom = Math.max(...boxes.map((b) => b.bottom));
      const dx = window.innerWidth / 2 - (left + right) / 2;
      const dy = (toolbarBottom + sheetTop) / 2 - (top + bottom) / 2;
      // A start point on bare pane, clear of every node and of the sheet.
      for (let y = toolbarBottom + 20; y < sheetTop - 20; y += 10) {
        for (let x = 20; x < window.innerWidth - 20; x += 10) {
          const hit = document.elementFromPoint(x, y);
          const endHit = document.elementFromPoint(
            Math.min(Math.max(x + dx, 1), window.innerWidth - 1),
            Math.min(Math.max(y + dy, 1), window.innerHeight - 1),
          );
          if (
            hit?.closest('.react-flow__pane') &&
            !hit.closest('.react-flow__node') &&
            endHit !== null
          ) {
            return { x, y, dx: Math.round(dx), dy: Math.round(dy) };
          }
        }
      }
      return null;
    },
    { ids, toolbarBottom: 70 },
  );
  assert(plan !== null, 'no bare pane to drag the graph from');
  await page.mouse.move(plan.x, plan.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i += 1) {
    await page.mouse.move(plan.x + (plan.dx * i) / 12, plan.y + (plan.dy * i) / 12);
  }
  await page.mouse.up();
  await settle(page);
  const sheetOpen = await page.locator('.k-sheet').count();
  assert(sheetOpen === 1, 'the pan closed the technique sheet');
}

// ─── Main ────────────────────────────────────────────────────────────────────

const token = readAuthToken();
assert(
  existsSync(join(ROOT, 'dist', 'client', 'index.html')),
  'dist/client/index.html missing — run `npm run build` first',
);
if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true });

console.log(
  `MatMind screenshots — ${VIEWPORT.width}×${VIEWPORT.height} @${DEVICE_SCALE}x, clock ${FIXED_NOW} (${TIMEZONE})`,
);

if (await portInUse(BASE)) {
  console.error(`port ${PORT} is already in use — stop the other server first`);
  process.exit(1);
}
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
    viewport: VIEWPORT,
    deviceScaleFactor: DEVICE_SCALE,
    hasTouch: true,
    isMobile: true,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    timezoneId: TIMEZONE,
    locale: LOCALE,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on('console', (msg) => {
    consoleTail.push(`[${msg.type()}] ${msg.text()}`);
    if (consoleTail.length > 60) consoleTail.shift();
  });

  // Login + bootstrap with the API reachable, then cut it off (header).
  await loginViaUi(page, { base: BASE, token, password: PASSWORD, passwordSet });
  await sleep(2_000); // the app-start sync round
  const stubbed = { rounds: 0, mutations: 0 };
  await context.route('**/api/**', async (route) => {
    const request = route.request();
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/sync') {
      const body = request.postDataJSON() ?? {};
      const mutations = Array.isArray(body.mutations) ? body.mutations : [];
      stubbed.rounds += 1;
      stubbed.mutations += mutations.length;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          results: mutations.map((m) => ({ opId: m.opId, status: 'applied' })),
          changes: {},
          conflicts: [],
          cursor: typeof body.cursor === 'number' ? body.cursor : 0,
        }),
      });
      return;
    }
    await route.abort();
  });

  // The fixture, into this profile only.
  const positions = await idbRows(page, 'positions');
  const techniques = (await idbRows(page, 'techniques')).filter((t) => !isLeftover(t));
  await idbWrite(page, 'techniques', { clear: true, put: techniques });
  const fx = buildFixture(positions, techniques);
  await idbWrite(page, 'srs_state', { clear: true, put: fx.srs });
  await idbWrite(page, 'review_log', { clear: true, put: fx.reviews });
  await idbWrite(page, 'rehearsal_log', { clear: true });
  await idbWrite(page, 'inbox_items', { clear: true });
  await idbWrite(page, 'graph_layout', { clear: true });
  await idbWrite(page, 'offmat_entries', { clear: true, put: offmatFixture() });
  // No rule answers (a smoke run leaves some on the server): a fresh drill.
  await idbWrite(page, 'rule_review_log', { clear: true });
  const fills = { new: 0, learning: 0, reviewing: 0, mastered: 0, due: 0 };
  for (const row of fx.srs) {
    const level =
      row.repetitions === 0
        ? 'new'
        : row.interval_days < 7
          ? 'learning'
          : row.interval_days < 22
            ? 'reviewing'
            : 'mastered';
    fills[level] += 1;
    if (row.next_review <= FIXED_NOW) fills.due += 1;
  }
  console.log(
    `   fixture: ${fx.srs.length} srs rows (${Object.entries(fills)
      .map(([k, v]) => `${k} ${v}`)
      .join(', ')}), ${fx.reviews.length} reviews`,
  );
  console.log(
    `   showcase: graph ${fx.graphTechnique.id}, drill ${fx.drillTechnique.id}, fading ${fx.fading.join(' + ')}`,
  );

  // From here on the page's clock is pinned (header).
  await context.clock.install({ time: FIXED_NOW });

  // This week's theme (SPEC §7 "Weekly theme"): the showcase positions and
  // the fading ones, so the Review queue is headed by the drill card and
  // Today's fading rows keep their "5-min rescue".
  const themeIds = [fx.drillTechnique.position_id, fx.graphTechnique.position_id, ...fx.fading];
  await idbWrite(page, 'weekly_themes', {
    clear: true,
    put: [await themeRowForThisWeek(page, themeIds)],
  });
  console.log(`   theme: ${[...new Set(themeIds)].join(' + ')}`);

  // 1. Today, dark.
  await today(page);
  await shoot(page, 'today.png');

  // 2. The graph: the showcase technique's position expanded, its sheet at half.
  const gid = encodeURIComponent(fx.graphTechnique.id);
  await go(page, `/graph?t=${gid}#${gid}`);
  await waitFor(
    () => page.evaluate(() => document.querySelectorAll('.react-flow__node-technique').length > 3),
    'the graph never showed the expanded fan',
    30_000,
  );
  await page.locator('.k-sheet').getByText(fx.graphTechnique.name).first().waitFor();
  await page.locator('.k-sheet .t-srs').waitFor();
  await settle(page);
  await frameFan(page, fx.fanIds);
  await shoot(page, 'graph.png');

  // 3. The whole map in a desktop window, the same technique in its side panel.
  await page.setViewportSize(DESKTOP);
  await go(page, `/graph?t=${gid}#${gid}`);
  await page.locator('.g-panel').getByText(fx.graphTechnique.name).first().waitFor();
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await settle(page);
  await shoot(page, 'map.png');
  await page.setViewportSize(VIEWPORT);

  // 4. Review: the due queue, headed by the drill card (the most overdue),
  // the situation first…
  await go(page, '/review');
  await page
    .getByText(fx.drillTechnique.trigger ?? fx.drillTechnique.name)
    .first()
    .waitFor();
  await page.getByText('What do you do?', { exact: true }).waitFor();
  await settle(page);
  await shoot(page, 'review-front.png');

  // 5. …then revealed, with the grade row.
  await page.getByRole('button', { name: 'Reveal', exact: true }).click();
  await page.getByRole('heading', { name: fx.drillTechnique.name }).waitFor();
  await page.getByRole('group', { name: 'Grade 0 to 5' }).waitFor();
  await settle(page);
  await shoot(page, 'review.png');

  // 6. Rehearse: phase 1 on a paused clock, stepped to the same second.
  await go(page, `/rehearse/${encodeURIComponent(fx.drillTechnique.id)}`);
  const start = page.getByRole('button', { name: 'Start session' });
  await start.waitFor();
  await settle(page);
  const pageNow = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(pageNow + 1_000);
  await start.click();
  await page.locator('.rh-prepare').waitFor();
  // 5 s get-ready + 2 s phase card, then 12.5 s into phase 1 (Grip Feel, 60 s → 0:48).
  await page.clock.runFor(5_000 + 2_000 + 12_500);
  const clock = page.getByText(/^\d+:\d\d$/).first();
  await clock.waitFor();
  console.log(`   rehearse: phase 1 at ${await clock.textContent()}`);
  await sleep(1_200); // the ring's 1 s sweep, on the compositor's own clock
  await settle(page);
  await shoot(page, 'rehearse.png');
  // Phases 2 to 4: seconds from the last picture, the 2 s phase card between
  // two phases included, and the line then on screen.
  for (const [file, seconds, line] of [
    ['rehearse-2.png', 47.5 + 2 + 55, 'The angle changes. You feel the leverage click in.'],
    ['rehearse-3.png', 35 + 2 + 30, 'Stay calm. Pressure is information.'],
    ['rehearse-4.png', 30 + 2 + 66, 'Every defense they make is a gift.'],
  ]) {
    await page.clock.runFor(seconds * 1_000);
    await landPrompt(page, line);
    await sleep(1_200);
    await settle(page);
    await shoot(page, file);
  }
  await page.clock.resume();

  // 7. Off the mat's week (the fixture's): the belt, the essentials, the strip.
  await go(page, '/offmat');
  await page.locator('#om-sess-hiit').getByRole('button', { name: 'Start timer' }).waitFor();
  await settle(page);
  await shoot(page, 'offmat.png');

  // 8. Its timer: today's HIIT from its card (no warm-up: it follows the
  // club session), 8 s into its first move on a paused clock — then paused,
  // so leaving Off the mat (Today next) shows no "Timer paused" toast.
  await page.locator('#om-sess-hiit').getByRole('button', { name: 'Start timer' }).click();
  const play = page.getByRole('button', { name: 'Start', exact: true });
  await play.waitFor();
  await settle(page);
  const offmatNow = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(offmatNow + 1_000);
  await play.click();
  await page.clock.runFor(8_000);
  const hiitClock = page.locator('.om-clock');
  console.log(`   offmat timer: ${(await hiitClock.textContent())?.trim()}`);
  await sleep(1_200); // the ring's sweep, on the compositor's own clock
  await settle(page);
  await shoot(page, 'offmat-timer.png');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.clock.resume();

  // 9. The Rules drill: the first question of a fresh session (knee
  // reaping, IBJJF, a blue belt), answered with its first option — the
  // verdict, the right answer marked, why and the source.
  await go(page, '/rules/drill');
  await page.getByRole('button', { name: /^Start · / }).click();
  await page.locator('.ru-q__option').first().click();
  await page.locator('.ru-q__feedback').waitFor();
  await settle(page);
  await shoot(page, 'rules.png');

  // 10. Capture: two rough lines, typed after class.
  await go(page, '/capture');
  const note = page.getByLabel('Capture note');
  await note.fill(ROUGH_NOTE);
  await settle(page);
  await shoot(page, 'capture.png');
  await note.fill(''); // no draft left for Today to carry

  // 11. The Inbox: the same lines as the AI would file them, nothing applied yet.
  const proposed = proposedNote();
  await idbWrite(page, 'inbox_items', { clear: true, put: [proposed] });
  await go(page, `/inbox?item=${proposed.id}`);
  await page.getByRole('heading', { name: 'Add to “Knee Slide”' }).waitFor();
  await settle(page);
  await shoot(page, 'inbox.png');
  await idbWrite(page, 'inbox_items', { clear: true });

  // 12. Today, light: the OS scheme flips, the theme stays on System.
  await page.emulateMedia({ colorScheme: 'light' });
  await today(page);
  await shoot(page, 'today-light.png');

  console.log(
    `   sync stub: ${stubbed.rounds} round(s), ${stubbed.mutations} mutation(s) acked and dropped`,
  );
  assert(stubbed.rounds > 0, 'the sync stub never answered — Today would say the sync failed');
  console.log(`\nScreenshots: 15 written to docs/screenshots/`);
} catch (err) {
  exitCode = 1;
  console.error(`\nscreenshots FAILED: ${err instanceof Error ? err.message : String(err)}`);
  await dumpFailure({ browser, consoleTail, log: wrangler.log(), shotPath: FAILURE_SHOT });
} finally {
  if (browser) await browser.close().catch(() => undefined);
  await wrangler.stop();
}

process.exit(exitCode);
