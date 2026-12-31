import { canCloseChannel, type Channel, type ChatManager } from './ChatManager';
import { showActionSheet, type ActionSheetHandle } from '../actionSheet';
import { onPress, type Press } from '../ui/holdPress';
import { onMousePress } from '../ui/mousePress';
import type { ChatMessage, GameProtocol } from '../net/common/types';
import { createAudienceLine } from './audience';
import { cannotSend, submitChatInput, tellNpc, type SendPacketFn } from './ChatUI';
import { buildMessageRow } from './chatDom';
import { newMessageNote } from '../ui/newMessage';
import { bindDraft, type ChatDrafts } from './drafts';
import { resolveNpcReplies } from './npcContext';
import { hasChatStrip, stripHeight } from '../ui/chatStrip';
import { stripTabs, tabArrows } from './stripTabs';
import './chatStrip.css';
import { isUprightPhone } from '../ui/phoneScreen';
import { isBigScreen } from '../screenLayout';
import { goToPlace, readingPlace, type Caret, type ReadingPlace } from './readingPlace';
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
  onResize: (height: number, done: boolean) => void;
  onStartWriting: () => void;
  onOpenLine: (msg?: ChatMessage) => void;
  onFinishWriting: () => void;
  /** Opens the channel list; without it there is no Channels button. */
  onChannels?: () => void;
  onCloseChannel?: (id: number) => void;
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
  renderFolded(): void;
  applyLayout(): void;
  /** With `caret`, what is marked in the field, or where the next letter goes. */
  focusInput(caret?: Caret): void;
  readonly caret: Caret;
  /** The cursor is in the field. */
  readonly writing: boolean;
  /** Where the player reads; null at the newest line. */
  readonly place: ReadingPlace | null;
  goTo(place: ReadingPlace | null): void;
  /** How far the messages are scrolled: the same as before when nobody has moved them. */
  readonly scrolled: number;
  /** Keeps the reading position; call it before the chat is hidden. */
  saveScroll(): void;
  destroy(): void;
}

const STYLE_ID = 'quick-chat-style';
/** Further from the newest message than this, the player reads the older ones. */
const readingMargin = (): number => hasChatStrip() ? 2 : 24;

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    /* The look of the game's panels (ui/gamePanel.css), one size smaller. */
    .quick-chat {
      position: fixed; z-index: 25; box-sizing: border-box;
      display: none; flex-direction: column;
      background: var(--gp-surface); color: var(--gp-text); border: 0 solid var(--gp-frame);
      font: 500 calc(15*var(--px))/1.3 var(--gp-font); touch-action: manipulation;
    }
    .quick-chat.open { display: flex; }
    /* Upright it has its own part of the screen, between the world and the controls or the keyboard (ui/phoneScreen.ts). */
    .quick-chat.portrait { left: 0; right: 0; top: var(--world-bottom, 60vh); height: calc(var(--chat-bottom, 100vh) - var(--world-bottom, 60vh)); border-width: 2px 0; }
    .quick-chat.landscape {
      top: var(--under-bars); bottom: 0; left: 0; border-width: 2px 2px 0 0;
      padding: 0 0 var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)) var(--game-inset-left, env(safe-area-inset-left, 0px));
      width: 38vw; max-width: calc(420*var(--px)); min-width: calc(240*var(--px));
    }
    .quick-chat-head { display: flex; align-items: stretch; border-bottom: 1px solid var(--gp-divider); flex-shrink: 0; }
    .quick-chat-tabs { display: flex; overflow-x: auto; flex: 1; min-width: 0; scrollbar-width: none; }
    .quick-chat-tabs::-webkit-scrollbar { display: none; }
    .quick-chat-tabs button { -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
    html:not(.tv-layout) .quick-chat.landscape .quick-chat-tabs {
      -webkit-mask-image: linear-gradient(to right, transparent, #000 var(--left-fade, 0px), #000 calc(100% - var(--right-fade, 0px)), transparent);
    }
    .quick-chat-tabs.more-left { --left-fade: 14px; }
    .quick-chat-tabs.more-right { --right-fade: 14px; }
    html:not(.tv-layout) .quick-chat.landscape .quick-chat-tabs button { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
    .quick-chat button { font: inherit; font-weight: 700; color: var(--gp-soft); background: none; border: 0; cursor: pointer; }
    .quick-chat-tabs button { flex: none; padding: 0 calc(12*var(--px)); white-space: nowrap; min-height: calc(44*var(--px)); border-bottom: 3px solid transparent; }
    .quick-chat-tabs button.active { color: #fff; border-bottom-color: var(--gp-selected); }
    .quick-chat-tabs button[data-unread] { color: var(--gp-text); }
    .quick-chat-tabs button[data-unread]::after { content: attr(data-unread); display: inline-block; box-sizing: border-box; min-width: 1.5em; margin-left: .4em; padding: 0 .4em;
      background: var(--gp-gold); border-radius: .75em; color: var(--gp-outline); font-size: .8em; line-height: 1.5; text-align: center; }
    .quick-chat-head-actions { display: flex; flex-shrink: 0; }
    .quick-chat-head-actions button { width: calc(44*var(--px)); min-height: calc(44*var(--px)); padding: 0; font-size: 1.1em; }
    .quick-chat-head-actions button:active { color: #fff; }
    /* On an upright phone the chat button closes it too and never moves. Only the keyboard and a controller take its place. */
    html.phone-upright:not(.phone-typing):not(.pad-input) .quick-chat-close, .quick-chat.portrait .quick-chat-expand { display: none; }
    .quick-chat-messages { flex: 1; overflow-y: auto; padding: calc(4*var(--px)) calc(10*var(--px)); min-height: 0; overscroll-behavior: contain; }
    .quick-chat-messages .msg { margin: 2px 0; overflow-wrap: break-word; overflow-wrap: anywhere; }
    .quick-chat-messages .msg .timestamp { color: var(--gp-soft); font-size: max(var(--readable), .85em); margin-right: .4em; }
    .quick-chat.portrait .msg:not(.system) .timestamp { display: none; }
    .quick-chat-npc {
      display: none; flex-wrap: wrap;
      padding: 0 calc(10*var(--px)) calc(6*var(--px)) calc(4*var(--px)); border-top: 1px solid var(--gp-divider); flex-shrink: 0;
    }
    /* A 6px gap in both axes for wrapped chips: every chip carries the top and
       left spacing, and the padding above gives those 6px back, so the edges
       and the wrap points match a 6px gap with 6px 10px padding. */
    .quick-chat-npc > * { margin: calc(6*var(--px)) 0 0 calc(6*var(--px)); }
    .quick-chat-npc.visible { display: flex; }
    .quick-chat-npc .npc-label { width: 100%; color: var(--gp-gold); font-size: max(var(--readable), .85em); }
    .quick-chat-npc button { background: var(--gp-raised); color: var(--gp-text); border: 1px solid var(--gp-frame); border-radius: 3px; padding: calc(6*var(--px)) calc(12*var(--px)); min-height: calc(32*var(--px)); }
    .chat-audience { flex: none; overflow: hidden; padding: calc(3*var(--px)) calc(10*var(--px)) 0; color: var(--gp-soft); font-size: max(var(--readable), .85em); text-overflow: ellipsis; white-space: nowrap; }
    .quick-chat-input-row { display: flex; padding: calc(6*var(--px)) calc(8*var(--px)); flex-shrink: 0; }
    .quick-chat-input-row .chat-audience { align-self: center; padding: 0; max-width: 40%; white-space: normal; overflow-wrap: anywhere; }
    .quick-chat-input-row > * + * { margin-left: calc(6*var(--px)); }
    .quick-chat-input-row .chat-earlier { width: calc(44*var(--px)); margin-left: calc(-44*var(--px)); }
    /* 16 px: with smaller text an iPhone zooms the page in. */
    .quick-chat-input-row input { flex: 1; min-width: 0; padding: 0 calc(44*var(--px)) 0 calc(10*var(--px)); font-size: calc(16*var(--px)); outline: none; }
    .quick-chat-input-row input:focus { border-color: var(--gp-selected); }
    .quick-chat-input-row button { min-width: calc(44*var(--px)); min-height: calc(44*var(--px)); padding: 0 calc(14*var(--px)); background: var(--gp-raised); color: var(--gp-text); border: 2px solid var(--gp-frame); border-radius: 3px; }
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
      background: var(--gp-surface); color: var(--gp-text);
      border: 2px solid #d8cbb0; font-size: max(var(--readable), .62rem);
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
  el.setAttribute('aria-label', 'Quick chat');

  const head = document.createElement('div');
  head.className = 'quick-chat-head';
  const tabsEl = document.createElement('div');
  tabsEl.className = 'quick-chat-tabs';
  const headActions = document.createElement('div');
  headActions.className = 'quick-chat-head-actions';
  const expandBtn = document.createElement('button');
  expandBtn.type = 'button';
  expandBtn.className = 'quick-chat-expand';
  expandBtn.setAttribute('aria-label', 'Expand to full chat');
  expandBtn.textContent = '⛶';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'quick-chat-close';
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
      saveScroll();
      onChannels();
    });
    headActions.append(channelsBtn);
  }
  headActions.append(expandBtn, closeBtn);
  const last = document.createElement('div'), unread = document.createElement('div');
  last.className = 'strip-last';
  unread.className = 'strip-unread';
  head.append(last, tabsEl, unread, headActions);
  const drawArrows = stripTabs(tabsEl);
  last.addEventListener('click', event => {
    if (event.target === last) opts.onOpenLine();
  });
  const renderFolded = (): void => {
    const { latest, unreadCount } = opts.chatManager;
    const row = latest && buildMessageRow(latest, 'strip-message');
    if (row) row.onclick = () => opts.onOpenLine(latest);
    last.replaceChildren(...row ? [row] : []);
    unread.textContent = unreadCount ? unreadCount + ' new' : '';
  };

  const messagesEl = document.createElement('div');
  messagesEl.className = 'quick-chat-messages';

  const npcEl = document.createElement('div');
  npcEl.className = 'quick-chat-npc';

  const inputRow = document.createElement('div');
  inputRow.className = 'quick-chat-input-row';
  const inputEl = document.createElement('input');
  inputEl.dataset.padWords = '';
  inputEl.type = 'text';
  inputEl.className = 'gp-field';
  inputEl.autocomplete = 'off';
  inputEl.setAttribute('aria-label', 'Chat message');
  /**
   * After a finger the field stays ready, so the keyboard of a phone stays open for the next line. In the strip a click
   * on a tab or "Send" keeps the mode: who writes goes on writing, and who plays goes on playing.
   */
  let byFinger = false, stay = false;
  el.addEventListener('pointerdown', event => { byFinger = event.pointerType === 'touch'; }, true);
  const keepKeyboard = (event: Event): void => { if (byFinger || hasChatStrip() && writing()) event.preventDefault(); };
  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.textContent = 'Send';
  sendBtn.setAttribute('aria-label', 'Send message');
  sendBtn.addEventListener('mousedown', keepKeyboard);
  inputRow.append(inputEl, sendBtn);

  const news = newMessageNote(messagesEl, readingMargin());
  const newsPlace = document.createElement('div');
  newsPlace.className = 'gp-new-place';
  newsPlace.append(news.el);

  const reads = createAudienceLine(opts.chatManager, opts.protocol.chat, inputEl);
  const edge = document.createElement('div');
  edge.className = 'strip-edge';
  edge.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    edge.setPointerCapture(event.pointerId);
    const start = el.offsetHeight + event.clientY, unit = edge.getBoundingClientRect().height / 8;
    const place = readingPlace(messagesEl, rows, readingMargin());
    let height = el.offsetHeight / unit;
    edge.onpointermove = move => {
      height = stripHeight(window.innerHeight, unit, (start - move.clientY) / unit) / unit;
      opts.onResize(height, false);
      if (place) goToPlace(messagesEl, rows, place); else news.toNewest();
    };
    edge.onlostpointercapture = () => {
      edge.onpointermove = null;
      opts.onResize(height, true);
    };
  });
  el.append(edge, head, messagesEl, newsPlace, npcEl, reads.el, inputRow);
  parent.appendChild(el);

  const emergencyEl = document.createElement('div');
  emergencyEl.className = 'quick-chat-emergency';
  parent.appendChild(emergencyEl);

  const writing = (): boolean => document.activeElement === inputEl;
  const finishWriting = (): void => {
    inputEl.blur();
    opts.onFinishWriting();
  };
  const mode = document.createElement('button');
  mode.type = 'button';
  mode.className = 'strip-mode';
  mode.tabIndex = -1;
  mode.addEventListener('mousedown', event => event.preventDefault());
  mode.addEventListener('click', () => {
    if (writing()) { finishWriting(); return; }
    opts.onStartWriting();
    stay = writing();
  });

  const quickScrollKey = (channelId: number): string => `quick-${channelId}`;
  const atNewest = (): boolean => messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < readingMargin();
  /** Where the player reads in this tab. At the newest line nothing (0) is kept: later it opens at the newest one again. */
  const saveScroll = (): void => opts.chatManager.saveScrollPosition(quickScrollKey(opts.chatManager.activeChannelId), atNewest() ? 0 : Math.max(1, messagesEl.scrollTop));

  const sideways = (): boolean => el.classList.contains('landscape') && !isBigScreen();
  const fadeTabs = (): void => {
    if (!sideways()) return;
    const { back, ahead } = tabArrows(tabsEl.scrollLeft, tabsEl.clientWidth, tabsEl.scrollWidth, []);
    tabsEl.classList.toggle('more-left', back);
    tabsEl.classList.toggle('more-right', ahead);
  };
  tabsEl.addEventListener('scroll', fadeTabs, { passive: true });
  const showActive = (): void => {
    const active = tabsEl.querySelector<HTMLElement>('.active');
    if (active) {
      const left = active.offsetLeft - tabsEl.offsetLeft, right = left + active.offsetWidth;
      const gap = sideways() ? Math.min(14, (tabsEl.clientWidth - active.offsetWidth) / 2) : 0;
      if (left - gap < tabsEl.scrollLeft) tabsEl.scrollLeft = Math.max(0, left - gap);
      else if (right + gap > tabsEl.scrollLeft + tabsEl.clientWidth) tabsEl.scrollLeft = right + gap - tabsEl.clientWidth;
    }
    fadeTabs();
    drawArrows();
  };
  const stopMouse: (() => void)[] = [];
  let menu: { channel: Channel; sheet: ActionSheetHandle } | undefined;
  // The computer strip remains reachable below the menu.
  el.addEventListener('pointerdown', () => menu?.sheet.close());
  const tabMenu = (channel: Channel, press: Press): void => {
    const close = opts.onCloseChannel;
    if (!close || !canCloseChannel(channel.id) || opts.chatManager.presentationMode !== 'quick') return;
    const sheet = showActionSheet({
      parent, title: channel.name, [press.by]: press,
      actions: [{ label: 'Close channel', onSelect: () => close(channel.id) }],
      onClose: () => { menu = undefined; },
    });
    menu = { channel, sheet };
  };
  let drawnTabs = '';
  const renderTabs = (opening = false): void => {
    reads.draw();
    const { channelList, activeChannelId } = opts.chatManager;
    const key = JSON.stringify([activeChannelId, channelList.map(({ id, name, unread }) => [id, name, unread])]);
    if (key === drawnTabs) {
      if (opening && sideways()) showActive();
      return; // A line in a fight changes no tab: a finger that moves them keeps its place.
    }
    drawnTabs = key;
    if (menu && !channelList.includes(menu.channel)) menu.sheet.close();
    for (const stop of stopMouse.splice(0)) stop();
    const from = tabsEl.scrollLeft;
    tabsEl.replaceChildren(...channelList.map(channel => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = channel.name;
      if (channel.unread) btn.dataset.unread = channel.unread > 99 ? '99+' : String(channel.unread);
      if (channel.id === activeChannelId) btn.classList.add('active');
      btn.addEventListener('mousedown', keepKeyboard);
      stopMouse.push(onMousePress(btn, (press, event) => {
        if (press === 'right') tabMenu(channel, { by: 'mouse', x: event.clientX, y: event.clientY });
      }).destroy);
      onPress(btn, () => {
        // On a phone the open one closes the chat.
        if (!isBigScreen() && channel.id === opts.chatManager.activeChannelId) { closeBtn.click(); return; }
        saveScroll();
        opts.chatManager.setActiveChannel(channel.id);
        draft.show();
        renderTabs();
        renderMessages(true);
      }, press => tabMenu(channel, press));
      return btn;
    }));
    tabsEl.scrollLeft = from;
    showActive();
  };

  /** The lines that stand there now. The chat can stay open in a fight, so only new ones are added. */
  let rows: ChatMessage[] = [];
  let drawnChannel: number | undefined;
  const renderMessages = (restoreChannelScroll = false): void => {
    const channel = opts.chatManager.activeChannel;
    if (!channel) return;
    const { messages } = channel;
    const before = rows[rows.length - 1], atEnd = atNewest();
    const gone = drawnChannel === channel.id && messages.length ? rows.indexOf(messages[0]) : -1;
    const kept = gone < 0 ? 0 : rows.length - gone;
    if (kept && messages[kept - 1] === before) {
      const prevHeight = messagesEl.scrollHeight, prevScroll = messagesEl.scrollTop;
      for (let i = 0; i < gone; i++) messagesEl.firstElementChild?.remove();
      if (gone && !atEnd) messagesEl.scrollTop = prevScroll - (prevHeight - messagesEl.scrollHeight);
      messagesEl.append(...messages.slice(kept).map(msg => buildMessageRow(msg)));
    } else messagesEl.replaceChildren(...messages.map(msg => buildMessageRow(msg)));
    const moved = drawnChannel !== channel.id;
    drawnChannel = channel.id;
    rows = [...messages];
    const newest = messages[messages.length - 1];
    // Also when the tab came to the front by itself.
    if (restoreChannelScroll || moved) {
      const saved = opts.chatManager.getScrollPosition(quickScrollKey(channel.id));
      news.el.hidden = true;
      if (saved > 0) messagesEl.scrollTop = saved; else news.toNewest();
    } else if (atEnd) news.toNewest();
    else if (newest !== before && !newest?.own) news.el.hidden = false;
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
        tellNpc(opts.chatManager, opts.protocol, opts.sendPacket, reply.text);
      });
      npcEl.appendChild(chip);
    }
  };

  const renderEmergency = (): void => {
    emergencyEl.replaceChildren();
    const show = writing() && isLandscapeLayout() && keyboardOverlapHeight() > 0;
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

  const draft = bindDraft(inputEl, opts.chatManager, opts.drafts, reads.draw);
  const syncDraft = (): void => draft.show(!writing());

  const handleSend = (event?: KeyboardEvent): void => {
    const strip = hasChatStrip();
    if (strip && event) {
      if (event.isComposing) return;
      event.preventDefault();
      if (event.shiftKey) { finishWriting(); return; }
    }
    if (cannotSend(opts.chatManager, inputEl.value)) return;
    const text = draft.take();
    if (text) submitChatInput(opts.chatManager, opts.protocol, opts.sendPacket, text);
    if (strip && !stay && (text || !inputEl.value.trim())) finishWriting();
  };

  draft.sendWith(sendBtn, handleSend);
  inputEl.addEventListener('focus', () => applyLayout());
  inputEl.addEventListener('blur', () => {
    stay = false;
    applyLayout();
  });

  // The cursor stays in the field: whoever writes goes on in the other size.
  expandBtn.addEventListener('mousedown', event => event.preventDefault());
  closeBtn.addEventListener('click', () => {
    if (hasChatStrip()) closeBtn.blur();
    else saveScroll();
    opts.onClose();
  });
  // Upright the chat stays on the screen: the key only leaves the field. Elsewhere it closes the chat (openPanes.ts).
  inputEl.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing || !(isUprightPhone() || hasChatStrip())) return;
    event.preventDefault();
    if (!event.repeat) finishWriting();
  });
  expandBtn.addEventListener('click', () => { saveScroll(); opts.onExpand(); });

  const applyLayout = (): void => {
    if (opts.chatManager.presentationMode !== 'quick') menu?.sheet.close();
    const strip = hasChatStrip(), landscape = !isUprightPhone() && !strip;
    const folded = strip && opts.chatManager.presentationMode === 'glance';
    el.classList.toggle('strip', strip);
    el.classList.toggle('folded', folded);
    inputEl.placeholder = strip || !isBigScreen() ? '' : 'Type a message…';
    if (strip) {
      if (reads.el.parentElement !== el) inputRow.before(reads.el);
      const beside = folded ? unread : reads.el;
      if (mode.nextSibling !== beside) beside.before(mode);
      mode.textContent = writing() ? 'Chat on · Esc for hotkeys' : 'Hotkeys on · Enter to chat';
      mode.classList.toggle('writing', writing());
    } else {
      if (reads.el.parentElement !== inputRow) inputRow.prepend(reads.el);
      mode.remove();
      stay = false;
    }
    if (!folded && last.firstChild) last.replaceChildren();
    closeBtn.setAttribute('aria-label', strip ? folded ? 'Unfold chat' : 'Fold chat' : 'Close chat');
    closeBtn.textContent = strip ? folded ? '▲' : '▼' : '✕';
    el.classList.toggle('portrait', isUprightPhone());
    el.classList.toggle('landscape', landscape);
    // Upright it is a part of the screen beside the game, and sideways a window over it.
    el.setAttribute('role', landscape ? 'dialog' : 'region');

    const vp = readVisualViewport();
    const kb = keyboardOverlapHeight();

    if (landscape) {
      // With its keyboard, a phone on its side has no room to spare for the bars.
      el.style.cssText = ''; // The style sheet knows the places.
      messagesEl.style.maxHeight = '';
      if (kb > 0 && isBigScreen()) el.style.setProperty('--keyboard', `${kb}px`);
      else if (kb > 0) {
        el.style.top = `${vp.offsetTop}px`;
        el.style.left = `${vp.offsetLeft}px`;
        el.style.height = `${vp.height}px`;
        el.style.bottom = 'auto';
        messagesEl.style.maxHeight = `${Math.max(80, vp.height * 0.35)}px`;
      }
    } else {
      el.style.cssText = ''; // The style sheet knows the places.
      messagesEl.style.maxHeight = '';
    }
    renderEmergency();
  };

  const render = (): void => {
    applyLayout();
    syncDraft();
    renderTabs(true);
    renderMessages(true);
    renderNpc();
  };

  const renderIncremental = (): void => {
    syncDraft();
    renderTabs();
    renderMessages(false);
  };

  const unsubViewport = bindVisualViewport(applyLayout);
  const tabSize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (hasChatStrip() || sideways()) showActive(); }) : null;
  tabSize?.observe(tabsEl);
  // The keyboard makes the list lower: who was at the newest line stays there.
  const size = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (news.following) news.toNewest(); }) : null;
  size?.observe(messagesEl);

  return {
    el,
    render,
    renderIncremental,
    renderFolded,
    applyLayout,
    focusInput: caret => { inputEl.focus(); if (caret) inputEl.setSelectionRange(...caret); },
    get caret(): Caret { return [inputEl.selectionStart ?? inputEl.value.length, inputEl.selectionEnd ?? inputEl.value.length]; },
    get scrolled() { return messagesEl.scrollTop; },
    get writing() { return writing(); },
    get place() { return readingPlace(messagesEl, rows, readingMargin()); },
    goTo: place => { if (!place || !goToPlace(messagesEl, rows, place)) news.toNewest(); },
    saveScroll,
    destroy: () => {
      menu?.sheet.close();
      for (const stop of stopMouse) stop();
      unsubViewport();
      reads.destroy();
      size?.disconnect();
      tabSize?.disconnect();
      el.remove();
      emergencyEl.remove();
    },
  };
}
