/**
 * The one dim ladder (Phase 2 spec §4.9): every source proposes a level, the
 * lowest wins; nodes 0.15 / edges 0.10 out of set, tour alternatives 0.5,
 * quiz dims techniques other than the question (positions never), `null`
 * when nothing active dims the id.
 */
import { describe, expect, it } from 'vitest';
import { DIM, DIM_IDLE, dimLevel, type DimCtx } from '../src/app/screens/graph/learn/dim';

const set = (...ids: string[]): ReadonlySet<string> => new Set(ids);

const HGB = 'half_guard_bottom';
const PE = `pe_${HGB}__dogfight`;
const LE = 'le_dogfight__back_control';
const ME = `me_${HGB}__back_control`;

const ctx = (patch: Partial<DimCtx>): DimCtx => ({ ...DIM_IDLE, ...patch });

describe('DIM constants', () => {
  it('0.15 node / 0.10 edge / 0.5 alternative / 0.6 ghost (plan §3.1 one ladder)', () => {
    expect(DIM).toEqual({ node: 0.15, edge: 0.1, alt: 0.5, ghost: 0.6 });
  });
});

describe('dimLevel', () => {
  it('idle: null for every kind', () => {
    for (const [id, kind] of [
      [HGB, 'position'],
      ['dogfight', 'technique'],
      [PE, 'edge'],
    ] as const) {
      expect(dimLevel(id, kind, DIM_IDLE)).toBeNull();
    }
  });

  it('filter: ids the filter channel dims → 0.15 / 0.10, the rest full', () => {
    const d = ctx({ filter: set('dogfight', PE) });
    expect(dimLevel('dogfight', 'technique', d)).toBe(DIM.node);
    expect(dimLevel(PE, 'edge', d)).toBe(DIM.edge);
    expect(dimLevel('entry_to_slx', 'technique', d)).toBeNull();
    expect(dimLevel(HGB, 'position', d)).toBeNull();
  });

  it('focus: outside its set, what is around it or the path from it, dims', () => {
    const d = ctx({ focus: { nodes: set(HGB, 'dogfight'), edges: set(PE) } });
    expect(dimLevel(HGB, 'position', d)).toBeNull();
    expect(dimLevel('dogfight', 'technique', d)).toBeNull();
    expect(dimLevel('mount', 'position', d)).toBe(DIM.node);
    expect(dimLevel(PE, 'edge', d)).toBeNull();
    expect(dimLevel(LE, 'edge', d)).toBe(DIM.edge);
    expect(dimLevel(ME, 'edge', d)).toBe(DIM.edge);
  });

  it('tour route: off-route dims, alternatives sit at 0.5, route members full', () => {
    const d = ctx({
      route: {
        nodes: set(HGB, 'dogfight', 'back_control'),
        edges: set(PE, LE),
        alts: set('entry_to_slx'),
      },
    });
    expect(dimLevel('dogfight', 'technique', d)).toBeNull();
    expect(dimLevel('entry_to_slx', 'technique', d)).toBe(DIM.alt);
    expect(dimLevel('mount', 'position', d)).toBe(DIM.node);
    expect(dimLevel(LE, 'edge', d)).toBeNull();
    expect(dimLevel(ME, 'edge', d)).toBe(DIM.edge);
  });

  it('quiz: techniques other than the question dim, positions never, edges of dimmed techniques 0.10', () => {
    const d = ctx({ quiz: { tech: 'dogfight' } });
    expect(dimLevel('dogfight', 'technique', d)).toBeNull();
    expect(dimLevel('entry_to_slx', 'technique', d)).toBe(DIM.node);
    expect(dimLevel(HGB, 'position', d)).toBeNull();
    expect(dimLevel('back_control', 'position', d)).toBeNull();
    expect(dimLevel(PE, 'edge', d)).toBeNull();
    expect(dimLevel(LE, 'edge', d)).toBeNull();
    expect(dimLevel(`pe_${HGB}__entry_to_slx`, 'edge', d)).toBe(DIM.edge);
    expect(dimLevel('le_entry_to_slx__single_leg_x', 'edge', d)).toBe(DIM.edge);
    expect(dimLevel(ME, 'edge', d)).toBeNull(); // skeleton edges join positions
  });

  it('quiz: a technique id containing "__" still owns exactly its own edges', () => {
    const d = ctx({ quiz: { tech: 'entry_to_slx__de_la_riva' } });
    expect(dimLevel('pe_de_la_riva__entry_to_slx__de_la_riva', 'edge', d)).toBeNull();
    expect(dimLevel('le_entry_to_slx__de_la_riva__single_leg_x', 'edge', d)).toBeNull();
    expect(dimLevel('le_entry_to_slx__single_leg_x', 'edge', d)).toBe(DIM.edge);
  });

  it('sources compose: the LOWEST proposal wins (min over filter × focus × route × quiz)', () => {
    const alt = ctx({
      route: { nodes: set(), edges: set(), alts: set('entry_to_slx') },
    });
    expect(dimLevel('entry_to_slx', 'technique', alt)).toBe(DIM.alt);
    // The same alternative, also filtered out → 0.15 beats 0.5.
    expect(dimLevel('entry_to_slx', 'technique', { ...alt, filter: set('entry_to_slx') })).toBe(
      DIM.node,
    );
    // Focus + filter on different ids: each id takes its own source's level.
    const both = ctx({ filter: set('a'), focus: { nodes: set('a', 'b'), edges: set() } });
    expect(dimLevel('a', 'technique', both)).toBe(DIM.node);
    expect(dimLevel('b', 'technique', both)).toBeNull();
    expect(dimLevel('c', 'technique', both)).toBe(DIM.node);
    // Every kind × every source combination stays within the ladder.
    const all = ctx({
      filter: set('x'),
      focus: { nodes: set(), edges: set() },
      route: { nodes: set(), edges: set(), alts: set('x') },
      quiz: { tech: 'q' },
    });
    for (const kind of ['position', 'technique', 'edge'] as const) {
      const level = dimLevel('x', kind, all);
      expect(level).toBe(kind === 'edge' ? DIM.edge : DIM.node);
    }
  });
});
