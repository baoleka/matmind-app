/** Segmented control (priority 1/2/none, mode toggles). */
import { useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { haptic } from '../../pwa/haptics';

export interface SegmentedControlProps<T extends string> {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: SegmentedControlProps<T>) {
  const buttonsRef = useRef<(HTMLButtonElement | null)[]>([]);

  const select = (next: T) => {
    if (next !== value) {
      haptic('tick');
      onChange(next);
    }
  };

  // radiogroup keyboard contract: arrows / Home / End move both selection and
  // focus; roving tabIndex keeps only the selected option in the tab order.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const current = options.findIndex((opt) => opt.value === value);
    let next: number;
    if (e.key === 'ArrowRight') next = (current + 1) % options.length;
    else if (e.key === 'ArrowLeft') next = (current - 1 + options.length) % options.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = options.length - 1;
    else return;
    e.preventDefault();
    const target = options[next];
    if (target === undefined) return;
    select(target.value);
    buttonsRef.current[next]?.focus();
  };

  return (
    <div role="radiogroup" aria-label={ariaLabel} className="k-seg" onKeyDown={onKeyDown}>
      {options.map((opt, i) => (
        <button
          key={opt.value}
          ref={(el) => {
            buttonsRef.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={opt.value === value}
          tabIndex={opt.value === value ? 0 : -1}
          className={opt.value === value ? 'k-seg__opt k-seg__opt--on' : 'k-seg__opt'}
          onClick={() => select(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
