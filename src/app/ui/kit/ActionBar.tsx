/**
 * ActionBar — what you can do with the thing named above it (SPEC §8 "every
 * action has a button with its name"): an icon over its word, up to four in a
 * row. It replaces the bare icon rows and the long-press-only actions: a
 * position's and a technique's actions on the map, the technique page's.
 *
 * An entry is a button, or a router Link when it has `to`.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { haptic } from '../../pwa/haptics';
import { Icon, type LucideIcon } from '../icons';

export interface ActionItem {
  /** Also its key: one action, one word. */
  label: string;
  icon: LucideIcon;
  onClick?: () => void;
  /** A route: the entry is a link. */
  to?: string;
  /** A mode that is on while pressed (Recall). */
  pressed?: boolean;
  disabled?: boolean;
  /** When the word alone does not say what it acts on. */
  ariaLabel?: string;
}

/**
 * A host's own bar in a shared view (the graph's, in a technique's or a
 * position's sheet): `own` is the view's bar, ready to draw while the host's
 * lazy chunk loads or when it fails; `last` is the entry the host ends its bar
 * with, and `label` the group's name.
 */
export type ActionBarSlot = (own: ReactNode, last: ActionItem, label: string) => ReactNode;

export interface ActionBarProps {
  actions: readonly ActionItem[];
  /** The group's name ("Actions for Single Leg X"). */
  label: string;
  className?: string;
}

export function ActionBar({ actions, label, className }: ActionBarProps) {
  return (
    <div
      className={['k-acts', className ?? ''].filter(Boolean).join(' ')}
      role="group"
      aria-label={label}
    >
      {actions.map((action) =>
        action.to !== undefined ? (
          <Link
            key={action.label}
            to={action.to}
            className="k-act"
            aria-label={action.ariaLabel}
            onClick={() => {
              haptic('tick');
              action.onClick?.();
            }}
          >
            <Icon icon={action.icon} size={20} />
            {action.label}
          </Link>
        ) : (
          <button
            key={action.label}
            type="button"
            className="k-act"
            aria-label={action.ariaLabel}
            aria-pressed={action.pressed}
            disabled={action.disabled}
            onClick={() => {
              haptic('tick');
              action.onClick?.();
            }}
          >
            <Icon icon={action.icon} size={20} />
            {action.label}
          </button>
        ),
      )}
    </div>
  );
}
