# MatMind — Technical Specification v2

BJJ knowledge-integration companion app. Full replacement of the CLI system at
`~/bjj-study-tools` (read it for reference; README.md there documents every
legacy feature — meet or deliberately improve each, drop nothing silently).

North star: capture fast → structure into a graph → recall on schedule (SM-2) → rehearse.
Installable PWA on Android, offline-first at the gym, Cloudflare-hosted, AI-assisted capture.

v2 incorporates a 3-critic adversarial review (platform / offline-sync / product). Rules that
look oddly specific below exist because a critic proved the naive version loses data — do not
"simplify" them.

## 1. Stack (locked, pinned)

- Local runtime: **Node 20.20** (the machine default). Because of this, **wrangler is pinned
  `~4.86.0`** (verified last line installable on Node 20 — 4.87+ declare `engines >=22.0.0`
  and 4.89.1 is npm-deprecated). Do NOT upgrade wrangler while local Node is 20.x. (Upgrade
  path later: `nvm alias default 24` — v24.14 is installed — then unpin.)
- **Frontend**: Vite `^7.3.6` + React `^19.3` SPA (bumped from 19.2 on 2026-09-15 for
  `ViewTransition`, design plan Phase 0), TypeScript `~5.9` strict (no `any` —
  `@typescript-eslint/no-explicit-any: error`). Functional components only.
  **react-router `^7.18.1`** (NOT v8 — latest dist-tag is 8.x; pin exactly this range).
  Imports from `'react-router'`. Declarative mode (`<BrowserRouter><Routes>`); lazy loading =
  `React.lazy()` components inside `<Suspense>` (route-level `lazy` does not exist in
  declarative mode).
- **Worker**: Hono `^4.12` under `/api/*`; static assets via Workers Static Assets
  (`dist/client`, `not_found_handling: "single-page-application"`,
  `run_worker_first: ["/api/*"]`). Config `wrangler.jsonc`. **No `@cloudflare/workers-types`**:
  run `wrangler types` → `worker-configuration.d.ts` (gitignored; `npm run check` regenerates
  it first, tsconfig includes it).
- **DB**: Cloudflare D1 (`matmind`, binding `DB`), migrations in `migrations/`.
- **Local-first**: Dexie `^4.4` + dexie-react-hooks `^4.4`. All UI reads via `useLiveQuery`
  from Dexie. Never fetch-on-render.
- **Graph**: **React Flow** `@xyflow/react ^12.11.6` (import only
  `@xyflow/react/dist/base.css`, never `style.css`) + **`@dagrejs/dagre ^3.1.1`** for the
  position skeleton, laid out in a module Web Worker (its own precached chunk, which bundles its
  own copy of dagre) and frozen in Dexie `graph_layout` (§4, §7). Design plan §4/§5/§9 plus the
  Phase 1 spec (plan §9 wins where they differ). cytoscape, cytoscape-dagre and dagre 0.8.5 were
  removed at the Phase 1 flip (T8), and the legacy "layout parity" clause went with them: the
  map is a persistent, learner-arrangeable layout, not a re-run of the legacy dagre. Vite
  manual chunks (`vite.config.ts`): `react-vendor` (react / react-dom / scheduler, claimed first
  so Rollup cannot hoist React into a vendor chunk and put that chunk on every screen's critical
  path), `xyflow` (React Flow + d3-zoom/d3-drag/zustand) and `dagre`, which the main thread
  loads only for the worker-failure fallback: main-thread code imports the dagre-free contract
  `layout/skeletonData.ts`, never `layout/skeleton.ts`. A build-only plugin,
  `xyflowTreeShaking()` (`vite.config.ts`), marks React Flow's 18 top-level `memo` /
  `forwardRef` component wrappers `#__PURE__` and deletes its 21 `displayName` lines, so Rollup
  drops the components MatMind never renders (MiniMap, Background, Controls, NodeResizeControl);
  the counts are asserted for `@xyflow/react` 12.11.6, and any drift fails the build, as does an
  emitted `xyflow` chunk that still carries one of those components' class names.
- **AI**: `@anthropic-ai/sdk` `^0.110` from the Worker only.
- **Validation**: zod `^4.4` at all boundaries.
- **PWA**: vite-plugin-pwa `^1.3`, **`registerType: "prompt"`** (see §11 — autoUpdate breaks
  running sessions and kills the update toast).
- **Motion**: `motion` `^13` (bumped from 12 on 2026-09-15; the import rule is unchanged) —
  React imports ONLY from the subpath: `import { motion, AnimatePresence } from 'motion/react'`.
  `framer-motion` is forbidden. Spring/duration presets live in `src/app/ui/motion.ts` (§8).
- **Icons**: `lucide-react` `^1.46` — imported ONLY by `src/app/ui/icons.tsx` (§8).
- **Type**: Inter 4 variable, self-hosted. `@fontsource-variable/inter` `^5.3` is a _dev_
  dependency used as the font source only: its latin `opsz` woff2 is copied to
  `public/fonts/inter-latin-opsz.woff2` (~71 kB) and declared by `src/app/ui/fonts.css`; its
  CSS is never imported (it would precache every subset — §11).
- **Misc deps** (complete list — nobody adds deps beyond this without updating this spec):
  `fflate ^0.8` (export zip), `ulid ^3` (log ids), `mammoth ^1` (client-side .docx import).
  Dev: `eslint ^9.39` (NOT 10) + `typescript-eslint ^8.63` + `eslint-plugin-react-hooks` +
  `prettier` + `eslint-config-prettier`, `vitest ^4`, `yaml`, `tsx`, `sharp ^0.35`,
  `playwright-core ^1.61`, `axe-core ^4.13` (Phase 5: `scripts/a11y.mjs` reads `axe.min.js`
  off disk and injects it into the page under test; app code never imports it, so it cannot
  reach the bundle — MPL-2.0, no runtime dependencies), `@vitejs/plugin-react ^5.2` (6.x
  requires vite 8), plus `@types/{react,react-dom,node}`.

Package manager: npm.

## 2. Repository layout & module ownership

```
matmind/
├── package.json  tsconfig.json  vite.config.ts  wrangler.jsonc          [F0 only]
├── eslint.config.js  .prettierrc  index.html  public/icon.svg  .dev.vars.example
├── migrations/        0001_init.sql 0002_auth.sql 0003_srs_seed.sql     [F2]
│                      0004_media.sql                                    [media]
│                      0005_layout.sql                                   [P5]
│                      0006_content_fill.sql (generated, §12)            [item 3]
│                      0007_weekly_themes.sql                            [weekly]
│                      0008_standing_takedowns.sql (data, §12)           [retag]
│                      0009_offmat_entries.sql                           [offmat]
│                      0010_rule_review_log.sql                          [rules]
├── src/shared/        types.ts schemas.ts constants.ts order.ts         [F0]
│                      sm2.ts ids.ts markdown.ts graph.ts srs.ts         [F1]
│                      video.ts                                          [media]
│                      videoTime.ts (a typed video start: 1:30, 90, 1m30s) [links]
│                      videoUrl.ts (the stored-link rule: the Worker's check) [links]
│                      situation.ts plural.ts                            [P3]
│                      reviewCard.ts (the reference sentinel, §3)        [item 3]
│                      day.ts (THE local day / week boundary)            [weekly]
│                      weeklyTheme.ts (the weekly theme rule, §7)        [weekly]
│                      dedup.ts (one card per move per position, §3)     [dedup]
│                      names.ts (how the deck spells a name, §3 name key) [ux]
│                      search.ts (the one search engine, §7 Search)      [ux]
│                      deckCheck.ts (Find duplicates: pairs, verdicts)   [dedup]
│                      clip.ts (text cut to a length, never in a surrogate pair) [ai]
│                      instant.ts (write instants after a stored row; compared by value) [sync]
│                      cardMerge.ts (merging two cards, undo; §7)        [dedup]
│                      offmatEntry.ts (the off-mat entry contract, §3)   [offmat]
│                      offmatWeek.ts (Off the mat: the week rules, §7)   [offmat]
│                      offmatStats.ts (Off the mat: progress, §7)        [offmat]
│                      offmatComp.ts (Off the mat: competitions, §7)     [offmat]
│                      rules/ (the Rules model, facts, questions, §2)    [rules]
│                      notesLayout.ts (notes as steps / forks, §10)      [steps]
│                      notesFormat.ts (the house format + audit, §10)    [steps]
│                      notesFix.ts (the AI fix: its advice, the word rule, §10) [ai fix]
│                      trigger.ts (a trigger in words: "When he posts") [ux]
│                      when.ts (a date in words: "in 3 days", "since 1 Jul") [ux]
├── src/worker/        index.ts auth.ts db.ts export.ts
│                      secrets.d.ts (the secrets' types, with no .dev.vars, §14)
│                      routes/{sync,content,ai,auth}.ts
│                      ai/{client,prompts,schemas}.ts                    [F2]
│                      routes/dedup.ts ai/dedupJudge.ts (§5, §6)         [dedup]
│                      ai/formatFix.ts (the format fix's prompt, §6)      [ai fix]
├── src/app/           main.tsx App.tsx routes.tsx nav.ts                [F4]
│   ├── db/            dexie.ts repo.ts                                  [F3]
│   │                  devHook.ts (dev, vitest, VITE_SMOKE only: window.__matmindDb) [P5]
│   │                  merge.ts (merge two cards, undo; §7 Library)      [dedup]
│   │                  tidy.ts (tidy card notes, undo; §7 Library)        [steps]
│   │                  offmat.ts (Off the mat: writer, drafts, loaders)  [offmat]
│   │                  media.ts (edit a video's label and start; §7 Video) [links]
│   ├── sync/          engine.ts                                         [F3]
│   │                  syncBeforeAi.ts (a bounded sync before the deck is read) [dedup]
│   │                  + syncCompleted (the finished sync a bulk rewrite waits for) [steps]
│   ├── api/           client.ts                                         [F3]
│   ├── search/        searchStore.ts SearchHost.tsx SearchSheet.tsx     [ux]
│   │                  SearchResults.tsx searchModel.ts searchData.ts
│   │                  searchCopy.ts recents.ts resultKeys.ts search.css
│   │                  (§7 Search)
│   ├── ui/            tokens.css fonts.css motion.ts theme.ts           [F4]
│   │                  icons.tsx category.ts color.ts
│   │                  belts.ts (the five belts by name, §7 Settings)    [belt]
│   │                  kit/* layout/TabBar.tsx video/*
│   │                  useWallClock.ts hooks/useFinePointer.ts           [P3]
│   │                  hooks/useMediaQuery.ts hooks/useSmartBack.ts      [P4]
│   │                  hooks/useSessionMode.ts hooks/useOnline.ts        [ux]
│   │                  hooks/useWritingMode.ts hooks/useOpeningFocus.ts  [ux]
│   │                  hooks/useHeld.ts (a value as it was before a write) [ux]
│   │                  hooks/usePageTitle.ts (a page's name in the browser, §7 Shell) [ux]
│   │                  whenIdle.ts (code loaded while nobody waits, §7 Shell) [ux]
│   │                  layout/{ScrollRestore.tsx,useScrollRestore.ts}    [P4]
│   │                  layout/entryKey.ts (whose history entry this is)  [ux]
│   │                  layout/{shortcuts.ts,useShortcuts.ts,ShortcutsSheet.tsx}
│   │                  layout/{transitions.ts,TabPill.tsx,tabbar.css}
│   ├── pwa/           haptics.ts wakeLock.ts                            [F4]
│   │                  audio.ts (the AudioContext: chime, timer cues)    [offmat]
│   └── screens/
│       ├── today/     TodayScreen.tsx SyncPill.tsx todayLogic.ts        [F4]
│       │              todayHooks.ts WeekCard.tsx DrillCard.tsx          [ux]
│       │              drillPlan.ts FadingCard.tsx YesterdayCard.tsx
│       │              dueCount.ts useDueCount.ts (the tab-bar badge)    [P3]
│       │              suggestion.ts (pickSuggestion; graph home too)
│       ├── settings/  SettingsScreen.tsx settingsStore.ts               [F4]
│       │              motionStore.ts settingsLogic.ts
│       │              textSizeStore.ts hapticsStore.ts                  [P4]
│       │              SyncSection.tsx AccountSection.tsx                [ux]
│       │              StatsSection.tsx settingsCopy.ts
│       │              BeltRow.tsx (your belt)                           [belt]
│       ├── review/    ReviewScreen.tsx ReviewCard.tsx reviewLogic.ts    [F5]
│       │              reviewDraft.ts (the card you left, as you left it) [ux]
│       ├── graph/     (React Flow map: store, layout, camera, sheets)   [F6a/P1]
│       │              lines/ (the metro map's lines, their planner and its worker) [ux]
│       │              dock.ts overlays/ (what stands around the map), MapSearch, MapTools
│       ├── technique/ (detail sheet: Steps/Why/Flow, self-test)         [F6b]
│       ├── library/   (browse + editors)                                [F7]
│       │              editorDraft.ts (what an editor has not saved yet) [ux]
│       │              librarySort.ts (the last order picked)
│       ├── capture/   inbox/                                            [F8]
│       │              captureDraft.ts (the note not saved yet)          [ux]
│       │              noteReads.ts keptAnswers.ts (a note the AI reads, your answers)
│       ├── rehearse/  RehearseScreen.tsx RehearseSetup.tsx lastSetup.ts [F9]
│       │              TechniquePicker.tsx (the sheet) rehearseCopy.ts rehearseLogic.ts beep.ts
│       ├── weekly/    WeeklyThemePicker.tsx weeklyThemeLogic.ts         [weekly]
│       │              LazyWeeklyThemePicker.tsx weekly.css (the picker, §7)
│       ├── offmat/    OffmatScreen.tsx WeekView.tsx SessionCard.tsx     [offmat]
│       │              Belt.tsx belt.css offmat.css (Off the mat, §7)
│       │              SessionLog.tsx WeekCards.tsx OffmatFields.tsx
│       │              useOffmatData.ts offmatPrefs.ts offmatFormat.ts
│       │              offmatWrite.ts offmatReveal.ts useOptimisticValue.ts
│       │              offmatCopy.ts researchCopy.ts WhySheet.tsx LazyWhySheet.tsx
│       │              timerEngine.ts timerStore.ts timerRun.ts TimerView.tsx
│       │              TimerRunner.tsx TimerMiniBar.tsx (the Timer view)
│       │              SettingsSheet.tsx LazySettingsSheet.tsx (settings)
│       │              ProgressView.tsx charts.tsx (the Progress view)
│       │              CompeteView.tsx (the Compete view)
│       │              OffmatTodayCard.tsx offmatTodayModel.ts useOffmatToday.ts
│       │              offmatNames.ts (Today's card, light)
│       └── dedup/     DedupParts.tsx dedupCopy.ts dedup.css (§7)        [dedup]
│                      LazyDeckCheckSheet.tsx DeckCheckSheet.tsx
│                      deckRun.ts deckCheckLogic.ts deckCopy.ts deckMemory.ts
│                      deckApi.ts deck.css (Find duplicates, §7 Library)
│       └── format/    LazyFormatCheckSheet.tsx                          [steps]
│                      FormatCheckSheet.tsx formatCheckLogic.ts formatCopy.ts
│                      format.css (Check formatting, §7 Library)
│                      formatApi.ts formatRun.ts (Fix with AI, §7 Library) [ai fix]
├── scripts/           build-icons.mjs smoke.mjs (integrator) gen-golden-skeleton.ts
│   │                  graph-perf.mjs a11y.mjs screenshots.mjs           [P5, §13]
│   │                  readme-art.mjs (→ docs/readme/, §13)
│   ├── lib/           harness.mjs (the browser helpers they share)      [P5]
│   │                  releases.mjs (a release half deployed, the smoke's) [§11]
│   │                  todayHero.mjs (+ .d.mts) — the week's sign, its button [weekly]
│   │                  d1.ts (the local D1 reader: verify + notes:audit) [steps]
│   ├── notes/         audit.ts (`npm run notes:audit`, §7 Library, §10)  [steps]
│   ├── format-eval/   run.ts cases.ts (`npm run eval:format`, paid, §6) [ai fix]
│   ├── perf/          synthetic.mjs (+ .d.mts) — the 300-node graph     [P5]
│   │                  verdict.mjs (+ .d.mts) — graph:perf's exit code   [P5]
│   │                  budgets.mjs (+ .d.mts) — the graph bundle budgets [§13]
│   ├── migrate/       dump_db.py gen_golden_sm2.py migrate.ts verify.ts [F10]
│   └── content/       triggers-2026-09.json gen-fill.ts (→ 0006, §12)   [item 3]
│                      retag-2026-10.ts (applyRetag, mirrors 0008, §12)  [retag]
│                      gen-test-deck.ts (→ tests/fixtures/test-deck.json, §13)
└── tests/             <module>.test.ts (owner writes own tests)
                       fixtures/test-deck.json, helpers/testDeck.ts (the test deck, §13)
```

Ownership is exclusive: an agent edits ONLY its files (plus its tests). Shared surface
(`types.ts`, `schemas.ts`, `constants.ts`, `package.json`, configs) is written once by F0 and
read-only afterward; integration fixes go through the integrator.

> Post-v1 amendment (2026-08: media feature): the shared surface was extended — new
> `src/shared/video.ts` (URL parser), `media` additions to `types.ts` / `schemas.ts` /
> `constants.ts`, migration `0004_media.sql`, and `src/app/ui/video/*` components. This is a
> deliberate, coordinated amendment of the F0-frozen files, not drift.
>
> Phase 3 amendment (2026-09: learning loop, `docs/learning-loop-spec.md`): the shared surface
> gained `src/shared/situation.ts` (what a card asks — `situationFor`, `hasTrigger` and, since
> item 3, its copy table `CARD_COPY` — plus the drill links, `drillHrefs`; the if-then line
> went in 2026-12, when the drill became a card) and `src/shared/plural.ts` (`pluralNoun` /
> `countNoun`, every count's noun), and `constants.ts` gained the weekly target
> (`DEFAULT_WEEKLY_TARGET`, `WEEKLY_TARGET_MIN` / `WEEKLY_TARGET_MAX`). The `[P3]` rows above
> are Phase 3's new modules;
> its new kit primitive `CountUp` and the extended `GradeRow` (Phase 2) sit under `kit/*` (§8).
> SM-2, `srs.ts`, `types.ts` / `schemas.ts`, the db layer, sync and the worker were not touched.
>
> Item 3 amendment (2026-09-28: trigger-less cards, owner decision "reference out"): the shared
> surface gained `src/shared/reviewCard.ts` — `REFERENCE_TYPE`, `isReference`, `isReviewCard`,
> which techniques are review cards at all (§3 "Reference pages"). It imports nothing, so the
> tab bar's due count (entry chunk) and the graph's material (`graph.ts`, graph load path) read
> it without the situation layer; `situation.ts` re-exports all three. No schema, sync, SM-2 or
> worker change. Item 3 step 2 (trigger-less cards asked by name, §7 Review) retired
> `fallbackPlace` and its "Library order: k of n" line from `situation.ts`: `situationFor(t)`
> reads the technique alone (no position name) and every line of the card's question side
> lives in `CARD_COPY`. Item 3 step 3 (the drafted situations, §12 "Content fill 0006") added
> `scripts/content/` — `triggers-2026-09.json`, the source of truth, and `gen-fill.ts`, its
> generator — and the generated data migration `migrations/0006_content_fill.sql`; the
> migrate script's `sqlLit` is exported for it, and `verify.ts` accepts the filled rows. Still
> no schema, sync, SM-2 or worker code change.
>
> Weekly theme amendment (2026-10, owner decision 2026-10-08: one review theme a week): the shared
> surface gained `src/shared/day.ts`, THE local day and week boundary — `localDayKey` (moved
> from `srs.ts`, which re-exports it), `weekKey` / `weekDayKeys` and their `keyUtcMs` /
> `utcMsKey` arithmetic (moved from `todayLogic.ts`, which re-exports the two week helpers),
> plus `localMidnightOf`, `weekKeyOf`, `localWeekStart`, `nextLocalWeekStart` and
> `isMondayKey`. It imports nothing, so the tab bar's badge can cut the week in the entry
> chunk. It also gained `src/shared/weeklyTheme.ts` (the `position_ids` text contract —
> `themePositionIdsText`, `isThemePositionIdsText`, `parseThemePositionIds`, at most
> `MAX_THEME_POSITIONS` = 12 — importing only `./day` and `./ids`), the synced
> `weekly_themes` table (`types.ts` `WeeklyThemeRow`, `schemas.ts`, `constants.ts`
> `SYNC_TABLES` / `MUTATION_TABLE_NAMES` / `NO_REVISION_TABLES`, the worker's column and seed
> maps, Dexie v5) and migration `0007_weekly_themes.sql`; the app gained the picker,
> `screens/weekly/` (`WeeklyThemePicker.tsx`, `weeklyThemeLogic.ts` and its
> `WEEKLY_THEME_COPY`, `weekly.css`). The `[weekly]` rows above are the weekly theme's modules.
>
> Dedup amendment (2026-10-20, owner request "every card distinct, minimal intervention"): the
> shared surface gained `src/shared/dedup.ts`, THE matcher of §3 "One card per move per
> position" — name keys (`nameTokens` / `nameKey`, the position folded away by `placeTokens`),
> `compareNames` ('exact' | 'probable'), the both-ends check (`resolveLeadsTo`,
> `mentionsPosition`, `bothEndsPartners`), `candidateCards`, `sameNameCard` /
> `probableNameCard`, the notes' new blocks (`novelNotes`, and `appendNotes`, moved from the
> Inbox logic, which re-exports it) and `fillBlankFields` — importing only `./ids` and types;
> `ids.ts` gained `deriveContentId`, the one id rule of both editors and the Inbox apply. The
> structure contract gained two optional entry fields (`maybeSameAs`, `reason`, `types.ts` /
> `schemas.ts`, §6). The app gained `screens/dedup/` (the Inbox and editor parts, their
> `DEDUP_COPY`, `dedup.css`) and `sync/syncBeforeAi.ts`. No schema, sync-protocol, SM-2 or
> migration change. The `[dedup]` rows above are its modules.
>
> Find duplicates amendment (2026-10-20, same request, Phase 2): the shared surface gained
> `src/shared/deckCheck.ts` (the pairs the deck check looks at, `deckCandidatePairs`; the
> judge's request / verdict zod schemas; `resolveDeckPair`; the kept pairs' stored form) and
> `src/shared/cardMerge.ts` (`chooseSurvivor`, `planCardMerge`, `snapshotOf`,
> `planMergeUndo`, `notesAfterMerge`, `instantAfter`) — pure, importing only `./dedup` and
> types.
> The worker gained `routes/dedup.ts` (the kept pairs, §5) and `ai/dedupJudge.ts` (the judge's
> prompt, schema and filter, §6, the route in `routes/ai.ts`); the app gained `db/merge.ts`
> (`mergeTechniques` / `undoMerge` / `undoMergeChain`, one Dexie transaction per merge or undo,
> through `repo.queueInTxn`, now exported) and the deck check's files in `screens/dedup/`, loaded with the sheet only
> (`LazyDeckCheckSheet`): `deckApi.ts` keeps its calls out of `api/client.ts` (the entry
> chunk), and `db/merge.ts` keeps the matcher off the graph's budgeted load path (`repo.ts` is
> on it, §13). No schema, sync-protocol, SM-2 or migration change: a merge is ordinary
> row writes, and the kept pairs live in the server-only `meta` table.

> Off the mat amendment (2026-10, owner request 2026-10-26: the "Semainier JJB" off-mat
> conditioning planner, native in the app): the shared surface gained `src/shared/offmatEntry.ts`,
> THE off-mat entry contract — the scopes (a week's Monday, `profile`, `comp:<ULID>`), the
> append-only key registry and its value rules, `offmatValueText` (the writer's canonical text),
> `isOffmatEntryText` (the strict push check) and `readOffmatValue` (the tolerant read),
> importing only `./day` — and the synced `offmat_entries` table (`types.ts` `OffmatEntryRow`
> and the tuple pk, `schemas.ts`, `constants.ts` `SYNC_TABLES` / `MUTATION_TABLE_NAMES` /
> `NO_REVISION_TABLES`, the worker's column and seed maps, Dexie v6, the late-table catch-up)
> with migration `0009_offmat_entries.sql`. `day.ts` gained `isDayKey`, `addDays`,
> `daysBetween` and `isoWeekOf`. The rules are pure and copy-free (reason codes and numbers,
> no clock): `offmatWeek.ts` (the fold, where sessions land, phases and doses, essentials,
> belt, strip, load and alerts, Today's card model), `offmatStats.ts` (twelve weeks of
> progress, the indicators) and `offmatComp.ts` (competitions, checklist, D-21 track, weight
> classes); `app/db/offmat.ts` holds the writer, drafts and loaders. The `[offmat]` rows above
> are Off the mat's modules.

> Rules amendment (2026-10, owner request 2026-10-26: review and learn the IBJJF, ADCC and
> Grappling Industries rulesets; plan approved 2026-10-27): the shared surface gained
> `src/shared/rules/` — pure, copy-free, no clock. `types.ts` (federations, belts, attire, the
> athlete profile, technique classes, consequences, scoring and foul vocabularies, sources and
> their status: official / secondary / unverified), `orgs/{ibjjf,adcc,grappling}.ts` (each
> federation's chart as legality rows over its own buckets — IBJJF table columns c3–c6, ADCC
> European Opens levels (beginners · advanced / intermediate; amended 2026-10-27, the owner
> competes in France: the Americas Opens' grid is a cited note), Grappling Industries chart
> columns — with graded cases, scoring, decision
> order, penalty ladder, fouls, notions and clocks; every value cites a document and a page),
> `division.ts` (the athlete → each federation's bucket and clock), `legality.ts` (lookups,
> "for you" lists), `entanglements.ts` (common leg entanglements read against knee reaping),
> `curriculum.ts` (topics in teaching order), `questions.ts` + `scenarios.ts` (the drill's
> questions, every answer COMPUTED from an official fact; ids carry the federation's bucket;
> answer options DECLARED per federation (`OrgRules.options`), never derived from the cells, so
> one changed rule re-revs only the questions it decides — the ladder's in an order that never
> reads as the ladder (no rung at its own place); graded questions are exactly the
> cases the page shows (`shownCases`); "which federation…?" only when all three facts are
> official), `hash.ts` + `itemRevs.ts` (the rev pin: `npm run rules:revs` writes the generated
> revs and `tests/fixtures/rules-item-revs.json`; a changed answer without a bump fails
> `npm test`) and
> `progress.ts` (the SM-2 fold per question at its current rev, new vs due, the session plan,
> the one summary shared by every surface). The documents cited live in
> `app/screens/rules/content/docs.ts`; the facts sheets they were read into are kept with the
> plan (`matmind-specs/facts-rules-*.md`).

> Video links amendment (2026-10, owner request 2026-10-29: "all standard formats — an MP4 on
> Google Drive — and easy links to a timestamp"; plan `i-want-to-ensure-quirky-flurry.md`):
> `video.ts` files every pasted link under `youtube`, `instagram`, `drive`, `file` (an https
> link to an .mp4 / .m4v / .webm / .mov / .ogv, off share-page hosts) or `link` (any other
> http(s) url, opened in a new tab), and keeps its start time IN the canonical url (YouTube
> `&t=`, Drive `t=`, a file's `#t=` media fragment): no migration, no Dexie bump. `videoUrl.ts`
> is the stored-link rule, which the Worker checks every pushed media url with (the shared
> push schema checks the shape only, so the app shell carries no video code); `videoTime.ts`
> the typed "Start at" grammar. `app/db/media.ts` edits a video's
> label and start; `app/ui/video/` gained the players (`VideoPlayer.tsx`), YouTube's time read
> over its postMessage channel (`youtubeClock.ts`), the edit form and the copy table.

> UX redesign amendment (2026-12, owner request 2026-12-16: "as good, as easy, as beautiful as it
> can get, while keeping all current features"; plan approved the same day, the look picked from
> three on real screens: the metro map, §8). The shared surface gained `src/shared/trigger.ts`
> (`bareTrigger`, `midSentence`, `whenLine`: a trigger's words, whoever prints them) and
> `src/shared/when.ts` (`formatNextDue`, moved from the Review logic, and `formatSince`);
> `srs.ts` gained `masteryLevel` / `masteryMark` / `sortMarks` (§8 "SRS status precedence"), and
> `constants.ts` lost its colours (§8). Both new modules import only `./day` and `./plural`, so
> the kit and the map load them. The search (§7) added `src/shared/search.ts`, the engine, and
> `src/shared/names.ts`, the name rules it shares with the duplicate check: they moved out of
> `dedup.ts`, which still exports them (`nameKey`, `nameTokens`), so a list that searches names
> does not load the matcher; `techniqueDisplayName` (the "· gi" suffix) sits there too.
> `markdown.ts` gained `notesLines` (notes as plain lines), `nav.ts` `conceptGraphHref` (moved
> from the technique logic) and `rulesCanIPath`, and `rules/rulesSearch.ts` holds the "Can I…?"
> matcher and the list of the section's pages. The map (§7 Graph) gained `lines/`, which plans
> its lines in a worker of its own, and lost React Flow's edges, the fans and the declutter that
> chose which names to show: every name is shown. The saved arrangement and its table are
> untouched. Filing and finding (§7 Library, Capture, Inbox, Settings): the Library's own filter
> gave way to the search (`search/resultKeys.ts` is the keys both lists share), the entries of the
> deck's checks and of the rules became rows of its list (`LibraryTools`, the kit `LinkCard`), and
> the Inbox and Settings screens became a file a part, each with its table of words. No schema,
> sync, SM-2, API or migration change.
> One row per existing feature, with its old and new place, is in `docs/redesign-checklist.md`.

## 3. Domain model & D1 schema

IDs: content ids via `sanitizeId(name)` — lowercase, spaces/hyphens → `_`, apostrophes
stripped, everything else kept verbatim (exact port of legacy; parity tests MUST include names
with `/`, `&`, `.`, and leading digits — real ids include
`entry_from_half_guard_/_failed_butterfly`, `stance_&_grip_fighting`, `3_joint_rule`).
Log/inbox ids: ULID (client-generated). Timestamps: UTC ISO-8601 with `Z`
(`new Date().toISOString()`) everywhere the app writes.

Sync columns: every synced row carries `updated_at` (client clock, LWW input) and
`updated_seq` (server-assigned monotonic int). **Client-side, `updated_seq` is
`updated_seq?: number`** — absent until the server echo; the zod mutation-row schemas OMIT
`updated_seq` entirely and the server always assigns it on write. Soft delete via `deleted_at`
tombstones (see §4 — there is no separate delete op).

```sql
CREATE TABLE positions (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'position',          -- 'position' (graph) | 'thematic' (notes-only)
  type TEXT, notes_md TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  updated_seq INTEGER NOT NULL, deleted_at TEXT
);
CREATE TABLE techniques (
  id TEXT PRIMARY KEY, position_id TEXT NOT NULL REFERENCES positions(id),
  name TEXT NOT NULL, type TEXT, leads_to TEXT, trigger TEXT,
  priority INTEGER, cue TEXT, gi_only INTEGER NOT NULL DEFAULT 0,
  in_gameplan INTEGER NOT NULL DEFAULT 1, notes_md TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  updated_seq INTEGER NOT NULL, deleted_at TEXT
);
CREATE TABLE concepts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, layer INTEGER NOT NULL,
  universal INTEGER NOT NULL DEFAULT 0, description TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL, updated_seq INTEGER NOT NULL, deleted_at TEXT
);
CREATE TABLE technique_concepts (
  technique_id TEXT NOT NULL, concept_id TEXT NOT NULL,
  updated_at TEXT NOT NULL, updated_seq INTEGER NOT NULL, deleted_at TEXT,
  PRIMARY KEY (technique_id, concept_id)
);
CREATE TABLE srs_state (                          -- DERIVED CACHE — see §4; never LWW-merged
  technique_id TEXT PRIMARY KEY,
  ease_factor REAL NOT NULL DEFAULT 2.5, interval_days INTEGER NOT NULL DEFAULT 0,
  repetitions INTEGER NOT NULL DEFAULT 0,
  next_review TEXT NOT NULL, last_review TEXT,
  -- §9 fold base (0003): set once at row creation (migration writes the
  -- verbatim legacy state), never touched by recomputes.
  seed_ease_factor REAL NOT NULL DEFAULT 2.5, seed_interval_days INTEGER NOT NULL DEFAULT 0,
  seed_repetitions INTEGER NOT NULL DEFAULT 0,
  seed_next_review TEXT, seed_last_review TEXT,
  updated_at TEXT NOT NULL, updated_seq INTEGER NOT NULL
);
CREATE TABLE review_log (                         -- append-only, SOURCE OF TRUTH for SRS
  id TEXT PRIMARY KEY, technique_id TEXT NOT NULL, quality INTEGER NOT NULL,
  advances INTEGER NOT NULL DEFAULT 1,            -- 0 = logged-only (same-day self-test, §7)
  recalled_text TEXT, ai_suggested_quality INTEGER,
  reviewed_at TEXT NOT NULL, updated_seq INTEGER NOT NULL
);
CREATE TABLE rehearsal_log (
  id TEXT PRIMARY KEY, technique_id TEXT, mode TEXT NOT NULL,  -- 'timer' | 'chain'
  duration_s INTEGER NOT NULL, completed_at TEXT NOT NULL, updated_seq INTEGER NOT NULL
);
CREATE TABLE rule_review_log (                    -- 0010; append-only, Rules answers (§7)
  id TEXT PRIMARY KEY, item_id TEXT NOT NULL, item_rev INTEGER NOT NULL,
  quality INTEGER NOT NULL, advances INTEGER NOT NULL DEFAULT 1,
  answer TEXT, reviewed_at TEXT NOT NULL, updated_seq INTEGER NOT NULL
);
CREATE TABLE inbox_items (
  id TEXT PRIMARY KEY, raw_text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'typed',           -- typed | share | import
  status TEXT NOT NULL DEFAULT 'pending',         -- pending | proposed | merged | discarded
  proposal_json TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  updated_seq INTEGER NOT NULL, deleted_at TEXT
);
CREATE TABLE media (                              -- 0004: video attachments (post-v1 feature)
  id TEXT PRIMARY KEY,                            -- ULID
  owner_kind TEXT NOT NULL,                       -- 'position' | 'technique' (polymorphic, no FK)
  owner_id TEXT NOT NULL,
  provider TEXT NOT NULL,                         -- youtube|instagram|drive|file|link (informational)
  provider_id TEXT NOT NULL,                      -- YT id / IG code / Drive id / the url (informational)
  url TEXT NOT NULL,                              -- canonical URL (video.ts output), carries the start
  title TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  updated_seq INTEGER NOT NULL, deleted_at TEXT
);
CREATE TABLE graph_layout (                       -- 0005: graph skeleton layout (Phase 5)
  position_id TEXT PRIMARY KEY,                   -- no FK, no tombstone (see below)
  x REAL NOT NULL, y REAL NOT NULL,               -- node CENTRE, React Flow flow space
  source TEXT NOT NULL,                           -- 'auto' | 'user' (no CHECK — zod validates)
  updated_at TEXT NOT NULL, updated_seq INTEGER NOT NULL
);
CREATE TABLE weekly_themes (                      -- 0007: the weekly review theme (§7)
  week_start TEXT PRIMARY KEY,                    -- local Monday 'YYYY-MM-DD'; no tombstone
  position_ids TEXT NOT NULL,                     -- canonical JSON array, 1..12 ids (no FK/CHECK)
  updated_at TEXT NOT NULL, updated_seq INTEGER NOT NULL
);
CREATE TABLE offmat_entries (                     -- 0009: Off the mat, one row per input (§7)
  scope TEXT NOT NULL,                            -- week Monday | 'profile' | 'comp:<ULID>'
  key TEXT NOT NULL,                              -- one input (shared/offmatEntry.ts registry)
  value TEXT NOT NULL,                            -- canonical JSON scalar; 'null' clears
  updated_at TEXT NOT NULL, updated_seq INTEGER NOT NULL,
  PRIMARY KEY (scope, key)                        -- no tombstone, no FK/CHECK
);
CREATE TABLE revisions (                          -- server-only, NOT synced: LWW losers land here
  id INTEGER PRIMARY KEY AUTOINCREMENT, entity_table TEXT NOT NULL, entity_id TEXT NOT NULL,
  content_json TEXT NOT NULL, replaced_at TEXT NOT NULL
);
CREATE TABLE applied_ops (op_id TEXT PRIMARY KEY, applied_at TEXT NOT NULL); -- sync idempotency
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- change_seq, schema_version
```

Indexes: techniques(position_id), review_log(technique_id, reviewed_at),
media(owner_kind, owner_id), each synced table on (updated_seq) — including
`graph_layout(updated_seq)` (0005), `weekly_themes(updated_seq)` (0007) and
`offmat_entries(updated_seq)` (0009). Seed meta:
`('change_seq','0')`.

`media` rows are ordinary LWW + tombstone sync citizens (client-writable). Only the
canonical URL is meaningful: it CARRIES the link's start time (YouTube
`watch?v=<id>&t=<s>`, Drive `…/file/d/<id>/view?[resourcekey=<k>&]t=<s>`, a file's
`<url>#t=<s>` media fragment; Instagram and other links hold none), and a card derives
everything — the site, the player (`youtube-nocookie.com` iframe, Drive's `/preview`
iframe, a native `<video>`), the thumbnail (`i.ytimg.com`, YouTube only) and the start — by
RE-PARSING it at render time with `shared/video.ts`, so a parser fix (a site learnt later)
applies retroactively. `provider` / `provider_id` are informational: a newer version may write
a provider this one doesn't know, so no reader branches on them, and the push schema takes
any string there (an enum would dead-letter an older bundle's reorder of a newer row). The
shared push schema checks a media row's SHAPE only (a non-empty url string): the url RULE —
the stored-link rule (`shared/videoUrl.ts`: an http(s) url on a DNS host, no credentials, at
most 4,096 characters), which agrees with the parser on every canonical url — is the
Worker's (`applyMutations`' `serverRuleProblem`, refused before the `applied_ops` marker,
and the seed import). The Worker is always the newest version, so the rule may WIDEN without
an older client ever refusing its own delete, reorder, merge or relabel of a newer row; it
may never NARROW (every version re-pushes the rows it holds). Keeping the start in `url`
rather than a column is deliberate: an older bundle strips unknown columns (zod) and its
reorder would write a new column back as NULL, while it copies `url` verbatim. Orphans
(owner tombstoned) are invisible — reads are owner-scoped — and revive with the owner.

`graph_layout` (migration `0005_layout.sql`, Phase 5) holds one row per position:
`position_id`, `x`, `y`, `source` (`'auto'` = skeleton/placement, `'user'` = dragged),
`updated_at` (the drag-stop / auto-arrange instant — the LWW input) and `updated_seq`.
Coordinates are node **centres** in React Flow flow space (`nodeOrigin [0.5, 0.5]`). It is a
client-writable LWW sync citizen with **no tombstone**: liveness follows the position row, like
`srs_state`, so reads are position-scoped and an orphan row is invisible. A row whose position
is merely absent from the map (its content row not pulled yet, an implicit `leads_to` target
whose technique left the game plan) is kept **dormant**, not deleted (§4). It has **no FK and no
CHECK by design** — a layout row may legitimately arrive before or without its position, and a
constraint failure would turn the op into a permanent client dead-letter (§4); zod validates
`source` on both sides. LWW losers are dropped, not archived in `revisions` (§4 step 5).

`weekly_themes` (migration `0007_weekly_themes.sql`, owner decision 2026-10-08, §7 "Weekly
theme") holds one row per local week: `week_start` (the week's Monday, `YYYY-MM-DD`, in the
picking device's zone), `position_ids` (the canonical JSON text of 1..12 distinct, sorted
position ids — `themePositionIdsText`, shared/weeklyTheme.ts), `updated_at` (the pick instant,
the LWW input) and `updated_seq`. A re-pick in the same week is an LWW update of that row —
the last pick wins and losers are dropped, not archived (§4 step 5) — and a week without a row
carries the latest earlier row's theme, so the table is its own history. **No tombstone** (a
week's theme is replaced, never deleted) and **no FK / CHECK** (positions that die are filtered
out at read time; a constraint failure would dead-letter the op, §4). zod validates pushed rows
STRICTLY (`isMondayKey`, `isThemePositionIdsText`) and pulled rows LENIENTLY (§4).

`rule_review_log` (migration `0010_rule_review_log.sql`, owner request 2026-10-26, §7
"Rules") holds **one row per answer** to a Rules question — in the drill or an explainer's
"Check yourself": `item_id` (a question id from `shared/rules/questions.ts`, e.g.
`ibjjf.legal.heel_hook.c4` — a code, never a content id), `item_rev` (the question's revision
when answered, `shared/rules/itemRevs.ts`), `quality` (SM-2 0–5: one-tap answers write 4 right /
1 wrong, an "explain it" card the learner's grade), `advances` (0 = logged only: answered again
the same day while not due, or on a Paris day that already advanced the question,
`canAdvanceSrs`; another device's advancing answer of the same Paris day, made before the
two synced, folds as logged-only too — the earlier counts, §9), `answer` (the option code chosen, NULL for an
"explain it" grade), `reviewed_at` and `updated_seq`. **Append-only like `review_log`** (§4
step 6: INSERT OR IGNORE by id, no LWW, no revisions, no tombstone): two devices answering
offline merge by union, nothing to lose. **No server-side state**: a question's schedule is
`foldSrs` over its answers AT ITS CURRENT REV, folded on the client (`shared/rules/progress.ts`)
— answers to an older rev stop counting when the rule changes, answers to a newer rev (a newer
bundle) are ignored. Separate from `review_log` on purpose: that table is keyed by technique and
read by the weekly theme, stats, Rehearse and dedup, and Rules answers must touch none of them.
No FK / CHECK; zod validates pushed rows STRICTLY (`shared/rules/answer.ts`, the writer's own
predicates) and pulled rows LENIENTLY.

`offmat_entries` (migration `0009_offmat_entries.sql`, owner request 2026-10-26, §7 "Off the
mat") holds **one row per user input** of the off-mat planner: `scope` (a week's local Monday
`YYYY-MM-DD` in the editing device's zone, `profile`, or `comp:<ULID>` for one competition),
`key` (one input of that scope — `done.run1`, `rpe.s2`, `dist.run1.0`, `notes`,
`club.s3.start`, `check.a1`… — from the registry in `shared/offmatEntry.ts`), `value` (the
canonical JSON text of ONE scalar, `null` when the input is cleared), `updated_at` (the edit
instant, the LWW input) and `updated_seq`; pk `(scope, key)`. **Why one row per input:** LWW
replaces whole rows, so a JSON document per week would let the later push of one device erase
the other device's edits to the same week; with a row per input, two devices editing different
inputs never overwrite each other, and the same input edited on both keeps the later edit,
silently (losers dropped, not archived, §4 step 5). **No tombstone** (clearing writes the JSON
`null`; rows are never deleted) and **no FK / CHECK** (a constraint failure would dead-letter
the op, §4). zod validates pushed rows STRICTLY (`isOffmatEntryText`: a registered key for the
scope's kind, a value its rule accepts, canonical text — `offmatValueText`, the writer's only
way to build a value, applies the same rule, so an honest edit never dead-letters) and pulled
rows LENIENTLY (`readOffmatValue` skips unknown or invalid rows). **The registry is
append-only and only widens**: an older bundle's honest writes must stay valid on a newer
worker. **The `profile` scope is the athlete profile, shared with the Rules section (§7):**
`belt` (`white`…`black`, `PROFILE_BELTS`, pinned equal to the rules model's), `born` (year of
birth, 1930–2015) and `masters` (`true` = enters masters divisions once old enough; null =
adult), read by `shared/rules/profile.ts` (`readRulesProfile`, tolerant; no belt = no profile
yet). An older bundle keeps ignoring these keys (its fold reads only the planner's).
**The belt is one row with two writers** — Settings' Belt row and the Rules' division sheet — read
by the Rules, by Settings (`loadProfileBelt`) and by the planner's fold (`OffmatProfile.belt`,
which the drawn belt wears, §7). No row = not set: `DEFAULT_BELT`, white, stands in wherever one
must be drawn or answered for (owner decision 2026-12-23; it was blue, hard-coded in each place,
before). Nothing stores it by itself: only a Save of the division sheet does, the sheet showing
it — and that sheet shows a belt stored meanwhile and never writes over it, unless one was tapped
there. Known limits: the planner's club slots are its own (`club.<sN>.*`), separate from
`TRAINING_DAY_INDICES` (§7 Today's "Training day" can disagree after an edit); two
competitions created offline on two devices are both active (Compete shows the one today's plan
follows, else the earliest ahead; each plans its own window — where both touch a day, the most
constraining phase wins it — and the Week view notes both); the competition types widened on
2026-10-27 (ADCC Open, Grappling Industries gi and no-gi, appended to `COMP_TYPE_IDS`): an older
bundle reads such a competition as IBJJF gi until it reloads, and its Edit form — which writes
name, date and type on every Save — would turn it into one for good, so both devices take the
new bundle before such a competition is added (§14, review s36).

`srs_state` rows exist for EVERY non-deleted technique: creating a technique (migration,
editor, inbox merge) always creates a default srs_state row with `next_review = now`
(legacy `sync_cards` semantics) and `seed_* = state` (the fold base, §9). UI queries LEFT
JOIN and treat a missing row as new anyway (belt and suspenders).

**Reference pages (the `type` sentinel; item 3, owner decision 2026-09-28 "reference out").** A
technique row is a **review card** unless its `type` is exactly `'reference'`
(`shared/reviewCard.ts`: `REFERENCE_TYPE`, `isReference`, `isReviewCard`). A reference page
(General Principles, Belt Progression Reference, a gameplan write-up …) is notes to read, not a
technique to recall: it keeps its row, notes, videos, concept tags, Library place and its
`srs_state` row (the invariant above still holds), but it is never listed, counted, scheduled,
suggested or graded as a card — not in the Review queue (`?ids=` included), the weekly theme's
cards and its picker's score, the due counts (Today's button and totals, the tab-bar badge, the
Library's stops and due count), the
Rehearse picker, the suggestion, the Settings stats, Today's fading / focus / yesterday panels,
nor the graph (§7). **No schema change**: `type` is a free nullable string on both sides — no
CHECK in D1, no enum in the zod row schemas (push op rows, pull / bootstrap rows and the seed
import all accept it) — so an old bundle syncs a reference row like any other; a new NOT NULL
column would have made old-bundle pushes dead-letter or silently revert. `'reference'` is NOT a
category: it stays out of `TECHNIQUE_TYPE_NAMES`, `CATEGORY_TYPES` and `TECHNIQUE_TYPES` (pinned to the
10 categories); the UI paints it with the neutral `--cat-position` and the `BookOpen` glyph. The
match is exact: the technique editor's **Review card** switch (§7 Library) writes exactly this
string, and turning the switch back on writes the Type select's value (blank → null). Its old
review history stays in `review_log` and simply stops counting; switching it off and on again
leaves `srs_state` and `review_log` untouched (`tests/reference-pages.test.ts`). **Never
graded, enforced where every grade lands:** `repo.recordReview` reads the technique (and its
position) inside its own transaction and refuses anything that is not a live review card right
now — a reference page, a tombstoned row, a row of a tombstoned position, a row missing from the
mirror — with `NotAReviewCardError`, writing nothing (no `review_log`, no `srs_state` fold, no
outbox op; the SM-2 path is unchanged). That covers a card that became a page while a Review
session, a self-test or a graph card was already asking about it (another tab, or another
device's edit pulled mid-session); Review also skips such a frozen card as soon as it shows (§7
Review), and the graph's recall card drops a card whose node left the map (§7 Graph). A
refusal is never reported as a failed save, since a retry could only be refused again: Review
skips the card; the graph's recall card is dropped (not re-armed for a retry, its name stays
revealed), a quiz answer and the self-test show the neutral notice "No longer a review card, so
not graded" (`NOT_GRADED_NOTICE`, shared/reviewCard.ts; the self-test ends), and the tour
summary counts refusals apart from failures ("· 1 not graded (no longer a review card)"). The
effect runner carries it as `review/recorded { ok: false, refused: true }` and
`reviews/recorded { refused }`. On the
migrated deck the sentinel arrives as data, not schema: the 0006 content fill (§12) writes it on
the 16 reference pages of the owner decision and gives the other 20 trigger-less orphans a
drafted trigger and type, each only where the field is still blank. Two ways a page becomes a
review card again without the switch: a device's pending edit of the row made before it pulled
the fill wins the LWW with the pre-fill `type` (§12 "Sync"); and an **old bundle** (the build
before item 3, which runs on each device until its "New version ready" prompt is accepted, §14
step 4) knows no sentinel: it lists, counts and grades the pages like cards (its grades land in
`review_log` and count nowhere once the device updates), shows "No type" for one in its editor
(an untouched save keeps the value), and its Inbox merge writes the AI's proposed type over it.
The owner reloads every device and tab right after the deploy, and the release counts the fill
again once they have synced (§14).

**One card per move per position (dedup; owner request 2026-10-20 "every card distinct, minimal
manual intervention").** Two live techniques of one position — review cards or reference pages
— never share a **name key** (`shared/dedup.ts`, THE matcher every writer calls; its name rules
are `shared/names.ts`, which the search reads too, §7): the name with
case, accents, punctuation and `&` folded, the deck's abbreviations expanded (SLX, DLR, RDLR,
HQ, NS, KOB, RNC), five well-known synonyms folded to the name the deck uses (knee cut / knee
slice → knee slide; mata leão → rear naked choke; double wristlock → kimura; keylock →
americana; sit-up sweep → hip bump sweep), plurals folded, word order kept, and the position's
own name folded away ("Kimura" in North-South is "Kimura from NS"; `placeTokens` — unless a
place word follows it: in Escapes, "Escape from Mount" stays whole and is asked about beside
"Mount Escape"). The same move is that, or **one transition filed from both ends**: once where
it starts (its `leads_to` is the other card's position) and once where it ends (its NAME says
where it comes from: "… from <that position>" or "<that position> to <here>"; not "<that
position> Entry", which, filed where it starts, is the move the other way), never the move the
other way (a card leading
back, a move leading to the partner's position: "Back to Mount" is not the arrival of "Gift
Wrap to Back") — the deck holds one such pair today, Entry to SLX ↔ Entry from Half Guard /
Failed Butterfly. (The "Goes to" choices read wider: name, trigger or notes naming the
position.) **The same technique from a different starting position is a different card**
(owner decision 2026-10-20: Kimura in Side Control vs Kimura from NS, the three armbars, Knee
Slide vs HQ Knee Slide) and is never matched: candidates never leave the position except a
both-ends partner. Only an **exact** name match is acted on without asking; a **probable** one
(compatible families and the same core words in any order, or a name that is only a category
word — "Hip Bump" vs "Hip Bump Sweep") is asked. A note that repeats a card adds only its **new
blocks** to it (`novelNotes`: a line is already there only when the card says THE SAME LINE IN
THE SAME PLACE — the same words and symbols once case, accents on Latin letters (a mark of
another script is part of its word), list and bold markers and the punctuation between words
are folded (a line of punctuation alone is its own text; a "-" — any dash: "–", "—", "−" —
before a number is a sign, and before a word or alone a marker: "(-) Pull guard", "(–) Pull
guard" and "[-] Pull guard" are one line, not "Pull guard"; the wavy dash "〰️" is an emoji) and the deck's
abbreviations and one-word compounds ("SLX", "standup") are spelled out; a symbol, an emoji, a
currency sign, "^", "?" or "!" is part of the line ("Hips > shoulders" is not "Hips <
shoulders"), and so is a stroke, slash or "no" sign drawn through a Latin letter ("P̶u̶l̶l̶
g̶u̶a̶r̶d̶" is struck out), while the invisible variation selectors a keyboard or font adds and
an emoji's skin tone fold away, plurals and the deck's synonyms never fold ("the
hand" is not "the hands"; "Knee cut" is a name, not a line's word) — under the same headings,
labels and parent items, step for step and in that order, an Otherwise after the same tree. Nothing looser (round 9, 2026-10-20): a part of a longer line, or the same line
under other or more headings, is kept — the words around a line or a label above it can turn
it around ("I'd rather X than …", "**Against wrestlers, I never:**"), and repeating a line is
the safe side; "- If X: y" says what "- If X:" with "y" under it says. A card's label, heading
or label item says its words as a label only: it never covers a note's plain step ("**Pull
guard:**" over "- No!" does not say "- Pull guard"), and the card's own title is no line.
Notes are read from their own left edge (a note indented as a whole reads as if it were not)
and kept text is written from it. `#`–`######` are headings (places; the notes render
`###`+ as subheads); a heading naming the card itself (a re-capture pasted under its own "##
Knee Slide", the "### <name>" a merge writes over what it brings) is its title: left out,
never the note's edge, and it closes what a heading of its rank would; between kept lines it
stays in what is added. A rule ("---") ends every section: what follows it is at the note's top
level. A label line is any whole line at the left edge, outside a list, that ends with a colon
or is a bold title ("**Setup:**", "Turtle:", "If he sprawls:", "**Finish**:", "**If he
turtles**"); any other line — a plain line, a question, a label with words after it ("If he sits
back", "Does he sit back?", "**If he sits back:** usually") — is a step, and the list after it
reads where it is (decided, round 11: a rule that read such a list under the line above it
broke the labels around it). In a list (indented or bulleted) — an indented heading too — a
label is a label item that holds the items after it at its indent; one with nothing under it
titles a label line right after it; kept, it keeps its first answer (or the label it titles),
so it reads as written. A
label (its numbering — "1.", "a)", "•", "Option 2 –" — aside) is a condition ("If …",
"When …", "Against …", "Vs …", "Unless …", an Otherwise), a
continuation ("Then:", "Finish:", "Once …:", "When you …:") or a title (any other: "Setup:",
"Two options:", "**Key detail**"); a condition right under a condition closes it, a title
right under a title closes it, a continuation closes nothing, and a label of another kind sits
inside — so a step under a condition stays under it, and so does anything after a label of
another kind (the safe side); a label with nothing under it yet titles the next; label items
follow the same rule, and an edge label closes an open label item of its kind. A heading
closes every header of its rank or deeper, unless the one above it holds nothing yet or it is
a continuation ("### Finish" under "### If he posts"). An item stays under its parent across
labels; a line's place lists what is above it in the note's order (so "- Step", then
"**If he posts:**", then an indented "- Answer" places the answer under the step and the
condition). An
Otherwise is any line whose label starts "Otherwise", "Else", "Or else", "Failing that",
"Plan B" (never "Plan A", the first plan), "Sinon", "No?" or reads "If not", "If / When that fails", "If it doesn't work", "If
unsuccessful", "If he defends / blocks it / counters" ("Otherwise, if he posts:", "If not →
…", "If not (he squares up):" — not "If not deep:"), "In that case", "Failing which", "Plan C",
"Last resort", and a condition with nothing of its own or one that points back at what came
before ("If he doesn't", "If yes", "If all else fails", "If the above fails", "Unless he does",
"If he blocks it with his elbow", "When that happens") — read by its words: a phrasing the
reader does not know reads as a plain condition (decided). One written as a label or heading is
never already there (round 10: what it is the alternative of is a whole tree — every condition
before it, how deep it sits): a note that repeats it adds it again, the condition it follows
with it. One written as a list item is the same only after the same conditions right before it
in its list ("If A / If B / Otherwise"), else the same item before it ("if that fails"), with
the last line under it — or the step it answers as its first child, or the label above it —
each step by its own words and its part, so a nested condition never reads as a sibling; after
another Otherwise or nothing the reader can see, never already there, and nor is anything under
it, across a label too (round 12; kept, it keeps what it follows: a chain back to its head). Places compare step by step by
`sameContext`, EXACTLY: the same words once articles and "if
/ when / then" are gone ("Then if they frame on the neck" is "If they frame on the neck") and
nothing looser — in this sport one more word is often another place ("Reverse DLR", "Deep
Half Guard") or the opposite condition ("no knee shield", "foot off the hip"). A known line in
another place is kept: losing a branch is worse than repeating a line, and the preview says so
("1 line here is also in “…” in another place: kept, in case it belongs here too."; never a
line the card has in the same place, such as one under an Otherwise the reader cannot match). A
block — an item with the items under it, or a label item with its flat answers — is left out
only when every line of it is already there; an Otherwise kept keeps what it follows (a list
Otherwise every item of its list before it), so a tree reads whole; a heading or label stays
when anything under it does, or, alone, when the card lacks it. What is kept is then read as it
will be written (round 12): where a kept line would read in another place — a label item whose
answers are left out titling the label after it, a list's conditions running on past a step
left out — the line left out first under each line its place names in only one of the two (the
label's own first answer) is kept too (round 13) — for a parent only the kept text gives the line,
the item left out nearest above it at that parent's indent or less (what ended the parent in the
note; round 15) — or, for an Otherwise that reads after other steps, the line left out nearest
above it (the step that bounded the list; round 14), else the line left out nearest above, and if that is not enough, all from what its place names, then its
part of the note between rules, then the whole note; so what is added reads as the note does.
Every misread line is set right in the same pass (a note of a few hundred lines reads in well
under a second). A line the card already says, kept so what is new reads in its place (the
label over new lines, a parent, what an Otherwise follows), is told apart: the Inbox says "1
line already there comes along, to keep what’s new in place." and the editor counts only new
lines; a line whose words fold to nothing ("**_", "_ * *") is in no list. What is added is written from
its own left edge (its indents kept relative), at the card's edge when the card is indented as
a whole, and after a rule when, written after the card's notes, it would read in another place
— inside the card's last section, an Otherwise after its last step — or move one of the card's
lines (a bulleted label at its end would hold it; a label item never holds what follows a rule),
read with the card's title as `novelNotes` reads it (a title heading over an indented body is
no part of the card's edge; a merge reads the "### <absorbed name>" heading it writes as every
later reader does, a heading, so its block never lands in the card's last section) (`appendNotes`;
the notes render the rule as nothing) — so it is added once however often it comes (a label or heading
Otherwise aside). Measured on the real deck (77 cards, 2026-10-20): a card re-captured as it is, or with
its case, punctuation and bullets changed, adds nothing; each of its 63 sections re-captured
alone adds nothing but 2 (9 of 290 lines: a section the reader nests inside the label before
it); any one of its 413 lines missing from the card is kept, never lost; a line written
shorter or reworded, or under another heading or label, is repeated, visibly. Read outside the
dialect, a note
may differ from what it meant: a condition without a keyword ("He sits back:") is a title,
closed by the next title; same-rank headings are siblings), and only the card's **blank
fields** take the note's values (`fillBlankFields`: its trigger is its Review question); a note
with nothing new is skipped. Where it applies: the Inbox plan and its apply guard, and the
technique editor (§7). No schema change: the rule is a read-time check, and nothing new is
stored. Known limits (not fixed): an old bundle ignores the rule until it reloads (it still
gets the server-side prompt, §6); two devices creating one move offline under the same name
derive one id (whole-row LWW, the loser archived server-side, §4), under two names two cards; a
card created offline and not yet pushed is invisible to the AI's index (the local exact rule
still catches its name). Minor findings left as they are (reviews 13–19, 2026-10-21; none loses
a line or writes to a card the preview does not name): an inline "- If X: y" condition with
an Otherwise after it never matches its nested form, so that decision is added again once;
round 15's cause finder can keep many extra lines on a synthetic chaotic note (realistic
notes: at most 3); in the Inbox, a correction's "Apply only adds the corrected lines" also
shows on a card the user picked over the AI's, and when the correction ends up adding nothing
(notes emptied, the filled field cleared, a whitespace-only field filled); a merge-by-name
skip shows the AI's reason without "The AI had picked"; a reason ending in a closing bracket
or quote takes no period before the next sentence; trimming an AI update's notes takes those
lines out of the card at Apply with only the hint to say so (an update without a reason shows
no note); "A new card" can take a two-word section heading ("Key details") as its name, falls
back to the card's name for a numbered "1. Against …" heading, joins "Knee_shield" into one
word and is not announced; an AI entry with an unknown id that lands on a card by a synonym
still reads "will be created" and drops the AI's reason.

TS mirrors in `src/shared/types.ts` + zod in `schemas.ts` (row schemas, mutation schemas
without `updated_seq`, AI response schemas, sync request/response schemas).

## 4. Sync protocol (offline-first, 2 devices, single user)

Client Dexie tables mirror all synced D1 tables, plus `outbox`, `deadLetter`, `syncMeta`.
Dexie key for technique_concepts: compound `[technique_id+concept_id]`.

**Dexie schema versions are additive only** (`src/app/db/dexie.ts` — never edit an earlier
`version(n)` block). The version ledger, with the phase that owns each block:

- **v1** (F3) = the synced mirrors + `outbox` / `deadLetter` / `syncMeta`.
- **v2** (media feature) = `media`.
- **v3 (Phase 1, graph v2) = `graph_layout`** (`position_id` primary key; the row is
  `GraphLayoutRow {position_id, x, y, source: 'auto' | 'user', updated_at, updated_seq?}` from
  `shared/types.ts`, re-exported as `LayoutRow` — node CENTRES of the React Flow skeleton,
  plan §4.2). Upgrading opens an existing v2 database in place (Dexie just adds the store).
- **v4 (Phase 2, graph v2 learning modes) = `graph_marks`** (`technique_id` primary key;
  `MarkRow {technique_id, bloomed_at}` — one row per technique that reached mastery level 3 and
  played its "mastered" bloom, so it plays once ever per device). **Client-only** (not in
  `SYNC_TABLES`, untouched by bootstrap), rows never deleted. No `upgrade()` hook: an existing
  user's already-mastered techniques are backfilled silently by a first-run graph effect keyed
  on `syncMeta['graph_marks_seeded']` (`learn/marksRepo.ts`), so nobody sees a burst of blooms
  on first open.
- **Phase 5 adds no version.** Promoting `graph_layout` to a synced table changed only the v3
  **row shape** — the optional, unindexed, server-assigned `updated_seq` — and the sync
  wiring; the store and its key are unchanged, so no block is needed (and none re-arms the
  downgrade hazard below).
- **v5 (weekly theme, migration 0007) = `weekly_themes`** (`week_start` primary key; the row is
  `WeeklyThemeRow {week_start, position_ids, updated_at, updated_seq?}` from `shared/types.ts`,
  §3). A synced mirror from its first day: it ships in the same commit as
  `SYNC_TABLES.weekly_themes`, because the engine opens every mirror by name each round and a
  missing store would fail every sync. v5 re-arms the downgrade caveat below.
- **v6 (Off the mat, migration 0009) = `offmat_entries`** (compound primary key
  `[scope+key]`, indexed by `scope` — a week's rows, the profile, one competition; the row is
  `OffmatEntryRow {scope, key, value, updated_at, updated_seq?}`, §3). Synced from its first
  day, in the same commit as `SYNC_TABLES.offmat_entries` (pk `['scope', 'key']`, last in the
  order). v6 re-arms the downgrade caveat below.
- **v7 (Rules, migration 0010) = `rule_review_log`** (`id` primary key, indexed by `item_id` —
  a question's answers — and `reviewed_at`; the row is `RuleReviewLogRow`, §3). Synced from its
  first day, in the same commit as `SYNC_TABLES.rule_review_log` (pk `['id']`, last in the
  order). v7 re-arms the downgrade caveat below.

**Downgrade caveat** (v3, v4, v5, v6 and v7 alike): an older build opened on a device already
upgraded to a newer version gets NO `VersionError` — Dexie retries the open at the installed
version — so it would keep running and syncing, dropping a newer table's rows from its pulls
while moving the shared cursor, and dead-lettering the newer window's ops its push schema does
not know (max review run 1: dexie.ts:214, engine.ts:306). **An older bundle stops syncing**
(`OutdatedBundleError`): a round or a bootstrap is refused when the installed version — the
native `backendDB().version` floored to a Dexie version (`isNewerDatabase`; floored because
Dexie's schema-patch mode bumps a database to 71, 72…) — is above the bundle's
`DB_SCHEMA_VERSION`, or once the new service worker has taken the page over from another window
(`markBundleOutdated`, `pwa/updateFlow.ts` — a schema-free change, such as a new off-mat key, is
caught that way too, but only in a window the worker controls: one no worker controls (a hard
reload, a first visit) never gets that event — prompt mode claims no clients — so it keeps
syncing on its older schema until it is reloaded (B4 review round 2)). Not `db.verno`: with declared versions Dexie keeps the highest declared one
there whatever it opened, so the first check, on it, never fired (B4 review round 1; the smoke's
last step upgrades a real database and checks both). Its outbox stays queued for the newer
window to push; the page says once "This window runs an older version of MatMind: reload it to
sync." (and "Updated — reload…", §11). **Only bundles built with the check stop**: every bundle
deployed before it (up to e2aacb8, 2026-10-29) opens a newer database and keeps syncing, so a
code rollback to one of them is the old failure. A rollback to a bundle WITH the check, past a
Dexie version bump, is the other way round: every device that opened the newer build stops
syncing until a forward fix ships (prefer one).

**`graph_layout` is a synced LWW table since Phase 5** (D1 `0005_layout.sql`, §3; the same
name on both sides, because `mirrorTable` resolves the Dexie store by the sync table name).
It is in `SYNC_TABLES` (pk `position_id`, last in the parent-first order), so it is pulled,
echo-skipped and bootstrapped like every mirror. **Only user-initiated layout writes are
pushed** (D4): a desktop drag / phone Arrange drag stop (`arrange/moved`, one `source: 'user'`
row) and the explicit Auto-arrange gesture (its move stage, `beginMove()`, every position's
`source: 'auto'` row). Derived rows — the first skeleton (`layout/ready`), `placeMissing`
(`ready`, `structure/reconcile`) and the prune of derived rows — are written to the local mirror only:
the skeleton is deterministic, so every device derives them, and pushing them would let a
first-open auto layout (stamped _now_) beat the other device's older hand drag. They are also
**insert-only** (`saveLayout(…, { insertOnly: true })`): a derived row is written only for a
position that has no stored row, in the same transaction that reads it. The graph reads
`graph_layout` once, at `ready`, so the map it places from can be older than the mirror: a
position created and dragged on the other device, pulled while this map stayed mounted, would
otherwise get its `placeMissing` spot written over the pulled row, and the cursor has already
moved past that row. The mounted map keeps its placed spot until the next load, which shows the
pulled row (owner decision 2026-10-09: no live adoption — a rare two-screen case). The graph's
`persistLayout` effect carries `push: boolean`; its runner writes the mirror first, then, for
`push: true`, `repo.writeGraphLayout` puts the rows again and queues them in one
`[graph_layout, outbox]` transaction (a failed push never loses the local coordinates). The
writer **coalesces**: a still-pending `graph_layout` op for the same position is deleted first
(looked up by the outbox's `pkKey` index, filtered on `table`), so N offline drags of one node
send one op. `baseUpdatedAt` is inert for this table (it only feeds the suppressed conflict,
step 5). **Bootstrap** (Settings → Danger zone, "Reload from the server", and onboarding's first
run) now replaces the local layout with the server's: every pushed row (hand drags, Auto-arrange
gestures) comes back, and the never-pushed derived rows are discarded. **The skeleton fills a
restored layout**: when the rows the graph loads at `ready` are all hand drags
(`source: 'user'`) and some positions have none, the drags came from the server. This is a
fresh device, or a re-bootstrap, after the other device pushed drags. The graph then runs the
skeleton, and `layout/ready` keeps those rows over it. The skeleton fills only the gaps: a fill
point whose box would sit on a box already placed slides right one column at a time, in id
order. Only the fill is written, and only to the local mirror (`push: false`). The result is the
other device's map (skeleton + drags) whenever both devices derived the skeleton from the same
positions, **except where a hand drag overlaps another position's skeleton spot** (its box on,
or less than 8 px from, that spot's box). The pushing device stored the drop as snapped and
keeps the overlap (`arrange/moved` has no collision check). The fill here slides that position
right, one column at a time in id order, so the two maps differ in that position
(`tests/graph-store.test.ts`, "SPEC §4 exception"). **The collision nudge stays** (owner
decision 2026-10-09): the restored map never paints a box over a drag. Dropping it (one line in
`store/helpers.ts` `layoutFromResult`) would copy the pushing device's overlap exactly, and would
also let the fill overlap a drag whenever the positions changed since the other device's first
skeleton; the next Auto-arrange converges both devices either way. Any `source: 'auto'` row means the map was derived on this device, or reset by an
Auto-arrange. A gap is then a newer position, and `placeMissing` places it next to a neighbour
(§7), as in Phase 1. Residual divergence: a position that the other device placed with
`placeMissing` after its first skeleton (a structure change since then) is re-derived by the
skeleton here, so it can land elsewhere. The next Auto-arrange pushes wholesale and converges
both devices. **One-time backfill (D13)**: hand drags made before Phase 5 were never outboxed.
`repo.backfillGraphLayout` queues every local row with `source: 'user'`, no `updated_seq` and no
pending op **once**, keeping its own `updated_at` (LWW must compare real drag-stop instants),
and sets `syncMeta['graph_layout_backfilled']`. The flag is the backstop: a row whose push
ends in a server tie (a no-op, or a silent loss when its content differs) now gets the stored row back (step 8), which stamps its
`updated_seq`, but that echo can still be skipped (a newer drag of the same position pending)
or missing (a worker deployed before step 8's winners), and the selector alone would then
re-queue the row on every round.
The sync engine awaits it as its **preflight** (`registerSyncPreflight`, registered by
`App.tsx` at module scope) at the top of every push round and before bootstrap's outbox drain,
so a never-pushed hand drag is queued — and pushed first — before any mirror wipe; a failing
preflight is warned and retried on the next round. Past `source: 'auto'` rows are not
backfilled: locally they are indistinguishable from derived rows. **One-time layout
catch-up**: a client older than Phase 5 drops the pulled `graph_layout` rows (the table is not
in its `SYNC_TABLE_NAMES`, and `syncChangesSchema` strips the key) but still saves the response
cursor, which the worker computes over those rows too (`max(cursor, maxSeqIn(changes))`). The
PWA updates only when its prompt is accepted (§11), so an old bundle can keep syncing against
the new worker for days, and every layout row it skipped stays below the cursor for good. So,
once per device, the engine takes the full dump after the first round that started from a
non-zero cursor, and puts its `graph_layout` rows with echo-skip; the cursor is not touched,
and the other tables in the dump are ignored. It runs after that round's push, so the drags
the backfill queued are acked by then and the dump holds the server's winner for them too.
`syncMeta['graph_layout_caught_up']` records it. A round that started from cursor 0 pulled
every row itself, and a bootstrap replaces the mirror, so both only set the flag. A failed
dump is warned and retried on the next round. A tab still running the old bundle could skip
rows again after the catch-up — that bundle predates the outdated check (the downgrade caveat
above) and keeps syncing — so every open tab takes the update (§14, step 4). **The same
catch-up covers `weekly_themes`** (a client older than the weekly theme drops its pulled rows
the same way): `CATCH_UP_TABLES` (dexie.ts) lists each late table with its own flag
(`graph_layout_caught_up`, `weekly_themes_caught_up`); the tables still owed after a round
share ONE dump fetch, and one transaction puts each table's rows with echo-skip and sets its
flag (`catchUpLateTables`). A device that already ran the layout catch-up fetches the dump
once more, for the themes only; bootstrap sets every flag. **`offmat_entries` is the third late
table** (flag `offmat_entries_caught_up`): a device still on a bundle older than Off the mat
drops the pulled entries but moves its cursor, and its first round on the new bundle re-reads
them from one dump. **`rule_review_log` is the fourth** (flag `rule_review_log_caught_up`): the
answers one device logs while the other still runs a bundle older than Rules. **`media` is the
fifth** (flag `media_caught_up`, added after the fact, max review run 1): the videos one device
attached while the other still ran a bundle older than videos (2026-08-24); every device runs it
once, one dump fetch.

**Mutation shape** `{opId: ulid, table, pk, row, baseUpdatedAt: string | null}`.
`pk: string | [string, string]` — the tuple form is for technique_concepts
(`[technique_id, concept_id]`) and offmat_entries (`[scope, key]`, which must name the row:
the push schema refuses any other pair). The server holds a table → PK-columns map to build WHERE
clauses; F2 and F3 must use the same map (define it in shared/constants.ts as `SYNC_TABLES`).

**Deletes are tombstones.** There is NO delete op: deleting = upsert with `deleted_at` set.
Tombstones compete in normal LWW (later `updated_at` wins; loser → revisions). Every read
query in the app excludes rows with `deleted_at` (and techniques of deleted positions);
the due queue excludes deleted techniques via join — srs_state itself needs no tombstone.
**`graph_layout` has no tombstone either** (liveness follows the position row): the row of a
**tombstoned** position is deleted **locally** by the graph's structural reconcile (and on
`ready`), never by a sync op. A position that is only **absent** from the map, with no
tombstone (its content row not pulled yet, an implicit `leads_to` target whose technique left
the game plan), keeps a **synced** row: the cursor has already moved past it, so a local delete
would lose it on this device for good. That row stays stored and **dormant** (`GraphUi.dormant`,
`store/helpers.settleLayout`), out of the rendered layout, and the point is revived where it was
when the position comes back. Only a **derived** row (`source: 'auto'`, no `updated_seq`, no
pending op) of an absent position is pruned (`persistLayout.prune` →
`layout/persist.derivedIds`, read in the delete's own transaction). The server row of a renamed
or deleted position stays behind as an orphan — invisible (reads are position-scoped) and
bounded: each device pulls it once and deletes it again, one extra local delete per bootstrap.

**Server apply (`POST /api/sync`, body `{cursor, mutations}`; `applyMutations` in
`worker/db.ts` is the reference — the steps below follow its order):**

0. **The sync lease.** A push and a bootstrap first claim the lease (`acquireSyncLease`: a
   `meta` row `sync_lease` = `"<expiryMs>:<token>"`, claimed by one conditional UPDATE, TTL
   30 s — 60 s for the seed import — with 4 in-Worker tries 400 ms apart), and release only
   their own at the end. Seqs are reserved at step 1 but their rows commit op by op: without
   the lease, a concurrent request's pull could move a device's cursor past a reserved,
   uncommitted block and hide those rows for good. Busy → **423** `LEASE_BUSY`; the client
   waits it out (the same call after 1 s, 2 s, 4 s, `waitOutLease`), then counts it a transient
   failure. A slow request renews its lease once a third of the TTL has run — before each op
   and before each step-7 recompute, which commits reserved seqs too (`renewSyncLease`,
   compare-and-swap on the value it holds, one query charged to the step-2 budget); if it was
   lost — the TTL ran out and another request claimed it — the request stops committing
   (`SyncLeaseLostError` → 423; what committed stays, the device retries the rest, which
   replays idempotently, a replayed review re-queuing its recompute). Step 7 may spend the
   budget's 2 spare queries on its renewals; with none left it goes on while the lease has more
   than 5 s left, and stops past that (a push that filled the budget used to stop at step 7
   with most of its lease left, every retry alike under a slow D1: B4 review round 2). The seed import (§5) claims its 60 s lease once and never renews it: its writes
   are one batch, one D1 call.
1. Reserve the seq block ATOMICALLY as the first statement:
   `UPDATE meta SET value = CAST(value AS INTEGER) + ?n WHERE key='change_seq' RETURNING value`
   (n = max rows this request can write); assign `value-n+1 … value`. Never read-increment in JS.
2. Per mutation, in order — AFTER step 3's validation (a rejected op is never recorded, so a
   replay after a lost response re-rejects it instead of acking `applied` and swallowing the
   dead letter): if `applied_ops` already holds its opId (a `SELECT`), skip application but
   still ack `applied` (idempotent replay after a lost response), send the stored row back
   (step 8) and, for a review, queue its technique's step-7 recompute (covers a failure
   between the original op and its recompute). Else the op's writes and its `applied_ops`
   marker commit in ONE transactional `db.batch` — both or neither, so a mid-request failure
   never leaves a marker without its row.
   **The query budget.** D1 runs at most 50 queries per Worker invocation on Workers Free
   (`D1_QUERIES_PER_INVOCATION`; a `db.batch()` counts once), and a push used to spend about
   18 of its own plus 2–5 per op, so about six graded cards or a dozen edits pushed together
   failed on every retry. The pull is now ONE batch, and each valid op is charged its most
   queries before it touches D1 (`opQueryCost`: the `applied_ops` check, then the write batch
   alone for a log or the stored-row read and the write batch for an LWW table, plus 3 for
   its technique's step-7 recompute the first time a request grades it), against
   `SYNC_OP_QUERY_BUDGET` = 50 − the request's own 10 (session lookup and hourly touch, the
   lease claim with its retries, the seq reservation, the pull, the lease release) − 2
   spare. The op that would pass it, and every op after it, gets NO result: the device keeps
   them queued and pushes them in its next round (the first op always fits). An older bundle
   that pushes its whole outbox is served the same way.
3. zod-validate; on failure → result `{opId, status:'rejected', reason}` and CONTINUE with the
   next mutation. Never abort the batch. The Worker's own rules (`serverRuleProblem`) are
   refused the same way, before the `applied_ops` marker: a row past D1's 2,000,000-byte row
   limit (`D1_MAX_ROW_BYTES`, `rowSizeProblem`) as stored — text as UTF-8 bytes, any other value
   as 8, plus the record header: never less than the stored size — or, in a table that keeps
   revisions (not the append-only logs nor `NO_REVISION_TABLES`), as the revision copy a
   conflict archives (step 5: the stored row's JSON in a `revisions` row, which escapes can make
   twice its size or more); either write would fail on every retry, the copy at the row's first
   conflict, dead-lettering the other device's later edit. The reason names which. A media url off the stored-link
   rule is refused the same way. A write D1 itself fails deterministically — a
   constraint, or "string or blob too big" (`isDeterministicWriteError`) — is rejected too;
   anything else is rethrown (500, and the device retries the whole push).
4. Clamp incoming `updated_at` when it exceeds now + 5 min (clock-skew guard): to the later of
   server now and 1 ms after the stored row it replaces, never more than ~5 min ahead (owner decision
   2026-10-31 "keep it after", max review #36 — clamped to plain server now, a later edit from a
   clock more than 5 min fast lost to a row stored a little ahead by a clock fast by less) —
   and a review's `reviewed_at` (`review_log`, `rule_review_log`), the SRS fold's order key, to
   server now: a grade stamped by a clock far fast sorted after later grades and anchored
   `next_review` in the future for good (the logs are immutable); the device refolds from the
   stored row this response pulls back. (A review is a new row, with no stored row to land
   after: a grade clamped below an earlier grade from a clock fast by under 5 min folds before
   it — known limit.)
   Within one request a clamped write to a row the request already wrote goes 1 ms after that
   write (`createRequestClamp`): two writes to one row in one push keep their order instead of
   tying at server now (a tie keeps one of them, step 5) — a merge and its Undo, two merges into one
   card, or two edits of a card made offline on a device whose clock runs fast. A write based on
   one this request wrote (its `baseUpdatedAt` = the instant that write was sent with) is
   compared with what the request stored for it: the owner's own two writes in one push are no
   conflict (step 5).
5. LWW: incoming wins iff `incoming.updated_at > existing.updated_at` (strict). A tie with the
   same content (`sameContent`: every column but the seq and the instant) is a no-op, acked as applied; a tie
   whose content differs LOSES like an older write (owner decision 2026-10-31 "sync ties — rare
   - visible", max review #35, #43–#45: two devices trailing one stored row both stamped "just
     after" it, and the second edit reverted with no trace — the writers now land 1–999 ms after
     the row at random, `instantAfter`, so a tie is rare, and a differing one is kept). When
     incoming wins AND `existing.updated_at !== baseUpdatedAt`, copy the overwritten row to
     `revisions` and record a conflict. When incoming loses, ack applied (op consumed), copy the
     INCOMING row to revisions, record a conflict — and a differing tie also re-stamps the winner
     1 ms on with a fresh seq (both devices pull it again): a write built on the losing version
     held a base equal to the stored instant only through the tie, and in this request or a later
     one (the next round, a retry, another window) it overwrote the winner as the owner's own
     next write, no revision (#44). Re-stamped, its base no longer matches, so the overwrite
     archives the winner. NO_REVISION tables are not re-stamped (their losers drop silently). The
     cost, accepted (an op carries its base's instant, not which content it was built on): the
     WINNING device's own next write to that row, made before it pulls the re-stamp, is a
     conflict too — its own previous version goes to revisions with an "…was overwritten" toast —
     and a "changed since it was read" check there (a merge's `expect`, Tidy's `readAt`) refuses
     the unchanged card once.
     **Exception — `NO_REVISION_TABLES` (`graph_layout`, `weekly_themes`, `offmat_entries`;
     shared/constants.ts, read by `shouldArchiveRevision` in `worker/db.ts` and the engine's
     conflict toasts)**: a layout coordinate, a weekly theme pick or one off-mat input (an RPE, a
     distance) has no history value, so its LWW losers are
     dropped, not archived — neither branch writes a `revisions` row or records a conflict (the
     op is still acked `applied`), and the client raises no conflict toast for these tables
     either. Last drag / last pick wins, by wall clock (the step 4 clamp keeps a bad clock from
     pinning it; `repo.setWeeklyTheme` stamps a re-pick at least 1 ms past the stored row, so a
     device whose clock trails still wins with its later pick; the off-mat writer does the same
     per input, as long as the device holds the stored row — a stale device's edit still loses to
     a newer one it has not pulled, as last-writer-wins intends).
6. The append-only logs (`APPEND_ONLY_TABLES`: review_log, rehearsal_log, rule_review_log):
   INSERT OR IGNORE by id (no conflicts, no revisions). One list (`APPEND_ONLY_TABLE_NAMES`)
   drives this branch, the step-2 replay (a log echoes no stored row back) and the client's
   tombstone type (`TombstoneTableName` excludes `AppendOnlyTableName`).
7. **srs_state recompute**: for every technique that received review_log inserts (or replays)
   this request,
   recompute srs_state by folding SM-2 (`foldSrs`, shared §9) over ALL its review_log rows with
   `advances=1` (the first of each Paris day counting, §9), ordered by `(reviewed_at, id)`,
   starting from the row's `seed_*` fold base
   (§9 — the verbatim imported legacy state for migrated techniques, defaults otherwise; NEVER
   from bare defaults, which would erase imported history the log cannot reproduce). Write the
   result with a fresh seq, carrying `seed_*` through unchanged. srs_state is NEVER written
   directly by clients (mutations targeting it are rejected); it propagates to devices as
   ordinary pulled changes.
8. Response: `{results: [{opId, status: 'applied'|'rejected', reason?}],
changes: Record<table, Row[]> (all rows with updated_seq > cursor, plus the stored row of every
op that did not write its own — it lost the step-5 LWW, tied it, or was a step-2 replay whose
first response was lost — whatever its seq, `withWinners`),
conflicts: [{table, pk, replacedAt}], cursor: newMax}`. Those rows close a convergence hole:
   the device that pushed the op may have skipped the stored row on an earlier pull while its
   own op was pending (echo-skip, below), and its cursor has moved past it, so without it in
   this response the device would keep its own row forever (a weekly theme pick, a layout drag,
   an edit). A row whose pk the pull already holds is not added twice, and its seq never raises
   the cursor; the logs (`APPEND_ONLY_TABLES`) never lose, so a replay of theirs adds none.

**Client apply (sync/engine.ts):**

- Single-flight: one sync in progress; triggers during flight set a dirty flag → exactly one
  follow-up. Triggers: app start, `online`, `visibilitychange→visible`, debounced 3s after a
  local mutation, Sync now in Settings and a tap on Today's sync word (§7).
- **Rounds.** A round pushes the first `SYNC_PUSH_MAX_OPS` (20) ops in push order — every
  `positions` op first, then opId order (`pushOrder`: a card's row names its position, the one
  foreign key, and opIds are monotonic only within one page load — after the clock stepped
  back, a card queued by a new page could go before its new position and be rejected) — and
  the Worker answers the prefix that fits its query budget (server step 2). One sync keeps running rounds while
  each moves the outbox on (an op acked, dead-lettered or dropped as invalid) and ops are left;
  a round that moves nothing ends it (no hot loop). Bootstrap's drain runs rounds the same way
  — one per queued op at most, plus 20 for ops queued meanwhile — and fails if a round moves
  nothing.
- Apply the response in ONE Dexie `rw` transaction spanning mirror tables + outbox + deadLetter
  - syncMeta: upsert `changes`, remove acked ops, move rejected ops to deadLetter (+ toast
    "n change(s) could not sync"), advance cursor `max(local, response.cursor)` (monotonic).
    Sync toasts carry structural severity — `ToastFn(message, kind: 'info' | 'error')`, decided
    at the emit site (dead-letters and conflict overwrites are 'error'); the shell never
    infers severity from message wording.
- **Echo-skip**: when upserting pulled changes, SKIP any row whose (table, pk) has a pending
  outbox entry — local unpushed state always wins locally (prevents in-flight echo reverting
  the editor). Exception: srs_state and review_log changes are always applied.
- **Never over a newer copy**: a pulled row (or a catch-up's dump row) whose `updated_seq` is
  not above the mirror's copy's is skipped (`newerThanMirror`; a copy with no seq — written
  here, not echoed back yet — never blocks). Two windows run two engines over one mirror while
  the cursor only moves forward: a response applied after a newer one put the older version
  back for good, and the next edit built on it overwrote the newer one on the server.
- After pulling review_log changes, recompute local srs_state with the same `foldSrs` from the
  same `seed_*` base (client and server are deterministic twins) — the local review_log, a
  review not pushed yet included. A technique with a review not pushed yet is refolded so too
  when only its srs_state row came in: the server folded that row without the pending review,
  and local unpushed state always wins locally. (Until review round 5 such a technique was
  skipped, and the pulled row stood until the next sync — offline, for hours: the card due
  again right after its grade, and its next grade advancing SM-2 twice in a day.)
- Conflicts in response → toast "an edit to <name> was overwritten (kept on server history)"
  — never for a `NO_REVISION_TABLES` conflict (`graph_layout`, `weekly_themes`,
  `offmat_entries`; step 5: the server records none, and the client skips one anyway). The
  name is a card's, a position's or a concept's; a video's label ("the video “…”", else "a
  video"); an Inbox note's first 40 characters ("the Inbox note “…”"); a concept tag's two
  names ("the concept “Base control” on “Knee Cut Pass”", else "a concept tag") — never an
  id or a ULID (`conflictLabel`).
- **Pulled rows are validated as one response** (`syncChangesSchema`): a single row that fails
  its schema rejects the whole response, so the cursor never moves and the device stops
  syncing. Every row schema is therefore exactly what the server can hold, and
  `weeklyThemeRowSchema` is deliberately LENIENT (`week_start` any non-empty string,
  `position_ids` any string; the strict checks belong to the mutation schema): readers parse
  `position_ids` tolerantly (`parseThemePositionIds`) and skip rows they cannot use.
  `offmatEntryRowSchema` is LENIENT the same way (any non-empty scope and key, any value
  text); `readOffmatValue` skips what it cannot use. `mediaRowSchema` is LENIENT since the
  video links release (`provider`, `provider_id` and `url` any string; `owner_kind` and the
  instants stay strict): a card re-parses `url` and shows what it can't play as a plain link,
  or as a card without one. Before it, the media pull schema was strict, so an older bundle
  stalls on a Drive, file or other-link row until it reloads (§14 "Video links release").
- **The off-mat writer** (`app/db/offmat.ts` `setOffmatEntries`, a module of its own: `repo.ts`
  is on the graph's load path): one transaction per call over the mirror and the outbox; a
  refused value throws before it opens; an unchanged value or clearing an unset input writes
  nothing; a still-pending op for the same input is coalesced (outbox keys are not
  table-namespaced, so only `offmat_entries` ops go); a real edit's `updated_at` lands at least
  2 ms past the stored row's. **A default never beats a real value** (reviews 1 and 3): the RPE
  filed with a tick (`ifAbsent`) is written only while the input holds nothing here and no
  typed value waits for it, and stamped at the epoch when the device has no row (1 ms after a
  cleared one, so it never ties a real edit made over the same clear) — so a device that has not
  pulled yet, or whose app-start sync is still in flight, cannot fill its default over the RPE
  the other device logged; the server keeps the real value and hands it back. Typed inputs
  (notes, game plan) are drafts written once typing rests (`draftOffmatEntry`, 700 ms) and
  flushed on blur, week change, page hide and `pagehide` — a number field's are HELD (no rest
  timer: written on its blur, Enter or unmount, a week change or a hide — so not half-typed,
  unless the page hides mid-typing); a flush resolves false when a draft was not saved — its
  write failed, or its rule refused it — and tells the drafts' reporter
  (`registerOffmatFlushReporter`, the screen's toast), whoever asked: the rest timer, a blur, a
  field going away, a week change, the page hiding (only a blur's was told: max review run 2,
  offmat.ts:298 and :355); a draft's own retries stay quiet; flushes asking for one draft at
  once (a week change and the field's unmount) share one write, so one failure counts once; a
  refused draft is dropped alone ("Not saved: too long for this field." — in practice text past
  a field's limit, as WebKit's maxLength counts graphemes, not UTF-16 units), a
  failed write keeps every draft and tries it again by itself (after 1.4 s, doubling, at most
  30 s apart, six times) as well as at the next flush or blur, a draft leaves only
  once its write commits (and only if no newer draft replaced it meanwhile), and a direct
  write to an input takes the place of the older draft waiting for it — given back, to be
  tried again, if that write fails.
- **The media edit writer** (`app/db/media.ts` `editMedia`, a module of its own like the
  off-mat writer): a video's label and start, one transaction over the mirror and the outbox
  per call, at an instant strictly after the stored row. A start edit takes `url`, `provider`
  and `provider_id` from the parser fed the stored url (`parseVideoUrl(url, { start })`); a
  label edit keeps `url` verbatim; a start the link can't hold (Instagram, another link, a url
  this version can't read, one the start would push past 4,096 characters) is a RangeError
  before anything is written. Pending edits are NOT coalesced, unlike the off-mat writer:
  `media` keeps revisions, and a coalesced op's base would be a url the server never stored —
  a false conflict and its toast. A media conflict's toast names the video by its label
  ("an edit to the video “Kimura grip” was overwritten"), never by its ULID.
- `useSyncStatus()`: {state: idle|syncing|offline|error, pending, deadLettered}.
- **Bootstrap** (`GET /api/sync/bootstrap`): server reads change_seq BEFORE dumping tables.
  Client: always drain the outbox FIRST (push, or dead-letter rejects) before applying a
  bootstrap — after the preflight (the D13 layout backfill above) has queued anything it
  must; Settings' "Reload from the server" is blocked, saying what to do first, while
  pending > 0. What is still pending when the dump lands (a mutation that raced it, another
  tab's grade) is re-put over it, and srs_state is refolded for a technique whose review
  raced it in (local unpushed state wins, as above). The cursor written is the dump's — never
  `max(stored, dump)`: another window that synced during the dump fetch moved the shared
  cursor past the dump, and its rows were just cleared with the mirror; from the dump's cursor
  the next pull brings them back (keeping the higher one hid them for good). First run (an
  empty device's sign-in): bootstrap then normal syncs; a device that holds data resumes at a
  sign-in instead (§5 "401").

Unit tests (vitest, pure functions): LWW decide table, tombstone-vs-edit both orders,
echo-skip, replay idempotency, two-device offline review interleave → identical foldSrs
result on both sides, technique_concepts tuple-pk round trip; Phase 5: the `graph_layout` pk
and echo-skip, `layoutRowsToBackfill`, the preflight order and the layout conflict skip
(`tests/sync-engine.test.ts`), the `push` flag at every `persistLayout` site
(`tests/graph-store.test.ts`) and the runner's mirror-first order
(`tests/graph-store-binding.test.ts`); weekly theme: the strict push / lenient pull schemas and
the `syncChangesSchema` key (`tests/shared-contracts.test.ts`), the `weekly_themes` pk, echo-skip,
conflict skip and the shared late-table catch-up — one dump for two owed tables, a device that
already caught up its layout, a pending pick kept (`tests/sync-engine.test.ts`) — and the round
trip on a real local D1 —
migration 0007, a re-pick replacing the week with no revision, an older pick dropped, a
non-canonical list rejected (`tests/weekly-themes-d1.test.ts`); Off the mat: the entry
contract — registry pin, canonical text, strict and tolerant reads (`tests/offmat-entry.test.ts`)
— the strict push / lenient pull schemas, the tuple pk that must name the row and the
`syncChangesSchema` key (`tests/shared-contracts.test.ts`), the third catch-up table
(`tests/sync-engine.test.ts`), and a real local D1 — migration 0009, two inputs of one week
edited on two devices both kept, a later edit replacing an input with no revision, an older one
dropped with the winner returned past the cursor, a tie, a cleared input, a clamped far-future
instant, unknown / non-canonical / mismatched-pk edits rejected — and two devices through the
real engine and writer on the same D1: an offline tick and a desktop note both survive, the
later edit of one input wins on both, a trailing clock still wins, a burst of taps pushes one op
(`tests/offmat-entries-d1.test.ts`); the writer itself (`tests/offmat-repo.test.ts`).

**`applied_ops` is never pruned** — known, bounded growth: one row per applied op, so one per
dragged position per sync window for `graph_layout` (the writer coalesces offline drags) and
one per position per Auto-arrange.

## 5. Worker API (all under /api, Hono, session auth)

**Auth (in-app password, sessions).** The user creates their password IN the app; the
`AUTH_TOKEN` secret survives only as the break-glass recovery credential.

- Password record in `meta` key `auth_password`: `{version, salt, verifier}` where
  `verifier = sha256(derivedKey + ':' + salt)` and `derivedKey = PBKDF2-SHA256(password,
AUTH_KDF_SALT, 600k, 32B)` computed **client-side** (Workers free tier ≈10ms CPU; the
  server does one SHA-256). Min length 8 is client-side by construction — the server never
  sees the raw password. KDF params in shared/constants (`AUTH_KDF_*`).
- Sessions table (migration 0002): server stores `sha256(sessionToken)` only; token is 32
  random bytes base64url returned once. Sliding TTL `SESSION_TTL_DAYS = 180` from
  `last_seen_at`, touched at most hourly (a failed touch is ignored: it only delays the
  window, never fails the request it rides on); expired rows purged lazily. A login or a
  setup gets its session only while the password is still the one it checked or wrote (one
  `INSERT … SELECT … WHERE` on `meta`): a password changed in between leaves it no session
  (login 401, setup 409).
- Lockout in `meta` key `auth_failures`: ≥5 failures / 15 min → login 429 `{error: 'locked',
retryAfterS}` (+ Retry-After header). Global, not per-IP. Each login counts itself BEFORE its
  password is checked, by compare-and-swap on the stored value (`reserveLoginAttempt`):
  parallel guesses each count (a read-modify-write let N of them add one), a right password
  starts the count over, and an attempt still contended after 5 swaps is refused (429), never
  left uncounted. A right password counts until its own reset: at 4 failures, two right logins
  at the same moment can see the lock (429) — try again.
- Pre-auth routes (mounted before the middleware): `GET /api/auth/status` →
  `{passwordSet}`; `POST /api/auth/login` `{derivedKey, label?}` → `{sessionToken}` (401
  wrong / 409 not-set / 429 locked); `POST /api/auth/setup` `{derivedKey}` with the
  AUTH_TOKEN secret as bearer (constant-time) — creates OR resets the password and revokes
  all sessions; `GET /api/auth/ai-check` (session OR recovery bearer) → one minimal Haiku
  call proving the ANTHROPIC_API_KEY secret is valid — `{ok, model} | {ok:false, reason,
message?}` — ops diagnostic, no data exposed. Session-authed: `POST /api/auth/change-password` `{currentDerivedKey,
newDerivedKey}` (403 on wrong current — NOT 401, so the client's global re-onboard handler
  stays quiet; revokes all other sessions), `POST /api/auth/logout`, `POST /api/auth/logout-all`
  (all except caller).
- Every other `/api/*` route (health included) requires a live session bearer, resolved by
  `resolveSession` in worker/auth.ts. Clients never see AUTH_TOKEN except when typing it into
  the create/reset form. localStorage key: `matmind.session` (legacy `matmind.auth_token`
  is cleared on sight). Login/setup/status calls in the client use RAW fetch — a 401 there
  means "wrong credentials", not "session expired", and must not dispatch
  AUTH_REQUIRED_EVENT.
- **"401" — the shell is hidden, not unmounted.** AUTH_REQUIRED_EVENT goes out for any
  session request answered 401 (the session revoked on the other device, a password change, a
  logout in another tab), its detail the token that request carried, and from "Log out on
  this device", its detail `{reason: 'logout'}` (`authRequiredOutcome`). A 401 for a token
  another tab has since replaced changes nothing. Otherwise the token is cleared and the
  unlock screen shows, with "Sign-in required: your session was rejected" only when the stored
  token itself was refused: a logout, or a 401 once nothing is stored (a request in flight
  across a logout, a second 401 after the first cleared the store), is quiet — "Log out on this
  device" clears the store before its request goes. A caller's
  own "check your connection" toast is skipped for a 401 (`isSignInRejection`): the unlock
  screen says why. "Log out on this device" ends its session with a raw fetch, so a session
  already gone is no error. **Signing in again resumes** (owner decision 2026-10-30): a device
  that holds data — a cursor, a queued or a failed change — keeps its mirror, its outbox and
  its failed changes, and a sync round goes out with the new token (`signInSync`); only an
  empty device takes the full dump (bootstrap) behind "Setting up". A failed download keeps
  the new session: the screen says "Signed in, but the download didn't finish…" and offers
  Try again; a session refused meanwhile goes back to the form. Every login used to bootstrap:
  the mirror wiped, failed changes' local effects lost, and a failed drain threw the new
  session away. The full re-download stays in Settings. The resumed round starts afresh (the
  backoff the signed-out rounds grew is reset). Known limits: the app closed on the retry
  screen opens signed in on the empty mirror, which the first round (from cursor 0) fills;
  a 401 for a token another tab has since replaced shows nothing (a Settings action then
  does nothing that time; the next try goes out with the new token).
  The signed-in shell stays mounted beside it, hidden in an `<Activity>`
  (`ui/layout/SignedInShell.tsx`): its effects stop — the sync bridge's listener, the
  shortcuts, every live query — but its state stays, so a half-typed Capture note or an
  editor's unsaved fields are there again after the login (they used to be thrown away with
  the routed tree). Back on the unlock screen still moves the hidden routes (the router sits
  outside the shell): the screen it leaves goes, with its state. Shown again, effects run
  again: Capture's share merge skips a query it already merged (Save and Clear strip it by
  hand, unseen by the router), and a cancelled "Structure now" leaves its button ready. A modal sheet inside closes while hidden — the effect that opened its
  `<dialog>` closes it in its cleanup, as an open modal would keep the top layer and make the
  unlock form inert — and opens again with the shell. The rail's padding keys on the tab bar
  only while no unlock screen is beside it (`#root:has(> .k-tabbar):not(:has(>
.k-onboarding))`). Nothing mounts before the page's first sign-in.
- **The gate's two forms** (unlock; create or reset) are each a form of their own that opens
  with the cursor in its first field, and a field is never disabled while an answer is on its
  way: that would drop the cursor, and a phone's keyboard with it, just as the password has to be
  typed again. A second submit meanwhile sends nothing. The page fills the screen without
  scrolling: `#root` keeps no room there for a tab bar it does not have.
- `.dev.vars.example` documents `AUTH_TOKEN=dev-token` (recovery), `ANTHROPIC_API_KEY=`;
  `.dev.vars` gitignored.

- `POST /api/sync`, `GET /api/sync/bootstrap` — §4.
- `GET /api/export` → zip (fflate) of `notes/*.md` (one per position: H1 + intro + H2 sections
  with metadata comments), `gameplan.yaml`, `concepts.yaml` — faithful inverse of the legacy
  format (in_gameplan=1 techniques appear in gameplan.yaml; all techniques appear in notes;
  `concepts.yaml`'s mapping keys each card as a legacy reader derives its node, `sanitizeId`
  of its current name — not its stored id, which a rename keeps — and joins the links of two
  cards whose names sanitize alike, the format's one node per name: max review run 4) —
  plus `videos.yaml` when any media exists (video attachments grouped by owner kind → owner
  id, `{url, title?}` in sort_order, each `url` as stored, so it carries the link's start —
  `&t=`, `t=` or `#t=` — and other links ride along too; a NEW file over the legacy format —
  legacy readers ignore unknown files). **Plus `techniques.json`** (card steps amendment, review 1,
  2026-10-29; `buildTechniquesJson`): every exported card `{id, name, position_id,
position_name, type, notes_md, updated_at}`, its notes byte for byte — the notes files are
  the legacy format (a card per `##`, notes trimmed), so a card whose notes hold a `## ` line,
  or a position intro with one, cannot be read back from them; `npm run notes:audit --
--backup` reads this file (an older backup without it is read from the notes files, said to
  be approximate, never given a ✓). Seed import does NOT accept legacy videos (the legacy
  format has none) but the endpoint accepts a `media` array for backup round-trips. **A backup zip
  contains no graph layout** (Phase 5): coordinates have no legacy representation, and adding
  them would break the faithful-inverse contract; a layout is recovered from D1 by bootstrap,
  or recomputed by the deterministic skeleton. **Nor any weekly theme** (`weekly_themes`, §3)
  — the legacy format has no review themes; the themes live in D1 and come back by bootstrap,
  and a lost one is a single re-pick. **Off the mat IS in it**, as `offmat.json` when any input
  holds a value (`buildOffmatJson`, `worker/export.ts`): `{format: 'matmind-offmat', version: 1,
profile, weeks: {<Monday>: {key: value}}, competitions: [{id, …}]}`, keys sorted, cleared or
  invalid inputs and deleted competitions left out — a NEW file over the legacy format, like
  `videos.yaml`, because these are real logs (sessions, notes, body weight) that a lost
  database would not give back. It is a readable copy: no endpoint imports it (the seed
  endpoint takes `offmat_entries` rows; a lost database comes back by Time Travel, §14).
- `POST /api/import/seed` — fills an EMPTY database only: 409 once any synced table holds a
  row, checked under the sync lease. Its writes are INSERT OR REPLACE by id at fresh seqs, past
  LWW, revisions and the SRS refold — but each row's `updated_at` / `reviewed_at` is clamped
  like a push's (§4 step 4: a seed stamped by a clock far fast beat every later write until
  real time passed it) — so on a database in use they would roll every
  row they cover back to the seed, on the server and, through the pull, on every device. The
  migration applies `seed.sql` itself (`--remote` for a live database that is still EMPTY —
  seed.sql is INSERT OR REPLACE at low seqs, a rollback on one in use); nothing in the app
  calls this route. Its writes are ONE `db.batch()` — one D1 call against the per-invocation
  cap, one transaction — with the srs_state defaults read off the seed (the database is empty):
  a real deck (~550 rows) fits Workers Free's 50, and a failed import leaves the database
  empty, to be run again. Row by row it passed the cap midway and a retry met the 409 (max
  review run 4, content.ts:324).
- `GET /api/health` → `{ok, version}`.
- `GET /api/dedup/keep` → `{pairs: [[id, id]…]}`; `PUT /api/dedup/keep` `{add?, remove?}` (each
  ≤ 200 pairs) → `{pairs}` as stored: the deck check's "Keep both" (§7 Library). Stored in
  `meta` key `dedup_keep_pairs` as JSON — every pair in one order (the smaller id first),
  unique, sorted; at most 2,000, and the list must fit its one `meta` row (413 beyond either:
  ids are uncapped, like the push schema's); 400 on a bad body. Server-only state (no
  migration, never synced, not in a backup zip — a lost list only asks a pair again): a write
  is compare-and-swap on the stored text (`UPDATE … WHERE value = <read>`, or
  `INSERT OR IGNORE` the first time), retried 3 times, then 409 — two devices' patches never
  overwrite each other. Works without the AI key.
- AI endpoints §6.

## 6. AI integration (Worker-side, @anthropic-ai/sdk)

Facts (verified against the current API reference — do not "correct" from memory):

- Models: `claude-haiku-5-5` for capture structuring (the owner's pick after the dedup eval,
  2026-10-21: 59 of 60 cases right, ~3.5 s, against Haiku 4.5's 55 of 60); `claude-opus-4-8` for concept
  suggestions, recall grading, ask and the deck check's judge; `claude-opus-5-5` for Check
  formatting's "Fix with AI" (owner decision 2026-11-03). Constants in
  `src/worker/ai/client.ts`.
  Client: `new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 })`.
- `claude-opus-4-8`: NEVER send `temperature`/`top_p`/`top_k` (400) or `budget_tokens`; use
  `thinking: {type: "adaptive"}` where reasoning helps. Haiku 5.5: adaptive thinking is on by
  default and left on (what the eval measured); never `budget_tokens`, a non-default
  `temperature`/`top_p`/`top_k` or an assistant prefill (each a 400).
- `claude-opus-5-5`: thinking is always on — `{type: "disabled"}`, `budget_tokens`, a sampling
  parameter and a prefill are each a 400 — so `output_config.effort` is the control; its
  default is `medium` (Opus 5's was `high`), pinned (`NOTES_EFFORT`). `thinking: {type:
"adaptive"}` is still sent, so the fallback model thinks too. The refusal fallback is the
  server-side beta (`server-side-fallback-2026-06-01`, `fallbacks: [{model: "claude-opus-4-8"}]`
  — the array form SDK 0.110.0 types) through `AiDeps.createBetaMessage`; a fallback runs
  without Opus 5.5's thinking blocks (they bind to it). Caches from 512 tokens.
- Structured output: `output_config: {format: {type: "json_schema", schema}}` — schema with
  `additionalProperties: false` + `required` everywhere, no recursion, no min/max. Parse first
  text block, zod-validate. Check `stop_reason` BEFORE content: `refusal` → 422 with friendly
  message; `max_tokens` → 502.
- Prompt caching: stable big context (the 175-concept taxonomy from D1; notes-format
  conventions) in a `system` array block with `cache_control: {type: "ephemeral"}`; volatile
  data in the user message. (A prefix under the model's minimum is silently not cached — 1,024
  tokens on Opus 4.8. The structure prompt with the real deck's capture index, about 5,700
  tokens on Haiku 5.5, is cached: a second call reads it from the cache, measured 2026-10-21.)
- max_tokens 4096 for the JSON endpoints but the deck judge (`DEDUP_MAX_TOKENS` 16,000:
  adaptive thinking at `output_config.effort: 'high'`), capture structuring
  (`CAPTURE_MAX_TOKENS` 16,000: Haiku 5.5 thinks before its JSON) and the format fix
  (`FORMAT_MAX_TOKENS` 16,000: thinking, then the whole notes); `/api/ai/ask` streams (SSE
  passthrough).

Contracts (zod in `src/worker/ai/schemas.ts`, response types shared):

- `POST /api/ai/structure` `{rawText, hint?}` → `StructureProposal{targets: [{positionId? |
newPosition?: {name, kind, type?}, entries: [{action: 'new'|'append'|'update', techniqueId?,
name, notesMd, metadata?: {type?, leadsTo?, trigger?, priority?, cue?, giOnly?},
maybeSameAs?, reason?}]}], summary}`. System: the notes conventions and the **capture index**
  (`formatCaptureIndex`, prompts.ts; `/ask` keeps its own `id — name` index): per live position
  its live techniques as `id — name · type · when: <trigger> · → <leads-to position>`, a
  reference page's type shown as `[page]`, the trigger clipped to 90 characters. Model must
  preserve the user's wording — structure, don't
  rewrite. The call carries the **dedup judgement** (§3 "One card per move per position") — no
  second AI call: every technique exists once (the same move in the same position — a synonym,
  an abbreviation, the name without "from <this position>" — is an `append` with its
  techniqueId); a transition filed at either end is appended to; the same technique from a
  different starting position is a new card; one entry per move per proposal; a `[page]` takes
  a note only when the note is about it; a variation is an `append` whose notes start with a
  `### <variation>` line; a variant from a situation the note states is `new`, named and
  triggered in the note's words, with `reason` saying how it differs (never an invented
  trigger); when unsure, `new` + `maybeSameAs` (that card's id) + `reason` — only for the same
  move under another name, never a different move of the position. Tightened after the dedup
  eval (2026-10-21): the position is the one the user starts in (attacking "from side control"
  is Side Control Top) and never a new one the index has under another length of name; a note
  is appended only to a technique of the same move (a Kimura from mount never into "Armbar
  from Mount"; `[page]`s keep their own rule); escapes go under Escapes, where the index
  files every escape, whatever position they start from; `update` only when the note corrects something, `notesMd`
  holding only the corrected lines (the model never sees a card's notes) — to add, `append`;
  an `append` or `update` carries the technique's name as the index writes it (a variation's
  own name goes in its `### <variation>` line); Kimura and Americana are two submissions; the
  user's own words stay (pronouns, articles, order), only split into bullets and labels. The
  call pins `output_config.effort: 'medium'` (what the eval measured) and `CAPTURE_MAX_TOKENS`.
  A refusal (422, `code: 'refusal'`) or a cut-off answer (502, `code: 'cut-off'`) is named to
  the user in each screen's own words (`aiFailureKind`); any other failure keeps the screen's
  own message. `reason` is one
  sentence the user reads (the client trims it to 240 characters). Both fields are optional:
  an old bundle strips them (`structureProposalSchema` is a plain object), and an older
  proposal parses as before. The client acts on them in its plan (§7 Inbox). **House format
  (card steps amendment, 2026-10-29):** after zod the route returns
  `formatProposalNotes(proposal)` (§10) — each entry's `notesMd` tidied, layout only, with the
  matcher's reading of the note unchanged; nothing else of the proposal moves. So every device,
  an old bundle too, stores what the Inbox showed, and the prompt is unchanged (no paid eval:
  `scripts/dedup-eval/run.ts` formats the same way, so a run measures what the route returns).
  Proposals stored before the deploy keep their notes as the model wrote them; the Inbox's
  update rule (`keepsEveryLine`) reads a card's lines as written or once both sides are tidied,
  so a layout difference never turns an update into an append. CPU (review 1): the safety
  net reads a note only when a rule changes it (memoised, a titled reading only when a heading
  names a title), so a capture already in the house format costs ≈0.3 ms and a 48-line one with
  fixes ≈2.4 ms warm; known limit: the first capture in a cold isolate pays the regex and JIT
  warm-up (≈12 ms measured in Node), an occasional overrun the Workers CPU limit tolerates.
  Tests: `tests/worker-ai.test.ts`, `tests/f8-inbox-dedup.test.ts`.
- `POST /api/ai/concepts` `{name, notesMd, trigger?, existing: string[]}` →
  `{suggestions: [{conceptId, confidence: 'high'|'medium'|'low', reason}]}` (≤6, exclude
  universal + existing; conceptId MUST be one of the taxonomy ids — zod-check server-side
  against D1 and drop hallucinated ids).
- `POST /api/ai/recall-grade` `{techniqueName, notesMd, cue?, recalledText}` →
  `{suggestedQuality: 0-5, missedPoints[], gotPoints[], comment}`. SM-2 math stays client-side.
- `POST /api/ai/ask` `{question}` → SSE text stream. Context: position/technique index + top-N
  keyword-ranked notes server-side (no embeddings in v1), stable part cached. The prompt assumes
  nothing of the athlete: no belt, no game but the notes' own.
- `POST /api/ai/dedup` (the deck check's judge, §7 Library "Find duplicates") `{positions:
[{id, name}], cards: [{id, positionId, name, type, trigger, leadsTo, notesMd}], pairs: [{key,
aId, bId}]}` (≤ 25 pairs, ≤ 50 cards, notes clipped to 1,200 characters and every other
  text field clipped too — never inside a surrogate pair (`shared/clip.ts`: half an astral
  character is an invalid request to the Messages API; a cut may still split a grapheme such as
  👍🏽, which is harmless) — ids, `leadsTo` included, as stored, uncapped;
  `leadsTo` the destination's id as the app resolved it; `shared/deckCheck.ts`
  `deckRequestSchema`; a verdict may echo a pair's key escaped as the prompt shows it) →
  `{verdicts: [{key, reason, relation: 'same'|'variant'|'distinct', confidence:
'high'|'medium'|'low'}]}`. System (static, cached; `ai/dedupJudge.ts`): the owner's rule — one
  card per move per position, one transition filed from both ends is one card, the same
  technique from another starting position is another card — worked examples from the real
  deck and the shapes to expect (long enough to be cached: Opus 4.8 caches from 1,024 tokens);
  the user message lists the cards (position and destination by name, trigger, notes)
  then the pairs. The answer is made safe whatever the model says (`filterDeckVerdicts`):
  unknown or repeated keys dropped; across two positions anything but a both-ends pair is
  `distinct`; a `same` / `variant` between two card types, or two destinations in one
  position, is at most `medium` (never merged without the user); `reason` trimmed to 240
  characters; verdicts in the request's pair order. 400 on a bad body or a pair naming a card
  it does not send; errors as above (503 no key, 422 refusal, 502 failure).
- `POST /api/ai/format` (Check formatting's "Fix with AI", §7 Library; owner decision
  2026-11-03) `{name, notesMd}` (name 1–500, notes 1–8,000 characters; `shared/notesFix.ts`
  `formatRequestSchema`) → `{notesMd}`: the card's notes with its advice applied, in the house
  format, the word rule checked (§10 AI format fix amendment). The route tidies the notes
  without the matcher's net (`tidyForFix`) and asks Claude to apply the AI-fixable advice
  (`aiAdvice`: all but `no-steps` and `kept-as-is`; none → 422 `nothing-to-fix`, no call). System
  (static, cached; `ai/formatFix.ts`): the house format, the word rule as the app checks it and
  five worked examples shaped like the deck (each tested to keep the rule and clear its
  advice); the user message names the card, the advice (with the words of its place) and the
  notes. Opus 5.5 at the pinned effort, JSON `{notesMd}`. Its answer is tidied the same way and
  judged: the word rule (`keepsWords`), the advice it left, the gain (`fixesAdvice`: fewer
  findings, none of a kind grown). Clean (the rule kept, no AI-fixable advice left) → 200.
  Otherwise ONE retry as a fresh single-turn request (`retryRequestText`: the notes, the advice,
  the version that failed and where its words part from the notes, its shape, the advice it
  left) — no conversation, so no thinking or fallback block to echo back. The best version that
  keeps the rule with a gain wins (fewest advice left; a tie goes to the retry); none keeps the
  rule → 422 `changed-words` (`changed-shape` when every version kept the words and broke only
  their shape, `ruleBreak`); none with a gain → 422 `no-gain`; a failed retry after a good
  first version → 200 with the first. The client's signal (`c.req.raw.signal`) is passed to
  the call — best effort: it fires on a disconnect only with the `enable_request_signal`
  compatibility flag (the default from 2026-11-17; `wrangler.jsonc` pins an earlier date), and
  the client never writes an answer it stopped waiting for. Errors as above (400 bad body, 503 no key, 422 refusal, 502 cut-off or failure).
  Tests: `tests/format-route.test.ts`. **Eval** (`npm run eval:format`, run 2026-11-03 with
  the owner's OK, the plan's ≤ $2): 12 of 12 cards fixed at `medium` — the ten cases of
  `scripts/format-eval/cases.ts` (one or more per kind of advice) and the 2026-10-29 backup's
  two (Back Escape System's five `1.` lines → steps, Single Leg's 300-character step → a step,
  two `**OR:**` branches and a detail) — each in one call (no retry), median 4.4 s, $0.11 for
  the run (the system prompt read from the cache); so `medium` stays pinned. The model's
  permitted fallback targets (`/v1/models` with the beta header): `claude-opus-4-8`,
  `claude-opus-5`. Re-run after review round 1's stricter rule and prompt (2026-11-03): 12 of
  12 again, one call each, $0.11.

Degradation: every AI feature wraps a working manual path (manual merge editing, manual
concept tagging, manual 0-5 grade). Offline or error → inline message + manual path.

## 7. Screens & routes (React Router 7 declarative, React.lazy per screen)

Tab bar (thumb-zone, 5 slots): **Today** `/` · **Graph** `/graph` · **Capture** (center FAB)
`/capture` · **Review** `/review` · **Library** `/library`. Settings gear on Today header.
The Review slot carries a neutral queue-count Badge (Phase 3; the weekly theme's queue since
2026-10-08, "Weekly theme" below): `useDueCount(now)` runs `countThemeQueue`
(`screens/today/dueCount.ts`, re-exported by todayLogic) over the review cards, the weekly theme
rows and this week's `review_log` (`reviewed_at >= queueLogSince(now)`, local Monday 00:00) — the
same count as Today's "Review N cards" — with `now` from the shared `useWallClock()` (refreshed on
`visibilitychange → visible`, at local midnight and after a sleep, so the Monday rollover
re-counts). The same read gives the instant a theme card next comes due
(`nextThemeQueueIso`), and the badge asks the clock to wake then (`useClockWake`): it counts
that card at that very instant, and every screen on the shared clock moves on with it — a
Review left open re-plans from an instant no theme card came due after (review round 5).
It is hidden at 0, before the data loads and after a failed IndexedDB read
(`loadDueCount` resolves `undefined` instead of rejecting). The tab bar mounts outside the route
error boundary, so the badge (`ReviewDueBadge`) also sits in its OWN small `ErrorBoundary`
(`fallback={null}`, reset by the wall clock): anything it throws leaves the Review tab without a
badge, never a blank app. The tab bar imports only `useDueCount.ts` + `dueCount.ts` (types-only
imports plus the import-free `shared/reviewCard.ts` and the import-light `shared/weeklyTheme.ts`,
whose only imports are the import-free `day.ts` / `ids.ts`), so todayHooks / todayLogic stay out
of the entry chunk. The count is over review cards only (`dueCount.reviewCards`): a reference page
(§3) is never queued, nor a card outside the theme; without a theme it is 0. The badge is part
of the link's accessible name ("Review 3 queued" — queued, not due: the weekly queue holds cards
not yet asked this week too), and is never the accent or the danger tint: the FAB is the shell's
one fill.

**URL safety**: technique/position ids contain `/`, `&`, `.`, even `%` — EVERY generated link
must `encodeURIComponent(id)`, and every `:id` param reader takes the param AS THE ROUTER HANDS
IT: React Router decodes the path per segment before matching (`%2F` back to `/` in a splat),
so a second decode turned an id holding a valid escape (`kesa_70%30_pressure`) into another id
(max review run 5, nav.ts:10). The `/technique/:id` route cannot match embedded slashes →
register it as a splat (`/technique/*`). Graph deep links keep RAW ids in the fragment
(`/graph#entry_to_slx` — legacy-compatible; `/` is legal in a fragment) with `%` alone escaped
(`graphHashId`): the graph decodes its hash (`idFromHash`, since a browser percent-encodes what a
fragment may not hold raw, é included).

**Shell** (Phase 4 — `routes.tsx`, `App.tsx`, `src/app/ui/layout/*`; `docs/SPEC.md` is where
these contracts live, the code comments point here):

- **Page crossfade** (React `<ViewTransition>`): every route element goes through `page()` in
  `routes.tsx` — a `<ViewTransition default="none" enter="page-in" exit="page-out">`, keyed per
  screen component, around ONE stable host, `div.k-page`, that the screen renders into. The key
  turns a change of screen into an exit plus an enter (a same-screen change — `/rehearse` →
  `/rehearse/:id`, `/library` ↔ `/library/:positionId` — keeps the boundary and the screen's
  state, and does not fade); `default="none"` keeps a Transition inside a screen (a deferred
  search, a Suspense reveal, the graph's filters) from snapshotting the whole page; the host
  keeps a screen that swaps its root while loading (Today's spinner frame) from detaching the
  captured element, which makes Chrome skip the fade. `.k-page` must never get a `display` (a
  `display: contents` host has no box and cannot be captured; tests/shell.test.tsx). The graph's
  `<ViewTransition>` sits INSIDE its `<Activity>` (React fires enter / exit only for a boundary
  directly inside an Activity that is shown or hidden). Opacity only, and the exit is faster
  than the entry (`--dur-fast` out, `--dur-base` in); reduced motion is CSS only (React does
  nothing for it in view transitions): both switches zero the `page-in` / `page-out`
  pseudo-elements and every UA default (`::view-transition-*(*)`: the root snapshot's
  crossfade, any named group's morph and fade), which would otherwise hold the tap-swallowing
  transition overlay up for ~250 ms after the cut. The tab bar is outside every boundary:
  `layout/tabbar.css` names it `k-tabbar`, lifts its group above the screens' snapshots and
  holds it still, so the tab pill
  springs and the bar is never cross-faded. Only a Transition-marked navigation animates:
  `<NavLink>` clicks are (`BrowserRouter` wraps its location updates in `startTransition`);
  programmatic ones go through `navigateWithTransition(navigate, to)` (`layout/transitions.ts`:
  the `g` chord, a technique row of the Library pane) or their own `startTransition`
  (`useSmartBack`'s fallback). A page swapped behind an open sheet (`navigateUnderSheet`: the
  search's results) does not fade: the browser paints a transition's pictures over everything,
  the sheet included, so its type `under-sheet` maps both classes to `none` and `tabbar.css`
  takes the root's and the tab bar's names away; the sheet sliding off the page is the motion. Browser Back / Forward is a popstate that React finishes
  synchronously: an instant cut, by design. **Caveat:** a `flushSync` anywhere in the commit
  aborts the whole transition — if tab crossfades ever stop playing intermittently, React
  Flow's and motion's `flushSync` paths are the first suspects. A browser without View
  Transitions (`@supports not (view-transition-name: none)`) gets `.k-screen`'s 6 px rise
  instead, the one mount animation there; it runs on `--dur-base`, which both reduced-motion
  switches set to 0 ms.
- **Loaded ahead** (`ui/whenIdle.ts`; 2026-12-29): each screen is its own chunk, and once the app
  is idle, after the search's, Review's, the Library's and Capture's are loaded, one idle moment
  each, so a first tap does not wait for its code. Only with the service worker in control, so
  from its cache, never over the network; a load that fails says nothing, and the tap asks again.
  Kept because it measured faster: at a quarter of the processor's speed, a first opening took
  514 / 527 / 329 ms instead of 688 / 741 / 408 (medians of nine, two builds side by side).
- **Scroll restoration** (`layout/useScrollRestore.ts` via `<ScrollRestore/>`; react-router's
  `<ScrollRestoration>` needs a data router and throws under `BrowserRouter`): keyed on
  `location.key` ONLY — a kit Sheet's history entry and the graph's selection spread
  `history.state` and keep the key, so closing a sheet with Back scrolls nothing. A PUSH or
  REPLACE starts at the top; a POP returns to where that entry was left (the top if it never
  was). The offset is saved in a layout-effect cleanup — which is why `<ScrollRestore/>` stays
  ahead of the route error boundary in `App.tsx`, outside `<Suspense>` — and on
  `visibilitychange → hidden` / `pagehide`, in memory (a reload forgets). A POP that lands
  before the screen's data paints is re-applied each frame for at most `SCROLL_RESTORE_FRAMES`
  (10) frames / `SCROLL_RESTORE_MS` (300 ms), and the user's first wheel, touch or key cancels
  it. Never on the graph (`/graph*`: `.g-screen` is fixed and `<Activity>` keeps its inner
  scrollers) and never for the router's `default` key (a fresh load, or an entry written with
  `null` state). `main.tsx` sets `history.scrollRestoration = 'manual'`. **Every**
  `history.pushState` / `replaceState` writer under `src/app` spreads the existing state
  (`{ ...window.history.state, … }`): `null` would wipe react-router's `{ usr, key, idx }` and
  break scroll restoration and smart back for the rest of the session (tests/shell.test.tsx
  scans for it, no exceptions). An inner scroller (the Library detail pane) follows the same
  pattern: save in a null component rendered first, restore in the screen's layout effect.
- **Desktop ≥ 840 px** (CSS only, one DOM tree — tests/icons.test.tsx still counts five tab
  glyphs): the tab bar becomes a 76 px left rail (`--rail-w`, the FAB last and pinned to its
  bottom by CSS `order`), `#root` pads left by it, the fixed graph screen starts right of it,
  toasts sit beside it, and `--tabbar-h` is 0 so every "clear the bottom bar" rule reclaims the
  space. The Library goes two-pane at the same width (`useWideLayout()`); the graph's side panel
  opens at 1024 px (`BP_PANEL`). The breakpoints are literals in the media queries;
  `--bp-rail` / `--bp-panel` are documentation only. Screens cap at 640 px (`--content-max`),
  `Screen variant="wide"` at 1120 px. **Known contradiction:** the PWA manifest keeps
  `orientation: portrait` (§11) — an installed phone app is portrait, and a desktop browser tab
  ignores the member, so the rail layout is what a desktop user sees.
- **Keyboard shortcuts** (a fine pointer only, `useFinePointer()`; `layout/shortcuts.ts`
  `SHORTCUTS` is the one table the sheet renders): `g` then a letter within 1.2 s navigates —
  `g t` Today, `g g` Graph, `g c` Capture, `g r` Review, `g l` Library, `g i` Inbox, `g s`
  Settings, `g h` Rehearse, `g w` Off the mat, `g u` Rules —, `/` opens the search (Search,
  below) and `?` the shortcuts sheet (a modal kit Sheet grouping
  `SHORTCUTS` by scope). **Ctrl / ⌘ + Enter is the main button of what you are typing**
  (`pressesSave`, `ui/kit/enterKey.ts`; 2026-12-29): Capture's Save, the typed recall's Check or
  Reveal, an editor's Save. A form inside an editor, a video's link or label, is what you are
  typing there: the chord is its Add or its Save, and leaves the editor open (review 2026-12-30:
  it saved the card and dropped the link). Each screen calls that button's own handler, so it is
  never a second action; the sheet lists them, and the search's arrows, by the screen they are on. The sheet
  is how the chords are found: the tab links carry no `aria-keyshortcuts`, because ARIA
  separates alternatives with spaces and has no key-sequence syntax ("g t" would announce two
  single-key shortcuts that do not exist); the attribute is for real single-key or modifier
  shortcuts only (tests/shell.test.tsx). One `document` keydown listener in the capture phase
  (`useShortcuts`) bails on `defaultPrevented`, a held Ctrl / Alt / Meta, a typing target (a
  field, a select, an editing host) and any open modal `<dialog>` — not one on its way out: the
  kit Sheet marks its dialog `data-closing` as soon as its exit starts, and the dialog stays
  `:modal` for the ~0.2 s it animates out (over once it is out of sight, `sheetExitSpring`: a
  modal holds the page behind until then), so `OPEN_MODAL_DIALOG`
  (`ui/kit/modalDialog.ts`, read by `useShortcuts`, the Sheet's own `coveredByModalDialog` and the graph's `GraphKeys`, so during an exit the graph's peel chain runs, never the non-modal sheet's own Escape)
  skips it and a `g l` typed right after Escape closed the `?` sheet navigates (B14, checked in
  Chromium at 1280) — and calls `preventDefault()` only for a key it acts on. It stands down wherever another surface owns the keyboard
  (`keyboardOwner`): on `/graph` the chord is off (its `g` is the recall card's "got it"), and so
  is `/`, which is the map's own search there, while
  `?` still works; while a GradeRow outside the graph is mounted (Review, a self-test) nothing
  fires. `shortcutCollisions()` (tests/shortcuts.test.ts) proves no live global binding shares
  a first key with the graph's or the grade row's keys.
- **Page titles** (`usePageTitle`, 2026-12-29): each page has its own name in the browser, on its
  tab, in the list the Back button opens and in a bookmark: "Review · MatMind", or "Review" alone in
  the installed app, whose window says MatMind already. `Screen` sets it from its `title`, or from
  `pageTitle` where the heading is not the page's name (Today's says "Rest day") or there is none
  (a session). The technique page gives its card's name, the wide Library the position open in it,
  the sign-in screen the app's. The map stays mounted behind the other pages, so its name comes
  from the address, in `App.tsx`, outside the graph's load path. A page never takes its name back:
  the next one sets its own.
- **Escape precedence** (one layer per press, the top one first):
  1. the top native modal `<dialog>` — every modal kit Sheet (the editors, the shortcuts sheet,
     Capture's attach picker, …) gets Escape as the dialog's `cancel` and closes (a dirty
     `EditorSheet` arms its two-step discard instead); every other Escape listener checks for an
     open `dialog:modal` (one not already closing) and stands down;
  2. on the graph, the toolbar's overflow menu when it is open (a window capture listener that
     stops propagation, so the map does not also peel);
  3. the graph's keys (`GraphKeys`, document bubble phase): a non-empty search field is cleared
     first, otherwise ONE layer peels in PEEL_ORDER (the Graph bullet below; the non-modal
     technique / position sheet is one of those layers), and the event stops there;
  4. a non-modal kit Sheet anywhere else closes on its own window listener;
  5. nothing else: the shell shortcuts never bind Escape (it only drops a pending `g`), and
     Capture has no Escape handler, so Escape never destroys an unsaved draft.
- **Back**: a nested screen's back control is `PageHeader`'s (§8) and never dead-ends.
  Settings and the technique page use `useSmartBack(fallback)` (§8 hooks — history back when
  `history.state.idx > 0`, otherwise a replace to `/` or `/graph`); a Library position page goes
  back through history when the list opened it and otherwise links to the list with its query;
  an Inbox item's back clears its search param (not a history move).
- **Search** (`src/app/search/`; the one helper the redesign added, owner's pick 2026-12-16): one
  field over the techniques, the positions, the concepts and the rules, from any screen, offline.
  Every page header ends with its magnifier (`PageHeader`, §8), but the Library list's, which has
  a field of its own; a running session has no header, and the graph its own search, whose last
  row asks this one the same words. It is a kit
  Sheet at one height (`full`) whose head is the field, the keyboard up at once.
  `<SearchHost/>` (in the shell) loads its code once the app is idle and keeps the closed sheet
  mounted, because iOS gives the keyboard only to the tap itself; a tap before that opens it when
  it arrives, and a load that fails says so and is asked again by the next tap.
  **What a query means** (`src/shared/search.ts`, pure, one index per group, built once per
  change of the rows): every word must be found, in any order and unfinished ("but gu" is
  Butterfly Guard), spelt as the deck spells it or not (`names.ts`: "slx", "knee cut",
  "escapes", and "knee cu" on its way there); the little words are optional. A hit is as good as
  its weakest word (`TIER`): the whole name, its start, its words, inside one (from three
  letters), then the position or type it sits in, its trigger or cue, then its notes
  (`notesLines`, from three letters). What was typed ranks before another spelling of it; ties
  keep the A-game first, then the Library's order. A hit its name does not explain shows the line
  that does, the words found in weight (`lineAround` keeps them in sight). One wrong letter
  ("trianlge") is forgiven only when no group has an answer, in names and positions, and the list
  says so ("Nothing says “trianlge”. Close to it:").
  **The groups** (Techniques, Positions, Concepts, Rules: five rows each, then "Show N more")
  come in the order of their best hit, the rules after what the deck names and before what only
  its notes mention. The rules' techniques answer through "Can I…?"'s own matcher
  (`searchTechniques`), so what names nothing there names nothing here — and, as it forgives no
  slip, a close word brings back the rules' other pages, never their techniques (review
  2026-12-17: "chokw" offered the spinal lock "without a choke"). A technique opens its
  page, a position its Library page, a rules technique "Can I…?" already asked (`/rules?q=`), the
  section's other pages themselves. A concept has no page: its definition opens under its row
  (`ListRow` `expanded`), with the way to its techniques on the map when the map has any. Nothing
  typed: the last six opened from here (`matmind.search-recent`, this device), or how to ask; a
  concept read from that list opens where it stands, the order moving only when the list is shown
  again (review 2026-12-17: it jumped to the top under the finger). **Back**: a result opens over the sheet's history entry, which keeps the words (`searchQuery`
  in `history.state`), how far the results were scrolled (`searchTop`, given back once, before
  the paint; results only — "Recently opened" comes back reordered, the row just opened first,
  so at its top; other words then start their own list at its top) and the groups unfolded by "Show N more" for those words (`searchMore`, in place,
  marked with the list that unfolded them — the sheet, the map's search or the Library's list —
  so an entry built from another one never opens its groups; written at the unfold and again on
  the entry a row is opened from, whichever it is, so the Library on a wide screen, whose list
  stays across its own entry and a position's, keeps them both ways; review 2026-12-17), so Back
  shows the results again as they were left, at the row opened — on a phone without the keyboard — and
  Back once more the page they were asked from; a reload there does the same. The host owns the
  entry's key while the sheet is gone (`holdSheetHistoryKey`, §8 Sheet). The page opens behind
  the sheet, which then slides off it (at most 400 ms later, when the page's code is still
  loading); the page you are already on only closes it. **Keys**: ↓ enters the results, ↑ ↓ walk
  them, Enter opens the first, a letter goes on in the field (a digit too: the results are
  type-ahead, `data-typeahead` from `ui/kit/typeahead.ts`, which the grade keys and the app's
  shortcuts take for typing, so a self-test behind is never graded from the list — review
  2026-12-17; the map's search and the Library's list are the same), Escape empties the field,
  then closes. On a phone the keyboard's Search key, and scrolling the results, only put the keyboard
  away. How many were found is said in a live region.

- **Weekly theme** [owner decision 2026-10-08 — **the theme is the only review**]: Review asks ONE
  theme a week instead of every due card of the deck. A theme is 1–12 positions (graph
  positions or thematic pages) picked in the weekly theme picker (`screens/weekly/`); its
  **cards** are the review cards filed under a theme position plus the cards elsewhere that LEAD
  INTO one — entries, `sanitizeId(leads_to)` as the graph resolves it (`shared/weeklyTheme.ts`
  `inTheme`, on rows, never the map's view: off-map cards and thematic pages count). Single Leg
  X holds its 12 cards + 2 entries; Back Control its 2 finishes + 7 back takes.
  **The queue** (`dueCount.inThemeQueue`): a theme card is queued when it is due (SM-2) OR has
  not been asked yet this week — any `review_log` row since local Monday 00:00, from any grading
  surface, logged-only included (`askedSince`). So every theme card comes up once a week, then
  SM-2 decides the repeats (a new or forgotten card returns the next day, then three days
  later). SM-2, `canAdvanceSrs` and the folds are untouched: a pulled-in card that is not due
  advances on its first grade of the day, exactly as review-ahead does, so an often-picked
  theme's intervals grow faster than pure SM-2 — accepted: the weekly rotation now decides when
  a card comes back, SM-2 the repeats inside the week. **Cards outside the theme are paused**:
  no queue, count or link offers them (`?all=1`, `?ids=` and `?position=` all stay inside the
  theme), but their SM-2 state stays the **score** — the graph's due marks, the Library's due
  counts, a technique's "Due for review", What's fading and the picker show what really needs
  review. The graph's Learn tools (recall, quiz, tour) and a technique's self-test stay open on
  any card: deliberate study, not the queue; their grades feed SM-2 as before.
  **The week** is the local Monday–Sunday (`shared/day.ts`, the one day boundary). A pick writes
  that week's `weekly_themes` row (`repo.setWeeklyTheme`, §3: synced, the last pick wins); **a
  week without a pick carries the latest earlier one** (`activeTheme`, `carried`), so Review
  never blocks: Today asks "Keep this theme?" with Keep (this week's row, the same
  positions, so a running session is kept) and Change, the two side by side at every width,
  while the carried theme runs on. A Keep
  (Today's, or an untouched "Set theme") confirms the theme in force: over this week's row it
  writes nothing, and with none it writes the row stamped at the epoch — any real pick of the
  week beats it, so a device that had not pulled the other's pick no longer overwrites it with
  last week's theme (`setWeeklyTheme(…, { keep })`, max review run 2). Only a
  device with no theme ever chosen asks first (Today's sign and Review's empty state are the
  pick prompt). Rows dated after this week are ignored (a device ahead of this one wrote them);
  dead positions are filtered out, and a row left with none falls back to an earlier row —
  silently when it is this week's: the week has a pick, so it is not `carried` and Today asks
  no "New week" question mid-week (a Keep could not write over that row; max review run 2).
  **The picker** (`WeeklyThemePicker`, a modal sheet loaded on first opening by
  `LazyWeeklyThemePicker`, from Today and from Review's empty states and summary — never from
  the card flow, whose digit keys GradeRow captures document-wide): every live position and
  thematic page with at least one card in scope, grouped Positions / Thematic pages, sorted by
  need (due desc → mean retrievability asc → name), each with its score — "14 cards (2 entries) ·
  3 due · 9 new · last theme 3 wk ago" (`WEEKLY_THEME_COPY`; due = reviewed and overdue, new =
  never reviewed, the last theme counted by spans, since a carried theme stays in force),
  wrapped, never cut; multi-select `role="checkbox"` rows, opened on the theme in force — every one of its positions
  listed, even one left with no card in scope, so an untouched "Set theme" is a Keep — at most
  12; the sticky footer "Set theme (N cards)" counts the deduped union. Each opening starts over
  (`draftFor`: no selection, no save error from the last one; a closing keeps the draft, so the
  exit never flashes the old selection), and a save answers only the opening that started it
  (a Cancel and a reopening while it is in flight never get its error or its close). When the
  button that opened it is gone after a pick (Today's prompt becomes the theme, Review's empty
  state a session) — or is hidden, or is `<body>` (Safari and Firefox on macOS focus nothing on
  a tap) — focus goes to that screen's action, scoped to the routed page (`.k-page`, never the
  hidden graph): the sign's button on Today, Review's Reveal or its empty state's first action; the kit
  Sheet's `returnFocus` (`closeFocusTarget`, `restoreFocusAfterClose`). For 30 frames AND
  600 ms after the close (`FOCUS_WATCH_FRAMES` / `FOCUS_WATCH_MS`, both spent before it stops:
  a 120 Hz screen burns frames, a long render burns time), focus on `<body>` with no usable
  target of the watch's own (none yet, or the opener it went back to was removed a frame
  later) tries the fallback again. Anything else is the user's and ends the watch: focus moved
  elsewhere, or on `<body>` while its target is still on screen (a click on text, or on a
  button Safari and Firefox on macOS do not focus). A fallback counts only inside the page host
  the sheet renders in (`.k-page`, the graph's `.g-screen`), so a sheet a route change closed
  never pulls focus onto the next page.
  **Legacy parity**: this is legacy `quiz.py <thematic>` (one notes file's due cards) done per
  position, plus the once-a-week pull-in; legacy `--due` (every due card of the deck) is dropped
  on purpose, by this decision. **Learning note**: a weekly theme is blocked practice at the week
  level, traded for alignment with what is drilled on the mat that week and a bounded load;
  interleaving stays available inside a theme (`?mix`, the Mix switch), since its entries come
  from other positions.

- **Today `/`** [F4; learning upgrades Phase 3 — `docs/learning-loop-spec.md` §3.3; rebuilt by the
  UX redesign, 2026-12]: the date, then "Training day" or "Rest day" as the title (TRAINING_DAYS =
  Mon/Wed/Thu/Sat in constants), the Settings gear, the magnifier — ONE header element in every
  state (the spinner while the live query loads, the empty gameplan, the data), so the answer
  swaps only the body under it and the page crossfade never sees the frame replaced. **The sync
  speaks only when it has something to say** (`SyncPill`, `syncNotice`), under the title: no
  connection ("Offline · 2 changes to send"), a sync that did not finish, a queue still there
  after 15 s (`QUEUE_PATIENCE_MS`: the second after a write says nothing), or a change the server
  refused. A tap syncs now and the word stays, "Syncing…", until that settles; a refused change
  takes a decision, so its tap opens Settings, which lists it. Sync now itself lives in Settings.
  The body is one column, and two from 1024 px (`Screen variant="columns"`): the week and its
  drill, then the rest. In order:
  1. **The week's sign** (`WeekCard`, the kit's `Plate`, region "Today’s reviews" in every state):
     the theme's positions as a station's name (up to three lines at the sign's size, smaller
     beyond), each the way to its Library page `/library/<enc>` with what it has due beside it
     (SM-2 due among its theme cards, own + entries: a score, never a review of its own); Change,
     the only one on the screen; the week's cards as one line of stops (`ProgressTrack`, "9 of 17
     done", "2 today"; theme cards only); the weeks-on-track line; and the body's ONE filled
     button, "Review N cards" → `/review`, N the weekly theme's queue (`countThemeQueue`, the tab
     badge's count). **Empty queue**: "All 17 done" with a check, and the button becomes a
     secondary "Review ahead" → `/review?all=1` (inside the theme). **A new week with no pick yet**:
     the sign is headed "New week" and asks "Keep this theme?" with Keep and Change (§7 "Weekly
     theme"). **A theme with no card in it** says so; Change is the way out. **No theme ever
     chosen**: the sign is the prompt "Pick this week’s theme", its one filled button "Pick a
     theme" opening the picker. The theme used to stand on this screen twice (a row of the hero
     and a row of chips), and the count three times (ring, button, badge).
  2. **The drill** (`DrillCard`, shared with Review's summary), "Tonight’s drill" on a
     training day, else "Rehearse today": "When" and the card's trigger (`Situation`), or "From" and
     its position when the trigger is blank; the technique's name with its star and "due", which
     opens its page; its cue; "Rehearse" → `/rehearse/<enc id>` and "See on the map" →
     `/graph?nav=tonight#<rawId>` (`drillHrefs().tonightHref`: the graph opens its lists on the
     Tonight tab with that technique selected; the raw id rides in the hash). `drillPlan` (pure)
     builds it from a technique. Absent when there is nothing to suggest.
  3. **Off the mat** (`offmat/OffmatTodayCard.tsx`, the planner's entry, always there once its
     data is in — also under the empty gameplan): its title is the link to `/offmat`, the week's
     belt beside it (compact, your belt's colour), then what today holds, first that applies ("Today: 4×4 run #1 ·
     35 min" and where it lands, "Done today: …" and what is next, a competition's day or its eve —
     "Autumn Open today", "… tomorrow" —, "Week complete", a club day with every session of the
     day — on the big sparring's eve, "No off-mat work: big sparring tomorrow" —, "Rest today: big
     sparring tomorrow", "Nothing off the mat today"), another competition phase or the lighter
     week as a line; secondary and ghost actions only — the screen's one filled button stays
     "Review N cards" —: "Start timer" (`/offmat/timer?session=<id>`), "Mark done" (ticks today,
     the default RPE; with two sessions today it names the one it ticks, "Mark 4×4 run #1 done",
     and after a tap it holds a moment as "Ticked", so the second tap of a double tap never ticks
     the next one — review of section 6; its notice offers "Log it", that session's log), "Add
     your log" (`/offmat?open=<id>`). Its OWN live
     query (`useOffmatToday`: this week's rows on, the competitions, the profile), so
     `TodayScreen.tsx` keeps exactly one; its words are `offmatTodayModel.ts`
     and `offmatNames.ts` — light: it never reaches the timer, the charts, the research texts
     or the screen's copy (tests/offmat-today-card.test.tsx walks its imports).
  4. **What waits elsewhere** (`LinkCards` "Also waiting", side by side while each keeps its
     words, not there when both have nothing to say — also under the empty gameplan):
     - **Rules** (`rules/RulesTodayCard.tsx`): ONLY when it has something to say — rule questions
       due (a changed rule's included: "1 question due · a rule changed, 1 asks again") → the drill
       on its first question (`rulesDrillPath`, `/rules/drill?start=1`), or a competition the app teaches within 21 days, a row of its own ("Paris
       Open", "In 12 days · gi · the IBJJF rules"; an ADCC Open's are "the ADCC Open rules
       (Europe)", the rules the app teaches) → `/rules/<federation>`; never a permanent entry (the
       Library holds that). The hub's own counts (`drillCounts`, one function). Its OWN live query
       (`useRulesToday`: the rule answers and the off-mat rows from this week on), and the rules
       model (`rulesPlan` and the question bank, ~25 kB) imported LAZILY: Today opens without it
       and the card appears once it lands; Today's clock wakes when the next rule question comes
       due (`useClockWake`), so a due question shows at once, not on the next hourly tick
       (tests/rules-today-card.test.tsx walks its static imports: never the rules model, never
       the wording). Rule answers count in no line, badge or "weeks on track".
     - **Inbox** (`inbox/InboxTodayCard.tsx`): the Library's own card, "Inbox" and "2 notes to
       file", there whenever a note waits and gone when none does. A phone used to reach the Inbox
       through Capture, whose keyboard came up on the way.
  5. **What's fading** (`FadingCard`): up to 3 positions whose mean retrievability over their
     REVIEWED techniques (repetitions > 0) is below 90 %, lowest first: the name (its Library
     page), a bar (`Meter`) and the percentage, "152 due · 161 total", and "5-min rescue" →
     `/review?position=<enc>` (`&all=1&cap=6` when none is due; never `mix=`) — only on a position
     IN the weekly theme: outside it the row is the score alone, no review link. The panel is
     absent while no position has a reviewed technique, and reads "Nothing: every area holds at 90% or more." when none fades. It is deliberately not the theme's positions nor "This week's theme"
     in the map's lists (`useFocusAreas`).
  6. **Yesterday's captures (k)** (`YesterdayCard`), mornings only (before 12:00 local):
     yesterday's inbox items (any status but discarded) first, then techniques created yesterday;
     at most 3 listed, each opening its note (`/inbox?item=<id>`) or its technique; "Review them"
     → `/review?ids=<a>&ids=<b>` (the captured review cards IN the weekly theme; the others wait
     for theirs), or "Open inbox" when there is nothing to review.

  **Weeks on track** (replaces the daily streak; `todayLogic.weeksOnTrack`, derived from the logs
  on every read, nothing persisted, so there is nothing to migrate): an activity day is a local
  day with ≥ 1 `review_log` row (logged-only included) or ≥ 1 `rehearsal_log` row. A week
  (Monday–Sunday, local) is on track with ≥ T activity days, where T is Settings → Training →
  **Weekly target** (1–7, default 5 = the four training days + 1; `localStorage`
  `matmind.weekly-target`; a change re-evaluates history and re-renders Today and the Review
  summary live). W = consecutive on-track COMPLETED weeks (at most 52 walked back), + 1 once the
  current week is on track; the current week never counts against W, so a miss is counted only
  once the week completes. A completed week exactly one day short (with some activity) is
  repaired automatically, at most once per 4 weeks; a second short week inside that window, a
  week short by two or more, or an empty week ends the run. This week's target stays reachable
  while `active + days left − (today active ? 1 : 0) ≥ T` (today is counted once). The line reads
  "W weeks on track · a of T days this week", "First week · a of T days so far" (W = 0), "W weeks
  on track · a of T days this week · (T−1) of T keeps the run" (owner decision 2026-10-09: the
  week's total in the line's own notation, so it never reads as more days to come; T is out of
  reach, but the repair is free for this week —
  no repair in the 3 completed weeks before it — and T − 1 ≥ 1 days are still in reach, so the
  week would complete as a repaired week; `weekRepairInReach`) or "a of T days this week · new week
  Monday" (out of reach of the repair too). No loss wording and no fire icon anywhere (the
  copy-lint test). The deprecated consecutive-day streak (its model field, its pure function
  and its hook) was deleted in Phase 4 (P4-T8); `activityDays`, the day set weeks on track counts,
  stays.
  **Empty DB**: "Your gameplan is empty", and Capture as the way to start; Off the mat, Rules and
  the Inbox stay under it.
  The suggestion algorithm is `todayLogic.pickSuggestion` (pools: A-game due → A-game → due →
  any; tiebreaks ease → next_review → name — every pool inside the weekly theme when one is in
  force and holds cards, the whole deck otherwise) and is THE shared implementation —
  Rehearse's default, the Review summary's drill fallback, the graph's Tonight drill and its
  home camera consume the same function with the same theme rows, so every screen names the
  same technique.
  Reviewed-today counts use the same population as the queue: the live **review cards**
  (`dueCount.reviewCards` — alive techniques of alive positions, reference pages excluded, §3) of
  the weekly theme. Every Today number reads the review cards: the button's count (`themeQueueCards` over
  `themeState`, the tab badge's count), the total count (a deck of reference pages only is the
  empty-gameplan state), the suggestion, What's fading, the focus areas, and the "Review them"
  link of Yesterday's captures (a reference page captured yesterday is listed, but its id never
  joins `?ids=`). `countDue`, the deck-wide SM-2 due count, stays as a score. `now` comes from
  `useWallClock()` (refreshed on `visibilitychange → visible`, at local midnight and after a
  sleep, §8), and every
  derived value (due, retrievability, morning, week) reads that one `now`, so counts can't go
  stale overnight.

- **Review `/review`** [F5; learning upgrades Phase 3 — `docs/learning-loop-spec.md` §3.1]:
  session = the weekly theme's queue (§7 "Weekly theme": theme cards due or not yet asked this
  week) ordered by overdue-ness, FROZEN only from a non-empty, key-matched emission, with the
  last session's grades laid over it where it does not hold them yet (`sessionView`: a re-plan
  right after a grade — the midnight re-plan of a summary finished at 23:59:59 — never puts the
  card just graded back in a due queue, and never waits for the read; review ahead and `ids`
  still hold every card they name, whose next grade only logs; the frozen cards are the read's
  own, and every state the screen shows without a session reads the same view, so no gate
  shows a spinner for a queue the plan sees empty) (loads are
  tagged with their position filter, and carry the weekly theme's raw inputs — its rows, the
  positions, this week's `review_log` — in the SAME emission, the rule computed at render time
  for the week in force, `reviewThemeFor`, so a Sunday read never leaks into Monday; a stale or
  empty emission never freezes — the empty states stay live and un-stick when data arrives;
  changing the filter, any queue option below or the theme's positions changes the session key
  and discards the active session); `?position=<id>` filter (inside the theme); `?all=1` =
  review-ahead (all THEME cards, soonest next_review first). **Queue options** (`reviewLogic.buildQueue` options; every
  one is part of the session key, `sessionKeyFor`): `?mix=1` interleaves positions (never two
  cards of one position in a row while another position is left, preferring a same-type
  technique from another position — confusables side by side), `?mix=0` forces it off, and
  without `?mix` the stored preference (`matmind.review-mix`, default off) is re-read each time
  the URL's query changes and never on its own (the Review tab or a filter change re-plans with
  the latest choice; the summary chip, which does not touch the URL, never re-plans the finished
  session) — and one choice wins over all three, `?mix` included: the summary chip's pick that a
  re-plan IN PLACE carries ("Across midnight" below), held until the URL's query next changes,
  which drops it for good (`useMixChoice`, `effectiveMix`); the zero-due chip, which writes
  `?mix`, replaces it; `?cap=<n>` keeps the first n cards after mixing; `?ids=<id>` (repeated) replaces the
  due / all pool with exactly those techniques (non-due included, unknown ids ignored), inside
  the theme. **The theme option** (`QueueOptions.theme`, always set by the screen — an empty one
  queues nothing, never the whole deck) keeps every pool inside the weekly theme, and the
  session key holds the theme's sorted position ids — not its week, so Keep and the Monday
  rollover never discard a running session, while a real change, local or pulled, re-plans (a
  grade still in flight records, `appendResult` keeps it out of the new session). Every
  pool is review cards only: `repo.loadReviewCards` never returns a reference page (§3) and has
  no opt-in (only the Library's position list reads the pages, for its count), so a reference
  page's id in `?ids=` is ignored like an unknown one and never reaches a queue, a count or a
  grade. **A frozen card that stops being a review card mid-session** (made a reference page,
  deleted, or its position deleted, in another tab or on another device whose edit is pulled
  while the session runs) is skipped, never asked or graded: the screen reads, live and tagged
  with the card's id, whether the card on show is still one (`repo.isReviewCardId`). A grade
  that races the read is refused by `recordReview` (§3, `NotAReviewCardError`: nothing
  written), and the refusal is recorded as the second sign. One decision, `reviewLogic.skipPlan`,
  takes either sign and skips only once the screen's live card list no longer holds the card:
  a refusal comes back before that list re-reads (the grade's transaction was queued ahead of
  the live query), and a session emptied by an early skip would be planned again from the
  stale list and ask the card again. The card then leaves the frozen queue (`skipSessionCard`:
  only that card, the graded ones keep their places; a session emptied before any grade is
  dropped and planned again from the live cards) with the toast "No longer a review card:
  skipped", once, and only when a card actually left: the skip records the session it
  produced, and the toast waits for the render that commits it, so a skip that lost to a
  re-plan shows none.
  The empty states speak of review cards and never claim that every technique is one: an empty
  deck is "No review cards yet" ("Capture notes from the mat or import your legacy data. New
  techniques are review cards; reference pages stay in the Library."), a `?position=` with no
  review card is "No review cards here" ("Nothing in this position is a review card yet.
  Reference pages stay in the Library."), and `?ids=` that name no review card (unknown ids,
  reference pages) show "Nothing to review here" ("None of the linked techniques is a review
  card. Reference pages stay in the Library.") rather than "Nothing due right now"; its first
  action is then the plain theme session of the same filter, "Review due (n cards)" (`ids` and
  `all` dropped), when any theme card is queued, with "Review ahead (n cards)" second. The
  theme's own states, in order after those: no theme ever chosen → "Pick this week’s theme"
  ("Review follows one theme a week: the positions you pick and the cards that lead into
  them.") with "Pick a theme"; nothing in view belongs to the theme → "No review cards in this
  theme", "Not in this week’s theme" (a `?position=` outside it: "These cards wait for a week
  whose theme holds them.") or, for `?ids=` of review cards outside it, "Nothing to review here"
  ("None of the linked techniques is in this week’s theme."), each with "Change theme"; and an
  empty weekly queue → "Theme done for today" ("<theme>. Next review <when>.", the soonest due
  theme card or next Monday 00:00, whichever comes first, `nextThemeReviewIso`) with "Review
  ahead (n cards)" (the theme's, capped), the Mix switch and "Change theme". Every line is in
  `reviewLogic.SESSION_COPY`, under the copy lint. The session bar's note, under its line, names
  the theme ("Single Leg X", `themeLabel`, `sessionNote`) and adds "· review ahead" under `all`
  or `ids`; the count sits at the bar's end ("2/14"), and the line's accessible name says the same
  ("Cards of Single Leg X, review ahead"). The "Mix
  positions" switch (`SwitchRow`, with what it does: "Cards of different positions in turn, not one
  position at a time.") lives only on the empty-queue EmptyState (it toggles the preference AND writes
  `?mix`) and on the summary (the preference only; "Keep going: review ahead" carries the
  pick): never in the card flow, so a running session cannot be re-planned under the user —
  nor can "Change theme", which the card flow never shows.
  **Card, situation first**: the front shows the position name → the situation, the screen's one
  moment (the kit `Situation` at sign size: the amber "When" tag over the trigger) → "What do you
  do?" → a one-line recall field → the dock. The technique name,
  cue, notes, grade row and interval previews are NOT in the DOM before reveal (front and back
  are conditional subtrees). **The one exception: a trigger-less card is asked by name**
  (owner decision 2026-09-28, below). A blank trigger (whitespace only) is no trigger, and
  such a card has no situation to ask, so its front shows the position name → "Key points of
  <name>?" (`p.rv-situation.rv-situation--name`, the only place a name is on a front; it has no
  "When" tag, so the two kinds of
  question read apart at a glance) → the type as a hint when one is set ("Type:" and the type,
  beside its stop) → "What makes it work?" → the recall line ("One line: the key
  points") → the dock; its cue, notes, grade row and previews stay off the front like
  every card's. Trigger-less siblings are told apart by their names, so no list place is
  shown. Every line of the question side ("Key points of <name>?", the "Type:" label, both asks and
  placeholders) is `CARD_COPY` in shared/situation.ts ("When" is the kit Situation's own tag), which the copy lint covers
  (`tests/copy-lint.test.ts`); `situationFor(t)` reads the technique alone. The back, the
  grading and `recordReview` are the same for both kinds of card. The recall line is ALWAYS
  there, offline too (autofocused only on a fine pointer, so a phone keyboard never covers the
  situation; Ctrl / ⌘ + Enter in it is the button under it). Offline, AI off, or an empty
  line → one "Reveal" button; online + AI on + text → "Check my recall" (`/api/ai/recall-grade`
  suggests a grade + got / missed points) and "Reveal without checking"; a failed or offline
  check reveals anyway with a verbatim message. The back (the kit Reveal's blur-in) keeps the
  position + situation header and shows "You said: …", the name with its priority (the kit
  `PriorityBadge`, on the back only), the AI result, the notes timeline (§10, in the card's
  category colour), the cue and
  "See on the map" (`/graph#<rawId>`) — or, for a card the map does not show (`isOnMap`: off
  the game plan, like every card 0006 fills, or in a thematic position), "Open the technique" to
  its own page, since `/graph#<id>` would open the bare map — then the kit **GradeRow** in the
  Dock, with the AI's suggestion ringed. `review_log` stores
  `recalled_text` (the trimmed line, offline too) and `ai_suggested_quality` (only when a check
  returned). **A card you leave through its own links is found as you left it** (`reviewDraft.ts`,
  2026-12-29): turned over, with what you said and the AI's check, already paid for; not turned
  over, with its line. One card, in memory, given back to that same card for half an hour after it
  was left; its grade lets go of it, as does the next card, or a grade from anywhere else (its due
  time moved). Card enter / exit is the `springs.ui` slide (`CardStage`): the first card of a
  session appears in place, every later card slides in, and the back's Reveal and GradeRow
  enters play on every card, the first included (the stage never passes `initial={false}` to
  `AnimatePresence`: that flag would block every enter inside the first card).
  **GradeRow** (`ui/kit/GradeRow.tsx`, the one 0–5 row: Review, the technique self-test and the
  graph's recall card): six ≥ 48 px buttons captioned Blackout / Wrong / Almost / Hard / Good /
  Easy, split by a visible gap into "Forgot" (0–2, SM-2's q < 3 restart) and "Recalled" (3–5);
  each grade a surface step in its meaning's tint (danger / warning / positive), and Easy filled
  `--positive` (the row's one fill, never the accent). Under each caption a labelled interval PREVIEW, `previewGrade(srs, q, now)`:
  "→ 3 d" or "logged only", titled "Preview: …" — a preview, never a gate: the write's
  `canAdvanceSrs` decides and the toast / summary report what was recorded. The preview is
  visible and spoken, not only hovered: one caption under the buttons, "Preview: next review if
  you pick that grade", and each button's accessible description (`aria-describedby` → a
  `hidden` span) says it in words — "Preview: next review in 3 days" / "Preview: logged only,
  reviewed today" — while the visible "→ 3 d" is `aria-hidden`. When every grade would only be
  logged, the six slots stay empty and the caption says it once ("Already reviewed today: logged
  only, next review unchanged"). The row is an inline-size
  container: below 400 px its column gaps go 6 → 3 px and captions tighten (-0.02em; 11 px below
  356 px), and below 452 px the caption is at most 13 px, so text size L and XL — 13.5 / 15 px
  captions — fit too (at 15 px "Blackout" crossed its button by 2 px on a 390 px phone, and again
  on 432–458 px phones, where the gaps are back to 6 px): "Blackout" stays inside its button from
  320 px up at every text size; below 328 px (a 320 px phone's
  288 px row, 286 px in the graph's recall card) the gaps go to 2 px, the 2 | 3 gap to 8 px and
  captions to 10 px at -0.04em, so the six ≥ 44 px buttons fit down to a 284 px row. The
  interval under a caption takes the caption's size at every one of these steps, 12 px at most
  below 452 px (four digits, "→ 2888 d", are wider than "Blackout"), and never
  wraps: "→ 118 d" stood on two lines on a 390 px phone and made every button taller. Digits
  0–5 grade through a document CAPTURE listener while the row is mounted (not from a text field nor
  a type-ahead list — the search's results, the map's search, the Library's list, `data-typeahead`
  — not while a modal dialog covers the row, `coveredByModalDialog`; not with
  Ctrl / Alt / Meta, a held digit once, never while the row exits; review 2026-12-17); rows inside
  `screens/graph/**` pass `keyboard={false}` (the graph owns its digits). Haptic `confirm`
  (12 ms) on 3–5, nothing on 0–2: the row is the one haptic owner of a grade. On a fine pointer
  the Review back and the self-test focus the row GROUP (`tabIndex -1`, `preventScroll`; it draws
  the kit focus ring, 2 px `--outline` 2 px out, with its buttons' `--r-sm` corners), never a
  grade button: digits grade, but the Enter that revealed (its auto-repeat, a second press) or a
  Space to scroll cannot press "0 Blackout", and the answer is not scrolled away. For every
  consumer the row also cancels the native activation of a grade button by an Enter / Space
  auto-repeat, or by a key whose press began before the row mounted (`blockGradeActivation`, the
  row's capture-phase key handlers): only a fresh press on a button the learner tabbed to grades.
  **Known limit** of the preview: a pulled `srs_state` whose `last_review` is another device's
  review from today reads "logged only" while the local `canAdvanceSrs` (no local row today)
  advances (and an imported card whose legacy review was today, likewise); off Paris time,
  once the Paris rule made a local day's first grade logged only, the preview (it reads
  `last_review` only) can show "→ N d" for the next grade that local day, which the gate logs
  only too — and such a refusal on the next local morning is announced "already reviewed
  today" (the counted grade was the previous local evening); the recorded outcome always
  replaces it. A grade this device records as advancing is one the fold counts
  (the gate keeps to the fold's Paris day); a grade of the same card made on the other device
  the same Paris day, synced later, can still make it logged only (§9). **Caption vs AI rubric**: grade 5 is
  captioned "Easy" in the UI while the worker's recall-grade rubric still words 5 as "perfect
  recall" (the worker prompt is unchanged); both name the top grade.
  **Grade semantics** (shared `canAdvanceSrs` in srs.ts): a grade advances srs_state only when
  the card is due OR it's the technique's first grade of the (local) day — and never on a
  Paris day that already advanced it, the fold's day (§9: a device off Paris time, or the
  25-hour autumn Sunday's card due again, used to file an advance the fold dropped, with a
  "Graded" toast); otherwise the review is logged with `advances=0` and UI says "Logged. Next
  review unchanged: already reviewed today". The local day boundary is defined ONCE —
  `localDayKey` in shared/day.ts (re-exported by shared/srs.ts, next to `isSameLocalDay`) —
  and used by the advance gate, Today's week / badges, the weekly theme's week cut and
  Review's day labels alike (per-screen copies desynced the gate from visible counts); the
  fold's Paris day (`parisDayKey`, same module) is the one other day, the same on every
  device. The db layer never
  imports from screens; screen-only hooks live in `screens/today/todayHooks.ts`. An empty
  weekly queue → the "Theme done for today" EmptyState above.
  **Session summary** (rendered from local results at once, before the outbox drains; haptic
  `complete`): a count-up ring "N reviewed" (≤ 600 ms, instant under reduced motion), "Nice
  work.", **What strengthened** (advanced grades 3–5, a "first review" tag, "+k more"), **What
  faded** (grades 0–2, advanced or logged-only; never "failed"), **Drill tonight** (Today's
  `DrillCard` with the weakest card graded below 3, else Today's suggestion: its moment, its name,
  its cue, "Rehearse", and "See on the map" → `/graph#<rawId>` only when the map shows that
  technique, read live with `isOnMap`), **Give these a situation** (the session's trigger-less cards,
  `reviewLogic.situationGaps`, under the hint "No trigger yet, so these cards were asked by
  name. Add the moment that calls for each one.", each with a quiet "Add a trigger" link to its
  editor `/library/<position>?edit=<id>`; absent when every card had a trigger), stats (average
  grade · weakest · next due, the ring alone saying how many cards — "today" while today's queue holds cards,
  else the next theme review, `nextThemeReviewIso`; `summaryQueueModel`), the logged-only note,
  "Self vs AI agreement: a/n within ±1" when the AI graded, the weeks-on-track line, then
  **What next**, one card of rows (`TitledCard`), and "Done", docked, the one filled button. Its rows:
  "Review today’s queue (N cards)" (only while that queue — the plain session of the
  same filter, capped — holds cards: a review-ahead or `ids` summary on show past midnight, or
  cards that came due during the session — or since: the clock wakes the screen when its next
  card comes due, `useClockWake`; counted with the session's own grades laid over the live read
  where it does not hold them yet, so it never flashes after a grade — and never over a later
  grade synced from another device, `withSessionGrades`) / "Keep going:
  review ahead" (not in an `all` session; inside the theme) / "Change theme" / the Mix switch. **Across midnight**: the screen
  runs on the shared wall clock (`useWallClock` — ONE instant for every state and for the freeze
  plan, which re-runs when it moves; the clock wakes at the screen's next theme review,
  `useClockWake`, so a card that comes due while "Theme done for today" is on show freezes into
  a session then), takes the day a session FINISHED from the events' own instants — its last
  grade's (`recordReview`'s `reviewedAt`) or, when a skip ended it later, that skip's
  (`finishedDay`), never the render clock's, which may not have caught up with a sleep yet — and
  on the plain URL a summary finished on an earlier day
  (strictly earlier: a clock still on yesterday never makes today's grade stale) gives way to today's queue —
  a new week's whole theme included — by re-planning in place (`replansStaleSummary`: that URL's
  re-plan IS today's queue). A review-ahead or `ids` summary stays, since its own URL would
  re-ask the same pool, and offers "Review today's queue" instead (a tap: the plain URL with the
  summary's Mix pick written, as "Keep going" does). No URL is written by the re-plan in place
  (the picker's history entry may be current); it carries the summary chip's Mix pick itself
  (`effectiveMix`: the pick wins over `?mix` too, until the URL's query next changes — a change
  that drops it for good, `useMixChoice`), so the chip never flips back. A session frozen at 23:50 and finished at 00:05 keeps its summary; a running
  session is never dropped. The P12 line "x/3 days toward mastered" (`masteryProgress` / `masteryLine` in
  shared/srs.ts: `srs.repetitions` capped at 3) tags each **What strengthened** row after
  "first review" and follows the `srsLabel` words in the technique-detail header (not on a new
  card), is hidden at 3/3 and on faded rows, and is **display only**: it never feeds back into
  scheduling (`sm2.ts`, `canAdvanceSrs` and `srsStatus` are unchanged, Phase 5 D14).
  **Owner decision (2026-09-28): trigger-less cards.** A card without a trigger has no
  situation to ask. On the migrated deck (`seed.json`, checked at 1cb947d) 36 of 79 live
  techniques had a blank trigger, and every one of them also a blank type: guard_passing 8,
  escapes 7, single_leg_x 6, competition_&_progression 4, standing 3, butterfly_guard /
  de_la_riva / octopus_guard 2 each, closed_guard / headquarters 1 each — all migration
  orphans (`in_gameplan = 0`), asked until then by "From <position> — which technique?" plus
  their place in the Library's order, not by a situation. The options put to the owner were
  (a) ask a trigger-less card by NAME, a D3 exception to "the name is never on the front" for
  these cards only; (b) also flag trigger-less techniques in the Library; (c) take the
  reference entries (General Principles, Belt Progression Reference, a tournament gameplan, Example
  Sequences to Drill …) out of the SRS deck. The owner took **options (a) and (c)**, with
  drafted triggers ("reference out + AI drafts — do it alone, don't ask me"): **16** of the 36
  are reference pages and leave the deck (the `type = 'reference'` sentinel, §3); the other
  **20** are real cards and get drafted triggers (a type too where the notes make it clear),
  each checked against its notes, applied by a guarded content migration that only fills
  blanks (`migrations/0006_content_fill.sql`, §12 "Content fill 0006"); and any card still
  without a trigger — one of those 20 until the fill lands, or where a device's pending edit
  replaced it, a new capture, a trigger cleared in the editor — is asked by name, "Key
  points of <name>?" (the card exception above). (b) was not taken: the summary's **Give these
  a situation** list stays, its hint saying that these cards were asked by name, so each
  trigger added turns one card situation-first.
- **Graph `/graph`** [F6a, rebuilt in Phase 1 — design plan §4/§5/§9, Phase 1 spec; drawn as a
  metro map since the 2026-12 redesign, §8]: a React Flow map mounted by App.tsx inside an
  `<Activity>`, outside `<Routes>` (the `/graph` route is an empty placeholder so the `*`
  catch-all cannot redirect it): viewport, expansion, selection and an open sheet survive tab
  switches. A hidden Activity pre-renders at idle priority, so the graph chunks load in the
  background after the first screen. **Layout**: the 13-position skeleton is laid out ONCE by
  dagre (TB, network-simplex) in a module Web Worker and frozen in Dexie `graph_layout` (§4); a
  browser that cannot start the worker lays it out on the main thread from a lazily imported
  chunk. Expand, collapse, filter and sync never change the arrangement: a new position is placed
  next to its first neighbour, a deleted (tombstoned) one drops its row, and one that only leaves
  the map keeps its synced row dormant and comes back where it was (§4). What an open position
  needs is made in the drawing (below), never in the arrangement. A drag (a desktop's, any time; a
  phone's, in "Arrange") lands on the 24 px lattice and persists (`source: 'user'`); "Auto-arrange"
  re-runs the layout with a 3-stage transition (collapse → move 400 ms → reopen), and asks twice
  when stations were placed by hand. **The map is shared between devices** (Phase 5, §4): a drag
  syncs, and the last drag wins by drag-stop wall clock, with no conflict toast; the explicit
  Auto-arrange gesture pushes its `source: 'auto'` rows wholesale, so it resets the other device's
  arrangement too (an explicit "reset the map"); derived auto rows (the first skeleton,
  `placeMissing`, the prune of derived rows) stay local, because every device derives the same
  skeleton, and they never overwrite a stored row (insert-only, §4); hand drags made before Phase 5
  are pushed once, with their original timestamps, by the D13 backfill. A pulled layout shows the
  next time the map loads (the graph reads `graph_layout` once, at `ready`, and the kept-alive map
  is never re-laid under the user). While a device still has a drag pending, echo-skip keeps a
  pulled row for that position out of its local mirror; it converges on the next sync after the
  push is acked. A bootstrap restores only the pushed rows. When those are all hand drags, the
  skeleton fills the other positions around them (§4), so the map matches the device that pushed
  the drags. The exception is a drag over another position's skeleton spot: the pushing device
  keeps the overlap, and the fill slides that position right, one column at a time in id order
  (the collision nudge, kept by the owner decision of 2026-10-09, §4).
  **Graph material** is one filter, `shared/graph.ts prepare()`: live `kind = 'position'`
  positions and their live `in_gameplan = 1` techniques that are review cards (one technique:
  `isOnMap`, which the technique detail's Copy link reads). Thematic
  positions and reference pages (§3) are notes-only, so no node, line, list,
  quiz, recall card, tour or focus ever offers one and no graph grade can reach one (a gameplan
  technique switched to reference leaves the map; its notes stay in the Library).
  **Drawn from the arrangement** (`layout/drawn.ts`, pure): the saved centres are stretched
  downwards on a portrait screen, by 2.2 at most, so that the map fills it, then put on the lattice
  every line runs on (`GRID`, 24 px). That is the closed map, the same whatever is open. An open
  position makes room with a **fold**: the closed map is cut just under its row and everything
  below moves down as far as its strip needs, no more (two strips side by side also move the map
  apart between them); closing it folds it back. Stations and lines go through the same folds on
  the same frames (320 ms, `motion/moves.ts`; at once under reduced motion), so a line never leaves
  its station and the rest of the map keeps its shape. On a phone held upright the seed's map is
  tall enough for any one strip already: opening one moves nothing. A drop is saved as the place it
  has in the arrangement, without the folds and the stretch (`savedAt`), and a station dropped on
  the row or the column of another takes its number, so what is drawn in line is saved in line.
  The stretch (`stretchOf`) is worked out again whenever the arrangement is replaced or grows — the
  first layout, Auto-arrange, a position a sync placed —, when the screen turns and when Arrange
  ends (`arrangeEnded`; then the camera shows the whole map again if the stations moved), never on
  a drop (which must not move under the finger): a reload draws what was on screen (review
  2026-12-17).
  **An open position is a strip** (`layout/strip.ts`, pure): its techniques are the stops of lines,
  one line per category, in two columns under the station with the names on the outer sides (one
  short category alone: one line straight down). Every technique has its whole name, wrapped
  between words, never cut and never left out, and says where it leads under it ("→ Back
  Control"), so the map needs no arrowheads. A row is 48 px, and 16 px more for each further line
  of its name (and of its destination, past the second). A line ends at its last stop, with a bar,
  when its category leads nowhere (a submission), and else runs on from the strip's foot to the
  stations it leads to. Categories that share a column are stacked, the ones that end there first;
  the others come down a lane beside the names and join the column at their first stop, so two
  lines of a column cross once at most. Widths come from a table of Inter's own advances
  (`layout/text.ts`), never from the page. A technique node is a React Flow child of its position
  and is its whole row, so the name is as good a target as the disc.
  **Lines** (`lines/`): one per position, destination and category ("the sweeps from Single Leg X
  to Half Guard Top"), in the category's colour, straight or at 45°, always on the lattice. They
  are planned in a Web Worker (`lines.worker.ts`, `plan.ts`, `router.ts`: A* over lattice point and
  heading, the shortest line first, with a price for a turn, a crossing, a station brushed past and
  a name gone through; two lines of one category that leave or reach one station share their track,
  which is how a line branches): once per layout for the closed map, and once per set of open
  positions for the lines that leave their strips. A plan is a pure function of what it is asked,
  so 48 of them are kept (`plans.ts`) and a position opened again draws in the same frame. Until a
  plan is there its lines are missing, never wrong; a browser that cannot start the worker plans on
  the main thread, from the lazy `plan` chunk. `LinesLayer.tsx` draws them all as ONE `aria-hidden`
  picture between the canvas and the stations (React Flow has no edges here, and the nodes no
  handles): where two bundles cross, the upper one has a rim of map colour, a bridge; the lines a
  strip replaces fade out under it; while something is in hand the lines it has nothing to do with
  step back (0.24); where some are dimmed, the others are drawn once more above them. Only the route of a rehearsal wears the accent ("your next step", owner decision O5).
  **Names on the overview** (`lines/names.ts`, `placeNames.ts`, planned with the lines): each
  station's name goes on the side where it is clear of the other names, of the stations and, where
  it can be, of the lines, and the camera frames the names with the map: every one is shown, whole,
  at one size on screen. Its due count stands on a corner of the capsule away from the name, and
  takes the other such corner when a neighbour's count, capsule, name or bead is in its way there
  (`placeCounts`): a count that covers another one cannot be read, and moving a count is cheaper
  than moving a name. A station is called by its position's row, live or not, however a card
  holds its destination (the editor writes ids, migrated cards hold names); only a place with no row
  keeps the card's own words (`tests/graph-station-names.test.ts`). Tests: `tests/map-strip.test.ts`, `map-drawn`, `map-lines`, `map-scene`
  (every seed strip, 510 made-up ones, 300 made-up arrangements, four screens from 320 × 504 up).
  Positions start collapsed on phone AND desktop (no hairball landing, plan §9 #6). **Tiers** by
  rendered station height (56 px at zoom 1; Map < 44 px, Region 44–90, Detail > 90; ±4 px
  hysteresis), crossfaded in CSS over 150 ms. On the Map tier, the overview, a station is a short
  capsule with its name beside it, and a technique is a bead of its strip: no name, inert, out of
  the Tab order. Techniques stay mounted there while the open positions hold at most
  `MAP_MOUNT_MAX` = 80 of them (plan §9 #3, Phase 1 C8: the Map → Region flip stays a CSS
  crossfade); above it — Expand all on a large library — the model emits no technique node at Map
  tier and the flip remounts them. Detail adds the gi and video badges, the ease ring, and the
  selected technique's "When …". Names and due counts keep one size on screen at Map tier (by
  `--zoom`, which the TierController writes per frame on the viewport layers that read it, never on
  the layer of the lines: `zoomHosts`), and the lines keep about one width there in three steps
  (`data-far`). **Encoding** (one variable per channel, plan §4.4): shape = class (a position is a
  pill, a technique a disc on its line, ringed in ink when selected, its name set clear of the
  ring), hue = technique type on rim + glyph, how full = SM-2
  stability (new = hollow, learning / reviewing / mastered = 33 / 66 / 100 %), in the technique's
  OWN colour (45 % of it until mastered, then solid), opacity of the inside of the disc =
  retrievability `0.9^(days since review / interval)` (floor 0.45; a new one is empty, so it has
  nothing to fade; dimmed 0.15), an accent dot = due (at most 3 pulse; static under reduced
  motion), ring width = ease, the star beside a name = A-game. A position is always opaque, filled
  from below with ink by how well its techniques are known; open or selected, it is all ink; its
  due count is an accent badge, the one colour that asks for something now. A grade's fill change
  MORPHS over 300 ms (plan §4.7, kept under reduced motion). The graph's clock is the shared
  `useWallClock()` (below, §8): the view is re-derived from the same Dexie rows at local
  midnight and when the page shows again, so due dots, due counts, the Due tab and the retrievability fade
  never keep yesterday's values while Today and the Review badge move on (a clock-only rebuild
  keeps `structureKey`: no reconcile). **First camera** of a session without a link (a cut, as a
  link's landing is: the map was not on screen yet, so nothing flies in from React Flow's default
  viewport): the whole map, while it fits with its stations still two targets for a finger
  (`MIN_ZOOM` 0.16: the seed's does, down to 320 px); on a bigger one the last focused position
  (`localStorage['matmind.graph.home']`) at Region; with none remembered (a fresh profile,
  cleared storage) or once it has left the map, the position of Today's rehearse suggestion
  (`pickSuggestion`, `screens/today/suggestion.ts`, as `GraphView.homeSuggestion`) at Region —
  plan §4.3; and as much of the map as `MIN_ZOOM` shows when neither is on it.
  **Around the map** (`dock.ts`, pure: the screen draws it and the camera frames above it, from the
  same state). Over it: the search, Filters (with their number) and **Tools**; under those, one row:
  the filters that are on, each a chip with its ✕, then the last four things opened, or recall's
  line, or the lens's legend. At its bottom, under the thumb, ONE thing at a time: the card of what
  is in hand (a position, a focus, a path, an end to tap, positions being arranged, a technique to
  recall, the quiz's question), or with nothing in hand two pills, **Overview** (closes and lets go
  of everything, then the whole map; a mode keeps its own) and **Lists**; with the phone sheet at
  peek they ride above it (`--g-sheet-lift`, plan §4.5 "reachable at peek height"). − and + stand
  beside Overview with a mouse, and on a phone once Tools → Zoom buttons asks for them
  (`mapSettings.ts`, per device). **Interaction**: tap a position = open it and take it in hand
  (again = close it; on the overview the tap also brings the camera to its strip at Region); its
  card has its name, how many are due, where it leads (a chip each, which glides there and opens
  it) and its actions, each a named button: Notes, Focus, Rehearse, Arrange. A station without a
  Library card (a destination some technique names) opens its card too, which says so, and offers
  what makes sense there. Tap a technique = select + non-modal sheet at half (no scrim, the map
  stays live), and the station it leads to wears the hint ring; double-tap = as close as every name
  of the strip can be read whole, the Detail tier at most, and never collapses (a double tap on the
  selected position leaves it selected and expanded; the first tap may set the map moving, so a
  second one in the same place within 300 ms is its double, whatever is under the finger by then:
  `gestures.ts`); long-press
  position = menu (Focus / Rehearse from here / Arrange / Open notes, plan §9 #2), the same actions
  a card names: nothing is reachable by a long press alone. A tap just beside a small station, or
  between two, goes to the nearest one (`lines/nearest.ts`). **Camera**: one spring on (centre, log₂
  zoom) for nudges, a van Wijk fly for long jumps; it moves only when the target is occluded,
  inside a free rect that excludes the toolbar band and its row, what stands at the bottom (the
  sheet's detent, the card in hand as tall as it is, the pills) and the 400 px panel (desktop), so
  nothing is framed under them (a cramped landscape rect keeps the plain one). The row is measured,
  not assumed (`overlays/rowHeight.ts`: its words wrap on a narrow screen and grow with the text
  size), and what was framed, the whole map, a filter's matches or a path, is framed again when the
  row comes in or grows, and when the plan of the lines arrives just after it, since the names may
  change sides with it. A strip too tall for the room shows its station and its top; the technique
  that was asked for is in sight even where its station cannot be. The camera is handed to the
  finger only once a gesture actually moves the map (a click is a d3 gesture too).
  **Peeling**: Escape peels ONE layer in PEEL_ORDER (menu → lists → recall card → path
  preview → sheet → tour summary → focus → search → selection → expansion → chain → quiz →
  recall → lens → arrange); a running tour or quiz owns Escape (only menu, lists, sheet and
  its own layers peel until it ends). A pane tap peels one of menu → lists → recall card →
  path preview → sheet → focus → selection only, and does nothing during a tour, a quiz or while
  an end is to be tapped. Platform back closes the
  technique/position sheet, the only history entry the graph pushes; otherwise it leaves the
  screen. **URL** (plan §9 #7): `#id` = selection, `?t=<id>` technique sheet, `?p=<id>`
  position sheet, `?concept=<id>[,<id>…]` (the sorted concept selection, comma-joined, each
  id form-encoded so a comma inside an id reads `%2C`; a single id is byte-identical to the
  Phase 1 link, so bookmarks keep working; a link that names concepts replaces the selection
  with the ones the view knows, none included, and the others land when a sync brings them,
  joining it; only what lands opens (Filters, below). Outside the graph, `conceptGraphHref`
  (`nav.ts`) is the one `?concept=` writer: the Why tab of the standalone `/technique/*` route and
  a concept the search found link with it; inside the graph, a Why-tab
  tap sets the filter and the graph writes the URL itself. Review's "See on the map" links
  `/graph#<id>`; the positions of Today's theme open the Library instead, `/library/<id>`), `?nav=tonight` (the lists open on their Tonight tab; it
  coexists with `#id`, which names the node to land on, and leaves the URL when the tab changes or
  the lists close; while a quiz runs, in any phase (a question asked, answered, or the results up), no read
  or landing opens or keeps the panel with it, so Tonight never opens behind the quiz, where the
  lists are hidden, Escape acts on the quiz, and nothing reopens when it ends; the quiz rewrites
  the bar after a read that named it, as after one whose sheet or technique it holds; a link still
  parked keeps it for a landing after the quiz; its one writer outside the graph is Today's drill card, whose "See on the map" links
  `drillHrefs().tonightHref` = `/graph?nav=tonight#<rawId>`, built in `src/shared/situation.ts`).
  Opening a sheet pushes an entry marked in `history.state`
  (per document), so back closes it; closing it any other way (pane tap, ✕, Escape, drag,
  Auto-arrange) pops that entry instead of replacing it, so no duplicate entry is left for
  back to land on. The pop runs once the closing task is over, and only while that entry is
  still current: a close that navigates away in the same handler ("Open in Library") leaves
  it under the new route, where back re-opens the sheet. Coming back through the tab bar (a bare `/graph`) rewrites the address bar
  to the kept state, and an open sheet gets its marked entry back, so refresh, share and back
  behave as if it had just been opened. A cold `#<technique>` opens its sheet without a
  history entry; a link whose target the view does not know yet is parked and applied when a
  later emission (sync, Library edit) brings it (a parked `?nav=tonight#<id>` keeps the Tonight
  panel open through that landing, unless the learner closed it meanwhile or it lands while a quiz
  runs). The address bar says
  what the graph shows. A parked part waits in the store until it lands (the graph's own writes
  leave it out of the bar; a link's own bar keeps it until one), and `ready` lands what the mount
  read parked, less what the learner chose before it (a selection, a chip); the landing writes
  what landed, popping the entry of a sheet it closed. When `ready` has to run the first layout
  (no stored layout, or a restored one, §4), that layout's landing lands what is parked as it is,
  so a selection or a chip the learner picks while it runs gives way to the parked link's target
  and concepts: `ready`'s rule cannot apply there, as the state cannot tell such a choice from a
  Back's (which applies one layer and parks its whole entry) nor from one a later read must beat
  (round 18). The next location read replaces a parked part with what that location asks for:
  an Activity show, the tab bar's bare `/graph`, Back or Forward,
  another link. A Back or Forward the graph sees applies one layer of the entry it lands on (its
  sheet, else its `#id`, else its concepts, none included) and parks only what that layer could
  not land; when it crosses router entries (the router's location key changes, and the graph's
  own sheet entries carry the key of the router entry under them), the Back writes nothing to the
  bar and the screen then reads the entry it landed on as a link, as it does on an Activity show,
  and that read writes. The screen's pop handler makes both reads, in that order, wherever React
  renders the router's new location (browsers render it before that handler runs). The
  `hashchange` a traversal queues after its `popstate` when the fragment changed is that
  traversal, read once already: the screen does not read it again (read as a link, it applied the
  whole entry), even after a second traversal queued in the same task, nor any `hashchange` whose
  URL a read since has rewritten. One the hidden graph never saw is read on the
  next show as a link, which leaves the chips alone when it names no concept. After
  any location read the entry is rewritten to what the graph shows unless a part of it is
  parked (a Back parks only what its one layer could not land), so the next show changes
  nothing; a refresh or a share reads it cold, and a cold `#<technique>` opens its sheet. A
  known dead Back follows: a read that leaves a sheet open on the entry under that sheet's own
  pushed one (a `#<technique>` the graph wrote when the sheet closed, read back by a Forward or
  an Activity show; a sheet a hidden traversal carried there) rewrites that entry to name the
  sheet, so it reads the same as the pushed entry above it (adversarial review rounds 25 to 27;
  tests/graph-url-fuzz.test.ts lists the dead-Back classes, a quiz-held read and a re-tap of
  the Graph tab among them). A quiz
  holding part of a read back rewrites the bar itself, a part parked or not, so that part
  leaves with what it holds and the next read lets it go (adversarial review rounds 21 to
  24). It holds only a sheet the view has: one the view does not have yet names nothing on the
  map, so it waits, parked, as outside a quiz, and a landing during the question holds it then.
  After a Back across router entries the read of its entry as a link that follows holds the same
  and rewrites the bar.
  The filter only ever holds concepts the view knows: one a link or a Back names
  that it does not know joins no filter (it waits, parked), a stale chip's is dropped, a Why-tab
  tap on one does nothing, one that leaves the view leaves the filter, and a sync that adds or
  drops a concept lands or prunes them (`concepts/reconcile`, sent whenever the concepts move;
  adversarial review rounds 12 to 16). Any
  transition other than a location read that changes the URL the state reads, with no write of
  its own, rewrites it (adversarial review rounds 10 to 12). Every write preserves react-router's
  `history.state`, and nothing is written once the location has left `/graph`. The phone sheet
  (peek 88 px / half / full) stops at the tab bar (detents measured against the stage, the
  same basis the camera's free rect uses). **Search** (`MapSearch.tsx`, loaded with the first focus
  of the field): the app's one search (above), asked only about what the map shows. What it finds
  is a list under the field: a technique opens its sheet, a position its strip, a concept becomes a
  filter, "Show them all" opens and frames every match, and the last row asks the whole app the
  same words. Meanwhile the map dims the rest (after 200 ms without a letter) and opens nothing by
  itself; a tap on the map puts the list away and keeps the words, opening something clears them.
  Off in recall mode and during the quiz, where an answer would name what is hidden; the field says
  which. **Filters**: a modal FilterSheet (concepts are multi-select `aria-pressed` chips — used
  concepts only, universals pinned, selected chips first in their layer group as the sheet opened,
  "Clear concepts" once one is picked; one technique type; "Clear filters" clears both in one step).
  Search and filters feed ONE dim channel: what the words find ∩ the UNION of the selected concepts
  ∩ type (the lit techniques tagged with a selected concept also wear a dashed ring — a pattern, not
  a hue), so a second concept widens what stays lit and never clears search or type; non-matches dim
  to 0.15 (nodes) / 0.10 (lines), the one dim ladder, no separate concept floor; when the learner
  picks a filter, or asks to see every match, matches in collapsed positions expand them (more than
  3 clusters = a bulk expand) and the camera frames them all; taking a filter off moves nothing. A
  location read (a link, an Activity show, Back or Forward, seen by the graph or not) opens, within
  search and type, the positions holding the matches of the concepts it adds to the selection, on
  the read or when they land late, even a position the learner closed meanwhile; a concept already
  selected opens nothing again, and one not synced yet opens nothing until it lands. A Back
  applies its concepts only when they are its one layer (URL, above). A link's sheet opens (a
  technique's position too), else its `#id` is navigated to, unless the state already shows it.
  A sync opens no cluster
  of its own: a concept it prunes leaves every cluster as the learner left it (a collapsed
  position holding a match stays lit), a match it brings after the read (a tag the graph had not
  seen yet) stays lit in its collapsed position, and what lands on it opens only what it brings
  (a parked target its position, a parked concept the positions holding its matches; adversarial
  review rounds 14 to 20). Nor does `ready`: a filter the learner set before it opened its matches
  then, and a position they closed since stays closed (round 17). Selected chips and the
  toolbar's on buttons are the kit's
  inverted neutral (`.k-chip--selected`), the filter count a neutral badge — never the accent.
  **Tools** (`MapTools.tsx`, a sheet on a phone, a list under the button on a desktop): everything
  else the map can do, each with its name and a line that says what it does, in four groups. Learn:
  Recall mode, Fill in the map, Mastery lens. Flow: Chain player. Arrange: Arrange positions,
  Auto-arrange. View: Fit to screen (all of it, as open as it is), Expand all, Collapse all, Zoom
  buttons. A mode that is on says so, and the same row ends it. Arrange waits for a rehearsal or a
  quiz to end: their card holds the bottom of the map, where its Done goes, so the row is
  disabled and says "Not during a rehearsal or a quiz", and the long-press menu's Arrange closes
  the menu with a toast saying the same (review 2026-12-17). A recall card that asks holds that
  place too, but only for one question: Arrange drops it with its still-masked selection, as a
  rehearsal does (`enterMode` 'tour'), and Recall mode stays on.
  **Lists** (`QuickNav.tsx`; a sheet on a phone, in a desktop's side panel whenever nothing else is
  in hand; hidden during a quiz): eight tabs in two rows, all in sight — Due / Weak / New /
  A-Game / No-Gi / All (grouped by position) / **Gaps** (positions with no technique, implicit
  ones flagged "not in library"; techniques that lead nowhere, submissions excluded; A-game
  never reviewed) / **Tonight** (Today's suggestion — Go, or **Rehearse chain** to
  `pickFinish`'s target — and "This week’s theme", the weekly theme's positions with "d due ·
  t total" (a map position presses through, a thematic page is a static row; no theme → "No
  theme yet: pick one on Today"), never Phase 3's "What's fading"); tap a row = go there (or that
  end, when the map waits for one), long-press = focus (both close a phone's lists; a focus the
  reducer refuses, during a tour, leaves them open). **Chain player**
  (Tools): its card asks for the start, then the end ("Tap the position you start from", with
  Cancel), tapped on the map or found in its search (`openOrPick`; on a desktop the panel's lists
  too — on a phone the card holds the lists' place: review 2026-12-17); a technique stands for its
  position; the route runs over `leads` edges (priority-1 weight 1, else 2) and is then rehearsed
  (see the learning modes below); with no way there a toast says so and the end is still asked.
  **Keyboard / a11y**: arrows traverse (↑ parent, ↓ first
  technique, ←/→ siblings, ⇧→ first leads-to) and DOM focus follows the selection, which a
  polite live region announces with what is due there ("…, 4 techniques, 1 due", as its badge
  says; never beside a hidden name); Enter/Space open or expand the focused node, `/` focuses
  search; `f` focus, `1`/`2` focus depth, `r` recall, `m` lens, `q` quiz; in a tour →/Space
  reveal-or-next, ← prev, `p` pacing, `l` loop, `h`/`n` mark; on the recall card Space/Enter
  reveal, `g` got it, `x` missed, `s`/`u` confidence, `0`–`5` grade (the card's GradeRow runs
  with `keyboard={false}`: the graph owns the digits); during an unanswered quiz the keys never
  open a technique (its sheet would name the answer); Tab order follows the map (each
  expanded cluster's techniques right after their position, in the strip's reading order); the
  tools and the long-press menu are groups of buttons, not ARIA menus. **Desktop ≥
  1024 px**: a 400 px right panel takes the sheet's place and always holds something, one thing at
  a time: the lists asked for, the open sheet, a running tour, the quiz's question or a summary (a
  bottom sheet would cover the steps the camera frames), the position in hand with all its
  techniques as rows, else the lists; every control floating over the map stops at its left edge
  (`.g-screen--panel`); hover shows a hover
  card (trigger / cue / due after 150 ms, hidden in recall, tour and quiz) — the only hover
  surface: a technique has no native `title`; trigger / cue reach assistive tech as its
  `aria-description`, dropped while the disc is masked or ghosted. **Reduced motion**
  (OS or in-app, both read live): every camera move is a cut plus one 150 ms crossfade (its
  class is kept through an OS light / dark flip mid-fade, like the mode classes); folds, path
  draws, ripples and blooms are off, opacity and colour still animate. The sheet
  bodies, the search's answers, the FilterSheet, the tools, the long-press menu, the lists, the
  keyboard and every learning-mode surface are lazy chunks, off the graph's load path. So are
  the reducer slices of the tour, quiz, recall, focus, lens and bloom (plan Item 2 step 3):
  `store/modeSlices.ts` registers them with `store/registry.ts` when it loads, which GraphScreen
  asks for on mount (`ensureModeSlices()`) and every lazy surface that can dispatch a mode action
  imports statically; the composed reducer is rebuilt when `registryVersion()` moves. Only nav
  stays static. Until the slices load, `createGraphStore` holds an action that needs them
  (`needsModeSlices`) and every action after it, outside the pure reducer, and replays them in
  order, each as its own dispatch (one that throws is reported and the rest still run);
  `tests/graph-bundle-shape.test.ts` keeps them off GraphScreen's static imports. Smoke hook `window.__matmindGraph` exists only in
  dev, the unit tests (vitest's MODE `'test'`) or a `VITE_SMOKE=1` build (`npm run smoke` builds one, and puts a production build back
  when it ends, §13). Device results and open
  follow-ups: `docs/graph-v2-checklist.md`.
- **Graph learning modes** [Phase 2 — design plan §4.5/§4.6, `docs/graph-v2-learning-spec.md`;
  device results in `docs/graph-v2-checklist.md`]: all composable because each owns a different
  channel (one dim ladder: filter / focus / route 0.15 nodes, 0.10 lines). **Focus mode**
  ("Focus" on a position's card or a technique's sheet; a long press on either; `f`): what one step
  away stays lit, the rest dims. A step is one technique with the position it starts from and the
  one it leads to, forwards and backwards, never there and back; "2 steps" adds the techniques that
  go on from there. Only the focused position opens, so the neighbourhood is read as a map, and the
  camera frames its stations with their names (`overview`, zoom 1 at most); the selection follows
  the focus, and a phone's lists close (from the map as from a list row). Its controls are on the
  card in hand: 1 step / 2 steps, **Path to…**, and the way out. A station outside the set takes the
  focus with it when it is tapped. **Path preview** ("Path to…", then the end, tapped on the map or
  found in its search; a long press on another node does the same): the route, its
  ends and its length, and Rehearse. The route is alone on the map, the focus's other lines dimmed
  with the rest, and whole on screen, its line included, with no floor (a floor would clip it); with
  no way there a toast says so and the end is still asked. **Leads to** (a position's card): a chip
  for each place it leads to, the most travelled first, which rings its station under the pointer
  and glides there. On a phone the chips are one row that fades where it runs under the card's
  edges, and each position's row starts at its beginning; on a desktop they wrap. **Arrows** at the free rect's edge point at off-screen due techniques, the
  tour's next position and the focus ("Back to focus"), below the row under the toolbar; due work is
  not pointed at behind a phone's sheet or lists, where the arrows would stand on the few names
  left. The **trail**, the last four things opened, is in that row. **Recall mode** (Tools, the technique sheet's Recall
  action, `r`): technique names are blurred, but for what is in sight as it turns on — the open technique sheet's and the
  selected technique's, which the URL names (adversarial review round 5) — while it stays in
  sight: once out of sight it is masked too, askable (round 6); tap one → a card
  asks its situation (the kit `Situation`; optional Sure / Unsure), Reveal, then
  **Got it → quality 4 / Missed → quality 1**, or the whole GradeRow under "Grade 0–5" (a long press
  on either button opens it too); search is off. Known limit (review 2026-12-17, A5): the card
  shows whole at the bottom of the map, and the camera frames the asked station above it; at
  320 px with XL text, and on a phone held sideways, nothing is left above the card while it
  asks, so the station is under it until Reveal (capping the card would hide the question).
  The bar under the toolbar tells the session so far
  ("Recall · 12 graded · 9 got it") and, under it, what the last grade recorded. A
  technique sheet opened on a hidden name any other way (a list, a deep link, back / forward,
  a parked link landing) reveals it without a grade ("Revealed without grading", once per
  session). Leaving recall by any path (its toggle, Escape, or a quiz taking over) toasts the
  session line and the Sure / Unsure calibration once a grade was logged — with the card's
  grade still being written, that toast waits for the write and counts it (after an error toast
  if it failed), never dropping a grade late to land: `recall.writes` keeps every grade in flight
  apart from the card on screen, so whatever clears the card first — its ×, Escape, another
  technique asked, a tour — the grade still counts with its Sure / Unsure, or its failure is
  said and a card out of sight (neither selected nor open in its sheet) is masked again, while
  one still in sight keeps its name, as the URL and the sheet show it, until it leaves sight:
  then it is masked again, re-askable (`recall.sightOnly`), as is a failed grade's retry card
  cleared without a retry (round 6) — but not while a retry is still being written: a grade
  that saves, or is refused, names its technique for the session (round 7). Each ended session
  waits for its own writes (`recallTails`), so a second session that ends inside the first
  one's write drops neither (adversarial review rounds 2 to 5). A tour keeps recall
  on, drops an asking card and its still-masked selection (the URL never names it). A graph
  change (`structure/reconcile`) that takes the card's technique off the map — made a reference
  page, deleted, taken off the game plan, on another device — drops the card, asking or
  revealed, like a quiz question that died: no grade key or tap can reach it any more (and
  `recordReview` refuses a reference page anyway, §3). A failed grade write is an error toast.
  So is a quiz grade's that lands after its quiz ended (×, Escape, `q`, the results' drill, a
  graph change): `GraphUi.quizWrites` keeps every quiz grade in flight until its write returns,
  so a failure is still said, a refusal is the neutral notice, and a success says nothing.
  **Fill-in-the-map quiz** ("Where does X lead?", tap the position): every question shows the
  whole map with only its own position open, and until the pick no line that leaves that position is
  drawn, at any tier (one that leads to a single place would name the answer), nor does its strip
  say where a technique leads; then the answer's line appears, in its category's colour. A correct
  pick grades 4, a wrong one 1; it logs no rehearsal; its ripple waits for the write, like recall's;
  the card names the right position and keeps its height from question to answer, so nothing moves
  under the thumb; its results drill ONE miss, the first
  the map can route, and the button says so ("Drill this" beside a single miss, else "Drill the
  first miss", or the drilled technique's name when a miss listed before it cannot be routed);
  that tour ends the quiz as Done does (its answer edges reset, "Quiz ended: N answered").
  **Flow rehearsal** (a tour — from the chain player, a path
  preview, Tonight, a quiz miss, or **Rehearse from here** on ANY position (its card, its
  long-press menu or its sheet) or technique (its sheet): a position plays its cheapest chain to the A-game finish
  `pickFinish` names, a technique is drilled — its own step first, logged against it; nothing
  leads on from a finish, so its sheet offers none): the step card (a sheet at peek / half on the phone, which
  the camera's free rect excludes; the side panel on desktop; on a phone held sideways what the
  step says stands beside its buttons, as high as the card — two rows of buttons at the right
  with the rail, one row under the bottom bar, where the card is 40 to 60 px high and the
  controls show their icons only, their names kept for assistive tech (Finish stays a word) — the
  seconds stepper too, while it stands in their place: Done its icon, the seconds "4 s", "per
  step" kept for assistive tech — so the text keeps at least 120 px of width — about 100 px with
  XL text and Loop on, whose Finish takes a word's width; at 568 × 320 the card is 37 px, under a
  button's height, and Loop with XL text leaves the text a sliver: there, the phone held upright
  is the way: review 2026-12-17) asks "What comes next?" with the
  next technique ghosted (each step is framed with its position's whole strip and never below zoom
  0.86, where names are read and techniques can be tapped; a next position that cannot share that
  frame gets the tour's arrow) — its name masked on the canvas, in the live region, on its arrow
  and in the URL, which drops `#<id>` while the asked technique is the selection, Back onto an
  older entry that named it included (adversarial review rounds 6 to 8); its sheet opened (a
  lookup, or still open as a loop wraps back onto it) shows its name, so the step is revealed
  with it, its camera left where the sheet put it; and under the summary nothing is asked, so
  the tour's own masking lifts on every surface (one definition, `askedTech`; recall's, when
  on, still holds), the arrows reading the canvas's rule (`nameMasked`) too — then Reveal shows
  it with a path draw
  (Prev never takes a reveal back: a step
  revealed in this pass stays drawn and named, and Next onto it shows it at once, nothing asked
  or drawn again; a loop starts a new pass), dimmed alternatives branch, ▶ Video opens
  the technique on its Video tab and pauses the pacing (auto 2–10 s, its seconds a button beside
  Auto, armed only once the step
  is on screen, also paused by a hidden tab or the summary), loop, a 10-minute nudge; the
  summary grades the marked steps (4 / 1, sequential) and ends on one "Graded N: M advanced"
  line — an error toast when a write failed, and still given when the summary was closed
  mid-grading. **Mastery lens** (`m`) isolates fill and
  the due pulse: every disc and every line goes grey, but the route of a rehearsal, and a legend
  says what the fills mean (the toggle is a 150 ms colour / opacity change, instant under
  reduced motion); a technique reaching mastery **blooms** once ever (Dexie v4
  `graph_marks`; the first run marks the existing ones silently); a recorded grade ripples
  along its chain. **Write semantics** (binding): every grade goes through
  `repo.recordReview(id, quality)` — integers 0–5 only, never 3 for a miss, never 5 from a tap
  — and `advances` is decided solely by `canAdvanceSrs` inside it; the graph never gates or
  predicts it. Before a grade the recall card shows a **labelled preview** (`previewGrade`:
  "→ 3 d" / "logged only, reviewed today"), replaced by the recorded outcome
  (`reviewFeedback`) once the write returns. Known limit: a pulled `srs_state` whose
  `last_review` is another device's review from today makes the preview say "logged only"
  while the local `canAdvanceSrs` (no local row today) advances; and a grade recorded as
  advancing can turn logged-only once the other device's earlier grade of the same Paris day
  syncs in (§9). Rehearsals reuse
  `recordRehearsal('chain', durationS, techniqueId)` (the mode enum is unchanged): a tour logs
  only when at least one step was revealed, its duration excludes paused time, and
  `technique_id` is the first step's technique for a drill — Tonight's Rehearse chain, a quiz
  miss, a technique's Rehearse from here: tour origin `drill`, an internal name apart from the
  Tonight tab's `?nav=tonight` — else null; leaving a tour
  — ×, Escape, Tools → Chain player, or another mode taking over (a quiz, auto-arrange, a new
  tour) — with ≥ 2 reveals offers "Log anyway", else says "Chain cancelled"; never silently. A
  graph change (`structure/reconcile`: a sync, a Library edit) ends a playing tour by the same
  rule: its route resets, "The map changed: chain ended" says why (in place of "Chain
  cancelled"), and ≥ 2 reveals still offer "Log anyway".
- **Technique detail** [F6b]: two hosts, one detail view (`TechniqueDetailView`). On the graph
  it is the body (`TechniqueSheetBody`, a lazy chunk) of the graph's non-modal sheet (phone) or
  of the desktop panel. The standalone `/technique/*` route shows it full screen with back
  navigation. There is no modal technique sheet: P2-T7 deleted the modal wrapper and the
  `TechniqueSheetHost` that used it. Swipe left/right = prev/next sibling by priority, on both
  hosts (the route replaces its history entry). Header: the kit `SheetHeader` — its stop, its
  position (in the sheet; on the page it is the line over the title, which keeps the last one
  while a swipe's next card is read) and its type as the quiet path, with the **copy-link button**
  (navigator.share, clipboard fallback → toast) and the sheet's Close at its end; the name on the
  full width; the mastery status (the kit `MasteryGlyph`, filled to its level, pulsing when due,
  beside its words from `srsLabel`: what the card is, then what that means for the calendar —
  "Due since 1 Jul", "Learning next review in 3 days", "New not studied yet") and its priority
  (`PriorityBadge`, A-game or B-game); then the kit `ActionBar` (Rehearse and "See on the map" on
  the page, the map's own in the sheet, Edit last in both), the trigger (`Situation`) and the cue
  (`Cue`). A **reference page** (§3) shows its notes the same way but is never graded: its sign
  is the neutral book ("Reference"), no `MasteryGlyph` and no SRS words ("Not a review card"
  instead), no priority and no "When" line (card-only fields, hidden like on its
  Library row; the row keeps their values for a switch back), and its Steps tab is not
  gradeable (`StepsTab gradeable={false}`: no "Test
  yourself", no GradeRow, and a `?test=1` only opens the Steps tab with the notes in the clear;
  read on every render, so a page made a reference on another device ends an open test, its
  reveals included: switched back to a card, the tab offers "Test yourself" again, never the
  old test with its grade row armed).
  Copy link shares `/graph#<id>` only for a technique the map shows (`techniqueLogic.shareLink`
  over `shared/graph.ts isOnMap`, the rule `prepare` applies: live, on the game plan, not a
  reference page, under a real position); anything else — a reference page, an off-game-plan
  row, a technique under a thematic position — shares its own `/technique/<id>` page, since the
  graph link would open the bare map.
  **The competition line** (§7 Rules): above the footer, only for a submission, takedown or
  untyped card whose NAME maps to exactly one rule (`shared/rules/techClass.ts`, keywords, the
  simplest model that never guesses: a name naming two rules, "Kani basami heel hook", shows
  none; so does a name that qualifies an ankle lock — any roll, turn or twist in it — or a toe
  hold — any direction —, since the name can't tell IBJJF row 3 from 16, or 15 from 20 (reading
  the qualifiers failed reviews s4 and s5 running); never a defence, escape or counter, a scissor
  sweep, single leg X, a twister hook, a hip lock — a throw or a leg lock? only "Z-lock" names
  the knee-twisting lock —, a bare "neck crank" — the class is the full-nelson type —, any name
  mentioning a crossface or a crucifix — mostly the control a move starts from, whatever it ends
  in — or a
  reference page; an unusual name shows none — a known limit; a missing line is fine, a wrong one
  is not): "In competition · Blue · Adult", then each federation's verdict
  for the athlete as a word + glyph badge (IBJJF DQ · ADCC Legal · Grappling Ind. DQ), gi and
  no-gi apart only where they differ (a gi-only card: gi alone, ADCC "No-gi only"), and "The
  rules" → the hard call that explains it (else the hub); no division yet: a line asking for
  it, "Set your division" → `/rules`. `techClassOf` runs synchronously (the room is held only
  on a match); `rules/CompetitionLine.tsx` is a lazy chunk with its own live query (the off-mat
  rows from this week on: the profile and the competitions — the division counts in the next
  competition's year, `divisionYear`, as on the hub), so the graph sheet's tap-to-open never
  waits for the rules model.
  Tabs (the page keeps the one being read on its own history entry, `technique/tabEntry.ts`, so
  Back finds it; a swipe or a new visit opens on Steps): **Steps** (the notes timeline, §10 card
  steps amendment: each section under its title
  and step count, numbered discs in the card's category colour on a rail, details under their
  step, decision branches forking off as condition chips — amber, "Otherwise" grey — with their
  answer under them; a reference page reads as category dots; self-test (owner decision
  2026-10-28, "hide answers, keep cues"): each thing to recall — a step with its details, a
  branch's answer, a loose note — behind its own kit Reveal veil, named by what the reader sees
  ("Reveal step 2[, <section>]", "Reveal answer: <condition>", "Reveal note 1"), the 14 px blur +
  contrast crush, content inert, while the titles, the step numbers, the conditions and the cue
  stay visible as cues (the cue once, in the header; a number is aria-hidden only while its veil
  names it; notes that change
  under an open test veil everything again; known limit, review 1: a branch NESTED in another's
  answer is part of that answer's veil, its condition too — the deck has none today);
  reveal one at a time, then rate 0-5 on the kit
  GradeRow, which the last reveal brings into view, no further than it takes (never in the graph's
  sheet below its full height: it does not scroll there) ("Rate your recall",
  interval previews; digits 0–5 grade, also inside the graph's sheet, where the row's capture
  listener pre-empts the graph's keys) → real review via the SAME canAdvanceSrs path as
  Review, the toast naming what was recorded (`reviewFeedback`), and the focus the grade row had
  going to "Test yourself"; a veil that had focus hands it to
  the step it uncovered, so a keyboard or screen-reader user stays on the revealed text; Rehearse's
  "Grade what you recalled" lands here ALREADY in the self-test, every step and answer veiled —
  `/technique/<enc id>?test=1`, nav `techniqueSelfTestPath`, read once at mount into component
  state; leaving the Steps tab or stopping the test ends it in that state only, so a reload
  asks again. **A recorded grade drops the param** (owner decision 2026-10-09): StepsTab's
  `onGraded` → TechniqueScreen's `stripSelfTestParam(window, location.key)`
  (`technique/selfTestUrl.ts`) rewrites the entry IN PLACE — a raw `history.replaceState` with
  the state spread (react-router's `{ usr, key, idx }`, as Capture's `stripShareQuery` does),
  the same pathname and hash, the search without `test` (nav `withoutSelfTest`) — not a router
  navigation, so the entry keeps its key: the shell's ScrollRestore (keyed on it) does not send a
  long page back to the top, and nothing remounts. A reload, or Back / Forward onto the entry,
  then shows the notes rather than re-veiling a graded test; the router's own location keeps
  `?test=1` until the next navigation, which no reader on the page minds. It writes only while
  the entry the test was opened on is still current (the same key, no sheet entry over it): a
  grade that lands after a tab switch still strips it, one that lands after a swipe to a sibling
  or another route leaves every URL alone, and a grade the repo refuses (NotAReviewCardError)
  changes no URL (`tests/technique-selftest-url.test.tsx`, live, with the shell's ScrollRestore;
  adversarial review round 1). A technique whose notes parse to no block (on the migrated deck
  `guard_pull` and `ankle_pick`) has nothing to veil: outside a test the tab reads "No notes
  yet." with no test offered; in the self-test it shows "No notes to reveal yet. Recall the
  technique, then rate it.", the trigger and the cue (the kit `Situation` and `Cue`) as the prompt, and the same
  "Rate your recall" GradeRow at once, previews stamped at mount — the same grade →
  recordReview path, no new write path, so the rehearse → grade loop never dead-ends),
  **Why** (concept cards grouped by layer, universal collapsed as
  "fundamentals", each with a chevron, tap → highlight nodes on graph ("See on the map" for a
  screen reader); "suggest concepts" AI button in edit
  context), **Flow** (parent position → this → leads_to chain; siblings sorted by priority
  with triggers; priority is the kit `PriorityBadge` — "A-game" with the filled star, a neutral
  "B-game" — the one notation of the header, the Library list, the Review card's back and
  Today), **Video** (attached videos + paste-to-add, video links amendment 2026-10-29). Each
  card is derived from its stored url alone (`videoCardModel`):
  - **Plays in the card** — YouTube (thumbnail facade → a `youtube-nocookie.com` iframe),
    Google Drive (placeholder facade → Drive's `/preview` iframe) and a video file (placeholder
    → the browser's own `<video controls playsInline>`). Nothing loads before the tap; an
    offline tap toasts "Video needs a connection". The player's src is captured AT the tap, so
    an edit to the row (Start here, the edit form) never reloads a playing video. The picture that
    was tapped stays in the frame, a spinner in its disc, until the player has loaded and
    `DRAW_MS` = 300 ms more: an iframe says it is loaded ahead of its first paint, and the frame
    went blank in between (2026-12-29). A video file needs no spinner: the browser's own controls
    stand over the picture.
  - **Opens in a new tab** (`rel="noopener noreferrer"`) — Instagram and any other link; a url
    this version can't read keeps a card without a link ("This link can't open here.").
  - **The start**: a chip under the player (Timer, "Starts at 12:30" for screen readers), the
    facade's "Play … from 12:30", and the Open link at the start (YouTube's `&t=`, a file's
    `#t=`). Drive's embedded player (`/preview?t=`) seeks to it too — the owner's phone and a
    headless probe, 2026-10-29 (`DRIVE_EMBED_HONOURS_START`) — but Drive's link reads a plain
    "Open in Drive" and promises no time: on Android it opens the Drive app, which ignores
    `t=`. A timed "Open in Drive at 12:30" through Chrome (an Android intent to Drive's player
    page, 2942acf) did not open at the time on the owner's phone either (2026-10-29), and the
    owner dropped it ("forget this feature"): don't offer one again.
  - **Drive in the card**: Drive's player is at least 300 px tall — in a shorter box its
    control bar, its own fullscreen button included, falls below the edge (measured at
    360×202 and 412×232) — so a Drive facade and frame are 16:9 and at least 300 px
    (`.v-facade--drive`, `.v-frame--drive`). On a touch screen (`@media (hover: none)`) they
    are square: Drive's phone player lays itself out by the frame's shape, and wider than tall
    its play/pause falls below the edge (370×300, 412×400 — the owner's "no play button");
    and a square is what lets `driveFit` zoom the compact layout onto it (below: `driveFit`
    returns null for a frame wider than tall — the square alone shows no whole layout, as
    0d1f764 found; max review run 0, video.css:105). A phone browser in landscape gets a square as wide as the card (the
    installed app is portrait; Full screen is the way to watch there). Drive also lays itself
    out by its **width**. Below 500 px, its phone layout: big controls anchored to the bottom
    over a centred picture, its bar (volume, CC, speed, settings, ⛶ its fullscreen) up to
    440 px wide from 20 px in — narrower, the bar runs off the right edge and cuts ⛶ (358–406
    px wide: the owner's "the extend sign is cut") — and its seek bar and play/±10 s pills on
    a 16:9 picture unless the player is at least 1.83 times as tall as wide (the owner: "the
    play bar and the progression is on the video when not extended"). From 500 px, its
    compact layout: the picture clear, the seek bar and one row of controls under it (play,
    the time from about 556 px, volume, CC, speed, settings, ⛶; ±10 s only from about
    640 px). So `DrivePlayer` watches its frame (`ResizeObserver`, the layout size) and lays
    the iframe out wider, zoomed down onto the frame (CSS `zoom`; `driveFit`): the square card
    at **576 px**, the compact layout (its buttons at about 25 px on a 356 px card, no ±10 s:
    the owner's pick from three screenshots, 2026-10-29); a frame at least 1.85 times as tall
    as wide — our Full screen on a phone — at **480 px**, the phone layout with its big
    controls and ±10 s under the picture. A frame already that wide, or wider than tall (the
    desktop's 16:9 card, a turned full screen), is left alone. `zoom`, not `transform:
scale()`: Drive lays out and paints at the final size, and when Drive's own ⛶ puts the
    iframe in full screen the browser sizes it 100 % but keeps its zoom (its full-screen
    styles drop a transform), so Drive's controls stay whole there too. Drive's pills blur
    what's behind them; headless Chromium draws that blur with stray light rectangles in the
    app, zoomed or not (2026-10-29) — not seen in a bare page. While it plays, **Full screen**
    puts the frame — never the iframe, which would reload — in full screen (the Fullscreen
    API: the top layer escapes the sheets' transforms); inside, top left, ✕ Exit (Android
    Back too) and ⟳ Turn, which locks the screen landscape then portrait — the installed app
    is locked to portrait by its manifest, so a horizontal clip could not fill the screen
    otherwise; Turn is offered on a touch screen only (desktop Chrome has `lock()` and refuses
    it) and hidden where the screen refuses, and leaving unlocks it. Focus goes to Exit, then
    back to Full screen. Full screen is Drive's alone: YouTube and files keep their players'
    own. Max review run 0 (`fullscreen.ts`): ours is the frame — and, once it is, anything
    inside it, so Drive's own ⛶ inside ours keeps the turn; a player's own full screen on a card
    that is not ours (YouTube's, a file's, Drive's without ours) stays the player's (B7 review
    round 1: "inside the frame" alone took the focus and the Space key on every card); only the
    card that was full screen resets and unlocks, never another player's own full screen and its
    lock; a turn superseded mid-rotation (Exit, Back) keeps Turn, and a tap while one is pending
    is ignored; a card that unmounts while full screen unlocks then, and one shown again (the
    graph's Activity) re-reads the full-screen element. The layout breakpoints hold still while
    OUR Full screen is on (`holdLayout` in `useMediaQuery.ts`, set before the request; let go
    once the card has left full screen and the viewport reads as held again, or after 1 s; each
    hold its session's own, so a late release never drops a newer one): a Turn past 840 px, or
    a narrow desktop window widening, no longer swaps the Library's or the graph's tree, which
    unmounted the card mid-video (LibraryScreen.tsx:461). A player's own ⛶ inside a card holds
    it too, from its `fullscreenchange` — before the landscape lock it takes turns a phone (B7
    review round 2) — while a desktop resizes the viewport before that event, so a narrow
    window can still swap the tree under it (known limit). These run on the owner's phone only after a deploy: the tests fake the Fullscreen
    and orientation APIs (passed there with 50c8178, 2026-10-31: checklist row 76). Under a playing Drive video: "Not playing? In Drive, share it
    as “Anyone with the link”." — a restricted file plays only where the browser holds a
    Google session with access (Chrome's third-party cookies; never Safari or Firefox).
  - **Start here · m:ss**: while a YouTube or file video reports its time (up to 23:59:59,
    the latest start a link holds), one tap makes it the card's start (`editMedia`), with an
    Undo back to the old one; at the stored start the button reads disabled. A file's time is
    its `<video>`'s; YouTube's comes over the iframe's postMessage channel
    (`enablejsapi=1&origin=`, the `listening` handshake of YouTube's own widget API: asked
    every 250 ms until the player answers, given up after 15 s, asked again when the graph's
    `<Activity>` shows the card again before an answer — never on a mere re-render; only
    messages whose origin is `https://www.youtube-nocookie.com` AND whose source is that
    iframe count). The player's deliveries are deltas — `videoData` comes once per video,
    the ticks after it carry only the time — so the video last named is kept: while it is
    another than the card's (an end-screen pick), no time shows. YouTube's script is never
    loaded into the app's origin. The iframe sends `strict-origin-when-cross-origin` (YouTube
    refuses an embed without a referrer).
  - **A file** gets one fallback seek on `loadedmetadata` (a browser that ignored `#t=`),
    "Only the sound plays here." when it has no picture (HEVC `.mov`), and on error a notice
    in the frame — "This file can't play here." or "The video stopped loading." — with an
    Open link, which takes focus if the player had it.
  - **Edit** (Pencil, `aria-expanded`) on every card and every Library editor row: Label and,
    when the link can hold one, Start at (1:30, 90, 1m30s, 1h30 = 1:30:00 — a number after
    "h" is minutes, after "m" seconds; 12.30 for keyboards without ":"; empty = from the
    beginning). A box the user hasn't typed in shows the LIVE value (a start set by Start
    here, a label pulled from the other device, while the form stands open), and Save writes
    only the boxes typed in that differ from the live row (`editMedia`, "Video updated"); a
    Save that changes nothing writes nothing. Escape and Cancel close without a write, the
    sheet around it staying open, and focus goes back to the Edit button.
  - **Add**: the link (`noValidate`: a scheme-less paste like `youtu.be/…` gets through) and
    a "Start at" box, which a timed paste (YouTube's `?t=`, a Drive `?t=`, a file's `#t=`)
    fills unless the user typed in it, off for a link that can't start at a time; a line
    says what the link is and where it plays ("Google Drive · starts at 12:30",
    "tiktok.com · opens in a new tab"); a cut-off YouTube, Instagram or Drive id is refused
    ("…looks cut off. Copy it again"); a failed add says so, the link back in its box unless the
    next one is already there.
    Video cards and the add form stop touch propagation so they never trigger the sibling swipe,
    and an active iframe swallows its own touches — drag the sheet by other content. Edit → F7's editor.
- **Position sheet on graph** [F6a]: opened by "Notes" on a position's card or the long-press menu's
  "Open notes" (`?p=<id>`): name, notes preview, videos + paste-to-add, "Open in Library". Same
  surface as the technique sheet (non-modal on phone, the panel on desktop); a pane tap, Escape
  or back closes it first. The map puts the video badge (▶) on techniques only, at Detail
  tier; positions carry the due count and the mean mastery fill instead.
- **Library `/library`** [F7, P4; redesigned 2026-12]: everything that is filed, top to bottom.
  The search field. The two places filed here, the **Inbox** ("2 notes to file", "Nothing to
  file") and the **Competition rules** (kit `LinkCards`, side by side; the rules' words are in the
  light `rules/rulesEntryCopy.ts`, so the Rules chunk loads only when it is opened). Every
  position, in two sections, **Positions** and **Thematic notes** (one with nothing in it is left
  out). Then the deck's upkeep, **Tools** (below). A position is a kit list row: its name (it
  wraps, never cut), "12 techniques" or "No techniques yet", and at the end the stops of its line
  (`MasteryMarks`, at most 8: the due ones while they fit, then the others in their shares) over
  "3 due", in words, when some are. The count is every live technique it lists, reference pages
  included; the stops, the due count and the "Most due" order read review cards only
  (`repo.loadPositionList`). The **order** is one small choice at the end of the first section's
  heading (kit `InlineSelect`, named "Order"; `LIBRARY_SORTS`: Your order / A–Z / Most due /
  Recently edited; `?sort=`, pushed). The last one picked is kept on the device (`librarySort.ts`,
  `matmind.library-sort`; 2026-12-29): an address without `?sort=` (the tab bar's) shows it, one
  with it shows its own. Picking another first writes the order shown into the address being left,
  in place, so Back goes through each order again, never a step that changes nothing. An empty
  Library says how it fills, over the same two places.
  **Search** (`?q=`, written with replace, so typing stacks no history): while the field holds
  words, what the app's one search finds takes the list's place (`LibraryResults`, loaded on the
  field's first focus; §7 "Search": the same engine, the same groups in the same order), so a
  technique opens in one tap here too, and a position opens as it does from the list. The keys are
  the search sheet's (`search/resultKeys.ts`: ↓ goes into the results, ↑ ↓ walk them, a letter
  goes on in the field, Enter opens the first), and the `/` key comes to this field instead of
  opening the sheet over it — from a result row too, where `/` and `?` stay the app's keys and
  every other key is the field's (`isTypingTarget`; review 2026-12-17).
  `/library/:positionId` (encoded) renders the SAME screen, `?q=` / `?sort=` riding along: at
  ≥ 840px list and detail side by side (the open row `aria-current="page"`, the detail pane
  sticky with its own scroll, remembered per history entry like the window's, so Back from a
  technique returns to the same place in the pane; its head's "New technique" and the list
  header's "New position" carry their words, and the head wraps, so the actions sit beside a
  name that fits on one line next to them and drop under it, right-aligned, otherwise — never
  splitting a word); narrower, the position page alone with a back control, the list
  kept mounted but hidden (`<Activity>`), so Back returns to it with its query, sort and scroll.
  **A position's page**: what you can do from it first, then what there is to read. "Techniques ·
  12", one kit row each; then its notes; then its videos. Over more than 8 techniques
  (`JUMP_FROM`) a "Notes and videos" link at the end of the first heading goes straight down to
  them, the focus with it. Long notes (more than 420 characters or 9 lines: kit `Clip`,
  `isLongText`) show their start, with "Show all notes" under it; the cut is for the eye, a screen
  reader reads them whole. A technique's row: the category disc (an untyped technique is a
  `transition`, as on the map), the name with its A-game star (`StarredName`), then "B-game" in
  words and when to do it ("When opponent posts a hand", `whenLine` in shared/trigger.ts: one
  sentence, never "When: When he posts"; two lines of it, the technique's page has the rest), at
  the end its stop, over "due" in words when it is, and a pencil beside the row that opens the
  editor (two controls side by side, never one in the other). A reference page (§3) keeps its
  row: the neutral book, "Reference, not a review card", nothing at the end.
  **The editors** are search params (`?new=position`, `?editpos=1`, `?new=1`, `?edit=<id>`);
  opening one pushes a marked entry that closing pops (once per visit to that entry: a double tap
  pops once, and Forward back onto the entry re-arms Cancel and the header's back). An editor is
  opened from, and closes, its own entry only (`isAtEntry`, `ui/layout/entryKey.ts`: the browser
  moves at once, the screen after): a double tap opens one, and a save that lands after the phone's
  Back goes no further, "Convert manually"'s too. Opened again by then (Forward, "Keep editing"),
  the editor stays open: it is another form, not that save's to close. A card's own
  page pushes its editor too (`CARD_EDITOR_ENTRY`, nav.ts; 2026-12-29), so Save and Cancel come
  back to the card; deleted or merged from there, it leaves for its position, the card's page
  having nothing left to show. The other links to the editor (the map's sheet, Check formatting,
  Review's "Add a trigger") end in the Library, on the card's position. Every editor
  renders from ONE keyed slot of LibraryScreen that both layouts share, never inside the position
  view, so crossing 840px (a rotation, a fold, a resize) keeps an open editor and its draft. It is
  a wide sheet (kit `Sheet` `wide`) with Cancel and Save on each side of its title: the title
  keeps to the middle of the page, Cancel's words start where the fields do, and its armed "Tap
  again to discard" takes two lines on a phone, so the title neither moves nor meets Save, at
  320 px and the largest text too (2026-12-29); armed by Escape, or by Android's Back, a line over
  the fields says "Once more to discard your changes". Both ask it aloud as well: the button's
  words are its name, the line is a live one. Its fields come in groups (`EditorParts.tsx`), one
  column on a phone, short fields in pairs from 840px. Its
  words (`editorCopy.ts`) never name an id, a table or the sync.
  **An editor opens as one sheet and slides away on close** (2026-12-29). Its row is read before
  anything shows: nothing for `EDITOR_WAIT_MS` = 150 ms, then the sheet with a spinner, so a quick
  read never draws a waiting sheet and then the real one. The page under it takes no taps from the
  moment an editor is asked for until it has gone (`EditorCover`: before the position is read,
  before the card is, and in the instant between the sheet drawn and its dialog open), or the
  second tap of a double tap opens the row that has come under the finger (review 2026-12-30:
  another card, 7 double taps in 12 with reduced motion). Closed, it stays mounted in its slot
  (`<AnimatePresence>`) until its sheet's exit has played (§8 "Sheet v2"). What it shows is held as
  it was when Save or Delete was tapped (`useHeld`, `EditorWork`), or on its way out a card just
  saved would call itself a duplicate, and one just deleted would say it is gone. From a card's own
  page the whole page changes with it, at once, as on every Back.
  **What is changed and not saved is kept on the device** (`editorDraft.ts`,
  `matmind.editor-drafts`, the last five editors; 2026-12-29): each changed field with what it said
  when the editor opened, written 700 ms after typing rests, when the page hides and when the
  editor goes. Opened again, the editor lays them over the card and says "Your unsaved changes are
  back." over the fields. A field that was changed elsewhere meanwhile stays as it is now, and the
  line names it — the rule Save already follows, field by field, so a sync that only touched the
  row's time costs nothing. What was typed in it (its name, When, cue or notes; a choice is one tap
  to make again) is set aside: folded under the line, "What you had typed", to read or to copy, and
  kept as the rest is. Save, Cancel's two-tap discard (asked too when only that is there), a merge
  and Delete let go of them; a save that lands once its form has gone, of what it saved only, never
  of what was typed since in the editor open again. An
  editor left without Save or Cancel (the phone's Back) says "Not saved yet. Your changes are
  kept." with **Keep editing**, 8 s, which opens it again where it was; the notice goes as that
  editor opens again, whichever way (`dismissToast`), and is said only of what the device does
  hold: another window may have saved or discarded it. A sign-in that only hides
  the screen says nothing. A new card's changes belong to its position (`new:<position>`), a note's
  conversion to the note (`inbox:<id>`).
  The technique editor: **Basics** (the heading is for screen readers: the sheet's title says it)
  holds the name (it has the cursor on a new card that has none yet, and so does a new
  position's; a phone's keyboard starts each word of it with a capital, and its Enter says Done
  and closes it), the position, the type, the priority (A-game (1) / B-game (2) / None), When and
  the cue, these two in boxes that grow with their sentence (kit `TextLine`), so a phone never
  shows half of it. **Notes** is the box and, live, the card as it will read (`EditorNotes`: the
  preview under the box on a phone, beside it from 840px), with one line on how to write them.
  **Links and concepts** holds Leads to ("Nowhere, it ends there" when blank) and the concepts
  (`ConceptPicker`): the ones it has first, a tap takes one off; "Suggest concepts with AI", each
  idea with why, added or taken off on its own button; a search; then every concept by layer,
  folded until you ask. Picking by hand never waits for the AI: its trouble is one line under its
  button. How many ideas came, and how many concepts a search finds, are said in live lines that
  are always there (one that mounts with its words is not read out).
  **Videos** edits, reorders (once there are two), removes and adds (a new card says "Save
  the card first, then add its videos."). **Options** holds the **Review card** and **Gi only**
  switches, each a kit `SwitchRow` that says what it does, and Delete, a two-step that says what
  goes with it. A name being changed says what stays ("Only the name changes: its links and its
  reviews stay."). Save waits for a name (Ctrl / ⌘ + Enter from any field is that button);
  pressed with no position, the Position field says "Pick
  the position it starts from." and has the focus. The position editor has the same groups: the
  name, the kind with what it is ("A place on the map, with its techniques." / "Notes on a theme:
  in the Library, not on the map."), its type (the sign it wears on the map, so a position only),
  the notes with their preview, the videos, Delete.
  The Review card switch is on for every technique but a reference page; off, the Type select
  gives its place to the words "Reference page" and the save writes `type = 'reference'` (§3); on
  again, the save writes the select's value (blank → null: a reference page switched back starts
  untyped). Its line says what the choice means ("Asked in Review and counted when due." / "A
  reference page: kept in the Library, off the map, never asked in Review."); the switch is
  `aria-describedby` that line, so a screen reader reads the consequence after "Review card,
  switch". When, the priority and the cue stay editable while the switch is off and keep their
  values for a switch back. An Inbox append / update onto a
  reference page keeps the sentinel whatever type the AI proposed, and the AI never makes one:
  a proposed `type: 'reference'` is dropped (the entry keeps the row's type; a new entry is a
  review card). Its Type select, keyed on
  the plan-time row (`entry.existing`, not the draft type, so a first pick changes nothing),
  always lists the page itself first, as "Reference page", enabled, under a hint that follows
  the pick ("Not a review card. A type makes it one." while the page is selected, "Applying
  makes it a review card." after a listed pick; `typeSelectHint`), which the select is
  `aria-describedby` (kit `SelectField` links any hint it shows, `Field` `hintId`), so a screen
  reader hears the meaning after "Type, Reference page". It never offers the empty "—" option,
  which would write an untyped review card: picking a listed type is the learner's own switch
  back, and picking the page again takes that pick back (`typeSelectOptions` /
  `typeSelectPlaceholder`; `inbox/entryFields.ts`).
  One rule writes `type` over a row that may have moved since a form showed it — the Inbox
  apply and the editor's save alike (`shared/reviewCard.resolveTypeWrite`, judged against the
  row as stored at write time: the live row inside the apply's transaction, or an earlier
  entry's write to the same technique; the editor passes `typeWrite` to `writeTechnique`,
  resolved inside its transaction): an untouched type keeps the stored one (a switch flipped
  elsewhere since, or a pick on an earlier entry of the same apply, is never reverted); a row
  made a reference page since the form showed a card stays one whatever the form holds;
  otherwise the form's type (the learner's pick, the AI's type) is written. **The editor's
  other fields follow the same idea**: on an existing card, Save writes only the fields
  changed in the form since it opened; an untouched one goes as `undefined`, so
  `writeTechnique` keeps the row as stored at write time (an untouched name and position:
  the live row's). Writing the mount snapshot back reverted a merge, its Undo or an Inbox
  append that landed while the editor was open, with no conflict and no revision (max review
  run 3). The off-mat competition form and the Rules division form do the same.
  Renames keep ids stable; only creation derives id from name (collision → `_2` suffix,
  `deriveContentId`, one taken set of positions and techniques, tombstones included).
  Creating a technique creates its default srs_state row. **One card per move per position**
  (§3): a name that repeats a card of the chosen position (`sameNameCard`, the card itself
  excluded) — on a new technique, or a rename or move of this one — shows a warning line under
  Name (the input is `aria-describedby` it) and disables Save; on a new technique (and
  "Convert manually") it offers a secondary "Add to it instead" (on a tint, a ghost would be bare
  words), which reopens the editor on that card with only the
  draft's new blocks appended, only its blank fields filled (never with the reference sentinel
  of a draft whose Review-card switch is off) and the draft's concept tags added (a status line says what: "Added 1 new line and filled Trigger — Save to
  keep the changes.", counting only new lines: "Added 1 new line (with 1 line it already has, so
  it reads in place) — …"); nothing is written until Save, whose toast reads "Added to “…”" and
  whose `onSaved` gets that card's id (the Inbox item is marked merged as before). A probable
  name is only said ("Close to “…” in this position."); no position yet, nothing is compared.
  **Tools** (`LibraryTools.tsx`): the checks of the whole deck, one card at the end of the list,
  never of a search (owner decision): **Find duplicates** ("Merge cards that say the same thing")
  and **Check formatting** ("Make every card read as steps"). A row opens its check as a
  full-height modal sheet with a Done, whose code loads on the first opening
  (`LazyDeckCheckSheet`, `LazyFormatCheckSheet`). The sheet says what it found; how it works is
  folded under those words (kit `HowItWorks`).
  **Find duplicates** (the deck check; owner decision 2026-10-20). Opening it runs the check
  (`deckRun.ts`): a sync
  that has to finish (`syncCompleted`, ≤ 20 s, as Check formatting — owner decision
  2026-10-30, "merge after full sync"), the live review cards, the pairs that could be one move
  (`deckCandidatePairs`: one position, compatible types, and a signal — the same name key
  (exact), a probable name, close names (Dice ≥ 0.75), shared notes (≥ 60 % of one card's
  lines), near-identical triggers (Dice ≥ 0.6) — plus the transitions filed from both ends;
  the owner's kept pairs left out), then the AI judge (§6, batches of 25, "Asking the AI about
  3 close pairs: this can take half a minute…") for every pair but an exact one. A pair is
  **merged for the user** when it is an exact repeat or the judge says `same` with `high`
  confidence; **asked** when the judge is unsure or says `variant`; hidden when it says
  `distinct`; one name with two different destinations is only probable (asked, never
  merged). Without the judge (offline, AI features off in Settings, the call failed or
  answered part of the check) only the probable and both-ends pairs are asked, never merged,
  and the sheet says why ("You're offline, so the AI didn't look at close calls…", with
  "Check again"). **When the sync did not finish** (offline, a timeout, an error) nothing is
  merged for the user: a merge rewrites whole rows, and over a mirror the other device has
  moved past it would overwrite that device's newer edit (it used to merge after the
  best-effort pre-AI sync). Every repeat is asked instead (`askInstead`), and, when there are
  repeats, the sheet says so ("The sync didn't finish, so nothing was merged for you…";
  offline, one line for both); with none, nothing was to merge and nothing is said of it.
  A merge the owner taps is theirs, synced or not. The kept pairs are read from the server, waiting at most 8 s (then the list
  last seen on the device). The certain merges are made at once (`applyAutoMerges`): the
  certain pairs link cards into groups (one move filed 2, 3… times) and each group goes into
  ONE card — its best by the rule below across the whole group, so no chain takes a better
  card away — each other card merged into it once, against the version the check read (a card
  changed since becomes a question); a group holding a pair the owner kept apart, a pair
  whose merge they undid, or two cards the check refuses as a pair (two card types, or two
  destinations in one position — `mergeableCards` — or a pair the judge called two moves,
  linked only through a third card) is asked, never merged (known limit: a chain of
  transitions, each pair judged sure, can join two starting positions; Undo puts them back); a question whose card was merged away is asked of the card it went into, or
  dropped when that is one card, a kept pair or a pair asked already. A group's card is the
  card where the move starts when one leads into another member's position, else the stronger
  history (over the whole group: two cards at a time is not transitive across positions). A
  pair whose merge the owner undid on this device is asked, not merged for them again (the
  undos of this session are known even when storage is blocked; the device keeps its last 500
  undone pairs apart from "Recently merged", whose 20 merges used to carry the only record); a pair
  the judge leaves out of its answer is not judged ("answered part of the check").
  **Merging two cards**
  (`cardMerge.ts` + `db/merge.ts`, one Dexie transaction, one instant strictly after every row
  it replaces as this device holds it — two merges in one clock tick, or rows another device
  stored ahead of this clock and pulled here, never lose the server's last-write-wins; against
  what the server holds, plain last-write-wins: an edit the other device made before this
  write's instant, not pulled here yet, loses to it — kept in revisions, with a conflict toast
  here, which is why the automatic merges wait for a full sync — one stamped after it wins, and
  one at the same instant ties — kept in revisions too when its content differs, §4 step 5): the card that stays is, for a both-ends
  pair, the one where the move starts (it carries the `leads_to` edge), else the one with more
  review history (repetitions, interval, last review), then a trigger, more notes, the older;
  it takes the other's new blocks (under `### <its name>` when the names differ beyond the
  position), its blank fields (never the reference sentinel, never a destination in its own
  position), its missing concept tags and its videos; `in_gameplan` is either's; the other is
  tombstoned; SM-2 is untouched (both histories stay on their ids). A merge records what it
  did (`MergeSnapshot`: the text it appended, the fields it filled, the tags it added, the
  game-plan flag before and after, and the videos it moved). **Undo** (`undoMergeChain`) brings the other card back with its videos; the card
  that stayed is put back exactly as it was — its notes, the fields the merge filled, its
  game-plan flag (unless another merge still in effect brought it too), and the tags it added
  go (unless another merge still in effect brought them too) — while it still reads as the merge
  left it (compared by content, not by instant, so it works in any order and after the server
  clamped a clock). Once anything changed it since — an edit, an Inbox capture, "Add to it
  instead" — what changed it may rely on what the merge brought (a line left out of a capture
  because the merge had it, a trigger kept), so nothing is taken out ("Both cards are back —
  “…” was changed since the merge, so it keeps what the merge added."). The same when another
  card was merged into the same card after this merge — a later merge this device knows, or a
  card deleted since whose tombstone no merge this device knows wrote (a known merge's
  tombstone carries its instant), and that sits in that card's position or at the other end of
  its move (a pair filed from both ends, either way round), repeats its name (the editor merges
  a card moved onto it as stored, from its old position), carries a tag this merge added, or
  whose lines that card holds all of (the other device's merges leave no other trace; "since"
  is the merge's instant or, when earlier, the instant the server stored it at, §4.4 — a clock
  ahead hides nothing): "Both cards are back. “…” keeps what the merge added: another card was
  merged into it too." Undoing the newest merge first stays a full undo; undoing the oldest
  first keeps all it added, its tags and the game-plan flag too (an over-keep, never a loss). A
  merge undone already — here, in another tab or on the other device — writes nothing and says
  "That merge was undone already."; a card that came back by itself (its tombstone lost to an
  edit on the other device) is a normal undo of what stayed. When the card
  that stayed was deleted or merged since: "“…” is back — “…” was deleted or merged since." A
  merge whose card was merged on since (b into a, then a into c) is undone after that later
  merge, which is undone first and said ("1 later merge of the same card was undone too.").
  The sheet: a summary
  ("Checked your 63 cards · 1 merged for you · 1 for you to decide"), "How it works" (folded:
  what is merged for you, when it asks, what a merge keeps, where its Undo is), then one item per
  pair that never moves — "Merged for you" with the judge's reason and **Undo right there** (a
  timed toast would fail WCAG 2.2.1); "Your call" (the `--info` tint of the Inbox question): why
  it asks, which says what to look for, then both cards side by side (`CardCompare`, each labelled
  with its review history — "Reviewed 3 times" / "Not reviewed yet" — and with what Review asks),
  one line on what a merge does ("The other card’s notes, tags and videos move into the one you
  pick."), and three
  secondary answers, "Merge into “A”" / "Merge into “B”" / "Keep both" (stored server-side,
  §5, never asked again; its Undo removes it). An undone merge turns back into its question,
  in place — or, when the card it went into is gone since, into a line that says so; an action moves focus to the item's heading; a visually hidden status line says
  the progress, then the summary. Nothing found: "No duplicates — Every card is distinct." Under
  it, "Recently merged": the last merges made on this device before this check (localStorage,
  the last 20, `deckMemory.ts`), each with when and Undo, and what a partial undo kept. A link to a card merged on this
  device opens on "It was merged into “…”" with "Open “…”" (`mergedInto`, following later
  merges); elsewhere a missing technique reads "It may have been deleted, or merged into
  another card." The technique editor merges too: an existing card renamed (or moved) onto
  another review card of its position, with nothing else changed, reads "“…” is already a card
  in …: rename this one, or merge the two." beside a secondary "Merge into “…”" — the same
  merge, this card as stored going into the other; the editor closes and a toast that waits
  until acted on ("“A” went into “B”.", duration 0, keyed by the merge: two merges never share
  one toast, even when their cards share their names) holds its Undo (also in Recently merged);
  pressed twice it undoes once; pressed after an undo elsewhere it says "That merge was undone
  already."
  With other unsaved changes the line only asks for a rename (a merge of the stored card would
  drop them). Known limits: an Undo counts as a change since the merge only what changed the
  card's notes, the fields a merge fills or its game-plan flag — a capture or "Add to it
  instead" that wrote nothing (all of it already said), or a change to tags only, does not; a
  merge that changed only tags or videos, undone after its card came back by itself, says
  "undone already"; a card renamed and moved onto the card in the editor, then merged on the
  other device with no notes and no tag of this merge, is not seen as merged in; a stale tab
  can undo a merge undone elsewhere (and a later merge of its card first), and a second press
  on a clock more than 5 minutes fast after a 'shared' undo can take the merge out; what a
  merge or an Inbox capture adds after a rule ("---", §3) shows
  on the technique screen right under the card's last section (the screen draws no rule), while
  the reader reads it apart; a fast clock's merge and an Undo pressed while that push is in
  flight, or a push retried after a lost response, can still report the owner's own writes as
  conflicts ("an edit to … was overwritten") — the data is right; a merge is per-row LWW (§4) —
  if the other device edits the
  survivor at the same moment, its write can win while the tombstone stands (Undo, or Recently
  merged, revives the card); the kept pairs need the network: offline the check uses the list
  this device last read, so an exact pair kept apart on the other device since may be merged
  (Undo, then "Keep both" again); the other device's merges are known to an undo only through
  the rows (a card deleted since), and "Recently merged" lists this device's merges only.

  **Check formatting** (the notes format check; owner decision 2026-10-28, card steps
  amendment §10): the other row of Tools.
  Opening it runs the check: a sync that has to finish (`syncCompleted` — online, `syncNow()`
  done within 20 s, the engine idle; else the check **only reads**: a note says why, no Tidy is
  offered, "Check again"), then `auditDeck` over the live review cards (reference pages, deleted
  rows and cards under a deleted position left out). The summary ("Checked 63 cards · 9 cards
  to tidy · 4 cards with advice"), while there is something to tidy the one line on what a tidy
  may change ("Tidy changes the layout, never a word."), "How it works" (folded, and only what
  applies to this list: `howLines`), then one item per card in the deck's order, never reordered
  (`formatCheckLogic.ts`): **To tidy** (the one hued item, `--info` like the deck check's open
  question) says what changes ("A tidy: 2 conditions in bold."), shows the changed lines on
  demand (a `Disclosure`: "Now" / "Tidied", line for line — a tidy keeps every non-blank
  line in its order) and offers **Tidy**; **Merged recently** holds the survivor of a merge this
  device can still undo exactly (`mergesInEffect` + `readsAsMerged`: the card reads as the merge
  left it — the notes byte for byte, the fields the merge filled, the game-plan flag — which is
  what its Undo needs; a card edited since is not held, its Undo being partial already) out of
  Tidy all, with "Edit card" and **Tidy anyway** (owner request
  2026-10-29, after the release audit found Entry to SLX held): the same tidy for that one card,
  described by why it waits — an Undo of that merge later brings the other card back but keeps
  the tidied notes ('edited', §7 Find duplicates), while an Undo of the tidy puts the notes back
  as the merge left them and the card is held again; **Advice** lists what only the owner can improve,
  each piece said once with the steps it is about under it (`adviceGroups`; the terminal's twin
  prints a line each, `adviceLine`), with **Edit card** (`techniqueEditPath`, pushed over the open sheet, which then
  closes — its entry is skipped later, kit Sheet); **Tidied** says the words, their order and
  their nesting are as they were, with **Undo** right there (no timed toast, WCAG 2.2.1). "Tidy
  all (n)" / "Undo all" act on every offered / tidied card at once (focus goes to the summary;
  an item's action focuses its heading). Writes go through `db/tidy.ts` (lazy, off the graph's
  budgeted path): one Dexie transaction over techniques + outbox, the card with only its notes
  replaced at an instant strictly after the row it replaces as this device holds it (against
  the server, plain last-write-wins, as for a merge: an earlier unpulled edit of the other
  device loses to it, kept in revisions with a conflict toast — hence the full sync first),
  refused when the card is gone, a
  reference page or changed since the check read it (`updated_at` or notes) — "Not tidied: the
  card changed since the check."; Undo puts the notes back only while the card still reads as
  the tidy left it. SM-2 is never touched. Design rules as the deck check (no filled button,
  words + an icon for every state, `fc-*` CSS on tokens only). Known limits: Undo lives in the
  open sheet only (closed, the backup .zip is the net; a tidy changes no word); a merge made on
  the other device is not known here, so tidying its survivor turns that device's Undo into a
  partial one; a device whose sync finished but which was offline for days still pushes older
  edits later — whole-row LWW (§4) keeps the newer write, the older one lands in `revisions`;
  the tidy never fixes advice (Fix with AI does, below). Its terminal twin is `npm run
notes:audit` (§2 scripts).
  **Fix with AI** (owner decision 2026-11-03: "do everything automatically with AI — tidy AND
  apply the advice"; §6 `POST /api/ai/format`, §10 AI format fix amendment): with AI on (the AI
  toggle hides every AI button) and a finished sync, a card whose advice the fix applies
  (`canFixWithAi`: every kind but `no-steps` and `kept-as-is`, notes up to 8,000 characters)
  offers **Fix with AI** (`formatRun.ts` `fixCard`): the card as it is now (a tidied card from
  its tidy) goes to the route; the answer is checked again with the word rule (a Worker of
  another version can only make a fix refused) and written through `db/tidy.ts` like a tidy
  (refused when the card changed since: "Not fixed: the card changed since the check."). The
  item becomes **Fixed with AI** ("Fixed with AI: 5 numbered lines as steps. The words and
  their order are as they were."): Show the change ("Before" / "Fixed", lined up by what each
  line says — `normalizeNoteLine` — so a marker change pairs with its line and a split is one
  change, "(none)" for an empty side), the advice it left, and **Undo** (its snapshot keeps the
  card as the check read it: one Undo puts back a tidy then a fix). Each failure says its words
  (the AI's version changed a word; it kept the words but not their shape — a title, a bold, a
  step; it did not apply the advice; the AI declined; the answer was cut off; no answer from
  the AI; a refused Undo of a fix says "since it was fixed"). **Fix all with AI (n)** — n the cards it would change —
  tidies the cards to tidy, then sends the AI cards two at a time (`runPool`), each written as
  it lands; a progress line ("Fixing with AI: 2 of 5 cards") and **Stop** take the bulk
  buttons' place; a held card, or one whose last fix failed in a way that would repeat (a
  changed word, no gain, a refusal, the card changed), is left to its own button. Stop, closing
  the sheet (from the start of its exit animation, `useIsPresent`) and turning AI off all abort
  the one controller; an answer landing after it is never written; a 401 stops the run with no
  card error (the shell asks for the password). **Holds:** a merge this device can still undo
  holds any card — one with advice only too — out of Fix all, with **Fix with AI anyway**
  described by why it waits; a structured Inbox capture that goes into a card (the Inbox's own
  plan: `buildMergePlan`, `matchOf`, the ids it names — `heldByInbox`) holds that card's AI fix
  ("A note in your Inbox goes into this card. Apply or discard it first, then fix
  this card with AI."): at Apply the Inbox compares the capture's lines with the card's, and
  re-split lines would turn an update into an append and add lines the card already says; a
  card a capture may go to ("Goes to") is left out of Fix all, fixable anyway. A tidy keeps the
  Inbox's reading and is never held for a capture. Every action waits while one runs (focus
  rests on the card being fixed). Known limits: Undo lives in the open sheet (closed, the
  backup .zip is the net — the words are provably kept); the word rule reads past punctuation,
  emoji and letter case; after a fix, a capture repeating an old long line word for word no
  longer matches its re-split lines (the Inbox preview shows it as new); a merge made, or a
  capture structured, on the other device and not synced yet is not seen here; a Find
  duplicates merge after a fix may append a line the fix re-split (run Find duplicates first);
  a card with only `kept-as-is` advice is not offered the fix; words kept in order are not
  always meaning kept — a split at the wrong place can move a condition onto the next step
  ("Frame when he posts / Shrimp out" → "Frame / When he posts, shrimp out"), which no check of
  words can see (review round 1; the prompt keeps lines the advice does not name); and the
  Worker's rare "nothing to fix" (its tidy without the net disagreeing with the check's) reads
  as "did not apply the advice".

- **Capture `/capture`** [F8; redesigned 2026-12]: the note has the screen, from the head to the
  dock, and the keyboard opens on it (`autoFocus`). It fills the page, then grows with its text
  (`field-sizing: content`) and the page scrolls under the dock; while it has the focus a
  `scroll-padding-bottom` keeps the caret clear of the dock. The head says what the page is for
  ("Type it before you forget it"; offline, "You’re offline: it saves here and syncs later") and
  holds **Import**, an icon button whose name is the whole of it ("Import a file (.md, .txt or
  .docx)"), and the way to the Inbox with what waits there ("Inbox (2)").
  Everything that can happen to the note stands in the **dock** (kit `Dock`), above Save, so the
  text never moves: what was just saved, a video link to attach, a file being read, an error. The
  dock holds **Save to inbox** (offline-queued), the body's one filled button, and beside it
  **Clear** once there is text. Clear stands under the same thumb as Save, so it can be undone
  ("Draft cleared." with Undo, 8 s: the draft comes back, over whatever was typed since, with
  where it came from; tapped on another screen the toast followed to, it opens Capture with the
  draft, and tapped on the sign-in screen over a hidden
  Capture, Capture takes it back as it shows, with no second history entry; a second Clear's toast
  takes the first one's place, so its Undo brings back the draft it took — review 2026-12-17).
  **A note not saved yet is kept on the device** (`captureDraft.ts`, `matmind.capture-draft`: the
  text, the last share it took in, whether a file came in; 2026-12-29), written 700 ms after typing
  rests, when the page hides and when Capture is left, and read once as Capture opens, the caret
  after it. Save, Clear and an Attach that leaves nothing let go of it: that note, never what was
  typed after it nor another one kept in its place meanwhile. A window writes only what changed in
  it, so a second one left open never brings back a note saved in the first.
  More than one Capture can show it: a share opens a page of its own over the one that was there,
  which Back brings back as it stood (the browser's back/forward cache), a slow save lands once
  Capture is open again, and there are other windows. **A screen gives up its text only for a note
  that has all of it**, or when that very note was let go of, and never a word typed there since:
  gone on with in one window, the note is the same in the others, an empty Capture takes up the one
  that is kept (typing there would write over it unseen), and saved or cleared it leaves them all,
  or it would be saved twice. Another note written over it in one window leaves the others as they
  are, and emptying one of those takes nothing from the device (review 2026-12-30, two rounds).
  Brought back by Back, a page shows the note as the page over it went on with it, but only if it
  was left with its own note on the device: with another window's in its place, the page over it had
  opened on that one, and this one stands (second look, 2026-12-30). On a device that refuses to
  store, a late save still takes its note from the Capture opened since in the same window.
  Known limit: the device keeps ONE note, the last one changed, whatever the number of windows: of
  two notes begun in two windows, the other stands in its own window only, until Capture is left.
  With the viewport's `interactive-widget=resizes-content` the Android
  keyboard shrinks the layout viewport, so the dock rides above it, and while it is up the tab bar
  gives its row to the text (`useWritingMode`, §8 "A session": it follows the keyboard, never
  the focus). Ctrl/⌘ + Enter in the draft runs the Save button's own handler
  (`haptic('confirm')`; the shortcuts sheet lists it under "Other screens"); a `⌘↵ to save` /
  `Ctrl+↵ to save` hint shows only with a fine pointer. Saved with a fine pointer, the cursor goes
  back to the empty note; under a finger it does not, which would open the keyboard. What the dock
  says went wrong (a file it cannot read, a note too long) goes once you type on. Its words are
  `captureCopy.ts`.
  Android share-target lands here (§11): merge params
  `[title, text, url].filter(nonEmpty, dedupeSubstring).join('\n')` into the draft, a kept note
  included. Once the note that took it in is on the device,
  `history.replaceState({ ...history.state }, …)` strips the query, keeping
  react-router's `{ usr, key, idx }` (never `null`, which would break scroll restoration and
  smart back for the rest of the session): a reload brings the note, never the share a second
  time beside a text changed since. Without a storage the query stays until save or clear, so a
  reload still brings the share again. File import: input accepting
  `.md/.txt/.docx` — .docx parsed client-side with mammoth (extractRawText) → draft. A note
  over 1 MB of UTF-8 (`CAPTURE_TEXT_MAX_BYTES`) is refused at Save and at Import, in the dock's
  error line ("Too long to save: over 1 MB of text…", "That file is too long…"): a policy limit
  at half of D1's 2,000,000-byte row limit, which keeps room for the AI proposal stored on the
  same inbox row; a note past D1's own limit could never sync (§4 step 3). The picker offers only
  the three kinds, and a wrong file names them in the same line.
  **After a save**: "Saved to inbox" stands above Save with the note's first words and what to do
  next (`SavedPanel`): **Structure now** (with AI on; off without a connection, with why: kit
  `OfflineNote`), **View in inbox**, or its cross — both secondary, so "Save to inbox" stays the
  body's ONE filled button in every state (plan §3.1, owner decision O4; the Inbox item's
  "Structure with AI" is where structuring gets the fill). Each saved note gets its own panel
  (keyed by the item); the next note begun closes an idle one, so the dock never covers the note
  being typed (a landscape phone with its keyboard up kept 0 px of it: review 2026-12-17). One
  that still has something to say — its Structure now running, the failure it ended in, or a
  success that landed while the next note was typed — stays, on one line (what it says and its
  cross: `cp-note--compact`) while that note has text — upright the line may wrap, sideways it is
  cut short with an ellipsis, its words whole in the status or alert; at 568 × 320 with the
  keyboard up the line being typed still shows cut through, the phone held upright is the way — a
  success then does not leave Capture, where that note is being typed: the panel says
  "Structured: it waits in your inbox, to review there." (review 2026-12-17). The next note begun
  is typed, imported or shared: none of the three closes a panel with something to say. The cross, the next
  save, leaving Capture and a sign-in that hides
  the shell (§5 "401") cancel a running "Structure now" (its request is aborted): it never
  navigates, its button is ready again, and the note stays in the inbox to structure
  later (a cancel that lands while the proposal is being written lets that write finish) — it
  used to navigate anyway, unmounting Capture and losing the note typed meanwhile. **View in
  inbox** does not cancel it: the read goes on for the note's own page (below), and pulls nobody
  back to it. An answer that
  fails says so on the panel, and that the note waits in the inbox: to try again from here or
  there, or — the AI declined it, which trying again cannot cure — to convert it manually there
  (as the Inbox's callout says; review 2026-12-17). **Video attach**: when
  the draft contains a YouTube, Instagram, Google Drive or https video-file URL (share
  target or manual paste — `extractVideoMatch`; never a plain link, or every pasted link
  would raise it), the dock names it ("Google Drive video detected", "Video file
  detected"…) — of two, the one just shared while its link is in the note, else the note's
  first (`noteVideo`: a kept note may hold an older link above it; review 2026-12-30) — and
  offers "Attach" → picker sheet (`attachLogic.ts`: every live position, its
  techniques under it, 40 rows at most, then how many more there are: "217 more. Search to see
  the rest."; the search is the app's own, over the names and the position a card sits in — "slx
  sweep", a short name, "half guard" for its whole family, one letter wrong and said so —, best
  answer first, each family together; kit rows, a position `strong`, its techniques
  indented under it, naming their position only when it is not listed above) → `addMedia`
  with the share's title as label (for the link that came with it, never one pasted beside it) and
  the link's start kept ("Video attached to Kimura · starts at 1:30"). The link ends before any closing punctuation, in any script (closing
  brackets, quotation marks and the other marks by Unicode class — „…“, »…«, the danda, the
  Arabic comma, a markdown `**` — but never `# % & / @ \`, which links use, nor a dash or
  `_`, which a YouTube id may end with). The scan runs on every keystroke, in time linear in the
  draft (a few passes, never one per letter). The single regex it replaced re-read a long unbroken
  word from each of its letters: a 40,000-letter word cost over a second per keystroke, and a 1 MB
  one froze Capture. A pure-link share — nothing but punctuation,
  symbols (a `<…>` wrap, an emoji with its variation selector or skin tone — any Unicode symbol
  or mark: max review run 0), invisible format characters and spaces around the link
  found (`draftAfterAttach` cuts that link at its own place, not an earlier copy inside
  another link) — navigates to the owner afterwards; mixed text, `#halfguard` or `@coach`
  included, keeps the remainder in the draft for normal capture. Leaving it there captures to the
  inbox exactly as before.
- **Inbox `/inbox`** [F8; redesigned 2026-12]: the notes to file. Three places lead to it and each
  says what waits: the Library's card, Today's (item 2d, whenever something does) and Capture's
  link. Its words are `inboxCopy.ts`.
  **The list** (`InboxList`), newest first: each note by its own first words, two lines of them,
  with how it came in and when ("Typed · 3h ago", `noteMeta`), "The AI is reading it…" while it
  does, and "Ready to file" once the AI has read it. With nothing to file it says how a note gets
  here and offers Capture. Under it, folded, **Discarded**: the notes you discarded, each with a
  Restore beside it; a tap on one reads it,
  and Back finds the fold as it was left (kept on the list's own history entry, in place:
  `discardedFold.ts`; a fresh visit starts folded — review 2026-12-17), so the scroll comes back
  to the row.
  **Discarding is never asked twice, because nothing is lost**: "Note discarded." carries an Undo
  (8 s, one notice per note), and the note waits in that list. It comes back as it was, ready to
  file when the AI had read it (`repo.restoreInboxItem`).
  **A note** (`InboxItem`, `/inbox?item=<id>`): your text, with **Structure with AI**
  (`/api/ai/structure`) in the dock, its one filled button; "Convert manually" → prefilled
  technique editor (Save files the note and stays with the card in the Library, Cancel comes back
  to the note, 2026-12-29), and "Discard note", under the text. With AI off in Settings, Convert
  manually takes the dock. Without a connection the AI's button is off and says why, and what still works.
  What the AI did not do stays on the note until you try again, a `Callout` over the button with
  what to do: it declined, its answer was cut off, it did not finish. **A read goes on when its
  note is left** (`noteReads.ts`, by note, in memory; 2026-12-29): the note opened again still
  shows it, its button busy, so the same read is never asked, nor paid, twice; what went wrong
  waits there too. One that is cancelled (Capture's, above) is over at once, whatever it was waiting
  for, so the note can be read again. It is stored against the note as it is by then (`repo.proposeInboxItem`): a note
  discarded meanwhile stays discarded, with the proposal for the day it is restored, and one filed
  by hand is left alone. When it lands while you wait, the note becomes its preview and the
  duplicate check's line is said, once, in a live line both have. A filed note opens on its
  text, a discarded one too, with Restore.
  **What it becomes** (`MergePreview`), before anything is written. A stored proposal shows a
  spinner until its editable plan is built from the local rows, never the ways of a note the AI
  has not read. First the AI's summary, the duplicate check's line and "Your note, as captured",
  folded. Then, position by position (its sign and its name; "New position" over one this adds),
  one card per entry (`EntryCard`), read in the order it matters:
  its **head** (`entryHead.ts`) says in an icon and a few words where it goes — "New card", "Add to
  “Knee Slide”", "Update “…”", "Already in “…”", "Your call" —, why under it, a fact a line, and
  holds the one switch that leaves it out ("Include <name>");
  then **what it writes, as it will read on the card**: a new card's name, its When and its cue,
  and the notes drawn as notes (`NotesPreview`), with "Edit notes" to write in them (the cursor is
  in the box that opens). Into a card
  you have, the end of its own notes ("Current notes"), then what is added, under the word "Added"
  and on a green ground;
  then everything else it fills, folded under **Details**: a card's own name, the type, leads to,
  When, the cue, the priority, gi only, with what they hold in a few words ("Sweep · to Mount ·
  A-game", "No change", "Changes When and Cue": `detailsMeta`). They open by themselves when one of
  them needs a look (`detailsNeedYou`: a type or a place the AI made up, a change to a card you
  have, a reference page a type would turn into a card, a name to change) and never close by
  themselves. Type and Leads to are the technique editor's selects, and an AI value outside their
  lists stays selected as a disabled option, so an untouched apply writes it unchanged.
  An entry **left out** is its head, "Left out" with a cross, and its name, nothing to fill in, at
  full contrast: it is never dimmed (owner decision).
  A preview left half-checked keeps your answers (`keptAnswers.ts`, in memory, by note and proposal:
  another proposal starts over) until it is applied, so a look at a card costs nothing. Kept are the
  preview as it was built and as you left it; opened again, the note is built from the cards as they
  are then. An entry that comes out as it did is yours, exactly as you left it. One whose card
  changed, came or went is checked again **in your words**, and what you did on it is done again
  where it still fits: "A new card" against the cards you had it beside, never against one you have
  not seen (that one is asked about, or takes the entry, like any other); "Goes to" while that card
  is there; an entry left out stays out, whole, two mentions of one move included; "Add it anyway"
  while the card says it all still. What you typed is never lost, and never written over what a card
  was given since: a new card takes all your words; a card takes your notes' new lines, and your
  word in a field where it says what it said then, or nothing (review 2026-12-30, two rounds: kept
  as it stood, a preview left a near-duplicate unasked and put a card under a position deleted
  since; kept as a list of answers, it wrote over a When given on the card meanwhile). Your cuts in
  an AI `update` stand only while the card's notes are the ones you cut them against; an update
  shown as an addition stays one, even if the card has since let go of the line it lacked: taken
  for the update again, the one line you had kept of it would have replaced the card's notes
  (second look, 2026-12-30). The cards an entry has been shown beside add up over the visits.
  "Apply n changes", in the dock, commits ATOMICALLY (one Dexie rw transaction spanning
  positions/techniques/srs_state/inbox_items/outbox, including the 'merged' status — a
  mid-apply failure rolls everything back, so retry can't mint _2
  duplicates; new techniques get srs_state rows; then optional AI concept suggestions per
  new entry, `ConceptSuggest`: each tag is saved as it is tapped). At apply time each
  append/update entry re-resolves against the LIVE row and
  chains onto live notes_md (a concurrent remote edit is appended to, never clobbered).
  Name-only entries resolve within the target position only (the same technique from another
  starting position is another card, §3): no match downgrades to a create. Under the entries,
  "Convert manually" and "Discard note" stay: the ways out of a proposal. An Apply, or a Discard,
  that lands once you have gone elsewhere takes nobody back to the list: the way back checks the
  browser's address (`pageAddress`), which moves before the screen does.
  **Duplicate check** (§3 "One card per move per position"; `inboxLogic.buildMergePlan`, the
  parts in `screens/dedup/`). The plan settles every entry against the live deck, recomputed at
  every build — opening an item writes nothing — in this order: a `newPosition` (or the
  "Unsorted notes" fallback) named like a live position is that position; the same move twice in
  one note is folded into one entry ("Your note mentions this move twice — every part is
  here."); an **exact** repeat of a card of the position goes into it (`resolution` merge by
  'exact': only its new blocks, the card's name and fields with only its blanks filled) or, with
  nothing new, is **skipped** (its switch off, its head "Already in “…”" with why and "Goes to",
  no fields; turning it on adds the whole note anyway, and it no
  longer lists lines as left out); the AI's own
  append goes into its card with its `reason` (today's metadata rules; only the new blocks), but
  onto a card of **another starting position** that is not a both-ends partner — or while the
  entry's own position is new or unknown — it is a question (an AI `update` too: never a silent
  notes replace); an AI entry whose name is not its card's own but is a card of the filing
  position — the AI's card in another position (the filing position and the name agree), or a
  name for another move than the AI's card (`namesAnotherMove`: neither exact nor probable,
  and the families clash or neither name's core words hold the other's; never a shortening of
  the AI's card, never a page the AI chose) — goes into that card as an exact repeat, its note
  saying "The AI had picked “…” (· its position when another); this card has the name it
  gave." and then the AI's reason (reviews 16–18). An AI
  append onto a card of its own position goes in with the AI's reason, whatever its name: a
  name check cannot see the model's mistake once it names the note after the card, and asked
  about legitimate adds otherwise (review 17 removed it; on Haiku 5.5 the eval saw no such
  mistake, and the preview always shows where a note goes and why). An AI `update` that would
  delete lines of the card, or change one as written (a repeated step, the user's spelling),
  is a correction the app can only add: its new blocks, only the card's blank fields (its
  trigger is its Review question), its note saying "The AI says this corrects the card: Apply
  only adds the corrected lines — take the old ones out on the card." (with nothing new, the
  AI's reason and "Nothing new to add. To correct the card, edit it."; with no line but blank
  fields to fill, "…Apply fills its Priority and Cue; no line is added."), however it is
  settled — the AI's card, by name, the user's answer or pick — but "add it anyway", which adds
  the whole note as it is. Apply replaces a card's notes with an `update` only while the card is
  as it was at the preview (so the user's own trims of the update stand); a line written since
  — another device, an earlier entry of the note — is never taken out: its new blocks are
  added instead. So a note never takes out a line the user did not. "A new card" on an AI add
  named for a card of its own position takes the name of the "### <variation>" line its notes
  open with (after the card's title; two words or more, not a branch such as "If they flatten
  out" — "Against a Knee Shield" names one); a repeat of a **reference page**, the AI unsure (`maybeSameAs` on any live
  card of the position or a partner, not only the capped choices), a **probable** name, or a
  both-ends partner the AI did not append to are **questions**;
  anything else is a new card (with the AI's reason when it kept it apart). A settled entry says
  so in its head (above; neutral, an icon and words): "Add to “Knee Slide”" — the position only
  when it is not the section's — and why, "Same name in this position.", the
  AI's reason, "Your choice."; "Already in “…”"; "New card" and the reason, or "You said it
  differs from “…”."; "n lines already there come along, to keep what’s new in place." for those
  it repeats; and the lines left out, folded under "n lines already there are left out." A
  **"Goes to"** select (kit SelectField: "A new card", then the entry's candidates — its
  position's cards and its both-ends partners, the position named when it differs) changes any
  outcome (`decideEntry`). Fields typed on an entry that shows its own (asked, new, kept) are
  its proposal from then on: an answer or a pick keeps them; a card deleted since makes the
  entry a new card. **Notes are always the whole note**: "Edit notes" on a merge opens all of
  it, the lines the card already says too ("Your whole note. Apply adds only what “…” doesn't
  say yet."), and the merge shows — and Apply adds, against the card as it is then — what the
  card lacks of it; the edited whole note goes with the entry to another card, or to a new
  card, as it is. A **question** is the card itself, on the one tinted ground (`--info`, "Your
  call") and with nothing to fill in until it is answered: the h4 "Same card as “…”?", the
  side-by-side comparison — name, position, its When, or "Review asks" from `situationFor`, first
  lines ("+ 3 more lines" opens the others, "Fewer lines" folds them back; the deck check's too) —
  the reason, and two secondary answers, "Yes, add to it" / "No, keep both"; after an
  answer focus moves to the next question, else a name to change, else Apply — or back to the
  entry's head when Apply has nothing to do (`answerFocus`) — and a visually hidden status line
  says what happened and what Apply needs (`answerAnnouncement`: "Already in “…” — nothing new
  to add. Nothing new to apply."). "Add it anyway" writes the whole note as it is, for its own
  card (re-pointed, the note is checked again).
  **Apply waits** while a question is open, or while a name would repeat another card of its
  position in the deck AS THE APPLY LEAVES IT (`planTotals`: the cards it renames under their
  new names, the cards it creates, in any order): a card renamed in a merge or a new card the
  user kept apart waits for any repeat (the warning line under its Name names the card, or says
  "Another entry of this note is also called “…”: rename one of them."); a plain new card waits
  only for a reference page (never merged into); named like a review card — renamed so, or the
  card arrived by sync — it is not held: a neutral line says "“…” is already a card here — Apply
  adds the new lines to it.", the summary counts it as going into an existing card, and the
  apply guard does (`joins`). A rename onto a name the same apply frees waits for nothing, and
  the apply guard reads the plan's renames before any write, so a new card is never merged into
  a card the same apply renames away. New cards under a position the apply creates are checked
  in a live position of that name when one arrived by sync. In a question about an entry under a position this apply
  creates, its side reads "<position> (new position)". Apply's label is unchanged,
  it is disabled and `aria-describedby` the line above it ("Answer 1 question to apply." /
  "Rename 1 entry to apply.") beside a ghost "Go to the question" (its title at the top of the
  screen, the comparison and the answers under it) / "Go to the name". With nothing to write
  the button says so: "Nothing new to apply". The
  plan's first block is the summary line ("Checked against your 63 cards · 2 go into existing
  cards · 1 already there · 1 question for you · 1 name to change", or "— no repeats."). "Structure with AI" (and Capture's "Structure now") first runs a
  bounded sync (`syncBeforeAi`, ≤ 4 s, skipped offline) so the server's index holds this
  device's cards, and shows "Structuring your note and checking it against your cards…" in a
  status line over the button. **The apply re-checks** inside its transaction
  (`buildApplyPlan`, after the same bounded sync, on the plan as last edited and held to the
  gate again — held, a toast says "Not applied: something changed while syncing — see the line
  above Apply."; a note structured again on another device meanwhile stops it: "This note was
  structured again on another device. Check it, then apply."): every create whose name key
  repeats a LIVE card of its position (another device's, another item's) or an earlier create of
  the same apply goes into it instead (the toast names that card: "“…” was already a card, so its
  new lines went there."); an append adds the
  WHOLE note's new blocks against the card as it is then (a line left out at preview because
  the card said it is kept when the card was reworded since); a field the preview left
  untouched follows the live row; one taken-id set holds positions, techniques and every id the
  AI referenced (never minted: the server has that row); a blank name becomes "Untitled
  technique" (two blank names, two cards); a new position is created once per name, and only
  for a card created in it; a position deleted while its preview was open is made again, by its
  name, for the card that goes there, never a card in a position that is gone. Folding a repeated move adds only its new blocks. The toast says where notes went ("Applied 3 changes. 2 went into existing cards.").
- **Rehearse `/rehearse[/:techniqueId]`** [F9; learning upgrades Phase 3 —
  `docs/learning-loop-spec.md` §3.4]: before a session (`RehearseSetup`),
  one screen with no scrolling on a phone: the technique (default = Today's suggestion; review
  cards only — `/rehearse/<a reference page>` falls back to free practice) as a row with its
  cue, the session's length, phases, beep and imagery cues, and "Start session" in the `Dock`,
  so it is in view whatever the cue's length (with no phase picked it is off and says why). The
  length and the phases are as last set on the device (`lastSetup.ts`, `matmind.rehearse-setup`;
  2026-12-29; no phase kept reads as all of them). The
  row opens the sheet "Choose a technique" (`TechniquePicker`): free practice, then every review
  card, the most due first; its field asks the app's one search engine (§7 Search) over the name,
  the position, the trigger and the cue, and an answer its name does not explain shows the line
  that does. 4 phases (Grip Feel 60s / Step-Through 90s / Adversity 60s /
  Chaining 90s) — port phase names, durations, and ALL prompt lines verbatim from legacy
  `tools/visualize.py` (its straight apostrophes curled, as all the app's text); quick mode halves durations; phase picker. Each phase has its own
  rehearse-only colour token (`--phase-cyan/green/red/yellow`, `LEGACY_COLOR_VARS` by the legacy
  Rich colour name): Okabe-Ito sky blue / bluish green / vermillion / yellow tuned per theme, each
  ≥ 3:1 on the ring track (`--elevated`) and the page, every pair apart under protan / deutan
  simulation (tests/f4-design.test.ts); only colours changed, never the prompt text. A
  selected (inverted) phase chip rings its dot in the chip's own ink (an outline), which reads
  on the inverted fill and around every phase colour. Between two phases the next one's name shows
  for 2 s under its stop, a ring in its colour (shapes wear the phase colour, words are ink). Prompt
  cadence: legacy lead-in (`max(duration//count, 5)`s before the first prompt), then prompts
  spread evenly across the remaining phase time — EVERY prompt is reachable, the last one
  holding the final stretch (legacy's boundary-tick print made the 6th of 6 racy; here it is
  guaranteed).
  **Imagery cues** (PETTLEP; a setup switch, default on, `localStorage`
  `matmind.rehearse-pettlep`): under the legacy prompt, one stance / environment / emotion line
  per phase from a SEPARATE table (`PETTLEP_PROMPTS`, three lines per phase). `PHASES` and its
  prompts stay byte-identical, and so does the legacy cadence: the imagery line follows it
  through `pettlepIndexAt(promptIdx, legacyCount, 3)` = ⌊promptIdx · 3 / legacyCount⌋, so each
  imagery line shows once per phase, in order, never before the first legacy prompt, and the
  last one is reached. WebAudio: `resumeAudio()` is called from the pause/resume tap and on
  `visibilitychange → visible` during a session, and `playBeep` awaits resume before
  scheduling (skips, never bursts, if the context stays suspended after an OS interruption).
  **Countdown**: a 280 px ring whose 6 px arc (the phase colour) sweeps linearly over each
  second (`var(--dur-tick, 1000ms)`) toward where the time will be when that second ends —
  `(remaining − 1) / duration`, one second ahead of the clock (a deliberate change from the
  frozen Phase 3 H-6 `remaining / duration`, whose sweep trailed the clock by a second and
  never emptied) — so the arc follows the time actually left and empties exactly as the
  countdown reaches zero; a new phase's ring enters full (`@starting-style`) and sweeps through
  the first second. Paused, the clock stops, so the arc targets the time left
  (`remaining / duration`) and the paused ring matches its clock (adversarial review round 2).
  Under reduced motion it jumps once a second in step with the clock (`remaining / duration`).
  The timer, the clock and when a phase ends are unchanged. The
  clock sits inside (`min(--fs-countdown, 96px)`, tabular), turning `--accent-text` for the last
  5 s; elapsed time is timestamp-driven (a stalled tick never slows the clock). Prompts fade on
  schedule; wake lock; huge-text high-contrast. **Pause layer**: the pause control is a
  transparent full-stage button BEHIND the content (which ignores pointer events), so a tap
  anywhere pauses / resumes while assistive tech reads the prompts as text rather than one giant
  button; paused dims the body and shows "Paused / Tap anywhere to resume" + "End session" —
  the words share the body's box (one grid cell), centred on the whole body during the lead-in
  (its digit, title and note, dimmed) and the intro card, and in the countdown at the body's end,
  over the prompt box: never across the ring.
  Haptics: `success` when the lead-in ends, `complete` (20 ms) at every countdown zero
  (+ the optional WebAudio beep at each transition, unchanged). Completion → rehearsal_log
  (mode 'timer', once) + shows the technique's cue, then, docked, "Journal insights" → /capture, "Grade
  what you recalled" → the technique IN its self-test (`drillHrefs().selfTestHref` =
  `/technique/<enc id>?test=1`: the Steps tab with every block veiled, never the notes in the
  clear; a real graded review — a technique with no notes shows its trigger and cue as the
  prompt and the grade row at once, see Technique detail) and Done.
- **Settings `/settings`** [F4; the Training section is Phase 3; redesigned 2026-12]: what you
  change most comes first, what cannot be taken back last. One column on a phone; from 840px two,
  the second starting at the stats. A file a section (`SyncSection`, `AccountSection`,
  `StatsSection`; the short ones in `SettingsScreen`), the words in `settingsCopy.ts`: no sync or
  database term. Its sections, top to bottom:
  **Training** (the **Belt**, White to Black (`BeltRow`, an `InlineSelect` beside a small drawing
  of it): the synced `profile.belt` of §3, so Today, Off the mat and the Rules follow a pick, on
  both devices; it shows at once (`useOptimisticValue`), "Not set" is on the list only until a
  belt is stored, and while it loads the control holds its room out of sight; the **Weekly
  target** stepper: 1–7 active days a week, default 5, `matmind.weekly-target`, said as what it
  counts, "Days a week you review or rehearse"; "Fewer days" / "More
  days" are `.k-iconbtn`s that say so at the bounds and keep their focus (`aria-disabled`), and a
  tap re-evaluates the weeks-on-track
  line on Today and in the Review summary live), **Appearance** (Theme System / Dark / Light,
  `matmind.theme`; Text size S / M / L / XL, `matmind.text-size` — every type size scales, taps
  and spacing do not; "Reduce motion", `matmind.reduced-motion` — §8; and "Haptics",
  `matmind.haptics`, disabled where the browser cannot vibrate), **AI** (the AI toggle hides AI
  buttons), **Sync** (one row says where it stands, a sign and words, and is announced when it
  changes: "Everything is synced" — the green check is for that alone —, "2 changes to send",
  "Syncing…", "Offline", "The last sync didn’t finish"; "Sync now"; while the server has refused
  some, a row that counts them and "Discard failed changes", a
  two-step confirm that drops the dead letters: the server rejected them, so it never had them,
  and the mirror keeps their local effect until a reload, which they no longer block (owner
  decision 2026-10-09; one rejection used to block it for good)), **Backup** ("Download backup
  (.zip)" — the /api/export zip — and what the app keeps on this device), **Stats** (five tiles —
  total cards, reviewed at least once, total reviews, average
  quality, average ease — then the count by SRS status and the 5 hardest by ease, each a row
  into its technique page — legacy `--stats` parity; over live review cards only, so a
  reference page and its old reviews count nowhere, §3; until the first read the same boxes
  stand there with their figures out of sight, as does the line of what this device keeps, so
  what is under them keeps its place when they land, but for one line where a count of three
  digits makes the counts by status wrap), **Account and security** (§5: "Change
  password", its form folded until you open it, what is wrong said under its fields; "Log out
  other devices"; "Log out on this device", a two-step: the device keeps its cards), the **Danger
  zone** ("Reload from the server", a two-step: this device's copy is replaced by the server's, §4
  "Bootstrap". Two buttons did exactly this before, "Force full resync" and "Clear local data &
  re-bootstrap". Guarded: blocked while pending > 0 OR dead-lettered > 0, each with what to do
  first — bootstrap clears mirrors and
  restores only pending outbox rows, so a dead-lettered edit's mirror copy is its ONLY copy
  and a reload would destroy it, contradicting the "kept locally" promise)
  and **About** (the **Build** row: the git short sha this bundle was built from,
  `-dirty` for an uncommitted tree, and "Committed <date>" on the device's clock —
  `src/app/buildInfo.ts`, stamped by `vite.config.ts` `define: { __APP_BUILD__ }`. The commit's
  date, never the build time, so the same commit builds the same bytes and a no-change rebuild
  never prompts a PWA update. Comparing it across devices answers "did this device take the
  last deploy?": the server records no build). The other two Phase 3 preferences live where they act, not in Settings:
  Review's "Mix positions" (`matmind.review-mix`, the switch on the zero-due EmptyState and the
  session summary) and Rehearse's "Imagery cues" (`matmind.rehearse-pettlep`, the setup
  toggle). All three are `settingsStore.createSetting` settings: localStorage, an in-memory
  fallback when storage throws, and the cross-tab `storage` event.

- **Off the mat `/offmat`** [owner request 2026-10-26: the "Semainier JJB" planner, native;
  plan `~/.claude/plans/je-veux-le-contenu-adaptive-scone.md`]: the week's bodyweight
  conditioning around the club — two 4×4 runs (VO2max intervals), one HIIT 20/10 and two
  strength circuits — from the planner's research report of 2026-10-23 (off-mat part), in
  English (a faithful translation: every number and link of the research copy is checked
  against the French original, `tests/offmat-copy.test.ts`). A secondary route like Settings:
  the tab bar keeps its five slots, nothing highlights; the ways in are Today's card, `g w`,
  and the card's links, which PUSH (Back returns to Today) and are read once, then dropped from
  the address: `?open=<session>` opens that card of this week on its log (the card opens before
  the week first paints; the log is brought into view and focused only once it is shown, and once
  the address has dropped `?open=` — the shell answers that change with a scroll to the top, which
  would undo it: review s7), `?session=<session>` (on `/offmat/timer`) prepares its timer as a
  week card's "Start timer" does — never over a session under way: that very session is shown as
  it is; another one running says "pause it first"; another one paused (leaving Off the mat pauses
  it) is kept, and the toast "4×4 run #1 is paused." offers "Start HIIT 20/10" to replace it
  (review of section 6; Compete's breathing link alike; each offer its own toast, so a second one
  never hides behind the first). Data: `offmat_entries` (§3, one row per input, synced), read by
  ONE live query and folded by `shared/offmatWeek.ts`; per-device preferences (open cards,
  `matmind.offmat-open`) are `createSetting` settings. One stable frame in every state (one
  `<main>`, the h1 "Off the mat", a delayed spinner while the first read lands); "this week"
  follows the shared wall clock, so a midnight rollover moves it.
  **Week view** (the redesign, 2026-12: what to do now comes first): the week's navigation ("Week 44 · 26 Oct – 1 Nov", arrows, "Back to this
  week"; outside the week-keyed body, so the arrows keep their focus, "Back to this week" hands
  it to the week's title, and the label is a polite live region that announces the new week);
  **the next session** of this week, on a card of its own under "Today" or "Next session"
  (`nextSession`; none in another week, or once nothing is left): open, its "Start timer" the
  view's one filled button, "Mark done" beside it ("Mark done" goes as its tap lands: focus moves
  on to its log's title). The first card is chosen once per visit, per week shown and per day:
  ticked here it keeps its place ("Done today"), so its log is under the thumb that ticked it, and
  a tick or an untick under "The other sessions" swaps nothing (review 2026-12-17); the next one
  takes the place on the next visit;
  the hero — what is left ("2 essentials left", "Week complete") and **the belt**: yours
  (`profile.belt`, §3: its colour, and its name in the accessible one; white and just "Belt" until
  one is picked), whose rank bar (black; red on a black belt) carries four stripes (4×4 #1,
  4×4 #2, HIIT, the circuits — half-taped when one circuit is done) that tape white as sessions
  get done (the week's sessions, never degrees; a transition on
  change, never on mount, none under reduced motion; `--belt-*` tokens, §8); the essentials
  (one per pillar still required, the weigh-in, the 4×4 measures), each a button that goes to its
  card — the next session of its kind still to do, the run whose log holds the measures, the
  weigh-in —: the card opens, comes under the view switch and takes focus (`offmatReveal.ts`); the
  context, only when there is some — a note per competition governing a day of the week,
  with the phases it governs there, then one per competition governing no day whose D-2, D-1
  or D-Day still falls in the week (the day after another one, or the same day and created
  second: review 4) (every competition not deleted governs its D-21…D+7 by its
  date alone, archived or not: archiving the day after keeps the recovery week light, and one
  archived then postponed on another device plans its whole window; where two touch a day, the
  most constraining phase wins, D-Day > eve > taper > recovery > the build-up, so the next
  competition's build-up never cancels a recovery week while its taper still does; reviews 2
  and 3; an IBJJF gi event's low-residue diet shows in the week of its D-2 or D-1, whoever
  governs those days — on its first taper or eve paragraph, else on its own), and the load
  alert (> 30 % over the mean of the previous 4 weeks with data); the 7-day strip (club
  blocks with their start, planned / optional / done tags, a competition day; a sentence per
  day for assistive tech); then "The other sessions", in planned order, closed, and under them
  the lighter week: "N weeks without a lighter week" from 4 (a reminder; a warning from 6, as the
  planner) over the **Lighter week** `SwitchRow` (~70 %: 3 intervals, 1 HIIT block, 2 circuit
  rounds). A session card is an APG accordion (an h3 button — the name, its heaviest line,
  holds the number, the meta "35 min · Tue 27 · D-18" never repeats it, and a done session's
  D-n counts from the day it was done —, only the next session open by default, open
  state remembered per device) with a done box —
  ticking files the day it was done (today in the current week, else the planned day) and
  the session's default RPE — the steps at this week's dose, the HIIT moves, where it lands
  ("Suggested: Tuesday, a day off the mat. Never a 4×4 the day before your Saturday
  sparring.") and "Why this exercise" (a lazy modal sheet: goal, dose, when, progression,
  evidence, source). Once ticked, a session opens on **its log**, the rest folded under "The session" (h4; a plain section, never a
  landmark: several open logs would repeat "Your log"): the day it was done (a Mon…Sun row),
  its RPE (a 1–10 radio group, two lines of five so each is a thumb wide at 320 px, one line from
  520 px of its own width (a container query); APG: Right / Down the next value, Left / Up the previous one —
  from nothing picked, focus sits on 1 —, Home / End, digits, all inside the group and never
  with Alt / Ctrl / Meta held; a re-tap or Delete clears; picked = inverted neutral, never the
  accent), and by kind — the 4×4's distance per interval (as many fields as the dose, more when
  logged, at most 6), flat or hill, the two heart rates and the 1-minute recovery; the HIIT's
  rounds per block and blocks (steppers, the plan's value muted until logged; at a bound a
  button is `aria-disabled` and keeps its focus); the circuit's pull variant and reps per
  exercise (0 included — none managed — which the readers skip, as the planner; a table, each
  field named by its row and column headers; an empty one shows the last reps logged, "last 12",
  `lastForce`, and saves nothing of it). Under the sessions: the **weigh-in**
  (fasted, afternoon, the swing over the day, and "See your margins by federation" → Compete with
  that fold open), the **club sessions'** RPE (optional; a row each with its load in AU, one scale
  open at a time, at first the last session up to today not rated yet; its hint says what an RPE
  is; the week's load under them, "RPE × minutes" beside its AU) and the **week notes** (drafts, §4). A number field takes a comma
  or a dot and shows its own text while typed or invalid — a sync landing meanwhile never
  clobbers it; each valid keystroke is a HELD draft of its input (§4), written on blur or Enter
  (once), when the field goes away (Back, its log unmounting, the week rolling over — no blur
  fires there) and when the page hides; focus alone drafts nothing, so a value synced meanwhile
  is never written back; text or an out-of-range value drops the draft and shows an error on
  leaving; Escape drops it (review of section 3); the body is keyed by week, so typed text never
  moves weeks. Weekday names, dates and numbers are en-GB inside the English copy
  (`offmatFormat.ts`); a control answers at once (`useOptimisticValue`): its tap shows until
  the write's echo — never an earlier tap's echo, so 7 then 8 never flickers back to 7 —, then
  the store rules, so a later change back (another device unticking) shows as it is; a failed
  write, a failed draft flush included, says so in a toast. One filled button at most on the
  Week view: the next session's "Start timer"; heading levels h1 → h2 → h3.
  The views share the screen (`/offmat`, `/offmat/timer`: no crossfade, state kept) under a
  sticky Week / Timer / Progress / Compete switch that REPLACES the entry, so Back leaves the screen
  in one press; an unknown view → `/offmat`. **Timer view**, a session (§8) from Play until it is
  logged — a breathing, with nothing to log, until it ends; a finished run, until its board is left
  (`timer.leaveEnd` on the view's unmount once the address is no longer `/offmat/timer`: a
  sign-in over the board or StrictMode's second mount is no leave, only a hide (`hideBoard`), and
  the next view to show tells which it was — the same one shown again, or a new one when Back on
  the unlock screen took the hidden one away, a leave (`showBoard`, before the paint); its board
  still offers "Log to my week"; Previous step from the end makes the next end one to see
  again) —: the
  `SessionBar` (the programme's name, a cross back to the Week view, where the mini bar keeps the
  clock in sight; its name says what it does to the timer: "Back to my week: the timer keeps going"
  running, "…: the timer stays paused" paused, "Back to my week" once over) stands for the page's
  head and the switch, and the tab bar steps aside on a phone (`useTimerInSession`: the status
  alone, so the screen does not render every second). When a control goes as the run moves on
  (Pause at the end, "Breathe again" as it starts), focus goes to what took its place — the end's
  first button, Pause — never to the page; so does focus on the session bar's cross, which a
  breathing's end takes away (review 2026-12-17): the planner's four programmes — the 4×4 run
  (a 10-min warm-up, 4 × 4:00 effort / 3:00 easy jog), HIIT 20/10 (2 blocks × 8 rounds, the
  five moves in turn, 5:00 between blocks), the strength circuit (3 rounds of the six
  exercises: a set ends on "Set done", its clock counting up, then a 30 s transition) and
  Breathing 4/6 (6 cycles) — on MatMind's countdown ring (Rehearse's anatomy: a `StatRing`,
  `.k-countdown` digits capped at 88 px beside the programmes), coloured by segment
  (`--om-seg-color`), with the
  segment, its cue (the HR zone when a max HR is set, the HIIT move, "Last time: 12 reps"
  from the last circuit logged) and the next step; the controls (previous, start again, play /
  pause — the view's one filled button, outlined during a set —, next, sound; at the end "Log to my
  week" stands where Play was, "Breathe again" after the breathing, with previous, start again and
  sound under it). **In a session the board is read from a distance** (2026-12-29): the ring takes
  the room there is (`sessionRing`: at most 340 px, the page less its margins, less 31.25 rem for
  the words and the controls, never under 280), the digits follow the ring (31 % of it, whatever
  the text size), the step's name is display type on one line down to a 320 px phone, whatever the
  text size, its cue and the next step body text (the page's own size on a phone under 700 px
  tall). The controls never move from a step to the next: the round's line, the
  cue's lines (two, three for a HIIT move) and the next step's keep their room when they are empty.
  On the run and the HIIT each step has a ring of its own (keyed, `@starting-style`), which enters
  full and only empties; the breathing's follows the breath and the circuit's counts its sets, one
  ring all along. "Paused" stands in the ring, under digits that do not move. Then, but while it
  runs, the programmes (an APG radio group: one tab stop, the arrows pick, Alt / Ctrl / Meta +
  an arrow left to the browser; the same programme again changes nothing, running too — no
  "pause first" for it) and their settings (steppers, two by two while a phone is wide enough
  for it, `aria-disabled` at a bound, per
  device: `matmind.offmat-timer`; locked while a session is under way — paused too, so no
  change rebuilds it silently: "Start again" first), with "This week's dose" (the lighter or
  the taper version) and Apply. During a circuit, "Set done" stays in the page through each
  transition (`aria-disabled` there), and at the end focus moves on to "Log to my week". A session
  card's "Start timer" prepares its programme at the week's dose, for that session (a session
  under way is never replaced behind your back: see the links above). The engine
  (`timerEngine.ts`) is pure and counts wall time, so a throttled tick never slows the clock and a
  page that slept catches up segment by segment; ONE session for the app (`timerStore.ts`,
  `useSyncExternalStore`), ticked every 250 ms by a runner mounted whatever view shows; on the
  Week view a mini bar shows it (programme · segment · clock, play / pause, a tap opens it). Cues:
  the 3-2-1 pips and the next segment's tone scheduled on the audio clock when a timed segment
  starts (`pwa/audio.ts`; never played twice, and a step's tone rings in full — the tick that
  notices its step releases the schedule, never cancels a sounding tone, once the AUDIO clock has
  reached that tone: a clock that froze while the page was hidden lags the wall clock, so that
  schedule is cancelled and the landing cue plays at once, never left to sound late out of reach
  of a pause or a reset (review of section 5), and a schedule a suspended context never took
  covers nothing, and a cue that waited for a context stuck waking up never sounds much too late —
  a "now" cue more than 3 s late is dropped (no burst of every step an interruption queued; a slow
  wake-up, Bluetooth, still sounds), a schedule keeps its wall-clock aim, and a tone whose start
  had passed when placed is left out and never counts as begun, so its boundary cues itself
  (review s7); a cancel (a pause,
  a skip, a step back, a reset) silences only the tones not started yet; a tap that moves the
  session, a step back included, cues where it lands; a catch-up plays the landing segment's tone
  only; a skip before Start stays ready, so Start cues where it begins; the timer's own sound
  switch, `matmind.offmat-sound`), vibrations by segment (§8: `interval`, `recover`, `finish`,
  under the Settings switch), and the screen kept on while it runs (`useWakeLock`). Leaving Off
  the mat PAUSES it — nothing elsewhere shows the clock — with a toast "Timer paused · Back to
  timer" (the pause waits a task: StrictMode's remount is not a leave). **A run is not lost to a
  tap or a reload** (`timerRun.ts`, 2026-12-29). "Start again" and another programme, over a run
  under way or one ended and not logged, act at once and say so ("4×4 run cleared." with Undo, 8 s:
  the run is back, paused where it was, with its own programme's settings; the other programmes
  keep theirs). A notice waits while the phone is locked, so a whole session may have been done by
  the time Undo is pressed: that one is offered back in turn. The run is kept on the device
  (`matmind.offmat-run`: its
  programme, settings, step, times, the session it is for and when it started) at each step and
  pause and, while it runs, as the page hides, so a reload, or Android closing the app, finds it
  paused at that second; the time away is never counted. A tab that only shows it, paused, writes
  nothing as it hides: it would undo what another tab did with it. Not past 6 h, nor once it is
  logged (even taken a step back since: it would be logged twice), started over or left
  at its end. Every notice on the Timer view comes in at the top of the page, in a session or not:
  the controls, Start among them, stand low (review 2026-12-30). At the end: the total time and **"Log to my week"** — it ticks
  the session a card started the run for, in that card's week (done on the day the run started
  when it is in that week, else on its planned day), else the first of its kind not done in the
  week the run started, on that day; with its default RPE and, for the HIIT, the rounds and blocks
  set. Only once that write has landed is the run "logged", the card opened and the Week view
  shown on it — the session's name under the view switch, its log under that, with the focus —, in
  the week it was filed in (a failure toasts and keeps the button) — unless
  the board holds another run by then (Play, "Start again": nothing else is marked) or the Timer
  view is gone (nobody is pulled back to the week); Play on the finished board is a new run to
  log. The circuit recalls "Last time" whichever way it was picked.
  **Progress view** (`/offmat/progress`; the planner's "Progrès", `shared/offmatStats.ts`): the
  last twelve weeks ("Last 12 weeks · W33 to W44"; a week is logged when anything is — an
  off-mat session's RPE only beside its tick, since an untick leaves the default RPE the tick
  filed: `weekHasData`, max review run 2). Before the first logged week, what will be
  tracked (the four measured indicators, "No data yet") and "Fill in this week" (the view's one
  filled button, back to the Week view). Then three stat tiles (weeks tracked, the share of the
  planned off-mat sessions done, the mean load in AU; proportional figures); two weekly bar
  charts — "Off-mat done" (% of the planned sessions) and "Training load" (RPE × minutes, club
  included, with the mean of the 4 weeks before as a 2 px line and a "!" over a week more than
  30 % above it; a legend for the three) — drawn by `charts.tsx` (x in % of the width, y in px
  of a fixed 180 px that includes the axis labels, no measuring: one series of thin 16 px bars
  in `--om-bar`, rounded at their data end; hairline grid; the current week's axis label in the
  text ink; the latest value written over its bar). Each chart is ONE focus stop: the arrows,
  Home and End move the selected week (its column in `--om-col`, >= 1.5:1 on the card; Alt /
  Ctrl / Meta + an arrow left to the browser) and a polite readout under it says that week
  ("Week 42 · 12 – 18 Oct: 4,345 AU · club rated 4/4 · mean before 2,890 · +50%"; a logged
  week with nothing planned — a competition's taper, eve, D-Day — "no session planned", never
  "no data"); a tap selects a week, the tap and not the touch: a finger that scrolls the page
  from a chart leaves the week where it was;
  the drawing is `aria-hidden`, so no value is gated by it. Then the indicators, in the
  planner's order — 4×4 pace (+5 to 8 % on the flat), both 4×4 runs (the last 4 weeks where
  both were planned), heart-rate recovery (a bigger drop), HIIT 20/10 (from 8 to 10 rounds),
  the strength circuit (start and latest best round per exercise, a pull variant on its own
  row), the afternoon weight (stable within ±0.5 kg) — each with its target, a verdict badge
  (Target reached / Improving / Keep an eye on it / Starting point / No data yet), the change
  since the start or the weeks to go, and a sparkline; and every value in a table (a
  `<details>` whose summary is the kit's fold head, chevron included; one row per logged week,
  tabular figures).
  **Compete view** (`/offmat/compete`; the planner's "Compét", `shared/offmatComp.ts`; "Always
  ready"): with no current competition, the form — a name (optional, 80 characters), a date (from
  a week ago: an earlier new date is refused, an old competition keeps its own when edited), the
  event among seven radio cards (IBJJF gi, IBJJF no-gi, Open France Judo BJJ (gi), Jujitsu ne-waza
  (JJIF rules), and — added with the Rules section, appended to the registry — ADCC Open (no-gi),
  Grappling Industries gi and no-gi; one radio group: one tab stop, the arrows pick; the three
  new events add no weight rows and keep the gi-only items for IBJJF gi — Grappling Industries
  weighs a gi division without the gi, §3.4) — "Add the competition" writes its
  `comp:<ULID>` rows and "your off-mat work adapts" (once: a submit while it saves adds nothing;
  the form closes and says so only once the write has landed, a failed one keeps what was typed —
  Edit's Save alike). Then the competition Compete shows (`activeCompetition`: the one today's
  plan follows, else the earliest ahead, else the latest behind): its countdown ("D-14", the
  view's display moment; "Over" once past), event and date, **this week** (the phase under way in
  the research copy's own words, the gi diet line in a gi event's taper), the D-21 track (`charts.tsx`: four
  segments 7/7/7/2, the current one in `--om-bar`, today's marker) or "the adjustments start at
  D-21, on …"; Edit (the same form, the two-tap Delete at its end); for an IBJJF, ADCC Open or Grappling
  Industries event, "Rules for this event" ("ADCC Open rules (Europe)" for an ADCC Open; →
  `/rules/<federation>`, `COMP_TYPE_RULES` in
  `shared/rules/compTypes.ts`; not once it is over); once over, the review (a drafted text
  box) and "Archive and plan the next one" (drafts flushed first). Under it the checklist by phase
  (`<details>` under the kit's fold head, today's group open with "Now", "n/m" ticked, the
  gi-only items for a gi event;
  each box one `check.<id>` row, optimistic), then the game plan (four drafted lines: the entry,
  two target positions, the priority escape; "before D-15"; a fold, open until all four are
  written: "4/4 written"). The other current competitions
  (`currentCompetitions`) are listed with "Show", so two close together are a tap apart (the one
  shown starts afresh — keyed by its scope, no armed Delete or tick in flight carried over; one
  just added shows once the store brings it back, and if another device deletes it, the form comes
  back); "Add another competition". The card a tap puts at the top — Show, Add another, Edit,
  Cancel, Save — comes into view with the focus on its title (`revealCard`; one that is there
  whole does not move). Last, **"To look up"**: five folds on one card (kit
  `Disclosure`). "Your off-mat work until then" (the phase rows,
  today's highlighted, the gi diet line in the taper for a gi event; with a competition only), and
  always: the D-Day routine (open on its eve and its day) and
  "Breathing 4/6 on the timer" (the breathing programme, never over a session under way), the weight
  by federation — an afternoon-weight calculator (this screen only; the latest afternoon weigh-in
  by default and once cleared, "Last weight logged: week 44"), the gi weight (the profile's, a
  held draft; the rows follow it as it is typed), each class's margin and status (OK / Tight / Too
  tight / Class above / To fill in) with its advice, the "Don't cut weight" rule with its study,
  the weigh-in rules as checked on 23/10/2026, and the rhythm ("every 4 to 8 weeks", the last
  one N whole weeks ago — "less than a week ago" within six days —, the past competitions with
  their review). The research words (checklist, weigh-ins, advice, rule, rhythm) are
  `researchCopy.ts` tables held to the French original's numbers and link
  (tests/offmat-copy.test.ts).
  **Settings** (the header's gear, "Off-the-mat settings"; a lazy modal sheet, loaded on its
  first opening, that the platform Back closes): the four club sessions (each in a kit box: a
  Mon…Sun row and native start / end time pickers — only a complete time is written; a club session's end
  before its start crosses midnight), the big sparring session (no 4×4 on its eve), the max
  heart rate (a held draft, 100–250 bpm: the 4×4 zone on the Week view and the timer's cue)
  and the timer's sound (this device's, `matmind.offmat-sound`; vibrations follow Settings →
  Haptics). Every other input is one profile row (`offmat_entries`, synced), written at once
  (`useOptimisticValue`). The club sessions are the planner's own: Today's "Training day"
  keeps its days (§3 known limits).
- **Rules `/rules`** [owner request 2026-10-26: review and learn the IBJJF, ADCC and Grappling
  Industries rulesets; plan approved 2026-10-27] — a secondary route like Off the mat (the tab
  bar keeps its five slots). The ways in: the Library's "Competition rules" section, Today's
  Rules card (only when questions are due or a competition is near, §7 Today 2c), `g u`, Off
  the mat's "Rules for this event" and a technique's competition line (§7 Technique detail);
  each PUSHES, so Back returns where it came from. One keyed `RulesScreen` serves `/rules` (the hub) and
  `/rules/:view` (`ibjjf`, `adcc`, `grappling`, `compare`; anything else → `/rules`), stays
  mounted across them (push to the top, Back restores the scroll), one `<main>`, one h1, ONE
  live query (`useRulesData`: this device's `rule_review_log` rows and `offmat_entries` — the
  athlete profile and the competitions live there). Header Back: out of Rules from the hub, to
  the hub from a rulebook (`useSmartBack`). Content is the pure rules model (§2 Rules
  amendment) worded in `screens/rules/content/` (the federations' own terms; official quotes
  verbatim) — no AI, all of it in the precached chunk, so it works offline at a venue.
  **Hub:** "Can I…?" first (it is what one opens the rules for at a venue;
  `/rules?q=` opens it already asked, where the search sends a technique the rules name), with the
  division it answers for inside it: a line ("Blue · Adult · born 1993") and "Change", or, while
  none is set, a belt picked on the spot (`InlineSelect`, an adult, white first; kept by the page
  alone) and "Set your division" — one sheet for both (`historyKey`: belt, year of birth, "I enter masters"
  once 30 in the year; with none set yet, it opens on the belt picked here — review 2026-12-17),
  written to the synced profile scope
  (§3) in one transaction (masters only when the form offers it: a choice made for a later
  year's competition survives a Save made before — review s36); the belt alone is Settings' too
  (Training), and with no year of birth the line says so ("Brown · Adult · year of birth not
  set"): masters has other rules. Nothing typed, six techniques people ask about first
  and the whole list folded ("All 24 techniques"): a tap asks it and moves focus to the answer,
  which comes into view above the keyboard, a federation a row with the cases that change its verdict under it. Then the drill card (its Start
  asks at once, below); the next competition (an active Off the mat competition of a covered
  type, today to 21 days out — its year counts for the divisions, its attire is the default), with
  "Drill this ruleset" and "Your plan for it" (→ `/offmat/compete`, the way back from "Rules for
  this event"); the hard calls; the rulebooks.
  "Can I…?" reads (a technique by name or by the words people use — typing the start of a name or
  keyword, one word starting a keyword's word, or a query holding one as whole words, plural or
  not ("are heel hooks legal"), a name typed whole first ("Toe hold" before "Toe hold pushing the
  foot outward"); "headlock", "single leg x", "half nelson" or "scissor sweep" name
  nothing — → each
  federation's verdict for your division — with the graded cases that change it, the
  federation page's own (IBJJF knee reaping: past the midline a penalty, past the body limit —
  where the saddle usually puts the foot — a DQ) — in the attire picked, `matmind.rules-attire`,
  which
  stores nothing when the pick is the attire the screen follows anyway, so picking it again
  goes back to following the competition; ADCC in gi reads "No-gi only", a chart that doesn't
  list it reads "Not in its chart"); the three rulebooks and "Compare the
  three"; "Checked on 27/10/2026 — the event's own rules win". **A rulebook** `/rules/<org>`:
  the document and its check date, then For you (each of your buckets — merged when gi and
  no-gi agree —, its match length, what is not allowed with the consequence and the graded
  cases, the unclear ones, the points hook, how a match is decided), Scoring, Legal (your
  division, or every division as the chart), Penalties (the ladder, or ADCC's minus points; the
  fouls) and Match (lengths, decisions; ADCC: professionals, Trials and the World Championship
  as cited prose; the lengths are a table that says what it counts, "Match length, in
  minutes"). A jump row, chips that fade at the screen's edges on a ground that sticks to its
  top, scrolls within the page, each section landing clear of it, and writes no history. **ADCC is the
  European Opens** (amended 2026-10-27 — the owner competes in France): the levels, illegal
  techniques and clocks come from adcombat.com's "ADCC Rules for Beginners & Intermediate" (the
  page European Opens link to; it blocks automated reads, so the owner's pasted copy is kept with
  the facts sheets), scoring and penalties from the Rules and Regulations. Two levels for an
  amateur: beginners (white belts) and advanced / intermediate (blue to black); masters keep their
  level's rules ("Masters Beginner categories will use (BEGINNERS rules)") and their level's clock
  — advanced and intermediate 6 minutes (3 + 3), adult beginners 5 (2:30 + 2:30) — except a
  masters beginner's, which reads both ways (the clock's "ADVANCED, INTERMEDIATE & MASTERS" 6, or
  the beginners' rules' 5), so `matchClockFor` gives none — For you, Match and Compare say so —
  and no clock question is asked. What the page doesn't list is allowed — reaping, jumping guard,
  the scissor takedown —; "No any foot locks that twist the knee" leaves a turning ankle lock and
  an outward toe hold unclear (never quizzed) — and, above beginners, a toe hold and a twister,
  which the page bans by name for beginners only while "foot locks that twist the knee" and "No
  neck cranks" may reach them higher: an official row may leave a level unclear (it is never
  asked; an unverified row is unclear throughout). Two technique classes exist for it: crossface
  holds and chokes (banned for all but adult professionals) and any crucifix (banned at every
  level, read literally — the explainer says to ask the referee); "Can I…?" finds them, but a card
  whose name mentions either gets no competition line at all (a crossface or a crucifix is mostly
  the control a move starts from — "Kimura from crossface", "Crucifix wrist lock" —, so the name
  can't tell the banned control from the legal finish; a crank from it names IBJJF's spinal-lock
  row too; and the line names no rule). The page opens with a note: these are the European Opens
  rules — the app reads what the page doesn't list as allowed; scoring and penalties come from the
  Rules and Regulations (the page covers neither) — and what Opens in the Americas do differently
  (their modification, pp. 9–14, cited: heel hooks, knee-twisting foot locks and can openers legal
  for adults; no heel hooks for masters beginners and intermediates; scissor takedowns for
  advanced adults only; no jumping to closed guard for masters) — read your event's page; then the
  levels by belt, cited from the Rules and Regulations (p. 15: the European page names levels,
  never belts — your event's page decides); under Legal, "Also banned at European Opens" lists
  what no technique row holds (rolling forward with someone on your back, spiking their head from
  there, holding the T-shirt or shorts, the nose or mouth, the beginners' "opposite RNC applying
  pressure on the neck" and banana split); Match gives each clock with its final (beginners 6
  minutes, advanced and intermediate 8, a masters beginner's 6 or 8 — a line of its own, citing
  both clocks; only minus points count in a final's first half) and the absolute (10, its final
  20). A legal answer reads "Legal", never "no foul" (every federation): ADCC's jumping guard is
  legal, yet costs a point once points count. Adult professionals (they register as such) are
  cited prose, with Trials and the World Championship; masters professionals use the advanced /
  intermediate rules. The European page is undated: its registry entry has no publication date
  (`published: null`).
  Every block names its source and links the official document (`rel="noopener"`), the link's
  sign beside its title's last word however the title wraps. Verdicts
  are kit badges, a word and a glyph (never colour alone): positive legal, warning penalty,
  danger DQ / illegal, info reset, neutral unclear, each level with its federation's name. **Compare** `/rules/compare`: one block
  per row (points, the body triangle, chaining, advantages, minus points, overtime, decision
  order, your match length, seven techniques for you), the three federations stacked under it,
  "differs" in words; "Only the differences" hides the rows where the federations that have
  the division agree (ADCC's "No-gi only" in a gi view is shown, never compared; its match
  length too).
  **A hard call explained** `/rules/topic/<id>` — the eight topics with an explainer (knee
  reaping, the leg-lock ladder, back control, points and the 3-second rule, advantages, guard
  pulling, stalling and passivity, how an ADCC match runs), listed on the hub with "n of N
  answered". Every page has one shape, built for learning (`content/explainers.ts`): the
  sentence to remember, why the rule exists (explanation, not rule), the rule step by step per
  federation (named once: `ruleTitle`) with the official wording quoted under it (reaping: IBJJF's definition verbatim,
  then how far the foot goes decides the sanction), the leg tangles read against the test
  (reaping: ashi garami, single leg X, outside ashi, the saddle family, 50/50, cross ashi —
  "commonly read as" for an explainer's reading, "unclear" where nothing settles it, and what
  makes it become a reap — or, for the saddle family, what makes it the DQ it usually is — with
  its IBJJF consequence for your division in the attire picked, named: "IBJJF (gi): Penalty"), what applies to your
  division (computed from the charts; a card, as the hub's answer), the common mistakes, what it means for your game, then
  **Check yourself**: up to six of the topic's questions for your division (graded situations
  first), one at a time ("Question 2 of 6", polite live), each answer recorded like the drill's
  (`recordRuleAnswer`) — reading, then retrieval at once, then spacing in the drill. No "Learn
  more" there (every question is the page's own), and each topic's page is keyed by its topic:
  "Next hard call" asks the next topic's questions from the first (review s36). At the end the
  score takes the last question's place, and the focus. **The question card** (`QuestionCard`,
  shared with the drill): the context line ("IBJJF · Blue and purple belt"), the situation, the
  options; one tap commits (graded with the one-tap grades: right 4, wrong 1), then right or
  not, the right answer marked, why, the rule's source and "Learn more"; an "explain it" card is
  free recall — reveal the key points, grade yourself 0–5 on the GradeRow. In the drill (`docked`)
  the verdict and Next, filled there, or the grades, stand in a `Dock`: in view however long the
  explanation. The wording of every
  question lives in `content/questions.ts`; its answer never does (computed, §2).
  **The drill** `/rules/drill` — the Rules section's own spaced retrieval, never the Review
  tab's queue (the weekly theme stays its only review, owner decision 2026-10-08): the hub's
  drill card ("n questions due · k new"; "Start · 5 questions", the hub's one filled button)
  asks its first question at once, on all three federations — what the hub and Today count —;
  `?start=1` (`rulesDrillPath`) says so in the address, followed ONCE per history entry, before the
  paint, and then dropped from that entry in place (`drillStartUrl.ts`, `dropDrillStart`: the
  router state is kept, so its key and the scroll it keys survive), so Back onto it — after
  leaving Rules for a question's technique, say — finds the drill's choices, never a fresh
  session started by itself (review 2026-12-17); the summary's "Back to the drill" stops on the
  choices too. "Choose what to drill" opens them;
  the next competition's card adds "Drill this ruleset" (`?focus=<org>&start=1`). Focus chips (all three, or one
  federation; the choice is the address's `?focus=`, replaced, never stacked) and new questions
  per session (0 / 5 / 10, `matmind.rules-new`, default 5). The session is held by RulesScreen,
  which stays mounted across `/rules/*`, and belongs to the history entry it started on
  (`location.key`): "Learn more" or a miss's page, then Back, find the session — the question on
  screen still answered, recorded once — or the summary and its misses where they were (review
  s36, s3); any fresh opening of the drill (the hub's Start, Today's card, "Drill this ruleset")
  is another entry and starts afresh. Focus moves only on Start, Next and Finish, never when a
  step is found again, so Back keeps the restored scroll. A session (`planDrill` →
  `planSession`, §2) = the due questions, longest overdue first, then those whose rule changed
  (answered only at an older rev: asked whatever the new-question setting, counted with the due
  ones), then the new ones — each federation's next in curriculum order, alternating, before
  the limit — capped at 20, planned
  and FROZEN when it starts. One question at a time ("Question 2 of 9", the card above), each
  answer recorded at once at the question's current rev (`recordRuleAnswer`); keys 1–4 pick an
  option and Enter goes on once answered (the shortcut sheet's "screen" row; a GradeRow keeps
  its own digits on "explain it" cards, where Enter goes on once graded) — Enter from the page,
  the prompt or the card's own options, never from a link or another control (a focused source
  link opens); no key acts under an open modal dialog, in a field, on a repeat, mid-composition
  or once something else handled it (review s36). Each new question takes focus on its prompt
  (an h2; the summary's title likewise), and the verdict is said in a polite live region that
  is there before the answer; "Can I…?"'s "no technique" line is one too. The summary: "7 of 9 right", the misses with the page
  that teaches each, "each question comes back when it is due". A changed rule says so ("A rule
  changed: 1 question asks again", §3 `item_rev`). Rule answers count in no Today count, tab
  badge or "weeks on track" (§7 Today).

Onboarding (no session): the password → `/api/auth/login` (on a first run or a reset, the
access token → `/api/auth/setup`) → the sign-in's sync (§5 "401": a device holding data resumes,
an empty one bootstraps; a failed download offers Try again) → Today, or after a re-login the
screen the hidden shell kept.

**Phase 3 acceptance** (learning loop — `docs/learning-loop-spec.md` §7, plan §7; P3-T7):

- [x] `npm run lint`, `npm run check`, `npm test` and `npm run smoke` (31 steps; the Review step
      drives the new card: one exact "Reveal" → the "Grade 0 to 5" group → "4Good→ n d") green.
- [x] Write semantics: every grade goes through `repo.recordReview` and `advances` is decided
      only by `canAdvanceSrs` inside it; SM-2 (`shared/sm2.ts`) and the legacy Rehearse prompts
      are unchanged (golden + verbatim parity tests); the frozen-session invariant holds; the
      technique name is never in the Review front's DOM.
- [x] Learning loop in chromium (390×844 touch, and 1280 px): Today's drill card → "Focus on
      graph" (`/graph?nav=tonight#<id>`: Tonight tab open, the technique selected) → a flow
      rehearsal (tour) of that technique, its graded step writing a `review_log` row that
      advanced `srs_state` → Rehearse (timer, one `rehearsal_log` row) → "Grade what you
      recalled" → the Steps self-test, whose same-day grade previewed "logged only" and was
      logged with `advances = 0` (srs untouched) → at 1280 px a digit grades the self-test
      inside the graph's side panel without reaching the graph's keys → a Review `?ids=`
      session (front without the name, back with the previews, summary) → the outbox drains
      and the second device pulls the other's grade → with the page clock moved to 08:00 the
      next morning, Today's ring equals the due count computed from `srs_state` with "0
      reviewed today", `/review` queues exactly that many, the drilled card has left the due
      queue and its GradeRow preview reads from the new interval. Every write was read back
      from IndexedDB (no app hook). Screenshots: `docs/screenshots/learning-loop-*.png` (Today
      hero dark + light, Review front, Review back with the GradeRow previews, session
      summary, Rehearse countdown, the self-test grade row).
- [ ] On device (installed Android PWA): the same loop across a real night — Today's drill →
      "Focus on graph" → rehearse → "Grade what you recalled" → next-morning Review reflects
      `review_log`; the weekly target stepper; reduced motion; the tab badge at midnight.
- [x] Owner decision: trigger-less cards — decided 2026-09-28, options (a) and (c): 16
      reference pages leave the deck, 20 cards get drafted triggers, and a card still without
      one is asked by name ("Key points of <name>?"). See "Owner decision (2026-09-28):
      trigger-less cards" in the Review bullet.
- [x] Owner decision: `?test=1` after the grade — decided 2026-10-09: a recorded grade drops
      the param in place (a replace that keeps the history state). See "A recorded grade drops
      the param" in the Technique detail bullet.

## 8. Design system [F4 defines, everyone consumes]

- **The look: "Lines & Stations"** (v3, owner decision 2026-12-16: the metro map, picked from three
  looks on real screens; it replaces "Slate & Signal"). A position is a station, a technique a
  stop on a coloured line, "leads to" is the line running on, and progress is drawn with the
  same two marks, a line and a stop. Five rules every screen follows:
  1. **One colour, one meaning.** The accent (crimson) = _needs you now_: a due card, a due
     count, the next step of a route. A `--cat-*` hue = the kind of move, and it is DRAWN (a
     line, a stop, a bullet, a ring), never the colour of words. Amber = a condition ("When",
     "If he posts") or a warning. Green = it went well, or was added. Red = failed, or will be
     destroyed. Enamel blue = your own progress, and the sign of the week. Actions, links,
     selection and the tab bar are ink.
  2. **How full a shape is = how well you know it** (`--level-0…3`: 0 / 34 / 62 / 100 %, for new /
     learning / reviewing / mastered). Never a hue, so it reads in greyscale; due is the accent
     on top of it.
  3. **One filled button per screen body** (`.k-btn--primary`, solid ink; a screen's own one is
     marked `data-primary`). The tab bar's capture stop is the shell's, and the one exception.
  4. **Space and surface steps separate things, not boxes.** A card has no border. A hairline is
     kept for a list's separators and for a bar over scrolling content.
  5. **One component per idea** (Kit, below): a trigger is always the kit `Situation`, a cue the
     `Cue`, progress the `ProgressTrack`, "more" the `Disclosure`, a notice the `Callout`.
- `tokens.css` v3: every colour token is defined once, in OKLCH, via `light-dark()`.
  **Surfaces** are lightness steps `--bg/--surface/--elevated/--overlay` (hue 250 light, 264
  dark): light is a grey page under white cards, each step up from a card a touch DARKER (a
  nested card, a field, a track stays delineated without a shadow); dark climbs. Two tokens say
  where a thing stands, so a part never asks which screen it is on: `--ground` is the surface
  under it, and `--raise` one step up, the fill of a row's press and hover, a chip, a quiet
  button, an icon button. A card, a sheet, a dock and the sign each redefine both for what they
  hold. A box a screen draws itself (a note, a question, a session) is a `.k-box`: `--box` is its
  paint, one step up unless the screen tints it, and whatever stands on it stands one step above
  that (`--step` mixed in), so a button never takes its box's own colour (the `Callout` is one). The a11y run proves
  it on every state (Accessibility, below). `--card` / `--card-raise` are what a card is painted with there; `--pop` / `--pop-raise`
  what floats over the map; `--map` the map's paper. **Text** has three tiers, `--text-1/2/3`,
  each ≥ 4.5:1 on all four steps in both themes; `--on-ink` is the text on an ink fill (the
  primary button, a selected chip). **Accent**: `--accent` (a fill) / `--accent-vivid` /
  `--accent-text` (words, ≥ 4.5:1) / `--on-accent` / `--accent-tint`. **The sign**: `--plate`,
  `--on-plate`, `--on-plate-2`; **progress**: `--track-done`, `--track-rest`. **Semantic**:
  `--positive/--warning/--danger/--info`. **Marks**: `--m-new/learning/reviewing/mastered/due`
  are what a stop is drawn in: ink (`--text-3` for a new one), and the accent family for due, at
  ≥ 3:1 on every step.
  **Lines**: the Okabe-Ito categories `--cat-sweep/pass/submission/transition/escape/takedown/
other/position` and `--on-cat`, the glyph on one; the rehearse phases
  `--phase-cyan/green/red/yellow`; and Off the mat's (§7): the belt `--belt-body/body-deep/
stitch/bar/tape/tape-edge/slot/slot-off/hatch/ink/edge` (the same in both themes: it is a belt,
  not a surface). One `[data-belt='…']` rule for each of the five sets its cloth and what else it
  changes: dark lettering and stitching on white; a red bar and stronger slots on black; the line
  around the belt for the two a card would swallow, white in light and black in dark. The strip's
  club block `--om-club-fill` and the session cards' kind tab
  `--om-tab-fill` (the bar in light, lifted in dark, where the bar would vanish into the card;
  the tab's hairline there, `--om-tab-edge`),
  and the timer ring's `--om-seg-color` (set per segment); belt.css and offmat.css hold no raw
  colour, and the pairs keep their ratios in both themes, for every belt — text ≥ 4.5:1, the
  stripes and slots on the bar ≥ 3:1, the bar on the belt and the fills on their card ≥ 1.5:1 —
  and Progress's data hue `--om-bar`
  (≥ 3:1 on the card), the picked week's column `--om-col` (≥ 1.5:1) and `--on-warning` (a mark
  on the warning amber, ≥ 3:1) too (tests/offmat-design.test.ts).
  Three-way theme: `:root[data-theme="dark|light"]` set by an inline script in `index.html`
  before first paint, `src/app/ui/theme.ts` store (`matmind.theme`, System/Dark/Light in
  Settings, theme-color meta refresh). rem type scale
  `--fs-caption…--fs-numeral` + `--fs-countdown`, spacing `--sp-1..12`, radius `--r-xs..lg`,
  motion `--dur-instant/fast/base/slow/sheet` + `--ease-out/decel/accel/sheet`, `--z-*`.
  Reduced motion zeroes the `--dur-*` tokens (no blanket animation override; the spinner keeps
  rotating). **Shadows only under floating things, and only in light**
  (plan §3.1): the sheet, toasts and the map's floating overlays; `--shadow-color`'s
  dark branch is `transparent`, so `--shadow-float` and every drop shadow vanish in dark, where
  the lightness step carries the elevation. In-flow controls cast none: the
  selected segmented option (and the graph drawer's tab) reads by its lightness step and a
  `--border` hairline, and the toggle knob and the Reveal CTA have no shadow; the capture stop
  sits inside the tab bar, so it needs none either
  (tests/f4-design.test.ts scans every `box-shadow` under src).
  **A move's colour is set by name**: `[data-tone="sweep"]` gives `--tone` its hue (tokens.css,
  once for the whole app), `src/app/ui/category.ts` maps a type to its name (`categoryTone`), its
  glyph (`categoryGlyph`) and its word (`categoryLabel`, "Sweep"), and anything drawn in it reads
  `--tone` (the map's nodes: `--hue`, per node at run time). No rule under src may use a `--cat-*`
  token, `--tone`, `--hue` or the fill accents as a text colour, and no rule outside tokens.css
  sets `--tone`.
  **Hover** (plan §1.4 / §6 Phase 4, pointer devices only): every `:hover` rule under src sits
  in `@media (hover: hover)`, because a tap on a phone would leave it stuck, and its transition
  rides `--dur-fast` / `--dur-base`, so both reduced-motion switches zero it. A surface steps up
  to `--raise` (or one step past it when it already stands there), as its press does; the primary
  button and the capture stop are solid ink with no step left to climb, so they keep their fill
  and gain a halo of it; inputs take `--border-strong`; links (the kit `TextLink`, a stop of the
  Flow line, Today's) underline in their own ink. The one unguarded form is the graph's
  hover-or-focus reveal written as a pair,
  `X:hover, X:focus-within` (the decluttered Map names and technique labels), where the state a
  tap leaves is the point. tests/f4-design.test.ts scans every stylesheet under src and pins
  that exception to graph.css.
  **Press** (2026-12-29, every pointer): the browser's own tap highlight is off, so what can be
  tapped answers under the finger by itself, before what it does lands. A button gives
  (`scale(.97)`, a chip `.94`, an icon button `.9`); a row, a tab, a fold and a select step up to
  `--raise`; a link underlines or takes `--text-1`; the toggle's knob shrinks where it stands. A
  control placed by a `transform` of its own keeps it: the map's back button repeats its
  `translateX(-50%)`, and a wedge, placed by an inline one, changes colour only.
  tests/press-states.test.ts scans every stylesheet: each `cursor: pointer` and each styled link
  has an `:active` rule, or its reason in the test's list.
  **Category colour-blind check** (plan §3.1 "simulate deuteranopia/protanopia"): Okabe-Ito is
  safe because its hues also differ in LIGHTNESS, so the seven hued `--cat-*` are spread in L per
  theme, keeping its order: sky blue light, blue and vermillion darker ("other" is Okabe-Ito
  yellow, the lightest in dark; on white it cannot reach 3:1, so light draws it as a brown line,
  the darkest). A hue is never text, so it needs 3:1 and not 4.5:1, which gives light back the
  lightness room dichromats rely on. tests/f4-design.test.ts simulates
  protan and deutan vision (Machado 2009, severity 1) and measures OKLab ΔE×100 between every
  pair: ≥ 12 normal / 8 protan / 8 deutan in BOTH themes (the rehearse floors);
  every category carries its glyph (`TYPE_GLYPHS`) as the second channel. Each hue is ≥ 3:1 on
  the map, the page and a card, and its glyph ≥ 3:1 on it. Two neighbours are kept off the
  meanings of rule 1: the pass orange never doubles as `--warning` (≥ 12 ΔE for normal, protan
  and deutan vision), nor the submission vermillion as due (≥ 10 normal, 7 protan / deutan). One
  name per token: the v1 names (`--text`, `--muted`, `--space-N`, `--type-*`, `--srs-*`, …) were
  retired in Phase 4 (P4-T8, plan §6), and tests/f4-design.test.ts
  fails, by name, on any `var(--x)` under src that tokens.css does not declare.
  **Text size** (Settings, S / M / L / XL): `--text-scale` (1; 0.9 / 1.125 / 1.25 under
  `<html data-text-size="sm|lg|xl">`, no attribute for M) multiplies the root font size,
  `html { font-size: calc(1rem * var(--text-scale)) }`, so every rem type size scales with it
  (chrome type is rem only — `tests/f4-design.test.ts` fails on a literal px `font-size`; the
  exemptions are the graph's flow-space canvas text `.n-*` / `.e-*`, which scales with the map's
  zoom and is counter-scaled at Map tier, Rehearse's countdown clamp
  `min(var(--fs-countdown), 96px)`, the 11 px / 10 px fit of the GradeRow's label and interval
  under a 356 / 328 px row and their 13 px / 12 px cap (`min(var(--fs-caption), …)`) under a
  452 px one, and
  StatRing's computed label; changing counts — the graph's due and filter badges included —
  use tabular figures)
  while spacing, radii and tap targets (px) do not, and a larger browser default is multiplied,
  never overridden. A list of names (`.k-list--wrap`: the Library's, a position's techniques, the
  search's answers, the Inbox's notes, Today's fading rows, the Rehearse picker, the attach sheet)
  wraps a row's name AND its second line (a trigger, a count) at every text size, never an
  ellipsis: a name is how you recognise the thing. Two stop at two lines, where one tap shows the
  rest: a technique's "When" in the Library and a note's own words in the Inbox. In the
  virtualised lists a row not rendered yet is sized at the one-line
  `--row-h` until it first renders (`contain-intrinsic-size: auto`), so the
  scrollbar settles as wrapped rows come into view. `screens/settings/textSizeStore.ts` owns `matmind.text-size`; the
  `index.html` inline script applies it before first paint (like the theme) and
  `initTextSize()` in `main.tsx` keeps it in step across tabs.
- Type: **Inter 4 variable (wght + opsz), self-hosted latin subset** — `src/app/ui/fonts.css`
  (imported by `main.tsx` before `tokens.css`) declares `'Inter Variable'` (`font-display:
swap`, fontsource's latin `unicode-range`) and a metrics-matched `'Inter Fallback'`
  (`local(Arial)`/`local(Roboto)` with `size-adjust` 107.34 % + ascent/descent/line-gap
  overrides computed from the font tables) so the cold-paint swap does not reflow.
  `--font-sans` = `'Inter Variable', 'Inter Fallback', system-ui, …`; `index.html` preloads
  the woff2 and the service worker precaches it (§11).
  **Titles are signs**: the one weight above 600 is `--fw-sign` (700), tight (`--ls-sign`), used
  through the token by titles and big numbers only. Everything else is 400 / 500 / 600 and a text
  tier. tests/f4-design.test.ts holds the closed list of classes that may wear it, and fails on
  any other `font-weight` above 600 (or `bold`/`bolder`, a weight in the `font` shorthand, an
  inline `fontWeight`) in any stylesheet under src; tokens.css pins `b, strong` to 600 (the UA's
  `bolder` would give 700, or 900 inside a 600 run). Section titles are the kit `SectionLabel`
  (label size / 600 / `--text-2`, sentence case: "Your techniques", never capitals), hand-built
  heads included: the group titles of the map's lists
  and their Tonight headline, and the notes' `### subhead` (`as` h2/h3 by `subheadLevel`) and
  `**Label:**` lines (a `div`; a condition label wears the amber chip instead); a screen's
  class on it sets margins only.
  **The notes are a line too** (card steps amendment, §7 Steps): the card's steps are numbered
  stops on a line in the card's own colour (`data-tone` on `.t-notes`): the number in ink on the
  ground, ringed by `--tone`, ≥ 3:1 per tone in both themes, the line running on through the
  forks; a branch condition is `--warning` on its 14 % tint (amber in the notes means a condition
  and nothing else), an "Otherwise" `--text-2` one step up; details `--text-2`, counts and arrows
  `--text-3`. Tabular figures (`.num`/`.k-num`) wherever a number changes in place or stands in
  a column: the `SessionBar`'s count, the Library's live section counts, the Inbox's
  "Apply N changes". Never on a line of words (a page's subtitle, a score, the interval under a
  grade): they widen the hyphen and the brackets too, so "First-person" read "First - person"
  (2026-12-29); `cv11` + `ss01` only on the display cuts (`.k-numeral`, `.k-countdown`). The
  apostrophe is the curly one in every text the app shows (`tests/copy-lint.test.ts` reads them
  all; one of the rules' pinned words keeps its own).
  **One moment per screen**: the `PageHeader` title is the display tier (28/32, a sign); the
  tiers above it (`--fs-sign` 32/36 and up) belong to the screen's own moment — the week's theme
  on Today, Review's question, the session summary's ring, Rehearse's next phase before the clock
  starts and then its lead-in digit / clock (paused, its "Paused" overlay stands over the stage
  dimmed to 0.3), Off the mat's timer and countdown, and the stand-alone crash and onboarding
  pages. tests/f4-design.test.ts
  pins that set of classes; the Today, Review and Rehearse screen tests count one
  outermost moment per rendered screen (`tests/helpers/displayTier.ts`).
- **A session** (a Review card, a rehearsal, a Rules drill, Off the mat's timer): the kit
  `SessionBar` heads it (a visible way out, the line of its steps, the count — or, with no cards to
  count, its title; a `note` under the line says what the session is, "Single Leg X · review
  ahead"), the kit `Dock` holds its action under the
  thumb, and `useSessionMode` writes `<html data-session>` (ref-counted, like the sheet's
  `data-sheet-modal`: two sessions overlapping for a frame neither leave it behind nor drop it
  early). Under 840 px that sets `--tabbar-h` to 0 and slides the tab bar out, so every rule
  that clears the bar gives the space back by itself, and a toast comes in under the session's
  head instead of over the next tap. The rail (≥ 840 px) stays: it takes no height.
  **Writing** holds the same attribute (`useWritingMode`, Capture): while the on-screen keyboard
  is up, the tab bar gives its row to the text. It follows the keyboard — the page cut by more
  than `KEYBOARD_PX` = 120 px with a field in hand, whole again when it closes — and never the
  focus: by the focus the bar came back the moment a finger pressed Save, the dock rose, and the
  tap landed on a tab. Hidden (a sign-in over the app keeps the screens in a hidden `Activity`),
  it forgets the keyboard, so the screen comes back with the bar (review 2026-12-17).
- **Focus** shows everywhere (the ring, a field's blue border) and is never behind the tab bar
  nor a `Dock`: the page's `scroll-padding-bottom` keeps the bar's height clear when Tab scrolls
  to a control, and while a dock is mounted it holds the tallest dock's measured height too (on
  `<html>`'s own style, by `Dock`'s ResizeObserver, which lifts the toasts as well; WCAG 2.4.11,
  review 2026-12-17). The dock's own controls, always in view, keep the page where it is
  (`.k-dock * { scroll-margin-top: 100vh }`: an area bigger than the view is left alone).
- Motion presets: `src/app/ui/motion.ts` (`springs` uiFast/ui/uiSlow/gesture/effects,
  `durations`, `easings`, `tween()`) is the only place a spring literal may be written
  (tests/motion.test.ts); its numbers mirror the `--dur-*`/`--ease-*` tokens. Reduced motion is
  a three-way preference: the OS setting plus the in-app toggle
  (`src/app/screens/settings/motionStore.ts`, `matmind.reduced-motion`,
  `<html data-reduced-motion>`) feed `<MotionConfig reducedMotion>` in `App.tsx` and the CSS
  duration overrides. Both are read LIVE (`useOsReducedMotion` subscribes to the media query;
  motion's own hook reads it once), so App.tsx passes an explicit `always`/`never`, and the
  graph's JS animations read `useReducedMotionActive()`. The system font stack, the single undifferentiated accent and the legacy
  continuity hexes of v1 were retired on 2026-09-15 by owner decision.
- Constants in shared/constants.ts: `TECHNIQUE_TYPE_NAMES` (the ten types, in legend order) and
  `TYPE_GLYPHS` (a Lucide glyph per type). **No colour lives there**: a category is a `--cat-*`
  token, mastery is how full a shape is, and a concept's layer is its name in words on a neutral
  badge (it wore one of twelve colours before, which said nothing the word did not). Continuity
  with legacy `tools/build.py` hexes was retired by owner decision (2026-09-15).
  The React Flow graph is DOM + SVG, so it reads the tokens through CSS like every other screen;
  its per-frame / per-node runtime channels (`--zoom`, `--alpha`, `--hue`, `--ring`, `--dim`,
  `--lv`, `--fill-h`, `--g-line`, `--g-rim` and the rest) have their defaults in tokens.css ("Graph
  v2 runtime channels", not design tokens), where tests/graph-nodes.test.tsx holds the closed list. `src/app/ui/color.ts` resolves a token to sRGB for the consumers
  outside CSS (the theme-color meta) and backs the per-theme contrast tests with
  `contrastRatio()`. A-game is the star, beside the name or on its badge, never
  an amber.
  `SYNC_TABLES` map (§4) and `NO_REVISION_TABLES`; TRAINING_DAYS. (`FOCUS_AREAS` was retired
  with the weekly theme, owner decision 2026-10-08.)
- **SRS status precedence** (shared srs.ts [F1], port legacy `load_srs_status` semantics):
  `new` (reps=0) → `due` (reps>0 && next_review <= now) → `mastered` (interval > 21) →
  `reviewing` (interval >= 7) → `learning`. Note `new` BEATS `due`. Unit tests:
  {reps 5, interval 30, next_review yesterday} = due; {reps 0, next_review yesterday} = new.
  `srsStatus` says what a card NEEDS, so `due` hides how well it is known; `masteryLevel` says
  that (0–3, the same limits, whatever the date), and a mark is drawn from both: the level as its
  fill, due as its colour (`masteryMark`; a position's marks in `sortMarks` order, best known
  first, the due ones last). Display only: neither feeds back into scheduling.
- Kit (`src/app/ui/kit/`, one component per file): `Screen` (delegates its header to
  `PageHeader`; `back` and `eyebrow` props; `variant="wide"` lifts the 640 px column to 1120 px
  for the two-pane Library, `variant="columns"` to 1080 px from 1024 px, where Today stands in two
  columns, `variant="session"` is a running session's frame, whose own head and
  dock sit on the screen's edges;
  `headerClassName` / `bodyClassName` hook a screen's stylesheet; `pageTitle` is the page's name in
  the browser where its `title` is not, §7 Shell), `PageHeader` (the one back
  pattern: 48px chevron control on the left, `to` Link or `onBack`, the title as a sign (h1), an
  `eyebrow` line over it (a date, a parent) and a quiet subtitle under it, icon actions at the
  end, the search's magnifier always the last (`search={false}` where the page has a field of its
  own); with no room for the title's longest word beside them, the actions take a line of their
  own, so a title is never cut in a word; `variant="crumb"` for pages whose content carries the
  heading), `SearchField` (the one
  field a search is typed in: the glass, the words at the body size, a 44 px cross that empties it
  and keeps the keyboard up; `label` is its name, and its placeholder unless `placeholder` is
  given; `autoFocus` writes the `autofocus` attribute, which a dialog obeys when it opens
  (`useOpeningFocus`, below);
  `disabled` keeps its place while there is nothing to search, its placeholder saying why; a
  phone's Search key puts the keyboard away (`closesKeyboard`, `enterKey.ts`), unless the field's
  own `onKeyDown` walks a list of results; its
  `aria-controls` names the list of answers only while that list is on the page),
  `SheetHeader` (the one head for a THING, a technique or a position, on its page, in its sheet
  and in the map's panel: a quiet `path` line — its bullet, its position, its type — with the
  icon `tools` at its end, then the name on the full width, never sharing its line, then the
  `meta` facts, then its actions and its When / Cue as children; a `div`, never a `<header>`),
  `ActionBar` (what you can do with the thing named above it: up to four icons, each over its
  word, buttons or Links, in one row while four words fit side by side (17rem) and else two by
  two; a host's own bar in a shared view goes through `ActionBarSlot`),
  `IconButton` (48 px, the icon alone; its `label` is not optional and is its `title` too; only
  for a glyph everybody knows), `SessionBar` and `Dock` ("A session", above; `Dock` alone keeps a
  long page's one action in view, `plain` = without a ground of its own; a notice comes in above
  it, whatever height it takes), `Situation` (the one
  way a trigger is shown: the amber "When" tag, then the situation in ink; `size="sign"` is
  Review's question; a trigger typed with its own "When" does not say it twice), `Cue` (the one
  way a cue is shown: a quiet "Cue" tag, then your words; it shares the Situation's grid, so the
  two line up), `Callout` (something to read before you act: a tinted block with its icon, an
  optional title and actions; `tone` neutral / info / warning / danger / positive / question),
  `Disclosure` (more, when you ask for it: a 48 px head, a real button with `aria-expanded`; its
  block is not rendered while closed; `open` + `onToggle` when the screen decides),
  `HowItWorks` (what a tool does beyond its one line: a Disclosure with that name, a sentence a
  line), `Clip` (the start of a long text and a button for the rest, where the first lines say
  what a closed head could not; the cut is for the eye, a screen reader reads it all; `long` is
  the caller's, `isLongText`), `LinkCard` (the way to another place: its glyph on a plate, its
  name, the one fact that makes you go, "2 notes to file"; a real link; two stand side by side in
  `LinkCards`, a named `nav` that is not there while it holds none, and a `wide` one takes a row), `OfflineNote` (why a button that asks the server is off, the same
  words wherever one is, "Needs a connection.", then what still works), `ProgressTrack` (progress as a line with one stop per step
  and a "you are here"; above `TRACK_MAX_STOPS` = 22 only the line and the place are drawn, at
  the true fraction; a `progressbar` that says "9 of 17"), `Meter` (how well something holds, as a
  bar beside its number, which says it: the bar itself is silent), `Plate` (the station sign, white on
  enamel blue inside a white keyline, one per screen at most: the week's theme. It redefines the
  tokens its content reads, so a button or a track inside needs no variant; `label` names it when
  no heading inside does), `TitledCard` (a card that carries its own title, its region's name, with
  room for one thing at its end; rows inside run to its edges, `.k-titled__rows`), `TextLink` (a way
  on, in words: ink, 600, a 48 px target and a chevron; `quiet` drops the chevron, and `expanded`
  makes it the button that opens the rest of a text in place),
  `Card` (`padding` md/lg/none, `elevated`, `as` div/section/article; no border; a card on a card
  is elevated automatically), `Stack` (flex column/row, `gap` 1|2|3|4|6|8 → `--sp-N`,
  align/justify/wrap classes), `Badge` (neutral by default — counts never take the danger tint
  unless asked; variants accent, positive, warning, danger, info and `star` = A-game — a filled
  star and the words in ink on the ground itself, never an amber, which says a condition; sizes
  sm/md; `count` capped at 99+; `PriorityBadge` is THE priority notation — "A-game" with the star
  for 1, a neutral "B-game" for 2, nothing otherwise, the words being the accessible name),
  `Field` (label + control + hint/error, `htmlFor`;
  `hintId` gives the hint an id, `fieldHintId(controlId)`, for the control's `aria-describedby`;
  `action` stands at the end of the label's line),
  `TextLine` (one line of text that may be a whole sentence, a When, a cue: the box grows with
  it and takes no line break, so a phone never shows half of it; Enter closes a phone's keyboard,
  and on a computer the field keeps its focus: `closesKeyboard`, as in every one-line field),
  `PasswordField` (a masked input with a show / hide toggle and `autoComplete`, for §5's
  password forms; never disabled, §5), `Reveal` (hide-then-show: hidden content is aria-hidden + inert under a
  blur(14px) + contrast mask and a "Reveal" button; enters with opacity + blur(8px) → 0 over
  `--dur-base` decel, opacity only under reduced motion; a veil that had focus hands it to the
  uncovered content, `tabIndex -1` + `preventScroll`. Props: `revealed`, `onReveal`, `label`
  (the veil's text, default "Reveal"), `ariaLabel` (its accessible name when several veils
  share one label, "Reveal step 2"), `compact` (`.k-reveal--compact`, a 56 px floor instead of
  96 px, one self-test step per veil), `blur` (the mask strength, default 14) and `className`),
  `GradeRow` (THE 0–5 self-grade row — Review, the self-test and the graph's recall card; its
  behaviour is in §7 Review. Props: `onGrade`, `hint` (the per-grade interval preview, pass
  `previewGrade(srs, q, nowIso)`), `suggested` (ringed, the AI's grade), `disabled`,
  `autoFocus` (the GROUP, never a button), `ariaLabel` (default "Grade 0 to 5"), `keyboard`
  (digits 0–5; `false` under `screens/graph/**`) and `enter` (the rise-and-fade); its
  hook-free core is `GradeRowView`), `CountUp` (a numeral that counts up to `value` through
  a MotionValue — no re-render per frame — in `min(0.6, 0.12 + n · 0.03)` s on the decel curve,
  set at once under reduced motion; decorative, so the caller puts the count in an accessible
  name. Props: `value`, `durationS`, `className`), `MasteryGlyph` (THE mark of one card: a stop
  filled to its level, in the accent when due, "Mastery: <status>"; a due card passes its
  `level`, so the mark says both; `label` prints the word beside it, `pulse` rings a due one),
  `MasteryMarks` (a position's cards on one short line, a stop per card, at most `max`
  (`MARKS_MAX` = 12; 8 in the Library's rows): every due one while they fit, since they are
  counted in words beside it, and the others in their shares, so a long line keeps its picture;
  named "5 of 12 mastered, 2 due", all of them counted),
  `Button`
  (48px min target; `describedBy` → `aria-describedby`, the line that says more than the
  label, as on `Toggle`; `ariaDisabled` looks and reads disabled but keeps its focus and
  ignores a tap — for a button back in a moment, where `disabled` would drop focus to
  `<body>`; `loading`, its spinner turning, is the same: it ignores a tap, holds back a second
  Enter in its form, and keeps its focus, 2026-12-29),
  `ConfirmButton` (P5-T7, the one two-step confirm: a first tap arms it for
  `CONFIRM_ARM_MS` = 5 s with `haptic('warn')`, the danger variant and `armedLabel`; a second tap
  inside the window fires `onConfirm`. Props: `label`, `armedLabel`, `onConfirm`, `variant`
  secondary / danger (default), `disabled`, `loading` (what it confirmed is under way: the
  button's spinner, and no tap). It draws the armed fuse (`ArmedFuse`: a hairline
  under the label that runs down over the window, transform only, still under reduced
  motion), and so do the two confirms with their own markup, EditorSheet's Cancel / discard
  and the video remove — kit-wide since the owner decision of 2026-10-09, Settings' alone
  before. `useArmed` is its auto-disarming state, which those two use too), `Sheet` (see below), `ListRow` (56 px row; its
  default markup is `button.k-row.k-row--tappable` / `div.k-row`, with an inset hairline
  separator under the text column and none under the last row. Phase 4 props: `secondaryAction`
  (with `onClick`: `div.k-row--split` holding `button.k-row__main` + `span.k-row__action` — two
  sibling controls, never nested), `indent` 0 | 1, `strong`, `separator` inset (default) / full /
  none, `current` (`aria-current="page"`, the row whose detail is open), `expanded`
  (`aria-expanded`: the tap opens a block the list draws under the row; the chevron points down,
  then up)), `SwitchRow` (something that is on or off, on a row: its name, what it does, the
  switch; the row is the switch's label, so a tap anywhere on it flips it, and what it does is
  read after its name and state), `SectionLabel` (the
  heading over a group of rows or cards — `div.k-section-label` by default; `as` div/h2/h3/h4, `tone="danger"`,
  `right` slot on the same line), `CategoryAvatar` (what kind of thing a row is about, as the map
  draws it: a technique is a round stop in its line's colour with its glyph on it, a position a
  rounded sign in ink; 36 px in a row, 28 in a dense one, 20 in a line of text; its colour comes
  from `data-tone`, so it holds no inline style; a `null` type is other; aria-hidden unless
  `ariaLabel`), `PositionAvatar` (a position's own sign: its kind's glyph, the book of a thematic
  one), `SelectField` (a
  labelled native select styled like `.k-input`, with a chevron: `id`, `label`, `value`,
  `onChange`, `options` (a `disabled` option stays visible while selected), `hint` (the select
  is `aria-describedby` it), `error` (why it cannot stay as it is), `placeholder` = the `''`
  option, `disabled`), `InlineSelect` (a choice that stays out of the way: its value as a quiet
  word with an arrow, at the end of a heading; a native select, so a phone shows its own list),
  `Chip` (32px pill
  with a 44px hit pad; selected = ink;
  `.k-chips` = snapping, edge-faded horizontal row; `removes` = a filter that is on, with a cross:
  its name says what a tap takes off), `StatRing` (the SVG progress ring: the
  Review summary, the Rehearse countdown. Props: `progress` 0..1, `label` (text
  or a node — a `CountUp`, a clock), `ariaLabel` (required when `label` is a node), `sublabel`,
  `size` (default 120), `stroke` (the arc width, default `max(6, round(size / 15))`), `color`
  (default `--track-done`, your own progress), `complete` (the zero-due check), `onClick`, `labelClassName` (the
  label's type from a class instead of the size-derived inline font size) and `className`
  (joins `.k-ring`, a screen's hook such as `.rh-ring`)), `SegmentedControl` (44px options in a
  48px track; words that do not fit, XL text on a 320 px phone, take a second line), `Toggle` (a 44px hit pad), `Toast` (imperative `toast()`; a dark card with a check
  on success, a warning sign on an error (`toastSign`) and no sign on a plain notice; `dismissToast(key)` takes a keyed one down when what it says
  no longer holds; the stack is a manual
  popover so it renders above modal sheets, and stands above the tab bar plus what `liftToasts(px)`
  asks for (`--toast-lift`, on the stack alone): the graph gives it what stands at the bottom of its
  map, a `Dock` its own height, and a notice never covers the next tap. Sonner-style: the cards overlap newest in front,
  the older two peeking at scale 0.95, and fan out on hover / focus; 4 s, or 8 s
  with a button (`ACTION_DURATION`; the map keeps its own times), paused on hover, on
  focus and while the page is
  hidden — resuming continues the remaining time (the pure `ToastClock`); a swipe sideways or
  down dismisses (`swipeDismisses`: ≥ 45 px or ≥ 0.11 px/ms); every dismissal plays a CSS exit
  and the item is removed on `animationend`, with a timer fallback; an exiting card renders
  the live depth it left from (`exitDepth` → `data-exiting`) and the peek rules count live
  cards only (`:nth-last-child(n of :not([data-exiting]))`), so an evicted card exits from its
  own peek; fades only under reduced motion), `EmptyState` (its `icon` is required: the picture of what would stand there), `Spinner` (takes its room at once and fades in after
  200 ms, CSS only, so a quick read never flashes it; a button's own shows at once; `label` says
  what loads, and it is the one live status of its frame), `ErrorBoundary` (the
  one class component: the route tree's crash card, reset by `resetKey`; with `fallback` it is
  a SMALL boundary around one piece of chrome that renders the fallback instead — `null` for
  the tab bar's due badge —
  and `label` names what crashed in the console).
- Hooks outside the kit: `useWallClock()` (`src/app/ui/useWallClock.ts`, the `now` a screen
  derives due-ness, retrievability, "morning" and the current week from — ONE clock for the
  app since review round 5: every consumer (Today, the tab bar's badge, Review, the summary's
  week line, the theme picker, the graph) shows the same instant and moves in the same render
  pass, so two of them never show two days; refreshed on `visibilitychange → visible` and by
  ONE timer aimed at the next local midnight (capped hourly) or at an earlier instant a screen
  asks for (`useClockWake`: Review's next due card); after a sleep with the page visible (a
  laptop lid: no `visibilitychange`, and timers run on awake time) by a 15-second heartbeat
  that notices the jump (`clockJumped`, a beat over 30 s late or a clock set back) or, once a
  beat is overdue, at once by a `pageshow` — each re-aiming the timer. Never by a tap, a key or
  a window `focus`: a refresh between a pointerdown and its click re-renders the screen under
  the pointer and loses the click, so what a tap writes carries its own instant
  (`recordReview`, the picker's pick). A beat on time sets nothing (no per-minute render), and
  a hidden page waits for its `visibilitychange`. A consumer mounts on the shared instant while
  it is under a minute old and today's — one instant for all, nothing more to render, and the
  badge does not re-query on a tab switch — else on `new Date()`, which it hands to everyone
  (Today's button and the badge count at one instant); Review, which freezes its plan as it
  mounts, always mounts on the wall clock (`freshOnMount`: a card due a few seconds ago is in
  its plan) and hands it to everyone; one shown again after an Activity hide
  (the kept-alive graph) takes the shared instant, or a fresh one for everyone when that is
  stale too — an instant a minute or more ahead of the wall clock (a clock set back) included)
  and `useFinePointer()`
  (`src/app/ui/hooks/useFinePointer.ts`, `(hover: hover) and (pointer: fine)` through
  `useSyncExternalStore`, `false` on the server and without `matchMedia`; screens autofocus the
  recall line and the grade row only on a fine pointer, so a phone keyboard never covers the
  situation). Phase 4: `useMediaQuery(query)` / `useWideLayout()`
  (`src/app/ui/hooks/useMediaQuery.ts`, the same shape; `BP_RAIL` 840 = the nav rail and the
  two-pane Library, `BP_PANEL` 1024 = the graph's side panel) and `useSmartBack(fallback)`
  (`src/app/ui/hooks/useSmartBack.ts`: back through history when `history.state.idx > 0`,
  otherwise `navigate(fallback, { replace: true })`, so a deep link never dead-ends). The UX
  redesign (2026-12): `useSessionMode(active)` (`src/app/ui/hooks/useSessionMode.ts`, "A session"
  above), `useWritingMode()` (`src/app/ui/hooks/useWritingMode.ts`, "Writing" there),
  `useOpeningFocus(field, wanted)` (`src/app/ui/hooks/useOpeningFocus.ts`: the field that has the
  cursor as its dialog opens; React's own `autoFocus` runs while the dialog is still closed),
  `usePageTitle(name)` (`src/app/ui/hooks/usePageTitle.ts`, "Page titles", §7 Shell) and
  `useOnline()` (`src/app/ui/hooks/useOnline.ts`, what the browser says: `false` is
  reliable, `true` only means "maybe", so a request's own error line stays).
- Sheet v2 (`src/app/ui/kit/Sheet.tsx`): the universal bottom surface. Detents `peek` (88px
  handle), `half` (55%, default) and `full` (92%) — `SHEET_DETENTS`; `decideSheetSnap` is the
  pure Vaul-style release rule (fling > 400 px/s moves one detent in its direction, slow release
  settles on the nearest, > 25% of the visible height below the lowest detent dismisses). Below
  `full` the content is locked, so a sheet you fill in or search opens `full`: its Save never
  waits under the fold for a drag nothing asks for (tests/sheet.test.tsx lists them).
  `modal` (default) renders inside a native `<dialog>` opened with `showModal()` (top layer,
  inert background, native focus containment) plus scrim, body scroll lock and a manual Tab
  trap, and the page behind recedes (plan §3.2 "background scale 0.96"): while a NATIVE modal
  sheet is present, `holdSheetBackdrop` (ref-counted, released the moment the exit starts) sets
  `<html data-sheet-modal>` and `--sheet-scroll-y` (the scroll offset at open), and tokens.css
  scales the routed content — each route's `.k-page` and the graph's `.g-screen` — to 0.96 about
  the on-screen middle over `--dur-sheet` / `--ease-sheet`, as a card with `--r-lg` corners
  (`clip-path` on the visible part) over `--sheet-underlay`. The tab bar and the toasts sit
  outside those boxes and the dialog is in the top layer, so neither they nor the sheet scale
  (the smoke's editor step measures it); the `open`-attribute fallback sets no attribute.
  `.g-screen` carries an identity `scale(1)` at rest so its fixed non-modal sheets keep one
  anchor. Under reduced motion (either switch) nothing scales or clips — the sheet only fades.
  A page swapped behind an open sheet moves that middle with it (`moveSheetBackdrop`).
  `modal={false}` is a `role="region"` with no scrim, no scroll lock and no focus trap so
  content behind stays live (graph). Drag starts from the grip/header; the body scrolls only at
  `full` (a downward drag from scrollTop 0 moves the sheet; below full the body is locked and a
  vertical drag anywhere moves it). Every sheet has the same head: its title on the left, Close
  on the right. A body that brings its own (the kit `SheetHeader`) sets `titleHidden`, and the
  title stays the accessible name; the `header` slot is the two editors' Cancel / title / Save,
  `draggable={false}` drops the grip, and `wide` gives them 1040 px on a desktop, two columns of
  fields and the notes beside their preview (`EditorSheet`). A sheet with one detent that may be
  dismissed has nowhere else to go: a tap on its grip closes it ("Drag down or tap to dismiss").
  `historyKey` pushes a history entry so the
  platform back gesture closes the sheet (close it before pushing a route from inside it; an
  entry a route push leaves behind is skipped on the next traversal, unless something still owns
  its key: `holdSheetHistoryKey`, `kit/sheetHistory.ts`, whose one caller beside the Sheet is the
  search's host, §7); `onSnapChange` / the
  `SheetHandle` ref report the detent and covered height for graph camera compensation.
  Reduced motion = fade only.
  **On its way in** a modal sheet's scrim takes no tap (`SHEET_ENTER_MS`, 300 ms from the opening,
  by the time of the press): the second tap of the double tap that opened it closed it again
  (review 2026-12-30).
  **On its way out** (2026-12-29) a sheet takes no more taps and asks to close only once, so the
  second of two quick taps neither saves twice nor goes back two pages. An owner that leaves an
  `<AnimatePresence>` of its own (a closed editor) stays until its sheet's exit has played
  (`usePresence`): not motion's `propagate`, which draws the sheet twice when the owner renders
  again meanwhile (13.3).
- Inline styles (Phase 4, `tests/style-purge.test.ts`): a static style belongs in a
  stylesheet, so `style={{` appears only where the test's `ALLOWLIST` (file → the most it may
  hold, each with a one-line reason) says — a value computed at runtime: `StatRing`'s ring
  geometry, `Spinner`'s size, `Sheet`'s drag offset, `ProgressTrack`'s two counts,
  Rehearse's phase channel — plus `screens/graph/**` as one directory
  total, `GRAPH_MAX` (12 since the graph's position sheet moved its static styles to the kit
  and graph.css), an upper bound to lower, never a number to keep. A new computed inline
  style needs an allowlist line and its reason. Outside the `style={{` count: a style a kit
  component forwards from its caller (`Card`, `Chip`, `Stack`), `Reveal`'s `--reveal-blur`
  channel and `Toggle`'s disabled opacity. The Library, Inbox, Settings and Capture screens
  carry no inline style at all.
- Long lists: `.k-list--virtual` on the rows' PARENT (never a scroller) gives each child
  `content-visibility: auto` and `contain-intrinsic-size: auto var(--row-h)`, so off-screen rows
  skip layout and paint (the Library's technique list, the Inbox's two lists,
  the ConceptPicker's layer groups). A child much taller than a 56 px row sets its own intrinsic
  size, or the page lays out shorter than its content
  and a deep scroll restore clamps. The containment includes paint, which clips a focus ring
  drawn outside the child, so rings inside a virtual child are inset (`outline-offset: -2px`:
  the Library and Inbox rows, the concept chips). On-screen rows still paint in a page
  crossfade's snapshot (verified with a frame frozen at 40 ms, P4-T3).
- Icons: `src/app/ui/icons.tsx` is the only importer of `lucide-react`. It re-exports the
  glyphs the app uses (canonical 1.46 names) plus `Icon` (`icon`, `size` 16/20/24/32, 1.75px
  non-scaling stroke, aria-hidden unless `label`) and `Illustration` (large decorative glyph,
  stroke scales with size — empty states, FAB plus, StatRing check). 20px in UI, 24px in the
  tab bar and app-bar icon buttons, 16px inline with button text. The lock screen shows the
  app's own icon (`/icon.svg`, the file the installed icons are cut from); the `StatRing` arc is
  the only hand-drawn SVG of the shell and kit, and
  Off the mat draws its data in `offmat/charts.tsx` only (tests/icons.test.tsx).
- Haptics `haptic(kind)` (`src/app/pwa/haptics.ts`, `navigator.vibrate`; a no-op where it is
  absent or throws), `HAPTIC_PATTERNS`: `tick` 10 ms (a tap), `success` [15, 30, 15], `warn`
  [40, 40, 40], `confirm` 12 ms (a remembered grade: the GradeRow on 3–5 only, nothing on 0–2,
  and the row is the one haptic owner of a grade) and `complete` 20 ms (a finished Review
  session, once; every Rehearse countdown that reaches zero), and the off-mat timer's three
  (§7 "Off the mat", the planner's patterns, felt in a pocket on a run): `interval` 350 ms (an
  effort, a warm-up or a set begins), `recover` 200 ms (a recovery or a transition begins) and
  `finish` [200, 100, 400] (the session ends). The Settings "Haptics" switch
  (`screens/settings/hapticsStore.ts`, `matmind.haptics`, default on) is checked inside that one
  function, so no call site reads it. The kit's controls tick by themselves; a control with markup
  of its own calls `haptic('tick')` first in its handler (the timer's, Off the mat's rows, the
  weekly target; 2026-12-29), never in a store, where a step would be felt twice. A right answer
  is felt (`success`, the map's quiz and the Rules drill), a wrong one never. Wake lock `useWakeLock(active)`
  (release on hidden, reacquire on visible).
- Feel: 60fps transforms only, overscroll-behavior none, `touch-action: manipulation`, no
  tap-highlight, optimistic local writes (<100ms perceived response).
- **Accessibility** (Phase 5, P5-T4; `npm run a11y`, §13): axe-core 4.13 runs over every
  screen, in four theme paths on a phone and two passes on a desktop, as a gate. The rules are the tags `wcag2a`, `wcag2aa`, `wcag21a`,
  `wcag21aa` and `best-practice`. Each scan covers the whole `document`, not only `#root`:
  `meta-viewport` reads the `<head>` and `page-has-heading-one` / `landmark-one-main` match
  `<html>`, so a `#root` scan would pass them by construction.
  - Screens (98 targets × 6 passes = 588 scans: four theme paths on a 390 × 844 touch phone —
    light = OS light with the theme on System, dark = the theme forced to Dark from Settings
    against the OS, os-dark = OS dark with the theme on System, light-forced = OS dark with the
    theme forced to Light, so a style keyed only on the media query or only on `data-theme`
    shows up as a wrong colour in either direction — and two on a 1280 × 800 desktop, the rail,
    the two-pane Library and the graph's side panel, light on System and forced Dark):
    Settings, with Log out armed, and with the password form unfolded and sent empty; Today, the search over it (nothing typed, results,
    a concept open, nothing found), the weekly theme picker over it, the
    new-week prompt (a carried theme: Keep / Change) and the no-theme prompt; Review with no
    theme ever chosen; the Review card front, its back with the
    `GradeRow`, the summary with "first review" and the P12 tag, a trigger-less card's
    name-first front and its back ("Open the technique", off the map), the skip toast (the card
    on show switched to a reference page in a second tab), and the empty states of `?ids=`
    naming a reference page and of a `?position=` holding only one; Rehearse's setup, its sheet and
    phase 1; the
    Library list, words in its field, a position, the technique editor, the position editor, the
    technique editor with Delete armed, a position listing a
    reference page and the editor on that page (switch off), the editor on a new technique whose
    name repeats a card of its position (the warning line, Save off); the technique page's
    Steps, masked self-test, Why (fundamentals open) and Flow tabs, and a reference page's page
    with and without `?test=1` (item 3's five, added in its review round 1); Inbox empty, its list
    (a note, one ready to file, the discarded ones unfolded), a note to file, a discarded note,
    the merge preview (entries included and one left out), an append onto a reference page (its
    Details open by themselves, its Type select and hint), the duplicate check's two states (§7
    Inbox: entries settled into
    a card, already there, kept apart and folded; a question with its comparison and Apply
    waiting), and the ideas to tag a filed card with; Capture empty, with a draft, with a video
    link in it, and just saved; the graph
    map, its search's answers, the filter sheet, the lists, a position in hand and the technique
    sheet at half; the lock
    screen and the recovery-token form. Review round 2 of item 3 added the name-first back, the
    skip toast, the two empty states and the Inbox reference append; the weekly theme
    (2026-10-08) added the picker, the two Today prompts and Review's pick prompt. Every run
    writes this week's theme row (the fixture's position) straight into the mirror after login,
    so the Review fixtures — clones in that position — are theme cards. The Rules section
    (2026-10-27) added eleven: the hub asked before a division is set, then set with its whole list
    unfolded, the division sheet, a
    rulebook (IBJJF), Compare, the knee-reaping explainer, the drill before a session, a
    question, its feedback and the summary, and Today with its Rules card (the Off the mat
    fixture's IBJJF gi competition at D+10). Video links (2026-10-29) added two: the Video tab
    with one card of each kind (a timed YouTube link, a Drive link, a file, Instagram, another
    link; thumbnails aborted, no player opened) and the add form reading a timed paste, then a
    file that can't play (its notice and Open link) with a card's edit form open. Fix with AI
    (2026-11-03) added one, `library-format-fix`: Check formatting with a card the AI fixed
    (its change shown, "Before" / "Fixed"), a fix refused for a changed word (its error line)
    and a card an Inbox capture goes into (its note) — the sync and `/api/ai/format` answered
    by page routes, the fixes written to the mirror only. The UX redesign (2026-12-16) added
    nine: Rehearse's setup, and the graph's modes, each reached by tapping — a chain rehearsal's
    step card, a position's long-press menu, focus, the map's tools, the mastery lens,
    recall mode with its names hidden, a recall card, and the first quiz question. The search from
    any screen then added its states over Today (above), and the metro map the map's own: its
    answers, a position in hand, the step and the card once shown, a path, positions being
    arranged, and the quiz's answer. Filing and finding added ten: the Library's results, its two
    editors at the top, Capture's video line and its "Saved to inbox", the Inbox's list, a
    discarded note and the tags after Apply, the password form, and Check formatting with "How it
    works" open. Rehearse's sheet came with the setup it left.
  - Verdict: a violation BLOCKS when its impact is serious or critical, or when its rule is
    one of the four that must be clean at any impact (`meta-viewport` — `index.html` pins no
    `maximum-scale`; `landmark-unique`; `page-has-heading-one`; `heading-order`). Moderate and
    minor findings and `incomplete` results are warnings.
  - Structure, checked by the script itself: every scan must show at least one rendered `h1`
    and exactly one rendered `<main>` (not `display: none`, not under `aria-hidden` or
    `inert`), or it blocks. axe cannot prove this: `page-has-heading-one` and
    `landmark-one-main` pass any page it judges to be showing a modal (a fixed element over
    ≥ 75 % of the viewport), which the graph's stage and the Rehearse session are. The screens
    with no visible title carry a visually hidden `h1` (the kit's `.k-visually-hidden`,
    clipped, never `display: none`): the graph "Graph" in every state (`GraphMain`: the
    loading gate, the empty state and the map are one `<main class="g-screen">`), the Rehearse
    session "Rehearsing {technique}", and the technique page "Technique" while its detail
    loads or is not found (the loaded detail brings the technique's own `h1`). The pre-auth
    gate (lock screen, token form, bootstrap) is a `<main>`. Every graph surface titles itself
    with an `h2` under that `h1` (its "Lists" and "Tools" included), and the
    technique detail's title block is a `div`, not a `<header>`, which outside `<main>` would be
    a banner landmark.
  - Lost controls, checked by the script itself too (UX redesign, 2026-12): a button, a chip or a
    switch track is drawn by its fill alone, so on a ground of the same colour it is bare words.
    Each scan paints every one and what it stands on into a pixel and blocks under 1.06:1,
    unless a line or a shadow outlines it.
  - The exception list (`ALLOWLIST` in `scripts/a11y.mjs`) is a closed set, and it is committed
    **empty** (Outcome, below). An entry needs a reason, and it must either cite one of the
    rows below (the script's `SPEC_ROWS`, each scoped to its route) or be a `thirdParty: true`
    entry with a `within` selector that holds every failing node; the script refuses any other
    entry before it scans. A blocking finding in first-party markup is fixed, never listed. The
    rows, and why none of them needs an entry today:
    - `color-contrast` on the graph canvas: not an entry, built into every scan
      (`GRAPH_CONTRAST_EXCLUDE`). `.react-flow__renderer` is excluded from that one rule (a
      second axe pass, every other rule still scans the nodes). axe measures against the
      nearest opaque ancestor, which on a pannable canvas with glows, tapers and SVG filters is
      wrong, not the design. The real coverage is `tests/f4-design.test.ts` (token contrast in
      both themes) and `contrastRatio()`, and mastery and category are never colour-only
      (a stop's fill, `TYPE_GLYPHS`).
    - `color-contrast` on the tab bar under "Find duplicates" (`library-deck-check`) and the
      two Check formatting sheets (`library-format-check`, `library-format-fix`), which open
      from the same place: not an entry, those targets' own exclusion
      (`SHEET_CONTRAST_EXCLUDE`, `.k-tabbar`, a second axe pass). The sheet covers the bar (the top layer), but the button sits at the end of the
      Library list, so the page behind is scrolled, and axe 4.13's element stack then drops
      the top layer and measures the hidden labels against the darkened page (4.39:1). Every
      other target scans the bar itself.
    - `aria-hidden-focus` / `aria-required-children` on the self-test veil (`/technique/*`):
      may be listed, because the masked panel is `aria-hidden` + `inert` (`Reveal`, above).
      axe 4.13 honours `inert`, so neither fires.
    - `region` on `/graph`: may be listed, and as a moderate rule it only warns. The graph is a
      full-bleed canvas with floating controls. Since the perf-a11y round-1 fix everything on
      it sits inside its `<main>`, and the rule does not fire.
    - `scrollable-region-focusable` on the React Flow pane (`/graph`): may be listed. The pane
      is driven by the keyboard traversal (§7) and `/` search, not by tabbing to a scroll
      container. It does not fire.
    - `duplicate-id-active` under a hidden `<Activity>`: needs no entry. It is deprecated in
      4.13 and never runs under these tags.
  - Outcome at P5-T4 (46d3c9c): the committed exception list is EMPTY. The first run found 18
    blocking findings, all first-party, and all were fixed: the technique page's title is an
    `h1` (an `h2` inside a sheet); notes subheads sit one level under their host
    (`subheadLevel` = the host's heading level + 1: `h2` on the technique page, the editors and
    the Library screen, `h3` in a sheet, the review card and the Library pane; a new notes host
    passes its own); concept-layer badges 5 and 6 were darkened to #4d8225 / #d54000
    (4.63 / 4.60 : 1 under the white label; kept by the owner decision of 2026-10-09, gone since
    the UX redesign of 2026-12: a layer is its name on a neutral badge). Ten moderate
    warnings remained at P5-T4: `landmark-banner-is-top-level` (the `header.t-header` inside
    the graph sheet) and `landmark-one-main` / `region` on the two pre-auth forms (no `<main>`
    around `App.tsx`'s onboarding); `/graph` and the Rehearse session passed
    `page-has-heading-one` / `landmark-one-main` only through axe's modal heuristic.
  - Outcome after the perf-a11y round-1 fix (the structure check, the landmarks and headings
    above, the os-dark path): 75 scans, 0 blocking, 0 allowed, **0 warnings**, every scan with
    one `h1` or more and exactly one `<main>`; only `color-contrast` `incomplete` results remain
    (axe cannot resolve a background). The forced-Light path and the two desktop passes were
    added on 2026-10-09 (234 scans, still clean). Item 3's review round 1 added its five targets (the name-first
    front, the reference row and editor, the reference page with and without `?test=1`): 90
    scans, still 0 blocking, 0 allowed, 0 warnings.

## 9. SM-2 (exact port — parity is a hard requirement) [F1]

`sm2.ts`:

```
scheduleReview(q, ef, interval, reps):
  if q < 3: return {ef: max(1.3, ef), interval: 1, reps: 0}
  ef' = max(1.3, ef + (0.1 - (5-q) * (0.08 + (5-q) * 0.02)))
  interval' = min(SM2_MAX_INTERVAL_DAYS, reps == 0 ? 1 : reps == 1 ? 3 : pythonRound(interval * ef'))
  return {ef: ef', interval: interval', reps: reps + 1}
```

**The 9999-12-31 cap (owner decision 2026-10-30).** No fold puts `next_review` past
`SM2_MAX_NEXT_REVIEW` = `9999-12-31T00:00:00.000Z` — midnight UTC, so every time zone (UTC−12 to
UTC+14) still reads a date in the year 9999 (the day keys are 4-digit years; the day's last
instant was 10000-01-01 east of UTC, and a capped card's hover card said "Next review today")
— and the interval stops at
`SM2_MAX_INTERVAL_DAYS` = 2,932,897 (1970-01-01 → 10000-01-01: from any review date an interval
that long lands past the cap, so it changes no `next_review` and keeps `interval_days` a safe
integer — zod's `int()` refuses anything past 2^53). Python's datetime stops at 9999-12-31
23:59:59.999999 and legacy `quiz.py` raises OverflowError past it, so a schedule the fold puts
later on that day moves to its 00:00 UTC — the same date in Paris — and nothing earlier
changes. With nothing to fold, `foldSrs` reads a seed's `next_review` past the cap as the cap;
the app's folds (the Worker's recompute, the engine's refold, `recordReview`) always have an
advancing row, so an IMPORTED schedule is stored and shown as imported — not capped — until
its first advancing review (a legacy schedule ends at the latest at 9999-12-31 23:59:59.999999
Paris time, 22:59:59.999999 UTC; no real one comes near).
Without the cap, one card advanced on ~17 separate local days (a day's first grade advances,
due or not) got an extended-year `next_review` (`+010173-…`) that the strict pull schema
refuses, stalling every sync and login on both devices, and ~4 advances later a JS `Date`
overflow made the fold throw (the Rules fold at render: Today, `/rules` and the drill crashed).
The cap is checked on the number before any `Date` is built.

`pythonRound` = round-half-to-EVEN (banker's rounding — Python 3 `round`). JS `Math.round`
rounds half up and WILL diverge; implement and test explicitly.
`foldSrs(reviews, base?)` folds scheduleReview over reviews (quality, reviewed_at) ordered by
`(reviewed_at, id)` starting from `base` — the technique's `seed_*` fold base read via
`seedOf(srsStateRow)`: the verbatim imported legacy state for migrated techniques, the
defaults {ef 2.5, interval 0, reps 0} otherwise (also the default when `base` is omitted).
After each step `next_review = reviewed_at + interval' days` (capped, above), `last_review = reviewed_at`;
with zero advancing rows, `next_review` falls back to the base's (imported schedule). Skip
rows with `advances=0`, and **one advance per card per day** (owner decision 2026-10-30): an
advancing row on a day that already advanced folds as logged-only too — the earlier row in
`(reviewed_at, id)` order counts. One device never files two such rows: `canAdvanceSrs`
(below) refuses an advance on a Paris day that already advanced the card, due or not. Two
devices grading the same card the same day before either synced did, and both advanced it
(SM-2 jumped, e.g. 8 days for 3). The day is Paris time on every side (`parisDayKey` in
`shared/day.ts`, the EU rule — UTC+2 from the last Sunday of March to the last Sunday of
October at 01:00 UTC, else UTC+1 — computed by hand so the Worker and every browser agree,
whatever their time-zone data), as the client and server folds must agree. The Rules fold is
the same function. This function is THE SRS truth on both client and server (§4.7).
Folding from bare defaults for a migrated technique is a DATA-LOSS bug: legacy has srs_state
but no review_log, so the log alone cannot reproduce the imported ef/interval/reps.
`canAdvanceSrs(state, reviews, nowIso)`: never when an advancing row of the card sits on this
Paris day; else due (next_review <= now) OR no review yet today (local day).
The fold reads only `id`, `quality`, `advances` and `reviewed_at` (`FoldableReview`), and
`canAdvanceSrs` / `srsStatus` only the columns they test (`Pick<>` inputs): any log with those
columns folds and gates the same way, with the runtime untouched. The one-tap grades
(`BINARY_QUALITY` hit 4 / miss 1, `qualityFor`) live in `srs.ts`; the graph re-exports them.
Golden parity: `scripts/migrate/gen_golden_sm2.py` imports legacy `tools/quiz.py`'s
`schedule_review` and dumps a grid (q 0-5 × ef 1.3-3.0 × interval 0-400 × reps 0-5 sampled,
plus half-exact rounding cases) → `tests/golden-sm2.json`; vitest asserts exact match.

## 10. Markdown & decision trees [F1]

`markdown.ts`: tiny renderer for the notes dialect (no external md dep): paragraphs, bullets
(nested), bold/italic/inline code, H3+ subheads. `parseDecisionTree(notesMd)`:

- Branch detection: copy `BRANCH_RE` VERBATIM from legacy build.py `_js_utils()` (it is NOT
  just If/When/Against — it includes OR, No␣, From␣, Escape␣, Straighten, Goes␣, Pulls␣,
  Removes␣, Fails, Peak, Run the, Feint; case-insensitive; `[:(\s]` tail). Do not invent
  your own list.
- Standalone `**Label:**` lines render as section titles (legacy tree-labels; card steps
  amendment below).
- Skip `---` rules (a line of dashes only: "---> run the pipe" and "--- Option B ---" are
  words, shown like any line) and `*Added from …*` provenance lines — one reading
  (`isSkippedLine`) for the renderer, the duplicate check and the formatter. Legacy skipped
  every line starting with `---`, so such a line was hidden while the duplicate check counted
  it. A branch's answer runs to the end of its line, past a lone CR or a U+2028 / U+2029.
- Output AST {plain blocks, decision blocks {condition, response, children}}; React renderer
  lives with F6b, string renderer for previews.
  Fixtures are written in the legacy notes' dialect, in generic words (e.g. a half-guard
  `**If no grip on the far leg:**` branch, a `**Goes …**`/`**No …**` case as in single-leg-x.md).
  `graph.ts`: `buildElements(positions, techniques)` (node kinds position/option, edge kinds
  parent/leads), `deriveMetaEdges()` (dedupe position→position, count + min priority — port
  legacy `derive_meta_edges`), `findChain(from, to)` (Dijkstra/A*, §7 weights).

> **Card steps amendment (2026-10-29, owner request 2026-10-28).** The parser and `BRANCH_RE`
> are unchanged; two shared modules read its AST.
>
> - `notesLayout.ts` — **one reading of a note** for the screens (§7 Steps, the review back,
>   the editor preview) and the format audit: a `### subhead` or a `**Label:**` line opens a
>   section (numbering restarts); a top-level bullet is a numbered step, the deeper bullets
>   right after it its details; consecutive decision blocks form a fork (a branch keeps its
>   children as its answer); a paragraph, or a deeper bullet with no step above it, is a note,
>   never numbered; numbering runs on across forks and notes. The self-test's veil units are
>   counted here too, in document order: each step, each branch with an answer, each note
>   (titles, numbers and conditions are cues, never veiled). A bare `- **If X:**` stays a bold
>   bullet (BRANCH_RE wants a character after the bold), so it reads as a step.
> - `notesFormat.ts` — **the house format, layout only** (owner decision 2026-10-28; §6
>   "structure, don't rewrite"): `tidyNotes` / `formatNotes` change line endings, trailing
>   spaces, blank lines (none at the ends, never two in a row), `* item` and `-␣␣item` markers
>   (never `+`, `•` or `1.`), bullet indents (two spaces a level, the renderer's depth), the
>   bold on a top-level `- If|When|Against|Otherwise …: answer` (it then renders as a branch),
>   a label item `- If …:` and a label line `If …:`, `#`/`##` inside notes (→ `###`+, levels in
>   order) and a blank line before a `### subhead`. Never a word, a letter's case, the order or
>   the nesting of lines, a `---` rule or an `*Added from…*` line. **Safety net:** each group
>   of rules is kept only when `noteReadings` (dedup.ts — the matcher's reading of every
>   non-blank line: kind, words, place, links, indent and rank order) reads the result exactly
>   as the input, with no titles, with the card's name and with every heading as a title; a
>   group that would change it is left out (advice `kept-as-is`). Guards: a condition is bolded
>   only within the matcher's own reach (60 characters before the colon on an item, 80 on a
>   label line), with a space after the colon, at the top level only (an indented condition
>   stays its step's detail: the AST has no branch depth); indents only when both readers keep
>   their order (else advice `indent-ambiguous`); heading levels only when every heading starts
>   its line and there are at most four levels (else `heading-ambiguous`). **Advice** (never
>   fixed by the tidy — the owner edits it, or Fix with AI applies it under the word rule
>   below): a step over 160 characters, a step of three sentences or more, a section of more
>   than 7 steps, nesting three deep, numbered `1.` lines on a review card (they show as text),
>   a review card with empty notes (`no-steps`; notes that lay out with no step — prose only, a
>   lone fork — get no advice). `auditDeck` reads every live review card (deleted rows, cards
>   under a deleted position and reference pages are left out); `formatProposalNotes` formats a
>   structured capture (§6). Tests: `tests/notes-format.test.ts` (each rule and guard, the
>   advice, the golden fixture `tests/fixtures/notes-format-golden.json` — a later version
>   never reverses a rule), `tests/notes-format-fuzz.test.ts` (2,000 seeded notes and the real
>   deck: idempotent, the same lines and words, the same reading, the same `novelNotes`),
>   `tests/notes-layout.test.ts`.

> **AI format fix amendment (owner decision 2026-11-03: "do everything automatically with AI —
> tidy AND apply the advice").** The tidy above stays layout only. A second path, Library →
> Check formatting → **Fix with AI** (§7), lets Claude apply the advice (`POST /api/ai/format`,
> §6), and `src/shared/notesFix.ts` holds its rules:
>
> - **The advice it applies:** every kind but empty notes (`no-steps` — an empty card is the
>   owner's to write) and `kept-as-is` (the tidy left a fix out to keep the matcher's reading;
>   a card with other advice gets the whole house format with its fix). A card over 8,000
>   characters is not offered the fix.
> - **The word rule** (`keepsWords`, checked on the Worker and again before the card is
>   written; a fix that breaks it is never written): every word and symbol of the notes is
>   still there, in its order — read as the matcher spells it (`spelledTokens`, dedup.ts:
>   letter case, Latin accents, apostrophes, markers and other punctuation fold away; the
>   deck's abbreviations are NOT spelt out, so "SLX" → "single leg X" is a change). "and",
>   "or" and "then" (an arrow reads "then", a spaced "/" reads "or") may go only inside their
>   line, where the fix starts a new line — "or" only where that line is a branch, so options
>   never become a sequence. A `---` rule and an `*Added from…*` line stay as they are, where
>   they are. Every title of the notes stays a title saying what it said; a NEW `###` title
>   (the one thing a fix writes) is at most 60 characters, opens a `- ` line, is unique and
>   never the card's name (by `nameKey`: a synonym counts), and never inside a section a bold
>   label line opens (`title-in-label`: it would take the label's steps — an "If I sprawl:"
>   run — away from it). Bold is kept WORD BY WORD: a bold word stays bold (a branch unbolded
>   would turn into a step), and a word turns bold only inside a condition starting its line
>   (`- **If he posts:** frame`) — so a long step written all in bold splits into bold steps.
>   A `- ` line stays a `- ` line, never a paragraph (`step-lost`: it would lose its number).
>   No control character the notes did not have. Not words: emoji variation selectors and
>   skin tones, other punctuation. The rule reads a note in linear time (its arrow and slash
>   patterns never match whitespace: a line padded with thousands of spaces stays cheap on the
>   Worker). `ruleBreak` says whether a refused fix broke the words or only the shape.
> - **The gain** (`fixesAdvice`): fewer AI-fixable findings, and none of a kind the notes did not
>   have as often — a long step traded for a long section is no fix.
> - **The tidy without its net** (`tidyForFix`): the Worker tidies the notes before and after
>   the model with every rule group (`noteReadings` is not consulted — a fix changes the
>   reading anyway, and the reading is the costliest part of the tidy on the Worker's ≈ 10 ms
>   of CPU).
>
> Tests: `tests/notes-fix.test.ts` (each way a good fix may change a note and each way a bad one
> could slip past a word count — reworded, typo fixed, swapped, "and" added or dropped inside a
> phrase, options made a sequence, `>` → `<`, `2:30` → `230`, a kept number, a label made a
> title, a branch unbolded, a title lost or a new one naming the card; review round 1: a bold
> step split into bold steps, a new title inside a label's section, a step made a paragraph,
> linear time on a padded line, `ruleBreak` — the advice it applies, the gain, the words, the
> request and answer), `tests/notes-format-fuzz.test.ts` (2,000 seeded
> notes and the real deck: every tidy, with or without the net, keeps the word rule).

## 11. PWA [F0 config, F4 runtime]

- Manifest: name/short_name "MatMind", display standalone, orientation portrait (a known
  contradiction with the ≥ 840 px desktop layout, left alone on purpose — §7 Shell), theme +
  background from tokens, maskable icons 192/512 + monochrome (all from `public/icon.svg` by
  `npm run icons`: two lines of the map meeting at a station make the M), `share_target:
{action: "/capture", method: "GET", params: {title: "title", text: "text", url: "url"}}`.
- vite-plugin-pwa: **`registerType: "prompt"`**. Workbox: precache app shell,
  `navigateFallback: "/index.html"`, `navigateFallbackDenylist: [/^\/api\//]`. NEVER cache
  /api responses (runtime caching list must not touch /api) — offline data lives in Dexie.
  Sole runtime-cache exception: `https://i.ytimg.com/vi/*` (YouTube video thumbnails,
  CacheFirst, 200 entries / 30 days) so attached-video cards render at the gym — the card's
  `<img>` asks with `crossOrigin="anonymous"` (i.ytimg.com allows any origin), since CacheFirst
  stores only a 200 and a no-cors image's opaque answer never was (max review run 5); embeds
  themselves stay network-only, and the facade tap toasts "needs connection" offline. So do
  Drive's `/preview` iframe and a video file's `<video>` (no route matches them, so the
  browser's range requests go straight to the network). No Content-Security-Policy is set
  today; one added later must allow `frame-src https://www.youtube-nocookie.com
https://drive.google.com` and `media-src https:` (a file can be on any host), and no
  page-wide `Referrer-Policy: no-referrer` (YouTube's Error 153).
- **Every precached file is checked** (`precacheIntegrity`, vite.config.ts): the built sw.js lists
  each of them with its SHA-256, so an update installs whole, from the build's own bytes, or not at
  all. Refused, it leaves the old version in place, and the next check tries again. A deploy takes
  up to a minute to spread, and Cloudflare answers from both versions meanwhile: the new sw.js
  beside the old start page, or the start page, with a 200, for a file that is not there yet.
  Workbox stores any 200 and never looks at a stored file again, so a device that updated in that
  minute could be left with an app that did not open, online or offline, until another release
  (played in a browser on 2026-12-17, after the 8636d99 deploy had served that mix for under a
  minute). Two settings go with it. `cacheId` names the precache: under a new name each device
  downloads the whole list again, which heals one that holds a wrong file. `inlineWorkboxRuntime`
  keeps the worker in one file: one whose `workbox-*.js` was missing installed empty, and the app
  no longer opened offline. A file left without its hash fails the build, as does a worker in two
  files. The price: whatever rewrites a file between the build and the browser (a script Cloudflare
  adds to the page, say) stops every update, and no device says so; after a deploy, the files
  served are compared with the build's (§14).
- Fonts: the precache also carries the self-hosted Inter latin subset
  (`public/fonts/inter-latin-opsz.woff2`, ~71 kB) via `workbox.globPatterns:
['**/*.{js,css,html,woff2}']` — never also via `includeAssets` (those become
  `additionalManifestEntries`, which workbox does not dedupe against globbed files, so the
  entry would be doubled). No other font file or unicode subset is shipped: the precache must
  stay small (design plan §1.6). The woff2 is also `<link rel="preload">`ed in `index.html`
  so the first paint rarely sees the fallback.
- Runtime [F4]: `useRegisterSW({ onNeedRefresh, onNeedReload })` (`pwa/updateFlow.ts`) fires
  a STICKY "New version ready" toast (duration 0 — exempt from toast eviction, so it can't be
  pushed out by a burst) whose Reload asks the waiting worker to take over
  (`updateServiceWorker(true)`) and reloads THIS window once it has; until then "Updating…"
  stands in the toast's place (same key, sticky, no button). The new worker takes
  every window of the scope: each other window says "Updated — reload to use the new version"
  and reloads only on its own tap (owner decision 2026-10-30, "ask them first"; without
  `onNeedReload` the plugin reloaded them all, unsaved work and all). One toast per window:
  "Updated" takes the ready toast's key with `replace` — "New version ready" leaves and
  "Updated — reload…" joins in front, still sticky (kept, the stale words read as optional
  while this window's sync had stopped: B4 review rounds 2–3) — and a Reload tapped after the
  takeover reloads at once (it waited out the 5 s fallback: B4 review round 1). A window no worker
  controls (a first visit, a hard reload) gets no "controlling" event: it reloads once the new
  worker is active (at once when none waits); every tapped Reload falls back to a reload after
  5 s. `watchUpdates` hears all of it from the registration itself: workbox-window, under the
  plugin, hears a single update after a page's first minute, so in a window left open a refused one
  hid the good one that followed, and another window's Reload. Also call `registration.update()` on
  `visibilitychange → visible` — throttled to at most one check per 30 min and skipped
  while offline (deploys are at most daily; refocus happens dozens of times per session).
- Offline requirement: after first load, airplane mode must allow: Today, Review (grading
  persists), Graph, detail, Rehearse, Capture-to-inbox. Share-target navigation while offline
  must serve the precached shell and prefill (smoke-tested).
- Push notifications: OUT of v1 — `docs/notifications.md` sketch only (Workers cron + Web
  Push VAPID).

## 12. Migration [F10] — ordered algorithm (verified against the real data)

Inputs: `~/bjj-study-tools/{notes/*.md, gameplan/gameplan.yaml,
gameplan/concepts.yaml, data/bjj.db}`. `dump_db.py` (python3 stdlib) → `legacy-db.json`.

1. **Positions** from gameplan.yaml (kind 'position', keep yaml order as sort_order).
2. **Techniques** from gameplan.yaml options, attached to their yaml position, in_gameplan=1,
   metadata (type/leads_to/trigger/priority/cue/gi_only). id = sanitizeId(name); on collision
   the FIRST yaml occurrence keeps the bare id, later ones get `__<position_id>` suffix.
   Real cases: `entry_to_slx` (Half Guard Bottom keeps bare; De La Riva →
   `entry_to_slx__de_la_riva`). Record every suffixing in the report. Deep links + concepts
   mapping resolve to the BARE id.
3. **Notes join**: for each notes file, H1 → intro body; every H2 section joins to a
   technique GLOBALLY by sanitizeId(H2) (per-file scoping ONLY for collided ids — a collided
   H2 joins the technique whose position matches the file's H1, e.g. de-la-riva.md's Entry to
   SLX → the suffixed technique). half-guard.md (H1 "Half Guard") and turtle.md ("Turtle")
   match NO gameplan position — their H2s still join techniques in Half Guard Top / Turtle
   Attack etc.; do NOT create ghost positions for them (their intros are empty).
4. **Orphan H2s** (no matching technique): create technique rows in_gameplan=0. Parent: the
   position whose name = file H1 if it exists; else create ONE thematic position for the file
   (kind 'thematic') — only files with orphan H2s or non-empty intros qualify (competition.md,
   escapes.md, guard-passing.md, octopus-guard.md do; expect ~36 orphan techniques,
   ~79 techniques total). Orphan collisions follow the same suffix rule
   (`general_principles` in competition.md vs guard-passing.md). The migration writes no
   reference sentinel (§3): an orphan arrives as a review card with a blank type and trigger,
   whatever its content, and `migrate:verify` compares against the legacy sources, which have
   no such notion. A page becomes a reference afterwards, as a data change on top of the seed —
   the editor's Review card switch (§7), or a guarded content migration that only fills blanks
   (it never overwrites a type or trigger the owner has set): **Content fill 0006**, below.
5. **Concepts**: import ALL ~175 from notes/concepts.md — H2 `Layer N — Title` → layer N,
   H3 → concept (id via sanitizeId AFTER normalizing names: `vs.` → `vs`, strip other
   periods), body → description. Overlay gameplan/concepts.yaml: universal flags (exactly 5
   universals) and the node→concept mapping → technique_concepts (mapping ids like
   `single_vs_double_lever_control` and `last_mile_problem` must all resolve — the
   normalization above makes them). Dangling mapping ids = hard error.
6. **SRS**: from legacy-db.json cards by (source_file, section_id) → srs_state on the joined
   technique (respecting suffix mapping): ease/interval/reps imported verbatim; ALL timestamps
   (next_review, last_review, created, reviewed_at) converted from naive local
   **Europe/Paris** → UTC ISO Z. The imported state is ALSO written to the `seed_*` fold-base
   columns (§9) — for a card with no legacy review rows the seed IS the state; a card WITH
   review rows seeds defaults instead (its state is the fold of those rows). Without the seed,
   the first §4.7 recompute would refold from defaults and silently erase the imported
   history. Techniques without a legacy card (e.g. `ankle_pick`, `guard_pull`) get fresh
   default srs_state rows (next_review = migration time, seed = defaults).
   review_log entries imported (legacy has 0 today — still implement).
7. Emit `seed.json` + `seed.sql` + `migration-report.json` (counts, suffixings, orphans,
   unmatched anything). Apply: `wrangler d1 migrations apply matmind --local` then
   `wrangler d1 execute matmind --local --file seed.sql` (remote: the same with --remote, on an
   EMPTY database only — seed.sql is INSERT OR REPLACE at low seqs, a rollback on one in use), then
   the content fill and the Standing retag again (below): `npm run content:fill:local` (its two
   SQL files with --remote for the live database).

**verify.ts (hard gate, exits non-zero):** positions (13 gameplan + expected thematics, ZERO
empty ghost positions), techniques ≈79 (43 gameplan + ~36 orphans; exact numbers computed
from sources, not hardcoded), concepts = 175 with exactly 5 universal, zero
technique_concepts referencing a missing concept, zero empty descriptions for mapped
concepts, srs_state count == techniques count, 77 rows timestamp-verbatim-converted (spot
check ease factors sum to the legacy sum), every technique's position exists. The techniques
check accepts the rows as seeded, or with the whole 0006 fill and/or the whole 0008 retag
applied (recomputed by `applyFill` and `applyRetag`, below), nothing in between. It reads the shared local D1 by default;
`--persist-to <dir>` (wrangler's own flag, passed through) reads a scratch one instead. The
review_log check expects the legacy count, and a re-seed never deletes review_log rows, so on a
local D1 the app or `npm run smoke` has used it fails with the extra rows counted. To run the
gate without clearing that data, use a scratch database: `npx wrangler d1 migrations apply
matmind --local --persist-to <dir>`, then `wrangler d1 execute matmind --local --persist-to
<dir>` of `seed.sql`, of the 0006 fill and of the 0008 retag, then `npx tsx
scripts/migrate/verify.ts --persist-to <dir>`.

**Content fill 0006 (item 3 step 3; owner decision 2026-09-28, §7 Review).** The migration left
36 live techniques without a trigger; the owner took "reference out + AI drafts".

- **Source of truth:** `scripts/content/triggers-2026-09.json`, 36 entries
  `{id, name, position_id, kind: 'card' | 'reference', trigger?, type?, allowTokens?, why}` — 16
  reference pages and 20 cards (17 techniques plus three "systems": Back Escape System → escape,
  Flanked Position → pass, The Underhook System → takedown). Drafted from each card's `notes_md`,
  checked per card by an answer-leak reviewer and a faithfulness/style reviewer, then as a set;
  no owner review (owner decision). `why` quotes the grounding notes line. The house style is
  the 43 owner triggers': 4–12 words, sentence case, the situation or the opponent's action
  from the learner's side, no leading When/If, no final period, never the technique's name, and
  opponent / they / their rather than a gendered pronoun (three drafts were edited to it).
- **Generator:** `scripts/content/gen-fill.ts` — `buildFillSql()` (pure, the migrate script's
  `sqlLit` escaping) writes `migrations/0006_content_fill.sql`
  (`npx tsx scripts/content/gen-fill.ts`; never after a remote apply, §14 — a fix-up is 0007:
  the CLI writes the file only when it is missing and REFUSES, exit 1, when the applied 0006
  differs from the source — `fillWriteAction`); comment lines strip quotes, semicolons and line
  breaks from names (`commentText`), so no name can end a `--` comment early;
  `applyFill()` is the same guarded fill over plain rows (verify.ts, the seed tests).
- **Guards, safe blind** (production data is never read first): one UPDATE per row, live rows
  only (`deleted_at IS NULL`), and only while the row still carries the `name` and
  `position_id` the entry was drafted for: a rename or a move keeps the id (§7 Library), and a
  trigger drafted and leak-linted against the old name, or for another position, must not land
  on it, so such a row is left as it is (asked by name until a trigger is set; `applyFill`
  applies the same test). **Reference rows keep the same guard, deliberately**: no trigger was
  drafted for them, but they were classified as the row they were (a renamed or moved row may
  have been repurposed), and the guard errs on the side that shows. A page left in the deck is
  asked by name and listed under **Give these a situation**, and the §14 step-5 recount reports
  it (fewer than 16 pages), while a card taken out of the deck by mistake would leave no trace
  in Review. Its way out is the editor's Review card switch. A card fills `trigger` only while it is blank, and `type` (a
  `CASE`) only while that is blank, and skips a row the owner already made a reference page. A
  reference row sets `type = 'reference'` only while its trigger AND its type are blank: a page
  the owner typed or gave a trigger stays a card. `blank(x)` = `TRIM(COALESCE(x, ''))` over
  space, tab, LF and CR — the ASCII whitespace of the app's `nonBlank`, so what SQL calls blank
  the app calls blank too (the converse fails only for other whitespace, NBSP, VT, FF …, where
  the fill skips the row: the safe direction).
- **Sync.** Each written row takes its own `updated_seq`, one above both `change_seq` and the
  highest techniques seq — distinct, consecutive, above any seq a device has seen — and the
  counter is raised to the highest written seq last, so a row is written before the counter
  covers it. `updated_at` is left untouched and no revision is written. It reaches every
  device: the Worker pulls `updated_seq > cursor` and bootstrap reads `change_seq` before its
  dump (§4), and the client writes every pulled row whatever its `updated_at` — it never
  compares it on a pull; only a pending local op on the same (table, pk) skips the row
  (echo-skip, §4). `tests/sync-engine.test.ts` runs a sync round over a mirror that holds the
  seeded local copies: the filled rows replace them, and a row with a pending edit keeps its
  local copy. A device's pending edit still wins: its op carries a newer `updated_at` and a
  base equal to the untouched one, so the server's strict-greater LWW overwrites the filled row
  with no conflict, no revision and no toast (run through `applyMutations` in
  `tests/content-fill.test.ts`). The edit replaces the whole row, so that card loses its
  drafted trigger and is asked by name (listed under **Give these a situation**) until a
  trigger is set — and a **reference row** edited that way loses the sentinel: the page is a
  review card again, asked by name and counted when due, until its Review card switch is
  turned off again (the same test runs it on General Principles, guard passing). An old
  bundle's Inbox merge onto a page does the same (§3). This is why the release counts the fill
  again after every device has synced (§14 step 5). Bumping `updated_at` instead would have
  made such an edit lose, with a revision and an "overwritten" toast for a human edit.
- **One unit.** Wrangler applies each migration file together with its `d1_migrations` row as
  one unit: locally one D1 batch, a transaction (wrangler 4.86 `executeLocally`); remotely one
  query, and a D1 database runs queries one at a time. So no sync request interleaves with the
  fill; the §4 lease does not cover migrations, and a seq reservation between two of its
  statements could reuse a fill seq. 0005 and 0006 in one apply are two such units, in order,
  on different tables.
- **Idempotent and re-runnable:** a re-apply matches no row and leaves the counter; on an empty
  database it is a no-op — which is what `migrations apply` meets on a fresh database, before
  the seed. So the file runs again after every seed: `npm run content:fill:local` (=
  `wrangler d1 execute matmind --local -y --file migrations/0006_content_fill.sql`, then the
  same for 0008, below) after every `npm run migrate`, which re-seeds; on a new remote database,
  the same `execute --file` after the seed (`docs/GUIDE.md`).
- **Comments carry no quote and no semicolon** (`commentText` drops them from the generated
  lines, and the header is worded without them): a splitter that does not skip comments cuts the
  file at the same places as wrangler's (wrangler's splitter and D1 both skip comments; the test
  runs a naive cut at every semicolon as well).
- **Tests:** `tests/content-fill.test.ts` — the zod shape, 36 = 20 + 16 and the 16 reference
  ids themselves (pinned by id: a card ↔ page swap is a deliberate test edit, not a
  regenerate), the style lint (a final dash counts as final punctuation), the answer-leak lint
  (a name word of 4+ letters repeated or inflected — the same first four letters, stands ~
  standing — or a 3-letter name word repeated as it is, tap / hip / DLR, outside a generic-word
  list and the entry's `allowTokens`; each rule shown failing on a bad example first), the types,
  the file byte-identical to `buildFillSql()`, wrangler's own statement splitter, seed + fill
  (every live technique a reference page or triggered, fronts unique per position, no summary
  gap), and the SQL on wrangler's own local D1 (`getPlatformProxy`, in memory with remote
  bindings off: the engine of `wrangler d1 --local`; the machine's Node 20 has no
  `node:sqlite`): guards (a renamed card and a moved page included), seqs, counter, re-apply,
  the empty database, the pull and the pending-edit LWW on a card row and on a reference row.
- **Standing's type vocabulary — the 0008 retag (owner decision 2026-10-09).** The set critic
  noted that the owner's own Standing rows typed three takedowns as `sweep` (Ankle Pick, Foot
  Sweep, Single Leg) while the fill types its two Standing cards `takedown` (Morote Seoi Nage,
  The Underhook System), so the graph's takedown colour and filter covered 2 of Standing's 5
  takedowns. The fill keeps the drafted types (0006 only fills blanks: it can never retag an
  owner row, and it is never regenerated). The owner decided the three are takedowns, and
  `migrations/0008_standing_takedowns.sql` retypes them: hand-written, one guarded UPDATE per
  row — live, still the same name, under `standing`, still `sweep`, so a row the owner already
  retyped, renamed or moved is left alone — with the fill's seq rule (its own `updated_seq`
  above the counter, the counter raised last, `updated_at` untouched, no revision): every device
  pulls the three rows, and a device's pending edit of one of them still wins the LWW (that row
  stays `sweep` until retyped in the editor). Idempotent, a no-op on an empty database, and
  re-run after every local seed by `npm run content:fill:local`. Its pure mirror is
  `applyRetag` (`scripts/content/retag-2026-10.ts`, read by verify.ts);
  `tests/standing-retag.test.ts` runs the SQL on wrangler's local D1 against it: the retag, the
  seqs and counter, the guards, a re-apply, the empty database, the pull and the pending edit.

## 13. Testing & verification

- `npm test` (vitest): sm2 golden parity + pythonRound half-even cases, foldSrs two-device
  interleave, canAdvanceSrs, sanitizeId parity (incl. `/`, `&`, `.`, leading digits),
  markdown/decision-tree fixtures from real notes, meta-edges, findChain weights, sync LWW /
  tombstone / echo-skip / replay pure logic, AI zod schemas accept/reject, SRS status
  precedence. Media feature: video URL parser matrix (`tests/video.test.ts` — every site's
  forms, starts kept in the canonical url, rejections, the canonical url a fixed point, the
  stored-link rule agreeing with the parser), the typed start grammar
  (`tests/video-time.test.ts`, every second of a day round-tripped), media
  schema/envelope contracts (the push shape-only — any provider string, any url string,
  a wider url passing an older client's check — and the lenient pull; the Worker's url rule
  in `tests/worker-sync.test.ts` and against a real D1), video UI markup
  invariants (no iframe or `<video>` before the tap, external anchors' rel, the start chip,
  the add form's helpers, YouTube's message reader; `tests/video-ui.test.tsx`), the live
  players (`tests/video-player.test.tsx`: the src frozen at the tap, the `listening`
  handshake with its origin and source checks, Start here with its Undo, a file's seek,
  sound-only and errors, Drive's hint, the edit form), the media edit writer
  (`tests/media-edit.test.ts`), video links against a real D1 with an older bundle's strict
  pull schema stalling then catching up after a reload (`tests/media-links-d1.test.ts`),
  graph hasVideo derivation, attach-picker candidates and the Capture banner per source,
  `buildVideosYaml`. Graph (Phase 1): `tests/graph-*.test.ts(x)` — reducer (every §2.3 row of
  the Phase 1 spec), effect runner and store binding (effect order, history pops, the
  tab-return URL, the worker fallback), skeleton golden, arrange, tiers, encoding, camera
  (free rect, occlusion, goals, `unparkViewport`), model, nodes, what stands around the map
  (`graph-dock`), keyboard, gestures, URL. The metro map: `tests/map-drawn.test.ts` (the closed map
  and its folds), `map-strip` (an open position), `map-lines` (the lines and the names, by the same
  functions the worker runs), `map-scene` (what is drawn for a state, and the layer mounted for
  real) and `map-search`, each over the test deck on four screens and over made-up arrangements;
  `tests/f6a-graph.test.ts` keeps the view-model / filter / lists /
  chain-route logic, and the check that no source file holds a raw NUL byte (git would diff it
  as binary; write `\u0000`). Learning loop (Phase 3): the situation layer, queue options and session
  insights (`tests/f5-review.test.ts`), the review card's front / back / grade flow
  (`tests/f5-review-card.test.tsx`), weeks on track, fading areas and the drill plan
  (`tests/f4-today.test.ts`, `tests/f4-today-screen.test.tsx`, the latter also the tab-bar badge
  and the weekly-target stepper), Rehearse's PETTLEP cadence, pause layer and countdown
  (`tests/f9-rehearse*.test.ts(x)`, legacy prompt parity included), the self-test
  (`tests/f6b-technique.test.tsx`), the kit's GradeRow / Reveal / CountUp / StatRing
  (`tests/kit-primitives.test.tsx`), `createSetting` (`tests/settings-store.test.ts`) and the
  copy rules — no loss wording, counts that agree with their noun, the curly apostrophe
  (`tests/copy-lint.test.ts`).
  Phase 5: the `graph_layout` contracts (`tests/shared-contracts.test.ts`) and
  `shouldArchiveRevision` (`tests/worker-sync.test.ts`); the D4 push rule per reducer site and
  the bootstrap-restored layout (`tests/graph-store.test.ts`); the effect runner's mirror-first
  order and the insert-only derived write (`tests/graph-store-binding.test.ts`); the
  `graph_layout` pk, echo-skip, the D13 backfill selector and the one-time layout catch-up
  (`tests/sync-engine.test.ts`); the synthetic perf graph
  (`tests/perf-synthetic.test.ts`); `masteryProgress` / `masteryLine` (`tests/srs.test.ts`,
  `tests/f5-review.test.ts`); the kit `ConfirmButton` (`tests/kit-primitives.test.tsx`); the
  heading outline and the layer badge contrast (`tests/f6b-technique.test.tsx`); the perf exit
  code, the S4 INP rule and the S3 / S5 / S6 baseline gate (`tests/perf-verdict.test.ts`); the
  `<main>` landmarks and page headings of the screens without a visible title
  (`tests/a11y-landmarks.test.tsx`, the Rehearse session's in `tests/f9-rehearse-screen.test.tsx`).
  Item 3: the 0006 content fill — its source's lints, the file pinned to its generator and the
  SQL run on wrangler's local D1 (`tests/content-fill.test.ts`, §12) — and the pulled-row rule
  it relies on (`tests/sync-engine.test.ts`).
  Dedup (§3 "One card per move per position"): the matcher over the real deck
  (`tests/dedup.test.ts` with `tests/helpers/dedupDeck.ts`, every repeat it must catch and every
  look-alike it must leave alone, the both-ends pair, the notes' new blocks, and — locally,
  when seed.json is there — the full seed with its fills); the Inbox plan and apply (each
  resolution, the questions, the rename gate, the apply guard's races,
  `tests/f8-inbox-dedup.test.ts`); their screen (`tests/f8-inbox-dedup-screen.test.tsx`); the
  editor's repeat line and "Add to it instead", live (`tests/f7-editor-dedup.test.tsx`); the
  capture index and the structure route through `createAiRoutes` with a fake D1 and model
  (`tests/worker-ai.test.ts`); the copy (`tests/copy-lint.test.ts`) and the tints' contrast
  (`tests/f4-design.test.ts`). The smoke's two dedup steps run the editor and a stubbed
  `/api/ai/structure` end to end. Find duplicates: the pairs, the verdicts and the judge's
  prompt, schema, filter and route through `createAiRoutes` with a fake model, the run with
  its batches and its certain merges (`tests/deck-check.test.ts`); merging two cards and its
  undo on the memory sync DB — the outbox ops, SM-2 rows deep-equal before and after, a full
  and a partial undo (`tests/card-merge.test.ts`); the kept pairs' route on a real local D1
  with its compare-and-swap (`tests/dedup-keep-pairs.test.ts`); the sheet's states, what the
  device keeps and the rendered content of every state (`tests/deck-check-screen.test.tsx`);
  the copy and the tint's contrast; merges and undos pushed through the worker's own
  `applyMutations` into a local D1 — two merges in one clock tick, a card stored ahead of this
  clock, a clock 10 minutes ahead (every instant clamped), a chain undone
  (`tests/card-merge-sync.test.ts`); the live sheet over the memory sync DB — a partial undo
  said, an undo turned back into its question, a chain undone from "Recently merged"
  (`tests/deck-check-live.test.tsx`). The smoke step "deck check: a repeat is merged for you;
  Undo brings both back" runs it against a stubbed `/api/ai/dedup`.
  Card steps (§10 amendment, §7 Steps / Library "Check formatting"): the layout reading on real
  legacy notes (`tests/notes-layout.test.ts`); the timeline's markup, the self-test's veils —
  no cue inside a mask, every answer in exactly one (`tests/f6b-technique.test.tsx`), the
  disc / chip contrast per tone in both themes (`tests/f4-design.test.ts`); the house format's
  rules, guards and advice with a golden fixture (`tests/notes-format.test.ts`) and 2,000
  seeded notes + the real deck against its promises (`tests/notes-format-fuzz.test.ts`); the
  matcher's read-only reading (`noteReadings`, `tests/dedup.test.ts`); the structure route
  formatting and the Inbox update rule (`tests/worker-ai.test.ts`,
  `tests/f8-inbox-dedup.test.ts`); `npm run notes:audit` (`tests/notes-audit-cli.test.ts`);
  the tidy writer, its refusals and undo, and `syncCompleted` (`tests/notes-tidy.test.ts`); the
  sheet's logic, every state, its design rules and the live sheet over the memory sync DB
  (`tests/format-check.test.tsx`). The smoke step "format check: Tidy puts the run card in the
  house format; Undo puts it back" runs it end to end; a11y scans `library-format-check`.
  AI format fix (§10 amendment, §6 `/api/ai/format`, §7 Library → Fix with AI): the word rule,
  the advice it applies, the gain and the request / answer (`tests/notes-fix.test.ts`); every
  tidy keeps the word rule on 2,000 seeded notes and the real deck
  (`tests/notes-format-fuzz.test.ts`); the route — its request pinned, the tidy around the model,
  the judged answer, the fresh retry, the best version, each failure — and the prompt, whose
  worked examples each keep the rule and clear their advice (`tests/format-route.test.ts`); the
  sheet's offers, holds (`heldByInbox` over the Inbox's own plan), Fix all's plan, the fixed
  state and its Undo, the line hunks, `fixCard` and the pool, every AI state of the body, and
  the live sheet — a fix and its Undo, a tidy then a fix then Undo, a changed word never
  written, a card changed during the call, Fix all two at a time without the held card, a 401,
  AI off (`tests/format-check.test.tsx`); its counts at 1 and 2 (`tests/copy-lint.test.ts`).
  The smoke step "format check: Fix with AI applies the advice, every word kept; Undo puts it
  back" runs it end to end with `/api/ai/format` stubbed; a11y scans `library-format-fix`.
  `tests/docs-contract.test.tsx` reads claims from this SPEC and the guide
  (`docs/GUIDE.md`) and checks them against the code; `tests/readme.test.ts` does the same for the
  README, the app's front page: its pictures, links, setup commands, numbers and promises.
- **A fresh copy** (2026-12-17, `tests/fresh-copy.test.ts`): `npm test`, `check` and `build` need
  neither `.dev.vars` nor the deck the legacy notes make (`scripts/migrate/seed.json`, gitignored);
  a clone with those folders hidden ran all 207 test files green, 22 tests skipped. The tests that
  want a deck of real size read the **test deck**, `tests/fixtures/test-deck.json`
  (`readTestDeck`, `tests/helpers/testDeck.ts`; `SEED` of `graphHarness.ts`): that seed with
  filler in place of every word written in it (technique notes, triggers and cues, position
  notes, concept descriptions), its markup kept (bullets, headings, bold labels, numbers, the
  branch words `If` / `When` / `Against` / `Otherwise`). The concepts' names are filler too
  (the id `sanitizeId` of the new name, the links following it), but for the five the tests name
  (`KEPT_CONCEPTS`). Every other field is as it was, so the golden skeleton did not move.
  `npx tsx scripts/content/gen-test-deck.ts` makes it again from the seed, the same each time. A
  test of that seed itself reads `seed.json` and skips without it (`it.skipIf(!existsSync(…))`).
  `tests/fresh-copy.test.ts` fails a test that reads `seed.json` or `seed.sql` without that skip,
  and a secret the Worker reads that `secrets.d.ts` does not declare. The browser checks below
  run on the seeded local D1, so only where the legacy notes are.
- `npm run smoke` (`scripts/smoke.mjs`, playwright-core + newest chromium under
  ~/.cache/ms-playwright, against `wrangler dev` with seeded local D1; since Phase 5 its
  browser helpers live in `scripts/lib/harness.mjs`, shared with the three harnesses below, and
  it first checks that the LOCAL D1 has `graph_layout` and `weekly_themes`, asking for the local
  migrations apply otherwise): boot → onboarding
  token → the weekly theme picked through the UI (the picker: the first 12 positions, so repeated
  runs in one week never drain the queue) → Today shows its queue count; review: reveal → grade
  → next, persisted across reload (the queue drops by one: the graded card was asked this
  week); every login waits on the week's sign ("Today’s reviews", `todayHero`), which
  exists in every state — a fresh profile may bootstrap before the first pick reaches it;
  graph (via `window.__matmindGraph`, a `VITE_SMOKE=1` build): >10 position nodes render, the
  first position tap leaves Map tier, tap expands + selects, a hardware-ordered click on a
  technique opens the non-modal sheet (`#id` + `?t=`, no `dialog:modal`) and moves the camera,
  a real click above the sheet closes it, back / Escape peel one layer, `#entry_to_slx`
  selects on a hash change and on a cold load, a position written by another client is placed
  and drawn, and at 1280 px the floating controls hit-test clear of the side panel; at
  840–874 px the Library pane head keeps every position name whole (no word split, one line
  when the pane holds it, the actions beside or under it as it fits); then the
  learning modes (steps 3b–3f): focus mode + its HUD, recall (masked names, the card, Got it →
  a `review_log` row with quality 4, Missed → 1, `advances` as applied to `srs_state`), a tour
  (reveal → finish → a `rehearsal_log` row with mode `'chain'`, the summary) and
  `?nav=tonight`, the quiz ("Where does …", a correct pick) and the mastery lens legend — Dexie
  read directly (`idbRows`), React Flow's error list empty after each; capture offline
  (CDP offline), after a Clear and its Undo → inbox item exists → back online syncs (the server's
  bootstrap dump holds the
  note and step 1's `weekly_themes` pick: migration 0007 and the push path, end to end); that
  note, discarded from Today's way to the Inbox, comes back by Undo, then from the Inbox's
  "Discarded" list; the Library's field opens a technique, and Back brings the words back;
  **offline reload** still renders
  Today (app-shell precache proof); share-target `/capture?text=hello&title=T` prefills
  merged draft (also while offline); manifest fetch has display/icons(192+512 maskable)/
  share_target.action; an update met in the middle of a deploy (§11; `scripts/lib/releases.mjs`, a
  server and a device of its own) is refused and the app still opens offline, the next check
  installs it, both windows left open say so, and only the one whose Reload is tapped reloads.

  **A finished smoke run leaves a production build in `dist/client`.** `npm run smoke`
  (`scripts/smoke.sh`) builds `dist/client` with `VITE_SMOKE=1`, the one artefact with the dev
  hooks (`window.__matmindGraph`, `window.__matmindDb`), and a bare `wrangler deploy` ships
  whatever `dist/client` holds (`npm run deploy` rebuilds first; a manual deploy does not). So
  when the run ends, passed or failed, the script rebuilds `dist/client` as a plain production
  build (`NODE_ENV=production VITE_SMOKE= vite build --logLevel warn`) and exits with the
  smoke's own code (or 1 when that rebuild fails); `graph:perf` (`scripts/graph-perf.sh`) does
  the same after its runtime half. Every production build — those two, `npm run build` (so
  `npm run deploy`) and `graph:perf:bundle` — clears `VITE_SMOKE`: an empty value beats an
  exported shell variable and `.env.local` alike (Vite's `loadEnv`), so neither can turn it into
  a smoke build (adversarial review round 2). Every build, the smoke ones included, also pins
  `NODE_ENV=production`: Vite follows `NODE_ENV`, so a shell or a `.env` file holding
  `development` made `vite build` ship React's development build and the DEV-only warnings
  (adversarial review round 4). The shell scripts pass npm's appended arguments on
  (`npm run graph:perf -- --rebaseline` reaches the runtime half); `graph:perf` takes that one,
  and any other argument fails the run with 1 before it builds anything, as `scripts/graph-perf.mjs`
  refuses anything but one mode (and the runtime's `--rebaseline`): `-- --bundle-only` once
  measured the smoke build as the production artefact (adversarial review round 3). Without the
  `--`, npm takes the flag as its own config and hands the script `npm_config_<name>` instead
  (trimmed; a lowercase `false` or `null` arrives empty, `undefined` leaves it unset), set by any
  value but an empty one or `false`, `0`, `no`, `off` or `null` in any case:
  `npm run graph:perf --rebaseline` (or `--rebaseline=1`) re-baselines all the same, and
  `--bundle-only` fails before any build (rounds 4 to 6: both used to be dropped silently, and
  `--rebaseline=no` re-baselined). Any other flag given that way, a misspelt one included,
  arrives as an `npm_config_<name>` the script cannot tell from npm's own config: the run goes
  ahead without it. The argument check above holds for what follows the `--`.
  `tests/harness-scripts.test.ts` runs all of it against stubs. The trade-off: one more production build per run (vite reports about 6 s), and
  the smoke artefact is gone afterwards, so a re-run is `npm run smoke`, never `node
scripts/smoke.mjs` alone. The one way a smoke build stays behind is a run killed mid-way
  (Ctrl-C), which skips the rebuild: deploy with `npm run deploy`. The hooks themselves are
  gated on the build's MODE (`'development'`, vitest's `'test'`, or `VITE_SMOKE === '1'`), never
  on `DEV`, which follows `NODE_ENV`: a shell or a `.env` file holding `NODE_ENV=development` once
  made a plain `vite build` hooked (and 9812a02's `'development'` alone turned the hooks off
  under vitest, where the overlay tests read the Wedges render counter). And vite.config.ts
  `devHookGuard` fails any build that is not a smoke build and still carries `__matmindDb` or
  `__matmindGraph`, so `npm run build` and `npm run deploy` stop rather than ship one
  (adversarial review round 3).
  The alternative, a guard that fails `wrangler deploy` on a smoke build, would have to be
  wrangler's custom `build.command`, which also runs before every `wrangler dev` (the smoke and
  the three harnesses) and `wrangler types` (`npm run check`).

- **`npm run graph:perf`** (Phase 5, `scripts/graph-perf.mjs`; per phase, never in `smoke`).
  It uses two artefacts, never one (D16). `npm run graph:perf:bundle` does a plain
  production `vite build` and `--bundle-only`: it gates the graph load path and the fallback
  caps (Bundle, below; the numbers in `scripts/perf/budgets.mjs`), prints the gzip / brotli
  sizes, the lazy graph chunks it reports, the `GraphScreen` css and the precache delta, and
  fails when any production chunk contains `__matmindDb`, when `xyflow-*.js` carries the
  class name of a React Flow component MatMind never renders
  (`react-flow__minimap|background|resize-control|controls`: dead code
  `xyflowTreeShaking()` should have dropped), or when the lazy boundary breaks: a reported or
  fallback chunk reached through `GraphScreen`'s static imports would load with the map,
  uncounted (the walk must also reach `xyflow`, so a walk that finds nothing fails too). A
  gated, fallback or reported chunk missing from the build stops it with an error, and the
  run's bundle block is written empty, so `--runtime` refuses instead of re-gating an older
  one. `graph:perf` then builds the separate `VITE_SMOKE=1` artefact and runs `--runtime`
  (and, like the smoke, rebuilds the production artefact when that half ends):
  - it logs in and writes a 300-node synthetic graph into the Dexie mirrors through the
    `window.__matmindDb`, which no production build has (`src/app/db/devHook.ts`, gated on MODE
    `'development'` or `'test'`, or `VITE_SMOKE === '1'`). The graph
    (`scripts/perf/synthetic.mjs`) has 40 positions,
    260 techniques, ≈ 364 edges, every SRS bucket and `perf_*` ids. Nothing is queued, and
    `/api/*` is blocked once the map is ready;
  - the dagre skeleton lays out the 40 positions, then six scenarios run at 4× CPU throttle:
    S1 pan, S2 zoom through both tier boundaries (in past Detail and out past Map, twice:
    `S2_WHEEL_CYCLES`), S3 expand 5 positions, S4 tap-to-sheet (a real click), S5
    auto-arrange and S6 filter ("hook", 80 matches);
  - frame times are in-page rAF deltas, snapped to whole vsync counts (the raw histogram is
    kept); INP comes from an `event` PerformanceObserver; the counters are CDP
    `Performance.getMetrics` deltas.

  **Budgets (plan §7 as amended by D9 / OQ5).** At 60 Hz a perfect run's median frame IS one
  vsync, 16.67 ms, so plan §7's `median < 16.7 ms` fails on rounding alone. The gate is, for
  S1 and S2: median ≤ 17.0 ms, p95 ≤ 33.4 ms (2 × vsync), and at most 5 % of frames over
  2 × vsync. S4's INP (tap-to-sheet) must be measured and stay under 200 ms: a run with no
  Event Timing entry for the click FAILS (`inpPasses`), since that click runs far over the
  observer's 16 ms threshold at 4× throttle, so no entry means no measurement, never a fast
  tap. On the production artefact, the graph load path (`GraphScreen` + `xyflow`) must be
  ≤ 280 KiB (286 720 B), `dagre` ≤ 50 KiB and `skeleton.worker` ≤ 50 KiB (Bundle, below:
  owner decisions 2026-09-28 and, for the two caps, 2026-09-29).

  **Baseline (spec §2.6).** S3, S5 and S6 have no absolute budget; they are gated against the
  `baseline` block of `scripts/perf/last-run.json` (`regressionChecks` in
  `scripts/perf/verdict.mjs`). Each must record frames on every run. Against the baseline,
  compared in whole vsyncs: the median may not grow by a vsync; p95 may grow to 1.5 × the
  baseline's vsync count (at least + 1 vsync); the share of frames over 2 × vsync may grow by
  5 points, or by two frames of the run when that is more (S5 records about 20 frames, S6
  about 50); INP, when both runs have one (S6's typing), may grow to 1.5 × the baseline or by
  50 ms. The first run has no baseline, so it only reports these three, and it becomes the
  baseline when every check but the bundle size budgets passed. The baseline is sticky: a
  later passing run replaces it only when it came from another chromium revision or throttle
  rate (that run only reports, too) or on request after an accepted change:
  `GRAPH_PERF_REBASELINE=1 npm run graph:perf` (or `npm run graph:perf -- --rebaseline`). A failing run never
  becomes the baseline, so a regression cannot creep in run by run. `--bundle-only` carries
  the block over when it rewrites the file. The file is gitignored, so a fresh clone starts
  report-only.

  Any breach exits non-zero (`scripts/perf/verdict.mjs`): 2 when bundle size budgets (the load
  path, a fallback cap) are the only failed checks, and 1 for anything else (a frame or INP
  budget, a baseline regression, the dev hook, dead code, the lazy boundary, a stale bundle
  block, a harness error). A size breach therefore cannot hide a runtime regression (the split
  kept by the owner decision of 2026-10-09). (The two
  codes date from Phases 2 to 5, when plan §7's 260 kB budget failed every run.) The run is
  written to `scripts/perf/last-run.json`, and a failure to `scripts/perf-failure.png` (both
  gitignored).
  **Caveat (R14):** 4× CPU throttling in headless desktop chromium is a proxy for plan §5.3's
  Pixel-6-class phone, not parity (no GPU, thermal or compositor parity). The harness is a
  regression gate against that baseline and the absolute budgets; the real phone stays in the
  device checklist.
  At 46d3c9c every runtime budget passes:
  - S1 pan: median 16.7 ms, p95 16.7 ms, 0.0 % dropped;
  - S2 zoom: 16.7 ms, 33.3 ms, 4.3 % dropped. This is marginal: S2 has about 70 samples, so
    one frame moves the ratio by about 1.4 %, and runs range from 2.8 % to 4.5 %;
  - S4: INP 176 ms (152–176 ms over runs);
  - reported only: S3 p95 50.0 ms / 5.8 %, S5 p95 100.0 ms / 9.1 %, S6 p95 16.7 ms / 3.7 %
    (INP 32 ms).

  That run still failed on plan §7's graph-chunk budget alone, so it exited 2, as every run did
  until the owner decision of 2026-09-28 re-based that budget on the load path (Bundle, below).

  After the perf-a11y round-1 fix (the INP rule and the baseline gate): the first run set the
  baseline (S1 16.7 / 16.7 ms / 0.0 %, S2 16.7 / 33.3 ms / 2.7 %, S4 INP 160 ms; S3 16.7 /
  50.0 ms / 6.3 %, S5 16.7 / 116.7 ms / 9.1 %, S6 16.7 / 33.3 ms / 4.1 % with INP 40 ms).
  Three more runs were gated against it (10 checks each) and passed, exiting 2 on the bundle
  alone; a baseline tightened by hand made the next run exit 1 and stayed in place.

  Plan-audit perf regression (after the 13 audit commits 2fd9e0b..b0e5be1, runs failed S4 INP
  and S2). Interleaved A/B benches (fresh page loads, same flow) and CPU profiles of the click:
  - S4: 588856a's fans clear their lower-id neighbours' discs, placed recursively, and every
    `buildModel` / `buildGeometry` built a fresh fan index, so a tap placed the neighbourhood
    twice (+12–20 ms INP at 4×). Fixed by `fanIndexFor`, one index per (view, layout) (§7);
  - S2: no code regression (within noise). Its failures tracked the machine: on battery in the
    low-power platform profile, 2fd9e0b itself failed S2 or S4 in 1 of 3 runs, where it passed
    on mains. For headroom, `--zoom` moved off the `.react-flow` root onto the viewport layers
    that read it (`zoomHosts`): the edge SVG (~45 % of the map's elements at Map tier) is no
    longer restyled on every wheel / pinch frame (S2 style recalc −25 %, main thread −7 %).

  Backlog sweep (2026-10-09, fdedf2d, on mains, `balanced`; the first runtime pass since review
  #8, with S2 at two wheel cycles): every budget met, 10 baseline checks passed. S1 16.7 /
  16.7 ms / 0.0 %, S2 16.7 / 16.7 ms / 3.3 %, S4 INP 120 ms; reported S3 16.7 / 33.3 ms /
  4.4 %, S5 16.7 / 66.7 ms / 5.9 %, S6 16.7 / 33.3 ms / 3.9 % (INP 24 ms); the load path
  275,281 B, 11,439 B to spare.

  After adversarial review rounds 6 to 27 (2026-10-11, 877d70f, on mains, `balanced`): every
  budget met, 10 baseline checks passed. S1 16.7 / 16.7 ms / 0.0 %, S2 16.7 / 16.7 ms / 3.3 %,
  S4 INP 120 ms; reported S3 16.7 / 33.3 ms / 3.8 %, S5 16.7 / 50.0 ms / 5.9 %, S6 16.7 /
  33.3 ms / 3.9 % (INP 24 ms); the load path 280,297 B, 6,423 B to spare.

  With the metro map (the UX redesign's graph, 2026-12-16, on mains, `balanced`): every budget
  met. S1 16.7 / 16.7 ms / 0.0 %, S2 16.7 / 16.7 ms / 0.0 %, S4 INP 112 ms; reported S3 16.7 /
  50.0 ms / 6.0 %, S5 16.7 / 16.7 ms / 4.3 %, S6 16.7 / 33.3 ms / 3.3 % (INP 32 ms), which are
  the new baseline: the one before came from chromium 1243, this run from 1248. The load path
  285,309 B, 1,411 B to spare. S4 now taps a technique of the last opened position, close up:
  the map stops zooming where names are whole, which is no longer the Detail tier.
  - The first run failed S4 with 208 ms, in style recalculation alone (111 ms a tap, 62 before).
    Three things restyled the whole map: every line was written again with each render (an
    attribute set to the value it has restyles its element all the same); `--toast-lift` and
    `--g-free-bottom` changed on `<html>` and on the stage, and every element under them inherits
    a custom property; and React Flow's pane changes its cursor at each press and each release,
    which is inherited too. Now `draw` writes only what changed, a value that changes with a tap
    goes on the one element that reads it, and the viewport has a cursor of its own: 20 ms a tap.

  S2's sample (2026-10-09 tooling round): every S2 number above is one wheel cycle, about 70
  frames, where one dropped frame moved the ratio by about 1.4 % against the 5 % budget (each
  cycle carries two tier-flip drops, plus 0–2 others). S2 now wheels through the tiers twice
  (`S2_WHEEL_CYCLES = 2`): about twice the frames, so one frame moves the ratio by about half
  as much, and a breach takes about twice the stray drops. The budget is unchanged, and the
  second cycle repeats the first's work on a page already warm. The two-cycle numbers are the
  runs above from fdedf2d on (3.3 % at fdedf2d and at 877d70f). S5 is not re-sampled: its p95 is its worst
  frame at 19 frames or fewer and its second worst from 20 on, so one frame more or less moves
  it between about 117 and 200+ ms against its baseline.

- **`npm run a11y`** (Phase 5, `scripts/a11y.mjs --strict`; per phase, never in `smoke`).
  axe-core 4.13 is injected into the smoke's chromium, against `wrangler dev` and the local
  D1. The script logs in, lets the app-start sync finish, then aborts `/api/*`, so its
  fixtures and grades stay in its throwaway profile. It runs 98 targets × 6 passes = 588 scans
  (listed in §8 Accessibility). It fails on any serious or critical violation, and on any
  `meta-viewport`, `landmark-unique`, `page-has-heading-one` or `heading-order` violation,
  unless the allowlist covers it; and on any scan without a rendered `h1` or with other than
  one rendered `<main>`, or with a control lost on its ground (its own structure checks, which
  no allowlist covers). The allowlist
  lives in the script and is a closed set: the §8 rows, plus `thirdParty: true` entries whose
  every failing node is third-party markup. First-party findings are fixed. `--report` (or no
  flag) prints the same and exits 0. `--shots <dir>` also saves what each scan saw, at 2x
  (`<dir>/<pass>/<target>.png`, plus `.full.png` for a page that scrolls): the before / after
  pictures of a visual change, kept in a gitignored `*.local` folder. `--passes <name,name>`
  runs only those passes; the gate is a run without it.
  It needs a built `dist/client` (production or `VITE_SMOKE`); it builds nothing. Results go
  to `$TMPDIR/matmind-a11y-last-run.json`, and a failure shot to
  `$TMPDIR/matmind-a11y-failure.png`. At 46d3c9c: 50 scans, 0 blocking, 0 allowed, 10
  warnings. After the perf-a11y round-1 fix: 75 scans, 0 blocking, 0 allowed, 0 warnings. With
  item 3's five targets (review round 1): 90 scans, 0 blocking, 0 allowed, 0 warnings. With
  review round 2's five (name-first back, skip toast, the `?ids=` and `?position=` empty states,
  the Inbox reference append): 105 scans, 0 blocking, 0 allowed, 0 warnings. With the weekly
  theme's four (the picker, the new-week and no-theme prompts, Review's pick prompt): 117 scans,
  0 blocking, 0 allowed, 0 warnings. With the forced-Light path and the two 1280 × 800 desktop
  passes (backlog sweep, 2026-10-09; on a desktop the graph-sheet target waits for the side
  panel): 234 scans, 0 blocking, 0 allowed, 0 warnings. With the duplicate check's three (the
  settled Inbox entries, the question with Apply waiting, the editor's repeat line;
  2026-10-20 — the repeat line's action is a secondary button, as a ghost's accent ink read
  4.46:1 on the warning tint in light): 252 scans, 0 blocking, 0 allowed, 0 warnings. Find
  duplicates (2026-10-20) added `library-deck-check` (the sheet with a merge for the user, a
  question and the AI out of reach): 258 scans, 0 blocking, 0 allowed, 0 warnings. Off the
  mat (2026-10-26) added eight (the week with a done session's log, "Why this exercise", the
  settings sheet, the timer running and finished, Progress, Compete at D-10, the competition
  form; the "Why" sheet opens over the scrolled week, so it takes the tab-bar exclusion "Find
  duplicates" takes): 306 scans, 0 blocking, 0 allowed, 0 warnings. Video links (2026-10-29)
  added `technique-video` and `technique-video-edit` (every kind of card and a timed paste;
  a file that can't play and an open edit form — a scan never opens a real YouTube or Drive
  player): 390 scans, 0 blocking, 0 allowed, 0 warnings. Fix with AI (2026-11-03) added
  `library-format-fix` (a card the AI fixed with its change shown, a fix refused for a changed
  word, a card an Inbox capture goes into): 396 scans, 0 blocking, 0 allowed, 0 warnings.
  The UX redesign's baseline (2026-12-16) added `rehearse-setup` and the graph's eight mode
  states; they found the lens legend side-scrolling out of a keyboard's reach on a phone (half
  its entries hidden), and it wraps since: 450 scans. The look added the structure check for a
  control lost on its ground; the search its four states (474 scans); the metro map seven more
  (a position's card, the search's results, a path, an answer given in recall, in a quiz and in
  a tour, the arrange bar). Their first run blocked on one thing, in both desktop passes: the
  Tools panel had no title, so its groups' headings were two levels under the page's
  (`heading-order`); it has one for a screen reader since. 516 scans, 0 blocking, 0 allowed,
  0 warnings. Filing and finding brought them to 96 targets. Two runs stopped on real defects:
  the Library's list column carried the name of its own first section (`landmark-unique`), and
  the quiz opened with no position in sight when one held 164 cards, because the map's overview
  centred on that long line; the overview now keeps the frame that holds the most positions.
  576 scans, 0 blocking, 0 allowed, 0 warnings. Off the mat, the Rules and the whole-app pass
  brought them to 98; one run stopped on a real defect again: the division sheet opened at half,
  its Save under the fold and out of reach. 588 scans, 0 blocking, 0 allowed, 0 warnings.
- **`npm run screenshots`** (Phase 5, `scripts/screenshots.mjs`; manual only, because it
  rewrites committed binaries). It regenerates fifteen PNGs in `docs/screenshots/`: `today.png`,
  `today-light.png`, `graph.png`, `map.png`, `review-front.png`, `review.png`, `rehearse.png` and
  `rehearse-2.png` to `rehearse-4.png` (the four phases), `offmat.png` and `offmat-timer.png` (Off
  the mat's week and its HIIT timer, since 2026-10-26), `rules.png`, `capture.png` and
  `inbox.png`. They are 393 × 851 CSS px at DPR 2, so 786 × 1702 (DPR 2 kept by the owner decision
  of 2026-10-09); `map.png` is a desktop's 1440 × 900, at DPR 2 too. The runs are deterministic:
  - the page clock is pinned: Playwright's clock at Thursday 1 October 2026, 18:30
    Europe/Paris, en-US;
  - the SRS state and review history are a fixture the script writes into its own throwaway
    profile's Dexie, never into the D1 or a seed file, so the map shows every mastery level,
    some cards due and two areas fading — and so is Off the mat's week (Tuesday's 4×4 and
    circuit done with their log, a weigh-in, a competition at D-10);
  - the cards the smoke and the a11y pass leave in a used local D1 (ids `smoke_…`, `a11y_…`) are
    dropped from that profile, so no picture depends on past runs;
  - the note `inbox.png` shows as a proposal is a fixture too, written by hand to the structure
    prompt's rules (§6: the note's own words, nothing invented), so no picture costs an AI call;
  - `graph_layout` is cleared, so the map is the deterministic skeleton;
  - after bootstrap a stub answers `/api/sync`, so the sync has nothing to say on Today and
    nothing reaches the D1;
  - reduced motion is on, and the Rehearse countdown and the HIIT timer are stepped on a
    paused clock (the timer paused again before leaving, so no toast reaches the next shot).

  Two consecutive runs are byte-identical. It needs a built `dist/client` and the seeded local
  D1. The other PNGs in `docs/screenshots/` (`graph-v2-*`, `learning-loop-*`) are hand-run
  records from Phases 1–3, indexed in `docs/graph-v2-checklist.md`.

- **`npm run readme:art`** (`scripts/readme-art.mjs`, 2026-12; manual only, after `npm run
screenshots`, whose PNGs it frames). It draws the README's pictures in `docs/readme/`, never
  edited by hand:
  - `hero.svg`, the banner: the two strokes of the M (`public/icon.svg`) run on and become a
    metro map, and a train rides from Half Guard to Back Control. GitHub shows it in an `<img>`,
    so it carries its font and moves with CSS and SMIL, no script. Its lines are drawn as they
    end up, so a viewer that plays nothing shows the whole map; under reduced motion it is still;
  - `stop-1-capture.webp` to `stop-4-rehearse.webp` and `aboard.webp`, the posters: the real
    screens under station signs on one line, at 2560 px, as a shorter phone would show them:
    the rows a poster leaves out are empty, scrolled past or under a bar;
  - `button-get.webp`, the button to the setup, a station sign too.

  The colours are read from `tokens.css` (dark). Two consecutive runs are byte-identical, and the
  set stays under 1.5 MB.

- **Bundle** (graph load path ≤ 280 KiB, fallback caps; `scripts/perf/budgets.mjs`). **Owner
  decision (2026-09-28): "cut code + honest budget".** The avoidable bytes were cut, then the
  budget was re-based on the graph load path at its measured size plus a small margin. This
  supersedes plan §7's "graph chunk ≤ 260 kB" and the Phase 5 spec's OQ4 set (`xyflow` +
  `dagre` + `GraphScreen`), which no build of the React Flow map met: the load path was
  266.5 kB at the Phase 1 flip and 310.99 kB at 7cae115 (Phase 2), and the OQ4 set 358 665 B at
  46d3c9c (Phase 5); `docs/graph-v2-checklist.md` keeps those tables. Every number below is
  bytes of a plain production `vite build`, minified and uncompressed unless it says gzip, and
  KiB = 1024 B.
  - The cut, three commits: 88250a2, `xyflowTreeShaking()` in vite.config.ts (MiniMap,
    Background, Controls and NodeResizeControl leave `xyflow`); c1a6310, static `nameOf` /
    `chainPick` and the `learn/tourPlan` split (the groundwork, +31 B); d57b92d, the mode-slice
    registry (the tour, quiz, recall, lens and bloom slices, with `learn/grades`, `learn/quiz`
    and `learn/tourPlan`, move to the lazy `modeSlices` chunk).
  - Before (0f4638b) → after (d57b92d), per chunk:
    - `GraphScreen` 132 104 B → 112 752 B (−19 352 B);
    - `xyflow` 182 185 B → 163 292 B (−18 893 B);
    - **load path** (`GraphScreen` + `xyflow`) 314 289 B → **276 044 B** (−38 245 B; gzip
      104 313 B → 92 227 B);
    - `dagre` 47 554 B and `skeleton.worker` 48 611 B, unchanged;
    - the OQ4 set (the load path + `dagre`) 361 843 B → 323 598 B.
  - The rule: the load path is what the map needs before it can draw, `GraphScreen` +
    `xyflow`, summed. Its budget is `budgetFor(measured) = ceil(measured × 1.03 / 5120) × 5120`:
    the load path measured at the decision's sha plus 3 %, rounded up to a whole 5 KiB. For
    276 044 B at d57b92d that is **280 KiB (286 720 B)**, 10 676 B of headroom. The budget moves
    only with a new recorded decision: a new `DECISION` in `budgets.mjs`, and this bullet with
    it.
  - Caps, each gated on its own and never summed with the load path: `dagre` ≤ 50 KiB
    (51 200 B), fetched on the main thread only when the layout worker cannot run, and
    `skeleton.worker` ≤ 50 KiB (51 200 B), that worker, with its own copy of dagre. Owner
    decision 2026-09-29 (PR #7 review): each cap is the load path's rule over the chunk's own
    measurement at ba0e585, `budgetFor(measured)` (47 554 B → 51 200 B, 3 646 B of headroom;
    48 611 B → 51 200 B, 2 589 B), recorded as `FALLBACK_DECISION` in `budgets.mjs`, and moves
    only with a new one. The hand-picked 60 KiB / 64 KiB caps before it left 29–35 % of
    headroom, room for an accidental import into the layout worker to pass unseen.
  - Reported, not budgeted: the lazy graph chunks, fetched after the map. At d57b92d:
    `modeSlices` 21 873 B, `GraphModes` 42 566 B, `GraphKeys` 7 719 B, `QuickNav` 10 879 B,
    `ToolbarMenu` 2 403 B, `FilterSheet` 3 004 B, `TechniqueSheet` 2 048 B, `PositionSheet`
    1 316 B, `LongPressMenu` 1 897 B and `skeleton` 1 726 B. `graph:perf:bundle` prints each
    one, and fails when one is missing or reached through `GraphScreen`'s static imports, so
    no chunk leaves the count quietly.
  - Not counted: the chunks shared with other screens that `GraphScreen` also imports
    statically (motion/react, the kit `Sheet`, `repo`, icons). They are app code that other
    screens load too. `graph:perf:bundle` lists each with its size, so graph code that leaves
    `GraphScreen` for one of them shows next to the gated numbers: `shared/graph.ts` did at
    b4d42ac, when `screens/technique/techniqueLogic.ts` started importing it. It now ships in
    `graph-*.js` (2 847 B), and `GraphScreen` is about 2.3 kB smaller than the decision measured.

  At d57b92d `npm run graph:perf:bundle` passes: the load path is 276 044 B (269.57 KiB;
  92 227 B gzip, 80 879 B brotli) against 286 720 B, `dagre` and `skeleton.worker` are under
  their caps, and the dead-code and lazy-boundary checks are clean. `GraphScreen` css
  34 137 B; precache 107 entries / 1976.96 KiB by the build log's count (105 / 1991.58 KiB at
  0f4638b).

  With the metro map (the UX redesign's graph, 2026-12-16) the load path is 285 309 B
  (278.62 KiB; 97 656 B gzip), 1 411 B under the budget: `GraphScreen` 122 025 B, 3 886 B more
  than at 56e618f, and `xyflow` 163 284 B. The new drawing took the room React Flow's edges left
  (`TaperEdge`, `MetaEdge`, the fans and the label pass are gone), and everything the map can
  draw without is behind a tap or a worker. Reported at the same build: `lines.worker` 10 694 B,
  `modeSlices` 36 563 B, `GraphModes` 43 904 B, `GraphKeys` 7 613 B, `QuickNav` 11 835 B,
  `MapSearch` 5 074 B, `MapTools` 5 504 B, `FilterSheet` 3 207 B, `TechniqueSheet` 2 658 B,
  `PositionSheet` 2 080 B, `LongPressMenu` 2 127 B, `skeleton` 1 897 B and `plan` 10 221 B.
  - `lines.worker` decides where the lines and the names go. It starts with the map, but the map
    does not wait for it: the stations are drawn and answer a tap before its first plan, and the
    lines come in with it. So it is reported beside `skeleton.worker`, not summed into the load
    path.
  - `plan` is the same planner on the main thread, fetched only where a worker cannot start.
  - `GraphScreen` css 22 869 B (34 220 B at 56e618f).
  - After the review's fixes (2026-12-17: the stretch, Arrange during a rehearsal, the quiz
    card's keys, the type-ahead lists) the load path is 285 917 B (279.22 KiB), 803 B under
    the budget: `GraphScreen` 122 633 B, `xyflow` 163 284 B unchanged. After the second round
    (the stretch when Arrange ends, Arrange over a recall card) it is 286 239 B (279.53 KiB),
    481 B under: `GraphScreen` 122 955 B; the sideways card's icon rule is in the `GraphModes`
    css, off the load path. The third round (the seconds stepper, search, Capture) left it
    unchanged.

- **Entry chunk** (the app shell: the `index-*.js` that `index.html` loads before any screen,
  plus the `react-vendor` chunk it modulepreloads, 222.92 kB (69.39 kB gzip)). No budget is
  set for it; the numbers are recorded so a change that pulls a screen's code into the shell
  shows up. Follow-up A6 (a3abcdd) took the tab bar's due count out of `todayHooks`: the tab bar
  imports `screens/today/useDueCount.ts`, which imports only Dexie and `dueCount.ts` (whose own
  imports are types only, plus — since item 3 — the import-free `shared/reviewCard.ts`, a few
  dozen bytes: which techniques are cards at all, §3), so `todayLogic`, `todayHooks` and
  `situation` are lazy chunks, not shell code (`tests/docs-contract.test.tsx` walks the static
  imports from `main.tsx`).
  Measured with `npx vite build` (vite's reported sizes):
  - before A6, at c5bff34: **272.49 kB min (89.52 kB gzip)**;
  - after A6, at a3abcdd: **261.76 kB min (85.70 kB gzip)**, 10.73 kB (3.82 kB gzip) smaller;
  - at c071892 (follow-up B; follow-up C changes only docs, tests and comments): **262.02 kB
    min (85.80 kB gzip)**, 0.26 kB (0.10 kB gzip) more than after A6 — the kit `PriorityBadge`
    (B3), which ships with `Badge.tsx`, a tab-bar import.

  The lazy chunks at c071892: `todayLogic` 7.21 kB, `situation` 1.33 kB (0.97 kB before B4's
  `triggerClause`) and `todayHooks` 0.95 kB. Precache 92 entries / 1929.52 KiB.

  Phase 4 (P4-T1..T8) left it at **273.86 kB min (90.05 kB gzip)** at a68f251, 11.84 kB
  (4.25 kB gzip) more than at c071892: P4-T1's toast contract and the text-size / haptics
  stores (+3.48 kB) and P4-T2's shortcut registry, scroll restorer and page-crossfade wiring
  (+7.56 kB); every later task moved it by less than 1 kB. The review follow-ups then left it,
  at 4eaebb5: **273.94 kB min (90.06 kB gzip)**, 0.08 kB (0.01 kB gzip) more than at a68f251
  (the toast's exit depth in, the tab links' `aria-keyshortcuts` out); follow-up B-docs-tests
  changes no shell code (the same `index-*.js` hash, rebuilt). The motion-backed pieces of the
  shell — the tab pill and the shortcuts sheet — stay lazy chunks: a `motion.*` component in
  shell code would pull all of motion/react into the entry (+44 kB gzip, measured). Precache
  103 entries / 1977.85 KiB (1976.39 KiB at a68f251).

  Phase 5 left it at 46d3c9c: **274.68 kB min (90.24 kB gzip)**, 0.74 kB (0.18 kB gzip) more
  than at 4eaebb5:
  - the `graph_layout` schemas (P5-T1): +0.23 kB;
  - the D13 preflight registration (P5-T2): +0.47 kB. `App.tsx` imports `repo` lazily inside
    the preflight, so the backfill stays in the 12.91 kB `repo` chunk; a static import measured
    +12.89 kB on the entry;
  - the kit `ConfirmButton` (P5-T7): +0.04 kB. It has its own shared 0.66 kB chunk.

  Precache 104 entries / 1982.30 KiB. The Phase 5 review fix then adds 0.65 kB (0.15 kB gzip),
  the sync engine's one-time layout catch-up: **275.33 kB min (90.39 kB gzip)**; precache 104
  entries / 1983.12 KiB.

  The weekly theme (owner decision 2026-10-08) left it at **280.27 kB min (92.10 kB gzip)**,
  4.29 kB (1.41 kB gzip) more than at cc34013 (275.98 kB min, 90.69 kB gzip): the tab bar's
  queue count reads the theme rule — `dueCount.ts` → `shared/weeklyTheme.ts` → the import-free
  `day.ts` / `ids.ts` (§2) — and the shell's sync layer carries the `weekly_themes` contract
  (its schemas, Dexie v5, the per-table catch-up). The picker and its copy stay out of it: a lazy
  `WeeklyThemePicker` chunk behind `LazyWeeklyThemePicker`, loaded on the first opening. Its
  third and fourth reviews added 0.62 kB of that (0.14 kB gzip): the wall clock's heartbeat and
  input catch-up, and the sheet's focus watch. Precache 111 entries / 2005.62 KiB (109 /
  1986.05 KiB at cc34013). Its fifth review left it at **281.82 kB min (92.67 kB gzip)**,
  1.55 kB (0.57 kB gzip) more: ONE wall clock for the app (module state, its wake requests,
  the badge's wake at the next theme card due) in place of one per call, with the input
  catch-up gone, and the sync engine's refold of a technique with a review not pushed yet.
  Precache 111 entries / 2008.68 KiB.

  Off the mat (migration 0009) left it at **287.24 kB min (94.78 kB gzip)** at 3e20dd3, 4.49 kB
  (1.74 kB gzip) more than at a50432e (282.75 kB min, 93.04 kB gzip, the release before it):
  the shell's sync layer carries the `offmat_entries` contract — the strict row check
  `isOffmatEntryText` with its key registry and bounds (`shared/offmatEntry.ts`, through
  `schemas.ts`), Dexie v6, the per-table catch-up — with `day.ts`'s week arithmetic, the three
  haptic patterns and the `g w` chord. The screen, the timer and its audio, the charts, the
  research texts and Today's card stay out of it (lazy chunks; `tests/offmat-today-card.test.tsx`
  walks the card's imports, which reach no timer, chart or research text). The graph's load
  path grew 99 B to 281 250 B (274.66 KiB, 5 470 B under the 280 KiB budget; 281 151 B at
  a50432e), all in `GraphScreen`'s preload map, which now names two icon chunks Off the mat
  shares (`rotate-ccw`, `circle-alert`): no graph code changed. Precache 128 entries /
  2288.07 KiB (118 / 2123.07 KiB at a50432e).

  The Rules section (migration 0010) leaves it at **289.60 kB min (95.63 kB gzip)**, 2.36 kB
  (0.85 kB gzip) more than Off the mat's release: the sync layer carries the
  `rule_review_log` contract (the strict row check and its predicates, `shared/rules/answer.ts`
  through `schemas.ts`), Dexie v7, its catch-up flag, `APPEND_ONLY_TABLE_NAMES`, the widened
  competition types and the `g u` chord. The rules model and its wording stay out of it: the
  Rules screen is its own chunk (66.26 kB min, 21.23 kB gzip); Today's card imports the rules
  model lazily (`rulesPlan`, 10.10 kB) and statically only its light part (`rulesPrefs` chunk,
  3.08 kB: the progress fold and the profile reader); the technique page's competition line is
  a lazy chunk (2.13 kB). The graph's load path grew 96 B to 281 346 B (274.75 KiB, 5 374 B
  under the budget), all in `GraphScreen`'s preload map — the technique sheet's chunk now shares
  more with the Rules chunks (the name match `techClassOf` lives in the sheet's own chunk): no
  graph file changed. Precache 146 entries / 2421.51 KiB.

  Video links (no migration) leave it at **288.17 kB min (95.05 kB gzip)**, 1.46 kB
  (0.60 kB gzip) LESS than at 3aca64b (289.63 kB min, 95.65 kB gzip): the shared media push
  schema checks a row's shape only and the url rule is the Worker's (§3), so the shell carries
  no video code at all — with the parser's new site recognizers in it, it measured 294.68 kB
  (97.34 kB gzip). The video UI is a lazy chunk (`VideoList`, 17.45 kB, 3.43 kB before: the
  players, YouTube's time reader, the edit form, the parser). The graph's load path grew
  111 B to 281 511 B (274.91 KiB, 5 209 B under the budget; 281 400 B at 3aca64b), all in
  `GraphScreen`'s preload map: no graph file changed. Precache 150 entries / 2489.03 KiB (148
  / 2467.11 KiB at 3aca64b).

  The UX redesign, with its look, the search and the metro map in (2026-12-16), has it at
  **298.88 kB min (99.17 kB gzip)**, 4.57 kB (1.84 kB gzip) more than at 56e618f (294.31 kB min,
  97.33 kB gzip): the search's small part (its store, its words, its `/` key and the host that
  loads the sheet on first use), the sheets' history marks it reads (`kit/sheetHistory.ts`, out
  of `kit/Sheet.tsx`) and the transition of a page opened from a sheet. The search sheet, its
  engine and its index are lazy. Precache 175 entries / 2591.66 KiB (151 / 2521.62 KiB at
  56e618f).

- `npm run build` = `vite build` + worker typecheck; `npm run check` = `wrangler types &&
tsc -p tsconfig.json --noEmit`; `npm run lint` zero errors.
- Scripts (F0): `dev` (vite dev proxying /api → wrangler dev on 8787; `predev` ensures
  `dist/client` exists so wrangler doesn't crash pre-build), `dev:worker` (wrangler dev),
  `build`, `check`, `lint`, `test`, `smoke` (the `VITE_SMOKE` build + the smoke, then a
  production build again, §13), `migrate`, `migrate:verify`, `icons`, `deploy`
  (build && wrangler deploy). Phase 5 adds four, run per phase or by hand, never per commit:
  `graph:perf:bundle` (production build + the bundle budgets and the dev-hook, dead-code and
  lazy-boundary checks),
  `graph:perf` (that, then the `VITE_SMOKE` build + the runtime scenarios, then a production
  build again), `a11y` (the strict
  axe gate on an existing build) and `screenshots` (the PNGs of `docs/screenshots/`, on an existing
  build). `readme:art` draws the README's pictures from them (§13).
  Item 3 adds `content:fill:local` (the 0006 content fill re-applied to the local D1 after
  `migrate` re-seeds it, §12; since 2026-10-09 the 0008 Standing retag after it).
  Two paid evals run only with the owner's OK (they spend API money): `eval:dedup` (the
  structure call against the real deck, §6) and `eval:format` (the format fix, §6: the real
  route in-process over cases shaped like the deck, `--backup <zip>` for the owner's own cards,
  `--effort high`, `--show`, `--dry`; the key from `ANTHROPIC_API_KEY` or `.dev.vars`, never
  printed).

## 14. Secrets & deploy

Local `.dev.vars`; prod `wrangler secret put AUTH_TOKEN` / `ANTHROPIC_API_KEY`; their types in
`src/worker/secrets.d.ts`, since `wrangler types` writes them only from a `.dev.vars` (a fresh copy
has none, and its `check`, so `build` and `deploy`, failed);
`wrangler d1 create matmind --update-config=false` → its id in place of the one in wrangler.jsonc
(left to itself it offers to add the database beside that one, and the app keeps the old); `wrangler d1 migrations apply matmind
--remote`; `npm run deploy`. Optional hardening: Cloudflare Access in front (the password
session of §5 remains the app-level gate). Free tier throughout except Claude API usage.
Wrangler stays `~4.86.0` until local Node ≥22 (see §1).

**Release runbook — schema first (Phase 5 spec §1.7, corrected by the Phase 5 review).** Order
is not optional: **migrate the remote database BEFORE deploying.** Every release that adds a
migration follows it; `0005_layout.sql` (the synced `graph_layout`, §3/§4) is the first.

```bash
# 0. clean tree, all green locally
npm run lint && npm run check && npm test

# 1. LOCAL D1 first — 0005 must exist before `npm run smoke` touches it
npx wrangler d1 migrations apply matmind --local
npm run migrate                                    # re-seeds; idempotent (INSERT OR REPLACE)
npm run content:fill:local                         # 0006 + 0008 again, over the re-seed (§12)
npm run build && npm run smoke

# 2. REMOTE SCHEMA — strictly before the deploy
npx wrangler d1 time-travel info matmind           # 2a. note the bookmark: the restore point
npx wrangler d1 migrations apply matmind --remote  # 2b. prompts; takes NO backup (Data safety)
npx wrangler d1 execute matmind --remote --command \
  "SELECT name FROM sqlite_master WHERE name='graph_layout';"   # 2c. one row

# 3. CLIENT + WORKER — only after 2c
npm run deploy                                     # = npm run build && wrangler deploy
```

4. **Take the update on every device.** First check that the files served are the build's, byte
   for byte: a deploy takes up to a minute to spread, and a device refuses anything else (§11),
   then asks again at its next check. The PWA updates in prompt mode (§11). Each installed
   device, and each open tab, keeps running the old client until its sticky "New version
   ready" toast is accepted (Reload) or the page is reloaded. The old client never pushes
   layout. The new build's first sync runs the D13 backfill of that device's hand drags and
   the one-time layout catch-up (§4). Do it right after the deploy: until then the old client
   also knows no reference sentinel (§3) — it still lists, counts and grades the 16 reference
   pages as cards, and its Inbox merge writes the AI's type over a page.
5. **Then the cross-device checks**, on the installed PWA, once both devices run the new build:
   each device's pre-Phase-5 hand drags are still in place, and where both devices dragged the
   same position, the newer drag shows on both (D13); a drag on the phone shows on the desktop
   after its next load; one Auto-arrange; one offline drag on each device; a tap on a
   technique opens its sheet without lag. Then **count the 0006 fill again**, now that every
   device has pushed what it held: a count over the fill's own 36 ids, no content read, with
   the fill's own blank test (`buildRecountSql` in `scripts/content/gen-fill.ts`, printed by
   `npx tsx scripts/content/gen-fill.ts --recount` with the ids in full; `tests/content-fill.test.ts`
   pins this copy to it, its two id lists elided, and runs it on D1), as `npx wrangler d1 execute matmind --remote --command "<query>"`:

   ```sql
   SELECT
     SUM(type = 'reference' AND id IN (
       <the 16 reference page ids>
     )) AS reference_pages,
     SUM(COALESCE(type, '') <> 'reference'
       AND TRIM(COALESCE(trigger, ''), ' ' || char(9) || char(10) || char(13)) = ''
       AND id IN (
         <the 20 card ids>
     )) AS triggerless_cards
   FROM techniques
   WHERE deleted_at IS NULL;
   ```

   It should read 16 reference pages and 0 trigger-less cards. A technique created since (a
   Library "New technique", an Inbox capture) is not counted. A shortfall is a fill row that
   did not land or did not stay: a pending edit, or an old bundle's Inbox merge, that won the
   LWW with the pre-fill row (§12 "Sync": the page is a review card again, asked by name), an
   owner edit since (a trigger, a type, a delete), or a row renamed or moved before the fill
   (the §12 guard). Turn a page's Review card switch off again in the editor (or give the card
   a trigger); never regenerate 0006, and a data fix is a 0007.

- **Why that order (R1).** `wrangler deploy` ships the client and the worker together, so
  deploying first does not pair a new client with an old worker: it pairs the new worker with a
  database that has no `graph_layout`. `pullChanges` runs `SELECT * FROM <table>` for every sync
  table on every `POST /api/sync` and `GET /api/sync/bootstrap`, so D1 throws "no such table:
  graph_layout". That is not a deterministic write error (`isDeterministicWriteError`), so it
  is rethrown:
  **every sync and every bootstrap, from every device, returns 500, and the whole app stops
  syncing, not only the layout**, until 0005 is applied. Nothing queued is lost: the ops stay
  in each outbox and go through on the first sync after the migrate (a replay is a no-op,
  `applied_ops`). A new client with an old worker happens only after a code rollback (below).
- **An old client with the new worker is not inert.** The old client drops the pulled
  `graph_layout` rows (the table is not in its `SYNC_TABLE_NAMES`, and `syncChangesSchema`
  strips the key), but it saves the response cursor, which `max(cursor, maxSeqIn(changes))`
  computes over those rows too. A device that syncs on the old bundle after the other device
  pushed layout moves its cursor past rows it never stored. The new build repairs this once:
  its one-time layout catch-up (§4) re-reads `graph_layout` from the full dump on its first
  sync. It runs once per device, so reload every open tab (step 4): a tab left on the old
  bundle can skip rows again afterwards. (The Phase 5 spec's "a new worker with an old client
  is safe too" was wrong.)
- **Forward-only.** Wrangler D1 migrations have no down files. **Never edit a migration after a
  remote apply**: `d1_migrations` keys on the filename, so an edited `0005_layout.sql` (or a
  regenerated `0006_content_fill.sql`) silently diverges local from remote, forever (R2).
  Fix-ups go in a new migration with the next free number: `0007_*.sql` (0006 is the content
  fill, §12).
- **Code rollback:** `npx wrangler rollback [version-id] -m "…"` (available in the pinned
  wrangler ~4.86), or redeploy the previous commit. **Prefer redeploying a fixed forward
  build**. A rollback does not reach the installed
  PWAs at once: each keeps the new bundle (its service worker precached it) until it takes the
  old one through the same prompt. Meanwhile every layout op it pushes (a drag, the D13
  backfill) fails the old worker's `syncMutationSchema`, so the op is rejected, moved to
  `deadLetter` for good, and an error toast shows. Dead letters block Settings' re-bootstrap
  (`resyncBlockReasons`) until Settings' "Discard failed changes" drops them, on each device. The old worker never reads `graph_layout`,
  and its pulls still move cursors past the layout rows, so after a later forward deploy (the
  catch-up flag is already set) a device that missed layout rows needs one re-bootstrap.
- **Schema rollback, only if genuinely required:** a new `migrations/0007_drop_layout.sql` with
  `DROP TABLE graph_layout;`, applied in the REVERSE order: the client rollback first (removing
  the writer), then the remote apply.
- **Data safety:** `wrangler d1 migrations apply` takes no backup. Wrangler 4.86's help text says
  one is captured "after applying", but its handler has no backup code; the Phase 5 spec's
  "captures a backup first" was wrong. The safety net is D1 Time Travel: the bookmark noted in
  step 2a restores the whole database to that moment,
  `npx wrangler d1 time-travel restore matmind --bookmark=<id>` (every write since is lost, the
  pushed layout included; only within Time Travel's retention window, which is **7 days on the
  Workers Free plan** this project runs on and 30 days on Workers Paid, per Cloudflare's D1
  docs, [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) and
  [Limits](https://developers.cloudflare.com/d1/platform/limits/), read 2026-10-09: an older
  bookmark is no restore point, so a week after a release the way back is a forward
  migration). **The 2a bookmark
  predates the step-2b apply, so a restore to it rewinds the schema too**: `graph_layout` is
  gone, and so are the `d1_migrations` rows of 0005 and 0006 (of every migration applied after
  the bookmark). **A restore also rewinds the change counter**, and nothing on either side
  notices a device cursor above it: `reserveSeqBlock` would hand out the rewound seqs again, and
  a device whose cursor already passed them (its pulls are `updated_seq > cursor`, and the
  client keeps the larger cursor) never pulls those rows — while its mirror keeps rows the
  restore removed (the 0006 fill, for one: 36 seqs). The restore is safe as it is only BEFORE
  the step-3 deploy (the old Worker never reads `graph_layout`) and when no device synced after
  the bookmark; the next `migrations apply --remote` then runs 0005 and 0006 again. Otherwise,
  and **always once the new Worker is deployed** (without `graph_layout`, every sync and every
  bootstrap returns 500, R1 above, so no device can re-bootstrap), in this order:
  (1) before the restore, record the live counter,
  `SELECT value FROM meta WHERE key = 'change_seq';`; (2) restore; (3) raise the counter above
  every cursor a device can hold (the margin covers syncs between the reading and the restore),
  `UPDATE meta SET value = '<recorded + 1000>' WHERE key = 'change_seq';`; (4) re-apply the
  migrations the restore removed, `npx wrangler d1 migrations apply matmind --remote`: 0005
  re-creates `graph_layout`, so the sync routes answer again, and 0006 re-runs the fill (it
  fills blanks only, and its seqs are taken above the raised counter, so every device pulls
  them); (5) only then re-bootstrap every device (Settings → Danger zone, "Reload from the
  server"), so each mirror drops the rows the
  restore removed (`bootstrap` first drains the outbox through `POST /api/sync`, then fetches
  the dump: both need step 4). Step 3 is not optional, and it comes before step 4: until a
  device re-bootstraps, it keeps its higher cursor, so a seq reused below it is never pulled,
  and the fill takes its seqs from the counter. (`bootstrap` writes the dump's cursor since
  2026-10-30; it used to keep `max(local, dump)`.)
  Rolling the Worker back first (`npx wrangler rollback`, "Code rollback" above) is the other
  way to make the sync routes answer, but the new build's layout ops then dead-letter, and a
  dead letter blocks the step-5 re-bootstrap. **A restore made to undo the fill brings it back
  at the next `migrations apply --remote`**, since the 0006 row of `d1_migrations` went with
  the restore: step 4 in the order above, or, when the restore was safe as it is (before the
  deploy), the retried release's own apply, which runs 0005 and 0006 again. Before that apply,
  whichever it is, mark 0006 applied by hand,
  `INSERT INTO d1_migrations (name) VALUES ('0006_content_fill.sql');`, so the apply runs 0005
  only. Prefer the forward fix (a 0007) for a content problem: it needs no restore at all.
- **A missed exhaustive map** (`TABLE_COLUMNS`, `SEED_INSERTS`, `SEED_COLUMNS`) fails
  `npm run check` at `Record<SyncTableName, …>`: a compile error, not a runtime one (R9).
- **The local-D1 trap (R3):** `npm run smoke`, `graph:perf`, `a11y` and `screenshots` run
  against `.wrangler/state`. Each first checks that the local D1 has `graph_layout` and
  `weekly_themes` (`MIGRATED_TABLES`, `scripts/lib/harness.mjs`) and stops when it does not,
  with "run `npx wrangler d1 migrations apply matmind --local` first".

**Status of the Phase 5 rollout (released 2026-09-28).** Steps 0–3 are done. The owner
delegated the release (plan Item 1); the agent ran every step except the deploy, which auto mode
refuses for production, so the owner ran `npm run deploy` in the session.

- Steps 0 and 1: green at 5b806ee (lint, check, 3 098 tests, smoke 33/33, a11y 105 scans, the
  scratch fill proof). `npm run graph:perf` on AC passed every budget (tap-to-sheet INP 112 ms,
  load path 273 715 B). The local D1 had nothing pending.
- Step 2a: bookmark `00000050-00000000-000050f4-bdcf96990b33ab7c3594779a291b978c`, taken before
  2b. Production then held 80 live techniques, 36 of them trigger-less, no reference page, and
  `meta.change_seq` = `'595.0'` (TEXT, the Worker's own format; 0006 casts it, proven on a scratch
  D1 set to that exact value). Taken 2026-09-28, it left the Free plan's 7-day Time Travel
  window (Data safety) on 2026-10-05: it is no restore point any more.
- Step 2b: 0005 and 0006 applied (6 migrations recorded).
- Step 2c: `graph_layout` present. The 0006 fill touched 36 rows with 36 distinct seqs, the
  counter went from `'595.0'` to `'631'`, and production now holds 16 reference pages and 0
  trigger-less cards.
- Step 3: Worker version `8e66ac21-11f9-4666-8f78-9de2ae88a62a` at 100 % (the previous one,
  the rollback target, is `ed4dc902-f21f-40b3-b734-fa1246d9bbe7` of 2026-08-24). `/` answers 200
  with the new `index-CODR-yZI.js`, `/api/auth/status` 200, `sw.js` 200.

Step 5's post-release recount ran on 2026-09-29, once both devices had synced since the deploy
(the `Android · mobile` and `Linux x86_64 · desktop` sessions): 16 reference pages, 0
trigger-less cards, no op pushed since the deploy, counter still `'631'`.

Step 4 is done: the owner confirmed on 2026-09-29 that both devices, the phone (their main
device) and the desktop, run the new build (each Library shows "Reference, not a review card").

Step 5 is done: on 2026-09-29 the owner checked the installed PWA on both devices (the map
matches on both, an auto-arrange, an offline drag on each device, the sheet opens without lag).
The Phase 5 release is complete. The phone-only rows that remain, from every phase, are listed
in `docs/graph-v2-checklist.md`, which tracks the same steps with the same numbers.

**Weekly theme release (0007), owner-run.** The same runbook, schema first; `0007_weekly_themes.sql`
is a schema-only migration (one table, one index, no data), so the 0006 notes above (the fill,
its recount) do not apply. Wrangler is not logged in on the agent's machine and auto mode refuses
production writes, so the owner runs the remote steps:

```bash
npx wrangler login                                   # once, if `wrangler whoami` fails
npx wrangler d1 time-travel info matmind             # note the bookmark (the restore point)
npx wrangler d1 migrations apply matmind --remote    # applies 0007 only (0001–0006 recorded)
npx wrangler d1 execute matmind --remote --command \
  "SELECT name FROM sqlite_master WHERE name='weekly_themes';"   # one row
npm run deploy                                       # only after the row is there
```

Then reload the phone and the desktop and check the sha in Settings → About; pick the first
theme on one device, and see it on the other (both on the new build). Notes:

- **R1 again**: deployed before 0007, every `POST /api/sync` and bootstrap returns 500 ("no such
  table: weekly_themes"), from every device, until the migration runs; nothing queued is lost.
- **An old client with the new worker** drops the pulled `weekly_themes` rows but saves the
  cursor; the new build's per-table catch-up (`CATCH_UP_TABLES`, §4) re-reads them once from the
  full dump, so a pick made while the other device still ran the old build reaches it after
  its update. Reload every open tab (a tab left on the old bundle can skip rows again).
- **A code rollback** makes every pick from a new bundle dead-letter on the old worker (its
  `syncMutationSchema` has no `weekly_themes` member). Prefer a forward fix.
- **A restore to the bookmark** rewinds the schema too: `weekly_themes` and its `d1_migrations`
  row are gone, the sync routes 500 on the new Worker (R1), and the next remote
  `migrations apply` re-creates the table empty. Follow the counter rule of "Data safety" above
  (record, restore, raise, re-apply, re-bootstrap); the lost picks are one re-pick each.

**Standing retag release (0008).** The same runbook; `0008_standing_takedowns.sql` is data only
(three guarded UPDATEs, §12, no schema), so no Worker depends on it: the old and the new Worker
both serve the retyped rows, and every device pulls them on its next sync. The remote steps:

```bash
npx wrangler d1 time-travel info matmind             # note the bookmark (the restore point)
npx wrangler d1 migrations apply matmind --remote    # applies 0008 only (0001–0007 recorded)
npx wrangler d1 execute matmind --remote --command \
  "SELECT id, type FROM techniques WHERE id IN ('ankle_pick','foot_sweep','single_leg');"
```

The check reads three `takedown` rows. Notes:

- **A row still `sweep`** was retyped, renamed or moved since the seed (the guards left it), or a
  device's pending edit of it won the LWW: retype it in the editor.
- **A restore to the bookmark** rewinds the retag and its `d1_migrations` row; the next remote
  `migrations apply` runs 0008 again. Follow the counter rule of "Data safety" above (record,
  restore, raise, re-apply, re-bootstrap).

**Dedup release (no migration).** Both dedup phases ship as code only: no schema change, no
remote migration, nothing to back up first (the kept pairs start empty in `meta`). `npm run
deploy`, then every device accepts the update (the sha in Settings → About). Until a device
reloads, its old bundle files new cards without the check (it still gets the server's better
structure prompt) and has no "Find duplicates"; a later check catches what it let through.
Before the release, with the owner's OK (it spends API money: well under $0.01 a run on Haiku
5.5), `npm run eval:dedup` records the structure call's numbers against the real deck. Run
2026-10-21 (approved): Haiku 4.5 16/20, then 18–19/20 after the Inbox guards and the tightened
prompt; Haiku 5.5, the owner's pick, 78/80 over four runs (Sonnet 5.5 60/60 at about ten times
the cost per capture); after reviews 16–18, 20/20 four times, then 22/22 twice with two escape
cases added (an escape names the position it starts from; the deck files it under Escapes).

**Off the mat release (0009).** The same runbook, schema first: `0009_offmat_entries.sql` is
schema only (one table and its `updated_seq` index, no data — the planner's own data is not
carried over, §7), and the Worker reads `offmat_entries` in every pull, so the order is not
optional. The remote steps (run by the owner, or by the agent on the owner's explicit ask):

```bash
npx wrangler d1 time-travel info matmind             # note the bookmark (the restore point)
npx wrangler d1 migrations apply matmind --remote    # applies 0009 only (0001–0008 recorded)
npx wrangler d1 execute matmind --remote --command \
  "SELECT name FROM sqlite_master WHERE name='offmat_entries';"  # one row
npm run deploy                                       # only after the row is there
```

Then `/` answers 200 and `/api/health` 401 (no session); reload the phone and the desktop and
check the sha in Settings → About; tick a session on one device and see it on the other
(checklist rows 50–56). Notes:

- **R1 again**: deployed before 0009, every `POST /api/sync`, bootstrap and `/api/export`
  returns 500 ("no such table: offmat_entries"), from every device, until the migration runs;
  nothing queued is lost.
- **An old client with the new worker** drops the pulled `offmat_entries` rows but saves the
  cursor; the new build's per-table catch-up (`CATCH_UP_TABLES`, flag
  `offmat_entries_caught_up`, §4) re-reads them once from the full dump. Reload every open tab.
- **No code rollback in practice.** The old worker's `syncMutationSchema` has no
  `offmat_entries` member, so every off-mat write from a new bundle dead-letters on it; and a
  device that opened the new build has its IndexedDB at Dexie v6, where an older bundle opens
  without an error and keeps syncing — it predates the outdated check (the downgrade caveat,
  §4) — dropping the new table's rows while moving the cursor. Prefer a forward fix.
- **A restore to the bookmark** rewinds the schema too: `offmat_entries` and its
  `d1_migrations` row are gone, the sync routes 500 on the new Worker (R1), and the next remote
  `migrations apply` re-creates the table empty. Follow the counter rule of "Data safety" above
  (record, restore, raise, re-apply, re-bootstrap) — and export first (Settings → Export): the
  zip's `offmat.json` holds the off-mat log, which a re-pick cannot rebuild.

Released 2026-10-26 (the agent ran the remote steps on the owner's explicit ask; auto mode had
refused them until then). The bookmark before 0009:
`000000e1-00000000-00005110-11f88be11cbfa3580ec1bef053897391`. `migrations apply --remote` ran
0009 alone (0001–0008 recorded), `sqlite_master` holds `offmat_entries` and
`idx_offmat_entries_updated_seq`, and no migration is pending. `npm run deploy` of 8c11cb0 →
Worker `5e6d84f4-da3c-4437-becb-b8cf7907c879` at 100 % (it replaced `9a1e1958`, the dedup
release's); `/` and `/offmat` answer 200, `/api/health` 401, and the Settings chunk served
carries the sha 8c11cb0. The gates on 8c11cb0: lint, check, 4 559 tests, smoke 39/39, a11y 306
scans / 0 blocking, the graph's load path 281 250 B. Both devices took the update the same
evening (8c11cb0 in Settings → About, the owner); left to the owner: checklist rows 50–56.

**Rules release (0010).** The same runbook, schema first: `0010_rule_review_log.sql` is schema
only (one append-only table and its `updated_seq` index, no data), and the Worker reads
`rule_review_log` in every pull and bootstrap, so the order is not optional. The remote steps
(run by the owner, or by the agent on the owner's explicit ask):

```bash
npx wrangler d1 time-travel info matmind             # note the bookmark (the restore point)
npx wrangler d1 migrations apply matmind --remote    # applies 0010 only (0001–0009 recorded)
npx wrangler d1 execute matmind --remote --command \
  "SELECT name FROM sqlite_master WHERE name='rule_review_log';"  # one row
npm run deploy                                       # only after the row is there
```

Then `/` answers 200 and `/api/health` 401 (no session); reload the phone and the desktop and
check the sha in Settings → About on BOTH before adding an ADCC Open or Grappling Industries
competition (an older bundle reads one as IBJJF gi, and its Edit would make that permanent, §3);
answer one drill question on one device and see it counted on the other (checklist rows 57–63).
Notes:

- **R1 again**: deployed before 0010, every `POST /api/sync`, bootstrap and `/api/export`
  returns 500 ("no such table: rule_review_log"), from every device, until the migration runs;
  nothing queued is lost.
- **An old client with the new worker** drops the pulled `rule_review_log` rows but saves the
  cursor; the new build's per-table catch-up (`CATCH_UP_TABLES`, flag
  `rule_review_log_caught_up`, §4) re-reads them once from the full dump. Reload every open tab.
- **No code rollback in practice**: the old worker's `syncMutationSchema` has no
  `rule_review_log` member (a rule answer from a new bundle dead-letters on it), and a device
  that opened the new build has its IndexedDB at Dexie v7, where an older bundle opens without
  an error and keeps syncing — it predates the outdated check (the downgrade caveat, §4). Prefer
  a forward fix.
- **A restore to the bookmark** rewinds the schema too: `rule_review_log` and its
  `d1_migrations` row are gone, the sync routes 500 on the new Worker, and the next remote
  `migrations apply` re-creates the table empty. The answers are not in the export zip (like
  `review_log`, §5): a restore loses the drill's history, never a technique or a note.
- **The rules content is a dated snapshot** (checked 27/10/2026, three independent readings
  against the official documents): a rule change is a content commit (facts, then `npm run
rules:revs`, which re-revs only the questions it decides) and a deploy.

Released 2026-10-27 (the agent ran the remote steps on the owner's "deploy"). The bookmark before
0010: `000000ef-00000000-00005111-737370fa4ede3dcfc60f37ca2dee5af8`. `migrations apply --remote`
ran 0010 alone (0001–0009 recorded), `sqlite_master` holds `rule_review_log` (empty) and
`idx_rule_review_log_updated_seq`, and no migration is pending. `npm run deploy` of 19ee885 →
Worker `44d116e5-2b2d-47f2-8ae4-aaaaf2091047` at 100 % (it replaced `5e6d84f4`, the Off the mat
release's); `/`, `/rules` and `/rules/adcc` answer 200, `/api/health` 401, the page served loads
the fresh build's `index-3eVIvqot.js`, and the Settings chunk served carries the sha 19ee885. The
gates on 19ee885: lint, check, 4 913 tests, smoke 42/42, a11y 372 scans / 0 blocking / 0
warnings, the graph's load path 281 346 B. ADCC ships as the European Opens (the owner's pasted
page, three read-only fact-check passes, only lows left). Left to the owner: both devices' sha in
Settings → About BEFORE adding an ADCC Open or Grappling Industries competition, then checklist
rows 57–63.

**Card steps release (no migration).** The notes timeline, the cue-keeping self-test, the house
format (§10), the structure route's formatting (§6), Library → Check formatting (§7) and `npm run
notes:audit`. No schema, no data migration and no Dexie version change: a release is `npm run
deploy` alone (run by the owner, or by the agent on the owner's explicit ask), then `/` 200 and
`/api/health` 401, and both devices reload to the new sha (Settings → About). Then, once, on the
phone and online: Library → Check formatting → **Tidy all** (the existing cards written before the
house format; on the seed, 12 of 79 cards, all unbolded conditions), and `npm run notes:audit --
--backup <zip>` on a backup downloaded after it: every card PASS (advice is the owner's to edit).
Notes:

- **Rollback is practical**: no migration and no Dexie bump, so the previous Worker
  (`44d116e5`, 19ee885) serves the old renderer over the same data; tidied notes read the same in
  it (bold conditions render as branches there too).
- **An old bundle with the new worker** gets its captures back tidied (layout only) and shows
  them with the old renderer; its Inbox update rule reads raw lines only, so an AI update of an
  untidy card may land as an append — nothing is lost. Reload both devices.
- **A tidy is a whole-row write** (§4): Check formatting tidies only after a finished sync, and a
  card changed since the check is refused; an older offline edit pushed later from the other
  device loses to the tidy and lands in `revisions`.

Released 2026-10-29 (the agent deployed on the owner's "deploy it"). No migration; the D1
bookmark before the deploy: `0000010f-00000000-00005113-e92ee89d9a45287092345df798268393`.
`npm run deploy` of 4016beb → Worker `329831a7-b588-4931-a97d-67fa56f9010b` at 100 % (it replaced
`44d116e5`, the Rules release's — the rollback point); `/` answers 200, `/api/health` 401, the page
served loads the fresh build's `index-mG661DF5.js`, the Settings chunk served carries the sha
4016beb and the notes stylesheet served holds the timeline. The gates on 4016beb: lint, check,
5 059 tests, smoke 43/43, a11y 378 scans / 0 blocking / 0 warnings, the graph's load path
281 400 B; two adversarial review rounds (round 1: 4 medium and 7 low, all fixed or recorded;
round 2: lows only, fixed). Both devices confirmed on 4016beb and Tidy all run once on the
phone (owner, 2026-10-29). The audit of a backup downloaded after it (`notes:audit -- --backup`,
read from its `techniques.json`): 65 review cards (16 reference pages left out), 60 PASS, 4 with
advice (two cards with no steps, Back Escape System's numbered lines, one long Single Leg step), 1
to tidy — Entry to SLX, held by the phone's Check formatting as the survivor of the 2026-10-21
Find duplicates merge, whose appended section carries the unbolded "Otherwise:" (tidy it from
the desktop, which does not know that merge, or by hand). Left: the phone checks of rows 64–66.

**Tidy anyway, deployed 2026-10-29** (the agent, on the owner's "add the tidy anyway button and
then deploy it"): 6836f07 → Worker `1093efb1-886b-425b-8697-a48a9c030f7b` at 100 % (it replaced
`329831a7`, the rollback point; no migration). D1 bookmark before it:
`00000113-00000000-00005113-a448a42ae26b2f7c47c2d6f6a0cb6696`. `/` 200, `/api/health` 401, the live
entry `index-DRVwQ6eo.js` is the fresh build's, the Settings chunk carries 6836f07 and the Library
chunk the "Tidy anyway" copy. Gates on 6836f07: lint, check, 5 062 tests, smoke 43/43, a11y 378
scans / 0 blocking / 0 warnings. Both devices confirmed on 6836f07 and Tidy anyway run on Entry
to SLX (owner, 2026-10-29): every review card is in the house format; what is left is advice
(hand edits) and the phone checks of rows 64–66.

**Video links release (no migration).** Google Drive and video-file links play in the card, any
other link is kept as an external card, and every link carries a start time in its url (§3, §7
Video). No schema, no data migration and no Dexie version change: a release is `npm run deploy`
alone (on the owner's explicit ask), then `/` 200 and `/api/health` 401. Notes:

- **Both devices on the new sha (Settings → About) BEFORE the first Drive, file or other link
  is added.** Until this release the media pull schema was strict (`provider` one of
  `youtube` / `instagram`), and a pulled response is checked whole (§4): a device still on an
  older bundle that pulls such a row — a tombstone too — rejects the response. Its sync pill
  reads "Sync error — tap to retry" and it retries with backoff (2 s, doubling, at most 5 min)
  until it reloads. Nothing is lost: its outbox and cursor are kept, the server already
  applied its pushes (a replay is acked from `applied_ops`), and after the reload it catches
  up (`tests/media-links-d1.test.ts` replays exactly this). A timed YouTube link is safe for an
  older bundle: its parser reads only `v`, so the card plays from 0:00 there.
- **Rollback** to the previous Worker (`1093efb1`, 6836f07) is clean only while
  `SELECT COUNT(*) FROM media WHERE provider NOT IN ('youtube', 'instagram')` returns 0
  (tombstones included). After that the old bundle stalls on those rows and the old Worker
  refuses their edits: fix forward.
- **Drive's player and the start**: Drive's `/preview` iframe seeks to `t=` (the owner's
  phone, 2026-10-29, and a headless probe), so a Drive card plays from its start; "Open in
  Drive" promises no time — the Drive app ignores `t=`, and a timed link through Chrome failed
  on the owner's phone (§7 Video "The start"). A Drive file shared as "Restricted" plays only
  where the browser holds a Google session with access: share it as "Anyone with the link →
  Viewer".
- **The phone follow-up** (the owner's report of 2026-10-29: Drive's player cut off, its
  fullscreen button out of sight; "Open in Drive at 12:30" not opening at the time): Drive's
  facade and frame at least 300 px tall, the in-app Full screen with Turn, a plain "Open in
  Drive" (§7 Video). Code only: no schema, no data change; a release is `npm run deploy`.
  Deployed 2026-10-29 on the owner's "deploy it": 68e7e25 → Worker
  `3ed1af57-b037-4cd3-a856-eb6aea211ffa` at 100 % (it replaced `2d2e9714`, the rollback
  point); D1 bookmark before it `00000125-00000000-00005113-dc9bdc5bffc2d39dc22b63a415014f07`.
  `/` 200, `/api/health` 401, the live `index-Cg6ombzL.js` is the fresh build's, the Settings
  chunk carries 68e7e25. Gates on 68e7e25: lint, check, 5 397 tests, smoke 44/44, a11y 390
  scans / 0 blocking / 0 warnings, the graph's load path within budget (5 206 B to spare).
- **The second phone follow-up** (the owner on 68e7e25, 2026-10-29: no play button in the
  card until full screen; "Open in Drive" still not at the time): on a touch screen Drive's
  facade and frame are square, so Drive's phone player shows its whole layout, play/pause
  included; a timed Drive link reads "Open in Drive at 12:30" again and opens Drive's player
  page there, through Chrome on Android (§7 Video). Code only: no schema, no data change; a
  release is `npm run deploy`. If the phone's link opens nothing or still the Drive app, the
  fallback is the plain https player page (`driveOpenUrl`) — it did not open at the time on
  the owner's phone, and the third follow-up removed it. Deployed 2026-10-29 on the owner's
  "deploy it": 2942acf → Worker `7810c04e-0ea0-46c0-aa5a-cb4fb1e2d2ee` at 100 % (it replaced
  `3ed1af57`, the rollback point); D1 bookmark before it
  `00000127-00000000-00005113-e46abc8b6ceae78fe79fad411deb5b0b`. `/` 200, `/api/health` 401,
  the live `index-BjDgscbe.js` is the fresh build's, the Settings chunk carries 2942acf, the
  served CSS holds the square rule and the served video chunk the Chrome intent. Gates on
  2942acf: lint, check, 5 405 tests, smoke 44/44, a11y 390 scans / 0 blocking / 0 warnings,
  the graph's load path within budget (5 206 B to spare).
- **The third phone follow-up** (the owner on 2942acf, 2026-10-29: "it does not open in drive
  at the timestamp, forget this feature. However, the extend sign is cut. fix this. make
  display perfect."): the timed Drive link is gone — a plain "Open in Drive" again, the
  stored url — and Drive's player is laid out 480 px wide and zoomed onto a narrower square
  or portrait frame, so its whole bar shows, ⛶ included, in the card, in Full screen and in
  Drive's own full screen (§7 Video "Drive in the card"). Checked in the real app, headless
  with a phone's user agent and the public test video: ⛶ whole in the card (356 and 326 px)
  and in Full screen (390×844, 360×780). Code only: no schema, no data change. Deployed
  2026-10-29 on the owner's "when everything ready, deploy": a86ae2d → Worker
  `ce304b5d-dc42-4abe-ad8a-816e4a2aaec6` at 100 % (it replaced `7810c04e`, the rollback point);
  D1 bookmark before it `0000012a-00000000-00005113-cdd3974a7d441ac463a7f3024482c76f`. `/` 200,
  `/api/health` 401, the live `index-D2anKmOO.js` is the fresh build's, the Settings chunk
  carries a86ae2d, the served video chunk holds the zoom fit and no Chrome intent. Gates on
  a86ae2d: lint, check, 5 402 tests, smoke 44/44, a11y 390 scans / 0 blocking / 0 warnings, the
  graph's load path within budget (5 206 B to spare).
- **The fourth phone follow-up** (the owner on a86ae2d, 2026-10-29: "the play bar and the
  progression is on the video when not extended. Better if it was at the top."): in the
  card, Drive's phone layout put its seek bar and play/±10 s pills on the picture. Three
  screenshots, the owner picked "video clear": the square card now gets Drive's compact
  layout at 576 px — the picture clear, the seek bar and controls under it, no ±10 s — while
  our Full screen keeps the 480 px phone layout (§7 Video "Drive in the card"). Code only: no
  schema, no data change. Deployed 2026-10-29 on the owner's "Deploy it" (a plan approval had
  not been enough for auto mode): e2aacb8 → Worker `86a271b2-6fdd-42e0-bb4a-59bcd0a5d58b` at
  100 % (it replaced `ce304b5d`, the rollback point); D1 bookmark before it
  `0000012e-00000000-00005113-2ae3629d505f7506aa981e24f127a242`. `/` 200, `/api/health` 401,
  the live `index-WtHn_E0e.js` is the fresh build's, the Settings chunk carries e2aacb8, the
  served `videoUiLogic` chunk holds the 576 px / 1.85 rule. Gates on e2aacb8: lint, check,
  5 403 tests, smoke 44/44, a11y 390 scans / 0 blocking / 0 warnings, the graph's load path
  within budget.

Released 2026-10-29 (the agent deployed on the owner's "deploy it"). No migration; the D1
bookmark before the deploy: `00000120-00000000-00005113-540e457af1e0fd0e976e46fa626f0221`;
remote `media` then held 8 rows, all `youtube` (the rollback condition held). `npm run deploy`
of 36bf908 → Worker `2d2e9714-939d-448d-b515-5c53fbc5dec7` at 100 % (it replaced `1093efb1`,
6836f07 — the rollback point); `/` answers 200, `/api/health` 401, the page served loads the
fresh build's `index-CG1KoAxE.js`, the Settings chunk served carries 36bf908 and the video chunk
"Start here". The gates on 36bf908: lint, check, 5 392 tests, smoke 44/44, a11y 390 scans /
0 blocking / 0 warnings, the graph's load path 281 511 B, `migrate:verify` 25/25 on a scratch
D1; three adversarial review rounds (round 1: 2 medium, 5 low; round 2: 1 medium, 3 low;
round 3: lows only — all fixed, records in `matmind-specs/video-links-review{1,2,3}/`).
**Devices NOT confirmed yet**: both must show 36bf908 in Settings → About before the first
Drive, file or other link is added.

**Max review release (no migration), deployed 2026-10-31** (the agent, on the owner's "deploy
it, ensure everything is clean"). It ships the fixes of the October `/code-review max` campaign
(six runs, 270 findings; records in `matmind-specs/max-review-2026-10/`): its 8 highs (4e2c8fc)
and its mediums (the 44 commits after it), each batch reviewed until a round found only lows.
Code only: no schema, no data migration, no Dexie version bump (`wrangler d1 migrations list
matmind --remote`: nothing to apply). 50c8178 → Worker `ac05c3c5-c54c-41eb-87f9-21a6ad53ea8a` at
100 % (it replaced `86a271b2`, e2aacb8 — the rollback point); D1 bookmark before it
`00000137-00000000-00005115-52d47db1d4948d308d073703beca0ccc`. `/` 200, `/api/health` 401, the
live `index-DEnoQ1xH.js` is the fresh build's and holds the update toast's new `pwa-update` key,
the Settings chunk carries 50c8178. Gates on 50c8178: lint, check, 5 601 tests, smoke 46/46,
a11y 390 scans / 0 blocking / 0 warnings, the graph's load path within budget (5 289 B to
spare). The remote count of `srs_state` rows whose `next_review` was written past year 9999
(`LIKE '+%'`, the overflow the SM-2 cap now prevents; one such row stops every device's sync) is
0: run by the owner after the deploy, since auto mode refuses the agent a read of production
data. No data fix is needed.
Both devices confirmed on 50c8178 and the phone checks of row 76 (the full-screen layout hold,
which the tests only fake) passed (owner, 2026-10-31).

**Capture freeze and Inbox 401 fixes, deployed 2026-10-31** (the agent, on the owner's "deploy
it"): Capture's video scan runs in linear time (§7: a long unbroken word froze it), and the
Inbox's "Structure with AI" stays quiet on a 401 (§5: its toast blamed the AI over the unlock
screen), both found in passing during the max review. bfc6518 → Worker
`bcebb280-9d3c-4be3-bf38-4b24164411b0` at 100 % (it replaced `ac05c3c5`, 50c8178 — the rollback
point; no migration, no Dexie bump); D1 bookmark before it
`00000139-00000000-00005115-919b81ff5fb8f76bb8b57236805f82bd`. `/` 200, `/api/health` 401, the
live `index-Uro9e3KN.js` is the fresh build's, the Settings chunk carries bfc6518, and the served
video and Inbox chunks are byte for byte the build's (the old scan regex gone). Gates: lint,
check and 5 614 tests on bfc6518; smoke 46/46, a11y 390 scans / 0 blocking / 0 warnings and the
graph's load path (5 289 B to spare) on 3de6d45, whose code differs from bfc6518 only in
comments. Both devices confirmed on bfc6518 (owner, 2026-10-31).

**AI format fix release (no migration).** Library → Check formatting → **Fix with AI** / **Fix
all with AI** (§7), the `POST /api/ai/format` route on `claude-opus-5-5` with its server-side
refusal fallback (§6) and the word rule (§10 amendment). No schema, no data migration, no Dexie
version change: a release is `npm run deploy` alone (run by the owner, or by the agent on the
owner's explicit ask), then `/` 200 and `/api/health` 401, and both devices reload to the new
sha (Settings → About). The Worker needs the same `ANTHROPIC_API_KEY` secret as the other AI
routes (the key must reach Opus 5.5 and, for the fallback, Opus 4.8). Then, once, on a device
and online: Library → Check formatting → **Fix all with AI** (the 2026-10-29 backup's advice:
Back Escape System's five `1.` lines, Single Leg's 300-character step — the eval fixed both),
and `npm run notes:audit -- --backup <zip>` on a backup downloaded after it: only "No steps
yet" left (Ankle Pick, Guard Pull — empty cards are the owner's to write). Notes:

- **Rollback is practical**: the previous Worker (`bcebb280`, bfc6518) serves the same data; a
  device still on the new bundle then gets a 404 from `/api/ai/format`, and its Fix with AI
  says the AI could not be reached (Tidy works as before). An old bundle never shows the AI
  buttons.
- **A fix is a whole-row write** like a tidy (§4): only after a finished sync, refused when the
  card changed since the check; an older offline edit pushed later from the other device loses
  to it and lands in `revisions`.
- **Cost**: one Opus 5.5 call a card, two with the retry (the eval: $0.11 for 12 cards); the
  system prompt is read from the cache across a Fix all.

Released 2026-11-03 (the agent deployed on the owner's "Deploy it when everything worth fixing
is fixed and ready"). No migration; the D1 bookmark before the deploy:
`00000152-00000000-00005118-2f307dad3b7bf6a2f54f23f11aa97f41`. `npm run deploy` of 56e618f →
Worker `e4f7679a-f43c-4f6a-b861-d1f8fa7bc7d2` at 100 % (it replaced `bcebb280`, the rollback
point); `/` answers 200, `/api/health` 401, the page served loads the fresh build's
`index-CcoOYB5s.js`, the Settings chunk served carries 56e618f and the Library chunk served holds
Fix all with AI. The gates on 56e618f: lint, check, 5 714 tests, smoke 47/47, a11y 396 scans / 0
blocking / 0 warnings, the graph's load path (5 289 B to spare); `npm run eval:format` 12 of 12
twice (before and after review round 1; $0.24 in all, of the plan's $2). One adversarial review
round: no high, no medium; its five lows and two of its three suspicions fixed in c208b14 (the
third, words kept in order but a condition regrouped, a recorded limit, §7). Both devices
confirmed on 56e618f and Fix all with AI run once (owner, 2026-11-03); left: the audit of a
backup downloaded after it.

**UX redesign release (no migration).** The metro map look and a pass over every screen, every
feature kept (`docs/redesign-checklist.md`: each one found in its new place, its proof named):
search from any screen (§7, the header icon and `/`), the graph on the phone (results under the
field, whole names, labelled actions on a station's card, Map tools in four groups, Lists), filing
and finding (the Inbox and Rules at the top of the Library, Undo and a Discarded list in the
Inbox, Capture's text first), Today's one theme card, the session mode that steps the tab bar
aside on a phone, Settings in a new order. Code only: no schema, no data migration, no Dexie
version change, no API change.

Released 2026-12-17 (the agent deployed on the owner's "Do not stop until full clean prod
deployment"). The D1 bookmark before the deploy:
`0000018e-00000000-00005144-9c1d47de3d12d692dfef5defb67ea8ce`; `wrangler d1 migrations list
matmind --remote`: nothing to apply. `npm run deploy` of f02e029 → Worker
`42fff793-5363-4936-8aac-938e89a1d9d3` at 100 % (it replaced `e4f7679a`, 56e618f — the rollback
point); `/` answers 200, `/api/health` 401, the page served loads the fresh build's
`index-CE4SnoY6.js` (byte for byte), the Settings chunk served carries f02e029, and the served
`GraphModes`, Capture and search chunks are the build's. The gates on f02e029: lint, check,
6 210 tests, smoke 52/52, a11y 588 scans / 0 blocking / 0 warnings, the graph's load path
286 239 B (481 B to spare), `graph:perf` every budget met. Three independent review rounds after
the seven steps (ten reviewers, each finding proved in a browser): no high; four mediums in the
first round and one in the second, none in the third; every finding fixed test-first, one
withdrawn as older than the branch. Both devices confirmed on f02e029 (owner, 2026-12-17).

**Station names release (no migration).** One fix: a station on the map reads its position's own
name (§7 "Names on the overview"), where a card written in the editor gave it the raw id and a
renamed position could keep its old name. Code only, the same stations in the same places.

Released 2026-12-17 (the agent deployed on the owner's "yes, deploy it"). The D1 bookmark before
the deploy: `00000195-00000000-00005144-39234dfd9d91a36e91bf0d603ef58a44`; `migrations/` is
unchanged since f02e029. `npm run deploy` of 8636d99 → Worker
`add3b6a9-5066-4897-b263-dec04fea6d21` at 100 % (it replaced `42fff793`, f02e029 — the rollback
point); `/` answers 200, `/api/health` 401, all 176 js and css files served are the build's byte for
byte, with its service worker, and the Settings chunk carries 8636d99. The gates on 8636d99: lint,
check, 6 220 tests, smoke 52/52, a11y 588 scans / 0 blocking / 0 warnings, the graph's load path
286 239 B (481 B to spare). The devices' check went with the release below.

**Checked updates release (no migration).** One fix: a device installs an update only from the
build's own files (§11 "Every precached file is checked"). One met while a deploy still spreads is
refused, the version in place stays, and a later check installs it. Code only; each device
downloads every file once more (~2.6 MB), under the store's new name.

Released 2026-12-17 (the agent deployed on the owner's "yes, deploy it once it's pushed"). The D1
bookmark before the deploy: `0000019a-00000000-00005144-2dd126b0f2ad838fb8ad11484c6bbec3`;
`migrations/` is unchanged since 8636d99. `npm run deploy` of 9992d50 → Worker
`b33a28ad-1ed9-497d-86ed-dc96e9e825d7` at 100 % (it replaced `add3b6a9`, 8636d99 — the rollback
point). Seconds later the new sw.js was served beside 9 of its 186 files still wrong, the start
page among them: the case this release is for. Within a minute all 186 were the build's byte for
byte; `/` answers 200, `/api/health` 401, the Settings chunk carries 9992d50, and a fresh browser
installed the live app and opened it offline. The gates on 9992d50: lint, check, 6 229 tests, smoke
53/53, a11y 588 scans / 0 blocking / 0 warnings, the graph's load path 286 239 B (481 B to spare).
Both devices confirmed on 9992d50 (owner, 2026-12-17).

**Belt release (no migration).** The belt is picked in Settings, white to black, and drawn on Today
and Off the mat (§3, §7 Today, Settings and Rules); white stands in until one is. "For your game" in
the Rules holds for every belt, and the Ask prompt names none. Code only: the belt is the synced
input the Rules already read, so an older version reads it as before.

Released 2026-12-23 (the agent deployed on the owner's "push both repos and deploy once the checks
pass"). The D1 bookmark before the deploy:
`000001ba-00000002-0000514a-563985f4878a4e32fff08d11410c1d5a`; `migrations/` is unchanged since
9992d50. `npm run deploy` of 7cd4d01 → Worker `fffb74e9-724e-40bf-a8a4-bf0b049cd6d0` at 100 % (it
replaced `76aa91d5`, 9992d50's code with the AI key renewed on 2026-12-18 — the rollback point). `/`
answers 200, `/api/health` 401, all 188 files of the offline list are the build's byte for byte, with
its service worker, and the Settings chunk carries 7cd4d01. The gates on 7cd4d01: lint, check, 6 272
tests, smoke 54/54, a11y 588 scans / 0 blocking / 0 warnings, the graph's load path 286 151 B (569 B
to spare).

**Polish release (no migration).** The whole app refined in place, nothing moved, renamed or taken
away: what is typed or answered is kept (§7 Capture, Inbox, Library, Review), Save, Cancel and Back
come back to where you were, the result of a tap is in view and every tap answers (§8 "Press"), the
timer reads from a distance and its run survives a reload (§7 Off the mat), and the keyboard, the
desktop and screen readers get their share. Browser code only. It keeps five new keys on each device
(`matmind.capture-draft`, `matmind.editor-drafts`, `matmind.library-sort`, `matmind.rehearse-setup`,
`matmind.offmat-run`), which an older version does not read.

Released 2026-12-30 (the agent deployed on the owner's "then deploy"). The D1 bookmark before the
deploy: `000001bf-00000002-00005151-d3ffee6fd675a871dc2b82265d821474`; `migrations/` is unchanged
since 7cd4d01. `npm run deploy` of 381e84f → Worker `e9f34591-b1b3-4896-a510-93112f89b3aa` at 100 %
(it replaced `fffb74e9`, 7cd4d01 — the rollback point). `/` answers 200, `/api/health` 401, all 191
files of the offline list are the build's byte for byte, with its service worker, the Settings chunk
carries 381e84f, and a fresh browser installed the live app and opened it offline. The gates on
381e84f: lint, check, 6 550 tests, the graph's load path 286 257 B (463 B to spare); smoke 54/54 and
a11y 588 scans / 0 blocking / 0 warnings, run just before the commit, on the same code but for one
comment.

## 15. Legacy feature checklist (must-have in v1)

Progressive disclosure graph · meta-edges with counts · chain player with trigger+cue
step-through · SRS heat mode · deep links (#node_id raw-id compatible) · Steps/Why/Flow tabs ·
decision-tree rendering (full legacy BRANCH_RE) · self-test blur with cue hint (writes real
review via canAdvanceSrs) · quick-nav Due/Weak/New/A-Game/No-Gi/All · SRS dots + position
worst-child aggregation · sibling swipe · SM-2 quiz 0-5 · cards exist for every technique ·
4-phase rehearsal timer with verbatim legacy prompts · inbox → reviewable AI merge ·
.md/.txt/.docx file import (mammoth) · concepts layer (175) with universal fundamentals ·
concept filter + node highlighting · gi handling ("· gi" suffix, No-Gi filter) · copy-link on
detail · stats block (--stats parity) · markdown+YAML export.
Deliberately deferred to phase 2: push notifications (docs/notifications.md sketch).
Deliberately dropped (owner decision 2026-10-08, §7 "Weekly theme"): legacy `quiz.py --due`,
the queue of every due card of the deck — Review now asks one weekly theme (legacy
`quiz.py <thematic>` done per position, plus once a week every theme card), while the deck's due
state stays visible as a score (graph, Library, What's fading, the picker).

Graph v2 (Phase 1) keeps every graph item above in a new form, drawn as a metro map since the
2026-12 redesign: progressive disclosure = tiers plus the strip of an open position; meta-edges
with counts = one line per position, destination and category, the count on the destination's chip
in the position's card ("Half Guard Top 3"); SRS heat
mode = the always-on mastery fill, retrievability opacity and due pulse (no toggle); concept
filter + node highlighting = the FilterSheet's dim channel; deep links, the lists (quick-nav) and
the chain player unchanged in behaviour (§7).
