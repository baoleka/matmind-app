/**
 * Instants compared by value (max review run 1, schemas.ts:20): the schema
 * accepts any fraction length (migrated rows keep six digits or none), and as
 * text "…:00Z" sorts after "…:00.500Z" though it is 500 ms earlier — a write
 * stamped that way lost, or won, last-write-wins the wrong way round.
 */
import { describe, expect, it } from 'vitest';
import { decideLww as clientLww } from '../src/app/sync/engine';
import { compareInstants, instantAfter, latestInstant, stampAfter } from '../src/shared/instant';
import { decideLww as serverLww } from '../src/worker/db';

const BARE = '2026-10-31T10:00:00Z';
const HALF = '2026-10-31T10:00:00.500Z';
const MICRO = '2026-10-31T10:00:00.000000Z';
const MILLI = '2026-10-31T10:00:00.000Z';

describe('compareInstants', () => {
  it('orders by time, whatever the fraction length; the same millisecond is a tie', () => {
    expect(HALF > BARE).toBe(false); // the text order the old comparisons used
    expect(compareInstants(HALF, BARE)).toBeGreaterThan(0);
    expect(compareInstants(BARE, HALF)).toBeLessThan(0);
    expect(compareInstants(MICRO, MILLI)).toBe(0);
    expect(compareInstants(MICRO, BARE)).toBe(0);
  });

  it('latestInstant picks by time too', () => {
    expect(latestInstant([HALF, BARE])).toBe(HALF);
    expect(latestInstant([BARE, HALF, null, undefined])).toBe(HALF);
    expect(latestInstant([])).toBe('');
  });
});

describe('last-write-wins by value, on the Worker and on the device', () => {
  it('a write 500 ms later wins over a stored row written without a fraction', () => {
    expect(serverLww(HALF, BARE, BARE)).toEqual({ action: 'overwrite', conflict: false });
    expect(clientLww(HALF, BARE, BARE)).toMatchObject({ apply: true, conflict: false });
    expect(serverLww(BARE, HALF, HALF)).toEqual({ action: 'lose' });
  });

  it('the same instant in two precisions is a tie', () => {
    expect(serverLww(MILLI, MICRO, MICRO)).toEqual({ action: 'noop' });
    expect(clientLww(MILLI, MICRO, MICRO)).toMatchObject({ apply: false, conflict: false });
  });
});

describe('a write floored after the stored row lands 1–999 ms after it (owner decision 2026-10-31)', () => {
  // Two devices trailing one stored row both stamped stored + 1 ms: the
  // second push tied and reverted without a trace (max review #35, #43–#45).
  const STORED = '2026-10-31T10:02:00.000Z';
  const TRAILING = '2026-10-31T10:00:00.000Z';
  const offset = (instant: string): number => Date.parse(instant) - Date.parse(STORED);

  it('a random spread over 1..999 ms, not always +1', () => {
    expect(offset(instantAfter(TRAILING, STORED, () => 0))).toBe(1);
    expect(offset(instantAfter(TRAILING, STORED, () => 0.999_999))).toBe(999);
    const offsets = new Set(
      Array.from({ length: 50 }, () => offset(instantAfter(TRAILING, STORED))),
    );
    for (const ms of offsets) expect(ms >= 1 && ms <= 999, String(ms)).toBe(true);
    expect(offsets.size).toBeGreaterThan(1);
  });

  it('a clock past the stored row keeps its own instant; a new row the clock', () => {
    const ahead = '2026-10-31T10:05:00.000Z';
    expect(instantAfter(ahead, STORED)).toBe(ahead);
    expect(stampAfter(ahead, { updated_at: STORED })).toBe(ahead);
    expect(stampAfter(TRAILING, null)).toBe(TRAILING);
    // An unparsable stored instant floors nothing (it threw an Invalid Date).
    expect(instantAfter(TRAILING, 'not an instant')).toBe(TRAILING);
  });
});
