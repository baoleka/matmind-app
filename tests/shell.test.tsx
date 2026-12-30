/**
 * The Phase 4 shell (phase4 spec §4.1 VT-1..VT-10, §4.2 SR-1..SR-6, §7
 * shell row): the page crossfade wiring in routes.tsx and App.tsx, scroll
 * restoration's place in the tree, main.tsx's early init, index.html's
 * viewport and pre-paint text size, the tab bar (no chord keyshortcuts, the
 * lazy pill, the memoised badge), TechniqueScreen's smart back, the shortcuts
 * sheet, and the SR-6 history-state rule over every writer under src/app.
 *
 * Node environment: sources are read as text and components rendered with
 * renderToStaticMarkup — nothing touches `window` at module scope.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, sep } from 'node:path';
import { act, Suspense } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { RoutedScreens } from '../src/app/App';
import { AppRoutes, page } from '../src/app/routes';
import { TabBar, ReviewDueBadge } from '../src/app/ui/layout/TabBar';
import { ShortcutKeys, ShortcutsSheet, shortcutGroups } from '../src/app/ui/layout/ShortcutsSheet';
import { NAV_TARGETS, SHORTCUTS } from '../src/app/ui/layout/shortcuts';
import { PAGE_ENTER, PAGE_EXIT } from '../src/app/ui/layout/transitions';
import { FakeElement, installFakeDom } from './helpers/fakeDom';
import { code } from './helpers/staticImports';
import { entryKind, listDir } from './helpers/walk';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
const ROUTES = read('src/app/routes.tsx');
const APP = read('src/app/App.tsx');
const MAIN = read('src/app/main.tsx');
const INDEX_HTML = read('index.html');
const TABBAR = read('src/app/ui/layout/TabBar.tsx');
const TABPILL = read('src/app/ui/layout/TabPill.tsx');
const TECHNIQUE_SCREEN = read('src/app/screens/technique/TechniqueScreen.tsx');

const LEGACY_ALIAS =
  /var\(--(?:text|muted|faint|surface-2|surface-3|success|warn|accent-soft|success-soft|warn-soft|danger-soft|gold|srs-(?:mastered|reviewing|learning|due|new)|type-[a-z-]+|space-[0-9]+|radius-(?:sm|md|lg|full)|fs-(?:xs|sm|md|lg|xl)|dur-med|spring|shadow-[123]|fab-glow|touch-target|tabbar-height)\)/g;

describe('routes.tsx: every route element in its page crossfade (VT-1, VT-2)', () => {
  const src = code(ROUTES, 'routes.tsx');

  it('the transition classes are page-in / page-out; none for a page swapped under a sheet', () => {
    expect(PAGE_ENTER).toEqual({ default: 'page-in', 'under-sheet': 'none' });
    expect(PAGE_EXIT).toEqual({ default: 'page-out', 'under-sheet': 'none' });
  });

  it('a page swapped under a sheet: nothing is captured, so nothing is painted over the sheet', () => {
    // The type the search's results navigate with (transitions.ts).
    const transitions = code(read('src/app/ui/layout/transitions.ts'), 'transitions.ts');
    expect(transitions).toMatch(
      /export function navigateUnderSheet\([^)]*\): void \{\s*startTransition\(\(\) => \{\s*addTransitionType\(UNDER_SHEET\);\s*void navigate\(to\);/,
    );
    expect(transitions).toContain("const UNDER_SHEET = 'under-sheet';");
    // The root's picture and the tab bar's, the two a class cannot turn off.
    expect(read('src/app/ui/layout/tabbar.css')).toMatch(
      /:root:active-view-transition-type\(under-sheet\),\s*:root:active-view-transition-type\(under-sheet\) \.k-tabbar \{\s*view-transition-name: none;\s*\}/,
    );
  });

  it('page() returns the ViewTransition as the outermost node, default="none", keyed per screen', () => {
    const helper = /const page = \(el: ReactElement\) => \(([\s\S]*?)\);/.exec(src)?.[1] ?? '';
    expect(helper.trim()).toMatch(/^<ViewTransition\b/);
    expect(helper.trim()).toMatch(/<\/ViewTransition>$/);
    expect(helper).toContain('default="none"');
    expect(helper).toContain('enter={PAGE_ENTER}');
    expect(helper).toContain('exit={PAGE_EXIT}');
    // Routes render every match at one place: unkeyed, a tab change would only update it.
    expect(helper).toContain('key={pageKey(el)}');
    expect(helper).not.toMatch(/\bname=/);
    // Its ONLY child is the stable host; the screen renders inside it.
    expect(helper.trim()).toMatch(
      /^<ViewTransition\b[^>]*>\s*<div className="k-page">\{el\}<\/div>\s*<\/ViewTransition>$/,
    );
  });

  it('the tabs’ code is loaded ahead by the very loaders their routes use', () => {
    const ahead = /const TABS_AHEAD = \[([^\]]*)\];/.exec(src)?.[1]?.split(/,\s*/) ?? [];
    expect(ahead).toEqual(['review', 'library', 'capture']);
    for (const load of ahead) {
      expect(src).toMatch(new RegExp(`const ${load} = \\(\\) => import\\('\\./screens/${load}/`));
      expect(src).toContain(`lazy(${load});`);
    }
    expect(src).toContain('useEffect(() => loadAhead(TABS_AHEAD), []);');
  });

  it('page() emits exactly one host around the screen, and the host has no layout of its own', () => {
    expect(renderToStaticMarkup(page(<p>x</p>))).toBe('<div class="k-page"><p>x</p></div>');
    // A catch-all redirect renders nothing inside the host.
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/nowhere-at-all']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(html).toBe('<div class="k-page"></div>');
    // `display: contents` would give the host no box, so the transition could
    // not capture it. No stylesheet may set a display on it at all, because
    // the screens rely on block flow for `margin: 0 auto` and their heights.
    for (const file of walk(join(ROOT, 'src')).filter((f) => f.endsWith('.css'))) {
      const css = code(read(relative(ROOT, file)), relative(ROOT, file));
      for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
        if (!/\.k-page(?![\w-])/.test(m[1] ?? '')) continue;
        expect(m[2], `${relative(ROOT, file)}: ${(m[1] ?? '').trim()}`).not.toMatch(
          /\bdisplay\s*:/,
        );
      }
    }
  });

  it("page()'s host survives a screen that swaps its root component (Today: spinner frame, then TodayView)", async () => {
    // A <ViewTransition> names its nearest host child, and Chrome SKIPS a
    // running transition once that captured element stops rendering. Today
    // swaps its root component when its live query resolves, which is a
    // different type at the root, so React replaces that element mid-fade.
    // The host belongs to page(), so it stays the same DOM node.
    const dom = installFakeDom();
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      const Spinning = () => <main className="k-screen">loading</main>;
      const Loaded = () => <main className="k-screen">data</main>;
      const Swapping = ({ ready }: { ready: boolean }) => (ready ? <Loaded /> : <Spinning />);

      await act(async () => {
        root.render(page(<Swapping ready={false} />));
      });
      const host = container.firstChild;
      const loadingRoot = host?.firstChild;
      expect(host).toBeInstanceOf(FakeElement);
      expect((host as FakeElement).getAttribute('class')).toBe('k-page');

      await act(async () => {
        root.render(page(<Swapping ready />));
      });
      expect(container.childNodes).toHaveLength(1);
      expect(container.firstChild).toBe(host);
      // The screen's own root WAS replaced: without the host, the named node would be gone.
      expect(host?.firstChild).not.toBe(loadingRoot);
      expect(loadingRoot?.parentNode).toBeNull();

      await act(async () => {
        root.unmount();
      });
    } finally {
      dom.uninstall();
    }
  });

  it('every element= goes through page() — except the /graph placeholder (App.tsx owns the graph)', () => {
    const elements = [...src.matchAll(/<Route path="([^"]+)" element=\{(.*?)\} \/>/g)].map(
      (m) => [m[1] ?? '', m[2] ?? ''] as const,
    );
    expect(elements.length).toBe((src.match(/element=/g) ?? []).length);
    for (const [path, element] of elements) {
      if (path === '/graph') expect(element).toBe('null');
      else expect(element, path).toMatch(/^page\(<[A-Z]\w*[\s\S]*\/>\)$/);
    }
  });

  it('every route renders the screen it rendered before (P4-T3: the position route is the Library, D-3)', () => {
    const table = Object.fromEntries(
      [...src.matchAll(/<Route path="([^"]+)" element=\{page\(<(\w+)/g)].map((m) => [m[1], m[2]]),
    );
    expect(table).toEqual({
      '/': 'TodayScreen',
      '/review': 'ReviewScreen',
      '/technique/*': 'TechniqueScreen',
      '/library': 'LibraryScreen',
      // D-3: the SAME element as /library, so the list never unmounts (P4-T3).
      '/library/:positionId': 'LibraryScreen',
      '/capture': 'CaptureScreen',
      '/inbox': 'InboxScreen',
      '/rehearse': 'RehearseScreen',
      '/rehearse/:techniqueId': 'RehearseScreen',
      '/settings': 'SettingsScreen',
      // Off the mat (SPEC §7): a secondary route — the tab bar keeps its five slots.
      '/offmat': 'OffmatScreen',
      // The views share the screen (no crossfade between them, state kept).
      '/offmat/:view': 'OffmatScreen',
      // Rules (SPEC §7): a secondary route too; its rulebooks and the
      // comparison share the screen (one keyed page, state and scroll kept).
      '/rules': 'RulesScreen',
      '/rules/topic/:topicId': 'RulesScreen',
      '/rules/:view': 'RulesScreen',
      '*': 'Navigate',
    });
    expect(src).toContain('<Route path="/graph" element={null} />');
  });
});

describe('App.tsx: the shell tree (VT-3, VT-9, SR-1)', () => {
  const src = code(APP, 'App.tsx');
  const shell = src.slice(src.indexOf('export default function App()'));

  it('the graph has its own auto-named ViewTransition, directly INSIDE its <Activity>', () => {
    // React fires enter / exit on the ViewTransitions directly inside an
    // Activity that is shown / hidden in a Transition; one wrapped around the
    // Activity only sees an update, which default="none" never animates.
    expect(src).toMatch(
      /<Activity mode=\{onGraph \? 'visible' : 'hidden'\} name="graph">\s*<ViewTransition default="none" enter=\{PAGE_ENTER\} exit=\{PAGE_EXIT\}>\s*<GraphScreen \/>\s*<\/ViewTransition>\s*<\/Activity>/,
    );
    expect((src.match(/<ViewTransition\b/g) ?? []).length).toBe(1);
  });

  it('<TabBar/> stays outside the error boundary and outside every ViewTransition', () => {
    const tabBar = shell.indexOf('<TabBar />');
    expect(tabBar).toBeGreaterThan(shell.indexOf('</RouteErrorBoundary>'));
    expect(shell).not.toContain('<ViewTransition');
    // No host element wraps the bar: tokens.css's rail keys on `#root:has(> .k-tabbar)`
    // (and not while the unlock screen shows beside the hidden shell).
    expect(shell.slice(shell.indexOf('</RouteErrorBoundary>'), tabBar)).not.toMatch(/<[a-z]/);
  });

  it('a sign-in in between hides the signed-in shell, never unmounts it (§5 "401")', () => {
    // Sync bridge to tab bar, all inside the gate: a 401 or a logout keeps
    // their state (a half-typed note, an editor's fields) for after the login.
    const gate = /<SignedInShell authed=\{authed\}>([\s\S]*?)<\/SignedInShell>/.exec(shell)?.[1];
    expect(gate, 'App renders its signed-in tree inside <SignedInShell>').toBeDefined();
    for (const part of [
      '<SyncBridge',
      '<ScrollRestore />',
      '<ShellShortcuts />',
      '<SearchHost />',
      '<RoutedScreens />',
      '<TabBar />',
    ]) {
      expect(gate, part).toContain(part);
    }
    // The unlock screen beside it while signed out, never instead of it.
    expect(shell).toContain('{!authed && <Onboarding onDone={() => setAuthed(true)} />}');
    expect(shell).not.toMatch(/\{authed \?/);
  });

  it('a sign-in event: a stale 401 changes nothing, a logout is quiet, a rejection says so (§5 "401")', () => {
    const handler =
      /const onAuthRequired = useCallback\(([\s\S]*?)\}, \[\]\);/.exec(APP)?.[1] ?? '';
    expect(handler).toContain('authRequiredOutcome(detail, safeGetToken())');
    expect(handler).toMatch(/if \(outcome === 'stale'\) return;/);
    // The handler's only toast is behind the rejection.
    expect(handler).toMatch(/if \(outcome === 'rejected'\) \{\s*toast\(/);
    expect(handler.match(/toast\(/g)?.length).toBe(1);
    // The bridge hands the event's detail on.
    expect(APP).toContain('event instanceof CustomEvent ? (event.detail as AuthRequiredDetail');
  });

  it('the update flow: every window the new worker takes is asked, only the tapped one reloads (§11)', () => {
    // Without onNeedReload, vite-plugin-pwa reloads every such window at once;
    // the flow hears of a takeover from `watchUpdates` (tests/pwa-update-flow.test.ts).
    expect(APP).toContain('onNeedReload: () => undefined');
    expect(APP).toContain('watchUpdates(registration, navigator.serviceWorker, updateFlow);');
    expect(APP).toContain('onNeedRefresh: updateFlow.onNeedRefresh');
    expect(APP).toContain('const updateFlow = createUpdateFlow({');
  });

  it('<ScrollRestore/> renders ahead of the routes, outside their Suspense and boundary', () => {
    const at = shell.indexOf('<ScrollRestore />');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(shell.indexOf('<RouteErrorBoundary>'));
    expect(at).toBeLessThan(shell.indexOf('<Suspense'));
    expect(shell).toContain('<ShellShortcuts />');
  });

  it('shortcuts: armed on a fine pointer, navigating through a Transition, the sheet lazy', () => {
    expect(src).toContain('useShortcuts({ enabled: finePointer, onNavigate, onHelp, onSearch })');
    // "/" takes a page's own search when it has one in sight, else the app's.
    expect(src).toContain("document.querySelector<HTMLInputElement>('[data-page-search] input')");
    expect(src).toMatch(
      /if \(own !== null && own\.getClientRects\(\)\.length > 0\) own\.focus\(\);\s*else openSearch\(\);/,
    );
    expect(src).toContain('const finePointer = useFinePointer();');
    expect(src).toContain('navigateWithTransition(navigate, to)');
    expect(src).toMatch(/lazy\(\(\) =>\s*import\('\.\/ui\/layout\/ShortcutsSheet'\)/);
    expect(src).not.toMatch(/^import[^;]*ShortcutsSheet/m);
  });

  it('zero inline styles and zero legacy aliases; the onboarding forms use the T1 classes', () => {
    expect(APP).not.toContain('style={{');
    expect(APP.match(LEGACY_ALIAS) ?? []).toEqual([]);
    expect((APP.match(/className="k-onboarding__form"/g) ?? []).length).toBe(2);
    expect((APP.match(/className="k-onboarding__anchor"/g) ?? []).length).toBe(1);
  });

  it('the onboarding labels the smoke drives are untouched (§3.6 SM-6)', () => {
    expect(APP).toContain('aria-label="Access token"');
    expect(APP).toContain('label="New password"');
    expect(APP).toContain('label="Confirm password"');
    expect(APP).toContain('label="Password"');
    expect(APP).toContain("{working ? 'Unlocking…' : 'Unlock'}");
  });

  it('SSR: a hidden graph Activity emits no markup', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/nowhere-at-all']}>
        <Suspense fallback={<p>loading</p>}>
          <RoutedScreens />
        </Suspense>
      </MemoryRouter>,
    );
    expect(html).not.toContain('g-screen');
  });
});

describe('main.tsx and index.html (SR-5, §1.2)', () => {
  it('main.tsx inits text size and haptics, and turns off browser scroll restoration, guarded, before createRoot', () => {
    const src = code(MAIN, 'main.tsx');
    expect(src).toContain('initTextSize();');
    expect(src).toContain('initHaptics();');
    expect(src).toMatch(
      /try \{\s*if \('scrollRestoration' in history\) history\.scrollRestoration = 'manual';\s*\} catch \{/,
    );
    const createRoot = src.indexOf('createRoot(rootEl)');
    for (const call of [
      'initTextSize();',
      'initHaptics();',
      "history.scrollRestoration = 'manual'",
    ]) {
      expect(src.indexOf(call), call).toBeLessThan(createRoot);
    }
  });

  it('index.html: the viewport resizes the content for the keyboard and keeps viewport-fit=cover', () => {
    const viewport = /<meta\s+name="viewport"\s+content="([^"]+)"/.exec(INDEX_HTML)?.[1] ?? '';
    expect(viewport.split(/,\s*/)).toEqual([
      'width=device-width',
      'initial-scale=1',
      'viewport-fit=cover',
      'interactive-widget=resizes-content',
    ]);
  });

  it('index.html: the pre-paint script applies the stored text size (sm / lg / xl only)', () => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(INDEX_HTML)?.[1] ?? '';
    expect(script).toContain("localStorage.getItem('matmind.text-size')");
    expect(script).toMatch(
      /=== 'sm' \|\| \w+ === 'lg' \|\| \w+ === 'xl'\)[\s\S]*setAttribute\('data-text-size'/,
    );
    expect(INDEX_HTML.indexOf('matmind.text-size')).toBeLessThan(
      INDEX_HTML.indexOf('type="module"'),
    );
  });
});

describe('TabBar (VT-9, §1.2)', () => {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={['/review']}>
      <TabBar />
    </MemoryRouter>,
  );

  it('no tab claims aria-keyshortcuts: ARIA has no key-sequence syntax for a g chord (A1)', () => {
    // "g t" would announce two single-key shortcuts, g and t, that do not exist.
    const links = [...html.matchAll(/<a [^>]*>/g)].map((m) => m[0]);
    expect(links.map((a) => /href="([^"]*)"/.exec(a)?.[1])).toEqual([
      '/',
      '/graph',
      '/capture',
      '/review',
      '/library',
    ]);
    expect(html).not.toContain('aria-keyshortcuts');
    expect(code(TABBAR, 'TabBar.tsx')).not.toContain('aria-keyshortcuts');
  });

  it('every tab stays discoverable: a g chord opens it and the ? sheet lists that chord', () => {
    const hrefs = [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1] ?? '');
    const sheet = new Set(SHORTCUTS.filter((s) => s.scope === 'global').map((s) => s.keys));
    for (const href of hrefs) {
      const second = Object.keys(NAV_TARGETS).find((key) => NAV_TARGETS[key] === href);
      expect(second, href).toBeDefined();
      expect(sheet.has(`g ${second ?? ''}`), href).toBe(true);
    }
  });

  it('the pill is a lazy chunk: the tab bar itself never imports motion/react', () => {
    expect(TABBAR).not.toMatch(/from 'motion\/react'/);
    expect(code(TABBAR, 'TabBar.tsx')).toContain(
      "const TabPill = lazy(() => import('./TabPill'));",
    );
    expect(code(TABBAR, 'TabBar.tsx')).toMatch(
      /\{isActive && \(\s*<ErrorBoundary fallback=\{null\} label="tab pill">\s*<Suspense fallback=\{null\}>\s*<TabPill \/>/,
    );
    expect(TABPILL).toMatch(
      /<motion\.span\s+layoutId="k-tab-pill"\s+className="k-tab__pill"\s+transition=\{springs\.ui\}/,
    );
    expect(TABPILL).toContain("import { springs } from '../motion';");
  });

  it('the due badge is a memoised child, so navigation does not churn its live query', () => {
    expect((ReviewDueBadge as unknown as { $$typeof: symbol }).$$typeof).toBe(
      Symbol.for('react.memo'),
    );
  });

  it("tabbar.css keeps the bar above the screens' snapshots, still and never cross-faded", () => {
    const css = code(read('src/app/ui/layout/tabbar.css'), 'src/app/ui/layout/tabbar.css');
    const rule = (selector: string): string =>
      new RegExp(`${selector.replace(/[()]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    expect(TABBAR).toContain("import './tabbar.css';");
    expect(rule('.k-tabbar')).toContain('view-transition-name: k-tabbar;');
    expect(rule('::view-transition-group(k-tabbar)')).toMatch(/z-index: 1;\s*animation: none;/);
    expect(rule('::view-transition-new(k-tabbar)')).toContain('animation: none;');
    expect(rule('::view-transition-old(k-tabbar)')).toMatch(/animation: none;\s*opacity: 0;/);
    // Nothing in it may reach for a transform, a size or a :hover.
    expect(css).not.toMatch(/transform|width|height|:hover/);
  });

  it('the rail is CSS only: one tree, five links', () => {
    expect((html.match(/<a /g) ?? []).length).toBe(5);
    expect((html.match(/<nav /g) ?? []).length).toBe(1);
  });
});

describe('TechniqueScreen back → useSmartBack (§4.5 B-1)', () => {
  it('uses the hook with the graph as fallback; the hand-rolled history.state read is gone', () => {
    const src = code(TECHNIQUE_SCREEN, 'TechniqueScreen.tsx');
    expect(src).toContain("const back = useSmartBack('/graph');");
    expect(src).toContain('back={{ onBack: back }}');
    expect(src).not.toContain('history.state');
    expect(src).not.toContain('navigate(-1)');
  });
});

describe('ShortcutsSheet', () => {
  it('groups every shortcut once, in scope order', () => {
    const groups = shortcutGroups();
    // Screen-scoped: Capture's and the editors' Ctrl / ⌘ + Enter, the search's
    // arrows, the rules drill's digits.
    expect(groups.map((g) => g.scope)).toEqual(['global', 'graph', 'review', 'screen']);
    expect(groups.flatMap((g) => g.items)).toHaveLength(SHORTCUTS.length);
  });

  it('draws a chord as "g then l" and alternatives as "g / x", on key caps', () => {
    const cap = (k: string) => `<kbd class="k-badge k-badge--neutral k-badge--sm">${k}</kbd>`;
    expect(renderToStaticMarkup(<ShortcutKeys keys="g l" />)).toBe(
      `<span>${cap('g')} then ${cap('l')}</span>`,
    );
    expect(renderToStaticMarkup(<ShortcutKeys keys="g / x" />)).toBe(
      `<span>${cap('g')} / ${cap('x')}</span>`,
    );
    expect(renderToStaticMarkup(<ShortcutKeys keys="Shift+ArrowRight" />)).toBe(
      `<span>${cap('Shift')} + ${cap('→')}</span>`,
    );
  });

  it('open: a modal sheet titled "Keyboard shortcuts" listing every label', () => {
    const html = renderToStaticMarkup(<ShortcutsSheet open onClose={() => undefined} />);
    expect(html).toContain('<dialog');
    expect(html).toContain('Keyboard shortcuts');
    for (const s of SHORTCUTS) {
      expect(html, s.label).toContain(s.label.replace(/&/g, '&amp;'));
    }
    expect(renderToStaticMarkup(<ShortcutsSheet open={false} onClose={() => undefined} />)).toBe(
      '',
    );
  });
});

// ─── SR-6: every history writer keeps the router's state ────────────────────

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of listDir(dir)) {
    const full = join(dir, entry);
    const kind = entryKind(full);
    if (kind === null) continue;
    if (kind === 'dir') walk(full, out);
    else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

describe('aria-keyshortcuts under src/app: real single-key or modifier shortcuts only (A1)', () => {
  /** One alternative: a lone key (`?`, `Escape`) or modifiers joined to a key (`Control+Enter`). */
  const ALTERNATIVE = /^(?:(?:Control|Alt|Shift|Meta)\+)*(?:\S|[A-Z][A-Za-z0-9]+)$/;

  it('every value is a string literal of space-separated alternatives, never a chord', () => {
    const found: string[] = [];
    for (const file of walk(join(ROOT, 'src/app'))) {
      const rel = relative(join(ROOT, 'src'), file).split(sep).join('/');
      for (const m of code(readFileSync(file, 'utf8'), file).matchAll(
        /aria-keyshortcuts=(?:"([^"]*)"|\{'([^']*)'\}|(\{[^}]*\}))/g,
      )) {
        const value = m[1] ?? m[2];
        // A computed value cannot be checked here: spell the literal out.
        expect(value, `${rel}: ${m[3] ?? ''}`).toBeDefined();
        for (const alt of (value ?? '').split(' ')) {
          expect(alt, `${rel}: "${value ?? ''}"`).toMatch(ALTERNATIVE);
        }
        found.push(`${rel}: ${value ?? ''}`);
      }
    }
    // Pinned so a new one is looked at (is it a real single-key or modifier
    // shortcut, or a chord like "g t" — two keys ARIA would read as two
    // alternatives?): none today, the tab bar's chords were the only ones.
    expect(found).toEqual([]);
  });
});

describe('SR-6: no history.pushState / replaceState(null …) under src/app (plan §12 item 2)', () => {
  it('the legacy graph screen is gone (Phase 1 T8 landed)', () => {
    const files = walk(join(ROOT, 'src/app')).map((f) => relative(join(ROOT, 'src'), f));
    expect(files).not.toContain(['app', 'screens', 'graph', 'GraphScreenLegacy.tsx'].join(sep));
  });

  it('no writer passes null — CaptureScreen was the last (C-8, P4-T6)', () => {
    const offenders = walk(join(ROOT, 'src/app'))
      .filter((file) => /history\.(replace|push)State\(\s*null\b/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(join(ROOT, 'src'), file).split(sep).join('/'));
    expect(offenders).toEqual([]);
  });

  it('the pattern is whitespace-tolerant (a line-broken call is caught)', () => {
    const pattern = /history\.(replace|push)State\(\s*null\b/;
    expect(pattern.test('window.history.replaceState(\n      null,\n      "",')).toBe(true);
    expect(pattern.test('history.pushState({ ...window.history.state }, "")')).toBe(false);
    expect(pattern.test('history.replaceState(nullish, "")')).toBe(false);
  });
});
