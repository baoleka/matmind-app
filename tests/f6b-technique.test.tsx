/**
 * F6b tests — technique detail (SPEC §7): pure logic (links, sibling swipe,
 * concept grouping, flow model, SRS labels, grade feedback) and the
 * DecisionTree React renderer (renderToStaticMarkup, no DOM). Notes fixtures
 * are written in the dialect of the legacy files under ~/bjj-study-tools/notes/.
 *
 * Phase 3 (§3.5 S-1..S-5, §6): the self-test markup through the exported
 * presentational `StepsTabView` (kit Reveal per block, the kit GradeRow
 * once every block is revealed), the priority Badge in the Flow tab and the
 * Library's `PriorityMark`, and source scans for what markup cannot show
 * (no haptic in the tab, `srs` passed down, no compat alias in technique.css).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, Fragment, useState, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { MotionConfig } from 'motion/react';
import {
  conceptGraphHref,
  isSelfTestSearch,
  safeDecodeId,
  SELF_TEST_PARAM,
  techniqueEditPath,
  techniquePath,
  techniqueSelfTestPath,
} from '../src/app/nav';
import { parseDecisionTree } from '../src/shared/markdown';
import { layoutNotes } from '../src/shared/notesLayout';
import { notesVeilLabels } from '../src/app/screens/technique/notesCopy';
import { NOT_GRADED_NOTICE, REFERENCE_TYPE } from '../src/shared/reviewCard';
import { registerToastListener, type ToastOptions } from '../src/app/ui/kit/Toast';
import type { ConceptRow, PositionRow, SrsStateRow, TechniqueRow } from '../src/shared/types';
import { DecisionTree } from '../src/app/screens/technique/DecisionTree';
import { TechniqueDetailView } from '../src/app/screens/technique/TechniqueDetail';
import { focusRevealed, veilHadFocus } from '../src/app/ui/kit/Reveal';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';
import { FlowTab } from '../src/app/screens/technique/FlowTab';
import {
  NO_NOTES_SELF_TEST,
  SELF_TEST_GRADE_LABEL,
  StepsTab,
  StepsTabView,
  type StepsTabViewProps,
} from '../src/app/screens/technique/StepsTab';
import { WhyTab } from '../src/app/screens/technique/WhyTab';
import { PRIORITY_NAMES, PriorityBadge, StarredName } from '../src/app/ui/kit/Badge';
import {
  buildFlowModel,
  conceptSummary,
  decideSwipe,
  filterVisibleSiblings,
  GRADE_LABELS,
  graphLink,
  groupConcepts,
  layerName,
  REFERENCE_SRS_LABEL,
  reviewFeedback,
  shareLink,
  siblingStep,
  srsLabel,
  TECHNIQUE_TABS,
  typeLabel,
} from '../src/app/screens/technique/techniqueLogic';
import { buildElements } from '../src/shared/graph';
import { LEGACY_ALIASES } from './helpers/legacyAliases';
import { entryKind, listDir } from './helpers/walk';

/**
 * The notes-less self-test's LIVE case grades through the real StepsTab:
 * only `recordReview` is faked (no Dexie in node); every other repo export
 * is the real one.
 */
const review = vi.hoisted(() => ({
  calls: [] as { techniqueId: string; quality: number }[],
}));

vi.mock('../src/app/db/repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/db/repo')>();
  return {
    ...actual,
    recordReview: async (techniqueId: string, quality: number) => {
      review.calls.push({ techniqueId, quality });
      // A technique made a reference page since the test opened: the repo refuses it.
      if (techniqueId === 'now_a_reference_page') throw new actual.NotAReviewCardError(techniqueId);
      return {
        reviewId: 'r1',
        advanced: true,
        nextReview: '2026-07-09T10:00:00.000Z',
        repetitions: 1,
        reviewedAt: '2026-07-08T10:00:00.000Z',
      };
    },
  };
});

const NOW = '2026-07-08T10:00:00.000Z';
const SEED_PATH = fileURLToPath(new URL('../scripts/migrate/seed.json', import.meta.url));

function tech(
  partial: Partial<TechniqueRow> & Pick<TechniqueRow, 'id' | 'position_id' | 'name'>,
): TechniqueRow {
  return {
    type: null,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    ...partial,
  };
}

function pos(partial: Partial<PositionRow> & Pick<PositionRow, 'id' | 'name'>): PositionRow {
  return {
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    ...partial,
  };
}

function concept(
  partial: Partial<ConceptRow> & Pick<ConceptRow, 'id' | 'name' | 'layer'>,
): ConceptRow {
  return { universal: 0, description: '', updated_at: NOW, deleted_at: null, ...partial };
}

// ─── Links (§7 URL safety: ids contain '/', '&', '.') ───────────────────────

describe('tabs', () => {
  it('declares steps/why/flow/video in order', () => {
    expect(TECHNIQUE_TABS.map((tab) => tab.value)).toEqual(['steps', 'why', 'flow', 'video']);
  });
});

describe('links', () => {
  const NASTY_ID = 'entry_from_half_guard_/_failed_butterfly';

  it('graph deep link keeps the RAW id in the fragment (legacy-compatible)', () => {
    expect(graphLink(NASTY_ID, 'https://matmind.example')).toBe(
      `https://matmind.example/graph#${NASTY_ID}`,
    );
    expect(graphLink('stance_&_grip_fighting')).toBe('/graph#stance_&_grip_fighting');
  });

  it('standalone + editor routes percent-encode the id (canonical nav.ts builders)', () => {
    expect(techniquePath(NASTY_ID)).toBe('/technique/entry_from_half_guard_%2F_failed_butterfly');
    // §7 "Edit → F7's editor" — F7's editor is the ?edit= sheet on the
    // position screen (nav.techniqueEditPath), not a standalone route.
    expect(techniqueEditPath('standing', 'stance_&_grip_fighting')).toBe(
      '/library/standing?edit=stance_%26_grip_fighting',
    );
    expect(conceptGraphHref('single_vs_double_lever_control')).toBe(
      '/graph?concept=single_vs_double_lever_control',
    );
  });

  it('safeDecodeId decodes the /technique/* splat and never throws (fix 8)', () => {
    expect(safeDecodeId('entry_from_half_guard_%2F_failed_butterfly')).toBe(
      'entry_from_half_guard_/_failed_butterfly',
    );
    // Regression: /technique/half_guard%2 used to crash the screen with a
    // bare decodeURIComponent throwing URIError — fall back to the raw value.
    expect(safeDecodeId('half_guard%2')).toBe('half_guard%2');
    expect(safeDecodeId(undefined)).toBe('');
  });

  it('nav round-trips: techniquePath → splat → safeDecodeId', () => {
    const encoded = techniquePath(NASTY_ID).slice('/technique/'.length);
    expect(safeDecodeId(encoded)).toBe(NASTY_ID);
  });

  it('the self-test link: the same route + ?test=1, read back by isSelfTestSearch (follow-up A2)', () => {
    expect(SELF_TEST_PARAM).toBe('test');
    expect(techniqueSelfTestPath(NASTY_ID)).toBe(
      '/technique/entry_from_half_guard_%2F_failed_butterfly?test=1',
    );
    const url = new URL(techniqueSelfTestPath(NASTY_ID), 'https://matmind.test');
    expect(safeDecodeId(url.pathname.slice('/technique/'.length))).toBe(NASTY_ID);
    expect(isSelfTestSearch(url.search)).toBe(true);
    for (const search of ['', '?test=0', '?test=', '?tab=1', '?edit=1']) {
      expect(isSelfTestSearch(search), search).toBe(false);
    }
  });
});

// ─── Sibling swipe ───────────────────────────────────────────────────────────

describe('siblingStep / decideSwipe', () => {
  const ring = ['a', 'b', 'c'];

  it('steps forward and backward with wrap-around', () => {
    expect(siblingStep(ring, 'a', 1)).toBe('b');
    expect(siblingStep(ring, 'c', 1)).toBe('a');
    expect(siblingStep(ring, 'a', -1)).toBe('c');
  });

  it('returns null for singletons and unknown ids', () => {
    expect(siblingStep(['solo'], 'solo', 1)).toBeNull();
    expect(siblingStep(ring, 'zz', 1)).toBeNull();
  });

  it('swipe fires only on decisively horizontal gestures (80px)', () => {
    expect(decideSwipe(-100, 0)).toBe('left');
    expect(decideSwipe(120, -10)).toBe('right');
    expect(decideSwipe(-79, 0)).toBeNull(); // under threshold
    expect(decideSwipe(-100, -90)).toBeNull(); // too vertical (scroll)
    expect(decideSwipe(-100, -40)).toBe('left');
  });
});

describe('filterVisibleSiblings (graph-host swipe ring, fix 10)', () => {
  const sibs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

  it('keeps everything when no visibility set is given (standalone route)', () => {
    expect(filterVisibleSiblings(sibs, 'a').map((s) => s.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('drops ids invisible on the graph so the ring cannot jam on them', () => {
    const ring = filterVisibleSiblings(sibs, 'a', new Set(['a', 'c'])).map((s) => s.id);
    expect(ring).toEqual(['a', 'c']);
    // Stepping now skips the hidden 'b' instead of no-oping forever.
    expect(siblingStep(ring, 'a', 1)).toBe('c');
  });

  it('always keeps the current technique so the ring can locate it', () => {
    expect(filterVisibleSiblings(sibs, 'b', new Set(['d'])).map((s) => s.id)).toEqual(['b', 'd']);
  });
});

// ─── SRS words + type name ───────────────────────────────────────────────────

describe('srsLabel / typeLabel: the facts line of the header, in words', () => {
  const now = '2026-09-25T10:00:00.000Z';
  const at = (next_review: string): Pick<SrsStateRow, 'next_review'> => ({ next_review });

  it('the status is the word; the rest says since when, or when next — never a raw ISO day', () => {
    expect(srsLabel('new', undefined, now)).toEqual({ word: 'New', detail: 'not studied yet' });
    expect(srsLabel('due', at('2026-07-01T08:00:00.000Z'), now)).toEqual({
      word: 'Due',
      detail: 'since 1 Jul',
    });
    expect(srsLabel('due', at('2026-09-25T08:00:00.000Z'), now)).toEqual({
      word: 'Due',
      detail: 'today',
    });
    // Another year is said.
    expect(srsLabel('due', at('2025-12-30T08:00:00.000Z'), now).detail).toBe('since 30 Dec 2025');
    expect(srsLabel('mastered', at('2026-09-26T08:00:00.000Z'), now)).toEqual({
      word: 'Mastered',
      detail: 'next review tomorrow',
    });
    for (const status of ['learning', 'reviewing', 'mastered'] as const) {
      expect(srsLabel(status, at('2026-10-05T08:00:00.000Z'), now).detail, status).toMatch(
        /^next review /,
      );
      expect(srsLabel(status, at('2026-10-05T08:00:00.000Z'), now).detail).not.toMatch(
        /\d{4}-\d{2}-\d{2}/,
      );
    }
  });

  it('typeLabel: the kind of move as a word, with the legacy " · gi"; no type is the app-wide default', () => {
    expect(typeLabel({ type: 'submission', gi_only: 1 })).toBe('Submission · gi');
    expect(typeLabel({ type: null, gi_only: 0 })).toBe('Transition');
  });
});

// ─── Concepts (Why tab) ──────────────────────────────────────────────────────

describe('concept grouping', () => {
  const rows = [
    concept({ id: 'u1', name: 'Zeta fundamental', layer: 1, universal: 1 }),
    concept({ id: 's2', name: 'Beta', layer: 4 }),
    concept({ id: 's1', name: 'Alpha', layer: 4 }),
    concept({ id: 's0', name: 'Deep', layer: 2, description: '\n  First line.\nSecond.' }),
  ];

  it('splits universal fundamentals and sorts by (layer, name)', () => {
    const { specific, universal } = groupConcepts(rows);
    expect(specific.map((c) => c.id)).toEqual(['s0', 's1', 's2']);
    expect(universal.map((c) => c.id)).toEqual(['u1']);
  });

  it('conceptSummary takes the first non-empty description line', () => {
    expect(conceptSummary('\n  First line.\nSecond.')).toBe('First line.');
    expect(conceptSummary('')).toBe('');
  });

  it('a layer is its name, for all twelve; a hue would read as a kind of move (SPEC §8)', () => {
    expect(layerName(1)).toBe('Axiom');
    expect(layerName(12)).toBe('Long Game');
    expect(layerName(13)).toBe('Layer 13');
    // No colour of its own anywhere on the page: technique.css holds no hex.
    expect(read('src/app/screens/technique/technique.css')).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});

// ─── Flow model ──────────────────────────────────────────────────────────────

describe('buildFlowModel', () => {
  const parent = pos({ id: 'half_guard_bottom', name: 'Half Guard Bottom', type: 'bottom' });
  const slx = pos({ id: 'single_leg_x', name: 'Single Leg X', type: 'guard' });
  const positionsById = new Map([
    [parent.id, parent],
    [slx.id, slx],
  ]);
  const self = tech({
    id: 'entry_to_slx',
    position_id: parent.id,
    name: 'Entry to SLX',
    leads_to: 'Single Leg X', // raw NAME — must resolve via sanitizeId
    priority: 1,
  });
  const siblings = [
    self,
    tech({
      id: 'kimura_trap',
      position_id: parent.id,
      name: 'Kimura Trap',
      priority: 2,
      trigger: 'opponent posts arm',
    }),
    tech({ id: 'no_priority', position_id: parent.id, name: 'Aaa No Priority' }),
  ];

  it('resolves leads_to names to known positions via sanitizeId', () => {
    const model = buildFlowModel(self, parent, siblings, positionsById);
    expect(model.parent).toEqual({ id: parent.id, name: parent.name, type: 'bottom' });
    expect(model.leadsTo).toEqual({ id: 'single_leg_x', name: 'Single Leg X', type: 'guard' });
  });

  it('keeps raw names for implicit (unknown) leads_to targets', () => {
    const wild = tech({
      id: 'x',
      position_id: parent.id,
      name: 'X',
      leads_to: 'Back Control',
    });
    const model = buildFlowModel(wild, parent, [], positionsById);
    expect(model.leadsTo).toEqual({ id: 'back_control', name: 'Back Control', type: null });
  });

  it('siblings exclude self and sort by priority (nulls last)', () => {
    const model = buildFlowModel(self, parent, siblings, positionsById);
    expect(model.siblings.map((s) => s.id)).toEqual(['kimura_trap', 'no_priority']);
    expect(model.siblings[0]?.trigger).toBe('opponent posts arm');
  });

  it('equal-priority siblings keep the sort_order tiebreak (shared comparator, fix 6)', () => {
    // Regression: the Flow tab's inline comparator dropped sort_order and
    // alphabetized equal-priority attacks while the swipe ring did not.
    const sibs = [
      self,
      tech({
        id: 'alpha_late',
        position_id: parent.id,
        name: 'Aaa Alphabetically First',
        priority: 2,
        sort_order: 9,
      }),
      tech({
        id: 'zeta_early',
        position_id: parent.id,
        name: 'Zzz Alphabetically Last',
        priority: 2,
        sort_order: 1,
      }),
    ];
    const model = buildFlowModel(self, parent, sibs, positionsById);
    expect(model.siblings.map((s) => s.id)).toEqual(['zeta_early', 'alpha_late']);
  });

  it('omits leadsTo when the technique leads nowhere', () => {
    const dead = tech({ id: 'd', position_id: parent.id, name: 'D' });
    expect(buildFlowModel(dead, parent, [], positionsById).leadsTo).toBeNull();
  });
});

// ─── Self-test grading feedback (§7 advances semantics) ─────────────────────

describe('reviewFeedback / GRADE_LABELS', () => {
  it('has one label per SM-2 quality 0-5', () => {
    expect(GRADE_LABELS).toHaveLength(6);
  });

  it('advances=0 keeps the mandated wording', () => {
    expect(reviewFeedback(4, false, '2026-07-12T10:00:00.000Z', NOW)).toBe(
      'Logged. Next review unchanged: already reviewed today',
    );
  });

  it("dates are the device's local day, not the UTC date (east of UTC late at night)", () => {
    const before = process.env.TZ;
    process.env.TZ = 'Europe/Paris';
    try {
      // 22:30Z on 12 August is 00:30 on the 13th in Paris.
      expect(reviewFeedback(5, true, '2026-08-12T22:30:00.000Z', NOW)).toBe(
        'Graded 5/5 — next review 13 Aug',
      );
      expect(srsLabel('due', { next_review: '2026-06-30T23:30:00.000Z' }, NOW).detail).toBe(
        'since 1 Jul',
      );
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  it('advanced reviews say when the next one is, in words — never a raw ISO day', () => {
    const now = '2026-07-09T10:00:00.000Z';
    expect(reviewFeedback(5, true, '2026-07-12T10:00:00.000Z', now)).toBe(
      'Graded 5/5 — next review in 3 days',
    );
    expect(reviewFeedback(1, true, '2026-07-10T10:00:00.000Z', now)).toBe(
      'Graded 1/5 — next review tomorrow',
    );
    expect(reviewFeedback(3, true, null, now)).toBe('Graded 3/5');
  });
});

// ─── DecisionTree renderer (legacy-style fixtures) ────────────────────────────

// A half-guard section (## Underhook Reversal)
const HALF_GUARD_UNDERHOOK = [
  '- Climb to your side with the underhook and a far-side grip (pants)',
  '- Take underhook',
  '- Drive into them',
  '- **If no grip on the far leg:** drop the knee and run to the back',
  '- **Otherwise:** lift the near leg and come up on the open side',
].join('\n');

// A closed-guard section (## Prisoner Choke: standalone labels).
const CLOSED_GUARD_PRISONER = [
  '**Grip first:**',
  '- Cup the trapped arm at the elbow',
  '- Far-side hand reaches behind their neck',
  '- Post on a hand and turn your hip into their chest',
  '',
  '**Finishes from here:**',
  '- Collar choke',
  '- Wrist lock',
].join('\n');

// Lines with the Goes / No branch prefixes.
const STANDING_BRANCHES = [
  '- **No pressure:** step to the outside (lead foot first) and change levels. Shoot, then finish to the side',
  '- **Goes to sprawl:** switch to a front headlock. HIPS LOW, ELBOWS TIGHT',
].join('\n');

// A branch with an indented follow-up bullet nested under
// it — exercises DecisionBlock.children rendering.
const NESTED_BRANCH = [
  '- **If no grip on the far leg:** drop the knee and run to the back',
  '  - Take underhook',
].join('\n');

describe('DecisionTree renderer', () => {
  it('renders the steps as a numbered timeline and the branches as a fork of condition chips', () => {
    const html = renderToStaticMarkup(<DecisionTree notesMd={HALF_GUARD_UNDERHOOK} />);
    // Three numbered steps on the rail, in source order.
    expect(html).toContain('<ol class="t-steps t-steps--timeline">');
    expect(count(html, '<li class="t-step">')).toBe(3);
    expect(html).toContain('<span class="t-step__num">3</span>');
    expect(html).toContain('Drive into them');
    // The two branches fork off it: the condition chip (its colon dropped), the answer under it.
    expect(html).toContain(
      '<ul class="t-fork"><li class="t-branch"><span class="t-branch__condition">If no grip on the far leg</span>',
    );
    expect(html).toContain(
      '<div class="t-branch__answer"><div class="t-branch__response">drop the knee and run to the back</div>',
    );
    // "Otherwise" is the default path: the neutral chip.
    expect(html).toContain(
      '<li class="t-branch t-branch--neutral"><span class="t-branch__condition">Otherwise</span>',
    );
  });

  it('renders standalone **Label:** lines as section titles; the numbers restart under each', () => {
    const html = renderToStaticMarkup(<DecisionTree notesMd={CLOSED_GUARD_PRISONER} />);
    expect(html).toContain(
      '<div class="k-section-label t-tree-label">Grip first<span class="t-section__count"><span aria-hidden="true"> · </span>3 steps</span></div>',
    );
    expect(html).toContain('Finishes from here');
    // "Wrist lock" is the second step of the second section.
    expect(html).toMatch(
      /<span class="t-step__num">2<\/span><div class="t-step__body"><div class="t-step__text">Wrist lock/,
    );
  });

  it('detects the extended legacy BRANCH_RE prefixes (Goes / No)', () => {
    const html = renderToStaticMarkup(<DecisionTree notesMd={STANDING_BRANCHES} />);
    expect(html.match(/t-branch__condition/g)).toHaveLength(2);
    expect(html).toContain('<span class="t-branch__condition">Goes to sprawl</span>');
  });

  it('nests indented bullets under their decision branch, inside its answer', () => {
    const html = renderToStaticMarkup(<DecisionTree notesMd={NESTED_BRANCH} />);
    expect(html).toContain(
      '<div class="t-branch__children"><div class="t-bullet" data-depth="0">Take underhook</div></div>',
    );
  });

  it('skips --- rules and *Added from* provenance lines; renders subheads', () => {
    const md = '### Setup\n---\n*Added from inbox 2025-01-01*\n- Step one';
    const html = renderToStaticMarkup(<DecisionTree notesMd={md} />);
    expect(html).toContain('t-subhead');
    expect(html).toContain('Setup');
    expect(html).not.toContain('Added from');
  });

  it('shows the empty-notes message', () => {
    expect(renderToStaticMarkup(<DecisionTree notesMd="" />)).toContain('No notes yet.');
  });
});

describe('notes timeline (SPEC §7 Steps, §8): category discs, details, sections, arrows', () => {
  it("the tone is a data attribute on .t-notes (the discs' colour), absent without one", () => {
    expect(renderToStaticMarkup(<DecisionTree notesMd="- a" tone="sweep" />)).toContain(
      '<div class="t-notes" data-tone="sweep">',
    );
    expect(renderToStaticMarkup(<DecisionTree notesMd="- a" />)).toContain('<div class="t-notes">');
  });

  it('a step keeps its deeper bullets as details under it, indented from the step', () => {
    const md = ['- Seatbelt grip', '  - Leaning in: grip the far hip', '    - deeper'].join('\n');
    const html = renderToStaticMarkup(<DecisionTree notesMd={md} />);
    expect(count(html, '<li class="t-step">')).toBe(1);
    expect(html).toContain(
      '<ul class="t-details"><li class="t-bullet" data-depth="0">Leaning in: grip the far hip</li><li class="t-bullet" data-depth="1">deeper</li></ul>',
    );
  });

  it('a run of steps after a fork goes on with its numbers (<ol start>)', () => {
    const md = ['- one', '- **If he posts:** frame', '- two'].join('\n');
    const html = renderToStaticMarkup(<DecisionTree notesMd={md} />);
    expect(html).toContain('<ol class="t-steps t-steps--timeline" start="2">');
    expect(html).toContain('<span class="t-step__num">2</span>');
  });

  it('subheads count their steps ("· 1 step", "· 2 steps"); the numbers restart per section', () => {
    const md = '### Setup\n- Knee in\n\n### Finish\n- Come up\n- Take the back';
    const html = renderToStaticMarkup(<DecisionTree notesMd={md} />);
    expect(html).toContain(
      '<h3 class="k-section-label t-subhead">Setup<span class="t-section__count"><span aria-hidden="true"> · </span>1 step</span></h3>',
    );
    expect(html).toContain('2 steps</span></h3>');
    expect(count(html, '<span class="t-step__num">1</span>')).toBe(2);
  });

  it('a condition label wears the amber chip of a branch; any other label stays the kit title', () => {
    const md = ['**If he lifts:**', '- Hop on the free leg', '', '**Grips:**', '- Collar'].join(
      '\n',
    );
    const html = renderToStaticMarkup(<DecisionTree notesMd={md} />);
    expect(html).toContain(
      '<div class="t-tree-label t-tree-label--condition"><span class="t-branch__condition">If he lifts</span>',
    );
    expect(html).toContain('<div class="k-section-label t-tree-label">Grips<span');
  });

  it('notes to read (numbered={false}): category dots, no numbers, no rail, no counts', () => {
    const md = '### Setup\n- Knee in\n- Come up';
    const html = renderToStaticMarkup(<DecisionTree notesMd={md} numbered={false} />);
    expect(html).toContain(
      '<ul class="t-steps"><li class="t-step"><span class="t-step__dot" aria-hidden="true"></span>',
    );
    expect(html).not.toContain('t-step__num');
    expect(html).not.toContain('t-steps--timeline');
    expect(html).not.toContain('t-section__count');
  });

  it('arrows ("→", "->", "=>") are a quiet glyph, display only; code stays as typed', () => {
    const md = '- thigh pressure -> lift => trip → finish `a->b`';
    const html = renderToStaticMarkup(<DecisionTree notesMd={md} />);
    expect(count(html, '<span class="t-arrow">→</span>')).toBe(3);
    expect(html).toContain('<code>a-&gt;b</code>');
  });

  it('a paragraph, or a deeper bullet with no step above it, is a note: never numbered', () => {
    const md = ['Goal: take the back', '', '  - a loose detail', '- the first step'].join('\n');
    const html = renderToStaticMarkup(<DecisionTree notesMd={md} />);
    expect(html).toContain('<p class="t-para">Goal: take the back</p>');
    expect(html).toContain('<div class="t-bullet" data-depth="1">a loose detail</div>');
    expect(count(html, '<li class="t-step">')).toBe(1);
    expect(html).toContain('<span class="t-step__num">1</span>');
  });

  it('every list holds only <li> children (axe list / listitem)', () => {
    const md = [
      CLOSED_GUARD_PRISONER,
      '',
      HALF_GUARD_UNDERHOOK,
      '- **No pressure:** step out',
    ].join('\n');
    const html = renderToStaticMarkup(<DecisionTree notesMd={md} />);
    for (const list of html.match(/<(?:ol|ul)\b[^>]*>(.*?)<\/(?:ol|ul)>/g) ?? []) {
      const inner = list.replace(/^<(?:ol|ul)\b[^>]*>/, '');
      expect(inner.startsWith('<li'), list).toBe(true);
    }
  });

  it("the hosts paint the card's category: Steps tab (detail), review back, editor preview", () => {
    expect(read('src/app/screens/technique/TechniqueDetail.tsx')).toMatch(
      /<StepsTab[^>]*\btone=\{notesTone\(technique\)\}/,
    );
    expect(read('src/app/screens/review/ReviewCard.tsx')).toContain(
      '<DecisionTree notesMd={technique.notes_md} tone={notesTone(technique)} />',
    );
    const editor = read('src/app/screens/library/TechniqueEditor.tsx');
    expect(editor).toContain('tone={notesTone({ type: editorTypeValue({ reviewCard, type }) })}');
    expect(editor).toContain('numbered={reviewCard}');
  });
});

// ─── Why / Flow tab markup ───────────────────────────────────────────────────

describe('WhyTab markup', () => {
  it('groups specific cards and collapses fundamentals', () => {
    const html = renderToStaticMarkup(
      <WhyTab
        concepts={[
          concept({ id: 'frames', name: 'Frames', layer: 3, description: 'Bones beat muscles.' }),
          concept({ id: 'base', name: 'Base', layer: 1, universal: 1 }),
          concept({ id: 'posture', name: 'Posture', layer: 1, universal: 1 }),
        ]}
        onNavigate={() => undefined}
      />,
    );
    expect(html).toContain('Frames');
    expect(html).toContain('Bones beat muscles.');
    // The layer in words, on the kit's neutral badge (it used to be a hover title).
    expect(html).toContain('<span class="k-badge k-badge--neutral k-badge--sm">Physics</span>');
    // A tap opens the map: the row's chevron shows it, and a screen reader hears it (3.13).
    expect(html).toMatch(/Physics<\/span><svg[^>]*class="[^"]*t-concept__go/);
    expect(html).toContain('<span class="k-visually-hidden">. See on the map</span>');
    // Folded: the kit Disclosure says how many, and names none until it opens.
    expect(html).toMatch(/<button[^>]*class="k-disc__head"[^>]*aria-expanded="false"/);
    expect(html).toMatch(/Fundamentals<\/span>.*>2</);
    expect(html).not.toContain('Posture');
  });

  it('renders the empty state', () => {
    expect(renderToStaticMarkup(<WhyTab concepts={[]} onNavigate={() => undefined} />)).toContain(
      'No concepts mapped.',
    );
  });
});

describe('FlowTab markup', () => {
  it('draws one line — from, here, leads to — then the prioritized siblings with their triggers', () => {
    const parent = pos({ id: 'half_guard_bottom', name: 'Half Guard Bottom', type: 'bottom' });
    const slx = pos({ id: 'single_leg_x', name: 'Single Leg X', type: 'guard' });
    const self = tech({
      id: 'entry_to_slx',
      position_id: parent.id,
      name: 'Entry to SLX',
      leads_to: 'Single Leg X',
      priority: 1,
    });
    const model = buildFlowModel(
      self,
      parent,
      [
        self,
        tech({
          id: 'kimura_trap',
          position_id: parent.id,
          name: 'Kimura Trap',
          priority: 1,
          trigger: 'opponent posts arm',
        }),
      ],
      new Map([
        [parent.id, parent],
        [slx.id, slx],
      ]),
    );
    const html = renderToStaticMarkup(<FlowTab model={model} onNavigate={() => undefined} />);
    // The chain is said once, as the map draws it: three stops, in order.
    const line = /<ol class="t-line"[^>]*>([\s\S]*?)<\/ol>/.exec(html)?.[1] ?? '';
    expect(html).toContain('aria-label="The line of this technique"');
    const at = ['From', 'Half Guard Bottom', 'Entry to SLX', 'Leads to', 'Single Leg X'].map((w) =>
      line.indexOf(w),
    );
    expect(at.every((index) => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(count(line, '<li')).toBe(3);
    // Both positions are a tap away; where you are is not a button.
    expect(count(line, '<button')).toBe(2);
    expect(line).toMatch(/aria-current="step"><span class="k-catav[\s\S]*Entry to SLX/);
    expect(html).toContain('Also from Half Guard Bottom');
    expect(html).toContain('Kimura Trap');
    expect(html).toContain('When opponent posts arm');
    expect(html).toContain('A-game');
  });

  it('a technique that leads nowhere says so at the end of its line', () => {
    const parent = pos({ id: 'half_guard_bottom', name: 'Half Guard Bottom', type: 'bottom' });
    const self = tech({ id: 'self', position_id: parent.id, name: 'Self', leads_to: null });
    const model = buildFlowModel(self, parent, [self], new Map([[parent.id, parent]]));
    const html = renderToStaticMarkup(<FlowTab model={model} onNavigate={() => undefined} />);
    expect(html).toContain('Leads to no position yet');
    expect(html).toContain('t-line__end');
  });
});

// ─── Phase 3 §3.5: self-test (S-1..S-3), priority Badge (S-5), styles (S-4) ──

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

/** Reduced motion: the kit's Reveal / GradeRow render their final state. */
const still = (node: ReactNode): string =>
  renderToStaticMarkup(<MotionConfig reducedMotion="always">{node}</MotionConfig>);

/** A half-guard section (## Underhook Reversal): five blocks. */
const STEPS_BLOCKS = parseDecisionTree(HALF_GUARD_UNDERHOOK).blocks;
/** Its veil units: three steps and two branch answers (the conditions stay in the clear). */
const UNITS = layoutNotes(STEPS_BLOCKS).units;
const ALL_REVEALED: ReadonlySet<number> = new Set(Array.from({ length: UNITS }, (_, i) => i));

function stepsView(partial: Partial<StepsTabViewProps> = {}): string {
  const noop = (): void => undefined;
  return still(
    <StepsTabView
      blocks={STEPS_BLOCKS}
      trigger={null}
      cue="Knee in, then the underhook"
      testing
      revealed={new Set()}
      saving={false}
      srs={undefined}
      nowIso={NOW}
      autoFocus={false}
      onToggleTest={noop}
      onReveal={noop}
      onGrade={noop}
      {...partial}
    />,
  );
}

const count = (html: string, needle: string): number => html.split(needle).length - 1;

describe('StepsTab self-test markup (§3.5 S-1..S-3)', () => {
  it('the fixture has several units to recall (a real multi-step self-test)', () => {
    expect(STEPS_BLOCKS.length).toBe(5);
    expect(UNITS).toBe(5);
  });

  it('S-1: testing veils each step and each branch answer with a compact kit Reveal, named by what the reader sees', () => {
    const html = stepsView();
    expect(count(html, 'class="k-reveal__veil"')).toBe(UNITS);
    expect(html).toContain('aria-label="Reveal step 1"');
    expect(html).toContain('aria-label="Reveal step 3"');
    expect(html).toContain('aria-label="Reveal answer: If no grip on the far leg"');
    expect(html).toContain('aria-label="Reveal answer: Otherwise"');
    expect(html).not.toContain('aria-label="Reveal step 4"');
    expect(count(html, 'k-reveal--compact')).toBe(UNITS);
    expect(html).toContain('t-reveal');
    // The kit mask (content kept for layout, aria-hidden + inert), not the old veil.
    expect(html).toContain('k-reveal__content--masked');
    expect(html).not.toContain('t-veil');
    expect(html).not.toContain('tap to reveal');
  });

  it('S-1: a revealed block drops its veil; the others keep theirs', () => {
    const html = stepsView({ revealed: new Set([0]) });
    expect(count(html, 'class="k-reveal__veil"')).toBe(UNITS - 1);
    expect(html).not.toContain('aria-label="Reveal step 1"');
    expect(html).toContain('aria-label="Reveal step 2"');
    expect(html).toContain('k-reveal--shown');
  });

  it('S-2: the cue is the header’s, above the tabs; only a test without notes says its own (3.2)', () => {
    expect(stepsView()).not.toContain('k-cue');
    expect(stepsView({ testing: false })).not.toContain('k-cue');
    expect(stepsView({ blocks: [] })).toContain('Knee in, then the underhook');
  });

  it('S-3: no grade row until every block is revealed', () => {
    expect(stepsView()).not.toContain('k-graderow');
    const almost = new Set([...ALL_REVEALED].slice(1));
    expect(stepsView({ revealed: almost })).not.toContain('k-graderow');
  });

  it('S-3: all revealed → the kit GradeRow "Rate your recall" in a role=none card', () => {
    const html = stepsView({ revealed: ALL_REVEALED });
    expect(SELF_TEST_GRADE_LABEL).toBe('Rate your recall');
    expect(html).toContain('role="group" aria-label="Rate your recall"');
    expect(html).toContain('<div class="t-rate" role="none">');
    expect(html).toContain('How well did you know this?');
    expect(count(html, 'class="k-graderow__btn ')).toBe(6);
    // Only the GradeRow is a group now — the old hand-rolled row is gone.
    expect(count(html, 'role="group"')).toBe(1);
    expect(html).not.toContain('t-rate__btn');
  });

  it('S-3: every grade carries a labelled interval preview (new card: → 1 d / → 1 d / … )', () => {
    const html = stepsView({ revealed: ALL_REVEALED });
    // A new card: q 0–5 all schedule 1 d (SM-2 reps 0), each slot titled as a preview.
    expect(count(html, 'class="k-graderow__hint" title="Preview: → 1 d" aria-hidden="true"')).toBe(
      6,
    );
    // Follow-up B6: captioned once and said per button, not only in a title.
    expect(
      count(html, '<p class="k-graderow__note">Preview: next review if you pick that grade</p>'),
    ).toBe(1);
    expect(count(html, 'hidden="">Preview: next review in 1 day</span>')).toBe(6);
    expect(count(html, 'aria-describedby="')).toBe(6);
    // Button 4 keeps the smoke-pinned accessible text shape "4Good→ 1 d".
    expect(html).toMatch(
      /data-q="4"[^>]*><span class="k-graderow__num">4<\/span><span class="k-graderow__label">Good<\/span>/,
    );
  });

  it('S-3: a card already graded today previews "logged only" (canAdvanceSrs mirror)', () => {
    const srs: SrsStateRow = {
      technique_id: 't',
      ease_factor: 2.5,
      interval_days: 3,
      repetitions: 2,
      next_review: '2026-07-11T10:00:00.000Z',
      last_review: '2026-07-08T09:00:00.000Z',
      seed_ease_factor: 2.5,
      seed_interval_days: 0,
      seed_repetitions: 0,
      seed_next_review: null,
      seed_last_review: null,
      updated_at: NOW,
    };
    const html = stepsView({ revealed: ALL_REVEALED, srs });
    expect(count(html, '>Preview: logged only, reviewed today</span>')).toBe(6);
    expect(html).toContain('Already reviewed today: logged only, next review unchanged');
    expect(html).not.toContain('→ ');
  });

  it('S-3: saving disables all six grades', () => {
    const html = stepsView({ revealed: ALL_REVEALED, saving: true });
    expect(count(html, 'disabled=""')).toBe(6);
  });

  it('not testing: plain notes, no veil, no grade row, "Test yourself" is secondary', () => {
    const html = stepsView({ testing: false, revealed: ALL_REVEALED });
    expect(html).not.toContain('k-reveal');
    expect(html).not.toContain('k-graderow');
    expect(html).toContain('Test yourself');
    expect(html).toContain('k-btn--secondary');
    expect(html).toContain('Drive into them');
  });

  it('no notes, not testing → the empty message, no self-test button, no grade row', () => {
    const html = stepsView({ blocks: [], testing: false });
    expect(html).toContain('No notes yet.');
    expect(html).not.toContain('Test yourself');
    expect(html).not.toContain('k-graderow');
    expect(html).not.toContain('t-selftest-cue');
  });

  it('S-1 / S-3 source: the tab vibrates nothing itself (veil + GradeRow own haptics)', () => {
    const src = read('src/app/screens/technique/StepsTab.tsx');
    expect(src).not.toMatch(/\bhaptic\(/);
    expect(src).not.toMatch(/from '..\/..\/pwa\/haptics'/);
    // Every grade goes through recordReview, behind the §5 isQuality guard.
    expect(src).toMatch(/if \(!isQuality\(quality\)\) return;/);
    expect(src).toMatch(/await recordReview\(techniqueId, quality\)/);
  });

  it('TechniqueDetail passes the srs row to the Steps tab (the preview input)', () => {
    expect(read('src/app/screens/technique/TechniqueDetail.tsx')).toMatch(
      /<StepsTab[^>]*\bsrs=\{srs\}/,
    );
  });
});

// ─── Follow-up A2: Rehearse → the technique IN its self-test ─────────────────

describe('self-test deep link: every block veiled on arrival (follow-up A2, plan §2 P1)', () => {
  const position = pos({ id: 'half_guard', name: 'Half Guard' });
  const technique = tech({
    id: 'underhook_reversal',
    position_id: 'half_guard',
    name: 'Underhook Reversal',
    cue: 'Knee in, then the underhook',
    notes_md: HALF_GUARD_UNDERHOOK,
  });
  const detailView = (startSelfTest?: boolean): string =>
    still(
      <MemoryRouter>
        <TechniqueDetailView
          detail={{
            technique,
            position,
            srs: undefined,
            status: 'new',
            sortKey: '',
            concepts: [],
          }}
          siblings={[]}
          positionsById={new Map([[position.id, position]])}
          context="page"
          onNavigate={() => undefined}
          onEdit={() => undefined}
          startSelfTest={startSelfTest}
        />
      </MemoryRouter>,
    );

  it('startSelfTest: the Steps tab opens IN the self-test — every step and answer behind its veil', () => {
    const html = detailView(true);
    expect(count(html, 'class="k-reveal__veil"')).toBe(UNITS);
    expect(count(html, 'k-reveal__content--masked')).toBe(UNITS);
    expect(html).not.toContain('k-reveal--shown');
    expect(html).toContain('Stop test');
    expect(html).not.toContain('Test yourself');
    // Each step's text is only inside its (aria-hidden, inert) mask.
    const masked = html.match(/<div class="k-reveal__content k-reveal__content--masked"/g) ?? [];
    expect(masked).toHaveLength(UNITS);
    expect(html).not.toContain('k-graderow');
  });

  it('without it: the notes in the clear, the test offered, not started', () => {
    for (const html of [detailView(), detailView(false)]) {
      expect(html).not.toContain('k-reveal');
      expect(html).toContain('Test yourself');
      expect(html).toContain('Drive into them');
    }
  });

  // A recorded grade dropping the param (owner decision 2026-10-09) runs LIVE
  // in tests/technique-selftest-url.test.tsx.
  it('source: the route reads ?test=1 once and keys the detail on it; leaving Steps consumes it', () => {
    const screen = read('src/app/screens/technique/TechniqueScreen.tsx');
    expect(screen).toContain('const selfTest = isSelfTestSearch(location.search);');
    expect(screen).toContain('startSelfTest={selfTest}');
    expect(screen).toContain('key={selfTest ? `${techniqueId}?test` : techniqueId}');
    const detail = read('src/app/screens/technique/TechniqueDetail.tsx');
    expect(detail).toContain("useState<TechniqueTab>(startSelfTest ? 'steps' : initialTab)");
    expect(detail).toMatch(/setTab\(next\);\s*setSelfTestPending\(false\);/);
    expect(detail).toMatch(/<StepsTab[^>]*\bstartTesting=\{selfTestPending\}/);
    expect(read('src/app/screens/technique/StepsTab.tsx')).toContain(
      'const [testing, setTesting] = useState(startTesting);',
    );
  });
});

// ─── Plan-audit round 3: a technique with no notes still grades ─────────────

describe('self-test with no notes: the rehearse → grade loop never dead-ends (plan-audit round 3, SPEC §7)', () => {
  const TRIGGER = 'Stalled in the grip fight and the clock is running down';
  const CUE = 'Break their grips, then pull guard';

  it('testing with no blocks → the prompt (trigger + cue) and the kit GradeRow at once, nothing to veil', () => {
    const html = stepsView({ blocks: [], trigger: TRIGGER, cue: CUE });
    expect(html).toContain(NO_NOTES_SELF_TEST);
    expect(html).toMatch(
      /<span class="k-when__tag">When<\/span> <span class="k-when__text">Stalled in the grip fight/,
    );
    expect(html).toMatch(/<p class="k-cue">[\s\S]*Break their grips/);
    // The same rating block as a fully revealed test: "Rate your recall", six grades, previews.
    expect(html).toContain('<div class="t-rate" role="none">');
    expect(html).toContain('role="group" aria-label="Rate your recall"');
    expect(count(html, 'class="k-graderow__btn ')).toBe(6);
    expect(count(html, 'title="Preview: → 1 d"')).toBe(6);
    // Nothing to veil, no toggle: the grade row IS the test.
    expect(html).not.toContain('k-reveal');
    expect(html).not.toContain('Test yourself');
    expect(html).not.toContain('Stop test');
    expect(html).not.toContain('No notes yet.');
  });

  it('a blank trigger / cue adds no empty prompt line; the grade row still shows', () => {
    const html = stepsView({ blocks: [], trigger: '  ', cue: '' });
    expect(html).toContain(NO_NOTES_SELF_TEST);
    expect(html).not.toContain('k-when');
    expect(html).not.toContain('k-cue');
    expect(html).toContain('role="group" aria-label="Rate your recall"');
  });

  it('saving disables all six grades (one write in flight)', () => {
    const html = stepsView({ blocks: [], saving: true });
    expect(count(html, 'disabled=""')).toBe(6);
  });

  const position = pos({ id: 'standing', name: 'Standing' });
  const technique = tech({
    id: 'guard_pull',
    position_id: 'standing',
    name: 'Guard Pull',
    priority: 1,
    trigger: TRIGGER,
    cue: CUE,
    notes_md: '',
  });
  const detailView = (startSelfTest: boolean): string =>
    still(
      <MemoryRouter>
        <TechniqueDetailView
          detail={{ technique, position, srs: undefined, status: 'new', sortKey: '', concepts: [] }}
          siblings={[]}
          positionsById={new Map([[position.id, position]])}
          context="page"
          onNavigate={() => undefined}
          onEdit={() => undefined}
          startSelfTest={startSelfTest}
        />
      </MemoryRouter>,
    );

  it('with notes, a test shows the cue once: the header’s (3.2)', () => {
    const html = still(
      <MemoryRouter>
        <TechniqueDetailView
          detail={{
            technique: { ...technique, notes_md: '- Snap down\n- Sit and hook' },
            position,
            srs: undefined,
            status: 'new',
            sortKey: '',
            concepts: [],
          }}
          siblings={[]}
          positionsById={new Map([[position.id, position]])}
          context="page"
          onNavigate={() => undefined}
          onEdit={() => undefined}
          startSelfTest
        />
      </MemoryRouter>,
    );
    expect(html).toContain('Stop test');
    expect(count(html, CUE)).toBe(1);
  });

  it('"Grade what you recalled" (?test=1) on a notes-less technique lands on a gradable self-test, previews stamped at mount', () => {
    const html = detailView(true);
    expect(html).toContain(NO_NOTES_SELF_TEST);
    expect(html).toContain('role="group" aria-label="Rate your recall"');
    // A new card: the preview's instant is stamped at mount, so every grade reads → 1 d.
    expect(count(html, 'title="Preview: → 1 d"')).toBe(6);
    expect(html).not.toContain('No notes yet.');
  });

  it('the plain route keeps "No notes yet." and offers no grade', () => {
    const html = detailView(false);
    expect(html).toContain('No notes yet.');
    expect(html).not.toContain('k-graderow');
    expect(html).not.toContain(NO_NOTES_SELF_TEST);
  });

  it('LIVE: a grade writes through the same recordReview path, then the test ends', async () => {
    const dom = installFakeDom();
    vi.stubGlobal('navigator', { vibrate: () => true });
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    review.calls.length = 0;
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      await act(async () => {
        root.render(
          <MotionConfig reducedMotion="always">
            <StepsTab
              techniqueId="guard_pull"
              notesMd=""
              trigger={TRIGGER}
              cue={CUE}
              srs={undefined}
              startTesting
            />
          </MotionConfig>,
        );
      });
      const good = [...container.walk()].find((el) => el.getAttribute('data-q') === '4');
      if (good === undefined) throw new Error('no grade 4 button');
      await act(async () => {
        (reactProps(good).onClick as () => void)();
      });
      expect(review.calls).toEqual([{ techniqueId: 'guard_pull', quality: 4 }]);
      // The grade was recorded: the test closes, as it does after a revealed test.
      expect(container.byClass('k-graderow')).toBeNull();
      expect(container.textContent).toContain('No notes yet.');
      await act(async () => {
        root.unmount();
      });
    } finally {
      info.mockRestore();
      vi.unstubAllGlobals();
      dom.uninstall();
    }
  });

  it('LIVE: a grade the repo refuses (no longer a review card) ends the test with a neutral notice, not an error', async () => {
    const dom = installFakeDom();
    vi.stubGlobal('navigator', { vibrate: () => true });
    const toasts: [string, ToastOptions][] = [];
    registerToastListener((message, options) => toasts.push([message, options]));
    review.calls.length = 0;
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      await act(async () => {
        root.render(
          <MotionConfig reducedMotion="always">
            <StepsTab
              techniqueId="now_a_reference_page"
              notesMd=""
              trigger={TRIGGER}
              cue={CUE}
              srs={undefined}
              startTesting
            />
          </MotionConfig>,
        );
      });
      const good = [...container.walk()].find((el) => el.getAttribute('data-q') === '4');
      if (good === undefined) throw new Error('no grade 4 button');
      await act(async () => {
        (reactProps(good).onClick as () => void)();
      });
      expect(review.calls).toEqual([{ techniqueId: 'now_a_reference_page', quality: 4 }]);
      // Nothing to retry: the test closes, and the notice is not an error.
      expect(toasts).toEqual([[NOT_GRADED_NOTICE, {}]]);
      expect(container.byClass('k-graderow')).toBeNull();
      await act(async () => {
        root.unmount();
      });
    } finally {
      registerToastListener(null);
      vi.unstubAllGlobals();
      dom.uninstall();
    }
  });

  it('source: the preview instant is stamped at mount for a test started at mount', () => {
    expect(read('src/app/screens/technique/StepsTab.tsx')).toContain(
      "useState(() => (startTesting ? new Date().toISOString() : ''))",
    );
    expect(read('src/app/screens/technique/TechniqueDetail.tsx')).toMatch(
      /<StepsTab[^>]*\btrigger=\{technique\.trigger\}/,
    );
  });

  it.skipIf(!existsSync(SEED_PATH))(
    'the real deck: every live technique opened in its self-test reaches a grade row',
    () => {
      const seed = JSON.parse(readFileSync(SEED_PATH, 'utf8')) as { techniques: TechniqueRow[] };
      const live = seed.techniques.filter((t) => t.deleted_at === null);
      let empty = 0;
      for (const t of live) {
        const blocks = parseDecisionTree(t.notes_md).blocks;
        if (blocks.length === 0) empty += 1;
        const { units } = layoutNotes(blocks);
        const html = stepsView({
          blocks,
          trigger: t.trigger,
          cue: t.cue,
          revealed: new Set(Array.from({ length: units }, (_, i) => i)),
        });
        expect(html, t.id).toContain('role="group" aria-label="Rate your recall"');
      }
      // guard_pull and ankle_pick carry no notes on the migrated deck.
      expect(empty).toBeGreaterThan(0);
    },
  );
});

// ─── Item 3: a reference page is read, never graded (SPEC §3, §7) ───────────

describe('reference page: notes in the clear, no SRS, no self-test, no grade (item 3)', () => {
  const position = pos({ id: 'competition', name: 'Competition & Progression' });
  const page = tech({
    id: 'belt_progression_reference',
    position_id: 'competition',
    name: 'Belt Progression Reference',
    type: REFERENCE_TYPE,
    notes_md: HALF_GUARD_UNDERHOOK,
  });
  const srs: SrsStateRow = {
    technique_id: page.id,
    ease_factor: 2.5,
    interval_days: 1,
    repetitions: 1,
    next_review: '2026-07-01T10:00:00.000Z',
    last_review: '2026-06-30T10:00:00.000Z',
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: NOW,
  };
  const detailView = (startSelfTest: boolean, technique: TechniqueRow = page): string =>
    still(
      <MemoryRouter>
        <TechniqueDetailView
          detail={{ technique, position, srs, status: 'due', sortKey: '', concepts: [] }}
          siblings={[]}
          positionsById={new Map([[position.id, position]])}
          context="page"
          onNavigate={() => undefined}
          onEdit={() => undefined}
          startSelfTest={startSelfTest}
        />
      </MemoryRouter>,
    );

  it('the header: the neutral book bullet, "Not a review card", no mastery glyph, no SRS words', () => {
    const html = detailView(false);
    expect(REFERENCE_SRS_LABEL).toBe('Not a review card');
    expect(html).toContain(`<span class="t-srs">${REFERENCE_SRS_LABEL}</span>`);
    expect(html).toContain('lucide-book-open');
    expect(typeLabel(page)).toBe('Reference');
    expect(html).toContain(typeLabel(page));
    expect(html).not.toContain('k-mastery');
    expect(html).not.toContain('<strong>Due</strong>');
    // Nothing to rehearse either: no grade, no drill (SPEC §7 reference page).
    expect(html).not.toContain('Rehearse');
    // Control: the same row as a card shows its mastery and SRS words.
    const card = detailView(false, { ...page, type: null });
    expect(card).toContain('k-mastery--due');
    expect(card).toContain('<strong>Due</strong> since ');
    expect(card).toContain(`aria-label="Rehearse ${page.name}"`);
    expect(card).not.toContain(REFERENCE_SRS_LABEL);
  });

  it('the header: no priority badge and no "When" line on a page (card-only fields, like its Library row)', () => {
    // A card switched off keeps its fields for a switch back; the page shows neither.
    const former = { ...page, priority: 1, trigger: 'A foot comes over your thighs' };
    const html = detailView(false, former);
    expect(html).not.toContain('k-when');
    expect(html).not.toContain('A-game');
    expect(html).not.toContain(former.trigger);
    // Control: the same row as a card shows both.
    const card = detailView(false, { ...former, type: null });
    expect(card).toContain(`<span class="k-when__text">${former.trigger}</span>`);
    expect(card).toContain('A-game');
  });

  it('Copy link: the graph for a technique the map shows, the technique page for anything else', () => {
    const onMap = { ...page, type: 'sweep', in_gameplan: 1 as const };
    const mapPosition = { ...position, kind: 'position' as const };
    const origin = 'https://matmind.example';
    expect(shareLink(onMap, mapPosition, origin)).toBe(`${origin}/graph#${page.id}`);
    // A reference page, an off-game-plan row, a thematic position: no node, so its own page.
    for (const [technique, host] of [
      [{ ...onMap, type: REFERENCE_TYPE }, mapPosition],
      [{ ...onMap, in_gameplan: 0 as const }, mapPosition],
      [onMap, { ...mapPosition, kind: 'thematic' as const }],
    ] as const) {
      expect(shareLink(technique, host, origin)).toBe(`${origin}/technique/${page.id}`);
    }
    // The same rule as the map's own material (shared/graph.ts prepare).
    expect(buildElements([mapPosition], [onMap]).map((e) => e.data.id)).toContain(page.id);
    expect(
      buildElements([mapPosition], [{ ...onMap, type: REFERENCE_TYPE }]).map((e) => e.data.id),
    ).not.toContain(page.id);
    expect(read('src/app/screens/technique/TechniqueDetail.tsx')).toContain(
      'const url = shareLink(',
    );
  });

  it('the Steps tab: notes in the clear, no "Test yourself" — and `?test=1` changes nothing', () => {
    for (const html of [detailView(false), detailView(true)]) {
      expect(html).toContain('Drive into them');
      expect(html).not.toContain('k-reveal');
      expect(html).not.toContain('Test yourself');
      expect(html).not.toContain('Stop test');
      expect(html).not.toContain('k-graderow');
    }
  });

  it('StepsTabView gradeable={false}: whatever `testing` says, no veil, no toggle, no grade row', () => {
    for (const html of [
      stepsView({ gradeable: false }),
      stepsView({ gradeable: false, revealed: ALL_REVEALED }),
      stepsView({ gradeable: false, testing: false }),
    ]) {
      expect(html).not.toContain('k-reveal');
      expect(html).not.toContain('t-selftest-bar');
      expect(html).not.toContain('t-selftest-cue');
      expect(html).not.toContain('k-graderow');
      expect(html).toContain('Drive into them');
    }
    // No notes: the plain empty line, never the notes-less grade row.
    const empty = stepsView({ gradeable: false, blocks: [], trigger: 'When they turtle' });
    expect(empty).toContain('No notes yet.');
    expect(empty).not.toContain(NO_NOTES_SELF_TEST);
    expect(empty).not.toContain('k-graderow');
  });

  it('LIVE: a page that becomes a reference mid-test drops the grade row and never grades', async () => {
    const dom = installFakeDom();
    vi.stubGlobal('navigator', { vibrate: () => true });
    review.calls.length = 0;
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      const render = async (gradeable: boolean): Promise<void> => {
        await act(async () => {
          root.render(
            <MotionConfig reducedMotion="always">
              <StepsTab
                techniqueId={page.id}
                notesMd=""
                trigger={null}
                cue={null}
                srs={undefined}
                startTesting
                gradeable={gradeable}
              />
            </MotionConfig>,
          );
        });
      };
      // A reference page opened with ?test=1: nothing to grade.
      await render(false);
      expect(container.byClass('k-graderow')).toBeNull();
      expect(container.textContent).toContain('No notes yet.');
      await act(async () => {
        root.unmount();
      });
      // A card's open test, then the page turns into a reference (another device).
      const second = createRoot(container as unknown as Element);
      await act(async () => {
        second.render(
          <MotionConfig reducedMotion="always">
            <StepsTab
              techniqueId={page.id}
              notesMd=""
              trigger={null}
              cue={null}
              srs={undefined}
              startTesting
            />
          </MotionConfig>,
        );
      });
      expect(container.byClass('k-graderow')).not.toBeNull();
      await act(async () => {
        second.render(
          <MotionConfig reducedMotion="always">
            <StepsTab
              techniqueId={page.id}
              notesMd=""
              trigger={null}
              cue={null}
              srs={undefined}
              startTesting
              gradeable={false}
            />
          </MotionConfig>,
        );
      });
      expect(container.byClass('k-graderow')).toBeNull();
      expect(review.calls).toEqual([]);
      await act(async () => {
        second.unmount();
      });
    } finally {
      vi.unstubAllGlobals();
      dom.uninstall();
    }
  });

  it('LIVE: the switch to a reference page ENDS the open test: switched back, "Test yourself", no old test re-armed (review round 3)', async () => {
    const dom = installFakeDom();
    vi.stubGlobal('navigator', { vibrate: () => true });
    review.calls.length = 0;
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      const render = async (gradeable: boolean): Promise<void> => {
        await act(async () => {
          root.render(
            <MotionConfig reducedMotion="always">
              <StepsTab
                techniqueId={page.id}
                notesMd={HALF_GUARD_UNDERHOOK}
                trigger={null}
                cue={null}
                srs={undefined}
                startTesting
                gradeable={gradeable}
              />
            </MotionConfig>,
          );
        });
      };
      const veils = (): FakeElement[] =>
        [...container.walk()].filter((el) => el.getAttribute('class') === 'k-reveal__veil');
      const toggleText = (): string => container.byClass('t-selftest-bar')?.textContent ?? '';

      // A card's test from `?test=1`, every step revealed: the grade row is armed.
      await render(true);
      expect(veils()).toHaveLength(UNITS);
      for (let left = veils(); left.length > 0; left = veils()) {
        const [veil] = left;
        if (veil === undefined) break;
        await act(async () => {
          (reactProps(veil).onClick as (e: unknown) => void)({ currentTarget: veil });
        });
      }
      expect(container.byClass('k-graderow')).not.toBeNull();
      expect(toggleText()).toContain('Stop test');

      // Another device makes it a reference page: no test, no grade row.
      await render(false);
      expect(container.byClass('k-graderow')).toBeNull();
      expect(container.byClass('t-selftest-bar')).toBeNull();

      // And back to a card: the test was ENDED, not hidden — nothing veiled,
      // nothing armed, "Test yourself" on offer.
      await render(true);
      expect(container.byClass('k-graderow')).toBeNull();
      expect(veils()).toHaveLength(0);
      expect(container.byClass('k-reveal')).toBeNull();
      expect(toggleText()).toContain('Test yourself');
      expect(toggleText()).not.toContain('Stop test');
      expect(review.calls).toEqual([]);
      await act(async () => {
        root.unmount();
      });
    } finally {
      vi.unstubAllGlobals();
      dom.uninstall();
    }
  });

  it('source: the detail reads the sentinel on every render and hands it to the Steps tab', () => {
    const detail = read('src/app/screens/technique/TechniqueDetail.tsx');
    expect(detail).toContain('const gradeable = isReviewCard(technique);');
    expect(detail).toMatch(/<StepsTab[^>]*\bgradeable=\{gradeable\}/);
    const steps = read('src/app/screens/technique/StepsTab.tsx');
    expect(steps).toContain('const startTesting = startTestingProp && gradeable;');
    // A page ends an open test on render, so no grade row can reach grade();
    // recordReview refuses a non-card anyway (review8 cleanup: no dead guard).
    expect(steps).toContain('if (!gradeable && (testing || revealed.size > 0)) {');
    expect(steps).not.toContain('if (!gradeable) return;');
    expect(steps).toContain('if (error instanceof NotAReviewCardError) {');
    expect(steps).toContain('const testing = testingProp && gradeable;');
  });
});

// ─── Phase 5 P5-T4: the heading outline (axe page-has-heading-one / heading-order)

describe('heading outline: an h1 on the route, notes subheads one level under their host (P5-T4)', () => {
  const NOTES = '### Setup\n- Knee in\n\n### Finish\n- Come up on the underhook';

  it('DecisionTree: a subhead is an h3 by default (under a sheet or card h2), an h2 when asked, never an h4', () => {
    const byDefault = renderToStaticMarkup(<DecisionTree notesMd={NOTES} />);
    expect(count(byDefault, '<h3 class="k-section-label t-subhead">')).toBe(2);
    const underH1 = renderToStaticMarkup(<DecisionTree notesMd={NOTES} subheadLevel={2} />);
    expect(count(underH1, '<h2 class="k-section-label t-subhead">')).toBe(2);
    for (const html of [byDefault, underH1]) expect(html).not.toContain('<h4');
  });

  it('TechniqueDetailView: the route titles the page with an h1 (subheads h2); a sheet keeps its h2 (subheads h3)', () => {
    const position = pos({ id: 'half_guard', name: 'Half Guard' });
    const technique = tech({
      id: 'dogfight',
      position_id: 'half_guard',
      name: 'Dogfight',
      notes_md: NOTES,
    });
    const view = (context: 'page' | 'sheet'): string =>
      still(
        <MemoryRouter>
          <TechniqueDetailView
            detail={{
              technique,
              position,
              srs: undefined,
              status: 'new',
              sortKey: '',
              concepts: [],
            }}
            siblings={[]}
            positionsById={new Map([[position.id, position]])}
            context={context}
            onNavigate={() => undefined}
            onEdit={() => undefined}
          />
        </MemoryRouter>,
      );
    const page = view('page');
    expect(page).toContain('<h1 class="k-sheethead__title">Dogfight</h1>');
    expect(count(page, '<h2 class="k-section-label t-subhead">')).toBe(2);
    const sheet = view('sheet');
    expect(sheet).toContain('<h2 class="k-sheethead__title">Dogfight</h2>');
    expect(count(sheet, '<h3 class="k-section-label t-subhead">')).toBe(2);
    expect(page + sheet).not.toContain('<h4');
  });
});

// ─── Follow-up A4: a revealed step keeps the keyboard focus ─────────────────

// ─── Owner decision 2026-10-28: the self-test hides answers, keeps cues ─────

describe('self-test: answers veiled, cues in the clear (SPEC §7 Steps, "hide answers, keep cues")', () => {
  // A Single Leg section: a subhead, a lead note, steps,
  // a condition label with its own numbers, and a branch.
  const SECTIONS = [
    '### Stopping the Leg Grab',
    '',
    '**First:** control the wrist so he cannot lift the leg',
    '',
    '- Hand on his head / push it to the mat',
    '- Hips back and away',
    '',
    '**If he lifts:**',
    '- Circle away to square up',
    '- **If the hop fails:** sit to guard, keep the head off the mat and come back up',
  ].join('\n');
  const blocks = parseDecisionTree(SECTIONS).blocks;
  const layout = layoutNotes(blocks);
  const CUE_CLASSES = [
    't-subhead',
    't-tree-label',
    't-branch__condition',
    't-step__num',
    't-section__count',
  ];

  it('veils exactly the units: the note, three steps, the branch answer', () => {
    expect(layout.units).toBe(5);
    const html = stepsView({ blocks });
    expect(count(html, 'class="k-reveal__veil"')).toBe(5);
    expect(notesVeilLabels(layout)).toEqual([
      'Reveal note 1, Stopping the Leg Grab',
      'Reveal step 1, Stopping the Leg Grab',
      'Reveal step 2, Stopping the Leg Grab',
      'Reveal step 1, If he lifts',
      'Reveal answer: If the hop fails, If he lifts',
    ]);
    for (const label of notesVeilLabels(layout)) expect(html).toContain(`aria-label="${label}"`);
  });

  it('LIVE: no cue sits inside a mask, and every step text and answer sits inside exactly one', async () => {
    const dom = installFakeDom();
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      await act(async () => {
        root.render(
          <MotionConfig reducedMotion="always">
            <StepsTabView
              blocks={blocks}
              trigger={null}
              cue={null}
              testing
              revealed={new Set()}
              saving={false}
              srs={undefined}
              nowIso={NOW}
              autoFocus={false}
              onToggleTest={() => undefined}
              onReveal={() => undefined}
              onGrade={() => undefined}
            />
          </MotionConfig>,
        );
      });
      const classOf = (el: FakeElement): string => el.getAttribute('class') ?? '';
      const masks = [...container.walk()].filter((el) =>
        classOf(el).includes('k-reveal__content--masked'),
      );
      expect(masks).toHaveLength(5);
      for (const mask of masks) {
        for (const el of mask.walk()) {
          for (const cue of CUE_CLASSES) expect(classOf(el).split(' '), cue).not.toContain(cue);
        }
      }
      // The cues are all on screen, outside any mask.
      const all = [...container.walk()].map(classOf).join(' ');
      for (const cue of CUE_CLASSES) expect(all, cue).toContain(cue);
      // Each step text and the answer: in exactly one mask.
      for (const target of ['t-step__body', 't-branch__answer', 't-para']) {
        const inMasks = masks.flatMap((mask) =>
          [...mask.walk()].filter((el) => classOf(el).split(' ').includes(target)),
        );
        const everywhere = [...container.walk()].filter((el) =>
          classOf(el).split(' ').includes(target),
        );
        expect(inMasks.length, target).toBe(everywhere.length);
      }
      await act(async () => {
        root.unmount();
      });
    } finally {
      dom.uninstall();
    }
  });

  it('a step number is hidden from assistive tech only while its veil names it', () => {
    expect(stepsView()).toContain('<span class="t-step__num" aria-hidden="true">1</span>');
    const revealedFirst = stepsView({ revealed: new Set([0]) });
    expect(revealedFirst).toContain('<span class="t-step__num">1</span>');
    expect(revealedFirst).toContain('<span class="t-step__num" aria-hidden="true">2</span>');
    expect(stepsView({ testing: false })).not.toContain('aria-hidden="true">1</span>');
  });

  it('titles alone (nothing to recall): no veil, the grade row at once', () => {
    const html = stepsView({ blocks: parseDecisionTree('### Setup\n\n### Finish').blocks });
    expect(html).not.toContain('k-reveal__veil');
    expect(html).toContain('role="group" aria-label="Rate your recall"');
  });

  it('a reference page (gradeable={false}) reads as dots, never numbers, and never veils', () => {
    const html = stepsView({ gradeable: false });
    expect(html).toContain('t-step__dot');
    expect(html).not.toContain('t-step__num');
    expect(html).not.toContain('k-reveal');
  });

  it('veil names never repeat: a second "Otherwise" in one section takes " (2)"', () => {
    const twice = layoutNotes(
      parseDecisionTree(
        [
          '- **If a:** x',
          '- **Otherwise:** y',
          '- step',
          '- **If b:** z',
          '- **Otherwise:** w',
        ].join('\n'),
      ).blocks,
    );
    expect(notesVeilLabels(twice)).toEqual([
      'Reveal answer: If a',
      'Reveal answer: Otherwise',
      'Reveal step 1',
      'Reveal answer: If b',
      'Reveal answer: Otherwise (2)',
    ]);
  });

  it('LIVE: notes that change under an open test veil again what was revealed', async () => {
    const dom = installFakeDom();
    vi.stubGlobal('navigator', { vibrate: () => true });
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      const render = async (notesMd: string): Promise<void> => {
        await act(async () => {
          root.render(
            <MotionConfig reducedMotion="always">
              <StepsTab
                techniqueId="underhook_reversal"
                notesMd={notesMd}
                trigger={null}
                cue={null}
                srs={undefined}
                startTesting
              />
            </MotionConfig>,
          );
        });
      };
      const veils = (): FakeElement[] =>
        [...container.walk()].filter((el) => el.getAttribute('class') === 'k-reveal__veil');
      await render(HALF_GUARD_UNDERHOOK);
      expect(veils()).toHaveLength(UNITS);
      const [first] = veils();
      if (first === undefined) throw new Error('no veil');
      await act(async () => {
        (reactProps(first).onClick as (e: unknown) => void)({ currentTarget: first });
      });
      expect(veils()).toHaveLength(UNITS - 1);
      // A sync lands a step at the top: the numbers moved, so everything is veiled again.
      await render(`- Grip the far sleeve\n${HALF_GUARD_UNDERHOOK}`);
      expect(veils()).toHaveLength(UNITS + 1);
      await act(async () => {
        root.unmount();
      });
    } finally {
      vi.unstubAllGlobals();
      dom.uninstall();
    }
  });
});

describe('self-test focus: the pressed veil hands focus to its step (follow-up A4)', () => {
  it('focusRevealed focuses without scrolling; veilHadFocus is containment of the active element', () => {
    const calls: unknown[] = [];
    focusRevealed({ focus: (options) => calls.push(options) });
    focusRevealed(null);
    expect(calls).toEqual([{ preventScroll: true }]);
    const veil = { contains: (n: Node | null) => n === (inner as unknown as Node) };
    const inner = {};
    expect(veilHadFocus(veil, inner as unknown as Element)).toBe(true);
    expect(veilHadFocus(veil, {} as Element)).toBe(false);
    expect(veilHadFocus(veil, null)).toBe(false);
  });

  /** The self-test with its own reveal state — StepsTab minus Dexie. */
  function Harness({ autoFocus }: { autoFocus: boolean }) {
    const [revealed, setRevealed] = useState<ReadonlySet<number>>(new Set());
    return (
      <StepsTabView
        blocks={STEPS_BLOCKS}
        trigger={null}
        cue={null}
        testing
        revealed={revealed}
        saving={false}
        srs={undefined}
        nowIso={NOW}
        autoFocus={autoFocus}
        onToggleTest={() => undefined}
        onReveal={(i) => setRevealed((prev) => new Set([...prev, i]))}
        onGrade={() => undefined}
      />
    );
  }

  const veils = (root: FakeElement): FakeElement[] =>
    [...root.walk()].filter((el) => el.getAttribute('class') === 'k-reveal__veil');
  const revealedContent = (root: FakeElement): FakeElement[] =>
    [...root.walk()].filter((el) => el.getAttribute('class') === 'k-reveal__content');

  it('LIVE: a focused veil → its revealed step takes focus (tabindex -1, no scroll); an unfocused one moves nothing; the last step yields to the grade row', async () => {
    const dom = installFakeDom();
    const focused: { el: FakeElement; options: unknown }[] = [];
    const realFocus = FakeElement.prototype.focus;
    FakeElement.prototype.focus = function (this: FakeElement, options?: unknown): void {
      focused.push({ el: this, options });
    };
    vi.stubGlobal('navigator', { vibrate: () => true });
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      await act(async () => {
        root.render(
          <MotionConfig reducedMotion="always">
            <Harness autoFocus />
          </MotionConfig>,
        );
      });
      /** Press the first remaining veil, focused or not. */
      const press = async (withFocus: boolean): Promise<void> => {
        const veil = veils(container)[0];
        if (veil === undefined) throw new Error('no veil left');
        dom.document.activeElement = withFocus ? veil : dom.document.body;
        await act(async () => {
          (reactProps(veil).onClick as (e: unknown) => void)({ currentTarget: veil });
        });
      };

      // Step 1, pressed from the keyboard: its content takes focus instead of <body>.
      await press(true);
      const [step1] = revealedContent(container);
      if (step1 === undefined) throw new Error('step 1 not revealed');
      expect(focused).toEqual([{ el: step1, options: { preventScroll: true } }]);
      expect(step1.getAttribute('tabindex')).toBe('-1');

      // Step 2, tapped without focus: nothing moves, and no tabindex is added.
      focused.length = 0;
      await press(false);
      expect(focused).toEqual([]);
      expect(revealedContent(container)[1]?.getAttribute('tabindex')).toBeNull();

      // Steps 3 and 4 from the keyboard; then the last one mounts the grade row,
      // whose group focus (autoFocus, A1) runs after the step's and wins.
      await press(true);
      await press(true);
      focused.length = 0;
      await press(true);
      expect(veils(container)).toEqual([]);
      const lastStep = revealedContent(container)[UNITS - 1];
      const group = container.byClass('k-graderow');
      expect(focused.map((f) => f.el)).toEqual([lastStep, group]);
      expect(group?.getAttribute('role')).toBe('group');
      // …and the grades it brought come into view, no further than it takes (3.1).
      expect(container.byClass('t-rate')?.scrolled).toEqual([{ block: 'nearest' }]);
      expect([...container.walk()].filter((el) => el.scrolled.length > 0)).toHaveLength(1);
      await act(async () => {
        root.unmount();
      });
    } finally {
      FakeElement.prototype.focus = realFocus;
      vi.unstubAllGlobals();
      dom.uninstall();
    }
  });

  it('LIVE: nothing moves in the map’s sheet below its full height, nor with no notes to turn over (3.1)', async () => {
    const dom = installFakeDom();
    vi.stubGlobal('navigator', { vibrate: () => true });
    const page = (sheet: string, blocks: typeof STEPS_BLOCKS): ReactElement => (
      <div className={sheet}>
        <StepsTabView
          blocks={blocks}
          trigger={null}
          cue={null}
          testing
          revealed={ALL_REVEALED}
          saving={false}
          srs={undefined}
          nowIso={NOW}
          autoFocus={false}
          onToggleTest={() => undefined}
          onReveal={() => undefined}
          onGrade={() => undefined}
        />
      </div>
    );
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      const show = (tree: ReactElement): Promise<void> => act(async () => root.render(tree));
      const moved = (): unknown[] => container.byClass('t-rate')?.scrolled ?? ['no grades'];
      await show(
        <Fragment key="locked">{page('k-sheet__content--locked', STEPS_BLOCKS)}</Fragment>,
      );
      expect(moved()).toEqual([]);
      await show(<Fragment key="open">{page('k-sheet__content', STEPS_BLOCKS)}</Fragment>);
      expect(moved()).toEqual([{ block: 'nearest' }]);
      await show(<Fragment key="bare">{page('k-page', [])}</Fragment>);
      expect(moved()).toEqual([]);
      await act(async () => root.unmount());
    } finally {
      vi.unstubAllGlobals();
      dom.uninstall();
    }
  });

  it('the kit wires it: the veil records its focus, the content takes it in an effect', () => {
    const src = read('src/app/ui/kit/Reveal.tsx');
    expect(src).toContain('setTakeFocus(veilHadFocus(e.currentTarget, document.activeElement));');
    expect(src).toMatch(/if \(revealed && takeFocus\) focusRevealed\(contentRef\.current\);/);
    expect(src).toContain('tabIndex={takeFocus ? -1 : undefined}');
  });
});

describe('priority notation: the kit Badge everywhere (§3.5 S-5)', () => {
  function flowHtml(priority: number): string {
    const parent = pos({ id: 'half_guard_bottom', name: 'Half Guard Bottom', type: 'bottom' });
    const self = tech({ id: 'self', position_id: parent.id, name: 'Self' });
    const sib = tech({ id: 'kimura_trap', position_id: parent.id, name: 'Kimura Trap', priority });
    const model = buildFlowModel(self, parent, [self, sib], new Map([[parent.id, parent]]));
    return renderToStaticMarkup(<FlowTab model={model} onNavigate={() => undefined} />);
  }

  /** The kit PriorityBadge's exact markup: "★ A-game" (sm) / "B-game" (sm). */
  const A_GAME_SM =
    /<span class="k-badge k-badge--star k-badge--sm"><svg[^>]*lucide-star[^>]*>[\s\S]*?<\/svg>A-game<\/span>/;
  const B_GAME_SM = '<span class="k-badge k-badge--neutral k-badge--sm">B-game</span>';

  it('follow-up B3: FlowTab priority 2 → the neutral "B-game" Badge (no digit, no relabel)', () => {
    const html = flowHtml(2);
    expect(html).toContain(B_GAME_SM);
    expect(html).not.toContain('aria-label="Priority');
    expect(html).not.toMatch(/>2<\/span>/);
    expect(html).not.toContain('t-pri-badge');
  });

  it('follow-up B3: FlowTab priority 1 → "★ A-game" (not "A")', () => {
    const html = flowHtml(1);
    expect(html).toMatch(A_GAME_SM);
    expect(html).not.toMatch(/>A<\/span>/);
    expect(html).not.toContain('role="img"');
  });

  it('PriorityBadge: "★ A-game", "B-game", nothing for any other value', () => {
    expect(renderToStaticMarkup(<PriorityBadge priority={1} />)).toMatch(A_GAME_SM);
    expect(renderToStaticMarkup(<PriorityBadge priority={2} />)).toBe(B_GAME_SM);
    expect(renderToStaticMarkup(<PriorityBadge priority={null} />)).toBe('');
    expect(renderToStaticMarkup(<PriorityBadge priority={3} />)).toBe('');
  });

  it('in a list of names the star alone follows the name, named A-game, never on a line of its own', () => {
    const knee = renderToStaticMarkup(<StarredName name="Knee Slide" priority={1} />);
    // The last word and the star are one unbreakable piece.
    expect(knee).toMatch(
      /^Knee <span class="k-starred">Slide<svg[^>]*lucide-star[^>]*k-starred__star[^>]*aria-label="A-game"/,
    );
    const one = renderToStaticMarkup(<StarredName name="Armbar" priority={1} />);
    expect(one).toMatch(/^<span class="k-starred">Armbar<svg/);
    for (const priority of [2, 3, null, undefined]) {
      expect(renderToStaticMarkup(<StarredName name="Knee Slide" priority={priority} />)).toBe(
        'Knee Slide',
      );
    }
    const css = read('src/app/ui/tokens.css');
    expect(/\n\.k-starred \{([^}]*)\}/.exec(css)?.[1]).toContain('display: inline-block;');
  });

  it('follow-up B3: the technique header shows the same notation for 1 AND 2 (md)', () => {
    expect(PRIORITY_NAMES).toEqual({ 1: 'A-game', 2: 'B-game' });
    const header = read('src/app/screens/technique/TechniqueDetail.tsx');
    expect(header).toContain('<PriorityBadge priority={technique.priority} size="md" />');
    expect(header).not.toContain('variant="star"');
    expect(renderToStaticMarkup(<PriorityBadge priority={2} size="md" />)).toBe(
      '<span class="k-badge k-badge--neutral k-badge--md">B-game</span>',
    );
  });

  it('follow-up B3: every priority surface renders the kit’s notation — no hand-made priority badge', () => {
    for (const path of [
      'src/app/screens/technique/FlowTab.tsx',
      'src/app/screens/technique/TechniqueDetail.tsx',
      'src/app/screens/review/ReviewCard.tsx',
      'src/app/screens/graph/QuickNav.tsx',
    ]) {
      expect(read(path), path).toContain('<PriorityBadge');
    }
    // The lists of a position's techniques and the drill: the star after the name.
    for (const path of [
      'src/app/screens/today/DrillCard.tsx',
      'src/app/screens/library/LibraryPositionView.tsx',
      'src/app/screens/graph/overlays/PositionCard.tsx',
    ]) {
      expect(read(path), path).toContain('<StarredName');
    }
    // The star variant is drawn by the kit alone; no screen spells the words itself.
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of listDir(join(ROOT, dir))) {
        const rel = `${dir}/${entry}`;
        const kind = entryKind(join(ROOT, rel));
        if (kind === null) continue;
        if (kind === 'dir') walk(rel);
        else if (/\.tsx$/.test(entry)) {
          const src = read(rel);
          // (`label="Priority 2"` style relabels; the editor's <Field label="Priority"> is a form label.)
          if (/variant="star"|label="Priority \d|>\s*A-game\s*</.test(src)) offenders.push(rel);
        }
      }
    };
    walk('src/app/screens');
    expect(offenders).toEqual([]);
  });

  it('the Library row: a B-game says so first on the line under the name, in words', () => {
    const src = read('src/app/screens/library/LibraryPositionView.tsx');
    const start = src.indexOf('function TechniqueRowItem');
    const row = src.slice(start, src.indexOf('\nexport ', start));
    const said = row.indexOf("technique.priority === 2 ? PRIORITY_NAMES[2] : ''");
    expect(said).toBeGreaterThan(0);
    expect(said).toBeLessThan(row.indexOf('whenLine(trigger)'));
    // Phase 4 purged the row's inline styles (phase4 spec §5).
    expect(src.match(/style=\{\{/g) ?? []).toHaveLength(0);
  });

  it('no B pill and no bare ★ left in the priority surfaces', () => {
    for (const path of [
      'src/app/screens/technique/FlowTab.tsx',
      'src/app/screens/library/LibraryPositionView.tsx',
      'src/app/screens/technique/technique.css',
    ]) {
      const src = read(path);
      expect(src, path).not.toContain('t-pri-badge--b');
      expect(src, path).not.toContain('★');
    }
  });
});

describe('technique.css (§3.5 S-1 / S-4, plan §12 item 1)', () => {
  const CSS = read('src/app/screens/technique/technique.css');

  it('the old veil, the hand-rolled rate buttons and the B pill rules are gone', () => {
    expect(CSS).not.toMatch(/\.t-veil/);
    expect(CSS).not.toMatch(/\.t-rate__btn/);
    expect(CSS).not.toMatch(/\.t-pri-badge(?:--b)?\s*\{/);
    // The rating card and its label stay (the GradeRow sits inside).
    expect(CSS).toMatch(/\.t-rate \{/);
    expect(CSS).toMatch(/\.t-rate__label \{/);
    expect(CSS).toMatch(/\.t-reveal\.k-reveal--hidden \{/);
  });

  it('S-4: .t-tabbody keeps its selector with no 160 px band', () => {
    const rule = /\.t-tabbody \{([^}]*)\}/.exec(CSS)?.[1] ?? '';
    expect(rule).toContain('min-height: 0;');
    expect(CSS).not.toContain('160px');
  });

  it('references no compat alias (v2 token names only)', () => {
    // The names P4-T8 retired with the tokens.css compat block.
    const aliases = new Set<string | undefined>(LEGACY_ALIASES);
    expect(aliases.size).toBeGreaterThan(20);
    const used = [...CSS.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(50);
    expect(used.filter((name) => aliases.has(name))).toEqual([]);
  });
});
