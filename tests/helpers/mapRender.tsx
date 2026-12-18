/**
 * What the map's overlay tests share: a server render inside a real graph store
 * and a bare React Flow provider, the walk of a returned element tree that
 * calls the handlers React would call, and a live render on the fake DOM whose
 * buttons are pressed by their names (no DOM in this suite).
 */
import { act, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReactFlowProvider } from '@xyflow/react';
import type { EffectRunner } from '../../src/app/screens/graph/effects';
import type { GraphView } from '../../src/app/screens/graph/graphData';
import type { GraphAction, GraphUi } from '../../src/app/screens/graph/graphStore';
import {
  createGraphStore,
  GraphStoreProvider,
  type GraphStore,
} from '../../src/app/screens/graph/useGraphStore';
import { installFakeDom, reactProps, type FakeElement } from './fakeDom';
import { createHarness } from './graphHarness';

const NO_RUNNER: EffectRunner = {
  run() {},
  dispose() {},
};

export function storeOf(state: GraphUi, view: GraphView): GraphStore {
  return createGraphStore(NO_RUNNER, { getView: () => view, initial: state });
}

/** The state after the harness reduced `actions` (the real reducer, its invariants checked). */
export function after(
  view: GraphView,
  init: Partial<GraphUi>,
  actions: readonly GraphAction[],
): GraphUi {
  const h = createHarness(view, init);
  for (const action of actions) h.dispatch(action);
  return h.state();
}

export function renderMap(node: ReactNode, state: GraphUi, view: GraphView): string {
  return renderToStaticMarkup(
    <GraphStoreProvider store={storeOf(state, view)}>
      <ReactFlowProvider>{node}</ReactFlowProvider>
    </GraphStoreProvider>,
  );
}

export type AnyElement = ReactElement<Record<string, unknown>>;

/** Every element in a returned tree (host and component elements, not rendered through). */
export function elements(node: ReactNode): AnyElement[] {
  const out: AnyElement[] = [];
  const walk = (n: ReactNode): void => {
    if (Array.isArray(n)) {
      for (const child of n) walk(child as ReactNode);
      return;
    }
    if (!isValidElement(n)) return;
    const el = n as AnyElement;
    out.push(el);
    walk(el.props.children as ReactNode);
  };
  walk(node);
  return out;
}

export function call(el: AnyElement | undefined, prop: string, ...args: unknown[]): void {
  const fn = el?.props[prop];
  if (typeof fn !== 'function') throw new Error(`no ${prop} handler`);
  (fn as (...a: unknown[]) => void)(...args);
}

export const count = (html: string, needle: string): number => html.split(needle).length - 1;

/** Text as react-dom/server escapes it. */
export const esc = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');

/** An element's accessible name: its `aria-label`, else its text. */
const nameOf = (el: FakeElement): string => el.getAttribute('aria-label') ?? el.textContent;

export interface LiveMap {
  store: GraphStore;
  container: FakeElement;
  /** The names of every button there is, in order. */
  names(): string[];
  /** Presses the button of that name. */
  press(name: string): void;
  unmount(): void;
}

/** `node` mounted for real inside `state`'s store: its buttons drive the real reducer. */
export async function liveMap(node: ReactNode, state: GraphUi, view: GraphView): Promise<LiveMap> {
  const dom = installFakeDom();
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const store = storeOf(state, view);
  await act(async () => {
    root.render(
      <GraphStoreProvider store={store}>
        <ReactFlowProvider>{node}</ReactFlowProvider>
      </GraphStoreProvider>,
    );
  });
  const buttons = (): FakeElement[] =>
    [...container.walk()].filter((el) => el.localName === 'button');
  return {
    store,
    container,
    names: () => buttons().map(nameOf),
    press(name) {
      const el = buttons().find((b) => nameOf(b) === name);
      if (el === undefined) throw new Error(`no button "${name}"`);
      act(() => {
        (reactProps(el).onClick as () => void)();
      });
    },
    unmount() {
      act(() => root.unmount());
      dom.uninstall();
    },
  };
}
