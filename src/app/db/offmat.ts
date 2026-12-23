/**
 * Off the mat on this device (SPEC §3 `offmat_entries`, §7 "Off the mat"):
 * the writer, the debounced drafts of typed inputs, and the loaders. A module
 * of its own, loaded only with the screens that use it (Off the mat, the
 * Rules, Today's cards, Settings): repo.ts is on the graph's budgeted load
 * path (§13).
 *
 * Every write goes through `offmatValueText` (shared/offmatEntry.ts), the
 * same rule the strict push schema checks, so a queued op never dead-letters;
 * a value its rule refuses throws a RangeError BEFORE anything is written.
 */
import {
  compScope,
  offmatValueText,
  PROFILE_SCOPE,
  readOffmatValue,
  type CompState,
  type CompTypeId,
  type OffmatValue,
  type OffSessionId,
  type ProfileBelt,
} from '../../shared/offmatEntry';
import type { OffmatEntryRow } from '../../shared/types';
import { notifyLocalMutation } from '../sync/engine';
import { getDb, pkToKey } from './dexie';
import { newUlid, queueInTxn } from './repo';

/** One input to write. `value: null` clears it. */
export interface OffmatWrite {
  scope: string;
  key: string;
  value: OffmatValue | null;
  /**
   * A default (the RPE filed with a tick): written only while the input holds
   * no value here, and stamped so that it never beats a real value anywhere —
   * at the epoch when this device has no row, 1 ms after a cleared one. A
   * device that has not pulled yet would otherwise fill its default over the
   * value the other device logged.
   */
  ifAbsent?: boolean;
}

/** A default with no row here: older than any real edit on any device. */
const EPOCH = '1970-01-01T00:00:00.000Z';

interface PreparedWrite extends OffmatWrite {
  text: string;
}

/** The instant `ms` milliseconds after `iso`. */
function instantAfter(iso: string, ms = 1): string {
  return new Date(Date.parse(iso) + ms).toISOString();
}

/**
 * The transaction: per row, in order —
 * - `ifAbsent` skips an input that already holds a value, else stamps weakly;
 * - an unchanged value, or clearing an input that was never set, writes nothing;
 * - a still-pending op for the same input is coalesced (deleted; the outbox
 *   key is not table-namespaced, so only `offmat_entries` ops go);
 * - a real edit's `updated_at` is at least 2 ms past the stored row's: losers
 *   are dropped silently (NO_REVISION_TABLES, §4 step 5), so a device whose
 *   clock trails the stored edit would otherwise lose its later edit and never
 *   converge; a default over a cleared row takes the 1 ms between, so it never
 *   ties a real edit made over the same row on another device (review 3).
 * Returns how many inputs were queued.
 */
async function writeEntries(prepared: readonly PreparedWrite[], now: Date): Promise<number> {
  if (prepared.length === 0) return 0;
  const at = now.toISOString();
  const db = getDb();
  const queued = new Set<string>();
  await db.transaction('rw', [db.offmat_entries, db.outbox], async () => {
    for (const { scope, key, text, ifAbsent } of prepared) {
      const pk: [string, string] = [scope, key];
      const existing = await db.offmat_entries.get(pk);
      if (ifAbsent === true && existing !== undefined && existing.value !== 'null') continue;
      if (existing === undefined ? text === 'null' : existing.value === text) continue;
      let updated_at: string;
      if (ifAbsent === true) {
        updated_at = existing === undefined ? EPOCH : instantAfter(existing.updated_at);
      } else {
        const floor = existing === undefined ? null : instantAfter(existing.updated_at, 2);
        updated_at = floor !== null && floor > at ? floor : at;
      }
      const pending = await db.outbox.where('pkKey').equals(pkToKey(pk)).toArray();
      for (const entry of pending) {
        if (entry.table === 'offmat_entries') await db.outbox.delete(entry.opId);
      }
      await queueInTxn(db, 'offmat_entries', pk, { scope, key, value: text, updated_at }, at);
      queued.add(pkToKey(pk));
    }
  });
  if (queued.size > 0) notifyLocalMutation();
  return queued.size;
}

/**
 * Write inputs in ONE transaction over the mirror and the outbox; returns how
 * many inputs were queued. Every value is canonicalised first, so a refused
 * one throws a RangeError before anything is written. A default yields to a
 * typed value still waiting for its write. A direct write is the newest word
 * on its input: the draft waiting for it steps aside — and comes back, to be
 * tried again, should the write fail (review 3).
 */
export async function setOffmatEntries(
  writes: readonly OffmatWrite[],
  now: Date = new Date(),
): Promise<number> {
  const prepared = writes
    .filter((write) => write.ifAbsent !== true || !drafts.has(draftKey(write.scope, write.key)))
    .map((write) => ({ ...write, text: offmatValueText(write.scope, write.key, write.value) }));
  const replaced: { id: string; draft: Draft }[] = [];
  for (const write of prepared) {
    if (write.ifAbsent === true) continue;
    const id = draftKey(write.scope, write.key);
    const draft = drafts.get(id);
    if (draft === undefined) continue;
    stopTimer(draft);
    drafts.delete(id);
    replaced.push({ id, draft });
  }
  try {
    return await writeEntries(prepared, now);
  } catch (error) {
    for (const { id, draft } of replaced) {
      // Unless a newer draft was typed meanwhile: that one is the latest word.
      if (drafts.has(id)) continue;
      drafts.set(id, draft);
      retry(id, draft);
    }
    throw error;
  }
}

// ─── Shortcuts ───────────────────────────────────────────────────────────────

/**
 * Tick a session done on `weekday` (0 = Monday) of the week `monday`, with
 * its default RPE unless one is already logged.
 */
export function markSessionDone(
  monday: string,
  session: OffSessionId,
  weekday: number,
  defaultRpe: number,
  now?: Date,
): Promise<number> {
  return setOffmatEntries(
    [
      { scope: monday, key: `done.${session}`, value: weekday },
      { scope: monday, key: `rpe.${session}`, value: defaultRpe, ifAbsent: true },
    ],
    now,
  );
}

/**
 * Untick a session. Its log (RPE, distances…) stays, as it was typed — and so
 * does the default RPE the tick filed: a week counts an off-mat RPE only
 * beside its tick (`weekHasData`, max review run 2, offmat.ts:160).
 */
export function clearSessionDone(
  monday: string,
  session: OffSessionId,
  now?: Date,
): Promise<number> {
  return setOffmatEntries([{ scope: monday, key: `done.${session}`, value: null }], now);
}

/**
 * The timer's "Log to my week": tick the session, its default RPE unless one
 * is logged, and for HIIT the rounds and blocks SET (the caller passes the
 * configured counts — a block skipped with "Next step" is still filed: SPEC
 * §7, "the rounds and blocks set"; max review run 2, offmat.ts:165).
 */
export function logTimerToWeek(
  monday: string,
  session: OffSessionId,
  weekday: number,
  defaultRpe: number,
  hiit: { rounds: number; blocks: number } | null,
  now?: Date,
): Promise<number> {
  const writes: OffmatWrite[] = [
    { scope: monday, key: `done.${session}`, value: weekday },
    { scope: monday, key: `rpe.${session}`, value: defaultRpe, ifAbsent: true },
  ];
  if (hiit !== null) {
    // Counts outside their rules (not a whole number in range) are left out,
    // never the tick.
    for (const [key, value] of [
      ['hiit.rounds', hiit.rounds],
      ['hiit.blocks', hiit.blocks],
    ] as const) {
      if (holdsValue(monday, key, value)) writes.push({ scope: monday, key, value });
    }
  }
  return setOffmatEntries(writes, now);
}

/** Whether the rule of (scope, key) takes `value` as a value: not refused, not a clear. */
function holdsValue(scope: string, key: string, value: OffmatValue): boolean {
  try {
    return offmatValueText(scope, key, value) !== 'null';
  } catch {
    return false;
  }
}

/** A new active competition under its own `comp:<ULID>` scope; returns the scope. */
export async function createCompetition(
  competition: { name: string; date: string; type: CompTypeId },
  now?: Date,
): Promise<string> {
  const scope = compScope(newUlid());
  await setOffmatEntries(
    [
      { scope, key: 'name', value: competition.name },
      { scope, key: 'date', value: competition.date },
      { scope, key: 'type', value: competition.type },
      { scope, key: 'state', value: 'active' },
    ],
    now,
  );
  return scope;
}

/** Archive (kept as history) or delete (hidden everywhere) a competition: one row. */
export function setCompetitionState(scope: string, state: CompState, now?: Date): Promise<number> {
  return setOffmatEntries([{ scope, key: 'state', value: state }], now);
}

// ─── Drafts (typed inputs) ───────────────────────────────────────────────────

/** How long a typed input rests before it is written. */
export const DRAFT_DELAY_MS = 700;
/** Failed writes a draft retries by itself; then it waits for a blur, a week change or a hide. */
const DRAFT_RETRIES = 6;
/** The longest wait between two tries (the first waits 2 × DRAFT_DELAY_MS, then doubles). */
const DRAFT_RETRY_MAX_MS = 30_000;

interface Draft {
  write: OffmatWrite;
  /** The rest (or retry) timer; null once a flush has taken the draft. */
  timer: ReturnType<typeof setTimeout> | null;
  /** Failed writes so far. */
  failures: number;
  /**
   * The write taking this draft now: every flush asking for it meanwhile (a
   * week change and the field's unmount, a blur) shares it, so one failed
   * moment is one failure, never two or three (review 4).
   */
  flushing: Promise<boolean> | null;
}

const drafts = new Map<string, Draft>();
let flushHooked = false;

/** Why a drafts flush did not save: its write failed (kept, tried again), or its rule refused a draft (dropped). */
export type OffmatFlushFailure = 'failed' | 'refused';

let flushReporter: ((failure: OffmatFlushFailure) => void) | null = null;

/**
 * Who says a flush did not save — the screen's toast (screens/offmat/
 * offmatWrite.ts): SPEC §7 promises "a failed write, a failed draft flush
 * included, says so". Told of every failed flush something asked for — the
 * rest timer, a blur, a field going away, a week change, the page hiding —
 * awaited or not (only a blur's was: the rest, the hide and the week change
 * failed in a console line; max review run 2, offmat.ts:298), and of every
 * draft its rule refuses (offmat.ts:355). A draft's own retries stay quiet.
 * Returns the unregister.
 */
export function registerOffmatFlushReporter(
  report: (failure: OffmatFlushFailure) => void,
): () => void {
  flushReporter = report;
  return () => {
    if (flushReporter === report) flushReporter = null;
  };
}

function draftKey(scope: string, key: string): string {
  return `${scope}\u001f${key}`;
}

/** Leaving the page or hiding it writes what is still typed (best effort). */
function hookFlush(): void {
  if (flushHooked || typeof document === 'undefined' || typeof window === 'undefined') return;
  flushHooked = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushOffmatDrafts();
  });
  window.addEventListener('pagehide', () => {
    void flushOffmatDrafts();
  });
}

function stopTimer(draft: Draft): void {
  if (draft.timer !== null) clearTimeout(draft.timer);
  draft.timer = null;
}

/** A write of the draft failed: try it again by itself, a little later each time (review 3). */
function retry(id: string, draft: Draft): void {
  stopTimer(draft);
  draft.failures += 1;
  if (draft.failures > DRAFT_RETRIES) return;
  const delay = Math.min(DRAFT_DELAY_MS * 2 ** draft.failures, DRAFT_RETRY_MAX_MS);
  draft.timer = setTimeout(() => {
    void flushDrafts([id], { quiet: true });
  }, delay);
}

/**
 * Keep a typed value and write it once typing rests for DRAFT_DELAY_MS — the
 * last value wins. With `hold`, no rest timer: the draft waits for a flush —
 * a number field's blur, Enter or unmount, a week change, the page hiding —
 * so a number is not written half-typed (unless the page hides mid-typing),
 * yet never lost when its field goes away (review of section 3). The scope is the one given NOW:
 * navigating to another week before the write still files the value under
 * the week it was typed in.
 */
export function draftOffmatEntry(write: OffmatWrite, options: { hold?: boolean } = {}): void {
  hookFlush();
  const id = draftKey(write.scope, write.key);
  const previous = drafts.get(id);
  if (previous !== undefined) stopTimer(previous);
  const draft: Draft = { write, timer: null, failures: 0, flushing: null };
  if (options.hold !== true) {
    draft.timer = setTimeout(() => {
      void flushOffmatDrafts([id]);
    }, DRAFT_DELAY_MS);
  }
  drafts.set(id, draft);
}

/** Drop the draft waiting for (scope, key), unwritten: Escape, or text its rule refuses. */
export function dropOffmatDraft(scope: string, key: string): void {
  const id = draftKey(scope, key);
  const draft = drafts.get(id);
  if (draft === undefined) return;
  stopTimer(draft);
  drafts.delete(id);
}

/** Write the draft waiting for (scope, key) now: `flushOffmatDrafts` for one input. */
export function flushOffmatDraft(scope: string, key: string): Promise<boolean> {
  return flushOffmatDrafts([draftKey(scope, key)]);
}

/**
 * The draft still waiting for (scope, key), if any — until its write commits,
 * so a field mounting mid-flush starts from the typed text, never the old one.
 */
export function pendingDraft(scope: string, key: string): OffmatWrite | null {
  return drafts.get(draftKey(scope, key))?.write ?? null;
}

/**
 * Write the waiting drafts now (all of them, or the ids given) in one call.
 * Called on blur, before archiving, when the week changes and when the page
 * hides. Never throws; resolves false when a draft was not saved — its write
 * failed, or its rule refused it — and tells the reporter
 * (`registerOffmatFlushReporter`):
 * - a draft its rule refuses is dropped alone (warned), the others are written
 *   (it resolved true, as if saved: max review run 2, offmat.ts:355);
 * - each written draft leaves the map only if no newer draft replaced it
 *   while the write was in flight;
 * - a failed write keeps every draft of the batch, and each tries again by
 *   itself, later each time (`retry`), as well as at the next flush.
 */
export function flushOffmatDrafts(ids?: readonly string[]): Promise<boolean> {
  return flushDrafts(ids, { quiet: false });
}

/** `flushOffmatDrafts`; `quiet`: a draft's own retry, which tells no failed write. */
async function flushDrafts(
  ids: readonly string[] | undefined,
  { quiet }: { quiet: boolean },
): Promise<boolean> {
  const batch: { id: string; draft: Draft; prepared: PreparedWrite }[] = [];
  const waiting: Promise<boolean>[] = [];
  let refused = false;
  for (const id of ids ?? [...drafts.keys()]) {
    const draft = drafts.get(id);
    if (draft === undefined) continue;
    if (draft.flushing !== null) {
      waiting.push(draft.flushing);
      continue;
    }
    stopTimer(draft);
    const { scope, key, value } = draft.write;
    let text: string;
    try {
      text = offmatValueText(scope, key, value);
    } catch (error) {
      console.warn('off-mat draft refused', error);
      drafts.delete(id);
      refused = true;
      continue;
    }
    batch.push({ id, draft, prepared: { ...draft.write, text } });
  }
  let saved = true;
  if (batch.length > 0) {
    const shared = writeEntries(
      batch.map((b) => b.prepared),
      new Date(),
    ).then(
      () => true,
      (error: unknown) => {
        console.warn('off-mat drafts not saved; kept, to be tried again', error);
        return false;
      },
    );
    const settled = shared.then((ok) => {
      for (const { id, draft } of batch) {
        draft.flushing = null;
        if (drafts.get(id) !== draft) continue; // a newer draft replaced it
        if (ok) drafts.delete(id);
        else retry(id, draft);
      }
      return ok;
    });
    for (const { draft } of batch) draft.flushing = settled;
    saved = await settled;
  }
  const others = await Promise.all(waiting);
  const written = saved && others.every(Boolean);
  if (refused) flushReporter?.('refused');
  if (!written && !quiet) flushReporter?.('failed');
  return written && !refused;
}

/** Test seam: drop every draft without writing it. */
export function resetOffmatDraftsForTesting(): void {
  for (const draft of drafts.values()) stopTimer(draft);
  drafts.clear();
}

/** Test seam: every waiting draft has spent its own tries (it waits for a flush). */
export function exhaustOffmatRetriesForTesting(): void {
  for (const draft of drafts.values()) {
    stopTimer(draft);
    draft.failures = DRAFT_RETRIES;
  }
}

// ─── Loaders ─────────────────────────────────────────────────────────────────

/** Every off-mat row on this device (the screen folds them once per change). */
export function loadOffmatRows(): Promise<OffmatEntryRow[]> {
  return getDb().offmat_entries.toArray();
}

/**
 * The rows from the week `monday` on: that week and later ones, every
 * competition and the profile — week keys (digits) sort before `comp:` and
 * `profile`, so one indexed range holds them all (Today's card).
 */
export function loadOffmatRowsFrom(monday: string): Promise<OffmatEntryRow[]> {
  return getDb().offmat_entries.where('scope').aboveOrEqual(monday).toArray();
}

/** The belt picked (Settings, or the Rules' division sheet); null until one is. */
export async function loadProfileBelt(): Promise<ProfileBelt | null> {
  const row = await getDb().offmat_entries.get([PROFILE_SCOPE, 'belt']);
  if (row === undefined) return null;
  // Its rule lets only a PROFILE_BELTS value through; anything else reads null.
  return readOffmatValue(PROFILE_SCOPE, 'belt', row.value) as ProfileBelt | null;
}
