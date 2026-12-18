/**
 * The demo deck (scripts/demo/demo-deck.json): the deck `npm run demo:seed` loads into a
 * local database and the pictures in docs/screenshots and docs/readme show. It keeps the
 * test deck's positions and cards, types each card as the dedup test deck does, and
 * stands in the house format, so Library → Check formatting finds nothing to change.
 */
import { describe, expect, it } from 'vitest';
import { loadDemoDeck } from '../scripts/demo/seed-demo';
import { seedToSql } from '../scripts/migrate/migrate';
import { tidyNotes } from '../src/shared/notesFormat';
import type { PositionRow, TechniqueRow } from '../src/shared/types';
import { DECK_CARDS } from './helpers/dedupDeck';
import { readTestDeck } from './helpers/testDeck';

const demo = loadDemoDeck();
const testDeck = readTestDeck<{ positions: PositionRow[]; techniques: TechniqueRow[] }>();

describe('the demo deck', () => {
  it("has the test deck's positions and cards: same ids, names, places and destinations", () => {
    const place = (p: PositionRow) => [p.id, p.name, p.kind, p.type, p.sort_order];
    expect(demo.positions.map(place)).toEqual(testDeck.positions.map(place));
    const where = (t: TechniqueRow) => [t.id, t.position_id, t.name, t.leads_to, t.priority];
    expect(demo.techniques.map(where)).toEqual(testDeck.techniques.map(where));
  });

  it('types every card as the dedup test deck does (the deck after the 0006 fill and 0008)', () => {
    const types = new Map(DECK_CARDS.map((c) => [c.id, c.type]));
    expect(demo.techniques.map((t) => [t.id, t.type])).toEqual(
      demo.techniques.map((t) => [t.id, types.get(t.id)]),
    );
  });

  it('gives every review card a situation and notes, in the house format', () => {
    const review = demo.techniques.filter((t) => t.type !== 'reference');
    expect(review.length).toBeGreaterThan(50);
    for (const t of review) {
      expect(t.trigger?.trim(), t.id).toBeTruthy();
      expect(t.notes_md.trim(), t.id).toBeTruthy();
      const tidy = tidyNotes(t.notes_md, { reviewCard: true, titles: [t.name] });
      expect(tidy.text, t.id).toBe(t.notes_md);
      expect(tidy.advice, t.id).toEqual([]);
    }
  });

  it('starts fresh: no concept, no review, every card new and due on the same day', () => {
    expect(demo.concepts).toEqual([]);
    expect(demo.technique_concepts).toEqual([]);
    expect(demo.review_log).toEqual([]);
    expect(new Set(demo.srs_state.map((s) => s.next_review)).size).toBe(1);
    for (const s of demo.srs_state) {
      expect(s).toMatchObject({ repetitions: 0, interval_days: 0, last_review: null });
    }
  });

  it("becomes SQL with the migration's own generator: one row per position, card and schedule", () => {
    const rows = seedToSql(demo).match(/^INSERT OR REPLACE INTO /gm) ?? [];
    expect(rows).toHaveLength(demo.positions.length + 2 * demo.techniques.length);
  });
});
