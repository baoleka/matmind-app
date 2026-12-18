/**
 * Graph v2 screen (Phase 1 spec §1.1, §7, §8 — design plan §4) — composition
 * ONLY. Every behaviour lives somewhere else on purpose:
 *
 *   data       `useGraphView(nowIso)` (Dexie live query, re-derived on the
 *              shared wall clock — local midnight, refocus)
 *   state      `graphStore.ts` (pure reducer) through `createGraphStore`
 *   effects    `effects.ts` (camera / url / haptics / worker / Dexie / timers)
 *   model      `useGraphModel` → React Flow nodes, and the map's lines
 *   canvas     `GraphCanvas` (inside `<ReactFlowProvider>`)
 *
 * so this file is three components and a list of effects:
 *
 *   GraphScreen  data + creation gate (spinner / empty state), memo'd because
 *                App.tsx keeps it mounted in an <Activity> across tab changes
 *   GraphMap     creates the store + runner ONCE in a ref and mounts the two
 *                providers (nothing here may re-render per frame)
 *   GraphShell   inside both providers: the chrome, and every listener the
 *                spec requires to be an effect with a complete cleanup
 *
 * ACTIVITY CONTRACT (spec §8, facts-react-motion 1.4): while the tab is
 * hidden React tears down every effect in this subtree and re-runs them on
 * show, while state, refs and the React Flow store survive. Two consequences
 * are load-bearing here:
 *
 * - the store and the effect runner are created in a REF, never in an effect,
 *   and `runner.dispose()` is never called from a cleanup — `dispose()` latches
 *   a `disposed` flag, so calling it on the first hide (or on StrictMode's
 *   double mount) would leave a permanently deaf store behind;
 * - the skeleton worker IS torn down on hide, and because terminating it
 *   strands the request in flight (`skeletonClient` never settles a killed
 *   worker), a show that finds the layout still loading re-issues the run.
 *
 * URL ownership (plan §9.1, spec §7): the graph owns its own history through
 * the reducer's `url` effect (`?t=` / `?p=` / `#id`), so the non-modal Sheet
 * is mounted WITHOUT `historyKey` — two writers would push two entries and
 * Android back would need two presses. Opening a sheet pushes a marked entry
 * and closing it pops that entry (effects.ts), so every `popstate` goes to
 * `runner.ownPop()` first; and nothing here reduces a location that is no
 * longer `/graph` (the router may already show the next tab). The pop handler
 * reads a Back once as the Back it is (the `hashchange` it queues is not read
 * again), and, when it crossed router entries, the entry it landed on once
 * more as a link, right after (the Back writes nothing then; that read
 * writes); the location effect leaves both to it, as browsers render the
 * router's pop first.
 *
 * Phase 2 (spec §1.2 / §3, P2-T7) — the learning modes are mounted here and
 * wired to the platform:
 *
 * - every mode surface (the card of what is in hand, the edge arrows, the
 *   chips, HUDs, recall card, mastered rings, the tour card and the summaries)
 *   comes from the lazily loaded `GraphModes.tsx`, the lists from
 *   `QuickNav.tsx`, the search's answers from `MapSearch.tsx` and the tools
 *   from `MapTools.tsx`: none of it is on the graph's load path (plan §7
 *   budget); nor are the tour / quiz / recall / lens / bloom reducer slices,
 *   which `ensureModeSlices()` loads on mount (store/registry.ts);
 * - dock.ts says what stands at the bottom of the map and in the side panel,
 *   one thing at a time, and how much of the stage it covers: the same answer
 *   for the camera, `--g-free-bottom` and the edge arrows (a tour step framed
 *   without the step card lands under it);
 * - keys go through `keyAction` (tour / quiz / recall-card keys, f 1 2 r m q,
 *   arrows); a hidden tab or Activity pauses a tour ('hidden');
 * - what the map can do with the open thing (Rehearse, Focus, Recall) is the
 *   action bar of its sheet's header (`SheetActions`, through `actionBar`),
 *   and the tour's ▶ Video opens the sheet on its Video tab (`initialTab`).
 *
 * Effect ORDER across the two components matters once: GraphMap publishes
 * the view to the store in a LAYOUT effect. React runs a child's passive
 * effects before its parent's, so with a passive publish GraphShell's
 * `structure/reconcile` reduced against the PREVIOUS view and a position
 * added after the map was ready was never placed or drawn. Every layout
 * effect of a commit runs before any passive one.
 */
import { Waypoints } from '../../ui/icons';
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode, RefObject } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ReactFlowProvider, useStoreApi } from '@xyflow/react';
import type { LayoutRow } from '../../db/dexie';
import { getLayoutQuery, PANEL_QUERY, subscribeLayoutQuery } from '../../ui/hooks/useMediaQuery';
import type { ActionBarSlot } from '../../ui/kit/ActionBar';
import { Button } from '../../ui/kit/Button';
import { EmptyState } from '../../ui/kit/EmptyState';
import { ErrorBoundary } from '../../ui/kit/ErrorBoundary';
import { Sheet } from '../../ui/kit/Sheet';
import { Spinner } from '../../ui/kit/Spinner';
import { useWallClock } from '../../ui/useWallClock';
import { useReducedMotionActive } from '../settings/motionStore';
import type { TechniqueNavTarget, TechniqueTab } from '../technique/techniqueLogic';
import {
  coverOf,
  DOCK_PX,
  panelOf,
  pillsOf,
  TOUR_CARD_IDLE,
  tourDetentFor,
  type DockHeights,
  type DockKind,
  type TourCardDetent,
} from './dock';
import { createEffectRunner, routerKeyOf, type EffectRunner } from './effects';
import { GraphCanvas } from './GraphCanvas';
import { setNodeActionSink, type AppNode } from './flowTypes';
import type { GraphView } from './graphData';
import { visibleTechniqueIds } from './graphLogic';
import { GraphToolbar } from './GraphToolbar';
import {
  INITIAL,
  type DeepLink,
  type GraphAction,
  type GraphUi,
  type SheetDetent,
} from './graphStore';
import { FIT_MARGIN } from './layout/grid';
import { loadLayout } from './layout/persist';
import { disposeSkeletonWorker } from './layout/skeletonClient';
import { disposePlans } from './lines/plans';
import type { TourDetent } from './learn/TourCard';
import { useZoomButtons } from './mapSettings';
import type { CameraApi, CoverResolver } from './motion/CameraDriver';
import { freeRect, unparkViewport, type ParkedCamera } from './motion/camera';
import { clearClusters } from './motion/cluster';
import { clearMoves } from './motion/moves';
import { clearDraws } from './motion/pathDraw';
import { MapPills } from './overlays/MapPills';
import { installSmokeHook } from './smokeHook';
import { nameOf } from './store/helpers';
import { ensureModeSlices } from './store/registry';
import { useGraphView } from './useGraphData';
import { conceptsKey, structureKey } from './useGraphModel';
import {
  createGraphStore,
  GraphStoreProvider,
  useDispatch,
  useGraphStoreApi,
  useGraphUi,
  type GraphStore,
} from './useGraphStore';
import { hasLinkContent, isGraphPath, parseDeepLink } from './urlState';
import './graph.css';

/**
 * Desktop = the side panel replaces the sheet (plan §4.5, spec §6). A layout
 * query: held still while a card's player is full screen (`holdLayout`).
 */
const DESKTOP_QUERY = PANEL_QUERY;
/** All three detents (plan §9 #1); `peek` keeps the map readable one-handed. */
const SHEET_SNAPS: readonly SheetDetent[] = ['peek', 'half', 'full'];
const selectSelf = (state: GraphUi): GraphUi => state;

/** The graph's page heading: the tab bar's label for this screen. */
export const GRAPH_HEADING = 'Graph';

/**
 * The root of every graph state (loading, empty, the map): ONE `<main>`
 * landmark with a visually hidden `h1` first (plan §3.3, the Phase 5 a11y
 * pass). The map is a full-bleed canvas with no visible title, and without
 * these axe's `page-has-heading-one` / `landmark-one-main` passed on `/graph`
 * only through its modal heuristic (a fixed element over ≥ 75 % of the
 * viewport). Inside `<main>` the toolbar's `<header>` is not a banner, and the
 * desktop `aside` stays a complementary landmark. The element keeps
 * `.g-screen`'s classes, so every `.g-screen > …` selector still matches.
 */
export function GraphMain({ className, children }: { className: string; children: ReactNode }) {
  return (
    <main className={className}>
      <h1 className="k-visually-hidden">{GRAPH_HEADING}</h1>
      {children}
    </main>
  );
}

// ─── On-demand pieces (lazy: the graph chunk carries only the first view) ───
//
// The sheet bodies, the filters, the tools, the search's answers, the
// long-press menu, the lists, the keyboard and every Phase 2 mode surface are
// each needed after a user action or a mode, never on a phone's first paint,
// so they load then (from the precache, so offline too) and stay out of the
// graph screen's chunk (plan §7 bundle budget). Each one renders under its own `<Suspense
// fallback={null}>`: nothing else on the map may flash. The mode surfaces
// share ONE chunk (`GraphModes.tsx`), fetched right after the map, and so
// does the keyboard (`GraphKeys.tsx`).

const TechniqueBody = lazy(() =>
  import('../technique/TechniqueSheet').then((m) => ({ default: m.TechniqueSheetBody })),
);
const PositionBody = lazy(() =>
  import('./PositionSheet').then((m) => ({ default: m.PositionSheetBody })),
);
const FilterSheet = lazy(() => import('./FilterSheet').then((m) => ({ default: m.FilterSheet })));
const LongPressMenu = lazy(() =>
  import('./LongPressMenu').then((m) => ({ default: m.LongPressMenu })),
);
const loadSearch = () => import('./MapSearch');
const MapSearch = lazy(() => loadSearch().then((m) => ({ default: m.MapSearch })));
const MapTools = lazy(() => import('./MapTools').then((m) => ({ default: m.MapTools })));
const loadLists = () => import('./QuickNav');
const ListsSheet = lazy(() => loadLists().then((m) => ({ default: m.ListsSheet })));
const ListsPanel = lazy(() => loadLists().then((m) => ({ default: m.ListsPanel })));
/** ONE import site for the shared mode chunk (each site carries its preload list). */
const loadModes = () => import('./GraphModes');
const FlowModes = lazy(() => loadModes().then((m) => ({ default: m.FlowModes })));
const StageModes = lazy(() => loadModes().then((m) => ({ default: m.StageModes })));
const ModeSheets = lazy(() => loadModes().then((m) => ({ default: m.ModeSheets })));
const ModePanel = lazy(() => loadModes().then((m) => ({ default: m.ModePanel })));
const PositionPanel = lazy(() => loadModes().then((m) => ({ default: m.PositionPanel })));
const ModeWatchers = lazy(() => loadModes().then((m) => ({ default: m.ModeWatchers })));
const SheetActions = lazy(() => loadModes().then((m) => ({ default: m.SheetActions })));
const GraphKeys = lazy(() => import('./GraphKeys').then((m) => ({ default: m.GraphKeys })));

/**
 * A mode surface's host (review #7, finding 1): its Suspense inside its OWN
 * boundary, fallback null. A failed `GraphModes` / `GraphKeys` / mode-slice
 * fetch (flaky gym Wi-Fi before the service worker controls the page) then
 * turns the modes off — the recall toggle, quiz, tour, keyboard — and leaves
 * the map, its sheets and navigation working, where the route's boundary
 * would replace the whole screen with the reload card. A browser that caches
 * the failed module retries only on a reload, which brings the modes back.
 */
export function ModeSuspense({
  children,
  fallback = null,
}: {
  children: ReactNode;
  /** What stands in while the chunk loads, or for good when it fails (a sheet's own actions). */
  fallback?: ReactNode;
}) {
  return (
    <ErrorBoundary fallback={fallback} label="graph modes">
      <Suspense fallback={fallback}>{children}</Suspense>
    </ErrorBoundary>
  );
}

// ─── Shell (inside both providers) ──────────────────────────────────────────

/**
 * What the location effect and the pop handler share. A Back or Forward is
 * the pop handler's to read, and it reads one across router entries twice,
 * in SPEC §URL's order: as the Back it is, then the entry it landed on as a
 * link.
 */
interface PopReads {
  /** The router key of the entry the screen read last. */
  key: string | null;
  /** The pop handler is listening. */
  listening: boolean;
  /** The last popstate the pop handler read. */
  last: Event | null;
  /**
   * The URLs of the traversals the screen read whose `hashchange` may still
   * come (the last few): each consumes its own, which is not read again.
   */
  popped: string[];
}

/** A traversal to `href` read: its `hashchange` is not read again. */
function readTraversal(reads: PopReads, href: string): void {
  reads.popped.push(href);
  if (reads.popped.length > 8) reads.popped.shift();
}

/** `link` read as a link: a bare `/graph` gets the kept state written back. */
function readLink(
  link: DeepLink,
  dispatch: (action: GraphAction) => void,
  runner: EffectRunner,
): void {
  dispatch({ type: 'deeplink', link });
  if (!hasLinkContent(link)) runner.showUrl?.();
}

interface GraphShellProps {
  view: GraphView;
  /** The instant the view was derived at (the shared wall clock) — every encoding reads it (spec §4.2). */
  nowIso: string;
  /** Published by `<CameraDriver>` through `<GraphCanvas>`. */
  camera: RefObject<CameraApi | null>;
  /** The effect runner, asked first on every `popstate` (`ownPop`). */
  runner: EffectRunner;
  /** React Flow `onError` sink, read by the smoke hook (G6). */
  errors: string[];
}

function GraphShell({ view, nowIso, camera, runner, errors }: GraphShellProps) {
  const dispatch = useDispatch();
  const store = useGraphStoreApi();
  // The React Flow store (stable), NOT `useReactFlow()`: that hook subscribes
  // to `viewportInitialized` and returns a new object when it flips, which
  // would re-run the viewport park below for nothing.
  const flowStore = useStoreApi<AppNode>();
  const navigate = useNavigate();
  const location = useLocation();
  // The shell renders every piece of chrome, so it wants the whole state; the
  // selector is module-scope and `useGraphUi` memoises on (state, selector),
  // so this is one subscription and zero extra renders.
  const ui = useGraphUi(selectSelf);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const bandRef = useRef<HTMLElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const [topPx, setTopPx] = useState(0);
  /**
   * How many times higher than wide the map's free room is: what the map is
   * stretched to on a phone (`GraphUi.stretch`). Kept for the width it was
   * measured at: a keyboard that takes half the height must not re-draw the map.
   */
  const aspectRef = useRef({ width: 0, aspect: 0 });
  const measureAspect = useCallback((): number => {
    const band = bandRef.current;
    const stage = stageRef.current;
    if (band === null || stage === null) return 0;
    const box = stage.getBoundingClientRect();
    if (box.width > 0 && box.width !== aspectRef.current.width) {
      const { w, h } = freeRect(
        { w: box.width, h: box.height },
        {
          cover: null,
          isDesktop: getLayoutQuery(DESKTOP_QUERY),
          topPx: Math.max(0, band.getBoundingClientRect().bottom - box.top),
        },
      );
      const room = (v: number): number => Math.max(1, v - 2 * FIT_MARGIN);
      aspectRef.current = { width: box.width, aspect: room(h) / room(w) };
    }
    return aspectRef.current.aspect;
  }, []);
  /** Px of fixed chrome under the stage (the tab bar + safe area): the sheet stops there. */
  const [sheetInset, setSheetInset] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Latched on the first open: the modal sheet stays mounted afterwards so
  // its exit animation can play (the kit animates a close, not an unmount).
  const [filtersUsed, setFiltersUsed] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolsUsed, setToolsUsed] = useState(false);
  const toolsRef = useRef<HTMLButtonElement | null>(null);
  const [listsUsed, setListsUsed] = useState(false);
  if (ui.quickNav && !listsUsed) setListsUsed(true);
  /** The search's answers are in sight (put away, the words still dim the map). */
  const [finding, setFinding] = useState(false);
  const zoomShown = useZoomButtons();
  const [sheetTitle, setSheetTitle] = useState<string | undefined>(undefined);
  /** The tour step card's detent (lifted: the camera's free rect reads it). */
  const [tourCard, setTourCard] = useState<TourCardDetent>(TOUR_CARD_IDLE);
  /** The row under the toolbar, as it stands there now: 0 without one. */
  const [rowPx, setRowPx] = useState(0);
  /** How much of the stage each card in hand takes, as last measured. */
  const [dockPx, setDockPx] = useState<DockHeights>(DOCK_PX);
  const onDockHeight = useCallback((kind: DockKind, px: number) => {
    setDockPx((now) => (now[kind] === px ? now : { ...now, [kind]: px }));
  }, []);
  /** A technique the tour's ▶ Video asked to open on its Video tab. */
  const [videoFor, setVideoFor] = useState<string | null>(null);

  // Creation gate (spec §1.1 / §4 "all UI reads via useLiveQuery"): an empty
  // database gets onboarding, not an empty canvas (audit D4). It latches on
  // `ui.ready`, so a map the user empties later stays a map.
  const empty = !ui.ready && view.positionIds.length === 0;

  // ── Viewport across an Activity hide (spec §8 / T6 acceptance: "switching
  // tabs and returning keeps expansion / selection / viewport"). React Flow
  // does NOT keep it: its StoreUpdater's cleanup resets the whole flow store
  // on hide (transform, size, `panZoom`), and a show re-runs ZoomPane's mount
  // effect, which builds a fresh XYPanZoom from `defaultViewport` — {0, 0, 1}
  // — before any effect of ours runs (children first). So:
  //
  // - PARK in a LAYOUT cleanup: layout effects are torn down in the hide
  //   commit itself, before any passive cleanup, so the transform is read
  //   before that reset whatever the tree order;
  // - RESTORE in a passive effect, after ZoomPane has its new XYPanZoom, and
  //   re-base the camera's MotionValues on it. This effect is declared FIRST
  //   on purpose: every later show-time effect that may start a camera move
  //   (deep link, phone ↔ desktop, reconcile) must start it from here.
  //
  // `flowStore` and `camera` are stable, so only a hide / show (or StrictMode's
  // double mount, where the parked view is the one on screen) runs these.
  const parkedRef = useRef<ParkedCamera | null>(null);
  useLayoutEffect(
    () => () => {
      const { transform, width, height, panZoom } = flowStore.getState();
      // No live flow (the empty-map gate): nothing on screen to keep.
      parkedRef.current =
        panZoom === null
          ? null
          : {
              viewport: { x: transform[0], y: transform[1], zoom: transform[2] },
              size: { w: width, h: height },
            };
    },
    [flowStore],
  );
  useEffect(() => {
    const parked = parkedRef.current;
    parkedRef.current = null;
    if (parked !== null) {
      const { width, height, panZoom } = flowStore.getState();
      // Synchronous: d3 applies an untimed transform in the call, and its
      // `zoom` handler writes the store (TierController follows it).
      void panZoom?.setViewport(unparkViewport(parked, { w: width, h: height }));
    }
    camera.current?.resync();
  }, [camera, flowStore]);

  // ── Creation gate → `ready` (spec §2.3): the stored skeleton first, so a
  // returning user never sees the map re-lay itself out.
  useEffect(() => {
    if (store.getState().ready || view.positionIds.length === 0) return;
    let cancelled = false;
    const land = (rows: LayoutRow[]): void => {
      if (cancelled) return;
      dispatch({
        type: 'ready',
        rows,
        link: parseDeepLink(window.location),
        isDesktop: getLayoutQuery(DESKTOP_QUERY),
        aspect: measureAspect(),
      });
    };
    void loadLayout()
      .then(land)
      .catch(() => land([]));
    return () => {
      cancelled = true;
    };
  }, [dispatch, measureAspect, store, view]);

  // ── Sync brought new positions / dropped some (spec §7, G11).
  const key = useMemo(() => structureKey(view), [view]);
  const keyRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = keyRef.current;
    keyRef.current = key;
    if (previous !== null && previous !== key) dispatch({ type: 'structure/reconcile' });
  }, [key, dispatch]);

  // ── Sync brought or dropped a concept (round 14): sent whenever
  // `conceptsKey` moves, after this emission's structure reconcile too.
  const concepts = useMemo(() => conceptsKey(view), [view]);
  const conceptsRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = conceptsRef.current;
    conceptsRef.current = concepts;
    if (previous !== null && previous !== concepts) dispatch({ type: 'concepts/reconcile' });
  }, [concepts, dispatch]);

  // ── Deep link, re-read on every Activity show (spec §8): effects re-run
  // there, which is exactly how returning to the tab honours a link that
  // arrived meanwhile (the Review card's "View on graph" link). The camera was
  // already re-based by the viewport restore above; re-basing it HERE, after
  // the dispatch, would `jump()` the MotionValues and kill the very spring the
  // link just started.
  //
  // A BARE `/graph` (the tab bar's link) asks for nothing, so the state the
  // Activity kept wins, and the address bar is rewritten to say so: without
  // that a refresh or a share lost an open sheet, and Android back left the
  // tab instead of closing it (runner.showUrl pushes the sheet's entry back).
  //
  // A Back or Forward across router entries moves the key too, but while the
  // pop handler listens it is that handler's to read (below), whichever runs
  // first. In a browser React renders the router's new location BEFORE the
  // handler: react-router's listener comes first, and a transition started
  // during a popstate renders in the microtask checkpoint after it, where
  // `window.event` is still that popstate (adversarial review rounds 2 and 3
  // of cloud-lows: read here, the entry was read before the Back, or after it
  // from the bar the Back had rewritten). Rendered after the handler, the key
  // is the one it read.
  const pops = useRef<PopReads>({ key: null, listening: false, last: null, popped: [] });
  useEffect(() => {
    const reads = pops.current;
    if (reads.listening) {
      const event = window.event;
      if (event?.type === 'popstate' && event !== reads.last) return;
      if (location.key === reads.key) return;
    }
    // The key of the entry it reads: the router's own may be an older one's,
    // when this effect waited for a page transition and the history moved on
    // meanwhile (cloud-lows review round 3: the next Back on that entry read
    // as one across router entries).
    reads.key = routerKeyOf(window.history.state);
    if (!isGraphPath(window.location.pathname)) return;
    readLink(parseDeepLink(window.location), dispatch, runner);
  }, [location.key, dispatch, runner]);

  // ── Platform back / forward and bare hash links. The runner sees every
  // pop first: the one a closing sheet asked for is not a platform back.
  // Neither handler may reduce ANOTHER route's location (leaving the graph
  // with browser back would clear the concept filter from `/review`'s URL).
  // A traversal that changes the fragment queues a `hashchange` after its
  // `popstate` (HTML: history traversal), naming the URL the pop handler
  // read: it is that traversal, already read once, as the Back it is (one
  // layer of the entry, SPEC §URL), so it is not read again as a link — nor
  // one naming a URL that is no longer the current location, rewritten by a
  // read since (cloud-lows review round 4).
  useEffect(() => {
    const reads = pops.current;
    const onPop = (event: PopStateEvent): void => {
      readTraversal(reads, window.location.href);
      reads.last = event;
      // The entry it lands on, read once for both reads.
      const link = parseDeepLink(window.location);
      const key = routerKeyOf(window.history.state);
      const crosses = key !== reads.key;
      reads.key = key;
      const own = runner.ownPop?.() === true;
      if (!isGraphPath(window.location.pathname)) return;
      // Across router entries the Back writes nothing, and its entry is read
      // again as a link, which writes (SPEC §URL).
      if (!own) dispatch({ type: 'popstate', link, crosses });
      if (crosses) readLink(link, dispatch, runner);
    };
    const onHash = (event: HashChangeEvent): void => {
      // A traversal read already (two queued in one task fire popstate,
      // popstate, then both hashchanges).
      const read = reads.popped.indexOf(event.newURL);
      if (read >= 0) {
        reads.popped.splice(read, 1);
        return;
      }
      // Not the current location any more, which is what this would read:
      // something read since has rewritten it (cloud-lows review round 4: a
      // show's read after a page transition left this to be read again).
      if (event.newURL !== window.location.href) return;
      if (!isGraphPath(window.location.pathname)) return;
      dispatch({ type: 'deeplink', link: parseDeepLink(window.location) });
    };
    reads.listening = true;
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onHash);
    return () => {
      reads.listening = false;
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', onHash);
    };
  }, [dispatch, runner]);

  // ── Phone ↔ desktop (fixes audit D3: `isMobile` was read once).
  useEffect(() => {
    const sync = (): void => {
      const isDesktop = getLayoutQuery(DESKTOP_QUERY);
      dispatch({ type: 'viewport/set', isDesktop, aspect: measureAspect() });
    };
    sync(); // it may have changed (rotation, window resize) while hidden
    const stage = stageRef.current;
    const turned =
      stage === null || typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    if (stage !== null) turned?.observe(stage);
    const off = subscribeLayoutQuery(DESKTOP_QUERY, sync);
    return () => {
      off();
      turned?.disconnect();
    };
    // `empty` swaps the whole subtree, so the stage is a new node.
  }, [dispatch, empty, measureAspect]);

  // ── The toolbar band the camera must keep clear (`freeRect.topPx`, G3).
  // Measured against the stage, so a taller band (safe area, wrapped row)
  // moves the free rect without any component knowing about the camera.
  useEffect(() => {
    const band = bandRef.current;
    const stage = stageRef.current;
    if (band === null || stage === null) return;
    const measure = (): void => {
      const box = stage.getBoundingClientRect();
      const bottom = band.getBoundingClientRect().bottom - box.top;
      setTopPx(Math.max(0, Math.round(bottom)));
      // The tab bar sits OVER `.g-screen`'s stacking context, so the sheet's
      // detents must be measured above it (checklist F4) — and against the
      // same stage height the camera's `sheetInsetPx` uses.
      setSheetInset(Math.max(0, Math.round(window.innerHeight - box.bottom)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(band);
    observer.observe(stage);
    return () => observer.disconnect();
    // `empty` swaps the whole subtree, so the band and the stage are new nodes.
  }, [empty]);

  // ── The layout worker is the one heavyweight resource that must not
  // survive a hidden tab (spec §8). Terminating it strands a request in
  // flight, so a show that finds a skeleton still owed re-issues the run
  // (`structure/reconcile` bumps `layoutIntent`): the first layout, or an
  // auto-arrange still collapsing / waiting for its layout — its stage timer
  // survives the hide, but the reply it waits for never would.
  useEffect(() => {
    const { layoutStatus, arranging } = store.getState();
    const owed =
      layoutStatus === 'loading' ||
      (arranging !== null && (arranging.stage === 'collapse' || arranging.stage === 'awaitLayout'));
    if (owed) dispatch({ type: 'structure/reconcile' });
    return () => {
      disposeSkeletonWorker();
      disposePlans();
    };
  }, [dispatch, store]);

  // ── The lazy mode slices (store/registry.ts): fetched right after the
  // map, like the mode surfaces, so the first mode action finds them
  // registered. The error is dropped here: a failed fetch also fails the
  // always-mounted mode surfaces that import the chunk (the route's error
  // boundary offers a reload), and `ensureModeSlices()` forgets it, so the
  // store's safety net asks again on the first action that needs the slices.
  useEffect(() => {
    ensureModeSlices().catch(() => undefined);
  }, []);

  // ── The action a node raises on its own (T4's module-scope sink): the long
  // press, which has no React Flow event to ride on. Nothing else may write
  // it, and it is nulled on teardown so a node rendered elsewhere stays inert.
  useEffect(() => {
    setNodeActionSink(dispatch);
    return () => setNodeActionSink(null);
  }, [dispatch]);

  // ── Smoke hook (spec §8 / G6): every field is a getter over the live
  // store, so there is no snapshot to refresh after a dispatch.
  useEffect(
    () =>
      installSmokeHook({
        getState: () => store.getState(),
        dispatch,
        positionIds: () => viewRef.current.positionIds,
        childrenOf: (id) => viewRef.current.nodes.get(id)?.children ?? [],
        homeSuggestion: () => viewRef.current.homeSuggestion,
        errors,
      }),
    [dispatch, store, errors],
  );

  // ── Handlers ──────────────────────────────────────────────────────────────

  const onFlowError = useCallback(
    (code: string, message: string) => {
      errors.push(`${code} ${message}`);
    },
    [errors],
  );

  const closeSheet = useCallback(() => {
    dispatch({ type: 'sheet/close' });
  }, [dispatch]);

  const onSnapChange = useCallback(
    (detent: SheetDetent) => {
      dispatch({ type: 'sheet/detent', detent });
    },
    [dispatch],
  );

  const onSheetNavigate = useCallback(
    (target: TechniqueNavTarget) => {
      if (target.kind === 'concept') {
        // A concept the graph does not know yet (the sheet's own data synced
        // first) has nothing to show: the tap does nothing, rather than
        // clearing the filter, and works once the graph has it (adversarial
        // review rounds 15 and 16).
        if (!view.concepts.some((c) => c.id === target.id)) return;
        // Close first: the highlighted nodes have to be visible to be read.
        dispatch({ type: 'sheet/close' });
        // A Why-tab concept shows THAT concept (the Phase 1 link's meaning).
        dispatch({ type: 'filters/concept', ids: [target.id] });
        return;
      }
      dispatch({ type: 'navigate', id: target.id });
    },
    [dispatch, view],
  );

  const onZoom = useCallback(
    (factor: number) => {
      dispatch({ type: 'camera/request', goal: { kind: 'zoomBy', factor } });
    },
    [dispatch],
  );
  const closeTools = useCallback(() => setToolsOpen(false), []);
  const closeFinding = useCallback(() => setFinding(false), []);
  const closeLists = useCallback(() => {
    dispatch({ type: 'quickNav/set', open: false });
  }, [dispatch]);

  // ── Phase 2 wiring ────────────────────────────────────────────────────────

  /** What the camera, `--g-free-bottom` and the edge arrows keep clear of (read at run time). */
  const covers = useCallback<CoverResolver>(
    (s) => coverOf(s, view, tourCard, dockPx),
    [view, tourCard, dockPx],
  );

  const onTourDetent = useCallback(
    (detent: TourDetent) => {
      setTourCard({ key: store.getState().chain.startedAtMs, detent });
    },
    [store],
  );

  /** ▶ Video on the step card: the technique's sheet, on its Video tab (pacing pauses). */
  const onVideo = useCallback(
    (techId: string) => {
      setVideoFor(techId);
      dispatch({ type: 'navigate', id: techId });
    },
    [dispatch],
  );

  // ── Render ────────────────────────────────────────────────────────────────

  const siblings = useMemo(() => visibleTechniqueIds(view.nodes), [view.nodes]);
  const sheet = ui.sheet;

  // A fresh SheetBody per opening. The kit reads `initialSnap` at mount only,
  // and AnimatePresence revives the exiting body when a sheet re-opens inside
  // its ~500 ms exit — it came back at the OLD detent while the reducer (and
  // the camera's free rect) said 'half'. Bumped on every closed → open edge,
  // derived during render (React's "adjust state on prop change" pattern).
  // The same edge forgets a ▶ Video request once its sheet has closed.
  const [sheetEpoch, setSheetEpoch] = useState({ open: sheet !== null, n: 0 });
  if (sheetEpoch.open !== (sheet !== null)) {
    setSheetEpoch({ open: sheet !== null, n: sheetEpoch.n + (sheet !== null ? 1 : 0) });
    if (sheet === null && videoFor !== null) setVideoFor(null);
  }
  const filterCount = ui.filters.conceptIds.length + (ui.filters.type === null ? 0 : 1);
  // A hidden name is not to be found, and a quiz's answers are one tap from one.
  const searchOff = ui.recall.on ? 'Off in recall' : ui.quiz !== null ? 'Off in a quiz' : null;
  const tourDetent = tourDetentFor(ui, tourCard);
  /** The map's actions on the open thing, in its header; until their chunk is there, the sheet's own. */
  const sheetActionBar =
    (kind: 'technique' | 'position', id: string): ActionBarSlot =>
    (own, last, label) => (
      <ModeSuspense fallback={own}>
        <SheetActions view={view} id={id} kind={kind} last={last} label={label} />
      </ModeSuspense>
    );
  const body =
    sheet === null ? null : sheet.kind === 'technique' ? (
      <TechniqueBody
        key={sheet.id}
        techniqueId={sheet.id}
        onClose={closeSheet}
        onNavigate={onSheetNavigate}
        visibleSiblingIds={siblings}
        onTitle={setSheetTitle}
        initialTab={videoFor === sheet.id ? ('video' satisfies TechniqueTab) : undefined}
        actionBar={sheetActionBar('technique', sheet.id)}
      />
    ) : (
      <PositionBody
        key={sheet.id}
        positionId={sheet.id}
        onClose={closeSheet}
        onTitle={setSheetTitle}
        actionBar={sheetActionBar('position', sheet.id)}
      />
    );
  const sheetHost = body === null ? null : <Suspense fallback={<Spinner />}>{body}</Suspense>;

  /** The desktop's side panel: one thing at a time, as at the bottom of a phone (dock.ts). */
  const panel = panelOf(ui, view);
  let panelLabel = 'Details';
  let panelBody: ReactNode = null;
  if (ui.isDesktop) {
    switch (panel.kind) {
      case 'lists':
        panelLabel = 'Lists';
        panelBody = (
          <ModeSuspense>
            <ListsPanel view={view} onClose={panel.asked ? closeLists : undefined} />
          </ModeSuspense>
        );
        break;
      case 'sheet':
        // The thing's own header names it and closes it.
        panelLabel = sheetTitle ?? panelLabel;
        panelBody = <div className="g-panel-body">{sheetHost}</div>;
        break;
      case 'mode':
        panelBody = (
          <ModeSuspense>
            <ModePanel view={view} onVideo={onVideo} />
          </ModeSuspense>
        );
        break;
      case 'position':
        panelLabel = nameOf(view, panel.id);
        panelBody = (
          <ModeSuspense>
            <PositionPanel view={view} id={panel.id} />
          </ModeSuspense>
        );
        break;
    }
  }

  if (empty) {
    return (
      <GraphMain className="g-screen g-screen--gate">
        <EmptyState
          icon={Waypoints}
          title="No map yet"
          body="Add a position and its techniques in the Library, and the map draws itself from them."
          action={
            <Button
              onClick={() => {
                void navigate('/library');
              }}
            >
              Open the Library
            </Button>
          }
        />
      </GraphMain>
    );
  }

  // `.g-screen--panel` comes from the SAME flag that mounts `.g-panel` (not a
  // CSS media query), so the floating chrome that has to stop at the panel's
  // left edge can never disagree with the panel mid-resize.
  return (
    <GraphMain className={ui.isDesktop ? 'g-screen g-screen--panel' : 'g-screen'}>
      <GraphToolbar
        bandRef={bandRef}
        search={ui.filters.search}
        onSearch={(value) => {
          setFinding(true);
          dispatch({ type: 'filters/search', value });
        }}
        onFind={() => {
          setFinding(true);
          // Ahead of the first letter; a failure shows when it is needed.
          loadSearch().catch(() => undefined);
        }}
        searchOff={searchOff}
        inputRef={searchRef}
        results={
          searchOff === null && ui.filters.search.trim() !== '' ? (
            <ModeSuspense>
              <MapSearch
                query={ui.filters.search}
                open={finding}
                field={searchRef}
                onClose={closeFinding}
              />
            </ModeSuspense>
          ) : null
        }
        filterCount={filterCount}
        onOpenFilters={() => {
          setFiltersUsed(true);
          setFiltersOpen(true);
        }}
        toolsRef={toolsRef}
        toolsOpen={toolsOpen}
        onTools={() => {
          setToolsUsed(true);
          setToolsOpen((was) => !was);
        }}
      >
        {toolsUsed && (
          <ModeSuspense>
            <MapTools
              open={toolsOpen}
              popover={ui.isDesktop}
              anchor={toolsRef}
              onClose={closeTools}
            />
          </ModeSuspense>
        )}
      </GraphToolbar>

      <div className="g-stage" ref={stageRef}>
        <GraphCanvas
          view={view}
          nowIso={nowIso}
          topPx={topPx}
          rowPx={rowPx}
          camera={camera}
          onFlowError={onFlowError}
          coverOf={covers}
        >
          <ModeSuspense>
            <FlowModes view={view} />
          </ModeSuspense>
        </GraphCanvas>
        <ModeSuspense>
          <StageModes
            view={view}
            nowIso={nowIso}
            topPx={topPx}
            rowPx={rowPx}
            cover={covers(ui)}
            onRowHeight={setRowPx}
            onDockHeight={onDockHeight}
          />
        </ModeSuspense>
        <MapPills
          pills={pillsOf(ui, view)}
          zoom={zoomShown}
          onOverview={() => dispatch({ type: 'overview' })}
          onLists={() => dispatch({ type: 'quickNav/set', open: true })}
          onZoom={onZoom}
        />
        {ui.menu !== null && (
          <Suspense fallback={null}>
            <LongPressMenu
              id={ui.menu.id}
              label={view.nodes.get(ui.menu.id)?.name}
              onPick={(item) => dispatch({ type: 'menu/pick', item })}
            />
          </Suspense>
        )}
      </div>

      {/* Desktop keeps the panel mounted whatever is in hand, because
          `freeRect` subtracts PANEL_PX unconditionally on desktop (spec §6):
          a panel that came and went would make the camera's free rect lie
          half the time. With nothing in hand it holds the lists. */}
      {ui.isDesktop ? (
        <aside className="g-panel" aria-label={panelLabel}>
          {panelBody}
        </aside>
      ) : (
        <>
          {/* Before the graph's sheet: a video opened mid-tour covers the card. */}
          <ModeSuspense>
            <ModeSheets
              view={view}
              bottomInset={sheetInset}
              tourDetent={tourDetent}
              onTourDetent={onTourDetent}
              onVideo={onVideo}
            />
          </ModeSuspense>
          <Sheet
            key={sheetEpoch.n}
            open={sheet !== null}
            onClose={closeSheet}
            title={sheetTitle}
            titleHidden
            modal={false}
            snaps={SHEET_SNAPS}
            initialSnap={sheet?.detent ?? 'half'}
            onSnapChange={onSnapChange}
            bottomInset={sheetInset}
          >
            {sheetHost}
          </Sheet>
          {/* Last, so over both: `/graph?nav=tonight#<technique>` (the link Today's
              drill card writes) lands with the technique's sheet AND the lists
              open. Never during a quiz: every list opens techniques whose sheet
              names the leads-to it asks for. */}
          {listsUsed && (
            <ModeSuspense>
              <ListsSheet
                view={view}
                open={ui.quickNav && ui.quiz === null}
                bottomInset={sheetInset}
                onClose={closeLists}
              />
            </ModeSuspense>
          )}
        </>
      )}

      <ModeSuspense>
        <ModeWatchers view={view} />
        <GraphKeys view={view} searchRef={searchRef} />
      </ModeSuspense>

      {filtersUsed && (
        <Suspense fallback={null}>
          <FilterSheet
            open={filtersOpen}
            onClose={() => setFiltersOpen(false)}
            concepts={view.concepts}
            conceptIds={ui.filters.conceptIds}
            onConcept={(ids) => dispatch({ type: 'filters/concept', ids })}
            type={ui.filters.type}
            onType={(value) => dispatch({ type: 'filters/type', value })}
            onClear={() => dispatch({ type: 'filters/clear' })}
          />
        </Suspense>
      )}
    </GraphMain>
  );
}

// ─── Runtime (store + runner + the two mutable handles) ─────────────────────

/**
 * Everything that must outlive an Activity hide, built OUTSIDE React so no
 * ref is touched during render: the store, the runner, the camera handle the
 * driver publishes into, and the `onError` sink the smoke hook reads.
 *
 * `dispose()` is deliberately absent from the React lifecycle — it latches a
 * `disposed` flag inside the runner, and the Activity runs effect cleanups on
 * every hide, so calling it there would leave a permanently deaf store.
 */
interface GraphRuntime {
  store: GraphStore;
  runner: EffectRunner;
  camera: RefObject<CameraApi | null>;
  errors: string[];
  /** Keeps `ctx.view` current without a ref the render phase could touch. */
  setView(view: GraphView): void;
  /** OS preference OR the in-app toggle, read per effect (facts-motion 3.4.5). */
  setReduced(reduced: boolean): void;
}

function createRuntime(view: GraphView, reduced: boolean): GraphRuntime {
  // A new runtime is a fresh INITIAL state, and it owns the module-scope
  // motion registries from here on: a remount (error boundary reset, HMR)
  // must not inherit the previous instance's cluster progress —
  // a cluster left at 1 made the next expand pop in with no emergence — nor
  // its path-draw progress (a route edge left drawn), nor its still-running
  // animations settling into an orphaned store. Never in
  // an effect cleanup: an Activity hide would strand mounted strips at 0.
  clearClusters();
  clearMoves();
  clearDraws();
  let latestView = view;
  let latestReduced = reduced;
  const camera: RefObject<CameraApi | null> = { current: null };
  const errors: string[] = [];
  let store: GraphStore | null = null;
  const runner = createEffectRunner({
    camera,
    dispatch: (action: GraphAction) => store?.dispatch(action),
    getState: () => store?.getState() ?? INITIAL,
    reduced: () => latestReduced,
    nowIso: () => new Date().toISOString(),
  });
  store = createGraphStore(runner, { getView: () => latestView });
  return {
    store,
    runner,
    camera,
    errors,
    setView: (next) => {
      latestView = next;
    },
    setReduced: (next) => {
      latestReduced = next;
    },
  };
}

function GraphMap({ view, nowIso }: { view: GraphView; nowIso: string }) {
  const reduced = useReducedMotionActive();

  const [runtime] = useState(() => createRuntime(view, reduced));
  // LAYOUT effects on purpose (see the header): the children's passive
  // effects — `structure/reconcile`, the deep link, the camera — must reduce
  // against THIS commit's view.
  useLayoutEffect(() => {
    runtime.setView(view);
  }, [runtime, view]);
  useLayoutEffect(() => {
    runtime.setReduced(reduced);
  }, [runtime, reduced]);

  return (
    <GraphStoreProvider store={runtime.store}>
      <ReactFlowProvider>
        <GraphShell
          view={view}
          nowIso={nowIso}
          camera={runtime.camera}
          runner={runtime.runner}
          errors={runtime.errors}
        />
      </ReactFlowProvider>
    </GraphStoreProvider>
  );
}

// ─── Data + creation gate ───────────────────────────────────────────────────

function GraphScreenBody() {
  // The graph's ONE clock (plan §5.3 / §4.4): the shared wall clock Today and
  // the Review badge read, so due pulses, due counts and retrievability
  // re-derive at local midnight and on refocus — a live query alone kept
  // yesterday's (useGraphData.ts). The view and every encoding read the same
  // instant.
  const nowIso = useWallClock().toISOString();
  const view = useGraphView(nowIso);
  if (view === undefined) {
    return (
      <GraphMain className="g-screen g-screen--gate">
        <Spinner />
      </GraphMain>
    );
  }
  // The store is created as soon as there is a view, and the EMPTY STATE is
  // the shell's own branch (spec §1.1: `positionIds.length === 0 && !ready`):
  // the `!ready` half is the store's, so the gate has to sit under it — and
  // that is also what keeps a map the user just emptied from bouncing back to
  // onboarding.
  return <GraphMap view={view} nowIso={nowIso} />;
}

export default memo(GraphScreenBody);
