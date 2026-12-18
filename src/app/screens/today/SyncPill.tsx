/**
 * The sync's word on Today (SPEC §7), under the page's title. Nothing while
 * everything is sent, the second after a write included: it speaks when there
 * is no connection, when a sync did not finish, when a queue does not leave,
 * or when the server refused something. A tap syncs now (§4) and it stays,
 * "Syncing…", until that settles; what was refused takes a decision, so a tap
 * opens Settings, where it is listed.
 */
import { useEffect, useState } from 'react';
import { countNoun } from '../../../shared/plural';
import type { SyncStatus } from '../../../shared/types';
import { haptic } from '../../pwa/haptics';
import { triggerSync, useSyncStatus } from '../../sync/engine';

/** A queue leaves within seconds of a write; one still here after this is worth a word. */
export const QUEUE_PATIENCE_MS = 15_000;

export interface SyncNotice {
  text: string;
  /** What a tap does, as its accessible name ends. */
  act: 'Sync now' | 'Open Settings';
  dot: 'syncing' | 'offline' | 'error' | 'idle';
}

/**
 * What the sync has to say, or null. `waited`: its queue has been here a
 * while. `said`: it was saying something, which a sync under way goes on with
 * (a sync nobody asked about stays silent).
 */
export function syncNotice(
  status: SyncStatus,
  { waited, said }: { waited: boolean; said: boolean },
): SyncNotice | null {
  const { pending, deadLettered } = status;
  switch (status.state) {
    case 'syncing':
      return said ? { text: 'Syncing…', act: 'Sync now', dot: 'syncing' } : null;
    case 'offline':
      return {
        text: pending > 0 ? `Offline · ${countNoun(pending, 'change')} to send` : 'Offline',
        act: 'Sync now',
        dot: 'offline',
      };
    case 'error':
      return { text: 'The last sync didn’t finish', act: 'Sync now', dot: 'error' };
    case 'idle':
      if (deadLettered > 0) {
        return {
          text: `${countNoun(deadLettered, 'change')} not accepted`,
          act: 'Open Settings',
          dot: 'error',
        };
      }
      return pending > 0 && waited
        ? { text: `${countNoun(pending, 'change')} to send`, act: 'Sync now', dot: 'idle' }
        : null;
  }
}

/** Whether `on` has held for `ms`. */
function useLasting(on: boolean, ms: number): boolean {
  const [lasted, setLasted] = useState(false);
  if (!on && lasted) setLasted(false);
  useEffect(() => {
    if (!on) return;
    const id = setTimeout(() => setLasted(true), ms);
    return () => clearTimeout(id);
  }, [on, ms]);
  return on && lasted;
}

export function SyncPill({ onNavigate }: { onNavigate: (to: string) => void }) {
  const status = useSyncStatus();
  const waited = useLasting(status.pending > 0, QUEUE_PATIENCE_MS);
  const [said, setSaid] = useState(false);
  const notice = syncNotice(status, { waited, said });
  if (said !== (notice !== null)) setSaid(notice !== null);
  if (notice === null) return null;
  return (
    <button
      type="button"
      className="k-pill"
      aria-label={`${notice.text}. ${notice.act}`}
      onClick={() => {
        haptic('tick');
        if (notice.act === 'Open Settings') onNavigate('/settings');
        else triggerSync();
      }}
    >
      <span className={`k-pill__dot k-pill__dot--${notice.dot}`} />
      {notice.text}
    </button>
  );
}
