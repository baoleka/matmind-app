/**
 * [F8] What a video can be attached to (SPEC §7 Capture): every live position,
 * each followed by its live techniques. Words in the field ask the app's one
 * search engine over the names and the position a card sits in ("slx sweep",
 * "half guard" for its whole family, one letter wrong), best answer first,
 * each family kept together.
 */
import { buildSearchIndex, search } from '../../../shared/search';
import type { PositionRow, TechniqueRow } from '../../../shared/types';
import { videoMatches, type VideoMatch } from '../../../shared/video';
import type { SharedIn } from './captureDraft';

export interface AttachCandidate {
  kind: 'position' | 'technique';
  id: string;
  name: string;
  /** Parent position name (techniques only). */
  positionName: string | null;
}

export const ATTACH_CANDIDATE_LIMIT = 40;

/**
 * The video of the note that "Attach" takes, and its title. The one just
 * shared, while its link is in the note: a kept note may hold an older link
 * above it. Else the note's first. The title came with a share: a link typed,
 * pasted or left from before has none.
 */
export function noteVideo(
  draft: string,
  share: SharedIn | null,
): { match: VideoMatch; title: string } | null {
  const matches = [...videoMatches(draft)];
  if (share !== null) {
    const brought = [...videoMatches(share.text)].map((match) => match.token);
    const shared = matches.find((match) => brought.includes(match.token));
    if (shared !== undefined) return { match: shared, title: share.title };
  }
  const [first] = matches;
  return first === undefined ? null : { match: first, title: '' };
}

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

/** A candidate and the position it is listed with (its own id for a position). */
interface Placed {
  candidate: AttachCandidate;
  family: string;
}

function placeAll(
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
): Placed[] {
  const inDeckOrder = (
    a: { sort_order: number; name: string },
    b: { sort_order: number; name: string },
  ): number => a.sort_order - b.sort_order || a.name.localeCompare(b.name);
  const byPosition = new Map<string, TechniqueRow[]>();
  for (const row of techniques) {
    if (row.deleted_at !== null) continue;
    const bucket = byPosition.get(row.position_id);
    if (bucket !== undefined) bucket.push(row);
    else byPosition.set(row.position_id, [row]);
  }
  return positions
    .filter((row) => row.deleted_at === null)
    .sort(inDeckOrder)
    .flatMap(({ id, name }): Placed[] => [
      { family: id, candidate: { kind: 'position', id, name, positionName: null } },
      ...(byPosition.get(id) ?? []).sort(inDeckOrder).map((technique) => ({
        family: id,
        candidate: {
          kind: 'technique' as const,
          id: technique.id,
          name: technique.name,
          positionName: name,
        },
      })),
    ]);
}

/** The hits, best first, each family at its best one's place and its position on top. */
function byFamily(hits: readonly Placed[]): Placed[] {
  const families = new Map<string, Placed[]>();
  for (const hit of hits) {
    const family = families.get(hit.family);
    if (family === undefined) families.set(hit.family, [hit]);
    else if (hit.candidate.kind === 'position') family.unshift(hit);
    else family.push(hit);
  }
  return [...families.values()].flat();
}

export interface AttachMatches {
  /** At most `ATTACH_CANDIDATE_LIMIT`. */
  rows: AttachCandidate[];
  /** How many more there are than the list shows. */
  more: number;
  /** Nothing has these words: `rows` is a letter away. */
  near: boolean;
}

/** The list for each query, from one reading of the deck. */
export function attachFinder(
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
): (query: string) => AttachMatches {
  const all = placeAll(positions, techniques);
  const index = buildSearchIndex(
    all.map((placed) => ({
      item: placed,
      name: placed.candidate.name,
      context: placed.candidate.positionName === null ? [] : [placed.candidate.positionName],
    })),
  );
  const found = (query: string, loose: boolean): Placed[] =>
    byFamily(search(index, query, { loose }).map((hit) => hit.item));
  return (query) => {
    const exact = query.trim() === '' ? all : found(query, false);
    const matches = exact.length > 0 ? exact : found(query, true);
    return {
      rows: matches.slice(0, ATTACH_CANDIDATE_LIMIT).map((match) => match.candidate),
      more: Math.max(0, matches.length - ATTACH_CANDIDATE_LIMIT),
      near: exact.length === 0 && matches.length > 0,
    };
  };
}
