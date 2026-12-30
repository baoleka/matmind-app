/**
 * Off the mat — the Week view (SPEC §7 "Off the mat"): the week's navigation,
 * then the session that comes next, open and ready to start. Under it the
 * belt and its essentials (each tile goes to its card), what this week's
 * context asks (a competition's phases, a heavy load), the 7-day strip, the
 * other sessions with the lighter-week switch, then the weigh-in, the club
 * sessions and the notes. Everything is computed by shared/offmatWeek.ts from
 * the folded rows; this file only words and lays it out.
 */
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { addDays, daysBetween, isoWeekOf, weekKey } from '../../../shared/day';
import type { ProfileBelt } from '../../../shared/offmatEntry';
import {
  beltTapes,
  essentials,
  lastForce,
  LOAD_ALERT_RATIO,
  loadAlert,
  nextSession,
  optionalSessions,
  weekCompetitions,
  weekContext,
  weekLoad,
  weeksSinceLight,
  weekStrip,
  type Competition,
  type Essential,
  type ExerciseCode,
  type OffmatData,
  type Phase,
  type PlannedSession,
  type StripDay,
  type WeekContext,
} from '../../../shared/offmatWeek';
import { setOffmatEntries } from '../../db/offmat';
import { haptic } from '../../pwa/haptics';
import { Check, ChevronLeft, ChevronRight, Icon } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { Callout } from '../../ui/kit/Callout';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { SwitchRow } from '../../ui/kit/SwitchRow';
import { Belt } from './Belt';
import { listWords, OFFMAT_WEEK_COPY as COPY } from './offmatCopy';
import {
  dateLong,
  dayNumber,
  formatNumber,
  weekdayName,
  weekdayShort,
  weekRange,
} from './offmatFormat';
import { cardKey, setCardOpen, type OpenCards } from './offmatPrefs';
import { revealById } from './offmatReveal';
import {
  COMP_TYPE_LABEL,
  GI_LOW_RESIDUE,
  KIND_TAG,
  PHASE_COPY,
  SESSION_NAME,
} from './researchCopy';
import { SessionCard } from './SessionCard';
import { SessionLog } from './SessionLog';
import { WeekCards, WEIGH_IN_ID } from './WeekCards';
import { useOptimisticValue } from './useOptimisticValue';

export interface WeekViewProps {
  data: OffmatData;
  monday: string;
  todayKey: string;
  openCards: OpenCards;
  onWeek: (monday: string) => void;
  onWhy: (code: ExerciseCode) => void;
  onStartTimer: (session: PlannedSession) => void;
  /** "See your margins by federation": Compete, on its weight classes. */
  onMargins: () => void;
}

// ─── Navigation ──────────────────────────────────────────────────────────────

/**
 * The week's navigation. It lives outside the week-keyed body, so the arrows
 * keep their focus from week to week; "Back to this week" goes away when
 * pressed, so it hands focus to the week's title; the label is a polite live
 * region, so the new week is announced (review of section 3).
 */
function WeekNav({
  monday,
  isCurrent,
  currentMonday,
  onWeek,
}: {
  monday: string;
  isCurrent: boolean;
  currentMonday: string;
  onWeek: (monday: string) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  /** "Back to this week" was pressed: focus the title once it names this week. */
  const focusTitle = useRef(false);
  useLayoutEffect(() => {
    if (!focusTitle.current) return;
    focusTitle.current = false;
    title.current?.focus();
  }, [monday]);
  return (
    <div className="om-weeknav">
      <button
        type="button"
        className="k-iconbtn"
        aria-label={COPY.previousWeek}
        onClick={() => {
          haptic('tick');
          onWeek(addDays(monday, -7));
        }}
      >
        <Icon icon={ChevronLeft} size={24} />
      </button>
      <div className="om-weeknav__mid">
        <div className="om-weeknav__label" aria-live="polite" aria-atomic="true">
          <h2 className="om-weeknav__title" ref={title} tabIndex={-1}>
            {COPY.weekTitle(isoWeekOf(monday).week)}
          </h2>
          <p className="om-weeknav__dates k-num">
            {weekRange(monday)}
            {isCurrent ? ` · ${COPY.thisWeek}` : ''}
          </p>
        </div>
        {!isCurrent && (
          <Button
            variant="ghost"
            onClick={() => {
              focusTitle.current = true;
              onWeek(currentMonday);
            }}
          >
            {COPY.backToThisWeek}
          </Button>
        )}
      </div>
      <button
        type="button"
        className="k-iconbtn"
        aria-label={COPY.nextWeek}
        onClick={() => {
          haptic('tick');
          onWeek(addDays(monday, 7));
        }}
      >
        <Icon icon={ChevronRight} size={24} />
      </button>
    </div>
  );
}

// ─── Hero and essentials ─────────────────────────────────────────────────────

function shortName(e: Essential): string {
  if (e.id === 'run') return e.total - e.doneCount > 1 ? COPY.shortBothRuns : COPY.shortOneRun;
  if (e.id === 'hiit') return COPY.shortHiit;
  if (e.id === 'force') {
    return e.total - e.doneCount > 1 ? COPY.shortBothCircuits : COPY.shortOneCircuit;
  }
  return e.id === 'weighIn' ? COPY.shortWeighIn : COPY.shortMeasures;
}

function essentialText(e: Essential): { label: string; value: string } {
  switch (e.id) {
    case 'run':
      return {
        label: COPY.essentialRun,
        value: COPY.essentialRunValue(e.doneCount, e.total, e.light),
      };
    case 'hiit':
      return { label: COPY.essentialHiit, value: COPY.essentialHiitValue(e.blocks) };
    case 'force':
      return {
        label: COPY.essentialForce,
        value: COPY.essentialForceValue(e.doneCount, e.total, e.tours),
      };
    case 'weighIn':
      return { label: COPY.essentialWeighIn, value: COPY.essentialWeighInValue };
    case 'measures':
      return { label: COPY.essentialMeasures, value: COPY.essentialMeasuresValue };
  }
}

function Hero({
  ctx,
  belt,
  items,
  current,
}: {
  ctx: WeekContext;
  belt: ProfileBelt | null;
  items: Essential[];
  current: boolean;
}) {
  const left = items.filter((e) => !e.done);
  const doneCount = items.length - left.length;
  const title =
    left.length === 0
      ? COPY.heroComplete
      : doneCount === 0
        ? COPY.heroToTick(left.length)
        : COPY.heroLeft(left.length);
  const sub =
    left.length === 0
      ? COPY.heroCompleteSub
      : doneCount === 0
        ? COPY.heroStartSub
        : COPY.heroLeftSub(listWords(left.map(shortName)));
  const load = weekLoad(ctx);
  const planned = ctx.sessions.filter((s) => s.status !== 'off' || s.done);
  return (
    <section className="om-hero" aria-labelledby="om-hero-title">
      <p className="om-eyebrow">{COPY.eyebrow(current)}</p>
      <p className="om-hero__title" id="om-hero-title">
        {title}
      </p>
      <p className="om-hero__sub">{sub}</p>
      <Belt key={ctx.monday} belt={belt} tapes={beltTapes(ctx)} />
      <p className="om-hero__stats k-num">
        <span>
          {COPY.statSessions}{' '}
          <strong>
            {ctx.sessions.filter((s) => s.done).length}/{planned.length}
          </strong>
        </span>
        <span>
          {COPY.statLoad} <strong>{formatNumber(load.total)}</strong> {COPY.loadUnit}
        </span>
        <span>
          {COPY.statClub} <strong>{load.clubRated}/4</strong>
        </span>
      </p>
    </section>
  );
}

function Essentials({
  ctx,
  items,
  current,
  onGo,
}: {
  ctx: WeekContext;
  items: Essential[];
  current: boolean;
  /** A tile was tapped: to its card. */
  onGo: (item: Essential) => void;
}) {
  const optional = optionalSessions(ctx);
  return (
    <section className="om-ess" aria-label={COPY.essentialsLabel(current)}>
      <ul className="om-ess__grid">
        {items.map((e) => {
          const text = essentialText(e);
          return (
            <li key={e.id} className="om-ess__cell">
              <button
                type="button"
                className={e.done ? 'om-ess__item is-done' : 'om-ess__item'}
                onClick={() => {
                  haptic('tick');
                  onGo(e);
                }}
              >
                <span className="om-ess__tick" aria-hidden="true">
                  {e.done && <Icon icon={Check} size={16} />}
                </span>
                <span className="om-ess__text">
                  <span className="om-ess__label">{text.label}</span>{' '}
                  <span className="om-ess__value k-num">{text.value}</span>{' '}
                </span>
                <span className="k-visually-hidden">{e.done ? COPY.done : COPY.toDo}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {optional.length > 0 && (
        <p className="om-ess__optional">
          {COPY.optional(
            listWords(optional.map((s) => `${SESSION_NAME[s.session.id]}${s.done ? ' ✓' : ''}`)),
            current,
          )}
        </p>
      )}
    </section>
  );
}

// ─── The strip ───────────────────────────────────────────────────────────────

function stripSentence(day: StripDay): string {
  const parts: string[] = [
    ...day.club.map((c) => COPY.stripClub(c.start)),
    ...day.tags.map((t) => {
      const name = KIND_TAG[t.kind];
      return t.state === 'done'
        ? COPY.stripDone(name)
        : t.state === 'optional'
          ? COPY.stripOptional(name)
          : COPY.stripPlanned(name);
    }),
    ...(day.competition ? [COPY.stripCompDay] : []),
  ];
  return COPY.stripDay(`${weekdayName(day.day)} ${dayNumber(day.dayKey)}`, parts.join(', '));
}

function Strip({ data, ctx, todayKey }: { data: OffmatData; ctx: WeekContext; todayKey: string }) {
  const days = weekStrip(data, ctx);
  return (
    <section className="om-strip-wrap" aria-labelledby="om-strip-title">
      <SectionLabel as="h2" id="om-strip-title">
        {COPY.stripLabel(weekKey(todayKey) === ctx.monday)}
      </SectionLabel>
      <ol className="om-strip">
        {days.map((day) => (
          <li
            key={day.dayKey}
            className={day.dayKey === todayKey ? 'om-day is-today' : 'om-day'}
            aria-current={day.dayKey === todayKey ? 'date' : undefined}
          >
            <span className="k-visually-hidden">{stripSentence(day)}</span>
            <span className="om-day__letter" aria-hidden="true">
              {weekdayShort(day.day).charAt(0)}
            </span>
            <span className="om-day__num k-num" aria-hidden="true">
              {dayNumber(day.dayKey)}
            </span>
            <span className="om-day__marks" aria-hidden="true">
              {day.club.map((c) => (
                <span key={c.id} className="om-mark-club k-num">
                  {c.start}
                </span>
              ))}
              {day.tags.map((t) => (
                <span key={`${t.kind}-${t.state}`} className={`om-mark om-mark--${t.state}`}>
                  {KIND_TAG[t.kind]}
                </span>
              ))}
              {day.competition && <span className="om-mark om-mark--comp">{COPY.stripComp}</span>}
            </span>
          </li>
        ))}
      </ol>
      <p className="om-caption">{COPY.stripCaption}</p>
    </section>
  );
}

// ─── Context ─────────────────────────────────────────────────────────────────

function Note({ tone, children }: { tone: 'info' | 'warning'; children: ReactNode }) {
  return (
    <Callout tone={tone} className="om-note">
      {children}
    </Callout>
  );
}

/**
 * One competition's note: its countdown, then a paragraph per phase it
 * governs this week (none when another competition governs its days). For
 * an IBJJF gi event whose D-2 or D-1 falls in this week, the low-residue
 * diet rides its first taper or eve paragraph, else stands on its own —
 * whoever governs those days (review 4).
 */
function CompetitionNote({
  comp,
  governed: phases,
  monday,
  todayKey,
}: {
  comp: Competition;
  /** The phases it governs this week, in day order. */
  governed: Phase[];
  monday: string;
  todayKey: string;
}) {
  const ref = weekKey(todayKey) === monday ? todayKey : monday;
  const date = comp.date ?? ref;
  const days = daysBetween(ref, date);
  const name = comp.name ?? COMP_TYPE_LABEL[comp.type];
  const head =
    days > 0
      ? COPY.compAhead(name, days, dateLong(date))
      : days === 0
        ? COPY.compToday(name)
        : COPY.compBehind(name, -days);
  const sunday = addDays(monday, 6);
  const dietInWeek =
    comp.type === 'ibjjf-gi' &&
    comp.date !== null &&
    [addDays(comp.date, -2), addDays(comp.date, -1)].some((d) => d >= monday && d <= sunday);
  const dietPhase = dietInWeek ? phases.find((p) => p === 'taper' || p === 'eve') : undefined;
  // Governing no day here, its D-2, D-1 or D-Day is still in the week: imminent.
  const urgent =
    phases.length === 0 || phases.some((p) => p === 'taper' || p === 'eve' || p === 'day');
  return (
    <Note tone={urgent ? 'warning' : 'info'}>
      <p className="om-note__head">{head}</p>
      {phases.map((p) =>
        p === 'normal' ? null : (
          <p key={p}>
            <strong>{PHASE_COPY[p].title}.</strong> {PHASE_COPY[p].body}
            {p === dietPhase ? ` ${GI_LOW_RESIDUE}` : ''}
          </p>
        ),
      )}
      {dietInWeek && dietPhase === undefined && <p>{GI_LOW_RESIDUE}</p>}
    </Note>
  );
}

/** The lighter week: how long since the last one once it is time, and its switch. */
function LighterWeek({ data, ctx }: { data: OffmatData; ctx: WeekContext }) {
  const on = useOptimisticValue(ctx.log.deload);
  const sinceLight = ctx.log.deload ? 0 : weeksSinceLight(data, ctx.monday);
  return (
    <div className="om-lighter">
      {sinceLight >= 4 && (
        // The planner's escalation: a reminder from 4 weeks, a warning from 6.
        <Note tone={sinceLight >= 6 ? 'warning' : 'info'}>
          <p>{COPY.noLighterWeek(sinceLight)}</p>
        </Note>
      )}
      <div className="k-card om-switch">
        <SwitchRow
          label={COPY.lighterWeek}
          hint={COPY.lighterWeekHint}
          on={on.value}
          onChange={(next) => {
            on.run(next, () =>
              setOffmatEntries([{ scope: ctx.monday, key: 'deload', value: next ? true : null }]),
            );
          }}
        />
      </div>
    </div>
  );
}

/** What this week asks: its competitions, a load well over the last weeks'. Nothing: not there. */
function Context({
  data,
  ctx,
  todayKey,
}: {
  data: OffmatData;
  ctx: WeekContext;
  todayKey: string;
}) {
  const comps = ctx.phases.length > 0 ? weekCompetitions(data, ctx.monday) : [];
  const alert = loadAlert(data, ctx.monday);
  const heavy = alert !== null && alert.ratio > LOAD_ALERT_RATIO;
  if (comps.length === 0 && !heavy) return null;
  return (
    <section
      className="om-context"
      aria-label={COPY.contextLabel(weekKey(todayKey) === ctx.monday)}
    >
      {comps.map(({ comp, phases }) => (
        <CompetitionNote
          key={comp.scope}
          comp={comp}
          governed={phases}
          monday={ctx.monday}
          todayKey={todayKey}
        />
      ))}
      {heavy && (
        <Note tone="warning">
          <p>{COPY.loadAlert(Math.round((alert.ratio - 1) * 100), formatNumber(alert.average))}</p>
        </Note>
      )}
    </section>
  );
}

// ─── The view ────────────────────────────────────────────────────────────────

/**
 * The session an essential's tile goes to: its first one still to do, else its
 * first; the 4×4 measures go to the run whose log holds them.
 */
export function sessionOf(ctx: WeekContext, id: Essential['id']): PlannedSession | undefined {
  const kind = id === 'measures' ? 'run' : id;
  const own = ctx.ordered.filter((s) => s.session.kind === kind);
  return own.find((s) => (id === 'measures' ? s.done : !s.done && s.status !== 'off')) ?? own[0];
}

export function WeekView({
  data,
  monday,
  todayKey,
  openCards,
  onWeek,
  onWhy,
  onStartTimer,
  onMargins,
}: WeekViewProps) {
  const ctx = weekContext(data, monday);
  const currentMonday = weekKey(todayKey);
  return (
    <div className="om-week">
      <WeekNav
        monday={monday}
        isCurrent={monday === currentMonday}
        currentMonday={currentMonday}
        onWeek={onWeek}
      />
      {/* Keyed by week: a field's local text never carries into another week. */}
      <Fragment key={monday}>
        <WeekBody
          data={data}
          ctx={ctx}
          todayKey={todayKey}
          openCards={openCards}
          onWhy={onWhy}
          onStartTimer={onStartTimer}
          onMargins={onMargins}
        />
      </Fragment>
    </div>
  );
}

/** Everything under the navigation: one week's plan, logs and cards. */
function WeekBody({
  data,
  ctx,
  todayKey,
  openCards,
  onWhy,
  onStartTimer,
  onMargins,
}: {
  data: OffmatData;
  ctx: WeekContext;
  todayKey: string;
  openCards: OpenCards;
  onWhy: (code: ExerciseCode) => void;
  onStartTimer: (session: PlannedSession) => void;
  onMargins: () => void;
}) {
  const monday = ctx.monday;
  const current = weekKey(todayKey) === monday;
  const items = essentials(ctx);
  /**
   * The first card is chosen once per visit (per week shown, per day): a tick
   * keeps it in place, so its log is under the thumb that ticked it, and an
   * untick under "The other sessions" swaps nothing (review 2026-12-17). The
   * next one takes the place on the next visit.
   */
  const [pin, setPin] = useState(() => ({
    monday,
    day: todayKey,
    id: nextSession(ctx, todayKey)?.session.id ?? null,
  }));
  if (pin.monday !== monday || pin.day !== todayKey) {
    setPin({ monday, day: todayKey, id: nextSession(ctx, todayKey)?.session.id ?? null });
  }
  const pinned =
    pin.monday === monday && pin.day === todayKey
      ? pin.id === null
        ? null
        : ctx.ordered.find((s) => s.session.id === pin.id)
      : undefined;
  const lead = pinned === undefined ? nextSession(ctx, todayKey) : pinned;
  const others = ctx.ordered.filter((s) => s !== lead);
  const lastReps = lastForce(data, monday);

  const card = (s: PlannedSession): ReactNode => {
    const key = cardKey(monday, s.session.id);
    const isLead = s === lead;
    return (
      <SessionCard
        key={key}
        session={s}
        ctx={ctx}
        profile={data.profile}
        todayKey={todayKey}
        open={openCards[key] ?? isLead}
        lead={isLead}
        onWhy={onWhy}
        onStartTimer={onStartTimer}
        log={<SessionLog monday={monday} session={s} log={ctx.log} lastReps={lastReps} />}
      />
    );
  };

  const goTo = (item: Essential): void => {
    if (item.id === 'weighIn') {
      revealById(WEIGH_IN_ID);
      return;
    }
    const s = sessionOf(ctx, item.id);
    if (s === undefined) return;
    setCardOpen(cardKey(monday, s.session.id), true);
    revealById(`om-sess-head-${s.session.id}`);
  };

  return (
    <>
      {lead !== null && (
        <section className="om-sessions" aria-labelledby="om-lead-title">
          <SectionLabel as="h2" id="om-lead-title">
            {COPY.leadLabel(lead.done, lead.dayKey === todayKey)}
          </SectionLabel>
          {card(lead)}
        </section>
      )}
      <Hero ctx={ctx} belt={data.profile.belt} items={items} current={current} />
      <Essentials ctx={ctx} items={items} current={current} onGo={goTo} />
      <Context data={data} ctx={ctx} todayKey={todayKey} />
      <Strip data={data} ctx={ctx} todayKey={todayKey} />
      <section className="om-sessions" aria-labelledby="om-sessions-title">
        <SectionLabel as="h2" id="om-sessions-title">
          {lead === null ? COPY.sessionsLabel : COPY.otherSessionsLabel}
        </SectionLabel>
        <div className="om-sessions__list">{others.map(card)}</div>
        <LighterWeek data={data} ctx={ctx} />
      </section>
      <WeekCards ctx={ctx} todayKey={todayKey} onMargins={onMargins} />
    </>
  );
}
