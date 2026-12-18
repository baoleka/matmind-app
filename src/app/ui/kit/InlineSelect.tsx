/**
 * InlineSelect — a choice that stays out of the way (SPEC §8): the value as a
 * quiet word with an arrow, at the end of a heading ("Your order"). A native
 * `<select>`, so a phone shows its own list and the keyboard works as ever;
 * `label` names it, since nothing beside it does.
 */
import { ChevronDown, Icon } from '../icons';

export interface InlineSelectProps<T extends string> {
  /** What is chosen: the accessible name. */
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
}

export function InlineSelect<T extends string>({
  label,
  value,
  onChange,
  options,
}: InlineSelectProps<T>) {
  return (
    <span className="k-inselect">
      <select
        className="k-inselect__native"
        aria-label={label}
        value={value}
        onChange={(event) => {
          const picked = options.find((option) => option.value === event.target.value);
          if (picked !== undefined) onChange(picked.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <Icon icon={ChevronDown} size={16} className="k-inselect__chevron" />
    </span>
  );
}
