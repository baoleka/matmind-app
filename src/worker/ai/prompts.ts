/**
 * Prompt builders (SPEC §6). Stable big context (taxonomy, notes-format
 * conventions, content index) goes in system blocks with cache_control
 * ephemeral; volatile data (the user's raw text / question) stays in the user
 * message. Also hosts the pure keyword ranker used by /api/ai/ask (no
 * embeddings in v1).
 */

import { headUnits } from '../../shared/clip';
import { resolveLeadsTo } from '../../shared/dedup';
import { isReference } from '../../shared/reviewCard';

/** Notes-format conventions shared by structure + ask prompts. */
export const NOTES_CONVENTIONS = `Notes format conventions:
- One markdown file per position; H1 = position name, H2 = technique name.
- Technique notes are terse bullet lists — steps in order, nested bullets for detail.
- Decision branches are bold-prefixed bullets: **If X:**, **When X:**, **Against X:**,
  **Otherwise:** followed by the response. Keep this exact bold-prefix style.
- Standalone **Label:** lines act as section labels inside a technique.
- Preserve the practitioner's own wording. Structure, don't rewrite: fix only
  obvious typos, keep vocabulary, cues and shorthand exactly as written.`;

/**
 * The structure prompt (SPEC §6). Besides structuring, it carries the dedup
 * judgement (SPEC §3 "One card per move per position"): reuse a technique
 * the index already files, keep another starting position apart, and say
 * when unsure (`maybeSameAs`) — the client acts on exact names by itself and
 * asks the user about the rest.
 */
export function buildStructureSystem(captureIndex: string): string {
  return `You are the capture assistant of MatMind, a Brazilian Jiu-Jitsu study app.
The user dumps raw training notes; you structure them into the existing
position → technique graph WITHOUT rewriting their words.

${NOTES_CONVENTIONS}

Rules:
- Map each chunk of the raw text to a target position. Use an existing
  positionId whenever one fits: the position the user is in when the move
  starts (attacking "from side control" is Side Control Top) — except
  escapes, which the index files under Escapes whatever they start from.
  Propose
  newPosition only when nothing in the index fits, and never one the index
  already has under a longer or shorter name (SLX, DLR, HQ and NS are Single
  Leg X, De La Riva, Headquarters and North-South).
- Per technique entry choose the action: "new" (technique does not exist),
  "append" (add to an existing technique's notes — set techniqueId), or
  "update" (only when the note corrects something the technique says — set
  techniqueId; notesMd holds only the corrected lines: you never see the
  technique's notes, so never restate them). To add anything, use "append",
  never "update".
- For "append" and "update", name is the technique's name as the index
  writes it; a variation's own name goes in its "### <variation>" line.
- Every technique exists once in the deck. Before choosing "new", look in the
  index for the same move in the SAME position: the same name, a synonym (knee
  cut = knee slice = knee slide; mata leão = rear naked choke; keylock =
  americana; double wristlock = kimura; sit-up sweep = hip bump sweep), an
  abbreviation, or the name without "from <this position>". If it is there,
  choose "append" with its techniqueId.
- A transition is one technique even though it touches two positions. If the
  index already files it at either end — under the position it starts from
  (its → points at the other position) or under the position it ends in
  (named after where it comes from) — append to that technique.
- The same technique from a DIFFERENT starting position is a different
  technique: Kimura (Side Control Top) and Kimura from NS (North-South) are
  two. File it as "new" under its own position.
- Append only to a technique of the same move: a note about one move never
  goes into a technique named for another, even in the same position (a
  Kimura from mount is not added to "Armbar from Mount"). When the position
  has no technique of that move, the entry is "new" ([page]s follow their own
  rule below).
- A shared family word does not make two techniques the same: Classic Sweep
  and Tap Sweep are two sweeps, Deep X Sweep and Deep X Back Take finish
  differently, Ankle Pick (a takedown) is not Ankle Lock (a submission),
  Kimura and Americana are two submissions.
- Never put two entries for the same move in one proposal; put all of its
  notes in one entry.
- Techniques marked [page] are reference pages (notes to read, not review
  cards). Append to one only when the note is clearly about that page.
- A variation of an existing technique (another grip, approach or setup of
  the same move) is an "append" whose notesMd starts with a "### <variation>"
  line named in the user's words.
- A variant that starts from a different situation, when the note says what
  that situation is, is "new": its name and trigger use the note's own words
  so it reads apart from the existing technique, and reason says how it
  differs. Never invent a trigger the note does not state.
- When unsure whether an entry repeats an existing technique, choose "new",
  set maybeSameAs to that technique's id, and say why in reason — only for a
  technique that may be the SAME move under another name, never to a
  different move of the same position.
- reason: one short sentence the user reads, only when the entry relates to
  an existing technique (why it goes there, why it might be the same, or what
  keeps it apart). Leave it out otherwise.
- notesMd holds only the technique's notes in the conventions above (bullets,
  plus a ### line for a variation); never include the H2 heading itself.
- Keep the user's own words in notesMd: their pronouns ("I", "my", "he",
  "they" stay as written), articles and word order. Only split their
  sentences into bullets and labels; never paraphrase.
- Fill metadata (type/leadsTo/trigger/priority/cue/giOnly) only when the raw
  text clearly states it. Do not invent metadata.
- summary: one or two sentences describing what will be merged.

Existing positions and techniques
(position id — name; then technique id — name · type or [page] · when: trigger · → leads to):
${captureIndex}`;
}

// ─── The capture index (/api/ai/structure only; /ask keeps its own) ──────────

export interface CaptureIndexPosition {
  id: string;
  name: string;
  kind: string;
}

export interface CaptureIndexTechnique {
  id: string;
  name: string;
  position_id: string;
  type: string | null;
  trigger: string | null;
  leads_to: string | null;
}

/** Longest trigger the capture index shows, in characters. */
export const INDEX_TRIGGER_MAX = 90;

/** Whitespace collapsed, then cut like `clipText` (never inside a surrogate pair), trailing space dropped. */
function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/gu, ' ').trim();
  return flat.length <= max ? flat : `${headUnits(flat, max - 1).trimEnd()}…`;
}

/**
 * The deck as the structure call sees it: per live position, its live
 * techniques with type (a reference page is `[page]`), trigger (what the
 * card asks, clipped) and the position it leads to (by name, resolved like
 * the graph). This is what lets the model see a repeat, a synonym or a
 * transition filed at its other end.
 */
export function formatCaptureIndex(
  positions: readonly CaptureIndexPosition[],
  techniques: readonly CaptureIndexTechnique[],
): string {
  const positionRows = positions.map((p) => ({ id: p.id, name: p.name, deleted_at: null }));
  const names = new Map(positions.map((p) => [p.id, p.name] as const));
  const lines: string[] = [];
  for (const p of positions) {
    lines.push(`${p.id} — ${p.name}${p.kind === 'thematic' ? ' (thematic)' : ''}`);
    for (const t of techniques) {
      if (t.position_id !== p.id) continue;
      const parts = [`  ${t.id} — ${t.name}`];
      parts.push(isReference(t) ? '[page]' : (t.type ?? 'untyped'));
      if (t.trigger !== null && t.trigger.trim() !== '') {
        parts.push(`when: ${clip(t.trigger, INDEX_TRIGGER_MAX)}`);
      }
      const leadsTo = resolveLeadsTo(t.leads_to, positionRows);
      if (leadsTo !== null) parts.push(`→ ${names.get(leadsTo) ?? leadsTo}`);
      lines.push(parts.join(' · '));
    }
  }
  return lines.join('\n');
}

export function buildConceptsSystem(taxonomy: string): string {
  return `You are the concept-tagging assistant of MatMind, a Brazilian Jiu-Jitsu
study app. The app has a fixed concept taxonomy (below). Given one technique,
suggest at most 6 concepts from the taxonomy that genuinely explain WHY the
technique works.

Rules:
- conceptId MUST be copied exactly from the taxonomy ids below. Never invent ids.
- Never suggest concepts marked [universal] — they apply to everything.
- Never suggest ids listed as already tagged.
- confidence: "high" only when the technique is a textbook example of the
  concept; "medium" when clearly related; "low" when plausible.
- reason: one short sentence tying the concept to this specific technique.

Concept taxonomy (id — name, layer, description):
${taxonomy}`;
}

export function buildRecallGradeSystem(): string {
  return `You are the recall grader of MatMind, a Brazilian Jiu-Jitsu study app using
SM-2 spaced repetition. The user tried to recall a technique from memory; you
compare their recall against the reference notes and suggest a quality grade.

SM-2 quality scale:
- 5: perfect recall — all key steps and details present
- 4: correct with minor omissions or hesitation
- 3: correct core but significant details missing
- 2: wrong overall, though some correct fragments surfaced
- 1: barely anything correct, recognized it when seen
- 0: complete blackout

Rules:
- Grade recall of the CONTENT, not writing quality. Terse or misspelled but
  correct recall grades high.
- missedPoints: the concrete steps/details in the notes the user did not
  mention (quote the notes' wording, shortened).
- gotPoints: what the user recalled correctly.
- comment: one encouraging, specific sentence.
- The user confirms or adjusts your grade — be honest, not flattering.`;
}

export function buildAskSystem(contentIndex: string): string {
  return `You are the study assistant of MatMind, a Brazilian Jiu-Jitsu study app.
Answer questions about the user's OWN game plan and notes.

${NOTES_CONVENTIONS}

Rules:
- Ground answers in the provided notes excerpts; when the notes don't cover
  something, say so explicitly before giving general BJJ knowledge.
- Reference techniques by their exact names so the user can look them up.
- Be concise and practical — the user is often reading this at the gym.

Index of the user's positions and techniques (id — name):
${contentIndex}`;
}

// ─── Keyword ranking for /api/ai/ask (§6 — no embeddings in v1) ──────────────

export interface NoteDoc {
  id: string;
  title: string;
  text: string;
}

/** Tokenize into lowercase word stems of length ≥ 3. */
export function keywords(input: string): string[] {
  return (input.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length >= 3);
}

/** Simple keyword-overlap score: title hits weigh 3, body hits weigh 1. */
export function scoreDoc(questionWords: readonly string[], doc: NoteDoc): number {
  if (questionWords.length === 0) return 0;
  const title = doc.title.toLowerCase();
  const text = doc.text.toLowerCase();
  let score = 0;
  for (const word of new Set(questionWords)) {
    if (title.includes(word)) score += 3;
    else if (text.includes(word)) score += 1;
  }
  return score;
}

/** Top-n docs by keyword overlap, dropping zero-score docs. Deterministic. */
export function rankTopNotes(question: string, docs: readonly NoteDoc[], n: number): NoteDoc[] {
  const words = keywords(question);
  return docs
    .map((doc, index) => ({ doc, index, score: scoreDoc(words, doc) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, n)
    .map((entry) => entry.doc);
}
