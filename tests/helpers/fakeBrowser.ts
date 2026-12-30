/**
 * A browser's address bar and history over the fake DOM's window (fakeDom.ts):
 * what react-router's real <BrowserRouter> runs on. MemoryRouter keeps its own
 * entries, so what the app writes on one in place (a raw
 * `history.replaceState`) is lost to it on the way back; here Back finds it.
 *
 * `installFakeBrowser` after `installFakeDom`, before the router mounts.
 */
const ORIGIN = 'https://matmind.test';

/** An entry to start from: its URL, and the router state it carries (`location.state`). */
export type StartEntry = string | { url: string; state: unknown };

export interface FakeBrowser {
  /** The current entry's path and query. */
  url(): string;
  /** Every entry's, the oldest first. */
  urls(): string[];
  /** The current entry's `location.state`. */
  state(): unknown;
  /** The browser's Back or Forward: the address moves, then `popstate` fires. */
  go(delta: number): void;
}

/** The last of `start` is the page shown; the ones before it are where Back leads. */
export function installFakeBrowser(start: readonly StartEntry[]): FakeBrowser {
  // As BrowserRouter stamps its entries: the state it was given, a key, an index.
  const entries = start.map((entry, idx) => ({
    url: typeof entry === 'string' ? entry : entry.url,
    state: {
      usr: typeof entry === 'string' ? null : entry.state,
      key: `start-${idx}`,
      idx,
    } as unknown,
  }));
  let at = entries.length - 1;
  const onPop = new Set<(event: unknown) => void>();

  const current = () => {
    const entry = entries[at];
    if (entry === undefined) throw new Error('no history entry');
    return entry;
  };
  const here = (): URL => new URL(current().url, ORIGIN);
  const path = (url: string | URL): string => {
    const to = new URL(url, here());
    return to.pathname + to.search + to.hash;
  };
  const go = (delta: number): void => {
    if (delta === 0 || entries[at + delta] === undefined) return;
    at += delta;
    for (const listener of [...onPop]) listener({ type: 'popstate', state: current().state });
  };

  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      get pathname() {
        return here().pathname;
      },
      get search() {
        return here().search;
      },
      get hash() {
        return here().hash;
      },
      get href() {
        return here().href;
      },
      origin: ORIGIN,
    },
  });
  Object.assign(window, {
    history: {
      get state(): unknown {
        return current().state;
      },
      pushState(state: unknown, _title: string, url: string | URL): void {
        const next = { url: path(url), state };
        entries.splice(at + 1, entries.length, next);
        at += 1;
      },
      replaceState(state: unknown, _title: string, url?: string | URL | null): void {
        entries[at] = { url: url == null ? current().url : path(url), state };
      },
      go,
    },
    addEventListener(type: string, listener: (event: unknown) => void): void {
      if (type === 'popstate') onPop.add(listener);
    },
    removeEventListener(type: string, listener: (event: unknown) => void): void {
      if (type === 'popstate') onPop.delete(listener);
    },
  });

  return {
    url: () => current().url,
    urls: () => entries.map((entry) => entry.url),
    state: () => (current().state as { usr?: unknown } | null)?.usr ?? null,
    go,
  };
}
