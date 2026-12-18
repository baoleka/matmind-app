/**
 * Clip — the start of a long text, the rest when you ask (SPEC §8). The first
 * lines say what it is about, which a closed Disclosure cannot: a position's
 * notes, a long capture. `long` is the caller's to say (`isLongText`): a text
 * that is shown whole has no button.
 *
 * The cut is for the eye only: a screen reader reads the whole text. The
 * button goes once it is used, so it hands the focus to the text it showed.
 */
import { useRef, useState, type ReactNode } from 'react';
import { Button } from './Button';

/** About ten lines on a phone: from here a text is worth cutting. */
export const CLIP_CHARS = 420;
export const CLIP_LINES = 9;

/** Whether `text` is long enough to be cut. */
export function isLongText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > CLIP_CHARS || trimmed.split('\n').length > CLIP_LINES;
}

export interface ClipProps {
  long: boolean;
  /** The button that shows the rest: "Show all notes". */
  more: string;
  children: ReactNode;
}

export function Clip({ long, more, children }: ClipProps) {
  const [open, setOpen] = useState(false);
  const body = useRef<HTMLDivElement | null>(null);
  if (!long) return <>{children}</>;
  return (
    <div className={open ? 'k-clip k-clip--open' : 'k-clip'}>
      <div ref={body} className="k-clip__body" tabIndex={-1}>
        {children}
      </div>
      {!open && (
        <Button
          variant="ghost"
          full
          onClick={() => {
            body.current?.focus({ preventScroll: true });
            setOpen(true);
          }}
        >
          {more}
        </Button>
      )}
    </div>
  );
}
