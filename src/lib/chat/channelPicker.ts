import { watchFade } from '../ui/gamePanel';
import type { ChatChannelInfo } from '../net/common/types';

/**
 * What the chat views can ask of the server about channels. The binding
 * implements it with the protocol's channel packets; views only see this.
 */
export interface ChatChannelActions {
  /** Ask for the channels this player may join; `onList` gets the reply. */
  requestList(onList: (channels: readonly ChatChannelInfo[]) => void): void;
  /** Join a channel. Its tab appears when the server confirms. */
  open(channelId: number): void;
  /** Start a private conversation. Its tab appears when the server confirms. */
  openPrivate(name: string): void;
  /** Close a tab; server channels are left on the server too. */
  close(channelId: number): void;
}

export interface ChannelPickerHandle {
  readonly el: HTMLElement;
  destroy(): void;
}

const STYLE_ID = 'chat-channel-picker-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .chat-channel-picker {
      flex: 1; min-height: 0; display: flex; flex-direction: column;
      padding: 10px 12px; color: var(--gp-text);
    }
    .chat-channel-picker > * + * { margin-top: 8px; }
    .chat-channel-picker h2 { margin: 0; color: var(--gp-gold); font-family: var(--gp-title-font); font-size: 1.01rem; font-weight: 600; }
    .chat-channel-picker .chat-channel-list { display: flex; flex-direction: column; }
    .chat-channel-picker .chat-channel-list button { flex: none; }
    .chat-channel-picker .chat-channel-list > * + * { margin-top: 4px; }
    .chat-channel-picker .chat-channel-status { color: var(--gp-soft); font-size: 0.9rem; }
    .chat-channel-picker button {
      background: var(--gp-raised); color: var(--gp-text); border: 1px solid var(--gp-frame); border-radius: 4px;
      padding: 8px 12px; min-height: 40px; text-align: left; cursor: pointer; font-size: 0.95rem;
    }
    .chat-channel-picker button:focus-visible { outline: 2px solid var(--gp-selected); outline-offset: 1px; }
    .chat-channel-picker .chat-channel-private { display: flex; }
    .chat-channel-picker .chat-channel-private > * + * { margin-left: 6px; }
    .chat-channel-picker .chat-channel-private input {
      flex: 1; min-width: 0; background: var(--gp-sunken); color: var(--gp-text); border: 1px solid var(--gp-frame);
      border-radius: 4px; padding: 8px 10px; font-size: 16px; outline: none;
    }
    .chat-channel-picker .chat-channel-private button { text-align: center; }
  `;
  document.head.appendChild(style);
}

/**
 * The channel list: one button per joinable channel, a field to start a
 * private conversation by name, and Back. Plain buttons and a text field
 * inside the chat surface, so touch, keyboard and the controller's D-pad
 * all reach every entry. `done` runs after a choice or Back.
 */
export function createChannelPicker(actions: ChatChannelActions, done: () => void): ChannelPickerHandle {
  ensureStyles();
  const el = document.createElement('div');
  el.className = 'chat-channel-picker';
  el.setAttribute('aria-label', 'Channels');

  const title = document.createElement('h2');
  title.textContent = 'Open a channel';

  const list = document.createElement('div');
  list.className = 'chat-channel-list gp-list';
  const stopFade = watchFade(list);
  const status = document.createElement('div');
  status.className = 'chat-channel-status';
  status.textContent = 'Loading channels…';
  list.appendChild(status);

  const privateRow = document.createElement('div');
  privateRow.className = 'chat-channel-private';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.autocomplete = 'off';
  nameInput.placeholder = 'Player name';
  nameInput.setAttribute('aria-label', 'Private chat with');
  const privateBtn = document.createElement('button');
  privateBtn.type = 'button';
  privateBtn.textContent = 'Private chat';
  privateRow.append(nameInput, privateBtn);

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'chat-channel-back';
  backBtn.textContent = 'Back';
  // The controller's Back presses the first [data-pad-back] in the surface.
  backBtn.dataset.padBack = '';

  el.append(title, list, privateRow, backBtn);

  let destroyed = false;
  const openPrivate = (): void => {
    const name = nameInput.value.trim();
    if (!name) return;
    actions.openPrivate(name);
    done();
  };
  privateBtn.addEventListener('click', openPrivate);
  nameInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    openPrivate();
  });
  backBtn.addEventListener('click', () => done());

  actions.requestList((channels) => {
    if (destroyed) return;
    list.replaceChildren();
    if (channels.length === 0) {
      status.textContent = 'No channels available.';
      list.appendChild(status);
      return;
    }
    for (const channel of channels) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = channel.name;
      btn.dataset.channelId = String(channel.id);
      btn.addEventListener('click', () => {
        actions.open(channel.id);
        done();
      });
      list.appendChild(btn);
    }
    // Keep focus inside the picker for keyboard and controller users.
    if (el.contains(document.activeElement)) return;
    (list.firstElementChild as HTMLElement | null)?.focus();
  });

  return {
    el,
    destroy: () => {
      destroyed = true;
      stopFade();
      el.remove();
    },
  };
}
