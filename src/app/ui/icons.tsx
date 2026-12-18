/**
 * Icon module (design plan §3.1): every glyph in the app comes from
 * lucide-react through this one file, so weight, size and aria defaults are
 * decided once — a 1.75px stroke at every size (non-scaling stroke), 20px in
 * UI, 24px in the tab bar and app-bar icon buttons, 16px inline with button
 * text. Screens import from here, never from 'lucide-react' directly
 * (tests/icons.test.tsx enforces it). The brand LogoMark in App.tsx and the
 * StatRing progress arc are the only hand-drawn SVGs left.
 */
import type { CSSProperties } from 'react';
import type { LucideIcon } from 'lucide-react';

export type { LucideIcon } from 'lucide-react';

// Canonical lucide-react 1.46 names (Trash = the two-line "trash-2" design,
// TriangleAlert / CircleCheck / CircleAlert replaced the *Alert / Check* aliases).
export {
  ArrowDown,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ArchiveRestore,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleQuestionMark,
  ClipboardCheck,
  CloudOff,
  CopyCheck,
  Dumbbell,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  Flame,
  Footprints,
  GitBranch,
  Inbox,
  Info,
  Layers,
  Library,
  Lightbulb,
  ListFilter,
  ListOrdered,
  Lock,
  LogOut,
  Maximize,
  Menu,
  Merge,
  Pause,
  Minus,
  Monitor,
  Moon,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Scale,
  Search,
  Settings,
  Share2,
  Shield,
  SkipBack,
  SkipForward,
  Star,
  Sun,
  Timer,
  Trash,
  TriangleAlert,
  Video,
  Volume2,
  VolumeX,
  Waypoints,
  X,
  Zap,
} from 'lucide-react';

/** UI glyph sizes: 12 on a 20px bullet, 16 inline with text, 20 default, 24 tab bar / icon buttons, 32 hero. */
export type IconSize = 12 | 16 | 20 | 24 | 32;

/** Stroke width in screen px — identical at every IconSize (vector-effect: non-scaling-stroke). */
export const ICON_STROKE = 1.75;

export interface IconProps {
  icon: LucideIcon;
  size?: IconSize;
  /** Accessible name. Omit for icons next to text or inside a labelled button — they are aria-hidden. */
  label?: string;
  className?: string;
  /** Screen-px stroke override for emphasis only; default ICON_STROKE. */
  strokeWidth?: number;
}

/** A UI glyph with the app-wide defaults. Decorative unless `label` is given (then role="img"). */
export function Icon({
  icon: Glyph,
  size = 20,
  label,
  className,
  strokeWidth = ICON_STROKE,
}: IconProps) {
  const labelled = label !== undefined;
  return (
    <Glyph
      size={size}
      strokeWidth={strokeWidth}
      nonScalingStroke
      className={className}
      role={labelled ? 'img' : undefined}
      aria-label={label}
      aria-hidden={labelled ? undefined : true}
    />
  );
}

export interface IllustrationProps {
  icon: LucideIcon;
  /** Pixel size (default 44, the empty-state glyph). */
  size?: number;
  /** Stroke in viewBox units — it scales with the size (1.5 → ~2.75px at 44). */
  strokeWidth?: number;
  style?: CSSProperties;
}

/**
 * A large decorative glyph outside the IconSize scale (empty states, the FAB
 * plus, the StatRing checkmark): the stroke scales with the size so the weight
 * stays proportional. Always aria-hidden — pair it with visible text.
 */
export function Illustration({
  icon: Glyph,
  size = 44,
  strokeWidth = 1.5,
  style,
}: IllustrationProps) {
  return <Glyph size={size} strokeWidth={strokeWidth} style={style} aria-hidden="true" />;
}
