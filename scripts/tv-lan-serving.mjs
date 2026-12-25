// Preview-server caching for the TV build served over the LAN (`npm run tv:play`).
//
// Vite preview sends `Cache-Control: no-cache` for every file, so each TV
// launch revalidates every module and stylesheet one round trip at a time
// (the TV build disables module preloading). Content-hashed bundles in
// /assets/ never change under the same name, so mark them immutable and let
// launches after the first skip those requests. Unversioned files (the HTML,
// compat.js, the game data in /assets/<version>/) keep revalidating.
const HASHED_BUNDLE = /^\/assets\/[\w.-]+-[\w-]{8}\.(?:js|css)$/;

/**
 * Where the plain address leads in this computer's browser, or null for other
 * paths. `env` is .env.tv.local: with a second server (Canary) that one is played.
 */
export function browserPage(url, host, env) {
  if ((url ?? '').split('?')[0] !== '/' || !host) return null;
  const { hostname } = new URL('http://' + host);
  const query = new URLSearchParams({ proxy: `ws://${hostname}:${env.WS_PORT || '8090'}` });
  if (env.OT2_HOST) query.set('server', 'second');
  return '/jamera.html?' + query;
}

export function tvLanServing() {
  return {
    name: 'tv-lan-serving',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0];
        const page = browserPage(req.url, req.headers.host, process.env);
        if (page) {
          res.writeHead(302, { Location: page, 'Cache-Control': 'no-store' }).end();
          return;
        }
        // sirv keeps a header that is already set, so this replaces its no-cache.
        if (HASHED_BUNDLE.test(pathname)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        next();
      });
    },
  };
}
