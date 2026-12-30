/**
 * README.md is the app's front page: what it shows and promises is checked
 * here against the files, the guide and the code. The technical text is
 * docs/GUIDE.md, held by tests/docs-contract.test.tsx.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PHASES } from '../src/app/screens/rehearse/rehearseLogic';
import { TRAINING_DAYS } from '../src/shared/constants';
import { parisDayKey } from '../src/shared/day';
import { listDir } from './helpers/walk';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const README = read('README.md');
const GUIDE = read('docs/GUIDE.md');
const ART = 'docs/readme';

const images = [
  ...[...README.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)].map((m) => ({
    alt: m[1] ?? '',
    src: m[2] ?? '',
  })),
  ...[...README.matchAll(/<img\b[^>]*>/g)].map(([tag]) => ({
    alt: /\balt="([^"]*)"/.exec(tag)?.[1] ?? '',
    src: /\bsrc="([^"]*)"/.exec(tag)?.[1] ?? '',
  })),
];

const links = [
  ...[...README.matchAll(/(?<!!)\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1] ?? ''),
  ...[...README.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((m) => m[1] ?? ''),
];

/** A heading's anchor on GitHub: lower case, punctuation dropped, spaces to hyphens. */
const anchor = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');

/** The commands of the first bash block after `from`, comments dropped. */
function commands(doc: string, from: string): string[] {
  const open = doc.indexOf('```bash\n', doc.indexOf(from));
  const close = doc.indexOf('\n```', open + 1);
  if (!doc.includes(from) || open < 0 || close < 0)
    throw new Error(`no bash block after "${from}"`);
  return doc
    .slice(open + '```bash\n'.length, close)
    .split('\n')
    .map((line) => line.replace(/(?:^|\s+)#.*$/, '').trim())
    .filter((line) => line !== '');
}

/** Words alone, so a line quoted in a sentence matches the line on screen. */
const words = (text: string): string =>
  text
    .toLowerCase()
    // The app's apostrophe is curly, the README's the keyboard's.
    .replaceAll('’', "'")
    .replace(/[^\p{L}\p{N}\s']/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

describe('README.md, the front page', () => {
  it('shows every picture of docs/readme/, each one described, 1.5 MB in all at most', () => {
    const files = listDir(join(ROOT, ART)).map((file) => `${ART}/${file}`);
    expect(images.map((image) => image.src).sort()).toEqual(files.sort());
    for (const { alt, src } of images) expect(alt.length, src).toBeGreaterThan(15);
    const bytes = files.reduce((sum, file) => sum + statSync(join(ROOT, file)).size, 0);
    expect(bytes).toBeLessThan(1_500_000);
  });

  it('leads somewhere with every link: a file of the repo, a heading, or https', () => {
    const headings = [...README.matchAll(/^#{1,6} (.+)$/gm)].map((m) => anchor(m[1] ?? ''));
    expect(links).toContain('#get-your-own-copy');
    for (const link of links) {
      if (link.startsWith('#')) expect(headings).toContain(link.slice(1));
      else if (!link.startsWith('https://')) expect(existsSync(join(ROOT, link)), link).toBe(true);
    }
  });

  it("sets a copy up with the guide's commands, without the legacy notes", () => {
    const guide = commands(GUIDE, 'First-time setup on a fresh account');
    const seed = (command: string): boolean => /--file |npm run migrate/.test(command);
    // "skip the three seed lines", says the guide: an empty copy is the rest.
    expect(guide.filter(seed)).toHaveLength(3);
    const [clone, install, login, ...setup] = commands(README, '## Get your own copy');
    // The public repository is matmind-app; OWNER stands for the account it lives under.
    expect(clone).toMatch(
      /^git clone https:\/\/github\.com\/[A-Za-z0-9-]+\/matmind-app\.git && cd matmind-app$/,
    );
    expect([install, login]).toEqual(['npm install', 'npx wrangler login']);
    expect(setup).toEqual(guide.filter((command) => !seed(command)));
  });

  it("states the code's own numbers", () => {
    // Node: what Vite asks for, the strictest of the tools the setup runs.
    expect(read('node_modules/vite/package.json')).toContain('"node": "^20.19.0 ||');
    expect(README).toContain('20.19 or newer');
    // "Five minutes on the sofa", and the four lines of the Rehearse poster.
    expect(PHASES.reduce((sum, phase) => sum + phase.durationS, 0)).toBe(5 * 60);
    expect(README).toContain('Five minutes on the sofa.');
    const poster = words(images.find(({ src }) => src.includes('rehearse'))?.alt ?? '');
    const at = PHASES.map((phase) =>
      Math.max(...phase.prompts.map((prompt) => poster.indexOf(words(prompt)))),
    );
    expect(Math.min(...at)).toBeGreaterThan(0);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The note: the training days and the end of a review day, set in the code.
    const days = `${TRAINING_DAYS.slice(0, -1).join(', ')} and ${TRAINING_DAYS.at(-1)}`;
    expect(README).toContain(`the training days (${days}, in \`src/shared/constants.ts\`)`);
    expect(README).toContain('(midnight in Paris, in `src/shared/day.ts`)');
    expect(parisDayKey('2026-07-01T21:59:59.000Z')).toBe('2026-07-01');
    expect(parisDayKey('2026-07-01T22:00:00.000Z')).toBe('2026-07-02');
    // The same Today in both documents' pictures.
    expect(README).toContain('18 cards to review');
    expect(GUIDE).toContain('18 cards to review');
  });

  it("sends nobody to the owner's app, and promises nothing a new copy lacks", () => {
    expect(README).not.toContain('workers.dev');
    expect(README).not.toMatch(/streak/i);
    expect(README).not.toContain('🔥');
    // A new copy holds no concept, and that text is not ours to give away.
    expect(README).not.toMatch(/mental models?|concepts?/i);
    // The export's limit, said plainly for as long as it is true.
    expect(README).toContain("Your review history isn't in there.");
    expect(read('src/worker/export.ts')).not.toMatch(/review_log|srs_state/);
  });
});
