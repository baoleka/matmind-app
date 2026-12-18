/**
 * Icon module (src/app/ui/icons.tsx): Lucide glyphs with app-wide defaults.
 * The tab bar renders five lucide SVGs, `Icon` applies the stroke/aria
 * contract, `Illustration` scales its stroke, no inline <svg> literal survives
 * in the migrated files (App.tsx keeps the brand LogoMark, StatRing keeps its
 * progress ring), and nothing under src imports 'lucide-react' except the
 * module itself.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { Icon, ICON_STROKE, Illustration, Inbox, Settings } from '../src/app/ui/icons';
import { TabBar } from '../src/app/ui/layout/TabBar';
import { entryKind, listDir } from './helpers/walk';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(ROOT, 'src');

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

function read(rel: string): string {
  return readFileSync(join(SRC_DIR, rel), 'utf8');
}

function svgTags(html: string): string[] {
  return html.match(/<svg[^>]*>/g) ?? [];
}

/** Files whose hand-drawn icon literals were replaced by the Lucide module. */
const MIGRATED = [
  'app/ui/layout/TabBar.tsx',
  'app/screens/today/TodayScreen.tsx',
  'app/screens/technique/TechniqueDetail.tsx',
  'app/screens/technique/TechniqueScreen.tsx',
  'app/screens/technique/StepsTab.tsx',
  'app/screens/technique/VideoTab.tsx',
  'app/screens/library/LibraryPositionView.tsx',
  'app/screens/library/LibraryScreen.tsx',
  'app/screens/library/VideoManager.tsx',
  'app/screens/inbox/InboxScreen.tsx',
  'app/screens/settings/SettingsScreen.tsx',
  'app/screens/capture/CaptureScreen.tsx',
  'app/screens/capture/AttachVideoSheet.tsx',
  'app/screens/rehearse/RehearseScreen.tsx',
  'app/ui/video/VideoCard.tsx',
  'app/ui/video/VideoPlayer.tsx',
  'app/ui/video/VideoEditForm.tsx',
  'app/ui/kit/ListRow.tsx',
  'app/ui/kit/EmptyState.tsx',
  'app/ui/kit/PasswordField.tsx',
  'app/ui/layout/ShortcutsSheet.tsx',
  'app/ui/kit/CategoryAvatar.tsx',
  'app/ui/kit/SelectField.tsx',
];

describe('TabBar on the Lucide module', () => {
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <TabBar />
    </MemoryRouter>,
  );
  const tags = svgTags(html);

  it('renders exactly five lucide SVGs (four tabs + the capture FAB)', () => {
    expect(tags).toHaveLength(5);
    for (const tag of tags) expect(tag).toMatch(/class="[^"]*\blucide\b/);
  });

  it('uses the agreed glyphs, all decorative next to their labels', () => {
    for (const name of ['sun', 'waypoints', 'plus', 'clipboard-check', 'library']) {
      expect(html).toContain(`lucide-${name}`);
    }
    for (const tag of tags) expect(tag).toContain('aria-hidden="true"');
  });

  it('draws tab glyphs at 24px with the 1.75px stroke and the FAB plus at 26px', () => {
    const tabs = tags.filter((tag) => !tag.includes('lucide-plus'));
    expect(tabs).toHaveLength(4);
    for (const tag of tabs) {
      expect(tag).toContain('width="24"');
      expect(tag).toContain(`stroke-width="${ICON_STROKE}"`);
    }
    const fab = tags.find((tag) => tag.includes('lucide-plus'));
    expect(fab).toContain('width="26"');
  });
});

describe('Icon', () => {
  it('defaults to 20px, a 1.75px non-scaling stroke and aria-hidden', () => {
    const html = renderToStaticMarkup(<Icon icon={Settings} />);
    const [tag] = svgTags(html);
    expect(tag).toContain('width="20"');
    expect(tag).toContain('height="20"');
    expect(tag).toContain('stroke-width="1.75"');
    expect(tag).toContain('aria-hidden="true"');
    expect(tag).not.toContain('aria-label');
    expect(tag).not.toContain('role=');
    expect(html).toContain('vector-effect="non-scaling-stroke"');
    expect(ICON_STROKE).toBe(1.75);
  });

  it('a label makes it an accessible image instead of hiding it', () => {
    const [tag] = svgTags(
      renderToStaticMarkup(<Icon icon={Settings} label="Settings" size={24} />),
    );
    expect(tag).toContain('aria-label="Settings"');
    expect(tag).toContain('role="img"');
    expect(tag).not.toContain('aria-hidden');
    expect(tag).toContain('width="24"');
  });

  it('forwards className so CSS hooks like k-row__chevron keep working', () => {
    const [tag] = svgTags(
      renderToStaticMarkup(<Icon icon={Settings} className="k-row__chevron" />),
    );
    expect(tag).toMatch(/class="[^"]*k-row__chevron/);
  });
});

describe('Illustration', () => {
  it('is 44px by default, decorative, with a stroke that scales with the size', () => {
    const html = renderToStaticMarkup(<Illustration icon={Inbox} />);
    const [tag] = svgTags(html);
    expect(tag).toContain('width="44"');
    expect(tag).toContain('stroke-width="1.5"');
    expect(tag).toContain('aria-hidden="true"');
    expect(html).not.toContain('non-scaling-stroke');
  });

  it('takes an explicit size and stroke (StatRing checkmark, FAB plus)', () => {
    const [tag] = svgTags(
      renderToStaticMarkup(<Illustration icon={Inbox} size={41} strokeWidth={2.6} />),
    );
    expect(tag).toContain('width="41"');
    expect(tag).toContain('stroke-width="2.6"');
  });
});

describe('no inline <svg> literal outside the two hand-drawn exceptions', () => {
  it('migrated files contain none', () => {
    const offenders = MIGRATED.filter((rel) => read(rel).includes('<svg'));
    expect(offenders).toEqual([]);
  });

  it('App.tsx keeps only the brand LogoMark and StatRing only its ring', () => {
    expect(read('app/App.tsx').match(/<svg/g)).toHaveLength(1);
    expect(read('app/App.tsx')).toContain('function LogoMark()');
    expect(read('app/ui/kit/StatRing.tsx').match(/<svg/g)).toHaveLength(1);
  });

  it('Off the mat draws its data in charts.tsx only (SPEC §8)', () => {
    const drawers = walk(join(SRC_DIR, 'app/screens/offmat'))
      .filter((file) => readFileSync(file, 'utf8').includes('<svg'))
      .map((file) => relative(SRC_DIR, file));
    expect(drawers).toEqual(['app/screens/offmat/charts.tsx']);
  });

  it('only src/app/ui/icons.tsx imports lucide-react', () => {
    const importers = walk(SRC_DIR)
      .filter((file) => /from ['"]lucide-react['"]/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC_DIR, file));
    expect(importers).toEqual(['app/ui/icons.tsx']);
  });
});
