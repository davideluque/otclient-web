import { watchFade } from '../ui/gamePanel';
import { debugConsole } from '../debugConsole';
import type { GameClient } from '../net/common/GameClient';
import type { InputPacket } from '../net/common/InputPacket';
import type { MapTileItem } from '../net/common/types';
import { makeDraggable } from '../draggable';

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
    .trade-pane {
      position: fixed; top: 18%; left: 50%; transform: translateX(-50%);
      z-index: 40; width: min(360px, calc(100vw - 24px)); padding: 10px;
      border: 1px solid var(--gp-frame); border-radius: 4px;
      background: var(--gp-surface); color: var(--gp-text);
      font: 500 .85rem var(--gp-font); font-feature-settings: "lnum","tnum"; user-select: none;
    }
    .trade-pane .trade-head { cursor: grab; font: 700 1.15rem var(--gp-title-font); color: var(--gp-gold); padding: 2px 2px 9px; }
    .trade-pane .trade-offers { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .trade-pane .trade-offer { min-width: 0; }
    .trade-pane .trade-name { color: var(--gp-text); font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .trade-pane .trade-grid {
      display: grid; grid-template-columns: repeat(3, 42px); gap: 4px;
      margin-top: 5px; max-height: 142px;
    }
    .trade-pane .trade-item {
      position: relative; width: 42px; height: 42px; padding: 0;
      border: 1px solid var(--gp-frame); border-radius: 5px; background: var(--gp-sunken);
      color: var(--gp-text); font-size: 0.62rem; cursor: pointer;
    }
    .trade-pane .trade-item canvas { width: 100%; height: 100%; object-fit: contain; image-rendering: pixelated; }
    .trade-pane .trade-count { position: absolute; right: 2px; bottom: 1px; color: white; text-shadow: 0 1px #000; }
    .trade-pane .trade-empty { color: var(--gp-soft); padding: 12px 0; }
    .trade-pane .trade-actions { display: flex; justify-content: flex-end; margin-top: 10px; }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .trade-pane .trade-actions > * + * { margin-left: 8px; }
    .trade-pane .trade-actions button {
      min-height: 34px; padding: 0 14px; border: 1px solid var(--gp-frame); border-radius: 4px;
      background: var(--gp-raised); color: var(--gp-text); font: inherit; cursor: pointer;
    }
    .trade-pane .trade-actions .accept { border-color: #6d965c; background: #294326; }
    .trade-pane .trade-actions .accept:disabled { opacity: .45; cursor: default; }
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

  const parseOffer = (packet: InputPacket): TradeOffer => protocol.trade.parseOffer(packet);

  const closePane = (): void => {
    stopFading();
    stopDrag?.();
    stopDrag = null;
    pane?.remove();
    pane = null;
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
      pane.className = 'trade-pane';
      pane.setAttribute('role', 'dialog');
      pane.setAttribute('aria-label', 'Trade');
    } else {
      stopDrag?.();
      stopDrag = null;
      pane.replaceChildren();
    }
    const head = document.createElement('div');
    head.className = 'trade-head';
    head.textContent = 'Trade';
    const offers = document.createElement('div');
    offers.className = 'trade-offers';
    offers.append(renderOffer(own, false), renderOffer(counter, true));
    const actions = document.createElement('div');
    actions.className = 'trade-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => send(protocol.actions.buildCloseTrade()));
    const accept = document.createElement('button');
    accept.type = 'button';
    accept.className = 'accept';
    accept.textContent = 'Accept';
    accept.disabled = !own || !counter;
    accept.addEventListener('click', () => {
      accept.disabled = true;
      send(protocol.actions.buildAcceptTrade());
    });
    actions.append(cancel, accept);
    pane.append(head, offers, actions);
    if (isNew) parent.appendChild(pane);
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
