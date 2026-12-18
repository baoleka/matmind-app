/**
 * Deep links (Phase 1 spec §7, G7; plan §9 #7): `parseDeepLink` for `#id`,
 * `?concept=`, `?t=`, `?p=` and encoded ids (`idFromHash`), `urlForState`
 * round trips, `actionForPopstate` (sheet gone → close; sheet / hash /
 * concept differ → one action; nothing → null); Phase 2 `?nav=tonight`
 * (parse, coexistence with `?t=` / `#id`, written while quick-nav shows
 * Tonight, round trip). The reducer ORDER for a nav link (core first, then
 * the panel) is pinned in tests/graph-store.test.ts — a round trip here
 * cannot catch it. P2-T8 `?concept=a,b` (spec §3.13): split on the RAW
 * commas, empties dropped, sorted write, and a single id byte-identical to
 * every Phase 1 link (the Phase 1 writer is re-implemented below as the
 * oracle; `conceptGraphHref`, in nav.ts, is the other producer).
 */
import { describe, expect, it } from 'vitest';
import { INITIAL, type DeepLink, type GraphUi } from '../src/app/screens/graph/graphStore';
import { normalizeConceptIds } from '../src/app/screens/graph/graphLogic';
import {
  GRAPH_PATH,
  actionForPopstate,
  conceptParam,
  hasLinkContent,
  parseConceptParam,
  parseDeepLink,
  urlForState,
} from '../src/app/screens/graph/urlState';
import { conceptGraphHref } from '../src/app/nav';
import { SEED, T0, createHarness, seedView } from './helpers/graphHarness';

const EMPTY: DeepLink = { hashId: null, conceptIds: [], sheet: null, nav: null };
const AMP = 'competition_&_progression';

describe('parseDeepLink', () => {
  it.each<[string, { hash: string; search: string }, DeepLink]>([
    ['nothing', { hash: '', search: '' }, EMPTY],
    ['#id', { hash: '#entry_to_slx', search: '' }, { ...EMPTY, hashId: 'entry_to_slx' }],
    ['bare hash', { hash: '#', search: '' }, EMPTY],
    ['?concept=', { hash: '', search: '?concept=kuzushi' }, { ...EMPTY, conceptIds: ['kuzushi'] }],
    ['empty ?concept=', { hash: '', search: '?concept=' }, EMPTY],
    [
      '?t= technique sheet',
      { hash: '#entry_to_slx', search: '?t=entry_to_slx' },
      { ...EMPTY, hashId: 'entry_to_slx', sheet: { kind: 'technique', id: 'entry_to_slx' } },
    ],
    [
      '?p= position sheet',
      { hash: '', search: '?p=half_guard_bottom' },
      { ...EMPTY, sheet: { kind: 'position', id: 'half_guard_bottom' } },
    ],
    [
      '?t= wins over ?p=',
      { hash: '', search: '?p=x&t=y' },
      { ...EMPTY, sheet: { kind: 'technique', id: 'y' } },
    ],
    ['empty ?t=', { hash: '', search: '?t=' }, EMPTY],
    [
      'encoded ids everywhere',
      {
        hash: '#competition_%26_progression',
        search: '?concept=a%20b&p=competition_%26_progression',
      },
      { ...EMPTY, hashId: AMP, conceptIds: ['a b'], sheet: { kind: 'position', id: AMP } },
    ],
    ['raw & in the hash', { hash: `#${AMP}`, search: '' }, { ...EMPTY, hashId: AMP }],
    [
      'malformed escape falls back to the raw id',
      { hash: '#100%_guard', search: '' },
      { ...EMPTY, hashId: '100%_guard' },
    ],
  ])('%s', (_name, loc, expected) => {
    expect(parseDeepLink(loc)).toEqual(expected);
  });
});

describe('hasLinkContent', () => {
  it.each<[DeepLink | null, boolean]>([
    [null, false],
    [EMPTY, false],
    [{ ...EMPTY, hashId: 'x' }, true],
    [{ ...EMPTY, conceptIds: ['x'] }, true],
    [{ ...EMPTY, sheet: { kind: 'position', id: 'x' } }, true],
  ])('%j → %s', (link, expected) => {
    expect(hasLinkContent(link)).toBe(expected);
  });
});

describe('urlForState', () => {
  const s = (partial: Partial<GraphUi>): GraphUi => ({ ...INITIAL, ...partial });

  it.each<[string, GraphUi, string]>([
    ['nothing', s({}), GRAPH_PATH],
    ['selection only', s({ selected: 'entry_to_slx' }), '/graph#entry_to_slx'],
    [
      'technique sheet',
      s({
        selected: 'entry_to_slx',
        sheet: { kind: 'technique', id: 'entry_to_slx', detent: 'half' },
      }),
      '/graph?t=entry_to_slx#entry_to_slx',
    ],
    [
      'position sheet + concept',
      s({
        selected: 'mount',
        sheet: { kind: 'position', id: 'mount', detent: 'full' },
        filters: { search: 'ignored', conceptIds: ['kuzushi'], type: 'sweep' },
      }),
      '/graph?concept=kuzushi&p=mount#mount',
    ],
    [
      'concept only',
      s({ filters: { search: '', conceptIds: ['a b'], type: null } }),
      '/graph?concept=a+b',
    ],
  ])('%s', (_name, state, expected) => {
    expect(urlForState(state)).toBe(expected);
  });

  it('round-trips through parseDeepLink, including an & in the id', () => {
    const state = s({
      selected: AMP,
      sheet: { kind: 'position', id: AMP, detent: 'half' },
      filters: { search: '', conceptIds: ['center_of_gravity'], type: null },
    });
    const url = urlForState(state);
    const [path, rest] = url.split('?') as [string, string];
    const [search, hash] = rest.split('#') as [string, string];
    expect(path).toBe(GRAPH_PATH);
    expect(parseDeepLink({ hash: `#${hash}`, search: `?${search}` })).toEqual({
      hashId: AMP,
      conceptIds: ['center_of_gravity'],
      sheet: { kind: 'position', id: AMP },
      nav: null,
    });
  });
});

describe('actionForPopstate', () => {
  const withTechSheet: GraphUi = {
    ...INITIAL,
    selected: 'entry_to_slx',
    sheet: { kind: 'technique', id: 'entry_to_slx', detent: 'half' },
  };
  const selectedOnly: GraphUi = { ...INITIAL, selected: 'half_guard_bottom' };

  it.each<[string, DeepLink, GraphUi, ReturnType<typeof actionForPopstate>]>([
    [
      'sheet gone → close (even when the hash differs)',
      { ...EMPTY, hashId: 'other' },
      withTechSheet,
      { type: 'sheet/close' },
    ],
    [
      'technique sheet differs → navigate',
      { ...EMPTY, hashId: 'x', sheet: { kind: 'technique', id: 'x' } },
      withTechSheet,
      { type: 'navigate', id: 'x' },
    ],
    [
      'position sheet appears → sheet/openPosition',
      { ...EMPTY, hashId: 'mount', sheet: { kind: 'position', id: 'mount' } },
      selectedOnly,
      { type: 'sheet/openPosition', id: 'mount' },
    ],
    [
      'same sheet, same hash → null',
      { ...EMPTY, hashId: 'entry_to_slx', sheet: { kind: 'technique', id: 'entry_to_slx' } },
      withTechSheet,
      null,
    ],
    [
      'hash differs → navigate',
      { ...EMPTY, hashId: 'mount' },
      selectedOnly,
      { type: 'navigate', id: 'mount' },
    ],
    ['hash same, no concept → null', { ...EMPTY, hashId: 'half_guard_bottom' }, selectedOnly, null],
    ['empty link, empty state → null', EMPTY, INITIAL, null],
    [
      'concept appears → filters/concept',
      { ...EMPTY, hashId: 'half_guard_bottom', conceptIds: ['kuzushi'] },
      selectedOnly,
      { type: 'filters/concept', ids: ['kuzushi'] },
    ],
    [
      'concept gone → filters/concept ""',
      EMPTY,
      { ...INITIAL, filters: { search: '', conceptIds: ['kuzushi'], type: null } },
      { type: 'filters/concept', ids: [] },
    ],
  ])('%s', (_name, link, state, expected) => {
    expect(actionForPopstate(link, state)).toEqual(expected);
  });
});

describe('?nav=tonight (Phase 2)', () => {
  it.each<[string, { hash: string; search: string }, DeepLink]>([
    ['alone', { hash: '', search: '?nav=tonight' }, { ...EMPTY, nav: 'tonight' }],
    [
      'with #id (Today’s drill card link)',
      { hash: '#entry_to_slx', search: '?nav=tonight' },
      { ...EMPTY, hashId: 'entry_to_slx', nav: 'tonight' },
    ],
    [
      'with ?t= and #id',
      { hash: '#entry_to_slx', search: '?t=entry_to_slx&nav=tonight' },
      {
        ...EMPTY,
        hashId: 'entry_to_slx',
        sheet: { kind: 'technique', id: 'entry_to_slx' },
        nav: 'tonight',
      },
    ],
    ['an unknown tab is ignored', { hash: '', search: '?nav=gaps' }, EMPTY],
    ['empty', { hash: '', search: '?nav=' }, EMPTY],
  ])('parse: %s', (_name, loc, expected) => {
    expect(parseDeepLink(loc)).toEqual(expected);
  });

  it('a nav-only link has content (it asks for the panel)', () => {
    expect(hasLinkContent({ ...EMPTY, nav: 'tonight' })).toBe(true);
  });

  it('written while quick-nav is open on Tonight — not when closed or on another tab', () => {
    const base: GraphUi = { ...INITIAL, selected: 'entry_to_slx' };
    expect(urlForState({ ...base, quickNav: true, quickNavTab: 'tonight' })).toBe(
      '/graph?nav=tonight#entry_to_slx',
    );
    expect(urlForState({ ...base, quickNav: false, quickNavTab: 'tonight' })).toBe(
      '/graph#entry_to_slx',
    );
    expect(urlForState({ ...base, quickNav: true, quickNavTab: 'due' })).toBe(
      '/graph#entry_to_slx',
    );
    // A Phase 1 caller without the quick-nav fields writes what it always did.
    expect(urlForState({ selected: 'x', sheet: null, filters: INITIAL.filters })).toBe('/graph#x');
  });

  it('leaves `#id` out while a recall card asks about the selection (its id is its name)', () => {
    const asking: GraphUi = {
      ...INITIAL,
      selected: 'entry_to_slx',
      recall: {
        ...INITIAL.recall,
        on: true,
        pending: { id: 'entry_to_slx', phase: 'ask', confidence: null },
      },
    };
    expect(urlForState(asking)).toBe('/graph');
    expect(urlForState({ ...asking, quickNav: true, quickNavTab: 'tonight' })).toBe(
      '/graph?nav=tonight',
    );
    // Revealed (shown / grading), or a card about another node: the hash is back.
    const shown: GraphUi = {
      ...asking,
      recall: {
        ...asking.recall,
        pending: { id: 'entry_to_slx', phase: 'shown', confidence: null },
        revealed: new Set(['entry_to_slx']),
      },
    };
    expect(urlForState(shown)).toBe('/graph#entry_to_slx');
    expect(urlForState({ ...asking, selected: 'half_guard_bottom' })).toBe(
      '/graph#half_guard_bottom',
    );
  });

  it('round-trips with ?t= and #id', () => {
    const state: GraphUi = {
      ...INITIAL,
      selected: 'entry_to_slx',
      sheet: { kind: 'technique', id: 'entry_to_slx', detent: 'half' },
      quickNav: true,
      quickNavTab: 'tonight',
    };
    const url = urlForState(state);
    expect(url).toBe('/graph?t=entry_to_slx&nav=tonight#entry_to_slx');
    const [, rest] = url.split('?') as [string, string];
    const [search, hash] = rest.split('#') as [string, string];
    expect(parseDeepLink({ hash: `#${hash}`, search: `?${search}` })).toEqual({
      hashId: 'entry_to_slx',
      conceptIds: [],
      sheet: { kind: 'technique', id: 'entry_to_slx' },
      nav: 'tonight',
    });
  });

  it('is not a popstate layer: a matching state yields no action', () => {
    const s: GraphUi = { ...INITIAL, selected: 'entry_to_slx' };
    expect(actionForPopstate({ ...EMPTY, hashId: 'entry_to_slx', nav: 'tonight' }, s)).toBeNull();
  });
});

describe('?concept=a,b multi-select (P2-T8, spec §3.13)', () => {
  const at = (search: string): DeepLink => parseDeepLink({ hash: '', search });
  const withConcepts = (
    conceptIds: readonly string[],
    partial: Partial<GraphUi> = {},
  ): GraphUi => ({
    ...INITIAL,
    ...partial,
    filters: { ...INITIAL.filters, conceptIds },
  });
  /** location → state (the reducer normalises) → location. */
  const roundTrip = (search: string): string =>
    urlForState(withConcepts(normalizeConceptIds(at(search).conceptIds)));

  /**
   * The Phase 1 writer (urlState.ts at 2f918c4), verbatim: ONE id through
   * `URLSearchParams.set`. Every single-id link must stay byte-identical to it.
   */
  const phase1Url = (
    conceptId: string,
    s: Pick<GraphUi, 'selected' | 'sheet' | 'quickNav' | 'quickNavTab'> = INITIAL,
  ): string => {
    const params = new URLSearchParams();
    if (conceptId !== '') params.set('concept', conceptId);
    if (s.sheet !== null) params.set(s.sheet.kind === 'technique' ? 't' : 'p', s.sheet.id);
    if (s.quickNav && s.quickNavTab === 'tonight') params.set('nav', 'tonight');
    const query = params.toString();
    return (
      GRAPH_PATH + (query === '' ? '' : `?${query}`) + (s.selected !== null ? `#${s.selected}` : '')
    );
  };

  it.each<[string, string, string[]]>([
    ["''", '?concept=', []],
    ["'a'", '?concept=a', ['a']],
    ["'a,b'", '?concept=a,b', ['a', 'b']],
    ["'a,,b' (empties dropped)", '?concept=a,,b', ['a', 'b']],
    ['leading / trailing / lone commas', '?concept=,a,', ['a']],
    ['only commas', '?concept=,,', []],
    ['order as written (the reducer sorts)', '?concept=b,a', ['b', 'a']],
    ['an encoded comma stays INSIDE its id', '?concept=yes%2C_and', ['yes,_and']],
    ['ids with %2C and %2F', '?concept=80%2F20_rule,yes%2C_and', ['80/20_rule', 'yes,_and']],
    ['form decoding: + is a space', '?concept=a+b,c', ['a b', 'c']],
    ['a malformed escape is kept as written', '?concept=100%_x', ['100%_x']],
    ['the FIRST concept pair wins (as URLSearchParams.get)', '?concept=a&concept=b', ['a']],
    ['no concept param', '?t=x', []],
    ['a bare `concept` key', '?concept', []],
  ])('parse %s', (_name, search, ids) => {
    expect(parseConceptParam(search)).toEqual(ids);
    expect(at(search).conceptIds).toEqual(ids);
  });

  it('coexists with ?t= / ?p= / ?nav= and #id', () => {
    expect(
      parseDeepLink({ hash: '#mount', search: '?p=mount&concept=base,kuzushi&nav=tonight' }),
    ).toEqual({
      hashId: 'mount',
      conceptIds: ['base', 'kuzushi'],
      sheet: { kind: 'position', id: 'mount' },
      nav: 'tonight',
    });
  });

  it.each<[string, string, string]>([
    ["''", '?concept=', GRAPH_PATH],
    ["'a'", '?concept=a', '/graph?concept=a'],
    ["'a,b'", '?concept=a,b', '/graph?concept=a,b'],
    ["'a,,b'", '?concept=a,,b', '/graph?concept=a,b'],
    ['unsorted + duplicate', '?concept=b,a,b', '/graph?concept=a,b'],
    [
      'ids holding , and /',
      '?concept=yes%2C_and,80%2F20_rule',
      '/graph?concept=80%2F20_rule,yes%2C_and',
    ],
  ])('round trip %s → the sorted canonical link', (_name, search, expected) => {
    const url = roundTrip(search);
    expect(url).toBe(expected);
    // …which is a fixed point.
    expect(roundTrip(url.slice(GRAPH_PATH.length))).toBe(url);
  });

  it('writes the sorted ids first, joined by literal commas, before ?t= and ?nav=', () => {
    expect(urlForState(withConcepts(['kuzushi', 'base']))).toBe('/graph?concept=base,kuzushi');
    expect(
      urlForState(
        withConcepts(['kuzushi', 'base'], {
          selected: 'mount',
          sheet: { kind: 'technique', id: 'mount', detent: 'half' },
          quickNav: true,
          quickNavTab: 'tonight',
        }),
      ),
    ).toBe('/graph?concept=base,kuzushi&t=mount&nav=tonight#mount');
    expect(conceptParam([])).toBe('');
    expect(conceptParam(['b', '', 'a', 'b'])).toBe('a,b');
  });

  it('a single id is byte-identical to the Phase 1 link, whatever it holds', () => {
    const odd = [
      'a b',
      "o'x",
      '(x)',
      '~x',
      '*x',
      '!x',
      'é',
      'a&b',
      'a=b',
      'a#b',
      'a+b',
      '%',
      'a,b',
    ];
    const ids = [...SEED.concepts.map((c) => c.id), ...odd];
    const states: Pick<GraphUi, 'selected' | 'sheet' | 'quickNav' | 'quickNavTab'>[] = [
      INITIAL,
      {
        selected: 'mount',
        sheet: { kind: 'position', id: 'mount', detent: 'full' },
        quickNav: true,
        quickNavTab: 'tonight',
      },
    ];
    for (const id of ids) {
      for (const st of states) {
        const phase1 = phase1Url(id, st);
        expect(urlForState(withConcepts([id], st))).toBe(phase1);
        // The Phase 1 link parses back to exactly that one id.
        const [, rest = ''] = phase1.split('?');
        const [search = ''] = rest.split('#');
        expect(parseDeepLink({ hash: '', search: `?${search}` }).conceptIds).toEqual([id]);
      }
    }
  });

  it('Why-tab links (/graph?concept=<id>, encodeURIComponent) keep landing, byte for byte', () => {
    for (const { id } of SEED.concepts) {
      const href = conceptGraphHref(id);
      const search = href.slice(GRAPH_PATH.length);
      expect(at(search).conceptIds).toEqual([id]);
      // The runner's first rewrite of the address bar changes nothing.
      expect(roundTrip(search)).toBe(href);
    }
  });

  it('hasLinkContent: any concept id asks for something, [] does not', () => {
    expect(hasLinkContent({ ...EMPTY, conceptIds: [] })).toBe(false);
    expect(hasLinkContent({ ...EMPTY, conceptIds: ['a', 'b'] })).toBe(true);
  });

  it.each<[string, readonly string[], readonly string[], ReturnType<typeof actionForPopstate>]>([
    ['same set, other order → null', ['b', 'a'], ['a', 'b'], null],
    ['same set, duplicates → null', ['a', 'a'], ['a'], null],
    [
      'a concept added → the whole normalised set',
      ['b', 'a'],
      ['a'],
      { type: 'filters/concept', ids: ['a', 'b'] },
    ],
    ['a concept removed', ['a'], ['a', 'b'], { type: 'filters/concept', ids: ['a'] }],
    ['every concept gone → []', [], ['a', 'b'], { type: 'filters/concept', ids: [] }],
  ])('popstate: %s', (_name, linkIds, stateIds, expected) => {
    expect(actionForPopstate({ ...EMPTY, conceptIds: linkIds }, withConcepts(stateIds))).toEqual(
      expected,
    );
  });
});

// Adversarial review round 6: the tour's ask step masks its technique (the
// canvas, the live region), but the URL named it when it was the selection.
describe("the tour's ask step keeps its technique out of the URL", () => {
  const UNDERHOOK = 'underhook_reversal';

  it('Back onto an entry naming the asked step: the entry is rewritten without its id (round 7)', () => {
    const h = createHarness(seedView(), { ready: true, layoutStatus: 'ready' });
    h.dispatch({ type: 'navigate', id: UNDERHOOK });
    h.dispatch({ type: 'sheet/close' });
    h.dispatch({ type: 'tour/fromHere', id: UNDERHOOK });
    h.clear();
    h.dispatch({ type: 'popstate', link: parseDeepLink({ hash: `#${UNDERHOOK}`, search: '' }) });
    expect(h.state().tour?.phase).toBe('ask');
    // A rewrite, never a pop: a plain replace on a graph-pushed entry with no
    // sheet would pop it and bounce a Forward (round 8).
    expect(h.of('url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
    expect(urlForState(h.state())).not.toContain(`#${UNDERHOOK}`);
  });

  it('a link that does not name the masked selection is not rewritten: its parked part stays (round 8)', () => {
    const V1 = seedView(T0, (seed) => ({
      ...seed,
      techniques: seed.techniques.map((t) => (t.id === 'dogfight' ? { ...t, in_gameplan: 0 } : t)),
    }));
    const h = createHarness(V1, { ready: true, layoutStatus: 'ready' });
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({ type: 'recall/prompt', id: UNDERHOOK });
    h.clear();
    h.dispatch({ type: 'deeplink', link: parseDeepLink({ hash: '', search: '?t=dogfight' }) });
    expect(h.state().pendingDeepLink?.sheet?.id).toBe('dogfight');
    expect(h.of('url')).toEqual([]);
  });

  it('the asked step looked up (its sheet opened) is revealed: sheet, canvas and URL agree (round 7)', () => {
    const h = createHarness(seedView(), { ready: true, layoutStatus: 'ready' });
    h.dispatch({ type: 'navigate', id: UNDERHOOK });
    h.dispatch({ type: 'sheet/close' });
    h.dispatch({ type: 'tour/fromHere', id: UNDERHOOK });
    expect(h.state().tour?.phase).toBe('ask');
    h.dispatch({ type: 'navigate', id: UNDERHOOK });
    expect(h.state().sheet).toMatchObject({ kind: 'technique', id: UNDERHOOK });
    expect(h.state().tour?.phase).toBe('shown');
  });

  it('Rehearse from here on a selected technique: the URL written drops its id', () => {
    const h = createHarness(seedView(), { ready: true, layoutStatus: 'ready' });
    h.dispatch({ type: 'navigate', id: UNDERHOOK }); // its sheet open, selected
    h.clear();
    h.dispatch({ type: 'tour/fromHere', id: UNDERHOOK });
    const s = h.state();
    expect(s.tour?.phase).toBe('ask');
    expect(s.chain.steps[s.chain.index]?.tech).toBe(UNDERHOOK);
    expect(s.selected).toBe(UNDERHOOK);
    expect(urlForState(s)).not.toContain(`#${UNDERHOOK}`);
    expect(h.of('url').length).toBeGreaterThan(0);
    // Revealed: the step is shown, so the URL may name it again, and is rewritten.
    h.clear();
    h.dispatch({ type: 'tour/reveal' });
    expect(urlForState(h.state())).toContain(`#${UNDERHOOK}`);
    expect(h.of('url').length).toBeGreaterThan(0);
  });
});

// Adversarial review round 7: a parked link landing on `structure/reconcile`
// moved the selection and the sheet without a URL write, so the address bar
// kept what the user had moved on to — a name the landing may just have masked.
describe('a parked link that lands writes what it landed', () => {
  it('the dogfight sheet parked off the map lands when it arrives: a URL replace follows', () => {
    const V0 = seedView();
    const V1 = seedView(T0, (seed) => ({
      ...seed,
      techniques: seed.techniques.map((t) => (t.id === 'dogfight' ? { ...t, in_gameplan: 0 } : t)),
    }));
    const before = createHarness(V1, { ready: true, layoutStatus: 'ready' });
    before.dispatch({ type: 'deeplink', link: parseDeepLink({ hash: '', search: '?t=dogfight' }) });
    expect(before.state().pendingDeepLink?.sheet?.id).toBe('dogfight');
    before.dispatch({ type: 'navigate', id: 'underhook_reversal' });
    const h = createHarness(V0, before.state());
    h.dispatch({ type: 'structure/reconcile' });
    expect(h.state().sheet).toMatchObject({ kind: 'technique', id: 'dogfight' });
    expect(h.of('url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
  });

  it('a link parked while the first layout ran lands on layout/ready: written too (round 8)', async () => {
    const { layoutSkeleton } = await import('../src/app/screens/graph/layout/skeleton');
    const h = createHarness(seedView());
    h.dispatch({
      type: 'ready',
      rows: [],
      link: parseDeepLink({ hash: '', search: '?t=dogfight' }),
      isDesktop: false,
    });
    expect(h.state().pendingDeepLink?.sheet?.id).toBe('dogfight');
    const run = h.of('runSkeleton').at(-1);
    if (run === undefined) throw new Error('no skeleton run');
    h.dispatch({ type: 'navigate', id: 'underhook_reversal' }); // the user moved on meanwhile
    h.clear();
    h.dispatch({
      type: 'layout/ready',
      intent: run.intent,
      result: await layoutSkeleton(run.input),
    });
    expect(h.state().sheet).toMatchObject({ kind: 'technique', id: 'dogfight' });
    expect(h.of('url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
  });
});

// Adversarial review round 9: the landing's rewrite never pops, so a landing
// that closed a pushed sheet left that entry, rewritten to the entry under it,
// for a dead Back press. (Round 9 also took a write that left a still-parked
// part out of the bar for a defect; since round 12 that is the design: the bar
// says what the graph shows, and the part waits in the store.)
describe('a parked landing writes like the transition it is', () => {
  const V0 = seedView();
  const NO_TURTLE = seedView(T0, (seed) => ({
    ...seed,
    positions: seed.positions.filter((p) => p.id !== 'turtle_attack'),
    techniques: seed.techniques.filter((t) => t.position_id !== 'turtle_attack'),
  }));

  it('a landing that closes the sheet pops its entry (url(false)), as closing it would', () => {
    const before = createHarness(NO_TURTLE, { ready: true, layoutStatus: 'ready' });
    before.dispatch({
      type: 'deeplink',
      link: parseDeepLink({ hash: '#turtle_attack', search: '' }),
    });
    expect(before.state().pendingDeepLink?.hashId).toBe('turtle_attack');
    before.dispatch({ type: 'navigate', id: 'underhook_reversal' });
    expect(before.state().sheet).not.toBeNull();
    const h = createHarness(V0, before.state());
    h.dispatch({ type: 'structure/reconcile' });
    expect(h.state().selected).toBe('turtle_attack');
    expect(h.state().sheet).toBeNull();
    expect(h.of('url')).toEqual([{ kind: 'url', push: false }]);
  });

  it('a landing writes what landed; a part still parked waits in the store, out of the bar (round 12)', async () => {
    const { layoutSkeleton } = await import('../src/app/screens/graph/layout/skeleton');
    const NO_DOGFIGHT = seedView(T0, (seed) => ({
      ...seed,
      techniques: seed.techniques.map((t) => (t.id === 'dogfight' ? { ...t, in_gameplan: 0 } : t)),
    }));
    const h = createHarness(NO_DOGFIGHT);
    h.dispatch({
      type: 'ready',
      rows: [],
      link: parseDeepLink({ hash: '', search: '?concept=kuzushi&t=dogfight' }),
      isDesktop: false,
    });
    const run = h.of('runSkeleton').at(-1);
    if (run === undefined) throw new Error('no skeleton run');
    h.clear();
    h.dispatch({
      type: 'layout/ready',
      intent: run.intent,
      result: await layoutSkeleton(run.input),
    });
    expect(h.state().pendingDeepLink?.sheet?.id).toBe('dogfight');
    expect(h.state().filters.conceptIds).toEqual(['kuzushi']);
    expect(h.of('url')).toEqual([{ kind: 'url', push: false, rewrite: true }]);
  });
});
