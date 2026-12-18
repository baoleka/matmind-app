/**
 * SheetHeader — the one head for a THING: a technique, a position (SPEC §8).
 * A quiet line says what it is and where it sits (its bullet, its position,
 * its type), with the icon tools at its end; then the name on the full width,
 * never sharing its line; then a line of facts. What you can do with it and
 * its When / Cue follow as `children`.
 *
 * A sheet that asks for something (filters, a picker, settings) is not a
 * thing: the kit `Sheet` draws its own title row.
 */
import type { ReactNode } from 'react';

export interface SheetHeaderProps {
  title: ReactNode;
  /** The heading level: h1 when the thing IS the page (default h2). */
  as?: 'h1' | 'h2';
  /** The line above the name: a bullet and a few quiet words. */
  path?: ReactNode;
  /** Icon buttons at the end of that line. */
  tools?: ReactNode;
  /** The facts under the name. */
  meta?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function SheetHeader({
  title,
  as: Title = 'h2',
  path,
  tools,
  meta,
  children,
  className,
}: SheetHeaderProps) {
  return (
    <div className={['k-sheethead', className ?? ''].filter(Boolean).join(' ')}>
      {(path !== undefined || tools !== undefined) && (
        <div className="k-sheethead__top">
          <p className="k-sheethead__path">{path}</p>
          {tools !== undefined && <div className="k-sheethead__tools">{tools}</div>}
        </div>
      )}
      <Title className="k-sheethead__title">{title}</Title>
      {meta !== undefined && <div className="k-sheethead__meta">{meta}</div>}
      {children}
    </div>
  );
}
