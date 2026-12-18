/**
 * Off the mat — how dates, times and numbers read (SPEC §7). The copy is
 * English, so weekday names and numbers are English too (a French device
 * would otherwise put "samedi" inside an English sentence): en-GB, day first,
 * 24-hour clock. Day keys are formatted at UTC midnight, so no zone or DST
 * ever moves a day.
 */
import { addDays, keyUtcMs } from '../../../shared/day';
import { minutesOf, type ClubSlot } from '../../../shared/offmatWeek';
import { COPY_LOCALE } from '../../../shared/when';

const utc = (dayKey: string): Date => new Date(keyUtcMs(dayKey));
const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(COPY_LOCALE, { timeZone: 'UTC', ...options });

const WEEKDAY_LONG = format({ weekday: 'long' });
const WEEKDAY_SHORT = format({ weekday: 'short' });
const DAY_NUMBER = format({ day: 'numeric' });
const DAY_MONTH = format({ day: 'numeric', month: 'short' });
const DATE_LONG = format({ weekday: 'long', day: 'numeric', month: 'long' });

/** A Monday that names the weekdays (2024-01-01 was one). */
const NAMING_MONDAY = '2024-01-01';

/** "Monday" … "Sunday" for 0 = Monday … 6 = Sunday. */
export function weekdayName(day: number): string {
  return WEEKDAY_LONG.format(utc(addDays(NAMING_MONDAY, day)));
}

/** "Mon" … "Sun". */
export function weekdayShort(day: number): string {
  return WEEKDAY_SHORT.format(utc(addDays(NAMING_MONDAY, day)));
}

/** "Tue 27". */
export function dayLabel(dayKey: string): string {
  const d = utc(dayKey);
  return `${WEEKDAY_SHORT.format(d)} ${DAY_NUMBER.format(d)}`;
}

/** "27". */
export function dayNumber(dayKey: string): string {
  return DAY_NUMBER.format(utc(dayKey));
}

/** "Saturday 21 November". */
export function dateLong(dayKey: string): string {
  return DATE_LONG.format(utc(dayKey));
}

/** "26 Oct – 1 Nov", or "2 – 8 Nov" within one month. */
export function weekRange(monday: string): string {
  const sunday = addDays(monday, 6);
  return monday.slice(0, 7) === sunday.slice(0, 7)
    ? `${dayNumber(monday)} – ${DAY_MONTH.format(utc(sunday))}`
    : `${DAY_MONTH.format(utc(monday))} – ${DAY_MONTH.format(utc(sunday))}`;
}

/** Minutes since midnight as "15:00" (wrapping past midnight). */
export function clockLabel(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** "19:00–21:00". */
export function slotLabel(slot: Pick<ClubSlot, 'start' | 'end'>): string {
  return `${clockLabel(minutesOf(slot.start))}–${clockLabel(minutesOf(slot.end))}`;
}

/** "45 min", "2 h", "1 h 30". */
export function durationLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')}`;
}

const NUMBER_FORMATS = new Map<number, Intl.NumberFormat>();

/** A number with at most `decimals` decimals ("1,080", "81.5"); "—" when unknown. */
export function formatNumber(value: number | null | undefined, decimals = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  let fmt = NUMBER_FORMATS.get(decimals);
  if (fmt === undefined) {
    fmt = new Intl.NumberFormat(COPY_LOCALE, { maximumFractionDigits: decimals });
    NUMBER_FORMATS.set(decimals, fmt);
  }
  return fmt.format(value);
}

/** A signed kilogram difference with one decimal: "+0.4 kg", "−1.2 kg". */
export function signedKg(value: number): string {
  const text = new Intl.NumberFormat(COPY_LOCALE, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(Math.abs(value));
  return `${value < 0 ? '−' : '+'}${text} kg`;
}
