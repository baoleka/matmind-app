/**
 * "Check formatting" as the Library mounts it: the sheet, the house-format
 * audit and the tidy writer load on its FIRST opening (they stay out of the
 * Library's chunk until a check is wanted), then the sheet stays mounted so
 * later closes play its exit like any other (SPEC §7 Library).
 */
import { lazy, Suspense, useState } from 'react';

const FormatCheckSheet = lazy(() =>
  import('./FormatCheckSheet').then((module) => ({ default: module.FormatCheckSheet })),
);

export interface LazyFormatCheckSheetProps {
  open: boolean;
  onClose: () => void;
}

export function LazyFormatCheckSheet({ open, onClose }: LazyFormatCheckSheetProps) {
  const [loaded, setLoaded] = useState(open);
  if (open && !loaded) setLoaded(true);
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <FormatCheckSheet open={open} onClose={onClose} />
    </Suspense>
  );
}
