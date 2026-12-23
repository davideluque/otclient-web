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
  function open(distance: { value: number | null } = {value:1}, shop: {owner: string | null; unnamed?: boolean} = {owner:null}) {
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
      ended, closed,
    });
    const button = (label: string) => [...talk.el.querySelectorAll('button')].find(b => b.textContent === label);
    const hear = (line: HeardLine) => heard?.(line);
    const labels = () => [...talk.el.querySelectorAll('.npc-talk-answers button')].map(b => b.textContent);
    const log = () => [...talk.el.querySelectorAll('.npc-talk-log p')].map(p => p.textContent);
    const press = (input: string) => talk.el.dispatchEvent(new CustomEvent('pad-input', {cancelable:true, detail:{input, repeat:false}}));
    return {talk, said, ended, unlisten, closed, button, hear, labels, log, press};
  }

  it('says the selected answer and says goodbye when the hints are clicked with a pointer', () => {
    const t = open();
    const hint = (label: string) => [...t.talk.el.querySelectorAll<HTMLElement>('.gp-hints span')].find(s => s.textContent === label)!;
    t.button('Trade')!.focus();
    hint('Say').click();
    hint('Bye').click();
    expect(t.said).toEqual(['hi', 'trade', 'bye']);
    expect(t.closed).toHaveBeenCalled();
  });

  it('says hi, shows only what this NPC answers and offers its words first', () => {
    const t = open();
    expect(t.said).toEqual(['hi']);
    expect(t.talk.el.getAttribute('aria-label')).toBe('Talk to Sam');
    expect(t.labels()).toEqual(['Trade']); // before it answered, all there is to try
    t.hear({senderName:'Sam', text:'Hello! I sell {food}. Say {trade} to see my offers!'});
    t.hear({senderName:'Other player', text:'say {free gold}'});
    expect(t.log()).toEqual(['You: hi', 'Sam: Hello! I sell food. Say trade to see my offers!']);
    expect([...t.talk.el.querySelectorAll('.npc-word')].map(w => w.textContent)).toEqual(['food', 'trade']);
    expect(t.labels()).toEqual(['Food', 'Trade']);
    expect(document.activeElement?.textContent).toBe('Food');
  });

  it('travels with one press per answer: destination, city, yes', () => {
    const t = open();
    t.hear({senderName:'Sam', text:'Hello, I can {travel} you to wherever you want, just tell me your {destination}'});
    t.button('Destination')?.click();
    t.hear({senderName:'Sam', text:'Here are the destinations: {classiccity}, {ice}, {sandstone}, {timberport}'});
    expect(t.labels()).toEqual(['Classiccity', 'Ice', 'Sandstone', 'Timberport', 'Trade']);
    t.button('Ice')?.click();
    t.hear({senderName:'Sam', text:'Do you want to travel to {ice} for {150} gold?'});
    expect(t.labels()).toEqual(['Yes', 'No', 'Trade']);
    expect(document.activeElement?.textContent).toBe('Yes');
    (document.activeElement as HTMLElement).click();
    expect(t.said).toEqual(['hi', 'destination', 'ice', 'yes']);
  });

  it('puts each answer under the phrase it belongs to when two were quick', () => {
    const t = open();
    t.button('Trade')?.click();
    t.hear({senderName:'Sam', text:'Hello!'});
    t.hear({senderName:'Sam', text:'Here is what I offer!'});
    expect(t.log()).toEqual(['You: hi', 'Sam: Hello!', 'You: trade', 'Sam: Here is what I offer!']);
  });

  it('drops Trade once this NPC answered it without a shop', () => {
    const t = open();
    t.hear({senderName:'Sam', text:'I know about the {sewers}.'});
    expect(t.labels()).toEqual(['Sewers', 'Trade']);
    t.button('Trade')?.click();
    t.hear({senderName:'Sam', text:'Sorry, I only talk about {rats}.'});
    expect(t.labels()).toEqual(['Rats']);
    expect(t.talk.el.hidden).toBe(false);
  });

  it('also drops it when the refusal has no words of its own', () => {
    const t = open();
    t.hear({senderName:'Sam', text:'Ask me about the {sewers}.'});
    t.button('Trade')?.click();
    t.hear({senderName:'Sam', text:'Sorry, I do not sell anything.'});
    expect(t.labels()).toEqual(['Sewers']);
  });

  it('a late greeting does not put its words over the answer to the next phrase', () => {
    const t = open();
    t.button('Trade')?.click();
    t.hear({senderName:'Sam', text:'Hello! Ask me about {rats}.'});
    expect(t.labels()).toEqual(['Trade']);
    t.hear({senderName:'Sam', text:'I only trade {cheese}.'});
    expect(t.labels()).toEqual(['Cheese']);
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
    const key = (label: string) => [...keyboard?.querySelectorAll('button') ?? []].find(b => b.textContent === label)?.click();
    key('o'); key('i'); key('Done');
    expect(t.said).toEqual(['hi', 'oi']);
    expect(document.activeElement).toBe(t.button('Trade')); // an answer is selected again
    expect(t.talk.el.isConnected).toBe(true);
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

  it('closes when the NPC walks away or disappears, without saying bye', () => {
    const distance = {value:3 as number | null};
    const t = open(distance);
    t.talk.update();
    expect(t.talk.el.isConnected).toBe(true);
    distance.value = 4;
    t.talk.update();
    expect(t.talk.el.isConnected).toBe(false);
    expect(t.ended).toHaveBeenCalledWith('Sam is too far away to talk.');
    expect(t.said).toEqual(['hi']);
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

  it('steps aside for the shop and returns to Trade when it closes', () => {
    const shop: {owner: string | null} = {owner:null};
    const t = open({value:1}, shop);
    shop.owner = 'Sam';
    t.talk.update();
    expect(t.talk.el.hidden).toBe(true);
    shop.owner = null;
    t.talk.update();
    expect(t.talk.el.hidden).toBe(false);
    expect(document.activeElement?.textContent).toBe('Trade');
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
