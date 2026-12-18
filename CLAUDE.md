# MatMind — Project Context

BJJ knowledge-integration PWA (Cloudflare Workers + D1 + React). Full replacement of the
legacy CLI system at `~/bjj-study-tools` (kept read-only as migration source).

## Training context
- The training days are a code default (`TRAINING_DAYS` in `src/shared/constants.ts`:
  Mon / Wed / Thu / Sat); a review day ends at midnight in Paris (`src/shared/day.ts`).

## The process the app serves (invariants)
capture fast → structure (positions→techniques graph + concept layer) → recall (SM-2, 0–5
self-grade) → rehearse (4-phase visualization + chain player). Offline-first at the gym.

## Stack
- Vite 7 + React 19 SPA, TypeScript strict (no `any`), functional components only.
- Single Cloudflare Worker: Hono v4 under `/api/*`, static assets from `dist/client`.
- D1 = source of truth; Dexie (IndexedDB) local mirror + outbox sync (LWW + revisions).
- React Flow (`@xyflow/react`) + `@dagrejs/dagre` graph (DOM nodes, frozen map layout). vite-plugin-pwa. zod v4 boundaries.
- AI via `@anthropic-ai/sdk` in the Worker only: `claude-haiku-5-5` (capture structuring),
  `claude-opus-4-8` (concepts / recall grading / ask), `claude-opus-5-5` (Check formatting's
  Fix with AI; refusal fallback to opus-4-8). No `temperature` on either Opus.

## Conventions
- `docs/SPEC.md` is the contract — update it when architecture changes.
- Content ids via `sanitizeId()` (lowercase, spaces/hyphens → `_`, apostrophes stripped) —
  shared join key across graph, cards, deep links. Log ids: ULID.
- SM-2 port must match legacy `quiz.py` exactly (banker's rounding!) — golden tests in
  `tests/golden-sm2.json`, regenerate with `scripts/migrate/gen_golden_sm2.py`.
- Notes dialect: H2 = technique, `**If/When/Against/Otherwise:**` bullets render as decision
  trees. Never cache `/api` in the service worker — offline data lives in Dexie.
- Conventional commits. Prettier + ESLint (flat config) — run `npm run lint` before commit.

## Commands
`npm run dev` · `build` · `check` · `lint` · `test` · `smoke` · `migrate` + `migrate:verify` ·
`notes:audit` (house format per card; `-- --backup <zip>` for prod cards) ·
`eval:format` (paid, owner's OK: the Fix with AI route on real-style cards) ·
`deploy`. Local secrets in `.dev.vars` (see `.dev.vars.example`).
