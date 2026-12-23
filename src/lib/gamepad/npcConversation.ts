import { closeDialog, dialog } from './focus';
import { buttonName, liveText } from './buttonNames';
import { PROMPT_RANGE } from './npcNearby';
import type { TalkTarget } from './worldControls';

/** One chat line as the conversation needs it (version-agnostic). */
export interface HeardLine { senderName: string; text: string }

export interface ConversationHost {
  say(text: string): void;
  /** Chat lines as they arrive; returns an unsubscribe. */
  listen?(listener: (line: HeardLine) => void): () => void;
  /** Steps to the NPC on the player's floor, or null once it is gone or on another floor. */
  distance(id: number): number | null;
  /** Is a shop window on screen? */
  shopOpen?(): boolean;
  /**
   * Whose shop window is on screen (the name the 7.6 Jamera 0x7A carries), or
   * null when none is or the server does not say (8.60). Lua NPCs hear within 5 tiles, so two shopkeepers can
   * both answer one "trade" and the server shows the last one.
   */
  shopOwner?(): string | null;
  /** The conversation ended without ○ (the NPC walked away). */
  ended?(reason: string): void;
}

export interface Conversation {
  readonly npc: TalkTarget;
  readonly el: HTMLElement;
  /** Once per frame: closes when the NPC walks away, steps aside for its shop. */
  update(): void;
  close(): void;
}

const CHOICES = [['Trade','trade'],['Yes','yes'],['No','no']] as const;
const MAX_LINES = 8;

/**
 * The controller conversation with one NPC (#694). Opening it says `hi`.
 * It shows what the NPC answers next to large choices and stays open
 * between phrases. ○ (Bye) says `bye` and closes; the NPC walking away
 * closes it. While the NPC's shop is open the panel hides, and it comes
 * back with Trade focused when the shop closes.
 */
export function openNpcConversation(npc: TalkTarget, host: ConversationHost): Conversation {
  const name = npc.name || 'NPC';
  /** The Type… field's label; the on-screen keyboard it opens is titled with it. */
  const fieldLabel = 'Say to ' + name;
  const panel = dialog('Talk to ' + name);
  panel.el.classList.add('npc-talk');
  const log = document.createElement('div');
  log.className = 'npc-talk-log';
  log.setAttribute('role','log');
  log.setAttribute('aria-live','polite');
  const content = document.createElement('div');
  panel.el.append(log, content);
  let closed = false;
  let hiddenForShop = false;
  let trade: HTMLButtonElement | null = null;
  let stopLegend: (() => void) | null = null;

  function line(who: string, text: string) {
    const row = document.createElement('p');
    const speaker = document.createElement('b');
    speaker.textContent = who + ': ';
    row.append(speaker, text);
    log.appendChild(row);
    while (log.childElementCount > MAX_LINES) log.firstElementChild?.remove();
    log.scrollTop = log.scrollHeight;
  }
  function say(text: string) {
    if (closed) return;
    host.say(text);
    line('You', text);
  }
  const unlisten = host.listen?.(heard => {
    if (heard.senderName === npc.name) line(name, heard.text);
  });
  function close() {
    if (closed) return;
    closed = true;
    unlisten?.();
    stopLegend?.();
    // The keyboard is its own body-level dialog: close it too (with its #717 cleanup), or it keeps blocking walking.
    for (const keyboard of document.querySelectorAll('.pad-keyboard')) {
      if (keyboard.getAttribute('aria-label') === fieldLabel) closeDialog(keyboard);
    }
    panel.close();
  }
  function choices() {
    content.textContent = '';
    const row = document.createElement('div');
    row.className = 'phrase-buttons';
    content.appendChild(row);
    for (const [label, text] of CHOICES) {
      const button = panel.button(label, () => say(text), row);
      if (text === 'trade') trade = button;
    }
    panel.button('Bye', () => { say('bye'); close(); }, row).dataset.padBack = '';
    panel.button('Type…', typing, row);
    const legend = document.createElement('p');
    legend.className = 'npc-talk-legend';
    content.appendChild(legend);
    stopLegend?.();
    stopLegend = liveText(legend, () => buttonName('cross') + ' Say · ' + buttonName('circle') + ' Bye');
    trade?.focus();
  }
  function typing() {
    content.textContent = '';
    const field = document.createElement('input');
    field.type = 'text';
    field.maxLength = 255;
    field.setAttribute('aria-label', fieldLabel);
    content.appendChild(field);
    const row = document.createElement('div');
    row.className = 'phrase-buttons';
    content.appendChild(row);
    panel.button('Say', () => {
      const text = field.value.trim();
      if (text) { say(text); field.value = ''; }
      choices();
    }, row);
    const back = panel.button('Back', choices, row);
    back.dataset.padBack = '';
    back.focus();
  }
  choices();
  say('hi');
  return {
    npc,
    el: panel.el,
    update() {
      if (closed) return;
      const distance = host.distance(npc.id);
      if (distance === null || distance > PROMPT_RANGE) {
        close();
        host.ended?.(name + ' is too far away to talk.');
        return;
      }
      const owner = host.shopOwner?.() ?? null;
      if (owner !== null && owner !== npc.name) {
        // Another NPC answered: its shop stays in front, under its own name, and
        // nothing here offers Trade with the wrong NPC again.
        close();
        host.ended?.(owner + ' answered: this is ' + owner + '\'s shop.');
        return;
      }
      const shop = host.shopOpen?.() ?? false;
      if (shop !== hiddenForShop) {
        hiddenForShop = shop;
        panel.el.hidden = shop;
        if (!shop && trade?.isConnected) trade.focus();
      }
    },
    close,
  };
}
