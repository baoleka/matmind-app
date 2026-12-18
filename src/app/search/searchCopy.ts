/** The words of the search (SPEC §7 "Search"); linted by tests/copy-lint.test.ts. */
import { countNoun } from '../../shared/plural';

export const SEARCH_COPY = {
  title: 'Search',
  field: 'Search techniques, positions, concepts and rules',
  placeholder: 'Technique, position, concept',
  open: 'Search',
  close: 'Close',
  loading: 'Loading your deck',
  groups: {
    technique: 'Techniques',
    position: 'Positions',
    concept: 'Concepts',
    rule: 'Rules',
  },
  more: (left: number) => `Show ${left} more`,
  results: (n: number) => (n === 0 ? 'No results' : countNoun(n, 'result')),
  // Nothing typed yet
  hintTitle: 'Find anything in your deck',
  hint: 'Half a word is enough, in any order, and “slx” finds Single Leg X. Notes are searched too.',
  recent: 'Recently opened',
  // Nothing found
  near: (query: string) => `Nothing says “${query}”. Close to it:`,
  noneTitle: (query: string) => `Nothing for “${query}”`,
  none: 'Try fewer words, or only the start of one.',
  // A concept opens in place
  onMap: (n: number) =>
    n === 1 ? 'See its technique on the map' : `See its ${n} techniques on the map`,
  noTechnique: 'No technique is tagged with it yet.',
  failed: 'Search could not load. Check your connection and try again.',
} as const;
