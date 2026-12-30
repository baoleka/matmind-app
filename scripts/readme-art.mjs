#!/usr/bin/env node
/**
 * The README's pictures (docs/readme/): the moving banner, the button and the
 * posters of the four stops. Manual only (`npm run readme:art`), like
 * `npm run screenshots`, whose PNGs it frames: run that one first after a
 * visible change. Nothing here is edited by hand.
 *
 * | file            | what                                                         |
 * | --------------- | ------------------------------------------------------------ |
 * | hero.svg        | the banner: the two strokes of the M run on and become a map |
 * | stop-*.webp     | one poster per stop: Capture, Map, Recall, Rehearse          |
 * | aboard.webp     | Off the mat, its timer and the Rules drill                   |
 * | button-get.webp | the "Get your own copy" button, a station sign               |
 *
 * `node scripts/readme-art.mjs hero stop-2` draws only the files whose name
 * starts with one of the words.
 *
 * - The colours are the app's own: read from tokens.css (the dark theme) by a
 *   browser, written as hex, since an SVG in an `<img>` sees no stylesheet.
 * - GitHub shows an SVG as an image: no script, no outside file. So the banner
 *   carries its font (Inter's latin subset) and moves with CSS and SMIL only.
 *   Its lines are drawn as they end up, so a viewer that plays no animation
 *   shows the finished map. With reduced motion it is still, and the train
 *   waits at Single Leg X.
 * - Every line between two stations of the banner is a move of the seeded
 *   deck: Knee Slide takes Half Guard Top to Side Control, Deep X Back Take
 *   takes Single Leg X to Back Control.
 * - The posters show real screens, with demo data, as a shorter phone would:
 *   the rows they leave out are empty, scrolled past or under a bar.
 */
/* global document, getComputedStyle -- page.evaluate callbacks run in the browser */
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { ROOT, assert, findChromium } from './lib/harness.mjs';

const OUT_DIR = join(ROOT, 'docs', 'readme');
const SHOTS = join(ROOT, 'docs', 'screenshots');
const FONT = join(
  ROOT,
  'node_modules/@fontsource-variable/inter/files/inter-latin-opsz-normal.woff2',
);
const FONT_STACK =
  "'MatMind Inter', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

const only = process.argv.slice(2);
const wanted = (file) => only.length === 0 || only.some((word) => file.startsWith(word));

function write(file, data) {
  const path = join(OUT_DIR, file);
  writeFileSync(path, data);
  console.log(`   ${file}  ${(statSync(path).size / 1024).toFixed(1)} KiB`);
}

// ─── Colours ─────────────────────────────────────────────────────────────────

const TOKENS = {
  bg: '--bg',
  surface: '--surface',
  raise: '--elevated',
  edge: '--border-strong',
  text: '--text-1',
  quiet: '--text-2',
  plate: '--plate',
  sweep: '--cat-sweep',
  pass: '--cat-pass',
  submission: '--cat-submission',
  transition: '--cat-transition',
  takedown: '--cat-takedown',
};

/** The dark theme's values of TOKENS, as `#rrggbb`. */
async function readColours(browser) {
  const page = await browser.newPage({ colorScheme: 'dark' });
  const css = readFileSync(join(ROOT, 'src/app/ui/tokens.css'), 'utf8');
  await page.setContent(`<style>${css}</style><i id="probe"></i>`);
  const colours = await page.evaluate((tokens) => {
    const probe = document.getElementById('probe');
    const canvas = document.createElement('canvas');
    const pen = canvas.getContext('2d', { willReadFrequently: true });
    const hex = (name) => {
      probe.style.color = `var(${name})`;
      pen.fillStyle = getComputedStyle(probe).color;
      pen.fillRect(0, 0, 1, 1);
      const rgb = pen.getImageData(0, 0, 1, 1).data.slice(0, 3);
      return `#${[...rgb].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    };
    return Object.fromEntries(Object.entries(tokens).map(([key, name]) => [key, hex(name)]));
  }, TOKENS);
  await page.close();
  return colours;
}

// ─── The banner ──────────────────────────────────────────────────────────────

const HERO = { width: 1280, height: 640 };
/** Every line of the banner, the logo's two strokes included. */
const LINE = 14;

const tenth = (v) => Math.round(v * 10) / 10;

/** A line through `points` ([x, y] or [x, y, radius]), its corners rounded like the app's routes. */
function route(points, radius = 30) {
  const d = [`M${points[0].slice(0, 2).join(' ')}`];
  for (let i = 1; i < points.length - 1; i += 1) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const toward = (p) => {
      const length = Math.hypot(p[0] - b[0], p[1] - b[1]);
      const r = Math.min(b[2] ?? radius, length / 2);
      return [b[0] + ((p[0] - b[0]) * r) / length, b[1] + ((p[1] - b[1]) * r) / length];
    };
    const at = (p) => p.map(tenth).join(' ');
    d.push(`L${at(toward(a))}Q${b[0]} ${b[1]} ${at(toward(c))}`);
  }
  d.push(`L${points.at(-1).slice(0, 2).join(' ')}`);
  return d.join('');
}

/** The M of public/icon.svg at the banner's line width: its station, and the tops of its two feet. */
const MARK = (() => {
  const icon = readFileSync(join(ROOT, 'public', 'icon.svg'), 'utf8');
  for (const stroke of ['M132 376V144L256 280', 'M256 280L380 144V376'])
    assert(icon.includes(stroke), `public/icon.svg no longer draws ${stroke}: redraw MARK from it`);
  const scale = LINE / 50;
  const at = (x, y) => [76 + (x - 132) * scale, 80 + (y - 144) * scale].map(tenth);
  return { station: at(256, 280), left: at(132, 144), right: at(380, 144), ring: 50 * scale };
})();

/** `fill` is how much of a station is known, as on the app's map; `opens` is when it appears, in seconds. */
const STATIONS = {
  standing: { at: [712, 92], name: 'Standing', label: [670, 100, 'end'], fill: 0.2, opens: 1.0 },
  halfTop: {
    at: [792, 200],
    name: 'Half Guard Top',
    label: [792, 166, 'middle'],
    fill: 0.55,
    opens: 1.25,
  },
  side: {
    at: [1032, 200],
    name: 'Side Control',
    label: [1074, 208, 'start'],
    fill: 0.85,
    opens: 1.65,
  },
  slx: {
    at: [912, 320],
    name: 'Single Leg X',
    label: [912, 387, 'middle'],
    fill: 0.45,
    opens: 1.5,
  },
  half: { at: [752, 440], name: 'Half Guard', label: [794, 449, 'start'], fill: 0.7, opens: 1.1 },
  back: {
    at: [1072, 440],
    name: 'Back Control',
    label: [1092, 482, 'start'],
    fill: 0.35,
    opens: 2.1,
  },
  closed: {
    at: [752, 548],
    name: 'Closed Guard',
    label: [752, 594, 'middle'],
    fill: 0.5,
    opens: 1.2,
  },
  mount: { at: [1072, 548], name: 'Mount', label: [1072, 594, 'middle'], fill: 0.6, opens: 1.8 },
};

/** The banner's lines, in the app's colours by kind of move. `from` is when one starts, in seconds. */
function heroLines() {
  const { standing, halfTop, side, slx, back, closed, mount } = STATIONS;
  const { station, left, right } = MARK;
  return [
    // The M's left stroke runs down the margin and under the headline, into the sweeps…
    {
      hue: 'sweep',
      from: 0.2,
      lasts: 1.8,
      points: [station, [...left, 3], [left[0], 548], closed.at, mount.at],
    },
    // …its right stroke over the headline, into the passes.
    {
      hue: 'pass',
      from: 0.2,
      lasts: 1.5,
      points: [station, [...right, 3], [right[0], 200], halfTop.at, side.at],
    },
    { hue: 'takedown', from: 1.2, lasts: 0.7, points: [standing.at, [924, 92], side.at] },
    { hue: 'sweep', from: 1.6, lasts: 0.4, points: [slx.at, halfTop.at] },
    { hue: 'sweep', from: 1.6, lasts: 0.4, points: [slx.at, side.at] },
    { hue: 'transition', from: 1.3, lasts: 1.1, points: TRAIN_WAY },
    { hue: 'transition', from: 2, lasts: 0.3, points: [mount.at, back.at] },
    { hue: 'submission', from: 2.2, lasts: 0.35, points: [back.at, [1208, 440]], ends: true },
    { hue: 'submission', from: 2, lasts: 0.35, points: [mount.at, [1208, 548]], ends: true },
  ];
}

/** The moves: a stop on the line, and for some its name. */
const MOVES = [
  { at: [978, 146], hue: 'takedown', name: 'Single Leg', label: [1000, 142, 'start'] },
  { at: [912, 200], hue: 'pass', name: 'Knee Slide', label: [912, 236, 'middle'] },
  { at: [852, 260], hue: 'sweep' },
  { at: [972, 260], hue: 'sweep' },
  { at: [812, 380], hue: 'transition' },
  { at: [1012, 380], hue: 'transition', name: 'Back Take', label: [1034, 376, 'start'] },
  { at: [1072, 494], hue: 'transition' },
  { at: [912, 548], hue: 'sweep', name: 'Hip Bump', label: [912, 524, 'middle'] },
  { at: [1146, 440], hue: 'submission', name: 'Choke', label: [1146, 416, 'middle'] },
  { at: [1146, 548], hue: 'submission', name: 'Armbar', label: [1146, 524, 'middle'] },
];

/** The train's way, the same on both sides of Single Leg X: its stop there is the middle. */
const TRAIN_WAY = [STATIONS.half.at, [872, 320], STATIONS.slx.at, [952, 320], STATIONS.back.at];
const TRAIN = { starts: 3.2, lasts: 9 };

function heroSvg(c) {
  const font = readFileSync(FONT).toString('base64');
  const after = (delay) => `style="animation-delay:${tenth(delay * 10) / 10}s"`;
  const lines = heroLines();
  const drawn = lines.map(
    ({ hue, from, lasts, points }) =>
      `<path class="line" d="${route(points)}" stroke="${c[hue]}" pathLength="1" style="animation-delay:${from}s;animation-duration:${lasts}s"/>`,
  );
  const buffers = lines
    .filter((line) => line.ends)
    .map(({ hue, from, lasts, points }) => {
      const [x, y] = points.at(-1);
      return `<rect class="pop" x="${x}" y="${y - 20}" width="9" height="40" rx="2" fill="${c[hue]}" ${after(from + lasts)}/>`;
    });
  const sign = (text, [x, y, anchor], kind, delay) =>
    `<text class="${kind} fade" x="${x}" y="${y}" text-anchor="${anchor}" ${after(delay)}>${text}</text>`;
  const moves = MOVES.flatMap(({ at: [x, y], hue, name, label }, i) => {
    const delay = 2 + i * 0.06;
    const stop = `<circle class="pop" cx="${x}" cy="${y}" r="10" fill="${c.bg}" stroke="${c[hue]}" stroke-width="6" ${after(delay)}/>`;
    return name === undefined ? [stop] : [stop, sign(name, label, 'move', delay)];
  });
  const station = ({ at: [x, y], name, label, fill, opens }, i) => {
    const inner = 28;
    return [
      `<g class="pop" ${after(opens)}>`,
      `<clipPath id="s${i}"><rect x="${x - 25}" y="${y - inner / 2}" width="50" height="${inner}" rx="${inner / 2}"/></clipPath>`,
      `<rect x="${x - 29}" y="${y - 18}" width="58" height="36" rx="18" fill="${c.bg}"/>`,
      `<rect clip-path="url(#s${i})" x="${x - 25}" y="${tenth(y + inner / 2 - inner * fill)}" width="50" height="${tenth(inner * fill)}" fill="${c.edge}"/>`,
      `<rect x="${x - 26.5}" y="${y - 15.5}" width="53" height="31" rx="15.5" fill="none" stroke="${c.text}" stroke-width="5"/>`,
      `</g>`,
      sign(name, label, 'station', opens),
    ].join('');
  };
  const order = Object.values(STATIONS);
  // The train rides over Single Leg X, where it stops, and out of and into the other two.
  const under = order.indexOf(STATIONS.slx);
  const car = `<rect x="-21" y="-11" width="42" height="22" rx="11" fill="${c.text}"/><path d="M-9 0h5M4 0h5" stroke="${c.bg}" stroke-width="7" stroke-linecap="round"/>`;
  const title = 'MatMind. Your jiu-jitsu, as a metro map.';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${HERO.width}" height="${HERO.height}" viewBox="0 0 ${HERO.width} ${HERO.height}" role="img" aria-label="${title}">
<title>${title}</title>
<style>
@font-face{font-family:'MatMind Inter';font-weight:100 900;src:url(data:font/woff2;base64,${font}) format('woff2')}
text{font-family:${FONT_STACK};fill:${c.text}}
.name{font-size:46px;font-weight:700;letter-spacing:-.022em}
.sign{font-size:82px;font-weight:700;letter-spacing:-.03em}
.station{font-size:23px;font-weight:600;letter-spacing:-.005em}
.move{font-size:18px;font-weight:500;fill:${c.quiet}}
.line{fill:none;stroke-width:${LINE}px;stroke-linejoin:round;stroke-dasharray:1 1;animation:draw 1s cubic-bezier(.45,.05,.25,1) both}
.pop{transform-box:fill-box;transform-origin:center;animation:pop .45s cubic-bezier(.3,1.5,.5,1) both}
.fade{animation:fade .5s ease-out both}
.still{display:none}
@keyframes draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
@keyframes pop{from{opacity:0;transform:scale(.3)}to{opacity:1;transform:none}}
@keyframes fade{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){.line,.pop,.fade{animation:none}.moving{display:none}.still{display:inline}}
</style>
<rect width="${HERO.width}" height="${HERO.height}" rx="28" fill="${c.bg}"/>
<rect x="1" y="1" width="${HERO.width - 2}" height="${HERO.height - 2}" rx="27" fill="none" stroke="${c.raise}" stroke-width="2"/>
${drawn.reverse().join('\n')}
${buffers.join('\n')}
<circle cx="${MARK.station[0]}" cy="${MARK.station[1]}" r="${MARK.ring}" fill="${c.bg}" stroke="${c.text}" stroke-width="8"/>
${moves.join('\n')}
${station(order[under], under)}
<g class="moving fade" ${after(TRAIN.starts - 0.5)}><g>${car}<animateMotion path="${route(TRAIN_WAY)}" begin="${TRAIN.starts}s" dur="${TRAIN.lasts}s" repeatCount="indefinite" rotate="auto" calcMode="spline" keyTimes="0;.05;.35;.5;.8;1" keyPoints="0;0;.5;.5;1;1" keySplines="0 0 1 1;.5 0 .3 1;0 0 1 1;.5 0 .3 1;0 0 1 1"/></g></g>
<g class="still" transform="translate(${STATIONS.slx.at.join(' ')})">${car}</g>
${order.map((s, i) => (i === under ? '' : station(s, i))).join('\n')}
<text class="name" x="180" y="134">MatMind</text>
<text class="sign" x="122" y="350">Your jiu-jitsu,</text>
<text class="sign" x="122" y="442">as a metro map.</text>
</svg>
`;
}

// ─── The posters ─────────────────────────────────────────────────────────────

const POSTER_WIDTH = 1280;
/** The two windows of scripts/screenshots.mjs. */
const PHONE_WIDTH = 393;
const DESKTOP_WIDTH = 1440;

/**
 * The posters: one line, a station sign per screen, all screens of a poster
 * the same height. `rows` are the parts of the screenshot to show, [from, to],
 * joined, as a shorter phone would: what they leave out is empty, scrolled past
 * or under the screen's own bottom bar, never a line out of the middle.
 * `crop` is a part of a desktop screenshot, [left, top, width, height], set on
 * the poster without a frame: the app's background is the poster's.
 */
const POSTERS = [
  {
    file: 'stop-1-capture.webp',
    phone: 500,
    screens: [
      {
        sign: 'What you type',
        shot: 'capture.png',
        rows: [
          [0, 402],
          [676, 790],
        ],
      },
      {
        sign: 'What you get back',
        shot: 'inbox.png',
        rows: [
          [222, 660],
          [712, 790],
        ],
      },
    ],
  },
  {
    file: 'stop-2-map.webp',
    phone: 336,
    screens: [
      { sign: 'Your whole game', shot: 'map.png', crop: [136, 118, 852, 716], width: 852 },
      { sign: 'One station, opened', shot: 'graph.png', rows: [[0, 851]] },
    ],
  },
  {
    file: 'stop-3-recall.webp',
    phone: 376,
    screens: [
      {
        sign: 'Today',
        shot: 'today.png',
        rows: [
          [0, 470],
          [787, 851],
        ],
      },
      {
        sign: 'The situation',
        shot: 'review-front.png',
        rows: [
          [0, 394],
          [711, 851],
        ],
      },
      {
        sign: 'The answer',
        shot: 'review.png',
        rows: [
          [0, 403],
          [720, 851],
        ],
      },
    ],
  },
  {
    file: 'stop-4-rehearse.webp',
    phone: 274,
    screens: [
      ['Feel the grips', 'rehearse.png'],
      ['Walk the steps', 'rehearse-2.png'],
      ['Meet resistance', 'rehearse-3.png'],
      ['Chain attacks', 'rehearse-4.png'],
    ].map(([sign, shot]) => ({
      sign,
      shot,
      rows: [
        [0, 80],
        [200, 700],
      ],
    })),
  },
  {
    file: 'aboard.webp',
    phone: 376,
    screens: [
      {
        sign: 'Between classes',
        shot: 'offmat.png',
        rows: [
          [0, 576],
          [787, 851],
        ],
      },
      {
        sign: 'On the clock',
        shot: 'offmat-timer.png',
        rows: [
          [0, 52],
          [138, 644],
          [670, 752],
        ],
      },
      {
        sign: 'By the rules',
        shot: 'rules.png',
        rows: [
          [0, 544],
          [755, 851],
        ],
      },
    ],
  },
];

const dataUri = (path, type) => `data:${type};base64,${readFileSync(path).toString('base64')}`;

/** One screen: in a phone's frame `phone` wide, or a part of the desktop's. */
function screenHtml({ shot, rows, crop, width }, phone) {
  const image = `url(${dataUri(join(SHOTS, shot), 'image/png')})`;
  if (crop !== undefined) {
    const [left, top, w, h] = crop;
    const scale = width / w;
    return `<div style="width:${width}px;height:${h * scale}px;background:${image} ${-left * scale}px ${-top * scale}px/${DESKTOP_WIDTH * scale}px auto"></div>`;
  }
  const scale = phone / PHONE_WIDTH;
  const parts = rows.map(
    ([from, to]) =>
      `<div style="height:${(to - from) * scale}px;background:${image} 0 ${-from * scale}px/${phone}px auto"></div>`,
  );
  return `<div class="phone" style="width:${phone}px">${parts.join('')}</div>`;
}

const posterPage = (c, font, { phone, screens }) => `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:'MatMind Inter';font-weight:100 900;src:url(${font}) format('woff2')}
*{box-sizing:border-box;margin:0}
body{width:${POSTER_WIDTH}px;font-family:${FONT_STACK};color:${c.text}}
.poster{position:relative;overflow:hidden;border-radius:28px;background:${c.bg};padding:40px 0 48px}
.poster::after{content:'';position:absolute;inset:0;border:2px solid ${c.raise};border-radius:28px}
.line{position:absolute;left:0;right:0;top:62px;height:24px;background:linear-gradient(${c.sweep} 10px,transparent 10px 14px,${c.pass} 14px)}
.screens{position:relative;display:flex;justify-content:space-evenly}
.screen{display:flex;flex-direction:column;align-items:center;gap:32px}
.sign{height:68px;padding:0 30px;display:flex;align-items:center;border-radius:12px;background:${c.plate};box-shadow:0 0 0 6px ${c.bg},inset 0 0 0 4px ${c.plate},inset 0 0 0 7px ${c.text};font-size:${screens.length > 3 ? 27 : 31}px;font-weight:700;letter-spacing:-.02em;white-space:nowrap}
.phone{overflow:hidden;border-radius:34px;box-shadow:0 0 0 2px ${c.edge},0 0 0 9px ${c.surface},0 0 0 11px ${c.edge}}
</style><div class="poster"><div class="line"></div><div class="screens">${screens
  .map(
    (screen) =>
      `<div class="screen"><div class="sign">${screen.sign}</div>${screenHtml(screen, phone)}</div>`,
  )
  .join('')}</div></div>`;

/** Photograph `.poster` at 2x, corners transparent, as WebP. */
async function photograph(page, file, html) {
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  const png = await page.locator('.poster').screenshot({ omitBackground: true });
  write(file, await sharp(png).webp({ quality: 84, smartSubsample: true, effort: 6 }).toBuffer());
}

// ─── The button ──────────────────────────────────────────────────────────────

/** A station sign with the arrow of a metro exit; the README links it to the setup. */
const buttonPage = (c, font) => `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:'MatMind Inter';font-weight:100 900;src:url(${font}) format('woff2')}
.poster{width:max-content;height:76px;padding:0 30px 0 32px;display:flex;align-items:center;gap:18px;border-radius:13px;background:${c.plate};box-shadow:inset 0 0 0 4px ${c.plate},inset 0 0 0 7px ${c.text};font:700 31px ${FONT_STACK};letter-spacing:-.02em;color:${c.text}}
</style><div class="poster">Get your own copy<svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="${c.text}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15h21M16 5l10 10-10 10"/></svg></div>`;

// ─── Main ────────────────────────────────────────────────────────────────────

mkdirSync(OUT_DIR, { recursive: true });
const browser = await chromium.launch({ executablePath: findChromium(), headless: true });
try {
  const colours = await readColours(browser);
  assert(/^#[0-9a-f]{6}$/.test(colours.sweep), 'tokens.css gave no colour');
  if (wanted('hero')) write('hero.svg', heroSvg(colours));

  const page = await browser.newPage({
    viewport: { width: POSTER_WIDTH, height: 900 },
    deviceScaleFactor: 2,
  });
  const font = dataUri(FONT, 'font/woff2');
  for (const poster of POSTERS.filter(({ file }) => wanted(file))) {
    await photograph(page, poster.file, posterPage(colours, font, poster));
  }
  if (wanted('button')) await photograph(page, 'button-get.webp', buttonPage(colours, font));
} finally {
  await browser.close();
}
