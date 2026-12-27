# The pictures of the spells

The pictures in `public/assets/spells/` were made for this project with an image generator. The originals are PNG files of 256x256 pixels and are not in the repository. The game has them as WebP files of 192x192 pixels, about 9 KB each, and loads one only when it is shown.

To make the small files again, or to add one:

1. Name the original like the spell, in small letters without spaces and signs: `strongicestrike.png`.
2. Run `node scripts/make-spell-pictures.mjs <folder with the originals>`.
3. Put the name of a new file into the list in `src/lib/spells.ts`.

A spell finds its picture by its name, then by its name with "Rune" (older servers leave that word out), then by its words when a server has another name for it. A spell without a painted picture gets a small one made from its words (`src/lib/gamepad/spellPictures.ts`). `src/__tests__/spellPictures.test.ts` lists the spells without one.
