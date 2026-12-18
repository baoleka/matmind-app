/**
 * Phase 2 store composition guards (spec §2.5, §7.2; plan §10.6).
 *
 * - Cycle guard: every `store/*.ts` module loads BEFORE `graphStore` (so none
 *   can read a graphStore binding at module top level), then the composed
 *   reducer reduces a no-op. `store/helpers.ts` has no `store/*` or
 *   `graphStore` VALUE import, and no slice value-imports `graphStore` at
 *   all (types only — they erase), so there is no runtime cycle to tolerate.
 * - Purity: nothing under `store/**` and no `learn/*.ts` imports React,
 *   React Flow or touches the DOM.
 * - Property: whatever `recall/grade { hit, quality }` carries, every
 *   `recordReview` / `recordReviews` effect the reducer emits has an INTEGER
 *   quality 0–5 (the wire schema dead-letters anything else, spec §6).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { GraphEffect } from '../src/app/screens/graph/graphStore';
import { createHarness, seedView } from './helpers/graphHarness';
import { listDir } from './helpers/walk';

const GRAPH = '../src/app/screens/graph/';

function read(rel: string): string {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
}

function list(rel: string): string[] {
  return listDir(fileURLToPath(new URL(rel, import.meta.url)));
}

/** Specifiers of imports that survive to runtime (`import type` erases). */
function runtimeImports(src: string): string[] {
  return [...src.matchAll(/^import (?!type )[^;]*?from '([^']+)'/gm)].map((m) => m[1] ?? '');
}

const STORE = list(`${GRAPH}store/`).filter((f) => f.endsWith('.ts'));
const LEARN_TS = list(`${GRAPH}learn/`).filter((f) => f.endsWith('.ts'));

describe('cycle guard (plan §10.6)', () => {
  it('store/ holds the helpers, the mode matrix, the pick flow, the seven slices, their registry and their effects', () => {
    expect([...STORE].sort()).toEqual([
      'bloom.ts',
      'chainPick.ts',
      'enterMode.ts',
      'focus.ts',
      'helpers.ts',
      'lens.ts',
      'modeEffects.ts',
      'modeSlices.ts',
      'nav.ts',
      'quiz.ts',
      'recall.ts',
      'registry.ts',
      'slices.ts',
      'tour.ts',
    ]);
  });

  it('loads every store module first, then graphStore, and reduces a no-op', async () => {
    // A fresh registry, with graphStore booby-trapped: any store module that
    // reaches it at RUNTIME (directly or through a helper) throws here.
    vi.resetModules();
    vi.doMock('../src/app/screens/graph/graphStore', () => {
      throw new Error('a store/* module loaded graphStore at runtime');
    });
    const loaded: string[] = [];
    for (const name of [
      'helpers',
      'registry',
      'enterMode',
      'lens',
      'bloom',
      'nav',
      'tour',
      'chainPick',
      'quiz',
      'recall',
      'focus',
      'slices',
      'modeEffects',
      'modeSlices',
    ]) {
      const mod: Record<string, unknown> = await import(
        `../src/app/screens/graph/store/${name}.ts`
      );
      expect(Object.keys(mod).length).toBeGreaterThan(0);
      loaded.push(name);
    }
    expect(loaded).toHaveLength(STORE.length);
    vi.doUnmock('../src/app/screens/graph/graphStore');
    const { INITIAL, reduce } = await import('../src/app/screens/graph/graphStore');
    const slices = await import('../src/app/screens/graph/store/slices');
    // store/modeSlices registered the lazy six when it loaded above.
    expect(slices.activeSlices()).toHaveLength(7);
    const view = seedView();
    const step = reduce(INITIAL, { type: 'menu/dismiss' }, { view, nowMs: 0 });
    expect(step.state).toBe(INITIAL);
    expect(step.effects).toEqual([]);
  });

  it('store/helpers.ts value-imports nothing from store/* or graphStore', () => {
    const imports = runtimeImports(read(`${GRAPH}store/helpers.ts`));
    expect(imports.length).toBeGreaterThan(0);
    for (const spec of imports) {
      expect(spec).not.toMatch(/^\.\//);
      expect(spec).not.toMatch(/graphStore/);
    }
  });

  it.each(STORE)('store/%s never value-imports graphStore (types only)', (file) => {
    for (const spec of runtimeImports(read(`${GRAPH}store/${file}`))) {
      expect(spec).not.toMatch(/graphStore/);
    }
  });

  it('graphStore reaches the slices one way only (store/slices + its registry + store/chainPick + helpers)', () => {
    const imports = runtimeImports(read(`${GRAPH}graphStore.ts`)).filter((s) =>
      s.startsWith('./store/'),
    );
    expect(imports.sort()).toEqual([
      './store/chainPick',
      './store/helpers',
      './store/registry',
      './store/slices',
    ]);
  });
});

describe('purity: store/** and learn/*.ts', () => {
  const files = [...STORE.map((f) => `store/${f}`), ...LEARN_TS.map((f) => `learn/${f}`)];
  it.each(files)('%s imports no React / React Flow and touches no DOM', (file) => {
    const src = read(`${GRAPH}${file}`);
    for (const spec of runtimeImports(src)) {
      expect(spec).not.toMatch(/^(react|react-dom|@xyflow)(\/|$)/);
      expect(spec).not.toMatch(/\.tsx$/);
    }
    expect(src).not.toMatch(/\b(window|document|localStorage|navigator)\b\./);
  });
});

// ─── Property: qualities are integers 0–5 ────────────────────────────────────

/** Deterministic PRNG (mulberry32) — the property run is reproducible. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ODD: (number | undefined)[] = [
  undefined,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  -0,
  -1,
  6,
  2.5,
  3.0000001,
  1e9,
  -1e-9,
  Number.MAX_SAFE_INTEGER,
];

function anyQuality(next: () => number): number | undefined {
  const r = next();
  if (r < 0.35) return ODD[Math.floor(next() * ODD.length)];
  if (r < 0.7) return Math.floor(next() * 10) - 2; // −2 … 7
  return (next() - 0.25) * 8; // non-integers around the range
}

const qualitiesOf = (effects: readonly GraphEffect[]): number[] =>
  effects.flatMap((e) =>
    e.kind === 'recordReview'
      ? [e.quality]
      : e.kind === 'recordReviews'
        ? e.items.map((i) => i.quality)
        : [],
  );

const isGrade = (q: number): boolean => Number.isInteger(q) && q >= 0 && q <= 5;

describe('property: every emitted grade is an integer 0–5', () => {
  const view = seedView();
  const techniques = [...view.nodes.values()].filter((n) => n.kind === 'option').map((n) => n.id);

  it('over 400 random recall/grade { hit, quality } inputs', () => {
    const next = rng(20260916);
    let emitted = 0;
    let refused = 0;
    for (let i = 0; i < 400; i++) {
      const h = createHarness(view, { ready: true, layoutStatus: 'ready' });
      const id = techniques[Math.floor(next() * techniques.length)] ?? 'entry_to_slx';
      h.dispatch({ type: 'recall/toggle', on: true });
      h.dispatch({ type: 'recall/prompt', id });
      h.dispatch({ type: 'recall/reveal' });
      const quality = anyQuality(next);
      const hit = next() < 0.5;
      const before = h.state();
      h.dispatch(
        quality === undefined
          ? { type: 'recall/grade', hit }
          : { type: 'recall/grade', hit, quality },
      );
      const qs = qualitiesOf(h.effects);
      for (const q of qs) expect(isGrade(q), `quality ${q} from ${String(quality)}`).toBe(true);
      if (qs.length === 0) {
        // Refused at the boundary: same state, nothing written.
        expect(h.state()).toBe(before);
        refused++;
      } else {
        expect(qs).toHaveLength(1);
        emitted++;
        // A valid override wins, otherwise the binary map (never 3, never 5 from a tap).
        const expected = quality === undefined ? (hit ? 4 : 1) : quality;
        expect(qs[0]).toBe(expected);
      }
    }
    // Both branches were exercised.
    expect(emitted).toBeGreaterThan(50);
    expect(refused).toBeGreaterThan(50);
  });

  it('quiz picks and tour summary grades only ever write 4 or 1', () => {
    const h = createHarness(view, { ready: true, layoutStatus: 'ready' });
    h.dispatch({ type: 'quiz/start' });
    const quiz = h.state().quiz;
    expect(quiz).not.toBeNull();
    for (let i = 0; i < (quiz?.questions.length ?? 0); i++) {
      const q = h.state().quiz?.questions[h.state().quiz?.index ?? 0];
      h.dispatch({ type: 'quiz/pick', positionId: i % 2 === 0 ? (q?.answer ?? '') : 'mount' });
      h.dispatch({ type: 'quiz/next' });
    }
    h.dispatch({ type: 'quiz/exit' });
    h.dispatch({
      type: 'tour/start',
      startId: 'half_guard_bottom',
      targetId: 'mount',
      origin: 'pick',
    });
    h.dispatch({ type: 'tour/reveal' });
    h.dispatch({ type: 'tour/mark', hit: true });
    h.dispatch({ type: 'tour/next' });
    h.dispatch({ type: 'tour/reveal' });
    h.dispatch({ type: 'tour/mark', hit: false });
    h.dispatch({ type: 'tour/finish' });
    h.dispatch({ type: 'tour/gradeMarked' });
    const qs = qualitiesOf(h.effects);
    expect(qs.length).toBeGreaterThan(2);
    for (const q of qs) expect([4, 1]).toContain(q);
  });
});
