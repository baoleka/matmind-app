/**
 * [F8] Inbox pure logic (SPEC §7 Inbox): parse a stored StructureProposal,
 * resolve it against local positions/techniques into an editable merge plan,
 * and compute the exact writes "Apply n changes" performs.
 *
 * Data-safety rules baked in (do not simplify):
 * - Dangling AI references (positionId / techniqueId that don't exist) are
 *   downgraded to `new` instead of failing or silently dropping the notes.
 * - New ids are derived from names with the §7 collision rule (`_2`, `_3` …)
 *   against ALL known ids INCLUDING tombstones and positions — reusing a
 *   tombstoned id would revive and clobber the dead row's history; the graph
 *   keys positions and techniques by bare id. Ids the AI referenced that this
 *   mirror lacks are taken too: the server has that row, and minting its id
 *   here would overwrite it wholesale on push.
 * - Two accepted appends onto the SAME technique chain (the second builds on
 *   the first's computed notes) — computing both from the stale base would
 *   lose the first append.
 * - buildApplyPlan re-resolves append/update targets against the rows passed
 *   AT APPLY TIME and bases notes on the live notes_md — a concurrent remote
 *   edit pulled after the preview was built must not be clobbered. A field
 *   the preview left untouched follows the live row.
 * - Name-only entry resolution stays in the target position (and its
 *   both-ends partners): the same technique from another starting position
 *   is another card (owner decision 2026-10-20).
 * - An append/update onto a reference page (`type = 'reference'`,
 *   shared/reviewCard.ts) keeps the sentinel whatever type the AI proposed,
 *   judged again against the live row at apply time (`applyType`).
 *
 * The dedup check (SPEC §3 "One card per move per position"; matcher in
 * shared/dedup.ts): every entry is resolved — a new card, an append into the
 * card it repeats (only its new blocks), skipped (nothing new), or a question
 * for the user. The app acts alone only on an exact name in the position and
 * on the AI's own appends; anything uncertain is asked, and Apply waits for
 * the answer. The apply re-runs the same exact-name check against the live
 * rows, so no two cards of one position ever share a name.
 */
import {
  appendNotes,
  atOwnEdge,
  bothEndsPartners,
  candidateCards,
  compareNames,
  fillBlankFields,
  nameKey,
  namesAnotherMove,
  readsAsCondition,
  novelNotes,
  positionPhrases,
  probableNameCard,
  sameNameCard,
  type CardFields,
  type MoveRef,
} from '../../../shared/dedup';
import { headUnits } from '../../../shared/clip';
import { deriveContentId, sanitizeId } from '../../../shared/ids';
import { formatNotes } from '../../../shared/notesFormat';
import { isReference, resolveTypeWrite } from '../../../shared/reviewCard';
import { structureProposalSchema } from '../../../shared/schemas';
import type {
  BoolInt,
  InboxItemRow,
  PositionKind,
  PositionRow,
  StructureAction,
  StructureEntry,
  StructureEntryMetadata,
  StructureNewPosition,
  StructureProposal,
  TechniqueRow,
} from '../../../shared/types';

export { appendNotes };

// ─── Proposal parsing ────────────────────────────────────────────────────────

/** Parse + zod-validate a stored proposal_json. null = absent or corrupt. */
export function parseProposal(json: string | null): StructureProposal | null {
  if (json === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const result = structureProposalSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

// ─── Merge plan (editable preview state) ─────────────────────────────────────

/** Why an entry is a question for the user ("Your call", SPEC §7 Inbox). */
export type AskWhy =
  /** The AI flagged it (`maybeSameAs`). */
  | 'ai-unsure'
  /** The same core words as a card of the position, or only a category word. */
  | 'probable-name'
  /** The same transition may be filed at its other end. */
  | 'both-ends'
  /** The AI added it to a card of another starting position. */
  | 'other-position'
  /** Same name as a reference page of the position. */
  | 'reference-page';

/** Who settled an entry into an existing card. */
export type MergeBy = 'exact' | 'ai' | 'you';

/** How the dedup check settled an entry. */
export type EntryResolution =
  /** A new card. `reason`: the AI's, when it kept the card apart from a look-alike. */
  | { kind: 'create'; reason: string | null }
  /** A new card the user kept apart from `from` (answered "Different", or picked "A new card"). */
  | { kind: 'kept'; from: TechniqueRow }
  /** Its new blocks go into `existing`; `verbatim`: written as is (the user's own text). */
  | {
      kind: 'merge';
      by: MergeBy;
      reason: string | null;
      verbatim: boolean;
      /** A merge by name into another card than the AI's: the card the AI picked. */
      picked?: { name: string; positionId: string };
    }
  /** `existing` already says all of it: off, nothing written unless turned on. */
  | { kind: 'skip'; by: MergeBy; reason: string | null }
  /** The AI's "update": the notes of `existing` are replaced. */
  | { kind: 'update'; reason: string | null }
  /** Asked: is it `match`? Apply waits for the answer. */
  | { kind: 'ask'; match: TechniqueRow; why: AskWhy; reason: string | null };

/** The AI's own entry, kept so "A new card" can restore it after a merge. */
export interface ProposedEntry {
  name: string;
  notesMd: string;
  type: string | null;
  leadsTo: string | null;
  trigger: string | null;
  priority: number | null;
  cue: string | null;
  giOnly: boolean;
}

/** One option of an entry's "Goes to" select: a card it could go into. */
export interface CardChoice {
  id: string;
  /** The card's name ("Knee Slide"). */
  name: string;
  /** What the select shows: the name, its position when it differs, "page" for a page. */
  label: string;
}

export interface MergeEntryDraft {
  /** Stable key `${targetIndex}.${entryIndex}` for React lists + updates. */
  key: string;
  /** Resolved action (a dangling append/update is downgraded to 'new'). */
  action: StructureAction;
  originalAction: StructureAction;
  /** Resolved existing technique for append/update; null for new. */
  existing: TechniqueRow | null;
  /** True when the AI referenced a technique that doesn't exist locally. */
  danglingTechnique: boolean;
  accepted: boolean;
  // Editable fields (prefilled from existing row for append/update so an
  // apply never nulls out metadata the AI didn't mention):
  name: string;
  notesMd: string;
  type: string | null;
  leadsTo: string | null;
  trigger: string | null;
  priority: number | null;
  cue: string | null;
  giOnly: boolean;
  /** How the dedup check settled it (SPEC §3). */
  resolution: EntryResolution;
  /** The AI's own entry (name, notes, metadata) — what "A new card" restores. */
  proposed: ProposedEntry;
  /** The live position the entry is checked in; null for a position this apply creates. */
  positionId: string | null;
  /** The "Goes to" options: the cards it could repeat (empty for an update). */
  choices: CardChoice[];
  /** Lines of the note left out because the card already says them. */
  covered: string[];
  /** Kept lines the card also says in another place (kept: they may belong here too). */
  elsewhere: string[];
  /** Kept lines the card already says in the same place: they keep what is new in its place. */
  repeated: string[];
  /** How many more mentions of the same move in this note were folded into it. */
  folded: number;
}

export interface MergeTargetDraft {
  key: string;
  /** Existing target position, when resolved. */
  position: PositionRow | null;
  /** New position to create (also the dangling-positionId fallback). */
  newPosition: StructureNewPosition | null;
  /** True when positionId didn't resolve and we fell back to creating it. */
  danglingPosition: boolean;
  entries: MergeEntryDraft[];
}

export interface MergePlan {
  targets: MergeTargetDraft[];
  summary: string;
  /** Every technique id the AI referenced: never minted for a new card. */
  referencedIds: string[];
}

function isAlive(row: { deleted_at: string | null }): boolean {
  return row.deleted_at === null;
}

/** The unique live position a name (or an id-ish string) names, else null. */
function livePositionByName(
  name: string,
  livePositions: ReadonlyMap<string, PositionRow>,
): PositionRow | null {
  const key = nameKey(name);
  if (key === '') return null;
  const hits = [...livePositions.values()].filter(
    (row) =>
      nameKey(row.name) === key || positionPhrases(row).some((phrase) => phrase.join(' ') === key),
  );
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/**
 * Resolve an entry that arrived WITHOUT a techniqueId, inside its TARGET
 * position only (by sanitized name, then by derived id). Real content has
 * same-name techniques in different positions (seed data: two 'Entry to
 * SLX'), and the same technique from another starting position is another
 * card (owner decision 2026-10-20): a name-only entry never lands on another
 * position's card — no match downgrades to a safe create.
 */
function resolveTechniqueByName(
  name: string,
  positionId: string | null,
  liveTechniques: ReadonlyMap<string, TechniqueRow>,
): TechniqueRow | null {
  if (positionId === null) return null;
  const nameKeyId = sanitizeId(name);
  const scoped = [...liveTechniques.values()]
    .filter((row) => row.position_id === positionId && sanitizeId(row.name) === nameKeyId)
    .sort((a, b) => a.id.localeCompare(b.id));
  const scopedHit = scoped.find((row) => row.id === nameKeyId) ?? scoped[0];
  if (scopedHit !== undefined) return scopedHit;
  // Renamed row that kept its derived id, within the target position.
  const byId = liveTechniques.get(nameKeyId);
  return byId !== undefined && byId.position_id === positionId ? byId : null;
}

/** The AI's proposed type, minus the reference sentinel (never an AI proposal). */
function aiType(type: string | null | undefined): string | null | undefined {
  return isReference({ type }) ? undefined : type;
}

function proposedOf(entry: StructureEntry): ProposedEntry {
  const metadata = entry.metadata ?? {};
  return {
    name: entry.name,
    notesMd: entry.notesMd,
    type: aiType(metadata.type) ?? null,
    leadsTo: metadata.leadsTo ?? null,
    trigger: metadata.trigger ?? null,
    priority: metadata.priority ?? null,
    cue: metadata.cue ?? null,
    giOnly: metadata.giOnly ?? false,
  };
}

/** The AI's entry in other words. What nobody changed stays as it was, unsaid where it said nothing. */
function inWords(entry: StructureEntry, words: ProposedEntry): StructureEntry {
  const own = proposedOf(entry);
  const metadata: StructureEntryMetadata = { ...entry.metadata };
  if (words.type !== own.type) metadata.type = words.type ?? undefined;
  if (words.leadsTo !== own.leadsTo) metadata.leadsTo = words.leadsTo ?? undefined;
  if (words.trigger !== own.trigger) metadata.trigger = words.trigger ?? undefined;
  if (words.priority !== own.priority) metadata.priority = words.priority ?? undefined;
  if (words.cue !== own.cue) metadata.cue = words.cue ?? undefined;
  if (words.giOnly !== own.giOnly) metadata.giOnly = words.giOnly;
  return { ...entry, name: words.name, notesMd: words.notesMd, metadata };
}

/** A reason from the AI, trimmed and clipped to one readable sentence. */
export const REASON_MAX = 240;

function cleanReason(reason: string | undefined): string | null {
  const text = reason?.replace(/\s+/gu, ' ').trim() ?? '';
  if (text === '') return null;
  // Never half a surrogate pair (shared/clip.ts): a cut pair shows as "�"
  // (a skin-tone or ZWJ emoji can still lose its tail).
  return text.length <= REASON_MAX ? text : `${headUnits(text, REASON_MAX - 1).trimEnd()}…`;
}

function cardFields(row: TechniqueRow): CardFields {
  return {
    type: row.type,
    leads_to: row.leads_to,
    trigger: row.trigger,
    priority: row.priority,
    cue: row.cue,
  };
}

function proposedFields(proposed: ProposedEntry): CardFields {
  return {
    type: proposed.type,
    leads_to: proposed.leadsTo,
    trigger: proposed.trigger,
    priority: proposed.priority,
    cue: proposed.cue,
  };
}

/** A merge by name into another card, saying which card the AI had picked. */
function picked(entry: MergeEntryDraft, card: TechniqueRow): MergeEntryDraft {
  const resolution = entry.resolution;
  return resolution.kind === 'merge'
    ? {
        ...entry,
        resolution: { ...resolution, picked: { name: card.name, positionId: card.position_id } },
      }
    : entry;
}

/**
 * The name "A new card" takes: a variation's own name — the "### X" line its
 * notes open with (after the card's own title), of two words or more and no
 * condition ("Setup", "If they flatten out" name no card) — when the AI named
 * the entry for a card of its own position; else the entry's own name.
 */
function newCardName(
  proposed: ProposedEntry,
  card: TechniqueRow | null,
  positionId: string | null,
): string {
  if (card === null || card.position_id !== positionId) return proposed.name;
  if (nameKey(proposed.name) !== nameKey(card.name)) return proposed.name;
  for (const line of proposed.notesMd.split('\n')) {
    if (line.trim() === '') continue;
    const heading = /^\s*#{3,6}\s+(.+?)\s*$/u.exec(line)?.[1];
    if (heading === undefined) return proposed.name;
    const text = heading
      .replace(/\s+#+\s*$/u, '')
      .replace(/[*_`]/gu, '')
      .trim();
    if (nameKey(text) === nameKey(card.name)) continue;
    // A branch ("If they flatten out", "Then") names no card; a situation the
    // variation meets ("Against a Knee Shield") does.
    const branch = readsAsCondition(text) && !/^(?:against|vs|versus)\b/iu.test(text);
    return text.split(/\s+/u).length >= 2 && !branch ? text : proposed.name;
  }
  return proposed.name;
}

/** The draft fields of a new card: the AI's own entry. */
function newFields(proposed: ProposedEntry) {
  return {
    action: 'new' as const,
    existing: null,
    name: proposed.name,
    notesMd: proposed.notesMd,
    type: proposed.type,
    leadsTo: proposed.leadsTo,
    trigger: proposed.trigger,
    priority: proposed.priority,
    cue: proposed.cue,
    giOnly: proposed.giOnly,
    covered: [],
    elsewhere: [],
    repeated: [],
  };
}

/**
 * A merge's view of the whole note against its card: the new blocks it
 * shows (and Apply adds, against the card as it is then), the lines the
 * card already says, those it says in another place, and those it says that
 * come along to keep what is new in its place.
 */
function mergeView(
  notes: string,
  card: TechniqueRow,
): Pick<MergeEntryDraft, 'notesMd' | 'covered' | 'elsewhere' | 'repeated'> {
  const { novel, coveredLines, elsewhereLines, repeatedLines } = novelNotes(notes, card.notes_md, [
    card.name,
  ]);
  return {
    notesMd: novel,
    covered: coveredLines,
    elsewhere: elsewhereLines,
    repeated: repeatedLines,
  };
}

/**
 * The draft of an entry that goes into `card` because the dedup check (or the
 * user) said it repeats it: only the blocks the card lacks, the card's own
 * name and fields with only its blanks filled (its trigger is its Review
 * question). Nothing new at all → skipped: off, the full note kept for an
 * "add it anyway".
 */
function mergeInto(
  entry: MergeEntryDraft,
  card: TechniqueRow,
  by: MergeBy,
  reason: string | null,
): MergeEntryDraft {
  const view = mergeView(entry.proposed.notesMd, card);
  const { fields, filled } = fillBlankFields(cardFields(card), proposedFields(entry.proposed));
  const base = {
    ...entry,
    action: 'append' as const,
    existing: card,
    name: card.name,
    type: fields.type,
    leadsTo: fields.leads_to,
    trigger: fields.trigger,
    priority: fields.priority,
    cue: fields.cue,
    giOnly: card.gi_only === 1,
  };
  if (view.notesMd === '' && filled.length === 0) {
    return {
      ...base,
      notesMd: entry.proposed.notesMd,
      covered: view.covered,
      elsewhere: [],
      repeated: [],
      accepted: false,
      resolution: { kind: 'skip', by, reason },
    };
  }
  return {
    ...base,
    ...view,
    accepted: true,
    resolution: { kind: 'merge', by, reason, verbatim: false },
  };
}

/** A card's label in the "Goes to" select: its name, its position when it differs. */
function choiceLabel(
  card: TechniqueRow,
  here: string | null,
  positionNames: ReadonlyMap<string, string>,
): string {
  const where =
    card.position_id === here
      ? ''
      : ` · ${positionNames.get(card.position_id) ?? card.position_id}`;
  return `${card.name}${where}${isReference(card) ? ' · page' : ''}`;
}

interface PlanContext {
  positions: readonly PositionRow[];
  techniques: readonly TechniqueRow[];
  liveTechniques: ReadonlyMap<string, TechniqueRow>;
  positionNames: ReadonlyMap<string, string>;
}

function moveOf(proposed: ProposedEntry, positionId: string): MoveRef {
  return {
    name: proposed.name,
    position_id: positionId,
    leads_to: proposed.leadsTo,
    trigger: proposed.trigger,
    notes_md: proposed.notesMd,
  };
}

/** The "Goes to" options of an entry (the card it is settled on comes first). */
function choicesFor(
  proposed: ProposedEntry,
  positionId: string | null,
  settledOn: TechniqueRow | null,
  context: PlanContext,
): CardChoice[] {
  const cards: TechniqueRow[] = [];
  if (positionId !== null) {
    for (const candidate of candidateCards(
      moveOf(proposed, positionId),
      context.techniques,
      context.positions,
    )) {
      cards.push(candidate.card);
    }
  }
  if (settledOn !== null && !cards.some((row) => row.id === settledOn.id)) cards.unshift(settledOn);
  return cards.map((card) => ({
    id: card.id,
    name: card.name,
    label: choiceLabel(card, positionId, context.positionNames),
  }));
}

/** An entry whose "Goes to" offers the card it is settled on: one renamed or moved since may not repeat it. */
export function offersItsCard(
  entry: MergeEntryDraft,
  positions: readonly PositionRow[],
): MergeEntryDraft {
  const card = matchOf(entry);
  if (card === null || entry.resolution.kind === 'update') return entry;
  if (entry.choices.some((choice) => choice.id === card.id)) return entry;
  const names = new Map(positions.map((row) => [row.id, row.name] as const));
  const label = choiceLabel(card, entry.positionId, names);
  return { ...entry, choices: [{ id: card.id, name: card.name, label }, ...entry.choices] };
}

/** The dedup check of an entry that would create a card in `position`. */
function resolveNew(
  draft: MergeEntryDraft,
  entry: StructureEntry,
  position: PositionRow | null,
  context: PlanContext,
): MergeEntryDraft {
  const create = (): MergeEntryDraft => ({
    ...draft,
    ...newFields(draft.proposed),
    accepted: true,
    resolution: { kind: 'create', reason: cleanReason(entry.reason) },
  });
  if (position === null) return create();
  const { techniques, positions } = context;
  const ask = (match: TechniqueRow, why: AskWhy, reason: string | null): MergeEntryDraft => ({
    ...draft,
    ...newFields(draft.proposed),
    accepted: true,
    resolution: { kind: 'ask', match, why, reason },
  });

  const exact = sameNameCard(draft.proposed.name, position.id, techniques, positions);
  if (exact !== null) {
    return isReference(exact)
      ? ask(exact, 'reference-page', cleanReason(entry.reason))
      : mergeInto(draft, exact, 'exact', null);
  }
  // The AI's flag: any live card of the position or a partner (never capped
  // like the choices — a flagged card with another name scores low there).
  const flagged =
    entry.maybeSameAs === undefined ? undefined : context.liveTechniques.get(entry.maybeSameAs);
  if (flagged !== undefined && sameMoveScope(flagged, draft.proposed, position, context)) {
    return ask(flagged, 'ai-unsure', cleanReason(entry.reason));
  }
  const probable = probableNameCard(draft.proposed.name, position.id, techniques, positions);
  if (probable !== null) return ask(probable, 'probable-name', cleanReason(entry.reason));
  const partner = bothEndsPartners(
    moveOf(draft.proposed, position.id),
    techniques,
    positions,
    'name',
  )[0];
  if (partner !== undefined) return ask(partner, 'both-ends', cleanReason(entry.reason));
  return create();
}

/**
 * Whether notes keep every line of a card, each in its place and as written
 * (a repeated step too, the user's own spelling): replacing it loses nothing.
 * "As written" holds for the lines as they are, or once both are in the
 * house format (SPEC §10): the Worker hands back every capture tidied
 * (formatProposalNotes), while the card may not be yet — or was tidied since
 * the preview. A layout difference is never a lost line; a word still is.
 */
function keepsEveryLine(card: TechniqueRow, notes: string): boolean {
  if (novelNotes(card.notes_md, notes, [card.name]).novel !== '') return false;
  if (everyLineIn(card.notes_md, notes)) return true;
  const titles = [card.name];
  return everyLineIn(formatNotes(card.notes_md, { titles }), formatNotes(notes, { titles }));
}

/** Every non-blank line of `cardNotes` is in `notes`, as many times, as written. */
function everyLineIn(cardNotes: string, notes: string): boolean {
  const left = new Map<string, number>();
  for (const line of notes.split('\n')) {
    const text = line.trim();
    if (text !== '') left.set(text, (left.get(text) ?? 0) + 1);
  }
  return cardNotes.split('\n').every((line) => {
    const text = line.trim();
    if (text === '') return true;
    const count = left.get(text) ?? 0;
    left.set(text, count - 1);
    return count > 0;
  });
}

/** Whether `card` may take an entry filed under `position`: its own card, or a both-ends partner. */
function sameMoveScope(
  card: TechniqueRow,
  proposed: ProposedEntry,
  position: PositionRow,
  context: PlanContext,
): boolean {
  if (card.position_id === position.id) return true;
  return bothEndsPartners(
    moveOf(proposed, position.id),
    context.techniques,
    context.positions,
    'with-notes',
  ).some((partner) => partner.id === card.id);
}

function buildEntry(
  entry: StructureEntry,
  key: string,
  position: PositionRow | null,
  context: PlanContext,
): MergeEntryDraft {
  const proposed = proposedOf(entry);
  let existing: TechniqueRow | null = null;
  if (entry.action !== 'new') {
    existing =
      (entry.techniqueId !== undefined
        ? context.liveTechniques.get(entry.techniqueId)
        : undefined) ??
      resolveTechniqueByName(entry.name, position?.id ?? null, context.liveTechniques);
  }
  const metadata = entry.metadata ?? {};
  const draft: MergeEntryDraft = {
    key,
    action: existing === null ? 'new' : entry.action,
    originalAction: entry.action,
    existing,
    danglingTechnique: entry.action !== 'new' && existing === null,
    accepted: true,
    name: existing?.name ?? entry.name,
    notesMd: entry.notesMd,
    // Notes added to a reference page keep it one: the AI never sees the
    // sentinel, so its type must not silently turn the page back into a
    // review card (only the learner's own pick in the Type select does).
    // Nor does the AI ever MAKE a page: a proposed sentinel is no proposal
    // (only the editor's Review-card switch makes a reference page).
    type:
      existing !== null && isReference(existing)
        ? existing.type
        : (aiType(metadata.type) ?? existing?.type ?? null),
    leadsTo: metadata.leadsTo ?? existing?.leads_to ?? null,
    trigger: metadata.trigger ?? existing?.trigger ?? null,
    priority: metadata.priority ?? existing?.priority ?? null,
    cue: metadata.cue ?? existing?.cue ?? null,
    giOnly: metadata.giOnly ?? (existing !== null ? existing.gi_only === 1 : false),
    resolution: { kind: 'create', reason: null },
    proposed,
    positionId: position?.id ?? null,
    choices: [],
    covered: [],
    elsewhere: [],
    repeated: [],
    folded: 0,
  };

  let resolved: MergeEntryDraft;
  // The AI mixed up the ids: the entry's name is not its card's own, and is
  // a card of the filing position — where the AI's card is in another
  // position (the filing position and the name agree), or names another move
  // than the AI's card (never a shortening of it, never a page the AI chose):
  // that card, as a new entry of that name would go.
  const sameAs =
    existing !== null &&
    position !== null &&
    entry.name.trim() !== '' &&
    !isReference(existing) &&
    nameKey(entry.name) !== nameKey(existing.name) &&
    (existing.position_id !== position.id || namesAnotherMove(entry.name, existing.name, position))
      ? sameNameCard(entry.name, position.id, context.techniques, context.positions, {
          excludeId: existing.id,
        })
      : null;
  if (existing === null) {
    resolved = resolveNew(draft, entry, position, context);
  } else if (sameAs !== null) {
    resolved = isReference(sameAs)
      ? {
          ...draft,
          ...newFields(proposed),
          resolution: {
            kind: 'ask',
            match: sameAs,
            why: 'reference-page',
            reason: cleanReason(entry.reason),
          },
        }
      : picked(mergeInto(draft, sameAs, 'exact', cleanReason(entry.reason)), existing);
  } else if (position === null || !sameMoveScope(existing, proposed, position, context)) {
    // The AI put it in a card of another starting position (or filed it under
    // a position this apply creates, so the card is elsewhere): the owner's
    // rule says that is another card, so the user decides.
    resolved = {
      ...draft,
      ...newFields(proposed),
      resolution: {
        kind: 'ask',
        match: existing,
        why: 'other-position',
        reason: cleanReason(entry.reason),
      },
    };
  } else if (entry.action === 'update' && keepsEveryLine(existing, entry.notesMd)) {
    resolved = { ...draft, resolution: { kind: 'update', reason: cleanReason(entry.reason) } };
  } else if (entry.action === 'update') {
    // An update that would take lines out — a correction the app can only
    // add (the model never sees the card's notes): its new blocks, and only
    // the card's blank fields (its trigger is its Review question).
    resolved = mergeInto(draft, existing, 'ai', cleanReason(entry.reason));
  } else {
    // The AI's own append — or an update that would delete lines of the
    // card: its lines are added instead, nothing taken out. Today's metadata
    // rules, only the new blocks.
    const view = mergeView(entry.notesMd, existing);
    resolved =
      view.notesMd === ''
        ? {
            ...draft,
            action: 'append',
            covered: view.covered,
            elsewhere: [],
            repeated: [],
            accepted: false,
            resolution: { kind: 'skip', by: 'ai', reason: cleanReason(entry.reason) },
          }
        : {
            ...draft,
            ...view,
            action: 'append',
            resolution: {
              kind: 'merge',
              by: 'ai',
              reason: cleanReason(entry.reason),
              verbatim: false,
            },
          };
  }
  const settledOn = matchOf(resolved);
  return {
    ...resolved,
    choices:
      resolved.resolution.kind === 'update'
        ? []
        : choicesFor(proposed, position?.id ?? null, settledOn, context),
  };
}

/** The card an entry is settled on, or compared with: its target, its question, its look-alike. */
export function matchOf(entry: MergeEntryDraft): TechniqueRow | null {
  switch (entry.resolution.kind) {
    case 'ask':
      return entry.resolution.match;
    case 'kept':
      return entry.resolution.from;
    case 'create':
      return null;
    default:
      return entry.existing;
  }
}

/** Join two notes of one move: the second's new blocks under the first. */
function joinNotes(first: string, second: string): string {
  return appendNotes(atOwnEdge(first), novelNotes(second, first).novel);
}

/** The name of the position a target creates (the "Unsorted notes" fallback included). */
function newPositionName(target: MergeTargetDraft): string {
  return target.newPosition?.name ?? 'Unsorted notes';
}

/**
 * The same move twice in one note (two creates whose names match in one
 * position): the later one is folded into the earlier — one card, both
 * parts (the later one's new blocks), its blank fields filled from the
 * later one.
 */
function foldRepeats(targets: MergeTargetDraft[]): void {
  const firsts = new Map<string, MergeEntryDraft[]>();
  for (const target of targets) {
    const scope = target.position?.id ?? `new:${nameKey(newPositionName(target))}`;
    const position = target.position ?? null;
    const kept: MergeEntryDraft[] = [];
    for (const entry of target.entries) {
      const earlier =
        entry.resolution.kind === 'create'
          ? (firsts.get(scope) ?? []).find(
              (first) => compareNames(entry.name, first.name, position) === 'exact',
            )
          : undefined;
      if (earlier === undefined) {
        kept.push(entry);
        if (entry.resolution.kind === 'create')
          firsts.set(scope, [...(firsts.get(scope) ?? []), entry]);
        continue;
      }
      const { fields } = fillBlankFields(
        {
          type: earlier.type,
          leads_to: earlier.leadsTo,
          trigger: earlier.trigger,
          priority: earlier.priority,
          cue: earlier.cue,
        },
        proposedFields(entry.proposed),
      );
      earlier.notesMd = joinNotes(earlier.notesMd, entry.notesMd);
      earlier.type = fields.type;
      earlier.leadsTo = fields.leads_to;
      earlier.trigger = fields.trigger;
      earlier.priority = fields.priority;
      earlier.cue = fields.cue;
      earlier.giOnly = earlier.giOnly || entry.giOnly;
      // What "A new card" restores after a trip to a card: both mentions.
      earlier.proposed = {
        ...earlier.proposed,
        notesMd: earlier.notesMd,
        type: earlier.type,
        leadsTo: earlier.leadsTo,
        trigger: earlier.trigger,
        priority: earlier.priority,
        cue: earlier.cue,
        giOnly: earlier.giOnly,
      };
      earlier.folded += 1;
    }
    target.entries = kept;
  }
}

/**
 * How an entry of a note read before reads again (keptAnswers.ts): in these
 * words; null for a mention folded into another one then.
 */
export type ReadAs = (key: string) => Pick<MergeEntryDraft, 'proposed' | 'folded'> | null;

/**
 * Resolve a StructureProposal against local data into an editable plan, each
 * entry settled by the dedup check (SPEC §3). Pass ALL rows (tombstones
 * included); only live ones are matched. With `readAs`, the note is one read
 * before: the entries it had then, and no others.
 */
export function buildMergePlan(
  proposal: StructureProposal,
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
  readAs?: ReadAs,
): MergePlan {
  const livePositions = new Map(positions.filter(isAlive).map((row) => [row.id, row]));
  const liveTechniques = new Map(techniques.filter(isAlive).map((row) => [row.id, row]));
  const context: PlanContext = {
    positions,
    techniques,
    liveTechniques,
    positionNames: new Map(positions.map((row) => [row.id, row.name] as const)),
  };
  const referencedIds = new Set<string>();

  const targets = proposal.targets.map((target, targetIndex): MergeTargetDraft => {
    let position: PositionRow | null = null;
    let newPosition: StructureNewPosition | null = target.newPosition ?? null;
    let danglingPosition = false;

    if (target.positionId !== undefined) {
      const found =
        livePositions.get(target.positionId) ??
        livePositionByName(target.positionId, livePositions);
      if (found !== null && found !== undefined) {
        position = found;
        newPosition = null;
      } else if (newPosition === null) {
        // Dangling positionId: keep the notes by creating the position.
        newPosition = { name: target.positionId, kind: 'position' };
        danglingPosition = true;
      }
    }
    if (position === null && newPosition === null) {
      newPosition = { name: 'Unsorted notes', kind: 'thematic' };
      danglingPosition = true;
    }
    // A "new" position named like a live one is that position (no `_2` twin).
    if (position === null && newPosition !== null) {
      const byName = livePositionByName(newPosition.name, livePositions);
      if (byName !== null) {
        position = byName;
        newPosition = null;
        danglingPosition = false;
      }
    }

    const entries = target.entries.flatMap((entry, entryIndex): MergeEntryDraft[] => {
      if (entry.techniqueId !== undefined) referencedIds.add(entry.techniqueId);
      if (entry.maybeSameAs !== undefined) referencedIds.add(entry.maybeSameAs);
      const key = `${targetIndex}.${entryIndex}`;
      if (readAs === undefined) return [buildEntry(entry, key, position, context)];
      const as = readAs(key);
      if (as === null) return [];
      const built = buildEntry(inWords(entry, as.proposed), key, position, context);
      return [{ ...built, folded: as.folded }];
    });

    return { key: `t${targetIndex}`, position, newPosition, danglingPosition, entries };
  });

  if (readAs === undefined) foldRepeats(targets);
  return { targets, summary: proposal.summary, referencedIds: [...referencedIds].sort() };
}

function mapEntry(
  plan: MergePlan,
  key: string,
  update: (entry: MergeEntryDraft) => MergeEntryDraft,
): MergePlan {
  return {
    ...plan,
    targets: plan.targets.map((target) =>
      target.entries.some((entry) => entry.key === key)
        ? {
            ...target,
            entries: target.entries.map((entry) => (entry.key === key ? update(entry) : entry)),
          }
        : target,
    ),
  };
}

/** The entry's own fields with the user's patch: what "A new card" or an answer starts from. */
function patchedProposal(proposed: ProposedEntry, patch: Partial<MergeEntryDraft>): ProposedEntry {
  return {
    name: patch.name !== undefined ? patch.name : proposed.name,
    notesMd: patch.notesMd !== undefined ? patch.notesMd : proposed.notesMd,
    type: patch.type !== undefined ? patch.type : proposed.type,
    leadsTo: patch.leadsTo !== undefined ? patch.leadsTo : proposed.leadsTo,
    trigger: patch.trigger !== undefined ? patch.trigger : proposed.trigger,
    priority: patch.priority !== undefined ? patch.priority : proposed.priority,
    cue: patch.cue !== undefined ? patch.cue : proposed.cue,
    giOnly: patch.giOnly !== undefined ? patch.giOnly : proposed.giOnly,
  };
}

/** The notes the user edits for an entry: a merge's whole note, else the entry's own. */
export function editableNotes(entry: MergeEntryDraft): string {
  return entry.resolution.kind === 'merge' ? entry.proposed.notesMd : entry.notesMd;
}

/** A skipped entry turned on: its whole note goes in, so no line is left out, repeated or elsewhere. */
export function addedAnyway(entry: MergeEntryDraft): MergeEntryDraft {
  return {
    ...entry,
    accepted: true,
    resolution: { kind: 'merge', by: 'you', reason: null, verbatim: true },
    notesMd: entry.proposed.notesMd,
    covered: [],
    elsewhere: [],
    repeated: [],
  };
}

/**
 * One entry with the user's patch. Three patches carry a meaning: the fields
 * of an entry that shows its own (asked, new, kept) become its proposal, so
 * an answer or a "Goes to" pick keeps what the user typed; notes are always
 * the whole note (`editableNotes`) — a merge shows and adds what its card
 * lacks of them, at Apply too; and turning a skipped entry on adds it anyway
 * (its full note, as is).
 */
export function patchedEntry(
  entry: MergeEntryDraft,
  patch: Partial<MergeEntryDraft>,
): MergeEntryDraft {
  const next: MergeEntryDraft = { ...entry, ...patch };
  const resolution = entry.resolution;
  const kind = resolution.kind;
  if (kind === 'ask' || kind === 'create' || kind === 'kept') {
    next.proposed = patchedProposal(entry.proposed, patch);
  } else if (patch.notesMd !== undefined) {
    next.proposed = { ...entry.proposed, notesMd: patch.notesMd };
    if (kind === 'merge' && !resolution.verbatim && entry.existing !== null) {
      Object.assign(next, mergeView(patch.notesMd, entry.existing));
    }
  }
  return patch.accepted === true && kind === 'skip' ? addedAnyway(next) : next;
}

/** Immutably patch one entry (by key) in the plan (`patchedEntry`). */
export function updateEntryInPlan(
  plan: MergePlan,
  key: string,
  patch: Partial<MergeEntryDraft>,
): MergePlan {
  return mapEntry(plan, key, (entry) => patchedEntry(entry, patch));
}

/** Where the user sends an entry: into one of its cards, or a new card. */
export type EntryChoice = { goTo: string } | 'new';

/**
 * The user's decision on an entry — an answer to its question, or a pick in
 * its "Goes to" select. Into a card: the new blocks of its whole note (as
 * the user edited it), the card's fields with only its blanks filled. A new
 * card: the entry's own fields back (the AI's, as the user edited them, the
 * whole note included), kept apart from the card it was compared with (if its name
 * still repeats a card of the position, `planTotals` asks for a rename
 * before Apply). A card deleted since makes it a plain new card.
 */
export function decidedEntry(
  entry: MergeEntryDraft,
  choice: EntryChoice,
  techniques: readonly TechniqueRow[],
): MergeEntryDraft {
  // The entry's own fields, with the whole note as the user edited it.
  const own = entry.proposed;
  if (choice === 'new') {
    const from = matchOf(entry);
    return {
      ...entry,
      ...newFields(own),
      name: newCardName(own, from ?? entry.existing, entry.positionId),
      proposed: own,
      accepted: true,
      resolution: from !== null ? { kind: 'kept', from } : { kind: 'create', reason: null },
    };
  }
  const card = techniques.find((row) => row.id === choice.goTo && isAlive(row));
  if (card === undefined) {
    // The card is gone since the preview: nothing to repeat, a new card.
    return {
      ...entry,
      ...newFields(own),
      proposed: own,
      accepted: true,
      resolution: { kind: 'create', reason: null },
    };
  }
  return mergeInto(entry, card, 'you', null);
}

/** `decidedEntry` on one entry (by key) of the plan. */
export function decideEntry(
  plan: MergePlan,
  key: string,
  choice: EntryChoice,
  techniques: readonly TechniqueRow[],
): MergePlan {
  return mapEntry(plan, key, (entry) => decidedEntry(entry, choice, techniques));
}

export function countAccepted(plan: MergePlan): number {
  return plan.targets.reduce(
    (sum, target) => sum + target.entries.filter((entry) => entry.accepted).length,
    0,
  );
}

export interface PlanTotals {
  /** Accepted entries ("Apply n changes"). */
  changes: number;
  /** Accepted entries that go into an existing card (append or update). */
  merges: number;
  /** Entries left off because the card already says them. */
  skips: number;
  /** Accepted entries still asking "same card?": Apply waits. */
  questions: number;
  /**
   * Keys of accepted entries whose name repeats another card of their
   * position — a new card the user kept apart, a card renamed in a merge:
   * Apply waits.
   */
  renameNeeded: string[];
  /** For each key of `renameNeeded`: what its name repeats. */
  clashes: Record<string, NameClash>;
  /**
   * New cards whose name repeats a review card of their position (renamed so,
   * or the card arrived since): not held — the apply guard adds their new
   * lines to that card, whose name this gives.
   */
  joins: Record<string, string>;
}

/** What an entry's name repeats. */
export interface NameClash {
  name: string;
  /** Another entry of this note takes the name (a new card, a rename); else a card of the deck. */
  pending: boolean;
}

/** A name a plan writes on one of its cards. */
interface PlanName {
  name: string;
  /** The entry that writes it. */
  key: string;
  card: TechniqueRow;
}

/**
 * The names a plan writes on its cards, by id, as the apply writes them
 * (`liveField`): the last accepted, answered entry onto the card whose name
 * differs from the card's.
 */
function planNames(plan: MergePlan): Map<string, PlanName> {
  const names = new Map<string, PlanName>();
  for (const target of plan.targets) {
    for (const entry of target.entries) {
      const card = entry.existing;
      if (!entry.accepted || entry.resolution.kind === 'ask' || entry.action === 'new') continue;
      if (card !== null && entry.name !== card.name) {
        names.set(card.id, { name: entry.name, key: entry.key, card });
      }
    }
  }
  return names;
}

/** The scope of a target's new cards: its live position, or one named like its new position (arrived since). */
function newCardScope(target: MergeTargetDraft, positions: readonly PositionRow[]): string {
  if (target.position !== null) return target.position.id;
  const live = new Map(positions.filter(isAlive).map((row) => [row.id, row] as const));
  const name = newPositionName(target);
  return livePositionByName(name, live)?.id ?? `new:${nameKey(name)}`;
}

/** One name this apply leaves in a position: a new card's, or a card's new name. */
interface FinalName {
  key: string;
  scope: string;
  name: string;
  kind: 'create' | 'kept' | 'rename';
  /** The renamed card, for a rename. */
  cardId: string | null;
}

/**
 * The plan's counts for its summary line and its Apply gate. The names are
 * checked against the deck AS THIS APPLY LEAVES IT — the cards it renames
 * under their new names, the new cards it creates — so no two live cards of
 * a position end with one name key (§3), whatever order the entries run in:
 * - a card renamed in a merge, or a new card the user kept apart, waits for
 *   another name when anything else ends with its name;
 * - a plain new card waits only for a reference page (never merged into);
 *   named like a review card it is said (`joins`) and the guard takes it.
 * The apply guard reads the same names (`planNames`) before any write,
 * so the gate and the guard agree in every entry order.
 */
export function planTotals(
  plan: MergePlan,
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
): PlanTotals {
  const totals: PlanTotals = {
    changes: 0,
    merges: 0,
    skips: 0,
    questions: 0,
    renameNeeded: [],
    clashes: {},
    joins: {},
  };
  const finals: FinalName[] = [];
  const names = planNames(plan);
  const renamedTo = new Map([...names].map(([id, written]) => [id, written.name] as const));
  const renamedAway = new Set(
    [...names]
      .filter(([, written]) => nameKey(written.name) !== nameKey(written.card.name))
      .map(([id]) => id),
  );
  for (const [id, written] of names) {
    if (nameKey(written.name) === nameKey(written.card.name)) continue;
    finals.push({
      key: written.key,
      scope: written.card.position_id,
      name: written.name,
      kind: 'rename',
      cardId: id,
    });
  }
  for (const target of plan.targets) {
    for (const entry of target.entries) {
      const resolution = entry.resolution;
      if (resolution.kind === 'skip' && !entry.accepted) totals.skips += 1;
      if (!entry.accepted) continue;
      totals.changes += 1;
      if (entry.action === 'append' || entry.action === 'update') totals.merges += 1;
      if (resolution.kind === 'ask') {
        totals.questions += 1;
        continue;
      }
      if (entry.action === 'new') {
        finals.push({
          key: entry.key,
          scope: entry.positionId ?? newCardScope(target, positions),
          name: entry.name,
          kind: resolution.kind === 'kept' ? 'kept' : 'create',
          cardId: null,
        });
        continue;
      }
    }
  }
  // Reading order: the gate's "Go to the name" goes to the first one held.
  const order = new Map(
    plan.targets.flatMap((target) => target.entries).map((entry, index) => [entry.key, index]),
  );
  finals.sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0));
  const after = techniques.map((row) => {
    const name = renamedTo.get(row.id);
    return name === undefined ? row : { ...row, name };
  });
  for (const final of finals) {
    const pending = finals
      .filter((other) => other.key !== final.key && other.cardId === null)
      .map((other) => ({ ...pendingRow(other.name, other.scope), id: `pending:${other.key}` }));
    const clash = sameNameCard(
      final.name,
      final.scope,
      [...after, ...pending],
      positions,
      final.cardId === null ? {} : { excludeId: final.cardId },
    );
    if (clash === null) continue;
    const isPending = clash.id.startsWith('pending:') || renamedAway.has(clash.id);
    if (final.kind === 'create' && (isPending || !isReference(clash))) {
      if (!isPending) totals.joins[final.key] = clash.name;
      continue;
    }
    totals.renameNeeded.push(final.key);
    totals.clashes[final.key] = { name: clash.name, pending: isPending };
  }
  return totals;
}

/** The key of the open question after `key` in reading order (wrapping), else null. */
export function nextQuestionKey(plan: MergePlan, key: string): string | null {
  const open = plan.targets
    .flatMap((target) => target.entries)
    .filter((entry) => entry.accepted && entry.resolution.kind === 'ask')
    .map((entry) => entry.key);
  if (open.length === 0) return null;
  const all = plan.targets.flatMap((target) => target.entries).map((entry) => entry.key);
  const from = all.indexOf(key);
  const after = open.find((candidate) => all.indexOf(candidate) > from);
  return after ?? open[0] ?? null;
}

/** Where focus goes after an answer: the next question, a name to change, Apply, or back to the entry. */
export type AnswerFocus =
  | { kind: 'question'; key: string }
  | { kind: 'name'; key: string }
  | { kind: 'apply' }
  | { kind: 'entry'; key: string };

/**
 * After the entry `key` was answered: on to the next open question, else to
 * a name to change, else to Apply — unless Apply has nothing to do (every
 * entry off): then focus stays on the answered entry, never on a disabled
 * button.
 */
export function answerFocus(plan: MergePlan, key: string, totals: PlanTotals): AnswerFocus {
  const next = nextQuestionKey(plan, key);
  if (next !== null) return { kind: 'question', key: next };
  const rename = totals.renameNeeded[0];
  if (rename !== undefined) return { kind: 'name', key: rename };
  return totals.changes > 0 ? { kind: 'apply' } : { kind: 'entry', key };
}

// ─── Append preview (diff-style: tail of existing + highlighted new) ────────

export interface AppendPreview {
  /** Last ~maxChars of the existing notes (cut at a line boundary). */
  tail: string;
  /** True when older content was cut off above the tail. */
  truncated: boolean;
}

export function appendTail(existingNotes: string, maxChars = 280): AppendPreview {
  const trimmed = existingNotes.trimEnd();
  if (trimmed.length <= maxChars) return { tail: trimmed, truncated: false };
  const slice = trimmed.slice(trimmed.length - maxChars);
  const firstBreak = slice.indexOf('\n');
  // Start at the next full line when one exists inside the window.
  const tail =
    firstBreak >= 0 && firstBreak < slice.length - 1 ? slice.slice(firstBreak + 1) : slice;
  return { tail, truncated: true };
}

// ─── Apply plan (the exact writes "Apply n changes" performs) ────────────────

/** §7 rule: creation derives id from the trimmed name; collision → `_2` suffix. */
export function deriveId(name: string, taken: ReadonlySet<string>): string {
  return deriveContentId(name, taken);
}

/** The name a new card gets when its name was left blank. */
export const UNTITLED_TECHNIQUE = 'Untitled technique';

export interface PositionWrite {
  id: string;
  name: string;
  kind: PositionKind;
  type: string | null;
}

export interface TechniqueWrite {
  /** True = created now (gets a default srs_state row, concept suggestions). */
  isNew: boolean;
  id: string;
  position_id: string;
  name: string;
  notes_md: string;
  type: string | null;
  leads_to: string | null;
  trigger: string | null;
  priority: number | null;
  cue: string | null;
  gi_only: BoolInt;
}

export interface ApplyPlan {
  /** New positions first — techniques reference them. */
  positions: PositionWrite[];
  techniques: TechniqueWrite[];
  /** Entries that wrote something. */
  acceptedCount: number;
  /** Cards that received notes (an append, an update, a repeat guarded at apply time). */
  merged: string[];
  /** Accepted entries that turned out to add nothing (nothing written). */
  skipped: string[];
  /** The cards new entries went into because their name repeated it (renamed so, or arrived since). */
  guarded: string[];
  /**
   * New cards the user kept apart from a card ("No, keep both", "A
   * new card"), with that card: the deck check never asks about the pair.
   */
  keptApart: [string, string][];
}

/**
 * The type an append / update writes (§3 sentinel), by the one rule the
 * editor's save follows too (`resolveTypeWrite`): the preview showed the
 * plan-time row, and the Review-card switch may have moved since, on another
 * device or in another tab — or in an earlier entry of this same apply.
 * `base` is the type as it will be stored just before this write: the
 * earlier write's (a second entry on the same technique), else the live row's.
 * An untouched entry keeps `base`; a row that became a reference page since
 * the preview stays one; otherwise the entry's type (the AI's, or the pick).
 */
function applyType(entry: MergeEntryDraft, base: string | null): string | null {
  const shown = entry.existing?.type ?? null;
  return resolveTypeWrite({ shown, written: entry.type }, base);
}

function blankValue(value: string | number | boolean | null): boolean {
  return value === null || (typeof value === 'string' && value.trim() === '');
}

/**
 * A field of an existing card at apply time: untouched in the preview, it
 * follows the live row (a remote edit since is kept); a blank the preview
 * filled that someone filled since keeps theirs; otherwise the preview wins.
 */
function liveField<T extends string | number | boolean | null>(shown: T, written: T, live: T): T {
  if (written === shown) return live;
  if (blankValue(shown) && !blankValue(live)) return live;
  return written;
}

/** A pending create as a row the same-name check can read. */
function pendingRow(name: string, positionId: string): TechniqueRow {
  return {
    id: '',
    position_id: positionId,
    name,
    type: null,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: '',
    updated_at: '',
    deleted_at: null,
  };
}

function writeAsRow(write: TechniqueWrite): TechniqueRow {
  return { ...pendingRow(write.name, write.position_id), ...write, gi_only: write.gi_only };
}

/**
 * Compute the writes for every ACCEPTED entry. Pass ALL positions/techniques
 * (including tombstoned ones) AS THEY ARE AT APPLY TIME — ids are taken for
 * collision purposes, and append/update entries are RE-RESOLVED against the
 * live rows (by id): notes chain on the live notes_md, not the plan-time
 * snapshot, so a concurrent remote edit pulled since the preview was built
 * is never silently overwritten (LWW keeps no conflict revision for it —
 * baseUpdatedAt would match the local mirror). An existing row that was
 * tombstoned since planning downgrades to a create of the AI's own entry
 * (never revives the dead row, never drops the notes).
 *
 * The dedup guard: every create re-checks its name against the LIVE cards
 * of its position and this apply's earlier creates — a repeat that appeared
 * since the preview (another device, another inbox item) takes its new
 * blocks instead of minting a `_2` twin. A new position is only created when
 * a card is created in it; one named like a live position is that position.
 * An unanswered question writes nothing (Apply waits for it).
 */
export function buildApplyPlan(
  plan: MergePlan,
  allPositions: readonly PositionRow[],
  allTechniques: readonly TechniqueRow[],
): ApplyPlan {
  const takenIds = new Set([
    ...allPositions.map((row) => row.id),
    ...allTechniques.map((row) => row.id),
    ...plan.referencedIds,
  ]);
  const livePositions = new Map(allPositions.filter(isAlive).map((row) => [row.id, row] as const));
  const liveTechniqueById = new Map(
    allTechniques.filter(isAlive).map((row) => [row.id, row] as const),
  );
  const positions: PositionWrite[] = [];
  const positionForTarget = new Map<string, string>();
  // The names the plan gives its cards, before any write (the gate reads them
  // so): a new card is never merged into a card this apply renames away.
  const renamedTo = new Map(
    [...planNames(plan)].map(([id, written]) => [id, written.name] as const),
  );
  const techniqueWrites = new Map<string, TechniqueWrite>();
  const result: Omit<ApplyPlan, 'positions' | 'techniques'> = {
    acceptedCount: 0,
    merged: [],
    skipped: [],
    guarded: [],
    keptApart: [],
  };

  const positionIdOf = (target: MergeTargetDraft): string | null => {
    const { position } = target;
    if (position !== null && livePositions.has(position.id)) return position.id;
    // One deleted since the preview was built is made again, as any place the
    // note names and the deck has not: a card under it would be nowhere.
    const wanted = target.newPosition ?? position;
    if (wanted === null) return null; // unreachable by construction
    // Two targets naming one new position share it (keyed by name, not target).
    const scope = `new:${nameKey(wanted.name)}`;
    const cached = positionForTarget.get(scope);
    if (cached !== undefined) return cached;
    const byName = livePositionByName(wanted.name, livePositions);
    let id: string;
    if (byName !== null) {
      id = byName.id;
    } else {
      id = deriveContentId(wanted.name, takenIds) || 'unsorted_notes';
      takenIds.add(id);
      positions.push({ id, name: wanted.name, kind: wanted.kind, type: wanted.type ?? null });
    }
    positionForTarget.set(scope, id);
    return id;
  };

  /** Append `notes` (only what `base` lacks, unless verbatim) and fill blanks. */
  const appendInto = (
    card: TechniqueRow,
    notes: string,
    fields: CardFields,
    verbatim: boolean,
  ): boolean => {
    const prior = techniqueWrites.get(card.id);
    const base = prior?.notes_md ?? card.notes_md;
    const added = verbatim ? notes.trim() : novelNotes(notes, base, [card.name]).novel;
    const current: CardFields = prior
      ? {
          type: prior.type,
          leads_to: prior.leads_to,
          trigger: prior.trigger,
          priority: prior.priority,
          cue: prior.cue,
        }
      : cardFields(card);
    const { fields: filled, filled: changed } = fillBlankFields(current, fields);
    if (added === '' && changed.length === 0) return false;
    techniqueWrites.set(card.id, {
      isNew: prior?.isNew ?? false,
      id: card.id,
      position_id: prior?.position_id ?? card.position_id,
      name: prior?.name ?? card.name,
      notes_md: appendNotes(base, added, [card.name]),
      type: filled.type,
      leads_to: filled.leads_to,
      trigger: filled.trigger,
      priority: filled.priority,
      cue: filled.cue,
      gi_only: prior?.gi_only ?? card.gi_only,
    });
    return true;
  };

  const create = (
    target: MergeTargetDraft,
    entry: MergeEntryDraft,
    source: ProposedEntry | null,
  ) => {
    const draft = source ?? {
      name: entry.name,
      notesMd: entry.notesMd,
      type: entry.type,
      leadsTo: entry.leadsTo,
      trigger: entry.trigger,
      priority: entry.priority,
      cue: entry.cue,
      giOnly: entry.giOnly,
    };
    const blank = draft.name.trim() === '';
    const name = blank ? UNTITLED_TECHNIQUE : draft.name.trim();
    const positionId = positionIdOf(target);
    if (positionId === null) return;
    const fields = proposedFields(draft);
    // The guard: the same name already in the position (live, or created
    // earlier in this apply) takes the new blocks instead.
    const pending = [...techniqueWrites.values()].filter((write) => write.isNew).map(writeAsRow);
    const liveCards = [...liveTechniqueById.values()].map((row) => {
      const written = techniqueWrites.get(row.id);
      const name = renamedTo.get(row.id) ?? written?.name ?? row.name;
      return written === undefined
        ? { ...row, name }
        : { ...row, name, notes_md: written.notes_md };
    });
    // A blank name is no name: two untitled notes stay two cards.
    const repeat = blank
      ? null
      : sameNameCard(name, positionId, [...pending, ...liveCards], allPositions);
    if (repeat !== null && !isReference(repeat)) {
      if (appendInto(repeat, draft.notesMd, fields, false)) {
        result.acceptedCount += 1;
        result.guarded.push(repeat.name);
        result.merged.push(repeat.name);
      } else {
        result.skipped.push(name);
      }
      return;
    }
    const id = deriveContentId(name, takenIds);
    takenIds.add(id);
    techniqueWrites.set(id, {
      isNew: true,
      id,
      position_id: positionId,
      name,
      notes_md: atOwnEdge(draft.notesMd),
      type: draft.type,
      leads_to: draft.leadsTo,
      trigger: draft.trigger,
      priority: draft.priority,
      cue: draft.cue,
      gi_only: draft.giOnly ? 1 : 0,
    });
    result.acceptedCount += 1;
    if (entry.resolution.kind === 'kept') result.keptApart.push([id, entry.resolution.from.id]);
  };

  for (const target of plan.targets) {
    for (const entry of target.entries) {
      if (!entry.accepted || entry.resolution.kind === 'ask') continue;
      // Re-resolve the plan-time row against the LIVE data — it may have
      // been edited (rebase the notes) or tombstoned (fall through to a
      // create of the AI's own entry) on another device since the preview.
      const live = entry.existing !== null ? liveTechniqueById.get(entry.existing.id) : undefined;
      if (entry.action === 'new' || entry.existing === null) {
        create(target, entry, null);
        continue;
      }
      if (live === undefined) {
        create(target, entry, entry.proposed);
        continue;
      }
      const prior = techniqueWrites.get(live.id);
      const base = prior ?? null;
      const shown = entry.existing;
      const liveValue = <K extends 'leads_to' | 'trigger' | 'priority' | 'cue' | 'name'>(key: K) =>
        base !== null ? base[key] : live[key];
      const resolution = entry.resolution;
      const verbatim = resolution.kind === 'merge' ? resolution.verbatim : true;
      const baseNotes = prior?.notes_md ?? live.notes_md;
      let notes: string;
      if (entry.action === 'update') {
        // A replace while the card is as it was at the preview (so the
        // user's own trims of the update stand); a line written since —
        // another device, an earlier entry of this note — is never taken
        // out: then its new blocks are added instead.
        notes = keepsEveryLine({ ...live, notes_md: baseNotes }, shown?.notes_md ?? '')
          ? atOwnEdge(entry.notesMd)
          : appendNotes(baseNotes, novelNotes(entry.notesMd, baseNotes, [live.name]).novel, [
              live.name,
            ]);
      } else {
        // From the whole note, not the preview's new blocks: a line left
        // out at preview time because the card said it stays in when the
        // card was reworded since (or an earlier entry replaced its notes).
        const added = verbatim
          ? entry.notesMd
          : novelNotes(entry.proposed.notesMd, baseNotes, [live.name]).novel;
        notes = appendNotes(baseNotes, added, [live.name]);
      }
      const write: TechniqueWrite = {
        isNew: prior?.isNew ?? false,
        id: live.id,
        position_id: live.position_id, // never moves on append/update
        name: liveField(shown.name, entry.name, liveValue('name')),
        notes_md: notes,
        type: applyType(entry, prior !== undefined ? prior.type : live.type),
        leads_to: liveField(shown.leads_to, entry.leadsTo, liveValue('leads_to')),
        trigger: liveField(shown.trigger, entry.trigger, liveValue('trigger')),
        priority: liveField(shown.priority, entry.priority, liveValue('priority')),
        cue: liveField(shown.cue, entry.cue, liveValue('cue')),
        gi_only: liveField(
          shown.gi_only === 1,
          entry.giOnly,
          (base !== null ? base.gi_only : live.gi_only) === 1,
        )
          ? 1
          : 0,
      };
      const unchanged =
        write.notes_md === baseNotes &&
        write.name === liveValue('name') &&
        write.type === (prior !== undefined ? prior.type : live.type) &&
        write.leads_to === liveValue('leads_to') &&
        write.trigger === liveValue('trigger') &&
        write.priority === liveValue('priority') &&
        write.cue === liveValue('cue') &&
        write.gi_only === (base !== null ? base.gi_only : live.gi_only);
      if (unchanged) {
        result.skipped.push(entry.name);
        continue;
      }
      techniqueWrites.set(live.id, write);
      result.acceptedCount += 1;
      result.merged.push(live.name);
    }
  }

  return { positions, techniques: [...techniqueWrites.values()], ...result };
}

// ─── Manual convert (→ F7 technique editor via router state) ─────────────────

/**
 * Router-state contract for "Convert manually": Inbox navigates to /library
 * with `{ state: { techniqueEditorPrefill: TechniqueEditorPrefill } }`.
 * F7's editor prefills name/notes and may mark inboxItemId merged on save.
 */
export interface TechniqueEditorPrefill {
  name: string;
  notesMd: string;
  inboxItemId: string;
}

/** First non-empty line (sans leading #'s) → name; the rest → notes. */
export function manualConvertPrefill(rawText: string): { name: string; notesMd: string } {
  const lines = rawText.split('\n');
  const index = lines.findIndex((line) => line.trim() !== '');
  if (index === -1) return { name: 'New technique', notesMd: '' };
  const first = lines[index] ?? '';
  // Cut never inside a surrogate pair (shared/clip.ts): a name saved with
  // half an emoji would fail every Find duplicates batch it rode in.
  const name = headUnits(first.replace(/^#+\s*/u, '').trim(), 80) || 'New technique';
  const notesMd = lines
    .slice(index + 1)
    .join('\n')
    .trim();
  return { name, notesMd };
}

// ─── List presentation ───────────────────────────────────────────────────────

/** Compact relative age for the pending list. */
export function formatAge(createdAtIso: string, nowMs: number): string {
  const elapsed = nowMs - Date.parse(createdAtIso);
  if (!Number.isFinite(elapsed) || elapsed < 60_000) return 'just now';
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/** One-line whitespace-collapsed preview of the raw capture text. */
export function previewText(raw: string, max = 140): string {
  const collapsed = raw.trim().replace(/\s+/gu, ' ');
  if (collapsed === '') return '(empty note)';
  return collapsed.length <= max ? collapsed : `${headUnits(collapsed, max - 1).trimEnd()}…`;
}

export const SOURCE_LABELS = { typed: 'Typed', share: 'Shared', import: 'Imported' } as const;

/** "Typed · 3h ago": how a note came in, and when. */
export function noteMeta(item: Pick<InboxItemRow, 'source' | 'created_at'>, nowMs: number): string {
  return `${SOURCE_LABELS[item.source]} · ${formatAge(item.created_at, nowMs)}`;
}
