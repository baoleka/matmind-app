/**
 * A page's own name, where the browser shows one: on its tab, in the list the
 * Back button opens, in a bookmark. Every page said "MatMind".
 *
 * Set by the page on screen and never taken back: the next one sets its own,
 * and a page hidden in an `<Activity>` (the Library's list under a position)
 * sets it again as it returns, its effects running anew.
 */
import { useEffect } from 'react';

export const APP_NAME = 'MatMind';

/** What the browser is told. The installed app's window carries the app's name already. */
export function documentTitle(page: string, installed: boolean): string {
  return page === APP_NAME || installed ? page : `${page} · ${APP_NAME}`;
}

function isInstalled(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches
  );
}

/** `undefined`: this page has nothing to say (yet), and the title stays. */
export function usePageTitle(page: string | undefined): void {
  useEffect(() => {
    if (page !== undefined && page !== '') document.title = documentTitle(page, isInstalled());
  }, [page]);
}
