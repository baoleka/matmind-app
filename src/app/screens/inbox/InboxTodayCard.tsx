/**
 * Today's way to the Inbox (SPEC §7): the Library's own card, there whenever
 * a note waits to be filed and gone when none does. It used to be reachable
 * from a phone only through Capture, whose keyboard came up on the way. Today
 * stands it among its other ways on (kit LinkCards).
 */
import { useOpenInboxCount } from '../../db/repo';
import { Inbox } from '../../ui/icons';
import { LinkCard } from '../../ui/kit/LinkCard';
import { INBOX_COPY } from './inboxCopy';

export function InboxTodayCard() {
  const waiting = useOpenInboxCount();
  if (waiting === undefined || waiting === 0) return null;
  return (
    <LinkCard to="/inbox" icon={Inbox} title={INBOX_COPY.title} hint={INBOX_COPY.toFile(waiting)} />
  );
}
