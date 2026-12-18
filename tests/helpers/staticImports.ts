/**
 * The STATIC import graph of the app's TypeScript sources, for the tests that
 * pin what a bundle entry pulls in eagerly: docs-contract's app shell
 * (`src/app/main.tsx`) and graph-bundle-shape's GraphScreen load path.
 *
 * Edges are value imports, side-effect imports and re-exports; `import type`
 * / `export type` erase and `import()` is a chunk boundary. The walk is
 * conservative: an import whose names are all `type`-prefixed still counts as
 * an edge, so a closure can only over-report what Rollup bundles (`code()`
 * strips exactly the comments the TypeScript parser finds). Paths are
 * repo-relative with `/`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The literal tokens whose text may hold a `//` or `/*` that starts no comment. */
const LITERALS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.RegularExpressionLiteral,
  ts.SyntaxKind.JsxText,
]);

/** The script dialect a file name's extension names; null for CSS. */
function dialect(file: string): ts.ScriptKind | null {
  if (/\.css$/.test(file)) return null;
  if (/\.tsx$/.test(file)) return ts.ScriptKind.TSX;
  if (/\.[cm]?ts$/.test(file)) return ts.ScriptKind.TS;
  if (/\.jsx$/.test(file)) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(file)) return ts.ScriptKind.JS;
  throw new Error(`code(): no dialect for ${file} (a script or a stylesheet)`);
}

/** The spans of a script's literal tokens, in source order. */
function literalSpans(text: string, file: string, kind: ts.ScriptKind): [number, number][] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const spans: [number, number][] = [];
  const visit = (node: ts.Node): void => {
    if (LITERALS.has(node.kind)) {
      // JSX text has no trivia: its first character is its own.
      spans.push([
        node.kind === ts.SyntaxKind.JsxText ? node.pos : node.getStart(source),
        node.end,
      ]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return spans;
}

/**
 * CSS: a quoted string or an unquoted `url(…)` token (group 1) is kept whole, a
 * block comment dropped, to the end of the sheet when it is never closed. A
 * quoted `url("…")` is a string inside a function: its `)` closes nothing.
 */
const CSS_COMMENTS =
  /("(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|\burl\((?!\s*["'])(?:\\[\s\S]|[^)\\])*\))|\/\*[\s\S]*?(?:\*\/|$)/gi;

/**
 * Source with its comments removed, so a match is code, not a remark about it
 * — and only its comments. `file` (a path or a bare name) picks the dialect by
 * its extension: a script's comments are what the TypeScript parser leaves
 * between its tokens, so outside its literals (strings, templates, regexes,
 * JSX text) a `//` or `/*` always starts one; a stylesheet's are its `/* … *\/`
 * outside strings and `url(…)`. Adversarial review rounds 2 and 3: the regexes
 * this replaced took a `/*` in `'/technique/*'` for a comment start, and a
 * regex literal holding a quote, a backtick or a `/*`, or JSX text holding
 * `//`, threw them out of step, so a pin over the span they dropped passed
 * vacuously.
 */
export function code(text: string, file: string): string {
  const kind = dialect(file);
  if (kind === null) {
    return text.replace(CSS_COMMENTS, (_match: string, kept: string | undefined) => kept ?? '');
  }
  const spans = literalSpans(text, file, kind);
  const lineEnd = /[\n\r\u2028\u2029]/g;
  let out = '';
  let copied = 0;
  let next = 0;
  let i = 0;
  while (i < text.length) {
    const span = spans[next];
    if (span !== undefined && i === span[0]) {
      i = span[1];
      next += 1;
      continue;
    }
    let end = -1;
    if (text.startsWith('//', i)) {
      lineEnd.lastIndex = i;
      end = lineEnd.exec(text)?.index ?? text.length;
    } else if (text.startsWith('/*', i)) {
      const close = text.indexOf('*/', i + 2);
      end = close < 0 ? text.length : close + 2;
    }
    if (end < 0) {
      i += 1;
      continue;
    }
    out += text.slice(copied, i);
    i = copied = end;
  }
  return out + text.slice(copied);
}

/** `import … from '…'`, `import '…'`, `export … from '…'` — never `import type` / `export type`. */
export const EDGE = /^\s*(?:import|export)\s+(?!type\s)(?:[^;'"]*?\sfrom\s+)?'([^']+)'/gm;

/** The app module a relative specifier in `file` names; null for a package or no match. */
export function resolveFrom(file: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = join(dirname(file), spec).split(sep).join('/');
  const hit = [`${base}.ts`, `${base}.tsx`, base, `${base}/index.ts`, `${base}/index.tsx`].find(
    (c) => /\.tsx?$/.test(c) && existsSync(join(ROOT, c)),
  );
  return hit ?? null;
}

/** Every app module `entry` reaches without crossing an `import()`, `entry` included. */
export function staticClosure(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length > 0) {
    const file = stack.pop() ?? '';
    if (seen.has(file)) continue;
    seen.add(file);
    for (const m of code(readFileSync(join(ROOT, file), 'utf8'), file).matchAll(EDGE)) {
      const hit = resolveFrom(file, m[1] ?? '');
      if (hit !== null) stack.push(hit);
    }
  }
  return seen;
}
