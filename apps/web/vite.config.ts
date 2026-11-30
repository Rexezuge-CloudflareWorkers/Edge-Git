import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { pathToFileURL } from 'node:url';
import { defineWebViteConfig } from '@rexezuge/tooling/vite';

/**
 * `apps/web`, as an absolute file URL.
 *
 * `pnpm --filter @edge-git/web build` runs the script with the *package* directory as the working directory, and the
 * kit's shell-embed plugin resolves its paths against `process.cwd()` unless `root` is given, so the root is pinned
 * here rather than assumed. Absolute, because the plugin resolves a relative root against `process.cwd()` too.
 */
const APP_WEB = pathToFileURL(import.meta.dirname).href;

const API_TARGET = 'http://localhost:8787';

/**
 * `/search` and `/snippets` are both SPA routes and API prefixes. Document navigations (`Accept: text/html`) must keep
 * serving `index.html`; only data fetches proxy to the worker. `/users` needs no bypass: no SPA route shares the
 * prefix (profiles live at `/:username`).
 */
const spaFallback = (request: { headers: Record<string, string | string[] | undefined> }): string | undefined => {
  const accept = request.headers['accept'];
  return typeof accept === 'string' && accept.includes('text/html') ? '/index.html' : undefined;
};

export default defineWebViteConfig({
  plugins: [react(), tailwindcss()],
  proxy: {
    // `origin: true` rewrites `Origin` / `Referer` to the worker's origin, so a local `/user` mutation passes the
    // worker's origin guard (development only; the kit refuses it for a non-loopback target).
    '/user': { target: API_TARGET, changeOrigin: true, origin: true },
    '/users': { target: API_TARGET, changeOrigin: true },
    '/repos': { target: API_TARGET, changeOrigin: true },
    '/search': { target: API_TARGET, changeOrigin: true, bypass: spaFallback },
    '/snippets': { target: API_TARGET, changeOrigin: true, bypass: spaFallback },
    '/realtime': { target: API_TARGET, changeOrigin: true, ws: true },
  },
  spaShell: {
    root: APP_WEB,
    path: '../api/src/generated/spa-shell.ts',
  },
});
