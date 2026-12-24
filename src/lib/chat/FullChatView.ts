import { watchFade } from '../ui/gamePanel';
import { buildMessageRow } from './chatDom';
import { DEFAULT_CHANNEL_ID, PLAYTEST_CHANNEL_ID, type ChatManager } from './ChatManager';
import { createChannelPicker, type ChannelPickerHandle, type ChatChannelActions } from './channelPicker';
import type { GameProtocol } from '../net/common/types';
import { submitChatInput, type SendPacketFn } from './ChatUI';

/**
 * Full-screen chat interface — the second consumer of the ChatManager
 * API (the compact bottom overlay is the first; speech bubbles the
 * third). All of them subscribe to the same manager, so history,
 * channels, and routing are shared: send from here, see it there.
 * Opened from the game menu; ✕ / backdrop-tap / Escape close.
 */

export interface FullChatViewOptions {
  getDraft?: () => string;
  setDraft?: (text: string) => void;
  /** Called after close — host restores the previous presentation mode. */
  onClose?: () => void;
  /** Server channel actions; without them there is no channel list or tab closing. */
  channelActions?: ChatChannelActions;
}

export interface FullChatViewHandle {
  readonly el: HTMLElement;
  open(): void;
  /** Open the view on the channel list (needs `channelActions`). */
  openChannels(): void;
  close(): void;
  destroy(): void;
}

const STYLE_ID = 'full-chat-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .full-chat .full-chat-card { width: calc(1000*var(--gp-u)); height: 100%; }
    .full-chat-head { display: flex; flex: none; align-items: center; padding-bottom: calc(6*var(--gp-u)); border-bottom: 1px solid var(--gp-divider); }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .full-chat-tabs + * { margin-left: 4px; }
    .full-chat-tabs {
      display: flex; flex-wrap: wrap; flex: 1; min-width: 0; margin-bottom: -4px;
      /* Many conversations scroll here, past two and a half rows, so the messages and the input keep their place. */
      max-height: min(28vh, 5.2rem); overflow-x: hidden; overflow-y: auto; scrollbar-width: none;
    }
    .full-chat-tabs::-webkit-scrollbar { display: none; }
    .full-chat-tabs > * { margin: 0 4px 4px 0; }
    .full-chat-tabs button {
      background: var(--gp-raised); color: var(--gp-soft); border: 1px solid var(--gp-frame);
      border-radius: 4px; padding: 5px 12px; cursor: pointer;
      font-size: .9em; max-width: calc(100% - 4px); overflow-wrap: break-word; text-align: left;
    }
    .full-chat-tabs button.active { border-color: var(--gp-key-edge); background: var(--gp-key-edge); color: #fff; }
    .full-chat-tabs button.full-chat-tab-close { padding: 5px 9px; color: var(--gp-soft); }
    .full-chat-channels {
      background: var(--gp-raised); color: var(--gp-text); border: 1px solid var(--gp-frame); border-radius: 4px;
      padding: 5px 10px; cursor: pointer; font-size: .9em; flex-shrink: 0;
    }
    .full-chat-card.picking .full-chat-head,
    .full-chat-card.picking .full-chat-messages,
    .full-chat-card.picking .full-chat-input-row { display: none; }
    .full-chat-messages { flex-grow: 1; padding: calc(6*var(--gp-u)) 0; }
    .full-chat-messages .msg { margin: calc(4*var(--gp-u)) 0; overflow-wrap: break-word; overflow-wrap: anywhere; }
    .full-chat-messages .msg .timestamp { margin-right: .4em; color: var(--gp-soft); font-size: .85em; }
    .full-chat-input-row { display: flex; flex: none; padding-top: calc(8*var(--gp-u)); border-top: 1px solid var(--gp-divider); }
    .full-chat-input-row input { flex: 1; margin-right: 8px; }
  `;
  document.head.appendChild(style);
}

export function createFullChatView(
  chatManager: ChatManager,
  protocol: GameProtocol,
  sendPacket: SendPacketFn,
  parent: HTMLElement = document.body,
  viewOpts: FullChatViewOptions = {},
): FullChatViewHandle {
  ensureStyles();

  const el = document.createElement('div');
  el.className = 'full-chat gp-shade';
  el.innerHTML = `
    <div class="full-chat-card gp-panel gp-card">
      <div class="full-chat-head">
        <div class="full-chat-tabs"></div>
        <button class="full-chat-channels" type="button" aria-label="Channels" title="Channels">#</button>
        <button class="full-chat-close gp-close" type="button" aria-label="Close chat">✕</button>
      </div>
      <div class="full-chat-messages gp-list" data-pad-scroll></div>
      <div class="full-chat-input-row">
        <input type="text" class="gp-field" placeholder="Type a message..." autocomplete="off" />
        <button type="button" class="gp-button">Send</button>
      </div>
    </div>
  `;
  parent.appendChild(el);

  const tabsEl = el.querySelector('.full-chat-tabs') as HTMLElement;
  const messagesEl = el.querySelector('.full-chat-messages') as HTMLElement;
  const stopFade = watchFade(messagesEl);
  const inputEl = el.querySelector('.full-chat-input-row input') as HTMLInputElement;
  const sendBtn = el.querySelector('.full-chat-input-row button') as HTMLButtonElement;
  const closeBtn = el.querySelector('.full-chat-close') as HTMLButtonElement;
  const card = el.querySelector('.full-chat-card') as HTMLElement;
  const channelsBtn = el.querySelector('.full-chat-channels') as HTMLButtonElement;
  const actions = viewOpts.channelActions;
  if (!actions) channelsBtn.remove();
  let picker: ChannelPickerHandle | null = null;

  const closePicker = (): void => {
    if (!picker) return;
    picker.destroy();
    picker = null;
    card.classList.remove('picking');
    renderTabs();
    renderMessages();
    channelsBtn.focus();
  };
  const showPicker = (): void => {
    if (!actions || picker) return;
    picker = createChannelPicker(actions, closePicker);
    // First in the card: the controller's Back finds its [data-pad-back]
    // before the hidden head's Close button.
    card.prepend(picker.el);
    card.classList.add('picking');
  };
  channelsBtn.addEventListener('click', showPicker);

  const closable = (id: number): boolean => id !== DEFAULT_CHANNEL_ID && id !== PLAYTEST_CHANNEL_ID;

  const renderTabs = (): void => {
    tabsEl.replaceChildren();
    for (const channel of chatManager.channelList) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = channel.name;
      if (channel.id === chatManager.activeChannelId) btn.classList.add('active');
      btn.addEventListener('click', () => {
        chatManager.setActiveChannel(channel.id);
        renderTabs();
        renderMessages();
      });
      tabsEl.appendChild(btn);
      if (actions && channel.id === chatManager.activeChannelId && closable(channel.id)) {
        const closeTab = document.createElement('button');
        closeTab.type = 'button';
        closeTab.className = 'full-chat-tab-close';
        closeTab.textContent = '×';
        // Not "Close …": the controller's Back presses the first such button.
        closeTab.setAttribute('aria-label', `Leave ${channel.name}`);
        closeTab.addEventListener('click', () => actions.close(channel.id));
        tabsEl.appendChild(closeTab);
      }
    }
    tabsEl.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  };

  const renderMessages = (): void => {
    const channel = chatManager.activeChannel;
    if (!channel) return;
    messagesEl.replaceChildren();
    for (const msg of channel.messages) {
      messagesEl.appendChild(buildMessageRow(msg));
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  };

  const handleSend = (): void => {
    const text = inputEl.value.trim();
    if (!text) return;
    inputEl.value = '';
    viewOpts.setDraft?.('');
    submitChatInput(chatManager, protocol, sendPacket, text);
  };
  sendBtn.addEventListener('click', handleSend);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleSend();
  });
  inputEl.addEventListener('input', () => {
    viewOpts.setDraft?.(inputEl.value);
  });

  const unsubscribe = chatManager.subscribe(() => {
    if (el.classList.contains('open')) renderMessages();
  });
  const unsubscribeChannels = chatManager.subscribeChannels(() => {
    if (!el.classList.contains('open')) return;
    renderTabs();
    renderMessages();
  });

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault(); // consumed: the Escape-to-stop shortcut must not also fire
    if (picker) closePicker();
    else close();
  };
  const open = (): void => {
    if (viewOpts.getDraft) inputEl.value = viewOpts.getDraft();
    el.classList.add('open'); // First: a hidden list cannot scroll to its place.
    renderTabs();
    renderMessages();
    document.addEventListener('keydown', onKeyDown);
  };
  const openChannels = (): void => {
    if (!el.classList.contains('open')) open();
    showPicker();
  };
  const close = (): void => {
    if (picker) {
      picker.destroy();
      picker = null;
      card.classList.remove('picking');
    }
    chatManager.saveScrollPosition('full', messagesEl.scrollTop);
    el.classList.remove('open');
    document.removeEventListener('keydown', onKeyDown);
    viewOpts.onClose?.();
  };
  closeBtn.addEventListener('click', close);
  el.addEventListener('click', (e) => {
    if (e.target === el) close();
  });

  return {
    el,
    open,
    openChannels,
    close,
    destroy: () => {
      picker?.destroy();
      unsubscribe();
      unsubscribeChannels();
      document.removeEventListener('keydown', onKeyDown);
      stopFade();
      el.remove();
    },
  };
}
