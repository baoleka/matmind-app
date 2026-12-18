/**
 * Today's Off the mat card (SPEC §7 Today, "Off the mat"): what it says and
 * which session its buttons act on, from `todayOffmat` — pure, and light:
 * no timer, no charts, no research texts, so Today's chunk stays small
 * (tests/offmat-today-card.test.tsx walks its imports).
 *
 * States, first that applies: sessions planned today ("Today: 4×4 run #1 ·
 * 35 min", where it lands); done today ("Done today: …", then the next);
 * a competition's day or its eve (review of section 6: what today is about,
 * never a line under "Club today"); the week complete; a club day (every
 * session of the day; on the eve of the big sparring, no off-mat work); the
 * eve of the big sparring (rest); else nothing off the mat today, and what
 * comes next. Another competition phase, or a lighter week, adds a line.
 */
import type { PlannedSession, TodayOffmat } from '../../../shared/offmatWeek';
import { clockLabel, slotLabel, weekdayName } from './offmatFormat';
import { COMP_TYPE_LABEL, SESSION_NAME } from './offmatNames';

export const OFFMAT_TODAY_COPY = {
  title: 'Off the mat',
  planned: (name: string, minutes: number) => `Today: ${name} · ${minutes} min`,
  plannedMany: (names: string) => `Today: ${names}`,
  doneToday: (names: string) => `Done today: ${names}`,
  complete: 'Week complete',
  completeDetail: 'All the planned off-mat work is done. Anything more is a bonus.',
  rest: 'Rest today: big sparring tomorrow',
  club: (slots: string) => `Club today, ${slots}`,
  clubEve: 'No off-mat work: big sparring tomorrow.',
  free: 'Nothing off the mat today',
  next: (name: string, day: string) => `Next: ${name} on ${day}.`,
  runFrom: (clock: string) => `From ${clock}: 6 h after your club session.`,
  afterClub: 'After your club session.',
  offMatDay: 'A day off the mat.',
  and: (a: string, b: string) => `${a} and ${b}`,
  compDay: (name: string) => `${name}: today. Follow your routine.`,
  compEve: (name: string) => `${name} tomorrow: rest today.`,
  compToday: (name: string) => `${name} today`,
  compTodayDetail: 'Follow your D-Day routine.',
  compTomorrow: (name: string) => `${name} tomorrow`,
  compTomorrowDetail: 'Rest today.',
  compTaper: (name: string, days: number) => `${name} · D-${days}: taper, no 4×4.`,
  compBuild: (name: string, days: number) => `${name} · D-${days}: last 4×4 at D-8.`,
  compPrep: (name: string, days: number) => `${name} · D-${days}.`,
  compRecovery: (name: string) => `${name}: recovery week, lighter.`,
  lighter: 'Lighter week: about 70% of the usual dose.',
  startTimer: 'Start timer',
  markDone: 'Mark done',
  /** Two sessions planned today: the button says which it ticks (review s6). */
  markDoneOf: (name: string) => `Mark ${name} done`,
  /** A moment after a tap, so a double tap never ticks the next session. */
  held: 'Ticked',
  addLog: 'Add your log',
  ticked: (name: string) => `${name} ticked.`,
  /** On that notice: to the session's log. */
  logIt: 'Log it',
} as const;

export type OffmatTodayState =
  | 'planned'
  | 'done'
  | 'competition'
  | 'complete'
  | 'rest'
  | 'club'
  | 'free';

export interface OffmatTodayModel {
  state: OffmatTodayState;
  headline: string;
  detail: string | null;
  /** A competition governing today, or the lighter week. */
  context: string | null;
  /** The session "Start timer" and "Mark done" (planned) or "Add your log" (done) act on. */
  session: PlannedSession | null;
}

const COPY = OFFMAT_TODAY_COPY;

/** "a", "a and b", "a, b and c". */
function listed(all: readonly string[]): string {
  if (all.length <= 1) return all[0] ?? '';
  return COPY.and(all.slice(0, -1).join(', '), all[all.length - 1] ?? '');
}

function names(sessions: readonly PlannedSession[]): string {
  return listed(sessions.map((s) => SESSION_NAME[s.session.id]));
}

function nextLine(t: TodayOffmat): string | null {
  return t.next === null
    ? null
    : COPY.next(SESSION_NAME[t.next.session.id], weekdayName(t.next.day));
}

function compName(c: NonNullable<TodayOffmat['competition']>): string {
  return c.comp.name ?? COMP_TYPE_LABEL[c.comp.type];
}

function contextLine(t: TodayOffmat): string | null {
  const c = t.competition;
  if (c !== null) {
    const name = compName(c);
    if (c.phase === 'day') return COPY.compDay(name);
    if (c.phase === 'eve') return COPY.compEve(name);
    if (c.phase === 'taper') return COPY.compTaper(name, c.daysToComp);
    if (c.phase === 'build') return COPY.compBuild(name, c.daysToComp);
    if (c.phase === 'prep') return COPY.compPrep(name, c.daysToComp);
    if (c.phase === 'recovery') return COPY.compRecovery(name);
  }
  return t.deload ? COPY.lighter : null;
}

export function offmatTodayModel(t: TodayOffmat): OffmatTodayModel {
  const context = contextLine(t);
  const first = t.planned[0];
  if (first !== undefined) {
    const detail =
      t.runFrom !== null
        ? COPY.runFrom(clockLabel(t.runFrom))
        : first.sameDayAsClub
          ? COPY.afterClub
          : COPY.offMatDay;
    return {
      state: 'planned',
      headline:
        t.planned.length === 1
          ? COPY.planned(SESSION_NAME[first.session.id], first.minutes)
          : COPY.plannedMany(names(t.planned)),
      detail,
      context,
      session: first,
    };
  }
  const done = t.doneToday[0];
  if (done !== undefined) {
    return {
      state: 'done',
      headline: COPY.doneToday(names(t.doneToday)),
      detail: t.weekComplete ? COPY.completeDetail : nextLine(t),
      context,
      session: done,
    };
  }
  const c = t.competition;
  if (c !== null && (c.phase === 'day' || c.phase === 'eve')) {
    const day = c.phase === 'day';
    return {
      state: 'competition',
      headline: day ? COPY.compToday(compName(c)) : COPY.compTomorrow(compName(c)),
      detail: day ? COPY.compTodayDetail : COPY.compTomorrowDetail,
      context: t.deload ? COPY.lighter : null,
      session: null,
    };
  }
  if (t.weekComplete) {
    return {
      state: 'complete',
      headline: COPY.complete,
      detail: COPY.completeDetail,
      context,
      session: null,
    };
  }
  if (t.club.length > 0) {
    const slots = [...t.club].sort((a, b) => a.start.localeCompare(b.start)).map(slotLabel);
    return {
      state: 'club',
      headline: COPY.club(listed(slots)),
      detail: t.eveOfSparring ? COPY.clubEve : nextLine(t),
      context,
      session: null,
    };
  }
  if (t.eveOfSparring) {
    return { state: 'rest', headline: COPY.rest, detail: nextLine(t), context, session: null };
  }
  return { state: 'free', headline: COPY.free, detail: nextLine(t), context, session: null };
}
