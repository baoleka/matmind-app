/**
 * What the two editors say (SPEC §7 Library). Plain words: no id, no table, no
 * sync term. The accessible names the scripts drive ("Technique name", "Notes
 * (markdown)") are the fields' own, in the editors.
 */

import { countNoun } from '../../../shared/plural';
import { listWords } from '../dedup/dedupCopy';

/** The "Review card" switch's line: what the choice means for Review and the map. */
export const REVIEW_CARD_HINT = {
  on: 'Asked in Review and counted when due.',
  off: 'A reference page: kept in the Library, off the map, never asked in Review.',
} as const;

/** The line under a position's Kind: what each one is. */
export const POSITION_KIND_HINT = {
  position: 'A place on the map, with its techniques.',
  thematic: 'Notes on a theme: in the Library, not on the map.',
} as const;

export const EDITOR_COPY = {
  newTechnique: 'New technique',
  editTechnique: 'Edit technique',
  newPosition: 'New position',
  editPosition: 'Edit position',

  // The groups of fields, in order.
  basics: 'Basics',
  notes: 'Notes',
  links: 'Links and concepts',
  videos: 'Videos',
  options: 'Options',

  name: 'Name',
  namePlaceholder: 'e.g. Knee Cut Pass',
  positionNamePlaceholder: 'e.g. Half Guard Top',
  /** Said once the name is changed: what does not change with it. */
  renamed: 'Only the name changes: its links and its reviews stay.',
  position: 'Position',
  positionPlaceholder: 'Pick a position…',
  positionMissing: 'Pick the position it starts from.',
  noType: 'No type',
  kind: 'Kind',
  priority: 'Priority',
  whenPlaceholder: 'What you see just before it',
  cuePlaceholder: 'A few words to think of on the mat',

  stepsPlaceholder: '- Cross-face first\n- **If they post the far hand:** come up',
  stepsHint: 'Start each step with “- ”. Put a condition in bold: “- **If they post:** come up”.',
  positionNotesPlaceholder: 'What to know before its techniques…',
  preview: 'Preview',
  emptySteps: 'Your steps show here as you type.',
  emptyNotes: 'Your notes show here as you type.',

  leadsTo: 'Leads to',
  nowhere: 'Nowhere, it ends there',
  concepts: 'Concepts',

  reviewCard: 'Review card',
  giOnly: 'Gi only',
  giOnlyHint: 'Marked “gi” next to its name, and left out by the map’s No-Gi filter.',
  videosLater: 'Save the card first, then add its videos.',
  deleteTechnique: 'Delete technique',
  deleteTechniqueNote: 'It disappears from every screen, on all your devices.',
  deletePosition: 'Delete position',
  deletePositionNote: 'It disappears with its techniques, on all your devices.',
  deleteArmed: 'Tap again to delete',

  // ── Left without a Save ──
  draftKept: 'Not saved yet. Your changes are kept.',
  keepEditing: 'Keep editing',
  draftBack: 'Your unsaved changes are back.',
  /** Changed meanwhile, elsewhere: those fields stay as they are now. */
  draftPartly: (fields: readonly string[]) =>
    `Your unsaved changes are back. Changed since, so left as now: ${listWords(fields)}.`,
  draftLeft: (what: 'card' | 'position') =>
    `This ${what} has changed since, so your unsaved changes were left out.`,
  /** The fold under either: what was typed in those fields. */
  draftAside: 'What you had typed',

  missingTechnique: 'This technique is gone. It may have been deleted on another device.',
  missingPosition: 'This position is gone. It may have been deleted on another device.',
  saveFailed: 'Not saved. Try again.',
  deleteFailed: 'Not deleted. Try again.',
  savedTechnique: 'Technique saved',
  savedPosition: 'Position saved',
  added: (name: string) => `Added “${name}”`,
  deleted: (name: string) => `Deleted “${name}”`,

  // ── Concepts ──
  suggest: 'Suggest concepts with AI',
  suggestOffline: 'You can still pick them below.',
  suggestNeedsName: 'Name the technique first.',
  nothingToAdd: 'The AI found nothing to add.',
  /** Heard, not shown: the list itself is under it. */
  suggested: (n: number) => countNoun(n, 'suggestion'),
  suggestFailed: 'The AI didn’t answer. Try again, or pick them below.',
  searchConcepts: 'Search concepts',
  allConcepts: 'All concepts',
  noConcepts: 'No concepts yet.',
  noConceptFound: (query: string) => `No concept matches “${query}”.`,
} as const;
