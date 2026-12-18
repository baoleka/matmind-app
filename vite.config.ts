import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin, type Rollup } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { configDefaults } from 'vitest/config';

/** React's own packages — the `react-vendor` chunk (see manualChunks). */
const REACT_CORE = /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/;

/**
 * @xyflow/react's ESM entry. `dist/esm/index.js` and `index.mjs` are byte-identical copies; the
 * client build resolves `index.js` (the `browser` export condition), so both are matched.
 */
const XYFLOW_ENTRY = /[\\/]node_modules[\\/]@xyflow[\\/]react[\\/]dist[\\/]esm[\\/]index\.m?js$/;
/** Any @xyflow/react script: each one bundled must have gone through the transform. */
const XYFLOW_SCRIPT = /[\\/]node_modules[\\/]@xyflow[\\/]react[\\/].*\.m?js$/;
/** A top-level component wrapper: `const Background = memo(`, `var index = fixedForwardRef(`. */
const XYFLOW_WRAPPER = /^((?:const|let|var) [\w$]+ = )((?:memo|forwardRef|fixedForwardRef)\()/gm;
/** A whole `X.displayName = '…';` statement line. */
const XYFLOW_DISPLAY_NAME = /^[\w$]+\.displayName = '[^'\n]*';$/gm;
/** What the two patterns match in @xyflow/react 12.11.6; any other count fails the build. */
const XYFLOW_EXPECTED = { wrappers: 18, displayNames: 21 } as const;
/**
 * The class names of the components the transform lets Rollup drop, as they appear in their
 * code only. The same markers as `XYFLOW_DEAD_CODE` in scripts/graph-perf.mjs.
 */
const XYFLOW_DEAD_CODE = /react-flow__(?:minimap|background|resize-control|controls)/g;

/**
 * Build-only: lets Rollup drop the React Flow components MatMind never renders (MiniMap,
 * Background, Controls, NodeResizeControl — about 18.6 kB of the `xyflow` chunk).
 *
 * @xyflow/react declares only its css as side effects, yet Rollup kept those components: it
 * cannot prove a top-level `const X = memo(XComponent)` pure (React is CommonJS, so `memo` is an
 * opaque call), and `XComponent.displayName = '…'` is a property write it must keep. This gives
 * the 18 top-level wrapper calls a `#__PURE__` annotation and deletes the 21 displayName lines,
 * so an unused component becomes unreferenced code. Components in use lose only their
 * displayName, which nothing but React DevTools reads.
 *
 * Rejected: `treeshake.manualPureFunctions: ['memo', 'forwardRef']`. The displayName writes
 * would still keep MiniMap and Background alive, and a name-based rule also marks unrelated
 * calls pure (`memo.set(…)` on some local `memo` would be deleted).
 *
 * The counts are asserted so a React Flow upgrade that moves the code fails here, loudly, instead
 * of quietly shipping the dead components again. The outcome is checked on every build too:
 * `generateBundle` fails when the emitted `xyflow` chunk still carries one of their class names
 * (`scripts/graph-perf.mjs` runs the same check per phase, on the artefact it measures). Every
 * edit stays on its own line (a deleted line is left empty), so returning no source map only
 * shifts columns on the 18 wrapper lines; no sourcemaps are built.
 */
function xyflowTreeShaking(): Plugin {
  const transformed = new Set<string>();
  return {
    name: 'matmind:xyflow-tree-shaking',
    apply: 'build',
    transform(code, id) {
      if (!XYFLOW_ENTRY.test(id)) return null;
      let wrappers = 0;
      let displayNames = 0;
      const out = code
        .replace(XYFLOW_WRAPPER, (_match, head: string, call: string) => {
          wrappers += 1;
          return `${head}/*#__PURE__*/${call}`;
        })
        .replace(XYFLOW_DISPLAY_NAME, () => {
          displayNames += 1;
          return '';
        });
      if (wrappers !== XYFLOW_EXPECTED.wrappers || displayNames !== XYFLOW_EXPECTED.displayNames) {
        this.error(
          `xyflowTreeShaking: expected ${XYFLOW_EXPECTED.wrappers} top-level memo/forwardRef ` +
            `wrappers and ${XYFLOW_EXPECTED.displayNames} displayName lines (@xyflow/react ` +
            `12.11.6), found ${wrappers} and ${displayNames} in ${id}. Re-check both patterns ` +
            'against this React Flow version, then update XYFLOW_EXPECTED.',
        );
      }
      transformed.add(id);
      return { code: out, map: null };
    },
    buildEnd(error) {
      if (error !== undefined) return;
      for (const id of this.getModuleIds()) {
        if (XYFLOW_SCRIPT.test(id) && !transformed.has(id)) {
          this.error(
            `xyflowTreeShaking: ${id} was bundled untransformed — @xyflow/react no longer ` +
              'resolves to dist/esm/index.{js,mjs}; point XYFLOW_ENTRY at what it resolves to.',
          );
        }
      }
    },
    generateBundle(_options, bundle) {
      const chunk = Object.values(bundle).find(
        (out): out is Rollup.OutputChunk => out.type === 'chunk' && out.name === 'xyflow',
      );
      if (chunk === undefined) {
        this.error('xyflowTreeShaking: no `xyflow` chunk to check (vite.config.ts manualChunks)');
      }
      const dead = [...new Set(chunk.code.match(XYFLOW_DEAD_CODE))];
      if (dead.length > 0) {
        this.error(
          `xyflowTreeShaking: ${dead.join(', ')} still in ${chunk.fileName}: a React Flow ` +
            'component MatMind never renders is shipping again. Find what keeps it alive.',
        );
      }
    },
  };
}

/** The dev hooks' global names (src/app/db/devHook.ts, screens/graph/smokeHook.ts). */
export const DEV_HOOK_NAMES = ['__matmindDb', '__matmindGraph'] as const;

/**
 * Fails any build that is not a smoke build (`VITE_SMOKE=1`) and still carries
 * a dev hook: whatever let it in — a NODE_ENV or a .env file, a gate changed
 * by hand — `npm run build` / `npm run deploy` stop instead of shipping
 * `window.__matmindDb` (adversarial review round 3; graph:perf's own
 * dev-hook check only ran on its bundle half).
 */
export function devHookGuard(): Plugin {
  let smoke = false;
  return {
    name: 'matmind:dev-hook-guard',
    apply: 'build',
    configResolved(config) {
      smoke = config.env.VITE_SMOKE === '1';
    },
    generateBundle(_options, bundle) {
      if (smoke) return;
      for (const out of Object.values(bundle)) {
        if (out.type !== 'chunk') continue;
        const found = DEV_HOOK_NAMES.filter((name) => out.code.includes(name));
        if (found.length > 0) {
          this.error(
            `devHookGuard: ${found.join(', ')} in ${out.fileName}, a build that is not a ` +
              'smoke build (VITE_SMOKE=1). Check NODE_ENV and the .env files, then rebuild.',
          );
        }
      }
    },
  };
}

/** One entry of the precache list, as workbox writes it in sw.js. */
const PRECACHE_ENTRY = /\{url:"([^"]+)",revision:(null|"[^"]*")\}/g;
/** An entry written any other way; workbox's own code only ever names a variable here. */
const PRECACHE_REVISION = /\brevision["']?\s*:\s*(?:null\b|["'])/g;

/**
 * Gives every file on the precache list its SHA-256 (SPEC §11), so a device installs an update
 * only from the build's own bytes.
 *
 * In the minute after a deploy Cloudflare can answer from both versions: the new sw.js beside the
 * old start page, or the start page, with a 200, for a file it does not have yet
 * (`not_found_handling` in wrangler.jsonc). Workbox stores any 200 and never looks at a stored
 * file again, so a device that updated then could be left with an app that did not open until
 * another release. With the hash the browser refuses the file, the install fails as a whole, the
 * old version stays, and the next check tries again.
 *
 * Done on the finished sw.js rather than in `workbox.manifestTransforms`: the icons and the web
 * manifest join the list after those have run. A file left without its hash fails the build, and
 * so does a worker that imports a second file, which the list would not cover. The price: whatever
 * rewrites a file between the build and the browser (a script Cloudflare adds to the page, say)
 * stops every update.
 */
export function precacheIntegrity(): Plugin {
  let outDir = '';
  return {
    name: 'matmind:precache-integrity',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle: {
      // Once vite-plugin-pwa has written sw.js.
      order: 'post',
      sequential: true,
      handler(error) {
        if (error !== undefined) return;
        const file = join(outDir, 'sw.js');
        const source = readFileSync(file, 'utf8');
        if (/\bimportScripts\(/.test(source)) {
          this.error(
            'precacheIntegrity: sw.js imports a second file, which no hash covers. Keep ' +
              '`inlineWorkboxRuntime` on.',
          );
        }
        let hashed = 0;
        const out = source.replace(PRECACHE_ENTRY, (_entry, url: string, revision: string) => {
          hashed += 1;
          const hash = createHash('sha256').update(readFileSync(join(outDir, url)));
          return `{url:"${url}",revision:${revision},integrity:"sha256-${hash.digest('base64')}"}`;
        });
        const listed = source.match(PRECACHE_REVISION)?.length ?? 0;
        if (hashed === 0 || hashed !== listed) {
          this.error(
            `precacheIntegrity: hashed ${hashed} of ${listed} files on sw.js's precache list. ` +
              'Re-check PRECACHE_ENTRY against what this version of workbox-build writes.',
          );
        }
        writeFileSync(file, out);
      },
    },
  };
}

// Theme colors mirror src/app/ui/tokens.css (--bg dark default).
// sRGB of tokens.css --bg (dark): oklch(0.16 0.008 265). Keep in sync with index.html.
const THEME_BG = '#0a111e';

/**
 * The build stamp Settings → About shows (src/app/buildInfo.ts): the git short sha, `-dirty`
 * when the tree has uncommitted changes, and the commit's date — never the build time, so the
 * same commit builds the same bytes and a no-change rebuild never prompts a PWA update.
 * Outside git (a tarball build) the stamp says `unknown`.
 */
function buildStamp(): { sha: string; committedAt: string | null } {
  const git = (...args: string[]): string =>
    execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    const sha = git('rev-parse', '--short', 'HEAD');
    const dirty = git('status', '--porcelain') !== '';
    return { sha: dirty ? `${sha}-dirty` : sha, committedAt: git('log', '-1', '--format=%cI') };
  } catch {
    return { sha: 'unknown', committedAt: null };
  }
}

export default defineConfig({
  define: {
    __APP_BUILD__: JSON.stringify(buildStamp()),
  },
  plugins: [
    xyflowTreeShaking(),
    devHookGuard(),
    react(),
    VitePWA({
      // "prompt" is mandatory (§11): autoUpdate breaks running sessions and
      // kills the update toast.
      registerType: 'prompt',
      // public/ files precached in addition to the manifest icons. Do NOT list
      // fonts/*.woff2 here: includeAssets becomes additionalManifestEntries,
      // which workbox never dedupes against globbed files — the font is picked
      // up by workbox.globPatterns below instead (one manifest entry, not two).
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'MatMind',
        short_name: 'MatMind',
        description: 'BJJ knowledge-integration companion',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        theme_color: THEME_BG,
        background_color: THEME_BG,
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/maskable-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/icons/monochrome.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'monochrome',
          },
        ],
        share_target: {
          action: '/capture',
          method: 'GET',
          params: { title: 'title', text: 'text', url: 'url' },
        },
      },
      workbox: {
        // Names the precache. Changing it makes every device download the
        // whole list again: workbox keeps a file it has already stored without
        // looking at it, and one stored before `precacheIntegrity` can be wrong.
        cacheId: 'matmind',
        // One file, not sw.js beside a workbox-*.js it imports: met in the
        // middle of a deploy without that second file, the worker installed
        // with nothing in it, and the app no longer opened offline.
        inlineWorkboxRuntime: true,
        // Precache the app shell; SPA navigations fall back to index.html so
        // share-target / deep links work offline. NEVER add /api runtime
        // caching — offline data lives in Dexie (§11).
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        // Default is **/*.{js,css,html}; woff2 precaches the self-hosted Inter
        // latin subset (~71 kB, the only font shipped — §11) so the gym paint
        // never falls back to Arial/Roboto. Icons stay on includeAssets /
        // includeManifestIcons; adding svg/png here would duplicate them.
        globPatterns: ['**/*.{js,css,html,woff2}'],
        // Sole runtime-cache exception (§11): YouTube video thumbnails, so
        // attached-video cards render at the gym. Immutable per video id —
        // CacheFirst is correct; the /api ban above is untouched. CacheFirst
        // stores only a 200: the card asks with crossOrigin="anonymous"
        // (i.ytimg.com sends `access-control-allow-origin: *`) — a no-cors
        // <img> got an opaque answer that was never cached (max review run 5,
        // vite.config.ts:236). Not `cacheableResponse: {statuses: [0, 200]}`:
        // an opaque entry counts ~7 MB against the quota the Dexie mirror and
        // its outbox share.
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/i\.ytimg\.com\/vi\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'yt-thumbs',
              expiration: { maxEntries: 200, maxAgeSeconds: 30 * 24 * 60 * 60 },
            },
          },
        ],
      },
    }),
    precacheIntegrity(),
  ],
  build: {
    outDir: 'dist/client',
    // 520 (default 500): the one chunk above 500 kB is mammoth (~502 kB) — a
    // single package, lazy-loaded only on .docx import, nothing to split. Any
    // NEW chunk crossing 520 kB still warns.
    chunkSizeWarningLimit: 520,
    rollupOptions: {
      output: {
        // Split the graph vendors out of the (lazy) GraphScreen chunk: the
        // screen code changes far more often than the vendors, so this keeps
        // every graph tweak from invalidating precached vendor code on the
        // next PWA update. `xyflow` = React Flow (+ the d3-zoom / d3-drag /
        // zustand / classcat it pulls in) loads with GraphScreen, which
        // App.tsx mounts in a hidden <Activity> at start, so it arrives in
        // the background after the first screen (Phase 1 spec §8). `dagre` =
        // @dagrejs/dagre: the skeleton WORKER bundles its own copy
        // (manualChunks do not apply to worker bundles), and the main thread
        // imports this chunk only when the worker cannot run (effects.ts).
        //
        // React itself MUST be claimed first. Rollup moves every dependency
        // of a manual chunk that no other manual chunk claims INTO that
        // chunk, so with only the `xyflow` rule React (react, the jsx
        // runtime, react-dom's index) landed in `xyflow` and the entry had to
        // import it from there: the 196 kB React Flow chunk sat on the
        // critical path of every screen (a modulepreload in index.html).
        manualChunks(id: string): string | undefined {
          if (!id.includes('node_modules')) return undefined;
          if (REACT_CORE.test(id)) return 'react-vendor';
          if (id.includes('@xyflow')) return 'xyflow';
          if (id.includes('@dagrejs')) return 'dagre';
          return undefined;
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': 'http://localhost:8787',
    },
  },
  test: {
    // Claude Code's worktrees (.claude/worktrees/*) are other checkouts of this
    // repository: their copies of the suite are theirs to run. shots.local/ is
    // local scratch git ignores (screenshots, a reviewer's throw-away tests and
    // its copy of another branch's suite): none of it is this suite.
    exclude: [...configDefaults.exclude, '**/.claude/**', '**/shots.local/**'],
  },
});
