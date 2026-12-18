/**
 * Focus mode + path preview slice (Phase 2 spec §2.6 "Focus", REQ-focus-*,
 * REQ-preview-*) — PURE.
 *
 * Focus is a DOI ego view: `focusSet(view, id, degree)` stays lit, the focused
 * position opens (nothing ever closes), the camera shows the whole set once,
 * its stations named, and the lists close (`enterMode('focus')`, B1). What is
 * in hand comes along: the selection, and with it the card, follow the focus.
 * Tapping a station OUTSIDE the set moves the focus there (DEC-3); navigating
 * to anything outside it does too, then the Phase 1 transition runs. A
 * long-press on another node
 * while focused previews the chain route between the two (REQ-preview-1), and
 * so does a tap once "Path to…" was pressed (`focus/pathTo`); Play hands the
 * route to the tour. Focus is never URL state (DEC-4).
 *
 * A lazy slice (store/registry.ts): what the map draws of a focus — its set, a
 * preview's edges — is in learn/focus.ts, how a path runs in learn/pathPreview.ts.
 */
import type { GraphView } from '../graphData';
import { chainHighlight } from '../graphLogic';
import type {
  CoreReduce,
  Ctx,
  GraphEffect,
  GraphUi,
  PathPreview,
  Slice,
  Step,
} from '../graphStore';
import { focusSet, previewEdges, selectFocusSet, type FocusSet } from '../learn/focus';
import { previewRoute } from '../learn/pathPreview';
import { startTour } from './chainPick';
import { enterMode } from './enterMode';
import {
  bump,
  cameraFx,
  haptic,
  kindOf,
  nameOf,
  open,
  positionOf,
  push5,
  same,
  andThen,
  toast,
  url,
} from './helpers';

const FADE: GraphEffect = { kind: 'fade' };

/** A path preview's fit: the whole route, a plain overview (a zoom floor would clip it). */
const fitIds = (intent: number, ids: Iterable<string>): GraphEffect =>
  cameraFx(intent, { kind: 'fit', ids: [...ids] });

/**
 * A focus means "what is around this": all its stations come into sight with
 * their names, however far out that is. A position's own techniques are one tap
 * away, and that is the closer view.
 */
function fitFocus(intent: number, view: GraphView, set: FocusSet): GraphEffect {
  const ids = [...set.nodes].filter((id) => kindOf(id, view) === 'position');
  return cameraFx(intent, { kind: 'overview', ids });
}

function setFocus(s: GraphUi, id: string, degree: 1 | 2 | undefined, ctx: Ctx): Step {
  if (kindOf(id, ctx.view) === null) return same(s);
  if (s.tour !== null) return { state: s, effects: [toast('Finish the rehearsal first')] };
  if (s.quiz !== null) return { state: s, effects: [toast('Finish the quiz first')] };
  const d = degree ?? s.focus?.degree ?? 1;
  const set = focusSet(ctx.view, id, d);
  // What is in hand comes along: the card or the sheet of another position would stay up.
  const position = positionOf(id, ctx.view);
  const stays = s.selected !== null && positionOf(s.selected, ctx.view) === position;
  const opened = open(
    {
      ...enterMode(s, 'focus'),
      focus: { id, degree: d },
      selected: stays ? s.selected : position,
      sheet: stays ? s.sheet : null,
      history: push5(s.history, id),
    },
    [position],
    ctx,
  );
  const state = bump(opened.state);
  const effects: GraphEffect[] = [FADE, ...opened.effects];
  if (s.sheet !== null && !stays) effects.push(url(false));
  effects.push(fitFocus(state.intent, ctx.view, set), haptic('tick'));
  return { state, effects };
}

function setDegree(s: GraphUi, degree: 1 | 2, ctx: Ctx): Step {
  const focus = s.focus;
  if (focus === null || focus.degree === degree) return same(s);
  const set = focusSet(ctx.view, focus.id, degree);
  const state = bump({ ...s, focus: { ...focus, degree } });
  return { state, effects: [FADE, fitFocus(state.intent, ctx.view, set)] };
}

function setPreview(s: GraphUi, id: string, ctx: Ctx): Step {
  const focus = s.focus;
  if (focus === null || id === focus.id || kindOf(id, ctx.view) === null) return same(s);
  const route = previewRoute(ctx.view, focus.id, id);
  if (route.kind === 'none') {
    const a = nameOf(ctx.view, positionOf(focus.id, ctx.view));
    const b = nameOf(ctx.view, positionOf(id, ctx.view));
    return { state: s, effects: [toast(`No path between ${a} and ${b} yet`), haptic('warn')] };
  }
  let pathPreview: PathPreview;
  let routeIds: string[] = [];
  if (route.kind === 'adjacent') {
    pathPreview = { from: focus.id, to: id, steps: [], reverse: false, adjacentEdge: route.edgeId };
  } else {
    pathPreview = {
      from: focus.id,
      to: id,
      steps: route.steps,
      reverse: route.reverse,
      adjacentEdge: null,
    };
    const start = positionOf(route.reverse ? id : focus.id, ctx.view);
    routeIds = chainHighlight(start, route.steps).nodeIds;
  }
  // Replacing a preview resets the old route's drawn edges.
  const old = s.pathPreview === null ? [] : previewEdges(s.pathPreview, ctx.view);
  // One filled button (O4): the path card's Rehearse replaces the lists'
  // Rehearse chain. A recall card keeps its Reveal: it stands before the path's
  // (dock.ts).
  const start: GraphUi = { ...s, focus: withoutPath(focus), pathPreview, quickNav: false };
  const opened = open(start, routeIds, ctx);
  const state = bump(opened.state);
  const effects: GraphEffect[] = [FADE];
  if (old.length > 0) effects.push({ kind: 'drawPath', edgeIds: old, mode: 'reset' });
  effects.push(
    ...opened.effects,
    fitIds(state.intent, new Set([...routeIds, focus.id, id])),
    haptic('tick'),
  );
  return { state, effects };
}

type Focus = NonNullable<GraphUi['focus']>;

const withoutPath = ({ id, degree }: Focus): Focus => ({ id, degree });

/**
 * "Path to…": where the path leads is the next tap, so the whole map comes up,
 * nothing on it dimmed. The focus stays; Cancel, Escape and the focused node
 * itself come back to it.
 */
function pickEnd(s: GraphUi, on: boolean, ctx: Ctx): Step {
  const focus = s.focus;
  if (focus === null || (focus.pathTo === true) === on) return same(s);
  if (!on) {
    const state = bump({ ...s, focus: withoutPath(focus) });
    const set = focusSet(ctx.view, focus.id, focus.degree);
    return { state, effects: [FADE, fitFocus(state.intent, ctx.view, set)] };
  }
  const cleared = clearPreview(s, ctx);
  const state = bump({
    ...cleared.state,
    focus: { ...withoutPath(focus), pathTo: true },
    sheet: null,
    menu: null,
    quickNav: false,
  });
  return {
    state,
    effects: [
      ...(cleared.effects.length > 0 ? cleared.effects : [FADE]),
      ...(s.sheet === null ? [] : [url(false)]),
      cameraFx(state.intent, { kind: 'overview' }),
    ],
  };
}

function clearPreview(s: GraphUi, ctx: Ctx): Step {
  const p = s.pathPreview;
  if (p === null) return same(s);
  return {
    state: { ...s, pathPreview: null },
    effects: [FADE, { kind: 'drawPath', edgeIds: previewEdges(p, ctx.view), mode: 'reset' }],
  };
}

function playPreview(s: GraphUi, ctx: Ctx, core: CoreReduce): Step {
  const p = s.pathPreview;
  if (p === null || p.steps.length === 0) return same(s);
  const a = positionOf(p.from, ctx.view);
  const b = positionOf(p.to, ctx.view);
  // Through the lazy tour slice: the store holds `preview/play` until it is registered.
  return startTour(
    s,
    {
      startId: p.reverse ? b : a,
      targetId: p.reverse ? a : b,
      origin: 'preview',
      steps: p.steps,
    },
    ctx,
    core,
  );
}

/** DEC-3: an id outside the focus set re-centres the focus before the Phase 1 transition runs. */
function recentres(s: GraphUi, id: string, ctx: Ctx): boolean {
  if (s.focus === null || s.arrange || s.tour !== null || s.quiz !== null) return false;
  const kind = kindOf(id, ctx.view);
  if (kind === null) return false;
  // A hidden technique's tap belongs to recall (it prompts instead).
  if (s.recall.on && kind === 'option' && !s.recall.revealed.has(id)) return false;
  return !focusSet(ctx.view, s.focus.id, s.focus.degree).nodes.has(id);
}

function longPress(s: GraphUi, id: string, ctx: Ctx): Step | null {
  if (s.arrange || s.tour !== null || s.quiz !== null) return null;
  const kind = kindOf(id, ctx.view);
  if (kind === 'option') {
    if (s.focus === null) return setFocus(s, id, 1, ctx);
    if (id !== s.focus.id) return setPreview(s, id, ctx);
    return same(s);
  }
  if (kind === 'position' && s.focus !== null && id !== s.focus.id) return setPreview(s, id, ctx);
  return null; // the focus node itself, or no focus: the Phase 1 menu
}

export const reduceFocus: Slice = (s, a, ctx, core) => {
  switch (a.type) {
    case 'focus/set':
      return setFocus(s, a.id, a.degree, ctx);
    case 'focus/degree':
      return setDegree(s, a.degree, ctx);
    case 'focus/back': {
      if (s.focus === null) return same(s);
      const state = bump(s);
      return {
        state,
        effects: [cameraFx(state.intent, { kind: 'glide', id: s.focus.id, rect: 'node' })],
      };
    }
    case 'focus/pathTo':
      return pickEnd(s, a.on, ctx);
    case 'focus/clear': {
      if (s.focus === null) return same(s);
      // Positions stay open, no camera (REQ-focus-9).
      const { state, effects } = clearPreview(s, ctx);
      return { state: { ...state, focus: null }, effects: effects.length > 0 ? effects : [FADE] };
    }
    case 'menu/pick': {
      if (a.item !== 'focus') return null;
      const menu = s.menu;
      if (menu === null) return same(s);
      return setFocus({ ...s, menu: null }, menu.id, 1, ctx);
    }
    case 'preview/set':
      return setPreview(s, a.id, ctx);
    case 'preview/clear':
      return clearPreview(s, ctx);
    case 'preview/play':
      return playPreview(s, ctx, core);
    case 'node/tap':
    case 'navigate':
    case 'trail/pick': {
      if (s.chain.mode !== null || (a.type === 'node/tap' && s.menu !== null)) return null;
      if (a.type === 'node/tap' && s.focus?.pathTo === true) {
        return a.id === s.focus.id ? pickEnd(s, false, ctx) : setPreview(s, a.id, ctx);
      }
      if (a.type === 'trail/pick' && !s.history.includes(a.id)) return null;
      if (!recentres(s, a.id, ctx)) return null;
      const moved = setFocus(s, a.id, undefined, ctx);
      if (a.type === 'node/tap' && kindOf(a.id, ctx.view) === 'position') {
        // Open, selected and framed: the tap has nothing left to do, and the
        // core's would put away the position it finds in hand.
        return {
          state: moved.state,
          effects: [...moved.effects, { kind: 'rememberHome', id: a.id }],
        };
      }
      // The core's own step reads the sheet that was up (it keeps its height).
      return andThen(moved, (t) => core({ ...t, sheet: s.sheet }, a, ctx));
    }
    case 'node/longPress':
      return longPress(s, a.id, ctx);
    case 'pane/doubleTap': {
      const set = selectFocusSet(s, ctx.view);
      if (set === null || s.focus === null) return null;
      const state = bump(s);
      return { state, effects: [fitFocus(state.intent, ctx.view, set)] };
    }
    case 'arrange/auto': {
      const r = core(s, a, ctx);
      if (Object.is(r.state, s)) return r;
      return { state: enterMode(r.state, 'arrange'), effects: r.effects };
    }
    case 'structure/reconcile': {
      const p = s.pathPreview;
      const known = (id: string): boolean => kindOf(id, ctx.view) !== null;
      if (p === null || (known(p.from) && known(p.to))) return null;
      return core({ ...s, pathPreview: null }, a, ctx);
    }
    default:
      return null;
  }
};
