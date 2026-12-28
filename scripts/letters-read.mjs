/** Saved in the browser of every test: somebody who has read the letters for new players, so none comes over the game (e2e-letters.mjs has its own). */
export const lettersRead = {
  name: 'otclient.letters',
  value: JSON.stringify(Object.fromEntries(['welcome','two-spells','heal-early','attack','loot','ladder','talk','depot','new-spells','more-hotkeys']
    .map(id => [id, true]))),
};
