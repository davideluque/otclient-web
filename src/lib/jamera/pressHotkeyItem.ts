import type { HotkeyItem } from '../hotkey';
import type { ActionsProtocol } from '../net/common/types';
import { ANYWHERE_CARRIED } from '../net/common/virtualPosition';
import type { InteractionsHandle, ThingRef } from './interactions';

export interface ItemPress {
  actions: Pick<ActionsProtocol, 'buildUseItem'>;
  send(packet: ReturnType<ActionsProtocol['buildUseItem']>): void;
  interactions: Pick<InteractionsHandle, 'armUseWith' | 'useWithCreature' | 'useWithBattleTarget'>;
  selfId: number;
  /** 0 while the player attacks nobody. */
  targetId: number;
  notice(text: string): void;
}

/** Uses an item by its kind (#465): the server looks for it in every bag itself. */
export function pressHotkeyItem({ id, how, subType }: HotkeyItem, game: ItemPress): void {
  const from: ThingRef = { position: ANYWHERE_CARRIED, thingId: id, stackPos: subType };
  if (how === 'use') { game.send(game.actions.buildUseItem(from.position, id, subType)); return; }
  if (how === 'target' && !game.targetId) { game.notice('Attack somebody first, then use this on them.'); return; }
  game.interactions.armUseWith(from);
  if (how === 'self') game.interactions.useWithCreature(game.selfId);
  else if (how === 'target') game.interactions.useWithBattleTarget(game.targetId);
}
