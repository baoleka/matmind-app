/**
 * The field that has the cursor as its dialog opens (SPEC §8 "Fields").
 *
 * A dialog gives the focus, when it opens, to what carries the `autofocus`
 * attribute. React never writes it: its `autoFocus` calls focus() at mount,
 * when a sheet's dialog is still closed and nothing in it can take the focus.
 * A field that comes into a dialog already open (its form was still being
 * read) is focused here.
 *
 * As `autoFocus`, it is read once, as the field comes in: a field never takes
 * the cursor from another one later.
 */
import { useLayoutEffect, useState, type RefObject } from 'react';

export function useOpeningFocus(field: RefObject<HTMLElement | null>, wanted: boolean): void {
  const [first] = useState(wanted);
  useLayoutEffect(() => {
    if (!first) return;
    field.current?.setAttribute('autofocus', '');
    field.current?.focus();
  }, [first, field]);
}
