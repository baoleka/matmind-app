/**
 * Off the mat's settings sheet (SPEC §7 "Off the mat", settings): the four
 * club sessions (day, start, end), the big sparring session, the max heart
 * rate and the timer's sound — what it shows, what each control writes
 * (one profile row), and the screen's gear that opens it.
 */
import { act, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';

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
  logTimerToWeek: vi.fn(() => Promise.resolve(1)),
  markSessionDone: vi.fn(() => Promise.resolve(1)),
  clearSessionDone: vi.fn(() => Promise.resolve(1)),
}));
vi.mock('../src/app/db/offmat', () => db);
vi.mock('../src/app/pwa/audio', () => ({
  primeAudio: vi.fn(),
  resumeAudio: vi.fn(() => Promise.resolve()),
  playTones: vi.fn(),
  scheduleTones: vi.fn(() => ({ cancel: vi.fn() })),
}));

const { SettingsBody } = await import('../src/app/screens/offmat/SettingsSheet');
const { timerSound } = await import('../src/app/screens/offmat/timerStore');
const { foldOffmat } = await import('../src/shared/offmatWeek');

const profile = (rows: { key: string; value: unknown }[] = []) =>
  foldOffmat(rows.map((r) => ({ scope: 'profile', key: r.key, value: JSON.stringify(r.value) })))
    .profile;

beforeEach(() => {
  for (const fn of Object.values(db)) fn.mockClear();
  timerSound.set(true);
});

afterEach(() => {
  timerSound.set(true);
});

describe('what the sheet shows', () => {
  it('four club sessions at the owner’s schedule, the sparring session, max HR and sound', () => {
    const html = renderToStaticMarkup(<SettingsBody profile={profile()} />);
    for (const n of [1, 2, 3, 4]) expect(html).toContain(`Club session ${n}</legend>`);
    expect(html.match(/<fieldset class="k-box om-slot">/g)).toHaveLength(4);
    expect(html).toMatch(/aria-label="Day of club session 1"/);
    // Session 1 on Monday, 19:00–21:00; session 4 on Saturday, 12:00–13:30.
    expect(html).toMatch(/id="om-slot-s1-start"[^>]*value="19:00"/);
    expect(html).toMatch(/id="om-slot-s1-end"[^>]*value="21:00"/);
    expect(html).toMatch(/id="om-slot-s4-end"[^>]*value="13:30"/);
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>Sat 12:00</);
    expect(html).toContain('Never a 4×4 the day before it.');
    expect(html).toMatch(/<input id="om-set-fcmax"[^>]*value=""/);
    expect(html).toMatch(/role="switch" aria-checked="true"[^>]*aria-label="Timer sound"/);
    // Headings: the sheet's own title is the h2; its groups are h3.
    expect(html.match(/<h3 class="om-settings__title"/g)).toHaveLength(4);
  });

  it('a stored schedule and max HR show as stored', () => {
    const html = renderToStaticMarkup(
      <SettingsBody
        profile={profile([
          { key: 'club.s3.day', value: 4 },
          { key: 'club.s3.start', value: '06:30' },
          { key: 'spar', value: 's2' },
          { key: 'fcmax', value: 192 },
        ])}
      />,
    );
    expect(html).toMatch(/id="om-slot-s3-start"[^>]*value="06:30"/);
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>Wed 19:00</);
    expect(html).toMatch(/<input id="om-set-fcmax"[^>]*value="192"/);
  });
});

describe('what each control writes', () => {
  async function mount(element: ReactElement) {
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(element);
    });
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
        await Promise.resolve();
      });
    };
    return {
      find,
      fire,
      close: () => {
        act(() => root.unmount());
        dom.uninstall();
      },
    };
  }

  it('a day, a start, an end and the sparring session: one profile row each', async () => {
    const live = await mount(<SettingsBody profile={profile()} />);
    try {
      const thursday = live.find(
        (el) =>
          el.getAttribute('role') === 'radio' &&
          el.textContent === 'Thu' &&
          (el.parentNode as FakeElement | null)?.getAttribute('aria-label') ===
            'Day of club session 1',
        'Thursday for session 1',
      );
      await live.fire(thursday, 'onClick');
      expect(db.setOffmatEntries).toHaveBeenLastCalledWith([
        { scope: 'profile', key: 'club.s1.day', value: 3 },
      ]);
      const start = live.find((el) => el.getAttribute('id') === 'om-slot-s3-start', 'start');
      await live.fire(start, 'onChange', { target: { value: '06:30' } });
      expect(db.setOffmatEntries).toHaveBeenLastCalledWith([
        { scope: 'profile', key: 'club.s3.start', value: '06:30' },
      ]);
      // A cleared or half-typed time hands nothing over.
      db.setOffmatEntries.mockClear();
      await live.fire(start, 'onChange', { target: { value: '' } });
      expect(db.setOffmatEntries).not.toHaveBeenCalled();
      const wednesday = live.find(
        (el) => el.getAttribute('role') === 'radio' && el.textContent === 'Wed 19:00',
        'the Wednesday sparring option',
      );
      await live.fire(wednesday, 'onClick');
      expect(db.setOffmatEntries).toHaveBeenLastCalledWith([
        { scope: 'profile', key: 'spar', value: 's2' },
      ]);
    } finally {
      live.close();
    }
  });

  it('the max HR is a held draft of the profile input; the sound is this device’s', async () => {
    const live = await mount(<SettingsBody profile={profile()} />);
    try {
      const hr = live.find((el) => el.getAttribute('id') === 'om-set-fcmax', 'max HR');
      await live.fire(hr, 'onChange', { target: { value: '192' } });
      expect(db.draftOffmatEntry).toHaveBeenLastCalledWith(
        { scope: 'profile', key: 'fcmax', value: 192 },
        { hold: true },
      );
      const sound = live.find((el) => el.getAttribute('role') === 'switch', 'the sound switch');
      await live.fire(sound, 'onClick');
      expect(timerSound.get()).toBe(false);
      expect(db.setOffmatEntries).not.toHaveBeenCalled();
    } finally {
      live.close();
    }
  });
});

describe('the screen’s gear', () => {
  it('opens the settings (a dialog), once the data is there', async () => {
    vi.doMock('../src/app/screens/offmat/useOffmatData', () => ({
      useOffmatData: () => foldOffmat([]),
    }));
    const { default: OffmatScreen } = await import('../src/app/screens/offmat/OffmatScreen');
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/offmat']}>
        <OffmatScreen />
      </MemoryRouter>,
    );
    expect(html).toMatch(
      /<button type="button" class="k-iconbtn" aria-label="Off-the-mat settings" aria-haspopup="dialog">/,
    );
    vi.doUnmock('../src/app/screens/offmat/useOffmatData');
  });
});
