/**
 * Sheet v2 (src/app/ui/kit/Sheet.tsx): three detents, the pure Vaul-style
 * snap decision, the history-entry helpers, the modal / non-modal markup
 * contract (renderToStaticMarkup — AnimatePresence renders the mounted child
 * synchronously), and the controlled `snap` prop + `snapTo` request rule
 * (Phase 2 spec §0 rule 6); the modal backdrop scale (plan §3.2 "background
 * scale 0.96": holdSheetBackdrop + the tokens.css rules it keys).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spring } from 'motion/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  closeFocusTarget,
  decideSheetSnap,
  defaultSheetSnaps,
  FOCUS_WATCH_FRAMES,
  FOCUS_WATCH_MS,
  holdSheetBackdrop,
  isSheetHistoryEntry,
  isStaleSheetEntry,
  restoreFocusAfterClose,
  Sheet,
  SHEET_DETENTS,
  SHEET_DISMISS_FRACTION,
  SHEET_FLING_VELOCITY,
  SHEET_MODAL_ATTR,
  SHEET_PEEK_FRACTION,
  sheetDetentOffsets,
  sheetHistoryKey,
  sheetHistoryState,
  sheetSnapRequest,
  sheetVisibleHeight,
  type SheetBackdropRoot,
} from '../src/app/ui/kit/Sheet';
import { durations, sheetExitSpring } from '../src/app/ui/motion';
import { code } from './helpers/staticImports';

const vh = 800;
const px = sheetDetentOffsets(vh); // full 64, half 360, peek 712

describe('focus after a modal sheet closes (review #2, rounds 2 to 4)', () => {
  /**
   * A tiny focus model: `focus()` moves the document's active element, and
   * each frame advances a clock by `frameMs` (16 ms ≈ 60 Hz, 8 ms ≈ 120 Hz).
   */
  function world(frameMs = 16) {
    const w = { active: null as unknown, focusCalls: 0, t: 0 };
    const body = {
      isConnected: true,
      getClientRects: () => [1],
      focus() {
        w.active = body;
      },
    };
    w.active = body;
    /** `takes`: whether a focus() lands — false for a disabled or inert node, which looks usable. */
    const el = (connected = true, rendered = true, takes = true) => {
      const e = {
        isConnected: connected,
        takes,
        getClientRects: () => (rendered ? [1] : []),
        focus() {
          w.focusCalls += 1;
          if (e.takes) w.active = e;
        },
      };
      return e;
    };
    const scope = (...inside: unknown[]) => ({
      isConnected: true,
      contains: (x: unknown) => inside.includes(x),
    });
    const frames: (() => void)[] = [];
    const inputs = new Set<() => void>();
    const env = {
      body: body as unknown as Element,
      activeElement: () => w.active as Element | null,
      now: () => w.t,
      nextFrame: (cb: () => void) => frames.push(cb),
      onInput: (cb: () => void) => {
        inputs.add(cb);
        return () => inputs.delete(cb);
      },
    };
    /** A real pointerdown or keydown (the capture-phase listeners the watch holds). */
    const input = () => {
      for (const cb of inputs) cb();
    };
    /** Runs every frame, `onFrame` first (the screen changing under it). */
    const flush = (onFrame: (t: number) => void = () => undefined) => {
      while (frames.length > 0) {
        w.t += frameMs;
        onFrame(w.t);
        frames.shift()?.();
      }
    };
    return { w, body, el, scope, env, flush, input, inputs };
  }
  const as = (x: unknown) => x as HTMLElement;

  it('closeFocusTarget: the opener while it is in the document and rendered', () => {
    const { el, body } = world();
    const opener = el();
    expect(closeFocusTarget(as(opener), () => null, as(body))).toBe(opener);
  });

  it('closeFocusTarget: the fallback when the opener left, is hidden, or is <body>', () => {
    const { el, body } = world();
    const fallback = el();
    for (const opener of [el(false), el(true, false), body, null]) {
      expect(closeFocusTarget(as(opener), () => as(fallback), as(body))).toBe(fallback);
    }
  });

  it('closeFocusTarget: nothing rather than a detached, hidden, missing — or foreign — target', () => {
    const { el, body, scope } = world();
    expect(closeFocusTarget(as(el(false)), undefined, as(body))).toBeNull();
    expect(closeFocusTarget(as(el(false)), () => as(el(false)), as(body))).toBeNull();
    expect(closeFocusTarget(as(el(false)), () => as(el(true, false)), as(body))).toBeNull();
    // A fallback outside the screen the opener lived in (another route's page).
    const elsewhere = el();
    expect(
      closeFocusTarget(as(el(false)), () => as(elsewhere), as(body), scope() as unknown as Element),
    ).toBeNull();
    const home = el();
    expect(
      closeFocusTarget(as(el(false)), () => as(home), as(body), scope(home) as unknown as Element),
    ).toBe(home);
  });

  it('restoreFocusAfterClose: retries the fallback for a few frames while the screen settles', () => {
    const { w, el, env, flush } = world();
    const target = el();
    let calls = 0;
    restoreFocusAfterClose(as(el(false)), () => (++calls >= 3 ? as(target) : null), env);
    flush();
    expect(w.active).toBe(target);
    expect(calls).toBe(3);
  });

  it('restoreFocusAfterClose: an opener the screen removes right after the close hands over to the fallback (F3)', () => {
    const { w, body, el, env, flush } = world();
    const opener = el(); // "Pick a theme", still there when the sheet unmounts
    const target = el(); // the ring's button, there once the screen re-rendered
    restoreFocusAfterClose(as(opener), () => (opener.isConnected ? null : as(target)), env);
    expect(w.active).toBe(opener);
    opener.isConnected = false; // the screen re-renders: the prompt is gone…
    w.active = body; // …and the browser drops focus to <body>
    flush();
    expect(w.active).toBe(target);
  });

  it('restoreFocusAfterClose: never steals focus the user moved, and gives up after its frames', () => {
    const { w, el, env, flush } = world();
    let calls = 0;
    restoreFocusAfterClose(as(el(false)), () => (calls++, null), env);
    w.active = el(); // the user tabbed somewhere
    flush();
    expect(calls).toBe(1);

    const second = world();
    let calls2 = 0;
    restoreFocusAfterClose(as(second.el(false)), () => (calls2++, null), second.env, null, 3, 0);
    second.flush();
    expect(calls2).toBe(4); // the first try + 3 frames, then it gives up
  });

  it('restoreFocusAfterClose: a blur the user made — focus on <body>, ours still there — is theirs (round 4)', () => {
    // Safari and Firefox on macOS focus nothing on a click: a click on a
    // button or on text right after the close drops focus to <body> while
    // the button focus went back to is still on screen.
    const { w, body, el, env, flush, input, inputs } = world();
    const opener = el();
    let calls = 0;
    restoreFocusAfterClose(as(opener), () => (calls++, as(el())), env);
    expect(w.active).toBe(opener);
    input(); // the user's click: its pointerdown…
    w.active = body; // …then focus drops to <body>
    flush();
    expect(w.active).toBe(body);
    expect(calls).toBe(0);
    expect(inputs.size).toBe(0); // the watch let go of its listeners
  });

  it("restoreFocusAfterClose: focus that took and was then LOST with no input is not the user's (R5)", () => {
    // The opener turns disabled a frame after focus took (a loading button):
    // the browser drops focus to <body>. No pointerdown, no key: the watch
    // places the fallback instead of leaving focus on <body>.
    const { w, body, el, env, flush, inputs } = world();
    const opener = el();
    const fallback = el();
    restoreFocusAfterClose(as(opener), () => as(fallback), env);
    expect(w.active).toBe(opener);
    flush((t) => {
      if (t === 16) {
        opener.takes = false;
        w.active = body;
      }
      if (t === 48) opener.takes = true;
    });
    expect(w.active).toBe(fallback);
    expect(inputs.size).toBe(0);
  });

  it('restoreFocusAfterClose: watched for its TIME too — 30 frames at 120 Hz are only 250 ms (round 4)', () => {
    const { w, el, env, flush } = world(8);
    const target = el();
    let ready = false; // the screen's re-render lands 400 ms after the close
    restoreFocusAfterClose(as(el(false)), () => (ready ? as(target) : null), env);
    flush((t) => {
      if (t >= 400) ready = true;
    });
    expect(w.active).toBe(target);
    expect(FOCUS_WATCH_FRAMES * 8).toBeLessThan(400);
    expect(FOCUS_WATCH_MS).toBeGreaterThan(400);
  });

  it('restoreFocusAfterClose: …and for its FRAMES — a long task never eats the watch (round 4)', () => {
    const { w, el, env, flush } = world();
    const target = el();
    let frame = 0;
    restoreFocusAfterClose(as(el(false)), () => (frame >= 3 ? as(target) : null), env);
    flush(() => {
      frame += 1;
      // A 900 ms render before the first frame: the time budget is spent at
      // once, and the target only lands two frames later (round 5).
      if (frame === 1) w.t += 900;
    });
    expect(w.active).toBe(target);
  });

  it('restoreFocusAfterClose: a target whose focus does not take is never "placed" (round 5, #8)', () => {
    // The opener is rendered disabled (a loading button) when the sheet
    // closes, and enabled a frame later: focus() did nothing, so <body> is not
    // the user's blur — the watch tries again and focus lands.
    const { w, body, el, env, flush } = world();
    const opener = el(true, true, false);
    let frame = 0;
    restoreFocusAfterClose(as(opener), () => null, env);
    expect(w.active).toBe(body);
    flush(() => {
      frame += 1;
      if (frame === 2) opener.takes = true;
    });
    expect(w.active).toBe(opener);
  });

  it('restoreFocusAfterClose: an opener that will not take focus hands over to the fallback at once (round 5, #8)', () => {
    const { w, el, env, flush } = world();
    const fallback = el();
    restoreFocusAfterClose(as(el(true, true, false)), () => as(fallback), env);
    expect(w.active).toBe(fallback);
    flush();
    expect(w.active).toBe(fallback);
    // A fallback that will not take either: nothing is placed, the watch goes on.
    const second = world();
    let calls = 0;
    const late = second.el(true, true, false);
    restoreFocusAfterClose(as(second.el(true, true, false)), () => (calls++, as(late)), second.env);
    late.takes = true;
    second.flush();
    expect(second.w.active).toBe(late);
    expect(calls).toBe(2); // the first attempt, then the first frame's
  });

  it('SheetBody wires it: the opener, the owner fallback and its page host, with real frames', () => {
    const SHEET = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../src/app/ui/kit/Sheet.tsx'),
      'utf8',
    );
    expect(SHEET).toMatch(
      /restoreFocusAfterClose\(\s*openerRef\.current,\s*returnFocusRef\.current,\s*\{[\s\S]*?body: document\.body,[\s\S]*?now: \(\) => performance\.now\(\),[\s\S]*?requestAnimationFrame\(callback\);[\s\S]*?\},\s*scopeRef\.current,\s*\);/,
    );
    // The scope: the page host the sheet renders in — the hosts the backdrop
    // scales (tokens.css), so a route change's next page is never one.
    expect(SHEET).toMatch(/scopeRef\.current = dialog\.closest\(PAGE_HOSTS\);/);
    // The user's own input, capture phase, for the watch's length (round 5, R5).
    expect(SHEET).toMatch(
      /onInput: \(callback\) => \{\s*document\.addEventListener\('pointerdown', callback, true\);\s*document\.addEventListener\('keydown', callback, true\);\s*return \(\) => \{\s*document\.removeEventListener\('pointerdown', callback, true\);\s*document\.removeEventListener\('keydown', callback, true\);/,
    );
    expect(SHEET).toMatch(/const PAGE_HOSTS = '\.k-page, \.g-screen';/);
    expect(SHEET).not.toMatch(/createPortal/);
  });
});

describe('sheet detents', () => {
  it('peek 88px / half 55% / full 92%, the v1 peek fraction aliases half', () => {
    expect(SHEET_DETENTS).toEqual({ peek: 88, half: 0.55, full: 0.92 });
    expect(SHEET_PEEK_FRACTION).toBe(0.55);
    expect(SHEET_FLING_VELOCITY).toBe(400);
    expect(SHEET_DISMISS_FRACTION).toBe(0.25);
  });

  it('visible height and y-offset agree per detent', () => {
    expect(sheetVisibleHeight('peek', vh)).toBe(88);
    expect(sheetVisibleHeight('half', vh)).toBe(440);
    expect(sheetVisibleHeight('full', vh)).toBe(736);
    expect(px).toEqual({ peek: 712, half: 360, full: 64 });
  });

  it('peek is only a resting detent when the sheet cannot be dismissed', () => {
    expect(defaultSheetSnaps(true)).toEqual(['half', 'full']);
    expect(defaultSheetSnaps(false)).toEqual(['peek', 'half', 'full']);
  });
});

describe('decideSheetSnap (Vaul rules over three detents)', () => {
  it('fling up from half expands to full', () => {
    expect(decideSheetSnap(px.half, -800, vh, px)).toBe('full');
    expect(decideSheetSnap(px.half - 30, -800, vh, px)).toBe('full');
  });

  it('fling down from full shrinks to half, never straight to dismiss', () => {
    expect(decideSheetSnap(px.full, 1200, vh, px)).toBe('half');
    expect(decideSheetSnap(px.full + 40, 1200, vh, px)).toBe('half');
  });

  it('fling down from half dismisses when allowed, drops to peek when not', () => {
    expect(decideSheetSnap(px.half, 1200, vh, px)).toBe('dismiss');
    expect(decideSheetSnap(px.half, 1200, vh, px, { allowDismiss: false })).toBe('peek');
    // From peek there is nothing lower: stay (not dismissible) or dismiss.
    expect(decideSheetSnap(px.peek, 1200, vh, px, { allowDismiss: false })).toBe('peek');
    expect(decideSheetSnap(px.peek, 1200, vh, px, { snaps: ['peek', 'half', 'full'] })).toBe(
      'dismiss',
    );
  });

  it('a fling ignores detents within a pixel of the current position', () => {
    expect(decideSheetSnap(px.half + 0.5, 900, vh, px, { allowDismiss: false })).toBe('peek');
    expect(decideSheetSnap(px.full - 0.5, -900, vh, px)).toBe('full');
  });

  it('slow release settles on the nearest detent', () => {
    expect(decideSheetSnap(px.full + 40, 0, vh, px)).toBe('full');
    expect(decideSheetSnap(px.half - 40, 0, vh, px)).toBe('half');
    expect(decideSheetSnap(px.half + 60, 100, vh, px)).toBe('half');
    expect(decideSheetSnap(px.peek - 20, 0, vh, px, { allowDismiss: false })).toBe('peek');
    // Above the top detent (elastic overshoot) → back to the top detent.
    expect(decideSheetSnap(10, 0, vh, px)).toBe('full');
  });

  it('dragging past 25% of the visible height below the lowest detent dismisses', () => {
    const visibleAtHalf = vh - px.half; // 440
    const threshold = px.half + visibleAtHalf * SHEET_DISMISS_FRACTION; // 470
    expect(decideSheetSnap(threshold - 5, 0, vh, px)).toBe('half');
    expect(decideSheetSnap(threshold + 5, 0, vh, px)).toBe('dismiss');
    expect(decideSheetSnap(vh - 60, 0, vh, px)).toBe('dismiss');
    // Not dismissible: the same drag rubber-bands back to the lowest detent.
    expect(decideSheetSnap(vh - 20, 0, vh, px, { allowDismiss: false })).toBe('peek');
    expect(
      decideSheetSnap(vh - 20, 0, vh, px, { allowDismiss: false, snaps: ['half', 'full'] }),
    ).toBe('half');
  });

  it('a fling up from the dismiss zone still rescues the sheet', () => {
    expect(decideSheetSnap(vh - 60, -900, vh, px)).toBe('half');
  });

  it('honours a custom detent list', () => {
    expect(decideSheetSnap(px.full + 200, 900, vh, px, { snaps: ['full'] })).toBe('dismiss');
    expect(
      decideSheetSnap(px.full + 200, 0, vh, px, { snaps: ['full'], allowDismiss: false }),
    ).toBe('full');
  });
});

describe('sheet history entries', () => {
  it('marks the entry while keeping the router state fields', () => {
    const state = sheetHistoryState({ usr: null, key: 'abc', idx: 3 }, 'technique');
    expect(state).toEqual({ usr: null, key: 'abc', idx: 3, sheet: 'technique' });
    expect(sheetHistoryState(null, 'k')).toEqual({ sheet: 'k' });
    expect(sheetHistoryState('junk', 'k')).toEqual({ sheet: 'k' });
  });

  it('recognises only its own entry', () => {
    expect(isSheetHistoryEntry({ sheet: 'technique' }, 'technique')).toBe(true);
    expect(isSheetHistoryEntry({ sheet: 'position' }, 'technique')).toBe(false);
    expect(isSheetHistoryEntry(null, 'technique')).toBe(false);
    expect(isSheetHistoryEntry({ idx: 2 }, 'technique')).toBe(false);
  });

  it('reads the key off an entry, null for router entries and non-string junk', () => {
    expect(sheetHistoryKey({ sheet: 'technique', idx: 4 })).toBe('technique');
    expect(sheetHistoryKey({ idx: 4 })).toBeNull();
    expect(sheetHistoryKey({ sheet: 3 })).toBeNull();
    expect(sheetHistoryKey(null)).toBeNull();
    expect(sheetHistoryKey('junk')).toBeNull();
  });

  it('flags an entry whose sheet is no longer mounted as stale (skipped on traversal)', () => {
    const mounted = new Set(['position']);
    // A route pushed over an open 'technique' sheet left this entry behind.
    expect(isStaleSheetEntry({ sheet: 'technique' }, mounted)).toBe(true);
    expect(isStaleSheetEntry({ sheet: 'technique' }, new Set())).toBe(true);
    // The owning sheet is mounted: a legitimate Back target, not stale.
    expect(isStaleSheetEntry({ sheet: 'position' }, mounted)).toBe(false);
    // Plain router entries are never skipped.
    expect(isStaleSheetEntry({ idx: 1 }, new Set())).toBe(false);
    expect(isStaleSheetEntry(null, new Set())).toBe(false);
  });
});

describe('Sheet markup', () => {
  const noop = () => undefined;

  it('modal renders a native <dialog> with the scrim', () => {
    const html = renderToStaticMarkup(
      <Sheet open onClose={noop} title="Half guard">
        <p>body</p>
      </Sheet>,
    );
    expect(html).toContain('<dialog');
    expect(html).toContain('class="k-sheet-dialog"');
    expect(html).toContain('aria-label="Half guard"');
    expect(html).toContain('k-sheet-backdrop');
    expect(html).toContain('class="k-sheet__grip"');
    expect(html).toContain('k-sheet__content--locked'); // half: body does not scroll
  });

  it('non-modal renders a region with no backdrop and no dialog', () => {
    const html = renderToStaticMarkup(
      <Sheet open modal={false} onClose={noop} title="Half guard">
        <p>body</p>
      </Sheet>,
    );
    expect(html).not.toContain('k-sheet-backdrop');
    expect(html).not.toContain('<dialog');
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Half guard"');
  });

  it('non-draggable shows a header with the title and a close button, no grip', () => {
    const html = renderToStaticMarkup(
      <Sheet open onClose={noop} title="Edit technique" initialSnap="full" draggable={false}>
        <p>form</p>
      </Sheet>,
    );
    expect(html).not.toContain('k-sheet__grip');
    expect(html).toContain('k-sheet__heading');
    expect(html).toContain('aria-label="Close"');
    expect(html).not.toContain('k-sheet__content--locked'); // full: body scrolls
  });

  it('renders nothing while closed', () => {
    expect(
      renderToStaticMarkup(
        <Sheet open={false} onClose={noop}>
          x
        </Sheet>,
      ),
    ).toBe('');
  });
});

describe('controlled detent (Phase 2 spec §0 rule 6)', () => {
  const noop = () => undefined;

  it('a request to the detent on screen only re-settles, controlled or not', () => {
    expect(sheetSnapRequest('half', 'half', false)).toBe('settle');
    expect(sheetSnapRequest('peek', 'peek', true)).toBe('settle');
  });

  it('uncontrolled: the sheet moves itself; controlled: it asks the owner', () => {
    expect(sheetSnapRequest('half', 'full', false)).toBe('set');
    expect(sheetSnapRequest('half', 'peek', false)).toBe('set');
    expect(sheetSnapRequest('half', 'full', true)).toBe('request');
    expect(sheetSnapRequest('full', 'peek', true)).toBe('request');
  });

  it('`snap` wins over `initialSnap`: the surface renders the controlled detent', () => {
    const full = renderToStaticMarkup(
      <Sheet open modal={false} onClose={noop} title="t" initialSnap="half" snap="full">
        <p>body</p>
      </Sheet>,
    );
    expect(full).not.toContain('k-sheet__content--locked'); // full: body scrolls
    expect(full).toContain('aria-label="Drag down to shrink or dismiss"');

    const peek = renderToStaticMarkup(
      <Sheet
        open
        modal={false}
        dismissible={false}
        snaps={['peek', 'half']}
        onClose={noop}
        title="t"
        initialSnap="half"
        snap="peek"
      >
        <p>body</p>
      </Sheet>,
    );
    expect(peek).toContain('k-sheet__content--locked');
    expect(peek).toContain('aria-label="Drag to expand"');
  });

  it('one detent: the grip says a tap closes it, unless nothing may (it has nowhere else to go)', () => {
    const grip = (props: { snaps?: ('half' | 'full')[]; dismissible?: boolean }): string =>
      /class="k-sheet__grip"[^>]*aria-label="([^"]*)"/.exec(
        renderToStaticMarkup(
          <Sheet open modal={false} onClose={noop} title="t" initialSnap="full" {...props}>
            <p>body</p>
          </Sheet>,
        ),
      )?.[1] ?? '';
    expect(grip({ snaps: ['full'] })).toBe('Drag down or tap to dismiss');
    expect(grip({ snaps: ['half', 'full'] })).toBe('Drag down to shrink or dismiss');
    expect(grip({ snaps: ['full'], dismissible: false })).not.toContain('tap');
    const source = code(
      readFileSync(
        join(dirname(fileURLToPath(import.meta.url)), '../src/app/ui/kit/Sheet.tsx'),
        'utf8',
      ),
      'Sheet.tsx',
    );
    expect(source).toContain('const oneDetent = dismissible && ordered.length === 1;');
    expect(source).toMatch(/if \(oneDetent\) \{\s*requestClose\('button'\);\s*return;\s*\}/);
  });

  it('without `snap` the sheet stays uncontrolled and opens at `initialSnap`', () => {
    const html = renderToStaticMarkup(
      <Sheet open modal={false} onClose={noop} title="t" initialSnap="full">
        <p>body</p>
      </Sheet>,
    );
    expect(html).toContain('aria-label="Drag down to shrink or dismiss"');
  });
});

describe('modal backdrop: the page behind recedes (plan §3.2 "background scale 0.96")', () => {
  const TOKENS_CSS = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../src/app/ui/tokens.css'),
    'utf8',
  );
  const SHEET_TSX = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../src/app/ui/kit/Sheet.tsx'),
    'utf8',
  );
  const MODAL_DIALOG_TS = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../src/app/ui/kit/modalDialog.ts'),
    'utf8',
  );
  /** The declarations of every rule whose selector list is exactly `selector`. */
  const rule = (css: string, selector: string): string =>
    [...code(css, 'style.css').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => (m[1] ?? '').replace(/\s+/g, ' ').trim() === selector)
      .map((m) => m[2] ?? '')
      .join('\n');
  const reducedMedia =
    /@media \(prefers-reduced-motion: reduce\) \{\s*:root\[data-sheet-modal\],([\s\S]*?)\n\}/.exec(
      TOKENS_CSS,
    )?.[0] ?? '';

  const stubRoot = () => {
    const attrs = new Map<string, string>();
    const props = new Map<string, string>();
    const root: SheetBackdropRoot = {
      setAttribute: (name, value) => void attrs.set(name, value),
      removeAttribute: (name) => void attrs.delete(name),
      style: { setProperty: (name, value) => void props.set(name, value) },
    };
    return { root, attrs, props };
  };

  it('holdSheetBackdrop: sets the attribute and the scroll offset, ref-counted, idempotent release', () => {
    const { root, attrs, props } = stubRoot();
    const first = holdSheetBackdrop(root, 812.4);
    expect(attrs.has(SHEET_MODAL_ATTR)).toBe(true);
    expect(props.get('--sheet-scroll-y')).toBe('812px');
    // A sheet over a sheet: the page stays back until BOTH are gone, and the
    // origin stays the first sheet's.
    const second = holdSheetBackdrop(root, 40);
    expect(props.get('--sheet-scroll-y')).toBe('812px');
    first();
    first(); // idempotent — StrictMode and exit races never over-release
    expect(attrs.has(SHEET_MODAL_ATTR)).toBe(true);
    second();
    expect(attrs.has(SHEET_MODAL_ATTR)).toBe(false);
    // The offset outlives the hold, so the way back scales about the same point.
    expect(props.get('--sheet-scroll-y')).toBe('812px');
    const again = holdSheetBackdrop(root, -5);
    expect(props.get('--sheet-scroll-y')).toBe('0px');
    again();
  });

  it('Sheet holds it only over a NATIVE modal and releases when the exit starts', () => {
    expect(SHEET_TSX).toMatch(
      /if \(!modal \|\| !isPresent \|\| !nativeModalRef\.current\) return;\s*return holdSheetBackdrop\(document\.documentElement, window\.scrollY\);\s*\}, \[modal, isPresent\]\);/,
    );
  });

  it('lets go of the page as soon as it is out of sight, not once it has settled there (2026-12-29)', () => {
    // A modal sheet holds the page behind until it is gone. Aimed at the edge itself, its
    // spring settled there, unseen, for 0.3 s: a tap in that time was lost.
    expect(SHEET_TSX).toContain(
      '{ y: vh + 2 * sheetExitSpring.restDelta, transition: sheetExitSpring }',
    );
    for (const height of [568, 800, 1080]) {
      for (const from of Object.values(sheetDetentOffsets(height))) {
        const path = spring({
          keyframes: [from, height + 2 * sheetExitSpring.restDelta],
          ...sheetExitSpring,
        });
        let at = 0;
        let top = from;
        for (let frame = path.next(0); !frame.done; frame = path.next(at)) {
          top = frame.value;
          at += 1;
        }
        const which = `${height} px, from ${from}`;
        // No longer than the scrim takes to fade, and its shadow is out with it.
        expect(at, which).toBeLessThan(durations.base * 1000);
        expect(top - height, which).toBeGreaterThan(28);
      }
    }
  });

  it('marks its dialog data-closing as soon as the exit starts, and a closing dialog covers nothing (B14)', () => {
    // Still :modal while it animates out, but a key typed then is the page's
    // (a `g l` chord right after Escape closed the `?` sheet): the shortcut
    // layer and coveredByModalDialog both read OPEN_MODAL_DIALOG.
    // Nothing in it is pressed any more either (tests/editor-exit.test.tsx).
    expect(SHEET_TSX).toContain(
      "{...(isPresent ? {} : { [CLOSING_ATTR]: '', onClickCapture: swallowClick })}",
    );
    // One helper for the Sheet's Escape and GradeRow's digits (review 2026-12-17).
    expect(SHEET_TSX).toContain(
      "import { CLOSING_ATTR, coveredByModalDialog } from './modalDialog';",
    );
    expect(MODAL_DIALOG_TS).toMatch(
      /function coveredByModalDialog[\s\S]{0,400}doc\.querySelector\(OPEN_MODAL_DIALOG\)/,
    );
    expect(SHEET_TSX).not.toContain("querySelector('dialog:modal')");
  });

  it('scales the routed content — .k-page and the graph screen — to 0.96 with --r-lg corners', () => {
    expect(SHEET_MODAL_ATTR).toBe('data-sheet-modal');
    const page = rule(TOKENS_CSS, ':root[data-sheet-modal] .k-page');
    expect(page).toContain('transform: scale(0.96);');
    expect(page).toMatch(/clip-path: inset\([\s\S]*round\s+var\(--r-lg\)\s*\);/);
    expect(page).toContain('background: var(--bg);');
    const graph = rule(TOKENS_CSS, ':root[data-sheet-modal] #root .g-screen');
    expect(graph).toContain('transform: scale(0.96);');
    expect(graph).toContain('clip-path: inset(0 round var(--r-lg));');
    // The card sits on a darker underlay.
    expect(rule(TOKENS_CSS, ':root[data-sheet-modal], :root[data-sheet-modal] body')).toContain(
      'background: var(--sheet-underlay);',
    );
  });

  it('eases on the sheet timing, about the on-screen middle of a scrolled page', () => {
    const base = rule(TOKENS_CSS, '.k-page');
    expect(base).toContain('transition: transform var(--dur-sheet) var(--ease-sheet);');
    expect(base).toContain('transform-origin: 50% calc(var(--sheet-scroll-y) + 50dvh);');
    const graph = rule(TOKENS_CSS, '#root .g-screen');
    expect(graph).toContain('transition: transform var(--dur-sheet) var(--ease-sheet);');
    // Identity at rest: the graph's fixed non-modal sheets keep one anchor.
    expect(graph).toContain('transform: scale(1);');
  });

  it('never scales the tab bar, the toasts or the sheet itself', () => {
    const scaled = [
      ...code(TOKENS_CSS, 'tokens.css').matchAll(/([^{}]+)\{([^{}]*scale\(0\.96\)[^{}]*)\}/g),
    ]
      .map((m) => (m[1] ?? '').trim())
      .filter((sel) => sel.includes('data-sheet-modal'));
    expect(scaled.length).toBe(2);
    for (const sel of scaled) {
      expect(sel).not.toMatch(/k-tabbar|k-toast|k-sheet|dialog/);
    }
  });

  it('reduced motion, under BOTH switches: no scale, no clip, no underlay — the sheet only fades', () => {
    expect(reducedMedia).not.toBe('');
    for (const block of [
      reducedMedia,
      [
        rule(TOKENS_CSS, ':root[data-reduced-motion][data-sheet-modal] .k-page'),
        rule(TOKENS_CSS, ':root[data-reduced-motion][data-sheet-modal] #root .g-screen'),
        rule(
          TOKENS_CSS,
          ':root[data-reduced-motion][data-sheet-modal], :root[data-reduced-motion][data-sheet-modal] body',
        ),
      ].join('\n'),
    ]) {
      expect(block).toMatch(/transform: none;/);
      expect(block).toMatch(/transform: scale\(1\);/);
      expect(block.match(/clip-path: none;/g)).toHaveLength(2);
      expect(block).toContain('background: var(--bg);');
      expect(block).not.toContain('scale(0.96)');
    }
  });
});

describe('a sheet you fill in opens whole (a11y run of 2026-12-17: Save stood under the fold)', () => {
  // At half the content is locked: whatever is under the fold waits for a drag nothing asks for.
  const FILLED_IN = [
    'search/SearchSheet.tsx',
    'screens/capture/AttachVideoSheet.tsx',
    'screens/dedup/DeckCheckSheet.tsx',
    'screens/format/FormatCheckSheet.tsx',
    'screens/library/EditorSheet.tsx',
    'screens/offmat/SettingsSheet.tsx',
    'screens/rehearse/TechniquePicker.tsx',
    'screens/rules/RulesScreen.tsx',
    'screens/weekly/WeeklyThemePicker.tsx',
  ];
  it.each(FILLED_IN)('%s', (file) => {
    const source = readFileSync(new URL(`../src/app/${file}`, import.meta.url), 'utf8');
    const sheets = [...source.matchAll(/<Sheet\b[\s\S]*?>\n/g)].map((m) => m[0]);
    expect(sheets.length).toBeGreaterThan(0);
    for (const sheet of sheets) expect(sheet).toContain('initialSnap="full"');
  });
});
