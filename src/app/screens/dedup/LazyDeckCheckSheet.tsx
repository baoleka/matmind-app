/**
 * "Find duplicates" as the Library mounts it: the sheet, the matcher, the
 * merge planner and the judge's schemas load on its FIRST opening (they stay
 * out of the Library's chunk until a check is wanted), then the sheet stays
 * mounted so later closes play its exit like any other (SPEC §7 Library).
 */
import { lazy, Suspense, useState } from 'react';

const DeckCheckSheet = lazy(() =>
  import('./DeckCheckSheet').then((module) => ({ default: module.DeckCheckSheet })),
);

export interface LazyDeckCheckSheetProps {
  open: boolean;
  onClose: () => void;
}

export function LazyDeckCheckSheet({ open, onClose }: LazyDeckCheckSheetProps) {
  const [loaded, setLoaded] = useState(open);
  if (open && !loaded) setLoaded(true);
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <DeckCheckSheet open={open} onClose={onClose} />
    </Suspense>
  );
}
