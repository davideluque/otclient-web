/**
 * VIP list — friends with online status (menu → VIP). Pure component:
 * entries in, add/remove intents out; the binding owns the wire.
 */
import { watchFade } from './ui/gamePanel';
import { makeDraggable } from './draggable';
import { ignoredPlayers, ignorePlayer, onIgnoredPlayersChanged } from './deviceSettings';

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
      <div class="gp-list">
        <div class="rows"></div>
        <div class="ignored"></div>
      </div>
      <div class="add-row">
        <input type="text" class="gp-field" placeholder="Add player by name..." autocomplete="off" maxlength="32" />
        <button type="button" class="gp-button">Add</button>
      </div>
    </div>
  `;
  parent.appendChild(el);

  const card = el.querySelector('.card') as HTMLElement;
  const head = el.querySelector('.head') as HTMLElement;
  const stopDragging = makeDraggable(card, head, 'friends');

  const rowsEl = el.querySelector('.rows') as HTMLElement;
  const stopFade = watchFade(el.querySelector<HTMLElement>('.gp-list')!);
  const ignored = el.querySelector<HTMLElement>('.ignored')!;
  const showIgnored = (): void => {
    const names = ignoredPlayers();
    ignored.replaceChildren();
    if (!names.length) return;
    const title = document.createElement('h3');
    title.className = 'gp-title';
    title.textContent = 'Ignored players';
    ignored.append(title);
    for (const player of names) {
      const row = document.createElement('div'), name = document.createElement('span'), stop = document.createElement('button');
      row.className = 'row';
      name.className = 'name';
      name.textContent = player;
      stop.type = 'button';
      stop.className = 'gp-button';
      stop.textContent = 'Stop ignoring';
      stop.setAttribute('aria-label', 'Stop ignoring ' + player);
      stop.onclick = () => ignorePlayer(player, false);
      row.append(name, stop);
      ignored.append(row);
    }
  };
  // The strip stays usable while this window is open.
  const stopIgnored = onIgnoredPlayersChanged(showIgnored);
  showIgnored();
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
    // The Hotkeys page can be opened over this list with a hotkey: that one goes first. And one press closes one thing.
    if (e.key !== 'Escape' || e.repeat || document.querySelector('[data-pad-dialog],.action-sheet-backdrop')) return;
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
      stopIgnored();
      document.removeEventListener('keydown', onKeyDown);
      stopFade();
      stopDragging();
      el.remove();
    },
  };
}
