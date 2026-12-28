const name = 'otclient.letters', hints = {enabled:false};
export const hintsOff = {name, value:JSON.stringify({hints})};

/** A returning player who has read every letter and turned off hints. */
export const lettersRead = {
  name,
  value: JSON.stringify({letters: Object.fromEntries(['welcome','two-spells','heal-early','attack','loot','ladder','talk','depot','new-spells','more-hotkeys']
    .map(id => [id, true])), hints}),
};
