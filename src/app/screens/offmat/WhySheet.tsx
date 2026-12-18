/**
 * "Why this exercise" (SPEC §7 "Off the mat"): the research behind one of
 * the three off-mat exercises — its goal, dose, when to do it, how to
 * progress, the level of evidence and its source. A modal sheet; the
 * platform Back closes it.
 */
import { Badge } from '../../ui/kit/Badge';
import { Sheet } from '../../ui/kit/Sheet';
import type { ExerciseCode } from '../../../shared/offmatWeek';
import { OFFMAT_WHY_COPY as COPY } from './offmatCopy';
import { EVIDENCE_LABEL, EXERCISE_RESEARCH } from './researchCopy';

export interface WhySheetProps {
  /** The exercise shown; null = closed. */
  code: ExerciseCode | null;
  onClose: () => void;
}

/** The sheet's content, hook-free (markup tests render it directly). */
export function WhyBody({ code }: { code: ExerciseCode }) {
  const e = EXERCISE_RESEARCH[code];
  return (
    <div className="om-why">
      <p className="om-why__rank">{COPY.rank(e.rank)}</p>
      <p className="om-why__goal">{e.goal}</p>
      <dl className="om-why__facts">
        <div>
          <dt>{COPY.dose}</dt>
          <dd>{e.dose}</dd>
        </div>
        <div>
          <dt>{COPY.when}</dt>
          <dd>{e.when}</dd>
        </div>
        <div>
          <dt>{COPY.progression}</dt>
          <dd>{e.progression}</dd>
        </div>
        <div>
          <dt>{COPY.evidence}</dt>
          <dd>
            <Badge variant={e.evidence === 'scientific' ? 'positive' : 'neutral'}>
              {EVIDENCE_LABEL[e.evidence]}
            </Badge>{' '}
            {e.proof}
          </dd>
        </div>
        <div>
          <dt>{COPY.source}</dt>
          <dd>
            {e.sources.map((source, i) => (
              <span key={source.url}>
                {i > 0 ? ' · ' : ''}
                <a href={source.url} target="_blank" rel="noopener noreferrer">
                  {source.label}
                </a>
              </span>
            ))}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function WhySheet({ code, onClose }: WhySheetProps) {
  return (
    <Sheet
      open={code !== null}
      onClose={onClose}
      title={code === null ? undefined : EXERCISE_RESEARCH[code].name}
      historyKey="offmat-why"
    >
      {code !== null && <WhyBody code={code} />}
    </Sheet>
  );
}
