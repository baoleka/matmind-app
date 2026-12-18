# UX redesign: nothing lost

The redesign (branch `ux-redesign`, approved 2026-12-16) may move anything and drop nothing. This
file lists every feature the app had at `eeb62b5` (production), where it was, where it goes, and
what proves it still works. The branch does not merge while a row is open.

**Status:** ☐ open · ☑ moved and proved · ＝ stays where it was, proved after the restyle.

**Proof** names a unit test file, a `npm run smoke` step, an `npm run a11y` target (whose picture is
in the before / after sets), or a hand check in a phone-size browser.

## Shell and navigation

| #   | Feature                                               | Before                    | After                     | Proof                                                                              |     |
| --- | ----------------------------------------------------- | ------------------------- | ------------------------- | ---------------------------------------------------------------------------------- | --- |
| S1  | Five tabs: Today, Graph, Capture (+), Review, Library | bottom bar, rail ≥ 840 px | same; + inside the bar    | `shell.test.tsx`                                                                   | ☑   |
| S2  | Review badge: cards left this week                    | Review tab                | same                      | `shell.test.tsx`                                                                   | ☑   |
| S3  | `g` chords to ten screens, `?` sheet                  | keyboard                  | same, plus `/` for search | `shortcuts.test.ts`                                                                | ☑   |
| S4  | Page crossfade, swipe-back, scroll restored on Back   | everywhere                | same                      | `scroll-restore.test.ts`, `shell.test.tsx`, a browser (Library, 700 px down, Back) | ☑   |
| S5  | Update toast, offline use, share target               | app-wide                  | same                      | `pwa-update-flow.test.ts`, smoke (offline, share, search offline)                  | ☑   |
| S6  | Lock screen, token recovery, first-run import         | before the app            | same, restyled            | smoke (first run), a11y `lock-screen`, `onboarding-token`                          | ☑   |
| S7  | Search from any screen                                | did not exist             | header icon, `/` key      | `search*.test.ts(x)` (4 files), smoke (offline search), a11y `search-*`            | ☑   |

## Today

| #   | Feature                                                     | Before                           | After                                                                    | Proof                                                                    |     |
| --- | ----------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------ | --- |
| T1  | Cards to review this week, progress, Review N cards         | hero card, ring                  | the week's sign, its line of stops                                       | `f4-today-screen.test.tsx`, smoke (the queue drops by one), a11y `today` | ☑   |
| T2  | This week's theme and Change                                | hero row and chips at the bottom | once, on the week's sign                                                 | `f5-today-cards.test.tsx`, a11y `today-theme-picker`                     | ☑   |
| T3  | New week: Keep or Change                                    | hero row                         | the week's sign                                                          | a11y `today-new-week`                                                    | ☑   |
| T4  | No theme yet: pick one                                      | hero                             | the week's sign                                                          | a11y `today-no-theme`                                                    | ☑   |
| T5  | Review ahead when the queue is empty                        | hero, secondary                  | same                                                                     | `f4-today-screen.test.tsx`                                               | ☑   |
| T6  | Weeks on track, weekly target                               | hero line                        | a line of the week's sign                                                | `f4-today.test.ts`, `f4-today-screen.test.tsx`                           | ☑   |
| T7  | Tonight's drill: when / then, cue, Rehearse, Focus on graph | card                             | card; “See on the map”                                                   | `f5-today-cards.test.tsx`, `f4-today-screen.test.tsx`                    | ☑   |
| T8  | Off the mat: belt, today's session, start, done, log        | card                             | card, "Log it" after done                                                | `offmat-today-card.test.tsx`, smoke                                      | ☑   |
| T9  | Rules due, or a competition ≤ 21 days                       | card, when relevant              | a link card each, when relevant                                          | `rules-today-card.test.tsx`, smoke (a question due), a11y `today-rules`  | ☑   |
| T10 | What's fading: three areas, 5-minute rescue                 | list                             | same; the names open their Library page                                  | `f5-today-cards.test.tsx`                                                | ☑   |
| T11 | Yesterday's captures (mornings)                             | list                             | same; each one opens its note or its technique                           | `f5-today-cards.test.tsx`                                                | ☑   |
| T12 | Inbox waiting                                               | not on Today                     | a card, when something waits, one tap away                               | `f4-today-screen.test.tsx`, smoke (from Today), a11y `today-rules`       | ☑   |
| T13 | Sync status, tap to sync                                    | pill, always                     | a word only when something needs you; Sync now in Settings               | `f5-today-cards.test.tsx`, smoke (offline)                               | ☑   |
| T14 | Settings                                                    | gear                             | same                                                                     | a11y `settings`                                                          | ☑   |
| T15 | Review a theme position alone                               | theme chips                      | each position of the theme, with what it has due, opens its Library page | `f5-today-cards.test.tsx`                                                | ☑   |

## Weekly theme picker

| #   | Feature                                                         | Before                      | After | Proof                    |     |
| --- | --------------------------------------------------------------- | --------------------------- | ----- | ------------------------ | --- |
| W1  | Pick 1 to 12 positions, score line per row, Set theme (N cards) | sheet from Today and Review | same  | `weekly-picker.test.tsx` | ☑   |

## Review

| #   | Feature                                                               | Before                           | After                                             | Proof                             |     |
| --- | --------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------- | --------------------------------- | --- |
| R1  | Trigger first, answer in your words, reveal                           | card front                       | same                                              | a11y `review-front`               | ☑   |
| R2  | Check my answer with AI, suggested grade                              | card front and back              | same                                              | `f5-review-card.test.tsx`         | ☑   |
| R3  | Grade 0 to 5 (tap or digit), next interval shown                      | grade row                        | same, always in view                              | a11y `review-back`, smoke         | ☑   |
| R4  | Name-first cards (no trigger), open the technique                     | card                             | same                                              | a11y `review-name-front`, `-back` | ☑   |
| R5  | Filter by position, clear it                                          | chip                             | a cross, and a name that says what it takes off   | a11y `review-empty-position`      | ☑   |
| R6  | Mix positions                                                         | chip in empty states and summary | a switch that says what it does                   | `f5-review-card.test.tsx`         | ☑   |
| R7  | Review ahead, review today's queue, keep going                        | empty states, summary            | same actions as the rows of one card; Done docked | `f5-review-card.test.tsx`         | ☑   |
| R8  | Summary: stronger, faded, stats, weakest, next due, drill for tonight | summary                          | same; the drill is Today’s card                   | a11y `review-summary`             | ☑   |
| R9  | Add a missing trigger from the summary                                | summary rows                     | same                                              | `f5-review-card.test.tsx`         | ☑   |
| R10 | Change theme                                                          | empty states, summary            | same                                              | `f5-review-card.test.tsx`         | ☑   |
| R11 | Skip toast for a card that stopped being one                          | toast                            | same                                              | a11y `review-skip-toast`          | ☑   |

## Rehearse

| #   | Feature                                                        | Before                  | After                      | Proof                                               |     |
| --- | -------------------------------------------------------------- | ----------------------- | -------------------------- | --------------------------------------------------- | --- |
| H1  | Choose the technique: search, sorted by due                    | list under the settings | sheet                      | `f9-rehearse-screen.test.tsx`, a11y `rehearse-pick` | ☑   |
| H2  | Full or quick length, phases                                   | setup                   | same, Start always in view | `f9-rehearse-screen.test.tsx`                       | ☑   |
| H3  | Sound, imagery cues                                            | toggles                 | same                       | `f9-rehearse-screen.test.tsx`                       | ☑   |
| H4  | Four phases, prompts, countdown, tap to pause, screen stays on | session                 | same, no tab bar           | a11y `rehearse`                                     | ☑   |
| H5  | Done: cue, journal an insight, test yourself                   | done screen             | same                       | `f9-rehearse-screen.test.tsx`                       | ☑   |

## Technique page and sheet

| #   | Feature                                                  | Before                 | After                          | Proof                                          |     |
| --- | -------------------------------------------------------- | ---------------------- | ------------------------------ | ---------------------------------------------- | --- |
| D1  | Name, type, A-game, mastery and due date                 | header                 | header, name on the full width | a11y `technique-steps`                         | ☑   |
| D2  | Trigger and cue                                          | header lines (⚡ ◎)    | shared pieces                  | a11y `technique-steps`                         | ☑   |
| D3  | Steps timeline, conditions, Otherwise                    | Steps tab              | same                           | `notes-layout.test.ts`, a11y `technique-steps` | ☑   |
| D4  | Test yourself, with grading                              | Steps tab              | same                           | a11y `technique-selftest`                      | ☑   |
| D5  | Why: concepts by layer, fundamentals                     | Why tab                | same                           | a11y `technique-why`                           | ☑   |
| D6  | Flow: where it comes from, leads to, chain               | Flow tab, three times  | Flow tab, once                 | a11y `technique-flow`                          | ☑   |
| D7  | Videos: add, play at a start time, reorder, edit, remove | Video tab              | same                           | a11y `technique-video`, `-edit`                | ☑   |
| D8  | Edit                                                     | button at the very end | labelled action in the header  | `f6b-technique.test.tsx`                       | ☑   |
| D9  | Copy or share the link                                   | icon                   | icon in the header             | `f6b-technique.test.tsx`                       | ☑   |
| D10 | Legal in my division?                                    | line under the tabs    | same                           | `rules-competition-line.test.tsx`              | ☑   |
| D11 | Swipe to the next technique (sheet)                      | swipe                  | same                           | `graph-screen.test.tsx`                        | ☑   |

## Graph

| #   | Feature                                                                                                   | Before                            | After                                                                                          | Proof                                                                                     |     |
| --- | --------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --- |
| G1  | Pan, pinch, double-tap                                                                                    | gestures                          | same; a double tap beside the stations frames what is open                                     | `graph-gestures.test.ts`, `graph-camera.test.ts`                                          | ☑   |
| G2  | Zoom + and −, fit                                                                                         | three buttons                     | + and − beside Overview with a mouse, on touch when Tools asks for them; Tools → Fit to screen | `graph-dock.test.tsx`, `graph-screen.test.tsx`                                            | ☑   |
| G3  | Open and close a position                                                                                 | tap                               | same, and Overview closes all of it                                                            | smoke (tap a closed position, the whole map)                                              | ☑   |
| G4  | Technique sheet: peek, half, full                                                                         | tap a disc                        | tap the technique, name included                                                               | smoke (real click on a technique), a11y `graph-sheet`                                     | ☑   |
| G5  | Position notes and videos                                                                                 | chevron, long press               | “Notes” on its card, long press                                                                | smoke (position sheet), a11y `graph-position`, `graph-position-menu`                      | ☑   |
| G6  | Search                                                                                                    | dims the map                      | dims, and lists what it finds to tap                                                           | `map-search.test.tsx`, smoke (map search), a11y `graph-search`                            | ☑   |
| G7  | Filters by type and concept                                                                               | sheet                             | sheet; each one that is on is a chip with its ✕                                                | `graph-filters.test.tsx`, `graph-overlays.test.tsx`, a11y `graph-filters`                 | ☑   |
| G8  | Focus, depth 1 or 2                                                                                       | long press, `f`                   | “Focus” on the card and the sheet, long press, `f`; a step is now one technique                | `graph-focus.test.ts`, smoke (focus), a11y `graph-focus`                                  | ☑   |
| G9  | Path preview and Play                                                                                     | long press while focused          | “Path to…”, then tap the end, on the map or in its search; long press; “Rehearse”              | `graph-preview.test.ts`, smoke (focus), a11y `graph-path`                                 | ☑   |
| G10 | Rehearse from here (chain)                                                                                | sheet header, long press          | same, and on the position’s card                                                               | `graph-tour.test.ts`, smoke (tour), a11y `graph-tour`                                     | ☑   |
| G11 | Chain player: pick start, pick end                                                                        | ☰, toasts                        | Tools, then a card that asks for each end                                                      | `graph-dock.test.tsx`, `graph-store.test.ts`                                              | ☑   |
| G12 | Chain rehearsal: reveal, back, auto 2–10 s, loop, video, marks                                            | card                              | same; the seconds are a button beside Auto                                                     | `graph-surfaces.test.tsx`, smoke (tour), a11y `graph-tour-shown`                          | ☑   |
| G13 | Recall mode and card, 0–5                                                                                 | ☰, sheet header                  | Tools, the sheet’s Recall                                                                      | `graph-recall.test.ts`, smoke (recall), a11y `graph-recall`, `-card`, `-answer`           | ☑   |
| G14 | Fill in the map                                                                                           | ☰                                | Tools                                                                                          | `graph-quiz.test.ts`, smoke (quiz), a11y `graph-quiz`, `-answer`                          | ☑   |
| G15 | Mastery lens and legend                                                                                   | ☰                                | Tools                                                                                          | `graph-lens.test.ts`, smoke (lens), a11y `graph-lens`                                     | ☑   |
| G16 | Arrange by hand, auto-arrange, expand all, collapse all                                                   | ☰                                | Tools, Arrange on the position’s card too                                                      | `graph-screen.test.tsx`, `graph-arrange.test.ts`, smoke (map tools), a11y `graph-arrange` | ☑   |
| G17 | Eight lists: Due, Weak, New, A-Game, No-Gi, All, Gaps, Tonight                                            | quick navigation                  | “Lists”, all eight in sight; a desktop’s panel shows them while nothing is open                | `graph-screen.test.tsx`, `graph-gaps.test.ts`, a11y `graph-lists`                         | ☑   |
| G18 | Rehearse tonight's chain                                                                                  | Tonight list                      | same                                                                                           | `graph-tonight.test.ts`, smoke (tour)                                                     | ☑   |
| G19 | Trail, due arrows at the edges, back pill                                                                 | appear by themselves              | same; the trail shares the row under the search                                                | `graph-trail.test.ts`, `graph-wedges.test.ts`, `graph-overlays.test.tsx`                  | ☑   |
| G20 | Leads-to chips around an open position                                                                    | ring                              | on its card, names whole; a chip rings its station                                             | `graph-portal.test.ts`, `graph-dock.test.tsx`                                             | ☑   |
| G21 | Every technique of an open position named                                                                 | labels cut at 14 letters          | every name whole, and where each leads                                                         | `map-strip.test.ts`, smoke (tap a closed position)                                        | ☑   |
| G22 | Deep links: technique, position, concept, tonight                                                         | URLs                              | same                                                                                           | `graph-url.test.ts`, `graph-url-history.test.ts`, smoke (hash change, cold load)          | ☑   |
| G23 | Keyboard map, hover card, side panel                                                                      | desktop                           | same; the panel always holds something                                                         | `graph-keyboard.test.ts`, `graph-overlays.test.tsx`, smoke (desktop 1280)                 | ☑   |
| G24 | Saved arrangement, synced                                                                                 | both devices                      | untouched: what is open makes room in the drawing only                                         | `map-drawn.test.ts`, `graph-store-binding.test.ts`, smoke (another client)                | ☑   |
| G25 | How many are due in a position, how well it is known, how many techniques go from one to the next         | badge, fill, a number on the line | badge, fill from below, a number on the “Leads to” chip                                        | `graph-nodes.test.tsx`, `graph-dock.test.tsx`                                             | ☑   |
| G26 | A technique close up: its When, gi and video marks, the ease ring; the ripple and the bloom after a grade | on the line, on the disc          | in its row, on the disc                                                                        | `graph-nodes.test.tsx`, `graph-encoding.test.ts`, `graph-bloom.test.ts`                   | ☑   |

## Library and editors

| #   | Feature                                                           | Before             | After                                                                                              | Proof                                                                                                              |     |
| --- | ----------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --- |
| L1  | Search positions, matching techniques named                       | field              | the app's one search in the same field: techniques, concepts and rules too, each opened in one tap | `f7-library-screen.test.tsx`, smoke (its search), a11y `library-search`                                            | ☑   |
| L2  | Sort: order, A–Z, due, recent (kept in the URL)                   | full-width control | a small “Order” list on the heading's line                                                         | `f7-library-screen.test.tsx`                                                                                       | ☑   |
| L3  | Positions and thematic groups                                     | list               | same, each position with how well its cards are known                                              | `f7-library-screen.test.tsx`, a11y `library`                                                                       | ☑   |
| L4  | New position, new technique                                       | + buttons          | same                                                                                               | `f7-library-screen.test.tsx`                                                                                       | ☑   |
| L5  | Position page: notes, videos, techniques                          | in that order      | techniques first, then the notes (their start, when long), then the videos                         | `f7-library-screen.test.tsx`, a11y `library-position`                                                              | ☑   |
| L6  | Technique editor: every field, repeat warning, merge into, delete | one long column    | same fields, in groups, the notes beside their preview on a desktop                                | `f7-editors.test.tsx`, `f7-editor-dedup.test.tsx`, smoke, a11y `library-editor`, `-armed`, `-repeat`, `-reference` | ☑   |
| L7  | Position editor                                                   | sheet              | same, in the same groups                                                                           | `f7-editors.test.tsx`, a11y `library-editor-position`                                                              | ☑   |
| L8  | Concepts, AI suggestion                                           | editor             | same; what the AI adds can be taken back on the spot                                               | `f7-editors.test.tsx`                                                                                              | ☑   |
| L9  | Find duplicates: merge, keep both, undo, recently merged          | end of the list    | Tools, end of the list                                                                             | `deck-check-screen.test.tsx`, `deck-check-live.test.tsx`, smoke, a11y `library-deck-check`                         | ☑   |
| L10 | Check formatting: tidy, fix with AI, all, undo                    | end of the list    | Tools, end of the list                                                                             | `format-check.test.tsx`, smoke, a11y `library-format-check`, `-how`, `-fix`                                        | ☑   |
| L11 | Two panes on desktop                                              | ≥ 840 px           | same                                                                                               | `f7-library-screen.test.tsx`, smoke (840–874 px), a11y desktop passes                                              | ☑   |
| L12 | Rules                                                             | end of the list    | top of the list, beside the Inbox                                                                  | `f7-library-screen.test.tsx`, smoke (Library → Rules)                                                              | ☑   |

## Capture and Inbox

| #   | Feature                                                       | Before               | After                                                                        | Proof                                                                                         |     |
| --- | ------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | --- |
| C1  | Type, save, Ctrl / ⌘ + Enter, draft kept                      | Capture              | same; the note has the whole screen                                          | `f8-capture-screen.test.tsx`, smoke, a11y `capture-empty`, `-draft`                           | ☑   |
| C2  | Import .md, .txt, .docx; 1 MB limit                           | bottom bar           | header                                                                       | `f8-capture-screen.test.tsx`                                                                  | ☑   |
| C3  | Clear the draft                                               | bottom bar           | beside Save, once there is text, with Undo                                   | `f8-capture-screen.test.tsx`, smoke (Clear, Undo)                                             | ☑   |
| C4  | Share from another app; attach a video link                   | banner               | same, over Save: the text never moves                                        | `f8-capture-screen.test.tsx`, smoke (share), a11y `capture-video`                             | ☑   |
| C5  | Structure now, Later, View in inbox                           | panel above the text | over Save; its cross is “Later”                                              | `f8-capture-screen.test.tsx`, a11y `capture-saved`                                            | ☑   |
| I1  | Inbox list: preview, source, age, state                       | from Capture         | from Capture, Library and Today                                              | `f8-inbox-screen.test.tsx`, smoke (from Today), a11y `inbox-list`                             | ☑   |
| I2  | Structure with AI, convert by hand                            | item                 | same                                                                         | `f8-inbox-screen.test.tsx`, smoke (convert manually), a11y `inbox-one`                        | ☑   |
| I3  | Merge preview: accept or not, every field editable, questions | all fields open      | the same fields, folded under Details, open by themselves when one needs you | `f8-inbox-screen.test.tsx`, `f8-inbox-dedup-screen.test.tsx`, a11y `inbox-accept`, `-dedup-*` | ☑   |
| I4  | Goes to, notes compared, edit notes                           | entry card           | same                                                                         | `f8-inbox-dedup-screen.test.tsx`, `f8-inbox-screen.test.tsx`                                  | ☑   |
| I5  | Apply N, with what is missing                                 | footer               | same, with a way to what is missing                                          | `f8-inbox-dedup-screen.test.tsx`, smoke (a question holds Apply)                              | ☑   |
| I6  | Tag concepts after Apply                                      | step                 | same                                                                         | `f7-editors.test.tsx` (the list), a11y `inbox-filed`                                          | ☑   |
| I7  | Discard, reject all                                           | one tap, gone        | Undo, and a Discarded list with Restore                                      | `f8-inbox-screen.test.tsx`, smoke (Undo, Restore), a11y `inbox-discarded`                     | ☑   |

## Off the mat

| #   | Feature                                                                            | Before          | After                                                             | Proof                                                                                  |     |
| --- | ---------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --- |
| O1  | Week: arrows, belt, stats, essentials, 7-day strip                                 | top of the week | same facts, the next session first; each tile goes to its card    | `offmat-screen.test.tsx`, a11y `offmat-week`                                           | ☑   |
| O2  | Context: competition phase, load alert, lighter week                               | notes           | notes over the 7 days; the lighter week under the sessions        | `offmat-screen.test.tsx`                                                               | ☑   |
| O3  | Sessions: steps at this week's dose, why, start the timer                          | cards           | cards: Start and Mark done first, then the steps                  | `offmat-screen.test.tsx`, a11y `offmat-why`                                            | ☑   |
| O4  | Log: day, effort, distances, heart rates, rounds, reps                             | under the steps | first once done, same fields, effort in two lines of five         | `offmat-fields.test.tsx`, `offmat-screen.test.tsx`                                     | ☑   |
| O5  | Weigh-in, club session effort, week notes                                          | end of the week | same; the Weigh-in tile leads there, and it leads to your margins | `offmat-screen.test.tsx`, smoke (offline weigh-in)                                     | ☑   |
| O6  | Timer: four programmes, dose, controls, sound, log to my week                      | Timer view      | same, the screen to itself from Play until logged                 | `offmat-timer.test.tsx`, `offmat-screen.test.tsx`, smoke, a11y `offmat-timer`, `-done` | ☑   |
| O7  | Running timer bar on the other views                                               | mini bar        | same; the timer's cross leads to it                               | `offmat-screen.test.tsx`, smoke                                                        | ☑   |
| O8  | Progress: tiles, charts, indicators, tables                                        | Progress view   | same                                                              | `offmat-progress.test.tsx`, a11y `offmat-progress`                                     | ☑   |
| O9  | Compete: events, countdown, phases, checklist, game plan, routine, weight, reviews | Compete view    | same text: this week, the checklist, the plan, then “To look up”  | `offmat-compete.test.tsx`, a11y `offmat-compete`, `-open`, `-form`                     | ☑   |
| O10 | Settings: club slots, sparring, max heart rate, sound                              | gear            | same                                                              | `offmat-settings.test.tsx`, a11y `offmat-settings`                                     | ☑   |

## Rules

| #   | Feature                                           | Before                       | After                                     | Proof                                                                     |     |
| --- | ------------------------------------------------- | ---------------------------- | ----------------------------------------- | ------------------------------------------------------------------------- | --- |
| U1  | Can I…? by technique, attire and division         | third block, division needed | first, usable at once                     | `rules-screen.test.tsx`, smoke, a11y `rules-hub-ask`, `-hub`              | ☑   |
| U2  | Division and Change                               | hub                          | in “Can I…?”, one sheet                   | smoke, a11y `rules-division-sheet`                                        | ☑   |
| U3  | Next competition: what applies, drill it          | hub                          | same, and the way to your plan in Compete | `rules-screen.test.tsx`, `rules-nav.test.tsx`                             | ☑   |
| U4  | Three rulebooks with their sources                | hub                          | same                                      | `rules-screen.test.tsx`, smoke (offline), a11y `rules-federation`         | ☑   |
| U5  | Compare the federations                           | hub                          | same                                      | `rules-screen.test.tsx`, a11y `rules-compare`                             | ☑   |
| U6  | Eight hard calls, with progress                   | hub                          | same                                      | `rules-topic.test.tsx`, a11y `rules-topic`                                | ☑   |
| U7  | Drill: topics, new questions, explain it, summary | start page, then questions   | one tap, same options; Next stays in view | `rules-nav.test.tsx`, `rules-drill.test.tsx`, smoke, a11y `rules-drill-*` | ☑   |

## Settings

| #   | Feature                                        | Before  | After                                                                                             | Proof                                                                                         |     |
| --- | ---------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | --- |
| E1  | Training: weekly target, days                  | third   | first                                                                                             | `f4-settings-screen.test.tsx`                                                                 | ☑   |
| E2  | Appearance: theme, text size, motion, haptics  | fourth  | second                                                                                            | `f4-settings-screen.test.tsx`, a11y `settings`                                                | ☑   |
| E3  | AI on or off                                   | fifth   | third                                                                                             | `f4-settings-screen.test.tsx`                                                                 | ☑   |
| E4  | Sync now, pending, failed changes, full resync | second  | fourth, in plain words; the two resync buttons did the same thing and are one, in the danger zone | `f4-settings-screen.test.tsx`                                                                 | ☑   |
| E5  | Backup download, storage                       | seventh | fifth                                                                                             | `f4-settings-screen.test.tsx`, smoke (zip)                                                    | ☑   |
| E6  | Stats, hardest 5                               | sixth   | sixth                                                                                             | `f4-settings-screen.test.tsx`                                                                 | ☑   |
| E7  | Change password, log out                       | first   | seventh, form folded                                                                              | `f4-settings-screen.test.tsx`, `settings-signin.test.tsx`, a11y `settings-password`, `-armed` | ☑   |
| E8  | Clear local data                               | eighth  | eighth: “Reload from the server”                                                                  | `f4-settings-screen.test.tsx`                                                                 | ☑   |
| E9  | Version and build                              | last    | last                                                                                              | `f4-settings-screen.test.tsx`                                                                 | ☑   |

## Faster than before

Counted in a phone-size browser at the end, from Today unless noted.

| Task                                           | Before                                         | After                                |     |
| ---------------------------------------------- | ---------------------------------------------- | ------------------------------------ | --- |
| Open a technique you can name                  | Library, position, technique                   | search, type, tap (2 taps)           | ☑   |
| Find a technique on the map                    | type, look for the disc still lit, tap it      | Graph, type, tap the result (3 taps) | ☑   |
| See what waits in the Inbox the next afternoon | +, Inbox                                       | one tap                              | ☑   |
| Edit a card from the map                       | tap, drag the sheet up, scroll, Edit           | tap, Edit (2 taps)                   | ☑   |
| Focus on a position or a technique             | long press                                     | tap, Focus (2 taps)                  | ☑   |
| Bring back a discarded capture                 | not possible                                   | Undo (1 tap), or the Discarded list  | ☑   |
| Is this move legal for me?                     | Library, scroll to the end, open, scroll, type | search, type, tap (2 taps)           | ☑   |
| Change the theme or the text size              | Settings, past security and sync               | first screen of Settings (1 tap)     | ☑   |
