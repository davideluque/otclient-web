import { isBanker, npcAnswers, npcTextNodes, offersPassage } from '../chat/npcKeywords';
import { keepInView, showHints, watchFade, type PadInputDetail } from '../ui/gamePanel';
import { buttonName, onFamilyChange } from './buttonNames';
import { closeDialog, dialog } from './focus';
import { textEntry } from './textKeyboard';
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
  /** NPCs that opened no shop when asked, by name: kept from one conversation to the next. */
  withoutShop?: Set<string>;
  /** Has this NPC's shop been open? Then it trades, whatever it says or does not say. */
  hasOpenedShop?(name: string): boolean;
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
  /** Gives the panel the controller again, on the answer that was selected. */
  focus(): void;
  close(): void;
}

const MAX_LINES = 100;
/** An NPC that has not answered a phrase by then is not going to. */
const REPLY_MS = 3000;
/** New answers take the place of the old ones: a press already on its way must not pick one unseen. */
const SETTLE_MS = 250;

/**
 * The controller conversation with one NPC (#694, #743): a compact panel at
 * the bottom. Opening it says `hi`. The words the NPC marks become the
 * answers. Once it has replied the first one is selected, never "trade"
 * (#774). The right stick scrolls what was said, ○ says `bye` and closes, △
 * types; walking away closes it without a word. While the NPC's shop is open the panel hides,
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
  panel.el.dataset.padR3 = '';
  panel.el.tabIndex = -1; // Holds the focus while no answer is selected.
  const said = document.createElement('div');
  said.className = 'npc-talk-said';
  const log = document.createElement('div');
  log.className = 'npc-talk-log gp-list';
  log.dataset.padScroll = 'stick';
  log.setAttribute('role','log');
  log.setAttribute('aria-live','polite');
  const news = document.createElement('div');
  news.className = 'npc-talk-new';
  news.textContent = 'New message';
  news.hidden = true;
  said.append(log, news);
  const answers = document.createElement('div');
  answers.className = 'npc-talk-answers gp-list';
  const hints = document.createElement('p');
  hints.className = 'gp-hints';
  panel.el.append(said, answers, hints);
  panel.onClose(watchFade(log));
  panel.onClose(watchFade(answers));
  let closed = false;
  let hiddenForShop = false;
  const withoutShop = host.withoutShop ?? new Set<string>();
  const trades = () => !withoutShop.has(npc.name) || host.hasOpenedShop?.(npc.name) === true;
  /** When the player asked to trade, until the NPC answers: one without a shop may stay silent. */
  let askedTrade: number | null = null;
  let banks = false;
  /** The player's last phrase, and what the NPC has said since. */
  let phrase = '';
  let replied = false;
  let heardSince: string[] = [];
  let changedAt = -Infinity;
  let offered: string[] = [];
  /** The selected answer, and whether the player chose it. */
  let picked: string | null = null;
  let moved = false;
  let selecting = false;
  /** The newest line is in view, so the next one may move the log. */
  let following = true;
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
    if (following) toNewest();
    else if (row.className === 'npc') news.hidden = false;
    keepSize();
  }
  function toNewest() {
    log.scrollTop = log.scrollHeight;
  }
  /** The window grows with what it shows and stays that big, so nothing jumps back and forth (#774). */
  function keepSize() {
    if (panel.el.hidden) return;
    const sizes = [panel.el.offsetWidth, log.offsetHeight, answers.offsetHeight]; // All read before the first change.
    ['--talk-width', '--log-height', '--answers-height'].forEach((name, i) => panel.el.style.setProperty(name, sizes[i] + 'px'));
  }
  log.addEventListener('scroll', () => {
    if (panel.el.hidden) return;
    following = log.scrollTop + log.clientHeight >= log.scrollHeight - 2;
    if (following) news.hidden = true;
  }, { passive: true });
  news.addEventListener('mousedown', event => event.preventDefault()); // The selected answer keeps the focus.
  news.addEventListener('click', toNewest);
  function say(text: string) {
    if (closed) return;
    host.say(text);
    phrase = text;
    if (asksTrade()) askedTrade = performance.now();
    heardSince = [];
    replied = moved = false;
    picked = null;
    const row = line('You', text, true);
    waiting.push({ row, at: performance.now() });
    show(row);
    select();
  }
  function hear(text: string) {
    // NPCs take a second to answer. Two quick phrases are both out by then, so
    // the answer goes under the phrase it belongs to, not under the last one.
    const now = performance.now();
    waiting = waiting.filter(own => now - own.at < REPLY_MS);
    banks ||= isBanker(text);
    if (phrase === 'hi' && offersPassage(text)) withoutShop.add(npc.name);
    const row = line(name, text, false);
    const forLast = waiting.length <= 1;
    show(row, waiting.length > 1 ? waiting[0].row : undefined);
    waiting.shift();
    // It answered "trade" with words only.
    if (asksTrade() && !waiting.length && !host.shopOpen?.()) noShop();
    // The late answer to an earlier phrase: the player has moved on from its words.
    if (!forLast) return;
    heardSince.push(text);
    replied = true;
    offer();
  }
  const asksTrade = () => phrase.toLowerCase() === 'trade';
  function noShop() {
    askedTrade = null;
    withoutShop.add(npc.name);
  }
  const unlisten = host.listen?.(heard => { if (heard.senderName === npc.name) hear(heard.text); });

  function offer() {
    let words = npcAnswers(heardSince, phrase, trades(), banks);
    // No new words to answer with: the last ones still work, but for a trade it refused.
    if (!words.length || !heardSince.length && offered.length) words = offered.filter(word => trades() || word.toLowerCase() !== 'trade');
    if (words.join('\n') !== offered.join('\n')) {
      offered = words;
      answers.replaceChildren();
      for (const word of words) panel.button(word, () => say(word.toLowerCase()), answers);
      answers.scrollTop = 0;
    }
    if (!moved || !picked || !words.includes(picked)) {
      const first = replied ? words.find(word => word.toLowerCase() !== 'trade') ?? null : null;
      if (first !== picked) changedAt = performance.now();
      picked = first;
      moved = false;
    }
    select();
    keepSize();
  }
  answers.addEventListener('focusin', event => {
    if (selecting) return;
    picked = (event.target as HTMLElement).textContent;
    moved = true;
  });
  /** Focuses the selected answer, or the panel itself while there is none. */
  function select() {
    const focused = document.activeElement;
    if (focused && focused !== document.body && !panel.el.contains(focused)) return; // Typing.
    const button = picked === null ? undefined : answers.querySelectorAll('button')[offered.indexOf(picked)];
    selecting = true;
    (button ?? panel.el).focus({ preventScroll: true });
    selecting = false;
    if (button) keepInView(answers, button);
  }
  function bye() {
    close(); // First, so the chat shows both goodbyes: this window no longer does.
    host.say('bye');
  }
  function type() {
    const field = document.createElement('input');
    field.type = 'text';
    field.maxLength = 255;
    field.setAttribute('aria-label', fieldLabel);
    field.dataset.padWords = '';
    field.addEventListener('change', () => {
      const text = field.value.trim();
      if (text) say(text);
    });
    textEntry(field, () => { if (!closed) select(); });
  }
  function drawHints() {
    showHints(hints, buttonName, [[['cross'], 'Say'], [['triangle'], 'Type'], [['circle'], 'Bye']]);
  }
  panel.el.addEventListener('pad-input', event => {
    const { input } = (event as CustomEvent<PadInputDetail>).detail;
    if (input === 'back') bye();
    else if (input === 'triangle') type();
    else if (input !== 'activate' || answers.contains(document.activeElement) && performance.now() - changedAt >= SETTLE_MS) return;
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
  panel.el.focus({ preventScroll: true }); // Whatever had it.
  say('hi');
  offer();
  return {
    npc,
    el: panel.el,
    focus: select,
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
        if (shop) {
          askedTrade = null;
          withoutShop.delete(npc.name);
          waiting = []; // The shop is the answer, also without a word.
        }
        else {
          if (following) toNewest();
          offer();
        }
      }
      if (askedTrade !== null && performance.now() - askedTrade >= REPLY_MS) { noShop(); offer(); }
    },
    close,
  };
}
