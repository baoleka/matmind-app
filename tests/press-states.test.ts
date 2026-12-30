/**
 * Every tap answers under the finger (SPEC §8 "Press"). The browser's own tap
 * highlight is off (tokens.css), so a control with no `:active` rule shows
 * nothing at all until what it does lands. Source scan, plain node: what the
 * app says can be tapped — `cursor: pointer`, and every link it styles — has a
 * rule for the press, or its reason is written here.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { code } from './helpers/staticImports';
import { walkFiles } from './helpers/walk';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../src/app');

interface Rule {
  file: string;
  selectors: string[];
  body: string;
}

/** Splits on the commas between selectors, never on those inside `:not(a, b)`. */
function selectorsOf(prelude: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < prelude.length; i += 1) {
    const c = prelude[i];
    if (c === '(') depth += 1;
    else if (c === ')') depth -= 1;
    else if (c === ',' && depth === 0) {
      out.push(prelude.slice(from, i));
      from = i + 1;
    }
  }
  out.push(prelude.slice(from));
  return out.map((one) => one.trim().replace(/\s+/g, ' '));
}

const files = walkFiles(SRC);
const read = (file: string): string => readFileSync(join(SRC, file), 'utf8');
const rules: Rule[] = files
  .filter((file) => file.endsWith('.css'))
  .flatMap((file) => {
    const css = code(read(file), file);
    return [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map((m) => ({
      file,
      selectors: selectorsOf(m[1] ?? ''),
      body: m[2] ?? '',
    }));
  });

/** `.a .b.c:hover` → `.b.c`: what the rule is about, without its states. */
const subject = (selector: string): string =>
  (
    selector
      .replace(/:not\([^)]*\)/g, '')
      .split(/[\s>+~]+/)
      .pop() ?? ''
  ).replace(/:.*$/, '');

/** Everything that answers a press: the compound `:active` stands on, in any rule. */
const pressed = new Set(
  rules
    .flatMap((rule) => rule.selectors)
    .flatMap((selector) =>
      [
        ...selector
          .replace(/:not\([^)]*\)/g, '')
          .matchAll(/([\w.\-[\]='":]*[\w\])])(?=:active\b)/g),
      ].map((m) => (m[1] ?? '').replace(/:.*$/, '')),
    )
    .flatMap((compound) => compound.match(/\.[\w-]+|^[a-z]+/g) ?? []),
);

/** Whether a rule answers a press on `compound` (`.a.b`, `summary`). */
const answers = (compound: string): boolean =>
  (compound.match(/\.[\w-]+|^[a-z]+/g) ?? []).some((part) => pressed.has(part));

/** Why a control has no press of its own. */
const REASONS: Readonly<Record<string, string>> = {
  '.rh-pause': 'the whole stage: a tap pauses, and the stage says so at once',
  '.om-check': 'the tick box in it takes the press (`.om-check__box`)',
  label: 'the tick box it names takes the press (`.om-check__box`)',
};

describe('every tap answers under the finger', () => {
  it('what has a pointer cursor has a press, or a reason', () => {
    const tappable = rules
      .filter((rule) => /cursor:\s*pointer/.test(rule.body))
      .flatMap((rule) => rule.selectors.map((selector) => ({ file: rule.file, selector })));
    expect(tappable.length).toBeGreaterThan(50); // not vacuous
    const silent = tappable
      .filter(({ selector }) => !answers(subject(selector)) && !(subject(selector) in REASONS))
      .map(({ file, selector }) => `${file}: ${selector}`);
    expect(silent).toEqual([]);
  });

  it('and so has every link the app styles itself', () => {
    const links = files
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) =>
        [...read(file).matchAll(/<(?:Link|NavLink|a)\s[^>]*?className="([^"]+)"/g)].map((m) => ({
          file,
          classes: m[1] ?? '',
        })),
      );
    expect(links.length).toBeGreaterThan(8);
    const silent = links
      .filter(({ classes }) => !classes.split(' ').some((one) => pressed.has(`.${one}`)))
      .map(({ file, classes }) => `${file}: ${classes}`);
    expect(silent).toEqual([]);
  });

  it('a reason is never kept for a control that has a press, or is gone', () => {
    const subjects = new Set(
      rules
        .filter((rule) => /cursor:\s*pointer/.test(rule.body))
        .flatMap((rule) => rule.selectors.map(subject)),
    );
    for (const control of Object.keys(REASONS)) {
      expect(subjects.has(control), `${control} is still tappable`).toBe(true);
      expect(pressed.has(control), `${control} has no press`).toBe(false);
    }
  });

  it('a press never moves what an inline transform places, nor uncentres what is centred', () => {
    const bodyOf = (selector: string): string =>
      rules.find((rule) => rule.selectors.includes(selector))?.body ?? '';
    // The arrow at the map's edge: overlays/Wedges.tsx writes its transform each frame.
    expect(bodyOf('.g-wedge:active')).toMatch(/background:/);
    expect(bodyOf('.g-wedge:active')).not.toMatch(/transform:|scale:/);
    // "Back to focus" is centred by its own translateX.
    expect(bodyOf('.g-back:active')).toContain('transform: translateX(-50%) scale(0.97);');
    // The knob of a switch that is on stands 20 px in.
    expect(bodyOf('.k-toggle--on:active:not(:disabled) .k-toggle__knob')).toContain(
      'translateX(20px)',
    );
  });
});
