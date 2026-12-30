import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { gameNameHtml } from './scripts/game-name-html.mjs';
import { assets860Serving } from './scripts/assets-860-serving.mjs';
import { buildStamp } from './scripts/build-version.ts';

/**
 * Multi-page setup: `index.html` is the offline-OTBM demo; `play.html`
 * starts the online game client. Without explicit input entries
 * Vite only bundles `index.html`, so the production build would 404 on
 * the game page even though it works under `npm run dev`.
 */
export default defineConfig(({ command }) => ({
  define: { 'import.meta.env.BUILD_STAMP': buildStamp(command, import.meta.dirname) },
  plugins: [gameNameHtml(), assets860Serving()],
  build: {
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        play: resolve(import.meta.dirname, 'play.html'),
        map: resolve(import.meta.dirname, 'map.html'),
        'ui-components': resolve(import.meta.dirname, 'ui-components.html'),
      },
    },
  },
}));
