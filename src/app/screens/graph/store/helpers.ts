/**
 * Graph store helpers (Phase 2 spec §1.1 / §2.5, plan §10.6) — PURE.
 *
 * Every cycle-free helper the Phase 1 reducer defined, moved VERBATIM out of
 * `graphStore.ts` (only `export` added, `then` exported as `andThen` — see
 * there — plus the two DeepLink lines that learned `nav`, and P2-T8's
 * concept arrays in `sameLink` / `applyLink`, and Phase 5's `push` flag in
 * `beginMove` and `kept` fill in `layoutFromResult`) so the Phase 2 slices under `store/*` can share them without
 * an import cycle: this module imports NOTHING from `store/*` or `graphStore`
 * at runtime (type-only imports erase), and `tests/graph-store-slices.test.ts`
 * asserts it. `chainPick` is the one helper that did NOT move here — Phase 2
 * makes it start a tour through the tour slice (`modeSlice('tour')`, the lazy
 * registry), so it lives in `store/chainPick.ts`. `nameOf`
 * (a node's display name) moved here from `store/tour.ts`: the overlays and
 * learn surfaces that print names need it without importing the tour slice.
 *
 * The two idle constants (`CHAIN_IDLE`, `RECALL_IDLE`) live here for the same
 * reason: the slices need them as values, and `graphStore.ts` re-exports
 * them (and `BULK`, `ARRANGE_MS`, `selectAppliedFilters`) so its public API is
 * unchanged.
 *
 * No React, no React Flow, no DOM, no Dexie.
 */
import type { LayoutRow } from '../../../db/dexie';
import type { HapticKind } from '../../../pwa/haptics';
import type { ToastKind } from '../../../ui/kit/Toast';
import { positionLabels, type GraphView } from '../graphData';
import {
  composedMatchIds,
  normalizeConceptIds,
  parentsToExpand,
  sameConceptIds,
  type AppliedFilters,
  type ChainStep,
} from '../graphLogic';
import type {
  ArrangeRun,
  ChainUi,
  Ctx,
  DeepLink,
  GraphEffect,
  GraphUi,
  RecallUi,
  SheetKind,
  SheetState,
  Step,
} from '../graphStore';
import { placeNewPosition, slideClear } from '../layout/arrange';
import { stretchOf } from '../layout/drawn';
import type { LayoutPoint } from '../layout/persist';
import { skeletonPoints, type SkeletonResult } from '../layout/skeletonData';
import type { CameraGoal } from '../motion/camera';
import { hasLinkContent, urlForState } from '../urlState';

// ─── Idle states (re-exported by graphStore.ts) ──────────────────────────────

export const CHAIN_IDLE: ChainUi = {
  mode: null,
  startId: null,
  steps: [],
  index: 0,
  startedAtMs: 0,
};

/** Recall mode off (Phase 2 spec §2.1). */
export const RECALL_IDLE: RecallUi = {
  on: false,
  revealed: new Set(),
  pending: null,
  outcomes: new Map(),
  lastOutcome: null,
  calib: { sureHit: 0, sureMiss: 0, unsureHit: 0, unsureMiss: 0 },
  lookupToasted: false,
  writes: new Map(),
  sightOnly: new Set(),
};

/** Staged auto-arrange timing (spec §2.3 `arrange/auto`, plan §4.7). */
export const ARRANGE_MS = {
  /** Collapse stage: clusters fold before anything moves. */
  collapse: 220,
  /** Move stage: explicit position moves (motion/moves.ts). */
  move: 400,
  /** Stations making room for a strip, or taking it back. */
  fold: 320,
} as const;

/** More clusters / techniques than this in ONE action → un-staggered bulk emergence. */
export const BULK = { clusters: 3, techniques: 40 } as const;

export const HISTORY_MAX = 5;

// ─── Set / list helpers ──────────────────────────────────────────────────────

export const NO_EFFECTS: readonly GraphEffect[] = [];

export const same = (s: GraphUi): Step => ({ state: s, effects: NO_EFFECTS });

/** The technique is selected, or open in its sheet: its name is on screen and in the URL. */
export const inSight = (s: GraphUi, id: string): boolean =>
  s.selected === id || (s.sheet?.kind === 'technique' && s.sheet.id === id);

/**
 * A quiz question is asked: not answered yet, the results not up (store/quiz.ts
 * holds what would name its answer).
 */
export const questionAsked = (s: GraphUi): boolean =>
  s.quiz !== null && !s.quiz.done && s.quiz.picked === null;

/**
 * A quiz runs, in any phase: a question asked, answered, or the results up.
 * store/nav.ts opens or keeps no Tonight panel during one: the lists are
 * hidden while a quiz runs (round 28, F2: held only while a question was
 * asked, it opened unseen after a pick, an Escape closed it first, and it
 * showed when the quiz ended).
 */
export const quizRuns = (s: GraphUi): boolean => s.quiz !== null;

/**
 * A technique named only while in sight (`recall.sightOnly`: in sight as
 * recall turned on, or a failed grade) is masked again once it is out of
 * sight — re-askable (REQ-recall-7) — unless a grade of it is still being
 * written (`recall.writes`: its save names it for the session). Run by the
 * store after EVERY action, whichever slice reduced it (adversarial review
 * round 7: run by the recall slice alone, a tour started over the card left
 * the re-mask to the next action, a stale `camera/settled` included).
 */
export function remaskOutOfSight(r: Step): Step {
  const s = r.state;
  const { sightOnly, writes, pending } = s.recall;
  if (sightOnly.size === 0) return r;
  const writing = new Set([...writes.values()].map((write) => write.id));
  const left = [...sightOnly].filter(
    (id) => !inSight(s, id) && pending?.id !== id && !writing.has(id),
  );
  if (left.length === 0) return r;
  const revealed = new Set(s.recall.revealed);
  const kept = new Set(sightOnly);
  for (const id of left) {
    revealed.delete(id);
    kept.delete(id);
  }
  return {
    state: { ...s, recall: { ...s.recall, revealed, sightOnly: kept } },
    effects: r.effects,
  };
}

export function without(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!set.has(id)) return set;
  const next = new Set(set);
  next.delete(id);
  return next;
}

export function union(set: ReadonlySet<string>, ids: readonly string[]): ReadonlySet<string> {
  if (ids.every((id) => set.has(id))) return set;
  const next = new Set(set);
  for (const id of ids) next.add(id);
  return next;
}

export function minus(set: ReadonlySet<string>, ids: readonly string[]): ReadonlySet<string> {
  if (!ids.some((id) => set.has(id))) return set;
  const next = new Set(set);
  for (const id of ids) next.delete(id);
  return next;
}

/** Same reference when every member passes. */
export function keep(set: ReadonlySet<string>, pred: (id: string) => boolean): ReadonlySet<string> {
  let next: Set<string> | null = null;
  for (const id of set) {
    if (pred(id)) continue;
    next ??= new Set(set);
    next.delete(id);
  }
  return next ?? set;
}

export function unique(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

export function lastOf(set: ReadonlySet<string>): string | null {
  let last: string | null = null;
  for (const id of set) last = id;
  return last;
}

export function push5(history: readonly string[], id: string): string[] {
  return [id, ...history.filter((h) => h !== id)].slice(0, HISTORY_MAX);
}

/** New camera / selection epoch; cancels an in-flight auto-arrange. */
export function bump(s: GraphUi): GraphUi {
  return { ...s, intent: s.intent + 1, arranging: null };
}

export function sameLink(a: DeepLink | null, b: DeepLink | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.hashId === b.hashId &&
    sameConceptIds(a.conceptIds, b.conceptIds) &&
    a.nav === b.nav &&
    (a.sheet === null || b.sheet === null
      ? a.sheet === b.sheet
      : a.sheet.kind === b.sheet.kind && a.sheet.id === b.sheet.id)
  );
}

// ─── Effect constructors ─────────────────────────────────────────────────────

export const url = (push: boolean): GraphEffect => ({ kind: 'url', push });
/** A replace of the current entry, pushed or not: a correction, never a history move. */
export const rewriteUrl: GraphEffect = { kind: 'url', push: false, rewrite: true };
export const haptic = (pattern: HapticKind): GraphEffect => ({ kind: 'haptic', pattern });
/** An info toast, or a kit `kind` (`'error'` for a failed write the learner must know about). */
export const toast = (message: string, toastKind?: ToastKind): GraphEffect =>
  toastKind === undefined ? { kind: 'toast', message } : { kind: 'toast', message, toastKind };
export const cameraFx = (intent: number, goal: CameraGoal): GraphEffect => ({
  kind: 'camera',
  intent,
  goal,
});
export const reveal = (id: string, rect: 'node' | 'cluster'): CameraGoal => ({
  kind: 'reveal',
  id,
  rect,
});

/**
 * Concatenate a follow-up transition; keeps the same-reference contract when both are no-ops.
 * One action moves the camera once: the follow-up's goal replaces the one before it, which
 * would only have moved the camera away first (a link that filters AND names a technique
 * framed the whole filter, then found that technique in view, too small to read).
 *
 * Phase 1's `then`, renamed on the move: an ES module that EXPORTS a `then`
 * makes its namespace object a thenable, so every `import()` of this module
 * (vitest's loader, a lazy chunk) would call it as `then(resolve, reject)`
 * and reject with `undefined`. Body and `Object.is` contract unchanged.
 */
export function andThen(step: Step, f: (s: GraphUi) => Step): Step {
  const next = f(step.state);
  if (next.effects.length === 0) return { state: next.state, effects: step.effects };
  if (step.effects.length === 0) return next;
  const before = next.effects.some((fx) => fx.kind === 'camera')
    ? step.effects.filter((fx) => fx.kind !== 'camera')
    : step.effects;
  return { state: next.state, effects: [...before, ...next.effects] };
}

export function withoutHaptics(step: Step): Step {
  if (!step.effects.some((fx) => fx.kind === 'haptic')) return step;
  return { state: step.state, effects: step.effects.filter((fx) => fx.kind !== 'haptic') };
}

/**
 * A deep link writes no URL of its own here (spec §2.5); the store's `syncUrl`
 * rewrites the entry it landed on when that entry names a masked selection or
 * says other than the graph now shows with nothing parked (`readLeavesMore`,
 * round 21), and a parked link that lands later writes what landed.
 */
export function stripUrl(step: Step): Step {
  if (!step.effects.some((fx) => fx.kind === 'url')) return step;
  return { state: step.state, effects: step.effects.filter((fx) => fx.kind !== 'url') };
}

// ─── View lookups ────────────────────────────────────────────────────────────

/** 'position' also for implicit leads_to targets (in `positionIds`, not in `nodes`). */
export function kindOf(id: string, view: GraphView): 'position' | 'option' | null {
  const node = view.nodes.get(id);
  if (node !== undefined) return node.kind;
  return view.positionIds.includes(id) ? 'position' : null;
}

/** A technique's parent, a position itself (home memory, cluster fits). */
export function positionOf(id: string, view: GraphView): string {
  return view.nodes.get(id)?.parent ?? id;
}

/** A node's display name; an implicit leads_to position's is the one the map writes. */
export function nameOf(view: GraphView, id: string): string {
  return view.nodes.get(id)?.name ?? positionLabels(view).get(id) ?? id.replace(/_/g, ' ');
}

export const childCount = (id: string, view: GraphView): number =>
  view.nodes.get(id)?.children.length ?? 0;

export const clusterIds = (positionId: string, view: GraphView): string[] => [
  positionId,
  ...(view.nodes.get(positionId)?.children ?? []),
];

export const stepIds = (step: ChainStep): string[] =>
  [step.pos, step.tech, step.next].filter((id): id is string => id !== null);

export const isoOf = (ctx: Ctx): string => new Date(ctx.nowMs).toISOString();

export function rowsFor(
  layout: ReadonlyMap<string, LayoutPoint>,
  ids: Iterable<string>,
  nowIso: string,
): LayoutRow[] {
  const rows: LayoutRow[] = [];
  for (const id of ids) {
    const p = layout.get(id);
    if (p === undefined) continue;
    rows.push({ position_id: id, x: p.x, y: p.y, source: p.source, updated_at: nowIso });
  }
  return rows;
}

/** Drop every position of `view` that has no point in place (mutates `layout`); returns the placed ids. */
export function placeMissing(layout: Map<string, LayoutPoint>, view: GraphView): string[] {
  const placed: string[] = [];
  for (const id of view.positionIds) {
    if (layout.has(id)) continue;
    const p = placeNewPosition(id, view.metaEdges, layout);
    layout.set(id, { x: p.x, y: p.y, source: 'auto' });
    placed.push(id);
  }
  return placed;
}

/**
 * `skeletonPoints(result)` filtered to the live positions, source `auto`, plus
 * placement for late arrivals. Phase 5: the live `kept` points (the synced
 * hand drags a bootstrap restored, see `case 'ready'`) win over the skeleton
 * for their ids. The skeleton fills every other id, and a skeleton point whose
 * box would sit on a box already placed slides right (`slideClear`). The fill
 * runs in id order, so every device derives the same map. An empty `kept`
 * gives the Phase 1 result unchanged (the first layout, and the auto-arrange).
 */
export function layoutFromResult(
  result: SkeletonResult,
  view: GraphView,
  kept: ReadonlyMap<string, LayoutPoint> = new Map(),
): Map<string, LayoutPoint> {
  const alive = new Set(view.positionIds);
  const layout = new Map<string, LayoutPoint>();
  for (const [id, p] of kept) {
    if (alive.has(id)) layout.set(id, p);
  }
  const fill = layout.size > 0;
  for (const [id, p] of skeletonPoints(result)) {
    if (!alive.has(id) || layout.has(id)) continue;
    const at = fill ? slideClear(p, [...layout.values()]) : p;
    layout.set(id, { x: at.x, y: at.y, source: 'auto' });
  }
  placeMissing(layout, view);
  return layout;
}

/**
 * A stored row this device derived (`auto`, never echoed by the server, so
 * no `updated_seq`): the only kind `ready` may drop for an absent position.
 * Any other row is shared spatial memory (a hand drag, a pulled row, an
 * Auto-arrange gesture), so it stays DORMANT (SPEC §4).
 */
export const isDerivedRow = (row: LayoutRow): boolean =>
  row.source === 'auto' && row.updated_seq === undefined;

/** `settleLayout`'s split of the live and dormant points against the view. */
export interface SettledLayout {
  /** The live points: `layout`'s alive ones, plus the dormant ones revived. */
  live: Map<string, LayoutPoint>;
  dormant: Map<string, LayoutPoint>;
  /** Dormant ids whose position is back: persisted insert-only. */
  revived: string[];
  /** Tombstoned positions: their rows are deleted (D2, liveness follows the position row). */
  remove: string[];
  /** Positions that left the view without a tombstone: only a DERIVED stored row goes. */
  prune: string[];
}

/**
 * Phase 5 (SPEC §4, §7): `graph_layout` is synced, durable spatial memory,
 * so a position that leaves the view WITHOUT a tombstone (its content row not
 * pulled yet, an implicit `leads_to` target whose technique left the game
 * plan) never loses its row. Its point goes dormant: out of the layout, in
 * `s.dormant`, and its id goes to `prune`, which the persist layer applies to
 * derived local rows only (`layout/persist.saveLayout`). The cursor has moved
 * past a synced row, so deleting it would lose it on this device for good. A
 * dormant point whose position is back is revived where it was. Only a
 * tombstoned position's point is dropped and its row deleted (`remove`).
 * `revived`, `remove` and `prune` are all empty exactly when nothing moved.
 */
export function settleLayout(
  layout: ReadonlyMap<string, LayoutPoint>,
  dormant: ReadonlyMap<string, LayoutPoint>,
  view: GraphView,
): SettledLayout {
  const alive = new Set(view.positionIds);
  const out: SettledLayout = {
    live: new Map(),
    dormant: new Map(),
    revived: [],
    remove: [],
    prune: [],
  };
  for (const [id, p] of layout) {
    if (alive.has(id)) out.live.set(id, p);
    else if (view.tombstoned.has(id)) out.remove.push(id);
    else {
      out.dormant.set(id, p);
      out.prune.push(id);
    }
  }
  for (const [id, p] of dormant) {
    if (alive.has(id)) {
      out.live.set(id, p);
      out.revived.push(id);
    } else if (view.tombstoned.has(id)) out.remove.push(id);
    else out.dormant.set(id, p);
  }
  return out;
}

// ─── Shared transitions (spec §2.2) ──────────────────────────────────────────

export function isBulk(ids: readonly string[], view: GraphView): boolean {
  if (ids.length > BULK.clusters) return true;
  return ids.reduce((acc, id) => acc + childCount(id, view), 0) > BULK.techniques;
}

/** Open clusters; only real positions (implicit leads_to targets have nothing to expand). */
export function open(s: GraphUi, ids: readonly string[], ctx: Ctx): Step {
  const fresh = unique(ids).filter(
    (id) => !s.expanded.has(id) && ctx.view.nodes.get(id)?.kind === 'position',
  );
  if (fresh.length === 0) return same(s);
  const bulk = isBulk(fresh, ctx.view);
  return {
    state: { ...s, expanded: union(s.expanded, fresh), mounted: union(s.mounted, fresh) },
    effects: fresh.map((id) => ({
      kind: 'cluster',
      id,
      dir: 'in',
      n: childCount(id, ctx.view),
      bulk,
    })),
  };
}

/** Symmetric: `expanded − ids`, `mounted` untouched (it shrinks on `cluster/settled(0)`). */
export function close(s: GraphUi, ids: readonly string[], ctx: Ctx): Step {
  const fresh = unique(ids).filter((id) => s.expanded.has(id));
  if (fresh.length === 0) return same(s);
  const bulk = isBulk(fresh, ctx.view);
  return {
    state: { ...s, expanded: minus(s.expanded, fresh) },
    effects: fresh.map((id) => ({
      kind: 'cluster',
      id,
      dir: 'out',
      n: childCount(id, ctx.view),
      bulk,
    })),
  };
}

export function select(
  s: GraphUi,
  id: string,
  sheet: SheetState | null,
  goal: CameraGoal | null,
  ctx: Ctx,
): Step {
  const next = bump({
    ...s,
    selected: id,
    sheet,
    menu: null,
    quickNav: false,
    history: push5(s.history, id),
  });
  const effects: GraphEffect[] = [
    url(sheet !== null && s.sheet === null),
    haptic('tick'),
    { kind: 'rememberHome', id: positionOf(id, ctx.view) },
  ];
  if (goal !== null) effects.push(cameraFx(next.intent, goal));
  return { state: next, effects };
}

/**
 * The sheet a selection opens. The detent is kept when a sheet is already up
 * (sibling swipe / quick-nav pick at `full` must not snap back to `half`);
 * a fresh sheet rises to `half` (plan §4.5).
 */
export function sheetFor(kind: SheetKind, id: string, s: GraphUi): SheetState {
  return { kind, id, detent: s.sheet?.detent ?? 'half' };
}

/** What the filters of `s` leave lit; null when none is on. */
const litIds = (s: GraphUi, ctx: Ctx): ReadonlySet<string> | null =>
  composedMatchIds(selectAppliedFilters(s), ctx.view.nodes, ctx.view.concepts);

function expandFor(s: GraphUi, match: ReadonlySet<string>, ctx: Ctx): Step {
  const collapsed = new Set(ctx.view.positionIds.filter((id) => !s.expanded.has(id)));
  return open(s, parentsToExpand(match, ctx.view.nodes, collapsed), ctx);
}

/**
 * What the filters leave lit, open and framed: every position holding a match
 * opens (none ever closes), then the camera takes them all in. The step is
 * `s` itself when nothing filters; filters that match nothing move nothing.
 */
export function showMatches(s: GraphUi, ctx: Ctx): Step {
  const match = litIds(s, ctx);
  return match === null ? same(s) : frame(expandFor(s, match, ctx), match, ctx);
}

/** The camera on the positions holding `lit`. */
function frame(step: Step, lit: ReadonlySet<string>, ctx: Ctx): Step {
  if (lit.size === 0) return step;
  const ids = unique([...lit].map((id) => positionOf(id, ctx.view)));
  const state = bump(step.state);
  return {
    state,
    effects: [...step.effects, cameraFx(state.intent, { kind: 'overview', ids })],
  };
}

/**
 * Opens the collapsed positions holding a match of the concepts `ids` within
 * the filter's other terms (search, type), and frames what the whole filter
 * lights: what a link's concepts bring, on its read or on their late landing;
 * nothing for no concept. Adversarial
 * review rounds 16 to 18: a late landing re-opened every cluster of the
 * concepts already in the filter, and a link naming only concepts the view
 * did not know yet opened every match of the other terms on the way.
 */
export function expandConcepts(s: GraphUi, ids: readonly string[], ctx: Ctx): Step {
  if (ids.length === 0) return same(s);
  const filters = { ...selectAppliedFilters(s), conceptIds: ids };
  const match = composedMatchIds(filters, ctx.view.nodes, ctx.view.concepts);
  if (match === null) return same(s);
  return frame(expandFor(s, match, ctx), litIds(s, ctx) ?? match, ctx);
}

/**
 * `navigate` semantics (spec §2.3): a technique opens its cluster and its
 * sheet; a position opens its cluster and keeps / forces / drops a position
 * sheet per `positionSheet`. Never collapses anything.
 */
export function navigateTo(
  s: GraphUi,
  id: string,
  positionSheet: 'keep' | 'force' | 'none',
  ctx: Ctx,
): Step {
  const kind = kindOf(id, ctx.view);
  if (kind === null) return same(s);
  if (kind === 'option') {
    const parent = ctx.view.nodes.get(id)?.parent;
    return andThen(open(s, parent === null || parent === undefined ? [] : [parent], ctx), (t) =>
      select(t, id, sheetFor('technique', id, t), reveal(id, 'node'), ctx),
    );
  }
  return andThen(open(s, [id], ctx), (t) => {
    const sheet =
      positionSheet === 'force' || (positionSheet === 'keep' && t.sheet?.kind === 'position')
        ? sheetFor('position', id, t)
        : null;
    return select(t, id, sheet, reveal(id, 'cluster'), ctx);
  });
}

export function goHome(s: GraphUi): Step {
  const next = bump(s);
  return { state: next, effects: [cameraFx(next.intent, { kind: 'home' })] };
}

/**
 * First camera of a session: the link's target when it names one, else home
 * — as a CUT (B11). Nothing was on screen to travel from: React Flow mounts
 * at its default viewport {0, 0, 1} and the layout lands after it, so a move
 * flew the map in from nowhere on every first show.
 */
export function landOn(s: GraphUi, link: DeepLink | null, ctx: Ctx): Step {
  if (!hasLinkContent(link)) return cutCameras(goHome(s));
  const applied = applyLink(s, link, ctx);
  if (applied.effects.some((fx) => fx.kind === 'camera')) return cutCameras(applied);
  // The location's target is already the selection (a Back during the first
  // layout applied it): it is framed, not home (adversarial review round 11).
  const target = link.sheet?.id ?? link.hashId;
  const kind = target === null ? null : kindOf(target, ctx.view);
  if (target === null || kind === null || applied.state.selected !== target) {
    return cutCameras(andThen(applied, goHome));
  }
  const next = bump(applied.state);
  const goal = reveal(target, kind === 'option' ? 'node' : 'cluster');
  return cutCameras({ state: next, effects: [...applied.effects, cameraFx(next.intent, goal)] });
}

/** `step` with its camera effects as cuts (`cut: true`): see `landOn`. */
function cutCameras(step: Step): Step {
  return {
    state: step.state,
    effects: step.effects.map((fx): GraphEffect =>
      fx.kind === 'camera' ? { ...fx, cut: true } : fx,
    ),
  };
}

/**
 * Spec §2.5 — one transition: concept filter, then the sheet link, else the
 * hash. Steps already reflected by the state are skipped, so re-reading the
 * location on every Activity show (spec §7) is a no-op. No url effect.
 *
 * A part whose target the view does not know YET is parked in
 * `pendingDeepLink` instead of being dropped, and `structure/reconcile`
 * re-applies it once the view has it: an Activity show re-reads the location
 * against the view from BEFORE the hide (the live query re-subscribes in an
 * effect), so a link to a position created meanwhile would otherwise be lost
 * for good. Whatever the link resolves replaces an older parked link.
 *
 * Concepts (P2-T8): a link that names concepts replaces the selection with
 * the ones the view KNOWS, none included (round 17: the learner's old chips
 * stayed, and the late landing joined them); only the unknown ones are
 * parked. `resume` is the reconcile re-apply of such a parked remainder,
 * whose ids JOIN the selection instead — `?concept=a,x` with `x` not synced
 * yet lands as `a`, and as `a,x` once `x` arrives, not as `x` alone (nor
 * does it drop a chip the learner picked meanwhile). Either way only what a
 * link adds to the selection opens (`applyConcepts`): the positions holding
 * the matches of the concepts it adds, even one the learner closed meanwhile
 * — a concept already selected opens nothing again, and one not synced yet
 * opens its matches when it lands (round 19: a mixed link over a chip ended
 * differently read stale or fresh). Its sheet opens (a technique's position
 * too), else its `#id` is navigated to, unless the state already shows it.
 */
export function applyLink(s: GraphUi, link: DeepLink, ctx: Ctx, resume = false): Step {
  // A link that names no concept leaves the selection alone.
  let step =
    normalizeConceptIds(link.conceptIds).length > 0
      ? applyConcepts(s, link.conceptIds, ctx, resume)
      : same(s);
  const sheet = link.sheet;
  const lands = targetKnown(link, ctx.view);
  if (lands && sheet !== null) {
    if (s.sheet === null || s.sheet.id !== sheet.id || s.sheet.kind !== sheet.kind) {
      step = andThen(step, (t) => navigateTo(t, sheet.id, 'force', ctx));
    }
  } else if (lands && link.hashId !== null && link.hashId !== s.selected) {
    const hashId = link.hashId;
    step = andThen(step, (t) => navigateTo(t, hashId, 'none', ctx));
  }
  const unresolved = unlandedPart(link, ctx.view);
  const applied = stripUrl(step);
  if (sameLink(applied.state.pendingDeepLink, unresolved)) return applied;
  return { state: { ...applied.state, pendingDeepLink: unresolved }, effects: applied.effects };
}

/**
 * The concepts a location read applies — a link's (when it names any), a
 * Back's or a Forward's concept layer: the selection replaced by the ones the
 * view knows (`resume`: the late ones joined to it), and the positions holding
 * the matches of those it adds opened (`expandConcepts`). The learner's own
 * change expands every match instead (`filters/concept`). Adversarial review
 * rounds 17 to 20: a Back expanded every match, a Back the hidden graph read
 * as a link only what it added.
 */
export function applyConcepts(s: GraphUi, ids: readonly string[], ctx: Ctx, resume = false): Step {
  const known = normalizeConceptIds(ids).filter((id) => ctx.view.concepts.some((c) => c.id === id));
  const conceptIds = resume ? normalizeConceptIds([...s.filters.conceptIds, ...known]) : known;
  if (sameConceptIds(conceptIds, s.filters.conceptIds)) return same(s);
  const added = known.filter((id) => !s.filters.conceptIds.includes(id));
  return expandConcepts({ ...s, filters: { ...s.filters, conceptIds } }, added, ctx);
}

/** Whether the view has a link's target: its sheet's, else its `#id`'s (none: nothing to wait for). */
function targetKnown(link: DeepLink, view: GraphView): boolean {
  const target = link.sheet?.id ?? link.hashId;
  return target === null || kindOf(target, view) !== null;
}

/**
 * What of `link` the view cannot land yet (spec §2.5): the concepts it does
 * not know, and the target (sheet, else `#id`) when it does not have it;
 * null when all of it lands. `applyLink` parks it, and so does a Back or
 * Forward for the location it lands on: the parked part is always what the
 * last location read asked for and could not land, so what an older one
 * asked for never lands after a Back (adversarial review round 10).
 */
export function unlandedPart(link: DeepLink, view: GraphView): DeepLink | null {
  const conceptIds = normalizeConceptIds(link.conceptIds).filter(
    (id) => !view.concepts.some((c) => c.id === id),
  );
  const lands = targetKnown(link, view);
  if (lands && conceptIds.length === 0) return null;
  return {
    hashId: lands ? null : link.hashId,
    conceptIds,
    sheet: lands ? null : link.sheet,
    // `?nav=` is applied by store/nav.ts on the spot. It stays with a parked
    // TARGET only: landing it later goes through `select()`, which closes
    // quick-nav, so store/nav.ts keeps the Tonight panel open through the
    // `structure/reconcile` that lands it.
    nav: lands ? null : link.nav,
  };
}

/**
 * What a parked link's landing writes (`structure/reconcile`, `layout/ready`):
 * what landed, against `before`, the state the address bar was written for —
 * nothing when that is unchanged or the step already writes it; a
 * `url(false)` when the landing closed a sheet, which pops the entry its
 * opening pushed as closing it would; else a rewrite, which never moves in
 * history. Adversarial review rounds 7 to 10: the bar kept the old `#<id>`,
 * a rewrite left a closed sheet's entry for a dead Back press, and writing
 * nothing while a part stayed parked brought both back. When the whole parked
 * link lands, the bar may still say that link rather than the state, so it is
 * written even with the state's URL unchanged (round 21: a Back during the
 * first layout left the learner's selection out of the bar).
 */
export function landingWrite(before: GraphUi, landed: Step): Step {
  const s = landed.state;
  if (landed.effects.some((fx) => fx.kind === 'url')) return landed;
  const linkLanded = before.pendingDeepLink !== null && s.pendingDeepLink === null;
  if (urlForState(s) === urlForState(before) && !linkLanded) return landed;
  const closed = before.sheet !== null && s.sheet === null;
  return { state: s, effects: [...landed.effects, closed ? url(false) : rewriteUrl] };
}

/** Stage 2 of an auto-arrange: apply the skeleton (the stations slide there), schedule the reopen. */
export function beginMove(s: GraphUi, run: ArrangeRun, result: SkeletonResult, ctx: Ctx): Step {
  const layout = layoutFromResult(result, ctx.view);
  // The new layout's own stretch: a reload of it draws the same (review 2026-12-17).
  const state: GraphUi = {
    ...s,
    layout,
    stretch: stretchOf({ ...s, layout }),
    arranging: { ...run, stage: 'move', result },
  };
  return {
    state,
    effects: [
      // Persisted HERE (the irreversible step), not at `reopen`: a cancel
      // during the move drops the reopen stage and must not lose the layout.
      // Pushed: the auto-arrange GESTURE is user-initiated, so its `auto` rows
      // travel and reset the other device's map (D4, SPEC §7).
      {
        kind: 'persistLayout',
        rows: rowsFor(layout, layout.keys(), isoOf(ctx)),
        remove: [],
        prune: [],
        push: true,
      },
      {
        kind: 'schedule',
        intent: run.intent,
        action: { type: 'arrange/stage', intent: run.intent, stage: 'reopen' },
        delayMs: ARRANGE_MS.move,
      },
    ],
  };
}

/** Fit target for a pane double-tap: the selection's cluster, else everything on screen. */
export function fitIds(s: GraphUi, view: GraphView): string[] {
  if (s.selected !== null) {
    const pos = positionOf(s.selected, view);
    return s.mounted.has(pos) ? clusterIds(pos, view) : [pos];
  }
  const ids = [...view.positionIds];
  for (const id of s.mounted) ids.push(...(view.nodes.get(id)?.children ?? []));
  return ids;
}

// ─── Selectors the helpers need (re-exported by graphStore.ts) ──────────────

/** The filters the dim channel uses: the concepts and the type, and what the search found. */
export function selectAppliedFilters(s: Pick<GraphUi, 'filters' | 'found'>): AppliedFilters {
  return { conceptIds: s.filters.conceptIds, type: s.filters.type, found: s.found };
}
