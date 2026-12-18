# Push notifications — phase 2 sketch (deliberately out of v1, SPEC §11)

Goal: "n cards due" nudge on training days (Mon/Wed/Thu/Sat), and a
"before training tonight" rehearsal reminder.

## Architecture

- **Workers Cron Trigger** (e.g. `0 17 * * mon,wed,thu,sat` UTC-adjusted)
  queries D1 for the due count (`srs_state.next_review <= now`, joined to
  non-deleted techniques).
- **Web Push with VAPID**: generate a VAPID key pair; store the public key as
  a Worker var, the private key as a secret. The client subscribes via
  `registration.pushManager.subscribe({ userVisibleOnly: true,
  applicationServerKey })` and POSTs the subscription to a new
  `/api/push/subscribe` endpoint (bearer-authed, stored in a D1 table).
- The cron handler signs the JWT (ES256, `crypto.subtle` — no library needed)
  and POSTs the encrypted payload to each subscription endpoint; prune
  subscriptions on 404/410.
- Service worker: `push` event → `showNotification` (title, due count, deep
  link `/review`); `notificationclick` → `clients.openWindow`.

## Notes

- Android PWA install is required for reliable delivery; iOS needs the PWA
  added to the home screen (16.4+).
- Keep payloads tiny (count + URL); everything else renders from local Dexie.
- Free tier: one cron trigger and a handful of pushes/day is well within limits.
