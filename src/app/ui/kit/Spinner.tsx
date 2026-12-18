/** Loading spinner — pure CSS rotation (composited, 60fps). */

export interface SpinnerProps {
  /** Disc diameter in px. */
  size?: number;
  /** Render without the padded centering wrapper (e.g. inside a Button). */
  inline?: boolean;
}

export function Spinner({ size = 28, inline = false }: SpinnerProps) {
  const disc = (
    <span className="k-spinner__disc" style={{ width: size, height: size, display: 'block' }} />
  );
  if (inline) return disc;
  return (
    <div className="k-spinner" role="status" aria-label="Loading">
      {disc}
    </div>
  );
}
