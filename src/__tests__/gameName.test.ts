import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { GAME_NAME } from '../lib/gameName';

const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

it('is the same in the files that cannot import it', () => {
  const manifest = JSON.parse(read('public/manifest.json'));
  expect([manifest.name, manifest.short_name]).toEqual([GAME_NAME, GAME_NAME]);
  expect(JSON.parse(read('platforms/webos/shell/appinfo.json')).title).toBe(GAME_NAME);
  expect(read('public/door.html')).toContain(`<title>${GAME_NAME}</title>`);
  expect(read('public/door.html')).toContain(`<h1>${GAME_NAME}</h1>`);
  expect(read('platforms/webos/shell/index.html')).toContain(`<title>${GAME_NAME}</title>`);
});

it.each(['index.html', 'play.html', 'map.html'])('%s takes it from the build', (page) => {
  expect(read(page)).toMatch(/<title>%GAME_NAME%/);
});
