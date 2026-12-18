/**
 * vite.config.ts `precacheIntegrity` (SPEC §11): every file on the service
 * worker's precache list carries its SHA-256, so a device installs an update
 * only from the build's own bytes. Without it, a device that updated in the
 * minute after a deploy stored what Cloudflare still answered (the old start
 * page, or the start page in place of a new file), and the app could stop
 * opening. `npm run smoke` plays such a deploy in a browser.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { precacheIntegrity } from '../vite.config';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const sri = (content: string): string =>
  `sha256-${createHash('sha256').update(content).digest('base64')}`;

/**
 * A worker as workbox writes it: its own code, which names the same fields, and the list. Hashed
 * names come without a revision, the rest with one.
 */
const SW =
  'function G(s){const{revision:t,url:n}=s;return void 0===n.revision?t:n}' +
  '!function(s){"use strict";s.precacheAndRoute([' +
  '{url:"index.html",revision:"d2490c64"},{url:"assets/index-Bje.js",revision:null},' +
  '{url:"icon.svg",revision:"1ce2"},{url:"manifest.webmanifest",revision:"6a88"}' +
  '],{}),s.cleanupOutdatedCaches()});';

const FILES: Record<string, string> = {
  'index.html': '<!doctype html>é',
  'assets/index-Bje.js': 'console.log(1)',
  'icon.svg': '<svg/>',
  'manifest.webmanifest': '{"name":"MatMind"}',
};

/** Runs the plugin on a built folder: the sw.js it leaves, and the build's error if any. */
function build(sw: string, files: Record<string, string>): { sw: string; error: string | null } {
  const root = mkdtempSync(join(tmpdir(), 'matmind-precache-'));
  dirs.push(root);
  mkdirSync(join(root, 'out/assets'), { recursive: true });
  for (const [name, content] of Object.entries({ ...files, 'sw.js': sw })) {
    writeFileSync(join(root, 'out', name), content);
  }
  const plugin = precacheIntegrity();
  (plugin.configResolved as unknown as (config: unknown) => void)({
    root,
    build: { outDir: 'out' },
  });
  const close = plugin.closeBundle as unknown as { handler: (this: unknown) => void };
  let error: string | null = null;
  try {
    close.handler.call({
      error: (message: string) => {
        throw new Error(message);
      },
    });
  } catch (thrown) {
    error = (thrown as Error).message;
  }
  return { sw: readFileSync(join(root, 'out/sw.js'), 'utf8'), error };
}

describe('precacheIntegrity', () => {
  it('gives every file on the list its own hash: the page, the code, the icons, the manifest', () => {
    const built = build(SW, FILES);
    expect(built.error).toBeNull();
    for (const [url, content] of Object.entries(FILES)) {
      expect(built.sw).toMatch(new RegExp(`\\{url:"${url}",revision:(null|"\\w+"),integrity:"`));
      expect(built.sw).toContain(`integrity:"${sri(content)}"`);
    }
    // Nothing else of the worker moved.
    expect(built.sw.replace(/,integrity:"[^"]+"/g, '')).toBe(SW);
  });

  it('runs once vite-plugin-pwa has written the worker, and only on a build', () => {
    const plugin = precacheIntegrity();
    expect(plugin.apply).toBe('build');
    expect(plugin.closeBundle).toMatchObject({ order: 'post', sequential: true });
  });

  it('fails the build rather than ship a file without its hash', () => {
    // A list written another way, whole or for one entry; no list at all.
    const other = build(SW.replaceAll('url:"', 'url: "'), FILES);
    expect(other.error).toContain('0 of 4');
    const one = build(SW.replace('{url:"icon.svg",', '{size:1,url:"icon.svg",'), FILES);
    expect(one.error).toContain('3 of 4');
    expect(build('self.skipWaiting()', FILES).error).toContain('0 of 0');
    // Nothing half-done is left behind.
    expect(one.sw).not.toContain('integrity');
  });

  it('fails the build when the worker imports a second file: no hash covers it', () => {
    const split = `!function(i){importScripts(i)}("workbox-1.js");${SW}`;
    expect(build(split, FILES).error).toContain('inlineWorkboxRuntime');
  });

  it('fails the build when a listed file is not there', () => {
    const rest = Object.fromEntries(Object.entries(FILES).filter(([url]) => url !== 'icon.svg'));
    expect(build(SW, rest).error).toContain('icon.svg');
  });
});
