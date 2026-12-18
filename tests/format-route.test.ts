/**
 * `POST /api/ai/format` (SPEC §6; §7 Library "Check formatting" → Fix with
 * AI; owner decision 2026-11-03): Claude applies a card's format advice, and
 * the route keeps its version only under the word rule (shared/notesFix.ts)
 * and only when it fixes advice — one fresh retry naming what failed, the
 * best version winning. The model is a test double (AiDeps): the request it
 * gets is pinned, its answers are scripted.
 */
import { describe, expect, it } from 'vitest';
import { keepsWords, tidyForFix, aiAdvice, fixesAdvice } from '../src/shared/notesFix';
import {
  buildFormatSystem,
  FORMAT_EXAMPLES,
  formatRequestText,
  modelAdviceLine,
  retryRequestText,
} from '../src/worker/ai/formatFix';
import { createAiRoutes, type AiDeps } from '../src/worker/routes/ai';
import type { Finding } from '../src/shared/notesFormat';

const env = { ANTHROPIC_API_KEY: 'test-key', DB: null } as unknown as Env;

const NUMBERED = '### Escapes\n\n1. Choking arm side first\n2. Underhook side second';
const STEPS = '### Escapes\n\n- Choking arm side first\n- Underhook side second';

type Scripted =
  { notesMd: string } | { stop: 'refusal' | 'max_tokens' } | { throws: true } | { raw: string };

interface Seen {
  params: Record<string, unknown>;
  beta: boolean;
}

function message(answer: Scripted): unknown {
  if ('throws' in answer) throw new Error('network down');
  if ('stop' in answer) return { stop_reason: answer.stop, content: [] };
  const text = 'raw' in answer ? answer.raw : JSON.stringify(answer);
  return { stop_reason: 'end_turn', content: [{ type: 'text', text }] };
}

/** Routes whose model answers `answers` in turn; `seen` records each request. */
function routesAnswering(answers: Scripted[], seen: Seen[], beta = true) {
  let n = 0;
  const next = (params: unknown, isBeta: boolean): unknown => {
    seen.push({ params: params as Record<string, unknown>, beta: isBeta });
    const answer = answers[n] ?? answers[answers.length - 1] ?? { throws: true };
    n += 1;
    return message(answer);
  };
  const deps: AiDeps = {
    async createMessage(_env, params) {
      return next(params, false) as Awaited<ReturnType<AiDeps['createMessage']>>;
    },
    async streamMessage() {
      throw new Error('not used');
    },
    ...(beta
      ? {
          async createBetaMessage(_env: Env, params: unknown) {
            return next(params, true) as Awaited<
              ReturnType<NonNullable<AiDeps['createBetaMessage']>>
            >;
          },
        }
      : {}),
  };
  return createAiRoutes(deps);
}

async function post(routes: ReturnType<typeof createAiRoutes>, body: unknown) {
  const response = await routes.request(
    '/format',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    env,
  );
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

const userText = (seen: Seen): string => JSON.stringify(seen.params.messages);

describe('POST /api/ai/format: the request', () => {
  it('Opus 5.5, adaptive thinking, the pinned effort, JSON, the refusal fallback; the notes tidied', async () => {
    const seen: Seen[] = [];
    const routes = routesAnswering([{ notesMd: STEPS }], seen);
    const { status, json } = await post(routes, {
      name: 'Back Escape',
      notesMd: '### Escapes\r\n1. Choking arm side first  \n2. Underhook side second',
    });
    expect(status).toBe(200);
    expect(json).toEqual({ notesMd: STEPS });
    expect(seen).toHaveLength(1);
    const params = seen[0]?.params ?? {};
    expect(seen[0]?.beta).toBe(true);
    expect(params).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 16_000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium', format: { type: 'json_schema' } },
      betas: ['server-side-fallback-2026-06-01'],
      fallbacks: [{ model: 'claude-opus-4-8' }],
    });
    expect(params).not.toHaveProperty('temperature');
    expect(JSON.stringify(params.system)).toContain('"cache_control":{"type":"ephemeral"}');
    const user = userText(seen[0] as Seen);
    expect(user).toContain('Card: Back Escape');
    expect(user).toContain('A numbered line: write it as a \\"- \\" step');
    // The model starts from the house format (CRLF and trailing spaces gone).
    expect(user).toContain('<notes>\\n### Escapes\\n1. Choking arm side first\\n2.');
  });

  it('without the beta surface, the same call goes out plain (no fallback)', async () => {
    const seen: Seen[] = [];
    const routes = routesAnswering([{ notesMd: STEPS }], seen, false);
    expect((await post(routes, { name: 'Back Escape', notesMd: NUMBERED })).status).toBe(200);
    expect(seen[0]?.beta).toBe(false);
    expect(seen[0]?.params).not.toHaveProperty('betas');
    expect(seen[0]?.params).not.toHaveProperty('fallbacks');
  });

  it('nothing the AI fixes (no advice, empty notes, kept-as-is only): 422, no call', async () => {
    const seen: Seen[] = [];
    const routes = routesAnswering([{ notesMd: STEPS }], seen);
    for (const notesMd of [STEPS, '   ', '- If he posts: frame']) {
      const { status, json } = await post(routes, { name: 'Card', notesMd });
      expect(status).toBe(422);
      expect(json.code).toBe('nothing-to-fix');
    }
    expect(seen).toHaveLength(0);
  });

  it('400 on a bad body or notes over 8,000 characters; 503 without a key', async () => {
    const routes = routesAnswering([{ notesMd: STEPS }], []);
    expect((await post(routes, { notesMd: NUMBERED })).status).toBe(400);
    expect((await post(routes, { name: '', notesMd: NUMBERED })).status).toBe(400);
    expect((await post(routes, { name: 'Card', notesMd: `1. ${'x'.repeat(8_000)}` })).status).toBe(
      400,
    );
    const response = await routes.request(
      '/format',
      { method: 'POST', body: JSON.stringify({ name: 'Card', notesMd: NUMBERED }) },
      { DB: null } as unknown as Env,
    );
    expect(response.status).toBe(503);
  });
});

describe('POST /api/ai/format: the answer is judged', () => {
  it("the model's layout slips are tidied for it", async () => {
    const seen: Seen[] = [];
    const routes = routesAnswering(
      [{ notesMd: '### Escapes\n* Choking arm side first  \n*   Underhook side second\n\n\n' }],
      seen,
    );
    expect(await post(routes, { name: 'Card', notesMd: NUMBERED })).toEqual({
      status: 200,
      json: { notesMd: '### Escapes\n- Choking arm side first\n- Underhook side second' },
    });
  });

  it('words changed, then a clean retry: the retry wins, and its request named what failed', async () => {
    const seen: Seen[] = [];
    const reworded = STEPS.replace('Choking', 'Strangling');
    const routes = routesAnswering([{ notesMd: reworded }, { notesMd: STEPS }], seen);
    expect(await post(routes, { name: 'Card', notesMd: NUMBERED })).toEqual({
      status: 200,
      json: { notesMd: STEPS },
    });
    expect(seen).toHaveLength(2);
    const retry = userText(seen[1] as Seen);
    expect(retry).toContain('Its words part from the notes');
    expect(retry).toContain('choking arm side first');
    expect(retry).toContain('strangling');
    expect(retry).toContain('<attempt>');
    // A fresh request: one user message, nothing echoed back.
    expect((seen[1]?.params.messages as unknown[]).length).toBe(1);
  });

  it('words changed twice: 422 changed-words, nothing returned to write', async () => {
    const reworded = STEPS.replace('first', 'at first');
    const routes = routesAnswering([{ notesMd: reworded }, { notesMd: reworded }], []);
    const { status, json } = await post(routes, { name: 'Card', notesMd: NUMBERED });
    expect(status).toBe(422);
    expect(json.code).toBe('changed-words');
    expect(json).not.toHaveProperty('notesMd');
  });

  it('words kept but the shape not, twice: 422 changed-shape (not "changed a word")', async () => {
    // Every word kept; a new title naming the card, both times.
    const named = `### Back Escape\n${STEPS.replace('### Escapes\n\n', '### Escapes\n')}`;
    const routes = routesAnswering([{ notesMd: named }, { notesMd: named }], []);
    const { status, json } = await post(routes, { name: 'Back Escape', notesMd: NUMBERED });
    expect(status).toBe(422);
    expect(json.code).toBe('changed-shape');
  });

  it('the notes back unchanged twice: 422 no-gain', async () => {
    const routes = routesAnswering([{ notesMd: NUMBERED }, { notesMd: NUMBERED }], []);
    const { status, json } = await post(routes, { name: 'Card', notesMd: NUMBERED });
    expect(status).toBe(422);
    expect(json.code).toBe('no-gain');
  });

  it('a long step traded for a long section is no gain', async () => {
    const long = `- ${'Grip the sleeve and pull and '.repeat(6)}step`;
    const notes = `${long}\n- Base\n- Post\n- Drive\n- Pivot\n- Sit\n- Hook`;
    const split = `${long
      .slice(2)
      .split(' and ')
      .map((part) => `- ${part}`)
      .join('\n')}\n- Base\n- Post\n- Drive\n- Pivot\n- Sit\n- Hook`;
    const start = tidyForFix(notes, 'Card');
    const traded = tidyForFix(split, 'Card');
    expect(keepsWords(start.text, traded.text, 'Card')).toEqual({ ok: true });
    expect(aiAdvice(start.advice).map((f) => f.rule)).toEqual(['long-step']);
    expect(aiAdvice(traded.advice).map((f) => f.rule)).toEqual(['long-section']);
    expect(fixesAdvice(start.advice, traded.advice)).toBe(false);
    const routes = routesAnswering([{ notesMd: split }, { notesMd: split }], []);
    expect((await post(routes, { name: 'Card', notesMd: notes })).json.code).toBe('no-gain');
  });

  it('a partial fix, then a failed retry: the partial fix stands', async () => {
    const notes = `${NUMBERED}\n3. Lower body third`;
    const partial = `${STEPS}\n3. Lower body third`;
    const seen: Seen[] = [];
    const routes = routesAnswering([{ notesMd: partial }, { throws: true }], seen);
    expect(await post(routes, { name: 'Card', notesMd: notes })).toEqual({
      status: 200,
      json: { notesMd: partial },
    });
    expect(userText(seen[1] as Seen)).toContain('It left this advice open');
  });

  it('of two good versions the one that fixes more wins; a tie goes to the retry', async () => {
    const notes = `${NUMBERED}\n3. Lower body third`;
    const partial = `${STEPS}\n3. Lower body third`;
    const full = `${STEPS}\n- Lower body third`;
    const better = routesAnswering([{ notesMd: partial }, { notesMd: full }], []);
    expect((await post(better, { name: 'Card', notesMd: notes })).json).toEqual({ notesMd: full });
    const worse = routesAnswering(
      [{ notesMd: partial }, { notesMd: `${NUMBERED.replace('1. ', '- ')}\n3. Lower body third` }],
      [],
    );
    expect((await post(worse, { name: 'Card', notesMd: notes })).json).toEqual({
      notesMd: partial,
    });
  });

  it('a refusal: 422 refusal; a cut-off: 502 cut-off; a throw or bad JSON: 502', async () => {
    const refusal = await post(routesAnswering([{ stop: 'refusal' }], []), {
      name: 'Card',
      notesMd: NUMBERED,
    });
    expect(refusal.status).toBe(422);
    expect(refusal.json.code).toBe('refusal');
    const cut = await post(routesAnswering([{ stop: 'max_tokens' }], []), {
      name: 'Card',
      notesMd: NUMBERED,
    });
    expect(cut.status).toBe(502);
    expect(cut.json.code).toBe('cut-off');
    for (const answer of [{ throws: true } as const, { raw: 'not json' }, { raw: '{"notes":1}' }]) {
      const failed = await post(routesAnswering([answer], []), { name: 'Card', notesMd: NUMBERED });
      expect(failed.status).toBe(502);
      expect(failed.json).not.toHaveProperty('notesMd');
    }
  });
});

describe('the prompt (worker/ai/formatFix.ts)', () => {
  it('states the house format and the word rule as the app checks it', () => {
    const system = buildFormatSystem();
    for (const words of [
      'every word stays, in its order',
      '"and"',
      '"then"',
      '"or"',
      'at most 160 characters',
      'At most\n  7 steps',
      '"### "',
      '"---"',
      '*Added from',
      'every "- "\n  line stays a "- " line',
      'A new title never goes between a bold label line',
      '{"notesMd": "…"}',
    ]) {
      expect(system, words).toContain(words);
    }
  });

  it('every worked example keeps the word rule and clears its advice', () => {
    expect(FORMAT_EXAMPLES.length).toBeGreaterThanOrEqual(5);
    for (const example of FORMAT_EXAMPLES) {
      const before = tidyForFix(example.notes, 'Example Card');
      const after = tidyForFix(example.fixed, 'Example Card');
      expect(keepsWords(before.text, after.text, 'Example Card'), example.advice).toEqual({
        ok: true,
      });
      expect(aiAdvice(before.advice).length, example.advice).toBeGreaterThan(0);
      expect(aiAdvice(after.advice), example.advice).toEqual([]);
      expect(buildFormatSystem()).toContain(example.fixed);
    }
  });

  it('one advice line per kind, with the words of its place', () => {
    const at = (rule: Finding['rule'], excerpt?: string): string =>
      modelAdviceLine({ rule, line: null, ...(excerpt === undefined ? {} : { excerpt }) });
    expect(at('long-step', 'Drag his arm')).toBe(
      'A step over 160 characters: split it into shorter steps or details: "Drag his arm"',
    );
    expect(at('crowded-step', 'Grip')).toBe('Several moves in one step: one move per step: "Grip"');
    expect(at('long-section', '')).toContain('(in the first section)');
    expect(at('long-section', 'Finishes')).toContain('in the section: "Finishes"');
    expect(at('deep-nesting', 'Far hand')).toContain('Nested 3 levels deep');
    expect(at('numbered-line', 'Choking arm side')).toBe(
      'A numbered line: write it as a "- " step (the app numbers steps): "Choking arm side"',
    );
    expect(at('indent-ambiguous', 'Frames')).toContain('near "Frames"');
    expect(at('heading-ambiguous')).toContain('"### " line');
  });

  it('a retry carries the notes, the failed version and each problem in words', () => {
    const advice: Finding[] = [{ rule: 'numbered-line', line: 3, excerpt: 'Choking' }];
    const text = retryRequestText(
      'Card',
      NUMBERED,
      advice,
      'the attempt',
      {
        ok: false,
        after: ['escapes'],
        expected: ['choking'],
        found: ['strangling'],
        shape: ['bold-lost', 'title-new'],
      },
      advice,
    );
    expect(text.startsWith(formatRequestText('Card', NUMBERED, advice))).toBe(true);
    expect(text).toContain('after "escapes", the notes say "choking" but it says "strangling"');
    expect(text).toContain('A bold word lost its bold');
    expect(text).toContain('A new title is too long');
    expect(text).toContain('It left this advice open');
    expect(text).toContain('<attempt>\nthe attempt\n</attempt>');
  });
});
