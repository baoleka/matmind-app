/**
 * SessionBar — the head of a running session (SPEC §8 "A session"): the way
 * out, how far you are as a line with its stops, and the count in figures. A
 * Review card, a rehearsal and a Rules drill wear the same one. It stays at
 * the top while a long card scrolls, and it holds session mode
 * (`useSessionMode`: the tab bar steps aside on a phone) for as long as it is
 * mounted.
 *
 * `title` is the page's h1, kept for assistive tech: the question under the
 * bar is what the eye needs, not the word "Review". A session that counts no
 * cards (the off-mat timer, whose ring is its progress) leaves `total` out:
 * the bar then shows its title. `note` says in a few words what the session
 * is ("Single Leg X · review ahead"), under its line.
 */
import type { ReactNode } from 'react';
import { useSessionMode } from '../hooks/useSessionMode';
import { X } from '../icons';
import { IconButton } from './IconButton';
import { ProgressTrack } from './ProgressTrack';

export interface SessionBarProps {
  title: string;
  onClose: () => void;
  /** What the cross does, in words ("End the review"). */
  closeLabel: string;
  /** Finished ones; the next is on screen. */
  done?: number;
  /** How many there are; left out, the bar shows its title instead. */
  total?: number;
  /** The line's accessible name ("Cards of this review"). */
  label?: string;
  /** What this session is, in a few words, under its line ("Single Leg X · review ahead"). */
  note?: string;
  /** One more control, after the count (the rehearsal's sound). */
  trailing?: ReactNode;
}

export function SessionBar({
  title,
  onClose,
  closeLabel,
  done = 0,
  total,
  label = '',
  note = '',
  trailing,
}: SessionBarProps) {
  useSessionMode(true);
  // One card is not a line: the count says it all.
  const line =
    total !== undefined && total > 1 ? (
      <ProgressTrack done={done} total={total} label={label} />
    ) : null;
  return (
    <header className="k-session">
      {total !== undefined && <h1 className="k-visually-hidden">{title}</h1>}
      <IconButton icon={X} label={closeLabel} onClick={onClose} className="k-session__close" />
      {total === undefined && <h1 className="k-session__title">{title}</h1>}
      {note === '' ? (
        line
      ) : (
        <div className="k-session__mid">
          {line}
          <p className="k-session__note">{note}</p>
        </div>
      )}
      {total !== undefined && (
        <span className="k-session__count k-num">
          {Math.min(done + 1, total)}
          <span className="k-session__total">/{total}</span>
        </span>
      )}
      {trailing}
    </header>
  );
}
