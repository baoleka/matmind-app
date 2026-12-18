/**
 * The countdown ring while paused (adversarial review round 2 of 6d7d9ed).
 * With motion on, the arc's target leads the clock by one second, so each
 * 1 s sweep ends where the time really is (A8). That premise holds only while
 * the clock runs: paused, the timer stops, so the arc targets the time
 * actually left and the paused ring matches its clock (it used to settle one
 * second past it — an empty ring around "0:01").
 *
 * LIVE: the real RehearseSession on the fake DOM; `locate` is pinned to a
 * chosen second of phase 1's countdown, and the pause button is pressed.
 */
import { act, createElement } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocatedSegment, Timeline } from '../src/app/screens/rehearse/rehearseLogic';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';

const pinned = vi.hoisted(() => ({ offsetS: 0, reduced: false }));

vi.mock('motion/react', async () => {
  const { motionStandIn } = await import('./helpers/reviewHarness');
  return { ...motionStandIn(), useReducedMotionConfig: () => pinned.reduced };
});

vi.mock('../src/app/screens/rehearse/rehearseLogic', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/screens/rehearse/rehearseLogic')>();
  return {
    ...actual,
    locate: (timeline: Timeline, elapsedS: number): LocatedSegment =>
      actual.locate(timeline, elapsedS + pinned.offsetS),
  };
});

let dom: ReturnType<typeof installFakeDom>;

beforeEach(() => {
  dom = installFakeDom();
  vi.stubGlobal('navigator', { vibrate: () => true });
  // The session's timer never ticks here: the clock is pinned by `locate`.
  Object.assign(globalThis.window as object, {
    setInterval: () => 1,
    clearInterval: () => undefined,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  dom.uninstall();
  pinned.offsetS = 0;
  pinned.reduced = false;
});

const COUNTDOWN_START = 5 + 2; // PREPARE_S + INTRO_S
const GRIP_S = 60;
const secondsLeft = (left: number): number => COUNTDOWN_START + GRIP_S - left;

async function mountPaused(left: number) {
  const { RehearseSession } = await import('../src/app/screens/rehearse/RehearseScreen');
  const { createRoot } = await import('react-dom/client');
  pinned.offsetS = secondsLeft(left);
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        null,
        createElement(RehearseSession, {
          technique: null,
          phaseIndexes: [0],
          quick: false,
          sound: false,
          pettlep: false,
          onToggleSound: () => undefined,
          onFinish: () => undefined,
        }),
      ),
    );
  });
  const arcShare = (): number => {
    const arc = container.byClass('k-ring__arc') as FakeElement;
    const array = Number(arc.getAttribute('stroke-dasharray'));
    const offset = Number(arc.getAttribute('stroke-dashoffset'));
    return 1 - offset / array;
  };
  const clock = (): string => container.byClass('rh-clock')?.textContent ?? '';
  const running = arcShare();
  const arcBefore = container.byClass('k-ring__arc');
  const pause = container.byClass('rh-pause') as FakeElement;
  await act(async () => {
    (reactProps(pause).onClick as () => void)();
  });
  return {
    running,
    // Same <circle>: a pause never re-runs @starting-style (sound).
    sameArc: container.byClass('k-ring__arc') === arcBefore,
    paused: arcShare(),
    clock: clock(),
    pausedShown: container.textContent.includes('Tap anywhere to resume'),
    unmount: () => act(async () => root.unmount()),
  };
}

describe('the countdown ring while paused', () => {
  it('motion on: the paused ring matches its clock (1/60 at 0:01, 40/60 at 0:40), the same arc element', async () => {
    const last = await mountPaused(1);
    expect(last.sameArc).toBe(true);
    expect(last.pausedShown).toBe(true);
    expect(last.clock).toBe('0:01');
    // Running, it leads by a second (A8); paused, it shows the time left.
    expect(last.running).toBeCloseTo(0, 6);
    expect(last.paused).toBeCloseTo(1 / 60, 6);
    await last.unmount();

    const mid = await mountPaused(40);
    expect(mid.clock).toBe('0:40');
    expect(mid.running).toBeCloseTo(39 / 60, 6);
    expect(mid.paused).toBeCloseTo(40 / 60, 6);
    await mid.unmount();
  });

  it('reduced motion: the ring steps with its clock, paused or not (1/60 at 0:01)', async () => {
    pinned.reduced = true;
    const last = await mountPaused(1);
    expect(last.clock).toBe('0:01');
    expect(last.running).toBeCloseTo(1 / 60, 6);
    expect(last.paused).toBeCloseTo(1 / 60, 6);
    await last.unmount();
  });
});
