/** The live rows the search reads (SPEC §4: the Dexie mirror, so it works offline). */
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '../db/dexie';
import type { SearchRows } from './searchModel';

const alive = <T extends { deleted_at: string | null }>(rows: readonly T[]): T[] =>
  rows.filter((row) => row.deleted_at === null);

export async function loadSearchRows(): Promise<SearchRows> {
  const db = getDb();
  const [techniques, positions, concepts, links] = await Promise.all([
    db.techniques.toArray(),
    db.positions.toArray(),
    db.concepts.toArray(),
    db.technique_concepts.toArray(),
  ]);
  return {
    techniques: alive(techniques),
    positions: alive(positions),
    concepts: alive(concepts),
    links: alive(links),
  };
}

/** undefined while loading. */
export function useSearchRows(): SearchRows | undefined {
  return useLiveQuery(loadSearchRows, []);
}
