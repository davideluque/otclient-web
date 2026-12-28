import type { HotkeyItem } from '../hotkey';
import type { ActionsProtocol } from '../net/common/types';
import type { InteractionsHandle } from './interactions';

export interface ItemPress {
  actions: Pick<ActionsProtocol, 'buildUseItem' | 'hotkeySource'>;
  send(packet: ReturnType<ActionsProtocol['buildUseItem']>): void;
  noteUse(): void;
  interactions: Pick<InteractionsHandle, 'armUseWith' | 'useWithCreature' | 'useWithBattleTarget'>;
  selfId: number;
  /** 0 while the player attacks nobody. */
  targetId: number;
  notice(text: string): void;
}

/** Uses an item by its kind (#465): the server looks for it in every bag itself. */
export function pressHotkeyItem({ id, how, subType }: HotkeyItem, game: ItemPress): void {
  const from = game.actions.hotkeySource(id, subType);
  if (how === 'use') {
    game.send(game.actions.buildUseItem(from.position, from.thingId, from.stackPos));
    game.noteUse();
    return;
  }
  if (how === 'target' && !game.targetId) { game.notice('You have no attack target.'); return; }
  game.interactions.armUseWith(from);
  if (how === 'self') game.interactions.useWithCreature(game.selfId);
  else if (how === 'target') game.interactions.useWithBattleTarget(game.targetId);
}
