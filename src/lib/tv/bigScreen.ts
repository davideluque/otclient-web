import './tv.css';
import { LAYOUT_EVENT, type InterfaceSize } from '../screenLayout';

/**
 * Shows the arrangement of the TV (html.tv-layout) at the chosen size, on a TV
 * and on a computer; null brings back the view of a phone. A computer gets no
 * TV margins (html.computer).
 */
export function showBigScreen(size: InterfaceSize | null, tv = false): void {
  const root = document.documentElement, changes = root.classList.contains('tv-layout') !== (size !== null);
  root.classList.toggle('tv-layout', size !== null);
  root.classList.toggle('computer', size !== null && !tv);
  if (size) root.dataset.uiSize = size; else delete root.dataset.uiSize;
  if (changes) window.dispatchEvent(new Event(LAYOUT_EVENT));
}
