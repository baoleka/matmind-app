#!/usr/bin/env node
/**
 * Graph perf harness (Phase 5 spec §2; plan §7 frame budgets as amended by D9,
 * the bundle budget as re-based by the owner decision of 2026-09-28) — two
 * modes over two artefacts, never one (D16):
 *
 * `--bundle-only` (after a PLAIN production `vite build`, no VITE_SMOKE —
 *   `npm run graph:perf:bundle`): reads dist/client and gates the graph LOAD
 *   PATH = `GraphScreen-*.js` + `xyflow-*.js`, minified and uncompressed,
 *   against `LOAD_PATH_BUDGET_BYTES` (scripts/perf/budgets.mjs: the size
 *   measured at the decision's sha + 3 %, rounded up to 5 KiB), and each
 *   chunk off that path against its own cap (`FALLBACK_CAPS`: `dagre`, the
 *   main-thread fallback, and `skeleton.worker`). It prints gzip / brotli, the
 *   lazy graph chunks (`REPORTED`: sizes shown, never budgeted), the
 *   GraphScreen css and the workbox precache (and its delta against the
 *   previous run). Three more checks run on this same artefact: the dev hook
 *   (no `__matmindDb` in any production chunk), dead code (no MiniMap /
 *   Background / Controls / NodeResizeControl class name in `xyflow-*.js` —
 *   vite.config.ts `xyflowTreeShaking()`) and the lazy boundary (no reported
 *   or fallback chunk reachable through `GraphScreen`'s static imports, or it
 *   would be on the load path uncounted). Writes the `bundle` block of
 *   scripts/perf/last-run.json.
 *
 * `--runtime` (after a `VITE_SMOKE=1 vite build` — `npm run graph:perf`, which
 *   rebuilds dist/client for production once this mode exits, SPEC §13):
 *   against `wrangler dev` on :8787 and the newest playwright chromium, logs
 *   in, writes the 300-node synthetic graph (scripts/perf/synthetic.mjs)
 *   straight into the Dexie mirrors through `window.__matmindDb` (no outbox),
 *   opens the map so the dagre skeleton lays out 40 positions, then runs the
 *   §2.5 scenarios at 4× CPU throttle — S1 pan, S2 zoom through both tier
 *   boundaries (in and out, twice), S3 expand, S4 tap-to-sheet (a real
 *   click, for INP), S5 auto-arrange, S6 filter. Frames are in-page rAF
 *   deltas, INP an `event` PerformanceObserver, and the counters CDP
 *   `Performance.getMetrics` deltas. It never re-measures the bundle: it
 *   reads the block `--bundle-only` wrote, and evaluates its verdicts with
 *   its own.
 *
 * Output (§2.8): one table row per scenario, then the bundle block; the
 * whole run in scripts/perf/last-run.json (gitignored). Any breached budget
 * exits non-zero (scripts/perf/verdict.mjs). The code is 2 when bundle size
 * budgets (the load path, a fallback cap) are the only failures, and 1 for
 * anything else, so a size breach cannot hide a runtime regression. A run
 * that throws dumps scripts/perf-failure.png (gitignored), the console tail
 * and the wrangler log tail.
 *
 * Honesty note (R14): 4× CPU throttling in headless desktop chromium is a
 * PROXY for a Pixel-6-class phone, not parity (no GPU, thermal or compositor
 * parity). It is a regression gate; the real phone stays in the device
 * checklist.
 *
 * Baseline (spec §2.6): S1 / S2 / S4 have absolute budgets; S3 / S5 / S6 are
 * gated against the `baseline` block of last-run.json instead
 * (scripts/perf/verdict.mjs `regressionChecks`, with its tolerances). The
 * first run has none, so it only reports them, and it becomes the baseline if
 * every check but the bundle size budgets passed. The baseline is sticky: a
 * later passing run replaces it only when it came from another chromium
 * revision or throttle rate (then it only reports, too), or when asked —
 * `GRAPH_PERF_REBASELINE=1 npm run graph:perf` (or `npm run graph:perf --
 * --rebaseline`, which scripts/graph-perf.sh passes on), after an
 * accepted change. `--bundle-only` carries the block over when it rewrites
 * the file.
 *
 * Once the map is ready, `/api/*` is BLOCKED (CDP `Network.setBlockedURLs`):
 * S5's auto-arrange is a user-initiated layout write the app pushes (Phase 5
 * D4), and a blocked push fails like a dead network, so it stays in this
 * throwaway profile's outbox instead of reaching the local D1. Only the API:
 * with no service worker here, the lazy chunks the scenarios open (the
 * technique sheet) still have to load.
 */
/* global window, document, performance, requestAnimationFrame, PerformanceObserver */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import {
  ROOT,
  assert,
  assertLocalD1Migrated,
  dumpFailure,
  fail,
  findChromium,
  loginViaUi,
  portInUse,
  readAuthToken,
  sleep,
  startWrangler,
  step,
  waitFor,
  waitForServer,
  within,
} from './lib/harness.mjs';
import {
  DECISION,
  FALLBACK_CAPS,
  LOAD_PATH_BUDGET_BYTES,
  LOAD_PATH_CHUNKS,
  REPORTED,
} from './perf/budgets.mjs';
import { PERF_SEARCH_TERM, buildSyntheticGraph } from './perf/synthetic.mjs';
import {
  BASELINE_GATED,
  EXIT_BUNDLE_BUDGET_ONLY,
  baselineStatus,
  exitCodeFor,
  inpPasses,
  nextBaseline,
  regressionChecks,
} from './perf/verdict.mjs';

const PORT = 8787;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'smoke-password-1'; // the smoke's, so neither run resets the other's
const LAST_RUN = join(ROOT, 'scripts', 'perf', 'last-run.json');
const FAILURE_SHOT = join(ROOT, 'scripts', 'perf-failure.png');
const DIST = join(ROOT, 'dist', 'client');
const ASSETS = join(DIST, 'assets');
const THROTTLE = 4;
/** Re-baseline S3 / S5 / S6 from this run (see Baseline in the header). */
const REBASELINE =
  process.argv.includes('--rebaseline') || process.env.GRAPH_PERF_REBASELINE === '1';
/** The headless compositor's vsync interval (60 Hz). */
const VSYNC_MS = 1000 / 60;
/** 2 × vsync (D9): a frame over this missed two vsyncs or more. */
const DROP_MS = 33.4;
/**
 * How many times S2 wheels in past Detail and back out past Map. One cycle
 * recorded about 70 frames, so a single dropped frame moved its ratio by
 * about 1.4 % against the 5 % budget (2.8–4.5 % over runs at 46d3c9c); two
 * cycles record about twice the frames and halve that step.
 */
const S2_WHEEL_CYCLES = 2;

/**
 * Plan §7 amended per D9 (median ≤ 17.0 ms + p95 + dropped-frame ratio). The
 * bundle budgets live in scripts/perf/budgets.mjs (owner decision 2026-09-28).
 */
const BUDGETS = {
  medianFrameMs: 17.0,
  p95FrameMs: 33.4,
  dropRatio: 0.05,
  inpMs: 200,
};

/**
 * A chunk's static imports — `import … from "./x.js"`, `import "./x.js"`,
 * `export … from "./x.js"` — never a dynamic `import("./x.js")`.
 */
const STATIC_IMPORT =
  /\b(?:import|export)\s*(?:[\w$*{}\s,]+?\s*from\s*)?["']\.\/([\w.-]+\.js)["']/g;

/**
 * Class names of the React Flow components MatMind never renders (MiniMap, Background,
 * Controls, NodeResizeControl). vite.config.ts `xyflowTreeShaking()` lets Rollup drop them; one
 * of these in the `xyflow` chunk means that code is shipping again.
 */
const XYFLOW_DEAD_CODE = /react-flow__(?:minimap|background|resize-control|controls)/g;

// ─── Small utilities ─────────────────────────────────────────────────────────

function gitSha() {
  const run = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  const sha = run(['rev-parse', '--short', 'HEAD']);
  return run(['status', '--porcelain']) === '' ? sha : `${sha}-dirty`;
}

function readLastRun() {
  if (!existsSync(LAST_RUN)) return null;
  try {
    return JSON.parse(readFileSync(LAST_RUN, 'utf8'));
  } catch {
    return null;
  }
}

function writeLastRun(data) {
  writeFileSync(LAST_RUN, `${JSON.stringify(data, null, 2)}\n`);
}

const kib = (bytes) => `${(bytes / 1024).toFixed(2)} KiB`;
const round = (n, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;

function quantile(sorted, q) {
  if (sorted.length === 0) return null;
  const rank = Math.ceil(q * sorted.length) - 1; // nearest rank
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))];
}

/**
 * rAF fires on vsync, so a delta is a whole number of 60 Hz intervals plus
 * ±0.2 ms of timer jitter (chromium coarsens the page clock to 100 µs without
 * cross-origin isolation). The budgets sit exactly on 1× and 2× vsync
 * (median ≤ 17.0, p95 ≤ 33.4, a drop is > 33.4), so a raw 33.5 — one missed
 * vsync plus jitter — would flip p95 and the drop ratio at random: D9's
 * rounding wobble again, at 2× vsync. The budgets therefore see each sample
 * snapped to its whole vsync count; the raw deltas (0.1 ms) stay in the
 * histogram in last-run.json.
 */
function frameStats(raw) {
  const frames = raw.map((ms) => Math.max(1, Math.round(ms / VSYNC_MS)) * VSYNC_MS);
  const sorted = [...frames].sort((a, b) => a - b);
  const drops = frames.filter((ms) => ms > DROP_MS).length;
  const histogram = {};
  for (const ms of raw.map((d) => (Math.round(d * 10) / 10).toFixed(1)).sort((a, b) => a - b)) {
    histogram[ms] = (histogram[ms] ?? 0) + 1;
  }
  return {
    frames: frames.length,
    medianMs: quantile(sorted, 0.5),
    p95Ms: quantile(sorted, 0.95),
    dropRatio: frames.length === 0 ? null : drops / frames.length,
    histogram,
  };
}

/** INP = the worst interaction (its longest event); p98 over interactions. */
function inpStats(entries) {
  const byInteraction = new Map();
  for (const e of entries) {
    byInteraction.set(
      e.interactionId,
      Math.max(byInteraction.get(e.interactionId) ?? 0, e.duration),
    );
  }
  const sorted = [...byInteraction.values()].sort((a, b) => a - b);
  return {
    interactions: sorted.length,
    inpMs: sorted.length === 0 ? null : sorted[sorted.length - 1],
    p98Ms: quantile(sorted, 0.98),
  };
}

// ─── --bundle-only ───────────────────────────────────────────────────────────

function measureBundle() {
  assert(existsSync(ASSETS), 'dist/client/assets missing — run `npm run graph:perf:bundle`');
  const files = readdirSync(ASSETS);
  const size = (file) => statSync(join(ASSETS, file)).size;
  const one = (pattern, label) => {
    const hits = files.filter((file) => pattern.test(file));
    assert(hits.length === 1, `expected exactly one ${label}, found ${hits.length}: ${hits}`);
    return hits[0];
  };
  const escape = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** `<name>-<hash>.js`, minified, plus each compression as it is served. */
  const jsChunk = (name) => {
    const file = one(new RegExp(`^${escape(name)}-[\\w-]+\\.js$`), `${name}-*.js`);
    const code = readFileSync(join(ASSETS, file));
    return {
      file,
      bytes: code.length,
      gzip: gzipSync(code).length,
      brotli: brotliCompressSync(code).length,
    };
  };
  const sum = (list, key) => list.reduce((total, c) => total + c[key], 0);

  // The gated load path (owner decision 2026-09-28, scripts/perf/budgets.mjs).
  const chunks = Object.fromEntries(LOAD_PATH_CHUNKS.map((name) => [name, jsChunk(name)]));
  const path = Object.values(chunks);
  const total = sum(path, 'bytes');
  const loadPath = {
    chunks,
    bytes: total,
    // Each chunk compressed on its own, as it is served.
    gzip: sum(path, 'gzip'),
    brotli: sum(path, 'brotli'),
    budgetBytes: LOAD_PATH_BUDGET_BYTES,
    decision: { date: DECISION.date, sha: DECISION.sha, measuredBytes: DECISION.measuredBytes },
    ok: total <= LOAD_PATH_BUDGET_BYTES,
  };

  // Off the load path, each chunk gated by its own cap.
  const fallback = Object.entries(FALLBACK_CAPS).map(([name, capBytes]) => {
    const chunk = jsChunk(name);
    return { name, ...chunk, capBytes, ok: chunk.bytes <= capBytes };
  });

  // The lazy graph chunks: sizes printed, never budgeted.
  const reported = REPORTED.map(({ chunk, loads }) => ({ name: chunk, loads, ...jsChunk(chunk) }));

  // Lazy boundary: what GraphScreen reaches through static imports is fetched with the map,
  // so a reported or fallback chunk found there would be on the load path, uncounted.
  const reachable = new Set([chunks.GraphScreen.file]);
  const queue = [chunks.GraphScreen.file];
  while (queue.length > 0) {
    const file = queue.pop();
    for (const [, dep] of readFileSync(join(ASSETS, file), 'utf8').matchAll(STATIC_IMPORT)) {
      if (!reachable.has(dep) && files.includes(dep)) {
        reachable.add(dep);
        queue.push(dep);
      }
    }
  }
  const mustStayLazy = [...reported, ...fallback].map((c) => c.file);
  const staticallyReached = mustStayLazy.filter((file) => reachable.has(file));
  // Everything else fetched with the map: the shared chunks SPEC §13 leaves out of the
  // budget. Listed with their sizes, so graph code that leaves `GraphScreen` for one of
  // them (shared/graph.ts did at b4d42ac) shows up next to the gated numbers.
  const shared = [...reachable]
    .filter((file) => file !== chunks.GraphScreen.file && file !== chunks.xyflow.file)
    .map((file) => ({ file, bytes: size(file) }))
    .sort((a, b) => b.bytes - a.bytes || (a.file < b.file ? -1 : 1));
  const lazyBoundary = {
    reachable: reachable.size,
    shared,
    files: staticallyReached,
    ok: staticallyReached.length === 0 && reachable.has(chunks.xyflow.file),
  };

  const css = one(/^GraphScreen-[\w-]+\.css$/, 'GraphScreen-*.css');

  // Workbox precache: the manifest precacheAndRoute() carries in sw.js.
  // `bytes` = every entry on disk; `globBytes` = the glob-matched files only
  // (js/css/html/woff2), which is what the vite-plugin-pwa build log prints
  // and SPEC §13 quotes — it leaves out the icons and the web manifest.
  const sw = readFileSync(join(DIST, 'sw.js'), 'utf8');
  const entry = /\{url:"([^"]+)",revision:(?:"[^"]*"|null),integrity:"[^"]+"\}/g;
  const urls = [...sw.matchAll(entry)].map((m) => m[1]);
  assert(urls.length > 0, 'no precache manifest found in dist/client/sw.js');
  const sizeOf = (list) => list.reduce((total, url) => total + statSync(join(DIST, url)).size, 0);
  const bytes = sizeOf(urls);
  const globBytes = sizeOf(urls.filter((url) => /\.(js|css|html|woff2)$/.test(url)));
  const last = readLastRun()?.bundle ?? null;
  const previous = last?.precache ?? null;
  const precache = {
    entries: urls.length,
    bytes,
    globBytes,
    delta:
      previous === null
        ? null
        : {
            against: last.gitSha ?? null,
            entries: urls.length - previous.entries,
            bytes: bytes - previous.bytes,
          },
  };

  // Dev-hook check (D16): the production artefact never carries the DB hook.
  const hooked = files.filter(
    (file) =>
      file.endsWith('.js') && readFileSync(join(ASSETS, file), 'utf8').includes('__matmindDb'),
  );

  // Dead-code check: the React Flow components MatMind never renders stay out of `xyflow`.
  const xyflowCode = readFileSync(join(ASSETS, chunks.xyflow.file), 'utf8');
  const deadMarkers = [...new Set(Array.from(xyflowCode.matchAll(XYFLOW_DEAD_CODE), (m) => m[0]))];
  const deadCode = { file: chunks.xyflow.file, markers: deadMarkers, ok: deadMarkers.length === 0 };

  const breaches = [];
  if (!loadPath.ok) {
    breaches.push(
      `load path ${total} B (${kib(total)}) > ${LOAD_PATH_BUDGET_BYTES} B ` +
        `(${kib(LOAD_PATH_BUDGET_BYTES)}) — over by ${total - LOAD_PATH_BUDGET_BYTES} B`,
    );
  }
  for (const c of fallback.filter((f) => !f.ok)) {
    breaches.push(
      `${c.file} ${c.bytes} B (${kib(c.bytes)}) > its cap ${c.capBytes} B (${kib(c.capBytes)})`,
    );
  }
  if (hooked.length > 0) {
    breaches.push(`__matmindDb in the production artefact: ${hooked.join(', ')}`);
  }
  if (!deadCode.ok) {
    breaches.push(
      `unused React Flow components in ${deadCode.file}: ${deadMarkers.join(', ')} ` +
        '(vite.config.ts xyflowTreeShaking())',
    );
  }
  if (!lazyBoundary.ok) {
    breaches.push(
      staticallyReached.length > 0
        ? `lazy chunks reached through GraphScreen's static imports: ${staticallyReached.join(', ')}`
        : `${chunks.xyflow.file} is not reached through ${chunks.GraphScreen.file}'s static imports`,
    );
  }

  return {
    gitSha: gitSha(),
    date: new Date().toISOString(),
    artefact: 'production (plain vite build, no VITE_SMOKE)',
    loadPath,
    fallback: { chunks: fallback, ok: fallback.every((c) => c.ok) },
    reported,
    graphScreenCss: { file: css, bytes: size(css) },
    precache,
    devHook: { files: hooked, ok: hooked.length === 0 },
    deadCode,
    lazyBoundary,
    breaches,
  };
}

function printBundle(bundle) {
  const g = bundle.loadPath;
  const row = (label, c) =>
    `| ${label} | ${c.bytes} B | ${kib(c.bytes)} | ${kib(c.gzip)} | ${kib(c.brotli)} |`;
  console.log(`\nBundle — ${bundle.artefact}, measured at ${bundle.gitSha}`);
  console.log('| chunk | min (B) | min | gzip | brotli |');
  console.log('|---|---:|---:|---:|---:|');
  for (const name of LOAD_PATH_CHUNKS) console.log(row(g.chunks[name].file, g.chunks[name]));
  console.log(row('**load path (gated)**', g));
  const over = g.bytes - g.budgetBytes;
  console.log(
    `load path ≤ ${kib(g.budgetBytes)} (${g.budgetBytes} B; owner decision ${g.decision.date}: ` +
      `${g.decision.measuredBytes} B at ${g.decision.sha} + 3 %, rounded up to 5 KiB): ` +
      `${g.ok ? 'PASS' : 'FAIL'} (${over > 0 ? `over by ${over} B` : `${-over} B to spare`})`,
  );
  for (const c of bundle.fallback.chunks) {
    console.log(
      `fallback cap ${c.file}: ${c.bytes} B (${kib(c.bytes)}) ≤ ${kib(c.capBytes)}: ` +
        `${c.ok ? 'PASS' : 'FAIL'}`,
    );
  }
  console.log('Reported, not budgeted (lazy graph chunks, fetched after the map):');
  for (const c of bundle.reported) {
    console.log(`  ${c.file}: ${c.bytes} B (${kib(c.bytes)}, ${kib(c.gzip)} gzip) — ${c.loads}`);
  }
  // `?? []`: a block written before the list existed has none.
  const shared = bundle.lazyBoundary.shared ?? [];
  console.log(
    `Fetched with the map, not budgeted (GraphScreen's other static imports, shared with other ` +
      `screens): ${shared.reduce((total, c) => total + c.bytes, 0)} B in ${shared.length} chunks`,
  );
  for (const c of shared) console.log(`  ${c.file}: ${c.bytes} B (${kib(c.bytes)})`);
  console.log(
    `GraphScreen css ${bundle.graphScreenCss.file}: ${bundle.graphScreenCss.bytes} B ` +
      `(${kib(bundle.graphScreenCss.bytes)})`,
  );
  const p = bundle.precache;
  const delta =
    p.delta === null
      ? 'no previous run to compare'
      : `Δ ${p.delta.entries >= 0 ? '+' : ''}${p.delta.entries} entries / ` +
        `${p.delta.bytes >= 0 ? '+' : ''}${kib(p.delta.bytes)} vs ${p.delta.against ?? 'previous run'}`;
  console.log(
    `precache: ${p.entries} entries / ${kib(p.bytes)} on disk, ${kib(p.globBytes)} as the ` +
      `build log counts it (glob-matched files) — ${delta}`,
  );
  console.log(
    `dev hook: ${bundle.devHook.ok ? 'PASS — no __matmindDb in any production chunk' : `FAIL — ${bundle.devHook.files.join(', ')}`}`,
  );
  const d = bundle.deadCode;
  console.log(
    `dead code: ${d.ok ? `PASS — no unused React Flow component in ${d.file}` : `FAIL — ${d.markers.join(', ')} in ${d.file}`}`,
  );
  const l = bundle.lazyBoundary;
  console.log(
    `lazy boundary: ${l.ok ? `PASS — ${l.reachable} chunks reached statically from GraphScreen, no reported or fallback chunk among them` : `FAIL — ${l.files.length > 0 ? l.files.join(', ') : 'xyflow not reached from GraphScreen'}`}`,
  );
}

function bundleOnly() {
  const baseline = readLastRun()?.baseline ?? null;
  let bundle;
  try {
    bundle = measureBundle();
  } catch (error) {
    // A lookup that throws (a gated, fallback or reported chunk missing from
    // the build) must not leave the previous run's bundle block behind:
    // `--runtime` would re-gate and reprint it as this run's, and on a dirty
    // tree its sha matches. `bundle: null` makes the runtime refuse instead.
    writeLastRun({
      gitSha: gitSha(),
      date: new Date().toISOString(),
      chromiumRev: null,
      throttle: THROTTLE,
      scenarios: {},
      bundle: null,
      baseline,
    });
    throw error;
  }
  printBundle(bundle);
  // A fresh file: every block in it comes from the same run (the runtime
  // half, when `npm run graph:perf` continues, fills `scenarios`), except the
  // baseline, which outlives runs by design.
  writeLastRun({
    gitSha: bundle.gitSha,
    date: bundle.date,
    chromiumRev: null,
    throttle: THROTTLE,
    scenarios: {},
    bundle,
    baseline,
  });
  console.log(`\nwrote ${LAST_RUN}`);
  const code = exitCodeFor([
    { ok: bundle.loadPath.ok, bundleBudget: true },
    ...bundle.fallback.chunks.map((c) => ({ ok: c.ok, bundleBudget: true })),
    { ok: bundle.devHook.ok },
    { ok: bundle.deadCode.ok },
    { ok: bundle.lazyBoundary.ok },
  ]);
  if (code !== 0) {
    console.error(`\nGRAPH PERF (bundle) FAILED:\n- ${bundle.breaches.join('\n- ')}`);
    process.exit(code);
  }
}

// ─── --runtime ───────────────────────────────────────────────────────────────

async function runtime() {
  const lastRun = readLastRun();
  const bundle = lastRun?.bundle;
  const previousBaseline = lastRun?.baseline ?? null;
  assert(
    bundle !== undefined && bundle !== null,
    'no bundle block in scripts/perf/last-run.json — the bundle half failed or never ran: ' +
      'run `npm run graph:perf` (it measures the production build first)',
  );
  const token = readAuthToken();
  assert(existsSync(join(DIST, 'index.html')), 'dist/client/index.html missing');
  const smokeBuild = readdirSync(ASSETS).some(
    (file) =>
      file.endsWith('.js') && readFileSync(join(ASSETS, file), 'utf8').includes('__matmindDb'),
  );
  assert(
    smokeBuild,
    'dist/client is not a VITE_SMOKE=1 build (no __matmindDb hook) — run `npm run graph:perf`',
  );
  assert(
    existsSync(join(ROOT, '.wrangler', 'state')),
    'local D1 state missing — run migrations apply + npm run migrate + npm run content:fill:local first',
  );

  console.log('MatMind graph perf — Phase 5 spec §2');
  if (await portInUse(BASE)) {
    console.error(`port ${PORT} is already in use — stop the other server first`);
    process.exit(1);
  }
  assertLocalD1Migrated();

  const chromePath = findChromium();
  const chromiumRev = Number(/chromium-(\d+)/.exec(chromePath)?.[1] ?? NaN);
  const wrangler = startWrangler({ port: PORT });
  let browser = null;
  let exitCode = 0;
  const consoleTail = [];

  try {
    const passwordSet = await waitForServer(BASE);
    console.log('   wrangler dev is up');
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    // A phone, like the smoke; service workers blocked so no background
    // precache competes with the measured frames.
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    page.on('console', (msg) => {
      consoleTail.push(`[${msg.type()}] ${msg.text()}`);
      if (consoleTail.length > 60) consoleTail.shift();
    });
    page.setDefaultTimeout(30_000);
    const hook = (fn, arg) => page.evaluate(fn, arg);

    await step('login through the onboarding UI', async () => {
      const session = await loginViaUi(page, {
        base: BASE,
        token,
        password: PASSWORD,
        passwordSet,
      });
      assert(session !== '', 'no session token stored after onboarding');
    });

    const rows = buildSyntheticGraph({ now: new Date().toISOString() });
    await step('write the 300-node synthetic graph into the Dexie mirrors', async () => {
      await waitFor(
        () => page.evaluate(() => window.__matmindDb !== undefined),
        'window.__matmindDb missing — the build must set VITE_SMOKE=1',
      );
      // The map shows exactly the 300 synthetic nodes (spec §2.2): the seeded
      // rows leave the mirrors too — this profile is thrown away and nothing
      // here is queued, so the server never hears of it. Clearing
      // graph_layout forces the dagre skeleton over all 40 positions.
      await page.evaluate(async (data) => {
        const db = window.__matmindDb;
        await db.graph_layout.clear();
        await db.transaction('rw', db.positions, db.techniques, db.srs_state, async () => {
          await db.positions.clear();
          await db.techniques.clear();
          await db.srs_state.clear();
          await db.positions.bulkPut(data.positions);
          await db.techniques.bulkPut(data.techniques);
          await db.srs_state.bulkPut(data.srs_state);
        });
      }, rows);
      const outbox = await page.evaluate(() => window.__matmindDb.outbox.count());
      assert(outbox === 0, `the injection queued ${outbox} outbox op(s)`);
    });

    await step('the map lays out the 40 synthetic positions (dagre skeleton)', async () => {
      await page.goto(`${BASE}/graph`, { waitUntil: 'domcontentloaded' });
      await waitFor(
        () =>
          page.evaluate(
            () =>
              window.__matmindGraph?.ready === true &&
              window.__matmindGraph.getState().layoutStatus === 'ready' &&
              window.__matmindGraph.positionCount === 40 &&
              Object.keys(window.__matmindGraph.layout()).length === 40 &&
              document.querySelectorAll('.react-flow__node-position').length >= 1,
          ),
        'the map never laid out and drew the 40 synthetic positions',
        60_000,
      );
      // A fresh profile lands on Today's suggestion at Region (plan §4.3); the
      // scenarios start from the overview, as they always have.
      await cameraSettled(page, 'the camera never settled on the home position');
      await page.getByRole('button', { name: 'Overview', exact: true }).click();
      await waitFor(
        () =>
          page.evaluate(
            // The whole map is clamped at MIN_ZOOM, and only on-screen nodes render.
            () => document.querySelectorAll('.react-flow__node-position').length >= 10,
          ),
        'Overview never drew the synthetic map',
        30_000,
      );
      const ids = await hook(() => Object.keys(window.__matmindGraph.layout()));
      assert(
        ids.every((id) => id.startsWith('perf_pos_')),
        `a non-synthetic position is on the map: ${ids.filter((id) => !id.startsWith('perf_pos_'))}`,
      );
      await page.waitForLoadState('networkidle');
      await cameraSettled(page, 'the camera never settled after the first layout');
    });

    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setBlockedURLs', { urls: [`${BASE}/api/*`] });
    await cdp.send('Performance.enable', { timeDomain: 'timeTicks' });
    await page.evaluate(() => {
      const perf = { frames: [], inp: [], last: performance.now() };
      perf.reset = () => {
        perf.frames = [];
        perf.last = performance.now();
      };
      const loop = (t) => {
        perf.frames.push(t - perf.last);
        perf.last = t;
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.interactionId) {
            perf.inp.push({
              name: e.name,
              duration: e.duration,
              interactionId: e.interactionId,
              startTime: e.startTime,
            });
          }
        }
      }).observe({ type: 'event', buffered: true, durationThreshold: 16 });
      window.__perf = perf;
    });

    const scenarios = {};
    /** §2.5: reset → baseline → throttle 4× → drive → collect → throttle 1×. */
    async function scenario(id, label, drive) {
      await step(`${id} ${label} (4× CPU throttle)`, async () => {
        await page.evaluate(() => window.__perf.reset());
        const t0 = await page.evaluate(() => performance.now());
        const before = await metrics(cdp);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
        try {
          await drive();
          // The click's Event Timing entries land after the next paint.
          if (id === 'S4') {
            await within(
              () =>
                page.evaluate((start) => window.__perf.inp.some((e) => e.startTime >= start), t0),
              2_000,
              100,
            );
          }
          const after = await metrics(cdp);
          const sample = await page.evaluate(
            (start) => ({
              frames: window.__perf.frames.slice(5), // mount noise
              inp: window.__perf.inp.filter((e) => e.startTime >= start),
            }),
            t0,
          );
          scenarios[id] = {
            label,
            ...frameStats(sample.frames),
            ...inpStats(sample.inp),
            counters: {
              LayoutCount: after.LayoutCount - before.LayoutCount,
              RecalcStyleCount: after.RecalcStyleCount - before.RecalcStyleCount,
              LayoutDurationMs: round((after.LayoutDuration - before.LayoutDuration) * 1000),
              RecalcStyleDurationMs: round(
                (after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000,
              ),
              ScriptDurationMs: round((after.ScriptDuration - before.ScriptDuration) * 1000),
              TaskDurationMs: round((after.TaskDuration - before.TaskDuration) * 1000),
              JSHeapUsedDeltaKiB: round((after.JSHeapUsedSize - before.JSHeapUsedSize) / 1024),
            },
          };
        } finally {
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        }
        await cameraSettled(page, `the camera never settled after ${id}`);
      });
    }

    // S1 — pan: 2 s of one continuous pointer drag across the pane.
    await scenario('S1', 'pan', async () => {
      const start = await panePoint(page);
      assert(start !== null, 'no bare-pane point to start the pan on');
      const before = await viewportTransform(page);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      const began = Date.now();
      let moved = false;
      while (Date.now() - began < 2_000) {
        const t = (Date.now() - began) / 2_000;
        const x = start.x + 90 * Math.sin(1.5 * Math.PI * t);
        const y = start.y + 60 * Math.sin(3 * Math.PI * t);
        await page.mouse.move(x, y, { steps: 1 });
        if (!moved && (await viewportTransform(page)) !== before) moved = true;
      }
      await page.mouse.up();
      assert(moved || (await viewportTransform(page)) !== before, 'the drag never panned the map');
    });

    // S2 — zoom: wheel in past Detail (zoom > 1.607), then out past Map (< 0.714),
    // S2_WHEEL_CYCLES times.
    await scenario('S2', 'zoom through Map ↔ Region ↔ Detail', async () => {
      const stage = await page.evaluate(() => {
        const r = document.querySelector('.g-stage')?.getBoundingClientRect();
        return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
      });
      assert(stage !== null, 'no .g-stage to zoom over');
      await page.mouse.move(stage.x, stage.y);
      const tiers = new Set([await currentTier(page)]);
      for (let cycle = 0; cycle < S2_WHEEL_CYCLES; cycle++) {
        for (let i = 0; i < 80 && (await viewportZoom(page)) < 2.0; i++) {
          await page.mouse.wheel(0, -100);
          await sleep(16);
          tiers.add(await currentTier(page));
        }
        for (let i = 0; i < 80 && (await viewportZoom(page)) > 0.6; i++) {
          await page.mouse.wheel(0, 100);
          await sleep(16);
          tiers.add(await currentTier(page));
        }
      }
      await waitFor(
        async () => (await currentTier(page)) === 'map',
        `the zoom-out never came back to Map (zoom ${await viewportZoom(page)})`,
        10_000,
      );
      tiers.add('map');
      assert(
        tiers.has('region') && tiers.has('detail'),
        `the wheel did not cross both tier boundaries (saw ${[...tiers].join(', ')})`,
      );
    });

    // S3 — expand: tap() five collapsed positions in sequence.
    const tapped = [];
    await scenario('S3', 'expand 5 positions (strip, room, lines)', async () => {
      const candidates = await hook(() =>
        Object.keys(window.__matmindGraph.layout()).filter(
          (id) => !window.__matmindGraph.expanded.includes(id),
        ),
      );
      const picks = [0, 8, 16, 24, 32].map((i) => candidates[i]).filter((id) => id !== undefined);
      assert(picks.length === 5, `expected 5 collapsed positions, found ${picks.length}`);
      for (const id of picks) {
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
        await cameraSettled(page, `the camera never settled after expanding ${id}`);
        tapped.push(id);
      }
    });

    // S4 — tap-to-sheet: one REAL click on a technique (plan §7 INP).
    let target = null;
    await step('S4 setup: the last expanded position close up, a technique to click', async () => {
      const position = tapped[tapped.length - 1];
      await hook(
        (p) =>
          window.__matmindGraph.dispatch({
            type: 'camera/request',
            goal: { kind: 'detail', id: p },
          }),
        position,
      );
      // Close up stops where the names on both sides are whole: on a phone
      // that is still Region, where the techniques are drawn and named.
      await waitFor(
        () => hook(() => window.__matmindGraph.tier !== 'map'),
        'the camera never came close to the position',
      );
      await cameraSettled(page, 'the camera did not settle on the position');
      target = await hook(() => {
        const band = document.querySelector('.g-toolbar')?.getBoundingClientRect().bottom ?? 0;
        const stage = document.querySelector('.g-stage')?.getBoundingClientRect();
        if (!stage) return null;
        // Mounted techniques (positions excluded), as the smoke picks them.
        const positions = new Set(Object.keys(window.__matmindGraph.layout()));
        const techniques = window.__matmindGraph.mountedIds().filter((id) => !positions.has(id));
        for (const id of techniques) {
          const node = document.querySelector(
            `.react-flow__node-technique[data-id="${window.CSS.escape(id)}"]`,
          );
          const stop = node?.querySelector('.n-stop');
          if (!stop) continue;
          const r = stop.getBoundingClientRect();
          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;
          if (y < band + 8 || y > stage.bottom - 8 || x < 8 || x > window.innerWidth - 8) continue;
          if (
            document
              .elementFromPoint(x, y)
              ?.closest('.react-flow__node')
              ?.getAttribute('data-id') !== id
          ) {
            continue;
          }
          return { id, x, y };
        }
        return null;
      });
      assert(target !== null, `no technique of ${position} to tap on screen`);
    });
    await scenario('S4', 'tap-to-sheet (real click)', async () => {
      await page.mouse.click(target.x, target.y);
      await waitFor(
        () =>
          hook((id) => {
            const sheet = window.__matmindGraph.getState().sheet;
            return sheet !== null && sheet.id === id && sheet.detent === 'half';
          }, target.id),
        `clicking ${target.id} did not open its sheet at half`,
      );
    });

    // S5 — auto-arrange: the staged collapse → move → reopen over 40 positions.
    await scenario('S5', 'auto-arrange (40 positions)', async () => {
      await hook(() => window.__matmindGraph.dispatch({ type: 'arrange/auto' }));
      assert(
        await hook(() => window.__matmindGraph.getState().arranging !== null),
        'arrange/auto did not start (layout not ready or already arranging)',
      );
      await waitFor(
        () =>
          hook(() => {
            const s = window.__matmindGraph.getState();
            return s.arranging === null && s.layoutStatus === 'ready';
          }),
        'the auto-arrange never finished',
        30_000,
      );
    });

    // S6 — filter: type a term matching 80 techniques (the list, then the dim).
    await scenario('S6', `filter "${PERF_SEARCH_TERM}" (80 matches)`, async () => {
      const input = page.getByRole('searchbox', { name: 'Search the map' });
      await input.click();
      await input.pressSequentially(PERF_SEARCH_TERM, { delay: 60 });
      await waitFor(
        () =>
          hook((term) => {
            const { filters, found } = window.__matmindGraph.getState();
            return filters.search === term && found !== null && found.size === 80;
          }, PERF_SEARCH_TERM),
        'the search never dimmed the map to its 80 matches',
      );
      await sleep(500); // the dim transition
    });

    // ── Verdicts (§2.6) ──────────────────────────────────────────────────────
    const checks = [];
    const check = (ok, text, bundleBudget = false) => checks.push({ ok, text, bundleBudget });
    for (const id of ['S1', 'S2']) {
      const s = scenarios[id];
      const what = id === 'S1' ? 'pan' : 'zoom';
      check(
        s.medianMs !== null && s.medianMs <= BUDGETS.medianFrameMs,
        `${what}: median ${fmt(s.medianMs)} ms ≤ ${BUDGETS.medianFrameMs.toFixed(1)} (presenting at vsync)`,
      );
      check(
        s.p95Ms !== null && s.p95Ms <= BUDGETS.p95FrameMs,
        `${what}: p95 ${fmt(s.p95Ms)} ms ≤ ${BUDGETS.p95FrameMs} (no sustained dropped frames)`,
      );
      check(
        s.dropRatio !== null && s.dropRatio <= BUDGETS.dropRatio,
        `${what}: ${pct(s.dropRatio)} of frames over 2× vsync ≤ ${pct(BUDGETS.dropRatio)}`,
      );
    }
    const s4 = scenarios.S4;
    check(
      inpPasses(s4.inpMs, BUDGETS.inpMs),
      s4.inpMs === null
        ? `tap-to-sheet INP: no Event Timing entry for the click, so no measurement (< ${BUDGETS.inpMs} ms needs a number)`
        : `tap-to-sheet INP ${fmt(s4.inpMs)} ms < ${BUDGETS.inpMs} at ${THROTTLE}× CPU throttle`,
    );
    // S3 / S5 / S6: frames recorded on every run, the baseline gate once one exists.
    const status = baselineStatus(previousBaseline, {
      chromiumRev,
      throttle: THROTTLE,
      rebaseline: REBASELINE,
    });
    const regression = [];
    for (const id of BASELINE_GATED) {
      const s = scenarios[id];
      check(s.frames > 0, `${id}: ${s.frames} frames recorded (> 0)`);
      const base = previousBaseline?.scenarios?.[id];
      if (!status.usable) continue;
      if (base === undefined) {
        check(false, `${id}: missing from the baseline (re-baseline)`);
        continue;
      }
      for (const c of regressionChecks(id, s, base, VSYNC_MS)) {
        regression.push(c);
        check(c.ok, `vs baseline — ${c.text}`);
      }
    }
    const sha = gitSha();
    check(bundle.gitSha === sha, `bundle block measured at ${bundle.gitSha}, this run at ${sha}`);
    // A block written by an older harness (the 260 KiB graph chunk, no fallback caps or lazy
    // boundary) fails here, and is not printed: re-run `npm run graph:perf`.
    const gated =
      bundle.loadPath?.budgetBytes === LOAD_PATH_BUDGET_BYTES &&
      Array.isArray(bundle.fallback?.chunks) &&
      Array.isArray(bundle.reported) &&
      bundle.lazyBoundary !== undefined;
    check(
      gated,
      `bundle block gated by this harness's budgets (load path ≤ ${LOAD_PATH_BUDGET_BYTES} B, ` +
        'fallback caps, lazy boundary)',
    );
    if (gated) {
      const g = bundle.loadPath;
      check(
        g.ok,
        `load path ${g.bytes} B (${kib(g.bytes)}) ≤ ${g.budgetBytes} B (${kib(g.budgetBytes)}, ` +
          `owner decision ${g.decision.date}) — production artefact`,
        true,
      );
      for (const c of bundle.fallback.chunks) {
        check(
          c.ok,
          `fallback cap: ${c.name} ${c.bytes} B (${kib(c.bytes)}) ≤ ${kib(c.capBytes)}`,
          true,
        );
      }
      check(
        bundle.lazyBoundary.ok,
        'no reported or fallback chunk reached through static imports from GraphScreen',
      );
    }
    check(bundle.devHook.ok, 'no __matmindDb in the production artefact');
    // `?.`: a bundle block from before the check has none, and fails it.
    check(
      bundle.deadCode?.ok === true,
      'no unused React Flow component (minimap / background / controls / resize-control) in the xyflow chunk',
    );

    // ── Output (§2.8) ────────────────────────────────────────────────────────
    console.log(`\nGraph perf — ${sha}, chromium ${chromiumRev}, ${THROTTLE}× CPU throttle`);
    console.log(
      '| scenario | median | p95 | drop% | INP | LayoutCount Δ | RecalcStyleCount Δ | ScriptDuration Δ |',
    );
    console.log('|---|---:|---:|---:|---:|---:|---:|---:|');
    for (const [id, s] of Object.entries(scenarios)) {
      const gated = !BASELINE_GATED.includes(id)
        ? ''
        : status.usable
          ? ' (vs baseline)'
          : ' (reported)';
      console.log(
        `| ${id} ${s.label}${gated} | ${fmt(s.medianMs)} ms | ${fmt(s.p95Ms)} ms | ${pct(s.dropRatio)} | ` +
          `${s.inpMs === null ? '<16' : fmt(s.inpMs)} ms | ${s.counters.LayoutCount} | ` +
          `${s.counters.RecalcStyleCount} | ${fmt(s.counters.ScriptDurationMs)} ms |`,
      );
    }
    if (gated) printBundle(bundle);
    else console.log(`\nBundle block from an older harness (${bundle.gitSha}): not printed`);
    console.log(
      `\nBaseline for ${BASELINE_GATED.join(' / ')}: ` +
        (previousBaseline === null
          ? 'none'
          : `${previousBaseline.gitSha} (${previousBaseline.date}, chromium ${previousBaseline.chromiumRev})`) +
        ` — ${status.usable ? `gated (${regression.length} checks)` : status.reason}`,
    );
    console.log(
      '\nBudgets (plan §7, amended per D9; bundle: owner decision 2026-09-28) and the baseline gate:',
    );
    for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.text}`);

    const date = new Date().toISOString();
    const runOk = checks.every((c) => c.ok || c.bundleBudget);
    const baseline = nextBaseline({
      previous: previousBaseline,
      usable: status.usable,
      runOk,
      run: {
        gitSha: sha,
        date,
        chromiumRev,
        throttle: THROTTLE,
        scenarios: Object.fromEntries(
          Object.entries(scenarios).map(([id, s]) => [
            id,
            {
              label: s.label,
              frames: s.frames,
              medianMs: s.medianMs,
              p95Ms: s.p95Ms,
              dropRatio: s.dropRatio,
              inpMs: s.inpMs,
              counters: s.counters,
            },
          ]),
        ),
      },
    });
    writeLastRun({
      gitSha: sha,
      date,
      chromiumRev,
      throttle: THROTTLE,
      scenarios,
      bundle,
      baseline,
    });
    console.log(`\nwrote ${LAST_RUN}`);
    if (baseline !== previousBaseline) {
      console.log(`baseline for ${BASELINE_GATED.join(' / ')} set from this run (${sha})`);
    } else if (!runOk && !status.usable) {
      console.log('baseline not set: this run failed a check other than the bundle size budgets');
    }
    const failed = checks.filter((c) => !c.ok);
    exitCode = exitCodeFor(checks);
    if (exitCode === EXIT_BUNDLE_BUDGET_ONLY) {
      console.error(
        `\nGRAPH PERF FAILED: the bundle size budgets alone (exit ${exitCode}); every other check passed`,
      );
    } else if (failed.length > 0) {
      console.error(`\nGRAPH PERF FAILED: ${failed.length} budget(s) breached`);
    } else {
      console.log('\nGraph perf: every budget met.');
    }
  } catch (err) {
    exitCode = 1;
    console.error(`\nGRAPH PERF FAILED: ${err instanceof Error ? err.message : String(err)}`);
    await dumpFailure({ browser, consoleTail, log: wrangler.log(), shotPath: FAILURE_SHOT });
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    await wrangler.stop();
  }
  process.exit(exitCode);
}

// ─── Page helpers ────────────────────────────────────────────────────────────

const fmt = (n) => (n === null || n === undefined ? '—' : n.toFixed(1));
const pct = (r) => (r === null || r === undefined ? '—' : `${(r * 100).toFixed(1)} %`);

async function metrics(cdp) {
  const { metrics: list } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(list.map((m) => [m.name, m.value]));
}

function viewportTransform(page) {
  return page.evaluate(
    () => document.querySelector('.react-flow__viewport')?.style.transform ?? '',
  );
}

async function viewportZoom(page) {
  const transform = await viewportTransform(page);
  return Number(/scale\(([\d.]+)\)/.exec(transform)?.[1] ?? NaN);
}

function currentTier(page) {
  return page.evaluate(() => document.querySelector('.react-flow')?.dataset.tier ?? '');
}

/** Resolves once the viewport transform has held still for ~300 ms. */
async function cameraSettled(page, message) {
  let last = null;
  let still = 0;
  await waitFor(
    async () => {
      const now = await viewportTransform(page);
      still = now === last ? still + 1 : 0;
      last = now;
      return still >= 3;
    },
    message,
    15_000,
    100,
  );
}

/** The bare-pane point nearest the middle of the stage (below the toolbar). */
function panePoint(page) {
  return page.evaluate(() => {
    const stage = document.querySelector('.g-stage')?.getBoundingClientRect();
    if (!stage) return null;
    const band = document.querySelector('.g-toolbar')?.getBoundingClientRect();
    const top = Math.max(stage.top, band ? band.bottom : stage.top);
    const cx = stage.left + stage.width / 2;
    const cy = (top + stage.bottom) / 2;
    // Keep 100 px clear of every edge: the pan path swings 90 × 60 px.
    for (let dy = 0; dy <= (stage.bottom - top) / 2 - 100; dy += 12) {
      for (let dx = 0; dx <= stage.width / 2 - 100; dx += 12) {
        for (const [x, y] of [
          [cx - dx, cy - dy],
          [cx + dx, cy - dy],
          [cx - dx, cy + dy],
          [cx + dx, cy + dy],
        ]) {
          if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) {
            return { x, y };
          }
        }
      }
    }
    return null;
  });
}

// ─── Entry ───────────────────────────────────────────────────────────────────

// One mode, and nothing else but the runtime's --rebaseline: `--runtime --bundle-only`
// (what `npm run graph:perf -- --bundle-only` passed) measured the smoke build as the
// production artefact, and a misspelt flag was ignored.
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--bundle-only') {
  bundleOnly();
} else if (args[0] === '--runtime' && args.slice(1).every((arg) => arg === '--rebaseline')) {
  await runtime();
} else {
  fail(
    'usage: node scripts/graph-perf.mjs --bundle-only | --runtime [--rebaseline] (see `npm run graph:perf`)',
  );
}
