// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusStart } from '../lib/gamepad/focus';

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

/** The game menu with its focused button, and the chat that opens over it. */
function menuAndChat(menuShown: boolean) {
  document.body.innerHTML = '<div id="menu"><button>Chat</button></div><div id="chat"><button data-pad-start>Default</button></div>';
  const menu = document.querySelector<HTMLElement>('#menu')!, chat = document.querySelector<HTMLElement>('#chat')!;
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (menu.contains(this) && !menuShown ? [] : [new DOMRect(0, 0, 10, 10)]) as unknown as DOMRectList;
  });
  menu.querySelector('button')!.focus();
  focusStart(chat);
  return document.activeElement!.textContent;
}

describe('what a panel selects when it opens', () => {
  it('takes the focus from a menu that has just closed', () => expect(menuAndChat(false)).toBe('Default'));
  it('leaves something the player still sees selected', () => expect(menuAndChat(true)).toBe('Chat'));
});
