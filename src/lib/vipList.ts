/**
 * VIP list — friends with online status (menu → VIP). Pure component:
 * entries in, add/remove intents out; the binding owns the wire.
 */
import { watchFade } from './ui/gamePanel';
import { makeDraggable } from './draggable';

export interface VipEntry {
  guid: number;
  name: string;
  online: boolean;
}

export interface VipListOptions {
  onAdd(name: string): void;
  onRemove(guid: number): void;
}

export interface VipListHandle {
  readonly el: HTMLElement;
  setEntries(entries: VipEntry[]): void;
  open(): void;
  close(): void;
  destroy(): void;
}

const STYLE_ID = 'vip-list-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .vip-list {
      position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 60;
      display: none; align-items: center; justify-content: center;
      background: rgba(0,0,0,0.55); font-family: var(--gp-font); font-weight: 500; font-feature-settings: "lnum","tnum";
    }
    .vip-list.open { display: flex; }
    .vip-list .card {
      width: min(92vw, 360px); max-height: min(70vh, 480px);
      background: var(--gp-surface); color: var(--gp-text);
      border: 1px solid var(--gp-frame); border-radius: 4px;
      display: flex; flex-direction: column; overflow: hidden;
    }
    .vip-list .head {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 14px; border-bottom: 1px solid var(--gp-divider); font-size: 1.15rem; font-weight: 700; color: var(--gp-gold); font-family: var(--gp-title-font);
    }
    .vip-list .head button {
      background: none; border: none; color: var(--gp-soft); font-size: 1rem;
      cursor: pointer; padding: 2px 6px;
    }
    .vip-list .rows { padding: 6px 10px; }
    .vip-list .empty { color: var(--gp-soft); text-align: center; padding: 14px 0; font-size: 0.95rem; }
    .vip-list .row {
      display: flex; align-items: center;
      padding: 7px 4px; border-bottom: 1px solid var(--gp-divider);
      font-size: 0.92rem;
    }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .vip-list .row > * + * { margin-left: 8px; }
    .vip-list .row .dot {
      width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0;
      background: #555;
    }
    .vip-list .row.online .dot { background: #00bc00; }
    .vip-list .row .name { flex: 1; min-width: 0; overflow-wrap: break-word; overflow-wrap: anywhere; }
    .vip-list .row.online .name { color: #fff; }
    .vip-list .row .remove {
      flex: none; background: none; border: none; color: var(--gp-soft); cursor: pointer;
      font-size: 0.95rem; padding: 2px 6px;
    }
    .vip-list .row .remove:hover { color: #fff; }
    .vip-list .add-row {
      display: flex; padding: 8px 10px; border-top: 1px solid var(--gp-divider);
    }
    .vip-list .add-row > * + * { margin-left: 6px; }
    .vip-list .add-row input {
      flex: 1; background: var(--gp-sunken); color: var(--gp-text); border: 1px solid var(--gp-frame);
      border-radius: 4px; padding: 8px 10px;
      font-size: 16px; /* iOS focus auto-zoom floor */
      outline: none;
    }
    .vip-list .add-row button {
      font-size: 0.95rem;
      background: var(--gp-raised); color: #fff; border: 1px solid var(--gp-frame);
      border-radius: 4px; padding: 8px 14px; cursor: pointer;
    }
  `;
  document.head.appendChild(style);
}

export function createVipList(opts: VipListOptions, parent: HTMLElement = document.body): VipListHandle {
  ensureStyles();
  const el = document.createElement('div');
  el.className = 'vip-list';
  el.innerHTML = `
    <div class="card">
      <div class="head"><span>VIP</span><button type="button" aria-label="Close">✕</button></div>
      <div class="rows gp-list"></div>
      <div class="add-row">
        <input type="text" placeholder="Add player by name..." autocomplete="off" maxlength="32" />
        <button type="button">Add</button>
      </div>
    </div>
  `;
  parent.appendChild(el);

  const card = el.querySelector('.card') as HTMLElement;
  const head = el.querySelector('.head') as HTMLElement;
  const stopDragging = makeDraggable(card, head);

  const rowsEl = el.querySelector('.rows') as HTMLElement;
  const stopFade = watchFade(rowsEl);
  const inputEl = el.querySelector('.add-row input') as HTMLInputElement;
  const addBtn = el.querySelector('.add-row button') as HTMLButtonElement;

  const setEntries = (entries: VipEntry[]): void => {
    rowsEl.replaceChildren();
    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'No VIPs yet — add a player below.';
      rowsEl.appendChild(empty);
      return;
    }
    const sorted = [...entries].sort((a, b) =>
      Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
    for (const entry of sorted) {
      const row = document.createElement('div');
      row.className = 'row' + (entry.online ? ' online' : '');
      const dot = document.createElement('span');
      dot.className = 'dot';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = entry.name; // textContent: names are player-controlled
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '✕';
      remove.setAttribute('aria-label', `Remove ${entry.name}`);
      remove.addEventListener('click', () => opts.onRemove(entry.guid));
      row.append(dot, name, remove);
      rowsEl.appendChild(row);
    }
  };

  const add = (): void => {
    const name = inputEl.value.trim();
    if (!name) return;
    inputEl.value = '';
    opts.onAdd(name);
  };
  addBtn.addEventListener('click', add);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') add();
  });

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault(); // consumed: the Escape-to-stop shortcut must not also fire
    close();
  };
  const open = (): void => {
    el.classList.add('open');
    document.addEventListener('keydown', onKeyDown);
  };
  const close = (): void => {
    el.classList.remove('open');
    document.removeEventListener('keydown', onKeyDown);
  };
  (el.querySelector('.head button') as HTMLButtonElement).addEventListener('click', close);
  el.addEventListener('click', (e) => {
    if (e.target === el) close();
  });

  setEntries([]);

  return {
    el,
    setEntries,
    open,
    close,
    destroy: () => {
      document.removeEventListener('keydown', onKeyDown);
      stopFade();
      stopDragging();
      el.remove();
    },
  };
}
