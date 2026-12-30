/**
 * Docs contract (Phase 2 follow-up C1 / C2; Phase 3 follow-up C-docs).
 * docs/SPEC.md, docs/GUIDE.md (the README until 2026-12; the new one is held by
 * tests/readme.test.ts) and docs/graph-v2-checklist.md state facts the code
 * decides: the long-press menu's items, the technique detail's hosts, which
 * screens write which graph deep link, the bundle arithmetic, the commit of
 * every follow-up fix — and, since Phase 3, the Settings sections, the haptic
 * patterns, the kit and its props, the repository layout, the entry chunk's
 * lazy modules and the guide's learning-loop prose — and, since Phase 4,
 * the guide's screens and shell prose, its test and smoke-step counts, and
 * the Phase 4 final gate (no retired name left under src, tests or docs) —
 * and, since the plan-audit docs round, the guide's layout-sync sentence,
 * SPEC §8's a11y exception list, the release step numbers (SPEC §14, the
 * checklist, the guide) and the checklist's consolidated phone list.
 * Each case reads the claim from the doc and checks it against the source (or
 * against the doc's own numbers), so a change that makes one of them false
 * fails here instead of drifting silently. When a case fails after a real
 * code change, update the doc sentence it quotes; the test names the section.
 *
 * Only prose is matched, never a line number: the docs are hard-wrapped, so
 * every read goes through `flat` (whitespace collapsed) or `prose` (a JSDoc
 * comment's ` * ` prefixes dropped too).
 */
import ts from 'typescript';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { HAPTIC_PATTERNS, type HapticKind } from '../src/app/pwa/haptics';
import { CAPTURE_COPY } from '../src/app/screens/capture/captureCopy';
import { DEDUP_COPY } from '../src/app/screens/dedup/dedupCopy';
import { LongPressMenuBody } from '../src/app/screens/graph/LongPressMenu';
import { INBOX_COPY } from '../src/app/screens/inbox/inboxCopy';
import { segmentCue } from '../src/app/screens/rehearse/RehearseScreen';
import { PHASES } from '../src/app/screens/rehearse/rehearseLogic';
import { LIBRARY_SORTS } from '../src/app/screens/library/libraryLogic';
import { SUMMARY_COPY } from '../src/app/screens/review/reviewLogic';
import { REDUCED_MOTION_KEY } from '../src/app/screens/settings/motionStore';
import { SETTINGS_COPY } from '../src/app/screens/settings/settingsCopy';
import SettingsScreen from '../src/app/screens/settings/SettingsScreen';
import {
  rehearsePettlep,
  reviewMix,
  weeklyTarget,
} from '../src/app/screens/settings/settingsStore';
import { TEXT_SIZE_OPTIONS } from '../src/app/screens/settings/textSizeStore';
import { FINE_POINTER_QUERY } from '../src/app/ui/hooks/useFinePointer';
import { BP_PANEL, BP_RAIL } from '../src/app/ui/hooks/useMediaQuery';
import { GRADE_QUALITIES, gradeHaptic } from '../src/app/ui/kit/GradeRow';
import { HELP_KEY, NAV_CHORD, SHORTCUTS } from '../src/app/ui/layout/shortcuts';
import { THEME_KEY } from '../src/app/ui/theme';
import { GRADE_LABELS, SYNC_TABLE_NAMES } from '../src/shared/constants';
import { srsLabel } from '../src/app/screens/technique/techniqueLogic';
import { rulesCanIPath } from '../src/app/nav';
import { PER_GROUP } from '../src/app/search/SearchResults';
import { searchRecents } from '../src/app/search/recents';
import { RECENTS_MAX } from '../src/app/search/searchModel';
import { entryWithQuery } from '../src/app/search/searchStore';
import { buildSearchIndex, search } from '../src/shared/search';
import { CARD_COPY } from '../src/shared/situation';
import {
  BUDGET_MARGIN_PERCENT,
  BUDGET_STEP_BYTES,
  DECISION,
  FALLBACK_CAPS,
  FALLBACK_DECISION,
  KIB,
  LOAD_PATH_BUDGET_BYTES,
  LOAD_PATH_CHUNKS,
  REPORTED,
  budgetFor,
} from '../scripts/perf/budgets.mjs';
import { code, staticClosure } from './helpers/staticImports';
import {
  constValue,
  countTests,
  isRequireCallee,
  guideCountFits,
  guideCountWindow,
  requireNames,
  sidesOf,
  uncountable,
  type SuitePin,
} from './helpers/suiteCount';
import { entryKind, listDir, vitestFiles } from './helpers/walk';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const SPEC = read('docs/SPEC.md');
const CHECKLIST = read('docs/graph-v2-checklist.md');
const GUIDE = read('docs/GUIDE.md');
const URL_STATE = read('src/app/screens/graph/urlState.ts');

/** Hard wraps collapsed, so a phrase matches across the doc's line breaks. */
const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** A source file's comments as one line of prose (` * ` prefixes dropped). */
const prose = (text: string): string => flat(text.replace(/^\s*\/?\*+\/?/gm, ' '));

/** Every .ts / .tsx file under `dir`, as a repo-relative path with `/`. */
function sources(dir: string, out: string[] = []): string[] {
  for (const entry of listDir(dir)) {
    const full = join(dir, entry);
    const kind = entryKind(full);
    if (kind === null) continue;
    if (kind === 'dir') sources(full, out);
    else if (/\.tsx?$/.test(entry)) out.push(relative(ROOT, full).split(sep).join('/'));
  }
  return out;
}

const APP = sources(join(ROOT, 'src/app')).sort();
const GRAPH_DIR = 'src/app/screens/graph/';
const OUTSIDE_GRAPH = APP.filter((file) => !file.startsWith(GRAPH_DIR));
/** src/shared — where helpers every screen uses build their links (drillHrefs). */
const SHARED = sources(join(ROOT, 'src/shared')).sort();

/** `code(read(file))`, read and stripped once: several contracts scan all of src/app. */
const stripped = new Map<string, string>();
const codeOf = (file: string): string => {
  let text = stripped.get(file);
  if (text === undefined) {
    text = code(read(file), file);
    stripped.set(file, text);
  }
  return text;
};

/** The files whose CODE (comments removed) matches `pattern`. */
const filesWhoseCode = (files: readonly string[], pattern: RegExp): string[] =>
  files.filter((file) => pattern.test(codeOf(file)));

/** The SPEC top-level bullet that starts with `- **<title>**`, up to the next one. */
function specBullet(title: string): string {
  const start = SPEC.indexOf(`\n- **${title}**`);
  if (start < 0) throw new Error(`docs/SPEC.md has no bullet "**${title}**"`);
  const rest = SPEC.slice(start + 1);
  const end = rest.slice(1).search(/\n(?:- |#)/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

/** The section under `heading` (first match after `from`), up to the next heading at its level or above. */
function section(doc: string, heading: string, from = 0): string {
  const start = doc.indexOf(`\n${heading}\n`, from);
  if (start < 0) throw new Error(`no section "${heading}"`);
  const level = /^#+/.exec(heading)?.[0].length ?? 2;
  const body = doc.slice(start + heading.length + 2);
  const next = new RegExp(`\\n#{1,${level}} `).exec(body);
  return next === null ? body : body.slice(0, next.index);
}

/** A markdown table's rows as trimmed cells (header and divider dropped). */
function tableRows(markdown: string): string[][] {
  return markdown
    .split('\n')
    .filter((line) => line.startsWith('|') && !/^\|\s*-/.test(line))
    .slice(1)
    .map((line) =>
      line
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim()),
    );
}

/** A table's header cells. */
function tableHeader(markdown: string): string[] {
  const line = markdown.split('\n').find((l) => l.startsWith('|')) ?? '';
  return line
    .slice(1, -1)
    .split('|')
    .map((cell) => cell.trim());
}

/** A markdown list's top-level items, each with its indented continuation lines. */
function listItems(markdown: string): string[] {
  const items: string[] = [];
  for (const line of markdown.split('\n')) {
    if (line.startsWith('- ')) items.push(line);
    else if (line.startsWith('  ') && items.length > 0 && !/^\s*$/.test(line)) {
      items[items.length - 1] += `\n${line}`;
    }
  }
  return items;
}

/** "128.80 kB / 43.54 gz" → [128.8, 43.54]. */
const kbPair = (cell: string): number[] =>
  [...cell.matchAll(/([\d.]+) (?:kB|gz)/g)].map((m) => Number(m[1]));

// ─── C1: SPEC §7 ────────────────────────────────────────────────────────────

describe('SPEC §7 matches the graph code (follow-up C1)', () => {
  it('names the long-press menu items LongPressMenuBody renders, in order', () => {
    const html = renderToStaticMarkup(<LongPressMenuBody onPick={() => {}} />);
    const rendered = [...html.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(rendered.length).toBeGreaterThan(0);

    const graph = flat(specBullet('Graph `/graph`'));
    const claim = /long-press position = menu \(([^,)]+), plan §9 #2\)/.exec(graph)?.[1];
    expect(claim, 'SPEC §7 Graph: "long-press position = menu (…, plan §9 #2)"').toBeDefined();
    expect(claim?.split(' / ')).toEqual(rendered);

    // The position sheet bullet names the menu item that opens it.
    const positionSheet = flat(specBullet('Position sheet on graph'));
    expect(positionSheet).toContain(`long-press menu's "${rendered.at(-1) ?? ''}"`);
  });

  it('names only the technique detail hosts that exist: no modal technique sheet', () => {
    // The detail view has two hosts: the graph's sheet body and the route.
    expect(filesWhoseCode(APP, /from '\.\/TechniqueDetail'/)).toEqual([
      'src/app/screens/technique/TechniqueScreen.tsx',
      'src/app/screens/technique/TechniqueSheet.tsx',
    ]);
    // The sheet body is imported only by the graph (lazily), and wraps no kit Sheet.
    expect(filesWhoseCode(APP, /['"](?:\.\.\/technique|\.)\/TechniqueSheet['"]/)).toEqual([
      'src/app/screens/graph/GraphScreen.tsx',
    ]);
    expect(
      code(read('src/app/screens/graph/GraphScreen.tsx'), 'src/app/screens/graph/GraphScreen.tsx'),
    ).toMatch(/import\('\.\.\/technique\/TechniqueSheet'\)/);
    expect(
      code(
        read('src/app/screens/technique/TechniqueSheet.tsx'),
        'src/app/screens/technique/TechniqueSheet.tsx',
      ),
    ).not.toMatch(/kit\/Sheet/);
    expect(APP.filter((file) => /SheetHost/.test(file))).toEqual([]);

    const bullet = flat(specBullet('Technique detail'));
    expect(bullet).not.toMatch(/modal kit sheet/);
    expect(bullet).toContain("the graph's non-modal sheet (phone) or of the desktop panel");
    expect(bullet).toContain('The standalone `/technique/*` route');
    expect(bullet).toContain('There is no modal technique sheet');
  });

  it('?concept=: conceptGraphHref is the only writer outside the graph, used by the Why tab and the search, as SPEC and urlState.ts say', () => {
    // Code: one writer outside the graph, conceptGraphHref, and its two callers.
    expect(filesWhoseCode(OUTSIDE_GRAPH, /[?&]concept=/)).toEqual(['src/app/nav.ts']);
    expect(code(read('src/app/nav.ts'), 'src/app/nav.ts')).toMatch(
      /export function conceptGraphHref\(/,
    );
    expect(filesWhoseCode(OUTSIDE_GRAPH, /conceptGraphHref\((?!conceptId)/)).toEqual([
      'src/app/screens/library/LibraryResults.tsx',
      'src/app/screens/technique/TechniqueScreen.tsx',
      'src/app/search/SearchSheet.tsx',
    ]);
    expect(
      code(
        read('src/app/screens/technique/TechniqueScreen.tsx'),
        'src/app/screens/technique/TechniqueScreen.tsx',
      ),
    ).toMatch(/case 'concept':\s*navigate\(conceptGraphHref\(target\.id\)\)/);
    // Review links the selection hash, not a concept; the positions of the
    // week's theme open the Library (they replaced the fixed focus list, §7).
    const WEEK_CARD = 'src/app/screens/today/WeekCard.tsx';
    expect(code(read(WEEK_CARD), WEEK_CARD)).toContain('to={libraryPositionPath(area.positionId)}');
    expect(
      filesWhoseCode(
        APP.filter((file) => file.startsWith('src/app/screens/today/')),
        /\/graph#/,
      ),
    ).toEqual([]);
    expect(
      code(read('src/app/screens/review/ReviewCard.tsx'), 'src/app/screens/review/ReviewCard.tsx'),
    ).toMatch(/pathname: '\/graph', hash: `#\$\{graphHashId\(card\.technique\.id\)\}` \}/);

    // Docs: no "Today / Review ?concept= links", and the real writer named.
    const graph = flat(specBullet('Graph `/graph`'));
    expect(graph).not.toMatch(/Today \/ Review \/ Why-tab `\?concept=/);
    expect(graph).toContain(
      'Outside the graph, `conceptGraphHref` (`nav.ts`) is the one `?concept=` writer: the Why tab of the standalone `/technique/*` route and a concept the search found link with it',
    );
    expect(graph).toContain(
      'Review\'s "See on the map" links `/graph#<id>`; the positions of Today\'s theme open the Library instead, `/library/<id>`',
    );
    const urlState = prose(URL_STATE);
    expect(urlState).not.toMatch(/Today \/ Review \/ the technique Why tab/);
    expect(urlState).toContain(
      'Outside the graph, `conceptGraphHref` (nav.ts, one id) is the one `?concept=` writer: the Why tab of the standalone `/technique/*` route and a concept the search found link with it',
    );
  });

  it("?nav=tonight: Today's drill card is its one writer outside the graph, as SPEC and urlState.ts say", () => {
    // Code: the literal is built in src/shared (drillHrefs().tonightHref), so
    // the scan covers src/shared as well as src/app — a scan of src/app alone
    // is blind to it — and the one app file outside the graph that renders
    // that href is Today's screen.
    expect(filesWhoseCode([...OUTSIDE_GRAPH, ...SHARED], /nav=tonight/)).toEqual([
      'src/shared/situation.ts',
    ]);
    expect(code(read('src/shared/situation.ts'), 'src/shared/situation.ts')).toContain(
      'tonightHref: `/graph?nav=tonight#${hashId}`',
    );
    expect(filesWhoseCode(OUTSIDE_GRAPH, /\btonightHref\b/)).toEqual([
      'src/app/screens/today/TodayScreen.tsx',
    ]);
    expect(
      code(read('src/app/screens/today/TodayScreen.tsx'), 'src/app/screens/today/TodayScreen.tsx'),
    ).toContain('mapHref={model.drill.hrefs.tonightHref}');

    // Docs: the writer named, the "nobody writes it yet / planned" wording gone.
    const writer =
      'one writer outside the graph is Today\'s drill card, whose "See on the map" links `drillHrefs().tonightHref` = `/graph?nav=tonight#<rawId>`';
    const graph = flat(specBullet('Graph `/graph`'));
    expect(graph).toContain(writer);
    const urlState = prose(URL_STATE);
    expect(urlState).toContain(writer.replace(/^one/, 'Its one'));
    for (const [name, text] of [
      ['SPEC Graph bullet', graph],
      ['urlState.ts', urlState],
    ] as const) {
      expect(text, name).not.toMatch(/nothing outside the graph writes it yet/);
      expect(text, name).not.toMatch(/No screen outside the graph writes `\?nav=tonight` yet/);
      expect(text, name).not.toMatch(/drill card is planned to (?:link|write)/);
    }
    // The checklist's Phase 2 row names the shipped link, not a planned one.
    const checklist = flat(CHECKLIST);
    expect(checklist).not.toMatch(/planned Today drill link/);
    expect(checklist).toContain(
      `(Today's drill link, shipped in Phase 3: the drill card's "See on the map")`,
    );
  });
});

// ─── Bundle: the owner decision of 2026-09-28 (SPEC §13 ↔ budgets.mjs ↔ checklist) ───

describe('bundle budget: the owner decision of 2026-09-28 (SPEC §13, budgets.mjs, the checklist)', () => {
  const spec = flat(specBullet('Bundle'));
  const perf = flat(specBullet('`npm run graph:perf`'));
  const measured = DECISION.measuredBytes;
  const budget = budgetFor(measured);
  /** 276044 → "276 044": the docs group bytes by three with a space. */
  const B = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  /** "276 044" → 276044. */
  const bytes = (text: string | undefined): number => Number((text ?? '').replace(/ /g, ''));
  const kib = (n: number): string => `${n / KIB} KiB`;

  const shas = /Before \(([0-9a-f]{7})\) → after \(([0-9a-f]{7})\), per chunk:/.exec(spec);
  const [beforeSha, afterSha] = (shas ?? []).slice(1);
  /** SPEC's "`<chunk>` <before> B → <after> B (−<delta> B)" rows. */
  const perChunk = new Map(
    [...spec.matchAll(/- `(\w+)` ([\d ]+) B → ([\d ]+) B \(−([\d ]+) B\)/g)].map((m) => [
      m[1] ?? '',
      { before: bytes(m[2]), after: bytes(m[3]), delta: bytes(m[4]) },
    ]),
  );
  const beforeTotal = LOAD_PATH_CHUNKS.reduce(
    (sum, name) => sum + (perChunk.get(name)?.before ?? NaN),
    0,
  );
  const offPath = /`dagre` ([\d ]+) B and `skeleton\.worker` ([\d ]+) B, unchanged;/.exec(spec);
  const dagre = bytes(offPath?.[1]);
  const worker = bytes(offPath?.[2]);

  it('SPEC §13 records the decision, what it supersedes, and no open decision', () => {
    expect(DECISION.date).toBe('2026-09-28');
    expect(spec).toContain(`**Owner decision (${DECISION.date}): "cut code + honest budget".**`);
    expect(spec).toContain(
      'supersedes plan §7\'s "graph chunk ≤ 260 kB" and the Phase 5 spec\'s OQ4 set',
    );
    expect(spec).not.toContain('Open owner decision');
    expect(perf).not.toMatch(/The graph chunk must be ≤ 260 KiB/);
  });

  it('the after column is the recorded measurement, and the sums hold', () => {
    expect(shas, 'SPEC §13 Bundle: "Before (<sha>) → after (<sha>), per chunk:"').not.toBeNull();
    expect(afterSha).toBe(DECISION.sha);
    expect([...perChunk.keys()]).toEqual([...LOAD_PATH_CHUNKS]);
    for (const name of LOAD_PATH_CHUNKS) {
      const row = perChunk.get(name);
      expect(row?.after, name).toBe(DECISION.chunks[name]);
      expect((row?.before ?? NaN) - (row?.after ?? NaN), name).toBe(row?.delta);
    }
    expect(spec).toContain(
      `**load path** (\`GraphScreen\` + \`xyflow\`) ${B(beforeTotal)} B → **${B(measured)} B** ` +
        `(−${B(beforeTotal - measured)} B;`,
    );
    expect(
      offPath,
      'SPEC §13 Bundle: "`dagre` N B and `skeleton.worker` N B, unchanged;"',
    ).not.toBeNull();
    expect(spec).toContain(
      `the OQ4 set (the load path + \`dagre\`) ${B(beforeTotal + dagre)} B → ${B(measured + dagre)} B.`,
    );
    expect(spec).toContain(
      `At ${DECISION.sha} \`npm run graph:perf:bundle\` passes: the load path is ${B(measured)} B ` +
        `(${(measured / KIB).toFixed(2)} KiB;`,
    );
    expect(spec).toContain(`against ${B(budget)} B`);
  });

  it('the budget is budgetFor(measured): the smallest 5 KiB step over +3 %, stated with its rule', () => {
    expect(LOAD_PATH_BUDGET_BYTES).toBe(budget);
    expect([BUDGET_MARGIN_PERCENT, BUDGET_STEP_BYTES]).toEqual([3, 5 * KIB]);
    expect(budget % BUDGET_STEP_BYTES).toBe(0);
    expect(budget * 100).toBeGreaterThanOrEqual(measured * 103);
    expect((budget - BUDGET_STEP_BYTES) * 100).toBeLessThan(measured * 103);
    expect(spec).toContain('`budgetFor(measured) = ceil(measured × 1.03 / 5120) × 5120`');
    expect(spec).toContain(
      `For ${B(measured)} B at ${DECISION.sha} that is **${kib(budget)} (${B(budget)} B)**, ` +
        `${B(budget - measured)} B of headroom.`,
    );
    expect(spec.startsWith(`- **Bundle** (graph load path ≤ ${kib(budget)}, fallback caps;`)).toBe(
      true,
    );
    // The graph:perf bullet's budget line says the same.
    expect(perf).toContain(
      `the graph load path (\`GraphScreen\` + \`xyflow\`) must be ≤ ${kib(budget)} ` +
        `(${B(budget)} B), \`dagre\` ≤ ${kib(FALLBACK_CAPS.dagre)} and \`skeleton.worker\` ≤ ` +
        `${kib(FALLBACK_CAPS['skeleton.worker'])}`,
    );
  });

  it('the fallback caps: the 2026-09-29 decision, the load path rule over the recorded sizes', () => {
    // The sizes SPEC records for both builds are the decision's measurement.
    expect({ dagre, 'skeleton.worker': worker }).toEqual(FALLBACK_DECISION.chunks);
    expect(FALLBACK_DECISION.date).toBe('2026-09-29');
    for (const [name, measured] of Object.entries(FALLBACK_DECISION.chunks)) {
      const cap = budgetFor(measured);
      expect(FALLBACK_CAPS[name as keyof typeof FALLBACK_CAPS], name).toBe(cap);
      expect(spec, name).toContain(`${B(measured)} B → ${B(cap)} B, ${B(cap - measured)} B`);
    }
    expect(spec).toContain(
      `Owner decision ${FALLBACK_DECISION.date} (PR #7 review): each cap is the load path's ` +
        `rule over the chunk's own measurement at ${FALLBACK_DECISION.sha}, ` +
        '`budgetFor(measured)`',
    );
    expect(spec).toContain('recorded as `FALLBACK_DECISION` in `budgets.mjs`');
  });

  it('SPEC §13 names each cap and every reported chunk, and each reported chunk is a lazy import or a worker', () => {
    for (const [name, cap] of Object.entries(FALLBACK_CAPS)) {
      expect(cap % KIB, name).toBe(0);
      expect(spec, name).toContain(`\`${name}\` ≤ ${kib(cap)} (${B(cap)} B)`);
      expect(LOAD_PATH_CHUNKS as readonly string[], name).not.toContain(name);
    }
    const reported = REPORTED.map((r) => r.chunk);
    expect(new Set(reported).size).toBe(reported.length);
    for (const chunk of reported) {
      expect(spec, chunk).toMatch(new RegExp(`\`${chunk}\` [\\d ]+ B`));
      expect([...LOAD_PATH_CHUNKS, ...Object.keys(FALLBACK_CAPS)], chunk).not.toContain(chunk);
      // Some module under src/app loads it through a dynamic import (its chunk's
      // name), or starts it as a worker.
      const loads = chunk.endsWith('.worker')
        ? new RegExp(`new Worker\\(\\s*new URL\\('[\\w./-]*/${chunk.replace('.', '\\.')}\\.ts'`)
        : new RegExp(`import\\(\\s*'[\\w./-]*/${chunk}'\\s*\\)`);
      expect(filesWhoseCode(APP, loads), `what loads '…/${chunk}' under src/app`).not.toEqual([]);
    }
  });

  it('the checklist records the same decision, and nothing in it is left open', () => {
    const decision = section(CHECKLIST, '### Bundle: the owner decision (2026-09-28)');
    expect(flat(decision)).toContain(
      `**Owner decision (${DECISION.date}): "cut code + honest budget"**`,
    );
    expect(tableHeader(decision)).toEqual([
      'Chunk',
      `Before (${beforeSha ?? ''})`,
      `After (${DECISION.sha})`,
      'Change',
      'Rule',
    ]);
    const row = (name: string): string[] =>
      tableRows(decision).find((cells) => cells[0] === name) ?? [];
    for (const name of LOAD_PATH_CHUNKS) {
      const c = perChunk.get(name);
      expect(row(`\`${name}\``), name).toEqual([
        `\`${name}\``,
        `${B(c?.before ?? NaN)} B`,
        `${B(DECISION.chunks[name])} B`,
        `−${B(c?.delta ?? NaN)} B`,
        'load path',
      ]);
    }
    expect(row('**graph load path**')).toEqual([
      '**graph load path**',
      `**${B(beforeTotal)} B**`,
      `**${B(measured)} B**`,
      `−${B(beforeTotal - measured)} B`,
      `≤ ${kib(budget)} (${B(budget)} B): PASS, ${B(budget - measured)} B to spare`,
    ]);
    for (const [name, cap] of Object.entries(FALLBACK_CAPS)) {
      expect(row(`\`${name}\``).at(-1), name).toBe(`own cap ≤ ${kib(cap)} (${B(cap)} B): PASS`);
    }
    expect(row('`dagre`')[2]).toBe(`${B(dagre)} B`);
    expect(flat(decision)).toContain(
      `\`ceil(${B(measured)} × 1.03 / 5120) × 5120\` = ${B(budget)} B`,
    );

    // The deferred-items table and the owner-decision list point at it.
    const deferred = tableRows(
      section(CHECKLIST, '## Deferred plan §7 items (not covered by this checklist)'),
    );
    const item = deferred.find((cells) => cells[0]?.startsWith('Bundle budget')) ?? [];
    expect(item[1]).toContain(`Resolved by the owner decision of ${DECISION.date}`);
    expect(item[1]).toContain(
      `${B(measured)} B at ${DECISION.sha} ≤ ${kib(budget)} (${B(budget)} B)`,
    );
    expect(flat(section(CHECKLIST, '### Owner decisions (Phase 5)'))).toContain(
      `**The graph bundle budget**: decided ${DECISION.date}`,
    );
    const phone = flat(section(CHECKLIST, '## Phone: pending owner, all phases'));
    expect(phone).not.toContain('the graph bundle budget (');
    expect(flat(CHECKLIST)).not.toMatch(/260 kB budget is an open owner decision/);
  });

  it('the checklist Phase 2 table (history) still adds up, and SPEC §13 quotes its load path', () => {
    const BUDGET_KB = 260;
    const phase2 = CHECKLIST.indexOf('\n## Phase 2: learning modes');
    expect(phase2).toBeGreaterThan(0);
    const bundle = section(
      CHECKLIST,
      '### Bundle (plan §7 budget: graph chunk ≤ 260 kB min)',
      phase2,
    );
    const header = tableHeader(bundle);
    const head = header.findIndex((cell) => cell.startsWith('HEAD ('));
    const sha = /^HEAD \(([0-9a-f]{7})\)$/.exec(header[head] ?? '')?.[1];
    expect(sha, 'the Phase 2 table: "HEAD (<sha>)"').toBeDefined();
    const row = (name: string): string[] =>
      tableRows(bundle).find((cells) => cells[0] === name) ?? [];
    const [screen = NaN, screenGz = NaN] = kbPair(row('`GraphScreen`')[head] ?? '');
    const [xyflow = NaN, xyflowGz = NaN] = kbPair(row('`xyflow`')[head] ?? '');
    const path = row('**graph load path**');
    const [total = NaN, totalGz = NaN] = kbPair(path[head] ?? '');
    expect(screen + xyflow).toBeCloseTo(total, 2);
    expect(screenGz + xyflowGz).toBeCloseTo(totalGz, 2);
    const over = (total - BUDGET_KB).toFixed(2);
    const pct = (((total - BUDGET_KB) / BUDGET_KB) * 100).toFixed(1);
    expect(path.at(-1)).toContain(`${over} kB (${pct} %) over the 260 kB budget`);
    expect(path.at(-1)).toContain(`owner decision ${DECISION.date}`);
    expect(path.at(-1)).not.toContain('open owner decision');
    expect(flat(bundle)).toContain(`Breakdown of the ${total.toFixed(2)} kB load path at ${sha}`);
    expect(spec).toContain(`${total.toFixed(2)} kB at ${sha ?? ''} (Phase 2)`);
  });
});

// ─── C2: the checklist's Phase 2 follow-up rows ─────────────────────────────

describe('checklist: every Phase 2 follow-up fix names its commit (follow-up C2)', () => {
  const phase2Start = CHECKLIST.indexOf('\n## Phase 2: learning modes');
  const phase2 = CHECKLIST.slice(phase2Start, CHECKLIST.indexOf('\n## Deferred plan §7 items'));
  const COMMIT = { A: '81044ee', B: '7cae115', C: 'b5b67e2' } as const;

  it('lists A1–A8, B1–B7 and C1–C2 once each, FIXED in their group commit', () => {
    const rows = tableRows(section(CHECKLIST, '### Phase 2 follow-up (A / B / C)'));
    const ids = rows.map((cells) => /^([ABC]\d):/.exec(cells[0] ?? '')?.[1]);
    expect(ids).toEqual([
      ...['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8'],
      ...['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'],
      ...['C1', 'C2'],
    ]);
    for (const [item, status, device] of rows) {
      const group = (item ?? '').charAt(0) as keyof typeof COMMIT;
      expect(status, item).toMatch(new RegExp(`^FIXED in ${COMMIT[group]}\\b`));
      expect(['—', 'phone: pending owner'], item).toContain(device);
    }
  });

  it('every "Still open (Phase 2)" entry is FIXED with a commit sha', () => {
    const items = listItems(section(CHECKLIST, '### Still open (Phase 2)'));
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(item).toMatch(/^- FIXED in [0-9a-f]{7} \(/);
  });

  it('every row or item still waiting on a device says "phone: pending owner"', () => {
    const text = flat(phase2);
    expect(text).not.toMatch(/[Dd]evice pass pending/);
    // Each table row or list item that mentions "pending" uses the one label.
    const entries = [
      ...phase2.split('\n').filter((line) => line.startsWith('|')),
      ...listItems(phase2),
    ];
    const pending = entries.filter((entry) => /pending/i.test(entry));
    expect(pending.length).toBeGreaterThan(0);
    for (const entry of pending) expect(flat(entry)).toContain('phone: pending owner');
    // The five canvas follow-ups that only a phone can judge keep the label.
    const rows = tableRows(section(CHECKLIST, '### Phase 2 follow-up (A / B / C)'));
    const onPhone = rows
      .filter((cells) => cells[2] === 'phone: pending owner')
      .map((c) => c[0]?.slice(0, 2));
    expect(onPhone).toEqual(['B1', 'B2', 'B3', 'B4', 'B5']);
  });
});

// ─── Phase 3 follow-up C-docs: SPEC §2 / §7 / §8 / §13 and the guide ───────

/** The SPEC list item that starts with `- <prefix>` (bold or not), up to the next one. */
function specItem(prefix: string): string {
  const start = SPEC.indexOf(`\n- ${prefix}`);
  if (start < 0) throw new Error(`docs/SPEC.md has no list item "- ${prefix}"`);
  const rest = SPEC.slice(start + 1);
  const end = rest.slice(1).search(/\n(?:- |#)/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

/**
 * One kit entry of SPEC §8's Kit item: "`Name` (…)" up to its balanced
 * closing parenthesis, so a prop claim is read from its own component.
 */
function kitEntry(kit: string, name: string): string {
  const start = kit.indexOf(`\`${name}\` (`);
  if (start < 0) throw new Error(`SPEC §8 Kit has no entry "\`${name}\` (…)"`);
  let depth = 0;
  for (let i = kit.indexOf('(', start); i < kit.length; i += 1) {
    if (kit[i] === '(') depth += 1;
    else if (kit[i] === ')') {
      depth -= 1;
      if (depth === 0) return kit.slice(start, i + 1);
    }
  }
  throw new Error(`SPEC §8 Kit: "\`${name}\` (" is never closed`);
}

/** The top-level keys of `interface <name> { … }` in a source file (comments skipped). */
function interfaceKeys(source: string, name: string): string[] {
  const start = source.indexOf(`interface ${name} {`);
  if (start < 0) throw new Error(`no interface ${name}`);
  const body = source.slice(start, source.indexOf('\n}', start));
  return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1] ?? '');
}

describe('SPEC §7 Settings matches the Settings screen (Phase 3 follow-up C-docs)', () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <SettingsScreen />
    </MemoryRouter>,
  );
  // Modifier classes allowed: the Danger zone is `k-section-label k-section-label--danger`.
  // "Hardest 5" is Stats' second card, its room held while the figures load.
  const sections = [...html.matchAll(/<h2 class="k-section-label(?: [^"]*)?"[^>]*>([^<]+)<\/h2>/g)]
    .map((m) => (m[1] ?? '').replace(/&amp;/g, '&'))
    .filter((name) => name !== 'Hardest 5');
  // Read inside each case, so a missing bullet fails that case, not the file.
  const settingsBullet = (): string => flat(specBullet('Settings `/settings`'));

  it('names every section the screen renders, bold, in the same order', () => {
    const bullet = settingsBullet();
    expect(sections).toEqual([
      'Training',
      'Appearance',
      'AI',
      'Sync',
      'Backup',
      'Stats',
      'Account and security',
      'Danger zone',
      'About',
    ]);
    const at = sections.map((name) => bullet.indexOf(`**${name}**`));
    for (const [i, name] of sections.entries()) expect(at[i], name).toBeGreaterThan(0);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The v1 wording ("token, …") and the stray "- re-bootstrap" list item are gone.
    expect(bullet).not.toMatch(/\]: token,/);
    expect(specBullet('Settings `/settings`')).not.toMatch(/\n\s*- re-bootstrap/);
  });

  it('the Training section is the weekly-target stepper, with its real key and bounds', () => {
    const bullet = settingsBullet();
    expect(html).toContain('Weekly target');
    expect(html).toContain('aria-label="Fewer days"');
    expect(html).toContain('aria-label="More days"');
    expect(bullet).toContain('the **Weekly target** stepper: 1–7 active days a week, default 5');
    expect(bullet).toContain(`\`${weeklyTarget.key}\``);
    expect(bullet).toContain(`\`${THEME_KEY}\``);
    expect(bullet).toContain(`\`${REDUCED_MOTION_KEY}\``);
  });

  it('Mix positions and Imagery cues live where they act, not in Settings', () => {
    const bullet = settingsBullet();
    // Code: Settings never touches them; Review and Rehearse write them.
    const settingsCode = code(
      read('src/app/screens/settings/SettingsScreen.tsx'),
      'src/app/screens/settings/SettingsScreen.tsx',
    );
    expect(settingsCode).not.toMatch(/\b(?:reviewMix|rehearsePettlep)\b/);
    expect(html).not.toContain('Mix positions');
    expect(html).not.toContain('Imagery cues');
    expect(
      code(
        read('src/app/screens/review/ReviewScreen.tsx'),
        'src/app/screens/review/ReviewScreen.tsx',
      ),
    ).toMatch(/reviewMix\.set\(/);
    expect(
      code(
        read('src/app/screens/rehearse/RehearseScreen.tsx'),
        'src/app/screens/rehearse/RehearseScreen.tsx',
      ),
    ).toMatch(/rehearsePettlep\.set\(/);
    // Docs: the bullet says so, with the keys the settings really use.
    expect(bullet).toContain('The other two Phase 3 preferences live where they act');
    expect(bullet).toContain(`Review's "Mix positions" (\`${reviewMix.key}\``);
    expect(bullet).toContain(`Rehearse's "Imagery cues" (\`${rehearsePettlep.key}\``);
    expect(bullet).toContain('`settingsStore.createSetting`');
  });
});

describe('SPEC §7 Search states what the search does (UX redesign, 2026-12)', () => {
  const bullet = flat(specBullet('Search'));

  it('its numbers, its stored key and its addresses are the code’s', () => {
    expect(bullet).toContain('five rows each, then "Show N more"');
    expect(PER_GROUP).toBe(5);
    expect(bullet).toContain(
      `the last six opened from here (\`${searchRecents.key}\`, this device)`,
    );
    expect(RECENTS_MAX).toBe(6);
    expect(bullet).toContain('at most 400 ms later');
    expect(codeOf('src/app/search/SearchSheet.tsx')).toContain('const ARRIVE_MS = 400;');
    expect(bullet).toContain('(`searchQuery` in `history.state`)');
    expect(entryWithQuery(null, 'x')).toEqual({ searchQuery: 'x' });
    expect(bullet).toContain('(`/rules?q=`)');
    expect(rulesCanIPath('x')).toBe('/rules?q=x');
  });

  it('its examples hold: names as people say them, and one wrong letter', () => {
    const index = buildSearchIndex(
      ['Butterfly Guard', 'Single Leg X', 'Knee Slide', 'Triangle from Guard', 'Elbow Escape'].map(
        (name) => ({ item: name, name }),
      ),
    );
    const found = (query: string, loose = false): string[] =>
      search(index, query, { loose }).map((hit) => hit.item);
    expect(bullet).toContain('("but gu" is Butterfly Guard)');
    expect(found('but gu')).toEqual(['Butterfly Guard']);
    expect(bullet).toContain('"slx", "knee cut", "escapes", and "knee cu" on its way there');
    expect(found('slx')).toEqual(['Single Leg X']);
    expect(found('knee cut')).toEqual(['Knee Slide']);
    expect(found('knee cu')).toEqual(['Knee Slide']);
    expect(found('escapes')).toEqual(['Elbow Escape']);
    expect(bullet).toContain('One wrong letter ("trianlge") is forgiven only when no group');
    expect(found('trianlge')).toEqual([]);
    expect(found('trianlge', true)).toEqual(['Triangle from Guard']);
  });

  it('every page header has the magnifier but the Library list’s', () => {
    expect(bullet).toContain(
      "Every page header ends with its magnifier (`PageHeader`, §8), but the Library list's",
    );
    expect(filesWhoseCode(APP, /search=\{false\}/)).toEqual([
      'src/app/screens/library/LibraryScreen.tsx',
    ]);
    // Opened from the header, the `/` key and the end of the map's own answers,
    // shown by the shell's host, and nowhere else.
    expect(bullet).toContain(
      'the graph its own search, whose last row asks this one the same words',
    );
    expect(filesWhoseCode(APP, /\bopenSearch\(/)).toEqual([
      'src/app/App.tsx',
      'src/app/screens/graph/MapSearch.tsx',
      'src/app/search/SearchHost.tsx',
      'src/app/search/searchStore.ts',
      'src/app/ui/kit/PageHeader.tsx',
    ]);
  });
});

describe('SPEC §8 matches the kit, the hooks and the haptics (Phase 3 follow-up C-docs)', () => {
  const kitItem = (): string => flat(specItem('Kit (`src/app/ui/kit/`'));

  it('names every kit component file', () => {
    const kit = kitItem();
    const files = listDir(join(ROOT, 'src/app/ui/kit'))
      .filter((f) => f.endsWith('.tsx'))
      .map((f) => f.replace(/\.tsx$/, ''));
    expect(files.length).toBeGreaterThan(20);
    for (const name of files) expect(kit, name).toContain(`\`${name}\``);
  });

  it.each([
    ['Reveal', 'RevealProps', 'src/app/ui/kit/Reveal.tsx'],
    ['GradeRow', 'GradeRowProps', 'src/app/ui/kit/GradeRow.tsx'],
    ['CountUp', 'CountUpProps', 'src/app/ui/kit/CountUp.tsx'],
    ['StatRing', 'StatRingProps', 'src/app/ui/kit/StatRing.tsx'],
    ['ErrorBoundary', 'ErrorBoundaryProps', 'src/app/ui/kit/ErrorBoundary.tsx'],
  ])('the %s entry names every prop of %s', (name, props, file) => {
    const keys = interfaceKeys(read(file), props).filter((key) => key !== 'children');
    expect(keys.length).toBeGreaterThan(1);
    const entry = kitEntry(kitItem(), name);
    for (const key of keys) expect(entry, `${name}.${key}`).toContain(`\`${key}\``);
  });

  it('names the hooks outside the kit, at their real paths', () => {
    const hooks = flat(specItem('Hooks outside the kit'));
    for (const [hook, path] of [
      ['useWallClock', 'src/app/ui/useWallClock.ts'],
      ['useFinePointer', 'src/app/ui/hooks/useFinePointer.ts'],
    ] as const) {
      expect(code(read(path), path), path).toMatch(new RegExp(`export function ${hook}\\(`));
      expect(hooks).toContain(`\`${hook}()\` (\`${path}\``);
    }
    expect(hooks).toContain(`\`${FINE_POINTER_QUERY}\``);
  });

  it('the haptics item states every HAPTIC_PATTERNS entry, and who fires confirm / complete', () => {
    const haptics = flat(specItem('Haptics'));
    const pattern = (p: number | number[]): string =>
      typeof p === 'number' ? `${p} ms` : `[${p.join(', ')}]`;
    const kinds = Object.keys(HAPTIC_PATTERNS) as HapticKind[];
    expect(kinds).toEqual([
      'tick',
      'success',
      'warn',
      'confirm',
      'complete',
      'interval',
      'recover',
      'finish',
    ]);
    for (const kind of kinds) {
      expect(haptics, kind).toContain(`\`${kind}\` ${pattern(HAPTIC_PATTERNS[kind])}`);
    }
    // confirm: the GradeRow on 3–5 only.
    expect(GRADE_QUALITIES.filter((q) => gradeHaptic(q) === 'confirm')).toEqual([3, 4, 5]);
    expect(GRADE_QUALITIES.filter((q) => gradeHaptic(q) === null)).toEqual([0, 1, 2]);
    expect(haptics).toContain('the GradeRow on 3–5 only, nothing on 0–2');
    // complete: a finished Review session; every Rehearse countdown zero.
    expect(
      code(
        read('src/app/screens/review/ReviewScreen.tsx'),
        'src/app/screens/review/ReviewScreen.tsx',
      ),
    ).toMatch(/if \(done\) haptic\('complete'\)/);
    expect(segmentCue('phase', 'intro').haptic).toBe('complete');
    expect(segmentCue('phase', 'done').haptic).toBe('complete');
    expect(haptics).toContain('a finished Review session, once; every Rehearse countdown');
    // The v1 three-kind signature is gone.
    expect(haptics).not.toMatch(/haptic\('tick'\|'success'\|'warn'\)/);
  });
});

describe('SPEC §2 layout lists the Phase 3 modules (Phase 3 follow-up C-docs)', () => {
  const layoutSection = (): string => section(SPEC, '## 2. Repository layout & module ownership');
  const layoutTree = (): string => /```\n([\s\S]*?)```/.exec(layoutSection())?.[1] ?? '';
  const names = (dir: string, keep: RegExp): string[] =>
    listDir(join(ROOT, dir)).filter((entry) => keep.test(entry));

  it('the tree names every shared module, migration and ui entry', () => {
    const tree = layoutTree();
    expect(tree).not.toBe('');
    for (const file of names('src/shared', /\.ts$/)) expect(tree, file).toContain(` ${file}`);
    for (const file of names('migrations', /\.sql$/)) expect(tree, file).toContain(file);
    for (const entry of listDir(join(ROOT, 'src/app/ui'))) {
      const kind = entryKind(join(ROOT, 'src/app/ui', entry));
      if (kind === null) continue;
      expect(tree, entry).toContain(kind === 'dir' ? `${entry}/` : entry);
    }
  });

  it.each(['today', 'settings', 'review', 'rehearse', 'offmat'])(
    'the tree names every module of screens/%s',
    (screen) => {
      const lines = layoutTree().split('\n');
      const row = lines.findIndex((line) => line.includes(`── ${screen}/`));
      expect(row, screen).toBeGreaterThan(0);
      // The screen's row plus its continuation rows (│ … without a new ├──/└──).
      const rows = [lines[row] ?? ''];
      for (const line of lines.slice(row + 1)) {
        if (/[├└]──/.test(line)) break;
        rows.push(line);
      }
      const text = rows.join('\n');
      for (const file of names(`src/app/screens/${screen}`, /\.tsx?$/)) {
        expect(text, `${screen}/${file}`).toContain(file);
      }
    },
  );

  it('the tree names every module of the search', () => {
    const tree = layoutTree();
    const start = tree.indexOf('── search/');
    expect(start).toBeGreaterThan(0);
    const rows = tree.slice(start, tree.indexOf('├──', start + 1));
    for (const file of names('src/app/search', /\.(?:tsx?|css)$/)) {
      expect(rows, file).toContain(` ${file}`);
    }
  });

  it('the Phase 3 amendment names what situation.ts, plural.ts and constants.ts export', () => {
    const layout = layoutSection();
    const start = layout.indexOf('> Phase 3 amendment');
    expect(start).toBeGreaterThan(0);
    const amendment = flat(layout.slice(start).replace(/^> ?/gm, ''));
    // [file, how the amendment names it, the exports it names]
    const claims = [
      [
        'src/shared/situation.ts',
        'src/shared/situation.ts',
        ['situationFor', 'hasTrigger', 'CARD_COPY', 'drillHrefs'],
      ],
      ['src/shared/plural.ts', 'src/shared/plural.ts', ['pluralNoun', 'countNoun']],
      [
        'src/shared/constants.ts',
        'constants.ts',
        ['DEFAULT_WEEKLY_TARGET', 'WEEKLY_TARGET_MIN', 'WEEKLY_TARGET_MAX'],
      ],
    ] as const;
    for (const [file, named, exported] of claims) {
      expect(amendment).toContain(`\`${named}\``);
      for (const name of exported) {
        expect(code(read(file), file), `${file} ${name}`).toMatch(
          new RegExp(`export (?:function|const) ${name}\\b`),
        );
        expect(amendment, name).toContain(`\`${name}\``);
      }
    }
  });

  it('the item 3 amendment names what step 2 retired from situation.ts, and it is gone', () => {
    const layout = layoutSection();
    const start = layout.indexOf('> Item 3 amendment');
    expect(start).toBeGreaterThan(0);
    const amendment = flat(layout.slice(start).replace(/^> ?/gm, ''));
    const retired = `fallback${'Place'}`;
    expect(amendment).toContain(`retired \`${retired}\` and its "Library order: k of n" line`);
    expect(amendment).toContain('`situationFor(t)` reads the technique alone');
    expect(amendment).toContain('`CARD_COPY`');
    const situation = code(read('src/shared/situation.ts'), 'src/shared/situation.ts');
    expect(situation).not.toContain(retired);
    expect(situation).toMatch(
      /export function situationFor\(t: Pick<TechniqueRow, [^>]+>\): Situation/,
    );
  });
});

// ─── Item 3 step 2: trigger-less cards are asked by name (owner decision 2026-09-28) ───

describe('trigger-less cards: the owner decision of 2026-09-28 is recorded (SPEC §7 Review, the checklist, the code)', () => {
  const review = (): string => flat(specBullet('Review `/review`'));

  it('SPEC §7 Review records the decision — options (a) and (c), 16 reference / 20 filled — and nothing calls it open', () => {
    const bullet = review();
    expect(bullet).toContain('**Owner decision (2026-09-28): trigger-less cards.**');
    expect(bullet).toContain('The owner took **options (a) and (c)**');
    expect(bullet).toContain('**16** of the 36 are reference pages and leave the deck');
    expect(bullet).toContain('the other **20** are real cards and get drafted triggers');
    expect(bullet).toContain('(b) was not taken');
    const spec = flat(SPEC);
    expect(spec).not.toContain('Open owner decision: trigger-less cards');
    expect(spec).not.toContain('the name stays off every front');
    // The retired fallback front is described nowhere as current behaviour.
    expect(bullet).not.toMatch(/a "Library order: k of n" line|`fallbackPlace`/);
    expect(bullet).not.toContain('includeReference');
  });

  it('the SPEC checklist item is ticked and points at the recorded decision', () => {
    const spec = flat(SPEC);
    expect(spec).toContain(
      '- [x] Owner decision: trigger-less cards — decided 2026-09-28, options (a) and (c): 16 reference pages leave the deck, 20 cards get drafted triggers',
    );
    expect(spec).not.toContain('- [ ] Owner decision: trigger-less cards');
    expect(spec).toContain(
      'See "Owner decision (2026-09-28): trigger-less cards" in the Review bullet.',
    );
  });

  it('the name-first front the SPEC quotes is the code: CARD_COPY, `.rv-situation--name`, the summary hint', () => {
    const bullet = review();
    expect(bullet).toContain('**The one exception: a trigger-less card is asked by name**');
    expect(bullet).toContain('`p.rv-situation.rv-situation--name`');
    expect(CARD_COPY.keyPoints('<name>')).toBe('Key points of <name>?');
    for (const quoted of [
      CARD_COPY.keyPoints('<name>'),
      CARD_COPY.askKeyPoints,
      CARD_COPY.keyPointsPlaceholder,
      CARD_COPY.ask,
      SUMMARY_COPY.situationHint,
    ]) {
      expect(bullet, quoted).toContain(`"${quoted}"`);
    }
    expect(
      code(read('src/app/screens/review/ReviewCard.tsx'), 'src/app/screens/review/ReviewCard.tsx'),
    ).toMatch(
      /question\.kind === 'trigger' \? \(\s*<Situation size=\{asked \? 'sign' : 'text'\} className="rv-situation">\s*\{question\.when\}\s*<\/Situation>\s*\) : \(\s*<p className="rv-situation rv-situation--name">\{question\.text\}<\/p>/,
    );
    // The amber "When" is the kit Situation's, so a name-first question has none.
    expect(bullet).toContain('it has no "When" tag');
    expect(bullet).toContain(`"${CARD_COPY.typeHint}"`);
    // Grading is untouched: the card still grades through recordReview only.
    expect(
      code(
        read('src/app/screens/review/ReviewScreen.tsx'),
        'src/app/screens/review/ReviewScreen.tsx',
      ),
    ).toContain('const outcome = await recordReview(card.technique.id, payload.quality, {');
  });

  it('the retired Library place is gone from src and from the live docs (SPEC names it once, as retired)', () => {
    // Spelled in pieces, so this file is not a hit of its own grep.
    const RETIRED = [
      `fallback${'Place'}`,
      `Fallback${'Place'}`,
      `PLACE_${'LABEL'}`,
      `rv-hint--${'place'}`,
      `Library ${'order:'}`,
    ];
    const hits = filesUnder('src').filter((file) =>
      RETIRED.some((name) => read(file).includes(name)),
    );
    expect(hits).toEqual([]);
    for (const doc of ['README.md', 'docs/GUIDE.md', 'docs/graph-v2-checklist.md']) {
      expect(
        RETIRED.filter((name) => read(doc).includes(name)),
        doc,
      ).toEqual([]);
    }
    expect(SPEC.split(`fallback${'Place'}`)).toHaveLength(2);
  });
});

// ─── Item 3 review round 2: the Time Travel restore rewinds the schema too ──

describe('SPEC §14 Data safety: a restore to the 2a bookmark re-applies the migrations before any re-bootstrap (item 3 review round 2)', () => {
  const bullet = (): string => flat(specBullet('Data safety:'));
  /** The migrations the release applies after the bookmark (the remote has 0001–0004). */
  const RELEASE_MIGRATIONS = listDir(join(ROOT, 'migrations'))
    .filter((name) => /^\d{4}_.*\.sql$/.test(name) && name >= '0005')
    .sort();

  it('says the bookmark predates the apply, so the restore drops graph_layout and the d1_migrations rows', () => {
    const text = bullet();
    // The release applies these two first; a forward fix-up (a 0007, as §14
    // recommends) may follow them, and the text covers it ("of every migration
    // applied after the bookmark"), so only the prefix is pinned (review round 3).
    expect(RELEASE_MIGRATIONS.slice(0, 2)).toEqual(['0005_layout.sql', '0006_content_fill.sql']);
    expect(text).toContain('(of every migration applied after the bookmark)');
    expect(text).toContain(
      '**The 2a bookmark predates the step-2b apply, so a restore to it rewinds the schema too**',
    );
    expect(text).toContain(
      '`graph_layout` is gone, and so are the `d1_migrations` rows of 0005 and 0006',
    );
    // Why it matters: the new Worker pulls every sync table, graph_layout included
    // (one batch of a SELECT per table since the D1 query budget).
    expect(SYNC_TABLE_NAMES).toContain('graph_layout');
    expect(code(read('src/worker/db.ts'), 'src/worker/db.ts')).toMatch(
      /SYNC_TABLE_NAMES\.map\(\(table\) =>[\s\S]{0,120}SELECT \* FROM \$\{table\}/,
    );
  });

  it('orders the steps: record, restore, raise the counter, re-apply the migrations, then re-bootstrap', () => {
    const text = bullet();
    const steps = [
      "(1) before the restore, record the live counter, `SELECT value FROM meta WHERE key = 'change_seq';`",
      '(2) restore;',
      '(3) raise the counter above every cursor a device can hold',
      '(4) re-apply the migrations the restore removed, `npx wrangler d1 migrations apply matmind --remote`',
      // The button by its real name: whoever runs this has to find it.
      `(5) only then re-bootstrap every device (Settings → ${SETTINGS_COPY.danger}, "${SETTINGS_COPY.reload}")`,
    ];
    const at = steps.map((step) => text.indexOf(step));
    expect(
      at.every((index) => index >= 0),
      JSON.stringify(at),
    ).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(text).toContain('**always once the new Worker is deployed**');
    // The claim this round retired: "safe as it is" whenever no device synced.
    expect(text).not.toContain('else the restore is safe as it is');
    expect(text).toContain(
      'The restore is safe as it is only BEFORE the step-3 deploy (the old Worker never reads `graph_layout`) and when no device synced after the bookmark',
    );
  });

  it('warns that a restore made to undo the fill brings it back, and how to keep it out', () => {
    const text = bullet();
    // Both branches (review round 3): the numbered order's step 4, and the
    // pre-deploy restore that is safe as it is, whose retried release re-applies.
    expect(text).toContain(
      '**A restore made to undo the fill brings it back at the next `migrations apply --remote`**',
    );
    expect(text).toContain(
      "step 4 in the order above, or, when the restore was safe as it is (before the deploy), the retried release's own apply, which runs 0005 and 0006 again. Before that apply, whichever it is, mark 0006 applied by hand, `INSERT INTO d1_migrations (name) VALUES ('0006_content_fill.sql');`, so the apply runs 0005 only.",
    );
    expect(text).not.toContain('brings it back at step 4');
    // The safe branch's own sentence still says the next apply re-runs the fill.
    expect(text).toContain('the next `migrations apply --remote` then runs 0005 and 0006 again');
    expect(RELEASE_MIGRATIONS).toContain('0006_content_fill.sql');
  });

  it('the guide no longer calls the restore "the rollback", and points at the order', () => {
    const guide = flat(GUIDE);
    expect(guide).not.toContain('the rollback (a Time Travel restore to the bookmark)');
    expect(guide).toContain(
      'once the new worker is live the migrations must be applied again (after the change counter is raised) before any device can sync or re-bootstrap',
    );
  });
});

describe('SPEC §13 entry chunk: the arithmetic holds and the lazy modules stay out of the shell (Phase 3 follow-up C-docs)', () => {
  const entryBullet = (): string => flat(specBullet('Entry chunk'));
  const SIZES =
    /before A6, at ([0-9a-f]{7}): \*\*([\d.]+) kB min \(([\d.]+) kB gzip\)\*\*; (?:- )?after A6, at ([0-9a-f]{7}): \*\*([\d.]+) kB min \(([\d.]+) kB gzip\)\*\*, ([\d.]+) kB \(([\d.]+) kB gzip\) smaller; (?:- )?at ([0-9a-f]{7}) \([^)]*\): \*\*([\d.]+) kB min \(([\d.]+) kB gzip\)\*\*, ([\d.]+) kB \(([\d.]+) kB gzip\) more than after A6/;

  it('states before / after A6 and HEAD, and the differences add up', () => {
    const m = SIZES.exec(entryBullet());
    expect(
      m,
      'SPEC §13 Entry chunk: "before A6, at <sha>: **B kB min (G kB gzip)**; after A6, …"',
    ).not.toBeNull();
    const n = (i: number): number => Number(m?.[i]);
    expect(m?.[1]).not.toBe(m?.[4]);
    expect(n(2) - n(5)).toBeCloseTo(n(7), 2);
    expect(n(3) - n(6)).toBeCloseTo(n(8), 2);
    expect(n(10) - n(5)).toBeCloseTo(n(12), 2);
    expect(n(11) - n(6)).toBeCloseTo(n(13), 2);
  });

  it('the tab bar reaches the due count through the small modules; the named lazy chunks are not shell code', () => {
    const entry = entryBullet();
    // The modules the app shell loads: main.tsx's static closure (conservative,
    // so a module outside it is certainly not in the entry chunk).
    const shell = staticClosure('src/app/main.tsx');
    expect(shell.has('src/app/ui/layout/TabBar.tsx')).toBe(true);
    // [file, how the doc names it]
    for (const [file, named] of [
      ['src/app/screens/today/useDueCount.ts', 'screens/today/useDueCount.ts'],
      ['src/app/screens/today/dueCount.ts', 'dueCount.ts'],
    ] as const) {
      expect(shell.has(file), file).toBe(true);
      expect(entry).toContain(`\`${named}\``);
    }
    const lazy = {
      todayLogic: 'src/app/screens/today/todayLogic.ts',
      todayHooks: 'src/app/screens/today/todayHooks.ts',
      situation: 'src/shared/situation.ts',
    } as const;
    for (const [chunk, file] of Object.entries(lazy)) {
      expect(existsSync(join(ROOT, file)), file).toBe(true);
      expect(shell.has(file), `${file} must stay out of the entry chunk`).toBe(false);
      expect(entry, chunk).toMatch(new RegExp(`\`${chunk}\` [\\d.]+ kB`));
    }
    // The +0.26 kB the doc attributes to PriorityBadge: Badge.tsx is shell code.
    expect(shell.has('src/app/ui/kit/Badge.tsx')).toBe(true);
    expect(code(read('src/app/ui/kit/Badge.tsx'), 'src/app/ui/kit/Badge.tsx')).toMatch(
      /export function PriorityBadge\(/,
    );
  });
});

describe('The guide: the learning-loop screens read as Phase 3 built them (Phase 3 follow-up C-docs)', () => {
  const guideSection = (heading: string): string => flat(section(GUIDE, heading));

  it('Today: weeks on track (no streak, no fire), the drill plan, what is fading', () => {
    const today = guideSection('### ☀️ Today');
    for (const phrase of [
      'Instead of a daily streak, **weeks on track**',
      '**drill plan**',
      '"Rehearse today" otherwise',
      'with Tonight open',
      "**What's fading**",
      "**Yesterday's captures**",
    ]) {
      expect(today).toContain(phrase);
    }
    // Weekly target default = the doc's "5 by default".
    expect(weeklyTarget.get()).toBe(5);
    expect(today).toContain('5 by default, set in Settings');
    // The hero screenshot is the redesign's Today (2026-12), and says so.
    expect(GUIDE).toMatch(
      /<img src="screenshots\/today\.png"[^>]*alt="Today screen — the week's three positions on a blue sign, 18 cards to review on one button, tonight's drill under it, then the Off the mat card and its belt"/,
    );
    // The Phase 3 rule: no streak anywhere else, no fire (the copy-lint rule, the guide too).
    expect(GUIDE.replace('Instead of a daily streak', '')).not.toMatch(/streak/i);
    expect(GUIDE).not.toContain('🔥');
  });

  it('Review: situation first, the split grade row with its real captions, the insight summary', () => {
    const review = guideSection('### 🧠 Review');
    for (const phrase of [
      '**situation first**',
      "The technique's name is only on the back",
      'so it is asked by name instead: _key points of',
      'one-line recall field',
      '**0–5 row split into Forgot and Recalled**',
      'previews when the card would come back',
      '**insight summary**',
    ]) {
      expect(review).toContain(phrase);
    }
    const captions = /\*\*0–5 row split into Forgot and Recalled\*\* \(([^)]+)\)/.exec(review)?.[1];
    expect(captions?.split(/ [·|] /)).toEqual([...GRADE_LABELS]);
    expect(captions).toMatch(/Almost \| Hard/);
  });

  it('Rehearse: the legacy phases in order, the countdown ring, the imagery toggle, the self-test exit', () => {
    const rehearse = guideSection('### 🧘 Rehearse');
    const phases = /visualization timer \(([^)]+)\)/.exec(rehearse)?.[1];
    expect(phases?.split(' → ')).toEqual(PHASES.map((p) => p.name));
    for (const phrase of [
      'original prompts word for word',
      '**countdown ring**',
      '**Imagery cues** (PETTLEP',
      'a switch turns them off',
      '**Grade what you recalled**',
    ]) {
      expect(rehearse).toContain(phrase);
    }
  });
});

// ─── Phase 4 follow-up B-docs-tests: the final gate, SPEC §7 / §13, the guide ──

/** Every file under `dir` (any extension), as a repo-relative path with `/`. */
function filesUnder(dir: string, out: string[] = []): string[] {
  for (const entry of listDir(join(ROOT, dir))) {
    const rel = `${dir}/${entry}`;
    const kind = entryKind(join(ROOT, rel));
    if (kind === null) continue;
    if (kind === 'dir') filesUnder(rel, out);
    else out.push(rel);
  }
  return out;
}

/**
 * Every file of a repository at `root` that vitest could run or a script could
 * be, listed as vitest lists its test files (`vitestFiles`, vitest's own
 * globber and options): at any depth, not node_modules, git's or Claude
 * Code's worktrees (vite.config.ts `test.exclude`, pinned below); at the top
 * level, not the builds, wrangler's local state or the local screenshots. A
 * `dist` folder deeper down is read, as vitest reads it (adversarial review
 * round 6: the walk skipped a name at any depth, and the static count skipped
 * nothing, so the three disagreed). Symlinks are followed as vitest follows
 * them and a dangling one is skipped (rounds 7 to 10: a walk of our own
 * recursed until ELOOP, then entered a linked folder once where vitest reads
 * it under each name).
 */
const SKIP_ANY_DEPTH = new Set(['node_modules', '.git', '.claude', 'shots.local']);
const SKIP_TOP_LEVEL = new Set(['dist', 'dev-dist', '.wrangler']);
function walkRepo(root: string): string[] {
  return vitestFiles(root, [
    ...[...SKIP_ANY_DEPTH].map((name) => `**/${name}/**`),
    ...[...SKIP_TOP_LEVEL].map((name) => `${name}/**`),
  ]);
}
let repoList: string[] | undefined;
const repoFiles = (): string[] => (repoList ??= walkRepo(ROOT));

let staticCount: number | undefined;
/**
 * The static test count (`countTests`, each file parsed) over every test file
 * under tests/ that vitest runs (`repoFiles`: not one under a `.claude`).
 */
const testSites = (): number =>
  (staticCount ??= repoFiles()
    .filter((file) => /^tests\/.*\.test\.tsx?$/.test(file))
    .reduce((sum, file) => sum + countTests(read(file), file), 0));

/**
 * The guide's "N unit tests", pinned: the count `npm test` printed and the
 * `testSites()` count, both at the commit that last set N (see
 * tests/helpers/suiteCount.ts). When the verification case fails, run
 * `npm test`, write its count into the guide, and set both numbers here
 * together; the failure message prints today's static count.
 */
const SUITE_PIN: SuitePin = { tests: 6550, sites: 6423 };

/** The guide's "**Verification**: N unit tests" as a number (NaN when the line is gone). */
const guideTestCount = (): number =>
  Number(
    (/\*\*Verification\*\*: ([\d,]+) unit tests/.exec(flat(GUIDE))?.[1] ?? 'NaN').replace(/,/g, ''),
  );

describe('Phase 4 final gate: no retired name is left (Phase 4 follow-up B-docs-tests)', () => {
  /** The frozen Phase 3 spec: a historical record, the one file the gate excludes. */
  const SNAPSHOT = 'docs/learning-loop-spec.md';
  // Spelled in pieces, so this file is not a hit of the gate's own grep.
  const RETIRED = [`Srs${'Dot'}`, `use${'Streak'}`, `compute${'Streak'}`];

  it('the frozen Phase 3 spec opens with its historical-snapshot note and the grep exclusion', () => {
    const first = read(SNAPSHOT).split('\n')[0] ?? '';
    expect(first).toMatch(/^> \*\*Historical snapshot — frozen at the end of Phase 3/);
    expect(first).toContain('`--exclude=learning-loop-spec.md`');
    expect(first).toContain('`docs/SPEC.md` is the live contract');
  });

  it('src, tests and docs name none of the retired APIs, the snapshot aside (spec §6.5)', () => {
    const scanned = ['src', 'tests', 'docs']
      .flatMap((dir) => filesUnder(dir))
      .filter((file) => file !== SNAPSHOT && !/\.(?:png|jpe?g|webp|gif|ico)$/.test(file));
    expect(scanned.length).toBeGreaterThan(200);
    const hits = scanned.filter((file) => RETIRED.some((name) => read(file).includes(name)));
    expect(hits).toEqual([]);
    // The snapshot still names them: the exclusion is what keeps the gate at 0.
    expect(RETIRED.some((name) => read(SNAPSHOT).includes(name))).toBe(true);
  });
});

describe('SPEC §7 / §13 match Phase 4 (Phase 4 follow-up B-docs-tests)', () => {
  it('Technique detail: the header shows the MasteryGlyph and its srsLabel words, no SRS dot', () => {
    const bullet = flat(specBullet('Technique detail'));
    expect(bullet).not.toMatch(/SRS dot/i);
    expect(bullet).toContain('the kit `MasteryGlyph`');
    expect(bullet).toContain('its words from `srsLabel`');
    const detail = code(
      read('src/app/screens/technique/TechniqueDetail.tsx'),
      'src/app/screens/technique/TechniqueDetail.tsx',
    );
    expect(detail).toContain('const inWords = srsLabel(status, srs, nowIso);');
    expect(detail).toMatch(
      /<MasteryGlyph status=\{status\} level=\{masteryLevel\(srs\)\} pulse \/>\s*<strong>\{inWords\.word\}<\/strong> \{inWords\.detail\}/,
    );
    // The words the SPEC quotes are the code's.
    const now = '2026-07-10T10:00:00.000Z';
    const due = srsLabel('due', { next_review: '2026-07-01T10:00:00.000Z' }, now);
    expect(`${due.word} ${due.detail}`).toBe('Due since 1 Jul');
    const soon = srsLabel('learning', { next_review: '2026-07-13T10:00:00.000Z' }, now);
    expect(`${soon.word} ${soon.detail}`).toBe('Learning next review in 3 days');
    const fresh = srsLabel('new', undefined, now);
    expect(`${fresh.word} ${fresh.detail}`).toBe('New not studied yet');
    for (const label of [due, soon, fresh]) {
      expect(bullet).toContain(`"${label.word} ${label.detail}"`);
    }
  });

  it('Page crossfade: the stable k-page host, default="none", the flushSync caveat, reduced motion', () => {
    const bullet = flat(specBullet('Page crossfade'));
    for (const phrase of [
      'around ONE stable host, `div.k-page`',
      '`default="none"`',
      '`.k-page` must never get a `display`',
      '**Caveat:** a `flushSync` anywhere in the commit aborts the whole transition',
      'reduced motion is CSS only',
      'both switches zero the `page-in` / `page-out` pseudo-elements and every UA default',
      "`.k-screen`'s 6 px rise",
    ]) {
      expect(bullet, phrase).toContain(phrase);
    }
    const routes = code(read('src/app/routes.tsx'), 'src/app/routes.tsx');
    expect(routes).toMatch(/<ViewTransition key=\{pageKey\(el\)\} default="none"/);
    expect(routes).toContain('<div className="k-page">{el}</div>');
    // Reduced motion under BOTH switches, the UA defaults (`*`) included.
    const tokens = read('src/app/ui/tokens.css');
    const media = /@media \(prefers-reduced-motion: reduce\) \{\s*(::view-transition[^{]*)\{/.exec(
      tokens,
    )?.[1];
    for (const pseudo of ['::view-transition-new(.page-in)', '::view-transition-old(*)']) {
      expect(media, pseudo).toContain(pseudo);
      expect(tokens).toContain(`:root[data-reduced-motion]${pseudo}`);
    }
    expect(tokens).toMatch(/@supports not \(view-transition-name: none\) \{\s*\.k-screen \{/);
  });

  it('Entry chunk: the Phase 4 and follow-up figures add up against c071892 and a68f251', () => {
    const entry = flat(specBullet('Entry chunk'));
    const c071892 = /at c071892 \([^)]*\): \*\*([\d.]+) kB min \(([\d.]+) kB gzip\)\*\*/.exec(
      entry,
    );
    const phase4 =
      /Phase 4 \(P4-T1\.\.T8\) left it at \*\*([\d.]+) kB min \(([\d.]+) kB gzip\)\*\* at a68f251, ([\d.]+) kB \(([\d.]+) kB gzip\) more than at c071892/.exec(
        entry,
      );
    const followUps =
      /at ([0-9a-f]{7}): \*\*([\d.]+) kB min \(([\d.]+) kB gzip\)\*\*, ([\d.]+) kB \(([\d.]+) kB gzip\) more than at a68f251/.exec(
        entry,
      );
    expect(c071892).not.toBeNull();
    expect(phase4).not.toBeNull();
    expect(followUps).not.toBeNull();
    const n = (m: RegExpExecArray | null, i: number): number => Number(m?.[i]);
    expect(n(phase4, 1) - n(c071892, 1)).toBeCloseTo(n(phase4, 3), 2);
    expect(n(phase4, 2) - n(c071892, 2)).toBeCloseTo(n(phase4, 4), 2);
    expect(n(followUps, 2) - n(phase4, 1)).toBeCloseTo(n(followUps, 4), 2);
    expect(n(followUps, 3) - n(phase4, 2)).toBeCloseTo(n(followUps, 5), 2);
  });
});

describe('The guide: the Phase 4 screens and shell (Phase 4 follow-up B-docs-tests)', () => {
  const guideSection = (heading: string): string => flat(section(GUIDE, heading));

  it('Capture: the dock with its real buttons, the import in the head, and Ctrl/⌘ + Enter', () => {
    const capture = guideSection('### 📥 Capture → Inbox');
    expect(capture).toContain(
      `**${CAPTURE_COPY.save}** and ${CAPTURE_COPY.clear} sit in a **dock** that rides just above the Android keyboard`,
    );
    expect(capture).toContain('**Ctrl/⌘ + Enter** saves');
    expect(capture).toContain('by importing a `.md`/`.txt`/`.docx` file');
    for (const kind of ['.md', '.txt', '.docx']) expect(CAPTURE_COPY.importFile).toContain(kind);
    const screen = code(
      read('src/app/screens/capture/CaptureScreen.tsx'),
      'src/app/screens/capture/CaptureScreen.tsx',
    );
    expect(screen).toMatch(
      /<Dock className="cp-dock">[\s\S]*CAPTURE_COPY\.clear\}[\s\S]*CAPTURE_COPY\.save\}[\s\S]*<\/Dock>/,
    );
    expect(screen).toContain('if (!pressesSave(event)) return;');
    expect(read('src/app/ui/kit/enterKey.ts')).toContain(
      "e.key === 'Enter' && (e.metaKey || e.ctrlKey)",
    );
    expect(read('src/app/ui/tokens.css')).toMatch(/\n\.k-dock \{\s*position: sticky;/);
  });

  it('Inbox: the heads an entry can have, its one switch, and Apply names its count', () => {
    const inbox = guideSection('### 📥 Capture → Inbox');
    expect(inbox).toContain(
      `**${DEDUP_COPY.newCard}**, **${DEDUP_COPY.goesInto('Knee Slide', null)}**, **${DEDUP_COPY.alreadyIn('…', null)}**, **${DEDUP_COPY.yourCall}**`,
    );
    expect(inbox).toContain(
      'folded under Details, which open by themselves when one of them needs',
    );
    expect(inbox).toContain('One switch leaves an entry out');
    expect(inbox).toContain(`**${INBOX_COPY.apply} n changes**`);
    expect(inbox).toContain(`comes back with **${INBOX_COPY.undo}**`);
    expect(inbox).toContain(`the Inbox's **${INBOX_COPY.discarded}** list`);
    const preview = code(
      read('src/app/screens/inbox/MergePreview.tsx'),
      'src/app/screens/inbox/MergePreview.tsx',
    );
    expect(preview).toContain('{INBOX_COPY.apply} <span className="k-num">{accepted}</span>');
  });

  it('Library: search, the sorts in their real order, two-pane from BP_RAIL', () => {
    const library = guideSection('### 📚 Library · Concepts · Why');
    expect(library).toContain('**Search** matches');
    const sorts = /\*\*sort\*\* it by ([^;]+);/.exec(library)?.[1];
    expect(sorts?.split(/, | or /)).toEqual(LIBRARY_SORTS.map((sort) => sort.label));
    expect(library).toContain(`from ${BP_RAIL} px wide the list and the position sit`);
    expect(library).toContain('**side by side**');
  });

  it('Settings: the real text sizes and the Haptics switch', () => {
    const settings = guideSection('### ⚙️ Settings');
    const sizes = TEXT_SIZE_OPTIONS.map((option) => option.label).join(' / ');
    expect(settings).toContain(`**Text size** (${sizes}:`);
    expect(settings).toContain('**Haptics**');
    const screen = code(
      read('src/app/screens/settings/SettingsScreen.tsx'),
      'src/app/screens/settings/SettingsScreen.tsx',
    );
    expect(screen).toContain('label="Haptics"');
    expect(screen).toContain('label="Reduce motion"');
  });

  it('desktop: the rail and panel breakpoints, every g chord, the ? sheet', () => {
    const desktop = guideSection('### ⌨️ On a desktop');
    expect(desktop).toContain(`From ${BP_RAIL} px wide the bottom tab bar becomes a **left rail**`);
    expect(desktop).toContain(`from ${BP_PANEL} px the graph opens techniques in a side panel`);
    const chords = SHORTCUTS.filter(
      (s) => s.scope === 'global' && s.keys.startsWith(`${NAV_CHORD} `),
    ).map((s) => `\`${s.keys}\` ${s.label.replace(/^Go to /, '')}`);
    expect(chords).toHaveLength(10);
    const listed = /jumps to any screen \(([^)]+)\)/.exec(desktop)?.[1];
    expect(listed?.split(', ')).toEqual(chords);
    expect(desktop).toContain(`**\`${NAV_CHORD}\` then a letter**`);
    expect(desktop).toContain(`**\`${HELP_KEY}\`** lists every shortcut`);
    // The chord is one: Capture, the typed recall and the editors (kit/enterKey.ts).
    expect(desktop).toContain('**Ctrl/⌘ + Enter** is the main button of what you are typing');
    for (const file of [
      'capture/CaptureScreen.tsx',
      'review/ReviewCard.tsx',
      'library/EditorSheet.tsx',
    ]) {
      expect(read(`src/app/screens/${file}`), file).toContain('pressesSave(');
    }
  });

  it('the verification line: the unit-test count tracks the suite, the real smoke step count', () => {
    const verification = flat(GUIDE);
    const claimed = guideTestCount();
    expect(Number.isInteger(claimed), 'docs/GUIDE.md: "**Verification**: N unit tests"').toBe(true);
    // The guide states the pinned count itself, so a bump there re-pins.
    expect(claimed, 'the N of docs/GUIDE.md and SUITE_PIN.tests change together').toBe(
      SUITE_PIN.tests,
    );
    expect(SUITE_PIN.sites).toBeLessThanOrEqual(SUITE_PIN.tests);
    // The drift check: the suite estimated from the pin plus the tests the
    // static count gained since must still be in N's 50-wide bucket.
    const sites = testSites();
    expect(sites, 'the static count still finds the suite').toBeGreaterThan(3000);
    const window = guideCountWindow(SUITE_PIN, sites);
    expect(
      guideCountFits(claimed, window),
      `docs/GUIDE.md says ${claimed} unit tests, but the suite is about ${window.estimate} ` +
        `(a static count of ${sites} against the pin's ${SUITE_PIN.sites}), so N must be in ` +
        `[${window.lo}, ${window.hi}). Run \`npm test\`, write its count into the guide ` +
        `and set SUITE_PIN = { tests: <that count>, sites: ${sites} }.`,
    ).toBe(true);
    // The smoke: one `await step(` per step, each run once.
    const steps = read('scripts/smoke.mjs').match(/await step\(/g)?.length ?? 0;
    const smoke = /a (\d+)-step headless browser smoke/.exec(verification)?.[1];
    expect(Number(smoke)).toBe(steps);
  });

  it("the a11y pass: the guide, SPEC §8 and §13 count the script's TARGETS and passes", () => {
    const script = read('scripts/a11y.mjs');
    /** The body of `const <name> = [ … ];` (its closing `];` at column 0). */
    const list = (name: string): string =>
      new RegExp(`\\nconst ${name} = \\[([\\s\\S]*?)\\n\\];`).exec(script)?.[1] ?? '';
    const targets = list('TARGETS').match(/^ {4}id: '/gm)?.length ?? 0;
    const themes = list('THEMES');
    const passes = themes.match(/^ {4}name: '/gm)?.length ?? 0;
    const phone = themes.match(/^ {4}device: PHONE,$/gm)?.length ?? 0;
    const desktop = themes.match(/^ {4}device: DESKTOP,$/gm)?.length ?? 0;
    expect(targets).toBeGreaterThan(30);
    // Four theme paths on the phone (forced Light included), two desktop passes.
    expect([phone, desktop]).toEqual([4, 2]);
    expect(phone + desktop).toBe(passes);
    const scans = targets * passes;
    expect(flat(GUIDE)).toContain(
      `an axe-core pass scans ${targets} screens and states in six passes (four theme paths on a phone`,
    );
    expect(flat(specBullet('Accessibility'))).toContain(
      `Screens (${targets} targets × ${passes} passes = ${scans} scans: four theme paths on a 390 × 844 touch phone`,
    );
    expect(flat(specBullet('`npm run a11y`'))).toContain(
      `It runs ${targets} targets × ${passes} passes = ${scans} scans`,
    );
  });
});

describe('The guide: test-count drift check (Phase 4 follow-up B-docs-tests round 1)', () => {
  /** The first pin, at d2d74f4: `npm test` ran 2747 tests over 2266 call sites (the old regex). */
  const FIRST: SuitePin = { tests: 2747, sites: 2266 };
  /** A test file of `n` plain `it()` calls: the verifier's drift probe. */
  const probe = (n: number): string =>
    [
      "describe('drift probe', () => {",
      ...Array.from({ length: n }, (_, i) => `  it('probe ${i}', () => {});`),
      '});',
    ].join('\n');

  it.each<[string, string, number]>([
    ['it( and test( calls', "it('a', () => {});\ntest('b', () => {});", 2],
    [
      '.only / .concurrent count one, .skip / .todo none (uncountable keeps .only out of the suite)',
      "it.only('a', () => {});\ntest.concurrent('b', async () => {});\nit.skip('c', () => {});\nit.todo('d');",
      2,
    ],
    [
      '.skipIf / .runIf count: the guide counts the run where they run',
      "it.skipIf(!seeded)('a', () => {});\ntest.runIf(seeded)('b', () => {});",
      2,
    ],
    ['an inline it.each table: one per row', "it.each([[1], [2], [3]])('c %i', () => {});", 3],
    [
      'a typed table whose row type holds an arrow',
      "it.each<[string, () => number]>([\n  ['a', () => 1],\n  ['b', () => 2],\n])('%s', () => {});",
      2,
    ],
    [
      'a const table, with `as const`, a spread and a .map followed',
      "const A = ['x', 'y'] as const;\nconst B = [...A, 'z'].map((s) => [s]);\ndescribe('d', () => {\n  it.each(B)('%s', () => {});\n});",
      3,
    ],
    [
      'Object.keys of an object literal: one row per property',
      "const M = { a: 1, b: 2 };\ntest.each(Object.keys(M))('%s', () => {});",
      2,
    ],
    [
      'describe.each: the rows times the tests of its body',
      "describe.each([[1], [2]])('d %i', () => {\n  it('x', () => {});\n  it('y', () => {});\n});",
      4,
    ],
    [
      'a for…of over a literal table around a test',
      "for (const n of [1, 2, 3]) {\n  it('n ' + n, () => {});\n}",
      3,
    ],
    [
      'a forEach over a literal table around a test',
      "[1, 2].forEach((n) => {\n  it('n ' + n, () => {});\n});",
      2,
    ],
    [
      'describe.skip runs nothing, describe.runIf runs its body',
      "describe.skip('a', () => {\n  it('x', () => {});\n});\ndescribe.runIf(ok)('b', () => {\n  it('y', () => {});\n  it('z', () => {});\n});",
      2,
    ],
    ['a tagged-template table counts once', "it.each`a\n${1}\n${2}`('%s', () => {});", 1],
    ['a table only a run can size counts once', "it.each(readdirSync('src'))('%s', () => {});", 1],
    [
      "a '/*' inside a string hides no test after it",
      "const glob = 'store/**';\nit('a', () => {});\nit('b', () => {});\nconst end = '*/';",
      2,
    ],
    // Adversarial review round 2: modifier chains and shadowed names.
    [
      'a modifier chain is read whole: it.concurrent.each / test.only.each run their rows',
      "it.concurrent.each([[1], [2]])('a %i', () => {});\ntest.only.each([[1], [2], [3]])('b %i', () => {});",
      5,
    ],
    [
      'describe.skip.each runs nothing; describe.concurrent.each runs its rows',
      "describe.skip.each([[1], [2]])('s %i', () => {\n  it('x', () => {});\n});\ndescribe.concurrent.each([[1], [2]])('c %i', () => {\n  it('y', () => {});\n});",
      2,
    ],
    [
      'a loop variable that shadows an outer const is not that const (counted once, a lower bound)',
      "const cases = [[1], [2], [3], [4], [5]];\nfor (const cases of [[[1]], [[2]]]) {\n  it.each(cases)('s %i', () => {});\n}",
      2,
    ],
    // Adversarial review round 3: chained conditions, other shadows, for…in, suite.
    [
      'it.skipIf(c).each(table) / test.runIf(c).for(table): the rows run',
      "it.skipIf(!seeded).each([[1], [2], [3]])('a %i', () => {});\ntest.runIf(seeded).for([[1], [2]])('b %i', () => {});",
      5,
    ],
    [
      'describe.runIf(c).each(table): the rows times the tests of its body',
      "describe.runIf(ok).each([[1], [2]])('d %i', () => {\n  it('x', () => {});\n  it('y', () => {});\n});",
      4,
    ],
    [
      'a let, a var or a destructured const that shadows an outer const is not that const (each counted once)',
      "const cases = [[1], [2], [3], [4], [5]];\ndescribe('let', () => {\n  let cases = [[1]];\n  it.each(cases)('l %i', () => {});\n});\ndescribe('var', () => {\n  var cases = [[1]];\n  it.each(cases)('v %i', () => {});\n});\ndescribe('destructured', () => {\n  const { cases } = { cases: [[1]] };\n  it.each(cases)('d %i', () => {});\n});",
      3,
    ],
    [
      'a function or a catch variable of the same name shadows it too',
      "const cases = [[1], [2], [3], [4], [5]];\ndescribe('f', () => {\n  function cases() {}\n  it.each(cases)('f %i', () => {});\n});\ntry {} catch (cases) {\n  it.each(cases)('c %i', () => {});\n}",
      2,
    ],
    [
      'a for…in over an object literal, declared or not: one per property',
      'let key: string;\nfor (key in { a: 1, b: 2, c: 3 }) {\n  it(`k ${key}`, () => {});\n}\nfor (const k in { d: 1, e: 2 }) {\n  it(k, () => {});\n}',
      5,
    ],
    [
      "suite is describe's alias: suite.each sizes its rows, suite.skip runs nothing",
      "suite.each([[1], [2], [3]])('s %i', () => {\n  it('x', () => {});\n});\nsuite.skip('t', () => {\n  it('y', () => {});\n});",
      3,
    ],
    // Adversarial review round 4: a test API is counted by its binding, not its name.
    [
      'a local function named test is no test API',
      "import { describe, it } from 'vitest';\nconst test = (s: string): boolean => /x/.test(s);\ndescribe('d', () => {\n  if (test('x')) it('a', () => {});\n});",
      1,
    ],
    [
      'a parameter named it shadows the API in its function',
      "import { it } from 'vitest';\nconst run = (it: (name: string) => void): void => {\n  it('x');\n};\nit('a', () => {});",
      1,
    ],
    [
      'a .map over a literal table around a test: one per row (round 7)',
      "[1, 2, 3].map((n) => it('n ' + n, () => {}));",
      3,
    ],
    [
      'commented-out cases and other calls are not tests',
      "// it('gone', () => {});\n/* test('gone', () => {}); */\nsubmit('g,h'.split(','));\n/x/.test('x');",
      0,
    ],
  ])('countTests: %s', (_name, source, expected) => {
    expect(countTests(source)).toBe(expected);
  });

  const IMPORTS = "import { describe, it, test } from 'vitest';";

  it.each<[string, string, string, number]>([
    ['a committed .only', 'a.test.ts', `${IMPORTS}\nit.only('a', () => {});`, 1],
    [
      '.only anywhere in a chain, on a describe too',
      'a.test.ts',
      `${IMPORTS}\ndescribe.only('d', () => {});\ntest.concurrent.only.each([[1]])('%i', () => {});`,
      2,
    ],
    [
      'a fixture-extended test API: its tests are declared under a new name',
      'a.test.ts',
      `${IMPORTS}\nconst dbTest = test.extend({});\ndbTest('a', () => {});`,
      1,
    ],
    [
      'the same fixture in a helper module (no .test file)',
      'helpers/fixture.ts',
      "import { test } from 'vitest';\nexport const dbTest = test.extend({});",
      1,
    ],
    [
      'a test API imported under another name',
      'a.test.ts',
      "import { it as check } from 'vitest';\ncheck('a', () => {});",
      1,
    ],
    [
      'vitest imported as a namespace',
      'a.test.ts',
      "import * as vitest from 'vitest';\nvitest.it('a', () => {});",
      1,
    ],
    [
      'an alias, a test API passed on, a re-export',
      'a.test.ts',
      `${IMPORTS}\nconst check = it;\n[it, test].forEach((api) => api('a', () => {}));\nexport { describe };`,
      4,
    ],
    [
      'tests declared in a helper: only .test files are counted',
      'helpers/shared.ts',
      "import { it } from 'vitest';\nexport const shared = (): void => {\n  it('a', () => {});\n};",
      1,
    ],
    // Adversarial review round 4: a module between a test file and vitest.
    [
      'vitest re-exported, renamed or not',
      'helpers/vt.ts',
      "export { it, it as check, describe as group } from 'vitest';",
      1,
    ],
    ['all of vitest re-exported', 'helpers/vt.mts', "export * from 'vitest';", 1],
    [
      'vitest reached by a dynamic import',
      'a.test.ts',
      "const { it: dyn } = await import('vitest');\ndyn('a', () => {});",
      1,
    ],
    [
      'vitest reached by require or vi.importActual',
      'helpers/x.js',
      "const a = require('vitest');\nconst b = await vi.importActual('vitest');",
      2,
    ],
    ['vitest imported by default', 'a.test.ts', "import vitest from 'vitest';", 1],
    // Adversarial review round 5: vitest's other routes to a test declaration.
    [
      'the runner vitest re-exports its API from, or vitest/suite',
      'a.test.ts',
      "import { describe, it } from '@vitest/runner';\nimport { createTaskCollector } from 'vitest/suite';",
      2,
    ],
    [
      'a vitest export that is no API countTests reads (TestRunner)',
      'a.test.ts',
      "import { TestRunner, it } from 'vitest';\nit('a', () => {});",
      1,
    ],
    [
      'a module loaded by a computed name, or the runner by its own',
      'a.test.ts',
      "const a = await import(spec);\nconst b = await vi.importActual(name);\nconst c = await import('@vitest/runner');",
      3,
    ],
    // Adversarial review round 6: the routes a name check misses.
    [
      'vitest or its runner reached by a path into node_modules',
      'a.test.ts',
      "import { it as x } from '../node_modules/vitest/dist/index.js';\nconst r = await import('/repo/node_modules/@vitest/runner/dist/index.js');",
      2,
    ],
    [
      'the runner loaded through createRequire',
      'a.test.ts',
      "import { createRequire } from 'node:module';\nconst req = createRequire(import.meta.url);\nconst a = req('@vitest/runner');\nconst b = createRequire(import.meta.url)('@vitest/runner');",
      2,
    ],
    [
      'scripts loaded by import.meta.glob',
      'a.test.ts',
      "const a = import.meta.glob('./x/*.ts', { eager: true });\nconst b = import.meta.glob('./y/*');",
      2,
    ],
    // Adversarial review round 7.
    [
      'any vitest subpath but its config: vitest/runners, vitest/internal/*',
      'a.test.ts',
      "import { VitestTestRunner } from 'vitest/runners';\nimport { startTests } from 'vitest/internal/browser';",
      2,
    ],
    [
      "another test file's module, imported or loaded: its tests run again",
      'a.test.ts',
      "import { makeCard } from './shared.test';\nconst m = await import('./other.test.ts');",
      2,
    ],
    ['import-equals of the runner', 'helpers/x.ts', "import r = require('@vitest/runner');", 1],
    [
      'in-source tests (import.meta.vitest), at each reference',
      'src/x.ts',
      "if (import.meta.vitest) {\n  const { it } = import.meta.vitest;\n  it('a', () => {});\n}",
      2,
    ],
    [
      'createRequire called as a member, or its function assigned later',
      'a.test.ts',
      "const a = nodeModule.createRequire(import.meta.url)('@vitest/runner');\nlet req;\nreq = createRequire(import.meta.url);\nconst b = req('@vitest/runner');",
      2,
    ],
    [
      'a template path into node_modules to the runner',
      'a.test.ts',
      'const r = await import(`../node_modules/@vitest/runner/dist/${x}.js`);',
      1,
    ],
    // Adversarial review round 8.
    [
      'another test file loaded through a template',
      'a.test.ts',
      'const m = await import(`./${name}.test.ts`);',
      1,
    ],
    // Adversarial review round 9.
    [
      'a require function cast or non-null-asserted where it is called',
      'a.test.ts',
      "let req: NodeRequire | undefined;\nreq = createRequire(import.meta.url);\nconst a = req!('@vitest/runner');\nconst b = (req as NodeRequire)('@vitest/runner');",
      2,
    ],
    [
      'createRequire itself aliased, and a test file loaded with a query',
      'a.test.ts',
      "const make = createRequire;\nconst c = make(import.meta.url)('@vitest/runner');\nconst m = await import(`./${name}.test.ts?t=${Date.now()}`);",
      2,
    ],
    [
      'createRequire renamed on import, its function cast, then aliased',
      'a.test.ts',
      "import { createRequire as makeRequire } from 'node:module';\nconst req = makeRequire(import.meta.url) as NodeRequire;\nconst load = req;\nconst a = load('@vitest/runner');",
      1,
    ],
    // Adversarial review round 10.
    [
      'another test file named before a substitution',
      'a.test.ts',
      'const a = await import(`./shared.test.${ext}`);\nconst b = await import(`./${name}.test.${ext}`);\nconst c = await import(`./${name}.test.ts${query}`);\nconst d = await import(/* @vite-ignore */ `./shared.test.ts?t=${Date.now()}`);',
      4,
    ],
    [
      'another test file loaded by a name with a query (a .mjs helper)',
      'scripts/helper.mjs',
      "const a = await import('./shared.test.ts?fresh');\nconst b = require('./shared.test.js?t=1');",
      2,
    ],
    [
      'createRequire aliased by an assignment, taken off a namespace, or destructured',
      'a.test.ts',
      "let make;\nmake = createRequire;\nconst a = make(import.meta.url)('@vitest/runner');\nconst take = mod.createRequire;\nconst b = take(import.meta.url)('@vitest/runner');\nconst { createRequire: grab } = await import('node:module');\nconst c = grab(import.meta.url)('@vitest/runner');",
      3,
    ],
    [
      'an alias of require, a createRequire function bound by ??=, a cast createRequire (rounds 18-19)',
      'a.test.ts',
      "const r = require;\nconst a = r('@vitest/runner');\nlet req;\nreq ??= createRequire(import.meta.url);\nconst b = req('@vitest/runner');\nconst c = (createRequire as typeof createRequire)(import.meta.url)('@vitest/runner');",
      3,
    ],
    [
      'a require function on the right of ??, or in both branches of ?: (round 21)',
      'a.test.ts',
      "const req = cached ?? createRequire(import.meta.url);\nconst a = req('@vitest/runner');\nconst r2 = typeof require === 'function' ? require : createRequire(import.meta.url);\nconst b = r2('@vitest/runner');",
      2,
    ],
    // Round 22's lows: `&&=` binds, a comma expression's value is its last
    // element, and `||` holds a require function as `??` does.
    [
      'a createRequire function bound by &&=',
      'a.test.ts',
      "let req = ready;\nreq &&= createRequire(import.meta.url);\nconst a = req('@vitest/runner');",
      1,
    ],
    [
      'require or createRequire called as the last element of a comma expression',
      'a.test.ts',
      "const a = (0, require)('@vitest/runner');\nconst b = (0, createRequire)(import.meta.url)('@vitest/runner');",
      2,
    ],
    [
      'a require function on the right of ||',
      'a.test.ts',
      "const req = cached || createRequire(import.meta.url);\nconst a = req('@vitest/runner');",
      1,
    ],
    // Rounds 19-20: createRequire taken by an assignment destructuring, as a
    // declaration's is, a default included.
    [
      'createRequire taken by an assignment destructuring',
      'a.test.ts',
      "let mk;\n({ createRequire: mk } = await import('node:module'));\nconst a = mk(import.meta.url)('@vitest/runner');\nlet mk2;\n({ createRequire: mk2 = fallback } = mod);\nconst b = mk2(import.meta.url)('@vitest/runner');",
      2,
    ],
    // Review round 1: at any depth of the pattern, as a declaration's binding
    // elements are read — an array pattern (two imports at once), an array in
    // an object, a for-of target, a nested object, an element's default.
    [
      'createRequire taken by an assignment destructuring at any depth',
      'a.test.ts',
      "let mk3;\nlet other;\n[{ createRequire: mk3 }, other] = await Promise.all([import('node:module'), import('node:path')]);\nconst c = mk3(import.meta.url)('@vitest/runner');\nlet mk4;\n({ list: [{ createRequire: mk4 }] } = mods);\nconst d = mk4(import.meta.url)('@vitest/runner');\nlet mk5;\nfor ({ createRequire: mk5 } of [mod]) {}\nconst e = mk5(import.meta.url)('@vitest/runner');\nlet mk6;\n({ node: { createRequire: mk6 } } = mods);\nconst f = mk6(import.meta.url)('@vitest/runner');\nlet mk7;\n[{ createRequire: mk7 } = mod] = list;\nconst g = mk7(import.meta.url)('@vitest/runner');",
      5,
    ],
    // Round 28: every side the rows above do not hold alone (the round-21 `?:`
    // holds a require function in both branches), one line each, each failing
    // with that side out of `sidesOf`; the rows above hold the right of `??`
    // and of `||`.
    [
      'a require function alone on the left of || or ??, in either branch of ?:, or on the right of &&',
      'a.test.ts',
      "const r1 = require || load;\nconst a = r1('@vitest/runner');\nconst r2 = createRequire(import.meta.url) ?? load;\nconst b = r2('@vitest/runner');\nconst r3 = node ? createRequire(import.meta.url) : load;\nconst c = r3('@vitest/runner');\nconst r4 = node ? load : createRequire(import.meta.url);\nconst d = r4('@vitest/runner');\nconst r5 = ready && createRequire(import.meta.url);\nconst e = r5('@vitest/runner');",
      5,
    ],
    // Round 13: Vite tests the whole suffix, and a leading `#` is a subpath import's name.
    [
      'a raw query a fragment follows still runs the code; a subpath import names the file',
      'a.test.ts',
      "const a = await import('./shared.test.ts?raw#x');\nconst b = await import(`./${name}.test.ts?raw#${id}`);\nconst c = await import('#tests/shared.test.ts');",
      3,
    ],
    // Round 12: a fragment hides no name.
    [
      'another test file loaded with a fragment',
      'a.test.ts',
      "const a = await import('./shared.test.ts#x');\nconst b = await import(`./${name}.test.ts#${id}`);",
      2,
    ],
    // Round 11: Vite's own query rule, `raw` or `url` a whole key.
    [
      'a raw-looking query that still runs the code',
      'scripts/helper.mjs',
      "const a = await import('./shared.test.ts?raw=0');\nconst b = import.meta.glob('./*.test.ts', { query: '?raw=0' });",
      2,
    ],
  ])('uncountable: %s', (_name, fileName, source, reasons) => {
    expect(uncountable(source, fileName)).toHaveLength(reasons);
  });

  it('uncountable: what countTests reads, and names that are no test API, pass', () => {
    const source = [
      "import { describe, expect, it, test } from 'vitest';",
      "describe.skipIf(!ok)('a', () => {",
      "  it.concurrent.each([[1]])('%i', () => {});",
      "  test.runIf(ok).for([[1]])('%i', () => {});",
      "  it.each`a\n${1}`('%s', () => {});",
      "  it('regexes and keys', () => {",
      "    expect(/x/.test('x')).toBe(true);",
      '    const row = { it: 1, test: 2, describe: 3 };',
      '    expect(row.it + row.test).toBe(3);',
      '  });',
      '});',
    ].join('\n');
    expect(uncountable(source, 'a.test.ts')).toEqual([]);
    // A name another binding shadows is not the API, and a type is no use of it.
    const shadows = [
      "import type { TestContext } from 'vitest';",
      `${IMPORTS}`,
      'type Fn = Parameters<typeof it>[1];',
      "type Mod = typeof import('vitest');",
      "it('ids', () => {",
      '  expect([{ id: 1 }].map((it) => it.id)).toEqual([1]);',
      '  const test = /x/;',
      "  expect(test.source).toBe('x');",
      '});',
    ].join('\n');
    expect(uncountable(shadows, 'a.test.ts')).toEqual([]);
    // Types only reach no test, and vitest/config declares none.
    const types = [
      "export type { Mock } from 'vitest';",
      "export { type MockInstance } from 'vitest';",
      "export type * from 'vitest';",
      "import type { TestContext } from '@vitest/runner';",
      "import { configDefaults } from 'vitest/config';",
      "import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';",
      // Round 6: a closed list refused these; only the runner classes declare tests.
      "import { Mock, aroundAll, aroundEach, assert, chai, createExpect, inject } from 'vitest';",
      "import { recordArtifact, should, vitest } from 'vitest';",
      "import { fn } from '@vitest/spy';",
      // Globs that load no script (assets, JSON, raw text) declare no test (round 7).
      "const icons = import.meta.glob('./icons/*.svg', { eager: true, query: '?raw', import: 'default' });",
      "const locales = import.meta.glob('./locales/*.json');",
      "const docs = import.meta.glob(['./a/*.md', './b/*.md'], { query: '?raw' });",
      // createRequire(…).resolve loads nothing (scripts/a11y.mjs).
      "const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js');",
      // The left of `&&` is its value only when falsy, never a require function
      // (round 22's lows: `parse` read as one, and its call as a computed load).
      'const parse = require && JSON.parse;',
      'const data = parse(text);',
      // A template whose fixed head is a path never names a vitest module.
      'const store = await import(`../src/app/screens/graph/store/${name}.ts`);',
      // A test file loaded as text or a URL runs none of its code (rounds 10-11).
      'const text = await import(`./${name}.test.ts?raw`);',
      "const href = await import('./shared.test.ts?url');",
      "const busted = await import('./shared.test.ts?t=1&url');",
      "const tail = await import('./shared.test.ts#y?raw');",
      // A fixture named like a test, of another kind of file (round 11).
      'const fixture = await import(`./fixtures/case.test${n}.json`);',
    ].join('\n');
    expect(uncountable(types, 'helpers/types.ts')).toEqual([]);
    // A helper that imports no test API (vi, expect) declares no test.
    expect(
      uncountable(
        "import { expect, vi } from 'vitest';\nexport const spy = vi.fn();",
        'helpers/x.ts',
      ),
    ).toEqual([]);
  });

  it('the repository declares every test where countTests reads it (uncountable, adversarial review rounds 2-21)', () => {
    // A fixture `.extend`, a renamed, namespace or default import, an alias, a
    // re-export, a dynamic import or a helper declares tests countTests never
    // sees, and a committed `.only` makes vitest skip the file's other tests.
    // Every script file is read, wherever it sits and whatever its extension: a
    // helper outside tests/ or a .mjs one reached vitest unseen (round 4).
    // Teach countTests first if one is needed.
    // Round 5: a helper in a folder of its own (test-utils/, say) still hid
    // tests, so the walk covers the repository, not three folders.
    const SCRIPT = /\.[cm]?[jt]sx?$/;
    const files = repoFiles().filter((file) => SCRIPT.test(file) && !file.endsWith('.d.ts'));
    expect(files.length).toBeGreaterThan(300);
    expect(files).toEqual(expect.arrayContaining(['vite.config.ts', 'eslint.config.js']));
    expect(files.some((file) => file.startsWith('scripts/'))).toBe(true);
    const reasons = files.flatMap((file) => uncountable(read(file), file));
    expect(reasons).toEqual([]);
    // About 1 s alone and 3 s under a full parallel run (some 360 files parsed): near
    // vitest's default.
  }, 30_000);

  it("Claude Code's worktrees under .claude/ are other checkouts: vitest and ESLint skip them", async () => {
    // With two review worktrees there, `npm test` ran 315 files, the suite three
    // times over, and `npm run lint` failed on their scripts.
    const vite = (await import('../vite.config')).default;
    expect(vite.test?.exclude).toContain('**/.claude/**');
    // Nor is the local scratch: a reviewer's throw-away tests (some fail on
    // purpose, to prove a defect) and its copy of main's suite (2026-12-17).
    expect(vite.test?.exclude).toContain('**/shots.local/**');
    // ESLint's own answer, not the config's text (rounds 5 and 6: a
    // commented-out entry, or one moved under `files`, still matched).
    const { ESLint } = await import('eslint');
    const eslint = new ESLint({ cwd: ROOT });
    expect(await eslint.isPathIgnored('.claude/worktrees/x/src/a.ts')).toBe(true);
    expect(await eslint.isPathIgnored('src/app/main.tsx')).toBe(false);
    // About 1.3 s alone, loading vite.config and ESLint's config; 5.6 s under a
    // full parallel run on a cold machine, past vitest's default.
  }, 30_000);

  it("the walk's skip-at-any-depth list is vite.config.ts `test.exclude`, entry for entry (round 7)", async () => {
    const vite = (await import('../vite.config')).default;
    const names = (vite.test?.exclude ?? []).map(
      (glob) => /^\*\*\/([^/*]+)\/\*\*$/.exec(glob)?.[1],
    );
    // Every exclude is a `**/<name>/**` the walk mirrors: a path parked there
    // (`tests/x.test.ts`) would leave its tests in the static count.
    expect(names.every((name) => name !== undefined)).toBe(true);
    expect(new Set(names)).toEqual(SKIP_ANY_DEPTH);
  });

  it('the repository walk skips a dangling symlink and follows a valid one, as vitest does (rounds 7-8)', () => {
    const root = mkdtempSync(join(tmpdir(), 'matmind-walk-'));
    try {
      mkdirSync(join(root, 'tests'), { recursive: true });
      mkdirSync(join(root, 'elsewhere'), { recursive: true });
      writeFileSync(join(root, 'tests/a.test.ts'), '');
      writeFileSync(join(root, 'elsewhere/b.ts'), '');
      // An editor's lock file: a link to nothing.
      symlinkSync('user@host.1234:1', join(root, 'tests/.#a.test.ts'));
      // A valid link: vitest runs what it points at (tinyglobby follows it).
      symlinkSync(join(root, 'elsewhere/b.ts'), join(root, 'tests/linked.test.ts'));
      expect(walkRepo(root).sort()).toEqual([
        'elsewhere/b.ts',
        'tests/a.test.ts',
        'tests/linked.test.ts',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('every directory listing in the tests goes through tests/helpers/walk.ts (rounds 8-21: lock files broke 23)', () => {
    // fs's listings (`readdir`, `opendir`, sync or not; `glob`, `globSync`)
    // however a test reaches them from fs — imported under any name, taken off
    // the module or a name bound to it (`fs.readdirSync`, `fs.promises.readdir`,
    // `require('node:fs').readdirSync`), destructured, or read by a key written
    // there, held by a plain const, or chosen between such keys on a side
    // (`c ? 'readdirSync' : 'readdir'`: both names are in the code)
    // — and any glob library imported (tinyglobby, glob, fast-glob, globby,
    // fdir), anywhere in a test but the helper: a listing that reads its
    // entries throws on an editor's lock file. A name like `glob` on anything
    // else is no listing (round 11: a table's `glob` field was refused), nor
    // is a plain part of fs (`readFileSync`, a type) or an automock
    // (`vi.importMock`) (round 16). Not followed: fs handed to a function as a
    // parameter (a mock factory's `importOriginal` too); a name built at run
    // time. Not read: a file's `vi.mock('node:fs')`, so a listing it mocks is
    // still refused.
    const FS = /^(?:node:)?fs(?:\/promises)?$/;
    const GLOBS = new Set(['tinyglobby', 'glob', 'fast-glob', 'globby', 'fdir']);
    const LISTINGS = new Set([
      'readdir',
      'readdirSync',
      'opendir',
      'opendirSync',
      'glob',
      'globSync',
    ]);
    const listings = (file: string, text: string): string[] => {
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      const found = new Set<number>();
      const flag = (node: ts.Node): void => {
        found.add(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
      };
      /**
       * `e` without parentheses, `await`, casts (`as`, `satisfies`, `!`, `<T>`),
       * and a comma expression's elements before its last, which is its value.
       */
      const bare = (e: ts.Expression): ts.Expression => {
        let x = e;
        for (;;) {
          if (
            ts.isParenthesizedExpression(x) ||
            ts.isAwaitExpression(x) ||
            ts.isAsExpression(x) ||
            ts.isSatisfiesExpression(x) ||
            ts.isNonNullExpression(x) ||
            ts.isTypeAssertionExpression(x)
          ) {
            x = x.expression;
          } else if (
            ts.isBinaryExpression(x) &&
            x.operatorToken.kind === ts.SyntaxKind.CommaToken
          ) {
            x = x.right;
          } else {
            return x;
          }
        }
      };
      /** fs's parts that list: its listings, its default, its promises. */
      const HANDS_ON = new Set([...LISTINGS, 'default', 'promises']);
      /**
       * Names bound to fs or to a part of it that lists (`HANDS_ON`). A plain
       * part (`readFileSync`, `constants`, a type) binds nothing, so handing one
       * on gives no listing away (round 16: `export { readFileSync }` was
       * refused).
       */
      const fsNames = new Set<string>();
      /**
       * The file's require functions (`requireNames`), called as the count guard
       * reads them (`isRequireCallee`): `require` or an alias of it, a
       * `createRequire(…)` declared, assigned or aliased — the value read on
       * either side of `??`, `||` or `?:` and on the right of `&&` — or one
       * called where it is made (rounds 17-19 and 21).
       */
      const names = requireNames(source);
      /**
       * The module an `import(…)`, a `vi.importActual(…)`, a
       * `process.getBuiltinModule(…)` or a require function loads, awaited or
       * not, else undefined. An automock (`vi.importMock`) lists nothing.
       */
      const loaded = (e: ts.Expression): string | undefined => {
        const x = bare(e);
        if (!ts.isCallExpression(x)) return undefined;
        const callee = bare(x.expression);
        const loader =
          callee.kind === ts.SyntaxKind.ImportKeyword ||
          isRequireCallee(x.expression, names) ||
          (ts.isPropertyAccessExpression(callee) &&
            ['importActual', 'getBuiltinModule'].includes(callee.name.text));
        const [spec] = x.arguments;
        return loader && spec !== undefined && ts.isStringLiteralLike(spec) ? spec.text : undefined;
      };
      /** fs, a name bound to it or to a part that lists, anything read off one, or fs loaded. */
      const isFs = (e: ts.Expression): boolean => {
        const x = bare(e);
        if (ts.isIdentifier(x)) return fsNames.has(x.text);
        if (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) {
          return isFs(x.expression);
        }
        // Either side of `??`, `||` or `?:`, the right of `&&` (rounds 17 and 21).
        const sides = sidesOf(x);
        if (sides !== null) return sides.some(isFs);
        const spec = loaded(x);
        return spec !== undefined && FS.test(spec);
      };
      /**
       * What `keyStrings` read for each const's initializer: each is read once
       * per file, so a chain of consts that each choose the one before on both
       * sides is read once per const, not once per path (review round 1), in a
       * cycle too. Every const of a cycle may be every string the cycle holds,
       * so the cycle is read as one (Tarjan's strongly connected components):
       * a const read inside it stays `open`, with what it read so far, until
       * the cycle closes on the first of them read, and then all of them keep
       * that one's strings (review rounds 2 and 3: kept at once, the const
       * read second missed the first one's strings; read again, a chain inside
       * a cycle was read once per path).
       */
      const constKeys = new Map<ts.Expression, readonly string[]>();
      /** Consts read in a cycle not closed yet: when each was first read, what it read so far. */
      const open = new Map<ts.Expression, { order: number; strings: readonly string[] }>();
      /** The open consts, in the order they were first read. */
      const opened: ts.Expression[] = [];
      let order = 0;
      /** A key's strings, and the first-read order of the earliest open const the read met. */
      const readKey = (e: ts.Expression): { strings: readonly string[]; low: number } => {
        const x = bare(e);
        if (ts.isStringLiteralLike(x)) return { strings: [x.text], low: Infinity };
        const sides = sidesOf(x);
        if (sides !== null) {
          const read = sides.map(readKey);
          const strings = [...new Set(read.flatMap((r) => r.strings))];
          return { strings, low: Math.min(...read.map((r) => r.low)) };
        }
        if (!ts.isIdentifier(x)) return { strings: [], low: Infinity };
        const init = constValue(x.text, x);
        if (init === null) return { strings: [], low: Infinity };
        const known = constKeys.get(init);
        if (known !== undefined) return { strings: known, low: Infinity };
        const met = open.get(init);
        if (met !== undefined) return { strings: met.strings, low: met.order };
        const entry = { order: order++, strings: [] as readonly string[] };
        open.set(init, entry);
        opened.push(init);
        const read = readKey(init);
        entry.strings = read.strings;
        if (read.low < entry.order) return read;
        // The cycle closes on this const: every const opened since is in it.
        for (let last = opened.pop(); last !== undefined; last = opened.pop()) {
          open.delete(last);
          constKeys.set(last, read.strings);
          if (last === init) break;
        }
        return { strings: read.strings, low: Infinity };
      };
      /**
       * The strings a key may be: written there, held by a plain `const` of the
       * file (round 17), or chosen between such keys on a side of `?:`, `??` or
       * `||`, or the right of `&&` (`sidesOf`): both names are in the code, so a
       * choice is no name built at run time, and one that may list counts.
       */
      const keyStrings = (e: ts.Expression): readonly string[] => readKey(e).strings;
      /** A key's texts: a name, a string, or what a computed one may be (`keyStrings`). */
      const keyTexts = (key: ts.PropertyName): readonly string[] => {
        if (ts.isIdentifier(key) || ts.isStringLiteral(key)) return [key.text];
        return ts.isComputedPropertyName(key) ? keyStrings(key.expression) : [];
      };
      /** fs, or a part of it that lists: what binding or handing `e` on gives away. */
      const handsOn = (e: ts.Expression): boolean => {
        const x = bare(e);
        if (ts.isPropertyAccessExpression(x)) {
          return HANDS_ON.has(x.name.text) && isFs(x.expression);
        }
        if (ts.isElementAccessExpression(x)) {
          const keys = keyStrings(x.argumentExpression);
          return keys.some((key) => HANDS_ON.has(key)) && isFs(x.expression);
        }
        const sides = sidesOf(x);
        if (sides !== null) return sides.some(handsOn);
        return isFs(x);
      };
      /** An assignment that binds its target: `=`, `??=`, `||=`, `&&=`. */
      const ASSIGNS = new Set<ts.SyntaxKind>([
        ts.SyntaxKind.EqualsToken,
        ts.SyntaxKind.QuestionQuestionEqualsToken,
        ts.SyntaxKind.BarBarEqualsToken,
        ts.SyntaxKind.AmpersandAmpersandEqualsToken,
      ]);
      /** Names an exported `let` or `var` declares: an assignment to one hands its value on. */
      const exported = new Set<string>();
      /**
       * An assignment binds `name` to fs or a part that lists; to an exported
       * `let` (`export let fsx; … fsx = fs`, a destructuring too) it hands fs on,
       * as `export { fsx }` does (rounds 17-18).
       */
      const bind = (name: string, at: ts.Node): void => {
        fsNames.add(name);
        if (exported.has(name)) flag(at);
      };
      /**
       * `({ … } = fs)`: the parts that list an assignment destructuring of fs
       * takes, at every level, a default (`{ promises: { readdir } = {} }`) and a
       * spread included.
       */
      const assignFrom = (target: ts.ObjectLiteralExpression): void => {
        for (const property of target.properties) {
          if (ts.isSpreadAssignment(property)) {
            const rest = bare(property.expression);
            if (ts.isIdentifier(rest)) bind(rest.text, property);
            continue;
          }
          if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) {
            continue;
          }
          const parts = keyTexts(property.name);
          if (parts.some((part) => LISTINGS.has(part))) flag(property);
          if (!parts.some((part) => HANDS_ON.has(part))) continue;
          let value = ts.isPropertyAssignment(property)
            ? bare(property.initializer)
            : property.name;
          if (
            ts.isBinaryExpression(value) &&
            value.operatorToken.kind === ts.SyntaxKind.EqualsToken
          ) {
            value = bare(value.left);
          }
          if (ts.isIdentifier(value)) bind(value.text, property);
          else if (ts.isObjectLiteralExpression(value)) assignFrom(value);
        }
      };
      /** An import that binds a value (round 16: a type-only one typing a mock was refused). */
      const importsValue = (clause: ts.ImportClause | undefined): boolean => {
        if (clause === undefined) return true;
        if (clause.isTypeOnly) return false;
        const named = clause.namedBindings;
        return (
          clause.name !== undefined ||
          named === undefined ||
          ts.isNamespaceImport(named) ||
          named.elements.some((element) => !element.isTypeOnly)
        );
      };
      const bindings = (node: ts.Node): void => {
        if (
          ts.isVariableStatement(node) &&
          node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true
        ) {
          for (const declaration of node.declarationList.declarations) {
            if (ts.isIdentifier(declaration.name)) exported.add(declaration.name.text);
          }
        }
        if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
          // fs, or one of its parts that lists, handed on to another module (rounds 14-16).
          const spec = node.moduleSpecifier;
          const from = spec !== undefined && ts.isStringLiteral(spec) ? spec.text : undefined;
          const clause = node.exportClause;
          // null: everything (`export *`, `export * as x`); else the values it names.
          const values =
            clause === undefined || ts.isNamespaceExport(clause)
              ? null
              : clause.elements.filter((element) => !element.isTypeOnly);
          if (from !== undefined && GLOBS.has(from) && (values === null || values.length > 0)) {
            flag(node);
          }
          if (from !== undefined && FS.test(from)) {
            if (values === null) flag(node);
            else {
              for (const element of values) {
                if (HANDS_ON.has((element.propertyName ?? element.name).text)) flag(element);
              }
            }
          } else if (from === undefined && values !== null) {
            for (const element of values) {
              if (fsNames.has((element.propertyName ?? element.name).text)) flag(element);
            }
          }
        } else if (ts.isExportAssignment(node) && handsOn(node.expression)) {
          flag(node);
        } else if (
          ts.isBinaryExpression(node) &&
          ASSIGNS.has(node.operatorToken.kind) &&
          handsOn(node.right)
        ) {
          // `fs = await import('node:fs')`, `({ readdirSync: ls } = fs)` (rounds 14-17).
          const target = bare(node.left);
          if (ts.isIdentifier(target)) bind(target.text, node);
          else if (ts.isObjectLiteralExpression(target)) assignFrom(target);
        } else if (
          ts.isImportEqualsDeclaration(node) &&
          !node.isTypeOnly &&
          ts.isExternalModuleReference(node.moduleReference) &&
          ts.isStringLiteral(node.moduleReference.expression)
        ) {
          const from = node.moduleReference.expression.text;
          if (GLOBS.has(from)) flag(node);
          if (FS.test(from)) fsNames.add(node.name.text);
        } else if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const from = node.moduleSpecifier.text;
          const clause = node.importClause;
          if (GLOBS.has(from) && importsValue(clause)) flag(node);
          if (FS.test(from) && clause !== undefined && !clause.isTypeOnly) {
            const named = clause.namedBindings;
            if (clause.name !== undefined) fsNames.add(clause.name.text);
            if (named !== undefined && ts.isNamespaceImport(named)) fsNames.add(named.name.text);
            if (named !== undefined && ts.isNamedImports(named)) {
              for (const element of named.elements) {
                const part = (element.propertyName ?? element.name).text;
                if (element.isTypeOnly || !HANDS_ON.has(part)) continue;
                fsNames.add(element.name.text);
                if (LISTINGS.has(part)) flag(element);
              }
            }
          }
        } else if (
          ts.isVariableDeclaration(node) &&
          node.initializer !== undefined &&
          handsOn(node.initializer)
        ) {
          // A name binds fs or a part of it that lists; a destructuring binds the
          // parts it takes that list, nested (`{ promises: { readdir } }`) or not,
          // and its rest.
          const bound: string[] = [];
          const destructure = (name: ts.BindingName): void => {
            if (ts.isIdentifier(name)) {
              bound.push(name.text);
              return;
            }
            if (!ts.isObjectBindingPattern(name)) return;
            for (const element of name.elements) {
              if (element.dotDotDotToken !== undefined) {
                destructure(element.name);
                continue;
              }
              const key = element.propertyName ?? element.name;
              const parts = ts.isIdentifier(key) ? [key.text] : keyTexts(key as ts.PropertyName);
              if (parts.some((part) => LISTINGS.has(part))) flag(element);
              if (parts.some((part) => HANDS_ON.has(part))) destructure(element.name);
            }
          };
          destructure(node.name);
          for (const name of bound) fsNames.add(name);
          // `export const fsx = fs` hands it on, as `export { fs }` does (round 16).
          const statement = node.parent.parent;
          if (
            bound.length > 0 &&
            ts.isVariableStatement(statement) &&
            statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true
          ) {
            flag(node);
          }
        }
        ts.forEachChild(node, bindings);
      };
      // Twice: a name bound from another one declared later in the file (one
      // step back) is caught on the second pass.
      bindings(source);
      bindings(source);
      const uses = (node: ts.Node): void => {
        if (
          ts.isPropertyAccessExpression(node) &&
          LISTINGS.has(node.name.text) &&
          isFs(node.expression)
        ) {
          flag(node);
        } else if (ts.isElementAccessExpression(node) && isFs(node.expression)) {
          const keys = keyStrings(node.argumentExpression);
          if (keys.some((key) => LISTINGS.has(key))) flag(node);
        } else if (ts.isCallExpression(node)) {
          const spec = loaded(node);
          if (spec !== undefined && GLOBS.has(spec)) flag(node);
        }
        ts.forEachChild(node, uses);
      };
      uses(source);
      return [...found].sort((a, b) => a - b).map((line) => `${file}:${line}`);
    };
    const probe = [
      "import fs from 'node:fs';",
      "import { readdir } from 'node:fs/promises';",
      "import { readdirSync as entries, promises } from 'node:fs';",
      'const { readdirSync: ls } = fs;',
      'await fs.promises.readdir(dir);',
      'fs.opendirSync(dir);',
      "fs['readdirSync'](dir);",
      "require('node:fs').globSync('*');",
      'await promises.opendir(dir);',
      "import { sync as listAll, Glob } from 'glob';",
      'const { promises: { readdir: list } } = fs;',
      "const { ['readdirSync']: ls2 } = fs;",
      "export { readdirSync as listed } from 'node:fs';",
      '({ readdirSync: ls3 } = fs);',
      "const { [('opendirSync')]: od } = fs;",
      "((await import('node:fs')) as typeof fs).readdirSync(dir);",
      "(require('node:fs') satisfies object).opendirSync(dir);",
      "const icons = import.meta.glob('./icons/*.svg');",
      'const { glob, base } = row;',
      "expect(row.glob).toBe('src/**');",
      "it.each([{ glob: 'a' }])('$glob', ({ glob }) => glob);",
      "export { default as fsx, promises as fsp } from 'node:fs';",
      'export { fs };',
      'export default fs;',
      '({ promises: { readdir: list2 } } = fs);',
      '({ promises: p2 } = fs);',
      'p2.readdir(dir);',
      "fs[('readdirSync')](dir);",
      "export type * from 'node:fs';",
      'let lazy;',
      "lazy = await import('node:fs');",
      'lazy.readdirSync(dir);',
      "import fsEq = require('node:fs');",
      'fsEq.opendirSync(dir);',
      "(await vi.importActual('node:fs')).readdirSync(dir);",
      "createRequire(import.meta.url)('node:fs').readdirSync(dir);",
      '({ ...rest } = fs);',
      'rest.readdirSync(dir);',
      // Round 16: a require function held by a name, renamed or off a module.
      'const req = createRequire(import.meta.url);',
      "req('node:fs').readdirSync(dir);",
      "import { createRequire as makeRequire } from 'node:module';",
      "makeRequire(import.meta.url)('node:fs').opendirSync(dir);",
      "nodeModule.createRequire(import.meta.url)('node:fs').readdirSync(dir);",
      // A plain part or a type binds nothing, so handing it on is no listing.
      "import { readFileSync, constants, type Dirent } from 'node:fs';",
      'export { readFileSync, constants, type Dirent };',
      'export default fs.readFileSync;',
      "export { type GlobOptions } from 'glob';",
      "import type { readdirSync as Lister } from 'node:fs';",
      // `export const` hands fs on; an automock lists nothing; a nested default.
      'export const fsx = fs;',
      'export const { promises: fsp2 } = fs;',
      "(await vi.importMock('node:fs')).readdirSync(dir);",
      '({ promises: { readdir: list3 } = {} } = fs);',
      'const req2 = req;',
      "req2('tinyglobby');",
      // Round 17: every require function the count guard reads (`requireNames`).
      'let req3: NodeRequire;',
      'req3 = createRequire(import.meta.url);',
      "req3('node:fs').readdirSync(dir);",
      'const make = createRequire;',
      "make(import.meta.url)('node:fs').readdirSync(dir);",
      'const make2 = nodeModule.createRequire;',
      "make2(import.meta.url)('node:fs').opendirSync(dir);",
      "const { createRequire: make3 } = await import('node:module');",
      "make3(import.meta.url)('node:fs').readdirSync(dir);",
      'let make4;',
      'make4 = createRequire;',
      "make4(import.meta.url)('node:fs').readdirSync(dir);",
      // An exported let assigned fs, a key a const holds, `??=`, a glob library
      // required, `process.getBuiltinModule`, fs on either side of `??`.
      'export let fsx2: typeof fs;',
      'fsx2 = fs;',
      "const K = 'promises';",
      'const p3 = fs[K];',
      'p3.readdir(dir);',
      "const L = 'readdirSync';",
      'fs[L](dir);',
      'let fs4;',
      "fs4 ??= await import('node:fs');",
      'fs4.readdirSync(dir);',
      "import fg = require('fast-glob');",
      "process.getBuiltinModule('node:fs').readdirSync(dir);",
      'const fs5 = mod.default ?? fs;',
      'fs5.readdirSync(dir);',
      // Round 18: a cast maker, a require function bound by `??=`, an exported
      // let bound by a destructuring.
      "(createRequire as typeof createRequire)(import.meta.url)('node:fs').readdirSync(dir);",
      'let req5;',
      'req5 ??= createRequire(import.meta.url);',
      "req5('node:fs').readdirSync(dir);",
      'export let fsp6;',
      '({ promises: fsp6 } = fs);',
      // Round 19: an alias of require itself.
      'const r = require;',
      "r('node:fs').readdirSync(dir);",
      // Round 21: fs in the false branch of `?:` or on the right of `&&`, a
      // require function on the right of `??`; neither branch fs, no listing.
      'const fsc = useFake ? fake : fs;',
      'fsc.readdirSync(dir);',
      '(ok && fs).opendirSync(dir);',
      'const reqc = cached ?? createRequire(import.meta.url);',
      "reqc('node:fs').readdirSync(dir);",
      'const other = useFake ? fake : stub;',
      'other.readdirSync(dir);',
      // Round 22's lows: the left of `&&` is its value only when falsy, never
      // fs, so this export hands nothing on; `&&=` binds fs or a require
      // function; a comma expression's value is its last element; `||` holds a
      // require function too.
      'export const readFile = fs.promises && fs.promises.readFile;',
      'let fs7 = fallback;',
      'fs7 &&= fs;',
      'fs7.readdirSync(dir);',
      'let req8 = ready;',
      'req8 &&= createRequire(import.meta.url);',
      "req8('node:fs').readdirSync(dir);",
      '(0, fs).readdirSync(dir);',
      "(0, require)('node:fs').readdirSync(dir);",
      'const reqo = cached || createRequire(import.meta.url);',
      "reqo('node:fs').readdirSync(dir);",
      // Round 28: fs on the left of `||` or `??`, or in the true branch of `?:`,
      // the sides no line held alone (each fails with that side out of `sidesOf`).
      '(fs || fallback).readdirSync(dir);',
      'const fsn = fs ?? fallback;',
      'fsn.opendirSync(dir);',
      '(real ? fs : fake).readdirSync(dir);',
      // A key chosen between literals on a side (`sidesOf`) is no name built at
      // run time: both names are in the code, and one that may list counts.
      "fs[sync ? 'readdirSync' : 'readdir'](dir);",
      "const p9 = fs[sync ? 'promises' : 'constants'];",
      'p9.readdir(dir);',
      "const { [sync ? 'readdirSync' : 'readFileSync']: ls9 } = fs;",
      "({ [sync ? 'statSync' : 'opendirSync']: ls10 } = fs);",
      "const LK = sync ? 'readdirSync' : 'readdir';",
      'fs[LK](dir);',
      "fs[name ?? 'readdir'](dir);",
      "fs[sync && 'readdirSync'](dir);",
      "fs[sync ? 'readFileSync' : 'statSync'](dir);",
      // Rounds 19-20: createRequire taken by an assignment destructuring, at
      // any depth of the pattern (review round 1: an array pattern).
      'let make5;',
      "({ createRequire: make5 } = await import('node:module'));",
      "make5(import.meta.url)('node:fs').readdirSync(dir);",
      'let make6;',
      "[{ createRequire: make6 }] = [await import('node:module')];",
      "make6(import.meta.url)('node:fs').readdirSync(dir);",
      // Review round 1: a chain of consts that each choose the one before on
      // both sides is read once per const, not once per path (2^19 here: past
      // the timeout).
      "const K0 = 'readdirSync';",
      ...Array.from({ length: 19 }, (_, i) => `const K${i + 1} = c ? K${i} : K${i};`),
      'fs[K19](dir);',
      // Review round 2: a cycle of consts reads the same in any order (`flip9`
      // gives false, then true, so both hold 'readdirSync'); the export reads
      // `C1` first.
      'let n9 = 0;',
      'const flip9 = (): boolean => n9++ % 2 === 1;',
      "const C1 = flip9() ? C2 : 'readdirSync';",
      "const C2 = flip9() ? C1 : 'statSync';",
      'export const q9 = seen9[C1];',
      'fs[C2](dir);',
      // Review round 3: a chain of such choices inside a cycle is read once per
      // const too (2^22 here: past the timeout).
      "const D0 = flip9() ? D22 : 'readdirSync';",
      ...Array.from({ length: 22 }, (_, i) => `const D${i + 1} = c ? D${i} : D${i};`),
      'fs[D22](dir);',
    ].join('\n');
    expect(listings('probe.test.ts', probe)).toEqual(
      [
        2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 22, 23, 24, 25, 27, 28, 32, 34, 35,
        36, 38, 40, 42, 43, 49, 50, 52, 54, 57, 59, 61, 63, 66, 68, 71, 73, 76, 77, 78, 80, 81, 84,
        86, 88, 90, 91, 93, 99, 102, 103, 104, 106, 107, 109, 110, 111, 113, 114, 115, 117, 118,
        119, 123, 126, 147, 153, 177,
      ].map((line) => `probe.test.ts:${line}`),
    );
    const bare = repoFiles()
      .filter((file) => /^tests\/.*\.[cm]?[jt]sx?$/.test(file) && file !== 'tests/helpers/walk.ts')
      .flatMap((file) => listings(file, read(file)));
    expect(bare).toEqual([]);
    // About 1.5 s alone (every test file parsed): near vitest's default under a full run.
  }, 30_000);

  it('the repository walk reads links as vitest does: a linked folder under each name, a loop once more (rounds 9-10)', () => {
    const root = mkdtempSync(join(tmpdir(), 'matmind-walk-'));
    try {
      mkdirSync(join(root, 'tests/zcases'), { recursive: true });
      writeFileSync(join(root, 'tests/a.test.ts'), '');
      writeFileSync(join(root, 'tests/zcases/b.test.ts'), '');
      // vitest runs b.test.ts under both names, and the tree through the loop
      // once more, where its globber follows no further link (fdir's rule).
      symlinkSync(join(root, 'tests/zcases'), join(root, 'tests/acases'));
      symlinkSync(root, join(root, 'tests/up'));
      expect(walkRepo(root).sort()).toEqual([
        'tests/a.test.ts',
        'tests/acases/b.test.ts',
        'tests/up/tests/a.test.ts',
        'tests/up/tests/zcases/b.test.ts',
        'tests/zcases/b.test.ts',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("the repository walk's globber is the copy vitest resolves (round 10)", () => {
    const own = createRequire(import.meta.url).resolve('tinyglobby');
    const vitests = createRequire(createRequire(import.meta.url).resolve('vitest')).resolve(
      'tinyglobby',
    );
    expect(own).toBe(vitests);
  });

  it('the repository walk reads what vitest reads: worktrees and node_modules at any depth out, a nested dist in', () => {
    const root = mkdtempSync(join(tmpdir(), 'matmind-walk-'));
    try {
      for (const rel of [
        'tests/a.test.ts',
        'tests/dist/b.test.ts',
        'tests/.claude/c.test.ts',
        'tests/node_modules/d.test.ts',
        'dist/client/e.js',
        '.wrangler/tmp/f.js',
        'src/x/node_modules/g.ts',
        'scripts/h.mjs',
      ]) {
        mkdirSync(dirname(join(root, rel)), { recursive: true });
        writeFileSync(join(root, rel), '');
      }
      expect(walkRepo(root).sort()).toEqual([
        'scripts/h.mjs',
        'tests/a.test.ts',
        'tests/dist/b.test.ts',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("every file vitest's default include runs is a counted tests/**/*.test.ts(x) file", () => {
    // No vitest config narrows the include (`**/*.{test,spec}.?(c|m)[jt]s?(x)`):
    // a .spec file, a .test.js or a test file outside tests/ would run uncounted.
    // `repoFiles` skips what vitest skips (vite.config.ts `test.exclude`) and
    // trees that are never test files.
    const stray = repoFiles().filter(
      (rel) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(rel) && !/^tests\/.*\.test\.tsx?$/.test(rel),
    );
    expect(stray).toEqual([]);
  });

  it("countTests: the verifier's probe of n plain it() calls counts n, in a .ts or a .tsx file", () => {
    expect(countTests(probe(120))).toBe(120);
    expect(countTests(`${probe(3)}\nconst el = <div className="x" />;`, 'probe.test.tsx')).toBe(3);
  });

  it('rows added to an existing it.each table move the estimate one for one', () => {
    // The call-site regex counted a table once, so these 50 rows went unseen.
    const table = (rows: number): string =>
      `it.each([${Array.from({ length: rows }, (_, i) => `[${i}]`).join(', ')}])('row %i', () => {});`;
    const grown = countTests(table(60)) - countTests(table(10));
    expect(grown).toBe(50);
    expect(guideCountFits(2747, guideCountWindow(FIRST, FIRST.sites + grown))).toBe(false);
  });

  it('at the pin the guide count fits, and plain it() additions move the estimate one for one', () => {
    const atPin = guideCountWindow(FIRST, FIRST.sites);
    expect(atPin).toEqual({ estimate: 2747, lo: 2700, hi: 2750 });
    expect(guideCountFits(2747, atPin)).toBe(true);
    const twoMore = guideCountWindow(FIRST, FIRST.sites + 2);
    expect(twoMore.estimate).toBe(2749);
    expect(guideCountFits(2747, twoMore)).toBe(true);
  });

  it("the verifier's probe: 120 added it() calls take the suite to 2867 and a guide left at 2747 fails", () => {
    const window = guideCountWindow(FIRST, FIRST.sites + countTests(probe(120)));
    expect(window).toEqual({ estimate: 2867, lo: 2850, hi: 2900 });
    expect(guideCountFits(2747, window)).toBe(false);
    // It fails at the first multiple of 50 the suite crosses: 3 tests at this pin.
    expect(guideCountFits(2747, guideCountWindow(FIRST, FIRST.sites + 3))).toBe(false);
  });

  it('deleting a bucket of tests fails a guide that now overclaims', () => {
    const window = guideCountWindow(FIRST, FIRST.sites - 60);
    expect(window).toEqual({ estimate: 2687, lo: 2650, hi: 2700 });
    expect(guideCountFits(2747, window)).toBe(false);
  });

  it('a guide bumped and re-pinned together fits again', () => {
    const repinned: SuitePin = { tests: 2867, sites: FIRST.sites + 120 };
    expect(guideCountFits(2867, guideCountWindow(repinned, repinned.sites))).toBe(true);
    // A stale pin under a bumped guide is caught by the equality check in the
    // verification case, not here: the window alone would still accept it.
    expect(guideCountFits(2867, guideCountWindow(FIRST, repinned.sites))).toBe(true);
  });

  it("the live check fails on the verifier's probe against today's guide and tree", () => {
    // Today's fit is the verification case's job; this one adds the probe.
    const claimed = guideTestCount();
    const sites = testSites();
    const probed = guideCountWindow(SUITE_PIN, sites + countTests(probe(120)));
    expect(probed.estimate).toBe(SUITE_PIN.tests + (sites - SUITE_PIN.sites) + 120);
    expect(guideCountFits(claimed, probed)).toBe(false);
  });
});

describe('the checklist has the Phase 4 device rows (Phase 4 follow-up B-docs-tests)', () => {
  const rows = (): string[][] =>
    tableRows(section(CHECKLIST, '## Phase 4: screens and shell (device rows)'));

  it('names each shell row, and every row not run on a desktop waits for the phone', () => {
    const items = rows().map((cells) => cells[0] ?? '');
    for (const item of [
      'Desktop: the rail at 1280 px',
      'Keyboard: the `g` chords navigate',
      'Keyboard: `?` opens the shortcuts sheet',
      'Text size XL on a 360 px phone',
      'Library: Back from a position restores the list scroll',
      'Capture: Save to inbox reachable with the Android keyboard open',
      'Inbox: the review of a real AI proposal',
    ]) {
      expect(
        items.some((cell) => cell.startsWith(item)),
        item,
      ).toBe(true);
    }
    for (const [item, result] of rows()) {
      expect(
        result === 'PASS (desktop Chromium)' || result?.endsWith('phone: pending owner'),
        `${item}: ${result}`,
      ).toBe(true);
    }
  });
});

// ─── Plan-audit docs round 1: the guide, SPEC §8 / §14 and the checklist ────

describe('plan-audit docs (round 1): each sentence matches what shipped', () => {
  /** SPEC chapter `n` (`## n. …`) up to chapter n + 1 — `section()` would stop at a code block's `# ` comment. */
  const specChapter = (n: number): string => {
    const start = SPEC.indexOf(`\n## ${n}. `);
    const end = SPEC.indexOf(`\n## ${n + 1}. `, start + 1);
    if (start < 0 || end < 0) throw new Error(`docs/SPEC.md has no chapter ${n}`);
    return SPEC.slice(start, end);
  };
  /** The first fenced bash block after `from` in `doc`. */
  const bashBlock = (doc: string, from: number): string => {
    const open = doc.indexOf('```bash\n', from);
    const close = doc.indexOf('\n```', open + 1);
    if (open < 0 || close < 0) throw new Error('no bash block');
    return doc.slice(open + '```bash\n'.length, close);
  };
  /** The `# 2a.`-style step labels a bash block's comments carry, in order. */
  const stepLabels = (block: string): string[] =>
    [...block.matchAll(/#\s+(\d[a-c]?)\.\s/g)].map((m) => m[1] ?? '');

  it('The guide, Graph: a sync never moves a position on an OPEN map, and Auto-arrange resets the other device at its next load', () => {
    const graph = flat(section(GUIDE, '### 🕸 Graph'));
    // The old sentence ("syncing never reshuffles them") hid both: a pulled
    // layout shows on the next load, and a remote Auto-arrange resets this map.
    expect(graph).not.toMatch(/reshuffle/i);
    expect(graph).toContain('a sync never moves them on an open map');
    expect(graph).toContain('shows when the map next loads');
    expect(graph).toContain(
      '**Auto-arrange** resets the map on both: the other device takes the new arrangement over its own earlier drags on its next load',
    );
    // The same facts in SPEC §7, and the control's real label.
    const spec7 = flat(specChapter(7));
    expect(spec7).toContain('Expand, collapse, filter and sync never change the arrangement');
    expect(spec7).toContain("so it resets the other device's arrangement too");
    expect(spec7).toContain('A pulled layout shows the next time the map loads');
    expect(
      code(read('src/app/screens/graph/MapTools.tsx'), 'src/app/screens/graph/MapTools.tsx'),
    ).toMatch(/label: 'Auto-arrange',[\s\S]*?run: send\(\{ type: 'arrange\/auto' \}\)/);
    // The code behind "resets": the gesture's move stage PUSHES its rows.
    const helpers = code(
      read('src/app/screens/graph/store/helpers.ts'),
      'src/app/screens/graph/store/helpers.ts',
    );
    const beginMove = helpers.slice(helpers.indexOf('export function beginMove('));
    const body = beginMove.slice(0, beginMove.indexOf('\n}\n'));
    expect(body).toMatch(/kind: 'persistLayout',[\s\S]*?push: true,/);
  });

  it('the retired confirm names survive only as "former" in the kit ConfirmButton (P5-T7)', () => {
    // Spelled in pieces, so this file is not a hit of its own scan.
    const retired = new RegExp(`\\b(?:${'Armed'}Button|${'ConfirmDelete'}Button)\\b`, 'g');
    const scanned = ['src', 'tests']
      .flatMap((dir) => filesUnder(dir))
      .filter((file) => /\.(?:tsx?|css|mjs)$/.test(file));
    expect(scanned.length).toBeGreaterThan(200);
    const hits = scanned.filter((file) => retired.test(read(file)));
    expect(hits).toEqual(['src/app/ui/kit/ConfirmButton.tsx']);
    const kit = prose(read('src/app/ui/kit/ConfirmButton.tsx'));
    const named = kit.match(retired) ?? [];
    expect(named).toHaveLength(2);
    for (const name of named) expect(kit).toContain(`former ${name}`);
    // The kit fuse comment names the constant the tests pin, not a deleted component.
    expect(read('src/app/ui/tokens.css')).toContain(
      'the first tap arms it for CONFIRM_ARM_MS (5000ms, the literal below',
    );
  });

  it("SPEC §8 Accessibility: the exception list is the script's ALLOWLIST, committed empty, and every row it may cite is listed", () => {
    const script = read('scripts/a11y.mjs');
    const allowlist = /\nconst ALLOWLIST = (\[[\s\S]*?\]);\n/.exec(code(script, 'a11y.mjs'))?.[1];
    expect(allowlist, 'scripts/a11y.mjs declares `const ALLOWLIST = [...]`').toBeDefined();
    const bullet = flat(specBullet('Accessibility'));
    if (allowlist === '[]') {
      expect(bullet).toContain('it is committed **empty**');
      expect(bullet).toContain('the committed exception list is EMPTY');
      // The old sentence claimed the list "holds the rows below".
      expect(bullet).not.toMatch(/It holds the rows below/);
    } else {
      expect(bullet).not.toContain('it is committed **empty**');
    }
    expect(bullet).toContain(
      'The exception list (`ALLOWLIST` in `scripts/a11y.mjs`) is a closed set',
    );
    // Each SPEC_ROWS rule is a row of the list, and the colour-contrast row
    // is the built-in exclusion, not an entry.
    const specRows = /\nconst SPEC_ROWS = \[([\s\S]*?)\n\];/.exec(script)?.[1] ?? '';
    const rules = [...specRows.matchAll(/ruleId: '([a-z-]+)'/g)].map((m) => m[1] ?? '');
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(bullet, rule).toContain(`\`${rule}\``);
    expect(script).toContain("const GRAPH_CONTRAST_EXCLUDE = ['.react-flow__renderer'];");
    expect(bullet).toContain('not an entry, built into every scan (`GRAPH_CONTRAST_EXCLUDE`)');
  });

  it('the release steps carry the same numbers in SPEC §14, the checklist and the guide', () => {
    const spec14 = specChapter(14);
    const runbook = bashBlock(spec14, spec14.indexOf('**Release runbook'));
    const specLabels = stepLabels(runbook);
    expect(specLabels).toEqual(['0', '1', '2', '2a', '2b', '2c', '3']);
    const listed = [...spec14.matchAll(/\n(\d)\. \*\*/g)].map((m) => m[1] ?? '');
    expect(listed).toEqual(['4', '5']);
    // A step with sub-steps is a heading; the leaves are what gets run.
    const leaves = [...specLabels, ...listed].filter(
      (label) => !specLabels.some((other) => other !== label && other.startsWith(label)),
    );
    expect(leaves).toEqual(['0', '1', '2a', '2b', '2c', '3', '4', '5']);

    const rollout = tableRows(section(CHECKLIST, '### Remote rollout (SPEC §14)'));
    expect(rollout.map(([step]) => /^(\d[a-c]?)\. /.exec(step ?? '')?.[1])).toEqual(leaves);

    // Each numbered command sits under the same number everywhere.
    const commands: Record<string, string> = {
      '2a': 'npx wrangler d1 time-travel info matmind',
      '2b': 'npx wrangler d1 migrations apply matmind --remote',
      '2c': "SELECT name FROM sqlite_master WHERE name='graph_layout';",
      '3': 'npm run deploy',
    };
    /** A step's text: its labelled line, plus the lines under it when the label is a heading comment. */
    const specLine = (label: string): string => {
      const lines = runbook.split('\n');
      const at = lines.findIndex((line) => line.includes(`# ${label}. `));
      if (at < 0) return '';
      const line = lines[at] ?? '';
      if (!line.startsWith('#')) return line;
      const end = lines.findIndex((l, i) => i > at && l.trim() === '');
      return lines.slice(at, end < 0 ? undefined : end).join('\n');
    };
    const deploy = GUIDE.indexOf('\n## Deploy\n');
    const guideBlock = bashBlock(GUIDE, deploy);
    const guideLabels = stepLabels(guideBlock);
    expect(guideLabels).toEqual(['2a', '2b', '3']);
    for (const [label, command] of Object.entries(commands)) {
      expect(specLine(label), `SPEC §14 step ${label}`).toContain(command);
      const row = rollout.find(([step]) => step?.startsWith(`${label}. `))?.[0] ?? '';
      expect(row, `checklist step ${label}`).toContain(command);
    }
    for (const label of guideLabels) {
      const line = guideBlock.split('\n').find((l) => l.includes(`# ${label}. `)) ?? '';
      expect(line, `guide step ${label}`).toContain(commands[label]);
    }
    expect(flat(GUIDE.slice(deploy))).toContain('Then (step 4) accept the "New version ready"');
  });

  it('the consolidated phone list: a tap-to-sheet row, consecutive numbers, a live cross-reference and no "everything else passed"', () => {
    const phone = section(CHECKLIST, '## Phone: pending owner, all phases');
    const intro = flat(phone.slice(0, phone.indexOf('\n|')));
    expect(intro).not.toMatch(/Everything else in this document passed/);
    expect(intro).toContain('This list is not everything that is open.');
    const rows = tableRows(phone);
    expect(rows.map(([n]) => Number(n))).toEqual(rows.map((_, i) => i + 1));
    const check = (n: number): string => rows[n - 1]?.[1] ?? '';
    const tap = rows.find(([, item]) => item?.startsWith('The tap-to-sheet feel'));
    expect(tap?.[1]).toContain('INP < 200 ms');
    // Every "row N" inside the list names the shared-map row it means.
    const refs = rows.flatMap(([, item]) => [...(item ?? '').matchAll(/\brow (\d+)\b/g)]);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(check(Number(ref[1]))).toMatch(/^The shared map between/);
    expect(rows.at(-1)?.[1]).toContain('SPEC §14 steps 2a–5');
    // The dormant layout row passed in a browser too (2026-10-09), and the a11y
    // gate walks the desktop and the forced-Light path: neither is an open gap.
    const phase5 = tableRows(section(CHECKLIST, '### Phase 5 device rows'));
    const dormant = phase5.find(([item]) =>
      item?.startsWith('A synced layout row whose position is absent'),
    );
    expect(dormant?.[1]).toBe('PASS (unit) · PASS (emulated)');
    expect(intro).not.toContain('the dormant layout row');
    expect(flat(specBullet('Accessibility'))).not.toContain('Not scanned:');
  });
});

describe('plan-audit docs (sync, round 2): the restored map and its collision nudge', () => {
  const STORE_TEST = read('tests/graph-store.test.ts');
  const HELPERS = read('src/app/screens/graph/store/helpers.ts');

  it('SPEC §4 / §7 name the overlapping-drag exception and the owner decision to keep the nudge, pinned by the reducer test', () => {
    const spec = flat(SPEC);
    expect(spec).toContain(
      "whenever both devices derived the skeleton from the same positions, **except where a hand drag overlaps another position's skeleton spot**",
    );
    expect(spec).not.toContain('Open owner decision: the collision nudge');
    expect(spec).toContain('**The collision nudge stays** (owner decision 2026-10-09)');
    expect(spec).toContain(
      "so the map matches the device that pushed the drags. The exception is a drag over another position's skeleton spot",
    );
    // The test the docs cite exists, and the nudge it pins is still in the code.
    expect(STORE_TEST).toContain(
      "it('SPEC §4 exception (the nudge stays, owner decision 2026-10-09)",
    );
    expect(code(HELPERS, 'helpers.ts')).toMatch(/fill \? slideClear\(/);
  });

  it('the checklist records the decision, and the phone list no longer waits on it', () => {
    const owner = flat(section(CHECKLIST, '### Owner decisions (Phase 5)'));
    expect(owner).toContain(
      '**The collision nudge after a bootstrap**: decided 2026-10-09, **keep it**.',
    );
    expect(owner).toContain('"SPEC §4 exception"');
    const rows = tableRows(section(CHECKLIST, '### Phase 5 device rows'));
    const rebootstrap = rows.find(([item]) => item?.startsWith('Settings, "Clear local data'));
    expect(rebootstrap?.[2]).toContain('No drag in that run overlapped a skeleton spot');
    const phone = flat(section(CHECKLIST, '## Phone: pending owner, all phases'));
    expect(phone).not.toContain('the collision nudge after a bootstrap');
  });
});

describe('plan-audit docs (technique, round 3): the self-test param after a grade', () => {
  const SCREEN = read('src/app/screens/technique/TechniqueScreen.tsx');
  const STEPS = read('src/app/screens/technique/StepsTab.tsx');

  it('SPEC §7 records the owner decision: a recorded grade drops the param in place', () => {
    const spec = flat(SPEC);
    expect(spec).not.toContain('leaving the Steps tab consumes it');
    expect(spec).not.toContain('Open owner decision: the self-test param outlives the grade');
    expect(spec).toContain('**A recorded grade drops the param** (owner decision 2026-10-09)');
    expect(spec).toContain(
      '- [x] Owner decision: `?test=1` after the grade — decided 2026-10-09: a recorded grade drops the param in place',
    );
    // What the doc describes is what the code does: the screen keys the detail on
    // the param it reads from the location and replaces the entry on a grade;
    // the tab only reports the grade (it never navigates).
    expect(code(SCREEN, 'TechniqueScreen.tsx')).toContain(
      'const selfTest = isSelfTestSearch(location.search);',
    );
    expect(code(SCREEN, 'TechniqueScreen.tsx')).toContain(
      'key={selfTest ? `${techniqueId}?test` : techniqueId}',
    );
    expect(code(SCREEN, 'TechniqueScreen.tsx')).toContain(
      'stripSelfTestParam(window, location.key);',
    );
    expect(code(STEPS, 'StepsTab.tsx')).toContain('onGraded?.();');
    expect(
      code(
        read('src/app/screens/technique/selfTestUrl.ts'),
        'src/app/screens/technique/selfTestUrl.ts',
      ),
    ).toContain('win.history.replaceState({ ...fields }');
    expect(code(STEPS, 'StepsTab.tsx')).not.toMatch(/useNavigate|navigate\(|history\.replaceState/);
    expect(read('tests/technique-selftest-url.test.tsx')).toContain(
      'expect(scrollCalls.slice(before)).toEqual([]);',
    );
  });

  it('the checklist records the decision, and the phone list no longer waits on it', () => {
    const owner = flat(section(CHECKLIST, '### Owner decisions (Phase 5)'));
    expect(owner).toContain(
      '**The self-test param after a grade** (Phase 3, SPEC §7 Technique detail): decided 2026-10-09, **drop it**.',
    );
    const phone = flat(section(CHECKLIST, '## Phone: pending owner, all phases'));
    expect(phone).not.toContain('the self-test param after a grade');
  });
});
