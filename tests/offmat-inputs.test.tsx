/**
 * The Week view's inputs against the REAL writer (app/db/offmat.ts over an
 * in-memory mirror; SPEC §7 "Off the mat", review of section 3): a typed
 * number survives its field going away (it is a draft), focus alone writes
 * nothing, Enter writes once, a control never shows a stale tap once the
 * store has moved on, and a failed notes write says so.
 *
 * The live query is played by hand: `echo()` re-renders the view from what
 * the mirror holds, `remote()` writes a pulled row straight into it.
 */
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDbForTesting, type MatMindDb } from '../src/app/db/dexie';
import {
  DRAFT_DELAY_MS,
  flushOffmatDrafts,
  resetOffmatDraftsForTesting,
  exhaustOffmatRetriesForTesting,
} from '../src/app/db/offmat';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import type { OffmatValue } from '../src/shared/offmatEntry';
import { foldOffmat, type OffmatData } from '../src/shared/offmatWeek';
import type { OffmatEntryRow } from '../src/shared/types';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';
import { memorySyncDb, type MemorySyncTable } from './helpers/memorySyncDb';

const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('../src/app/ui/kit/Toast', () => toasts);

const { WeekView } = await import('../src/app/screens/offmat/WeekView');
const { SAVE_FAILED } = await import('../src/app/screens/offmat/offmatWrite');

const WEEK = '2026-10-26';
const TUESDAY = '2026-10-27';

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

let tables: Record<string, MemorySyncTable>;
let db: MatMindDb;
let transactions = 0;

beforeEach(() => {
  const memory = memorySyncDb();
  tables = memory.tables;
  const inner = memory.db.transaction.bind(memory.db) as (...args: unknown[]) => Promise<void>;
  db = Object.assign(memory.db, {
    transaction: (...args: unknown[]) => {
      transactions += 1;
      return inner(...args);
    },
  }) as MatMindDb;
  setDbForTesting(db);
  setSyncEngineForTesting(QUIET);
  transactions = 0;
  toasts.toast.mockClear();
});

afterEach(() => {
  resetOffmatDraftsForTesting();
  setDbForTesting(null);
  setSyncEngineForTesting(null);
});

async function rows(): Promise<OffmatEntryRow[]> {
  return (await tables.offmat_entries?.toArray()) as unknown as OffmatEntryRow[];
}
async function stored(key: string): Promise<string | undefined> {
  return (await rows()).find((r) => r.scope === WEEK && r.key === key)?.value;
}
/** A row pulled from the other device, straight into the mirror. */
async function remote(key: string, value: OffmatValue | null): Promise<void> {
  await tables.offmat_entries?.put({
    scope: WEEK,
    key,
    value: JSON.stringify(value),
    updated_at: '2026-10-27T20:00:00.000Z',
    updated_seq: 99,
  });
}
/** Lets the in-flight writes (and their callbacks) land. */
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

const view = (data: OffmatData) => (
  <WeekView
    data={data}
    monday={WEEK}
    todayKey={TUESDAY}
    openCards={{}}
    onWeek={() => undefined}
    onWhy={() => undefined}
    onStartTimer={() => undefined}
    onMargins={() => undefined}
  />
);

async function mount() {
  const dom = installFakeDom();
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const render = async (data: OffmatData) => {
    await act(async () => {
      root.render(view(data));
    });
  };
  await render(foldOffmat(await rows()));
  const byId = (id: string): FakeElement => {
    const el = [...container.walk()].find((e) => e.getAttribute('id') === id);
    if (el === undefined) throw new Error(`no #${id}`);
    return el;
  };
  const find = (pred: (el: FakeElement) => boolean, what: string): FakeElement => {
    const el = [...container.walk()].find(pred);
    if (el === undefined) throw new Error(`no ${what}`);
    return el;
  };
  const fire = async (el: FakeElement, handler: string, event: unknown = {}) => {
    const fn = reactProps(el)[handler];
    if (typeof fn !== 'function') throw new Error(`no ${handler} on <${el.localName}>`);
    await act(async () => {
      (fn as (e: unknown) => void)(event);
      await settle();
    });
  };
  /** Focus: the field's own handler, when it has one (focus alone must write nothing). */
  const focus = async (el: FakeElement) => {
    if (typeof reactProps(el).onFocus === 'function') await fire(el, 'onFocus');
  };
  let open = true;
  return {
    container,
    byId,
    find,
    fire,
    focus,
    /** Re-render from what the mirror holds (the live query's answer). */
    echo: async () => {
      await settle();
      await render(foldOffmat(await rows()));
    },
    render,
    close: () => {
      if (!open) return;
      open = false;
      act(() => root.unmount());
      dom.uninstall();
    },
  };
}

const checkbox = (live: Awaited<ReturnType<typeof mount>>, name: string) =>
  live.find(
    (el) => el.localName === 'input' && el.getAttribute('aria-label') === `${name} done`,
    `the ${name} box`,
  );

describe('a typed number is never lost (review s3, H1)', () => {
  it('typed into a log, then the screen goes away (no blur): it is written', async () => {
    await remote('done.run1', 1);
    const live = await mount();
    try {
      await live.fire(live.byId('om-dist-run1-0'), 'onChange', { target: { value: '950' } });
    } finally {
      live.close(); // Back: the field unmounts while it still has focus
    }
    await settle();
    expect(await stored('dist.run1.0')).toBe('950');
  });

  it('typed, then the page hides: the drafts flush writes it', async () => {
    const live = await mount();
    try {
      await live.fire(live.byId('om-weight-fasted'), 'onChange', { target: { value: '81,4' } });
      await flushOffmatDrafts(); // what a page hide runs
      expect(await stored('weight.fasted')).toBe('81.4');
    } finally {
      live.close();
    }
  });
});

describe('a number field writes what was typed, once (review s3, M3, M4, L1)', () => {
  it('after its commit and echo, another device clearing the input shows it empty', async () => {
    const live = await mount();
    try {
      const field = () => live.byId('om-weight-afternoon');
      await live.focus(field());
      await live.fire(field(), 'onChange', { target: { value: '81,2' } });
      await live.fire(field(), 'onBlur');
      await live.echo();
      expect(reactProps(field()).value).toBe('81.2');
      await remote('weight.afternoon', null);
      await live.echo();
      expect(reactProps(field()).value).toBe('');
    } finally {
      live.close();
    }
  });

  it('focus alone, a sync lands, blur: nothing written over the newer value', async () => {
    await remote('weight.fasted', 80);
    const live = await mount();
    try {
      const field = () => live.byId('om-weight-fasted');
      await live.focus(field());
      await remote('weight.fasted', 79.4);
      await live.echo();
      await live.fire(field(), 'onBlur');
      await settle();
      expect(await stored('weight.fasted')).toBe('79.4');
      expect(transactions).toBe(0);
    } finally {
      live.close();
    }
  });

  it('Enter writes once, though the blur it triggers runs before React re-renders', async () => {
    const live = await mount();
    try {
      const field = live.byId('om-weight-fasted');
      await live.focus(field);
      await live.fire(field, 'onChange', { target: { value: '81,5' } });
      // A browser's blur() runs the CURRENT onBlur synchronously, inside the keydown.
      const currentTarget = { blur: () => (reactProps(field).onBlur as () => void)() };
      await live.fire(field, 'onKeyDown', { key: 'Enter', currentTarget });
      expect(await stored('weight.fasted')).toBe('81.5');
      expect(transactions).toBe(1);
    } finally {
      live.close();
    }
  });
});

describe('a held draft left by failed writes (review 4)', () => {
  it('once its tries are spent, the next blur writes it — no new typing needed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const live = await mount();
    const inner = db.transaction.bind(db) as (...a: unknown[]) => Promise<void>;
    let failing = true;
    Object.assign(db, {
      transaction: (...args: unknown[]) =>
        failing ? Promise.reject(new Error('QuotaExceededError (simulated)')) : inner(...args),
    });
    try {
      const field = () => live.byId('om-weight-afternoon');
      await live.fire(field(), 'onChange', { target: { value: '79,8' } });
      await live.fire(field(), 'onBlur'); // fails: kept, retried
      exhaustOffmatRetriesForTesting(); // the six tries spent
      failing = false;
      await live.focus(field());
      await live.fire(field(), 'onBlur');
      await settle();
      expect(await stored('weight.afternoon')).toBe('79.8');
    } finally {
      live.close();
      warn.mockRestore();
    }
  });
});

describe('a tapped control never shows a stale tap (review s3, M2, L4)', () => {
  it('ticked, echoed, then unticked on another device: unticked', async () => {
    const live = await mount();
    try {
      await live.fire(checkbox(live, '4×4 run #1'), 'onChange', { target: { checked: true } });
      await live.echo();
      expect(reactProps(checkbox(live, '4×4 run #1')).checked).toBe(true);
      await remote('done.run1', null);
      await live.echo();
      expect(reactProps(checkbox(live, '4×4 run #1')).checked).toBe(false);
    } finally {
      live.close();
    }
  });

  it('7 then 8 before the first echo: the echo of 7 never shows 7 again', async () => {
    await remote('done.run1', 1);
    const live = await mount();
    try {
      const rpe = (n: number) =>
        live.find(
          (el) =>
            el.getAttribute('role') === 'radio' &&
            el.textContent === String(n) &&
            (el.parentNode as FakeElement | null)?.getAttribute('aria-label') === 'Session RPE',
          `RPE ${n}`,
        );
      await live.fire(rpe(7), 'onClick');
      await live.fire(rpe(8), 'onClick');
      // Only the first write's echo has reached the view.
      const base = await rows();
      await live.render(
        foldOffmat([
          ...base.filter((r) => r.key !== 'rpe.run1'),
          { scope: WEEK, key: 'rpe.run1', value: '7' },
        ]),
      );
      expect(rpe(8).getAttribute('aria-checked')).toBe('true');
      await live.echo();
      expect(rpe(8).getAttribute('aria-checked')).toBe('true');
    } finally {
      live.close();
    }
  });
});

describe('a failed notes write says so (review s3, M6)', () => {
  it('blur after typing, the write fails: a toast, and the text is kept to try again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const live = await mount();
    try {
      Object.assign(db, {
        transaction: () => Promise.reject(new Error('QuotaExceededError (simulated)')),
      });
      const box = live.byId('om-notes');
      await live.fire(box, 'onChange', { target: { value: 'Knee sore' } });
      await live.fire(box, 'onBlur');
      await settle();
      expect(toasts.toast).toHaveBeenCalledWith(SAVE_FAILED, { kind: 'error' });
      expect(reactProps(box).value).toBe('Knee sore');
    } finally {
      live.close();
      warn.mockRestore();
    }
  });

  it('no blur — the field left with Back: the rest write fails, and a toast says so (max review run 2, offmat.ts:298)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const live = await mount();
    try {
      Object.assign(db, {
        transaction: () => Promise.reject(new Error('QuotaExceededError (simulated)')),
      });
      await live.fire(live.byId('om-notes'), 'onChange', { target: { value: 'Knee sore' } });
      live.close(); // the view goes away: no blur fires on a removed field
      await new Promise((resolve) => setTimeout(resolve, DRAFT_DELAY_MS + 100));
      await settle();
      expect(toasts.toast).toHaveBeenCalledWith(SAVE_FAILED, { kind: 'error' });
    } finally {
      warn.mockRestore();
    }
  });
});

describe('the first card stays put for the visit (review 2026-12-17, D4)', () => {
  /** Each sessions section's label and the session names under it, in page order. */
  const layout = (live: Awaited<ReturnType<typeof mount>>): string[] =>
    [...live.container.walk()]
      .filter((el) => (el.getAttribute('class') ?? '') === 'om-sessions')
      .map((section) => {
        const label = [...section.walk()].find((el) => el.localName === 'h2')?.textContent ?? '';
        const names = [...section.walk()]
          .filter((el) => (el.getAttribute('class') ?? '') === 'om-sess__title')
          .map((el) => el.textContent);
        return `${label}: ${names.join(', ')}`;
      });

  it('today’s session ticked earlier, unticked where it is: nothing swaps, the box tapped stays', async () => {
    // Ticked this morning from Today's card: done, so another card leads this visit.
    await remote('done.run1', 1);
    const live = await mount();
    try {
      const before = layout(live);
      expect(before[0]).not.toContain('4×4 run #1');
      const box = checkbox(live, '4×4 run #1');
      await live.fire(box, 'onChange', { target: { checked: false } });
      await live.echo();
      expect(await stored('done.run1')).not.toBe('1');
      expect(layout(live)).toEqual(before);
      expect(live.container.contains(box)).toBe(true);
    } finally {
      live.close();
    }
  });
});

describe('"Mark done" hands focus on to the log that takes its place (review 2026-12-17, D5)', () => {
  it('the first card: its log’s title takes focus, as ?open= and "Log to my week" give it', async () => {
    const live = await mount();
    const spy = vi.spyOn(FakeElement.prototype, 'focus');
    try {
      Object.assign(document, {
        getElementById: (id: string) =>
          [...live.container.walk()].find((el) => el.getAttribute('id') === id) ?? null,
      });
      const mark = live.find(
        (el) => el.localName === 'button' && el.textContent === 'Mark done',
        'Mark done',
      );
      spy.mockClear();
      await live.fire(mark, 'onClick', {});
      await live.echo();
      expect(live.container.contains(mark)).toBe(false);
      expect(spy.mock.contexts.map((el) => (el as FakeElement).getAttribute('id'))).toEqual([
        'om-log-run1',
      ]);
    } finally {
      spy.mockRestore();
      live.close();
    }
  });

  it('the box in the head stays where it is: ticking it moves no focus', async () => {
    const live = await mount();
    const spy = vi.spyOn(FakeElement.prototype, 'focus');
    try {
      Object.assign(document, {
        getElementById: (id: string) =>
          [...live.container.walk()].find((el) => el.getAttribute('id') === id) ?? null,
      });
      spy.mockClear();
      await live.fire(checkbox(live, '4×4 run #1'), 'onChange', { target: { checked: true } });
      await live.echo();
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      live.close();
    }
  });
});
