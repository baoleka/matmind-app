/** What was opened from the search last, on this device: its empty state. */
import { createSetting } from '../screens/settings/settingsStore';
import { parseRecents, withRecent } from './searchModel';

export const searchRecents = createSetting<readonly string[]>(
  'matmind.search-recent',
  parseRecents,
  (keys) => JSON.stringify(keys),
);

export function rememberOpened(key: string): void {
  searchRecents.set(withRecent(searchRecents.get(), key));
}
