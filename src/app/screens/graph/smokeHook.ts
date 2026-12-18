/**
 * `window.__matmindGraph` (Phase 1 spec §8, G6) — the DOM-level contract the
 * smoke run drives the map through. Installed only in dev, under vitest or in
 * a `VITE_SMOKE=1` build (`smokeEnabled`), and REMOVED on unmount (audit D5:
 * the legacy hook leaked a live graph-library instance into every later page).
 *
 * Two rules:
 * - `tap(id)` / `tapPane()` / `peel()` go through the reducer, not the DOM,
 *   so a step that only needs state can skip hit-testing entirely. The real
 *   `page.mouse.click` above the sheet (the non-modality proof) is
 *   deliberately NOT wrapped here — that one has to be a browser event.
 * - every field is a GETTER over the live store and view, so the harness can
 *   never read a stale snapshot; there is nothing to "refresh" after a
 *   dispatch.
 *
 * Phase 2 (spec §1.2 / REQ-smoke-1) adds the learning-mode state as plain
 * snapshots — `focus`, `recall { on, revealed }`, `tour { index, phase }`,
 * `quiz { index }`, `lens` — and `marks()`, the persisted bloom marks read
 * from Dexie (`learn/marksRepo.ts`).
 *
 * `errors` is the array `<ReactFlow onError>` appends to (`code message`).
 * The smoke run asserts it is empty, which is how error002 (a new
 * `nodeTypes` object every render) and error004 (a zero-sized container)
 * become CI failures instead of console noise nobody reads.
 */
import type { GraphAction, GraphUi, Tier } from './graphStore';
import { loadMarks } from './learn/marksRepo';

export const GRAPH_HOOK_KEY = '__matmindGraph';

export interface MatmindGraphHook {
  readonly ready: boolean;
  readonly nodeCount: number;
  readonly positionCount: number;
  readonly tier: Tier;
  readonly selectedId: string | null;
  readonly expanded: string[];
  mountedIds(): string[];
  readonly sheet: { kind: string; id: string } | null;
  /** Focus mode (Phase 2): the focused node and its degree. */
  readonly focus: { id: string; degree: 1 | 2 } | null;
  readonly recall: { on: boolean; revealed: string[] };
  readonly tour: { index: number; phase: 'ask' | 'shown' } | null;
  readonly quiz: { index: number } | null;
  readonly lens: boolean;
  /** Where a first open with no remembered home lands: Today's suggestion's position, or null. */
  readonly homeSuggestion: string | null;
  /** Technique ids marked as bloomed (Dexie `graph_marks`). */
  marks(): Promise<string[]>;
  layout(): Record<string, { x: number; y: number }>;
  tap(id: string): void;
  tapPane(): void;
  peel(): void;
  dispatch(action: GraphAction): void;
  getState(): GraphUi;
  /** `${code} ${message}` per React Flow onError — must stay empty. */
  errors: string[];
}

export interface SmokeHookDeps {
  getState(): GraphUi;
  dispatch(action: GraphAction): void;
  /** Position ids on the map, implicit `leads_to` targets included. */
  positionIds(): readonly string[];
  /** Technique ids of one position — `view.nodes.get(id)?.children`. */
  childrenOf(positionId: string): readonly string[];
  errors: string[];
  /** `view.homeSuggestion` (default: none). */
  homeSuggestion?: () => string | null;
  /** Persisted bloom marks; default = Dexie `graph_marks` through `loadMarks()`. */
  marks?: () => Promise<ReadonlySet<string>>;
}

const dexieMarks = async (): Promise<ReadonlySet<string>> => (await loadMarks()).ids;

/**
 * The dev server, the unit tests (vitest's MODE is 'test') or a build made for
 * the smoke run (spec §8). Never in a normal build: MODE, not DEV, which
 * follows NODE_ENV (a shell or a .env file holding NODE_ENV=development made a
 * plain `vite build` hooked; adversarial review round 3). vite.config.ts
 * `devHookGuard` fails any build but a smoke one that carries a hook anyway.
 */
export function smokeEnabled(): boolean {
  return (
    import.meta.env.MODE === 'development' ||
    import.meta.env.MODE === 'test' ||
    import.meta.env.VITE_SMOKE === '1'
  );
}

/** Every node id `useGraphModel` mounts: all positions + children of mounted clusters. */
function mountedNodeIds(deps: SmokeHookDeps): string[] {
  const state = deps.getState();
  const ids = [...deps.positionIds()];
  for (const cluster of state.mounted) ids.push(...deps.childrenOf(cluster));
  return ids;
}

export function buildSmokeHook(deps: SmokeHookDeps): MatmindGraphHook {
  return {
    get ready() {
      return deps.getState().ready;
    },
    get nodeCount() {
      return mountedNodeIds(deps).length;
    },
    get positionCount() {
      return deps.positionIds().length;
    },
    get tier() {
      return deps.getState().tier;
    },
    get selectedId() {
      return deps.getState().selected;
    },
    get expanded() {
      return [...deps.getState().expanded];
    },
    mountedIds: () => mountedNodeIds(deps),
    get sheet() {
      const sheet = deps.getState().sheet;
      return sheet === null ? null : { kind: sheet.kind, id: sheet.id };
    },
    get focus() {
      const focus = deps.getState().focus;
      return focus === null ? null : { id: focus.id, degree: focus.degree };
    },
    get recall() {
      const recall = deps.getState().recall;
      return { on: recall.on, revealed: [...recall.revealed] };
    },
    get tour() {
      const s = deps.getState();
      return s.tour === null ? null : { index: s.chain.index, phase: s.tour.phase };
    },
    get quiz() {
      const quiz = deps.getState().quiz;
      return quiz === null ? null : { index: quiz.index };
    },
    get lens() {
      return deps.getState().lens;
    },
    get homeSuggestion() {
      return deps.homeSuggestion?.() ?? null;
    },
    marks: async () => [...(await (deps.marks ?? dexieMarks)())],
    layout: () => {
      const out: Record<string, { x: number; y: number }> = {};
      for (const [id, point] of deps.getState().layout) out[id] = { x: point.x, y: point.y };
      return out;
    },
    tap: (id) => {
      deps.dispatch({ type: 'node/tap', id });
    },
    tapPane: () => {
      deps.dispatch({ type: 'pane/tap' });
    },
    peel: () => {
      deps.dispatch({ type: 'peel' });
    },
    dispatch: (action) => {
      deps.dispatch(action);
    },
    getState: () => deps.getState(),
    errors: deps.errors,
  };
}

/** Publishes the hook on `window`; the returned disposer deletes it (D5). */
export function installSmokeHook(deps: SmokeHookDeps): () => void {
  if (!smokeEnabled() || typeof window === 'undefined') return () => undefined;
  const target = window as unknown as Record<string, unknown>;
  const hook = buildSmokeHook(deps);
  target[GRAPH_HOOK_KEY] = hook;
  return () => {
    // Reflect, not `delete target[key]`: a computed delete is banned by
    // typescript-eslint (no-dynamic-delete) and this key is a constant.
    if (target[GRAPH_HOOK_KEY] === hook) Reflect.deleteProperty(target, GRAPH_HOOK_KEY);
  };
}
