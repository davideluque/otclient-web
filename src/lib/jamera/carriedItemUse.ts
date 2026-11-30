import type { ActionSheetAction } from '../actionSheet';
import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import type { ThingRef } from './interactions';

/** A container chooses its window only when the player actually opens it. */
export function carriedItemUse(
  client: GameClient,
  from: ThingRef,
  container: boolean,
  windowId: () => number | null,
): ActionSheetAction {
  return {
    label: container ? 'Open' : 'Use',
    onSelect: () => {
      try {
        const id = container ? windowId() : 0;
        if (id === null) return;
        client.send(client.getProtocol().actions.buildUseItem(
          from.position, from.thingId, from.stackPos, id,
        ));
      } catch {
        debugConsole?.warn('[jamera] carried item use failed');
      }
    },
  };
}
