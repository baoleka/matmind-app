/**
 * The deck check's judge (SPEC §6 `POST /api/ai/dedup`, §7 Library "Find
 * duplicates"): given pairs of existing review cards that look alike, is each
 * pair the same move (merge), a variant (the user's call), or two moves? The
 * prompt states the owner's rule (one card per move per position; the same
 * technique from another starting position is another card; one transition
 * filed from both ends is one card) with worked examples from the real deck.
 * Pure (no SDK import), so it unit-tests without network; the route in
 * routes/ai.ts calls the model with it.
 */
import { headUnits } from '../../shared/clip';
import { deckVerdictSchema, type DeckRequest, type DeckVerdict } from '../../shared/deckCheck';
import { bothEndsPartners, resolveLeadsTo } from '../../shared/dedup';
import type { TechniqueRow } from '../../shared/types';

/** The judge's token ceiling: adaptive thinking at high effort, then ≤ 25 short verdicts. */
export const DEDUP_MAX_TOKENS = 16_000;

/** The judge's output_config schema (additionalProperties false, required everywhere). */
export const DEDUP_DECK_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          // The reason first: the model justifies before it decides.
          reason: { type: 'string' },
          relation: { type: 'string', enum: ['same', 'variant', 'distinct'] },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: ['key', 'reason', 'relation', 'confidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['verdicts'],
  additionalProperties: false,
};

export function buildDedupDeckSystem(): string {
  return `You are the duplicate checker of MatMind, a Brazilian Jiu-Jitsu study app.
Every technique in the user's deck is a flashcard: its question is its trigger
(the situation, "When: …"), its answer its name and notes. The deck must hold
each move once. You receive PAIRS of existing cards that look alike and return
one verdict per pair.

The owner's rules
1. A technique's starting position is part of its identity. The same technique
   from a different starting position is a different card, never "same" or
   "variant": Kimura (Side Control Top) and Kimura from NS (North-South);
   Armbar from Guard, Armbar from Mount and Armlock from Butterfly; Knee Slide
   (Half Guard Top) and HQ Knee Slide (Headquarters).
2. Only two things are repeats: (a) the same move filed twice in the same
   position — the same name, a synonym (knee cut = knee slice = knee slide;
   mata leão = rear naked choke; keylock = americana; double wristlock =
   kimura; sit-up sweep = hip bump sweep), an abbreviation (SLX, DLR, HQ, NS,
   RNC) or a reworded name; (b) one transition filed from both ends: once under
   the position where it starts (its "leads to" is the other card's position)
   and once under the position where it ends (named after where it comes from).
3. A shared family word does not make a repeat: Classic Sweep, S-Sweep, Tap
   Sweep and Sleeve Sweep are four sweeps; Deep X Sweep and Deep X Back Take
   finish differently; Triangle from Guard (attacking) is not Triangle Escape
   (defending); Ankle Pick (a takedown) is not Ankle Lock (a submission).
4. A different finish or destination is a different move, even when the notes
   share lines: the owner often copies the next stage of a chain into the
   previous card (Underhook Reversal ends in Side Control, Dogfight on the
   back), and Hip Bump Sweep's only line comes from Prisoner Choke.
5. These cards were split by the owner, usually on purpose: call a pair a
   repeat only when rule 2 clearly applies.

Relation — exactly one per pair
- "same": rule 2a or 2b. Keeping one card loses nothing but wording.
- "variant": the same move in the same position, one card a sub-version of the
  other — another grip, approach or setup the owner would keep as a "### "
  section inside the other card.
- "distinct": anything else. When unsure between "distinct" and another
  relation, choose "distinct": a missed repeat costs one later merge, a wrong
  one hides a card.

Confidence
- "high": the names, positions, triggers and notes leave no reasonable doubt.
  A high "same" is merged without asking the user, so keep it for that.
- "medium": probably, but a coach could disagree. The user decides.
- "low": a guess.

reason: one short sentence the user reads, naming the deciding detail.

What you see of a card: its id, position, destination ("leads to", by name),
category, trigger and notes, the notes clipped to 1,200 characters. Judge from
what is shown; a clipped note that may say more is a reason for "medium", not
"high". Never guess a card the request does not list.

Worked examples from this user's deck
1. Entry to SLX (Half Guard Bottom, leads to Single Leg X; notes "Off half
   guard bottom, a posted leg lets you rise into single leg X") and Entry from
   Half Guard / Failed Butterfly (Single Leg X; notes "You land in half, or in
   half butterfly … come up into X guard") → same, high: one transition filed
   from both ends.
2. Underhook Reversal (Half Guard Bottom → Side Control Top) and Dogfight
   (Half Guard Bottom → Back Control): Dogfight's notes repeat Underhook
   Reversal's last bullets → distinct, high: two stages of one chain with
   different finishes.
3. Triangle Escape and Staircase Triangle Escape (Escapes): the second is the
   escape when still standing → variant, medium: the owner may keep it as a
   section of Triangle Escape, or as its own card.
4. Kimura (Side Control Top) and Americana (Mount): their cues read alike, but
   they are two locks from two positions → distinct, high.

More examples (the shapes to expect)
5. Knee Cut and Knee Slide, both in Half Guard Top, both "When he flattens out
   and the knee shield is down": a synonym in one position → same, high.
6. Clock Choke and Clock Choke from Turtle, both in Turtle Top: the second name
   only repeats its own position → same, high.
7. Scissor Sweep (Closed Guard) and Scissor Sweep from Half Guard (Half Guard
   Bottom): another starting position, and neither leads to the other's
   position → distinct, high (rule 1).
8. Double Leg (Standing) and Double Leg: Run the Pipe (Standing): a finish of
   the same takedown the owner may keep as a "### " section of Double Leg →
   variant, medium.
9. Two cards with one name in one position but two different destinations
   (Knee Cut leading to Side Control Top, Knee Cut leading to Mount): two
   finishes of one entry → variant, medium at most, never a high "same".

Output exactly one verdict per pair key, in the order given, using only the
keys from the input.`;
}

function escapeAttr(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

/** The user message: the positions, the cards (with their notes), then the pairs. */
export function formatDeckRequest(request: DeckRequest): string {
  const positionName = new Map(request.positions.map((p) => [p.id, p.name] as const));
  const positionRows = request.positions.map((p) => ({ ...p, deleted_at: null }));
  const lines: string[] = [
    'Mode: deck (one verdict per pair, in order)',
    `Positions: ${request.positions.map((p) => p.name).join('; ')}`,
    '',
  ];
  for (const card of request.cards) {
    const leadsTo = resolveLeadsTo(card.leadsTo, positionRows);
    const attrs = [
      `id="${escapeAttr(card.id)}"`,
      `position="${escapeAttr(positionName.get(card.positionId) ?? card.positionId)}"`,
      `type="${escapeAttr(card.type ?? 'untyped')}"`,
      leadsTo !== null ? `leads_to="${escapeAttr(positionName.get(leadsTo) ?? leadsTo)}"` : '',
    ].filter((attr) => attr !== '');
    lines.push(`<card ${attrs.join(' ')}>`);
    lines.push(`Name: ${card.name}`);
    if (card.trigger !== null && card.trigger.trim() !== '') lines.push(`When: ${card.trigger}`);
    lines.push(card.notesMd.trim() === '' ? '(no notes)' : card.notesMd);
    lines.push('</card>');
  }
  lines.push('');
  for (const pair of request.pairs) {
    lines.push(
      `<pair key="${escapeAttr(pair.key)}" a="${escapeAttr(pair.aId)}" b="${escapeAttr(pair.bId)}"/>`,
    );
  }
  return lines.join('\n');
}

/** A request's error when one of its pairs names a card it does not send, else null. */
export function checkDeckRequest(request: DeckRequest): string | null {
  const ids = new Set(request.cards.map((card) => card.id));
  for (const pair of request.pairs) {
    if (pair.aId === pair.bId) return `pair ${pair.key}: one card twice`;
    if (!ids.has(pair.aId) || !ids.has(pair.bId)) return `pair ${pair.key}: a card is not sent`;
  }
  return null;
}

/** Longest reason kept, in characters. */
export const REASON_MAX = 240;

function asRow(card: DeckRequest['cards'][number]): TechniqueRow {
  return {
    id: card.id,
    position_id: card.positionId,
    name: card.name,
    type: card.type,
    leads_to: card.leadsTo,
    trigger: card.trigger,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: card.notesMd,
    sort_order: 0,
    created_at: '',
    updated_at: '',
    deleted_at: null,
  };
}

/**
 * The judge's answer, made safe: unknown or repeated keys dropped; across two
 * positions, anything but a both-ends pair is "distinct" (the owner's rule,
 * whatever the model said); a "same" or "variant" between two card types or
 * two destinations is at most "medium" (never merged without the user); the
 * reason trimmed. The verdicts come back in the request's pair order.
 */
export function filterDeckVerdicts(raw: unknown, request: DeckRequest): DeckVerdict[] {
  // Lenient: a malformed verdict is dropped, the others kept.
  const items =
    typeof raw === 'object' && raw !== null && 'verdicts' in raw && Array.isArray(raw.verdicts)
      ? (raw.verdicts as unknown[])
      : [];
  const list = items.flatMap((item) => {
    const result = deckVerdictSchema.safeParse(item);
    return result.success ? [result.data] : [];
  });
  const cards = new Map(request.cards.map((card) => [card.id, asRow(card)] as const));
  const positions = request.positions.map((p) => ({ ...p, deleted_at: null }));
  const byKey = new Map<string, DeckVerdict>();
  for (const verdict of list) {
    if (byKey.has(verdict.key)) continue;
    byKey.set(verdict.key, verdict);
  }
  const out: DeckVerdict[] = [];
  for (const pair of request.pairs) {
    // The prompt shows each key escaped (`&` → `&amp;`, `"` → `&quot;`), and
    // the model echoes what it saw: either form names the pair. A key read
    // raw only dropped the verdict of every pair whose id holds `&` or `"`
    // (max review run 3, dedupJudge.ts:160).
    const verdict = byKey.get(pair.key) ?? byKey.get(escapeAttr(pair.key));
    const a = cards.get(pair.aId);
    const b = cards.get(pair.bId);
    if (verdict === undefined || a === undefined || b === undefined) continue;
    let { relation, confidence } = verdict;
    if (relation !== 'distinct' && a.position_id !== b.position_id) {
      const partners = bothEndsPartners(a, [...cards.values()], positions, 'name');
      if (!partners.some((card) => card.id === b.id)) relation = 'distinct';
    }
    if (relation !== 'distinct' && confidence === 'high') {
      const typeA = (a.type ?? '').trim();
      const typeB = (b.type ?? '').trim();
      const toA = resolveLeadsTo(a.leads_to, positions);
      const toB = resolveLeadsTo(b.leads_to, positions);
      const typesDiffer = typeA !== '' && typeB !== '' && typeA !== typeB;
      const samePosition = a.position_id === b.position_id;
      const destinationsDiffer = samePosition && toA !== null && toB !== null && toA !== toB;
      if (typesDiffer || destinationsDiffer) confidence = 'medium';
    }
    const reason = verdict.reason.replace(/\s+/gu, ' ').trim();
    out.push({
      key: pair.key,
      relation,
      confidence,
      reason:
        reason.length <= REASON_MAX ? reason : `${headUnits(reason, REASON_MAX - 1).trimEnd()}…`,
    });
  }
  return out;
}
