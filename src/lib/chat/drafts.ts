import type { Channel, ChatManager } from './ChatManager';

/** What was written in each tab and not sent yet (#901). It never goes away by itself. */
export interface ChatDrafts {
  get(channel: Channel | undefined): string;
  set(channel: Channel | undefined, text: string): void;
}

export function createDrafts(): ChatDrafts {
  const texts = new Map<string, string>();
  // A conversation gets a new tab id each time, and another guild the id of the old one: names count.
  const key = (channel: Channel) => channel.privateWith === undefined ? channel.id + ' ' + channel.name : 'to ' + channel.privateWith.toLowerCase();
  return {
    get: channel => (channel && texts.get(key(channel))) ?? '',
    set(channel, text) {
      if (!channel) return;
      if (text) texts.set(key(channel), text); else texts.delete(key(channel));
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

/** Shows the open tab's draft in `field` and keeps what is written there with that tab. */
export function bindDraft(field: HTMLInputElement, manager: ChatManager, drafts: ChatDrafts) {
  let shown: Channel | undefined;
  field.addEventListener('input', () => drafts.set(shown, field.value));
  /** `again`: also when the tab is the same, because another view may have written in it. */
  const show = (again = false): void => {
    if (shown === manager.activeChannel && !again) return;
    // The controller's keyboard closes first: its text belongs to the tab it was opened in.
    if (shown !== manager.activeChannel) field.dispatchEvent(new Event('pad-leave'));
    shown = manager.activeChannel;
    field.value = drafts.get(shown);
  };
  return {
    show,
    /** Takes the text out to send it; empty when there is none, or when it was written for another tab. */
    take(): string {
      field.dispatchEvent(new Event('pad-leave')); // A pointer can press Send behind the controller's keyboard.
      if (shown !== manager.activeChannel) { show(); return ''; }
      const text = field.value.trim();
      if (!text) return '';
      field.value = '';
      drafts.set(shown, '');
      return text;
    },
  };
}
