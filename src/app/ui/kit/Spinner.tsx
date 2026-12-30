/**
 * Loading spinner — pure CSS rotation (composited, 60fps). It takes its room at
 * once and shows after 200 ms (tokens.css), so a quick read never flashes it.
 */

export interface SpinnerProps {
  /** Disc diameter in px. */
  size?: number;
  /** What loads, for a screen reader. */
  label?: string;
  /** Render without the padded centering wrapper (e.g. inside a Button). */
  inline?: boolean;
}

export function Spinner({ size = 28, label = 'Loading', inline = false }: SpinnerProps) {
  const disc = (
    <span className="k-spinner__disc" style={{ width: size, height: size, display: 'block' }} />
  );
  if (inline) return disc;
  return (
    <div className="k-spinner" role="status" aria-label={label}>
      {disc}
    </div>
  );
}
