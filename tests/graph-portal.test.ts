/**
 * Where a position leads (learn/portal.ts; Phase 2 spec §4.2, REQ-portal-*):
 * the targets of every seed position, most travelled first, what waits there,
 * and the ones a focus keeps. The chips that show them are the position card's
 * (tests/graph-dock.test.tsx); `portal/go` is a reducer row
 * (tests/graph-store.test.ts).
 */
import { describe, expect, it } from 'vitest';
import { portalTargets } from '../src/app/screens/graph/learn/portal';
import { seedTechnique, seedView, T0, withSrs } from './helpers/graphHarness';

const view = seedView();
const POSITIONS = [...view.nodes.values()].filter((n) => n.kind === 'position').map((n) => n.id);

describe('portalTargets', () => {
  it('every seed position: distinct leads-to positions, never itself, counts / due / implicit right', () => {
    for (const id of POSITIONS) {
      const targets = portalTargets(view, id);
      const expected = new Map<string, number>();
      for (const t of view.nodes.get(id)?.children ?? []) {
        const target = view.nodes.get(t)?.children[0];
        if (target === undefined || target === id) continue;
        expected.set(target, (expected.get(target) ?? 0) + 1);
      }
      expect(new Map(targets.map((t) => [t.id, t.count])), id).toEqual(expected);
      expect(targets).toHaveLength(expected.size);
      for (const t of targets) {
        expect(t.implicit).toBe(false); // the seed has no implicit positions
        const due = (view.nodes.get(t.id)?.children ?? []).filter(
          (c) => view.nodes.get(c)?.srs?.dueToday === true,
        ).length;
        expect(t.dueCount).toBe(due);
      }
      // The most travelled first, then by id.
      targets.forEach((b, i) => {
        const a = targets[i - 1];
        if (a === undefined) return;
        expect(a.count > b.count || (a.count === b.count && a.id < b.id)).toBe(true);
      });
    }
  });

  it('standing: Side Control Top three times, Closed Guard once', () => {
    expect(portalTargets(view, 'standing').map((t) => [t.id, t.count])).toEqual([
      ['side_control_top', 3],
      ['closed_guard', 1],
    ]);
  });

  it('dueCount counts the due techniques waiting at the target', () => {
    // Make one of side_control_top's techniques not due.
    const v = withSrs(view, 'kimura', {
      intervalDays: 10,
      repetitions: 3,
      easeFactor: 2.5,
      lastReview: T0,
      nextReview: '2026-07-19T12:00:00.000Z',
    });
    const sct = portalTargets(v, 'standing').find((t) => t.id === 'side_control_top');
    expect(sct?.dueCount).toBe((view.nodes.get('side_control_top')?.children.length ?? 0) - 1);
  });

  it('`within` keeps only targets inside the focus set; techniques / unknown ids lead nowhere', () => {
    expect(portalTargets(view, 'standing', new Set(['closed_guard'])).map((t) => t.id)).toEqual([
      'closed_guard',
    ]);
    expect(portalTargets(view, 'dogfight')).toEqual([]);
    expect(portalTargets(view, 'nope')).toEqual([]);
  });

  it('every target is there, however many, and one without a card is flagged', () => {
    // The row scrolls: none is left out (the ring around a hexagon had room for six).
    const extra = Array.from({ length: 7 }, (_, i) => ({
      ...seedTechnique('dogfight'),
      id: `to_nowhere_${i}`,
      name: `To nowhere ${i}`,
      leads_to: `Nowhere ${i}`,
      sort_order: 100 + i,
    }));
    const v = seedView(undefined, (s) => ({ ...s, techniques: [...s.techniques, ...extra] }));
    const targets = portalTargets(v, 'half_guard_bottom');
    expect(targets).toHaveLength(portalTargets(view, 'half_guard_bottom').length + 7);
    const implicit = targets.filter((t) => t.implicit);
    expect(implicit).toHaveLength(7);
    for (const t of implicit) {
      expect(v.nodes.has(t.id)).toBe(false);
      expect(t.dueCount).toBe(0);
    }
  });
});
