/**
 * Death dialog — a full-screen modal shown when the server announces the
 * player's death, in place of the silent dump to the login screen. It
 * deliberately lives OUTSIDE the per-session teardown in jamera/main.ts:
 * death drops the connection while the dialog is showing, and it must
 * survive that teardown so the player reads "You are dead." instead of
 * an unexplained "Disconnected." Self-contained component (settingsPane
 * pattern): injected styles, no page-CSS deps.
 */

import './ui/gamePanel.css';
import type { GameClientState } from './net/common/GameClient';

export interface DeathDialogOptions {
  /** Fired when the player taps Continue (or presses Escape). */
  onContinue(): void;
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
    .death-dialog .death-card { width: calc(440*var(--gp-u)); align-items: center; padding: calc(24*var(--gp-u)); text-align: center; }
    .death-card .skull { font-size: calc(56*var(--gp-u)); line-height: 1.1; }
    .death-card .subtitle { margin: calc(8*var(--gp-u)) 0 calc(20*var(--gp-u)); color: var(--gp-soft); }
  `;
  document.head.appendChild(style);
}

// A second death signal (Jamera sends both the text message and, on
// standard servers, 0x28) must not stack a second modal.
let active: DeathDialogHandle | null = null;

/**
 * Continue after a death. Usually the server closed the game by now, and the page is already on its way back to the
 * characters: that new connection stays. Only a Continue that comes before the server's close ends the game itself.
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
  const skull = document.createElement('div');
  skull.className = 'skull';
  skull.textContent = '💀';
  const title = document.createElement('h2');
  title.className = 'title gp-title';
  title.textContent = 'You are dead.';
  const subtitle = document.createElement('div');
  subtitle.className = 'subtitle';
  subtitle.textContent = 'Your character will respawn at the temple.';
  const continueBtn = document.createElement('button');
  continueBtn.type = 'button';
  continueBtn.className = 'continue gp-button';
  continueBtn.textContent = 'Continue';
  card.append(skull, title, subtitle, continueBtn);
  el.appendChild(card);
  (opts.parent ?? document.body).appendChild(el);
  // Focus the primary action: Enter/Space dismisses immediately, and
  // screen readers announce the dialog through the focus move.
  continueBtn.focus();

  const destroy = (): void => {
    document.removeEventListener('keydown', onKeyDown);
    el.remove();
    active = null;
  };
  const proceed = (): void => {
    destroy();
    opts.onContinue();
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    // Other document-level Escape listeners (full chat, menus) must not
    // also fire from behind the modal.
    e.preventDefault();
    e.stopPropagation();
    proceed();
  };
  continueBtn.addEventListener('click', proceed);
  document.addEventListener('keydown', onKeyDown);

  const handle: DeathDialogHandle = { el, destroy };
  active = handle;
  return handle;
}
