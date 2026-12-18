/**
 * GET /api/export — fflate zip of notes/*.md + gameplan.yaml + concepts.yaml,
 * faithful inverse of the legacy format (SPEC §5; builders in ../export.ts).
 * POST /api/import/seed — fills an EMPTY database only (409 once any synced
 * table holds a row): INSERT OR REPLACE by id at server-assigned seqs, past
 * LWW, revisions and the SRS refold (its instants are clamped like a push's).
 * The migration applies
 * seed.sql itself (`npm run migrate` locally; `wrangler d1 execute matmind
 * --remote --file scripts/migrate/seed.sql` for a live database that is still
 * EMPTY — seed.sql is INSERT OR REPLACE at low seqs, a rollback on one in
 * use). This route writes the whole seed in ONE batch — one D1 call, one
 * transaction — so a real deck fits the Workers Free per-invocation cap and
 * a failed import leaves the database empty, to be run again (row by row it
 * passed the cap midway, and the 409 refused the retry: max review run 4,
 * content.ts:324).
 */
import { strToU8, zipSync, type Zippable } from 'fflate';
import { Hono } from 'hono';
import { z } from 'zod';
import { SYNC_TABLE_NAMES } from '../../shared/constants';
import {
  conceptMutationRowSchema,
  graphLayoutMutationRowSchema,
  inboxItemMutationRowSchema,
  mediaMutationRowSchema,
  offmatEntryMutationRowSchema,
  positionMutationRowSchema,
  rehearsalLogMutationRowSchema,
  reviewLogMutationRowSchema,
  ruleReviewLogMutationRowSchema,
  srsStateRowSchema,
  techniqueConceptMutationRowSchema,
  techniqueMutationRowSchema,
  weeklyThemeMutationRowSchema,
} from '../../shared/schemas';
import type {
  ConceptRow,
  MediaRow,
  PositionRow,
  SyncTableName,
  TechniqueConceptRow,
  TechniqueRow,
} from '../../shared/types';
import { isStorableVideoUrl } from '../../shared/videoUrl';
import { acquireSyncLease, clampUpdatedAt, releaseSyncLease, reserveSeqBlock } from '../db';
import { buildExportFiles, type OffmatExportRow } from '../export';

export const contentRoutes = new Hono<{ Bindings: Env }>();

// ─── Export ──────────────────────────────────────────────────────────────────

contentRoutes.get('/export', async (c) => {
  const db = c.env.DB;
  const positions = (
    await db
      .prepare('SELECT * FROM positions WHERE deleted_at IS NULL ORDER BY sort_order, id')
      .all<PositionRow>()
  ).results;
  const techniques = (
    await db
      .prepare(
        `SELECT t.* FROM techniques t
         JOIN positions p ON p.id = t.position_id
         WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL
         ORDER BY t.sort_order, t.id`,
      )
      .all<TechniqueRow>()
  ).results;
  const concepts = (
    await db
      .prepare('SELECT * FROM concepts WHERE deleted_at IS NULL ORDER BY layer, id')
      .all<ConceptRow>()
  ).results;
  const techniqueConcepts = (
    await db
      .prepare(
        `SELECT tc.* FROM technique_concepts tc
         JOIN techniques t ON t.id = tc.technique_id
         WHERE tc.deleted_at IS NULL AND t.deleted_at IS NULL`,
      )
      .all<TechniqueConceptRow>()
  ).results;

  const media = (
    await db
      .prepare(
        `SELECT m.* FROM media m
         WHERE m.deleted_at IS NULL
           AND (
             (m.owner_kind = 'position' AND EXISTS
               (SELECT 1 FROM positions p WHERE p.id = m.owner_id AND p.deleted_at IS NULL))
             OR
             (m.owner_kind = 'technique' AND EXISTS
               (SELECT 1 FROM techniques t JOIN positions p ON p.id = t.position_id
                WHERE t.id = m.owner_id AND t.deleted_at IS NULL AND p.deleted_at IS NULL))
           )
         ORDER BY m.owner_kind, m.owner_id, m.sort_order, m.id`,
      )
      .all<MediaRow>()
  ).results;

  // Off the mat (§3): every input that holds a value; buildOffmatJson drops
  // invalid rows and deleted competitions.
  const offmat = (
    await db
      .prepare(
        `SELECT scope, key, value FROM offmat_entries WHERE value <> 'null' ORDER BY scope, key`,
      )
      .all<OffmatExportRow>()
  ).results;

  const files = buildExportFiles(positions, techniques, concepts, techniqueConcepts, media, offmat);
  const zippable: Zippable = {};
  for (const [path, content] of Object.entries(files)) {
    zippable[path] = strToU8(content);
  }
  const zipped = zipSync(zippable);
  const date = new Date().toISOString().slice(0, 10);
  return c.body(zipped.buffer as ArrayBuffer, 200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="matmind-export-${date}.zip"`,
  });
});

// ─── Import / seed ───────────────────────────────────────────────────────────

/**
 * Seed rows are full rows WITHOUT updated_seq (the server assigns it) —
 * srs_state IS seedable here (unlike /api/sync): the migration imports legacy
 * SRS state verbatim (SPEC §12.6).
 */
export const seedRequestSchema = z.object({
  positions: z.array(positionMutationRowSchema).optional(),
  techniques: z.array(techniqueMutationRowSchema).optional(),
  concepts: z.array(conceptMutationRowSchema).optional(),
  technique_concepts: z.array(techniqueConceptMutationRowSchema).optional(),
  srs_state: z.array(srsStateRowSchema.omit({ updated_seq: true })).optional(),
  review_log: z.array(reviewLogMutationRowSchema).optional(),
  rehearsal_log: z.array(rehearsalLogMutationRowSchema).optional(),
  inbox_items: z.array(inboxItemMutationRowSchema).optional(),
  // The shared shape, plus the stored-link rule the Worker holds (SPEC §3 media).
  media: z
    .array(
      mediaMutationRowSchema.refine((row) => isStorableVideoUrl(row.url), {
        message: 'not a link this app accepts',
        path: ['url'],
      }),
    )
    .optional(),
  graph_layout: z.array(graphLayoutMutationRowSchema).optional(),
  weekly_themes: z.array(weeklyThemeMutationRowSchema).optional(),
  offmat_entries: z.array(offmatEntryMutationRowSchema).optional(),
  rule_review_log: z.array(ruleReviewLogMutationRowSchema).optional(),
});

const SEED_INSERTS: Record<SyncTableName, string> = {
  positions: `INSERT OR REPLACE INTO positions
    (id, name, kind, type, notes_md, sort_order, created_at, updated_at, updated_seq, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  techniques: `INSERT OR REPLACE INTO techniques
    (id, position_id, name, type, leads_to, trigger, priority, cue, gi_only, in_gameplan, notes_md,
     sort_order, created_at, updated_at, updated_seq, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  concepts: `INSERT OR REPLACE INTO concepts
    (id, name, layer, universal, description, updated_at, updated_seq, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  technique_concepts: `INSERT OR REPLACE INTO technique_concepts
    (technique_id, concept_id, updated_at, updated_seq, deleted_at)
    VALUES (?, ?, ?, ?, ?)`,
  srs_state: `INSERT OR REPLACE INTO srs_state
    (technique_id, ease_factor, interval_days, repetitions, next_review, last_review,
     seed_ease_factor, seed_interval_days, seed_repetitions, seed_next_review, seed_last_review,
     updated_at, updated_seq)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  review_log: `INSERT OR REPLACE INTO review_log
    (id, technique_id, quality, advances, recalled_text, ai_suggested_quality, reviewed_at, updated_seq)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  rehearsal_log: `INSERT OR REPLACE INTO rehearsal_log
    (id, technique_id, mode, duration_s, completed_at, updated_seq)
    VALUES (?, ?, ?, ?, ?, ?)`,
  inbox_items: `INSERT OR REPLACE INTO inbox_items
    (id, raw_text, source, status, proposal_json, created_at, updated_at, updated_seq, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  media: `INSERT OR REPLACE INTO media
    (id, owner_kind, owner_id, provider, provider_id, url, title, sort_order, created_at, updated_at, updated_seq, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  graph_layout: `INSERT OR REPLACE INTO graph_layout
    (position_id, x, y, source, updated_at, updated_seq)
    VALUES (?, ?, ?, ?, ?, ?)`,
  weekly_themes: `INSERT OR REPLACE INTO weekly_themes
    (week_start, position_ids, updated_at, updated_seq)
    VALUES (?, ?, ?, ?)`,
  offmat_entries: `INSERT OR REPLACE INTO offmat_entries
    (scope, key, value, updated_at, updated_seq)
    VALUES (?, ?, ?, ?, ?)`,
  rule_review_log: `INSERT OR REPLACE INTO rule_review_log
    (id, item_id, item_rev, quality, advances, answer, reviewed_at, updated_seq)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
};

const SEED_COLUMNS: Record<SyncTableName, readonly string[]> = {
  positions: [
    'id',
    'name',
    'kind',
    'type',
    'notes_md',
    'sort_order',
    'created_at',
    'updated_at',
    'deleted_at',
  ],
  techniques: [
    'id',
    'position_id',
    'name',
    'type',
    'leads_to',
    'trigger',
    'priority',
    'cue',
    'gi_only',
    'in_gameplan',
    'notes_md',
    'sort_order',
    'created_at',
    'updated_at',
    'deleted_at',
  ],
  concepts: ['id', 'name', 'layer', 'universal', 'description', 'updated_at', 'deleted_at'],
  technique_concepts: ['technique_id', 'concept_id', 'updated_at', 'deleted_at'],
  srs_state: [
    'technique_id',
    'ease_factor',
    'interval_days',
    'repetitions',
    'next_review',
    'last_review',
    'seed_ease_factor',
    'seed_interval_days',
    'seed_repetitions',
    'seed_next_review',
    'seed_last_review',
    'updated_at',
  ],
  review_log: [
    'id',
    'technique_id',
    'quality',
    'advances',
    'recalled_text',
    'ai_suggested_quality',
    'reviewed_at',
  ],
  rehearsal_log: ['id', 'technique_id', 'mode', 'duration_s', 'completed_at'],
  inbox_items: [
    'id',
    'raw_text',
    'source',
    'status',
    'proposal_json',
    'created_at',
    'updated_at',
    'deleted_at',
  ],
  media: [
    'id',
    'owner_kind',
    'owner_id',
    'provider',
    'provider_id',
    'url',
    'title',
    'sort_order',
    'created_at',
    'updated_at',
    'deleted_at',
  ],
  graph_layout: ['position_id', 'x', 'y', 'source', 'updated_at'],
  weekly_themes: ['week_start', 'position_ids', 'updated_at'],
  offmat_entries: ['scope', 'key', 'value', 'updated_at'],
  // Ends with reviewed_at: spliceSeq appends updated_seq after it.
  rule_review_log: ['id', 'item_id', 'item_rev', 'quality', 'advances', 'answer', 'reviewed_at'],
};

contentRoutes.post('/import/seed', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid JSON body' }, 400);
  }
  const parsed = seedRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const reason = issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid seed payload';
    return c.json({ error: reason }, 400);
  }
  const seed = parsed.data;
  const db = c.env.DB;
  const nowIso = new Date().toISOString();

  // Seeding reserves a seq block before its batch commits — take the sync
  // lease (longer TTL: imports are bulky) so a concurrent /api/sync pull
  // cannot advance a cursor past the still-uncommitted import.
  const lease = await acquireSyncLease(db, 60_000);
  if (lease === null) {
    return c.json({ error: 'another sync is in progress — retry shortly' }, 423);
  }
  try {
    // An EMPTY database only, checked under the lease: the writes below go
    // past LWW, revisions and the SRS refold, so on a database in
    // use they would roll every row they cover back to the seed — newer
    // notes, a Tidy, merges and deletes, the SRS schedules — on the server
    // and, through the pull, on every device.
    const inUse = await db
      .prepare(
        `SELECT ${SYNC_TABLE_NAMES.map((table) => `EXISTS (SELECT 1 FROM ${table})`).join(' OR ')} AS used`,
      )
      .first<{ used: number }>();
    if (inUse !== null && Number(inUse.used) !== 0) {
      return c.json(
        { error: 'the database already holds data — the seed only fills an empty one' },
        409,
      );
    }
    const total = SYNC_TABLE_NAMES.reduce((sum, table) => sum + (seed[table]?.length ?? 0), 0);
    // Belt and suspenders (SPEC §3): every non-deleted technique gets an
    // srs_state row; defaults (next_review = now) for any the seed missed.
    // Read off the seed itself: the database was empty (checked above, under
    // the lease), so after the batch it holds exactly the seed — the last row
    // of an id wins, as INSERT OR REPLACE does.
    const liveCards = new Map<string, boolean>();
    for (const row of seed.techniques ?? []) liveCards.set(row.id, row.deleted_at === null);
    const withSrs = new Set((seed.srs_state ?? []).map((row) => row.technique_id));
    const missing = [...liveCards]
      .filter(([id, live]) => live && !withSrs.has(id))
      .map(([id]) => id);
    const counts: Partial<Record<SyncTableName, number>> = {};
    let cursor = 0;
    if (total + missing.length > 0) {
      const block = await reserveSeqBlock(db, total + missing.length);
      let nextSeq = block.first;
      const statements: D1PreparedStatement[] = [];
      // SYNC_TABLE_NAMES iterates parent-first (positions before techniques …).
      for (const table of SYNC_TABLE_NAMES) {
        const rows = seed[table];
        if (!rows || rows.length === 0) continue;
        counts[table] = rows.length;
        const columns = SEED_COLUMNS[table];
        for (const row of rows) {
          // The sync path's clock-skew guard (§4 step 4) on the seed too: a
          // seed stamped by a machine clock far fast beat every later write
          // to its rows until real time passed it (max review run 4,
          // content.ts:315).
          const record = { ...(row as Record<string, unknown>) };
          for (const key of ['updated_at', 'reviewed_at']) {
            const value = record[key];
            if (typeof value === 'string') record[key] = clampUpdatedAt(value, nowIso);
          }
          const values = columns.map((col) => {
            const value = record[col];
            return value === undefined ? null : value;
          });
          // updated_seq is always the last placeholder in SEED_INSERTS except
          // for tables ending in deleted_at — bind by column order instead.
          statements.push(
            db.prepare(SEED_INSERTS[table]).bind(...spliceSeq(table, values, nextSeq)),
          );
          nextSeq += 1;
        }
      }
      for (const id of missing) {
        statements.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO srs_state
                 (technique_id, ease_factor, interval_days, repetitions, next_review, last_review,
                  seed_ease_factor, seed_interval_days, seed_repetitions, seed_next_review, seed_last_review,
                  updated_at, updated_seq)
               VALUES (?, 2.5, 0, 0, ?, NULL, 2.5, 0, 0, ?, NULL, ?, ?)`,
            )
            .bind(id, nowIso, nowIso, nowIso, nextSeq),
        );
        nextSeq += 1;
      }
      // ONE batch: one D1 call (a batch counts once against the
      // per-invocation cap) and one transaction, so a failed import leaves
      // the database empty and can be run again. Row by row, the real seed's
      // ~550 calls passed the Free plan's 50 midway — a 500 after a partial
      // import, the lease left held, and every retry met "already holds
      // data" (max review run 4, content.ts:324).
      await db.batch(statements);
      cursor = block.last;
    }

    return c.json({ ok: true, counts, cursor });
  } finally {
    await releaseSyncLease(db, lease);
  }
});

/** Insert updated_seq at its positional slot for each table's INSERT statement. */
function spliceSeq(table: SyncTableName, values: unknown[], seq: number): unknown[] {
  // In every SEED_INSERTS statement updated_seq sits immediately after
  // updated_at (LWW tables + srs_state) or reviewed_at/completed_at (logs) —
  // i.e. before a trailing deleted_at when present, else last.
  const withSeq = [...values];
  const trailing = SEED_COLUMNS[table][SEED_COLUMNS[table].length - 1];
  if (trailing === 'deleted_at') {
    withSeq.splice(withSeq.length - 1, 0, seq);
  } else {
    withSeq.push(seq);
  }
  return withSeq;
}
