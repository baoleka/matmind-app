/**
 * Rules (SPEC §7 "Rules") — per-device preferences (localStorage through
 * `createSetting`, never synced): the attire the "for you" views show, and
 * how many new questions a drill session introduces.
 */
import type { Attire } from '../../../shared/rules/types';
import { createSetting } from '../settings/settingsStore';

/** The attire picked on this device; null = follow the next competition, else gi. */
export const rulesAttire = createSetting<Attire | null>(
  'matmind.rules-attire',
  (raw) => (raw === 'gi' || raw === 'nogi' ? raw : null),
  (value) => value ?? '',
);

/**
 * What to store when the athlete picks an attire: null when it is the one
 * the screen would follow anyway (the next competition's, else gi), so
 * picking it again goes back to following the competition (review s36).
 */
export function attireToStore(picked: Attire, follows: Attire): Attire | null {
  return picked === follows ? null : picked;
}

/** New questions per drill session: 0, 5 or 10 (default 5). */
export const NEW_PER_SESSION = [0, 5, 10] as const;
export type NewPerSession = (typeof NEW_PER_SESSION)[number];

export const rulesNewPerSession = createSetting<NewPerSession>(
  'matmind.rules-new',
  (raw) => (raw === '0' ? 0 : raw === '10' ? 10 : 5),
  (value) => String(value),
);
