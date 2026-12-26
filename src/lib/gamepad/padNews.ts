import { hidePopup, showPopup } from '../ui/popup';
import { padName } from './buttonNames';

interface Known { index: number; id: string }
const same = (a: Known | null, b: Known | null) => a?.index === b?.index && a?.id === b?.id;

/**
 * Says which controller connected or disconnected (#858). It gets every look at the controllers: `pads` is
 * all the browser shows, `used` the one pressed last. Going from the mouse to the controller is no news.
 */
export function createPadNews(tv: boolean): (pads: readonly (Gamepad | null)[], used: Gamepad | null) => void {
  const there = new Map<number, string>();
  let last: Known | null = null, told: Known | null = null;
  function connected({ index, id }: Gamepad): void {
    told = { index, id };
    showPopup(padName(id) + ' connected');
  }
  function disconnected(id: string, another: boolean): void {
    const text = padName(id) + ' disconnected';
    if (another) showPopup(text);
    else showPopup('Connect it again and press a button, or go on with mouse and keyboard.', { title: text, ms: 8000 });
  }
  return (pads, used) => {
    for (const [index, id] of there) {
      const pad = pads[index];
      if (pad?.connected && pad.id === id) continue;
      there.delete(index);
      if (same(last, { index, id })) last = null;
      // A TV has its own dialog for this, and "connected" is no longer true.
      if (!tv) disconnected(id, used !== null); else if (same(told, { index, id })) hidePopup();
    }
    // At the first press a browser may show several at once: the pressed one counts.
    let came: Gamepad | null = null;
    for (const pad of pads) {
      if (!pad?.connected || there.has(pad.index)) continue;
      there.set(pad.index, pad.id);
      if (!came || pad === used) came = pad;
    }
    const swapped = used !== null && !same(last, used);
    if (used && swapped) last = { index: used.index, id: used.id };
    // A TV also lists what nobody uses: there only a press counts.
    if (came && !tv) connected(came);
    else if (used && swapped && (tv || !same(told, used))) connected(used);
  };
}
