/**
 * The address bar over a real history (tests/helpers/historyWorld.ts: the
 * reducer, the effect runner and the screen's location handlers over a fake
 * browser history). Adversarial review round 10: writing nothing while part
 * of a link stayed parked left the bar on the location before a landing (a
 * name the landing masked, a sheet it closed, for an Activity show to bring
 * back), and switched off the rewrite of a Back onto the asked step. Every
 * landing writes what landed, and the parked part belongs to the current
 * location: a Back replaces it. Rounds 11-12: the bar says what the graph
 * shows; a part still parked waits in the store, out of it, until it lands or
 * the next location read lets it go.
 */
import { describe, expect, it } from 'vitest';
import { askedTech } from '../src/app/screens/graph/askedTech';
import type { GraphView } from '../src/app/screens/graph/graphData';
import { layoutSkeleton } from '../src/app/screens/graph/layout/skeleton';
import { nameMasked } from '../src/app/screens/graph/masking';
import {
  selectDimIds,
  type GraphAction,
  type LayoutRow,
} from '../src/app/screens/graph/graphStore';
import { skeletonInput } from '../src/app/screens/graph/layout/skeletonData';
import { layoutFromResult, rowsFor } from '../src/app/screens/graph/store/helpers';
import { parseDeepLink, urlForState } from '../src/app/screens/graph/urlState';
import { historyWorld, type HistoryWorld } from './helpers/historyWorld';
import { T0, seedView, type SeedFile } from './helpers/graphHarness';

const V0 = seedView();
/** turtle_attack not synced to this device yet. */
const NO_TURTLE = seedView(T0, (s) => ({
  ...s,
  positions: s.positions.filter((p) => p.id !== 'turtle_attack'),
  techniques: s.techniques.filter((t) => t.position_id !== 'turtle_attack'),
}));
/** dogfight off the game plan: a link to it parks for good. */
const OFF_PLAN = seedView(T0, (s) => ({
  ...s,
  techniques: s.techniques.map((t) => (t.id === 'dogfight' ? { ...t, in_gameplan: 0 } : t)),
}));
const U = 'underhook_reversal';

/**
 * A first load on `href`: `ready`, a question or a learner's tap meanwhile, then
 * the first layout — with no stored layout, or over `rows` that `ready` lays out
 * first too (a restored layout, SPEC §4).
 */
async function firstLoad(
  view: GraphView,
  href: string,
  meanwhile: (w: HistoryWorld) => void,
  rows: LayoutRow[] = [],
): Promise<HistoryWorld> {
  const w = historyWorld(view, href, {});
  const at = new URL(href, 'https://matmind.test');
  w.act({
    type: 'ready',
    rows,
    link: parseDeepLink({ hash: at.hash, search: at.search }),
    isDesktop: false,
  });
  const run = w.last().find((fx) => fx.kind === 'runSkeleton');
  if (run?.kind !== 'runSkeleton') throw new Error('no skeleton run');
  meanwhile(w);
  w.act({ type: 'layout/ready', intent: run.intent, result: await layoutSkeleton(run.input) });
  return w;
}

describe('a landing writes what landed; a part still parked waits out of the bar', () => {
  it('a landing that moves the selection: the bar follows it, and an Activity show keeps it', () => {
    const w = historyWorld(NO_TURTLE);
    // A link to a position not synced yet, with a concept that never arrives.
    w.routerPush('/graph?concept=ghost#turtle_attack');
    expect(w.state().pendingDeepLink).toMatchObject({
      hashId: 'turtle_attack',
      conceptIds: ['ghost'],
    });
    // The learner moves on: the bar says what the graph shows.
    w.act({ type: 'navigate', id: U });
    w.act({ type: 'sheet/close' });
    expect(w.bar()).toBe(`/graph#${U}`);
    w.act({ type: 'recall/toggle' });
    w.setView(V0);
    w.act({ type: 'structure/reconcile' });
    expect(w.state().selected).toBe('turtle_attack');
    // U left sight, so recall masks it again: the bar must not name it.
    expect(nameMasked(w.state(), U, V0)).toBe(true);
    expect(w.bar()).toBe('/graph#turtle_attack');
    w.reread();
    expect(w.state().selected).toBe('turtle_attack');
    expect(w.state().sheet).toBeNull();
  });

  it('a landing that closes a pushed sheet pops its entry: no dead Back, nothing to re-open', () => {
    const w = historyWorld(NO_TURTLE, '/graph#mount');
    w.reread();
    w.routerPush('/graph?concept=ghost#turtle_attack');
    w.act({ type: 'navigate', id: U });
    expect(w.pushedAt(w.index())).toBe(true);
    w.setView(V0);
    w.act({ type: 'structure/reconcile' });
    expect(w.state().sheet).toBeNull();
    // The sheet's entry is popped (left ahead, as Forward history), not rewritten in place.
    expect(w.entries()).toEqual([
      '  /graph#mount',
      '> /graph#turtle_attack',
      `  /graph?t=${U}#${U} (pushed)`,
    ]);
    w.reread();
    expect(w.state()).toMatchObject({ selected: 'turtle_attack', sheet: null });
  });

  it('the first layout landing over a sheet opened meanwhile pops it too', async () => {
    const w = await firstLoad(V0, '/graph?concept=ghost#turtle_attack', (t) =>
      t.act({ type: 'navigate', id: U }),
    );
    expect(w.state()).toMatchObject({ selected: 'turtle_attack', sheet: null });
    expect(w.entries()).toEqual(['> /graph#turtle_attack', `  /graph?t=${U}#${U} (pushed)`]);
  });

  it('a parked part waits out of the bar: an Activity show of the bar a write left lets it go', () => {
    const w = historyWorld(OFF_PLAN);
    w.routerPush('/graph?t=dogfight');
    // Nothing written yet: the bar is still the link, and a re-read parks it again.
    w.reread();
    expect(w.state().pendingDeepLink?.sheet).toEqual({ kind: 'technique', id: 'dogfight' });
    w.act({ type: 'filters/concept', ids: ['kuzushi'] });
    expect(w.bar()).toBe('/graph?concept=kuzushi');
    expect(w.state().pendingDeepLink?.sheet).toEqual({ kind: 'technique', id: 'dogfight' });
    w.reread();
    expect(w.state().pendingDeepLink).toBeNull();
  });
});

describe('the parked part belongs to the current location', () => {
  it('Back onto an entry naming the asked step drops its #id, whatever an older link parked', () => {
    const w = historyWorld(OFF_PLAN);
    w.act({ type: 'navigate', id: U });
    w.act({ type: 'sheet/close' });
    w.routerPush('/graph?t=dogfight');
    expect(w.state().pendingDeepLink?.sheet?.id).toBe('dogfight');
    w.act({ type: 'tour/fromHere', id: U });
    expect(askedTech(w.state())).toBe(U);
    expect(w.bar()).toBe('/graph');
    w.back();
    expect(askedTech(w.state())).toBe(U);
    expect(w.bar()).toBe('/graph');
    expect(w.state().pendingDeepLink).toBeNull();
  });

  it('Back onto an entry whose sheet the view does not have closes the open one: no dead press', () => {
    const w = historyWorld(OFF_PLAN);
    w.routerPush('/graph?t=dogfight');
    w.act({ type: 'navigate', id: U });
    expect(w.pushedAt(w.index())).toBe(true);
    w.back();
    expect(w.bar()).toBe('/graph?t=dogfight');
    expect(w.state().sheet).toBeNull();
    expect(w.state().pendingDeepLink?.sheet).toEqual({ kind: 'technique', id: 'dogfight' });
  });

  it('Back leaves a parked concept behind, Forward parks it again', () => {
    const w = historyWorld(V0);
    w.routerPush('/graph?concept=ghost');
    expect(w.state().pendingDeepLink?.conceptIds).toEqual(['ghost']);
    w.back();
    expect(w.state().pendingDeepLink).toBeNull();
    w.act({ type: 'navigate', id: 'mount' });
    expect(w.bar()).toBe('/graph#mount');
    w.forward();
    expect(w.state().pendingDeepLink?.conceptIds).toEqual(['ghost']);
  });
});

describe('a quiz holding a landing back drops it from the bar too', () => {
  it.each([
    ['the sheet alone', `/graph?t=${U}#${U}`, '/graph'],
    ['the sheet with a concept', `/graph?concept=kuzushi&t=${U}#${U}`, '/graph?concept=kuzushi'],
  ])('%s: nothing names it during the question, nothing opens it after', async (_, href, bar) => {
    const w = await firstLoad(V0, href, (t) => t.act({ type: 'quiz/start' }));
    expect(w.state().sheet).toBeNull();
    expect(w.bar()).toBe(bar);
    w.act({ type: 'quiz/exit' });
    w.reread();
    expect(w.state().sheet).toBeNull();
  });
});

describe('the first layout and the tab bar (adversarial review rounds 11-12)', () => {
  it('a Tonight link landing on the first layout: the bar says `?nav=tonight` while the panel shows it', async () => {
    const open = await firstLoad(V0, '/graph?nav=tonight#mount', () => undefined);
    expect(open.state()).toMatchObject({
      quickNav: true,
      quickNavTab: 'tonight',
      selected: 'mount',
    });
    expect(open.bar()).toBe('/graph?nav=tonight#mount');
    // A panel the learner closed meanwhile is theirs: the landing leaves it closed.
    const closed = await firstLoad(V0, '/graph?nav=tonight#mount', (t) =>
      t.act({ type: 'quickNav/set', open: false }),
    );
    expect(closed.state()).toMatchObject({ quickNav: false, selected: 'mount' });
    expect(closed.bar()).toBe('/graph#mount');
  });

  it('a parked technique the canvas masks stays out of the bar during the first layout', async () => {
    const recall = await firstLoad(V0, `/graph#${U}`, (t) => {
      t.act({ type: 'recall/toggle' });
      t.act({ type: 'filters/concept', ids: ['kuzushi'] });
      expect(t.bar()).toBe('/graph?concept=kuzushi');
    });
    expect(recall.state().selected).toBe(U);
    // Tonight's "Rehearse chain" before the layout lands: the tour asks the drilled technique.
    const tour = await firstLoad(V0, `/graph?nav=tonight#${U}`, (t) => {
      t.act({
        type: 'tour/start',
        startId: 'half_guard_bottom',
        targetId: 'mount',
        origin: 'drill',
      });
      expect(askedTech(t.state())).toBe(U);
      expect(t.bar()).toBe('/graph');
    });
    // The landing then opens the step's sheet, which reveals it (the tour's own rule).
    expect(tour.state().sheet?.id).toBe(U);
  });

  it('a Back during the first layout: the landing frames the selection it made, not home', async () => {
    const w = historyWorld(V0, '/graph', {});
    w.act({
      type: 'ready',
      rows: [],
      link: parseDeepLink({ hash: '', search: '' }),
      isDesktop: false,
    });
    const run = w.last().find((fx) => fx.kind === 'runSkeleton');
    if (run?.kind !== 'runSkeleton') throw new Error('no skeleton run');
    w.routerPush('/graph#mount');
    w.routerPush('/graph#side_control_top');
    w.back();
    expect(w.state().selected).toBe('mount');
    const fx = w.act({
      type: 'layout/ready',
      intent: run.intent,
      result: await layoutSkeleton(run.input),
    });
    const goals = fx.flatMap((e) => (e.kind === 'camera' ? [e.goal] : []));
    expect(goals).toEqual([expect.objectContaining({ kind: 'reveal', id: 'mount' })]);
  });

  it("the tab bar's bare /graph is a location read: it lets a parked part go, as Back does", () => {
    const w = historyWorld(NO_TURTLE);
    w.routerPush('/graph#turtle_attack');
    w.act({ type: 'filters/concept', ids: ['kuzushi'] });
    // Another tab, then the graph's tab: a bare `/graph`, re-read on the Activity show.
    w.routerPush('/graph');
    expect(w.state().pendingDeepLink).toBeNull();
    expect(w.bar()).toBe('/graph?concept=kuzushi');
    w.setView(V0);
    w.act({ type: 'structure/reconcile' });
    expect(w.state().selected).toBeNull();
  });

  it('a Back while the graph was hidden: the bare entry it shows again lets an older link go', () => {
    // Graph tab, then Review's "View on graph" for a technique off the plan
    // (parked), then Back twice in other routes: the graph shows the bare entry.
    const w = historyWorld(OFF_PLAN, '/graph');
    w.reread();
    w.routerPush('/review');
    w.routerPush('/graph#dogfight');
    expect(w.state().pendingDeepLink?.hashId).toBe('dogfight');
    w.hiddenBack();
    w.hiddenBack();
    expect(w.bar()).toBe('/graph');
    expect(w.state().pendingDeepLink).toBeNull();
  });
});

describe('the first layout lands what is parked as it is (round 18; SPEC names the window)', () => {
  it('a chip or a selection the learner picks while it runs gives way to the parked link', async () => {
    const chip = await firstLoad(V0, '/graph?concept=kuzushi', (t) =>
      t.act({ type: 'filters/concept', ids: ['theory_of_alignment'] }),
    );
    expect(chip.state().filters.conceptIds).toEqual(['kuzushi']);
    const picked = await firstLoad(V0, '/graph#mount', (t) =>
      t.act({ type: 'navigate', id: 'side_control_top' }),
    );
    expect(picked.state().selected).toBe('mount');
  });

  it('so does a restored layout (stored hand drags with a gap), which `ready` lays out first too', async () => {
    const layout = layoutFromResult(await layoutSkeleton(skeletonInput(V0)), V0);
    const drags = rowsFor(layout, layout.keys(), T0)
      .filter((row) => row.position_id !== 'turtle_attack')
      .map((row) => ({ ...row, source: 'user' as const }));
    const chip = await firstLoad(
      V0,
      '/graph?concept=kuzushi',
      (t) => {
        expect(t.state().layoutStatus).toBe('loading');
        t.act({ type: 'filters/concept', ids: ['theory_of_alignment'] });
      },
      drags,
    );
    expect(chip.state().filters.conceptIds).toEqual(['kuzushi']);
  });

  it("why `ready`'s rule cannot apply there: a Back's chips are its entry's, and a read after a chip beats it", async () => {
    // A Back during the first layout applies one layer and parks its whole
    // entry: its unknown concept still waits once the layout lands.
    const back = await firstLoad(V0, '/graph', (t) => {
      t.routerPush('/graph?concept=kuzushi,ghost');
      t.routerPush('/graph#mount');
      t.back();
    });
    expect(back.state().filters.conceptIds).toEqual(['kuzushi']);
    expect(back.state().pendingDeepLink?.conceptIds).toEqual(['ghost']);
    // A link read after the learner's chip is the newer choice of concepts.
    const read = await firstLoad(V0, '/graph', (t) => {
      t.act({ type: 'filters/concept', ids: ['theory_of_alignment'] });
      t.routerPush('/graph?concept=kuzushi');
    });
    expect(read.state().filters.conceptIds).toEqual(['kuzushi']);
  });
});

describe('ready lands what the mount read parked (adversarial review round 13)', () => {
  /** V0's layout as the rows a returning device has stored. */
  async function storedRows(): Promise<LayoutRow[]> {
    const layout = layoutFromResult(await layoutSkeleton(skeletonInput(V0)), V0);
    return rowsFor(layout, layout.keys(), T0);
  }
  const barLink = (w: HistoryWorld) => {
    const at = new URL(w.bar(), 'https://matmind.test');
    return parseDeepLink({ hash: at.hash, search: at.search });
  };

  it('a write before ready emptied the bar: the stored layout lands the link, and the bar says so', async () => {
    const rows = await storedRows();
    const w = historyWorld(V0, '/graph?nav=tonight#mount', {});
    w.reread();
    w.act({ type: 'quickNav/set', open: false });
    expect(w.bar()).toBe('/graph');
    w.act({ type: 'ready', rows, link: barLink(w), isDesktop: false });
    expect(w.state()).toMatchObject({ layoutStatus: 'ready', selected: 'mount' });
    expect(w.bar()).toBe('/graph#mount');
  });

  it('what the learner chose before ready stays: a quick-nav pick, a chip', async () => {
    const rows = await storedRows();
    const picked = historyWorld(V0, '/graph#mount', {});
    picked.reread();
    picked.act({ type: 'navigate', id: 'kimura' });
    picked.act({ type: 'ready', rows, link: barLink(picked), isDesktop: false });
    expect(picked.state().selected).toBe('kimura');
    const chip = historyWorld(V0, '/graph?concept=kuzushi', {});
    chip.reread();
    chip.act({ type: 'filters/concept', ids: ['theory_of_alignment'] });
    chip.act({ type: 'ready', rows, link: barLink(chip), isDesktop: false });
    expect(chip.state().filters.conceptIds).toEqual(['theory_of_alignment']);
  });

  it.each([
    ['from a stored layout', true],
    ['with the first layout running', false],
  ])(
    'a cluster the learner closed before ready stays closed, %s: ready opens none of its own (round 17)',
    async (_, stored) => {
      const rows = stored ? await storedRows() : [];
      const w = historyWorld(V0, '/graph', {});
      w.reread();
      // A chip opens the positions holding its matches, then "Collapse all".
      w.act({ type: 'filters/concept', ids: ['kuzushi'] });
      expect(w.state().expanded.size).toBeGreaterThan(0);
      w.act({ type: 'collapseAll' });
      w.act({ type: 'ready', rows, link: barLink(w), isDesktop: false });
      expect(w.state().layoutStatus).toBe(stored ? 'ready' : 'loading');
      expect(w.state().expanded.size).toBe(0);
      expect(w.state().filters.conceptIds).toEqual(['kuzushi']);
    },
  );

  it('a chip before ready empties a concept-only link: nothing stays parked for a later sync to pour in (round 15)', async () => {
    const rows = await storedRows();
    const w = historyWorld(V0, '/graph?concept=kuzushi', {});
    w.reread();
    w.act({ type: 'filters/concept', ids: ['theory_of_alignment'] });
    w.act({ type: 'ready', rows, link: barLink(w), isDesktop: false });
    expect(w.state().filters.conceptIds).toEqual(['theory_of_alignment']);
    expect(w.state().pendingDeepLink).toBeNull();
    // A later sync (a concept added elsewhere) leaves the learner's filter alone.
    const MORE = seedView(T0, (s) => {
      const base = s.concepts[0];
      if (base === undefined) throw new Error('the seed has no concept');
      return { ...s, concepts: [...s.concepts, { ...base, id: 'fresh', name: 'Fresh' }] };
    });
    w.sync(MORE);
    expect(w.state().filters.conceptIds).toEqual(['theory_of_alignment']);
    expect(w.bar()).toBe('/graph?concept=theory_of_alignment');
  });

  it('a quiz started before ready: the link lands without its sheet over the question', async () => {
    const rows = await storedRows();
    const w = historyWorld(V0, '/graph?t=kimura#kimura', {});
    w.reread();
    w.act({ type: 'quiz/start' });
    w.act({ type: 'ready', rows, link: barLink(w), isDesktop: false });
    expect(w.state().quiz).not.toBeNull();
    expect(w.state().sheet).toBeNull();
    expect(w.bar()).toBe(urlForState(w.state()));
  });

  it('a second ready changes nothing, the Tonight panel included (round 16)', () => {
    const w = historyWorld(V0, '/graph?nav=tonight');
    const before = w.state();
    expect(before.ready).toBe(true);
    w.act({
      type: 'ready',
      rows: [],
      link: parseDeepLink({ hash: '', search: '?nav=tonight' }),
      isDesktop: false,
    });
    expect(w.state()).toBe(before);
  });

  it('a write before ready left other things in the bar: the target the link asked for still lands', async () => {
    const rows = await storedRows();
    const w = historyWorld(V0, '/graph#mount', {});
    w.reread();
    w.act({ type: 'quickNav/set', open: true });
    w.act({ type: 'quickNav/tab', tab: 'tonight' });
    expect(w.bar()).toBe('/graph?nav=tonight');
    w.act({ type: 'ready', rows, link: barLink(w), isDesktop: false });
    expect(w.state().selected).toBe('mount');
    expect(w.bar()).toBe(urlForState(w.state()));
  });
});

describe('a sync that only adds or drops a concept (adversarial review rounds 13-14)', () => {
  const GHOSTLY = seedView(T0, (s) => {
    const base = s.concepts[0];
    const link = s.technique_concepts[0];
    if (base === undefined || link === undefined) throw new Error('the seed has no concept');
    return {
      ...s,
      concepts: [...s.concepts, { ...base, id: 'ghost', name: 'Ghost' }],
      technique_concepts: [...s.technique_concepts, { ...link, concept_id: 'ghost' }],
    };
  });

  it('changes no structure, so the screen sends `concepts/reconcile`, not a structure reconcile', () => {
    const w = historyWorld(GHOSTLY);
    expect(w.sync(V0)).toEqual([{ type: 'concepts/reconcile' }]);
  });

  it('a concept that leaves the view leaves the filter: the bar follows, an Activity show changes nothing', () => {
    const w = historyWorld(GHOSTLY);
    w.routerPush('/graph?concept=ghost,kuzushi');
    expect(w.state().filters.conceptIds).toEqual(['ghost', 'kuzushi']);
    w.sync(V0);
    expect(w.state().filters.conceptIds).toEqual(['kuzushi']);
    expect(w.bar()).toBe('/graph?concept=kuzushi');
    w.reread();
    expect(w.state().filters.conceptIds).toEqual(['kuzushi']);
  });

  it('a parked concept lands on the sync that brings it', () => {
    const w = historyWorld(V0);
    w.routerPush('/graph?concept=ghost');
    expect(w.state().pendingDeepLink?.conceptIds).toEqual(['ghost']);
    expect(w.state().filters.conceptIds).toEqual([]);
    w.sync(GHOSTLY);
    expect(w.state().filters.conceptIds).toEqual(['ghost']);
    expect(w.state().pendingDeepLink).toBeNull();
    expect(w.bar()).toBe('/graph?concept=ghost');
  });

  it('a concept pruned while others stay opens no cluster: a collapse stands (round 15)', () => {
    const w = historyWorld(GHOSTLY);
    w.routerPush('/graph?concept=ghost,kuzushi');
    w.act({ type: 'collapseAll' });
    const collapsed = [...w.state().expanded];
    w.sync(V0);
    expect(w.state().filters.conceptIds).toEqual(['kuzushi']);
    expect([...w.state().expanded]).toEqual(collapsed);
  });

  it('a concept the view does not know joins no filter, a stale chip included', () => {
    const w = historyWorld(V0);
    w.act({ type: 'filters/concept', ids: ['ghost', 'kuzushi'] });
    expect(w.state().filters.conceptIds).toEqual(['kuzushi']);
    expect(w.bar()).toBe('/graph?concept=kuzushi');
  });
});

/** `ghost` tags kimura alone: a submission of side_control_top, which holds no kuzushi technique. */
const withGhost = (edit: (s: SeedFile) => SeedFile = (s) => s): GraphView =>
  seedView(T0, (seed) => {
    const s = edit(seed);
    const base = s.concepts.find((c) => c.id === 'kuzushi');
    const link = s.technique_concepts[0];
    if (base === undefined || link === undefined) throw new Error('the seed has no kuzushi');
    return {
      ...s,
      concepts: [...s.concepts, { ...base, id: 'ghost', name: 'Ghost' }],
      technique_concepts: [
        ...s.technique_concepts,
        { ...link, technique_id: 'kimura', concept_id: 'ghost' },
      ],
    };
  });
const KIMURA_GHOST = withGhost();
const GHOST_NO_TURTLE = withGhost((s) => ({
  ...s,
  positions: s.positions.filter((p) => p.id !== 'turtle_attack'),
  techniques: s.techniques.filter((t) => t.position_id !== 'turtle_attack'),
}));
const expanded = (w: HistoryWorld): string[] => [...w.state().expanded].sort();

describe('a sync opens no cluster; a late landing opens what it brings (adversarial review round 16)', () => {
  it('a sync that moves the structure too prunes a concept without opening a cluster', () => {
    const w = historyWorld(KIMURA_GHOST);
    w.routerPush('/graph?concept=ghost,kuzushi');
    w.act({ type: 'collapseAll' });
    const sent = w.sync(NO_TURTLE).map((a) => a.type);
    expect(sent).toEqual(['structure/reconcile', 'concepts/reconcile']);
    expect(w.state().filters.conceptIds).toEqual(['kuzushi']);
    expect(expanded(w)).toEqual([]);
  });

  it('the last concept pruned under a type or a search opens nothing: its matches stay lit', () => {
    const narrowings: readonly (readonly GraphAction[])[] = [
      [{ type: 'filters/type', value: 'submission' }],
      [
        { type: 'filters/search', value: 'kimura' },
        { type: 'filters/found', ids: new Set(['kimura']) },
      ],
    ];
    for (const narrow of narrowings) {
      const w = historyWorld(KIMURA_GHOST);
      w.routerPush('/graph?concept=ghost');
      for (const a of narrow) w.act(a);
      expect(expanded(w)).toEqual(['side_control_top']);
      w.act({ type: 'collapseAll' });
      w.sync(V0);
      expect(w.state().filters.conceptIds).toEqual([]);
      expect(expanded(w)).toEqual([]);
      // kimura still matches, so its collapsed position stays lit.
      expect(selectDimIds(w.state(), w.view())?.has('kimura')).toBe(true);
    }
  });

  it('a parked concept landing on a sync opens only the positions holding its matches', () => {
    for (const next of [KIMURA_GHOST, GHOST_NO_TURTLE]) {
      const w = historyWorld(V0);
      w.routerPush('/graph?concept=ghost,kuzushi');
      expect(w.state().pendingDeepLink?.conceptIds).toEqual(['ghost']);
      w.act({ type: 'collapseAll' });
      w.sync(next);
      expect(w.state().filters.conceptIds).toEqual(['ghost', 'kuzushi']);
      expect(expanded(w)).toEqual(['side_control_top']);
    }
  });
});

describe('a link names its concepts, and "Clear filters" clears at once (adversarial review round 17)', () => {
  it("a link naming only concepts the view does not know replaces the learner's chips: they land alone", () => {
    const w = historyWorld(V0);
    w.act({ type: 'filters/concept', ids: ['kuzushi'] });
    w.routerPush('/graph?concept=ghost');
    expect(w.state().filters.conceptIds).toEqual([]);
    expect(w.state().pendingDeepLink?.conceptIds).toEqual(['ghost']);
    w.sync(KIMURA_GHOST);
    expect(w.state().filters.conceptIds).toEqual(['ghost']);
    expect(w.bar()).toBe('/graph?concept=ghost');
  });

  it("a late landing opens the positions holding its concept's matches, one the learner closed meanwhile included", () => {
    const w = historyWorld(V0);
    w.routerPush('/graph?concept=ghost,kuzushi');
    w.act({ type: 'collapseAll' });
    w.act({ type: 'navigate', id: 'side_control_top' });
    w.act({ type: 'expansion/close', id: 'side_control_top' });
    expect(expanded(w)).toEqual([]);
    w.sync(KIMURA_GHOST);
    expect(expanded(w)).toEqual(['side_control_top']);
  });

  it('"Clear filters" clears the concepts and the type at once: no cluster opens on the way', () => {
    const w = historyWorld(V0);
    w.act({ type: 'filters/concept', ids: ['kuzushi'] });
    w.act({ type: 'filters/type', value: 'submission' });
    w.act({ type: 'collapseAll' });
    w.act({ type: 'filters/clear' });
    expect(w.state().filters).toEqual({ search: '', conceptIds: [], type: null });
    expect(expanded(w)).toEqual([]);
    expect(w.bar()).toBe('/graph');
  });
});

describe('a link opens only what it lands (adversarial review round 18)', () => {
  /** A kuzushi chip and a type or a search, all collapsed: the learner before the link. */
  const learner = (view: GraphView, narrow: readonly GraphAction[]): HistoryWorld => {
    const w = historyWorld(view);
    w.act({ type: 'filters/concept', ids: ['kuzushi'] });
    for (const a of narrow) w.act(a);
    w.act({ type: 'collapseAll' });
    return w;
  };
  const narrowings: readonly (readonly GraphAction[])[] = [
    [{ type: 'filters/type', value: 'submission' }],
    [
      { type: 'filters/search', value: 'choke' },
      { type: 'filters/found', ids: new Set(['rear_naked_choke']) },
    ],
  ];

  it('a link naming only a concept not synced yet opens nothing until it lands, then what a fresh read opens', () => {
    for (const narrow of narrowings) {
      const fresh = learner(KIMURA_GHOST, narrow);
      fresh.routerPush('/graph?concept=ghost');
      const stale = learner(V0, narrow);
      stale.routerPush('/graph?concept=ghost');
      expect(expanded(stale)).toEqual([]);
      stale.sync(KIMURA_GHOST);
      expect(stale.state().filters).toEqual(fresh.state().filters);
      expect(expanded(stale)).toEqual(expanded(fresh));
    }
  });

  it('a link opens what its concepts add to the selection: a mixed link ends the same stale or fresh (round 19)', () => {
    const fresh = learner(KIMURA_GHOST, []);
    fresh.routerPush('/graph?concept=ghost,kuzushi');
    const stale = learner(V0, []);
    stale.routerPush('/graph?concept=ghost,kuzushi');
    stale.sync(KIMURA_GHOST);
    expect(stale.state().filters).toEqual(fresh.state().filters);
    // kuzushi was already on and its clusters collapsed: only ghost's open.
    expect(expanded(fresh)).toEqual(['side_control_top']);
    expect(expanded(stale)).toEqual(expanded(fresh));
  });

  it('a link naming the selection opens nothing: a collapse stands', () => {
    const w = learner(V0, []);
    w.routerPush('/graph?concept=kuzushi');
    expect(expanded(w)).toEqual([]);
  });
});

describe('every location read opens what it adds, a Back seen or not alike (adversarial review round 20)', () => {
  for (const [label, older, newer] of [
    ['a narrower entry', ['kuzushi'], ['kuzushi', 'torque']],
    ['a wider entry', ['kuzushi', 'torque'], ['kuzushi']],
  ] as const) {
    it(`Back onto ${label}: the graph seeing it or not, the same clusters open`, () => {
      const olderBar = `/graph?concept=${older.join(',')}`;
      const newerBar = `/graph?concept=${newer.join(',')}`;
      const seen = historyWorld(V0);
      seen.routerPush(olderBar);
      seen.routerPush(newerBar);
      seen.act({ type: 'collapseAll' });
      const hidden = historyWorld(V0);
      hidden.routerPush(olderBar);
      hidden.routerPush('/review');
      hidden.routerPush(newerBar);
      hidden.act({ type: 'collapseAll' });
      seen.back();
      hidden.back(); // onto /review: the graph is hidden
      hidden.hiddenBack(); // onto the older entry: the Activity show reads it
      expect(hidden.state().filters).toEqual(seen.state().filters);
      expect(expanded(hidden)).toEqual(expanded(seen));
    });
  }

  it('a Back that narrows the selection opens nothing: a collapse stands', () => {
    const w = historyWorld(V0);
    w.routerPush('/graph?concept=kuzushi');
    w.routerPush('/graph?concept=kuzushi,torque');
    w.act({ type: 'collapseAll' });
    w.back();
    expect(w.state().filters.conceptIds).toEqual(['kuzushi']);
    expect(expanded(w)).toEqual([]);
  });
});

describe('after a location read the bar says what the graph shows (adversarial review round 21)', () => {
  it('a Back off a sheet closes it and keeps the selection: the entry it lands on says so', () => {
    const w = historyWorld(V0);
    w.act({ type: 'navigate', id: 'mount' });
    w.act({ type: 'node/tap', id: 'kimura' });
    expect(w.bar()).toBe('/graph?t=kimura#kimura');
    w.back();
    expect(w.state().sheet).toBeNull();
    expect(w.state().selected).toBe('kimura');
    expect(w.bar()).toBe('/graph#kimura');
    w.reread(); // the next Activity show of that entry changes nothing
    expect(w.state().selected).toBe('kimura');
    w.forward();
    expect(w.state().sheet?.id).toBe('kimura');
  });

  it('chips changed on a sheet, then Back: the sheet closes and the entry keeps the chips', () => {
    const w = historyWorld(V0);
    w.routerPush('/graph?concept=torque');
    w.act({ type: 'navigate', id: 'mount' });
    w.act({ type: 'sheet/openPosition', id: 'mount' });
    w.act({ type: 'filters/concept', ids: ['kuzushi'] });
    w.back();
    expect(w.state().filters.conceptIds).toEqual(['kuzushi']);
    expect(w.bar()).toBe('/graph?concept=kuzushi#mount');
  });

  it("a link that leaves the learner's chips alone: the bar names them too", () => {
    const w = historyWorld(V0);
    w.act({ type: 'filters/concept', ids: ['kuzushi'] });
    w.routerPush('/review');
    w.routerPush('/graph#kimura'); // Review's "View on graph"
    expect(w.state().filters.conceptIds).toEqual(['kuzushi']);
    expect(w.state().selected).toBe('kimura');
    // A `#<technique>` link opens its sheet (no entry of its own): the bar says so too.
    expect(w.bar()).toBe('/graph?concept=kuzushi&t=kimura#kimura');
  });
});

describe('a Back parks only what its one layer could not land (adversarial review round 22)', () => {
  it('Back off a sheet onto an entry naming a concept deleted since: the entry says what the graph shows', () => {
    const w = historyWorld(KIMURA_GHOST);
    w.routerPush('/graph?concept=ghost');
    w.act({ type: 'navigate', id: 'mount' });
    w.act({ type: 'node/tap', id: 'kimura' });
    w.sync(V0); // ghost deleted on another device
    w.back();
    expect(w.state().selected).toBe('kimura');
    expect(w.state().pendingDeepLink).toBeNull();
    expect(w.bar()).toBe('/graph#kimura');
    w.reread(); // the next Activity show
    expect(w.state().selected).toBe('kimura');
  });

  it('in recall mode that Back never leaves a masked technique in the bar', () => {
    const w = historyWorld(KIMURA_GHOST);
    w.routerPush('/graph?concept=ghost');
    w.act({ type: 'navigate', id: 'ankle_pick' });
    w.act({ type: 'sheet/close' });
    w.act({ type: 'navigate', id: 'kimura' });
    w.sync(V0);
    w.act({ type: 'recall/toggle' });
    w.back();
    const hash = new URL(w.bar(), 'https://matmind.test').hash.slice(1);
    expect(hash === '' || !nameMasked(w.state(), hash, w.view())).toBe(true);
  });

  it("the entry's other layers are no Back's: a concept or a target synced later does not land", () => {
    const w = historyWorld(V0);
    w.routerPush('/graph?concept=ghost,kuzushi#mount');
    w.act({ type: 'node/tap', id: 'kimura' });
    w.act({ type: 'filters/concept', ids: [] });
    w.back();
    expect(w.state().filters.conceptIds).toEqual([]);
    w.sync(KIMURA_GHOST);
    expect(w.state().filters.conceptIds).toEqual([]);
    const t = historyWorld(NO_TURTLE);
    t.routerPush('/graph#turtle_attack'); // parked: not synced yet
    t.act({ type: 'node/tap', id: 'kimura' });
    t.back();
    expect(t.state().selected).toBe('kimura');
    t.sync(V0);
    expect(t.state().selected).toBe('kimura');
  });

  it('a link read during a quiz question: what the quiz holds back leaves the bar, as on a landing', () => {
    const w = historyWorld(V0);
    w.act({ type: 'quiz/start' });
    w.routerPush('/review');
    w.routerPush('/graph?concept=kuzushi&t=kimura#kimura');
    expect(w.state().sheet).toBeNull();
    expect(w.state().filters.conceptIds).toEqual(['kuzushi']);
    expect(w.bar()).toBe(urlForState(w.state()));
    expect(w.bar()).not.toContain('kimura');
  });
});

describe("a Back's own target layer waits, a held part never stays in the bar (adversarial review round 23)", () => {
  it('Back onto a link whose sheet the view lacks, no sheet open: it waits and lands on the sync', () => {
    for (const href of ['/graph?t=crucifix#crucifix', '/graph?p=turtle_attack#turtle_attack']) {
      const id = new URL(href, 'https://matmind.test').hash.slice(1);
      const w = historyWorld(NO_TURTLE, href);
      w.reread(); // the link's read parks its target
      w.routerPush('/graph'); // the tab bar's bare /graph lets it go
      w.back(); // seen by the graph: the link's entry, its one layer the sheet
      expect(w.state().pendingDeepLink?.sheet?.id).toBe(id);
      w.sync(V0);
      expect(w.state().sheet?.id).toBe(id);
    }
  });

  it('Forward onto a sheet entry whose technique left the view: it waits and lands when it is back', () => {
    const w = historyWorld(V0);
    w.act({ type: 'navigate', id: 'crucifix' });
    w.back();
    w.sync(NO_TURTLE);
    w.forward();
    expect(w.state().pendingDeepLink?.sheet?.id).toBe('crucifix');
    w.sync(V0);
    expect(w.state().sheet?.id).toBe('crucifix');
  });

  it('a link read during a question with a part parked: what the quiz holds back leaves the bar', () => {
    const w = historyWorld(V0);
    w.act({ type: 'quiz/start' });
    w.routerPush('/review');
    w.routerPush('/graph?concept=ghost&t=kimura#kimura');
    expect(w.state().sheet).toBeNull();
    expect(w.bar()).not.toContain('kimura');
  });

  it.each([
    ['a position', '/graph?p=turtle_attack', { kind: 'position', id: 'turtle_attack' }],
    ['a technique', '/graph?t=crucifix', { kind: 'technique', id: 'crucifix' }],
  ] as const)(
    "a link read during a question naming %s's sheet the view lacks: it waits, and lands on the sync after the quiz",
    (_, href, sheet) => {
      const w = historyWorld(NO_TURTLE);
      w.act({ type: 'quiz/start' });
      w.routerPush('/review');
      w.routerPush(href);
      // Nothing it could name opens: there is nothing to hold yet.
      expect(w.state().sheet).toBeNull();
      expect(w.state().pendingDeepLink?.sheet).toEqual(sheet);
      w.act({ type: 'quiz/exit' });
      w.sync(V0);
      expect(w.state().sheet).toMatchObject(sheet);
    },
  );

  it('such a sheet brought by a sync during the question is held then, and does not come back', () => {
    const w = historyWorld(NO_TURTLE);
    w.act({ type: 'quiz/start' });
    w.routerPush('/review');
    w.routerPush('/graph?p=turtle_attack');
    w.sync(V0);
    expect(w.state().quiz?.picked).toBeNull();
    expect(w.state().sheet).toBeNull();
    expect(w.state().pendingDeepLink).toBeNull();
    expect(w.bar()).not.toContain('turtle_attack');
    w.act({ type: 'quiz/exit' });
    w.reread();
    expect(w.state().sheet).toBeNull();
  });
});

describe("a question holds a location's ?nav=tonight too (adversarial review round 27)", () => {
  it("Today's Tonight link during a question: quick-nav stays shut, the bar drops it, Escape ends the quiz", () => {
    const w = historyWorld(V0);
    w.act({ type: 'quiz/start' });
    w.routerPush('/');
    w.routerPush(`/graph?nav=tonight#${U}`); // the drill card's "See on the map"
    expect(w.state().quickNav).toBe(false);
    expect(w.bar()).toBe(urlForState(w.state()));
    expect(w.bar()).not.toContain('nav=tonight');
    // No hidden panel left to peel first: the press reaches the quiz.
    w.act({ type: 'peel' });
    expect(w.state().quiz).toBeNull();
  });

  it('a Back onto a ?nav=tonight entry during a question: Tonight stays shut, the entry drops it', () => {
    const w = historyWorld(V0);
    w.routerPush('/graph?nav=tonight#mount');
    w.routerPush('/graph#side_control_top');
    w.act({ type: 'quiz/start' });
    w.back();
    // A position names no answer: it lands.
    expect(w.state().selected).toBe('mount');
    expect(w.state().quickNav).toBe(false);
    expect(w.bar()).toBe('/graph#mount');
    w.act({ type: 'peel' });
    expect(w.state().quiz).toBeNull();
  });

  it('after quiz/exit Tonight does not open: not as the quiz ends, nor on the next Activity show', () => {
    const w = historyWorld(V0);
    w.act({ type: 'quiz/start' });
    w.routerPush('/');
    w.routerPush('/graph?nav=tonight#mount');
    w.act({ type: 'quiz/exit' });
    expect(w.state().quickNav).toBe(false);
    w.reread();
    expect(w.state()).toMatchObject({ quickNav: false, selected: 'mount' });
  });

  it('a nav-only link opens Tonight before and after the quiz, and nothing during a question', () => {
    const w = historyWorld(V0);
    w.routerPush('/graph?nav=tonight');
    expect(w.state()).toMatchObject({ quickNav: true, quickNavTab: 'tonight' });
    w.act({ type: 'quiz/start' });
    w.routerPush('/');
    w.routerPush('/graph?nav=tonight');
    expect(w.state().quickNav).toBe(false);
    expect(w.bar()).toBe('/graph');
    w.act({ type: 'quiz/exit' });
    expect(w.state().quickNav).toBe(false);
    w.routerPush('/');
    w.routerPush('/graph?nav=tonight');
    expect(w.state()).toMatchObject({ quickNav: true, quickNavTab: 'tonight' });
    expect(w.bar()).toBe('/graph?nav=tonight');
  });
});

describe('a quiz holds ?nav=tonight in every phase: asked, picked, results (round 28, F2)', () => {
  /** A quiz whose first question is answered: no question is asked. */
  const picked = (w: HistoryWorld): void => {
    w.act({ type: 'quiz/start' });
    const answer = w.state().quiz?.questions[0]?.answer;
    if (answer === undefined) throw new Error('no question');
    w.act({ type: 'quiz/pick', positionId: answer });
  };

  it("Today's Tonight link after a pick: the drawer stays shut, the bar drops it, the next question leaves it shut, Escape ends the quiz", () => {
    const w = historyWorld(V0);
    picked(w);
    w.routerPush('/');
    w.routerPush('/graph?nav=tonight#mount');
    expect(w.state().quickNav).toBe(false);
    expect(w.bar()).toBe(urlForState(w.state()));
    expect(w.bar()).not.toContain('nav=tonight');
    w.act({ type: 'quiz/next' });
    expect(w.state().quickNav).toBe(false);
    // No hidden panel left to peel first: the press reaches the quiz.
    w.act({ type: 'peel' });
    expect(w.state().quiz).toBeNull();
    expect(w.state().quickNav).toBe(false);
  });

  it('on the results: the drawer stays shut, and nothing reopens when the quiz ends', () => {
    const w = historyWorld(V0);
    w.act({ type: 'quiz/start' });
    for (let guard = 0; guard < 20 && w.state().quiz?.done === false; guard++) {
      const quiz = w.state().quiz;
      const answer = quiz?.questions[quiz.index]?.answer;
      if (answer === undefined) throw new Error('no question');
      w.act({ type: 'quiz/pick', positionId: answer });
      w.act({ type: 'quiz/next' });
    }
    expect(w.state().quiz?.done).toBe(true);
    w.routerPush('/');
    w.routerPush('/graph?nav=tonight#mount');
    expect(w.state().quickNav).toBe(false);
    expect(w.bar()).not.toContain('nav=tonight');
    w.act({ type: 'quiz/exit' });
    expect(w.state().quickNav).toBe(false);
    w.reread();
    expect(w.state()).toMatchObject({ quickNav: false, selected: 'mount' });
  });

  it('a Back onto a ?nav=tonight entry after a pick: Tonight stays shut, the entry drops it', () => {
    const w = historyWorld(V0);
    w.routerPush('/graph?nav=tonight#mount');
    w.routerPush('/graph#side_control_top');
    picked(w);
    w.back();
    expect(w.state().selected).toBe('mount');
    expect(w.state().quickNav).toBe(false);
    expect(w.bar()).toBe('/graph#mount');
  });
});

describe('a parked Tonight link keeps ?nav=tonight through a question (adversarial review round 28)', () => {
  /** A position created on another device: a sync that brings nothing the link names. */
  const plusNew = (s: SeedFile): SeedFile => {
    const base = s.positions[0];
    if (base === undefined) throw new Error('the seed has no position');
    return { ...s, positions: [...s.positions, { ...base, id: 'new_pos', name: 'New' }] };
  };
  const NO_TURTLE_NEW = seedView(T0, (s) =>
    plusNew({
      ...s,
      positions: s.positions.filter((p) => p.id !== 'turtle_attack'),
      techniques: s.techniques.filter((t) => t.position_id !== 'turtle_attack'),
    }),
  );
  /**
   * A question asked after a Tonight link to a position not synced yet was
   * read on the last pick: the drawer stays shut through the quiz (round 28,
   * F2), and the link is still parked, its nav with it.
   */
  const askedAfterTonight = (): HistoryWorld => {
    const w = historyWorld(NO_TURTLE);
    w.act({ type: 'quiz/start' });
    const answer = w.state().quiz?.questions[0]?.answer;
    if (answer === undefined) throw new Error('no question');
    w.act({ type: 'quiz/pick', positionId: answer });
    w.routerPush('/');
    w.routerPush('/graph?nav=tonight#turtle_attack');
    // The target waits, so the store's own rewrite waits too: the quiz's drops
    // `?nav=tonight` from the bar.
    expect(w.bar()).toBe(urlForState(w.state()));
    w.act({ type: 'quiz/next' });
    expect(w.state().quickNav).toBe(false);
    expect(w.state().pendingDeepLink).toMatchObject({ hashId: 'turtle_attack', nav: 'tonight' });
    return w;
  };
  /** The quiz ends with the drawer shut (nothing reopens); the learner opens it on Tonight. */
  const endThenOpenTonight = (w: HistoryWorld): void => {
    w.act({ type: 'quiz/exit' });
    expect(w.state().quickNav).toBe(false);
    w.act({ type: 'quickNav/tab', tab: 'tonight' });
    w.act({ type: 'quickNav/set', open: true });
  };

  it('a sync during the question that lands nothing: after the quiz, the landing keeps the drawer the learner opened', () => {
    const w = askedAfterTonight();
    w.sync(NO_TURTLE_NEW);
    endThenOpenTonight(w);
    w.sync(seedView(T0, plusNew));
    expect(w.state()).toMatchObject({
      selected: 'turtle_attack',
      quickNav: true,
      quickNavTab: 'tonight',
    });
    expect(w.bar()).toBe('/graph?nav=tonight#turtle_attack');
  });

  it('the link read again during the question: after the quiz, the landing keeps the drawer the learner opened', () => {
    const w = askedAfterTonight();
    // The bar no longer names it (the quiz rewrote it), so the drawer card's
    // link again: a bare `/graph` re-read would let the parked link go.
    w.routerPush('/');
    w.routerPush('/graph?nav=tonight#turtle_attack');
    expect(w.state().pendingDeepLink).toMatchObject({ hashId: 'turtle_attack', nav: 'tonight' });
    endThenOpenTonight(w);
    w.sync(V0);
    expect(w.state()).toMatchObject({
      selected: 'turtle_attack',
      quickNav: true,
      quickNavTab: 'tonight',
    });
    expect(w.bar()).toBe('/graph?nav=tonight#turtle_attack');
  });

  it('a Tonight link to a position not synced yet, read during a question: the bar drops ?nav=tonight while the target waits, and its landing after the quiz opens nothing', () => {
    const w = historyWorld(NO_TURTLE);
    w.act({ type: 'quiz/start' });
    w.routerPush('/');
    w.routerPush('/graph?nav=tonight#turtle_attack');
    expect(w.state().quickNav).toBe(false);
    expect(w.state().pendingDeepLink).toMatchObject({ hashId: 'turtle_attack', nav: 'tonight' });
    expect(w.bar()).toBe(urlForState(w.state()));
    w.act({ type: 'quiz/exit' });
    w.sync(V0);
    expect(w.state()).toMatchObject({ selected: 'turtle_attack', quickNav: false });
  });

  it('a Back onto such an entry during a question: the same', () => {
    const w = historyWorld(NO_TURTLE);
    w.routerPush('/graph?nav=tonight#turtle_attack');
    w.routerPush('/graph#mount');
    w.act({ type: 'quiz/start' });
    w.back();
    expect(w.state().quickNav).toBe(false);
    expect(w.state().pendingDeepLink).toMatchObject({ hashId: 'turtle_attack', nav: 'tonight' });
    expect(w.bar()).toBe(urlForState(w.state()));
    w.act({ type: 'quiz/exit' });
    w.sync(V0);
    expect(w.state()).toMatchObject({ selected: 'turtle_attack', quickNav: false });
  });
});

describe('a Back during a question before the first layout parks only what the quiz does not hold (round 29)', () => {
  /**
   * Two graph entries read before the first layout, the older one `href`; a
   * question; Back onto it. Two router entries: the Back crosses them, so the
   * screen reads `href` again as a link after its popstate, and that read
   * holds what the Back holds (tests/graph-quiz.test.ts pins the Back's own).
   */
  const backDuringQuestion = (w: HistoryWorld, href: string): void => {
    w.routerPush(href);
    w.routerPush('/graph#mount');
    w.act({ type: 'quiz/start' });
    w.back();
  };
  const barLink = (w: HistoryWorld) => {
    const at = new URL(w.bar(), 'https://matmind.test');
    return parseDeepLink({ hash: at.hash, search: at.search });
  };
  /** `ready` with no stored layout: the first layout runs. Returns its reply. */
  const readyCold = async (w: HistoryWorld): Promise<GraphAction> => {
    w.act({ type: 'ready', rows: [], link: barLink(w), isDesktop: false });
    const run = w.last().find((fx) => fx.kind === 'runSkeleton');
    if (run?.kind !== 'runSkeleton') throw new Error('no skeleton run');
    return { type: 'layout/ready', intent: run.intent, result: await layoutSkeleton(run.input) };
  };

  it.each([
    ['a sheet entry', '/graph?t=kimura#kimura'],
    ['a Tonight entry naming a technique', '/graph?nav=tonight#kimura'],
  ])(
    '%s, the first layout running: nothing held waits or stays in the bar, and the landing after the quiz opens no sheet',
    async (_, href) => {
      const w = historyWorld(V0, '/graph', {});
      const landing = await readyCold(w);
      backDuringQuestion(w, href);
      expect(w.state().sheet).toBeNull();
      expect(w.state().pendingDeepLink?.sheet ?? null).toBeNull();
      expect(w.state().pendingDeepLink?.hashId ?? null).toBeNull();
      expect(w.bar()).toBe(urlForState(w.state()));
      w.act({ type: 'quiz/exit' });
      w.act(landing);
      expect(w.state()).toMatchObject({ layoutStatus: 'ready', selected: null, sheet: null });
    },
  );

  it('before the data: the first layout landing after the quiz opens no sheet either', async () => {
    const w = historyWorld(V0, '/graph', {});
    w.reread();
    backDuringQuestion(w, '/graph?t=kimura#kimura');
    expect(w.bar()).toBe(urlForState(w.state()));
    w.act({ type: 'quiz/exit' });
    w.act(await readyCold(w));
    expect(w.state()).toMatchObject({ layoutStatus: 'ready', selected: null, sheet: null });
  });

  it('what the quiz does not hold still waits for the layout, through the screen reading the entry again: a concept lands with it', async () => {
    const w = historyWorld(V0, '/graph', {});
    const landing = await readyCold(w);
    backDuringQuestion(w, '/graph?concept=kuzushi&t=kimura#kimura');
    expect(w.state().pendingDeepLink).toMatchObject({
      conceptIds: ['kuzushi'],
      sheet: null,
      hashId: null,
    });
    expect(w.bar()).not.toContain('kimura');
    w.act({ type: 'quiz/exit' });
    w.act(landing);
    expect(w.state()).toMatchObject({ selected: null, sheet: null });
    expect(w.state().filters.conceptIds).toEqual(['kuzushi']);
  });

  it('a Forward onto a sheet entry the graph pushed (one router entry: read once): the same', async () => {
    const w = historyWorld(V0, '/graph', {});
    const landing = await readyCold(w);
    w.act({ type: 'filters/concept', ids: ['kuzushi'] });
    w.act({ type: 'navigate', id: 'kimura' });
    expect(w.bar()).toBe('/graph?concept=kuzushi&t=kimura#kimura');
    w.act({ type: 'sheet/close' }); // pops the sheet's entry: Forward history
    w.act({ type: 'filters/concept', ids: [] });
    w.act({ type: 'quiz/start' });
    w.forward();
    expect(w.state().sheet).toBeNull();
    expect(w.state().pendingDeepLink).toMatchObject({
      conceptIds: ['kuzushi'],
      sheet: null,
      hashId: null,
    });
    expect(w.bar()).toBe(urlForState(w.state()));
    w.act({ type: 'quiz/exit' });
    w.act(landing);
    expect(w.state()).toMatchObject({ selected: null, sheet: null });
    expect(w.state().filters.conceptIds).toEqual(['kuzushi']);
  });
});

describe('a Back across router entries reads the entry it landed on as a link (cloud-lows review round 3)', () => {
  const shown = (w: HistoryWorld) => ({
    bar: w.bar(),
    selected: w.state().selected,
    concepts: w.state().filters.conceptIds,
    pending: w.state().pendingDeepLink,
  });
  /** On the current entry: the Graph tab re-tapped (a new router entry), the chip dropped, another position picked, Back. */
  const retapChangeBack = (w: HistoryWorld): void => {
    w.routerPush('/graph');
    w.act({ type: 'filters/concept', ids: [] });
    w.act({ type: 'navigate', id: 'side_control_top' });
    w.back();
  };

  it("the learner's own entry: its chip comes back with its selection", () => {
    const w = historyWorld(V0);
    w.routerPush('/review');
    w.routerPush('/graph#mount'); // Review's "View on graph"
    w.act({ type: 'filters/concept', ids: ['kuzushi'] });
    expect(w.bar()).toBe('/graph?concept=kuzushi#mount');
    retapChangeBack(w);
    expect(shown(w)).toEqual({
      bar: '/graph?concept=kuzushi#mount',
      selected: 'mount',
      concepts: ['kuzushi'],
      pending: null,
    });
  });

  it("a link's concept lands whether its #id is synced or not", () => {
    const synced = historyWorld(V0);
    synced.routerPush('/graph?concept=kuzushi#mount');
    retapChangeBack(synced);
    const unsynced = historyWorld(NO_TURTLE);
    unsynced.routerPush('/graph?concept=kuzushi#turtle_attack');
    retapChangeBack(unsynced);
    expect(shown(synced)).toEqual({
      bar: '/graph?concept=kuzushi#mount',
      selected: 'mount',
      concepts: ['kuzushi'],
      pending: null,
    });
    expect(shown(unsynced)).toEqual({
      bar: '/graph?concept=kuzushi#turtle_attack',
      selected: 'side_control_top',
      concepts: ['kuzushi'],
      pending: { hashId: 'turtle_attack', conceptIds: [], sheet: null, nav: null },
    });
  });
});

describe('a sync the hidden graph missed reaches it after its next show reads (cloud-lows review round 3)', () => {
  it('a parked link from another entry, a sync while Review shows, Back onto a bare /graph: the show lets the link go first', () => {
    const w = historyWorld(NO_TURTLE);
    w.routerPush('/review');
    w.routerPush('/graph#turtle_attack'); // Review's "View on graph": not synced yet, parked
    expect(w.state().pendingDeepLink?.hashId).toBe('turtle_attack');
    w.back(); // onto /review: the graph is hidden
    expect(w.sync(V0)).toEqual([]); // its data effects are torn down: nothing changes yet
    expect(w.missedSync()).toBe(V0);
    w.hiddenBack(); // onto /graph: the Activity show reads it first, with the view it had
    expect({ bar: w.bar(), selected: w.state().selected }).toEqual({
      bar: '/graph',
      selected: null,
    });
    expect(w.state().pendingDeepLink).toBeNull();
    expect(w.catchUp()).toEqual([{ type: 'structure/reconcile' }]);
    expect(w.view()).toBe(V0);
    expect({ bar: w.bar(), selected: w.state().selected }).toEqual({
      bar: '/graph',
      selected: null,
    });
  });
});
