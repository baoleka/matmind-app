/**
 * The row under the toolbar (the chips, the mastery legend, recall's words) says
 * how much of the map's top it takes while it is there, and 0 once it is gone:
 * the camera frames below it (motion/camera.ts `hudTopPx`). Its words wrap on a
 * narrow screen and grow with the text size, so it is measured, never assumed.
 */
import { useCallback, type RefCallback } from 'react';

/** Between the row and what is framed under it. */
export const UNDER_ROW_PX = 8;

export function useRowHeight(onHeight: (px: number) => void): RefCallback<HTMLDivElement> {
  return useCallback(
    (row: HTMLDivElement | null) => {
      if (row === null) return undefined;
      const measure = (): void => onHeight(row.offsetHeight + UNDER_ROW_PX);
      measure();
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
      observer?.observe(row);
      return () => {
        observer?.disconnect();
        onHeight(0);
      };
    },
    [onHeight],
  );
}
