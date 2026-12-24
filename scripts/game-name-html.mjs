import { GAME_NAME } from '../src/lib/gameName.ts';

/** Vite plugin: writes the game's name into the pages. */
export function gameNameHtml() {
  return { name: 'game-name-html', transformIndexHtml: html => html.replaceAll('%GAME_NAME%', GAME_NAME) };
}
