/**
 * The pieces that came with filing and finding (SPEC §8, the UX redesign of
 * 2026-12, step 4), each pinned once here: the screens only say which one they
 * use (tests/f7-*, f8-*, f4-settings-screen).
 *
 * - forms: `SwitchRow`, `TextLine`, `SelectField`'s error, `Field`'s hint;
 * - places and choices: `LinkCard`, `InlineSelect`;
 * - long texts: `Clip`, `HowItWorks`;
 * - a connection that is missing: `OfflineNote`;
 * - what stands at the bottom: `Dock` lifts the notices over itself, the tab
 *   bar steps aside while the keyboard is up (`useWritingMode`);
 * - the keys of a list of results (`search/resultKeys.ts`);
 * - a wide sheet, and a page head that never cuts a title in a word.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Activity, act, type KeyboardEvent, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onFieldKey, onResultKey } from '../src/app/search/resultKeys';
import { SESSION_ATTR } from '../src/app/ui/hooks/useSessionMode';
import {
  heightBehindKeyboard,
  KEYBOARD_PX,
  useWritingMode,
  type PageBox,
} from '../src/app/ui/hooks/useWritingMode';
import { Inbox } from '../src/app/ui/icons';
import { Chip } from '../src/app/ui/kit/Chip';
import { Clip, CLIP_CHARS, CLIP_LINES, isLongText } from '../src/app/ui/kit/Clip';
import { Dock } from '../src/app/ui/kit/Dock';
import { HOW_IT_WORKS, HowItWorks } from '../src/app/ui/kit/HowItWorks';
import { InlineSelect } from '../src/app/ui/kit/InlineSelect';
import { LinkCard, LinkCards } from '../src/app/ui/kit/LinkCard';
import { NEEDS_CONNECTION, OfflineNote } from '../src/app/ui/kit/OfflineNote';
import { SelectField } from '../src/app/ui/kit/SelectField';
import { Sheet } from '../src/app/ui/kit/Sheet';
import { SwitchRow } from '../src/app/ui/kit/SwitchRow';
import { oneLine, TextLine } from '../src/app/ui/kit/TextLine';
import { liftToasts, ToastHost } from '../src/app/ui/kit/Toast';
import {
  FakeElement,
  fireListeners,
  installFakeDom,
  reactProps,
  recordListeners,
  type RecordedListener,
} from './helpers/fakeDom';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOKENS_CSS = readFileSync(join(ROOT, 'src/app/ui/tokens.css'), 'utf8');
const noop = (): void => undefined;
const text = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const at = TOKENS_CSS.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  return TOKENS_CSS.slice(at, TOKENS_CSS.indexOf('}', at));
}

interface Live {
  container: FakeElement;
  root: FakeElement;
  listeners: RecordedListener[];
  rerender: (element: ReactElement) => Promise<void>;
  done: () => Promise<void>;
}

/** Mounts one element in the fake DOM; what listens to the window is recorded. */
async function mount(element: ReactElement, page?: PageBox): Promise<Live> {
  const dom = installFakeDom();
  if (page !== undefined) {
    Object.assign(globalThis.window, { innerWidth: page.width, innerHeight: page.height });
  }
  const listeners = recordListeners(globalThis.window);
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  dom.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  await act(async () => root.render(element));
  return {
    container,
    root: dom.document.documentElement,
    listeners,
    rerender: async (next) => {
      await act(async () => root.render(next));
    },
    done: async () => {
      await act(async () => root.unmount());
      dom.uninstall();
    },
  };
}

const find = (live: Live, localName: string): FakeElement => {
  const el = [...live.container.walk()].find((e) => e.localName === localName);
  if (el === undefined) throw new Error(`no <${localName}>`);
  return el;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ─── Forms ───────────────────────────────────────────────────────────────────

describe('SwitchRow: on or off, with what it does', () => {
  it('the row is the switch’s label; its hint is read after the name and the state', () => {
    const html = renderToStaticMarkup(
      <SwitchRow label="Haptics" hint="Short vibrations" on onChange={noop} />,
    );
    expect(html).toMatch(/^<label class="k-row k-row--switch">/);
    const id = /<span id="([^"]+)" class="k-row__secondary">Short vibrations<\/span>/.exec(
      html,
    )?.[1];
    expect(id).toBeDefined();
    expect(html).toContain(
      `role="switch" aria-checked="true" aria-label="Haptics" aria-describedby="${id ?? ''}"`,
    );
  });

  it('no hint: nothing pointed at; disabled: the switch says so', () => {
    const html = renderToStaticMarkup(
      <SwitchRow label="Haptics" on={false} onChange={noop} disabled />,
    );
    expect(html).not.toContain('aria-describedby');
    expect(html).not.toContain('k-row__secondary');
    expect(html).toContain('disabled=""');
  });

  it('LIVE: a tap asks for the other state', async () => {
    const asked: boolean[] = [];
    const live = await mount(<SwitchRow label="AI" on onChange={(on) => asked.push(on)} />);
    act(() => (reactProps(find(live, 'button')).onClick as () => void)());
    expect(asked).toEqual([false]);
    await live.done();
  });

  it('what it does is a sentence: it wraps, it is never cut', () => {
    const at = TOKENS_CSS.indexOf('.k-row--switch .k-row__primary,');
    expect(TOKENS_CSS.slice(at, TOKENS_CSS.indexOf('}', at))).toContain('white-space: normal;');
  });
});

describe('TextLine: one line of text that shows all of itself', () => {
  it('oneLine: a pasted paragraph becomes one line, its spaces single at the breaks', () => {
    expect(oneLine('When he posts\n  his hand')).toBe('When he posts his hand');
    expect(oneLine('a\r\nb\n\n\nc')).toBe('a b c');
    expect(oneLine('no break,  two spaces kept')).toBe('no break,  two spaces kept');
  });

  it('LIVE: what it gives back has no line break; Enter puts the keyboard away', async () => {
    const given: string[] = [];
    const blur = vi.spyOn(FakeElement.prototype, 'blur');
    const live = await mount(<TextLine id="cue" value="" onChange={(v) => given.push(v)} />);
    const box = find(live, 'textarea');
    const props = reactProps(box);
    (props.onChange as (event: unknown) => void)({ target: { value: 'hips\nheavy' } });
    expect(given).toEqual(['hips heavy']);

    const key = (name: string, isComposing = false) => {
      const event = {
        key: name,
        nativeEvent: { isComposing },
        prevented: false,
        currentTarget: box,
        preventDefault() {
          this.prevented = true;
        },
      };
      (props.onKeyDown as (e: typeof event) => void)(event);
      return event.prevented;
    };
    expect(key('a')).toBe(false);
    expect(key('Enter', true)).toBe(false); // choosing a word in a composing keyboard
    expect(blur).not.toHaveBeenCalled();
    expect(key('Enter')).toBe(true);
    expect(blur).toHaveBeenCalledTimes(1);
    // On a computer it takes no line break either, and stays where you type (2026-12-29).
    Object.assign(globalThis.window, { matchMedia: () => ({ matches: true }) });
    expect(key('Enter')).toBe(true);
    expect(blur).toHaveBeenCalledTimes(1);
    await live.done();
  });

  it('the box grows with its text; without `field-sizing` two lines of it show', () => {
    expect(rule('.k-textline')).toContain('field-sizing: content;');
    expect(renderToStaticMarkup(<TextLine id="a" value="" onChange={noop} />)).toContain(
      'rows="2"',
    );
  });
});

describe('SelectField: why it cannot stay as it is', () => {
  const field = (error?: string): string =>
    renderToStaticMarkup(
      <SelectField
        id="pos"
        label="Position"
        value=""
        onChange={noop}
        options={[{ value: 'mount', label: 'Mount' }]}
        hint="Where it starts"
        error={error}
      />,
    );

  it('its error takes the hint’s place, announced, and the select is marked invalid', () => {
    const html = field('Pick the position it starts from.');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain('Pick the position it starts from.');
    expect(text(html)).not.toContain('Where it starts');
    expect(html).not.toContain('aria-describedby');
  });

  it('without one, the hint describes it', () => {
    const html = field();
    expect(html).not.toContain('aria-invalid');
    expect(html).toMatch(/<select id="pos"[^>]*aria-describedby="([^"]+)"/);
    expect(text(html)).toContain('Where it starts');
  });
});

// ─── Places and choices ──────────────────────────────────────────────────────

describe('LinkCard: the way to another place', () => {
  it('a real link: its name, then the one fact that makes you go', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <LinkCards label="Places">
          <LinkCard to="/inbox" icon={Inbox} title="Inbox" hint="2 notes to file" />
          <LinkCard to="/rules" icon={Inbox} title="Rules" />
        </LinkCards>
      </MemoryRouter>,
    );
    expect(html).toMatch(/^<nav class="k-linkcards" aria-label="Places">/);
    const links = [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
    expect(links.map((m) => [m[1], text(m[2] ?? '')])).toEqual([
      ['/inbox', 'Inbox 2 notes to file'],
      ['/rules', 'Rules'],
    ]);
    expect(links[1]?.[2]).not.toContain('k-linkcard__hint');
  });

  it('side by side while each keeps its words; one alone, or a wide one, takes the row', () => {
    expect(rule('.k-linkcards')).toContain('flex-wrap: wrap');
    expect(rule('.k-linkcard')).toContain('flex: 1 1 min(9.5rem, 100%)');
    expect(rule('.k-linkcard--wide')).toContain('flex-basis: 100%');
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <LinkCard wide to="/rules/ibjjf" icon={Inbox} title="Autumn Open" />
      </MemoryRouter>,
    );
    expect(html).toMatch(/^<a class="k-linkcard k-linkcard--wide" href="\/rules\/ibjjf"/);
  });

  it('none to show: the row is off the page, not an empty landmark', () => {
    expect(rule('.k-linkcards:empty')).toContain('display: none');
  });
});

describe('InlineSelect: a choice at the end of a heading', () => {
  const options = [
    { value: 'order', label: 'Your order' },
    { value: 'az', label: 'A–Z' },
  ] as const;

  it('a native select, named by its label, showing its value', () => {
    const html = renderToStaticMarkup(
      <InlineSelect label="Sort positions" value="az" onChange={noop} options={options} />,
    );
    expect(html).toContain('<select class="k-inselect__native" aria-label="Sort positions">');
    expect(html).toContain('<option value="az" selected="">A–Z</option>');
  });

  it('LIVE: it gives back one of its own values, and nothing for another', async () => {
    const given: string[] = [];
    const live = await mount(
      <InlineSelect label="Sort" value="order" onChange={(v) => given.push(v)} options={options} />,
    );
    const change = reactProps(find(live, 'select')).onChange as (event: unknown) => void;
    act(() => change({ target: { value: 'az' } }));
    act(() => change({ target: { value: 'nope' } }));
    expect(given).toEqual(['az']);
    await live.done();
  });
});

// ─── Long texts ──────────────────────────────────────────────────────────────

describe('Clip: the start of a long text, the rest when you ask', () => {
  it('isLongText: by its length or by its lines, blank edges left out', () => {
    expect(isLongText('a'.repeat(CLIP_CHARS))).toBe(false);
    expect(isLongText('a'.repeat(CLIP_CHARS + 1))).toBe(true);
    const lines = (n: number): string => Array.from({ length: n }, () => '- x').join('\n');
    expect(isLongText(lines(CLIP_LINES))).toBe(false);
    expect(isLongText(lines(CLIP_LINES + 1))).toBe(true);
    expect(isLongText(`\n\n\n${lines(CLIP_LINES)}\n\n\n`)).toBe(false);
  });

  it('a text shown whole has no button and no wrapper', () => {
    expect(
      renderToStaticMarkup(
        <Clip long={false} more="Show all">
          <p>short</p>
        </Clip>,
      ),
    ).toBe('<p>short</p>');
  });

  it('LIVE: all of it is in the page from the start; the button hands the focus over and goes', async () => {
    const focused: (string | null)[] = [];
    vi.spyOn(FakeElement.prototype, 'focus').mockImplementation(function (this: FakeElement) {
      focused.push(this.getAttribute('class'));
    });
    const live = await mount(
      <Clip long more="Show all notes">
        <p>the whole text</p>
      </Clip>,
    );
    expect(live.container.textContent).toContain('the whole text');
    act(() => (reactProps(find(live, 'button')).onClick as () => void)());
    expect(focused).toEqual(['k-clip__body']);
    expect([...live.container.walk()].some((e) => e.localName === 'button')).toBe(false);
    expect(live.container.byClass('k-clip--open')).not.toBeNull();
    await live.done();
  });

  it('what is cut cannot be scrolled into view (`clip`, not `hidden`)', () => {
    expect(rule('.k-clip__body')).toContain('overflow: clip;');
  });
});

describe('HowItWorks: more, for whoever wants to know', () => {
  it('LIVE: folded; opened, a sentence a line', async () => {
    const live = await mount(<HowItWorks lines={['First.', 'Second.']} />);
    expect(live.container.textContent).toBe(HOW_IT_WORKS);
    act(() => (reactProps(find(live, 'button')).onClick as () => void)());
    const lines = [...live.container.walk()].filter((e) => e.localName === 'li');
    expect(lines.map((line) => line.textContent)).toEqual(['First.', 'Second.']);
    await live.done();
  });
});

// ─── No connection ───────────────────────────────────────────────────────────

describe('OfflineNote: why a button is off', () => {
  it('the same words wherever one is, then what still works; said when it comes up', () => {
    expect(NEEDS_CONNECTION).toBe('Needs a connection.');
    const html = renderToStaticMarkup(<OfflineNote id="why">You can still write.</OfflineNote>);
    expect(html).toMatch(/^<p class="k-offline" role="status" id="why">/);
    expect(text(html)).toBe('Needs a connection. You can still write.');
    expect(text(renderToStaticMarkup(<OfflineNote />))).toBe('Needs a connection.');
  });
});

// ─── The bottom of the screen ────────────────────────────────────────────────

describe('Dock: a notice comes in above it, never over the next tap', () => {
  it('LIVE: the notices stand on its height, follow it, and come down with it', async () => {
    let report = noop;
    let watching = 0;
    class FakeResizeObserver {
      constructor(callback: () => void) {
        report = callback;
      }
      observe(): void {
        watching += 1;
      }
      disconnect(): void {
        watching -= 1;
      }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    let height = 72;
    Object.defineProperty(FakeElement.prototype, 'offsetHeight', {
      configurable: true,
      get: () => height,
    });
    const screen = (docked: boolean): ReactElement => (
      <MemoryRouter>
        <ToastHost />
        {docked && <Dock>Save</Dock>}
      </MemoryRouter>
    );
    const live = await mount(screen(true));
    const lift = (): string | undefined =>
      live.container.byClass('k-toasts')?.style.getPropertyValue('--toast-lift');
    try {
      expect(watching).toBe(1);
      act(report);
      expect(lift()).toBe('72px');
      height = 140; // a line came in over the buttons
      act(report);
      expect(lift()).toBe('140px');
      await live.rerender(screen(false));
      expect(watching).toBe(0);
      expect(lift()).toBe('0px');
    } finally {
      await live.done();
      Reflect.deleteProperty(FakeElement.prototype, 'offsetHeight');
      liftToasts(0);
    }
  });

  it('LIVE: the focus is never under it: the page keeps its height clear (review 2026-12-17, E3)', async () => {
    const reports: (() => void)[] = [];
    class FakeResizeObserver {
      constructor(callback: () => void) {
        reports.push(callback);
      }
      observe(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const heights = new Map<string, number>([
      ['a', 72],
      ['b', 160],
    ]);
    Object.defineProperty(FakeElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: FakeElement) {
        return heights.get(this.getAttribute('class')?.includes('b') === true ? 'b' : 'a') ?? 0;
      },
    });
    const screen = (docks: readonly ('a' | 'b')[]): ReactElement => (
      <MemoryRouter>
        {docks.map((d) => (
          <Dock key={d} className={d === 'b' ? 'b' : undefined}>
            Save
          </Dock>
        ))}
      </MemoryRouter>
    );
    const live = await mount(screen(['a']));
    const padding = (): string => live.root.style.getPropertyValue('scroll-padding-bottom');
    try {
      act(() => reports.forEach((report) => report()));
      expect(padding()).toBe('calc(var(--bar-h) + 72px + var(--sp-2))');
      // Two at once (a screen coming as another goes): the taller one.
      await live.rerender(screen(['a', 'b']));
      act(() => reports.forEach((report) => report()));
      expect(padding()).toBe('calc(var(--bar-h) + 160px + var(--sp-2))');
      await live.rerender(screen(['a']));
      expect(padding()).toBe('calc(var(--bar-h) + 72px + var(--sp-2))');
      // None: the page's own rule again (tokens.css).
      await live.rerender(screen([]));
      expect(padding()).toBe('');
    } finally {
      await live.done();
      Reflect.deleteProperty(FakeElement.prototype, 'offsetHeight');
      liftToasts(0);
    }
  });
});

describe('writing mode: the tab bar gives its row to the text while the keyboard is up', () => {
  const PHONE: PageBox = { width: 412, height: 915 };
  const UP: PageBox = { width: 412, height: 560 };

  it('a drop with a field in hand is the keyboard; the page whole again, it is gone', () => {
    expect(heightBehindKeyboard(null, PHONE, UP, true)).toBe(915);
    // Its row of suggestions comes and goes: still up.
    expect(heightBehindKeyboard(915, UP, { width: 412, height: 520 }, true)).toBe(915);
    expect(heightBehindKeyboard(915, UP, PHONE, true)).toBeNull();
    // Android's Back closes it without moving the focus, with the address bar out.
    expect(heightBehindKeyboard(915, UP, { width: 412, height: 915 - 56 }, true)).toBeNull();
  });

  it('never an address bar, a small window, nor a turned phone', () => {
    expect(heightBehindKeyboard(null, PHONE, { width: 412, height: 915 - 56 }, true)).toBeNull();
    expect(
      heightBehindKeyboard(null, PHONE, { width: 412, height: 915 - KEYBOARD_PX }, true),
    ).toBeNull();
    expect(heightBehindKeyboard(null, PHONE, UP, false)).toBeNull();
    expect(heightBehindKeyboard(915, UP, { width: 915, height: 412 }, true)).toBeNull();
  });

  it('LIVE: it holds the session for as long as the keyboard is up, whatever the focus does', async () => {
    function Writes() {
      useWritingMode();
      return <textarea />;
    }
    const live = await mount(<Writes />, PHONE);
    const resize = (page: PageBox): void => {
      Object.assign(globalThis.window, { innerWidth: page.width, innerHeight: page.height });
      act(() => fireListeners(live.listeners, 'resize'));
    };
    const held = (): boolean => live.root.getAttribute(SESSION_ATTR) === '';
    const doc = globalThis.document as unknown as { activeElement: FakeElement | null };

    resize(UP); // nothing in hand: a short window is only short
    expect(held()).toBe(false);
    resize(PHONE);
    doc.activeElement = find(live, 'textarea');
    resize(UP);
    expect(held()).toBe(true);
    // A finger on Save takes the focus first: the bar may not come back under it.
    doc.activeElement = null;
    expect(held()).toBe(true);
    resize(PHONE);
    expect(held()).toBe(false);

    doc.activeElement = find(live, 'textarea');
    resize(UP);
    await live.done();
    expect(live.root.getAttribute(SESSION_ATTR)).toBeNull();
    expect(live.listeners.filter((l) => l.type === 'resize')).toEqual([]);
  });

  it('LIVE: hidden with the keyboard up (a sign-in over the app), it comes back with it down (review 2026-12-17, C2)', async () => {
    function Writes() {
      useWritingMode();
      return <textarea />;
    }
    const at = (mode: 'visible' | 'hidden') => (
      <Activity mode={mode}>
        <Writes />
      </Activity>
    );
    const live = await mount(at('visible'), PHONE);
    const resize = (page: PageBox): void => {
      Object.assign(globalThis.window, { innerWidth: page.width, innerHeight: page.height });
      act(() => fireListeners(live.listeners, 'resize'));
    };
    const held = (): boolean => live.root.getAttribute(SESSION_ATTR) === '';
    const doc = globalThis.document as unknown as { activeElement: FakeElement | null };
    doc.activeElement = find(live, 'textarea');
    resize(UP);
    expect(held()).toBe(true);
    // A 401: the shell hides the screen; the keyboard goes down on the sign-in screen.
    await live.rerender(at('hidden'));
    expect(held()).toBe(false);
    doc.activeElement = null;
    Object.assign(globalThis.window, { innerWidth: PHONE.width, innerHeight: PHONE.height });
    // Unlocked: the screen is back, the keyboard down. No session.
    await live.rerender(at('visible'));
    expect(held()).toBe(false);
    // And the keyboard still counts afterwards.
    doc.activeElement = find(live, 'textarea');
    resize(UP);
    expect(held()).toBe(true);
    await live.done();
  });

  it('LIVE: with a mouse there is no such keyboard', async () => {
    const dom = installFakeDom();
    Object.assign(globalThis.window, {
      innerWidth: 1200,
      innerHeight: 900,
      matchMedia: () => ({ matches: true, addEventListener: noop, removeEventListener: noop }),
    });
    const listeners = recordListeners(globalThis.window);
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(dom.document.createElement('div') as unknown as Element);
    function Writes() {
      useWritingMode();
      return null;
    }
    await act(async () => root.render(<Writes />));
    expect(listeners.filter((l) => l.type === 'resize')).toEqual([]);
    await act(async () => root.unmount());
    dom.uninstall();
  });
});

// ─── The keys of a list of results ───────────────────────────────────────────

describe('resultKeys: the same keys in the search and in the Library', () => {
  function board(names: readonly string[], fine: boolean) {
    const focused: string[] = [];
    const clicked: string[] = [];
    const field = {
      current: {
        focus: () => focused.push('field'),
        blur: () => focused.push('(blur)'),
      } as unknown as HTMLInputElement,
    };
    const buttons = names.map((name) => ({
      focus: () => focused.push(name),
      click: () => clicked.push(name),
    }));
    const results = {
      current: { querySelectorAll: () => buttons } as unknown as HTMLElement,
    };
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: fine, addEventListener: noop, removeEventListener: noop }),
    });
    const active = (name: string | null): void => {
      vi.stubGlobal('document', { activeElement: buttons[names.indexOf(name ?? '')] ?? null });
    };
    const key = (name: string, more: object = {}) => {
      let prevented = false;
      const event = {
        key: name,
        nativeEvent: { isComposing: false },
        preventDefault: () => {
          prevented = true;
        },
        ...more,
      };
      return { event, prevented: () => prevented };
    };
    return { field, results, focused, clicked, active, key };
  }
  type FieldEvent = KeyboardEvent<HTMLInputElement>;
  type RowEvent = KeyboardEvent<HTMLElement>;

  it('in the field: ↓ goes to the first result, Enter opens it; on a phone Enter puts the keyboard away', () => {
    const desk = board(['a', 'b'], true);
    onFieldKey(desk.key('ArrowDown').event as unknown as FieldEvent, desk.field, desk.results);
    expect(desk.focused).toEqual(['a']);
    onFieldKey(desk.key('Enter').event as unknown as FieldEvent, desk.field, desk.results);
    expect(desk.clicked).toEqual(['a']);
    // A letter, and a key of a composing keyboard, are the field's own.
    const letter = desk.key('x');
    onFieldKey(letter.event as unknown as FieldEvent, desk.field, desk.results);
    const composing = desk.key('Enter', { nativeEvent: { isComposing: true } });
    onFieldKey(composing.event as unknown as FieldEvent, desk.field, desk.results);
    expect([letter.prevented(), composing.prevented()]).toEqual([false, false]);
    expect(desk.clicked).toEqual(['a']);

    const phone = board(['a'], false);
    onFieldKey(phone.key('Enter').event as unknown as FieldEvent, phone.field, phone.results);
    expect(phone.clicked).toEqual([]);
    expect(phone.focused).toEqual(['(blur)']);
  });

  it('on a result: ↑ ↓ walk the list, ↑ from the first goes back to the field, a letter goes on in it', () => {
    const b = board(['a', 'b'], true);
    b.active('a');
    onResultKey(b.key('ArrowDown').event as unknown as RowEvent, b.field, b.results);
    b.active('b');
    onResultKey(b.key('ArrowDown').event as unknown as RowEvent, b.field, b.results); // the end
    onResultKey(b.key('ArrowUp').event as unknown as RowEvent, b.field, b.results);
    b.active('a');
    onResultKey(b.key('ArrowUp').event as unknown as RowEvent, b.field, b.results);
    expect(b.focused).toEqual(['b', 'a', 'field']);
    const letter = b.key('k');
    onResultKey(letter.event as unknown as RowEvent, b.field, b.results);
    expect(b.focused.at(-1)).toBe('field');
    expect(letter.prevented()).toBe(false); // the letter itself still writes
    // A shortcut and a Space (it presses the row) are not letters to type.
    const before = b.focused.length;
    onResultKey(b.key('c', { ctrlKey: true }).event as unknown as RowEvent, b.field, b.results);
    onResultKey(b.key(' ').event as unknown as RowEvent, b.field, b.results);
    expect(b.focused).toHaveLength(before);
  });
});

// ─── Wide sheets, page heads ─────────────────────────────────────────────────

describe('a sheet with two columns, a head with a long title', () => {
  it('Sheet wide: room for a form beside its preview; every other sheet keeps its width', () => {
    const sheet = (wide: boolean): string =>
      renderToStaticMarkup(
        <Sheet open modal={false} onClose={noop} title="Edit technique" wide={wide}>
          x
        </Sheet>,
      );
    expect(sheet(true)).toContain('k-sheet--wide');
    expect(sheet(false)).not.toContain('k-sheet--wide');
    expect(rule('.k-sheet--wide')).toMatch(/max-width: \d+px;/);
  });

  it('the page head: the actions take a line of their own before a title is cut in a word', () => {
    expect(rule('.k-pagehead')).toContain('flex-wrap: wrap;');
    expect(rule('.k-pagehead__body')).toContain('flex: 1 1 min-content;');
    expect(rule('.k-pagehead__title')).not.toContain('ellipsis');
  });
});

describe('Chip with `removes`: a filter that is on', () => {
  it('says what a tap takes off, and is no toggle: it goes away when tapped', () => {
    const html = renderToStaticMarkup(
      <Chip removes="Clear the filter: Half Guard" onClick={() => {}}>
        Half Guard
      </Chip>,
    );
    expect(html).toContain('aria-label="Clear the filter: Half Guard"');
    expect(html).not.toContain('aria-pressed');
    expect(html).toContain('lucide-x');
    const plain = renderToStaticMarkup(
      <Chip selected onClick={() => {}}>
        Sweeps
      </Chip>,
    );
    expect(plain).toContain('aria-pressed="true"');
    expect(plain).not.toContain('lucide-x');
  });
});

describe('PageHeader, the small line over a page whose content has the heading', () => {
  it('wraps: a position with a long name is read whole', () => {
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../src/app/ui/tokens.css'),
      'utf8',
    );
    const rule = /\.k-pagehead__crumb \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('overflow-wrap: anywhere;');
    expect(rule).not.toMatch(/nowrap|ellipsis/);
  });
});
