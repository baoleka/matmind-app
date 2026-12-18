/**
 * Navigation slice (Phase 2 spec §2.6 "Nav", REQ-portal-*, REQ-wedge-*,
 * REQ-trail-*, REQ-tonight-5) — PURE.
 *
 * - `portal/go`: Bring & Go — go to a position from the "Leads to" chips of
 *   the selected one's card: it opens, selected, its strip in view from the
 *   top; the source stays open.
 * - `trail/pick`: the history trail (overlays/chips.ts) is `navigate` (push5
 *   dedupes the id to the front).
 * - `wedge/go`: glide to an off-screen node without changing the selection.
 * - `quickNav/tab` + `?nav=tonight`: the quick-nav tab is store state so a
 *   deep link can open the panel on Tonight. The Phase 1 core lands a link
 *   through `select()`, which closes quick-nav, so the core runs FIRST and
 *   the panel is opened on its result (spec §2.6 Nav row) — for `deeplink`
 *   and `popstate`, for `ready` / `layout/ready`, which land a link that
 *   arrived before the layout, and for `structure/reconcile`, which lands a
 *   link whose target was not synced yet. None of them opens or keeps the
 *   panel while a quiz runs, in any phase (`quizRuns`; round 27 for a
 *   question asked, round 28's F2 for a pick and the results): the lists are
 *   hidden then, and store/quiz.ts rewrites the bar after a read that named
 *   it. A link still parked keeps its `?nav=tonight` for a landing after the
 *   quiz, which keeps the lists the learner opened meanwhile open (round 28:
 *   the quiz stripped it, and that landing closed them). While the
 *   panel shows Tonight the URL says `?nav=tonight`
 *   (urlForState); `graphStore.reduce` rewrites the URL whenever ANY
 *   transition flips that (opening / closing the panel, leaving the tab, a
 *   tour started from Tonight…): otherwise an Activity show re-reading the
 *   location would re-open a panel the learner closed.
 */
import type { GraphEffect, GraphUi, Slice, Step } from '../graphStore';
import {
  andThen,
  bump,
  cameraFx,
  haptic,
  kindOf,
  landingWrite,
  open,
  quizRuns,
  reveal,
  same,
  select,
} from './helpers';

const tonightShown = (s: GraphUi): boolean => s.quickNav && s.quickNavTab === 'tonight';

/** Open quick-nav on Tonight on top of whatever the core made of the link. */
function withTonight(step: Step): Step {
  const s = step.state;
  if (tonightShown(s) && s.menu === null) return step;
  return {
    state: { ...s, quickNav: true, quickNavTab: 'tonight', menu: null },
    effects: step.effects,
  };
}

export const reduceNav: Slice = (s, a, ctx, core) => {
  switch (a.type) {
    case 'portal/go': {
      if (s.tour !== null || s.quiz !== null || s.arrange) return same(s);
      if (kindOf(a.id, ctx.view) !== 'position') return same(s);
      return andThen(open(s, [a.id], ctx), (t) =>
        select(t, a.id, null, reveal(a.id, 'cluster'), ctx),
      );
    }
    case 'trail/pick':
      if (!s.history.includes(a.id)) return same(s);
      return core(s, { type: 'navigate', id: a.id }, ctx);
    case 'wedge/go': {
      if (kindOf(a.id, ctx.view) === null) return same(s);
      const state = bump(s);
      const effects: GraphEffect[] = [
        cameraFx(state.intent, { kind: 'glide', id: a.id, rect: 'node' }),
        haptic('tick'),
      ];
      return { state, effects };
    }
    case 'quickNav/tab':
      if (a.tab === s.quickNavTab) return same(s);
      return { state: { ...s, quickNavTab: a.tab }, effects: [] };
    case 'deeplink':
    case 'popstate':
      if (a.link.nav !== 'tonight' || quizRuns(s)) return null;
      return withTonight(core(s, a, ctx));
    case 'ready':
      // A second `ready` is the core's no-op, and stays one (round 16).
      if (s.ready || a.link?.nav !== 'tonight' || quizRuns(s)) return null;
      return withTonight(core(s, a, ctx));
    case 'layout/ready': {
      // A panel the learner closed (or moved off Tonight) during the first
      // layout is theirs, as on a reconcile (adversarial review round 12).
      if (s.pendingDeepLink?.nav !== 'tonight' || !tonightShown(s) || quizRuns(s)) {
        return null;
      }
      const r = core(s, a, ctx);
      // A stale reply changes nothing and must stay a no-op; a link still
      // parked for its target (an auto-arrange's reply lands nothing) leaves
      // the panel to the learner.
      if (Object.is(r.state, s) || r.state.pendingDeepLink?.nav === 'tonight') return r;
      // The core weighed the landing's write before the panel re-opened: the
      // write covers it too (adversarial review round 11).
      return landingWrite(s, withTonight(r));
    }
    case 'structure/reconcile': {
      // A `?nav=tonight#<id>` whose target was parked (not synced yet) lands
      // here once the view has it — through `select()`, which closes
      // quick-nav — so the Tonight panel the link opened stays open on the
      // result (core first, as for a deep link). Still parked: nothing
      // landed. A panel the learner closed (or moved off Tonight) meanwhile
      // is theirs: the late landing does not re-open it.
      if (s.pendingDeepLink?.nav !== 'tonight' || !tonightShown(s) || quizRuns(s)) {
        return null;
      }
      const r = core(s, a, ctx);
      return r.state.pendingDeepLink?.nav === 'tonight' ? r : withTonight(r);
    }
    default:
      return null;
  }
};
