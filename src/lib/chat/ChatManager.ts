import type { ChatChannelInfo, ChatMessage, SpeakKind } from '../net/common/types';
import { isIgnored } from '../deviceSettings';
import { plainNpcText } from './npcKeywords';
import type { NpcChatContext } from './npcContext';
import { NpcTalk } from './npcTalk';

export type ChatPresentationMode = 'glance' | 'quick' | 'full';

export interface Channel {
  id: number;
  name: string;
  messages: ChatMessage[];
  /** What people said here since the player last looked. */
  unread: number;
  /** Set on private-conversation tabs: the other player's name. */
  privateWith?: string;
  /** Reopened from a line, still waiting for the server to confirm the join. */
  joining?: boolean;
}

export interface SpeechBubble {
  fromNpc?: boolean;
  senderName: string;
  /** Concatenated messages from this speaker, newline-separated. */
  text: string;
  /** Drives the on-screen style: yellow says:/whispers:/yells: for
   *  players, orange bare text for monsters (OTClient statictext). */
  messageType: SpeakKind;
  x: number;
  y: number;
  z: number;
  expiresAt: number;
}

type SpeechPosition = NonNullable<ChatMessage['position']>;

// OTClient statictext durations: per-character with a floor, doubled
// for yells so long-range shouting stays readable.
const SPEECH_MS_PER_CHAR = 60;
const SPEECH_MIN_DURATION_MS = 3000;
/** Stacked-lines cap per speaker (OTClient's deque holds 10). */
const MAX_SPEECH_LINES = 10;
const MAX_MESSAGES_PER_CHANNEL = 200;
/** Immediate duplicate 0xAA speech echoes are transport noise, not a second cast. */
const DUPLICATE_SPEECH_MS = 250;

/**
 * The client-local Default tab: what players say here, private messages
 * and anything without a known channel land here.
 */
export const DEFAULT_CHANNEL_ID = 0;
/**
 * Two more client-local tabs, as in Tibia: everything the server says, and the
 * talk with NPCs, which comes with its first line. Above every id a server can
 * send (U16) and the private tabs.
 */
export const SERVER_LOG_CHANNEL_ID = 0x7ffe0001;
export const NPC_CHANNEL_ID = 0x7ffe0002;

/**
 * Local-only chat tab id (the playtest checklist), far from any server
 * channel id. It has no server channel, so speech typed there goes out as Say.
 */
export const PLAYTEST_CHANNEL_ID = 0xfff0;

/** Only speech from another player offers player actions or can be ignored. */
export function otherPlayer(msg: ChatMessage): boolean {
  if (!msg.senderName || msg.system || msg.own || msg.fromNpc || msg.toPlayer || msg.onMapOnly || msg.channelId === PLAYTEST_CHANNEL_ID) return false;
  switch (msg.messageType) {
    case 'say': case 'whisper': case 'yell':
    case 'channel': case 'channelRed': case 'channelOrange': case 'channelRedAnonymous':
    case 'privateFrom': case 'privateRed':
      return true;
    default: return false;
  }
}

/**
 * Private-conversation tabs are client-local: the server has no channel id
 * for them. Their ids start above the U16 wire range so they never collide
 * with a server channel.
 */
const FIRST_PRIVATE_CHANNEL_ID = 0x10000;

/**
 * Tab id for the server's guild channel. The server numbers it 0, which
 * is the client-local Default tab here, so the binding maps it both ways.
 */
export const GUILD_CHANNEL_TAB_ID = 0x7fff0000;

/** The client's own tabs: what is typed there is said on the spot, and the server knows nothing of them. */
export function isLocalChannel(id: number): boolean {
  return id === DEFAULT_CHANNEL_ID || id === SERVER_LOG_CHANNEL_ID || id === NPC_CHANNEL_ID || id === PLAYTEST_CHANNEL_ID;
}

export function canCloseChannel(id: number): boolean {
  return !isLocalChannel(id) || id === NPC_CHANNEL_ID;
}

/** Fallback until the host knows the character's name. */
export const OWN_PRIVATE_SENDER = 'You';

export class ChatManager {
  /** The talk with the NPCs around, set by the host. */
  talk = new NpcTalk();
  private channels = new Map<number, Channel>();
  private _activeChannelId: number;
  private _speechBubbles: SpeechBubble[] = [];
  private messageListeners = new Set<(msg: ChatMessage) => void>();
  private channelListeners = new Set<() => void>();
  private stateListeners = new Set<() => void>();
  private lastSpeechBySender = new Map<string, ChatMessage>();
  private _draft = '';
  private _unreadCount = 0;
  /** The newest line for the folded strip, whichever tab received it. */
  latest: ChatMessage | undefined;
  private _presentationMode: ChatPresentationMode = 'glance';
  private _npcContext: NpcChatContext | null = null;
  private quiet: string[] | null = null;
  private scrollPositions = new Map<string, number>();
  private localCommand: ((text: string) => boolean) | null = null;
  private lastOrder = 0;
  private nextPrivateChannelId = FIRST_PRIVATE_CHANNEL_ID;

  /** `publicChannels`: server tabs shown after Default (GameProtocol.chat.publicChannels). */
  constructor(publicChannels: readonly ChatChannelInfo[] = []) {
    this.addChannel(DEFAULT_CHANNEL_ID, 'Default');
    this.addChannel(SERVER_LOG_CHANNEL_ID, 'Server Log');
    for (const channel of publicChannels) {
      this.addChannel(channel.id, channel.name);
    }
    this._activeChannelId = DEFAULT_CHANNEL_ID;
  }

  /** The same tabs and lines for the next session, after a lost connection. What belonged to the last one's screen goes. */
  startOver(): void {
    this.messageListeners.clear();
    this.channelListeners.clear();
    this.stateListeners.clear();
    this._speechBubbles = [];
    this.lastSpeechBySender.clear();
    this._presentationMode = 'glance';
    this._npcContext = this.quiet = this.localCommand = null;
  }

  /**
   * Client-side commands (e.g. playtest `/pt`): the handler returns true
   * when it consumed the input, which then never reaches the server.
   */
  setLocalCommandHandler(handler: ((text: string) => boolean) | null): void {
    this.localCommand = handler;
  }

  /** Every chat input path calls this before building a packet. */
  handleLocalCommand(text: string): boolean {
    return this.localCommand?.(text) ?? false;
  }

  get activeChannelId(): number {
    return this._activeChannelId;
  }

  get activeChannel(): Channel | undefined {
    return this.channels.get(this._activeChannelId);
  }

  get channelList(): Channel[] {
    return [...this.channels.values()];
  }

  get speechBubbles(): SpeechBubble[] {
    return this._speechBubbles;
  }

  get draft(): string {
    return this._draft;
  }

  setDraft(text: string): void {
    // No notifyStateChanged: the draft changes on every keystroke and
    // views read it when they render/open — notifying would re-render
    // the whole message list per character typed.
    this._draft = text;
  }

  get unreadCount(): number {
    return this._unreadCount;
  }

  get presentationMode(): ChatPresentationMode {
    return this._presentationMode;
  }

  setPresentationMode(mode: ChatPresentationMode): void {
    if (this._presentationMode === mode) return;
    this._presentationMode = mode;
    if (mode !== 'glance') this.clearUnread();
    this.notifyStateChanged();
  }

  /** Increment unread when a message arrives while chat is collapsed. */
  bumpUnread(): void {
    if (this._presentationMode !== 'glance') return;
    this._unreadCount += 1;
    this.notifyStateChanged();
  }

  clearUnread(): void {
    if (this._unreadCount === 0) return;
    this._unreadCount = 0;
    this.notifyStateChanged();
  }

  get npcContext(): NpcChatContext | null {
    return this._npcContext;
  }

  setNpcContext(ctx: NpcChatContext | null): void {
    this._npcContext = ctx;
    this.notifyStateChanged();
  }

  saveScrollPosition(key: string, position: number): void {
    this.scrollPositions.set(key, position);
  }

  getScrollPosition(key: string): number {
    return this.scrollPositions.get(key) ?? 0;
  }

  subscribeState(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  /**
   * Add a server channel tab, or rename it. `activate` also switches to
   * it before listeners hear of the change, so views render it selected.
   */
  addChannel(id: number, name: string, activate = false): void {
    const existing = this.channels.get(id);
    const activates = activate && this._activeChannelId !== id;
    if (activates) this.activate(id);
    if (existing) {
      if (existing.name !== name || activates || existing.joining) {
        // A different name has a different draft, even if the server reused the id.
        if (existing.name !== name) this.channels.set(id, { ...existing, name, joining: false });
        else existing.joining = false;
        this.notifyChannelsChanged();
      }
      return;
    }

    this.channels.set(id, { id, name, messages: [], unread: 0 });
    this.notifyChannelsChanged();
  }

  removeChannel(id: number): void {
    const removed = this.channels.delete(id);
    if (!removed) return;

    if (this._activeChannelId === id) {
      this.activate(DEFAULT_CHANNEL_ID);
    }
    this.notifyChannelsChanged();
  }

  /**
   * The private tab for `name`, created when missing (names match without
   * case, as the server's do). Returns its id; `activate` switches to it.
   */
  openPrivateChannel(name: string, activate = false): number {
    const existing = this.findPrivateChannel(name);
    const id = existing?.id ?? this.nextPrivateChannelId++;
    const activates = activate && this._activeChannelId !== id;
    if (activates) this.activate(id);
    if (!existing) this.channels.set(id, { id, name, messages: [], unread: 0, privateWith: name });
    if (!existing || activates) this.notifyChannelsChanged();
    return id;
  }

  /** The folded strip can outlive a tab. Bring back its line with it. */
  openLine(msg: ChatMessage): void {
    const tab = msg.replyTo;
    if (!tab) return;
    // After closing NPCs, the next words from an NPC may have landed in Default.
    if (msg.fromNpc || tab.id === NPC_CHANNEL_ID) {
      this.npcTabClosed = false;
      this.addChannel(NPC_CHANNEL_ID, 'NPCs', true);
    } else if (tab.privateWith !== undefined) this.openPrivateChannel(tab.privateWith, true);
    else if (this.channels.has(tab.id)) this.setActiveChannel(tab.id);
    else this.addChannel(tab.id, tab.name, true);
    const channel = this.activeChannel;
    if (channel && !channel.messages.length) channel.messages.push(msg);
  }

  /**
   * Whether `id` is a channel the server knows: not one of the client's
   * own tabs, or a private conversation. Only these are left with a
   * close-channel packet.
   */
  isServerChannel(id: number): boolean {
    const channel = this.channels.get(id);
    return channel !== undefined && !isLocalChannel(id)
      && channel.privateWith === undefined;
  }

  /**
   * Show the player's own private line in that conversation's tab: the
   * server sends the receiver the message but the sender only a status line.
   */
  recordOwnPrivateMessage(recipientName: string, text: string): void {
    const channel = this.channels.get(this.openPrivateChannel(recipientName));
    if (!channel) return;
    this.recordOwn(channel, { messageType: 'privateTo', text });
  }

  /** The player's words to an NPC alone, which no server sends back. */
  recordOwnToNpc(text: string): void {
    this.addChannel(NPC_CHANNEL_ID, 'NPCs');
    this.recordOwn(this.channels.get(NPC_CHANNEL_ID)!, { messageType: 'say', text, ...this.quiet ? { inPreview: false } : null });
  }

  ownSender?: () => { name?: string; level?: number | null };

  private recordOwn(channel: Channel, line: Pick<ChatMessage, 'messageType' | 'text' | 'inPreview'>): void {
    const sender = this.ownSender?.();
    const msg: ChatMessage = {
      senderName: sender?.name || OWN_PRIVATE_SENDER,
      ...(sender?.name && sender.level ? { level: sender.level } : null),
      timestamp: Date.now(), order: ++this.lastOrder, own: true, ...line,
    };
    this.appendMessage(channel, msg);
    if (msg.inPreview !== false) this.latest = msg;
    for (const listener of this.messageListeners) listener(msg);
  }

  findPrivateChannel(name: string): Channel | undefined {
    const wanted = name.toLowerCase();
    for (const channel of this.channels.values()) {
      if (channel.privateWith?.toLowerCase() === wanted) return channel;
    }
    return undefined;
  }

  setActiveChannel(id: number): void {
    if (this.channels.has(id) && this._activeChannelId !== id) {
      this.activate(id);
      this.notifyStateChanged();
    }
  }

  /** Is a line half written? Then no tab comes to the front by itself. Set by the host. */
  writing: () => boolean = () => false;

  /** The player closed the tab of the NPCs: what they say now belongs to the normal chat, until the player talks to one. */
  npcTabClosed = false;

  /** Shows this tab because of something that happened, also in a full chat that is open. */
  bringToFront(id: number): void {
    if (!this.channels.has(id) || this._activeChannelId === id || this.talksElsewhere || this.writing()) return;
    this.activate(id);
    this.notifyChannelsChanged();
  }

  /** Is what these people say shown elsewhere just now? */
  get talksElsewhere(): boolean { return this.quiet !== null; }

  private activate(id: number): void {
    this._activeChannelId = id;
    const channel = this.channels.get(id);
    if (channel) channel.unread = 0;
  }

  getChannel(id: number): Channel | undefined {
    return this.channels.get(id);
  }

  /**
   * Subscribe to every processed message. THE extension point for chat
   * interfaces (compact overlay, full view, speech bubbles): consumers
   * used to monkey-patch handleMessage and chain each other — fragile
   * with more than one. Returns an unsubscribe.
   */
  subscribe(listener: (msg: ChatMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  subscribeChannels(listener: () => void): () => void {
    this.channelListeners.add(listener);
    return () => this.channelListeners.delete(listener);
  }

  /**
   * Leave what these people say here out of the preview and off the map: the
   * conversation panel shows it. `null` ends it: with the panel gone, the goodbyes are chat again.
   */
  setQuietSpeakers(names: string[] | null): void {
    this.quiet = names;
  }

  handleMessage(msg: ChatMessage): void {
    if (otherPlayer(msg) && isIgnored(msg.senderName)) return;
    if (this.isDuplicateSpeech(msg)) return;
    msg.order = ++this.lastOrder;
    const quiet = !!msg.position && !!this.quiet?.includes(msg.senderName);
    if (quiet || msg.onMapOnly) msg.inPreview = false;
    const channelId = this.channelIdForMessage(msg);
    this.ensureChannelForMessage(msg, channelId);
    if (channelId === NPC_CHANNEL_ID || msg.toNpc) { this.npcTabClosed = false; this.addChannel(NPC_CHANNEL_ID, 'NPCs'); }
    const channel = this.channels.get(channelId);

    if (channel && !msg.onMapOnly) {
      this.appendMessage(channel, msg);
      if (!this.isIncomingPrivate(msg)) this.countUnread(channel, msg); // Counted in its own tab.
    }
    if (msg.toNpc && channelId !== NPC_CHANNEL_ID) this.appendMessage(this.channels.get(NPC_CHANNEL_ID)!, msg);
    // Incoming private messages also open (or fill) the sender's tab; they
    // stay in Default too, so the glance overlay keeps showing them.
    if (this.isIncomingPrivate(msg)) {
      const tab = this.channels.get(this.openPrivateChannel(msg.senderName));
      if (tab && tab !== channel) { this.appendMessage(tab, msg); this.countUnread(tab, msg); }
    }

    if (!quiet && msg.position && this.hasSpeechBubbleMessageType(msg.messageType)) {
      this.addSpeechBubble(msg, msg.position);
    }

    // Lines kept out of the preview were already shown elsewhere on screen: not unread.
    if (msg.inPreview !== false) {
      this.latest = msg;
      // The number on the chat button means people. NPCs have their own on their tab.
      if (msg.announcement || !msg.system && !msg.fromNpc && !msg.own) this.bumpUnread();
    }
    for (const listener of this.messageListeners) listener(msg);
  }

  private isDuplicateSpeech(msg: ChatMessage): boolean {
    if (!msg.position || !this.hasSpeechBubbleMessageType(msg.messageType)) return false;
    const previous = this.lastSpeechBySender.get(msg.senderName);
    this.lastSpeechBySender.set(msg.senderName, msg);
    if (!previous?.position) return false;
    const elapsed = msg.timestamp - previous.timestamp;
    return elapsed >= 0 && elapsed <= DUPLICATE_SPEECH_MS
      && msg.messageType === previous.messageType
      && msg.text === previous.text
      && msg.position.x === previous.position.x
      && msg.position.y === previous.position.y
      && msg.position.z === previous.position.z;
  }

  /** Remove expired speech bubbles. Call each frame. */
  cleanupBubbles(now: number): void {
    this._speechBubbles = this._speechBubbles.filter(b => b.expiresAt > now);
  }

  private channelIdForMessage(msg: ChatMessage): number {
    if (msg.system) return SERVER_LOG_CHANNEL_ID;
    if (msg.fromNpc) return this.npcTabClosed && !this.channels.has(NPC_CHANNEL_ID) ? DEFAULT_CHANNEL_ID : NPC_CHANNEL_ID;
    if (msg.channelId !== undefined && this.channels.has(msg.channelId)) {
      return msg.channelId;
    }

    switch (msg.messageType) {
      case 'privateFrom':
      case 'privateRed':
        return DEFAULT_CHANNEL_ID;
      case 'channel':
      case 'channelRed':
      case 'channelOrange':
      case 'channelRedAnonymous':
        return msg.channelId ?? DEFAULT_CHANNEL_ID;
      default:
        return DEFAULT_CHANNEL_ID;
    }
  }

  private appendMessage(channel: Channel, msg: ChatMessage): void {
    // Private messages and words to NPCs go into Default first, then into their own tab.
    msg.replyTo = { id: channel.id, name: channel.name, privateWith: channel.privateWith };
    channel.messages.push(msg);
    if (channel.messages.length > MAX_MESSAGES_PER_CHANNEL) {
      channel.messages.shift();
    }
  }

  /**
   * The open channel is in view, in the chat or its preview. What the server says is nobody's message,
   * and a line kept out of the preview was shown elsewhere.
   */
  private countUnread(channel: Channel, msg: ChatMessage): void {
    if (channel.id !== this._activeChannelId && !msg.system && !msg.own && msg.inPreview !== false) channel.unread += 1;
  }

  private ensureChannelForMessage(msg: ChatMessage, channelId: number): void {
    if (this.channels.has(channelId) || msg.channelId === undefined) return;
    if (!this.isChannelMessageType(msg.messageType)) return;

    this.addChannel(msg.channelId, `Channel ${msg.channelId}`);
  }

  private isIncomingPrivate(msg: ChatMessage): boolean {
    return (msg.messageType === 'privateFrom' || msg.messageType === 'privateRed') && msg.senderName !== '';
  }

  private isChannelMessageType(type: SpeakKind): boolean {
    return (
      type === 'channel' ||
      type === 'channelRed' ||
      type === 'channelOrange' ||
      type === 'channelRedAnonymous'
    );
  }

  private notifyChannelsChanged(): void {
    for (const listener of this.channelListeners) listener();
  }

  private notifyStateChanged(): void {
    for (const listener of this.stateListeners) listener();
  }

  private addSpeechBubble(msg: ChatMessage, position: SpeechPosition): void {
    const duration = this.speechBubbleDurationMs(msg);
    const existing = this.activeBubbleFor(msg, position);
    const text = msg.fromNpc ? plainNpcText(msg.text) : msg.text;

    if (existing) {
      if (msg.fromNpc) existing.fromNpc = true;
      this.appendLineToBubble(existing, text);
      this.extendBubbleLifetime(existing, msg.timestamp + duration);
      return;
    }

    this._speechBubbles.push({
      fromNpc: msg.fromNpc,
      senderName: msg.senderName,
      text,
      messageType: msg.messageType,
      x: position.x,
      y: position.y,
      z: position.z,
      expiresAt: msg.timestamp + duration,
    });
  }

  private speechBubbleDurationMs(msg: ChatMessage): number {
    const baseDuration = Math.max(SPEECH_MIN_DURATION_MS, msg.text.length * SPEECH_MS_PER_CHAR);
    return this.isYellMessage(msg.messageType) ? baseDuration * 2 : baseDuration;
  }

  /** Words stay on the tile where they were said (OTClient Map::addThing): only there new ones join them. */
  private activeBubbleFor(msg: ChatMessage, { x, y, z }: SpeechPosition): SpeechBubble | undefined {
    return this._speechBubbles.find(
      (bubble) => bubble.senderName === msg.senderName
        && bubble.messageType === msg.messageType
        && bubble.x === x && bubble.y === y && bubble.z === z
        && bubble.expiresAt > msg.timestamp,
    );
  }

  private appendLineToBubble(bubble: SpeechBubble, line: string): void {
    bubble.text = `${bubble.text}\n${line}`.split('\n').slice(-MAX_SPEECH_LINES).join('\n');
  }

  private extendBubbleLifetime(bubble: SpeechBubble, expiresAt: number): void {
    bubble.expiresAt = Math.max(bubble.expiresAt, expiresAt);
  }

  private isYellMessage(type: SpeakKind): boolean {
    return type === 'yell' || type === 'monsterYell';
  }

  private hasSpeechBubbleMessageType(type: SpeakKind): boolean {
    return (
      type === 'say' ||
      type === 'whisper' ||
      type === 'yell' ||
      type === 'monsterSay' ||
      type === 'monsterYell'
    );
  }
}
