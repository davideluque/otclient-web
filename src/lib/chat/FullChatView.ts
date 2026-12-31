import { keyBadge, onPadChange, padHas, padInput, padUsed, showHints, watchFade, type Hint, type PadInputDetail, type PanelButtonName } from '../ui/gamePanel';
import { buildMessageRow, makeSpan } from './chatDom';
import { canCloseChannel, type ChatManager } from './ChatManager';
import { createChannelPicker, type ChannelPickerHandle, type ChatChannelActions } from './channelPicker';
import { newMessageNote } from '../ui/newMessage';
import { goToPlace, readingPlace, type Caret, type ReadingPlace } from './readingPlace';
import { bindDraft, createDrafts, type ChatDrafts } from './drafts';
import type { ChatMessage, GameProtocol } from '../net/common/types';
import { createAudienceLine } from './audience';
import { cannotSend, submitChatInput, type SendPacketFn } from './ChatUI';

/**
 * Full-screen chat interface — the second consumer of the ChatManager
 * API (the compact bottom overlay is the first; speech bubbles the
 * third). All of them subscribe to the same manager, so history,
 * channels, and routing are shared: send from here, see it there.
 * Opened from the game menu; ✕ / backdrop-tap / Escape close.
 */

export interface FullChatViewOptions {
  /** Text not sent yet; without it the view keeps its own. */
  drafts?: ChatDrafts;
  /** Called after close — host restores the previous presentation mode. */
  /** Before it is hidden: only then can its place still be read. */
  beforeClose?: () => void;
  onClose?: () => void;
  /** Leads to the small chat. Without it there is no button for that. */
  onSmaller?: () => void;
  /** Server channel actions; without them there is no channel list, private chat or tab closing. */
  channelActions?: ChatChannelActions;
  /** Names a button of the controller in use; null without one. */
  buttonName?: () => PanelButtonName | null;
}

export interface FullChatViewHandle {
  readonly el: HTMLElement;
  open(): void;
  /** Open the view on the channel list (needs `channelActions`). */
  openChannels(): void;
  close(): void;
  /** Without a word to the host, which changes to the small chat itself. */
  hide(): void;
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
  destroy(): void;
}

const STYLE_ID = 'full-chat-style';
/** Further from the newest message than this, the player reads the older ones. */
const READING_PX = 30;

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .full-chat .full-chat-card { width: calc(1000*var(--gp-u)); height: 100%; }
    .full-chat .gp-tabs { --tab-gap: calc(6*var(--gp-u)); --tab-height: calc(48*var(--gp-u)); margin: 0; padding-top: 1px; }
    /* Raised, and the open one pressed in with a yellow line. */
    .full-chat .gp-tabs button { box-sizing: border-box; height: calc(var(--tab-height) - var(--tab-gap)); min-height: 0; margin: 0 var(--tab-gap) var(--tab-gap) 0;
      background: var(--gp-raised); border: 1px solid var(--gp-frame); border-bottom: calc(3*var(--gp-u)) solid var(--gp-outline); border-radius: 3px; box-shadow: inset 0 1px 0 rgba(255,255,255,.1); }
    .full-chat .gp-tabs button[aria-pressed=true] { background: var(--gp-sunken); border-color: var(--gp-outline); border-bottom-color: var(--gp-gold); box-shadow: inset 0 calc(3*var(--gp-u)) calc(6*var(--gp-u)) rgba(0,0,0,.7); color: var(--gp-text); }
    /* Selected but not open: filled, without a square around it. */
    .full-chat .gp-tabs button:focus { outline: none !important; color: #fff; }
    .full-chat .gp-tabs button:not([aria-pressed=true]):focus { background: var(--gp-selected-fill); }
    .full-chat .gp-tabs > button { flex: none; min-width: calc(44*var(--gp-u)); font-size: 1.2em; }
    /* A controller has its own ways into the chat, and upright the small chat has a place of its own. */
    .pad-input .full-chat-smaller, .phone-upright .full-chat-smaller { display: none; }
    .full-chat .gp-tabs > .gp-key { flex: none; margin-bottom: var(--tab-gap); }
    .full-chat .gp-tabs > .gp-key:first-child { margin-right: calc(16*var(--gp-u)); }
    .full-chat .gp-tabs > button + .gp-key { margin-left: calc(10*var(--gp-u)); }
    /* On a computer the close button keeps its room while a controller is used: R1 stands there, in line with Send (#1004). */
    .full-chat .gp-tabs { position: relative; }
    html.computer .full-chat .gp-tabs > button + .gp-key { position: absolute; top: 0; right: 0; bottom: var(--tab-gap); margin: auto 0; }
    /* Two rows of tabs at most. More scroll up and down, which a mouse wheel can do too. */
    .full-chat-tabs { display: flex; flex: 1; flex-wrap: wrap; min-width: 0; max-height: calc(2*var(--tab-height)); overflow-x: hidden; overflow-y: auto; scrollbar-width: none; }
    .full-chat-tabs::-webkit-scrollbar { display: none; }
    .full-chat-tabs button { flex: 0 0 auto; display: flex; align-items: center; justify-content: center; padding: 0 calc(16*var(--gp-u)); }
    .full-chat-tabs span { max-width: 10em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .full-chat-tabs button[data-unread] { color: var(--gp-text); }
    .full-chat-tabs button[data-unread]::after { content: attr(data-unread); box-sizing: border-box; min-width: 1.5em; margin-left: .4em; padding: 0 .4em;
      background: var(--gp-gold); border-radius: .75em; color: var(--gp-outline); font-size: .8em; line-height: 1.5; text-align: center; }
    .full-chat-tabs button.full-chat-tab-close { padding: 0 calc(10*var(--gp-u)); }
    .phone-upright .full-chat-tabs {
      max-height: 34vh; max-height: round(down, 34vh, var(--tab-height)); scroll-padding-block: 10px;
      -webkit-mask-image: linear-gradient(transparent, #000 var(--top-fade, 0px), #000 calc(100% - var(--bottom-fade, 0px)), transparent);
    }
    .phone-upright .full-chat-tabs.more-above { --top-fade: 10px; }
    .phone-upright .full-chat-tabs.more-below { --bottom-fade: 10px; }
    .phone-upright .full-chat-tabs button { padding: 0 8px; max-width: calc(100% - var(--tab-gap)); }
    .full-chat-card.picking > :not(.chat-channel-picker):not(.gp-hints) { display: none; }
    .full-chat-card:not(.naming) .full-chat-private, .full-chat-card.naming .full-chat-input-row, .full-chat-card.naming .chat-audience { display: none; }
    .full-chat .chat-audience { flex: none; align-self: center; min-height: 0; max-width: 40%; padding: 0 calc(8*var(--px)) 0 0; white-space: normal; overflow-wrap: anywhere; color: var(--gp-soft); font-size: .85em; }
    .pad-input .full-chat-input-row { flex-wrap: wrap; }
    .pad-input .full-chat .chat-audience { flex-basis: 100%; max-width: none; padding: 0 0 calc(6*var(--gp-u)); }
    .full-chat-messages { flex-grow: 1; padding: calc(6*var(--gp-u)) 0; }
    .full-chat-messages .msg { margin: calc(4*var(--gp-u)) 0; overflow-wrap: break-word; overflow-wrap: anywhere; }
    .full-chat-messages .msg .timestamp { margin-right: .4em; color: var(--gp-soft); font-size: .85em; }
    .full-chat-input-row, .full-chat-private { display: flex; flex: none; padding-top: calc(8*var(--gp-u)); }
    .full-chat-input-row, .full-chat-private { border-top: 1px solid var(--gp-divider); }
    .full-chat-input-row > * { min-height: max(44*var(--px), 44*var(--gp-u)); }
    .full-chat-input-row .gp-key { margin-left: calc(8*var(--gp-u)); vertical-align: middle; }
    .full-chat-input-row input, .full-chat-private input { flex: 1; margin-right: calc(8*var(--px)); }
    .full-chat-input-row input { padding-right: max(44*var(--px), 44*var(--gp-u)); }
    .full-chat-input-row .chat-earlier { margin-right: calc(8*var(--px)); margin-left: calc(-8*var(--px) - var(--earlier)); }
    /* The server's answer, for example that nobody has this name. */
    .full-chat.open ~ .game-message-overlay { z-index: 61; }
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
      <div class="gp-tabs">
        <div class="full-chat-tabs"></div>
        <button class="full-chat-new" type="button" aria-label="New private chat" title="New private chat">+</button>
        <button class="full-chat-channels" type="button" aria-label="Channels" title="Channels">#</button>
        <button class="full-chat-smaller" type="button" aria-label="Make the chat small" title="Make the chat small">⛶</button>
        <button class="full-chat-close gp-close" type="button" aria-label="Close chat">✕</button>
      </div>
      <div class="full-chat-messages gp-list" data-pad-scroll></div>
      <div class="gp-new-place"></div>
      <div class="full-chat-input-row">
        <input type="text" class="gp-field" placeholder="Type a message..." aria-label="Message" data-pad-words data-pad-send="Send" autocomplete="off" />
        <button type="button" class="gp-button" aria-label="Send">Send</button>
      </div>
      <div class="full-chat-private">
        <input type="text" class="gp-field" placeholder="Name of the player" aria-label="Name of the player" maxlength="32" autocomplete="off" />
        <button type="button" class="gp-button">Start private chat</button>
      </div>
      <p class="gp-hints"></p>
    </div>
  `;
  el.dataset.padInput = '';
  parent.appendChild(el);

  const tabsEl = el.querySelector('.full-chat-tabs') as HTMLElement;
  const stopTabFade = watchFade(tabsEl);
  const messagesEl = el.querySelector('.full-chat-messages') as HTMLElement;
  const stopFade = watchFade(messagesEl, () => { if (isOpen() && scrolls() !== drawnScrolls) draw(); });
  const news = newMessageNote(messagesEl, READING_PX);
  (el.querySelector('.gp-new-place') as HTMLElement).append(news.el);
  const inputEl = el.querySelector('.full-chat-input-row input') as HTMLInputElement;
  const sendBtn = el.querySelector('.full-chat-input-row button') as HTMLButtonElement;
  const nameEl = el.querySelector('.full-chat-private input') as HTMLInputElement;
  const startBtn = el.querySelector('.full-chat-private button') as HTMLButtonElement;
  const closeBtn = el.querySelector('.full-chat-close') as HTMLButtonElement;
  const card = el.querySelector('.full-chat-card') as HTMLElement;
  const strip = el.querySelector('.gp-tabs') as HTMLElement;
  const newBtn = el.querySelector('.full-chat-new') as HTMLButtonElement;
  const channelsBtn = el.querySelector('.full-chat-channels') as HTMLButtonElement;
  const hints = el.querySelector('.gp-hints') as HTMLElement;
  const reads = createAudienceLine(chatManager, protocol.chat, inputEl);
  const draft = bindDraft(inputEl, chatManager, viewOpts.drafts ?? createDrafts(), reads.draw);
  (el.querySelector('.full-chat-input-row') as HTMLElement).prepend(reads.el);
  const actions = viewOpts.channelActions;
  const smallerBtn = el.querySelector('.full-chat-smaller') as HTMLButtonElement;
  if (!actions) { channelsBtn.remove(); newBtn.remove(); }
  if (!viewOpts.onSmaller) smallerBtn.remove();
  let picker: ChannelPickerHandle | null = null;
  const isOpen = (): boolean => el.classList.contains('open');
  const naming = (): boolean => card.classList.contains('naming');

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
    stopNaming();
    picker = createChannelPicker(actions, closePicker);
    // First in the card: the controller's Back finds its [data-pad-back]
    // before the hidden Close button.
    card.prepend(picker.el);
    card.classList.add('picking');
    draw();
  };
  channelsBtn.addEventListener('click', showPicker);

  const stopNaming = (): void => {
    if (!naming()) return;
    const typing = nameEl.contains(document.activeElement);
    card.classList.remove('naming');
    if (typing) newBtn.focus();
    draw();
  };
  /** The name goes where the message was; a controller gets its keyboard at once. */
  const askName = (): void => {
    if (!actions || picker || naming()) return;
    nameEl.value = '';
    card.classList.add('naming');
    draw();
    if (padUsed()) nameEl.dispatchEvent(new CustomEvent('pad-write', { bubbles: true, detail: stopNaming }));
    else nameEl.focus();
  };
  const startPrivate = (): void => {
    const name = nameEl.value.trim();
    if (!name) return;
    actions?.openPrivate(name);
    stopNaming();
  };
  // A finger has no Back button: + again puts the message field back.
  newBtn.addEventListener('click', () => { if (naming()) stopNaming(); else askName(); });
  startBtn.addEventListener('click', startPrivate);
  nameEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    startPrivate();
  });
  // Done on the controller's keyboard starts the chat. The browser's own change event may only mean that the field was left.
  nameEl.addEventListener('change', (e) => { if (!e.isTrusted) startPrivate(); });

  const closable = (id: number): boolean => !!actions && canCloseChannel(id);
  const focusedTab = (): number | null => {
    const id = tabsEl.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.channelId : undefined;
    return id === undefined ? null : Number(id);
  };

  /** The message field is selected, by the controller or with the cursor in it. */
  const writing = (): boolean => inputEl === document.activeElement || inputEl.classList.contains('pad-field-ring');
  const scrolls = (): boolean => messagesEl.scrollHeight > messagesEl.clientHeight + 1;
  let drawnScrolls = false;
  /** The buttons that work now, here and at the ends of the tabs. */
  const draw = (): void => {
    const name = padInput() ? viewOpts.buttonName?.() ?? null : null;
    for (const badge of el.querySelectorAll('.gp-tabs > .gp-key, .full-chat-input-row .gp-key')) badge.remove();
    if (name && padHas('l1')) strip.prepend(keyBadge(name('l1')));
    if (name && padHas('r1')) channelsBtn.after(keyBadge(name('r1')));
    if (name && padHas('r2')) sendBtn.append(keyBadge(name('r2')));
    const line: Hint[] = [[['cross'], 'Select']];
    drawnScrolls = scrolls();
    if (!picker && !naming()) {
      if (writing() && draft.hasEarlier()) line.push([['l2'], 'Earlier message']);
      if (drawnScrolls) line.push([['rstick'], 'Scroll']);
      const tab = focusedTab();
      if (tab !== null && closable(tab)) line.push([['triangle'], 'Close channel']);
      if (actions) line.push([['square'], 'Private chat']);
    }
    showHints(hints, name, [...line, [['circle'], 'Back']]);
  };
  const stopPad = onPadChange(() => { if (isOpen()) { reads.draw(); draw(); } });
  el.addEventListener('focusin', draw);

  /** Counts on the tabs, without making them again for every message. */
  const showUnread = (): void => {
    for (const tab of tabsEl.querySelectorAll<HTMLElement>('[data-channel-id]')) {
      const channel = chatManager.getChannel(Number(tab.dataset.channelId));
      if (!channel?.unread) { delete tab.dataset.unread; tab.removeAttribute('aria-label'); continue; }
      tab.dataset.unread = channel.unread > 99 ? '99+' : String(channel.unread);
      tab.setAttribute('aria-label', `${channel.name}, ${channel.unread} unread`);
    }
  };

  const renderTabs = (): void => {
    draft.show();
    reads.draw();
    const focused = focusedTab();
    tabsEl.replaceChildren();
    for (const channel of chatManager.channelList) {
      const active = channel.id === chatManager.activeChannelId;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.appendChild(makeSpan('', channel.name));
      btn.dataset.channelId = String(channel.id);
      btn.setAttribute('aria-pressed', String(active));
      if (active) btn.dataset.padStart = ''; // Where the controller begins.
      btn.addEventListener('click', () => show(channel.id));
      tabsEl.appendChild(btn);
      if (active && closable(channel.id)) {
        const closeTab = document.createElement('button');
        closeTab.type = 'button';
        closeTab.className = 'full-chat-tab-close gp-touch';
        closeTab.textContent = '×';
        // Not "Close …": the controller's Back presses the first such button.
        closeTab.setAttribute('aria-label', `Leave ${channel.name}`);
        closeTab.addEventListener('click', () => actions?.close(channel.id));
        tabsEl.appendChild(closeTab);
      }
    }
    showUnread();
    const active = tabsEl.querySelector<HTMLElement>('[aria-pressed=true]');
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (focused !== null) (tabsEl.querySelector<HTMLElement>(`[data-channel-id="${focused}"]`) ?? active)?.focus();
    draw();
  };

  const show = (id: number): void => {
    stopNaming();
    chatManager.setActiveChannel(id);
    renderTabs();
    renderMessages();
  };
  /** One place to the side: the tabs open as they are passed, + and # wait to be pressed. */
  const step = (by: 1 | -1): void => {
    const focused = document.activeElement, extra = [newBtn, channelsBtn].filter(button => button.isConnected);
    const ids = chatManager.channelList.map(channel => channel.id);
    const beside = extra.findIndex(button => button === focused);
    const next = (beside < 0 ? ids.indexOf(chatManager.activeChannelId) : ids.length + beside) + by;
    if (next >= ids.length) { extra[next - ids.length]?.focus(); return; }
    if (next < 0) return;
    const onTabs = strip.contains(focused);
    show(ids[next]);
    if (onTabs) tabsEl.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
  };

  el.addEventListener('pad-input', (event) => {
    const { input, repeat } = (event as CustomEvent<PadInputDetail>).detail;
    if (input === 'back') { goBack(); event.preventDefault(); return; }
    if (picker || naming()) return;
    const tab = focusedTab();
    if (input === 'l1' || input === 'r1') step(input === 'l1' ? -1 : 1);
    else if (input === 'r2') { if (!repeat) handleSend(); }
    else if (input === 'l2') { if (!repeat && writing()) draft.earlier(); }
    else if (input === 'square') askName();
    else if (input === 'triangle' && tab !== null && closable(tab)) actions?.close(tab);
  });

  let drawn: number | null = null;
  let rows: ChatMessage[] = [];
  const renderMessages = (): void => {
    const channel = chatManager.activeChannel;
    if (!channel) return;
    // Someone reading further up stays on the same line when a new one comes, also when the oldest one goes.
    const from = messagesEl.scrollTop, reading = drawn === channel.id && from + messagesEl.clientHeight < messagesEl.scrollHeight - READING_PX;
    const lines = [...messagesEl.children] as HTMLElement[];
    const first = reading ? lines.findIndex(line => line.offsetTop + line.offsetHeight > from) : -1;
    const held = first < 0 ? null : { msg: rows[first], above: from - lines[first].offsetTop };
    drawn = channel.id;
    const newest = channel.messages[channel.messages.length - 1];
    if (!reading) news.el.hidden = true;
    else if (newest !== rows[rows.length - 1] && !newest?.own) news.el.hidden = false;
    // Keep an expanded Server Log line and the controller's focus through incoming hits.
    const gone = rows.indexOf(channel.messages[0]);
    const kept = gone < 0 ? 0 : rows.length - gone;
    if (kept && rows[rows.length - 1] === channel.messages[kept - 1]) {
      for (let i = 0; i < gone; i++) messagesEl.firstElementChild?.remove();
      messagesEl.append(...channel.messages.slice(kept).map(msg => buildMessageRow(msg)));
    } else messagesEl.replaceChildren(...channel.messages.map(msg => buildMessageRow(msg)));
    rows = [...channel.messages];
    const line = held ? messagesEl.children[rows.indexOf(held.msg)] as HTMLElement | undefined : undefined;
    messagesEl.scrollTop = !reading ? messagesEl.scrollHeight : line && held ? line.offsetTop + held.above : held ? 0 : from;
  };

  const handleSend = (): void => {
    if (cannotSend(chatManager, inputEl.value)) return;
    const text = draft.take();
    if (text) submitChatInput(chatManager, protocol, sendPacket, text);
    draw();
  };
  draft.sendWith(sendBtn, handleSend);
  inputEl.addEventListener('pad-send', handleSend);

  const unsubscribe = chatManager.subscribe(() => {
    if (!isOpen()) return;
    showUnread();
    renderMessages();
  });
  const unsubscribeChannels = chatManager.subscribeChannels(() => {
    if (!isOpen()) return;
    renderTabs();
    renderMessages();
  });

  const goBack = (): void => {
    if (picker) closePicker();
    else if (naming()) stopNaming();
    else close();
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault(); // consumed: the Escape-to-stop shortcut must not also fire
    if (!e.repeat) goBack(); // Held, it closes one thing.
  };
  const open = (): void => {
    draft.show(true);
    el.classList.add('open'); // First: a hidden list cannot scroll to its place.
    drawn = null;
    renderTabs();
    renderMessages();
    document.addEventListener('keydown', onKeyDown);
  };
  const openChannels = (): void => {
    if (!isOpen()) open();
    showPicker();
  };
  const hide = (): void => {
    if (picker) {
      picker.destroy();
      picker = null;
      card.classList.remove('picking');
    }
    stopNaming();
    chatManager.saveScrollPosition('full', messagesEl.scrollTop);
    if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); // Nothing hidden keeps the next Enter.
    el.classList.remove('open');
    document.removeEventListener('keydown', onKeyDown);
  };
  const close = (): void => {
    viewOpts.beforeClose?.();
    hide();
    viewOpts.onClose?.();
  };
  // The cursor stays in the field: whoever writes goes on in the other size.
  smallerBtn.addEventListener('mousedown', event => event.preventDefault());
  smallerBtn.addEventListener('click', () => viewOpts.onSmaller?.());
  closeBtn.addEventListener('click', close);
  el.addEventListener('click', (e) => {
    if (e.target === el) close();
  });

  return {
    el,
    open,
    openChannels,
    close,
    hide,
    focusInput: caret => { inputEl.focus(); if (caret) inputEl.setSelectionRange(...caret); },
    get caret(): Caret { return [inputEl.selectionStart ?? inputEl.value.length, inputEl.selectionEnd ?? inputEl.value.length]; },
    get scrolled() { return messagesEl.scrollTop; },
    get writing() { return document.activeElement === inputEl; },
    get place() { return readingPlace(messagesEl, rows, READING_PX); },
    goTo: place => { if (!place || !goToPlace(messagesEl, rows, place)) news.toNewest(); },
    destroy: () => {
      picker?.destroy();
      reads.destroy();
      unsubscribe();
      unsubscribeChannels();
      document.removeEventListener('keydown', onKeyDown);
      stopFade();
      stopTabFade();
      stopPad();
      el.remove();
    },
  };
}
