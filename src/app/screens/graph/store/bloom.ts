/**
 * Mastered-bloom slice (Phase 2 spec §2.6 "Bloom", REQ-bloom-*) — PURE.
 *
 * The screen's detection effect reports `bloomCandidates(view, marks,
 * blooms)`: `ids` bloom now, `silent` are only marked. The marks are
 * persisted FIRST (before any animation), so a crash mid-bloom never
 * replays it: a technique blooms once ever.
 */
import type { GraphUi, Slice } from '../graphStore';
import { keep, same } from './helpers';

export const reduceBloom: Slice = (s, a, ctx, core) => {
  switch (a.type) {
    case 'bloom/detected': {
      const ids = a.ids.filter((id) => !s.blooms.has(id));
      if (ids.length + a.silent.length === 0) return same(s);
      let blooms = s.blooms;
      if (ids.length > 0) {
        const next = new Set(blooms);
        for (const id of ids) next.add(id);
        blooms = next;
      }
      return {
        state: blooms === s.blooms ? s : { ...s, blooms },
        effects: [
          { kind: 'persistMarks', ids: [...ids, ...a.silent], seeded: true },
          ...(ids.length > 0 ? [{ kind: 'haptic', pattern: 'success' } as const] : []),
        ],
      };
    }
    case 'bloom/settled': {
      if (!s.blooms.has(a.id)) return same(s);
      const blooms = new Set(s.blooms);
      blooms.delete(a.id);
      return { state: { ...s, blooms }, effects: [] };
    }
    case 'structure/reconcile': {
      // `history ∩ alive` is the core's; the bloom set is ours.
      const blooms = keep(s.blooms, (id) => ctx.view.nodes.has(id));
      if (blooms === s.blooms) return null;
      const pruned: GraphUi = { ...s, blooms };
      return core(pruned, a, ctx);
    }
    default:
      return null;
  }
};
