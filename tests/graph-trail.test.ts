/**
 * History trail (Phase 2 spec §3.5, REQ-trail-*, DEC-6/7): `push5` keeps the
 * last five selections newest-first and DEDUPES (a revisit moves to the
 * front); `selectTrail` is the chip list (previous selections, newest first,
 * max 4, never what is in hand), hidden while recall / a tour / a quiz / the
 * lens / a path preview owns the row under the toolbar; a chip tap
 * (`trail/pick`) is `navigate`. Session-only: never URL, never storage.
 */
import { describe, expect, it } from 'vitest';
import { chipsShown, selectTrail } from '../src/app/screens/graph/dock';
import { INITIAL, type GraphAction, type GraphUi } from '../src/app/screens/graph/graphStore';
import { push5 } from '../src/app/screens/graph/store/helpers';
import { urlForState } from '../src/app/screens/graph/urlState';
import { createHarness, seedView } from './helpers/graphHarness';

const view = seedView();
const READY = { ready: true, layoutStatus: 'ready' } as const;

describe('push5', () => {
  it('newest first, capped at 5', () => {
    let h: string[] = [];
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) h = push5(h, id);
    expect(h).toEqual(['f', 'e', 'd', 'c', 'b']);
  });

  it('dedupes: a revisit moves to the front instead of repeating (DEC-6)', () => {
    expect(push5(['c', 'b', 'a'], 'a')).toEqual(['a', 'c', 'b']);
    expect(push5(['a', 'b'], 'a')).toEqual(['a', 'b']);
  });
});

describe('selectTrail', () => {
  const base: GraphUi = { ...INITIAL, history: ['e', 'd', 'c', 'b', 'a'] };

  it('the previous selections, newest first, max 4', () => {
    expect(selectTrail({ ...base, selected: 'e' })).toEqual(['d', 'c', 'b', 'a']);
    // Nothing in hand: the last one is a way back too.
    expect(selectTrail(base)).toEqual(['e', 'd', 'c', 'b']);
    expect(selectTrail({ ...base, history: [] })).toEqual([]);
  });

  it('never a way to where one already is: what is selected, or in focus', () => {
    expect(selectTrail({ ...base, history: ['x'], selected: 'x' })).toEqual([]);
    expect(selectTrail({ ...base, selected: 'c' })).toEqual(['e', 'd', 'b', 'a']);
    const focus = { id: 'd', degree: 1 } as const;
    expect(selectTrail({ ...base, selected: 'e', focus })).toEqual(['c', 'b', 'a']);
  });

  it('its chips, and the filters’, stand in the row only while there are any', () => {
    expect(chipsShown({ ...base, selected: 'e' })).toBe(true);
    expect(chipsShown({ ...base, history: ['e'], selected: 'e' })).toBe(false);
    const none = { ...base, history: [] };
    expect(chipsShown(none)).toBe(false);
    expect(chipsShown({ ...none, filters: { ...INITIAL.filters, type: 'sweep' } })).toBe(true);
    const concept = { ...INITIAL.filters, conceptIds: ['base'] };
    expect(chipsShown({ ...none, filters: concept })).toBe(true);
    // Recall speaks in that row: the chips wait, the filters stay on.
    expect(chipsShown({ ...none, filters: concept, lens: true })).toBe(false);
  });

  it.each<[string, GraphAction]>([
    ['recall', { type: 'recall/toggle' }],
    [
      'a tour',
      { type: 'tour/start', startId: 'half_guard_bottom', targetId: 'mount', origin: 'pick' },
    ],
    ['a quiz', { type: 'quiz/start' }],
    ['the lens', { type: 'lens/toggle' }],
    ['a path preview', { type: 'preview/set', id: 'back_control' }],
  ])('hidden during %s', (_name, enter) => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'navigate', id: 'mount' });
    h.dispatch({ type: 'focus/set', id: 'side_control_top' });
    expect(selectTrail(h.state())).toEqual(['mount']);
    h.dispatch(enter);
    expect(h.state().history.length).toBeGreaterThan(0);
    expect(selectTrail(h.state())).toEqual([]);
    expect(chipsShown(h.state())).toBe(false);
  });
});

describe('trail/pick', () => {
  it('= navigate: the picked id is selected and moves to the front of the history', () => {
    const h = createHarness(view, READY);
    for (const id of ['half_guard_bottom', 'mount', 'entry_to_slx']) {
      h.dispatch({ type: 'navigate', id });
    }
    expect(h.state().history).toEqual(['entry_to_slx', 'mount', 'half_guard_bottom']);
    h.clear();
    h.dispatch({ type: 'trail/pick', id: 'half_guard_bottom' });
    expect(h.state().selected).toBe('half_guard_bottom');
    expect(h.state().history).toEqual(['half_guard_bottom', 'entry_to_slx', 'mount']);
    // Same effects as a navigate (camera + url + haptic + home memory).
    expect(h.effects.map((e) => e.kind).sort()).toEqual(
      ['camera', 'haptic', 'rememberHome', 'url'].sort(),
    );
  });

  it('an id not in the history is refused (same reference)', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'navigate', id: 'mount' });
    const s = h.state();
    expect(h.dispatch({ type: 'trail/pick', id: 'half_guard_bottom' }).state).toBe(s);
  });

  it('is session-only: the history never reaches the URL (DEC-7)', () => {
    const s: GraphUi = { ...INITIAL, history: ['mount', 'half_guard_bottom'], selected: 'mount' };
    expect(urlForState(s)).toBe('/graph#mount');
  });
});
