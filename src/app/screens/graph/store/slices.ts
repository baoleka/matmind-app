/**
 * The Phase 2 mode slices in interception priority (spec §2.5,
 * `SLICE_ORDER` in store/registry.ts): a tour owns `node/tap` before recall,
 * recall before focus, focus before the Phase 1 core. `graphStore.ts` chains
 * `activeSlices()` in front of `reduceCore`.
 *
 * `nav` is static. The other six are lazy (`store/modeSlices.ts`): each takes
 * its place in the order once registered, and `graphStore.ts` rebuilds its
 * chain when `registryVersion()` moves.
 */
import type { Slice } from '../graphStore';
import { reduceNav } from './nav';
import { SLICE_ORDER, modeSlice } from './registry';

export type { Slice } from '../graphStore';

/** The slices in `SLICE_ORDER`, skipping a lazy one that has not registered yet. */
export function activeSlices(): Slice[] {
  const active: Slice[] = [];
  for (const name of SLICE_ORDER) {
    const slice = name === 'nav' ? reduceNav : modeSlice(name);
    if (slice !== null) active.push(slice);
  }
  return active;
}
