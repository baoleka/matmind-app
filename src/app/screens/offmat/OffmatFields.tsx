/**
 * Off the mat's inputs (SPEC §7 "Off the mat"): a number field, the RPE
 * scale, a stepper and a notes box — local to the screen, in the kit's style.
 *
 * None of them lets a sync clobber what is being typed, and none loses it:
 * typed values are drafts (db/offmat.ts) — a number field's are held until
 * its blur, Enter or unmount, a week change or the page hiding; the notes'
 * are written once typing rests — and a failed write says so in a toast.
 * Taps answer at once (`useOptimisticValue`), and a stale tap never comes
 * back once the store has moved on (review of section 3).
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { draftOffmatEntry, dropOffmatDraft, flushOffmatDraft, pendingDraft } from '../../db/offmat';
import { haptic } from '../../pwa/haptics';
import { Icon, Minus, Plus } from '../../ui/icons';
import { Field } from '../../ui/kit/Field';
import { OFFMAT_FIELD_COPY as COPY } from './offmatCopy';
import { formatNumber } from './offmatFormat';
import { runOffmatFlush } from './offmatWrite';
import { useOptimisticValue } from './useOptimisticValue';

// ─── Radio groups ────────────────────────────────────────────────────────────

/**
 * An APG radio group's keys, wrapping: the option the arrows (and Home /
 * End) move to among `count` from `at`; null for any other key, and with
 * Alt, Ctrl or Meta, which are the browser's (Back, Forward: review s5).
 * The timer's programmes and Compete's event use it; the RPE scale keeps
 * its own (no wrap, digits, Delete).
 */
export function radioKeyTarget(
  e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean },
  at: number,
  count: number,
): number | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') return (at + 1) % count;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') return (at - 1 + count) % count;
  if (e.key === 'Home') return 0;
  if (e.key === 'End') return count - 1;
  return null;
}

// ─── Number field ────────────────────────────────────────────────────────────

/** "81,5", " 81.5 " → 81.5; "" → null; anything else → NaN. */
export function parseNumberInput(text: string): number | null {
  const t = text.replace(/\s/g, '').replace(',', '.');
  if (t === '') return null;
  return /^\d+(?:\.\d*)?$|^\.\d+$/.test(t) ? Number(t) : Number.NaN;
}

export interface NumberFieldProps {
  id: string;
  label: string;
  /** The input it edits (an `offmat_entries` row), written through a held draft. */
  scope: string;
  inputKey: string;
  /** The stored value. */
  value: number | null;
  min: number;
  max: number;
  /** 0 = whole numbers (rounded), 1 = one decimal. */
  decimals?: 0 | 1;
  unit?: string;
  placeholder?: string;
  hint?: string;
  /** Hide the visible label (a table cell labelled by its headers). */
  labelledBy?: string;
  /**
   * Each keystroke as its rule reads it — the value, or undefined when the
   * text is none (an error, Escape) — for a reading that follows the field
   * as it is typed (Compete's gi weight: review s5).
   */
  onInput?: (value: number | null | undefined) => void;
}

/**
 * A number typed with a comma or a dot. Each valid keystroke is a held draft
 * of its input, written on blur or Enter — or when the field goes away
 * (Back, the log unmounting, the week rolling over: no blur fires there) or
 * the page hides; text its rule refuses drops the draft and, on leaving,
 * shows an error; Escape drops it and shows the stored value again. Focus
 * alone drafts nothing, so a value synced meanwhile is never written back.
 */
export function NumberField({
  id,
  label,
  scope,
  inputKey,
  value,
  min,
  max,
  decimals = 0,
  unit,
  placeholder,
  hint,
  labelledBy,
  onInput,
}: NumberFieldProps) {
  /** The text being typed; null = show the value. */
  const [typing, setTyping] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const waiting = pendingDraft(scope, inputKey);
  const shown =
    waiting !== null && (typeof waiting.value === 'number' || waiting.value === null)
      ? waiting.value
      : value;
  const format = (n: number | null): string =>
    n === null ? '' : formatNumber(n, decimals).replace(/,/g, '');
  const text = typing ?? format(shown);

  // Going away writes what is held: Chromium fires no blur on a removed field.
  useEffect(
    () => () => {
      runOffmatFlush(flushOffmatDraft(scope, inputKey));
    },
    [scope, inputKey],
  );

  /** The typed text as the value its rule takes, or why not. */
  const read = (t: string): { value: number | null } | { error: string } => {
    const parsed = parseNumberInput(t);
    if (parsed !== null && Number.isNaN(parsed)) return { error: COPY.notANumber };
    const rounded =
      parsed === null ? null : decimals === 0 ? Math.round(parsed) : Math.round(parsed * 10) / 10;
    if (rounded !== null && (rounded < min || rounded > max)) {
      return { error: COPY.range(min, max, unit) };
    }
    return { value: rounded };
  };

  const onChange = (t: string): void => {
    setTyping(t);
    const result = read(t);
    if ('value' in result) {
      draftOffmatEntry({ scope, key: inputKey, value: result.value }, { hold: true });
      setError(null);
    } else {
      dropOffmatDraft(scope, inputKey);
    }
    onInput?.('value' in result ? result.value : undefined);
  };

  /** Blur: write the held draft, or say why the text cannot be one. */
  const onBlur = (): void => {
    if (typing === null) {
      // A held draft its failed writes left (its tries spent): this blur tries again.
      if (pendingDraft(scope, inputKey) !== null) {
        runOffmatFlush(flushOffmatDraft(scope, inputKey));
      }
      return;
    }
    const result = read(typing);
    if ('error' in result) {
      setError(result.error);
      dropOffmatDraft(scope, inputKey);
      return;
    }
    setError(null);
    setTyping(null);
    runOffmatFlush(flushOffmatDraft(scope, inputKey));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      // The blur writes it (once: a browser's blur() runs onBlur right here).
      const result = typing === null ? null : read(typing);
      if (result !== null && 'error' in result) setError(result.error);
      else e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      dropOffmatDraft(scope, inputKey);
      setTyping(null);
      setError(null);
      onInput?.(undefined);
    }
  };

  const input = (
    <span className="om-num">
      <input
        id={id}
        className="k-input om-num__input k-num"
        type="text"
        inputMode={decimals === 0 ? 'numeric' : 'decimal'}
        autoComplete="off"
        value={text}
        placeholder={placeholder}
        aria-invalid={error !== null || undefined}
        aria-labelledby={labelledBy}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
      />
      {unit !== undefined && <span className="om-num__unit">{unit}</span>}
    </span>
  );
  if (labelledBy !== undefined) {
    return (
      <span className="om-num-cell">
        {input}
        {error !== null && (
          <span className="om-num__error" role="alert">
            {error}
          </span>
        )}
      </span>
    );
  }
  return (
    <Field label={label} htmlFor={id} hint={hint} error={error ?? undefined} className="om-field">
      {input}
    </Field>
  );
}

// ─── RPE scale ───────────────────────────────────────────────────────────────

export interface RpeScaleProps {
  /** The group's accessible name ("Session RPE", "RPE of your Monday club session"). */
  label: string;
  value: number | null;
  write: (value: number | null) => Promise<unknown>;
}

const RPE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/**
 * RPE 1–10 as a radio group (APG), in two lines of five on a phone (a tenth
 * of the width was 28 px: too small for a thumb): Right / Down pick the next value, Left /
 * Up the previous one (from nothing picked, focus sits on 1), Home / End the
 * ends, a digit picks (0 = 10) — inside the group only, never document-wide,
 * and never with Alt, Ctrl or Meta held (the browser's shortcuts) — Delete
 * clears, and tapping the picked value again clears it.
 */
export function RpeScale({ label, value, write }: RpeScaleProps) {
  const rpe = useOptimisticValue(value);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const hintId = useId();
  const pick = (next: number | null): void => {
    haptic('tick');
    rpe.run(next, () => write(next));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const at = rpe.value ?? 1;
    let next: number | null | undefined;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      next = rpe.value === null ? 2 : Math.min(10, at + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = Math.max(1, at - 1);
    else if (e.key === 'Home') next = 1;
    else if (e.key === 'End') next = 10;
    else if (/^[0-9]$/.test(e.key)) next = e.key === '0' ? 10 : Number(e.key);
    else if (e.key === 'Delete' || e.key === 'Backspace') next = null;
    if (next === undefined) return;
    e.preventDefault();
    if (next !== rpe.value) pick(next);
    buttons.current[(next ?? 1) - 1]?.focus();
  };
  return (
    <div className="om-rpe">
      <div
        role="radiogroup"
        aria-label={label}
        aria-describedby={hintId}
        className="om-rpe__scale"
        onKeyDown={onKeyDown}
      >
        {RPE_VALUES.map((n, i) => (
          <button
            key={n}
            ref={(el) => {
              buttons.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={rpe.value === n}
            tabIndex={(rpe.value ?? 1) === n ? 0 : -1}
            className={rpe.value === n ? 'om-rpe__opt is-on k-num' : 'om-rpe__opt k-num'}
            onClick={() => pick(rpe.value === n ? null : n)}
          >
            {n}
          </button>
        ))}
      </div>
      <p className="om-rpe__caps" id={hintId}>
        <span>{COPY.rpeEasy}</span>
        <span>{COPY.rpeMax}</span>
        <span className="k-visually-hidden">{COPY.rpeHint}</span>
      </p>
    </div>
  );
}

// ─── Stepper ─────────────────────────────────────────────────────────────────

export interface StepperProps {
  label: string;
  /** The stored value; null shows `fallback`, muted, as not logged yet. */
  value: number | null;
  fallback: number;
  min: number;
  max: number;
  write: (value: number) => Promise<unknown>;
  fewer: string;
  more: string;
}

/**
 * − value +. At a bound its button says so (`aria-disabled`) and does
 * nothing, but keeps its focus: a disabled button would drop it to <body>.
 */
export function Stepper({ label, value, fallback, min, max, write, fewer, more }: StepperProps) {
  const step = useOptimisticValue(value);
  const shown = step.value ?? fallback;
  const id = useId();
  const atMin = shown <= min;
  const atMax = shown >= max;
  const go = (delta: number): void => {
    if ((delta < 0 && atMin) || (delta > 0 && atMax)) return;
    haptic('tick');
    const next = Math.min(max, Math.max(min, shown + delta));
    step.run(next, () => write(next));
  };
  return (
    <div className="om-stepper">
      <span className="om-stepper__label" id={id}>
        {label}
      </span>
      <span className="om-stepper__row">
        <button
          type="button"
          className="k-iconbtn"
          aria-label={fewer}
          aria-disabled={atMin || undefined}
          onClick={() => go(-1)}
        >
          <Icon icon={Minus} size={20} />
        </button>
        <output
          className={
            step.value === null ? 'om-stepper__value is-unset k-num' : 'om-stepper__value k-num'
          }
          aria-labelledby={id}
          aria-live="polite"
        >
          {shown}
        </output>
        <button
          type="button"
          className="k-iconbtn"
          aria-label={more}
          aria-disabled={atMax || undefined}
          onClick={() => go(1)}
        >
          <Icon icon={Plus} size={20} />
        </button>
      </span>
    </div>
  );
}

// ─── A line of text ──────────────────────────────────────────────────────────

export interface DraftTextFieldProps {
  id: string;
  label: string;
  placeholder?: string;
  scope: string;
  inputKey: string;
  stored: string | null;
  maxLength: number;
}

/**
 * One line of text written through the drafts, like the notes box: each
 * keystroke a draft written once typing rests, blur at once (a failure says
 * so); its own text while typing, else the draft waiting, else the stored.
 */
export function DraftTextField({
  id,
  label,
  placeholder,
  scope,
  inputKey,
  stored,
  maxLength,
}: DraftTextFieldProps) {
  const [typing, setTyping] = useState<string | null>(null);
  const waiting = pendingDraft(scope, inputKey)?.value;
  const text = typing ?? (typeof waiting === 'string' ? waiting : (stored ?? ''));
  return (
    <Field label={label} htmlFor={id} className="om-field">
      <input
        id={id}
        className="k-input"
        type="text"
        autoComplete="off"
        maxLength={maxLength}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setTyping(e.target.value);
          draftOffmatEntry({ scope, key: inputKey, value: e.target.value });
        }}
        onBlur={() => {
          runOffmatFlush(flushOffmatDraft(scope, inputKey));
          setTyping(null);
        }}
      />
    </Field>
  );
}

// ─── Notes ───────────────────────────────────────────────────────────────────

export interface NotesBoxProps {
  id: string;
  /** The id of the heading that names the box. */
  labelledBy: string;
  placeholder?: string;
  scope: string;
  inputKey: string;
  stored: string | null;
  maxLength: number;
}

/**
 * A text box written through the drafts: every keystroke is a draft, written
 * once typing rests; blur writes it at once, and a failed write says so (the
 * draft stays, and tries again). While typing, the box shows its own text (a
 * sync landing meanwhile never clobbers it); otherwise the draft still
 * waiting, else the stored text.
 */
export function NotesBox({
  id,
  labelledBy,
  placeholder,
  scope,
  inputKey,
  stored,
  maxLength,
}: NotesBoxProps) {
  const [typing, setTyping] = useState<string | null>(null);
  const waiting = pendingDraft(scope, inputKey)?.value;
  const text = typing ?? (typeof waiting === 'string' ? waiting : (stored ?? ''));
  return (
    <textarea
      id={id}
      className="k-input om-notes"
      rows={4}
      maxLength={maxLength}
      value={text}
      placeholder={placeholder}
      aria-labelledby={labelledBy}
      onChange={(e) => {
        setTyping(e.target.value);
        draftOffmatEntry({ scope, key: inputKey, value: e.target.value });
      }}
      onBlur={() => {
        runOffmatFlush(flushOffmatDraft(scope, inputKey));
        setTyping(null);
      }}
    />
  );
}
