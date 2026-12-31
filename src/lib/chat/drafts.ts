import type { Channel, ChatManager } from './ChatManager';

/** What was written in each tab: the text not sent yet (#901), and the messages sent before (#1004). In memory only. */
export interface ChatDrafts {
  get(channel: Channel | undefined): string;
  set(channel: Channel | undefined, text: string): void;
  /** Takes the half-written text of one tab to another one. */
  carry(from: Channel | undefined, to: Channel): void;
  /** Remembers a sent message. What was half-written while an earlier one was sent again is the draft once more. */
  sent(channel: Channel | undefined, text: string): void;
  /** Are there messages sent before in this tab? */
  hasSent(channel: Channel | undefined): boolean;
  /** To the message sent before this one, or back towards the draft. False at the end. */
  move(channel: Channel | undefined, by: -1 | 1): boolean;
  /** Forgets every sent message and keeps the drafts. */
  forgetSent(): void;
}

/** So many messages a tab remembers. */
const KEPT = 50;

/** Pressing send again sooner than this after an earlier message is still the same press to the player. */
const AGAIN_MS = 1000;

/** The sent messages, oldest first, and the draft as the last line. `at` is the line in the field. */
interface Tab { sent: string[]; lines: string[]; at: number }

export function createDrafts(): ChatDrafts {
  const tabs = new Map<string, Tab>();
  // A conversation gets a new tab id each time, and another guild the id of the old one: names count.
  const key = (channel: Channel) => channel.privateWith === undefined ? channel.id + ' ' + channel.name : 'to ' + channel.privateWith.toLowerCase();
  const find = (channel: Channel | undefined) => channel && tabs.get(key(channel));
  const make = (channel: Channel): Tab => {
    let tab = tabs.get(key(channel));
    if (!tab) tabs.set(key(channel), tab = { sent: [], lines: [''], at: 0 });
    return tab;
  };
  return {
    get(channel) {
      const tab = find(channel);
      return tab ? tab.lines[tab.at] : '';
    },
    set(channel, text) {
      if (!channel) return;
      const tab = make(channel);
      tab.lines[tab.at] = text;
    },
    carry(from, to) {
      const tab = find(from);
      if (!tab) return;
      this.set(to, tab.lines[tab.at]);
      tab.at = tab.lines.length - 1;
      tab.lines[tab.at] = '';
    },
    sent(channel, text) {
      if (!channel) return;
      const tab = make(channel), draft = tab.at === tab.lines.length - 1 ? '' : tab.lines[tab.lines.length - 1];
      if (tab.sent[tab.sent.length - 1] !== text) tab.sent = [...tab.sent, text].slice(-KEPT);
      tab.lines = [...tab.sent, draft];
      tab.at = tab.sent.length;
    },
    hasSent: channel => !!find(channel)?.sent.length,
    move(channel, by) {
      const tab = find(channel);
      if (!tab || tab.lines[tab.at + by] === undefined) return false;
      tab.at += by;
      return true;
    },
    forgetSent() {
      for (const tab of tabs.values()) { tab.lines = tab.lines.slice(-1); tab.sent = []; tab.at = 0; }
    },
  };
}

let last: { owner: string; drafts: ChatDrafts } | null = null;
/** The same drafts after a reconnect; another character starts without any. */
export function draftsFor(owner: string | null): ChatDrafts {
  if (owner === null) return createDrafts();
  if (last?.owner !== owner) last = { owner, drafts: createDrafts() };
  return last.drafts;
}
/** Once the player is back at the login page nobody finds the sent messages, not even the same character. */
export function forgetSent(): void { last?.drafts.forgetSent(); }

/**
 * Shows the open tab's draft in `field` and keeps what is written there with that tab. Shift + Up and Down go through
 * the messages sent before, as in Tibia; a button at the end of the field does it for a finger.
 */
export function bindDraft(field: HTMLInputElement, manager: ChatManager, drafts: ChatDrafts, changed: () => void) {
  let shown: Channel | undefined;
  /** The half-written text that came back when an earlier message was sent, and until when it cannot follow it. */
  let returned = { text: '', until: 0 };
  // Not a <button>: a controller has its own for this and goes past it.
  const button = document.createElement('span');
  button.className = 'chat-earlier gp-touch';
  button.setAttribute('role', 'button');
  button.setAttribute('aria-label', 'Earlier message');
  button.title = 'Earlier message (Shift + Up)';
  button.textContent = '↑';
  button.hidden = true;
  field.after(button);

  const fill = (): void => {
    field.value = drafts.get(shown);
    button.hidden = !drafts.hasSent(shown);
    changed();
  };
  field.addEventListener('input', () => { drafts.set(shown, field.value); changed(); });
  /** `again`: also when the tab is the same, because another view may have written in it. */
  const show = (again = false): void => {
    if (shown === manager.activeChannel && !again) return;
    // The controller's keyboard closes first: its text belongs to the tab it was opened in.
    if (shown !== manager.activeChannel) field.dispatchEvent(new Event('pad-leave'));
    shown = manager.activeChannel;
    fill();
  };
  const move = (by: -1 | 1): boolean => {
    const moved = drafts.move(shown, by);
    if (moved) fill();
    return moved;
  };
  /** The message before this one. After the oldest one comes the player's own draft again: there is one button for it all. */
  const earlier = (): void => {
    if (move(-1)) return;
    while (drafts.move(shown, 1)); // To the draft, the last line.
    fill();
  };
  button.addEventListener('mousedown', event => event.preventDefault()); // The keyboard of a phone stays open.
  button.addEventListener('click', earlier);
  field.addEventListener('keydown', event => {
    if (!event.shiftKey || event.isComposing || event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (move(event.key === 'ArrowUp' ? -1 : 1)) field.setSelectionRange(field.value.length, field.value.length);
  });
  return {
    show,
    earlier,
    /**
     * Enter in the field and a press on `button` send. A held Enter counts once: after an earlier message
     * the half-written text is in the field again, and must not go out by itself.
     */
    sendWith(sendButton: HTMLElement, send: (event?: KeyboardEvent) => void): void {
      let pressed: Channel | undefined;
      sendButton.addEventListener('pointerdown', () => { pressed = shown; });
      sendButton.addEventListener('click', event => {
        // The server can close a tab between pressing and releasing Send.
        const moved = pressed && pressed !== shown;
        pressed = undefined;
        if (!event.detail || !moved) send();
      });
      for (const el of [field, sendButton]) el.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        if (event.repeat) event.preventDefault(); // It would click the button again.
        else if (el === field) send(event);
      });
    },
    hasEarlier: (): boolean => drafts.hasSent(shown),
    /**
     * Takes the text out to send it; empty when there is none, or when it was written for another tab. A half-written
     * text never goes out by itself: sending twice quickly, in whatever way, leaves it in the field.
     */
    take(): string {
      field.dispatchEvent(new Event('pad-leave')); // A pointer can press Send behind the controller's keyboard.
      if (shown !== manager.activeChannel) { show(); return ''; }
      const text = field.value.trim();
      if (!text) return '';
      if (text === returned.text && performance.now() < returned.until) {
        returned.until = performance.now() + AGAIN_MS;
        return '';
      }
      drafts.sent(shown, text);
      fill();
      returned = { text: field.value.trim(), until: performance.now() + AGAIN_MS };
      return text;
    },
  };
}
