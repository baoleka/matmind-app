/**
 * F2 unit tests — AI plumbing (SPEC §6), no network: output_config JSON
 * schemas (additionalProperties:false + required on every object node, no
 * min/max, no recursion markers), stop_reason guards checked BEFORE content,
 * hallucinated-concept-id filtering, and the keyword ranker for /ask.
 */
import { describe, expect, it } from 'vitest';
import {
  buildAskSystem,
  buildStructureSystem,
  formatCaptureIndex,
  INDEX_TRIGGER_MAX,
  keywords,
  rankTopNotes,
  scoreDoc,
} from '../src/worker/ai/prompts';
import { createAiRoutes, type AiDeps } from '../src/worker/routes/ai';
import {
  extractJson,
  filterConceptSuggestions,
  jsonSchemaFor,
  type AiMessageLike,
} from '../src/worker/ai/schemas';
import type { ConceptSuggestion } from '../src/shared/types';

const FORBIDDEN_KEYS = [
  'minimum',
  'maximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
];

function walk(node: unknown, visit: (obj: Record<string, unknown>) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
    return;
  }
  if (typeof node === 'object' && node !== null) {
    const obj = node as Record<string, unknown>;
    visit(obj);
    for (const value of Object.values(obj)) walk(value, visit);
  }
}

describe('the ask prompt', () => {
  it('assumes nothing of the athlete: no belt, no game of their own', () => {
    const said = buildAskSystem('(the index)').replace(/\s+/g, ' ');
    expect(said).toContain("Answer questions about the user's OWN game plan and notes.");
    expect(said).not.toMatch(/\b(?:white|blue|purple|brown|black) belt\b|focus areas/);
  });
});

describe('jsonSchemaFor (§6 output_config constraints)', () => {
  it.each(['structure', 'concepts', 'recall-grade'] as const)(
    '%s: every object node has additionalProperties:false and a required array; no min/max anywhere',
    (endpoint) => {
      const schema = jsonSchemaFor(endpoint);
      let objectNodes = 0;
      walk(schema, (obj) => {
        for (const key of FORBIDDEN_KEYS) {
          expect(obj, `forbidden key ${key}`).not.toHaveProperty(key);
        }
        if (obj.type === 'object') {
          objectNodes += 1;
          expect(obj.additionalProperties).toBe(false);
          expect(Array.isArray(obj.required)).toBe(true);
        }
        expect(obj).not.toHaveProperty('$ref'); // no recursion
      });
      expect(objectNodes).toBeGreaterThan(0);
    },
  );

  it('recall-grade constrains quality to the 0-5 enum (min/max are not allowed)', () => {
    const schema = jsonSchemaFor('recall-grade') as {
      properties: { suggestedQuality: { enum: number[] } };
    };
    expect(schema.properties.suggestedQuality.enum).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe('extractJson (§6 stop_reason BEFORE content)', () => {
  const textMessage = (text: string, stopReason: string | null = 'end_turn'): AiMessageLike => ({
    stop_reason: stopReason,
    content: [{ type: 'text', text }],
  });

  it('a refusal and a cut-off answer carry a code the client can name (review 17)', () => {
    expect(extractJson(textMessage('{"x":1}', 'refusal'))).toMatchObject({
      ok: false,
      code: 'refusal',
    });
    expect(extractJson(textMessage('{"x"', 'max_tokens'))).toMatchObject({
      ok: false,
      code: 'cut-off',
    });
    expect(extractJson(textMessage('not json', 'end_turn'))).not.toHaveProperty('code');
  });

  it('refusal → 422 with a friendly message, even if content is present', () => {
    const result = extractJson(textMessage('{"x":1}', 'refusal'));
    expect(result).toMatchObject({ ok: false, status: 422 });
  });

  it('max_tokens → 502, even if content is present', () => {
    const result = extractJson(textMessage('{"x":1}', 'max_tokens'));
    expect(result).toMatchObject({ ok: false, status: 502 });
  });

  it('parses the FIRST text block on a clean stop', () => {
    const message: AiMessageLike = {
      stop_reason: 'end_turn',
      content: [
        { type: 'thinking' }, // thinking blocks carry no text
        { type: 'text', text: '{"suggestions":[]}' },
      ],
    };
    expect(extractJson(message)).toEqual({ ok: true, value: { suggestions: [] } });
  });

  it('malformed JSON or missing text block → 502', () => {
    expect(extractJson(textMessage('not json'))).toMatchObject({ ok: false, status: 502 });
    expect(extractJson({ stop_reason: 'end_turn', content: [] })).toMatchObject({
      ok: false,
      status: 502,
    });
  });
});

describe('filterConceptSuggestions (§6 drop hallucinated ids)', () => {
  const suggestion = (conceptId: string): ConceptSuggestion => ({
    conceptId,
    confidence: 'high',
    reason: 'r',
  });
  const valid = new Set([
    'kuzushi',
    'frames',
    'base',
    'levers',
    'wedges',
    'posts',
    'hooks',
    'angles',
  ]);
  const universal = new Set(['base']);

  it('drops ids missing from the D1 taxonomy (hallucinations)', () => {
    const kept = filterConceptSuggestions(
      [suggestion('kuzushi'), suggestion('made_up_id')],
      valid,
      universal,
      [],
    );
    expect(kept.map((s) => s.conceptId)).toEqual(['kuzushi']);
  });

  it('drops universal + already-tagged + duplicate ids', () => {
    const kept = filterConceptSuggestions(
      [suggestion('base'), suggestion('frames'), suggestion('frames'), suggestion('kuzushi')],
      valid,
      universal,
      ['kuzushi'],
    );
    expect(kept.map((s) => s.conceptId)).toEqual(['frames']);
  });

  it('caps at 6', () => {
    const kept = filterConceptSuggestions(
      ['kuzushi', 'frames', 'levers', 'wedges', 'posts', 'hooks', 'angles'].map(suggestion),
      valid,
      universal,
      [],
    );
    expect(kept).toHaveLength(6);
  });
});

describe('rankTopNotes (§6 keyword ranking for /ask)', () => {
  const docs = [
    {
      id: 'knee_slide',
      title: 'Half Guard Top / Knee Slide',
      text: 'Pin the near knee, slide the shin through',
    },
    {
      id: 'dogfight',
      title: 'Half Guard Bottom / Dogfight',
      text: 'Come up on the underhook side',
    },
    {
      id: 'ankle_pick',
      title: 'Standing / Ankle Pick',
      text: 'Pull the collar down, grab behind the heel',
    },
  ];

  it('tokenizes to lowercase words of length >= 3', () => {
    expect(keywords('How do I do the Knee-Slide?')).toEqual(['how', 'the', 'knee', 'slide']);
  });

  it('weights title matches over body matches', () => {
    const words = ['knee', 'slide'];
    const [kneeSlide, dogfight] = docs;
    if (!kneeSlide || !dogfight) throw new Error('fixture missing');
    expect(scoreDoc(words, kneeSlide)).toBeGreaterThan(scoreDoc(words, dogfight));
  });

  it('returns only matching docs, best first, capped at n', () => {
    const top = rankTopNotes('how to finish the knee slide against half guard', docs, 2);
    expect(top.map((d) => d.id)).toEqual(['knee_slide', 'dogfight']);
    expect(rankTopNotes('wristlock', docs, 2)).toEqual([]);
  });
});

// ─── The structure call carries the dedup judgement (§3, §6) ─────────────────

describe('formatCaptureIndex (the deck as /structure sees it)', () => {
  const positions = [
    { id: 'half_guard_top', name: 'Half Guard Top', kind: 'position' },
    { id: 'side_control_top', name: 'Side Control Top', kind: 'position' },
    { id: 'guard_passing', name: 'Guard Passing', kind: 'thematic' },
  ];
  const techniques = [
    {
      id: 'knee_slide',
      name: 'Knee Slide',
      position_id: 'half_guard_top',
      type: 'pass',
      trigger: 'They hold the knee shield, hips stuck on the mat',
      leads_to: 'Side Control Top',
    },
    {
      id: 'long_step',
      name: 'Long Step',
      position_id: 'half_guard_top',
      type: null,
      trigger: `Opponent recovers guard ${'and keeps framing '.repeat(8)}`,
      leads_to: 'side_control_top',
    },
    {
      id: 'specific_grips',
      name: 'Specific Grips',
      position_id: 'guard_passing',
      type: 'reference',
      trigger: null,
      leads_to: 'Nowhere Known',
    },
  ];

  it('lists type or [page], the trigger and the resolved destination per technique', () => {
    const lines = formatCaptureIndex(positions, techniques).split('\n');
    expect(lines[0]).toBe('half_guard_top — Half Guard Top');
    expect(lines[1]).toBe(
      '  knee_slide — Knee Slide · pass · when: They hold the knee shield, hips stuck on the mat · → Side Control Top',
    );
    expect(
      lines[2]?.startsWith('  long_step — Long Step · untyped · when: Opponent recovers'),
    ).toBe(true);
    expect(lines[2]?.endsWith('… · → Side Control Top')).toBe(true);
    expect(lines[3]).toBe('side_control_top — Side Control Top');
    expect(lines[4]).toBe('guard_passing — Guard Passing (thematic)');
    // A page shows as one; a destination that names no position is left out.
    expect(lines[5]).toBe('  specific_grips — Specific Grips · [page]');
  });

  it('clips a long trigger to INDEX_TRIGGER_MAX characters', () => {
    const line = formatCaptureIndex(positions, techniques).split('\n')[2] ?? '';
    const when = /when: (.*) · →/u.exec(line)?.[1] ?? '';
    expect(when.length).toBeLessThanOrEqual(INDEX_TRIGGER_MAX);
  });

  it('never cuts a trigger inside an emoji: every capture would 400 (run 4, prompts.ts:129)', () => {
    const emoji = [
      {
        id: 'grip_break',
        name: 'Grip Break',
        position_id: 'half_guard_top',
        type: null,
        // The emoji's high half at unit 88: a cut at 89 units kept it alone.
        trigger: `${'x'.repeat(INDEX_TRIGGER_MAX - 2)}🥋 and more words`,
        leads_to: null,
      },
    ];
    const index = formatCaptureIndex(positions, emoji);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(index)).toBe(false);
    const when = /when: (.*)$/mu.exec(index)?.[1] ?? '';
    expect(when).toBe(`${'x'.repeat(INDEX_TRIGGER_MAX - 2)}…`);
  });

  it('the prompt states the dedup rules and carries the index', () => {
    const system = buildStructureSystem('INDEX-HERE');
    const flat = system.replace(/\s+/gu, ' ');
    for (const rule of [
      'Every technique exists once in the deck',
      'knee cut = knee slice = knee slide',
      'A transition is one technique',
      'The same technique from a DIFFERENT starting position is a different',
      'Never put two entries for the same move in one proposal',
      '[page] are reference pages',
      '"### <variation>"',
      'Never invent a trigger the note does not state',
      'set maybeSameAs',
      "Structure, don't rewrite",
      // The dedup eval (2026-10-21): positions, the move appended to, update, the user's words.
      'never one the index already has under a longer or shorter name',
      'Append only to a technique of the same move',
      'To add anything, use "append", never "update"',
      'Kimura and Americana are two submissions',
      'never to a different move of the same position',
      "Keep the user's own words",
      // Review 16: corrections, names, pages, thematic positions.
      'notesMd holds only the corrected lines',
      "the technique's name as the index writes it",
      'except escapes, which the index files under Escapes whatever they start from',
    ]) {
      expect(flat).toContain(rule);
    }
    expect(system.endsWith('INDEX-HERE')).toBe(true);
  });
});

describe('POST /api/ai/structure through createAiRoutes (fake D1 + model)', () => {
  const positionRows = [
    { id: 'half_guard_top', name: 'Half Guard Top', kind: 'position', notes_md: '' },
    { id: 'side_control_top', name: 'Side Control Top', kind: 'position', notes_md: '' },
  ];
  const techniqueRows = [
    {
      id: 'knee_slide',
      name: 'Knee Slide',
      position_id: 'half_guard_top',
      type: 'pass',
      leads_to: 'Side Control Top',
      trigger: 'Got past the legs',
      cue: null,
      notes_md: '- Pin the near knee',
    },
  ];
  const fakeDb = {
    prepare: (sql: string) => ({
      all: async () => ({ results: sql.includes('FROM positions') ? positionRows : techniqueRows }),
    }),
  };
  const env = { ANTHROPIC_API_KEY: 'test-key', DB: fakeDb } as unknown as Env;

  function routesAnswering(proposal: unknown, seen: Array<Record<string, unknown>>) {
    return createAiRoutes({
      async createMessage(_env, params) {
        seen.push(params as unknown as Record<string, unknown>);
        return {
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: JSON.stringify(proposal) }],
        } as unknown as Awaited<ReturnType<AiDeps['createMessage']>>;
      },
      async streamMessage() {
        throw new Error('not used');
      },
    });
  }

  it('sends the capture index and the dedup fields; passes maybeSameAs and reason through', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const proposal = {
      targets: [
        {
          positionId: 'half_guard_top',
          entries: [
            {
              action: 'append',
              techniqueId: 'knee_slide',
              name: 'Knee Slide',
              notesMd: '- Grip pants and knee',
              reason: 'Knee cut is another name for the knee slide.',
            },
            {
              action: 'new',
              name: 'Knee Slide vs Knee Shield',
              notesMd: '- They keep the shield up',
              maybeSameAs: 'knee_slide',
              reason: 'It may be the knee slide against a shield.',
            },
          ],
        },
      ],
      summary: 'Two knee slide notes.',
    };
    const routes = routesAnswering(proposal, seen);
    const response = await routes.request(
      '/structure',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rawText: 'knee cut: grip pants and knee' }),
      },
      env,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(proposal);
    const params = seen[0] ?? {};
    // Haiku 5.5 (owner's pick after the dedup eval, 2026-10-21): it thinks
    // by default, so the call leaves room for the thinking and the JSON.
    expect(params.model).toBe('claude-haiku-5-5');
    expect(params.max_tokens).toBe(16000);
    // The effort the eval measured, pinned (the API default could move).
    expect(JSON.stringify(params.output_config)).toContain('"effort":"medium"');
    expect(params).not.toHaveProperty('temperature');
    expect(JSON.stringify(params.system)).toContain(
      'knee_slide — Knee Slide · pass · when: Got past the legs · → Side Control Top',
    );
    const schema = JSON.stringify(params.output_config);
    expect(schema).toContain('"maybeSameAs"');
    expect(schema).toContain('"reason"');
  });

  it('hands every capture back in the house format (SPEC §6, §10): the notes tidied, nothing else touched', async () => {
    const entry = {
      action: 'new',
      name: 'Dogfight',
      notesMd:
        '* Drive into them  \n- If no grip on the far leg: drop the knee\n\n\n- Otherwise: swing over',
      metadata: { type: 'sweep', trigger: 'He drives in' },
      maybeSameAs: 'underhook_reversal',
      reason: 'Same position, same move?',
    };
    // A note the two readers could indent differently: left as the model wrote it.
    const ambiguous = { action: 'new', name: 'Seatbelt', notesMd: '  - a\n    - b\n\t- c' };
    const proposal = {
      targets: [{ positionId: 'half_guard_bottom', entries: [entry, ambiguous] }],
      summary: 'One sweep.',
    };
    const response = await routesAnswering(proposal, []).request(
      '/structure',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rawText: 'dogfight' }),
      },
      env,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      targets: [
        {
          positionId: 'half_guard_bottom',
          entries: [
            {
              ...entry,
              notesMd:
                '- Drive into them\n- **If no grip on the far leg:** drop the knee\n\n- **Otherwise:** swing over',
            },
            ambiguous,
          ],
        },
      ],
      summary: 'One sweep.',
    });
  });

  it('an old-shape proposal (no dedup fields) still parses', async () => {
    const proposal = {
      targets: [
        { positionId: 'half_guard_top', entries: [{ action: 'new', name: 'X', notesMd: '' }] },
      ],
      summary: 's',
    };
    const response = await routesAnswering(proposal, []).request(
      '/structure',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rawText: 'x' }),
      },
      env,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(proposal);
  });
});
