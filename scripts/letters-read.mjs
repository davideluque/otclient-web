/** Saved in the browser of every test: somebody who has read the letters for new players, so none comes over the game (e2e-letters.mjs has its own). */
export const lettersRead = {
  name: 'jamera.letters',
  value: JSON.stringify(['welcome','two-spells','heal-early','attack','loot','ladder','talk','depot','new-spells','more-hotkeys']
    .map(id => ({id, ways:['pad','touch','keys'], at:0}))),
};
