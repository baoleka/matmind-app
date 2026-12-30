/**
 * Concept overlay multi-select (P2-T8; phase2 spec §3.13 / §7.2
 * "graph-filters", owner decision O2): the FilterSheet's concept chips are
 * `aria-pressed` toggles that add or remove ONE id and never clear the
 * others, selected chips lead their layer group (grouping, fundamentals-first
 * order and counts unchanged), "Clear concepts" shows at ≥ 1 and empties the
 * selection, and every chip keeps a ≥ 44 px hit area. The selection reaches
 * the canvas through the ONE dim channel: two concepts dim the complement of
 * their UNION at the one ladder's levels (`DIM.node` 0.15 / `DIM.edge` 0.10,
 * no 0.35 floor anywhere — plan §3.1).
 *
 * Markup via `renderToStaticMarkup`; handlers by walking the hook-free
 * `FilterSheetBody` element tree and calling the props React would call (the
 * pattern of tests/graph-surfaces.test.tsx). The URL half lives in
 * tests/graph-url.test.ts, the reducer half in tests/graph-store.test.ts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { categoryLabel } from '../src/app/ui/category';
import { Button } from '../src/app/ui/kit/Button';
import { SectionLabel } from '../src/app/ui/kit/SectionLabel';
import {
  FilterSheet,
  FilterSheetBody,
  conceptGroups,
  toggleConceptId,
  type FilterSheetBodyProps,
} from '../src/app/screens/graph/FilterSheet';
import type { ConceptEntry } from '../src/app/screens/graph/graphData';
import { INITIAL, type GraphUi } from '../src/app/screens/graph/graphStore';
import { DIM } from '../src/app/screens/graph/learn/dim';
import { stripOf } from '../src/app/screens/graph/layout/strip';
import { stripLinksOf } from '../src/app/screens/graph/lines/links';
import { buildModel } from '../src/app/screens/graph/useGraphModel';
import { T0, seedView } from './helpers/graphHarness';
import { firstLayout } from './helpers/mapFixture';
import { entryKind, listDir } from './helpers/walk';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const view = seedView();
const SOLID = 'solid_frames'; // {knee_shield_recovery, technical_stand_up}
const ECON = 'economy_of_motion'; // {ankle_pick}
const USED = view.concepts.filter((c) => c.nodes.length > 0);

// ─── element-tree walking (no DOM in this suite) ─────────────────────────────

function* walk(node: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(node)) {
    for (const child of node) yield* walk(child as ReactNode);
    return;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return;
  yield node;
  yield* walk(node.props.children as ReactNode);
}

function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map((n: unknown) => textOf(n)).join('');
  if (isValidElement<{ children?: unknown }>(node)) return textOf(node.props.children);
  return '';
}

function body(patch: Partial<FilterSheetBodyProps> = {}) {
  const onConcept = vi.fn<(ids: readonly string[]) => void>();
  const onType = vi.fn<(type: string | null) => void>();
  const onClear = vi.fn<() => void>();
  const props: FilterSheetBodyProps = {
    concepts: view.concepts,
    conceptIds: [],
    onConcept,
    type: null,
    onType,
    onClear,
    order: patch.conceptIds ?? [],
    ...patch,
  };
  const tree = FilterSheetBody(props);
  const elements = [...walk(tree)];
  /** Concept chip buttons, in render order, keyed by concept id. */
  const chips = elements.filter(
    (e) =>
      e.type === 'button' &&
      typeof e.key === 'string' &&
      USED.some((c) => c.id === e.key) &&
      e.props['aria-pressed'] !== undefined,
  );
  const chip = (id: string) => {
    const found = chips.find((e) => e.key === id);
    if (found === undefined) throw new Error(`no chip ${id}`);
    return found;
  };
  const press = (e: ReactElement<Record<string, unknown>>): void => {
    const onClick = e.props.onClick;
    if (typeof onClick !== 'function') throw new Error('not clickable');
    (onClick as () => void)();
  };
  const buttons = elements.filter((e) => e.type === Button);
  const button = (label: RegExp) => buttons.find((e) => label.test(textOf(e.props.children)));
  return { props, tree, elements, chips, chip, press, button, onConcept, onType, onClear };
}

// ─── pure helpers ────────────────────────────────────────────────────────────

describe('toggleConceptId', () => {
  it('adds or removes ONE id, keeps every other, returns the normalised set', () => {
    expect(toggleConceptId([], 'b')).toEqual(['b']);
    expect(toggleConceptId(['b'], 'a')).toEqual(['a', 'b']);
    expect(toggleConceptId(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggleConceptId(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
    expect(toggleConceptId(['b'], 'b')).toEqual([]);
  });
});

describe('conceptGroups: selected first, nothing else moves', () => {
  // The seed tags no universal concept: two synthetic ones make the pinned
  // group observable (registry order u_first, u_second).
  const universal = (id: string, nodes: string[]): ConceptEntry => ({
    id,
    name: id,
    layer: 1,
    universal: true,
    description: '',
    nodes,
  });
  const registry = [
    ...view.concepts,
    universal('u_first', ['ankle_pick']),
    universal('u_second', ['dogfight']),
  ];
  const plain = conceptGroups(registry);
  const selected = conceptGroups(registry, [SOLID, ECON, 'u_second']);

  it('keeps the groups, their order (universals pinned first) and their members', () => {
    expect(plain[0]?.key).toBe('universal');
    expect(plain[0]?.items.map((c) => c.id)).toEqual(['u_first', 'u_second']);
    expect(selected[0]?.items.map((c) => c.id)).toEqual(['u_second', 'u_first']);
    expect(selected.map((g) => g.key)).toEqual(plain.map((g) => g.key));
    expect(selected.map((g) => g.title)).toEqual(plain.map((g) => g.title));
    selected.forEach((g, i) => {
      expect([...g.items].map((c) => c.id).sort()).toEqual(
        [...(plain[i]?.items ?? [])].map((c) => c.id).sort(),
      );
    });
    // One chip per USED concept, over all groups.
    expect(plain.flatMap((g) => g.items).length).toBe(USED.length + 2);
    expect(USED.length).toBeGreaterThan(40);
  });

  it('puts the selected concepts first inside THEIR group, the rest in the old order', () => {
    for (const [i, g] of selected.entries()) {
      const before = (plain[i]?.items ?? []).map((c) => c.id);
      const ids = g.items.map((c) => c.id);
      const lead: string[] = before.filter(
        (id) => id === SOLID || id === ECON || id === 'u_second',
      );
      expect(ids).toEqual([...lead, ...before.filter((id) => !lead.includes(id))]);
    }
    // Non-vacuous: both selections sit in some group, and not already first there.
    const homes = selected.filter((g) => g.items.some((c) => c.id === SOLID || c.id === ECON));
    expect(homes.length).toBeGreaterThan(0);
    const moved = plain.some((g) => {
      const ids = g.items.map((c) => c.id);
      return (ids.includes(SOLID) && ids[0] !== SOLID) || (ids.includes(ECON) && ids[0] !== ECON);
    });
    expect(moved).toBe(true);
  });
});

// ─── markup ──────────────────────────────────────────────────────────────────

describe('FilterSheet markup', () => {
  it('renders one aria-pressed chip per used concept, all unpressed, and no "Clear concepts"', () => {
    const b = body();
    expect(b.chips.map((c) => c.key).sort()).toEqual(USED.map((c) => c.id).sort());
    for (const c of b.chips) expect(c.props['aria-pressed']).toBe(false);
    expect(b.button(/^Clear concepts/)).toBeUndefined();
    const html = renderToStaticMarkup(b.tree);
    expect(html).not.toContain('Clear concepts');
    // Counts unchanged: every chip still carries its tagged-technique count.
    for (const concept of USED) {
      expect(textOf(b.chip(concept.id).props.children)).toBe(
        `${concept.name}${concept.nodes.length}`,
      );
    }
  });

  it('presses every selected chip (and only those) and offers "Clear concepts (n)"', () => {
    const b = body({ conceptIds: [ECON, SOLID] });
    const pressed = b.chips.filter((c) => c.props['aria-pressed'] === true).map((c) => c.key);
    expect(pressed.sort()).toEqual([ECON, SOLID]);
    expect(b.chip(SOLID).props.className).toBe('g-filter-chip is-active');
    expect(b.chip('kuzushi').props.className).toBe('g-filter-chip');
    const clear = b.button(/^Clear concepts/);
    expect(clear).toBeDefined();
    expect(textOf(clear?.props.children)).toBe('Clear concepts (2)');
    expect(clear?.props.variant).toBe('secondary'); // never a filled button
    const html = renderToStaticMarkup(b.tree);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Clear concepts (2)');
    // Under the chips: nothing it inserts can push a chip from under the finger.
    expect(html.indexOf('Clear concepts')).toBeGreaterThan(html.lastIndexOf('g-filter-chip'));
  });

  it('a type chip wears its bullet before its word; selected = the inverted neutral', () => {
    // plan §3.1: selected = ink (graph.css `.g-filter-chip.is-active`), never
    // the accent, and the hue stays on the bullet: no inline tint to fight it.
    const typeChips = (b: ReturnType<typeof body>) =>
      [...walk(b.tree)].filter(
        (e) =>
          e.type === 'button' &&
          typeof e.key === 'string' &&
          !USED.some((c) => c.id === e.key) &&
          e.props['aria-pressed'] !== undefined,
      );
    const idle = typeChips(body());
    expect(idle.length).toBeGreaterThan(1);
    for (const chip of idle) {
      const name = String(chip.key);
      expect(chip.props.style, name).toBeUndefined();
      const html = renderToStaticMarkup(chip as ReactElement);
      expect(html, name).toMatch(
        new RegExp(
          `<span class="k-catav k-catav--20" data-tone="[a-z]+" aria-hidden="true">.*</span>${categoryLabel(name)}</button>$`,
        ),
      );
    }
    const on = typeChips(body({ type: 'sweep' }));
    const sweep = on.find((c) => c.key === 'sweep');
    expect(sweep?.props.className).toBe('g-filter-chip is-active');
    expect(on.filter((c) => c.props['aria-pressed'] === true)).toEqual([sweep]);
    // A position kind's sign is drawn in ink: on the ink fill it takes the fill's ink.
    const css = readFileSync(
      new URL('../src/app/screens/graph/graph.css', import.meta.url),
      'utf8',
    );
    expect(css).toMatch(
      /\.g-filter-chip\.is-active \.k-catav\[data-tone='position'\] \{\n {2}color: var\(--on-ink\);/,
    );
  });

  it('every group stands the same distance from the one above, the types like the layers', () => {
    // The types' label and chips sat loose in the sheet: its own gap went in
    // between them and doubled the space before the first layer.
    const groups = Children.toArray(
      (body().tree as ReactElement<{ children: ReactNode }>).props.children,
    )
      .filter((el): el is ReactElement<{ children: ReactNode }> => isValidElement(el))
      .filter((el) => el.type === 'div');
    expect(groups.length).toBeGreaterThan(2);
    for (const group of groups) {
      const [label, chips] = Children.toArray(group.props.children) as ReactElement<{
        className?: string;
        role?: string;
      }>[];
      expect(label?.type).toBe(SectionLabel);
      expect(chips?.props.className).toBe('g-filter-chips');
      expect(chips?.props.role).toBe('group');
    }
    // The first one is right under the title.
    const css = readFileSync(join(ROOT, 'src/app/screens/graph/graph.css'), 'utf8');
    expect(css).toMatch(/\.g-filter > :first-child > \.k-section-label \{\s*margin-top: 0;/);
  });

  it('names the fundamentals as the Why tab does, and each layer by its name alone', () => {
    const titles = conceptGroups([
      ...view.concepts,
      {
        id: 'u',
        name: 'u',
        layer: 1,
        universal: true,
        description: '',
        nodes: ['ankle_pick'],
      },
    ]).map((g) => g.title);
    expect(titles[0]).toBe('Fundamentals');
    for (const title of titles) expect(title).not.toMatch(/^L\d/);
  });

  it('orders by `order` (the selection the sheet opened with), not the live selection', () => {
    // ECON was pressed while the sheet was open: pressed, but it has not jumped.
    const opened = body({ conceptIds: [ECON, SOLID], order: [SOLID] });
    const plain = body({ conceptIds: [], order: [] });
    const rank = (b: ReturnType<typeof body>, id: string) => b.chips.findIndex((c) => c.key === id);
    expect(opened.chip(ECON).props['aria-pressed']).toBe(true);
    expect(rank(opened, ECON)).toBe(rank(plain, ECON));
    expect(rank(opened, SOLID)).toBeLessThanOrEqual(rank(plain, SOLID));
  });

  it('the full sheet renders the same body in the kit Sheet, titled "Filters"', () => {
    const html = renderToStaticMarkup(
      <FilterSheet
        open
        onClose={() => {}}
        concepts={view.concepts}
        conceptIds={[SOLID]}
        onConcept={() => {}}
        type={null}
        onType={() => {}}
        onClear={() => {}}
      />,
    );
    expect(html).toContain('Filters');
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1);
    expect(html).toContain('Clear concepts (1)');
  });
});

// ─── handlers ────────────────────────────────────────────────────────────────

describe('FilterSheet toggles', () => {
  it('a chip ADDS its id and never clears the others', () => {
    const b = body({ conceptIds: [SOLID] });
    b.press(b.chip(ECON));
    expect(b.onConcept).toHaveBeenCalledTimes(1);
    expect(b.onConcept).toHaveBeenCalledWith([ECON, SOLID]);
    expect(b.onType).not.toHaveBeenCalled();
  });

  it('a pressed chip REMOVES only its own id', () => {
    const b = body({ conceptIds: [ECON, 'kuzushi', SOLID] });
    b.press(b.chip('kuzushi'));
    expect(b.onConcept).toHaveBeenCalledWith([ECON, SOLID]);
  });

  it('"Clear concepts" empties the selection and leaves the type alone', () => {
    const b = body({ conceptIds: [ECON, SOLID], type: 'sweep' });
    const clear = b.button(/^Clear concepts/);
    if (clear === undefined) throw new Error('Clear concepts expected');
    b.press(clear);
    expect(b.onConcept).toHaveBeenCalledWith([]);
    expect(b.onType).not.toHaveBeenCalled();
  });

  it('"Clear filters" clears both in one step, and is disabled with nothing to clear', () => {
    const b = body({ conceptIds: [SOLID], type: 'sweep' });
    const all = b.button(/^Clear filters$/);
    if (all === undefined) throw new Error('Clear filters expected');
    expect(all.props.disabled).toBe(false);
    b.press(all);
    // One action (round 17): two widened the filter to the type alone in between.
    expect(b.onClear).toHaveBeenCalledTimes(1);
    expect(b.onConcept).not.toHaveBeenCalled();
    expect(b.onType).not.toHaveBeenCalled();
    expect(body().button(/^Clear filters$/)?.props.disabled).toBe(true);
  });

  it('type chips stay single-select and do not touch the concepts', () => {
    const b = body({ conceptIds: [SOLID] });
    const sweep = b.elements.find((e) => e.type === 'button' && e.key === 'sweep');
    if (sweep === undefined) throw new Error('sweep type chip expected');
    b.press(sweep);
    expect(b.onType).toHaveBeenCalledWith('sweep');
    expect(b.onConcept).not.toHaveBeenCalled();
  });
});

// ─── touch targets ───────────────────────────────────────────────────────────

describe('touch targets', () => {
  const css = readFileSync(join(ROOT, 'src/app/screens/graph/graph.css'), 'utf8');
  const tokens = readFileSync(join(ROOT, 'src/app/ui/tokens.css'), 'utf8');
  const rule = (source: string, selector: string): string => {
    const at = source.indexOf(`${selector} {`);
    if (at === -1) throw new Error(`${selector} missing`);
    return source.slice(at, source.indexOf('}', at));
  };
  const px = (block: string, prop: string): number => {
    const m = new RegExp(`${prop}:\\s*(-?\\d+)px`).exec(block);
    if (m === null) throw new Error(`${prop} missing`);
    return Number(m[1]);
  };

  it('every chip is a ≥ 44 px hit area (40 px pill + the 2 px hit pad, plan §3.2)', () => {
    const height = px(rule(css, '.g-filter-chip'), 'min-height');
    const pad = /inset:\s*(-?\d+)px 0/.exec(rule(css, '.g-filter-chip::before'));
    expect(pad).not.toBeNull();
    expect(height + 2 * -Number(pad?.[1])).toBeGreaterThanOrEqual(44);
  });

  it('"Clear concepts" is a kit Button (min-height var(--touch) = 48 px)', () => {
    expect(rule(tokens, '.k-btn')).toMatch(/min-height:\s*var\(--touch\)/);
    expect(px(tokens.slice(tokens.indexOf(':root')), '--touch')).toBeGreaterThanOrEqual(44);
    const html = renderToStaticMarkup(body({ conceptIds: [SOLID] }).tree);
    expect(html).toMatch(
      /<button[^>]*class="k-btn k-btn--secondary k-btn--full"[^>]*>Clear concepts/,
    );
  });
});

// ─── the one dim channel: the union's complement, one ladder ────────────────

describe('two concepts on the canvas (buildModel)', () => {
  const layout = firstLayout(view);
  const all = new Set(view.positionIds);
  const state = (conceptIds: readonly string[]): GraphUi => ({
    ...INITIAL,
    ready: true,
    layoutStatus: 'ready',
    layout,
    expanded: all,
    mounted: all,
    filters: { ...INITIAL.filters, conceptIds },
  });
  const model = buildModel(view, state([ECON, SOLID]), T0);
  const union = new Set(['ankle_pick', 'knee_shield_recovery', 'technical_stand_up']);

  it('lights the UNION (the intersection is empty) and dims every other technique to DIM.node', () => {
    let dimmedTechniques = 0;
    for (const node of model.nodes) {
      if (node.type !== 'technique') continue;
      if (union.has(node.id)) {
        expect(node.data).toMatchObject({ dimmed: false, dim: null });
      } else {
        expect(node.data).toMatchObject({ dimmed: true, dim: DIM.node });
        dimmedTechniques++;
      }
    }
    expect(dimmedTechniques).toBeGreaterThan(30);
    expect(model.nodes.filter((n) => n.type === 'technique' && union.has(n.id)).length).toBe(3);
  });

  it('keeps a position lit while it holds a union match; the others dim to DIM.node', () => {
    for (const node of model.nodes) {
      if (node.type !== 'position') continue;
      const holds = (view.nodes.get(node.id)?.children ?? []).some((c) => union.has(c));
      expect(node.data.dim).toBe(holds ? null : DIM.node);
    }
  });

  it('a line keeps its colour while one of its techniques is lit, else DIM.edge (no level between)', () => {
    expect(DIM.node).toBe(0.15);
    expect(DIM.edge).toBe(0.1);
    const lit = (techniques: readonly string[]): number =>
      techniques.some((id) => union.has(id)) ? 1 : DIM.edge;
    let dimmed = 0;
    // Where they lead: every position is open, so every line leaves a strip.
    const links = view.positionIds.flatMap((id) => stripLinksOf(view, id));
    expect(model.lines).toHaveLength(links.length);
    for (const line of model.lines) {
      const link = links.find((l) => l.id === line.id);
      expect(line.level, line.id).toBe(lit(link?.techniques ?? []));
      if (line.level === DIM.edge) dimmed++;
    }
    // Inside the strips: the tracks the stops are on.
    for (const { id, levels } of model.strips) {
      expect(levels, id).toEqual(stripOf(view, id).tracks.map((track) => lit(track.stops)));
      dimmed += levels.filter((level) => level === DIM.edge).length;
    }
    expect(dimmed).toBeGreaterThan(30);
    const levels = new Set(model.nodes.map((n) => n.data.dim));
    expect([...levels].every((l) => l === null || l === DIM.node)).toBe(true);
  });

  it('a second concept only widens what stays lit', () => {
    const one = buildModel(view, state([SOLID]), T0);
    const lit = (m: typeof model) =>
      new Set(m.nodes.filter((n) => n.data.dim === null).map((n) => n.id));
    const litOne = lit(one);
    const litTwo = lit(model);
    for (const id of litOne) expect(litTwo.has(id)).toBe(true);
    expect(litTwo.has('ankle_pick')).toBe(true);
    expect(litOne.has('ankle_pick')).toBe(false);
  });

  const ringed = (m: typeof model): Set<string> =>
    new Set(m.nodes.filter((n) => n.type === 'technique' && n.data.concept).map((n) => n.id));

  it('rings exactly the tagged union, only while a concept filter is on (plan §4.6, REQ-concept-2)', () => {
    expect(ringed(model)).toEqual(union);
    expect(ringed(buildModel(view, state([SOLID]), T0))).toEqual(
      new Set(['knee_shield_recovery', 'technical_stand_up']),
    );
    expect(ringed(buildModel(view, state([]), T0)).size).toBe(0);
    // Positions never wear it (concepts tag techniques; positions never fade).
    for (const node of model.nodes) {
      if (node.type === 'position') expect(node.data).not.toHaveProperty('concept');
    }
    // The ring rides ON TOP of the dim ladder: every ringed disc is lit.
    for (const node of model.nodes) {
      if (node.type === 'technique' && node.data.concept) expect(node.data.dim).toBeNull();
    }
  });

  it('a tagged technique the rest of the filter dims (search ∩ type) gets no ring', () => {
    const found = new Set(['ankle_pick', 'ankle_lock']);
    const searched = buildModel(view, { ...state([ECON, SOLID]), found }, T0);
    expect(ringed(searched)).toEqual(new Set(['ankle_pick']));
    const sweeps = buildModel(
      view,
      { ...state([]), filters: { ...INITIAL.filters, conceptIds: [ECON, SOLID], type: 'sweep' } },
      T0,
    );
    // knee_shield_recovery is a transition: tagged, but the type filter dims it.
    expect(ringed(sweeps)).toEqual(new Set(['ankle_pick', 'technical_stand_up']));
  });

  it('a mode dim (focus elsewhere) keeps the ring; the stylesheet fades it with --dim', () => {
    const focused = buildModel(
      view,
      { ...state([ECON, SOLID]), focus: { id: 'half_guard_bottom', degree: 1 } },
      T0,
    );
    const dimmedRings = focused.nodes.filter(
      (n) => n.type === 'technique' && n.data.concept && n.data.dim !== null,
    );
    expect(ringed(focused)).toEqual(union);
    expect(dimmedRings.length).toBeGreaterThan(0);
  });
});

// ─── no single-id field left (acceptance grep) ───────────────────────────────

describe('source guard', () => {
  function files(dir: string): string[] {
    return listDir(dir).flatMap((name) => {
      const path = join(dir, name);
      const kind = entryKind(path);
      if (kind === null) return [];
      if (kind === 'dir') return files(path);
      return /\.(ts|tsx)$/.test(name) ? [path] : [];
    });
  }

  it('no `conceptId` field or property remains under src/app/screens/graph', () => {
    const offenders: string[] = [];
    for (const path of files(join(ROOT, 'src/app/screens/graph'))) {
      const text = readFileSync(path, 'utf8');
      text.split('\n').forEach((line, i) => {
        if (/\bconceptId\b/.test(line)) offenders.push(`${path}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('the screen wires the whole selection: conceptIds in, filters/concept { ids } out', () => {
    const screen = readFileSync(join(ROOT, 'src/app/screens/graph/GraphScreen.tsx'), 'utf8');
    expect(screen).toContain('conceptIds={ui.filters.conceptIds}');
    expect(screen).toContain("onConcept={(ids) => dispatch({ type: 'filters/concept', ids })}");
    expect(screen).toContain("dispatch({ type: 'filters/concept', ids: [target.id] })");
    expect(screen).toContain('ui.filters.conceptIds.length + (ui.filters.type === null ? 0 : 1)');
  });
});
