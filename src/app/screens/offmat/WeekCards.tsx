/**
 * The Week view's cards under the sessions (SPEC §7 "Off the mat"): the
 * weigh-in (fasted and in the afternoon, the swing over the day, the way to
 * the margins by federation), the club sessions' RPE (optional; their load in
 * AU; one scale open at a time, the session to rate first), and the week's
 * notes.
 */
import { useState } from 'react';
import { NOTES_MAX } from '../../../shared/offmatEntry';
import { weekLoad, type ClubSlot, type WeekContext } from '../../../shared/offmatWeek';
import { addDays } from '../../../shared/day';
import { setOffmatEntries } from '../../db/offmat';
import { Badge } from '../../ui/kit/Badge';
import { Disclosure } from '../../ui/kit/Disclosure';
import { TextLink } from '../../ui/kit/TextLink';
import { NotesBox, NumberField, RpeScale } from './OffmatFields';
import { OFFMAT_LOG_COPY as LOG, OFFMAT_WEEK_COPY as COPY } from './offmatCopy';
import {
  dayLabel,
  durationLabel,
  formatNumber,
  signedKg,
  slotLabel,
  weekdayName,
} from './offmatFormat';

/** The weigh-in's title: where its essential's tile goes. */
export const WEIGH_IN_ID = 'om-weigh-title';

function WeighIn({ ctx, onMargins }: { ctx: WeekContext; onMargins: () => void }) {
  const { fasted, afternoon } = ctx.log.weight;
  const count = (fasted !== null ? 1 : 0) + (afternoon !== null ? 1 : 0);
  return (
    <section className="k-card om-card" aria-labelledby={WEIGH_IN_ID}>
      <div className="om-card__head">
        <h2 className="om-card__title" id={WEIGH_IN_ID} tabIndex={-1}>
          {COPY.weighIn}
        </h2>
        <Badge variant={count === 2 ? 'positive' : 'neutral'}>{LOG.weighInCount(count)}</Badge>
      </div>
      <div className="om-pair">
        <NumberField
          id="om-weight-fasted"
          label={COPY.fasted}
          value={fasted}
          unit={LOG.kg}
          decimals={1}
          min={30}
          max={250}
          scope={ctx.monday}
          inputKey="weight.fasted"
        />
        <NumberField
          id="om-weight-afternoon"
          label={COPY.afternoon}
          value={afternoon}
          unit={LOG.kg}
          decimals={1}
          min={30}
          max={250}
          scope={ctx.monday}
          inputKey="weight.afternoon"
        />
      </div>
      <p className="om-derived k-num">
        {COPY.weighInSwing(
          fasted !== null && afternoon !== null ? signedKg(afternoon - fasted) : '—',
        )}
      </p>
      <div>
        <TextLink onClick={onMargins}>{COPY.marginsLink}</TextLink>
      </div>
    </section>
  );
}

/** The club session to rate: the last one up to today without its RPE, else none. */
export function clubToRate(ctx: WeekContext, todayKey: string): ClubSlot | undefined {
  return [...ctx.placement.club]
    .sort((a, b) => b.day - a.day || b.start.localeCompare(a.start))
    .find((c) => ctx.log.rpe[c.id] === undefined && addDays(ctx.monday, c.day) <= todayKey);
}

function ClubSessions({ ctx, todayKey }: { ctx: WeekContext; todayKey: string }) {
  const load = weekLoad(ctx);
  /** The row whose scale is open: a tap's choice, once made (null: none). */
  const [open, setOpen] = useState<string | null>(() => clubToRate(ctx, todayKey)?.id ?? null);
  return (
    <section className="k-card om-card" aria-labelledby="om-club-title">
      <div className="om-card__head">
        <h2 className="om-card__title" id="om-club-title">
          {COPY.clubSessions}
        </h2>
        <Badge variant={load.clubRated === 4 ? 'positive' : 'neutral'}>
          {COPY.clubRated(load.clubRated)}
        </Badge>
      </div>
      <p className="om-card__hint">{COPY.clubHint}</p>
      <ul className="om-club">
        {ctx.placement.club.map((c) => {
          const rpe = ctx.log.rpe[c.id] ?? null;
          const dayKey = addDays(ctx.monday, c.day);
          return (
            <li key={c.id} className="om-club__row">
              <Disclosure
                label={
                  <>
                    {dayLabel(dayKey)}
                    <span className="om-club__slot">
                      {COPY.clubRow(
                        slotLabel(c),
                        durationLabel(c.minutes),
                        c.id === ctx.placement.spar.id,
                      )}
                    </span>
                  </>
                }
                meta={
                  rpe === null ? COPY.clubRate : COPY.clubRated1(rpe, formatNumber(rpe * c.minutes))
                }
                open={open === c.id}
                onToggle={(next) => setOpen(next ? c.id : null)}
              >
                <RpeScale
                  label={COPY.clubRpeLabel(weekdayName(c.day))}
                  value={rpe}
                  write={(v) =>
                    setOffmatEntries([{ scope: ctx.monday, key: `rpe.${c.id}`, value: v }])
                  }
                />
              </Disclosure>
            </li>
          );
        })}
      </ul>
      <p className="om-derived k-num">
        {COPY.weekLoad(formatNumber(load.total), formatNumber(load.club), formatNumber(load.off))}
      </p>
    </section>
  );
}

function Notes({ ctx }: { ctx: WeekContext }) {
  return (
    <section className="k-card om-card" aria-labelledby="om-notes-title">
      <h2 className="om-card__title" id="om-notes-title">
        {COPY.notes}
      </h2>
      <NotesBox
        id="om-notes"
        labelledBy="om-notes-title"
        placeholder={COPY.notesPlaceholder}
        scope={ctx.monday}
        inputKey="notes"
        stored={ctx.log.notes}
        maxLength={NOTES_MAX}
      />
    </section>
  );
}

/** The cards, keyed by week by the caller (a typed draft never moves weeks). */
export function WeekCards({
  ctx,
  todayKey,
  onMargins,
}: {
  ctx: WeekContext;
  todayKey: string;
  onMargins: () => void;
}) {
  return (
    <>
      <WeighIn ctx={ctx} onMargins={onMargins} />
      <ClubSessions ctx={ctx} todayKey={todayKey} />
      <Notes ctx={ctx} />
    </>
  );
}
