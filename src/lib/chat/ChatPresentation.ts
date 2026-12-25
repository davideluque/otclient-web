import type { ChatManager, ChatPresentationMode } from './ChatManager';
import type { GameProtocol } from '../net/common/types';
import type { NpcChatContext } from './npcContext';
import { createGlanceChatOverlay } from './GlanceChatOverlay';
import { createQuickChatView, type EmergencySpellAction } from './QuickChatView';
import { createFullChatView, type FullChatViewHandle } from './FullChatView';
import type { SendPacketFn } from './ChatUI';
import { createDrafts, type ChatDrafts } from './drafts';
import type { ChatChannelActions } from './channelPicker';
import type { PanelButtonName } from '../ui/gamePanel';

export interface ChatPresentationOptions {
  chatManager: ChatManager;
  protocol: GameProtocol;
  sendPacket: SendPacketFn;
  getEmergencySpells?: () => EmergencySpellAction[];
  parent?: HTMLElement;
  /** Channel list, joining and leaving; without it chat keeps its fixed tabs. */
  channelActions?: ChatChannelActions;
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
  openFull(): void;
  /** Open full chat on the channel list. */
  openChannels(): void;
  setNpcContext(ctx: NpcChatContext | null): void;
  destroy(): void;
}

export function createChatPresentation(opts: ChatPresentationOptions): ChatPresentationHandle {
  const { chatManager, protocol, sendPacket, drafts = createDrafts() } = opts;
  let modeBeforeFull: ChatPresentationMode = 'glance';
  let quickWasOpen = false;

  const applyVisibility = (): void => {
    const mode = chatManager.presentationMode;
    glance.render();
    glance.el.style.display = mode === 'glance' ? '' : 'none';
    glance.buttonEl.style.display = mode === 'glance' ? '' : 'none';
    quick.el.classList.toggle('open', mode === 'quick');
    if (mode === 'quick') quick.render();
  };

  const setMode = (mode: ChatPresentationMode): void => {
    chatManager.setPresentationMode(mode);
    applyVisibility();
  };

  const openQuick = (focusInput = false): void => {
    setMode('quick');
    quick.render();
    if (focusInput) quick.focusInput();
  };

  const openFull = (): void => {
    modeBeforeFull = chatManager.presentationMode;
    quickWasOpen = chatManager.presentationMode === 'quick';
    chatManager.setPresentationMode('full');
    applyVisibility();
    fullView.open();
  };

  const openChannels = (): void => {
    if (chatManager.presentationMode !== 'full') openFull();
    fullView.openChannels();
  };

  const glance = createGlanceChatOverlay({
    chatManager,
    onOpenQuick: openQuick,
    parent: opts.parent,
  });

  const quick = createQuickChatView({
    chatManager,
    protocol,
    sendPacket,
    drafts,
    getEmergencySpells: opts.getEmergencySpells,
    parent: opts.parent,
    onClose: () => setMode('glance'),
    onExpand: openFull,
    onChannels: opts.channelActions ? openChannels : undefined,
  });

  const fullView = createFullChatView(chatManager, protocol, sendPacket, opts.parent ?? document.body, {
    drafts,
    channelActions: opts.channelActions,
    buttonName: opts.buttonName,
    onClose: () => {
      const restore = quickWasOpen ? 'quick' : modeBeforeFull;
      chatManager.setPresentationMode(restore);
      applyVisibility();
      if (restore === 'quick') quick.render();
    },
  });

  // New messages/channels must not disturb the reading position, so this
  // takes the incremental path — full quick.render() restores saved scroll
  // and belongs to open/mode transitions only.
  const refresh = (): void => {
    if (chatManager.presentationMode === 'glance') glance.render();
    else if (chatManager.presentationMode === 'quick') quick.renderIncremental();
  };

  const unsubMessages = chatManager.subscribe(() => refresh());
  const unsubChannels = chatManager.subscribeChannels(() => refresh());
  const unsubState = chatManager.subscribeState(() => {
    applyVisibility();
  });

  applyVisibility();

  return {
    manager: chatManager,
    fullView,
    get mode() { return chatManager.presentationMode; },
    setMode,
    openQuick,
    openFull,
    openChannels,
    setNpcContext: (ctx) => chatManager.setNpcContext(ctx),
    destroy: () => {
      unsubMessages();
      unsubChannels();
      unsubState();
      glance.destroy();
      quick.destroy();
      fullView.destroy();
    },
  };
}
