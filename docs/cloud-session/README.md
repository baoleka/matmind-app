# Cloud session brief

Written on 2026-10-11 by the local session that ran the backlog sweep and adversarial review rounds
6–27, and updated after each cloud session: both sessions' tasks are on `main` and released (the
second one's, `cloud-lows`, in prod `91f6921`). [TASKS.md](TASKS.md) has the status and what is
left. This file is how to do it.

## Where things are

- The contract is `docs/SPEC.md`; the project rules are in `CLAUDE.md`.
- The graph store is `src/app/screens/graph/graphStore.ts` plus `store/*.ts` (slices and helpers).
  The URL model is in `urlState.ts`, the effect runner in `effects.ts`, and the screen in
  `GraphScreen.tsx`.
- URL tests:
  - `tests/graph-url-history.test.ts` runs the real reducer and runner over a fake history
    (`tests/helpers/historyWorld.ts`).
  - `tests/graph-url-fuzz.test.ts` is a seeded fuzz. Its header lists every invariant it checks
    and the five known dead-Back classes.
- Tooling guards:
  - `tests/static-imports-code.test.ts` holds the comment-stripper guard.
  - `tests/docs-contract.test.tsx` holds the listing guard and the guide's count pin.
  - `tests/helpers/suiteCount.ts` holds the count guard (`uncountable`) and the readers both
    guards share (`requireNames`, `makesRequire`, `isRequireCallee`, `sidesOf`).

## Setup

- Use Node 20, then `npm ci`.
- The working branch (named in the paste prompt: `cloud-lows` for the second session) starts with
  one commit that adds `scripts/migrate/seed.json`. That file is the owner's content and is
  gitignored on `main`; the graph tests read it. Never modify, revert or remove that commit. The
  owner copies only your commits back onto `main`, then deletes the branch: never push after your
  final report.
- `npm run check` runs `wrangler types` first and needs no login.
- Notes from the first cloud session:
  - Node 20 lives at `/opt/node20/bin`; the machine's default is Node 22.
  - `npm run check` needs `.dev.vars`: copy it from `.dev.vars.example`.
  - `tests/f9-rehearse.test.ts` and `tests/f10-migrate.test.ts` skip their legacy suites there,
    because the legacy directory is missing (until TASKS.md L4 they failed to collect).
  - Prettier also flags the frozen `docs/graph-v2-learning-spec.md`, `docs/learning-loop-spec.md`
    and `docs/notifications.md`. Expect that too.

## Rules

- TypeScript strict, with no `any`. Functional components only. Code and comments in English, in
  the style of the surrounding code (comment density, naming).
- Prove, then fix. For each defect, first write a test that fails on the unfixed code:
  1. save the fixed file;
  2. run `git checkout HEAD -- <file>`;
  3. run the test and see it fail;
  4. copy the fixed file back.

  Then commit the test and the fix together.

- Conventional commits: `fix(graph): …`, `fix(tests): …`, `docs: …`. Make one commit per task.
  Each message says what was wrong and what changed.
- `docs/SPEC.md` is the contract, so update it when behaviour changes. A comment or doc that claims
  more than the code does is a defect.
- Gate before every commit:
  - `npm test`, `npm run lint`, `npm run check`;
  - `npx prettier --check src tests docs`. Only `tests/golden-sm2.json` is expected to be flagged
    (it is generated).

  `docs/GUIDE.md`'s "**Verification**: N unit tests" and `SUITE_PIN` in
  `tests/docs-contract.test.tsx` move together. That happens only when the suite leaves its 50-wide
  bucket, and the failure message says what to write. The suite was 3,729 tests when this brief
  was written; `cloud-lows` re-pinned N at 3,750, so the bucket is [3750, 3800).

- Push only your working branch. Never push to `main`, never deploy, never run `wrangler`
  against anything remote, and never touch `migrations/`.
- Do not run `npm run smoke`, `npm run a11y`, `npm run screenshots` or `npm run graph:perf`: they
  need the owner's machine. Your report says they are still to run.

## Deliberate decisions: do not "fix" these

The graph URL model is described in SPEC's URL and Filters paragraphs:

- The address bar says what the graph shows. After a location read with nothing of it parked, the
  entry is rewritten (a replace, never a history move) to `urlForState`. A location read is a link,
  an Activity show, Back or Forward, or the first read that `ready` lands.
- A Back or Forward the graph sees applies one layer of the entry it lands on (its sheet, else its
  `#id`, else its concepts). It parks only what that layer could not land.
  - When it crosses router entries, it writes nothing, and the screen then reads the entry it
    landed on as a link.
  - The `hashchange` it queues after its `popstate` is not read again, nor one whose URL a read
    since has rewritten.
  - A Back the hidden graph never saw is read as a link on the next show.
- A parked part waits in the store, and the next location read replaces it. The graph's own writes
  leave it out of the bar.
- The five dead-Back classes in the fuzz header are known and accepted. Removing them needs a
  redesign of how the graph uses history, and in rounds 21–27 every patch there opened a new case.
  Do not try to remove them.
- Filters and links:
  - A sync opens no cluster of its own.
  - A location read that applies concepts opens the matches of the concepts it adds to the
    selection.
  - The learner's own filter changes expand every match.
  - "Clear filters" clears concepts and type in one step.
  - A Why-tab tap on a concept the graph does not know yet does nothing.
- A quiz holds a link's sheet and technique while a question is asked, and leaves them out of the
  bar. It holds `?nav=tonight` too, for the whole quiz: asked, picked and results (TASKS.md, L3).
  A sheet the view does not have yet is not held: it waits, parked. After a Back across router
  entries, the screen's re-read rewrites the bar, not the Back.

Each tooling guard documents its scope and calls itself a tripwire, not a proof:

- The stripper guard judges only a cut's own pattern, written there or held by a plain `const` of
  the same file.
- The listing guard:
  - does not follow fs handed to a function as a parameter (a mock factory's `importOriginal`
    included), or a name built at run time;
  - does not read a file's `vi.mock('node:fs')`;
  - treats a plain part of fs (`readFileSync`, `constants`, a type) and `vi.importMock` as no
    listing.
- Neither guard reads an awaited require function. Both read `createRequire` destructured in a
  declaration or an assignment (TASKS.md L6). Require-function names are matched across a file,
  not by scope.

## Process and stopping rule

1. Do the tasks in [TASKS.md](TASKS.md), in its order, one commit each.
2. Then run one adversarial review of your commits: a fresh subagent told to break them, using the
   severity framing below. It writes and runs a probe for every suspected defect and reports only
   demonstrated findings.
3. If the review finds no high or medium, you are done. If it finds one, stop: do not fix it and do
   not run another round. Report the findings, with options and their cost, and let the owner
   decide. A review round has cost about 350–560k tokens.

Severity:

- **High:** a crash, data loss, a masked name in the address bar, or a broken Back/Forward in an
  ordinary flow outside the five known classes.
- **Medium:**
  - a wrong visible state in a reachable flow;
  - a regression of an earlier fix;
  - a doc or comment that claims more than the code does;
  - a guard false positive on ordinary test code.
- **Low:** anything else.

## Your final report

- each commit (sha and one line);
- the test count and the gate results;
- the review's findings;
- what is still to run on the owner's machine: smoke, a11y and `graph:perf`.
