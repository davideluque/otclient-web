/**
 * NPCs mark the words they react to with curly brackets: "Say {trade} to see
 * my offers". This splits their lines so views can highlight those words, and
 * works out what a player can answer.
 */
export interface NpcTextPart { text: string; keyword: boolean }

export function splitNpcText(text: string): NpcTextPart[] {
  return text.split(/(\{[^{}]+\})/).filter(Boolean).map(part => part.startsWith('{') && part.endsWith('}') && part.length > 2
    ? { text: part.slice(1, -1).trim(), keyword: true } : { text: part, keyword: false });
}

export function plainNpcText(text: string): string {
  return splitNpcText(text).map(part => part.text).join('');
}

/** An NPC line as elements, its keywords in `<b class="npc-word">`. textContent only: the text is untrusted. */
export function npcTextNodes(text: string): (string | HTMLElement)[] {
  return splitNpcText(text).map(part => {
    if (!part.keyword) return part.text;
    const word = document.createElement('b');
    word.className = 'npc-word';
    word.textContent = part.text;
    return word;
  });
}

const OPEN_QUESTION = /^(and |but |so |well,? |ok,? )*(what|which|where|when|who|whom|whose|why|how)\b/i;
/** "Where do you want to go? To Carlin, Venore or Edron?" */
const PLACES = /^to\b.*\bor\b/i;
/** Does the line ask something "yes" or "no" answers? "Where do you want to go?" does not. */
export function asksYesOrNo(text: string): boolean {
  return (plainNpcText(text).match(/[^.!?]*\?/g) ?? []).some(question => !OPEN_QUESTION.test(question.trim()) && !PLACES.test(question.trim()));
}

/** Is this how a banker greets? Many others mention a bank, for example to tell the way to it. */
export const isBanker = (text: string): boolean => /\bbank business\b|\bwelcome to the .*\bbank\b/i.test(plainNpcText(text));
/** Is this how a captain or another traveller for hire greets? They have no goods. */
export const offersPassage = (text: string): boolean =>
  /\b(sail|passage|on board|ferry|ferries|steamboat|voyage|fly|carpet|travel|destination)\b/i.test(plainNpcText(text));
const ASKS_AMOUNT = /how much (gold|money)/i;

/**
 * What to offer after the NPC's `lines`, best answer first.
 * `said` is the player's own last phrase: an NPC repeating it back ("Do you
 * want to travel to {ice} for {150} gold?") is asking for a yes, not for the
 * same word again; amounts are no answers either. `trades` is false once this
 * NPC turned out to open no shop. `banks`: it is a banker, who often names no word at all.
 */
export function npcAnswers(lines: readonly string[], said: string, trades: boolean, banks = false): string[] {
  const words = new Map<string, string>();
  for (const line of lines) {
    for (const { text, keyword } of splitNpcText(line)) {
      const key = text.toLowerCase();
      if (keyword && key && !/^[\d.,\s]+$/.test(text) && key !== said.trim().toLowerCase() && !words.has(key)) words.set(key, text);
    }
  }
  // "Welcome to the Tibian bank, Bob What can I do for you?" is no yes-or-no question.
  const asks = lines.some(line => asksYesOrNo(line) && !(banks && isBanker(line)));
  const bank = !banks || asks ? [] : lines.some(line => ASKS_AMOUNT.test(plainNpcText(line)))
    ? ['100', '1000', '10000'] : ['balance', 'deposit all', 'withdraw'];
  const extra = [...asks ? ['yes', 'no'] : [], ...bank, ...trades && !banks ? ['trade'] : []];
  for (const word of extra) if (!words.has(word)) words.set(word, word);
  // ○ is Bye already.
  words.delete('bye');
  return [...words.values()];
}
