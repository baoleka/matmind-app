/**
 * vite.config.ts `devHookGuard` (adversarial review round 3): a build that is
 * not a smoke build (`VITE_SMOKE=1`) fails when a chunk still carries a dev
 * hook (`window.__matmindDb`, `window.__matmindGraph`), whatever let it in —
 * the hooks' gate is MODE now ('development', or 'test' under vitest), so no
 * NODE_ENV or .env file can, but the guard stops `npm run build` /
 * `npm run deploy` if anything ever does.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Rollup } from 'vite';
import { DEV_HOOK_NAMES, devHookGuard } from '../vite.config';

type Hook = (this: { error: (message: string) => never }, ...args: unknown[]) => void;

function run(smoke: boolean, files: Record<string, string>): string | null {
  const plugin = devHookGuard();
  const configResolved = plugin.configResolved as unknown as (config: unknown) => void;
  configResolved({ env: { VITE_SMOKE: smoke ? '1' : '' } });
  const bundle: Record<string, Partial<Rollup.OutputChunk>> = {};
  for (const [fileName, code] of Object.entries(files)) {
    bundle[fileName] = { type: 'chunk', fileName, code };
  }
  try {
    (plugin.generateBundle as unknown as Hook).call(
      {
        error: (message: string) => {
          throw new Error(message);
        },
      },
      {},
      bundle,
    );
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

describe('devHookGuard', () => {
  it('a production build carrying a hook fails, naming it and the chunk', () => {
    for (const name of DEV_HOOK_NAMES) {
      const message = run(false, {
        'assets/index-x.js': `Object.defineProperty(window,"${name}",{})`,
      });
      expect(message, name).toContain(name);
      expect(message, name).toContain('assets/index-x.js');
    }
  });

  it('a smoke build may carry them; a clean production build passes', () => {
    expect(run(true, { 'a.js': 'window.__matmindDb; window.__matmindGraph' })).toBeNull();
    expect(run(false, { 'a.js': 'export const x = 1;', 'b.js': 'console.log(2)' })).toBeNull();
  });

  it("the unit tests run with the hooks on: vitest's MODE is 'test'", async () => {
    // 9812a02 gated them on MODE 'development' alone, and the Wedges render
    // counter the overlay tests read stopped counting.
    expect(import.meta.env.MODE).toBe('test');
    const { smokeEnabled } = await import('../src/app/screens/graph/smokeHook');
    expect(smokeEnabled()).toBe(true);
    vi.stubGlobal('window', globalThis);
    try {
      await import('../src/app/db/devHook');
      expect(Object.getOwnPropertyDescriptor(globalThis, '__matmindDb')).toBeDefined();
    } finally {
      Reflect.deleteProperty(globalThis, '__matmindDb');
      vi.unstubAllGlobals();
    }
  });

  it('is wired into the build', async () => {
    const { readFileSync } = await import('node:fs');
    const config = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
    expect(config).toMatch(/plugins: \[\s*xyflowTreeShaking\(\),\s*devHookGuard\(\),/);
  });
});
