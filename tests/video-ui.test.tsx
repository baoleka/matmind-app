/**
 * Video UI components: every card is derived from its stored url alone
 * (videoCardModel), a facade renders NO iframe or <video> until tapped, the
 * start chip and the Open link carry the start, external cards are safe
 * anchors, the add form's helpers (start prefill, the line, the plan), and
 * YouTube's postMessage reader.
 * video.css (P4-T7, phase4 spec §6.1 / §4.4 H-9): v2 token names only, every
 * one declared outside the compat block, each font-size paired with its
 * line-height, and the card controls' hover rules only under (hover: hover).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { videoRowDetail } from '../src/app/screens/library/VideoManager';
import type { MediaRow } from '../src/shared/types';
import { VideoCard } from '../src/app/ui/video/VideoCard';
import { captureBannerTitle, PROBLEM_COPY, VIDEO_COPY } from '../src/app/ui/video/videoCopy';
import {
  addedMessage,
  addFormLine,
  addVideoError,
  DRIVE_EMBED_HONOURS_START,
  DRIVE_COMPACT_WIDTH,
  DRIVE_PHONE_WIDTH,
  DRIVE_TALL_RATIO,
  driveFit,
  nextStartBox,
  planAdd,
  playerSrc,
  startBoxEnabled,
  startTextError,
  videoCardModel,
} from '../src/app/ui/video/videoUiLogic';
import { parseYoutubeMessage, readYoutubeTime } from '../src/app/ui/video/youtubeClock';
import { parseVideoUrl } from '../src/shared/video';
import { cascadedValue } from './helpers/cssCascade';
import { code } from './helpers/staticImports';

const NOW = '2026-08-24T10:00:00.000Z';
const YT_ID = 'dQw4w9WgXcQ';
const YT_EMBED = `https://www.youtube-nocookie.com/embed/${YT_ID}?autoplay=1&playsinline=1&rel=0`;
const DRIVE_ID = '3jj_kqd3EaacrUfL6S2GIdZLJpuBs4a57';
const DRIVE_VIEW = `https://drive.google.com/file/d/${DRIVE_ID}/view`;
const DRIVE_PREVIEW = `https://drive.google.com/file/d/${DRIVE_ID}/preview`;
const FILE = 'https://cdn.example.com/clips/half%20guard%20sweep.mp4';

function mediaRow(overrides: Partial<MediaRow> = {}): MediaRow {
  return {
    id: '01J0000000000000000000010',
    owner_kind: 'technique',
    owner_id: 'entry_to_slx',
    provider: 'youtube',
    provider_id: YT_ID,
    url: `https://www.youtube.com/watch?v=${YT_ID}`,
    title: 'SLX entry detail',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    ...overrides,
  };
}

describe('videoCardModel: derived from the stored url, never from provider', () => {
  it('YouTube: player, thumbnail, start and the Open link at the start', () => {
    const model = videoCardModel(
      mediaRow({ url: `https://www.youtube.com/watch?v=${YT_ID}&t=750` }),
    );
    expect(model).toMatchObject({
      kind: 'youtube',
      label: 'SLX entry detail',
      source: 'YouTube',
      start: 750,
      canStart: true,
      reportsTime: true,
      playsFromStart: true,
      openUrl: `https://www.youtube.com/watch?v=${YT_ID}&t=750`,
      openLabel: 'Open in YouTube',
      thumbnailUrl: `https://i.ytimg.com/vi/${YT_ID}/hqdefault.jpg`,
    });
    // The time channel is added at the tap, with the page's origin.
    expect(playerSrc(model, 'https://matmind.test')).toBe(
      `${YT_EMBED}&start=750&enablejsapi=1&origin=https%3A%2F%2Fmatmind.test`,
    );
    expect(playerSrc(model, null)).toBe(`${YT_EMBED}&start=750`);
  });

  it('a stored provider that disagrees with the url is ignored (the url decides)', () => {
    const model = videoCardModel(mediaRow({ provider: 'instagram', provider_id: 'x' }));
    expect(model.kind).toBe('youtube');
    expect(playerSrc(model, null)).toBe(YT_EMBED);
  });

  it('Google Drive: the /preview player plays from the start; no "Start here"; a plain "Open in Drive"', () => {
    const model = videoCardModel(
      mediaRow({ provider: 'drive', provider_id: DRIVE_ID, url: `${DRIVE_VIEW}?t=750`, title: '' }),
    );
    expect(model).toMatchObject({
      kind: 'drive',
      label: 'Google Drive video',
      source: 'Google Drive',
      start: 750,
      canStart: true,
      reportsTime: false,
      openUrl: `${DRIVE_VIEW}?t=750`,
      thumbnailUrl: null,
    });
    expect(playerSrc(model, 'https://matmind.test')).toBe(`${DRIVE_PREVIEW}?t=750`);
    // Drive's player seeks to t= (the owner's phone and a headless probe,
    // 2026-10-29). Its link promises no time: on Android it opens the Drive
    // app, which ignores t=, and a link through Chrome (an Android intent)
    // did not open at the time on the owner's phone either (2026-10-29).
    expect(DRIVE_EMBED_HONOURS_START).toBe(true);
    expect(model.playsFromStart).toBe(true);
    expect(model.openLabel).toBe('Open in Drive');
  });

  it('a video file: the native player, its file name as the default label', () => {
    const model = videoCardModel(
      mediaRow({ provider: 'file', provider_id: FILE, url: `${FILE}#t=90`, title: '  ' }),
    );
    expect(model).toMatchObject({
      kind: 'file',
      label: 'half guard sweep.mp4',
      source: 'Video file',
      start: 90,
      reportsTime: true,
      playsFromStart: true,
      openLabel: 'Open file',
    });
    expect(playerSrc(model, 'https://matmind.test')).toBe(`${FILE}#t=90`);
  });

  it('Instagram: external, no player, no start, the provider label', () => {
    const model = videoCardModel(
      mediaRow({
        provider: 'instagram',
        provider_id: 'Cxyz123AbCd',
        url: 'https://www.instagram.com/reel/Cxyz123AbCd/',
        title: '',
      }),
    );
    expect(model).toMatchObject({
      kind: 'external',
      label: 'Instagram video',
      hint: 'Opens in Instagram',
      canStart: false,
      thumbnailUrl: null,
    });
    expect(playerSrc(model, null)).toBeNull();
  });

  it('another link: external, named by its host, the title moving the host to the hint', () => {
    const untitled = videoCardModel(
      mediaRow({ provider: 'link', url: 'https://www.tiktok.com/@coach/video/1', title: '' }),
    );
    expect(untitled).toMatchObject({
      kind: 'external',
      label: 'tiktok.com',
      hint: 'Opens in a new tab',
    });
    const titled = videoCardModel(
      mediaRow({ provider: 'link', url: 'https://www.tiktok.com/@coach/video/1', title: 'Grip' }),
    );
    expect(titled.hint).toBe('tiktok.com · opens in a new tab');
  });

  it('a url this version cannot read: a static card, no link at all', () => {
    const model = videoCardModel(mediaRow({ provider: 'vimeo', url: 'javascript:alert(1)' }));
    expect(model).toMatchObject({ kind: 'static', openUrl: null, hint: VIDEO_COPY.cantOpen });
    expect(
      renderToStaticMarkup(<VideoCard media={mediaRow({ url: 'javascript:alert(1)' })} />),
    ).not.toContain('href');
  });
});

describe('VideoCard markup', () => {
  it('youtube facade renders a button with thumbnail and NO iframe', () => {
    const html = renderToStaticMarkup(<VideoCard media={mediaRow()} />);
    expect(html).toContain('v-facade');
    expect(html).toContain(`i.ytimg.com/vi/${YT_ID}`);
    expect(html).not.toContain('<iframe');
  });

  it('the thumbnail is a CORS request, so the service worker’s yt-thumbs cache can keep it (max review run 5, vite.config.ts:236)', () => {
    // A plain <img> is a no-cors request: its opaque response (status 0) is
    // one Workbox's CacheFirst never stores, so the cache stayed empty and
    // cards lost their thumbnails offline. i.ytimg.com answers
    // `access-control-allow-origin: *` (checked 2026-10-31).
    const html = renderToStaticMarkup(<VideoCard media={mediaRow()} />);
    const img = /<img[^>]*>/u.exec(html)?.[0] ?? '';
    expect(img).toContain('src="https://i.ytimg.com/');
    expect(img).toContain('crossorigin="anonymous"');
    const config = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
    expect(config).toContain("cacheName: 'yt-thumbs'");
    expect(config).toContain("handler: 'CacheFirst'");
  });

  it.each([
    ['drive', `${DRIVE_VIEW}?t=750`],
    ['file', `${FILE}#t=90`],
  ])('a %s facade renders a placeholder and no player before the tap', (provider, url) => {
    const html = renderToStaticMarkup(<VideoCard media={mediaRow({ provider, url })} />);
    expect(html).toContain('v-facade__placeholder');
    expect(html).not.toContain('<iframe');
    expect(html).not.toContain('<video');
  });

  it('the start chip, the Edit button and the Open link at the start', () => {
    const html = renderToStaticMarkup(
      <VideoCard media={mediaRow({ url: `https://www.youtube.com/watch?v=${YT_ID}&t=750` })} />,
    );
    expect(html).toContain('<span class="k-visually-hidden">Starts at </span>');
    expect(html).toContain('<span class="k-num">12:30</span>');
    // Its name shows to a pointer too: a pencil alone does not say what it edits.
    expect(html).toContain('aria-label="Edit video" title="Edit video" aria-expanded="false"');
    expect(html).toContain('aria-label="Play SLX entry detail from 12:30"');
    expect(html).toContain(`href="https://www.youtube.com/watch?v=${YT_ID}&amp;t=750"`);
    expect(html).toContain('target="_blank" rel="noopener noreferrer"');
    // "Start here" appears only while a player reports its time.
    expect(html).not.toContain('Start here');
  });

  it('a Drive card plays from its start, in a box tall enough for Drive’s controls; its link promises no time', () => {
    const html = renderToStaticMarkup(
      <VideoCard media={mediaRow({ provider: 'drive', url: `${DRIVE_VIEW}?t=750` })} />,
    );
    expect(html).toContain('aria-label="Play SLX entry detail from 12:30"');
    expect(html).toContain('class="v-facade v-facade--drive"');
    expect(html).toContain('>Open in Drive<');
    expect(html).not.toContain('Open in Drive at');
    expect(html).toContain(`href="${DRIVE_VIEW}?t=750"`);
    // Only Drive's box is held taller; a YouTube facade keeps plain 16:9.
    expect(renderToStaticMarkup(<VideoCard media={mediaRow()} />)).toContain('class="v-facade"');
  });

  it('instagram card is an external anchor with noopener noreferrer', () => {
    const html = renderToStaticMarkup(
      <VideoCard
        media={mediaRow({
          provider: 'instagram',
          provider_id: 'Cxyz123AbCd',
          url: 'https://www.instagram.com/reel/Cxyz123AbCd/',
        })}
      />,
    );
    expect(html).toContain('href="https://www.instagram.com/reel/Cxyz123AbCd/"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain('<iframe');
    expect(html).toContain('aria-label="Edit video"');
  });
});

describe('the add form', () => {
  it('addVideoError: empty, not a link, a cut-off id; any other link passes', () => {
    expect(addVideoError('')).toBe('Paste a video link first.');
    expect(addVideoError('kimura grip')).toBe(PROBLEM_COPY['not-a-link']);
    expect(addVideoError('1:30')).toBe(PROBLEM_COPY['not-a-link']);
    expect(addVideoError('https://youtu.be/dQw4w9WgXc')).toBe(PROBLEM_COPY['youtube-id']);
    expect(addVideoError('https://drive.google.com/file/d/abc/view')).toBe(
      PROBLEM_COPY['drive-id'],
    );
    expect(addVideoError('https://vimeo.com/123')).toBeNull();
    expect(addVideoError(`https://youtu.be/${YT_ID}`)).toBeNull();
    expect(addVideoError(`${DRIVE_VIEW}?usp=sharing`)).toBeNull();
  });

  it('a timed link fills the start box; a typed start survives the next paste; clearing re-arms it', () => {
    let box = nextStartBox({ text: '', fromUser: false }, `https://youtu.be/${YT_ID}?t=90`);
    expect(box).toEqual({ text: '1:30', fromUser: false });
    box = nextStartBox(box, `${DRIVE_VIEW}?t=10m44s`);
    expect(box).toEqual({ text: '10:44', fromUser: false });
    box = nextStartBox(box, `${DRIVE_VIEW}`);
    expect(box).toEqual({ text: '', fromUser: false });
    const typed = { text: '2:00', fromUser: true };
    expect(nextStartBox(typed, `https://youtu.be/${YT_ID}?t=90`)).toBe(typed);
    expect(nextStartBox({ text: ' ', fromUser: true }, `https://youtu.be/${YT_ID}?t=90`)).toEqual({
      text: '1:30',
      fromUser: false,
    });
    // A link that can't start at a time never fills it.
    expect(nextStartBox({ text: '', fromUser: false }, 'https://vimeo.com/1#t=90s').text).toBe('');
  });

  it('the start box is off only for a link that cannot start at a time', () => {
    expect(startBoxEnabled('')).toBe(true);
    expect(startBoxEnabled('half guard')).toBe(true);
    expect(startBoxEnabled(`https://youtu.be/${YT_ID}`)).toBe(true);
    expect(startBoxEnabled(FILE)).toBe(true);
    expect(startBoxEnabled('https://www.instagram.com/reel/Cxyz123AbCd/')).toBe(false);
    expect(startBoxEnabled('https://www.tiktok.com/@coach/video/1')).toBe(false);
  });

  it('the line says what the link is and where it plays', () => {
    expect(addFormLine('', '')).toBeNull();
    expect(addFormLine('kimura', '')).toBeNull();
    expect(addFormLine(`https://youtu.be/${YT_ID}`, '12:30')).toBe('YouTube · starts at 12:30');
    expect(addFormLine(`https://youtu.be/${YT_ID}`, '')).toBe('YouTube · plays here');
    expect(addFormLine(`https://youtu.be/${YT_ID}`, '0:00')).toBe('YouTube · plays here');
    expect(addFormLine(`https://youtu.be/${YT_ID}`, 'abc')).toBe('YouTube · plays here');
    expect(addFormLine(DRIVE_VIEW, '90')).toBe('Google Drive · starts at 1:30');
    expect(addFormLine(FILE, '')).toBe('Video file · plays here');
    expect(addFormLine('https://www.instagram.com/reel/Cxyz123AbCd/', '')).toBe(
      'Instagram · opens in Instagram',
    );
    expect(addFormLine('https://www.tiktok.com/@coach/video/1', '1:30')).toBe(
      'tiktok.com · opens in a new tab',
    );
  });

  it('planAdd: the box decides the start; a bad time or link is refused with its field', () => {
    const timed = planAdd(`https://youtu.be/${YT_ID}?t=90`, '12:30');
    expect(timed).toEqual({
      ok: true,
      video: parseVideoUrl(`https://www.youtube.com/watch?v=${YT_ID}&t=750`),
    });
    expect(planAdd(`https://youtu.be/${YT_ID}?t=90`, '')).toEqual({
      ok: true,
      video: parseVideoUrl(`https://www.youtube.com/watch?v=${YT_ID}`),
    });
    expect(planAdd(`${DRIVE_VIEW}?usp=sharing`, '12.30')).toMatchObject({
      ok: true,
      video: { canonicalUrl: `${DRIVE_VIEW}?t=750` },
    });
    expect(planAdd(FILE, '1m')).toMatchObject({
      ok: true,
      video: { canonicalUrl: `${FILE}#t=60` },
    });
    expect(planAdd(`https://youtu.be/${YT_ID}`, '1.5')).toEqual({
      ok: false,
      field: 'start',
      message: VIDEO_COPY.timeFormat,
    });
    expect(planAdd('nope', '1:30')).toEqual({
      ok: false,
      field: 'link',
      message: PROBLEM_COPY['not-a-link'],
    });
    // A link that can't start at a time ignores the box.
    expect(planAdd('https://www.tiktok.com/@coach/video/1', 'abc')).toMatchObject({
      ok: true,
      video: { provider: 'link' },
    });
  });

  it('startTextError, the toast and the Capture banner', () => {
    expect(startTextError('')).toBeNull();
    expect(startTextError('12:30')).toBeNull();
    expect(startTextError('noon')).toBe(VIDEO_COPY.timeFormat);
    const timed = parseVideoUrl(`https://youtu.be/${YT_ID}?t=90`);
    const plain = parseVideoUrl(FILE);
    if (timed === null || plain === null) throw new Error('fixtures parse');
    expect(addedMessage(timed)).toBe('Video added · starts at 1:30');
    expect(addedMessage(plain, 'Video attached to Kimura')).toBe('Video attached to Kimura');
    expect(captureBannerTitle(timed)).toBe('YouTube video detected');
    expect(captureBannerTitle(plain)).toBe('Video file detected');
    const drive = parseVideoUrl(DRIVE_VIEW);
    if (drive === null) throw new Error('fixture parses');
    expect(captureBannerTitle(drive)).toBe('Google Drive video detected');
  });

  it('the editor row says where the link plays and from when, never the raw url', () => {
    const model = videoCardModel(mediaRow({ provider: 'drive', url: `${DRIVE_VIEW}?t=750` }));
    expect(videoRowDetail(model, `${DRIVE_VIEW}?t=750`)).toBe('Google Drive · 12:30');
    const plain = videoCardModel(mediaRow());
    expect(videoRowDetail(plain, plain.openUrl ?? '')).toBe('YouTube');
    const unread = videoCardModel(mediaRow({ url: 'vimeo:1' }));
    expect(videoRowDetail(unread, 'vimeo:1')).toBe('vimeo:1');
  });
});

describe('driveFit: which Drive layout a frame gets, zoomed onto it', () => {
  it('the square card gets Drive’s compact layout at 576 px: the picture clear, the controls under it', () => {
    expect(DRIVE_COMPACT_WIDTH).toBe(576);
    expect(driveFit(360, 360)).toEqual({ width: 576, height: 576, scale: 0.625 });
    const card = driveFit(358.4, 358.4);
    expect(card?.width).toBe(576);
    expect(card?.height).toBeCloseTo(576, 9);
    expect(card?.scale).toBeCloseTo(358.4 / 576, 12);
    // A card between Drive's two widths still gets the compact one.
    const wide = driveFit(500, 500);
    expect(wide?.width).toBe(576);
    expect(wide?.scale).toBeCloseTo(500 / 576, 12);
  });

  it('a tall frame (our Full screen on a phone) keeps Drive’s phone layout at 480 px: big controls under the picture', () => {
    expect(DRIVE_PHONE_WIDTH).toBe(480);
    expect(DRIVE_TALL_RATIO).toBe(1.85);
    expect(driveFit(360, 780)).toEqual({ width: 480, height: 1040, scale: 0.75 });
    // The line between the two: 1.85 times as tall as wide.
    expect(driveFit(360, 665)?.width).toBe(576);
    expect(driveFit(360, 666)?.width).toBe(480);
  });

  it('a square rounded a fraction wider than tall still fits, and Drive still gets a square', () => {
    // Drive picks its landscape layout (play/pause below the edge) the moment
    // its page is wider than tall, so the player stays at least as tall as wide.
    const rounded = driveFit(358.4, 358);
    expect(rounded?.width).toBe(576);
    expect(rounded?.height).toBe(576);
    expect(rounded?.scale).toBeCloseTo(358.4 / 576, 12);
    // A truly wide frame is still left alone.
    expect(driveFit(358.4, 357)).toBeNull();
  });

  it('a frame already that wide, a wider-than-tall frame or an unmeasured one is left alone', () => {
    expect(driveFit(576, 576)).toBeNull();
    expect(driveFit(600, 600)).toBeNull();
    // Tall and already 480 px wide: Drive lays it out itself.
    expect(driveFit(500, 1000)).toBeNull();
    // The desktop's 16:9 card (Drive's desktop player) and a turned Full screen.
    expect(driveFit(358, 300)).toBeNull();
    expect(driveFit(915, 412)).toBeNull();
    expect(driveFit(0, 0)).toBeNull();
  });
});

describe('parseYoutubeMessage / readYoutubeTime (the player’s postMessage wire)', () => {
  const wire = (value: unknown): string => JSON.stringify(value);

  it('reads the time, state and video id a delivery carries', () => {
    expect(
      parseYoutubeMessage(
        wire({
          event: 'infoDelivery',
          info: { currentTime: 767.4, playerState: 1, videoData: { video_id: YT_ID } },
        }),
      ),
    ).toEqual({ event: 'infoDelivery', currentTime: 767.4, playerState: 1, videoId: YT_ID });
    expect(readYoutubeTime(wire({ event: 'initialDelivery', info: { currentTime: 12 } }))).toBe(12);
    expect(parseYoutubeMessage(wire({ event: 'onStateChange', info: 2 }))?.playerState).toBe(2);
  });

  it.each([
    ['an object, not a string', { event: 'infoDelivery', info: { currentTime: 1 } }],
    ['not JSON', 'hello'],
    ['no event', wire({ info: { currentTime: 1 } })],
    ['a huge string', 'x'.repeat(1_000_001)],
  ])('ignores %s', (_why, data) => {
    expect(parseYoutubeMessage(data)).toBeNull();
  });

  it('an empty video id is read as it comes: a video that is not the card’s', () => {
    const message = parseYoutubeMessage(
      wire({ event: 'infoDelivery', info: { currentTime: 3, videoData: { video_id: '' } } }),
    );
    expect(message?.videoId).toBe('');
    expect(message?.currentTime).toBe(3);
  });

  it('a time that is negative, not finite or not a number is no time', () => {
    for (const currentTime of [-1, 'NaN', null, '12']) {
      expect(readYoutubeTime(wire({ event: 'infoDelivery', info: { currentTime } }))).toBeNull();
    }
    expect(readYoutubeTime(wire({ event: 'onReady', info: { currentTime: 5 } }))).toBeNull();
  });
});

// ─── video.css (P4-T7): alias sweep, type pairs, hover guard ──────────────────

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel: string): string => readFileSync(join(ROOT, 'src', rel), 'utf8');
const VIDEO_CSS = readSrc('app/ui/video/video.css');
/** video.css without its comments (prose may say "hover" or quote a rule). */
const VIDEO_CODE = code(VIDEO_CSS, 'video.css');

/** Brace-matched bodies of every block whose prelude is `prelude`. */
function blocksOf(css: string, prelude: string): string[] {
  const bodies: string[] = [];
  for (let at = css.indexOf(prelude); at >= 0; at = css.indexOf(prelude, at + 1)) {
    const open = css.indexOf('{', at);
    let depth = 0;
    for (let i = open; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}' && --depth === 0) {
        bodies.push(css.slice(open + 1, i));
        break;
      }
    }
  }
  return bodies;
}

describe('video.css after the alias sweep (phase4 spec §6.1)', () => {
  it('references v2 tokens only: each var() is declared in tokens.css outside the compat block', () => {
    const tokens = readSrc('app/ui/tokens.css');
    const start = tokens.indexOf('/* ── compat');
    const v2 =
      start < 0 ? tokens : tokens.slice(0, start) + tokens.slice(tokens.indexOf('\n}', start));
    const declared = new Set([...v2.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((m) => m[1]));
    const used = [...new Set([...VIDEO_CSS.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]))];
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((name) => !declared.has(name))).toEqual([]);
  });

  it('"Open in…" has the weight of the app’s other links', () => {
    const link = (css: string, name: string): string | null =>
      cascadedValue(css, 'font-weight', { tag: 'a', classes: [name] });
    expect(link(VIDEO_CSS, 'v-open')).toBe('600');
    expect(link(readSrc('app/ui/tokens.css'), 'k-link')).toBe('600');
  });

  it('the video components reference no legacy alias either', () => {
    const alias =
      /var\(--(?:text|muted|faint|surface-[23]|space-\d+|radius-[a-z]+|fs-(?:xs|sm|md|lg|xl)|touch-target)\)/;
    for (const rel of [
      'app/ui/video/video.css',
      'app/ui/video/AddVideoField.tsx',
      'app/ui/video/VideoCard.tsx',
      'app/ui/video/VideoEditForm.tsx',
      'app/ui/video/VideoList.tsx',
      'app/ui/video/VideoPlayer.tsx',
    ]) {
      expect(alias.test(readSrc(rel)), rel).toBe(false);
    }
  });

  it('every font-size is followed by the line-height of the same type step', () => {
    const lines = VIDEO_CODE.split('\n');
    const sizes = lines.flatMap((line, i) => (/^\s*font-size:/.test(line) ? [i] : []));
    expect(sizes.length).toBeGreaterThan(0);
    for (const i of sizes) {
      const step = /font-size: var\(--fs-([a-z]+)\);/.exec(lines[i] ?? '')?.[1];
      expect(step, lines[i]).toBeDefined();
      expect(lines[i + 1]?.trim(), lines[i]).toBe(`line-height: var(--lh-${step});`);
    }
  });

  it('the external card keeps a 48 px tap target', () => {
    const rule = /\.v-card--external \{([^}]*)\}/.exec(VIDEO_CODE)?.[1] ?? '';
    expect(rule).toContain('min-height: var(--touch);');
  });

  it('Drive’s facade and frame are at least 300 px tall (below that Drive cuts its controls)', () => {
    const rule = /\.v-facade--drive,\s*\.v-frame--drive \{([^}]*)\}/.exec(VIDEO_CODE)?.[1] ?? '';
    expect(rule).toContain('min-height: 300px;');
  });

  it('on a touch screen Drive’s box is square: wider than tall, Drive’s phone player drops its play/pause below the edge', () => {
    const touch = blocksOf(VIDEO_CODE, '@media (hover: none)').join('\n');
    expect(touch).toMatch(/\.v-facade--drive,\s*\.v-frame--drive \{\s*aspect-ratio: 1 \/ 1;\s*\}/);
  });
});

describe('video.css hover (phase4 spec §4.4 H-1 / H-9)', () => {
  const hoverBlocks = blocksOf(VIDEO_CODE, '@media (hover: hover)');

  it('every :hover rule sits inside @media (hover: hover)', () => {
    const outside = hoverBlocks.reduce((css, body) => css.replace(body, ''), VIDEO_CODE);
    expect(VIDEO_CODE).toContain(':hover');
    expect(outside).not.toContain(':hover');
  });

  it('the card controls react to a hovering pointer: the external card and the play facade', () => {
    const hover = hoverBlocks.join('\n');
    expect(hover).toMatch(/\.v-card--external:hover \{\s*background: var\(--raise\);/);
    expect(hover).toMatch(/\.v-facade:hover \.v-facade__disc \{\s*background: color-mix\(/);
  });

  it('hover transitions ride --dur-fast (zeroed by both reduced-motion switches) and animate colour only', () => {
    const transitions = [...hoverBlocks.join('\n').matchAll(/transition:([^;]+);/g)].map((m) =>
      (m[1] ?? '').trim(),
    );
    expect(transitions.length).toBeGreaterThan(0);
    for (const value of transitions) {
      expect(value).toBe('background var(--dur-fast) var(--ease-out)');
    }
  });
});
