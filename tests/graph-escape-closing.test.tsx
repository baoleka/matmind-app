/**
 * Escape on /graph during a modal sheet's exit (adversarial review round 2 of
 * b440f6f). The kit Sheet marks a closing <dialog> `data-closing`, and a
 * dialog on its way out owns no key (`OPEN_MODAL_DIALOG`). Every Escape
 * listener must read it the same way: GraphKeys too, or a second Escape during
 * the 300–600 ms exit is not peeled by GraphKeys and reaches the graph's
 * NON-modal technique sheet's own window listener, which closes it outside the
 * peel chain (quick-nav, which peels first, stays open).
 *
 * LIVE: the real GraphKeys and a real non-modal kit Sheet on the fake DOM, a
 * stub store, and a document whose `querySelector` answers `:modal` and the
 * kit's `data-closing` mark as a browser would.
 */
import { act, createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FakeElement,
  installFakeDom,
  recordListeners,
  type RecordedListener,
} from './helpers/fakeDom';

vi.mock('motion/react', async () => {
  const { motionStandIn } = await import('./helpers/reviewHarness');
  return motionStandIn();
});

type DialogState = 'none' | 'open' | 'closing';

let dom: ReturnType<typeof installFakeDom>;
let docListeners: RecordedListener[];
let winListeners: RecordedListener[];
let dialogState: DialogState = 'none';
const dialog = { contains: (): boolean => false };

beforeEach(() => {
  dom = installFakeDom();
  vi.stubGlobal('navigator', { vibrate: () => true });
  vi.stubGlobal('HTMLElement', FakeElement);
  docListeners = recordListeners(dom.document);
  winListeners = recordListeners(globalThis.window as object);
  Object.assign(globalThis.window as object, { innerHeight: 800, scrollY: 0 });
  Object.assign(dom.document, {
    // A native modal <dialog>, as :modal and the kit's data-closing mark see it.
    querySelector: (sel: string): unknown => {
      if (sel === 'dialog:modal') return dialogState === 'none' ? null : dialog;
      if (sel === 'dialog:modal:not([data-closing])') return dialogState === 'open' ? dialog : null;
      return null;
    },
  });
  Object.assign(globalThis, {
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => undefined,
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
  vi.unstubAllGlobals();
  dom.uninstall();
  dialogState = 'none';
});

/** A bubbling Escape from inside the (closing) dialog: document bubble listeners, then window's. */
function pressEscape(target: FakeElement): { stopped: boolean } {
  let stopped = false;
  const event = {
    key: 'Escape',
    target,
    defaultPrevented: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    preventDefault: () => undefined,
    stopPropagation: () => {
      stopped = true;
    },
  };
  for (const l of docListeners.filter((x) => x.type === 'keydown' && !x.capture)) l.listener(event);
  if (!stopped) {
    for (const l of winListeners.filter((x) => x.type === 'keydown' && !x.capture))
      l.listener(event);
  }
  return { stopped };
}

describe('Escape on the graph while a modal sheet is closing', () => {
  it('peels in order: no dialog → peel; an open dialog → nobody; a closing one → peel again, never the sheet', async () => {
    const { GraphKeys } = await import('../src/app/screens/graph/GraphKeys');
    const { GraphStoreProvider } = await import('../src/app/screens/graph/useGraphStore');
    const { INITIAL, peel } = await import('../src/app/screens/graph/graphStore');
    const { Sheet } = await import('../src/app/ui/kit/Sheet');
    const { createRoot } = await import('react-dom/client');

    // The graph: the technique sheet is open AND quick-nav is open over it.
    const ui = {
      ...INITIAL,
      selected: 'knee_cut',
      quickNav: true,
      sheet: { kind: 'technique' as const, id: 'knee_cut', detent: 'half' as const },
    };
    // The peel chain's order: quick-nav goes before the sheet.
    expect(peel(ui)).toEqual({ type: 'quickNav/set', open: false });

    const dispatched: unknown[] = [];
    const store = {
      getState: () => ui,
      dispatch: (a: unknown) => {
        dispatched.push(a);
      },
      subscribe: () => () => undefined,
    };
    const closes: string[] = [];
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(
        <GraphStoreProvider store={store as never}>
          <GraphKeys
            view={{ nodes: new Map() } as never}
            searchRef={createRef<HTMLInputElement>()}
          />
          {/* GraphScreen's non-modal technique sheet (onClose = sheet/close). */}
          <Sheet open modal={false} title="Knee Cut" onClose={(r) => closes.push(r)}>
            notes
          </Sheet>
        </GraphStoreProvider>,
      );
    });
    const inDialog = dom.document.createElement('button');

    // 1. No modal dialog: GraphKeys peels and stops the event — the sheet never sees it.
    dialogState = 'none';
    expect(pressEscape(inDialog).stopped).toBe(true);
    expect(dispatched).toEqual([{ type: 'peel' }]);
    expect(closes).toEqual([]);

    // 2. An open modal dialog owns Escape: both stand down.
    dispatched.length = 0;
    dialogState = 'open';
    expect(pressEscape(inDialog).stopped).toBe(false);
    expect(dispatched).toEqual([]);
    expect(closes).toEqual([]);

    // 3. The same dialog during its 300–600 ms exit (data-closing): it owns no
    //    key any more, so GraphKeys peels — quick-nav first — and stops the
    //    event; the non-modal sheet never sees it.
    dialogState = 'closing';
    expect(pressEscape(inDialog).stopped).toBe(true);
    expect(dispatched).toEqual([{ type: 'peel' }]);
    expect(closes).toEqual([]);

    await act(async () => {
      root.unmount();
    });
  });
});
