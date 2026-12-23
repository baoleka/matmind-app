/**
 * Rules (SPEC §7 "Rules") — the eight hard calls, explained. Every page has
 * the same shape, built for learning rather than for reference: one sentence
 * first, then why the rule exists, the rule itself step by step (official
 * wording quoted under it), worked examples, who it applies to (computed from
 * the charts — never typed here), what happens, the common mistakes, and
 * what it means for the owner's game (single leg X, half guard, back takes).
 *
 * Every rule claim cites its place (`src`). "Why" lines are explanation, not
 * rule. An independent explainer's reading is marked `secondary` and shown as
 * "commonly read as"; what nothing settles is `unverified` ("unclear").
 */
import type { ExplainerTopic } from '../../../../shared/rules/curriculum';
import type { Entanglement } from '../../../../shared/rules/entanglements';
import type { OrgId, SourceRef, TechClass } from '../../../../shared/rules/types';

export interface Quote {
  text: string;
  src: SourceRef;
}

export interface RuleSteps {
  /** Whose rule (null: common to all three). */
  org: OrgId | null;
  title: string;
  steps: readonly string[];
  src: SourceRef;
  quote?: Quote;
}

export interface Explainer {
  topic: ExplainerTopic;
  /** The one sentence to remember. */
  oneLine: string;
  /** Why the rule exists (explanation, not rule). */
  why: string;
  /** The rule, step by step, per federation. */
  rules: readonly RuleSteps[];
  /** Techniques whose verdicts the "who it applies to" table shows (computed). */
  techs?: readonly TechClass[];
  mistakes: readonly string[];
  forYourGame: readonly string[];
}

const IBJJF = (loc: string): SourceRef => ({ doc: 'ibjjf-rules-2024', loc });
const ADCC = (loc: string): SourceRef => ({ doc: 'adcc-rules-2026', loc });
const GRID = (loc: string): SourceRef => ({ doc: 'adcc-grid-2026', loc });
const EUROPE = (loc: string): SourceRef => ({ doc: 'adcc-europe-rules', loc });
const GI = (loc: string): SourceRef => ({ doc: 'grappling-rules-2026', loc });

/** IBJJF's definition of knee reaping, verbatim (RB p. 32; same on the poster). */
export const REAPING_DEFINITION: Quote = {
  text: 'Knee reaping is characterized by when one of the athletes places his thigh behind the leg of his opponent and passes his calf on top of the opponent’s body above the knee, placing his foot beyond the vertical midline of the opponent’s body and applying pressure on his opponents knee from the outside, through inside, while keeping the foot of the leg at risk trapped between his hip and armpit.',
  src: IBJJF('Knee reaping, p. 32'),
};

/** Each common leg tangle read against the reaping test (rows: shared/rules/entanglements.ts). */
export const ENTANGLEMENT_TEXT: Readonly<Record<Entanglement, string>> = {
  ashi_garami:
    'Your outside foot sits on their near hip: it never crosses their midline. It turns into a reap the moment that foot slides past the line down the middle of their body.',
  single_leg_x:
    'The same tangle against a standing opponent. Careful: their weight-bearing foot counts as trapped, so a hip foot sliding across their belly past the midline is a reap.',
  outside_ashi:
    'Both your legs stay on the outside of their leg; your leg does not cross their body.',
  inside_sankaku:
    'Your outside leg crosses over their hips to their far side, their foot trapped at your hip: every part of IBJJF’s test at once — and the foot often ends past their far hip (the body limit: DQ).',
  fifty_fifty:
    'IBJJF treats 50/50 as normal play — it even regulates stalling and sweeps in it. Its reaping page singles out one case: turning inside while they stand on the foot in your guard.',
  cross_ashi:
    'Nothing official or reliable classifies it. Ask the referee before you play it in a division that bans reaping.',
};

export const EXPLAINERS: Readonly<Record<ExplainerTopic, Explainer>> = {
  reaping: {
    topic: 'reaping',
    oneLine:
      'Knee reaping is your leg wrapped behind theirs and across their body, past its middle line, pushing their trapped knee inward. IBJJF bans it for every belt except adult brown and black in no-gi.',
    why: 'A knee pinned this way can’t turn away from a twist: a heel hook — or just a fall or a scramble — can tear its ligaments before the person can tap. So the rule bans the position itself, with or without a submission.',
    rules: [
      {
        org: 'ibjjf',
        title: 'It is a reap when all of these are true',
        steps: [
          'Your thigh is behind their leg.',
          'Your calf passes over their body, above their knee.',
          'Your foot goes past the vertical midline of their body — the line down the middle, head to belt knot.',
          'You push their knee from the outside inward, while their foot is trapped between your hip and armpit.',
          'Trapped needs no grip: a foot sitting between your hip and armpit counts even unheld (a foot free out past your shoulder is one of the "normal situations": no foul). And if they stand on the leg whose knee is at risk, that foot counts as trapped.',
        ],
        src: IBJJF('Knee reaping, p. 32'),
        quote: REAPING_DEFINITION,
      },
      {
        org: 'ibjjf',
        title: 'How far your foot goes decides the sanction',
        steps: [
          'Short of their midline: no foul — the rulebook lists it among the normal situations, with a free foot and a leg crossing under the knee.',
          'Past their midline: a serious foul — the referee stops, puts you back if allowed, and gives you a penalty.',
          'Past their far side (the "body limit" line at their outer edge): a severe foul — disqualification.',
          'With a submission on, for either of you: disqualification.',
          'Up to purple belt, if they stand up from a legal seated tangle and that is what makes it a reap: the referee resets you both, no penalty — when it came from their sweep, they get its 2 points first. Brown and black play on.',
        ],
        src: IBJJF('Knee reaping, pp. 32–33'),
      },
      {
        org: 'adcc',
        title: 'ADCC European Opens',
        steps: [
          'Reaping is not on the illegal list: legal at every level, beginners included.',
          'What you finish from it is another matter: no heel hook and no foot lock that twists the knee, unless you are an adult professional.',
        ],
        src: EUROPE(
          'Illegal techniques (reaping not listed; "No heel hooks", "No any foot locks that twist the knee")',
        ),
      },
      {
        org: 'adcc',
        title: 'ADCC Opens in the Americas',
        steps: [
          'Reaping is legal there too — locked or unlocked — for adults and masters; their grid adds an undefined “NO belly-down CROSS ashi”.',
        ],
        src: GRID('Reaping - Unlocked / Locked rows'),
      },
      {
        org: 'grappling',
        title: 'Grappling Industries',
        steps: [
          'Legal from blue belt in gi and from intermediate in no-gi.',
          'White belt / beginner: a first reap without a submission is a warning (a penalty) and the reap is removed; a second one, or one with a submission, is a disqualification.',
          'The rulebook never defines a reap: what line its referees apply is not written down.',
        ],
        src: GI('Legal techniques chart, note 2, p. 21; §8.7 p. 19'),
      },
    ],
    techs: ['knee_reaping'],
    mistakes: [
      '"It is only reaping if I heel hook." In IBJJF the position itself is the foul — submission or not.',
      '"I am not holding the foot, so it is not trapped." Trapped needs no grip, and a standing opponent’s weighted foot counts.',
      '"Every leg tangle is a reap." Straight ashi, single leg X, outside ashi and 50/50 are commonly read as not reaps by themselves — 50/50 becomes one when you turn inside while they stand on that foot.',
      '"Reaping is legal at ADCC, so the heel hook is too." At a European Open the reap is fine, but heel hooks are for adult professionals only.',
    ],
    forYourGame: [
      'From single leg X in IBJJF, keep your hip foot on their near hip, short of their belt-knot line — and finish with the straight ankle lock, legal for every adult belt.',
      'Going from single leg X to the saddle crosses the line in IBJJF: a penalty, and a disqualification once your foot passes their far hip — unless you are an adult brown or black belt in no-gi.',
      'The saddle is legal for every belt at a European ADCC Open, and from blue belt up at Grappling Industries. The heel hook from it is another matter: European ADCC keeps it for adult professionals, Grappling Industries for no-gi Advanced (purple and up).',
    ],
  },

  leg_locks: {
    topic: 'leg_locks',
    oneLine:
      'IBJJF opens leg locks belt by belt: straight ankle locks for every adult, knee bars, toe holds and slicers at brown, heel hooks only for adult brown and black in no-gi.',
    why: 'A knee gives little warning before it fails — twisting locks least of all — so federations keep the most dangerous locks for experienced athletes.',
    rules: [
      {
        org: 'ibjjf',
        title: 'IBJJF, adults and masters',
        steps: [
          'Straight ankle lock: legal for every adult belt (banned only up to 15 years old).',
          'Turning toward their free foot during a straight ankle lock: banned through purple — brown and black may.',
          'Knee bar, toe hold, calf slicer, bicep slicer: brown and black, gi and no-gi.',
          'Heel hooks, knee-twisting locks and a toe hold pushing the foot outward: adult brown and black in no-gi only — masters brown and black stay banned, even in no-gi.',
          'A banned hold is a severe foul: disqualification.',
        ],
        src: IBJJF('Illegal moves table, rows 3 and 12–20, p. 29'),
      },
      {
        org: 'adcc',
        title: 'ADCC European Opens',
        steps: [
          'Beginners (white belts): straight ankle locks only — no toe holds, knee bars, calf or biceps slicers, heel hooks or knee-twisting foot locks.',
          'Advanced / intermediate (blue to black, masters too): straight ankle locks, knee bars and slicers — no heel hooks, no foot lock that twists the knee. A toe hold is unclear: the page bans it by name for beginners only, yet bans “any foot locks that twist the knee” above — ask the referee.',
          'Adult professionals: everything, heel hooks included; masters professionals keep the advanced / intermediate rules.',
        ],
        src: EUROPE('Illegal techniques, by level'),
      },
      {
        org: 'adcc',
        title: 'ADCC Opens in the Americas',
        steps: [
          'Adults of every level may heel hook and use toe holds, Z-locks, knee bars and slicers; masters beginners and intermediates everything but heel hooks.',
        ],
        src: GRID('Leg lock rows'),
      },
      {
        org: 'grappling',
        title: 'Grappling Industries',
        steps: [
          'Straight and rotational ankle locks: legal from white belt.',
          'Knee bars, toe holds (incl. Estima lock), slicers: from blue (gi) / intermediate (no-gi).',
          'Heel hooks and Z-locks: no-gi Advanced (purple, brown, black) only — in gi, nobody, black belts included.',
        ],
        src: GI('Legal techniques chart, p. 21'),
      },
    ],
    techs: [
      'straight_ankle_lock',
      'ankle_lock_turning',
      'toe_hold',
      'toe_hold_outward',
      'knee_bar',
      'calf_slicer',
      'heel_hook',
      'knee_twisting_lock',
    ],
    mistakes: [
      '"Masters brown belts can heel hook in no-gi." Not in IBJJF: the no-gi heel hook column is adult brown and black only.',
      '"Purple belts can heel hook at Grappling Industries." In no-gi Advanced only; in gi, nobody can.',
      '"ADCC allows heel hooks." At European Opens only adult professionals may; Opens in the Americas allow them to adults of every level.',
    ],
    forYourGame: [
      'Your single leg X finish, the straight ankle lock, is legal for every belt in all three. From blue belt up, a European ADCC Open also allows knee bars and slicers — not heel hooks, and ask the referee before a toe hold.',
      'In IBJJF, don’t roll toward their free foot while you finish it: that is the row-16 ban, a DQ through purple.',
    ],
  },

  back_control: {
    topic: 'back_control',
    oneLine:
      'Back points need hooks — and a body triangle scores very differently: an advantage in IBJJF, full points in ADCC, nothing at Grappling Industries.',
    why: 'Hooks inside the thighs control the hips, which is what “having the back” means; the federations disagree on whether a body triangle controls them as well.',
    rules: [
      {
        org: 'ibjjf',
        title: 'IBJJF: 4 points',
        steps: [
          'Both heels between their thighs, your legs not crossed.',
          'At most one of their arms trapped, and not above the shoulder line.',
          'Held 3 seconds.',
          'Crossed feet, a body triangle, one heel in, or both arms trapped: an advantage only.',
        ],
        src: IBJJF('4.5 p. 22; 5.6.5 p. 25'),
      },
      {
        org: 'adcc',
        title: 'ADCC: 3 points',
        steps: [
          'A body triangle or both hooks in, your body square to theirs, 3 seconds.',
          'Switching between hooks and the triangle doesn’t score again: release for 3 seconds first.',
        ],
        src: ADCC('Back mount, p. 4'),
      },
      {
        org: 'grappling',
        title: 'Grappling Industries: 4 points',
        steps: [
          'Heels between their thighs, feet not crossed, and a lock on their upper body with your arms.',
          'A body triangle scores nothing; both arms trapped scores nothing.',
        ],
        src: GI('§6.4 p. 12'),
      },
    ],
    mistakes: [
      '"The body triangle is the best back control." For points it depends: an advantage in IBJJF, nothing at Grappling Industries.',
      '"Crossed feet are fine once the hooks are in." Not in IBJJF (advantage only) nor at Grappling Industries (no points).',
    ],
    forYourGame: [
      'Taking the back in IBJJF or Grappling Industries: both hooks in, feet uncrossed, 3 seconds — at Grappling Industries with your arms locked around their upper body too (any lock — a seatbelt counts) — then go to the triangle for control if you need it.',
      'In ADCC the triangle scores the same 3 points: pick what holds best.',
    ],
  },

  points: {
    topic: 'points',
    oneLine:
      'A position scores once you hold it 3 seconds. IBJJF adds a whole sequence up; ADCC scores only the first position; Grappling Industries doesn’t say.',
    why: 'Points reward control, not a pass through a position — hence the 3 seconds, everywhere.',
    rules: [
      {
        org: 'ibjjf',
        title: 'IBJJF',
        steps: [
          'Takedown, sweep, knee on belly 2 · guard pass 3 · mount, back 4.',
          'A sequence adds up with one 3-second count at its end: a pass straight to mount is 3 + 4 = 7.',
          'Reached while caught in a submission: it scores only once you escape and hold it 3 seconds.',
          'Their proper defence to your submission takes you both out of the area: 2 points to you.',
        ],
        src: IBJJF('2.5.2 p. 16; 3.1–3.4 p. 17; 1.3.7 p. 7'),
      },
      {
        org: 'adcc',
        title: 'ADCC',
        steps: [
          'No points in the first half of regulation.',
          'Takedown, sweep, knee on belly, mount 2 · pass 3 · back 3; a clean takedown or sweep (outside the guard, about 75 % of their back on the mat) 4 — a clean attempt without that pin scores 0.',
          'No chaining: a pass straight to mount scores the pass only; leave 3 seconds between scoring positions.',
          'The 3-second count starts only once points are called.',
        ],
        src: ADCC('Points, pp. 3–9'),
      },
      {
        org: 'grappling',
        title: 'Grappling Industries',
        steps: [
          'Takedown, sweep, knee on belly 2 · pass 3 · mount, back 4 · a strong submission stopped out of bounds 2 (unless they forced it off the mat to escape: a DQ).',
          'Every position is held 3 seconds.',
          'Whether a pass then a mount add up is not written down.',
        ],
        src: GI('§6.2 p. 11; §6.14 p. 13'),
      },
    ],
    mistakes: [
      '"Pass then mount is 5 in ADCC." It is 3: no chaining.',
      '"A takedown always scores 2 in ADCC." A clean attempt that lands outside the guard without pinning their back scores 0.',
    ],
    forYourGame: [
      'Half guard bottom: a sweep scores 2 in IBJJF and at Grappling Industries; in ADCC only once points are called — and 4 when it ends clean (outside the guard, their back pinned). Then hold the top 3 seconds before you move on.',
    ],
  },

  advantages: {
    topic: 'advantages',
    oneLine:
      'An advantage is a near-score — or a submission that really threatened — and it breaks a tie on points. Only IBJJF uses them.',
    why: 'Close matches still reward the athlete who came closer to scoring or finishing.',
    rules: [
      {
        org: 'ibjjf',
        title: 'What earns one',
        steps: [
          'A scoring position reached but not held 3 seconds; a sweep or takedown not stabilised.',
          'A submission that puts them in real danger of tapping.',
          'Knee on belly with your other knee (not foot) on the mat; mount over both arms; the back with crossed feet, a body triangle, one heel in, or both arms trapped.',
          'Your opponent’s second penalty.',
        ],
        src: IBJJF('Art. 5 pp. 24–25; 7.2.1 p. 34'),
      },
      {
        org: 'ibjjf',
        title: 'What never earns one',
        steps: [
          'Half guard on top that didn’t come from a pass attempt.',
          'A sweep that starts and ends in 50/50.',
          'Rolling through to the top after being taken down.',
          'A single leg that drags them out of the area; a sweep that sends them out with you never on top.',
        ],
        src: IBJJF('5.7 p. 25'),
      },
      {
        org: 'ibjjf',
        title: 'Where they count',
        steps: [
          'Points first; on equal points, most advantages; then fewest penalties; then the referee.',
        ],
        src: IBJJF('2.5–2.6 pp. 15–16'),
      },
    ],
    mistakes: [
      '"Advantages count in ADCC and Grappling Industries too." Neither has them: ADCC goes to overtime, then the referee; Grappling Industries to fewer penalties, then the referee.',
    ],
    forYourGame: [
      'An advantage breaks a tie on points: in a close IBJJF match, a sweep attempt that gets you on top — even briefly — is worth going for.',
    ],
  },

  guard_pull: {
    topic: 'guard_pull',
    oneLine:
      'Pull guard with a grip in IBJJF and Grappling Industries; in ADCC, going down from standing costs a point once points count.',
    why: 'Each federation wants the standing exchange to happen — they differ on how hard they push.',
    rules: [
      {
        org: 'ibjjf',
        title: 'IBJJF',
        steps: [
          'Sitting, kneeling or pulling guard without a grip first: a penalty.',
          'A takedown started before the pull counts; one started after it doesn’t.',
          'If you hold their pants when they pull, you get the 2 takedown points by holding the top 3 seconds.',
          'Both pull at once: a 20-second count, then a penalty for both and a restart standing; the first on top gets an advantage.',
          'White belts (and every belt under 15): jumping closed guard is a penalty — plus 2 points to the opponent if it defended a takedown or sweep.',
        ],
        src: IBJJF('6.2.2 A, W pp. 27–28; 4.1.10–4.1.12 p. 19; 3.5, 6.2.1 C pp. 17, 26'),
      },
      {
        org: 'adcc',
        title: 'ADCC',
        steps: [
          'Jumping guard or going down from standing for 3 seconds: −1 point — in the second half, all of overtime, and the whole of a final. (At Opens in the Americas, masters may not jump to closed guard at all.)',
          'Free once you are the down opponent: 3 seconds in turtle, or 3 seconds with a hand on the mat in contact with them — and for them once they kneel chest-to-back on your turtle or four-point for 3 seconds.',
          'Standing over a turtled or four-point opponent, then sitting to guard: still −1.',
        ],
        src: ADCC('Penalties, p. 6; Turtle Position, Four Point, p. 8; Americas masters, p. 14'),
      },
      {
        org: 'grappling',
        title: 'Grappling Industries',
        steps: [
          'Pulling guard without a grip: a penalty, and a restart standing.',
          'Jumping closed guard is a jumping attack: banned for white belt / beginner (DQ).',
        ],
        src: GI('§8.1 p. 19; Legal techniques chart, p. 21'),
      },
    ],
    mistakes: [
      '"Pulling guard always costs a point in ADCC." Not in the first half of a regular match — only once points count, and all through a final.',
      '"A takedown after their pull still scores in IBJJF." Only one started before the pull.',
    ],
    forYourGame: [
      'Playing half guard bottom from the start: grip first in IBJJF and Grappling Industries; in an ADCC final, every pull costs a point.',
    ],
  },

  stalling: {
    topic: 'stalling',
    oneLine:
      'Stalling is not trying to progress. IBJJF and Grappling Industries count 20 seconds; ADCC warns twice, then takes a point.',
    why: 'Matches should be won by trying to score or finish, not by holding on.',
    rules: [
      {
        org: 'ibjjf',
        title: 'IBJJF',
        steps: [
          'Stalling = clearly not pursuing positional progression; the referee counts 20 seconds, calls "Lute", and the penalty goes on the ladder.',
          'Never stalling: defending from under mount, back, side control or north-south; holding mount or the back.',
          'In 50/50 holding a lapel or the belt: 20 seconds to progress, then a penalty whatever your intent (2024).',
        ],
        src: IBJJF('6.2.1 p. 26; 7.3.1 p. 34'),
      },
      {
        org: 'adcc',
        title: 'ADCC',
        steps: [
          'Passivity: two "WARNING PASSIVITY" calls, then −1 once points count; after the first minus, no more warnings.',
          'Warnings can come in the no-points half; "ACTION" is not a warning.',
          'Disengaging and backing away: −1 once points count (the points half, overtime, all of a final).',
        ],
        src: ADCC('Penalties, p. 6; Referee duties, p. 16'),
      },
      {
        org: 'grappling',
        title: 'Grappling Industries',
        steps: [
          'Stalling after 20 seconds of inactivity: a penalty.',
          'Taking 3 steps back from the guard you stand over: a penalty.',
        ],
        src: GI('§6.23 p. 14; §8.3, §8.10 p. 19'),
      },
    ],
    mistakes: [
      '"Defending under mount for a long time is stalling." Not in IBJJF.',
      '"The first stalling call in ADCC costs a point." The first two are warnings.',
    ],
    forYourGame: [
      'In 50/50 in IBJJF with a lapel grip, the 20-second clock starts: progress or let go.',
    ],
  },

  adcc_flow: {
    topic: 'adcc_flow',
    oneLine:
      'An ADCC match has a first half without points, then points and minus points; finals count minus points from the first second; tied, overtime — and still tied, a referee decision, judged first on who attacked.',
    why: 'ADCC pushes both athletes to attack: no points to protect early, a cost for pulling and passivity, and the aggressor favoured in a decision.',
    rules: [
      {
        org: 'adcc',
        title: 'The clock (European Opens)',
        steps: [
          'Advanced and intermediate, adults and masters: 6 minutes — 3 without points, then 3 with points — and one overtime of 3 if it’s a draw.',
          'Beginners: 5 minutes — 2:30 + 2:30 — and one overtime of 2:30. A masters beginner: 5 or 6 — the page gives masters 6, and masters beginners the beginners’ rules.',
          'Finals are longer — 8 minutes (4 + 4) for advanced and intermediate (adults and masters), 6 (3 + 3) for beginners, a masters beginner’s 6 or 8 — and only minus points count in the first half.',
        ],
        src: EUROPE('Time limits'),
      },
      {
        org: 'adcc',
        title: 'Scoring',
        steps: [
          'Positions score only after points are called, held 3 seconds; no chaining.',
          'Clean takedowns and sweeps (outside the guard, back pinned) 4; mount 2; back 3 with hooks or a body triangle.',
          'Minus points: pulling guard, disengaging, passivity after two warnings — from the points half on, and all through a final.',
        ],
        src: ADCC('Points and penalties, pp. 3–9'),
      },
      {
        org: 'adcc',
        title: 'Deciding the match',
        steps: [
          'Submission, then points; tied, overtime; still tied, the referee’s decision.',
          'The judges’ first criterion: who attacks and initiates — over the whole match, even if countered.',
          'No playing the edges: leaving the mat doesn’t stop the match; only the referee does.',
        ],
        src: ADCC('How you can win, p. 1; Judging criteria, p. 15; Referee duties, p. 16'),
      },
    ],
    mistakes: [
      '"No points in the first half means nothing counts." Passivity warnings do — and in a final, minus points too.',
      '"With no score, it is a coin flip." First overtime; then a referee’s decision, whose first criterion is who attacked and initiated — over the whole match.',
    ],
    forYourGame: [
      'Use the no-points half to work your single leg X and leg-lock entries without risk — not in a final, where minus points count from the first second — then score once points are called.',
      'European Opens ban “any crossface holds” for all but adult professionals — read literally, that includes the crossface you pass half guard with. Drill your half guard passing without it, and ask the referee before you use one.',
      'They ban “any crucifix” at every level, professionals included — read literally, the crucifix you attack a turtle with too. Take the back instead, and ask the referee before you use one.',
    ],
  },
};
