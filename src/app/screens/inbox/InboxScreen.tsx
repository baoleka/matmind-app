/**
 * The Inbox (SPEC §7): `/inbox` is the list of notes to file (InboxList),
 * `/inbox?item=<id>` one of them (InboxItem). Filing one is checking what the
 * AI proposes, entry by entry, and applying it: new positions, new cards, new
 * lines on the cards you have, in one transaction. Nothing is written before.
 */
import { Inbox } from '../../ui/icons';
import { useCallback } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { useInboxItem } from '../../db/repo';
import { Button } from '../../ui/kit/Button';
import { EmptyState } from '../../ui/kit/EmptyState';
import { Screen } from '../../ui/kit/Screen';
import { Spinner } from '../../ui/kit/Spinner';
import { pageAddress, useOncePerVisit } from '../library/useLibraryNav';
import { INBOX_COPY } from './inboxCopy';
import { InboxItem } from './InboxItem';
import { InboxList } from './InboxList';
import './inbox.css';

/** Marks a note the list opened: leaving it goes back to that very list. */
const FROM_LIST = { inboxList: true } as const;

function openedFromList(state: unknown): boolean {
  return typeof state === 'object' && state !== null && 'inboxList' in state;
}

/**
 * Back to the list: through history when the list opened the note (it returns
 * with its scroll), else the list takes the note's place, so that Back from it
 * never opens a note that is filed. Once per visit: a double tap would leave
 * the Inbox. Only from the note: an Apply that lands once you have gone
 * elsewhere takes you nowhere.
 */
function useBackToList(): () => void {
  const navigate = useNavigate();
  const { pathname, search, state } = useLocation();
  const fromList = openedFromList(state);
  const take = useOncePerVisit();
  return useCallback(() => {
    const at = pageAddress();
    if ((at !== '' && at !== pathname + search) || !take()) return;
    if (fromList) void navigate(-1);
    else void navigate('/inbox', { replace: true });
  }, [take, fromList, navigate, pathname, search]);
}

function NotePage({ id }: { id: string }) {
  const item = useInboxItem(id);
  const back = useBackToList();
  if (item !== undefined && item !== null) {
    return <InboxItem key={item.id} item={item} onBack={back} />;
  }
  return (
    <Screen title={INBOX_COPY.itemTitle} back={{ onBack: back, label: INBOX_COPY.back }}>
      {item === undefined ? (
        <Spinner />
      ) : (
        <EmptyState
          icon={Inbox}
          title={INBOX_COPY.missingTitle}
          body={INBOX_COPY.missing}
          action={<Button onClick={back}>{INBOX_COPY.back}</Button>}
        />
      )}
    </Screen>
  );
}

export default function InboxScreen() {
  const [searchParams, setSearchParams] = useSearchParams();
  const id = searchParams.get('item');
  return id === null ? (
    <InboxList onOpen={(next) => setSearchParams({ item: next }, { state: FROM_LIST })} />
  ) : (
    <NotePage id={id} />
  );
}
