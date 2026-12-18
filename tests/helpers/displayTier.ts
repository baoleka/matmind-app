/**
 * "One moment per screen" (SPEC §8 Type) as something a test can count.
 * `displaySelectors()` reads every stylesheet under src and returns the rules
 * that set a type size above a page's title (`--fs-sign` 32/36 — Review's
 * question, the week's theme —, `--fs-numeral` 44/48, `--fs-countdown`; the
 * title itself is `--fs-display` 28/32 and is not one), each as the
 * classes its subject compound requires (`.k-countdown.rh-clock` →
 * `['k-countdown', 'rh-clock']`). `displayMoments()` walks rendered markup
 * and returns the OUTERMOST elements that match one: a ring label wrapping
 * its numeral is one moment, not two.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { code } from './staticImports';
import { entryKind, listDir } from './walk';

const DISPLAY_SIZE = /(?:^|[;{\s])font-size\s*:\s*[^;]*var\(--fs-(?:sign|numeral|countdown)\)/;

function cssFiles(dir: string, out: string[] = []): string[] {
  for (const entry of listDir(dir)) {
    const full = join(dir, entry);
    const kind = entryKind(full);
    if (kind === null) continue;
    if (kind === 'dir') cssFiles(full, out);
    else if (entry.endsWith('.css')) out.push(full);
  }
  return out;
}

/** Every display-tier rule's subject compound, as the class list an element must carry. */
export function displaySelectors(srcDir: string): string[][] {
  const seen = new Map<string, string[]>();
  for (const file of cssFiles(srcDir)) {
    const css = code(readFileSync(file, 'utf8'), file);
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!DISPLAY_SIZE.test(rule[2] ?? '')) continue;
      for (const selector of (rule[1] ?? '').split(',')) {
        const subject =
          selector
            .trim()
            .split(/[\s>+~]+/)
            .pop() ?? '';
        const classes = [...subject.matchAll(/\.([\w-]+)/g)].map((m) => m[1] ?? '');
        if (classes.length === 0) throw new Error(`display rule without a class: ${selector}`);
        seen.set(classes.map((c) => `.${c}`).join(''), classes);
      }
    }
  }
  return [...seen.values()];
}

/** The selector spelling of a compound (`['k-countdown', 'rh-clock']` → `.k-countdown.rh-clock`). */
export function selectorOf(compound: readonly string[]): string {
  return compound.map((c) => `.${c}`).join('');
}

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

/**
 * The class attribute of every outermost display-tier element in `html`
 * (React's static markup: well-formed, void elements unclosed or `/>`).
 */
export function displayMoments(html: string, selectors: readonly (readonly string[])[]): string[] {
  const moments: string[] = [];
  const stack: boolean[] = [];
  let inside = 0;
  for (const tag of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
    const [, closing, name = '', attrs = ''] = tag;
    if (closing === '/') {
      if (stack.pop() === true) inside -= 1;
      continue;
    }
    const classAttr = /(?:^|\s)class="([^"]*)"/.exec(attrs)?.[1] ?? '';
    const classes = new Set(classAttr.split(/\s+/).filter(Boolean));
    const display = selectors.some((compound) => compound.every((c) => classes.has(c)));
    if (display && inside === 0) moments.push(classAttr);
    if (attrs.trimEnd().endsWith('/') || VOID.has(name.toLowerCase())) continue;
    stack.push(display);
    if (display) inside += 1;
  }
  return moments;
}
