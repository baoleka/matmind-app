/**
 * The dedup eval (SPEC §3 "One card per move per position", §6): real-style
 * notes (cases.ts) run through the structure call exactly as the Worker
 * makes it — its model, prompt, capture index and JSON schema — against the
 * real deck (scripts/migrate/seed.json + the 0006 fill + the 0008 retag),
 * then resolved by the Inbox plan (`buildMergePlan`) the way the app shows it.
 *
 * It spends real API money (Haiku 5.5: well under $0.01 a run): run it only
 * with the owner's OK, `ANTHROPIC_API_KEY=… npm run eval:dedup [-- case-id …]`
 * (`-- --dry` builds the prompt and calls nothing).
 *
 * Pass bar: every case lands on a right outcome, no entry goes into a card
 * it must never go into, no entry makes a card the case does not expect (a
 * repeat filed as a new card), and at most 2 questions over all cases. It also
 * reports how many lines were not copied word for word from the note
 * ("structure, don't rewrite"), the tokens, the latency and the cost.
 */
import Anthropic from '@anthropic-ai/sdk';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildMergePlan, type MergeEntryDraft } from '../../src/app/screens/inbox/inboxLogic';
import { normalizeNoteLine } from '../../src/shared/dedup';
import { formatProposalNotes } from '../../src/shared/notesFormat';
import type { PositionRow, StructureProposal, TechniqueRow } from '../../src/shared/types';
import { CAPTURE_EFFORT, CAPTURE_MAX_TOKENS, MODEL_CAPTURE } from '../../src/worker/ai/client';
import { buildStructureSystem, formatCaptureIndex } from '../../src/worker/ai/prompts';
import { extractJson, jsonSchemaFor, structureProposalSchema } from '../../src/worker/ai/schemas';
import { CASES, type Outcome } from './cases';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SEED = `${ROOT}scripts/migrate/seed.json`;
const FILL = `${ROOT}scripts/content/triggers-2026-09.json`;
/** Haiku 5.5 up to 100K-token prompts, $ per million tokens (cache reads 0.1×, writes 1.25×). */
const PRICE = { input: 0.1, output: 0.5 } as const;
/** The most questions the whole run may ask. */
const MAX_QUESTIONS = 2;

interface FillEntry {
  id: string;
  kind: 'card' | 'reference';
  trigger?: string;
  type?: string;
}

function loadDeck(): { positions: PositionRow[]; techniques: TechniqueRow[] } {
  if (!existsSync(SEED)) throw new Error(`no ${SEED}: the eval reads the real deck`);
  const seed = JSON.parse(readFileSync(SEED, 'utf8')) as {
    positions: PositionRow[];
    techniques: TechniqueRow[];
  };
  const fill = JSON.parse(readFileSync(FILL, 'utf8')) as { entries: FillEntry[] };
  const byId = new Map(fill.entries.map((entry) => [entry.id, entry]));
  const retag = new Set(['ankle_pick', 'foot_sweep', 'single_leg']);
  const techniques = seed.techniques.map((row) => {
    const entry = byId.get(row.id);
    let next: TechniqueRow = row;
    if (entry?.kind === 'reference') next = { ...row, type: 'reference' };
    if (entry?.kind === 'card') {
      next = { ...row, type: entry.type ?? null, trigger: entry.trigger ?? null };
    }
    return retag.has(row.id) ? { ...next, type: 'takedown' } : next;
  });
  return { positions: seed.positions, techniques };
}

/** What an entry of the plan does, as the case's outcomes name it. */
function outcomeOf(entry: MergeEntryDraft): Outcome {
  const resolution = entry.resolution;
  if (resolution.kind === 'ask') return { ask: resolution.match.id };
  if (entry.existing !== null && entry.action !== 'new') return { into: entry.existing.id };
  return { create: entry.positionId ?? '(new position)' };
}

function same(a: Outcome, b: Outcome): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Lines of the proposed notes whose words are not a run of the note's own
 * words — both read as a notes line is (case, accents, punctuation folded;
 * never plurals or synonyms, which only names fold).
 */
function reworded(note: string, proposal: StructureProposal): string[] {
  const source = ` ${note.split('\n').map(normalizeNoteLine).join(' ')} `;
  const out: string[] = [];
  for (const target of proposal.targets) {
    for (const entry of target.entries) {
      for (const line of entry.notesMd.split('\n')) {
        if (/^\s*#{3,6}\s/u.test(line)) continue;
        const norm = normalizeNoteLine(line);
        if (norm === '' || norm.split(' ').length < 2) continue;
        if (!source.includes(` ${norm} `)) out.push(line.trim());
      }
    }
  }
  return out;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  // --dry: build the prompt and the plan machinery, call nothing (no cost).
  const dry = args.includes('--dry');
  const only = new Set(args.filter((arg) => arg !== '--dry'));
  const cases = CASES.filter((c) => only.size === 0 || only.has(c.id));
  const { positions, techniques } = loadDeck();
  const live = (row: { deleted_at: string | null }) => row.deleted_at === null;
  const index = formatCaptureIndex(
    positions.filter(live),
    techniques.filter(live).map((row) => ({
      id: row.id,
      name: row.name,
      position_id: row.position_id,
      type: row.type,
      trigger: row.trigger,
      leads_to: row.leads_to,
    })),
  );
  const system = buildStructureSystem(index);
  if (dry) {
    console.log(
      `dry run: ${cases.length} cases, capture index ${index.split('\n').length} lines, ` +
        `system prompt ${system.length} characters (≈ ${Math.round(system.length / 4)} tokens)`,
    );
    return;
  }
  const client = new Anthropic({ maxRetries: 1 });
  let failures = 0;
  let questions = 0;
  let rewordedLines = 0;
  let inputTokens = 0;
  // Billed apart: uncached input, cache writes (1.25×) and cache reads (0.1×).
  let uncached = 0;
  let cacheWrite = 0;
  let cacheRead = 0;
  let outputTokens = 0;
  const latencies: number[] = [];

  for (const testCase of cases) {
    const started = Date.now();
    const message = await client.messages.create({
      model: MODEL_CAPTURE,
      max_tokens: CAPTURE_MAX_TOKENS,
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: testCase.note }],
      output_config: {
        format: { type: 'json_schema', schema: jsonSchemaFor('structure') },
        effort: CAPTURE_EFFORT,
      },
    });
    latencies.push(Date.now() - started);
    inputTokens +=
      message.usage.input_tokens +
      (message.usage.cache_creation_input_tokens ?? 0) +
      (message.usage.cache_read_input_tokens ?? 0);
    uncached += message.usage.input_tokens;
    cacheWrite += message.usage.cache_creation_input_tokens ?? 0;
    cacheRead += message.usage.cache_read_input_tokens ?? 0;
    outputTokens += message.usage.output_tokens;
    const extracted = extractJson(message);
    const parsed = extracted.ok ? structureProposalSchema.safeParse(extracted.value) : null;
    if (parsed === null || !parsed.success) {
      failures += 1;
      console.log(`✗ ${testCase.id}: no valid proposal`);
      continue;
    }
    // What the route returns: the proposal in the house format (SPEC §6).
    const formatted = formatProposalNotes(parsed.data);
    const plan = buildMergePlan(formatted, positions, techniques);
    const outcomes = plan.targets.flatMap((target) => target.entries).map(outcomeOf);
    questions += outcomes.filter((outcome) => 'ask' in outcome).length;
    const lines = reworded(testCase.note, formatted);
    rewordedLines += lines.length;
    const hit = outcomes.some((outcome) => testCase.expect.some((ok) => same(ok, outcome)));
    const forbidden = outcomes.filter(
      (outcome) => 'into' in outcome && (testCase.never ?? []).includes(outcome.into),
    );
    // A new card the case does not list: the move filed twice, once as new.
    const stray = outcomes.filter(
      (outcome) => 'create' in outcome && !testCase.expect.some((ok) => same(ok, outcome)),
    );
    const pass = hit && forbidden.length === 0 && stray.length === 0;
    if (!pass) failures += 1;
    console.log(
      `${pass ? '✓' : '✗'} ${testCase.id}: ${outcomes.map((o) => JSON.stringify(o)).join(' ')}` +
        (forbidden.length > 0 ? `  FORBIDDEN ${JSON.stringify(forbidden)}` : '') +
        (stray.length > 0 ? `  STRAY ${JSON.stringify(stray)}` : '') +
        (lines.length > 0 ? `  reworded: ${JSON.stringify(lines)}` : ''),
    );
    for (const entry of parsed.data.targets.flatMap((target) => target.entries)) {
      if (entry.reason !== undefined || entry.maybeSameAs !== undefined) {
        console.log(`    ${entry.name}: ${entry.maybeSameAs ?? ''} ${entry.reason ?? ''}`);
      }
    }
  }

  const cost =
    ((uncached + cacheWrite * 1.25 + cacheRead * 0.1) * PRICE.input + outputTokens * PRICE.output) /
    1_000_000;
  const sorted = [...latencies].sort((a, b) => a - b);
  console.log(
    `\n${cases.length - failures}/${cases.length} cases right · ${questions} questions ` +
      `(at most ${MAX_QUESTIONS}) · ${rewordedLines} reworded lines · ` +
      `median ${sorted[Math.floor(sorted.length / 2)] ?? 0} ms · ` +
      `${inputTokens} in / ${outputTokens} out tokens · $${cost.toFixed(3)}`,
  );
  process.exitCode = failures === 0 && questions <= MAX_QUESTIONS ? 0 : 1;
}

await main();
