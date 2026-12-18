/**
 * Rules (SPEC §7 "Rules", the technique page's competition line) — which
 * competition rule a technique falls under, read from its NAME: a keyword
 * match, for submissions, takedowns and untyped cards only, never for a
 * defence ("Heel hook defence" is not a heel hook). A missing line is fine;
 * a WRONG one is not, so the model is the simplest that never guesses:
 * - a name that names two rules ("Kani basami heel hook": a scissor
 *   takedown, then a heel hook — each with its own verdicts) gives no line;
 * - a name that QUALIFIES an ankle lock (any roll, turn or twist in it) or a
 *   toe hold (any direction) gives no line: the name can't tell which
 *   IBJJF row it is (3 straight or 16 turning; 15 toe hold or 20 outward
 *   pressure). Reading the qualifiers failed two review rounds running (s4,
 *   s5): "Imanari roll to ankle lock" is straight, "Ankle lock turning to
 *   the inside" is not — so no reading at all;
 * - look-alikes stay out: a scissor SWEEP, single leg X, a twister hook, a
 *   hip lock (a throw or a leg lock? only "Z-lock" names the knee-twisting
 *   lock), and a bare "neck crank" (the class is the full-nelson type —
 *   both shoulders trapped —, which "full nelson" alone names; a bare crank
 *   may be a can opener or another);
 * - a name that mentions a crossface or a crucifix (European ADCC's classes)
 *   gets no line at all: either is mostly the control a move starts from
 *   ("Kimura from crossface", "Crucifix armbar"), so the name can't say
 *   whether the move is the crucifix (banned at every level) or the wrist
 *   lock it ends in (legal), a crank from it names IBJJF's spinal-lock row
 *   too, and the line names no rule — "Can I…?" finds them.
 * Pure and tiny: the technique page runs it synchronously, before the
 * verdicts load. Keyword-based on purpose — an unusual name shows no line.
 */
import type { TechClass } from './types';

/** The technique types a competition line can speak of (null / '' = untyped). */
const TYPES = new Set(['submission', 'takedown', '']);

/** A defence, escape or counter is never the move itself. */
const DEFENCE =
  /\b(escapes?|escaping|defen[cs]es?|defending|counters?|countering|recovery|survival|surviving|prevent(ing|ion)?|stops?|stopping|avoid(ing)?|block(ing)?)\b/;

const ANKLE_LOCK = /\b((straight )?ankle ?locks?|foot ?locks?|achilles( locks?| holds?)?)\b/;
const TOE_HOLD = /\b(toe ?holds?|estima( locks?)?|bolt ?cutters?|aoki locks?)\b/;

/** A control a name may start a move from, which then can't be told from the move. */
const CONTROL = /\b(cross ?fac(e|es|ing)|crucifix(es)?)\b/;

/** A family named with a qualifier the name can't settle: no line (see above). */
const QUALIFIED: readonly (readonly [RegExp, RegExp])[] = [
  [ANKLE_LOCK, /\b(rolls?|rolling|rotational|rotation|turns?|turning|twists?|twisting)\b/],
  [TOE_HOLD, /\b(outwards?|outside|inwards?|inside)\b/],
];

/** Every rule a name may name. */
const PATTERNS: readonly (readonly [TechClass, RegExp])[] = [
  ['heel_hook', /\bheel ?hooks?\b/],
  ['toe_hold', TOE_HOLD],
  ['knee_bar', /\bknee ?bars?\b/],
  ['calf_slicer', /\bcalf (slicer|crusher|crush|lock)s?\b/],
  ['bicep_slicer', /\bbiceps? (slicer|crusher|crush|lock)s?\b/],
  // The chart's "Z-Lock/Hip-Lock": only "Z-lock" — a hip lock may be a throw.
  ['knee_twisting_lock', /\bz ?locks?\b/],
  ['straight_ankle_lock', ANKLE_LOCK],
  ['wrist_lock', /\bwrist ?locks?\b/],
  ['can_opener', /\bcan ?openers?\b/],
  ['neck_crank', /\bfull nelsons?\b/],
  // A twister, not a "twister hook" (a back-control hook).
  ['spinal_lock', /\b(twisters?\b(?! hooks?\b)|spin(e|al) ?locks?\b)/],
  ['small_joint', /\b(finger ?locks?|small ?joint)\b/],
  ['scissor_takedown', /\b(kani ?basami|scissor takedowns?|flying scissors?)\b/],
  ['jumping_closed_guard', /\b(jump(ing)? (to )?(closed )?guard|guard jump|flying guard)\b/],
  ['head_outside_single', /\bsingle( leg)?\b.*\bhead outside\b|\bhead outside\b.*\bsingle\b/],
  ['slam', /\bslams?\b/],
];

const normalise = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * The rule a technique's name falls under; null when none does, when it
 * names two, when it qualifies a lock it can't settle, or when it isn't
 * that kind of card.
 */
export function techClassOf(name: string, type: string | null): TechClass | null {
  if (!TYPES.has((type ?? '').trim().toLowerCase())) return null;
  const text = normalise(name);
  if (text === '' || DEFENCE.test(text) || CONTROL.test(text)) return null;
  for (const [family, qualifier] of QUALIFIED) {
    if (family.test(text) && qualifier.test(text)) return null;
  }
  const found = PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([tech]) => tech);
  return found.length === 1 ? (found[0] ?? null) : null;
}
