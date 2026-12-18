/**
 * Rules (SPEC §7 "Rules") — the question card's keys in the drill
 * (`QuestionCard keyboard`; review of sections 3–6, s36): Enter goes on once
 * answered — from the page, the card's prompt or its own options, never from
 * a link or another control (a focused source link opens), and on an
 * "explain it" card too once graded; digits never answer under an open modal
 * dialog (the shortcuts sheet), nor on a repeat, an IME composition or a key
 * something else already handled. Plus what a screen reader hears: the
 * verdict lands in a live region that was there before, "Can I…?"'s empty
 * result too, and focus moves to each new question's prompt.
 */
import { act, type ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  installFakeDom,
  reactProps,
  recordListeners,
  type FakeElement,
  type RecordedListener,
} from './helpers/fakeDom';

vi.mock('../src/app/ui/kit/Toast', () => ({ toast: vi.fn() }));

const { buildRuleItems } = await import('../src/shared/rules/questions');
const { QuestionCard } = await import('../src/app/screens/rules/QuestionCard');
const { isTypingTarget } = await import('../src/app/ui/layout/shortcuts');

const items = buildRuleItems();
const legal = items.find((i) => i.id === 'ibjjf.legal.heel_hook.c4');
const explain = items.find((i) => i.kind === 'explain');

let dom: ReturnType<typeof installFakeDom> | null = null;
let windowListeners: RecordedListener[] = [];

async function mount(element: ReactElement) {
  if (dom === null) throw new Error('no fake DOM');
  Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(element);
  });
  const buttons = () => [...container.walk()].filter((el) => el.localName === 'button');
  const fire = async (el: FakeElement) => {
    const fn = reactProps(el)['onClick'];
    if (typeof fn !== 'function') throw new Error(`no onClick on <${el.localName}>`);
    await act(async () => {
      (fn as (e: unknown) => void)({});
      await Promise.resolve();
    });
  };
  const key = async (k: string, target: unknown) => {
    await act(async () => {
      for (const l of windowListeners.filter((x) => x.type === 'keydown')) {
        l.listener({
          type: 'keydown',
          key: k,
          target,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          preventDefault() {},
        });
      }
      await Promise.resolve();
    });
  };
  return {
    container,
    buttons,
    fire,
    key,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

describe('QuestionCard keys in the drill', () => {
  beforeAll(() => {
    dom = installFakeDom();
    windowListeners = recordListeners(globalThis.window as object);
  });
  afterAll(() => {
    dom?.uninstall();
    dom = null;
  });

  it('a mouse answer (focus stays on the chosen option), then Enter: goes on', async () => {
    if (legal === undefined) throw new Error('no item');
    const onNext = vi.fn();
    const m = await mount(
      <QuestionCard item={legal} keyboard onAnswered={() => undefined} onNext={onNext} />,
    );
    const option = m
      .buttons()
      .find((b) => (b.getAttribute('class') ?? '').startsWith('ru-q__option'));
    if (option === undefined) throw new Error('no option');
    await m.fire(option); // the click focuses the button in Chrome (desktop)
    // The chosen option stays enabled (focusable): it is where focus is.
    expect(option.hasAttribute('disabled')).toBe(false);
    await m.key('Enter', option);
    expect(onNext).toHaveBeenCalledTimes(1);
    await m.unmount();
  });

  it('Enter on the focused official-document link opens it — it does not skip to the next question', async () => {
    if (legal === undefined) throw new Error('no item');
    const onNext = vi.fn();
    const m = await mount(
      <QuestionCard item={legal} keyboard onAnswered={() => undefined} onNext={onNext} />,
    );
    await m.key('2', dom?.document.body);
    // The feedback's source line: <a href=… target=_blank> (a keyboard user tabs to it).
    const link = [...m.container.walk()].find((el) => el.localName === 'a');
    if (link === undefined) throw new Error('no source link');
    let prevented = false;
    await act(async () => {
      for (const l of windowListeners.filter((x) => x.type === 'keydown')) {
        l.listener({
          type: 'keydown',
          key: 'Enter',
          target: link,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          preventDefault() {
            prevented = true;
          },
        });
      }
      await Promise.resolve();
    });
    // Expected: the link's own activation (no preventDefault), the card stays.
    expect({ onNext: onNext.mock.calls.length, linkActivationCancelled: prevented }).toEqual({
      onNext: 0,
      linkActivationCancelled: false,
    });
    await m.unmount();
  });

  it('control: the same Enter with focus on the page body does go on', async () => {
    if (legal === undefined) throw new Error('no item');
    const onNext = vi.fn();
    const m = await mount(
      <QuestionCard item={legal} keyboard onAnswered={() => undefined} onNext={onNext} />,
    );
    await m.key('2', dom?.document.body);
    await m.key('Enter', dom?.document.body);
    expect(onNext).toHaveBeenCalledTimes(1);
    await m.unmount();
  });

  it('a digit typed while a modal dialog (the ? shortcuts sheet) is open does not answer', async () => {
    if (legal === undefined) throw new Error('no item');
    const onAnswered = vi.fn();
    const m = await mount(
      <QuestionCard item={legal} keyboard onAnswered={onAnswered} onNext={() => undefined} />,
    );
    // The sheet's close button, inside an open modal <dialog>.
    const dialog = { contains: () => true };
    const closeButton = {
      tagName: 'BUTTON',
      matches: () => false,
      ownerDocument: { querySelector: () => dialog },
    };
    // The shell's own rule: this key belongs to the dialog.
    expect(isTypingTarget(closeButton as unknown as EventTarget)).toBe(true);
    await m.key('1', closeButton);
    expect(onAnswered).not.toHaveBeenCalled();
    await m.unmount();
  });

  it('an "explain it" card, graded: Enter goes on (SPEC: Enter goes on once answered)', async () => {
    if (explain === undefined) throw new Error('no explain item');
    const onNext = vi.fn();
    const m = await mount(
      <QuestionCard item={explain} keyboard onAnswered={() => undefined} onNext={onNext} />,
    );
    const reveal = m.buttons().find((b) => /Show the key points/.test(b.textContent));
    if (reveal === undefined) throw new Error('no reveal');
    await m.fire(reveal);
    const grade = m.buttons().find((b) => /^4/.test(b.textContent));
    if (grade === undefined) throw new Error('no grade 4');
    await m.fire(grade);
    expect(m.container.textContent).toContain('Next');
    await m.key('Enter', dom?.document.body);
    expect(onNext).toHaveBeenCalledTimes(1);
    await m.unmount();
  });

  it('a digit on a repeat, mid-composition or already handled answers nothing', async () => {
    if (legal === undefined) throw new Error('no item');
    const onAnswered = vi.fn();
    const m = await mount(
      <QuestionCard item={legal} keyboard onAnswered={onAnswered} onNext={() => undefined} />,
    );
    for (const extra of [{ repeat: true }, { isComposing: true }, { defaultPrevented: true }]) {
      await act(async () => {
        for (const l of windowListeners.filter((x) => x.type === 'keydown')) {
          l.listener({
            type: 'keydown',
            key: '1',
            target: dom?.document.body,
            altKey: false,
            ctrlKey: false,
            metaKey: false,
            preventDefault() {},
            ...extra,
          });
        }
        await Promise.resolve();
      });
    }
    expect(onAnswered).not.toHaveBeenCalled();
    await m.unmount();
  });

  it('the verdict lands in a live region that was already there', async () => {
    if (legal === undefined) throw new Error('no item');
    const m = await mount(<QuestionCard item={legal} onAnswered={() => undefined} />);
    const live = () =>
      [...m.container.walk()].filter(
        (el) => el.getAttribute('aria-live') !== null || el.getAttribute('role') === 'status',
      );
    const before = live();
    expect(before.length).toBeGreaterThan(0);
    const option = m
      .buttons()
      .find((b) => (b.getAttribute('class') ?? '').startsWith('ru-q__option'));
    if (option === undefined) throw new Error('no option');
    await m.fire(option);
    expect(before.some((el) => /Not quite|Right/.test(el.textContent))).toBe(true);
    await m.unmount();
  });

  it('a question asked with autoFocus moves focus to its prompt', async () => {
    if (legal === undefined) throw new Error('no item');
    const { FakeElement } = await import('./helpers/fakeDom');
    const focus = vi.spyOn(FakeElement.prototype, 'focus');
    const m = await mount(
      <QuestionCard
        item={legal}
        keyboard
        autoFocus
        headingLevel={2}
        onAnswered={() => undefined}
      />,
    );
    const focused = focus.mock.contexts as FakeElement[];
    expect(
      focused.some((el) => el.localName === 'h2' && el.getAttribute('tabindex') === '-1'),
    ).toBe(true);
    focus.mockRestore();
    await m.unmount();
  });
});

describe('"Can I…?" with no match', () => {
  beforeAll(() => {
    dom = installFakeDom();
  });
  afterAll(() => {
    dom?.uninstall();
    dom = null;
  });

  it('says so in a live region that was already there', async () => {
    const { RulesHub } = await import('../src/app/screens/rules/RulesHub');
    const { foldOffmat } = await import('../src/shared/offmatWeek');
    const m = await mount(
      <MemoryRouter>
        <RulesHub
          data={{
            answers: new Map(),
            offmat: foldOffmat([]),
            profile: { belt: 'blue', born: 1993, masters: false },
          }}
          year={2026}
          next={null}
          attire="gi"
          onAttire={() => undefined}
          onEditDivision={() => undefined}
          onNavigate={() => undefined}
        />
      </MemoryRouter>,
    );
    const input = [...m.container.walk()].find(
      (el) => el.localName === 'input' && reactProps(el)['type'] === 'search',
    );
    if (input === undefined) throw new Error('no search input');
    const live = () =>
      [...m.container.walk()].filter((el) => el.getAttribute('aria-live') !== null);
    const regions = live();
    expect(regions.length).toBeGreaterThan(0);
    const onChange = reactProps(input)['onChange'];
    if (typeof onChange !== 'function') throw new Error('no onChange');
    await act(async () => {
      (onChange as (e: unknown) => void)({ target: { value: 'zzz' } });
      await Promise.resolve();
    });
    expect(regions.some((el) => el.textContent.includes('No technique by that name'))).toBe(true);
    await m.unmount();
  });
});
