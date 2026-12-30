/**
 * The keyboard shortcuts sheet (phase4 spec §1.1, §2.4): `?` opens it on a
 * device with a fine pointer. A modal kit Sheet (native <dialog>: focus
 * moves in, Escape closes it, the page behind is inert) listing `SHORTCUTS`
 * grouped by scope. The keys are bound elsewhere; the tests check the chords
 * and the graph modes' rows against those bindings, the rest stay by hand
 * (shortcuts.ts header).
 *
 * App.tsx lazy-loads this module on the first `?`: the kit Sheet brings
 * motion/react, which must stay out of the shell's entry chunk.
 */
import { Fragment, type ReactElement } from 'react';
import { Card } from '../kit/Card';
import { ListRow } from '../kit/ListRow';
import { SectionLabel } from '../kit/SectionLabel';
import { Sheet } from '../kit/Sheet';
import { Stack } from '../kit/Stack';
import {
  keySequences,
  SCOPE_LABELS,
  SHORTCUTS,
  type Shortcut,
  type ShortcutScope,
} from './shortcuts';

/** How a `KeyboardEvent.key` name reads on a key cap. */
const KEY_CAPS: Readonly<Record<string, string>> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  Control: 'Ctrl',
  Meta: '⌘',
};

/** The scopes in the order the sheet lists them. */
const SCOPE_ORDER: readonly ShortcutScope[] = ['global', 'graph', 'review', 'screen'];

/** One key cap, or a held-modifier combo (`Shift+ArrowRight` → "Shift" + "→"). */
function KeyCap({ name }: { name: string }) {
  const parts = name.split('+');
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && ' + '}
          <kbd className="k-badge k-badge--neutral k-badge--sm">{KEY_CAPS[part] ?? part}</kbd>
        </Fragment>
      ))}
    </>
  );
}

/** `g l` → "g then l"; `g / x` → "g / x". */
export function ShortcutKeys({ keys }: { keys: string }) {
  return (
    <span>
      {keySequences(keys).map((sequence, i) => (
        <Fragment key={i}>
          {i > 0 && ' / '}
          {sequence.map((key, j) => (
            <Fragment key={j}>
              {j > 0 && ' then '}
              <KeyCap name={key} />
            </Fragment>
          ))}
        </Fragment>
      ))}
    </span>
  );
}

/** SHORTCUTS grouped by scope, in SCOPE_ORDER, empty scopes dropped. */
export function shortcutGroups(
  shortcuts: readonly Shortcut[] = SHORTCUTS,
): { scope: ShortcutScope; items: Shortcut[] }[] {
  return SCOPE_ORDER.map((scope) => ({
    scope,
    items: shortcuts.filter((s) => s.scope === scope),
  })).filter((group) => group.items.length > 0);
}

export function ShortcutsSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}): ReactElement | null {
  return (
    <Sheet open={open} onClose={onClose} title="Keyboard shortcuts" initialSnap="half" draggable>
      <Stack gap={4}>
        {shortcutGroups().map(({ scope, items }) => (
          <section key={scope} aria-label={SCOPE_LABELS[scope]}>
            <SectionLabel>{SCOPE_LABELS[scope]}</SectionLabel>
            <Card padding="none">
              {items.map((shortcut) => (
                <ListRow
                  key={shortcut.label}
                  primary={shortcut.label}
                  trailing={<ShortcutKeys keys={shortcut.keys} />}
                />
              ))}
            </Card>
          </section>
        ))}
      </Stack>
    </Sheet>
  );
}
