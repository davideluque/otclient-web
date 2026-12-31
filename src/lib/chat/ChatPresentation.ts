import type { Channel, ChatManager, ChatPresentationMode } from './ChatManager';
import type { ChatMessage, GameProtocol } from '../net/common/types';
import type { NpcChatContext } from './npcContext';
import { createGlanceChatOverlay } from './GlanceChatOverlay';
import { createQuickChatView, type EmergencySpellAction } from './QuickChatView';
import { createFullChatView, type FullChatViewHandle } from './FullChatView';
import type { ReadingPlace } from './readingPlace';
import { sayNpcWords, type SendPacketFn } from './ChatUI';
import { createDrafts, type ChatDrafts } from './drafts';
import type { ChatChannelActions } from './channelPicker';
import type { MessageMenuOptions } from './messageMenu';
import { padUsed, type PanelButtonName } from '../ui/gamePanel';
import { isBigScreen, LAYOUT_EVENT } from '../screenLayout';
import { folds, hasChatStrip, loadStrip, saveStrip, shortWindow, showStrip } from '../ui/chatStrip';
import { isUprightPhone, setPhoneChatOpen } from '../ui/phoneScreen';
import { paneSlot } from '../openPanes';

/** An upright phone has a place of its own for the chat: opened there, it stays open until the player hides it. Before that its last lines are enough. */
const UPRIGHT_KEY = 'otclient.chat.upright';
const openUpright = (): boolean => { try { return localStorage.getItem(UPRIGHT_KEY) === 'open'; } catch { return false; } };
function rememberUpright(open: boolean): void {
  try { localStorage.setItem(UPRIGHT_KEY, open ? 'open' : 'hidden'); } catch { /* Session only. */ }
}

export interface ChatPresentationOptions extends MessageMenuOptions {
  chatManager: ChatManager;
  protocol: GameProtocol;
  sendPacket: SendPacketFn;
  getEmergencySpells?: () => EmergencySpellAction[];
  parent?: HTMLElement;
  /** Channel list, joining and leaving; without it chat keeps its fixed tabs. */
  channelActions?: ChatChannelActions;
  rejoin?: (channel: Channel) => void;
  /** Names a button of the controller in use; null without one. */
  buttonName?: () => PanelButtonName | null;
  /** Text not sent yet, kept for longer than this chat (see draftsFor). */
  drafts?: ChatDrafts;
}

export interface ChatPresentationHandle {
  readonly manager: ChatManager;
  readonly fullView: FullChatViewHandle;
  readonly mode: ChatPresentationMode;
  setMode(mode: ChatPresentationMode): void;
  openQuick(focusInput?: boolean): void;
  /** Small, so that the character stays in view. A controller and the TV's remote only find their way in the big one. */
  openFromMenu(): void;
  openFull(): void;
  /** Open full chat on the channel list. */
  openChannels(): void;
  setNpcContext(ctx: NpcChatContext | null): void;
  destroy(): void;
}

export function createChatPresentation(opts: ChatPresentationOptions): ChatPresentationHandle {
  const { chatManager, protocol, sendPacket, drafts = createDrafts() } = opts;
  const padInUse = (): boolean => document.documentElement.classList.contains('pad-input');
  const choice = loadStrip();
  const folded = (): boolean => folds(window.innerHeight, choice);
  const stripMode = (): 'glance' | 'quick' => folded() ? 'glance' : 'quick';
  let heldBeforeFull = '';
  /** How the phone is held, and by which hands. */
  const held = (): string => isUprightPhone() ? padInUse() ? 'upright with a controller' : 'upright' : 'sideways';
  let quickWasOpen = false;
  const slot = paneSlot(() => { quick.saveScroll(); choose('glance'); });

  /** Escape closes a window, or a folded strip temporarily opened to write. */
  const noteOpen = (): void => slot.set(chatManager.presentationMode === 'quick' && !isUprightPhone() && (!hasChatStrip() || folded()));
  const applyVisibility = (): void => {
    const mode = chatManager.presentationMode, strip = hasChatStrip();
    if (!strip) showStrip(null);
    else if (mode !== 'full') showStrip({ height: choice.height, folded: mode === 'glance' });
    document.documentElement.classList.toggle('chat-full', mode === 'full');
    if (!strip) glance.render();
    glance.el.style.display = !strip && mode === 'glance' ? '' : 'none';
    // On a phone the button stays where it is and hides the chat again.
    glance.buttonEl.style.display = !strip && (mode === 'glance' || mode === 'quick' && !isBigScreen()) ? '' : 'none';
    glance.buttonEl.setAttribute('aria-label', mode === 'quick' ? 'Close chat' : 'Open chat');
    glance.buttonEl.setAttribute('aria-pressed', String(mode === 'quick'));
    if (mode !== 'full') setPhoneChatOpen(!strip && mode === 'quick'); // Behind the full chat nothing moves.
    quick.el.classList.toggle('open', mode === 'quick' || strip && mode === 'glance');
    noteOpen();
    if (mode === 'quick') quick.render();
    else {
      quick.applyLayout();
      if (strip && mode === 'glance') quick.renderFolded();
    }
  };

  const setMode = (mode: ChatPresentationMode): void => {
    if (chatManager.presentationMode === 'quick') quick.saveScroll();
    // The focus would stay on the hidden close button, and the next Enter would press that instead of opening the chat.
    if (mode === 'glance' && quick.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    if (chatManager.presentationMode === mode) applyVisibility();
    else chatManager.setPresentationMode(mode);
  };

  /** The player shows or hides it. */
  const choose = (mode: 'glance' | 'quick'): void => {
    if (isUprightPhone()) rememberUpright(mode === 'quick');
    setMode(mode);
  };
  /** At the start and after the phone was turned: as this direction had it. */
  const settle = (): void => {
    if (chatManager.presentationMode === 'full') { applyVisibility(); return; }
    if (hasChatStrip()) { setMode(stripMode()); return; }
    if (isBigScreen()) { setMode('glance'); return; }
    if (quick.writing) { applyVisibility(); return; } // Somebody writes: turning takes nothing away.
    // A controller has its own ways into the chat, and none out of this one.
    setMode(isUprightPhone() && openUpright() && !padInUse() ? 'quick' : 'glance');
  };

  const openQuick = (focusInput = false): void => {
    setMode('quick');
    if (focusInput) quick.focusInput();
  };

  type Sized = Pick<FullChatViewHandle, 'place' | 'goTo' | 'scrolled'>;
  /**
   * Where somebody read before the size changed. All that follows may fit in the big one, which then stands at its
   * end: whoever has not moved it since reads on in the small one where they were.
   */
  let carried: { view: Sized; place: ReadingPlace | null; scrolled: number; tab: number } | null = null, leaving: ReadingPlace | null = null;
  const placeIn = (view: Sized): ReadingPlace | null =>
    carried?.view === view && carried.scrolled === view.scrolled && carried.tab === chatManager.activeChannelId ? carried.place : view.place;
  const carryTo = (view: Sized, place: ReadingPlace | null): void => {
    view.goTo(place);
    carried = { view, place, scrolled: view.scrolled, tab: chatManager.activeChannelId };
  };

  const openFull = (): void => {
    quickWasOpen = chatManager.presentationMode === 'quick';
    const place = quickWasOpen ? placeIn(quick) : null, caret = quickWasOpen && quick.writing ? quick.caret : null;
    heldBeforeFull = held();
    chatManager.setPresentationMode('full');
    fullView.open();
    if (place) carryTo(fullView, place);
    if (caret) fullView.focusInput(caret);
  };
  const makeSmall = (): void => {
    const place = placeIn(fullView), caret = fullView.writing ? fullView.caret : null;
    fullView.hide();
    openQuick();
    if (caret) quick.focusInput(caret);
    carryTo(quick, place);
  };

  const openChannels = (): void => {
    if (chatManager.presentationMode !== 'full') openFull();
    fullView.openChannels();
  };

  const openLine = (msg?: ChatMessage): void => {
    if (msg) chatManager.openLine(msg);
    const channel = chatManager.activeChannel;
    if (msg && channel && chatManager.isServerChannel(channel.id)) opts.rejoin?.(channel);
    choose('quick');
    quick.focusInput();
  };

  const glance = createGlanceChatOverlay({
    vip: opts.vip, tell: opts.tell,
    chatManager,
    onOpenQuick: openLine,
    onToggle: () => choose(chatManager.presentationMode === 'quick' ? 'glance' : 'quick'),
    parent: opts.parent,
  });

  const quick = createQuickChatView({
    vip: opts.vip, tell: opts.tell,
    chatManager,
    protocol,
    sendPacket,
    drafts,
    getEmergencySpells: opts.getEmergencySpells,
    parent: opts.parent,
    onClose: () => {
      if (!hasChatStrip()) { choose('glance'); return; }
      // Opening by hand in a short window overrides the automatic fold.
      choice.folded = chatManager.presentationMode === 'quick' ? true : shortWindow(window.innerHeight) ? false : undefined;
      saveStrip(choice);
      setMode(stripMode());
    },
    onResize: (height, done) => {
      if (!hasChatStrip() || chatManager.presentationMode !== 'quick') return;
      choice.height = height;
      showStrip({ height, folded: false });
      if (done) saveStrip(choice);
    },
    onStartWriting: () => openQuick(true),
    onOpenLine: openLine,
    onFinishWriting: () => { if (hasChatStrip() && folded()) setMode('glance'); },
    onExpand: openFull,
    onChannels: opts.channelActions ? openChannels : undefined,
    onCloseChannel: opts.channelActions?.close,
  });

  const fullView = createFullChatView(chatManager, protocol, sendPacket, opts.parent ?? document.body, {
    vip: opts.vip, tell: opts.tell,
    drafts,
    channelActions: opts.channelActions,
    buttonName: opts.buttonName,
    onSmaller: makeSmall,
    beforeClose: () => { leaving = placeIn(fullView); },
    onClose: () => {
      const restore = hasChatStrip() ? stripMode() : quickWasOpen && isUprightPhone() ? 'quick' : 'glance';
      chatManager.setPresentationMode(restore);
      if (restore === 'quick') carryTo(quick, leaving);
      if (held() !== heldBeforeFull) settle(); // Turned, or a controller taken up, behind the full chat.
    },
  });

  for (const el of [glance.el, quick.el, fullView.el]) sayNpcWords(el, chatManager, protocol, sendPacket);

  // New messages/channels must not disturb the reading position, so this
  // takes the incremental path — full quick.render() restores saved scroll
  // and belongs to open/mode transitions only.
  const refresh = (): void => {
    if (chatManager.presentationMode === 'glance') {
      if (hasChatStrip()) quick.renderFolded(); else glance.render();
    } else if (chatManager.presentationMode === 'quick') quick.renderIncremental();
  };

  const unsubMessages = chatManager.subscribe(() => refresh());
  const unsubChannels = chatManager.subscribeChannels(() => refresh());
  const unsubState = chatManager.subscribeState(() => {
    applyVisibility();
  });

  let upright = isUprightPhone(), strip = hasChatStrip(), short = shortWindow(window.innerHeight);
  const turned = (): void => {
    if (upright === isUprightPhone() && strip === hasChatStrip() && (!strip || short === shortWindow(window.innerHeight))) return;
    upright = isUprightPhone();
    strip = hasChatStrip();
    short = shortWindow(window.innerHeight);
    noteOpen(); // Also while somebody writes, when the chat itself stays as it is.
    settle();
  };
  window.addEventListener('resize', turned);
  window.addEventListener(LAYOUT_EVENT, turned);
  /** Upright a controller hides the chat, which has no button for it there, and a finger brings it back. */
  let fingerDown = false, waiting = false;
  const settleUpright = (): void => { if (upright) settle(); };
  const inputChanged = (): void => {
    if (strip || hasChatStrip()) { turned(); return; }
    if (padInUse()) { waiting = false; settleUpright(); return; }
    // The chat moves the world up. The tap that brings it back must first reach the tile it was meant for.
    waiting = true;
    setTimeout(goOn);
  };
  const goOn = (): void => {
    if (!waiting || fingerDown) return;
    waiting = false;
    settleUpright();
  };
  const down = (): void => { fingerDown = true; };
  const up = (): void => { fingerDown = false; if (waiting) setTimeout(goOn); };
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  document.addEventListener('pad-input-changed', inputChanged);

  if (upright || strip) settle(); else applyVisibility();

  return {
    manager: chatManager,
    fullView,
    get mode() { return chatManager.presentationMode; },
    setMode,
    openQuick,
    openFromMenu: () => {
      const computer = document.documentElement.classList.contains('computer');
      // Upright the small one is on the screen already.
      if (padUsed() || isUprightPhone() || isBigScreen() && !computer) openFull(); else openQuick(computer);
    },
    openFull,
    openChannels,
    setNpcContext: (ctx) => chatManager.setNpcContext(ctx),
    destroy: () => {
      window.removeEventListener('resize', turned);
      window.removeEventListener(LAYOUT_EVENT, turned);
      waiting = false;
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      document.removeEventListener('pad-input-changed', inputChanged);
      showStrip(null);
      setPhoneChatOpen(false);
      slot.set(false);
      document.documentElement.classList.remove('chat-full');
      unsubMessages();
      unsubChannels();
      unsubState();
      glance.destroy();
      quick.destroy();
      fullView.destroy();
    },
  };
}
