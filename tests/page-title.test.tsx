/**
 * Each page's own name in the browser (SPEC §7 "The shell", 2026-12-29): on
 * its tab, in the list the Back button opens, in a bookmark. Every one of
 * them said "MatMind".
 */
import { readFileSync } from 'node:fs';
import { act, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { documentTitle, usePageTitle } from '../src/app/ui/hooks/usePageTitle';
import { Screen } from '../src/app/ui/kit/Screen';
import { installFakeDom } from './helpers/fakeDom';
import { code } from './helpers/staticImports';

let dom: ReturnType<typeof installFakeDom>;
let isInstalled = false;

const title = (): string => (dom.document as unknown as { title: string }).title;

beforeEach(() => {
  dom = installFakeDom();
  isInstalled = false;
  Object.assign(dom.document, { title: 'MatMind' });
  Object.assign(globalThis.window, {
    matchMedia: (query: string) => ({
      matches: query === '(display-mode: standalone)' && isInstalled,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  dom.uninstall();
});

async function mount(first: ReactNode) {
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(dom.document.createElement('div') as unknown as Element);
  const show = (ui: ReactNode): Promise<void> =>
    act(async () => root.render(<MemoryRouter>{ui}</MemoryRouter>));
  await show(first);
  return { show, close: () => act(async () => root.unmount()) };
}

function Page({ name }: { name: string | undefined }) {
  usePageTitle(name);
  return null;
}

describe('the page’s name in the browser', () => {
  it('beside the app’s on a tab; alone in the installed app, whose window says MatMind already', () => {
    expect(documentTitle('Review', false)).toBe('Review · MatMind');
    expect(documentTitle('Review', true)).toBe('Review');
    // The sign-in screen is the app itself.
    expect(documentTitle('MatMind', false)).toBe('MatMind');
    expect(documentTitle('MatMind', true)).toBe('MatMind');
  });

  it('LIVE: follows the page on screen, and stays when it has nothing to say yet, or goes', async () => {
    const app = await mount(<Page name="Review" />);
    expect(title()).toBe('Review · MatMind');
    await app.show(<Page name={undefined} />);
    expect(title()).toBe('Review · MatMind');
    await app.show(<Page name="" />);
    expect(title()).toBe('Review · MatMind');
    await app.show(<Page name="Ankle Pick" />);
    expect(title()).toBe('Ankle Pick · MatMind');
    await app.close();
    expect(title()).toBe('Ankle Pick · MatMind');

    isInstalled = true;
    const installed = await mount(<Page name="Library" />);
    expect(title()).toBe('Library');
    await installed.close();
  });

  it('LIVE: a Screen is named by its title, or by `pageTitle` where the heading is not its name', async () => {
    const app = await mount(<Screen title="Inbox">x</Screen>);
    expect(title()).toBe('Inbox · MatMind');
    await app.show(
      <Screen title="Rest day" pageTitle="Today">
        x
      </Screen>,
    );
    expect(title()).toBe('Today · MatMind');
    // A session has no heading of its own.
    await app.show(
      <Screen variant="session" pageTitle="Review">
        x
      </Screen>,
    );
    expect(title()).toBe('Review · MatMind');
    await app.close();
  });

  it('every page has one: those without a Screen title, or outside a Screen, name themselves', () => {
    const source = (path: string): string => {
      const file = `src/app/${path}`;
      return code(readFileSync(file, 'utf8'), file);
    };
    expect(source('screens/today/TodayScreen.tsx')).toContain('pageTitle={TODAY_COPY.page}');
    expect(source('screens/review/ReviewScreen.tsx')).toContain(
      '<Screen variant="session" pageTitle="Review">',
    );
    for (const file of ['offmat/OffmatScreen.tsx', 'rules/RulesScreen.tsx']) {
      expect(source(`screens/${file}`), file).toMatch(
        /title=\{\w+ \? undefined : ([\w.]+)\}\s+pageTitle=\{\1\}/,
      );
    }
    expect(source('screens/technique/TechniqueScreen.tsx')).toContain(
      'usePageTitle(detail === null ? TECHNIQUE_HEADING : detail?.technique.name);',
    );
    expect(source('screens/library/LibraryScreen.tsx')).toContain(
      'pageTitle={open?.position.name}',
    );
    // The map stays mounted behind the other pages, and out of its load path.
    expect(source('App.tsx')).toContain("usePageTitle(onGraph ? 'Graph' : undefined);");
    expect(source('App.tsx')).toContain(
      'export function Onboarding({ onDone }: { onDone: () => void }) {\n  usePageTitle(APP_NAME);',
    );
  });
});
