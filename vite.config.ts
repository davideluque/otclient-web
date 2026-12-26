import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { gameNameHtml } from './scripts/game-name-html.mjs';
import { assets860Serving } from './scripts/assets-860-serving.mjs';

/**
 * Multi-page setup: `jamera.html` is the game, `index.html`
 * leads to it, `map.html` is the offline map viewer. Without explicit input entries
 * Vite only bundles `index.html`, so the production build would 404 on
 * the jamera page even though it works under `npm run dev`.
 */
export default defineConfig({
  plugins: [gameNameHtml(), assets860Serving()],
  build: {
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        jamera: resolve(import.meta.dirname, 'jamera.html'),
        map: resolve(import.meta.dirname, 'map.html'),
        'ui-components': resolve(import.meta.dirname, 'ui-components.html'),
      },
    },
  },
});
