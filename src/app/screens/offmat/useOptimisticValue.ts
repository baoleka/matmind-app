/**
 * A control that answers at once (a checkbox, a toggle, an RPE, a stepper):
 * `run(next, write)` shows `next` immediately and runs the write — a failure
 * says so in a toast (`runOffmatWrite`) and the stored value shows again —
 * then hands the display back to the stored value (review of section 3):
 *
 * - each tap is the latest word: the echo of an EARLIER tap of the same
 *   burst (or the value it started from) never shows that value again — 7
 *   then 8 never flickers back to 7 — and an earlier tap's failure never
 *   drops the latest;
 * - once the latest write has committed, its echo — or any value that is
 *   not the burst's own, another device's edit included — takes over, and
 *   the tap is spent for good: a later change back to where it started
 *   (another device unticking) shows as it is;
 * - should no echo come (a newer edit from elsewhere that lands on the
 *   burst's own value), the stored value takes over ECHO_WAIT_MS after the
 *   commit anyway, so a tap can never stick.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { runOffmatWrite } from './offmatWrite';

/** How long a committed tap waits for its echo before the store takes over regardless. */
export const ECHO_WAIT_MS = 3000;

interface Pending<T> {
  /** The latest tap's value, shown. */
  value: T;
  /** Which tap: only the latest one settles or resets the display. */
  token: number;
  /** The stored value the burst started from, and its earlier taps' values. */
  own: readonly T[];
  /** The latest tap's write has committed. */
  settled: boolean;
}

export interface OptimisticValue<T> {
  value: T;
  run: (next: T, write: () => Promise<unknown>) => void;
}

export function useOptimisticValue<T>(stored: T): OptimisticValue<T> {
  const [pending, setPending] = useState<Pending<T> | null>(null);
  const tokens = useRef(0);
  /** The pending tap as of the last commit (or the last `run`): a new tap extends its burst. */
  const latest = useRef<Pending<T> | null>(null);
  useLayoutEffect(() => {
    latest.current = pending;
  });

  let value = stored;
  if (pending !== null) {
    const echoed = Object.is(stored, pending.value);
    const own = pending.own.some((v) => Object.is(v, stored));
    // Committed, and the store shows its echo or another word: it takes over.
    if (pending.settled && (echoed || !own)) setPending(null);
    else value = pending.value;
  }

  const drop = (token: number): void => {
    setPending((p) => (p !== null && p.token === token ? null : p));
  };

  const run = (next: T, write: () => Promise<unknown>): void => {
    tokens.current += 1;
    const token = tokens.current;
    const before = latest.current;
    const own = before === null ? [stored] : [...before.own, before.value];
    const tap: Pending<T> = { value: next, token, own, settled: false };
    latest.current = tap;
    setPending(tap);
    runOffmatWrite(
      write().then(() => {
        setPending((p) => (p !== null && p.token === token ? { ...p, settled: true } : p));
        setTimeout(() => drop(token), ECHO_WAIT_MS);
      }),
      () => drop(token),
    );
  };

  return { value, run };
}
