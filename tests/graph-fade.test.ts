/**
 * The two DOM-class drivers the effect runner calls on the flow root
 * (phase2 spec §4.6 / §5.5 / §7.2): the dim-change fade (motion/fade.ts) and
 * the grade ripple (motion/ripple.ts). Both take the root and the timers
 * structurally, so a fake element and a fake clock drive them here — no DOM
 * environment, every attribute / class write is observable.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  FADE,
  FADE_ATTR,
  FADE_SLACK_MS,
  cancelFade,
  fadeHoldMs,
  fadeMode,
  runFade,
  type FadeRoot,
  type FadeTimers,
} from '../src/app/screens/graph/motion/fade';
import {
  RIPPLE_CLASS,
  runRipple,
  type RippleHost,
  type RippleNode,
  type RippleRoot,
} from '../src/app/screens/graph/motion/ripple';
import { RIPPLE, rippleSchedule } from '../src/app/screens/graph/learn/ripple';

// ─── Fakes ───────────────────────────────────────────────────────────────────

interface FakeClock extends FadeTimers {
  pending(): { ms: number; handle: number }[];
  /** Run every timer due within `ms` of now (in due order), advancing the clock. */
  advance(ms: number): void;
}

function fakeClock(): FakeClock {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void; ms: number }>();
  return {
    setTimeout(fn, ms) {
      const handle = next++;
      timers.set(handle, { at: now + ms, fn, ms });
      return handle;
    },
    clearTimeout(handle) {
      timers.delete(handle);
    },
    pending: () => [...timers].map(([handle, t]) => ({ handle, ms: t.ms })),
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at);
        const first = due[0];
        if (first === undefined) break;
        timers.delete(first[0]);
        now = first[1].at;
        first[1].fn();
      }
      now = until;
    },
  };
}

interface FakeFadeRoot extends FadeRoot {
  attrs: Map<string, string>;
  log: string[];
  nodes: number;
}

function fakeFadeRoot(nodes: number): FakeFadeRoot {
  const root: FakeFadeRoot = {
    attrs: new Map(),
    log: [],
    nodes,
    querySelectorAll(selectors) {
      root.log.push(`query ${selectors}`);
      return { length: selectors === '.react-flow__node' ? root.nodes : 0 };
    },
    setAttribute(name, value) {
      root.log.push(`set ${name}=${value}`);
      root.attrs.set(name, value);
    },
    removeAttribute(name) {
      root.log.push(`remove ${name}`);
      root.attrs.delete(name);
    },
    getBoundingClientRect() {
      root.log.push('reflow');
      return {};
    },
  };
  return root;
}

// ─── Fade ────────────────────────────────────────────────────────────────────

describe('FADE (spec §4.6 / §5.3)', () => {
  it('pins 200 ms per node, 150 ms group, cap 40', () => {
    expect(FADE).toEqual({ nodesMs: 200, groupMs: 150, cap: 40 });
    expect(FADE_ATTR).toBe('data-fade');
    expect(fadeHoldMs('nodes')).toBe(FADE.nodesMs + FADE_SLACK_MS);
    expect(fadeHoldMs('group')).toBe(FADE.groupMs + FADE_SLACK_MS);
  });
});

describe('fadeMode — the 40 animated element cap', () => {
  it('counts the rendered React Flow nodes: ≤ 40 per node, 41+ one group crossfade', () => {
    expect(fadeMode(fakeFadeRoot(0))).toBe('nodes');
    expect(fadeMode(fakeFadeRoot(40))).toBe('nodes');
    expect(fadeMode(fakeFadeRoot(41))).toBe('group');
    const root = fakeFadeRoot(12);
    fadeMode(root);
    expect(root.log).toEqual(['query .react-flow__node']);
  });
});

describe('runFade', () => {
  let clock: FakeClock;
  beforeEach(() => {
    clock = fakeClock();
  });

  it("'nodes' puts data-fade on the root for the transition, then takes it off", () => {
    const root = fakeFadeRoot(10);
    runFade(root, 'nodes', false, clock);
    expect(root.attrs.get(FADE_ATTR)).toBe('nodes');
    expect(root.log).toEqual([`set ${FADE_ATTR}=nodes`]);
    expect(clock.pending().map((t) => t.ms)).toEqual([fadeHoldMs('nodes')]);
    clock.advance(fadeHoldMs('nodes') - 1);
    expect(root.attrs.get(FADE_ATTR)).toBe('nodes');
    clock.advance(1);
    expect(root.attrs.has(FADE_ATTR)).toBe(false);
  });

  it("'group' replays the crossfade keyframes: remove, flush, set", () => {
    const root = fakeFadeRoot(60);
    runFade(root, 'group', false, clock);
    expect(root.log).toEqual([`remove ${FADE_ATTR}`, 'reflow', `set ${FADE_ATTR}=group`]);
    expect(clock.pending().map((t) => t.ms)).toEqual([fadeHoldMs('group')]);
    clock.advance(fadeHoldMs('group'));
    expect(root.attrs.has(FADE_ATTR)).toBe(false);
  });

  it('reduced motion always takes the one group crossfade (opacity only, --g-fade)', () => {
    const root = fakeFadeRoot(5);
    runFade(root, 'nodes', true, clock);
    expect(root.attrs.get(FADE_ATTR)).toBe('group');
  });

  it('is interruptible: a second fade restarts the hold, never stacks timers', () => {
    const root = fakeFadeRoot(10);
    runFade(root, 'nodes', false, clock);
    clock.advance(200);
    runFade(root, 'nodes', false, clock);
    expect(clock.pending()).toHaveLength(1);
    // The first hold would have ended at 300 ms; the attribute survives it.
    clock.advance(150);
    expect(root.attrs.get(FADE_ATTR)).toBe('nodes');
    clock.advance(fadeHoldMs('nodes'));
    expect(root.attrs.has(FADE_ATTR)).toBe(false);
  });

  it('switching to a group mid-fade replays the keyframes on the same root', () => {
    const root = fakeFadeRoot(10);
    runFade(root, 'nodes', false, clock);
    root.nodes = 50;
    runFade(root, fadeMode(root), false, clock);
    expect(root.attrs.get(FADE_ATTR)).toBe('group');
    expect(clock.pending()).toHaveLength(1);
  });

  it('cancelFade drops the attribute and the pending hold at once', () => {
    const root = fakeFadeRoot(10);
    runFade(root, 'nodes', false, clock);
    cancelFade(root, clock);
    expect(root.attrs.has(FADE_ATTR)).toBe(false);
    expect(clock.pending()).toHaveLength(0);
  });
});

// ─── Ripple ──────────────────────────────────────────────────────────────────

interface FakeHost extends RippleHost {
  classes: Set<string>;
  props: Map<string, string>;
}

function fakeHost(): FakeHost {
  const host: FakeHost = {
    classes: new Set(),
    props: new Map(),
    classList: {
      add: (...tokens) => tokens.forEach((t) => host.classes.add(t)),
      remove: (...tokens) => tokens.forEach((t) => host.classes.delete(t)),
    },
    style: {
      setProperty: (name, value) => {
        host.props.set(name, value ?? '');
      },
      removeProperty: (name) => {
        const old = host.props.get(name) ?? '';
        host.props.delete(name);
        return old;
      },
    },
  };
  return host;
}

interface FakeRippleRoot extends RippleRoot {
  hosts: Map<string, FakeHost>;
  reflows: number;
  selectors: string[];
}

/** A flow root whose rendered nodes are `ids` (anything else is "culled"). */
function fakeRippleRoot(ids: readonly string[]): FakeRippleRoot {
  const hosts = new Map(ids.map((id) => [id, fakeHost()] as const));
  const root: FakeRippleRoot = {
    hosts,
    reflows: 0,
    selectors: [],
    querySelectorAll(selectors) {
      root.selectors.push(selectors);
      return ids.map((id): RippleNode => ({
        getAttribute: (name) => (name === 'data-id' ? id : null),
        querySelector: (inner) => {
          root.selectors.push(inner);
          return hosts.get(id) ?? null;
        },
      }));
    },
    getBoundingClientRect() {
      root.reflows++;
      return {};
    },
  };
  return root;
}

describe('runRipple (motion/ripple.ts, REQ-ripple-*)', () => {
  let clock: FakeClock;
  beforeEach(() => {
    clock = fakeClock();
  });

  it('rings each rendered node of the schedule with its hop and tone, then cleans up', () => {
    const root = fakeRippleRoot(['entry_to_slx', 'single_leg_x']);
    const schedule = rippleSchedule([['entry_to_slx'], ['single_leg_x'], ['culled_one']], false);
    const lit = runRipple(root, schedule, 'hit', clock);
    expect(lit).toBe(2);
    expect(root.selectors).toContain('.react-flow__node');
    expect(root.selectors).toContain('.n-pos-inner, .n-tech-inner');
    const first = root.hosts.get('entry_to_slx');
    const second = root.hosts.get('single_leg_x');
    expect([...(first?.classes ?? [])]).toEqual([RIPPLE_CLASS, 'tone-hit']);
    expect(first?.props.get('--hop')).toBe('0');
    expect(second?.props.get('--hop')).toBe('1');
    // One style flush for the whole wave, one cleanup timer.
    expect(root.reflows).toBe(1);
    expect(clock.pending().map((t) => t.ms)).toEqual([RIPPLE.cleanupMs]);
    clock.advance(RIPPLE.cleanupMs);
    expect(first?.classes.size).toBe(0);
    expect(second?.props.has('--hop')).toBe(false);
  });

  it('the last ring ends before the cleanup (≤ 4 hops · 60 ms + 260 ms)', () => {
    expect(RIPPLE.maxHops * RIPPLE.hopMs + RIPPLE.ringMs).toBeLessThanOrEqual(500);
    expect(RIPPLE.cleanupMs).toBeGreaterThan(RIPPLE.maxHops * RIPPLE.hopMs + RIPPLE.ringMs);
  });

  it('a miss rings in the neutral tone', () => {
    const root = fakeRippleRoot(['a']);
    runRipple(root, [{ id: 'a', hop: 0 }], 'miss', clock);
    expect(root.hosts.get('a')?.classes.has('tone-miss')).toBe(true);
    expect(root.hosts.get('a')?.classes.has('tone-hit')).toBe(false);
  });

  it('a node rippled again restarts, and the older cleanup leaves the newer ring alone', () => {
    const root = fakeRippleRoot(['a']);
    runRipple(root, [{ id: 'a', hop: 2 }], 'miss', clock);
    clock.advance(400);
    runRipple(root, [{ id: 'a', hop: 0 }], 'hit', clock);
    const host = root.hosts.get('a');
    expect([...(host?.classes ?? [])]).toEqual([RIPPLE_CLASS, 'tone-hit']);
    expect(host?.props.get('--hop')).toBe('0');
    clock.advance(200); // the first run's cleanup fires here
    expect(host?.classes.has(RIPPLE_CLASS)).toBe(true);
    clock.advance(400);
    expect(host?.classes.size).toBe(0);
  });

  it('does nothing for an empty schedule (reduced motion) or a fully culled wave', () => {
    const root = fakeRippleRoot(['a']);
    expect(runRipple(root, rippleSchedule([['a']], true), 'hit', clock)).toBe(0);
    expect(root.selectors).toEqual([]);
    expect(runRipple(root, [{ id: 'gone', hop: 0 }], 'hit', clock)).toBe(0);
    expect(root.reflows).toBe(0);
    expect(clock.pending()).toHaveLength(0);
  });

  it('keeps the first hop when an id appears in two waves', () => {
    const root = fakeRippleRoot(['a']);
    runRipple(
      root,
      [
        { id: 'a', hop: 1 },
        { id: 'a', hop: 3 },
      ],
      'hit',
      clock,
    );
    expect(root.hosts.get('a')?.props.get('--hop')).toBe('1');
  });
});
