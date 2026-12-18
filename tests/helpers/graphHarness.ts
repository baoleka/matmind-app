/**
 * Shared graph test harness (Phase 2 spec §7.1).
 *
 * - `seedView(nowIso)`: `buildGraphView` over the test deck,
 *   tests/fixtures/test-deck.json (13 positions, 43 techniques, every srs row
 *   `repetitions: 0`): the owner's deck with filler in place of the owner's
 *   words, so the tests run on a fresh copy (scripts/content/gen-test-deck.ts).
 * - `withSrs(view, id, patch)`: the same view with ONE technique's SRS
 *   projection replaced — the seed has no reviewed card, so mastery / due /
 *   preview cases build theirs here (status and `dueToday` derived exactly as
 *   `buildGraphView` derives them).
 * - `createHarness(view, init?, now?)`: drives the COMPOSED reducer (Phase 2
 *   slices in front of Phase 1's `reduceCore`) and records every effect,
 *   with helpers for the async/timed returns (`settleCamera`, `fire`,
 *   `advance`, `resolveReview`, `resolveReviews`). Every dispatch checks the
 *   spec §2.1 invariants (`invariantViolations`) and throws on a breach, so
 *   each harness-driven table row asserts them.
 *
 * Assertions are on state and effect payloads — pure data, never the DOM.
 *
 * Importing this module registers the lazy mode slices EAGERLY
 * (`store/modeSlices`, store/registry.ts): every test that uses it reduces
 * through all seven slices, as the app does once the map is up. The registry
 * itself — the chain before and after registration, the store's safety net —
 * is tested on fresh modules in tests/graph-registry.test.ts.
 */
import {
  buildGraphView,
  type GraphView,
  type NodeSrsInfo,
} from '../../src/app/screens/graph/graphData';
import {
  INITIAL,
  reduce,
  type GraphAction,
  type GraphEffect,
  type GraphUi,
  type Quality,
  type Step,
} from '../../src/app/screens/graph/graphStore';
import '../../src/app/screens/graph/store/modeSlices';
import { srsStatus } from '../../src/shared/srs';
import type {
  ConceptRow,
  PositionRow,
  SrsStateRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../../src/shared/types';
import { readTestDeck } from './testDeck';

/** The clock every graph fixture shares (Phase 1 tests use the same instant). */
export const T0 = '2026-07-09T12:00:00.000Z';
export const T0_MS = Date.parse(T0);

export interface SeedFile {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  concepts: ConceptRow[];
  technique_concepts: TechniqueConceptRow[];
  srs_state: SrsStateRow[];
}

export const SEED: SeedFile = readTestDeck<SeedFile>();

/** A seed technique row (throws when absent) — the base for synthetic rows (`{ ...seedTechnique(x), id }`). */
export function seedTechnique(id: string): TechniqueRow {
  const row = SEED.techniques.find((t) => t.id === id);
  if (row === undefined) throw new Error(`seedTechnique: no ${id}`);
  return row;
}

/** The test deck as a GraphView (optionally edited first — copies, never the shared SEED). */
export function seedView(
  nowIso: string = T0,
  edit: (s: SeedFile) => SeedFile = (s) => s,
): GraphView {
  const s = edit({
    ...SEED,
    positions: [...SEED.positions],
    techniques: [...SEED.techniques],
    srs_state: [...SEED.srs_state],
  });
  return buildGraphView({
    positions: s.positions,
    techniques: s.techniques,
    srsRows: s.srs_state,
    concepts: s.concepts,
    links: s.technique_concepts,
    nowIso,
  });
}

export interface SrsPatch {
  intervalDays: number;
  repetitions: number;
  easeFactor: number;
  lastReview: string | null;
  nextReview: string | null;
}

/**
 * `view` with technique `id`'s SRS replaced. Status / `dueToday` follow
 * `buildGraphView`: `nextReview === null` means "no srs row" (new, due).
 */
export function withSrs(
  view: GraphView,
  id: string,
  patch: SrsPatch,
  nowIso: string = T0,
): GraphView {
  const node = view.nodes.get(id);
  if (node === undefined || node.kind !== 'option')
    throw new Error(`withSrs: ${id} is not a technique`);
  const row: SrsStateRow | undefined =
    patch.nextReview === null
      ? undefined
      : {
          technique_id: id,
          ease_factor: patch.easeFactor,
          interval_days: patch.intervalDays,
          repetitions: patch.repetitions,
          next_review: patch.nextReview,
          last_review: patch.lastReview,
          seed_ease_factor: patch.easeFactor,
          seed_interval_days: patch.intervalDays,
          seed_repetitions: patch.repetitions,
          seed_next_review: patch.nextReview,
          seed_last_review: patch.lastReview,
          updated_at: nowIso,
        };
  const srs: NodeSrsInfo = {
    status: srsStatus(row, nowIso),
    easeFactor: patch.easeFactor,
    intervalDays: patch.intervalDays,
    nextReview: patch.nextReview,
    dueToday: row === undefined || row.next_review <= nowIso,
    lastReview: patch.lastReview,
    repetitions: row === undefined ? 0 : patch.repetitions,
  };
  const nodes = new Map(view.nodes);
  nodes.set(id, { ...node, srs });
  return { ...view, nodes };
}

/** A card reviewed `daysAgo` days before `nowIso` with the given interval (not due unless overdue). */
export function reviewed(
  intervalDays: number,
  daysAgo: number,
  o: { repetitions?: number; easeFactor?: number; nowIso?: string } = {},
): SrsPatch {
  const now = Date.parse(o.nowIso ?? T0);
  const last = now - daysAgo * 86_400_000;
  return {
    intervalDays,
    repetitions: o.repetitions ?? 4,
    easeFactor: o.easeFactor ?? 2.5,
    lastReview: new Date(last).toISOString(),
    nextReview: new Date(last + intervalDays * 86_400_000).toISOString(),
  };
}

/**
 * The spec §2.1 invariants a reachable state satisfies — the empty list when
 * it does. `menu/pick`'s union is a type-level invariant (`'focus' |
 * 'arrange' | 'notes'`) and needs no runtime check.
 */
export function invariantViolations(s: GraphUi): string[] {
  const out: string[] = [];
  if ((s.tour !== null) !== (s.chain.mode === 'playing'))
    out.push("tour !== null ⇔ chain.mode === 'playing'");
  if (s.recall.pending !== null && !s.recall.on) out.push('recall.pending ⇒ recall.on');
  if (s.quiz !== null) {
    if (s.focus !== null) out.push('quiz ⇒ focus === null');
    if (s.pathPreview !== null) out.push('quiz ⇒ pathPreview === null');
    if (s.tour !== null) out.push('quiz ⇒ tour === null');
    if (s.recall.on) out.push('quiz ⇒ !recall.on');
  }
  if (s.tour !== null) {
    if (s.focus !== null) out.push('tour ⇒ focus === null');
    if (s.pathPreview !== null) out.push('tour ⇒ pathPreview === null');
    if (s.quiz !== null) out.push('tour ⇒ quiz === null');
  }
  for (const id of s.expanded) if (!s.mounted.has(id)) out.push(`mounted ⊇ expanded (${id})`);
  for (const id of s.dormant.keys()) if (s.layout.has(id)) out.push(`layout ∩ dormant = ∅ (${id})`);
  return out;
}

export interface Harness {
  dispatch(a: GraphAction): Step;
  state(): GraphUi;
  /** Every effect emitted since creation (or the last `clear()`), in order. */
  effects: GraphEffect[];
  of<K extends GraphEffect['kind']>(kind: K): Extract<GraphEffect, { kind: K }>[];
  /** `camera/settled` with the current intent (the CameraDriver's report). */
  settleCamera(): void;
  /**
   * Dispatch the most recent `schedule` effect's action (`clear()` does not
   * forget it) when its intent is current — a stale one never fires, as in
   * the runner.
   */
  fire(): void;
  /**
   * Answer the LAST `recordReview` effect ever emitted (`clear()` does not
   * forget it) with its seq (the runner's
   * `review/recorded`): ok → `advanced` (default true) / `nextReview`
   * (default null); !ok → the failure, or with `refused` the repo's refusal
   * (NotAReviewCardError: no longer a review card).
   */
  resolveReview(
    ok: boolean,
    o?: { advanced?: boolean; nextReview?: string | null; refused?: boolean },
  ): void;
  /**
   * Answer the LAST `recordReviews` effect progressively, one
   * `reviews/recorded` per item (true = saved and advanced, false = failed,
   * 'refused' = the repo's refusal).
   */
  resolveReviews(results: readonly (boolean | 'refused')[]): void;
  /** Move the reducer clock (`ctx.nowMs`) forward. */
  advance(ms: number): void;
  now(): number;
  clear(): void;
}

export function createHarness(
  view: GraphView,
  init: Partial<GraphUi> = {},
  now: { ms: number } = { ms: T0_MS },
): Harness {
  let state: GraphUi = { ...INITIAL, ...init };
  let nowMs = now.ms;
  const effects: GraphEffect[] = [];
  // The grade writes the runner would be answering — kept across `clear()`.
  let lastReview: Extract<GraphEffect, { kind: 'recordReview' }> | undefined;
  let lastReviews: Extract<GraphEffect, { kind: 'recordReviews' }> | undefined;
  let lastSchedule: Extract<GraphEffect, { kind: 'schedule' }> | undefined;
  const h: Harness = {
    dispatch(a) {
      const step = reduce(state, a, { view, nowMs });
      const broken = invariantViolations(step.state);
      if (broken.length > 0) {
        throw new Error(`invariant broken after ${a.type}: ${broken.join('; ')}`);
      }
      state = step.state;
      effects.push(...step.effects);
      for (const fx of step.effects) {
        if (fx.kind === 'recordReview') lastReview = fx;
        if (fx.kind === 'recordReviews') lastReviews = fx;
        if (fx.kind === 'schedule') lastSchedule = fx;
      }
      return step;
    },
    state: () => state,
    effects,
    of<K extends GraphEffect['kind']>(kind: K) {
      return effects.filter((e): e is Extract<GraphEffect, { kind: K }> => e.kind === kind);
    },
    settleCamera() {
      h.dispatch({ type: 'camera/settled', intent: state.intent });
    },
    fire() {
      const last = lastSchedule;
      if (last !== undefined && last.intent === state.intent) h.dispatch(last.action);
    },
    resolveReview(ok, o = {}) {
      const last = lastReview;
      if (last === undefined) throw new Error('resolveReview: no recordReview effect');
      const quality: Quality = last.quality;
      h.dispatch(
        ok
          ? {
              type: 'review/recorded',
              seq: last.seq,
              id: last.techniqueId,
              ok: true,
              quality,
              advanced: o.advanced ?? true,
              nextReview: o.nextReview ?? null,
            }
          : o.refused === true
            ? {
                type: 'review/recorded',
                seq: last.seq,
                id: last.techniqueId,
                ok: false,
                refused: true,
              }
            : { type: 'review/recorded', seq: last.seq, id: last.techniqueId, ok: false },
      );
    },
    resolveReviews(results) {
      const last = lastReviews;
      if (last === undefined) throw new Error('resolveReviews: no recordReviews effect');
      let advanced = 0;
      let failed = 0;
      let refused = 0;
      last.items.forEach((item, i) => {
        const result = results[i] ?? true;
        if (result === true) advanced++;
        else if (result === 'refused') refused++;
        else failed++;
        h.dispatch({
          type: 'reviews/recorded',
          seq: last.seq,
          done: i + 1,
          total: last.items.length,
          advanced,
          failed,
          refused,
          lastId: item.techniqueId,
          lastOk: result === true,
        });
      });
    },
    advance(ms) {
      nowMs += ms;
    },
    now: () => nowMs,
    clear() {
      effects.length = 0;
    },
  };
  return h;
}
