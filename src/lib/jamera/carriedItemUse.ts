import type { ActionSheetAction } from '../actionSheet';
import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import type { ThingRef } from './interactions';

/** A container chooses its window only when the player actually opens it. `count`: how many, for coins to change. Null: the server refuses every use. */
export function carriedItemUse(
  client: GameClient,
  from: ThingRef,
  container: boolean,
  windowId: () => number | null,
  count = 1,
): ActionSheetAction | null {
  const { actions } = client.getProtocol();
  const itself = actions.useOnItself?.(from.thingId, count);
  if (itself && !itself.label) return null;
  return {
    label: container ? 'Open' : itself?.label ?? 'Use',
    onSelect: () => {
      try {
        if (itself?.label) {
          client.send(actions.buildUseItemWith(from.position, from.thingId, from.stackPos, from.position, from.thingId, from.stackPos));
          return;
        }
        const id = container ? windowId() : 0;
        if (id === null) return;
        client.send(actions.buildUseItem(
          from.position, from.thingId, from.stackPos, id,
        ));
      } catch {
        debugConsole?.warn('[jamera] carried item use failed');
      }
    },
  };
}
