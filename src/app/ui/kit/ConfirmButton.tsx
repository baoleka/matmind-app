/**
 * ConfirmButton — the one two-step confirm (phase5 spec §8, D15): the first
 * tap arms it for CONFIRM_ARM_MS (`haptic('warn')`, the danger variant, the
 * armed label), a second tap inside the window fires `onConfirm` and
 * disarms; left alone it disarms by itself. It replaced three copies of the
 * same machine (P5-T7): Settings' former ArmedButton, the editors' former
 * ConfirmDeleteButton, and EditorSheet's dirty-discard arm (which keeps its
 * own markup and uses `useArmed` directly).
 *
 * Every two-step confirm draws the fuse while armed (`ArmedFuse`, owner
 * decision 2026-10-09: it was Settings' alone), so a destructive tap never
 * disarms without showing it would.
 */
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { haptic } from '../../pwa/haptics';
import { Button } from './Button';

/** The one arm window (was a literal 5000 in three places). */
export const CONFIRM_ARM_MS = 5000;

/** Armed value (null = disarmed) that auto-disarms after `ms` — the exact effect of all three copies. */
export function useArmed<T>(
  ms: number = CONFIRM_ARM_MS,
): readonly [T | null, (next: T | null) => void] {
  const [armed, setArmed] = useState<T | null>(null);
  useEffect(() => {
    if (armed === null) return;
    const t = setTimeout(() => setArmed(null), ms);
    return () => clearTimeout(t);
  }, [armed, ms]);
  return [armed, setArmed] as const;
}

/** Pure tap transition (unit-tested): an armed tap fires and disarms; a disarmed tap arms. */
export function confirmTap(armed: boolean): { armed: boolean; fire: boolean } {
  return armed ? { armed: false, fire: true } : { armed: true, fire: false };
}

/**
 * The armed fuse every two-step confirm draws (Phase 4 S-10): while `armed`,
 * a hairline under the label runs down over CONFIRM_ARM_MS (tokens.css
 * `k-fuse`), so the auto-disarm is visible. It wraps the button: `block` for a
 * full-width one, inline (sized to the button) otherwise — an icon button, a
 * header's Cancel.
 */
export function ArmedFuse({
  armed,
  block = false,
  children,
}: {
  armed: boolean;
  block?: boolean;
  children: ReactNode;
}) {
  const classes = ['k-fuse', block ? 'k-fuse--block' : '', armed ? 'k-fuse--on' : '']
    .filter(Boolean)
    .join(' ');
  return <span className={classes}>{children}</span>;
}

export interface ConfirmButtonProps {
  label: string;
  /** Shown while armed ("Tap again to …"). */
  armedLabel: string;
  onConfirm: () => void;
  /** The disarmed look; armed is always danger. */
  variant?: 'secondary' | 'danger';
  disabled?: boolean;
  /** What it confirmed is under way: the button's own spinner, and no tap. */
  loading?: boolean;
}

export function ConfirmButton({
  label,
  armedLabel,
  onConfirm,
  variant = 'danger',
  disabled = false,
  loading = false,
}: ConfirmButtonProps) {
  const [armed, setArmed] = useArmed<true>();
  return (
    <ArmedFuse armed={armed !== null} block>
      <Button
        variant={armed !== null ? 'danger' : variant}
        full
        disabled={disabled}
        loading={loading}
        onClick={() => {
          const next = confirmTap(armed !== null);
          setArmed(next.armed ? true : null);
          if (next.fire) onConfirm();
          else haptic('warn');
        }}
      >
        {armed !== null ? armedLabel : label}
      </Button>
    </ArmedFuse>
  );
}
