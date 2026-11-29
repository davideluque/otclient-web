import type { ActionSheetAction } from '../actionSheet';
import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import type { ThingRef } from './interactions';

/** A container chooses its window only when the player actually opens it. */
export function carriedItemUse(
  client: GameClient,
  from: ThingRef,
  container: boolean,
  windowId: () => number,
): ActionSheetAction {
  return {
    label: container ? 'Open' : 'Use',
    onSelect: () => {
      try {
        client.send(client.getProtocol().actions.buildUseItem(
          from.position, from.thingId, from.stackPos, container ? windowId() : 0,
        ));
      } catch {
        debugConsole?.warn('[jamera] carried item use failed');
      }
    },
  };
}
