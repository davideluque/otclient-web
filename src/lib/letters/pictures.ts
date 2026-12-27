import type { PictureName } from './letters';

/** Painted for this game. Each is a file of its own, loaded when its letter is shown. */
const files = import.meta.glob<string>('./pictures/*.webp', { eager: true, query: '?url', import: 'default' });

export const pictureUrl = (name: PictureName): string => files[`./pictures/${name}.webp`];
export function letterPicture(name: PictureName): HTMLImageElement {
  const image = document.createElement('img');
  image.src = pictureUrl(name);
  image.alt = ''; // The words beside it say it all.
  image.draggable = false;
  return image;
}
