/**
 * Kit primitives (design plan Phase 0 item 5): Card, Stack, Badge,
 * PageHeader, Field, Reveal, MasteryGlyph — markup contracts checked with
 * renderToStaticMarkup, plus the tokens.css rules the primitives rely on
 * (hit pads, chip row, mastery colours).
 * GradeRow (Phase 2 P2-T6, the full phase3 §3.2 G-1..G-8 contract): markup,
 * captions from GRADE_LABELS, tints, the confirm haptic, the key filter, the
 * enter motion and its one tokens.css block. Phase 3 P3-T3 extends these:
 * the interval-PREVIEW slot (titled "Preview: …", never claiming advances),
 * the DOM-free key handler (repeat / IME / editing host / exiting row),
 * CountUp, Reveal `compact` + `ariaLabel`, StatRing `stroke` / `labelClassName`
 * / node label, useFinePointer, the Minus glyph and the "phase 3 kit" block.
 * Phase 4 P4-T1 (phase4 spec §1.1 / §1.2 / §4.6): ListRow's split row, indent,
 * strong, separator and current (its default markup byte-identical to the
 * Phase 0 row), Screen's wide variant, SectionLabel, CategoryAvatar,
 * SelectField, useMediaQuery / useWideLayout, useSmartBack, and the one
 * "phase 4 kit" tokens block the new kit relies on.
 * Phase 5 P5-T7 (phase5 spec §8): ConfirmButton, the one two-step confirm —
 * CONFIRM_ARM_MS, the pure confirmTap, the unarmed markup of every variant
 * and a live arm / auto-disarm / fire run through useArmed.
 * The search (2026-12): the header's magnifier, ListRow's unfolding row and
 * SearchField, the one field every search is typed in.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { act, isValidElement, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HAPTIC_PATTERNS } from '../src/app/pwa/haptics';
import { closeSearch, getSearch } from '../src/app/search/searchStore';
import { contrastRatio, cssColorToLegacy } from '../src/app/ui/color';
import { Badge, formatBadgeCount, PRIORITY_NAMES, PriorityBadge } from '../src/app/ui/kit/Badge';
import { Button, type ButtonProps } from '../src/app/ui/kit/Button';
import { Card } from '../src/app/ui/kit/Card';
import { CategoryAvatar } from '../src/app/ui/kit/CategoryAvatar';
import {
  ArmedFuse,
  CONFIRM_ARM_MS,
  ConfirmButton,
  confirmTap,
} from '../src/app/ui/kit/ConfirmButton';
import { COUNT_UP_MAX_S, CountUp, countUpDuration } from '../src/app/ui/kit/CountUp';
import { closesKeyboard } from '../src/app/ui/kit/enterKey';
import { Field, fieldHintId } from '../src/app/ui/kit/Field';
import { ListRow } from '../src/app/ui/kit/ListRow';
import {
  GRADE_CAPS,
  GRADE_LOGGED_NOTE,
  GRADE_PREVIEW_NOTE,
  GRADE_PREVIEW_PREFIX,
  GRADE_QUALITIES,
  GRADE_ROW_LABEL,
  GRADE_ACTIVATION_KEYS,
  GradeRow,
  GradeRowView,
  blockGradeActivation,
  focusGradeRow,
  gradeDescriptionId,
  gradeFromKey,
  gradeHaptic,
  gradeHintSlot,
  gradeTint,
  handleGradeKey,
  isGradeButtonTarget,
  type GradeActivationEvent,
  type GradeKeyDown,
  type GradeKeyEvent,
} from '../src/app/ui/kit/GradeRow';
import { MasteryGlyph, STATUS_LEVEL } from '../src/app/ui/kit/MasteryGlyph';
import { PageHeader } from '../src/app/ui/kit/PageHeader';
import { Reveal, REVEAL_ENTER_BLUR, REVEAL_MASK_BLUR } from '../src/app/ui/kit/Reveal';
import { Screen } from '../src/app/ui/kit/Screen';
import { SearchField } from '../src/app/ui/kit/SearchField';
import { SectionLabel } from '../src/app/ui/kit/SectionLabel';
import { SelectField } from '../src/app/ui/kit/SelectField';
import { Stack } from '../src/app/ui/kit/Stack';
import { TYPEAHEAD_ATTR } from '../src/app/ui/kit/typeahead';
import { StatRing, ringStroke } from '../src/app/ui/kit/StatRing';
import {
  FINE_POINTER_QUERY,
  getFinePointer,
  subscribeFinePointer,
  useFinePointer,
} from '../src/app/ui/hooks/useFinePointer';
import {
  BP_PANEL,
  BP_RAIL,
  WIDE_QUERY,
  getMediaQuery,
  subscribeMediaQuery,
  useMediaQuery,
  useWideLayout,
} from '../src/app/ui/hooks/useMediaQuery';
import { historyIndex, smartBackTarget, useSmartBack } from '../src/app/ui/hooks/useSmartBack';
import { ChevronRight, Icon, Minus, Pencil } from '../src/app/ui/icons';
import { GRADE_LABELS } from '../src/shared/constants';
import { previewGrade, type PreviewSrs, type Quality } from '../src/shared/srs';
import type { SrsStatus } from '../src/shared/types';
import {
  FakeElement,
  installFakeDom,
  reactProps,
  recordDocumentListeners,
} from './helpers/fakeDom';
import { code } from './helpers/staticImports';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOKENS_CSS = readFileSync(join(ROOT, 'src/app/ui/tokens.css'), 'utf8');

function svgTags(html: string): string[] {
  return html.match(/<svg[^>]*>/g) ?? [];
}

describe('Card', () => {
  it('is a div on the surface by default, with the section/article element on request', () => {
    expect(renderToStaticMarkup(<Card>x</Card>)).toBe('<div class="k-card">x</div>');
    expect(renderToStaticMarkup(<Card as="section">x</Card>)).toMatch(/^<section class="k-card">/);
    expect(renderToStaticMarkup(<Card as="article">x</Card>)).toMatch(/^<article class="k-card">/);
  });

  it('maps padding and elevation onto modifier classes and forwards className', () => {
    const html = renderToStaticMarkup(
      <Card padding="lg" elevated className="extra">
        x
      </Card>,
    );
    expect(html).toContain('class="k-card k-card--lg k-card--elevated extra"');
    expect(renderToStaticMarkup(<Card padding="none">x</Card>)).toContain('k-card--flush');
    // Nested cards step up automatically in CSS.
    expect(TOKENS_CSS).toMatch(/\.k-card--elevated,\s*\.k-card \.k-card \{/);
  });
});

describe('Stack', () => {
  it('is a flex column with a 12px gap by default', () => {
    expect(renderToStaticMarkup(<Stack>x</Stack>)).toBe(
      '<div class="k-stack k-stack--gap-3">x</div>',
    );
  });

  it('exposes direction, gap, alignment and wrapping as classes', () => {
    const html = renderToStaticMarkup(
      <Stack direction="row" gap={2} align="center" justify="between" wrap as="ul">
        <li>x</li>
      </Stack>,
    );
    expect(html).toBe(
      '<ul class="k-stack k-stack--row k-stack--gap-2 k-stack--align-center k-stack--justify-between k-stack--wrap"><li>x</li></ul>',
    );
    for (const gap of [1, 2, 3, 4, 6, 8]) expect(TOKENS_CSS).toContain(`.k-stack--gap-${gap} {`);
  });
});

describe('Badge', () => {
  it('a count is neutral by default — never the danger tint', () => {
    const html = renderToStaticMarkup(<Badge count={3} />);
    expect(html).toContain('k-badge--neutral');
    expect(html).not.toContain('danger');
    expect(html).toContain('<span class="k-badge__count">3</span>');
  });

  it('renders nothing for a zero count without text, and caps at 99+', () => {
    expect(renderToStaticMarkup(<Badge count={0} />)).toBe('');
    expect(renderToStaticMarkup(<Badge count={0}>due</Badge>)).toContain('k-badge');
    expect(formatBadgeCount(120)).toBe('99+');
    expect(formatBadgeCount(7)).toBe('7');
  });

  it('variants and sizes are classes; the star variant draws a filled lucide star', () => {
    expect(renderToStaticMarkup(<Badge variant="danger">x</Badge>)).toContain('k-badge--danger');
    expect(renderToStaticMarkup(<Badge size="sm">x</Badge>)).toContain('k-badge--sm');
    const star = renderToStaticMarkup(<Badge variant="star">A-game</Badge>);
    const [tag] = svgTags(star);
    expect(tag).toContain('lucide-star');
    expect(tag).toContain('fill="currentColor"');
    expect(tag).toContain('aria-hidden="true"');
  });

  it('takes an accessible name for count-only badges', () => {
    const html = renderToStaticMarkup(<Badge count={4} label="4 due" />);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="4 due"');
  });

  it('PriorityBadge (follow-up B3): ★ A-game / B-game / nothing — the words are the name', () => {
    const one = renderToStaticMarkup(<PriorityBadge priority={1} />);
    expect(one).toMatch(/^<span class="k-badge k-badge--star k-badge--sm"><svg[^>]*lucide-star/);
    expect(one).toMatch(/<\/svg>A-game<\/span>$/);
    expect(one).not.toContain('role=');
    expect(renderToStaticMarkup(<PriorityBadge priority={2} size="md" className="x" />)).toBe(
      '<span class="k-badge k-badge--neutral k-badge--md x">B-game</span>',
    );
    for (const none of [null, undefined, 0, 3]) {
      expect(renderToStaticMarkup(<PriorityBadge priority={none} />)).toBe('');
    }
    expect(PRIORITY_NAMES[1]).toBe('A-game');
  });
});

describe('PageHeader', () => {
  it('renders the back control on the left with an accessible name', () => {
    const html = renderToStaticMarkup(<PageHeader title="Settings" back={{ onBack: () => {} }} />);
    const backIdx = html.indexOf('k-pagehead__back');
    const titleIdx = html.indexOf('k-pagehead__title');
    expect(backIdx).toBeGreaterThan(-1);
    expect(backIdx).toBeLessThan(titleIdx);
    expect(html).toContain(
      '<button type="button" class="k-iconbtn k-pagehead__back" aria-label="Back">',
    );
    expect(html).toContain('lucide-chevron-left');
    expect(html).toContain('<h1 class="k-pagehead__title">Settings</h1>');
  });

  it('a custom label and a router destination (Link) both work', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <PageHeader title="Inbox note" back={{ to: '/inbox', label: 'Back to inbox' }} />
      </MemoryRouter>,
    );
    expect(html).toMatch(
      /<a class="k-iconbtn k-pagehead__back" aria-label="Back to inbox" href="\/inbox"[^>]*>/,
    );
  });

  it('has no back control by default, renders subtitle and the right slot', () => {
    const html = renderToStaticMarkup(
      <PageHeader title="Today" subtitle="Monday" right={<span id="r" />} search={false} />,
    );
    expect(html).not.toContain('k-pagehead__back');
    expect(html).toContain('<p class="k-pagehead__subtitle">Monday</p>');
    expect(html).toContain('<div class="k-pagehead__right"><span id="r"></span></div>');
  });

  it('ends with the magnifier (SPEC §7 "Search"), after the page’s own actions', () => {
    const magnifier = '<button type="button" class="k-iconbtn" aria-label="Search" title="Search">';
    const own = renderToStaticMarkup(<PageHeader title="Today" right={<span id="r" />} />);
    expect(own).toContain(`<div class="k-pagehead__right"><span id="r"></span>${magnifier}`);
    expect(own).toMatch(/lucide-search[\s\S]*<\/button><\/div><\/header>$/);
    // Without actions too, and over a page that carries its own heading.
    for (const head of [<PageHeader title="Inbox" />, <PageHeader variant="crumb" title="SLX" />]) {
      expect(renderToStaticMarkup(head)).toContain(`<div class="k-pagehead__right">${magnifier}`);
    }
    // A page with a search field of its own has no second way in.
    const none = renderToStaticMarkup(<PageHeader title="Library" search={false} />);
    expect(none).not.toContain('k-pagehead__right');
    const screen = (search?: boolean): string =>
      renderToStaticMarkup(
        <Screen title="Library" search={search}>
          x
        </Screen>,
      );
    expect(screen(false)).not.toContain('aria-label="Search"');
    expect(screen()).toContain(magnifier);
  });

  it('the magnifier opens the search, empty', () => {
    const button = [...elementsOf(PageHeader({ title: 'Inbox' }))].find(
      (el) => el.props.label === 'Search',
    );
    closeSearch();
    (button?.props.onClick as () => void)();
    expect(getSearch()).toEqual({ open: true, query: '', top: 0 });
    closeSearch();
  });

  it('the crumb variant is a context line, not a heading', () => {
    const html = renderToStaticMarkup(<PageHeader variant="crumb" title="Half guard" />);
    expect(html).toContain('k-pagehead--crumb');
    expect(html).toContain('<p class="k-pagehead__crumb">Half guard</p>');
    expect(html).not.toContain('<h1');
  });

  it('Screen delegates its header (title + back) to PageHeader', () => {
    const html = renderToStaticMarkup(
      <Screen title="Settings" back={{ onBack: () => {} }}>
        body
      </Screen>,
    );
    expect(html).toMatch(/^<main class="k-screen"><header class="k-pagehead">/);
    expect(html).toContain('aria-label="Back"');
    expect(renderToStaticMarkup(<Screen>body</Screen>)).toBe('<main class="k-screen">body</main>');
  });
});

describe('Field', () => {
  it('wraps label, control and hint', () => {
    const html = renderToStaticMarkup(
      <Field label="Name" hint="Shown in the graph" htmlFor="name">
        <input id="name" />
      </Field>,
    );
    expect(html).toContain('<label class="k-field__label" for="name">Name</label>');
    expect(html).toContain('<p class="k-field__hint">Shown in the graph</p>');
  });

  it('an error replaces the hint, is announced and tints the field', () => {
    const html = renderToStaticMarkup(
      <Field label="Name" hint="h" error="Required">
        <input />
      </Field>,
    );
    expect(html).toContain('k-field--error');
    expect(html).toContain('<p class="k-field__error" role="alert">Required</p>');
    expect(html).not.toContain('k-field__hint');
    // No htmlFor → a plain div, never an orphan <label>.
    expect(html).toContain('<div class="k-field__label">Name</div>');
  });
});

describe('Reveal', () => {
  it('hidden: content is aria-hidden + inert under a masked veil with a Reveal button', () => {
    const html = renderToStaticMarkup(
      <Reveal revealed={false}>
        <p>answer</p>
      </Reveal>,
    );
    expect(html).toContain('k-reveal--hidden');
    expect(html).toMatch(
      /<div class="k-reveal__content k-reveal__content--masked"[^>]*aria-hidden="true"[^>]*inert=""/,
    );
    expect(html).toContain('--reveal-blur:14px');
    expect(html).toContain('<button type="button" class="k-reveal__veil">');
    expect(html).toContain('<span class="k-reveal__cta">Reveal</span>');
    expect(html).toContain('<p>answer</p>');
    expect(REVEAL_MASK_BLUR).toBe(14);
    expect(REVEAL_ENTER_BLUR).toBe(8);
  });

  it('takes a custom label and blur', () => {
    const html = renderToStaticMarkup(
      <Reveal revealed={false} label="Show answer" blur={20}>
        x
      </Reveal>,
    );
    expect(html).toContain('>Show answer<');
    expect(html).toContain('--reveal-blur:20px');
  });

  it('revealed: no veil, no aria-hidden, the content enters from opacity 0 + blur', () => {
    const html = renderToStaticMarkup(
      <Reveal revealed>
        <p>answer</p>
      </Reveal>,
    );
    expect(html).toContain('k-reveal--shown');
    expect(html).not.toContain('k-reveal__veil');
    expect(html).not.toContain('aria-hidden');
    expect(html).not.toContain('inert');
    expect(html).toContain('<p>answer</p>');
    expect(html).toMatch(/opacity:\s*0/);
    expect(html).toContain('blur(8px)');
  });

  it('the CSS mask is a real one: blur + contrast crush, unselectable, untappable', () => {
    const rule = /\.k-reveal__content--masked \{([^}]*)\}/.exec(TOKENS_CSS)?.[1] ?? '';
    expect(rule).toContain('filter: blur(var(--reveal-blur)) contrast(0.6)');
    expect(rule).toContain('user-select: none');
    expect(rule).toContain('pointer-events: none');
  });
});

describe('MasteryGlyph', () => {
  const STATUSES: readonly SrsStatus[] = ['new', 'learning', 'reviewing', 'mastered', 'due'];

  it('is one stop per status, filled to its level, named "Mastery: <status>"', () => {
    for (const status of STATUSES) {
      const html = renderToStaticMarkup(<MasteryGlyph status={status} />);
      expect(html).toContain(
        `<i class="k-stop" data-level="${STATUS_LEVEL[status]}" aria-hidden="true"></i>`,
      );
      expect(html).toContain(`aria-label="Mastery: ${status}"`);
      expect(html).toContain('role="img"');
      expect(html).toContain(`k-mastery--${status}`);
      expect(TOKENS_CSS).toContain(`.k-mastery--${status} {\n  color: var(--m-${status});`);
    }
    // The level is the fill: every status but due has its own.
    expect(STATUS_LEVEL).toEqual({ new: 0, learning: 1, reviewing: 2, mastered: 3, due: 3 });
    for (const level of [1, 2, 3]) {
      expect(TOKENS_CSS).toContain(
        `.k-stop[data-level='${level}'] {\n  --lvl: var(--level-${level});`,
      );
    }
  });

  it('a due card keeps how well it is known when the caller says so; other statuses carry their own', () => {
    expect(renderToStaticMarkup(<MasteryGlyph status="due" level={1} />)).toContain(
      'data-level="1"',
    );
    expect(renderToStaticMarkup(<MasteryGlyph status="mastered" level={1} />)).toContain(
      'data-level="3"',
    );
  });

  it('has a bigger stop for a row, and can print the status word', () => {
    expect(renderToStaticMarkup(<MasteryGlyph status="due" />)).not.toContain('k-mastery--20');
    const html = renderToStaticMarkup(<MasteryGlyph status="due" size={20} label />);
    expect(html).toContain('k-mastery--20');
    expect(html).toContain('<span class="k-mastery__label">due</span>');
  });

  it('the due pulse is opt-in, due-only, and stops under reduced motion', () => {
    expect(renderToStaticMarkup(<MasteryGlyph status="due" />)).not.toContain('k-mastery--pulse');
    expect(renderToStaticMarkup(<MasteryGlyph status="due" pulse />)).toContain('k-mastery--pulse');
    expect(renderToStaticMarkup(<MasteryGlyph status="new" pulse />)).not.toContain(
      'k-mastery--pulse',
    );
    // Both switches name the element that pulses (the rule used to stop an svg
    // the glyph no longer has).
    const pulsing = /\n(\.k-mastery--pulse [^{]+) \{\n {2}animation: k-pulse/.exec(TOKENS_CSS)?.[1];
    expect(pulsing).toBe('.k-mastery--pulse .k-stop');
    expect(TOKENS_CSS).toContain(`:root[data-reduced-motion] ${pulsing},`);
    const media = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(
      TOKENS_CSS,
    )?.[1];
    expect(media).toContain(`${pulsing},`);
  });
});

describe('tokens.css: 44px hit pads and the chip row', () => {
  it('chips, toggles and toast actions get a ≥44px hit pad', () => {
    for (const selector of [
      '.k-chip--tappable::before',
      '.k-toggle::before',
      '.k-toast__action::before',
    ]) {
      const rule = new RegExp(
        `${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`,
      ).exec(TOKENS_CSS)?.[1];
      expect(rule, `${selector} missing`).toBeDefined();
      expect(rule).toContain("content: ''");
      expect(rule).toContain('position: absolute');
    }
    expect(TOKENS_CSS).toMatch(/\.k-chip--tappable::before \{[^}]*height: 44px/);
    expect(TOKENS_CSS).toMatch(/\.k-toggle::before \{[^}]*inset: -6px -8px/);
  });

  it('segmented options ARE the 44px targets, in a 48px track (A6) — no hit pad needed', () => {
    const rule = (selector: string): string =>
      new RegExp(`\\n${selector.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`).exec(TOKENS_CSS)?.[1] ?? '';
    const px = (body: string, prop: string): number =>
      Number(new RegExp(`(?:^|\\s)${prop}: (\\d+)px;`).exec(body)?.[1] ?? NaN);
    const track = rule('.k-seg');
    const option = rule('.k-seg__opt');
    expect(px(option, 'min-height')).toBeGreaterThanOrEqual(44);
    // The groove's edge is drawn inside it (a hairline in dark, where a groove
    // cut in the page has nothing below it): inset + option + inset, 48px.
    expect(track).toContain('box-shadow: inset 0 0 0 1px light-dark(transparent, var(--border));');
    expect(2 * px(track, 'padding') + px(option, 'min-height')).toBe(48);
    // The pill's corners stay concentric with the track's (radius less the 2px inset).
    expect(option).toContain('border-radius: calc(var(--r-sm) - 2px);');
    expect(TOKENS_CSS).not.toContain('.k-seg__opt::before');
  });

  it('.k-chips snaps horizontally and fades its edges with a mask', () => {
    const rule = /\.k-chips \{([^}]*)\}/.exec(TOKENS_CSS)?.[1] ?? '';
    expect(rule).toContain('scroll-snap-type: x proximity');
    expect(rule).toContain('mask-image: linear-gradient(');
    expect(rule).toContain('overflow-x: auto');
    expect(TOKENS_CSS).toMatch(/\.k-chips > \* \{[^}]*scroll-snap-align: start/);
  });
});

// ─── GradeRow (Phase 2 P2-T6; phase3 spec §3.2 G-1..G-8) ─────────────────────

const GRADE_ROW_TSX = readFileSync(join(ROOT, 'src/app/ui/kit/GradeRow.tsx'), 'utf8');

/** The "kit: GradeRow" block of tokens.css: from its marker to the "phase 3 kit" block (or EOF). */
const PHASE3_KIT_AT = TOKENS_CSS.indexOf('/* phase 3 kit */');
/** The one "phase 4 kit" block (P4-T1), appended after the phase 3 one. */
const PHASE4_KIT_AT = TOKENS_CSS.indexOf('/* phase 4 kit */');
const GRADEROW_CSS = TOKENS_CSS.slice(
  TOKENS_CSS.indexOf('/* kit: GradeRow */'),
  PHASE3_KIT_AT === -1 ? undefined : PHASE3_KIT_AT,
);
/** The one "phase 3 kit" block: from its marker to the "phase 4 kit" block (or EOF). */
const PHASE3_KIT_CSS =
  PHASE3_KIT_AT === -1
    ? ''
    : TOKENS_CSS.slice(PHASE3_KIT_AT, PHASE4_KIT_AT === -1 ? undefined : PHASE4_KIT_AT);
/** The one "phase 4 kit" block: from its marker to the end of the file. */
const PHASE4_KIT_CSS = PHASE4_KIT_AT === -1 ? '' : TOKENS_CSS.slice(PHASE4_KIT_AT);

type AnyElement = ReactElement<Record<string, unknown>>;

/** Every element of a returned tree (hook-free views only — nothing is rendered through). */
function elementsOf(node: ReactNode): AnyElement[] {
  const out: AnyElement[] = [];
  const walk = (n: ReactNode): void => {
    if (Array.isArray(n)) {
      for (const child of n) walk(child as ReactNode);
      return;
    }
    if (!isValidElement(n)) return;
    const el = n as AnyElement;
    out.push(el);
    walk(el.props.children as ReactNode);
  };
  walk(node);
  return out;
}

/** The six `<button>` open tags, in order. */
function gradeButtons(html: string): string[] {
  return html.match(/<button[^>]*class="k-graderow__btn[^"]*"[^>]*>/g) ?? [];
}

/** A declaration block of tokens.css by exact selector ('' when absent). */
function tokenRule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(TOKENS_CSS)?.[1] ?? '';
}

const noop = (): void => undefined;

describe('GradeRow: markup (G-1)', () => {
  it('a labelled group: caps, then six typed buttons with the gap after button 2', () => {
    const html = renderToStaticMarkup(<GradeRow onGrade={noop} enter={false} />);
    expect(html).toMatch(
      new RegExp(`^<div class="k-graderow" role="group" aria-label="${GRADE_ROW_LABEL}">`),
    );
    expect(GRADE_ROW_LABEL).toBe('Grade 0 to 5');
    expect(html).toContain(
      `<div class="k-graderow__caps" aria-hidden="true"><span>${GRADE_CAPS.fail}</span><span>${GRADE_CAPS.pass}</span></div>`,
    );
    expect(GRADE_CAPS).toEqual({ fail: 'Forgot', pass: 'Recalled' });
    const buttons = gradeButtons(html);
    expect(buttons).toHaveLength(6);
    buttons.forEach((tag, q) => {
      expect(tag).toContain('type="button"');
      expect(tag).toContain(`data-q="${q}"`);
    });
    // The gap sits exactly between button 2 and button 3.
    expect(html).toMatch(
      /data-q="2"[^>]*>(?:(?!<button).)*<\/button><span class="k-graderow__gap" aria-hidden="true"><\/span><button[^>]*data-q="3"/,
    );
    expect(html.split('k-graderow__gap').length - 1).toBe(1);
  });

  it('each button: numeral, then its GRADE_LABELS caption (5 = the renamed caption)', () => {
    const html = renderToStaticMarkup(<GradeRow onGrade={noop} enter={false} />);
    for (const q of GRADE_QUALITIES) {
      expect(html).toContain(
        `<span class="k-graderow__num">${q}</span><span class="k-graderow__label">${GRADE_LABELS[q]}</span>`,
      );
    }
    expect(GRADE_LABELS).toHaveLength(6);
    expect(GRADE_QUALITIES).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('tints: 0–2 fail, 3 hard, 4 good, 5 easy', () => {
    expect(GRADE_QUALITIES.map(gradeTint)).toEqual([
      'fail',
      'fail',
      'fail',
      'hard',
      'good',
      'easy',
    ]);
    const buttons = gradeButtons(renderToStaticMarkup(<GradeRow onGrade={noop} enter={false} />));
    buttons.forEach((tag, q) => {
      expect(tag).toContain(`class="k-graderow__btn k-graderow__btn--${gradeTint(q as Quality)}"`);
    });
  });

  it('hints render only when given (and only where they return text); button 4 reads "4 Good → n d"', () => {
    const plain = renderToStaticMarkup(<GradeRow onGrade={noop} enter={false} />);
    expect(plain).not.toContain('k-graderow__hint');
    const html = renderToStaticMarkup(
      <GradeRow onGrade={noop} enter={false} hint={(q) => (q >= 3 ? `→ ${q} d` : null)} />,
    );
    expect(html.split('k-graderow__hint').length - 1).toBe(3);
    const four = /<button[^>]*data-q="4"[^>]*>(.*?)<\/button>/.exec(html)?.[1] ?? '';
    const name = four.replace(/<[^>]+>/g, '');
    expect(name).toMatch(new RegExp(`^4\\s*${GRADE_LABELS[4]}→ 4 d$`));
  });

  it('a custom accessible name; the suggested grade gets the ring class, only it', () => {
    const html = renderToStaticMarkup(
      <GradeRow onGrade={noop} enter={false} ariaLabel="Rate your recall" suggested={4} />,
    );
    expect(html).toContain('role="group" aria-label="Rate your recall"');
    const buttons = gradeButtons(html);
    expect(buttons.filter((b) => b.includes('k-graderow__btn--suggested'))).toHaveLength(1);
    expect(buttons[4]).toContain('k-graderow__btn--suggested');
  });
});

describe('GradeRow: disabled (G-5)', () => {
  it('disables all six; only the pressed one is aria-busy', () => {
    const html = renderToStaticMarkup(<GradeRow onGrade={noop} enter={false} disabled />);
    for (const tag of gradeButtons(html)) expect(tag).toContain('disabled=""');
    expect(html).not.toContain('aria-busy');
    const pressed = renderToStaticMarkup(<GradeRowView onGrade={noop} disabled pressed={4} />);
    const busy = gradeButtons(pressed).filter((b) => b.includes('aria-busy="true"'));
    expect(busy).toHaveLength(1);
    expect(busy[0]).toContain('data-q="4"');
    // Enabled again (a failed write): no busy marker left behind.
    expect(renderToStaticMarkup(<GradeRowView onGrade={noop} pressed={4} />)).not.toContain(
      'aria-busy',
    );
  });
});

describe('GradeRow: press → haptic + grade (G-4)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('confirm (12 ms) iff q ≥ 3 — nothing on 0–2; every press grades once, in order', () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    const graded: Quality[] = [];
    const pressedFirst: Quality[] = [];
    const buttons = elementsOf(
      GradeRowView({
        onGrade: (q) => graded.push(q),
        onPressed: (q) => pressedFirst.push(q),
      }),
    ).filter((el) => el.type === 'button');
    expect(buttons).toHaveLength(6);
    for (const q of GRADE_QUALITIES) {
      vibrate.mockClear();
      const onClick = buttons[q]?.props.onClick;
      if (typeof onClick !== 'function') throw new Error('no onClick');
      (onClick as () => void)();
      if (q >= 3) {
        expect(vibrate, `q ${q}`).toHaveBeenCalledTimes(1);
        expect(vibrate).toHaveBeenCalledWith(HAPTIC_PATTERNS.confirm);
      } else {
        expect(vibrate, `q ${q}`).not.toHaveBeenCalled();
      }
    }
    expect(graded).toEqual([0, 1, 2, 3, 4, 5]);
    expect(pressedFirst).toEqual([0, 1, 2, 3, 4, 5]);
    expect(GRADE_QUALITIES.map(gradeHaptic)).toEqual([
      null,
      null,
      null,
      'confirm',
      'confirm',
      'confirm',
    ]);
  });

  it('haptics: confirm 12 ms and complete 20 ms join the map; the Phase 1 kinds are unchanged', () => {
    expect(HAPTIC_PATTERNS.confirm).toBe(12);
    expect(HAPTIC_PATTERNS.complete).toBe(20);
    expect(HAPTIC_PATTERNS.tick).toBe(10);
    expect(HAPTIC_PATTERNS.success).toEqual([15, 30, 15]);
    expect(HAPTIC_PATTERNS.warn).toEqual([40, 40, 40]);
  });

  it('a disabled row grades nothing and never vibrates', () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    const graded: Quality[] = [];
    const buttons = elementsOf(
      GradeRowView({ onGrade: (q) => graded.push(q), disabled: true }),
    ).filter((el) => el.type === 'button');
    for (const button of buttons) (button.props.onClick as () => void)();
    expect(graded).toEqual([]);
    expect(vibrate).not.toHaveBeenCalled();
  });
});

describe('GradeRow: keys (G-3)', () => {
  const key = (k: string, patch: Partial<GradeKeyEvent> = {}): GradeKeyEvent => ({
    key: k,
    defaultPrevented: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    target: null,
    ...patch,
  });
  const field = (selector: string): EventTarget =>
    ({ matches: (s: string) => s.split(', ').includes(selector) }) as unknown as EventTarget;

  it('digits 0–5 grade; anything else is left alone', () => {
    for (const q of GRADE_QUALITIES) expect(gradeFromKey(key(String(q)), false)).toBe(q);
    for (const k of ['6', '9', 'a', 'Enter', ' ', '1.5', '-1', '']) {
      expect(gradeFromKey(key(k), false), k).toBeNull();
    }
  });

  it('ignored while disabled, when already handled, with Ctrl / Alt / Meta, or from a text field', () => {
    expect(gradeFromKey(key('4'), true)).toBeNull();
    expect(gradeFromKey(key('4', { defaultPrevented: true }), false)).toBeNull();
    expect(gradeFromKey(key('4', { ctrlKey: true }), false)).toBeNull();
    expect(gradeFromKey(key('4', { altKey: true }), false)).toBeNull();
    expect(gradeFromKey(key('4', { metaKey: true }), false)).toBeNull();
    for (const selector of ['input', 'textarea', 'select', '[contenteditable]']) {
      expect(gradeFromKey(key('4', { target: field(selector) }), false), selector).toBeNull();
    }
    // A button (or the document) is not a text field.
    expect(gradeFromKey(key('4', { target: field('button') }), false)).toBe(4);
  });

  it('a row of a type-ahead list is typing: the digit goes on into its search field (review 2026-12-17)', () => {
    const row = (inList: boolean): EventTarget =>
      ({
        matches: () => false,
        closest: (s: string) => (s === `[${TYPEAHEAD_ATTR}]` && inList ? {} : null),
      }) as unknown as EventTarget;
    // The search over a self-test, the map's list beside one: "3" on a result row grades nothing.
    expect(gradeFromKey(key('3', { target: row(true) }), false)).toBeNull();
    expect(gradeFromKey(key('3', { target: row(false) }), false)).toBe(3);
  });

  it('a document CAPTURE listener, only while keyboard !== false (the graph passes false)', () => {
    expect(GRADE_ROW_TSX).toContain(
      "document.addEventListener('keydown', onKey, { capture: true })",
    );
    expect(GRADE_ROW_TSX).toContain(
      "document.removeEventListener('keydown', onKey, { capture: true })",
    );
    expect(GRADE_ROW_TSX).toMatch(/if \(!keyboard\) return;/);
    expect(GRADE_ROW_TSX).toMatch(/keyboard = true,/);
    expect(GRADE_ROW_TSX).toMatch(/e\.preventDefault\(\);\s*e\.stopPropagation\(\);/);
  });

  it('Quality comes from src/shared/srs; the kit never imports a screen', () => {
    expect(GRADE_ROW_TSX).toContain(
      "import { isQuality, type Quality } from '../../../shared/srs';",
    );
    expect(GRADE_ROW_TSX).not.toMatch(/from '[^']*screens\//);
    expect(GRADE_ROW_TSX).not.toMatch(/navigator\.vibrate/);
  });
});

describe('GradeRow: enter (G-7) and focus (G-6)', () => {
  it('rises 8 px and fades in by default; opacity only under reduced motion; none when enter={false}', () => {
    const risen = renderToStaticMarkup(<GradeRow onGrade={noop} />);
    expect(risen).toMatch(/^<div class="k-graderow" role="group"[^>]*style="[^"]*opacity:0/);
    expect(risen).toMatch(/^<div[^>]*style="[^"]*translateY\(8px\)/);
    const reduced = renderToStaticMarkup(
      <MotionConfig reducedMotion="always">
        <GradeRow onGrade={noop} />
      </MotionConfig>,
    );
    expect(reduced).toMatch(/^<div class="k-graderow"[^>]*style="[^"]*opacity:0/);
    expect(reduced).not.toContain('translateY');
    expect(renderToStaticMarkup(<GradeRow onGrade={noop} enter={false} />)).not.toContain('style=');
    expect(GRADE_ROW_TSX).toMatch(/delay: 0\.06/);
    expect(GRADE_ROW_TSX).toContain("tween('base', 'decel')");
  });

  it('autoFocus focuses the row GROUP in an effect, without scrolling — never a grade button', () => {
    expect(GRADE_ROW_TSX).toMatch(/if \(!autoFocus\) return;\s*focusGradeRow\(rootRef\.current\);/);
    expect(GRADE_ROW_TSX).toContain('root?.focus({ preventScroll: true });');
    // No code path hands focus to a button (the Enter that revealed would grade it).
    expect(GRADE_ROW_TSX).not.toMatch(/querySelector[^;]*k-graderow__btn[^;]*\.focus\(/);
    const calls: unknown[] = [];
    focusGradeRow({ focus: (options) => calls.push(options) });
    focusGradeRow(null);
    expect(calls).toEqual([{ preventScroll: true }]);
  });

  it('autoFocus makes the group script-focusable (tabindex -1) and adds no tab stop otherwise', () => {
    const group = (html: string): string => /^<div class="k-graderow"[^>]*>/.exec(html)?.[0] ?? '';
    expect(group(renderToStaticMarkup(<GradeRow onGrade={noop} autoFocus />))).toContain(
      'tabindex="-1"',
    );
    expect(
      group(renderToStaticMarkup(<GradeRow onGrade={noop} autoFocus enter={false} />)),
    ).toContain('tabindex="-1"');
    expect(group(renderToStaticMarkup(<GradeRow onGrade={noop} />))).not.toContain('tabindex');
    // The buttons keep their natural tab order: none is taken out, none jumps ahead.
    expect(renderToStaticMarkup(<GradeRow onGrade={noop} autoFocus />)).not.toMatch(
      /<button[^>]*tabindex/,
    );
  });

  it('LIVE: a mounted autoFocus row focuses its group, never a q < 3 (or any) grade button', async () => {
    const dom = installFakeDom();
    const focused: { el: FakeElement; options: unknown }[] = [];
    const realFocus = FakeElement.prototype.focus;
    FakeElement.prototype.focus = function (this: FakeElement, options?: unknown): void {
      focused.push({ el: this, options });
    };
    try {
      const { createRoot } = await import('react-dom/client');
      for (const enter of [false, true]) {
        focused.length = 0;
        const container = dom.document.createElement('div');
        const root = createRoot(container as unknown as Element);
        await act(async () => {
          root.render(
            <MotionConfig reducedMotion="always">
              <GradeRow onGrade={noop} autoFocus enter={enter} keyboard={false} />
            </MotionConfig>,
          );
        });
        expect(focused, `enter=${enter}`).toHaveLength(1);
        const [{ el, options }] = focused as [{ el: FakeElement; options: unknown }];
        expect(el.getAttribute('class')).toBe('k-graderow');
        expect(el.getAttribute('role')).toBe('group');
        expect(el.getAttribute('data-q')).toBeNull();
        expect(el.tagName).not.toBe('BUTTON');
        expect(options).toEqual({ preventScroll: true });
        await act(async () => {
          root.unmount();
        });
      }
      // Without autoFocus nothing takes focus.
      focused.length = 0;
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      await act(async () => {
        root.render(<GradeRow onGrade={noop} enter={false} keyboard={false} />);
      });
      expect(focused).toEqual([]);
      await act(async () => {
        root.unmount();
      });
    } finally {
      FakeElement.prototype.focus = realFocus;
      dom.uninstall();
    }
  });
});

describe('GradeRow: G-6 activation guard — Enter / Space never grade across the reveal (follow-up A1)', () => {
  const ev = (type: string, key: string, repeat = false): GradeActivationEvent => ({
    type,
    key,
    repeat,
  });

  it('an auto-repeat never presses a grade button; the focused group is left alone', () => {
    for (const key of ['Enter', ' ']) {
      expect(blockGradeActivation(ev('keydown', key, true), new Set(), true), key).toBe(true);
      expect(blockGradeActivation(ev('keydown', key, true), new Set([key]), true), key).toBe(true);
      expect(blockGradeActivation(ev('keydown', key, true), new Set(), false), key).toBe(false);
    }
  });

  it('a release whose press began BEFORE the row mounted is cancelled (Space activates on keyup)', () => {
    const down = new Set<string>();
    expect(blockGradeActivation(ev('keyup', ' '), down, true)).toBe(true);
    expect(blockGradeActivation(ev('keyup', 'Enter'), down, true)).toBe(true);
    // Over the group (not a button) nothing is cancelled — Space may scroll as usual.
    expect(blockGradeActivation(ev('keyup', ' '), down, false)).toBe(false);
  });

  it('a FRESH press after mount works as usual (the learner tabbed to that button)', () => {
    for (const key of ['Enter', ' ']) {
      const down = new Set<string>();
      expect(blockGradeActivation(ev('keydown', key), down, true), key).toBe(false);
      expect(down.has(key)).toBe(true);
      expect(blockGradeActivation(ev('keyup', key), down, true), key).toBe(false);
      expect(down.size).toBe(0);
      // The next release without a press is again a stale one.
      expect(blockGradeActivation(ev('keyup', key), down, true), key).toBe(true);
    }
  });

  it('any other key is never touched (digits belong to the document listener)', () => {
    const down = new Set<string>();
    for (const key of ['4', '0', 'Tab', 'Escape', 'ArrowRight']) {
      for (const type of ['keydown', 'keyup']) {
        expect(blockGradeActivation(ev(type, key, true), down, true), `${type} ${key}`).toBe(false);
      }
    }
    expect(down.size).toBe(0);
    expect([...GRADE_ACTIVATION_KEYS]).toEqual(['Enter', ' ']);
  });

  it('isGradeButtonTarget: only an element inside a .k-graderow__btn', () => {
    const inside = { closest: (s: string) => (s === '.k-graderow__btn' ? {} : null) };
    const outside = { closest: () => null };
    const throwing = {
      closest: () => {
        throw new Error('bad selector');
      },
    };
    expect(isGradeButtonTarget(inside as unknown as EventTarget)).toBe(true);
    expect(isGradeButtonTarget(outside as unknown as EventTarget)).toBe(false);
    expect(isGradeButtonTarget(throwing as unknown as EventTarget)).toBe(false);
    expect(isGradeButtonTarget({} as EventTarget)).toBe(false);
    expect(isGradeButtonTarget(null)).toBe(false);
  });

  it('both roots (enter on / off) wire the guard to the capture-phase key handlers', () => {
    expect(GRADE_ROW_TSX.match(/onKeyDownCapture=\{guardActivation\}/g)).toHaveLength(2);
    expect(GRADE_ROW_TSX.match(/onKeyUpCapture=\{guardActivation\}/g)).toHaveLength(2);
    expect(GRADE_ROW_TSX).toMatch(
      /if \(blockGradeActivation\(e, activationDownRef\.current, onButton\)\) e\.preventDefault\(\);/,
    );
  });

  /** A keyboard event as both the document listener and the React handlers read it. */
  const liveKey = (type: string, key: string, target: unknown, repeat = false) => {
    const calls = { prevented: 0 };
    const e = {
      type,
      key,
      repeat,
      target,
      defaultPrevented: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      isComposing: false,
      preventDefault: () => {
        calls.prevented++;
      },
      stopPropagation: noop,
    };
    return { e, calls };
  };

  it('LIVE: Enter on Reveal, then its auto-repeats and a second Enter — no grade; digit 4 still grades', async () => {
    const dom = installFakeDom();
    const docListeners = recordDocumentListeners(dom.document);
    const focused: FakeElement[] = [];
    const realFocus = FakeElement.prototype.focus;
    FakeElement.prototype.focus = function (this: FakeElement): void {
      focused.push(this);
    };
    vi.stubGlobal('navigator', { vibrate: () => true });
    try {
      const { createRoot } = await import('react-dom/client');
      for (const enter of [false, true]) {
        focused.length = 0;
        docListeners.length = 0;
        const graded: Quality[] = [];
        const container = dom.document.createElement('div');
        const root = createRoot(container as unknown as Element);
        // The row as it mounts right after a keyboard reveal (fine pointer: autoFocus).
        await act(async () => {
          root.render(
            <MotionConfig reducedMotion="always">
              <GradeRow onGrade={(q) => graded.push(q)} autoFocus enter={enter} />
            </MotionConfig>,
          );
        });
        const group = container.byClass('k-graderow');
        if (group === null) throw new Error('no row');
        expect(focused, `enter=${enter}`).toEqual([group]);
        const props = reactProps(group);
        const down = props.onKeyDownCapture as (e: unknown) => void;
        const up = props.onKeyUpCapture as (e: unknown) => void;
        const onDoc = docListeners.find((l) => l.type === 'keydown');
        if (onDoc === undefined) throw new Error('no document keydown listener');
        /** One key event through everything that sees it: the document listener, then the row. */
        const fire = (type: string, key: string, target: unknown, repeat = false) => {
          const { e, calls } = liveKey(type, key, target, repeat);
          if (type === 'keydown') onDoc.listener(e);
          (type === 'keydown' ? down : up)(e);
          return calls.prevented;
        };
        // The revealing Enter is still held (auto-repeat), released, then pressed again —
        // all on the focused GROUP, which has no activation: nothing grades.
        await act(async () => {
          fire('keydown', 'Enter', group, true);
          fire('keydown', 'Enter', group, true);
          fire('keyup', 'Enter', group);
          fire('keydown', 'Enter', group);
          fire('keyup', 'Enter', group);
          fire('keydown', ' ', group);
          fire('keyup', ' ', group);
        });
        expect(graded, `enter=${enter}`).toEqual([]);
        // Were a grade button focused, the stale / repeated keys would be cancelled.
        const blackout = [...group.walk()].find((el) => el.getAttribute('data-q') === '0');
        if (blackout === undefined) throw new Error('no button 0');
        const onBlackout = Object.assign(blackout, {
          closest: (s: string) => (s === '.k-graderow__btn' ? blackout : null),
        });
        expect(fire('keydown', 'Enter', onBlackout, true)).toBe(1);
        expect(fire('keyup', ' ', onBlackout)).toBe(1);
        expect(graded).toEqual([]);
        // Digits still grade through the document listener.
        await act(async () => {
          fire('keydown', '4', group);
        });
        expect(graded, `enter=${enter}`).toEqual([4]);
        await act(async () => {
          root.unmount();
        });
        expect(docListeners.filter((l) => l.type === 'keydown')).toEqual([]);
      }
    } finally {
      FakeElement.prototype.focus = realFocus;
      vi.unstubAllGlobals();
      dom.uninstall();
    }
  });

  it('LIVE: keyboard={false} (the graph RecallCard) installs no document listener — the guard is local', async () => {
    const dom = installFakeDom();
    const docListeners = recordDocumentListeners(dom.document);
    try {
      const { createRoot } = await import('react-dom/client');
      const graded: Quality[] = [];
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      await act(async () => {
        root.render(<GradeRow onGrade={(q) => graded.push(q)} enter={false} keyboard={false} />);
      });
      // (React DOM's own `selectionchange` listener aside.)
      expect(docListeners.filter((l) => l.type === 'keydown')).toEqual([]);
      const group = container.byClass('k-graderow');
      if (group === null) throw new Error('no row');
      // No tab stop and no script focus without autoFocus (the graph manages its own focus).
      expect(group.getAttribute('tabindex')).toBeNull();
      // A digit reaching the row is not the row's to claim: only Enter / Space are guarded.
      const { e, calls } = liveKey('keydown', '4', group);
      (reactProps(group).onKeyDownCapture as (e: unknown) => void)(e);
      expect(calls.prevented).toBe(0);
      expect(graded).toEqual([]);
      await act(async () => {
        root.unmount();
      });
    } finally {
      dom.uninstall();
    }
    const recallCard = readFileSync(
      join(ROOT, 'src/app/screens/graph/learn/RecallCard.tsx'),
      'utf8',
    );
    expect(recallCard).toMatch(/<GradeRow[^>]*keyboard=\{false\}/);
  });
});

describe('Field: a live region with nothing to say takes no room (2026-12-29)', () => {
  it('stays mounted, 0 px high, and gives the gap back', () => {
    // The editor's Name had 24 px under it where every other field has 16. Never
    // `display: none`: a region that appears with its words is not announced.
    expect(TOKENS_CSS).toMatch(
      /\.k-field \{[^}]*gap: var\(--sp-2\);[^}]*\}[\s\S]*\.k-field > \[role='status'\]:empty \{\s*margin-top: calc\(var\(--sp-2\) \* -1\);\s*\}/,
    );
  });
});

describe('GradeRow: the one tokens.css block (G-1, G-2, G-8)', () => {
  /** A narrow row's step: the caption, and the interval under it with the same sizes. */
  const CAPTION_AND = (body: RegExp): RegExp =>
    new RegExp(`\\.k-graderow__label,\\s*\\.k-graderow__hint \\{\\s*${body.source}\\s*\\}`);

  it('exactly one "kit: GradeRow" block, after every earlier kit block (only "phase 3 kit" follows)', () => {
    expect(TOKENS_CSS.split('/* kit: GradeRow */').length - 1).toBe(1);
    expect(TOKENS_CSS.split('k-graderow__btn {').length - 1).toBe(1);
    expect(TOKENS_CSS.indexOf('/* kit: GradeRow */')).toBeGreaterThan(
      TOKENS_CSS.indexOf('.k-passwrap__eye {'),
    );
    // Nothing of the grade row lives outside its block.
    expect(TOKENS_CSS.slice(0, TOKENS_CSS.indexOf('/* kit: GradeRow */'))).not.toContain(
      'k-graderow',
    );
  });

  it('60 px tall, ≥ 44 px wide buttons in a 3 · gap · 3 grid', () => {
    const btn = tokenRule('.k-graderow__btn');
    expect(btn).toContain('min-height: 60px;');
    expect(btn).toContain('min-width: 44px;');
    expect(tokenRule('.k-graderow__caps,\n.k-graderow__btns')).toContain(
      'grid-template-columns: repeat(3, 1fr) var(--sp-3) repeat(3, 1fr);',
    );
  });

  it('follow-up B1: a phone-width row tightens its gaps and captions so "Blackout" fits its button', () => {
    // The row is the container the narrow rules query (its own width, not the viewport's).
    expect(tokenRule('.k-graderow')).toContain('container: k-graderow / inline-size;');
    const under400 =
      /@container k-graderow \(width < 400px\) \{([\s\S]*?)\n\}/.exec(GRADEROW_CSS)?.[1] ?? '';
    const under356 =
      /@container k-graderow \(width < 356px\) \{([\s\S]*?)\n\}/.exec(GRADEROW_CSS)?.[1] ?? '';
    // Caps and buttons keep ONE grid (captions stay centred over their three buttons).
    expect(under400).toMatch(/\.k-graderow__caps,\s*\.k-graderow__btns \{\s*column-gap: 3px;\s*\}/);
    expect(under400).toMatch(CAPTION_AND(/letter-spacing: -0\.02em;/));
    expect(under356).toMatch(CAPTION_AND(/font-size: 11px;/));
    // Nothing narrow touches the size floor, the 2 | 3 gap column or the grid template.
    for (const block of [under400, under356]) {
      expect(block).not.toMatch(/min-height|min-width|grid-template-columns|\.k-graderow__gap/);
    }

    // The arithmetic the rules are sized by (chromium, Inter 4: "Blackout" advances 4.075 em
    // at 400, -0.02em takes 8 × 0.02 em). Button = (row − gap column − 6 gaps) / 6; the label
    // must clear the 1 px borders by ≥ 2 px a side at the 360 / 390 px rows (328 / 358 px).
    const gapColumn = 12; // var(--sp-3)
    const blackout = (px: number, trackingEm: number): number => px * (4.075 + 8 * trackingEm);
    const layout = (row: number) => {
      const narrow = row < 400;
      const gap = narrow ? 3 : 6;
      const button = (row - gapColumn - 6 * gap) / 6;
      const label = blackout(row < 356 ? 11 : 12, narrow ? -0.02 : 0);
      return { button, clearance: (button - 2 - label) / 2 };
    };
    for (const row of [328, 358, 400, 560]) {
      const { button, clearance } = layout(row);
      expect(button, `row ${row}`).toBeGreaterThanOrEqual(44);
      expect(clearance, `row ${row}`).toBeGreaterThanOrEqual(2);
    }
    // The defect it fixes: at 6 px gaps and 12 px the 328 / 358 px rows had no clearance.
    const before = (row: number): number => ((row - gapColumn - 36) / 6 - 2 - blackout(12, 0)) / 2;
    expect(before(328)).toBeLessThan(0);
    expect(before(358)).toBeLessThan(2);
  });

  it('B23: a 320 px phone’s row (286 / 288 px) takes one more step — 44 px buttons, "Blackout" 2 px clear', () => {
    // Below 328 px the 356-step row overflowed: six 44 px floors + the 12 px
    // gap column + six 3 px gaps = 294 px > 288 (Review, the self-test at
    // 320) or 286 (the graph's recall card), and "Blackout" at 11 px
    // (43 px) crossed its 38 px of room. The step tightens the gaps to 2 px,
    // the 2 | 3 gap column to 8 px (still 4× a gap) and the caption to
    // 10 px / -0.04em — never the 48 / 44 px size floor.
    const under328 =
      /@container k-graderow \(width < 328px\) \{([\s\S]*?)\n\}/.exec(GRADEROW_CSS)?.[1] ?? '';
    expect(under328).toMatch(
      /\.k-graderow__caps,\s*\.k-graderow__btns \{\s*grid-template-columns: repeat\(3, 1fr\) var\(--sp-2\) repeat\(3, 1fr\);\s*column-gap: 2px;\s*\}/,
    );
    expect(under328).toMatch(CAPTION_AND(/font-size: 10px;\s*letter-spacing: -0\.04em;/));
    expect(under328).not.toMatch(/min-height|min-width/);
    // It comes after the 356 step, so it wins over it at equal specificity.
    expect(GRADEROW_CSS.indexOf('(width < 328px)')).toBeGreaterThan(
      GRADEROW_CSS.indexOf('(width < 356px)'),
    );

    // The arithmetic, every step: gap column, gaps, caption size and tracking by row width.
    const blackout = (px: number, trackingEm: number): number => px * (4.075 + 8 * trackingEm);
    const layout = (row: number) => {
      const gapColumn = row < 328 ? 8 : 12;
      const gap = row < 328 ? 2 : row < 400 ? 3 : 6;
      const button = (row - gapColumn - 6 * gap) / 6;
      const label = blackout(
        row < 328 ? 10 : row < 356 ? 11 : 12,
        row < 328 ? -0.04 : row < 400 ? -0.02 : 0,
      );
      return { button, clearance: (button - 2 - label) / 2 };
    };
    for (const row of [284, 286, 288, 300, 327, 328, 358, 400, 560]) {
      const { button, clearance } = layout(row);
      expect(button, `row ${row}`).toBeGreaterThanOrEqual(44);
      expect(clearance, `row ${row}`).toBeGreaterThanOrEqual(2);
    }
    // The defect: the 356 step at a 288 / 286 px row — buttons under the 44 px floor
    // (so the grid overflows the row), and no clearance for the 11 px caption.
    const old = (row: number) => {
      const button = (row - 12 - 6 * 3) / 6;
      return { button, clearance: (Math.max(44, button) - 2 - blackout(11, -0.02)) / 2 };
    };
    for (const row of [286, 288]) {
      expect(old(row).button, `row ${row}`).toBeLessThan(44);
      expect(old(row).clearance, `row ${row}`).toBeLessThan(2);
    }
  });

  it('L and XL text: the caption is capped at 13 px on rows under 452 px, so "Blackout" stays in its button', () => {
    // The caption is rem-sized (0.75rem: 12 / 13.5 / 15 px at M / L / XL).
    // Measured in Chromium (2026-10-09), "Blackout" at 15 px crossed its
    // button by 2 px at 390 XL (row 358); above 400 px the gaps go back to
    // 6 px, so XL crossed it again on 432–458 px phones (rows 400–426, an
    // iPhone 16 Pro Max is 408). The 452 step caps the label at 13 px: M is
    // unchanged, L and XL shrink to it; it comes before the narrower steps,
    // so their fixed 11 / 10 px win below 356.
    const under452 =
      /@container k-graderow \(width < 452px\) \{([\s\S]*?)\n\}/.exec(GRADEROW_CSS)?.[1] ?? '';
    // The interval under it stops at 12 px: four digits are wider than "Blackout".
    expect(code(under452, 'tokens.css').trim()).toMatch(
      /^\.k-graderow__label \{\s*font-size: min\(var\(--fs-caption\), 13px\);\s*\}\s*\.k-graderow__hint \{\s*font-size: min\(var\(--fs-caption\), 12px\);\s*\}$/,
    );
    expect(GRADEROW_CSS.indexOf('(width < 452px)')).toBeLessThan(
      GRADEROW_CSS.indexOf('(width < 400px)'),
    );
    const blackout = (px: number, trackingEm: number): number => px * (4.075 + 8 * trackingEm);
    const clearance = (row: number, scale: number, capped: boolean): number => {
      const gap = row < 400 ? 3 : 6;
      const tracking = row < 400 ? -0.02 : 0;
      const caption = 12 * scale;
      const size = capped && row < 452 ? Math.min(caption, 13) : caption;
      const button = (row - 12 - 6 * gap) / 6;
      return (button - 2 - blackout(size, tracking)) / 2;
    };
    for (const scale of [1, 1.125, 1.25]) {
      for (const row of [356, 358, 380, 399, 400, 408, 416, 426, 440, 451, 452, 480, 560]) {
        expect(clearance(row, scale, true), `scale ${scale} row ${row}`).toBeGreaterThan(0.5);
      }
    }
    // Without the cap, XL overflowed at 390 and at an iPhone 16 Pro Max (the defects).
    expect(clearance(358, 1.25, false)).toBeLessThan(0);
    expect(clearance(408, 1.25, false)).toBeLessThan(0);
  });

  it('an interval stays on one line, inside its button, from 320 px up at every text size (2026-12-29)', () => {
    const hint = [...GRADEROW_CSS.matchAll(/\.k-graderow__hint \{([^}]*)\}/g)]
      .map((m) => m[1])
      .join('');
    expect(hint).toContain('white-space: nowrap;');
    // Tabular figures are for numbers that change in place; these cost 4 px in 50.
    expect(hint).not.toMatch(/tabular-nums|overflow-wrap/);
    // The arithmetic (Chromium, Inter 4): what "→ 118 d", "→ 296 d" and "→ 2888 d" (the widest
    // figures of four) advance at 1 em, less the tracking of the step.
    const advances = { '→ 118 d': 3.61, '→ 296 d': 4.02, '→ 2888 d': 4.65 };
    const room = (
      row: number,
      scale: number,
    ): { size: number; tracking: number; button: number } => {
      const gap = row < 328 ? 2 : row < 400 ? 3 : 6;
      const size = row < 328 ? 10 : row < 356 ? 11 : Math.min(12 * scale, row < 452 ? 12 : 99);
      const tracking = row < 328 ? -0.04 : row < 400 ? -0.02 : 0;
      return { size, tracking, button: (row - (row < 328 ? 8 : 12) - 6 * gap) / 6 };
    };
    for (const scale of [1, 1.125, 1.25]) {
      for (const row of [286, 288, 328, 358, 380, 408, 440, 560]) {
        for (const [text, em] of Object.entries(advances)) {
          const { size, tracking, button } = room(row, scale);
          const width = size * (em + text.length * tracking);
          expect(width, `${text}, row ${row}, scale ${scale}`).toBeLessThan(button);
        }
      }
    }
  });

  it('B24: the row GROUP has its own focus ring — the kit ring, with the buttons’ corners', () => {
    // A keyboard reveal focuses the group (G-6). The global :focus-visible
    // drew a 4 px-cornered ring around it; the row's own rule keeps the kit
    // ring (2 px --outline, 2 px out, as on its buttons) with their radius.
    const ring = tokenRule('.k-graderow:focus-visible');
    expect(ring).toContain('outline: 2px solid var(--outline);');
    expect(ring).toContain('outline-offset: 2px;');
    const corner = /border-radius: ([^;]+);/.exec(tokenRule('.k-graderow__btn'))?.[1] ?? '';
    expect(corner).toBe('var(--r-sm)');
    expect(ring).toContain(`border-radius: ${corner};`);
    // In the one GradeRow block, like every grade-row rule.
    expect(GRADEROW_CSS).toContain('\n.k-graderow:focus-visible {');
    expect(tokenRule(':focus-visible')).toContain('border-radius: 4px;');
  });

  it('follow-up B6: the preview caption is caption-size --text-2 (never a fill, never the accent)', () => {
    const note = tokenRule('.k-graderow__note');
    expect(note).toContain('font-size: var(--fs-caption);');
    expect(note).toContain('color: var(--text-2);');
    expect(note).not.toMatch(/accent|background/);
  });

  it('tints are class-driven tokens; 5 is the row’s one fill, in --positive with its own ink', () => {
    // A tint of its own ground each, no outline: space and surface steps separate.
    for (const [tone, token, part] of [
      ['fail', '--danger', 14],
      ['hard', '--warning', 16],
      ['good', '--positive', 18],
    ] as const) {
      const rule = tokenRule(`.k-graderow__btn--${tone}`);
      expect(rule, tone).toContain(
        `background: color-mix(in oklab, var(${token}) ${part}%, var(--surface));`,
      );
      expect(rule, tone).not.toContain('border');
      expect(tokenRule(`.k-graderow__btn--${tone} .k-graderow__num`), tone).toContain(
        `color: var(${token});`,
      );
    }
    const easy = tokenRule('.k-graderow__btn--easy');
    expect(easy).toContain('background: var(--positive);');
    expect(easy).toContain('color: var(--on-positive);');
    // The AI's suggestion is a ring of ink: information, not "needs you now".
    expect(tokenRule('.k-graderow__btn--suggested')).toContain(
      'box-shadow: 0 0 0 2px var(--text-1);',
    );
    // The fill is --positive, never the accent: the one filled button is untouched.
    expect(GRADEROW_CSS).not.toMatch(/background:\s*var\(--accent\)/);
    const fills = [
      ...GRADEROW_CSS.matchAll(/\n([^{}\n]+) \{[^}]*\bbackground: var\(--positive\)/g),
    ];
    expect(fills.map((m) => m[1])).toEqual(['.k-graderow__btn--easy']);
  });

  it('--on-positive reads at 4.5:1 on the --positive fill in BOTH themes', () => {
    const value = (name: string): string =>
      new RegExp(`^\\s*${name}\\s*:\\s*([^;]+);`, 'm').exec(TOKENS_CSS)?.[1] ?? '';
    const pair = (expr: string): [string, string] => {
      const m = /^light-dark\((oklch\([^)]*\)),\s*(oklch\([^)]*\))\)$/.exec(expr.trim());
      if (m === null) throw new Error(`not a light-dark oklch pair: ${expr}`);
      return [m[1] ?? '', m[2] ?? ''];
    };
    const [fgLight, fgDark] = pair(value('--on-positive'));
    const [bgLight, bgDark] = pair(value('--positive'));
    const ratio = (fg: string, bg: string): number =>
      contrastRatio(cssColorToLegacy(fg) ?? '', cssColorToLegacy(bg) ?? '') ?? 0;
    expect(ratio(fgLight, bgLight)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(fgDark, bgDark)).toBeGreaterThanOrEqual(4.5);
    // --on-accent would fail on the dark fill: that is why the token exists.
    expect(ratio(value('--on-accent'), bgDark)).toBeLessThan(4.5);
  });

  it('press = scale .97 over --dur-instant; no transform under either reduced-motion switch', () => {
    expect(tokenRule('.k-graderow__btn')).toContain(
      'transition: transform var(--dur-instant) var(--ease-out);',
    );
    expect(tokenRule('.k-graderow__btn:active:not(:disabled)')).toContain(
      'transform: scale(0.97);',
    );
    expect(GRADEROW_CSS).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.k-graderow__btn:active:not\(:disabled\) \{\s*transform: none;/,
    );
    expect(GRADEROW_CSS).toMatch(
      /:root\[data-reduced-motion\] \.k-graderow__btn:active:not\(:disabled\) \{\s*transform: none;/,
    );
  });
});

// ─── Follow-up B2: the icon button's disabled state ─────────────────────────

describe('IconButton kit rule: :disabled (follow-up B2)', () => {
  it('a disabled .k-iconbtn recedes (opacity + not-allowed), like .k-btn:disabled', () => {
    // `aria-disabled` too: a stepper at its bound, which keeps its focus (2026-12-29).
    const disabled = tokenRule(".k-iconbtn:disabled,\n.k-iconbtn[aria-disabled='true']");
    expect(disabled).toContain('opacity: 0.45;');
    expect(disabled).toContain('cursor: not-allowed;');
    expect(tokenRule('.k-btn:disabled')).toContain('opacity: 0.45;');
  });

  it('a disabled one never plays the press (scale / fill / ink) either', () => {
    expect(tokenRule('.k-iconbtn:active')).toBe('');
    const press = tokenRule(".k-iconbtn:active:not(:disabled, [aria-disabled='true'])");
    expect(press).toContain('transform: scale(0.9);');
    expect(press).toContain('background: var(--raise);');
  });
});

// ─── Phase 3 P3-T3: the interval-preview slot ────────────────────────────────

/** A card graded once, due again in ten days, reviewed at `now` (not due, graded today). */
const NOW_ISO = '2026-09-25T12:00:00.000Z';
const REVIEWED_TODAY: PreviewSrs = {
  ease_factor: 2.5,
  interval_days: 3,
  repetitions: 1,
  next_review: '2026-10-05T12:00:00.000Z',
  last_review: NOW_ISO,
};
/** The same card, due (next_review in the past), last advanced on an earlier day: it advances. */
const DUE_REPS_1: PreviewSrs = {
  ...REVIEWED_TODAY,
  next_review: '2026-09-20T12:00:00.000Z',
  last_review: '2026-09-17T12:00:00.000Z',
};

/** The `<span class="k-graderow__hint" …>` of button q ('' when absent). */
function hintSpan(html: string, q: number): string {
  const button = new RegExp(`<button[^>]*data-q="${q}"[^>]*>(.*?)</button>`).exec(html)?.[1] ?? '';
  return /<span class="k-graderow__hint"[^>]*>[^<]*<\/span>/.exec(button)?.[0] ?? '';
}

describe('GradeRow: the interval-preview slot (P3-T3)', () => {
  it('gradeHintSlot: text or a preview → { text, title "Preview: …", description }; null / undefined / "" → no slot', () => {
    expect(GRADE_PREVIEW_PREFIX).toBe('Preview: ');
    expect(gradeHintSlot('→ 3 d')).toEqual({
      text: '→ 3 d',
      title: 'Preview: → 3 d',
      description: 'Preview: → 3 d',
    });
    expect(gradeHintSlot({ short: 'logged only', label: 'logged only, reviewed today' })).toEqual({
      text: 'logged only',
      title: 'Preview: logged only, reviewed today',
      description: 'Preview: logged only, reviewed today',
    });
    // Follow-up B6: a preview with its interval is SAID in words, pluralised.
    expect(gradeHintSlot({ short: '→ 3 d', label: '→ 3 d', intervalDays: 3 })).toEqual({
      text: '→ 3 d',
      title: 'Preview: → 3 d',
      description: 'Preview: next review in 3 days',
    });
    expect(gradeHintSlot({ short: '→ 1 d', label: '→ 1 d', intervalDays: 1 })?.description).toBe(
      'Preview: next review in 1 day',
    );
    expect(gradeHintSlot(previewGrade(REVIEWED_TODAY, 4, NOW_ISO))?.description).toBe(
      'Preview: logged only, reviewed today',
    );
    expect(gradeHintSlot(null)).toBeNull();
    expect(gradeHintSlot(undefined)).toBeNull();
    expect(gradeHintSlot('')).toBeNull();
    expect(gradeHintSlot({ short: '', label: 'x' })).toBeNull();
  });

  it('follow-up B6: one visible caption, and each button is described by its hidden spoken preview', () => {
    const plain = renderToStaticMarkup(<GradeRow onGrade={noop} enter={false} />);
    expect(plain).not.toContain('k-graderow__note');
    expect(plain).not.toContain('aria-describedby');
    expect(plain).not.toContain('k-graderow__desc');

    const html = renderToStaticMarkup(
      <GradeRowView
        onGrade={noop}
        idBase="r7"
        hint={(q) => previewGrade(DUE_REPS_1, q, NOW_ISO)}
      />,
    );
    expect(GRADE_PREVIEW_NOTE).toBe('Preview: next review if you pick that grade');
    // Once, after the buttons (not inside any of them).
    expect(html.split('<p class="k-graderow__note">')).toHaveLength(2);
    expect(html).toMatch(
      /<\/button><\/div><p class="k-graderow__note">Preview: next review if you pick that grade<\/p>/,
    );
    for (const q of GRADE_QUALITIES) {
      const id = gradeDescriptionId('r7', q);
      expect(gradeButtons(html)[q]).toContain(`aria-describedby="${id}"`);
      // `hidden`: announced only as the description, never read on its own.
      expect(html).toMatch(
        new RegExp(
          `<span id="${id}" class="k-graderow__desc" hidden="">Preview: next review in \\d+ days?</span>`,
        ),
      );
    }
    expect(html).toContain(
      '<span id="r7-preview-4" class="k-graderow__desc" hidden="">Preview: next review in 3 days</span>',
    );
    // The visible "→ 3 d" is aria-hidden in the button (the description says it).
    expect(hintSpan(html, 4)).toContain('aria-hidden="true"');
    // Wording is conditional: never a claim that the card WILL move.
    expect(html).not.toMatch(/advance|will be|scheduled/i);
  });

  it('follow-up B6: only buttons with a slot are described; two rows never share an id', () => {
    const html = renderToStaticMarkup(
      <GradeRowView onGrade={noop} idBase="p" hint={(q) => (q >= 3 ? `→ ${q} d` : null)} />,
    );
    const buttons = gradeButtons(html);
    for (const q of [0, 1, 2]) expect(buttons[q]).not.toContain('aria-describedby');
    for (const q of [3, 4, 5]) expect(buttons[q]).toContain(`aria-describedby="p-preview-${q}"`);
    expect(html.split('class="k-graderow__desc"')).toHaveLength(4);
    const two = renderToStaticMarkup(
      <>
        <GradeRow onGrade={noop} enter={false} hint={() => '→ 1 d'} />
        <GradeRow onGrade={noop} enter={false} hint={() => '→ 1 d'} />
      </>,
    );
    const ids = [...two.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(12);
    expect(new Set(ids).size).toBe(12);
  });

  it('a whole GradePreview goes in: `short` shows, `label` titles it; button 4 still reads "4Good→ 3 d"', () => {
    const html = renderToStaticMarkup(
      <GradeRow onGrade={noop} enter={false} hint={(q) => previewGrade(DUE_REPS_1, q, NOW_ISO)} />,
    );
    expect(html.split('class="k-graderow__hint"').length - 1).toBe(6);
    expect(hintSpan(html, 4)).toBe(
      '<span class="k-graderow__hint" title="Preview: → 3 d" aria-hidden="true">→ 3 d</span>',
    );
    const four = /<button[^>]*data-q="4"[^>]*>(.*?)<\/button>/.exec(html)?.[1] ?? '';
    expect(four.replace(/<[^>]+>/g, '')).toBe('4Good→ 3 d');
    expect(four.replace(/<[^>]+>/g, '')).toMatch(/4\s*Good/);
    // q < 3 restarts at 1 d (SM-2) — the preview says so, no more.
    expect(hintSpan(html, 1)).toContain('>→ 1 d<');
  });

  it('logged only (already reviewed today): said once under the row, and by each button', () => {
    const html = renderToStaticMarkup(
      <GradeRow
        onGrade={noop}
        enter={false}
        hint={(q) => previewGrade(REVIEWED_TODAY, q, NOW_ISO)}
      />,
    );
    for (const q of GRADE_QUALITIES) expect(hintSpan(html, q)).toBe('');
    expect(html).toContain(`<p class="k-graderow__note">${GRADE_LOGGED_NOTE}</p>`);
    expect(html).not.toContain(GRADE_PREVIEW_NOTE);
    expect(html.split('hidden="">Preview: logged only, reviewed today</span>')).toHaveLength(7);
    expect(html.match(/aria-describedby=/g)).toHaveLength(6);
  });

  it('only some grades logged only: each keeps its own slot', () => {
    const html = renderToStaticMarkup(
      <GradeRow
        onGrade={noop}
        enter={false}
        hint={(q) => (q < 3 ? previewGrade(REVIEWED_TODAY, q, NOW_ISO) : '→ 4 d')}
      />,
    );
    expect(hintSpan(html, 0)).toContain('logged only</span>');
    expect(html).toContain(GRADE_PREVIEW_NOTE);
  });

  it('a Phase 2 string hint is titled as a preview too; the row never claims what a grade does', () => {
    const html = renderToStaticMarkup(
      <GradeRow onGrade={noop} enter={false} hint={(q) => (q >= 3 ? `→ ${q} d` : null)} />,
    );
    expect(hintSpan(html, 5)).toBe(
      '<span class="k-graderow__hint" title="Preview: → 5 d" aria-hidden="true">→ 5 d</span>',
    );
    expect(hintSpan(html, 2)).toBe('');
    for (const markup of [
      html,
      renderToStaticMarkup(
        <GradeRow
          onGrade={noop}
          enter={false}
          hint={(q) => previewGrade(REVIEWED_TODAY, q, NOW_ISO)}
        />,
      ),
    ]) {
      expect(markup).not.toMatch(/advance|will be|scheduled/i);
    }
    // The kit reads only `short` / `label` — never `advances`.
    expect(GRADE_ROW_TSX).not.toMatch(/\.advances\b/);
  });
});

// ─── Phase 3 P3-T3: the key handler (G-3), driven without a DOM ──────────────

describe('GradeRow: handleGradeKey — claim, grade once, stay out of text (P3-T3)', () => {
  const keyDown = (k: string, patch: Partial<GradeKeyEvent> = {}) => {
    const calls = { prevented: 0, stopped: 0 };
    const e: GradeKeyDown = {
      key: k,
      defaultPrevented: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      target: null,
      ...patch,
      preventDefault: () => {
        calls.prevented++;
      },
      stopPropagation: () => {
        calls.stopped++;
      },
    };
    return { e, calls };
  };
  const live = { present: true, disabled: false };

  it('a digit is claimed (preventDefault + stopPropagation) and graded', () => {
    for (const q of GRADE_QUALITIES) {
      const { e, calls } = keyDown(String(q));
      expect(handleGradeKey(e, live)).toBe(q);
      expect(calls).toEqual({ prevented: 1, stopped: 1 });
    }
  });

  it('a held digit grades once: its auto-repeats are claimed but grade nothing', () => {
    const { e, calls } = keyDown('4', { repeat: true });
    expect(handleGradeKey(e, live)).toBeNull();
    expect(calls).toEqual({ prevented: 1, stopped: 1 });
    // gradeFromKey still answers a repeat — the claim is what keeps it from the screen's keys.
    expect(gradeFromKey(keyDown('4', { repeat: true }).e, false)).toBe(4);
  });

  it('leaves alone (no claim, no grade): other keys, disabled, modifiers, text fields, IME, an exiting row', () => {
    const editable = { isContentEditable: true, matches: () => false } as unknown as EventTarget;
    const textarea = {
      matches: (s: string) => s.split(', ').includes('textarea'),
    } as unknown as EventTarget;
    const cases: [string, Partial<GradeKeyEvent>, { present: boolean; disabled: boolean }][] = [
      ['7', {}, live],
      ['Escape', {}, live],
      ['4', {}, { present: true, disabled: true }],
      ['4', { ctrlKey: true }, live],
      ['4', { defaultPrevented: true }, live],
      ['4', { target: textarea }, live],
      // A span inside an editing host: not itself [contenteditable], still text.
      ['4', { target: editable }, live],
      ['4', { isComposing: true }, live],
      ['4', {}, { present: false, disabled: false }],
    ];
    for (const [k, patch, row] of cases) {
      const { e, calls } = keyDown(k, patch);
      expect(
        handleGradeKey(e, row),
        `${k} ${JSON.stringify(patch)} ${JSON.stringify(row)}`,
      ).toBeNull();
      expect(calls).toEqual({ prevented: 0, stopped: 0 });
    }
    expect(gradeFromKey(keyDown('4', { isComposing: true }).e, false)).toBeNull();
    expect(gradeFromKey(keyDown('4', { target: editable }).e, false)).toBeNull();
  });

  it('a row under a modal dialog it is not in (the search sheet over a self-test) leaves every key alone', () => {
    const { e, calls } = keyDown('3');
    expect(handleGradeKey(e, { present: true, disabled: false, covered: true })).toBeNull();
    expect(calls).toEqual({ prevented: 0, stopped: 0 });
    // Not covered: graded as ever.
    expect(handleGradeKey(keyDown('3').e, { present: true, disabled: false, covered: false })).toBe(
      3,
    );
  });

  it('the listener delegates to handleGradeKey with the live presence and disabled state', () => {
    expect(GRADE_ROW_TSX).toContain(
      "import { motion, useIsPresent, useReducedMotionConfig } from 'motion/react';",
    );
    expect(GRADE_ROW_TSX).toMatch(
      /const q = handleGradeKey\(e, \{\s*present: presentRef\.current,\s*disabled: disabledRef\.current,\s*covered: coveredByModalDialog\(rootRef\.current\),\s*\}\);\s*if \(q === null\) return;\s*setPressed\(q\);\s*pressGrade\(q, onGradeRef\.current\);/,
    );
    expect(GRADE_ROW_TSX).toMatch(/if \(!row\.present \|\| row\.covered === true\) return null;/);
    expect(GRADE_ROW_TSX).toMatch(
      /e\.preventDefault\(\);\s*e\.stopPropagation\(\);\s*\/\/[^\n]*\n\s*if \(e\.repeat === true\) return null;/,
    );
  });

  it('inside AnimatePresence the row renders as usual (useIsPresent only reads presence)', () => {
    const html = renderToStaticMarkup(
      <AnimatePresence>
        <GradeRow key="row" onGrade={noop} enter={false} />
      </AnimatePresence>,
    );
    expect(gradeButtons(html)).toHaveLength(6);
  });
});

// ─── Phase 3 P3-T3: CountUp ──────────────────────────────────────────────────

describe('CountUp (P3-T3)', () => {
  const COUNT_UP_TSX = readFileSync(join(ROOT, 'src/app/ui/kit/CountUp.tsx'), 'utf8');

  it('under reduced motion it renders the value at once', () => {
    const html = renderToStaticMarkup(
      <MotionConfig reducedMotion="always">
        <CountUp value={12} className="rv-summary__num" />
      </MotionConfig>,
    );
    expect(html).toBe('<span class="rv-summary__num">12</span>');
  });

  it('otherwise it starts from 0 (the effect counts up after mount)', () => {
    expect(renderToStaticMarkup(<CountUp value={12} />)).toBe('<span>0</span>');
  });

  it('duration = min(0.6, 0.12 + n · 0.03) s — never longer than 600 ms', () => {
    expect(COUNT_UP_MAX_S).toBe(0.6);
    expect(countUpDuration(0)).toBeCloseTo(0.12, 10);
    expect(countUpDuration(5)).toBeCloseTo(0.27, 10);
    expect(countUpDuration(16)).toBeCloseTo(0.6, 10);
    expect(countUpDuration(200)).toBe(0.6);
    for (let n = 0; n <= 500; n++) expect(countUpDuration(n)).toBeLessThanOrEqual(0.6);
  });

  it('a MotionValue through useTransform(Math.round) on the decel curve — no per-frame setState', () => {
    expect(COUNT_UP_TSX).toMatch(/useTransform\(count, \(v\) => Math\.round\(v\)\)/);
    expect(COUNT_UP_TSX).toContain('ease: easings.decel');
    expect(COUNT_UP_TSX).toContain('useReducedMotionConfig() === true');
    expect(COUNT_UP_TSX).not.toMatch(/useState|setInterval|requestAnimationFrame|type:\s*'spring'/);
  });
});

// ─── Phase 3 P3-T3: Reveal compact + ariaLabel ───────────────────────────────

describe('Reveal: compact and ariaLabel (P3-T3)', () => {
  it('ariaLabel names the veil button; compact adds .k-reveal--compact', () => {
    const html = renderToStaticMarkup(
      <Reveal revealed={false} compact ariaLabel="Reveal step 2" className="t-reveal">
        <p>step</p>
      </Reveal>,
    );
    expect(html).toMatch(/^<div class="k-reveal k-reveal--hidden k-reveal--compact t-reveal">/);
    expect(html).toContain(
      '<button type="button" class="k-reveal__veil" aria-label="Reveal step 2"><span class="k-reveal__cta">Reveal</span></button>',
    );
    // Shown: the hook class stays for spacing; the veil (and its name) is gone.
    const shown = renderToStaticMarkup(
      <Reveal revealed compact ariaLabel="Reveal step 2">
        <p>step</p>
      </Reveal>,
    );
    expect(shown).toMatch(/^<div class="k-reveal k-reveal--shown k-reveal--compact">/);
    expect(shown).not.toContain('aria-label');
  });

  it('without the new props the markup is unchanged (no compact class, no aria-label)', () => {
    const html = renderToStaticMarkup(<Reveal revealed={false}>x</Reveal>);
    expect(html).toMatch(/^<div class="k-reveal k-reveal--hidden">/);
    expect(html).not.toContain('k-reveal--compact');
    expect(html).toContain('<button type="button" class="k-reveal__veil">');
  });

  it('tokens: the compact veil floors at 56 px (the default hidden floor stays 96 px)', () => {
    expect(tokenRule('.k-reveal--hidden.k-reveal--compact')).toContain('min-height: 56px;');
    expect(tokenRule('.k-reveal--hidden')).toContain('min-height: 96px;');
    expect(PHASE3_KIT_CSS).toContain('.k-reveal--hidden.k-reveal--compact {');
  });
});

// ─── Phase 3 P3-T3: StatRing stroke / labelClassName / node label ───────────

describe('StatRing (P3-T3 additive props)', () => {
  const STAT_RING_TSX = readFileSync(join(ROOT, 'src/app/ui/kit/StatRing.tsx'), 'utf8');

  it('stroke={6} sets both circles to 6; the default stays max(6, round(size / 15))', () => {
    const six = renderToStaticMarkup(<StatRing progress={0.5} label="3" size={280} stroke={6} />);
    expect(six.match(/stroke-width="6"/g)).toHaveLength(2);
    expect(ringStroke(120)).toBe(8);
    expect(ringStroke(60)).toBe(6);
    expect(ringStroke(280)).toBe(19);
    const byDefault = renderToStaticMarkup(<StatRing progress={0.5} label="3" size={120} />);
    expect(byDefault.match(/stroke-width="8"/g)).toHaveLength(2);
  });

  it('labelClassName drops the inline font size and joins .k-ring__label', () => {
    const html = renderToStaticMarkup(
      <StatRing progress={1} label="7" labelClassName="rv-summary__num k-numeral" />,
    );
    expect(html).toContain('<span class="k-ring__label rv-summary__num k-numeral">7</span>');
    expect(html).not.toContain('font-size');
    // Without it: the size-derived inline size, as before.
    expect(renderToStaticMarkup(<StatRing progress={1} label="7" size={126} />)).toContain(
      '<span class="k-ring__label" style="font-size:30px">7</span>',
    );
  });

  it('a node label renders; the accessible name is ariaLabel, else a string label', () => {
    const html = renderToStaticMarkup(
      <MotionConfig reducedMotion="always">
        <StatRing
          progress={1}
          size={132}
          label={<CountUp value={9} />}
          labelClassName="rv-summary__num"
          sublabel="reviewed"
          ariaLabel="9 reviewed"
        />
      </MotionConfig>,
    );
    expect(html).toContain('role="img" aria-label="9 reviewed"');
    expect(html).toContain('<span class="k-ring__label rv-summary__num"><span>9</span></span>');
    expect(renderToStaticMarkup(<StatRing progress={0} label="4" />)).toContain('aria-label="4"');
    const tappable = renderToStaticMarkup(
      <StatRing
        progress={0}
        label={<span className="k-numeral">4</span>}
        ariaLabel="4 cards due"
        onClick={noop}
      />,
    );
    expect(tappable).toMatch(
      /<button type="button" class="k-ring k-ring--tappable"[^>]*aria-label="4 cards due"/,
    );
  });

  it('className joins the root (the countdown hooks .rh-ring .k-ring__arc)', () => {
    expect(
      renderToStaticMarkup(<StatRing progress={0.5} label="1:00" className="rh-ring" />),
    ).toMatch(/^<div class="k-ring rh-ring"/);
    expect(renderToStaticMarkup(<StatRing progress={0.5} label="1" />)).toMatch(
      /^<div class="k-ring"/,
    );
  });

  it('the progress tokens: what is done, what is left, --positive for the check', () => {
    const part = renderToStaticMarkup(<StatRing progress={0.5} label="1" />);
    expect(part).toContain('stroke="var(--track-done)"');
    expect(part).toContain('stroke="var(--track-rest)"');
    const done = renderToStaticMarkup(<StatRing progress={1} label="" complete ariaLabel="Done" />);
    expect(done).toContain('stroke="var(--track-rest)"');
    expect(done).toContain('stroke="var(--positive)"');
    expect(done).toContain('color:var(--positive)');
    expect(STAT_RING_TSX).not.toMatch(/var\(--(surface-2|success)\)/);
  });
});

// ─── Phase 3 P3-T3: useFinePointer ───────────────────────────────────────────

describe('useFinePointer (P3-T3)', () => {
  afterEach(() => vi.unstubAllGlobals());

  function Probe() {
    return <span>{useFinePointer() ? 'fine' : 'coarse'}</span>;
  }

  it('server snapshot false, and false in plain node (no window / matchMedia)', () => {
    expect(renderToStaticMarkup(<Probe />)).toBe('<span>coarse</span>');
    expect(getFinePointer()).toBe(false);
    expect(typeof subscribeFinePointer(noop)).toBe('function');
    vi.stubGlobal('window', {});
    expect(getFinePointer()).toBe(false);
    expect(() => subscribeFinePointer(noop)()).not.toThrow();
  });

  it('reads (hover: hover) and (pointer: fine) and follows its change events', () => {
    expect(FINE_POINTER_QUERY).toBe('(hover: hover) and (pointer: fine)');
    const listeners = new Set<() => void>();
    const queries: string[] = [];
    let matches = true;
    vi.stubGlobal('window', {
      matchMedia: (q: string) => {
        queries.push(q);
        return {
          get matches() {
            return matches;
          },
          addEventListener: (_: string, fn: () => void) => listeners.add(fn),
          removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
        };
      },
    });
    expect(getFinePointer()).toBe(true);
    matches = false;
    expect(getFinePointer()).toBe(false);
    const changed = vi.fn();
    const unsubscribe = subscribeFinePointer(changed);
    expect(listeners.size).toBe(1);
    for (const fn of listeners) fn();
    expect(changed).toHaveBeenCalledTimes(1);
    unsubscribe();
    expect(listeners.size).toBe(0);
    expect(new Set(queries)).toEqual(new Set([FINE_POINTER_QUERY]));
  });
});

// ─── Phase 3 P3-T3: icons + the "phase 3 kit" tokens block ───────────────────

describe('Phase 3 kit: Minus glyph and the one "phase 3 kit" block (P3-T3)', () => {
  it('Minus comes from the icon module (the Settings weekly-target stepper)', () => {
    const [tag] = svgTags(renderToStaticMarkup(<Icon icon={Minus} />));
    expect(tag).toContain('lucide-minus');
    expect(tag).toContain('aria-hidden="true"');
  });

  it('exactly one "phase 3 kit" block, after the GradeRow block and before only the "phase 4 kit" block, no grade-row rules in it', () => {
    expect(TOKENS_CSS.split('/* phase 3 kit */').length - 1).toBe(1);
    expect(PHASE3_KIT_AT).toBeGreaterThan(TOKENS_CSS.indexOf('/* kit: GradeRow */'));
    // Its section header is the last one before the phase 4 block, which is the file's last
    // (P4-T1 appends exactly one block; see the Phase 4 describe below).
    expect(PHASE4_KIT_AT).toBeGreaterThan(PHASE3_KIT_AT);
    expect(TOKENS_CSS.lastIndexOf('/* ─── ', PHASE4_KIT_AT)).toBe(
      TOKENS_CSS.indexOf('/* ─── Phase 3 kit'),
    );
    expect(TOKENS_CSS.slice(PHASE3_KIT_AT + 1)).not.toContain('/* kit: ');
    expect(PHASE3_KIT_CSS).not.toContain('k-graderow');
    expect(GRADEROW_CSS).not.toContain('/* phase 3 kit */');
  });

  it('tab badge: the tab positions it; neutral (no fill, no accent, no danger), taps pass through', () => {
    // The shell's .k-tab rule is untouched; the phase 3 block adds the context.
    expect(PHASE3_KIT_CSS).toMatch(/\n\.k-tab \{\s*position: relative;\s*\}/);
    const badge = tokenRule('.k-tab__badge');
    expect(badge).toContain('position: absolute;');
    expect(badge).toContain('pointer-events: none;');
    expect(badge).not.toMatch(/background|--accent|--danger/);
    expect(PHASE3_KIT_CSS).not.toMatch(/background:\s*var\(--(accent|positive|danger)\)/);
  });

  it('--rh-phase-color defaults to the accent; --dur-tick has no default after the reduced-motion blocks', () => {
    // The :root block also declares the four rehearse phase colours (follow-up B5).
    expect(PHASE3_KIT_CSS).toMatch(/:root \{[^}]*\n\s*--rh-phase-color: var\(--accent\);\s*\}/);
    for (const phase of ['cyan', 'green', 'red', 'yellow']) {
      expect(PHASE3_KIT_CSS).toMatch(new RegExp(`\\n\\s*--phase-${phase}: light-dark\\(oklch\\(`));
    }
    // A late :root default would beat the media query's :root override.
    expect(PHASE3_KIT_CSS).not.toMatch(/^\s*--dur-tick\s*:/m);
  });
});

// ─── Phase 4 P4-T1: the kit additions ────────────────────────────────────────

/** The Phase 0 ListRow, verbatim: the default markup must not move by a byte. */
function LegacyListRow({
  primary,
  secondary,
  leading,
  trailing,
  onClick,
  chevron = true,
}: {
  primary: ReactNode;
  secondary?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  chevron?: boolean;
}) {
  const body = (
    <>
      {leading}
      <div className="k-row__body">
        <div className="k-row__primary">{primary}</div>
        {secondary !== undefined && <div className="k-row__secondary">{secondary}</div>}
      </div>
      {trailing}
      {onClick && chevron ? (
        <Icon icon={ChevronRight} size={16} className="k-row__chevron" />
      ) : null}
    </>
  );
  if (onClick) {
    return (
      <button type="button" className="k-row k-row--tappable" onClick={onClick}>
        {body}
      </button>
    );
  }
  return <div className="k-row">{body}</div>;
}

describe('ListRow (P4-T1): the default markup is byte-identical; split / indent / strong / separator / current', () => {
  const editButton = (
    <button type="button" className="k-iconbtn" aria-label="Edit Armbar">
      <Icon icon={Pencil} />
    </button>
  );

  it('without the Phase 4 props, every shape renders exactly the Phase 0 markup', () => {
    const shapes = [
      { primary: 'Guard' },
      { primary: 'Guard', secondary: '3 techniques', onClick: noop },
      { primary: 'Guard', leading: <MasteryGlyph status="learning" size={20} />, onClick: noop },
      { primary: 'Guard', trailing: <strong>5</strong>, onClick: noop, chevron: false },
      { primary: 'Status', trailing: <span>idle</span> },
    ];
    for (const props of shapes) {
      const now = renderToStaticMarkup(<ListRow {...props} />);
      expect(now).toBe(renderToStaticMarkup(<LegacyListRow {...props} />));
    }
    expect(renderToStaticMarkup(<ListRow primary="Guard" onClick={noop} />)).toMatch(
      /^<button type="button" class="k-row k-row--tappable"><div class="k-row__body">/,
    );
  });

  it('secondaryAction + onClick: div.k-row--split > button.k-row__main + span.k-row__action — two sibling buttons', () => {
    const html = renderToStaticMarkup(
      <ListRow
        primary="Armbar"
        secondary="When the arm is isolated"
        leading={<CategoryAvatar type="submission" />}
        onClick={noop}
        secondaryAction={editButton}
      />,
    );
    expect(html).toMatch(
      /^<div class="k-row k-row--split"><button type="button" class="k-row__main">.*<\/button><span class="k-row__action"><button type="button" class="k-iconbtn" aria-label="Edit Armbar">/,
    );
    expect(html.match(/<button/g)).toHaveLength(2);
    // Never nested: the main button closes before the action opens.
    const mainEnd = html.indexOf('</button>');
    expect(html.indexOf('k-row__action')).toBeGreaterThan(mainEnd);
    // The chevron (when kept) and the avatar live inside the main button.
    const main = html.slice(0, mainEnd);
    expect(main).toContain('k-row__chevron');
    expect(main).toContain('k-catav');
  });

  it('secondaryAction without onClick: a static row with the action at its end', () => {
    const html = renderToStaticMarkup(<ListRow primary="Guard" secondaryAction={editButton} />);
    expect(html).toMatch(/^<div class="k-row"><div class="k-row__body">/);
    expect(html).toMatch(
      /<span class="k-row__action"><button[^>]*k-iconbtn[^>]*>.*<\/span><\/div>$/,
    );
  });

  it('indent / strong / separator / current add their modifier classes (and aria-current)', () => {
    const tag = (el: ReactElement): string => /^<[^>]*>/.exec(renderToStaticMarkup(el))?.[0] ?? '';
    expect(tag(<ListRow primary="a" onClick={noop} indent={1} />)).toBe(
      '<button type="button" class="k-row k-row--tappable k-row--indent">',
    );
    expect(tag(<ListRow primary="a" onClick={noop} indent={0} />)).toBe(
      '<button type="button" class="k-row k-row--tappable">',
    );
    expect(tag(<ListRow primary="a" onClick={noop} strong />)).toBe(
      '<button type="button" class="k-row k-row--tappable k-row--strong">',
    );
    for (const sep of ['inset', 'full', 'none'] as const) {
      expect(tag(<ListRow primary="a" separator={sep} />)).toBe(
        `<div class="k-row k-row--sep-${sep}">`,
      );
    }
    expect(tag(<ListRow primary="a" onClick={noop} current />)).toBe(
      '<button type="button" class="k-row k-row--tappable k-row--current" aria-current="page">',
    );
    const split = renderToStaticMarkup(
      <ListRow primary="a" onClick={noop} current secondaryAction={editButton} />,
    );
    expect(split).toMatch(
      /^<div class="k-row k-row--split k-row--current"><button type="button" class="k-row__main" aria-current="page">/,
    );
  });
});

describe('ListRow expanded (2026-12): a row that unfolds under itself', () => {
  it('says whether it is open, with a chevron that points down, not on', () => {
    const closed = renderToStaticMarkup(
      <ListRow primary="Torque" onClick={noop} expanded={false} />,
    );
    expect(closed).toMatch(
      /^<button type="button" class="k-row k-row--tappable" aria-expanded="false">/,
    );
    expect(closed).toContain('lucide-chevron-down');
    const open = renderToStaticMarkup(<ListRow primary="Torque" onClick={noop} expanded />);
    expect(open).toContain('aria-expanded="true"');
    // Turned up by the stylesheet, so it moves instead of being swapped.
    expect(open).toContain('lucide-chevron-down');
    expect(TOKENS_CSS).toMatch(
      /\.k-row\[aria-expanded='true'\] \.k-row__chevron \{\s*transform: rotate\(180deg\);/,
    );
    // Any other row says nothing about it.
    expect(renderToStaticMarkup(<ListRow primary="Guard" onClick={noop} />)).not.toContain(
      'aria-expanded',
    );
  });
});

describe('SearchField (2026-12): the one field every search is typed in', () => {
  const field = (props: Partial<Parameters<typeof SearchField>[0]> = {}): string =>
    renderToStaticMarkup(
      <SearchField label="Search positions" value="" onChange={noop} {...props} />,
    );

  it('is a labelled search input; the label is the placeholder unless another is given', () => {
    const html = field({ controls: 'results' });
    expect(html).toMatch(/^<div class="k-search"><svg[^>]*lucide-search/);
    const input = /<input[^>]*>/.exec(html)?.[0] ?? '';
    for (const attribute of [
      'type="search"',
      'class="k-input k-search__input"',
      'aria-label="Search positions"',
      'placeholder="Search positions"',
      'aria-controls="results"',
      'enterKeyHint="search"',
      'autoComplete="off"',
    ]) {
      expect(input.toLowerCase(), attribute).toContain(attribute.toLowerCase());
    }
    expect(field({ placeholder: 'Name or type' })).toContain('placeholder="Name or type"');
  });

  it('a cross of its own empties it, only while there is something to empty', () => {
    expect(field()).not.toContain('Clear the search');
    const html = field({ value: 'slx' });
    expect(html).toContain(
      '<button type="button" class="k-search__clear" aria-label="Clear the search">',
    );
    // The browser's own cross is off: no 44 px target, no style.
    expect(TOKENS_CSS).toMatch(
      /\.k-search__input::-webkit-search-cancel-button \{\s*display: none;/,
    );
    // Empty, the cross's room goes to the hint, and what still does not fit
    // ends in an ellipsis: it was cut after the first of its three dots.
    const empty = /\.k-search__input:placeholder-shown \{([^}]*)\}/.exec(TOKENS_CSS)?.[1] ?? '';
    expect(empty).toContain('padding-right: var(--sp-3)');
    expect(empty).toContain('text-overflow: ellipsis');
  });

  it('its type is the body size, 16 px and up: below that, iOS zooms the page on focus', () => {
    // The kit input's own size: the search field, a `.k-input` too, sets none.
    const rule = /\n\.k-search__input \{([^}]*)\}/.exec(TOKENS_CSS)?.[1] ?? '';
    expect(rule).not.toBe('');
    expect(rule).not.toContain('font-size');
    expect(/\n\.k-input \{([^}]*)\}/.exec(TOKENS_CSS)?.[1]).toContain('font-size: var(--fs-body)');
    expect(TOKENS_CSS).toMatch(/^ {2}--fs-body: 1rem;/m);
  });
});

describe('Enter in a one-line field (2026-12-29)', () => {
  const press = (over: { key?: string; ctrlKey?: boolean; isComposing?: boolean } = {}) => {
    const preventDefault = vi.fn();
    const blur = vi.fn();
    closesKeyboard({
      key: over.key ?? 'Enter',
      ctrlKey: over.ctrlKey === true,
      metaKey: false,
      nativeEvent: { isComposing: over.isComposing === true },
      preventDefault,
      currentTarget: { blur },
    } as unknown as KeyboardEvent<HTMLElement>);
    return [preventDefault.mock.calls.length, blur.mock.calls.length];
  };
  const withPointer = (fine: boolean, run: () => void): void => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: fine }) });
    try {
      run();
    } finally {
      vi.unstubAllGlobals();
    }
  };

  it('puts a phone’s keyboard away; choosing a composed word, or the save chord, does not', () => {
    withPointer(false, () => {
      expect(press()).toEqual([1, 1]);
      expect(press({ key: 'a' })).toEqual([0, 0]);
      expect(press({ isComposing: true })).toEqual([0, 0]);
      expect(press({ ctrlKey: true })).toEqual([0, 0]);
    });
  });

  it('a computer has none to put away: the field keeps its focus', () => {
    withPointer(true, () => expect(press()).toEqual([0, 0]));
  });

  it('LIVE: every search field has it, unless its keys walk a list of results', async () => {
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    try {
      for (const own of [undefined, vi.fn()]) {
        const container = dom.document.createElement('div');
        const root = createRoot(container as unknown as Element);
        await act(async () =>
          root.render(<SearchField label="Search" value="" onChange={noop} onKeyDown={own} />),
        );
        const input = [...container.walk()].find((el) => el.localName === 'input');
        expect(reactProps(input as FakeElement).onKeyDown).toBe(own ?? closesKeyboard);
        await act(async () => root.unmount());
      }
    } finally {
      dom.uninstall();
    }
  });
});

describe('Button at work (`loading`)', () => {
  const button = (props: Partial<ButtonProps>) => {
    const element = Button({ children: 'Save', ...props }) as ReactElement<{
      onClick: (e: { preventDefault: () => void }) => void;
    }>;
    return element.props;
  };

  it('keeps its focus: it says that it cannot be pressed, where `disabled` dropped it', () => {
    const html = renderToStaticMarkup(<Button loading>Save</Button>);
    expect(html).toContain('aria-busy="true" aria-disabled="true"');
    expect(html).not.toContain('disabled=""');
    expect(renderToStaticMarkup(<Button>Save</Button>)).not.toContain('aria-');
    // Off for a reason of its own, it is off.
    expect(renderToStaticMarkup(<Button disabled>Save</Button>)).toContain('disabled=""');
  });

  it('a tap does nothing, and Enter in its form sends nothing twice', () => {
    const onClick = vi.fn();
    const preventDefault = vi.fn();
    button({ onClick, loading: true, type: 'submit' }).onClick({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
    // `ariaDisabled` leaves the form its say: it answers with what is wrong.
    button({ onClick, ariaDisabled: true, type: 'submit' }).onClick({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
    button({ onClick }).onClick({ preventDefault });
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('Screen (P4-T1): wide variant and class hooks', () => {
  it('variant="wide" adds .k-screen--wide; the class hooks land on the header and a body wrapper', () => {
    expect(renderToStaticMarkup(<Screen variant="wide">x</Screen>)).toBe(
      '<main class="k-screen k-screen--wide">x</main>',
    );
    expect(renderToStaticMarkup(<Screen variant="default">x</Screen>)).toBe(
      '<main class="k-screen">x</main>',
    );
    const html = renderToStaticMarkup(
      <Screen title="Library" headerClassName="lb-head" bodyClassName="lb-split">
        <p>list</p>
      </Screen>,
    );
    expect(html).toMatch(/^<main class="k-screen"><header class="k-pagehead lb-head">/);
    expect(html).toMatch(/<\/header><div class="lb-split"><p>list<\/p><\/div><\/main>$/);
  });
});

describe('SectionLabel (P4-T1)', () => {
  it('default = the hand-written div.k-section-label, byte for byte', () => {
    expect(renderToStaticMarkup(<SectionLabel>Security</SectionLabel>)).toBe(
      '<div class="k-section-label">Security</div>',
    );
  });

  it('tone="danger", the right slot, as="h2", id and className', () => {
    expect(renderToStaticMarkup(<SectionLabel tone="danger">Danger zone</SectionLabel>)).toBe(
      '<div class="k-section-label k-section-label--danger">Danger zone</div>',
    );
    expect(
      renderToStaticMarkup(
        <SectionLabel right={<span className="k-num">3</span>}>Positions</SectionLabel>,
      ),
    ).toBe(
      '<div class="k-section-label k-section-label--split">Positions<span class="k-section-label__right"><span class="k-num">3</span></span></div>',
    );
    expect(
      renderToStaticMarkup(
        <SectionLabel as="h2" id="stats" className="st-head">
          Stats
        </SectionLabel>,
      ),
    ).toBe('<h2 id="stats" class="k-section-label st-head">Stats</h2>');
    // An empty right slot is no slot.
    expect(renderToStaticMarkup(<SectionLabel right={null}>A</SectionLabel>)).toBe(
      '<div class="k-section-label">A</div>',
    );
  });
});

describe('CategoryAvatar (P4-T1)', () => {
  it('a 36px stop in its line colour with the category glyph at 20px, aria-hidden by default', () => {
    const html = renderToStaticMarkup(<CategoryAvatar type="sweep" />);
    expect(html).toMatch(
      /^<span class="k-catav k-catav--36" data-tone="sweep" aria-hidden="true">/,
    );
    // The colour is CSS ([data-tone]), never inline: the solid hue under its own ink.
    expect(html).not.toContain('style=');
    expect(tokenRule('.k-catav')).toContain('background: var(--tone);');
    expect(tokenRule('.k-catav')).toContain('color: var(--on-cat);');
    const [svg] = svgTags(html);
    expect(svg).toContain('lucide-rotate-ccw');
    expect(svg).toContain('width="20"');
  });

  it('null is other (Circle); a position kind is a station: a sign in ink, with its own glyph', () => {
    const none = renderToStaticMarkup(<CategoryAvatar type={null} />);
    expect(none).toContain('data-tone="other"');
    expect(svgTags(none)[0]).toContain('lucide-circle');
    const guard = renderToStaticMarkup(<CategoryAvatar type="guard" />);
    expect(guard).toContain('data-tone="position"');
    expect(svgTags(guard)[0]).toContain('lucide-shield');
    const station = tokenRule(".k-catav[data-tone='position']");
    expect(station).toContain('background: transparent;');
    expect(station).toContain('color: var(--text-1);');
    expect(station).toContain('box-shadow: inset 0 0 0 2px currentColor;');
  });

  it('28 → a 16px glyph, 20 → a 12px one; ariaLabel makes it a named image', () => {
    const small = renderToStaticMarkup(<CategoryAvatar type="pass" size={28} />);
    expect(small).toMatch(/^<span class="k-catav k-catav--28"/);
    expect(svgTags(small)[0]).toContain('width="16"');
    const inline = renderToStaticMarkup(<CategoryAvatar type="pass" size={20} />);
    expect(svgTags(inline)[0]).toContain('width="12"');
    const named = renderToStaticMarkup(
      <CategoryAvatar type="pass" ariaLabel="Pass" className="lb-av" />,
    );
    expect(named).toMatch(
      /^<span class="k-catav k-catav--36 lb-av" data-tone="pass" role="img" aria-label="Pass">/,
    );
    expect(named).not.toMatch(/^<span[^>]*aria-hidden/);
  });
});

describe('SelectField (P4-T1)', () => {
  it('a real label[for] on select#id.k-input.k-select, the placeholder as the "" option, a chevron', () => {
    const html = renderToStaticMarkup(
      <SelectField
        id="e1-type"
        label="Type"
        hint="What the technique does"
        value="sweep"
        onChange={noop}
        placeholder="—"
        options={[
          { value: 'sweep', label: 'sweep' },
          { value: 'pass', label: 'pass', disabled: true },
        ]}
      />,
    );
    expect(html).toContain('<label class="k-field__label" for="e1-type">Type</label>');
    // The hint describes the select (review round 3): read after its name and value.
    expect(html).toMatch(
      /<select id="e1-type" class="k-input k-select" aria-describedby="e1-type-hint">/,
    );
    expect(html).toContain('<option value="">—</option>');
    expect(html).toMatch(/<option value="sweep" selected="">sweep<\/option>/);
    expect(html).toContain('<option value="pass" disabled="">pass</option>');
    expect(html).toContain(
      '<p class="k-field__hint" id="e1-type-hint">What the technique does</p>',
    );
    expect(fieldHintId('e1-type')).toBe('e1-type-hint');
    expect(svgTags(html)[0]).toMatch(/lucide-chevron-down[^"]*k-select__chevron|k-select__chevron/);
    expect(svgTags(html)[0]).toContain('aria-hidden="true"');
  });

  it('no placeholder → no empty option; disabled reaches the select', () => {
    const html = renderToStaticMarkup(
      <SelectField
        id="x"
        label="Leads to"
        value="a"
        onChange={noop}
        disabled
        options={[{ value: 'a', label: 'A' }]}
      />,
    );
    expect(html).not.toContain('<option value="">');
    expect(html).toMatch(/<select id="x" class="k-input k-select" disabled="">/);
    // No hint: nothing to describe it, no dangling aria-describedby.
    expect(html).not.toContain('aria-describedby');
    expect(html).not.toContain('k-field__hint');
  });
});

describe('useMediaQuery / useWideLayout (P4-T1)', () => {
  afterEach(() => vi.unstubAllGlobals());

  function Probe({ query }: { query?: string }) {
    const wide = useWideLayout();
    const custom = useMediaQuery(query ?? '(min-width: 1px)');
    return <span>{`${wide ? 'wide' : 'narrow'} ${custom ? 'on' : 'off'}`}</span>;
  }

  it('breakpoints are exactly 840 and 1024; server snapshot false, false without matchMedia', () => {
    expect([BP_RAIL, BP_PANEL]).toEqual([840, 1024]);
    expect(WIDE_QUERY).toBe('(min-width: 840px)');
    expect(renderToStaticMarkup(<Probe />)).toBe('<span>narrow off</span>');
    expect(getMediaQuery(WIDE_QUERY)).toBe(false);
    expect(() => subscribeMediaQuery(WIDE_QUERY, noop)()).not.toThrow();
    vi.stubGlobal('window', {});
    expect(getMediaQuery(WIDE_QUERY)).toBe(false);
  });

  it('reads matchMedia for its own query and follows its change events', () => {
    const listeners = new Map<string, Set<() => void>>();
    const matches = new Map<string, boolean>([[WIDE_QUERY, true]]);
    vi.stubGlobal('window', {
      matchMedia: (q: string) => ({
        get matches() {
          return matches.get(q) ?? false;
        },
        addEventListener: (_: string, fn: () => void) => {
          if (!listeners.has(q)) listeners.set(q, new Set());
          listeners.get(q)?.add(fn);
        },
        removeEventListener: (_: string, fn: () => void) => listeners.get(q)?.delete(fn),
      }),
    });
    expect(getMediaQuery(WIDE_QUERY)).toBe(true);
    expect(getMediaQuery('(min-width: 1024px)')).toBe(false);
    const changed = vi.fn();
    const off = subscribeMediaQuery(WIDE_QUERY, changed);
    for (const fn of listeners.get(WIDE_QUERY) ?? []) fn();
    expect(changed).toHaveBeenCalledTimes(1);
    off();
    expect(listeners.get(WIDE_QUERY)?.size).toBe(0);
  });
});

describe('useSmartBack (P4-T1): history when the app pushed this entry, else the fallback', () => {
  it('historyIndex reads a finite state.idx, 0 otherwise', () => {
    expect(historyIndex({ idx: 3, key: 'abc' })).toBe(3);
    expect(historyIndex({ idx: 0 })).toBe(0);
    for (const state of [null, undefined, 'x', 7, {}, { idx: '2' }, { idx: Number.NaN }]) {
      expect(historyIndex(state), String(state)).toBe(0);
    }
    expect(historyIndex({ idx: Number.POSITIVE_INFINITY })).toBe(0);
  });

  it('smartBackTarget: idx > 0 → history, else the fallback route', () => {
    expect(smartBackTarget(1, '/')).toEqual({ kind: 'history' });
    expect(smartBackTarget(0, '/graph')).toEqual({ kind: 'to', to: '/graph' });
    expect(smartBackTarget(-1, '/library')).toEqual({ kind: 'to', to: '/library' });
  });

  it('LIVE: a pushed entry goes back; a deep link (idx 0) replaces itself with the fallback', async () => {
    const dom = installFakeDom();
    const g = globalThis as unknown as { window: Record<string, unknown> };
    try {
      const { createRoot } = await import('react-dom/client');
      const { useLocation } = await import('react-router');
      function Probe() {
        const back = useSmartBack('/');
        const { pathname } = useLocation();
        return (
          <button type="button" className="probe" onClick={back}>
            {pathname}
          </button>
        );
      }
      for (const [idx, expected] of [
        [2, '/library'],
        [0, '/'],
      ] as const) {
        g.window.history = { state: { idx, key: 'k' } };
        const container = dom.document.createElement('div');
        const root = createRoot(container as unknown as Element);
        await act(async () => {
          root.render(
            <MemoryRouter initialEntries={['/library', '/settings']} initialIndex={1}>
              <Probe />
            </MemoryRouter>,
          );
        });
        const button = container.byClass('probe');
        if (button === null) throw new Error('no probe');
        expect(button.textContent).toBe('/settings');
        await act(async () => {
          (reactProps(button).onClick as () => void)();
        });
        expect(button.textContent, `idx ${idx}`).toBe(expected);
        await act(async () => {
          root.unmount();
        });
      }
    } finally {
      dom.uninstall();
    }
  });
});

describe('the one "phase 4 kit" tokens block (P4-T1)', () => {
  it('is appended once, last, after the phase 3 block, with a single section header', () => {
    expect(TOKENS_CSS.split('/* phase 4 kit */').length - 1).toBe(1);
    expect(PHASE4_KIT_AT).toBeGreaterThan(PHASE3_KIT_AT);
    expect(TOKENS_CSS.lastIndexOf('/* ─── ')).toBe(TOKENS_CSS.indexOf('/* ─── Phase 4 kit'));
    expect(PHASE4_KIT_CSS).not.toContain('k-graderow');
    expect(PHASE4_KIT_CSS).not.toContain('/* kit: ');
    // P4-T8 deleted the compat block; the kit reads v2 tokens only.
    expect(TOKENS_CSS).not.toContain('/* ── compat');
  });

  it('.k-catav is the 36px circle (28px variant); rows with one start their separator under the text', () => {
    expect(tokenRule('.k-catav')).toMatch(
      /width: 36px;\s*height: 36px;\s*border-radius: var\(--r-full\);/,
    );
    expect(tokenRule('.k-catav--28')).toMatch(/width: 28px;\s*height: 28px;/);
    expect(PHASE4_KIT_CSS).toMatch(
      /\.k-row--avatar,\n\.k-row:has\(\.k-catav\) \{\s*--row-sep-inset: calc\(var\(--row-pad-x\) \+ var\(--row-avatar\) \+ var\(--sp-3\)\);/,
    );
  });

  it('inset separators: .k-row--sep-inset:not(:last-child)::after from --row-sep-inset; full / none', () => {
    const sep = tokenRule('.k-row--sep-inset:not(:last-child)::after');
    expect(sep).toContain("content: '';");
    expect(sep).toContain('left: var(--row-sep-inset);');
    expect(sep).toContain('right: 0;');
    expect(sep).toContain('height: 1px;');
    expect(sep).toContain('background: var(--border);');
    // The same rule draws the default (no class) separator.
    expect(PHASE4_KIT_CSS).toContain(
      '.k-row:not(:last-child)::after,\n.k-row--sep-inset:not(:last-child)::after {',
    );
    expect(tokenRule('.k-row--sep-full:not(:last-child)::after')).toContain('left: 0;');
    // Same specificity as the base rule, later in the file: "none" really removes it.
    expect(tokenRule('.k-row--sep-none:not(:last-child)::after')).toContain('content: none;');
    // A flush card (Card padding="none") hands its 16px inset to the rows.
    expect(PHASE4_KIT_CSS).toMatch(/\n\.k-card--flush \{\s*--row-pad-x: var\(--sp-4\);\s*\}/);
  });

  it('.k-list--virtual > * skips off-screen rows with an intrinsic row height', () => {
    expect(tokenRule('.k-list--virtual > *')).toMatch(
      /content-visibility: auto;\s*contain-intrinsic-size: auto var\(--row-h\);/,
    );
  });

  it('a .k-list--wrap list of names wraps its rows at every text size; any other row keeps the ellipsis', () => {
    // A name is how you recognise the thing: it takes a second line, it is
    // never cut (SPEC §8).
    const block = /\n((?:\.k-list--wrap \.k-row__[a-z]+,?\s*)+)\{([^}]*)\}/.exec(PHASE4_KIT_CSS);
    const selectors = (block?.[1] ?? '').split(',').map((s) => s.trim());
    expect(selectors.sort()).toEqual([
      '.k-list--wrap .k-row__primary',
      '.k-list--wrap .k-row__secondary',
    ]);
    for (const decl of [
      'white-space: normal;',
      'overflow: visible;',
      'text-overflow: clip;',
      'overflow-wrap: break-word;',
    ]) {
      expect(block?.[2], decl).toContain(decl);
    }
    // The same at every size: no rule of a list depends on the text size.
    expect(TOKENS_CSS).not.toMatch(/data-text-size='[a-z]+'\][^{]*\.k-row/);
    expect(tokenRule('.k-row__primary')).toContain('text-overflow: ellipsis;');
  });

  it('split rows: both controls ≥ 44px (the main button is the 56px row)', () => {
    expect(tokenRule('.k-row__main')).toContain('min-height: var(--row-h);');
    expect(tokenRule('.k-row--split')).toContain('padding: 0;');
    expect(tokenRule('.k-row__action')).toContain('flex: none;');
  });

  it('section label tones, the select affordance and the tab pill', () => {
    expect(tokenRule('.k-section-label--danger')).toContain('color: var(--danger);');
    expect(tokenRule('.k-section-label--split')).toContain('justify-content: space-between;');
    expect(tokenRule('.k-select')).toContain('appearance: none;');
    expect(tokenRule('.k-select__chevron')).toContain('pointer-events: none;');
    const pill = tokenRule('.k-tab__pill');
    expect(pill).toContain('position: absolute;');
    expect(pill).toContain('z-index: -1;');
    // motion owns the pill's transform (layoutId): the CSS never sets one.
    expect(pill).not.toContain('transform');
    // The pill's z -1 stays inside its tab (above the bar's translucent fill).
    expect(PHASE4_KIT_CSS).toMatch(/\n\.k-tab \{\s*isolation: isolate;\s*\}/);
  });

  it('a revealed step that took focus shows a thin ring clear of its text, not the global 2px outline', () => {
    const ring = tokenRule('.k-reveal__content:focus-visible');
    expect(ring).toContain('outline: 1px solid var(--outline);');
    // A8: outside the box and clear of it — inset (-1px), the ring sat on the
    // glyphs of a single tight line.
    const offset = Number(/outline-offset: (-?\d+)px;/.exec(ring)?.[1] ?? NaN);
    expect(offset).toBeGreaterThanOrEqual(2);
    expect(offset).toBeLessThanOrEqual(4);
    expect(REVEAL_MASK_BLUR).toBe(14);
  });
});

// ─── ConfirmButton (P5-T7) ────────────────────────────────────────────────────

describe('ConfirmButton (P5-T7): the one two-step confirm, byte-identical to the three copies', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('one 5 s window; confirmTap: a disarmed tap arms, an armed tap fires and disarms', () => {
    expect(CONFIRM_ARM_MS).toBe(5000);
    expect(confirmTap(false)).toEqual({ armed: true, fire: false });
    expect(confirmTap(true)).toEqual({ armed: false, fire: true });
  });

  it('unarmed markup: the label on a full-width k-btn in the kit fuse, danger by default, secondary on request, disabled', () => {
    const html = (el: ReactElement): string => renderToStaticMarkup(el);
    const fused = (button: string): string => `<span class="k-fuse k-fuse--block">${button}</span>`;
    expect(
      html(<ConfirmButton label="Delete position" armedLabel="Tap again" onConfirm={noop} />),
    ).toBe(
      fused(
        '<button type="button" class="k-btn k-btn--danger k-btn--full">Delete position</button>',
      ),
    );
    expect(
      html(
        <ConfirmButton
          label="Force full resync"
          armedLabel="Tap again"
          variant="secondary"
          onConfirm={noop}
        />,
      ),
    ).toBe(
      fused(
        '<button type="button" class="k-btn k-btn--secondary k-btn--full">Force full resync</button>',
      ),
    );
    expect(
      html(<ConfirmButton label="Wipe" armedLabel="Tap again" disabled onConfirm={noop} />),
    ).toBe(
      fused(
        '<button type="button" class="k-btn k-btn--danger k-btn--full" disabled="">Wipe</button>',
      ),
    );
  });

  it('ArmedFuse: the kit fuse any two-step confirm wraps its button in — inline unless block', () => {
    const html = (el: ReactElement): string => renderToStaticMarkup(el);
    expect(
      html(
        <ArmedFuse armed={false}>
          <button type="button" />
        </ArmedFuse>,
      ),
    ).toBe('<span class="k-fuse"><button type="button"></button></span>');
    expect(
      html(
        <ArmedFuse armed>
          <button type="button" />
        </ArmedFuse>,
      ),
    ).toBe('<span class="k-fuse k-fuse--on"><button type="button"></button></span>');
    expect(
      html(
        <ArmedFuse armed block>
          <button type="button" />
        </ArmedFuse>,
      ),
    ).toBe('<span class="k-fuse k-fuse--block k-fuse--on"><button type="button"></button></span>');
  });

  it('the CSS fuse runs exactly CONFIRM_ARM_MS, transform only, and stands still under reduced motion', () => {
    const tokens = TOKENS_CSS;
    expect(tokens).toContain(`animation: k-fuse ${CONFIRM_ARM_MS}ms linear both;`);
    const keyframes = /@keyframes k-fuse \{([\s\S]*?)\n\}/.exec(tokens)?.[1] ?? '';
    expect(keyframes).toContain('transform: scaleX(1)');
    expect(keyframes).toContain('transform: scaleX(0)');
    expect(keyframes.replace(/transform: scaleX\([01]\);/g, '')).not.toMatch(/:\s/);
    expect(tokens).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.k-fuse--on::after \{\s*animation: none;/,
    );
    expect(tokens).toMatch(
      /:root\[data-reduced-motion\] \.k-fuse--on::after \{\s*animation: none;/,
    );
  });

  it('LIVE: a tap arms (warn, danger, armedLabel, fuse on) and CONFIRM_ARM_MS later disarms; an armed tap fires once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const onConfirm = vi.fn();
    try {
      await act(async () => {
        root.render(
          <ConfirmButton
            label="Force full resync"
            armedLabel="Tap again to resync"
            variant="secondary"
            onConfirm={onConfirm}
          />,
        );
      });
      const button = (): FakeElement => {
        const el = [...container.walk()].find((e) => e.localName === 'button');
        if (el === undefined) throw new Error('no button');
        return el;
      };
      const state = (): string =>
        `${(button().parentNode as FakeElement).getAttribute('class') ?? ''} | ` +
        `${button().getAttribute('class') ?? ''} | ${button().textContent}`;
      const tap = (): void => {
        act(() => {
          (reactProps(button()).onClick as () => void)();
        });
      };
      const DISARMED =
        'k-fuse k-fuse--block | k-btn k-btn--secondary k-btn--full | Force full resync';
      const ARMED =
        'k-fuse k-fuse--block k-fuse--on | k-btn k-btn--danger k-btn--full | Tap again to resync';

      expect(state()).toBe(DISARMED);
      // Arm: the Button's tick, then the warn — and nothing fires.
      tap();
      expect(state()).toBe(ARMED);
      expect(vibrate.mock.calls).toEqual([[HAPTIC_PATTERNS.tick], [HAPTIC_PATTERNS.warn]]);
      act(() => {
        vi.advanceTimersByTime(CONFIRM_ARM_MS - 1);
      });
      expect(state()).toBe(ARMED);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(state()).toBe(DISARMED);
      expect(onConfirm).not.toHaveBeenCalled();

      // Re-arm, then a second tap inside the window fires once and disarms (a tick, no warn).
      tap();
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      vibrate.mockClear();
      tap();
      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(state()).toBe(DISARMED);
      expect(vibrate.mock.calls).toEqual([[HAPTIC_PATTERNS.tick]]);
      // The fired arm's timer is cleared: a fresh arm gets its full window
      // (a leaked timer would disarm it 2 s in), and nothing fires by itself.
      tap();
      act(() => {
        vi.advanceTimersByTime(CONFIRM_ARM_MS - 1);
      });
      expect(state()).toBe(ARMED);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(state()).toBe(DISARMED);
      expect(onConfirm).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.uninstall();
    }
  });
});
