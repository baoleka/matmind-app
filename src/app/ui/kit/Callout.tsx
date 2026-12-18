/**
 * Callout — something to read before you act (SPEC §8): a tinted block with
 * its icon, an optional title and actions. One shape for a notice, a
 * warning, an error and a question, so a screen never draws its own.
 *
 * `neutral` (the default) is information with no urgency; amber warns, red
 * says something failed or will be destroyed, green says it went well. Pass
 * `role="status"` or `"alert"` only when the block appears while the reader
 * is on the screen.
 */
import type { ReactNode } from 'react';
import {
  CircleCheck,
  CircleQuestionMark,
  Icon,
  Info,
  TriangleAlert,
  type LucideIcon,
} from '../icons';

export type CalloutTone = 'neutral' | 'info' | 'warning' | 'danger' | 'positive' | 'question';

const TONE_ICONS: Readonly<Record<CalloutTone, LucideIcon>> = {
  neutral: Info,
  info: Info,
  warning: TriangleAlert,
  danger: TriangleAlert,
  positive: CircleCheck,
  question: CircleQuestionMark,
};

export interface CalloutProps {
  children?: ReactNode;
  tone?: CalloutTone;
  title?: ReactNode;
  /** Another glyph than the tone's. */
  icon?: LucideIcon;
  /** Buttons under the text. */
  actions?: ReactNode;
  role?: 'status' | 'alert' | 'note';
  className?: string;
}

export function Callout({
  children,
  tone = 'neutral',
  title,
  icon,
  actions,
  role,
  className,
}: CalloutProps) {
  // A question is information waiting for an answer: the info tint.
  const ground = tone === 'question' ? 'info' : tone;
  return (
    <div
      className={['k-callout', `k-callout--${ground}`, className ?? ''].filter(Boolean).join(' ')}
      role={role}
    >
      <Icon icon={icon ?? TONE_ICONS[tone]} size={20} className="k-callout__icon" />
      <div className="k-callout__body">
        {title !== undefined && <strong className="k-callout__title">{title}</strong>}
        {children}
        {actions !== undefined && <div className="k-callout__actions">{actions}</div>}
      </div>
    </div>
  );
}
