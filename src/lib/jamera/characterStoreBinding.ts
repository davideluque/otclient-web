import { createCharacterStore, type KeptParts } from '../characterStore';
import type { GameWorld } from '../GameWorld';
import { tellVocation, type HotkeyOwner } from '../gamepad/hotkeyOwner';
import { keptHotkeys } from '../gamepad/keptHotkeys';
import { keptPhrases } from '../gamepad/quickWords';
import { keptMarkers } from '../map/markers';
import type { GameClient } from '../net/common/GameClient';
import { showPopup } from '../ui/popup';

export interface CharacterStoreBinding { flush(): void; destroy(): void }
export interface CharacterStoreHost {
  /** The server had other hotkeys than this browser. */
  changed(): void;
  /** The server said the vocation. */
  vocation(): void;
  /** How many seconds the food still lasts. */
  food(seconds: number): void;
  /** The fighting style, which lives where it is used. */
  fight?: KeptParts | null;
  /** Which letters were read. */
  letters?: KeptParts;
}

/** Null on a server that keeps nothing: there the browser's copy is all there is. */
export function bindCharacterStore(client: GameClient, world: Pick<GameWorld, 'playerCreatureId'>, owner: HotkeyOwner, host: CharacterStoreHost): CharacterStoreBinding | null {
  const { characterStore: protocol, serverOpcodes: { CharacterStore: op } } = client.getProtocol();
  if (!protocol || op === undefined) return null;
  const dispatcher = client.getDispatcher();
  const store = createCharacterStore({
    protocol, id: owner.id,
    send: packet => { if (client.getState() === 'in_game') client.send(packet, false); },
    inWorld: () => client.getState() === 'in_game' && world.playerCreatureId !== 0,
    parts: [keptHotkeys(owner.id, host.changed), keptPhrases(owner.id), ...keptMarkers(owner.id), ...[host.fight, host.letters].flatMap(part => part ?? [])],
    onVocation: vocation => { tellVocation(owner, vocation); host.vocation(); },
    onFood: host.food,
    notice: text => showPopup(text, { ms: 8000 }),
  });
  dispatcher.on(op, packet => { const event = protocol.parse(packet); if (event) store.receive(event); });
  return { flush: store.flush, destroy() { store.destroy(); dispatcher.off(op); } };
}
