/**
 * Quick-nav Gaps (Phase 2 spec §3.11, REQ-gaps-*): positions with no
 * technique (implicit ones flagged, hubs first), techniques leading nowhere
 * (submissions excluded — a finish is not a gap), A-game never reviewed;
 * each group's sort order. Plus the eight lists of learn/lists.ts.
 */
import { describe, expect, it } from 'vitest';
import { gapItems } from '../src/app/screens/graph/learn/gaps';
import {
  QUICK_NAV_EMPTY,
  QUICK_NAV_TABS,
  quickNavItems,
  type QuickNavListMode,
} from '../src/app/screens/graph/learn/lists';
import type { PositionRow } from '../src/shared/types';
import { SEED, T0, reviewed, seedTechnique, seedView, withSrs } from './helpers/graphHarness';

const view = seedView();

describe('gapItems on the seed', () => {
  it('every position has a technique; every non-submission leads somewhere', () => {
    const g = gapItems(view);
    expect(g.noOutgoing).toEqual([]);
    expect(g.noLeadsTo).toEqual([]);
  });

  it('A-game never reviewed = every priority-1 technique (the seed is all new), by name', () => {
    const g = gapItems(view);
    const aGame = [...view.nodes.values()].filter((n) => n.kind === 'option' && n.priority === 1);
    expect(g.neverReviewedAGame.map((n) => n.id).sort()).toEqual(aGame.map((n) => n.id).sort());
    const names = g.neverReviewedAGame.map((n) => n.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    // Reviewing one takes it off the list; non-A-game never appear.
    const v = withSrs(view, 'dogfight', reviewed(3, 1, { repetitions: 1 }));
    expect(gapItems(v).neverReviewedAGame.some((n) => n.id === 'dogfight')).toBe(false);
    expect(g.neverReviewedAGame.some((n) => n.priority !== 1)).toBe(false);
  });
});

describe('gapItems on edited data', () => {
  const emptyPosition: PositionRow = {
    ...(SEED.positions.find((p) => p.id === 'mount') as PositionRow),
    id: 'empty_spot',
    name: 'Empty Spot',
    sort_order: 99,
  };
  const v = seedView(T0, (s) => ({
    ...s,
    positions: [...s.positions, emptyPosition],
    techniques: [
      ...s.techniques,
      // An implicit target reached twice (a hub with nothing to do).
      {
        ...seedTechnique('dogfight'),
        id: 'to_limbo_a',
        name: 'To limbo A',
        leads_to: 'Limbo',
        sort_order: 90,
      },
      {
        ...seedTechnique('kimura'),
        id: 'to_limbo_b',
        name: 'To limbo B',
        type: 'transition',
        leads_to: 'Limbo',
        sort_order: 91,
      },
      // An explicit empty position reached once.
      {
        ...seedTechnique('dogfight'),
        id: 'to_empty',
        name: 'To empty',
        leads_to: 'Empty Spot',
        sort_order: 92,
      },
      // Techniques leading nowhere: two non-submissions, one submission.
      {
        ...seedTechnique('dogfight'),
        id: 'stall_a',
        name: 'Stall A',
        leads_to: null,
        priority: 2,
        sort_order: 93,
      },
      {
        ...seedTechnique('dogfight'),
        id: 'stall_b',
        name: 'Stall B',
        leads_to: null,
        priority: 1,
        sort_order: 94,
      },
      {
        ...seedTechnique('dogfight'),
        id: 'stall_c',
        name: 'Another stall',
        leads_to: null,
        priority: null,
        sort_order: 95,
      },
    ],
  }));
  const g = gapItems(v);

  it('noOutgoing: implicit flagged, most-arrived-at first, then by name', () => {
    expect(g.noOutgoing).toEqual([
      { id: 'limbo', name: 'Limbo', implicit: true, inDegree: 2 },
      { id: 'empty_spot', name: 'Empty Spot', implicit: false, inDegree: 1 },
    ]);
  });

  it('noLeadsTo: submissions excluded, A-game first, unset priority last, then by name', () => {
    expect(g.noLeadsTo.map((n) => n.id)).toEqual(['stall_b', 'stall_a', 'stall_c']);
    expect(g.noLeadsTo.some((n) => n.type === 'submission')).toBe(false);
  });
});

describe('the lists (learn/lists.ts)', () => {
  it('Gaps and Tonight are appended after All — 8 tabs', () => {
    expect(QUICK_NAV_TABS.map((t) => t.mode)).toEqual([
      'due',
      'weak',
      'new',
      'agame',
      'nogi',
      'all',
      'gaps',
      'tonight',
    ]);
    expect(QUICK_NAV_TABS.slice(-2).map((t) => t.label)).toEqual(['Gaps', 'Tonight']);
  });

  it('the flat lists and Tonight have an empty line; the flat lists still serve the five legacy modes', () => {
    // Gaps never shows one (B7): its three groups always render, each with
    // its own line when empty (QuickNav `GAP_EMPTY`), so no dead copy is kept.
    expect(Object.keys(QUICK_NAV_EMPTY).sort()).toEqual(
      ['agame', 'due', 'new', 'nogi', 'tonight', 'weak'].sort(),
    );
    const modes: QuickNavListMode[] = ['due', 'weak', 'new', 'agame', 'nogi'];
    for (const m of modes) expect(Array.isArray(quickNavItems(m, view.nodes))).toBe(true);
  });
});
