import type { ChatManager } from './ChatManager';
import type { ChatMessage, GameProtocol } from '../net/common/types';
import { sayAloud, submitChatInput, type SendPacketFn } from './ChatUI';
import { buildMessageRow } from './chatDom';
import { newMessageNote } from '../ui/newMessage';
import { bindDraft, type ChatDrafts } from './drafts';
import { resolveNpcReplies } from './npcContext';
import {
  bindVisualViewport,
  isLandscapeLayout,
  keyboardOverlapHeight,
  readVisualViewport,
} from './viewportChat';

export interface EmergencySpellAction {
  id: string;
  label: string;
  onCast: () => void;
}

export interface QuickChatViewOptions {
  chatManager: ChatManager;
  protocol: GameProtocol;
  sendPacket: SendPacketFn;
  drafts: ChatDrafts;
  onClose: () => void;
  onExpand: () => void;
  /** Opens the channel list; without it there is no Channels button. */
  onChannels?: () => void;
  /** Landscape keyboard-open strip — first few configured spells. */
  getEmergencySpells?: () => EmergencySpellAction[];
  parent?: HTMLElement;
}

export interface QuickChatViewHandle {
  readonly el: HTMLElement;
  render(): void;
  /**
   * Refresh tabs and messages for new chat traffic without touching the
   * scroll position (unless the user is already at the bottom) — render()
   * is for opening/mode changes and restores the saved channel scroll.
   */
  renderIncremental(): void;
  applyLayout(): void;
  focusInput(): void;
  destroy(): void;
}

const STYLE_ID = 'quick-chat-style';
/** Further from the newest message than this, the player reads the older ones. */
const READING_PX = 24;
/** The bars and the minimap end here. They lie over the chat. */
const BELOW_HUD_PX = 208;

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .quick-chat {
      position: fixed; z-index: 25;
      display: none; flex-direction: column;
      background: rgba(12,12,12,0.96); color: #e0e0e0;
      border: 1px solid #444; font-family: system-ui, sans-serif;
      font-size: 0.78rem; touch-action: manipulation;
    }
    .quick-chat.open { display: flex; }
    .quick-chat.portrait {
      left: 0; right: 0; z-index: 31; /* Over the fighting style buttons, which would cover the close button. */
      border-radius: calc(14*var(--px)) calc(14*var(--px)) 0 0;
      padding-bottom: var(--game-inset-bottom, env(safe-area-inset-bottom, 0px));
    }
    .quick-chat.landscape {
      top: 0; bottom: 0;
      border-radius: 0 calc(12*var(--px)) calc(12*var(--px)) 0;
      padding: var(--game-inset-top, env(safe-area-inset-top, 0px)) 0 var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)) var(--game-inset-left, env(safe-area-inset-left, 0px));
      width: 38vw; max-width: calc(420*var(--px)); min-width: calc(240*var(--px));
    }
    .quick-chat-head {
      display: flex; align-items: center;
      padding: calc(6*var(--px)) calc(8*var(--px)); border-bottom: 1px solid #333; flex-shrink: 0;
      touch-action: none;
    }
    /* Flex gap needs Chromium 84; the TV runs 79. Margin-right on all but the
       last child keeps the spacing right when the drag hint is hidden. */
    .quick-chat-head > :not(:last-child) { margin-right: calc(4*var(--px)); }
    .quick-chat-drag { flex: 1; text-align: center; color: #666; font-size: 0.7rem; }
    .quick-chat-tabs {
      display: flex; overflow-x: auto; flex: 1; min-width: 0;
    }
    .quick-chat-tabs > * + * { margin-left: 2px; }
    .quick-chat-tabs button {
      background: #222; color: #aaa; border: 1px solid #444;
      border-radius: calc(6*var(--px)); padding: calc(4*var(--px)) calc(10*var(--px)); cursor: pointer;
      font-size: 0.72rem; white-space: nowrap; min-height: calc(32*var(--px));
    }
    .quick-chat-tabs button.active { background: #333; color: #fff; }
    .quick-chat-head-actions { display: flex; flex-shrink: 0; }
    .quick-chat-head-actions > * + * { margin-left: 2px; }
    .quick-chat-head-actions button {
      width: calc(44*var(--px)); height: calc(44*var(--px)); min-width: calc(44*var(--px)); min-height: calc(44*var(--px));
      background: none; border: none; color: #aaa; font-size: 1rem;
      cursor: pointer; border-radius: calc(8*var(--px));
    }
    .quick-chat-head-actions button:active { background: rgba(255,255,255,0.08); color: #fff; }
    .quick-chat-messages {
      flex: 1; overflow-y: auto; padding: calc(6*var(--px)) calc(10*var(--px)); min-height: 0;
    }
    .quick-chat-messages .msg { margin: 2px 0; line-height: 1.4; }
    .quick-chat-messages .msg .timestamp { color: #555; font-size: max(var(--readable), .68rem); margin-right: calc(4*var(--px)); }
    .quick-chat-npc {
      display: none; flex-wrap: wrap;
      padding: 0 calc(10*var(--px)) calc(6*var(--px)) calc(4*var(--px)); border-top: 1px solid #333; flex-shrink: 0;
    }
    /* A 6px gap in both axes for wrapped chips: every chip carries the top and
       left spacing, and the padding above gives those 6px back, so the edges
       and the wrap points match a 6px gap with 6px 10px padding. */
    .quick-chat-npc > * { margin: calc(6*var(--px)) 0 0 calc(6*var(--px)); }
    .quick-chat-npc.visible { display: flex; }
    .quick-chat-npc .npc-label {
      width: 100%; color: #9a9a9a; font-size: max(var(--readable), .68rem);
    }
    .quick-chat-npc button {
      background: #2a2a2a; color: #e0e0e0; border: 1px solid #555;
      border-radius: calc(16*var(--px)); padding: calc(6*var(--px)) calc(12*var(--px)); font-size: 0.78rem;
      min-height: calc(32*var(--px)); cursor: pointer;
    }
    .quick-chat-input-row {
      display: flex; padding: calc(6*var(--px)) calc(10*var(--px)); flex-shrink: 0;
      border-top: 1px solid #333;
    }
    .quick-chat-input-row > * + * { margin-left: calc(6*var(--px)); }
    .quick-chat-input-row .chat-earlier { width: calc(44*var(--px)); margin-left: calc(-44*var(--px)); }
    .quick-chat-input-row input {
      flex: 1; min-width: 0; background: #111; color: #eee; border: 1px solid #444;
      border-radius: calc(6*var(--px)); padding: calc(8*var(--px)) calc(44*var(--px)) calc(8*var(--px)) calc(10*var(--px)); font-size: calc(16*var(--px)); outline: none;
    }
    .quick-chat-input-row input:focus { border-color: #9a9a9a; }
    .quick-chat-input-row button {
      min-width: calc(44*var(--px)); min-height: calc(44*var(--px));
      background: #2e2e2e; color: #fff; border: 1px solid #777; font-size: 0.85rem;
      border-radius: calc(6*var(--px)); padding: 0 calc(14*var(--px)); cursor: pointer;
    }
    .quick-chat-emergency {
      display: none; position: fixed; z-index: 26;
      right: calc(8*var(--px) + var(--game-inset-right, env(safe-area-inset-right, 0px)));
      bottom: calc(8*var(--px) + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)));
      flex-direction: row;
    }
    .quick-chat-emergency > * + * { margin-left: calc(6*var(--px)); }
    .quick-chat-emergency.visible { display: flex; }
    .quick-chat-emergency button {
      width: calc(44*var(--px)); height: calc(44*var(--px)); border-radius: 50%;
      background: rgba(22,22,22,0.92); color: #e0e0e0;
      border: 2px solid #9a9a9a; font-size: max(var(--readable), .62rem);
      cursor: pointer; touch-action: manipulation;
    }
  `;
  document.head.appendChild(style);
}

export function createQuickChatView(opts: QuickChatViewOptions): QuickChatViewHandle {
  ensureStyles();
  const parent = opts.parent ?? document.body;

  const el = document.createElement('div');
  el.className = 'quick-chat';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Quick chat');

  const head = document.createElement('div');
  head.className = 'quick-chat-head';
  const dragHint = document.createElement('div');
  dragHint.className = 'quick-chat-drag';
  dragHint.textContent = '⌄';
  dragHint.setAttribute('aria-hidden', 'true');
  const tabsEl = document.createElement('div');
  tabsEl.className = 'quick-chat-tabs';
  const headActions = document.createElement('div');
  headActions.className = 'quick-chat-head-actions';
  const expandBtn = document.createElement('button');
  expandBtn.type = 'button';
  expandBtn.setAttribute('aria-label', 'Expand to full chat');
  expandBtn.textContent = '⛶';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close chat');
  closeBtn.textContent = '✕';
  if (opts.onChannels) {
    const channelsBtn = document.createElement('button');
    channelsBtn.type = 'button';
    channelsBtn.className = 'quick-chat-channels';
    channelsBtn.setAttribute('aria-label', 'Channels');
    channelsBtn.textContent = '#';
    const onChannels = opts.onChannels;
    channelsBtn.addEventListener('click', () => {
      opts.chatManager.saveScrollPosition(quickScrollKey(opts.chatManager.activeChannelId), messagesEl.scrollTop);
      onChannels();
    });
    headActions.append(channelsBtn);
  }
  headActions.append(expandBtn, closeBtn);
  head.append(dragHint, tabsEl, headActions);

  const messagesEl = document.createElement('div');
  messagesEl.className = 'quick-chat-messages';

  const npcEl = document.createElement('div');
  npcEl.className = 'quick-chat-npc';

  const inputRow = document.createElement('div');
  inputRow.className = 'quick-chat-input-row';
  const inputEl = document.createElement('input');
  inputEl.dataset.padWords = '';
  inputEl.type = 'text';
  inputEl.placeholder = 'Type a message…';
  inputEl.autocomplete = 'off';
  inputEl.setAttribute('aria-label', 'Chat message');
  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.textContent = 'Send';
  sendBtn.setAttribute('aria-label', 'Send message');
  inputRow.append(inputEl, sendBtn);

  const news = newMessageNote(messagesEl, READING_PX);
  const newsPlace = document.createElement('div');
  newsPlace.className = 'gp-new-place';
  newsPlace.append(news.el);

  el.append(head, messagesEl, newsPlace, npcEl, inputRow);
  parent.appendChild(el);

  const emergencyEl = document.createElement('div');
  emergencyEl.className = 'quick-chat-emergency';
  parent.appendChild(emergencyEl);

  let inputFocused = false;
  let swipeStartY = 0;

  const renderTabs = (): void => {
    tabsEl.replaceChildren();
    for (const channel of opts.chatManager.channelList) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = channel.name;
      if (channel.id === opts.chatManager.activeChannelId) btn.classList.add('active');
      btn.addEventListener('click', () => {
        opts.chatManager.saveScrollPosition(
          quickScrollKey(opts.chatManager.activeChannelId),
          messagesEl.scrollTop,
        );
        opts.chatManager.setActiveChannel(channel.id);
        draft.show();
        renderTabs();
        renderMessages(true);
      });
      tabsEl.appendChild(btn);
    }
  };

  const quickScrollKey = (channelId: number): string => `quick-${channelId}`;

  let newest: ChatMessage | undefined;
  const renderMessages = (restoreChannelScroll = false): void => {
    const channel = opts.chatManager.activeChannel;
    if (!channel) return;
    const prevScroll = messagesEl.scrollTop;
    const atBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < READING_PX;
    messagesEl.replaceChildren();
    for (const msg of channel.messages) {
      messagesEl.appendChild(buildMessageRow(msg));
    }
    const before = newest;
    newest = channel.messages[channel.messages.length - 1];
    if (restoreChannelScroll || atBottom) news.el.hidden = true;
    else if (newest !== before && !newest?.own) news.el.hidden = false;
    const key = quickScrollKey(opts.chatManager.activeChannelId);
    if (restoreChannelScroll) {
      const saved = opts.chatManager.getScrollPosition(key);
      messagesEl.scrollTop = saved > 0 ? saved : messagesEl.scrollHeight;
    } else if (atBottom) {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    } else {
      messagesEl.scrollTop = prevScroll;
    }
  };

  const renderNpc = (): void => {
    npcEl.replaceChildren();
    const ctx = opts.chatManager.npcContext;
    if (!ctx) {
      npcEl.classList.remove('visible');
      return;
    }
    npcEl.classList.add('visible');
    if (ctx.npcName) {
      const label = document.createElement('div');
      label.className = 'npc-label';
      label.textContent = ctx.npcName;
      npcEl.appendChild(label);
    }
    for (const reply of resolveNpcReplies(ctx)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = reply.label;
      chip.addEventListener('click', () => {
        sayAloud(opts.chatManager, opts.protocol, opts.sendPacket, reply.text);
      });
      npcEl.appendChild(chip);
    }
  };

  const renderEmergency = (): void => {
    emergencyEl.replaceChildren();
    const show = inputFocused && isLandscapeLayout() && keyboardOverlapHeight() > 0;
    emergencyEl.classList.toggle('visible', show);
    if (!show || !opts.getEmergencySpells) return;
    for (const spell of opts.getEmergencySpells()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = spell.label;
      btn.textContent = spell.label.slice(0, 4);
      btn.addEventListener('click', () => spell.onCast());
      emergencyEl.appendChild(btn);
    }
  };

  const draft = bindDraft(inputEl, opts.chatManager, opts.drafts);
  const syncDraft = (): void => draft.show(document.activeElement !== inputEl);

  const handleSend = (): void => {
    const text = draft.take();
    if (text) submitChatInput(opts.chatManager, opts.protocol, opts.sendPacket, text);
  };

  sendBtn.addEventListener('click', handleSend);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleSend();
  });
  inputEl.addEventListener('focus', () => {
    inputFocused = true;
    renderEmergency();
    applyLayout();
  });
  inputEl.addEventListener('blur', () => {
    inputFocused = false;
    renderEmergency();
    applyLayout();
  });

  closeBtn.addEventListener('click', () => {
    opts.chatManager.saveScrollPosition(
      quickScrollKey(opts.chatManager.activeChannelId),
      messagesEl.scrollTop,
    );
    opts.onClose();
  });
  expandBtn.addEventListener('click', () => {
    opts.chatManager.saveScrollPosition(
      quickScrollKey(opts.chatManager.activeChannelId),
      messagesEl.scrollTop,
    );
    opts.onExpand();
  });

  head.addEventListener('pointerdown', (e) => {
    // A captured pointer would send the click to the head instead of the button.
    if (e.button !== 0 || e.target instanceof Element && e.target.closest('button')) return;
    swipeStartY = e.clientY;
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener('pointerup', (e) => {
    if (!head.hasPointerCapture(e.pointerId)) return; // A button was pressed: no swipe.
    head.releasePointerCapture(e.pointerId);
    if (e.clientY - swipeStartY > 48 && !isLandscapeLayout()) {
      opts.onClose();
    }
  });
  head.addEventListener('pointercancel', (e) => {
    if (head.hasPointerCapture(e.pointerId)) {
      head.releasePointerCapture(e.pointerId);
    }
  });

  const applyLayout = (): void => {
    const landscape = isLandscapeLayout();
    el.classList.toggle('portrait', !landscape);
    el.classList.toggle('landscape', landscape);
    dragHint.style.display = landscape ? 'none' : '';

    const vp = readVisualViewport();
    const kb = keyboardOverlapHeight();

    if (landscape) {
      // A phone on its side has no room to spare for the bars.
      const above = vp.width >= 900 && vp.height >= 600 ? BELOW_HUD_PX : 0;
      el.style.top = `${vp.offsetTop + above}px`;
      el.style.left = `${vp.offsetLeft}px`;
      el.style.height = `${vp.height - above}px`;
      el.style.bottom = 'auto';
      el.style.width = '';
      if (kb > 0) {
        messagesEl.style.maxHeight = `${Math.max(80, vp.height * 0.35)}px`;
      } else {
        messagesEl.style.maxHeight = '';
      }
    } else {
      el.style.left = `${vp.offsetLeft}px`;
      el.style.width = `${vp.width}px`;
      const sheetFraction = kb > 0 ? 0.28 : 0.33;
      const sheetHeight = Math.round(vp.height * sheetFraction);
      el.style.height = `${sheetHeight}px`;
      el.style.bottom = `${Math.max(0, kb)}px`;
      el.style.top = 'auto';
      messagesEl.style.maxHeight = '';
    }
    renderEmergency();
  };

  const render = (): void => {
    syncDraft();
    renderTabs();
    renderMessages(true);
    renderNpc();
    applyLayout();
  };

  const renderIncremental = (): void => {
    syncDraft();
    renderTabs();
    renderMessages(false);
  };

  const unsubViewport = bindVisualViewport(applyLayout);

  return {
    el,
    render,
    renderIncremental,
    applyLayout,
    focusInput: () => inputEl.focus(),
    destroy: () => {
      unsubViewport();
      el.remove();
      emergencyEl.remove();
    },
  };
}
