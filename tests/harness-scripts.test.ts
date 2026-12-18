/**
 * The browser harness scripts and their npm entries (scripts/, package.json).
 *
 * `npm run smoke` and `npm run graph:perf` build `dist/client` with
 * `VITE_SMOKE=1`: the one artefact with the dev hooks (`window.__matmindGraph`,
 * `window.__matmindDb`). A bare `wrangler deploy` ships whatever `dist/client`
 * holds (`npm run deploy` rebuilds first), so both scripts end on a plain
 * production build, whatever the run's result, and keep the run's exit code
 * (SPEC §13). Each script runs here in `/bin/sh`, as npm runs it, with `vite`,
 * `node` and `npm` replaced by stubs on PATH: each logs its call (a build logs
 * which artefact it made) and exits with the code the case asks for.
 *
 * The browser helpers the harnesses share live once, in scripts/lib/harness.mjs.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { scripts } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

const BIN = mkdtempSync(join(tmpdir(), 'matmind-npm-scripts-'));
afterAll(() => {
  rmSync(BIN, { recursive: true, force: true });
});

function stub(name: string, body: string): void {
  const file = join(BIN, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}
stub(
  'vite',
  [
    // A build without NODE_ENV=production is React's development build (Vite
    // follows NODE_ENV, a shell's or a .env file's): no script may make one.
    'if [ "$NODE_ENV" != production ]; then',
    '  echo "development build" >> "$STUB_LOG"; exit 0',
    'fi',
    'if [ "$VITE_SMOKE" = 1 ]; then',
    '  echo "smoke build" >> "$STUB_LOG"; exit "${STUB_SMOKE_BUILD:-0}"',
    'fi',
    'echo "production build" >> "$STUB_LOG"; exit "${STUB_BUILD:-0}"',
  ].join('\n'),
);
stub('node', 'echo "node $*" >> "$STUB_LOG"; exit "${STUB_NODE:-0}"');
stub('npm', 'echo "npm $*" >> "$STUB_LOG"; exit "${STUB_NPM:-0}"');

/** Exit codes for the stubs: STUB_SMOKE_BUILD, STUB_BUILD, STUB_NODE, STUB_NPM. */
type Codes = Readonly<Record<string, string>>;

let runs = 0;
/**
 * One npm script run in `/bin/sh` against the stubs: its exit code and the
 * calls, in order. `env` adds variables (an inherited VITE_SMOKE, say); npm's
 * own `-- args` are appended to the script text, as npm does.
 */
function run(
  script: string,
  codes: Codes,
  env: Readonly<Record<string, string>> = {},
): { status: number | null; calls: string[] } {
  runs += 1;
  const log = join(BIN, `calls-${runs}.log`);
  writeFileSync(log, '');
  const result = spawnSync('/bin/sh', ['-c', script], {
    // PATH holds the stubs and the system dirs only: no real vite, node or npm.
    env: {
      ...process.env,
      PATH: `${BIN}:/usr/bin:/bin`,
      VITE_SMOKE: undefined,
      STUB_LOG: log,
      ...codes,
      ...env,
    },
    encoding: 'utf8',
  });
  const calls = readFileSync(log, 'utf8').split('\n').filter(Boolean);
  return { status: result.status, calls };
}

describe('npm run smoke and graph:perf end on a production build (SPEC §13)', () => {
  const SMOKE = ['smoke build', 'node scripts/smoke.mjs', 'production build'];

  it.each<[string, Codes, number, string[]]>([
    ['a passing smoke', {}, 0, SMOKE],
    ['a failing smoke', { STUB_NODE: '1' }, 1, SMOKE],
    ['a smoke build that fails', { STUB_SMOKE_BUILD: '1' }, 1, ['smoke build', 'production build']],
  ])('smoke, %s: rebuilds for production last, the exit code kept', (_n, codes, code, calls) => {
    const result = run(scripts.smoke ?? '', codes);
    expect(result.calls).toEqual(calls);
    expect(result.status).toBe(code);
  });

  const PERF = [
    'npm run graph:perf:bundle',
    'smoke build',
    'node scripts/graph-perf.mjs --runtime',
    'production build',
  ];

  it.each<[string, Codes, number, string[]]>([
    ['every check passes', {}, 0, PERF],
    [
      'the size budgets alone fail (2 from both halves)',
      { STUB_NPM: '2', STUB_NODE: '2' },
      2,
      PERF,
    ],
    ['a runtime check fails', { STUB_NODE: '1' }, 1, PERF],
    ['the bundle half fails, the runtime passes', { STUB_NPM: '2' }, 2, PERF],
    [
      'the smoke build fails',
      { STUB_SMOKE_BUILD: '1' },
      1,
      ['npm run graph:perf:bundle', 'smoke build', 'production build'],
    ],
  ])(
    'graph:perf, %s: rebuilds for production last, the exit code kept',
    (_n, codes, code, calls) => {
      const result = run(scripts['graph:perf'] ?? '', codes);
      expect(result.calls).toEqual(calls);
      expect(result.status).toBe(code);
    },
  );

  it('a production rebuild that fails fails the run, even after a passing one', () => {
    for (const name of ['smoke', 'graph:perf']) {
      const result = run(scripts[name] ?? '', { STUB_BUILD: '1' });
      expect(result.calls.at(-1), name).toBe('production build');
      expect(result.status, name).toBe(1);
    }
  });

  it('npm run deploy builds for production right before it deploys', () => {
    expect(scripts.deploy).toBe('npm run build && wrangler deploy');
    expect(scripts.build).toMatch(/^NODE_ENV=production VITE_SMOKE= vite build && /);
  });

  it('an inherited NODE_ENV=development (a shell, a .env file) never makes a development build', () => {
    // Adversarial review round 4: Vite follows NODE_ENV, so `vite build` under
    // it shipped React's development build and the DEV-only warnings.
    for (const name of ['smoke', 'graph:perf', 'build', 'graph:perf:bundle']) {
      const result = run(scripts[name] ?? '', {}, { NODE_ENV: 'development' });
      expect(result.calls, name).not.toContain('development build');
      expect(
        result.calls.some((call) => call.endsWith(' build')),
        name,
      ).toBe(true);
    }
  });

  it('an inherited VITE_SMOKE=1 (an exported shell, .env.local) never makes the last build a smoke one', () => {
    // An empty VITE_SMOKE beats both the shell's and .env.local's (Vite's
    // loadEnv): every production build clears it (adversarial review round 2).
    for (const name of ['smoke', 'graph:perf', 'build', 'graph:perf:bundle']) {
      const result = run(scripts[name] ?? '', {}, { VITE_SMOKE: '1' });
      expect(result.calls.at(name === 'build' || name === 'graph:perf:bundle' ? 0 : -1), name).toBe(
        'production build',
      );
    }
  });

  it("npm's appended arguments reach the runtime half: npm run graph:perf -- --rebaseline", () => {
    const result = run(`${scripts['graph:perf'] ?? ''} --rebaseline`, {});
    expect(result.calls).toContain('node scripts/graph-perf.mjs --runtime --rebaseline');
    expect(result.calls.at(-1)).toBe('production build');
    expect(result.status).toBe(0);
  });

  // Adversarial review round 4: without the "--", npm takes the flag as its own
  // config and hands the script npm_config_<name>, never the argument.
  it.each(['true', '1', 'yes'])(
    'npm run graph:perf --rebaseline (no "--", npm_config_rebaseline=%s) still re-baselines',
    (value) => {
      const result = run(scripts['graph:perf'] ?? '', {}, { npm_config_rebaseline: value });
      expect(result.calls).toContain('node scripts/graph-perf.mjs --runtime --rebaseline');
      expect(result.status).toBe(0);
    },
  );

  it.each(['false', '0', '', 'no', 'off', 'FALSE', 'Null'])(
    'npm_config_rebaseline=%s (--no-rebaseline, --rebaseline=0 / no / off …) asks no re-baseline',
    (value) => {
      const result = run(scripts['graph:perf'] ?? '', {}, { npm_config_rebaseline: value });
      expect(result.calls).toContain('node scripts/graph-perf.mjs --runtime');
      expect(result.status).toBe(0);
    },
  );

  it('npm_config_bundle_only=NO (--bundle-only=NO) runs the whole of graph:perf', () => {
    const result = run(scripts['graph:perf'] ?? '', {}, { npm_config_bundle_only: 'NO' });
    expect(result.calls).toContain('node scripts/graph-perf.mjs --runtime');
    expect(result.status).toBe(0);
  });

  it.each(['true', '1'])(
    'npm run graph:perf --bundle-only (no "--", npm_config_bundle_only=%s) fails before it builds anything',
    (value) => {
      const result = run(scripts['graph:perf'] ?? '', {}, { npm_config_bundle_only: value });
      expect(result.calls).toEqual([]);
      expect(result.status).toBe(1);
    },
  );

  it.each(['--bundle-only', '--rebasline', '--runtime'])(
    'graph:perf -- %s: any argument but --rebaseline fails the run before it builds anything',
    (arg) => {
      // `--runtime --bundle-only` measured the smoke build as the production artefact
      // (adversarial review round 3); a misspelt --rebaseline never re-baselined.
      const result = run(`${scripts['graph:perf'] ?? ''} ${arg}`, {});
      expect(result.calls).toEqual([]);
      expect(result.status).toBe(1);
    },
  );
});

describe('scripts/graph-perf.mjs takes one mode', () => {
  it.each([
    ['both modes', ['--runtime', '--bundle-only']],
    ['no mode', []],
    ['an unknown flag', ['--bundle-only', '--rebasline']],
    ['--rebaseline on the bundle half', ['--bundle-only', '--rebaseline']],
  ])('%s: a usage failure, before it reads or writes anything', (_name, args) => {
    const result = spawnSync(process.execPath, [join(ROOT, 'scripts/graph-perf.mjs'), ...args], {
      encoding: 'utf8',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('usage: node scripts/graph-perf.mjs');
  });
});

describe('scripts/lib/harness.mjs owns the raw IndexedDB helpers', () => {
  const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

  it('idbWrite is declared once, in harness.mjs, and a11y / screenshots import it', () => {
    const declares = (source: string): boolean =>
      /^(?:export )?(?:async )?function idbWrite\(/m.test(source);
    const imports = (source: string): boolean =>
      /^import \{[^}]*\bidbWrite\b[^}]*\} from '\.\/lib\/harness\.mjs';/m.test(source);
    expect(declares(read('scripts/lib/harness.mjs')), 'harness.mjs declares idbWrite').toBe(true);
    for (const script of ['scripts/a11y.mjs', 'scripts/screenshots.mjs']) {
      const source = read(script);
      expect(declares(source), `${script} declares its own idbWrite`).toBe(false);
      expect(imports(source), `${script} imports idbWrite from the harness`).toBe(true);
    }
  });
});
