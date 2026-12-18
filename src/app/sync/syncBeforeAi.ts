/**
 * A best-effort sync before the deck is read for a dedup decision (SPEC §3,
 * §7 Inbox): before the AI structures a note (its index is read server-side
 * from D1, so this device's unpushed cards must get there first) and before
 * an Inbox apply (cards another device created since must be in the mirror
 * the apply guard checks). It never blocks for long: offline it returns at
 * once, and it waits at most `ms`; a failure is the sync engine's to retry.
 */
import { getSyncEngine } from './engine';

/** The longest an AI call or an apply waits for the sync before going on. */
export const SYNC_BEFORE_AI_MS = 4000;

export async function syncBeforeAi(ms = SYNC_BEFORE_AI_MS): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      getSyncEngine().syncNow(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } catch {
    // The engine retries on its own; the caller goes on with what it has.
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** The longest a bulk rewrite waits for its sync (Check formatting, Find duplicates). */
export const SYNC_COMPLETED_MS = 20_000;

/**
 * A sync that has to have happened (SPEC §7 Library "Check formatting" and
 * "Find duplicates"' automatic merges): before a bulk rewrite of cards, the
 * deck must be what the other device left it, or a stale row would overwrite
 * a newer one (whole-row last-write-wins).
 * True only when the device is online, `syncNow()` finished within `ms` and
 * the engine ended idle — never on a timeout, an error or offline.
 */
export async function syncCompleted(ms = SYNC_COMPLETED_MS): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  const engine = getSyncEngine();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const finished = await Promise.race([
      engine.syncNow().then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), ms);
      }),
    ]);
    return finished && engine.getStatus().state === 'idle';
  } catch {
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
