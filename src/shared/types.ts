/**
 * Shared domain types — TS mirrors of the D1 schema (SPEC §3), sync protocol
 * shapes (§4), and AI contracts (§6). Written once by F0; read-only afterward.
 *
 * Conventions:
 * - Column names match SQL exactly (snake_case) so rows round-trip untouched.
 * - Booleans are SQLite INTEGER 0/1 (`BoolInt`).
 * - Timestamps are UTC ISO-8601 strings with `Z` (`new Date().toISOString()`).
 * - `updated_seq` is OPTIONAL on row types: client-side it is absent until the
 *   server echo (the server always assigns it on write). Mutation payloads
 *   omit it entirely (see MutationRow / schemas.ts).
 */

export type BoolInt = 0 | 1;

/** UTC ISO-8601 with Z. Alias for documentation purposes. */
export type IsoDateTime = string;

// ─── Rows (§3) ───────────────────────────────────────────────────────────────

export type PositionKind = 'position' | 'thematic';

export interface PositionRow {
  id: string;
  name: string;
  /** 'position' shows in the graph; 'thematic' is notes-only. */
  kind: PositionKind;
  type: string | null;
  notes_md: string;
  sort_order: number;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
  updated_seq?: number;
  deleted_at: IsoDateTime | null;
}

export interface TechniqueRow {
  id: string;
  position_id: string;
  name: string;
  type: string | null;
  leads_to: string | null;
  trigger: string | null;
  priority: number | null;
  cue: string | null;
  gi_only: BoolInt;
  in_gameplan: BoolInt;
  notes_md: string;
  sort_order: number;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
  updated_seq?: number;
  deleted_at: IsoDateTime | null;
}

export interface ConceptRow {
  id: string;
  name: string;
  layer: number;
  universal: BoolInt;
  description: string;
  updated_at: IsoDateTime;
  updated_seq?: number;
  deleted_at: IsoDateTime | null;
}

/** Compound PK (technique_id, concept_id); Dexie key `[technique_id+concept_id]`. */
export interface TechniqueConceptRow {
  technique_id: string;
  concept_id: string;
  updated_at: IsoDateTime;
  updated_seq?: number;
  deleted_at: IsoDateTime | null;
}

/**
 * DERIVED CACHE (§4.7) — recomputed by folding SM-2 over review_log, starting
 * from the immutable `seed_*` base (imported legacy state for migrated
 * techniques, SM-2 defaults otherwise). Never LWW-merged, never written
 * directly by clients (such mutations are rejected).
 * No tombstone: liveness follows the technique row.
 */
export interface SrsStateRow {
  technique_id: string;
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  next_review: IsoDateTime;
  last_review: IsoDateTime | null;
  /** Fold base (§9): set once at row creation / migration, never recomputed. */
  seed_ease_factor: number;
  seed_interval_days: number;
  seed_repetitions: number;
  seed_next_review: IsoDateTime | null;
  seed_last_review: IsoDateTime | null;
  updated_at: IsoDateTime;
  updated_seq?: number;
}

/** Append-only SOURCE OF TRUTH for SRS. INSERT OR IGNORE by id; no updates. */
export interface ReviewLogRow {
  id: string; // ULID
  technique_id: string;
  /** SM-2 quality 0–5. */
  quality: number;
  /** 0 = logged-only (same-day self-test, §7); skipped by foldSrs. */
  advances: BoolInt;
  recalled_text: string | null;
  ai_suggested_quality: number | null;
  reviewed_at: IsoDateTime;
  updated_seq?: number;
}

export type RehearsalMode = 'timer' | 'chain';

/** Append-only. */
export interface RehearsalLogRow {
  id: string; // ULID
  technique_id: string | null;
  mode: RehearsalMode;
  duration_s: number;
  completed_at: IsoDateTime;
  updated_seq?: number;
}

export type InboxSource = 'typed' | 'share' | 'import';
export type InboxStatus = 'pending' | 'proposed' | 'merged' | 'discarded';

export interface InboxItemRow {
  id: string; // ULID
  raw_text: string;
  source: InboxSource;
  status: InboxStatus;
  /** JSON-serialized StructureProposal, once proposed. */
  proposal_json: string | null;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
  updated_seq?: number;
  deleted_at: IsoDateTime | null;
}

export type MediaOwnerKind = 'position' | 'technique';

/**
 * Video attachment (§3 media) — polymorphic owner, LWW-merged, tombstoned.
 * `url` is the CANONICAL form produced by shared/video.ts parseVideoUrl and
 * carries the link's start time; cards derive the player, thumbnail and start
 * by re-parsing it at render time (a parser fix then applies retroactively).
 * `provider` / `provider_id` are informational: a newer version may write a
 * provider this one doesn't know, so readers never branch on them.
 */
export interface MediaRow {
  id: string; // ULID
  owner_kind: MediaOwnerKind;
  owner_id: string;
  provider: string;
  provider_id: string;
  url: string;
  title: string;
  sort_order: number;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
  updated_seq?: number;
  deleted_at: IsoDateTime | null;
}

/**
 * Graph skeleton layout (§4) — one row per position; coordinates are node
 * CENTRES in React Flow flow space. Client-writable, LWW-merged.
 * No tombstone: liveness follows the position row (like srs_state) — dead rows
 * are pruned locally by the graph's structural reconcile, never by a delete op.
 * `source` distinguishes an auto-placed row from one the user dragged; only
 * user-initiated writes (drag stop, auto-arrange) are pushed — the skeleton is
 * deterministic, so derived `auto` rows are reproducible on every device.
 */
export interface GraphLayoutRow {
  position_id: string;
  x: number;
  y: number;
  source: 'auto' | 'user';
  updated_at: IsoDateTime;
  updated_seq?: number;
}

/**
 * One week's review theme (§3, §7 "Weekly theme") — the positions picked for
 * the local week starting `week_start` (a Monday, `YYYY-MM-DD`). Client-
 * writable, LWW-merged, last pick wins (no revisions, §4). No tombstone: a
 * week's theme is replaced, never deleted, and a week without a row carries
 * the latest earlier row's theme. `position_ids` is the canonical JSON text
 * of shared/weeklyTheme.ts (`themePositionIdsText`); readers parse it
 * tolerantly (`parseThemePositionIds`), since pulled rows are validated
 * leniently.
 */
export interface WeeklyThemeRow {
  week_start: string;
  position_ids: string;
  updated_at: IsoDateTime;
  updated_seq?: number;
}

/**
 * One off-mat input (§3 offmat_entries, §7 "Off the mat") — `scope` is a
 * week's local Monday (`YYYY-MM-DD`), `profile` or `comp:<ULID>`; `key` one
 * input of that scope (shared/offmatEntry.ts registry); `value` the canonical
 * JSON text of one scalar, the JSON `null` when cleared. Client-writable,
 * LWW-merged per row, the later edit wins (no revisions, §4). No tombstone:
 * clearing writes `null`. Pulled rows are validated leniently, so readers
 * parse `value` tolerantly (`readOffmatValue`).
 */
export interface OffmatEntryRow {
  scope: string;
  key: string;
  value: string;
  updated_at: IsoDateTime;
  updated_seq?: number;
}

/**
 * One answer to a Rules question (§3 rule_review_log, §7 "Rules"). Append-only
 * like review_log: INSERT OR IGNORE by id, never updated or deleted. A
 * question's schedule is folded on the client from its answers at its current
 * revision (shared/rules/progress.ts); nothing server-side derives from it.
 */
export interface RuleReviewLogRow {
  id: string; // ULID
  /** A question id (shared/rules/questions.ts), e.g. 'ibjjf.legal.heel_hook.c4'. */
  item_id: string;
  /** The question's revision when answered. */
  item_rev: number;
  /** SM-2 quality 0–5 (one-tap answers: 4 right, 1 wrong). */
  quality: number;
  /** 0 = logged only (answered again the same day, not due). */
  advances: BoolInt;
  /** The option code chosen; null for an "explain it" self-grade. */
  answer: string | null;
  reviewed_at: IsoDateTime;
  updated_seq?: number;
}

/** Server-only, NOT synced: LWW losers land here (§3). */
export interface RevisionRow {
  id: number;
  entity_table: string;
  entity_id: string;
  content_json: string;
  replaced_at: IsoDateTime;
}

// ─── Sync protocol (§4) ──────────────────────────────────────────────────────

export interface SyncTableRowMap {
  positions: PositionRow;
  techniques: TechniqueRow;
  concepts: ConceptRow;
  technique_concepts: TechniqueConceptRow;
  srs_state: SrsStateRow;
  review_log: ReviewLogRow;
  rehearsal_log: RehearsalLogRow;
  inbox_items: InboxItemRow;
  media: MediaRow;
  graph_layout: GraphLayoutRow;
  weekly_themes: WeeklyThemeRow;
  offmat_entries: OffmatEntryRow;
  rule_review_log: RuleReviewLogRow;
}

export type SyncTableName = keyof SyncTableRowMap;

/**
 * Tables clients may write via sync mutations. srs_state is derived — the
 * server rejects mutations targeting it (§4.7) — but it still syncs DOWN as
 * ordinary pulled changes.
 */
export type MutationTableName = Exclude<SyncTableName, 'srs_state'>;

/**
 * Tuple form is for the two-column pks: technique_concepts
 * [technique_id, concept_id] and offmat_entries [scope, key].
 */
export type SyncPk = string | [string, string];

/** The mutation tables keyed by a two-column pk (SYNC_TABLES column order). */
export type TuplePkTableName = 'technique_concepts' | 'offmat_entries';

/** Mutation payload rows NEVER carry updated_seq — the server assigns it. */
export type MutationRow<T extends SyncTableName = SyncTableName> = Omit<
  SyncTableRowMap[T],
  'updated_seq'
>;

export interface SyncMutationFor<T extends MutationTableName> {
  opId: string; // ULID — idempotency key (applied_ops)
  table: T;
  pk: T extends TuplePkTableName ? [string, string] : string;
  row: MutationRow<T>;
  /**
   * The row's updated_at as last seen by this client (null = created blind).
   * Used server-side only for conflict DETECTION (§4.5); LWW decides winners.
   */
  baseUpdatedAt: IsoDateTime | null;
}

export type SyncMutation = { [T in MutationTableName]: SyncMutationFor<T> }[MutationTableName];

export interface SyncRequest {
  cursor: number;
  mutations: SyncMutation[];
}

export interface SyncResult {
  opId: string;
  status: 'applied' | 'rejected';
  reason?: string;
}

export interface SyncConflict {
  table: SyncTableName;
  pk: SyncPk;
  replacedAt: IsoDateTime;
}

/** All rows with updated_seq > request cursor, keyed by table. */
export type SyncChanges = { [T in SyncTableName]?: SyncTableRowMap[T][] };

export interface SyncResponse {
  results: SyncResult[];
  changes: SyncChanges;
  conflicts: SyncConflict[];
  /** New max seq — client advances monotonically: max(local, cursor). */
  cursor: number;
}

/** GET /api/sync/bootstrap — cursor is read BEFORE dumping tables (§4). */
export interface BootstrapResponse {
  cursor: number;
  changes: SyncChanges;
}

/** Client outbox entry (Dexie), F3. */
export interface OutboxEntry {
  opId: string;
  table: MutationTableName;
  pk: SyncPk;
  row: MutationRow;
  baseUpdatedAt: IsoDateTime | null;
  queuedAt: IsoDateTime;
}

export interface DeadLetterEntry extends OutboxEntry {
  reason: string;
  deadLetteredAt: IsoDateTime;
}

export type SyncStateName = 'idle' | 'syncing' | 'offline' | 'error';

/** Shape returned by useSyncStatus() (§4). */
export interface SyncStatus {
  state: SyncStateName;
  pending: number;
  deadLettered: number;
}

// ─── SRS (§8, §9) ────────────────────────────────────────────────────────────

/** Precedence: new (reps=0) BEATS due; then due → mastered → reviewing → learning. */
export type SrsStatus = 'new' | 'due' | 'mastered' | 'reviewing' | 'learning';

/** The SM-2 accumulator threaded through scheduleReview / foldSrs (F1). */
export interface Sm2State {
  easeFactor: number;
  intervalDays: number;
  repetitions: number;
}

/** foldSrs output — everything needed to (re)build an srs_state row. */
export interface SrsFoldResult extends Sm2State {
  nextReview: IsoDateTime;
  lastReview: IsoDateTime | null;
}

/**
 * foldSrs starting point (§9): SM-2 defaults for app-created techniques, the
 * verbatim legacy state for migrated ones (srs_state.seed_* columns). Making
 * the base explicit is what keeps a migrated card's history from being wiped
 * by the first post-migration fold (which otherwise restarts from defaults).
 */
export interface SrsSeed extends Sm2State {
  nextReview: IsoDateTime | null;
  lastReview: IsoDateTime | null;
}

// ─── AI contracts (§6) ───────────────────────────────────────────────────────

export type RecallQuality = 0 | 1 | 2 | 3 | 4 | 5;

export interface StructureRequest {
  rawText: string;
  hint?: string;
}

export type StructureAction = 'new' | 'append' | 'update';

export interface StructureEntryMetadata {
  type?: string;
  leadsTo?: string;
  trigger?: string;
  priority?: number;
  cue?: string;
  giOnly?: boolean;
}

export interface StructureEntry {
  action: StructureAction;
  techniqueId?: string;
  name: string;
  notesMd: string;
  metadata?: StructureEntryMetadata;
  /** A `new` entry that may repeat this existing card (the model is unsure, §3). */
  maybeSameAs?: string;
  /** One sentence for the user: why it goes into a card, may repeat one, or stays apart. */
  reason?: string;
}

export interface StructureNewPosition {
  name: string;
  kind: PositionKind;
  type?: string;
}

/** Exactly one of positionId / newPosition should be set. */
export interface StructureTarget {
  positionId?: string;
  newPosition?: StructureNewPosition;
  entries: StructureEntry[];
}

export interface StructureProposal {
  targets: StructureTarget[];
  summary: string;
}

export interface ConceptsRequest {
  name: string;
  notesMd: string;
  trigger?: string;
  /** Concept ids already tagged on the technique. */
  existing: string[];
}

export type ConceptConfidence = 'high' | 'medium' | 'low';

export interface ConceptSuggestion {
  conceptId: string;
  confidence: ConceptConfidence;
  reason: string;
}

export interface ConceptSuggestionsResponse {
  suggestions: ConceptSuggestion[];
}

export interface RecallGradeRequest {
  techniqueName: string;
  notesMd: string;
  cue?: string;
  recalledText: string;
}

export interface RecallGrade {
  suggestedQuality: RecallQuality;
  missedPoints: string[];
  gotPoints: string[];
  comment: string;
}

export interface AskRequest {
  question: string;
}

// ─── Auth API (§5) ───────────────────────────────────────────────────────────

export interface AuthStatusResponse {
  passwordSet: boolean;
}

export interface AuthLoginRequest {
  /** Hex of PBKDF2(password) computed client-side — never the raw password. */
  derivedKey: string;
  /** Human label for the session, e.g. "Android · Chrome". */
  label?: string;
}

export interface AuthSetupRequest {
  derivedKey: string;
  label?: string;
}

export interface AuthChangePasswordRequest {
  currentDerivedKey: string;
  newDerivedKey: string;
}

export interface AuthSessionResponse {
  sessionToken: string;
}

/** 429 body when login is locked out. */
export interface AuthLockedResponse {
  error: 'locked';
  retryAfterS: number;
}

// ─── Misc API ────────────────────────────────────────────────────────────────

export interface HealthResponse {
  ok: boolean;
  version: string;
}
