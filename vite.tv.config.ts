import { defineConfig, loadEnv } from 'vite';
import { gameNameHtml } from './scripts/game-name-html.mjs';
import { assets860Serving } from './scripts/assets-860-serving.mjs';
import { secondServerForPage } from './scripts/second-server.mjs';
import { tvLanServing } from './scripts/tv-lan-serving.mjs';
import { buildStamp } from './scripts/build-version.ts';

export default defineConfig(({ mode, command }) => ({
  plugins: [gameNameHtml(), tvLanServing(), assets860Serving()],
  // From OT2_* in .env.tv.local, so one setting serves the proxy and the page.
  define: {
    'import.meta.env.BUILD_STAMP': buildStamp(command, import.meta.dirname),
    'import.meta.env.VITE_SECOND_SERVER': JSON.stringify(process.env['VITE_SECOND_SERVER']
      ?? secondServerForPage(loadEnv(mode, import.meta.dirname, ['OT2_', 'WS_PORT', 'WS2_']))),
  },
  build: {
    target: ['chrome79', 'es2019'],
    cssTarget: 'chrome79',
    outDir: 'dist-tv',
    modulePreload: false,
    sourcemap: true,
    rolldownOptions: { input: 'play.html' },
  },
}));
