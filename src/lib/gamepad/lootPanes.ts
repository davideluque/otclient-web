import { buttonName, combo, onFamilyChange } from './buttonNames';
import { lootFocusHint } from '../controllerHints';
import { showActionSheet, type ActionSheetAction, type ActionSheetHandle } from '../actionSheet';
import type { ContainerManager, OpenContainer } from '../containers';
import type { ThingRef } from '../jamera/interactions';
import { carriedItemUse } from '../jamera/carriedItemUse';
import type { GameClient } from '../net/common/GameClient';
import type { MapTileItem, WirePosition } from '../net/common/types';
import { containerSlotPosition, inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import type { Direction } from '../player';
import { createContainerLoot } from './containerLoot';
import { dialog } from './focus';
import type { PaneAction } from './mapping';
import { movePaneSlot } from './paneNavigation';

const BACKPACK = inventorySlotPosition(PLAYER_BACKPACK_SLOT);
const WINDOW_ACK_MS = 5000;
/** An answer to Use takes less than this; then the player may ask again. */
const REOPEN_MS = 1500;
const NOT_YOURS = /not the owner/i;
const DOES_NOT_FIT = /not enough room|more objects|too heavy/;
const keyFor = (id: number) => 'container:' + id;

/** What the help on the focused window names beyond the fixed pane buttons (#699). */
export interface LootPaneLabels {
  /** The player's current binding for "next pane", the focus-pane combo by default; empty when unbound. */
  nextPane?: () => string;
  /** What Use certainly does with a carried item (Open, Eat, Read…), or null when unknown. */
  useVerb?: (itemId: number) => string | null;
}

/**
 * The same container once more? 8.60 swaps a body for its next stage ten
 * seconds after the kill, under another item id, and sends its window again.
 */
function sentAgain(before: OpenContainer, now: OpenContainer): boolean {
  return now.name === before.name && now.capacity === before.capacity && now.hasParent === before.hasParent
    && now.items.length === before.items.length
    && now.items.every((item, i) => item.id === before.items[i].id && item.count === before.items[i].count);
}

export function bindLootPanes(client: GameClient, manager: ContainerManager, player: () => WirePosition,
  isContainer: (id:number) => boolean, isStackable: (id:number) => boolean, notice: (message:string) => void, beforeFocus?: () => void, armUseWith?: (from:ThingRef) => void, focusChanged?: () => void,
  labels: LootPaneLabels = {}, bodyDone?: (position:WirePosition, since:number) => void) {
  const protocol = client.getProtocol();
  const quantityOf = (item:MapTileItem) => isStackable(item.id) ? Math.max(1,item.count ?? 1) : 1;
  /** `since`: when it was used. A body that fell on the same tile later is another one. */
  const origins = new Map<number,{position:WirePosition; window:OpenContainer; since:number}>();
  const pending = new Map<number,{position:WirePosition;loot:boolean;expires:number;previous?:OpenContainer;itemId:number;body:boolean}>();
  const replacements = new Map<number,{previous:OpenContainer; itemId?:number; expires:number}>();
  let selected: number | null = null;
  let selectedWindow: OpenContainer | undefined;
  let slot = 0;
  /** The attack button opened the focused body, so it also takes everything (#770). */
  let looting = false;
  let pressedItem: {container:OpenContainer;slot:number;item:MapTileItem | undefined} | null = null;
  let selectedItem: MapTileItem | undefined;
  let autoClose: number | null = null;
  let sheet: ActionSheetHandle | null = null;
  let quantity: ReturnType<typeof dialog> | null = null;
  let markedWindow: HTMLElement | null = null;
  let markedSlot: HTMLElement | null = null;
  let help: HTMLElement | null = null;
  /** A single take waits for the server: "Taken" only once the item left the window. */
  let pendingTake: {id:number; item:MapTileItem; expires:number} | null = null;
  function send(packet: Parameters<GameClient['send']>[0]): boolean {
    try { client.send(packet); return true; }
    catch { notice('Action failed. Check the game connection.'); return false; }
  }
  function moveItem(id:number, index:number, item:MapTileItem, count:number, target:WirePosition): boolean {
    const origin = origins.get(id);
    if (origin && !withinReach(origin.position) || manager.get(id)?.items[index] !== item) return false;
    return send(protocol.actions.buildMoveThing(containerSlotPosition(id,index),item.id,index,target,count));
  }
  function withinReach(pos:WirePosition) {
    const self = player();
    return self.z === pos.z && Math.max(Math.abs(self.x-pos.x),Math.abs(self.y-pos.y)) <= 1;
  }
  const loot = createContainerLoot(manager,(id,item) => moveItem(id,0,item,quantityOf(item),BACKPACK),
    (id,result) => {
      if (result === 'done' && autoClose === id) close(id);
      autoClose = null;
      const messages = {done:'All items taken.',refused:'Take all stopped. Check the server message.',
        partial:'Not everything fits.',changed:'Take all stopped because the contents changed.',
        closed:'Container closed.',timeout:'No more items moved. Check your backpack and the server message.'};
      notice(messages[result]);
    });
  /** The player is finished with this window, and with the body it belongs to. */
  function close(id:number) {
    const origin = origins.get(id);
    if (selected === id) leave();
    send(protocol.containers.buildClose(id)); manager.markClosing(id);
    if (origin) bodyDone?.(origin.position, origin.since);
  }
  /** A corpse, chest or bag on the ground closes once it is empty; what the player carries stays open. */
  function takeAll(id:number) {
    const container = manager.get(id);
    if (!container || loot.active !== null) return;
    const closes = origins.has(id) && !container.hasParent; // An emptied bag inside leads back up to the rest.
    if (closes && !container.items.length) { close(id); return; }
    autoClose = closes ? id : null;
    loot.start(id);
  }
  function take(id:number, index:number, item:MapTileItem, count:number) {
    if (moveItem(id,index,item,count,BACKPACK)) pendingTake = {id,item,expires:performance.now()+WINDOW_ACK_MS};
  }
  /** The verb Hold ✕ offers first for this item: the one the player would look for. */
  function itemVerb(item:MapTileItem): string | null {
    if (isContainer(item.id)) return 'Open';
    if (quantityOf(item) > 1) return 'Take some';
    const verb = labels.useVerb?.(item.id);
    return verb && verb !== 'Use' ? verb : null;
  }
  function describe(item:MapTileItem | undefined): string {
    if (!item) return 'Empty slot';
    // The client knows item numbers, not names: say what it can tell for certain.
    const verb = labels.useVerb?.(item.id);
    const kind = isContainer(item.id) ? 'Bag' : verb === 'Eat' ? 'Food' : verb === 'Read' ? 'Something to read' : 'Item';
    return quantityOf(item) > 1 ? 'Stack of ' + quantityOf(item) : kind;
  }
  function renderHelp(container:OpenContainer): HTMLElement {
    const el = document.createElement('div');
    el.className = 'pad-loot-help';
    const line = (className:string, ...parts:Array<string | Node>) => {
      const row = el.appendChild(document.createElement('div'));
      row.className = className;
      row.append(...parts);
      return row;
    };
    const badge = (text:string) => {
      const key = document.createElement('kbd');
      key.className = 'pad-badge';
      key.textContent = text;
      return key;
    };
    const entry = (list:HTMLElement, hold:boolean, keys:string, what:string) => {
      const item = list.appendChild(document.createElement('li'));
      const key = badge(keys);
      if (hold) key.dataset.hold = keys;
      item.append(...(hold ? ['Hold '] : []), key, ' ' + what);
    };
    const open = manager.list;
    if (open.length > 1) {
      const next = labels.nextPane?.() ?? '';
      const index = [...open].sort((a,b) => a.id - b.id).indexOf(container);
      line('pad-loot-switch', 'Window ' + (index + 1) + ' of ' + open.length, ...(next ? [' · ', badge(next), ' Next'] : []));
    }
    const main = document.createElement('ul');
    main.className = 'pad-loot-main';
    const minor = document.createElement('ul');
    minor.className = 'pad-loot-minor';
    const onGround = origins.has(container.id);
    if (!container.items.length) {
      line('pad-loot-item', 'Empty');
      entry(main, !onGround, buttonName('circle'), 'Close');
    } else {
      line('pad-loot-item', describe(container.items[slot]));
      if (looting) entry(main, false, buttonName('cross'), 'Take all');
      else {
        entry(main, false, buttonName('cross'), 'Take');
        entry(main, false, buttonName('create'), 'Take all');
      }
      entry(main, false, buttonName('circle'), onGround ? 'Close' : 'Back to game');
      const item = container.items[slot];
      const verb = item ? itemVerb(item) : null;
      entry(minor, true, buttonName('cross'), verb ? verb + ', more' : 'More');
      if (!onGround) entry(minor, true, buttonName('circle'), 'Close');
    }
    if (container.hasParent) entry(minor, false, combo('l1','circle'), 'Up a level');
    el.append(main);
    if (minor.childElementCount) el.append(minor);
    return el;
  }
  function dismiss() { sheet?.close(); quantity?.close(); sheet = null; quantity = null; }
  function paint() {
    markedWindow?.removeAttribute('data-pad-focused'); markedSlot?.removeAttribute('data-pad-slot');
    help?.remove();
    markedWindow = null; markedSlot = null; help = null;
    if (selected === null) return;
    markedWindow = document.querySelector<HTMLElement>('.container-pane [data-container-id="'+selected+'"]');
    markedSlot = markedWindow?.querySelectorAll<HTMLElement>('.cell')[slot] ?? null;
    markedWindow?.setAttribute('data-pad-focused','');
    markedSlot?.setAttribute('data-pad-slot','');
    const container = manager.get(selected);
    if (markedWindow && container) help = markedWindow.appendChild(renderHelp(container));
    markedSlot?.scrollIntoView?.({block:'nearest',inline:'nearest'});
  }
  function leave() {
    const hadFocus = selected !== null;
    pressedItem = null; pendingTake = null; dismiss(); selected = null; selectedWindow = undefined; selectedItem = undefined; slot = 0; looting = false;
    paint();
    if (hadFocus) focusChanged?.();
  }
  function select(id:number, body = false) {
    if (!manager.get(id)) return;
    dismiss();
    beforeFocus?.();
    pressedItem = null; looting = body; selected = id; selectedWindow = manager.get(id); slot = 0; selectedItem = manager.get(id)?.items[slot];
    paint();
    focusChanged?.();
  }
  function changed() {
    const now = performance.now();
    for (const [id,request] of pending) {
      if (request.expires <= now) { pending.delete(id); continue; }
      const opened = manager.get(id);
      if (!opened || opened === request.previous) continue;
      pending.delete(id);
      if (opened.itemId !== request.itemId) continue;
      if (!withinReach(request.position)) { send(protocol.containers.buildClose(id)); manager.markClosing(id); continue; }
      origins.set(id,{position:request.position,window:opened,since:request.expires-WINDOW_ACK_MS});
      if (request.loot) takeAll(id);
      else select(id, request.body);
    }
    for (const [id,request] of replacements) {
      const current = manager.get(id);
      if (request.expires <= now || !current) { replacements.delete(id); continue; }
      if (current === request.previous) continue;
      replacements.delete(id);
      if (request.itemId !== undefined && current.itemId !== request.itemId) continue;
      const origin = origins.get(id);
      if (origin && origin.window === request.previous) origin.window = current;
      if (selected === id && selectedWindow === request.previous) select(id, looting);
    }
    for (const [id,origin] of origins) {
      const current = manager.get(id);
      if (current === origin.window) continue;
      if (!current || !sentAgain(origin.window, current)) { origins.delete(id); continue; }
      if (selected === id && selectedWindow === origin.window) { selectedWindow = current; selectedItem = current.items[slot]; pressedItem = null; }
      origin.window = current;
    }
    if (pendingTake) {
      const window = manager.get(pendingTake.id);
      if (!window || pendingTake.expires <= now) pendingTake = null;
      else if (!window.items.includes(pendingTake.item)) { pendingTake = null; notice('Taken.'); }
    }
    if (selected === null) return;
    const container = manager.get(selected);
    if (!container || container !== selectedWindow) {
      // The player's own Close and walking away leave first; anything else closed it for them.
      if (!container) notice('The container closed.');
      leave(); return;
    }
    slot = Math.min(slot,Math.max(0,container.items.length-1));
    const item = container.items[slot];
    if (item !== selectedItem) dismiss();
    selectedItem = item;
    paint();
  }
  const off = manager.subscribe(changed);
  const stopNames = onFamilyChange(paint);
  function takeSome(id:number, index:number, item:MapTileItem) {
    dismiss();
    const panel = dialog('Take some');
    quantity = panel;
    let count = 1;
    const value = document.createElement('output');
    value.textContent = '1';
    panel.el.appendChild(value);
    const change = (delta:number) => {
      count = Math.max(1,Math.min(quantityOf(item),count+delta)); value.textContent = String(count);
    };
    panel.button('Fewer',() => change(-1));
    panel.button('More',() => change(1)).focus();
    panel.button('Take',() => { take(id,index,item,count); dismiss(); });
    panel.button('Cancel',dismiss).dataset.padBack = '';
  }
  function options(id:number, index:number, item:MapTileItem) {
    dismiss();
    const from = {position:containerSlotPosition(id,index),thingId:item.id,stackPos:index};
    const use = carriedItemUse(client,from,isContainer(item.id),() => id);
    const actions:ActionSheetAction[] = [{label:'Take',onSelect:() => { take(id,index,item,quantityOf(item)); }}];
    if (quantityOf(item) > 1) actions.push({label:'Take some…',onSelect:() => takeSome(id,index,item)});
    const verb = labels.useVerb?.(item.id);
    actions.push({label:!isContainer(item.id) && (verb === 'Eat' || verb === 'Read') ? verb : use.label,onSelect:() => {
      const window = manager.get(id);
      if (window && isContainer(item.id)) replacements.set(id,{previous:window,itemId:item.id,expires:performance.now()+WINDOW_ACK_MS});
      use.onSelect();
    }});
    if (armUseWith) actions.push({label:'Use with…',onSelect:() => armUseWith(from)});
    actions.push({label:'Look',onSelect:() => { send(protocol.actions.buildLookAt(from.position,item.id,index)); }},
      {label:'Drop',onSelect:() => { moveItem(id,index,item,quantityOf(item),player()); }});
    const live = actions.map(action => ({label:action.label,onSelect:() => {
      if (loot.active !== id && manager.get(id)?.items[index] === item) action.onSelect();
    }}));
    sheet = showActionSheet({title:'Container item',actions:live});
    sheet.el.querySelector('button')?.focus();
  }
  return {
    get focused() { return selected !== null; },
    /** The focused body was opened with the attack button. */
    get looting() { return looting; },
    get activeKey() { return selected !== null ? keyFor(selected) : null; },
    // The full help sits on the window itself; the HUD only says the spell buttons moved there.
    get legend() { return lootFocusHint(buttonName); },
    keys:() => manager.list.map(c => keyFor(c.id)),
    focus(key:string) { const c = manager.list.find(c => keyFor(c.id) === key); if (c) select(c.id); },
    leave,
    /** A window on the ground closes either way, and an empty place has nothing to choose from: one job, so no hold. */
    holds(button:'cross'|'circle') {
      return selected !== null && (button === 'circle' ? !origins.has(selected) : !!manager.get(selected)?.items[slot]);
    },
    armPrimary() {
      const container = selected === null ? undefined : manager.get(selected);
      pressedItem = container ? {container,slot,item:container.items[slot]} : null;
    },
    expectWorld(id:number,position:WirePosition,all:boolean,itemId:number,body = false) {
      if (all && manager.get(id)) { notice('Close a container and choose Loot all again.'); return; }
      pending.set(id,{itemId,position:{...position},loot:all,expires:performance.now()+WINDOW_ACK_MS,previous:manager.get(id),body});
    },
    /** True when this body is open already, or about to be: a second Use would close it again. */
    resumeBody(body:WirePosition & {readonly at:number}): boolean {
      const isBody = (used:WirePosition, since:number) => used.x === body.x && used.y === body.y && used.z === body.z && since >= body.at;
      for (const [id,origin] of origins) if (isBody(origin.position, origin.since)) { select(id,true); return true; }
      return [...pending.values()].some(request => {
        const since = request.expires - WINDOW_ACK_MS;
        return isBody(request.position, since) && since + REOPEN_MS > performance.now();
      });
    },
    checkReach() {
      if (!origins.size) return;
      for (const [id,origin] of origins) {
        if (withinReach(origin.position)) continue;
        origins.delete(id);
        if (selected === id) leave();
        if (autoClose === id) autoClose = null;
        if (loot.active === id) loot.cancel();
        send(protocol.containers.buildClose(id)); manager.markClosing(id);
      }
    },
    refused(reason:string) {
      if (loot.active === null) {
        // The server keeps this body closed: the attack button goes back to attacking.
        // Any other refusal can be about a walk or a throw, so it does not end the wait.
        if (NOT_YOURS.test(reason)) for (const [id,request] of pending) {
          if (request.body) { pending.delete(id); bodyDone?.(request.position, request.expires - WINDOW_ACK_MS); }
        }
        if (pendingTake && pendingTake.expires > performance.now()) notice(reason);
        pendingTake = null;
        return;
      }
      loot.refuse();
      notice(DOES_NOT_FIT.test(reason) ? 'Not everything fits.' : 'Take all stopped. ' + reason);
    },
    /** True when the hit took the controls away from looting. */
    attacked(exitOnDamage:boolean): boolean {
      for (const [id,request] of pending) if (request.expires <= performance.now()) pending.delete(id);
      if (exitOnDamage && (selected !== null || loot.active !== null || pending.size)) {
        pending.clear();
        autoClose = null;
        loot.cancel();
        leave(); notice('Took damage. Combat controls restored.');
        return true;
      }
      return false;
    },
    move(direction:Direction) {
      if (selected === null) return;
      const next = movePaneSlot(slot,direction,manager.get(selected)?.items.length ?? 0,4);
      if (next !== slot) { slot = next; selectedItem = manager.get(selected)?.items[slot]; paint(); }
    },
    action(action:PaneAction) {
      if (selected === null) return;
      const id = selected, container = manager.get(id);
      if (!container) return;
      if (action === 'pane:use' && looting) { takeAll(id); return; }
      if (action === 'pane:use' || action === 'pane:options') {
        if (!pressedItem || loot.active === id) { pressedItem = null; return; }
        const pressed = pressedItem;
        pressedItem = null;
        if (pressed.container !== container || pressed.slot !== slot || container.items[slot] !== pressed.item) return;
      }
      if (action === 'pane:close' || action === 'pane:leave' && origins.has(id)) close(id);
      else if (action === 'pane:leave') leave();
      else if (action === 'pane:up' && container.hasParent) {
        if (send(protocol.containers.buildUp(id))) replacements.set(id,{previous:container,expires:performance.now()+WINDOW_ACK_MS});
      }
      else if (action === 'pane:take-all') takeAll(id);
      else if (container.items[slot] && action === 'pane:use') take(id,slot,container.items[slot],quantityOf(container.items[slot]));
      else if (container.items[slot] && action === 'pane:options') options(id,slot,container.items[slot]);
    },
    destroy() { leave(); loot.destroy(); off(); stopNames(); pending.clear(); origins.clear(); replacements.clear(); },
  };
}
