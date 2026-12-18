/**
 * The built app on a port of its own, and the release after it: what a device
 * meets when it updates in the minute a deploy takes to spread (SPEC §11).
 * `show()` moves the deploy along:
 *
 * - `old`: the build as it is.
 * - `mid`: the next release's sw.js beside the old files. So the old start
 *   page, and the start page again, with a 200, for the file only the next
 *   release has (wrangler.jsonc, `not_found_handling`).
 * - `next`: the next release, whole.
 *
 * The next release is the build with a mark in its page and one file more. Its
 * list carries hashes only if the build's does: a build that stops adding them
 * (vite.config.ts `precacheIntegrity`) lets the half-deployed release in, and
 * the smoke step that uses this fails.
 */
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { assert } from './harness.mjs';

/** In the next release's page only: `document.querySelector(NEXT_MARK)`. */
export const NEXT_MARK = 'meta[name="release"][content="next"]';

const NEW_FILE = 'assets/next-release.js';
const PAGE_ENTRY = /\{url:"index\.html",revision:"[^"]*"(,integrity:"[^"]*")?\}/;
const TYPES = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

function nextRelease(old) {
  const sw = old.get('sw.js').toString();
  const [entry, integrity] = PAGE_ENTRY.exec(sw) ?? [];
  assert(entry !== undefined, 'dist/client/sw.js does not list index.html as releases.mjs expects');
  const hash = (body) =>
    integrity === undefined
      ? ''
      : `,integrity:"sha256-${createHash('sha256').update(body).digest('base64')}"`;
  const page = old
    .get('index.html')
    .toString()
    .replace('<head>', '<head><meta name="release" content="next">');
  const script = 'export {};\n';
  const entries =
    `{url:"index.html",revision:"next"${hash(page)}},` +
    `{url:"${NEW_FILE}",revision:null${hash(script)}}`;
  return new Map([
    ...old,
    ['index.html', page],
    [NEW_FILE, script],
    ['sw.js', sw.replace(entry, () => entries)],
  ]);
}

export async function startReleases(clientDir) {
  const old = new Map(
    readdirSync(clientDir, { recursive: true })
      .filter((name) => statSync(join(clientDir, name)).isFile())
      .map((name) => [name, readFileSync(join(clientDir, name))]),
  );
  const next = nextRelease(old);
  let stage = 'old';
  const server = createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1);
    if (name.startsWith('api/')) {
      res.writeHead(401, { 'content-type': 'application/json' }).end('{}');
      return;
    }
    if (name === 'index.html') {
      res.writeHead(307, { location: '/' }).end(); // as Cloudflare does
      return;
    }
    const files = stage === 'next' || (stage === 'mid' && name === 'sw.js') ? next : old;
    const found = files.has(name) ? name : 'index.html';
    res.writeHead(200, {
      'content-type': TYPES[extname(found)] ?? 'application/octet-stream',
      'cache-control': 'public, max-age=0, must-revalidate',
    });
    res.end(files.get(found));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    show: (to) => {
      stage = to;
    },
    stop: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
