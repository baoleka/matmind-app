/**
 * THE off-mat entry contract (SPEC §3 `offmat_entries`): which (scope, key)
 * pairs exist and what value each one holds. Shared by the client writer
 * (`app/db/offmat.ts`), the strict push schema (`schemas.ts`, so this file
 * sits in the entry chunk — keep it small) and every reader.
 *
 * One row = one user input, so two devices editing different inputs of the
 * same week never overwrite each other under the table's last-writer-wins.
 * A value is the canonical JSON text of ONE scalar (`JSON.stringify` of the
 * parsed value equals the stored text); the JSON `null` clears an input.
 *
 * Scopes: a week's local Monday `YYYY-MM-DD` | `profile` | `comp:<ULID>`.
 * The `profile` scope is the athlete profile, shared by Off the mat and the
 * Rules section (`belt`, `born`, `masters`).
 * The registry is append-only and may only widen: an older PWA bundle's honest
 * writes must stay valid on a newer Worker.
 *
 * Imports only `./day` (import-free) on purpose.
 */
import { isDayKey, isMondayKey } from './day';

// ─── Ids ─────────────────────────────────────────────────────────────────────

/** The five off-mat sessions of a week, in plan order. */
export const OFF_SESSION_IDS = ['run1', 'run2', 'hiit', 'force1', 'force2'] as const;
export type OffSessionId = (typeof OFF_SESSION_IDS)[number];

export const RUN_IDS = ['run1', 'run2'] as const;
export type RunId = (typeof RUN_IDS)[number];

export const FORCE_IDS = ['force1', 'force2'] as const;
export type ForceId = (typeof FORCE_IDS)[number];

/** The four club slots (their day and hours live in the profile). */
export const CLUB_IDS = ['s1', 's2', 's3', 's4'] as const;
export type ClubId = (typeof CLUB_IDS)[number];

/** The bodyweight strength circuit, in circuit order. */
export const FORCE_EXERCISE_IDS = [
  'neckBridge',
  'oneLegBridge',
  'pushUp',
  'pull',
  'sidePlank',
  'neckHold',
] as const;
export type ForceExerciseId = (typeof FORCE_EXERCISE_IDS)[number];

export const PULL_VARIANTS = ['pullup', 'row'] as const;
export type PullVariant = (typeof PULL_VARIANTS)[number];

/**
 * Appended, never reordered (the registry only widens; index 0 is the fold's
 * default): the Rules section added ADCC Open and Grappling Industries.
 */
export const COMP_TYPE_IDS = [
  'ibjjf-gi',
  'ibjjf-nogi',
  'fj-open',
  'jjif',
  'adcc-open',
  'grappling-gi',
  'grappling-nogi',
] as const;
export type CompTypeId = (typeof COMP_TYPE_IDS)[number];

export const COMP_STATES = ['active', 'archived', 'deleted'] as const;
export type CompState = (typeof COMP_STATES)[number];

/** Checklist items: p = D-21…D-15, d = D-14…D-8, a = taper, j = D-Day. */
export const COMP_CHECK_IDS = [
  'p1',
  'p2',
  'p3',
  'd1',
  'a1',
  'a2',
  'a3',
  'a4',
  'a5',
  'j1',
  'j2',
  'j3',
  'j4',
  'j5',
] as const;
export type CompCheckId = (typeof COMP_CHECK_IDS)[number];

export const COMP_PLAN_IDS = ['entry', 'target1', 'target2', 'exit'] as const;
export type CompPlanId = (typeof COMP_PLAN_IDS)[number];

/**
 * The athlete profile's belt (the Rules section, SPEC §7 "Rules"): adult ranks
 * only. Spelled here, not imported, to keep this module import-free; a test
 * pins it equal to `shared/rules/types.ts` BELTS.
 */
export const PROFILE_BELTS = ['white', 'blue', 'purple', 'brown', 'black'] as const;
export type ProfileBelt = (typeof PROFILE_BELTS)[number];

/**
 * What stands in until the athlete picks a belt (owner decision 2026-12-23): the
 * one everybody starts on. The drawn belt and the Rules read it. Nothing stores
 * it by itself, so "not set" stays not set; a Save of the Rules' division sheet
 * stores the belt that sheet shows, this one included.
 */
export const DEFAULT_BELT: ProfileBelt = 'white';

/** Year of birth bounds (adult and masters divisions). */
export const BORN_MIN = 1930;
export const BORN_MAX = 2015;

/** Distances are logged for at most this many 4-minute intervals. */
export const MAX_RUN_INTERVALS = 6;

export const NOTES_MAX = 4000;
export const PLAN_TEXT_MAX = 600;
export const COMP_NAME_MAX = 80;

/**
 * Cap on a stored value's TEXT (the strict push schema's `.max`). JSON escapes
 * can grow a 4000-unit note up to six-fold, so the cap sits well above it;
 * the per-key rules bound the decoded value.
 */
export const OFFMAT_VALUE_TEXT_MAX = 24_576;

// ─── Scopes ──────────────────────────────────────────────────────────────────

export type OffmatScopeKind = 'week' | 'profile' | 'comp';

export const PROFILE_SCOPE = 'profile';
const COMP_PREFIX = 'comp:';
/** A ULID: 26 Crockford base-32 characters (no I, L, O, U). */
const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** The scope of the competition with this ULID. */
export function compScope(ulid: string): string {
  return `${COMP_PREFIX}${ulid}`;
}

/** A scope's kind, or null when it is not a valid off-mat scope. */
export function offmatScopeKind(scope: string): OffmatScopeKind | null {
  if (scope === PROFILE_SCOPE) return 'profile';
  if (scope.startsWith(COMP_PREFIX)) {
    return ULID_RE.test(scope.slice(COMP_PREFIX.length)) ? 'comp' : null;
  }
  return isMondayKey(scope) ? 'week' : null;
}

// ─── Value rules ─────────────────────────────────────────────────────────────

export type OffmatValue = number | string | boolean;
type Rule = (value: unknown) => boolean;

const int =
  (min: number, max: number): Rule =>
  (v) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const num =
  (min: number, max: number): Rule =>
  (v) =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const yes: Rule = (v) => v === true;
/** Text is never empty (an empty input clears: the canonical clear is null). */
const text =
  (max: number): Rule =>
  (v) =>
    typeof v === 'string' && v.trim() !== '' && v.length <= max;
const oneOf =
  (values: readonly string[]): Rule =>
  (v) =>
    typeof v === 'string' && values.includes(v);
const clock: Rule = (v) => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
const day: Rule = (v) => typeof v === 'string' && isDayKey(v);

const WEEK_RULES = new Map<string, Rule>();
for (const id of OFF_SESSION_IDS) {
  // The weekday it was done: 0 = Monday … 6 = Sunday.
  WEEK_RULES.set(`done.${id}`, int(0, 6));
  WEEK_RULES.set(`rpe.${id}`, int(1, 10));
}
for (const id of CLUB_IDS) WEEK_RULES.set(`rpe.${id}`, int(1, 10));
WEEK_RULES.set('deload', yes);
WEEK_RULES.set('notes', text(NOTES_MAX));
for (const id of RUN_IDS) {
  WEEK_RULES.set(`hill.${id}`, yes);
  for (let i = 0; i < MAX_RUN_INTERVALS; i += 1) WEEK_RULES.set(`dist.${id}.${i}`, int(1, 2500));
  WEEK_RULES.set(`hr.${id}.end`, int(30, 250));
  WEEK_RULES.set(`hr.${id}.after`, int(30, 250));
}
WEEK_RULES.set('hiit.rounds', int(4, 12));
WEEK_RULES.set('hiit.blocks', int(1, 4));
for (const id of FORCE_IDS) {
  // 0 is a count (none managed): the planner took it, and the readers skip it.
  for (const ex of FORCE_EXERCISE_IDS) WEEK_RULES.set(`force.${id}.${ex}`, int(0, 999));
  WEEK_RULES.set(`force.${id}.pullVariant`, oneOf(PULL_VARIANTS));
}
WEEK_RULES.set('weight.fasted', num(30, 250));
WEEK_RULES.set('weight.afternoon', num(30, 250));

const PROFILE_RULES = new Map<string, Rule>();
for (const id of CLUB_IDS) {
  PROFILE_RULES.set(`club.${id}.day`, int(0, 6));
  PROFILE_RULES.set(`club.${id}.start`, clock);
  PROFILE_RULES.set(`club.${id}.end`, clock);
}
PROFILE_RULES.set('spar', oneOf(CLUB_IDS));
PROFILE_RULES.set('fcmax', int(100, 250));
PROFILE_RULES.set('gi', num(0.5, 5));
// The athlete as the rules see them (shared by Off the mat and Rules, §3).
PROFILE_RULES.set('belt', oneOf(PROFILE_BELTS));
PROFILE_RULES.set('born', int(BORN_MIN, BORN_MAX));
PROFILE_RULES.set('masters', yes);

const COMP_RULES = new Map<string, Rule>();
COMP_RULES.set('name', text(COMP_NAME_MAX));
COMP_RULES.set('date', day);
COMP_RULES.set('type', oneOf(COMP_TYPE_IDS));
COMP_RULES.set('state', oneOf(COMP_STATES));
for (const id of COMP_CHECK_IDS) COMP_RULES.set(`check.${id}`, yes);
for (const id of COMP_PLAN_IDS) COMP_RULES.set(`plan.${id}`, text(PLAN_TEXT_MAX));
COMP_RULES.set('result', text(PLAN_TEXT_MAX));

const RULES: Record<OffmatScopeKind, ReadonlyMap<string, Rule>> = {
  week: WEEK_RULES,
  profile: PROFILE_RULES,
  comp: COMP_RULES,
};

/** Every key of a scope kind, in registry order (tests pin the list). */
export function offmatKeys(kind: OffmatScopeKind): string[] {
  return [...RULES[kind].keys()];
}

function ruleFor(scope: string, key: string): Rule | null {
  const kind = offmatScopeKind(scope);
  return kind === null ? null : (RULES[kind].get(key) ?? null);
}

/** True when `key` exists for `scope`'s kind. */
export function isOffmatKey(scope: string, key: string): boolean {
  return ruleFor(scope, key) !== null;
}

// ─── Canonical text ──────────────────────────────────────────────────────────

/**
 * The canonical stored text of `value` for (scope, key) — THE writer's only
 * way to build a value, and the same rule the strict push schema checks, so a
 * queued op can never dead-letter. Whitespace-only text clears (null).
 * Throws a RangeError for an unknown scope or key, or a value its rule
 * rejects, BEFORE anything is written.
 */
export function offmatValueText(scope: string, key: string, value: OffmatValue | null): string {
  const rule = ruleFor(scope, key);
  if (rule === null) throw new RangeError(`offmat: unknown entry ${scope} / ${key}`);
  if (value === null || (typeof value === 'string' && value.trim() === '')) return 'null';
  if (!rule(value)) {
    throw new RangeError(`offmat: ${JSON.stringify(value)} is not a valid ${key}`);
  }
  return JSON.stringify(value);
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/**
 * The strict check (push schema): a known (scope, key), text that parses, a
 * value its rule accepts (or null), and canonical text — `" 8"`, `"8.0"` and
 * `"1e1"` are refused.
 */
export function isOffmatEntryText(scope: string, key: string, text: string): boolean {
  if (text.length > OFFMAT_VALUE_TEXT_MAX) return false;
  const rule = ruleFor(scope, key);
  if (rule === null) return false;
  const parsed = parseJson(text);
  if (!parsed.ok) return false;
  if (parsed.value !== null && !rule(parsed.value)) return false;
  return JSON.stringify(parsed.value) === text;
}

/**
 * The tolerant read: the stored value, or null when the row is unknown,
 * malformed or out of range (a newer device's key, a corrupted row). Readers
 * treat null as "not set" and never throw.
 */
export function readOffmatValue(scope: string, key: string, text: string): OffmatValue | null {
  const rule = ruleFor(scope, key);
  if (rule === null) return null;
  const parsed = parseJson(text);
  if (!parsed.ok || parsed.value === null || !rule(parsed.value)) return null;
  return parsed.value as OffmatValue;
}
