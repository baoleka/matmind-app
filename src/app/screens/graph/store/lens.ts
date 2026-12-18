/**
 * Mastery lens slice (Phase 2 spec §2.6 "Lens", REQ-lens-*) — PURE.
 *
 * The lens re-encodes the canvas by mastery only (one group `fade`); it
 * coexists with every other mode and is not URL / persisted state (DEC-14).
 */
import type { Slice } from '../graphStore';

export const reduceLens: Slice = (s, a) => {
  if (a.type !== 'lens/toggle') return null;
  return { state: { ...s, lens: !s.lens }, effects: [{ kind: 'fade' }] };
};
