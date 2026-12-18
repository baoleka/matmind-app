/**
 * A small, EXACT cascade: which value a stylesheet gives one element under its
 * ancestors, read from the text. A server render shows the classes an element
 * has, not which rule wins on it, and a class that is there but loses the
 * cascade is exactly the bug these tests guard.
 *
 * It knows descendant and child combinators, classes, attributes, `:not()`,
 * `:is()`, `:root` and pseudo-elements. State pseudo-classes (`:hover`,
 * `:focus-visible`…) never match: it answers for the element at rest. Rules
 * inside an at-rule are not read (`topLevelRules`).
 */
import { code } from './staticImports';

export interface ElementModel {
  tag: string;
  classes: readonly string[];
  attrs?: Readonly<Record<string, string>>;
  /** The pseudo-element of that element instead of the element itself. */
  pseudo?: 'before' | 'after';
  parent?: ElementModel;
}

/** The body of the first rule whose text contains `needle` ('' when there is none). */
export function ruleBody(css: string, needle: string): string {
  const at = css.indexOf(needle);
  if (at < 0) return '';
  const open = css.indexOf('{', at);
  return open < 0 ? '' : css.slice(open + 1, css.indexOf('}', open));
}

/** `text` split on the characters `isSep` accepts, outside (), [] and quotes. */
export function splitTop(text: string, isSep: (ch: string) => boolean): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const ch of text) {
    if (quote !== '') {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (depth === 0 && isSep(ch)) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter((s) => s !== '');
}

const isComma = (ch: string): boolean => ch === ',';

/** The `property value…` of one property in a `transition`, if it is there. */
export const transitionOf = (transition: string | null, property: string): string | undefined =>
  splitTop(transition ?? '', isComma)
    .map((part) => part.replace(/\s+/g, ' '))
    .find((part) => part.startsWith(`${property} `));

/** The simple selectors of one compound, or null when it does not parse (a keyframe stop). */
function simples(compound: string): string[] | null {
  const re = /::?[a-z-]+(?:\([^)]*\))?|\.[\w-]+|#[\w-]+|\[[^\]]*\]|\*|[a-z][\w-]*/y;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(compound)) !== null) out.push(m[0]);
  return out.join('') === compound ? out : null;
}

type Specificity = [number, number, number];

const compareSpec = (a: Specificity, b: Specificity): number =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** CSS specificity [ids, classes, types] of one complex selector. */
function specificity(selector: string): Specificity {
  const spec: Specificity = [0, 0, 0];
  const parts = splitTop(selector, (c) => /[\s>+~]/.test(c));
  for (const s of parts.flatMap((c) => simples(c) ?? [])) {
    const arg = /^:(?:not|is|has)\(([\s\S]*)\)$/.exec(s)?.[1];
    if (arg !== undefined) {
      const best = splitTop(arg, isComma)
        .map(specificity)
        .reduce<Specificity>((a, b) => (compareSpec(b, a) > 0 ? b : a), [0, 0, 0]);
      best.forEach((n, i) => (spec[i] = (spec[i] ?? 0) + n));
    } else if (s.startsWith(':where(') || s === '*') continue;
    else if (s.startsWith('#')) spec[0]++;
    else if (s.startsWith('::')) spec[2]++;
    else if (/^[.[:]/.test(s)) spec[1]++;
    else spec[2]++;
  }
  return spec;
}

function simpleMatches(s: string, el: ElementModel): boolean {
  if (s.startsWith('.')) return el.classes.includes(s.slice(1));
  const attr = /^\[([\w-]+)(?:='([^']*)')?\]$/.exec(s);
  if (attr !== null) {
    const value = el.attrs?.[attr[1] ?? ''];
    return attr[2] === undefined ? value !== undefined : value === attr[2];
  }
  const not = /^:not\(([\s\S]*)\)$/.exec(s)?.[1];
  if (not !== undefined) return !splitTop(not, isComma).some((arg) => partsMatch(arg, el));
  const is = /^:is\(([\s\S]*)\)$/.exec(s)?.[1];
  if (is !== undefined) return splitTop(is, isComma).some((arg) => partsMatch(arg, el));
  if (s === ':root') return el.tag === 'html';
  // State pseudo-classes: not the resting element.
  if (s.startsWith(':') || s.startsWith('#')) return false;
  return s === '*' || s === el.tag;
}

const partsMatch = (compound: string, el: ElementModel): boolean =>
  simples(compound)?.every((s) => s.startsWith('::') || simpleMatches(s, el)) ?? false;

function compoundMatches(compound: string, el: ElementModel): boolean {
  const pseudo = /::([a-z-]+)$/.exec(compound)?.[1];
  return pseudo === el.pseudo && partsMatch(compound, el);
}

/** Right-to-left match of `parts` (compounds, with '>' between child pairs) ending at `parts[i]`. */
function matchFrom(parts: readonly string[], i: number, el: ElementModel | undefined): boolean {
  const compound = parts[i];
  if (el === undefined || compound === undefined || !compoundMatches(compound, el)) return false;
  if (i === 0) return true;
  if (parts[i - 1] === '>') return matchFrom(parts, i - 2, el.parent);
  for (let a = el.parent; a !== undefined; a = a.parent)
    if (matchFrom(parts, i - 1, a)) return true;
  return false;
}

/** Descendant and child combinators (siblings never match: nothing here needs them). */
export function selectorMatches(selector: string, el: ElementModel): boolean {
  if (/[+~]/.test(selector.replace(/\([^)]*\)|\[[^\]]*\]/g, ''))) return false;
  const parts = splitTop(selector.replace(/\s*>\s*/g, ' > '), (c) => /\s/.test(c));
  return matchFrom(parts, parts.length - 1, el);
}

export interface Rule {
  selectors: string[];
  body: string;
  /** Source offset: the later of two rules of equal specificity wins. */
  at: number;
}

/** Every top-level (not @-nested) rule of `css`. */
export function topLevelRules(css: string): Rule[] {
  const text = code(css, 'style.css');
  const out: Rule[] = [];
  let depth = 0;
  let start = 0;
  let selector = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') {
      if (depth === 0) {
        selector = text.slice(start, i).trim();
        start = i + 1;
      }
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        if (!selector.startsWith('@')) {
          out.push({
            selectors: splitTop(selector, isComma),
            body: text.slice(start, i),
            at: start,
          });
        }
        start = i + 1;
      }
    }
  }
  return out;
}

/** The declarations of a rule's body, the last of each property. */
export function declarations(body: string): Map<string, string> {
  return new Map(
    body
      .split(';')
      .map((d) => /^\s*([\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(d))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => [m[1] ?? '', m[2] ?? ''] as const),
  );
}

interface Candidate {
  value: string;
  important: boolean;
  spec: Specificity;
  at: number;
}

/** a wins over b: !important, then specificity, then source order. */
function outranks(a: Candidate, b: Candidate): boolean {
  if (a.important !== b.important) return a.important;
  const bySpec = compareSpec(a.spec, b.spec);
  return bySpec !== 0 ? bySpec > 0 : a.at > b.at;
}

/** The value of `prop` that wins on `el`, or null when no rule sets it there. */
export function cascadedValue(css: string, prop: string, el: ElementModel): string | null {
  let best: Candidate | null = null;
  for (const rule of topLevelRules(css)) {
    const decl = declarations(rule.body).get(prop);
    if (decl === undefined) continue;
    for (const selector of rule.selectors) {
      if (!selectorMatches(selector, el)) continue;
      const candidate: Candidate = {
        value: decl.replace(/\s*!important$/, ''),
        important: decl.endsWith('!important'),
        spec: specificity(selector),
        at: rule.at,
      };
      if (best === null || outranks(candidate, best)) best = candidate;
    }
  }
  return best?.value ?? null;
}

/** Every `@keyframes name { … }` body in `css` (nested braces included). */
export function keyframes(css: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of css.matchAll(/@keyframes ([a-z0-9-]+)\s*\{/g)) {
    out.set(m[1] ?? '', blockAt(css, (m.index ?? 0) + m[0].length - 1));
  }
  return out;
}

/** The `{ … }` block that opens at or after `from`. */
export function blockAt(css: string, from: number): string {
  let depth = 0;
  const start = css.indexOf('{', from);
  for (let i = start; i >= 0 && i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}') depth--;
    if (depth === 0) return css.slice(start, i + 1);
  }
  return '';
}

/** What the `@media (prefers-reduced-motion: reduce)` block of `css` holds. */
export function reducedMotionBlock(css: string): string {
  const at = css.indexOf('@media (prefers-reduced-motion: reduce)');
  return at < 0 ? '' : blockAt(css, at).slice(1, -1);
}
