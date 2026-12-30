/**
 * The in-card players, live (fake DOM, SPEC §7 Video): the tap that starts
 * them (offline → a toast), the src frozen at that tap, YouTube's postMessage
 * handshake and the time it reports ("Start here", with Undo), a file's start
 * seek, sound-only and error paths, Drive's hint and link, and the edit form.
 */
import { act, Activity, type ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaRow } from '../src/shared/types';
import {
  FakeElement,
  fireListeners,
  installFakeDom,
  reactProps,
  recordDocumentListeners,
  recordListeners,
  type FakeDocument,
  type RecordedListener,
} from './helpers/fakeDom';

const edits = vi.hoisted(() => ({
  calls: [] as [string, unknown][],
  fail: false,
}));
vi.mock('../src/app/db/media', () => ({
  editMedia: (id: string, edit: unknown) => {
    edits.calls.push([id, edit]);
    return edits.fail ? Promise.reject(new RangeError('refused')) : Promise.resolve('saved');
  },
}));

const { DRAW_MS, VideoCard } = await import('../src/app/ui/video/VideoCard');
const { getLayoutQuery, resetLayoutHoldForTesting, useWideLayout, WIDE_QUERY } =
  await import('../src/app/ui/hooks/useMediaQuery');
const { FINE_POINTER_QUERY } = await import('../src/app/ui/hooks/useFinePointer');
const { TURN_BACK_MS } = await import('../src/app/ui/video/fullscreen');
const { registerToastListener } = await import('../src/app/ui/kit/Toast');
const { LISTEN_EVERY_MS, LISTEN_GIVE_UP_MS, YT_EMBED_ORIGIN } =
  await import('../src/app/ui/video/youtubeClock');
const { YoutubePlayer } = await import('../src/app/ui/video/VideoPlayer');
type ToastOptions = import('../src/app/ui/kit/Toast').ToastOptions;

const ID = '01J0000000000000000000010';
const NOW = '2026-10-29T10:00:00.000Z';
const YT_ID = 'dQw4w9WgXcQ';
const YT = `https://www.youtube.com/watch?v=${YT_ID}`;
const DRIVE_ID = '3jj_kqd3EaacrUfL6S2GIdZLJpuBs4a57';
const DRIVE_VIEW = `https://drive.google.com/file/d/${DRIVE_ID}/view`;
const FILE = 'https://cdn.example.com/clips/kimura.mp4';
const LISTENING = JSON.stringify({ event: 'listening', id: 1, channel: 'widget' });

const media = (over: Partial<MediaRow> = {}): MediaRow => ({
  id: ID,
  owner_kind: 'technique',
  owner_id: 'kimura',
  provider: 'youtube',
  provider_id: YT_ID,
  url: YT,
  title: 'Kimura grip',
  sort_order: 0,
  created_at: NOW,
  updated_at: NOW,
  deleted_at: null,
  ...over,
});

const delivery = (currentTime: number, playerState = 1, videoId = YT_ID): string =>
  JSON.stringify({
    event: 'infoDelivery',
    info: { currentTime, playerState, videoData: { video_id: videoId } },
  });

/** What the player sends while a video plays: only the fields that changed (a delta). */
const tick = (currentTime: number): string =>
  JSON.stringify({ event: 'infoDelivery', info: { currentTime, videoLoadedFraction: 0.5 } });

let dom: ReturnType<typeof installFakeDom> | null = null;
let windowListeners: RecordedListener[] = [];
const toasts: { message: string; options: ToastOptions }[] = [];

function must<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null) throw new Error(`no ${what}`);
  return value;
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

async function mount(element: ReactElement) {
  if (dom === null) throw new Error('no fake DOM');
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(element);
  });
  const all = (): FakeElement[] => [...container.walk()];
  const byTag = (tag: string): FakeElement | undefined => all().find((el) => el.localName === tag);
  const byClass = (name: string): FakeElement | undefined =>
    all().find((el) => (el.getAttribute('class') ?? '').split(' ').includes(name));
  const button = (label: string): FakeElement =>
    must(
      all().find(
        (el) =>
          el.localName === 'button' &&
          (el.getAttribute('aria-label') === label || el.textContent.startsWith(label)),
      ),
      `button ${label}`,
    );
  const call = async (el: FakeElement, prop: string, event: object = {}) => {
    const fn = reactProps(el)[prop];
    if (typeof fn !== 'function') throw new Error(`no ${prop} on <${el.localName}>`);
    await act(async () => {
      (fn as (e: unknown) => void)(event);
      await Promise.resolve();
    });
  };
  return {
    all,
    byTag,
    byClass,
    button,
    call,
    press: (label: string) => call(button(label), 'onClick'),
    text: (): string => container.textContent,
    render: async (next: ReactElement) => {
      await act(async () => {
        root.render(next);
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

/** A message from `source` at `origin`, as the window would deliver it. */
async function post(origin: string, source: unknown, data: unknown): Promise<void> {
  await act(async () => {
    fireListeners(windowListeners, 'message', { origin, source, data });
    await Promise.resolve();
  });
}

beforeAll(() => {
  dom = installFakeDom();
  Object.assign(globalThis.window, { location: { origin: 'https://matmind.test' } });
});

afterAll(() => {
  dom?.uninstall();
  dom = null;
});

beforeEach(() => {
  windowListeners = recordListeners(globalThis.window);
  vi.stubGlobal('navigator', { onLine: true });
  edits.calls = [];
  edits.fail = false;
  toasts.length = 0;
  registerToastListener((message, options) => toasts.push({ message, options }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  registerToastListener(null);
});

describe('the facade', () => {
  it('offline, a tap toasts and loads nothing', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const card = await mount(<VideoCard media={media()} />);
    await card.press('Play Kimura grip');
    expect(toasts.map((t) => t.message)).toEqual(['Video needs a connection']);
    expect(card.byTag('iframe')).toBeUndefined();
    await card.unmount();
  });
});

describe('the picture stays until the player is there (2026-12-29)', () => {
  beforeEach(() => vi.useFakeTimers());

  it('YouTube: its picture and a spinner where the play sign was, behind the player, until it has loaded', async () => {
    const card = await mount(<VideoCard media={media()} />);
    const picture = must(card.byTag('img'), 'the picture').getAttribute('src');
    await card.press('Play Kimura grip');
    const wait = must(card.byClass('v-frame__wait'), 'the wait');
    expect(wait.getAttribute('aria-hidden')).toBe('true');
    expect([...wait.walk()].find((el) => el.localName === 'img')?.getAttribute('src')).toBe(
      picture,
    );
    expect(wait.byClass('v-facade__disc')?.byClass('k-spinner__disc')).toBeTruthy();
    // Behind: first in the frame, the player over it.
    const frame = must(card.byTag('iframe'), 'iframe');
    expect((frame.parentNode as FakeElement).childNodes[0]).toBe(wait);
    await card.call(frame, 'onLoad');
    expect(card.byClass('v-frame__wait')).toBe(wait); // loaded, not drawn yet
    await act(async () => vi.advanceTimersByTime(DRAW_MS));
    expect(card.byClass('v-frame__wait')).toBeUndefined();
    expect(card.byTag('iframe')).toBe(frame); // the same player, never reloaded
    await card.unmount();
  });

  it('a file has the browser’s own spinner: its ground alone, until the first picture or an error', async () => {
    for (const [handler, after] of [
      ['onLoadedData', 'video'],
      ['onError', 'a'],
    ] as const) {
      const card = await mount(<VideoCard media={media({ provider: 'file', url: FILE })} />);
      await card.press('Play Kimura grip');
      const wait = must(card.byClass('v-frame__wait'), 'the wait');
      expect(wait.byClass('v-facade__placeholder')).not.toBeNull();
      expect(wait.byClass('k-spinner__disc')).toBeNull();
      await card.call(must(card.byTag('video'), 'video'), handler, {
        currentTarget: { error: null },
      });
      await act(async () => vi.advanceTimersByTime(DRAW_MS));
      expect(card.byClass('v-frame__wait'), handler).toBeUndefined();
      expect(card.byTag(after), handler).toBeDefined();
      await card.unmount();
    }
  });
});

describe('YouTube', () => {
  it('the tap mounts the player with the time channel, and its src stays put when the start moves', async () => {
    const row = media({ url: `${YT}&t=750` });
    const card = await mount(<VideoCard media={row} />);
    await card.press('Play Kimura grip from 12:30');
    const frame = must(card.byTag('iframe'), 'iframe');
    expect(frame.getAttribute('src')).toBe(
      `https://www.youtube-nocookie.com/embed/${YT_ID}?autoplay=1&playsinline=1&rel=0&start=750&enablejsapi=1&origin=https%3A%2F%2Fmatmind.test`,
    );
    // React writes it camel-cased; an HTML document lowercases attribute names.
    expect(frame.getAttribute('referrerPolicy') ?? frame.getAttribute('referrerpolicy')).toBe(
      'strict-origin-when-cross-origin',
    );
    expect(frame.getAttribute('title')).toBe('Kimura grip');
    // "Start here" rewrote the row's url: the chip moves, the player doesn't reload.
    await card.render(<VideoCard media={{ ...row, url: `${YT}&t=767` }} />);
    expect(card.byTag('iframe')).toBe(frame);
    expect(frame.getAttribute('src')).toContain('&start=750&');
    expect(card.text()).toContain('12:47');
    await card.unmount();
  });

  it('asks with "listening" until the player answers, from the player only, then shows its time', async () => {
    const card = await mount(<VideoCard media={media({ url: `${YT}&t=750` })} />);
    await card.press('Play Kimura grip from 12:30');
    const frame = must(card.byTag('iframe'), 'iframe');
    const player = { postMessage: vi.fn() };
    Object.assign(frame, { contentWindow: player });
    vi.useFakeTimers();
    await card.call(frame, 'onLoad');
    expect(player.postMessage).toHaveBeenCalledWith(LISTENING, YT_EMBED_ORIGIN);
    await act(async () => {
      vi.advanceTimersByTime(LISTEN_EVERY_MS * 2);
    });
    expect(player.postMessage).toHaveBeenCalledTimes(3);
    // Another origin, another frame, or noise: ignored, and still asking.
    await post('https://evil.example', player, delivery(767));
    await post(YT_EMBED_ORIGIN, {}, delivery(767));
    await post(YT_EMBED_ORIGIN, player, 'not json');
    expect(card.text()).not.toContain('Start here');
    // The player answers: the asking stops, its time shows.
    await post(YT_EMBED_ORIGIN, player, delivery(767.6));
    expect(card.text()).toContain('Start here · 12:47');
    const asked = player.postMessage.mock.calls.length;
    await act(async () => {
      vi.advanceTimersByTime(LISTEN_EVERY_MS * 8);
    });
    expect(player.postMessage).toHaveBeenCalledTimes(asked);
    await card.unmount();
    expect(windowListeners.filter((l) => l.type === 'message')).toEqual([]);
  });

  it('readyToListen is answered at once; with no answer at all it gives up after 15 s', async () => {
    const card = await mount(<VideoCard media={media()} />);
    await card.press('Play Kimura grip');
    const frame = must(card.byTag('iframe'), 'iframe');
    const player = { postMessage: vi.fn() };
    Object.assign(frame, { contentWindow: player });
    vi.useFakeTimers();
    await card.call(frame, 'onLoad');
    await post(YT_EMBED_ORIGIN, player, JSON.stringify({ event: 'readyToListen' }));
    expect(player.postMessage).toHaveBeenCalledTimes(2);
    await act(async () => {
      vi.advanceTimersByTime(LISTEN_GIVE_UP_MS);
    });
    const asked = player.postMessage.mock.calls.length;
    expect(asked).toBeGreaterThan(50);
    await act(async () => {
      vi.advanceTimersByTime(LISTEN_GIVE_UP_MS);
    });
    expect(player.postMessage).toHaveBeenCalledTimes(asked);
    expect(card.text()).not.toContain('Start here');
    await card.unmount();
  });

  it('Start here writes the player’s time, with an Undo back to the old start; at the stored start it does nothing', async () => {
    const card = await mount(<VideoCard media={media({ url: `${YT}&t=750` })} />);
    await card.press('Play Kimura grip from 12:30');
    const frame = must(card.byTag('iframe'), 'iframe');
    const player = { postMessage: vi.fn() };
    Object.assign(frame, { contentWindow: player });
    await card.call(frame, 'onLoad');

    await post(YT_EMBED_ORIGIN, player, delivery(750.2));
    expect(card.button('Start here').getAttribute('aria-disabled')).toBe('true');
    await card.press('Start here');
    expect(edits.calls).toEqual([]);

    await post(YT_EMBED_ORIGIN, player, delivery(767.6));
    await card.press('Start here');
    await flush();
    expect(edits.calls).toEqual([[ID, { startSeconds: 767 }]]);
    const done = must(toasts.at(-1), 'toast');
    expect(done.message).toBe('Starts at 12:47');
    expect(done.options).toMatchObject({
      kind: 'success',
      actionLabel: 'Undo',
      key: `video-start:${ID}`,
      // A second tap replaces it: its words and Undo (B4 review round 3).
      replace: true,
    });
    await act(async () => {
      done.options.onAction?.();
      await Promise.resolve();
    });
    expect(edits.calls[1]).toEqual([ID, { startSeconds: 750 }]);
    await card.unmount();
  });

  it('a refused write says so; an end-screen pick (another video) hides the time', async () => {
    const card = await mount(<VideoCard media={media()} />);
    await card.press('Play Kimura grip');
    const frame = must(card.byTag('iframe'), 'iframe');
    const player = { postMessage: vi.fn() };
    Object.assign(frame, { contentWindow: player });
    await card.call(frame, 'onLoad');
    await post(YT_EMBED_ORIGIN, player, delivery(30));
    edits.fail = true;
    await card.press('Start here');
    await flush();
    expect(toasts.at(-1)).toMatchObject({ options: { kind: 'error' } });
    await post(YT_EMBED_ORIGIN, player, delivery(31, 1, 'zzzzzzzzzzz'));
    expect(card.text()).not.toContain('Start here');
    await card.unmount();
  });

  it('an empty video id (a pick still loading) hides the time until the card’s video is named again', async () => {
    const card = await mount(<VideoCard media={media()} />);
    await card.press('Play Kimura grip');
    const frame = must(card.byTag('iframe'), 'iframe');
    const player = { postMessage: vi.fn() };
    Object.assign(frame, { contentWindow: player });
    await card.call(frame, 'onLoad');
    await post(YT_EMBED_ORIGIN, player, delivery(30));
    expect(card.text()).toContain('Start here · 0:30');
    await post(YT_EMBED_ORIGIN, player, delivery(0, 1, ''));
    await post(YT_EMBED_ORIGIN, player, tick(4.2));
    expect(card.text()).not.toContain('Start here');
    await post(YT_EMBED_ORIGIN, player, delivery(31, 1, YT_ID));
    expect(card.text()).toContain('Start here · 0:31');
    await card.unmount();
  });

  it('after an end-screen pick, the other video’s ticks (deltas without videoData) never bring the time back', async () => {
    const card = await mount(<VideoCard media={media()} />);
    await card.press('Play Kimura grip');
    const frame = must(card.byTag('iframe'), 'iframe');
    const player = { postMessage: vi.fn() };
    Object.assign(frame, { contentWindow: player });
    await card.call(frame, 'onLoad');
    await post(YT_EMBED_ORIGIN, player, delivery(30));
    expect(card.text()).toContain('Start here · 0:30');
    // The delivery that names the other video, then its usual deltas: only the time.
    await post(YT_EMBED_ORIGIN, player, delivery(0, 1, 'zzzzzzzzzzz'));
    await post(YT_EMBED_ORIGIN, player, tick(42.4));
    expect(card.text()).not.toContain('Start here');
    // Back on the card's own video (named again): its time shows again.
    await post(YT_EMBED_ORIGIN, player, delivery(31, 1, YT_ID));
    await post(YT_EMBED_ORIGIN, player, tick(33.2));
    expect(card.text()).toContain('Start here · 0:33');
    await card.unmount();
  });

  it('a parent re-rendering with a new callback restarts nothing: the 15 s give-up holds', async () => {
    const seen: (number | null)[] = [];
    const tree = (): ReactElement => (
      <YoutubePlayer
        src={`https://www.youtube-nocookie.com/embed/${YT_ID}?autoplay=1&enablejsapi=1`}
        label="Kimura grip"
        videoId={YT_ID}
        onSeconds={(seconds) => seen.push(seconds)}
        onReady={() => undefined}
      />
    );
    const view = await mount(tree());
    const frame = must(view.byTag('iframe'), 'iframe');
    const player = { postMessage: vi.fn() };
    Object.assign(frame, { contentWindow: player });
    vi.useFakeTimers();
    await view.call(frame, 'onLoad');
    for (let t = 0; t < 60_000; t += 5_000) {
      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await view.render(tree()); // a live-query tick, a new inline callback each time
    }
    // Asked from the load until the give-up, never again.
    expect(player.postMessage).toHaveBeenCalledTimes(1 + LISTEN_GIVE_UP_MS / LISTEN_EVERY_MS);
    // The newest callback is the one a later delivery reaches.
    await post(YT_EMBED_ORIGIN, player, delivery(42));
    expect(seen).toEqual([42]);
    await view.unmount();
  });

  it('hidden and shown again before the player answered (the graph’s Activity), it asks again', async () => {
    const tree = (mode: 'visible' | 'hidden'): ReactElement => (
      <Activity mode={mode}>
        <VideoCard media={media()} />
      </Activity>
    );
    const card = await mount(tree('visible'));
    await card.press('Play Kimura grip');
    const frame = must(card.byTag('iframe'), 'iframe');
    const player = { postMessage: vi.fn() };
    Object.assign(frame, { contentWindow: player });
    vi.useFakeTimers();
    await card.call(frame, 'onLoad');
    expect(player.postMessage).toHaveBeenCalledTimes(1);
    await card.render(tree('hidden'));
    await card.render(tree('visible'));
    const asked = player.postMessage.mock.calls.length;
    await act(async () => {
      vi.advanceTimersByTime(LISTEN_EVERY_MS * 4);
    });
    expect(player.postMessage.mock.calls.length).toBeGreaterThan(asked);
    // Once it has answered, a hide and show asks nothing more.
    await post(YT_EMBED_ORIGIN, player, delivery(12));
    await card.render(tree('hidden'));
    await card.render(tree('visible'));
    const answered = player.postMessage.mock.calls.length;
    await act(async () => {
      vi.advanceTimersByTime(LISTEN_EVERY_MS * 4);
    });
    expect(player.postMessage).toHaveBeenCalledTimes(answered);
    await card.unmount();
  });
});

describe('a video file', () => {
  it('opens at its start, seeks once if the browser ignored #t=, says when only the sound plays', async () => {
    const card = await mount(
      <VideoCard media={media({ provider: 'file', url: `${FILE}#t=90`, title: '' })} />,
    );
    await card.press('Play kimura.mp4 from 1:30');
    const video = must(card.byTag('video'), 'video');
    expect(video.getAttribute('src')).toBe(`${FILE}#t=90`);
    expect(video.getAttribute('aria-label')).toBe('kimura.mp4');
    const element = { currentTime: 0, duration: 600, videoWidth: 0, error: null };
    await card.call(video, 'onLoadedMetadata', { currentTarget: element });
    expect(element.currentTime).toBe(90);
    expect(card.text()).toContain('Only the sound plays here.');
    await card.call(video, 'onTimeUpdate', { currentTarget: { currentTime: 95.7 } });
    expect(card.text()).toContain('Start here · 1:35');
    await card.unmount();
  });

  it('no "Start here" past 23:59:59, the latest start a link holds', async () => {
    const card = await mount(<VideoCard media={media({ provider: 'file', url: FILE })} />);
    await card.press('Play Kimura grip');
    const video = must(card.byTag('video'), 'video');
    await card.call(video, 'onTimeUpdate', { currentTarget: { currentTime: 86_399.5 } });
    expect(card.text()).toContain('Start here · 23:59:59');
    await card.call(video, 'onTimeUpdate', { currentTarget: { currentTime: 86_400 } });
    expect(card.text()).not.toContain('Start here');
    await card.unmount();
  });

  it('a start past the end, or one the browser honoured, is not sought again', async () => {
    const card = await mount(
      <VideoCard media={media({ provider: 'file', url: `${FILE}#t=90` })} />,
    );
    await card.press('Play Kimura grip from 1:30');
    const video = must(card.byTag('video'), 'video');
    const honoured = { currentTime: 90, duration: 600, videoWidth: 1280, error: null };
    await card.call(video, 'onLoadedMetadata', { currentTarget: honoured });
    expect(honoured.currentTime).toBe(90);
    const short = { currentTime: 0, duration: 60, videoWidth: 1280, error: null };
    await card.call(video, 'onLoadedMetadata', { currentTarget: short });
    expect(short.currentTime).toBe(0);
    expect(card.text()).not.toContain('Only the sound');
    await card.unmount();
  });

  it.each([
    [2, 'The video stopped loading. Check the connection.'],
    [4, 'This file can’t play here.'],
  ])('error code %i: the player gives way to a notice and an Open link', async (code, words) => {
    const card = await mount(<VideoCard media={media({ provider: 'file', url: FILE })} />);
    await card.press('Play Kimura grip');
    const video = must(card.byTag('video'), 'video');
    await card.call(video, 'onTimeUpdate', { currentTarget: { currentTime: 12 } });
    await card.call(video, 'onError', { currentTarget: { error: { code } } });
    expect(card.byTag('video')).toBeUndefined();
    expect(card.text()).toContain(words);
    expect(card.text()).not.toContain('Start here');
    const open = card.all().filter((el) => el.localName === 'a');
    expect(open.map((a) => a.getAttribute('href'))).toContain(FILE);
    for (const a of open) expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    await card.unmount();
  });
});

describe('Google Drive', () => {
  const drivePreview = `https://drive.google.com/file/d/${DRIVE_ID}/preview?t=750`;
  const openLinks = (card: { all: () => FakeElement[] }): (string | null)[] =>
    card
      .all()
      .filter((el) => el.localName === 'a')
      .map((a) => a.getAttribute('href'));

  it('the /preview player from its start (t=) in its taller frame, the sharing hint, a plain Open in Drive', async () => {
    const card = await mount(
      <VideoCard media={media({ provider: 'drive', url: `${DRIVE_VIEW}?t=750` })} />,
    );
    expect(card.text()).toContain('Open in Drive');
    expect(card.text()).not.toContain('Open in Drive at');
    expect(openLinks(card)).toEqual([`${DRIVE_VIEW}?t=750`]);
    await card.press('Play Kimura grip from 12:30');
    const frame = must(card.byTag('iframe'), 'iframe');
    expect(frame.getAttribute('src')).toBe(drivePreview);
    expect(must(frame.parentNode as FakeElement | null, 'frame').getAttribute('class')).toBe(
      'v-frame v-frame--drive',
    );
    // No ResizeObserver here: the player simply fills its frame.
    expect(frame.style.zoom ?? '').toBe('');
    expect(card.text()).toContain('share it as “Anyone with the link”');
    expect(card.text()).not.toContain('Start here');
    await card.unmount();
  });

  it('Drive’s player is laid out wider and zoomed onto its frame: the card’s compact layout, Full screen’s big one', async () => {
    type Resized = (entries: { contentRect: { width: number; height: number } }[]) => void;
    const observers: FakeResizeObserver[] = [];
    class FakeResizeObserver {
      readonly observed: unknown[] = [];
      disconnected = false;
      readonly callback: Resized;
      constructor(callback: Resized) {
        this.callback = callback;
        observers.push(this);
      }
      observe(target: unknown): void {
        this.observed.push(target);
      }
      disconnect(): void {
        this.disconnected = true;
      }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const card = await mount(
      <VideoCard media={media({ provider: 'drive', url: `${DRIVE_VIEW}?t=750` })} />,
    );
    await card.press('Play Kimura grip from 12:30');
    const frame = must(card.byTag('iframe'), 'iframe');
    const observer = must(observers[0], 'a ResizeObserver');
    // It watches the frame around the player, whose size decides the fit.
    expect(observer.observed).toHaveLength(1);
    expect(observer.observed[0]).toBe(frame.parentNode);
    const resize = async (width: number, height: number) => {
      await act(async () => {
        observer.callback([{ contentRect: { width, height } }]);
      });
    };
    // The phone's square card: Drive's compact layout, the controls under the picture.
    await resize(360, 360);
    expect(frame.style).toMatchObject({ width: '576px', height: '576px', zoom: '0.625' });
    // Our Full screen on a portrait phone.
    await resize(360, 780);
    expect(frame.style).toMatchObject({ width: '480px', height: '1040px', zoom: '0.75' });
    // Turned to landscape: Drive's landscape layout fits, the player fills the frame.
    await resize(915, 412);
    expect([frame.style.width, frame.style.height, frame.style.zoom]).toEqual(['', '', '']);
    await card.unmount();
    expect(observer.disconnected).toBe(true);
  });
});

describe('Drive in full screen (the installed app is locked to portrait)', () => {
  let docListeners: RecordedListener[] = [];
  const focused: string[] = [];
  const lock = vi.fn<(orientation: string) => Promise<void>>(() => Promise.resolve());
  const unlock = vi.fn();
  const exitFullscreen = vi.fn(() => Promise.resolve());
  let focusSpy: { mockRestore: () => void } | null = null;

  function fakeDocument(): FakeDocument {
    if (dom === null) throw new Error('no fake DOM');
    return dom.document;
  }

  beforeEach(() => {
    docListeners = recordDocumentListeners(fakeDocument());
    Object.assign(fakeDocument(), {
      fullscreenEnabled: true,
      fullscreenElement: null,
      exitFullscreen,
    });
    vi.stubGlobal('screen', { orientation: { lock, unlock } });
    lock.mockReset();
    lock.mockImplementation(() => Promise.resolve());
    unlock.mockClear();
    exitFullscreen.mockClear();
    focused.length = 0;
    focusSpy = vi.spyOn(FakeElement.prototype, 'focus').mockImplementation(function (
      this: FakeElement,
    ) {
      focused.push(`${this.localName}:${this.getAttribute('aria-label') ?? this.textContent}`);
    });
  });

  afterEach(() => {
    focusSpy?.mockRestore();
    Object.assign(fakeDocument(), { fullscreenEnabled: false, fullscreenElement: null });
    // A turned exit lets the layout go up to TURN_BACK_MS later: not in the next test.
    resetLayoutHoldForTesting();
  });

  async function playDrive() {
    const card = await mount(
      <VideoCard media={media({ provider: 'drive', url: `${DRIVE_VIEW}?t=750` })} />,
    );
    await card.press('Play Kimura grip from 12:30');
    const frame = must(card.byTag('iframe'), 'iframe');
    const holder = must(frame.parentNode as FakeElement | null, 'frame');
    const requestFullscreen = vi.fn(() => Promise.resolve());
    Object.assign(holder, { requestFullscreen });
    return { card, frame, holder, requestFullscreen };
  }

  /** The browser enters or leaves full screen (Android Back leaves it too). */
  async function browserShows(element: FakeElement | null): Promise<void> {
    Object.assign(fakeDocument(), { fullscreenElement: element });
    await act(async () => {
      fireListeners(docListeners, 'fullscreenchange');
      await Promise.resolve();
    });
  }

  const labels = (card: Awaited<ReturnType<typeof mount>>): string[] =>
    card
      .all()
      .filter((el) => el.localName === 'button')
      .map((el) => el.getAttribute('aria-label') ?? el.textContent);

  it('Full screen takes the frame — never moving the iframe — and Turn, Exit and Back work', async () => {
    const { card, frame, holder, requestFullscreen } = await playDrive();
    await card.press('Full screen');
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    await browserShows(holder);
    expect(card.byTag('iframe')).toBe(frame); // the same player, never reloaded
    expect(focused.at(-1)).toBe('button:Exit full screen');
    await card.press('Turn to landscape');
    await flush();
    expect(lock).toHaveBeenLastCalledWith('landscape');
    await card.press('Turn to portrait');
    await flush();
    expect(lock).toHaveBeenLastCalledWith('portrait');
    await card.press('Exit full screen');
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    await browserShows(null);
    expect(unlock).toHaveBeenCalled(); // back to the manifest's portrait
    expect(labels(card)).not.toContain('Exit full screen');
    expect(focused.at(-1)).toBe('button:Full screen');
    expect(card.byTag('iframe')).toBe(frame);
    await card.unmount();
  });

  it('no Full screen where the browser has none; no Turn where the screen can’t be turned', async () => {
    Object.assign(fakeDocument(), { fullscreenEnabled: false });
    const plain = await playDrive();
    expect(labels(plain.card)).not.toContain('Full screen');
    await plain.card.unmount();

    Object.assign(fakeDocument(), { fullscreenEnabled: true });
    vi.stubGlobal('screen', { orientation: { unlock } }); // no lock() at all
    const { card, holder } = await playDrive();
    await card.press('Full screen');
    await browserShows(holder);
    expect(labels(card)).toContain('Exit full screen');
    expect(labels(card)).not.toContain('Turn to landscape');
    await browserShows(null);
    await card.unmount();
  });

  it('a Turn the screen refuses hides the button', async () => {
    lock.mockImplementation(() => Promise.reject(new Error('NotSupportedError')));
    const { card, holder } = await playDrive();
    await card.press('Full screen');
    await browserShows(holder);
    await card.press('Turn to landscape');
    await flush();
    expect(labels(card)).not.toContain('Turn to landscape');
    expect(labels(card)).toContain('Exit full screen');
    await browserShows(null);
    await card.unmount();
  });

  // ── Max review run 0 (fullscreen.ts) ──
  it('Drive’s own ⛶ inside ours keeps ours: no unlock, the turn kept, focus left alone (:47)', async () => {
    const { card, frame, holder } = await playDrive();
    await card.press('Full screen');
    await browserShows(holder);
    await card.press('Turn to landscape');
    await flush();
    unlock.mockClear();
    const before = focused.length;
    await browserShows(frame); // Drive's ⛶: the iframe, inside our frame, goes full screen
    expect(unlock).not.toHaveBeenCalled();
    expect(labels(card)).toContain('Turn to portrait');
    expect(focused.length).toBe(before);
    await browserShows(holder); // Drive's ⛶ again: back to our frame, still turned
    expect(labels(card)).toContain('Turn to portrait');
    await browserShows(null);
    expect(unlock).toHaveBeenCalled();
    await card.unmount();
  });

  it('a card never full screen leaves another player’s full screen and its lock alone (:51)', async () => {
    const { card } = await playDrive();
    const other = must(fakeDocument().createElement('video'), 'video');
    await browserShows(other); // a file or YouTube player's own ⛶
    await browserShows(null);
    expect(unlock).not.toHaveBeenCalled();
    await card.unmount();
  });

  it('a turn superseded mid-rotation keeps Turn; a tap while one is pending is ignored (:78)', async () => {
    let reject: (error: unknown) => void = () => undefined;
    lock.mockImplementation(
      () =>
        new Promise<void>((_resolve, rejectLock) => {
          reject = rejectLock;
        }),
    );
    const { card, holder } = await playDrive();
    await card.press('Full screen');
    await browserShows(holder);
    await card.press('Turn to landscape');
    await card.press('Turn to landscape'); // nothing changed yet: tapped again
    expect(lock).toHaveBeenCalledTimes(1);
    await act(async () => {
      reject(Object.assign(new Error('superseded'), { name: 'AbortError' }));
      await Promise.resolve();
    });
    await flush();
    expect(labels(card)).toContain('Turn to landscape');
    await browserShows(null);
    await card.unmount();
  });

  it('unmounted while full screen and turned: the screen is unlocked then (:55)', async () => {
    const { card, holder } = await playDrive();
    await card.press('Full screen');
    await browserShows(holder);
    await card.press('Turn to landscape');
    await flush();
    unlock.mockClear();
    await card.unmount(); // the video deleted on the other device, a 401…
    expect(unlock).toHaveBeenCalled();
  });

  it('hidden in an Activity while the browser left full screen: shown again, no stale bar (:44)', async () => {
    const element = (mode: 'visible' | 'hidden') => (
      <Activity mode={mode}>
        <VideoCard media={media({ provider: 'drive', url: `${DRIVE_VIEW}?t=750` })} />
      </Activity>
    );
    const card = await mount(element('visible'));
    await card.press('Play Kimura grip from 12:30');
    const holder = must(card.byTag('iframe')?.parentNode as FakeElement | null, 'frame');
    Object.assign(holder, { requestFullscreen: vi.fn(() => Promise.resolve()) });
    await card.press('Full screen');
    await browserShows(holder);
    await card.render(element('hidden'));
    // Left full screen while hidden: no listener heard it.
    Object.assign(fakeDocument(), { fullscreenElement: null });
    await card.render(element('visible'));
    expect(labels(card)).not.toContain('Exit full screen');
    await card.unmount();
  });

  it('no Turn with a mouse: desktop Chrome has lock() and refuses it (:84)', async () => {
    const fine = vi.fn((query: string) => ({
      matches: query === FINE_POINTER_QUERY,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    vi.stubGlobal('matchMedia', fine);
    Object.assign(globalThis.window, { matchMedia: fine });
    try {
      const { card, holder } = await playDrive();
      await card.press('Full screen');
      await browserShows(holder);
      expect(labels(card)).toContain('Exit full screen');
      expect(labels(card)).not.toContain('Turn to landscape');
      await browserShows(null);
      await card.unmount();
    } finally {
      Reflect.deleteProperty(globalThis.window, 'matchMedia');
    }
  });

  /** A matchMedia whose 840 px answer the test moves, firing its `change` listeners. */
  function wideMedia() {
    const state = { wide: false };
    const listeners = new Set<() => void>();
    const media = (query: string) => ({
      get matches() {
        return query === WIDE_QUERY ? state.wide : false;
      },
      addEventListener: (_type: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_type: string, fn: () => void) => listeners.delete(fn),
    });
    Object.assign(globalThis.window, { matchMedia: media });
    return {
      set: async (wide: boolean) => {
        state.wide = wide;
        await act(async () => {
          for (const fn of [...listeners]) fn();
        });
      },
      restore: () => Reflect.deleteProperty(globalThis.window, 'matchMedia'),
    };
  }

  /** What `useWideLayout` says, rendered beside the card. */
  function WideProbe() {
    return <p className="wide-probe">{useWideLayout() ? 'wide' : 'narrow'}</p>;
  }
  const probe = (card: Awaited<ReturnType<typeof mount>>): string =>
    card.all().find((el) => el.getAttribute('class') === 'wide-probe')?.textContent ?? '';

  it('the layout holds still while full screen: a Turn past 840 px swaps no tree (LibraryScreen.tsx:461)', async () => {
    const view = wideMedia();
    try {
      const card = await mount(
        <>
          <VideoCard media={media({ provider: 'drive', url: `${DRIVE_VIEW}?t=750` })} />
          <WideProbe />
        </>,
      );
      await card.press('Play Kimura grip from 12:30');
      const holder = must(card.byTag('iframe')?.parentNode as FakeElement | null, 'frame');
      Object.assign(holder, { requestFullscreen: vi.fn(() => Promise.resolve()) });
      await card.press('Full screen');
      await browserShows(holder);
      await view.set(true); // a wider window, held: the tree stays as it was
      expect(getLayoutQuery(WIDE_QUERY)).toBe(false);
      expect(probe(card)).toBe('narrow');
      await view.set(false); // leaving: the desktop restores the window first…
      await browserShows(null); // …so it reads as held: let go at once
      await view.set(true); // a real resize: followed again
      expect(getLayoutQuery(WIDE_QUERY)).toBe(true);
      expect(probe(card)).toBe('wide');
      await card.unmount();
    } finally {
      view.restore();
    }
  });

  it('leaving a TURNED screen lets the layout go only once it has turned back (B7 review round 1)', async () => {
    const turnedBack = new Set<() => void>();
    vi.stubGlobal('screen', {
      orientation: {
        lock,
        unlock,
        addEventListener: (_type: string, fn: () => void) => turnedBack.add(fn),
        removeEventListener: (_type: string, fn: () => void) => turnedBack.delete(fn),
      },
    });
    const view = wideMedia();
    try {
      const { card, holder } = await playDrive();
      await card.press('Full screen');
      await browserShows(holder);
      await card.press('Turn to landscape');
      await flush();
      await view.set(true); // landscape: 915 px wide
      await browserShows(null); // ✕: unlocked, but the screen is still landscape
      expect(unlock).toHaveBeenCalled();
      // Let go now, the Library would swap to two panes under the card.
      expect(getLayoutQuery(WIDE_QUERY)).toBe(false);
      await view.set(false); // back to portrait…
      await act(async () => {
        for (const fn of [...turnedBack]) fn(); // …the orientation's change
      });
      await view.set(true); // a real resize now: followed again
      expect(getLayoutQuery(WIDE_QUERY)).toBe(true);
      await card.unmount();
    } finally {
      view.restore();
    }
  });

  /** `screen.orientation` with `change` listeners the test fires. */
  function turningScreen() {
    const listeners = new Set<() => void>();
    vi.stubGlobal('screen', {
      orientation: {
        lock,
        unlock,
        addEventListener: (_type: string, fn: () => void) => listeners.add(fn),
        removeEventListener: (_type: string, fn: () => void) => listeners.delete(fn),
      },
    });
    return {
      change: async () => {
        await act(async () => {
          for (const fn of [...listeners]) fn();
        });
      },
    };
  }

  it('a player’s own ⛶ in a card holds the layout too: its landscape lock swaps no tree (B7 review round 2)', async () => {
    turningScreen();
    const view = wideMedia();
    try {
      const card = await mount(<VideoCard media={media()} />);
      await card.press('Play Kimura grip');
      await browserShows(must(card.byTag('iframe'), 'iframe')); // YouTube's own ⛶
      await view.set(true); // the player's landscape lock turns the phone
      expect(getLayoutQuery(WIDE_QUERY)).toBe(false);
      expect(labels(card)).not.toContain('Exit full screen'); // still not ours
      await browserShows(null); // it ends; the screen is still landscape
      expect(getLayoutQuery(WIDE_QUERY)).toBe(false);
      await view.set(false); // turned back: let go
      await view.set(true);
      expect(getLayoutQuery(WIDE_QUERY)).toBe(true);
      await card.unmount();
    } finally {
      view.restore();
    }
  });

  it('Full screen again before a turned exit let go: the new session keeps its hold (B7 review round 2)', async () => {
    const screenTurn = turningScreen();
    const view = wideMedia();
    try {
      const { card, holder } = await playDrive();
      await card.press('Full screen');
      await browserShows(holder);
      await card.press('Turn to landscape');
      await flush();
      await view.set(true);
      await browserShows(null); // ✕ while landscape: the first session's let-go waits
      await card.press('Full screen'); // again at once, the browser not answered yet
      await screenTurn.change(); // the first session's wait ends…
      await view.set(false);
      await browserShows(holder);
      await view.set(true); // …and the second session's Turn: still held
      expect(getLayoutQuery(WIDE_QUERY)).toBe(false);
      await browserShows(null);
      await view.set(false);
      await card.unmount();
    } finally {
      view.restore();
    }
  });

  it('a turn superseded by Exit, finishing landscape after it: still held until the viewport is back (B7 review round 2)', async () => {
    let finish: () => void = () => undefined;
    lock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const screenTurn = turningScreen();
    const view = wideMedia();
    try {
      const { card, holder } = await playDrive();
      await card.press('Full screen');
      await browserShows(holder);
      await card.press('Turn to landscape'); // pending: the rotation runs
      await browserShows(null); // ✕ mid-rotation
      await view.set(true); // the rotation to landscape lands after the exit
      await screenTurn.change();
      expect(getLayoutQuery(WIDE_QUERY)).toBe(false);
      finish();
      await flush();
      await view.set(false); // back to portrait: let go
      await view.set(true);
      expect(getLayoutQuery(WIDE_QUERY)).toBe(true);
      await card.unmount();
    } finally {
      view.restore();
    }
  });

  it('no turn back at all: the layout is let go after TURN_BACK_MS', async () => {
    const view = wideMedia();
    try {
      const { card, holder } = await playDrive();
      await card.press('Full screen');
      await browserShows(holder);
      await card.press('Turn to landscape');
      await flush();
      await view.set(true);
      await browserShows(null); // and the screen stays landscape (a browser tab)
      expect(getLayoutQuery(WIDE_QUERY)).toBe(false);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, TURN_BACK_MS + 50));
      });
      expect(getLayoutQuery(WIDE_QUERY)).toBe(true);
      await card.unmount();
    } finally {
      view.restore();
    }
  });

  it('Back out of Drive’s own ⛶ nested in ours, still landscape: held until the viewport is back (B7 review round 3)', async () => {
    turningScreen();
    const view = wideMedia();
    try {
      const { card, frame, holder } = await playDrive();
      await card.press('Full screen');
      await browserShows(holder);
      await browserShows(frame); // Drive's own ⛶, inside ours
      await view.set(true); // its landscape lock turns the phone
      await browserShows(null); // Back leaves both levels, the screen still landscape
      expect(getLayoutQuery(WIDE_QUERY)).toBe(false);
      await view.set(false); // turned back: let go
      await view.set(true);
      expect(getLayoutQuery(WIDE_QUERY)).toBe(true);
      await card.unmount();
    } finally {
      view.restore();
    }
  });

  it('a refused Full screen lets the layout go at once', async () => {
    const view = wideMedia();
    try {
      const { card, holder } = await playDrive();
      Object.assign(holder, {
        requestFullscreen: vi.fn(() => Promise.reject(new Error('denied'))),
      });
      await card.press('Full screen');
      await flush();
      await view.set(true);
      expect(getLayoutQuery(WIDE_QUERY)).toBe(true);
      await card.unmount();
    } finally {
      view.restore();
    }
  });

  it('a player’s own full screen on a card that is not ours stays the player’s (B7 review round 1)', async () => {
    const card = await mount(<VideoCard media={media()} />);
    await card.press('Play Kimura grip');
    const before = focused.length;
    await browserShows(must(card.byTag('iframe'), 'iframe')); // YouTube's own ⛶
    expect(labels(card)).not.toContain('Exit full screen');
    expect(focused.slice(before)).not.toContain('button:Exit full screen');
    await browserShows(null);
    expect(unlock).not.toHaveBeenCalled();
    await card.unmount();
  });

  it('only Drive offers it: YouTube and files keep their own players’ full screen', async () => {
    const card = await mount(<VideoCard media={media()} />);
    await card.press('Play Kimura grip');
    expect(labels(card)).not.toContain('Full screen');
    await card.unmount();
  });
});

describe('the edit form', () => {
  const inputs = (card: Awaited<ReturnType<typeof mount>>): FakeElement[] =>
    card.all().filter((el) => el.localName === 'input');
  const valueOf = (el: FakeElement): unknown =>
    (el as unknown as { value?: unknown }).value ?? el.getAttribute('value');
  const type = async (card: Awaited<ReturnType<typeof mount>>, el: FakeElement, value: string) =>
    card.call(el, 'onChange', { target: { value } });
  const submit = async (card: Awaited<ReturnType<typeof mount>>) =>
    card.call(
      must(
        card.all().find((el) => el.localName === 'form'),
        'form',
      ),
      'onSubmit',
      { preventDefault: () => undefined },
    );

  it('a bad start is refused before any write; Save writes the label and the start', async () => {
    const card = await mount(<VideoCard media={media({ url: `${YT}&t=750` })} />);
    await card.press('Edit video');
    expect(card.button('Edit video').getAttribute('aria-expanded')).toBe('true');
    const [title, start] = inputs(card);
    expect(valueOf(must(title, 'title'))).toBe('Kimura grip');
    expect(valueOf(must(start, 'start'))).toBe('12:30');
    await type(card, must(start, 'start'), '1.5');
    await submit(card);
    expect(edits.calls).toEqual([]);
    expect(card.text()).toContain('Use a time like 1:30, 90 or 1m30s.');
    await type(card, must(title, 'title'), 'Grip break');
    await type(card, must(start, 'start'), '13.05');
    await submit(card);
    await flush();
    expect(edits.calls).toEqual([[ID, { title: 'Grip break', startSeconds: 785 }]]);
    expect(toasts.at(-1)?.message).toBe('Video updated');
    expect(card.all().some((el) => el.localName === 'form')).toBe(false);
    await card.unmount();
  });

  it('Ctrl or ⌘ + Enter in it is its own Save, not that of the editor around it (review 2026-12-30)', async () => {
    const card = await mount(<VideoCard media={media({ url: `${YT}&t=750` })} />);
    await card.press('Edit video');
    await type(card, must(inputs(card)[0], 'title'), 'Grip break');
    const form = must(
      card.all().find((el) => el.localName === 'form'),
      'form',
    );
    const [preventDefault, stopPropagation] = [vi.fn(), vi.fn()];
    const chord = { key: 'Enter', ctrlKey: false, metaKey: true, preventDefault, stopPropagation };
    await card.call(form, 'onKeyDown', { ...chord, nativeEvent: { isComposing: false } });
    await flush();
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(edits.calls).toEqual([[ID, { title: 'Grip break' }]]);
    expect(card.all().some((el) => el.localName === 'form')).toBe(false);
    await card.unmount();
  });

  it('an empty start clears it; Escape cancels without a write and keeps the sheet open', async () => {
    const card = await mount(<VideoCard media={media({ url: `${YT}&t=750` })} />);
    await card.press('Edit video');
    await type(card, must(inputs(card)[1], 'start'), '');
    await submit(card);
    await flush();
    // Only what the user changed is written: the label stayed as it was.
    expect(edits.calls).toEqual([[ID, { startSeconds: null }]]);

    await card.press('Edit video');
    const stop = vi.fn();
    await card.call(
      must(
        card.all().find((el) => el.localName === 'form'),
        'form',
      ),
      'onKeyDown',
      { key: 'Escape', preventDefault: () => undefined, stopPropagation: stop },
    );
    expect(stop).toHaveBeenCalledTimes(1);
    expect(card.all().some((el) => el.localName === 'form')).toBe(false);
    expect(edits.calls).toHaveLength(1);
    await card.unmount();
  });

  it('a label saved after "Start here" keeps the new start: an untouched box is not written', async () => {
    const row = media({ url: `${YT}&t=750` });
    const card = await mount(<VideoCard media={row} />);
    await card.press('Play Kimura grip from 12:30');
    const frame = must(card.byTag('iframe'), 'iframe');
    const player = { postMessage: vi.fn() };
    Object.assign(frame, { contentWindow: player });
    await card.call(frame, 'onLoad');
    // Edit opens (its box reads 12:30) while the video plays on…
    await card.press('Edit video');
    await post(YT_EMBED_ORIGIN, player, delivery(767.6));
    await card.press('Start here');
    await flush();
    // …the live query hands the card its new url: the chip reads 12:47.
    await card.render(<VideoCard media={{ ...row, url: `${YT}&t=767` }} />);
    expect(card.text()).toContain('12:47');
    await type(card, must(inputs(card)[0], 'title'), 'Grip break');
    await submit(card);
    await flush();
    expect(edits.calls).toEqual([
      [ID, { startSeconds: 767 }],
      [ID, { title: 'Grip break' }],
    ]);
    await card.unmount();
  });

  it('an untouched box shows the live start and label; a start typed back to an older one is written', async () => {
    const row = media({ url: `${YT}&t=750` });
    const card = await mount(<VideoCard media={row} />);
    await card.press('Play Kimura grip from 12:30');
    const frame = must(card.byTag('iframe'), 'iframe');
    const player = { postMessage: vi.fn() };
    Object.assign(frame, { contentWindow: player });
    await card.call(frame, 'onLoad');
    await card.press('Edit video');
    await post(YT_EMBED_ORIGIN, player, delivery(767.6));
    await card.press('Start here');
    await flush();
    // "Start here" and a rename pulled from the other device, the form standing open.
    await card.render(
      <VideoCard media={{ ...row, url: `${YT}&t=767`, title: 'Grip break (desktop)' }} />,
    );
    expect(valueOf(must(inputs(card)[0], 'title'))).toBe('Grip break (desktop)');
    expect(valueOf(must(inputs(card)[1], 'start'))).toBe('12:47');
    // The user takes the start back to 12:30, by typing it.
    await type(card, must(inputs(card)[1], 'start'), '13:00');
    await type(card, must(inputs(card)[1], 'start'), '12:30');
    await submit(card);
    await flush();
    expect(edits.calls).toEqual([
      [ID, { startSeconds: 767 }],
      [ID, { startSeconds: 750 }],
    ]);
    await card.unmount();
  });

  it('Save with nothing changed writes nothing and closes', async () => {
    const card = await mount(<VideoCard media={media({ url: `${YT}&t=750` })} />);
    await card.press('Edit video');
    await type(card, must(inputs(card)[1], 'start'), '12.30'); // the same time, typed again
    await submit(card);
    await flush();
    expect(edits.calls).toEqual([]);
    expect(card.all().some((el) => el.localName === 'form')).toBe(false);
    await card.unmount();
  });

  it('a link card edits its label only', async () => {
    const card = await mount(
      <VideoCard media={media({ provider: 'link', url: 'https://vimeo.com/12345', title: '' })} />,
    );
    await card.press('Edit video');
    expect(inputs(card)).toHaveLength(1);
    await type(card, must(inputs(card)[0], 'title'), 'Seminar');
    await submit(card);
    await flush();
    expect(edits.calls).toEqual([[ID, { title: 'Seminar' }]]);
    await card.unmount();
  });
});
