/**
 * Off the mat's settings sheet as the screen mounts it: loaded on its FIRST
 * opening — the sheet stays out of the screen's chunk until then — and kept
 * mounted after, so later closes play the sheet's exit.
 */
import { lazy, Suspense, useState } from 'react';
import type { SettingsSheetProps } from './SettingsSheet';

const SettingsSheet = lazy(() =>
  import('./SettingsSheet').then((module) => ({ default: module.SettingsSheet })),
);

export function LazySettingsSheet({ open, profile, onClose }: SettingsSheetProps) {
  const [loaded, setLoaded] = useState(open);
  if (open && !loaded) setLoaded(true);
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <SettingsSheet open={open} profile={profile} onClose={onClose} />
    </Suspense>
  );
}
