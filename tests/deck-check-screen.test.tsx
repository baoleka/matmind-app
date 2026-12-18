/**
 * "Find duplicates" on screen (SPEC §7 Library, §8): the sheet's item states
 * and what moves them (deckCheckLogic.ts), what the device keeps
 * (deckMemory.ts), and the sheet's content rendered for every state of a run
 * — progress, nothing found, merged for you, the user's call, kept apart,
 * errors, offline — with no filled button, no inline style and words for
 * every state. Rendered from the dedup test deck's rows
 * (tests/helpers/dedupDeck.ts).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DeckCheckBody,
  progressText,
  RecentMerges,
  type DeckItemHandlers,
  type DeckRunState,
  type DeckView,
} from '../src/app/screens/dedup/DeckCheckSheet';
import {
  deckItems,
  deckItemsReducer,
  deckSummaryText,
  deckTally,
  itemShown,
  itemWhy,
  mergedWhen,
  type DeckItem,
} from '../src/app/screens/dedup/deckCheckLogic';
import { DECK_COPY } from '../src/app/screens/dedup/deckCopy';
import {
  forgetUndoneForTesting,
  KEEP_PAIRS_CACHE_KEY,
  loadKeptPairsCache,
  loadRecentMerges,
  markMergesUndone,
  mergedInto,
  mergesInEffect,
  RECENT_MERGES_KEY,
  RECENT_MERGES_MAX,
  rememberMerge,
  saveKeptPairsCache,
  undoneMergePairs,
} from '../src/app/screens/dedup/deckMemory';
import type { AppliedMerge, DeckQuestion } from '../src/app/screens/dedup/deckRun';
import { positionNameOf } from '../src/app/screens/dedup/DedupParts';
import type { MergeSnapshot } from '../src/shared/cardMerge';
import { pairKey } from '../src/shared/deckCheck';
import type { TechniqueRow } from '../src/shared/types';
import { DECK_CARDS, DECK_POSITIONS, deckCard, T0 } from './helpers/dedupDeck';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const START = deckCard('entry_to_slx');
const END = deckCard('entry_from_half_guard_/_failed_butterfly');
const ESCAPE = deckCard('triangle_escape');
const STAIRCASE = deckCard('staircase_triangle_escape');

function snapshot(survivor: TechniqueRow, absorbed: TechniqueRow, at = T0): MergeSnapshot {
  return {
    id: `${at}|${survivor.id}|${absorbed.id}`,
    mergedAt: at,
    survivorBefore: survivor,
    absorbedBefore: absorbed,
    appended: '',
    filled: {},
    inGameplan: { before: 1, after: 1 },
    addedTags: [],
    absorbedTags: [],
    movedMedia: [],
  };
}

const MERGED: AppliedMerge = {
  key: pairKey(START.id, END.id),
  pair: { key: pairKey(START.id, END.id), aId: START.id, bId: END.id, signal: 'both-ends' },
  reason: 'One transition, filed at both ends.',
  snapshot: snapshot(START, END),
};
const QUESTION: DeckQuestion = {
  key: pairKey(ESCAPE.id, STAIRCASE.id),
  pair: {
    key: pairKey(ESCAPE.id, STAIRCASE.id),
    aId: ESCAPE.id,
    bId: STAIRCASE.id,
    signal: 'similar-name',
  },
  survivorId: ESCAPE.id,
  absorbedId: STAIRCASE.id,
  reason: 'The standing escape of the same triangle.',
};

function liveView(cards: readonly TechniqueRow[] = DECK_CARDS): DeckView {
  return {
    cards: new Map(cards.map((row) => [row.id, row] as const)),
    positionName: positionNameOf(DECK_POSITIONS),
    reviews: new Map([
      [ESCAPE.id, 3],
      [STAIRCASE.id, 0],
    ]),
  };
}
// After the merge the absorbed card is a tombstone in the live rows.
const AFTER_MERGE = DECK_CARDS.map((row) => (row.id === END.id ? { ...row, deleted_at: T0 } : row));

const noop = (): void => undefined;
const HANDLERS: DeckItemHandlers = { onMerge: noop, onKeep: noop, onUndo: noop, onUnkeep: noop };

function renderBody(
  run: DeckRunState,
  items: readonly DeckItem[],
  view: DeckView = liveView(AFTER_MERGE),
  busy: string | null = null,
): string {
  return renderToStaticMarkup(
    <DeckCheckBody
      run={run}
      items={items}
      view={view}
      headingId={(key) => `h-${key}`}
      busy={busy}
      handlers={HANDLERS}
      onRetry={noop}
      recent={null}
    />,
  );
}

const DONE: Extract<DeckRunState, { phase: 'done' }> = {
  phase: 'done',
  cards: 63,
  judge: 'done',
  synced: true,
};
const fills = (html: string): number => (html.match(/k-btn--primary/g) ?? []).length;

describe('the items: one per pair, changed in place', () => {
  const items = deckItems([MERGED], [QUESTION]);

  it('the merges first, then the questions, each with its pair and reason', () => {
    expect(items.map((item) => [item.key, item.state.kind])).toEqual([
      [MERGED.pair.key, 'merged'],
      [QUESTION.pair.key, 'ask'],
    ]);
    expect(items[0]).toMatchObject({ survivorId: START.id, absorbedId: END.id });
  });

  it('merge, undo, keep both and its undo; a stray action changes nothing', () => {
    const merged = deckItemsReducer(items, {
      type: 'merged',
      key: QUESTION.pair.key,
      snapshot: snapshot(STAIRCASE, ESCAPE),
    });
    // Merged the other way round: the card that stays is the one merged into.
    expect(merged[1]).toMatchObject({
      survivorId: STAIRCASE.id,
      absorbedId: ESCAPE.id,
      state: { kind: 'merged', auto: false },
    });
    const undone = deckItemsReducer(merged, {
      type: 'undone',
      key: QUESTION.pair.key,
      partial: 'edited',
    });
    expect(undone[1]?.state).toEqual({ kind: 'ask', back: 'edited' });
    const kept = deckItemsReducer(undone, { type: 'kept', key: QUESTION.pair.key });
    expect(kept[1]?.state).toEqual({ kind: 'kept' });
    expect(deckItemsReducer(kept, { type: 'unkept', key: QUESTION.pair.key })[1]?.state).toEqual({
      kind: 'ask',
      back: null,
    });
    // An undo of a pair that is not merged, a keep of a merged one: nothing.
    expect(
      deckItemsReducer(kept, { type: 'undone', key: QUESTION.pair.key, partial: null }),
    ).toEqual(kept);
    expect(deckItemsReducer(items, { type: 'kept', key: MERGED.pair.key })).toEqual(items);
    const failed = deckItemsReducer(items, {
      type: 'failed',
      key: QUESTION.pair.key,
      error: 'keep',
    });
    expect(failed[1]?.error).toBe('keep');
    expect(deckItemsReducer(failed, { type: 'kept', key: QUESTION.pair.key })[1]?.error).toBeNull();
    expect(deckItemsReducer(items, { type: 'reset', items: [] })).toEqual([]);
  });

  it('a question whose card is gone or a reference page now is not shown; a merge always is', () => {
    expect(itemShown(items[1] as DeckItem, liveView().cards)).toBe(true);
    const gone = DECK_CARDS.map((row) =>
      row.id === STAIRCASE.id ? { ...row, deleted_at: T0 } : row,
    );
    expect(itemShown(items[1] as DeckItem, liveView(gone).cards)).toBe(false);
    const page = DECK_CARDS.map((row) =>
      row.id === STAIRCASE.id ? { ...row, type: 'reference' } : row,
    );
    expect(itemShown(items[1] as DeckItem, liveView(page).cards)).toBe(false);
    expect(itemShown(items[0] as DeckItem, liveView(AFTER_MERGE).cards)).toBe(true);
  });

  it('the summary counts every state, and why each pair is there is said', () => {
    expect(deckSummaryText(63, deckTally(items))).toBe(
      'Checked your 63 cards · 1 merged for you · 1 for you to decide',
    );
    const kept = deckItemsReducer(items, { type: 'kept', key: QUESTION.pair.key });
    expect(deckSummaryText(1, deckTally(kept))).toBe(
      'Checked your 1 card · 1 merged for you · 1 kept apart',
    );
    expect(itemWhy({ reason: null, signal: 'exact' })).toBe('Same name in the same position.');
    expect(itemWhy({ reason: null, signal: 'both-ends' })).toBe(DECK_COPY.whyBothEnds);
    expect(itemWhy({ reason: null, signal: 'shared-notes' })).toBe(DECK_COPY.whySimilar);
    expect(itemWhy({ reason: 'The judge’s words.', signal: 'probable' })).toBe(
      'The judge’s words.',
    );
  });

  it('when a merge was made, in local days', () => {
    const now = '2026-10-20T12:00:00.000Z';
    expect(mergedWhen('2026-10-20T08:00:00.000Z', now)).toBe('today');
    expect(mergedWhen('2026-10-19T12:00:00.000Z', now)).toBe('yesterday');
    expect(mergedWhen('2026-10-17T12:00:00.000Z', now)).toBe('3 days ago');
    expect(mergedWhen('2026-08-01T12:00:00.000Z', now)).not.toMatch(/ago|today|yesterday/);
  });
});

describe('what the device keeps', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    forgetUndoneForTesting();
    store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('recent merges: newest first, capped, marked undone; corrupt storage reads as none', () => {
    for (let i = 0; i < RECENT_MERGES_MAX + 3; i += 1) {
      rememberMerge({
        snapshot: snapshot(START, END, `2026-10-10T00:00:${String(i).padStart(2, '0')}.000Z`),
        survivorName: `S${i}`,
        absorbedName: `A${i}`,
      });
    }
    const list = loadRecentMerges();
    expect(list).toHaveLength(RECENT_MERGES_MAX);
    expect(list[0]?.survivorName).toBe(`S${RECENT_MERGES_MAX + 2}`);
    const first = list[0];
    if (first === undefined) throw new Error('no merge');
    markMergesUndone([first.snapshot]);
    expect(loadRecentMerges()[0]?.undone).toBe(true);
    expect(loadRecentMerges()[1]?.undone).toBe(false);
    expect(mergesInEffect()).toHaveLength(RECENT_MERGES_MAX - 1);
    store.set(RECENT_MERGES_KEY, '{not json');
    expect(loadRecentMerges()).toEqual([]);
    store.set(RECENT_MERGES_KEY, JSON.stringify([{ snapshot: 1 }, 'x']));
    expect(loadRecentMerges()).toEqual([]);
  });

  it('where a merged card went, following later merges; an undone merge is not followed', () => {
    const b = { ...END, id: 'b' };
    const c = { ...START, id: 'c' };
    rememberMerge({
      snapshot: snapshot(START, END),
      survivorName: START.name,
      absorbedName: END.name,
    });
    expect(mergedInto(END.id)).toEqual({ id: START.id, name: START.name });
    // Then the survivor went into another card: the link follows it there.
    rememberMerge({
      snapshot: snapshot(c, START, '2026-10-21T10:00:00.000Z'),
      survivorName: 'C',
      absorbedName: START.name,
    });
    expect(mergedInto(END.id)).toEqual({ id: 'c', name: 'C' });
    markMergesUndone([snapshot(c, START, '2026-10-21T10:00:00.000Z')]);
    expect(mergedInto(END.id)).toEqual({ id: START.id, name: START.name });
    expect(mergedInto(b.id)).toBeNull();
  });

  it('an undone merge is still known after RECENT_MERGES_MAX later merges and a reload (run 3)', () => {
    rememberMerge({ snapshot: snapshot(START, END), survivorName: 'S', absorbedName: 'E' });
    markMergesUndone([snapshot(START, END)]);
    for (let i = 0; i < RECENT_MERGES_MAX + 1; i += 1) {
      rememberMerge({
        snapshot: snapshot(
          { ...START, id: `s${i}` },
          { ...END, id: `e${i}` },
          `2026-10-11T00:00:${String(i).padStart(2, '0')}.000Z`,
        ),
        survivorName: `S${i}`,
        absorbedName: `E${i}`,
      });
    }
    // The recent list no longer holds it; a reload forgets this session's undos.
    expect(loadRecentMerges().some((merge) => merge.snapshot.survivorBefore.id === START.id)).toBe(
      false,
    );
    forgetUndoneForTesting();
    expect(undoneMergePairs()).toEqual([[START.id, END.id]]);
  });

  it('a merge undone here is known with its two cards, even when storage is blocked', () => {
    const blocked = (): never => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    rememberMerge({ snapshot: snapshot(START, END), survivorName: 'S', absorbedName: 'E' });
    expect(undoneMergePairs()).toEqual([]);
    markMergesUndone([snapshot(START, END)]);
    expect(undoneMergePairs()).toEqual([[START.id, END.id]]);
  });

  it('two merges into one card at one instant are two merges: undoing one leaves the other', () => {
    const c = { ...END, id: 'c', name: 'C' };
    rememberMerge({
      snapshot: snapshot(START, END),
      survivorName: START.name,
      absorbedName: END.name,
    });
    rememberMerge({ snapshot: snapshot(START, c), survivorName: START.name, absorbedName: 'C' });
    markMergesUndone([snapshot(START, END)]);
    const list = loadRecentMerges();
    expect(list.map((merge) => [merge.absorbedName, merge.undone])).toEqual([
      ['C', false],
      [END.name, true],
    ]);
    expect(mergedInto('c')).toEqual({ id: START.id, name: START.name });
    expect(new Set(list.map((merge) => merge.snapshot.id)).size).toBe(2);
  });

  it('kept pairs as last seen: one order, junk dropped; a blocked storage reads as none', () => {
    saveKeptPairsCache([['knee_slide', 'hq_knee_slide']]);
    expect(loadKeptPairsCache()).toEqual([['hq_knee_slide', 'knee_slide']]);
    store.set(KEEP_PAIRS_CACHE_KEY, JSON.stringify([['a', 'b'], ['c'], [1, 2], ['d', 'd'], 'x']));
    expect(loadKeptPairsCache()).toEqual([['a', 'b']]);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(loadKeptPairsCache()).toEqual([]);
    expect(() => saveKeptPairsCache([['a', 'b']])).not.toThrow();
  });
});

describe('the sheet’s content', () => {
  it('while it checks: the progress line, nothing else', () => {
    const reading = renderBody({ phase: 'reading' }, []);
    expect(text(reading)).toContain('Looking for repeats among your cards…');
    expect(reading).toContain('aria-hidden="true"');
    expect(progressText({ phase: 'judging', pairs: 1 })).toBe(
      'Asking the AI about 1 close pair: this can take half a minute…',
    );
    expect(progressText({ phase: 'judging', pairs: 3 })).toContain('3 close pairs');
  });

  it('nothing found: every card is distinct', () => {
    const html = text(renderBody(DONE, []));
    expect(html).toContain('Checked your 63 cards');
    expect(html).toContain('No duplicates');
    expect(html).toContain('Every card is distinct.');
  });

  it('a merge for the user and a question: words, badges, the answers, no filled button', () => {
    const html = renderBody(DONE, deckItems([MERGED], [QUESTION]));
    const words = text(html);
    expect(words).toContain('Checked your 63 cards · 1 merged for you · 1 for you to decide');
    expect(words).toContain('Merged for you');
    expect(words).toContain(`“${END.name}” went into “${START.name}”`);
    expect(words).toContain('One transition, filed at both ends.');
    expect(words).toContain('Your call');
    expect(words).toContain(`Are “${ESCAPE.name}” and “${STAIRCASE.name}” the same card?`);
    expect(words).toContain('Reviewed 3 times');
    expect(words).toContain('Not reviewed yet');
    expect(words).toContain(`Merge into “${ESCAPE.name}”`);
    expect(words).toContain(`Merge into “${STAIRCASE.name}”`);
    expect(words).toContain('Keep both');
    expect(words).toContain(DECK_COPY.mergeExplain);
    // Why it asks, the two cards, what a merge does, then the answers; the
    // rest is one tap away.
    const order = [
      'How it works',
      'the same card?',
      QUESTION.reason ?? '',
      'Reviewed 3 times',
      DECK_COPY.mergeExplain,
      'Merge into',
    ];
    const at = order.map((part) => words.indexOf(part));
    expect(at).not.toContain(-1);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(words).not.toContain(DECK_COPY.howStays);
    expect(html).toContain('dk-item--ask');
    expect(html).toContain(`id="h-${QUESTION.pair.key}"`);
    expect(html).toContain('tabindex="-1"');
    expect(fills(html)).toBe(0);
    expect(html).not.toMatch(/style="(?!width|height|display)/);
  });

  it('kept apart, busy, an error, and the way back from an undo', () => {
    const items = deckItems([], [QUESTION]);
    const kept = deckItemsReducer(items, { type: 'kept', key: QUESTION.pair.key });
    const keptWords = text(renderBody(DONE, kept, liveView()));
    expect(keptWords).toContain('Kept apart');
    expect(keptWords).toContain(`“${ESCAPE.name}” and “${STAIRCASE.name}” stay separate`);
    expect(keptWords).toContain('This pair won’t come up again.');
    const failed = deckItemsReducer(items, {
      type: 'failed',
      key: QUESTION.pair.key,
      error: 'merge',
    });
    const failedHtml = renderBody(DONE, failed, liveView());
    expect(failedHtml).toContain('role="alert"');
    expect(text(failedHtml)).toContain('The merge didn’t go through. Try again.');
    const full = deckItemsReducer(items, {
      type: 'failed',
      key: QUESTION.pair.key,
      error: 'keep-full',
    });
    expect(text(renderBody(DONE, full, liveView()))).toContain(DECK_COPY.errorKeepFull);
    const busy = renderBody(DONE, items, liveView(), QUESTION.pair.key);
    expect((busy.match(/disabled=""/g) ?? []).length).toBe(3);
    const back = deckItemsReducer(
      deckItemsReducer(items, {
        type: 'merged',
        key: QUESTION.pair.key,
        snapshot: snapshot(ESCAPE, STAIRCASE),
      }),
      { type: 'undone', key: QUESTION.pair.key, partial: 'edited' },
    );
    expect(text(renderBody(DONE, back, liveView()))).toContain(
      `Both cards are back. “${ESCAPE.name}” was changed since the merge, so it keeps what the merge added.`,
    );
  });

  it('offline or the AI failed: said, with a way to check again; a run that failed says so', () => {
    expect(text(renderBody({ ...DONE, judge: 'unavailable' }, []))).toContain(DECK_COPY.offline);
    const failedJudge = text(renderBody({ ...DONE, judge: 'failed' }, []));
    expect(failedJudge).toContain(DECK_COPY.judgeFailed);
    expect(failedJudge).toContain('Check again');
    const partly = text(renderBody({ ...DONE, judge: 'partial' }, []));
    expect(partly).toContain(DECK_COPY.judgePartial);
    expect(partly).toContain('Check again');
    const off = text(renderBody({ ...DONE, judge: 'off' }, []));
    expect(off).toContain(DECK_COPY.aiOff);
    expect(off).not.toContain('Check again');
    const failedRun = renderBody({ phase: 'failed' }, []);
    expect(failedRun).toContain('role="alert"');
    expect(text(failedRun)).toContain('The check didn’t finish. Try again.');
  });

  it('not synced: says nothing was merged for the user, once, with Check again (owner, 2026-10-30)', () => {
    /** The "Check again" buttons in a body's markup. */
    const buttons = (html: string): number => html.split('Check again</button>').length - 1;
    const asked = deckItems([], [QUESTION]);
    const offline = renderBody({ ...DONE, judge: 'unavailable', synced: false }, asked);
    expect(text(offline)).toContain(DECK_COPY.offlineNoMerge);
    expect(text(offline)).not.toContain(DECK_COPY.offline);
    expect(buttons(offline)).toBe(1);
    const stuck = renderBody({ ...DONE, synced: false }, asked);
    expect(text(stuck)).toContain(DECK_COPY.notSynced);
    expect(buttons(stuck)).toBe(1);
    // AI off and not synced: both said, and a way to check again (for the sync).
    const off = renderBody({ ...DONE, judge: 'off', synced: false }, asked);
    expect(text(off)).toContain(`${DECK_COPY.notSynced} ${DECK_COPY.aiOff}`);
    expect(buttons(off)).toBe(1);
    // Synced: no sync note.
    expect(text(renderBody(DONE, asked))).not.toContain(DECK_COPY.notSynced);
    // No repeats: nothing to merge, no sync note; offline still says the AI did not look.
    const none = renderBody({ ...DONE, judge: 'unavailable', synced: false }, []);
    expect(text(none)).not.toContain(DECK_COPY.offlineNoMerge);
    expect(text(none)).toContain(DECK_COPY.offline);
    expect(buttons(none)).toBe(1);
  });

  it('recently merged: when, Undo, or "Undone" — and what a partial undo kept', () => {
    const merges = [
      {
        snapshot: snapshot(START, END, '2026-10-19T09:00:00.000Z'),
        survivorName: START.name,
        absorbedName: END.name,
        undone: false,
      },
      {
        snapshot: snapshot(ESCAPE, STAIRCASE, '2026-10-18T09:00:00.000Z'),
        survivorName: ESCAPE.name,
        absorbedName: STAIRCASE.name,
        undone: true,
      },
    ];
    const html = renderToStaticMarkup(
      <RecentMerges
        merges={merges}
        now="2026-10-20T12:00:00.000Z"
        busy={null}
        failed={null}
        partial={new Map()}
        onUndo={noop}
      />,
    );
    const words = text(html);
    expect(words).toContain('Recently merged');
    expect(words).toContain('yesterday');
    expect(words).toContain('2 days ago');
    expect(words).toContain('Undone');
    expect(words).not.toContain('keeps the edits');
    expect((html.match(/>Undo</g) ?? []).length).toBe(1);
    const partial = text(
      renderToStaticMarkup(
        <RecentMerges
          merges={merges}
          now="2026-10-20T12:00:00.000Z"
          busy={null}
          failed={null}
          partial={new Map([[merges[1]?.snapshot.id ?? '', 'edited' as const]])}
          onUndo={noop}
        />,
      ),
    );
    expect(partial).toContain(DECK_COPY.backPartial(ESCAPE.name));
    expect(
      renderToStaticMarkup(
        <RecentMerges
          merges={[]}
          now="x"
          busy={null}
          failed={null}
          partial={new Map()}
          onUndo={noop}
        />,
      ),
    ).toBe('');
  });
});

describe('the parts follow the design rules', () => {
  it('no inline style, no opacity, dk-* classes only, hover only on pointers', () => {
    for (const file of ['DeckCheckSheet.tsx', 'LazyDeckCheckSheet.tsx']) {
      expect(read(`src/app/screens/dedup/${file}`), file).not.toMatch(/style=\{/);
    }
    const css = read('src/app/screens/dedup/deck.css');
    expect(css).not.toContain('opacity');
    const selectors = [...css.matchAll(/^\s*([.][^{]+)\{/gm)].map((m) => (m[1] ?? '').trim());
    expect(selectors.length).toBeGreaterThan(20);
    for (const selector of selectors) expect(selector, selector).toMatch(/^\.dk-/);
    const outsideHover = css.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/g, '');
    expect(outsideHover).not.toContain(':hover');
  });
});
