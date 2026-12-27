import { watchFade } from '../ui/gamePanel';
import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import type { InputPacket } from '../net/common/InputPacket';
import type { MapTileItem } from '../net/common/types';
import { makeDraggable } from '../draggable';
import { paneSlot } from '../openPanes';

export interface TradeBindingOptions {
  renderThumb?: (itemId: number) => HTMLCanvasElement | null;
}

export interface TradeBindingHandle {
  destroy(): void;
}

interface TradeOffer {
  name: string;
  items: MapTileItem[];
}

const STYLE_ID = 'trade-pane-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    /* --trade-cell: an item's side. On a phone it is what the window's width leaves for three in a row, twice. */
    .trade-pane { top: 18%; left: 50%; transform: translateX(-50%); z-index: 40; width: min(calc(460*var(--gp-u)), 100vw - 24px);
      --trade-cell: min(calc(52*var(--gp-u)), calc((100vw - 28px - 72*var(--gp-u)) / 6)); }
    .trade-pane .trade-head { flex: none; }
    .trade-pane .trade-offers { display: grid; grid-template-columns: 1fr 1fr; gap: calc(12*var(--gp-u)); margin-top: calc(6*var(--gp-u)); }
    .trade-pane .trade-offer { min-width: 0; }
    .trade-pane .trade-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .trade-pane .trade-grid {
      display: grid; grid-template-columns: repeat(3, var(--trade-cell)); gap: calc(5*var(--gp-u));
      margin-top: calc(6*var(--gp-u)); max-height: calc(176*var(--gp-u));
    }
    .trade-pane .trade-item {
      position: relative; width: var(--trade-cell); height: var(--trade-cell); padding: 0;
      border: 1px solid var(--gp-frame); border-radius: 3px; background: var(--gp-sunken); font-size: .7em;
    }
    .trade-pane .trade-item canvas { width: 100%; height: 100%; object-fit: contain; image-rendering: pixelated; }
    .trade-pane .trade-count { position: absolute; right: 2px; bottom: 1px; color: white; text-shadow: 0 1px #000; }
    .trade-pane .trade-empty { color: var(--gp-soft); padding: calc(12*var(--gp-u)) 0; }
    .trade-pane .trade-actions { display: flex; justify-content: flex-end; margin-top: calc(10*var(--gp-u)); }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .trade-pane .trade-actions > * + * { margin-left: calc(8*var(--px)); }
  `;
  document.head.appendChild(style);
}

/** Bind Tibia 7.6's two trade-offer packets to a movable confirmation pane. */
export function bindTrade(
  client: GameClient,
  parent: HTMLElement = document.body,
  opts: TradeBindingOptions = {},
): TradeBindingHandle {
  ensureStyles();
  const protocol = client.getProtocol();
  const dispatcher = client.getDispatcher();
  const op = protocol.serverOpcodes;
  let own: TradeOffer | null = null;
  let counter: TradeOffer | null = null;
  let pane: HTMLElement | null = null;
  let stopFades: (() => void)[] = [];
  const stopFading = () => { stopFades.forEach(stop => stop()); stopFades = []; };
  let stopDrag: (() => void) | null = null;

  const send = (packet: Parameters<GameClient['send']>[0]): void => {
    try {
      client.send(packet);
    } catch (e) {
      debugConsole?.warn('[jamera] trade send failed:', e instanceof Error ? e.message : e);
    }
  };

  const slot = paneSlot(() => send(protocol.actions.buildCloseTrade()));
  const parseOffer = (packet: InputPacket): TradeOffer => protocol.trade.parseOffer(packet);

  const closePane = (): void => {
    stopFading();
    stopDrag?.();
    stopDrag = null;
    pane?.remove();
    pane = null;
    slot.set(false);
  };

  const renderOffer = (offer: TradeOffer | null, isCounter: boolean): HTMLElement => {
    const section = document.createElement('section');
    section.className = 'trade-offer';
    const name = document.createElement('div');
    name.className = 'trade-name';
    name.textContent = offer ? (isCounter ? offer.name : `${offer.name} (you)`) : 'Waiting for offer…';
    section.appendChild(name);
    if (!offer) {
      const empty = document.createElement('div');
      empty.className = 'trade-empty';
      empty.textContent = 'No item yet';
      section.appendChild(empty);
      return section;
    }
    const grid = document.createElement('div');
    grid.className = 'trade-grid gp-list';
    stopFades.push(watchFade(grid));
    offer.items.forEach((item, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'trade-item';
      button.setAttribute('aria-label', `Look at trade item ${index + 1}`);
      button.addEventListener('click', () => send(protocol.actions.buildLookInTrade(isCounter, index)));
      const thumb = opts.renderThumb?.(item.id) ?? null;
      if (thumb) button.appendChild(thumb);
      else button.textContent = `#${item.id}`;
      if (item.count !== undefined) {
        const count = document.createElement('span');
        count.className = 'trade-count';
        count.textContent = String(item.count);
        button.appendChild(count);
      }
      grid.appendChild(button);
    });
    section.appendChild(grid);
    return section;
  };

  const render = (): void => {
    const isNew = pane === null;
    stopFading();
    if (!pane) {
      pane = document.createElement('div');
      pane.className = 'trade-pane gp-panel';
      pane.setAttribute('role', 'dialog');
      pane.setAttribute('aria-label', 'Trade');
      pane.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) send(protocol.actions.buildCloseTrade());
      });
    } else {
      stopDrag?.();
      stopDrag = null;
      pane.replaceChildren();
    }
    const head = document.createElement('div');
    head.className = 'trade-head gp-title';
    head.textContent = 'Trade';
    const offers = document.createElement('div');
    offers.className = 'trade-offers';
    offers.append(renderOffer(own, false), renderOffer(counter, true));
    const actions = document.createElement('div');
    actions.className = 'trade-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'gp-button';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => send(protocol.actions.buildCloseTrade()));
    const accept = document.createElement('button');
    accept.type = 'button';
    accept.className = 'accept gp-button';
    accept.textContent = 'Accept';
    accept.disabled = !own || !counter;
    accept.addEventListener('click', () => {
      accept.disabled = true;
      send(protocol.actions.buildAcceptTrade());
    });
    actions.append(cancel, accept);
    pane.append(head, offers, actions);
    if (isNew) { parent.appendChild(pane); slot.set(true); }
    stopDrag = makeDraggable(pane, head);
  };

  dispatcher.on(op.TradeRequest, (packet) => {
    own = parseOffer(packet);
    render();
  });
  dispatcher.on(op.TradeRequestAck, (packet) => {
    counter = parseOffer(packet);
    render();
  });
  dispatcher.on(op.TradeClose, () => {
    own = null;
    counter = null;
    closePane();
  });

  return {
    destroy: () => {
      dispatcher.off(op.TradeRequest);
      dispatcher.off(op.TradeRequestAck);
      dispatcher.off(op.TradeClose);
      closePane();
    },
  };
}
