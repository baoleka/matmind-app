/**
 * Screen scaffold: safe-area padded page with an optional PageHeader (SPEC §8).
 * `variant="wide"` (`.k-screen--wide`) lifts the 640 px content cap for the
 * two-pane Library at ≥ 840 px (phase4 spec D-3 / D-5); `variant="columns"`
 * (`.k-screen--columns`) lifts it from 1024 px, where Today's cards stand in
 * two columns; `variant="session"`
 * (`.k-screen--session`) is a running session's: its own SessionBar heads it
 * and its Dock sits on the bottom edge, so the frame adds no padding there.
 * `headerClassName` / `bodyClassName` hook a screen's stylesheet onto the
 * header and onto a wrapper around the children. Without them the markup is
 * unchanged. The page's title is also what the browser calls it
 * (`usePageTitle`): `pageTitle` names a page whose heading is not its name
 * (Today's "Rest day"), or a session, which has none.
 */
import type { ReactNode } from 'react';
import { usePageTitle } from '../hooks/usePageTitle';
import { PageHeader, type PageHeaderBack } from './PageHeader';

export interface ScreenProps {
  title?: string;
  /** The page's name on its tab and in the browser's history (default `title`). */
  pageTitle?: string;
  /** Small line over the title (a date, a parent). */
  eyebrow?: string;
  /** Small muted line under the title. */
  subtitle?: ReactNode;
  /** Back control on the left of the title (the one back pattern). */
  back?: PageHeaderBack;
  headerRight?: ReactNode;
  /** The header's magnifier (default true); false where the page has its own search field. */
  search?: boolean;
  children: ReactNode;
  /**
   * 'wide' = up to 1120 px (the two-pane Library); 'columns' = two columns from 1024 px
   * (Today); 'session' = a running session's frame.
   */
  variant?: 'default' | 'wide' | 'columns' | 'session';
  /** Extra class on the PageHeader. */
  headerClassName?: string;
  /** Wraps the children in `<div class={bodyClassName}>`. */
  bodyClassName?: string;
}

export function Screen({
  title,
  pageTitle = title,
  eyebrow,
  subtitle,
  back,
  headerRight,
  search,
  children,
  variant = 'default',
  headerClassName,
  bodyClassName,
}: ScreenProps) {
  usePageTitle(pageTitle);
  return (
    <main className={variant === 'default' ? 'k-screen' : `k-screen k-screen--${variant}`}>
      {title !== undefined && (
        <PageHeader
          title={title}
          eyebrow={eyebrow}
          subtitle={subtitle}
          back={back}
          right={headerRight}
          search={search}
          className={headerClassName}
        />
      )}
      {bodyClassName !== undefined ? <div className={bodyClassName}>{children}</div> : children}
    </main>
  );
}
