/**
 * Browser-harness helpers shared by `scripts/smoke.mjs` and
 * `scripts/graph-perf.mjs` (Phase 5 spec §2.1) — a mechanical extraction from
 * the smoke script, behaviour unchanged: the newest playwright chromium, the
 * `.dev.vars` token, a `wrangler dev` child with its log, the step printer,
 * polling, raw IndexedDB reads, the onboarding login and the failure dump.
 * `scripts/a11y.mjs` and `scripts/screenshots.mjs` use them too, and the raw
 * IndexedDB write both of them put their fixtures in with (`idbWrite`).
 *
 * Plus the one addition both runners need (spec §2.7, R3): a pre-flight that
 * fails fast when the LOCAL D1 lacks `graph_layout`, i.e. when
 * `0005_layout.sql` was never applied locally — every layout push would
 * otherwise be rejected mid-run with a confusing failure.
 */
/* global window, indexedDB -- page.evaluate callbacks run in the browser */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REVIEW_BUTTON, TODAY_HERO } from './todayHero.mjs';

/** The repository root (this file is scripts/lib/harness.mjs). */
export const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

// ─── Assertions, steps, polling ──────────────────────────────────────────────

export function fail(message) {
  throw new Error(message);
}

export function assert(condition, message) {
  if (!condition) fail(message);
}

/** One entry per `step()` run, in order (`ok` false for the one that threw). */
export const results = [];

export async function step(name, fn) {
  process.stdout.write(`•  ${name} … `);
  try {
    await fn();
    results.push({ name, ok: true });
    process.stdout.write('PASS\n');
  } catch (err) {
    results.push({ name, ok: false });
    process.stdout.write('FAIL\n');
    throw new Error(`step "${name}": ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Polls `check` until it returns a truthy value (returned) or the time runs out (null). */
export async function within(check, timeoutMs, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const last = await check();
    if (last) return last;
    await sleep(intervalMs);
  }
  return null;
}

export async function waitFor(check, message, timeoutMs = 20_000, intervalMs = 250) {
  const last = await within(check, timeoutMs, intervalMs);
  if (last === null) fail(message);
  return last;
}

// ─── Environment ─────────────────────────────────────────────────────────────

/** Newest chromium under ~/.cache/ms-playwright (§13). */
export function findChromium() {
  const cache = join(homedir(), '.cache', 'ms-playwright');
  if (!existsSync(cache)) fail(`no playwright cache at ${cache}`);
  const builds = readdirSync(cache)
    .map((name) => /^chromium-(\d+)$/.exec(name))
    .filter((m) => m !== null)
    .map((m) => ({ dir: m[0], rev: Number(m[1]) }))
    .sort((a, b) => b.rev - a.rev);
  for (const { dir } of builds) {
    for (const rel of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
      const candidate = join(cache, dir, rel);
      if (existsSync(candidate)) return candidate;
    }
  }
  fail(`no chromium executable found under ${cache}`);
}

export function readAuthToken() {
  const devVars = join(ROOT, '.dev.vars');
  if (!existsSync(devVars)) fail('.dev.vars missing — copy .dev.vars.example');
  for (const line of readFileSync(devVars, 'utf8').split('\n')) {
    const m = /^AUTH_TOKEN=(.*)$/.exec(line.trim());
    if (m && m[1] !== '') return m[1];
  }
  fail('.dev.vars has no AUTH_TOKEN');
}

/** The synced tables the newest migrations add — the local D1 must have every one. */
export const MIGRATED_TABLES = [
  'graph_layout',
  'weekly_themes',
  'offmat_entries',
  'rule_review_log',
];

/**
 * Spec §2.7 pre-flight (R3): the LOCAL D1 has every table in MIGRATED_TABLES
 * (`graph_layout` from 0005, `weekly_themes` from 0007, `offmat_entries` from
 * 0009, `rule_review_log` from 0010). Silent when it does,
 * so a green run's output is unchanged; throws the fix otherwise.
 */
export function assertLocalD1Migrated() {
  const fix = 'run `npx wrangler d1 migrations apply matmind --local` first';
  const names = MIGRATED_TABLES.map((name) => `'${name}'`).join(', ');
  let out;
  try {
    out = execFileSync(
      'npx',
      [
        'wrangler',
        'd1',
        'execute',
        'matmind',
        '--local',
        '--json',
        '--command',
        `SELECT name FROM sqlite_master WHERE name IN (${names})`,
      ],
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (err) {
    const stderr = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr) : '';
    fail(`local D1 check failed — ${fix}\n${stderr.trim()}`);
  }
  const found = new Set();
  try {
    const parsed = JSON.parse(out);
    if (Array.isArray(parsed)) {
      for (const block of parsed) {
        if (!Array.isArray(block?.results)) continue;
        for (const row of block.results) if (typeof row?.name === 'string') found.add(row.name);
      }
    }
  } catch {
    found.clear();
  }
  const missing = MIGRATED_TABLES.filter((name) => !found.has(name));
  if (missing.length > 0) fail(`the local D1 has no ${missing.join(' / ')} table — ${fix}`);
}

/** True when something already answers on `base` (never run against someone else's server). */
export async function portInUse(base) {
  try {
    await fetch(`${base}/api/health`);
    return true;
  } catch {
    return false; // port free — expected
  }
}

// ─── wrangler dev ────────────────────────────────────────────────────────────

/**
 * `wrangler dev` on `port` (optionally `--persist-to persistTo`) in its own
 * process group, both pipes accumulated into one log. `stop()` kills the
 * whole group: SIGTERM, 1 s grace, then SIGKILL for leftovers.
 */
export function startWrangler({ port, persistTo }) {
  const args = ['wrangler', 'dev', '--port', String(port), '--ip', '127.0.0.1'];
  if (persistTo !== undefined) args.push('--persist-to', persistTo);
  const proc = spawn('npx', args, {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let log = '';
  proc.stdout.on('data', (chunk) => {
    log += String(chunk);
  });
  proc.stderr.on('data', (chunk) => {
    log += String(chunk);
  });
  const kill = (signal) => {
    try {
      process.kill(-proc.pid, signal);
    } catch {
      /* already gone */
    }
  };
  return {
    proc,
    log: () => log,
    async stop() {
      kill('SIGTERM');
      // Give the process group a moment, then force-kill leftovers.
      await sleep(1_000);
      kill('SIGKILL');
    },
  };
}

/** Polls the pre-auth status endpoint; resolves with whether a password exists. */
export async function waitForServer(base, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = 'not started';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/api/auth/status`);
      if (res.ok) {
        const body = await res.json();
        if (typeof body.passwordSet === 'boolean') return body.passwordSet;
        lastErr = `status body ${JSON.stringify(body)}`;
      } else {
        lastErr = `status ${res.status}`;
      }
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
    await sleep(500);
  }
  fail(`wrangler dev did not become healthy: ${lastErr}`);
}

// ─── Page helpers ────────────────────────────────────────────────────────────

/** Count rows in a raw IndexedDB object store (Dexie db 'matmind'). */
export function idbCount(page, storeName) {
  return page.evaluate(
    ({ store }) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('matmind');
        open.onerror = () => reject(new Error('indexedDB open failed'));
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction(store, 'readonly');
            const req = tx.objectStore(store).count();
            req.onsuccess = () => {
              db.close();
              resolve(req.result);
            };
            req.onerror = () => {
              db.close();
              reject(new Error('count failed'));
            };
          } catch (err) {
            db.close();
            reject(err);
          }
        };
      }),
    { store: storeName },
  );
}

/** Every row of a raw IndexedDB object store (Dexie db 'matmind'), like `idbCount`. */
export function idbRows(page, storeName) {
  return page.evaluate(
    ({ store }) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('matmind');
        open.onerror = () => reject(new Error('indexedDB open failed'));
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction(store, 'readonly');
            const req = tx.objectStore(store).getAll();
            req.onsuccess = () => {
              db.close();
              resolve(req.result);
            };
            req.onerror = () => {
              db.close();
              reject(new Error('getAll failed'));
            };
          } catch (err) {
            db.close();
            reject(err);
          }
        };
      }),
    { store: storeName },
  );
}

/**
 * A raw IndexedDB write into the page's Dexie mirror (db 'matmind'), in one
 * readwrite transaction: `clear` empties the store first, then every `put`
 * row is written. Nothing goes through the outbox, so nothing syncs: for the
 * scripts that put fixtures in their throwaway profile (a11y, screenshots).
 */
export function idbWrite(page, store, { clear = false, put = [] }) {
  return page.evaluate(
    ({ store, clear, put }) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('matmind');
        open.onerror = () => reject(new Error('indexedDB open failed'));
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(store, 'readwrite');
          const os = tx.objectStore(store);
          if (clear) os.clear();
          for (const row of put) os.put(row);
          tx.oncomplete = () => {
            db.close();
            resolve(undefined);
          };
          tx.onerror = () => {
            db.close();
            reject(new Error(`write to ${store} failed`));
          };
        };
      }),
    { store, clear, put },
  );
}

// The week's sign on Today and its button (SPEC §7 "Weekly theme"): one
// import-free module, which the unit tests pin TODAY_COPY against.
export { queueCount, REVIEW_BUTTON, TODAY_HERO } from './todayHero.mjs';

/** How many positions `ensureWeeklyTheme` picks: enough that repeated runs never drain the queue. */
export const SMOKE_THEME_POSITIONS = 12;

/** The week's sign on Today (any state). */
export function todayHero(page) {
  return page.getByRole('region', { name: TODAY_HERO });
}

/**
 * Pick this week's theme through the UI (the picker sheet, SPEC §7): the
 * sign's "Pick a theme" (no theme yet) or "Change", then the first rows up to
 * SMOKE_THEME_POSITIONS checked — rows already checked stay checked — then
 * "Set theme". Resolves once the sign shows its queue.
 */
export async function ensureWeeklyTheme(page) {
  const hero = todayHero(page);
  await hero.waitFor({ state: 'visible', timeout: 60_000 });
  await hero.getByRole('button', { name: /^(Pick a theme|Change)$/ }).click();
  const rows = page.getByRole('checkbox');
  await rows.first().waitFor({ state: 'visible', timeout: 30_000 });
  const total = await rows.count();
  for (let i = 0; i < total; i += 1) {
    if ((await page.getByRole('checkbox', { checked: true }).count()) >= SMOKE_THEME_POSITIONS) {
      break;
    }
    const row = rows.nth(i);
    if ((await row.getAttribute('aria-checked')) !== 'true') await row.click();
  }
  await page.getByRole('button', { name: /^Set theme/ }).click();
  await page
    .getByRole('button', { name: REVIEW_BUTTON })
    .waitFor({ state: 'visible', timeout: 30_000 });
}

/**
 * A weekly_themes row for the page's CURRENT local week (its clock and its
 * zone — a pinned `page.clock` included), with the canonical id list
 * (shared/weeklyTheme.ts: distinct, sorted, JSON). For scripts that write
 * the theme straight into the Dexie mirror (a11y, screenshots: the API is
 * blocked there, so the row never reaches the server).
 */
export async function themeRowForThisWeek(page, positionIds) {
  const weekStart = await page.evaluate(() => {
    const d = new Date();
    const dow = (d.getDay() + 6) % 7; // 0 = Monday
    const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow);
    const pad = (n) => String(n).padStart(2, '0');
    return `${m.getFullYear()}-${pad(m.getMonth() + 1)}-${pad(m.getDate())}`;
  });
  return {
    week_start: weekStart,
    position_ids: JSON.stringify([...new Set(positionIds)].sort()),
    updated_at: await page.evaluate(() => new Date().toISOString()),
  };
}

/**
 * Onboarding through the UI: a fresh D1 shows the create form directly; a
 * DB that already has a password goes through the "Forgot password?" reset
 * path — both are the recovery-token → create-password flow (§5). Resolves,
 * once Today's hero is visible (the ring, or the first-pick prompt), with the
 * stored session token ('' when none was stored — the caller asserts).
 */
export async function loginViaUi(page, { base, token, password, passwordSet }) {
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  if (passwordSet) {
    await page.getByRole('button', { name: /Forgot password/ }).click();
  }
  await page.getByLabel('Access token', { exact: true }).fill(token);
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /Create password|Reset password/ }).click();
  await todayHero(page).waitFor({ state: 'visible', timeout: 60_000 });
  return page.evaluate(() => window.localStorage.getItem('matmind.session') ?? '');
}

/**
 * The failure evidence, to stderr: the last 20 browser console lines, a
 * full-page screenshot of the newest page at `shotPath`, and the last 15
 * wrangler log lines.
 */
export async function dumpFailure({ browser, consoleTail, log, shotPath }) {
  if (consoleTail.length > 0) {
    console.error('\n─ browser console (tail) ─');
    for (const line of consoleTail.slice(-20)) console.error(line);
  }
  if (browser) {
    try {
      const pages = browser.contexts().flatMap((c) => c.pages());
      const page = pages[pages.length - 1];
      if (page) {
        await page.screenshot({ path: shotPath, fullPage: true });
        console.error(`screenshot: ${shotPath}`);
      }
    } catch {
      /* best effort */
    }
  }
  const logTail = log.split('\n').slice(-15).join('\n');
  if (logTail.trim() !== '') {
    console.error('\n─ wrangler log (tail) ─');
    console.error(logTail);
  }
}
