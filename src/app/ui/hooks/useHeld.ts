/**
 * What a value was when something began, for as long as that lasts: `value`
 * itself otherwise. An editor holds what its form was given from the moment it
 * writes: to a new card just saved, its own row is not a card of the same
 * name, and to one just deleted, it is not "gone" while its sheet slides away.
 */
import { useState } from 'react';

export function useHeld<T>(value: T, isHolding: boolean): T {
  const [held, setHeld] = useState<{ value: T } | null>(null);
  // Taken in the render it begins in, before anything it writes can be read back.
  if (isHolding !== (held !== null)) setHeld(isHolding ? { value } : null);
  return isHolding && held !== null ? held.value : value;
}
