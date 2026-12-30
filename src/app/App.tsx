/**
 * App shell (SPEC §7, §11): BrowserRouter + Suspense + lazy routes, tab bar,
 * toast host, onboarding gate (the password → /api/auth/login, or the access
 * token → /api/auth/setup → the sign-in's sync → Today, or after a re-login the
 * screen the hidden shell kept), 'auth-required' listener, sync
 * conflict/dead-letter toasts, and the
 * PWA update flow (registerType "prompt": onNeedRefresh → sticky reload
 * toast; registration.update() on visibilitychange → visible, throttled to
 * one check per 30 min while online). <MotionConfig reducedMotion> at the
 * root makes motion/react honour the OS preference or the in-app toggle
 * (plan §3.1 Motion), both read live.
 *
 * The graph (React Flow map) is mounted OUTSIDE <Routes>, inside an
 * <Activity> (Phase 1 spec §8): it has to keep its expansion, selection and
 * viewport across tab changes, which a route cannot do. Hidden means
 * `display: none` plus torn-down effects, not unmount, so the screen's state
 * survives and its listeners re-arm on show. A hidden Activity still
 * pre-renders its subtree at idle priority (effects excluded), so the graph
 * chunk loads in the background after the first screen and the first Graph
 * tab tap does not wait for it.
 *
 * Phase 4 shell (phase4 spec §4.1 / §4.2 / §2.4): the graph has its own
 * page <ViewTransition> inside its Activity (routes.tsx wraps every route
 * element in one), so a tab change cross-fades the graph like any screen;
 * <TabBar/> stays outside the error boundary AND outside every
 * <ViewTransition> (its pill springs, it never cross-fades — and
 * layout/tabbar.css keeps it above the screens' snapshots). <ScrollRestore/>
 * sits ahead of the routes, outside their <Suspense>. <ShellShortcuts/> owns
 * the `g` chord, `/` and the `?` sheet (fine pointers only), <SearchHost/> the
 * search every header and `/` open.
 */
/// <reference types="vite-plugin-pwa/react" />
import {
  Activity,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  ViewTransition,
  type ReactNode,
} from 'react';
import { BrowserRouter, useLocation, useNavigate } from 'react-router';
import { MotionConfig } from 'motion/react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { AppRoutes } from './routes';
import { TabBar } from './ui/layout/TabBar';
import { ScrollRestore } from './ui/layout/ScrollRestore';
import { SignedInShell } from './ui/layout/SignedInShell';
import { isGraphRoute } from './ui/layout/shortcuts';
import { navigateWithTransition, PAGE_ENTER, PAGE_EXIT } from './ui/layout/transitions';
import { useShortcuts } from './ui/layout/useShortcuts';
import { useFinePointer } from './ui/hooks/useFinePointer';
import { APP_NAME, usePageTitle } from './ui/hooks/usePageTitle';
import { SearchHost } from './search/SearchHost';
import { openSearch } from './search/searchStore';
import { ErrorBoundary } from './ui/kit/ErrorBoundary';
import { Spinner } from './ui/kit/Spinner';
import { Button } from './ui/kit/Button';
import { toast, ToastHost } from './ui/kit/Toast';
import {
  apiAuthLogin,
  apiAuthSetup,
  apiAuthStatus,
  AUTH_REQUIRED_EVENT,
  authRequiredOutcome,
  clearStoredToken,
  deriveKey,
  getStoredToken,
  isApiError,
  isSignInRejection,
  setStoredToken,
  type AuthRequiredDetail,
} from './api/client';
import { PasswordField } from './ui/kit/PasswordField';
import { AUTH_PASSWORD_MIN_LENGTH } from '../shared/constants';
import {
  markBundleOutdated,
  registerSyncPreflight,
  registerSyncToast,
  signInSync,
  startSyncEngine,
} from './sync/engine';
import { haptic } from './pwa/haptics';
import { createUpdateFlow, watchUpdates } from './pwa/updateFlow';
import {
  toMotionConfigReducedMotion,
  useOsReducedMotion,
  useReducedMotionPreference,
} from './screens/settings/motionStore';

function safeGetToken(): string | null {
  // Defensive: never let a broken storage layer take down the shell.
  try {
    return getStoredToken();
  } catch {
    return null;
  }
}

// ─── PWA update flow (§11) ───────────────────────────────────────────────────

/** Refocus update checks hit the network; a mat-side app refocuses constantly. */
const UPDATE_CHECK_MIN_INTERVAL_MS = 30 * 60_000;

/**
 * This page's service worker: its registration (for the refocus update check
 * and the waiting worker) and the plugin's `updateServiceWorker`. One per
 * page, like the one <PwaUpdater/>.
 */
const sw: {
  registration: ServiceWorkerRegistration | null;
  update: ((reloadPage?: boolean) => Promise<void>) | null;
} = { registration: null, update: null };

// Which window reloads, and when (pwa/updateFlow.ts): the tapped one; every
// other window the new worker takes says "Updated" and waits for its own tap.
// At module level: the plugin registers during PwaUpdater's first render with
// the callbacks it is handed.
const updateFlow = createUpdateFlow({
  toast: (message, options) => toast(message, options),
  reload: () => window.location.reload(),
  skipWaiting: () => void sw.update?.(true),
  controlled: () => 'serviceWorker' in navigator && navigator.serviceWorker.controller !== null,
  waiting: () => sw.registration?.waiting ?? null,
  setTimer: (fn, ms) => {
    setTimeout(fn, ms);
  },
  outdated: markBundleOutdated,
});

function rememberRegistration(_swUrl: string, registration: ServiceWorkerRegistration | undefined) {
  sw.registration = registration ?? null;
  if (registration !== undefined) {
    watchUpdates(registration, navigator.serviceWorker, updateFlow);
  }
}

function PwaUpdater() {
  const lastUpdateCheckRef = useRef(0);
  const { updateServiceWorker } = useRegisterSW({
    onRegisteredSW: rememberRegistration,
    // A new SW was installed and waits (at registration, or a refocus check).
    onNeedRefresh: updateFlow.onNeedRefresh,
    // Given no callback, the plugin reloads every window the new SW takes.
    // `watchUpdates` tells the flow, also where the plugin would not.
    onNeedReload: () => undefined,
  });
  useEffect(() => {
    sw.update = updateServiceWorker;
  }, [updateServiceWorker]);

  // A long-lived installed app learns about deploys when refocused — at most
  // one check per UPDATE_CHECK_MIN_INTERVAL_MS, and never while offline.
  useEffect(() => {
    // Registration itself checks for updates, so the throttle window opens at mount.
    lastUpdateCheckRef.current = Date.now();
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (!navigator.onLine) return;
      if (Date.now() - lastUpdateCheckRef.current < UPDATE_CHECK_MIN_INTERVAL_MS) return;
      lastUpdateCheckRef.current = Date.now();
      // update() rejects with a TypeError when the network drops mid-check —
      // expected, not an unhandledrejection.
      void sw.registration?.update().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  return null;
}

// ─── Sync events → toasts + sync triggers (§4) ──────────────────────────────

// D13: the one-time push of pre-Phase-5 hand-dragged layout rows
// (repo.backfillGraphLayout) runs before every push round and before
// bootstrap's drain. Registered at module scope, so it is in place before
// onboarding's signInSync() or SyncBridge's startSyncEngine() can run. Imported
// lazily: a static import would pull all of repo.ts (and ulid, sm2, srs) into
// the entry chunk, +12.89 kB min / +3.89 kB gzip measured (SPEC §13 Entry
// chunk); the screens load that chunk anyway, and the PWA precaches it, so it
// resolves offline too. A failed import is a failed preflight: warned by the
// engine and retried on the next round.
registerSyncPreflight(() => import('./db/repo').then((repo) => repo.backfillGraphLayout()));

function SyncBridge({
  onAuthRequired,
}: {
  onAuthRequired: (detail: AuthRequiredDetail | undefined) => void;
}) {
  // The engine formats conflict / dead-letter messages AND declares their
  // severity (§4); the shell renders both verbatim.
  useEffect(() => {
    return registerSyncToast((message, kind) => {
      toast(message, { kind });
    });
  }, []);

  // The api client dispatches AUTH_REQUIRED_EVENT on any 401, and "Log out on
  // this device" with a logout reason (§5).
  useEffect(() => {
    const onAuth = (event: Event) =>
      onAuthRequired(
        event instanceof CustomEvent ? (event.detail as AuthRequiredDetail | undefined) : undefined,
      );
    window.addEventListener(AUTH_REQUIRED_EVENT, onAuth);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, onAuth);
  }, [onAuthRequired]);

  // Registers online/visibility/debounce triggers + kicks the app-start sync
  // (§4). Single-flight inside the engine, so re-mounts are harmless.
  useEffect(() => {
    try {
      startSyncEngine();
    } catch (err) {
      console.warn('sync engine start failed', err);
    }
  }, []);

  return null;
}

// ─── Route-scoped error boundary ─────────────────────────────────────────────

/**
 * Keys the boundary's reset to the pathname: after a screen crash, tapping a
 * tab (the tab bar mounts outside the boundary) re-renders the destination
 * screen instead of trapping the app on the crash card until a full reload.
 */
function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  return <ErrorBoundary resetKey={location.pathname}>{children}</ErrorBoundary>;
}

// ─── Screens (+ the Activity-kept graph, Phase 1 spec §8) ──────────────────

const GraphScreen = lazy(() => import('./screens/graph/GraphScreen'));

/** The routed screens plus the Activity-kept graph (exported for the shell's SSR test). */
export function RoutedScreens() {
  const location = useLocation();
  const onGraph = isGraphRoute(location.pathname);
  // The map stays mounted behind the other pages: its name comes from the
  // address (and its own load path does not carry the hook).
  usePageTitle(onGraph ? 'Graph' : undefined);
  return (
    <>
      {/* VT-3: the graph's own page crossfade, auto-named like the routes'.
        INSIDE the Activity: React fires enter / exit on the ViewTransitions
        directly inside an Activity that is shown / hidden in a Transition;
        one wrapped AROUND it only sees an update, which default="none"
        animates as nothing (verified in Chromium). */}
      <Activity mode={onGraph ? 'visible' : 'hidden'} name="graph">
        <ViewTransition default="none" enter={PAGE_ENTER} exit={PAGE_EXIT}>
          <GraphScreen />
        </ViewTransition>
      </Activity>
      <AppRoutes />
    </>
  );
}

// ─── Keyboard shortcuts (phase4 spec §2.4) ──────────────────────────────────

// Lazy: the kit Sheet brings motion/react, which stays out of the entry chunk.
const ShortcutsSheet = lazy(() =>
  import('./ui/layout/ShortcutsSheet').then((m) => ({ default: m.ShortcutsSheet })),
);

/**
 * The `g` chord, `/` and the `?` sheet, armed only on a fine pointer (§2.4). The
 * sheet's chunk loads on the first `?` and then stays mounted, so closing it
 * plays the Sheet's exit; its own boundary keeps a failed chunk load from
 * taking the shell down.
 */
function ShellShortcuts() {
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<'never' | 'open' | 'closed'>('never');
  const onNavigate = useCallback(
    (to: string) => {
      if (window.location.pathname === to) return;
      navigateWithTransition(navigate, to);
    },
    [navigate],
  );
  const onHelp = useCallback(() => setSheet('open'), []);
  // A page with the same search on it (the Library) takes the key in its own
  // field; hidden under a position on a phone, it has no box to be seen in.
  const onSearch = useCallback(() => {
    const own = document.querySelector<HTMLInputElement>('[data-page-search] input');
    if (own !== null && own.getClientRects().length > 0) own.focus();
    else openSearch();
  }, []);
  const onClose = useCallback(() => setSheet('closed'), []);
  const finePointer = useFinePointer();
  useShortcuts({ enabled: finePointer, onNavigate, onHelp, onSearch });
  if (sheet === 'never') return null;
  return (
    <ErrorBoundary fallback={null} label="shortcuts sheet">
      <Suspense fallback={null}>
        <ShortcutsSheet open={sheet === 'open'} onClose={onClose} />
      </Suspense>
    </ErrorBoundary>
  );
}

// ─── Onboarding (first run / auth-required, §7) ─────────────────────────────

type OnboardingPhase = 'form' | 'working' | 'bootstrapping' | 'retry';
type OnboardingMode = 'login' | 'create';

function formatWait(seconds: number): string {
  if (seconds >= 90) return `${Math.ceil(seconds / 60)} min`;
  return `${Math.max(1, Math.round(seconds))}s`;
}

/** The app's own icon: two lines of the map that meet at a station and make the M. */
function LogoMark() {
  return <img className="k-onboarding__logo" src="/icon.svg" width={64} height={64} alt="" />;
}

/**
 * The pre-auth gate (exported for the shell's SSR test). Every phase renders
 * one `<main>` with its `h1`: before the app shell mounts there is no other
 * landmark, so a plain wrapper left the lock screen and the token form
 * outside any landmark (axe `landmark-one-main` / `region`, Phase 5 a11y).
 */
export function Onboarding({ onDone }: { onDone: () => void }) {
  usePageTitle(APP_NAME);
  const [phase, setPhase] = useState<OnboardingPhase>('form');
  const [mode, setMode] = useState<OnboardingMode>('login');
  const [isReset, setIsReset] = useState(false); // arrived via "Forgot password?"
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [recoveryToken, setRecoveryToken] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Optimistic login-first render: no spinner gate before the password form.
  // A background status probe flips to first-run create mode only when the
  // server reports no password; probe failures stay silent — submitLogin
  // surfaces network errors itself and already handles the no-password race
  // (login rejected with 'no-password' → switch to create).
  useEffect(() => {
    let cancelled = false;
    apiAuthStatus()
      .then((status) => {
        if (!cancelled && !status.passwordSet) setMode('create');
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // The sign-in's sync (§5 "401"): a device that holds data resumes at once,
  // an empty one waits here for the full download. A failed download keeps
  // the session the server just issued — "Try again" needs no new login (it
  // used to clear the token and show "Could not reach the server" over the
  // form, so a device whose sync was stuck could never sign in). A session
  // refused meanwhile goes back to the form.
  const enter = async () => {
    setError(null);
    setPhase('bootstrapping');
    try {
      await signInSync();
    } catch (err) {
      if (isSignInRejection(err)) {
        clearStoredToken();
        setPhase('form');
        setError('Sign-in required: your session was refused. Unlock again.');
        return;
      }
      setPhase('retry');
      setError('Signed in, but the download didn’t finish. Try again in a moment.');
      return;
    }
    onDone();
  };

  const finish = async (sessionToken: string) => {
    // Stored before the sync — its API calls authenticate with this token.
    setStoredToken(sessionToken);
    haptic('success');
    await enter();
  };

  // Both forms leave their fields open while they wait: a disabled one drops
  // the cursor, and on a phone the keyboard with it, at the very moment the
  // password has to be typed again.
  const submitLogin = async () => {
    if (phase === 'working') return;
    if (password === '') {
      setError('Enter your password.');
      return;
    }
    setError(null);
    setPhase('working');
    try {
      const derived = await deriveKey(password);
      const result = await apiAuthLogin(derived);
      if (!result.ok) {
        setPhase('form');
        if (result.kind === 'locked') {
          setError(`Too many attempts. Try again in ${formatWait(result.retryAfterS ?? 60)}.`);
        } else if (result.kind === 'no-password') {
          // Server has no password yet (fresh deploy) — switch to create.
          setMode('create');
          setIsReset(false);
          setError(null);
        } else {
          setError('Wrong password. Try again.');
        }
        return;
      }
      await finish(result.sessionToken);
    } catch {
      setPhase('form');
      setError('Could not reach the server. Are you online?');
    }
  };

  const submitCreate = async () => {
    if (phase === 'working') return;
    if (recoveryToken.trim() === '') {
      setError('Enter your access token.');
      return;
    }
    if (password.length < AUTH_PASSWORD_MIN_LENGTH) {
      setError(`Password must be at least ${AUTH_PASSWORD_MIN_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setError(null);
    setPhase('working');
    try {
      const derived = await deriveKey(password);
      const result = await apiAuthSetup(recoveryToken.trim(), derived);
      if (!result.ok) {
        setPhase('form');
        setError('Access token rejected. Check it and try again.');
        return;
      }
      await finish(result.sessionToken);
    } catch (err) {
      setPhase('form');
      // 409: the password changed between this reset and its session (§5):
      // nothing is wrong with the connection.
      setError(
        isApiError(err) && err.status === 409
          ? 'The password changed meanwhile. Sign in with the new one.'
          : 'Could not reach the server. Are you online?',
      );
    }
  };

  if (phase === 'bootstrapping') {
    return (
      <main className="k-onboarding">
        <LogoMark />
        <h1 className="k-onboarding__title">Setting up</h1>
        <p className="k-onboarding__hint">Pulling your gameplan, notes and review history…</p>
        <Spinner />
      </main>
    );
  }

  if (phase === 'retry') {
    return (
      <main className="k-onboarding">
        <LogoMark />
        <h1 className="k-onboarding__title">Setting up</h1>
        {error !== null && (
          <p className="k-onboarding__error" role="alert">
            {error}
          </p>
        )}
        <Button full size="lg" onClick={() => void enter()}>
          Try again
        </Button>
      </main>
    );
  }

  const working = phase === 'working';

  if (mode === 'create') {
    return (
      <main className="k-onboarding">
        <LogoMark />
        <h1 className="k-onboarding__title">
          {isReset ? 'Reset password' : 'Create your password'}
        </h1>
        <p className="k-onboarding__hint">
          {isReset
            ? 'Verify with your access token, then choose a new password.'
            : 'One-time setup: verify with your access token, then choose the password you will unlock the app with.'}
        </p>
        <form
          // A form of its own, so its first field takes the cursor: React kept
          // the other form's inputs, and with them no field was new.
          key="create"
          className="k-onboarding__form"
          onSubmit={(e) => {
            e.preventDefault();
            void submitCreate();
          }}
        >
          {/* Plain text input, NOT PasswordField: a type=password token field
              makes password managers offer to save the token as the site
              credential (autocomplete="off" is ignored for passwords),
              overwriting the real one — and the user is transcribing the
              token, so visibility helps. */}
          <input
            className="k-input"
            type="text"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Access token"
            aria-label="Access token"
            value={recoveryToken}
            onChange={(e) => setRecoveryToken(e.target.value)}
            autoFocus
          />
          <PasswordField
            value={password}
            onChange={setPassword}
            label="New password"
            autoComplete="new-password"
          />
          <PasswordField
            value={confirm}
            onChange={setConfirm}
            label="Confirm password"
            autoComplete="new-password"
          />
          {error !== null && (
            <p className="k-onboarding__error" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" full size="lg" loading={working}>
            {working ? 'Securing…' : isReset ? 'Reset password' : 'Create password'}
          </Button>
          {isReset && (
            <button
              type="button"
              className="k-onboarding__link"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
            >
              Back to login
            </button>
          )}
        </form>
      </main>
    );
  }

  return (
    <main className="k-onboarding">
      <LogoMark />
      <h1 className="k-onboarding__title">MatMind</h1>
      <p className="k-onboarding__hint">Enter your password to unlock your gameplan.</p>
      <form
        key="login"
        className="k-onboarding__form"
        onSubmit={(e) => {
          e.preventDefault();
          void submitLogin();
        }}
      >
        {/* Anchors the credential for password managers (single-account app). */}
        <input
          type="text"
          name="username"
          value="matmind"
          readOnly
          autoComplete="username"
          aria-hidden="true"
          tabIndex={-1}
          className="k-onboarding__anchor"
        />
        <PasswordField
          value={password}
          onChange={setPassword}
          label="Password"
          autoComplete="current-password"
          autoFocus
        />
        {error !== null && (
          <p className="k-onboarding__error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" full size="lg" loading={working}>
          {working ? 'Unlocking…' : 'Unlock'}
        </Button>
        <button
          type="button"
          className="k-onboarding__link"
          onClick={() => {
            setMode('create');
            setIsReset(true);
            setPassword('');
            setConfirm('');
            setError(null);
          }}
        >
          Forgot password? Reset with your access token
        </button>
      </form>
    </main>
  );
}

// ─── Shell ───────────────────────────────────────────────────────────────────

export default function App() {
  const [authed, setAuthed] = useState<boolean>(() => safeGetToken() !== null);
  const reducedMotion = useReducedMotionPreference();
  // Live (motion's own hook reads the OS query once): an OS change with the
  // app open reaches every sheet and transition, not only the CSS.
  const osReducedMotion = useOsReducedMotion();
  const onAuthRequired = useCallback((detail: AuthRequiredDetail | undefined) => {
    const outcome = authRequiredOutcome(detail, safeGetToken());
    // A 401 for a token another tab has since replaced: this page is signed in
    // with the new one (clearing it would sign every tab out again).
    if (outcome === 'stale') return;
    clearStoredToken(); // a rejected token must not linger in localStorage
    setAuthed(false);
    // A logout on this device refused nothing: no error toast.
    if (outcome === 'rejected') {
      toast('Sign-in required: your session was rejected', { kind: 'error' });
    }
  }, []);

  return (
    <BrowserRouter>
      <MotionConfig reducedMotion={toMotionConfigReducedMotion(reducedMotion, osReducedMotion)}>
        <PwaUpdater />
        {/* Hidden, not unmounted, while the owner signs in again: its unsaved
          work comes back with it (§5 "401"). */}
        <SignedInShell authed={authed}>
          <SyncBridge onAuthRequired={onAuthRequired} />
          {/* Ahead of the routes: its save runs before they swap their DOM. */}
          <ScrollRestore />
          <ShellShortcuts />
          <SearchHost />
          {/* The boundary keeps a failed chunk load / screen crash from
            unmounting the whole tree (white screen) — worst case becomes a
            reload prompt, and navigating away resets it. */}
          <RouteErrorBoundary>
            <Suspense fallback={<Spinner />}>
              <RoutedScreens />
            </Suspense>
          </RouteErrorBoundary>
          {/* Outside the boundary (a crashed screen stays navigable) and
            outside every <ViewTransition> (VT-9). */}
          <TabBar />
        </SignedInShell>
        {!authed && <Onboarding onDone={() => setAuthed(true)} />}
        <ToastHost />
      </MotionConfig>
    </BrowserRouter>
  );
}
