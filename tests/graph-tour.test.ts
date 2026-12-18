/**
 * Flow rehearsal helpers (Phase 2 spec §4.5, REQ-tour-*): alternatives, the
 * branch splice (mid / dead end / truncated), the A-game finish, drawn edges
 * per phase, the honest clock (paused time never counts) and the one-shot
 * 10-minute nudge; and the reducer half (store/tour.ts): start from pick /
 * preview / drill, reveal / next / prev / loop / branch, intent-epoch
 * pacing, pauses, the nudge, honest logging, summary grading, the exit rule
 * and the `chain/step` alias; and the step framing on the real seed map
 * (every step's strip legible and above the step card, never the overview).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildChainRoute,
  chainHighlight,
  type ChainStep,
} from '../src/app/screens/graph/graphLogic';
import { drawnEdges, routeEdges, tourAlternatives } from '../src/app/screens/graph/learn/tour';
import { TOUR, nudgeDue, tourDurationS } from '../src/app/screens/graph/learn/tourClock';
import { pickFinish, rehearseFrom, tourBranch } from '../src/app/screens/graph/learn/tourPlan';
import { rippleHops } from '../src/app/screens/graph/learn/ripple';
import { drillRoute } from '../src/app/screens/graph/learn/tonight';
import type { LayoutPoint } from '../src/app/screens/graph/layout/persist';
import {
  FIT_PAD_PX,
  STRIP_LEGIBLE_ZOOM,
  freeRect,
  isOccluded,
  resolveGoal,
  screenRect,
  type CameraGoal,
  type SheetDetent,
} from '../src/app/screens/graph/motion/camera';
import { ZOOM_RANGE } from '../src/app/screens/graph/motion/CameraDriver';
import { tierFor } from '../src/app/screens/graph/tiers';
import { buildGeometry } from '../src/app/screens/graph/useGraphModel';
import { INITIAL, type GraphAction, type GraphUi } from '../src/app/screens/graph/graphStore';
import { keyAction } from '../src/app/screens/graph/keyboard';
import { parseDeepLink, selectionHidden, urlForState } from '../src/app/screens/graph/urlState';
import { askedTech } from '../src/app/screens/graph/askedTech';
import { nameMasked } from '../src/app/screens/graph/masking';
import { wedgeLabel } from '../src/app/screens/graph/overlays/Wedges';
import type { Rect } from '../src/app/screens/graph/geometry';
import { createHarness, seedTechnique, seedView } from './helpers/graphHarness';
import { aroundOf, firstLayout, landedOn, type Screen } from './helpers/mapFixture';

const view = seedView();
const HGB = 'half_guard_bottom';

function route(a: string, b: string): ChainStep[] {
  const r = buildChainRoute(a, b, view.elements, view.nodes);
  if (r.kind !== 'ok') throw new Error(`no route ${a} → ${b}`);
  return r.steps;
}

describe('TOUR constants', () => {
  it('pacing 4 s in [2, 10], nudge at 10 min, "Log anyway" from 2 reveals', () => {
    expect(TOUR).toEqual({
      pacingDefault: 4,
      pacingMin: 2,
      pacingMax: 10,
      nudgeMs: 600_000,
      exitPromptMin: 2,
    });
  });
});

describe('tourAlternatives', () => {
  it('the other techniques of the step’s position, sorted', () => {
    const [step] = route(HGB, 'back_control');
    expect(step?.tech).toBe('dogfight');
    expect(tourAlternatives(view, step as ChainStep)).toEqual([
      'entry_to_slx',
      'knee_shield_recovery',
      'underhook_reversal',
    ]);
    expect(tourAlternatives(view, { pos: null, tech: 'x', next: null })).toEqual([]);
  });
});

describe('tourBranch', () => {
  const target = 'back_control';

  it('mid-route: keeps the prefix, swaps step i, re-routes from where the branch leads', () => {
    const steps = route('standing', target); // standing → sct → back
    expect(steps.map((s) => s.tech)).toEqual(['single_leg', 'americana_to_gift_wrap']);
    const b = tourBranch(view, steps, 0, 'guard_pull', target); // → closed guard
    expect(b.truncated).toBe(false);
    expect(b.steps[0]).toEqual({ pos: 'standing', tech: 'guard_pull', next: 'closed_guard' });
    expect(b.steps.slice(1)).toEqual(route('closed_guard', target));
    // Branching at step 1 keeps step 0.
    const b1 = tourBranch(view, steps, 1, 'mount_transition', target);
    expect(b1.steps[0]).toEqual(steps[0]);
    expect(b1.steps[1]).toEqual({
      pos: 'side_control_top',
      tech: 'mount_transition',
      next: 'mount',
    });
    expect(b1.steps.slice(2)).toEqual(route('mount', target));
  });

  it('a branch with no leads-to (a finish / dead end) becomes the last step', () => {
    const steps = route('standing', target);
    const b = tourBranch(view, steps, 1, 'kimura', target);
    expect(b).toEqual({
      steps: [steps[0], { pos: 'side_control_top', tech: 'kimura', next: null }],
      truncated: false,
    });
  });

  it('a branch landing on the target ends there', () => {
    const steps = route(HGB, 'side_control_top');
    const b = tourBranch(view, steps, 0, 'underhook_reversal', 'side_control_top');
    expect(b).toEqual({
      steps: [{ pos: HGB, tech: 'underhook_reversal', next: 'side_control_top' }],
      truncated: false,
    });
  });

  it('no route on from the branch’s position → ends at that step, truncated', () => {
    const steps = route(HGB, 'single_leg_x');
    // dogfight leads to back_control — a sink: no way on to single_leg_x.
    const b = tourBranch(view, steps, 0, 'dogfight', 'single_leg_x');
    expect(b).toEqual({
      steps: [{ pos: HGB, tech: 'dogfight', next: 'back_control' }],
      truncated: true,
    });
  });
});

describe('pickFinish', () => {
  it('prefers the cheapest position holding an A-game submission', () => {
    // hgb → back_control (dogfight, A-game: cost 2) beats closed_guard (cost 4).
    expect(pickFinish(view, HGB)).toBe('back_control');
    // standing → closed_guard (guard_pull A-game, cost 2) has A-game submissions.
    expect(pickFinish(view, 'standing')).toBe('closed_guard');
  });

  it('falls back to any submission, then the cheapest sink, then null', () => {
    const edit = (
      patch: (t: ReturnType<typeof seedTechnique>) => ReturnType<typeof seedTechnique>,
    ) => seedView(undefined, (s) => ({ ...s, techniques: s.techniques.map(patch) }));
    // No A-game submissions anywhere: any submission wins (turtle → back_control).
    const noAGame = edit((t) => (t.type === 'submission' ? { ...t, priority: 2 } : t));
    expect(pickFinish(noAGame, 'turtle_attack')).toBe('back_control');
    // No submissions at all: the cheapest sink (a position whose techniques lead nowhere).
    const noSubs = edit((t) => (t.type === 'submission' ? { ...t, type: 'control' } : t));
    expect(pickFinish(noSubs, 'turtle_attack')).toBe('back_control');
    // Nothing reachable: null.
    expect(pickFinish(view, 'back_control')).toBeNull();
    expect(pickFinish(view, 'nope')).toBeNull();
  });

  it('includeFrom: a chain that already arrived may finish where it stands', () => {
    expect(pickFinish(view, 'back_control', true)).toBe('back_control');
    expect(pickFinish(view, HGB, true)).toBe(pickFinish(view, HGB));
  });
});

describe('drillRoute: a chain that rehearses the technique itself', () => {
  const techniques = [...view.nodes.values()].filter((n) => n.kind === 'option');

  it('every seed technique with a leads-to: its own step first, then a continuous route to the target', () => {
    let drills = 0;
    for (const t of techniques) {
      const r = drillRoute(view, t.id);
      const next = t.children[0];
      if (next === undefined || t.parent === null) {
        expect(r, t.id).toBeNull();
        continue;
      }
      drills += 1;
      expect(r, t.id).not.toBeNull();
      if (r === null) continue;
      expect(r.startId).toBe(t.parent);
      expect(r.steps[0]).toEqual({ pos: t.parent, tech: t.id, next });
      r.steps.forEach((step, i) => {
        const following = r.steps[i + 1];
        if (following !== undefined) expect(following.pos, `${t.id} step ${i}`).toBe(step.next);
      });
      expect(r.steps[r.steps.length - 1]?.next, t.id).toBe(r.targetId);
    }
    expect(drills).toBeGreaterThan(20);
  });

  it('an explicit target (the quiz answer) is the one step; no leads-to or off the map → null', () => {
    expect(drillRoute(view, 'ankle_pick', 'side_control_top')).toEqual({
      startId: 'standing',
      targetId: 'side_control_top',
      steps: [{ pos: 'standing', tech: 'ankle_pick', next: 'side_control_top' }],
    });
    expect(drillRoute(view, 'rear_naked_choke')).toBeNull();
    expect(drillRoute(view, 'nope')).toBeNull();
    expect(drillRoute(view, HGB)).toBeNull();
  });

  it('the cheapest route between the positions can skip the drilled technique — the pinned one cannot', () => {
    // standing → side_control_top: findChain weighs single_leg (priority 1) under ankle_pick.
    const cheapest = buildChainRoute('standing', 'side_control_top', view.elements, view.nodes);
    expect(cheapest.kind === 'ok' ? cheapest.steps[0]?.tech : null).not.toBe('ankle_pick');
    let skipped = 0;
    for (const t of techniques) {
      const r = drillRoute(view, t.id);
      if (r === null) continue;
      const loose = buildChainRoute(r.startId, r.targetId, view.elements, view.nodes);
      if (loose.kind !== 'ok' || loose.steps[0]?.tech !== t.id) skipped += 1;
      // Played through the reducer, the tour asks the drilled technique first
      // and logs it (a drill's rehearsal logs steps[0].tech).
      const h = createHarness(view, { ready: true, layoutStatus: 'ready' });
      h.dispatch({ type: 'tour/start', ...r, origin: 'drill' });
      expect(h.state().chain.steps[0]?.tech, t.id).toBe(t.id);
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/finish' });
      expect(h.of('recordRehearsal')[0]?.techniqueId, t.id).toBe(t.id);
    }
    expect(skipped).toBeGreaterThan(0); // the gap the pinned first step closes
  });
});

describe('Rehearse from here: a tour from ANY position or technique (plan §4.6, follow-up B5)', () => {
  const READY = { ready: true, layoutStatus: 'ready' } as const;
  const techniques = [...view.nodes.values()].filter((n) => n.kind === 'option');

  it('rehearseFrom: a position aims at pickFinish, a technique is drilled (drillRoute)', () => {
    let positions = 0;
    for (const id of view.positionIds) {
      const finish = pickFinish(view, id);
      const r = rehearseFrom(view, id);
      if (finish === null) {
        expect(r, id).toBeNull();
        continue;
      }
      positions += 1;
      expect(r, id).toEqual({ startId: id, targetId: finish, origin: 'here' });
    }
    expect(positions).toBeGreaterThan(5);
    for (const t of techniques) {
      const drill = drillRoute(view, t.id);
      expect(rehearseFrom(view, t.id), t.id).toEqual(
        drill === null ? null : { ...drill, origin: 'drill' },
      );
    }
    expect(rehearseFrom(view, 'nope')).toBeNull();
  });

  it('every seed position: tour/fromHere plays its chain to the finish, or says there is none', () => {
    let started = 0;
    for (const id of view.positionIds) {
      const h = createHarness(view, READY);
      h.dispatch({ type: 'tour/fromHere', id });
      const s = h.state();
      const finish = pickFinish(view, id);
      if (finish === null) {
        expect(s.tour, id).toBeNull();
        expect(
          h.of('toast').map((t) => t.message),
          id,
        ).toEqual([`No chain from ${view.nodes.get(id)?.name ?? id} yet`]);
        continue;
      }
      started += 1;
      expect(s.tour, id).toMatchObject({ origin: 'here', target: finish, phase: 'ask' });
      expect(s.chain.startId).toBe(id);
      expect(s.chain.steps[0]?.pos, id).toBe(id);
      expect(s.chain.steps.at(-1)?.next, id).toBe(finish);
      // A position's chain has no single drilled technique: nothing logged against one.
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/finish' });
      expect(h.of('recordRehearsal')[0]?.techniqueId, id).toBeNull();
    }
    expect(started).toBeGreaterThan(5);
  });

  it('every seed technique: the tour asks the technique itself first and logs it', () => {
    let drilled = 0;
    for (const t of techniques) {
      const h = createHarness(view, READY);
      h.dispatch({ type: 'tour/fromHere', id: t.id });
      if (drillRoute(view, t.id) === null) {
        expect(h.state().tour, t.id).toBeNull();
        expect(h.of('toast')[0]?.message, t.id).toBe(`No chain from ${t.name} yet`);
        continue;
      }
      drilled += 1;
      expect(h.state().tour?.origin, t.id).toBe('drill');
      expect(h.state().chain.steps[0]?.tech, t.id).toBe(t.id);
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/finish' });
      expect(h.of('recordRehearsal')[0]?.techniqueId, t.id).toBe(t.id);
    }
    expect(drilled).toBeGreaterThan(20);
  });

  it('the long-press menu\'s "Rehearse from here" starts it on the menu\'s position and closes the menu', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'node/longPress', id: HGB });
    expect(h.state().menu).toEqual({ id: HGB });
    h.clear();
    h.dispatch({ type: 'menu/pick', item: 'rehearse' });
    const s = h.state();
    expect(s.menu).toBeNull();
    expect(s.tour).toMatchObject({ origin: 'here', target: pickFinish(view, HGB) });
    expect(s.chain.steps[0]?.pos).toBe(HGB);
    expect(s.sheet).toBeNull(); // never the notes sheet the core's pick would open
    // The step card asks the question: no message repeats it.
    expect(h.of('toast')).toEqual([]);
    expect(h.of('camera').at(-1)?.goal.kind).toBe('fit');
  });

  it('closes the sheet it was started from; refused during a quiz or arrange mode', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'sheet/openPosition', id: HGB });
    expect(h.state().sheet?.id).toBe(HGB);
    h.dispatch({ type: 'tour/fromHere', id: HGB });
    expect(h.state().sheet).toBeNull();
    expect(h.state().tour).not.toBeNull();

    const q = createHarness(view, READY);
    q.dispatch({ type: 'quiz/start' });
    const quiz = q.state();
    q.dispatch({ type: 'tour/fromHere', id: HGB });
    expect(q.state()).toBe(quiz);

    const a = createHarness(view, READY);
    a.dispatch({ type: 'arrange/set', on: true });
    const arranging = a.state();
    a.dispatch({ type: 'tour/fromHere', id: HGB });
    expect(a.state()).toBe(arranging);
  });

  it('over a running tour: the first ends by the exit rule, the new one starts', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'pick' });
    h.dispatch({ type: 'tour/reveal' });
    h.clear();
    h.dispatch({ type: 'tour/fromHere', id: 'standing' });
    expect(h.state().tour?.origin).toBe('here');
    expect(h.state().chain.startId).toBe('standing');
    expect(h.of('toast').map((t) => t.message)).toContain('Chain cancelled');
  });
});

describe("a drill is a tour of origin 'drill', apart from the Tonight tab's ?nav=tonight (A14)", () => {
  const READY = { ready: true, layoutStatus: 'ready' } as const;
  const GRAPH = fileURLToPath(new URL('../src/app/screens/graph/', import.meta.url));
  const source = (rel: string): string => readFileSync(`${GRAPH}${rel}`, 'utf8');

  it('every drill entry starts origin "drill", and only a drill logs its technique', () => {
    // A technique's "Rehearse from here" (its sheet, the reducer's fromHere) …
    expect(rehearseFrom(view, 'underhook_reversal')?.origin).toBe('drill');
    const here = createHarness(view, READY);
    here.dispatch({ type: 'tour/fromHere', id: 'underhook_reversal' });
    expect(here.state().tour?.origin).toBe('drill');
    // … and Tonight's "Rehearse chain" (the drawer's onTour; the quiz's drill
    // is the QuizSummary model, tests/graph-surfaces.test.tsx).
    expect(source('QuickNav.tsx')).toContain("origin: 'drill', steps })");
    expect(source('QuickNav.tsx')).not.toContain("origin: 'tonight'");
    for (const origin of ['drill', 'pick', 'preview', 'here'] as const) {
      const h = createHarness(view, READY);
      h.dispatch({ type: 'tour/start', startId: HGB, targetId: 'mount', origin });
      expect(h.state().tour?.origin).toBe(origin);
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/finish' });
      const logged = h.of('recordRehearsal')[0]?.techniqueId;
      expect(logged, origin).toBe(origin === 'drill' ? 'underhook_reversal' : null);
    }
  });

  it('the Tonight tab keeps its name and its shipped link (?nav=tonight)', () => {
    expect(parseDeepLink({ hash: '', search: '?nav=tonight' }).nav).toBe('tonight');
    expect(urlForState({ ...INITIAL, quickNav: true, quickNavTab: 'tonight' })).toBe(
      '/graph?nav=tonight',
    );
  });
});

describe('drawn edges', () => {
  const steps = route('standing', 'back_control');
  const all = chainHighlight('standing', steps).edgeIds;

  it('every step up to the pass’s high-water mark (TourUi.shownTo) is drawn, whatever the index (A10)', () => {
    // Nothing revealed yet (step 0 asked).
    expect([...drawnEdges(steps, -1)]).toEqual([]);
    // Step 0 revealed: its pe_ + le_ — and still so when step 1 is asked.
    expect([...drawnEdges(steps, 0)]).toEqual([
      'pe_standing__single_leg',
      'le_single_leg__side_control_top',
    ]);
    // Both revealed: the whole route, and still so after Prev back to step 0.
    expect(new Set(drawnEdges(steps, 1))).toEqual(new Set(all));
  });

  it('routeEdges = chainHighlight edge ids', () => {
    expect(routeEdges('standing', steps)).toEqual(all);
  });
});

describe('honest clock', () => {
  it('tourDurationS = max(1, round((now − start − paused) / 1000))', () => {
    expect(tourDurationS(61_400, 0, 0)).toBe(61);
    expect(tourDurationS(61_600, 0, 0)).toBe(62);
    expect(tourDurationS(120_000, 0, 60_000)).toBe(60); // paused time excluded
    expect(tourDurationS(10, 0, 0)).toBe(1);
    expect(tourDurationS(1000, 0, 5000)).toBe(1);
  });

  it('nudgeDue once 10 unpaused minutes have passed, never twice', () => {
    expect(nudgeDue(599_999, 0, 0, false)).toBe(false);
    expect(nudgeDue(600_000, 0, 0, false)).toBe(true);
    expect(nudgeDue(600_000, 0, 0, true)).toBe(false);
    expect(nudgeDue(700_000, 0, 200_000, false)).toBe(false); // paused excluded
    expect(nudgeDue(800_000, 0, 200_000, false)).toBe(true);
  });
});

// ─── Reducer half: store/tour.ts (spec §2.6 Tour, REQ-tour-*) ────────────────

describe('tour reducer', () => {
  const READY = { ready: true, layoutStatus: 'ready' } as const;
  const MOUNT = 'mount';
  const SCT = 'side_control_top';
  const UNDERHOOK = 'underhook_reversal';
  const STEPS = route(HGB, MOUNT); // underhook_reversal → mount_transition
  const edgesOf = (i: number): string[] => {
    const st = STEPS[i];
    if (st === undefined) return [];
    return [`pe_${st.pos}__${st.tech}`, `le_${st.tech}__${st.next}`];
  };
  const start = (origin: 'pick' | 'preview' | 'drill' = 'pick') => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'tour/start', startId: HGB, targetId: MOUNT, origin });
    h.clear();
    return h;
  };

  describe('start', () => {
    it('plays step 0 in ask: route opened, edges reset, first step fitted, recall card dropped', () => {
      const h = createHarness(view, READY);
      h.dispatch({ type: 'navigate', id: 'entry_to_slx' }); // a sheet is up
      h.clear();
      const before = h.state();
      h.dispatch({ type: 'tour/start', startId: HGB, targetId: MOUNT, origin: 'drill' });
      const s = h.state();
      expect(s.chain).toEqual({
        mode: 'playing',
        startId: HGB,
        steps: STEPS,
        index: 0,
        startedAtMs: h.now(),
      });
      expect(s.tour).toEqual({
        phase: 'ask',
        pacing: { auto: false, seconds: 4 },
        paused: new Set(),
        pausedAtMs: null,
        pausedMs: 0,
        loop: false,
        loops: 0,
        marks: new Map(),
        revealedIdx: new Set(),
        shownTo: -1,
        nudged: false,
        origin: 'drill',
        target: MOUNT,
        truncated: false,
        summary: false,
        grading: null,
      });
      expect(s.sheet).toBeNull();
      expect(s.intent).toBe(before.intent + 1);
      expect(h.effects.map((e) => e.kind)).toEqual([
        'fade',
        'url',
        'cluster',
        'cluster',
        'drawPath',
        'camera',
      ]);
      expect(h.of('drawPath')).toEqual([
        { kind: 'drawPath', edgeIds: routeEdges(HGB, STEPS), mode: 'reset' },
      ]);
      expect(h.of('camera')[0]?.goal).toEqual({
        kind: 'fit',
        ids: [HGB, UNDERHOOK, SCT],
        keep: [HGB, UNDERHOOK],
      });
    });

    it('from a picked chain: the same card asks, no message over it', () => {
      const h = createHarness(view, READY);
      h.dispatch({ type: 'chain/toggle' });
      h.dispatch({ type: 'node/tap', id: HGB });
      h.clear();
      h.dispatch({ type: 'node/tap', id: MOUNT });
      expect(h.state().tour?.origin).toBe('pick');
      expect(h.of('toast')).toEqual([]);
    });

    it.each<[string, string, string]>([
      ['no route', 'back_control', HGB],
      ['the same position (adjacent)', HGB, HGB],
    ])('%s: a message in plain words, nothing starts', (_name, from, to) => {
      const h = createHarness(view, READY);
      const s = h.state();
      const step = h.dispatch({
        type: 'tour/start',
        startId: from,
        targetId: to,
        origin: 'drill',
      });
      expect(step.state).toBe(s);
      const name = view.nodes.get(from)?.name;
      expect(step.effects).toEqual([{ kind: 'toast', message: `No chain from ${name} yet` }]);
    });

    it('in arrange mode → same reference', () => {
      const h = createHarness(view, { ...READY, arrange: true });
      const s = h.state();
      expect(
        h.dispatch({ type: 'tour/start', startId: HGB, targetId: MOUNT, origin: 'pick' }).state,
      ).toBe(s);
    });
  });

  describe('step beats', () => {
    it('reveal: shown, counted once per index, pe_/le_ draw in, one fit, a tick', () => {
      const h = start();
      const before = h.state();
      h.dispatch({ type: 'tour/reveal' });
      const s = h.state();
      expect(s.tour?.phase).toBe('shown');
      expect([...(s.tour?.revealedIdx ?? [])]).toEqual([0]);
      expect(s.intent).toBe(before.intent + 1);
      expect(h.effects).toEqual([
        { kind: 'drawPath', edgeIds: edgesOf(0), mode: 'in' },
        {
          kind: 'camera',
          intent: s.intent,
          goal: { kind: 'fit', ids: [HGB, UNDERHOOK, SCT], keep: [HGB, UNDERHOOK] },
        },
        { kind: 'haptic', pattern: 'tick' },
      ]);
      expect(h.dispatch({ type: 'tour/reveal' }).state).toBe(s); // already shown
      // Prev + reveal again never double-counts.
      h.dispatch({ type: 'tour/next' });
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/prev' });
      expect([...(h.state().tour?.revealedIdx ?? [])]).toEqual([0, 1]);
    });

    it('next: the following step in ask with one fit; prev: back in shown, no draw reset', () => {
      const h = start();
      h.dispatch({ type: 'tour/reveal' });
      h.clear();
      h.dispatch({ type: 'tour/next' });
      expect(h.state().chain.index).toBe(1);
      expect(h.state().tour?.phase).toBe('ask');
      expect(h.effects.map((e) => e.kind)).toEqual(['camera']);
      h.clear();
      h.dispatch({ type: 'tour/prev' });
      expect(h.state().chain.index).toBe(0);
      expect(h.state().tour?.phase).toBe('shown');
      expect(h.of('drawPath')).toEqual([]);
      const s = h.state();
      expect(h.dispatch({ type: 'tour/prev' }).state).toBe(s); // index 0
    });

    it('Prev keeps what was revealed (A10): back and forth, nothing re-asked, hidden or re-drawn', () => {
      const h = start();
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/next' });
      h.dispatch({ type: 'tour/reveal' });
      expect(h.state().tour?.shownTo).toBe(1);
      h.clear();
      // Back to step 0: step 1 stays revealed (the model draws and names steps 0..shownTo).
      h.dispatch({ type: 'tour/prev' });
      expect(h.state().chain.index).toBe(0);
      expect(h.state().tour).toMatchObject({ phase: 'shown', shownTo: 1 });
      expect(h.of('drawPath')).toEqual([]);
      h.clear();
      // On again: step 1 was revealed in this pass, so it shows at once.
      h.dispatch({ type: 'tour/next' });
      const s = h.state();
      expect(s.chain.index).toBe(1);
      expect(s.tour).toMatchObject({ phase: 'shown', shownTo: 1 });
      expect(h.effects.map((e) => e.kind)).toEqual(['camera']); // a fit, no draw
      expect(h.dispatch({ type: 'tour/reveal' }).state).toBe(s); // nothing to reveal
      h.dispatch({ type: 'tour/mark', hit: true }); // shown: it can be marked
      expect(h.state().tour?.marks.get('mount_transition')).toBe('hit');
      // The keyboard's → (`chain/step`) moves on instead of revealing.
      h.dispatch({ type: 'chain/step', delta: 1 });
      expect(h.state().tour?.summary).toBe(true);
    });

    it('next needs a revealed step', () => {
      const h = start();
      const s = h.state();
      expect(h.dispatch({ type: 'tour/next' }).state).toBe(s);
    });

    it('loop: the last next wraps to step 0 (ask), counts the loop, resets the drawn route', () => {
      const h = start();
      h.dispatch({ type: 'tour/loop', on: true });
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/next' });
      h.dispatch({ type: 'tour/reveal' });
      h.clear();
      h.dispatch({ type: 'tour/next' });
      expect(h.state().chain.index).toBe(0);
      // A new pass: nothing of it revealed yet, every step asked again.
      expect(h.state().tour).toMatchObject({ phase: 'ask', loops: 1, summary: false, shownTo: -1 });
      expect(h.of('drawPath')).toEqual([
        { kind: 'drawPath', edgeIds: routeEdges(HGB, STEPS), mode: 'reset' },
      ]);
      expect(h.of('recordRehearsal')).toEqual([]);
    });

    it('node/tap: the step technique reveals; an alternative branches; anything else is inert', () => {
      const h = start();
      h.dispatch({ type: 'node/tap', id: UNDERHOOK });
      expect(h.state().tour?.phase).toBe('shown');
      const s = h.state();
      expect(h.dispatch({ type: 'node/tap', id: 'kimura' }).state).toBe(s);
      expect(h.dispatch({ type: 'node/tap', id: MOUNT }).state).toBe(s);
      h.dispatch({ type: 'node/tap', id: 'dogfight' });
      expect(h.state().chain.steps[0]?.tech).toBe('dogfight');
    });

    it('chain/step is an alias: +1 reveal then next, −1 prev', () => {
      const h = start();
      h.dispatch({ type: 'chain/step', delta: 1 });
      expect(h.state().tour?.phase).toBe('shown');
      h.dispatch({ type: 'chain/step', delta: 1 });
      expect(h.state().chain.index).toBe(1);
      h.dispatch({ type: 'chain/step', delta: -1 });
      expect(h.state().chain.index).toBe(0);
    });
  });

  describe('branch', () => {
    it('splices the new step in (shown), redraws, opens its route, fits, toasts; truncated at a dead end', () => {
      const h = start();
      h.clear();
      h.dispatch({ type: 'tour/branch', techId: 'dogfight' });
      const s = h.state();
      const b = tourBranch(view, STEPS, 0, 'dogfight', MOUNT);
      expect(b.truncated).toBe(true); // back_control never leads on to mount
      expect(s.chain.steps).toEqual(b.steps);
      expect(s.tour).toMatchObject({ phase: 'shown', truncated: true });
      expect([...(s.tour?.revealedIdx ?? [])]).toEqual([0]);
      expect(h.effects.map((e) => e.kind)).toEqual([
        'drawPath',
        'drawPath',
        'cluster',
        'camera',
        'toast',
      ]);
      expect(h.of('drawPath')).toEqual([
        { kind: 'drawPath', edgeIds: [...edgesOf(0), ...edgesOf(1)], mode: 'reset' },
        {
          kind: 'drawPath',
          edgeIds: [`pe_${HGB}__dogfight`, 'le_dogfight__back_control'],
          mode: 'in',
        },
      ]);
      expect(h.of('toast')).toEqual([
        { kind: 'toast', message: `Branched: ${view.nodes.get('dogfight')?.name}` },
      ]);
      // Truncated: the next "Next" finishes.
      h.dispatch({ type: 'tour/next' });
      expect(h.state().tour?.summary).toBe(true);
    });

    it('a technique that is not an alternative → same reference', () => {
      const h = start();
      const s = h.state();
      expect(h.dispatch({ type: 'tour/branch', techId: 'kimura' }).state).toBe(s);
      expect(h.dispatch({ type: 'tour/branch', techId: UNDERHOOK }).state).toBe(s);
    });

    it('reveals of the replaced steps go with them: the summary never lists or grades them', () => {
      const h = start();
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/next' });
      h.dispatch({ type: 'tour/reveal' });
      expect([...(h.state().tour?.revealedIdx ?? [])]).toEqual([0, 1]);
      h.dispatch({ type: 'tour/prev' });
      h.dispatch({ type: 'tour/branch', techId: 'knee_shield_recovery' });
      const s = h.state();
      expect(s.chain.steps[0]?.tech).toBe('knee_shield_recovery');
      expect(s.chain.steps.length).toBeGreaterThan(1);
      expect([...(s.tour?.revealedIdx ?? [])]).toEqual([0]);
      // The new steps after it were never revealed: the next one is asked, not shown.
      expect(s.tour?.shownTo).toBe(0);
      h.dispatch({ type: 'tour/next' });
      expect(h.state().tour?.phase).toBe('ask');
      h.dispatch({ type: 'tour/prev' });
      h.dispatch({ type: 'tour/finish' });
      const summary = h.state();
      expect(summary.tour?.summary).toBe(true);
      // Step 1 of the NEW route was never shown: no mark, no grade.
      expect(h.dispatch({ type: 'tour/mark', hit: true, index: 1 }).state).toBe(summary);
      expect(h.dispatch({ type: 'tour/mark', hit: true, index: 0 }).state).not.toBe(summary);
    });
  });

  describe('pacing (intent epochs)', () => {
    it('toggling auto arms a tick at once; afterwards each step arms on camera/settled only', () => {
      const h = start();
      h.dispatch({ type: 'tour/pacing', auto: true });
      const armed = h.state();
      expect(h.of('schedule')).toEqual([
        {
          kind: 'schedule',
          intent: armed.intent,
          action: { type: 'tour/tick', intent: armed.intent },
          delayMs: 4000,
        },
      ]);
      h.clear();
      h.fire(); // ask → reveal
      expect(h.state().tour?.phase).toBe('shown');
      expect(h.of('schedule')).toEqual([]); // the reveal's camera has not settled yet
      h.settleCamera();
      expect(h.of('schedule')).toHaveLength(1);
      h.fire(); // shown → next
      expect(h.state().chain.index).toBe(1);
      expect(h.state().tour?.phase).toBe('ask');
    });

    it('a manual beat bumps the intent: the pending tick is stale and dropped', () => {
      const h = start();
      h.dispatch({ type: 'tour/pacing', auto: true });
      const tick = h.of('schedule')[0];
      h.dispatch({ type: 'tour/reveal' });
      const s = h.state();
      expect(tick).toBeDefined();
      if (tick === undefined) return;
      expect(h.dispatch(tick.action).state).toBe(s);
      h.fire(); // the harness also refuses a stale schedule
      expect(h.state()).toBe(s);
    });

    it('seconds clamp to [2, 10]; the same pacing is a no-op; camera/settled without auto arms nothing', () => {
      const h = start();
      h.settleCamera();
      expect(h.of('schedule')).toEqual([]);
      h.dispatch({ type: 'tour/pacing', seconds: 30 });
      expect(h.state().tour?.pacing).toEqual({ auto: false, seconds: 10 });
      h.dispatch({ type: 'tour/pacing', seconds: 1 });
      expect(h.state().tour?.pacing.seconds).toBe(2);
      const s = h.state();
      expect(h.dispatch({ type: 'tour/pacing', seconds: 2 }).state).toBe(s);
    });

    it.each<['video' | 'hidden' | 'summary']>([['video'], ['hidden'], ['summary']])(
      'a %s pause blocks arming; resume re-arms and accumulates the paused time',
      (by) => {
        const h = start();
        h.dispatch({ type: 'tour/pacing', auto: true });
        h.dispatch({ type: 'tour/pause', by });
        h.clear();
        h.settleCamera();
        expect(h.of('schedule')).toEqual([]);
        h.advance(30_000);
        h.dispatch({ type: 'tour/resume', by });
        const s = h.state();
        expect(s.tour?.pausedMs).toBe(30_000);
        expect(s.tour?.pausedAtMs).toBeNull();
        expect(h.of('schedule')).toEqual([
          {
            kind: 'schedule',
            intent: s.intent,
            action: { type: 'tour/tick', intent: s.intent },
            delayMs: 4000,
          },
        ]);
      },
    );

    it('two overlapping pauses: the clock resumes only when both are lifted', () => {
      const h = start();
      h.dispatch({ type: 'tour/pause', by: 'video' });
      h.advance(10_000);
      h.dispatch({ type: 'tour/pause', by: 'hidden' });
      h.advance(10_000);
      h.dispatch({ type: 'tour/resume', by: 'video' });
      expect(h.state().tour?.pausedAtMs).not.toBeNull();
      h.advance(10_000);
      h.dispatch({ type: 'tour/resume', by: 'hidden' });
      expect(h.state().tour?.pausedMs).toBe(30_000);
    });

    it('a position sheet opened and closed mid-tour re-arms auto-pacing (no stall)', () => {
      const h = start();
      h.dispatch({ type: 'tour/pacing', auto: true });
      h.dispatch({ type: 'sheet/openPosition', id: HGB });
      expect(h.state().sheet?.kind).toBe('position');
      expect(h.state().tour?.paused.size).toBe(0); // a position sheet holds no video
      h.settleCamera(); // its reveal settles: the tick is armed on the new intent
      h.clear();
      h.dispatch({ type: 'sheet/close' });
      const s = h.state();
      expect(h.of('camera')).toEqual([]); // nothing will settle to re-arm it…
      expect(h.of('schedule')).toEqual([
        {
          kind: 'schedule',
          intent: s.intent,
          action: { type: 'tour/tick', intent: s.intent },
          delayMs: 4000,
        },
      ]); // …so the close itself re-arms with the current intent
      h.fire();
      expect(h.state().tour?.phase).toBe('shown');
    });

    it('a transition that moves the camera leaves the re-arm to camera/settled', () => {
      const h = start();
      h.dispatch({ type: 'tour/pacing', auto: true });
      h.clear();
      h.dispatch({ type: 'camera/request', goal: { kind: 'home' } });
      expect(h.of('camera')).toHaveLength(1);
      expect(h.of('schedule')).toEqual([]);
      h.settleCamera();
      expect(h.of('schedule')).toHaveLength(1);
    });

    it('opening a technique sheet mid-tour pauses for the video; closing it resumes', () => {
      const h = start();
      h.dispatch({ type: 'tour/pacing', auto: true });
      h.dispatch({ type: 'navigate', id: UNDERHOOK });
      expect(h.state().sheet?.kind).toBe('technique');
      expect(h.state().tour?.paused.has('video')).toBe(true);
      h.advance(5_000);
      h.clear();
      h.dispatch({ type: 'sheet/close' });
      expect(h.state().tour?.paused.size).toBe(0);
      expect(h.state().tour?.pausedMs).toBe(5_000);
      expect(h.of('schedule')).toHaveLength(1);
    });
  });

  describe('the 10-minute nudge', () => {
    it('once, on unpaused time, as a Finish toast action', () => {
      const h = start();
      h.advance(100_000);
      h.dispatch({ type: 'tour/pause', by: 'hidden' });
      h.advance(100_000);
      h.dispatch({ type: 'tour/resume', by: 'hidden' });
      h.advance(400_000); // 600 000 wall, 500 000 unpaused
      h.clear();
      h.dispatch({ type: 'tour/reveal' });
      expect(h.of('toastAction')).toEqual([]);
      h.advance(100_000);
      h.dispatch({ type: 'tour/next' });
      expect(h.state().tour?.nudged).toBe(true);
      expect(h.of('toastAction')).toEqual([
        {
          kind: 'toastAction',
          message: '10 minutes, good session. Finish?',
          label: 'Finish',
          action: { type: 'tour/finish' },
          ms: 6000,
        },
      ]);
      h.clear();
      h.dispatch({ type: 'tour/reveal' });
      expect(h.of('toastAction')).toEqual([]);
    });
  });

  describe('finish, summary and grading (spec §6)', () => {
    it('finish: rehearsal logged with the honest duration (ongoing pause excluded), summary open', () => {
      const h = start('drill');
      h.dispatch({ type: 'tour/reveal' });
      h.advance(20_000);
      h.dispatch({ type: 'tour/pause', by: 'video' });
      h.advance(60_000);
      h.clear();
      h.dispatch({ type: 'tour/finish' });
      const s = h.state();
      expect(s.tour?.summary).toBe(true);
      expect(s.tour?.paused.has('summary')).toBe(true);
      expect(s.chain.mode).toBe('playing');
      expect(h.effects).toEqual([
        { kind: 'recordRehearsal', durationS: 20, techniqueId: UNDERHOOK },
        { kind: 'haptic', pattern: 'success' },
      ]);
    });

    it('origin pick / preview log no technique id', () => {
      const h = start('preview');
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/finish' });
      expect(h.of('recordRehearsal')[0]?.techniqueId).toBeNull();
    });

    it('nothing revealed: the tour ends, NOT logged, with a toast', () => {
      const h = start();
      h.dispatch({ type: 'tour/finish' });
      expect(h.state().tour).toBeNull();
      expect(h.state().chain.mode).toBeNull();
      expect(h.of('recordRehearsal')).toEqual([]);
      expect(h.effects).toEqual([
        { kind: 'toast', message: 'Nothing revealed, so not logged' },
        { kind: 'fade' },
        { kind: 'drawPath', edgeIds: routeEdges(HGB, STEPS), mode: 'reset' },
      ]);
    });

    it('marks: the shown step, or a revealed step from the summary', () => {
      const h = start();
      const s = h.state();
      expect(h.dispatch({ type: 'tour/mark', hit: true }).state).toBe(s); // ask phase
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/mark', hit: true });
      h.dispatch({ type: 'tour/next' });
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/next' }); // last → summary
      expect(h.state().tour?.summary).toBe(true);
      h.dispatch({ type: 'tour/mark', hit: false, index: 1 });
      h.dispatch({ type: 'tour/mark', hit: false, index: 0 });
      expect([...(h.state().tour?.marks ?? [])]).toEqual([
        [UNDERHOOK, 'miss'],
        ['mount_transition', 'miss'],
      ]);
      const t = h.state();
      expect(h.dispatch({ type: 'tour/mark', hit: true, index: 5 }).state).toBe(t);
    });

    it('gradeMarked: one recordReviews in step order (hit 4, miss 1); progress, ripples, final toast', () => {
      const h = start();
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/next' });
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/mark', hit: false });
      h.dispatch({ type: 'tour/prev' });
      h.dispatch({ type: 'tour/mark', hit: true });
      h.dispatch({ type: 'tour/finish' });
      h.clear();
      h.dispatch({ type: 'tour/gradeMarked' });
      const seq = h.state().gradeSeq;
      expect(h.effects).toEqual([
        {
          kind: 'recordReviews',
          seq,
          items: [
            { techniqueId: UNDERHOOK, quality: 4 },
            { techniqueId: 'mount_transition', quality: 1 },
          ],
        },
      ]);
      expect(h.state().tour?.grading).toEqual({
        seq,
        done: 0,
        total: 2,
        advanced: 0,
        failed: 0,
        refused: 0,
      });
      const s = h.state();
      expect(h.dispatch({ type: 'tour/gradeMarked' }).state).toBe(s); // in flight
      h.clear();
      h.resolveReviews([true, false]);
      expect(h.state().tour?.grading).toEqual({
        seq,
        done: 2,
        total: 2,
        advanced: 1,
        failed: 1,
        refused: 0,
      });
      expect(h.effects).toEqual([
        { kind: 'ripple', waves: rippleHops(view, UNDERHOOK), tone: 'hit', delayMs: 0 },
        { kind: 'toast', message: 'Graded 1: 1 advanced · 1 failed', toastKind: 'error' },
      ]);
    });

    /** A finished tour, both steps revealed and marked (hit, miss), graded: effects cleared. */
    const grading = () => {
      const h = start();
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/mark', hit: true });
      h.dispatch({ type: 'tour/next' });
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/mark', hit: false });
      h.dispatch({ type: 'tour/finish' });
      h.dispatch({ type: 'tour/gradeMarked' });
      h.clear();
      return h;
    };

    it('a failed write makes the final line an ERROR toast, as recall and the quiz report theirs (B5)', () => {
      const failed = grading();
      failed.resolveReviews([true, false]);
      expect(failed.of('toast')).toEqual([
        { kind: 'toast', message: 'Graded 1: 1 advanced · 1 failed', toastKind: 'error' },
      ]);
      // A refusal is no failure (SPEC §3): the line stays an info toast.
      const refused = grading();
      refused.resolveReviews([true, 'refused']);
      expect(refused.of('toast')).toEqual([
        {
          kind: 'toast',
          message: 'Graded 1: 1 advanced · 1 not graded (no longer a review card)',
        },
      ]);
    });

    it('Done mid-grading: the summary closes, the batch is still reported when it ends (B4)', () => {
      const h = grading();
      const seq = h.state().gradeSeq;
      h.dispatch({ type: 'tour/closeSummary' });
      expect(h.state().tour).toBeNull();
      expect(h.state().chain.mode).toBeNull();
      h.clear();
      const closed = h.state();
      // The first write lands: no summary to show progress on, nothing to say yet.
      const first = h.dispatch({
        type: 'reviews/recorded',
        seq,
        done: 1,
        total: 2,
        advanced: 1,
        failed: 0,
        refused: 0,
        lastId: UNDERHOOK,
        lastOk: true,
      });
      expect(first.state).toBe(closed);
      expect(first.effects).toEqual([]);
      // The last one: the final line, its failure an error (no ripple: the
      // summary's marks, which give its tone, are gone with it).
      const last = h.dispatch({
        type: 'reviews/recorded',
        seq,
        done: 2,
        total: 2,
        advanced: 1,
        failed: 1,
        refused: 0,
        lastId: 'mount_transition',
        lastOk: false,
      });
      expect(last.state).toBe(closed);
      expect(last.effects).toEqual([
        { kind: 'toast', message: 'Graded 1: 1 advanced · 1 failed', toastKind: 'error' },
      ]);
      // A batch this store never issued is still stale.
      const stale = h.dispatch({
        type: 'reviews/recorded',
        seq: seq + 1,
        done: 1,
        total: 1,
        advanced: 1,
        failed: 0,
        refused: 0,
        lastId: UNDERHOOK,
        lastOk: true,
      });
      expect(stale.state).toBe(closed);
      expect(stale.effects).toEqual([]);
    });

    it('a step the repo refused (no longer a review card) is counted apart from a failure', () => {
      const h = start();
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/next' });
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/mark', hit: false });
      h.dispatch({ type: 'tour/prev' });
      h.dispatch({ type: 'tour/mark', hit: true });
      h.dispatch({ type: 'tour/finish' });
      h.dispatch({ type: 'tour/gradeMarked' });
      const seq = h.state().gradeSeq;
      expect(h.of('recordReviews').at(-1)?.items).toHaveLength(2);
      h.clear();
      h.resolveReviews([true, 'refused']);
      expect(h.state().tour?.grading).toEqual({
        seq,
        done: 2,
        total: 2,
        advanced: 1,
        failed: 0,
        refused: 1,
      });
      expect(h.of('toast')).toEqual([
        {
          kind: 'toast',
          message: 'Graded 1: 1 advanced · 1 not graded (no longer a review card)',
        },
      ]);
    });

    it('ripples are capped at 5 and staggered 120 ms', () => {
      const h = start();
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/mark', hit: true });
      h.dispatch({ type: 'tour/finish' });
      h.dispatch({ type: 'tour/gradeMarked' });
      const seq = h.state().gradeSeq;
      h.clear();
      for (let done = 1; done <= 7; done++) {
        h.dispatch({
          type: 'reviews/recorded',
          seq,
          done,
          total: 7,
          advanced: done,
          failed: 0,
          refused: 0,
          lastId: UNDERHOOK,
          lastOk: true,
        });
      }
      expect(h.of('ripple').map((r) => r.delayMs)).toEqual([0, 120, 240, 360, 480]);
      expect(h.of('toast')).toEqual([{ kind: 'toast', message: 'Graded 7: 7 advanced' }]);
    });

    it('a reviews/recorded for another seq is stale', () => {
      const h = start();
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/mark', hit: true });
      h.dispatch({ type: 'tour/finish' });
      h.dispatch({ type: 'tour/gradeMarked' });
      const s = h.state();
      const step = h.dispatch({
        type: 'reviews/recorded',
        seq: s.gradeSeq + 1,
        done: 1,
        total: 1,
        advanced: 1,
        failed: 0,
        refused: 0,
        lastId: UNDERHOOK,
        lastOk: true,
      });
      expect(step.state).toBe(s);
    });

    it('closeSummary: the chain ends, the route fades out, the selection stays', () => {
      const h = start();
      h.dispatch({ type: 'navigate', id: HGB });
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/finish' });
      h.clear();
      h.dispatch({ type: 'peel' }); // tourSummary layer
      expect(h.state().tour).toBeNull();
      expect(h.state().chain.mode).toBeNull();
      expect(h.state().selected).toBe(HGB);
      expect(h.effects).toEqual([
        { kind: 'fade' },
        { kind: 'drawPath', edgeIds: routeEdges(HGB, STEPS), mode: 'reset' },
      ]);
    });
  });

  describe('exit', () => {
    it('fewer than 2 reveals: "Chain cancelled", nothing logged', () => {
      const h = start();
      h.dispatch({ type: 'tour/reveal' });
      h.clear();
      h.dispatch({ type: 'peel' });
      expect(h.state().tour).toBeNull();
      expect(h.effects).toEqual([
        { kind: 'fade' },
        { kind: 'drawPath', edgeIds: routeEdges(HGB, STEPS), mode: 'reset' },
        { kind: 'toast', message: 'Chain cancelled' },
      ]);
    });

    it('2+ reveals: a "Log anyway" toast action carrying the honest numbers', () => {
      const h = start('drill');
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/next' });
      h.advance(45_000);
      h.dispatch({ type: 'tour/reveal' });
      h.clear();
      h.dispatch({ type: 'tour/exit' });
      const action = {
        type: 'rehearsal/logLate',
        durationS: 45,
        techniqueId: UNDERHOOK,
      } as const;
      expect(h.of('toastAction')).toEqual([
        {
          kind: 'toastAction',
          message: 'Rehearsal not logged',
          label: 'Log anyway',
          action,
          ms: 4000,
        },
      ]);
      expect(h.of('recordRehearsal')).toEqual([]);
      h.clear();
      h.dispatch(action);
      expect(h.effects).toEqual([
        { kind: 'recordRehearsal', durationS: 45, techniqueId: UNDERHOOK },
        { kind: 'haptic', pattern: 'success' },
      ]);
    });

    it('exit { log: true } finishes instead; chain/toggle mid-tour exits', () => {
      const h = start();
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/exit', log: true });
      expect(h.state().tour?.summary).toBe(true);
      expect(h.of('recordRehearsal')).toHaveLength(1);
      const t = start();
      t.dispatch({ type: 'chain/toggle' });
      expect(t.state().tour).toBeNull();
      expect(t.of('toast')).toEqual([{ kind: 'toast', message: 'Chain cancelled' }]);
    });

    it('arrange/auto ends the tour with the chain (no log)', () => {
      const h = createHarness(view, {
        ...READY,
        layout: new Map([[HGB, { x: 0, y: 0, source: 'auto' }]]),
      });
      h.dispatch({ type: 'tour/start', startId: HGB, targetId: MOUNT, origin: 'pick' });
      h.dispatch({ type: 'arrange/auto' });
      expect(h.state().tour).toBeNull();
      expect(h.state().chain.mode).toBeNull();
      expect(h.of('recordRehearsal')).toEqual([]);
    });

    it('Escape with 2+ reveals: ONE "Log anyway" notice (the peel is not followed twice)', () => {
      const h = start();
      h.dispatch({ type: 'tour/reveal' });
      h.dispatch({ type: 'tour/next' });
      h.dispatch({ type: 'tour/reveal' });
      h.clear();
      h.dispatch({ type: 'peel' });
      expect(h.state().tour).toBeNull();
      expect(h.of('toastAction')).toHaveLength(1);
      expect(h.of('fade')).toHaveLength(1);
      expect(h.of('drawPath')).toEqual([
        { kind: 'drawPath', edgeIds: routeEdges(HGB, STEPS), mode: 'reset' },
      ]);
    });
  });

  // REQ-tour-15 / plan §2 P11: a tour another mode ends is never dropped silently.
  describe('a tour ended by another mode follows the exit rule exactly like ×', () => {
    const LAYOUT = new Map<string, LayoutPoint>([[HGB, { x: 0, y: 0, source: 'auto' }]]);
    /** A drill tour with `reveals` steps revealed, 45 honest seconds in, effects cleared. */
    const playing = (reveals: 0 | 1 | 2) => {
      const h = createHarness(view, { ...READY, layout: LAYOUT });
      h.dispatch({ type: 'tour/start', startId: HGB, targetId: MOUNT, origin: 'drill' });
      if (reveals >= 1) h.dispatch({ type: 'tour/reveal' });
      if (reveals === 2) {
        h.dispatch({ type: 'tour/next' });
        h.dispatch({ type: 'tour/reveal' });
      }
      h.advance(45_000);
      h.clear();
      return h;
    };
    const LOG_ANYWAY = {
      kind: 'toastAction',
      message: 'Rehearsal not logged',
      label: 'Log anyway',
      action: { type: 'rehearsal/logLate', durationS: 45, techniqueId: UNDERHOOK },
      ms: 4000,
    } as const;
    const CANCELLED = { kind: 'toast', message: 'Chain cancelled' } as const;
    type H = ReturnType<typeof playing>;
    /** The exit notices a transition gave (a "Chain cancelled" toast or the "Log anyway" action). */
    const notices = (h: H) =>
      h.effects.filter(
        (fx) =>
          fx.kind === 'toastAction' || (fx.kind === 'toast' && fx.message === CANCELLED.message),
      );
    const OLD_ROUTE = { kind: 'drawPath', edgeIds: routeEdges(HGB, STEPS), mode: 'reset' } as const;

    /** Each entry point, as the action it dispatches in the state it meets. */
    const ENTRIES: [string, (h: H) => GraphAction][] = [
      ['quiz/start (toolbar Quiz, the recall HUD’s Quiz)', () => ({ type: 'quiz/start' })],
      [
        'the q key',
        (h) => {
          const a = keyAction({ key: 'q' }, h.state(), view);
          expect(a).toEqual({ type: 'quiz/start' });
          return a ?? { type: 'quiz/start' };
        },
      ],
      ['auto-arrange (toolbar)', () => ({ type: 'arrange/auto' })],
      [
        'a new tour over it (Tonight’s Rehearse chain, a preview’s Play)',
        () => ({ type: 'tour/start', startId: SCT, targetId: MOUNT, origin: 'pick' }),
      ],
    ];

    it.each(ENTRIES)('%s with 2 reveals → "Rehearsal not logged — Log anyway"', (_n, action) => {
      const h = playing(2);
      h.dispatch(action(h));
      expect(h.state().tour === null || h.state().chain.startId === SCT).toBe(true);
      expect(notices(h)).toEqual([LOG_ANYWAY]);
      expect(h.effects).toContainEqual(OLD_ROUTE);
      expect(h.of('fade').length).toBeGreaterThan(0);
      expect(h.of('recordRehearsal')).toEqual([]);
      // "Log anyway" logs the honest numbers of the tour that ended.
      h.clear();
      h.dispatch(LOG_ANYWAY.action);
      expect(h.of('recordRehearsal')).toEqual([
        { kind: 'recordRehearsal', durationS: 45, techniqueId: UNDERHOOK },
      ]);
    });

    it.each(ENTRIES)('%s with fewer than 2 reveals → "Chain cancelled"', (_n, action) => {
      for (const reveals of [0, 1] as const) {
        const h = playing(reveals);
        h.dispatch(action(h));
        expect(notices(h)).toEqual([CANCELLED]);
        expect(h.effects).toContainEqual(OLD_ROUTE);
        expect(h.of('recordRehearsal')).toEqual([]);
      }
    });

    it('a quiz over a tour fades once (its own fade), then gives the notice', () => {
      const h = playing(2);
      h.dispatch({ type: 'quiz/start' });
      expect(h.state().quiz).not.toBeNull();
      expect(h.state().tour).toBeNull();
      expect(h.of('fade')).toHaveLength(1);
    });

    it('a finished tour (summary, already logged) ends without a second notice', () => {
      const h = playing(1);
      h.dispatch({ type: 'tour/finish' });
      expect(h.of('recordRehearsal')).toHaveLength(1);
      h.clear();
      h.dispatch({ type: 'quiz/start' });
      expect(h.state().tour).toBeNull();
      expect(notices(h)).toEqual([]);
      expect(h.effects).toContainEqual(OLD_ROUTE);
      expect(h.of('recordRehearsal')).toEqual([]);
    });

    it('the recall toggle (toolbar, sheet header, r) never ends a tour: nothing to report', () => {
      const h = playing(2);
      const r = keyAction({ key: 'r' }, h.state(), view);
      expect(r).toEqual({ type: 'recall/toggle' });
      for (const a of [r ?? { type: 'recall/toggle' }, { type: 'recall/toggle' }] as const) {
        h.dispatch(a);
        expect(h.state().tour).not.toBeNull();
        expect(h.state().chain.mode).toBe('playing');
      }
      expect(notices(h)).toEqual([]);
    });

    it('a graph change (structure/reconcile) ends it by the same rule (B2)', () => {
      // A technique off the route removed elsewhere (a sync, a Library edit).
      const changed = seedView(undefined, (seed) => ({
        ...seed,
        techniques: seed.techniques.filter((t) => t.id !== 'kimura'),
      }));
      for (const reveals of [0, 1, 2] as const) {
        const before = playing(reveals);
        const h = createHarness(changed, before.state(), { ms: before.now() });
        h.dispatch({ type: 'structure/reconcile' });
        const where = `${reveals} reveals`;
        expect(h.state().tour, where).toBeNull();
        expect(h.state().chain.mode, where).toBeNull();
        // The core's toast says why; with 2 reveals the rehearsal is offered as
        // × offers it ("Chain cancelled" would only repeat the why).
        expect(h.of('toast').map((t) => t.message)).toContain('The map changed: chain ended');
        expect(notices(h), where).toEqual(reveals === 2 ? [LOG_ANYWAY] : []);
        expect(h.effects, where).toContainEqual(OLD_ROUTE);
        expect(h.of('fade'), where).toHaveLength(1);
        expect(h.of('recordRehearsal'), where).toEqual([]);
      }
    });
  });
});

// ─── Step framing on the real seed map (plan Phase 2 item 1) ────────────────

describe('every tour step frames its strip at a legible zoom (never the overview)', () => {
  const layout = firstLayout(view);
  /** Stages × the step card's detent; desktop: the side panel. */
  const STAGES: (Screen & { name: string; cover: SheetDetent | null })[] = (
    [
      ['390x844 half', 390, 780, 'half'],
      ['390x844 peek', 390, 780, 'peek'],
      ['375x667 half', 375, 603, 'half'],
      ['375x667 peek', 375, 603, 'peek'],
      ['1280x800 panel', 1280, 800, null],
    ] as const
  ).map(([name, w, h, cover]) => ({
    name,
    cover,
    size: { w, h },
    isDesktop: cover === null,
    topPx: 56,
  }));

  /** Every seed route, played start → reveal → next …: the camera goal of each step. */
  function stepGoals(at: Screen): { step: ChainStep; goal: CameraGoal; ui: GraphUi }[] {
    const out: { step: ChainStep; goal: CameraGoal; ui: GraphUi }[] = [];
    for (const a of view.positionIds) {
      for (const b of view.positionIds) {
        if (a === b || buildChainRoute(a, b, view.elements, view.nodes).kind !== 'ok') continue;
        const h = createHarness(view, landedOn(at, layout));
        h.dispatch({ type: 'tour/start', startId: a, targetId: b, origin: 'pick' });
        const take = (): void => {
          const s = h.state();
          const step = s.chain.steps[s.chain.index];
          const fx = h.of('camera').at(-1);
          if (step === undefined || fx === undefined) throw new Error(`${a} → ${b}: no step fit`);
          out.push({ step, goal: fx.goal, ui: s });
          h.clear();
        };
        take();
        for (let i = 1; i < h.state().chain.steps.length; i++) {
          h.dispatch({ type: 'tour/reveal' });
          h.dispatch({ type: 'tour/next' });
          take();
        }
      }
    }
    return out;
  }

  it('the ghosted technique and every alternative are on screen, named and live', () => {
    let floored = 0;
    let steps = 0;
    const tall: string[] = [];
    for (const at of STAGES) {
      const goals = stepGoals(at);
      expect(goals.length).toBeGreaterThan(20);
      for (const { step, goal, ui } of goals) {
        const pos = step.pos ?? '';
        expect(goal).toEqual({
          kind: 'fit',
          ids: [pos, step.tech, step.next],
          keep: [pos, step.tech],
        });
        // Worst case: the tour starts from the overview.
        const geo = buildGeometry(view, { ...ui, tier: 'map' }, () => null, aroundOf(view, ui, at));
        const free = freeRect(at.size, { cover: at.cover, isDesktop: at.isDesktop, topPx: 56 });
        const v = resolveGoal(goal, geo, free, { x: 0, y: 0, zoom: 0.3 }, at.size, ZOOM_RANGE);
        const where = `${step.tech} @${at.name}`;
        if (v === null) throw new Error(`${where}: no viewport`);
        steps += 1;
        expect(tierFor(v.zoom, 'map'), where).not.toBe('map');
        expect(v.zoom, where).toBeGreaterThanOrEqual(STRIP_LEGIBLE_ZOOM);
        if (v.zoom === STRIP_LEGIBLE_ZOOM) floored += 1;
        // The station and all its strip, names included.
        const strip = geo.clusterRect(pos);
        if (strip === null) throw new Error(`${where}: no strip`);
        if (strip.h * STRIP_LEGIBLE_ZOOM + 2 * FIT_PAD_PX <= free.h) {
          expect(isOccluded(screenRect(strip, v), free, 0), where).toBe(false);
        } else {
          tall.push(where);
          // Longer than the room: the technique is in sight, and the station over it if both can be.
          const [station, row] = [pos, step.tech].map((id) => {
            const rect = geo.nodeRect(id);
            if (rect === null) throw new Error(`${where}: ${id} is nowhere`);
            return screenRect(rect, v);
          }) as [Rect, Rect];
          expect(isOccluded(row, free, 0), `${where}: the technique`).toBe(false);
          if (row.y + row.h - station.y + 2 * FIT_PAD_PX <= free.h) {
            expect(isOccluded(station, free, 0), `${where}: the station`).toBe(false);
          }
        }
      }
    }
    expect(steps).toBeGreaterThan(100);
    // The seed exercises the floor (far next positions), not only plain fits.
    expect(floored).toBeGreaterThan(0);
    // Only under a half card are some strips longer than the room that is left.
    expect(tall.filter((where) => !where.endsWith('half'))).toEqual([]);
    // Every plan of the route is made here: near vitest's default under a full run.
  }, 30_000);
});

// Adversarial review round 8: a tour finished while it asks (the loop row's
// Finish, the 10-minute nudge's) keeps `phase: 'ask'` under its summary, and
// the canvas, the live region, the URL and the wedges went on masking the
// step while a sheet opened on it named it. Under the summary nothing is
// asked: `askedTech` is null there, and every reader goes through it.
describe('the summary asks nothing', () => {
  it('finished while asking: the step is named everywhere, its sheet opened or not', () => {
    const h = createHarness(view, { ready: true, layoutStatus: 'ready' });
    h.dispatch({ type: 'tour/fromHere', id: 'underhook_reversal' });
    h.dispatch({ type: 'tour/reveal' });
    h.dispatch({ type: 'tour/loop', on: true });
    h.dispatch({ type: 'tour/next' });
    const asked = h.state().chain.steps[h.state().chain.index]?.tech ?? '';
    expect(h.state().tour?.phase).toBe('ask');
    expect(askedTech(h.state())).toBe(asked);
    h.dispatch({ type: 'tour/finish' });
    expect(h.state().tour).toMatchObject({ summary: true, phase: 'ask' });
    expect(askedTech(h.state())).toBeNull();
    h.dispatch({ type: 'navigate', id: asked });
    const s = h.state();
    expect(s.sheet).toMatchObject({ kind: 'technique', id: asked });
    expect(nameMasked(s, asked, view)).toBe(false);
    expect(selectionHidden(s)).toBe(false);
  });
});

// Adversarial review round 9: the wedges kept their own masking rule — recall
// masked a step the tour had shown (the canvas and the live region name it),
// and the tour wedge read the raw phase under the summary.
describe('the wedges name what the canvas names', () => {
  it('recall on, a step the tour showed: its due wedge names it', () => {
    const h = createHarness(view, { ready: true, layoutStatus: 'ready' });
    h.dispatch({ type: 'recall/toggle' });
    h.dispatch({ type: 'tour/fromHere', id: 'half_guard_bottom' });
    h.dispatch({ type: 'tour/reveal' });
    const s = h.state();
    const shown = s.chain.steps[s.chain.index]?.tech ?? '';
    expect(nameMasked(s, shown, view)).toBe(false);
    expect(wedgeLabel({ kind: 'due', id: shown, count: 1 }, s, view)).not.toContain(
      'hidden technique',
    );
  });

  it('under the summary the tour wedge names the next position', () => {
    const h = createHarness(view, { ready: true, layoutStatus: 'ready' });
    h.dispatch({ type: 'tour/fromHere', id: 'underhook_reversal' });
    h.dispatch({ type: 'tour/reveal' });
    h.dispatch({ type: 'tour/loop', on: true });
    h.dispatch({ type: 'tour/next' });
    h.dispatch({ type: 'tour/finish' });
    expect(h.state().tour).toMatchObject({ summary: true, phase: 'ask' });
    expect(wedgeLabel({ kind: 'tour', id: 'mount', count: 1 }, h.state(), view)).toMatch(
      /^Next position: /,
    );
  });
});
