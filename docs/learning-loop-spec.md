> **Historical snapshot — frozen at the end of Phase 3, not maintained.** It names code later phases deleted; `docs/SPEC.md` is the live contract, and repo-wide greps for retired names exclude this file (`--exclude=learning-loop-spec.md`).

> Repo copy of the judged Phase 3 spec (source: ~/.claude/plans/matmind-specs/phase3-learning-loop.md), copied verbatim by P3-T1.
> The owner decisions in design plan §11 (~/.claude/plans/i-want-to-substantially-tender-cray.md) WIN over this text wherever they differ (all thirteen §8 defaults accepted; the one change, `drillHrefs().tonightHref` = `/graph?nav=tonight#<rawId>` for Today's drill card, is already folded into D12 / §2.2 / OQ-8).
> Line references below predate Phase 1 T4–T8 and Phase 2 and are stale — grep for the named selector, heading or call expression instead.

# Phase 3 implementation spec — Review / Today / Rehearse / Technique detail (authoritative)

Synthesised 2026-09-16 from the judged designs: base = `design-testability.md` (8.2 / 8.5), grafts from
`design-learning.md` and `design-polish.md` per both judges' `bestIdeasToGraft`, contradictions with
`facts-*.md` fixed. Ground truth was verified read-only at HEAD c7ae5e4 (**now STALE — re-verify, see below**) + the in-flight graph worktree
(`src/app/screens/graph/**` — **Phase 3 never touches it**). **Phases 0–2 HAVE landed.**
`src/app/ui/kit/GradeRow.tsx`, `src/app/screens/graph/learn/**`, `?nav=tonight`,
`src/shared/srs.ts`'s `previewGrade`/`Quality`/`isQuality` and `todayHooks.useFocusAreas`
already exist — read them before writing; every §1 row marked **new** for those paths means
**extend**. Re-verify ground truth at the current HEAD (`git -C ~/bjj-app log --oneline -5`),
never at c7ae5e4, and never address a file by line number (§1.8, §7 and D3/D7 anchors have
shifted — grep instead).

Vitest runs in **plain node** (no `test.environment` in `vite.config.ts`, no vitest config, no
`@vitest-environment` pragma anywhere): `window`, `document`, `matchMedia` are undefined in every test; markup
tests use `renderToStaticMarkup` (pattern: `tests/f6b-technique.test.tsx`, `tests/icons.test.tsx`).

## 0. Decisions (settled; do not relitigate)

| # | Decision | Source |
|---|---|---|
| D1 | **Already landed in Phase 2 P2-T1 — verify only.** `previewGrade`, `Quality`, `isQuality`, `PreviewSrs` and `GradePreview` live in `src/shared/srs.ts` with a **row-based** input (`Pick<SrsStateRow,…>`); `learn/grades.ts` re-exports them and holds only the `NodeSrsInfo → PreviewSrs` adapter `previewGradeFor`. P3-T1 must NOT create a second copy; if `short` or a row-based case is missing, add it to `src/shared/srs.ts` in place. `sm2.ts` imports only constants/types → no cycle. | consensus, REQ-grade-9/10 |
| D2 | `GRADE_LABELS[5]` `'Perfect'` → `'Easy'` **already done in Phase 2 P2-T6 (it ships the grade row, so it cannot ship the old caption) — verify only**: `grep -rn "'Perfect'" src tests` is empty and `tests/f5-review.test.ts:175` reads `'Easy'`. f6b pins length only; the worker rubric wording is independent. | plan §3.2, OQ-1 |
| D3 | Review front/back stay **conditional** (technique name NEVER in the DOM before reveal; exactly one button named exactly "Reveal" for the smoke script's `page.getByRole('button', { name: 'Reveal', exact: true })` call inside its `// ── 2. Review` block — grep for it, the line number moves when Phase 2 appends steps); the back is wrapped in `<Reveal revealed>` for the shared blur enter. The masked `Reveal` variant is used only by the self-test. | testability §8.1 |
| D4 | Recall line always mounted (offline too); AI check only when `online && aiEnabled && text.trim() !== ''`; header `Toggle` / `recallMode` / `rv-recall-toggle` deleted. | REQ-recall-1..5, OQ-10 |
| D5 | Grade haptics live in `GradeRow` only: `haptic('confirm')` (12 ms) iff q ≥ 3; nothing on 0–2. `HAPTIC_PATTERNS += { confirm: 12, complete: 20 }` **already landed in Phase 2 P2-T6 — P3-T1 verifies they exist and does not re-add them**. Callers stop vibrating — **except inside `src/app/screens/graph/**`, which Phase 3 cannot edit: Phase 2 owns that reconciliation (phase2 §6) by dropping the haptic effect from the `recall/grade` and `quiz/pick` rows, so a GradeRow grade never double-vibrates. Direct Got-it/Missed taps are not GradeRow and keep their own haptic.** | REQ-grade-5, OQ-2 |
| D6 | Interval previews render only inside `GradeRow`, which mounts only after reveal → structurally impossible on the front. | P1 |
| D7 | GradeRow digit keys: `document.addEventListener('keydown', h, { capture: true })` + `stopPropagation` — the graph's Escape handler is a **document bubble** listener (grep `addEventListener('keydown'` in the graph screen — the `:792` anchor is in the pre-flip `GraphScreenLegacy.tsx`), so only capture pre-empts it (REQ-tech-8) without touching `graph/`. | polish |
| D8 | Weeks-on-track: forward walk, one automatic repair per 4 weeks, **`reachable = active + remainingDays − (todayActive ? 1 : 0) ≥ target`** (fixes the facts §6 double-count of today). W is derived, never persisted → no migration, no reset on upgrade. `computeStreak` + its tests kept; `useStreak` kept in `todayHooks.ts` (deprecated, no consumer after T4); Phase 4 deletes it. | learning + testability |
| D9 | `fadingAreas` mean is over **reviewed techniques only** (`repetitions > 0`); returns `{ areas, evaluated }` tri-state (panel absent / "nothing fading" / rows). | testability, facts-today §7a |
| D10 | Interleave opt-in: effective `mix = ?mix param ?? stored preference` **read without writing the URL on mount**; "Mix positions" chip only on the zero-due EmptyState and the summary (never in the card flow); `sessionKey` includes `mix/cap/ids`; single-position rescue links omit `mix=1`. | learning D10 |
| D11 | `?ids` is a **repeated** query param (`getAll('ids')`); `sessionKeyFor` joins sorted ids with `','`. | testability + judge fix |
| D12 | **Superseded by plan §11.** Graph deep links are isolated in `drillHrefs()`, which now returns BOTH `graphHref = '/graph#<rawId>'` (Review summary, R-11) and `tonightHref = '/graph?nav=tonight#<rawId>'` (Today drill card, T-5). `?nav=tonight` alone carries no node id, so it never replaces the hash. Owned by P3-T1. | plan §11 |
| D13 | PETTLEP lines are a separate table; `PHASES` byte-identical; `pettlepIndexAt(promptIdx, legacyCount, pettlepCount) = floor(promptIdx·pettlepCount/legacyCount)` (each imagery line once per phase, monotone, last reachable, legacy cadence untouched); "Imagery cues" toggle default on. | polish |
| D14 | Countdown ring: `stroke={6}`, arc `transition: stroke-dashoffset var(--dur-tick, 1000ms) linear` with `--dur-tick: 0ms` under both RM selectors; in-ring clock `font-size: min(var(--fs-countdown), 96px)`; the prepare digit keeps the full token. | polish, facts-today risk 7 |
| D15 | `useWallClock()` (visibility + local-midnight timer, lifted verbatim from `TodayScreen.tsx:79-113`) shared by Today and TabBar so `useDueCount(nowIso)` re-evaluates at midnight. | polish/testability |
| D16 | `createSetting<T>(key, parse, serialize)` factory for `weeklyTarget` (clamp 1–7, default 5), `reviewMix` (default off), `rehearsePettlep` (default on). | polish |
| D17 | `Reveal` gains additive `compact` + `ariaLabel` props; `StatRing` gains `stroke?`, `labelClassName?`, `label: ReactNode`; kit `CountUp` uses `useTransform` (no per-frame setState), instant under `useReducedMotionConfig()`. | polish |
| D18 | `useFinePointer()` via `useSyncExternalStore` with server snapshot `false` and a `typeof window.matchMedia` guard — mandatory because tests run in plain node. | learning |
| D19 | Copy guard: no `lost / broke / broken / missed your streak / streak ended / 🔥` in Today, week and summary copy; no fire icon anywhere. String-table test. | P11, REQ-summary-9 |
| D20 | Freeze effect no longer gates on any streak/week hook (`Session = { key; cards }`). | judge fix |
| D21 | The **markup-testable seams** are exported presentational components: `ReviewCardFront` / `ReviewCardBack`, `TodayView`, `RehearseSession` — no test-only props. | this spec |

---

## 1. Module map (new / extended files, exact exports)

### 1.1 Shared (`src/shared`)

| File | Status | Exports added |
|---|---|---|
| `src/shared/srs.ts` | **verify, then extend only what is missing** (D1: Phase 2 P2-T1 already landed these) | `type Quality = RecallQuality`; `isQuality(q: unknown): q is Quality`; `type PreviewSrs = Pick<SrsStateRow,'ease_factor'\|'interval_days'\|'repetitions'\|'next_review'\|'last_review'>`; `interface GradePreview { advances: boolean; intervalDays: number \| null; label: string; short: string }`; `previewGrade(srs: PreviewSrs \| undefined, q: Quality, nowIso: string): GradePreview` |
| `src/shared/situation.ts` | **new** | `interface Situation { kind: 'trigger' \| 'fallback'; when: string \| null; text: string; hint: string \| null }`; `situationFor(t: Pick<TechniqueRow,'trigger'\|'type'>, positionName: string): Situation`; `ifThenLine(t: Pick<TechniqueRow,'trigger'\|'name'>, positionName: string \| null): string`; `interface DrillHrefs { rehearseHref: string; graphHref: string; tonightHref: string; techniqueHref: string }`; `drillHrefs(techniqueId: string): DrillHrefs` |
| `src/shared/constants.ts` | edit (`GRADE_LABELS[5]` is **already** `'Easy'` from Phase 2 — verify, do not re-edit) | `GRADE_LABELS = ['Blackout','Wrong','Almost','Hard','Good','Easy'] as const`; `DEFAULT_WEEKLY_TARGET = TRAINING_DAY_INDICES.length + 1` (= 5); `WEEKLY_TARGET_MIN = 1`; `WEEKLY_TARGET_MAX = 7` |

### 1.2 App-wide (`src/app`)

| File | Status | Exports |
|---|---|---|
| `src/app/pwa/haptics.ts` | **verify only** (D5: Phase 2 P2-T6 already added both) | `HapticKind = 'tick' \| 'confirm' \| 'complete' \| 'success' \| 'warn'`; `HAPTIC_PATTERNS` `confirm: 12, complete: 20` present and every existing kind byte-identical |
| `src/app/ui/useWallClock.ts` | **new** | `useWallClock(): Date` — `useState(() => new Date())` + the visibilitychange/midnight effect lifted verbatim from `TodayScreen.tsx:79-113` (delay `min(max(nextMidnight − now, 1000), 3_600_000)`) |
| `src/app/ui/hooks/useFinePointer.ts` | **new** | `useFinePointer(): boolean` — `useSyncExternalStore(subscribe, () => mq?.matches ?? false, () => false)` on `matchMedia('(hover: hover) and (pointer: fine)')`; `mq` is `null` when `typeof window === 'undefined' \|\| typeof window.matchMedia !== 'function'` |
| `src/app/screens/settings/settingsStore.ts` | extend | `createSetting<T>(key: string, parse: (raw: string \| null) => T, serialize: (v: T) => string): { key: string; get(): T; set(v: T): void; subscribe(fn): () => void; use(): T }` (localStorage + in-memory fallback + `storage` event, same pattern as `AI_ENABLED_KEY`; `use()` = `useSyncExternalStore(subscribe, get, () => parse(null))`); `clampWeeklyTarget(raw: unknown): number` (integer 1–7, else `DEFAULT_WEEKLY_TARGET`); `weeklyTarget = createSetting('matmind.weekly-target', raw => clampWeeklyTarget(raw), String)`; `reviewMix = createSetting('matmind.review-mix', raw => raw === '1', v => v ? '1' : '0')`; `rehearsePettlep = createSetting('matmind.rehearse-pettlep', raw => raw !== '0', v => v ? '1' : '0')`. Existing `getAiEnabled/setAiEnabled/useAiEnabled/AI_ENABLED_KEY` untouched (may be re-implemented on the factory only if the storage-event behaviour is identical). |

### 1.3 Kit (`src/app/ui`)

| File | Status | Exports / props |
|---|---|---|
| `src/app/ui/kit/GradeRow.tsx` | **extend** (Phase 2 P2-T6 created it with the full §3.2 G-1..G-8 markup, tint classes, `GRADE_LABELS` captions incl. `'Easy'`, the `confirm` haptic and `keyboard`; this task adds only `suggested` / `disabled` / `ariaLabel` / `enter` behaviour and the interval-preview slot) | `interface GradeRowProps { onGrade: (q: Quality) => void; hint?: (q: Quality) => string \| null; suggested?: Quality \| null; disabled?: boolean; autoFocus?: boolean; ariaLabel?: string /* 'Grade 0 to 5' */; keyboard?: boolean /* true */; enter?: boolean /* true */ }`; `GradeRow(props)` |
| `src/app/ui/kit/CountUp.tsx` | **new** | `interface CountUpProps { value: number; durationS?: number; className?: string }`; `CountUp(props)` |
| `src/app/ui/kit/Reveal.tsx` | extend (additive) | `RevealProps += { ariaLabel?: string /* aria-label on .k-reveal__veil */; compact?: boolean /* adds .k-reveal--compact (min-height 56px) */ }`; default markup unchanged (existing kit test green) |
| `src/app/ui/kit/StatRing.tsx` | extend (additive) | `StatRingProps.label: ReactNode` (was `string`); `+ stroke?: number` (default = existing `max(6, round(size/15))`); `+ labelClassName?: string` (when set, the inline `fontSize` is omitted and the class appended to `.k-ring__label`); accessible name = `ariaLabel ?? (typeof label === 'string' ? label : '')` — callers passing a node MUST pass `ariaLabel` |
| `src/app/ui/icons.tsx` | extend | `+ Minus` (Lucide) |
| `src/app/ui/tokens.css` | extend — **(a)** EXTEND the existing `/* kit: GradeRow */` block in place (Phase 2 P2-T6 created it; grep for it, never append a second `.k-graderow` block); **(b)** append ONE `/* phase 3 kit */` block at the END; **(c)** add `--dur-tick: 0ms` inside the two EXISTING reduced-motion blocks, located by selector. Re-read the file at the current HEAD first. | `.k-graderow*` additions only; `.k-reveal--compact`; `.k-tab { position: relative }`; `.k-tab__badge`; `--dur-tick`; **`--rh-phase-color: var(--accent)`** (read by P3-T6's `rehearse.css`; `tests/f4-design.test.ts` parses only `tokens.css`, so an inline `style="--rh-phase-color: …"` does NOT satisfy the var()-coverage guard) — **and any other new custom property any later Phase 3 task reads: they are ALL declared by P3-T3** |

### 1.4 Review (`src/app/screens/review`)

| File | Status | Exports |
|---|---|---|
| `reviewLogic.ts` | extend (existing exports unchanged) | `QueueCard.technique += { position_id?: string; type?: string \| null }` (optional); `interface QueueOptions { interleave?: boolean; confusables?: boolean; cap?: number; ids?: readonly string[] }`; `buildQueue<T>(cards, nowIso, all, options: QueueOptions = {})`; `interleave<T extends QueueCard>(sorted: readonly T[], confusables: boolean): T[]`; `SessionPlanArgs<T> += { options?: QueueOptions }`; `interface SessionKeyParts { positionKey: string; all: boolean; mix: boolean; cap: number \| null; ids: readonly string[] }`; `sessionKeyFor(p: SessionKeyParts): string`; `parseCap(raw: string \| null): number \| null`; `cardFront(card: { technique: Pick<TechniqueRow,'trigger'\|'type'>; position: Pick<PositionRow,'name'> }): Situation`; `SessionResult += { aiSuggestedQuality?: number; before?: { status: SrsStatus; intervalDays: number }; trigger?: string \| null; positionName?: string }` (all optional); `interface InsightRow { techniqueId: string; name: string; quality: number; nextReview: string \| null; firstReview: boolean }`; `interface DrillTarget { techniqueId: string; name: string; line: string; source: 'weakest' \| 'suggestion'; hrefs: DrillHrefs }`; `interface SessionInsights { strengthened: InsightRow[]; strengthenedMore: number; faded: InsightRow[]; fadedMore: number; drill: DrillTarget \| null }`; `sessionInsights(results, fallback: { technique: Pick<TechniqueRow,'id'\|'name'\|'trigger'>; positionName: string \| null } \| null, max = 5): SessionInsights`; `agreement(results): { n: number; within1: number } \| null`; `SUMMARY_COPY` (string table, see §3.1) |
| `ReviewCard.tsx` | rewrite front/back | `interface ReviewCardProps { card: CardEntry; aiAvailable: boolean; nowIso: string; onGrade: (p: GradePayload) => void; grading: boolean }`; `ReviewCard`; **exported** presentational `ReviewCardFront(props: { card; text: string; onText; aiAvailable; aiLoading; onCheck; onReveal; autoFocus })` and `ReviewCardBack(props: { card; recalled: string; ai: AiState; nowIso; onGrade: (q: Quality) => void; grading; autoFocus })` |
| `ReviewScreen.tsx` | edit | default export unchanged |
| `review.css` | edit | new `.rv-situation*`, `.rv-ask`, `.rv-recall-line`, `.rv-said`, `.rv-insights*`, `.rv-drill*`, `.rv-week` rules; delete `.rv-grades*`, `.rv-grade*`, `.rv-think`, `.rv-recall`, `.rv-recall-toggle`; **keep** `.rv-graph-link`, `.rv-stat__link`, `.rv-ai__head strong` with `color: var(--accent-text)` (pinned by `tests/f4-design.test.ts:451-457`) |

### 1.5 Today (`src/app/screens/today`) + shell

| File | Status | Exports |
|---|---|---|
| `todayLogic.ts` | extend (existing exports unchanged) | `TodayInputs += { inbox?: InboxItemRow[] }` (optional); `weekKey(dayKey: string): string`; `weekDayKeys(weekKey: string): string[]`; `interface WeekProgress { weekKey: string; active: number; target: number; remainingDays: number; todayActive: boolean; reachable: boolean; onTrack: boolean }`; `weekProgress(days: ReadonlySet<string>, today: Date, target: number): WeekProgress`; `interface WeeksOnTrack { weeks: number; progress: WeekProgress; repairedWeeks: number }`; `weeksOnTrack(days, today, target, maxWeeks = 52): WeeksOnTrack`; `weekLine(w: WeeksOnTrack): string`; `WEEK_COPY` (string table); `interface FadingArea { positionId: string; name: string; meanR: number; reviewedCount: number; dueCount: number; totalCount: number; rescueHref: string }`; `fadingAreas(inputs: SuggestionInputs, nowIso: string, n = 3, threshold = 0.9): { areas: FadingArea[]; evaluated: number }`; `isMorning(now: Date): boolean`; `interface YesterdayCapture { kind: 'inbox' \| 'technique'; id: string; title: string }`; `interface YesterdaysCaptures { count: number; items: YesterdayCapture[]; reviewHref: string \| null; inboxHref: string \| null }`; `yesterdaysCaptures(inbox: readonly InboxItemRow[], techniques: readonly TechniqueRow[], positions: readonly PositionRow[], now: Date): YesterdaysCaptures \| null`; `interface DrillPlan { techniqueId: string; name: string; line: string; kind: 'trigger' \| 'fallback'; cue: string \| null; due: boolean; aGame: boolean; hrefs: DrillHrefs }`; `drillPlan(s: RehearseSuggestion \| null): DrillPlan \| null`; `TodayModel += { week: WeeksOnTrack; weekLine: string; drill: DrillPlan \| null; fading: { areas: FadingArea[]; evaluated: number }; yesterday: YesterdaysCaptures \| null }` (`streak` kept, `@deprecated`); `buildTodayModel(inputs: TodayInputs, now: Date, target: number = DEFAULT_WEEKLY_TARGET): TodayModel` |
| `todayHooks.ts` | extend (additive; **`useFocusAreas` is ALREADY here from Phase 2 P2-T1 — keep it exported verbatim with an unchanged signature; it is the only data source for the graph's Quick-nav Tonight tab, which Phase 3 must not touch**) | `useDueCount(nowIso: string): number \| undefined`; `useWeekProgress(): WeeksOnTrack \| undefined`; `useStreak` kept (`@deprecated`, no consumer after T4); `useRehearseSuggestion` unchanged |
| `TodayScreen.tsx` | edit | default export (container: `useLiveQuery(loadTodayInputs)`, `useWallClock()`, `weeklyTarget.use()`); **exported** `TodayView({ model, now, training, onNavigate })` presentational; `loadTodayInputs` adds `inbox: db.inbox_items.where('created_at').aboveOrEqual(new Date(Date.now() − 2 d).toISOString()).toArray()` (still one live query) |
| `today.css` | **new** | `td-*` BEM, v2 tokens only |
| `src/app/ui/layout/TabBar.tsx` | edit | Review slot badge |
| `src/app/screens/settings/SettingsScreen.tsx` | edit | "Weekly target" row |

### 1.6 Rehearse (`src/app/screens/rehearse`)

| File | Status | Exports |
|---|---|---|
| `rehearseLogic.ts` | extend (`PHASES`, `promptIndexAt`, `buildTimeline`, `locate`, `formatClock` untouched) | `PETTLEP_PROMPTS: Readonly<Record<string, readonly string[]>>` (keyed by `PHASES[i].name`, 3 lines each); `pettlepIndexAt(promptIdx: number, legacyCount: number, pettlepCount: number): number`; `pettlepLine(phaseName: string, promptIdx: number): string \| null`; `countdownTone(remainingS: number): 'text' \| 'accent'`; `tickElapsed(elapsedMs: number, deltaMs: number): { elapsedMs: number; seconds: number }` |
| `RehearseScreen.tsx` | edit | default export unchanged; **`RehearseSession` becomes a named export** (props `+ pettlep: boolean`) |
| `rehearse.css` | **new** | `rh-*` BEM, v2 tokens only |

### 1.7 Technique detail

| File | Status | Change |
|---|---|---|
| `src/app/screens/technique/StepsTab.tsx` | edit | `StepsTabProps += { srs: PreviewSrs \| undefined }`; `Reveal` per block; `GradeRow` after all revealed |
| `TechniqueDetail.tsx` | edit | passes `srs={detail.srs}` at L185 |
| `FlowTab.tsx` | edit | priority 2 → `Badge` |
| `technique.css` | edit | delete `.t-veil*`, `.t-rate__btns`, `.t-rate__btn*`, `.t-pri-badge`, `.t-pri-badge--b`; `.t-tabbody { min-height: 0 }`; `+ .t-reveal` spacing |
| `src/app/screens/library/LibraryPositionScreen.tsx` | edit | `PriorityMark` priority 2 → `Badge` |

### 1.8 Tests and docs

New: `tests/settings-store.test.ts`, `tests/copy-lint.test.ts`, `tests/f5-review-card.test.tsx`, `tests/f4-today-screen.test.tsx`, `tests/f9-rehearse-screen.test.tsx`. Extended: `tests/srs.test.ts`, `tests/f5-review.test.ts`, `tests/f4-today.test.ts`, `tests/f9-rehearse.test.ts`, `tests/kit-primitives.test.tsx`, `tests/f4-design.test.ts`, `tests/f6b-technique.test.tsx`. Docs: `docs/SPEC.md` §7 — locate every target with `grep -n`, NEVER by line number (Phase 1 T7/T8 and Phase 2 P2-T7 expand §7's Graph bullet ahead of the self-test and Rehearse anchors): the `- **Today` bullet, the `- **Review` bullet, the self-test sentence inside the `- **Technique detail**` bullet, the `- **Rehearse` bullet and the tab-bar paragraph under `## 7.`. §7's sub-sections are disjoint per task (P1-T1 §1/§4 · P2-T1 §4 · P1-T7/T8 + P2-T7 the Graph bullet · P3-T7 the five above), so anchors are the whole fix. `scripts/smoke.mjs` unchanged (verify only).

---

## 2. Pure logic — signatures and semantics

### 2.1 `previewGrade` (`src/shared/srs.ts`)

```ts
export type Quality = RecallQuality;                      // 0|1|2|3|4|5 (types.ts:311)
export function isQuality(q: unknown): q is Quality        // typeof q === 'number' && Number.isInteger(q) && q >= 0 && q <= 5
export function previewGrade(srs: PreviewSrs | undefined, q: Quality, nowIso: string): GradePreview
//  advances     = srs === undefined || srs.next_review <= nowIso || srs.last_review === null || !isSameLocalDay(srs.last_review, nowIso)
//  intervalDays = advances ? scheduleReview(q, srs?.ease_factor ?? SM2_DEFAULT_EASE, srs?.interval_days ?? 0, srs?.repetitions ?? 0).intervalDays : null
//  label        = advances ? `→ ${intervalDays} d` : 'logged only — reviewed today'   // Phase 2 contract (phase2-spec §4.7)
//  short        = advances ? `→ ${intervalDays} d` : 'logged only'                    // fits six columns; `label` goes in title/aria
```
Mirrors `canAdvanceSrs` with `last_review` standing in for "graded today". Known limit (document in SPEC §7): a `last_review` pulled from the other device today reads "logged only" while local `canAdvanceSrs` (no local rows) advances. The preview is labelled and always replaced by `RecordReviewResult` (REQ-grade-11). Only `isQuality` values ever reach `recordReview` (REQ-grade-12).

### 2.2 `situationFor` / `ifThenLine` / `drillHrefs` (`src/shared/situation.ts`)

```ts
situationFor(t, positionName)
//  trigger.trim() !== '' → { kind:'trigger',  when: trimmed, text: `When: ${trimmed}`, hint: null }
//  else                  → { kind:'fallback', when: null,    text: `From ${positionName} — which technique?`, hint: t.type ?? null }
ifThenLine(t, positionName)
//  trigger.trim() !== '' → `When ${trimmed}, ${t.name}`   else → `From ${positionName ?? 'your position'}, ${t.name}`
drillHrefs(id) → { rehearseHref: `/rehearse/${encodeURIComponent(id)}`, graphHref: `/graph#${id}`, tonightHref: `/graph?nav=tonight#${id}`, techniqueHref: `/technique/${encodeURIComponent(id)}` }
//  RAW id in the hash (§7 URL safety). `?nav=tonight` (shipped by Phase 2) opens the QuickNav
//  Tonight tab and carries NO node identity, so the hash is what focuses the drilled technique —
//  the two compose (`tests/graph-url.test.ts` covers `?nav=` with `#id`). `tonightHref` is used
//  ONLY by Today's drill card (T-5); the Review session summary (R-11) keeps `graphHref`,
//  because it is not Tonight-origin. Owned by P3-T1 (plan §11); `DrillHrefs` gains the field.
```

### 2.3 `buildQueue` / `interleave` / `planSession` / `sessionKeyFor` (`reviewLogic.ts`)

```ts
buildQueue(cards, nowIso, all, options = {})
//  pool   = options.ids !== undefined ? cards.filter(c => idSet.has(c.technique.id))      // "all" semantics: non-due included; unknown ids ignored
//         : all ? cards : cards.filter(c => isCardDue(c, nowIso))
//  sorted = existing order (queueSortKey asc — '' first — then technique.name)            // UNCHANGED
//  mixed  = options.interleave ? interleave(sorted, options.confusables === true) : sorted
//  return options.cap !== undefined && options.cap > 0 ? mixed.slice(0, options.cap) : mixed   // never mutates the input
interleave(sorted, confusables)
//  pool = [...sorted]; out = []
//  while (pool.length) { prev = out.at(-1); i = -1
//    if (prev && confusables) i = pool.findIndex(c => posOf(c) !== posOf(prev) && c.technique.type != null && c.technique.type === prev.technique.type)
//    if (i < 0 && prev)      i = pool.findIndex(c => posOf(c) !== posOf(prev))
//    if (i < 0) i = 0
//    out.push(pool.splice(i, 1)[0]) }
//  posOf(c) = c.technique.position_id ?? ''   (missing position_id ⇒ never "same" as a real one; two missing ⇒ same '')
planSession(args)  // body changes by ONE token: buildQueue(emission.cards, nowIso, all, options); every guard unchanged (null on no emission / stale positionKey / same activeSessionKey / empty queue)
sessionKeyFor({ positionKey, all, mix, cap, ids }) = `${positionKey}::${all ? 1 : 0}::${mix ? 1 : 0}::${cap ?? ''}::${[...ids].sort().join(',')}`
parseCap(raw) = Number.isInteger(n = Number(raw)) && n > 0 ? n : null
```
Guarantees: `buildQueue(cards, now, all)` with no 4th arg is byte-for-byte the existing behaviour (every f5 case green). Frozen-session semantics untouched (`activeSession.cards` never re-sorted; REQ-mix-4). `ids` implies `all` semantics only inside `buildQueue`; the screen's subtitle shows `· review ahead` when `all || ids.length > 0`. Non-due interleaved/`ids` cards are review-ahead — `previewGrade` shows the honest `logged only`/interval per card (facts-review risk 2).

### 2.4 `sessionInsights` / `agreement` / `SUMMARY_COPY` (`reviewLogic.ts`)

```ts
sessionInsights(results, fallback, max = 5)
//  strengthened = results.filter(r => r.advanced && r.quality >= 3).map(row)   (session order; logged-only excluded — nothing changed)
//  faded        = results.filter(r => r.quality <= 2).map(row)                  (advanced OR logged-only — the recall did fail; never labelled "failed")
//  row(r)       = { techniqueId, name: r.techniqueName, quality, nextReview, firstReview: r.before?.status === 'new' }
//  strengthenedMore / fadedMore = max(0, list.length − max); lists are sliced to `max`
//  weakest      = lowest quality, first among ties (== summarizeSession(results).weakest)
//  drill        = weakest && weakest.quality < 3 ? { techniqueId, name, line: ifThenLine({ trigger: weakest.trigger ?? null, name }, weakest.positionName ?? null), source:'weakest', hrefs: drillHrefs(id) }
//               : fallback ? { …from fallback.technique / fallback.positionName, source:'suggestion' } : null
agreement(results) // rows with aiSuggestedQuality !== undefined; null when none; within1 = count(|quality − ai| <= 1)
SUMMARY_COPY = { title: 'Nice work.', strengthened: 'What strengthened', faded: 'What faded', drill: 'Drill tonight', reviewed: 'reviewed', more: (k) => `+${k} more`,
  loggedOnly: (k) => `${k} logged only (already reviewed today) — schedule unchanged.`,          // verbatim (REQ-summary-4)
  agreement: (a) => `Self vs AI agreement: ${a.within1}/${a.n} within ±1`, firstReview: 'first review', rehearse: 'Rehearse', focusGraph: 'Focus on graph', done: 'Done', keepGoing: 'Keep going — review ahead', mix: 'Mix positions' } as const
```
`summarizeSession` untouched (shape + tests). `SessionResult.before` is filled by the screen from the FROZEN `card.srs`/`card.status` (the honest before-state) and consumed for `firstReview`.

### 2.5 Streak model → weeks on track (`todayLogic.ts`) — exact rule + migration

Definitions (all on `localDayKey` strings; arithmetic via `Date.UTC(y, m, d)` on the key parts — never `Date` math across DST, REQ-week-11):
- `weekKey(dayKey)` = day key of the **Monday** of that ISO week (`dow = (utcDay + 6) % 7`; subtract `dow` days in UTC; format `YYYY-MM-DD`). `weekDayKeys(wk)` = the 7 keys Mon..Sun.
- **Activity day** = local day with ≥ 1 `review_log` row (advances 0 or 1) or ≥ 1 `rehearsal_log` row = exactly `activityDays(reviews, rehearsals)` (unchanged).
- **Target** `T` = `weeklyTarget.get()` (integer 1–7, default `DEFAULT_WEEKLY_TARGET` = 5 = 4 training days + 1).

```ts
weekProgress(days, today, T)
//  todayKey = localDayKey(today); wk = weekKey(todayKey); keys = weekDayKeys(wk); idx = keys.indexOf(todayKey)   // 0 = Monday … 6 = Sunday
//  active = |{ keys[0..idx] } ∩ days|; remainingDays = 7 − idx (INCLUDES today); todayActive = days.has(todayKey)
//  reachable = active + remainingDays − (todayActive ? 1 : 0) >= T      // today is either already counted in `active` or still available — never both
//  onTrack   = active >= T
weeksOnTrack(days, today, T, maxWeeks = 52)
//  thisMonday = weekKey(localDayKey(today)); firstWeek = weekKey(min(days)) (none → { weeks: 0, progress, repairedWeeks: 0 })
//  completed  = contiguous week keys from max(firstWeek, thisMonday − maxWeeks weeks) up to (thisMonday − 1 week), oldest → newest; missing weeks present with a = 0
//  run = 0; lastRepair = null; repaired = 0
//  for (k, week) in completed:  a = |weekDayKeys(week) ∩ days|
//     if (a >= T)                                                            run++
//     else if (a === T − 1 && a > 0 && (lastRepair === null || k − lastRepair >= 4)) { run++; lastRepair = k; repaired++ }   // one automatic repair per 4 weeks; the repaired week counts
//     else                                                                   run = 0                                          // 0 activity, short by ≥ 2, or second short week in the window
//  weeks = min(run + (progress.onTrack ? 1 : 0), maxWeeks + 1)
//  the current week never counts against `weeks` (a miss is counted only once the week completes — graceful until Sunday)
weekLine(w) / WEEK_COPY:
//  !p.onTrack && !p.reachable → `This week: ${a} of ${T} · new week Monday`
//  w.weeks === 0             → `First week — ${a} of ${T} so far`
//  else                      → `${W} week${W === 1 ? '' : 's'} on track · this week ${a}/${T}`
```
Fixtures (T = 5, oldest → newest): `[5,5,5]` + current 2/5 with 4 days left → `weeks 3`, `progress { active 2, target 5, remainingDays 4, reachable true }` (REQ-week-1); current 5/5 → 4 (REQ-week-2); `[5,4,5,5]` → 4, `repairedWeeks 1` (REQ-week-3); `[5,4,5,4,5]` → 1 (REQ-week-4: second short week at index 3 is 2 < 4 weeks after the repair at index 1 → reset; run restarts at index 4); `[5,0,5]` → 1 (REQ-week-5); **Sunday, 4/5 with today active → `reachable false`** (the double-count fix); Sunday 4/5 with today NOT active → `reachable true`; Monday → `remainingDays 7`; target change re-evaluates history (REQ-week-8); a DST-straddling week (2026-03-29, 2026-10-25) has 7 `weekDayKeys` and the right Monday.

**Migration**: nothing is persisted for either model (both derive from the logs) → no data migration. Upgrade path: (a) `TodayModel.streak` stays (deprecated) and `TodayModel.week`/`weekLine` are added; (b) Today and the Review summary stop rendering the day count and render `weekLine`; (c) the weekly-target setting appears (default 5; `localStorage['matmind.weekly-target']`); (d) `useStreak` stays exported with no consumer, deleted in Phase 4. A user with a long daily run sees W = consecutive weeks with ≥ T active days under the repair rule — never a reset to zero. The 366-day window (`loadTodayInputs`) means the oldest evaluated week may be partial and read short; the run simply restarts after it (cap 52 + current, REQ-week-10). `computeStreak` and its three tests are kept verbatim.

### 2.6 `fadingAreas` (`todayLogic.ts`)

```ts
fadingAreas(inputs, nowIso, n = 3, threshold = 0.9)
//  for each alive position with ≥ 1 alive technique: reviewed = alive techniques whose srs.repetitions > 0
//    reviewedCount === 0 → skipped (not started ≠ fading)          // D9: reps-0 cards read r = 1 and would mask decay
//    meanR = mean(retrievability(srsByTech.get(t.id), nowIso)) over reviewed; dueCount = alive techniques with isDue; totalCount = alive techniques
//  evaluated = number of positions with reviewedCount > 0
//  areas = those with meanR < threshold, sorted meanR asc, then totalCount desc, then name.localeCompare; slice(0, n)
//  rescueHref = dueCount > 0 ? `/review?position=${enc}` : `/review?position=${enc}&all=1&cap=6`   // no mix=1 (single position → no-op, REQ-mix-6)
```
Screen mapping (REQ-today-7/8/9): `evaluated === 0` → section absent (fresh seed); `areas.length === 0` → one line "Nothing fading — all areas ≥ 90 %"; else up to 3 rows. `nowIso` MUST come from the `useWallClock()` state, never `Date.now()` inside a live query.

### 2.7 `yesterdaysCaptures` / `isMorning` (`todayLogic.ts`)

```ts
isMorning(now) = now.getHours() < 12
yesterdaysCaptures(inbox, techniques, positions, now)
//  null when !isMorning(now)
//  yKey = localDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() − 1))   // local-calendar step, then the shared key
//  inboxRows = inbox.filter(i => i.deleted_at === null && i.status !== 'discarded' && localDayKey(new Date(i.created_at)) === yKey), newest first
//  techRows  = alive techniques (position alive) with localDayKey(new Date(t.created_at)) === yKey, by name
//  items = [...inboxRows.map(i => ({ kind:'inbox', id, title: firstLine(raw_text, 80) })), ...techRows.map(t => ({ kind:'technique', id, title: t.name }))]; count = items.length; null when 0
//  reviewHref = techRows.length ? '/review?' + techRows.map(t => `ids=${encodeURIComponent(t.id)}`).join('&') : null     // repeated param (D11)
//  inboxHref  = inboxRows.length ? '/inbox' : null
```
Notes: `techniques.created_at` is the merge time, not the capture time (facts-today §6) — accepted; inbox items carry the same-night captures and are listed first. `loadTodayInputs` loads `inbox_items` with `created_at ≥ now − 2 d` (indexed), the filter above does the local-day cut.

### 2.8 `drillPlan` (`todayLogic.ts`)

```ts
drillPlan(s) = s === null ? null : { techniqueId: s.technique.id, name: s.technique.name, line: ifThenLine(s.technique, s.positionName), kind: situationFor(s.technique, s.positionName ?? '').kind,
                                     cue: s.technique.cue?.trim() || null, due: s.due, aGame: s.aGame, hrefs: drillHrefs(s.technique.id) }
```
`pickSuggestion` unchanged — Today's card, the Rehearse default picker and the summary fallback name the same technique.

### 2.9 `buildTodayModel(inputs, now, target = DEFAULT_WEEKLY_TARGET)`

Existing fields and formulas unchanged (`dueCount`, `reviewedTodayCount`, `ringProgress = dueCount === 0 ? 1 : reviewed / max(1, reviewed + due)`, `streak`, `suggestion`, `focusAreas`). Adds `week = weeksOnTrack(activityDays(reviews, rehearsals), now, target)`, `weekLine = weekLine(week)`, `drill = drillPlan(suggestion)`, `fading = fadingAreas(inputs, nowIso)`, `yesterday = yesterdaysCaptures(inputs.inbox ?? [], techniques, positions, now)`. Ring semantics (REQ-today-2): due-today progress only; label `dueCount`; sublabel `due` / `all done`; aria `${due} cards due · ${reviewed} reviewed today`.

### 2.10 Rehearse pure additions (`rehearseLogic.ts`)

```ts
PETTLEP_PROMPTS = {
  'Grip Feel':          ['Feel your stance — knees bent, weight forward, breathing steady.', "Hear the mats, the room, your coach's voice.", 'Notice the calm focus you want when this goes live.'],
  'Step-Through':       ['Your hips are under you. Real time, no fast-forward.', 'The mat is cold under your knee, the gi rough in your palm.', 'Feel the quiet confidence of a rep you own.'],
  'Adversity Response': ['Stay in your body — base wide, chin tucked, breathing.', 'The noise of the room fades; only their weight matters.', 'Notice the frustration and let it pass into curiosity.'],
  'Technique Chaining': ['Move at match speed, first person, eyes on their hips.', 'Hear the timer, the slap of the mat, your own breath.', 'Feel the pleasure of the chain clicking — steady, not rushed.'],
}  // stance / environment / emotion per phase (P10); none of these strings may appear in any PHASES[i].prompts
pettlepIndexAt(promptIdx, legacyCount, pettlepCount) = promptIdx < 0 || pettlepCount <= 0 || legacyCount <= 0 ? -1 : min(pettlepCount − 1, floor(promptIdx * pettlepCount / legacyCount))
pettlepLine(phaseName, promptIdx) = lines = PETTLEP_PROMPTS[phaseName] ?? []; i = pettlepIndexAt(promptIdx, PHASES.find(p => p.name === phaseName)?.prompts.length ?? 0, lines.length); i < 0 ? null : lines[i]
countdownTone(remainingS) = remainingS <= 5 ? 'accent' : 'text'          // callers pass Math.ceil(remaining)
tickElapsed(elapsedMs, deltaMs) = { elapsedMs: e = elapsedMs + max(0, deltaMs), seconds: floor(e / 1000) }   // timestamp-driven; never a tick count
```
`promptIndexAt` keeps the legacy count as its input → cadence identical; the imagery line is a second caption line, never inserted into `phase.prompts` (REQ-reh-1).

### 2.11 Settings (`settingsStore.ts`)

`clampWeeklyTarget(raw)`: `n = Number(raw)`; `Number.isInteger(n) && n >= 1 && n <= 7 ? n : DEFAULT_WEEKLY_TARGET`. `weeklyTarget.use()` re-renders Today and the summary live (REQ-week-8).

---

## 3. Per-screen requirements (Given / When / Then) and UI

### 3.1 Review

**Screen state (`ReviewScreen.tsx`)**
- URL: `position` (as today), `all=1`, `mix` (`'1'`/`'0'`), `cap` (`parseCap`), `ids` (`searchParams.getAll('ids')`). Effective `mix = mixParam !== null ? mixParam === '1' : reviewMix.use()` — **no URL write on mount**. `sessionKey = sessionKeyFor({ positionKey, all, mix, cap, ids })`. `planSession({ …, options: { interleave: mix, confusables: mix, cap: cap ?? undefined, ids: ids.length ? ids : undefined } })`. `Session = { key; cards }`; the freeze effect has no hook gate (D20). `useStreak` import removed; `useWeekProgress()` read for the summary only.
- Header `headerRight`/`Toggle`/`recallMode` removed. Subtitle `${i} / ${total}` + ` · review ahead` when `all || ids.length > 0`.
- `handleGrade` pushes `{ techniqueId, techniqueName, quality, advanced, nextReview, aiSuggestedQuality, before: { status: card.status, intervalDays: card.srs?.interval_days ?? 0 }, trigger: card.technique.trigger, positionName: card.position.name }` from the FROZEN `currentCard`. Toasts verbatim (`logged — next review unchanged (already reviewed today)`, `Could not save the review — try again`).
- `done` effect → `haptic('complete')` (was `success`).
- "Mix positions" `Chip selected={mix}`: on the zero-due EmptyState → toggles `reviewMix` AND writes `?mix` (no session exists, nothing to discard); on the summary → toggles `reviewMix` only; "Keep going — review ahead" navigates with `all=1` and `mix` from the current effective value. The chip is never rendered in the card flow (mid-session discard impossible by construction).

| REQ | Given | When | Then |
|---|---|---|---|
| R-1 | card with non-empty `trigger` | front renders | DOM order inside `.rv-card`: `div.rv-card__position` (position name, `--text-2`) → `p.rv-situation` = `cardFront(card).text` (`--fs-display`, weight 600, wraps; `span.rv-situation__label` "When:" in `--accent-text`) → `p.rv-ask` "What do you do?" → `textarea.k-input.rv-recall-line[rows=2][placeholder="One line: what do you do?"]` → `div.rv-thumb-zone`. The technique name, cue, notes, `k-graderow` and any hint text are **absent from the markup** |
| R-2 | `trigger` null / whitespace | front renders | `p.rv-situation.rv-situation--fallback` = `From <position> — which technique?`; `p.rv-hint` = type when set; name still absent |
| R-3 | any front | — | `autoFocus` on the line only when `useFinePointer()` (phone keyboard must not cover the situation); the line is mounted regardless of `aiAvailable` and survives an online→offline flip (state lives in `ReviewCard`, keyed per card) |
| R-4 | `aiAvailable === false` (offline or AI off) | — | thumb zone = one `Button lg` named exactly **"Reveal"**; never "Check my recall"; the API is never called |
| R-5 | `aiAvailable && text.trim() !== ''` | — | primary `Button lg loading={ai.loading}` "Check my recall" + `Button ghost` "Reveal without checking"; empty text → plain "Reveal" (label switches live) |
| R-6 | AI request fails / offline mid-flight | — | messages verbatim: `AI grading failed — grade yourself below.` / `Offline — AI grading unavailable, grade yourself below.`; card reveals anyway; abort on unmount unchanged |
| R-7 | reveal (button, Enter on the button, or end of `checkRecall`) | `revealed` flips | back = `<Reveal revealed className="rv-answer">` wrapping, in order: `blockquote.rv-said` "You said: …" (only when text non-empty, `--text-2`) → `h2.rv-card__name` (+ `span.rv-gi` " · gi") → `[div.rv-ai-error \| RecallResult]` → `<DecisionTree>` → `[div.rv-cue]` → `Link.rv-graph-link` "View on graph →" (`/graph#<rawId>`, unchanged). Below the Reveal, still in the card and only when revealed: `div.rv-grade-label` "How well did you know this?" + `<GradeRow onGrade suggested={ai.grade?.suggestedQuality ?? null} disabled={grading} autoFocus={finePointer} hint={q => previewGrade(card.srs, q, nowIso).short} />`. Position + situation header stays visible on the back (grade against the question, P8) |
| R-8 | grade tap | — | `ReviewCard.grade()` has NO haptic; payload `{ quality, recalledText: text.trim() \|\| undefined, aiSuggestedQuality? }` (offline too); guarded by `grading` |
| R-9 | smoke | the `// ── 2. Review` block of `scripts/smoke.mjs` (grep, never a line number) | unchanged: one exact "Reveal" → group "Grade 0 to 5" → button `/4\s*Good/` (button text "4Good→ 3 d") → next "Reveal" or `/Session complete\|reviewed/i` (summary sublabel "reviewed") |
| R-10 | summary mounts | motion | `motion.div.rv-summary` `initial {opacity:0, y:16}` → `{opacity:1, y:0}` `springs.ui` (scale dropped); `StatRing size 132 progress={1} label={<CountUp value={count} />} labelClassName="rv-summary__num k-numeral" sublabel="reviewed" ariaLabel={`${count} reviewed`}`; `haptic('complete')` once |
| R-11 | summary content | — | `h2` "Nice work." → **What strengthened** (names + `first review` tag, "+k more") → **What faded** (names; never "failed"/"lost") → **Drill tonight** card (`insights.drill.line`, `Button secondary` "Rehearse" → `hrefs.rehearseHref`, `Link.rv-graph-link` "Focus on graph" → `hrefs.graphHref`) → stats (Cards reviewed · Average quality · Weakest `button.rv-stat__link` · Next due) → `rv-summary__note` logged-only (verbatim, when k > 0) → `Self vs AI agreement` line when `agreement() !== null` → `p.rv-week` = `weekLine(useWeekProgress())` (omitted while undefined; `--text-2 --fs-small`, no icon) → actions Done (`/`) / Keep going (when `!all`) + Mix chip. Summary renders from local results immediately (REQ-summary-6) |
| R-12 | keyboard | back mounted, no text field focused | digits 0–5 grade once (capture listener); Escape untouched; digits typed in the recall line (front) are text (row not mounted) |

**Zero-due EmptyState**: copy unchanged ("All caught up", next due, "Review ahead (n cards)") + Mix chip.

### 3.2 GradeRow (kit)

Markup: `div.k-graderow[role=group][aria-label=ariaLabel ?? 'Grade 0 to 5']` → `div.k-graderow__caps[aria-hidden]` (`span` "Forgot" over 0–2 / `span` "Recalled" over 3–5) → `div.k-graderow__btns` (grid `repeat(3,1fr) var(--sp-3) repeat(3,1fr)`, gap 6 px) with six `button.k-graderow__btn.k-graderow__btn--{fail|fail|fail|hard|good|easy}[.k-graderow__btn--suggested][type=button][data-q=q]` each `span.k-graderow__num`{q} `span.k-graderow__label`{`GRADE_LABELS[q]`} `[span.k-graderow__hint[title=previewGrade.label]]`{hint(q)}, and `span.k-graderow__gap[aria-hidden]` after button 2. Accessible name of button 4 = "4Good→ 3 d" (matches `/4\s*Good/`).

| REQ | Then |
|---|---|
| G-1 | six 48 px (`min-height: 48px; min-width: 44px`) buttons, one row, visible gap 2\|3, captions Forgot / Recalled |
| G-2 | tints (class-driven tokens): `--fail` border `color-mix(in srgb, var(--danger) 45%, var(--border-strong))` + numeral `--danger`; `--hard` same with `--warning`; `--good` border `--positive` + numeral `--positive`; `--easy` filled `background: var(--positive); color: var(--on-accent)` — the row's ONE filled element (contrast row in f4-design, fallback `--on-positive` token if it fails 4.5:1 in either theme); `--suggested` `box-shadow: 0 0 0 2px var(--accent-vivid)` |
| G-3 | keys: `document` capture listener while mounted and `keyboard !== false`; ignored when `disabled`, `e.defaultPrevented`, a modifier is held, or `e.target` matches `input, textarea, select, [contenteditable]`; a digit 0–5 → `preventDefault(); stopPropagation(); onGrade(q)`. **Every consumer inside `src/app/screens/graph/**` passes `keyboard={false}` — the graph owns its own key map (`keyAction`, phase2 §5.6), where `1`/`2` are the focus-degree stepper; a document capture listener would otherwise silently grade on a navigation key with no failing test (Phase 2's keyboard tests exercise the pure reducer, which never sees the swallowed event). P3-T3 cannot edit `screens/graph/**`, so Phase 2 sets the flag at the call site (phase2 §1.1) and P3-T3 only greps to confirm.** |
| G-4 | `haptic('confirm')` iff q ≥ 3; nothing on 0–2 |
| G-5 | `disabled` → all six `disabled`; the pressed one gets `aria-busy` |
| G-6 | `autoFocus` → `buttons[0].focus()` in an effect |
| G-7 | `enter !== false` → wrapper `motion.div` `initial {opacity:0, y:8}` `animate {opacity:1, y:0}` `transition {...tween('base','decel'), delay: 0.06}`; `useReducedMotionConfig()` → opacity only, delay kept |
| G-8 | press `transform: scale(.97)` over `--dur-instant`; no transform under RM |

### 3.3 Today

Container: `inputs = useLiveQuery(loadTodayInputs, [])`, `now = useWallClock()`, `target = weeklyTarget.use()`, `model = buildTodayModel(inputs, now, target)`; spinner / empty-gameplan states unchanged; then `<TodayView model now training onNavigate />`.

| REQ | Given | Then |
|---|---|---|
| T-1 | data present | exactly ONE `.k-numeral` (the due count in the ring); **accent budget (owner decision O4, plan §3.1): within the screen BODY, `container.querySelectorAll('.k-fab, .k-btn--primary, [data-accent-fill]')` has length exactly 1** — the "Review N due" `.k-btn--primary`. The 56 px tab-bar `.k-fab` is chrome and is EXEMPT because it is outside the screen body (render `TodayView` without the tab bar in the test); `dueCount === 0` → `secondary` "Review ahead" (`/review?all=1`) and the ring shows the check. SyncPill, chips, suggestion buttons neutral |
| T-2 | ring | `StatRing size 128 progress={ringProgress} label={<span className="k-numeral">{due}</span>} sublabel={zeroDue ? 'all done' : 'due'} complete={zeroDue} ariaLabel={`${due} cards due · ${reviewed} reviewed today`} onClick` |
| T-3 | section order (class hooks) | `section.td-hero` → `section.td-drill` → `section.td-fading` (when `evaluated > 0`) → `section.td-yesterday` (when `model.yesterday !== null`) → `.td-focus` chips (unchanged behaviour) |
| T-4 | hero | `p.td-week` = `model.weekLine` (`--text-2 --fs-small`, no icon, no Flame import); `p.td-reviewed` "k reviewed today" when > 0 |
| T-5 | `training` | drill card label "Training day — drill plan", else "Mental reps"; body `p.td-drill__line` = `drill.line` (`--fs-title` 600); `Badge variant="star"` "A-game" when `aGame`; `Badge` "due" (`--accent-text` text, neutral pill) when `due`; `p.td-cue` “cue”; actions `Button secondary` "Rehearse" → `hrefs.rehearseHref`, `Link` "Focus on graph" → **`hrefs.tonightHref`** (`/graph?nav=tonight#<rawId>` — Tonight-origin, §2.2); `drill === null` → "Nothing to suggest yet — capture a technique" + Capture link |
| T-6 | fading | section title **"What's fading"** (`h2.td-fading__title`) — owner decision O1 / plan §11: this panel is the retrievability-based `FadingArea` list and is deliberately NOT the graph Quick-nav Tonight tab, which keeps `FocusAreaModel` and is titled "My focuses"; the two are never worded as one. `evaluated === 0` → section absent; `areas.length === 0` → `p.td-fading__ok` "Nothing fading — all areas ≥ 90 %"; else ≤ 3 `ListRow`s: leading `MasteryGlyph status={dueCount > 0 ? 'due' : 'learning'}`, primary name, secondary `${round(meanR·100)} % · ${due} due · ${total} total` (`k-num`), trailing `Button ghost` "5-min rescue" → `rescueHref` |
| T-7 | yesterday | card title "Yesterday's captures (k)", ≤ 3 `items[].title`, CTA "Review them" → `reviewHref ?? inboxHref`; secondary "Open inbox" → `inboxHref` when both exist |
| T-8 | styles | `grep -c 'style={{' TodayScreen.tsx` = 0 (file-scan test); all rules in `today.css` with v2 tokens; no mount choreography beyond `k-screen-in` |
| T-9 | clock | every derived value (`isDue`, `retrievability`, `isMorning`, week) uses the `now` from `useWallClock()` |

**TabBar**: `const now = useWallClock(); const due = useDueCount(now.toISOString());` → inside the Review `NavLink`: `{due !== undefined && due > 0 && <Badge count={due} size="sm" label={`${due} due`} className="k-tab__badge" />}` — neutral variant only. `tests/icons.test.tsx` (SSR, no Dexie → `undefined` → no badge, still five SVGs) stays green. `useDueCount(nowIso)`: `useLiveQuery` over `positions/techniques/srs_state` with `[nowIso]` deps; alive filter (technique `deleted_at === null` and parent position alive) + `isDue`.

**Settings**: `ListRow primary="Weekly target" secondary="Active days per week (training days + reviews)" chevron={false} trailing={stepper}` — stepper = `button.k-iconbtn[aria-label="Fewer days"]` (`Minus`) · `strong.k-num`{n} · `button.k-iconbtn[aria-label="More days"]` (`Plus`), bound to `weeklyTarget`, clamped 1–7 (buttons disabled at the bounds).

### 3.4 Rehearse

| REQ | Then |
|---|---|
| H-1 | `PHASES` byte-identical; `tests/f9-rehearse.test.ts` verbatim parity + `[6,8,6,8]` untouched |
| H-2 | Setup: `Toggle ariaLabel="Imagery cues"` bound to `rehearsePettlep`; passed as `pettlep` to `RehearseSession` |
| H-3 | Stage: `main.rh-session[style="--rh-phase-color: <phase.color>"]` (the ONLY inline style) → `header.rh-head` (z 2: End · "Phase i of n" / "Get ready" · mute) → `div.rh-stage{position:relative; flex:1}` → **first child** `button.rh-pause[aria-label="Pause session"\|"Resume session"]{position:absolute; inset:0; z:0; background:none; border:0}` → `div.rh-body{position:relative; z:1; pointer-events:none}[.rh-body--paused]` (content) → `[div.rh-paused[aria-live=polite]]` "Paused / Tap anywhere to resume" → `[Button danger "End session"]` (z 2). AT sees text, not one giant button; "tap anywhere" preserved |
| H-4 | Prepare: `div.k-countdown.rh-prepare`{ceil(remaining)} (full `--fs-countdown`) + "Get comfortable." + `Find a quiet spot. Close your eyes between prompts.` (verbatim) |
| H-5 | Intro: `motion.div.rh-intro` opacity 0→1 + scale .96→1 `tween('base','decel')`; RM opacity only; border `var(--rh-phase-color)` |
| H-6 | Phase: `StatRing size={280} stroke={6} color="var(--rh-phase-color)" className="rh-ring" progress={remaining/duration} label={<span className="k-countdown rh-clock" data-tone={countdownTone(ceil(remaining))}>{formatClock(ceil(remaining))}</span>} labelClassName="rh-ringlabel" sublabel={phase.name} ariaLabel={`${clock} left in ${phase.name}`}` |
| H-7 | Prompts: `div.rh-prompts{min-height:96px}` → `AnimatePresence mode="wait"` `motion.p.rh-prompt[aria-live=polite]` keyed `promptIdx` (`initial {opacity:0, y:10}` → `{1, 0}` `tween('slow','decel')`; `exit {opacity:0, y:-10}` `tween('fast','accel')`; RM → opacity only) → `[pettlep] AnimatePresence motion.p.rh-prompt__imagery` keyed on `pettlepIndexAt(...)` (opacity only, `tween('base')`, `--fs-small --text-2`) = `pettlepLine(phase.name, promptIdx)` |
| H-8 | Ticking: 200 ms `setInterval` unchanged; `const t = tickElapsed(elapsedMsRef.current, now − last); elapsedMsRef.current = t.elapsedMs; setElapsedS(t.seconds)` (state = whole seconds) |
| H-9 | Haptics on `segKey` change: into `intro` from `prepare` → `haptic('success')` (session start); into `intro` from a `phase` → `haptic('complete')` (that phase hit zero); `done` → `haptic('complete')`. Beeps unchanged |
| H-10 | Done: verbatim `Take a moment. Open your eyes slowly.` / `Journal any insights before they fade.`; `Button lg primary` "Journal insights" → `/capture`; `Button secondary` "Grade what you recalled" → `/technique/<enc id>` only when `technique !== null`; `Button ghost` "Done". `recordRehearsal('timer', timeline.phaseS, id)` once — unchanged |
| H-11 | `grep -c 'style={{' RehearseScreen.tsx` = 1 |

### 3.5 Technique detail

| REQ | Then |
|---|---|
| S-1 | Testing: per block `<Reveal key={i} compact revealed={revealed.has(i)} onReveal={() => reveal(i)} label="Reveal" ariaLabel={`Reveal step ${i+1}`} className="t-reveal"><NotesBlockView block/></Reveal>`; local `haptic('tick')` removed (the veil vibrates); `.t-veil*` rules deleted; mask = kit 14 px blur + contrast crush, content `inert` |
| S-2 | Cue hint `t-selftest-cue` stays visible while testing (SPEC §7 self-test contract) |
| S-3 | `allRevealed` → `div.t-rate[role=none]` with `div.t-rate__label` "How well did you know this?" + `<GradeRow ariaLabel="Rate your recall" onGrade={q => void grade(q)} disabled={saving} hint={q => previewGrade(srs, q, new Date().toISOString()).short} autoFocus={finePointer} />`; unconditional `haptic('success')` removed; `reviewFeedback` toast strings verbatim; `stopTest()` after success kept |
| S-4 | `.t-tabbody { min-height: 0 }` (selector kept, 160 px band gone) |
| S-5 | Priority: FlowTab `span.t-pri-badge--b` → `<Badge size="sm" label="Priority 2">2</Badge>`; Library `PriorityMark` priority 2 → the same Badge (inline style removed); `t-pri-badge--a` class hook kept on the star Badge (f6b L495 pin); grep for `t-pri-badge--b` and a bare `★` returns nothing |
| S-6 | Inside the graph sheet: GradeRow's capture listener makes digits 0–5 grade without reaching the graph's handler (D7) |

---

## 4. CSS / animation rows, reduced motion, offline

| Element | Motion | Duration / easing | Reduced motion | Where |
|---|---|---|---|---|
| Review back content | opacity 0→1 + blur 8→0 | `tween('base','decel')` 220 ms | opacity only (kit) | `Reveal` |
| GradeRow enter | y 8→0 + opacity, delay 60 ms | `tween('base','decel')` | opacity only, delay kept | `GradeRow` |
| GradeRow press | scale .97 | `--dur-instant` | none | `.k-graderow__btn:active` |
| Card enter/exit (existing) | x ±72 | `springs.ui` | MotionConfig → instant transform | ReviewScreen (unchanged) |
| Summary enter | opacity + y 16→0 (scale removed) | `springs.ui` | opacity | `.rv-summary` |
| Count-up | numeral 0→n (MotionValue, `useTransform(Math.round)`) | `min(0.6, 0.12 + n·0.03)` s `easings.decel` | instant n | kit `CountUp` |
| Summary / Today ring arc | stroke-dashoffset | `--dur-slow --ease-out` (existing) | `--dur-*` = 0 → jumps | `.k-ring__arc` |
| Today mount | nothing beyond `k-screen-in` | — | — | — |
| Tab badge | none (state) | — | — | `.k-tab__badge` |
| Countdown arc | stroke-dashoffset, linear sweep | `.rh-ring .k-ring__arc { transition: stroke-dashoffset var(--dur-tick, 1000ms) linear }` | `--dur-tick: 0ms` under `@media (prefers-reduced-motion: reduce)` AND `:root[data-reduced-motion]` (arc jumps per second) | `rehearse.css` / tokens |
| Countdown last 5 s | colour → `--accent-text` | `--dur-base --ease-out` | instant colour | `.rh-clock[data-tone=accent]` |
| `.rh-clock` | `font-size: min(var(--fs-countdown), 96px)`; `.k-countdown` gives tabular + `ss01`; `color: var(--text-1)` | — | — | `rehearse.css` |
| Prompt swap | y ±10 + opacity | in `tween('slow','decel')` 320 ms / out `tween('fast','accel')` 150 ms | opacity only | `.rh-prompt` |
| Imagery line swap | opacity | `tween('base')` | same | `.rh-prompt__imagery` |
| Intro card | opacity + scale .96→1 | `tween('base','decel')` | opacity | `.rh-intro` |
| Paused dim | body opacity 1→.3 | `--dur-base` | jumps | `.rh-body--paused` |
| Self-test block reveal | kit Reveal | as above | opacity | `StepsTab` |
| `.k-reveal--compact` | `min-height: 56px` | — | — | tokens.css |

Rules: transform + opacity + colour only (blur only inside `Reveal`); exits `accel` and shorter than entries; one moment per screen (reveal / count-up / last five seconds / nothing on Today); every motion is a state transition (the 60 ms is a `transition.delay`, never a `setTimeout`). Reduced motion is honoured on both channels: `useReducedMotionConfig()` for motion/react values, `--dur-*`/`--dur-tick` for CSS under both selectors — find them BY SELECTOR
(`@media (prefers-reduced-motion: reduce)` and `:root[data-reduced-motion]`), never by line
number: the Phase 1 work has already inserted a `:root` block mid-file, so every `tokens.css`
offset in this spec is stale.

**Offline**: nothing in Phase 3 adds a network dependency. Review front offline: recall line + "Reveal", text stored as `review_log.recalled_text` with `ai_suggested_quality = null`; the API is never called. Online AI failure → verbatim message, card reveals. `previewGrade`, `sessionInsights`, `weeksOnTrack`, `fadingAreas`, `yesterdaysCaptures`, `useDueCount`, PETTLEP are pure over Dexie; the summary renders from local results before the outbox drains. Rehearse: wake lock, beeps, log, prefs — all local. Settings are localStorage with in-memory fallback. `navigator.onLine` optimism unchanged. The SW never caches `/api` (nothing here touches the SW).

---

## 5. Write semantics

| Surface | Write | Options | Notes |
|---|---|---|---|
| Review grade | `recordReview(technique.id, quality, { recalledText?, aiSuggestedQuality? })` | `recalledText = text.trim()` when non-empty (offline too); `aiSuggestedQuality` only when `ai.status === 'done'` | `advances` decided solely by `canAdvanceSrs` inside `recordReview`; result `{ reviewId, advanced, nextReview }` resolves before network; local txn `[review_log, srs_state, outbox]`; srs_state never outboxed |
| Self-test grade | `recordReview(techniqueId, quality)` | none (`recalled_text`/`ai_suggested_quality` null) | unchanged; same-day rerun = logged-only per `canAdvanceSrs` |
| AI grading | `apiAiRecallGrade({ techniqueName, notesMd, cue?, recalledText }, signal)` | only when `online && aiEnabled && text.trim() !== ''` | worker prompt/rubric untouched (label 5 caption "Easy" vs rubric "perfect recall" — note in SPEC) |
| Rehearsal | `recordRehearsal('timer', timeline.phaseS, technique?.id ?? null)` | unchanged; once on `done` | `RehearsalMode` closed enum — no new modes; "Grade what you recalled" routes to the self-test (no new write path) |
| Quality boundary | `isQuality(q)` guard in `GradeRow` callers before `recordReview` | | integers 0–5 only (wire schema dead-letters otherwise) |
| Settings | `localStorage` keys `matmind.weekly-target`, `matmind.review-mix`, `matmind.rehearse-pettlep` | | nothing in D1/Dexie; no schema change anywhere in Phase 3 |

No Dexie version bump, no worker change, no SPEC schema change.

---

## 6. Tests (files + cases; existing suites stay green)

| File | Cases |
|---|---|
| `tests/srs.test.ts` (+) | `isQuality` rejects 2.5 / 6 / −1 / NaN / '4'; `previewGrade` parity vs `foldSrs`+`canAdvanceSrs` fixtures: undefined q4 → `→ 1 d`; reps 1 q4 → 3 d; interval 30 ease 2.5 reps 5 q4 → 75 d (banker's rounding); q2 → 1 d & advances; not-due + `last_review` today → `advances false`, `short 'logged only'`, `label 'logged only — reviewed today'`; due + `last_review` today → advances |
| `tests/f5-review.test.ts` (existing cases untouched; +) | edit L175 → `'Easy'`; `buildQueue` 4th arg omitted → identical; interleave: two positions alternate; single position → sorted order unchanged (REQ-mix-6); confusables prefers same type / other position; determinism; `all=true` sorts before mixing; `cap` slices after mixing; `ids` includes non-due, ignores unknown; `sessionKeyFor` order-insensitive on ids and distinguishes `['ab','c']` from `['a','bc']`; `parseCap`; the six `planSession` guards re-run with `options` set; `cardFront` trigger / whitespace / null type / type present; `sessionInsights` strengthened excludes logged-only, faded includes q ≤ 2 logged-only, `firstReview`, drill = weakest when < 3 else fallback else null, "+k more"; `agreement` null / within1 |
| `tests/copy-lint.test.ts` (new) | every string in `SUMMARY_COPY`, `WEEK_COPY` (all three `weekLine` branches), Today section labels and the fading/yesterday copy: none matches `/lost\|broke\|broken\|missed your streak\|streak ended\|🔥/i` |
| `tests/settings-store.test.ts` (new) | `clampWeeklyTarget` (null → 5, '3' → 3, 0 → 5, 8 → 5, 2.5 → 5); `createSetting` in node (no localStorage → in-memory: get default, set, get); `reviewMix` default false; `rehearsePettlep` default true |
| `tests/f4-today.test.ts` (existing kept incl. `computeStreak` ×3, `model.streak` L344; +) | `weekKey` Mon/Sun/DST week; `weekDayKeys` 7 keys across 2026-03-29 and 2026-10-25; `weekProgress` Mon → 7 remaining, Sun → 1, Sunday-4/5-today-active → `reachable false`, today-not-active → `true`; `weeksOnTrack` REQ-week-1..5 + `[5,0,5]` + `repairedWeeks` + cap 52 + target change; `weekLine` three branches; `fadingAreas` fresh seed → `{ areas: [], evaluated: 0 }`, all ≥ .9 → `{ [], evaluated > 0 }`, ordering + ties, rescue hrefs (no `mix=1`); `isMorning`; `yesterdaysCaptures` morning/afternoon, discarded excluded, merged included, technique created yesterday, repeated `ids=` href, inbox-first order; `drillPlan` trigger/fallback line + `graphHref` = `/graph#<rawId>` AND `tonightHref` = `/graph?nav=tonight#<rawId>` (raw id in both hashes); `buildTodayModel` new fields present with the 3rd arg omitted |
| `tests/f9-rehearse.test.ts` (verbatim parity + 6/8/6/8 untouched; +) | `PETTLEP_PROMPTS` has 3 lines for every `PHASES[i].name` and none appears in any `PHASES[i].prompts`; `pettlepIndexAt` −1 before lead-in, monotone non-decreasing over 0..legacyCount−1, last index reachable, for (6,3) and (8,3); `pettlepLine` null / first / last; `countdownTone` 6 → text, 5 → accent, 0 → accent; `tickElapsed` 240 × 8.33 ms → `seconds 2`, irregular deltas (200/33/1500) sum → `floor(total/1000)`, negative delta ignored |
| `tests/kit-primitives.test.tsx` (existing Reveal/StatRing **and Phase 2 GradeRow** cases kept or migrated — the `it` count never decreases and no assertion is deleted without a replacement; +) | GradeRow ×9: six `button`, `.k-graderow__gap` immediately after button 2, captions = `GRADE_LABELS` incl. 'Easy', caps Forgot/Recalled, `role=group` default label / custom label, `--suggested` on 4, hints rendered only when `hint` given, `disabled` on all six, tint classes 0–2/3/4/5, tokens.css contains `.k-graderow__btn {` with `min-height: 48px`; CountUp under `<MotionConfig reducedMotion="always">` renders `value`; Reveal `ariaLabel` → `aria-label` on `.k-reveal__veil`, `compact` → `.k-reveal--compact` + tokens rule `min-height: 56px`; StatRing `stroke={6}` → `stroke-width="6"`, `labelClassName` → no inline `font-size` |
| `tests/f4-design.test.ts` (+ one row) | `--positive` on `--on-accent` ≥ 4.5:1 in both themes (else the `--on-positive` fallback token must exist and pass); existing `.rv-graph-link` / `.rv-stat__link` / `.rv-ai__head strong` pins unchanged; `haptics` describe extended with `confirm: 12`, `complete: 20` |
| `tests/f5-review-card.test.tsx` (new; `renderToStaticMarkup`, `MemoryRouter`, `MotionConfig reducedMotion="always"`) | `ReviewCardFront`: contains `rv-situation` "When: <trigger>", `rv-card__position`, placeholder "One line: what do you do?"; does NOT contain the technique name, `k-graderow`, `rv-cue`, `→ ` hint text; `aiAvailable=false` + text → exactly one button whose text is "Reveal" and no "Check my recall"; `aiAvailable=true` + text → "Check my recall" + "Reveal without checking"; `aiAvailable=true` + empty → "Reveal"; fallback card → `From <position> — which technique?` + hint. `ReviewCardBack`: `k-reveal--shown`, `rv-said` before `rv-card__name`, `role="group"` "Grade 0 to 5", six buttons, hint `→ 1 d` on a new card, `--suggested` when `ai.done` |
| `tests/f4-today-screen.test.tsx` (new) | `TodayView` with a fixture model: exactly one `k-numeral`, and exactly one match for `.k-fab, .k-btn--primary, [data-accent-fill]` inside the screen body (T-1, owner decision O4 — the tab-bar FAB is chrome and is not rendered by `TodayView`); section class order `td-hero < td-drill < td-fading < td-yesterday`; `evaluated 0` → no `td-fading`; `areas []` → `td-fading__ok`; `yesterday null` → no `td-yesterday`; zero-due → no `k-btn--primary` and a `k-btn--secondary`; no `🔥`/Flame markup; file scan: `TodayScreen.tsx` has zero `style={{`; `TabBar` SSR → no `k-tab__badge` (hook undefined) |
| `tests/f9-rehearse-screen.test.tsx` (new) | `RehearseSession` (phase segment fixture via props; no Dexie): `button.rh-pause` is a **sibling preceding** `.rh-body` (not an ancestor); `.rh-prompt[aria-live="polite"]`; `.k-countdown.rh-clock` present; `stroke-width="6"` on the arc; `pettlep=true` → `rh-prompt__imagery` present, `false` → absent; file scan: exactly one `style={{` in `RehearseScreen.tsx` |
| `tests/f6b-technique.test.tsx` (+; existing incl. `reviewFeedback`, `GRADE_LABELS` length, `t-pri-badge--a` pin untouched) | StepsTab testing markup: `.k-reveal__veil[aria-label="Reveal step 1"]`, `.k-reveal--compact`, no `t-veil`; all revealed → `k-graderow` with `aria-label="Rate your recall"`; not all revealed → no `k-graderow`; FlowTab priority 2 → `k-badge`, no `t-pri-badge--b`; `PriorityMark` 2 → `k-badge` |
| `tests/icons.test.tsx` | unchanged and green |
| `scripts/smoke.mjs` | unchanged; step 2 verified against the new markup in T7 |

Existing suites that must stay green without edits: `tests/f9-rehearse.test.ts` verbatim + count blocks; `tests/f4-today.test.ts` `computeStreak`/`activityDays`/`buildTodayModel` cases; `tests/f5-review.test.ts` all but L175; `tests/kit-primitives.test.tsx` Reveal/StatRing; `tests/f4-design.test.ts` selector pins; `tests/srs.test.ts` `canAdvanceSrs`.

---

## 7. Ordered task breakdown (7 sequential tasks, exclusive file ownership)

| # | Task | Owns (exclusively; nothing else is touched) | Acceptance |
|---|---|---|---|
| **P3-T1** | Shared foundations + review pure logic + settings (no `.tsx`) | `src/shared/srs.ts`, `src/shared/situation.ts` (new), `src/shared/constants.ts`, `src/app/pwa/haptics.ts`, `src/app/screens/review/reviewLogic.ts`, `src/app/screens/settings/settingsStore.ts`, `tests/srs.test.ts`, `tests/f5-review.test.ts`, `tests/settings-store.test.ts` (new) | every §2.1–2.4, §2.11 signature exists with the §6 cases; existing f5 cases untouched — **`tests/f5-review.test.ts:175` already reads `'Easy'` from Phase 2 (D2): verify, do not re-edit**; `src/shared/srs.ts` and `src/app/pwa/haptics.ts` are verified against disk first and only the genuinely missing pieces are added (D1, D5) — never a second `previewGrade`; `planSession` guards re-run with options; `sm2.ts` unchanged; `npm run check && npm run lint && npm test` green; no `.tsx`, no `screens/graph` |
| **P3-T2** | Today + Rehearse pure logic, hooks, clock | `src/app/screens/today/todayLogic.ts`, `src/app/screens/today/todayHooks.ts`, `src/app/screens/rehearse/rehearseLogic.ts`, `src/app/ui/useWallClock.ts` (new), `tests/f4-today.test.ts`, `tests/f9-rehearse.test.ts`, `tests/copy-lint.test.ts` (new) | REQ-week-1..5 + the Sunday fixture exact; `computeStreak` ×3 and `model.streak` assertion still green with the 3rd arg omitted; `PHASES` byte-identical, f9 parity + `[6,8,6,8]` green with the legacy checkout present; `useDueCount`/`useWeekProgress` exported, `useStreak` kept; **`useFocusAreas` still exported from `todayHooks.ts` with an unchanged signature (`grep -n 'useFocusAreas' src/app/screens/today/todayHooks.ts` matches and `grep -rn 'useFocusAreas' src/app/screens/graph` still compiles)**; copy-lint green; no `.tsx` |
| **P3-T3** | Kit | `src/app/ui/kit/GradeRow.tsx` (**EXTEND — created by Phase 2 P2-T6; read it first; additive optional props only, Phase-2-compatible defaults**), `src/app/ui/kit/CountUp.tsx` (new), `src/app/ui/kit/Reveal.tsx`, `src/app/ui/kit/StatRing.tsx`, `src/app/ui/hooks/useFinePointer.ts` (new), `src/app/ui/icons.tsx`, `src/app/ui/tokens.css` (**EXTEND the existing `/* kit: GradeRow */` block in place — grep for it first, do NOT append a second one — plus one `/* phase 3 kit */` block at the END for `.k-reveal--compact`, `.k-tab`, `.k-tab__badge`, `--dur-tick` and `--rh-phase-color: var(--accent)`; PLUS two one-line additions of `--dur-tick: 0ms` inside the existing `@media (prefers-reduced-motion: reduce)` and `:root[data-reduced-motion]` blocks — locate them BY SELECTOR, never by line number**), `tests/kit-primitives.test.tsx`, `tests/f4-design.test.ts` | §3.2 G-1..G-8 + §6 kit cases green; existing Reveal/StatRing consumers compile unchanged; **existing Reveal/StatRing AND Phase 2 GradeRow cases kept or migrated — the case count never decreases and `git diff` shows no deleted assertion without a replacement**; **every Phase 2 GradeRow call site under `src/app/screens/graph/` still type-checks and `tests/graph-surfaces.test.tsx` + `tests/graph-nodes.test.tsx` stay green** (they are NOT in this task's ownership — if they need changing, stop and list it in `concerns`); **grep confirms every `screens/graph` call site passes `keyboard={false}`**; `grep -c 'k-graderow__btn {' src/app/ui/tokens.css` == 1; every new custom property Phase 3 reads anywhere (including P3-T6's `--rh-phase-color`) is declared by THIS task — `tests/f4-design.test.ts`'s var()-coverage case parses only `tokens.css`; contrast row green (or `--on-positive` added); `tests/icons.test.tsx` green |
| **P3-T4** | Review UI | `src/app/screens/review/ReviewCard.tsx`, `src/app/screens/review/ReviewScreen.tsx`, `src/app/screens/review/review.css`, `tests/f5-review-card.test.tsx` (new), `tests/motion.test.ts` (**the `it('the three former call sites use a preset')` case asserts `ReviewScreen.tsx` contains the literal `transition={springs.ui}`; keep that transition on the card/summary `AnimatePresence`, or update the pinned call-site list in the SAME commit — never delete the case, and never touch the `Sheet.tsx`/`EditorSheet.tsx` pins or the src-wide `type: 'spring'` ban**) | §3.1 R-1..R-12; `useStreak` no longer imported anywhere under `screens/review`; `Session = { key; cards }`; smoke step 2 selectors resolve on the new markup (`npm run smoke`); f4-design selector pins intact; zero new inline styles; summary count-up ≤ 600 ms and instant under RM |
| **P3-T5** | Today UI + TabBar + Settings row | `src/app/screens/today/TodayScreen.tsx`, `src/app/screens/today/today.css` (new), `src/app/ui/layout/TabBar.tsx`, `src/app/screens/settings/SettingsScreen.tsx`, `tests/f4-today-screen.test.tsx` (new) | §3.3 T-1..T-9; `TodayView` exported; zero `style={{` in `TodayScreen.tsx`; badge only on Review, hidden at 0 and in SSR; `tests/icons.test.tsx` green; weekly-target stepper persists and re-renders Today + summary live; Flame import gone |
| **P3-T6** | Rehearse UI | `src/app/screens/rehearse/RehearseScreen.tsx`, `src/app/screens/rehearse/rehearse.css` (new), `tests/f9-rehearse-screen.test.tsx` (new) | §3.4 H-2..H-11; `RehearseSession` named export; exactly one `style={{`; pause button is a preceding sibling of `.rh-body`; 6 px ring with a linear 1 s sweep; accent tone only ≤ 5 s; 20 ms haptic at each zero; imagery toggle; done-screen lines verbatim; session logs once |
| **P3-T7** | Technique detail + contract + acceptance | `src/app/screens/technique/StepsTab.tsx`, `TechniqueDetail.tsx`, `FlowTab.tsx`, `technique.css`, `src/app/screens/library/LibraryPositionScreen.tsx`, `tests/f6b-technique.test.tsx`, `docs/SPEC.md` (§7 Today / Review / self-test / Rehearse / tab bar + "Phase 3 acceptance" checklist), `scripts/smoke.mjs` (verify only; edit only if a selector moved) | §3.5 S-1..S-6; `reviewFeedback` strings pinned green; `t-pri-badge--a` pin green; SPEC describes the weeks-on-track rule + target, recall line always / AI online, GradeRow semantics, `?mix/?cap/?ids`, PETTLEP separation + cadence sentence, countdown/pause layer, `previewGrade` known limit, "Easy" vs rubric note; `npm run lint && check && test && smoke` green; manual learning loop on device: Today drill → "Focus on graph" → rehearse → "Grade what you recalled" → next-morning Review reflects `review_log` (plan §7) |

Sequencing: T1 → T2 → T3 → T4 → T5 → T6 → T7. Dependencies: T4 needs T1+T2+T3; T5 needs T2+T3; T6 needs T2+T3; T7 needs T1+T3. Every file has exactly one owner; `useStreak` is deleted by nobody in Phase 3 (Phase 4), so `npm run check` is green after every task. Conventional commits per task (`feat(review): P3-T4 — …`), `npm run lint` before each commit, push after each validated task.

---

## 8. Open questions for the owner (defaults applied above)

| OQ | Question | Default in this spec |
|---|---|---|
| 1 | `GRADE_LABELS[5]` caption | **'Easy'** (plan §3.2); AI rubric wording stays "perfect recall" — noted in SPEC |
| 2 | Weekly target default and control | **5** (4 training days + 1); Settings −/+ stepper 1–7 (Phase 4 may restyle) |
| 3 | Repair granularity | one automatic T−1 repair per 4 completed weeks, consumed by the older short week; alternative "one repair per run" rejected as less legible |
| 4 | Fading-areas mean population | **reviewed techniques only** (`repetitions > 0`); panel absent on the all-new seed — verify against real review data on device |
| 5 | Interleave default | **off** (`?mix=1` / preference); confusables pairing always on when mixing |
| 6 | "Yesterday's captures" source | inbox items (any status but discarded) first, then techniques created yesterday; morning = before 12:00 local |
| 7 | P12 "x/3 days toward mastered" line | **deferred** (Phase 5); only `firstReview` tag ships |
| 8 | `?nav=tonight` | **resolved by plan §11**: `drillHrefs()` returns `graphHref` (`/graph#<rawId>`, Review summary) and `tonightHref` (`/graph?nav=tonight#<rawId>`, Today drill card); Phase 2 has landed, so both ship now |
| 9 | Rehearse haptic at the intro that follows a phase | one `complete` (20 ms) per zero; `success` only at session start — REQ-reh-7's "keep success at intro" read as "session start" |
| 10 | Countdown clock cap 96 px inside the 280 px ring | accepted deviation from the 128 px token ceiling; the prepare digit keeps the full token |
| 11 | Mix chip on the summary | toggles the preference only; "Keep going" carries `mix` — avoids re-planning under the user's feet |
| 12 | `useStreak` / `TodayModel.streak` | kept deprecated until Phase 4 (keeps file ownership exclusive and f4 fixtures untouched) |
| 13 | Haptics settings toggle (plan §3.2) | Phase 4 |
