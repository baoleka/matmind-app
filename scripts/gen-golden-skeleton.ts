/**
 * Golden skeleton layout (Phase 1 spec §3.1) — regenerate with:
 *
 *     npx tsx scripts/gen-golden-skeleton.ts
 *
 * Reads the test deck (tests/fixtures/test-deck.json: the owner's deck, words
 * replaced, scripts/content/gen-test-deck.ts), builds the SAME GraphView the app builds
 * (buildGraphView → shared prepare / deriveMetaEdges), turns it into a
 * `SkeletonInput` with `skeletonInput` and runs `layoutSkeleton` (dagre, in
 * node — the worker wrapper is never involved). Writes
 * tests/golden-skeleton.json; tests/graph-skeleton.test.ts asserts an EXACT
 * match (centres are rounded to 0.5 px by layoutSkeleton itself).
 *
 * Regenerate whenever the test deck, SKELETON constants, position sizes or the
 * meta-edge weights change; commit the JSON with that change.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildGraphView } from '../src/app/screens/graph/graphData';
import {
  POSITION_H,
  POSITION_W,
  SKELETON,
  layoutSkeleton,
  skeletonInput,
} from '../src/app/screens/graph/layout/skeleton';
import type {
  ConceptRow,
  PositionRow,
  SrsStateRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../src/shared/types';

interface SeedFile {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  concepts: ConceptRow[];
  technique_concepts: TechniqueConceptRow[];
  srs_state: SrsStateRow[];
}

/** Fixed clock: only SRS status depends on it, and the skeleton ignores SRS. */
const NOW_ISO = '2026-07-09T12:00:00.000Z';

const DECK_PATH = fileURLToPath(new URL('../tests/fixtures/test-deck.json', import.meta.url));
const OUT_PATH = fileURLToPath(new URL('../tests/golden-skeleton.json', import.meta.url));

const seed = JSON.parse(readFileSync(DECK_PATH, 'utf8')) as SeedFile;
const view = buildGraphView({
  positions: seed.positions,
  techniques: seed.techniques,
  srsRows: seed.srs_state,
  concepts: seed.concepts,
  links: seed.technique_concepts,
  nowIso: NOW_ISO,
});

const input = skeletonInput(view);
const started = performance.now();
const result = layoutSkeleton(input);
const elapsedMs = Math.round(performance.now() - started);

const positions: Record<string, { x: number; y: number }> = {};
result.ids.forEach((id, i) => {
  positions[id] = { x: result.xy[2 * i] ?? 0, y: result.xy[2 * i + 1] ?? 0 };
});

const golden = {
  generator: 'scripts/gen-golden-skeleton.ts',
  source: 'tests/fixtures/test-deck.json',
  skeleton: { ...SKELETON, positionW: POSITION_W, positionH: POSITION_H },
  input,
  result: {
    ids: result.ids,
    xy: Array.from(result.xy),
    width: result.width,
    height: result.height,
  },
  positions,
};

writeFileSync(OUT_PATH, `${JSON.stringify(golden, null, 2)}\n`);
console.log(
  `wrote ${OUT_PATH}: ${result.ids.length} positions, ${input.edges.length} meta-edges, ` +
    `${result.width}×${result.height} (layout ${elapsedMs} ms)`,
);
