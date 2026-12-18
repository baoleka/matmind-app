/**
 * The notes house format's promises, over generated notes (seeded, so a
 * failure replays) and the dedup test deck (tests/helpers/dedupDeck.ts):
 * - idempotent: tidying a tidied note changes nothing;
 * - layout only: the same non-blank lines, the same words in the same order;
 * - the duplicate checker reads the tidied note exactly as the note
 *   (`noteReadings`, with and without titles), and finds the same lines new
 *   in it against the other (`novelNotes`).
 * The regular grammar (what notes are made of) never trips the safety net;
 * the wild one (mixed tabs, indented headings, odd lines) only has to keep
 * the promises.
 *
 * And the AI fix's word rule (shared/notesFix.ts) agrees: whatever the tidy
 * does — with the net, or without it as the AI fix tidies — keeps the rule,
 * so the two proofs can never contradict each other on a layout change.
 */
import { describe, expect, it } from 'vitest';
import { normalizeNoteLine, noteReadings, novelNotes } from '../src/shared/dedup';
import { keepsWords, tidyForFix } from '../src/shared/notesFix';
import { formatNotes, tidyNotes } from '../src/shared/notesFormat';
import { DECK_CARDS } from './helpers/dedupDeck';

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

const WORDS = [
  'grip',
  'sleeve',
  'hip',
  'escape',
  'frame',
  'knee',
  'underhook',
  'post',
  'shin',
  'whizzer',
  'collar',
  'base',
  'sprawl',
  'pass',
  'sweep',
  'he',
  'opponent',
  'far',
  'arm',
  'leg',
  'head',
  'drive',
  'pull',
  'the',
];
const CONDITIONS = ['If', 'When', 'Against', 'if', 'Otherwise'];

function generator(seed: number, wild: boolean) {
  const rand = mulberry32(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
  const words = (min: number, max: number): string =>
    Array.from({ length: min + Math.floor(rand() * (max - min + 1)) }, () => pick(WORDS)).join(' ');
  const indent = (): string => {
    const depth = Math.floor(rand() * 3);
    if (wild && rand() < 0.2) return '\t'.repeat(depth);
    if (rand() < 0.2) return ' '.repeat(depth * 2 + 1);
    return '  '.repeat(depth);
  };
  const marker = (): string =>
    pick(['- ', '- ', '- ', '* ', '-  ', ...(wild ? ['-\t', '+ '] : [])]);
  const line = (): string => {
    const roll = rand();
    if (roll < 0.3) {
      const arrow = rand() < 0.2 ? ` → ${words(1, 3)}` : '';
      const bold = rand() < 0.15 ? ` **${pick(WORDS)}**` : '';
      return `${indent()}${marker()}${words(1, 6)}${bold}${arrow}`;
    }
    if (roll < 0.45) {
      // A condition with its answer, a label item, or one too long to bold.
      const cond = pick(CONDITIONS);
      const long = rand() < 0.15 ? ` ${words(12, 16)}` : ` ${words(1, 4)}`;
      const head = cond === 'Otherwise' && rand() < 0.5 ? cond : `${cond}${long}`;
      const lead = rand() < 0.8 ? '' : indent();
      return rand() < 0.75 ? `${lead}- ${head}: ${words(1, 5)}` : `${lead}- ${head}:`;
    }
    if (roll < 0.52) return `**${words(1, 3)}:**`;
    if (roll < 0.58) return `${pick(CONDITIONS)} ${words(1, 5)}:`;
    if (roll < 0.66) {
      const lead = wild && rand() < 0.3 ? '  ' : '';
      return `${lead}${'#'.repeat(1 + Math.floor(rand() * (wild ? 6 : 3)))} ${words(1, 3)}`;
    }
    if (roll < 0.72) return words(2, 8);
    if (roll < 0.76) return `1. ${words(1, 4)}`;
    if (roll < 0.79) return '---';
    if (roll < 0.81) return '*Added from inbox 2026-10-01*';
    return '';
  };
  return (): string => {
    const count = 2 + Math.floor(rand() * 8);
    const rows = Array.from({ length: count }, () => {
      const row = line();
      return rand() < 0.1 ? `${row}${pick([' ', '  ', '\t'])}` : row;
    });
    const eol = rand() < 0.1 ? '\r\n' : '\n';
    return `${rand() < 0.1 ? eol : ''}${rows.join(eol)}${rand() < 0.1 ? eol : ''}`;
  };
}

/** The words of a note's lines, in order (markup carries none). */
const wordsOf = (text: string): string[] =>
  text
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .flatMap((row) => row.match(/[\p{L}\p{N}]+/gu) ?? []);

const nonBlank = (text: string): number =>
  text
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .filter((row) => row.trim() !== '').length;

/** What `novelNotes` finds new, line by line, as comparable words. */
const novelLines = (newNotes: string, existing: string): string[] =>
  novelNotes(newNotes, existing)
    .novel.split('\n')
    .filter((row) => row.trim() !== '')
    .map(normalizeNoteLine);

const headingNames = (text: string): string[] =>
  text
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((row) => /^\s*#{1,6}\s+(\S.*)$/u.exec(row)?.[1]?.trim() ?? '')
    .filter((name) => name !== '');

function expectPromises(note: string, label: string): string {
  const tidy = formatNotes(note);
  expect(formatNotes(tidy), `${label}: idempotent`).toBe(tidy);
  expect(nonBlank(tidy), `${label}: lines`).toBe(nonBlank(note));
  expect(wordsOf(tidy), `${label}: words`).toEqual(wordsOf(note));
  expect(JSON.stringify(noteReadings(tidy)), `${label}: reading`).toBe(
    JSON.stringify(noteReadings(note)),
  );
  const titles = headingNames(note);
  expect(JSON.stringify(noteReadings(tidy, titles)), `${label}: reading with titles`).toBe(
    JSON.stringify(noteReadings(note, titles)),
  );
  expect(novelLines(tidy, note), `${label}: new against the note`).toEqual(novelLines(note, note));
  expect(novelLines(note, tidy), `${label}: the note against the tidied`).toEqual(
    novelLines(tidy, tidy),
  );
  return tidy;
}

describe('the house format keeps its promises (seeded fuzz)', () => {
  it('regular notes: every promise holds, and the safety net never has to step in', () => {
    const next = generator(20261028, false);
    let changed = 0;
    for (let i = 0; i < 1000; i += 1) {
      const note = next();
      const tidy = expectPromises(note, `regular #${i}: ${JSON.stringify(note)}`);
      if (tidy !== note) changed += 1;
      const kept = tidyNotes(note).advice.filter((f) => f.rule === 'kept-as-is');
      expect(kept, `regular #${i}: ${JSON.stringify(note)}`).toEqual([]);
    }
    // The grammar is untidy on purpose: most notes change.
    expect(changed).toBeGreaterThan(500);
  }, 60_000);

  it('wild notes (tabs, indented headings, odd markers): every promise holds', () => {
    const next = generator(4242, true);
    for (let i = 0; i < 1000; i += 1) {
      const note = next();
      expectPromises(note, `wild #${i}: ${JSON.stringify(note)}`);
    }
  }, 60_000);

  it('the dedup test deck (first lines of every card): every promise holds', () => {
    for (const card of DECK_CARDS) expectPromises(card.notes_md, card.id);
  });
});

describe('the AI fix word rule holds for every tidy (seeded fuzz)', () => {
  const expectWordRule = (note: string, label: string): void => {
    for (const tidy of [formatNotes(note), tidyForFix(note, 'Fuzz Card').text]) {
      expect(keepsWords(note, tidy, 'Fuzz Card'), label).toEqual({ ok: true });
    }
  };

  it('regular and wild notes: the tidied note keeps every word, in its order', () => {
    const regular = generator(20261103, false);
    const wild = generator(1103, true);
    for (let i = 0; i < 1000; i += 1) {
      const note = regular();
      expectWordRule(note, `regular #${i}: ${JSON.stringify(note)}`);
    }
    for (let i = 0; i < 1000; i += 1) {
      const note = wild();
      expectWordRule(note, `wild #${i}: ${JSON.stringify(note)}`);
    }
  }, 60_000);

  it('the dedup test deck: every card tidied keeps the word rule', () => {
    for (const card of DECK_CARDS) expectWordRule(card.notes_md, card.id);
  });
});
