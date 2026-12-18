/**
 * Video link parser (shared/video.ts): YouTube / Instagram / Drive / file /
 * other-link classification, start times carried in the canonical url,
 * rejections, embed/thumbnail derivation, the add form's typo check, and
 * free-text extraction.
 */
import { describe, expect, it } from 'vitest';
import {
  canStart,
  checkVideoUrl,
  DETECTED_PROVIDERS,
  driveEmbedUrl,
  extractVideoMatch,
  extractVideoUrl,
  normalizeStart,
  parseStartParam,
  parseVideoUrl,
  START_MAX_SECONDS,
  VIDEO_URL_MAX,
  youtubeEmbedUrl,
  youtubeThumbnailUrl,
  type ParsedVideo,
  type VideoMatch,
} from '../src/shared/video';
import { isStorableVideoUrl } from '../src/shared/videoUrl';

const YT_ID = 'dQw4w9WgXcQ';
const YT_WATCH = `https://www.youtube.com/watch?v=${YT_ID}`;
/** The owner's example file (2026-10-29). */
const DRIVE_ID = '3jj_kqd3EaacrUfL6S2GIdZLJpuBs4a57';
const DRIVE_VIEW = `https://drive.google.com/file/d/${DRIVE_ID}/view`;

function parsed(url: string): ParsedVideo {
  const result = parseVideoUrl(url);
  if (result === null) throw new Error(`expected ${url} to parse`);
  return result;
}

describe('parseVideoUrl — YouTube', () => {
  const accepted = [
    YT_WATCH,
    `https://youtube.com/watch?v=${YT_ID}`,
    `https://m.youtube.com/watch?v=${YT_ID}`,
    `https://music.youtube.com/watch?v=${YT_ID}`,
    `https://youtu.be/${YT_ID}`,
    `https://youtu.be/${YT_ID}?si=AbCdEf123`,
    `https://www.youtube.com/shorts/${YT_ID}`,
    `https://youtube.com/shorts/${YT_ID}?feature=share`,
    `https://www.youtube.com/embed/${YT_ID}`,
    `https://www.youtube-nocookie.com/embed/${YT_ID}`,
    `https://www.youtube.com/live/${YT_ID}`,
    `https://www.youtube.com/v/${YT_ID}`,
    `http://www.youtube.com/watch?v=${YT_ID}`,
    `youtu.be/${YT_ID}`, // scheme-less paste
    `www.youtube.com/watch?v=${YT_ID}`,
    `HTTPS://WWW.YOUTUBE.COM/watch?v=${YT_ID}`,
  ];

  it.each(accepted)('accepts %s', (url) => {
    const video = parsed(url);
    expect(video.provider).toBe('youtube');
    expect(video.providerId).toBe(YT_ID);
    expect(video.canonicalUrl).toBe(YT_WATCH);
    expect(video.startSeconds).toBeNull();
    expect(video.host).toBe('youtube.com');
  });

  it('derives embed and thumbnail URLs', () => {
    const video = parsed(`https://youtu.be/${YT_ID}`);
    expect(video.embedUrl).toBe(youtubeEmbedUrl(YT_ID));
    expect(video.embedUrl).toContain('youtube-nocookie.com/embed/');
    expect(video.thumbnailUrl).toBe(youtubeThumbnailUrl(YT_ID));
    expect(video.thumbnailUrl).toBe(`https://i.ytimg.com/vi/${YT_ID}/hqdefault.jpg`);
    expect(video.fileUrl).toBeNull();
  });

  it.each([
    [`https://www.youtube.com/watch?app=desktop&v=${YT_ID}&t=42s`, 42],
    [`https://youtu.be/${YT_ID}?t=90`, 90],
    [`https://youtu.be/${YT_ID}?si=AbCdEf123&t=750`, 750],
    [`https://www.youtube.com/watch?v=${YT_ID}&t=1m30s`, 90],
    [`https://www.youtube.com/watch?v=${YT_ID}&t=1h2m3s`, 3723],
    [`https://www.youtube.com/watch?v=${YT_ID}#t=2m`, 120],
    [`https://www.youtube.com/embed/${YT_ID}?start=95`, 95],
    [`https://www.youtube.com/watch?v=${YT_ID}&time_continue=61`, 61],
  ])('keeps the start of %s (%i s) in the canonical url', (url, seconds) => {
    const video = parsed(url);
    expect(video.startSeconds).toBe(seconds);
    expect(video.canonicalUrl).toBe(`${YT_WATCH}&t=${seconds}`);
    expect(video.embedUrl).toBe(youtubeEmbedUrl(YT_ID, { start: seconds }));
    expect(video.embedUrl).toContain(`&start=${seconds}`);
  });

  it('a timed canonical url still starts with watch?v=<id> (an older bundle reads only v)', () => {
    expect(parsed(`https://youtu.be/${YT_ID}?t=750`).canonicalUrl.startsWith(YT_WATCH)).toBe(true);
  });

  it.each([`${YT_WATCH}&t=0`, `${YT_WATCH}&t=abc`, `${YT_WATCH}&t=-5`, `${YT_WATCH}&t=86400`])(
    'treats a zero, unreadable or out-of-range start as none: %s',
    (url) => {
      const video = parsed(url);
      expect(video.startSeconds).toBeNull();
      expect(video.canonicalUrl).toBe(YT_WATCH);
    },
  );

  it.each([
    'https://www.youtube.com/', // no video
    'https://www.youtube.com/@SomeChannel', // channel page
    'https://www.youtube.com/playlist?list=PL123', // playlist without v=
    'https://www.youtube.com/watch?list=PL123', // watch without v=
  ])('files a YouTube page that is not a video under link: %s', (url) => {
    const video = parsed(url);
    expect(video.provider).toBe('link');
    expect(checkVideoUrl(url).ok).toBe(true);
  });

  it.each([
    `https://www.youtube.com/watch?v=${YT_ID.slice(0, 10)}`, // 10-char id
    `https://www.youtube.com/watch?v=${YT_ID}X`, // 12-char id
    'https://www.youtube.com/watch?v=bad*chars!!', // invalid id chars
    'https://youtu.be/short',
    'https://www.youtube.com/shorts/',
  ])('stores a broken YouTube form as a link, but the add form refuses it: %s', (url) => {
    expect(parsed(url).provider).toBe('link');
    expect(checkVideoUrl(url)).toEqual({ ok: false, problem: 'youtube-id' });
  });

  it.each([
    `https://notyoutube.com/watch?v=${YT_ID}`, // wrong domain
    `https://youtube.com.evil.io/watch?v=${YT_ID}`, // suffix spoof
  ])('never reads a look-alike host as YouTube: %s', (url) => {
    expect(parsed(url).provider).toBe('link');
  });
});

describe('parseVideoUrl — Instagram', () => {
  it.each([
    ['https://www.instagram.com/reel/Cxyz123AbCd/', 'reel'],
    ['https://instagram.com/reel/Cxyz123AbCd', 'reel'],
    ['https://www.instagram.com/reels/Cxyz123AbCd/', 'reel'], // reels → reel
    ['https://m.instagram.com/reel/Cxyz123AbCd/', 'reel'],
    ['https://www.instagram.com/p/Cxyz123AbCd/', 'p'],
    ['https://www.instagram.com/tv/Cxyz123AbCd/', 'tv'],
    ['https://www.instagram.com/some.user/reel/Cxyz123AbCd/', 'reel'], // user-scoped
    ['https://www.instagram.com/reel/Cxyz123AbCd/?igsh=abc', 'reel'],
    ['instagram.com/reel/Cxyz123AbCd', 'reel'], // scheme-less
  ])('accepts %s as kind %s', (url, kind) => {
    const video = parsed(url);
    expect(video.provider).toBe('instagram');
    expect(video.providerId).toBe('Cxyz123AbCd');
    expect(video.canonicalUrl).toBe(`https://www.instagram.com/${kind}/Cxyz123AbCd/`);
    // No embed / thumbnail / start for IG — cards open externally.
    expect(video.embedUrl).toBeNull();
    expect(video.thumbnailUrl).toBeNull();
    expect(video.startSeconds).toBeNull();
  });

  it('ignores a start: an Instagram card opens externally from the beginning', () => {
    const video = parseVideoUrl('https://www.instagram.com/reel/Cxyz123AbCd/', { start: 90 });
    expect(video?.startSeconds).toBeNull();
    expect(video?.canonicalUrl).toBe('https://www.instagram.com/reel/Cxyz123AbCd/');
  });

  it.each([
    'https://www.instagram.com/some.user/', // profile
    'https://www.instagram.com/', // root
    'https://www.instagram.com/stories/user/123/', // stories
  ])('files an Instagram page that is not a post under link: %s', (url) => {
    expect(parsed(url).provider).toBe('link');
    expect(checkVideoUrl(url).ok).toBe(true);
  });

  it.each([
    'https://www.instagram.com/reel/', // missing code
    'https://www.instagram.com/reel/bad*code/', // invalid shortcode chars
  ])('stores a broken Instagram form as a link, but the add form refuses it: %s', (url) => {
    expect(parsed(url).provider).toBe('link');
    expect(checkVideoUrl(url)).toEqual({ ok: false, problem: 'instagram-code' });
  });

  it('never reads a look-alike host as Instagram', () => {
    expect(parsed('https://a.b.instagram.com.evil.io/reel/Cxyz123AbCd/').provider).toBe('link');
  });
});

describe('parseVideoUrl — Google Drive', () => {
  it.each([
    `${DRIVE_VIEW}?usp=sharing`, // the owner's example
    `${DRIVE_VIEW}?usp=drive_link`,
    DRIVE_VIEW,
    `https://drive.google.com/file/d/${DRIVE_ID}`,
    `https://drive.google.com/file/d/${DRIVE_ID}/`,
    `https://drive.google.com/file/d/${DRIVE_ID}/preview`,
    `https://drive.google.com/file/d/${DRIVE_ID}/edit`,
    `https://drive.google.com/file/u/1/d/${DRIVE_ID}/view`,
    `https://drive.google.com/a/example.org/file/d/${DRIVE_ID}/view`,
    `https://drive.google.com/open?id=${DRIVE_ID}`,
    `https://drive.google.com/uc?id=${DRIVE_ID}&export=download`,
    `https://drive.google.com/u/0/uc?id=${DRIVE_ID}&export=download`,
    `https://drive.usercontent.google.com/download?id=${DRIVE_ID}&export=download`,
    `https://docs.google.com/file/d/${DRIVE_ID}/edit`,
    `drive.google.com/file/d/${DRIVE_ID}/view?usp=sharing`, // scheme-less
  ])('accepts %s', (url) => {
    const video = parsed(url);
    expect(video.provider).toBe('drive');
    expect(video.providerId).toBe(DRIVE_ID);
    expect(video.canonicalUrl).toBe(DRIVE_VIEW);
    expect(video.embedUrl).toBe(`https://drive.google.com/file/d/${DRIVE_ID}/preview`);
    expect(video.host).toBe('drive.google.com');
    expect(video.startSeconds).toBeNull();
    expect(video.thumbnailUrl).toBeNull();
  });

  it.each([
    [`${DRIVE_VIEW}?t=644`, 644],
    [`${DRIVE_VIEW}?usp=sharing&t=10m44s`, 644],
    [`${DRIVE_VIEW}?t=1h0m5s`, 3605],
  ])('keeps the start of %s (%i s)', (url, seconds) => {
    const video = parsed(url);
    expect(video.startSeconds).toBe(seconds);
    expect(video.canonicalUrl).toBe(`${DRIVE_VIEW}?t=${seconds}`);
    expect(video.embedUrl).toBe(`https://drive.google.com/file/d/${DRIVE_ID}/preview?t=${seconds}`);
  });

  it('keeps the resourcekey older files need, before the start', () => {
    const video = parsed(`${DRIVE_VIEW}?usp=sharing&resourcekey=0-AbC_dEf-123&t=90`);
    expect(video.canonicalUrl).toBe(`${DRIVE_VIEW}?resourcekey=0-AbC_dEf-123&t=90`);
    expect(video.embedUrl).toBe(
      driveEmbedUrl(DRIVE_ID, { resourceKey: '0-AbC_dEf-123', start: 90 }),
    );
    expect(video.embedUrl).toBe(
      `https://drive.google.com/file/d/${DRIVE_ID}/preview?resourcekey=0-AbC_dEf-123&t=90`,
    );
  });

  it.each([
    'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz', // a folder
    'https://drive.google.com/drive/my-drive',
    `https://docs.google.com/document/d/${DRIVE_ID}/edit`, // a Doc
  ])('files a Drive page that is not a file under link: %s', (url) => {
    expect(parsed(url).provider).toBe('link');
    expect(checkVideoUrl(url).ok).toBe(true);
  });

  it.each([
    'https://drive.google.com/file/d/',
    'https://drive.google.com/file/d/short/view',
    'https://drive.google.com/open?id=',
    'https://drive.google.com/uc?export=download',
  ])('stores a broken Drive file form as a link, but the add form refuses it: %s', (url) => {
    expect(parsed(url).provider).toBe('link');
    expect(checkVideoUrl(url)).toEqual({ ok: false, problem: 'drive-id' });
  });
});

describe('parseVideoUrl — video files', () => {
  it.each([
    'https://cdn.example.com/clips/kimura.mp4',
    'https://cdn.example.com/clips/kimura.MP4',
    'https://cdn.example.com/clips/kimura.m4v',
    'https://cdn.example.com/clips/kimura.webm',
    'https://cdn.example.com/clips/kimura.mov',
    'https://cdn.example.com/clips/kimura.ogv',
    'https://cdn.example.com/clips/kimura.mp4?X-Amz-Signature=abc&X-Amz-Expires=3600',
    'https://cdn.example.com/clips/half%20guard%20sweep.mp4',
    'https://dl.dropboxusercontent.com/s/abc123/kimura.mp4',
    'https://raw.githubusercontent.com/user/repo/main/kimura.webm',
  ])('accepts %s', (url) => {
    const video = parsed(url);
    expect(video.provider).toBe('file');
    expect(video.canonicalUrl).toBe(url);
    expect(video.providerId).toBe(url);
    expect(video.fileUrl).toBe(url);
    expect(video.embedUrl).toBeNull();
    expect(video.startSeconds).toBeNull();
  });

  it.each([
    ['#t=90', 90],
    ['#t=npt:90', 90],
    ['#t=90,120', 90],
    ['#t=00:01:30', 90],
    ['#t=1:30.5', 90],
    ['#t=90.9', 90],
    ['#t=,120', null],
    ['#xywh=0,0,10,10', null],
  ])('reads the media fragment %s as %s', (fragment, seconds) => {
    const base = 'https://cdn.example.com/clips/kimura.mp4';
    const video = parsed(`${base}${fragment}`);
    expect(video.startSeconds).toBe(seconds);
    const canonical = seconds === null ? base : `${base}#t=${seconds}`;
    expect(video.canonicalUrl).toBe(canonical);
    expect(video.fileUrl).toBe(canonical);
    expect(video.providerId).toBe(base);
  });

  it.each([
    'http://cdn.example.com/clips/kimura.mp4', // a <video> would be blocked as mixed content
    'https://www.dropbox.com/scl/fi/abc/kimura.mp4?rlkey=x&dl=0', // a share page
    'https://github.com/user/repo/blob/main/kimura.mp4',
    'https://onedrive.live.com/kimura.mp4',
    'https://contoso.sharepoint.com/sites/x/kimura.mp4',
    'https://cdn.example.com/clips/kimura.mkv', // not a listed extension
    'https://cdn.example.com/live/stream.m3u8',
    'https://cdn.example.com/get?file=kimura.mp4', // the extension is in the query
    'https://cdn.example.com/clips/kimura.mp4/', // a directory
  ])('files %s under link', (url) => {
    expect(parsed(url).provider).toBe('link');
  });
});

describe('parseVideoUrl — any other link', () => {
  it.each([
    ['https://vimeo.com/12345', 'vimeo.com'],
    ['https://vimeo.com/12345#t=90s', 'vimeo.com'],
    ['https://www.tiktok.com/@coach/video/7300000000000000000', 'tiktok.com'],
    ['https://m.facebook.com/watch/?v=123', 'facebook.com'],
    ['http://example.com/page', 'example.com'],
    ['bjjfanatics.com/products/half-guard', 'bjjfanatics.com'],
    ['https://xn--bcher-kva.example/video', 'xn--bcher-kva.example'],
  ])('accepts %s as a link on %s, kept as given', (url, host) => {
    const video = parsed(url);
    expect(video.provider).toBe('link');
    expect(video.host).toBe(host);
    expect(video.canonicalUrl).toBe(new URL(url.includes('://') ? url : `https://${url}`).href);
    expect(video.providerId).toBe(video.canonicalUrl);
    expect(video.startSeconds).toBeNull();
    expect(video.embedUrl).toBeNull();
    expect(video.fileUrl).toBeNull();
  });

  it('ignores a start: a link opens as it was pasted', () => {
    const video = parseVideoUrl('https://vimeo.com/12345#t=90s', { start: 30 });
    expect(video?.canonicalUrl).toBe('https://vimeo.com/12345#t=90s');
    expect(video?.startSeconds).toBeNull();
  });
});

describe('parseVideoUrl — never stored', () => {
  it.each([
    '',
    '   ',
    'not a url',
    'kimura grip',
    'ftp://youtube.com/watch?v=dQw4w9WgXcQ',
    'javascript:alert(1)//youtu.be/dQw4w9WgXcQ',
    'data:video/mp4;base64,AAAA',
    'blob:https://example.com/0f0e',
    'file:///home/me/kimura.mp4',
    'https://user:secret@example.com/kimura.mp4', // credentials
    'https://localhost/kimura.mp4', // a single label
    'https://192.168.1.10/kimura.mp4', // an IP literal
    'https://[::1]/kimura.mp4',
    // A time typed into the link box parses as an IPv4 host: never stored.
    '90',
    '1:30',
    '1.30',
    '12.30',
  ])('rejects %j', (input) => {
    expect(parseVideoUrl(input)).toBeNull();
  });

  it('caps the raw paste and the canonical url at VIDEO_URL_MAX', () => {
    const base = 'https://cdn.example.com/';
    const fits = `${base}${'a'.repeat(VIDEO_URL_MAX - base.length - 4)}.mp4`;
    expect(fits.length).toBe(VIDEO_URL_MAX);
    expect(parsed(fits).provider).toBe('file');
    expect(parseVideoUrl(`${fits}x`)).toBeNull(); // 4,097 characters
    expect(checkVideoUrl(`${fits}x`)).toEqual({ ok: false, problem: 'too-long' });
    // The start pushes the canonical form over the cap.
    expect(parseVideoUrl(fits, { start: 90 })).toBeNull();
  });
});

describe('checkVideoUrl', () => {
  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['kimura grip', 'not-a-link'],
    ['1:30', 'not-a-link'],
    ['javascript:alert(1)', 'not-a-link'],
  ])('refuses %j as %s', (input, problem) => {
    expect(checkVideoUrl(input)).toEqual({ ok: false, problem });
  });

  it('returns the parsed video, start option applied', () => {
    expect(checkVideoUrl(`youtu.be/${YT_ID}`, { start: 90 })).toEqual({
      ok: true,
      video: parsed(`${YT_WATCH}&t=90`),
    });
  });
});

describe('start times', () => {
  it.each([
    ['90', 90],
    ['90s', 90],
    ['90.7', 90],
    ['1m30', 90],
    ['1m30s', 90],
    ['1h2m3s', 3723],
    ['2h', 7200],
    ['npt:90', 90],
    ['1:30', 90],
    ['01:02:03', 3723],
    ['90,120', 90],
    [' 1M30S ', 90],
    [',120', null],
    ['0', null],
    ['1:75', null],
    ['86400', null],
    ['abc', null],
    ['', null],
  ])('parseStartParam(%j) is %s', (text, seconds) => {
    expect(parseStartParam(text)).toBe(seconds);
  });

  it('normalizeStart keeps whole seconds 1..START_MAX_SECONDS', () => {
    expect(normalizeStart(90.9)).toBe(90);
    expect(normalizeStart(START_MAX_SECONDS)).toBe(START_MAX_SECONDS);
    for (const none of [0, 0.5, -1, START_MAX_SECONDS + 1, Number.NaN, Infinity, null, undefined]) {
      expect(normalizeStart(none)).toBeNull();
    }
  });

  it('canStart: YouTube, Drive and files open at a time; Instagram, links and unknown providers do not', () => {
    expect(['youtube', 'drive', 'file'].every(canStart)).toBe(true);
    expect(['instagram', 'link', 'vimeo', ''].some(canStart)).toBe(false);
  });

  it.each([
    YT_WATCH,
    `${DRIVE_VIEW}?resourcekey=0-AbC`,
    'https://cdn.example.com/clips/kimura.mp4',
  ])('the start option sets, replaces and clears the start of %s', (url) => {
    for (const seconds of [1, 59, 60, 90, 3599, 3600, 3723, START_MAX_SECONDS]) {
      const timed = parsed(url);
      const withStart = parseVideoUrl(timed.canonicalUrl, { start: seconds });
      expect(withStart?.startSeconds).toBe(seconds);
      // The start round-trips through the stored url alone.
      expect(parseVideoUrl(withStart?.canonicalUrl ?? '')).toEqual(withStart);
      // Replacing and clearing.
      expect(parseVideoUrl(withStart?.canonicalUrl ?? '', { start: 30 })?.startSeconds).toBe(30);
      expect(parseVideoUrl(withStart?.canonicalUrl ?? '', { start: null })).toEqual(timed);
      expect(parseVideoUrl(withStart?.canonicalUrl ?? '', { start: 0 })).toEqual(timed);
    }
  });

  it('youtubeEmbedUrl: the base string, then the start, then the time channel', () => {
    const base = `https://www.youtube-nocookie.com/embed/${YT_ID}?autoplay=1&playsinline=1&rel=0`;
    expect(youtubeEmbedUrl(YT_ID)).toBe(base);
    expect(youtubeEmbedUrl(YT_ID, { start: 750 })).toBe(`${base}&start=750`);
    expect(youtubeEmbedUrl(YT_ID, { start: 0 })).toBe(base);
    expect(youtubeEmbedUrl(YT_ID, { start: 750, jsApiOrigin: 'https://matmind.test' })).toBe(
      `${base}&start=750&enablejsapi=1&origin=https%3A%2F%2Fmatmind.test`,
    );
    expect(youtubeEmbedUrl(YT_ID, { jsApiOrigin: null })).toBe(base);
  });
});

describe('the canonical url is a fixed point', () => {
  const inputs = [
    `https://youtu.be/${YT_ID}?t=90`,
    `https://www.youtube.com/shorts/${YT_ID}`,
    'https://www.instagram.com/reels/Cxyz123AbCd/',
    `${DRIVE_VIEW}?usp=sharing&resourcekey=0-AbC&t=10m44s`,
    `https://drive.google.com/open?id=${DRIVE_ID}`,
    'https://cdn.example.com/clips/kimura.mp4?sig=1#t=npt:90,120',
    'https://vimeo.com/12345#t=90s',
    'example.com/a b',
    `https://www.youtube.com/watch?v=${YT_ID.slice(0, 10)}`,
  ];

  it.each(inputs)('parseVideoUrl(canonicalUrl) deep-equals the parse of %s', (url) => {
    const first = parsed(url);
    expect(parseVideoUrl(first.canonicalUrl)).toEqual(first);
  });

  it('every canonical url the previous parser stored keeps its provider and id', () => {
    // What 0004-era rows hold: watch?v=<id> and instagram.com/<kind>/<code>/.
    expect(parsed(YT_WATCH)).toMatchObject({ provider: 'youtube', providerId: YT_ID });
    for (const kind of ['reel', 'p', 'tv']) {
      expect(parsed(`https://www.instagram.com/${kind}/Cxyz123AbCd/`)).toMatchObject({
        provider: 'instagram',
        providerId: 'Cxyz123AbCd',
        canonicalUrl: `https://www.instagram.com/${kind}/Cxyz123AbCd/`,
      });
    }
  });
});

describe('extractVideoMatch / extractVideoUrl', () => {
  it('finds the first video URL in mixed share text', () => {
    const text = `Check this half guard detail!\nhttps://youtube.com/shorts/${YT_ID}?feature=share via YouTube`;
    expect(extractVideoUrl(text)?.providerId).toBe(YT_ID);
  });

  it('strips trailing punctuation from the token and keeps the start', () => {
    const match = extractVideoMatch(`Watch (https://youtu.be/${YT_ID}?t=90).`);
    expect(match?.token).toBe(`https://youtu.be/${YT_ID}?t=90`);
    expect(match?.parsed.startSeconds).toBe(90);
  });

  it('finds a scheme-less YouTube link in text', () => {
    expect(extractVideoUrl(`see youtu.be/${YT_ID} for the grip`)?.providerId).toBe(YT_ID);
  });

  it('skips non-video URLs and returns the first parseable one', () => {
    const text = `https://www.youtube.com/@channel then https://www.instagram.com/reel/Cxyz123AbCd/`;
    expect(extractVideoUrl(text)?.provider).toBe('instagram');
  });

  it('finds a Drive link and an https video file, starts kept', () => {
    const drive = extractVideoMatch(`from the seminar: ${DRIVE_VIEW}?usp=sharing&t=10m44s !`);
    expect(drive?.parsed).toMatchObject({ provider: 'drive', startSeconds: 644 });
    expect(drive?.token).toBe(`${DRIVE_VIEW}?usp=sharing&t=10m44s`);
    const file = extractVideoMatch('clip https://cdn.example.com/clips/kimura.mp4#t=90, enjoy');
    expect(file?.parsed).toMatchObject({ provider: 'file', startSeconds: 90 });
    expect(file?.token).toBe('https://cdn.example.com/clips/kimura.mp4#t=90');
  });

  it.each([
    [`Watch “https://youtu.be/${YT_ID}?t=90” for the grip`],
    [`Watch https://youtu.be/${YT_ID}?t=90… then drill it`],
    [`«https://youtu.be/${YT_ID}?t=90»`],
    [`見て https://youtu.be/${YT_ID}?t=90。`],
    [`(voir https://youtu.be/${YT_ID}?t=90）`],
    // German / Polish quotes close with the "opening" marks; reversed guillemets.
    [`Schau „https://youtu.be/${YT_ID}?t=90“ an`],
    [`Schau ‚https://youtu.be/${YT_ID}?t=90‘ an`],
    [`Schau »https://youtu.be/${YT_ID}?t=90« an`],
    [`看这个 https://youtu.be/${YT_ID}?t=90； 然后练`],
    [`看这个：https://youtu.be/${YT_ID}?t=90：`],
    [`【https://youtu.be/${YT_ID}?t=90】`],
    [`《https://youtu.be/${YT_ID}?t=90》`],
    [`(“https://youtu.be/${YT_ID}?t=90”).`],
    // Every script's stops, commas and question marks (Unicode Po).
    [`यह देखो https://youtu.be/${YT_ID}?t=90।`],
    [`شاهد https://youtu.be/${YT_ID}?t=90، ثم`],
    [`https://youtu.be/${YT_ID}?t=90؟`],
    [`https://youtu.be/${YT_ID}?t=90۔`],
    [`https://youtu.be/${YT_ID}?t=90։`],
    [`https://youtu.be/${YT_ID}?t=90｡`],
    [`https://youtu.be/${YT_ID}?t=90‼`],
    [`**https://youtu.be/${YT_ID}?t=90**`],
  ])('a timed link before non-ASCII punctuation keeps its start: %s', (text) => {
    const match = extractVideoMatch(text);
    expect(match?.token).toBe(`https://youtu.be/${YT_ID}?t=90`);
    expect(match?.parsed).toMatchObject({ provider: 'youtube', startSeconds: 90 });
  });

  it('a curly-quoted link is found at all (the quote is not part of the id)', () => {
    expect(extractVideoUrl(`“https://youtu.be/${YT_ID}”`)?.providerId).toBe(YT_ID);
    expect(extractVideoUrl(`„https://youtu.be/${YT_ID}“`)?.providerId).toBe(YT_ID);
    expect(extractVideoUrl(`यह देखो https://youtu.be/${YT_ID}।`)?.providerId).toBe(YT_ID);
  });

  it.each([
    ['a YouTube id ending in -', 'https://youtu.be/abcdefghij-'],
    ['a YouTube id ending in _', 'https://youtu.be/abcdefghij_'],
    ['Instagram’s trailing /', 'https://www.instagram.com/reel/C9xYz12AbCd/'],
    ['a Drive resourcekey ending in -', `${DRIVE_VIEW}?resourcekey=0-abc_DEF-`],
    ['a file url with %20 and ( )', 'https://cdn.example.com/clips/kimura%20(1).mp4'],
    ['a media-fragment range', 'https://cdn.example.com/clips/half%20guard.MOV#t=npt:1:30,2:00'],
  ])('the strip never eats what a link ends with: %s', (_what, url) => {
    expect(extractVideoMatch(`${url} then drill it`)?.token).toBe(url);
  });

  it('the match says where in the text it was found', () => {
    const redirect = `https://www.google.com/url?q=https://youtu.be/${YT_ID}`;
    const match = extractVideoMatch(`${redirect} https://youtu.be/${YT_ID}`);
    expect(match?.token).toBe(`https://youtu.be/${YT_ID}`);
    expect(match?.index).toBe(redirect.length + 1);
  });

  it('never offers an http file (it could not play in the card)', () => {
    expect(extractVideoUrl('http://cdn.example.com/clips/kimura.mp4')).toBeNull();
  });

  it('never offers a plain link', () => {
    expect(extractVideoUrl('mount escape notes, no links here')).toBeNull();
    expect(extractVideoUrl('https://example.com/watch?v=nope')).toBeNull();
    expect(extractVideoUrl('read https://www.bjjheroes.com/ tonight')).toBeNull();
    expect(extractVideoUrl('https://vimeo.com/12345')).toBeNull();
  });
});

describe('a long word is never re-read from each letter (Capture froze on one)', () => {
  // The scan runs on every keystroke in Capture. The regex it replaced took
  // ~1.2 s at 40,000 characters and grew with the square (~8 s at 100,000);
  // the new scan takes well under a millisecond.
  const N = 100_000;
  const BUDGET_MS = 250;
  const timed = (text: string): { ms: number; match: VideoMatch | null } => {
    const start = performance.now();
    const match = extractVideoMatch(text);
    return { ms: performance.now() - start, match };
  };

  it.each([
    ['letters, no dot (a pasted base64 blob)', 'a'.repeat(N)],
    ['one-letter labels', 'a.'.repeat(N / 2)],
    ['dashes', 'a-'.repeat(N / 2)],
    ['63-letter labels', `${'a'.repeat(63)}.`.repeat(Math.ceil(N / 64))],
    ['labels before a video site', `${'a.'.repeat(N / 2)}youtube.com/watch?v=${YT_ID}`],
    ['a link, a run of marks, a letter', `https://youtu.be/${YT_ID}${'!'.repeat(N)}x`],
    ['a link whose path is one long word', `https://youtu.be/${'a'.repeat(N)}`],
  ])('%s: 100,000 characters under the budget', (_shape, text) => {
    expect(timed(text).ms).toBeLessThan(BUDGET_MS);
  });

  it('a link after a long word is still found, where it starts', () => {
    const { ms, match } = timed(`${'a'.repeat(N)} youtu.be/${YT_ID}.`);
    expect(ms).toBeLessThan(BUDGET_MS);
    expect(match?.index).toBe(N + 1);
    expect(match?.token).toBe(`youtu.be/${YT_ID}`);
  });
});

describe('the new scan finds what the regex found (seeded differential fuzz)', () => {
  /** The scan before the rewrite, verbatim: the reference. */
  const OLD_URL_TOKEN_RE =
    /https?:\/\/[^\s<>"']+|(?:[a-zA-Z0-9-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be|instagram\.com|drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com)\/[^\s<>"']+/gi;
  const OLD_TRAILING_PUNCTUATION_RE = /(?:(?![#%&/@\\])[\p{Pe}\p{Pf}\p{Pi}\p{Po}])+$/u;
  const oldExtractVideoMatch = (text: string): VideoMatch | null => {
    for (const match of text.matchAll(OLD_URL_TOKEN_RE)) {
      const token = match[0].replace(OLD_TRAILING_PUNCTUATION_RE, '');
      const parsed = parseVideoUrl(token);
      if (parsed !== null && DETECTED_PROVIDERS.has(parsed.provider)) {
        return { parsed, token, index: match.index };
      }
    }
    return null;
  };

  function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Pieces of share text: hosts, schemes, paths, label characters, delimiters and marks. */
  const PIECES = [
    'a',
    'Z',
    '7',
    '-',
    '.',
    '..',
    '/',
    ':',
    '_',
    '?',
    '=',
    '&',
    '#',
    '%',
    '@',
    '\\',
    ' ',
    '\n',
    '\t',
    '<',
    '>',
    '"',
    "'",
    '(',
    ')',
    '!',
    ',',
    '”',
    '“',
    '„',
    '»',
    '…',
    '।',
    '**',
    '—',
    'www.',
    'm.',
    'x.',
    'music.',
    'evil-',
    'google.com',
    'example.com',
    'youtube.com',
    'YouTube.COM',
    'youtube-nocookie.com',
    'youtu.be',
    'instagram.com',
    'drive.google.com',
    'docs.google.com',
    'drive.usercontent.google.com',
    'https://',
    'http://',
    'HTTPS://',
    'https:/',
    'http',
    '/watch?v=',
    `/watch?v=${YT_ID}`,
    `/${YT_ID}`,
    '/shorts/',
    '/embed/',
    '/p/Cabc123/',
    '/reel/Cxyz/',
    `/file/d/${DRIVE_ID}/view`,
    `/open?id=${DRIVE_ID}`,
    `/uc?id=${DRIVE_ID}`,
    '&t=90',
    '?t=1m30s',
    '#t=30',
    '.mp4',
    '.webm',
    'cdn.example.com/clips/kimura.mp4',
  ];
  /** A link-shaped segment's parts: some parse, some are near misses. */
  const SCHEMES = ['', '', 'https://', 'http://', 'HTTPS://', 'https:/'];
  const SUBDOMAINS = ['', '', 'www.', 'm.', 'x.y.', 'evil-', 'a', '.', 'a..'];
  const SITES = [
    'youtube.com',
    'YouTube.COM',
    'youtube-nocookie.com',
    'youtu.be',
    'instagram.com',
    'drive.google.com',
    'docs.google.com',
    'drive.usercontent.google.com',
    'cdn.example.com',
  ];
  const PATHS = [
    `/watch?v=${YT_ID}`,
    `/${YT_ID}`,
    `/shorts/${YT_ID}`,
    `/embed/${YT_ID}`,
    '/p/Cabc123/',
    `/file/d/${DRIVE_ID}/view`,
    `/open?id=${DRIVE_ID}`,
    '/clips/kimura.mp4',
    '/',
    '',
  ];
  const ENDS = ['', '', '.', ')', '”', '!!', '…', '?t=90', '&t=1m30s', '#t=30', '/', '%', '।'];
  /** Between segments: mostly a space, sometimes a delimiter, sometimes glued. */
  const SEPARATORS = [' ', ' ', ' ', '\n', '', '<', '"', "'"];
  const SEEDS = 20_000;

  it(`${SEEDS} generated texts: the same match — token, index and parse — or none`, () => {
    let found = 0;
    let schemeless = 0;
    for (let seed = 0; seed < SEEDS; seed += 1) {
      const rand = mulberry32(seed);
      const pick = (list: readonly string[]): string =>
        list[Math.floor(rand() * list.length)] ?? '';
      const count = 1 + Math.floor(rand() * 8);
      let text = '';
      for (let i = 0; i < count; i += 1) {
        if (i > 0) text += pick(SEPARATORS);
        text +=
          rand() < 0.4
            ? pick(SCHEMES) + pick(SUBDOMAINS) + pick(SITES) + pick(PATHS) + pick(ENDS)
            : pick(PIECES);
      }
      const expected = oldExtractVideoMatch(text);
      expect(extractVideoMatch(text), JSON.stringify({ seed, text })).toEqual(expected);
      if (expected !== null) {
        found += 1;
        if (!/^https?:\/\//i.test(expected.token)) schemeless += 1;
      }
    }
    // Not a vacuous run: 2,595 texts held a link (1,687 without a scheme, the
    // part rewritten), each compared; the rest compared as none on both sides.
    expect(found).toBeGreaterThan(SEEDS / 10);
    expect(schemeless).toBeGreaterThan(SEEDS / 20);
  });
});

describe('isStorableVideoUrl — the stored-link rule the Worker holds (videoUrl.ts)', () => {
  /** Pastes of every kind, timed or not, the cap's edge included. */
  const PASTES = [
    `https://youtu.be/${YT_ID}?si=AbCdEf123&t=750`,
    `www.youtube.com/watch?v=${YT_ID}#t=2m`,
    `https://www.youtube.com/watch?v=${YT_ID.slice(0, 10)}`,
    'https://www.instagram.com/some.user/reel/Cxyz123AbCd/?igsh=abc',
    `${DRIVE_VIEW}?usp=sharing&resourcekey=0-AbC&t=10m44s`,
    `https://drive.usercontent.google.com/download?id=${DRIVE_ID}&export=download`,
    'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz',
    'https://cdn.example.com/clips/half%20guard.MOV#t=npt:1:30,2:00',
    'http://cdn.example.com/clips/kimura.mp4',
    'https://www.dropbox.com/scl/fi/abc/kimura.mp4?rlkey=x&dl=0',
    'https://vimeo.com/12345#t=90s',
    'example.com/a b',
    'https://xn--bcher-kva.example/video',
    `https://cdn.example.com/${'a'.repeat(VIDEO_URL_MAX - 28)}.mp4`,
  ];

  it('agrees with the parser on every stored (canonical) url', () => {
    for (const paste of PASTES) {
      const stored = parsed(paste).canonicalUrl;
      expect(isStorableVideoUrl(stored), stored).toBe(true);
      expect(parseVideoUrl(stored), stored).not.toBeNull();
    }
  });

  it.each([
    '',
    'not a url',
    '1.30',
    'javascript:alert(1)',
    'data:video/mp4;base64,AAAA',
    'https://user:secret@example.com/kimura.mp4',
    'https://localhost/kimura.mp4',
    'https://192.168.1.10/kimura.mp4',
    'https://[::1]/kimura.mp4',
    `https://cdn.example.com/${'a'.repeat(VIDEO_URL_MAX)}.mp4`,
  ])('refuses what the parser never stores: %j', (url) => {
    expect(isStorableVideoUrl(url)).toBe(false);
    expect(parseVideoUrl(url)).toBeNull();
  });
});
