import { parseHotkey } from '../hotkey';
import { onPageBack } from '../pageBack';
import { drawHotkeyItem, hotkeyItemName } from '../items/hotkeyItems';
import { spellIconUrl } from '../spells';
import { actionIconUrl } from './actionIcons';
import { bindingLabel, namedAction } from './actions';
import type { Button } from './mapping';
import { ownWordsUrl, paintedSpellUrl } from './spellPictures';
import { turnBindings } from './gestures';

export function hotkeyImage(src: string, alt: string): HTMLImageElement {
  const image = document.createElement('img');
  image.className = 'hotkey-picture';
  image.src = src;
  image.alt = alt;
  return image;
}

onPageBack(() => {
  for (const image of document.querySelectorAll<HTMLImageElement>('img.hotkey-picture')) {
    const slot = image.parentNode, src = image.getAttribute('src')!;
    const next = hotkeyImage(src, image.alt);
    const swap = () => {
      if (image.isConnected && image.parentNode === slot && image.getAttribute('src') === src) image.replaceWith(next);
    };
    if (next.decode) void next.decode().then(swap, swap);
    else swap();
  }
});

const stroke = 'fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"';
const svg = (body: string) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + body + '</svg>';
/** PlayStation's symbols, drawn: the font's own differ in size and weight. */
export const symbols: Partial<Record<Button, string>> = {
  cross: svg(`<path ${stroke} d="M6 6l12 12M18 6L6 18"/>`),
  circle: svg(`<circle ${stroke} cx="12" cy="12" r="7"/>`),
  square: svg(`<path ${stroke} d="M5.8 5.8h12.4v12.4H5.8z"/>`),
  triangle: svg(`<path ${stroke} d="M12 4.6L20 18H4z"/>`),
};

/** "Heal Friend · Bob", "Inventory", or the words of a spell this server does not have. */
export function hotkeyName(binding: string): string {
  const { spell, tag, item } = parseHotkey(binding);
  if (item) return hotkeyItemName(item) + (tag ? ' · ' + tag : '');
  if (spell) return spell.name + (tag ? ' · ' + tag : '');
  return turnBindings.find(turn => turn.id === binding)?.label ?? bindingLabel(binding);
}

/** The picture of what a button does: an item, a spell, an action, or a sign for the player's own words. */
export function drawHotkey(art: HTMLElement, binding: string): void {
  art.replaceChildren();
  if (!binding) return;
  const command = namedAction(binding), hotkey = command ? undefined : parseHotkey(binding);
  const src = command ? actionIconUrl(command.id) : hotkey?.spell ? spellIconUrl(hotkey.spell) ?? paintedSpellUrl(hotkey.spell) : hotkey?.text !== undefined && ownWordsUrl();
  if (hotkey?.item) drawHotkeyItem(art, hotkey.item);
  else if (src) art.appendChild(hotkeyImage(src, hotkeyName(binding)));
  else {
    const glyph = art.appendChild(document.createElement('span'));
    glyph.className = 'glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.dataset.glyph = '•';
  }
  // Who a spell is for, or the short name of the player's own words.
  if (hotkey?.tag) {
    const tag = art.appendChild(document.createElement('span'));
    tag.className = 'pad-tag';
    tag.textContent = hotkey.tag;
  }
}
