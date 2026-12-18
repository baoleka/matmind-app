/**
 * Bottom tab bar (SPEC §7): Today / Graph / Capture (center FAB) / Review /
 * Library. Thumb-zone, 48px targets, safe-area padded. At ≥ 840px the same
 * tree becomes the left nav rail in CSS alone (tokens.css; phase4 spec D-2 —
 * one DOM, five NavLinks, the FAB ordered to the bottom).
 *
 * Phase 4 (spec §1.2): the active tab holds the springing pill (TabPill, a
 * lazy chunk); the bar sits outside every page <ViewTransition> and
 * tabbar.css keeps it above the screens' snapshots during a crossfade.
 *
 * No `aria-keyshortcuts` (follow-up A1): each tab opens on a `g` chord
 * (shortcuts.ts NAV_TARGETS), and ARIA has no key-SEQUENCE syntax — a space
 * separates alternatives, so "g t" would announce two single-key shortcuts
 * that do not exist. The chords stay discoverable through the `?` sheet
 * (ShortcutsSheet renders SHORTCUTS); the attribute is for real single-key
 * or modifier shortcuts only.
 *
 * The Review tab carries the count of the weekly theme's queue (Phase 3
 * spec §3.3; since 388067e, owner decision 2026-10-08 — `useDueCount`'s
 * `countThemeQueue`, SPEC §7): the neutral kit Badge — information, not an
 * alarm, never the accent or danger tint — shown only while that queue holds
 * a card. Not the SM-2 due count: a theme card not asked this week counts
 * though not due, a due card outside the theme does not, and with no theme
 * there is no badge. Evaluated against the shared wall clock so it also
 * updates at local midnight, not only when a grade writes srs_state. Under
 * SSR the live query has no value yet (undefined), so no badge renders — nor
 * after a failed IndexedDB read (`loadThemeQueue`'s try/catch contains it).
 *
 * The bar mounts OUTSIDE the route error boundary, so the badge — the one
 * piece of it that reads IndexedDB — sits in its OWN small boundary
 * (follow-up A6): whatever it throws, the Review tab renders without a badge
 * and the app stays up; the next wall-clock tick (refocus, local midnight)
 * resets the boundary and retries. The badge reads `useDueCount` from its
 * own small module, so todayHooks / todayLogic stay out of the entry chunk.
 */
import { lazy, memo, Suspense } from 'react';
import { NavLink } from 'react-router';
import { haptic } from '../../pwa/haptics';
import { useDueCount } from '../../screens/today/useDueCount';
import { ClipboardCheck, Icon, Illustration, Library, Plus, Sun, Waypoints } from '../icons';
import { Badge } from '../kit/Badge';
import { ErrorBoundary } from '../kit/ErrorBoundary';
import { useWallClock } from '../useWallClock';
import './tabbar.css';

const SIDE_TABS = [
  { to: '/', label: 'Today', end: true, icon: <Icon icon={Sun} size={24} /> },
  { to: '/graph', label: 'Graph', end: false, icon: <Icon icon={Waypoints} size={24} /> },
  null, // FAB slot
  { to: '/review', label: 'Review', end: false, icon: <Icon icon={ClipboardCheck} size={24} /> },
  { to: '/library', label: 'Library', end: false, icon: <Icon icon={Library} size={24} /> },
] as const;

/** The only tab that carries a badge. */
const DUE_BADGE_TAB = '/review';

/**
 * The Review tab's weekly theme queue count — neutral, hidden at 0 and until
 * the count is known. Memoised (phase4 spec VT-9): every NavLink re-renders
 * on every location change, and the count's Dexie subscription must not
 * churn with navigation — it re-renders only when the wall clock (`nowIso`)
 * moves. Its label reads "N queued", so the link's name is "Review N queued":
 * the queue holds cards not yet asked this week, not only SM-2 due ones.
 */
export const ReviewDueBadge = memo(function ReviewDueBadge({ nowIso }: { nowIso: string }) {
  const queued = useDueCount(nowIso);
  if (queued === undefined || queued <= 0) return null;
  return <Badge count={queued} size="sm" label={`${queued} queued`} className="k-tab__badge" />;
});

/**
 * The active tab's pill — a lazy chunk (TabPill.tsx: motion stays out of the
 * entry), in its own null boundary: the bar mounts outside the route error
 * boundary, and a pill that fails to load must not take the shell down.
 */
const TabPill = lazy(() => import('./TabPill'));

export function TabBar() {
  const now = useWallClock();
  const nowIso = now.toISOString();
  return (
    <nav className="k-tabbar" aria-label="Main">
      <div className="k-tabbar__inner">
        {SIDE_TABS.map((tab, i) =>
          tab === null ? (
            <NavLink
              key="capture"
              to="/capture"
              className="k-tab k-tab--fab"
              aria-label="Capture"
              onClick={() => haptic('tick')}
            >
              <span className="k-fab">
                {/* 26px at ~2.5px: the one bold glyph of the shell. */}
                <Illustration icon={Plus} size={26} strokeWidth={2.3} />
              </span>
            </NavLink>
          ) : (
            <NavLink
              key={i}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) => (isActive ? 'k-tab k-tab--active' : 'k-tab')}
              onClick={() => haptic('tick')}
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <ErrorBoundary fallback={null} label="tab pill">
                      <Suspense fallback={null}>
                        <TabPill />
                      </Suspense>
                    </ErrorBoundary>
                  )}
                  {tab.icon}
                  <span>{tab.label}</span>
                  {tab.to === DUE_BADGE_TAB && (
                    <ErrorBoundary fallback={null} resetKey={nowIso} label="due badge">
                      <ReviewDueBadge nowIso={nowIso} />
                    </ErrorBoundary>
                  )}
                </>
              )}
            </NavLink>
          ),
        )}
      </div>
    </nav>
  );
}
