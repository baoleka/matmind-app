/**
 * The test deck, tests/fixtures/test-deck.json: the owner's deck with filler
 * in place of the owner's words (scripts/content/gen-test-deck.ts). The tests
 * that need a deck of real size read it here, so they run on a fresh copy,
 * which has no scripts/migrate/seed.json (made from the legacy notes, on the
 * owner's machine). A test of the owner's own deck reads seed.json and skips
 * without it (tests/fresh-copy.test.ts).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TEST_DECK_PATH = fileURLToPath(new URL('../fixtures/test-deck.json', import.meta.url));

/** The deck as JSON, typed by the caller: each test declares the tables it reads. */
export function readTestDeck<T>(): T {
  return JSON.parse(readFileSync(TEST_DECK_PATH, 'utf8')) as T;
}
