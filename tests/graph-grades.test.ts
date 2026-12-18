/**
 * Graph grading vocabulary (Phase 2 spec §4.7, §6, §7.2): the binary map
 * (Got it → 4, Missed → 1, never 3 for a miss, never 5 from a tap), the
 * override precedence, the `NodeSrsInfo → PreviewSrs` adapter over the ONE
 * shared `previewGrade` (re-exported, never re-implemented), and the
 * reporting lines (`outcomeText` = the self-test's `reviewFeedback`,
 * `sessionLine`, calibration).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BINARY_QUALITY,
  CALIBRATION_ZERO,
  calibration,
  calibrationLine,
  isQuality,
  outcomeText,
  previewGrade,
  previewGradeFor,
  qualityFor,
  sessionLine,
  sessionTally,
  toPreviewSrs,
  type GradeOutcome,
} from '../src/app/screens/graph/learn/grades';
import { reviewFeedback } from '../src/app/screens/technique/techniqueLogic';
import * as shared from '../src/shared/srs';
import type { SrsStateRow } from '../src/shared/types';
import { T0, reviewed, seedView, withSrs } from './helpers/graphHarness';
import { listDir } from './helpers/walk';

const view = seedView();
const ID = 'entry_to_slx';

function srsOf(v = view, id = ID) {
  const srs = v.nodes.get(id)?.srs;
  if (srs === undefined) throw new Error(`no node ${id}`);
  return srs;
}

describe('binary map + override', () => {
  it('Got it → 4 (Good), Missed → 1 (Wrong)', () => {
    expect(BINARY_QUALITY).toEqual({ hit: 4, miss: 1 });
    expect(qualityFor(true)).toBe(4);
    expect(qualityFor(false)).toBe(1);
  });

  it('a valid 0–5 override (GradeRow) wins; anything else falls back to the binary map', () => {
    expect(qualityFor(false, 5)).toBe(5);
    expect(qualityFor(true, 0)).toBe(0);
    expect(qualityFor(true, 3)).toBe(3);
    for (const bad of [2.5, 6, -1, Number.NaN]) {
      expect(qualityFor(true, bad)).toBe(4);
      expect(qualityFor(false, bad)).toBe(1);
    }
  });

  it('never yields anything but an integer 0–5 (any hit, any override)', () => {
    const overrides = [undefined, -3, -1, 0, 0.5, 1, 2, 2.5, 3, 4, 5, 5.0001, 6, 99, Number.NaN];
    for (const hit of [true, false]) {
      for (const o of overrides) expect(isQuality(qualityFor(hit, o))).toBe(true);
    }
  });

  it('isQuality rejects 2.5 / 6 / −1 / NaN', () => {
    for (const bad of [2.5, 6, -1, Number.NaN]) expect(isQuality(bad)).toBe(false);
  });
});

describe('one previewGrade (src/shared/srs.ts), adapted for graph nodes', () => {
  it('re-exports the shared implementation — never a second copy', () => {
    expect(previewGrade).toBe(shared.previewGrade);
    expect(isQuality).toBe(shared.isQuality);
  });

  it('a technique with no srs row (or no SRS at all) previews as a new card', () => {
    const noRow = withSrs(view, ID, {
      intervalDays: 0,
      repetitions: 0,
      easeFactor: 2.5,
      lastReview: null,
      nextReview: null,
    });
    expect(toPreviewSrs(srsOf(noRow))).toBeUndefined();
    expect(toPreviewSrs(null)).toBeUndefined();
    expect(previewGradeFor(null, 4, T0)).toEqual(previewGrade(undefined, 4, T0));
    expect(previewGradeFor(srsOf(noRow), 4, T0)).toMatchObject({ advances: true, short: '→ 1 d' });
  });

  it('camelCase → snake_case: the preview of a node equals the preview of its row', () => {
    const row: SrsStateRow = {
      technique_id: ID,
      ease_factor: 2.36,
      interval_days: 9,
      repetitions: 3,
      next_review: '2026-07-15T09:00:00.000Z',
      last_review: '2026-07-06T09:00:00.000Z',
      seed_ease_factor: 2.36,
      seed_interval_days: 9,
      seed_repetitions: 3,
      seed_next_review: '2026-07-15T09:00:00.000Z',
      seed_last_review: '2026-07-06T09:00:00.000Z',
      updated_at: T0,
    };
    const v = seedView(T0, (s) => ({ ...s, srs_state: [...s.srs_state, row] }));
    for (const q of [0, 1, 2, 3, 4, 5] as const) {
      expect(previewGradeFor(srsOf(v), q, T0)).toEqual(previewGrade(row, q, T0));
    }
  });

  it('mastered review-ahead → 75 d; reviewed today and not due → logged only', () => {
    const mastered = withSrs(view, ID, reviewed(30, 2, { repetitions: 5 }));
    expect(previewGradeFor(srsOf(mastered), 4, T0)).toMatchObject({
      advances: true,
      intervalDays: 75,
      label: '→ 75 d',
    });
    const today = withSrs(view, ID, reviewed(7, 0, { repetitions: 3 }));
    expect(previewGradeFor(srsOf(today), 4, T0)).toEqual({
      advances: false,
      intervalDays: null,
      label: 'logged only, reviewed today',
      short: 'logged only',
    });
  });

  it('a card last advanced yesterday advances; one advanced earlier this Paris day is logged only', () => {
    // Its last ADVANCE was yesterday (the preview reads last_review only).
    const due = withSrs(view, ID, {
      intervalDays: 1,
      repetitions: 1,
      easeFactor: 2.5,
      lastReview: '2026-07-08T05:00:00.000Z',
      nextReview: '2026-07-09T05:00:00.000Z',
    });
    expect(previewGradeFor(srsOf(due), 4, T0)).toMatchObject({ advances: true, intervalDays: 3 });
    // Advanced earlier this Paris day and due again (only the 25-hour autumn
    // Sunday does that): logged only, as the fold counts one advance a day.
    const again = withSrs(view, ID, {
      intervalDays: 1,
      repetitions: 1,
      easeFactor: 2.5,
      lastReview: T0,
      nextReview: '2026-07-09T06:00:00.000Z',
    });
    expect(previewGradeFor(srsOf(again), 4, T0)).toMatchObject({ advances: false });
  });
});

describe('reporting lines', () => {
  const o = (quality: 0 | 1 | 2 | 3 | 4 | 5, advanced: boolean): GradeOutcome => ({
    quality,
    advanced,
    nextReview: advanced ? '2026-07-12T12:00:00.000Z' : null,
  });

  it('outcomeText is the self-test feedback, verbatim', () => {
    for (const g of [o(4, true), o(1, true), o(4, false)]) {
      expect(outcomeText(g, T0)).toBe(reviewFeedback(g.quality, g.advanced, g.nextReview, T0));
    }
    expect(outcomeText(o(4, true), T0)).toBe('Graded 4/5 — next review in 3 days');
    expect(outcomeText(o(4, false), T0)).toBe(
      'Logged. Next review unchanged: already reviewed today',
    );
  });

  it('sessionTally counts graded / got it, and sessionLine adds logged only', () => {
    const none = new Map();
    const four = new Map([
      ['a', o(4, true)],
      ['b', o(1, true)],
      ['c', o(4, false)],
      ['d', o(5, true)],
    ]);
    const missed = new Map([['a', o(1, true)]]);
    expect(sessionTally(none)).toBe('Recall · 0 graded');
    expect(sessionTally(four)).toBe('Recall · 4 graded · 3 got it');
    expect(sessionTally(missed)).toBe('Recall · 1 graded');
    expect(sessionLine(none)).toBe(sessionTally(none));
    expect(sessionLine(four)).toBe(`${sessionTally(four)} · 1 logged only, schedule unchanged`);
    expect(sessionLine(missed)).toBe(sessionTally(missed));
  });

  it('calibration counts per stated confidence; unstated leaves the tally untouched', () => {
    let c = CALIBRATION_ZERO;
    expect(calibration(c, null, true)).toBe(c);
    c = calibration(c, 'sure', true);
    c = calibration(c, 'sure', true);
    c = calibration(c, 'sure', false);
    c = calibration(c, 'unsure', true);
    expect(c).toEqual({ sureHit: 2, sureMiss: 1, unsureHit: 1, unsureMiss: 0 });
    expect(CALIBRATION_ZERO).toEqual({ sureHit: 0, sureMiss: 0, unsureHit: 0, unsureMiss: 0 });
  });

  it('calibrationLine: only the sides used, null when nothing was stated', () => {
    expect(calibrationLine(CALIBRATION_ZERO)).toBeNull();
    expect(calibrationLine({ sureHit: 4, sureMiss: 1, unsureHit: 0, unsureMiss: 0 })).toBe(
      'Sure: 4/5 right',
    );
    expect(calibrationLine({ sureHit: 4, sureMiss: 1, unsureHit: 1, unsureMiss: 2 })).toBe(
      'Sure: 4/5 right · Unsure: 1/3 right',
    );
  });
});

describe('module rules (Phase 2 spec §1.1, §4.3)', () => {
  const read = (rel: string): string =>
    readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
  const importsOf = (src: string): string[] =>
    [...src.matchAll(/^import[^;]*?from '([^']+)';/gms)].map((m) => m[1] ?? '');

  it('learn/*.ts import no React, React Flow, DOM or kit module (Dexie only via marksRepo)', () => {
    const dir = '../src/app/screens/graph/learn/';
    const files = listDir(fileURLToPath(new URL(dir, import.meta.url))).filter((f) =>
      f.endsWith('.ts'),
    );
    expect(files.length).toBeGreaterThanOrEqual(12);
    for (const f of files) {
      const src = read(dir + f);
      for (const spec of importsOf(src)) {
        expect(spec, `${f} imports ${spec}`).not.toMatch(
          /^(react|react-dom|@xyflow\/react|motion\/react|dexie)/,
        );
        expect(spec, `${f} imports ${spec}`).not.toMatch(/\/ui\/kit\//);
        if (f !== 'marksRepo.ts') expect(spec, `${f} imports ${spec}`).not.toMatch(/\/db\//);
      }
      expect(src, f).not.toMatch(/\b(document|window)\./);
    }
  });

  it('src/shared/srs.ts never imports from screens (grades flow shared → graph only)', () => {
    for (const spec of importsOf(read('../src/shared/srs.ts'))) {
      expect(spec).not.toMatch(/screens/);
    }
  });
});
