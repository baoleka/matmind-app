/**
 * The graph's load path stays off the lazy mode slices (plan Item 2 step 3).
 *
 * `npm run graph:perf:bundle` measures the `GraphScreen` chunk; this is the
 * source-level guard behind that number, and it runs with every `npm test`.
 * It walks the STATIC import graph from `GraphScreen.tsx` — value imports,
 * side-effect imports and re-exports; `import type` / `export type` erase and
 * `import()` is a chunk boundary — and asserts it never reaches
 * `store/modeSlices.ts`, the six slices it registers, what runs their effects,
 * or the learn modules only they use. Those arrive through `ensureModeSlices()` (store/registry.ts)
 * or a lazy surface's static `import './store/modeSlices'`.
 *
 * The walk (tests/helpers/staticImports.ts, shared with docs-contract's app
 * shell) is conservative: an import whose names are all `type`-prefixed still
 * counts as an edge, so it can only over-report what Rollup bundles.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EDGE, code, staticClosure } from './helpers/staticImports';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GRAPH = 'src/app/screens/graph/';

const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');

const LOAD_PATH = staticClosure(`${GRAPH}GraphScreen.tsx`);

/** What `store/modeSlices.ts` brings, and nothing on the load path may. */
const LAZY = [
  'store/modeSlices.ts',
  'store/enterMode.ts',
  'store/tour.ts',
  'store/quiz.ts',
  'store/recall.ts',
  'store/focus.ts',
  'store/lens.ts',
  'store/bloom.ts',
  'store/modeEffects.ts',
  'learn/grades.ts',
  'learn/pathPreview.ts',
  'learn/quiz.ts',
  'learn/tourClock.ts',
  'learn/tourPlan.ts',
].map((f) => `${GRAPH}${f}`);

/** The lazy surfaces that can dispatch a mode action: each imports the slices itself. */
const ENTRY_SURFACES = [
  'GraphModes.tsx',
  'MapTools.tsx',
  'GraphKeys.tsx',
  'QuickNav.tsx',
  'LongPressMenu.tsx',
].map((f) => `${GRAPH}${f}`);

describe('GraphScreen load path (plan Item 2 step 3)', () => {
  it('reaches the reducer, the store binding, the registry and the static slice', () => {
    for (const f of [
      'graphStore.ts',
      'useGraphStore.ts',
      'store/registry.ts',
      'store/slices.ts',
      'store/nav.ts',
      'store/chainPick.ts',
      'store/helpers.ts',
      'learn/focus.ts',
      'learn/tour.ts',
    ]) {
      expect(LOAD_PATH.has(`${GRAPH}${f}`), f).toBe(true);
    }
  });

  it('never reaches the video cards, players, edit form or the media writer (SPEC §7 Video)', () => {
    for (const file of [
      'src/app/ui/video/VideoCard.tsx',
      'src/app/ui/video/VideoPlayer.tsx',
      'src/app/ui/video/VideoEditForm.tsx',
      'src/app/ui/video/youtubeClock.ts',
      'src/app/ui/video/videoUiLogic.ts',
      'src/app/db/media.ts',
      'src/shared/videoTime.ts',
    ]) {
      expect(existsSync(join(ROOT, file)), file).toBe(true);
      expect(LOAD_PATH.has(file), file).toBe(false);
    }
  });

  it.each(LAZY)('never reaches %s', (file) => {
    expect(existsSync(join(ROOT, file)), file).toBe(true);
    expect(LOAD_PATH.has(file)).toBe(false);
  });

  it('store/modeSlices.ts reaches every module of that list (the list is not stale)', () => {
    const lazy = staticClosure(`${GRAPH}store/modeSlices.ts`);
    for (const file of LAZY) expect(lazy.has(file), file).toBe(true);
  });

  it('what the workers work out stays with them: the lines, the names’ sides, the first layout', () => {
    for (const f of [
      'lines/plan.ts',
      'lines/router.ts',
      'lines/placeNames.ts',
      'layout/skeleton.ts',
    ]) {
      expect(existsSync(join(ROOT, `${GRAPH}${f}`)), f).toBe(true);
      expect(LOAD_PATH.has(`${GRAPH}${f}`), f).toBe(false);
    }
    // What both sides read is on it: the lattice, and how much room a name takes.
    for (const f of ['layout/grid.ts', 'lines/names.ts', 'lines/plans.ts']) {
      expect(LOAD_PATH.has(`${GRAPH}${f}`), f).toBe(true);
    }
  });

  it('only lazy code asks for what the lazy runner runs: whoever can ask has brought it along', () => {
    const asked = (file: string): string[] =>
      [...code(read(file), file).matchAll(/\bkind: '(\w+)'(?=[,\s}])/g)].map((m) => m[1] ?? '');
    const runner = `${GRAPH}store/modeEffects.ts`;
    const kinds = [...code(read(runner), runner).matchAll(/\bcase '(\w+)':/g)].map(
      (m) => m[1] ?? '',
    );
    expect(kinds).toContain('recordReview');
    const lazily = new Set(LAZY.flatMap(asked));
    expect(kinds.filter((kind) => !lazily.has(kind))).toEqual([]);
    for (const file of LOAD_PATH) {
      if (!file.startsWith(GRAPH)) continue;
      expect(
        asked(file).filter((kind) => kinds.includes(kind)),
        file,
      ).toEqual([]);
    }
  });

  it('the registry loads store/modeSlices only through import()', () => {
    const src = code(read(`${GRAPH}store/registry.ts`), `${GRAPH}store/registry.ts`);
    expect(src).toMatch(/\bimport\('\.\/modeSlices'\)/);
    expect([...src.matchAll(EDGE)].map((m) => m[1])).not.toContain('./modeSlices');
  });

  it.each(ENTRY_SURFACES)('%s is lazy and imports store/modeSlices statically', (file) => {
    expect(LOAD_PATH.has(file)).toBe(false);
    expect(staticClosure(file).has(`${GRAPH}store/modeSlices.ts`)).toBe(true);
    expect(code(read(file), file)).toMatch(/^import '\.\/store\/modeSlices';$/m);
  });
});
