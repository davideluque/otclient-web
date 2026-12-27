// Serves the private 8.60 asset set (docs/assets-860.md) under /assets/860/
// from a folder outside the repository, in `vite` and `vite preview`. The
// folder comes from OTCLIENT_ASSETS_860 in .env.local or the environment.
// Builds never contain the set.
import { createReadStream } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadEnv } from 'vite';

const ROUTE = 'assets/860/';
/** The set is one flat folder; anything else (dot files, sub folders, '..') does not exist. */
const FILE_NAME = /^\w[\w-]*(?:\.\w+)+$/;
/** Names that change with the content. */
const HASHED_NAME = /^(?:things|items|sheet|whole-map-\d+)-[0-9a-f]{16}\.\w+$/;
const TYPES = { json: 'application/json', png: 'image/png' };

export function assets860Middleware(directory, base = '/') {
  const prefix = base + ROUTE;
  return async (req, res, next) => {
    const pathname = (req.url ?? '').split(/[?#]/)[0];
    if (!pathname.startsWith(prefix)) return next();
    const name = pathname.slice(prefix.length);
    const file = join(directory, name);
    const info = FILE_NAME.test(name) && (req.method === 'GET' || req.method === 'HEAD')
      ? await stat(file).catch(() => null) : null;
    if (!info?.isFile()) {
      // Not next(): Vite would answer an unknown path with the index page.
      res.statusCode = 404;
      return res.end();
    }
    res.setHeader('Content-Type', TYPES[name.split('.').pop()] ?? 'application/octet-stream');
    res.setHeader('Content-Length', info.size);
    if (HASHED_NAME.test(name)) {
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    } else {
      const etag = `W/"${info.size}-${Math.round(info.mtimeMs)}"`;
      res.setHeader('Cache-Control', name === 'manifest.json' ? 'no-store' : 'private, no-cache');
      res.setHeader('ETag', etag);
      if (req.headers['if-none-match'] === etag) {
        res.removeHeader('Content-Length');
        res.statusCode = 304;
        return res.end();
      }
    }
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  };
}

export function assets860Serving() {
  let config;
  const serve = (server) => {
    const directory = loadEnv(config.mode, config.envDir || config.root, 'OTCLIENT_').OTCLIENT_ASSETS_860;
    if (directory) server.middlewares.use(assets860Middleware(resolve(config.root, directory), config.base));
  };
  return {
    name: 'assets-860-serving',
    configResolved(resolved) { config = resolved; },
    configureServer: serve,
    configurePreviewServer: serve,
    async closeBundle() {
      if (config.command !== 'build') return;
      // Vite copies public/ as a whole, so drop a set someone put in there.
      const copied = resolve(config.root, config.build.outDir, ROUTE);
      if (!await stat(copied).catch(() => null)) return;
      await rm(copied, { recursive: true });
      config.logger.warn('Left public/assets/860 out of the build: the 8.60 asset set is private.');
    },
  };
}
