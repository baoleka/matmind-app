/**
 * [F3] Local-first repository (SPEC §4, §7).
 *
 * Reads: typed useLiveQuery hooks. Every read excludes tombstoned rows
 * (deleted_at) AND techniques of tombstoned positions; srs_state is
 * LEFT-JOINed — a missing row is treated as a brand-new card (§3).
 *
 * Writes: every mutation upserts the mirror table AND appends an outbox
 * entry in one Dexie rw transaction, then pings the sync engine (3s
 * debounce). Deletes are tombstone upserts — there is NO delete op.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { monotonicFactory } from 'ulid';
import {
  SM2_DEFAULT_EASE,
  SM2_DEFAULT_INTERVAL_DAYS,
  SM2_DEFAULT_REPETITIONS,
  type AppendOnlyTableName,
} from '../../shared/constants';
import { isReviewCard, resolveTypeWrite, type TypeWrite } from '../../shared/reviewCard';
import { foldSrs, seedOf } from '../../shared/sm2';
import { weekKeyOf } from '../../shared/day';
import { stampAfter } from '../../shared/instant';
import {
  canAdvanceSrs,
  masteryMark,
  sortMarks,
  srsStatus,
  type MasteryMark,
} from '../../shared/srs';
import type {
  BoolInt,
  ConceptRow,
  InboxItemRow,
  InboxSource,
  InboxStatus,
  MediaOwnerKind,
  MediaRow,
  MutationRow,
  MutationTableName,
  PositionKind,
  PositionRow,
  RehearsalMode,
  ReviewLogRow,
  SrsStateRow,
  SrsStatus,
  SyncPk,
  TechniqueRow,
} from '../../shared/types';
import type { ParsedVideo } from '../../shared/video';
import { themePositionIdsText } from '../../shared/weeklyTheme';
import { notifyLocalMutation } from '../sync/engine';
import {
  getDb,
  layoutRowsToBackfill,
  mirrorTable,
  pkToKey,
  type AnyMutationRow,
  type AnySyncRow,
  type MatMindDb,
} from './dexie';

/** Monotonic ULIDs: same-millisecond ids still sort by creation order. */
export const newUlid: () => string = monotonicFactory();

const nowIso = (): string => new Date().toISOString();

/** Legacy worst-child severity — re-exported from shared srs.ts (the single
 * definition; the name is kept for existing consumers). */
export { SRS_SEVERITY } from '../../shared/srs';

// ─── Small helpers ───────────────────────────────────────────────────────────

function isAlive(row: { deleted_at: string | null }): boolean {
  return row.deleted_at === null;
}

function stripSeq<T extends { updated_seq?: number }>(row: T): Omit<T, 'updated_seq'> {
  const copy: T = { ...row };
  delete copy.updated_seq;
  return copy;
}

function defaultSrsRow(techniqueId: string, now: string): SrsStateRow {
  return {
    technique_id: techniqueId,
    ease_factor: SM2_DEFAULT_EASE,
    interval_days: SM2_DEFAULT_INTERVAL_DAYS,
    repetitions: SM2_DEFAULT_REPETITIONS,
    next_review: now,
    last_review: null,
    seed_ease_factor: SM2_DEFAULT_EASE,
    seed_interval_days: SM2_DEFAULT_INTERVAL_DAYS,
    seed_repetitions: SM2_DEFAULT_REPETITIONS,
    seed_next_review: now,
    seed_last_review: null,
    updated_at: now,
  };
}

/**
 * Upsert mirror row + outbox entry. MUST run inside a 'rw' transaction that
 * covers the mirror table and outbox. baseUpdatedAt = the mirror row's
 * updated_at BEFORE this write (chains correctly across offline edits so the
 * server sees no false conflicts — save one: after a differing tie the
 * server re-stamps the winner, and the winning device's next write built on
 * it before pulling that reads as a conflict, SPEC §4 step 5). Exported for
 * the db layer's own lazy
 * modules (`db/merge.ts`), which stay out of this module's chunks.
 */
export async function queueInTxn(
  db: MatMindDb,
  table: MutationTableName,
  pk: SyncPk,
  row: AnyMutationRow,
  now: string,
): Promise<void> {
  const mirror = mirrorTable(db, table);
  const existing = await mirror.get(pk);
  const baseUpdatedAt = existing && 'updated_at' in existing ? existing.updated_at : null;
  await mirror.put(row as AnySyncRow);
  await db.outbox.put({
    opId: newUlid(),
    table,
    pk,
    row,
    baseUpdatedAt,
    queuedAt: now,
    pkKey: pkToKey(pk),
  });
}

// ─── Generic mutation helpers ────────────────────────────────────────────────

/**
 * Tables that carry deleted_at (the append-only logs, `APPEND_ONLY_TABLE_NAMES`,
 * cannot be tombstoned; graph_layout has no tombstone — liveness follows the
 * position row — a week's weekly_themes row is replaced, never deleted, and
 * an off-mat input is cleared by the JSON null, §4).
 */
export type TombstoneTableName = Exclude<
  MutationTableName,
  AppendOnlyTableName | 'graph_layout' | 'weekly_themes' | 'offmat_entries'
>;

/** Tombstone delete: upsert with deleted_at set (there is NO delete op). */
export async function tombstoneLocal(table: TombstoneTableName, pk: SyncPk): Promise<void> {
  const db = getDb();
  await db.transaction('rw', [mirrorTable(db, table), db.outbox], async () => {
    const existing = await mirrorTable(db, table).get(pk);
    if (!existing) return;
    // After the row it deletes, as this device holds it (`stampAfter`).
    const now = stampAfter(nowIso(), existing as { updated_at?: string });
    const row = {
      ...stripSeq(existing),
      updated_at: now,
      deleted_at: now,
    } as AnyMutationRow;
    await queueInTxn(db, table, pk, row, now);
  });
  notifyLocalMutation();
}

// ─── Content mutations (§7 editors) ──────────────────────────────────────────

export interface TechniqueInput {
  id: string;
  position_id: string;
  name: string;
  type?: string | null;
  /**
   * A form's type write, resolved against the row AS STORED in the write's
   * transaction (`resolveTypeWrite`); wins over `type`. The editor's save:
   * its snapshot is from mount time, and a Review-card switch flipped
   * elsewhere since must not be silently reverted.
   */
  typeWrite?: TypeWrite;
  leads_to?: string | null;
  trigger?: string | null;
  priority?: number | null;
  cue?: string | null;
  gi_only?: BoolInt;
  in_gameplan?: BoolInt;
  notes_md?: string;
  sort_order?: number;
}

/**
 * The `type` a `writeTechnique` stores over `existing` (the row as stored in
 * its transaction): a `typeWrite` resolves against the STORED type — `null`
 * included (most cards are untyped: `??` would read it as "no row" and write
 * the form's snapshot back) — and only a missing row falls back to what the
 * form showed; else `type`, else the stored type kept.
 */
export function storedTypeFor(
  input: Pick<TechniqueInput, 'type' | 'typeWrite'>,
  existing: Pick<TechniqueRow, 'type'> | undefined,
): string | null {
  if (input.typeWrite !== undefined) {
    const base = existing !== undefined ? existing.type : input.typeWrite.shown;
    return resolveTypeWrite(input.typeWrite, base);
  }
  if (input.type !== undefined) return input.type;
  return existing?.type ?? null;
}

/**
 * Upsert a technique. Creating one also creates its default srs_state row
 * (next_review = now — legacy `sync_cards` semantics, §3). Omitted fields
 * keep their existing values.
 */
export async function writeTechnique(input: TechniqueInput): Promise<MutationRow<'techniques'>> {
  const db = getDb();
  const now = nowIso();
  let result: MutationRow<'techniques'> | null = null;
  await db.transaction('rw', [db.techniques, db.srs_state, db.outbox], async () => {
    const existing = await db.techniques.get(input.id);
    const at = stampAfter(now, existing);
    const row: MutationRow<'techniques'> = {
      id: input.id,
      position_id: input.position_id,
      name: input.name,
      type: storedTypeFor(input, existing),
      leads_to: input.leads_to !== undefined ? input.leads_to : (existing?.leads_to ?? null),
      trigger: input.trigger !== undefined ? input.trigger : (existing?.trigger ?? null),
      priority: input.priority !== undefined ? input.priority : (existing?.priority ?? null),
      cue: input.cue !== undefined ? input.cue : (existing?.cue ?? null),
      gi_only: input.gi_only ?? existing?.gi_only ?? 0,
      in_gameplan: input.in_gameplan ?? existing?.in_gameplan ?? 1,
      notes_md: input.notes_md ?? existing?.notes_md ?? '',
      sort_order: input.sort_order ?? existing?.sort_order ?? 0,
      created_at: existing?.created_at ?? now,
      updated_at: at,
      deleted_at: null, // authoring always (re)vivifies
    };
    await queueInTxn(db, 'techniques', row.id, row, at);
    if (!(await db.srs_state.get(row.id))) {
      await db.srs_state.put(defaultSrsRow(row.id, now));
    }
    result = row;
  });
  notifyLocalMutation();
  if (!result) throw new Error('writeTechnique: transaction did not run');
  return result;
}

export interface PositionInput {
  id: string;
  name: string;
  kind?: PositionKind;
  type?: string | null;
  notes_md?: string;
  sort_order?: number;
}

export async function writePosition(input: PositionInput): Promise<MutationRow<'positions'>> {
  const db = getDb();
  const now = nowIso();
  let result: MutationRow<'positions'> | null = null;
  await db.transaction('rw', [db.positions, db.outbox], async () => {
    const existing = await db.positions.get(input.id);
    const at = stampAfter(now, existing);
    const row: MutationRow<'positions'> = {
      id: input.id,
      name: input.name,
      kind: input.kind ?? existing?.kind ?? 'position',
      type: input.type !== undefined ? input.type : (existing?.type ?? null),
      notes_md: input.notes_md ?? existing?.notes_md ?? '',
      sort_order: input.sort_order ?? existing?.sort_order ?? 0,
      created_at: existing?.created_at ?? now,
      updated_at: at,
      deleted_at: null,
    };
    await queueInTxn(db, 'positions', row.id, row, at);
    result = row;
  });
  notifyLocalMutation();
  if (!result) throw new Error('writePosition: transaction did not run');
  return result;
}

export function deleteTechnique(id: string): Promise<void> {
  return tombstoneLocal('techniques', id);
}

export function deletePosition(id: string): Promise<void> {
  return tombstoneLocal('positions', id);
}

// ─── Reviews & rehearsals (§7) ───────────────────────────────────────────────

export interface RecordReviewOptions {
  recalledText?: string;
  aiSuggestedQuality?: number;
  /** Test seam / deterministic timestamps. */
  nowIso?: string;
}

export interface RecordReviewResult {
  reviewId: string;
  /**
   * false → logged-only ("already reviewed today", advances=0). true: the
   * fold counts it, as far as this device knows — a grade of the same card
   * on the other device the same Paris day, synced later, can still make it
   * logged only (the earlier of the two counts, owner decision 2026-10-30).
   */
  advanced: boolean;
  /** New next_review when advanced, else the unchanged one (null if none). */
  nextReview: string | null;
  /** The review_log row's `reviewed_at`: when the grade was recorded. */
  reviewedAt: string;
  /**
   * The card's repetitions after this grade (the folded value when it advanced,
   * else the unchanged one, 0 with no row) — read by the Review summary's P12
   * "x/3 days toward mastered" tag (Phase 5 spec §7, display only).
   */
  repetitions: number;
}

/**
 * `recordReview` refused a grade: the technique is not a live review card
 * (SPEC §3). It is missing from the mirror, tombstoned, in a tombstoned
 * position, or a reference page, typically because it changed on another
 * device (or in another tab) while a Review session or a graph card was
 * already asking about it. Nothing was written.
 */
export class NotAReviewCardError extends Error {
  readonly techniqueId: string;

  constructor(techniqueId: string) {
    super(`recordReview: ${techniqueId} is not a live review card`);
    this.name = 'NotAReviewCardError';
    this.techniqueId = techniqueId;
  }
}

/**
 * The card test every grade passes (the same one `loadCards` applies to the
 * Review queue): a live technique of a live position that is not a reference
 * page. `technique` / `position` are the mirror rows (undefined = missing).
 */
function isLiveReviewCard(
  technique: TechniqueRow | undefined,
  position: PositionRow | undefined,
): boolean {
  return (
    technique !== undefined &&
    isAlive(technique) &&
    position !== undefined &&
    isAlive(position) &&
    isReviewCard(technique)
  );
}

/**
 * Whether `techniqueId` is a live review card in the mirror right now. The
 * Review screen reads it live for the card on show, so a frozen session
 * skips a card that stopped being one mid-session (§7 Review).
 */
export async function isReviewCardId(techniqueId: string): Promise<boolean> {
  const db = getDb();
  const technique = await db.techniques.get(techniqueId);
  const position =
    technique !== undefined ? await db.positions.get(technique.position_id) : undefined;
  return isLiveReviewCard(technique, position);
}

/**
 * Grade a card 0–5 (§7 grade semantics): advances srs_state only when
 * canAdvanceSrs says so; always appends review_log; folds srs_state locally
 * with the shared foldSrs; outboxes the review (srs_state itself is never
 * pushed — the server derives it, §4.7).
 *
 * Every grading surface ends here (Review, the self-test, the graph's
 * recall / quiz / tour), so this is where the §3 invariant is enforced: a
 * technique that is not a live review card RIGHT NOW (read inside the same
 * transaction) is refused with `NotAReviewCardError` and nothing is written.
 * A reference page is never graded, even from a queue frozen before it
 * became one. The SM-2 path (`canAdvanceSrs`, `foldSrs`) is unchanged.
 */
export async function recordReview(
  techniqueId: string,
  quality: number,
  options: RecordReviewOptions = {},
): Promise<RecordReviewResult> {
  const db = getDb();
  const now = options.nowIso ?? nowIso();
  let result: RecordReviewResult | null = null;
  let refused = false;
  const tables = [db.techniques, db.positions, db.review_log, db.srs_state, db.outbox];
  await db.transaction('rw', tables, async () => {
    const technique = await db.techniques.get(techniqueId);
    const position =
      technique !== undefined ? await db.positions.get(technique.position_id) : undefined;
    if (!isLiveReviewCard(technique, position)) {
      refused = true;
      return;
    }
    const state = await db.srs_state.get(techniqueId);
    const allReviews = await db.review_log.where('technique_id').equals(techniqueId).toArray();
    // canAdvanceSrs reads the whole log: its local day ("graded today") and
    // the fold's Paris day (an advance already counted today).
    const advances: BoolInt = canAdvanceSrs(state, allReviews, now) ? 1 : 0;
    const row: MutationRow<'review_log'> = {
      id: newUlid(),
      technique_id: techniqueId,
      quality,
      advances,
      recalled_text: options.recalledText ?? null,
      ai_suggested_quality: options.aiSuggestedQuality ?? null,
      reviewed_at: now,
    };
    await db.review_log.put(row);
    await db.outbox.put({
      opId: newUlid(),
      table: 'review_log',
      pk: row.id,
      row,
      baseUpdatedAt: null, // append-only
      queuedAt: now,
      pkKey: row.id,
    });

    let nextReview = state?.next_review ?? null;
    let repetitions = state?.repetitions ?? 0;
    if (advances === 1) {
      const advancing = [...allReviews, row as ReviewLogRow].filter((r) => r.advances === 1);
      const seed = seedOf(state);
      const folded = foldSrs(advancing, seed);
      const next: SrsStateRow = {
        technique_id: techniqueId,
        ease_factor: folded.easeFactor,
        interval_days: folded.intervalDays,
        repetitions: folded.repetitions,
        next_review: folded.nextReview,
        last_review: folded.lastReview,
        seed_ease_factor: seed.easeFactor,
        seed_interval_days: seed.intervalDays,
        seed_repetitions: seed.repetitions,
        seed_next_review: seed.nextReview,
        seed_last_review: seed.lastReview,
        updated_at: now,
        ...(state?.updated_seq !== undefined ? { updated_seq: state.updated_seq } : {}),
      };
      await db.srs_state.put(next);
      nextReview = folded.nextReview;
      repetitions = folded.repetitions;
    }
    result = {
      reviewId: row.id,
      advanced: advances === 1,
      nextReview,
      repetitions,
      reviewedAt: now,
    };
  });
  if (refused) throw new NotAReviewCardError(techniqueId);
  notifyLocalMutation();
  if (!result) throw new Error('recordReview: transaction did not run');
  return result;
}

/** Log a rehearsal (timer or chain completion, §7). */
export async function recordRehearsal(
  mode: RehearsalMode,
  durationS: number,
  techniqueId: string | null = null,
): Promise<string> {
  const db = getDb();
  const now = nowIso();
  const row: MutationRow<'rehearsal_log'> = {
    id: newUlid(),
    technique_id: techniqueId,
    mode,
    duration_s: durationS,
    completed_at: now,
  };
  await db.transaction('rw', [db.rehearsal_log, db.outbox], async () => {
    await db.rehearsal_log.put(row);
    await db.outbox.put({
      opId: newUlid(),
      table: 'rehearsal_log',
      pk: row.id,
      row,
      baseUpdatedAt: null,
      queuedAt: now,
      pkKey: row.id,
    });
  });
  notifyLocalMutation();
  return row.id;
}

// ─── Capture / inbox mutations (§7 Capture, Inbox) ──────────────────────────

export async function createInboxItem(
  rawText: string,
  source: InboxSource = 'typed',
): Promise<InboxItemRow> {
  const db = getDb();
  const now = nowIso();
  const row: MutationRow<'inbox_items'> = {
    id: newUlid(),
    raw_text: rawText,
    source,
    status: 'pending',
    proposal_json: null,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
  await db.transaction('rw', [db.inbox_items, db.outbox], async () => {
    await queueInTxn(db, 'inbox_items', row.id, row, now);
  });
  notifyLocalMutation();
  return row;
}

export interface InboxItemPatch {
  status?: InboxStatus;
  proposal_json?: string | null;
  raw_text?: string;
}

/** Patches a note against its row as stored at write time; null leaves it as it is. */
async function patchInboxItem(
  id: string,
  patchOf: (existing: InboxItemRow) => InboxItemPatch | null,
): Promise<void> {
  const db = getDb();
  const now = nowIso();
  await db.transaction('rw', [db.inbox_items, db.outbox], async () => {
    const existing = await db.inbox_items.get(id);
    if (!existing) throw new Error(`patchInboxItem: no inbox item ${id}`);
    const patch = patchOf(existing);
    if (patch === null) return;
    const at = stampAfter(now, existing);
    const row: MutationRow<'inbox_items'> = {
      ...stripSeq(existing),
      status: patch.status ?? existing.status,
      proposal_json:
        patch.proposal_json !== undefined ? patch.proposal_json : existing.proposal_json,
      raw_text: patch.raw_text ?? existing.raw_text,
      updated_at: at,
    };
    await queueInTxn(db, 'inbox_items', id, row, at);
  });
  notifyLocalMutation();
}

export function updateInboxItem(id: string, patch: InboxItemPatch): Promise<void> {
  return patchInboxItem(id, () => patch);
}

/**
 * What the AI made of a note, stored with it: ready to file. A note discarded
 * while it was being read stays discarded, with the proposal for the day it is
 * restored; one filed by hand meanwhile has no use for it.
 */
export function proposeInboxItem(id: string, proposalJson: string): Promise<void> {
  return patchInboxItem(id, ({ status }) =>
    status === 'merged'
      ? null
      : {
          proposal_json: proposalJson,
          status: status === 'discarded' ? 'discarded' : 'proposed',
        },
  );
}

export function discardInboxItem(id: string): Promise<void> {
  return updateInboxItem(id, { status: 'discarded' });
}

/** Brings a discarded note back to where it was: ready to file once the AI had read it. */
export async function restoreInboxItem(id: string): Promise<void> {
  const item = await getDb().inbox_items.get(id);
  const read = item !== undefined && item.proposal_json !== null;
  return updateInboxItem(id, { status: read ? 'proposed' : 'pending' });
}

// ─── Media attachments (§3 media, §7 videos) ─────────────────────────────────

export interface MediaOwner {
  kind: MediaOwnerKind;
  id: string;
}

/** Attach a parsed video to a position/technique; appends at the list end. */
export async function addMedia(
  owner: MediaOwner,
  parsed: ParsedVideo,
  title = '',
): Promise<MutationRow<'media'>> {
  const db = getDb();
  const now = nowIso();
  const row: MutationRow<'media'> = {
    id: newUlid(),
    owner_kind: owner.kind,
    owner_id: owner.id,
    provider: parsed.provider,
    provider_id: parsed.providerId,
    url: parsed.canonicalUrl,
    title,
    sort_order: 0,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
  await db.transaction('rw', [db.media, db.outbox], async () => {
    const siblings = await db.media
      .where('[owner_kind+owner_id]')
      .equals([owner.kind, owner.id])
      .toArray();
    const maxSort = siblings.filter(isAlive).reduce((max, m) => Math.max(max, m.sort_order), -1);
    row.sort_order = maxSort + 1;
    await queueInTxn(db, 'media', row.id, row, now);
  });
  notifyLocalMutation();
  return row;
}

export function deleteMedia(id: string): Promise<void> {
  return tombstoneLocal('media', id);
}

/** Persist a new ordering; only rows whose sort_order changed are outboxed. */
export async function reorderMedia(orderedIds: readonly string[]): Promise<void> {
  const db = getDb();
  const now = nowIso();
  let changed = false;
  await db.transaction('rw', [db.media, db.outbox], async () => {
    for (const [index, id] of orderedIds.entries()) {
      const existing = await db.media.get(id);
      if (!existing || !isAlive(existing) || existing.sort_order === index) continue;
      const at = stampAfter(now, existing);
      const row: MutationRow<'media'> = {
        ...stripSeq(existing),
        sort_order: index,
        updated_at: at,
      };
      await queueInTxn(db, 'media', id, row, at);
      changed = true;
    }
  });
  if (changed) notifyLocalMutation();
}

/** Live videos for one owner, sort_order then created_at (deterministic). */
export function useMedia(owner: MediaOwner | undefined): MediaRow[] | undefined {
  return useLiveQuery(async () => {
    if (owner === undefined) return [];
    const rows = (
      await getDb().media.where('[owner_kind+owner_id]').equals([owner.kind, owner.id]).toArray()
    ).filter(isAlive);
    return rows.sort(
      (a, b) => a.sort_order - b.sort_order || (a.created_at < b.created_at ? -1 : 1),
    );
  }, [owner?.kind, owner?.id]);
}

export interface VideoOwnerIds {
  positions: ReadonlySet<string>;
  techniques: ReadonlySet<string>;
}

/** Owners that have at least one live video — feeds the graph node badge. */
export function useVideoOwnerIds(): VideoOwnerIds | undefined {
  return useLiveQuery(async () => {
    const rows = (await getDb().media.toArray()).filter(isAlive);
    const positions = new Set<string>();
    const techniques = new Set<string>();
    for (const row of rows) {
      (row.owner_kind === 'position' ? positions : techniques).add(row.owner_id);
    }
    return { positions, techniques };
  }, []);
}

// ─── Concept tags (§7 Why tab) ───────────────────────────────────────────────

/** Tag / untag via tombstone semantics on the compound-pk link row. */
export async function setTechniqueConcept(
  techniqueId: string,
  conceptId: string,
  tagged: boolean,
): Promise<void> {
  const db = getDb();
  await db.transaction('rw', [db.technique_concepts, db.outbox], async () => {
    const existing = await db.technique_concepts.get([techniqueId, conceptId]);
    const now = stampAfter(nowIso(), existing);
    const row: MutationRow<'technique_concepts'> = {
      technique_id: techniqueId,
      concept_id: conceptId,
      updated_at: now,
      deleted_at: tagged ? null : now,
    };
    await queueInTxn(db, 'technique_concepts', [techniqueId, conceptId], row, now);
  });
  notifyLocalMutation();
}

// ─── Graph layout (§4, §7 graph) ─────────────────────────────────────────────

/**
 * Push user-initiated layout rows (drag stop, the auto-arrange gesture). Derived
 * rows (first skeleton, placeMissing, reconcile prune) never come here — they stay
 * local (D4, SPEC §7). Coalesces: a still-pending graph_layout op for the same
 * position is deleted first, so N offline drags of one node send ONE op. The only
 * deviation from the setTechniqueConcept/queueInTxn pattern.
 */
export async function writeGraphLayout(
  rows: readonly MutationRow<'graph_layout'>[],
): Promise<void> {
  if (rows.length === 0) return;
  const db = getDb();
  const now = nowIso();
  await db.transaction('rw', [db.graph_layout, db.outbox], async () => {
    for (const row of rows) {
      const pk = row.position_id;
      const pending = await db.outbox.where('pkKey').equals(pkToKey(pk)).toArray();
      for (const entry of pending) {
        if (entry.table === 'graph_layout') await db.outbox.delete(entry.opId);
      }
      await queueInTxn(db, 'graph_layout', pk, row, now);
    }
  });
  notifyLocalMutation();
}

/** syncMeta key: the D13 one-time layout backfill has run on this device. */
export const LAYOUT_BACKFILL_KEY = 'graph_layout_backfilled';

/**
 * D13 — queue never-outboxed hand drags ONCE, keeping their own updated_at (D8).
 * Registered as the sync engine's preflight (App.tsx), so it runs before every
 * push round and before bootstrap's outbox drain. The flag is the backstop, not
 * an optimisation: a row whose push ends in a server tie (a no-op, or a silent
 * loss when the content differs: graph_layout keeps no revisions) gets
 * the stored row back (SPEC §4 step 8), stamping its `updated_seq`, but that
 * echo can be skipped (a newer drag of the same position pending) or missing
 * (a worker older than step 8's winners) — without the flag the selector
 * would then re-queue the row on every round.
 */
export async function backfillGraphLayout(): Promise<void> {
  const db = getDb();
  let queued = 0;
  await db.transaction('rw', [db.graph_layout, db.outbox, db.syncMeta], async () => {
    if (await db.syncMeta.get(LAYOUT_BACKFILL_KEY)) return;
    const now = nowIso();
    const pending = new Set(
      (await db.outbox.toArray()).filter((e) => e.table === 'graph_layout').map((e) => e.pkKey),
    );
    for (const row of layoutRowsToBackfill(await db.graph_layout.toArray(), pending)) {
      await queueInTxn(db, 'graph_layout', row.position_id, stripSeq(row), now);
      queued += 1;
    }
    await db.syncMeta.put({ key: LAYOUT_BACKFILL_KEY, value: now });
  });
  if (queued > 0) notifyLocalMutation();
}

// ─── Weekly theme (§3 weekly_themes, §7 "Weekly theme") ─────────────────────

/**
 * Pick the review theme for the local week of `now`: writes that week's row
 * (keyed by its Monday) — a re-pick the same week replaces it, and a week
 * without a row carries the latest earlier pick, so nothing else is written.
 * `positionIds` must hold 1..MAX_THEME_POSITIONS ids: `themePositionIdsText`
 * throws a RangeError otherwise, BEFORE anything is queued (the strict push
 * schema would dead-letter a bad list). A still-pending pick for the same
 * week is coalesced (its op deleted), like a layout drag.
 *
 * `updated_at` is at least 1 ms past the stored row's: weekly_themes losers
 * are dropped silently (NO_REVISION_TABLES, §4 step 5), so a re-pick on a
 * device whose clock trails the stored pick would lose at the server and
 * never converge — the winner already sits below this device's cursor.
 *
 * `keep`: the theme in force confirmed, not picked (Today's "Keep", the
 * picker's Set untouched). Over this week's row it writes nothing; with no
 * row this week (a carried theme) it writes one stamped at the epoch, like
 * an off-mat default: any real pick beats it — a device that had not pulled
 * the week's pick used to overwrite it with last week's theme (max review
 * run 2, repo.ts:734).
 */
export async function setWeeklyTheme(
  positionIds: readonly string[],
  now: Date = new Date(),
  options: { keep?: boolean } = {},
): Promise<void> {
  const position_ids = themePositionIdsText(positionIds);
  const week_start = weekKeyOf(now);
  const at = now.toISOString();
  const db = getDb();
  let wrote = false;
  await db.transaction('rw', [db.weekly_themes, db.outbox], async () => {
    const existing = await db.weekly_themes.get(week_start);
    if (options.keep === true) {
      if (existing !== undefined) return;
      wrote = true;
      await queueInTxn(
        db,
        'weekly_themes',
        week_start,
        { week_start, position_ids, updated_at: WEAK_KEEP_STAMP },
        at,
      );
      return;
    }
    wrote = true;
    const updated_at =
      existing !== undefined && existing.updated_at >= at
        ? new Date(Date.parse(existing.updated_at) + 1).toISOString()
        : at;
    const pending = await db.outbox.where('pkKey').equals(pkToKey(week_start)).toArray();
    for (const entry of pending) {
      if (entry.table === 'weekly_themes') await db.outbox.delete(entry.opId);
    }
    await queueInTxn(db, 'weekly_themes', week_start, { week_start, position_ids, updated_at }, at);
  });
  if (wrote) notifyLocalMutation();
}

/** The stamp of a Keep with no row this week: every real pick is later. */
const WEAK_KEEP_STAMP = '1970-01-01T00:00:00.000Z';

// ─── Read queries (shared loaders) ───────────────────────────────────────────

export interface CardEntry {
  technique: TechniqueRow;
  position: PositionRow;
  /** LEFT JOIN — undefined means "no row yet": treat as new (§3). */
  srs: SrsStateRow | undefined;
  status: SrsStatus;
  /** Missing srs row sorts as most overdue. */
  sortKey: string;
}

async function loadAlivePositions(db: MatMindDb): Promise<Map<string, PositionRow>> {
  const rows = await db.positions.toArray();
  return new Map(rows.filter(isAlive).map((row) => [row.id, row]));
}

export interface LoadCardsOptions {
  /** Restrict to one position. */
  positionId?: string;
  /**
   * Also return the reference pages (`type = 'reference'`, shared/reviewCard.ts).
   * Off by default: a reference page is not a review card, so the Review queue
   * (`?ids` included), the Rehearse pickers and every due count never see one.
   * Only the Library's position list opts in (`loadPositionList`: its count is
   * every row the Library lists); `loadReviewCards` offers no opt-in at all.
   */
  includeReference?: boolean;
}

async function loadCards(
  db: MatMindDb,
  options: LoadCardsOptions = {},
  now: string = nowIso(),
): Promise<CardEntry[]> {
  const positions = await loadAlivePositions(db);
  // THE card rule is `isLiveReviewCard`, the one `recordReview` enforces: a
  // listed card it would refuse (a divergence) would silently refuse grades.
  const techniques = (await db.techniques.toArray()).filter((row) => {
    const position = positions.get(row.position_id);
    const listed =
      options.includeReference === true
        ? isAlive(row) && position !== undefined
        : isLiveReviewCard(row, position);
    return listed && (options.positionId === undefined || row.position_id === options.positionId);
  });
  const srsRows = new Map(
    (await db.srs_state.toArray()).map((row) => [row.technique_id, row] as const),
  );
  const entries: CardEntry[] = [];
  for (const technique of techniques) {
    const position = positions.get(technique.position_id);
    if (!position) continue;
    const srs = srsRows.get(technique.id);
    entries.push({
      technique,
      position,
      srs,
      status: srsStatus(srs, now),
      sortKey: srs?.next_review ?? '',
    });
  }
  return entries;
}

function isDue(entry: CardEntry, now: string): boolean {
  return entry.srs === undefined || entry.srs.next_review <= now;
}

// ─── Read hooks (useLiveQuery) ───────────────────────────────────────────────

export interface ReviewQueueOptions {
  /** Restrict to one position (?position= filter). */
  positionId?: string;
  /** Review-ahead (?all=1): every card, soonest next_review first. */
  all?: boolean;
}

/**
 * One-shot load of every live review card (optionally one position), soonest
 * next_review first — the useDueTechniques query body. Reference pages are
 * never in it (§3; no reader of the queue needs one since trigger-less cards
 * are asked by name, not by their Library place).
 * Exported so screens can run their own tagged liveQuery: dexie-react-hooks
 * keeps returning the LAST result while re-querying after a dep change, so a
 * screen that must not act on stale data (Review's frozen queue) tags each
 * emission with the params it was computed for.
 */
export async function loadReviewCards(
  positionId?: string,
  now: string = nowIso(),
): Promise<CardEntry[]> {
  const db = getDb();
  const cards = await loadCards(db, positionId !== undefined ? { positionId } : {}, now);
  return cards.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
}

/**
 * Due techniques ordered by overdue-ness (§7 Review). Excludes tombstoned
 * techniques, techniques of tombstoned positions and reference pages;
 * missing srs row = due. `all` = every review card (Rehearse's picker).
 *
 * `now`: the screen's wall clock (`useWallClock`), a dependency of the
 * query — nothing in its read-set changes when a card comes due, so a clock
 * read inside froze due-ness and the statuses at the last re-run (max review
 * run 1, repo.ts:868). Same for `usePositionList` and `useTechnique`.
 */
export function useDueTechniques(
  options: ReviewQueueOptions & { now: string },
): CardEntry[] | undefined {
  const { positionId, all = false, now } = options;
  return useLiveQuery(async () => {
    const queue = await loadReviewCards(positionId, now);
    return all ? queue : queue.filter((entry) => isDue(entry, now));
  }, [positionId, all, now]);
}

export interface PositionListEntry {
  position: PositionRow;
  /** Every live technique the position lists in the Library, reference pages included. */
  techniqueCount: number;
  /** Due review cards (reference pages are never due). */
  dueCount: number;
  /** How well each of its review cards is known (`sortMarks` order); empty without a card. */
  marks: readonly MasteryMark[];
}

/**
 * The Library's position list with what is known and due in each, sorted by
 * sort_order — the usePositionList query body. The count is the Library's
 * (every live technique row, reference pages included); the due count and
 * the marks are over review cards only.
 */
export async function loadPositionList(now: string = nowIso()): Promise<PositionListEntry[]> {
  const db = getDb();
  const entries = await loadCards(db, { includeReference: true }, now);
  const positions = await loadAlivePositions(db);
  const byPosition = new Map<string, CardEntry[]>();
  for (const entry of entries) {
    const bucket = byPosition.get(entry.position.id);
    if (bucket) bucket.push(entry);
    else byPosition.set(entry.position.id, [entry]);
  }
  const list: PositionListEntry[] = [];
  for (const position of positions.values()) {
    const children = byPosition.get(position.id) ?? [];
    const cards = children.filter((entry) => isReviewCard(entry.technique));
    list.push({
      position,
      techniqueCount: children.length,
      dueCount: cards.filter((entry) => isDue(entry, now)).length,
      marks: sortMarks(cards.map((card) => masteryMark(card.srs, now))),
    });
  }
  return list.sort(
    (a, b) =>
      a.position.sort_order - b.position.sort_order ||
      a.position.name.localeCompare(b.position.name),
  );
}

/** The Library's list, live (`loadPositionList`). */
export function usePositionList(now: string): PositionListEntry[] | undefined {
  return useLiveQuery(() => loadPositionList(now), [now]);
}

export interface TechniqueDetail extends CardEntry {
  concepts: ConceptRow[];
}

/**
 * Technique by id with position, srs, and live concept tags. null = not found.
 * `concepts` is strictly the LINKED (tagged) set — the editor uses it as tag
 * state; the Why tab's universal-fundamentals union happens in the view.
 * `now`: the wall clock of a screen that shows `status` (a query dependency,
 * see `useDueTechniques`); the editor, which shows none, leaves it out.
 *
 * undefined (loading) until the query for THIS id has answered:
 * dexie-react-hooks keeps its last result for the first render after the id
 * changes, and the technique page, the graph sheet and the editor's "Add to
 * it instead" stay mounted across one — the new card's view mounted with the
 * previous card's detail (its `?test=1` self-test latched off on a reference
 * page's), or the editor said "no longer exists" for a frame (max review
 * run 5, TechniqueScreen.tsx:150). A new `now` keeps the answer shown.
 */
export function useTechnique(
  id: string | undefined,
  now?: string,
): TechniqueDetail | null | undefined {
  const answer = useLiveQuery(
    async () => ({ id, detail: await loadTechniqueDetail(id, now) }),
    [id, now],
  );
  return answer === undefined || answer.id !== id ? undefined : answer.detail;
}

async function loadTechniqueDetail(
  id: string | undefined,
  now: string | undefined,
): Promise<TechniqueDetail | null> {
  if (id === undefined) return null;
  const db = getDb();
  const at = now ?? nowIso();
  const technique = await db.techniques.get(id);
  if (!technique || !isAlive(technique)) return null;
  const position = await db.positions.get(technique.position_id);
  if (!position || !isAlive(position)) return null;
  const srs = await db.srs_state.get(id);
  const links = (await db.technique_concepts.where('technique_id').equals(id).toArray()).filter(
    isAlive,
  );
  const linked = await db.concepts.bulkGet(links.map((link) => link.concept_id));
  const concepts = linked.filter(
    (concept): concept is ConceptRow => concept !== undefined && isAlive(concept),
  );
  concepts.sort((a, b) => a.layer - b.layer || a.name.localeCompare(b.name));
  return {
    technique,
    position,
    srs,
    status: srsStatus(srs, at),
    sortKey: srs?.next_review ?? '',
    concepts,
  };
}

/** All live siblings (including the technique itself) ordered by priority. */
export function useSiblings(techniqueId: string | undefined): TechniqueRow[] | undefined {
  return useLiveQuery(async () => {
    if (techniqueId === undefined) return [];
    const db = getDb();
    const technique = await db.techniques.get(techniqueId);
    if (!technique) return [];
    const siblings = (
      await db.techniques.where('position_id').equals(technique.position_id).toArray()
    ).filter(isAlive);
    return siblings.sort(
      (a, b) =>
        (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER) ||
        a.sort_order - b.sort_order ||
        a.name.localeCompare(b.name),
    );
  }, [techniqueId]);
}

/** All live concepts sorted by (layer, name). */
export function useConcepts(): ConceptRow[] | undefined {
  return useLiveQuery(async () => {
    const db = getDb();
    const rows = (await db.concepts.toArray()).filter(isAlive);
    return rows.sort((a, b) => a.layer - b.layer || a.name.localeCompare(b.name));
  }, []);
}

/** Live concept tags for one technique, sorted by layer. */
export function useTechniqueConcepts(techniqueId: string | undefined): ConceptRow[] | undefined {
  return useLiveQuery(async () => {
    if (techniqueId === undefined) return [];
    const db = getDb();
    const links = (
      await db.technique_concepts.where('technique_id').equals(techniqueId).toArray()
    ).filter(isAlive);
    const linked = await db.concepts.bulkGet(links.map((link) => link.concept_id));
    const concepts = linked.filter(
      (concept): concept is ConceptRow => concept !== undefined && isAlive(concept),
    );
    return concepts.sort((a, b) => a.layer - b.layer || a.name.localeCompare(b.name));
  }, [techniqueId]);
}

/** Inbox items (newest first). Defaults to every non-discarded live item. */
export function useInboxItems(status?: InboxStatus): InboxItemRow[] | undefined {
  return useLiveQuery(async () => {
    const db = getDb();
    const rows = (await db.inbox_items.toArray()).filter(
      (row) =>
        isAlive(row) && (status !== undefined ? row.status === status : row.status !== 'discarded'),
    );
    return rows.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }, [status]);
}

export function useInboxItem(id: string | undefined): InboxItemRow | null | undefined {
  return useLiveQuery(async () => {
    if (id === undefined) return null;
    const row = await getDb().inbox_items.get(id);
    return row && isAlive(row) ? row : null;
  }, [id]);
}

/**
 * OPEN inbox work = pending (unstructured) + proposed (structured, awaiting
 * merge) — the same set the Inbox list shows, so the Capture "Inbox (N)"
 * badge can never undercount what is actually waiting.
 */
export function useOpenInboxCount(): number | undefined {
  return useLiveQuery(async () => {
    const rows = await getDb().inbox_items.where('status').anyOf('pending', 'proposed').toArray();
    return rows.filter(isAlive).length;
  }, []);
}

// Week-progress + rehearse-suggestion hooks live in screens/today/todayHooks.ts —
// they delegate to todayLogic's pure functions, and the db layer must not
// import from screen folders. (SRS stats live in settingsLogic.computeSrsStats.)
