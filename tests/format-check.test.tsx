/**
 * Library → "Check formatting" (SPEC §7 Library, §10): the pure parts
 * (items, reducer, tally, the merge hold, the changed lines), the hook-free
 * body in every state, the design rules, and the LIVE sheet over the memory
 * mirror — Tidy, Undo, Tidy all, Undo all, a held merge survivor, a check
 * that only reads without a finished sync, and "Edit card".
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDbForTesting } from '../src/app/db/dexie';
import type { TidySnapshot } from '../src/app/db/tidy';
import { makeApiError } from '../src/app/api/client';
import { fixFailureOf } from '../src/app/screens/format/formatApi';
import {
  aiBase,
  changedLines,
  fixAllPlan,
  fixOffer,
  formatItems,
  formatItemsReducer,
  formatSummaryText,
  formatTally,
  heldByInbox,
  heldByMerge,
  restingState,
  shownAdvice,
  type FormatItem,
  type FormatRunState,
} from '../src/app/screens/format/formatCheckLogic';
import { fixCard, runPool, type FixDeps } from '../src/app/screens/format/formatRun';
import { FORMAT_COPY } from '../src/app/screens/format/formatCopy';
import {
  ChangeLines,
  FormatCheckBody,
  howLines,
  type FixProgress,
  type FormatHandlers,
} from '../src/app/screens/format/FormatCheckSheet';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { HOW_IT_WORKS } from '../src/app/ui/kit/HowItWorks';
import {
  planCardMerge,
  snapshotOf,
  type CardMergeInput,
  type MergeSnapshot,
} from '../src/shared/cardMerge';
import { auditDeck } from '../src/shared/notesFormat';
import type { InboxItemRow, StructureProposal, TechniqueRow } from '../src/shared/types';
import { card, DECK_POSITIONS } from './helpers/dedupDeck';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';
import { memorySyncDb } from './helpers/memorySyncDb';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const hooks = vi.hoisted(() => ({
  canWrite: true,
  merges: [] as MergeSnapshot[],
  navigated: [] as string[],
  aiOn: false,
  /** The AI call of Fix with AI (formatApi's `apiAiFormat`), scripted per test. */
  ask: (async () => {
    throw new Error('no AI in this test');
  }) as (
    body: { name: string; notesMd: string },
    signal?: AbortSignal,
  ) => Promise<{ notesMd: string }>,
}));

vi.mock('../src/app/ui/kit/Sheet', () => ({
  Sheet: (props: { open: boolean; header?: unknown; children?: unknown }) =>
    props.open ? (
      <div>
        {props.header as never}
        {props.children as never}
      </div>
    ) : null,
}));
vi.mock('../src/app/sync/syncBeforeAi', () => ({
  syncCompleted: async () => hooks.canWrite,
  syncBeforeAi: async () => undefined,
}));
vi.mock('../src/app/screens/dedup/deckMemory', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  mergesInEffect: () => hooks.merges,
}));
vi.mock('../src/app/pwa/haptics', () => ({ haptic: () => undefined }));
vi.mock('../src/app/screens/settings/settingsStore', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAiEnabled: () => hooks.aiOn,
}));
vi.mock('../src/app/screens/format/formatApi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  apiAiFormat: (body: { name: string; notesMd: string }, signal?: AbortSignal) =>
    hooks.ask(body, signal),
}));
vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNavigate: () => (path: string) => void hooks.navigated.push(path),
}));

const READ_AT = '2026-10-28T10:00:00.000Z';
const UNTIDY = '- If no grip on the far leg: drop the knee\n- **Otherwise:** swing over';
const TIDY = '- **If no grip on the far leg:** drop the knee\n- **Otherwise:** swing over';

const row = (id: string, positionId: string, notes: string): TechniqueRow => ({
  ...card(id, positionId, id.replaceAll('_', ' '), 'sweep', null, 'He drives in', notes),
  updated_at: READ_AT,
});

// ─── Pure parts ──────────────────────────────────────────────────────────────

describe('items, reducer, tally', () => {
  const audit = auditDeck([
    row('dogfight', 'half_guard_bottom', UNTIDY),
    row('held_one', 'half_guard_bottom', '- If he posts: frame'),
    row('ankle_pick', 'standing', ''),
    row('in_shape', 'standing', '- Knee in'),
  ]);
  const items = formatItems(audit, new Set(['held_one']));

  it('one item per listed card, in order: to tidy, held, advice only', () => {
    expect(items.map((item) => [item.key, item.state.kind])).toEqual([
      ['dogfight', 'todo'],
      ['held_one', 'held'],
      ['ankle_pick', 'advice'],
    ]);
    expect(formatTally(items)).toEqual({ toTidy: 2, tidied: 0, fixed: 0, advised: 1 });
    expect(formatSummaryText(audit.checked, formatTally(items))).toBe(
      'Checked 4 cards · 2 cards to tidy · 1 card with advice',
    );
  });

  it('changes an item in place, never the order; Undo turns a tidy back into an offer', () => {
    const snapshot: TidySnapshot = { id: 'dogfight', before: UNTIDY, after: TIDY, at: READ_AT };
    const tidied = formatItemsReducer(items, { type: 'tidied', snapshots: [snapshot] });
    expect(tidied.map((item) => item.state.kind)).toEqual(['tidied', 'held', 'advice']);
    expect(formatTally(tidied)).toEqual({ toTidy: 1, tidied: 1, fixed: 0, advised: 1 });
    const failed = formatItemsReducer(tidied, {
      type: 'failed',
      keys: ['held_one'],
      error: 'tidy',
    });
    expect(failed[1]?.error).toBe('tidy');
    const undone = formatItemsReducer(failed, {
      type: 'undone',
      restored: [{ key: 'dogfight', readAt: '2026-10-29T09:00:00.000Z' }],
    });
    expect(undone[0]?.state).toEqual({ kind: 'todo' });
    // The card's new version (the undo's write): a tidy after it is not "changed since".
    expect(undone[0]?.readAt).toBe('2026-10-29T09:00:00.000Z');
    expect(formatSummaryText(1, { toTidy: 1, tidied: 0, fixed: 0, advised: 0 })).toBe(
      'Checked 1 card · 1 card to tidy',
    );
    expect(formatSummaryText(2, { toTidy: 0, tidied: 2, fixed: 0, advised: 0 })).toBe(
      'Checked 2 cards · nothing to tidy',
    );
  });

  it('a held card tidied anyway goes back to held on Undo (its merge is exact again)', () => {
    const snapshot: TidySnapshot = {
      id: 'held_one',
      before: '- If he posts: frame',
      after: '- **If he posts:** frame',
      at: READ_AT,
    };
    const tidied = formatItemsReducer(items, { type: 'tidied', snapshots: [snapshot] });
    expect(tidied[1]?.state.kind).toBe('tidied');
    const undone = formatItemsReducer(tidied, {
      type: 'undone',
      restored: [{ key: 'held_one', readAt: '2026-10-29T09:00:00.000Z' }],
    });
    expect(undone[1]?.state).toEqual({ kind: 'held' });
  });

  it('changedLines pairs the lines a tidy changes; [] when only spaces change', () => {
    expect(changedLines(UNTIDY, TIDY)).toEqual([
      {
        before: '- If no grip on the far leg: drop the knee',
        after: '- **If no grip on the far leg:** drop the knee',
      },
    ]);
    expect(changedLines('- a  \n\n\n- b', '- a\n\n- b')).toEqual([]);
  });
});

/** A merge as it left the survivor (the earlier opening's memory). */
function merged(
  survivor: TechniqueRow,
  absorbed: TechniqueRow,
): { snapshot: MergeSnapshot; survivor: TechniqueRow } {
  const input: CardMergeInput = {
    survivor,
    absorbed,
    survivorTags: [],
    absorbedTags: [],
    absorbedMedia: [],
    survivorMedia: [],
    positions: DECK_POSITIONS,
    now: '2026-10-28T12:00:00.000Z',
  };
  const plan = planCardMerge(input);
  return { snapshot: snapshotOf(input, plan), survivor: plan.survivor as TechniqueRow };
}

describe('heldByMerge: a merge this device can still undo holds its survivor', () => {
  it('holds the survivor while its notes are as the merge left them', () => {
    const a = row('kimura', 'side_control_top', '- If he defends: switch to americana');
    const b = row('kimura_grip', 'side_control_top', '- Figure four');
    const { snapshot, survivor } = merged(a, b);
    expect(heldByMerge([survivor], [snapshot])).toEqual(new Set([survivor.id]));
    expect(
      heldByMerge([{ ...survivor, notes_md: `${survivor.notes_md}\n- more` }], [snapshot]),
    ).toEqual(new Set());
  });

  it('a survivor edited since in a field the merge fills is not held: its Undo is partial already (run 3)', () => {
    const a = row('kimura', 'side_control_top', '- If he defends: switch to americana');
    const b = { ...row('kimura_grip', 'side_control_top', '- Figure four'), cue: 'Elbow tight' };
    const { snapshot, survivor } = merged(a, b);
    expect(heldByMerge([survivor], [snapshot])).toEqual(new Set([survivor.id]));
    // The notes as the merge left them, the cue edited in the editor.
    expect(heldByMerge([{ ...survivor, cue: 'Wrist to the mat' }], [snapshot])).toEqual(new Set());
    expect(
      heldByMerge([{ ...survivor, in_gameplan: survivor.in_gameplan === 1 ? 0 : 1 }], [snapshot]),
    ).toEqual(new Set());
  });
});

// ─── The body in every state (hook-free) ─────────────────────────────────────

const noop: FormatHandlers = {
  onTidy: () => undefined,
  onUndo: () => undefined,
  onEdit: () => undefined,
  onTidyAll: () => undefined,
  onUndoAll: () => undefined,
  onFix: () => undefined,
  onFixAll: () => undefined,
  onStop: () => undefined,
};

function body(
  run: FormatRunState,
  items: readonly FormatItem[] = [],
  options: { aiOn?: boolean; progress?: FixProgress | null; busy?: string | null } = {},
): string {
  return renderToStaticMarkup(
    <FormatCheckBody
      run={run}
      items={items}
      positionName={(id) => DECK_POSITIONS.find((p) => p.id === id)?.name ?? id}
      headingId={(key) => `h-${key}`}
      summaryId="summary"
      busy={options.busy ?? null}
      aiOn={options.aiOn ?? false}
      progress={options.progress ?? null}
      handlers={noop}
      onRetry={() => undefined}
    />,
  );
}

describe('FormatCheckBody', () => {
  const items = formatItems(
    auditDeck([
      row('dogfight', 'half_guard_bottom', UNTIDY),
      row('classic_sweep', 'single_leg_x', '- If he tries to pass: kick the heel free'),
      row('held_one', 'half_guard_bottom', '- If he posts: frame'),
      row('ankle_pick', 'standing', ''),
    ]),
    new Set(['held_one']),
  );

  it('while it syncs and reads: a spinner and the words (said by the live line)', () => {
    expect(body({ phase: 'syncing' })).toContain(FORMAT_COPY.syncing);
    expect(body({ phase: 'reading' })).toContain(FORMAT_COPY.reading);
  });

  it('a failed read: the error, announced, and Check again', () => {
    const html = body({ phase: 'failed' });
    expect(html).toContain('role="alert"');
    expect(html).toContain(FORMAT_COPY.failed);
    expect(html).toContain(FORMAT_COPY.checkAgain);
  });

  it('done: the summary, what a tidy may change, Tidy all, and each card with its own action', () => {
    const html = body({ phase: 'done', checked: 10, canWrite: true }, items);
    expect(html).toContain('Checked 10 cards · 3 cards to tidy · 1 card with advice');
    expect(html).toContain(FORMAT_COPY.layoutOnly);
    expect(html).toContain('Tidy all (2)');
    // A card to tidy: the one hued item, what changes, the change on demand, Tidy.
    expect(html).toContain(
      '<article class="k-box fc-item fc-item--todo" aria-labelledby="h-dogfight">',
    );
    expect(html).toContain('A tidy: 1 condition in bold.');
    expect(html).toMatch(
      /<div class="k-disc fc-diff"><button[^>]*aria-expanded="false"[^>]*><span class="k-disc__label">Show the change</,
    );
    // The held survivor: why, no Tidy, Edit card.
    expect(html).toContain(FORMAT_COPY.held);
    // Advice only: the advice and Edit card.
    expect(html).toContain('No steps yet.');
    expect(html.match(/>Tidy</g)).toHaveLength(2);
    expect(html.match(/>Edit card</g)).toHaveLength(2);
    expect(html).toContain('Half Guard Bottom');
  });

  it('"Show the change" is valid HTML: each line a list item, each div of its dl one dt + one dd (review 1, L3)', () => {
    // Folded until it is asked for (kit Disclosure): the lines rendered on their own.
    const html = renderToStaticMarkup(
      <ChangeLines
        before="- If no grip on the far leg: drop the knee"
        after="- **If no grip on the far leg:** drop the knee"
        labels={{ before: FORMAT_COPY.lineNow, after: FORMAT_COPY.lineTidied }}
      />,
    );
    expect(html).toContain('<code>- **If no grip on the far leg:** drop the knee</code>');
    expect(html).toContain(
      '<ol class="fc-diff__list"><li class="fc-diff__item"><dl class="fc-diff__pair">',
    );
    const groups = [...html.matchAll(/<div class="fc-diff__row">(.*?)<\/div>/gs)].map(
      (m) => m[1] ?? '',
    );
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect([...group.matchAll(/<(dt|dd)\b/g)].map((m) => m[1])).toEqual(['dt', 'dd']);
    }
  });

  it('a held card offers "Tidy anyway", described by why it waits — never in Tidy all, never read-only', () => {
    const html = body({ phase: 'done', checked: 10, canWrite: true }, items);
    expect(html).toMatch(
      /<button[^>]*aria-describedby="h-held_one-held"[^>]*>Tidy anyway<\/button>/,
    );
    expect(html).toContain(`<p id="h-held_one-held" class="fc-item__what">${FORMAT_COPY.held}</p>`);
    expect(html).toContain('Tidy all (2)');
    expect(body({ phase: 'done', checked: 10, canWrite: false }, items)).not.toMatch(
      />Tidy anyway<\/button>/,
    );
  });

  it('without a finished sync: it only reads — a note, Check again, no Tidy anywhere', () => {
    const html = body({ phase: 'done', checked: 10, canWrite: false }, items);
    expect(html).toContain(FORMAT_COPY.readOnly);
    expect(html).not.toContain('>Tidy<');
    expect(html).not.toMatch(/>Tidy all \(\d+\)</);
    expect(html).not.toMatch(/>Tidy anyway<\/button>/);
  });

  it('every card in shape: the empty state', () => {
    const html = body({ phase: 'done', checked: 63, canWrite: true }, []);
    expect(html).toContain(FORMAT_COPY.allGoodTitle);
    expect(html).toContain('Checked 63 cards · nothing to tidy');
    expect(html).not.toContain(FORMAT_COPY.layoutOnly);
  });

  it('design rules (SPEC §8): no filled button, no inline style, fc-* selectors, hover only for pointers', () => {
    const html = body({ phase: 'done', checked: 10, canWrite: true }, items);
    expect(html).not.toContain('k-btn--primary');
    for (const file of [
      'src/app/screens/format/FormatCheckSheet.tsx',
      'src/app/screens/format/LazyFormatCheckSheet.tsx',
    ]) {
      expect(read(file), file).not.toContain('style={');
    }
    const css = read('src/app/screens/format/format.css');
    expect(css).not.toMatch(/opacity/);
    const selectors = [...css.matchAll(/^([^\s@/}][^{]*)\{/gm)].map((m) => (m[1] ?? '').trim());
    expect(selectors.length).toBeGreaterThan(10);
    for (const selector of selectors) expect(selector, selector).toMatch(/^\.fc-/);
    const outsideHover = css.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/g, '');
    expect(outsideHover).not.toContain(':hover');
  });
});

// ─── LIVE: the sheet over the memory mirror ──────────────────────────────────

const QUIET: SyncEngine = {
  triggerSync: () => undefined,
  syncNow: () => Promise.resolve(),
  bootstrap: () => Promise.resolve(),
  signIn: () => Promise.resolve('resumed' as const),
  discardFailed: () => Promise.resolve(),
  noteLocalMutation: () => undefined,
  getStatus: () => ({ state: 'idle', pending: 0, deadLettered: 0 }),
  subscribe: () => () => undefined,
  start: () => undefined,
  stop: () => undefined,
};

beforeEach(() => {
  hooks.canWrite = true;
  hooks.merges = [];
  hooks.navigated = [];
  hooks.aiOn = false;
  hooks.ask = async () => {
    throw new Error('no AI in this test');
  };
  vi.stubGlobal(
    'requestAnimationFrame',
    (cb: () => void) => setTimeout(cb, 1) as unknown as number,
  );
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => clearTimeout(handle));
  vi.stubGlobal('HTMLElement', FakeElement);
  (FakeElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () =>
    undefined;
  FakeElement.prototype.focus = function focus() {
    return undefined;
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  setDbForTesting(null);
  setSyncEngineForTesting(null);
});

async function settle(): Promise<void> {
  for (let pass = 0; pass < 6; pass += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

async function mount(rows: readonly TechniqueRow[]) {
  const { db, tables } = memorySyncDb();
  setDbForTesting(db);
  setSyncEngineForTesting(QUIET);
  await tables.positions?.bulkPut(DECK_POSITIONS as unknown as Record<string, unknown>[]);
  await tables.techniques?.bulkPut(rows as unknown as Record<string, unknown>[]);
  const dom = installFakeDom();
  const { createRoot } = await import('react-dom/client');
  const { FormatCheckSheet } = await import('../src/app/screens/format/FormatCheckSheet');
  const container = dom.document.createElement('div');
  (
    dom.document as unknown as { getElementById: (id: string) => FakeElement | null }
  ).getElementById = (id) =>
    [...container.walk()].find((el) => el.getAttribute('id') === id) ?? null;
  const root = createRoot(container as unknown as Element);
  let closed = 0;
  await act(async () => {
    root.render(<FormatCheckSheet open onClose={() => (closed += 1)} />);
  });
  await settle();
  return {
    text: (): string => container.textContent.replace(/\s+/g, ' '),
    buttons: (label: string): FakeElement[] =>
      [...container.walk()].filter(
        (el) => el.localName === 'button' && el.textContent.trim() === label,
      ),
    click: async (el: FakeElement | undefined): Promise<void> => {
      if (el === undefined) throw new Error('no such button');
      await act(async () => {
        (reactProps(el)['onClick'] as () => void)();
      });
      await settle();
    },
    notes: async (id: string): Promise<string> =>
      ((await tables.techniques?.get(id)) as unknown as TechniqueRow).notes_md,
    outbox: async () => (await tables.outbox?.toArray()) ?? [],
    closed: () => closed,
    unmount: async () => {
      await act(async () => root.unmount());
      dom.uninstall();
    },
  };
}

describe('LIVE: Check formatting', () => {
  it('Tidy writes the tidied notes through the outbox; Undo puts them back', async () => {
    const view = await mount([row('dogfight', 'half_guard_bottom', UNTIDY)]);
    expect(view.text()).toContain('Checked 1 card · 1 card to tidy');
    await view.click(view.buttons('Tidy')[0]);
    expect(await view.notes('dogfight')).toBe(TIDY);
    expect(await view.outbox()).toHaveLength(1);
    expect(view.text()).toContain(FORMAT_COPY.tidied);
    await view.click(view.buttons('Undo')[0]);
    expect(await view.notes('dogfight')).toBe(UNTIDY);
    expect(view.buttons('Tidy')).toHaveLength(1);
    // Tidy again after an Undo: the card is as the Undo left it, not "changed since the check".
    await view.click(view.buttons('Tidy')[0]);
    expect(await view.notes('dogfight')).toBe(TIDY);
    expect(view.text()).not.toContain(FORMAT_COPY.errorTidy);
    await view.unmount();
  });

  it('Tidy all tidies every offered card, never a held one; Undo all puts them back', async () => {
    const a = row('kimura', 'side_control_top', '- If he defends: switch to americana');
    const b = row('kimura_grip', 'side_control_top', '- Figure four');
    const { snapshot, survivor } = merged(a, b);
    hooks.merges = [snapshot];
    const view = await mount([
      row('dogfight', 'half_guard_bottom', UNTIDY),
      row('classic_sweep', 'single_leg_x', '- If he tries to pass: kick the heel free'),
      { ...survivor, notes_md: survivor.notes_md },
    ]);
    expect(view.text()).toContain('Tidy all (2)');
    await view.click(view.buttons('Tidy all (2)')[0]);
    expect(await view.notes('dogfight')).toBe(TIDY);
    expect(await view.notes('classic_sweep')).toBe('- **If he tries to pass:** kick the heel free');
    expect(await view.notes(survivor.id)).toBe(survivor.notes_md);
    expect(view.text()).toContain(FORMAT_COPY.held);
    await view.click(view.buttons('Undo all')[0]);
    expect(await view.notes('dogfight')).toBe(UNTIDY);
    expect(await view.notes('classic_sweep')).toBe('- If he tries to pass: kick the heel free');
    // And Tidy all again: every card as Undo all left it.
    await view.click(view.buttons('Tidy all (2)')[0]);
    expect(await view.notes('dogfight')).toBe(TIDY);
    expect(await view.notes('classic_sweep')).toBe('- **If he tries to pass:** kick the heel free');
    await view.unmount();
  });

  it('Tidy anyway tidies a held merge survivor; Undo puts it back as the merge left it, held again', async () => {
    const a = row('kimura', 'side_control_top', '- If he defends: switch to americana');
    const b = row('kimura_grip', 'side_control_top', '- Figure four');
    const { snapshot, survivor } = merged(a, b);
    hooks.merges = [snapshot];
    const view = await mount([survivor]);
    expect(view.buttons('Tidy')).toEqual([]);
    await view.click(view.buttons('Tidy anyway')[0]);
    expect(await view.notes(survivor.id)).toContain('- **If he defends:** switch to americana');
    await view.click(view.buttons('Undo')[0]);
    expect(await view.notes(survivor.id)).toBe(survivor.notes_md);
    expect(view.buttons('Tidy anyway')).toHaveLength(1);
    expect(view.text()).toContain(FORMAT_COPY.held);
    await view.unmount();
  });

  it('a card changed after the check is refused, never overwritten', async () => {
    const view = await mount([row('dogfight', 'half_guard_bottom', UNTIDY)]);
    const { getDb } = await import('../src/app/db/dexie');
    await getDb().techniques.put({
      ...row('dogfight', 'half_guard_bottom', `${UNTIDY}\n- From the other device`),
      updated_at: '2026-10-28T11:00:00.000Z',
    });
    await view.click(view.buttons('Tidy')[0]);
    expect(await view.notes('dogfight')).toBe(`${UNTIDY}\n- From the other device`);
    expect(view.text()).toContain(FORMAT_COPY.errorTidy);
    await view.unmount();
  });

  it('no finished sync: the check only reads', async () => {
    hooks.canWrite = false;
    const view = await mount([row('dogfight', 'half_guard_bottom', UNTIDY)]);
    expect(view.text()).toContain(FORMAT_COPY.readOnly);
    expect(view.buttons('Tidy')).toEqual([]);
    await view.unmount();
  });

  it('Edit card opens the editor, then closes the sheet', async () => {
    const view = await mount([row('ankle_pick', 'standing', '')]);
    await view.click(view.buttons('Edit card')[0]);
    expect(hooks.navigated).toEqual(['/library/standing?edit=ankle_pick']);
    expect(view.closed()).toBe(1);
    await view.unmount();
  });
});

// ─── Fix with AI (owner decision 2026-11-03) ─────────────────────────────────

const NUMBERED = '### Escapes\n1. Choking arm side first\n2. Underhook side second';
const STEPS = '### Escapes\n- Choking arm side first\n- Underhook side second';
const ON = { aiOn: true, canWrite: true };

describe('Fix with AI: who is offered what', () => {
  const kimura = row('kimura', 'side_control_top', '1. Figure four\n2. Elbow to the mat');
  const grip = row('kimura_grip', 'side_control_top', '- Wrist grip');
  const { survivor } = merged(kimura, grip);
  const audit = auditDeck([
    row('numbered', 'standing', NUMBERED),
    row('dogfight', 'half_guard_bottom', UNTIDY),
    row('ankle_pick', 'standing', ''),
    survivor,
  ]);
  const items = formatItems(audit, new Set([survivor.id]));
  const item = (key: string): FormatItem => {
    const found = items.find((i) => i.key === key);
    if (found === undefined) throw new Error(key);
    return found;
  };

  it('a merge holds any card, one with advice only too: it rests in advice, held', () => {
    expect(item(survivor.id).state).toEqual({ kind: 'advice' });
    expect(item(survivor.id).held).toBe(true);
    expect(restingState({ tidy: null, held: true })).toEqual({ kind: 'advice' });
    expect(restingState({ tidy: 'x', held: true })).toEqual({ kind: 'held' });
    expect(restingState({ tidy: 'x', held: false })).toEqual({ kind: 'todo' });
  });

  it('fixOffer: AI on and a finished sync; advice it applies; a merge or a maybe-capture asks "anyway"', () => {
    expect(fixOffer(item('numbered'), ON)).toBe('fix');
    expect(fixOffer(item('numbered'), { aiOn: false, canWrite: true })).toBe('none');
    expect(fixOffer(item('numbered'), { aiOn: true, canWrite: false })).toBe('none');
    // Nothing the AI applies: a tidy only, empty notes.
    expect(fixOffer(item('dogfight'), ON)).toBe('none');
    expect(fixOffer(item('ankle_pick'), ON)).toBe('none');
    expect(fixOffer(item(survivor.id), ON)).toBe('anyway');
    expect(fixOffer({ ...item('numbered'), inboxMaybe: true }, ON)).toBe('anyway');
    expect(fixOffer({ ...item('numbered'), inboxInto: true }, ON)).toBe('inbox');
    const long = { ...item('numbered'), before: `1. ${'x'.repeat(8_000)}` };
    expect(fixOffer(long, ON)).toBe('none');
    // A name the route would refuse (over FORMAT_NAME_MAX) is never offered: its error
    // would read "no answer from the AI".
    expect(fixOffer({ ...item('numbered'), name: 'N'.repeat(501) }, ON)).toBe('none');
    expect(fixOffer({ ...item('numbered'), name: 'N'.repeat(500) }, ON)).toBe('fix');
  });

  it('fixAllPlan: the tidies first, the AI cards apart; never a held card or a failure that repeats', () => {
    const plan = fixAllPlan(items, ON);
    expect(plan.tidy.map((i) => i.key)).toEqual(['dogfight']);
    expect(plan.ai.map((i) => i.key)).toEqual(['numbered']);
    const failed = items.map((i) =>
      i.key === 'numbered' ? { ...i, error: 'changed-words' as const } : i,
    );
    expect(fixAllPlan(failed, ON).ai).toEqual([]);
    const flaky = items.map((i) =>
      i.key === 'numbered' ? { ...i, error: 'cut-off' as const } : i,
    );
    expect(fixAllPlan(flaky, ON).ai.map((i) => i.key)).toEqual(['numbered']);
    expect(fixAllPlan(items, { aiOn: false, canWrite: true }).ai).toEqual([]);
  });

  it('a tidied card is fixed from its tidy; the fix keeps the original as its Undo', () => {
    const tidiedSnapshot: TidySnapshot = {
      id: 'numbered',
      before: NUMBERED,
      after: `${NUMBERED}\n`,
      at: '2026-10-28T11:00:00.000Z',
    };
    const tidied = formatItemsReducer(items, { type: 'tidied', snapshots: [tidiedSnapshot] });
    const card = tidied.find((i) => i.key === 'numbered') as FormatItem;
    expect(aiBase(card)).toEqual({ text: `${NUMBERED}\n`, readAt: '2026-10-28T11:00:00.000Z' });
    expect(aiBase(item('numbered'))).toEqual({ text: NUMBERED, readAt: READ_AT });
    const fixing = formatItemsReducer(tidied, { type: 'fixing', keys: ['numbered'], on: true });
    expect(fixing.find((i) => i.key === 'numbered')?.fixing).toBe(true);
    const written: TidySnapshot = {
      id: 'numbered',
      before: `${NUMBERED}\n`,
      after: STEPS,
      at: '2026-10-28T12:00:00.000Z',
    };
    const fixed = formatItemsReducer(fixing, {
      type: 'fixed',
      key: 'numbered',
      written,
      remaining: [],
      applied: '2 numbered lines as steps',
    });
    const done = fixed.find((i) => i.key === 'numbered') as FormatItem;
    expect(done.fixing).toBe(false);
    expect(done.state).toEqual({
      kind: 'fixed',
      snapshot: { ...written, before: NUMBERED },
      remaining: [],
      applied: '2 numbered lines as steps',
    });
    expect(shownAdvice(done)).toEqual([]);
    // What is left: the empty card and the merge survivor's numbered lines.
    expect(formatTally(fixed)).toMatchObject({ fixed: 1, advised: 2 });
    // Undo: back to how the check read the card (its resting state), at the undo's instant.
    const undone = formatItemsReducer(fixed, {
      type: 'undone',
      restored: [{ key: 'numbered', readAt: '2026-10-28T13:00:00.000Z' }],
    });
    const back = undone.find((i) => i.key === 'numbered') as FormatItem;
    expect(back.state).toEqual(restingState(back));
    expect(back.readAt).toBe('2026-10-28T13:00:00.000Z');
    // A failure clears the in-flight mark and says why.
    const failed = formatItemsReducer(fixing, {
      type: 'failed',
      keys: ['numbered'],
      error: 'refusal',
    });
    expect(failed.find((i) => i.key === 'numbered')).toMatchObject({
      fixing: false,
      error: 'refusal',
    });
  });

  it('changedLines aligns an AI fix by what each line says: a marker change pairs, a split is one change', () => {
    expect(changedLines(NUMBERED, STEPS)).toEqual([
      { before: '1. Choking arm side first', after: '- Choking arm side first' },
      { before: '2. Underhook side second', after: '- Underhook side second' },
    ]);
    const long = '- Grip the sleeve and pull and step';
    expect(
      changedLines(
        `- Base\n${long}\n- Finish`,
        '- Base\n- Grip the sleeve\n- Pull\n- Step\n- Finish',
      ),
    ).toEqual([{ before: long, after: '- Grip the sleeve\n- Pull\n- Step' }]);
    expect(changedLines('- Grip\n- Pull', '### Entries\n- Grip\n- Pull')).toEqual([
      { before: '', after: '### Entries' },
    ]);
  });
});

describe('Fix with AI: review round 1 (2026-11-03)', () => {
  it('L1: Show the change of a fix that keeps the line count pairs only lines that say the same', () => {
    const before = [
      '- Hand on the collar',
      '- Foot on the hip',
      '- Angle out',
      '- Break posture',
      '- Climb the guard',
      '- Isolate the arm',
      '- Pivot',
      '- Finish the armbar',
      '  - Sit back',
      '    - Squeeze knees',
      '      - Lift hips',
    ].join('\n');
    const after = [
      '- Hand on the collar',
      '- Foot on the hip',
      '- Angle out',
      '- Break posture',
      '',
      '### Finish',
      '',
      '- Climb the guard',
      '- Isolate the arm',
      '- Pivot',
      '- Finish the armbar',
      '  - Sit back',
      '    - Squeeze knees — lift hips',
    ].join('\n');
    expect(changedLines(before, after)).toEqual([
      { before: '', after: '### Finish' },
      {
        before: '    - Squeeze knees\n      - Lift hips',
        after: '    - Squeeze knees — lift hips',
      },
    ]);
    // A tidy (the same lines, re-laid) still pairs one for one.
    expect(changedLines(UNTIDY, TIDY)).toHaveLength(1);
  });

  it('L3: an answer that keeps the words but not the shape is "changed-shape", in its own words', async () => {
    const card = formatItems(
      auditDeck([row('numbered', 'standing', NUMBERED)]),
      new Set(),
    )[0] as FormatItem;
    const outcome = await fixCard(
      card,
      {
        ask: async () => ({ notesMd: STEPS.replace('- Choking', 'Choking') }),
        write: async () => ({ done: [], refused: [] }),
      },
      new AbortController().signal,
    );
    expect(outcome).toEqual({ kind: 'failed', error: 'changed-shape' });
    expect(fixFailureOf(makeApiError(422, 'x', JSON.stringify({ code: 'changed-shape' })))).toBe(
      'changed-shape',
    );
    const failed = formatItems(auditDeck([row('numbered', 'standing', NUMBERED)]), new Set()).map(
      (i) => ({ ...i, error: 'changed-shape' as const }),
    );
    const html = body({ phase: 'done', checked: 1, canWrite: true }, failed, { aiOn: true });
    expect(html).toContain(FORMAT_COPY.errorFixShape.replaceAll("'", '&#x27;'));
    expect(fixAllPlan(failed, ON).ai).toEqual([]);
  });

  it('L5: a refused Undo of a fix says "since it was fixed"', () => {
    const items = formatItems(auditDeck([row('numbered', 'standing', NUMBERED)]), new Set());
    const fixed = formatItemsReducer(items, {
      type: 'fixed',
      key: 'numbered',
      written: { id: 'numbered', before: NUMBERED, after: STEPS, at: 'now' },
      remaining: [],
      applied: '',
    }).map((i) => ({ ...i, error: 'undo' as const }));
    const html = body({ phase: 'done', checked: 1, canWrite: true }, fixed, { aiOn: true });
    expect(html).toContain(FORMAT_COPY.errorFixUndo);
    expect(html).not.toContain(FORMAT_COPY.errorUndo);
  });
});

describe('Fix with AI: the Inbox holds (heldByInbox)', () => {
  const techniques = [
    row('numbered', 'standing', NUMBERED),
    row('dogfight', 'half_guard_bottom', UNTIDY),
    row('ankle_pick', 'standing', '- Change level'),
  ];
  const capture = (
    id: string,
    proposal: StructureProposal | string,
    status: InboxItemRow['status'] = 'proposed',
    deleted = false,
  ): InboxItemRow => ({
    id,
    raw_text: 'notes',
    source: 'typed',
    status,
    proposal_json: typeof proposal === 'string' ? proposal : JSON.stringify(proposal),
    created_at: READ_AT,
    updated_at: READ_AT,
    deleted_at: deleted ? READ_AT : null,
  });

  it('a capture going into a card holds it; one it may go to only keeps it out of Fix all', () => {
    const append: StructureProposal = {
      targets: [
        {
          positionId: 'standing',
          entries: [
            { action: 'append', techniqueId: 'numbered', name: 'numbered', notesMd: '- more' },
          ],
        },
      ],
      summary: '',
    };
    const unsure: StructureProposal = {
      targets: [
        {
          positionId: 'half_guard_bottom',
          entries: [
            { action: 'new', name: 'Brand New Roll', notesMd: '- roll', maybeSameAs: 'dogfight' },
          ],
        },
      ],
      summary: '',
    };
    const fresh: StructureProposal = {
      targets: [
        {
          positionId: 'standing',
          entries: [{ action: 'new', name: 'Snap Down', notesMd: '- snap' }],
        },
      ],
      summary: '',
    };
    const holds = heldByInbox(
      [capture('a', append), capture('b', unsure), capture('c', fresh)],
      DECK_POSITIONS,
      techniques,
    );
    expect([...holds.into].sort()).toEqual(['dogfight', 'numbered']);
    // A new card of Standing may still be filed under one of its cards ("Goes to").
    expect(holds.maybe.has('ankle_pick')).toBe(true);
    for (const id of holds.into) expect(holds.maybe.has(id)).toBe(false);
  });

  it('pending, applied, deleted and unreadable captures hold nothing', () => {
    const append: StructureProposal = {
      targets: [
        {
          positionId: 'standing',
          entries: [
            { action: 'append', techniqueId: 'numbered', name: 'numbered', notesMd: '- more' },
          ],
        },
      ],
      summary: '',
    };
    const holds = heldByInbox(
      [
        capture('a', append, 'pending'),
        capture('b', append, 'merged'),
        capture('c', append, 'proposed', true),
        capture('d', '{not json'),
      ],
      DECK_POSITIONS,
      techniques,
    );
    expect(holds.into.size + holds.maybe.size).toBe(0);
  });
});

describe('Fix with AI: one card, and the pool (formatRun.ts)', () => {
  const card = formatItems(
    auditDeck([row('numbered', 'standing', NUMBERED)]),
    new Set(),
  )[0] as FormatItem;
  const writes: unknown[] = [];
  const deps = (answer: () => Promise<{ notesMd: string }>, refuse = false): FixDeps => ({
    ask: () => answer(),
    write: async (targets) => {
      writes.push(...targets);
      return refuse
        ? { done: [], refused: targets.map((t) => ({ id: t.id, why: 'changed' as const })) }
        : {
            done: targets.map((t) => ({ id: t.id, before: t.before, after: t.after, at: 'now' })),
            refused: [],
          };
    },
  });
  beforeEach(() => {
    writes.length = 0;
  });

  it('a good answer is checked again, written over the card as read, and reported', async () => {
    const outcome = await fixCard(
      card,
      deps(async () => ({ notesMd: STEPS })),
      new AbortController().signal,
    );
    expect(outcome).toEqual({
      kind: 'fixed',
      written: { id: 'numbered', before: NUMBERED, after: STEPS, at: 'now' },
      remaining: [],
      applied: '2 numbered lines as steps',
    });
    expect(writes).toEqual([{ id: 'numbered', readAt: READ_AT, before: NUMBERED, after: STEPS }]);
  });

  it('an answer that breaks the word rule (a Worker of another version) is never written', async () => {
    const reworded = STEPS.replace('Choking', 'Strangling');
    const outcome = await fixCard(
      card,
      deps(async () => ({ notesMd: reworded })),
      new AbortController().signal,
    );
    expect(outcome).toEqual({ kind: 'failed', error: 'changed-words' });
    expect(writes).toEqual([]);
    const same = await fixCard(
      card,
      deps(async () => ({ notesMd: NUMBERED })),
      new AbortController().signal,
    );
    expect(same).toEqual({ kind: 'failed', error: 'no-gain' });
    expect(writes).toEqual([]);
  });

  it('a card changed since the check: the write refuses it (stale)', async () => {
    const outcome = await fixCard(
      card,
      deps(async () => ({ notesMd: STEPS }), true),
      new AbortController().signal,
    );
    expect(outcome).toEqual({ kind: 'failed', error: 'stale' });
  });

  it('the failures, as the sheet names them; a 401 signs out; a stop writes nothing', async () => {
    const failing = (status: number, code?: string) =>
      deps(async () => {
        throw makeApiError(status, 'x', code === undefined ? '{}' : JSON.stringify({ code }));
      });
    const signal = new AbortController().signal;
    expect(await fixCard(card, failing(422, 'refusal'), signal)).toEqual({
      kind: 'failed',
      error: 'refusal',
    });
    expect(await fixCard(card, failing(502, 'cut-off'), signal)).toEqual({
      kind: 'failed',
      error: 'cut-off',
    });
    expect(await fixCard(card, failing(422, 'changed-words'), signal)).toEqual({
      kind: 'failed',
      error: 'changed-words',
    });
    expect(await fixCard(card, failing(422, 'nothing-to-fix'), signal)).toEqual({
      kind: 'failed',
      error: 'no-gain',
    });
    expect(await fixCard(card, failing(503), signal)).toEqual({
      kind: 'failed',
      error: 'unreachable',
    });
    expect(await fixCard(card, failing(401), signal)).toEqual({ kind: 'signed-out' });
    expect(fixFailureOf(new TypeError('offline'))).toBe('unreachable');
    // Stopped while the AI answers: the answer is never written.
    const controller = new AbortController();
    const late = await fixCard(
      card,
      deps(async () => {
        controller.abort();
        return { notesMd: STEPS };
      }),
      controller.signal,
    );
    expect(late).toEqual({ kind: 'stopped' });
    expect(writes).toEqual([]);
  });

  it('runPool: never more than its lanes at once, none started after an abort', async () => {
    let inFlight = 0;
    let most = 0;
    const started: number[] = [];
    const controller = new AbortController();
    await runPool(
      [1, 2, 3, 4, 5, 6],
      2,
      async (n) => {
        started.push(n);
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        if (n === 3) controller.abort();
        if (n === 2) throw new Error('a task failing is its own business');
      },
      controller.signal,
    );
    expect(most).toBe(2);
    expect(started).toEqual([1, 2, 3, 4]);
  });
});

describe('FormatCheckBody: Fix with AI', () => {
  const kimura = row('kimura', 'side_control_top', '1. Figure four\n2. Elbow to the mat');
  const grip = row('kimura_grip', 'side_control_top', '- Wrist grip');
  const { survivor } = merged(kimura, grip);
  const items = formatItems(
    auditDeck([
      row('numbered', 'standing', NUMBERED),
      row('dogfight', 'half_guard_bottom', UNTIDY),
      row('ankle_pick', 'standing', ''),
      survivor,
    ]),
    new Set([survivor.id]),
    { into: new Set(), maybe: new Set() },
  );
  const done: FormatRunState = { phase: 'done', checked: 4, canWrite: true };

  it('AI on: the rule, Fix with AI on what it applies to, Fix all counts the tidies too', () => {
    const html = body(done, items, { aiOn: true });
    // The rule waits under "How it works" (folded, its lines are not drawn).
    expect(html).toContain(`<span class="k-disc__label">${HOW_IT_WORKS}</span>`);
    expect(html).not.toContain(FORMAT_COPY.howWords);
    expect(html.match(/>Fix with AI</g)).toHaveLength(1);
    // The merge survivor: the fix "anyway", described by why it waits.
    expect(html).toContain('aria-describedby="h-kimura-held"');
    expect(html).toContain(`id="h-kimura-held"`);
    expect(html).toContain(FORMAT_COPY.heldFix);
    expect(html).toContain('>Fix with AI anyway<');
    // numbered (AI) + dogfight (tidy): never the survivor, never the empty card.
    expect(html).toContain(FORMAT_COPY.fixAll(2));
  });

  it('AI off, or no finished sync: not one AI word or button', () => {
    for (const html of [
      body(done, items, { aiOn: false }),
      body({ ...done, canWrite: false }, items, { aiOn: true }),
    ]) {
      expect(html).not.toContain(FORMAT_COPY.fix);
    }
  });

  it('"How it works" says what this list can do, and nothing of what it cannot', () => {
    const { howLayout, howFix, howWords, howHeld, howUndo } = FORMAT_COPY;
    expect(howLines({ tidy: true, ai: true, held: true })).toEqual([
      howLayout,
      howFix,
      howWords,
      howHeld,
      howUndo,
    ]);
    expect(howLines({ tidy: true, ai: false, held: false })).toEqual([howLayout, howUndo]);
    expect(howLines({ tidy: false, ai: true, held: false })).toEqual([howFix, howWords, howUndo]);
    // Advice alone, with the AI off: nothing to explain, no head to open.
    expect(howLines({ tidy: false, ai: false, held: false })).toEqual([]);
    const advice = formatItems(auditDeck([row('numbered', 'standing', NUMBERED)]), new Set(), {
      into: new Set(),
      maybe: new Set(),
    });
    expect(body(done, advice, { aiOn: false })).not.toContain(HOW_IT_WORKS);
  });

  it('the same advice on several steps is said once, with each step under it', () => {
    const advice = formatItems(auditDeck([row('numbered', 'standing', NUMBERED)]), new Set(), {
      into: new Set(),
      maybe: new Set(),
    });
    const html = body(done, advice, { aiOn: true });
    const quotes = [...html.matchAll(/<li>“([^<]*)”<\/li>/g)].map((m) => m[1]);
    expect(quotes.length).toBeGreaterThan(1);
    expect(html.match(/A numbered line shows as text/g)).toHaveLength(1);
  });

  it('a card an Inbox capture goes into says so, keeps its Tidy, gets no fix', () => {
    const held = formatItems(
      auditDeck([row('numbered', 'standing', `- If he posts: frame\n${NUMBERED}`)]),
      new Set(),
      { into: new Set(['numbered']), maybe: new Set() },
    );
    const html = body(done, held, { aiOn: true });
    expect(html).toContain(FORMAT_COPY.inboxInto);
    expect(html).toContain('>Tidy<');
    expect(html).not.toContain('>Fix with AI');
  });

  it('a card being fixed: the spinner and the words; every button waits', () => {
    const fixing = items.map((i) => (i.key === 'numbered' ? { ...i, fixing: true } : i));
    const html = body(done, fixing, { aiOn: true, busy: 'numbered' });
    expect(html).toContain(FORMAT_COPY.fixing);
    expect(html).not.toMatch(/<button(?![^>]*disabled)[^>]*>(?:Tidy|Fix with AI|Edit card)</);
  });

  it('a fixed card: its badge, what it applied, the change Before / Fixed, Undo, what is left', () => {
    const fixed = formatItemsReducer(items, {
      type: 'fixed',
      key: 'numbered',
      written: { id: 'numbered', before: NUMBERED, after: STEPS, at: 'now' },
      remaining: [{ rule: 'long-section', line: null, excerpt: 'Escapes' }],
      applied: '2 numbered lines as steps',
    });
    const html = body(done, fixed, { aiOn: true });
    expect(html).toContain(FORMAT_COPY.badgeFixed);
    expect(html).toContain(FORMAT_COPY.fixedLine('2 numbered lines as steps'));
    expect(html).toContain(`<span class="k-disc__label">${FORMAT_COPY.showChange}</span>`);
    expect(html).toContain('>Undo<');
    expect(html).toContain('More than 7 steps in a row');
  });

  it('a change with an empty side reads "(none)", each row one dt and one dd', () => {
    const html = renderToStaticMarkup(
      <ChangeLines
        before={NUMBERED}
        after={`### Entries\n${STEPS}`}
        labels={{ before: FORMAT_COPY.lineBefore, after: FORMAT_COPY.lineFixed }}
      />,
    );
    expect(html).toContain(`<dt class="fc-diff__label">${FORMAT_COPY.lineBefore}</dt>`);
    expect(html).toContain(`<dt class="fc-diff__label">${FORMAT_COPY.lineFixed}</dt>`);
    expect(html).toContain('fc-diff__line--none');
    expect(html).toContain(FORMAT_COPY.noLine);
    for (const row of html.match(/<div class="fc-diff__row">.*?<\/div>/g) ?? []) {
      expect(row.match(/<dt/g)).toHaveLength(1);
      expect(row.match(/<dd/g)).toHaveLength(1);
    }
  });

  it('every failure has its words, announced', () => {
    for (const error of [
      'stale',
      'changed-words',
      'no-gain',
      'refusal',
      'cut-off',
      'unreachable',
    ] as const) {
      const failed = items.map((i) => (i.key === 'numbered' ? { ...i, error } : i));
      const html = body(done, failed, { aiOn: true });
      expect(html).toMatch(/role="alert"[^>]*>.*Not fixed:/);
    }
  });

  it('Fix all under way: its progress line and Stop, in place of the bulk buttons', () => {
    const html = body(done, items, { aiOn: true, progress: { done: 1, total: 2 }, busy: '*all' });
    expect(html).toContain(FORMAT_COPY.fixingProgress(1, 2));
    expect(html).toContain('id="summary-run"');
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*>Stop</);
    expect(html).not.toContain(FORMAT_COPY.fixAll(2));
  });
});

describe('LIVE: Fix with AI', () => {
  it('Fix with AI writes the fix through the outbox; Undo puts the notes back', async () => {
    hooks.aiOn = true;
    const asked: string[] = [];
    hooks.ask = async (body) => {
      asked.push(body.notesMd);
      return { notesMd: STEPS };
    };
    const view = await mount([row('numbered', 'standing', NUMBERED)]);
    await view.click(view.buttons(FORMAT_COPY.fix)[0]);
    expect(asked).toEqual([NUMBERED]);
    expect(await view.notes('numbered')).toBe(STEPS);
    expect(await view.outbox()).toHaveLength(1);
    expect(view.text()).toContain(FORMAT_COPY.fixedLine('2 numbered lines as steps'));
    await view.click(view.buttons('Undo')[0]);
    expect(await view.notes('numbered')).toBe(NUMBERED);
    expect(view.buttons(FORMAT_COPY.fix)).toHaveLength(1);
    await view.unmount();
  });

  it('Tidy, then Fix with AI from the tidy, then Undo: the card as the check read it', async () => {
    hooks.aiOn = true;
    const untidy = `- If he posts: frame\n${NUMBERED}`;
    const asked: string[] = [];
    hooks.ask = async (body) => {
      asked.push(body.notesMd);
      return { notesMd: `- **If he posts:** frame\n${STEPS}` };
    };
    const view = await mount([row('numbered', 'standing', untidy)]);
    await view.click(view.buttons('Tidy')[0]);
    const tidied = await view.notes('numbered');
    await view.click(view.buttons(FORMAT_COPY.fix)[0]);
    expect(asked).toEqual([tidied]);
    expect(await view.notes('numbered')).toBe(`- **If he posts:** frame\n${STEPS}`);
    await view.click(view.buttons('Undo')[0]);
    expect(await view.notes('numbered')).toBe(untidy);
    await view.unmount();
  });

  it('an answer that changes a word is never written, and says so', async () => {
    hooks.aiOn = true;
    hooks.ask = async () => ({ notesMd: STEPS.replace('Choking', 'Strangling') });
    const view = await mount([row('numbered', 'standing', NUMBERED)]);
    await view.click(view.buttons(FORMAT_COPY.fix)[0]);
    expect(await view.notes('numbered')).toBe(NUMBERED);
    expect(await view.outbox()).toEqual([]);
    expect(view.text()).toContain(FORMAT_COPY.errorFixWords);
    await view.unmount();
  });

  it('a card changed during the call is refused, never overwritten', async () => {
    hooks.aiOn = true;
    const { getDb } = await import('../src/app/db/dexie');
    hooks.ask = async () => {
      await getDb().techniques.put({
        ...row('numbered', 'standing', `${NUMBERED}\n- From the other device`),
        updated_at: '2026-10-28T11:00:00.000Z',
      });
      return { notesMd: STEPS };
    };
    const view = await mount([row('numbered', 'standing', NUMBERED)]);
    await view.click(view.buttons(FORMAT_COPY.fix)[0]);
    expect(await view.notes('numbered')).toBe(`${NUMBERED}\n- From the other device`);
    expect(view.text()).toContain(FORMAT_COPY.errorFixStale);
    await view.unmount();
  });

  it('Fix all: the tidies, then the AI two at a time; never a held card; Undo all puts all back', async () => {
    hooks.aiOn = true;
    const kimura = row('kimura', 'side_control_top', '1. Figure four\n2. Elbow to the mat');
    const grip = row('kimura_grip', 'side_control_top', '- Wrist grip');
    const { snapshot, survivor } = merged(kimura, grip);
    hooks.merges = [snapshot];
    let inFlight = 0;
    let most = 0;
    const asked: string[] = [];
    hooks.ask = async (body) => {
      asked.push(body.name);
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return { notesMd: body.notesMd.replace(/^\d+\. /gmu, '- ') };
    };
    const view = await mount([
      row('numbered', 'standing', NUMBERED),
      row('second', 'standing', '1. Snap\n2. Go behind'),
      row('third', 'closed_guard', '1. Break posture\n2. Climb'),
      row('dogfight', 'half_guard_bottom', UNTIDY),
      survivor,
    ]);
    await view.click(view.buttons(FORMAT_COPY.fixAll(4))[0]);
    expect(most).toBeLessThanOrEqual(2);
    expect(asked.sort()).toEqual(['numbered', 'second', 'third']);
    expect(await view.notes('dogfight')).toBe(TIDY);
    expect(await view.notes('numbered')).toBe(STEPS);
    expect(await view.notes('third')).toBe('- Break posture\n- Climb');
    expect(await view.notes(survivor.id)).toBe(survivor.notes_md);
    expect(view.text()).toContain(FORMAT_COPY.fixAllDone(1, 3, 0));
    await view.click(view.buttons('Undo all')[0]);
    expect(await view.notes('numbered')).toBe(NUMBERED);
    expect(await view.notes('dogfight')).toBe(UNTIDY);
    await view.unmount();
  });

  it('a 401 stops Fix all without a word on the cards', async () => {
    hooks.aiOn = true;
    let calls = 0;
    hooks.ask = async () => {
      calls += 1;
      throw makeApiError(401, 'unauthorized', '{"error":"unauthorized"}');
    };
    vi.stubGlobal('dispatchEvent', () => true);
    const view = await mount([
      row('numbered', 'standing', NUMBERED),
      row('second', 'standing', '1. Snap\n2. Go behind'),
      row('third', 'closed_guard', '1. Break posture\n2. Climb'),
    ]);
    await view.click(view.buttons(FORMAT_COPY.fixAll(3))[0]);
    expect(calls).toBeLessThanOrEqual(2);
    expect(view.text()).not.toContain('Not fixed');
    expect(await view.outbox()).toEqual([]);
    await view.unmount();
  });

  it('AI off: no AI button anywhere', async () => {
    hooks.aiOn = false;
    const view = await mount([row('numbered', 'standing', NUMBERED)]);
    expect(view.buttons(FORMAT_COPY.fix)).toEqual([]);
    expect(view.text()).not.toContain('AI');
    await view.unmount();
  });
});
