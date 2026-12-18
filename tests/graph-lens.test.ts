/**
 * Mastery lens (Phase 2 spec §2.6 Lens, §3.9, REQ-lens-*): `lens/toggle`
 * flips the lens with one group `fade`; it coexists with focus, recall, a
 * tour and a quiz without touching their state (the dim channel is theirs);
 * the row under the toolbar is its legend's (DEC-13); not URL state.
 */
import { describe, expect, it } from 'vitest';
import { chipsShown, selectTrail } from '../src/app/screens/graph/dock';
import type { GraphAction } from '../src/app/screens/graph/graphStore';
import { urlForState } from '../src/app/screens/graph/urlState';
import { createHarness, seedView } from './helpers/graphHarness';

const view = seedView();
const READY = { ready: true, layoutStatus: 'ready' } as const;

describe('lens/toggle', () => {
  it('on / off, each with one fade', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'lens/toggle' });
    expect(h.state().lens).toBe(true);
    h.dispatch({ type: 'lens/toggle' });
    expect(h.state().lens).toBe(false);
    expect(h.effects).toEqual([{ kind: 'fade' }, { kind: 'fade' }]);
  });

  it.each<[string, GraphAction[]]>([
    ['focus', [{ type: 'focus/set', id: 'half_guard_bottom' }]],
    ['recall', [{ type: 'recall/toggle' }, { type: 'recall/prompt', id: 'entry_to_slx' }]],
    [
      'a tour',
      [{ type: 'tour/start', startId: 'half_guard_bottom', targetId: 'mount', origin: 'pick' }],
    ],
    ['a quiz', [{ type: 'quiz/start' }]],
  ])('coexists with %s: the mode state is untouched either way', (_name, enter) => {
    const h = createHarness(view, READY);
    for (const a of enter) h.dispatch(a);
    const before = h.state();
    h.dispatch({ type: 'lens/toggle' });
    const on = h.state();
    expect(on.lens).toBe(true);
    for (const key of ['focus', 'pathPreview', 'recall', 'quiz', 'tour', 'chain'] as const) {
      expect(on[key]).toBe(before[key]);
    }
    h.dispatch({ type: 'lens/toggle' });
    expect(h.state().tour).toBe(before.tour);
  });

  it('takes the row of the trail and the filters’ chips; is not URL state', () => {
    const h = createHarness(view, READY);
    h.dispatch({ type: 'navigate', id: 'mount' });
    h.dispatch({ type: 'navigate', id: 'half_guard_bottom' });
    h.dispatch({ type: 'filters/type', value: 'submission' });
    expect(selectTrail(h.state())).toEqual(['mount']);
    expect(chipsShown(h.state())).toBe(true);
    h.dispatch({ type: 'lens/toggle' });
    expect(selectTrail(h.state())).toEqual([]);
    expect(chipsShown(h.state())).toBe(false);
    // The filter itself still dims the map.
    expect(h.state().filters.type).toBe('submission');
    expect(urlForState(h.state())).toBe('/graph#half_guard_bottom');
  });
});
