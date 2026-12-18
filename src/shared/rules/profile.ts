/**
 * Rules (SPEC §7 "Rules") — the athlete profile, read from Off the mat's
 * synced `profile` scope (`belt`, `born`, `masters`; SPEC §3), shared by the
 * two features. A tolerant read: an unknown or invalid row is skipped, and no
 * belt means no profile yet (the Rules hub asks for it). Pure.
 */
import { PROFILE_SCOPE, readOffmatValue } from '../offmatEntry';
import type { OffmatEntryRow } from '../types';
import { isBelt, type Belt, type RulesProfile } from './types';

export function readRulesProfile(
  rows: readonly Pick<OffmatEntryRow, 'scope' | 'key' | 'value'>[],
): RulesProfile | null {
  let belt: Belt | null = null;
  let born: number | null = null;
  let masters = false;
  for (const row of rows) {
    if (row.scope !== PROFILE_SCOPE) continue;
    const value = readOffmatValue(row.scope, row.key, row.value);
    if (row.key === 'belt' && isBelt(value)) belt = value;
    else if (row.key === 'born' && typeof value === 'number') born = value;
    else if (row.key === 'masters') masters = value === true;
  }
  return belt === null ? null : { belt, born, masters };
}
