/**
 * Today's ways to the Rules (SPEC §7 Today, "Rules"): there only when there is
 * something to say — rule questions due (a changed rule's included), or a
 * competition the app teaches within 21 days — never as a permanent entry (the
 * Library holds that). Two link cards at most, among Today's other ways on
 * (kit LinkCards): the competition opens its federation's rulebook, the due
 * questions their drill, on its first question. Links PUSH, so Back returns to Today. Rule answers
 * count in no Today line, badge or week line.
 */
import { rulesDrillPath } from '../../nav';
import { Scale } from '../../ui/icons';
import { LinkCard } from '../../ui/kit/LinkCard';
import { useClockWake } from '../../ui/useWallClock';
import { RULES_ENTRY_COPY as COPY } from './rulesEntryCopy';
import { useRulesToday } from './useRulesToday';

export interface RulesTodayCardProps {
  /** Today's wall clock (one `now` for the whole screen). */
  now: Date;
}

export function RulesTodayCard({ now }: RulesTodayCardProps) {
  const today = useRulesToday(now);
  // Today's clock re-reads when the next rule question comes due, not up to an hour later.
  useClockWake(today?.nextDue ?? null);
  if (today === undefined) return null;
  const { counts, next } = today;
  const changed = counts.updated > 0;
  return (
    <>
      {next !== null && (
        <LinkCard
          wide
          to={`/rules/${next.org}`}
          icon={Scale}
          title={COPY.todayComp(next.name, next.org)}
          hint={COPY.todayCompHint(next.days, next.attire, next.org)}
        />
      )}
      {counts.due > 0 && (
        <LinkCard
          wide={changed}
          to={rulesDrillPath()}
          icon={Scale}
          title={COPY.todayTitle}
          hint={
            changed
              ? `${COPY.todayDue(counts.due)} · ${COPY.todayUpdated(counts.updated)}`
              : COPY.todayDue(counts.due)
          }
        />
      )}
    </>
  );
}
