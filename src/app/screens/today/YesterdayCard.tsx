/**
 * Yesterday's captures (SPEC §7 Today), mornings only: what you wrote down
 * last night, while it is fresh, each the way to the note or to the card it
 * became. The way to the Inbox has its own card on this screen, so its button
 * stands here only when there is nothing to review.
 */
import { techniquePath } from '../../nav';
import { Button } from '../../ui/kit/Button';
import { ListRow } from '../../ui/kit/ListRow';
import { TitledCard } from '../../ui/kit/TitledCard';
import { TODAY_COPY as COPY, type YesterdayCapture, type YesterdaysCaptures } from './todayLogic';

/** At most this many captures are listed; the title carries the full count. */
const MAX_ITEMS = 3;

/** Where a capture opens: the note itself (filed or not), or the technique. */
function captureHref({ kind, id }: YesterdayCapture): string {
  return kind === 'inbox' ? `/inbox?item=${encodeURIComponent(id)}` : techniquePath(id);
}

export interface YesterdayCardProps {
  yesterday: YesterdaysCaptures;
  onNavigate: (to: string) => void;
}

export function YesterdayCard({ yesterday, onNavigate }: YesterdayCardProps) {
  const { reviewHref, inboxHref } = yesterday;
  // The cards made last night first; else the notes that wait.
  const next =
    reviewHref !== null
      ? { to: reviewHref, label: COPY.reviewThem }
      : inboxHref !== null
        ? { to: inboxHref, label: COPY.openInbox }
        : null;
  return (
    <TitledCard title={COPY.yesterdayTitle(yesterday.count)}>
      <div className="k-titled__rows k-list--wrap">
        {yesterday.items.slice(0, MAX_ITEMS).map((item) => (
          <ListRow
            key={`${item.kind}:${item.id}`}
            primary={item.title}
            onClick={() => onNavigate(captureHref(item))}
          />
        ))}
      </div>
      {next !== null && (
        <div>
          <Button variant="secondary" onClick={() => onNavigate(next.to)}>
            {next.label}
          </Button>
        </div>
      )}
    </TitledCard>
  );
}
