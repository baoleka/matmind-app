/**
 * `location ↔ DeepLink` (Phase 1 spec §7, G7; design plan §9 #7) — pure.
 *
 * Scheme: `/graph#<id>` = selection (raw id in the fragment, legacy
 * compatible, '%' alone escaped — `graphHashId`: the reader decodes it), `?t=<id>` = technique sheet, `?p=<id>` = position sheet,
 * `?concept=<id>[,<id>…]` = concept filter (P2-T8: several concepts, their
 * union; see `conceptParam`), `?nav=tonight` = quick-nav open on its
 * Tonight tab (Phase 2; coexists with `#id`, which names the node to land
 * on). Its one writer outside the graph is Today's drill card, whose "See
 * on the map" links `drillHrefs().tonightHref` = `/graph?nav=tonight#<rawId>`
 * (built in `src/shared/situation.ts`). Review's "View on graph" links
 * `/graph#<id>`; the positions of Today's theme open the Library. The GRAPH
 * owns history (plan §9 #1):
 * the `url` effect pushes when the learner opens a sheet and replaces
 * otherwise, so Android back closes it; a sheet a link read or a landing opens
 * is written over the current entry, with no entry of its own (round 27) —
 * `actionForPopstate` turns the popped location back into one reducer action,
 * and what it asks for that the view does not have yet is parked as a link's
 * is.
 */
import { graphHashId } from '../../nav';
import { idFromHash, normalizeConceptIds, sameConceptIds } from './graphLogic';
import type { DeepLink, GraphAction, GraphUi } from './graphStore';
import { askedTech } from './askedTech';

export type { DeepLink };

export const GRAPH_PATH = '/graph';

/**
 * The route the graph owns. Anything else means the router already moved on
 * (a tab tap whose lazy chunk is still loading keeps the graph visible for a
 * moment), and a late graph write would land on THAT route's history entry.
 */
export function isGraphPath(pathname: string): boolean {
  return pathname === GRAPH_PATH || pathname.startsWith(`${GRAPH_PATH}/`);
}

/**
 * One query component, decoded exactly as `URLSearchParams` decodes it
 * (`+` → space, `%XX` → UTF-8, a malformed escape kept as is — never a
 * throw), so every link Phase 1 wrote parses to the same id.
 */
function formDecode(raw: string): string {
  return new URLSearchParams(`v=${raw}`).get('v') ?? '';
}

/** One id, encoded exactly as Phase 1's `URLSearchParams.set('concept', id)` did. */
function formEncode(id: string): string {
  return new URLSearchParams({ v: id }).toString().slice(2);
}

/**
 * `?concept=a,b` → `['a', 'b']`: the RAW value of the first `concept=` pair
 * split on its commas BEFORE decoding — an id may itself hold a comma
 * (`yes,_and` is a real concept id), which every writer encodes as `%2C` —
 * then each part decoded and the empty ones (`a,,b`, a trailing comma)
 * dropped. Order is kept as written: the reducer normalises.
 */
export function parseConceptParam(search: string): string[] {
  const raw = /(?:^|[?&])concept=([^&]*)/.exec(search)?.[1] ?? '';
  return raw
    .split(',')
    .map(formDecode)
    .filter((id) => id !== '');
}

/**
 * The `concept=` value for a selection: the sorted ids, each encoded the way
 * Phase 1 encoded its single id (form encoding, which escapes `,` as `%2C`),
 * joined by literal commas. One id is therefore byte-identical to the Phase 1
 * link (`/graph?concept=3_joint_rule`, `concept=a+b` for `a b`), so old
 * bookmarks keep working. Outside the graph, `conceptGraphHref` (nav.ts, one
 * id) is the one `?concept=` writer: the Why tab of the standalone
 * `/technique/*` route and a concept the search found link with it; a Why-tab
 * tap inside the graph's sheet sets the filter, and this module writes the
 * URL. '' for no concept.
 */
export function conceptParam(ids: readonly string[]): string {
  return normalizeConceptIds(ids).map(formEncode).join(',');
}

export function parseDeepLink(loc: { hash: string; search: string }): DeepLink {
  const hashId = idFromHash(loc.hash);
  const params = new URLSearchParams(loc.search);
  const t = params.get('t');
  const p = params.get('p');
  const nav = params.get('nav');
  return {
    hashId: hashId === '' ? null : hashId,
    conceptIds: parseConceptParam(loc.search),
    sheet:
      t !== null && t !== ''
        ? { kind: 'technique', id: t }
        : p !== null && p !== ''
          ? { kind: 'position', id: p }
          : null,
    nav: nav === 'tonight' ? 'tonight' : null,
  };
}

/** A link that asks for something (a null link never does). */
export function hasLinkContent(link: DeepLink | null): link is DeepLink {
  return (
    link !== null &&
    (link.hashId !== null || link.conceptIds.length > 0 || link.sheet !== null || link.nav !== null)
  );
}

/**
 * The selection is a technique whose name is masked while it is asked about —
 * by a recall card, or by the tour's ask step (adversarial review round 6: the
 * canvas and the live region masked the step, the URL named it). Its id IS its
 * name (sanitised), so it stays out of the address bar, and out of any link
 * copied from it, until the card or the step is revealed or skipped.
 */
export function selectionHidden(
  s: Pick<GraphUi, 'selected'> & Partial<Pick<GraphUi, 'recall' | 'tour' | 'chain'>>,
): boolean {
  if (s.selected === null) return false;
  const pending = s.recall?.pending ?? null;
  if (
    pending !== null &&
    pending.phase === 'ask' &&
    pending.id === s.selected &&
    s.recall?.revealed.has(pending.id) !== true
  ) {
    return true;
  }
  return (
    s.chain !== undefined &&
    s.tour !== undefined &&
    askedTech({ tour: s.tour, chain: s.chain }) === s.selected
  );
}

/**
 * `/graph` + `?concept=` + `?t=` | `?p=` + `?nav=tonight` + `#id` — what the
 * `url` effect writes: what the graph shows. A link part the view does not
 * have yet (`pendingDeepLink`) stays out of it: it waits in the store until a
 * later emission lands it, and the next location read replaces it
 * (adversarial review round 12: carrying parked parts into the address bar
 * took more rules than it saved). `nav=tonight` is written while quick-nav is
 * open on Tonight, so the link a drill card opened survives the runner's
 * rewrite. `#id` is left out while a recall card or the tour's ask step asks
 * about the selection (`selectionHidden`).
 */
export function urlForState(
  s: Pick<GraphUi, 'selected' | 'sheet' | 'filters'> &
    Partial<Pick<GraphUi, 'quickNav' | 'quickNavTab' | 'recall' | 'tour' | 'chain'>>,
): string {
  const params = new URLSearchParams();
  if (s.sheet !== null) params.set(s.sheet.kind === 'technique' ? 't' : 'p', s.sheet.id);
  if (s.quickNav === true && s.quickNavTab === 'tonight') params.set('nav', 'tonight');
  // `concept` stays FIRST (as in Phase 1) and is joined by hand: set() would
  // escape the separating commas too.
  const concept = conceptParam(s.filters.conceptIds);
  const query = [concept === '' ? '' : `concept=${concept}`, params.toString()]
    .filter((part) => part !== '')
    .join('&');
  // Raw, '%' alone escaped: the reader decodes the hash (nav.ts `graphHashId`).
  const hash = s.selected !== null && !selectionHidden(s) ? `#${graphHashId(s.selected)}` : '';
  return GRAPH_PATH + (query === '' ? '' : `?${query}`) + hash;
}

/** The URL a location says, written as `urlForState` writes the state's: equal when the graph shows it. */
export function urlForLink(link: DeepLink): string {
  return urlForState({
    selected: link.hashId,
    sheet: link.sheet === null ? null : { ...link.sheet, detent: 'half' },
    filters: { search: '', conceptIds: normalizeConceptIds(link.conceptIds), type: null },
    quickNav: link.nav === 'tonight',
    quickNavTab: 'tonight',
  });
}

/**
 * The one action a popped location implies, most recent layer first: the
 * sheet is gone → close it; the sheet differs → open it; the hash differs →
 * navigate; the concept differs → filter. Null when the state already
 * matches. The reducer strips the `url` effect of whatever it reduces here
 * (a concept layer it applies with `applyConcepts`, which writes none), then
 * rewrites the entry when the graph shows other than it says and nothing of
 * the layer is parked (rounds 21 and 22).
 * `?nav=tonight` is not a layer: store/nav.ts re-opens the panel after it,
 * except while a quiz runs (`quizRuns`).
 */
export function actionForPopstate(link: DeepLink, s: GraphUi): GraphAction | null {
  if (link.sheet === null) {
    if (s.sheet !== null) return { type: 'sheet/close' };
  } else if (s.sheet === null || s.sheet.id !== link.sheet.id || s.sheet.kind !== link.sheet.kind) {
    return link.sheet.kind === 'technique'
      ? { type: 'navigate', id: link.sheet.id }
      : { type: 'sheet/openPosition', id: link.sheet.id };
  }
  if (link.hashId !== null && link.hashId !== s.selected) {
    return { type: 'navigate', id: link.hashId };
  }
  const conceptIds = normalizeConceptIds(link.conceptIds);
  if (!sameConceptIds(conceptIds, s.filters.conceptIds)) {
    return { type: 'filters/concept', ids: conceptIds };
  }
  return null;
}
