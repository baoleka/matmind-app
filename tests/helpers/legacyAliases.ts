/**
 * The 66 v1 token names that tokens.css kept as aliases onto the v2 tokens
 * (its "compat" block) until P4-T8 deleted them (phase4 spec §6.2). Frozen
 * here, in declaration order, so the suites that used to read the names out
 * of that block still know what a legacy name is once it is gone. The v2
 * right-hand sides are in `git show 7c76510:src/app/ui/tokens.css`.
 *
 * A reference to any of them under src would now dangle. f4-design's
 * 'finds no undefined custom property reference' fails on it by name; these
 * lists keep the per-stylesheet "no legacy alias" pins meaningful too.
 */
export const LEGACY_ALIASES: readonly string[] = [
  // Text tiers, surfaces, semantic colours and their soft tints.
  '--text',
  '--muted',
  '--faint',
  '--surface-2',
  '--surface-3',
  '--success',
  '--warn',
  '--accent-soft',
  '--success-soft',
  '--warn-soft',
  '--danger-soft',
  '--gold',
  // Mastery (now --m-*).
  '--srs-mastered',
  '--srs-reviewing',
  '--srs-learning',
  '--srs-due',
  '--srs-new',
  // Categories (now --cat-*).
  '--type-guard',
  '--type-guard-stroke',
  '--type-top',
  '--type-top-stroke',
  '--type-bottom',
  '--type-bottom-stroke',
  '--type-sweep',
  '--type-sweep-stroke',
  '--type-pass',
  '--type-pass-stroke',
  '--type-submission',
  '--type-submission-stroke',
  '--type-transition',
  '--type-transition-stroke',
  '--type-escape',
  '--type-escape-stroke',
  '--type-takedown',
  '--type-takedown-stroke',
  '--type-other',
  '--type-other-stroke',
  '--type-fallback',
  '--type-fallback-stroke',
  '--type-ink',
  // Spacing, radius and type scale (now --sp-*, --r-*, --fs-* + --lh-*).
  '--space-1',
  '--space-2',
  '--space-3',
  '--space-4',
  '--space-5',
  '--space-6',
  '--space-8',
  '--space-10',
  '--space-12',
  '--radius-sm',
  '--radius-md',
  '--radius-lg',
  '--radius-full',
  '--fs-xs',
  '--fs-sm',
  '--fs-md',
  '--fs-lg',
  '--fs-xl',
  // Motion, elevation and layout.
  '--dur-med',
  '--spring',
  '--shadow-1',
  '--shadow-2',
  '--shadow-3',
  '--fab-glow',
  '--touch-target',
  '--tabbar-height',
];
