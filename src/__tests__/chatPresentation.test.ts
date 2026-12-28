// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatManager } from '../lib/chat/ChatManager';
import { NpcTalk } from '../lib/chat/npcTalk';
import type { ChatMessage } from '../lib/net/common/types';
import { createDrafts } from '../lib/chat/drafts';
import { createChatPresentation } from '../lib/chat/ChatPresentation';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { ChannelId, PUBLIC_CHANNELS } from '../lib/net/7.6/chatProtocol';
import { keyboardOverlapHeight, isLandscapeLayout, readVisualViewport } from '../lib/chat/viewportChat';
import { resolveNpcReplies, DEFAULT_NPC_REPLIES } from '../lib/chat/npcContext';

afterEach(() => document.body.replaceChildren());

function mountPresentation(manager = new ChatManager(PUBLIC_CHANNELS)) {
  const sent: unknown[] = [], drafts = createDrafts();
  const presentation = createChatPresentation({
    chatManager: manager,
    drafts,
    protocol: new GameProtocol(),
    sendPacket: (p) => sent.push(p),
    getEmergencySpells: () => [
      { id: 'exura', label: 'Light Healing', onCast: vi.fn() },
    ],
  });
  return { presentation, manager, sent, drafts };
}

describe('createChatPresentation', () => {
  it('starts in glance mode with chat button and no quick panel', () => {
    const { presentation } = mountPresentation();
    expect(presentation.mode).toBe('glance');
    expect(document.querySelector('.chat-open-btn')).not.toBeNull();
    expect(document.querySelector('.quick-chat.open')).toBeNull();
    presentation.destroy();
  });

  it('opens small, goes to the big size and back, and closes from both', () => {
    const { presentation } = mountPresentation();
    presentation.openQuick();
    expect(presentation.mode).toBe('quick');
    expect(document.querySelector('.quick-chat.open')).not.toBeNull();

    presentation.openFull();
    expect(document.querySelector('.full-chat.open')).not.toBeNull();

    (document.querySelector('.full-chat-smaller') as HTMLButtonElement).click();
    expect(presentation.mode).toBe('quick');
    expect(document.querySelector('.quick-chat.open')).not.toBeNull();
    expect(document.querySelector('.full-chat.open')).toBeNull();

    (document.querySelector('.quick-chat-expand') as HTMLButtonElement).click();
    expect(presentation.mode).toBe('full');
    (document.querySelector('.full-chat-close') as HTMLButtonElement).click();
    expect(presentation.mode).toBe('glance');
    expect(document.querySelector('.quick-chat.open')).toBeNull();
    presentation.destroy();
  });

  it('gives the focus back when its own close button is clicked, in both sizes', () => {
    const { presentation } = mountPresentation();
    for (const [open, name] of [[() => presentation.openQuick(), '.quick-chat-close'], [() => presentation.openFull(), '.full-chat-close']] as const) {
      open();
      const close = document.querySelector(name) as HTMLButtonElement;
      close.focus(); close.click();
      expect(presentation.mode).toBe('glance');
      expect(document.activeElement, name).toBe(document.body);
    }
    presentation.destroy();
  });

  it('keeps the half-written line, the tab and the cursor when its size changes', () => {
    const { presentation, manager } = mountPresentation();
    manager.setActiveChannel(5);
    presentation.openQuick(true);
    const small = document.querySelector('.quick-chat-input-row input') as HTMLInputElement;
    const big = document.querySelector('.full-chat-input-row input') as HTMLInputElement;
    small.value = 'half'; small.dispatchEvent(new Event('input'));
    (document.querySelector('.quick-chat-expand') as HTMLButtonElement).click();
    expect([big.value, document.activeElement, manager.activeChannelId]).toEqual(['half', big, 5]);
    big.value = 'half a line'; big.dispatchEvent(new Event('input')); big.setSelectionRange(5, 6);
    (document.querySelector('.full-chat-smaller') as HTMLButtonElement).click();
    expect([small.value, document.activeElement, manager.activeChannelId]).toEqual(['half a line', small, 5]);
    expect([small.selectionStart, small.selectionEnd]).toEqual([5, 6]);
    presentation.destroy();
  });

  describe('where somebody reads', () => {
    // Lines of 20 px; the small list shows 5 of them and the big one 20.
    const shown = (el: Element) => el.closest('.full-chat') ? 400 : 100, all = (el: Element) => el.children.length * 20;
    const stubs: Record<string, PropertyDescriptor> = {
      offsetHeight: { get: () => 20 },
      offsetTop: { get(this: HTMLElement) { return this.parentElement ? [...this.parentElement.children].indexOf(this) * 20 : 0; } },
      offsetParent: { get(this: HTMLElement) { return this.parentElement; } },
      clientHeight: { get(this: HTMLElement) { return shown(this); } },
      scrollHeight: { get(this: HTMLElement) { return all(this); } },
      scrollTop: {
        get(this: HTMLElement) { return Math.max(0, Math.min(at.get(this) ?? 0, all(this) - shown(this))); },
        set(this: HTMLElement, to: number) { at.set(this, Math.max(0, Math.min(to, all(this) - shown(this)))); },
      },
    };
    const at = new WeakMap<Element, number>(), before = new Map<string, PropertyDescriptor | undefined>();
    beforeEach(() => { for (const [name, stub] of Object.entries(stubs)) { before.set(name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)); Object.defineProperty(HTMLElement.prototype, name, { configurable: true, ...stub }); } });
    afterEach(() => { for (const [name, old] of before) if (old) Object.defineProperty(HTMLElement.prototype, name, old); else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name]; });
    const click = (name: string) => (document.querySelector(name) as HTMLButtonElement).click();
    function thirtyLines() {
      const mounted = mountPresentation();
      for (let i = 0; i < 30; i++) mounted.manager.handleMessage({ senderName: 'Trinity', messageType: 'say', text: 'line ' + i, timestamp: i });
      mounted.presentation.openQuick();
      return { ...mounted, small: document.querySelector('.quick-chat-messages') as HTMLElement, big: document.querySelector('.full-chat-messages') as HTMLElement };
    }

    it('is kept in the small size when the big one showed everything below it', () => {
      const { presentation, small, big } = thirtyLines();
      small.scrollTop = 440; // Line 22, three lines above the newest five.
      click('.quick-chat-expand');
      expect(big.scrollTop).toBe(200); // Its end.
      click('.full-chat-smaller');
      expect(small.scrollTop).toBe(440);
      click('.quick-chat-expand');
      big.scrollTop = 60; // Somebody reads on, further up.
      click('.full-chat-smaller');
      expect(small.scrollTop).toBe(60);
      presentation.destroy();
    });

    it('follows the newest line in both sizes for whoever is there', () => {
      const { presentation, small } = thirtyLines();
      small.scrollTop = 500;
      click('.quick-chat-expand'); click('.full-chat-smaller');
      expect(small.scrollTop).toBe(500);
      presentation.destroy();
    });
  });

  it('closing full from glance returns to glance', () => {
    const { presentation } = mountPresentation();
    presentation.openFull();
    (document.querySelector('.full-chat-close') as HTMLButtonElement).click();
    expect(presentation.mode).toBe('glance');
    presentation.destroy();
  });

  it('tracks unread in glance and clears on openQuick', () => {
    const { presentation, manager } = mountPresentation();
    manager.handleMessage({
      senderName: 'A', messageType: 'say', text: 'hi', timestamp: 1,
    });
    expect(manager.unreadCount).toBe(1);
    expect(document.querySelector('.chat-open-btn')!.classList.contains('has-unread')).toBe(true);

    presentation.openQuick();
    expect(manager.unreadCount).toBe(0);
    presentation.destroy();
  });

  it('shares history and active channel across modes', () => {
    const { presentation, manager } = mountPresentation();
    manager.setActiveChannel(5);
    manager.handleMessage({
      senderName: 'Bob', messageType: 'channel', channelId: 5,
      text: 'shared', timestamp: 1,
    });

    presentation.openQuick();
    expect(document.querySelector('.quick-chat-messages')!.textContent).toContain('shared');
    expect([...document.querySelectorAll('.quick-chat-tabs button')]
      .find((b) => b.classList.contains('active'))!.textContent).toBe('Trade');

    presentation.openFull();
    expect(document.querySelector('.full-chat-messages')!.textContent).toContain('shared');
    presentation.destroy();
  });

  it('preserves draft across state changes', () => {
    const { presentation, manager, drafts } = mountPresentation();
    presentation.openQuick();
    const input = document.querySelector('.quick-chat-input-row input') as HTMLInputElement;
    input.value = 'unsent draft';
    input.dispatchEvent(new Event('input'));
    expect(drafts.get(manager.activeChannel)).toBe('unsent draft');

    presentation.setMode('glance');
    presentation.openQuick();
    expect((document.querySelector('.quick-chat-input-row input') as HTMLInputElement).value)
      .toBe('unsent draft');
    presentation.destroy();
  });

  it('a held Enter sends an earlier message once, and not the half-written text after it (#1004)', () => {
    const { presentation, sent } = mountPresentation();
    presentation.openQuick();
    const input = document.querySelector('.quick-chat-input-row input') as HTMLInputElement;
    const key = (init: KeyboardEventInit) => input.dispatchEvent(new KeyboardEvent('keydown', init));
    const type = (text: string) => { input.value = text; input.dispatchEvent(new Event('input')); };
    type('hello'); key({ key: 'Enter' });
    type('half'); key({ key: 'ArrowUp', shiftKey: true });
    expect(input.value).toBe('hello');
    key({ key: 'Enter' }); key({ key: 'Enter', repeat: true });
    expect([sent.length, input.value]).toEqual([2, 'half']);
    presentation.destroy();
  });

  it('quick-reply chips send through normal chat protocol', () => {
    const { presentation, manager, sent } = mountPresentation();
    presentation.setNpcContext({ npcName: 'Tom', replies: [{ label: 'hi', text: 'hi' }] });
    presentation.openQuick();

    const chip = [...document.querySelectorAll('.quick-chat-npc button')]
      .find((b) => b.textContent === 'hi') as HTMLButtonElement;
    chip.click();
    expect(sent).toHaveLength(1);
    expect((sent[0] as { toUint8Array(): Uint8Array }).toUint8Array()[0]).toBe(0x96);
    expect(manager.npcContext?.npcName).toBe('Tom');
    presentation.destroy();
  });

  it('NPC quick-replies use say path even when another tab is active', () => {
    const { presentation, manager, sent } = mountPresentation();
    manager.setActiveChannel(ChannelId.Trade);
    presentation.setNpcContext({ npcName: 'Tom', replies: [{ label: 'hi', text: 'hi' }] });
    presentation.openQuick();

    const chip = [...document.querySelectorAll('.quick-chat-npc button')]
      .find((b) => b.textContent === 'hi') as HTMLButtonElement;
    chip.click();
    expect(sent).toHaveLength(1);
    expect((sent[0] as { toUint8Array(): Uint8Array }).toUint8Array()[0]).toBe(0x96);
    presentation.destroy();
  });

  it('renders hostile sender names as text in quick chat', () => {
    const { presentation, manager } = mountPresentation();
    manager.handleMessage({
      senderName: '<img src=x onerror=alert(1)>',
      messageType: 'say',
      text: '<b>x</b>',
      timestamp: 1,
    });
    presentation.openQuick();
    expect(document.querySelector('.quick-chat-messages img')).toBeNull();
    expect(document.querySelector('.quick-chat-messages b')).toBeNull();
    presentation.destroy();
  });

  it('keeps scroll position when a message arrives while scrolled up', () => {
    const { presentation, manager } = mountPresentation();
    for (let i = 0; i < 30; i++) {
      manager.handleMessage({
        senderName: 'A', messageType: 'say', text: `line ${i}`, timestamp: i,
      });
    }
    presentation.openQuick();

    // happy-dom has no layout, so fake a scrollable pane the user has
    // scrolled up in (700px above the bottom — well past the 24px snap).
    const messagesEl = document.querySelector('.quick-chat-messages') as HTMLElement;
    Object.defineProperty(messagesEl, 'scrollHeight', { get: () => 1000, configurable: true });
    Object.defineProperty(messagesEl, 'clientHeight', { get: () => 100, configurable: true });
    let scrollTop = 200;
    Object.defineProperty(messagesEl, 'scrollTop', {
      get: () => scrollTop,
      set: (v: number) => { scrollTop = v; },
      configurable: true,
    });

    manager.handleMessage({
      senderName: 'B', messageType: 'say', text: 'new while reading', timestamp: 99,
    });
    expect(messagesEl.textContent).toContain('new while reading');
    expect(scrollTop).toBe(200);
    const news = document.querySelector<HTMLElement>('.quick-chat .gp-new')!;
    expect(news.hidden).toBe(false);
    news.click();
    messagesEl.dispatchEvent(new Event('scroll'));
    expect([scrollTop, news.hidden]).toEqual([1000, true]);
    presentation.destroy();
  });

  it('typing in the quick input does not rebuild the message list', () => {
    const { presentation, manager } = mountPresentation();
    manager.handleMessage({
      senderName: 'A', messageType: 'say', text: 'hello', timestamp: 1,
    });
    presentation.openQuick();

    const messagesEl = document.querySelector('.quick-chat-messages') as HTMLElement;
    const firstRow = messagesEl.firstElementChild;
    expect(firstRow).not.toBeNull();

    const input = document.querySelector('.quick-chat-input-row input') as HTMLInputElement;
    input.focus();
    input.value = 'draft text';
    input.dispatchEvent(new Event('input'));

    expect(messagesEl.firstElementChild).toBe(firstRow);
    presentation.destroy();
  });

  it('cleans up DOM and listeners on destroy', () => {
    const { presentation } = mountPresentation();
    presentation.openQuick();
    presentation.destroy();
    expect(document.querySelector('.chat-open-btn')).toBeNull();
    expect(document.querySelector('.quick-chat')).toBeNull();
    expect(document.querySelector('.full-chat')).toBeNull();
  });
});

describe('viewportChat helpers', () => {
  it('readVisualViewport falls back to window dimensions', () => {
    const vp = readVisualViewport();
    expect(vp.width).toBeGreaterThan(0);
    expect(vp.height).toBeGreaterThan(0);
  });

  it('keyboardOverlapHeight is zero without visualViewport shrink', () => {
    expect(keyboardOverlapHeight()).toBe(0);
  });

  it('isLandscapeLayout reflects width vs height', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(800);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(400);
    expect(isLandscapeLayout()).toBe(true);
    vi.restoreAllMocks();
  });
});

describe('npcContext', () => {
  it('provides default replies and merges purchase choices', () => {
    expect(resolveNpcReplies({}).map((r) => r.label))
      .toEqual(DEFAULT_NPC_REPLIES.map((r) => r.label));
    const merged = resolveNpcReplies({
      purchaseChoices: [{ label: 'sword', text: 'buy sword' }],
    });
    expect(merged.some((r) => r.text === 'buy sword')).toBe(true);
  });
});

describe('ChatManager presentation state', () => {
  let manager: ChatManager;
  beforeEach(() => { manager = new ChatManager(PUBLIC_CHANNELS); });

  it('bumps unread only in glance mode', () => {
    manager.handleMessage({
      senderName: 'x', messageType: 'say', text: 'a', timestamp: 1,
    });
    expect(manager.unreadCount).toBe(1);
    manager.setPresentationMode('quick');
    manager.handleMessage({
      senderName: 'x', messageType: 'say', text: 'b', timestamp: 2,
    });
    expect(manager.unreadCount).toBe(0);
  });
});

it('says a coloured word of an NPC when it is tapped, in every view', () => {
  const { presentation, manager, sent } = mountPresentation(), tell = vi.fn();
  let near = ['Rashid'];
  manager.talk = new NpcTalk({ near: () => near, inView: () => true, tell });
  manager.handleMessage({ senderName: 'Rashid', text: 'I {trade} here.', messageType: 'say', timestamp: Date.now(), fromNpc: true } as ChatMessage);
  const tapWord = () => [...document.querySelectorAll<HTMLElement>('.npc-word')].at(-1)!.click();
  tapWord();
  expect(sent).toHaveLength(1);
  expect(manager.presentationMode).toBe('glance'); // The tap on the line itself opens the chat.
  presentation.openQuick();
  tapWord();
  presentation.openFull();
  tapWord();
  expect(sent).toHaveLength(3);
  near = [];
  tapWord();
  expect(sent).toHaveLength(3);
  expect(tell).toHaveBeenCalledWith('No NPC is close enough.');
});
