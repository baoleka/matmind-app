/**
 * The guide's "**Verification**: N unit tests" claim, checked against the
 * suite without running it (Phase 4 follow-up B-docs-tests round 1; the
 * parsed count since the 2026-10-09 tooling round).
 *
 * A test cannot ask vitest how many tests the whole run has, so the check
 * works from a pin and a delta:
 *
 * - The pin is two numbers taken at the same commit: the count `npm test`
 *   printed, and the static count `countTests` gave over every test file
 *   (`SuitePin.sites`).
 * - Now, the suite is estimated as the pinned count plus however many tests
 *   the static count gained (or lost) since.
 * - The guide's N is read to a grain of 50, the same 50-wide bucket as the
 *   estimate, so it only has to change when the suite crosses a multiple of 50.
 *
 * The static count parses each file with the TypeScript compiler, so comments,
 * strings and template literals are the real scanner's (the regex it replaced
 * ran after a comment stripper that took a `'/technique/*'` or `'store/**'`
 * string for a comment and dropped every test up to the next comment end),
 * and it counts what vitest runs:
 *
 * - `it(` / `test(`: one each, as do `.concurrent` / `.sequential` / `.fails`
 *   (and `.only`, which `uncountable` keeps out of the suite); `.skip` /
 *   `.todo`: none. Only vitest's: a name bound by anything but vitest's import
 *   (a local `test` helper, an `it` parameter) is no test API (adversarial
 *   review round 4). A chain is read whole, its modifiers and its curried steps
 *   alike (`it.concurrent.each(table)`, `it.skipIf(c).each(table)`; a skip
 *   anywhere, as in `describe.skip.each(table)`, runs nothing). `.skipIf(c)` /
 *   `.runIf(c)` run, since the guide counts the owner's run, where the seed
 *   files they wait for exist.
 * - `.each(table)` / `.for(table)`: one per row of the table, when the table is
 *   an array literal, inline or a `const` of an enclosing scope that no other
 *   binding of the name on the way shadows (a `let`, a destructuring, a loop or
 *   catch variable, a parameter, a function, a class, an import). Spreads,
 *   `.map(…)`, `as const` and `Object.keys / values / entries` of an object
 *   literal are followed.
 * - `describe(…)` (and its alias `suite`): the tests of its body, times the
 *   rows of its tables; a `for (… of table)`, a `for (… in object)`, a
 *   `table.forEach(…)` or a `table.map(…)` around tests: the rows (the
 *   object's properties) times the tests of the body.
 *
 * What only a run can size counts once: a table computed at run time (a
 * directory listing, a `.filter(…)`, a name another binding shadows), a classic
 * `for (;;)` loop, the tests a helper function of the file declares (once,
 * however many times it is called, never included). (A `var`'s hoisting out of
 * a nested block is not followed: lint forbids `var`.) At the 2026-10-09
 * re-pins that was two directory-listing tables in
 * tests/graph-store-slices.test.ts (40 tests, counted as 2): rows added there
 * stay invisible until the next re-pin. So the estimate is exact for
 * everything above, and what counts once is inexact either way: the rows a
 * run adds go unseen (a lower bound), and a table that turns out empty, a loop
 * that never turns or a helper never called counts a test that never runs (an
 * upper one; none in the suite) (adversarial review rounds 5 and 6).
 *
 * What the count would never see, or a run that skips tests, fails the docs
 * contract instead (`uncountable`, over every script file of the repository,
 * adversarial review rounds 2 to 21 — a tripwire for the routes found so far,
 * not a proof): a test API declared under a name it does
 * not read (a fixture `test.extend`, a renamed, namespace or default import,
 * an alias, a re-export, vitest loaded at run time), one imported outside a
 * `.test` file (only those are counted) and a committed `.only` (vitest then
 * skips the file's other tests). The first check held a literal count whose
 * window never moved (120 added tests still passed); the call-site regex after
 * it saw neither table rows nor the tests such a string hid: 520 of the 3387
 * tests at acbadf1.
 */
import ts from 'typescript';

/** A count rounded down to a multiple of 50: the grain the guide is read to. */
export const floor50 = (n: number): number => Math.floor(n / 50) * 50;

/** vitest's test APIs: one test per declaration. */
const TEST_APIS = new Set(['it', 'test']);
/** vitest's group APIs: the tests of the body. */
const SUITE_APIS = new Set(['describe', 'suite']);
/** `it.<m>` / `describe.<m>`: what runs is unchanged (`.only` aside: see `uncountable`). */
const MODIFIERS = new Set(['only', 'concurrent', 'sequential', 'fails', 'shuffle']);
/** `it.<m>` / `describe.<m>`: nothing runs. */
const NOTHING = new Set(['skip', 'todo']);
/** `it.<m>(cond)`: runs, where the guide is counted. */
const CONDITIONAL = new Set(['skipIf', 'runIf']);
/** `it.<m>(table)`: one per row. */
const TABLES = new Set(['each', 'for']);
/** Deep enough for every real chain of consts; a cycle ends here as "unknown". */
const MAX_DEPTH = 8;

/** A call that declares tests, read from its callee back to the API's name. */
interface Declaration {
  /** The name the chain starts from: `it`, `test`, `describe` or `suite`. */
  readonly api: ts.Identifier;
  /** A `.skip` / `.todo` anywhere in the chain: nothing runs. */
  readonly skipped: boolean;
  /** A `.only` anywhere in the chain. */
  readonly only: boolean;
  /** Each `.each` / `.for` table on the way; null for a tagged-template one. */
  readonly tables: readonly (ts.Expression | null)[];
}

/**
 * `call` as the call that declares tests — `it(…)`, `it.concurrent(…)`,
 * `it.each(table)(…)`, `it.skipIf(c).each(table)(…)`, `describe.skip(…)`,
 * `it.each\`…\`(…)` — or null when it is none: another call, or a step inside
 * such a chain (`it.each(table)` alone declares nothing).
 */
function declaration(call: ts.CallExpression): Declaration | null {
  let skipped = false;
  let only = false;
  const tables: (ts.Expression | null)[] = [];
  let e: ts.Expression = call.expression;
  for (;;) {
    if (ts.isIdentifier(e)) {
      const isApi = (TEST_APIS.has(e.text) || SUITE_APIS.has(e.text)) && isApiBinding(e);
      return isApi ? { api: e, skipped, only, tables } : null;
    }
    if (ts.isPropertyAccessExpression(e)) {
      const member = e.name.text;
      if (NOTHING.has(member)) skipped = true;
      else if (MODIFIERS.has(member)) only ||= member === 'only';
      else return null;
      e = e.expression;
    } else if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) {
      const member = e.expression.name.text;
      if (TABLES.has(member)) tables.push(e.arguments[0] ?? null);
      else if (!CONDITIONAL.has(member)) return null;
      e = e.expression.expression;
    } else if (
      ts.isTaggedTemplateExpression(e) &&
      ts.isPropertyAccessExpression(e.tag) &&
      TABLES.has(e.tag.name.text)
    ) {
      tables.push(null);
      e = e.tag.expression;
    } else {
      return null;
    }
  }
}

/**
 * `x as const`, `(x)`, `x satisfies T`, `x!`, `<T>x` → x; `(a, x)` → x too, a
 * comma expression's value being its last element.
 */
function bare(expr: ts.Expression): ts.Expression {
  let e = expr;
  for (;;) {
    if (
      ts.isAsExpression(e) ||
      ts.isSatisfiesExpression(e) ||
      ts.isParenthesizedExpression(e) ||
      ts.isNonNullExpression(e) ||
      ts.isTypeAssertionExpression(e)
    ) {
      e = e.expression;
    } else if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.CommaToken) {
      e = e.right;
    } else {
      return e;
    }
  }
}

/** Whether a binding name (an identifier or a destructuring pattern) binds `name`. */
function binds(binding: ts.BindingName, name: string): boolean {
  if (ts.isIdentifier(binding)) return binding.text === name;
  return binding.elements.some(
    (element) => !ts.isOmittedExpression(element) && binds(element.name, name),
  );
}

/** What binds a name in one scope. */
type Binding =
  /** A plain `const <name> = …`: its initializer (null without one). */
  | { readonly kind: 'const'; readonly init: ts.Expression | null }
  /** vitest's test API, imported straight from 'vitest' under its own name. */
  | { readonly kind: 'vitest' }
  /** Anything else, whose value only a run knows. */
  | { readonly kind: 'other' };

const OTHER: Binding = { kind: 'other' };
const VITEST: Binding = { kind: 'vitest' };

/** How an import declaration binds `name` (default, namespace or named), if it does. */
function importBinding(statement: ts.ImportDeclaration, name: string): Binding | undefined {
  const clause = statement.importClause;
  if (clause === undefined) return undefined;
  if (clause.name?.text === name) return OTHER;
  const named = clause.namedBindings;
  if (named === undefined) return undefined;
  if (ts.isNamespaceImport(named)) return named.name.text === name ? OTHER : undefined;
  const element = named.elements.find((e) => e.name.text === name);
  if (element === undefined) return undefined;
  const from = statement.moduleSpecifier;
  const own = (element.propertyName ?? element.name).text === name;
  const api = TEST_APIS.has(name) || SUITE_APIS.has(name);
  return ts.isStringLiteral(from) && from.text === 'vitest' && own && api ? VITEST : OTHER;
}

/**
 * How `scope` itself binds `name`: a plain `const <name> = …` statement (its
 * initializer), vitest's own import of a test API, or any other binding — a
 * `let` or `var`, a destructuring, a loop or catch variable, a parameter, a
 * function, a class, an enum, another import — whose value only a run knows;
 * undefined when it binds no `name`.
 */
function bindingIn(scope: ts.Node, name: string): Binding | undefined {
  if (ts.isForOfStatement(scope) || ts.isForInStatement(scope) || ts.isForStatement(scope)) {
    const init = scope.initializer;
    const bound =
      init !== undefined &&
      ts.isVariableDeclarationList(init) &&
      init.declarations.some((declaration) => binds(declaration.name, name));
    return bound ? OTHER : undefined;
  }
  if (ts.isFunctionLike(scope)) {
    const own = ts.isFunctionExpression(scope) && scope.name?.text === name;
    return own || scope.parameters.some((p) => binds(p.name, name)) ? OTHER : undefined;
  }
  if (ts.isCatchClause(scope)) {
    const variable = scope.variableDeclaration;
    return variable !== undefined && binds(variable.name, name) ? OTHER : undefined;
  }
  const statements =
    ts.isSourceFile(scope) || ts.isBlock(scope) || ts.isModuleBlock(scope)
      ? scope.statements
      : ts.isCaseBlock(scope)
        ? scope.clauses.flatMap((clause) => [...clause.statements])
        : [];
  for (const statement of statements) {
    if (ts.isVariableStatement(statement)) {
      const list = statement.declarationList;
      const isConst = (list.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const;
      for (const declaration of list.declarations) {
        if (!binds(declaration.name, name)) continue;
        return isConst && ts.isIdentifier(declaration.name)
          ? { kind: 'const', init: declaration.initializer ?? null }
          : OTHER;
      }
    } else if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      return OTHER;
    } else if (ts.isImportDeclaration(statement)) {
      const binding = importBinding(statement, name);
      if (binding !== undefined) return binding;
    }
  }
  return undefined;
}

/**
 * What `name` refers to where `from` reads it: the nearest enclosing scope
 * that binds it decides (adversarial review rounds 2 and 3: an outer const of
 * the same name used to be read instead); undefined when nothing does.
 */
function bindingOf(name: string, from: ts.Node): Binding | undefined {
  for (let scope: ts.Node | undefined = from.parent; scope !== undefined; scope = scope.parent) {
    const binding = bindingIn(scope, name);
    if (binding !== undefined) return binding;
  }
  return undefined;
}

/**
 * The initializer of the plain `const <name> = …` that `from` sees, or null
 * (the stripper guard in tests/static-imports-code.test.ts and the listing
 * guard in tests/docs-contract.test.tsx read it too).
 */
export function constValue(name: string, from: ts.Node): ts.Expression | null {
  const binding = bindingOf(name, from);
  return binding?.kind === 'const' ? binding.init : null;
}

/**
 * Whether an API name is vitest's API where it is read: imported from 'vitest'
 * under its own name, or bound by nothing (the bare sources the count's own
 * tests feed it). A local `test` helper or an `it` parameter is not
 * (adversarial review round 4: the count matched the name and counted them).
 */
function isApiBinding(id: ts.Identifier): boolean {
  const binding = bindingOf(id.text, id);
  return binding === undefined || binding.kind === 'vitest';
}

/** The properties of an object literal (or a const holding one); null with a spread. */
function properties(expr: ts.Expression, depth = 0): number | null {
  if (depth > MAX_DEPTH) return null;
  const e = bare(expr);
  if (ts.isIdentifier(e)) {
    const value = constValue(e.text, e);
    return value === null ? null : properties(value, depth + 1);
  }
  if (!ts.isObjectLiteralExpression(e)) return null;
  return e.properties.some(ts.isSpreadAssignment) ? null : e.properties.length;
}

/** The rows of a test table, or null when only running it would tell. */
function rows(expr: ts.Expression, depth = 0): number | null {
  if (depth > MAX_DEPTH) return null;
  const e = bare(expr);
  if (ts.isArrayLiteralExpression(e)) {
    let n = 0;
    for (const element of e.elements) {
      if (ts.isOmittedExpression(element)) continue;
      if (!ts.isSpreadElement(element)) {
        n += 1;
        continue;
      }
      const spread = rows(element.expression, depth + 1);
      if (spread === null) return null;
      n += spread;
    }
    return n;
  }
  if (ts.isIdentifier(e)) {
    const value = constValue(e.text, e);
    return value === null ? null : rows(value, depth + 1);
  }
  if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) {
    const method = e.expression.name.text;
    const target = e.expression.expression;
    // `.map(f)` keeps the length.
    if (method === 'map') return rows(target, depth + 1);
    // `Object.keys / values / entries` of an object literal: a row per property.
    const arg = e.arguments[0];
    if (
      ts.isIdentifier(target) &&
      target.text === 'Object' &&
      (method === 'keys' || method === 'values' || method === 'entries') &&
      arg !== undefined
    ) {
      return properties(arg, depth + 1);
    }
  }
  return null;
}

/** `rows × tests`, a table only a run can size counted once. */
const times = (n: number | null, tests: number): number => (n ?? 1) * tests;

/** The tests a call's arguments declare (a `describe` body, a `forEach` callback). */
const inArguments = (call: ts.CallExpression): number =>
  call.arguments.reduce((sum, arg) => sum + count(arg), 0);

/** What one call contributes, or null when it is no test API (its children are counted). */
function callTests(call: ts.CallExpression): number | null {
  const found = declaration(call);
  if (found !== null) {
    if (found.skipped) return 0;
    const tests = TEST_APIS.has(found.api.text) ? 1 : inArguments(call);
    return found.tables.reduce(
      (total, table) => times(table === null ? null : rows(table), total),
      tests,
    );
  }
  // `table.forEach((row) => { it(…) })`, `table.map((row) => it(…))`
  if (
    ts.isPropertyAccessExpression(call.expression) &&
    (call.expression.name.text === 'forEach' || call.expression.name.text === 'map')
  ) {
    const tests = inArguments(call);
    if (tests > 0) return times(rows(call.expression.expression), tests);
  }
  return null;
}

/** The tests `node` declares, as vitest would collect them. */
function count(node: ts.Node): number {
  if (ts.isCallExpression(node)) {
    const tests = callTests(node);
    if (tests !== null) return tests;
  } else if (ts.isForOfStatement(node)) {
    const tests = count(node.statement);
    return tests === 0 ? 0 : times(rows(node.expression), tests);
  } else if (ts.isForInStatement(node)) {
    const tests = count(node.statement);
    return tests === 0 ? 0 : times(properties(node.expression), tests);
  }
  let total = 0;
  ts.forEachChild(node, (child) => {
    total += count(child);
  });
  return total;
}

/** The script dialect of a file name: TSX, JSX, JS (.js / .mjs / .cjs) or TS. */
function scriptKind(fileName: string): ts.ScriptKind {
  if (fileName.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (fileName.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(fileName)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

const parse = (source: string, fileName: string): ts.SourceFile =>
  ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, scriptKind(fileName));

/**
 * The tests a test file declares, read from its parsed source (see the
 * header): `fileName` only picks the dialect (`.tsx`, `.ts`, …).
 */
export function countTests(source: string, fileName = 'probe.test.ts'): number {
  return count(parse(source, fileName));
}

/** Whether `id` names a binding in scope: not a member name or key, nor the import itself. */
function isReference(id: ts.Identifier): boolean {
  const parent = id.parent;
  if (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)) {
    return false;
  }
  if (ts.isBindingElement(parent)) return parent.propertyName !== id;
  if (ts.isQualifiedName(parent)) return parent.right !== id;
  if (ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) {
    return parent.label !== id;
  }
  if (
    ts.isPropertyAccessExpression(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isPropertySignature(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isMethodSignature(parent) ||
    ts.isAccessor(parent) ||
    ts.isEnumMember(parent) ||
    ts.isJsxAttribute(parent)
  ) {
    return parent.name !== id;
  }
  return true;
}

/** Inside `typeof x` in a type: no use at run time. */
function inTypeQuery(id: ts.Identifier): boolean {
  let node: ts.Node = id;
  while (ts.isQualifiedName(node.parent)) node = node.parent;
  return ts.isTypeQueryNode(node.parent);
}

/**
 * vitest's exports that reach a suite to declare tests in, besides its API
 * (adversarial review round 5: `TestRunner.getCurrentSuite().test(…)`): its
 * runner classes. Checked against vitest 4.1's exports — the rest are hooks,
 * `expect`, `vi`, utilities or types, which declare no test (round 6: a
 * closed list of the allowed ones refused them).
 */
const VITEST_RUNNERS = new Set(['TestRunner', 'BenchmarkRunner']);

/**
 * A module that declares tests other than 'vitest' itself: every vitest
 * subpath but `vitest/config` (`vitest/runners`, `vitest/suite` and
 * `vitest/internal/*` reach the runner; any other is unusual in a test and
 * cheaper to refuse than to review: adversarial review round 7), the runner
 * vitest re-exports its API from (`@vitest/runner`), or either reached by a
 * path into node_modules (round 6). The other `@vitest/*` packages
 * (`@vitest/spy`, …) declare none.
 */
const runnerModule = (spec: string): boolean =>
  (spec.startsWith('vitest/') && spec !== 'vitest/config') ||
  /^@vitest\/runner(?:\/|$)/.test(spec) ||
  /(?:^|\/)node_modules\/(?:vitest|@vitest\/runner)(?:\/|$)/.test(spec);

/** Another test file's module: importing or loading it runs its tests again, uncounted (round 7). */
const testModule = (spec: string): boolean => /\.(?:test|spec)(?:\.[cm]?[jt]sx?)?$/.test(spec);

/**
 * A query that loads a module as text or a URL, none of its code run: Vite's
 * own test, `raw` or `url` a whole key (`?raw`, `?t=1&url`; not `?raw=0`,
 * adversarial review round 11).
 */
const NO_CODE_QUERY = /[?&](?:raw|url)(?:&|$)/;

/**
 * Whether a module name loads another test file's code: `testModule` with a
 * query or a fragment left out (`?t=…` only busts the cache, `#x` names
 * nothing), unless what follows the name loads no code — Vite's test, over
 * the whole suffix: `?raw#x` runs the code, `#y?raw` loads text. Adversarial
 * review rounds 10, 12 and 13: a query, then a fragment, hid the name, and
 * splitting the fragment off first misread Vite.
 */
function loadsTestModule(spec: string): boolean {
  const cut = suffixAt(spec);
  if (cut === -1) return testModule(spec);
  return !NO_CODE_QUERY.test(spec.slice(cut)) && testModule(spec.slice(0, cut));
}

/**
 * Where a module name's query or fragment starts, or -1: a leading `#` is a
 * subpath import's name (`#tests/x.test.ts`), not a fragment.
 */
function suffixAt(spec: string): number {
  const at = spec.slice(1).search(/[?#]/);
  return at === -1 ? -1 : at + 1;
}

/** Stands for a template's substitution: no module name holds it. */
const HOLE = '\u0000';

/**
 * Whether a template may load another test file's code: its literal text,
 * each substitution a hole that may hold anything (so whatever follows one is
 * left open), names one before a query (`./shared.test.${ext}`,
 * `./${name}.test.ts?t=${Date.now()}`, `./${name}.test.ts${query}`), unless
 * the query loads no code. Adversarial review round 10: only a literal part
 * that ENDED on the name was read, so a name before a substitution slipped.
 */
function templateLoadsTestModule(spec: ts.TemplateExpression): boolean {
  const text = spec.head.text + spec.templateSpans.map((span) => HOLE + span.literal.text).join('');
  const cut = suffixAt(text);
  if (cut !== -1 && NO_CODE_QUERY.test(text.slice(cut))) return false;
  const path = cut === -1 ? text : text.slice(0, cut);
  // A name that ends on another kind of file after its last hole (`case.test${n}.json`) is none.
  const tail = path.slice(path.lastIndexOf(HOLE) + 1);
  if (path.includes(HOLE) && /\.[A-Za-z0-9]+$/.test(tail) && !/\.[cm]?[jt]sx?$/.test(tail)) {
    return false;
  }
  return new RegExp(`\\.(?:test|spec)(?:\\.[cm]?[jt]sx?)?(?:$|\\.?${HOLE})`).test(path);
}

const declaringModule = (spec: string): boolean => spec === 'vitest' || runnerModule(spec);

/** `export type { … } from`, `export { type A, type B } from`, `export type * from`: types only. */
function typeOnlyExport(statement: ts.ExportDeclaration): boolean {
  const clause = statement.exportClause;
  return (
    statement.isTypeOnly ||
    (clause !== undefined &&
      ts.isNamedExports(clause) &&
      clause.elements.every((e) => e.isTypeOnly))
  );
}

/** `import type { … }` or `import { type A, type B }`: types only. */
function typeOnlyImport(clause: ts.ImportClause): boolean {
  const named = clause.namedBindings;
  return (
    clause.isTypeOnly ||
    (clause.name === undefined &&
      named !== undefined &&
      ts.isNamedImports(named) &&
      named.elements.every((e) => e.isTypeOnly))
  );
}

/** A template whose fixed head is a path (`../store/${name}.ts`): never a bare vitest module. */
const pathTemplate = (spec: ts.Expression): boolean =>
  ts.isTemplateExpression(spec) && /^\.{0,2}\//.test(spec.head.text);

/**
 * The sides an expression's value may be, read for fs or a require function:
 * both of `a ?? b` and `a || b`, the two branches of `c ? a : b`, and the right
 * of `a && b` (its left is its value only when falsy, and neither is ever
 * falsy); null for any other expression.
 */
export function sidesOf(e: ts.Expression): readonly ts.Expression[] | null {
  if (ts.isConditionalExpression(e)) return [e.whenTrue, e.whenFalse];
  if (!ts.isBinaryExpression(e)) return null;
  const op = e.operatorToken.kind;
  if (op === ts.SyntaxKind.AmpersandAmpersandToken) return [e.right];
  return op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken
    ? [e.left, e.right]
    : null;
}

/** An assignment that binds its target: `=`, `??=`, `||=`, `&&=`. */
const ASSIGNS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
]);

/**
 * A call that makes a require function: `createRequire(…)` under any name
 * `makers` holds (its own, or one it was imported as), `module.createRequire(…)`,
 * the call and its callee each cast (`as NodeRequire`) or parenthesised.
 */
export const makesRequire = (expr: ts.Expression, makers: ReadonlySet<string>): boolean => {
  const e = bare(expr);
  if (!ts.isCallExpression(e)) return false;
  const callee = bare(e.expression);
  return (
    (ts.isIdentifier(callee) && makers.has(callee.text)) ||
    (ts.isPropertyAccessExpression(callee) && callee.name.text === 'createRequire')
  );
};

/**
 * Whether a call's callee is a require function, cast or parenthesised:
 * `require`, a name `requireNames` holds, or a `createRequire(…)` called in
 * place. `loadedModule` and the listing guard both read it (round 18).
 */
export function isRequireCallee(callee: ts.Expression, names: RequireNames): boolean {
  const e = bare(callee);
  return (
    (ts.isIdentifier(e) && (e.text === 'require' || names.requires.has(e.text))) ||
    makesRequire(e, names.makers)
  );
}

/** The require functions a file holds (`requireNames`). */
export interface RequireNames {
  /** The names `node:module`'s `createRequire` goes by in the file. */
  readonly makers: ReadonlySet<string>;
  /** The names a require function was given (`require` itself aside). */
  readonly requires: ReadonlySet<string>;
}

/**
 * The require functions a file holds, for `uncountable` and the listing guard
 * (tests/docs-contract.test.tsx) alike: `createRequire` imported from
 * `node:module` under any name, aliased (`const make = createRequire`, an
 * assignment, a namespace's `mod.createRequire`, a destructuring
 * `{ createRequire: make }` from anything, at any depth of a declaration's or
 * an assignment's pattern: an array's, a for-of target's, a default's), and
 * the names a require function was given — a `createRequire(…)` declared or
 * assigned (`=`, `??=`, `||=`, `&&=`), or an alias of `require` or of another
 * such name, the value read on either side of `??`, `||` or `?:` and on the
 * right of `&&` (`sidesOf`) (adversarial review rounds 8 to 10; round 17: the
 * listing guard read fewer; round 19: an alias of `require` went unread;
 * rounds 19-20: an assignment destructuring; round 21: the sides). An awaited
 * one is not read: `createRequire` is synchronous. Names are matched
 * across the file, not by scope: a function of the file that shares the name
 * of a require function (`require` itself, a `createRequire(…)` result or an
 * alias) reads as one. Every route names `createRequire` or `require`, so a
 * file that names neither skips the walks (round 18: they slowed the listing
 * guard's scan of every test file).
 */
export function requireNames(file: ts.SourceFile): RequireNames {
  // `createRequire` under the names it was imported as (node:module).
  const makers = new Set(['createRequire']);
  if (!/\brequire\b|createRequire/.test(file.text)) return { makers, requires: new Set() };
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (!/^(?:node:)?module$/.test(statement.moduleSpecifier.text)) continue;
    const named = statement.importClause?.namedBindings;
    if (named === undefined || !ts.isNamedImports(named)) continue;
    for (const element of named.elements) {
      if ((element.propertyName ?? element.name).text === 'createRequire') {
        makers.add(element.name.text);
      }
    }
  }
  // createRequire itself aliased: `const make = createRequire` (round 9), an
  // assignment, `mod.createRequire` off a namespace, `{ createRequire: make }`
  // destructured from anything at any depth of a declaration (round 10) or an
  // assignment (rounds 19-20, review round 1).
  const isMaker = (e: ts.Expression): boolean => {
    const value = bare(e);
    return (
      (ts.isIdentifier(value) && makers.has(value.text)) ||
      (ts.isPropertyAccessExpression(value) && value.name.text === 'createRequire')
    );
  };
  /** A pattern's target without its default: `make = fallback` → make. */
  const withoutDefault = (e: ts.Expression): ts.Expression => {
    const value = bare(e);
    return ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.EqualsToken
      ? bare(value.left)
      : value;
  };
  /**
   * `({ createRequire: make } = mod)`: the names an assignment destructuring
   * gives `createRequire`, at every level of its object and array patterns (a
   * default, a spread element included), as a declaration's binding elements
   * are read (review round 1: an array pattern, or one inside an object, went
   * unread).
   */
  const destructuredMakers = (target: ts.Expression): void => {
    const pattern = withoutDefault(target);
    if (ts.isArrayLiteralExpression(pattern)) {
      for (const element of pattern.elements) {
        destructuredMakers(ts.isSpreadElement(element) ? element.expression : element);
      }
      return;
    }
    if (!ts.isObjectLiteralExpression(pattern)) return;
    for (const property of pattern.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      const value = withoutDefault(property.initializer);
      const named = ts.isIdentifier(property.name) && property.name.text === 'createRequire';
      if (named && ts.isIdentifier(value)) makers.add(value.text);
      else destructuredMakers(value);
    }
  };
  /** An object or array pattern on the left of `=`. */
  const isPattern = (e: ts.Expression): boolean => {
    const target = bare(e);
    return ts.isObjectLiteralExpression(target) || ts.isArrayLiteralExpression(target);
  };
  const aliasMakers = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      if (ts.isIdentifier(node.name) && isMaker(node.initializer)) makers.add(node.name.text);
    } else if (
      ts.isBinaryExpression(node) &&
      ASSIGNS.has(node.operatorToken.kind) &&
      ts.isIdentifier(node.left) &&
      isMaker(node.right)
    ) {
      makers.add(node.left.text);
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      isPattern(node.left)
    ) {
      destructuredMakers(node.left);
    } else if (
      (ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
      !ts.isVariableDeclarationList(node.initializer)
    ) {
      // `for ({ createRequire: make } of mods)`: a for-of or for-in target.
      destructuredMakers(node.initializer);
    } else if (
      ts.isBindingElement(node) &&
      ts.isIdentifier(node.name) &&
      ((node.propertyName !== undefined &&
        ts.isIdentifier(node.propertyName) &&
        node.propertyName.text === 'createRequire') ||
        (node.propertyName === undefined && node.name.text === 'createRequire'))
    ) {
      makers.add(node.name.text);
    }
    ts.forEachChild(node, aliasMakers);
  };
  // Twice: an alias declared before the name it copies (one step back) is
  // caught on the second pass.
  aliasMakers(file);
  aliasMakers(file);
  // Names a require function was given — declared, assigned, or aliased from
  // `require` or another such name (rounds 8 and 19), on either side of `??`,
  // `||` or `?:` or the right of `&&` too (round 21): calling one loads a
  // module.
  const requires = new Set<string>();
  const holdsRequire = (e: ts.Expression): boolean => {
    const value = bare(e);
    const sides = sidesOf(value);
    if (sides !== null) return sides.some(holdsRequire);
    return (
      makesRequire(value, makers) ||
      (ts.isIdentifier(value) && (value.text === 'require' || requires.has(value.text)))
    );
  };
  const collect = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      holdsRequire(node.initializer)
    ) {
      requires.add(node.name.text);
    } else if (
      ts.isBinaryExpression(node) &&
      ASSIGNS.has(node.operatorToken.kind) &&
      ts.isIdentifier(node.left) &&
      holdsRequire(node.right)
    ) {
      requires.add(node.left.text);
    }
    ts.forEachChild(node, collect);
  };
  // Twice: an alias declared before the name it copies (one step back) is
  // caught on the second pass.
  collect(file);
  collect(file);
  return { makers, requires };
}

/**
 * The module a call loads at run time — `import(m)`, `require(m)`,
 * `vi.importActual(m)` / `vi.importMock(m)`, a require function
 * (`isRequireCallee`: a `createRequire(…)` function called, directly or
 * through a name it was given, or an alias of `require`) — or undefined for
 * any other call.
 */
function loadedModule(call: ts.CallExpression, names: RequireNames): ts.Expression | undefined {
  // A require function cast or non-null-asserted where it is called (round 9).
  const callee = bare(call.expression);
  const loads =
    callee.kind === ts.SyntaxKind.ImportKeyword ||
    isRequireCallee(callee, names) ||
    (ts.isPropertyAccessExpression(callee) &&
      (callee.name.text === 'importActual' || callee.name.text === 'importMock'));
  return loads ? call.arguments[0] : undefined;
}

/** A glob pattern that may match a script: no extension, a wildcard one, or a script's. */
function mayMatchScript(pattern: string): boolean {
  const ext = /\.([A-Za-z0-9]+)$/.exec(pattern.split('/').pop() ?? '')?.[1];
  return ext === undefined || /^[cm]?[jt]sx?$/.test(ext);
}

/**
 * `import.meta.glob(…)` that may load a script module: a pattern that may
 * match one, unless loaded as text or a URL (`query: '?raw'` / `'?url'`,
 * `as: 'raw'`), which runs no code. A glob of assets (`./icons/*.svg`,
 * `./locales/*.json`) declares no test (round 7: every glob was refused).
 */
function globLoadsScripts(call: ts.CallExpression): boolean {
  const callee = call.expression;
  if (
    !ts.isPropertyAccessExpression(callee) ||
    callee.name.text !== 'glob' ||
    !ts.isMetaProperty(callee.expression)
  ) {
    return false;
  }
  const [patterns, options] = call.arguments;
  if (options !== undefined && ts.isObjectLiteralExpression(options)) {
    for (const prop of options.properties) {
      if (!ts.isPropertyAssignment(prop) || !ts.isStringLiteralLike(prop.initializer)) continue;
      const key = prop.name.getText();
      const value = prop.initializer.text;
      const query = value.startsWith('?') ? value : `?${value}`;
      if (
        (key === 'query' && NO_CODE_QUERY.test(query)) ||
        (key === 'as' && /^(?:raw|url)$/.test(value))
      ) {
        return false;
      }
    }
  }
  if (patterns === undefined) return true;
  const list = ts.isArrayLiteralExpression(patterns) ? [...patterns.elements] : [patterns];
  return list.some((p) => !ts.isStringLiteralLike(p) || mayMatchScript(p.text));
}

/**
 * Why `countTests` would miscount the tests of `source`, any script file of
 * the repository (none when it would not), each with its line. Tests it never
 * sees: vitest's `it` / `test` / `describe` / `suite` renamed on import, vitest
 * imported as a namespace or by default, vitest's runner classes
 * (`VITEST_RUNNERS`); a module that declares tests other than 'vitest'
 * (`runnerModule`: any vitest subpath but `vitest/config`, `@vitest/runner`,
 * a path into node_modules to either) or another test file's module
 * (`testModule`, a query after its name included unless `?raw` / `?url`,
 * which run no code: its tests run again) imported, re-exported, required
 * (`import x = require(…)`) or loaded at run time (`import()`, `require`, a
 * `createRequire` function — under its own name, one it was imported as, or
 * an alias of it (declared, assigned, taken off a namespace or destructured
 * in a declaration or an assignment); its result cast, assigned or aliased,
 * and an alias of `require` itself, each also bound from a side of `??`, `||`
 * or `?:` or from the right of `&&`; a require function cast, `!`-asserted or
 * the last element of a comma expression where it is called; not an awaited
 * one (`requireNames`) — `vi.importActual` / `vi.importMock`); a module loaded by
 * a computed name (a template whose fixed head is a path aside, unless it
 * heads into a runner module or its literal text, a substitution standing for
 * anything, names a test file's: `./${name}.test.${ext}`); scripts loaded by
 * `import.meta.glob` (assets, JSON or raw text are none); in-source
 * tests (`import.meta.vitest`); a test API imported by a file the suite total
 * skips (anything but a `.test.ts(x)` file), or used other than as a
 * declaration the count reads (a fixture `test.extend`, an alias, a
 * re-export). Tests a run skips: a committed `.only`, after which vitest
 * skips the file's other tests. Types reach no test (`import type`, `export
 * type`), a name another binding shadows (an `it` parameter, a local `test`)
 * is not the API, and `typeof it` in a type is no use of it. A tripwire for
 * the routes found so far (adversarial review rounds 2 to 21), not a proof:
 * code that builds its route at run time some other way is not followed.
 */
export function uncountable(source: string, fileName: string): string[] {
  const file = parse(source, fileName);
  const at = (node: ts.Node): string =>
    `${fileName}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`;
  const counted = /\.test\.tsx?$/.test(fileName);
  const reasons: string[] = [];
  const apis = new Set<string>();
  /** What a module name loads that countTests cannot read, or null. */
  const flagged = (spec: string): string | null =>
    declaringModule(spec) && spec !== 'vitest'
      ? `${spec} (the test API comes from 'vitest')`
      : loadsTestModule(spec)
        ? `${spec}, another test file (its tests run again, uncounted)`
        : null;
  for (const statement of file.statements) {
    if (ts.isExportDeclaration(statement)) {
      const from = statement.moduleSpecifier;
      if (from === undefined || !ts.isStringLiteral(from) || typeOnlyExport(statement)) continue;
      if (from.text === 'vitest') reasons.push(`${at(statement)}: vitest re-exported`);
      const why = flagged(from.text);
      if (why !== null) reasons.push(`${at(statement)}: ${why} re-exported`);
      continue;
    }
    if (
      ts.isImportEqualsDeclaration(statement) &&
      ts.isExternalModuleReference(statement.moduleReference) &&
      ts.isStringLiteral(statement.moduleReference.expression)
    ) {
      const spec = statement.moduleReference.expression.text;
      const why = spec === 'vitest' ? 'vitest' : flagged(spec);
      if (why !== null) reasons.push(`${at(statement)}: ${why} required`);
      continue;
    }
    if (!ts.isImportDeclaration(statement)) continue;
    const from = statement.moduleSpecifier;
    const clause = statement.importClause;
    if (!ts.isStringLiteral(from) || (clause !== undefined && typeOnlyImport(clause))) continue;
    const why = flagged(from.text);
    if (why !== null) {
      reasons.push(`${at(statement)}: ${why} imported`);
      continue;
    }
    if (clause === undefined) continue;
    if (from.text !== 'vitest') continue;
    if (clause.name !== undefined) reasons.push(`${at(clause)}: vitest imported by default`);
    const named = clause.namedBindings;
    if (named === undefined) continue;
    if (ts.isNamespaceImport(named)) {
      reasons.push(`${at(named)}: vitest imported as a namespace`);
      continue;
    }
    for (const element of named.elements) {
      if (element.isTypeOnly) continue;
      const imported = (element.propertyName ?? element.name).text;
      if (VITEST_RUNNERS.has(imported)) {
        reasons.push(
          `${at(element)}: vitest's ${imported} imported (it declares tests countTests never reads)`,
        );
        continue;
      }
      if (!TEST_APIS.has(imported) && !SUITE_APIS.has(imported)) continue;
      if (element.name.text !== imported) {
        reasons.push(`${at(element)}: ${imported} imported as ${element.name.text}`);
      } else if (!counted) {
        reasons.push(`${at(element)}: ${imported} imported outside a .test file`);
      } else {
        apis.add(imported);
      }
    }
  }
  const names = requireNames(file);
  const read = new Set<ts.Node>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const found = declaration(node);
      if (found !== null && apis.has(found.api.text)) {
        read.add(found.api);
        if (found.only) reasons.push(`${at(node)}: a committed .only`);
      }
      const loaded = loadedModule(node, names);
      if (loaded !== undefined && ts.isStringLiteralLike(loaded)) {
        const why = loaded.text === 'vitest' ? 'vitest' : flagged(loaded.text);
        if (why !== null) reasons.push(`${at(node)}: ${why} loaded at run time`);
      } else if (
        loaded !== undefined &&
        ts.isTemplateExpression(loaded) &&
        (runnerModule(loaded.head.text) || templateLoadsTestModule(loaded))
      ) {
        // A template heading into a runner module, or naming another test
        // file's (`./${name}.test.ts`, rounds 8 to 10).
        reasons.push(`${at(node)}: ${loaded.getText(file)} loaded at run time`);
      } else if (loaded !== undefined && !pathTemplate(loaded)) {
        reasons.push(`${at(node)}: a module loaded by a computed name (vitest, for all it shows)`);
      }
      if (globLoadsScripts(node)) {
        reasons.push(`${at(node)}: scripts loaded by import.meta.glob, none of them named`);
      }
    } else if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'vitest' &&
      ts.isMetaProperty(node.expression)
    ) {
      reasons.push(`${at(node)}: in-source tests (import.meta.vitest), never read by countTests`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  const references = (node: ts.Node): void => {
    if (
      ts.isIdentifier(node) &&
      apis.has(node.text) &&
      isReference(node) &&
      !read.has(node) &&
      !inTypeQuery(node) &&
      bindingOf(node.text, node)?.kind === 'vitest'
    ) {
      reasons.push(`${at(node)}: ${node.text} used other than as a declaration countTests reads`);
    }
    ts.forEachChild(node, references);
  };
  references(file);
  return reasons;
}

/** The pin: both numbers taken at the one commit that last set the guide's N. */
export interface SuitePin {
  /** The test count `npm test` printed. */
  readonly tests: number;
  /**
   * `countTests` summed over every `.test.ts` / `.test.tsx` file under tests/:
   * the static count (the name dates from the call-site regex it replaced).
   */
  readonly sites: number;
}

/** The suite now, estimated from the pin and the static count today. */
export const estimateSuite = (pin: SuitePin, sites: number): number =>
  pin.tests + (sites - pin.sites);

/** The half-open window [lo, hi) the guide's N must be in. */
export interface CountWindow {
  readonly estimate: number;
  readonly lo: number;
  readonly hi: number;
}

/** The 50-wide bucket the estimated suite falls in. */
export function guideCountWindow(pin: SuitePin, sites: number): CountWindow {
  const estimate = estimateSuite(pin, sites);
  const lo = floor50(estimate);
  return { estimate, lo, hi: lo + 50 };
}

/** Whether the guide's N sits in the window: not behind the suite, nor ahead of it. */
export const guideCountFits = (claimed: number, window: CountWindow): boolean =>
  claimed >= window.lo && claimed < window.hi;
