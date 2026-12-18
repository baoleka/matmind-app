> Repo copy of the judged Phase 2 spec (source: ~/.claude/plans/matmind-specs/phase2-learning-modes.md), copied verbatim by P2-T1.
> The owner decisions in design plan §10 (~/.claude/plans/i-want-to-substantially-tender-cray.md) WIN over this text wherever they differ (notably §10.6: no import cycle, helpers in store/helpers.ts; chainPick left store/tour.ts later, see the next note).
> Line references below predate Phase 1 T4–T8 and are stale — grep for the named selector, heading or call expression instead.
> **Module homes moved by the graph bundle cut (plan Item 2, 2026-09-28; SPEC §3 Graph and §13 Bundle are the live contract):** `chainPick` is in `store/chainPick.ts` and starts its tour through `modeSlice('tour')` (`store/registry.ts`), a no-op until the lazy `store/modeSlices.ts` has registered the tour, quiz, recall, lens and bloom slices (the store holds a pick-end tap until then); `nameOf` is in `store/helpers.ts`; `tourBranch`, `pickFinish`, `drillRoute` and `rehearseFrom` are in `learn/tourPlan.ts`; `SLICES` is gone: `store/slices.ts` `activeSlices()` lists the registered slices in the same order, and `graphStore.ts` rebuilds its chain when `registryVersion()` moves. Read §1.1, §2.4, §2.5, the B5 note, P2-T2 and OQ-6 below with these homes.
> **Redrawn as a metro map (UX redesign, 2026-12; SPEC §7 is the live contract):** the states, the grades, the tour, the quiz, recall mode and every write rule below still hold; what draws them changed. React Flow has no edges any more: `edges/*` is gone, and the lines, the routes and the path draws are `lines/LinesLayer.tsx`, still driven by `motion/pathDraw.ts`. `layout/fan.ts` and `layout/labels.ts` are `layout/strip.ts` (every name shown, whole). `PortalRing` is the "Leads to" chips of a position's card; `FocusHud`, `PreviewChip` and `QuizHud` are cards at the bottom of the map (`dock.ts`, `overlays/MapDock.tsx`, `learn/QuizCard.tsx`), where the recall card stands too; `HistoryTrail` is the row of chips under the toolbar (`overlays/ChipRow.tsx`); `EdgeTriggerLabel` is the "When …" in the selected technique's row; the ☰ menu is "Tools" (`MapTools.tsx`). A focus opens the focused position only, its step is one technique, and it moves to a station tapped outside it. The tests went with them: `graph-fan`, `graph-labels` and `graph-geometry` are `map-strip`, `map-drawn`, `map-lines` and `map-scene`. Read §3, §4.1–§4.4, §5, §7 and the task tables below with these homes.

# Phase 2 implementation spec — the graph as a learning instrument

Status: synthesized 2026-09-16 from the three judged designs. Base = **design-testability** (highest mean score 7.7: slice
reducer, sequence stamps, fake-runner harness, Phase 1 shapes untouched) with the **design-motion** drivers grafted
(cap-40 `fade`, MotionValue `pathDraw`, `::after` ripple, class-based recall mask, intent-epoch pacing, `glide` camera) and
the **design-learning** honesty grafts (`previewGrade`, honest tour logging, `sessionLine`, `enterMode`, `Quality` type,
optional calibration). Requirements are the `REQ-*` rows of `facts-learning-modes.md` (§2–§16) unless a row below says
otherwise; SRS semantics are `facts-srs-writes.md` verbatim. Paths are relative to `src/app/screens/graph/` unless noted.

Ground rules (non-negotiable):
1. **Extend Phase 1, never rewrite it.** `GraphUi.focus`, `chain: ChainUi`, `CHAIN_IDLE`, `PEEL_ORDER` semantics,
   `select/open/close`, `CameraGoal`, `schedule{intent}`, `recordRehearsal`, `camera/settled`, `structure/reconcile`
   keep their Phase 1 shapes. New state lives in new fields; `chain/step` stays as an alias. `graphStore.ts` is not moved.
2. **Grades only via `repo.recordReview(techniqueId, quality)`** (client `canAdvanceSrs` decides `advances`); the graph
   never gates, predicts or copies scheduling — it only *previews* (`previewGrade`, labelled) and *reports* (`reviewFeedback`).
   Rehearsals only via `repo.recordRehearsal('chain', durationS, techniqueId)`; the `RehearsalMode` enum is not extended.
3. Reducer stays pure (no DOM/timers/RF/Dexie); every async/timed return is stamped (`intent` for camera+ticks, `gradeSeq`
   for grades) and a stale return is `same(s)` (`Object.is`).
4. Motion: transform + opacity only, interruptible by retarget, exits faster than entries, cap 40 animated elements
   (else group crossfade), full reduced-motion matrix (§5.4). Drivers run inside `dispatch` before `notify()`.
5. Phase 2 starts **after Phase 1 T8** (flip) has landed; P2-T1 re-verifies every `CODE:` contract in
   `facts-phase1-contracts.md` against disk before touching anything (Sheet v2 `sheetVisibleHeight`, `--zoom`, `camera/settled` on null goal).
6. **Named prerequisite (P2-T1 owns it, before P2-T3):** the landed `src/app/ui/kit/Sheet.tsx`
   is UNCONTROLLED — `SheetHandle = { getSnap, getVisibleHeight }`, props `initialSnap`/`snaps`/
   `onSnapChange`, no `snap` prop and no `snapTo()` — while `graphStore.ts:117,188` model
   `sheet.detent` as drivable state with a `sheet/detent` action, and §3.8 / §1.2 require
   programmatic detent changes (TourCard peek↔half, "technique sheet at half on the Video tab").
   Without this, `sheet/detent` is write-only and the camera's occlusion math follows a detent
   the UI never reaches. P2-T1 therefore also owns `src/app/ui/kit/Sheet.tsx` (additive:
   `snap?: SheetSnap` — controlled, falling back to internal state when `undefined` — plus
   `snapTo(s: SheetSnap): void` on `SheetHandle`) and `tests/sheet.test.tsx` (+ cases; the
   `SHEET_DETENTS`/`sheetVisibleHeight` pins at :30-39 stay untouched). Do NOT remount the Sheet
   with a `key` per detent — it destroys drag state and replays the enter animation.

---

## 1. Module map

### 1.1 New files (exact exports)

| File | Exports |
|---|---|
| `learn/grades.ts` (pure) | **re-exports** `type Quality`, `isQuality`, `GradePreview` and `previewGrade` from `src/shared/srs.ts` (the canonical home — P2-T1 adds them there; never a second definition); `BINARY_QUALITY = { hit: 4, miss: 1 } as const`; `qualityFor(hit: boolean, override?: number): Quality` (override wins iff `isQuality(override)`); `previewGradeFor(srs: NodeSrsInfo \| null, q: Quality, nowIso: string): GradePreview` — the `NodeSrsInfo → PreviewSrs` camelCase→snake_case adapter, the ONLY graph-local grade logic; `outcomeText(o: GradeOutcome): string` (= `reviewFeedback(o.quality, o.advanced, o.nextReview)`); `sessionLine(outcomes: ReadonlyMap<string, GradeOutcome>): string`; `calibration(c, confidence, hit)`, `calibrationLine(c): string \| null`. Rule: `src/shared` and `src/app/ui` never import from `src/app/screens/**` |
| `learn/focus.ts` (pure) | `focusSet(view, id, degree: 1\|2): { nodes: ReadonlySet<string>; edges: ReadonlySet<string> }`; `previewRoute(view, fromId, toId): { kind:'ok'; steps: ChainStep[]; reverse: boolean } \| { kind:'adjacent'; edgeId: string } \| { kind:'none' }` |
| `learn/portal.ts` (pure) | `PORTAL`, `PortalTarget`, `portalTargets(view, positionId, within?)`, `portalLayout(centre, targets, layout)`, `separateAngles(deg, minSep, passes)`, `portalDelayMs(n, bulk, reduced)`, `selectPortalVisible(s, dimmed)` |
| `learn/wedges.ts` (pure) | `WEDGE`, `WedgeKind`, `WedgeTarget`, `WedgeUiInput`, `selectWedgeTargets(ui, view)`, `flowToScreen(p, t)`, `wedgeGeometry(c, free, margin)`, `stackWedges(items, minPx)`, `backToFocusVisible(rect, free)` |
| `learn/quiz.ts` (pure) | `QuizQuestion`, `planQuiz(view, nowIso, max = 10): QuizQuestion[]` |
| `learn/tour.ts` (pure) | `TOUR`, `tourAlternatives(view, step): string[]`, `tourBranch(view, steps, i, techId, target)`, `pickFinish(view, fromPos): string \| null`, `drawnEdges(startId, steps, index, phase): ReadonlySet<string>`, `routeEdges(startId, steps)` (= `chainHighlight`), `tourDurationS(nowMs, startedAtMs, pausedMs): number`, `nudgeDue(nowMs, startedAtMs, pausedMs, nudged): boolean` |
| `learn/ripple.ts` (pure) | `RIPPLE`, `rippleHops(view, from, maxHops = 4): string[][]`, `rippleSchedule(waves, reduced): { id; hop }[]` |
| `learn/bloom.ts` (pure) | `BLOOM`, `bloomCandidates(view, marks: { ids: ReadonlySet<string>; seeded: boolean }, blooms: ReadonlySet<string>): { ids: string[]; silent: string[] }` |
| `learn/dim.ts` (pure) | `DIM = { node: .15, edge: .10, alt: .5, ghost: .6 }`, `DimCtx`, `dimLevel(id, kind: 'position'\|'technique'\|'edge', d: DimCtx): number \| null` |
| `learn/gaps.ts` (pure) | `gapItems(view): { noOutgoing; noLeadsTo; neverReviewedAGame }` |
| `learn/tonight.ts` (pure) | `TonightModel`, `tonightModel(suggestion, areas, training, view)` |
| `learn/marksRepo.ts` (Dexie) | `MARKS_SEEDED_KEY = 'graph_marks_seeded'`, `loadMarks(): Promise<{ ids: Set<string>; seeded: boolean }>`, `putMarks(ids, seeded: boolean): Promise<void>` (idempotent `bulkPut` + `syncMeta` flag) |
| `store/helpers.ts` | every cycle-free module-private helper moved **verbatim** out of `graphStore.ts` (plan §10.6: `same, without, union, minus, keep, unique, lastOf, push5, bump, sameLink, url, haptic, toast, cameraFx, reveal, then, stripUrl, kindOf, positionOf, childCount, clusterIds, stepIds, isoOf, rowsFor, isBulk, open, close, select, sheetFor, expandForMatches, navigateTo, applyLink`) — imports NOTHING from `store/*` or `graphStore` (type-only imports excepted). `chainPick` does NOT live here: it moves to `store/tour.ts` because it calls `reduceTour` |
| `store/slices.ts` | `Slice`, `SLICES: readonly Slice[]` (order = interception priority: `[reduceTour, reduceQuiz, reduceRecall, reduceFocus, reduceNav, reduceLens, reduceBloom]`) |
| `store/focus.ts` `store/nav.ts` `store/recall.ts` `store/quiz.ts` `store/tour.ts` `store/lens.ts` `store/bloom.ts` | `reduceFocus`, `reduceNav`, `reduceRecall`, `reduceQuiz`, `reduceTour`, `reduceLens`, `reduceBloom` — each `(s, a, ctx, core) => Step \| null`; `store/enterMode.ts` exports `enterMode(s, mode: 'focus'\|'recall'\|'quiz'\|'tour'\|'arrange', ctx): GraphUi` |
| `motion/fade.ts` | `FADE = { nodesMs: 200, groupMs: 150, cap: 40 }`, `fadeMode(root: HTMLElement): 'nodes'\|'group'`, `runFade(root, mode, reduced): void` |
| `motion/pathDraw.ts` | `DRAW = { ms: 300, staggerMs: 150, outMs: 150 }`, `drawLength(a, ra, b, rb)`, `drawProgress(edgeId): MotionValue<number>` (lazy, initial 0), `runDraw(edgeIds, { reduced })`, `resetDraw(edgeIds, { reduced })`, `clearDraws()` |
| `motion/ripple.ts` | `runRipple(root, schedule: { id; hop }[], tone: 'hit'\|'miss'): void` (DOM class toggler; no registry — `querySelector('[data-id]')`) |
| `overlays/hoverStore.ts` | module store `{ hover: string \| null; hint: string \| null }`, `setHover(id)`, `setHint(id)`, `useHover()` (useSyncExternalStore) — hover never enters the reducer |
| `overlays/PortalRing.tsx` `overlays/Wedges.tsx` `overlays/FocusHud.tsx` `overlays/PreviewChip.tsx` `overlays/HistoryTrail.tsx` `overlays/HoverCard.tsx` `overlays/EdgeTriggerLabel.tsx` `overlays/LensLegend.tsx` `overlays/Blooms.tsx` | components (§5) |
| `learn/RecallCard.tsx` `learn/RecallHud.tsx` `learn/QuizHud.tsx` `learn/QuizSummary.tsx` `learn/TourCard.tsx` `learn/TourSummary.tsx` | components (§5) |
| `src/app/ui/kit/GradeRow.tsx` (+ ONE `/* kit: GradeRow */` block appended at the END of `src/app/ui/tokens.css` — the kit's only css home, see `.k-badge`/`.k-passwrap`; there is no `kit.css` and no inline module css) | `GradeRow({ onGrade(q: Quality), hint?(q): string \| null, suggested?: Quality \| null, disabled?: boolean, autoFocus?, ariaLabel?, keyboard? /* default TRUE, but every `screens/graph` call site passes `keyboard={false}` — the graph owns digits via `keyAction` (§5.6) */, enter? })`. Build the FINAL markup of phase3-learning-loop.md §3.2 G-1..G-8 now so Phase 3 only adds behaviour: `div.k-graderow[role=group][aria-label]` → `div.k-graderow__caps[aria-hidden]` (Forgot over 0–2, Recalled over 3–5) → `div.k-graderow__btns` with six `button.k-graderow__btn.k-graderow__btn--{fail\|fail\|fail\|hard\|good\|easy}[type=button][data-q]` (`span.k-graderow__num`, `span.k-graderow__label` = `GRADE_LABELS[q]`, optional `span.k-graderow__hint`) and `span.k-graderow__gap[aria-hidden]` after button 2; `min-height: 48px; min-width: 44px`; `Quality` imported from `src/shared/srs` (never from a screen module) |
| `graph-nav.css`, `graph-learn.css` | Phase 2 overlay / learning-surface rules (imported by their owning components); node/edge/dim/mask/ripple/fade rules go into `graph.css` `/* phase 2 */` block |
| `tests/helpers/graphHarness.ts` | `createHarness(view, init?, now?)`, `seedView()`, `withSrs(view, id, patch)` (§7.1) |

### 1.2 Extended files (additive edits only)

| File | Addition |
|---|---|
| `graphStore.ts` | Phase 1 `reduce` renamed `reduceCore` (exported); new `reduce` = slice composition (§2.5); **every module-private helper `graphStore.ts` currently defines moves verbatim to `store/helpers.ts` (plan §10.6) except `chainPick`, which moves to `store/tour.ts` (it calls `reduceTour` in §2.4 — keeping it in `helpers.ts` would recreate the cycle). Run `grep -n '^function \|^const .* = (' src/app/screens/graph/graphStore.ts` first: `same, without, union, minus, keep, unique, lastOf, push5, bump, sameLink, url, haptic, toast, cameraFx, reveal, then, stripUrl, kindOf, positionOf, childCount, clusterIds, stepIds, isoOf, rowsFor, isBulk, open, close, select, sheetFor, expandForMatches, navigateTo, applyLink` — `withId` DOES NOT EXIST. Landed arities the §2.6 tables must be read against: `open(s, ids, ctx)`, `close(s, ids, ctx)`, `select(s, id, sheet, goal, ctx)` (`graphStore.ts:445,464,480`). `then` must keep its `Object.is` no-op contract, which `tests/graph-store.test.ts` asserts after every table row.** `push5` dedupes (DEC-6); new types/fields/actions/effects (§2); `PEEL_ORDER` v2 + `peelLayers`; `chain/step` alias; `chainPick ok` → `tour/start`; `menu/pick` item union `+ 'focus'`; `CameraGoal + glide`; `GraphEffect.recordRehearsal` gains optional `techniqueId` |
| `motion/camera.ts` | `resolveGoal` branch `glide` (§4.1) |
| `motion/cluster.ts` | `export function totalIn(n: number): number` (already computed internally) |
| `graphLogic.ts` | `QuickNavMode \|= 'gaps' \| 'tonight'`; `QUICK_NAV_TABS` appends `{gaps,'Gaps'}`, `{tonight,'Tonight'}` (+ `QUICK_NAV_EMPTY` entries and the narrowed `quickNavItems`) — P2-T1; **`GraphFilterState.conceptId: string` → `conceptIds: readonly string[]` and `conceptMatchIds` returns the union — P2-T8 (§3.13)** |
| `FilterSheet.tsx` | **P2-T8 (§3.13)**: concept chips become multi-select toggles (`aria-pressed`, selected-first inside each layer group, "Clear concepts"); grouping, universals-pinned order and counts unchanged |
| `graphData.ts` | `NodeSrsInfo.repetitions: number` (additive, like `lastReview`) — **Phase 1 T5 may already have landed it (phase1-graph-core.md §10 T5); grep first and only add what is missing. `retrievability` returns 1 whenever `repetitions === 0`, so the whole opacity channel depends on it** |
| `src/app/db/dexie.ts` | `db.version(4).stores({ graph_marks: 'technique_id' })`; `MarkRow { technique_id: string; bloomed_at: IsoDateTime }`; `graph_marks: Table<MarkRow, string>` |
| `src/app/screens/today/todayHooks.ts` | `useFocusAreas(): FocusAreaModel[] \| undefined` (wraps `buildFocusAreas` on the Today live inputs) |
| `urlState.ts` | `?nav=tonight` parse/write (`DeepLink.nav: 'tonight' \| null`) — P2-T2; **`?concept=a,b` → `DeepLink.conceptIds: readonly string[]` — P2-T8 (§3.13)** |
| `keyboard.ts` | `keyAction(key: KeyInput, s: GraphUi, view: GraphView): GraphAction \| null` (additive; `keyboardTarget` untouched — §5.6) |
| `flowTypes.ts` | node/edge data flags (§3.0) |
| `useGraphModel.ts` | dim via `dimLevel`; mode flags (§3.0) |
| `effects.ts` | `recordReview`, `recordReviews`, `ripple`, `drawPath`, `fade`, `persistMarks`, `toastAction`; `recordRehearsal` passes `techniqueId ?? null`; deps `+ recordReview, recordRehearsal, marks: { put }, root: () => HTMLElement \| null` |
| `nodes/TechniqueNode.tsx` | `useLongPress` → `node/longPress`; masked label; `.is-ghost .is-alt .is-question .is-focus`; `::after` ripple ring host; hover events → `hoverStore` under `(hover:hover)` |
| `nodes/PositionNode.tsx` | `.is-here .is-focus .is-answer .is-hint`, `data-pick="ok\|bad"`; `::before/::after` ring hosts |
| `edges/TaperEdge.tsx` | when `data.chain`: `e-chain-draw` + `e-chain-particles` paths driven by `drawProgress(id)`; `data.routeHidden`, `data.preview`, `data.hiddenAnswer`; `<EdgeTriggerLabel>` when `data.trigger` |
| `overlays/OverlayLayer.tsx` | `<filter id="g-glow">` in `g-defs`; renders `<PortalRing/>`, `<Blooms/>` in the ViewportPortal slot |
| `GraphCanvas.tsx` | root classes `.is-recall .is-lens .is-focus-mode .is-tour .is-quiz .is-preview`; `onMoveEnd` non-null → `camera.resync(vp)` **then** `dispatch camera/settled(getState().intent)` (pacing re-arm after a user pan); writes `--g-free-bottom` on `.g-stage` from `sheetVisibleHeight(snap, h)` (0 on desktop / no sheet) |
| `LongPressMenu.tsx` | 3 items **Focus / Arrange / Open notes** (follow-up B5: 4 items, **Rehearse from here** second) |
| `GraphToolbar.tsx` | overflow gains **Recall mode**, **Fill in the map**, **Mastery lens** (toggle state shown) |
| `QuickNav.tsx` | props `+ tab, onTab, gaps, tonight, onFocus(id), onTour(startId, targetId)`; 8 tabs scroll-snap |
| `GraphScreen.tsx` | mounts overlays/HUDs/cards; effects: `visibilitychange` + Activity hide/show → `tour/pause\|resume 'hidden'`; marks live query + backfill; bloom detection; key wiring; sheet-open-while-tour → `tour/pause 'video'`; `?nav=` |
| `smokeHook.ts` | `+ focus, recall: { on, revealed }, tour: { index, phase } \| null, quiz: { index } \| null, lens, marks(): Promise<string[]>` |
| `scripts/smoke.mjs`, `docs/SPEC.md` §4/§7, `docs/graph-v2-checklist.md`, `README.md` | §7.3, §8 |
| Deleted | `ChainPlayerOverlay.tsx` (replaced by `learn/TourCard.tsx`) and its `.g-pp-*` CSS |

---

## 2. State, actions, effects, reducer

### 2.1 `GraphUi` additions (Phase 1 fields unchanged)

```ts
export interface PathPreview { from: string; to: string; steps: ChainStep[]; reverse: boolean; adjacentEdge: string | null }
export interface GradeOutcome { quality: Quality; advanced: boolean; nextReview: string | null }
export type Confidence = 'sure' | 'unsure' | null;
export type RecallPending =
  | { id: string; phase: 'ask'; confidence: Confidence }
  | { id: string; phase: 'shown'; confidence: Confidence }
  | { id: string; phase: 'grading'; confidence: Confidence; seq: number; quality: Quality };
export interface RecallUi {
  on: boolean; revealed: ReadonlySet<string>; pending: RecallPending | null;
  outcomes: ReadonlyMap<string, GradeOutcome>;            // insertion order = grading order
  lastOutcome: string | null;                             // outcomeText of the most recent write (HUD sub-line)
  calib: { sureHit: number; sureMiss: number; unsureHit: number; unsureMiss: number };
  lookupToasted: boolean;
}
export const RECALL_IDLE: RecallUi = { on:false, revealed:new Set(), pending:null, outcomes:new Map(), lastOutcome:null, calib:{sureHit:0,sureMiss:0,unsureHit:0,unsureMiss:0}, lookupToasted:false };
export interface QuizQuestion { tech: string; pos: string; answer: string }
export interface QuizUi { questions: QuizQuestion[]; index: number; picked: string | null; results: { tech: string; picked: string; correct: boolean; seq: number }[]; startedAtMs: number; done: boolean }
export interface TourUi {                                  // present ⇔ chain.mode === 'playing' (chain keeps startId/steps/index/startedAtMs)
  phase: 'ask' | 'shown';
  pacing: { auto: boolean; seconds: number };             // seconds ∈ [2,10], default 4
  paused: ReadonlySet<'video' | 'hidden' | 'summary'>;    // any member ⇒ ticks are not armed
  pausedAtMs: number | null; pausedMs: number;             // honest duration (L5)
  loop: boolean; loops: number;
  marks: ReadonlyMap<string, 'hit' | 'miss'>;
  revealedIdx: ReadonlySet<number>;                        // revealedSteps = revealedIdx.size
  nudged: boolean;
  origin: 'pick' | 'preview' | 'tonight'; target: string; truncated: boolean;
  summary: boolean;
  grading: { seq: number; done: number; total: number; advanced: number; failed: number } | null;
}
export interface GraphUi { /* Phase 1 … */
  pathPreview: PathPreview | null;      // INITIAL null
  recall: RecallUi;                     // INITIAL RECALL_IDLE
  quiz: QuizUi | null;                  // INITIAL null
  tour: TourUi | null;                  // INITIAL null
  lens: boolean;                        // INITIAL false
  blooms: ReadonlySet<string>;          // INITIAL ∅
  quickNavTab: QuickNavMode;            // INITIAL 'due' (DEC-20)
  gradeSeq: number;                     // INITIAL 0; bumps per recordReview(s) effect
}
```
Invariants (tested): `tour !== null ⇔ chain.mode === 'playing'`; `recall.pending !== null ⇒ recall.on`; `quiz !== null ⇒ focus === null && pathPreview === null && tour === null && !recall.on`; `tour !== null ⇒ focus === null && pathPreview === null && quiz === null`; `menu/pick` union = `'focus' | 'arrange' | 'notes'`.

### 2.2 `GraphAction` additions

```ts
| { type:'focus/set'; id: string; degree?: 1|2 } | { type:'focus/degree'; degree: 1|2 } | { type:'focus/back' }
| { type:'preview/set'; id: string } | { type:'preview/clear' } | { type:'preview/play' }
| { type:'portal/go'; id: string } | { type:'trail/pick'; id: string } | { type:'wedge/go'; id: string }
| { type:'recall/toggle'; on?: boolean } | { type:'recall/prompt'; id: string } | { type:'recall/confidence'; value: Confidence }
| { type:'recall/reveal' } | { type:'recall/grade'; hit: boolean; quality?: number } | { type:'recall/skip' }
| { type:'review/recorded'; seq: number; id: string; ok: true; quality: Quality; advanced: boolean; nextReview: string|null }
| { type:'review/recorded'; seq: number; id: string; ok: false }
| { type:'reviews/recorded'; seq: number; done: number; total: number; advanced: number; failed: number; lastId: string; lastOk: boolean }
| { type:'quiz/start' } | { type:'quiz/pick'; positionId: string } | { type:'quiz/next' } | { type:'quiz/exit' }
| { type:'tour/start'; startId: string; targetId: string; origin: TourUi['origin']; steps?: ChainStep[] }
| { type:'tour/reveal' } | { type:'tour/next' } | { type:'tour/prev' } | { type:'tour/branch'; techId: string }
| { type:'tour/pacing'; auto?: boolean; seconds?: number } | { type:'tour/loop'; on: boolean } | { type:'tour/mark'; hit: boolean; index?: number }
| { type:'tour/tick'; intent: number } | { type:'tour/pause'; by: 'video'|'hidden'|'summary' } | { type:'tour/resume'; by: 'video'|'hidden'|'summary' }
| { type:'tour/finish' } | { type:'tour/exit'; log?: boolean } | { type:'tour/gradeMarked' } | { type:'tour/closeSummary' }
| { type:'rehearsal/logLate'; durationS: number; techniqueId: string|null }     // stateless: same(s) + recordRehearsal
| { type:'lens/toggle' } | { type:'bloom/detected'; ids: string[]; silent: string[] } | { type:'bloom/settled'; id: string }
| { type:'quickNav/tab'; tab: QuickNavMode }
// kept: { type:'chain/step'; delta: 1|-1 }  → alias (§2.4)
```

### 2.3 `GraphEffect` additions

```ts
| { kind:'recordReview'; seq: number; techniqueId: string; quality: Quality }                    // → review/recorded
| { kind:'recordReviews'; seq: number; items: { techniqueId: string; quality: Quality }[] }      // sequential → reviews/recorded after each
| { kind:'recordRehearsal'; durationS: number; techniqueId?: string | null }                    // Phase 1 row, optional field added
| { kind:'ripple'; waves: string[][]; tone: 'hit'|'miss'; delayMs?: number }                     // runner: rippleSchedule(waves, reduced) → runRipple
| { kind:'drawPath'; edgeIds: string[]; mode: 'in'|'reset' }                                   // runner: runDraw / resetDraw
| { kind:'fade' }                                                                              // runner: runFade(root, fadeMode(root), reduced) BEFORE notify()
| { kind:'persistMarks'; ids: string[]; seeded: boolean }                                      // marksRepo.putMarks
| { kind:'toastAction'; message: string; label: string; action: GraphAction; ms: number }      // toast(message, { actionLabel, onAction: () => dispatch(action), duration: ms })
```
`CameraGoal += { kind:'glide'; id: string; rect: 'node'|'cluster' }` (§4.1). `Ctx` unchanged (`{ view, nowMs }`); slices derive `nowIso = new Date(ctx.nowMs).toISOString()`.

### 2.4 Peel order and aliases

```ts
export const PEEL_ORDER = ['menu','quickNav','recallCard','pathPreview','sheet','tourSummary','focus','search','selection','expansion','chain','quiz','recall','lens','arrange'] as const;
export type Layer = (typeof PEEL_ORDER)[number];
export function peelLayers(s: GraphUi): readonly Layer[];   // tour → ['menu','quickNav','sheet','tourSummary','chain']; quiz → ['menu','quickNav','quiz']; else PEEL_ORDER
export function peel(s: GraphUi, layers = peelLayers(s)): GraphAction | null;
```
Layer → action: `recallCard → recall/skip` (when `recall.pending`), `pathPreview → preview/clear`, `tourSummary → tour/closeSummary` (when `tour?.summary`), `chain → tour/exit` when `tour !== null` else Phase 1 `chain/toggle` (pick phases), `quiz → quiz/exit`, `recall → recall/toggle {on:false}`, `lens → lens/toggle`; Phase 1 layers unchanged. `pane/tap` uses `peel(s, ['menu','quickNav','recallCard','pathPreview','sheet','focus','selection'])` and is `same(s)` during tour/quiz.
Alias: `chain/step { delta }` → `+1`: `tour.phase==='ask' ? tour/reveal : tour/next`; `-1`: `tour/prev`; `same(s)` when `tour === null`. `chainPick ok` (Phase 1 §2.4) now returns `reduceTour(s, { type:'tour/start', startId, targetId: id, origin:'pick', steps }, ctx, reduceCore)`.

### 2.5 Reducer composition (`graphStore.ts`)

```ts
export type Slice = (s: GraphUi, a: GraphAction, ctx: Ctx, core: (s: GraphUi, a: GraphAction, ctx: Ctx) => Step) => Step | null;  // null = not mine
export function reduce(s, a, ctx): Step { for (const f of SLICES) { const r = f(s, a, ctx, reduceCore); if (r !== null) return r; } return reduceCore(s, a, ctx); }
```
`SLICES` (in `store/slices.ts`) = `[reduceTour, reduceQuiz, reduceRecall, reduceFocus, reduceNav, reduceLens, reduceBloom]`: a tour owns `node/tap` before recall, recall before focus, focus before core. A slice that needs Phase 1 semantics calls `core` (passed in — slices never import `reduceCore`). There is **no runtime cycle** (plan §10.6, OQ-6 resolved): the helpers live in `store/helpers.ts`, which imports nothing from `store/*` or `graphStore`; slices import helpers from there, types from `graphStore` (type-only imports erase at runtime), and Phase 1 semantics through the injected `core`. `tests/graph-store-slices.test.ts` enforces it: **no `store/*.ts` module reads a `graphStore` runtime binding at module top level, and `store/helpers.ts` has no `store/*`/`graphStore` value import** (the test imports each slice module first, then `graphStore`, and reduces a no-op).
`enterMode(s, mode, ctx)` (DEC-2 matrix, one tested place): `focus` → `pathPreview=null`; `recall` → `quiz=null`; `quiz` → `focus=null, pathPreview=null, tour=null, chain=CHAIN_IDLE, recall=RECALL_IDLE, sheet=null, quickNav=false, menu=null`; `tour` → `focus=null, pathPreview=null, quiz=null, recall.pending=null, sheet=null, quickNav=false, menu=null` (recall stays on; **follow-up A4:** also `selected=null` when it is the card still asking — a masked id the URL would otherwise name); `arrange` (called by core `arrange/auto` via focus slice interception) → `focus=null, pathPreview=null`.

### 2.6 Transition table (new/changed rows; `B` = `bump` = `intent+1`; `Fset = focusSet(view, focus.id, focus.degree)`; `nowIso` derived)

#### Focus (`store/focus.ts`, REQ-focus-1..13)
| Action | Guard | State | Effects |
|---|---|---|---|
| `menu/pick focus` | `menu` | `menu=null` → as `focus/set {id: menu.id, degree:1}` | as focus/set |
| `focus/set` | id ∈ nodes ∪ positionIds; `tour \|\| quiz` → `same` + toast `'Finish the rehearsal first'` / `'Finish the quiz first'` | `enterMode('focus')`; `focus={id, degree: a.degree ?? s.focus?.degree ?? 1}`; `history=push5`; `open(positions ∈ Fset.nodes)`; B | `fade`, cluster in…, `camera fit([...Fset.nodes])`, haptic tick |
| `focus/degree` | `focus && degree !== focus.degree` | `focus.degree=d`; open new positions; B | `fade`, cluster, camera fit |
| `focus/back` | `focus` | B | `camera glide(focus.id,'node')` |
| `focus/clear` | `focus` | `focus=null`, `pathPreview=null` (positions stay open, no camera) | `fade` |
| `node/tap id` / `navigate id` / `trail/pick id` | `focus && !arrange && !tour && !quiz && id ∉ Fset.nodes && !(recall.on && kind==='option' && !revealed.has(id))` | `r = focus/set {id}` (re-centre, DEC-3) then `core(r.state, a)`; effects concatenated | union |
| `node/longPress id` (technique) | `!arrange && !tour && !quiz` | `focus===null` → as `focus/set {id,1}`; `focus && id!==focus.id` → as `preview/set {id}`; else `same` | — |
| `node/longPress id` (position, `focus`) | `!arrange && id !== focus.id` | as `preview/set {id}` (menu skipped while focused); `id===focus.id` → core (menu) | — |
| `pane/doubleTap` | `focus` | B | `camera fit([...Fset.nodes])` (else core) |
| `preview/set` | `focus && id !== focus.id` | `r=previewRoute(view, focus.id, id)`; `none` → `same` + toast `'No route between A and B'` + haptic warn; `adjacent` → `pathPreview={from,to,steps:[],reverse:false,adjacentEdge}`; `ok` → `pathPreview={from,to,steps,reverse,adjacentEdge:null}`, `open(route positions)`; B | `fade`, cluster, `camera fit(routeIds ∪ {from,to})`, haptic tick |
| `preview/clear` | `pathPreview` | `pathPreview=null` | `fade`, `drawPath(previewEdges,'reset')` |
| `preview/play` | `pathPreview && steps.length>0` | `a=positionOf(from), b=positionOf(to)` → as `tour/start { startId: reverse?b:a, targetId: reverse?a:b, origin:'preview', steps }` | as tour/start |
| `arrange/auto`, `structure/reconcile` | — | slice runs `enterMode('arrange')` / prunes `pathPreview` when `from/to` dead, then `core` | union |

#### Nav (`store/nav.ts`)
| Action | Guard | State | Effects |
|---|---|---|---|
| `portal/go id` | `selected && expanded.has(selected) && !tour && !quiz && !arrange` | `open([id])` if collapsed; `select(id, null, {kind:'glide', id, rect:'cluster'})` (source stays expanded) | cluster in, url, haptic tick, rememberHome, camera glide |
| `trail/pick id` | `history.includes(id)` | `core({type:'navigate', id})` (push5 dedupes to front) | as navigate |
| `wedge/go id` | — | B (no selection change) | `camera glide(id,'node')`, haptic tick |
| `quickNav/tab` | `tab !== quickNavTab` | `quickNavTab=tab` | — |
| `deeplink` / `popstate` with `link.nav==='tonight'` | — | **`core` FIRST**, then apply `quickNav=true, quickNavTab='tonight'` to the RESULTING state (the landed `select()` at `graphStore.ts:480-492` sets `quickNav: false` unconditionally, and core routes `#id`/`?t=`/`?p=` links through `applyLink → navigateTo/select`, so applying the nav fields before core closes the panel it just opened). Effects unchanged (the `url` push flag is core's). | union |
| `structure/reconcile` landing a parked `?nav=tonight#<id>` (follow-up A7) | `pendingDeepLink.nav==='tonight'` (`applyLink` parks `nav` with an unresolved TARGET only) and Tonight still shown | `core` FIRST, then the nav flags when the target landed (the parked link no longer carries `nav`); a panel the learner closed meanwhile stays closed | union |

#### Recall (`store/recall.ts`, REQ-recall-1..16)
| Action | Guard | State | Effects |
|---|---|---|---|
| `recall/toggle` (on) | `!recall.on && !quiz`; `a.on !== false` | `enterMode('recall')`; `recall={...RECALL_IDLE, on:true, revealed: sheet?.kind==='technique' ? {sheet.id} : ∅}`; `filters.search=''`, `appliedSearch=''` | toast `'Recall: names hidden — tap a node to test yourself'` |
| `recall/toggle` (off) | `recall.on` | `recall=RECALL_IDLE` | `fade` (group), toast `sessionLine(outcomes)` + `calibrationLine` when `outcomes.size>0` |
| `quiz/start` over recall (follow-up A2, plan §10.3) | `recall.on` | `enterMode('quiz')` ends it | the same session toast (`sessionEndFx`) |
| `node/tap id` (hidden technique) | `recall.on && !tour && !quiz && kind==='option' && !revealed.has(id) && pending?.id !== id` | → `recall/prompt id` | |
| `recall/prompt id` | hidden technique | `open([parent])`; `pending={id,'ask',null}`, `selected=id`, `sheet=null`, `menu=null`, `history=push5`; B | cluster, `camera reveal(id,'node')`, haptic tick, url |
| `node/tap id` | `pending?.id===id && phase==='ask'` | → `recall/reveal` | |
| `recall/confidence v` | `pending?.phase==='ask'` | `pending.confidence=v` | — |
| `recall/reveal` | `pending?.phase==='ask'` | `phase='shown'`, `revealed+=id` | haptic tick |
| `recall/grade {hit, quality?}` | `pending?.phase==='shown'` | `q=qualityFor(hit, quality)`; `seq=gradeSeq+1`; `pending={...,phase:'grading',seq,quality:q}`; `gradeSeq=seq`; `calib=calibration(calib, confidence, q>=3)` | `recordReview{seq, techniqueId:id, quality:q}`, haptic tick **only if `q>=3` AND `a.quality === undefined`** — a GradeRow grade always carries `quality` and the row itself fired `haptic('confirm')`; one haptic owner per grade (§6, phase3 D5) |
| `review/recorded ok` | `pending?.phase==='grading' && pending.seq===a.seq` | `pending=null`; `outcomes.set(id,{quality,advanced,nextReview})`; `lastOutcome=outcomeText(...)` | `ripple{waves: rippleHops(view,id), tone: quality>=3?'hit':'miss'}` |
| `review/recorded !ok` | same guard | `pending={...,phase:'shown'}` (retry) | toast `'Could not save the grade'` (error) |
| `review/recorded` stale | seq mismatch (and not owned by quiz) | `same(s)` | — |
| `recall/skip` / peel `recallCard` | `pending` | `revealed+=id`, `pending=null` | — |
| `navigate id` (hidden technique) | `recall.on && !revealed.has(id)` | `revealed+=id`; `lookupToasted=true`; then `core` | toast `'Revealed without grading'` once per session |
| any other action whose result opens a technique sheet on a hidden name (deep link `#id` / `?t=`, a parked link landing on `structure/reconcile`, a trail chip — follow-up A3) | `recall.on` | as the `navigate` row, applied to the result; an `ask` card on that same id is dropped | same toast rule |
| `filters/search` / `filters/searchApplied` | `recall.on` | `same(s)` (REQ-recall-11) | — |
No client gate on `advances` (REQ-recall-16). Every recorded outcome is shown inline (HUD `sessionLine` + `lastOutcome`); there is **no toast per tap**.

#### Quiz (`store/quiz.ts`, REQ-quiz-1..12)
| Action | Guard | State | Effects |
|---|---|---|---|
| `quiz/start` | `!arrange`; `qs=planQuiz(view, nowIso, 10)`; empty → `same` + toast `'Nothing to quiz yet — add leads-to links'` | `enterMode('quiz')`; `quiz={questions:qs,index:0,picked:null,results:[],startedAtMs:nowMs,done:false}`; `open([qs[0].pos])`; B | `fade`, cluster, `camera reveal(qs[0].tech,'node')` |
| `node/tap id` | `quiz && !done && picked===null && id ∈ positionIds` | → `quiz/pick id` | |
| `node/tap` (other) / `pane/tap` / `node/longPress` | `quiz` | `same(s)` | — |
| `quiz/pick p` | `picked===null` | `correct = p===q.answer`; `seq=gradeSeq+1`; `picked=p`; `results+={tech,picked,correct,seq}`; `gradeSeq=seq` | `recordReview{seq, techniqueId:q.tech, quality: correct?4:1}`, `drawPath([le_<q.tech>__<q.answer>],'in')`, haptic success iff correct (the ripple waits for `review/recorded`, plan §10.8 — follow-up A5) |
| `review/recorded` (`results.some(r=>r.seq===a.seq)`) | — | `!ok` → toast `'Could not save the grade'` (error); ok → `same(s)` | ok && correct → `ripple{waves: rippleHops(view, tech), tone:'hit'}` (follow-up A5) |
| `quiz/next` | `picked!==null` | last → `done=true`; else `index+1`, `picked=null`, `open([next.pos])`; B | `drawPath([prev le],'reset')`, cluster, `camera reveal(next.tech,'node')` |
| `quiz/exit` / peel | `quiz` | `quiz=null` | `fade`, `drawPath(all quiz le,'reset')`, toast `'Quiz ended — N answered'` when N>0 |
| `structure/reconcile` | `q.tech`/`q.answer` dead | `quiz=null` then `core` | toast `'Graph changed — quiz ended'` |

#### Tour (`store/tour.ts`, REQ-tour-1..21; helpers `learn/tour.ts`)
| Action | Guard | State | Effects |
|---|---|---|---|
| `tour/start` | `!arrange`; `steps = a.steps ?? buildChainRoute(startId, targetId, …)`; `no-route`/`adjacent` → `same` + toast (`'No route'` / `'Adjacent positions'`) | `enterMode('tour')`; `chain={mode:'playing', startId, steps, index:0, startedAtMs:nowMs}`; `tour={phase:'ask', pacing:{auto:false,seconds:4}, paused:∅, pausedAtMs:null, pausedMs:0, loop:false, loops:0, marks:∅, revealedIdx:∅, nudged:false, origin, target:targetId, truncated:false, summary:false, grading:null}`; `open(route positions)`; B | `fade`, cluster in, `drawPath(routeEdges,'reset')`, `camera fit([pos0,tech0,next0])`, toast `'What comes next? Reveal when ready'` (origin ≠ 'pick' only) |
| `tour/reveal` | `tour && phase==='ask' && !summary` | `phase='shown'`; `revealedIdx+=index`; B; nudge check | `drawPath([pe_i, le_i],'in')`, `camera fit([pos,tech,next])`, haptic tick; `nudgeDue(...)` → `nudged=true` + `toastAction('10 minutes — good session. Finish?','Finish',{type:'tour/finish'},6000)` |
| `tour/next` | `phase==='shown'` | last && !loop → **complete** (= `tour/finish`); last && loop → `index=0, phase='ask', loops+1`; else `index+1, phase='ask'`; B; nudge check | loop wrap: `drawPath(routeEdges,'reset')`; step: `camera fit(step ids)` |
| `tour/prev` | `index>0` | `index−1`, `phase='shown'`; B | camera fit (drawn edges untouched — Prev never resets) |
| `tour/branch techId` | `tour && techId ∈ tourAlternatives(view, steps[index])` | `{steps,truncated}=tourBranch(...)`; `chain.steps=steps`; `phase='shown'`; `revealedIdx+=index`; `truncated`; `open(new positions)`; B | `drawPath(edges of old steps ≥ i,'reset')`, `drawPath([pe_i, le_i],'in')`, cluster, camera fit, toast `'Branched: <name>'` |
| `tour/pacing` | `tour` | `pacing={auto: a.auto ?? auto, seconds: clamp(a.seconds ?? seconds, 2, 10)}`; B | `armPacing(next)` |
| `camera/settled` | `a.intent===s.intent && tour?.pacing.auto && paused.size===0 && !summary` | — (no state) | `schedule({type:'tour/tick', intent:s.intent}, seconds·1000, s.intent)` ← countdown starts when the step is on screen |
| `tour/tick` | `a.intent===s.intent && tour && auto && paused.size===0 && !summary` | `phase==='ask'` → as `tour/reveal`; else as `tour/next` | as those (each emits a camera → settled → next tick) |
| `tour/pause by` | `tour && !paused.has(by)` | `paused+=by`; `pausedAtMs ??= nowMs`; B (kills pending ticks) | — |
| `tour/resume by` | `tour && paused.has(by)` | `paused−=by`; if `paused.size===0`: `pausedMs += nowMs−pausedAtMs`, `pausedAtMs=null`; B | `armPacing(next)` |
| `sheet/*` while tour | technique sheet opens → `tour/pause 'video'` first; `sheet/close` → `tour/resume 'video'` after core | union |
| `node/tap id` | `tour`: `id ∈ alternatives` → `tour/branch`; `id===steps[index].tech && phase==='ask'` → `tour/reveal`; else `same(s)` | | |
| `tour/mark {hit, index?}` | `index===undefined ? phase==='shown' : summary && index ∈ revealedIdx` | `marks.set(steps[index ?? chain.index].tech, hit?'hit':'miss')` | — |
| `tour/finish` / complete | `tour && !summary` | `revealedIdx.size===0` → `tour=null, chain=CHAIN_IDLE`, B, toast `'Nothing revealed — not logged'` + `fade` + `drawPath reset`. Else `summary=true`, `paused+='summary'`, `pausedAtMs ??= nowMs`; B | `recordRehearsal{ durationS: tourDurationS(nowMs, startedAtMs, pausedMs), techniqueId: origin==='tonight' ? steps[0].tech : null }`, haptic success |
| `tour/gradeMarked` | `summary && marks.size>0 && grading===null` | `seq=gradeSeq+1`; `grading={seq,done:0,total:marks.size,advanced:0,failed:0}`; `gradeSeq=seq` | `recordReviews{seq, items: [...marks] in step order → qualityFor(hit)}` |
| `reviews/recorded` | `grading?.seq===a.seq` | `grading={...a}`; `done===total` → toast `'Graded N — M advanced'` (+ `' · F failed'`) | per event with `lastOk`: `ripple{waves: rippleHops(view,lastId), tone, delayMs: k·120}` for the first 5 only |
| `tour/closeSummary` | `summary` | `tour=null`, `chain=CHAIN_IDLE` (last position stays selected); B | `fade`, `drawPath(routeEdges,'reset')` |
| `tour/exit {log}` / peel `chain` | `tour && !summary` | `log===true` → as `tour/finish`. Else `d=tourDurationS(...)`, `t=techniqueId as above`; `tour=null`, `chain=CHAIN_IDLE`; B | `fade`, `drawPath reset`; `revealedIdx.size < 2` → toast `'Chain cancelled'`; `≥ 2` → `toastAction('Rehearsal not logged','Log anyway',{type:'rehearsal/logLate', durationS:d, techniqueId:t},4000)` |
| a running tour ended by another mode (`quiz/start` → `enterMode('quiz')`, `arrange/auto` → core ends the chain, a `tour/start` over it) — follow-up A1 | `tour && !summary` (a summary only resets its route) | as the other mode leaves it | the same `drawPath reset` + `'Chain cancelled'` / "Log anyway" rule as `tour/exit` (one `fade`); never silent |
| `rehearsal/logLate` | `Number.isFinite(durationS) && durationS>=1` | `same(s)` | `recordRehearsal{durationS, techniqueId}`, haptic success |
| `structure/reconcile` | `tour` | `tour=null` then `core` (Phase 1 ends the chain with its toast) | union |
`armPacing(next)`: when `next.tour?.pacing.auto && next.tour.paused.size===0 && !next.tour.summary` → `schedule({type:'tour/tick', intent: next.intent}, seconds·1000, next.intent)`. Because every manual reveal/next/prev/branch/pause bumps `intent`, the old tick is dropped by the guard — no timer registry, no cancel effect. Nudge check = `nudgeDue(nowMs, startedAtMs, pausedMs, nudged)` = `!nudged && nowMs − startedAtMs − pausedMs ≥ 600 000`.

#### Lens + bloom (`store/lens.ts`, `store/bloom.ts`)
| Action | Guard | State | Effects |
|---|---|---|---|
| `lens/toggle` | — | `lens=!lens` | `fade` (group) |
| `bloom/detected {ids, silent}` | `ids.length + silent.length > 0` (ids ∌ blooms) | `blooms ∪= ids` | `persistMarks{ids:[...ids,...silent], seeded:true}` (before any animation), haptic success iff `ids.length>0` |
| `bloom/settled id` | `blooms.has(id)` | `blooms −= id` | — |
| `structure/reconcile` | — | `blooms ∩ alive`, `history ∩ alive` then `core` | — |

---

## 3. Modes — requirements and UI

Requirement rows are `facts-learning-modes.md` §2–§16 (REQ-focus/preview/portal/wedge/trail/recall/quiz/tour/lens/bloom/ripple/gaps/tonight/hover/edgelabel/menu/overflow/smoke). This section records **where this spec deviates or decides**, and the UI contract of each surface. Concept multi-select (§13 of the fact sheet) **is in scope and owned by P2-T8** (owner decision O2, settling plan §4.6 + Phase 1 item 7 + OQ-11 in one place) — see §3.13 and §8.

### 3.0 Model flags (single writer `useGraphModel.ts`, `flowTypes.ts`)
`TechniqueNodeData += { masked: boolean; ghost: boolean; alt: boolean; question: boolean; focus: boolean; dim: number | null }`;
`PositionNodeData += { here: boolean; focus: boolean; answer: boolean; pick: 'ok'|'bad'|null; dim: number | null }`;
`EdgeData += { drawn: boolean; routeHidden: boolean; preview: boolean; hiddenAnswer: boolean; trigger: string | null; dim: number | null }`.
```
dimCtx = { filter: dimIds, focus: focus ? focusSet(...) : null, previewNodes/Edges, route: tour ? { nodes, edges, alts } : null, quiz: quiz ? { tech } : null }
node.dim  = dimLevel(id, kind, dimCtx)            // null = full; .15 filter/focus/tour; .5 alt; quiz: techniques ≠ q.tech .15
masked    = recall.on && kind==='option' && !revealed.has(id) || (tour && id===steps[i].tech && phase==='ask')
ghost     = tour && id===steps[i].tech && phase==='ask';  alt = tour && alternatives(i).has(id);  question = quiz && id===q.tech
here      = tour && id===steps[i].pos;  answer = quiz && picked!==null && !correct && id===q.answer;  pick = quiz && picked===id ? (correct?'ok':'bad') : null
edge.chain = routeEdges.has(e) || previewEdges.has(e);  drawn = drawnEdges(...).has(e) || previewEdges.has(e);  routeHidden = chain && !drawn
preview   = previewEdges.has(e);  hiddenAnswer = quiz && picked===null && (e===le_<q.tech>__<q.answer> || (e is me_ && e.source===q.pos));  trigger = tier==='detail' && selected===tech && e===le_<tech>__* ? trigger : null
```
Root classes on `.react-flow` (GraphCanvas): `.is-recall .is-lens .is-focus-mode .is-tour .is-quiz .is-preview`
(`.is-tour` ⇔ `tour !== null`, `.is-preview` ⇔ `pathPreview !== null` — the pair is "a route is on screen",
which §5.2's accent-ownership rule keys on).

### 3.1 Focus mode (REQ-focus-*) — UI
`FocusHud` `<Panel position="bottom-left">`: `SegmentedControl` **1 | 2** (48 px) + × "Exit focus"; `bottom: calc(var(--g-free-bottom) + 16px)`. Focus node `.is-focus` static ring. Deviations: none. **Follow-up B2:** the HUD sits inside the camera's free rect, so the camera (only) takes its 74 px off the free rect's bottom while focus is on (`motion/camera.ts` `hudReserve` → `freeRect({ hud })`); likewise the top-centre HUD row (52 px while the quiz HUD, recall HUD or lens legend shows) and the preview chip's 52 px above the route (§3.2). `--g-free-bottom` and the wedge layer keep the plain rect. Position long-press **while focused** on another node = path preview (REQ-preview-1) instead of the menu; on the focus node itself = menu (Phase 1).

### 3.2 Path preview (REQ-preview-*) — UI
`PreviewChip` `<NodeToolbar nodeId={to} position="top" offset={12} isVisible>`: "**N steps** · Play ▶" / "(reverse)" / "Adjacent — no technique between"; `nopan nodrag`. **Follow-up B2:** the preview fit reserves the chip's 12 + 40 px at the top of the free rect, so a route whose end is its topmost node keeps the chip on screen. Route edges `preview` = drawn static (`drawProgress` set to 1 with no animation; particles hidden).

### 3.3 Bring & Go portal ring (REQ-portal-*) — UI
`PortalRing` in the `OverlayLayer` ViewportPortal slot; visible iff `selectPortalVisible(s, dimmed)` (`selected===p && expanded.has(p) && tier!=='map' && !tour && !quiz && !arrange && !dimmed(p)`); focus on → targets ∩ `Fset.nodes`. Chip: `<motion.button class="g-portal nopan nodrag">` inside `AnimatePresence`, enter opacity 0→1 + scale .9→1 150 ms after `portalDelayMs(n, bulk, reduced)`, exit 100 ms opacity; CSS `transform: translate(-50%,-50%) scale(calc(1 / var(--zoom)))`. Desktop hover → `setHint(id)` → target hex `.is-hint`.

### 3.4 Off-screen wedges + back to focus (REQ-wedge-*) — UI
`Wedges` = `<div class="g-wedges">` sibling of `<ReactFlow>` inside `.g-stage`; one `<button class="g-wedge" data-kind hidden>` per `selectWedgeTargets(ui, view)`; per-frame `useOnViewportChange({ onChange })` writes `hidden`, `style.transform`, `--angle` on existing elements (zero React renders per frame; asserted by a dev-only render counter). Wedge kinds and priority: `tour` (next pos) → `here` (YAH **or `recall.pending.id`** — graft for RISK-9) → `focus` → `preview` → `due` (cap 5). Back-to-focus / Back-to-step pill `<button class="g-back">` at `bottom: calc(var(--g-free-bottom) + 64px)` when `backToFocusVisible(nodeRect, free)`.

### 3.5 History trail (REQ-trail-*) — UI
`HistoryTrail` `<Panel position="top-left">`, chips for `selectTrail(s)` = `history.slice(1)` (max 4) unless `recall.on || tour || quiz || lens`; tap → `trail/pick`; no transitions.

### 3.6 Recall mode (REQ-recall-*) — UI and deviations
- Entry: Sheet header toggle (Lucide `EyeOff`/`Eye`), toolbar overflow, key `r`. **Owner (decision O3): P2-T7 owns `src/app/screens/technique/TechniqueSheet.tsx`, which gains an additive `headerExtra?: ReactNode` prop the graph fills with the toggle** (defaults unchanged, so the standalone `/technique/:id` route is untouched). Without that prop the toggle has nowhere to mount — do not leave it stated-but-unowned.
- Mask = class, not component: `.is-recall .n-tech-inner.is-masked .n-label { filter: blur(var(--reveal-blur)) contrast(0.6); opacity:.6; user-select:none; transition:none }` — **reuse the kit's mask token (`--reveal-blur: 14px`, `src/app/ui/tokens.css:683,694`), not a weaker 6 px**: a 13 px label under 6 px blur stays legible at Detail tier on a high-DPR phone, which breaks the "ask before you show" claim for the whole mode and leaves the review lens no single number to verify. Add a P2-T7 device row: "masked label unreadable at Detail tier on the phone at 100 % and 200 % OS text scaling., label text `aria-hidden`, button `aria-label="Hidden technique in <position>"`. Unmask = class removal under the destination rule `.is-recall .n-label { transition: filter var(--dur-base) var(--ease-decel), opacity var(--dur-base) }` (re-mask instant; recall-off = one group `fade`).
- `RecallCard` `<NodeToolbar nodeId={pending.id} position="top" offset={12}>`: ask → "**When:** <trigger>" (fallback "<position> · <type>") + "◎ <cue>" + optional **Sure / Unsure** pill (`recall/confidence`, session-only calibration, OQ-3) + 44 px **Reveal** + ×; shown → **Got it** / **Missed** (48 px) entering `y 8→0` after 60 ms; **under each button a preview line** from `previewGrade(srs, 4|1, nowIso)`: `→ 3 d` / `→ 75 d` / `logged only — reviewed today` (labelled "preview"); long-press either → `<GradeRow keyboard={false} hint={(q) => previewGradeFor(srs, q, nowIso).short} …>` (the graph owns digits `0`–`5` via `keyAction`, §5.6 / phase3 §3.2 G-3; `previewGradeFor` is the `learn/grades.ts` adapter over `src/shared/srs.ts`'s `previewGrade`). `grading` phase → spinner on the pressed button, buttons disabled; `!ok` → back to shown.
- `RecallHud` `<Panel position="top-center">` `aria-live="polite"`: `sessionLine(outcomes)` ("Recall · 12 graded · 9 got it · 3 logged only — schedule unchanged") + transient `lastOutcome` sub-line (from `reviewFeedback`, replaced on the next write) + **Quiz** + **Done**. No per-tap toast (deviation from REQ-recall-6; facts-srs §5 asks batch surfaces to show it inline).
- Ripple only after `review/recorded ok` (not optimistic — deviation from design-motion: feedback never plays for a write that did not happen).
- Search pill disabled with placeholder "Search off in recall mode"; trail + hover card hidden; Gaps rows masked.

### 3.7 Fill-in-the-map quiz (REQ-quiz-*) — UI
`QuizHud` `<Panel top-center>`: "**Where does <tech> lead?** · i / n · ×" (**follow-up B6:** the line is a flex row — only `.g-quiz-text` ellipsizes, the `.g-quiz-count` never shrinks), "→ <answer>" after a wrong pick, **Next ›** (48 px). Canvas: `.is-question` ring on the technique (label visible), `hiddenAnswer` edges — the answer `le_` and the question position's `me_` skeleton edges (plan-audit round 1: at Map tier a single-destination position's skeleton edge named the answer; MetaEdge drops its tier / dim classes and its count pill while hidden) — `opacity:0` until pick, then the `le_` edge `drawPath in` 300 ms; picked hex `data-pick="ok|bad"` → `::before` ring colour `--positive`/`--danger` (opacity transition 300 ms, no shake); `.is-answer` ring on the correct hex when wrong. `QuizSummary` non-modal Sheet (half): "N / total", misses with "→ correct position", **Drill these** (→ `tour/start` from the first miss's parent to its answer, origin `'tonight'`) + **Done**. Quiz writes no `rehearsal_log` (DEC-11).

### 3.8 Flow rehearsal (REQ-tour-*) — UI and deviations
- **Follow-up B5 (plan §4.6 "from here to an A-game finish"):** startable from ANY node, not only Tonight or a quiz miss. `tour/fromHere { id }` (store/tour.ts) takes its route from `learn/tour.ts` `rehearseFrom`: a position → `tour/start { startId: id, targetId: pickFinish(view, id), origin: 'here' }` (cheapest chain, no technique logged); a technique → `drillRoute` (its own step first, `origin: 'tonight'` = a drill, logged against it); null → toast "No chain from <name> yet". Refused during a quiz or arrange mode. Entry points: the position long-press menu's **Rehearse from here** (`menu/pick 'rehearse'`) and a Waypoints icon button in both sheet headers (`RehearseFromHere`, lazy, hidden while a tour / quiz / arrange runs and on a node nothing leads on from). `drillRoute` moved from learn/tonight.ts (which re-exports it) to learn/tour.ts, beside `pickFinish`, so the reducer can use it without pulling the quick-nav presenter onto the load path.
- `TourCard` replaces `ChainPlayerOverlay` (deleted): `<Sheet modal={false} snaps={['peek','half']} dismissible={false} initialSnap="half" header=…>` (no `historyKey` — graph owns history). Header: "Step i / n · <YAH name>" + compact primary (Reveal / Next) + ×. Ask body: "**What comes next from <YAH>?**" + "When: <trigger>" hint + 48 px **Reveal**. Shown body: name, "⚡ When", "◎ cue", "→ <next>" / "Dead end", ▶ video (opens the technique sheet at half on the **Video** tab via the additive `initialTab?: TechniqueTab` prop on `TechniqueSheet.tsx` → `TechniqueDetail.tsx`, which currently hardcodes `useState<TechniqueTab>('steps')` — owned by P2-T7, decision O3; `tour/pause 'video'`), **Got it / Missed** chips (`tour/mark`), **Next ›** / **Finish ✓**. Control row: Prev · **▶ Auto · 4 s** (long-press → 2–10 s stepper) · ⟲ Loop · (Finish when loop on).
- Step beat (one `tour/reveal`, all concurrent, ≤ 450 ms): ghost `.is-ghost` removed → `.n-tech-inner` opacity .6→1 150 ms; label unmask 220 ms decel; `pe_i` draws 0→300 ms, `le_i` 150→450 ms; particles fade in at p=1; camera `fit` one spring; haptic tick.
- Pacing: armed on `camera/settled` (countdown starts when the step is on screen) and re-armed by `tour/pacing`/`tour/resume`; paused by `{'video','hidden','summary'}`; user pan mid-glide → GraphCanvas `onMoveEnd` dispatches `camera/settled` so the countdown still arms.
- Logging honesty (L5): `rehearsal_log` only when ≥ 1 step revealed; duration excludes paused time; `technique_id = steps[0].tech` for `origin==='tonight'` (else null); exit with ≥ 2 reveals → "Log anyway" toast whose action carries the numbers.
- `TourSummary` Sheet (half): "Chain complete · n steps · m:ss", per-step hit/miss chips (editable: chips dispatch `tour/mark { hit, index }`), **Grade what you recalled (N)** → progress "3 / 5" → toast, **Done**. Summary notes "ended at a dead end" when `truncated`.

### 3.9 Mastery lens + legend (REQ-lens-*)
`.is-lens` root class: `.n-circle { --hue: var(--text-3) }`, glyph/badges `opacity:0`, `.e-leads, .e-contains { opacity:.25 }`, A-game emphasis off — via one group `fade`. **Follow-up B3 (REQ-lens-5):** with ≤ 40 rendered nodes the fade takes the per-node path (`data-fade="nodes"`), whose 200 ms opacity rules carried none of the lens's channels — a hard cut; that path now also transitions the disc stroke (`border-color` / `color`), the glyph and badge `opacity` and the edges' `color` over `--dur-fast` (150 ms; 0 under both reduced-motion switches). `LensLegend` `<Panel top-center>` 32 px strip: `MasteryGlyph` × 4 + "faded = rusty" + "pulsing = due" + ×; trail hides (DEC-13). Priority of the top-center slot: quiz HUD > recall HUD > legend.

### 3.10 Bloom (REQ-bloom-*) and ripple (REQ-ripple-*)
- Marks: Dexie v4 `graph_marks`; backfill = first-run GraphScreen effect: when `marks.seeded===false` → `bloomCandidates` returns everything as `silent` → `persistMarks{ids, seeded:true}`; no `upgrade()` hook (RISK-6). Detection effect on `[view, marks]` while `visibilityState==='visible'` → `bloom/detected`; `bloomCandidates` returns `{ids ≤ 3, silent}` and **`> 6` candidates in one bake → all silent** (never 43 blooms).
- `Blooms` in the ViewportPortal: `<svg class="g-bloom">` per id, `<motion.circle initial={{r:14,opacity:.8}} animate={{r:42,opacity:0}} transition={{duration:.7, ease: easings.easeOut, delay: i·.2}} filter="url(#g-glow)" onAnimationComplete → bloom/settled>`; reduced → renders null + dispatches `bloom/settled` in an effect. (`r` is an SVG attribute animation on ≤ 3 elements — accepted exception to "transform only", inherited from the fact sheet.)
- Ripple: `runRipple` sets `--hop` + `.k-ripple.tone-hit|miss` on `.n-*-inner` of each node in the schedule; CSS `::after` ring `transform: scale(1→1.45)` + opacity `.5→0`, 260 ms, `animation-delay: calc(var(--hop)*60ms)`; removed after 600 ms; culled nodes skipped. Batch cap 5, stagger 120 ms. `rippleSchedule` returns `[]` when reduced.

### 3.11 Quick-nav Gaps / Tonight (REQ-gaps-*, REQ-tonight-*)
`QuickNav` keeps its shell; `tab` lifted to `quickNavTab`; Gaps groups per DEC-18/19 (no "Add technique" secondary action — RISK-7 unverified); Tonight = `tonightModel(useRehearseSuggestion(), useFocusAreas(), isTrainingDay(new Date()), view)` with **Go** → `navigate`, **Rehearse chain** → `tour/start { startId: parentOf(suggestion), targetId: pickFinish(...), origin:'tonight' }` (null finish → toast `'No chain from <position> yet'` + `navigate`), area rows → `navigate(positionId)` / inline list, long-press → `focus/set`. `?nav=tonight` deep link. **Labelling (owner decision O1, plan §11):** this tab's area rows are `FocusAreaModel`s from `buildFocusAreas`/`useFocusAreas` (the three named training focuses) and the list is titled **"My focuses"** — it is NOT Phase 3's retrievability-based `FadingArea` panel on Today (titled "What's fading"). The two lists stay separate and must never be worded as one; no cross-phase migration.

### 3.12 Small items
Hover card (`HoverCard`, desktop `(hover:hover)`, 150 ms delay via `hoverStore`, hidden in recall/tour/quiz, no animation); edge trigger label (`EdgeTriggerLabel` via `<EdgeLabelRenderer>` at `midpoint`, Detail tier only, `pointer-events:none`, 160 px ellipsis, visible in recall); long-press menu (**follow-up B5:** 4 items — Focus, **Rehearse from here**, Arrange, Open notes); toolbar overflow entries; smoke hook fields (REQ-smoke-1).

### 3.13 Concept overlay multi-select (REQ-concept-*, P2-T8)
`GraphFilterState.conceptId: string` becomes `conceptIds: readonly string[]` (empty = inactive; ids sorted
and de-duplicated by the reducer so the URL and the dim set are deterministic). `conceptMatchIds` takes the
array and returns the **union** of the selected concepts' tagged technique ids; `composedMatchIds` still
returns the **intersection** of the active filters (search ∩ concept-union ∩ type), so adding a concept
widens the concept term and never clobbers search/type — the single-dim-channel contract (Phase 1 §7) is
unchanged. `FilterSheet` concept chips become multi-select toggles (`aria-pressed`, selected chips first
within their layer group, "Clear concepts" when ≥ 1, counts unchanged). URL: `?concept=a,b` (comma-joined,
each id `encodeURIComponent`-ed; a single id is byte-identical to the Phase 1 link, so old links keep
working); `parseDeepLink` splits on `,` and drops empties, `urlForState` writes the sorted ids.
Dim level for non-matching nodes = `DIM.node` (0.15) / `DIM.edge` (0.10) — plan §3.1's one dim ladder
**supersedes** the old "others fade to 0.35". No new state, no new action shape beyond
`filters/concept { ids: readonly string[] }` (the Phase 1 single-id action becomes `{ ids: [id] }`).
**Follow-up B4 (plan §4.6, REQ-concept-2):** on top of the dim ladder, a lit technique tagged with a
selected concept gets `data.concept` → `.is-concept`: a 2 px DASHED `--accent-vivid` ring 6–8 px out
(`.n-circle::after`), told apart from the solid focus / question / selection rings by pattern, not hue;
a mode dim fades it with `--dim`; a tagged technique the search / type term dims gets none.

---

## 4. Pure geometry / timing signatures (all table-tested)

### 4.1 Camera `glide` (`motion/camera.ts`)
`resolveGoal(glide)`: `rect = goal.rect==='cluster' ? geo.clusterRect(id) : geo.nodeRect(id)`; `to = centreOn(centre(rect), v.zoom, free)`; return `null` when `|to.x−v.x| + |to.y−v.y| < 8` (screen px). Zoom never changes; `pickStrategy` picks spring/fly; driver unchanged (null goal → `camera/settled` dispatched immediately, Phase 1).

### 4.2 Portal ring (`learn/portal.ts`)
```ts
export const PORTAL = { r: 262 /* FAN.rThird + (rOuter − rInner) + techD/2 + labelPad + 24 — the fan's third ring alternates rThird (184) and rThird + 44 = 228 (layout/fan.ts:59), so a third-ring child's extent is 228 + 14 + 20 = 262; deriving r from rOuter put chips INSIDE clusterRect for any position with ≥ 9 techniques */, minSepDeg: 24, passes: 3, max: 6, enterMs: 150, exitMs: 100 } as const;
export interface PortalTarget { id: string; count: number; dueCount: number; aGame: boolean; implicit: boolean }
export function portalTargets(view, positionId, within?: ReadonlySet<string>): PortalTarget[];        // distinct leads_to positions of the position's techniques, ≠ self, ≤ max (by count desc then id), filtered by `within`
export function portalLayout(centre: XY, targets: PortalTarget[], layout: ReadonlyMap<string, XY>): { id; x; y; angleDeg }[];  // angle toward the target's map centre (fallback: evenly spaced from −90°), separateAngles, radius r; never inside clusterRect (test on every seed position)
export function separateAngles(deg: number[], minSep = 24, passes = 3): number[];                         // symmetric push, order preserved
export function portalDelayMs(n: number, bulk: boolean, reduced: boolean): number;                         // totalIn(n) from motion/cluster; 0 when bulk || reduced
```

### 4.3 Wedges (`learn/wedges.ts`)
```ts
export const WEDGE = { margin: 12, chipPx: 28, stackPx: 32, cap: 5 } as const;
export type WedgeKind = 'tour' | 'here' | 'focus' | 'preview' | 'due';
export interface WedgeUiInput { chain: ChainUi; tour: { phase } | null; focus; pathPreview; quiz: { questions; index } | null; recall: { pending: { id } | null }; tier: Tier; mounted: ReadonlySet<string> }
export function selectWedgeTargets(ui: WedgeUiInput, view: GraphView): { id: string; kind: WedgeKind; count: number }[];   // priority tour → here → focus → preview → due; Map tier → positions with dueCount desc; quiz → only q.tech; cap 5
export function flowToScreen(p: XY, t: readonly [number, number, number]): XY;                                          // p·zoom + [tx,ty]
export function wedgeGeometry(c: XY, free: Rect, margin = WEDGE.margin): { x: number; y: number; angleDeg: number } | null;  // null when inside inset(free, margin); anchor = clampToRect(c, inset); angle = atan2(c − anchor)
export function stackWedges(items: { id; x; y; angleDeg }[], minPx = WEDGE.stackPx): typeof items;                     // < 32 px apart → second shifted 32 px clockwise along the edge
export function backToFocusVisible(nodeRect: Rect, free: Rect): boolean;                                                 // rect entirely outside free
```
`free` = Phase 1 `freeRect(size, { sheet, isDesktop, topPx })`, which **already** uses `sheetInsetPx(detent, size.h)` — `motion/camera.ts:55,80`'s `SHEET_INSET`/`sheetInsetPx` mirror the kit's `SHEET_DETENTS`/`sheetVisibleHeight` and are parity-pinned at `tests/graph-camera.test.ts:42`. RISK-1 is closed: P2-T1 verifies the parity test, and **never imports `src/app/ui/kit/Sheet.tsx` into `motion/camera.ts` or `learn/*.ts`** (those modules' acceptance forbids React/RF/DOM imports). Every other `sheetVisibleHeight` mention in §4.3/§5.1/§7.2 means `sheetInsetPx` on the graph side.

### 4.4 Focus / preview (`learn/focus.ts`)
`focusSet`: undirected BFS over `pe_`/`le_` element edges (meta excluded) up to `degree` hops; nodes include positions; edge ∈ set iff both ends ∈ nodes; deterministic (id order). `previewRoute`: `a=positionOf(from)`, `b=positionOf(to)`; `buildChainRoute(a,b)` → `ok`; `no-route` → try `(b,a)` with `reverse:true`; `adjacent` → `{ kind:'adjacent', edgeId: me_<a>__<b> | me_<b>__<a> }`; else `none`.

### 4.5 Tour (`learn/tour.ts`)
```ts
export const TOUR = { pacingDefault: 4, pacingMin: 2, pacingMax: 10, nudgeMs: 600_000, exitPromptMin: 2 } as const;
export function tourAlternatives(view, step: ChainStep): string[];                                   // siblings of step.tech under step.pos, sorted
export function tourBranch(view, steps, i, techId, target): { steps: ChainStep[]; truncated: boolean }; // steps[0..i-1] + new step + buildChainRoute(newStep.next, target); dead end → last; no-route → truncated
export function pickFinish(view, fromPos): string | null;                                             // reachable positions (findChain) with a priority-1 submission → any submission → cheapest sink → null
export function drawnEdges(startId, steps, index, phase): ReadonlySet<string>;                        // pe_/le_ of steps < index ∪ (phase==='shown' ? {pe_i, le_i} : ∅)
export function tourDurationS(nowMs, startedAtMs, pausedMs): number;                                  // max(1, round((nowMs − startedAtMs − pausedMs) / 1000))
export function nudgeDue(nowMs, startedAtMs, pausedMs, nudged): boolean;                              // !nudged && nowMs − startedAtMs − pausedMs ≥ TOUR.nudgeMs
```
Timing: pacing tick = `seconds·1000` after `camera/settled` of the step's camera; reveal beat per §3.8; loop reset `DRAW.outMs` 150.

### 4.6 Ripple / bloom / draw / fade constants
```ts
export const RIPPLE = { hopMs: 60, ringMs: 260, maxHops: 4, batchCap: 5, batchStaggerMs: 120, cleanupMs: 600 } as const;
export function rippleHops(view, from, maxHops = 4): string[][];            // wave 0 [from]; technique → its leads_to position; position → its priority-1 techniques; forward, visited
export function rippleSchedule(waves, reduced): { id: string; hop: number }[]; // [] when reduced
export const BLOOM = { r0: 14, r1: 42, ms: 700, staggerMs: 200, cap: 3, bulk: 6 } as const;
export const DRAW = { ms: 300, staggerMs: 150, outMs: 150 } as const;      // ease = easings.easeOut
export const FADE = { nodesMs: 200, groupMs: 150, cap: 40 } as const;      // fadeMode(root) = root.querySelectorAll('.react-flow__node').length ≤ cap ? 'nodes' : 'group'
```
`drawLength(a, ra, b, rb) = max(0, |b−a| − ra − rb)`; `runDraw`: i-th edge `animate(mv, 1, { delay: i·150 ms, duration: 300 ms, ease })` (reduced → `mv.jump(1)`); `resetDraw`: → 0 over 150 ms (reduced → jump); retargeting the same MotionValue is the interruption semantics (Next before completion keeps drawing; Prev never resets; loop wrap resets then redraws).

### 4.7 Grades (`learn/grades.ts`)
```ts
// CANONICAL HOME = src/shared/srs.ts (P2-T1 adds it there; phase3 §2.1 is the same contract).
// `learn/grades.ts` re-exports these and adds ONLY the camelCase→snake_case adapter.
export interface GradePreview { advances: boolean; intervalDays: number | null; label: string; short: string }
export type PreviewSrs = Pick<SrsStateRow,'ease_factor'|'interval_days'|'repetitions'|'next_review'|'last_review'>;
export function previewGrade(srs: PreviewSrs | undefined, q: Quality, nowIso: string): GradePreview;   // src/shared/srs.ts
export function previewGradeFor(srs: NodeSrsInfo | null, q: Quality, nowIso: string): GradePreview;    // learn/grades.ts adapter
//  advances = srs === null || srs.dueToday || srs.lastReview === null || !isSameLocalDay(srs.lastReview, nowIso)
//  intervalDays = advances ? scheduleReview(q, srs?.easeFactor ?? DEFAULT_SRS_SEED.easeFactor, srs?.intervalDays ?? 0, srs?.repetitions ?? 0).intervalDays : null
//  label = advances ? `→ ${intervalDays} d` : 'logged only — reviewed today'
```
Parity test against `foldSrs` + `canAdvanceSrs` fixtures (new / due / reviewed-today / mastered review-ahead → 75 d). The preview is labelled and always replaced by the `review/recorded` truth (`outcomeText`). Known limit: a pulled `srs_state` with another device's same-day `last_review` makes the preview say "logged only" while the local `canAdvanceSrs` (no local rows today) advances — accepted, documented in SPEC §7.

### 4.8 Quiz (`learn/quiz.ts`)
`planQuiz`: pool = techniques with `children[0]`; rank due (most overdue first) → non-new by ease asc → new last; greedy interleave (`next.pos ≠ prev.pos` when possible); cap `max`; deterministic for fixed `nowIso`.

### 4.9 Dim (`learn/dim.ts`)
`dimLevel(id, kind, d)`: `min` over active sources: filter (∈ `d.filter` → .15/.10), focus (∉ Fset and ∉ preview → .15/.10), route (tour: ∉ route ∪ alts → .15/.10; ∈ alts → .5), quiz (technique ≠ q.tech → .15; edges of dimmed techniques .10); positions never dimmed by quiz; `null` when nothing active.

---

## 5. Overlays, CSS, animation rows, reduced motion

### 5.1 Overlay primitives
| Surface | Primitive | Slot / z |
|---|---|---|
| PortalRing, Blooms | `<ViewportPortal>` (OverlayLayer Phase 2 slot) | flow coords; portal chips counter-scaled by `--zoom` |
| Wedges + Back | absolute `div.g-wedges` over `.g-stage` (outside RF viewport) | screen coords, imperative per frame |
| FocusHud | `<Panel bottom-left>` | `--g-free-bottom` offset |
| RecallHud / QuizHud / LensLegend | `<Panel top-center>` (one at a time: quiz > recall > lens) | — |
| HistoryTrail | `<Panel top-left>` | hidden in recall/tour/quiz/lens |
| RecallCard, PreviewChip, HoverCard, LongPressMenu | `<NodeToolbar nodeId position="top" offset>` | culled with the node (RISK-9 → `here` wedge) |
| EdgeTriggerLabel | `<EdgeLabelRenderer>` inside `TaperEdge` | `pointer-events:none` |
| TourCard, TourSummary, QuizSummary | `<Sheet modal={false}>` (Sheet v2, controlled `snap` + `snapTo` per §0 rule 6), no `historyKey` | free rect from `sheetInsetPx(detent, h)` |
Shared defs: `<filter id="g-glow">` (`feGaussianBlur stdDeviation 2` + merge) in `OverlayLayer`'s `g-defs`.

### 5.2 CSS blocks
- `graph.css` `/* phase 2 */`: `.is-masked .n-label`, `.is-recall .n-label` transition, `.is-ghost`, `.is-alt`, `.is-here::before`, `.is-focus::before`, `.is-question::before`, `.is-answer::before`, `.is-hint::before`, `[data-pick=ok|bad]::before`, `.is-dim` opacity from `--dim` custom property (node `style={{'--dim': dim}}`; Phase 1 `.is-dim { opacity:.15 }` kept for filter dims), `[data-fade=nodes] .n-pos-inner, [data-fade=nodes] .n-tech-inner { transition: opacity 200ms var(--ease-out) }`, `.e-chain-draw`, `.e-chain-particles`, `.e-route-hidden { opacity:0 }`, `.is-chain-preview`, `.e-hidden-answer { opacity:0 }`, `.n-*-inner::after` ripple ring + `@keyframes g-ripple`, `.k-ripple.tone-hit { --ripple: var(--accent) }`, `.tone-miss { --ripple: var(--text-3) }`, **the accent-ownership rule (owner decision O5) — `.react-flow.is-tour .e-leads.is-agame, .react-flow.is-tour .e-meta.is-agame, .react-flow.is-preview .e-leads.is-agame, .react-flow.is-preview .e-meta.is-agame { color: inherit }` so that while `tour !== null || pathPreview !== null` the route/chain owns `--accent` alone (27 / 43 techniques are priority 1, so A-game edges are the majority colour and would otherwise swallow the route); A-game keeps its thicker taper and ★ badge, and the rule lifts the moment the route closes**, `.is-lens …`, `.n-circle, .n-hex { transition: background-color 300ms var(--ease-out), border-color 300ms var(--ease-out) }` (fill morph), reduced-motion overrides under both `:root[data-reduced-motion]` and `@media (prefers-reduced-motion: reduce)`.
- **Accent ownership on the canvas (owner decision O5)** — one `/* phase 2 */` rule so the
  active route, not A-game emphasis, owns `--accent` while a route is on screen:
  `.react-flow.is-tour .e-leads.is-agame, .react-flow.is-tour .e-meta.is-agame,
  .react-flow.is-preview .e-leads.is-agame, .react-flow.is-preview .e-meta.is-agame { color: inherit }`
  (`.is-tour` ⇔ `tour !== null`, `.is-preview` ⇔ `pathPreview !== null`, §5.1 root classes). With
  27/43 techniques at priority 1 (plan §1.1) an all-A-game cluster otherwise paints the whole
  neighbourhood in the route's colour and the tour step is indistinguishable. A-game keeps its
  geometry/weight; only the `--accent` channel yields. P2-T7 device row: "tour route
  distinguishable inside an all-A-game cluster, light and dark". **Follow-up B1:** the yield is
  each edge kind's OWN idle colour (`.e-contains` / `.e-leads` / `.e-meta`), not `inherit` —
  `inherit` resolved to the canvas text colour (`--text-1`) and made every A-game edge the
  brightest edge on the map during a tour; `.e-contains.is-agame` yields the same way.
- `graph-nav.css`: `.g-portal .g-portal-count .g-portal-due .g-wedges .g-wedge .g-wedge-tri .g-back .g-focus-hud .g-trail .g-trail-chip .g-preview-chip .g-hover .g-edge-label .g-legend .g-bloom`.
- `graph-learn.css`: `.g-recall-card .g-recall-preview .g-conf .g-hud .g-quiz-* .g-tour-* .g-summary-*`.
- Kit: `GradeRow` rules (`.k-graderow`, `.k-graderow__caps`, `.k-graderow__btns`,
  `.k-graderow__btn` + the four tint modifiers, `.k-graderow__gap`, `.k-graderow__num`,
  `.k-graderow__label`, `.k-graderow__hint`) as ONE `/* kit: GradeRow */` block appended at the
  END of `src/app/ui/tokens.css` (the kit's css home — every `.k-*` rule lives there; no
  `kit.css` is created, no earlier block is touched). Phase 3 P3-T3 EXTENDS this block in
  place. Acceptance for both tasks: `grep -c 'k-graderow__btn {' src/app/ui/tokens.css` == 1.

### 5.3 Animation rule sheet (Phase 2 rows; every row transform/opacity/colour only)
| Event | What moves | Duration / easing | Reduced |
|---|---|---|---|
| Focus / tour / quiz / lens / recall-off dim | opacity of non-set nodes (.15) and edges (.10) via `fade` | per-node 200 ms ease-out when ≤ 40 rendered nodes, else group crossfade 150 ms | same (opacity) |
| Camera fit / glide / step | one spring (or fly) | 450 ms, bounce .1 | cut + 150 ms crossfade |
| Portal chips | opacity 0→1 + scale .9→1 after `portalDelayMs` | 150 ms ease-out; exit 100 ms opacity | opacity only |
| Wedges / back / trail / HUD / chips / menu | nothing (instant) | 0 | — |
| Recall unmask | blur `var(--reveal-blur)` (14 px) → 0 + opacity .6→1 on the label; buttons `y 8→0` after 60 ms | 220 ms decel | opacity only; no slide |
| Ghost reveal | `.n-tech-inner` opacity .6→1 | 150 ms | same |
| Path draw (tour / quiz) | `stroke-dashoffset` via MotionValue | 300 ms ease-out, stagger 150 (le_ after pe_); reset 150 ms | edges appear / vanish |
| Particles | dash offset on drawn route edges only | 1.2 s linear loop | off (`--dur-chain: 0s`, opacity 0) |
| Fill morph (any grade) | `background-color` + the registered `--fill-h` fill height (plan-audit round 1: a gradient is a discrete background-image) | 300 ms | same |
| Ripple | `::after` scale 1→1.45 + opacity .5→0, 60 ms/hop, ≤ 4 hops | 260 ms/ring, ≤ 500 ms total | off |
| Bloom | ring r 14→42 + opacity .8→0, ≤ 3 concurrent, stagger 200 | 700 ms ease-out | off (mark written, haptic kept) |
| Rings (focus / here / question / answer / hint / pick) | static | 0 | — |
| Sheets (tour card, summaries) | Sheet v2 `gesture` spring | — | fade only |
Caps: fade cap 40 (else group); ripple ≤ 5 waves; bloom ≤ 3; particles on ≤ route edges; when a bake has 3 blooms in flight, `ripple` effects are skipped by the runner ("bloom wins").

### 5.4 Reduced motion resolution
`reduced = useReducedMotionConfig() === true || getReducedMotion() === 'reduce'` (runner `deps.reduced()`; components read both). Under reduced: transforms, path draw, particles, ripple, bloom **off**; opacity + colour keep animating; camera cut + crossfade; portal chips opacity only; masks stay static blur (unreadable is the contract). CSS keyed on `:root[data-reduced-motion]` **and** `prefers-reduced-motion`.

### 5.5 Effect runner (`effects.ts`) additions
```ts
case 'recordReview': void deps.recordReview(e.techniqueId, e.quality)
  .then((r) => dispatch({ type:'review/recorded', seq:e.seq, id:e.techniqueId, ok:true, quality:e.quality, advanced:r.advanced, nextReview:r.nextReview }))
  .catch(() => dispatch({ type:'review/recorded', seq:e.seq, id:e.techniqueId, ok:false }));
case 'recordReviews': (async () => { let done=0, advanced=0, failed=0; for (const it of e.items) { let ok=true; try { const r = await deps.recordReview(it.techniqueId, it.quality); if (r.advanced) advanced++; } catch { failed++; ok=false; } done++; dispatch({ type:'reviews/recorded', seq:e.seq, done, total:e.items.length, advanced, failed, lastId: it.techniqueId, lastOk: ok }); } })();
case 'recordRehearsal': void deps.recordRehearsal('chain', e.durationS, e.techniqueId ?? null).then(() => deps.toast('Rehearsal logged')).catch(() => deps.toast('Could not log the rehearsal', { kind:'error' }));
case 'ripple': if (!deps.reduced() && bloomsInFlight() < 3) { const root = deps.root(); if (root) setTimeout(() => runRipple(root, rippleSchedule(e.waves, false), e.tone), e.delayMs ?? 0); }
case 'drawPath': e.mode === 'in' ? runDraw(e.edgeIds, { reduced: deps.reduced() }) : resetDraw(e.edgeIds, { reduced: deps.reduced() });   // synchronous, before notify()
case 'fade': { const root = deps.root(); if (root) runFade(root, fadeMode(root), deps.reduced()); }                                  // synchronous, before notify()
case 'persistMarks': void deps.marks.put(e.ids, e.seeded).catch(() => {});                                                          // idempotent; next bake retries
case 'toastAction': deps.toast(e.message, { actionLabel: e.label, onAction: () => dispatch(e.action), duration: e.ms });
```
Dispatches from async returns always happen after `dispatch` returned (microtask/later); asserted in the binding test. `bloomsInFlight()` reads `getState().blooms.size`.

### 5.6 Keyboard (`keyboard.ts` `keyAction(key: KeyInput, s: GraphUi, view: GraphView): GraphAction | null`)

The landed `keyboard.ts` exports ONLY `KeyInput` and `keyboardTarget(view, focusedId, key: KeyInput)`
(pure arrow traversal). `keyAction` is therefore additive and takes `view`, or it cannot return
the `navigate` action for arrows. Precedence, in order: (1) tour / quiz / recall-card modes claim
their keys first — in the recall card the graph owns digits `0`–`5` (the kit GradeRow is mounted
with `keyboard={false}`, phase3 §3.2 G-3); (2) otherwise the mode keys below; (3) otherwise arrows
fall through to `keyboardTarget(view, s.selected, key)` → `{ type: 'navigate', id }`.
`keyboardTarget` is NOT modified, and the tour's `→`/`←` therefore shadow sibling traversal only
while `tour !== null`. The fall-through is a named case in P2-T2's acceptance.
`f` focus toggle on `selected`; `1`/`2` degree; `r` recall toggle; `m` lens; `q` quiz start; Escape → `peel`; recall card: Space/Enter reveal, `g` got it, `x` missed, `s`/`u` confidence, digits `0`–`5` grade (the mounted GradeRow runs with `keyboard={false}`, so the graph — not the kit — reads them); tour: `→`/Space reveal-or-next, `←` prev, `p` pacing, `l` loop, `h`/`n` mark; quiz: Enter on a focused hex picks, `n` next. Ignored while the search input is focused.

---

## 6. SRS / rehearsal write semantics (binding for every surface)

| Surface | Write | Quality | Extra fields |
|---|---|---|---|
| Recall Got it / Missed | `recordReview(id, q)` | `BINARY_QUALITY`: **hit → 4 (Good), miss → 1 (Wrong)**; long-press GradeRow → explicit 0–5 (`isQuality` at the reducer boundary; invalid → `same(s)`) | `recalledText`/`aiSuggestedQuality` null (no AI on binary surfaces) |
| Quiz pick | `recordReview(q.tech, correct ? 4 : 1)` | same map (a wrong pick = failed retrieval of the leads-to relation) | — |
| Tour summary "Grade what you recalled" | sequential `recordReview` per marked step in step order | hit → 4, miss → 1 | — |
| Tour completion / late log | `recordRehearsal('chain', durationS, techniqueId)` | — | `durationS = max(1, round((now − started − paused)/1000))`; only when ≥ 1 step revealed; `techniqueId = steps[0].tech` for Tonight-origin tours, else null |
| Quiz completion | **none** (mode enum unchanged) | — | — |
Rules: **one haptic owner per grade** — `GradeRow` fires `haptic('confirm')` (12 ms) iff q ≥ 3 and nothing on 0–2, so the `recall/grade` and `quiz/pick` reducer rows emit NO haptic effect when the grade came from a GradeRow (a direct Got-it / Missed chip is not a GradeRow and keeps its own `tick`/`success`); this is the same sentence as phase3 D5, and it is settled here so Phase 3 never has to edit `store/recall.ts`. Never 3 for a miss (Anki "Hard misused as fail"); never 5 from a binary tap (ease inflation); `advances` is decided solely by `canAdvanceSrs` inside `recordReview` — the graph never gates or predicts it; the outcome is shown per node from `reviewFeedback()` (`outcomeText`) and summarised by `sessionLine`; `previewGrade` is a labelled preview replaced by the truth. A q<3 grade flips the node to `m-0` (reps→0, `srsStatus 'new'`); the fill morph shows it; the ripple tone is neutral. All writes are local-first; no surface needs online. Quality integers only (wire schema dead-letters otherwise; property test in §7). Same-day double grading is allowed and reported as "logged only".

---

## 7. Tests

### 7.1 Harness (`tests/helpers/graphHarness.ts`)
```ts
export function seedView(nowIso = T0): GraphView;                               // buildGraphView over scripts/migrate/seed.json (shared with Phase 1 tests)
export function withSrs(view, id, patch: { intervalDays; repetitions; easeFactor; lastReview; nextReview }): GraphView;
export function createHarness(view, init?: Partial<GraphUi>, now = { ms: T0_MS }): {
  dispatch(a: GraphAction): Step; state(): GraphUi; effects: GraphEffect[]; of<K>(kind: K): Extract<GraphEffect,{kind:K}>[];
  settleCamera(): void;                                   // camera/settled with the current intent
  fire(): void;                                           // dispatches the most recent `schedule` effect's action whose intent === current intent (stale ones never fire)
  resolveReview(ok: boolean, o?: { advanced; nextReview }): void;   // answers the last recordReview effect with its seq
  resolveReviews(results: boolean[]): void;               // answers a recordReviews effect progressively
  advance(ms: number): void; clear(): void;
}
```
Assertions are on state and effect payloads (pure data), never DOM.

### 7.2 Files and cases
| File | Cases |
|---|---|
| `tests/graph-grades.test.ts` | `BINARY_QUALITY` {4,1}; `isQuality` rejects 2.5/6/−1/NaN; `qualityFor` override precedence; `previewGrade` parity vs `foldSrs`+`canAdvanceSrs` (new, due, reviewed-today, mastered review-ahead → 75 d); `outcomeText` = `reviewFeedback`; `sessionLine`; `calibration`/`calibrationLine` |
| `tests/graph-focus.test.ts` | `focusSet` d1/d2 (`half_guard_bottom`, `entry_to_slx`, implicit), edge rule, shuffled determinism; `previewRoute` fwd/reverse/adjacent/none; reducer: menu→focus, set opens + fit + history + haptic + fade, degree, sheet interactions keep focus, navigate/tap inside vs outside (re-centre then core), trail pick outside, technique long-press → focus then preview, peel sheet before focus, clear leaves positions open + no camera, reconcile clears, tour/quiz/arrange clear, blocked during tour/quiz (toast) |
| `tests/graph-preview.test.ts` | set/replace/clear/play (origin 'preview', reversed endpoints), fit once, adjacent chip, none toast |
| `tests/graph-dim.test.ts` | `dimLevel` matrix filter × focus × route × quiz × kind → min level; null when idle |
| `tests/graph-portal.test.ts` | `portalTargets` every seed position (distinct, counts, due, aGame, implicit, within, cap 6); `separateAngles` ≥ 24°, order, converge in 3 passes; `portalLayout` r 262, no chip disc intersects `clusterRect` for every seed position **and for a synthetic 10-child position** (every seed position has ≤ 6 children, so the seed-only guard cannot catch a third-ring overlap); `portalDelayMs`; `selectPortalVisible` truth table; `portal/go` keeps source expanded + glide |
| `tests/graph-wedges.test.ts` | `wedgeGeometry` inside/left/top/corner, inset via `sheetInsetPx` (graph side; kit parity pinned in `tests/graph-camera.test.ts`); `flowToScreen`; `selectWedgeTargets` priority + cap 5 + Map fallback + quiz answer never hinted + recall pending `here` + due kept in recall; `stackWedges`; `backToFocusVisible`; `wedge/go` no selection change |
| `tests/graph-trail.test.ts` | `push5` dedupe/cap; `selectTrail` hidden in recall/tour/quiz/lens; `trail/pick` = navigate + front |
| `tests/graph-recall.test.ts` | toggle pre-reveals sheet id + clears search; prompt (no sheet, url, history, camera); second tap = reveal; confidence; grade hit → effect quality 4 + haptic, miss → 1 no haptic; override 0–5 (explicit `quality` ⇒ **no haptic effect at all** — the GradeRow owns it), invalid → same; `review/recorded` ok → outcomes + lastOutcome + ripple, !ok → phase 'shown', stale seq → same ref; skip; navigate auto-reveal + one toast; `filters/search` no-op; off → fade + sessionLine toast; double grade emits a second effect (no gate); quick A-then-B grading with A failing restores only A |
| `tests/graph-quiz.test.ts` | `planQuiz` pool/rank/interleave/cap/deterministic; empty pool toast; start clears focus/preview/tour/recall; pick correct → 4 + haptic + ripple + drawPath; wrong → 1, pick 'bad' + answer flag; taps ignored; next resets draw; done; exit toast count; reconcile ends; `review/recorded` for a quiz seq is not applied by recall |
| `tests/graph-tour.test.ts` | `tourAlternatives`; `tourBranch` mid/dead-end/truncated; `pickFinish` (A-game sub → any sub → sink → null); `drawnEdges` per phase; `tourDurationS` excludes paused; `nudgeDue`; start from pick/preview/tonight (`chainPick ok` → tour); reveal counts once per index; next/prev/loop wrap (reset effect); branch effects; pacing: toggle → schedule only after `settleCamera()`, `fire()` ask→reveal, shown→next, stale tick after manual next is `same`, pause video/hidden/summary blocks arming, resume re-arms + accumulates `pausedMs`; nudge once at 600 000 ms (paused excluded); finish → `recordRehearsal` (duration, techniqueId for tonight) + summary; finish with 0 reveals → no log + toast; gradeMarked → `recordReviews` step order, progressive `reviews/recorded` → capped staggered ripples + final toast; exit rule (<2 silent, ≥2 toastAction carrying numbers); `rehearsal/logLate`; `chain/step ±1` alias; reconcile ends |
| `tests/graph-lens.test.ts` | toggle → fade; coexists with focus/recall/tour/quiz (dim unchanged); trail hidden |
| `tests/graph-bloom.test.ts` | `bloomCandidates`: level 3 ∧ unmarked; unseeded → all silent; > 6 → all silent; cap 3 + remainder next call; once-ever after regain; reducer detected → blooms + `persistMarks` first + haptic once; settled; reconcile prunes |
| `tests/graph-ripple.test.ts` | `rippleHops` forward waves on `entry_to_slx`, priority-1 filter, maxHops, visited; `rippleSchedule` hops, `[]` when reduced |
| `tests/graph-gaps.test.ts` / `tests/graph-tonight.test.ts` | `gapItems` (submissions excluded, implicit flagged, sort orders); `tonightModel` suggestion/null, training vs rest, position vs keyword areas, finish null |
| `tests/graph-store.test.ts` (+) | Phase 1 chain rows migrated to `tour/*` (complete now = reveal + next → summary); `peelLayers` per mode + full `PEEL_ORDER` walk; composability matrix as a 2-D table (`enterMode`); slice order (tour intercepts `node/tap` before recall before focus); `glide` resolve; every no-op `Object.is`; invariants of §2.1 checked after every table row |
| `tests/graph-store-slices.test.ts` | imports each `store/*.ts` first, then `graphStore`, reduces a no-op (cycle guard); grep: no React/RF/DOM import under `store/**` and `learn/*.ts` (non-tsx); property test: every `recordReview`/`recordReviews` effect emitted over random `recall/grade { hit, quality: any }` inputs has an integer quality 0–5 |
| `tests/graph-camera.test.ts` (+) | `resolveGoal glide` keeps zoom, centres node/cluster rect, null under 8 px |
| `tests/graph-keyboard.test.ts` (+) | `keyAction` table per mode |
| `tests/graph-url.test.ts` (+) | `?nav=tonight` parse/round-trip, coexistence with `?t=`/`#id`; **`?concept=a,b` multi parse / sorted round-trip / single-id byte-identical to Phase 1 / empty segments dropped (P2-T8)** |
| `tests/graph-filters.test.tsx` (new, P2-T8) | `FilterSheet` renders one chip per used concept with `aria-pressed`, toggling adds/removes an id (never clears the others), "Clear concepts" appears at ≥ 1 and empties `conceptIds`, chips ≥ 44 px |
| `tests/graph-pathdraw.test.ts` | `drawLength`; `runDraw` schedule (delay i·150, duration 300) via injected `animate` stub; reduced jumps to 1; `resetDraw`; retarget keeps the MotionValue identity |
| `tests/graph-fade.test.ts` | `fadeMode` threshold at 40; `runFade` sets/clears `data-fade` / `.g-crossfade` with an injected timer |
| `tests/graph-model.test.ts` (+) | flags masked/ghost/alt/here/question/answer/pick/drawn/routeHidden/preview/hiddenAnswer/trigger/dim on seed fixtures; identity stable across unrelated ui changes |
| `tests/graph-nodes.test.tsx` (+) | masked label `aria-hidden` + button `aria-label` "Hidden technique in …"; `.is-ghost`, `.is-here`, `.is-question` markup; `TaperEdge` chain renders `.e-chain-draw` + `.e-chain-particles`. **No GradeRow cases here** — P2-T3 runs three tasks before `GradeRow.tsx` exists, and GradeRow markup belongs in `tests/kit-primitives.test.tsx` (P2-T6, the file P3-T3 also owns). Graph-surface tests assert `.k-graderow` PRESENCE only, never its internals |
| `tests/graph-store-binding.test.ts` (+) | `recordReview` resolves → `review/recorded` dispatched asynchronously (never inside `dispatch`); `recordReviews` sequential order + progressive dispatches; `fade`/`drawPath` run before `notify`; `ripple` skipped when `reduced()` or 3 blooms in flight; `persistMarks` before animation; `toastAction` wires `onAction` to dispatch |
| `tests/graph-overlays.test.tsx` / `tests/graph-surfaces.test.tsx` | `renderToStaticMarkup` in `<ReactFlowProvider>`: PortalRing chip count/aria, Wedges markup, FocusHud `aria-pressed`, RecallCard ask/shown/grading markup + preview lines (**`.k-graderow` PRESENCE only — its internals are pinned in `tests/kit-primitives.test.tsx`, so P3-T3 can restructure the row without touching graph tests**), TourCard header at peek, TourSummary chips, QuizHud text, LensLegend 4 swatches, QuickNav 8 tabs + Gaps empty lines |
| `src/app/ui/motion.ts` + `tests/motion.test.ts` (+) | **There is no "allow-list" in `tests/motion.test.ts`** — it pins `springs`/`durations`/`easings`, three named call sites (`Sheet.tsx` ⊃ `springs.gesture`, `EditorSheet.tsx` ⊅ `motion/react`, `ReviewScreen.tsx` ⊃ `transition={springs.ui}`), the reduced-motion wiring, and a src-wide ban on `type: 'spring'` outside `src/app/ui/motion.ts`. So: any NEW Phase 2 spring is added as a named preset in `src/app/ui/motion.ts` (like `cameraSpring`) and pinned here; the ban and the three call-site pins stay unchanged. `DRAW`/`RIPPLE`/`BLOOM`/`FADE`/`PORTAL`/`TOUR` are tween/duration constants and are pinned in their own `tests/graph-{pathdraw,ripple,bloom,fade,portal,tour}.test.ts`, next to where `CAMERA_SPRING` (`tests/graph-camera.test.ts:364`) and `EMERGE` (`tests/graph-cluster.test.ts:52`) are pinned |
| `tests/srs.test.ts`, `tests/sm2.test.ts` | unchanged (the contract every write relies on) |

### 7.3 Smoke (`scripts/smoke.mjs`, all via `window.__matmindGraph`)

The existing script numbers its blocks `// ── 1. Boot`, `1b`, `2. Review`, `3. Graph`, `4`…`9`,
so the five steps below slot in as **`// ── 3b.`…`3f.`** immediately after the `3. Graph` block —
never reuse an existing number. Dexie assertions use `idbRows(page, store)` (new helper next to
`idbCount` at `scripts/smoke.mjs:114`), not a `window` hook.
1. `dispatch focus/set half_guard_bottom` → `getState().focus.degree === 1`, `expanded ⊇` focus-set positions, `.g-focus-hud` present.
2. `dispatch recall/toggle` → a `button[aria-label^="Hidden technique"]` exists; `tap(id)` → `.g-recall-card` shows "Reveal"; `dispatch recall/reveal`, `recall/grade {hit:true}` → `waitFor` the newest `review_log` row `{technique_id:id, quality:4}` read with a NEW `idbRows(page, store)` helper added next to the existing `idbCount` at `scripts/smoke.mjs:114` (same `indexedDB.open('matmind')` pattern). **There is no `window.__matmindDb` hook and none is created** — the smoke script reads IndexedDB directly, as it already does for `review_log`/`outbox`/`inbox_items`. Assert `advances` only against what `canAdvanceSrs` decides; never assert a client prediction.
3. `dispatch tour/start {startId:'half_guard_bottom', targetId:'back_control', origin:'pick'}` → `tour.phase==='ask'`; `tour/reveal` → `'shown'`; `tour/finish` → `idbRows(page,'rehearsal_log')` newest row `mode==='chain'`; `.g-tour-summary` visible; `tour/closeSummary`.
4. `dispatch quiz/start` → `.g-hud` contains "Where does"; `quiz/pick <answer>` → `getState().quiz.results[0].correct === true`.
5. `dispatch lens/toggle` → `.react-flow.is-lens` + `.g-legend` with 4 swatches. `errors.length === 0` after every step.

---

## 8. Ordered tasks (sequential; exclusive file ownership; each: `npm run lint && check && test` green, conventional commit, no file outside the list modified)

Dependency order: T1 → T2 → T3 → T4 → T5 ∥ T6 → T7 → T8. Precondition for T1: Phase 1 T8 landed on `main`.

**Standing rule (all tasks):** `tests/f4-design.test.ts` fails on any `var(--x)` under `src/`
whose name is not declared in `src/app/ui/tokens.css` (`definedTokens()` parses that file only).
Every new custom property is therefore declared in the `:root /* Graph v2 runtime channels */`
block (P2-T3) or the `/* kit: GradeRow */` block (P2-T6), in the same commit that first reads
it — never by editing `tests/f4-design.test.ts`, never by declaring it in `graph.css`, and
never via an inline `style` prop.

| # | Task | Owns | Acceptance |
|---|---|---|---|
| **P2-T1** | Pure learning logic, grades, geometry, camera glide, Dexie v4, harness | `src/shared/srs.ts` (**additive types + preview only, NO scheduling change**: `type Quality = RecallQuality`, `isQuality`, `type PreviewSrs = Pick<SrsStateRow,'ease_factor'\|'interval_days'\|'repetitions'\|'next_review'\|'last_review'>`, `interface GradePreview { advances; intervalDays; label; short }`, row-based `previewGrade(srs: PreviewSrs \| undefined, q, nowIso)` exactly as phase3-learning-loop.md §2.1 specifies), `tests/srs.test.ts` (+ `isQuality` and `previewGrade` parity cases), `learn/{grades,focus,portal,wedges,quiz,tour,ripple,bloom,dim,gaps,tonight}.ts`, `learn/marksRepo.ts`, `motion/camera.ts` (+`glide` only — `freeRect` is ALREADY aligned: `SHEET_INSET`/`sheetInsetPx` mirror the kit's `SHEET_DETENTS`/`sheetVisibleHeight`, parity-pinned at `tests/graph-camera.test.ts:42`; **do not import the kit here** — `motion/camera.ts` must stay React/RF/DOM-free), `src/app/ui/kit/Sheet.tsx` + `tests/sheet.test.tsx` (**§0 rule 6: additive controlled `snap?` prop + `snapTo()` on `SheetHandle`; the `SHEET_DETENTS`/`sheetVisibleHeight` pins stay untouched**), `motion/cluster.ts` (+`totalIn` export), `graphLogic.ts` (+modes/tabs), `graphData.ts` (+`repetitions`), `src/app/screens/graph/encoding.ts`, `tests/graph-encoding.test.ts`, `src/app/db/dexie.ts` (v4), `src/app/screens/today/todayHooks.ts` (+`useFocusAreas`), `tests/helpers/graphHarness.ts`, `tests/graph-{grades,focus,preview,dim,portal,wedges,trail,quiz,tour,ripple,bloom,gaps,tonight}.test.ts` (pure halves), `tests/graph-camera.test.ts` (+), `docs/SPEC.md` §4 (v4 line) | every pure signature in §4 tested; portal no-overlap and wedge inset tests pass on every seed position **and on a synthetic 10-child position**; `previewGrade` parity test; Dexie v4 additive (SPEC §4 note); **`NodeSrsInfo.repetitions` is threaded into `masteryLevel` (`fillFromInterval(srs.intervalDays, srs.repetitions)` — it currently hardcodes `1`) and every `NodeSrsInfo` literal in the repo is updated: run `grep -rn 'NodeSrsInfo' src tests` FIRST (`tests/graph-encoding.test.ts:28` builds a complete literal)**; **`tests/f6a-graph.test.ts` stays green untouched — its fixtures already carry `repetitions`**; **`QUICK_NAV_EMPTY` gains `gaps` and `tonight` entries and `quickNavItems` narrows to `Exclude<QuickNavMode,'all'\|'gaps'\|'tonight'>` (Gaps/Tonight render from `gapItems`/`tonightModel`, not from node groups) — `npm run check` green with no `as` cast**; none of `learn/*.ts` imports React/RF/DOM; Phase 1 suite untouched and green |
| **P2-T2** | Store: slices, aliases, peel, url, keyboard | `graphStore.ts` (§2: `reduceCore` rename, helper exports, `push5` dedupe, types/fields/actions/effects, `PEEL_ORDER`/`peelLayers`, `chain/step` alias, `chainPick ok` → tour, `glide`), `store/helpers.ts` (**new; plan §10.6 — holds every cycle-free private helper moved verbatim out of `graphStore.ts`, imports nothing from `store/*` or `graphStore`; `chainPick` goes to `store/tour.ts` instead**), `store/{slices,enterMode,focus,nav,recall,quiz,tour,lens,bloom}.ts`, `urlState.ts` (+`nav`), `keyboard.ts` (+`keyAction`), `tests/graph-store.test.ts` (+ migrate chain rows), `tests/graph-store-slices.test.ts`, reducer halves of `tests/graph-{focus,preview,trail,recall,quiz,tour,lens,bloom}.test.ts`, `tests/graph-url.test.ts` (+), `tests/graph-keyboard.test.ts` (+), `tests/helpers/graphHarness.ts` (switch to composed `reduce`) | every §2.6 row is one `it` through the harness; §2.1 invariants asserted after every row; composability matrix table; cycle-guard test; property test (qualities are integers 0–5); Phase 1 rows other than chain unchanged; no React/RF/DOM under `store/**`; **`tests/graph-store.test.ts` has an explicit case `deeplink { nav:'tonight', hashId:'entry_to_slx' }` → `quickNav === true && quickNavTab === 'tonight' && selected === 'entry_to_slx'`, and the same for `popstate` (a urlState round-trip test cannot catch the reducer ordering bug)**; **`keyAction`'s arrow fall-through to `keyboardTarget(view, s.selected, key)` is a named case (§5.6)** |
| **P2-T3** | Motion drivers, node/edge components, canvas CSS | `motion/fade.ts`, `motion/pathDraw.ts`, `motion/ripple.ts`, `flowTypes.ts` (+data fields), `nodes/TechniqueNode.tsx` (long-press, masked label, ghost/alt/question/focus classes, `--dim`, ripple host, hover events), `nodes/PositionNode.tsx` (here/focus/answer/hint/pick, `--dim`), `edges/TaperEdge.tsx` (draw + particles paths, routeHidden/preview/hiddenAnswer, trigger label mount point), `overlays/EdgeTriggerLabel.tsx`, `overlays/hoverStore.ts`, `graph.css` `/* phase 2 */` block incl. RM overrides, `src/app/ui/tokens.css` (**extend the EXISTING `:root /* Graph v2 runtime channels — NOT design tokens */` block — grep for that comment, do not trust a line number — with exactly `--dim: 1; --g-free-bottom: 0px; --angle: 0deg; --hop: 0; --ripple: var(--accent);` and nothing else**), `tests/graph-pathdraw.test.ts`, `tests/graph-fade.test.ts`, `tests/graph-nodes.test.tsx` (+), `src/app/ui/motion.ts` (any NEW Phase 2 spring is added here as a named preset like `cameraSpring`), `tests/motion.test.ts` (pin the new preset; the src-wide `type: 'spring'` ban is unchanged) | driver tests green with injected `animate`/timers; RM rules present under both selectors; ripple ring is `::after` transform+opacity (grep test: no `box-shadow` animation in `graph.css`); Phase 1 node tests unchanged; every NEW `var(--x)` any Phase 2 CSS or `style={{'--x': …}}` introduces is declared in that one tokens.css block in the SAME commit (`tests/f4-design.test.ts`'s var()-coverage case parses tokens.css only — declaring it in `graph.css` or inline does NOT satisfy it, and the test is not edited); any new spring lives in `src/app/ui/motion.ts` |
| **P2-T4** | Model, effect runner, canvas wiring | `useGraphModel.ts` (§3.0 via `dimLevel`), `effects.ts` (§5.5; deps `+recordReview, recordRehearsal, marks, root`), `GraphCanvas.tsx` (root classes, `onMoveEnd` → `camera/settled`, `--g-free-bottom` write), `tests/graph-model.test.ts` (+), `tests/graph-store-binding.test.ts` (+) | model flag table green; identity cache unchanged for unrelated ui; binding test proves async returns never dispatch inside `dispatch`, `fade`/`drawPath` before `notify`, ripple skipped under reduced / 3 blooms; `npm run check` green |
| **P2-T5** | Navigation & mastery overlays | `overlays/{PortalRing,Wedges,FocusHud,PreviewChip,HistoryTrail,HoverCard,LensLegend,Blooms}.tsx`, `overlays/OverlayLayer.tsx` (slot + `#g-glow`), `LongPressMenu.tsx` (+Focus), `graph-nav.css`, `tests/graph-overlays.test.tsx` | markup tests green; Wedges zero renders per frame (dev counter); portal chips constant screen size at zoom .5 / 2 (device); menu shows 3 items; Blooms under RM dispatch `bloom/settled` without rendering |
| **P2-T6** | Learning surfaces (parallelisable with T5) | `learn/{RecallCard,RecallHud,QuizHud,QuizSummary,TourCard,TourSummary}.tsx`, `src/app/ui/kit/GradeRow.tsx`, `src/app/ui/tokens.css` (**append ONE `/* kit: GradeRow */` block at the END; touch no earlier block**), `src/app/pwa/haptics.ts` (**additive only**: `HapticKind \|= 'confirm' \| 'complete'`, `HAPTIC_PATTERNS += { confirm: 12, complete: 20 }`; existing kinds and patterns byte-identical — `tests/f4-design.test.ts:721-726` reads the map dynamically and stays green), `src/shared/constants.ts` (**one line**: `GRADE_LABELS[5]` `'Perfect'` → `'Easy'` per plan §3.2), `tests/f5-review.test.ts` (**line 175 only**: `'Perfect'` → `'Easy'`), `graph-learn.css`, `tests/graph-surfaces.test.tsx`, `tests/kit-primitives.test.tsx` (+GradeRow) | markup tests green; RecallCard shows preview lines only after reveal; TourCard header-only at peek; GradeRow is the full phase3 §3.2 G-1..G-8 markup with the gap after 2; **every caption assertion reads `GRADE_LABELS[q]`, never a string literal**; `grep -rn "'Perfect'" src tests` is empty; `grep -c 'k-graderow__btn {' src/app/ui/tokens.css` == 1; RecallCard renders `<GradeRow keyboard={false} …>`; `haptic('confirm')` iff q ≥ 3, nothing on 0–2; all buttons ≥ 44 px; `aria-live` on HUD counters |
| **P2-T7** | Screen integration, toolbar, quick-nav, smoke, docs | `GraphScreen.tsx` (mount all surfaces; effects: marks live query + backfill, bloom detection on visible bake, `visibilitychange`/Activity → `tour/pause\|resume 'hidden'`, sheet-while-tour → pause/resume 'video', key wiring, `?nav=`), `GraphToolbar.tsx` (+3 overflow items), `QuickNav.tsx` (+tabs/props), `smokeHook.ts` (+fields), `scripts/smoke.mjs` (§7.3 — new `idbRows(page, store)` helper next to `idbCount`; blocks numbered `3b`…`3f`), delete `ChainPlayerOverlay.tsx`; `src/app/screens/graph/graph.css` (**remove the `.g-pp-*` block ONLY — the rest of the file belongs to P2-T3**); `tests/f4-design.test.ts` (**remove the `[GRAPH_CSS, '.g-pp-cue']` row from the accent-text pin list at :455 in the SAME commit; the `.rv-*` rows stay untouched**); `src/app/screens/technique/TechniqueSheet.tsx` and `src/app/screens/technique/TechniqueDetail.tsx` (**owner decision O3 — two ADDITIVE optional props only: `initialTab?: TechniqueTab` threaded into `TechniqueDetail`'s `useState<TechniqueTab>('steps')` initialiser, and `headerExtra?: ReactNode` rendered in the sheet header; every existing call site and the standalone `/technique/:id` route behave byte-identically. This is the owner for §3.6's recall toggle in the sheet header and §3.8's ▶-opens-the-Video-tab, and it is the same pair of files as phase1-graph-core.md §1's sheet-nesting CORRECTION — re-read them before editing**), `docs/SPEC.md` §7 (modes, 4/1 map, `'chain'` reuse, preview caveat), `docs/graph-v2-checklist.md` (Phase 2 device rows: RM pass per §5.3 row, 10-min nudge, offline grade, Android back peel order, real-SRS-data check RISK-12, rotation mid-tour, **masked label unreadable at Detail tier on the phone at 100 % and 200 % OS text scaling (§3.6)**, **tour route distinguishable inside an all-A-game cluster, light and dark (§5.2 accent ownership, owner decision O5)**), `README.md` graph paragraph | `npm run smoke` green; `grep -rn 'g-pp-' src` is empty; `npm test` green without weakening any other f4-design case; learning-loop acceptance (plan §7): Tonight → tour → grade → Review next morning shows the state; `review_log`/`rehearsal_log` rows from every surface validate against `syncMutationSchema` (no dead letters) in a two-device sync check; device checklist filled; one camera motion per tour step; grade appears in `review_log` with `advances` per `canAdvanceSrs` |
| **P2-T8** | Concept overlay multi-select (§3.13; owner decision O2 — settles plan §4.6 / Phase 1 item 7 / OQ-11) | `FilterSheet.tsx` (concept chips become multi-select toggles: `aria-pressed`, selected-first within each `LAYER_NAMES` group, "Clear concepts" when ≥ 1, counts and universals-pinned order unchanged), `urlState.ts` (`?concept=a,b` — `DeepLink.conceptIds: readonly string[]`; `parseDeepLink` splits on `,`, `decodeURIComponent`s and drops empties; `urlForState` writes the sorted ids; a single id round-trips byte-identically to the Phase 1 link), `graphLogic.ts` (`GraphFilterState.conceptId: string` → `conceptIds: readonly string[]`; `conceptMatchIds(ids, concepts)` returns the UNION; `composedMatchIds` still intersects search ∩ concept-union ∩ type — the single dim channel is unchanged), `graphStore.ts` (`filters/concept { ids: readonly string[] }`, sorted + de-duplicated in the reducer; `selectAppliedFilters`/`selectDimIds` follow), `useGraphModel.ts` and `GraphScreen.tsx` (**only** the `conceptIds` plumbing and the `?concept=` deep-link wiring), `GraphToolbar.tsx` + `TechniqueSheetHost.tsx` (**only** the `onConcept` signature `(conceptId: string)` → `(conceptIds: readonly string[])`), `tests/graph-url.test.ts` (+), `tests/graph-store.test.ts` (+), `tests/f6a-graph.test.ts` (+ `composedMatchIds` union ∩ search ∩ type cases), `tests/graph-filters.test.tsx` (new: FilterSheet markup + toggle/clear), `docs/SPEC.md` §7 (concept-filter sentence) | `?concept=a,b` parses, round-trips and survives `popstate`; a single-id link is byte-identical to Phase 1's; two concepts dim the union's complement, never the intersection's; adding a concept never clears `search`/`type` (and vice versa); non-matching nodes dim to `DIM.node` 0.15 / edges `DIM.edge` 0.10 — **no 0.35 floor anywhere** (plan §3.1 one ladder); chips are ≥ 44 px with `aria-pressed`; `grep -rn 'conceptId' src/app/screens/graph` shows no remaining single-id field; `npm run check` green with no `as` cast; every Phase 1 and Phase 2 suite stays green |

---

## 9. Open questions for the owner (defaults in bold)

1. **Binary map Got it → 4 / Missed → 1** with long-press GradeRow override (RISK-4). Alternative: 3-button Missed/Hard/Got it (1/3/4). Default: **binary + override**.
2. Recall scope: grade any node (mass review-ahead possible, made visible by `previewGrade` + "logged only" counts) vs a "Due + new only" toggle. Default: **any node, no gate** (parity with the self-test); a scope toggle is a one-boolean follow-up.
3. Sure/Unsure calibration pill on the ask card + calibration line in the Done toast (P8, session-only, no schema). Default: **ship** (optional tap; drop if it crowds the card on device).
4. Tour completion logging: `rehearsal_log` only when ≥ 1 step revealed, duration minus paused time, `technique_id = steps[0].tech` for Tonight tours. Deviates from Phase 1 wall-clock parity. Default: **honest duration**.
5. `'chain'` reused as the rehearsal mode for flow rehearsal (no enum/schema change; quiz logs nothing). Default: **reuse**.
6. **Resolved (plan §10.6):** helpers move to `store/helpers.ts` (mechanical, verbatim) so there is no cycle to tolerate; `chainPick` goes to `store/tour.ts` instead, because Phase 2 makes it call `reduceTour`. The cycle-guard test stays as a regression net.
7. `chain/step` kept as an alias (Phase 1 tests migrate: completion is now reveal + next → summary). Default: **alias**.
8. Ripple after `review/recorded` (≤ 300 ms latency, never lies) vs optimistic on tap. Default: **after recorded**.
9. Per-tap toasts in recall replaced by the inline HUD line + `lastOutcome`. Default: **inline only**.
10. Long-press on a position while focused = path preview (menu unreachable for other positions during focus). Default: **preview**; the menu stays reachable on the focus node itself.
11. **Resolved (owner decision O2): concept overlay multi-select ships in this phase as `P2-T8`** (§3.13, §8) — `?concept=a,b`, multi-select chips, concept-union ∩ search ∩ type. It is no longer "out of scope" (§3), no longer "a small follow-up after T7" here, and no longer deferred by phase1-graph-core.md §7 or plan §10.11. The old "0.35 floor" is superseded by plan §3.1's one dim ladder: non-matching nodes 0.15, edges 0.10 (`DIM.node`/`DIM.edge`).
12. Bloom uses SVG `r` animation on ≤ 3 elements (not transform). Default: **accept**.
13. Gaps "Add technique" secondary action depends on unverified `/capture?position=` prefill (RISK-7). Default: **omit**.
14. `graph_marks` backfill as a first-run effect keyed on `syncMeta['graph_marks_seeded']` (fresh install seeds nothing). Default: **effect, not `upgrade()`**.
