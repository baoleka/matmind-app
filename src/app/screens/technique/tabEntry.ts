/**
 * The technique page's tab, kept on the page's own history entry as the
 * Inbox's Discarded fold is (inbox/discardedFold.ts): a concept or a card
 * opened from it leaves the page, and Back finds the tab that was being read.
 * Written in place, the router's state and key spread back. A swipe to the
 * next card is a new entry: it opens on Steps, as before.
 */
import { TECHNIQUE_TABS, type TechniqueTab } from './techniqueLogic';

const FIELD = 'techniqueTab';

/** The slice of `window` the tab rides on (a plain object in tests). */
export interface TabWindow {
  history: { state: unknown; replaceState(state: unknown, unused: string): void };
}

const fieldsOf = (state: unknown): Record<string, unknown> =>
  typeof state === 'object' && state !== null ? (state as Record<string, unknown>) : {};

const pageWindow = (): TabWindow | undefined =>
  typeof window === 'undefined' ? undefined : window;

/** The tab the current entry was left on; undefined when it says none. */
export function tabOn(win: TabWindow | undefined): TechniqueTab | undefined {
  const kept = fieldsOf(win?.history.state)[FIELD];
  return TECHNIQUE_TABS.find((tab) => tab.value === kept)?.value;
}

/** Another tab was opened: the current entry remembers it. */
export function keepTab(win: TabWindow | undefined, tab: TechniqueTab): void {
  try {
    win?.history.replaceState({ ...fieldsOf(win.history.state), [FIELD]: tab }, '');
  } catch {
    // A browser that refuses the write: Back opens on Steps, as before.
  }
}

export const tabHere = (): TechniqueTab | undefined => tabOn(pageWindow());
export const keepTabHere = (tab: TechniqueTab): void => keepTab(pageWindow(), tab);
