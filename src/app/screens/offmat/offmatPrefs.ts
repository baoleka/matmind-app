/**
 * Off the mat's per-device preferences (SPEC §7; localStorage through
 * `createSetting`, never synced — like the old page's own): which session
 * cards are open, by `${monday}.${session}`.
 */
import { createSetting } from '../settings/settingsStore';

/** Open cards remembered (the oldest beyond this are forgotten). */
export const OPEN_CARDS_MAX = 80;

export type OpenCards = Readonly<Record<string, boolean>>;

function parseOpenCards(raw: string | null): OpenCards {
  if (raw === null) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
    const out: Record<string, boolean> = {};
    for (const [key, open] of Object.entries(value)) {
      if (typeof open === 'boolean') out[key] = open;
    }
    return out;
  } catch {
    return {};
  }
}

export const openCards = createSetting<OpenCards>('matmind.offmat-open', parseOpenCards, (value) =>
  JSON.stringify(value),
);

/** The card key of a session in a week. */
export function cardKey(monday: string, session: string): string {
  return `${monday}.${session}`;
}

/** Record a card opened or closed, keeping the newest OPEN_CARDS_MAX entries. */
export function setCardOpen(key: string, open: boolean): void {
  const entries = Object.entries(openCards.get()).filter(([k]) => k !== key);
  entries.push([key, open]);
  openCards.set(Object.fromEntries(entries.slice(-OPEN_CARDS_MAX)));
}
