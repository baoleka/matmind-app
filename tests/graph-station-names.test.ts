/**
 * What the map calls a station (shared/graph.ts `buildElements`, read through
 * `positionLabels`). A card holds its destination's id when the editor wrote it
 * and its name when it was migrated, and it can reach a position before that
 * position's own turn in the list. The station must read the same in each case:
 * it used to show the raw id ("side_control_top").
 */
import { describe, expect, it } from 'vitest';
import { positionLabels, type GraphView } from '../src/app/screens/graph/graphData';
import { sanitizeId } from '../src/shared/ids';
import type { PositionRow } from '../src/shared/types';
import { SEED, T0, seedTechnique, seedView, type SeedFile } from './helpers/graphHarness';

const MAP_ROWS = SEED.positions.filter((row) => row.kind === 'position');

/** The seed as the editor writes it: every destination is a position's id. */
const withIds = (seed: SeedFile): SeedFile => ({
  ...seed,
  techniques: seed.techniques.map((card) =>
    card.leads_to === null ? card : { ...card, leads_to: sanitizeId(card.leads_to) },
  ),
});

const editPosition =
  (id: string, patch: Partial<PositionRow>) =>
  (seed: SeedFile): SeedFile => ({
    ...seed,
    positions: seed.positions.map((row) => (row.id === id ? { ...row, ...patch } : row)),
  });

/** Each station's data, in map order. */
const stations = (view: GraphView) =>
  view.elements.flatMap(({ data }) =>
    !('source' in data) && data.kind === 'position' ? [data] : [],
  );

describe('what the map calls a station', () => {
  it('is its position, whether a card holds the id or the name, and whichever comes first', () => {
    // Not vacuous: some card of the seed reaches a position before its turn.
    const turn = new Map(
      [...MAP_ROWS]
        .sort((a, b) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : 1))
        .map((row, index) => [row.id, index]),
    );
    const early = SEED.techniques.filter((card) => {
      const to = turn.get(sanitizeId(card.leads_to ?? ''));
      return to !== undefined && to > (turn.get(card.position_id) ?? Infinity);
    });
    expect(early.length).toBeGreaterThan(5);

    const rows = new Map(MAP_ROWS.map((row) => [row.id, row]));
    for (const view of [seedView(), seedView(T0, withIds)]) {
      expect(
        stations(view)
          .map(({ id }) => id)
          .sort(),
      ).toEqual([...rows.keys()].sort());
      for (const station of stations(view)) {
        const row = rows.get(station.id);
        expect(station).toEqual({
          id: row?.id,
          label: row?.name,
          kind: 'position',
          type: row?.type,
          hasNotes: row?.notes_md !== '',
        });
      }
    }
    // Only the names were wrong: the same stations, in the same order.
    expect(stations(seedView(T0, withIds))).toEqual(stations(seedView()));
  });

  it('follows a rename, whatever an older card still calls the place', () => {
    for (const { id } of MAP_ROWS) {
      const renamed = editPosition(id, { name: 'My new name' });
      expect(positionLabels(seedView(T0, renamed)).get(id)).toBe('My new name');
    }
  });

  it.each([
    ['deleted', { deleted_at: T0 }],
    ['turned into notes only', { kind: 'thematic' }],
  ] satisfies [string, Partial<PositionRow>][])(
    'keeps the name of a destination that was %s',
    (_, patch) => {
      const view = seedView(T0, (seed) => editPosition('side_control_top', patch)(withIds(seed)));
      // Off the map itself, and still where other positions' cards lead.
      expect(view.nodes.has('side_control_top')).toBe(false);
      expect(positionLabels(view).get('side_control_top')).toBe('Side Control Top');
    },
  );

  it('keeps the words of a card that leads to a place with no page', () => {
    const view = seedView(T0, (seed) => ({
      ...seed,
      techniques: [
        ...seed.techniques,
        {
          ...seedTechnique('dogfight'),
          id: 'to_limbo',
          name: 'To limbo',
          leads_to: 'Saddle (411)',
        },
      ],
    }));
    expect(positionLabels(view).get(sanitizeId('Saddle (411)'))).toBe('Saddle (411)');
  });
});
