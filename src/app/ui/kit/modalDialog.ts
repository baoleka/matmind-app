/**
 * Which native modal <dialog> still owns the keyboard. The kit Sheet marks
 * its dialog `data-closing` as soon as its exit starts (AnimatePresence,
 * `isPresent` false): the dialog stays `:modal` for the 300–600 ms of its
 * exit animation, and a key typed then — a `g l` chord right after Escape
 * closed the `?` sheet — belongs to the page again, not to a sheet that is
 * leaving. Its own module so the shell's shortcut layer and the kit agree
 * without the shell importing the Sheet.
 */

/** The attribute the Sheet sets on its <dialog> once its exit has started. */
export const CLOSING_ATTR = 'data-closing';

/** A modal dialog that is open and not on its way out. */
export const OPEN_MODAL_DIALOG = `dialog:modal:not([${CLOSING_ATTR}])`;

/**
 * True when an open modal dialog that does not contain `el` is up: `el` sits
 * under it (the page behind the search sheet, a sheet under another one), so
 * a key is not its to answer. The kit Sheet asks before it takes Escape,
 * GradeRow before it takes a digit. An engine without `:modal` has no native
 * modal dialog either. `doc` is the document (a stand-in in tests).
 */
export function coveredByModalDialog(
  el: Node | null,
  doc: Pick<Document, 'querySelector'> | null = typeof document === 'undefined' ? null : document,
): boolean {
  if (doc === null) return false;
  try {
    // One on its way out covers nothing (B14).
    const dialog = doc.querySelector(OPEN_MODAL_DIALOG);
    return dialog !== null && (el === null || !dialog.contains(el));
  } catch {
    return false; // :modal unsupported — no native modal dialogs either
  }
}
