// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNpcSettle, inCombat, nearestNpc, type NearbyNpc } from '../lib/gamepad/npcNearby';
import { onlyNpcInEarshot } from '../lib/npcEarshot';
import { openNpcConversation, type HeardLine } from '../lib/gamepad/npcConversation';
import { createShopPane } from '../lib/shopPane';
import type { OpenShop } from '../lib/shop';
import { buttonName } from '../lib/gamepad/buttonNames';
import { shopLegendHint } from '../lib/controllerHints';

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
    const talk = openNpcConversation({id:70, name:'Sam'}, {
      say: text => said.push(text),
      listen: listener => { heard = listener; return unlisten; },
      distance: () => distance.value,
      shopOpen: () => shop.owner !== null || shop.unnamed === true, shopOwner: () => shop.owner,
      ended,
    });
    const button = (label: string) => [...talk.el.querySelectorAll('button')].find(b => b.textContent === label);
    const hear = (line: HeardLine) => heard?.(line);
    return {talk, said, ended, unlisten, button, hear};
  }

  it('says hi, shows only what this NPC answers and stays open between phrases', () => {
    const t = open();
    expect(t.said).toEqual(['hi']);
    expect(t.talk.el.getAttribute('aria-label')).toBe('Talk to Sam');
    expect(document.activeElement?.textContent).toBe('Trade');
    t.hear({senderName:'Sam', text:'Hello, Trinity!'});
    t.hear({senderName:'Other player', text:'hey'});
    expect(t.talk.el.querySelector('.npc-talk-log')?.textContent).toBe('You: hiSam: Hello, Trinity!');
    for (const label of ['Trade', 'Yes', 'No']) t.button(label)?.click();
    expect(t.said).toEqual(['hi', 'trade', 'yes', 'no']);
    expect(t.talk.el.isConnected).toBe(true);
    expect([...t.talk.el.querySelectorAll('.phrase-buttons button')].map(b => b.textContent))
      .toEqual(['Trade', 'Yes', 'No', 'Bye', 'Type…']);
  });

  it('keeps going when the NPC does not trade: its answer shows and no shop opens', () => {
    const t = open();
    t.button('Trade')?.click();
    t.hear({senderName:'Sam', text:'Sorry, I do not sell anything.'});
    t.talk.update();
    expect(t.talk.el.hidden).toBe(false);
    expect(t.talk.el.querySelector('.npc-talk-log')?.textContent).toContain('Sorry, I do not sell anything.');
  });

  it('○ is Bye: it says bye and closes', () => {
    const t = open();
    const bye = t.talk.el.querySelector<HTMLButtonElement>('[data-pad-back]');
    expect(bye?.textContent).toBe('Bye');
    bye?.click();
    expect(t.said.at(-1)).toBe('bye');
    expect(t.talk.el.isConnected).toBe(false);
    expect(t.unlisten).toHaveBeenCalled();
  });

  it('types free text and comes back to the choices', () => {
    const t = open();
    t.button('Type…')?.click();
    const field = t.talk.el.querySelector('input');
    expect(t.talk.el.querySelector('[data-pad-back]')?.textContent).toBe('Back');
    if (field) field.value = 'deposit all';
    t.button('Say')?.click();
    expect(t.said.at(-1)).toBe('deposit all');
    expect(t.button('Trade')).toBeDefined();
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

describe('the shop window without a pointer', () => {
  const shop = (): OpenShop => ({npcName:'Sam', owner:'Sam', money:100, goods:new Map([[2, 3]]), items:[
    {serverId:1, clientId:1, subType:0, name:'Rope', buyPrice:50, sellPrice:0},
    {serverId:2, clientId:2, subType:0, name:'Torch', buyPrice:2, sellPrice:1},
  ]});
  const rows = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.row .label')].map(l => l.textContent);

  it('focuses the first entry on open, keeps focus across updates and switches Buy / Sell', () => {
    document.documentElement.classList.add('pad-active', 'pad-input');
    const tap = vi.fn();
    const pane = createShopPane(document.body, {onItemTap:tap, padLegend: () => shopLegendHint(buttonName)});
    pane.update(shop());
    expect(document.activeElement?.textContent).toContain('Rope');
    expect(pane.el.querySelector('.pad-legend')?.textContent).toBe('D-pad Move · ' + buttonName('l1') + ' Buy · ' +
      buttonName('r1') + ' Sell · ' + buttonName('cross') + ' Amount · ' + buttonName('circle') + ' Close');
    const torch = pane.el.querySelectorAll<HTMLButtonElement>('.row')[1];
    torch.focus();
    torch.click();
    expect(tap).toHaveBeenCalledWith('buy', expect.objectContaining({name:'Torch'}), 3);
    pane.update({...shop(), money:98});
    expect(document.activeElement?.textContent).toContain('Torch');
    (document.activeElement as HTMLElement).blur(); // the amount sheet took focus and went away
    pane.refocus();
    expect(document.activeElement?.textContent).toContain('Torch');
    pane.el.querySelector<HTMLButtonElement>('[data-shop-side="sell"]')?.click();
    expect(rows(pane.el)).toEqual(['Torch']);
    expect(document.activeElement?.textContent).toContain('Torch');
    pane.destroy();
  });

  it('leaves focus alone for touch and mouse, with no pad legend', () => {
    const pane = createShopPane(document.body);
    pane.update(shop());
    expect(pane.el.querySelector<HTMLElement>('.pad-legend')?.hidden).toBe(true);
    expect(document.activeElement).toBe(document.body);
    pane.el.querySelector<HTMLButtonElement>('[data-shop-side="sell"]')?.click();
    expect(document.activeElement).not.toBe(pane.el.querySelector('.row'));
    pane.destroy();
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

describe('shop focus follows real pad input (#720 review)', () => {
  const catalog = (): OpenShop => ({npcName:'Sam', owner:'Sam', money:1, goods:new Map(), items:[
    {serverId:1, clientId:1, subType:0, name:'Rope', buyPrice:5, sellPrice:0}]});
  it('does not move focus with ?gamepad=1 alone (pad-active, no pad input)', () => {
    document.documentElement.classList.add('pad-active');
    const pane = createShopPane(document.body);
    pane.update(catalog());
    expect(document.activeElement).toBe(document.body);
    pane.destroy();
  });
});

describe('closing the conversation from outside (#720 review)', () => {
  it('also closes the on-screen keyboard opened from Type…, through its cleanup', async () => {
    const { dialog } = await import('../lib/gamepad/focus');
    const talk = openNpcConversation({id:70, name:'Sam'}, {say: () => {}, distance: () => 1});
    [...talk.el.querySelectorAll('button')].find(b => b.textContent === 'Type…')?.click();
    // focus.ts textEntry titles the keyboard with the field's label (happy-dom has no layout to drive it).
    const label = talk.el.querySelector('input')?.getAttribute('aria-label') ?? '';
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
