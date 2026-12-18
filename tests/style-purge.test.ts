/**
 * Phase 4 whole-app style gate and alias sweep (phase4 spec §5 / §6.0 / §7
 * `tests/style-purge.test.ts`; P4-T7). Plain node, source scans plus two SSR
 * renders:
 * - `style={{` appears only where the §5 allowlist says (each a computed
 *   runtime value), with screens/graph/** counted as one directory total
 *   (GRAPH_MAX, measured at P4-T7's preflight). Every other .tsx under src has
 *   none, App.tsx, TodayScreen.tsx, WhyTab.tsx and DecisionTree.tsx included.
 * - The four Phase-4 folders (library, inbox, settings, capture) build on the
 *   kit: no raw `k-card` / `k-section-label` class string, no CSSProperties.
 * - What replaced the technique screen's last inline styles:
 *   `.t-bullet[data-depth]` keeps the legacy 14 px a level (a concept's layer
 *   is its name in words since the redesign, with no colour to paint).
 * - §6.0: no compat alias is referenced under src, and nothing there depends
 *   on the compat block. Every var() still resolves with the block removed,
 *   so P4-T8's deletion leaves nothing dangling.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BULLET_DEPTH_MAX, DecisionTree } from '../src/app/screens/technique/DecisionTree';
import { WhyTab } from '../src/app/screens/technique/WhyTab';
import type { ConceptRow } from '../src/shared/types';
import { code } from './helpers/staticImports';
import { entryKind, listDir } from './helpers/walk';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');

/** Every file under `dir` whose name matches `keep`, as src-relative 'app/…' paths. */
function filesUnder(dir: string, keep: RegExp, out: string[] = []): string[] {
  for (const entry of listDir(dir)) {
    const full = join(dir, entry);
    const kind = entryKind(full);
    if (kind === null) continue;
    if (kind === 'dir') filesUnder(full, keep, out);
    else if (keep.test(entry)) out.push(relative(SRC, full).split(sep).join('/'));
  }
  return out;
}

const read = (rel: string): string => readFileSync(join(SRC, rel), 'utf8');
const styleObjects = (text: string): number => (text.match(/style=\{\{/g) ?? []).length;
const TSX = filesUnder(SRC, /\.tsx$/);

// ─── §5 whole-app inline-style gate ──────────────────────────────────────────

/**
 * The §5 allowlist: file → the most `style={{` it may hold. Each one is a
 * value computed at runtime; a static style belongs in a stylesheet.
 */
const ALLOWLIST: Readonly<Record<string, number>> = {
  // Ring geometry from `size`: the svg box, the label size and the check tint.
  'app/ui/kit/StatRing.tsx': 4,
  // Its one match is the doc comment quoting the pattern Stack replaced.
  'app/ui/kit/Stack.tsx': 1,
  // The disc's size comes from the `size` prop.
  'app/ui/kit/Spinner.tsx': 1,
  // The drag offset (a motion value) and the snap height.
  'app/ui/kit/Sheet.tsx': 1,
  // The --n / --d channels: how many stops, how many of them done.
  'app/ui/kit/ProgressTrack.tsx': 1,
  // The --v channel: how full the bar is.
  'app/ui/kit/Meter.tsx': 1,
  // The --rh-phase-color channel of the current phase (Phase 3 pin, H-11).
  'app/screens/rehearse/RehearseScreen.tsx': 1,
};

/**
 * screens/graph/** is one directory total. The metro map left 8: LinesLayer 5,
 * and one each in Blooms, PositionNode and TechniqueNode. Every one is a
 * computed value: a motion value, a drawn length, a place on the map, the
 * channels of a node or a line. It was 16 at P4-T7's preflight (0df6a91), four
 * of them static styles that moved to the kit and graph.css (follow-up A7).
 * It is an upper bound, not a number to keep.
 */
const GRAPH_DIR = 'app/screens/graph/';
const GRAPH_MAX = 8;

describe('§5 whole-app inline-style gate', () => {
  it('outside screens/graph, only allowlisted files carry style={{, each within its max', () => {
    const offenders = TSX.filter((rel) => !rel.startsWith(GRAPH_DIR))
      .map((rel) => ({ rel, count: styleObjects(read(rel)) }))
      .filter(({ rel, count }) => count > (ALLOWLIST[rel] ?? 0))
      .map(({ rel, count }) => `${rel}: ${count} (max ${ALLOWLIST[rel] ?? 0})`);
    expect(offenders).toEqual([]);
  });

  it('screens/graph/** stays within GRAPH_MAX as one directory total', () => {
    const total = TSX.filter((rel) => rel.startsWith(GRAPH_DIR)).reduce(
      (sum, rel) => sum + styleObjects(read(rel)),
      0,
    );
    expect(total).toBeLessThanOrEqual(GRAPH_MAX);
  });

  it('the whole-app total stays within the sum of the allowlist maxima', () => {
    const total = TSX.reduce((sum, rel) => sum + styleObjects(read(rel)), 0);
    const ceiling = Object.values(ALLOWLIST).reduce((sum, max) => sum + max, GRAPH_MAX);
    expect(total).toBeLessThanOrEqual(ceiling);
  });

  it('every allowlist entry names a file that still exists', () => {
    for (const rel of Object.keys(ALLOWLIST)) expect(existsSync(join(SRC, rel)), rel).toBe(true);
  });

  it.each([
    'app/App.tsx',
    'app/screens/today/TodayScreen.tsx',
    'app/screens/technique/WhyTab.tsx',
    'app/screens/technique/DecisionTree.tsx',
    'app/screens/graph/PositionSheet.tsx',
  ])('%s has zero style={{', (rel) => {
    expect(styleObjects(read(rel))).toBe(0);
  });

  it('screens/graph/** renders the kit, never a raw k-card or k-section-label class string (A7)', () => {
    const raw = /(?<![\w-])k-(?:card|section-label)(?![\w-])/;
    const graph = TSX.filter((rel) => rel.startsWith(GRAPH_DIR));
    expect(graph).toContain('app/screens/graph/PositionSheet.tsx');
    expect(graph.filter((rel) => raw.test(read(rel)))).toEqual([]);
  });

  it("PositionSheet's head is the kit's, its one static style lives in graph.css, token-only", () => {
    const css = code(read('app/screens/graph/graph.css'), 'app/screens/graph/graph.css');
    expect(css).not.toContain('.g-possheet-title');
    expect(/\n\.g-possheet-missing \{([^}]*)\}/.exec(css)?.[1]).toContain('color: var(--text-2);');
    const sheet = read('app/screens/graph/PositionSheet.tsx');
    expect(sheet).toContain('<SheetHeader\n        title={position.name}');
    expect(sheet).toContain('className="g-possheet-missing"');
    expect(sheet).not.toContain('style=');
    // A long name wraps in that head instead of being cut.
    const title =
      /\n\.k-sheethead__title \{([^}]*)\}/.exec(
        code(read('app/ui/tokens.css'), 'tokens.css'),
      )?.[1] ?? '';
    expect(title).toContain('overflow-wrap: anywhere;');
    expect(title).not.toContain('nowrap');
  });
});

// ─── The four Phase-4 folders build on the kit ───────────────────────────────

const PHASE4_FOLDERS = ['library', 'inbox', 'settings', 'capture'] as const;
const phase4Files = (keep: RegExp): string[] =>
  PHASE4_FOLDERS.flatMap((folder) => filesUnder(join(SRC, 'app/screens', folder), keep));

describe('Phase-4 folders use the kit (§5)', () => {
  it('finds files to scan in every folder', () => {
    for (const folder of PHASE4_FOLDERS) {
      expect(phase4Files(/\.tsx$/).some((rel) => rel.includes(`/screens/${folder}/`))).toBe(true);
    }
  });

  it('no raw k-card or k-section-label class string: <Card> and <SectionLabel> render them', () => {
    // The bare block class only; modifiers such as k-card--flush are not matched.
    const raw = /(?<![\w-])k-(?:card|section-label)(?![\w-])/;
    const offenders = phase4Files(/\.tsx$/).filter((rel) => raw.test(read(rel)));
    expect(offenders).toEqual([]);
  });

  it('no CSSProperties (a style-object factory hides from the style={{ count)', () => {
    const offenders = phase4Files(/\.tsx?$/).filter((rel) => read(rel).includes('CSSProperties'));
    expect(offenders).toEqual([]);
  });
});

// ─── technique.css: what DecisionTree used to paint inline ───────────────────

const TECHNIQUE_CSS = code(
  read('app/screens/technique/technique.css'),
  'app/screens/technique/technique.css',
);

/** The declarations of the rule whose selector is exactly `selector` ('' when absent). */
function ruleOf(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[\\n}])\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
}

/** The value of `property` in the rule for `selector`, lowercased ('' when absent). */
function valueOf(selector: string, property: string): string {
  const body = ruleOf(TECHNIQUE_CSS, selector);
  return (new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+);`).exec(body)?.[1] ?? '')
    .trim()
    .toLowerCase();
}

describe('technique.css replaces the DecisionTree inline styles (§1.2)', () => {
  it("bullets: one .t-bullet[data-depth='N'] rule per level, 14 px a level, up to BULLET_DEPTH_MAX", () => {
    expect(BULLET_DEPTH_MAX).toBe(6);
    for (let depth = 1; depth <= BULLET_DEPTH_MAX; depth += 1) {
      expect(valueOf(`.t-bullet[data-depth='${depth}']`, 'margin-left'), `depth ${depth}`).toBe(
        `${depth * 14}px`,
      );
    }
    expect(ruleOf(TECHNIQUE_CSS, `.t-bullet[data-depth='0']`)).toBe('');
    expect(ruleOf(TECHNIQUE_CSS, `.t-bullet[data-depth='${BULLET_DEPTH_MAX + 1}']`)).toBe('');
  });

  it('the block is the one appended at the end of technique.css', () => {
    const raw = read('app/screens/technique/technique.css');
    const headers = [...raw.matchAll(/\/\* ─── ([^─]+?) ─/g)].map((m) => m[1]);
    expect(headers.at(-1)).toBe('Inline-style purge (phase4 spec §5, P4-T7)');
    const block = raw.slice(raw.lastIndexOf('/* ─── Inline-style purge'));
    expect(block).toContain(`.t-bullet[data-depth='${BULLET_DEPTH_MAX}']`);
  });
});

describe('WhyTab and DecisionTree render words and data attributes, not inline styles', () => {
  const concept = (id: string, layerNo: number): ConceptRow => ({
    id,
    name: id,
    layer: layerNo,
    universal: 0,
    description: '',
    updated_at: '2026-09-27T08:00:00.000Z',
    deleted_at: null,
  });

  it('WhyTab: each concept card says its layer in words, with no style and no colour hook', () => {
    const html = renderToStaticMarkup(
      createElement(WhyTab, {
        concepts: [concept('frames', 3), concept('long_game', 12)],
        onNavigate: () => undefined,
      }),
    );
    expect(html).toContain('<button type="button" class="t-concept t-concept--tappable">');
    for (const name of ['Physics', 'Long Game']) expect(html).toContain(`>${name}</span>`);
    expect(html).not.toContain('data-layer');
    expect(html).not.toContain('style=');
  });

  it('DecisionTree: details carry data-depth from their step, clamped to BULLET_DEPTH_MAX, and no style attribute', () => {
    // bulletDepth() is two spaces a level; 18 spaces is depth 9. The top
    // bullet is a numbered step; the deeper ones are its details, indented
    // from the step (depth - 1), the deepest clamped.
    const md = ['- top', '  - one', '    - two', `${' '.repeat(18)}- nine`].join('\n');
    const html = renderToStaticMarkup(createElement(DecisionTree, { notesMd: md }));
    expect(html).toContain('<li class="t-step"><span class="t-step__num">1</span>');
    const depths = [...html.matchAll(/class="t-bullet" data-depth="(\d+)"/g)].map((m) => m[1]);
    expect(depths).toEqual(['0', '1', String(BULLET_DEPTH_MAX)]);
    expect(html).not.toContain('style=');
  });
});

// ─── §6.0 alias sweep ────────────────────────────────────────────────────────

/** The §6.0 preflight grep: every legacy alias, closing paren included. */
const ALIAS_REF =
  /var\(--(?:text|muted|faint|surface-2|surface-3|success|warn|accent-soft|success-soft|warn-soft|danger-soft|gold|srs-mastered|srs-reviewing|srs-learning|srs-due|srs-new|type-[a-z-]+|space-[0-9]+|radius-(?:sm|md|lg|full)|fs-(?:xs|sm|md|lg|xl)|dur-med|spring|shadow-[123]|fab-glow|touch-target|tabbar-height)\)/g;

const TOKENS = read('app/ui/tokens.css');
const COMPAT_BANNER = '  /* ── compat — removed in Phase 4';

/** tokens.css as it reads once P4-T8 deletes the compat block (unchanged if already gone). */
function tokensWithoutCompat(): string {
  const start = TOKENS.indexOf(COMPAT_BANNER);
  if (start < 0) return TOKENS;
  const end = TOKENS.indexOf('\n}', start);
  return TOKENS.slice(0, start) + TOKENS.slice(end + 1);
}

describe('§6.0 alias sweep: nothing under src depends on the compat block', () => {
  const SOURCES = filesUnder(SRC, /\.(tsx?|css)$/);

  it('the §6.0 grep is empty for the whole of src (tokens.css aside)', () => {
    const hits = SOURCES.filter((rel) => rel !== 'app/ui/tokens.css').flatMap((rel) =>
      [...read(rel).matchAll(ALIAS_REF)].map((m) => `${rel}: ${m[0]}`),
    );
    expect(hits).toEqual([]);
  });

  it('every var(--x) under src resolves with the compat block removed', () => {
    const stripped = tokensWithoutCompat();
    const defined = new Set([...stripped.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((m) => m[1]));
    expect(defined.has('--text-1')).toBe(true);
    const missing: string[] = [];
    for (const rel of SOURCES) {
      const text = rel === 'app/ui/tokens.css' ? stripped : read(rel);
      // Same rule as f4-design's src-wide scan (it also reads comments): a
      // name ending in '-' is a template prefix that some token must extend.
      for (const m of text.matchAll(/var\((--[a-z0-9-]+)/g)) {
        const name = m[1] ?? '';
        const ok = name.endsWith('-')
          ? [...defined].some((token) => token?.startsWith(name))
          : defined.has(name);
        if (!ok) missing.push(`${rel}: ${name}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
