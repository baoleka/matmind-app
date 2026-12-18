/**
 * The address bar under random use (adversarial review rounds 8 to 10 found
 * their URL defects this way; the probes are archived in
 * ~/.claude/plans/matmind-specs/backlog-sweep/). Seeded sequences of taps,
 * sheets, recall, tours, quizzes, filters (concepts, a type, a search,
 * Clear filters), collapses and expansions, links from other screens (some
 * naming techniques off the game plan or a position not synced yet), syncs
 * that bring them (one that comes while another screen shows reaches the
 * graph after its next show's read, as the screen's data effects re-mount
 * then), Activity shows, Back and Forward (one across router
 * entries read again as a link, as the screen reads it), in the world of
 * tests/helpers/historyWorld.ts (the real reducer and effect runner over a
 * fake history), the tab bar's bare `/graph`, another screen and a Back the
 * hidden graph never sees included, and a view that knows a concept the
 * others do not, each sync dispatched as the screen dispatches it. Half the
 * seeds start cold on a link as the screen does — its mount read, perhaps a
 * tap, a quick-nav pick or a quiz before the data, then `ready`, from a
 * stored layout or with the first layout still running, which then lands
 * between the fourth step and the forty-fourth (rounds 11 to 13: that window
 * went unexercised, then half its seeds never landed). After every step:
 * - the store invariants hold (`invariantViolations`);
 * - the filter holds only concepts the view knows, and once the layout is
 *   ready nothing the view could land stays parked;
 * - a sync opens no cluster but what its landing opens: the position of the
 *   target it lands, and the positions holding the matches of a concept it
 *   lands, every one of them (rounds 16-18: a prune or a late landing
 *   re-opened clusters the learner had collapsed);
 * - a location read (a link, an Activity show, Back or Forward, seen by the
 *   graph or not) opens only what it names: its target's position and the
 *   positions holding the matches of the concepts it adds to the selection,
 *   every one of them (rounds 18-20: one naming only concepts not synced yet
 *   bulk-opened the type's clusters on the way; a Back expanded every match).
 *   Focus mode, which no step here enters, re-centres on a Back's navigation;
 * - with nothing of it parked, a location read leaves the bar saying what the
 *   graph shows (round 21), and a Back or Forward whose one layer is a target
 *   the view lacks parks it (round 23);
 * - re-reading an in-sync bar (an Activity show) changes nothing on screen;
 * - a Back or Forward never makes the runner move in history itself;
 * - an action from an in-sync bar never leaves it naming `#<id>` that the
 *   canvas masks, nor does a Back or Forward once laid out, the selection's
 *   or another (round 22);
 * - an action other than a link read (`ready`, `deeplink`, `popstate`) leaves
 *   an in-sync bar in sync (`urlForState`): a parked link's landing, on the
 *   first layout or a reconcile, included;
 * - an action that closes a sheet never leaves its pushed entry current.
 * Not asserted (known, low): a Back can be dead
 * (1) after a quiz held a read onto a sheet's pushed entry — a Forward, or
 *     the Activity show after a hidden Back (Android too): the entry is
 *     rewritten without its sheet, and once the quiz ends a Back off it has
 *     nothing to close (round 27);
 * (2) after a Forward onto a sheet's entry whose technique has left the view;
 * (3) after a landing swapped a pushed sheet for the link's own;
 * (4) after a read left a sheet open on the entry under that sheet's own
 *     pushed one — a `#<technique>` the graph wrote when the sheet closed,
 *     read back by a Forward or an Activity show, or a sheet a hidden
 *     traversal carried there (a position's too): the read's own rewrite
 *     names the sheet, so the entry reads the same as the pushed one above
 *     it (rounds 25-27; a `#<technique>` form kept on such an entry lost the
 *     sheet a Back should restore);
 * (5) after a re-tap of the Graph tab while on the graph, which duplicates the
 *     entry or, with a sheet open, replaces the sheet's own (the router
 *     compares its location, which the graph's writes do not move; round 27).
 * In each, the entry the Back lands on reads the same as the one it leaves.
 */
import { describe, expect, it } from 'vitest';
import type { GraphView } from '../src/app/screens/graph/graphData';
import {
  selectDimIds,
  type GraphAction,
  type GraphUi,
  type LayoutRow,
  type SkeletonResult,
} from '../src/app/screens/graph/graphStore';
import { layoutSkeleton } from '../src/app/screens/graph/layout/skeleton';
import { skeletonInput } from '../src/app/screens/graph/layout/skeletonData';
import { layoutFromResult, positionOf, rowsFor } from '../src/app/screens/graph/store/helpers';
import { structureKey } from '../src/app/screens/graph/useGraphModel';
import { nameMasked } from '../src/app/screens/graph/masking';
import { parseDeepLink, urlForState } from '../src/app/screens/graph/urlState';
import { historyWorld } from './helpers/historyWorld';
import { T0, invariantViolations, seedView } from './helpers/graphHarness';

const V0 = seedView();
const OFF = new Set(['dogfight', 'kimura', 'knee_shield_recovery']);
/** turtle_attack not synced yet, three techniques off the game plan. */
const V1 = seedView(T0, (s) => ({
  ...s,
  positions: s.positions.filter((p) => p.id !== 'turtle_attack'),
  techniques: s.techniques
    .filter((t) => t.position_id !== 'turtle_attack')
    .map((t) => (OFF.has(t.id) ? { ...t, in_gameplan: 0 } : t)),
}));
/** A concept the links name that V0 and V1 do not know, synced here: a parked one lands. */
const V2 = seedView(T0, (s) => {
  const base = s.concepts[0];
  if (base === undefined) throw new Error('the seed has no concept');
  const link = s.technique_concepts[0];
  if (link === undefined) throw new Error('the seed links no concept');
  return {
    ...s,
    concepts: [...s.concepts, { ...base, id: 'ghost', name: 'Ghost' }],
    technique_concepts: [...s.technique_concepts, { ...link, concept_id: 'ghost' }],
  };
});
const VIEWS = [V0, V1, V2];
const HGB = 'half_guard_bottom';
const TECHS = [
  ...(V0.nodes.get(HGB)?.children ?? []),
  'kimura',
  'americana_to_gift_wrap',
  'mount_transition',
];
const POSITIONS = [HGB, 'mount', 'side_control_top', 'back_control', 'turtle_attack'];
const ALL = [...TECHS, ...POSITIONS];
const LINKS = [
  '/graph#turtle_attack',
  '/graph?t=dogfight',
  '/graph?t=dogfight#dogfight',
  '/graph?concept=kuzushi&t=kimura',
  '/graph?nav=tonight#turtle_attack',
  '/graph#mount',
  '/graph?p=turtle_attack#turtle_attack',
  '/graph?concept=ghost#turtle_attack',
  '/graph?concept=ghost&p=turtle_attack#turtle_attack',
  '/graph?concept=ghost,kuzushi#mount',
  // A concept-only link (round 15: a chip before `ready` emptied it, and the
  // link stayed parked for the next sync to pour into the filter).
  '/graph?concept=kuzushi',
  // Only a concept not synced yet (round 17: the learner's chips stayed and
  // joined it), and a sheet that is not the `#id` (a quiz lands the `#id`).
  '/graph?concept=ghost',
  '/graph?t=dogfight#turtle_attack',
  // The tab bar's bare link (round 12: no location read asked for nothing).
  '/graph',
];
const LINK_READS = new Set<GraphAction['type']>(['ready', 'deeplink', 'popstate']);
const SEEDS = 150;
const STEPS = 120;

/** mulberry32: a small seeded generator, so a failure replays from its seed. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The positions holding a match of `ui`'s filter on `view` (none without a filter). */
function holders(ui: GraphUi, view: GraphView): Set<string> {
  const out = new Set<string>();
  for (const id of selectDimIds(ui, view) ?? []) {
    const parent = view.nodes.get(id)?.parent;
    if (parent !== null && parent !== undefined) out.add(parent);
  }
  return out;
}

const hashOf = (bar: string): string | null =>
  parseDeepLink({ hash: new URL(bar, 'https://matmind.test').hash, search: '' }).hashId;

/** What the fuzz computes once: each view's skeleton, and V0's layout as stored rows. */
interface Prepared {
  readonly skeletons: ReadonlyMap<GraphView, SkeletonResult>;
  readonly storedRows: readonly LayoutRow[];
}

/** The defects one seed's run hits, each with the trail that led to it. */
function run(seed: number, { skeletons, storedRows }: Prepared): string[] {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  // An even seed starts cold, as the screen does: its mount read of the link,
  // perhaps a tap before the data, then `ready` (a stored layout for some,
  // else the first layout still running).
  const cold = seed % 2 === 0;
  const start = cold ? pick(LINKS) : '/graph';
  const w = historyWorld(V0, start, cold ? {} : { ready: true, layoutStatus: 'ready' });
  const trail: string[] = [cold ? `cold ${start}` : 'warm'];
  const found: string[] = [];
  const note = (what: string) =>
    found.push(`seed ${seed}: ${what} — ${trail.slice(-8).join(' → ')}`);
  const landAt = 4 + Math.floor((r() * STEPS) / 3);
  /**
   * The first layout's reply, for the skeleton run still waiting (a reconcile
   * meanwhile starts a new one, round 12: replaying the first run's stamp
   * left half the cold seeds unlaid).
   */
  const firstLayout = (): GraphAction | null => {
    const s = w.state();
    const result = skeletons.get(w.view());
    if (s.layoutStatus !== 'loading' || s.arranging !== null || result === undefined) return null;
    return { type: 'layout/ready', intent: s.layoutIntent, result };
  };
  let synced = w.bar() === urlForState(w.state());

  /** What a re-read of an in-sync bar must leave as it is: what the screen shows. */
  const shown = (s: GraphUi): string =>
    JSON.stringify([
      s.selected,
      s.sheet?.kind,
      s.sheet?.id,
      s.filters.conceptIds,
      s.quickNav && s.quickNavTab,
    ]);
  const check = (
    kind: 'act' | 'traverse' | 'read' | 'reread',
    a: GraphAction | null,
    go: () => void,
    href?: string,
  ): void => {
    const before = w.state();
    const at = w.index();
    const backs = w.ownBacks();
    const entriesBefore = w.entries();
    go();
    trail.push(a === null ? kind : a.type);
    const s = w.state();
    const view = w.view();
    const wasSynced = synced;
    const onGraph = new URL(w.bar(), 'https://matmind.test').pathname === '/graph';
    synced = onGraph && w.bar() === urlForState(s);
    for (const broken of invariantViolations(s)) note(`store invariant: ${broken}`);
    // The filter only holds concepts the view knows, and once laid out nothing
    // the view could land stays parked (rounds 12 to 15).
    const knows = (id: string): boolean => view.concepts.some((c) => c.id === id);
    const unknown = s.filters.conceptIds.filter((id) => !knows(id));
    if (unknown.length > 0)
      note(`the filter holds ${unknown.join(',')}, which the view does not know`);
    if (a?.type === 'structure/reconcile' || a?.type === 'concepts/reconcile') {
      // What the sync's landing may open: the position of a target (the
      // sheet's or the `#id`'s: a quiz holds the sheet back) once it is no
      // longer parked, and the positions holding the matches of the concepts
      // it lands (rounds 16-18).
      const was = before.pendingDeepLink;
      const still = s.pendingDeepLink;
      const known = before.filters.conceptIds.filter(knows);
      const landed = s.filters.conceptIds.filter((id) => !known.includes(id));
      const brought =
        landed.length === 0
          ? []
          : [...holders({ ...s, filters: { ...s.filters, conceptIds: landed } }, view)];
      const may = new Set(brought);
      for (const target of [was?.sheet?.id ?? null, was?.hashId ?? null]) {
        if (target !== null && still?.sheet?.id !== target && still?.hashId !== target) {
          may.add(positionOf(target, view));
        }
      }
      const opened = [...s.expanded].filter((id) => !before.expanded.has(id) && !may.has(id));
      if (opened.length > 0)
        note(`${a.type} opened ${opened.join(',')}, which no landing asked for`);
      // …and a concept it lands opens every position holding its matches.
      const shut = brought.filter((id) => !s.expanded.has(id));
      if (shut.length > 0) note(`${a.type} landed a concept and left ${shut.join(',')} collapsed`);
    }
    const located = kind === 'read' || kind === 'reread' || kind === 'traverse';
    // …and with nothing of it parked, the bar then says what the graph shows
    // (round 21: Back off a sheet left the base entry's `#id` in the bar).
    if (located && onGraph && s.pendingDeepLink === null && w.bar() !== urlForState(s)) {
      note(`${kind} left the bar at ${w.bar()} while the graph shows ${urlForState(s)}`);
    }
    if (located && onGraph && before.ready && before.layoutStatus === 'ready') {
      // A location read (a link, an Activity show, Back or Forward, seen by
      // the graph or not) opens only what it names: its targets' positions,
      // and the positions holding the matches of the concepts it adds to the
      // selection, every one of them (rounds 18-20).
      // What it named: a link's href, else the entry it landed on as it was
      // before the step (the read as a link after a Back across router entries
      // rewrites it: cloud-lows review round 3).
      const landed = entriesBefore[w.index()]?.slice(2).replace(/ \(pushed\)$/, '');
      const at = new URL(href ?? landed ?? w.bar(), 'https://matmind.test');
      const link = parseDeepLink({ hash: at.hash, search: at.search });
      const added = s.filters.conceptIds.filter((id) => !before.filters.conceptIds.includes(id));
      const brought =
        added.length === 0
          ? new Set<string>()
          : holders({ ...s, filters: { ...s.filters, conceptIds: added } }, view);
      const may = new Set(brought);
      for (const target of [link.sheet?.id ?? null, link.hashId]) {
        if (target !== null) may.add(positionOf(target, view));
      }
      const opened = [...s.expanded].filter((id) => !before.expanded.has(id) && !may.has(id));
      if (opened.length > 0)
        note(
          `${kind} ${at.pathname}${at.search}${at.hash} opened ${opened.join(',')}, which it does not name`,
        );
      const shut = [...brought].filter((id) => !s.expanded.has(id));
      if (shut.length > 0)
        note(
          `${kind} ${at.pathname}${at.search}${at.hash} added a concept and left ${shut.join(',')} collapsed`,
        );
    }
    const popped = entriesBefore[w.index()];
    if (kind === 'traverse' && w.index() !== at && popped !== undefined) {
      // A Back or Forward whose one layer is a target the view lacks parks it,
      // to land when a sync brings it (round 23: a sheet layer with no sheet
      // open parked nothing, and the rewrite forgot the target).
      const where = new URL(popped.slice(2).replace(/ \(pushed\)$/, ''), 'https://matmind.test');
      const link = parseDeepLink({ hash: where.hash, search: where.search });
      const laidBefore = before.ready && before.layoutStatus === 'ready';
      const sheetLayer =
        link.sheet !== null && (before.sheet === null || before.sheet.id !== link.sheet.id);
      const hashLayer =
        link.sheet === null &&
        before.sheet === null &&
        link.hashId !== null &&
        link.hashId !== before.selected;
      const target = link.sheet?.id ?? link.hashId;
      const lacks =
        target !== null && !view.nodes.has(target) && !view.positionIds.includes(target);
      const waits = s.pendingDeepLink?.sheet?.id === target || s.pendingDeepLink?.hashId === target;
      if (onGraph && laidBefore && (sheetLayer || hashLayer) && lacks && !waits) {
        note(`${kind} onto ${where.pathname}${where.search}${where.hash} left ${target} unparked`);
      }
    }
    const parked = s.pendingDeepLink;
    if (parked !== null && s.ready && s.layoutStatus === 'ready') {
      const target = parked.sheet?.id ?? parked.hashId;
      if (
        parked.conceptIds.some(knows) ||
        (target !== null && (view.nodes.has(target) || view.positionIds.includes(target)))
      ) {
        note(`a landable part stays parked: ${JSON.stringify(parked)}`);
      }
    }
    if (!onGraph) return;
    if (kind === 'reread' && wasSynced && shown(s) !== shown(before)) {
      note(`re-reading an in-sync bar changed the screen: ${shown(before)} → ${shown(s)}`);
    }
    if (kind === 'traverse' && w.ownBacks() > backs) note('a Back or Forward made the runner move');
    const hash = hashOf(w.bar());
    if (hash !== null && nameMasked(s, hash, view)) {
      // Selected or not, once laid out (round 22: a Back's parked layer kept a
      // masked `#id`; during the first layout a Back parks its whole entry).
      const laid = s.ready && s.layoutStatus === 'ready';
      if (kind === 'traverse' && (laid || s.selected === hash)) {
        note(`Back or Forward left masked #${hash}`);
      }
      if (kind === 'act' && wasSynced) note(`${a?.type} put masked #${hash} in the bar`);
    }
    if (kind === 'act' && a !== null && !LINK_READS.has(a.type) && wasSynced && !synced) {
      note(`${a.type} left the bar out of sync: ${w.bar()} vs ${urlForState(s)}`);
    }
    if (kind === 'act' && before.sheet !== null && s.sheet === null && w.index() === at) {
      if (w.pushedAt(at)) note(`${a?.type} closed the sheet and left its pushed entry current`);
    }
  };
  const act = (a: GraphAction) => check('act', a, () => w.act(a));
  const CONCEPT_PICKS: readonly (readonly string[])[] = [
    [],
    ['kuzushi'],
    ['ghost'],
    ['ghost', 'kuzushi'],
  ];
  if (cold) {
    // The screen's mount read, perhaps a tap or two before the data (the
    // toolbar, quick-nav and the filters are live), then `ready`.
    check('read', null, () => w.reread());
    const early = (): GraphAction =>
      pick<GraphAction>([
        { type: 'quickNav/set', open: false },
        { type: 'quickNav/set', open: true },
        { type: 'quickNav/tab', tab: 'tonight' },
        { type: 'filters/concept', ids: [...pick(CONCEPT_PICKS)] },
        { type: 'navigate', id: pick(ALL) },
        { type: 'quiz/start' },
      ]);
    for (let i = Math.floor(r() * 3); i > 0; i--) act(early());
    const at = new URL(w.bar(), 'https://matmind.test');
    const link = parseDeepLink({ hash: at.hash, search: at.search });
    const rows = r() < 0.3 ? storedRows : [];
    act({ type: 'ready', rows: [...rows], link, isDesktop: false });
  }
  const stepTech = (): string => w.state().chain.steps[w.state().chain.index]?.tech ?? pick(TECHS);

  const MENU: readonly [number, () => void][] = [
    [3, () => act({ type: 'recall/toggle' })],
    [
      4,
      () => {
        const s = w.state();
        if (!s.recall.on || s.tour !== null || s.quiz !== null || s.chain.mode !== null) return;
        act({ type: 'recall/prompt', id: pick(TECHS) });
      },
    ],
    [3, () => act({ type: 'recall/reveal' })],
    [2, () => act({ type: 'recall/skip' })],
    [6, () => act({ type: 'node/tap', id: pick(ALL) })],
    [6, () => act({ type: 'navigate', id: pick(ALL) })],
    [3, () => act({ type: 'navigate', id: stepTech() })],
    [4, () => act({ type: 'sheet/close' })],
    [2, () => act({ type: 'sheet/openPosition', id: pick(POSITIONS) })],
    [3, () => act({ type: 'peel' })],
    [2, () => act({ type: 'pane/tap' })],
    [2, () => act({ type: 'selection/clear' })],
    [3, () => act({ type: 'tour/fromHere', id: w.state().selected ?? pick(ALL) })],
    [3, () => act({ type: 'tour/reveal' })],
    [3, () => act({ type: 'tour/next' })],
    [1, () => act({ type: 'tour/prev' })],
    [1, () => act({ type: 'tour/loop', on: r() < 0.8 })],
    [1, () => act({ type: 'tour/finish' })],
    [1, () => act({ type: 'tour/closeSummary' })],
    [1, () => act({ type: 'tour/exit' })],
    [1, () => act({ type: 'quiz/start' })],
    [1, () => act({ type: 'quiz/pick', positionId: pick(POSITIONS) })],
    [1, () => act({ type: 'quiz/next' })],
    [1, () => act({ type: 'quiz/exit' })],
    [1, () => act({ type: 'quickNav/set', open: r() < 0.5 })],
    [1, () => act({ type: 'quickNav/tab', tab: r() < 0.5 ? 'tonight' : 'due' })],
    [1, () => act({ type: 'filters/concept', ids: [...pick(CONCEPT_PICKS)] })],
    [1, () => act({ type: 'filters/type', value: pick([null, 'submission', 'sweep']) })],
    [1, () => act({ type: 'filters/search', value: pick(['', 'kimura', 'guard']) })],
    [1, () => act({ type: 'filters/found', ids: pick([null, new Set(['kimura'])]) })],
    [1, () => act({ type: 'filters/show' })],
    [1, () => act({ type: 'filters/clear' })],
    // What the cards and the tools of the map send.
    [2, () => act({ type: 'focus/set', id: pick(ALL) })],
    [1, () => act({ type: 'focus/pathTo', on: r() < 0.8 })],
    [1, () => act({ type: 'preview/set', id: pick(ALL) })],
    [1, () => act({ type: 'focus/clear' })],
    [1, () => act({ type: 'position/close', id: pick(POSITIONS) })],
    [2, () => act({ type: 'overview' })],
    [1, () => act({ type: 'arrange/set', on: r() < 0.4 })],
    [2, () => act({ type: 'collapseAll' })],
    [1, () => act({ type: 'expandAll' })],
    [1, () => act({ type: 'chain/toggle' })],
    [
      3,
      () => {
        // A sync emission, dispatched as the screen does (round 14: the fuzz
        // reconciled on every switch, which the screen does only for a
        // structure change; a concept change sends `concepts/reconcile`).
        const next = pick(VIEWS.filter((view) => view !== w.view()));
        const label: GraphAction =
          structureKey(next) !== structureKey(w.view())
            ? { type: 'structure/reconcile' }
            : { type: 'concepts/reconcile' };
        check('act', label, () => w.sync(next));
      },
    ],
    [
      3,
      () => {
        const href = pick(LINKS);
        check('read', null, () => w.routerPush(href), href);
      },
    ],
    [6, () => check('traverse', null, () => w.back())],
    [4, () => check('traverse', null, () => w.forward())],
    [1, () => check('reread', null, () => w.reread())],
    // Another screen, then a Back the hidden graph never sees (round 12).
    [1, () => check('read', null, () => w.routerPush('/review'))],
    [1, () => check('read', null, () => w.hiddenBack())],
  ];
  const total = MENU.reduce((sum, [weight]) => sum + weight, 0);
  for (let i = 0; i < STEPS; i++) {
    const landing = cold && i >= landAt ? firstLayout() : null;
    if (landing !== null) check('act', landing, () => w.act(landing));
    let k = r() * total;
    for (const [weight, step] of MENU) {
      if (k < weight) {
        step();
        break;
      }
      k -= weight;
    }
    // Shown again, the graph catches up with a sync it missed while hidden:
    // after the show's read, as the screen does (cloud-lows review round 3).
    const missed = w.missedSync();
    if (missed !== null && new URL(w.bar(), 'https://matmind.test').pathname === '/graph') {
      const label: GraphAction =
        structureKey(missed) !== structureKey(w.view())
          ? { type: 'structure/reconcile' }
          : { type: 'concepts/reconcile' };
      check('act', label, () => w.catchUp());
    }
  }
  return found;
}

describe('the address bar under random use', () => {
  it(`${SEEDS} seeded runs of ${STEPS} steps keep every URL invariant`, async () => {
    // Each view's skeleton, computed once: a cold run lands the one in sight.
    const skeletons = new Map<GraphView, SkeletonResult>();
    for (const view of VIEWS) skeletons.set(view, await layoutSkeleton(skeletonInput(view)));
    const first = skeletons.get(V0);
    if (first === undefined) throw new Error('no skeleton for V0');
    const layout = layoutFromResult(first, V0);
    const prepared: Prepared = { skeletons, storedRows: rowsFor(layout, layout.keys(), T0) };
    const found: string[] = [];
    for (let seed = 1; seed <= SEEDS && found.length < 5; seed++) {
      found.push(...run(seed, prepared));
    }
    expect(found).toEqual([]);
  }, 30_000);
});
