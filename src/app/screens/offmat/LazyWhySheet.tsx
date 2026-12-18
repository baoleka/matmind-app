/**
 * The "Why this exercise" sheet as the screen mounts it: loaded on its FIRST
 * opening — the sheet and its motion stay out of the screen's chunk until
 * then — and kept mounted after, so later closes play the sheet's exit.
 */
import { lazy, Suspense, useState } from 'react';
import type { WhySheetProps } from './WhySheet';

const WhySheet = lazy(() => import('./WhySheet').then((module) => ({ default: module.WhySheet })));

export function LazyWhySheet({ code, onClose }: WhySheetProps) {
  const [loaded, setLoaded] = useState(code !== null);
  if (code !== null && !loaded) setLoaded(true);
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <WhySheet code={code} onClose={onClose} />
    </Suspense>
  );
}
