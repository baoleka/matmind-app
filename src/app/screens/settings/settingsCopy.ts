/**
 * What Settings says (SPEC §7): plain words, one line each, no sync or
 * database term. Counts go through shared/plural.ts.
 */
import { AUTH_PASSWORD_MIN_LENGTH } from '../../../shared/constants';
import { countNoun } from '../../../shared/plural';
import type { SyncStatus } from '../../../shared/types';

export const SETTINGS_COPY = {
  title: 'Settings',

  training: 'Training',
  belt: 'Belt',
  beltHint: 'Drawn on Today, and your belt in Rules',
  beltNotSet: 'Not set',
  weeklyTarget: 'Weekly target',
  // An active day = one review or rehearsal (shared/constants DEFAULT_WEEKLY_TARGET).
  weeklyTargetHint: 'Days a week you review or rehearse',

  appearance: 'Appearance',
  reduceMotionHint: 'Fewer animations, even without the system setting',
  hapticsHint: 'Short vibrations on confirmations',
  hapticsUnsupported: 'Not supported in this browser',

  ai: 'AI',
  aiHint:
    'Files your notes, suggests concepts, checks your cards and helps you grade. Off, its buttons go away.',

  sync: 'Sync',
  syncNow: 'Sync now',
  failedHint: 'The server refused them: they are only on this device.',
  discardFailed: 'Discard failed changes',
  discardArmed: 'Tap again to discard',

  backup: 'Backup',
  download: 'Download backup (.zip)',
  downloadHint: 'Your notes as Markdown, with gameplan.yaml and concepts.yaml.',
  downloaded: 'Backup downloaded',
  notDownloaded: 'Not downloaded. Check your connection.',
  storage: (used: string, available: string) => `This device uses ${used} of ${available}.`,

  stats: 'Stats',
  hardest: 'Hardest 5',

  account: 'Account and security',
  changePassword: 'Change password',
  currentPassword: 'Current password',
  newPassword: 'New password',
  confirmPassword: 'Confirm new password',
  passwordMissing: 'Fill in the three fields.',
  passwordShort: `The new password needs at least ${countNoun(AUTH_PASSWORD_MIN_LENGTH, 'character')}.`,
  passwordsDiffer: 'The two new passwords are not the same.',
  passwordWrong: 'The current password is wrong.',
  passwordFailed: 'Not changed. Check your connection.',
  passwordChanged: 'Password changed. Your other devices were logged out.',
  logoutOthers: 'Log out other devices',
  othersLoggedOut: 'Other devices logged out',
  notReached: 'Not done. Check your connection.',
  logout: 'Log out on this device',
  logoutArmed: 'Tap again to log out',
  logoutHint: 'Your cards stay on this device.',

  danger: 'Danger zone',
  reloadHint:
    'Replaces everything on this device with a fresh copy from the server. Use it if this device ever shows something your other one doesn’t.',
  reload: 'Reload from the server',
  reloadArmed: 'Tap again to reload',
  reloaded: 'This device has a fresh copy',
  notReloaded: 'Not reloaded. Check your connection.',

  about: 'About',
} as const;

/** Where the sync stands, in words: what it is doing, then what waits. */
export function syncWords({ state, pending }: Pick<SyncStatus, 'state' | 'pending'>): {
  title: string;
  hint: string | null;
} {
  const waiting = pending > 0 ? countNoun(pending, 'change') : null;
  switch (state) {
    case 'syncing':
      return { title: 'Syncing…', hint: waiting === null ? null : `${waiting} to send` };
    case 'offline':
      return {
        title: 'Offline',
        hint:
          waiting === null
            ? 'Nothing waits to be sent.'
            : `${waiting} to send once you’re back online`,
      };
    case 'error':
      return {
        title: 'The last sync didn’t finish',
        hint:
          waiting === null
            ? 'It tries again by itself.'
            : `${waiting} to send. It tries again by itself.`,
      };
    case 'idle':
      return waiting === null
        ? { title: 'Everything is synced', hint: null }
        : { title: `${waiting} to send`, hint: null };
  }
}

/**
 * Why a reload from the server is refused right now, as what to do first;
 * empty = allowed. A reload replaces the local mirror with the server's copy.
 * - Failed (server-rejected) changes live ONLY on this device — their row
 *   says so — and the copy would replace their effect: discard them first.
 * - Pending changes are pushed first: bootstrap drains them (offline, that
 *   drain throws before anything is wiped) and puts back what is still
 *   pending — only an op the server rejects in that drain becomes a failed
 *   change, its effect replaced by the server's copy. The block on them is
 *   decided (SPEC §4 "Bootstrap": sync first); the reason says only that —
 *   it said "would be lost" (max review run 5, SettingsScreen.tsx:441).
 */
export function resyncBlockReasons({
  pending,
  deadLettered,
}: Pick<SyncStatus, 'pending' | 'deadLettered'>): string[] {
  const reasons: string[] = [];
  if (pending > 0) {
    reasons.push(
      `Sync first: ${countNoun(pending, 'change')} ${pending === 1 ? 'hasn’t' : 'haven’t'} been sent yet.`,
    );
  }
  if (deadLettered > 0) {
    reasons.push(
      deadLettered === 1
        ? 'Discard the failed change first: it is only on this device.'
        : `Discard the ${deadLettered} failed changes first: they are only on this device.`,
    );
  }
  return reasons;
}

/** Secondary line of the Haptics row: what it does, or why it cannot (S-3 / S-4). */
export function hapticsHint(supported: boolean): string {
  return supported ? SETTINGS_COPY.hapticsHint : SETTINGS_COPY.hapticsUnsupported;
}
