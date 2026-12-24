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
    .full-chat {
      position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 60;
      display: none; align-items: stretch; justify-content: center;
      background: rgba(0,0,0,0.6);
      font-family: var(--gp-font); font-weight: 500; font-feature-settings: "lnum","tnum";
      padding: calc(10px + var(--game-inset-top, env(safe-area-inset-top, 0px))) calc(10px + var(--game-inset-right, env(safe-area-inset-right, 0px))) calc(10px + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px))) calc(10px + var(--game-inset-left, env(safe-area-inset-left, 0px)));
    }
    .full-chat.open { display: flex; }
    .full-chat-card {
      width: min(96vw, 560px); display: flex; flex-direction: column;
      background: var(--gp-surface); color: var(--gp-text);
      border: 1px solid var(--gp-frame); border-radius: 4px; overflow: hidden;
    }
    .full-chat-head {
      display: flex; align-items: center;
      padding: 8px 10px; border-bottom: 1px solid var(--gp-divider);
    }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .full-chat-head > * + * { margin-left: 4px; }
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
      font-size: 0.9rem; max-width: calc(100% - 4px); overflow-wrap: break-word; text-align: left;
    }
    .full-chat-tabs button.active { border-color: var(--gp-key-edge); background: var(--gp-key-edge); color: #fff; }
    .full-chat-tabs button.full-chat-tab-close { padding: 5px 9px; color: var(--gp-soft); }
    .full-chat-channels {
      background: var(--gp-raised); color: var(--gp-text); border: 1px solid var(--gp-frame); border-radius: 4px;
      padding: 5px 10px; cursor: pointer; font-size: 0.9rem; flex-shrink: 0;
    }
    .full-chat-card.picking .full-chat-head,
    .full-chat-card.picking .full-chat-messages,
    .full-chat-card.picking .full-chat-input-row { display: none; }
    .full-chat-close {
      background: none; border: none; color: var(--gp-soft);
      font-size: 1rem; padding: 4px 10px; cursor: pointer; flex-shrink: 0;
    }
    .full-chat-close:hover, .full-chat-close:active { color: #fff; }
    .full-chat-messages { padding: 10px 12px; }
    .full-chat-messages .msg { margin: 3px 0; line-height: 1.45; font-size: 0.92rem; overflow-wrap: break-word; overflow-wrap: anywhere; }
    .full-chat-messages .msg .timestamp { color: var(--gp-soft); font-size: 0.81rem; margin-right: 6px; }
    .full-chat-messages .msg .text { color: var(--gp-text); }
    .full-chat-input-row {
      display: flex; padding: 8px 10px; border-top: 1px solid var(--gp-divider);
    }
    .full-chat-input-row > * + * { margin-left: 6px; }
    .full-chat-input-row input {
      flex: 1; background: var(--gp-sunken); color: var(--gp-text); border: 1px solid var(--gp-frame);
      border-radius: 4px; padding: 8px 10px;
      font-size: 16px; /* iOS focus auto-zoom floor */
      outline: none;
    }
    .full-chat-input-row input:focus { border-color: #9a9a9a; }
    .full-chat-input-row button {
      font-size: 0.95rem;
      background: var(--gp-raised); color: #fff; border: 1px solid var(--gp-frame);
      border-radius: 4px; padding: 8px 14px; cursor: pointer;
    }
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
  el.className = 'full-chat';
  el.innerHTML = `
    <div class="full-chat-card">
      <div class="full-chat-head">
        <div class="full-chat-tabs"></div>
        <button class="full-chat-channels" type="button" aria-label="Channels" title="Channels">#</button>
        <button class="full-chat-close" type="button" aria-label="Close chat">✕</button>
      </div>
      <div class="full-chat-messages gp-list" data-pad-scroll></div>
      <div class="full-chat-input-row">
        <input type="text" placeholder="Type a message..." autocomplete="off" />
        <button type="button">Send</button>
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
