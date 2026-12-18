/**
 * The signed-in shell, kept through a sign-in (SPEC §5 "401"): a rejected
 * token — the session revoked on the other device ("Log out other devices",
 * a password change), a logout in another tab — or a deliberate logout hides
 * the shell under the login screen instead of unmounting it.
 *
 * Hidden in an <Activity>, its effects stop (the sync bridge's listener, the
 * shortcuts, every live query) but its state stays, so a half-typed Capture
 * note or an editor's unsaved fields are there again after the login. They
 * used to be thrown away with the whole routed tree. A modal sheet inside
 * closes while hidden (its effect's cleanup, kit/Sheet.tsx) — an open modal
 * would keep the top layer and make the login form inert — and opens again
 * with it.
 *
 * Back on the unlock screen still moves the hidden routes (the router sits
 * outside the shell): the screen it leaves goes, with its state.
 *
 * Nothing mounts before the page's first sign-in.
 */
import { Activity, useState, type ReactNode } from 'react';

export function SignedInShell({ authed, children }: { authed: boolean; children: ReactNode }) {
  const [signedIn, setSignedIn] = useState(authed);
  // The first sign-in of the page mounts the shell for good (a state update
  // during render: React re-renders at once, before anything commits).
  if (authed && !signedIn) setSignedIn(true);
  if (!signedIn) return null;
  return (
    <Activity mode={authed ? 'visible' : 'hidden'} name="signed-in shell">
      {children}
    </Activity>
  );
}
