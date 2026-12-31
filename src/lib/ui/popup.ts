import './gamePanel.css';
import './popup.css';

let popup: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * A short message over the page, gone by itself after `ms`. It stands in nobody's way: it moves nothing,
 * takes no focus and no clicks. One at a time: a new one takes the place of the last, which is old news by then.
 */
export function showPopup(text: string, { title = '', ms = 4000, picture, more }: { title?: string; ms?: number; picture?: HTMLElement; more?: string } = {}): void {
  if (!popup) {
    popup = document.createElement('div');
    popup.className = 'gp-panel gp-popup';
    popup.setAttribute('role', 'status');
  }
  const el = popup, body = document.createElement('p'), parts: HTMLElement[] = [body];
  body.textContent = text;
  if (title) {
    const heading = document.createElement('strong');
    heading.textContent = title;
    parts.unshift(heading);
  }
  if (more) parts.push(Object.assign(document.createElement('p'), { textContent: more }));
  el.classList.toggle('with-picture', !!picture);
  el.replaceChildren(...picture ? [picture] : [], ...parts);
  if (!el.isConnected) document.body.appendChild(el);
  clearTimeout(timer);
  timer = setTimeout(hidePopup, ms);
}

/** For news that is no longer true. */
export function hidePopup(): void {
  clearTimeout(timer);
  popup?.remove();
}
