/**
 * Canonical route paths for content deep links, and the graph fragment's
 * id (encoded by `graphHashId`, decoded by `safeDecodeId`). The URL scheme
 * is stated ONCE here — per-screen copies of these helpers drifted (four
 * safeDecode variants, three /technique/ builders) and one screen even
 * crashed on malformed splats by calling decodeURIComponent bare. Route
 * params are never decoded here: the router hands them decoded (below).
 * Screens import from here; libraryLogic re-exports for its tests.
 */

/**
 * The graph's `#<id>` fragment decoded (`idFromHash`). Not for route params:
 * React Router hands those DECODED — it decodes the path per segment before
 * matching, `%2F` back to '/' in a splat — so a screen reads its param as is.
 * sanitizeId keeps '%', and a second decode turned an id holding a valid
 * escape (`kesa_70%30_pressure`, linked as `%2530`) into another id —
 * "Technique not found" from every link (max review run 5, nav.ts:10). A
 * fragment does need it: the browser percent-encodes what a fragment may not
 * hold raw (é → %C3%A9), and the `#<id>` builders escape '%' alone
 * (`graphHashId`). Invalid sequences (a literal '%') throw URIError: fall
 * back to the raw value instead of crashing the screen into the ErrorBoundary.
 */
export function safeDecodeId(param: string | undefined): string {
  if (param === undefined) return '';
  try {
    return decodeURIComponent(param);
  } catch {
    return param;
  }
}

/**
 * An id as the graph's `#<id>` links carry it: raw, as legacy deep links do
 * (`/graph#entry_to_slx`), but '%' escaped — the graph decodes its hash
 * (`safeDecodeId`), which turned `kesa_70%30_pressure` into another id.
 */
export function graphHashId(id: string): string {
  return id.replaceAll('%', '%25');
}

export function libraryPositionPath(positionId: string): string {
  return `/library/${encodeURIComponent(positionId)}`;
}

/** /technique/* splat — the router decodes it; the reader takes it as is (§7). */
export function techniquePath(techniqueId: string): string {
  return `/technique/${encodeURIComponent(techniqueId)}`;
}

/**
 * The self-test flag of the technique route: `/technique/<enc id>?test=1`
 * opens the Steps tab in SELF-TEST mode, every block veiled (plan §2 P1 —
 * ask before you show). Read once when the detail mounts. A recorded grade
 * drops it in place (`withoutSelfTest`, owner decision 2026-10-09), so a
 * reload or Back / Forward onto that entry shows the notes, not the test
 * already graded.
 */
export const SELF_TEST_PARAM = 'test';

/** The technique route, opened straight into its self-test (Rehearse → "Grade what you recalled"). */
export function techniqueSelfTestPath(techniqueId: string): string {
  return `${techniquePath(techniqueId)}?${SELF_TEST_PARAM}=1`;
}

/** Whether a location's `search` asks the technique route for its self-test. */
export function isSelfTestSearch(search: string): boolean {
  return new URLSearchParams(search).get(SELF_TEST_PARAM) === '1';
}

/** A location's `search` without the self-test flag (`''` when nothing else is left). */
export function withoutSelfTest(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(SELF_TEST_PARAM);
  const rest = params.toString();
  return rest === '' ? '' : `?${rest}`;
}

/**
 * The Rules drill, started: `?start=1` goes straight to its first question
 * (the hub's Start, Today's card); without it the drill opens on its choices.
 */
export const DRILL_START_PARAM = 'start';

/** The Rules drill under way, on one federation's questions or on all three's. */
export function rulesDrillPath(focus?: string): string {
  return `/rules/drill?${focus === undefined ? '' : `focus=${focus}&`}${DRILL_START_PARAM}=1`;
}

/** Deep link into the F7 technique editor. */
export function techniqueEditPath(positionId: string, techniqueId: string): string {
  return `${libraryPositionPath(positionId)}?edit=${encodeURIComponent(techniqueId)}`;
}

/**
 * The router state of that link from the card's own page: closing the editor
 * goes back to the card (library/useLibraryNav.ts).
 */
export const CARD_EDITOR_ENTRY = { cardEditor: true } as const;

/**
 * The graph with a concept's filter on: what shows a concept outside the graph
 * (the standalone technique route's Why tab, a concept the search found).
 */
export function conceptGraphHref(conceptId: string): string {
  return `/graph?concept=${encodeURIComponent(conceptId)}`;
}

/** The query "Can I…?" opens with (`/rules?q=heel%20hook`). */
export const CAN_I_PARAM = 'q';

/** The rules hub with "Can I…?" already asked. */
export function rulesCanIPath(query: string): string {
  return `/rules?${CAN_I_PARAM}=${encodeURIComponent(query)}`;
}
