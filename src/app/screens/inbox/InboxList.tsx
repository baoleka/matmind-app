/**
 * The Inbox's list (SPEC §7 Inbox): the notes to file, newest first, each by
 * its own first words; what the AI has already read says "Ready to file",
 * what it is reading now says that.
 * Under them, folded, the notes you discarded, each with its way back.
 */
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { InboxItemRow } from '../../../shared/types';
import { useInboxItems } from '../../db/repo';
import { useSmartBack } from '../../ui/hooks/useSmartBack';
import { CircleCheck, Icon, Inbox } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { Card } from '../../ui/kit/Card';
import { Disclosure } from '../../ui/kit/Disclosure';
import { EmptyState } from '../../ui/kit/EmptyState';
import { ListRow } from '../../ui/kit/ListRow';
import { Screen } from '../../ui/kit/Screen';
import { Spinner } from '../../ui/kit/Spinner';
import { discardedOpenHere, keepDiscardedOpenHere } from './discardedFold';
import { restoreNote } from './inboxActions';
import { INBOX_COPY } from './inboxCopy';
import { noteMeta, previewText } from './inboxLogic';
import { useNoteRead } from './noteReads';

function NoteRow({
  item,
  now,
  onOpen,
  onRestore,
}: {
  item: InboxItemRow;
  now: number;
  onOpen: (id: string) => void;
  onRestore?: (id: string) => void;
}) {
  const reading = useNoteRead(item.id)?.status === 'reading';
  return (
    <ListRow
      primary={<span className="ib-row__text">{previewText(item.raw_text)}</span>}
      secondary={
        <>
          {noteMeta(item, now)}
          {item.status === 'proposed' ? (
            <span className="ib-ready">
              <Icon icon={CircleCheck} size={16} />
              {INBOX_COPY.ready}
            </span>
          ) : (
            reading && ` · ${INBOX_COPY.reading}`
          )}
        </>
      }
      onClick={() => onOpen(item.id)}
      chevron={onRestore === undefined}
      secondaryAction={
        onRestore !== undefined ? (
          <Button
            variant="ghost"
            ariaLabel={INBOX_COPY.restoreNote(previewText(item.raw_text, 60))}
            onClick={() => onRestore(item.id)}
          >
            {INBOX_COPY.restore}
          </Button>
        ) : undefined
      }
    />
  );
}

export function InboxList({ onOpen }: { onOpen: (id: string) => void }) {
  const navigate = useNavigate();
  const back = useSmartBack('/');
  const items = useInboxItems();
  const discarded = useInboxItems('discarded');
  const list = useRef<HTMLDivElement>(null);
  // Ages once per visit: they need no live ticking.
  const [now] = useState(() => Date.now());
  const open = items?.filter((item) => item.status === 'pending' || item.status === 'proposed');

  const restore = (id: string): void => {
    void restoreNote(id).then((done) => {
      // The row it was pressed on is gone: the focus goes where the note went.
      if (done) list.current?.focus({ preventScroll: true });
    });
  };

  return (
    <Screen
      title={INBOX_COPY.title}
      // With nothing to file, the page says it once, in its middle.
      subtitle={
        open === undefined || open.length === 0 ? undefined : INBOX_COPY.toFile(open.length)
      }
      back={{ onBack: back }}
    >
      {open === undefined ? (
        <Spinner />
      ) : (
        <div ref={list} className="ib-list" tabIndex={-1}>
          {open.length === 0 ? (
            <EmptyState
              icon={Inbox}
              title={INBOX_COPY.emptyTitle}
              body={INBOX_COPY.empty}
              action={
                <Button onClick={() => void navigate('/capture')}>{INBOX_COPY.capture}</Button>
              }
            />
          ) : (
            <Card padding="none" className="k-list--virtual k-list--wrap">
              {open.map((item) => (
                <NoteRow key={item.id} item={item} now={now} onOpen={onOpen} />
              ))}
            </Card>
          )}
          {discarded !== undefined && discarded.length > 0 && (
            <Disclosure
              label={INBOX_COPY.discarded}
              meta={discarded.length}
              className="ib-discarded"
              // Back from a note finds it as it was left (review 2026-12-17).
              defaultOpen={discardedOpenHere()}
              onToggle={keepDiscardedOpenHere}
            >
              <p className="ib-quiet">{INBOX_COPY.discardedHint}</p>
              <Card padding="none" className="k-list--virtual k-list--wrap">
                {discarded.map((item) => (
                  <NoteRow
                    key={item.id}
                    item={item}
                    now={now}
                    onOpen={onOpen}
                    onRestore={restore}
                  />
                ))}
              </Card>
            </Disclosure>
          )}
        </div>
      )}
    </Screen>
  );
}
