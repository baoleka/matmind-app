/**
 * Route table (SPEC §7). Declarative mode; screens are React.lazy.
 * NOTE: /technique/* is a SPLAT — technique ids contain `/` (§7 URL safety);
 * the router hands the splat decoded, and readers never decode it again
 * (nav.ts `safeDecodeId`).
 *
 * `/graph` is an EMPTY placeholder on purpose (Phase 1 spec §8): the graph
 * screen is mounted by App.tsx inside an <Activity>, because it has to
 * survive tab changes, which a route cannot. Dropping the route instead would
 * let the `*` catch-all redirect /graph to Today (facts G-A2).
 *
 * Every `element=` goes through `page()` (phase4 spec §4.1 VT-1): the
 * <ViewTransition> is the OUTERMOST thing in the element, so a tab change —
 * a Transition, since BrowserRouter wraps its location updates in one —
 * fades the old screen out (`page-out`) and the new one in (`page-in`).
 * `default="none"` (VT-2) keeps a Transition INSIDE a screen (a deferred
 * search, a Suspense reveal) from cross-fading the whole page. Both
 * boundaries stay auto-named: an explicit shared `name` would make React
 * throw "duplicate mounted name" when two screens overlap mid-transition.
 *
 * The boundary is KEYED by its screen component. Routes render every match
 * at the same place in the tree with no key of their own, so an unkeyed
 * boundary would survive a tab change and see only an `update` of its
 * children — which `default="none"` animates as nothing. Keyed, a change of
 * screen deletes one boundary (`exit`) and inserts another (`enter`); a
 * change that keeps the screen (`/rehearse` → `/rehearse/:id`) keeps the
 * boundary and the screen's state, exactly as the unwrapped routes did.
 *
 * Inside the boundary sits ONE stable host, `div.k-page`, and the screen
 * renders into it. A <ViewTransition> names its nearest host children, and
 * the browser SKIPS a running transition the moment a captured "new"
 * element stops rendering. A screen that swaps its root while the fade is
 * running therefore killed it. Today does exactly that: a spinner frame
 * until its live query resolves, then <TodayView/>, a different component,
 * so React replaced the named `main.k-screen` 20–120 ms in and Chrome cut
 * straight to the end (measured: Today's crossfade finished at 48–146 ms,
 * every other screen at ~300–370). The wrapper belongs to page(), never to a
 * screen, so no screen's loading states can detach it. It is a plain block
 * with no CSS: `#root` is block flow, the screens centre themselves
 * (`margin: 0 auto`) and size against the viewport, so layout is unchanged.
 * It must not be `display: contents`, because an element without a box
 * cannot be captured.
 */
import { lazy, useEffect, ViewTransition, type ReactElement } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { PAGE_ENTER, PAGE_EXIT } from './ui/layout/transitions';
import { loadAhead } from './ui/whenIdle';

const review = () => import('./screens/review/ReviewScreen');
const library = () => import('./screens/library/LibraryScreen');
const capture = () => import('./screens/capture/CaptureScreen');
/** Loaded once the app is idle, so a tab's first opening does not wait for its code. */
const TABS_AHEAD = [review, library, capture];

const TodayScreen = lazy(() => import('./screens/today/TodayScreen'));
const ReviewScreen = lazy(review);
const TechniqueScreen = lazy(() => import('./screens/technique/TechniqueScreen'));
const LibraryScreen = lazy(library);
const CaptureScreen = lazy(capture);
const InboxScreen = lazy(() => import('./screens/inbox/InboxScreen'));
const RehearseScreen = lazy(() => import('./screens/rehearse/RehearseScreen'));
const SettingsScreen = lazy(() => import('./screens/settings/SettingsScreen'));
const OffmatScreen = lazy(() => import('./screens/offmat/OffmatScreen'));
const RulesScreen = lazy(() => import('./screens/rules/RulesScreen'));

/** One key per screen component (see the header): the boundary's identity. */
const pageKeys = new Map<unknown, string>();
function pageKey(el: ReactElement): string {
  let key = pageKeys.get(el.type);
  if (key === undefined) {
    key = `page-${pageKeys.size}`;
    pageKeys.set(el.type, key);
  }
  return key;
}

/**
 * A route element in its page crossfade (VT-1), inside its stable host (see
 * the header). Exported for tests/shell.test.tsx only.
 */
export const page = (el: ReactElement) => (
  <ViewTransition key={pageKey(el)} default="none" enter={PAGE_ENTER} exit={PAGE_EXIT}>
    <div className="k-page">{el}</div>
  </ViewTransition>
);

export function AppRoutes() {
  useEffect(() => loadAhead(TABS_AHEAD), []);
  return (
    <Routes>
      <Route path="/" element={page(<TodayScreen />)} />
      <Route path="/review" element={page(<ReviewScreen />)} />
      {/* App.tsx renders the graph (Activity keep-alive); see the header. */}
      <Route path="/graph" element={null} />
      {/* Splat: technique ids may contain encoded slashes. */}
      <Route path="/technique/*" element={page(<TechniqueScreen />)} />
      <Route path="/library" element={page(<LibraryScreen />)} />
      <Route path="/library/:positionId" element={page(<LibraryScreen />)} />
      <Route path="/capture" element={page(<CaptureScreen />)} />
      <Route path="/inbox" element={page(<InboxScreen />)} />
      <Route path="/rehearse" element={page(<RehearseScreen />)} />
      <Route path="/rehearse/:techniqueId" element={page(<RehearseScreen />)} />
      <Route path="/settings" element={page(<SettingsScreen />)} />
      <Route path="/offmat" element={page(<OffmatScreen />)} />
      <Route path="/offmat/:view" element={page(<OffmatScreen />)} />
      <Route path="/rules" element={page(<RulesScreen />)} />
      <Route path="/rules/topic/:topicId" element={page(<RulesScreen />)} />
      <Route path="/rules/:view" element={page(<RulesScreen />)} />
      {/* Unknown URLs (stale share links, typos) land on Today. */}
      <Route path="*" element={page(<Navigate to="/" replace />)} />
    </Routes>
  );
}
