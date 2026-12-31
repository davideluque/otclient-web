import { showActionSheet, type ActionSheetAction, type ActionSheetHandle } from '../actionSheet';
import { ignorePlayer, isIgnored } from '../deviceSettings';
import type { ChatMessage } from '../net/common/types';
import { onPress, type Press } from '../ui/holdPress';
import { onMousePress } from '../ui/mousePress';
import { otherPlayer, type ChatManager } from './ChatManager';
import { buildMessageRow, chatLevelsSetting } from './chatDom';
import { plainNpcText } from './npcKeywords';

export interface MessageMenuOptions {
  vip?: { people(): { name: string }[]; add(name: string): void };
  tell?: (text: string) => void;
}

export function messageActions(manager: ChatManager, msg: ChatMessage, { vip, tell }: MessageMenuOptions, write: () => void): ActionSheetAction[] {
  const name = msg.system ? '' : msg.senderName;
  const actions: ActionSheetAction[] = [];
  if (otherPlayer(msg)) {
    if (!manager.findPrivateChannel(name)) actions.push({
      label: 'Message to ' + name,
      onSelect: () => { manager.openPrivateChannel(name, true); write(); },
    });
    if (vip && !vip.people().some(person => person.name.toLowerCase() === name.toLowerCase())) {
      actions.push({ label: 'Add to VIP list', onSelect: () => vip.add(name) });
    }
    const ignored = isIgnored(name);
    actions.push({ label: (ignored ? 'Stop ignoring ' : 'Ignore ') + name, onSelect: () => ignorePlayer(name, !ignored) });
  }
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); }
    catch { tell?.('Could not copy to the clipboard.'); }
  };
  if (name) actions.push({ label: 'Copy name', onSelect: () => copy(name) });
  const level = msg.level && chatLevelsSetting.get() ? ' [' + msg.level + ']' : '';
  const text = msg.fromNpc ? plainNpcText(msg.text) : msg.text;
  actions.push({ label: 'Copy message', onSelect: () => copy((name ? name + level + ': ' : '') + text) });
  return actions;
}

/** One set of press listeners per list. A new line can arrive, or an old one disappear, during a press. */
export function createMessageMenu(el: HTMLElement, manager: ChatManager, options: MessageMenuOptions, write: () => void) {
  const lines = new WeakMap<Element, ChatMessage>();
  const row = (msg: ChatMessage, className = 'msg'): HTMLElement => {
    const line = buildMessageRow(msg, className);
    lines.set(line, msg);
    return line;
  };
  let sheet: ActionSheetHandle | undefined;
  const close = () => sheet?.close();
  const open = (line: HTMLElement, press?: Press): void => {
    const msg = lines.get(line);
    if (!msg || !line.isConnected || sheet) return;
    sheet = showActionSheet({
      parent: el.parentElement!, title: msg.system ? 'Server Log' : msg.senderName,
      ...press && { [press.by]: press },
      actions: messageActions(manager, msg, options, write),
      onClose: () => { sheet = undefined; if (!press) line.focus({ preventScroll: true }); },
    });
    if (!press) sheet.el.querySelector('button')?.focus();
  };
  // The strip is still reachable below a mouse menu. A lift after a hold must not also answer an NPC or open a line.
  el.addEventListener('pointerdown', close);
  el.addEventListener('click', event => {
    if (sheet && event.detail) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  const stops: (() => void)[] = [];
  const bind = (list: HTMLElement): void => {
    const lineAt = (event: MouseEvent) => (event.target as Element).closest<HTMLElement>('.msg,.strip-message,.chat-glance-msg');
    let down: HTMLElement | null = null;
    list.addEventListener('pointerdown', event => { down = lineAt(event); });
    list.addEventListener('mousedown', event => { if (event.button === 2) event.preventDefault(); });
    stops.push(onMousePress(list, (press, event) => {
      if (press === 'right' && down && down === lineAt(event)) open(down, { by: 'mouse', x: event.clientX, y: event.clientY });
    }).destroy);
    onPress(list, () => {}, press => { if (down) open(down, press); });
  };
  return {
    row, bind, open, close,
    get visible() { return !!sheet; },
    destroy() { close(); for (const stop of stops) stop(); },
  };
}
