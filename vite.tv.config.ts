import { defineConfig } from 'vite';
import { gameNameHtml } from './scripts/game-name-html.mjs';
import { assets860Serving } from './scripts/assets-860-serving.mjs';
import { tvLanServing } from './scripts/tv-lan-serving.mjs';

export default defineConfig({
  publicDir: process.env['OTCLIENT_PUBLIC_DIR'] || 'public', // see vite.config.ts
  plugins: [gameNameHtml(), tvLanServing(), assets860Serving()],
  build: {
    target: ['chrome79', 'es2019'],
    cssTarget: 'chrome79',
    outDir: 'dist-tv',
    modulePreload: false,
    sourcemap: true,
    rolldownOptions: { input: 'jamera.html' },
  },
});
