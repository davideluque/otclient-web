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
      color: var(--gp-text);
    }
    .chat-channel-picker > * + * { margin-top: calc(8*var(--px)); }
    .chat-channel-picker h2 { flex: none; }
    .chat-channel-picker .chat-channel-list { display: flex; flex-direction: column; }
    .chat-channel-picker .chat-channel-list .gp-button { margin-bottom: calc(6*var(--gp-u)); text-align: left; }
    .chat-channel-picker .chat-channel-status { color: var(--gp-soft); }
  `;
  document.head.appendChild(style);
}

/**
 * The channel list: one button per joinable channel, and Back. Plain buttons
 * inside the chat surface, so touch, keyboard and the controller's D-pad
 * all reach every entry. `done` runs after a choice or Back.
 */
export function createChannelPicker(actions: ChatChannelActions, done: () => void): ChannelPickerHandle {
  ensureStyles();
  const el = document.createElement('div');
  el.className = 'chat-channel-picker';
  el.setAttribute('aria-label', 'Channels');

  const title = document.createElement('h2');
  title.className = 'gp-title';
  title.textContent = 'Open a channel';

  const list = document.createElement('div');
  list.className = 'chat-channel-list gp-list';
  const stopFade = watchFade(list);
  const status = document.createElement('div');
  status.className = 'chat-channel-status';
  status.textContent = 'Loading channels…';
  list.appendChild(status);

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'chat-channel-back gp-button gp-touch';
  backBtn.textContent = 'Back';
  // The controller's Back presses the first [data-pad-back] in the surface.
  backBtn.dataset.padBack = '';

  el.append(title, list, backBtn);

  let destroyed = false;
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
      btn.className = 'gp-button';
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
