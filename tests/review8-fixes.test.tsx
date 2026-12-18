/**
 * PR #8 review findings (`/code-review max 8`, 2026-09-29), fixed on main.
 * One regression test (or more) per finding, each FAILING before its fix:
 * `~/.claude/plans/matmind-specs/review8-findings.md` holds the scenarios.
 *
 * Plain node like the other screen suites: pure models where the fix made
 * one, `renderToStaticMarkup` for markup, source pins for the wiring a static
 * render cannot show (a live read, a race's guard).
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { MotionConfig } from 'motion/react';
import { describe, expect, it, vi } from 'vitest';
import { buildFillSql, commentText, fillWriteAction, loadFill } from '../scripts/content/gen-fill';
import { persistArgs } from '../scripts/migrate/verify';
import { storedTypeFor, type CardEntry } from '../src/app/db/repo';
import { libraryPositionPath, techniquePath } from '../src/app/nav';
import {
  buildApplyPlan,
  buildMergePlan,
  updateEntryInPlan,
} from '../src/app/screens/inbox/inboxLogic';
import { ReviewCardBack } from '../src/app/screens/review/ReviewCard';
import { buildFlowModel } from '../src/app/screens/technique/techniqueLogic';
import { hasPositionType } from '../src/app/ui/category';
import { weekKeyOf } from '../src/shared/day';
import { buildFocusAreas } from '../src/app/screens/today/todayLogic';
import {
  appendResult,
  idsEmptyModel,
  SESSION_COPY,
  type SessionResult,
  type SessionResults,
} from '../src/app/screens/review/reviewLogic';
import type { GraphUi } from '../src/app/screens/graph/graphStore';
import { countedResults } from '../src/app/screens/graph/learn/quizResults';
import { quizSummaryModel } from '../src/app/screens/graph/learn/QuizSummary';
import { gradedCount } from '../src/app/screens/graph/learn/tourClock';
import { ModeSuspense } from '../src/app/screens/graph/GraphScreen';
import { installFakeDom } from './helpers/fakeDom';
import { createHarness, seedView } from './helpers/graphHarness';
import { REFERENCE_TYPE, resolveTypeWrite } from '../src/shared/reviewCard';
import type {
  PositionRow,
  SrsStateRow,
  StructureProposal,
  TechniqueRow,
} from '../src/shared/types';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

const NOW = '2026-09-29T10:00:00.000Z';
const noop = (): void => undefined;

function technique(partial: Partial<TechniqueRow> = {}): TechniqueRow {
  return {
    id: 'ankle_pick',
    position_id: 'standing',
    name: 'Ankle Pick',
    type: 'takedown',
    leads_to: null,
    trigger: 'Opponent leans in or reaches',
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

const POSITION: PositionRow = {
  id: 'standing',
  name: 'Standing',
  kind: 'position',
  type: null,
  notes_md: '',
  sort_order: 0,
  created_at: NOW,
  updated_at: NOW,
  deleted_at: null,
};

function srs(id: string, nextReview: string): SrsStateRow {
  return {
    technique_id: id,
    ease_factor: 2.5,
    interval_days: 3,
    repetitions: 1,
    next_review: nextReview,
    last_review: '2026-09-20T10:00:00.000Z',
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: NOW,
  };
}

function card(t: Partial<TechniqueRow> = {}, state?: SrsStateRow): CardEntry {
  return {
    technique: technique(t),
    position: POSITION,
    srs: state,
    status: state === undefined ? 'new' : 'reviewing',
    sortKey: state?.next_review ?? '',
  };
}

function render(node: ReactNode): string {
  return renderToStaticMarkup(
    <MotionConfig reducedMotion="always">
      <MemoryRouter>{node}</MemoryRouter>
    </MotionConfig>,
  );
}

function result(id: string): SessionResult {
  return {
    techniqueId: id,
    techniqueName: id,
    quality: 4,
    advanced: true,
    nextReview: null,
    reviewedAt: NOW,
  };
}

// ─── A — Review screen ───────────────────────────────────────────────────────

describe('#3 a grade that resolves after a re-plan never lands in the new session', () => {
  it('appendResult appends to its own session and leaves another session untouched', () => {
    const old: SessionResults = { key: 'k-old', list: [] };
    expect(appendResult(old, 'k-old', result('a')).list.map((r) => r.techniqueId)).toEqual(['a']);
    // /review?ids=a → grade a (slow) → Review tab → new session [b, c] → a lands.
    const fresh: SessionResults = { key: 'k-new', list: [] };
    const after = appendResult(fresh, 'k-old', result('a'));
    expect(after).toBe(fresh);
    expect(after.list).toHaveLength(0);
  });

  it('the screen tags its results with the session and appends through appendResult', () => {
    const screen = read('src/app/screens/review/ReviewScreen.tsx');
    expect(screen).toContain('setResultsState((prev) => appendResult(prev, key, result));');
    // Keyed by the FREEZE, not the URL state: A → B → A is two sessions.
    expect(screen).toContain('const freezeId = `${plan.key}#${freezes.current}`;');
    expect(screen).toContain('setResultsState({ key: freezeId, list: [] });');
    expect(screen).toContain('const key = activeSession?.freezeId;');
    expect(screen).not.toMatch(/setResults\(\(prev\) => \[/);
  });
});

describe('#10 the card back picks its graph link from a LIVE map read', () => {
  const back = (entry: CardEntry, onMap?: boolean): string =>
    render(
      <ReviewCardBack
        card={entry}
        recalled=""
        ai={{ status: 'idle' }}
        nowIso={NOW}
        onGrade={noop}
        grading={false}
        autoFocus={false}
        onMap={onMap}
      />,
    );

  it('a frozen on-map card the map no longer shows links its own page', () => {
    const html = back(card(), false);
    expect(html).not.toContain('href="/graph#');
    expect(html).toContain(`href="${techniquePath('ankle_pick')}"`);
  });

  it('the Review screen passes the tagged live read to the card', () => {
    const screen = read('src/app/screens/review/ReviewScreen.tsx');
    expect(screen).toContain('onMap: await isOnMapId(currentId),');
    expect(screen).toContain('onMap={currentOnMap}');
  });
});

describe('#11 the ?ids= empty state: capped counts, honest copy under a filter', () => {
  const due = (id: string): CardEntry =>
    card({ id, name: id }, srs(id, '2026-09-28T10:00:00.000Z'));
  const cards = [
    due('a'),
    due('b'),
    due('c'),
    due('d'),
    card({ id: 'e', name: 'e' }, srs('e', '2026-10-05T10:00:00.000Z')),
  ];

  it('"Review due (n)" and "Review ahead (n)" count the capped session they start', () => {
    const model = idsEmptyModel(cards, NOW, 2, false);
    expect(model.dueCount).toBe(2);
    expect(model.aheadCount).toBe(2);
    const uncapped = idsEmptyModel(cards, NOW, null, false);
    expect(uncapped.dueCount).toBe(4);
    expect(uncapped.aheadCount).toBe(5);
  });

  it('under a ?position= filter it never claims the ids are not review cards', () => {
    expect(idsEmptyModel(cards, NOW, null, false).body).toBe(SESSION_COPY.noIdsBody);
    const filtered = idsEmptyModel(cards, NOW, null, true).body;
    expect(filtered).toBe(SESSION_COPY.noIdsFilteredBody);
    expect(filtered).toContain('in this position');
  });
});

describe('#13 the summary drill link waits for ITS drill’s map read', () => {
  it('the drillOnMap read is tagged with its drill id', () => {
    const screen = read('src/app/screens/review/ReviewScreen.tsx');
    expect(screen).toContain('({ id: drillId, onMap:');
    expect(screen).toContain('drillRead.id === drillId');
  });
});

// ─── B — Inbox / editor type semantics ───────────────────────────────────────

describe('#1 the editor never reverts a Review-card switch flipped elsewhere', () => {
  it('resolveTypeWrite: untouched keeps the stored type, both ways', () => {
    // Phone editor opened on a card; the laptop made it a page; phone saves notes.
    expect(resolveTypeWrite({ shown: 'pass', written: 'pass' }, REFERENCE_TYPE)).toBe(
      REFERENCE_TYPE,
    );
    // Reverse: opened on a page; switched back to a card elsewhere.
    expect(resolveTypeWrite({ shown: REFERENCE_TYPE, written: REFERENCE_TYPE }, 'pass')).toBe(
      'pass',
    );
  });

  it('resolveTypeWrite: a touched write wins, unless the row became a page unseen', () => {
    expect(resolveTypeWrite({ shown: 'pass', written: REFERENCE_TYPE }, 'pass')).toBe(
      REFERENCE_TYPE,
    );
    expect(resolveTypeWrite({ shown: REFERENCE_TYPE, written: null }, REFERENCE_TYPE)).toBeNull();
    expect(resolveTypeWrite({ shown: 'pass', written: 'sweep' }, REFERENCE_TYPE)).toBe(
      REFERENCE_TYPE,
    );
  });

  it('storedTypeFor resolves against the STORED type — null included (review round: `??`)', () => {
    // Opened on a page; switched back to an UNTYPED card elsewhere (type null).
    const untouchedPage = { typeWrite: { shown: REFERENCE_TYPE, written: REFERENCE_TYPE } };
    expect(storedTypeFor(untouchedPage, { type: null })).toBeNull();
    // Opened on a 'pass' card; its type cleared elsewhere.
    const untouchedCard = { typeWrite: { shown: 'pass', written: 'pass' } };
    expect(storedTypeFor(untouchedCard, { type: null })).toBeNull();
    // No stored row: what the form showed; plain `type` and no input as before.
    expect(storedTypeFor(untouchedCard, undefined)).toBe('pass');
    expect(storedTypeFor({ type: 'sweep' }, { type: null })).toBe('sweep');
    expect(storedTypeFor({}, { type: 'pass' })).toBe('pass');
  });

  it('the editor sends an existing row’s type as a typeWrite', () => {
    const editor = read('src/app/screens/library/TechniqueEditor.tsx');
    expect(editor).toContain('shown: editorTypeValue(initial),');
    expect(read('src/app/db/repo.ts')).toContain('type: storedTypeFor(input, existing),');
  });
});

const HG: PositionRow = { ...POSITION, id: 'half_guard', name: 'Half Guard' };

function proposal(entries: StructureProposal['targets'][number]['entries']): StructureProposal {
  return { targets: [{ positionId: 'half_guard', entries }], summary: 's' };
}

describe('#2 an AI-proposed reference sentinel is never applied', () => {
  const singleLeg = technique({ id: 'single_leg', position_id: 'half_guard', name: 'Single Leg' });

  it('on an append to a card: the card keeps its type', () => {
    const plan = buildMergePlan(
      proposal([
        {
          action: 'append',
          techniqueId: 'single_leg',
          name: 'Single Leg',
          notesMd: 'More.',
          metadata: { type: REFERENCE_TYPE },
        },
      ]),
      [HG],
      [singleLeg],
    );
    expect(plan.targets[0]?.entries[0]?.type).toBe('takedown');
    const write = buildApplyPlan(plan, [HG], [singleLeg]).techniques[0];
    expect(write?.type).toBe('takedown');
  });

  it('on a new entry: it is created as a review card', () => {
    const plan = buildMergePlan(
      proposal([
        { action: 'new', name: 'Guide', notesMd: 'x', metadata: { type: REFERENCE_TYPE } },
      ]),
      [HG],
      [],
    );
    expect(plan.targets[0]?.entries[0]?.type).toBeNull();
  });
});

describe('#4 two entries on one reference page: an earlier pick survives an untouched later one', () => {
  it('entry 1 picks a listed type, entry 2 stays untouched → the pick is written', () => {
    const page = technique({
      id: 'guide',
      position_id: 'half_guard',
      name: 'Guide',
      type: REFERENCE_TYPE,
      notes_md: 'Base.',
    });
    const entry = (notesMd: string) => ({
      action: 'append' as const,
      techniqueId: 'guide',
      name: 'Guide',
      notesMd,
    });
    const plan = buildMergePlan(proposal([entry('One.'), entry('Two.')]), [HG], [page]);
    const first = plan.targets[0]?.entries[0]?.key ?? '';
    const picked = updateEntryInPlan(plan, first, { type: 'sweep' });
    const writes = buildApplyPlan(picked, [HG], [page]).techniques;
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ type: 'sweep', notes_md: 'Base.\n\nOne.\n\nTwo.' });
    // Order-independent: the pick on the SECOND entry gives the same outcome.
    const second = plan.targets[0]?.entries[1]?.key ?? '';
    const pickedLater = updateEntryInPlan(plan, second, { type: 'sweep' });
    expect(buildApplyPlan(pickedLater, [HG], [page]).techniques[0]?.type).toBe('sweep');
  });
});

// ─── C — Graph + other screens ───────────────────────────────────────────────

describe('#5 a graph reconcile never ends a finished tour’s summary', () => {
  const HGB = 'half_guard_bottom';
  const READY = { ready: true, layoutStatus: 'ready' } as const;

  function summaryWithMark() {
    const h = createHarness(seedView(), READY);
    h.dispatch({ type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'pick' });
    h.dispatch({ type: 'tour/reveal' });
    h.dispatch({ type: 'tour/mark', hit: true });
    h.dispatch({ type: 'tour/finish' });
    return h;
  }

  it('a marked step switched to a reference page keeps the summary and its marks', () => {
    const h = summaryWithMark();
    const marked = h.state().chain.steps[0]?.tech ?? '';
    expect(h.state().tour?.summary).toBe(true);
    expect(h.state().tour?.marks.get(marked)).toBe('hit');
    const changed = seedView(undefined, (seed) => ({
      ...seed,
      techniques: seed.techniques.map((t) =>
        t.id === marked ? { ...t, type: REFERENCE_TYPE } : t,
      ),
    }));
    const after = createHarness(changed, h.state());
    after.dispatch({ type: 'structure/reconcile' });
    expect(after.state().tour?.summary).toBe(true);
    expect(after.state().tour?.marks.get(marked)).toBe('hit');
    expect(after.of('toast')).toEqual([]);
    // Grading still runs: the refusal is counted apart, never a vanished summary.
    after.dispatch({ type: 'tour/gradeMarked' });
    expect(after.of('recordReviews')).toHaveLength(1);
  });

  it('a PLAYING tour still ends on a reconcile (control)', () => {
    const h = createHarness(seedView(), READY);
    h.dispatch({ type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'pick' });
    h.dispatch({ type: 'structure/reconcile' });
    expect(h.state().tour).toBeNull();
    expect(h.of('toast').map((t) => t.message)).toContain('The map changed: chain ended');
  });
});

describe('#6 the quiz summary never counts or drills a technique the map lost', () => {
  const quiz = {
    done: true,
    index: 0,
    picked: null,
    questions: [
      { tech: 'underhook_reversal', pos: 'half_guard_bottom', answer: 'side_control_top' },
    ],
    results: [{ tech: 'underhook_reversal', picked: 'mount', correct: false, seq: 1 }],
  } as unknown as NonNullable<GraphUi['quiz']>;

  it('only answers about a technique the map still shows count, and the summary reads those', () => {
    const changed = seedView(undefined, (seed) => ({
      ...seed,
      techniques: seed.techniques.map((t) =>
        t.id === 'underhook_reversal' ? { ...t, type: REFERENCE_TYPE } : t,
      ),
    }));
    expect(countedResults(quiz.results, seedView())).toHaveLength(1); // control
    expect(countedResults(quiz.results, changed)).toEqual([]);
    expect(quizSummaryModel(quiz, changed)?.total).toBe(0);
    expect(read('src/app/screens/graph/learn/QuizSummary.tsx')).toContain(
      'countedResults(quiz.results, view)',
    );
  });

  it('a miss that became a reference page is neither scored nor drilled', () => {
    const live = quizSummaryModel(quiz, seedView());
    expect(live?.drill?.steps?.[0]?.tech).toBe('underhook_reversal'); // control
    const changed = seedView(undefined, (seed) => ({
      ...seed,
      techniques: seed.techniques.map((t) =>
        t.id === 'underhook_reversal' ? { ...t, type: REFERENCE_TYPE } : t,
      ),
    }));
    const model = quizSummaryModel(quiz, changed);
    expect(model?.drill).toBeNull();
    expect(model?.misses).toEqual([]);
    expect(model?.total).toBe(0);
  });
});

describe('#7 Today’s theme never links the bare map', () => {
  // The fixed focus list (and its keyword areas, the bug's source) was
  // replaced by the weekly theme: every name on the week's sign is a theme
  // POSITION and opens its Library page — never the bare map, and never a
  // review of its own (§7; tests/f5-today-cards.test.tsx reads the links).
  it('a theme’s name opens its position’s Library page, the id encoded', () => {
    expect(libraryPositionPath('back_control')).toBe('/library/back_control');
    expect(libraryPositionPath('competition_&_progression')).toBe(
      `/library/${encodeURIComponent('competition_&_progression')}`,
    );
  });

  it('buildFocusAreas lists theme positions only — an off-map card never makes a name of its own', () => {
    const pos = { ...POSITION, id: 'back', name: 'Back Control' };
    const offMap = technique({
      id: 'waiter_/_back_take',
      position_id: 'back',
      name: 'Waiter / Back Take',
      in_gameplan: 0,
    });
    const areas = buildFocusAreas(
      {
        positions: [pos],
        techniques: [offMap],
        srsStates: [],
        weeklyThemes: [
          {
            week_start: weekKeyOf(new Date(NOW)),
            position_ids: '["back"]',
            updated_at: NOW,
          },
        ],
      },
      NOW,
    );
    expect(areas).toEqual([
      { name: 'Back Control', positionId: 'back', dueCount: 1, totalCount: 1 },
    ]);
  });
});

describe('#9 "Also from <position>" lists a reference-page sibling as a page', () => {
  it('no priority badge and no trigger for a reference page; a blank trigger is none', () => {
    const self = technique({ id: 'self', name: 'Self' });
    const page = technique({
      id: 'guide',
      name: 'Guide',
      type: REFERENCE_TYPE,
      priority: 1,
      trigger: 'When X',
    });
    const blank = technique({ id: 'blank', name: 'Blank', trigger: '   ' });
    const model = buildFlowModel(self, POSITION, [self, page, blank], new Map());
    const guide = model.siblings.find((s) => s.id === 'guide');
    expect(guide).toMatchObject({ priority: null, trigger: null });
    expect(model.siblings.find((s) => s.id === 'blank')?.trigger).toBeNull();
  });
});

describe('#15 a whitespace-only trigger shows no empty "When" line', () => {
  it('the header and the Library row gate on the trimmed trigger', () => {
    const detail = read('src/app/screens/technique/TechniqueDetail.tsx');
    expect(detail).toContain('gradeable && hasTrigger(technique) && <Situation>');
    expect(detail).not.toContain("technique.trigger !== '' &&");
    const row = read('src/app/screens/library/LibraryPositionView.tsx');
    expect(row).toContain("const trigger = technique.trigger?.trim() ?? '';");
  });
});

describe('#12 a running Rehearse session keeps the technique it started with', () => {
  it('the session technique is frozen at Start, never re-derived from the live card list', () => {
    const screen = read('src/app/screens/rehearse/RehearseScreen.tsx');
    expect(screen).toContain('setRunning({ technique: selectedTechnique });');
    expect(screen).toContain('technique={running.technique}');
    expect(screen).not.toMatch(/<RehearseSession\s+technique=\{selectedTechnique\}/);
  });
});

// ─── D — Tooling + cleanups ──────────────────────────────────────────────────

describe('#8 the fill generator never rewrites the applied 0006', () => {
  it('fillWriteAction: missing → write, same bytes → same, changed → refuse', () => {
    expect(fillWriteAction(null, 'sql')).toBe('write');
    expect(fillWriteAction('sql', 'sql')).toBe('same');
    expect(fillWriteAction('sql', 'sql changed')).toBe('refuse');
  });

  it('the committed 0006 is still exactly what the source generates (so the CLI says "same")', () => {
    const sql = read('migrations/0006_content_fill.sql');
    expect(fillWriteAction(sql, buildFillSql(loadFill().entries))).toBe('same');
  });
});

describe('#14 a comment line can never end early', () => {
  it('commentText turns line breaks into spaces (and still drops quotes / semicolons)', () => {
    expect(commentText("Waiter\nDROP TABLE x; -- 'q'")).toBe('Waiter DROP TABLE x -- q');
    expect(commentText('a\r\nb c')).toBe('a b c');
  });
});

describe('cleanups', () => {
  it('loadCards lists cards by the one rule recordReview enforces (isLiveReviewCard)', () => {
    const repo = read('src/app/db/repo.ts');
    expect(repo).toContain(': isLiveReviewCard(row, position);');
    expect(repo.match(/isReviewCard\(row\)/g)).toBeNull();
  });

  it('the tour counts its graded steps once (gradedCount), in the summary and the toast', () => {
    expect(gradedCount({ done: 5, failed: 1, refused: 2 })).toBe(2);
    const summary = read('src/app/screens/graph/learn/TourSummary.tsx');
    const store = read('src/app/screens/graph/store/tour.ts');
    expect(summary).toContain('gradedCount(grading)');
    expect(store).toContain('gradedCount(a)');
    expect(summary + store).not.toContain('done - grading.failed - grading.refused');
    expect(store).not.toContain('a.done - a.failed - a.refused');
  });

  it('a position typed with the reference sentinel gets no category glyph', () => {
    expect(hasPositionType('reference')).toBe(false);
    expect(hasPositionType('bottom')).toBe(true);
    expect(hasPositionType('sweep')).toBe(false);
    // One sign for a position everywhere: the kit's, which asks that question.
    expect(read('src/app/ui/kit/PositionAvatar.tsx')).toContain('hasPositionType(position.type)');
    expect(read('src/app/search/SearchResults.tsx')).toContain(
      'leading={<PositionAvatar position={item.position} />}',
    );
  });

  it('screenshots.mjs picks map techniques by isOnMap’s rule, reference pages excluded', () => {
    expect(read('scripts/screenshots.mjs')).toContain("t.type !== 'reference'");
  });

  it('verify --persist-to accepts both forms and never falls through on "="', () => {
    expect(persistArgs(['--persist-to', 'x'])).toEqual(['--persist-to', resolve('x')]);
    expect(persistArgs(['--persist-to=x'])).toEqual(['--persist-to', resolve('x')]);
    expect(persistArgs([])).toEqual([]);
    expect(() => persistArgs(['--persist-to='])).toThrow(/needs a directory/);
  });
});

// ─── PR #7 review, finding 1: a failed mode chunk never takes the map down ───

describe('review #7 #1 the mode surfaces fail on their own, the map stays', () => {
  it('LIVE: a mode surface that throws (a failed chunk) renders nothing; its siblings stay', async () => {
    const dom = installFakeDom();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const uncaught: unknown[] = [];
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element, {
        onUncaughtError: (error) => uncaught.push(error),
      });
      function FailedChunk(): ReactNode {
        throw new Error('Failed to fetch dynamically imported module: modeSlices.js');
      }
      await act(async () => {
        root.render(
          <div>
            <span className="the-map" />
            <ModeSuspense>
              <FailedChunk />
            </ModeSuspense>
          </div>,
        );
      });
      expect(uncaught).toEqual([]);
      expect(container.byClass('the-map')).not.toBeNull();
      await act(async () => {
        root.unmount();
      });
    } finally {
      logged.mockRestore();
      dom.uninstall();
    }
  });

  it('every mode surface is hosted in ModeSuspense, never a bare Suspense', () => {
    const screen = read('src/app/screens/graph/GraphScreen.tsx');
    for (const surface of [
      'FlowModes',
      'StageModes',
      'ModePanel',
      'ModeSheets',
      'ModeWatchers',
      'RehearseFromHere',
    ]) {
      expect(screen, surface).not.toMatch(
        new RegExp(`<Suspense fallback=\\{null\\}>\\s*<${surface}\\b`),
      );
    }
    expect(screen).toMatch(/<ModeSuspense>\s*<ModeWatchers[^>]*\/>\s*<GraphKeys/);
  });
});
