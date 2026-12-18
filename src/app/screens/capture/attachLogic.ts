/**
 * [F8] Pure candidate list for the "attach video" picker (SPEC §7 Capture):
 * live positions each followed by their live techniques, filtered by a
 * case-insensitive query over the name (techniques also match their parent
 * position's name, so "half guard" surfaces its whole family).
 */
import type { PositionRow, TechniqueRow } from '../../../shared/types';

export interface AttachCandidate {
  kind: 'position' | 'technique';
  id: string;
  name: string;
  /** Parent position name (techniques only). */
  positionName: string | null;
}

export const ATTACH_CANDIDATE_LIMIT = 40;

/**
 * The draft once the attached link — the one Capture found, at its index —
 * is taken out of it. Nothing left but punctuation, symbols (`<>`, a Discord
 * or plain-text email wrap; an emoji, with its variation selector or skin
 * tone; `€`), invisible format characters and spaces reads as '' (a pure link
 * share: the draft resets and the app goes to where the video landed); words,
 * `#halfguard` or `@coach` stay for a normal capture. Math symbols only, it
 * read an emoji before the link as a mixed share and kept a one-emoji draft
 * (max review run 0, attachLogic.ts:29).
 */
export function draftAfterAttach(draft: string, match: { token: string; index: number }): string {
  const end = match.index + match.token.length;
  const remaining = (draft.slice(0, match.index) + draft.slice(end)).trim();
  return /^[\p{P}\p{S}\p{M}\p{Cf}\s]*$/u.test(remaining) ? '' : remaining;
}

export function buildAttachCandidates(
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
  query: string,
): AttachCandidate[] {
  const q = query.trim().toLowerCase();
  const matches = (name: string): boolean => q === '' || name.toLowerCase().includes(q);

  const livePositions = positions
    .filter((row) => row.deleted_at === null)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const byPosition = new Map<string, TechniqueRow[]>();
  for (const row of techniques) {
    if (row.deleted_at !== null) continue;
    const bucket = byPosition.get(row.position_id);
    if (bucket !== undefined) bucket.push(row);
    else byPosition.set(row.position_id, [row]);
  }

  const out: AttachCandidate[] = [];
  for (const position of livePositions) {
    if (out.length >= ATTACH_CANDIDATE_LIMIT) break;
    const positionMatches = matches(position.name);
    if (positionMatches) {
      out.push({ kind: 'position', id: position.id, name: position.name, positionName: null });
    }
    const children = (byPosition.get(position.id) ?? []).sort(
      (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name),
    );
    for (const technique of children) {
      if (out.length >= ATTACH_CANDIDATE_LIMIT) break;
      if (positionMatches || matches(technique.name)) {
        out.push({
          kind: 'technique',
          id: technique.id,
          name: technique.name,
          positionName: position.name,
        });
      }
    }
  }
  return out;
}
