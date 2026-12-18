/**
 * The format-fix eval (SPEC §6 `POST /api/ai/format`, §10 AI format fix): the
 * cases (cases.ts, notes shaped like the deck) — and, with `--backup <zip>`,
 * the owner's own cards whose advice the AI fix applies — sent through the
 * REAL route in-process (`createAiRoutes` over the live Anthropic deps), so
 * the prompt, the retry, the tidy and the word rule are the ones that ship.
 *
 * It spends real API money (Opus 5.5: a few cents a card): run it only with
 * the owner's OK —
 *   npm run eval:format [-- case-id …] [--backup <zip>] [--effort high] [--show]
 * The key comes from ANTHROPIC_API_KEY, else from `.dev.vars` (never printed).
 * `-- --dry` prints each card's advice and the prompt's size, and calls nothing.
 *
 * Pass bar: every card answered 200, the word rule holding on the answer
 * (checked again here, as the app does before it writes), no AI-fixable advice
 * left. It reports the calls (1, or 2 with the retry), the latency, the tokens
 * and the cost, and the model's permitted refusal-fallback targets.
 */
import Anthropic from '@anthropic-ai/sdk';
import { unzipSync } from 'fflate';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { aiAdvice, appliedSummary, canFixWithAi, keepsWords } from '../../src/shared/notesFix';
import { auditDeck, tidyNotes } from '../../src/shared/notesFormat';
import { MODEL_NOTES, MODEL_REASONING, NOTES_FALLBACK_BETA } from '../../src/worker/ai/client';
import { buildFormatSystem, formatRequestText } from '../../src/worker/ai/formatFix';
import { createAiRoutes, liveAiDeps, type AiDeps } from '../../src/worker/routes/ai';
import { readBackup } from '../notes/audit';
import { CASES, type FormatCase } from './cases';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
/** Opus 5.5, $ per million tokens (cache reads 0.05×, 5-minute cache writes 1.25×). */
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } as const;

interface Args {
  only: Set<string>;
  backup: string | null;
  effort: 'medium' | 'high' | null;
  show: boolean;
  dry: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = { only: new Set(), backup: null, effort: null, show: false, dry: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--dry') args.dry = true;
    else if (arg === '--show') args.show = true;
    else if (arg === '--backup') {
      args.backup = argv[i + 1] ?? null;
      i += 1;
    } else if (arg === '--effort') {
      const effort = argv[i + 1];
      if (effort !== 'medium' && effort !== 'high') throw new Error('--effort medium | high');
      args.effort = effort;
      i += 1;
    } else args.only.add(arg);
  }
  return args;
}

/** The key, from the environment or `.dev.vars` — never printed. */
function apiKey(): string | null {
  const fromEnv = process.env.ANTHROPIC_API_KEY;
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  const file = `${ROOT}.dev.vars`;
  if (!existsSync(file)) return null;
  const line = readFileSync(file, 'utf8')
    .split('\n')
    .find((row) => row.startsWith('ANTHROPIC_API_KEY='));
  const value = line?.slice('ANTHROPIC_API_KEY='.length).trim().replace(/^"|"$/gu, '') ?? '';
  return value === '' ? null : value;
}

/** The owner's cards with advice the AI fix applies, from a Settings backup. */
function backupCases(file: string): FormatCase[] {
  const { rows } = readBackup(unzipSync(readFileSync(file)));
  return auditDeck(rows)
    .cards.filter((card) => canFixWithAi(card.before, card.advice))
    .map((card) => ({ id: card.id, name: card.name, notes: card.before }));
}

interface Tally {
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** The live deps, counted (calls, tokens) and, with `--effort`, at another effort. */
function countingDeps(tally: Tally, effort: Args['effort']): AiDeps {
  const live = liveAiDeps.createBetaMessage;
  if (live === undefined) throw new Error('the live deps have no beta call');
  return {
    ...liveAiDeps,
    async createBetaMessage(env, params, signal) {
      tally.calls += 1;
      const sent =
        effort === null
          ? params
          : { ...params, output_config: { ...params.output_config, effort } };
      const message = await live(env, sent, signal);
      tally.input += message.usage.input_tokens;
      tally.output += message.usage.output_tokens;
      tally.cacheRead += message.usage.cache_read_input_tokens ?? 0;
      tally.cacheWrite += message.usage.cache_creation_input_tokens ?? 0;
      return message;
    },
  };
}

const cost = (t: Tally): number =>
  (t.input * PRICE.input +
    t.output * PRICE.output +
    t.cacheRead * PRICE.cacheRead +
    t.cacheWrite * PRICE.cacheWrite) /
  1_000_000;

const rules = (notes: string, name: string): string[] =>
  aiAdvice(tidyNotes(notes, { reviewCard: true, titles: [name] }).advice).map((f) => f.rule);

const indent = (text: string): string =>
  text
    .split('\n')
    .map((line) => `      ${line}`)
    .join('\n');

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const all = [...CASES, ...(args.backup === null ? [] : backupCases(args.backup))];
  const cases = all.filter((c) => args.only.size === 0 || args.only.has(c.id));
  if (args.dry) {
    const system = buildFormatSystem();
    console.log(
      `dry run: ${cases.length} cards; system prompt ${system.length} characters ` +
        `(≈ ${Math.round(system.length / 4)} tokens)`,
    );
    for (const c of cases) {
      const user = formatRequestText(c.name, c.notes, []);
      console.log(`  ${c.id}: ${rules(c.notes, c.name).join(', ')} · ${user.length} characters`);
    }
    return;
  }
  const key = apiKey();
  if (key === null) {
    console.error('No ANTHROPIC_API_KEY in the environment or .dev.vars.');
    process.exitCode = 2;
    return;
  }
  try {
    // The list comes back only with the fallback beta's header.
    const model = await new Anthropic({ apiKey: key }).beta.models.retrieve(MODEL_NOTES, {
      betas: [NOTES_FALLBACK_BETA],
    });
    const allowed = (model as { allowed_fallback_models?: string[] | null })
      .allowed_fallback_models;
    console.log(
      `${MODEL_NOTES}: refusal fallback targets ${allowed == null ? '(not listed)' : allowed.join(', ')}` +
        (allowed != null && !allowed.includes(MODEL_REASONING)
          ? ` — ${MODEL_REASONING} is NOT one of them`
          : ''),
    );
  } catch (error) {
    console.log(`${MODEL_NOTES}: fallback targets unknown (${String(error)})`);
  }

  const env = { ANTHROPIC_API_KEY: key } as unknown as Env;
  const total: Tally = { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const latencies: number[] = [];
  let failures = 0;
  for (const c of cases) {
    const tally: Tally = { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const routes = createAiRoutes(countingDeps(tally, args.effort));
    const started = performance.now();
    const response = await routes.request(
      '/format',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: c.name, notesMd: c.notes }),
      },
      env,
    );
    const seconds = (performance.now() - started) / 1000;
    latencies.push(seconds);
    const body = (await response.json()) as { notesMd?: string; code?: string; error?: string };
    for (const field of ['calls', 'input', 'output', 'cacheRead', 'cacheWrite'] as const) {
      total[field] += tally[field];
    }
    const head = `${c.id} (${c.name}) · ${tally.calls} call${tally.calls === 1 ? '' : 's'} · ${seconds.toFixed(1)} s · $${cost(tally).toFixed(3)}`;
    const before = rules(c.notes, c.name);
    if (response.status !== 200 || body.notesMd === undefined) {
      failures += 1;
      console.log(`FAIL ${head} · ${response.status} ${body.code ?? body.error ?? ''}`);
      console.log(`      advice: ${before.join(', ')}`);
      continue;
    }
    const after = body.notesMd;
    const check = keepsWords(c.notes, after, c.name);
    const left = rules(after, c.name);
    const applied = appliedSummary(
      tidyNotes(c.notes, { reviewCard: true, titles: [c.name] }).advice,
      tidyNotes(after, { reviewCard: true, titles: [c.name] }).advice,
    );
    const pass = check.ok && left.length === 0;
    if (!pass) failures += 1;
    console.log(
      `${pass ? 'PASS' : 'FAIL'} ${head} · ${applied === '' ? 'nothing applied' : applied}` +
        (check.ok ? '' : ` · WORD RULE BROKEN ${JSON.stringify(check)}`) +
        (left.length === 0 ? '' : ` · advice left: ${left.join(', ')}`),
    );
    if (args.show || !pass) console.log(indent(after));
  }
  const sorted = [...latencies].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  console.log(
    `\n${cases.length - failures} of ${cases.length} pass · ${total.calls} calls · ` +
      `median ${median.toFixed(1)} s · tokens in ${total.input} / out ${total.output} / ` +
      `cache read ${total.cacheRead} / cache write ${total.cacheWrite} · $${cost(total).toFixed(2)}` +
      (args.effort === null ? '' : ` · effort ${args.effort}`),
  );
  process.exitCode = failures === 0 ? 0 : 1;
}

await main();
