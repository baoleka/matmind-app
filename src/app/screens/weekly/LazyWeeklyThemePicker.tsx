/**
 * The weekly theme picker as Today and Review mount it: loaded on its FIRST
 * opening — the sheet, its motion and the score code stay out of the screens'
 * chunks until a pick is wanted — then kept mounted, so later closes play the
 * sheet's exit like any other (SPEC §7 "Weekly theme").
 */
import { lazy, Suspense, useState } from 'react';

const WeeklyThemePicker = lazy(() =>
  import('./WeeklyThemePicker').then((module) => ({ default: module.WeeklyThemePicker })),
);

export interface LazyWeeklyThemePickerProps {
  open: boolean;
  onClose: () => void;
  /** Where focus lands when a pick removed the button that opened the picker (the kit Sheet's `returnFocus`). */
  returnFocus?: () => HTMLElement | null;
}

export function LazyWeeklyThemePicker({ open, onClose, returnFocus }: LazyWeeklyThemePickerProps) {
  const [loaded, setLoaded] = useState(open);
  if (open && !loaded) setLoaded(true);
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <WeeklyThemePicker open={open} onClose={onClose} returnFocus={returnFocus} />
    </Suspense>
  );
}
