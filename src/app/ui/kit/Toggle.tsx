/** On/off switch (Settings AI toggle). 48px-friendly hit area via row usage. */
import { haptic } from '../../pwa/haptics';

export interface ToggleProps {
  on: boolean;
  onChange: (on: boolean) => void;
  ariaLabel: string;
  /**
   * Id of the line that says what the switch does (`aria-describedby`): a
   * screen reader then reads the consequence after "<label>, switch, on".
   */
  describedBy?: string;
  disabled?: boolean;
}

export function Toggle({ on, onChange, ariaLabel, describedBy, disabled = false }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      disabled={disabled}
      className={on ? 'k-toggle k-toggle--on' : 'k-toggle'}
      style={disabled ? { opacity: 0.45 } : undefined}
      onClick={() => {
        haptic('tick');
        onChange(!on);
      }}
    >
      <span className="k-toggle__knob" />
    </button>
  );
}
