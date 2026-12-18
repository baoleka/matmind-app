// Generates PWA icons from public/icon.svg using sharp.
// Output: public/icons/{icon-192,icon-512,maskable-192,maskable-512,monochrome}.png
//         public/apple-touch-icon.png
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
const iconsDir = path.join(publicDir, 'icons');

const BG = '#0a111e'; // --bg in the dark theme, THEME_BG in vite.config.ts: the splash is one surface

/** The mark itself, out of icon.svg: one drawing, every icon. */
function markOf(svg) {
  const mark = /<g id="mark"[\s\S]*?<\/g>/.exec(svg)?.[0];
  if (mark === undefined) throw new Error('public/icon.svg has no <g id="mark">');
  return mark;
}

/** Full-bleed variant for maskable purpose: the mark stays inside the 80 % safe circle. */
const maskableSvg = (mark) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${BG}"/>
  <g transform="translate(256 256) scale(0.82) translate(-256 -260)">${mark}</g>
</svg>`;

/**
 * Monochrome purpose: one colour on transparent (the system tints it). The station is cut
 * OUT of the lines: a hole keeps it a ring where no second colour can.
 */
const monochromeSvg = (mark) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <mask id="m"><rect width="512" height="512" fill="#fff"/><circle cx="256" cy="280" r="36" fill="#000"/></mask>
  <g mask="url(#m)">${mark.replace(/stroke="#[0-9a-f]{6}"/g, 'stroke="#ffffff"')}</g>
</svg>`;

async function main() {
  await mkdir(iconsDir, { recursive: true });
  const baseSvg = await readFile(path.join(publicDir, 'icon.svg'));
  const mark = markOf(baseSvg.toString('utf8'));

  const jobs = [
    { src: baseSvg, size: 192, out: path.join(iconsDir, 'icon-192.png') },
    { src: baseSvg, size: 512, out: path.join(iconsDir, 'icon-512.png') },
    {
      src: Buffer.from(maskableSvg(mark)),
      size: 192,
      out: path.join(iconsDir, 'maskable-192.png'),
    },
    {
      src: Buffer.from(maskableSvg(mark)),
      size: 512,
      out: path.join(iconsDir, 'maskable-512.png'),
    },
    {
      src: Buffer.from(monochromeSvg(mark)),
      size: 512,
      out: path.join(iconsDir, 'monochrome.png'),
    },
    // Apple touch icons must be opaque; the base mark already has a solid bg.
    { src: baseSvg, size: 180, out: path.join(publicDir, 'apple-touch-icon.png'), flatten: true },
  ];

  for (const job of jobs) {
    let img = sharp(job.src, { density: 300 }).resize(job.size, job.size);
    if (job.flatten) img = img.flatten({ background: BG });
    await img.png().toFile(job.out);
    console.log(`wrote ${path.relative(root, job.out)} (${job.size}px)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
