/**
 * The active tab's pill (plan §3.2 "pill indicator"; phase4 spec §1.2
 * TabBar): one shared `layoutId`, so when another tab becomes active its pill
 * springs across from the old one (`springs.ui`) instead of cutting. It sits
 * behind the icon (tokens.css `.k-tab__pill`: the tab isolates, the pill is
 * z -1, centred with margins because motion owns the transform) and is
 * decorative. The tab bar is outside every page <ViewTransition>, so the pill
 * is never cross-faded with the screens (VT-9); reduced motion (either
 * switch, through the root MotionConfig) makes the move instant.
 *
 * Its own lazy chunk: TabBar is shell code, and a `motion.*` component in the
 * entry makes the bundler pull all of motion/react into it (+44 kB gzip,
 * measured). The screens already load that code, so this chunk is a small
 * fetch that lands right after the first paint.
 */
import { motion } from 'motion/react';
import { springs } from '../motion';

export default function TabPill() {
  return (
    <motion.span
      layoutId="k-tab-pill"
      className="k-tab__pill"
      transition={springs.ui}
      aria-hidden="true"
    />
  );
}
