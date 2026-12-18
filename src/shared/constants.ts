/**
 * Shared constants (SPEC §4, §7, §8).
 *
 * No colour lives here: a category is a `--cat-*` line colour of
 * src/app/ui/tokens.css paired with its glyph (TYPE_GLYPHS, through
 * src/app/ui/category.ts), mastery is how full a shape is, and a concept's
 * layer is its name in words (SPEC §8: one colour, one meaning). Continuity
 * with the legacy build.py hexes was RETIRED by owner decision on 2026-09-15.
 */

import type { MutationTableName, SyncTableName } from './types';

// ─── Technique types ─────────────────────────────────────────────────────────

/** Every technique / position type, in legend order (position kinds first). */
export const TECHNIQUE_TYPE_NAMES = [
  'guard',
  'top',
  'bottom',
  'sweep',
  'pass',
  'submission',
  'transition',
  'escape',
  'takedown',
  'other',
] as const;

export type TechniqueTypeName = (typeof TECHNIQUE_TYPE_NAMES)[number];

/** Lucide icon names — every category colour is paired with a glyph. */
export type TypeGlyphName =
  | 'rotate-ccw'
  | 'chevrons-right'
  | 'lock'
  | 'arrow-left-right'
  | 'log-out'
  | 'arrow-down'
  | 'arrow-up'
  | 'shield'
  | 'circle';

export const TYPE_GLYPHS: Readonly<Record<TechniqueTypeName, TypeGlyphName>> = {
  sweep: 'rotate-ccw',
  pass: 'chevrons-right',
  submission: 'lock',
  transition: 'arrow-left-right',
  escape: 'log-out',
  takedown: 'arrow-down',
  guard: 'shield',
  top: 'arrow-up',
  bottom: 'arrow-down',
  other: 'circle',
};

/**
 * Concept layer display names for the FULL range in concepts.md (1–12).
 * Single source of truth — the Why tab's badges and the graph's concept
 * filter must agree on the taxonomy (97 seeded concepts live in layers 9–12).
 */
export const LAYER_NAMES: Readonly<Record<number, string>> = {
  1: 'Axiom',
  2: 'Tools',
  3: 'Physics',
  4: 'Control',
  5: 'Guard',
  6: 'Attack',
  7: 'Tactics',
  8: 'Strategy',
  9: 'Training',
  10: 'Mind Game',
  11: 'Environment',
  12: 'Long Game',
};

/**
 * SM-2 quality labels, index = quality 0–5 (legacy quiz.py anchors). The
 * single source for both the Review grade buttons and the self-test rating.
 */
export const GRADE_LABELS = ['Blackout', 'Wrong', 'Almost', 'Hard', 'Good', 'Easy'] as const;

// ─── SRS status thresholds (§8, legacy load_srs_status semantics) ────────────

/**
 * Precedence order matters and `new` BEATS `due`:
 *   reps === 0                → 'new'
 *   next_review <= now        → 'due'
 *   interval > 21             → 'mastered'
 *   interval >= 7             → 'reviewing'
 *   otherwise                 → 'learning'
 */
export const SRS_MASTERED_MIN_INTERVAL_DAYS = 22; // interval > 21
export const SRS_REVIEWING_MIN_INTERVAL_DAYS = 7; // interval >= 7

/** SM-2 defaults — also the initial srs_state row for every new technique. */
export const SM2_DEFAULT_EASE = 2.5;
export const SM2_MIN_EASE = 1.3;
export const SM2_DEFAULT_INTERVAL_DAYS = 0;
export const SM2_DEFAULT_REPETITIONS = 0;

/**
 * The SM-2 date cap (owner decision 2026-10-30): no fold puts next_review
 * past 9999-12-31 00:00 UTC (an imported schedule is stored as imported until
 * its first advancing review, SPEC §9). Python's datetime stops at 9999-12-31
 * 23:59:59.999999 (legacy quiz.py raises OverflowError past it), so a
 * schedule the fold puts later on that day moves to its 00:00 UTC — the same
 * date in Paris — and nothing earlier changes. Midnight UTC, so every time
 * zone (UTC−12 to UTC+14) still reads a date in the year 9999: the day keys
 * (shared/day.ts) are 4-digit years, and the day's last instant was
 * 10000-01-01 east of UTC ("Next review today" on a capped card's hover
 * card). Unbounded, a card advanced on ~17 separate days got an
 * extended-year next_review ('+010173-…') that every pull refuses, and ~4
 * days later a JS Date overflow (toISOString throws).
 */
export const SM2_MAX_NEXT_REVIEW = '9999-12-31T00:00:00.000Z';

/**
 * Days from 1970-01-01 to 10000-01-01: from any review date an interval this
 * long lands past SM2_MAX_NEXT_REVIEW, so stopping the interval here changes
 * no next_review (already capped) and keeps interval_days a safe integer
 * (zod's int() refuses anything past 2^53, ~20 advances later).
 */
export const SM2_MAX_INTERVAL_DAYS = 2_932_897;

// ─── D1 limits (developers.cloudflare.com/d1/platform/limits) ────────────────

/**
 * D1's maximum string, BLOB or table row size, in bytes. A write past it
 * fails ("string or blob too big") whatever the retry: the Worker refuses
 * such a row up front, like a schema failure (§4.3).
 */
export const D1_MAX_ROW_BYTES = 2_000_000;

/**
 * D1 queries one Worker invocation may run on Workers Free (1,000 on Paid);
 * a db.batch() counts as one. Past it D1 throws "Too many API requests by
 * single Worker invocation", so one POST /api/sync answers only the ops that
 * fit (SYNC_OP_QUERY_BUDGET, worker/db.ts) and the device pushes the rest in
 * its next round.
 */
export const D1_QUERIES_PER_INVOCATION = 50;

/**
 * The most ops one push carries (§4): the Worker answers a prefix that fits
 * its query budget — about 7 graded cards or 12 edits — and the engine sends
 * the rest in its next round, so a long outbox never goes up whole.
 */
export const SYNC_PUSH_MAX_OPS = 20;

/**
 * The longest note Capture saves, in UTF-8 bytes: a policy limit at half of
 * D1's row limit, far above any real note. It keeps room for the AI proposal
 * stored on the same inbox row (well under 100 KB); a note past D1's own
 * limit could never sync.
 */
export const CAPTURE_TEXT_MAX_BYTES = 1_000_000;

// ─── Sync (§4) ───────────────────────────────────────────────────────────────

/**
 * Table → PK-columns map. THE single source for building WHERE clauses on the
 * server (F2) and Dexie keys on the client (F3) — both sides MUST use this.
 * Iteration order is parent-first so bulk upserts respect FK-ish ordering.
 */
export const SYNC_TABLES = {
  positions: ['id'],
  techniques: ['id'],
  concepts: ['id'],
  technique_concepts: ['technique_id', 'concept_id'],
  srs_state: ['technique_id'],
  review_log: ['id'],
  rehearsal_log: ['id'],
  inbox_items: ['id'],
  media: ['id'],
  graph_layout: ['position_id'],
  weekly_themes: ['week_start'],
  offmat_entries: ['scope', 'key'],
  rule_review_log: ['id'],
} as const satisfies Record<SyncTableName, readonly string[]>;

export const SYNC_TABLE_NAMES = Object.keys(SYNC_TABLES) as SyncTableName[];

/** Tables clients may write (srs_state is server-derived, §4.7). */
export const MUTATION_TABLE_NAMES: readonly MutationTableName[] = [
  'positions',
  'techniques',
  'concepts',
  'technique_concepts',
  'review_log',
  'rehearsal_log',
  'inbox_items',
  'media',
  'graph_layout',
  'weekly_themes',
  'offmat_entries',
  'rule_review_log',
];

/**
 * The append-only logs (§4 step 6): INSERT OR IGNORE by id — no LWW, no
 * revisions, no tombstone, and a replayed op echoes no stored row back.
 * Every other mutation table is LWW-merged. One list for the worker's insert
 * branch, its replay branch and the client's tombstone type
 * (`TombstoneTableName` excludes `AppendOnlyTableName`).
 */
export const APPEND_ONLY_TABLE_NAMES = [
  'review_log',
  'rehearsal_log',
  'rule_review_log',
] as const satisfies readonly SyncTableName[];
export type AppendOnlyTableName = (typeof APPEND_ONLY_TABLE_NAMES)[number];
export const APPEND_ONLY_TABLES: ReadonlySet<SyncTableName> = new Set<SyncTableName>(
  APPEND_ONLY_TABLE_NAMES,
);

/**
 * Tables whose LWW losers are NOT archived to `revisions` and raise no
 * SyncConflict (SPEC §4 step 5) — read by the worker's shouldArchiveRevision
 * and the client's conflict toasts alike. A layout coordinate has no history
 * value (archiving every two-device drag would flood `revisions` and toast
 * per drag), a weekly theme pick is simply replaced by the later pick, and an
 * off-mat input (one RPE, one distance) by the later edit.
 */
export const NO_REVISION_TABLES: ReadonlySet<SyncTableName> = new Set<SyncTableName>([
  'graph_layout',
  'weekly_themes',
  'offmat_entries',
]);

/** Incoming updated_at is clamped to server-now when beyond this skew (§4.4). */
export const SYNC_CLOCK_SKEW_MAX_MS = 5 * 60 * 1000;

/** Debounce after a local mutation before triggering a sync (§4). */
export const SYNC_DEBOUNCE_MS = 3000;

// ─── Training context (§7) ───────────────────────────────────────────────────

export const TRAINING_DAYS = ['Mon', 'Wed', 'Thu', 'Sat'] as const;
export type TrainingDay = (typeof TRAINING_DAYS)[number];

/** Same days as JS Date.getDay() indices (0 = Sunday). */
export const TRAINING_DAY_INDICES: readonly number[] = [1, 3, 4, 6];

/**
 * Weeks-on-track target (Phase 3 spec §2.5): active days per week — a day
 * with ≥ 1 review or rehearsal. Default = the training days + 1 (= 5); the
 * Settings stepper allows WEEKLY_TARGET_MIN..WEEKLY_TARGET_MAX, and
 * settingsStore.clampWeeklyTarget falls back to the default outside it.
 */
export const DEFAULT_WEEKLY_TARGET = TRAINING_DAY_INDICES.length + 1;
export const WEEKLY_TARGET_MIN = 1;
export const WEEKLY_TARGET_MAX = 7;

// ─── Auth (§5: in-app password, sessions, lockout) ───────────────────────────

/**
 * Client-side PBKDF2-SHA256 parameters. The expensive derivation runs in the
 * browser (Workers free tier has ~10ms CPU); the server only hashes the
 * derived key once. Changing any of these is a breaking KDF version bump.
 */
export const AUTH_KDF_VERSION = 1;
export const AUTH_KDF_ITERATIONS = 600_000;
export const AUTH_KDF_SALT = 'matmind|kdf|v1';
/** Enforced client-side only — the server never sees the raw password. */
export const AUTH_PASSWORD_MIN_LENGTH = 8;

/** Sliding session expiry, measured from last_seen_at. */
export const SESSION_TTL_DAYS = 180;
/** last_seen_at is rewritten only when older than this (write guard). */
export const SESSION_TOUCH_INTERVAL_MS = 60 * 60 * 1000;

/** Login lockout: this many failures within the window → 429 until it ends. */
export const AUTH_LOCKOUT_MAX_FAILURES = 5;
export const AUTH_LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
