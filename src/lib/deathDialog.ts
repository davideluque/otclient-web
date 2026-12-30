/**
 * Death dialog — a full-screen modal shown when the server announces the
 * player's death, in place of the silent dump to the login screen. It
 * deliberately lives OUTSIDE the per-session teardown in jamera/main.ts:
 * death drops the connection while the dialog is showing, and it must
 * survive that teardown so the player reads "You are dead" instead of
 * an unexplained "Disconnected." The words and the two ways out are those of
 * the original client. Self-contained component (settingsPane
 * pattern): injected styles, no page-CSS deps.
 */

import './ui/gamePanel.css';
import type { GameClientState } from './net/common/GameClient';

export interface DeathDialogOptions {
  /** Ok: straight back into the game with the same character. */
  onOk(): void;
  /** Cancel or Escape: to the characters. */
  onCancel(): void;
  parent?: HTMLElement;
}

export interface DeathDialogHandle {
  readonly el: HTMLElement;
  destroy(): void;
}

const STYLE_ID = 'death-dialog-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .death-dialog { z-index: 100; background: rgba(0,0,0,.75); }
    .gp-panel.death-card { width: calc(560*var(--gp-u)); padding: calc(24*var(--gp-u)) calc(28*var(--gp-u)); }
    .death-card p { margin: calc(18*var(--gp-u)) 0 0; line-height: 1.45; }
    .death-card .death-ways { display: flex; justify-content: flex-end; margin-top: calc(28*var(--gp-u)); }
    .death-card .gp-button { min-width: calc(130*var(--gp-u)); min-height: calc(46*var(--gp-u)); margin-left: calc(14*var(--gp-u)); }
    .death-card .gp-hints { margin-top: calc(22*var(--gp-u)); }
    @media (max-width: 899px), (max-height: 499px) {
      .gp-panel.death-card { width: 440px; padding: calc(20*var(--px)); }
      .death-card .death-ways { margin-top: calc(24*var(--px)); }
      .death-card .gp-button { flex: 1; min-height: calc(48*var(--px)); margin-left: calc(12*var(--px)); }
      .death-card .gp-button:first-child { margin-left: 0; }
    }
  `;
  document.head.appendChild(style);
}

// A second death signal (Jamera sends both the text message and, on
// standard servers, 0x28) must not stack a second modal.
let active: DeathDialogHandle | null = null;

/** How long a key or a button of the controller may still be meant for the fight. */
const STRAY_PRESS_MS = 1000;

/**
 * Cancel after a death. Usually the server closed the game by now, and the page is already on its way back to the
 * characters: that new connection stays. Only a Cancel that comes before the server's close ends the game itself.
 */
export function leaveDeadGame(client: { getState(): GameClientState; disconnect(): void }): void {
  if (client.getState() === 'in_game') client.disconnect();
}

export function showDeathDialog(opts: DeathDialogOptions): DeathDialogHandle {
  // isConnected guards against a stale handle whose element something
  // external removed — that would otherwise block every future dialog.
  if (active && active.el.isConnected) return active;
  active = null;
  ensureStyles();

  const el = document.createElement('div');
  el.className = 'death-dialog gp-shade open';

  const card = document.createElement('div');
  card.className = 'death-card gp-panel gp-card';
  card.setAttribute('role', 'alertdialog');
  card.setAttribute('aria-label', 'You are dead');
  const title = document.createElement('h2');
  title.className = 'title gp-title';
  title.textContent = 'You are dead';
  card.append(title);
  for (const text of [
    'Alas! Brave adventurer, you have met a sad fate. But do not despair, for the gods will bring you back into this world in exchange for a small sacrifice.',
    'Simply click on Ok to resume your journeys!',
  ]) card.appendChild(document.createElement('p')).textContent = text;
  const ways = document.createElement('div');
  ways.className = 'death-ways';
  const shownAt = performance.now();
  const [ok] = (['Ok', 'Cancel'] as const).map(label => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = label.toLowerCase() + ' gp-button';
    button.textContent = label;
    button.addEventListener('click', event => {
      // Keys and the controller press without a pointer (detail 0).
      if (event.detail === 0 && performance.now() - shownAt < STRAY_PRESS_MS) return;
      leave(label === 'Ok' ? opts.onOk : opts.onCancel);
    });
    return ways.appendChild(button);
  });
  card.appendChild(ways);
  el.appendChild(card);
  (opts.parent ?? document.body).appendChild(el);
  // Enter takes the first way, and screen readers announce the dialog through the focus move.
  ok.focus();

  const destroy = (): void => {
    document.removeEventListener('keydown', onKeyDown);
    el.remove();
    active = null;
  };
  const leave = (way: () => void): void => {
    destroy();
    way();
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    // Other document-level Escape listeners (full chat, menus) must not
    // also fire from behind the modal.
    e.preventDefault();
    e.stopPropagation();
    ways.querySelector<HTMLButtonElement>('.cancel')!.click();
  };
  document.addEventListener('keydown', onKeyDown);

  const handle: DeathDialogHandle = { el, destroy };
  active = handle;
  return handle;
}
