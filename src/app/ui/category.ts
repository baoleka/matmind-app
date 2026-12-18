/**
 * Category presentation (SPEC §8): one place that maps a technique / position
 * type to its line colour (a `--cat-*` token) and its Lucide glyph, so every
 * bullet, line and legend in the app draws one category the same way in both
 * themes. Position kinds (guard / top / bottom) share the neutral
 * --cat-position; unknown types fall back to --cat-other. A reference page
 * (`type = 'reference'`, shared/reviewCard.ts) is not a category: it is drawn
 * with the same neutral and a book (`BookOpen`, like a thematic position's
 * avatar), and stays out of CATEGORY_TYPES, so no legend, filter or type
 * select ever offers it.
 *
 * A category colour is DRAWN — a disc, a line, a ring — and never the colour
 * of words (tests/f4-design.test.ts): the name beside it is ink. In the kit
 * that is `CategoryAvatar` (kit/CategoryAvatar.tsx); a stylesheet paints it
 * through `[data-tone]` and `--tone` (tokens.css).
 */
import { TYPE_GLYPHS, type TechniqueTypeName, type TypeGlyphName } from '../../shared/constants';
import { isReference } from '../../shared/reviewCard';
import type { PositionRow } from '../../shared/types';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  BookOpen,
  ChevronsRight,
  Circle,
  Lock,
  LogOut,
  RotateCcw,
  Shield,
  type LucideIcon,
} from './icons';

/** Custom property per type — position kinds carry no hue (neutral). */
const CATEGORY_TOKENS: Readonly<Record<TechniqueTypeName, string>> = {
  guard: '--cat-position',
  top: '--cat-position',
  bottom: '--cat-position',
  sweep: '--cat-sweep',
  pass: '--cat-pass',
  submission: '--cat-submission',
  transition: '--cat-transition',
  escape: '--cat-escape',
  takedown: '--cat-takedown',
  other: '--cat-other',
};

/** TYPE_GLYPHS lucide names → the components re-exported by icons.tsx. */
const GLYPH_COMPONENTS: Readonly<Record<TypeGlyphName, LucideIcon>> = {
  'rotate-ccw': RotateCcw,
  'chevrons-right': ChevronsRight,
  lock: Lock,
  'arrow-left-right': ArrowLeftRight,
  'log-out': LogOut,
  'arrow-down': ArrowDown,
  'arrow-up': ArrowUp,
  shield: Shield,
  circle: Circle,
};

/** Every known type in legend order (position kinds first, as the legacy toolbar listed them). */
export const CATEGORY_TYPES: readonly TechniqueTypeName[] = Object.keys(
  CATEGORY_TOKENS,
) as TechniqueTypeName[];

/** Known type name or 'other' — own-property check so 'toString' is never a type. */
export function categoryName(type: string): TechniqueTypeName {
  return Object.prototype.hasOwnProperty.call(CATEGORY_TOKENS, type)
    ? (type as TechniqueTypeName)
    : 'other';
}

/** A type as a word on its own: "Sweep", "Reference" (the data is lower-case). */
export function categoryLabel(type: string): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

/** A reference page's neutral: the position kinds' --cat-position (no hue). */
const REFERENCE_TOKEN = '--cat-position';

/**
 * The --cat-* custom property name for a type ('--cat-position' for
 * guard/top/bottom and for a reference page).
 */
export function categoryToken(type: string): string {
  if (isReference({ type })) return REFERENCE_TOKEN;
  return CATEGORY_TOKENS[categoryName(type)];
}

/**
 * The tones a stylesheet can paint by name (`[data-tone]`): each `--cat-*`
 * hue without its prefix. Position kinds and reference pages are the neutral
 * `position`.
 */
export const CATEGORY_TONES = [
  'sweep',
  'pass',
  'submission',
  'transition',
  'escape',
  'takedown',
  'other',
  'position',
] as const;

export type CategoryTone = (typeof CATEGORY_TONES)[number];

/** The tone of a type: its `--cat-*` token's name ('position' for guard/top/bottom and pages). */
export function categoryTone(type: string): CategoryTone {
  const name = categoryToken(type).slice('--cat-'.length);
  return CATEGORY_TONES.find((tone) => tone === name) ?? 'other';
}

/**
 * The Lucide glyph paired with the category colour (colour is never the only
 * channel); a reference page's is the book.
 */
export function categoryGlyph(type: string): LucideIcon {
  if (isReference({ type })) return BookOpen;
  return GLYPH_COMPONENTS[TYPE_GLYPHS[categoryName(type)]];
}

/**
 * Whether a position's `type` is one of the three position kinds. The neutral
 * token is also a reference page's: that sentinel is a technique's, never a
 * position's, so it is no kind here.
 */
export function hasPositionType(type: string | null): type is string {
  return type !== null && !isReference({ type }) && categoryToken(type) === '--cat-position';
}

const POSITION_KINDS: Readonly<Record<string, string>> = {
  guard: 'Guard',
  top: 'Top position',
  bottom: 'Bottom position',
};

/** What a position is, in words, as its sign draws it (kit PositionAvatar). */
export function positionKindLabel(position: Pick<PositionRow, 'kind' | 'type'>): string {
  if (position.kind === 'thematic') return 'Thematic notes';
  return (hasPositionType(position.type) ? POSITION_KINDS[position.type] : undefined) ?? 'Position';
}
