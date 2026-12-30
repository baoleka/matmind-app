/**
 * Onboarding's sign-in (SPEC §5 "401"; owner decision 2026-10-30: "resume,
 * keep data"). LIVE on the fake DOM: the real <Onboarding/>, the api client's
 * login and the engine's sign-in sync stubbed.
 *
 * A login whose first download fails keeps the session: the screen offers
 * "Try again" (no new login, no orphan session). It used to clear the new
 * token and show "Could not reach the server" over the password form, so a
 * device whose sync was stuck could never sign in (max review run 5,
 * App.tsx:326). A session refused during that download goes back to the
 * form, its token cleared. And the cursor stays in the field while a password
 * is checked, or goes to the first field of the form just opened.
 */
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ruleBody } from './helpers/cssCascade';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';

const calls = vi.hoisted(() => ({
  stored: [] as string[],
  cleared: 0,
  syncs: 0,
  /** The first sync's failure: offline, or the new session refused (401). */
  firstFailure: 'offline' as 'offline' | 'refused',
  logins: 0,
  /** What the server answers a login, held back until the test lets it go. */
  answer: null as Promise<unknown> | null,
}));

vi.mock('../src/app/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/api/client')>();
  return {
    ...actual,
    apiAuthStatus: () => Promise.resolve({ passwordSet: true }),
    deriveKey: () => Promise.resolve('a'.repeat(64)),
    apiAuthLogin: () => {
      calls.logins += 1;
      return calls.answer ?? Promise.resolve({ ok: true, sessionToken: 'token-new' });
    },
    setStoredToken: (token: string) => {
      calls.stored.push(token);
    },
    clearStoredToken: () => {
      calls.cleared += 1;
    },
  };
});

vi.mock('../src/app/sync/engine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/sync/engine')>();
  // The first download fails (offline, a busy lease, or the session refused,
  // as the api client throws it); the retry works.
  const refused = Object.assign(new Error('Authentication required'), {
    name: 'ApiError',
    status: 401,
  });
  const firstFailsThenWorks = (): Promise<'bootstrapped'> => {
    calls.syncs += 1;
    if (calls.syncs > 1) return Promise.resolve('bootstrapped');
    return Promise.reject(
      calls.firstFailure === 'refused' ? refused : new TypeError('Failed to fetch'),
    );
  };
  return { ...actual, signInSync: firstFailsThenWorks, bootstrap: firstFailsThenWorks };
});

const { Onboarding } = await import('../src/app/App');

afterEach(() => {
  calls.stored = [];
  calls.cleared = 0;
  calls.syncs = 0;
  calls.firstFailure = 'offline';
  calls.logins = 0;
  calls.answer = null;
  vi.restoreAllMocks();
});

const settle = (): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

interface Gate {
  onDone: ReturnType<typeof vi.fn>;
  find: (pred: (el: FakeElement) => boolean, what: string) => FakeElement;
  fire: (el: FakeElement, handler: string, event: unknown) => Promise<void>;
  els: () => FakeElement[];
  cleanup: () => void;
}

const field = (gate: Gate, label: string): FakeElement =>
  gate.find(
    (el) => el.localName === 'input' && el.getAttribute('aria-label') === label,
    `the field "${label}"`,
  );

const submit = (gate: Gate): Promise<void> =>
  gate.fire(
    gate.find((el) => el.localName === 'form', 'the form'),
    'onSubmit',
    { preventDefault: () => undefined },
  );

/** The lock screen, open. */
async function openGate(): Promise<Gate> {
  const dom = installFakeDom();
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: { vibrate: () => true, onLine: true, userAgent: 'Mozilla/5.0 (X11; Linux)' },
    configurable: true,
  });
  const onDone = vi.fn();
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const els = (): FakeElement[] => [...container.walk()];
  const find = (pred: (el: FakeElement) => boolean, what: string): FakeElement => {
    const el = els().find(pred);
    if (el === undefined) throw new Error(`no ${what}`);
    return el;
  };
  const fire = async (el: FakeElement, handler: string, event: unknown): Promise<void> => {
    const fn = reactProps(el)[handler];
    if (typeof fn !== 'function') throw new Error(`no ${handler}`);
    await act(async () => {
      (fn as (e: unknown) => void)(event);
    });
    await settle();
  };
  const cleanup = (): void => {
    act(() => root.unmount());
    dom.uninstall();
    if (navigatorBefore !== undefined)
      Object.defineProperty(globalThis, 'navigator', navigatorBefore);
    else Reflect.deleteProperty(globalThis, 'navigator');
  };
  try {
    await act(async () => {
      root.render(<Onboarding onDone={onDone} />);
    });
    await settle();
  } catch (error) {
    cleanup();
    throw error;
  }
  return { onDone, find, fire, els, cleanup };
}

/** The same, a password typed and sent. */
async function signInOnce(): Promise<Gate> {
  const gate = await openGate();
  try {
    await gate.fire(field(gate, 'Password'), 'onChange', { target: { value: 'correct horse' } });
    await submit(gate);
    await settle();
  } catch (error) {
    gate.cleanup();
    throw error;
  }
  return gate;
}

it('a failed first download keeps the session and offers Try again, which finishes', async () => {
  const { onDone, find, fire, cleanup } = await signInOnce();
  try {
    expect(calls.stored).toEqual(['token-new']);
    expect(calls.cleared).toBe(0);
    expect(onDone).not.toHaveBeenCalled();
    const alert = find((el) => el.getAttribute('role') === 'alert', 'the error line');
    expect(alert.textContent).toBe(
      'Signed in, but the download didn’t finish. Try again in a moment.',
    );
    const retry = find(
      (el) => el.localName === 'button' && el.textContent === 'Try again',
      'Try again',
    );
    await fire(retry, 'onClick', {});
    await settle();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(calls.stored).toEqual(['token-new']);
    expect(calls.cleared).toBe(0);
  } finally {
    cleanup();
  }
});

it('a session refused during the download goes back to the form, its token cleared', async () => {
  calls.firstFailure = 'refused';
  const { onDone, find, els, cleanup } = await signInOnce();
  try {
    expect(calls.stored).toEqual(['token-new']);
    expect(calls.cleared).toBe(1);
    expect(onDone).not.toHaveBeenCalled();
    expect(find((el) => el.getAttribute('role') === 'alert', 'the error line').textContent).toBe(
      'Sign-in required: your session was refused. Unlock again.',
    );
    // The password form again, not the retry screen.
    find(
      (el) => el.localName === 'input' && el.getAttribute('aria-label') === 'Password',
      'the password field',
    );
    expect(els().some((el) => el.localName === 'button' && el.textContent === 'Try again')).toBe(
      false,
    );
  } finally {
    cleanup();
  }
});

it('a wrong password leaves the cursor in its field: it is never disabled while it is checked', async () => {
  let answer: (result: unknown) => void = () => undefined;
  calls.answer = new Promise((resolve) => {
    answer = resolve;
  });
  const gate = await signInOnce();
  try {
    const password = field(gate, 'Password');
    // Under way: the button says so, the field stays as it is.
    expect(gate.els().some((el) => el.textContent === 'Unlocking…')).toBe(true);
    for (const taken of ['disabled', 'readonly']) expect(password.hasAttribute(taken)).toBe(false);
    // Enter again meanwhile sends nothing more.
    await submit(gate);
    expect(calls.logins).toBe(1);
    answer({ ok: false, kind: 'wrong' });
    await settle();
    expect(
      gate.find((el) => el.getAttribute('role') === 'alert', 'the error line').textContent,
    ).toBe('Wrong password. Try again.');
    expect(field(gate, 'Password')).toBe(password);
    // And the next try goes.
    await submit(gate);
    expect(calls.logins).toBe(2);
  } finally {
    gate.cleanup();
  }
});

it('"Forgot password?" puts the cursor in the access token, "Back to login" in the password', async () => {
  const gate = await openGate();
  try {
    const focused: (string | null)[] = [];
    vi.spyOn(FakeElement.prototype, 'focus').mockImplementation(function (this: FakeElement) {
      focused.push(this.getAttribute('aria-label'));
    });
    const link = (name: string): FakeElement =>
      gate.find((el) => el.localName === 'button' && el.textContent === name, name);
    await gate.fire(link('Forgot password? Reset with your access token'), 'onClick', {});
    expect(focused).toEqual(['Access token']);
    await gate.fire(link('Back to login'), 'onClick', {});
    expect(focused).toEqual(['Access token', 'Password']);
  } finally {
    gate.cleanup();
  }
});

it('shows the app’s own icon, and fills the page without scrolling it', async () => {
  const gate = await openGate();
  try {
    const logo = gate.find((el) => el.localName === 'img', 'the logo');
    expect(logo.getAttribute('src')).toBe('/icon.svg');
    expect(logo.getAttribute('alt')).toBe('');
  } finally {
    gate.cleanup();
  }
  const css = readFileSync(new URL('../src/app/ui/tokens.css', import.meta.url), 'utf8');
  // It is a page tall, and the tab bar it does not have took its room under it.
  expect(ruleBody(css, '\n.k-onboarding {')).toContain('min-height: 100dvh');
  expect(ruleBody(css, '#root:has(> .k-onboarding)')).toContain('padding-bottom: 0');
});
