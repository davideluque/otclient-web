import { npcAnswers, npcTextNodes } from '../chat/npcKeywords';
import { showHints, type PadInputDetail } from '../ui/gamePanel';
import { buttonName, onFamilyChange } from './buttonNames';
import { closeDialog, dialog, textEntry } from './focus';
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
   * null when none is or the server does not say (8.60). Lua NPCs hear within
   * 5 tiles, so two shopkeepers can both answer one "trade" and the
   * server shows the last one.
   */
  shopOwner?(): string | null;
  /** The conversation ended without ○ (the NPC walked away). */
  ended?(reason: string): void;
  /** Runs once when the conversation is over, however it ended. */
  closed?(): void;
}

export interface Conversation {
  readonly npc: TalkTarget;
  readonly el: HTMLElement;
  /** Once per frame: closes when the NPC walks away, steps aside for its shop. */
  update(): void;
  /** Puts the selection back on the first answer. */
  focus(): void;
  close(): void;
}

const MAX_LINES = 4;
/** An NPC that has not answered a phrase by then is not going to. */
const REPLY_MS = 3000;
/** New answers take the place of the old ones: a press already on its way must not pick one unseen. */
const SETTLE_MS = 250;

/**
 * The controller conversation with one NPC (#694, #743): a compact panel at
 * the bottom. Opening it says `hi`. The words the NPC marks become the
 * answers, the likeliest one selected. ○ says `bye` and closes, △ types; the
 * NPC walking away closes it. While the NPC's shop is open the panel hides,
 * and it comes back when the shop closes.
 */
export function openNpcConversation(npc: TalkTarget, host: ConversationHost): Conversation {
  const name = npc.name || 'NPC';
  /** The on-screen keyboard is titled with this. */
  const fieldLabel = 'Say to ' + name;
  const panel = dialog('Talk to ' + name, null); // It writes its own hints.
  // Looks and buttons are those of the game's panels, not of a pad dialog.
  panel.el.querySelector('h2')?.remove();
  panel.el.classList.add('gp-panel', 'npc-talk');
  delete panel.el.dataset.padDialog;
  panel.el.dataset.padInput = '';
  const log = document.createElement('div');
  log.className = 'npc-talk-log';
  log.setAttribute('role','log');
  log.setAttribute('aria-live','polite');
  const answers = document.createElement('div');
  answers.className = 'npc-talk-answers';
  const hints = document.createElement('p');
  hints.className = 'gp-hints';
  panel.el.append(log, answers, hints);
  let closed = false;
  let hiddenForShop = false;
  let trades = true;
  /** The player's last phrase, and what the NPC has said since. */
  let said = '';
  let heardSince: string[] = [];
  let changedAt = -Infinity;
  let offered: string[] = [];
  /** The player's lines the NPC has not answered yet, oldest first. */
  let waiting: { row: HTMLElement; at: number }[] = [];

  function line(who: string, text: string, own: boolean): HTMLElement {
    const row = document.createElement('p');
    row.className = own ? 'own' : 'npc';
    const speaker = document.createElement('b');
    speaker.textContent = who + ': ';
    row.append(speaker, ...own ? [text] : npcTextNodes(text));
    return row;
  }
  function show(row: HTMLElement, after?: HTMLElement) {
    if (after?.parentElement === log) after.after(row); else log.appendChild(row);
    while (log.childElementCount > MAX_LINES) log.firstElementChild?.remove();
    log.scrollTop = log.scrollHeight;
  }
  function say(text: string) {
    if (closed) return;
    host.say(text);
    said = text;
    heardSince = [];
    const row = line('You', text, true);
    waiting.push({ row, at: performance.now() });
    show(row);
  }
  function hear(text: string) {
    // NPCs take a second to answer. Two quick phrases are both out by then, so
    // the answer goes under the phrase it belongs to, not under the last one.
    const now = performance.now();
    waiting = waiting.filter(own => now - own.at < REPLY_MS);
    const row = line(name, text, false);
    const forLast = waiting.length <= 1;
    show(row, waiting.length > 1 ? waiting[0].row : undefined);
    waiting.shift();
    // It answered "trade" with words only.
    if (said === 'trade' && !waiting.length && !host.shopOpen?.()) trades = false;
    // The late answer to an earlier phrase: the player has moved on from its words.
    if (!forLast) return;
    heardSince.push(text);
    offer();
  }
  const unlisten = host.listen?.(heard => { if (heard.senderName === npc.name) hear(heard.text); });

  function offer() {
    let words = npcAnswers(heardSince, said, trades);
    // No new words to answer with: the last ones still work, but for a trade it refused.
    if (!words.length) words = offered.filter(word => trades || word.toLowerCase() !== 'trade');
    const labels = words.map(word => word.charAt(0).toUpperCase() + word.slice(1));
    if (words.join('\n') === offered.join('\n')) return;
    const typing = document.activeElement !== null && document.activeElement !== document.body
      && !panel.el.contains(document.activeElement);
    answers.replaceChildren();
    words.forEach((word, i) => {
      const button = panel.button(labels[i], () => say(word.toLowerCase()), answers);
      button.className = 'gp-button';
    });
    if (offered.length) changedAt = performance.now();
    offered = words;
    if (!typing) focus();
  }
  function focus() {
    answers.querySelector('button')?.focus({ preventScroll: true });
  }
  function bye() {
    say('bye');
    close();
  }
  function type() {
    const field = document.createElement('input');
    field.type = 'text';
    field.maxLength = 255;
    field.setAttribute('aria-label', fieldLabel);
    field.addEventListener('change', () => {
      const text = field.value.trim();
      if (text) say(text);
    });
    const chosen = document.activeElement;
    textEntry(panel.el, field, () => {
      if (closed) return;
      if (chosen instanceof HTMLElement && answers.contains(chosen)) chosen.focus({ preventScroll: true });
      else focus();
    });
  }
  function drawHints() {
    showHints(hints, buttonName, [[['cross'], 'Say'], [['triangle'], 'Type'], [['circle'], 'Bye']]);
  }
  panel.el.addEventListener('pad-input', event => {
    const { input } = (event as CustomEvent<PadInputDetail>).detail;
    if (input === 'back') bye();
    else if (input === 'triangle') type();
    else if (input !== 'activate' || performance.now() - changedAt >= SETTLE_MS) return;
    event.preventDefault();
  });
  const stopNames = onFamilyChange(drawHints);
  drawHints();

  function close() {
    if (closed) return;
    closed = true;
    unlisten?.();
    stopNames();
    // The keyboard is its own body-level dialog: close it too (with its #717 cleanup), or it keeps blocking walking.
    for (const keyboard of document.querySelectorAll('.pad-keyboard')) {
      if (keyboard.getAttribute('aria-label') === fieldLabel) closeDialog(keyboard);
    }
    panel.close();
    host.closed?.();
  }
  say('hi');
  offer();
  return {
    npc,
    el: panel.el,
    focus,
    update() {
      if (closed) return;
      const distance = host.distance(npc.id);
      if (distance === null || distance > PROMPT_RANGE) {
        close();
        // Gone from this floor is usually the NPC's own doing: the captain set sail.
        if (distance !== null) host.ended?.(name + ' is too far away to talk.');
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
        if (shop) trades = true;
        else { offer(); focus(); }
      }
    },
    close,
  };
}
