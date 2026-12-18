/**
 * TitledCard — a card that says what it is (SPEC §8): its title on its first
 * line, then what it holds. Today's cards, a session's summary: the title
 * stands in the card, not over it, so cards stack without a heading between
 * each two. The region is named by its title.
 *
 * `aside` shares the title's line, outside the heading (the week's belt).
 * Rows inside go in a `.k-titled__rows`: they run to the card's edges.
 */
import { useId, type ReactNode } from 'react';
import { SectionLabel } from './SectionLabel';

export interface TitledCardProps {
  title: ReactNode;
  /** The title's level: an h2 on a page, an h3 under another title. */
  titleAs?: 'h2' | 'h3';
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function TitledCard({ title, titleAs = 'h2', aside, children, className }: TitledCardProps) {
  const id = useId();
  const heading = (
    <SectionLabel as={titleAs} id={id}>
      {title}
    </SectionLabel>
  );
  return (
    <section
      className={['k-card', 'k-titled', className ?? ''].filter(Boolean).join(' ')}
      aria-labelledby={id}
    >
      {aside === undefined ? (
        heading
      ) : (
        <div className="k-titled__head">
          {heading}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}
