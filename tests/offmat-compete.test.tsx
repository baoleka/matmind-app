/**
 * Off the mat — the Compete view (SPEC §7 "Off the mat", Compete): adding a
 * competition (a date, an event among seven), its countdown and D-21 track,
 * the phases and the checklist by phase (today's group open, the IBJJF gi
 * items for a gi event only), the game plan, the review and the archive once
 * it is over, a two-tap delete, the other current competitions a tap away,
 * the D-Day routine, the margins under each federation's class, and the
 * rhythm with the past competitions.
 */
import { act, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HAPTIC_PATTERNS } from '../src/app/pwa/haptics';
import { addDays } from '../src/shared/day';
import { compScope } from '../src/shared/offmatEntry';
import { foldOffmat } from '../src/shared/offmatWeek';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';

const db = vi.hoisted(() => ({
  // offmatWrite.ts registers the drafts' toast as it loads.
  registerOffmatFlushReporter: vi.fn(() => () => undefined),
  setOffmatEntries: vi.fn<(writes: unknown[]) => Promise<number>>(() => Promise.resolve(1)),
  createCompetition: vi.fn<(c: unknown) => Promise<string>>(() =>
    Promise.resolve('comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VZ'),
  ),
  setCompetitionState: vi.fn<(scope: string, state: string) => Promise<number>>(() =>
    Promise.resolve(1),
  ),
  flushOffmatDrafts: vi.fn(() => Promise.resolve(true)),
  draftOffmatEntry: vi.fn(),
  dropOffmatDraft: vi.fn(),
  flushOffmatDraft: vi.fn(() => Promise.resolve(true)),
  pendingDraft: vi.fn(() => null),
}));
vi.mock('../src/app/db/offmat', () => db);
const toasts = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('../src/app/ui/kit/Toast', () => toasts);

const { CompeteView } = await import('../src/app/screens/offmat/CompeteView');

const TODAY = '2026-10-27';
const A = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VA');
const B = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VB');
const P = compScope('01JBQ8Z9K3M4N5P6Q7R8S9T0VC');
type Row = { scope: string; key: string; value: string };
const row = (scope: string, key: string, value: unknown): Row => ({
  scope,
  key,
  value: JSON.stringify(value),
});
const comp = (scope: string, date: string, type = 'ibjjf-gi', name = 'Autumn Open'): Row[] => [
  row(scope, 'name', name),
  row(scope, 'date', date),
  row(scope, 'type', type),
];

beforeEach(() => {
  for (const fn of Object.values(db)) fn.mockClear();
  toasts.toast.mockClear();
  cards = { top: -900, bottom: -500 };
  moves = [];
});

const view = (rows: Row[], onBreathing = () => undefined): ReactElement => (
  <CompeteView data={foldOffmat(rows)} todayKey={TODAY} onBreathing={onBreathing} />
);
const html = (rows: Row[]) => renderToStaticMarkup(view(rows));

/** Where every card stands on the screen (`top`, `bottom`): above it, by default. */
let cards = { top: -900, bottom: -500 };
/** What the page did after a tap: where it scrolled, what took the focus. */
let moves: string[] = [];

/** A screen 700 px high, 60 px of it under the tab bar, the view switch 50 px high at its top. */
function stubScreen(dom: ReturnType<typeof installFakeDom>, container: FakeElement) {
  const proto = FakeElement.prototype as unknown as Record<string, unknown>;
  const saved = proto.focus;
  const frames: (() => void)[] = [];
  Object.assign(globalThis.window, {
    innerHeight: 700,
    scrollY: 1000,
    scrollTo: ({ top }: { top: number }) => void moves.push(`scroll ${top}`),
  });
  const tabs = dom.document.createElement('nav');
  Object.assign(tabs, { offsetHeight: 50 });
  Object.assign(dom.document, {
    getElementById: (id: string) =>
      [...container.walk()].find((el) => el.getAttribute('id') === id) ?? null,
    querySelector: (selector: string) => (selector === '.om-tabs' ? tabs : null),
  });
  Object.assign(globalThis, {
    requestAnimationFrame: (cb: () => void) => frames.push(cb),
    getComputedStyle: (el: unknown) =>
      el === tabs ? { top: '0px' } : { scrollPaddingBottom: '60px' },
  });
  proto.getBoundingClientRect = () => cards;
  proto.focus = function (this: FakeElement) {
    moves.push(`focus ${this.getAttribute('id') ?? this.localName}`);
  };
  return {
    frame: () => {
      for (const cb of frames.splice(0)) cb();
    },
    restore: () => {
      proto.focus = saved;
      Reflect.deleteProperty(proto, 'getBoundingClientRect');
      Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
      Reflect.deleteProperty(globalThis, 'getComputedStyle');
    },
  };
}

async function mount(element: ReactElement) {
  const dom = installFakeDom();
  Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const screen = stubScreen(dom, container);
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(element);
  });
  const find = (pred: (el: FakeElement) => boolean, what: string): FakeElement => {
    const el = [...container.walk()].find(pred);
    if (el === undefined) throw new Error(`no ${what}`);
    return el;
  };
  const button = (text: string) =>
    find((el) => el.localName === 'button' && el.textContent === text, `button "${text}"`);
  const fire = async (el: FakeElement, handler: string, event: unknown = {}) => {
    const fn = reactProps(el)[handler];
    if (typeof fn !== 'function') throw new Error(`no ${handler} on <${el.localName}>`);
    await act(async () => {
      (fn as (e: unknown) => void)(event);
      await Promise.resolve();
      await Promise.resolve();
    });
    screen.frame();
  };
  return {
    find,
    button,
    fire,
    text: () => container.textContent,
    rerender: async (next: ReactElement) => {
      await act(async () => {
        root.render(next);
      });
      screen.frame();
    },
    close: () => {
      act(() => root.unmount());
      screen.restore();
      dom.uninstall();
    },
  };
}

describe('no competition yet', () => {
  it('the form: a name, a date, the event among seven (IBJJF gi first)', () => {
    const out = html([]);
    expect(out).toContain('>Next competition</h3>');
    expect(out).toContain('Add a date: your off-mat work adapts');
    expect(out).toMatch(/<input id="om-cf-date"[^>]*type="date"[^>]*min="2026-10-20"/);
    expect(out.match(/role="radio"/g)).toHaveLength(7);
    for (const added of [
      'ADCC Open (no-gi)',
      'Grappling Industries gi',
      'Grappling Industries no-gi',
    ]) {
      expect(out).toContain(added);
    }
    expect(out).toMatch(/role="radio" aria-checked="true"[^>]*>IBJJF gi</);
    expect(out).not.toContain('Checklist');
    // Always there, folded: the routine, the weights, the rhythm.
    expect(out).toContain('D-Day routine');
    expect(out).toContain('Weight by federation');
    expect(out).toContain('Competition rhythm');
  });

  it('no date: says so and writes nothing; a date and an event: one competition', async () => {
    const live = await mount(view([]));
    try {
      const form = live.find((el) => el.localName === 'form', 'the form');
      await live.fire(form, 'onSubmit', { preventDefault: vi.fn() });
      expect(toasts.toast).toHaveBeenCalledWith('Enter the competition’s date.');
      expect(db.createCompetition).not.toHaveBeenCalled();
      const name = live.find((el) => el.getAttribute('id') === 'om-cf-name', 'name');
      await live.fire(name, 'onChange', { target: { value: '  Paris No-Gi  ' } });
      const date = live.find((el) => el.getAttribute('id') === 'om-cf-date', 'date');
      await live.fire(date, 'onChange', { target: { value: '2026-11-14' } });
      const vibrate = vi.fn(() => true);
      vi.stubGlobal('navigator', { vibrate });
      await live.fire(live.button('IBJJF no-gi'), 'onClick');
      expect(vibrate.mock.calls).toEqual([[HAPTIC_PATTERNS.tick]]);
      vi.unstubAllGlobals();
      await live.fire(form, 'onSubmit', { preventDefault: vi.fn() });
      expect(db.createCompetition).toHaveBeenCalledWith({
        name: 'Paris No-Gi',
        date: '2026-11-14',
        type: 'ibjjf-nogi',
      });
      expect(toasts.toast).toHaveBeenLastCalledWith('Competition saved: your off-mat work adapts.');
    } finally {
      live.close();
    }
  });
});

describe('a competition at D-10', () => {
  const rows = comp(A, addDays(TODAY, 10));

  it('the countdown, the track, what this week is and the checklist group it opens', async () => {
    const out = html(rows);
    expect(out).toContain('<p class="om-cd__days">D-10</p>');
    expect(out).toContain('IBJJF gi · Friday 6 November');
    expect(out).toContain('class="om-track"');
    // This week's work is in the countdown's own card; every phase is folded to look up.
    expect(out).toMatch(
      /<h4 class="om-cd__weekhead">This week<\/h4><p>Normal off-mat week\. Your last 4×4 is at D-8\.<\/p>/,
    );
    expect(out).not.toContain('om-phase');
    const live = await mount(view(rows));
    try {
      await live.fire(live.button('Your off-mat work until then'), 'onClick');
      const now = live.find(
        (el) => el.getAttribute('class') === 'om-phase is-now',
        'the phase under way',
      );
      expect(now.textContent).toContain('D-14 to D-8');
    } finally {
      live.close();
    }
    expect(out).toMatch(
      /<details class="om-acc" open=""><summary class="k-disc__head"><span class="k-disc__label om-acc__title">D-14 to D-8/,
    );
    // A gi event: its gi-only items (the gi weighed, the low-residue diet).
    expect(out).toContain('Competition gi weighed');
    expect(out).toContain('Low-residue diet on D-2 and D-1</label>');
    const nogi = html(comp(A, addDays(TODAY, 10), 'ibjjf-nogi'));
    expect(nogi).not.toContain('Competition gi weighed');
  });

  it('ticking an item writes it; the game plan is four drafted lines', async () => {
    const live = await mount(view(rows));
    try {
      const box = live.find((el) => el.getAttribute('id') === 'om-cc-d1', 'the d1 box');
      await live.fire(box, 'onChange', { target: { checked: true } });
      expect(db.setOffmatEntries).toHaveBeenCalledWith([
        { scope: A, key: 'check.d1', value: true },
      ]);
      const entry = live.find((el) => el.getAttribute('id') === 'om-plan-entry', 'the entry');
      await live.fire(entry, 'onChange', { target: { value: 'Pull guard' } });
      expect(db.draftOffmatEntry).toHaveBeenCalledWith({
        scope: A,
        key: 'plan.entry',
        value: 'Pull guard',
      });
    } finally {
      live.close();
    }
  });

  it('Edit opens the form on it; Save writes only what was changed in it', async () => {
    // An input left alone is not written back: the other device may have
    // changed it since the form opened (max review run 2, CompeteView.tsx:137).
    const live = await mount(view(rows));
    try {
      await live.fire(live.button('Edit'), 'onClick');
      expect(live.text()).toContain('Edit the competition');
      const nameInput = live.find((el) => el.getAttribute('id') === 'om-cf-name', 'the name');
      await live.fire(nameInput, 'onChange', { target: { value: 'Autumn Open 2026' } });
      const form = live.find((el) => el.localName === 'form', 'the form');
      await live.fire(form, 'onSubmit', { preventDefault: vi.fn() });
      expect(db.setOffmatEntries).toHaveBeenLastCalledWith([
        { scope: A, key: 'name', value: 'Autumn Open 2026' },
      ]);
      // Opened again and saved untouched: nothing is written.
      await live.fire(live.button('Edit'), 'onClick');
      await live.fire(
        live.find((el) => el.localName === 'form', 'the form'),
        'onSubmit',
        { preventDefault: vi.fn() },
      );
      expect(db.setOffmatEntries).toHaveBeenLastCalledWith([]);
    } finally {
      live.close();
    }
  });

  it('this week and the checklist come first, then the plan, then what there is to look up', () => {
    const out = html([...rows, ...comp(B, addDays(TODAY, 40), 'fj-open')]);
    const order = [
      'om-cd__week',
      '>Checklist<',
      '>Game plan<',
      '>Add another competition',
      '>To look up<',
    ];
    const at = order.map((what) => out.indexOf(what));
    expect(
      at.every((i) => i >= 0),
      String(at),
    ).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('the game plan folds once its four lines are written; the routine opens on the eve', () => {
    const fold = (out: string, title: string) =>
      new RegExp(`aria-expanded="(\\w+)"[^>]*><span class="k-disc__label">${title}<`).exec(
        out,
      )?.[1];
    expect(fold(html(rows), 'Game plan')).toBe('true');
    const written = ['entry', 'target1', 'target2', 'exit'].map((id) =>
      row(A, `plan.${id}`, 'Pull guard'),
    );
    const done = html([...rows, ...written]);
    expect(done).toContain('4/4 written');
    expect(fold(done, 'Game plan')).toBe('false');
    expect(fold(html(rows), 'D-Day routine')).toBe('false');
    expect(fold(html(comp(A, addDays(TODAY, 1))), 'D-Day routine')).toBe('true');
    expect(fold(html(comp(A, TODAY)), 'D-Day routine')).toBe('true');
  });

  it('Delete is in the edit form and takes two taps', async () => {
    const live = await mount(view(rows));
    try {
      expect(() => live.button('Delete')).toThrow();
      await live.fire(live.button('Edit'), 'onClick');
      await live.fire(live.button('Delete'), 'onClick');
      expect(db.setCompetitionState).not.toHaveBeenCalled();
      await live.fire(live.button('Tap again to delete'), 'onClick');
      expect(db.setCompetitionState).toHaveBeenCalledWith(A, 'deleted');
    } finally {
      live.close();
    }
  });
});

describe('once it is over', () => {
  it('"Over", the review box, and "Archive and plan the next one"', async () => {
    const rows = comp(A, addDays(TODAY, -2));
    const out = html(rows);
    expect(out).toContain('<p class="om-cd__days">Over</p>');
    expect(out).toMatch(/<textarea id="om-cd-result"/);
    const live = await mount(view(rows));
    try {
      await live.fire(live.button('Archive and plan the next one'), 'onClick');
      expect(db.flushOffmatDrafts).toHaveBeenCalled();
      expect(db.setCompetitionState).toHaveBeenCalledWith(A, 'archived');
    } finally {
      live.close();
    }
  });
});

describe('two competitions close together', () => {
  it('the one today follows is shown, the other a tap away', async () => {
    const rows = [
      ...comp(A, addDays(TODAY, 10), 'ibjjf-gi', 'Paris Gi'),
      ...comp(B, addDays(TODAY, 9), 'ibjjf-nogi', 'Paris No-Gi'),
    ];
    const live = await mount(view(rows));
    try {
      expect(live.text()).toContain('Paris No-Gi');
      expect(live.text()).toContain('Other competitions');
      expect(live.text()).toContain('Paris Gi · D-10 (Friday 6 November)');
      await live.fire(live.button('Show'), 'onClick');
      expect(
        live.find((el) => el.getAttribute('id') === 'om-cd-name', 'the name').textContent,
      ).toBe('Paris Gi');
    } finally {
      live.close();
    }
  });
});

describe('the card a tap opens comes into view (3.7)', () => {
  const rows = [
    ...comp(A, addDays(TODAY, 10), 'ibjjf-gi', 'Paris Gi'),
    ...comp(B, addDays(TODAY, 9), 'ibjjf-nogi', 'Paris No-Gi'),
  ];
  // Its top 12 px under the switch: 1000 − 900 − 50 − 12.
  const shown = (id: string) => ['scroll 38', `focus ${id}`];
  const after = async (press: () => Promise<void>): Promise<string[]> => {
    moves = [];
    await press();
    return moves;
  };

  it('Show, Edit, Cancel and Add another, from far down the page', async () => {
    const live = await mount(view(rows));
    try {
      expect(moves).toEqual([]); // the page itself opens where it is
      const press = (name: string) => after(() => live.fire(live.button(name), 'onClick'));
      expect(await press('Show')).toEqual(shown('om-cd-name'));
      expect(await press('Edit')).toEqual(shown('om-cf-edit'));
      expect(await press('Cancel')).toEqual(shown('om-cd-name'));
      expect(await press('Add another competition')).toEqual(shown('om-cf-new'));
      expect(await press('Cancel')).toEqual(shown('om-cd-name'));
    } finally {
      live.close();
    }
  });

  it('Save: once it landed; a new one, once the page has read it', async () => {
    const live = await mount(view(rows));
    const submit = () =>
      live.fire(
        live.find((el) => el.localName === 'form', 'the form'),
        'onSubmit',
        { preventDefault: vi.fn() },
      );
    try {
      await live.fire(live.button('Edit'), 'onClick');
      expect(await after(submit)).toEqual(shown('om-cd-name'));

      await live.fire(live.button('Add another competition'), 'onClick');
      const date = live.find((el) => el.getAttribute('id') === 'om-cf-date', 'date');
      await live.fire(date, 'onChange', { target: { value: '2026-11-14' } });
      const added = 'comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VZ';
      expect(await after(submit)).toEqual([]);
      const next = view([...rows, ...comp(added, '2026-11-14', 'ibjjf-gi', 'Lyon')]);
      expect(await after(() => live.rerender(next))).toEqual(shown('om-cd-name'));
      expect(await after(() => live.rerender(next))).toEqual([]);
    } finally {
      live.close();
    }
  });

  it('a card that is there whole does not move; one cut by the tab bar does', async () => {
    const live = await mount(view(rows));
    try {
      cards = { top: 120, bottom: 640 };
      expect(await after(() => live.fire(live.button('Edit'), 'onClick'))).toEqual([
        'focus om-cf-edit',
      ]);
      cards = { top: 120, bottom: 641 };
      expect(await after(() => live.fire(live.button('Cancel'), 'onClick'))).toEqual([
        'scroll 1058',
        'focus om-cd-name',
      ]);
    } finally {
      live.close();
    }
  });
});

describe('always there', () => {
  it('the routine and its breathing on the timer', async () => {
    const onBreathing = vi.fn();
    const live = await mount(view([], onBreathing));
    try {
      await live.fire(live.button('D-Day routine'), 'onClick');
      expect(live.text()).toContain('Arrived 90 min before your category');
      await live.fire(live.button('Breathing 4/6 on the timer'), 'onClick');
      expect(onBreathing).toHaveBeenCalled();
    } finally {
      live.close();
    }
  });

  it('the margins from the latest afternoon weigh-in; the gi one asks for the gi', async () => {
    const rows = [row('2026-10-26', 'weight.afternoon', 81.9)];
    const none = await mount(view(rows));
    try {
      await none.fire(none.button('Weight by federation'), 'onClick');
      expect(none.text()).toContain('Last weight logged: week 44.');
      expect(none.text()).toContain('Open France Judo · middle');
      expect(none.text()).toContain('To fill in · Gi weight?');
      expect(none.text()).toContain('The 82.3 kg limit includes the gi');
    } finally {
      none.close();
    }
    const live = await mount(view([...rows, row('profile', 'gi', 1.3)]));
    try {
      await live.fire(live.button('Weight by federation'), 'onClick');
      expect(live.text()).toContain('Tight · Over by 0.9 kg');
      const calc = live.find((el) => el.getAttribute('id') === 'om-calc-weight', 'the calculator');
      await live.fire(calc, 'onChange', { target: { value: '80,8' } });
      expect(live.text()).toContain('OK · Margin 0.2 kg');
      expect(live.text()).not.toContain('Last weight logged');
    } finally {
      live.close();
    }
  });

  it('opened for the margins (the weigh-in’s link): that fold is open, the others are not', () => {
    const out = renderToStaticMarkup(
      <CompeteView data={foldOffmat([])} todayKey={TODAY} margins onBreathing={() => undefined} />,
    );
    expect(out).toContain('id="om-calc-weight"');
    expect(out).not.toContain('Arrived 90 min before your category');
  });

  it('the rhythm: the last one N weeks ago, the past ones with their review', async () => {
    const rows = [
      ...comp(P, '2026-09-26', 'fj-open', 'Open de Lyon'),
      row(P, 'state', 'archived'),
      row(P, 'result', 'Bronze.'),
    ];
    const live = await mount(view(rows));
    try {
      await live.fire(live.button('Competition rhythm'), 'onClick');
      expect(live.text()).toContain('Last competition 4 weeks ago.');
      expect(live.text()).toContain('Open de Lyon · Saturday 26 September');
      expect(live.text()).toContain('Bronze.');
    } finally {
      live.close();
    }
  });
});

describe('review of section 5', () => {
  /** The next call of `fn` held in flight: `land` resolves it, `fail` rejects it. */
  function hold<T>(fn: { mockImplementationOnce: (impl: () => Promise<T>) => unknown }) {
    const flight: { land: (v: T) => void; fail: (e: Error) => void } = {
      land: () => undefined,
      fail: () => undefined,
    };
    fn.mockImplementationOnce(
      () =>
        new Promise<T>((resolve, reject) => {
          flight.land = resolve;
          flight.fail = reject;
        }),
    );
    return flight;
  }
  async function settle(): Promise<void> {
    await act(async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });
  }
  const byId = (id: string) => (el: FakeElement) => el.getAttribute('id') === id;

  it('Show starts the other competition afresh: no tick in flight carried over, no Delete armed (M3)', async () => {
    const rows = [
      ...comp(A, addDays(TODAY, 10), 'ibjjf-gi', 'Paris Gi'),
      ...comp(B, addDays(TODAY, 9), 'ibjjf-nogi', 'Paris No-Gi'),
    ];
    const tick = hold<number>(db.setOffmatEntries);
    const live = await mount(view(rows));
    try {
      // Paris No-Gi (D-9): its Delete armed then left, its d1 ticked, the write in flight.
      await live.fire(live.button('Edit'), 'onClick');
      await live.fire(live.button('Delete'), 'onClick');
      await live.fire(live.button('Cancel'), 'onClick');
      await live.fire(live.find(byId('om-cc-d1'), 'the d1 box'), 'onChange', {
        target: { checked: true },
      });
      await live.fire(live.button('Show'), 'onClick');
      expect(live.find(byId('om-cd-name'), 'the name').textContent).toBe('Paris Gi');
      expect(reactProps(live.find(byId('om-cc-d1'), 'the d1 box')).checked).toBe(false);
      await live.fire(live.button('Edit'), 'onClick');
      expect(() => live.button('Tap again to delete')).toThrow();
      await live.fire(live.button('Delete'), 'onClick');
      expect(db.setCompetitionState).not.toHaveBeenCalled();
      tick.land(1);
      await settle();
    } finally {
      live.close();
    }
  });

  it('Edit → Save: the form stays until the write lands; a failed one keeps the edits (L5)', async () => {
    const rows = comp(A, addDays(TODAY, 10));
    const save = hold<number>(db.setOffmatEntries);
    const live = await mount(view(rows));
    try {
      await live.fire(live.button('Edit'), 'onClick');
      const name = live.find(byId('om-cf-name'), 'the name');
      await live.fire(name, 'onChange', { target: { value: 'City Open' } });
      const form = live.find((el) => el.localName === 'form', 'the form');
      await live.fire(form, 'onSubmit', { preventDefault: vi.fn() });
      expect(live.text()).toContain('Edit the competition');
      expect(toasts.toast).not.toHaveBeenCalled();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      save.fail(new Error('IndexedDB quota'));
      await settle();
      warn.mockRestore();
      expect(toasts.toast.mock.calls.map((c) => c[0])).toEqual(['Not saved. Try again.']);
      expect(live.text()).toContain('Edit the competition');
      expect(reactProps(live.find(byId('om-cf-name'), 'the name')).value).toBe('City Open');
      // Again, and it lands: saved, the form closes.
      await live.fire(form, 'onSubmit', { preventDefault: vi.fn() });
      await settle();
      expect(toasts.toast).toHaveBeenLastCalledWith('Competition saved: your off-mat work adapts.');
      expect(live.text()).not.toContain('Edit the competition');
    } finally {
      live.close();
    }
  });

  it('"Add the competition" twice while it saves adds one (L6)', async () => {
    const add = hold<string>(db.createCompetition);
    const live = await mount(view([]));
    try {
      const date = live.find(byId('om-cf-date'), 'date');
      await live.fire(date, 'onChange', { target: { value: '2026-11-14' } });
      const form = live.find((el) => el.localName === 'form', 'the form');
      await live.fire(form, 'onSubmit', { preventDefault: vi.fn() });
      await live.fire(form, 'onSubmit', { preventDefault: vi.fn() });
      expect(db.createCompetition).toHaveBeenCalledTimes(1);
      add.land(B);
      await settle();
    } finally {
      live.close();
    }
  });

  it('the one just added, then deleted on another device: the form again, never a blank view (L7)', async () => {
    const live = await mount(view([]));
    try {
      const date = live.find(byId('om-cf-date'), 'date');
      await live.fire(date, 'onChange', { target: { value: '2026-11-14' } });
      const form = live.find((el) => el.localName === 'form', 'the form');
      await live.fire(form, 'onSubmit', { preventDefault: vi.fn() });
      await settle();
      const added = comp('comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VZ', '2026-11-14');
      await live.rerender(view(added));
      expect(live.text()).toContain('D-18');
      await live.rerender(
        view([...added, row('comp:01JBQ8Z9K3M4N5P6Q7R8S9T0VZ', 'state', 'deleted')]),
      );
      expect(live.text()).toContain('Next competition');
    } finally {
      live.close();
    }
  });

  it('the event is one radio group: one tab stop, the arrows pick, modifiers left to the browser (L11)', async () => {
    const out = html([]);
    const stops = [...out.matchAll(/role="radio"[^>]*tabindex="(-?\d)"/g)].map((m) => m[1]);
    expect(stops).toEqual(['0', '-1', '-1', '-1', '-1', '-1', '-1']);
    const live = await mount(view([]));
    try {
      const group = live.find(
        (el) =>
          el.getAttribute('role') === 'radiogroup' && el.getAttribute('aria-label') === 'Event',
        'the event group',
      );
      const checked = () =>
        live.find(
          (el) => el.getAttribute('role') === 'radio' && el.getAttribute('aria-checked') === 'true',
          'the checked event',
        ).textContent;
      const altRight = vi.fn();
      await live.fire(group, 'onKeyDown', {
        key: 'ArrowRight',
        altKey: true,
        preventDefault: altRight,
      });
      expect(altRight).not.toHaveBeenCalled();
      expect(checked()).toBe('IBJJF gi');
      await live.fire(group, 'onKeyDown', { key: 'ArrowRight', preventDefault: vi.fn() });
      expect(checked()).toBe('IBJJF no-gi');
      await live.fire(group, 'onKeyDown', { key: 'End', preventDefault: vi.fn() });
      await live.fire(group, 'onKeyDown', { key: 'ArrowRight', preventDefault: vi.fn() });
      expect(checked()).toBe('IBJJF gi');
    } finally {
      live.close();
    }
  });

  it('a new competition dated before D-7 is refused; an old one keeps its date when edited (L12)', async () => {
    const live = await mount(view([]));
    try {
      const date = live.find(byId('om-cf-date'), 'date');
      await live.fire(date, 'onChange', { target: { value: '2019-03-02' } });
      const form = live.find((el) => el.localName === 'form', 'the form');
      await live.fire(form, 'onSubmit', { preventDefault: vi.fn() });
      expect(db.createCompetition).not.toHaveBeenCalled();
      expect(toasts.toast).toHaveBeenLastCalledWith('Pick a date from Tuesday 20 October on.');
    } finally {
      live.close();
    }
    const old = await mount(view(comp(A, addDays(TODAY, -30))));
    try {
      await old.fire(old.button('Edit'), 'onClick');
      const form = old.find((el) => el.localName === 'form', 'the form');
      await old.fire(form, 'onSubmit', { preventDefault: vi.fn() });
      expect(db.setOffmatEntries).toHaveBeenCalled();
    } finally {
      old.close();
    }
  });

  it('the last competition six days ago, in the week before: "less than a week ago" (L13)', async () => {
    const live = await mount(
      view([...comp(P, '2026-10-21', 'fj-open', 'Open de Lyon'), row(P, 'state', 'archived')]),
    );
    try {
      await live.fire(live.button('Competition rhythm'), 'onClick');
      expect(live.text()).toContain('Last competition less than a week ago.');
      expect(live.text()).not.toContain('this week');
    } finally {
      live.close();
    }
  });

  it('the gi rows follow the gi weight as it is typed; a cleared calculator goes back to the latest weigh-in (L14)', async () => {
    const live = await mount(view([row('2026-10-26', 'weight.afternoon', 81.9)]));
    try {
      await live.fire(live.button('Weight by federation'), 'onClick');
      expect(live.text()).toContain('To fill in · Gi weight?');
      const gi = live.find(byId('om-calc-gi'), 'the gi weight');
      await live.fire(gi, 'onChange', { target: { value: '1,3' } });
      expect(live.text()).toContain('Tight · Over by 0.9 kg');
      expect(live.text()).not.toContain('Gi weight?');
      const calc = live.find(byId('om-calc-weight'), 'the calculator');
      await live.fire(calc, 'onChange', { target: { value: '80,8' } });
      expect(live.text()).toContain('OK · Margin 0.2 kg');
      await live.fire(calc, 'onChange', { target: { value: '' } });
      expect(live.text()).toContain('Tight · Over by 0.9 kg');
      expect(live.text()).toContain('Last weight logged: week 44.');
    } finally {
      live.close();
    }
  });
});

describe('rules for this event (the Rules section, SPEC §7)', () => {
  const withRules = (rows: Row[], onRules?: (org: string) => void) =>
    renderToStaticMarkup(
      <CompeteView
        data={foldOffmat(rows)}
        todayKey={TODAY}
        onBreathing={() => undefined}
        onRules={onRules}
      />,
    );

  it('a competition of a federation the app teaches links to its rulebook', () => {
    expect(withRules(comp(A, '2026-11-14', 'ibjjf-gi'), () => undefined)).toContain(
      'Rules for this event',
    );
    // An ADCC Open's says whose rules the app teaches: the European Opens'.
    expect(withRules(comp(A, '2026-11-14', 'adcc-open'), () => undefined)).toContain(
      'ADCC Open rules (Europe)',
    );
    expect(withRules(comp(A, '2026-11-14', 'grappling-nogi'), () => undefined)).toContain(
      'Rules for this event',
    );
  });

  it('none for Open France Judo or JJIF, none without a handler, none once it is over', () => {
    expect(withRules(comp(A, '2026-11-14', 'fj-open'), () => undefined)).not.toContain(
      'Rules for this event',
    );
    expect(withRules(comp(A, '2026-11-14', 'ibjjf-gi'))).not.toContain('Rules for this event');
    expect(withRules(comp(A, '2026-10-20', 'ibjjf-gi'), () => undefined)).not.toContain(
      'Rules for this event',
    );
  });
});
