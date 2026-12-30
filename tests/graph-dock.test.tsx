/**
 * The bottom of the map (dock.ts, overlays/MapDock.tsx, overlays/PositionCard.tsx;
 * SPEC §7): ONE thing at a time stands there, under the thumb — the card of what
 * is in hand, or the two pills — and on a desktop the position, the question and
 * the lists take turns in the side panel. Then what each card says and does, its
 * buttons pressed for real against the reducer, and what the camera and the
 * notices keep clear of.
 */
import { readFileSync } from 'node:fs';
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DOCK_PX,
  TOUR_CARD_IDLE,
  coverOf,
  dockOf,
  openOrPick,
  panelOf,
  pillsOf,
  positionInHand,
  tourDetentFor,
  type Dock,
} from '../src/app/screens/graph/dock';
import { noticeLiftPx } from '../src/app/screens/graph/GraphModes';
import type { GraphView } from '../src/app/screens/graph/graphData';
import type { GraphAction, GraphUi } from '../src/app/screens/graph/graphStore';
import { portalTargets } from '../src/app/screens/graph/learn/portal';
import { HIDDEN_NAME } from '../src/app/screens/graph/masking';
import { CHROME_BOTTOM_PX, coverPx } from '../src/app/screens/graph/motion/camera';
import { RecallHud } from '../src/app/screens/graph/learn/RecallHud';
import { ChipRow } from '../src/app/screens/graph/overlays/ChipRow';
import { LensLegend } from '../src/app/screens/graph/overlays/LensLegend';
import { DockBody, MapDock } from '../src/app/screens/graph/overlays/MapDock';
import { UNDER_ROW_PX } from '../src/app/screens/graph/overlays/rowHeight';
import { getHover, resetHover, setHint } from '../src/app/screens/graph/overlays/hoverStore';
import {
  LeadsTo,
  PositionCardBody,
  PositionPanel,
  cardActions,
  destinationLabel,
  positionCard,
} from '../src/app/screens/graph/overlays/PositionCard';
import { useGraphUi } from '../src/app/screens/graph/useGraphStore';
import { cascadedValue, type ElementModel } from './helpers/cssCascade';
import { reactProps, FakeElement } from './helpers/fakeDom';
import { reviewed, seedTechnique, seedView, T0, withSrs } from './helpers/graphHarness';
import { SCREENS, firstLayout, landedOn } from './helpers/mapFixture';
import { after, count, liveMap, renderMap } from './helpers/mapRender';

vi.mock('../src/app/pwa/haptics', () => ({ haptic: vi.fn() }));

const NAV_CSS = readFileSync(
  new URL('../src/app/screens/graph/graph-nav.css', import.meta.url),
  'utf8',
);

const view = seedView();
const layout = firstLayout(view);
const PHONE = landedOn(SCREENS.phone, layout);
const DESKTOP = landedOn(SCREENS.desktop, layout);

const phone = (...actions: GraphAction[]): GraphUi => after(view, PHONE, actions);
const desktop = (...actions: GraphAction[]): GraphUi => after(view, DESKTOP, actions);

const HGB = 'half_guard_bottom';
const TAP_HGB: GraphAction = { type: 'node/tap', id: HGB };
const FOCUS_HGB: GraphAction = { type: 'focus/set', id: HGB };
const TOUR: GraphAction = { type: 'tour/start', startId: HGB, targetId: 'mount', origin: 'pick' };
const QUIZ: GraphAction = { type: 'quiz/start' };
const RECALL: GraphAction = { type: 'recall/toggle' };

// ─── One thing at a time ─────────────────────────────────────────────────────

describe('dockOf: what stands at the bottom of the map', () => {
  it.each<[string, GraphAction[], Dock | null, Dock | null]>([
    ['nothing in hand', [], null, null],
    // A desktop shows the position in its panel, and asks the quiz there.
    ['a position', [TAP_HGB], { kind: 'position', id: HGB }, null],
    ['the quiz’s question', [QUIZ], { kind: 'quiz' }, null],
    // The rest stands on the map of both.
    [
      'a hidden technique',
      [TAP_HGB, RECALL, { type: 'recall/prompt', id: 'entry_to_slx' }],
      { kind: 'recall' },
      { kind: 'recall' },
    ],
    ['a chain’s start', [{ type: 'chain/toggle' }], { kind: 'pick' }, { kind: 'pick' }],
    ['a chain’s end', [{ type: 'chain/toggle' }, TAP_HGB], { kind: 'pick' }, { kind: 'pick' }],
    [
      'a path’s end',
      [FOCUS_HGB, { type: 'focus/pathTo', on: true }],
      { kind: 'pick' },
      { kind: 'pick' },
    ],
    ['arranging', [{ type: 'arrange/set', on: true }], { kind: 'arrange' }, { kind: 'arrange' }],
    [
      'a path',
      [FOCUS_HGB, { type: 'preview/set', id: 'mount' }],
      { kind: 'path' },
      { kind: 'path' },
    ],
    // A position in focus is said by its own card, or panel.
    ['a focus on a position', [FOCUS_HGB], { kind: 'position', id: HGB }, null],
    [
      'a focus on a technique',
      [{ type: 'focus/set', id: 'entry_to_slx' }],
      { kind: 'focus', id: 'entry_to_slx' },
      { kind: 'focus', id: 'entry_to_slx' },
    ],
    // A rehearsal's step has its own card.
    ['a rehearsal', [TOUR], null, null],
  ])('%s', (_name, actions, onPhone, onDesktop) => {
    expect(dockOf(phone(...actions), view)).toEqual(onPhone);
    expect(dockOf(desktop(...actions), view)).toEqual(onDesktop);
  });

  it('a sheet or the lists take its place on a phone; a technique let go of gives it back', () => {
    const tech = phone(TAP_HGB, { type: 'node/tap', id: 'entry_to_slx' });
    expect(tech.sheet).toMatchObject({ kind: 'technique', id: 'entry_to_slx' });
    expect(dockOf(tech, view)).toBeNull();
    // Its position is still in hand: the card is under the sheet.
    expect(positionInHand(tech, view)).toBe(HGB);
    expect(dockOf({ ...tech, sheet: null }, view)).toEqual({ kind: 'position', id: HGB });
    expect(dockOf(phone(TAP_HGB, { type: 'quickNav/set', open: true }), view)).toBeNull();
    // A technique of a closed strip has no position in hand.
    expect(positionInHand({ ...tech, expanded: new Set() }, view)).toBeNull();
  });

  it('the position tapped since comes before a focus elsewhere, on a phone', () => {
    const focused = phone(FOCUS_HGB);
    const other: GraphUi = { ...focused, selected: 'mount' };
    expect(dockOf(other, view)).toEqual({ kind: 'position', id: 'mount' });
    // A desktop shows it in the panel, and has room to say the focus too.
    expect(dockOf({ ...desktop(FOCUS_HGB), selected: 'mount' }, view)).toEqual({
      kind: 'focus',
      id: HGB,
    });
  });

  it('the quiz’s results are a sheet, or the panel: no card', () => {
    const quiz = phone(QUIZ).quiz;
    if (quiz === null) throw new Error('no quiz');
    expect(dockOf({ ...phone(), quiz: { ...quiz, done: true } }, view)).toBeNull();
  });
});

describe('the pills and the desktop’s panel', () => {
  it('Overview and Lists only where no card stands', () => {
    expect(pillsOf(phone(), view)).toEqual({ overview: true, lists: true });
    expect(pillsOf(phone(TAP_HGB), view)).toEqual({ overview: false, lists: false });
    expect(pillsOf(phone(TOUR), view)).toEqual({ overview: false, lists: false });
    expect(pillsOf(phone({ type: 'arrange/set', on: true }), view)).toEqual({
      overview: false,
      lists: false,
    });
    // Recall with nothing asked yet: the map is free, the pills stay.
    expect(pillsOf(phone(RECALL), view)).toEqual({ overview: true, lists: true });
  });

  it('a desktop has the lists in its panel while nothing is in hand: one pill', () => {
    expect(panelOf(desktop(), view)).toEqual({ kind: 'lists', asked: false });
    expect(pillsOf(desktop(), view)).toEqual({ overview: true, lists: false });
    // With a position in the panel, the pill is the way to them.
    expect(panelOf(desktop(TAP_HGB), view)).toEqual({ kind: 'position', id: HGB });
    expect(pillsOf(desktop(TAP_HGB), view)).toEqual({ overview: true, lists: true });
    const asked = desktop(TAP_HGB, { type: 'quickNav/set', open: true });
    expect(panelOf(asked, view)).toEqual({ kind: 'lists', asked: true });
    expect(pillsOf(asked, view)).toEqual({ overview: true, lists: false });
  });

  it('the lists hold a quiz’s answers: never beside its question', () => {
    const asked = desktop(QUIZ);
    expect(panelOf(asked, view)).toEqual({ kind: 'mode' });
    expect(pillsOf(asked, view)).toEqual({ overview: true, lists: false });
    // Even asked for before the quiz: the question keeps the panel.
    expect(panelOf({ ...asked, quickNav: true }, view)).toEqual({ kind: 'mode' });
  });

  it('a sheet, then a tour or a quiz, then the position', () => {
    const tech = desktop(TAP_HGB, { type: 'node/tap', id: 'entry_to_slx' });
    expect(panelOf(tech, view)).toEqual({ kind: 'sheet' });
    expect(panelOf(desktop(TOUR), view)).toEqual({ kind: 'mode' });
    expect(panelOf({ ...tech, sheet: null }, view)).toEqual({ kind: 'position', id: HGB });
  });

  it('openOrPick: a list’s row opens its thing, or is the end the map waits for', () => {
    expect(openOrPick(phone(), 'mount')).toEqual({ type: 'navigate', id: 'mount' });
    expect(openOrPick(phone(FOCUS_HGB), 'mount')).toEqual({ type: 'navigate', id: 'mount' });
    for (const waiting of [
      phone({ type: 'chain/toggle' }),
      phone({ type: 'chain/toggle' }, TAP_HGB),
      phone(FOCUS_HGB, { type: 'focus/pathTo', on: true }),
    ]) {
      expect(openOrPick(waiting, 'mount')).toEqual({ type: 'node/tap', id: 'mount' });
    }
  });
});

// ─── What the camera and the notices keep clear of ───────────────────────────

describe('coverOf: what covers the bottom of the stage', () => {
  const peeked = (s: GraphUi) => ({ key: s.chain.startedAtMs, detent: 'peek' }) as const;

  it('a card by its height, measured or usual; the pills count as nothing', () => {
    expect(coverOf(phone(), view, TOUR_CARD_IDLE, DOCK_PX)).toBeNull();
    expect(coverOf(phone(TAP_HGB), view, TOUR_CARD_IDLE, DOCK_PX)).toBe(DOCK_PX.position);
    const tall = { ...DOCK_PX, position: 333 };
    expect(coverOf(phone(TAP_HGB), view, TOUR_CARD_IDLE, tall)).toBe(333);
    // On a desktop the position stands beside the map.
    expect(coverOf(desktop(TAP_HGB), view, TOUR_CARD_IDLE, DOCK_PX)).toBeNull();
    const arrange: GraphAction = { type: 'arrange/set', on: true };
    expect(coverOf(desktop(arrange), view, TOUR_CARD_IDLE, DOCK_PX)).toBe(DOCK_PX.arrange);
  });

  it('a sheet by its detent, over a rehearsal’s step card too', () => {
    const tour = phone(TOUR);
    const over: GraphUi = { ...tour, sheet: { kind: 'technique', id: 'dogfight', detent: 'full' } };
    expect(coverOf(over, view, peeked(tour), DOCK_PX)).toBe('full');
    expect(coverOf({ ...over, isDesktop: true }, view, peeked(tour), DOCK_PX)).toBeNull();
  });

  it('the step card by its detent for THIS rehearsal, half for one it has not seen', () => {
    const tour = phone(TOUR);
    expect(coverOf(tour, view, TOUR_CARD_IDLE, DOCK_PX)).toBe('half');
    expect(coverOf(tour, view, peeked(tour), DOCK_PX)).toBe('peek');
    expect(tourDetentFor(tour, { key: tour.chain.startedAtMs - 1, detent: 'peek' })).toBe('half');
    expect(coverOf({ ...tour, isDesktop: true }, view, peeked(tour), DOCK_PX)).toBeNull();
  });

  it('the results of a rehearsal or a quiz at half', () => {
    const summary = phone(TOUR, { type: 'tour/reveal' }, { type: 'tour/finish' });
    expect(summary.tour?.summary).toBe(true);
    expect(coverOf(summary, view, peeked(summary), DOCK_PX)).toBe('half');
    const { quiz } = phone(QUIZ);
    if (quiz === null) throw new Error('no quiz');
    const done: GraphUi = { ...phone(), quiz: { ...quiz, done: true } };
    expect(coverOf(done, view, TOUR_CARD_IDLE, DOCK_PX)).toBe('half');
  });

  it('a notice comes in above it, or above the pills; over a sheet at full, in its usual place', () => {
    const H = 780;
    expect(noticeLiftPx(214, H)).toBe(214);
    expect(noticeLiftPx('half', H)).toBe(coverPx('half', H));
    expect(noticeLiftPx('full', H)).toBe(0);
    // Its own 16 px (tokens.css `.k-toasts`) over that: clear of the pills,
    // which take the map's bottom 14 + 48 px.
    const pills = noticeLiftPx(null, H);
    expect(pills + 16).toBeGreaterThan(14 + 48 + 8);
    expect(pills).toBeLessThan(CHROME_BOTTOM_PX);
  });
});

// ─── The cards ───────────────────────────────────────────────────────────────

/** The card of a state, as the app draws it from its store. */
function Card({ v = view }: { v?: GraphView }) {
  const ui = useGraphUi((s) => s);
  const dock = dockOf(ui, v);
  return dock === null ? null : (
    <DockBody ui={ui} view={v} dock={dock} nowIso={T0} dispatch={() => undefined} />
  );
}

const cardHtml = (state: GraphUi, v: GraphView = view): string =>
  renderMap(<Card v={v} />, state, v);

/** The title and the line under it, tags off. */
function headOf(html: string): { title: string; line: string | null } {
  const bare = (s: string | undefined): string => (s ?? '').replace(/<[^>]*>/g, '');
  const title = /<h2 class="g-card__name"[^>]*>([\s\S]*?)<\/h2>/.exec(html)?.[1];
  const line = /<p class="g-card__sub"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1];
  return { title: bare(title), line: line === undefined ? null : bare(line) };
}

describe('the cards: what is asked, in words, with its way out', () => {
  it('an end to tap: from where, what to tap, Cancel', () => {
    const start = cardHtml(phone({ type: 'chain/toggle' }));
    expect(headOf(start)).toEqual({
      title: 'Chain player',
      line: 'Tap the position you start from',
    });
    const end = cardHtml(phone({ type: 'chain/toggle' }, TAP_HGB));
    expect(headOf(end)).toEqual({
      title: 'From Half Guard Bottom',
      line: 'Tap the position you want to reach',
    });
    const path = cardHtml(phone(FOCUS_HGB, { type: 'focus/pathTo', on: true }));
    expect(headOf(path)).toEqual({
      title: 'From Half Guard Bottom',
      line: 'Tap where you want to get to',
    });
    for (const html of [start, end, path]) {
      // Said aloud when it changes, and nothing filled: the map is what to tap.
      expect(html).toContain('role="status"');
      expect(count(html, '<button')).toBe(1);
      expect(html).toContain('>Cancel</button>');
      expect(html).not.toContain('k-btn--primary');
    }
  });

  it('arranging: what to do, and Done, the mode’s one way out', () => {
    const html = cardHtml(phone({ type: 'arrange/set', on: true }));
    expect(headOf(html)).toEqual({ title: 'Arrange', line: 'Drag a position to move it' });
    expect(count(html, '<button')).toBe(1);
    expect(html).toMatch(/k-btn--primary[^>]*>Done<\/button>/);
  });

  it('a path: which way it runs, how long it is, Rehearse', () => {
    const state = phone(FOCUS_HGB, { type: 'preview/set', id: 'mount' });
    const steps = state.pathPreview?.steps.length ?? 0;
    expect(state.pathPreview?.reverse).toBe(false);
    const html = cardHtml(state);
    expect(headOf(html).title).toBe('Half Guard BottomMount');
    expect(html).toContain('aria-label="to"');
    expect(headOf(html).line).toBe(steps === 1 ? '1 step' : `${steps} steps`);
    expect(count(html, 'k-btn--primary')).toBe(1);
    expect(html).toContain('Rehearse</button>');
    expect(html).toContain('aria-label="Close the path"');
  });

  it('a path that runs the other way says so, named in the direction it goes', () => {
    const state = phone(FOCUS_HGB, { type: 'preview/set', id: 'mount' });
    const { pathPreview } = state;
    if (pathPreview === null) throw new Error('no path');
    const back = cardHtml({ ...state, pathPreview: { ...pathPreview, reverse: true } });
    expect(headOf(back).title).toBe('MountHalf Guard Bottom');
    expect(headOf(back).line).toMatch(/steps?\. Nothing leads the other way yet$/);
  });

  it('two ends in one position: nothing to rehearse, no button for it', () => {
    const state = phone(FOCUS_HGB, { type: 'preview/set', id: 'mount' });
    const { pathPreview } = state;
    if (pathPreview === null) throw new Error('no path');
    const same = cardHtml({ ...state, pathPreview: { ...pathPreview, to: HGB, steps: [] } });
    expect(headOf(same).line).toBe('In the same position: nothing to rehearse between them');
    expect(same).not.toContain('k-btn--primary');
    expect(count(same, '<button')).toBe(1);
  });

  it('a technique in focus: the two positions it joins, the depth, a path, out', () => {
    const html = cardHtml(phone({ type: 'focus/set', id: 'entry_to_slx' }));
    const to = view.nodes.get('entry_to_slx')?.children[0] ?? '';
    expect(headOf(html)).toEqual({
      title: 'Entry to SLX',
      line: `From Half Guard Bottom to ${view.nodes.get(to)?.name}`,
    });
    expect(html).toContain('aria-label="Exit focus"');
    expect(html).toContain('role="radiogroup" aria-label="Show what is within"');
    expect(html).toContain('Path to…');
  });

  it('recall hides a name wherever the card would write it', () => {
    const html = cardHtml(phone(RECALL, { type: 'focus/set', id: 'entry_to_slx' }));
    expect(headOf(html)).toEqual({ title: HIDDEN_NAME, line: 'In focus' });
    const path = cardHtml(
      phone(RECALL, { type: 'focus/set', id: 'entry_to_slx' }, { type: 'focus/pathTo', on: true }),
    );
    expect(headOf(path).title).toBe(`From ${HIDDEN_NAME}`);
    for (const s of [html, path]) expect(s).not.toContain('Entry to SLX');
  });

  it('the question of the quiz, and the hidden technique’s, stand in the same place', () => {
    const quiz = phone(QUIZ);
    const asked = quiz.quiz?.questions[0]?.tech ?? '';
    expect(cardHtml(quiz)).toContain(`Where does ${view.nodes.get(asked)?.name} lead?`);
    const recall = cardHtml(phone(TAP_HGB, RECALL, { type: 'recall/prompt', id: 'entry_to_slx' }));
    expect(recall).toContain('aria-label="Recall: hidden technique"');
    expect(recall).not.toContain('Entry to SLX');
  });
});

describe('the cards, pressed', () => {
  /** The card of the store's own state, its actions reaching the store. */
  function Live() {
    const ui = useGraphUi((s) => s);
    const dock = dockOf(ui, view);
    return dock === null ? null : (
      <DockBody ui={ui} view={view} dock={dock} nowIso={T0} dispatch={(a) => live?.(a)} />
    );
  }
  let live: ((action: GraphAction) => void) | null = null;

  async function pressed(state: GraphUi, ...names: string[]): Promise<GraphUi> {
    const map = await liveMap(<Live />, state, view);
    live = map.store.dispatch;
    try {
      for (const name of names) map.press(name);
      return map.store.getState();
    } finally {
      map.unmount();
      live = null;
    }
  }

  it('Cancel takes the question back: the chain player off, or the path’s end', async () => {
    const chain = await pressed(phone({ type: 'chain/toggle' }, TAP_HGB), 'Cancel');
    expect(chain.chain.mode).toBeNull();
    const path = await pressed(phone(FOCUS_HGB, { type: 'focus/pathTo', on: true }), 'Cancel');
    expect(path.focus).toMatchObject({ id: HGB });
    expect(path.focus?.pathTo ?? false).toBe(false);
  });

  it('Done ends arranging; Close the path keeps the focus; Exit focus lets go of it', async () => {
    expect((await pressed(phone({ type: 'arrange/set', on: true }), 'Done')).arrange).toBe(false);
    const path = phone(FOCUS_HGB, { type: 'preview/set', id: 'mount' });
    const closed = await pressed(path, 'Close the path');
    expect(closed.pathPreview).toBeNull();
    expect(closed.focus?.id).toBe(HGB);
    const tech = phone({ type: 'focus/set', id: 'entry_to_slx' });
    expect((await pressed(tech, 'Exit focus')).focus).toBeNull();
  });

  it('Rehearse plays the path', async () => {
    const path = phone(FOCUS_HGB, { type: 'preview/set', id: 'mount' });
    const tour = await pressed(path, 'Rehearse');
    expect(tour.tour).not.toBeNull();
    expect(tour.chain.steps).toEqual(path.pathPreview?.steps);
  });

  it('a focus reaches further, then asks for a path', async () => {
    const tech = phone({ type: 'focus/set', id: 'entry_to_slx' });
    expect((await pressed(tech, '2 steps')).focus?.degree).toBe(2);
    expect((await pressed(tech, 'Path to…')).focus?.pathTo).toBe(true);
  });

  it('the position’s own: Notes, Focus on and off, Rehearse, Arrange, and ×', async () => {
    const open = phone(TAP_HGB);
    expect((await pressed(open, 'Notes')).sheet).toMatchObject({ kind: 'position', id: HGB });
    expect((await pressed(open, 'Focus')).focus).toMatchObject({ id: HGB, degree: 1 });
    expect((await pressed(open, 'Focus', 'Focus')).focus).toBeNull();
    const tour = await pressed(open, 'Rehearse from here');
    expect(tour.tour).not.toBeNull();
    expect(tour.chain.startId).toBe(HGB);
    expect((await pressed(open, 'Arrange positions')).arrange).toBe(true);
    const closed = await pressed(open, 'Close Half Guard Bottom');
    expect(closed.selected).toBeNull();
    expect(closed.expanded.has(HGB)).toBe(false);
  });

  it('“Leads to” goes there, and this position stays open', async () => {
    const open = phone(TAP_HGB);
    const [first] = positionCard(open, view, HGB).leadsTo;
    if (first === undefined) throw new Error('it leads nowhere');
    const gone = await pressed(open, destinationLabel(first));
    expect(gone.selected).toBe(first.id);
    expect(gone.expanded.has(first.id)).toBe(true);
    expect(gone.expanded.has(HGB)).toBe(true);
  });
});

// ─── The position's card ─────────────────────────────────────────────────────

describe('positionCard: the position in hand', () => {
  it('every position of the deck: how many techniques, how many due, a mark for each', () => {
    for (const id of view.positionIds) {
      const card = positionCard({ focus: null }, view, id);
      const children = view.nodes.get(id)?.children ?? [];
      expect(card.name).toBe(view.nodes.get(id)?.name);
      expect(card.techniques).toBe(children.length);
      expect(card.marks).toHaveLength(children.length);
      expect(card.due).toBe(
        children.filter((t) => view.nodes.get(t)?.srs?.dueToday === true).length,
      );
      expect(card.leadsTo.map((to) => to.id)).toEqual(portalTargets(view, id).map((to) => to.id));
      for (const to of card.leadsTo) expect(to.tones.length, to.id).toBeGreaterThan(0);
    }
  });

  it('a destination says how many lead there and what waits, its lines the most common first', () => {
    const card = positionCard({ focus: null }, view, 'standing');
    const [side, guard] = card.leadsTo;
    if (side === undefined || guard === undefined) throw new Error('no destinations');
    expect(destinationLabel(side)).toBe(
      `Go to Side Control Top, 3 techniques lead there, ${side.due} due`,
    );
    expect(destinationLabel({ ...guard, due: 0 })).toBe(
      'Go to Closed Guard, 1 technique leads there',
    );
    const kinds = (view.nodes.get('standing')?.children ?? [])
      .map((id) => view.nodes.get(id))
      .filter((t) => t?.children[0] === 'side_control_top')
      .map((t) => t?.type);
    expect(new Set(side.tones)).toEqual(new Set(kinds));
  });

  it('a focus keeps only the destinations inside it, and says how far it reaches', () => {
    const ui = { focus: { id: HGB, degree: 2 as const } };
    const focused = positionCard(ui, view, HGB);
    expect(focused.focus).toBe(2);
    expect(positionCard(ui, view, 'mount').focus).toBeNull();
    const whole = positionCard({ focus: null }, view, 'standing');
    const near = positionCard({ focus: { id: 'closed_guard', degree: 1 } }, view, 'standing');
    expect(near.leadsTo.length).toBeLessThan(whole.leadsTo.length);
  });

  it('a position no card of the Library stands for: said, with no notes to open', () => {
    const v = seedView(undefined, (s) => ({
      ...s,
      techniques: [
        ...s.techniques,
        { ...seedTechnique('dogfight'), id: 'to_nowhere', name: 'To nowhere', leads_to: 'Nowhere' },
      ],
    }));
    const card = positionCard({ focus: null }, v, 'nowhere');
    expect(card).toMatchObject({ implicit: true, techniques: 0, rehearse: false, leadsTo: [] });
    const labels = cardActions(card, () => undefined).map((a) => a.label);
    expect(labels).toEqual(['Focus', 'Arrange']);
    // A tap opens its card like any station's, a second one lets go of it.
    const landed = landedOn(SCREENS.phone, firstLayout(v));
    const tap: GraphAction = { type: 'node/tap', id: 'nowhere' };
    const state = after(v, landed, [tap]);
    expect(dockOf(state, v)).toEqual({ kind: 'position', id: 'nowhere' });
    const html = cardHtml(state, v);
    expect(headOf(html).title).toBe('Nowhere');
    expect(html).toContain('Not in your Library yet');
    expect(after(v, landed, [tap, tap]).selected).toBeNull();
  });

  it('the actions: Rehearse only when a chain leads from it, and never while arranging', () => {
    const card = positionCard({ focus: null }, view, HGB);
    expect(card.rehearse).toBe(true);
    const labels = (c = card, arranging = false): string[] =>
      cardActions(c, () => undefined, arranging).map((a) => a.label);
    expect(labels()).toEqual(['Notes', 'Focus', 'Rehearse', 'Arrange']);
    expect(labels({ ...card, rehearse: false })).toEqual(['Notes', 'Focus', 'Arrange']);
    expect(labels(card, true)).toEqual(['Notes', 'Focus', 'Arrange']);
    const heard: GraphAction[] = [];
    const arrange = cardActions(card, (a) => heard.push(a), true).find(
      (a) => a.label === 'Arrange',
    );
    expect(arrange?.pressed).toBe(true);
    arrange?.onClick?.();
    expect(heard).toEqual([{ type: 'arrange/set', on: false }]);
  });

  it('a chip rings its station while the pointer or the focus is on it, and lets go when it goes', async () => {
    resetHover();
    const to = positionCard({ focus: null }, view, 'standing').leadsTo;
    const map = await liveMap(<LeadsTo destinations={to} onGo={() => undefined} />, phone(), view);
    try {
      setHint('side_control_top');
    } finally {
      map.unmount();
    }
    expect(getHover().hint).toBeNull();
    const html = renderMap(<LeadsTo destinations={to} onGo={() => undefined} />, phone(), view);
    expect(html).toContain('role="group" aria-label="Leads to"');
    expect(count(html, 'class="g-to"')).toBe(to.length);
    expect(renderMap(<LeadsTo destinations={[]} onGo={() => undefined} />, phone(), view)).toBe('');
  });

  it('the next station’s "Leads to" starts at its beginning, wherever this one had been moved to', async () => {
    // The two rows were one element: a chip far down the first one opened the
    // second one at the same place, past its own first chips.
    function Card() {
      const [id, setId] = useState(HGB);
      return (
        <>
          <button type="button" data-next onClick={() => setId('single_leg_x')} />
          <PositionCardBody
            card={positionCard({ focus: null }, view, id)}
            arranging={false}
            dispatch={() => undefined}
          />
        </>
      );
    }
    const map = await liveMap(<Card />, phone(), view);
    try {
      const row = (): FakeElement | null => map.container.byClass('g-card__to');
      const first = row();
      expect(first).not.toBeNull();
      const next = map.container.querySelectorAll('[data-next]')[0];
      if (next === undefined) throw new Error('no way to the next station');
      act(() => (reactProps(next).onClick as () => void)());
      expect(row()).not.toBeNull();
      expect(row()).not.toBe(first);
    } finally {
      map.unmount();
    }
  });

  it('a phone’s "Leads to" fades where it runs under the card’s edges, a desktop’s wraps instead', () => {
    const card: ElementModel = { tag: 'div', classes: ['g-dock'] };
    const row = (parent: ElementModel): ElementModel => ({
      tag: 'div',
      classes: ['g-card__to'],
      parent,
    });
    const side: ElementModel = { tag: 'div', classes: ['g-panel-body', 'g-side'] };
    for (const mask of ['mask-image', '-webkit-mask-image']) {
      // From nothing at the edge to full where the first chip starts.
      expect(cascadedValue(NAV_CSS, mask, row(card))?.replace(/\s+/g, ' '), mask).toBe(
        'linear-gradient( to right, transparent, #000 var(--sp-4), #000 calc(100% - var(--sp-3)), transparent )',
      );
      expect(cascadedValue(NAV_CSS, mask, row(side)), mask).toBe('none');
    }
    expect(cascadedValue(NAV_CSS, 'padding', row(card))).toBe('6px var(--sp-3) 6px var(--sp-4)');
    expect(cascadedValue(NAV_CSS, 'flex-wrap', row(side))).toBe('wrap');
  });
});

describe('PositionPanel: the same on a desktop, with every technique', () => {
  it('a row per technique, in order: its name, A-game, where it leads, due', () => {
    const html = renderMap(<PositionPanel view={view} id="standing" />, desktop(), view);
    const children = view.nodes.get('standing')?.children ?? [];
    // (A starred name is in two parts, its last word kept with the star.)
    const words = html.replace(/<[^>]+>/g, '');
    const at = children.map((id) => words.indexOf(`${view.nodes.get(id)?.name}`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toMatch(/<h2 class="g-card__name"[^>]*>Standing<\/h2>/);
    expect(html).toMatch(/<h3[^>]*>Techniques<\/h3>/);
    const stars = children.filter((id) => view.nodes.get(id)?.priority === 1).length;
    expect(count(html, 'k-starred__star')).toBe(stars);
  });

  it('a reviewed technique is not due; recall hides the names and where they lead', () => {
    const child =
      (view.nodes.get('standing')?.children ?? []).find(
        (id) => view.nodes.get(id)?.srs?.dueToday === true,
      ) ?? '';
    const v = withSrs(view, child, reviewed(10, 2));
    const due = (html: string): number => count(html, '<span class="g-due">due</span>');
    const before = due(renderMap(<PositionPanel view={view} id="standing" />, desktop(), view));
    expect(due(renderMap(<PositionPanel view={v} id="standing" />, desktop(), v))).toBe(before - 1);
    const hidden = renderMap(<PositionPanel view={view} id="standing" />, desktop(RECALL), view);
    const children = view.nodes.get('standing')?.children ?? [];
    expect(count(hidden, HIDDEN_NAME)).toBe(children.length);
    for (const id of children) expect(hidden).not.toContain(`>${view.nodes.get(id)?.name}<`);
    expect(hidden).not.toContain('g-side__to');
  });
});

// ─── What each takes of the map ──────────────────────────────────────────────

describe('what stands on the map is measured, for the camera to frame clear of it', () => {
  /** The box every element has: the fake DOM lays nothing out. */
  const box = { height: 48, top: 560, stage: 780 };
  /** The measures asked to be told of a change of size. */
  let watching: Set<() => void>;
  const grow = (height: number, top = box.top): void => {
    Object.assign(box, { height, top });
    act(() => watching.forEach((tell) => tell()));
  };

  beforeEach(() => {
    Object.assign(box, { height: 48, top: 560 });
    watching = new Set();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly #tell: () => void;
        constructor(tell: () => void) {
          this.#tell = tell;
        }
        observe(): void {
          watching.add(this.#tell);
        }
        disconnect(): void {
          watching.delete(this.#tell);
        }
      },
    );
    Object.defineProperties(FakeElement.prototype, {
      offsetHeight: { configurable: true, get: () => box.height },
      offsetTop: { configurable: true, get: () => box.top },
      offsetParent: { configurable: true, get: () => ({ clientHeight: box.stage }) },
    });
  });

  afterEach(() => {
    for (const key of ['offsetHeight', 'offsetTop', 'offsetParent']) {
      Reflect.deleteProperty(FakeElement.prototype, key);
    }
    vi.unstubAllGlobals();
  });

  const SUBMISSIONS: GraphAction = { type: 'filters/type', value: 'submission' };

  it.each([
    ['recall’s words', RecallHud, RECALL, RECALL],
    ['the mastery legend', LensLegend, { type: 'lens/toggle' }, { type: 'lens/toggle' }],
    ['the chips', ChipRow, SUBMISSIONS, { type: 'filters/clear' }],
  ] as const)(
    'the row under the toolbar, %s: while it is there, as high as it is',
    async (_name, Row, on, off) => {
      const told: number[] = [];
      const row = <Row view={view} onHeight={(px) => told.push(px)} />;
      const live = await liveMap(row, phone(), view);
      expect(told, 'no row yet').toEqual([]);
      act(() => live.store.dispatch(on as GraphAction));
      expect(told).toEqual([48 + UNDER_ROW_PX]);
      // Its words wrap on one more line.
      grow(66);
      expect(told.at(-1)).toBe(66 + UNDER_ROW_PX);
      act(() => live.store.dispatch(off as GraphAction));
      expect(told.at(-1), 'nothing once it is gone').toBe(0);
      expect(watching.size).toBe(0);
      live.unmount();
    },
  );

  it('the card in hand: from its top to the stage’s bottom, under its own name', async () => {
    const told: [string, number][] = [];
    const dock = <MapDock view={view} nowIso={T0} onHeight={(kind, px) => told.push([kind, px])} />;
    const live = await liveMap(dock, phone(), view);
    expect(told).toEqual([]);
    act(() => live.store.dispatch(TAP_HGB));
    // 6 px of air over it.
    expect(told).toEqual([['position', 780 - 560 + 6]]);
    grow(48, 520);
    expect(told.at(-1)).toEqual(['position', 780 - 520 + 6]);
    act(() => live.store.dispatch({ type: 'arrange/set', on: true }));
    expect(told.at(-1)?.[0]).toBe('arrange');
    live.unmount();
    expect(watching.size).toBe(0);
  });
});
