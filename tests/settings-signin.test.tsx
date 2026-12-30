/**
 * Settings and the sign-in event (SPEC §5 "401"). LIVE on the fake DOM: the
 * real <SettingsScreen/>, the api client's calls and the toast stubbed.
 *
 * 1. "Log out on this device" signs out quietly: its event says `logout`, so
 *    the shell shows no "token rejected" error (max review run 4,
 *    SettingsScreen.tsx:146).
 * 2. A request refused for its session (401) toasts nothing of its own: the
 *    unlock screen is up and says why. Export, resync and the account actions
 *    used to add "check your connection" over it (run 5, SettingsScreen.tsx:415).
 * 3. A StorageManager without `estimate()` (Safari before 17) hides the
 *    storage row: the call threw in an effect and Settings showed the crash
 *    card on every visit (run 5, SettingsScreen.tsx:478). With one, the row
 *    keeps its place while the browser counts.
 */
import { act } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUTH_REQUIRED_EVENT, type AuthRequiredDetail } from '../src/app/api/client';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';

const calls = vi.hoisted(() => ({
  toasts: [] as string[],
  cleared: 0,
  /** The stored token (the logout reads it, then clears it). */
  stored: 'token-x' as string | null,
  /** What each logout request carried, and whether the store was cleared first. */
  logouts: [] as { token: string | null; clearedFirst: boolean }[],
  /** How the next server call fails: refused (401) or offline. */
  failure: 'refused' as 'refused' | 'offline',
}));

/** What the api client throws: a 401 as an ApiError, offline as a TypeError. */
function failure(): Error {
  return calls.failure === 'refused'
    ? Object.assign(new Error('Authentication required'), { name: 'ApiError', status: 401 })
    : new TypeError('Failed to fetch');
}

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }));

vi.mock('../src/app/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/api/client')>();
  return {
    ...actual,
    apiExportBlob: () => Promise.reject(failure()),
    apiAuthLogout: (token: string | null) => {
      calls.logouts.push({ token, clearedFirst: calls.stored === null });
      return Promise.resolve();
    },
    getStoredToken: () => calls.stored,
    clearStoredToken: () => {
      calls.cleared += 1;
      calls.stored = null;
    },
  };
});

vi.mock('../src/app/ui/kit/Toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/ui/kit/Toast')>();
  return {
    ...actual,
    toast: (message: string) => {
      calls.toasts.push(message);
    },
  };
});

const { default: SettingsScreen } = await import('../src/app/screens/settings/SettingsScreen');
const { SETTINGS_COPY } = await import('../src/app/screens/settings/settingsCopy');

afterEach(() => {
  calls.toasts = [];
  calls.cleared = 0;
  calls.stored = 'token-x';
  calls.logouts = [];
  calls.failure = 'refused';
  setSyncEngineForTesting(null);
});

/** One snapshot object: `useSyncExternalStore` loops on a fresh one per read. */
const IDLE = { state: 'idle', pending: 0, deadLettered: 0 } as const;

async function mountSettings(): Promise<{
  button: (label: string) => FakeElement;
  /** Every element, in document order. */
  els: () => FakeElement[];
  dispatched: Event[];
  cleanup: () => void;
}> {
  const engine: Pick<
    SyncEngine,
    'getStatus' | 'subscribe' | 'bootstrap' | 'triggerSync' | 'discardFailed'
  > = {
    getStatus: () => IDLE,
    subscribe: () => () => undefined,
    bootstrap: () => Promise.reject(failure()),
    triggerSync: () => undefined,
    discardFailed: () => Promise.resolve(),
  };
  setSyncEngineForTesting(engine as unknown as SyncEngine);
  const dom = installFakeDom();
  const dispatched: Event[] = [];
  Object.assign(globalThis.window, {
    dispatchEvent: (event: Event) => {
      dispatched.push(event);
      return true;
    },
  });
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsScreen />
      </MemoryRouter>,
    );
  });
  const button = (label: string): FakeElement => {
    const el = [...container.walk()].find(
      (e) => e.localName === 'button' && e.textContent === label,
    );
    if (el === undefined) throw new Error(`no button "${label}"`);
    return el;
  };
  return {
    button,
    els: () => [...container.walk()],
    dispatched,
    cleanup: () => {
      act(() => root.unmount());
      dom.uninstall();
    },
  };
}

async function tap(el: FakeElement): Promise<void> {
  await act(async () => {
    (reactProps(el).onClick as () => void)();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('Log out on this device', () => {
  it('signs out with a logout reason: the shell shows no rejection', async () => {
    const { button, dispatched, cleanup } = await mountSettings();
    try {
      await tap(button('Log out on this device'));
      await tap(button('Tap again to log out'));
      expect(calls.cleared).toBe(1);
      // The store is cleared BEFORE the request (a round in flight then 401s
      // quietly), and the request ends the session it held (round 2, L3).
      expect(calls.logouts).toEqual([{ token: 'token-x', clearedFirst: true }]);
      expect(dispatched.map((e) => e.type)).toEqual([AUTH_REQUIRED_EVENT]);
      expect((dispatched[0] as CustomEvent<AuthRequiredDetail>).detail).toEqual({
        reason: 'logout',
      });
      expect(calls.toasts).toEqual([]);
    } finally {
      cleanup();
    }
  });
});

describe('a request refused for its session toasts nothing of its own', () => {
  it('Download backup: quiet on a 401, "Check your connection." offline', async () => {
    const { button, cleanup } = await mountSettings();
    try {
      await tap(button('Download backup (.zip)'));
      expect(calls.toasts).toEqual([]);
      calls.failure = 'offline';
      await tap(button('Download backup (.zip)'));
      expect(calls.toasts).toEqual([SETTINGS_COPY.notDownloaded]);
    } finally {
      cleanup();
    }
  });

  it('Reload from the server: quiet on a 401, "Check your connection." offline', async () => {
    const { button, cleanup } = await mountSettings();
    try {
      await tap(button('Reload from the server'));
      await tap(button('Tap again to reload'));
      expect(calls.toasts).toEqual([]);
      calls.failure = 'offline';
      await tap(button('Reload from the server'));
      await tap(button('Tap again to reload'));
      expect(calls.toasts).toEqual([SETTINGS_COPY.notReloaded]);
    } finally {
      cleanup();
    }
  });
});

describe('the storage estimate', () => {
  it('a StorageManager without estimate() hides the row: Settings still opens', async () => {
    const errors: unknown[] = [];
    const onError = (error: unknown): void => {
      errors.push(error);
    };
    process.on('uncaughtException', onError);
    vi.stubGlobal('navigator', { storage: {} });
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args[0]);
    });
    try {
      const { button, cleanup } = await mountSettings();
      try {
        expect(button('Log out on this device').localName).toBe('button');
      } finally {
        cleanup();
      }
      expect(errors).toEqual([]);
    } finally {
      process.off('uncaughtException', onError);
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it('its line is held while the browser counts, and given back when it will not say', async () => {
    for (const outcome of ['counted', 'refused'] as const) {
      let answer: () => void = () => undefined;
      vi.stubGlobal('navigator', {
        storage: {
          estimate: () =>
            new Promise((resolve, reject) => {
              answer = () =>
                outcome === 'counted'
                  ? resolve({ usage: 2_000_000, quota: 10_000_000_000 })
                  : reject(new Error('private mode'));
            }),
        },
      });
      const { els, cleanup } = await mountSettings();
      try {
        const hint = (): FakeElement | undefined =>
          els().find((e) => e.textContent === SETTINGS_COPY.downloadHint);
        const after = (): FakeElement | null =>
          (hint()?.parentElement?.lastChild ?? null) as FakeElement | null;
        expect(after()?.getAttribute('class')).toBe('st-note st-await--all');
        await act(async () => {
          answer();
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(after()?.getAttribute('class')).toBe('st-note');
        expect(after()?.textContent.startsWith('This device uses')).toBe(outcome === 'counted');
      } finally {
        cleanup();
        vi.unstubAllGlobals();
      }
    }
  });
});
