import { createCharacterStore } from '../characterStore';
import type { GameWorld } from '../GameWorld';
import { tellVocation, type HotkeyOwner } from '../gamepad/hotkeyOwner';
import { keptHotkeys } from '../gamepad/keptHotkeys';
import { keptPhrases } from '../gamepad/quickWords';
import { keptMarkers } from '../map/markers';
import type { GameClient } from '../net/common/GameClient';

export interface CharacterStoreBinding { flush(): void; destroy(): void }

/** Null on a server that keeps nothing: there the browser's copy is all there is. `changed`: hotkeys or vocation are new. */
export function bindCharacterStore(client: GameClient, world: Pick<GameWorld, 'playerCreatureId'>, owner: HotkeyOwner, changed: () => void): CharacterStoreBinding | null {
  const { characterStore: protocol, serverOpcodes: { CharacterStore: op } } = client.getProtocol();
  if (!protocol || op === undefined) return null;
  const dispatcher = client.getDispatcher();
  const store = createCharacterStore({
    protocol, id: owner.id,
    send: packet => { if (client.getState() === 'in_game') client.send(packet, false); },
    inWorld: () => client.getState() === 'in_game' && world.playerCreatureId !== 0,
    parts: [keptHotkeys(owner.id, changed), keptPhrases(owner.id), keptMarkers(owner.id)],
    onVocation: vocation => { tellVocation(owner, vocation); changed(); },
  });
  dispatcher.on(op, packet => { const event = protocol.parse(packet); if (event) store.receive(event); });
  return { flush: store.flush, destroy() { store.destroy(); dispatcher.off(op); } };
}
