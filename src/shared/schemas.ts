/**
 * Zod schemas for every boundary (SPEC §3, §4, §6). Written once by F0.
 *
 * Row schemas validate PULLED rows (updated_seq REQUIRED — server assigned).
 * Mutation-row schemas validate PUSHED rows and OMIT updated_seq entirely:
 * zod objects strip unknown keys by default, so a client that accidentally
 * includes a stale updated_seq gets it silently dropped (never rejected —
 * rejecting would dead-letter valid edits).
 */

import { z } from 'zod';
import { isMondayKey } from './day';
import { isOffmatEntryText, OFFMAT_VALUE_TEXT_MAX } from './offmatEntry';
import { isRuleAnswerCode, isRuleItemId, isRuleItemRev } from './rules/answer';
import { isThemePositionIdsText } from './weeklyTheme';

// ─── Primitives ──────────────────────────────────────────────────────────────

/**
 * UTC ISO-8601 with Z — what `new Date().toISOString()` produces (three
 * fraction digits), but any fraction length passes: migrated rows keep six
 * digits or none, and pinning three would refuse them on every pull. Compare
 * instants by value (shared/instant.ts `compareInstants`), not as strings.
 */
export const isoDateTimeSchema = z.iso.datetime();

export const boolIntSchema = z.union([z.literal(0), z.literal(1)]);

export const updatedSeqSchema = z.number().int().nonnegative();

export const idSchema = z.string().min(1);

/** SM-2 quality grade 0–5. */
export const qualitySchema = z.number().int().min(0).max(5);

export const pkStringSchema = z.string().min(1);
/** technique_concepts compound pk: [technique_id, concept_id]. */
export const pkTupleSchema = z.tuple([z.string().min(1), z.string().min(1)]);
export const syncPkSchema = z.union([pkStringSchema, pkTupleSchema]);

// ─── Mutation-row schemas (NO updated_seq) ───────────────────────────────────

export const positionMutationRowSchema = z.object({
  id: idSchema,
  name: z.string().min(1),
  kind: z.enum(['position', 'thematic']),
  type: z.string().nullable(),
  notes_md: z.string(),
  sort_order: z.number().int(),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
  deleted_at: isoDateTimeSchema.nullable(),
});

export const techniqueMutationRowSchema = z.object({
  id: idSchema,
  position_id: idSchema,
  name: z.string().min(1),
  type: z.string().nullable(),
  leads_to: z.string().nullable(),
  trigger: z.string().nullable(),
  priority: z.number().int().nullable(),
  cue: z.string().nullable(),
  gi_only: boolIntSchema,
  in_gameplan: boolIntSchema,
  notes_md: z.string(),
  sort_order: z.number().int(),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
  deleted_at: isoDateTimeSchema.nullable(),
});

export const conceptMutationRowSchema = z.object({
  id: idSchema,
  name: z.string().min(1),
  layer: z.number().int(),
  universal: boolIntSchema,
  description: z.string(),
  updated_at: isoDateTimeSchema,
  deleted_at: isoDateTimeSchema.nullable(),
});

export const techniqueConceptMutationRowSchema = z.object({
  technique_id: idSchema,
  concept_id: idSchema,
  updated_at: isoDateTimeSchema,
  deleted_at: isoDateTimeSchema.nullable(),
});

export const reviewLogMutationRowSchema = z.object({
  id: idSchema,
  technique_id: idSchema,
  quality: qualitySchema,
  advances: boolIntSchema,
  recalled_text: z.string().nullable(),
  ai_suggested_quality: qualitySchema.nullable(),
  reviewed_at: isoDateTimeSchema,
});

/**
 * STRICT on push: the writer checks the same predicates (shared/rules/
 * answer.ts) before it writes, so a queued answer can never dead-letter.
 */
export const ruleReviewLogMutationRowSchema = z.object({
  id: idSchema,
  item_id: z.string().refine(isRuleItemId, 'not a rules question id'),
  item_rev: z.number().refine(isRuleItemRev, 'not a question revision'),
  quality: qualitySchema,
  advances: boolIntSchema,
  answer: z.string().nullable().refine(isRuleAnswerCode, 'not an option code'),
  reviewed_at: isoDateTimeSchema,
});

export const rehearsalLogMutationRowSchema = z.object({
  id: idSchema,
  technique_id: idSchema.nullable(),
  mode: z.enum(['timer', 'chain']),
  duration_s: z.number().int().nonnegative(),
  completed_at: isoDateTimeSchema,
});

export const inboxItemMutationRowSchema = z.object({
  id: idSchema,
  raw_text: z.string(),
  source: z.enum(['typed', 'share', 'import']),
  status: z.enum(['pending', 'proposed', 'merged', 'discarded']),
  proposal_json: z.string().nullable(),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
  deleted_at: isoDateTimeSchema.nullable(),
});

/**
 * The SHAPE of a pushed media row — what every version can check of any
 * version's row. Every version re-pushes the rows it reorders, deletes, merges
 * or relabels, a newer version's among them, so nothing here may depend on
 * what this version knows: `provider` / `provider_id` are free strings (an
 * enum would dead-letter that op; no provider/url consistency check either —
 * a later parser may file a url under another provider), and the url is only
 * a non-empty string here. The url RULE (`videoUrl.ts` `isStorableVideoUrl`)
 * is the Worker's (`worker/db.ts`, the seed import): the Worker is always the
 * newest version, so a later, wider rule never makes an older client refuse
 * its own write. Well-behaved clients only ever store parseVideoUrl output,
 * which the rule accepts; it may only widen.
 */
export const mediaMutationRowSchema = z.object({
  id: idSchema,
  owner_kind: z.enum(['position', 'technique']),
  owner_id: idSchema,
  provider: z.string(),
  provider_id: z.string(),
  url: z.string().min(1),
  title: z.string(),
  sort_order: z.number().int(),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
  deleted_at: isoDateTimeSchema.nullable(),
});

/** No updated_seq, no deleted_at (no tombstone — liveness follows the position). */
export const graphLayoutMutationRowSchema = z.object({
  position_id: idSchema,
  x: z.number(), // zod 4.4.3 rejects NaN and Infinity by default (VERIFIED) — do NOT add .finite()
  y: z.number(),
  source: z.enum(['auto', 'user']),
  updated_at: isoDateTimeSchema,
});

/**
 * No updated_seq, no deleted_at (a week's theme is replaced, never deleted).
 * STRICT: exactly what repo.setWeeklyTheme writes — a Monday day key and the
 * canonical id list (shared/weeklyTheme.ts), which the writer builds with the
 * same functions, so an honest pick never dead-letters.
 */
export const weeklyThemeMutationRowSchema = z.object({
  week_start: z.string().refine(isMondayKey, 'not a Monday day key (YYYY-MM-DD)'),
  position_ids: z
    .string()
    .max(4096)
    .refine(isThemePositionIdsText, 'not a canonical list of 1-12 position ids'),
  updated_at: isoDateTimeSchema,
});

/**
 * No updated_seq, no deleted_at (an input is cleared by the JSON null, never
 * deleted). STRICT: exactly what app/db/offmat.ts writes — a registered
 * (scope, key) and the canonical text of a value its rule accepts
 * (shared/offmatEntry.ts). The writer builds the text with the same rule, so
 * an honest edit never dead-letters.
 */
export const offmatEntryMutationRowSchema = z
  .object({
    scope: z.string().max(40),
    key: z.string().max(64),
    value: z.string().max(OFFMAT_VALUE_TEXT_MAX),
    updated_at: isoDateTimeSchema,
  })
  .refine((row) => isOffmatEntryText(row.scope, row.key, row.value), {
    message: 'not a registered off-mat entry with its canonical value',
    path: ['value'],
  });

// ─── Full row schemas (updated_seq REQUIRED — pulled changes) ────────────────

export const positionRowSchema = positionMutationRowSchema.extend({
  updated_seq: updatedSeqSchema,
});
export const techniqueRowSchema = techniqueMutationRowSchema.extend({
  updated_seq: updatedSeqSchema,
});
export const conceptRowSchema = conceptMutationRowSchema.extend({
  updated_seq: updatedSeqSchema,
});
export const techniqueConceptRowSchema = techniqueConceptMutationRowSchema.extend({
  updated_seq: updatedSeqSchema,
});
export const reviewLogRowSchema = reviewLogMutationRowSchema.extend({
  updated_seq: updatedSeqSchema,
});
export const rehearsalLogRowSchema = rehearsalLogMutationRowSchema.extend({
  updated_seq: updatedSeqSchema,
});
/**
 * LENIENT on purpose, unlike the push schema: one row failing here would
 * reject the whole pulled response and stop the device's cursor. A newer
 * bundle's answer (an id or code this one doesn't know) passes; progress.ts
 * only ever counts the ids this bundle asks.
 */
export const ruleReviewLogRowSchema = z.object({
  id: idSchema,
  item_id: z.string().min(1),
  item_rev: z.number().int(),
  quality: qualitySchema,
  advances: boolIntSchema,
  answer: z.string().nullable(),
  reviewed_at: isoDateTimeSchema,
  updated_seq: updatedSeqSchema,
});
export const inboxItemRowSchema = inboxItemMutationRowSchema.extend({
  updated_seq: updatedSeqSchema,
});
/**
 * LENIENT on purpose — deliberately NOT mediaMutationRowSchema.extend(): a
 * pulled response is parsed whole, so one row failing here would reject the
 * response, the cursor would never move and the device would stop syncing.
 * A newer version's link (a provider or url form this parser doesn't know)
 * passes; cards re-parse `url` and show what they cannot play as a plain
 * link, or as a card without one.
 */
export const mediaRowSchema = z.object({
  id: idSchema,
  owner_kind: z.enum(['position', 'technique']),
  owner_id: idSchema,
  provider: z.string(),
  provider_id: z.string(),
  url: z.string(),
  title: z.string(),
  sort_order: z.number().int(),
  created_at: isoDateTimeSchema,
  updated_at: isoDateTimeSchema,
  deleted_at: isoDateTimeSchema.nullable(),
  updated_seq: updatedSeqSchema,
});
export const graphLayoutRowSchema = graphLayoutMutationRowSchema.extend({
  updated_seq: updatedSeqSchema,
});
/**
 * LENIENT on purpose — deliberately NOT weeklyThemeMutationRowSchema.extend():
 * a pulled response is parsed whole, so one row failing here would reject the
 * response, the cursor would never move and the device would stop syncing.
 * Readers parse `position_ids` tolerantly (parseThemePositionIds) and skip
 * rows they cannot use.
 */
export const weeklyThemeRowSchema = z.object({
  week_start: z.string().min(1),
  position_ids: z.string(),
  updated_at: isoDateTimeSchema,
  updated_seq: updatedSeqSchema,
});

/**
 * LENIENT on purpose — deliberately not offmatEntryMutationRowSchema: one row
 * failing here would reject the whole pulled response and stop the device's
 * cursor. Readers use readOffmatValue, which skips unknown or invalid rows (a
 * newer device's key, say).
 */
export const offmatEntryRowSchema = z.object({
  scope: z.string().min(1),
  key: z.string().min(1),
  value: z.string(),
  updated_at: isoDateTimeSchema,
  updated_seq: updatedSeqSchema,
});

/** srs_state is derived server-side (§4.7): full row schema only, NO mutation schema. */
export const srsStateRowSchema = z.object({
  technique_id: idSchema,
  ease_factor: z.number(),
  interval_days: z.number().int().nonnegative(),
  repetitions: z.number().int().nonnegative(),
  next_review: isoDateTimeSchema,
  last_review: isoDateTimeSchema.nullable(),
  seed_ease_factor: z.number(),
  seed_interval_days: z.number().int().nonnegative(),
  seed_repetitions: z.number().int().nonnegative(),
  seed_next_review: isoDateTimeSchema.nullable(),
  seed_last_review: isoDateTimeSchema.nullable(),
  updated_at: isoDateTimeSchema,
  updated_seq: updatedSeqSchema,
});

// ─── Sync mutations (§4) ─────────────────────────────────────────────────────

const mutationBase = {
  opId: z.string().min(1),
  baseUpdatedAt: isoDateTimeSchema.nullable(),
};

/**
 * Discriminated on `table`. srs_state is deliberately ABSENT: mutations
 * targeting it must fail validation and be acked as rejected (§4.7).
 */
export const syncMutationSchema = z.discriminatedUnion('table', [
  z.object({
    ...mutationBase,
    table: z.literal('positions'),
    pk: pkStringSchema,
    row: positionMutationRowSchema,
  }),
  z.object({
    ...mutationBase,
    table: z.literal('techniques'),
    pk: pkStringSchema,
    row: techniqueMutationRowSchema,
  }),
  z.object({
    ...mutationBase,
    table: z.literal('concepts'),
    pk: pkStringSchema,
    row: conceptMutationRowSchema,
  }),
  z.object({
    ...mutationBase,
    table: z.literal('technique_concepts'),
    pk: pkTupleSchema,
    row: techniqueConceptMutationRowSchema,
  }),
  z.object({
    ...mutationBase,
    table: z.literal('review_log'),
    pk: pkStringSchema,
    row: reviewLogMutationRowSchema,
  }),
  z.object({
    ...mutationBase,
    table: z.literal('rehearsal_log'),
    pk: pkStringSchema,
    row: rehearsalLogMutationRowSchema,
  }),
  z.object({
    ...mutationBase,
    table: z.literal('inbox_items'),
    pk: pkStringSchema,
    row: inboxItemMutationRowSchema,
  }),
  z.object({
    ...mutationBase,
    table: z.literal('media'),
    pk: pkStringSchema,
    row: mediaMutationRowSchema,
  }),
  z.object({
    ...mutationBase,
    table: z.literal('graph_layout'),
    pk: pkStringSchema,
    row: graphLayoutMutationRowSchema,
  }),
  z.object({
    ...mutationBase,
    table: z.literal('weekly_themes'),
    pk: pkStringSchema,
    row: weeklyThemeMutationRowSchema,
  }),
  z
    .object({
      ...mutationBase,
      table: z.literal('offmat_entries'),
      pk: pkTupleSchema,
      row: offmatEntryMutationRowSchema,
    })
    .refine((m) => m.pk[0] === m.row.scope && m.pk[1] === m.row.key, {
      message: 'pk is not [row.scope, row.key]',
      path: ['pk'],
    }),
  z
    .object({
      ...mutationBase,
      table: z.literal('rule_review_log'),
      pk: pkStringSchema,
      row: ruleReviewLogMutationRowSchema,
    })
    .refine((m) => m.pk === m.row.id, { message: 'pk is not row.id', path: ['pk'] }),
]);

export const syncRequestSchema = z.object({
  cursor: z.number().int().nonnegative(),
  mutations: z.array(syncMutationSchema),
});

export const syncResultSchema = z.object({
  opId: z.string().min(1),
  status: z.enum(['applied', 'rejected']),
  reason: z.string().optional(),
});

export const syncTableNameSchema = z.enum([
  'positions',
  'techniques',
  'concepts',
  'technique_concepts',
  'srs_state',
  'review_log',
  'rehearsal_log',
  'inbox_items',
  'media',
  'graph_layout',
  'weekly_themes',
  'offmat_entries',
  'rule_review_log',
]);

export const syncConflictSchema = z.object({
  table: syncTableNameSchema,
  pk: syncPkSchema,
  replacedAt: isoDateTimeSchema,
});

export const syncChangesSchema = z.object({
  positions: z.array(positionRowSchema).optional(),
  techniques: z.array(techniqueRowSchema).optional(),
  concepts: z.array(conceptRowSchema).optional(),
  technique_concepts: z.array(techniqueConceptRowSchema).optional(),
  srs_state: z.array(srsStateRowSchema).optional(),
  review_log: z.array(reviewLogRowSchema).optional(),
  rehearsal_log: z.array(rehearsalLogRowSchema).optional(),
  inbox_items: z.array(inboxItemRowSchema).optional(),
  media: z.array(mediaRowSchema).optional(),
  graph_layout: z.array(graphLayoutRowSchema).optional(),
  weekly_themes: z.array(weeklyThemeRowSchema).optional(),
  offmat_entries: z.array(offmatEntryRowSchema).optional(),
  rule_review_log: z.array(ruleReviewLogRowSchema).optional(),
});

export const syncResponseSchema = z.object({
  results: z.array(syncResultSchema),
  changes: syncChangesSchema,
  conflicts: z.array(syncConflictSchema),
  cursor: z.number().int().nonnegative(),
});

export const bootstrapResponseSchema = z.object({
  cursor: z.number().int().nonnegative(),
  changes: syncChangesSchema,
});

// ─── AI contracts (§6) ───────────────────────────────────────────────────────

export const recallQualitySchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
]);

export const structureRequestSchema = z.object({
  rawText: z.string().min(1),
  hint: z.string().optional(),
});

export const structureEntryMetadataSchema = z.object({
  type: z.string().optional(),
  leadsTo: z.string().optional(),
  trigger: z.string().optional(),
  // Only 1 (A-game) and 2 exist (§7); anything else the model invents is
  // dropped rather than persisted — out-of-range values sort ahead of A-game
  // in the sibling comparator and can't be seen or cleared in the merge UI.
  priority: z.number().int().min(1).max(2).optional().catch(undefined),
  cue: z.string().optional(),
  giOnly: z.boolean().optional(),
});

export const structureEntrySchema = z.object({
  action: z.enum(['new', 'append', 'update']),
  techniqueId: z.string().optional(),
  name: z.string().min(1),
  notesMd: z.string(),
  metadata: structureEntryMetadataSchema.optional(),
  // The dedup judgement (§3 "One card per move per position"): a `new`
  // entry the model thinks may repeat a card, and why — both optional, so
  // an old bundle (which strips them) and an old proposal parse as before.
  maybeSameAs: z.string().optional(),
  reason: z.string().optional(),
});

export const structureNewPositionSchema = z.object({
  name: z.string().min(1),
  kind: z.enum(['position', 'thematic']),
  type: z.string().optional(),
});

export const structureTargetSchema = z.object({
  positionId: z.string().optional(),
  newPosition: structureNewPositionSchema.optional(),
  entries: z.array(structureEntrySchema),
});

export const structureProposalSchema = z.object({
  targets: z.array(structureTargetSchema),
  summary: z.string(),
});

export const conceptsRequestSchema = z.object({
  name: z.string().min(1),
  notesMd: z.string(),
  trigger: z.string().optional(),
  existing: z.array(z.string()),
});

export const conceptSuggestionSchema = z.object({
  conceptId: idSchema,
  confidence: z.enum(['high', 'medium', 'low']),
  reason: z.string(),
});

export const conceptSuggestionsResponseSchema = z.object({
  suggestions: z.array(conceptSuggestionSchema).max(6),
});

export const recallGradeRequestSchema = z.object({
  techniqueName: z.string().min(1),
  notesMd: z.string(),
  cue: z.string().optional(),
  recalledText: z.string().min(1),
});

export const recallGradeSchema = z.object({
  suggestedQuality: recallQualitySchema,
  missedPoints: z.array(z.string()),
  gotPoints: z.array(z.string()),
  comment: z.string(),
});

export const askRequestSchema = z.object({
  question: z.string().min(1),
});

export const healthResponseSchema = z.object({
  ok: z.boolean(),
  version: z.string(),
});

// ─── Auth (§5) ───────────────────────────────────────────────────────────────

/** 32 bytes of PBKDF2 output as lowercase hex. */
export const derivedKeySchema = z.string().regex(/^[0-9a-f]{64}$/);

export const authStatusResponseSchema = z.object({
  passwordSet: z.boolean(),
});

export const authLoginRequestSchema = z.object({
  derivedKey: derivedKeySchema,
  label: z.string().max(80).optional(),
});

export const authSetupRequestSchema = z.object({
  derivedKey: derivedKeySchema,
  label: z.string().max(80).optional(),
});

export const authChangePasswordRequestSchema = z.object({
  currentDerivedKey: derivedKeySchema,
  newDerivedKey: derivedKeySchema,
});

export const authSessionResponseSchema = z.object({
  sessionToken: z.string().min(1),
});
