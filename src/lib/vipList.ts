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
  /** Writes to somebody who is online. */
  onMessage?(name: string): void;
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
    .vip-list .card { width: calc(560*var(--gp-u)); }
    .vip-list .empty { padding: calc(16*var(--gp-u)) 0; color: var(--gp-soft); text-align: center; }
    .vip-list .row { display: flex; align-items: center; min-height: calc(46*var(--gp-u)); border-bottom: 1px solid var(--gp-divider); }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .vip-list .row > * + * { margin-left: calc(8*var(--px)); }
    .vip-list .row .dot {
      width: calc(9*var(--px)); height: calc(9*var(--px)); border-radius: 50%; flex-shrink: 0;
      background: #555;
    }
    .vip-list .row.online .dot { background: #00bc00; }
    .vip-list .row .name { flex: 1; min-width: 0; overflow-wrap: break-word; overflow-wrap: anywhere; }
    .vip-list .row.online .name { color: #fff; }
    .vip-list .row .message { display: flex; flex: 1; align-items: center; align-self: stretch; min-width: 0; padding: 0; background: none; border: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .vip-list .row .message .what { flex: none; margin-left: calc(8*var(--px)); color: var(--gp-soft); }
    .vip-list .row .remove { flex: none; padding: 2px calc(10*var(--px)); background: none; border: none; color: var(--gp-soft); }
    :where(html:not(.pad-input)) .vip-list .row .remove:hover { color: #fff; }
    .vip-list .add-row { display: flex; flex: none; padding-top: calc(10*var(--gp-u)); }
    .vip-list .add-row input { flex: 1; margin-right: calc(8*var(--px)); }
  `;
  document.head.appendChild(style);
}

export function createVipList(opts: VipListOptions, parent: HTMLElement = document.body): VipListHandle {
  ensureStyles();
  const el = document.createElement('div');
  el.className = 'vip-list gp-shade';
  el.innerHTML = `
    <div class="card gp-panel gp-card">
      <div class="head gp-head"><h2 class="gp-title">VIP</h2><button type="button" class="gp-close" aria-label="Close">✕</button></div>
      <div class="rows gp-list"></div>
      <div class="add-row">
        <input type="text" class="gp-field" placeholder="Add player by name..." autocomplete="off" maxlength="32" />
        <button type="button" class="gp-button">Add</button>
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
      if (entry.online && opts.onMessage) {
        const message = document.createElement('button');
        message.type = 'button';
        message.className = 'message';
        const what = document.createElement('span');
        what.className = 'what';
        what.textContent = 'Message';
        message.append(name, what);
        message.addEventListener('click', () => opts.onMessage?.(entry.name));
        row.append(dot, message, remove);
      } else row.append(dot, name, remove);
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
