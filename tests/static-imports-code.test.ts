/**
 * `code()` (tests/helpers/staticImports.ts) strips comments so a docs pin or a
 * static-import edge matches code, never a remark about it. It must strip
 * ONLY comments: the first regex took a `/*` inside a string — `'/technique/*'`,
 * `'store/**'` — for a comment start and dropped real code up to the next `*\/`
 * (adversarial review round 2), and the string-aware regex after it still
 * misread a regex literal holding a quote, a backtick or a `/*`, and JSX text
 * holding `//` (round 3), so a `.not.toMatch` pin over such a span passed
 * vacuously and an import edge in it went unseen. It now asks the TypeScript
 * parser where the literals are, and the file name picks the dialect.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { code } from './helpers/staticImports';
import { constValue } from './helpers/suiteCount';
import { entryKind, listDir } from './helpers/walk';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('code(): comments out, code in', () => {
  it('a "/*" or "//" inside a string is code, and the code after it stays', () => {
    const src = [
      "const route = '/technique/*';",
      'realCall();',
      'const glob = "store/**";',
      'otherCall();',
      "const end = '*/';",
      'const url = `https://matmind.test//x`;',
    ].join('\n');
    expect(code(src, 'x.ts')).toBe(src);
  });

  it('block and line comments go, wherever they sit', () => {
    expect(code('a(); /* gone */ b(); // gone too\nc();', 'x.ts')).toBe('a();  b(); \nc();');
    expect(code('/** doc\n * lines\n */\nexport const x = 1;', 'x.ts')).toBe(
      '\nexport const x = 1;',
    );
    expect(code('const t = `a${b /* gone */}c`; // gone\nd();', 'x.ts')).toBe(
      'const t = `a${b }c`; \nd();',
    );
  });

  it('a regex literal with an escaped slash is code, not a comment', () => {
    const src = 'const re = /\\/\\*[\\s\\S]*?\\*\\//g;\nkeep();';
    expect(code(src, 'x.ts')).toBe(src);
    const url = 'const host = /https?:\\/\\//;\nkeep();';
    expect(code(url, 'x.ts')).toBe(url);
  });

  // Adversarial review round 3: each input is valid TS, and code() must return it
  // with exactly its comments removed.
  it('a regex holding backticks, then a glob template: the call after them stays', () => {
    const src = 'const CODE_SPAN = /`[^`]*`/g;\nconst glob = `${dir}/*`;\nimportantCall();';
    expect(code(`${src}\n/* a comment */`, 'x.ts')).toBe(`${src}\n`);
  });

  it('a regex holding a quote: the comment after a later string goes', () => {
    const src = "const QUOTES = /['\"]/g; const s = 'a'; // it's here\nnext();";
    expect(code(src, 'x.ts')).toBe("const QUOTES = /['\"]/g; const s = 'a'; \nnext();");
  });

  it('a "/*" inside a regex character class starts no comment', () => {
    const src = 'const SLASH_OR_STAR = /[/*]/;\nimportantCall();';
    expect(code(`${src}\n/* a comment */`, 'x.ts')).toBe(`${src}\n`);
  });

  it('"//" and "/*" in JSX text are text; an apostrophe there swallows nothing', () => {
    const src = '<p>Tap // to skip /* or not */</p>;\nkeep();';
    expect(code(src, 'x.tsx')).toBe(src);
    const apostrophe = "<p>Don't stop</p>;\nconst after = 1; // gone\nkept();";
    expect(code(apostrophe, 'x.tsx')).toBe("<p>Don't stop</p>;\nconst after = 1; \nkept();");
  });

  it('the file name picks the dialect: a .ts generic arrow is no JSX tag', () => {
    const src = 'const id = <T>(x: T): T => x; // gone\nconst s = "//"; keep();';
    expect(code(src, 'x.ts')).toBe('const id = <T>(x: T): T => x; \nconst s = "//"; keep();');
  });

  it('CSS: comments go; quoted strings, url() and "//" stay', () => {
    const css =
      '.a { content: "/* not a comment */"; } /* gone */\n.b { background: url(https://x.test/a.png); }';
    expect(code(css, 'x.css')).toBe(
      '.a { content: "/* not a comment */"; } \n.b { background: url(https://x.test/a.png); }',
    );
    const url = ".c { background: url(a/*b*/c.png); } .d { content: '*/'; } // kept";
    expect(code(url, 'x.css')).toBe(url);
  });

  // Adversarial review round 4: a quoted url() is a string inside a function,
  // and an unterminated comment runs to the end of the sheet, as in a script.
  it('CSS: a quoted url() holding ")" ends at its own quote, so a comment after it still goes', () => {
    const css =
      '.a { background: url("x).png"); } /* .b { animation: spin 1s; } */ .c { content: "y"; }';
    expect(code(css, 'x.css')).toBe('.a { background: url("x).png"); }  .c { content: "y"; }');
    const svg =
      ".i { mask: url(\"data:image/svg+xml,<svg><path transform='rotate(45)'/></svg>\"); }\n/* :hover { color: red } */\n.j { content: 'z'; }";
    expect(code(svg, 'x.css')).not.toContain(':hover');
  });

  it('CSS: an unterminated comment runs to the end of the sheet', () => {
    expect(code('.a { color: red; } /* open\n.b { animation: x 1s; }', 'x.css')).toBe(
      '.a { color: red; } ',
    );
  });

  it('a file of no known dialect is refused', () => {
    expect(() => code('# notes // kept', 'notes.md')).toThrow(/dialect/);
  });

  it('in-repo: the ?nav=tonight test in tests/docs-contract.test.tsx survives', () => {
    const file = 'tests/docs-contract.test.tsx';
    const text = readFileSync(join(ROOT, file), 'utf8');
    const title = 'it("?nav=tonight: Today\'s drill card is its one writer outside the graph';
    expect(text).toContain(title);
    expect(code(text, file)).toContain(title);
  });
});

/**
 * The reference: every comment of a parsed file sits in the trivia before one of
 * its tokens (JSX text aside, which holds none), and trivia is only whitespace
 * and comments. An independent route to the same answer: `getChildren` walks
 * every token, where code() walks the literals.
 */
function referenceCode(text: string, file: string): string {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const isJsDoc = (node: ts.Node): boolean =>
    node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;
  const ranges: [number, number][] = [];
  const trivia = (from: number, to: number): void => {
    let i = from;
    while (i < to) {
      if (text.startsWith('//', i)) {
        const end = text.slice(i).search(/[\n\r\u2028\u2029]/);
        const j = end < 0 ? text.length : i + end;
        ranges.push([i, j]);
        i = j;
      } else if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i + 2);
        const j = end < 0 ? text.length : end + 2;
        ranges.push([i, j]);
        i = j;
      } else {
        i += 1;
      }
    }
  };
  const visit = (node: ts.Node): void => {
    const children = node.getChildren(source).filter((child) => !isJsDoc(child));
    if (children.length > 0) children.forEach(visit);
    else if (node.kind !== ts.SyntaxKind.JsxText) trivia(node.pos, node.getStart(source));
  };
  visit(source);
  let out = '';
  let at = 0;
  for (const [from, to] of ranges.sort((a, b) => a[0] - b[0])) {
    if (from < at) continue;
    out += text.slice(at, from);
    at = to;
  }
  return out + text.slice(at);
}

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const entry of listDir(join(ROOT, dir))) {
    const rel = `${dir}/${entry}`;
    const kind = entryKind(join(ROOT, rel));
    if (kind === null) continue;
    if (kind === 'dir') filesUnder(rel, out);
    else if (/\.[cm]?[jt]sx?$/.test(entry)) out.push(rel);
  }
  return out;
}

/**
 * Code with one comment in it, `@` standing for its text: a line comment after
 * code, on its own line, indented, before a CRLF, at the start of the file; a
 * block comment inline, over lines, a JSDoc one on a line and over lines, a
 * JSX one, a file header (adversarial review rounds 9 to 11).
 */
const LINE_SAMPLES = [
  'keep(); // @\nnext();',
  'keep();\n// @\nnext();',
  'keep();\n  // @\nnext();',
  'keep(); // @\r\nnext();',
  '// @\nkeep();\nnext();',
];
const BLOCK_SAMPLES = [
  'keep(); /* @ */ next();',
  'keep();\n/* @\n   too */\nnext();',
  'keep();\n/** @ */\nnext();',
  'keep();\n/** @\n * too */\nnext();',
  'keep(); {/* @ */} next();',
  '/* @ */\nkeep();\nnext();',
];
/**
 * Each sample's comment text: a word, and one holding a slash and a star — a
 * URL's host or a route's first segment cuts that one short (round 10), and a
 * stripper that stops at a star still takes the word out (round 11).
 */
const TEXTS = ['gone', 'gone/to*o'];
type CommentKind = 'line' | 'block';
const SAMPLES: readonly { readonly kind: CommentKind; readonly code: string }[] = [
  ...LINE_SAMPLES.map((code) => ({ kind: 'line' as const, code })),
  ...BLOCK_SAMPLES.map((code) => ({ kind: 'block' as const, code })),
].flatMap(({ kind, code }) => TEXTS.map((text) => ({ kind, code: code.replace('@', text) })));

/** A sample with its comment out, whitespace aside: a JSX comment may leave its braces. */
const STRIPPED = new Set(['keep();next();', 'keep();{}next();']);

/**
 * Comment-free code with slashes, stars and braces: a comment stripper leaves
 * it as it is, whitespace aside, so a pattern that changes it takes out
 * something else (round 9: a Markdown emphasis, a path's first folder, a
 * table's first column; round 10: a stylesheet's rule bodies, a copy string's
 * placeholders).
 */
const CONTROL = 'a = b / c * d * e;\nif (a) { f(g, h); }';

const squash = (text: string): string => text.split(/\s+/).join('');

/** How a cut takes text: a replace, with what it puts back, or a split, its pieces joined. */
type Cut = { readonly kind: 'replace'; readonly by: string } | { readonly kind: 'split' };

/**
 * What a pattern strips, judged by what it does, not how it is spelt (rounds
 * 8 to 16). Compiled with its flags, it cuts as the call does — a replace
 * puts back what it is handed (a string, written there or held by a plain
 * `const` of the file; anything else, a function replacer included, as
 * nothing), a split
 * joins its pieces (a captured separator stays among them) — over the whole
 * text or line by line, as `line.replace(re, '')` does. A stripper takes some
 * sample's comment out whole, and leaves every other sample as it was or with
 * its comment out whole: never part of a comment (a URL's host, a route's
 * first segment, a glob's base cut one short), never code. `CONTROL` stays as
 * it is. Whitespace is set aside throughout, so a stripper that also takes
 * whitespace out is one. 'block' when it takes a block comment out, 'line'
 * when only line comments; null when it strips none.
 */
function strips(
  source: string,
  flags: string,
  cut: Cut = { kind: 'replace', by: '' },
): CommentKind | null {
  let re: RegExp;
  try {
    re = new RegExp(source, flags.includes('g') ? flags : `${flags}g`);
  } catch {
    return null;
  }
  const apply = (text: string): string =>
    cut.kind === 'split' ? text.split(re).join('') : text.replace(re, cut.by);
  const passes: readonly ((text: string) => string)[] = [
    apply,
    (text) => text.split('\n').map(apply).join('\n'),
  ];
  let found: CommentKind | null = null;
  for (const strip of passes) {
    if (squash(strip(CONTROL)) !== squash(CONTROL)) continue;
    let kind: CommentKind | null = null;
    let clean = true;
    for (const sample of SAMPLES) {
      const out = squash(strip(sample.code));
      if (out === squash(sample.code)) continue;
      if (!STRIPPED.has(out)) {
        clean = false;
        break;
      }
      if (kind !== 'block') kind = sample.kind;
    }
    if (clean && kind !== null && found !== 'block') found = kind;
  }
  return found;
}

/** What cuts text with a pattern. */
const CUTS = new Set(['replace', 'replaceAll', 'split']);

const unwrap = (e: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(e) ||
  ts.isAsExpression(e) ||
  ts.isNonNullExpression(e) ||
  ts.isSatisfiesExpression(e) ||
  ts.isTypeAssertionExpression(e)
    ? unwrap(e.expression)
    : e;

/**
 * A cut, its pattern and how it cuts: `.replace` / `.replaceAll` / `.split`
 * — by name, by a string key (`s['replace']`) or in parentheses — or
 * `String.prototype.replace.call(text, re, by)` / `.apply(text, [re, by])`.
 */
function cutAt(call: ts.CallExpression): { pattern: ts.Expression; cut: Cut } | undefined {
  const method = (e: ts.Expression): string | undefined => {
    const x = unwrap(e);
    if (ts.isPropertyAccessExpression(x)) return x.name.text;
    if (!ts.isElementAccessExpression(x)) return undefined;
    const key = unwrap(x.argumentExpression);
    return ts.isStringLiteralLike(key) ? key.text : undefined;
  };
  const how = (name: string, by: ts.Expression | undefined): Cut =>
    name === 'split'
      ? { kind: 'split' }
      : { kind: 'replace', by: by === undefined ? '' : (stringOf(by) ?? '') };
  const callee = unwrap(call.expression);
  const direct = method(callee);
  if (direct !== undefined && CUTS.has(direct)) {
    const [pattern, by] = call.arguments;
    return pattern === undefined ? undefined : { pattern, cut: how(direct, by) };
  }
  if (!ts.isPropertyAccessExpression(callee)) return undefined;
  const via = callee.name.text;
  const inner = method(callee.expression);
  if ((via !== 'call' && via !== 'apply') || inner === undefined || !CUTS.has(inner))
    return undefined;
  if (via === 'call') {
    const [, pattern, by] = call.arguments;
    return pattern === undefined ? undefined : { pattern, cut: how(inner, by) };
  }
  const list = call.arguments[1] === undefined ? undefined : unwrap(call.arguments[1]);
  if (list === undefined || !ts.isArrayLiteralExpression(list)) return undefined;
  const [pattern, by] = list.elements;
  if (pattern === undefined || ts.isSpreadElement(pattern)) return undefined;
  return { pattern, cut: how(inner, by === undefined || ts.isSpreadElement(by) ? undefined : by) };
}

/** The text of a string, or of a template or `String.raw\`…\`` (raw) with no substitution. */
function literalText(e: ts.Expression): string | undefined {
  if (ts.isStringLiteralLike(e)) return e.text;
  if (
    ts.isTaggedTemplateExpression(e) &&
    e.tag.getText() === 'String.raw' &&
    ts.isNoSubstitutionTemplateLiteral(e.template)
  ) {
    return e.template.rawText ?? e.template.text;
  }
  return undefined;
}

/** A pattern's source and flags. */
interface Pattern {
  readonly source: string;
  readonly flags: string;
}

/** The value a plain `const` of the file holds under `name`, unless the read has been there. */
function held(name: ts.Identifier, seen: ReadonlySet<ts.Expression>): ts.Expression | undefined {
  const init = constValue(name.text, name);
  return init === null || seen.has(init) ? undefined : init;
}

/**
 * The pattern a cut is handed, as far as the guard reads it: a regex literal;
 * a `RegExp` of a string, a template or `String.raw` with no substitution, or
 * a regex; or a name a plain `const` of the same file holds one under
 * (scope-resolved by `constValue`), a `RegExp` of such a const or of its
 * `.source` included.
 * Consts are followed however many there are, and a cycle ends the read
 * (round 16: a bound of four steps dropped chains the guard had read).
 * Undefined for anything else, which is not followed.
 */
function patternOf(
  expr: ts.Expression,
  seen: ReadonlySet<ts.Expression> = new Set(),
): Pattern | undefined {
  const e = unwrap(expr);
  if (ts.isRegularExpressionLiteral(e)) {
    const close = e.text.lastIndexOf('/');
    return { source: e.text.slice(1, close), flags: e.text.slice(close + 1) };
  }
  if (ts.isIdentifier(e)) {
    const init = held(e, seen);
    return init === undefined ? undefined : patternOf(init, new Set([...seen, init]));
  }
  if (
    (ts.isNewExpression(e) || ts.isCallExpression(e)) &&
    ts.isIdentifier(e.expression) &&
    e.expression.text === 'RegExp'
  ) {
    const [first, second] = e.arguments ?? [];
    if (first === undefined) return undefined;
    const flags = second === undefined ? undefined : stringOf(second, seen);
    const text = stringOf(first, seen);
    if (text !== undefined) return { source: text, flags: flags ?? '' };
    // A regex copied keeps its flags unless others are given.
    const copied = patternOf(first, seen);
    return copied === undefined ? undefined : { ...copied, flags: flags ?? copied.flags };
  }
  return undefined;
}

/**
 * The string an expression is, as far as the guard reads it: written there
 * (a string, a template or `String.raw` with no substitution), cast or not,
 * held by a plain `const` of the same file (followed as `patternOf` follows
 * one), or a pattern's `.source` (round 15: a string const cast `as const`,
 * aliased or taken from a `.source` went unread).
 */
function stringOf(
  expr: ts.Expression,
  seen: ReadonlySet<ts.Expression> = new Set(),
): string | undefined {
  const e = unwrap(expr);
  const text = literalText(e);
  if (text !== undefined) return text;
  if (ts.isIdentifier(e)) {
    const init = held(e, seen);
    return init === undefined ? undefined : stringOf(init, new Set([...seen, init]));
  }
  if (ts.isPropertyAccessExpression(e) && e.name.text === 'source') {
    return patternOf(e.expression, seen)?.source;
  }
  return undefined;
}

/**
 * The lines of a test file that strip comments with a regex of their own: a
 * cut (`cutAt`: `.replace`, `.replaceAll`, `.split`, `String.prototype.replace`
 * `.call` / `.apply`) handed a pattern that strips comments as that cut cuts
 * (`strips`), written there or held by a plain `const` of the same file
 * (`patternOf`, `stringOf`). A pattern shaped like a comment stripper cut out
 * of a text that is no code (a URL) is flagged too: the guard cannot see what
 * the text is. Nothing else is followed:
 * a pattern that reaches a cut through an import, a property, a destructuring,
 * a test table, a loop, a parameter or a helper is not judged. Adversarial
 * review rounds 4 to 14 chased those routes, and every rule that followed one
 * either let a spelling of it slip or flagged a pattern that was only read; a
 * tripwire catches the ordinary form, a stripper written where it cuts, and
 * never flags a pattern that cuts nothing. Reading the text — a line filter, a
 * string cut (`split('//')`, `indexOf` and `slice`), a match read in place —
 * is out of scope too.
 */
function strippers(text: string, file: string): number[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const lines = new Set<number>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const found = cutAt(node);
      const pattern = found === undefined ? undefined : patternOf(found.pattern);
      if (
        found !== undefined &&
        pattern !== undefined &&
        strips(pattern.source, pattern.flags, found.cut) !== null
      ) {
        lines.add(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...lines].sort((a, b) => a - b);
}

describe('one comment stripper', () => {
  // Adversarial review rounds 5 and 6: two literal regex texts, then only a
  // `.replace` of a literal or a const, let every other spelling and route by.
  it.each<[string, string, number]>([
    [
      'any block-comment pattern',
      "a.replace(/\\/\\*[^]*?\\*\\//g, '');\nb.replace(/\\/\\*.*?\\*\\//gs, '');",
      2,
    ],
    [
      'a RegExp built from a string',
      "a.replace(new RegExp('/\\\\*[\\\\s\\\\S]*?\\\\*/', 'g'), '');",
      1,
    ],
    [
      'a RegExp built from a string const',
      "const SRC = '/\\\\*[\\\\s\\\\S]*?\\\\*/';\nconst RE = new RegExp(SRC, 'g');\ns.replace(RE, '');",
      1,
    ],
    ['a line-comment pattern, replaceAll', "a.replaceAll(/(^|[^:])\\/\\/.*$/gm, '$1');", 1],
    [
      'a line pattern spelt .+ or [\\s\\S]*?$',
      "a.replace(/\\/\\/.+$/gm, '');\nb.replace(/\\/\\/[\\s\\S]*?$/gm, '');",
      2,
    ],
    [
      'character classes for the slash and the star',
      "a.replace(/[/][*][\\s\\S]*?[*][/]/g, '');",
      1,
    ],
    [
      'the textbook C-comment regex, and a \\*+\\/ closer',
      "a.replace(/\\/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*\\//g, '');\nb.replace(/\\/\\*[\\s\\S]*?\\*+\\//g, '');",
      2,
    ],
    [
      'split and String.prototype.replace.call cut; a default, a property or an array reaches no cut in sight (not followed)',
      [
        "s.split(/\\/\\*[\\s\\S]*?\\*\\//).join('');",
        "const f = (s: string, re = /\\/\\*[\\s\\S]*?\\*\\//g) => s.replace(re, '');",
        'const P = { block: /\\/\\*[\\s\\S]*?\\*\\//g };',
        "for (const re of [/\\/\\*[\\s\\S]*?\\*\\//g]) out = out.replace(re, '');",
        "String.prototype.replace.call(s, /\\/\\*[\\s\\S]*?\\*\\//g, '');",
      ].join('\n'),
      2,
    ],
    // Round 7: more spellings of a line comment, and String.raw.
    [
      'a line pattern spelt \\/{2}, with a space, \\s or a group',
      [
        "a.replace(/\\/{2}.*$/gm, '');",
        "b.replace(/\\/\\/ .*$/gm, '');",
        "c.replace(/\\/\\/\\s.*$/gm, '');",
        "d.replace(/\\/\\/(.*)$/gm, '');",
      ].join('\n'),
      4,
    ],
    [
      'a RegExp of String.raw',
      'a.replace(new RegExp(String.raw`/\\*[\\s\\S]*?\\*/`, "g"), "");',
      1,
    ],
    // Round 8: judged by what a pattern does, every spelling of a line comment
    // that runs on to its line break is one; a URL or a glob is none.
    [
      'line patterns that take the line break too',
      [
        "a.replace(/^\\s*\\/\\/.*\\n?/gm, '');",
        "b.replace(/\\/\\/.*\\r?\\n/g, '');",
        "c.replace(/\\/\\/[^\\n]*(?:\\n|$)/g, '');",
        "d.replace(/\\/\\/.*(\\n|$)/g, '');",
        "e.replace(/\\/\\/.*$\\n?/gm, '');",
        "f.replace(/\\/\\/(?:.*)$/gm, '');",
        "g.replace(/\\/\\/ ?.*$/gm, '');",
      ].join('\n'),
      7,
    ],
    [
      'a String.raw const, and a string const shadowed later in the file',
      [
        'const BLOCK = String.raw`/\\*[\\s\\S]*?\\*/`;',
        "const a = s.replace(new RegExp(BLOCK, 'g'), '');",
        'function one(s: string): string {',
        "  const pattern = '/\\\\*[\\\\s\\\\S]*?\\\\*/';",
        "  return s.replace(new RegExp(pattern, 'g'), '');",
        '}',
        'function two(): RegExp {',
        "  const pattern = 'x';",
        '  return new RegExp(pattern);',
        '}',
      ].join('\n'),
      2,
    ],
    [
      'URL patterns are no strippers',
      [
        'const ABSOLUTE_URL = /^https?:\\/\\/.+/;',
        'const PROTOCOL_RELATIVE = /^\\/\\/.+/;',
        'const external = ABSOLUTE_URL.test(href) || PROTOCOL_RELATIVE.test(href);',
        "it.each([['a', /^https:\\/\\/.+$/]])('%s', () => {});",
      ].join('\n'),
      0,
    ],
    // Round 9: per-line patterns, JSDoc, a header, JSX, indented lines, CRLF,
    // and a RegExp of another pattern's `.source`.
    [
      'per-line, JSDoc, header, JSX, indented and CRLF strippers',
      [
        "a.split('\\n').map((l) => l.replace(/\\/\\/.*$/, ''));",
        "b.split('\\n').map((l) => l.replace(/\\s*\\/\\/.*$/, ''));",
        "c.replace(/\\/\\*\\*[\\s\\S]*?\\*\\//g, '');",
        "d.replace(/^\\/\\*[\\s\\S]*?\\*\\/\\s*/, '');",
        "e.replace(/\\{\\/\\*[\\s\\S]*?\\*\\/\\}/g, '');",
        "f.replace(/^[ \\t]+\\/\\/.*\\n/gm, '');",
        "g.replace(/\\/\\/.*\\r\\n/g, '');",
      ].join('\n'),
      7,
    ],
    [
      "a RegExp of a pattern const's .source",
      [
        'const LINE = /x/;',
        'const COMMENT = /\\/\\*[\\s\\S]*?\\*\\//;',
        "const out = s.replace(new RegExp(COMMENT.source, 'g'), '');",
      ].join('\n'),
      1,
    ],
    [
      'patterns that change comment-free code are no strippers (round 9)',
      [
        "md.replace(/\\*([^*]+)\\*/g, '$1');",
        "path.replace(/\\/.*/, '');",
        "table.replace(/ .*$/gm, '');",
      ].join('\n'),
      0,
    ],
    [
      'reading a comment in place, a URL, a glob, a scanner or a filter is no stripping',
      [
        '/\\{\\/\\* Screen[\\s\\S]*?\\*\\/\\}/.exec(s);',
        'expect(s).toMatch(/\\/\\/[^\\n]*\\n/);',
        'expect(s).toEqual(expect.stringMatching(/\\/\\/.*$/));',
        'assert.notMatch(s, /\\/\\*[\\s\\S]*?\\*\\//);',
        "href.replace(/^https?:\\/\\/[^/]+/, '');",
        "href.replace(/^https?:\\/\\/.*?\\//, '/');",
        "glob.replace(/\\/\\*\\*\\//g, '/');",
        "if (text.startsWith('//', i)) i += 2;",
        "if (!target.startsWith('//')) go(target);",
        "s.split('\\n').filter((l) => !/^\\s*\\/\\//.test(l));",
      ].join('\n'),
      0,
    ],
    // Round 10: a pattern that changes comment-free code, cuts a comment short
    // or takes code with it is none; one that also takes whitespace out is.
    [
      'patterns that cut a comment short, take code with it or change code are none',
      [
        "css.replace(/\\{[^}]*\\}/g, '\\n');",
        "copy.replace(/\\{[^}]+\\}/g, '');",
        "route.replace(/^\\/[^/]+/, '');",
        "href.replace(/^(?:https?:)?\\/\\/[^/]+/, '');",
        "glob.replace(/\\/\\*.*$/, '');",
        "it.each([['//cdn.test/a.js', /^\\/\\/.+$/]])('%s', (url, shape) => {",
        '  expect(url).toMatch(shape);',
        '});',
      ].join('\n'),
      0,
    ],
    [
      'strippers that take whitespace out too',
      [
        "a.replace(/\\/\\*[\\s\\S]*?\\*\\/|\\/\\/.*|\\s+/g, '');",
        "b.replace(/\\/\\*[\\s\\S]*?\\*\\/|\\s+/g, '');",
      ].join('\n'),
      2,
    ],
    // Round 11: a block stripper that stops at a star is one (rounds 11-14
    // followed table rows; the guard now reads only a cut's own pattern).
    [
      'block strippers that stop at a star; a table row a body cuts with is not followed',
      [
        "a.replace(/\\/\\*[^*]*\\*\\//g, '');",
        "b.replace(/\\/\\*[^*]*\\*+\\//g, '');",
        "c.replace(/\\/\\*[\\w\\s]*\\*\\//g, '');",
        "it.each([[src, /\\/\\*[\\s\\S]*?\\*\\//g]])('%s', { timeout: 5_000 }, (s, re) => expect(s.replace(re, '')).toBe(''));",
        "it.each([[src, /\\/\\*[\\s\\S]*?\\*\\//g]])('%s', stripsTo);",
      ].join('\n'),
      3,
    ],
    // Round 12: a pattern only read, in a table or exported, is none; at a cut,
    // a RegExp copy and a cast are read; a property, a loop and a conditional
    // are not followed (round 14).
    [
      'block patterns a table only reads, in any table shape: none',
      [
        "it.each([[CSS, /\\/\\*[\\s\\S]*?\\*\\//]])('%s', (file, re) => expect(read(file)).toMatch(re));",
        "it.each([['a /* b */', /\\/\\*[\\s\\S]*?\\*\\//g, 1]])('%s', (text, re, n) => expect(text.match(re)).toHaveLength(n));",
        "it.each([[CSS, /\\/\\*[\\s\\S]*?\\*\\//]])('%s', (file, re) => expect(read(file)).toMatch(re), 10_000);",
        "describe.each([[CSS, /\\/\\*[\\s\\S]*?\\*\\//]])('%s', (file, re) => {",
        "  it('keeps its comments', () => expect(read(file)).toMatch(re));",
        '});',
        "it.each([['a /* b */', /\\/\\*[\\s\\S]*?\\*\\//]] as const)('%s', (text, re) => expect(text).toMatch(re));",
        "it.each([{ text: 'a /* b */', re: /\\/\\*[\\s\\S]*?\\*\\// }])('$text', (row) => expect(row.text).toMatch(row.re));",
      ].join('\n'),
      0,
    ],
    [
      'a pattern only read, exported or not, is no stripper: only a cut is judged',
      [
        'export const BLOCK = /\\/\\*[\\s\\S]*?\\*\\//g;',
        'export const hasBlock = (s: string): boolean => s.search(BLOCK) !== -1;',
      ].join('\n'),
      0,
    ],
    [
      'a RegExp copy and a cast are read at the cut; a property, a loop, a conditional are not followed',
      [
        'const RE = { line: /\\/\\/.*$/gm };',
        "a.replace(RE.line, '');",
        "for (const re of [/\\/\\/.*$/gm]) b = b.replace(re, '');",
        "c.replace(new RegExp(/\\/\\/.*$/, 'gm'), '');",
        "d.replace(ok ? /\\/\\/.*$/gm : /x/, '');",
        'const LINE = /\\/\\/.*$/gm;',
        "e.replace(<RegExp>LINE, '');",
      ].join('\n'),
      2,
    ],
    [
      'line strippers written at the cut, held by a const, or cut by String.prototype.replace.call',
      [
        "a.replace(/\\/\\/.*$/gm, '');",
        'const LINE = /\\/\\/.*$/gm;',
        "b.replace(LINE, '');",
        "String.prototype.replace.call(c, /\\/\\/.*$/gm, '');",
      ].join('\n'),
      3,
    ],
    [
      'URL shapes read in any table form, an exported URL check, a glob base: none (round 11)',
      [
        'export const PROTOCOL_RELATIVE = /^\\/\\/.+/;',
        'export const external = (href: string): boolean => PROTOCOL_RELATIVE.test(href);',
        "const SHAPES: [string, RegExp][] = [['//cdn.test/a.js', /^\\/\\/.+$/]];",
        'const SHAPE = /^\\/\\/.+$/;',
        "const globBase = (glob: string): string => glob.replace(/\\/\\*\\*.*$/, '');",
        "it.each([{ url: '//cdn.test/a.js', shape: /^\\/\\/.+$/ }])('$url', ({ url, shape }) => {",
        '  expect(url).toMatch(shape);',
        '});',
        "it.each(SHAPES)('%s', (url, shape) => expect(url).toMatch(shape));",
        "it.each([['//cdn.test/a.js', SHAPE]])('%s', (url, shape) => expect(url).toMatch(shape));",
        "it.each([['//cdn.test/a.js', /^\\/\\/.+$/]] as const)('%s', (url, shape) => {",
        '  expect(url).toMatch(shape);',
        "  expect(url.split('/').at(-1)).toBe('a.js');",
        '});',
      ].join('\n'),
      0,
    ],
    // Round 13: tables, loop rows and objects reach no cut the guard reads
    // (round 14 narrowed it to a cut's own pattern).
    [
      'block patterns a table only reads, its body cutting with literals only: none',
      [
        "it.each([[CSS, /\\/\\*[\\s\\S]*?\\*\\//]])('%s', (file, re) => {",
        "  expect(read(file).replace(/\\r\\n/g, '\\n')).toMatch(re);",
        "  expect(read(file).split('\\n').length).toBeGreaterThan(1);",
        "  expect(read(file), file.split('/').at(-1)).toMatch(re);",
        '});',
        "describe.each([[CSS, /\\/\\*[\\s\\S]*?\\*\\//]])('%s', (file, re) => {",
        "  it(file.replace(/^src\\//, ''), () => expect(read(file)).toMatch(re));",
        '});',
        'const BLOCK = /\\/\\*[\\s\\S]*?\\*\\//;',
        "it.each([[CSS, BLOCK]])('%s', (file, re) => expect(read(file)).toMatch(re));",
      ].join('\n'),
      0,
    ],
    [
      'not followed: loop rows, destructured or read by property, and a shorthand property',
      [
        "const RULES: [RegExp, string][] = [[/\\/\\/.*$/gm, '']];",
        'for (const [re, by] of RULES) a = a.replace(re, by);',
        "for (const { re } of [{ re: /\\/\\/.*$/gm }]) b = b.replace(re, '');",
        "for (const rule of [{ re: /\\/\\/.*$/gm, by: '' }]) c = c.replace(rule.re, rule.by);",
        'const LINE = /\\/\\/.*$/gm;',
        'const COMMENTS = { LINE };',
        "d.replace(COMMENTS.LINE, '');",
      ].join('\n'),
      0,
    ],
    [
      'not followed: a nested, frozen or spread object, a spread array',
      [
        'const RE = Object.freeze({ comments: { line: /\\/\\/.*$/gm } });',
        "a.replace(RE.comments.line, '');",
        'const BASE = { line: /\\/\\/.*$/gm };',
        'const ALL = { ...BASE };',
        "b.replace(ALL['line'], '');",
        'const LINES = [/\\/\\/.*$/gm];',
        "for (const re of [...LINES]) c = c.replace(re, '');",
      ].join('\n'),
      0,
    ],
    // Round 15: string consts read through a cast, an alias and a `.source`;
    // cuts spelt with `.apply`, a string key or in parentheses; a cut that
    // puts the comment back, or a split that keeps it, strips nothing.
    [
      'a RegExp of a string const cast, aliased or taken from a .source',
      [
        "const SRC = '\\\\/\\\\/.*$' as const;",
        "a.replace(new RegExp(SRC, 'gm'), '');",
        'const ALIAS = SRC;',
        "b.replace(new RegExp(ALIAS, 'gm'), '');",
        'const LINE = /\\/\\/.*$/gm;',
        'const FROM = LINE.source;',
        "c.replace(new RegExp(FROM, 'gm'), '');",
        "d.replace(new RegExp(SRC as string, 'gm'), '');",
      ].join('\n'),
      4,
    ],
    [
      'cuts spelt with .apply, a string key or in parentheses',
      [
        "String.prototype.replace.apply(s, [/\\/\\/.*$/gm, '']);",
        "s['replace'](/\\/\\/.*$/gm, '');",
        "(s.replace)(/\\/\\/.*$/gm, '');",
      ].join('\n'),
      3,
    ],
    [
      'a cut that puts the comment back, or a split that keeps it, is none',
      [
        "src.replace(/\\/\\/\\s*(.*)$/gm, '// $1');",
        'src.split(/(\\/\\*[\\s\\S]*?\\*\\/)/);',
        "href.replace(/(\\/\\/[^/]+).*$/, '$1');",
      ].join('\n'),
      0,
    ],
    [
      'a const chain of any length: a .source const, its RegExp held and aliased (round 16)',
      [
        'const COMMENT = /\\/\\*[\\s\\S]*?\\*\\//;',
        'const SRC = COMMENT.source;',
        "const STRIP = new RegExp(SRC, 'g');",
        "a.replace(STRIP, '');",
        "const RE = new RegExp(COMMENT.source, 'g');",
        'const ALIAS = RE;',
        'const AGAIN = ALIAS;',
        "b.replace(AGAIN, '');",
      ].join('\n'),
      2,
    ],
    [
      'a cycle of consts ends the read; a replacement held by a const is read (round 16)',
      [
        'const A = B;',
        'const B = A;',
        "a.replace(new RegExp(A, 'g'), '');",
        "const MARK = '// $1';",
        'b.replace(/\\/\\/\\s*(.*)$/gm, MARK);',
        "const NOTHING = '';",
        'c.replace(/\\/\\*[\\s\\S]*?\\*\\//g, NOTHING);',
      ].join('\n'),
      1,
    ],
    [
      'not followed: a pattern a test table, a helper or a parameter hands to a cut',
      [
        "it.each([[src, /\\/\\*[\\s\\S]*?\\*\\//g]])('%s', (s, re) => expect(strip(s, re)).toBe(''));",
        "it.each([['a // b', /\\/\\/.*$/gm]])('%s', (s, re) => {",
        "  expect(s.replace(re, '')).toBe('a ');",
        '});',
        "const strip = (s: string, re: RegExp): string => s.replace(re, '');",
        'strip(src, /\\/\\/.*$/gm);',
      ].join('\n'),
      0,
    ],
  ])('strippers: %s', (_name, source, n) => {
    expect(strippers(source, 'x.test.ts')).toHaveLength(n);
  });

  it('a RegExp of a name reads the const that name resolves to, by scope (round 10)', () => {
    const source = [
      "const pattern = 'x';",
      'function one(s: string): string {',
      "  const pattern = '/\\\\*[\\\\s\\\\S]*?\\\\*/';",
      "  return s.replace(new RegExp(pattern, 'g'), '');",
      '}',
      'function two(): RegExp {',
      '  return new RegExp(pattern);',
      '}',
      "const three = (s: string): string => s.replace(new RegExp(LATER, 'g'), '');",
      "const LATER = '/\\\\*[\\\\s\\\\S]*?\\\\*/';",
    ].join('\n');
    // two() reads the module's 'x', not one()'s pattern; three() reads LATER, declared below it.
    expect(strippers(source, 'x.test.ts')).toEqual([4, 9]);
  });

  it('a pattern another module holds is not followed: only a cut and a const of its own file are read (round 14)', () => {
    const user = [
      "import { BLOCK, LINE_COMMENT } from './patterns';",
      "import * as P from './patterns';",
      "export const a = (s: string): string => s.replace(LINE_COMMENT, '');",
      "export const b = (s: string): string => s.replace(P.BLOCK, '');",
      "export const c = (s: string): string => s.replace(new RegExp(BLOCK.source, 'g'), '');",
      "export const d = (s: string): string => s.replace(/\\/\\*[\\s\\S]*?\\*\\//g, '');",
    ].join('\n');
    expect(strippers(user, 'x.test.ts')).toEqual([6]);
  });

  it('no test strips comments with a regex of its own: each goes through code() (adversarial review rounds 4-20)', () => {
    // A tripwire for regexes that strip comments, judged by what they do at
    // a cut, written there or held by a plain const of the file; every other
    // route (an import, a property, a destructuring, a table, a loop, a
    // parameter, a helper, a pattern built at run time) is not followed, and
    // reading the text (a line filter, a string cut, a match read in place)
    // is out of its scope.
    const offenders = filesUnder('tests')
      .filter((file) => file !== 'tests/helpers/staticImports.ts')
      .flatMap((file) =>
        strippers(readFileSync(join(ROOT, file), 'utf8'), file).map((line) => `${file}:${line}`),
      );
    expect(offenders).toEqual([]);
  });
});

describe('code() against the parser, over the repository', () => {
  it('every script file (.ts, .tsx, .mjs, .js, …) under src/, scripts/ and tests/: the same text', () => {
    const differ: string[] = [];
    const files = ['src', 'scripts', 'tests'].flatMap((dir) => filesUnder(dir));
    expect(files.length).toBeGreaterThan(300);
    for (const file of files) {
      const text = readFileSync(join(ROOT, file), 'utf8');
      if (code(text, file) !== referenceCode(text, file)) differ.push(file);
    }
    expect(differ).toEqual([]);
  }, 60_000);
});
