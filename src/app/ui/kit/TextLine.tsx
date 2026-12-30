/**
 * TextLine — one line of text that may be a whole sentence (a card's When, its
 * cue): the box grows with it, so a phone never shows half of it, and it takes
 * no line break. Enter closes a phone's keyboard, like a one-line field's.
 */
import { closesKeyboard } from './enterKey';

export interface TextLineProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  describedBy?: string;
}

/** Pasted text over several lines is one line here. */
export function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, ' ');
}

export function TextLine({ id, value, onChange, placeholder, describedBy }: TextLineProps) {
  return (
    <textarea
      id={id}
      className="k-input k-textline"
      // Where a box cannot size itself to its text, two lines of it show.
      rows={2}
      autoComplete="off"
      enterKeyHint="done"
      aria-describedby={describedBy}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(oneLine(event.target.value))}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
        closesKeyboard(event);
      }}
    />
  );
}
