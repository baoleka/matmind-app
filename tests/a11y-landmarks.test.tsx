/**
 * Every screen has a page heading and one `<main>` landmark (plan §3.3, the
 * Phase 5 a11y pass; SPEC §8 Accessibility). axe's `page-has-heading-one` and
 * `landmark-one-main` pass any page it judges to be showing a modal (a fixed
 * element over ≥ 75 % of the viewport), which the graph's stage and the
 * Rehearse session are, so `npm run a11y` counts the rendered h1s and mains
 * itself; this file pins the markup that makes that count come out right on
 * the screens that have no visible title:
 *
 * - `/graph` in every state (loading, empty, the map): `GraphMain`, a `<main>`
 *   whose first child is a visually hidden h1;
 * - the pre-auth gate (lock screen, token form, bootstrap): a `<main>`;
 * - the technique page before its detail loads or when it is not found: a
 *   visually hidden h1 (the loaded detail brings the technique's own h1);
 * - the technique detail's header is a `<div>`: a `<header>` outside `<main>`
 *   (the graph sheet on a host without one) is a banner landmark.
 *
 * The Rehearse session's h1 is pinned in tests/f9-rehearse-screen.test.tsx.
 * Node environment: renderToStaticMarkup plus source reads.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { Onboarding } from '../src/app/App';
import { GRAPH_HEADING, GraphMain } from '../src/app/screens/graph/GraphScreen';
import TechniqueScreen, { TECHNIQUE_HEADING } from '../src/app/screens/technique/TechniqueScreen';
import { code } from './helpers/staticImports';
import { walkFiles } from './helpers/walk';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
const count = (text: string, needle: string): number => text.split(needle).length - 1;

const HIDDEN_H1 = '<h1 class="k-visually-hidden">';

describe('/graph: one <main> with a visually hidden h1, in every state', () => {
  it('GraphMain renders <main> with the hidden h1 as its first child, then the screen', () => {
    const html = renderToStaticMarkup(
      <GraphMain className="g-screen">
        <p>map</p>
      </GraphMain>,
    );
    expect(GRAPH_HEADING).toBe('Graph'); // the tab bar's label for the screen
    expect(html).toBe(`<main class="g-screen">${HIDDEN_H1}Graph</h1><p>map</p></main>`);
  });

  it('the loading gate, the empty state and the map all render through GraphMain', () => {
    const src = code(
      read('src/app/screens/graph/GraphScreen.tsx'),
      'src/app/screens/graph/GraphScreen.tsx',
    );
    expect(count(src, '<GraphMain className=')).toBe(3);
    expect(src).toContain('<GraphMain className="g-screen g-screen--gate">\n        <Spinner />');
    expect(src).toContain(
      "<GraphMain className={ui.isDesktop ? 'g-screen g-screen--panel' : 'g-screen'}>",
    );
    // No root left as a plain div, and no second <main> anywhere in the screen.
    expect(src).not.toMatch(/<div className=["{][^>]*g-screen/);
    expect(count(src, '<main')).toBe(1);
  });

  it('under that h1 every graph surface titles itself with an h2 (heading-order)', () => {
    const dir = join(ROOT, 'src/app/screens/graph');
    const files = walkFiles(dir).filter((f) => f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      expect(
        code(read(`src/app/screens/graph/${file}`), `src/app/screens/graph/${file}`),
        file,
      ).not.toMatch(/<h[3-6]\b/);
    }
    // The lists beside the map (a sheet's title is the kit's h2) and the cards over it.
    const panel = 'src/app/screens/graph/QuickNav.tsx';
    expect(code(read(panel), panel)).toContain('<h2 className="k-sheet__heading">Lists</h2>');
    for (const card of [
      'overlays/MapDock.tsx',
      'overlays/PositionCard.tsx',
      'learn/QuizCard.tsx',
    ]) {
      const rel = `src/app/screens/graph/${card}`;
      expect(code(read(rel), rel), card).toContain('<h2 className="g-card__name');
    }
  });

  it('the kit utility is clipped, never display: none (it must stay in the accessibility tree)', () => {
    const css = read('src/app/ui/tokens.css');
    const rule = /\n\.k-visually-hidden \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('position: absolute;');
    expect(rule).toContain('clip-path: inset(50%);');
    expect(rule).not.toMatch(/display:\s*none|visibility:\s*hidden/);
  });
});

describe('the pre-auth gate is a <main> landmark', () => {
  it('the lock screen renders <main class="k-onboarding"> around its h1 and form', () => {
    // Rendered as text, React asks for the logo ahead of the page.
    const html = renderToStaticMarkup(<Onboarding onDone={() => undefined} />).replace(
      /^<link rel="preload" as="image" href="\/icon\.svg"\/>/,
      '',
    );
    expect(html.startsWith('<main class="k-onboarding">')).toBe(true);
    expect(html.endsWith('</main>')).toBe(true);
    expect(html).toContain('<h1 class="k-onboarding__title">MatMind</h1>');
    expect(html).toContain('<form class="k-onboarding__form"');
  });

  it('every phase of the gate (bootstrap, retry, create / reset, login) roots in <main>', () => {
    const src = code(read('src/app/App.tsx'), 'src/app/App.tsx');
    expect(count(src, '<main className="k-onboarding">')).toBe(4);
    expect(src).not.toContain('<div className="k-onboarding">');
  });
});

describe('/technique: an h1 before the detail loads and when it is not found', () => {
  it('loading: <main> with the crumb, then the hidden h1 (the only one) and the spinner', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/technique/dogfight']}>
        <Routes>
          <Route path="/technique/*" element={<TechniqueScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(html.startsWith('<main class="k-screen">')).toBe(true);
    expect(TECHNIQUE_HEADING).toBe('Technique');
    expect(html).toContain(`${HIDDEN_H1}Technique</h1>`);
    expect(count(html, '<h1')).toBe(1);
    expect(html.indexOf(HIDDEN_H1)).toBeLessThan(html.indexOf('k-spinner'));
  });

  it('the hidden h1 covers both the loading and the not-found branch, never the loaded one', () => {
    const src = code(
      read('src/app/screens/technique/TechniqueScreen.tsx'),
      'src/app/screens/technique/TechniqueScreen.tsx',
    );
    expect(src).toMatch(
      /\{\(detail === undefined \|\| detail === null\) && \(\s*<h1 className="k-visually-hidden">\{TECHNIQUE_HEADING\}<\/h1>\s*\)\}/,
    );
  });

  it('the detail header is a div: no <header> (a banner outside <main>) in the detail', () => {
    const detail = code(
      read('src/app/screens/technique/TechniqueDetail.tsx'),
      'src/app/screens/technique/TechniqueDetail.tsx',
    );
    const head = code(read('src/app/ui/kit/SheetHeader.tsx'), 'src/app/ui/kit/SheetHeader.tsx');
    expect(detail).toContain('<SheetHeader');
    expect(head).toContain("<div className={['k-sheethead'");
    for (const src of [detail, head]) expect(src).not.toMatch(/<header\b/);
  });
});
