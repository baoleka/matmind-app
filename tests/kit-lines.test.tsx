/**
 * The kit of "Lines & Stations" (SPEC §8, the UX redesign of 2026-12): one
 * component per idea, so each is pinned once here and the screens only say
 * which one they use.
 *
 * - how well a card is known: `masteryLevel` / `masteryMark` / `sortMarks`,
 *   drawn by `MasteryMarks`;
 * - how far you are: `ProgressTrack`; how much of something there is: `Meter`;
 * - a trigger and a cue in words and drawn: shared/trigger.ts, `Situation`,
 *   `Cue`;
 * - what a thing is: `categoryLabel`, `positionKindLabel`, `PositionAvatar`;
 * - a session: `SessionBar`, `Dock`, session mode (`holdSession`);
 * - the rest: `SheetHeader`, `ActionBar`, `IconButton`, `TextLink`,
 *   `Callout`, `Disclosure`, `Plate`, `TitledCard`, a sheet whose body brings
 *   its own head.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, useState, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HAPTIC_PATTERNS } from '../src/app/pwa/haptics';
import { drillRunning, sessionHere, type DrillSession } from '../src/app/screens/rules/DrillPage';
import { sessionLabel } from '../src/app/screens/review/reviewLogic';
import { categoryLabel, positionKindLabel } from '../src/app/ui/category';
import { holdSession, SESSION_ATTR } from '../src/app/ui/hooks/useSessionMode';
import { Pencil, Play, X } from '../src/app/ui/icons';
import { ActionBar } from '../src/app/ui/kit/ActionBar';
import { Callout } from '../src/app/ui/kit/Callout';
import { Cue } from '../src/app/ui/kit/Cue';
import { Disclosure } from '../src/app/ui/kit/Disclosure';
import { Dock } from '../src/app/ui/kit/Dock';
import { IconButton } from '../src/app/ui/kit/IconButton';
import { MARKS_MAX, MasteryMarks, marksName, thinMarks } from '../src/app/ui/kit/MasteryMarks';
import { Meter } from '../src/app/ui/kit/Meter';
import { Plate } from '../src/app/ui/kit/Plate';
import { PositionAvatar } from '../src/app/ui/kit/PositionAvatar';
import { ProgressTrack, TRACK_MAX_STOPS } from '../src/app/ui/kit/ProgressTrack';
import { SessionBar } from '../src/app/ui/kit/SessionBar';
import { Sheet } from '../src/app/ui/kit/Sheet';
import { SheetHeader } from '../src/app/ui/kit/SheetHeader';
import { Situation } from '../src/app/ui/kit/Situation';
import { TextLink } from '../src/app/ui/kit/TextLink';
import { TitledCard } from '../src/app/ui/kit/TitledCard';
import {
  masteryLevel,
  masteryMark,
  sortMarks,
  srsStatus,
  type MasteryMark,
} from '../src/shared/srs';
import { bareTrigger, midSentence, whenLine } from '../src/shared/trigger';
import type { SrsStateRow } from '../src/shared/types';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOKENS_CSS = readFileSync(join(ROOT, 'src/app/ui/tokens.css'), 'utf8');
const noop = (): void => undefined;
const text = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Mounts one element in the fake DOM; `find` reads the live tree. */
async function mount(element: ReactElement): Promise<{
  all: () => FakeElement[];
  byClass: (name: string) => FakeElement | undefined;
  click: (el: FakeElement | undefined) => void;
  root: FakeElement;
  done: () => Promise<void>;
}> {
  const dom = installFakeDom();
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => root.render(element));
  const all = (): FakeElement[] => [...container.walk()];
  return {
    all,
    byClass: (name) =>
      all().find((el) => (el.getAttribute('class') ?? '').split(' ').includes(name)),
    click: (el) => {
      if (el === undefined) throw new Error('nothing to click');
      act(() => (reactProps(el).onClick as () => void)());
    },
    root: dom.document.documentElement,
    done: async () => {
      await act(async () => root.unmount());
      dom.uninstall();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// ─── How well a card is known ────────────────────────────────────────────────

describe('masteryLevel / masteryMark: the level is the fill, due is the colour', () => {
  const NOW = '2026-12-16T10:00:00.000Z';
  const state = (
    interval_days: number,
    repetitions = 3,
    next_review = '2026-12-20T10:00:00.000Z',
  ): Pick<SrsStateRow, 'repetitions' | 'interval_days' | 'next_review'> => ({
    interval_days,
    repetitions,
    next_review,
  });

  it('new 0 · learning 1 · reviewing 2 (7 days up) · mastered 3 (more than 21)', () => {
    expect(masteryLevel(undefined)).toBe(0);
    expect(masteryLevel(state(40, 0))).toBe(0); // never recalled: whatever the interval says
    expect([1, 6].map((days) => masteryLevel(state(days)))).toEqual([1, 1]);
    expect([7, 21].map((days) => masteryLevel(state(days)))).toEqual([2, 2]);
    expect([22, 400].map((days) => masteryLevel(state(days)))).toEqual([3, 3]);
  });

  it('agrees with srsStatus for every card that is not due', () => {
    const named = { new: 0, learning: 1, reviewing: 2, mastered: 3, due: null } as const;
    for (const reps of [0, 1, 5]) {
      for (const days of [0, 1, 6, 7, 21, 22, 60]) {
        const card = state(days, reps);
        expect(named[srsStatus(card, NOW)], `${reps} reps, ${days} d`).toBe(masteryLevel(card));
      }
    }
  });

  it('a due card keeps its level: "due" says what it needs, not how well it is known', () => {
    const late = state(40, 5, '2026-12-01T10:00:00.000Z');
    expect(srsStatus(late, NOW)).toBe('due');
    expect(masteryMark(late, NOW)).toEqual({ level: 3, due: true });
    expect(masteryMark(undefined, NOW)).toEqual({ level: 0, due: false });
  });

  it('sortMarks: best known first, the due ones last, and the input is left alone', () => {
    const marks: MasteryMark[] = [
      { level: 0, due: false },
      { level: 3, due: true },
      { level: 1, due: true },
      { level: 3, due: false },
    ];
    const before = structuredClone(marks);
    expect(sortMarks(marks)).toEqual([
      { level: 3, due: false },
      { level: 0, due: false },
      { level: 3, due: true },
      { level: 1, due: true },
    ]);
    expect(marks).toEqual(before);
  });
});

describe('MasteryMarks: a position’s cards on one short line', () => {
  const mark = (level: MasteryMark['level'], due = false): MasteryMark => ({ level, due });

  it('one stop per card, its level as data, due marked; the line is named in words', () => {
    const html = renderToStaticMarkup(<MasteryMarks marks={[mark(3), mark(1), mark(2, true)]} />);
    expect(html).toBe(
      '<span class="k-marks" role="img" aria-label="1 of 3 mastered, 1 due">' +
        '<i class="k-stop" data-level="3"></i><i class="k-stop" data-level="1"></i>' +
        '<i class="k-stop is-due" data-level="2"></i></span>',
    );
    expect(marksName([mark(3), mark(3)])).toBe('2 of 2 mastered');
  });

  it('draws nothing for a position with no card', () => {
    expect(renderToStaticMarkup(<MasteryMarks marks={[]} />)).toBe('');
  });

  it('more than the line holds: the same picture with fewer stops, every due one in it', () => {
    const marks = sortMarks([
      ...Array.from({ length: MARKS_MAX + 3 }, () => mark(2)),
      mark(1, true),
      mark(0, true),
    ]);
    const html = renderToStaticMarkup(<MasteryMarks marks={marks} size="md" />);
    expect(html).toContain('class="k-marks k-marks--md"');
    expect(html.match(/<i /g)).toHaveLength(MARKS_MAX);
    expect(html.match(/is-due/g)).toHaveLength(2);
    // The name counts them all, not only the ones drawn.
    expect(html).toContain(`aria-label="0 of ${MARKS_MAX + 5} mastered, 2 due"`);
  });

  it('thinMarks: the levels keep their shares; with too many due, one other is still drawn', () => {
    const levels = (marks: readonly MasteryMark[]): string =>
      marks.map((one) => (one.due ? `${one.level}!` : one.level)).join(' ');
    const of = (n: number, level: MasteryMark['level'], due = false): MasteryMark[] =>
      Array.from({ length: n }, () => mark(level, due));
    const half = [...of(10, 3), ...of(10, 0)];
    expect(levels(thinMarks(half, 4))).toBe('3 3 0 0');
    expect(levels(thinMarks(half, 20))).toBe(levels(half));
    expect(levels(thinMarks([...of(2, 3), ...of(30, 1, true)], 4))).toBe('3 1! 1! 1!');
    expect(levels(thinMarks(of(30, 1, true), 3))).toBe('1! 1! 1!');
    // A line of one still shows something.
    expect(levels(thinMarks(of(5, 2), 1))).toBe('2');
  });
});

// ─── How far you are ─────────────────────────────────────────────────────────

describe('ProgressTrack: a line, one stop per step, "you are here"', () => {
  const track = (done: number, total: number): string =>
    renderToStaticMarkup(<ProgressTrack done={done} total={total} label="Cards of the week" />);

  it('is a progressbar that says the count in words', () => {
    expect(track(2, 4)).toBe(
      '<div class="k-track" role="progressbar" aria-label="Cards of the week" aria-valuemin="0" ' +
        'aria-valuemax="4" aria-valuenow="2" aria-valuetext="2 of 4" style="--n:4;--d:2">' +
        '<i class="k-track__stop is-done"></i><i class="k-track__stop is-done"></i>' +
        '<i class="k-track__stop is-here"></i><i class="k-track__stop"></i></div>',
    );
  });

  it('finished: every stop done, no "you are here"; out-of-range counts are held to the line', () => {
    expect(track(4, 4)).not.toContain('is-here');
    expect(track(4, 4).match(/is-done/g)).toHaveLength(4);
    expect(track(9, 4)).toBe(track(4, 4));
    expect(track(-1, 4)).toBe(track(0, 4));
    expect(track(0, 0)).toBe('');
  });

  it('too many stops to tell apart: the line and the place only, at the true fraction', () => {
    expect(track(1, TRACK_MAX_STOPS).match(/<i /g)).toHaveLength(TRACK_MAX_STOPS);
    const long = track(9, TRACK_MAX_STOPS + 1);
    expect(long).toContain('class="k-track k-track--plain"');
    expect(long.match(/<i /g)).toHaveLength(1);
    expect(long).toContain(`--n:${TRACK_MAX_STOPS + 1};--d:9`);
    expect(track(60, 60)).not.toContain('<i ');
  });
});

// ─── A trigger and a cue ─────────────────────────────────────────────────────

describe('trigger words: said once, as one sentence (shared/trigger.ts)', () => {
  it.each([
    ['Opponent posts a hand', 'Opponent posts a hand'],
    ['When he posts', 'he posts'],
    ['  when: They stand  ', 'They stand'],
    ['If they turn in', 'they turn in'],
    ['Whenever he leans', 'Whenever he leans'], // another word
    ['When', 'When'], // nothing else is left: as typed
  ])('bareTrigger(%j) → %j', (typed, bare) => {
    expect(bareTrigger(typed)).toBe(bare);
  });

  it.each([
    ['Opponent reaches', 'opponent reaches'],
    ['A collar grip is set', 'a collar grip is set'],
    ['DLR hook is in', 'DLR hook is in'],
    ['X-guard is broken', 'X-guard is broken'],
    ['I lose the underhook', 'I lose the underhook'],
    ['McGregor grip', 'McGregor grip'],
    ['Élan is lost', 'élan is lost'],
    ['A', 'A'],
    ['', ''],
  ])('midSentence(%j) → %j', (words, inside) => {
    expect(midSentence(words)).toBe(inside);
  });

  it('whenLine never says "When" twice', () => {
    expect(whenLine('Opponent posts a hand')).toBe('When opponent posts a hand');
    expect(whenLine('When he posts')).toBe('When he posts');
    expect(whenLine('SLX is lost')).toBe('When SLX is lost');
  });
});

describe('Situation and Cue: one shape each, on one grid', () => {
  it('the amber tag, then the situation; a typed "When" is not said twice', () => {
    expect(renderToStaticMarkup(<Situation>When he posts</Situation>)).toBe(
      '<p class="k-when"><span class="k-when__tag">When</span> ' +
        '<span class="k-when__text">he posts</span></p>',
    );
    const sign = renderToStaticMarkup(
      <Situation size="sign" as="div" tag="Then" className="rv-situation">
        Opponent sits up
      </Situation>,
    );
    expect(sign).toMatch(/^<div class="k-when k-when--sign rv-situation">/);
    expect(text(sign)).toBe('Then Opponent sits up');
  });

  it('the cue: a quiet tag, then your words', () => {
    expect(renderToStaticMarkup(<Cue>Chop the heel</Cue>)).toBe(
      '<p class="k-cue"><span class="k-cue__tag">Cue</span> ' +
        '<span class="k-cue__text">Chop the heel</span></p>',
    );
  });

  it('they line up: one rule sets both grids, and amber is the trigger’s alone', () => {
    expect(TOKENS_CSS).toMatch(/\.k-when,\n\.k-cue \{[^}]*grid-template-columns: 3\.125rem/);
    const tag = /\n\n\.k-cue__tag \{([^}]*)\}/.exec(TOKENS_CSS)?.[1] ?? '';
    expect(tag).toContain('color: var(--text-2);');
    expect(tag).not.toContain('--warning');
  });
});

// ─── What a thing is ─────────────────────────────────────────────────────────

describe('what a thing is, in words and as a sign', () => {
  it('categoryLabel: the data is lower-case, the word is not', () => {
    expect(['sweep', 'reference', 'takedown'].map(categoryLabel)).toEqual([
      'Sweep',
      'Reference',
      'Takedown',
    ]);
  });

  it('positionKindLabel: its kind, the book of a thematic one, "Position" when it says none', () => {
    expect(positionKindLabel({ kind: 'position', type: 'guard' })).toBe('Guard');
    expect(positionKindLabel({ kind: 'position', type: 'bottom' })).toBe('Bottom position');
    expect(positionKindLabel({ kind: 'position', type: null })).toBe('Position');
    expect(positionKindLabel({ kind: 'position', type: 'reference' })).toBe('Position');
    expect(positionKindLabel({ kind: 'position', type: 'toString' })).toBe('Position');
    expect(positionKindLabel({ kind: 'thematic', type: 'guard' })).toBe('Thematic notes');
  });

  it('PositionAvatar draws the same three cases: its glyph, the book, a plain circle', () => {
    const sign = (position: { kind: 'position' | 'thematic'; type: string | null }): string =>
      renderToStaticMarkup(<PositionAvatar position={position} size={28} />);
    expect(sign({ kind: 'position', type: 'guard' })).toContain('lucide-shield');
    expect(sign({ kind: 'thematic', type: 'guard' })).toContain('lucide-book-open');
    expect(sign({ kind: 'position', type: null })).toContain('lucide-circle');
    for (const type of ['guard', null]) {
      expect(sign({ kind: 'position', type })).toContain('data-tone="position"');
    }
  });
});

// ─── A session ───────────────────────────────────────────────────────────────

describe('session mode: <html data-session>, ref-counted', () => {
  it('two sessions overlapping for a frame never leave it behind nor drop it early', () => {
    const attrs = new Set<string>();
    const root = {
      setAttribute: (name: string) => void attrs.add(name),
      removeAttribute: (name: string) => void attrs.delete(name),
    } as unknown as Parameters<typeof holdSession>[0];
    const first = holdSession(root);
    const second = holdSession(root);
    expect(attrs.has(SESSION_ATTR)).toBe(true);
    first();
    first(); // released once, whatever the caller does
    expect(attrs.has(SESSION_ATTR)).toBe(true);
    second();
    expect(attrs.has(SESSION_ATTR)).toBe(false);
    const third = holdSession(root);
    expect(attrs.has(SESSION_ATTR)).toBe(true);
    third();
    expect(attrs.size).toBe(0);
  });

  it('LIVE: a SessionBar holds it for as long as it is mounted', async () => {
    const view = await mount(
      <SessionBar
        title="Review"
        closeLabel="End"
        onClose={noop}
        done={0}
        total={3}
        label="Cards"
      />,
    );
    expect(view.root.getAttribute(SESSION_ATTR)).toBe('');
    await view.done();
    expect(view.root.getAttribute(SESSION_ATTR)).toBeNull();
  });

  it('on a phone it takes the bar away and gives every screen its height back; the rail stays', () => {
    const phone = /@media \(width < 840px\) \{\n {2}:root\[data-session\] \{([^}]*)\}/.exec(
      TOKENS_CSS,
    )?.[1];
    expect(phone).toContain('--tabbar-h: 0px;');
    expect(phone).toContain('--bar-h: 0px;');
    expect(phone).toContain('--below: var(--safe-b);');
  });
});

describe('SessionBar and Dock: the head and the foot of a session', () => {
  const bar = (done: number, total: number): string =>
    renderToStaticMarkup(
      <SessionBar
        title="Review"
        closeLabel="End the review"
        onClose={noop}
        done={done}
        total={total}
        label="Cards of this review"
        trailing={<IconButton icon={X} label="Sound" />}
      />,
    );

  it('the way out, the line, the count of the one on screen, one more control', () => {
    const html = bar(2, 14);
    expect(html).toContain('<h1 class="k-visually-hidden">Review</h1>');
    expect(html).toMatch(/<button[^>]*k-session__close"[^>]*aria-label="End the review"/);
    expect(html).toContain('role="progressbar" aria-label="Cards of this review"');
    expect(text(html)).toContain('3 /14');
    expect(html.indexOf('aria-label="Sound"')).toBeGreaterThan(html.indexOf('k-session__count'));
  });

  it('a note says what the session is, under the line, one card too (review 2026-12-17, C3)', () => {
    const noted = (total: number): string =>
      renderToStaticMarkup(
        <SessionBar
          title="Review"
          closeLabel="End the review"
          onClose={noop}
          done={0}
          total={total}
          label="Cards of Single Leg X, review ahead"
          note="Single Leg X · review ahead"
        />,
      );
    expect(noted(14)).toMatch(
      /<div class="k-session__mid">[^]*role="progressbar"[^]*<p class="k-session__note">Single Leg X · review ahead<\/p><\/div>/,
    );
    expect(noted(1)).toContain('<p class="k-session__note">Single Leg X · review ahead</p>');
    expect(noted(1)).not.toContain('progressbar');
    // No note: the bar as it was.
    expect(bar(2, 14)).not.toContain('k-session__mid');
  });

  it('one card is no line, and the count never passes the total', () => {
    expect(bar(0, 1)).not.toContain('progressbar');
    expect(text(bar(5, 5))).toContain('5 /5');
  });

  it('the dock: on the page’s own ground with `plain`', () => {
    expect(renderToStaticMarkup(<Dock>x</Dock>)).toBe('<div class="k-dock">x</div>');
    expect(
      renderToStaticMarkup(
        <Dock plain className="mine">
          x
        </Dock>,
      ),
    ).toBe('<div class="k-dock k-dock--plain mine">x</div>');
  });

  it('sessionLabel names what is being reviewed', () => {
    expect(sessionLabel('', false)).toBe('Cards of this review');
    expect(sessionLabel('Half Guard', false)).toBe('Cards of Half Guard');
    expect(sessionLabel('Half Guard', true)).toBe('Cards of Half Guard, review ahead');
  });

  it('a Rules drill is a session only on its own history entry, while a question is on screen', () => {
    const session = { entryKey: 'a', index: 1, items: [{}, {}] } as unknown as DrillSession;
    expect(sessionHere(session, 'a')).toBe(session);
    expect(sessionHere(session, 'b')).toBeNull();
    expect(sessionHere(null, 'a')).toBeNull();
    expect(drillRunning(session)).toBe(true);
    expect(drillRunning({ ...session, index: 2 })).toBe(false); // its summary
    expect(drillRunning(null)).toBe(false);
  });
});

// ─── Heads, actions, links ───────────────────────────────────────────────────

describe('SheetHeader: the name on its own line, never a banner', () => {
  it('path and tools, then the name, then the facts, then what follows', () => {
    const html = renderToStaticMarkup(
      <SheetHeader
        as="h1"
        title="Knee Slide"
        path="Half Guard · Pass"
        tools={<IconButton icon={X} label="Close" />}
        meta="Due today"
        className="mine"
      >
        <p>rest</p>
      </SheetHeader>,
    );
    expect(html).toMatch(/^<div class="k-sheethead mine">/);
    expect(html).toContain('<h1 class="k-sheethead__title">Knee Slide</h1>');
    const order = ['Half Guard', 'aria-label="Close"', 'Knee Slide<', 'Due today', 'rest'];
    expect(order.map((part) => html.indexOf(part))).toEqual(
      order.map((part) => html.indexOf(part)).sort((a, b) => a - b),
    );
    expect(html).not.toContain('<header');
  });

  it('with neither path nor tools, the name is the first line', () => {
    expect(renderToStaticMarkup(<SheetHeader title="Mount" />)).toBe(
      '<div class="k-sheethead"><h2 class="k-sheethead__title">Mount</h2></div>',
    );
  });
});

describe('ActionBar, IconButton, TextLink: every action has its name', () => {
  it('a named group; each entry an icon over its word, a button or a link', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ActionBar
          label="Actions for Mount"
          actions={[
            { label: 'Rehearse', icon: Play, to: '/rehearse' },
            { label: 'Edit', icon: Pencil, onClick: noop, ariaLabel: 'Edit Mount' },
            { label: 'Recall', icon: X, pressed: true, disabled: true },
          ]}
        />
      </MemoryRouter>,
    );
    expect(html).toContain('role="group" aria-label="Actions for Mount"');
    expect(html).toMatch(/<a [^>]*class="k-act"[^>]*href="\/rehearse"[^>]*>.*Rehearse<\/a>/);
    expect(html).toMatch(/<button[^>]*aria-label="Edit Mount"[^>]*>.*Edit<\/button>/);
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*disabled=""/);
  });

  it('an icon alone always has a name, for a screen reader and for a pointer', () => {
    expect(renderToStaticMarkup(<IconButton icon={X} label="Close" onClick={noop} />)).toMatch(
      /^<button type="button" class="k-iconbtn" aria-label="Close" title="Close">/,
    );
    const link = renderToStaticMarkup(
      <MemoryRouter>
        <IconButton icon={X} label="Settings" to="/settings" />
      </MemoryRouter>,
    );
    expect(link).toMatch(/^<a [^>]*href="\/settings"/);
  });

  it('a way on: ink, a chevron that says it goes somewhere, none when quiet', () => {
    const link = renderToStaticMarkup(
      <MemoryRouter>
        <TextLink to="/graph">See on the map</TextLink>
      </MemoryRouter>,
    );
    expect(link).toContain('<span class="k-link__text">See on the map</span>');
    expect(link).toContain('lucide-chevron-right');
    const quiet = renderToStaticMarkup(
      <TextLink quiet onClick={noop}>
        Change
      </TextLink>,
    );
    expect(quiet).toMatch(/^<button type="button" class="k-link">/);
    expect(quiet).not.toContain('<svg');
  });

  it('LIVE: each taps once, with its tick', async () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    const taps: string[] = [];
    const view = await mount(
      <>
        <ActionBar
          label="Actions"
          actions={[{ label: 'Edit', icon: Pencil, onClick: () => taps.push('edit') }]}
        />
        <IconButton icon={X} label="Close" onClick={() => taps.push('close')} />
        <TextLink onClick={() => taps.push('go')}>Go</TextLink>
      </>,
    );
    for (const name of ['k-act', 'k-iconbtn', 'k-link']) view.click(view.byClass(name));
    expect(taps).toEqual(['edit', 'close', 'go']);
    expect(vibrate.mock.calls).toEqual(Array.from({ length: 3 }, () => [HAPTIC_PATTERNS.tick]));
    await view.done();
  });
});

// ─── Callout, Disclosure, Plate ──────────────────────────────────────────────

describe('Callout: a notice is read before you act', () => {
  it('its icon says the tone too; quiet by default, announced only when asked', () => {
    const quiet = renderToStaticMarkup(<Callout>Saved here</Callout>);
    expect(quiet).toMatch(/^<div class="k-callout k-callout--neutral"><svg[^>]*lucide-info/);
    const error = renderToStaticMarkup(
      <Callout tone="danger" role="alert" title="Not saved" actions={<button>Retry</button>}>
        The note is still here.
      </Callout>,
    );
    expect(error).toContain('class="k-callout k-callout--danger" role="alert"');
    expect(error).toContain('lucide-triangle-alert');
    expect(text(error)).toBe('Not saved The note is still here. Retry');
  });

  it('a question is information waiting for an answer: the info ground, its own glyph', () => {
    const html = renderToStaticMarkup(<Callout tone="question">Same card?</Callout>);
    expect(html).toContain('k-callout--info');
    expect(html).toContain('lucide-circle-question-mark');
  });
});

describe('Disclosure: more, when you ask for it', () => {
  it('closed: a button, and nothing of the block in the page', () => {
    const html = renderToStaticMarkup(
      <Disclosure label="How it works" meta="3 lines">
        <p>Long text</p>
      </Disclosure>,
    );
    expect(html).toMatch(/<button type="button" class="k-disc__head" aria-expanded="false">/);
    expect(html).not.toContain('aria-controls');
    expect(html).not.toContain('Long text');
    expect(text(html)).toBe('How it works 3 lines');
  });

  it('LIVE: it opens and closes by itself, and names the block it opened', async () => {
    const view = await mount(<Disclosure label="More">inside</Disclosure>);
    const head = (): FakeElement | undefined => view.byClass('k-disc__head');
    expect(view.byClass('k-disc__body')).toBeUndefined();
    view.click(head());
    const body = view.byClass('k-disc__body');
    expect(body?.textContent).toBe('inside');
    expect(head()?.getAttribute('aria-controls')).toBe(body?.getAttribute('id'));
    view.click(head());
    expect(view.byClass('k-disc__body')).toBeUndefined();
    await view.done();
  });

  it('LIVE: controlled, the screen decides (a tap only asks)', async () => {
    const asked: boolean[] = [];
    function Held() {
      const [open, setOpen] = useState(true);
      return (
        <Disclosure
          label="Details"
          open={open}
          onToggle={(next) => {
            asked.push(next);
            if (asked.length > 1) setOpen(next);
          }}
        >
          inside
        </Disclosure>
      );
    }
    const view = await mount(<Held />);
    view.click(view.byClass('k-disc__head'));
    expect(view.byClass('k-disc__body')).toBeDefined(); // refused
    view.click(view.byClass('k-disc__head'));
    expect(view.byClass('k-disc__body')).toBeUndefined();
    expect(asked).toEqual([false, false]);
    await view.done();
  });
});

describe('Plate: the station sign re-colours what it holds', () => {
  it('a labelled section, and the tokens its content reads', () => {
    const html = renderToStaticMarkup(
      <Plate as="section" labelledBy="week">
        x
      </Plate>,
    );
    expect(html).toBe('<section class="k-plate" aria-labelledby="week">x</section>');
    const rule = /\n\.k-plate \{([^}]*)\}/.exec(TOKENS_CSS)?.[1] ?? '';
    for (const token of ['--text-1', '--text-2', '--raise', '--ground', '--track-done']) {
      expect(rule, token).toContain(`${token}:`);
    }
  });

  it('a sign with no heading to be named by says its name itself', () => {
    expect(
      renderToStaticMarkup(
        <Plate as="section" label="Today's reviews">
          x
        </Plate>,
      ),
    ).toBe('<section class="k-plate" aria-label="Today&#x27;s reviews">x</section>');
  });
});

describe('TitledCard: a card that says what it is', () => {
  it('a region named by its title, which stands in the card', () => {
    const html = renderToStaticMarkup(<TitledCard title="What’s fading">rows</TitledCard>);
    const id = /aria-labelledby="([^"]+)"/.exec(html)?.[1] ?? 'none';
    expect(html).toMatch(/^<section class="k-card k-titled" aria-labelledby=/);
    expect(html).toMatch(/<h2 [^>]*>What’s fading<\/h2>rows<\/section>$/);
    expect(/<h2 [^>]*id="([^"]+)"/.exec(html)?.[1]).toBe(id);
  });

  it('its level follows where it stands; two of one name stay two regions', () => {
    const html = renderToStaticMarkup(
      <>
        <TitledCard title="Drill" titleAs="h3" className="x">
          a
        </TitledCard>
        <TitledCard title="Drill" titleAs="h3">
          b
        </TitledCard>
      </>,
    );
    expect(html.match(/<h3 /g)).toHaveLength(2);
    expect(html).toContain('class="k-card k-titled x"');
    expect(new Set(html.match(/aria-labelledby="[^"]+"/g)).size).toBe(2);
  });

  it('what shares its line is no part of the title', () => {
    const html = renderToStaticMarkup(
      <TitledCard title="Off the mat" aside={<b>belt</b>}>
        x
      </TitledCard>,
    );
    expect(html).toMatch(
      /<div class="k-titled__head"><h2 [^>]*>Off the mat<\/h2><b>belt<\/b><\/div>/,
    );
  });
});

describe('Meter: a share, as a bar', () => {
  const share = (value: number): string | undefined =>
    /--v:([^";]+)/.exec(renderToStaticMarkup(<Meter value={value} />))?.[1];

  it('silent: the number stands beside it', () => {
    expect(renderToStaticMarkup(<Meter value={0.62} className="x" />)).toBe(
      '<span class="k-meter x" aria-hidden="true" style="--v:0.62"></span>',
    );
  });

  it('never past its ends, and nothing for no number', () => {
    expect([share(-1), share(0), share(1), share(3), share(Number.NaN)]).toEqual([
      '0',
      '0',
      '1',
      '1',
      '0',
    ]);
  });
});

// ─── A sheet whose body brings its own head ──────────────────────────────────

describe('Sheet titleHidden: one head, never two', () => {
  const sheet = (titleHidden: boolean): string =>
    renderToStaticMarkup(
      <Sheet open modal={false} onClose={noop} title="Knee Slide" titleHidden={titleHidden}>
        <SheetHeader title="Knee Slide" tools={<IconButton icon={X} label="Close" />} />
      </Sheet>,
    );

  it('the title stays the sheet’s name, and only the body’s own heading and Close are drawn', () => {
    const html = sheet(true);
    expect(html).toContain('aria-label="Knee Slide"');
    expect(html.match(/<h2/g)).toHaveLength(1);
    expect(html.match(/aria-label="Close"/g)).toHaveLength(1);
    expect(html).not.toContain('k-sheet__heading');
  });

  it('without it the kit draws the title row: the name, then Close', () => {
    const html = sheet(false);
    expect(html).toContain('<h2 class="k-sheet__heading">Knee Slide</h2>');
    expect(html.indexOf('k-sheet__heading')).toBeLessThan(html.indexOf('aria-label="Close"'));
  });
});
