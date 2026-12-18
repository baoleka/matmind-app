/**
 * The keys of a list of results (SPEC §7 "Search"), the same in the search
 * sheet and in the Library: ↓ goes from the field to the list, ↑ ↓ walk it, a
 * letter typed on a row goes on in the field, and Enter opens the first one. A
 * phone's own Search key only puts its keyboard away.
 */
import type { KeyboardEvent, RefObject } from 'react';
import { getFinePointer } from '../ui/hooks/useFinePointer';

type Field = RefObject<HTMLInputElement | null>;
type Results = RefObject<HTMLElement | null>;

/** Every control of the results, in order. */
function buttonsOf(results: Results): HTMLButtonElement[] {
  return results.current === null
    ? []
    : [...results.current.querySelectorAll<HTMLButtonElement>('button')];
}

/** A key pressed in the field. */
export function onFieldKey(
  event: KeyboardEvent<HTMLInputElement>,
  field: Field,
  results: Results,
): void {
  if (event.nativeEvent.isComposing) return;
  if (event.key !== 'ArrowDown' && event.key !== 'Enter') return;
  event.preventDefault();
  const [first] = buttonsOf(results);
  if (event.key === 'ArrowDown') first?.focus();
  else if (getFinePointer()) first?.click();
  else field.current?.blur();
}

/** A key pressed on a result. */
export function onResultKey(
  event: KeyboardEvent<HTMLElement>,
  field: Field,
  results: Results,
): void {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const buttons = buttonsOf(results);
    const at = buttons.findIndex((button) => button === document.activeElement);
    const next = event.key === 'ArrowDown' ? buttons[at + 1] : buttons[at - 1];
    if (next !== undefined) next.focus();
    else if (event.key === 'ArrowUp') field.current?.focus();
  } else if (event.key.length === 1 && event.key !== ' ') {
    // The letter lands in the field: focus moves before the key writes.
    field.current?.focus();
  }
}
