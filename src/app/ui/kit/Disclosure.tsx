/**
 * Disclosure — more, when you ask for it (SPEC §8): a 48 px head that opens a
 * block under it. The head is a real button with `aria-expanded`; the block
 * is not rendered while closed, so a long one costs nothing until then.
 *
 * Uncontrolled by default (`defaultOpen`); pass `open` + `onToggle` when the
 * screen decides (a field that must show because it needs an answer).
 */
import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, Icon } from '../icons';

export interface DisclosureProps {
  label: ReactNode;
  children: ReactNode;
  /** A short fact at the head's end ("3 filled", "12"). */
  meta?: ReactNode;
  defaultOpen?: boolean;
  /** Controlled state; pair it with `onToggle`. */
  open?: boolean;
  onToggle?: (open: boolean) => void;
  className?: string;
}

export function Disclosure({
  label,
  children,
  meta,
  defaultOpen = false,
  open: controlled,
  onToggle,
  className,
}: DisclosureProps) {
  const [own, setOwn] = useState(defaultOpen);
  const open = controlled ?? own;
  const bodyId = useId();
  return (
    <div
      className={['k-disc', open ? 'k-disc--open' : '', className ?? ''].filter(Boolean).join(' ')}
    >
      <button
        type="button"
        className="k-disc__head"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        onClick={() => {
          if (controlled === undefined) setOwn(!open);
          onToggle?.(!open);
        }}
      >
        <span className="k-disc__label">{label}</span>
        {meta !== undefined && <span className="k-disc__meta">{meta}</span>}
        <Icon icon={ChevronDown} size={20} className="k-disc__chevron" />
      </button>
      {open && (
        <div id={bodyId} className="k-disc__body">
          {children}
        </div>
      )}
    </div>
  );
}
