// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNpcSettle, inCombat, nearestNpc, type NearbyNpc } from '../lib/gamepad/npcNearby';
import { onlyNpcInEarshot } from '../lib/npcEarshot';
import { openNpcConversation, type HeardLine } from '../lib/gamepad/npcConversation';

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.classList.remove('pad-active', 'pad-input');
});

const self = {x:100, y:100, z:7};
const isNpc = (id: number) => id >= 70 && id < 80;
const spot = (id: number, x: number, y: number, z = 7, name = 'N' + id) => ({id, name, x, y, z});

describe('onlyNpcInEarshot', () => {
  it('names the NPC only when no other one can have answered', () => {
    const near = spot(70, 104, 100), far = spot(71, 106, 100);
    expect(onlyNpcInEarshot(self, [near, far], isNpc)).toBe(near.name);
    expect(onlyNpcInEarshot(self, [near, spot(71, 95, 100)], isNpc)).toBeNull();
    expect(onlyNpcInEarshot(self, [far], isNpc)).toBeNull();
  });
});

describe('nearestNpc', () => {
  it('hears at two tiles, prompts to move closer at three and ignores four', () => {
    expect(nearestNpc(self, null, [spot(70, 102, 98)], isNpc)).toMatchObject({id:70, distance:2, canHear:true});
    expect(nearestNpc(self, null, [spot(70, 97, 100)], isNpc)).toMatchObject({distance:3, canHear:false});
    expect(nearestNpc(self, null, [spot(70, 104, 100)], isNpc)).toBeNull();
    // A server whose NPCs hear farther.
    expect(nearestNpc(self, null, [spot(70, 104, 100)], isNpc, 4)).toMatchObject({distance:4, canHear:true});
    expect(nearestNpc(self, null, [spot(70, 105, 100)], isNpc, 4)).toBeNull();
  });

  it('ignores players, monsters, nameless creatures and other floors', () => {
    expect(nearestNpc(self, null, [spot(5, 101, 100), spot(42, 101, 100), spot(71, 101, 100, 6), {...spot(72, 101, 100), name:''}], isNpc))
      .toBeNull();
  });

  it('prefers the faced NPC, then the nearest, then the straighter line, then the lower id', () => {
    const two = [spot(71, 101, 100), spot(70, 99, 100)];
    expect(nearestNpc(self, {x:101, y:100, z:7}, two, isNpc)?.id).toBe(71);
    expect(nearestNpc(self, null, [spot(71, 102, 100), spot(70, 101, 101)], isNpc)?.id).toBe(70);
    expect(nearestNpc(self, null, [spot(71, 102, 102), spot(70, 102, 100)], isNpc)?.id).toBe(70);
    expect(nearestNpc(self, null, [spot(73, 101, 100), spot(72, 99, 100)], isNpc)?.id).toBe(72);
  });
});

describe('inCombat', () => {
  const isMonster = (id: number) => id === 42;
  it('is a fight with a target, a monster within three tiles or damage in the last five seconds', () => {
    expect(inCombat(self, [], isMonster, 42, -Infinity, 0)).toBe(true);
    expect(inCombat(self, [spot(42, 103, 100)], isMonster, 0, -Infinity, 0)).toBe(true);
    expect(inCombat(self, [spot(42, 104, 100)], isMonster, 0, -Infinity, 0)).toBe(false);
    expect(inCombat(self, [], isMonster, 0, 1000, 5999)).toBe(true);
    expect(inCombat(self, [], isMonster, 0, 1000, 6000)).toBe(false);
  });
});

describe('createNpcSettle', () => {
  const npc = (canHear = true): NearbyNpc => ({id:70, name:'Sam', position:{x:101, y:100, z:7}, distance:canHear ? 1 : 3, canHear});
  it('waits before showing, before hiding and before changing tier', () => {
    const settle = createNpcSettle(400);
    expect(settle.update(npc(), 0)).toBeNull();
    expect(settle.update(npc(), 399)).toBeNull();
    expect(settle.update(npc(), 400)?.canHear).toBe(true);
    expect(settle.update(null, 500)?.id).toBe(70);
    expect(settle.update(npc(), 600)?.id).toBe(70); // came back: the wait restarts
    expect(settle.update(null, 700)?.id).toBe(70);
    expect(settle.update(null, 1100)).toBeNull();
    settle.reset();
    settle.update(npc(), 0);
    settle.update(npc(), 400);
    expect(settle.update(npc(false), 500)?.canHear).toBe(true);
    expect(settle.update(npc(false), 900)?.canHear).toBe(false);
  });
});

describe('the NPC conversation panel', () => {
  function open(distance: { value: number | null } = {value:1}, shop: {owner: string | null; unnamed?: boolean} = {owner:null}, withoutShop = new Set<string>(), opened = new Set<string>()) {
    const said: string[] = [];
    let heard: ((line: HeardLine) => void) | null = null;
    const ended = vi.fn();
    const unlisten = vi.fn();
    const closed = vi.fn();
    const talk = openNpcConversation({id:70, name:'Sam'}, {
      say: text => said.push(text),
      listen: listener => { heard = listener; return unlisten; },
      distance: () => distance.value,
      shopOpen: () => shop.owner !== null || shop.unnamed === true, shopOwner: () => shop.owner,
      ended, closed: () => { said.push('(closed)'); closed(); }, withoutShop, hasOpenedShop: name => opened.has(name),
    });
    const button = (label: string) => [...talk.el.querySelectorAll('button')].find(b => b.textContent === label);
    const hear = (line: HeardLine) => heard?.(line);
    const labels = () => [...talk.el.querySelectorAll('.npc-talk-answers button')].map(b => b.textContent);
    const log = () => [...talk.el.querySelectorAll('.npc-talk-log p')].map(p => p.textContent);
    const selected = () => document.activeElement?.closest('.npc-talk-answers button')?.textContent;
    const press = (input: string) => talk.el.dispatchEvent(new CustomEvent('pad-input', {cancelable:true, detail:{input, repeat:false}}));
    return {talk, said, ended, unlisten, closed, button, hear, labels, log, press, selected};
  }

  it('says the selected answer and says goodbye when the hints are clicked with a pointer', () => {
    const t = open();
    const hint = (label: string) => [...t.talk.el.querySelectorAll<HTMLElement>('.gp-hints span')].find(s => s.textContent === label)!;
    t.button('trade')!.focus();
    hint('Say').click();
    hint('Bye').click();
    expect(t.said).toEqual(['hi', 'trade', '(closed)', 'bye']); // The chat shows the goodbye, so it comes after the window.
    expect(t.closed).toHaveBeenCalled();
  });

  it('says hi, shows only what this NPC answers and offers its words first', () => {
    const t = open();
    expect(t.said).toEqual(['hi']);
    expect(t.talk.el.getAttribute('aria-label')).toBe('Talk to Sam');
    expect(t.labels()).toEqual(['trade']); // before it answered, all there is to try
    t.hear({senderName:'Sam', text:'Hello! I sell {food}. Say {trade} to see my offers!'});
    t.hear({senderName:'Other player', text:'say {free gold}'});
    expect(t.log()).toEqual(['You: hi', 'Sam: Hello! I sell food. Say trade to see my offers!']);
    expect([...t.talk.el.querySelectorAll('.npc-word')].map(w => w.textContent)).toEqual(['food', 'trade']);
    expect(t.labels()).toEqual(['food', 'trade']);
    expect(document.activeElement?.textContent).toBe('food');
  });

  it('travels with one press per answer: destination, city, yes', () => {
    const t = open();
    t.hear({senderName:'Sam', text:'Hello, I can {travel} you to wherever you want, just tell me your {destination}'});
    t.button('destination')?.click();
    t.hear({senderName:'Sam', text:'Here are the destinations: {classiccity}, {ice}, {sandstone}, {timberport}'});
    expect(t.labels()).toEqual(['classiccity', 'ice', 'sandstone', 'timberport']);
    t.button('ice')?.click();
    t.hear({senderName:'Sam', text:'Do you want to travel to {ice} for {150} gold?'});
    expect(t.labels()).toEqual(['yes', 'no']);
    expect(document.activeElement?.textContent).toBe('yes');
    (document.activeElement as HTMLElement).click();
    expect(t.said).toEqual(['hi', 'destination', 'ice', 'yes']);
  });

  it('puts each answer under the phrase it belongs to when two were quick', () => {
    const t = open();
    t.button('trade')?.click();
    t.hear({senderName:'Sam', text:'Hello!'});
    t.hear({senderName:'Sam', text:'Here is what I offer!'});
    expect(t.log()).toEqual(['You: hi', 'Sam: Hello!', 'You: trade', 'Sam: Here is what I offer!']);
  });

  it('drops Trade once this NPC answered it without a shop', () => {
    const t = open();
    t.hear({senderName:'Sam', text:'I know about the {sewers}.'});
    expect(t.labels()).toEqual(['sewers', 'trade']);
    t.button('trade')?.click();
    t.hear({senderName:'Sam', text:'Sorry, I only talk about {rats}.'});
    expect(t.labels()).toEqual(['rats']);
    expect(t.talk.el.hidden).toBe(false);
  });

  it('also drops it when the refusal has no words of its own', () => {
    const t = open();
    t.hear({senderName:'Sam', text:'Ask me about the {sewers}.'});
    t.button('trade')?.click();
    t.hear({senderName:'Sam', text:'Sorry, I do not sell anything.'});
    expect(t.labels()).toEqual(['sewers']);
  });

  it.each(['Welcome on board, Bob. Where can I {sail} you today?', 'Greetings, traveller Bob. Where do you want me to {fly} you?',
    'If you need a {passage}, let me know.'])('offers no trade to someone who takes you places: %s', text => {
    const t = open();
    t.hear({senderName:'Sam', text});
    expect(t.labels()).not.toContain('trade');
  });

  it('drops it when the NPC says nothing to it, and remembers that the next time', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000), known = new Set<string>();
    const t = open(undefined, undefined, known);
    t.hear({senderName:'Sam', text:'Greetings, Bob.'});
    t.button('trade')!.click();
    clock.mockReturnValue(3900);
    t.talk.update();
    expect(t.labels()).toEqual(['trade']);
    clock.mockReturnValue(4000);
    t.talk.update();
    expect(t.labels()).toEqual([]);
    t.press('back');
    expect(open(undefined, undefined, known).labels()).toEqual([]);
    clock.mockRestore();
  });

  it('keeps it once this NPC has opened a shop, whatever it says or does not say', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000), known = new Set<string>(), opened = new Set<string>();
    const shop: {owner: string | null} = {owner:null};
    const t = open(undefined, shop, known, opened);
    t.button('trade')!.click();
    shop.owner = 'Sam'; opened.add('Sam'); t.talk.update();
    shop.owner = null; t.talk.update();
    t.hear({senderName:'Sam', text:'Thank you, come back whenever you need something else.'});
    clock.mockReturnValue(9000); t.talk.update();
    expect(t.labels()).toEqual(['trade']);
    t.press('back');
    const again = open(undefined, shop, known, opened);
    again.hear({senderName:'Sam', text:'Looking for a passage or some fish, Bob?'});
    expect(again.labels()).toContain('trade');
    clock.mockRestore();
  });

  it('learns it from a shop that opened and closed between two frames', () => {
    const opened = new Set<string>(), t = open(undefined, undefined, undefined, opened);
    t.hear({senderName:'Sam', text:'Hello!'});
    t.button('trade')!.click();
    opened.add('Sam');
    t.hear({senderName:'Sam', text:'Just browse through my wares.'});
    expect(t.labels()).toEqual(['trade']);
  });

  it('waits for an answer to trade also when the greeting comes late, or another question follows', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const t = open();
    t.button('trade')!.click();
    t.hear({senderName:'Sam', text:'Hello! Ask me about {rats}.'});
    clock.mockReturnValue(4100); t.talk.update();
    expect(t.labels()).toEqual([]);
    clock.mockRestore();
  });

  it('puts the answer to the next question under that question after a shop opened without a word', () => {
    const shop: {owner: string | null} = {owner:null}, t = open(undefined, shop, undefined, new Set(['Sam']));
    t.hear({senderName:'Sam', text:'Hello! Ask me about {bags}.'});
    t.button('trade')!.click();
    shop.owner = 'Sam'; t.talk.update(); shop.owner = null; t.talk.update();
    t.button('bags')!.click();
    t.hear({senderName:'Sam', text:'They carry {bread}.'});
    expect(t.log().slice(-2)).toEqual(['You: bags', 'Sam: They carry bread.']);
    expect(t.labels()).toEqual(['bread', 'trade']);
  });

  it('a late greeting does not put its words over the answer to the next phrase', () => {
    const t = open();
    t.button('trade')?.click();
    t.hear({senderName:'Sam', text:'Hello! Ask me about {rats}.'});
    expect(t.labels()).toEqual(['trade']);
    t.hear({senderName:'Sam', text:'I only trade {cheese}.'});
    expect(t.labels()).toEqual(['cheese']);
  });

  it('○ is Bye: it says bye and closes, without a button of its own', () => {
    const t = open();
    expect(t.button('Bye')).toBeUndefined();
    t.press('back');
    expect(t.said.at(-1)).toBe('bye');
    expect(t.talk.el.isConnected).toBe(false);
    expect(t.unlisten).toHaveBeenCalled();
    expect(t.closed).toHaveBeenCalledTimes(1);
  });

  it('△ types free text on the on-screen keyboard', () => {
    const t = open();
    t.press('triangle');
    const keyboard = document.querySelector<HTMLElement>('.pad-keyboard');
    const key = (label: string) => [...keyboard?.querySelectorAll('button') ?? []].find(b => (b.getAttribute('aria-label') ?? b.textContent) === label)?.click();
    key('o'); key('i'); key('Done');
    expect(t.said).toEqual(['hi', 'oi']);
    expect(t.selected()).toBeUndefined(); // the NPC has not answered yet
    expect(t.talk.el.isConnected).toBe(true);
  });

  it('knows a trade typed in capital letters', () => {
    const t = open();
    t.hear({senderName:'Sam', text:'Ask me about {rats}.'});
    t.press('triangle');
    const keyboard = document.querySelector<HTMLElement>('.pad-keyboard')!;
    const key = (label: string) => [...keyboard.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === label)!.click();
    key('Shift'); for (const letter of 'TRADE') key(letter);
    key('Done');
    expect(t.said).toEqual(['hi', 'TRADE']);
    t.hear({senderName:'Sam', text:'I know nothing of that.'});
    expect(t.labels()).toEqual(['rats']);
  });

  it('a press right after new answers appear picks nothing unseen', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const t = open();
    clock.mockReturnValue(5000);
    t.hear({senderName:'Sam', text:'Want {food} or {drinks}?'});
    clock.mockReturnValue(5100);
    expect(t.press('activate')).toBe(false); // taken, and nothing said
    clock.mockReturnValue(5400);
    expect(t.press('activate')).toBe(true); // left to the selected button
    clock.mockRestore();
  });

  it('shows the words as the NPC writes them and still says them in small letters', () => {
    const t = open();
    t.hear({senderName:'Sam', text:'I know {Thais} and the {old temple}.'});
    expect(t.labels()).toEqual(['Thais', 'old temple', 'trade']);
    t.button('Thais')!.click();
    expect(t.said).toEqual(['hi', 'thais']);
  });

  it('takes the focus from a button behind it', () => {
    const menu = document.body.appendChild(document.createElement('button'));
    menu.focus();
    const t = open();
    t.hear({senderName:'Sam', text:'I sell {food}.'});
    expect(t.selected()).toBe('food');
  });

  it('selects nothing until the NPC replies, and a press then says nothing', () => {
    const t = open();
    expect(t.selected()).toBeUndefined();
    expect(t.talk.el.contains(document.activeElement)).toBe(true); // keys stay out of the game
    expect(t.press('activate')).toBe(false);
    t.hear({senderName:'Sam', text:'Hello! Say {trade} or ask about {food}.'});
    expect(t.selected()).toBe('food');
    t.button('food')!.click();
    expect(t.selected()).toBeUndefined();
    t.hear({senderName:'Sam', text:'I sell {meat} and {fish}.'});
    expect(t.selected()).toBe('meat');
  });

  it('never selects trade by itself', () => {
    const t = open();
    t.hear({senderName:'Sam', text:'Say {trade} to see my offers!'});
    expect(t.labels()).toEqual(['trade']);
    expect(t.selected()).toBeUndefined();
  });

  it('keeps a selection the player moved while more words arrive', () => {
    const t = open();
    t.hear({senderName:'Sam', text:'I sell {food}.'});
    t.button('trade')!.focus(); // the player's arrows
    t.hear({senderName:'Sam', text:'And {drinks}.'});
    expect(t.labels()).toEqual(['food', 'drinks', 'trade']);
    expect(t.selected()).toBe('trade');
  });

  it('keeps an answer the player picked before the first reply', () => {
    const t = open();
    t.button('trade')!.focus();
    t.hear({senderName:'Sam', text:'I sell {food}.'});
    expect(t.selected()).toBe('trade');
  });

  describe('older messages', () => {
    /** happy-dom has no layout: ten pixels a line, thirty in view. */
    function scrollable(el: HTMLElement) {
      const log = el.querySelector<HTMLElement>('.npc-talk-log')!;
      Object.defineProperty(log, 'clientHeight', {value:30});
      Object.defineProperty(log, 'scrollHeight', {get: () => log.childElementCount * 10});
      const to = (top: number) => { log.scrollTop = top; log.dispatchEvent(new Event('scroll')); };
      return {log, to, hint: el.querySelector<HTMLElement>('.gp-new')!};
    }

    it('keeps them, and follows new ones only from the bottom', () => {
      const t = open();
      const {log, to, hint} = scrollable(t.talk.el);
      for (let i = 0; i < 9; i++) t.hear({senderName:'Sam', text:'Line ' + i});
      expect(t.log()).toHaveLength(10);
      expect(log.scrollTop + log.clientHeight).toBeGreaterThanOrEqual(100);
      expect(hint.hidden).toBe(true);
      to(20);
      t.hear({senderName:'Sam', text:'News'});
      expect(log.scrollTop).toBe(20);
      expect(hint.hidden).toBe(false);
      expect(hint.textContent).toBe('New message');
      to(40);
      expect(hint.hidden).toBe(false);
      to(80);
      expect(hint.hidden).toBe(true);
      t.hear({senderName:'Sam', text:'More'});
      expect(log.scrollTop).toBeGreaterThan(80);
    });

    it('moves with the right stick, not with the arrows', async () => {
      const { focusAction } = await import('../lib/gamepad/focus');
      const t = open();
      const {log, to} = scrollable(t.talk.el);
      for (let i = 0; i < 9; i++) t.hear({senderName:'Sam', text:'Line ' + i});
      to(50);
      expect(log.matches('[data-pad-scroll]')).toBe(true); // what the right stick moves
      focusAction(t.talk.el, 0);
      expect(log.scrollTop).toBe(50);
    });
  });

  it('closes when the NPC walks away or disappears, without saying bye', () => {
    const distance = {value:3 as number | null};
    const t = open(distance);
    t.talk.update();
    expect(t.talk.el.isConnected).toBe(true);
    distance.value = 4;
    t.talk.update();
    expect(t.talk.el.isConnected).toBe(false);
    expect(t.ended).toHaveBeenCalledWith('Sam is too far away to talk.');
    expect(t.said).toEqual(['hi', '(closed)']);
    const gone = open({value:null});
    gone.talk.update();
    expect(gone.talk.el.isConnected).toBe(false);
  });

  it('steps aside for a shop the server gives no name for (8.60)', () => {
    const shop = {owner: null as string | null, unnamed: true};
    const t = open({value:1}, shop);
    t.talk.update();
    expect(t.talk.el.hidden).toBe(true);
    shop.unnamed = false;
    t.talk.update();
    expect(t.talk.el.hidden).toBe(false);
  });

  it('steps aside for the shop and comes back without selecting trade', () => {
    const shop: {owner: string | null} = {owner:null};
    const t = open({value:1}, shop);
    shop.owner = 'Sam';
    t.talk.update();
    expect(t.talk.el.hidden).toBe(true);
    shop.owner = null;
    t.talk.update();
    expect(t.talk.el.hidden).toBe(false);
    expect(t.selected()).toBeUndefined();
  });
});

describe('a shop opened by another NPC (#720 review)', () => {
  it('ends this conversation quietly and leaves the other NPC\'s shop in front', () => {
    const said: string[] = [];
    const ended = vi.fn();
    const shop: {owner: string | null} = {owner:null};
    const talk = openNpcConversation({id:70, name:'Sam'}, {
      say: text => said.push(text), distance: () => 1, shopOpen: () => shop.owner !== null, shopOwner: () => shop.owner, ended,
    });
    shop.owner = 'Nezil'; // both shopkeepers heard "trade"; the server shows the last one
    talk.update();
    expect(talk.el.isConnected).toBe(false);
    expect(said).toEqual(['hi']);
    expect(ended).toHaveBeenCalledWith('Nezil answered: this is Nezil\'s shop.');
  });

  it('goes on with a talk that is open, without a greeting nobody answers', () => {
    const said: string[] = [];
    const talk = openNpcConversation({id:70, name:'Sam'}, {say: text => said.push(text), distance: () => 1, goOn: 'Do you want to {deposit} it?'});
    expect(said).toEqual([]);
    expect(talk.el.querySelector('.npc-talk-log')!.textContent).toContain('Do you want to deposit it?');
    expect([...talk.el.querySelectorAll('.npc-talk-answers button')].map(b => b.textContent)).toContain('deposit');
    talk.close();
  });

  it('also ends when another NPC\'s shop replaces this NPC\'s, and never refocuses Trade', () => {
    const shop: {owner: string | null} = {owner:null};
    const talk = openNpcConversation({id:70, name:'Sam'}, {say: () => {}, distance: () => 1, shopOpen: () => shop.owner !== null, shopOwner: () => shop.owner});
    shop.owner = 'Sam';
    talk.update();
    expect(talk.el.hidden).toBe(true);
    shop.owner = 'Nezil';
    talk.update();
    expect(talk.el.isConnected).toBe(false);
    shop.owner = null;
    talk.update();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('closing the conversation from outside (#720 review)', () => {
  it('also closes the on-screen keyboard opened with △, through its cleanup', async () => {
    const { dialog } = await import('../lib/gamepad/focus');
    const talk = openNpcConversation({id:70, name:'Sam'}, {say: () => {}, distance: () => 1});
    const label = 'Say to Sam';
    const keyboard = dialog(label);
    keyboard.el.classList.add('pad-keyboard');
    const cleanup = vi.fn();
    keyboard.onClose(cleanup);
    const other = dialog('Phrase text');
    other.el.classList.add('pad-keyboard'); // someone else's keyboard is left alone
    talk.close();
    expect(keyboard.el.isConnected).toBe(false);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(other.el.isConnected).toBe(true);
  });
});
