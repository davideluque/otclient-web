import { debugConsole } from '../debugConsole';
import { createVipList, type VipListHandle } from '../vipList';
import type { GameClient } from '../net/common/GameClient';

/**
 * Live VIP list: 0xD2 state entries (sent per VIP at login), 0xD3/0xD4
 * online/offline flips. Adds go out as 0xDC (by name), removals as
 * 0xDD (by guid). Registered after wireSkips, overriding its discard
 * consumers.
 */
export interface VipBindingHandle {
  readonly list: VipListHandle;
  add(name: string): void;
  /** Everybody on the list. */
  people(): { name: string; online: boolean }[];
  destroy(): void;
}

export function bindVip(client: GameClient, parent: HTMLElement = document.body): VipBindingHandle {
  const protocol = client.getProtocol();
  const entries = new Map<number, { name: string; online: boolean }>();

  const send = (packet: Parameters<GameClient['send']>[0]): void => {
    try {
      client.send(packet);
    } catch (e) {
      debugConsole?.warn('[jamera] vip send failed:', e instanceof Error ? e.message : e);
    }
  };

  const add = (name: string) => send(protocol.actions.buildAddVip(name));
  const list = createVipList({
    onAdd: add,
    onRemove: (guid) => {
      send(protocol.actions.buildRemoveVip(guid));
      // The server confirms removals silently — drop it locally too.
      entries.delete(guid);
      render();
    },
  }, parent);

  const render = (): void => {
    list.setEntries([...entries.entries()].map(([guid, e]) => ({ guid, ...e })));
  };

  const dispatcher = client.getDispatcher();
  const op = protocol.serverOpcodes;
  dispatcher.on(op.VipState, (p) => {
    const { guid, name, online } = protocol.vip.parseState(p);
    entries.set(guid, { name, online });
    render();
  });
  dispatcher.on(op.VipLogin, (p) => {
    const { guid } = protocol.vip.parseLogin(p);
    const entry = entries.get(guid);
    if (entry) entry.online = true;
    render();
  });
  dispatcher.on(op.VipLogout, (p) => {
    const { guid } = protocol.vip.parseLogout(p);
    const entry = entries.get(guid);
    if (entry) entry.online = false;
    render();
  });

  return {
    list,
    add,
    people: () => [...entries.values()],
    destroy: () => {
      dispatcher.off(op.VipState);
      dispatcher.off(op.VipLogin);
      dispatcher.off(op.VipLogout);
      list.destroy();
    },
  };
}
