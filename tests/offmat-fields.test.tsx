/**
 * Off the mat's inputs and session logs (SPEC §7 "Off the mat"): the number
 * field (comma decimals, range errors, Escape, Enter, no clobber while
 * typing, the committed value shown until the store echoes it), the RPE
 * scale (tap, re-tap clears, digits and arrows inside the group), the
 * stepper, the notes box through the drafts, and each kind's log markup.
 */
import { readFileSync } from 'node:fs';
import { act, type ComponentProps, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HAPTIC_PATTERNS } from '../src/app/pwa/haptics';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';
import { code } from './helpers/staticImports';

const db = vi.hoisted(() => ({
  // offmatWrite.ts registers the drafts' toast as it loads.
  registerOffmatFlushReporter: vi.fn(() => () => undefined),
  setOffmatEntries: vi.fn<(writes: unknown[]) => Promise<number>>(() => Promise.resolve(1)),
  draftOffmatEntry: vi.fn<(draft: unknown, options?: unknown) => void>(() => undefined),
  dropOffmatDraft: vi.fn<(scope: string, key: string) => void>(() => undefined),
  flushOffmatDraft: vi.fn<(scope: string, key: string) => Promise<boolean>>(() =>
    Promise.resolve(true),
  ),
  flushOffmatDrafts: vi.fn(() => Promise.resolve(true)),
  pendingDraft: vi.fn<(scope: string, key: string) => null>(() => null),
}));
vi.mock('../src/app/db/offmat', () => db);

const { NumberField, NotesBox, parseNumberInput, RpeScale, Stepper } =
  await import('../src/app/screens/offmat/OffmatFields');
const { SessionLog } = await import('../src/app/screens/offmat/SessionLog');
const { foldOffmat, weekContext, plannedSession } = await import('../src/shared/offmatWeek');

const WEEK = '2026-10-26';

beforeEach(() => {
  for (const fn of Object.values(db)) fn.mockClear();
});

async function mount(element: ReactElement) {
  const dom = installFakeDom();
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(element);
  });
  const els = (): FakeElement[] => [...container.walk()];
  const find = (pred: (el: FakeElement) => boolean, what: string): FakeElement => {
    const el = els().find(pred);
    if (el === undefined) throw new Error(`no ${what}`);
    return el;
  };
  const fire = async (el: FakeElement, handler: string, event: unknown = {}) => {
    const fn = reactProps(el)[handler];
    if (typeof fn !== 'function') throw new Error(`no ${handler} on <${el.localName}>`);
    await act(async () => {
      (fn as (e: unknown) => void)(event);
      await Promise.resolve();
    });
  };
  return {
    els,
    find,
    fire,
    rerender: async (next: ReactElement) => {
      await act(async () => {
        root.render(next);
      });
    },
    text: () => container.textContent,
    close: () => {
      act(() => root.unmount());
      dom.uninstall();
    },
  };
}

describe('parseNumberInput', () => {
  it('takes a comma or a dot, ignores spaces, empty clears, anything else is NaN', () => {
    expect(parseNumberInput('81,5')).toBe(81.5);
    expect(parseNumberInput(' 81.5 ')).toBe(81.5);
    expect(parseNumberInput('1 080')).toBe(1080);
    expect(parseNumberInput('')).toBeNull();
    expect(parseNumberInput('  ')).toBeNull();
    expect(parseNumberInput('abc')).toBeNaN();
    expect(parseNumberInput('-3')).toBeNaN();
    expect(parseNumberInput('1e3')).toBeNaN();
  });
});

describe('NumberField', () => {
  const field = (value: number | null) => (
    <NumberField
      id="w"
      label="Afternoon"
      scope={WEEK}
      inputKey="weight.afternoon"
      value={value}
      unit="kg"
      decimals={1}
      min={30}
      max={250}
    />
  );
  const input = (live: Awaited<ReturnType<typeof mount>>) =>
    live.find((el) => el.localName === 'input', 'the input');

  it('each valid keystroke is a held draft of its input; blur writes it', async () => {
    const live = await mount(field(null));
    try {
      await live.fire(input(live), 'onChange', { target: { value: '81,5' } });
      expect(db.draftOffmatEntry).toHaveBeenLastCalledWith(
        { scope: WEEK, key: 'weight.afternoon', value: 81.5 },
        { hold: true },
      );
      expect(reactProps(input(live)).value).toBe('81,5');
      await live.fire(input(live), 'onBlur');
      expect(db.flushOffmatDraft).toHaveBeenCalledWith(WEEK, 'weight.afternoon');
    } finally {
      live.close();
    }
  });

  it('refuses text and out-of-range values with an error, dropping the draft, writing nothing', async () => {
    const live = await mount(field(null));
    try {
      await live.fire(input(live), 'onChange', { target: { value: 'eighty' } });
      expect(db.dropOffmatDraft).toHaveBeenCalledWith(WEEK, 'weight.afternoon');
      await live.fire(input(live), 'onBlur');
      expect(live.text()).toContain('Enter a number.');
      await live.fire(input(live), 'onChange', { target: { value: '300' } });
      await live.fire(input(live), 'onBlur');
      expect(live.text()).toContain('Between 30 and 250 kg.');
      expect(db.draftOffmatEntry).not.toHaveBeenCalled();
      expect(db.flushOffmatDraft).not.toHaveBeenCalled();
      expect(input(live).getAttribute('aria-invalid')).toBe('true');
    } finally {
      live.close();
    }
  });

  it('Escape drops the draft; a sync landing while typing never clobbers the text', async () => {
    const live = await mount(field(80));
    try {
      await live.fire(input(live), 'onChange', { target: { value: '82' } });
      await live.rerender(field(79.4)); // the other device's value lands
      expect(reactProps(input(live)).value).toBe('82');
      await live.fire(input(live), 'onKeyDown', { key: 'Escape', currentTarget: input(live) });
      expect(db.dropOffmatDraft).toHaveBeenCalledWith(WEEK, 'weight.afternoon');
      expect(reactProps(input(live)).value).toBe('79.4');
    } finally {
      live.close();
    }
  });

  it('Enter blurs (the blur writes); clearing the text drafts a clear', async () => {
    const live = await mount(field(80));
    try {
      await live.fire(input(live), 'onChange', { target: { value: '' } });
      expect(db.draftOffmatEntry).toHaveBeenLastCalledWith(
        { scope: WEEK, key: 'weight.afternoon', value: null },
        { hold: true },
      );
      const blur = vi.fn();
      await live.fire(input(live), 'onKeyDown', { key: 'Enter', currentTarget: { blur } });
      expect(blur).toHaveBeenCalled();
    } finally {
      live.close();
    }
  });

  it('going away flushes what it holds (no blur fires on a removed field)', async () => {
    const live = await mount(field(null));
    await live.fire(input(live), 'onChange', { target: { value: '81' } });
    db.flushOffmatDraft.mockClear();
    live.close();
    expect(db.flushOffmatDraft).toHaveBeenCalledWith(WEEK, 'weight.afternoon');
  });
});

describe('RpeScale', () => {
  it('a tap picks, a tap on the picked value clears, digits and Delete work inside the group', async () => {
    const write = vi.fn<(v: number | null) => Promise<number>>(() => Promise.resolve(1));
    const live = await mount(<RpeScale label="Session RPE" value={null} write={write} />);
    try {
      const button = (n: number) =>
        live.find(
          (el) => el.getAttribute('role') === 'radio' && el.textContent === String(n),
          `${n}`,
        );
      await live.fire(button(7), 'onClick');
      expect(write).toHaveBeenLastCalledWith(7);
      expect(button(7).getAttribute('aria-checked')).toBe('true');
      await live.fire(button(7), 'onClick');
      expect(write).toHaveBeenLastCalledWith(null);
      const group = live.find((el) => el.getAttribute('role') === 'radiogroup', 'the group');
      await live.fire(group, 'onKeyDown', { key: '9', preventDefault: () => undefined });
      expect(write).toHaveBeenLastCalledWith(9);
      await live.fire(group, 'onKeyDown', { key: '0', preventDefault: () => undefined });
      expect(write).toHaveBeenLastCalledWith(10);
      await live.fire(group, 'onKeyDown', { key: 'Delete', preventDefault: () => undefined });
      expect(write).toHaveBeenLastCalledWith(null);
      expect(group.getAttribute('aria-label')).toBe('Session RPE');
    } finally {
      live.close();
    }
  });
});

describe('RpeScale keys (review s3, L2)', () => {
  it('browser shortcuts write nothing; Down / Right go up the scale, Up / Left down; from nothing, Right picks 2', async () => {
    const write = vi.fn<(v: number | null) => Promise<number>>(() => Promise.resolve(1));
    const live = await mount(<RpeScale label="Session RPE" value={5} write={write} />);
    try {
      const group = live.find((el) => el.getAttribute('role') === 'radiogroup', 'the group');
      const key = (k: string, mods: Record<string, boolean> = {}) =>
        live.fire(group, 'onKeyDown', { key: k, preventDefault: () => undefined, ...mods });
      await key('0', { ctrlKey: true }); // reset zoom
      await key('3', { metaKey: true }); // switch tab
      await key('ArrowLeft', { altKey: true }); // history back
      expect(write).not.toHaveBeenCalled();
      await key('ArrowDown');
      expect(write).toHaveBeenLastCalledWith(6);
      await key('ArrowRight');
      expect(write).toHaveBeenLastCalledWith(7);
      await key('ArrowUp');
      expect(write).toHaveBeenLastCalledWith(6);
      await key('ArrowLeft');
      expect(write).toHaveBeenLastCalledWith(5);
    } finally {
      live.close();
    }
    const unset = vi.fn<(v: number | null) => Promise<number>>(() => Promise.resolve(1));
    const fresh = await mount(<RpeScale label="Session RPE" value={null} write={unset} />);
    try {
      const group = fresh.find((el) => el.getAttribute('role') === 'radiogroup', 'the group');
      await fresh.fire(group, 'onKeyDown', { key: 'ArrowRight', preventDefault: () => undefined });
      expect(unset).toHaveBeenLastCalledWith(2);
    } finally {
      fresh.close();
    }
  });
});

describe('Stepper bounds (review s3, L3)', () => {
  it('at a bound the button stays focusable (aria-disabled) and does nothing', async () => {
    const write = vi.fn<(v: number) => Promise<number>>(() => Promise.resolve(1));
    const live = await mount(
      <Stepper
        label="Blocks"
        value={4}
        fallback={2}
        min={1}
        max={4}
        fewer="One block fewer"
        more="One block more"
        write={write}
      />,
    );
    try {
      const vibrate = vi.fn(() => true);
      vi.stubGlobal('navigator', { vibrate });
      const more = live.find((el) => el.getAttribute('aria-label') === 'One block more', 'more');
      expect(more.hasAttribute('disabled')).toBe(false);
      expect(more.getAttribute('aria-disabled')).toBe('true');
      await live.fire(more, 'onClick');
      expect(write).not.toHaveBeenCalled();
      expect(vibrate).not.toHaveBeenCalled();
      const fewer = live.find((el) => el.getAttribute('aria-label') === 'One block fewer', 'fewer');
      await live.fire(fewer, 'onClick');
      expect(write).toHaveBeenCalledWith(3);
      expect(vibrate.mock.calls).toEqual([[HAPTIC_PATTERNS.tick]]);
    } finally {
      vi.unstubAllGlobals();
      live.close();
    }
  });
});

describe('Stepper', () => {
  it('starts from the planned value, muted; a tap logs it; the bounds disable', async () => {
    const write = vi.fn<(v: number) => Promise<number>>(() => Promise.resolve(1));
    const live = await mount(
      <Stepper
        label="Rounds per block"
        value={null}
        fallback={8}
        min={4}
        max={12}
        fewer="One round fewer"
        more="One round more"
        write={write}
      />,
    );
    try {
      const output = live.find((el) => el.localName === 'output', 'the output');
      expect(output.getAttribute('class')).toContain('is-unset');
      const more = live.find((el) => el.getAttribute('aria-label') === 'One round more', 'more');
      await live.fire(more, 'onClick');
      expect(write).toHaveBeenCalledWith(9);
      expect(output.textContent).toBe('9');
    } finally {
      live.close();
    }
    const top = renderToStaticMarkup(
      <Stepper
        label="Blocks"
        value={4}
        fallback={2}
        min={1}
        max={4}
        fewer="One block fewer"
        more="One block more"
        write={() => Promise.resolve(1)}
      />,
    );
    expect(top).toMatch(/aria-label="One block more" aria-disabled="true"/);
  });
});

describe('NotesBox', () => {
  it('every keystroke is a draft; blur writes at once', async () => {
    const live = await mount(
      <NotesBox
        id="n"
        labelledBy="t"
        scope={WEEK}
        inputKey="notes"
        stored={null}
        maxLength={4000}
      />,
    );
    try {
      const box = live.find((el) => el.localName === 'textarea', 'the box');
      await live.fire(box, 'onChange', { target: { value: 'Felt sharp' } });
      expect(db.draftOffmatEntry).toHaveBeenCalledWith({
        scope: WEEK,
        key: 'notes',
        value: 'Felt sharp',
      });
      expect(reactProps(box).value).toBe('Felt sharp');
      await live.fire(box, 'onBlur');
      expect(db.flushOffmatDraft).toHaveBeenCalledWith(WEEK, 'notes');
    } finally {
      live.close();
    }
  });
});

describe('the session logs', () => {
  type Row = { scope: string; key: string; value: string };
  const row = (key: string, value: unknown): Row => ({
    scope: WEEK,
    key,
    value: JSON.stringify(value),
  });
  const logOf = (
    id: 'run1' | 'hiit' | 'force1',
    rows: Row[],
    lastReps?: ComponentProps<typeof SessionLog>['lastReps'],
  ) => {
    const data = foldOffmat(rows);
    const ctx = weekContext(data, WEEK);
    return renderToStaticMarkup(
      <SessionLog
        monday={WEEK}
        session={plannedSession(ctx, id)}
        log={ctx.log}
        lastReps={lastReps}
      />,
    );
  };

  it('a 4×4: done on, RPE, one field per interval of the dose, flat/hill, both HRs, recovery', () => {
    const html = logOf('run1', [
      row('done.run1', 1),
      row('rpe.run1', 8),
      row('dist.run1.0', 950),
      row('hr.run1.end', 176),
      row('hr.run1.after', 141),
    ]);
    expect(html).toContain('<h4 class="om-log__title"');
    expect(html).toContain('aria-label="Done on"');
    expect(html.match(/id="om-dist-run1-\d"/g)).toHaveLength(4);
    expect(html).toContain('value="950"');
    expect(html).toContain('aria-label="Course"');
    expect(html).toContain('Recovery: 35 bpm in 1 min');
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>8</);
  });

  it('a HIIT: the two steppers, unset ones muted at the plan', () => {
    const html = logOf('hiit', [row('done.hiit', 3)]);
    expect(html).toContain('Rounds per block');
    expect(html).toContain('Blocks done');
    expect(html.match(/om-stepper__value is-unset/g)).toHaveLength(2);
  });

  it('a circuit: the pull variant and one row per exercise, labelled by its headers', () => {
    const html = logOf('force1', [
      row('done.force1', 1),
      row('force.force1.pullVariant', 'row'),
      row('force.force1.pull', 9),
    ]);
    expect(html).toContain('aria-label="Pull variant"');
    expect(html.match(/<th scope="row"/g)).toHaveLength(6);
    expect(html).toContain('Table rows<small>reps per round</small>');
    expect(html).toContain('aria-labelledby="om-fx-force1-pull om-fx-force1-n"');
    expect(html).toContain('value="9"');
    expect(html).not.toContain('placeholder');
  });

  it('its narrow boxes keep their room for the words: "last 145" at 320 px, XL text', () => {
    // Measured in Chromium: 46 of the 70 px it needs with the inputs' own 12 px of padding.
    const css = code(
      readFileSync(new URL('../src/app/screens/offmat/offmat.css', import.meta.url), 'utf8'),
      'offmat.css',
    );
    expect(css).toMatch(/\.om-num-cell \.om-num__input \{\s*padding-inline: var\(--sp-1\);\s*\}/);
  });

  it('a circuit’s empty boxes show the reps to beat, the pull ones of its variant; nothing is filled in (3.11)', () => {
    const last = { pushUp: 15, pull_pullup: 6, pull_row: 9 };
    const boxes = (html: string): (string | undefined)[] =>
      [...html.matchAll(/<input[^>]*id="om-fx-force1-(\w+)-input"[^>]*>/g)].flatMap(([tag, id]) => {
        const shown = /placeholder="([^"]*)"/.exec(tag)?.[1];
        return shown === undefined ? [] : [`${id}: ${shown} [${/value="([^"]*)"/.exec(tag)?.[1]}]`];
      });
    const pullUps = logOf('force1', [row('done.force1', 1)], last);
    expect(boxes(pullUps).sort()).toEqual(['pull: last 6 []', 'pushUp: last 15 []']);
    const rows = logOf(
      'force1',
      [row('done.force1', 1), row('force.force1.pullVariant', 'row')],
      last,
    );
    expect(boxes(rows)).toContain('pull: last 9 []');
  });
});

afterEach(() => {
  vi.useRealTimers();
});
