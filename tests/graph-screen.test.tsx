/**
 * The graph screen put together (SPEC §7; phase2 spec §1.2, §3.6 / §3.8 /
 * §3.11, §5.6).
 *
 * Pure seams first — the keyboard guards, the bloom-marks step — then the
 * markup of what the screen mounts (one filled button whatever is on, the
 * lists' eight tabs with Gaps and Tonight, the toolbar and its tools, the
 * desktop's panel, the technique sheet's two additive props), the smoke hook's
 * Phase 2 fields, and source guards for the bundle split (plan §7: every mode
 * surface, the lists, the search's answers, the tools and the keyboard stay off
 * the graph's load path) and for the `.g-hud` class collision found in the
 * browser. The bottom of the map has its own file, tests/graph-dock.test.tsx.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ReactFlowProvider } from '@xyflow/react';
import type { EffectRunner } from '../src/app/screens/graph/effects';
import type { GraphView } from '../src/app/screens/graph/graphData';
import {
  GraphKeys,
  announce,
  chromeMayUse,
  surfaceOf,
  quizHidesAnswer,
} from '../src/app/screens/graph/GraphKeys';
import {
  ModePanel,
  SheetActions,
  StageModes,
  marksStep,
  rehearseBlocked,
  sheetActions,
} from '../src/app/screens/graph/GraphModes';
import { panelOf } from '../src/app/screens/graph/dock';
import { INITIAL, type GraphAction, type GraphUi } from '../src/app/screens/graph/graphStore';
import { GraphToolbar } from '../src/app/screens/graph/GraphToolbar';
import { gapItems, type GapItems } from '../src/app/screens/graph/learn/gaps';
import { QUICK_NAV_EMPTY, QUICK_NAV_TABS } from '../src/app/screens/graph/learn/lists';
import {
  drillRoute,
  tonightModel,
  TONIGHT_COPY,
  type TonightModel,
} from '../src/app/screens/graph/learn/tonight';
import { zoomButtons } from '../src/app/screens/graph/mapSettings';
import { MapTools, ToolList, toolGroups, type MapTool } from '../src/app/screens/graph/MapTools';
import { HIDDEN_NAME } from '../src/app/screens/graph/masking';
import { PositionPanel } from '../src/app/screens/graph/overlays/PositionCard';
import {
  CAPTURE_LINK,
  GAP_EMPTY,
  GAP_TITLES,
  GapsBody,
  Lists,
  ListsPanel,
  QuickNavList,
  TONIGHT_DRILL_TITLE,
  TonightBody,
  focusFromList,
  gapTabName,
  gapTitle,
  gapTotal,
  recallHides,
  rehearseTonight,
} from '../src/app/screens/graph/QuickNav';
import { buildSmokeHook } from '../src/app/screens/graph/smokeHook';
import { Library } from '../src/app/ui/icons';
import type { ActionItem } from '../src/app/ui/kit/ActionBar';
import { refreshIfStale, STALE_ON_SHOW_MS } from '../src/app/ui/useWallClock';
import {
  createGraphStore,
  GraphStoreProvider,
  type GraphStore,
} from '../src/app/screens/graph/useGraphStore';
import type { FocusAreaModel, RehearseSuggestion } from '../src/app/screens/today/todayLogic';
import { createHarness, reviewed, seedView, T0, T0_MS, withSrs } from './helpers/graphHarness';
import { walkFiles } from './helpers/walk';

// The filled-button table renders StageModes: a NodeToolbar is a portal into the
// React Flow renderer (nothing to portal into on the server), so it renders its
// card in place here (the hover card).
vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>();
  return { ...actual, NodeToolbar: ({ children }: { children?: ReactNode }) => children ?? null };
});

// The Tonight tab reads Today's live queries (Dexie): a fixed suggestion
// (Dogfight, Half Guard Bottom) stands in for them.
vi.mock('../src/app/screens/today/todayHooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/screens/today/todayHooks')>();
  return {
    ...actual,
    useRehearseSuggestion: () => ({
      technique: {
        id: 'dogfight',
        name: 'Dogfight',
        position_id: 'half_guard_bottom',
        trigger: null,
      },
      positionName: 'Half Guard Bottom',
      ease: 2.5,
      due: true,
      aGame: true,
    }),
    useFocusAreas: () => [],
  };
});

// The technique detail's data hooks and heavy tabs are stubbed: the cases
// below pin the two additive props, not the tabs' content.
vi.mock('../src/app/db/repo', () => ({
  useConcepts: () => [],
  useSiblings: () => [],
  useTechnique: () => undefined,
}));
vi.mock('../src/app/screens/technique/StepsTab', () => ({
  StepsTab: () => <div>STEPS-TAB</div>,
}));
vi.mock('../src/app/screens/technique/VideoTab', () => ({
  VideoTab: () => <div>VIDEO-TAB</div>,
}));

const { TechniqueDetailView } = await import('../src/app/screens/technique/TechniqueDetail');

// ─── Fixtures ────────────────────────────────────────────────────────────────

const view = seedView();
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GRAPH_DIR = join(ROOT, 'src/app/screens/graph');
const src = (rel: string): string => readFileSync(join(GRAPH_DIR, rel), 'utf8');

const NO_RUNNER: EffectRunner = { run() {}, dispose() {} };
const storeOf = (state: GraphUi): GraphStore =>
  createGraphStore(NO_RUNNER, { getView: () => view, initial: state });

function render(node: ReactNode, state: GraphUi = INITIAL): string {
  return renderToStaticMarkup(
    <GraphStoreProvider store={storeOf(state)}>
      <ReactFlowProvider>{node}</ReactFlowProvider>
    </GraphStoreProvider>,
  );
}

const count = (html: string, needle: string): number => html.split(needle).length - 1;

/** The real composed reducer from a landed map (the §2.1 invariants hold after every step). */
function landed(init: Partial<GraphUi>, actions: readonly GraphAction[]): GraphUi {
  const h = createHarness(view, { ready: true, layoutStatus: 'ready', ...init }, { ms: T0_MS });
  for (const a of actions) h.dispatch(a);
  return h.state();
}
const stateAfter = (...actions: GraphAction[]): GraphUi => landed({}, actions);
const desktopAfter = (...actions: GraphAction[]): GraphUi => landed({ isDesktop: true }, actions);

const tour = (): GraphUi =>
  stateAfter({
    type: 'tour/start',
    startId: 'half_guard_bottom',
    targetId: 'mount',
    origin: 'pick',
  });

// ─── One filled primary per screen body (plan §3.1, owner decision O4) ──────

/** The words of what `.k-fab, .k-btn--primary, [data-primary]` match. */
function filledPrimaries(html: string): string[] {
  const filled = /\sdata-primary[=\s>]|\sclass="[^"]*\b(?:k-fab|k-btn--primary)\b/;
  return [...html.matchAll(/(<(button|a)\b[^>]*>)([\s\S]*?)<\/\2>/g)]
    .filter((m) => filled.test(m[1] ?? ''))
    .map((m) => (m[3] ?? '').replace(/<[^>]*>/g, ''));
}

/**
 * What a state puts on the screen, as GraphScreen does: what stands on the map
 * (StageModes: the card in hand, the chips, the legend, the recall HUD), then a
 * phone's sheets (the step card and the results, whose bodies the desktop's
 * panel shares; the lists) or the desktop's panel.
 */
function bodyHtml(ui: GraphUi): string {
  const modes = <ModePanel view={view} onVideo={noop} />;
  const panel = panelOf(ui, view);
  const beside = ui.isDesktop ? (
    <>
      {panel.kind === 'lists' && <ListsPanel view={view} />}
      {panel.kind === 'mode' && modes}
      {panel.kind === 'position' && <PositionPanel view={view} id={panel.id} />}
    </>
  ) : (
    <>
      {(ui.tour !== null || ui.quiz?.done === true) && modes}
      {ui.quickNav && ui.quiz === null && <ListsPanel view={view} />}
    </>
  );
  return render(
    <MemoryRouter>
      <StageModes
        view={view}
        nowIso={T0}
        topPx={56}
        rowPx={0}
        cover={null}
        onRowHeight={noop}
        onDockHeight={noop}
      />
      {beside}
    </MemoryRouter>,
    ui,
  );
}

const TONIGHT: GraphAction[] = [
  { type: 'quickNav/set', open: true },
  { type: 'quickNav/tab', tab: 'tonight' },
];
const FOCUS_HGB: GraphAction = { type: 'focus/set', id: 'half_guard_bottom' };
const PREVIEW_MOUNT: GraphAction = { type: 'node/longPress', id: 'mount' };
const RECALL: GraphAction = { type: 'recall/toggle' };
const PROMPT: GraphAction = { type: 'node/tap', id: 'entry_to_slx' };
const ARRANGE: GraphAction = { type: 'arrange/set', on: true };
const CHAIN: GraphAction = { type: 'chain/toggle' };
const TAP_HGB: GraphAction = { type: 'node/tap', id: 'half_guard_bottom' };
const START_TOUR: GraphAction = {
  type: 'tour/start',
  startId: 'half_guard_bottom',
  targetId: 'mount',
  origin: 'pick',
};
const NAV_TONIGHT: GraphAction = {
  type: 'deeplink',
  link: { hashId: null, conceptIds: [], sheet: null, nav: 'tonight' },
};

describe('one filled primary per screen body (O4): every reachable mode combination', () => {
  const CASES: [string, GraphAction[], string[]][] = [
    ['idle: the map is the screen, nothing filled', [], []],
    ['a position in hand: its actions are equals', [TAP_HGB], []],
    ['focus: nothing filled', [FOCUS_HGB], []],
    ['focus + preview: Rehearse', [FOCUS_HGB, PREVIEW_MOUNT], ['Rehearse']],
    ['an end to pick: the map is what to tap', [CHAIN], []],
    ['a path’s end to pick', [FOCUS_HGB, { type: 'focus/pathTo', on: true }], []],
    [
      'focus + preview, then a recall prompt: the card replaces the preview',
      [FOCUS_HGB, PREVIEW_MOUNT, RECALL, PROMPT],
      ['Reveal'],
    ],
    [
      'a recall prompt, then a preview: the path waits for the card',
      [RECALL, FOCUS_HGB, PROMPT, PREVIEW_MOUNT],
      ['Reveal'],
    ],
    ['Tonight’s list: Rehearse chain', [...TONIGHT], ['Rehearse chain']],
    ['focus, then the lists: Rehearse chain', [FOCUS_HGB, ...TONIGHT], ['Rehearse chain']],
    ['tour ask: Reveal', [START_TOUR], ['Reveal']],
    ['tour shown: Next', [START_TOUR, { type: 'tour/reveal' }], ['Next']],
    ['quiz asked: nothing to press but the map', [{ type: 'quiz/start' }], []],
    [
      'quiz picked: Next',
      [{ type: 'quiz/start' }, { type: 'quiz/pick', positionId: 'mount' }],
      ['Next'],
    ],
    [
      'recall card shown: Got it / Missed are tints',
      [RECALL, PROMPT, { type: 'recall/reveal' }],
      [],
    ],
    ['arrange: Done', [ARRANGE], ['Done']],
  ];
  it.each(CASES)('a phone, %s', (_name, actions, only) => {
    expect(filledPrimaries(bodyHtml(stateAfter(...actions)))).toEqual(only);
  });

  it.each(CASES)('a desktop, %s', (_name, actions, only) => {
    expect(filledPrimaries(bodyHtml(desktopAfter(...actions)))).toEqual(only);
  });

  it('a rehearsal’s results have one, wherever they stand', () => {
    const done: GraphAction[] = [START_TOUR, { type: 'tour/reveal' }, { type: 'tour/finish' }];
    for (const ui of [stateAfter(...done), desktopAfter(...done)]) {
      expect(filledPrimaries(bodyHtml(ui))).toHaveLength(1);
    }
  });

  it('a phone’s lists go when the map asks something', () => {
    expect(filledPrimaries(bodyHtml(stateAfter(...TONIGHT, FOCUS_HGB)))).toEqual([]);
    expect(filledPrimaries(bodyHtml(stateAfter(...TONIGHT, RECALL, PROMPT)))).toEqual(['Reveal']);
    expect(filledPrimaries(bodyHtml(stateAfter(FOCUS_HGB, ...TONIGHT, PREVIEW_MOUNT)))).toEqual([
      'Rehearse',
    ]);
  });

  it('a link to Tonight during a rehearsal shows the lists, with nothing that would drop it', () => {
    const phone = stateAfter(START_TOUR, NAV_TONIGHT);
    expect(filledPrimaries(bodyHtml(phone))).toEqual(['Reveal']);
    expect(bodyHtml(phone)).not.toContain('Rehearse chain');
    // In a desktop's panel they stand in the place of the step until they are closed.
    const desktop = desktopAfter(START_TOUR, NAV_TONIGHT);
    expect(filledPrimaries(bodyHtml(desktop))).toEqual([]);
    const back = desktopAfter(START_TOUR, NAV_TONIGHT, { type: 'quickNav/set', open: false });
    expect(filledPrimaries(bodyHtml(back))).toEqual(['Reveal']);
  });

  it('a desktop’s stay beside the card on the map, whose button is then the filled one', () => {
    const tonight: GraphAction = { type: 'quickNav/tab', tab: 'tonight' };
    const recall = desktopAfter(tonight, RECALL, { type: 'recall/prompt', id: 'entry_to_slx' });
    const beside = bodyHtml({ ...recall, selected: null });
    expect(beside).toContain('Rehearse chain');
    expect(filledPrimaries(beside)).toEqual(['Reveal']);
    // Nothing starts while positions are arranged: the reducer would refuse it.
    const arranging = bodyHtml(desktopAfter(tonight, ARRANGE));
    expect(arranging).toContain('Tonight’s drill');
    expect(arranging).not.toContain('Rehearse chain');
    expect(filledPrimaries(arranging)).toEqual(['Done']);
  });

  it('the rows really reach the combinations they name', () => {
    const both = stateAfter(RECALL, FOCUS_HGB, PROMPT, PREVIEW_MOUNT);
    expect(both.pathPreview).not.toBeNull();
    expect(both.recall.pending?.phase).toBe('ask');
    const replaced = stateAfter(FOCUS_HGB, PREVIEW_MOUNT, RECALL, PROMPT);
    expect(replaced.pathPreview).toBeNull();
    expect(replaced.recall.pending?.id).toBe('entry_to_slx');
    expect(stateAfter(...TONIGHT, RECALL, PROMPT).quickNav).toBe(false);
    expect(stateAfter(FOCUS_HGB, ...TONIGHT, PREVIEW_MOUNT).quickNav).toBe(false);
    const touring = stateAfter(START_TOUR, NAV_TONIGHT);
    expect(touring.tour).not.toBeNull();
    expect(touring.quickNav).toBe(true);
    expect(bodyHtml(touring)).toContain('Tonight’s drill');
    expect(bodyHtml(stateAfter(...TONIGHT))).toContain('Rehearse chain');
  });
});

const QUIZ_DONE: NonNullable<GraphUi['quiz']> = {
  questions: [{ tech: 'dogfight', pos: 'half_guard_bottom', answer: 'back_control' }],
  index: 0,
  opened: null,
  picked: 'back_control',
  results: [{ tech: 'dogfight', picked: 'back_control', correct: true, seq: 1 }],
  startedAtMs: T0_MS,
  done: true,
};

// ─── Keyboard guards (GraphKeys) ─────────────────────────────────────────────

describe('keyboard guards', () => {
  it('chrome: only a surface’s own keys from inside it, never Space / Enter', () => {
    expect(chromeMayUse({ type: 'tour/reveal' }, 'ArrowRight', 'tourCard')).toBe(true);
    expect(chromeMayUse({ type: 'tour/reveal' }, ' ', 'tourCard')).toBe(false);
    expect(chromeMayUse({ type: 'tour/reveal' }, 'Enter', 'tourCard')).toBe(false);
    expect(chromeMayUse({ type: 'tour/reveal' }, 'ArrowRight', null)).toBe(false);
    expect(chromeMayUse({ type: 'navigate', id: 'mount' }, 'ArrowDown', 'tourCard')).toBe(false);
    expect(chromeMayUse({ type: 'recall/toggle' }, 'r', 'tourCard')).toBe(false);
    // The recall card keeps its grade / confidence keys, never Enter / Space
    // (its focused button activates natively) and never map traversal.
    expect(chromeMayUse({ type: 'recall/grade', hit: true }, 'g', 'recallCard')).toBe(true);
    expect(chromeMayUse({ type: 'recall/grade', hit: false, quality: 2 }, '2', 'recallCard')).toBe(
      true,
    );
    expect(chromeMayUse({ type: 'recall/reveal' }, 'Enter', 'recallCard')).toBe(false);
    expect(chromeMayUse({ type: 'navigate', id: 'mount' }, 'ArrowUp', 'recallCard')).toBe(false);
    expect(chromeMayUse({ type: 'tour/next' }, 'ArrowRight', 'recallCard')).toBe(false);
    // The HUD row: quiz and recall keys ('n' next, 'q' end), not traversal.
    expect(chromeMayUse({ type: 'quiz/next' }, 'n', 'hud')).toBe(true);
    expect(chromeMayUse({ type: 'quiz/exit' }, 'q', 'hud')).toBe(true);
    expect(chromeMayUse({ type: 'quiz/next' }, 'Enter', 'hud')).toBe(false);
    expect(chromeMayUse({ type: 'navigate', id: 'mount' }, 'ArrowLeft', 'hud')).toBe(false);
  });

  it('the quiz card is a surface: its n and q work from inside it (review 2026-12-17, A3)', () => {
    /** An element inside the given selector, as `closest` sees it. */
    class InSurface {
      constructor(private readonly at: string) {}
      closest(selectors: string): InSurface | null {
        return selectors.split(',').some((s) => s.trim() === this.at) ? this : null;
      }
    }
    const inside = (at: string): EventTarget => new InSurface(at) as unknown as EventTarget;
    vi.stubGlobal('HTMLElement', InSurface);
    try {
      expect(surfaceOf(inside('.g-quiz'))).toBe('quizCard');
      expect(surfaceOf(inside('.g-hud-panel'))).toBe('hud');
      expect(surfaceOf(inside('.g-recall-card'))).toBe('recallCard');
      expect(surfaceOf(inside('.g-dock'))).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(chromeMayUse({ type: 'quiz/next' }, 'n', 'quizCard')).toBe(true);
    expect(chromeMayUse({ type: 'quiz/exit' }, 'q', 'quizCard')).toBe(true);
    expect(chromeMayUse({ type: 'quiz/next' }, 'Enter', 'quizCard')).toBe(false);
    expect(chromeMayUse({ type: 'recall/toggle' }, 'r', 'quizCard')).toBe(false);
    expect(chromeMayUse({ type: 'navigate', id: 'mount' }, 'ArrowLeft', 'quizCard')).toBe(false);
  });

  it('an unanswered quiz holds back opening a technique (its sheet names the answer)', () => {
    const asking: Pick<GraphUi, 'quiz'> = { quiz: { ...QUIZ_DONE, picked: null, done: false } };
    expect(quizHidesAnswer(asking, { type: 'navigate', id: 'dogfight' }, view)).toBe(true);
    expect(quizHidesAnswer(asking, { type: 'navigate', id: 'mount' }, view)).toBe(false);
    expect(
      quizHidesAnswer(
        { quiz: { ...QUIZ_DONE, done: false } },
        { type: 'navigate', id: 'dogfight' },
        view,
      ),
    ).toBe(false);
    expect(quizHidesAnswer({ quiz: null }, { type: 'navigate', id: 'dogfight' }, view)).toBe(false);
    expect(quizHidesAnswer(asking, { type: 'quiz/next' }, view)).toBe(false);
  });

  it('announce: position and technique lines for the live region, with what is due', () => {
    const idle = { ...INITIAL, expanded: new Set<string>() };
    expect(announce(view, { ...idle, selected: null })).toBe('');
    const pos = view.nodes.get('half_guard_bottom');
    const children = pos?.children ?? [];
    // As many as its badge says: a card never reviewed is due.
    const isDue = (id: string): boolean => view.nodes.get(id)?.srs?.dueToday === true;
    const due = children.filter(isDue).length;
    expect(due).toBeGreaterThan(0);
    expect(announce(view, { ...idle, selected: 'half_guard_bottom' })).toBe(
      `${pos?.name}, position, collapsed, ${children.length} techniques, ${due} due`,
    );
    expect(isDue('dogfight')).toBe(true);
    expect(announce(view, { ...idle, selected: 'dogfight' })).toBe(
      `${view.nodes.get('dogfight')?.name}, technique in ${pos?.name}, due`,
    );
    // None due: not a word of it.
    const rested = new Map(view.nodes);
    for (const id of children) {
      const node = view.nodes.get(id);
      if (node === undefined || node.srs === null) continue;
      rested.set(id, { ...node, srs: { ...node.srs, dueToday: false } });
    }
    const calm = { ...view, nodes: rested };
    expect(announce(calm, { ...idle, selected: 'half_guard_bottom' })).toBe(
      `${pos?.name}, position, collapsed, ${children.length} techniques`,
    );
    expect(announce(calm, { ...idle, selected: 'dogfight' })).toBe(
      `${view.nodes.get('dogfight')?.name}, technique in ${pos?.name}`,
    );
  });

  it('announce never speaks a name the canvas masks: recall prompt, the tour’s ask step', () => {
    const pos = view.nodes.get('half_guard_bottom')?.name ?? '';
    const name = view.nodes.get('entry_to_slx')?.name ?? '';
    // A tap (or an arrow) on a masked disc prompts it — and selects it.
    const asked = stateAfter({ type: 'recall/toggle' }, { type: 'node/tap', id: 'entry_to_slx' });
    expect(asked.selected).toBe('entry_to_slx');
    expect(asked.recall.pending?.phase).toBe('ask');
    const line = announce(view, asked);
    expect(line).toBe(`Hidden technique in ${pos}`);
    expect(line).not.toContain(name);
    // The same words as the disc's masked aria-label.
    const live = render(<GraphKeys view={view} searchRef={{ current: null }} />, asked);
    expect(live).toContain(`>Hidden technique in ${pos}</p>`);
    expect(live).not.toContain(name);
    // Revealed: the name is out, the region may say it.
    const shown = stateAfter(
      { type: 'recall/toggle' },
      { type: 'node/tap', id: 'entry_to_slx' },
      { type: 'recall/reveal' },
    );
    expect(announce(view, shown)).toBe(`${name}, technique in ${pos}, due`);
    // A tour asks its step: selected there (its sheet closed), the region says
    // "hidden" until Reveal.
    const touring = stateAfter(
      { type: 'navigate', id: 'underhook_reversal' },
      { type: 'sheet/close' },
      { type: 'tour/start', startId: 'half_guard_bottom', targetId: 'mount', origin: 'pick' },
    );
    expect(touring.tour?.phase).toBe('ask');
    expect(touring.selected).toBe('underhook_reversal');
    expect(touring.chain.steps[0]?.tech).toBe('underhook_reversal');
    expect(announce(view, touring)).toBe(`Hidden technique in ${pos}`);
    // Its sheet opened, the sheet names it: the step is revealed with it, and
    // the region may say it (adversarial review round 7).
    const looked = stateAfter(
      { type: 'navigate', id: 'underhook_reversal' },
      { type: 'sheet/close' },
      { type: 'tour/start', startId: 'half_guard_bottom', targetId: 'mount', origin: 'pick' },
      { type: 'navigate', id: 'underhook_reversal' },
    );
    expect(looked.tour?.phase).toBe('shown');
    expect(announce(view, looked)).not.toBe(`Hidden technique in ${pos}`);
  });
});

// ─── Bloom marks ─────────────────────────────────────────────────────────────

describe('marksStep: first-run backfill and bloom detection', () => {
  const withMastered: GraphView = withSrs(view, 'dogfight', reviewed(30, 1));
  const none = new Set<string>();

  it('seeds the flag alone when a first run has nothing to mark', () => {
    expect(marksStep(view, { ids: none, seeded: false }, none, none)).toEqual({ kind: 'seed' });
    expect(marksStep(view, { ids: none, seeded: true }, none, none)).toBeNull();
  });

  it('never seeds after this session sent marks (their persistMarks carries the flag)', () => {
    expect(marksStep(view, { ids: none, seeded: false }, new Set(['x']), none)).toBeNull();
  });

  it('first run: every mastered technique is marked silently; seeded: it blooms once', () => {
    expect(marksStep(withMastered, { ids: none, seeded: false }, none, none)).toEqual({
      kind: 'detect',
      ids: [],
      silent: ['dogfight'],
    });
    expect(marksStep(withMastered, { ids: none, seeded: true }, none, none)).toEqual({
      kind: 'detect',
      ids: ['dogfight'],
      silent: [],
    });
    // Already marked, sent this session, or blooming now: nothing again.
    expect(
      marksStep(withMastered, { ids: new Set(['dogfight']), seeded: true }, none, none),
    ).toBeNull();
    expect(
      marksStep(withMastered, { ids: none, seeded: true }, new Set(['dogfight']), none),
    ).toBeNull();
    expect(
      marksStep(withMastered, { ids: none, seeded: true }, none, new Set(['dogfight'])),
    ).toBeNull();
  });
});

// ─── The lists ───────────────────────────────────────────────────────────────

const NONE_HIDDEN = (): boolean => false;
const noop = (): void => undefined;
const listsHtml = (tab: Parameters<typeof Lists>[0]['tab'], hidden = NONE_HIDDEN): string =>
  render(
    <Lists
      view={view}
      tab={tab}
      hidden={hidden}
      onTab={noop}
      onPick={noop}
      onFocus={noop}
      onTour={noop}
    />,
  );

describe('Lists: eight tabs, Gaps and Tonight', () => {
  it('renders all eight tabs, in two rows of four so that none is out of sight', () => {
    const html = listsHtml('gaps');
    expect(count(html, 'role="tab"')).toBe(8);
    expect(QUICK_NAV_TABS).toHaveLength(8);
    for (const tab of QUICK_NAV_TABS)
      expect(html).toMatch(new RegExp(`>${tab.label}(</button>|<span)`));
    expect(html).toContain('class="g-qn-tabs" role="tablist" aria-label="Lists"');
    expect(html).toMatch(/aria-selected="true"[^>]*class="g-qn-tab is-active"[^>]*>Gaps</);
    const tabs = /\.g-qn-tabs \{([^}]*)\}/.exec(src('graph-quicknav.css'))?.[1] ?? '';
    expect(tabs).toMatch(/grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/);
    expect(tabs).not.toMatch(/overflow/);
  });

  it('Gaps: always the three REQ-gaps-2 groups, each headed with its count', () => {
    const gaps = gapItems(view);
    const html = renderToStaticMarkup(
      <GapsBody
        gaps={gaps}
        view={view}
        hidden={NONE_HIDDEN}
        actions={{ onPick: noop, onFocus: noop }}
      />,
    );
    expect(count(html, 'class="g-qn-group"')).toBe(3);
    expect(html).toContain(`>${gapTitle('noOutgoing', gaps.noOutgoing.length)}<`);
    expect(html).toContain(`>${gapTitle('noLeadsTo', gaps.noLeadsTo.length)}<`);
    expect(html).toContain(`>${gapTitle('neverReviewedAGame', gaps.neverReviewedAGame.length)}<`);
    expect(gapTitle('noOutgoing', 3)).toBe('Positions with no technique (3)');
    expect(gapTitle('noLeadsTo', 0)).toBe('Techniques with no leads-to (0)');
    expect(gapTitle('neverReviewedAGame', 12)).toBe('A-game never reviewed (12)');
    // The seed is all new → its A-game techniques are listed, so that group has rows.
    expect(gaps.neverReviewedAGame.length).toBeGreaterThan(0);
    expect(html).not.toContain(GAP_EMPTY.neverReviewedAGame);
    // A group with nothing in it says so instead of disappearing.
    for (const kind of ['noOutgoing', 'noLeadsTo'] as const) {
      if (gaps[kind].length === 0) expect(html).toContain(GAP_EMPTY[kind]);
      else expect(html).not.toContain(GAP_EMPTY[kind]);
    }
  });

  it('Gaps: each empty group shows its own line — no gap at all shows all three', () => {
    const empty: GapItems = { noOutgoing: [], noLeadsTo: [], neverReviewedAGame: [] };
    const html = renderToStaticMarkup(
      <GapsBody
        gaps={empty}
        view={view}
        hidden={NONE_HIDDEN}
        actions={{ onPick: noop, onFocus: noop }}
      />,
    );
    expect(GAP_EMPTY).toEqual({
      noOutgoing: 'Every position has a technique',
      noLeadsTo: 'Every technique leads somewhere',
      neverReviewedAGame: 'All A-game techniques reviewed',
    });
    for (const kind of ['noOutgoing', 'noLeadsTo', 'neverReviewedAGame'] as const) {
      expect(html).toContain(`>${gapTitle(kind, 0)}<`);
      expect(html).toContain(GAP_EMPTY[kind]);
    }
    expect(count(html, 'class="g-qn-item"')).toBe(0);
    expect(Object.values(GAP_TITLES)).toEqual([
      'Positions with no technique',
      'Techniques with no leads-to',
      'A-game never reviewed',
    ]);
    const implicit: GapItems = {
      noOutgoing: [{ id: 'x', name: 'Crucifix', implicit: true, inDegree: 2 }],
      noLeadsTo: [],
      neverReviewedAGame: [],
    };
    const flagged = renderToStaticMarkup(
      <GapsBody
        gaps={implicit}
        view={view}
        hidden={NONE_HIDDEN}
        actions={{ onPick: noop, onFocus: noop }}
      />,
    );
    expect(flagged).toContain('not in library');
    expect(flagged).toContain('2 techniques lead here');
    expect(flagged).toContain(`>${gapTitle('noOutgoing', 1)}<`);
    expect(flagged).not.toContain(GAP_EMPTY.noOutgoing);
    expect(flagged).toContain(GAP_EMPTY.noLeadsTo);
    expect(gapTotal(implicit)).toBe(1);
  });

  it('the Gaps tab carries a neutral count badge = every gap left, and none at zero', () => {
    const gaps = gapItems(view);
    const total = gapTotal(gaps);
    expect(total).toBe(
      gaps.noOutgoing.length + gaps.noLeadsTo.length + gaps.neverReviewedAGame.length,
    );
    expect(total).toBeGreaterThan(0);
    const html = listsHtml('due');
    expect(count(html, 'class="k-badge ')).toBe(1);
    expect(html).toMatch(
      new RegExp(
        `aria-label="${gapTabName(total).replace(/[()]/g, '\\$&')}"[^>]*>Gaps<span class="k-badge k-badge--neutral k-badge--sm"><span class="k-badge__count">${total}</span>`,
      ),
    );
    expect(html).not.toContain('k-badge--accent');
    expect(html).not.toContain('data-primary');
    // Nothing to fix → no badge, and the tab keeps its plain name.
    const bare: GraphView = { ...view, positionIds: [], nodes: new Map(), elements: [] };
    const none = render(
      <Lists
        view={bare}
        tab="due"
        hidden={NONE_HIDDEN}
        onTab={noop}
        onPick={noop}
        onFocus={noop}
        onTour={noop}
      />,
    );
    expect(none).not.toContain('k-badge');
    expect(none).toMatch(/class="g-qn-tab">Gaps<\/button>/);
  });

  it('recall mode masks every technique name the map is hiding', () => {
    const hidden = (id: string): boolean => view.nodes.get(id)?.kind === 'option';
    const html = renderToStaticMarkup(
      <QuickNavList
        view={view}
        tab="all"
        hidden={hidden}
        actions={{ onPick: noop, onFocus: noop }}
      />,
    );
    expect(html).toContain(HIDDEN_NAME);
    expect(html).not.toContain(`>${view.nodes.get('dogfight')?.name}<`);
    const recall = { ...INITIAL.recall, on: true, revealed: new Set(['dogfight']) };
    expect(recallHides(recall, view, 'dogfight')).toBe(false);
    expect(recallHides(recall, view, 'entry_to_slx')).toBe(true);
    expect(recallHides(recall, view, 'half_guard_bottom')).toBe(false);
    expect(recallHides(INITIAL.recall, view, 'entry_to_slx')).toBe(false);
  });

  it('list rows are buttons with a node id (tap navigates, long-press focuses)', () => {
    const html = listsHtml('agame');
    expect(html).toMatch(/<button type="button" class="g-qn-item" data-id="[^"]+"/);
  });

  it('a long-press focuses the row and closes a phone’s lists; a refused focus keeps them', () => {
    const store = storeOf({ ...stateAfter(), quickNav: true, quickNavTab: 'all' });
    focusFromList(store, 'half_guard_bottom');
    expect(store.getState().focus).toEqual({ id: 'half_guard_bottom', degree: 1 });
    expect(store.getState().quickNav).toBe(false);
    // A technique row focuses too, and closes them the same way.
    const tech = storeOf({ ...stateAfter(), quickNav: true, quickNavTab: 'agame' });
    focusFromList(tech, 'dogfight');
    expect(tech.getState().focus?.id).toBe('dogfight');
    expect(tech.getState().quickNav).toBe(false);
    // A running tour refuses focus (the reducer toasts why): the list stays open.
    const touring = storeOf({ ...tour(), quickNav: true, quickNavTab: 'tonight' });
    focusFromList(touring, 'half_guard_bottom');
    expect(touring.getState().focus).toBeNull();
    expect(touring.getState().quickNav).toBe(true);
    // The lists wired to the store send their long-press through it.
    expect(src('QuickNav.tsx')).toMatch(/onFocus=\{\(id\) => focusFromList\(store, id\)\}/);
    expect(src('QuickNav.tsx')).not.toMatch(/onFocus=\{\(id\) => dispatch\(/);
  });

  it('a technique says where it is, unless the list is by position already; a name is never cut', () => {
    const where = (html: string): number => count(html, 'class="g-qn-where"');
    const rows = (html: string): number => count(html, 'class="g-qn-item"');
    const agame = listsHtml('agame');
    expect(rows(agame)).toBeGreaterThan(0);
    expect(where(agame)).toBe(rows(agame));
    expect(where(listsHtml('all'))).toBe(0);
    const css = src('graph-quicknav.css');
    expect(css).not.toMatch(/text-overflow|line-clamp/);
  });
});

describe('Tonight tab', () => {
  const technique = view.nodes.get('dogfight');
  const suggestion = {
    technique: {
      id: 'dogfight',
      name: technique?.name ?? 'Dogfight',
      position_id: 'half_guard_bottom',
      trigger: 'They flatten you',
    },
    positionName: 'Half Guard Bottom',
    ease: 2.5,
    due: true,
    aGame: true,
  } as unknown as RehearseSuggestion;
  // This week's theme: a map position, and a thematic page the map does not draw.
  const areas: FocusAreaModel[] = [
    { name: 'Half Guard Bottom', positionId: 'half_guard_bottom', dueCount: 2, totalCount: 4 },
    { name: 'Escapes', positionId: 'escapes', dueCount: 0, totalCount: 0 },
  ];
  const model = tonightModel(suggestion, areas, true, view);

  it('renders the drill, its two actions and "This week\'s theme"', () => {
    const html = renderToStaticMarkup(
      <TonightBody
        model={model}
        view={view}
        hidden={NONE_HIDDEN}
        actions={{ onPick: noop, onFocus: noop }}
        onRehearse={noop}
      />,
    );
    expect(html).toContain(TONIGHT_COPY.training);
    expect(html).toContain(`>${TONIGHT_DRILL_TITLE}<`);
    expect(html).toContain('>Go</button>');
    expect(html).toContain('Rehearse chain');
    expect(html).toContain(TONIGHT_COPY.areasTitle.replace("'", '&#x27;'));
    expect(html).toContain('2 due · 4 total');
    expect(html).toContain(TONIGHT_COPY.areaEmpty);
    // The thematic page is a static row: nothing to press through to.
    expect(html).toContain('g-qn-item g-qn-item--static');
    // One filled button in the lists: Rehearse chain.
    expect(count(html, 'k-btn--primary')).toBe(1);
  });

  it('no theme ever chosen: the line that sends to Today, no rows', () => {
    const html = renderToStaticMarkup(
      <TonightBody
        model={tonightModel(suggestion, [], true, view)}
        view={view}
        hidden={NONE_HIDDEN}
        actions={{ onPick: noop, onFocus: noop }}
        onRehearse={noop}
      />,
    );
    expect(html).toContain(TONIGHT_COPY.noTheme);
    expect(html).not.toContain('g-qn-item--static');
  });

  it('the drill card: ★ A-game, ! due, ease, position and When (REQ-tonight-1)', () => {
    const html = renderToStaticMarkup(
      <TonightBody
        model={model}
        view={view}
        hidden={NONE_HIDDEN}
        actions={{ onPick: noop, onFocus: noop }}
        onRehearse={noop}
      />,
    );
    const card = html.slice(
      html.indexOf('g-qn-drill'),
      html.indexOf(TONIGHT_COPY.areasTitle.replace("'", '&#x27;')),
    );
    expect(card).toContain('k-badge k-badge--star k-badge--sm');
    expect(card).toMatch(/k-badge--star[^"]*"><svg[^>]*>.*<\/svg>A-game<\/span>/);
    expect(card).toContain('k-mastery k-mastery--due');
    expect(card).toContain('aria-label="Mastery: due"');
    expect(card).toContain('>ease 2.50<');
    expect(card).toContain('>Half Guard Bottom<');
    expect(card).toContain('>When they flatten you<');
    // Neither badge is a filled button: Rehearse chain stays the one.
    expect(card).not.toContain('k-badge--accent');
    const plain = tonightModel({ ...suggestion, aGame: false, due: false }, areas, true, view);
    const quiet = renderToStaticMarkup(
      <TonightBody
        model={plain}
        view={view}
        hidden={NONE_HIDDEN}
        actions={{ onPick: noop, onFocus: noop }}
        onRehearse={noop}
      />,
    );
    expect(quiet).not.toContain('k-badge--star');
    expect(quiet).not.toContain('k-mastery--due');
    expect(quiet).toContain('>ease 2.50<');
  });

  it('no suggestion → the empty line and a Capture link (REQ-tonight-2); recall hides the name', () => {
    const empty = tonightModel(null, [], false, view);
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <TonightBody
          model={empty}
          view={view}
          hidden={NONE_HIDDEN}
          actions={{ onPick: noop, onFocus: noop }}
          onRehearse={noop}
        />
      </MemoryRouter>,
    );
    expect(html).toContain(QUICK_NAV_EMPTY.tonight);
    expect(html).toContain(`>${TONIGHT_DRILL_TITLE}<`);
    expect(html).toMatch(
      new RegExp(`<a class="k-btn k-btn--secondary" href="/capture"[^>]*>${CAPTURE_LINK}</a>`),
    );
    expect(html).not.toContain('k-btn--primary');
    expect(html).not.toContain('Rehearse chain');
    const masked = renderToStaticMarkup(
      <TonightBody
        model={model}
        view={view}
        hidden={() => true}
        actions={{ onPick: noop, onFocus: noop }}
        onRehearse={noop}
      />,
    );
    expect(masked).toContain(HIDDEN_NAME);
  });

  it('Rehearse chain starts the tour with the drilled technique as step 1, or toasts and jumps', () => {
    const tours: [string, string, string][] = [];
    const picks: string[] = [];
    const toasts: string[] = [];
    rehearseTonight(
      model,
      (a, b, steps) => tours.push([a, b, steps[0]?.tech ?? '']),
      (id) => picks.push(id),
      (m) => toasts.push(m),
    );
    const route = drillRoute(view, 'dogfight');
    expect(route).not.toBeNull();
    expect(model.drill?.finishId).toBe(route?.targetId);
    expect(model.drill?.steps).toEqual(route?.steps);
    expect(tours).toEqual([['half_guard_bottom', route?.targetId, 'dogfight']]);
    const noChain: TonightModel = {
      ...model,
      drill: model.drill && { ...model.drill, finishId: null, steps: null },
    };
    rehearseTonight(
      noChain,
      (a, b, steps) => tours.push([a, b, steps[0]?.tech ?? '']),
      (id) => picks.push(id),
      (m) => toasts.push(m),
    );
    expect(toasts).toEqual(['No chain from Half Guard Bottom yet']);
    expect(picks).toEqual(['dogfight']);
    expect(tours).toHaveLength(1);
  });

  it('no chain can start now (a tour runs): Go alone; a card on the map asks: both are quiet', () => {
    const card = (extra: { blocked?: boolean; quiet?: boolean }): string =>
      renderToStaticMarkup(
        <TonightBody
          model={model}
          view={view}
          hidden={() => false}
          actions={{ onPick: noop, onFocus: noop }}
          onRehearse={noop}
          {...extra}
        />,
      );
    const blocked = card({ blocked: true });
    expect(blocked).toContain('>Go<');
    expect(blocked).not.toContain('Rehearse chain');
    expect(blocked).not.toContain('k-btn--primary');
    const quiet = card({ quiet: true });
    expect(quiet).toContain('Rehearse chain');
    expect(quiet).not.toContain('k-btn--primary');
  });

  it('Rehearse chain through the reducer: the tour drills the suggestion itself and logs it', () => {
    const h = createHarness(view, { ready: true, layoutStatus: 'ready' }, { ms: T0_MS });
    const drill = model.drill;
    if (drill?.steps == null || drill.finishId === null || drill.positionId === null) {
      throw new Error('the dogfight drill has a chain');
    }
    h.dispatch({
      type: 'tour/start',
      startId: drill.positionId,
      targetId: drill.finishId,
      origin: 'drill',
      steps: drill.steps,
    });
    expect(h.state().chain.steps[0]?.tech).toBe('dogfight');
    h.dispatch({ type: 'tour/reveal' });
    h.dispatch({ type: 'tour/finish' });
    expect(h.of('recordRehearsal')[0]?.techniqueId).toBe('dogfight');
  });
});

// ─── The band over the map, and the tools behind it ──────────────────────────

describe('GraphToolbar: three controls over the map', () => {
  const props = {
    search: '',
    onSearch: noop,
    onFind: noop,
    searchOff: null,
    results: null,
    filterCount: 0,
    onOpenFilters: noop,
    toolsOpen: false,
    onTools: noop,
  };

  it('a search, the filters, “Tools” in words', () => {
    const html = renderToStaticMarkup(<GraphToolbar {...props} />);
    expect(html).toContain('placeholder="Search the map"');
    expect(html).not.toMatch(/<input[^>]*disabled=""/);
    expect(html).toContain('aria-label="Filters"');
    expect(html).toMatch(/aria-expanded="false"[^>]*>Tools<\/button>/);
  });

  it('the filters that are on are counted, in ink; the tools say they are open', () => {
    const html = renderToStaticMarkup(<GraphToolbar {...props} filterCount={2} toolsOpen />);
    expect(html).toMatch(/class="g-tool is-on" aria-label="Filters, 2 on"/);
    expect(html).toContain('<span class="g-tool__count">2</span>');
    expect(html).toMatch(/aria-expanded="true"[^>]*>Tools<\/button>/);
  });

  it('a hidden name is not to be found: the field says why it is off', () => {
    const off = renderToStaticMarkup(<GraphToolbar {...props} searchOff="Off in recall" />);
    expect(off).toContain('placeholder="Off in recall"');
    expect(off).toMatch(/<input[^>]*disabled=""/);
    // Recall hides the names, and the quiz asks for one (GraphScreen). Few words:
    // on the narrowest phone the field has room for about fifteen letters.
    const screen = src('GraphScreen.tsx');
    expect(screen).toMatch(/ui\.recall\.on\s*\?\s*'Off in recall'/);
    expect(screen).toMatch(/ui\.quiz !== null\s*\?\s*'Off in a quiz'/);
  });
});

describe('the tools: everything else the map can do, in words', () => {
  const ZOOM = { on: false, set: noop };
  const toolsOf = (ui: GraphUi, send: (a: GraphAction) => void = noop): MapTool[] =>
    toolGroups(ui, send, ZOOM).flatMap((group) => group.tools);

  it('four groups, each tool with a name and a line that says what it does', () => {
    const groups = toolGroups(stateAfter(), noop, ZOOM);
    expect(groups.map((g) => [g.name, g.tools.map((t) => t.label)])).toEqual([
      ['Learn', ['Recall mode', 'Fill in the map', 'Mastery lens']],
      ['Flow', ['Chain player']],
      ['Arrange', ['Arrange positions', 'Auto-arrange']],
      ['View', ['Fit to screen', 'Expand all', 'Collapse all', 'Zoom buttons']],
    ]);
    const html = renderToStaticMarkup(<ToolList groups={groups} onDone={noop} />);
    for (const { tools } of groups) {
      for (const tool of tools) {
        expect(html).toContain(`<span class="g-toolrow__name">${tool.label}</span>`);
        expect(html).toContain(`>${tool.hint}</span>`);
      }
    }
    expect(count(html, '<button')).toBe(10);
  });

  it('the panel under the button is headed "Tools", as the sheet is: its groups are one level under it', () => {
    // The map's only other heading is its <h1>. Without this one a screen
    // reader went from level 1 to level 3 (axe: heading-order, on a desktop).
    const html = render(<MapTools open popover anchor={{ current: null }} onClose={noop} />);
    const title =
      /^<div class="g-toolpop" role="group" aria-labelledby="([^"]+)"><h2 id="([^"]+)" class="k-visually-hidden">Tools<\/h2>/.exec(
        html,
      );
    expect(title?.[1]).toBeDefined();
    expect(title?.[1]).toBe(title?.[2]);
    expect([...html.matchAll(/<h([1-6])/g)].map((m) => m[1])).toEqual(['2', '3', '3', '3', '3']);
  });

  it('Arrange waits for a rehearsal or a quiz to end, and says so (review 2026-12-17, A1)', () => {
    const arrangeIn = (ui: GraphUi): MapTool | undefined =>
      toolsOf(ui).find((t) => t.label === 'Arrange positions');
    for (const [what, ui] of [
      ['a rehearsal', stateAfter(START_TOUR)],
      ['a quiz', stateAfter({ type: 'quiz/start' })],
    ] as const) {
      expect(ui.tour !== null || ui.quiz !== null, what).toBe(true);
      expect(arrangeIn(ui)?.disabled, what).toBe(true);
      expect(arrangeIn(ui)?.hint, what).toBe('Not during a rehearsal or a quiz');
      // Asked anyway (the long-press menu): nothing changes, and it says why.
      expect(
        stateAfter(
          ...(what === 'a quiz' ? [{ type: 'quiz/start' } as const] : [START_TOUR]),
          ARRANGE,
        ).arrange,
        what,
      ).toBe(false);
    }
    expect(arrangeIn(stateAfter())?.disabled).not.toBe(true);
    expect(arrangeIn(stateAfter())?.hint).toBe('Drag each one where you want it');
  });

  it('a mode that is on says so, and the same row ends it', () => {
    const sent: GraphAction[] = [];
    const press = (ui: GraphUi, label: string): void => {
      toolsOf(ui, (a) => sent.push(a))
        .find((t) => t.label === label)
        ?.run();
    };
    const rows: [string, GraphUi, GraphAction][] = [
      ['Recall mode', stateAfter(RECALL), { type: 'recall/toggle' }],
      ['Fill in the map', stateAfter({ type: 'quiz/start' }), { type: 'quiz/exit' }],
      ['Mastery lens', stateAfter({ type: 'lens/toggle' }), { type: 'lens/toggle' }],
      ['Chain player', stateAfter(CHAIN), { type: 'chain/toggle' }],
      ['Arrange positions', stateAfter(ARRANGE), { type: 'arrange/set', on: false }],
    ];
    const idle = stateAfter();
    for (const [label, on, ends] of rows) {
      const of = (ui: GraphUi): MapTool | undefined => toolsOf(ui).find((t) => t.label === label);
      expect(of(idle)?.on, label).toBe(false);
      expect(of(on)?.on, label).toBe(true);
      sent.length = 0;
      press(on, label);
      expect(sent, label).toEqual([ends]);
      const html = renderToStaticMarkup(
        <ToolList groups={toolGroups(on, noop, ZOOM)} onDone={noop} />,
      );
      expect(html).toMatch(new RegExp(`aria-pressed="true"[^>]*>(?:(?!</button>).)*${label}`));
      expect(html).toContain('class="g-toolrow__on" aria-hidden="true">On</span>');
    }
    sent.length = 0;
    for (const label of ['Fill in the map', 'Arrange positions', 'Fit to screen']) {
      press(idle, label);
    }
    expect(sent).toEqual([
      { type: 'quiz/start' },
      { type: 'arrange/set', on: true },
      { type: 'camera/request', goal: { kind: 'overview' } },
    ]);
  });

  it('Auto-arrange asks first when positions were placed by hand, and waits while it runs', () => {
    const auto = (ui: GraphUi): MapTool | undefined =>
      toolsOf(ui).find((t) => t.label === 'Auto-arrange');
    expect(auto(stateAfter())?.confirm).toBeUndefined();
    const placed = new Map([
      ['mount', { x: 0, y: 0, source: 'user' as const }],
      ['standing', { x: 24, y: 0, source: 'user' as const }],
      ['closed_guard', { x: 48, y: 0, source: 'auto' as const }],
    ]);
    expect(auto(landed({ layout: placed }, []))?.confirm).toBe(
      'Tap again: 2 positions you placed will move',
    );
    const running = { ...stateAfter(), arranging: { stage: 'collapse' } } as unknown as GraphUi;
    expect(auto(running)?.disabled).toBe(true);
  });

  it('− and + are this device’s choice: a mouse has them, a finger until it asks', () => {
    const asked: boolean[] = [];
    const zoom = (on: boolean) =>
      toolGroups(stateAfter(), noop, { on, set: (v) => asked.push(v) })
        .flatMap((g) => g.tools)
        .find((t) => t.label === 'Zoom buttons');
    expect(zoom(true)?.on).toBe(true);
    zoom(true)?.run();
    zoom(false)?.run();
    expect(asked).toEqual([false, true]);
    expect(zoomButtons.get()).toBeNull();
    expect(src('mapSettings.ts')).toMatch(/return asked \?\? finePointer;/);
  });
});

// ─── Desktop panel ───────────────────────────────────────────────────────────

describe('the desktop mode panel', () => {
  it('shows the step card in the panel while a tour runs, the summary after, nothing idle', () => {
    expect(render(<ModePanel view={view} onVideo={noop} />)).toBe('');
    const running = render(<ModePanel view={view} onVideo={noop} />, tour());
    expect(running).toContain('<div class="k-sheet__header">');
    expect(running).toContain('g-tour-head');
    expect(running).toContain('g-tour-body');
    const done = stateAfter(
      { type: 'tour/start', startId: 'half_guard_bottom', targetId: 'mount', origin: 'pick' },
      { type: 'tour/reveal' },
      { type: 'tour/finish' },
    );
    const summary = render(<ModePanel view={view} onVideo={noop} />, done);
    expect(summary).toContain('Chain complete');
    expect(summary).toContain('g-tour-summary');
    const quiz = render(<ModePanel view={view} onVideo={noop} />, { ...INITIAL, quiz: QUIZ_DONE });
    expect(quiz).toContain('Quiz results');
  });
});

// ─── The sheet's actions on the map ──────────────────────────────────────────

describe('SheetActions: what the map can do with the open thing, each button named', () => {
  const idle = stateAfter();
  const LIBRARY = { label: 'Library', icon: Library, ariaLabel: 'Open in Library', onClick: noop };
  const bar = (id: string, kind: 'technique' | 'position', state: GraphUi = idle): string =>
    render(
      <SheetActions view={view} id={id} kind={kind} last={LIBRARY} label={`Actions for ${id}`} />,
      state,
    );
  /** The words under the icons, in order. */
  const words = (html: string): string[] =>
    [...html.matchAll(/class="k-act"[^>]*>.*?<\/svg>([^<]+)<\/button>/g)].map((m) => m[1] ?? '');

  it('a technique: Rehearse, Focus, Recall, then the sheet’s own; a position has no Recall', () => {
    const technique = bar('underhook_reversal', 'technique');
    expect(words(technique)).toEqual(['Rehearse', 'Focus', 'Recall', 'Library']);
    expect(technique).toContain('role="group" aria-label="Actions for underhook_reversal"');
    expect(technique).toContain('aria-label="Rehearse from here"');
    expect(words(bar('half_guard_bottom', 'position'))).toEqual(['Rehearse', 'Focus', 'Library']);
  });

  it('offers Rehearse only where a chain leads on, and not during a tour, a quiz or arrange', () => {
    for (const id of ['half_guard_bottom', 'standing']) {
      expect(words(bar(id, 'position')), id).toContain('Rehearse');
    }
    for (const id of ['underhook_reversal', 'ankle_pick']) {
      expect(words(bar(id, 'technique')), id).toContain('Rehearse');
    }
    // A submission leads nowhere: no button (the reducer would only say "No chain").
    expect(words(bar('rear_naked_choke', 'technique'))).toEqual(['Focus', 'Recall', 'Library']);
    expect(rehearseBlocked(idle)).toBe(false);
    for (const s of [
      tour(),
      stateAfter({ type: 'quiz/start' }),
      stateAfter({ type: 'arrange/set', on: true }),
    ]) {
      expect(rehearseBlocked(s)).toBe(true);
      expect(words(bar('half_guard_bottom', 'position', s))).not.toContain('Rehearse');
    }
  });

  it('Focus and Recall are switches: they say whether they are on, and the same press leaves', () => {
    const off = bar('dogfight', 'technique');
    expect(off).toMatch(/aria-pressed="false"[^>]*>.*?Focus</);
    expect(off).toMatch(/aria-label="Recall mode" aria-pressed="false"/);
    const on = bar(
      'dogfight',
      'technique',
      stateAfter({ type: 'recall/toggle' }, { type: 'focus/set', id: 'dogfight' }),
    );
    expect(count(on, 'aria-pressed="true"')).toBe(2);
    // Another node's focus is not this one's.
    const other = stateAfter({ type: 'focus/set', id: 'mount' });
    expect(bar('dogfight', 'technique', other)).not.toContain('aria-pressed="true"');
  });

  it('each press is one action of the store', () => {
    const sent: GraphAction[] = [];
    const press = (model: Parameters<typeof sheetActions>[0], label: string): void => {
      sheetActions(model, (a) => sent.push(a))
        .find((item) => item.label === label)
        ?.onClick?.();
    };
    const model = {
      id: 'underhook_reversal',
      kind: 'technique',
      rehearse: true,
      focused: false,
      recall: false,
    } as const;
    press(model, 'Rehearse');
    press(model, 'Focus');
    press({ ...model, focused: true }, 'Focus');
    press(model, 'Recall');
    expect(sent).toEqual([
      { type: 'tour/fromHere', id: 'underhook_reversal' },
      { type: 'focus/set', id: 'underhook_reversal', degree: 1 },
      { type: 'focus/clear' },
      { type: 'recall/toggle' },
    ]);
    // Rehearse through the real reducer, from an open sheet: the tour starts, the sheet closes.
    const h = createHarness(view, { ready: true, layoutStatus: 'ready' }, { ms: T0_MS });
    h.dispatch({ type: 'navigate', id: 'underhook_reversal' });
    expect(h.state().sheet?.id).toBe('underhook_reversal');
    h.dispatch({ type: 'tour/fromHere', id: 'underhook_reversal' });
    expect(h.state().sheet).toBeNull();
    expect(h.state().chain.steps[0]?.tech).toBe('underhook_reversal');
  });

  it('GraphScreen gives it to BOTH sheets from the lazy chunk, their own bar standing in', () => {
    const screen = src('GraphScreen.tsx');
    for (const kind of ['technique', 'position']) {
      expect(screen).toContain(`actionBar={sheetActionBar('${kind}', sheet.id)}`);
    }
    expect(screen).toMatch(
      /const SheetActions = lazy\(\(\) => loadModes\(\)\.then\(\(m\) => \(\{ default: m\.SheetActions \}\)\)\);/,
    );
    expect(screen).toMatch(/<ModeSuspense fallback=\{own\}>\s*<SheetActions /);
    expect(src('PositionSheet.tsx')).toContain(
      'actionBar !== undefined ? actionBar(own, library, barLabel) : own',
    );
  });
});

// ─── Technique sheet: the two additive props (owner decision O3) ─────────────

describe('TechniqueDetailView: initialTab + actionBar', () => {
  const detail = {
    technique: {
      id: 'dogfight',
      position_id: 'half_guard_bottom',
      name: 'Dogfight',
      type: 'sweep',
      leads_to: null,
      trigger: null,
      priority: 1,
      cue: null,
      gi_only: 0,
      in_gameplan: 1,
      notes_md: '',
      sort_order: 0,
      created_at: T0,
      updated_at: T0,
      deleted_at: null,
    },
    position: {
      id: 'half_guard_bottom',
      name: 'Half Guard Bottom',
      kind: 'position',
      type: 'bottom',
      notes_md: '',
      sort_order: 0,
      created_at: T0,
      updated_at: T0,
      deleted_at: null,
    },
    srs: undefined,
    status: 'new',
    sortKey: '',
    concepts: [],
  } as const;
  const detailHtml = (extra: Record<string, unknown>): string =>
    renderToStaticMarkup(
      <MemoryRouter>
        <TechniqueDetailView
          detail={detail as unknown as Parameters<typeof TechniqueDetailView>[0]['detail']}
          siblings={[]}
          positionsById={new Map()}
          context="sheet"
          onNavigate={noop}
          onEdit={noop}
          onClose={noop}
          {...extra}
        />
      </MemoryRouter>,
    );

  it('defaults to Steps and to its own actions', () => {
    const html = detailHtml({});
    expect(html).toContain('STEPS-TAB');
    expect(html).not.toContain('VIDEO-TAB');
    expect(html).toContain('role="group" aria-label="Actions for Dogfight"');
    expect(html).not.toContain('data-extra');
  });

  it('opens on the Video tab; a host’s bar takes the place of its own, under the title', () => {
    const html = detailHtml({
      initialTab: 'video',
      actionBar: (_own: ReactNode, last: ActionItem, label: string) => (
        <b data-extra={last.label} title={label}>
          x
        </b>
      ),
    });
    expect(html).toContain('VIDEO-TAB');
    expect(html).not.toContain('STEPS-TAB');
    expect(html).toContain('<b data-extra="Edit" title="Actions for Dogfight">x</b>');
    expect(html).not.toContain('k-acts');
    expect(html.indexOf('data-extra')).toBeGreaterThan(
      html.indexOf('<h2 class="k-sheethead__title">Dogfight</h2>'),
    );
  });
});

// ─── Smoke hook (REQ-smoke-1) ────────────────────────────────────────────────

describe('smoke hook: the Phase 2 fields', () => {
  it('reads focus / recall / tour / quiz / lens live and marks() through its dep', async () => {
    let state: GraphUi = tour();
    const hook = buildSmokeHook({
      getState: () => state,
      dispatch: noop,
      positionIds: () => view.positionIds,
      childrenOf: (id) => view.nodes.get(id)?.children ?? [],
      errors: [],
      marks: () => Promise.resolve(new Set(['dogfight'])),
    });
    expect(hook.tour).toEqual({ index: 0, phase: 'ask' });
    expect(hook.focus).toBeNull();
    expect(hook.quiz).toBeNull();
    expect(hook.lens).toBe(false);
    state = {
      ...INITIAL,
      focus: { id: 'mount', degree: 2 },
      recall: { ...INITIAL.recall, on: true, revealed: new Set(['dogfight']) },
      quiz: { ...QUIZ_DONE, index: 0 },
      lens: true,
    };
    expect(hook.focus).toEqual({ id: 'mount', degree: 2 });
    expect(hook.recall).toEqual({ on: true, revealed: ['dogfight'] });
    expect(hook.quiz).toEqual({ index: 0 });
    expect(hook.lens).toBe(true);
    expect(hook.tour).toBeNull();
    await expect(hook.marks()).resolves.toEqual(['dogfight']);
  });

  it('names where a first open with no remembered home lands (view.homeSuggestion)', () => {
    const base = {
      getState: () => INITIAL,
      dispatch: noop,
      positionIds: () => view.positionIds,
      childrenOf: (id: string) => view.nodes.get(id)?.children ?? [],
      errors: [],
    };
    expect(buildSmokeHook(base).homeSuggestion).toBeNull();
    expect(buildSmokeHook({ ...base, homeSuggestion: () => 'mount' }).homeSuggestion).toBe('mount');
    expect(src('GraphScreen.tsx')).toContain(
      'homeSuggestion: () => viewRef.current.homeSuggestion,',
    );
  });
});

// ─── Source guards ───────────────────────────────────────────────────────────

describe('bundle split and wiring (source guards)', () => {
  const screen = src('GraphScreen.tsx');

  it('GraphScreen reaches the modes, the lists, the tools, the search, the keys only through import()', () => {
    const lazyOnes = ['GraphModes', 'QuickNav', 'GraphKeys', 'MapTools', 'MapSearch', 'keyboard'];
    for (const mod of lazyOnes) {
      expect(screen, mod).not.toMatch(new RegExp(`^import (?!type)[^;]*from '\\./${mod}';`, 'm'));
    }
    expect(count(screen, "import('./GraphModes')")).toBe(1);
    for (const mod of ['QuickNav', 'GraphKeys', 'MapTools', 'MapSearch']) {
      expect(count(screen, `import('./${mod}')`), mod).toBe(1);
    }
    // The band and the pills are the first view's: on the load path.
    expect(screen).toMatch(/^import \{ GraphToolbar \} from '\.\/GraphToolbar';/m);
    expect(screen).toMatch(/^import \{ MapPills \} from '\.\/overlays\/MapPills';/m);
  });

  it('the flow-space modes are the mastered rings alone', () => {
    const modes = src('GraphModes.tsx');
    expect(modes).not.toMatch(/from '\.\/overlays\/OverlayLayer'/);
    expect(modes).toContain('return <Blooms view={view} />;');
  });

  it('the camera, the free-bottom channel and the arrows read one resolver of what covers the map', () => {
    expect(screen).toMatch(/<GraphCanvas[\s\S]*?coverOf=\{covers\}/);
    expect(screen).toMatch(/<StageModes[\s\S]*?cover=\{covers\(ui\)\}/);
    expect(screen).toMatch(/\(s\) => coverOf\(s, view, tourCard, dockPx\)/);
    const canvas = src('GraphCanvas.tsx');
    expect(canvas).toContain('const cover = coverOf(ui);');
    expect(src('overlays/Wedges.tsx')).toContain('freeBottomPx(size.h, cover, isDesktop)');
    // The peek lift over the pills reads the same one.
    expect(canvas).toContain('sheetLiftPx(cover, ui.isDesktop)');
    expect(src('motion/CameraDriver.tsx')).toContain('cover: coverRef.current(ui)');
  });

  it('what changes with each tap is written on the one element that reads it', () => {
    // A custom property is inherited: on <html> or on the stage, a new value
    // restyles every station and every line (graph:perf S4, the tap budget).
    expect(src('GraphModes.tsx')).toContain('liftToasts(');
    for (const file of walkFiles(GRAPH_DIR).filter((f) => /\.tsx?$/.test(f))) {
      expect(src(file), file).not.toMatch(/documentElement/);
    }
    const canvas = src('GraphCanvas.tsx');
    const writes = [...canvas.matchAll(/(\w+)\?\.style\.setProperty\('(--[\w-]+)'/g)];
    expect(writes.map((m) => [m[1], m[2]])).toEqual([
      // The toolbar's height: not a thing a tap changes.
      ['stage', '--g-top'],
      ['pills', '--g-sheet-lift'],
    ]);
    expect(canvas).toContain(".querySelector<HTMLElement>('.g-pills')");
  });

  it('the graph runs on the shared wall clock: one instant for the view and every encoding', () => {
    // plan §5.3 / §4.4: a view stamped inside the Dexie querier kept
    // yesterday's due pulses and fades on a graph left open past midnight.
    expect(screen).toContain("import { useWallClock } from '../../ui/useWallClock';");
    expect(screen).toMatch(
      /const nowIso = useWallClock\(\)\.toISOString\(\);\s*const view = useGraphView\(nowIso\);/,
    );
    expect(screen).toContain('<GraphMap view={view} nowIso={nowIso} />');
    expect(screen).not.toMatch(/viewStamp|new WeakMap<GraphView, string>/);
    const data = src('useGraphData.ts');
    expect(data).not.toContain('new Date(');
    expect(data).toMatch(
      /useMemo\(\s*\(\) => \(rows === undefined \? undefined : graphViewAt\(rows, nowIso\)\),\s*\[rows, nowIso\]/,
    );
  });

  it('the wall clock refreshes a stale `now` when the kept-alive graph shows again', () => {
    // App's <Activity> tears useWallClock's effect down on hide (no timer, no
    // listener) and keeps its state: the re-run on show must not leave the
    // graph on the instant it was hidden at. The shared clock hands it the
    // app's instant, or a fresh one when that is stale too — live, with a
    // real <Activity>, in tests/wall-clock.test.tsx (review round 5).
    const hiddenAt = new Date('2026-07-09T12:00:00.000Z');
    const soon = hiddenAt.getTime() + STALE_ON_SHOW_MS - 1;
    expect(refreshIfStale(hiddenAt, soon)).toBe(hiddenAt); // same object: no render
    const nextDay = hiddenAt.getTime() + 20 * 3_600_000;
    expect(refreshIfStale(hiddenAt, nextDay).getTime()).toBe(nextDay);
  });

  it("home resolves remembered → Today's suggestion → fit all (plan §4.3 / §9 #5)", () => {
    expect(src('motion/CameraDriver.tsx')).toMatch(
      /resolveHomeId\(readHomeId\(\), viewRef\.current\.homeSuggestion, \(id\) => ui\.layout\.has\(id\)\)/,
    );
    // The graph derives it with Today's own function, off the load path of todayLogic.
    const data = src('graphData.ts');
    expect(data).toContain("import { pickSuggestion } from '../today/suggestion';");
    expect(data).not.toContain('todayLogic');
  });

  it('graph.css never styles a bare .g-hud (the learning HUD row shares the class)', () => {
    const css = src('graph.css');
    expect(css).not.toMatch(/(^|\n|,)\s*\.g-hud\s*[{,]/);
    expect(css).toContain('.react-flow__panel.g-hud {');
  });

  it('the Phase 1 hosts and the chain player are gone', () => {
    const files = ['TechniqueSheetHost.tsx', 'PositionSheetHost.tsx', 'ChainPlayerOverlay.tsx'];
    for (const f of files) expect(() => src(f), f).toThrow();
    expect(src('PositionSheet.tsx')).not.toMatch(/export function PositionSheet\(/);
  });
});
