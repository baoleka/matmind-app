#!/usr/bin/env node
/**
 * A11y pass (Phase 5 spec §3) — axe-core 4.13 in the smoke's browser harness,
 * every surface of the app in four theme paths on a phone and two passes on a
 * desktop.
 *
 * Against `wrangler dev` on :8787 serving the BUILT assets (dist/client — any
 * build: the walk uses no dev hook, so a production or a VITE_SMOKE artefact
 * both do) with the local D1 (never --remote), it logs in through the UI, lets bootstrap and
 * the app-start sync finish, then BLOCKS `/api/*` for the rest of the context:
 * the grades, captures and fixtures below stay in this throwaway profile's
 * Dexie and outbox and never reach the local D1. It then walks the §3.2 scan
 * targets on a 390 × 844 touch phone (the smoke's viewport) and on a
 * 1280 × 800 desktop (the passes below), scanning each
 * with `axe.run` once the page has settled (fonts loaded, no finite animation
 * running), and finally logs out to scan the pre-auth forms.
 *
 * Themes (§3.1): six browser contexts. On the 390 × 844 touch phone: `light`
 * (OS light) keeps the in-app theme on System; `dark` (OS light) picks Dark in
 * Settings — the forced `data-theme` path, against the OS, so a style keyed
 * only on the media query shows up as a wrong colour; `os-dark` (OS dark)
 * keeps System — the media query path, so a style keyed only on `data-theme`
 * shows up; `light-forced` (OS dark) picks Light, the same check the other
 * way round. On a 1280 × 800 desktop (the rail, the two-pane Library, the
 * graph's side panel): `desktop-light` (System) and `desktop-dark` (forced
 * Dark), added 2026-10-09. Each scan checks the resolved theme before it
 * runs.
 *
 * Context: the whole `document`, not `#root` (§3.1's suggestion). The
 * rules this pass must prove clean (`meta-viewport` reads the `<head>`,
 * `page-has-heading-one` / `landmark-one-main` match `<html>`) are
 * inapplicable inside `#root`, so a `#root` scan would pass them by
 * construction. The harness's only injection is axe's own `<script>`, which
 * no rule audits.
 *
 * Verdicts (§3.3): a violation BLOCKS when its impact is serious or critical,
 * or when its rule is one of MUST_PASS (clean at any impact, §3.4 "no
 * exception" / "fix, don't except"), and no ALLOWLIST entry covers it. Every
 * other violation (moderate / minor) and every `incomplete` is a warning.
 *
 * Structure (plan §3.3 "every screen has a heading and landmarks"): each scan
 * also counts the rendered `h1`s and `<main>` landmarks itself and BLOCKS on
 * no h1 or on anything but one main. axe cannot prove this: its
 * `page-has-heading-one` and `landmark-one-main` checks pass any page it
 * judges to be showing a modal (`passForModal` — a fixed element over ≥ 75 %
 * of the viewport, which the graph's stage and the Rehearse session are).
 *
 * Lost controls (UX redesign, 2026-12): a button, a chip or a switch track is
 * drawn by its fill alone, so on a ground of the same colour it is bare words.
 * Each scan paints every such control and what it stands on into one pixel and
 * BLOCKS under LOST_CONTRAST, unless a line or a shadow outlines it. axe has no
 * rule for this: its `color-contrast` reads text, never a control's edge.
 *
 * `npm run a11y` passes `--strict` (the gate since P5-T4, D11): exit 1 on any
 * blocking finding. `--report` (or no flag) prints the same and exits 0. A
 * crash of the harness itself exits 1 in both modes, with the usual failure
 * dump.
 *
 * Output: per theme, one line per target with its counts, then the full
 * `help` + every node target of anything blocking, the warnings grouped by
 * rule, and a summary. The whole run is also written to
 * `$TMPDIR/matmind-a11y-last-run.json` (outside the repo).
 *
 * Pictures (UX redesign, 2026-12): `--shots <dir>` also saves what each scan
 * saw, at 2x, as `<dir>/<pass>/<target>.png` (the viewport) and, for a page
 * that scrolls, `<target>.full.png` (the whole page): the before / after sets
 * of a visual change, from the same walk that proves it accessible. Keep them
 * in a gitignored `*.local` folder. `--passes <name,name>` runs only those
 * passes; the gate is a run without it.
 */
/* global window, document, getComputedStyle, matchMedia -- page.evaluate callbacks run in the browser */
import { writeFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
  todayHero,
  waitFor,
  waitForServer,
} from './lib/harness.mjs';

const PORT = 8787;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'smoke-password-1'; // the smoke's, so no run resets another's
const ARGS = process.argv.slice(2);
/** Takes `<name> <value>` out of ARGS; null when the option is absent. */
function takeOption(name) {
  const at = ARGS.indexOf(name);
  if (at === -1) return null;
  const value = ARGS[at + 1];
  assert(value !== undefined && !value.startsWith('--'), `${name} needs a value`);
  ARGS.splice(at, 2);
  return value;
}
const SHOTS = takeOption('--shots');
const ONLY_PASSES = takeOption('--passes')?.split(',') ?? null;
for (const arg of ARGS) {
  assert(
    arg === '--strict' || arg === '--report',
    `unknown argument ${arg}: --strict | --report | --shots <dir> | --passes <name,name>`,
  );
}
assert(!(ARGS.includes('--strict') && ARGS.includes('--report')), '--strict or --report, not both');
const STRICT = ARGS.includes('--strict');
const LAST_RUN = join(tmpdir(), 'matmind-a11y-last-run.json');
const FAILURE_SHOT = join(tmpdir(), 'matmind-a11y-failure.png');

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const AXE_SOURCE = readFileSync(axePath, 'utf8');
const AXE_VERSION = JSON.parse(
  readFileSync(createRequire(import.meta.url).resolve('axe-core/package.json'), 'utf8'),
).version;

/** §3.1 ruleset. */
const AXE_OPTS = {
  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] },
  resultTypes: ['violations', 'incomplete'],
};

/** Blocking at ANY impact (§3.4: "must pass — no exception" / "fix, don't except"). */
const MUST_PASS = new Set([
  'meta-viewport',
  'landmark-unique',
  'page-has-heading-one',
  'heading-order',
]);

const BLOCKING_IMPACTS = new Set(['serious', 'critical']);

/**
 * §3.4 row "color-contrast on the graph canvas": the React Flow renderer is
 * EXCLUDED from the colour-contrast rule only (a second axe pass), never from
 * the other rules. axe computes contrast against the nearest opaque ancestor,
 * which on a pannable canvas of lines drawn under the names is wrong, not
 * the design; the real coverage is tests/f4-design.test.ts "token contrast in
 * BOTH themes" + `contrastRatio()` (src/app/ui/color.ts), and mastery and
 * category are never colour-only (MASTERY_GLYPHS, TYPE_GLYPHS, SPEC §8).
 */
const GRAPH_CONTRAST_EXCLUDE = ['.react-flow__renderer'];
/**
 * The tab bar under a modal sheet opened from a SCROLLED page (the Library's
 * Tools sit at the end of its list; "Why this exercise" on a
 * session card down the week): the sheet, in the top layer, covers the bar,
 * but axe 4.13's element stack drops the top layer once the page behind is
 * scrolled and measures the hidden labels against the darkened page
 * (4.39:1). Every other target scans the bar itself.
 */
const SHEET_CONTRAST_EXCLUDE = ['.k-tabbar'];

/**
 * The §3.4 rows an ALLOWLIST entry may cite (D11 closed set): ruleId + the
 * route it is scoped to. Anything else must be `thirdParty: true` with a
 * `within` selector that every failing node sits in. Rows that need no entry
 * here: `region` on /graph is moderate, so §3.3 already reports it as a
 * warning; `duplicate-id-active` is deprecated in axe 4.13 (tagged
 * `wcag2a-obsolete`, disabled) and never runs under the §3.1 tags; the
 * MUST_PASS rules can never be allowlisted.
 */
const SPEC_ROWS = [
  { ruleId: 'aria-hidden-focus', route: '/technique/*' },
  { ruleId: 'aria-required-children', route: '/technique/*' },
  { ruleId: 'region', route: '/graph' },
  { ruleId: 'scrollable-region-focusable', route: '/graph' },
];

/**
 * Explicit, commented allowlist (§3.4) — `{ route, ruleId, reason, within?,
 * thirdParty? }`. `within` narrows an entry to violations whose EVERY node
 * lies inside that selector (it never widens one). An entry that stops
 * matching is reported as unused, so it can be deleted. The structure check
 * (`structureFindings`) is never allowlisted.
 *
 * Committed EMPTY at P5-T4 (D11), measured over all 50 scans with axe 4.13:
 * - no §3.4 row fires. The masked self-test step is aria-hidden + inert, and
 *   4.13 honours inert, so there is no aria-hidden-focus or
 *   aria-required-children. The React Flow pane raises no
 *   scrollable-region-focusable. `region` passes on /graph.
 * - no finding sits in third-party markup (@xyflow/react's chrome included).
 * Every first-party finding was fixed instead: the technique page h1, notes
 * subhead levels, and concept layer badges 5 and 6.
 */
const ALLOWLIST = [];

// ─── Allowlist guard (the D11 closed set, checked before anything runs) ─────

for (const entry of ALLOWLIST) {
  assert(
    typeof entry.reason === 'string' && entry.reason.length > 20,
    `${entry.ruleId}: no reason`,
  );
  assert(!MUST_PASS.has(entry.ruleId), `${entry.ruleId} must pass — it cannot be allowlisted`);
  const specRow = SPEC_ROWS.some((row) => row.ruleId === entry.ruleId && row.route === entry.route);
  assert(
    specRow || (entry.thirdParty === true && typeof entry.within === 'string'),
    `${entry.route} ${entry.ruleId}: not a §3.4 row, and not a thirdParty entry with a \`within\``,
  );
}

// ─── Page helpers ────────────────────────────────────────────────────────────

/** Fonts loaded, then no FINITE animation running (spinners and loops excepted). */
async function settle(page, timeoutMs = 6_000) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page
    .waitForFunction(
      () =>
        document
          .getAnimations()
          .every(
            (a) =>
              a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity,
          ),
      null,
      { timeout: timeoutMs, polling: 100 },
    )
    .catch(() => undefined); // a slow settle still gets scanned; the result says so
  await sleep(200);
}

/**
 * `--shots`: what this scan saw. The whole page only when the document itself
 * scrolls and nothing modal covers it — a sheet over a stretched page is a
 * picture of nothing.
 */
async function shoot(page, pass, id) {
  const dir = resolve(ROOT, SHOTS, pass);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${id}.png`) });
  const scrolls = await page.evaluate(
    () =>
      document.documentElement.scrollHeight > window.innerHeight + 24 &&
      document.querySelector('dialog[open]') === null,
  );
  if (scrolls) await page.screenshot({ path: join(dir, `${id}.full.png`), fullPage: true });
}

/** axe's own h1 selector (`page-has-heading-one`) and main selector (`landmark-one-main`). */
const H1_SELECTOR =
  'h1:not([role], [aria-level]), :is(h1, h2, h3, h4, h5, h6):not([role])[aria-level="1"], [role=heading][aria-level="1"]';
const MAIN_SELECTOR = 'main:not([role]), [role=main]';

/** The kit's controls that a fill alone draws (see Lost controls in the header). */
const FILLED_CONTROLS =
  '.k-btn--primary, .k-btn--secondary, .k-btn--danger, .k-chip, .k-act, .k-seg, .k-toggle, .k-graderow__btn, .k-input, .g-pill, .g-tool, .g-chip';
/** The surfaces step by 1.11 at least; a control under this has no edge left. */
const LOST_CONTRAST = 1.06;

/**
 * The rendered page headings and main landmarks, counted without axe (see
 * Structure in the header), and the controls lost on their ground. Rendered =
 * laid out and visible (a hidden `<Activity>` screen is `display: none`) and
 * not under `aria-hidden` or `inert`; a visually hidden h1 is clipped, not
 * hidden, so it counts.
 */
function structure(page) {
  return page.evaluate(
    ({ h1, main, filled, lostContrast }) => {
      const rendered = (sel) =>
        [...document.querySelectorAll(sel)].filter(
          (el) =>
            el.checkVisibility({ visibilityProperty: true }) &&
            el.closest('[aria-hidden="true"], [inert]') === null,
        );
      const describe = (el) =>
        `${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).split(' ').join('.')}` : ''}`;
      // One pixel, painted from the root down to `el`: tints and any colour
      // space resolve as they do on screen.
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const luminance = (el) => {
        const chain = [];
        for (let at = el; at !== null; at = at.parentElement) chain.unshift(at);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, 1, 1);
        for (const at of chain) {
          ctx.fillStyle = getComputedStyle(at).backgroundColor;
          ctx.fillRect(0, 0, 1, 1);
        }
        const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((v) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const clear = (color) => /^transparent$|[,/] ?0(\.0+)?\)$/.test(color);
      const outlined = (el) => {
        const s = getComputedStyle(el);
        const line = parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none';
        if (line && !clear(s.borderTopColor)) return true;
        // A computed shadow starts with its colour: "oklch(… / 0) 0px 0px …".
        const shadows = s.boxShadow === 'none' ? [] : s.boxShadow.split(/,(?![^(]*\))/);
        return shadows.some((shadow) => !clear(shadow.trim().replace(/(\)|^\w+) .*$/, '$1')));
      };
      const lost = rendered(filled).filter((el) => {
        if (el.parentElement === null || outlined(el)) return false;
        const [a, b] = [luminance(el), luminance(el.parentElement)].sort((x, y) => y - x);
        return (a + 0.05) / (b + 0.05) < lostContrast;
      });
      const name = (el) =>
        `${describe(el)} "${(el.getAttribute('aria-label') ?? el.textContent).trim().slice(0, 40)}"`;
      return {
        h1: rendered(h1).map(name),
        main: rendered(main).map(describe),
        lost: lost.map(name),
      };
    },
    {
      h1: H1_SELECTOR,
      main: MAIN_SELECTOR,
      filled: FILLED_CONTROLS,
      lostContrast: LOST_CONTRAST,
    },
  );
}

/** Blocking pseudo-violations: no h1, not exactly one main, a control lost on its ground. */
function structureFindings(found) {
  const out = [];
  if (found.h1.length === 0) {
    out.push({
      id: 'structure-h1',
      impact: 'structure',
      help: 'no rendered h1 — the screen needs a page heading (a visually hidden one when it has no visible title)',
      helpUrl: 'plan §3.3 / SPEC §8 Accessibility',
      nodes: [],
    });
  }
  if (found.main.length !== 1) {
    out.push({
      id: 'structure-main',
      impact: 'structure',
      help: `${found.main.length} rendered main landmarks — the screen needs exactly one`,
      helpUrl: 'plan §3.3 / SPEC §8 Accessibility',
      nodes: found.main.map((m) => ({ target: [m], summary: '' })),
    });
  }
  if (found.lost.length > 0) {
    out.push({
      id: 'structure-lost-control',
      impact: 'structure',
      help: `${found.lost.length} control(s) the colour of what they stand on — put the box on the surface steps (.k-card, .k-box)`,
      helpUrl: 'SPEC §8 "Tokens v3"',
      nodes: found.lost.map((c) => ({ target: [c], summary: '' })),
    });
  }
  return out;
}

async function ensureAxe(page) {
  const present = await page.evaluate(() => typeof window.axe === 'object');
  // `content`, not `path`: immune to a service worker intercepting the request.
  if (!present) await page.addScriptTag({ content: AXE_SOURCE });
}

/** What the page is actually showing: data-theme when forced, else the OS scheme. */
function resolvedTheme(page) {
  return page.evaluate(
    () =>
      document.documentElement.dataset.theme ??
      (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  );
}

/**
 * One axe scan of the whole document. `contrastExclude` moves colour-contrast
 * to a second pass with those subtrees excluded (§3.4 graph row). Every node
 * comes back annotated with the allowlist `within` selectors it sits in.
 */
async function runAxe(page, { contrastExclude = [] } = {}) {
  await ensureAxe(page);
  const withins = [...new Set(ALLOWLIST.map((e) => e.within).filter(Boolean))];
  return page.evaluate(
    async ({ opts, contrastExclude, withins }) => {
      const pick = (r) => ({ violations: r.violations, incomplete: r.incomplete });
      let out;
      if (contrastExclude.length === 0) {
        out = pick(await window.axe.run(document, opts));
      } else {
        const main = await window.axe.run(document, {
          ...opts,
          rules: { 'color-contrast': { enabled: false } },
        });
        const contrast = await window.axe.run(
          { exclude: contrastExclude.map((sel) => [sel]) },
          { ...opts, runOnly: { type: 'rule', values: ['color-contrast'] } },
        );
        out = {
          violations: [...main.violations, ...contrast.violations],
          incomplete: [...main.incomplete, ...contrast.incomplete],
        };
      }
      const slim = (list) =>
        list.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          helpUrl: v.helpUrl,
          nodes: v.nodes.map((n) => {
            const sel = n.target.length === 1 ? String(n.target[0]) : null;
            let el = null;
            try {
              el = sel === null ? null : document.querySelector(sel);
            } catch {
              el = null;
            }
            return {
              target: n.target.map(String),
              html: n.html.slice(0, 200),
              summary: (n.failureSummary ?? '').split('\n').slice(0, 3).join(' | '),
              inside: withins.filter((w) => el?.closest(w) != null),
            };
          }),
        }));
      return { violations: slim(out.violations), incomplete: slim(out.incomplete) };
    },
    { opts: AXE_OPTS, contrastExclude, withins },
  );
}

function allowedBy(target, violation) {
  return (
    ALLOWLIST.find(
      (entry) =>
        entry.route === target.route &&
        entry.ruleId === violation.id &&
        (entry.within === undefined ||
          violation.nodes.every((n) => n.inside.includes(entry.within))),
    ) ?? null
  );
}

// ─── Fixtures (read from this profile's Dexie after bootstrap) ──────────────

/**
 * Deterministic picks from the local data (stable across runs of one D1).
 * The technique is one whose notes carry a `###` subhead, so every surface
 * that renders notes (technique Steps, the graph sheet, the review card back,
 * the editor preview) puts a notes heading under test (`heading-order`).
 */
async function pickFixtures(page) {
  const positions = (await idbRows(page, 'positions')).filter((p) => p.deleted_at == null);
  const techniques = (await idbRows(page, 'techniques')).filter((t) => t.deleted_at == null);
  const byName = (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  const livePos = new Map(positions.map((p) => [p.id, p]));
  const candidates = techniques
    .filter((t) => !t.id.includes('/') && livePos.get(t.position_id)?.kind === 'position')
    .filter((t) => /^#{3,6}\s+\S/m.test(t.notes_md ?? ''))
    .sort(byName);
  const technique = candidates.find((t) => t.leads_to !== null) ?? candidates[0];
  assert(technique !== undefined, 'no live technique whose notes have a ### subhead');
  const position = livePos.get(technique.position_id);
  return { technique, position };
}

/** The same weekly_themes row moved `weeks` weeks (a Monday key ± 7 days each). */
function shiftWeek(row, weeks) {
  const [y, m, d] = row.week_start.split('-').map(Number);
  const moved = new Date(Date.UTC(y, m - 1, d + 7 * weeks)).toISOString().slice(0, 10);
  return { ...row, week_start: moved };
}

/**
 * One video of each kind on the fixture card (SPEC §7 Video), fixed ids so a
 * rerun overwrites them: a timed YouTube link, a Drive link, a file on a
 * `.invalid` host (it errors at once: the notice), Instagram, another link.
 */
function videoFixtures(technique) {
  const now = new Date().toISOString();
  const row = (id, provider, url, title, sort) => ({
    id,
    owner_kind: 'technique',
    owner_id: technique.id,
    provider,
    provider_id: id,
    url,
    title,
    sort_order: sort,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  });
  return [
    row(
      'a11y_fixture_video_yt',
      'youtube',
      'https://www.youtube.com/watch?v=A11yFixture&t=750',
      'A11y Fixture YouTube',
      0,
    ),
    row(
      'a11y_fixture_video_drive',
      'drive',
      'https://drive.google.com/file/d/A11yFixtureDriveFile0000000000/view?t=95',
      'A11y Fixture Drive',
      1,
    ),
    row(
      'a11y_fixture_video_file',
      'file',
      'https://a11y-fixture.invalid/clips/kimura.mp4#t=30',
      'A11y Fixture File',
      2,
    ),
    row('a11y_fixture_video_ig', 'instagram', 'https://www.instagram.com/reel/A11yFixture/', '', 3),
    row('a11y_fixture_video_link', 'link', 'https://www.tiktok.com/@a11y/video/1', '', 4),
  ];
}

/** A history-free copy of `technique`: no srs_state row, no review_log — a new card. */
function newCardFixture(technique) {
  const now = new Date().toISOString();
  const row = { ...technique, id: 'a11y_fixture_new_card', name: 'A11y Fixture New Card' };
  delete row.updated_seq; // never echoed by the server
  return { ...row, updated_at: now };
}

/**
 * Item 3 fixtures (review round 1), off the game plan so the map is unchanged:
 * a trigger-less card (asked by name, "Key points of <name>?") and a
 * reference page (`type = 'reference'`), both in the fixture's position.
 */
function nameCardFixture(technique) {
  return {
    ...newCardFixture(technique),
    id: 'a11y_fixture_name_card',
    name: 'A11y Fixture Name Card',
    trigger: null,
    type: 'sweep',
    in_gameplan: 0,
  };
}

function referenceFixture(technique) {
  return {
    ...newCardFixture(technique),
    id: 'a11y_fixture_reference',
    name: 'A11y Fixture Reference',
    trigger: null,
    type: 'reference',
    in_gameplan: 0,
  };
}

/**
 * Review round 2: a thematic position (off the map) whose one technique is a
 * reference page, so `/review?position=` of it has no review card at all.
 */
function referencePositionFixture(position) {
  const now = new Date().toISOString();
  const row = {
    ...position,
    id: 'a11y_fixture_reference_position',
    name: 'A11y Fixture Reference Position',
    kind: 'thematic',
    updated_at: now,
  };
  delete row.updated_seq;
  return row;
}

function referenceOnlyFixture(technique) {
  return {
    ...referenceFixture(technique),
    id: 'a11y_fixture_reference_only',
    name: 'A11y Fixture Reference Only',
    position_id: 'a11y_fixture_reference_position',
  };
}

/**
 * "Find duplicates" (SPEC §7 Library): a thematic position of its own (off
 * the map, so no later target sees it) holding an exact repeat — merged for
 * the user, its Undo in the sheet — and a close pair, asked (the API is
 * blocked, so the judge is out of reach and says so).
 */
function deckCheckFixtures(technique, position) {
  const now = new Date().toISOString();
  const place = {
    ...position,
    id: 'a11y_fixture_deck_position',
    name: 'A11y Fixture Deck Position',
    kind: 'thematic',
    updated_at: now,
  };
  delete place.updated_seq;
  const base = {
    ...technique,
    position_id: place.id,
    type: 'transition',
    leads_to: null,
    trigger: null,
    cue: null,
    in_gameplan: 0,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
  delete base.updated_seq;
  return {
    position: place,
    techniques: [
      {
        ...base,
        id: 'a11y_fixture_deck_kept',
        name: 'A11y Fixture Clinch',
        notes_md: '- Pummel inside\n- Head on the chest',
      },
      { ...base, id: 'a11y_fixture_deck_twin', name: 'a11y fixture clinch', notes_md: '' },
      {
        ...base,
        id: 'a11y_fixture_deck_close',
        name: 'A11y Fixture Pummel Sweep',
        type: 'sweep',
        notes_md: '- Pummel, then sweep',
      },
      {
        ...base,
        id: 'a11y_fixture_deck_close_2',
        name: 'Pummel A11y Fixture Sweep',
        type: 'sweep',
        notes_md: '- Sweep off the pummel',
      },
    ],
  };
}

/** A `proposed` inbox item with one append onto the reference fixture (its Type select). */
function referenceAppendItem({ technique, position }) {
  const now = new Date().toISOString();
  const page = referenceFixture(technique);
  const proposal = {
    summary: 'One append onto a reference page (a11y fixture).',
    targets: [
      {
        positionId: position.id,
        entries: [
          {
            action: 'append',
            techniqueId: page.id,
            name: page.name,
            notesMd: 'Grip first.',
            metadata: { type: 'sweep' },
          },
        ],
      },
    ],
  };
  return {
    id: '01A11YFIXTUREREFERENCE0000',
    raw_text: 'a11y fixture capture — an append onto a reference page',
    source: 'typed',
    status: 'proposed',
    proposal_json: JSON.stringify(proposal),
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
}

/** A `proposed` inbox item whose proposal renders the merge preview (accept states). */
function proposedInboxItem({ technique, position }) {
  const now = new Date().toISOString();
  const proposal = {
    summary: 'Two new entries and one append (a11y fixture).',
    targets: [
      {
        positionId: position.id,
        entries: [
          {
            action: 'new',
            name: 'A11y Fixture Sweep',
            notesMd: '- **If:** they post the far hand\n- **Otherwise:** come up on the elbow',
            metadata: { type: 'sweep' },
          },
          {
            action: 'append',
            techniqueId: technique.id,
            name: technique.name,
            notesMd: 'Grip first.',
          },
        ],
      },
      {
        newPosition: { name: 'A11y Fixture Position', kind: 'position' },
        entries: [{ action: 'new', name: 'A11y Fixture Escape', notesMd: 'Frame, then hip out.' }],
      },
    ],
  };
  return {
    id: '01A11YFIXTUREPROPOSED00000',
    raw_text: 'a11y fixture capture — proposed',
    source: 'typed',
    status: 'proposed',
    proposal_json: JSON.stringify(proposal),
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
}

/** A note you discarded (SPEC §7 Inbox): in the list's folded "Discarded". */
function discardedInboxItem() {
  const now = new Date().toISOString();
  return {
    id: '01A11YFIXTUREDISCARDED0000',
    raw_text: 'a11y fixture capture — discarded',
    source: 'typed',
    status: 'discarded',
    proposal_json: null,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
}

/**
 * A `proposed` inbox item to apply: one card in a thematic position of its
 * own, off the map, so no later target sees it.
 */
function filedInboxItem() {
  const now = new Date().toISOString();
  const proposal = {
    summary: 'One card to file (a11y fixture).',
    targets: [
      {
        newPosition: { name: 'A11y Fixture Filed', kind: 'thematic' },
        entries: [
          {
            action: 'new',
            name: 'A11y Fixture Filed Card',
            notesMd: '- Grip first\n- Then the angle',
            metadata: { type: 'sweep' },
          },
        ],
      },
    ],
  };
  return {
    id: '01A11YFIXTUREFILED00000000',
    raw_text: 'a11y fixture capture — to file',
    source: 'typed',
    status: 'proposed',
    proposal_json: JSON.stringify(proposal),
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
}

/**
 * The dedup check (SPEC §3 "One card per move per position", §7 Inbox): a
 * proposal whose entries it settles — a repeat of the fixture card that goes
 * into it (one line already there, left out), a repeat with nothing new
 * (skipped), a new card the AI kept apart, and the same move written twice
 * (folded into one entry).
 */
function dedupResolvedItem({ technique, position }) {
  const now = new Date().toISOString();
  // The card's own notes say every line in its place (a line is there only in its place).
  const known = technique.notes_md.trim() === '' ? '- Grip first' : technique.notes_md;
  const proposal = {
    summary: 'Repeats of a card, a variant and a move written twice (a11y fixture).',
    targets: [
      {
        positionId: position.id,
        entries: [
          { action: 'new', name: technique.name, notesMd: `- A11y fixture new line\n\n${known}` },
          { action: 'new', name: technique.name, notesMd: known },
          {
            action: 'new',
            name: 'A11y Fixture Variant',
            notesMd: '- Starts from the far side',
            reason: `Starts from the far side, unlike ${technique.name}.`,
          },
          { action: 'new', name: 'A11y Fixture Twice', notesMd: '- First mention' },
          { action: 'new', name: 'a11y fixture twice', notesMd: '- Second mention' },
        ],
      },
    ],
  };
  return {
    id: '01A11YFIXTUREDEDUPRESOLVE0',
    raw_text: 'a11y fixture capture — repeats the dedup check settles',
    source: 'typed',
    status: 'proposed',
    proposal_json: JSON.stringify(proposal),
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
}

/** A proposal the dedup check asks about: the AI unsure whether it repeats the fixture card. */
function dedupQuestionItem({ technique, position }) {
  const now = new Date().toISOString();
  const proposal = {
    summary: 'One entry that may repeat a card (a11y fixture).',
    targets: [
      {
        positionId: position.id,
        entries: [
          {
            action: 'new',
            name: 'A11y Fixture Maybe',
            notesMd: '- Maybe the same move\n- From another grip',
            maybeSameAs: technique.id,
            reason: `It may be ${technique.name} from another grip.`,
          },
        ],
      },
    ],
  };
  return {
    id: '01A11YFIXTUREDEDUPQUESTION',
    raw_text: 'a11y fixture capture — a question for the user',
    source: 'typed',
    status: 'proposed',
    proposal_json: JSON.stringify(proposal),
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
}

// ─── Scan targets (§3.2), in walk order ─────────────────────────────────────

const go = (page, path) => page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });

/** Rendered position nodes (only visible ones render: a deep link lands zoomed in). */
async function graphReady(page, min) {
  await waitFor(
    () =>
      page.evaluate(
        (n) => document.querySelectorAll('.react-flow__node-position').length >= n,
        min,
      ),
    `the graph never rendered ${min}+ position nodes`,
    30_000,
  );
}

/** Opens the map's tools (a sheet on a phone, a list under their button on a desktop). */
async function openTools(page) {
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  await page.getByRole('button', { name: 'Mastery lens' }).waitFor();
}

/** Where a tap reaches a position of the map, for each one in sight but `except`. */
function stationPoints(page, except = null) {
  return page.evaluate((name) => {
    const points = [];
    for (const el of document.querySelectorAll('.react-flow__node-position .n-station')) {
      if (el.getAttribute('aria-label') === name) continue;
      const r = el.getBoundingClientRect();
      const at = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      const hit = document.elementFromPoint(at.x, at.y);
      if (hit !== null && (hit === el || el.contains(hit))) points.push(at);
    }
    return points;
  }, except);
}

/** Holds a position down until its long-press menu opens (400 ms, `LONG_PRESS`). */
async function holdPosition(page, position) {
  const station = page
    .locator('.react-flow__node-position')
    .getByRole('button', { name: position.name, exact: true });
  const box = await station.boundingBox();
  assert(box !== null, `the map does not show ${position.name}`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await sleep(700);
  await page.mouse.up();
}

/**
 * Off the mat's scan fixture, for this local week: a done 4×4 with its log,
 * a weigh-in, a note, the max HR, and an IBJJF gi competition ten days on.
 */
function offmatRows() {
  const pad = (n) => String(n).padStart(2, '0');
  const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const monday = key(
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7)),
  );
  const compDate = key(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 10));
  const at = now.toISOString();
  const row = (scope, k, v) => ({
    scope,
    key: k,
    value: JSON.stringify(v),
    updated_at: at,
    updated_seq: 0,
  });
  const comp = 'comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VA';
  return [
    row(monday, 'done.run1', 1),
    row(monday, 'rpe.run1', 8),
    row(monday, 'dist.run1.0', 950),
    row(monday, 'hr.run1.end', 176),
    row(monday, 'hr.run1.after', 141),
    row(monday, 'weight.fasted', 80.7),
    row(monday, 'notes', 'Left knee sore: no hills this week.'),
    row(comp, 'name', 'A11y Fixture Open'),
    row(comp, 'date', compDate),
    row(comp, 'type', 'ibjjf-gi'),
    row(comp, 'state', 'active'),
    row('profile', 'fcmax', 186),
  ];
}

/** Answers the Rules question on screen: its first option, or an "explain it" card graded 3. */
async function answerRuleQuestion(page) {
  const option = page.locator('.ru-q__option').first();
  await page.locator('.ru-q').waitFor();
  if ((await option.count()) > 0) {
    await option.click();
  } else {
    await page.getByRole('button', { name: 'Show the key points' }).click();
    await page.locator('.k-graderow button[data-q="3"]').click();
  }
  await page.locator('.ru-q__feedback').waitFor();
}

/** The field of the app's search, whichever screen it is open over. */
const searchField = (page) => page.getByRole('dialog', { name: 'Search' }).getByRole('searchbox');

/** Each `reach` leaves the page in the state that target scans. */
const TARGETS = [
  {
    id: 'settings',
    route: '/settings',
    note: 'stat rows + theme / text size / haptics / reduced motion',
    async reach({ page }) {
      await go(page, '/settings');
      await page.getByRole('radiogroup', { name: 'Theme' }).waitFor();
    },
  },
  {
    id: 'settings-armed',
    route: '/settings',
    note: 'Log out armed (kit ConfirmButton, P5-T7)',
    async reach({ page }) {
      await page.getByRole('button', { name: 'Log out on this device' }).click();
      await page.getByRole('button', { name: 'Tap again to log out' }).waitFor();
    },
  },
  {
    id: 'settings-password',
    route: '/settings',
    note: 'the password form unfolded, sent empty: its three fields, what is missing',
    async reach({ page }) {
      const change = page.getByRole('button', { name: 'Change password', exact: true });
      await change.click();
      await page.getByLabel('Current password', { exact: true }).waitFor();
      await change.last().click(); // the form's own button, under its fields
      await page.getByText('Fill in the three fields.').waitFor();
    },
  },
  {
    id: 'today',
    route: '/',
    note: 'seeded due count',
    async reach({ page, run }) {
      await go(page, '/');
      const review = page.getByRole('button', { name: REVIEW_BUTTON });
      await review.waitFor();
      run.dueLabel = await review.textContent();
    },
  },
  {
    id: 'search-start',
    route: '/',
    note: 'the search over Today (SPEC §7 Search), nothing typed: how to ask',
    contrastExclude: SHEET_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await searchField(page).waitFor();
    },
  },
  {
    id: 'search-results',
    route: '/',
    note: 'results: positions, techniques and concepts, the words found marked, "Show N more"',
    contrastExclude: SHEET_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await searchField(page).fill('half guard');
      await page
        .getByRole('button', { name: /^Show \d+ more$/ })
        .first()
        .waitFor();
      await page.locator('.se-mark').first().waitFor();
    },
  },
  {
    id: 'search-concept',
    route: '/',
    note: 'a concept open under its row, with the way to its techniques on the map',
    contrastExclude: SHEET_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await searchField(page).fill('torque');
      await page.getByRole('button', { name: /^Torque/ }).click();
      await page.getByRole('button', { name: /on the map$/ }).waitFor();
    },
  },
  {
    id: 'search-none',
    route: '/',
    note: 'nothing found: the words, and what to try',
    contrastExclude: SHEET_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await searchField(page).fill('zzzz');
      await page.getByText('Nothing for “zzzz”').waitFor();
    },
  },
  {
    id: 'today-theme-picker',
    route: '/',
    note: 'the weekly theme picker sheet (SPEC §7): checkbox rows + the sticky Set theme',
    async reach({ page }) {
      // A reload brings an open search back, as it should: close it first
      // (its cross: with words in the field, Escape empties them instead).
      const search = page.getByRole('dialog', { name: 'Search' });
      await search.getByRole('button', { name: 'Close', exact: true }).click();
      await search.waitFor({ state: 'detached' });
      await go(page, '/');
      await todayHero(page).getByRole('button', { name: 'Change', exact: true }).click();
      await page.getByRole('checkbox').first().waitFor();
      await page.getByRole('button', { name: /^Set theme/ }).waitFor();
    },
  },
  {
    id: 'today-new-week',
    route: '/',
    note: 'a new week with no pick yet: "New week", Keep this theme? Keep / Change',
    async reach({ page, fx }) {
      const row = await themeRowForThisWeek(page, [fx.position.id]);
      const lastWeek = shiftWeek(row, -1);
      await idbWrite(page, 'weekly_themes', { clear: true, put: [lastWeek] });
      await go(page, '/');
      await todayHero(page).getByRole('heading', { name: 'New week', exact: true }).waitFor();
      await todayHero(page).getByRole('button', { name: 'Keep', exact: true }).waitFor();
    },
  },
  {
    id: 'today-no-theme',
    route: '/',
    note: 'no theme ever chosen: the sign is the "Pick this week’s theme" prompt',
    async reach({ page }) {
      await idbWrite(page, 'weekly_themes', { clear: true });
      await go(page, '/');
      await todayHero(page).getByRole('button', { name: 'Pick a theme', exact: true }).waitFor();
    },
  },
  {
    id: 'review-no-theme',
    route: '/review',
    note: 'Review with no theme ever chosen: the pick prompt, nothing else to review',
    async reach({ page, fx }) {
      await go(page, '/review');
      await page.getByText('Pick this week’s theme').waitFor();
      // Back to this week's theme for the targets after this one.
      await idbWrite(page, 'weekly_themes', {
        clear: true,
        put: [await themeRowForThisWeek(page, [fx.position.id])],
      });
    },
  },
  {
    id: 'review-front',
    route: '/review',
    note: 'card front, pre-reveal (the fixture card: its back has a notes subhead)',
    async reach({ page, fx }) {
      await go(page, `/review?ids=${encodeURIComponent(fx.technique.id)}`);
      await page.getByRole('button', { name: 'Reveal', exact: true }).waitFor();
    },
  },
  {
    id: 'review-back',
    route: '/review',
    note: 'card back + GradeRow',
    async reach({ page }) {
      await page.getByRole('button', { name: 'Reveal', exact: true }).click();
      await page.getByRole('group', { name: 'Grade 0 to 5' }).waitFor();
    },
  },
  {
    id: 'review-summary',
    route: '/review',
    note: 'a new card graded 4 → summary: "first review" + the P12 tag (P5-T6)',
    async reach({ page, fx }) {
      // Every local technique has review history, so a history-free clone
      // goes into this profile's Dexie (no srs_state row = a new card).
      const fresh = newCardFixture(fx.technique);
      await idbWrite(page, 'techniques', { put: [fresh] });
      await go(page, `/review?ids=${encodeURIComponent(fresh.id)}`);
      await page.getByRole('button', { name: 'Reveal', exact: true }).click();
      await page.getByRole('group', { name: 'Grade 0 to 5' }).waitFor();
      await page.getByRole('button', { name: /4\s*Good/ }).click();
      await page.getByText('days toward mastered', { exact: false }).first().waitFor();
    },
  },
  {
    id: 'review-name-front',
    route: '/review',
    note: 'a trigger-less card asked by name: "Key points of <name>?" + the type hint (item 3)',
    async reach({ page, fx }) {
      const card = nameCardFixture(fx.technique);
      await idbWrite(page, 'techniques', { put: [card] });
      await go(page, `/review?ids=${encodeURIComponent(card.id)}`);
      await page.getByText(`Key points of ${card.name}?`).waitFor();
      await page.getByRole('button', { name: 'Reveal', exact: true }).waitFor();
    },
  },
  {
    id: 'review-name-back',
    route: '/review',
    note: 'the name-first card revealed: its back ("Open the technique", off the map) + GradeRow',
    async reach({ page }) {
      await page.getByRole('button', { name: 'Reveal', exact: true }).click();
      await page.getByRole('group', { name: 'Grade 0 to 5' }).waitFor();
      await page.getByRole('link', { name: 'Open the technique' }).waitFor();
    },
  },
  {
    id: 'review-skip-toast',
    route: '/review',
    note: 'the card on show made a reference page in another tab: skipped, with its toast',
    async reach({ page, fx }) {
      // The editor's Review card switch, in a second tab of this profile: the
      // write reaches the Review tab through Dexie's cross-tab live queries.
      const card = nameCardFixture(fx.technique);
      const other = await page.context().newPage();
      try {
        await go(
          other,
          `/library/${encodeURIComponent(fx.position.id)}?edit=${encodeURIComponent(card.id)}`,
        );
        const toggle = other.getByRole('switch', { name: 'Review card' });
        await toggle.waitFor();
        await toggle.click();
        await other.getByRole('button', { name: 'Save', exact: true }).click();
        await other.getByText('Technique saved').waitFor();
      } finally {
        await other.close();
      }
      await page.getByText('No longer a review card: skipped').waitFor();
    },
  },
  {
    id: 'review-empty-ids',
    route: '/review',
    note: '`?ids=` naming only a reference page: "Nothing to review here" + Review due / ahead',
    async reach({ page, fx }) {
      const ref = referenceFixture(fx.technique);
      await idbWrite(page, 'techniques', { put: [ref] });
      await go(page, `/review?ids=${encodeURIComponent(ref.id)}`);
      await page.getByText('Nothing to review here').waitFor();
    },
  },
  {
    id: 'review-empty-position',
    route: '/review',
    note: 'a `?position=` whose one technique is a reference page: "No review cards here"',
    async reach({ page, fx }) {
      const position = referencePositionFixture(fx.position);
      await idbWrite(page, 'positions', { put: [position] });
      await idbWrite(page, 'techniques', { put: [referenceOnlyFixture(fx.technique)] });
      await go(page, `/review?position=${encodeURIComponent(position.id)}`);
      await page.getByText('No review cards here').waitFor();
    },
  },
  {
    id: 'rehearse-setup',
    route: '/rehearse',
    note: 'the setup: length, phases, sound and imagery, the technique to rehearse',
    async reach({ page, fx }) {
      await go(page, `/rehearse/${encodeURIComponent(fx.technique.id)}`);
      await page.getByRole('button', { name: 'Start session' }).waitFor();
    },
  },
  {
    id: 'rehearse-pick',
    route: '/rehearse',
    note: 'the sheet that changes the technique: the search, free practice, the cards by due',
    async reach({ page }) {
      await page.getByRole('region', { name: 'Technique' }).getByRole('button').click();
      await page.getByRole('dialog', { name: 'Choose a technique' }).waitFor();
      await page.getByRole('button', { name: /^Free practice/ }).waitFor();
    },
  },
  {
    id: 'rehearse',
    route: '/rehearse',
    note: 'phase 1 of the timer running',
    async reach({ page }) {
      // Out of the sheet of the target before this one.
      await page.keyboard.press('Escape');
      await page.getByRole('dialog', { name: 'Choose a technique' }).waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Start session' }).click();
      // 5 s lead-in + the 2 s phase intro card, then phase 1's countdown.
      await sleep(8_000);
    },
  },
  {
    id: 'library',
    route: '/library',
    note: 'the list: the Inbox and the rules, the positions in their order, the tools',
    async reach({ page }) {
      await go(page, '/library');
      await page.getByRole('navigation', { name: 'Also in the Library' }).waitFor();
      await page.getByRole('button', { name: 'Check formatting' }).waitFor();
    },
  },
  {
    id: 'library-search',
    route: '/library',
    note: "words in the field: positions, techniques and concepts in the list's place",
    async reach({ page }) {
      await page.getByRole('searchbox', { name: /^Search techniques/ }).fill('half guard');
      await page.locator('.lb-results .se-mark').first().waitFor();
    },
  },
  {
    id: 'library-position',
    route: '/library/:positionId',
    note: 'position detail',
    async reach({ page, fx }) {
      await go(page, `/library/${encodeURIComponent(fx.position.id)}`);
      await page.getByRole('button', { name: 'New technique', exact: true }).waitFor();
    },
  },
  {
    id: 'library-editor',
    route: '/library/:positionId',
    note: 'technique editor: its groups, the notes beside their preview on a desktop',
    async reach({ page, fx }) {
      await go(
        page,
        `/library/${encodeURIComponent(fx.position.id)}?edit=${encodeURIComponent(fx.technique.id)}`,
      );
      await page.getByLabel('Technique name').waitFor();
      await page.getByRole('heading', { name: 'Links and concepts' }).waitFor();
    },
  },
  {
    id: 'library-editor-position',
    route: '/library/:positionId',
    note: 'position editor: name, kind, notes and their preview, videos, Delete',
    async reach({ page, fx }) {
      await go(page, `/library/${encodeURIComponent(fx.position.id)}?editpos=1`);
      await page.getByLabel('Position name').waitFor();
      await page.getByRole('button', { name: 'Delete position' }).waitFor();
    },
  },
  {
    id: 'library-editor-armed',
    route: '/library/:positionId',
    note: 'technique editor, Delete armed (kit ConfirmButton, P5-T7)',
    async reach({ page, fx }) {
      await go(
        page,
        `/library/${encodeURIComponent(fx.position.id)}?edit=${encodeURIComponent(fx.technique.id)}`,
      );
      const del = page.getByRole('button', { name: 'Delete technique' });
      await del.waitFor();
      await del.scrollIntoViewIfNeeded();
      await del.click();
      await page.getByRole('button', { name: 'Tap again to delete' }).waitFor();
    },
  },
  {
    id: 'library-position-reference',
    route: '/library/:positionId',
    note: 'a position listing a reference page (the book row, item 3)',
    async reach({ page, fx }) {
      await idbWrite(page, 'techniques', { put: [referenceFixture(fx.technique)] });
      await go(page, `/library/${encodeURIComponent(fx.position.id)}`);
      await page.getByText('Reference, not a review card').first().waitFor();
    },
  },
  {
    id: 'library-editor-reference',
    route: '/library/:positionId',
    note: 'the technique editor on a reference page: the Review card switch off, no Type select',
    async reach({ page, fx }) {
      const id = encodeURIComponent(referenceFixture(fx.technique).id);
      await go(page, `/library/${encodeURIComponent(fx.position.id)}?edit=${id}`);
      const toggle = page.getByRole('switch', { name: 'Review card' });
      await toggle.waitFor();
      assert((await toggle.getAttribute('aria-checked')) === 'false', 'the switch is not off');
    },
  },
  {
    id: 'library-editor-repeat',
    route: '/library/:positionId',
    note: 'the technique editor, a name that repeats a card of the position: the line, Save off',
    async reach({ page, fx }) {
      await go(page, `/library/${encodeURIComponent(fx.position.id)}?new=1`);
      const name = page.getByLabel('Technique name');
      await name.waitFor();
      await name.fill(fx.technique.name);
      await page.getByText('is already a card in', { exact: false }).waitFor();
      assert(
        await page.getByRole('button', { name: 'Save' }).isDisabled(),
        'Save is not disabled on a repeated name',
      );
    },
  },
  {
    id: 'technique-steps',
    route: '/technique/*',
    note: 'Steps tab, notes shown (decision tree + subhead)',
    async reach({ page, fx }) {
      await go(page, `/technique/${encodeURIComponent(fx.technique.id)}`);
      await page.getByRole('radiogroup', { name: 'Technique detail tabs' }).waitFor();
      await page.locator('.t-subhead').first().waitFor();
    },
  },
  {
    id: 'technique-selftest',
    route: '/technique/*',
    note: 'Steps tab in the self-test: steps, answers and notes masked (Reveal); titles, numbers and conditions in the clear',
    async reach({ page, fx }) {
      await go(page, `/technique/${encodeURIComponent(fx.technique.id)}?test=1`);
      await page.getByRole('radiogroup', { name: 'Technique detail tabs' }).waitFor();
      // The numbers restart per section, so "Reveal step 1" can name several veils.
      await page
        .getByRole('button', { name: /^Reveal (?:step|answer|note)\b/ })
        .first()
        .waitFor();
    },
  },
  {
    id: 'technique-why',
    route: '/technique/*',
    note: 'Why tab, fundamentals expanded (every concept layer badge on screen)',
    async reach({ page }) {
      await page.getByRole('radio', { name: 'Why' }).click();
      const more = page.getByRole('button', { name: /^Fundamentals/ });
      if ((await more.getAttribute('aria-expanded')) === 'false') await more.click();
      await page.getByRole('button', { name: /^Fundamentals/, expanded: true }).waitFor();
    },
  },
  {
    id: 'technique-flow',
    route: '/technique/*',
    note: 'Flow tab',
    async reach({ page }) {
      await page.getByRole('radio', { name: 'Flow' }).click();
    },
  },
  {
    id: 'technique-reference',
    route: '/technique/*',
    note: 'a reference page: the book chip, "Not a review card", no self-test (item 3)',
    async reach({ page, fx }) {
      const ref = referenceFixture(fx.technique);
      await idbWrite(page, 'techniques', { put: [ref] }); // idempotent
      const id = encodeURIComponent(ref.id);
      await go(page, `/technique/${id}`);
      await page.getByRole('radiogroup', { name: 'Technique detail tabs' }).waitFor();
      await page.getByText('Not a review card').first().waitFor();
    },
  },
  {
    id: 'technique-reference-test',
    route: '/technique/*',
    note: 'a reference page under ?test=1: the notes in the clear, no veil, no grade row',
    async reach({ page, fx }) {
      const id = encodeURIComponent(referenceFixture(fx.technique).id);
      await go(page, `/technique/${id}?test=1`);
      await page.getByRole('radiogroup', { name: 'Technique detail tabs' }).waitFor();
      await page.locator('.t-subhead').first().waitFor();
      assert(
        (await page.locator('.k-graderow').count()) === 0,
        'a reference page shows a grade row',
      );
    },
  },
  {
    id: 'technique-video',
    route: '/technique/*',
    note: 'Video tab: a timed YouTube card, a Drive card, a file card, an Instagram and an other-link card, and the add form reading a timed paste',
    async reach({ page, fx }) {
      // Never a real thumbnail or player in a scan: the facades show their placeholder.
      await page.route('https://i.ytimg.com/**', (route) => route.abort());
      await idbWrite(page, 'media', { put: videoFixtures(fx.technique) }); // idempotent
      await go(page, `/technique/${encodeURIComponent(fx.technique.id)}`);
      await page.getByRole('radio', { name: 'Video' }).click();
      await page.getByRole('button', { name: 'Play A11y Fixture YouTube from 12:30' }).waitFor();
      await page.getByLabel('Video link').fill('https://youtu.be/A11yFixture?t=90');
      await page.getByText('YouTube · starts at 1:30').waitFor();
    },
  },
  {
    id: 'technique-video-edit',
    route: '/technique/*',
    note: 'Video tab: a file that cannot play (its notice and Open link) and a card’s edit form open',
    async reach({ page }) {
      // The fixture file is on a .invalid host: the <video> errors, the notice shows.
      await page.getByRole('button', { name: 'Play A11y Fixture File from 0:30' }).click();
      await page.locator('.v-notice').waitFor();
      await page.getByRole('button', { name: 'Edit video' }).first().click();
      await page.getByLabel('Label', { exact: true }).waitFor();
    },
  },
  {
    id: 'inbox-empty',
    route: '/inbox',
    note: 'no pending item',
    async reach({ page }) {
      await idbWrite(page, 'inbox_items', { clear: true });
      await go(page, '/inbox');
      await page.getByRole('button', { name: 'Go to Capture' }).waitFor();
    },
  },
  {
    id: 'capture-empty',
    route: '/capture',
    note: 'empty draft',
    async reach({ page }) {
      await go(page, '/capture');
      const note = page.getByLabel('Capture note');
      await note.waitFor();
      if ((await note.inputValue()) !== '')
        await page.getByRole('button', { name: 'Clear draft' }).click();
    },
  },
  {
    id: 'capture-video',
    route: '/capture',
    note: 'a video link in the note: what it is, "Attach", over Save',
    async reach({ page }) {
      await page
        .getByLabel('Capture note')
        .fill('Watch the grip: https://youtu.be/A11yFixture?t=90');
      await page.getByRole('button', { name: 'Attach', exact: true }).waitFor();
    },
  },
  {
    id: 'capture-draft',
    route: '/capture',
    note: 'one note typed',
    async reach({ page }) {
      await page.getByLabel('Capture note').fill('Half guard: underhook first, then the dogfight.');
    },
  },
  {
    id: 'capture-saved',
    route: '/capture',
    note: 'just saved: what to do next with the note, over an empty one',
    async reach({ page }) {
      await page.getByRole('button', { name: 'Save to inbox' }).click();
      const saved = page.getByRole('region', { name: 'Saved to inbox' });
      await saved.getByRole('button', { name: 'Structure now' }).waitFor();
    },
  },
  {
    id: 'inbox-one',
    route: '/inbox',
    note: 'a note to file: its text, "Structure with AI" and the two other ways',
    async reach({ page }) {
      await page.getByRole('button', { name: 'View in inbox' }).click();
      await page.getByRole('heading', { name: 'Inbox note', level: 1 }).waitFor();
      await page.getByText('Half guard: underhook first', { exact: false }).first().waitFor();
    },
  },
  {
    id: 'inbox-list',
    route: '/inbox',
    note: 'the list: a note, one the AI has read ("Ready to file"), the discarded ones unfolded',
    async reach({ page, fx }) {
      await idbWrite(page, 'inbox_items', { put: [proposedInboxItem(fx), discardedInboxItem()] });
      await go(page, '/inbox');
      await page.getByText('Ready to file').waitFor();
      await page.getByRole('button', { name: /^Discarded/ }).click();
      await page.getByRole('button', { name: /^Restore “a11y fixture/ }).waitFor();
    },
  },
  {
    id: 'inbox-discarded',
    route: '/inbox',
    note: 'a discarded note opened: its text, "Restore"',
    async reach({ page }) {
      await page.getByRole('button', { name: /^a11y fixture capture — discarded/ }).click();
      await page.getByRole('heading', { name: 'Discarded note', level: 1 }).waitFor();
      await page.getByRole('button', { name: 'Restore', exact: true }).waitFor();
    },
  },
  {
    id: 'inbox-accept',
    route: '/inbox',
    note: 'merge preview: two new cards, an add to a card, one of them left out',
    async reach({ page, fx }) {
      const item = proposedInboxItem(fx);
      await idbWrite(page, 'inbox_items', { put: [item] });
      await go(page, `/inbox?item=${item.id}`);
      const toggle = page.getByRole('switch', { name: 'Include A11y Fixture Escape' });
      await toggle.waitFor();
      await toggle.click();
      await page.getByRole('heading', { name: 'Left out', exact: true }).waitFor();
    },
  },
  {
    id: 'inbox-accept-reference',
    route: '/inbox',
    note: 'an append onto a reference page: its Details open by themselves, the Type hint',
    async reach({ page, fx }) {
      await idbWrite(page, 'techniques', { put: [referenceFixture(fx.technique)] });
      const item = referenceAppendItem(fx);
      await idbWrite(page, 'inbox_items', { put: [item] });
      await go(page, `/inbox?item=${item.id}`);
      await page.getByText('Not a review card. A type makes it one.').waitFor();
    },
  },
  {
    id: 'inbox-dedup-resolved',
    route: '/inbox',
    note: 'the dedup check: into its card, already there, kept apart, written twice',
    async reach({ page, fx }) {
      const item = dedupResolvedItem(fx);
      await idbWrite(page, 'inbox_items', { put: [item] });
      await go(page, `/inbox?item=${item.id}`);
      await page.getByRole('heading', { name: /^Already in “/ }).waitFor();
      await page.getByRole('heading', { name: /^Add to “/ }).waitFor();
    },
  },
  {
    id: 'inbox-dedup-question',
    route: '/inbox',
    note: 'the dedup check asks: the question, its side-by-side comparison, Apply waiting',
    async reach({ page, fx }) {
      const item = dedupQuestionItem(fx);
      await idbWrite(page, 'inbox_items', { put: [item] });
      await go(page, `/inbox?item=${item.id}`);
      await page.getByText('Answer 1 question to apply.').waitFor();
    },
  },
  {
    id: 'inbox-filed',
    route: '/inbox',
    note: 'applied: the ideas behind the new card, to tag it with, one of them taken',
    async reach({ page }) {
      const item = filedInboxItem();
      await idbWrite(page, 'inbox_items', { put: [item] });
      const concepts = (await idbRows(page, 'concepts'))
        .filter((c) => c.deleted_at == null)
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 2);
      assert(concepts.length === 2, 'the local deck has no two concepts');
      // No AI in the walk: two of the deck's own concepts answer.
      await page.route('**/api/ai/concepts', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            suggestions: concepts.map((c) => ({
              conceptId: c.id,
              confidence: 'high',
              reason: 'It is what makes the grip hold (a11y fixture).',
            })),
          }),
        }),
      );
      try {
        await go(page, `/inbox?item=${item.id}`);
        await page.getByRole('button', { name: 'Apply 1 change' }).click();
        await page.getByRole('heading', { name: 'Filed', level: 1 }).waitFor();
        await page
          .getByRole('button', { name: `Add ${concepts[0].name}`, exact: true })
          .first()
          .click();
      } finally {
        await page.unroute('**/api/ai/concepts');
      }
    },
  },
  {
    id: 'library-deck-check',
    route: '/library',
    note: '"Find duplicates": a repeat merged for you (Undo), a close pair asked, the AI out of reach',
    contrastExclude: SHEET_CONTRAST_EXCLUDE,
    async reach({ page, fx }) {
      const { position, techniques } = deckCheckFixtures(fx.technique, fx.position);
      await idbWrite(page, 'positions', { put: [position] });
      await idbWrite(page, 'techniques', { put: techniques });
      // Find duplicates merges a repeat only after a finished sync (owner decision
      // 2026-10-30), and this walk blocks /api: here the sync answers "nothing to do" — no op
      // acked, nothing pulled, the cursor kept — so the round finishes and the merged-for-you
      // state is the one scanned. Nothing reaches the local D1 (a page route beats the
      // context's abort).
      await page.route('**/api/sync', async (route) => {
        const sent = route.request().postDataJSON();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ results: [], changes: {}, conflicts: [], cursor: sent.cursor }),
        });
      });
      try {
        await go(page, '/library');
        await page.getByRole('button', { name: 'Find duplicates' }).click();
        await page.getByText('a11y fixture clinch” went into', { exact: false }).waitFor();
        // The fixture's close pair (the deck's own both-ends pair is asked too: no AI here).
        await page
          .getByRole('heading', { name: /^Are “(A11y Fixture Pummel|Pummel A11y Fixture) Sweep”/ })
          .waitFor();
      } finally {
        await page.unroute('**/api/sync');
      }
    },
  },
  {
    id: 'library-format-check',
    route: '/library',
    note: '"Check formatting": a card to tidy with its change shown, advice, read-only (no sync)',
    contrastExclude: SHEET_CONTRAST_EXCLUDE,
    async reach({ page, fx }) {
      const untidy = {
        ...fx.technique,
        id: 'a11y_format_fixture',
        name: 'A11y Format Fixture',
        notes_md: '- If he posts: frame\n- Come up on the elbow',
        updated_at: '2026-10-01T00:00:00.000Z',
      };
      delete untidy.updated_seq;
      await idbWrite(page, 'techniques', { put: [untidy] }); // idempotent
      await go(page, '/library');
      await page.getByRole('button', { name: 'Check formatting' }).click();
      const item = page.locator('.fc-items > li', { hasText: 'A11y Format Fixture' });
      await item.getByText('Show the change').click();
      await item.getByText('- **If he posts:** frame').waitFor();
    },
  },
  {
    id: 'library-format-how',
    route: '/library',
    note: '"Check formatting" with "How it works" unfolded: what a tidy and a fix do',
    contrastExclude: SHEET_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await page.getByRole('button', { name: 'How it works' }).click();
      await page.getByText('Every change has its Undo here', { exact: false }).waitFor();
    },
  },
  {
    id: 'library-format-fix',
    route: '/library',
    note: '"Check formatting" with AI: a card fixed (its change shown), a fix refused for a changed word, a card an Inbox capture goes into',
    contrastExclude: SHEET_CONTRAST_EXCLUDE,
    async reach({ page, fx }) {
      const base = { ...fx.technique, leads_to: null, updated_at: '2026-10-01T00:00:00.000Z' };
      delete base.updated_seq;
      // The capture's card sits in another position: a capture may go to any card of its
      // own (the Inbox's "Goes to"), which keeps those out of Fix all ("anyway").
      const elsewhere = base.position_id === 'standing' ? 'closed_guard' : 'standing';
      const fixed = {
        ...base,
        id: 'a11y_fix_fixture',
        name: 'A11y Fix Fixture',
        notes_md: '1. Grip the sleeve\n2. Pull him in',
      };
      const refused = {
        ...base,
        id: 'a11y_fix_words',
        name: 'A11y Fix Words',
        notes_md: '1. Frame the hip\n2. Shrimp out',
      };
      const waiting = {
        ...base,
        id: 'a11y_fix_inbox',
        name: 'A11y Fix Inbox',
        position_id: elsewhere,
        notes_md: '1. Post the hand\n2. Come up',
      };
      await idbWrite(page, 'techniques', { put: [fixed, refused, waiting] }); // idempotent
      const proposal = {
        targets: [
          {
            positionId: elsewhere,
            entries: [
              { action: 'append', techniqueId: waiting.id, name: waiting.name, notesMd: '- Hold' },
            ],
          },
        ],
        summary: 'An a11y capture.',
      };
      // The Inbox targets before this one leave captures for the fixture's position
      // ("Goes to" any of its cards): only this target's capture while it runs, the
      // others put back after it.
      const captures = await idbRows(page, 'inbox_items');
      await idbWrite(page, 'inbox_items', {
        clear: true,
        put: [
          {
            id: 'a11y_fix_capture',
            raw_text: 'a11y capture',
            source: 'typed',
            status: 'proposed',
            proposal_json: JSON.stringify(proposal),
            created_at: '2026-10-01T00:00:00.000Z',
            updated_at: '2026-10-01T00:00:00.000Z',
            deleted_at: null,
          },
        ],
      });
      // A fix writes only after a finished sync (as Find duplicates' merge):
      // the sync answers "nothing to do". No AI in the walk: the fix answers
      // with the card's own words as steps — one word changed for "A11y Fix
      // Words", which the sheet's word rule refuses. Page routes beat the
      // context's abort; nothing reaches the local D1.
      await page.route('**/api/sync', async (route) => {
        const sent = route.request().postDataJSON();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ results: [], changes: {}, conflicts: [], cursor: sent.cursor }),
        });
      });
      await page.route('**/api/ai/format', async (route) => {
        const sent = route.request().postDataJSON();
        const steps = String(sent.notesMd).replace(/^\d+\. /gmu, '- ');
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            notesMd: sent.name === refused.name ? steps.replace('Frame', 'Block') : steps,
          }),
        });
      });
      try {
        await go(page, '/library');
        await page.getByRole('button', { name: 'Check formatting' }).click();
        const itemOf = (name) => page.locator('.fc-items > li', { hasText: name });
        await itemOf(fixed.name).getByRole('button', { name: 'Fix with AI', exact: true }).click();
        await itemOf(fixed.name).getByText('Fixed with AI:', { exact: false }).waitFor();
        await itemOf(fixed.name).getByText('Show the change').click();
        await itemOf(refused.name)
          .getByRole('button', { name: 'Fix with AI', exact: true })
          .click();
        await itemOf(refused.name)
          .getByText("Not fixed: the AI's version changed a word", { exact: false })
          .waitFor();
        await itemOf(waiting.name)
          .getByText('A note in your Inbox goes into this card', { exact: false })
          .waitFor();
      } finally {
        await page.unroute('**/api/sync');
        await page.unroute('**/api/ai/format');
        await idbWrite(page, 'inbox_items', { clear: true, put: captures });
      }
    },
  },
  {
    id: 'graph',
    route: '/graph',
    note: 'the whole map, with nothing in hand',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await go(page, '/graph');
      // A fresh profile lands on Today's suggestion at Region (plan §4.3):
      // the scan wants the whole loaded map, one "Overview" away.
      await graphReady(page, 1);
      await page.getByRole('button', { name: 'Overview', exact: true }).click();
      await graphReady(page, 11); // every position on screen
    },
  },
  {
    id: 'graph-search',
    route: '/graph',
    note: 'the map search: what it found, listed, and the rest of the map dimmed',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await page.getByRole('searchbox', { name: 'Search the map' }).fill('guard');
      await page.locator('.g-find').getByText('on the map').waitFor();
    },
  },
  {
    id: 'graph-filters',
    route: '/graph',
    note: 'filter sheet open',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await page.getByRole('button', { name: 'Clear the search' }).click();
      await page.getByRole('button', { name: 'Filters', exact: true }).click();
      await page.getByRole('dialog', { name: 'Filters' }).waitFor();
    },
  },
  {
    id: 'graph-lists',
    route: '/graph',
    note: 'the eight lists: a sheet on a phone, the side panel with nothing in hand on a desktop',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await page.keyboard.press('Escape');
      await page.getByRole('dialog', { name: 'Filters' }).waitFor({ state: 'detached' });
      const lists = page.getByRole('button', { name: 'Lists', exact: true });
      if ((await lists.count()) > 0) await lists.click();
      await page.getByRole('tablist', { name: 'Lists' }).waitFor();
    },
  },
  {
    id: 'graph-position',
    route: '/graph',
    note: 'a position in hand: its card over the map (on a desktop the panel, its techniques named)',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page, fx }) {
      // A new hash alone is the same document: leave first.
      await go(page, '/');
      await go(page, `/graph#${encodeURIComponent(fx.position.id)}`);
      await graphReady(page, 1);
      await page.getByRole('group', { name: `Actions for ${fx.position.name}` }).waitFor();
    },
  },
  {
    id: 'graph-sheet',
    route: '/graph',
    note: 'technique sheet at the half detent (non-modal); the side panel on a desktop',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page, fx }) {
      const id = encodeURIComponent(fx.technique.id);
      await go(page, `/graph?t=${id}#${id}`);
      await graphReady(page, 1);
      // A phone opens the technique in the kit sheet; ≥ 1024 px, in the panel.
      await page.locator('.k-sheet, .g-panel').getByText(fx.technique.name).first().waitFor();
    },
  },
  {
    id: 'graph-tour',
    route: '/graph',
    note: 'a chain rehearsal from the open technique: its step card, asking',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await page.getByRole('button', { name: 'Rehearse from here' }).click();
      await page.locator('.g-tour-head').waitFor();
    },
  },
  {
    id: 'graph-tour-shown',
    route: '/graph',
    note: 'the same step revealed: its technique named, "Did you recall it?", the pacing',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await page.getByRole('button', { name: 'Reveal', exact: true }).click();
      await page.getByRole('group', { name: 'Did you recall it?' }).waitFor();
    },
  },
  {
    id: 'graph-position-menu',
    route: '/graph',
    note: "a position's long-press menu: focus, rehearse, arrange, notes",
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page, fx }) {
      // A new hash alone is the same document: leave, so the tour is gone.
      await go(page, '/');
      await go(page, `/graph#${encodeURIComponent(fx.position.id)}`);
      await graphReady(page, 1);
      await settle(page);
      await holdPosition(page, fx.position);
      await page.getByRole('group', { name: `${fx.position.name} actions` }).waitFor();
    },
  },
  {
    id: 'graph-focus',
    route: '/graph',
    note: 'focus mode on a position: the dimmed map, how far it reaches, "Path to…"',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page, fx }) {
      await page
        .getByRole('group', { name: `${fx.position.name} actions` })
        .getByRole('button', { name: 'Focus', exact: true })
        .click();
      await page.getByRole('radiogroup', { name: 'Show what is within' }).waitFor();
    },
  },
  {
    id: 'graph-path',
    route: '/graph',
    note: 'a path from that position to another: its length and "Rehearse"',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page, fx }) {
      await page.getByRole('button', { name: 'Path to…' }).click();
      await page.getByText('Tap where you want to get to').waitFor();
      await settle(page);
      // Not every position has a way there: the first that has one.
      const shown = page.getByRole('button', { name: 'Close the path' });
      for (const at of await stationPoints(page, fx.position.name)) {
        await page.mouse.click(at.x, at.y);
        await sleep(400);
        if ((await shown.count()) > 0) break;
      }
      await page.getByRole('button', { name: 'Rehearse', exact: true }).waitFor();
    },
  },
  {
    id: 'graph-tools',
    route: '/graph',
    note: 'the map tools in their four groups: a sheet on a phone, under their button on a desktop',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await go(page, '/');
      await go(page, '/graph');
      await graphReady(page, 1);
      await openTools(page);
    },
  },
  {
    id: 'graph-lens',
    route: '/graph',
    note: 'the mastery lens and its legend',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await page.getByRole('button', { name: 'Mastery lens' }).click();
      await page.locator('.g-legend').waitFor();
    },
  },
  {
    id: 'graph-arrange',
    route: '/graph',
    note: 'arranging by hand: what to do, and Done',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await page.getByRole('button', { name: 'Close the mastery lens' }).click();
      await openTools(page);
      await page.getByRole('button', { name: 'Arrange positions' }).last().click();
      await page.getByRole('button', { name: 'Done', exact: true }).waitFor();
    },
  },
  {
    id: 'graph-recall',
    route: '/graph',
    note: 'recall mode: an open position with its technique names hidden',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page, fx }) {
      await go(page, '/');
      await go(page, `/graph#${encodeURIComponent(fx.position.id)}`);
      await graphReady(page, 1);
      await openTools(page);
      await page.getByRole('button', { name: 'Recall mode' }).click();
      await page
        .getByRole('button', { name: `Hidden technique in ${fx.position.name}` })
        .first()
        .waitFor();
    },
  },
  {
    id: 'graph-recall-card',
    route: '/graph',
    note: 'recall mode: the card of a hidden technique, before Reveal',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page, fx }) {
      await page
        .locator('.react-flow__node-technique')
        .getByRole('button', { name: `Hidden technique in ${fx.position.name}` })
        .first()
        .click();
      await page.locator('.g-recall-card').waitFor();
    },
  },
  {
    id: 'graph-recall-answer',
    route: '/graph',
    note: 'the same card revealed: the name, "Got it" / "Missed", what each does to the schedule',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await page.locator('.g-recall-card').getByRole('button', { name: 'Reveal' }).click();
      await page
        .locator('.g-recall-card')
        .getByRole('button', { name: /^Got it/ })
        .waitFor();
    },
  },
  {
    id: 'graph-quiz',
    route: '/graph',
    note: 'fill in the map: the first question',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await go(page, '/');
      await go(page, '/graph');
      await graphReady(page, 1);
      await openTools(page);
      await page.getByRole('button', { name: 'Fill in the map' }).click();
      await page.locator('.g-quiz').getByText('Where does').waitFor();
    },
  },
  {
    id: 'graph-quiz-answer',
    route: '/graph',
    note: 'the same question answered: right or not, where it leads, "Next"',
    contrastExclude: GRAPH_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await settle(page);
      const [answer] = await stationPoints(page);
      assert(answer !== undefined, 'the quiz shows no position to tap');
      await page.mouse.click(answer.x, answer.y);
      await page.locator('.g-quiz').getByRole('button', { name: 'Next', exact: true }).waitFor();
    },
  },
  {
    id: 'offmat-week',
    route: '/offmat',
    note: 'Off the mat, Week: the next session first, belt, strip, a competition note, a done session with its log open, weigh-in',
    async reach({ page }) {
      await idbWrite(page, 'offmat_entries', { clear: true, put: offmatRows() });
      await go(page, '/offmat');
      const card = page.getByRole('button', { name: /^4×4 run #1/ });
      await card.waitFor();
      if ((await card.getAttribute('aria-expanded')) !== 'true') await card.click();
      await page.locator('#om-log-run1').waitFor();
    },
  },
  {
    id: 'offmat-why',
    route: '/offmat',
    note: '"Why this exercise" (a modal sheet over the scrolled week)',
    contrastExclude: SHEET_CONTRAST_EXCLUDE,
    async reach({ page }) {
      const run = page.locator('#om-sess-run1');
      await run.getByRole('button', { name: 'The session', exact: true }).click();
      await run.getByRole('button', { name: 'Why this exercise' }).click();
      await page.getByRole('dialog').waitFor();
    },
  },
  {
    id: 'offmat-settings',
    route: '/offmat',
    note: 'the settings sheet: club sessions, sparring, max HR, sound',
    async reach({ page }) {
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      await page.getByRole('button', { name: 'Off-the-mat settings' }).click();
      await page.getByRole('radiogroup', { name: 'Day of club session 1' }).waitFor();
    },
  },
  {
    id: 'offmat-timer',
    route: '/offmat/timer',
    note: 'the Timer view, running: the bar of a session, ring, controls',
    async reach({ page }) {
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      await page.getByRole('radio', { name: 'Timer', exact: true }).click();
      await page.getByRole('button', { name: 'Start', exact: true }).click();
      await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
    },
  },
  {
    id: 'offmat-timer-done',
    route: '/offmat/timer',
    note: 'the finished board: the total time and "Log to my week", the programmes under it',
    async reach({ page }) {
      const log = page.getByRole('button', { name: 'Log to my week' });
      for (let i = 0; i < 20 && (await log.count()) === 0; i += 1) {
        await page.getByRole('button', { name: 'Next step' }).click();
      }
      await log.waitFor();
    },
  },
  {
    id: 'offmat-progress',
    route: '/offmat/progress',
    note: 'Progress: tiles, two weekly charts (one focus stop each), indicators, the table',
    async reach({ page }) {
      await page.getByRole('button', { name: /^Back to my week/ }).click();
      await page.getByRole('radio', { name: 'Progress', exact: true }).click();
      await page.getByRole('heading', { name: 'Progress', exact: true }).waitFor();
    },
  },
  {
    id: 'offmat-compete',
    route: '/offmat/compete',
    note: 'Compete at D-10: countdown, track, this week, checklist, game plan, what to look up folded',
    async reach({ page }) {
      await page.getByRole('radio', { name: 'Compete', exact: true }).click();
      await page.getByRole('heading', { name: 'Checklist', exact: true }).waitFor();
    },
  },
  {
    id: 'offmat-compete-open',
    route: '/offmat/compete',
    note: 'what there is to look up, all unfolded: phases, routine, margins, weigh-in rules, rhythm',
    async reach({ page }) {
      for (const name of [
        'Your off-mat work until then',
        'D-Day routine',
        'Weight by federation',
        'Weigh-in rules',
        'Competition rhythm',
      ]) {
        await page.getByRole('button', { name, exact: true }).click();
      }
      await page.locator('#om-calc-weight').waitFor();
    },
  },
  {
    id: 'offmat-compete-form',
    route: '/offmat/compete',
    note: 'the competition form (Edit): name, date, the event as radio cards',
    async reach({ page }) {
      await page.getByRole('button', { name: 'Edit', exact: true }).click();
      await page.getByRole('heading', { name: 'Edit the competition' }).waitFor();
    },
  },
  // Rules (SPEC §7 "Rules"): the Off the mat rows above hold an IBJJF gi
  // competition at D+10 and a profile with no belt yet.
  {
    id: 'rules-hub-ask',
    route: '/rules',
    note: 'Rules hub, no division yet: the belt picked there, a technique and its three verdicts',
    async reach({ page }) {
      await idbWrite(page, 'rule_review_log', { clear: true });
      await go(page, '/rules');
      await page.getByRole('button', { name: 'Set your division' }).waitFor();
      await page.getByRole('button', { name: 'Knee reaping', exact: true }).click();
      await page.locator('.ru-cani__name').waitFor();
    },
  },
  {
    id: 'rules-hub',
    route: '/rules',
    note: 'Rules hub: Can I…? with every technique unfolded, the drill, the next competition, hard calls, rulebooks',
    async reach({ page }) {
      await page.getByRole('button', { name: 'Set your division' }).click();
      await page.getByRole('dialog').getByLabel('Belt', { exact: true }).selectOption('blue');
      await page.getByRole('dialog').getByLabel('Year of birth', { exact: true }).fill('1993');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByRole('button', { name: 'Change your division' }).waitFor();
      // The field's cross, not fill(''): the page is inert until the sheet has closed.
      await page.getByRole('button', { name: 'Clear the search' }).click();
      await page.getByRole('button', { name: /^All \d+ techniques$/ }).click();
    },
  },
  {
    id: 'rules-division-sheet',
    route: '/rules',
    note: 'the division sheet (Change): belt, year of birth',
    contrastExclude: SHEET_CONTRAST_EXCLUDE,
    async reach({ page }) {
      await page.getByRole('button', { name: 'Change your division' }).click();
      await page.getByRole('dialog').waitFor();
    },
  },
  {
    id: 'rules-federation',
    route: '/rules/ibjjf',
    note: 'a rulebook (IBJJF): For you, Scoring, Legal, Penalties, Match, sources',
    async reach({ page }) {
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      await go(page, '/rules/ibjjf');
      await page.getByRole('heading', { name: 'For you', exact: true }).waitFor();
    },
  },
  {
    id: 'rules-compare',
    route: '/rules/compare',
    note: 'the three federations side by side, differences marked in words',
    async reach({ page }) {
      await go(page, '/rules/compare');
      await page.getByRole('heading', { name: 'Compare', exact: true }).waitFor();
    },
  },
  {
    id: 'rules-topic',
    route: '/rules/topic/reaping',
    note: 'knee reaping explained: the test, the tangles, your division, Check yourself',
    async reach({ page }) {
      await go(page, '/rules/topic/reaping');
      await page.getByRole('heading', { name: 'Check yourself', exact: true }).waitFor();
    },
  },
  {
    id: 'rules-drill',
    route: '/rules/drill',
    note: 'the drill before a session: focus, new per session, the counts, Start',
    async reach({ page }) {
      await go(page, '/rules/drill');
      await page.getByRole('button', { name: /^Start · / }).waitFor();
    },
  },
  {
    id: 'rules-drill-question',
    route: '/rules/drill',
    note: 'a question: context, prompt, options (retrieval first)',
    async reach({ page }) {
      await page.getByRole('button', { name: /^Start · / }).click();
      await page.getByText(/^Question 1 of \d+$/).waitFor();
    },
  },
  {
    id: 'rules-drill-feedback',
    route: '/rules/drill',
    note: 'answered: right or wrong, the right answer marked, why, the source, Next',
    async reach({ page }) {
      await answerRuleQuestion(page);
      await page.locator('.ru-q__feedback').waitFor();
    },
  },
  {
    id: 'rules-drill-summary',
    route: '/rules/drill',
    note: 'the session summary: right count, the misses with their pages',
    async reach({ page }) {
      const done = page.getByRole('heading', { name: 'Session done', exact: true });
      for (let i = 0; i < 25 && (await done.count()) === 0; i += 1) {
        await page.getByRole('button', { name: /^(Next|Finish)/ }).click();
        if ((await done.count()) > 0) break;
        await answerRuleQuestion(page);
      }
      await done.waitFor();
    },
  },
  {
    id: 'today-rules',
    route: '/',
    note: 'Today with its ways to the Rules (the D+10 IBJJF gi competition) and the Inbox',
    async reach({ page }) {
      await go(page, '/');
      await page.getByRole('link', { name: /the IBJJF rules$/ }).waitFor();
      await page.getByRole('link', { name: /notes? to file$/ }).waitFor();
    },
  },
  {
    id: 'lock-screen',
    route: 'onboarding',
    note: 'logged out: the password form',
    async reach({ page }) {
      await go(page, '/settings');
      await page.getByRole('button', { name: 'Log out on this device' }).click();
      await page.getByRole('button', { name: 'Tap again to log out' }).click();
      await page.getByRole('button', { name: 'Unlock' }).waitFor();
    },
  },
  {
    id: 'onboarding-token',
    route: 'onboarding',
    note: 'Forgot password? → Access token + new password form',
    async reach({ page }) {
      await page.getByRole('button', { name: /Forgot password/ }).click();
      await page.getByLabel('Access token', { exact: true }).waitFor();
    },
  },
];

/** The smoke's touch phone, and the desktop the rail and the two-pane layouts appear on. */
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const DESKTOP = { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false };

const THEMES = [
  {
    name: 'light',
    colorScheme: 'light',
    pick: 'System',
    expect: 'light',
    how: 'OS light, theme System',
    device: PHONE,
  },
  {
    name: 'dark',
    colorScheme: 'light',
    pick: 'Dark',
    expect: 'dark',
    how: 'OS light, theme forced Dark',
    device: PHONE,
  },
  {
    name: 'os-dark',
    colorScheme: 'dark',
    pick: 'System',
    expect: 'dark',
    how: 'OS dark, theme System',
    device: PHONE,
  },
  {
    name: 'light-forced',
    colorScheme: 'dark',
    pick: 'Light',
    expect: 'light',
    how: 'OS dark, theme forced Light',
    device: PHONE,
  },
  {
    name: 'desktop-light',
    colorScheme: 'light',
    pick: 'System',
    expect: 'light',
    how: '1280 × 800 desktop, OS light, theme System',
    device: DESKTOP,
  },
  {
    name: 'desktop-dark',
    colorScheme: 'light',
    pick: 'Dark',
    expect: 'dark',
    how: '1280 × 800 desktop, OS light, theme forced Dark',
    device: DESKTOP,
  },
];

for (const name of ONLY_PASSES ?? []) {
  assert(
    THEMES.some((t) => t.name === name),
    `--passes: no pass is named ${name} (${THEMES.map((t) => t.name).join(', ')})`,
  );
}
const PASSES = THEMES.filter((t) => ONLY_PASSES === null || ONLY_PASSES.includes(t.name));

// ─── Report ──────────────────────────────────────────────────────────────────

const pad = (s, n) => (s.length >= n ? s : s + ' '.repeat(n - s.length));

function countBy(list, key) {
  const out = {};
  for (const item of list) out[item[key] ?? 'none'] = (out[item[key] ?? 'none'] ?? 0) + 1;
  return out;
}

function printScan(scan) {
  const impacts = countBy(scan.violations, 'impact');
  const imp = ['crit', 'ser', 'mod', 'min']
    .map((k, i) => `${k} ${impacts[['critical', 'serious', 'moderate', 'minor'][i]] ?? 0}`)
    .join(' ');
  console.log(
    `   ${pad(scan.target, 22)} blocking ${scan.blocking.length} · violations ${scan.violations.length} [${imp}] · allowed ${scan.allowed.length} · incomplete ${scan.incomplete.length} · h1 ${scan.structure.h1.length} · main ${scan.structure.main.length}`,
  );
  for (const v of scan.blocking) {
    console.log(`     BLOCK ${v.id} (${v.impact}) — ${v.help}`);
    console.log(`           ${v.helpUrl}`);
    for (const n of v.nodes) {
      console.log(`           ${n.target.join(' ')}`);
      if (n.summary) console.log(`             ${n.summary}`);
    }
  }
  for (const v of scan.allowed) {
    console.log(`     allow ${v.id} (${v.impact}) ×${v.nodes.length} — ${v.reason}`);
  }
  for (const v of scan.warnings) {
    console.log(`     warn  ${v.id} (${v.impact}) ×${v.nodes.length} — ${v.help}`);
  }
  const inc = countBy(scan.incomplete, 'id');
  const incLine = Object.entries(inc)
    .map(([id]) => {
      const n = scan.incomplete.find((v) => v.id === id)?.nodes.length ?? 0;
      return `${id}×${n}`;
    })
    .join(', ');
  if (incLine !== '') console.log(`     incomplete: ${incLine}`);
}

// ─── Main ────────────────────────────────────────────────────────────────────

const token = readAuthToken();
assert(
  existsSync(join(ROOT, 'dist', 'client', 'index.html')),
  'dist/client/index.html missing — run `npm run build` (or `npm run smoke`) first',
);

console.log(
  `MatMind a11y — axe-core ${AXE_VERSION}, ${STRICT ? 'strict (exit 1 on blocking)' : 'report-only (exit 0)'}`,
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
const scans = [];

try {
  let passwordSet = await waitForServer(BASE);
  console.log('   wrangler dev is up');
  browser = await chromium.launch({ executablePath: findChromium(), headless: true });

  for (const theme of PASSES) {
    console.log(`\n── ${theme.name} (${theme.how}) ──`);
    const context = await browser.newContext({
      ...theme.device,
      ...(SHOTS === null ? {} : { deviceScaleFactor: 2 }),
      colorScheme: theme.colorScheme,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.on('console', (msg) => {
      consoleTail.push(`[${theme.name}] [${msg.type()}] ${msg.text()}`);
      if (consoleTail.length > 60) consoleTail.shift();
    });

    // Login + bootstrap with the API reachable, then cut it off (header).
    if (theme === PASSES[0]) {
      await loginViaUi(page, { base: BASE, token, password: PASSWORD, passwordSet });
      passwordSet = true;
    } else {
      await go(page, '/');
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
      await page.getByRole('button', { name: 'Unlock' }).click();
      await todayHero(page).waitFor({ state: 'visible', timeout: 60_000 });
    }
    await sleep(2_000); // the app-start sync round
    await context.route('**/api/**', (route) => route.abort());
    const fx = await pickFixtures(page);
    // This week's theme (SPEC §7 "Weekly theme"): the fixture's position, so
    // the Review fixtures (clones in it) are theme cards. Straight into the
    // mirror: the API is blocked from here on.
    await idbWrite(page, 'weekly_themes', {
      clear: true,
      put: [await themeRowForThisWeek(page, [fx.position.id])],
    });

    // The theme, driven from Settings (§3.1: the forced path, not only the OS).
    await go(page, '/settings');
    await page
      .getByRole('radiogroup', { name: 'Theme' })
      .getByRole('radio', { name: theme.pick, exact: true })
      .click();

    const run = { theme: theme.name };
    for (const target of TARGETS) {
      await target.reach({ page, fx, run });
      await settle(page);
      const shown = await resolvedTheme(page);
      assert(
        shown === theme.expect,
        `${target.id}: expected the ${theme.expect} theme, got ${shown}`,
      );
      if (SHOTS !== null) await shoot(page, theme.name, target.id);
      const res = await runAxe(page, { contrastExclude: target.contrastExclude ?? [] });
      const found = await structure(page);
      const blocking = structureFindings(found);
      const allowed = [];
      const warnings = [];
      for (const v of res.violations) {
        const gated = BLOCKING_IMPACTS.has(v.impact) || MUST_PASS.has(v.id);
        const entry = MUST_PASS.has(v.id) ? null : allowedBy(target, v);
        if (entry !== null) {
          entry.used = (entry.used ?? 0) + 1;
          allowed.push({ ...v, reason: entry.reason });
        } else if (gated) blocking.push(v);
        else warnings.push(v);
      }
      const scan = {
        theme: theme.name,
        target: target.id,
        route: target.route,
        note: target.note,
        structure: found,
        blocking,
        allowed,
        warnings,
        violations: res.violations,
        incomplete: res.incomplete,
      };
      scans.push(scan);
      printScan(scan);
    }
    if (run.dueLabel) console.log(`   (Today: ${run.dueLabel})`);
    await context.close();
  }

  const blockingTotal = scans.reduce((n, s) => n + s.blocking.length, 0);
  const warnTotal = scans.reduce((n, s) => n + s.warnings.length, 0);
  const allowedTotal = scans.reduce((n, s) => n + s.allowed.length, 0);
  console.log(
    `\na11y: ${TARGETS.length} targets × ${PASSES.length} passes = ${scans.length} scans; blocking ${blockingTotal}, allowed ${allowedTotal}, warnings ${warnTotal}`,
  );
  for (const entry of ALLOWLIST) {
    if (!entry.used)
      console.log(`   unused allowlist entry: ${entry.route} ${entry.ruleId} — delete it?`);
  }
  writeFileSync(
    LAST_RUN,
    `${JSON.stringify({ axe: AXE_VERSION, strict: STRICT, at: new Date().toISOString(), scans }, null, 2)}\n`,
  );
  console.log(`   full results: ${LAST_RUN}`);
  if (STRICT && blockingTotal > 0) {
    console.error(`\na11y FAILED: ${blockingTotal} blocking finding(s)`);
    exitCode = 1;
  }
} catch (err) {
  exitCode = 1;
  console.error(`\na11y harness FAILED: ${err instanceof Error ? err.message : String(err)}`);
  await dumpFailure({ browser, consoleTail, log: wrangler.log(), shotPath: FAILURE_SHOT });
} finally {
  if (browser) await browser.close().catch(() => undefined);
  await wrangler.stop();
}

process.exit(exitCode);
