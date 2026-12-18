/**
 * Rules (SPEC §7 "Rules") — per-federation prose for the rulebook pages: the
 * chart each "Legal" section reads from, a memory hook for the points, and
 * ADCC's Trials / World Championship differences (prose, not modelled: the
 * app's "for you" is the Opens). Every claim cites its place.
 */
import type { OrgId, SourceRef } from '../../../../shared/rules/types';

/** The chart a federation's legality comes from. */
export const LEGAL_CHART_SRC: Readonly<Record<OrgId, SourceRef>> = {
  ibjjf: { doc: 'ibjjf-rules-2024', loc: '6.2.3 M — illegal moves table, p. 29' },
  adcc: { doc: 'adcc-europe-rules', loc: 'Illegal techniques, by level' },
  grappling: { doc: 'grappling-rules-2026', loc: 'Legal techniques chart, p. 21' },
};

/** The scoring table's place. */
export const SCORING_SRC: Readonly<Record<OrgId, SourceRef>> = {
  ibjjf: { doc: 'ibjjf-rules-2024', loc: '2.5.2 p. 16; Art. 3–5 pp. 17–25' },
  adcc: { doc: 'adcc-rules-2026', loc: 'Points, pp. 3–9' },
  grappling: { doc: 'grappling-rules-2026', loc: '§6 pp. 11–14' },
};

/** A memory hook for the points, in the order the scoring table lists them. */
export const POINTS_HOOK: Readonly<Record<OrgId, string>> = {
  ibjjf: '2-2-2-3-4-4: takedown, sweep, knee on belly 2 · pass 3 · mount, back 4.',
  adcc: 'Takedown, sweep, knee on belly 2 (a clean takedown or sweep 4) · pass 3 · mount 2 · back 3.',
  grappling:
    'Takedown, sweep, knee on belly 2 · pass 3 · mount, back 4 — no advantages, and a body triangle scores nothing.',
};

export interface ProseLine {
  text: string;
  src: SourceRef;
}

/** ADCC beyond an amateur's levels: professionals at the European Opens, Trials, the World Championship. */
export const ADCC_PRO: readonly ProseLine[] = [
  {
    text: 'Adult professionals at the European Opens may heel hook and use foot locks that twist the knee, can openers and crossface holds (never a crossface guillotine twisting the chin) — still no crucifix, no neck crank that traps both shoulders and pushes the neck down (a full nelson), and a slam only when locked in a submission (let go of the slam if they let go of the hold).',
    src: { doc: 'adcc-europe-rules', loc: 'Illegal techniques, PROFESSIONALS' },
  },
  {
    text: 'Adult professionals at the European Opens: 10 minutes — 5 without points, then 5 with points — and 5 of overtime; finals 20 minutes — 10 + 10 — with up to two overtimes of 10.',
    src: { doc: 'adcc-europe-rules', loc: 'Time limits, PROFESSIONALS' },
  },
  {
    text: 'Masters professionals use the advanced / intermediate rules — no heel hooks, no foot lock that twists the knee — and the masters’ 6-minute rounds.',
    src: {
      doc: 'adcc-europe-rules',
      loc: 'Illegal techniques: "Masters Professional categories will use (ADVANCED / INTERMEDIATE rules)"; Time limits, ADVANCED, INTERMEDIATE & MASTERS',
    },
  },
  {
    text: 'World Championship: 10 minutes — 5 without points, then 5 with points; 5 minutes of overtime if needed.',
    src: { doc: 'adcc-rules-2026', loc: 'Time limits, p. 1' },
  },
  {
    text: 'World Championship finals and superfights: 20 minutes — 10 + 10 — then two overtimes of 10; minus points count from the first second.',
    src: { doc: 'adcc-rules-2026', loc: 'Time limits, p. 1' },
  },
  {
    text: 'Trials: 6 minutes — 3 + 3 — with 3 of overtime; finals 8 minutes — 4 + 4 — with 4 of overtime.',
    src: { doc: 'adcc-rules-2026', loc: 'Time limits, p. 1' },
  },
  {
    text: 'At Adult Trials and the World Championship, a slam is legal only when you are locked in a submission — let go of the slam if they let go of the hold.',
    src: { doc: 'adcc-rules-2026', loc: 'Illegal techniques, p. 2' },
  },
];

/** ADCC: the European Opens' page; the Americas' grid is the other regional ruleset. */
export const ADCC_REGION_SRC: SourceRef = {
  doc: 'adcc-europe-rules',
  loc: 'Illegal techniques; Time limits',
};

/** The Americas Opens' rules (a note): what they do differently. */
export const ADCC_AMERICAS_SRC: SourceRef = {
  doc: 'adcc-rules-2026',
  loc: 'ADCC Open North & South America rules modification, pp. 9–14',
};

/**
 * The levels by belt: the European page names levels, never belts — the
 * Rules and Regulations give the belts (some European Opens add a level).
 */
export const ADCC_LEVELS: ProseLine = {
  text: 'Levels by belt, as ADCC’s Rules and Regulations give them for adults and masters: beginners white belts (or 0–2 years of training), intermediate blue and purple, advanced brown and black. A European Open may set its own (some add a professional level): your event’s page decides.',
  src: { doc: 'adcc-rules-2026', loc: 'Belts or training experience for skill levels, p. 15' },
};

/** What the European Opens also ban that no technique row holds. */
export const ADCC_EUROPE_ALSO: readonly ProseLine[] = [
  {
    text: 'Rolling forward while someone is on your back — at every level.',
    src: {
      doc: 'adcc-europe-rules',
      loc: 'Illegal techniques: "CAN NOT roll forward while someone is on your back"',
    },
  },
  {
    text: 'Spiking their head when they are on your back — at every level.',
    src: {
      doc: 'adcc-europe-rules',
      loc: 'Illegal techniques: "No spiking your opponent’s head when opponent is on your back"',
    },
  },
  {
    text: 'Holding the T-shirt or the shorts — at every level.',
    src: {
      doc: 'adcc-europe-rules',
      loc: 'Illegal techniques: "No use holding of the T-Shirt or shorts"',
    },
  },
  {
    text: 'Blocking their nose or mouth with your hands — for all but adult professionals.',
    src: {
      doc: 'adcc-europe-rules',
      loc: 'Illegal techniques: "No blocking opponent’s nose or mouth using hands"',
    },
  },
  {
    text: 'Beginners: “No opposite RNC applying pressure on the neck”, “No banana split”.',
    src: { doc: 'adcc-europe-rules', loc: 'Illegal techniques (beginners)' },
  },
];

/** The European Opens' finals and absolute, beside the clocks (Match). */
export const ADCC_EUROPE_MATCH: readonly ProseLine[] = [
  {
    text: 'In a final, only minus points count in the first half: beginners 3 + 3, advanced and intermediate (adults and masters) 4 + 4 (overtime 4).',
    src: { doc: 'adcc-europe-rules', loc: 'Time limits, FINALS' },
  },
  {
    text: 'The absolute: 10 minutes (5 + 5, overtime 5); its final 20 (10 + 10, up to two overtimes of 10).',
    src: { doc: 'adcc-europe-rules', loc: 'Time limits, ABSOLUTE' },
  },
];
