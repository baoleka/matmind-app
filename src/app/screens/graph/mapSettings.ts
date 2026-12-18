/**
 * Whether − and + stand on the map, on this device: they do with a mouse, and a
 * phone pinches until they are asked for (Tools → Zoom buttons).
 */
import { useFinePointer } from '../../ui/hooks/useFinePointer';
import { createSetting } from '../settings/settingsStore';

export const zoomButtons = createSetting<boolean | null>(
  'matmind.map-zoom-buttons',
  (raw) => (raw === '1' ? true : raw === '0' ? false : null),
  (on) => (on === null ? '' : on ? '1' : '0'),
);

export function useZoomButtons(): boolean {
  const asked = zoomButtons.use();
  const finePointer = useFinePointer();
  return asked ?? finePointer;
}
