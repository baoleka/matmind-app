# Cloud session tasks

Read [README.md](README.md) first: it has the rules, the gate and the stopping rule.

## Status

- **First session (2026-10-11), done and released:** task A (a quiz holds `?nav=tonight` while a
  question is asked; `6912326`, `5ffc4d9`) and task B (round 22's `sidesOf` lows; `ebce493`). Prod
  is `5ffc4d9`.
- **Second session (2026-10-12, branch `cloud-lows`), done and released (`11ffc79`..`52bfdcb`; prod
  `91f6921`):** L1–L7 and C, and the fixes its review rounds 1–4 asked for. No round found a high,
  and every medium was fixed (4, 1, 1 and 0). L8 ended as a window SPEC names, and L9 as no change,
  as their items allow. Round 5 did not run (a spend limit), so the last commit, `52bfdcb`, has had
  no fresh review.
- **Left:** the lows under "Open lows" and "Accepted, not tasks" below. The five dead-Back classes
  of the URL fuzz header stay out of scope.

## The second session's tasks (done)

Kept for the brief's references to them. The session worked top to bottom: L1–L6 and C were
contained fixes, and L7–L9, which touch the first layout or the address bar, came last.

### L1. Test gap in the `sidesOf` pins (round 28, F3)

- The `||` pin added for a require function covers only the right of `||`.
- The left of `||` and of `??`, and the true branch of `?:`, are pinned by no test, though both
  guards read them.
- The round-21 probe comment in `tests/docs-contract.test.tsx` says "on either side of `?:` or
  `??`", above probe lines that each use one side.

Fix: add about four probe lines, each failing with that side removed from `sidesOf`, and correct the
comment.

### L2. A quiz-held Back before the first layout (round 29)

- **When:** on a device with no stored layout, before the first layout lands.
- **What happens:** a Back during a question parks the whole entry (the core `popstate` in
  `graphStore.ts`). A technique sheet the quiz should hold then opens once the quiz ends and the
  layout lands.

Preferred fix: a quiz-held Back before the first layout parks only what the quiz does not hold. If
that cannot be done without breaking another rule, name the window in the quiz header instead.
Today its "a held part does not come back when the quiz ends" claims more than the code does.

### L3. A Tonight link read after a pick (round 28, F2)

A Tonight link read after a pick, or on the results, still opens the drawer behind the quiz, and
the next question leaves it open. The first Escape then closes it unseen; otherwise it shows when
the quiz ends.

**Owner's choice: hold `?nav=tonight` for the whole quiz.** That covers every phase: asked, picked,
and results. The drawer never shows during a quiz, so a Tonight read during one opens nothing,
Escape acts on the quiz, and nothing reopens after it.

Extend `questionAsked` (`store/helpers.ts`) or add a whole-quiz predicate for `store/nav.ts`, and
update the quiz and nav headers and SPEC's `?nav=tonight` text.

### L4. Two test files fail to collect without the legacy directory

`tests/f9-rehearse.test.ts` and `tests/f10-migrate.test.ts` read `~/bjj-study-tools` in
the body of a `describe.runIf(…)`. Vitest runs that body while collecting, even when the suite is
skipped. Move the reads into the guarded tests or a `beforeAll`. The suites must still run where
the directory exists: the owner re-runs them locally.

### L5. A key chosen on a side, in the listing guard (round 22)

`fs[sync ? 'readdirSync' : 'readdir'](dir)` slips the listing guard. Read a computed key through
`sidesOf` in `keyString` / `keyText` and the element-access checks: a key that may name a listing
counts. A choice between literals is not "a name built at run time" (README): both names are in
the code.

### L6. `createRequire` taken by an assignment destructuring (rounds 19–20)

`let mk; ({ createRequire: mk } = await import('node:module'));` is read by neither guard; only a
declaration destructuring is. Read it in `requireNames`, which both guards share. Then update the
docs that list the forms it reads (`tests/helpers/suiteCount.ts`, around line 615) and README's
guard-scope list.

### C. A screen-level test for the Why-tab guard

`GraphScreen.tsx` `onSheetNavigate`: a Why-tab tap on a concept the view does not know yet does
nothing (round 15). That guard has no test at screen level.

### L7. `ready` re-expands clusters collapsed before the data read (round 17)

This one is recorded only in the local session's notes, not in the repo. `ready` runs
`expandForMatches`, which opens every collapsed position holding a match of the applied filters.
`readyLink`'s doc says the toolbar, quick-nav and the filters are live before `ready`.

First check reachability: can the learner collapse a cluster in the real UI before `ready`?

- If yes: `ready` keeps the learner's collapses. Either expand only what the filters newly match,
  or do not expand where the learner collapsed.
- If not: change nothing, and say why in your report.

### L8. The first-layout residue (round 18)

This one is also recorded only in the local session's notes.

- **What happens:** on a device with no stored layout, a chip the learner picks while the first
  layout runs gives way to the parked link's concepts when the layout lands. `layout/ready` lands
  `pendingDeepLink` as it is, where `ready` filters it through `readyLink`. Check whether a
  selection gives way the same way.
- **Possible fix:** apply `readyLink`'s rule at `layout/ready` too: the learner's selection is the
  target, and their chips keep the link's concepts out.
- **Careful:** during the first layout, a Back parks its whole entry (see L2). Chips set by a Back
  are the location's, not the learner's.

If it cannot be done cleanly, leave the code, name the window in SPEC's URL paragraph, and say why
in your report.

### L9. A Back onto a hand-written `?t=a#b`

`backUnlanded`'s doc (`graphStore.ts`): an entry naming another `#id` than its sheet (`?t=a#b`,
written by hand: the graph writes none) keeps `#b` in the bar while sheet `a` waits.

Fix it only if the fix needs no carrying of parked parts in the address bar (round 12 reverted that
design). Otherwise change nothing: the doc already states it.

## Open lows

- The screen keeps the URLs of the last 8 traversals it read, so that each one's `hashchange` is
  not read again. A Back that leaves the fragment as it was queues no `hashchange`, so its URL
  stays on that list. A `hashchange` to that same URL later, from a fragment typed in the desktop
  address bar, is then not read: the bar names it and the graph does not show it. The app writes
  no bare hash link, so only typing reaches it. Seen by reading `GraphScreen.tsx` at the
  bring-back; not probed.

## Accepted, not tasks

- The five dead-Back classes (the URL fuzz header).
- The deliberate design decisions and guard scopes in [README.md](README.md).
- Guard routes that need obfuscated or pointless code: a unicode-escaped identifier, an awaited
  require function (`createRequire` is synchronous), a `createRequire` key written in quotes or
  brackets (`{ 'createRequire': mk }`; `cloud-lows` review round 2).
- Nine or more traversals queued in one task: the 8-URL list above drops one, so its `hashchange`
  is read twice. That cannot be done by hand.
- In round 28's F1 flow, one Activity show during the quiz drops the parked target, so it never
  lands after the quiz (two did before L3). Since L3 the quiz rewrites the bar after a read that
  names `?nav=tonight`, and the graph's own writes leave a parked part out of the bar, so the next
  location read of that entry (an Activity show, a Back onto it) replaces what is parked with
  nothing. This follows "the next location read replaces it".
