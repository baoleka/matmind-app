/**
 * The quiz answers that count (review #8, finding 6): only those about a
 * technique the map still shows as an option node. One made a reference page
 * (or deleted) since it was answered is no card: its grade was refused or is
 * moot, so the results neither score it nor drill it.
 */
import type { GraphView } from '../graphData';
import type { GraphUi } from '../graphStore';

type QuizResults = NonNullable<GraphUi['quiz']>['results'];

export function countedResults(results: QuizResults, view: GraphView): QuizResults {
  return results.filter((r) => view.nodes.get(r.tech)?.kind === 'option');
}
