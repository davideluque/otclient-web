// Preview-server caching for the TV build served over the LAN (`npm run tv:play`).
//
// Vite preview sends `Cache-Control: no-cache` for every file, so each TV
// launch revalidates every module and stylesheet one round trip at a time
// (the TV build disables module preloading). Content-hashed bundles in
// /assets/ never change under the same name, so mark them immutable and let
// launches after the first skip those requests. Unversioned files (the HTML,
// compat.js, the game data in /assets/<version>/) keep revalidating.
const HASHED_BUNDLE = /^\/assets\/[\w.-]+-[\w-]{8}\.(?:js|css)$/;

export function tvLanServing() {
  return {
    name: 'tv-lan-serving',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0];
        // sirv keeps a header that is already set, so this replaces its no-cache.
        if (HASHED_BUNDLE.test(pathname)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        next();
      });
    },
  };
}
