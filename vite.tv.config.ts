import { defineConfig } from 'vite';
import { tvLanServing } from './scripts/tv-lan-serving.mjs';

export default defineConfig({
  plugins: [tvLanServing()],
  build: {
    target: ['chrome79', 'es2019'],
    cssTarget: 'chrome79',
    outDir: 'dist-tv',
    modulePreload: false,
    sourcemap: true,
    rolldownOptions: { input: 'jamera.html' },
  },
});
