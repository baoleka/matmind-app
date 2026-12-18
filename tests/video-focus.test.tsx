/**
 * Where keyboard focus goes when the video control it sits on goes away
 * (SPEC §7 Video; review round 1, F3): an edit form closing hands focus back
 * to the Edit button that opened it — on a card and in the Library editor's
 * list alike — and a file player that errors while focused gives way to its
 * notice's Open link, never to <body>. A player that errors while the user is
 * elsewhere takes nothing.
 */
import { act, type ReactElement } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaRow } from '../src/shared/types';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';

const ROW: MediaRow = {
  id: '01J0000000000000000000010',
  owner_kind: 'technique',
  owner_id: 'kimura',
  provider: 'youtube',
  provider_id: 'dQw4w9WgXcQ',
  url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=750',
  title: 'Kimura grip',
  sort_order: 0,
  created_at: '2026-10-29T10:00:00.000Z',
  updated_at: '2026-10-29T10:00:00.000Z',
  deleted_at: null,
};
const FILE: MediaRow = {
  ...ROW,
  id: '01J0000000000000000000011',
  provider: 'file',
  provider_id: 'https://cdn.example.com/clips/kimura.mp4',
  url: 'https://cdn.example.com/clips/kimura.mp4',
};

vi.mock('../src/app/db/repo', () => ({
  useMedia: () => [ROW],
  deleteMedia: () => Promise.resolve(),
  reorderMedia: () => Promise.resolve(),
  addMedia: () => Promise.resolve(ROW),
}));
vi.mock('../src/app/db/media', () => ({
  editMedia: () => Promise.resolve('saved'),
}));

const { VideoCard } = await import('../src/app/ui/video/VideoCard');
const { VideoManager } = await import('../src/app/screens/library/VideoManager');

let dom: ReturnType<typeof installFakeDom> | null = null;
const focused: string[] = [];

beforeAll(() => {
  dom = installFakeDom();
  Object.assign(globalThis.window, { location: { origin: 'https://matmind.test' } });
  vi.stubGlobal('navigator', { onLine: true });
  vi.spyOn(FakeElement.prototype, 'focus').mockImplementation(function (this: FakeElement) {
    focused.push(`${this.localName}:${this.getAttribute('aria-label') ?? this.textContent}`);
  });
});

afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  dom?.uninstall();
  dom = null;
});

beforeEach(() => {
  focused.length = 0;
  if (dom !== null) dom.document.activeElement = null;
});

async function mount(element: ReactElement) {
  if (dom === null) throw new Error('no fake DOM');
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(element);
  });
  const all = (): FakeElement[] => [...container.walk()];
  const find = (pred: (el: FakeElement) => boolean, what: string): FakeElement => {
    const el = all().find(pred);
    if (el === undefined) throw new Error(`no ${what}`);
    return el;
  };
  const call = async (el: FakeElement, prop: string, event: object = {}) => {
    await act(async () => {
      (reactProps(el)[prop] as (e: unknown) => void)(event);
      await Promise.resolve();
    });
  };
  return {
    all,
    find,
    call,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

async function cancelEdit(element: ReactElement): Promise<string[]> {
  const view = await mount(element);
  await view.call(
    view.find((el) => el.getAttribute('aria-label') === 'Edit video', 'Edit'),
    'onClick',
  );
  focused.length = 0;
  await view.call(
    view.find((el) => el.localName === 'button' && el.textContent === 'Cancel', 'Cancel'),
    'onClick',
  );
  expect(view.all().some((el) => el.getAttribute('class') === 'v-edit')).toBe(false);
  await view.unmount();
  return [...focused];
}

describe('focus when a video control goes away', () => {
  it('an edit form closing hands focus back to its Edit button: on a card and in the Library list', async () => {
    expect(await cancelEdit(<VideoCard media={ROW} />)).toEqual(['button:Edit video']);
    expect(await cancelEdit(<VideoManager owner={{ kind: 'technique', id: 'kimura' }} />)).toEqual([
      'button:Edit video',
    ]);
  });

  it('a file that errors while focused hands focus to its notice’s Open link', async () => {
    const view = await mount(<VideoCard media={FILE} />);
    await view.call(
      view.find((el) => el.getAttribute('aria-label') === 'Play Kimura grip', 'facade'),
      'onClick',
    );
    const video = view.find((el) => el.localName === 'video', 'video');
    expect(focused.at(-1)).toBe('video:Kimura grip'); // the player took focus on mount
    if (dom === null) throw new Error('no fake DOM');
    dom.document.activeElement = video;
    focused.length = 0;
    await view.call(video, 'onError', { currentTarget: { error: { code: 4 } } });
    expect(view.all().some((el) => el.localName === 'video')).toBe(false);
    expect(focused).toEqual(['a:Open it, opens in a new tab']);
    await view.unmount();
  });

  it('a file that errors while the user is elsewhere takes no focus', async () => {
    const view = await mount(<VideoCard media={FILE} />);
    await view.call(
      view.find((el) => el.getAttribute('aria-label') === 'Play Kimura grip', 'facade'),
      'onClick',
    );
    const video = view.find((el) => el.localName === 'video', 'video');
    focused.length = 0; // focus is on something else now (activeElement is not the video)
    await view.call(video, 'onError', { currentTarget: { error: { code: 2 } } });
    expect(focused).toEqual([]);
    await view.unmount();
  });
});
