import '../ui/popup.css';
import './letters.css';
import { drawHotkey } from '../gamepad/hotkeyArt';
import { onPadChange, showHints, showNamedText, type PadInputDetail, type PanelButtonName } from '../ui/gamePanel';
import type { Letter } from './letters';
import { letterPicture } from './pictures';

/** A press sooner than this was meant for the game. */
export const READ_MS = 1000;

/** The text of a letter: `{cross}` becomes the button, `[[exura]]` the picture of that hotkey. */
export function writeLetter(el: HTMLElement, text: string, name: PanelButtonName | null): void {
  el.replaceChildren(...text.split(/\[\[(.+?)\]\]/).map((part, i) => {
    const piece = document.createElement('span');
    if (i % 2) { piece.className = 'letter-hotkey'; drawHotkey(piece, part); } else showNamedText(piece, part, name);
    return piece;
  }));
}

export interface LetterWindow { readonly el: HTMLElement; refresh(): void; ready(): boolean; ok(): boolean; close(): void }

/**
 * A letter over the game (#1043). It is no window: the game goes on, and every button but the one for OK still
 * belongs to it. `text` is asked again when the player takes another controller or none.
 */
export function openLetter(letter: Letter, text: () => string, buttonName: () => PanelButtonName | null, onOk: () => void): LetterWindow {
  const since = performance.now();
  const el = document.createElement('aside');
  el.className = 'gp-panel gp-popup gp-letter';
  el.setAttribute('role', 'status');
  const title = document.createElement('strong'), body = document.createElement('p'), foot = document.createElement('div');
  title.textContent = letter.title;
  foot.className = 'foot';
  const button = document.createElement('button'), hints = document.createElement('div');
  button.type = 'button';
  button.tabIndex = -1;
  button.className = 'gp-button';
  button.textContent = 'OK';
  // The game keeps the keyboard.
  button.addEventListener('mousedown', event => event.preventDefault());
  button.addEventListener('click', () => ok());
  hints.className = 'gp-hints';
  hints.addEventListener('pad-input', event => {
    if ((event as CustomEvent<PadInputDetail>).detail.input !== 'options') return;
    event.preventDefault();
    ok();
  });
  foot.append(hints, button);
  el.append(letterPicture(letter.picture), title, body, foot);
  let words = '';
  function draw(): void {
    const name = buttonName();
    words = text();
    writeLetter(body, words, name);
    showHints(hints, name, [[['options'], 'OK']]);
    button.classList.toggle('gp-touch', !!hints.childElementCount);
  }
  const ready = (): boolean => performance.now() - since >= READ_MS;
  /** False for a press that came too soon to be an answer. */
  function ok(): boolean {
    if (!ready()) return false;
    onOk();
    return true;
  }
  draw();
  const stop = onPadChange(draw);
  document.body.append(el);
  return { el, ready, ok, refresh() { if (text() !== words) draw(); }, close() { stop(); el.remove(); } };
}
