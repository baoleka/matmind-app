/**
 * The belt (SPEC §7 "Off the mat"): your belt, whose rank bar carries four
 * stripes — 4×4 #1, 4×4 #2, HIIT, the circuits — taped white as the week's
 * sessions get done. CSS only: `data-belt` sets its colours (tokens.css); a
 * stripe fills by transition when its state changes (never on mount, nothing
 * under reduced motion). Shared by the Week view and Today's card.
 */
import { DEFAULT_BELT, type ProfileBelt } from '../../../shared/offmatEntry';
import type { TapeState } from '../../../shared/offmatWeek';
import { BELT_COPY } from './offmatNames';
import './belt.css';

export interface BeltProps {
  /** Whose it is: the belt picked, or null until one is (drawn as the default one, unnamed). */
  belt: ProfileBelt | null;
  tapes: readonly [TapeState, TapeState, TapeState, TapeState];
  /** Today's card: a slimmer belt. */
  compact?: boolean;
}

export function Belt({ belt, tapes, compact = false }: BeltProps) {
  const taped = tapes.filter((tape) => tape === 'done').length;
  return (
    <div
      className={compact ? 'om-belt om-belt--compact' : 'om-belt'}
      data-belt={belt ?? DEFAULT_BELT}
      role="img"
      aria-label={BELT_COPY.label(belt, taped)}
    >
      <span className="om-belt__body" aria-hidden="true">
        {!compact && <span className="om-belt__emb">{BELT_COPY.embroidery}</span>}
      </span>
      <span className="om-belt__bar" aria-hidden="true">
        {tapes.map((tape, i) => (
          // A fixed four: the index IS the stripe's identity.
          <span key={i} className={`om-tape om-tape--${tape}`} />
        ))}
      </span>
      <span className="om-belt__tip" aria-hidden="true" />
    </div>
  );
}
