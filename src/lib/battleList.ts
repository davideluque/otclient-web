/**
 * Battle list — visible creatures with name + health bar, tap to
 * target. Pure component: the host supplies entries and receives tap
 * callbacks; the live binding owns world polling and the combat wire.
 */
import { keepInView, padInput, watchFade, wholeRows } from './ui/gamePanel';
import { isUprightPhone, rowFits, rowsLost, SWITCHES_LEFT, SWITCHES_PX } from './ui/phoneScreen';
import type { CreatureMarkers } from './net/common/types';
import { creatureMarkerLabel } from './creatureLabel';
import { pointerKey, watchPress, watchRelease } from './pressHold';
import { paneSlot } from './openPanes';
import { isBigScreen, isFinger } from './screenLayout';
import { onPress } from './ui/holdPress';

export interface BattleEntry extends CreatureMarkers {
  id: number;
  name: string;
  /** 0-100. */
  healthPercent: number;
  /** Highlighted as the engaged target. */
  targeted: boolean;
  /** The character follows it. */
  followed?: boolean;
  /** Dead or out of sight while the list is held: an empty row that cannot be pressed. */
  gone?: boolean;
}


/** Where a row was pressed, and with what; `pointer` while the finger is still down. */
export interface RowPress { by: 'finger' | 'mouse'; x: number; y: number; pointer?: number }

export interface BattleListOptions {
  onSelect(id: number, press: RowPress): void;
  /** Right-click or touch long-press on a row; returns true when something was shown. */
  onContext?(id: number, press: RowPress): boolean;
  /** The "Leave party" button, shown while setInParty(true). */
  onLeaveParty?: () => void;
  /** The shared-experience switch, shown while setSharedExpLabel(label). */
  onToggleSharedExp?: () => void;
  /** Called when the header \u2715 is tapped — the owner flips its open state. */
  onClose?: () => void;
  /** Fetch even the creatures beyond the compact list. */
  onWhole?: () => void;
}

export interface BattleListHandle {
  readonly el: HTMLElement;
  /** `still`: the list must not move now, so a new target comes into view with the next call without it. */
  setEntries(entries: BattleEntry[], all?: number, still?: boolean): void;
  setInParty(inParty: boolean): void;
  /** Label for the shared-experience switch; null hides it. */
  setSharedExpLabel(label: string | null): void;
  setVisible(visible: boolean): void;
  readonly visible: boolean;
  readonly whole: boolean;
  destroy(): void;
}

/** Health bar color bands, matching the nameplate convention. */
export function healthColor(percent: number): string {
  if (percent > 92) return '#00bc00';
  if (percent > 60) return '#50a150';
  if (percent > 30) return '#a1a100';
  if (percent > 8) return '#bf0a0a';
  return '#910f0f';
}

const STYLE_ID = 'battle-list-style';
const LONG_PRESS_MS = 500;
/** A list that has not moved for this long has come to rest. */
const REST_MS = 150;

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .battle-list {
      /* Its places are in ui/phone.css and tv/tv.css. */
      position: fixed; overflow: hidden;
      display: flex; flex-direction: column;
      background: var(--gp-surface); border: 1px solid var(--gp-frame);
      border-radius: calc(4*var(--px)); padding: calc(6*var(--px)); z-index: 30;
      font-family: var(--gp-font); font-weight: 500; font-feature-settings: "lnum","tnum"; font-size: 0.78rem; color: var(--gp-text);
    }
    .battle-list .leave-party, .battle-list .shared-exp {
      background: none; border: 1px solid var(--gp-frame); border-radius: calc(4*var(--px)); color: var(--gp-text);
      font-size: 0.76rem; padding: 3px calc(6*var(--px)); margin-bottom: 3px; cursor: pointer;
    }
    .battle-list .entries { position: relative; overflow-y: auto; min-height: 0; }
    .battle-list .more { margin-left: calc(2*var(--gp-u)); color: var(--gp-text); font-weight: 700; }
    /* Four creatures fit between the map and the hotkeys. */
    .pad-input .battle-list .entry { padding: calc(1*var(--gp-u)) calc(6*var(--gp-u)) calc(2*var(--gp-u)); line-height: 1.15; }
    .pad-input .battle-list .drag-handle { padding-bottom: calc(3*var(--gp-u)); }
    .pad-input .battle-list .drag-handle .spacer { display: none; }
    .battle-list .more[hidden], .battle-list .rest { display: none; }
    .battle-list .empty { color: var(--gp-soft); text-align: center; padding: calc(4*var(--px)) 0; }
    .battle-list .drag-handle {
      display: flex; justify-content: space-between; align-items: center;
      color: var(--gp-soft); padding: 1px 2px calc(5*var(--px));
      border-bottom: 1px solid var(--gp-divider); margin-bottom: 3px;
    }
    .battle-list .drag-handle button {
      background: none; border: none; color: var(--gp-soft); font-size: 0.92rem;
      padding: 0 2px; cursor: pointer; line-height: 1;
    }
    .pad-input .battle-list .drag-handle { justify-content: center; }
    .battle-list .battle-title { display: flex; align-items: center; justify-content: center; }
    .battle-count { display: none; white-space: pre; }
    .computer:not(.pad-input) .battle-count, .battle-list.whole .battle-count { display: inline; }
    .battle-list .drag-handle .spacer { width: calc(14*var(--px)); }
    .battle-list .entry, .battle-list .empty { font-size: inherit; }
    .tv-layout .battle-list { width: calc(170*var(--gp-u)); font-size: calc(18*var(--gp-u)); }
    .battle-list .entry {
      display: block; width: 100%; text-align: left;
      background: none; border: 1px solid transparent; border-radius: calc(4*var(--px));
      color: inherit; padding: calc(4*var(--px)) calc(6*var(--px)); cursor: pointer; line-height: 1.2;
    }
    .battle-list .entry.gone { visibility: hidden; }
    .battle-list .entry.targeted { border-color: #d9534f; background: rgba(217,83,79,0.12); }
    .battle-list .entry.followed { border-color: #3ddc4a; background: rgba(61,220,74,0.12); }
    /* One line for the name and its skull or shield: a row never changes its height. */
    .battle-list .entry .line { display: flex; }
    .battle-list .entry .name, .battle-list .entry .markers { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .battle-list .entry .name { flex: 1 1 auto; min-width: 45%; }
    /* A skull or shield can disappear while a pointer is held on the row. */
    .battle-list .entry .markers { flex: 0 1 auto; min-width: 0; margin-left: calc(4*var(--px)); pointer-events: none; }
    .battle-list .entry .bar {
      height: calc(4*var(--px)); border-radius: 2px; background: var(--gp-sunken);
      overflow: hidden; margin-top: 2px;
    }
    .battle-list .entry .bar .fill { height: 100%; }
  `;
  document.head.appendChild(style);
}

export function createBattleList(opts: BattleListOptions, parent: HTMLElement = document.body): BattleListHandle {
  ensureStyles();
  const el = document.createElement('div');
  el.className = 'battle-list';
  const dragHandle = document.createElement('div');
  dragHandle.className = 'drag-handle';
  const spacer = document.createElement('span');
  spacer.className = 'spacer gp-touch';
  const title = document.createElement('span');
  title.className = 'battle-title';
  title.textContent = 'Battle';
  const count = document.createElement('span');
  count.className = 'battle-count';
  title.append(count);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'gp-touch'; // A controller in use hides it.
  closeBtn.textContent = '\u2715';
  closeBtn.setAttribute('aria-label', 'Close battle list');
  closeBtn.addEventListener('click', () => { if (whole) setWhole(false); else opts.onClose?.(); });
  dragHandle.append(spacer, title, closeBtn);
  const entriesEl = document.createElement('div');
  entriesEl.className = 'entries gp-list';
  const stopFade = watchFade(entriesEl, () => countMore());
  let targetedId: number | null = null;
  /** All creatures around, also those beyond the longest list. */
  let total = 0;
  const leaveBtn = document.createElement('button');
  leaveBtn.type = 'button';
  leaveBtn.className = 'leave-party';
  leaveBtn.textContent = 'Leave party';
  leaveBtn.style.display = 'none';
  leaveBtn.addEventListener('click', () => opts.onLeaveParty?.());
  const sharedExpBtn = document.createElement('button');
  sharedExpBtn.type = 'button';
  sharedExpBtn.className = 'shared-exp';
  sharedExpBtn.style.display = 'none';
  sharedExpBtn.addEventListener('click', () => opts.onToggleSharedExp?.());
  const moreEl = document.createElement('span');
  moreEl.className = 'more';
  moreEl.hidden = true;
  dragHandle.append(moreEl);
  const restEl = document.createElement('button');
  restEl.type = 'button';
  restEl.className = 'rest';
  restEl.hidden = true;
  el.append(dragHandle, sharedExpBtn, leaveBtn, entriesEl, restEl);
  parent.appendChild(el);

  let visible = true;
  let whole = false, compactTop = 0;
  const slot = paneSlot(() => setWhole(false), 'whole-battle');
  const phone = () => !isBigScreen() && !padInput() && isFinger();
  onPress(restEl, () => {
    if (!restEl.hidden && phone()) {
      setWhole(true);
      opts.onWhole?.();
    }
  });

  function setWhole(open: boolean): void {
    if (whole === open) return;
    if (open) compactTop = entriesEl.scrollTop;
    whole = open;
    forgetPress();
    slot.set(open);
    el.classList.toggle('whole', open);
    entriesEl.scrollTop = open ? 0 : compactTop;
    countMore();
  }

  function createRow(id: number) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'entry';
    button.dataset['id'] = String(id);
    const name = document.createElement('span');
    name.className = 'name';
    const markers = document.createElement('span');
    markers.className = 'markers';
    const line = document.createElement('span');
    line.className = 'line';
    line.append(name);
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('div');
    fill.className = 'fill';
    bar.appendChild(fill);
    button.append(line, bar);
    return {button, line, name, markers, fill};
  }

  // A refresh can move another row under a held pointer. Remember which
  // creature the pointer went down on and select that one on release.
  let pressedId: number | null = null;
  let pressX = 0;
  let pressY = 0;
  let pressedBy: RowPress['by'] = 'mouse';
  let finger: number | undefined;
  // A pointer that travels further than this is a drag, not a tap.
  const DRAG_CANCEL_PX = 12;
  const entryId = (target: EventTarget | null): number | null => {
    const entry = target instanceof Element ? target.closest<HTMLElement>('.entry') : null;
    return entry && entry.parentElement === entriesEl ? Number(entry.dataset['id']) : null;
  };
  /** Who can still be chosen: not a creature whose row is only kept free. */
  const isThere = (id: number | null): id is number => id !== null && rows.get(id)?.button.classList.contains('gone') === false;
  // Only the first finger or button counts. What others do on the list meanwhile selects nothing.
  let first: number | null = null, othersClick = false;
  const others = new Set<number>();
  let pressedHere = false;
  const forgetPress = (): void => {
    pressedHere = false;
    first = pressedId = null;
    others.clear();
    othersClick = false;
    cancelLongPress();
  };
  // The opening finger (or one down when the phone turned) pressed nothing in the new place.
  el.addEventListener('pointerdown', () => { pressedHere = true; }, true);
  el.addEventListener('click', e => {
    if (whole && e.detail && !pressedHere) e.stopPropagation();
  }, true);
  const turned = () => { if (whole) forgetPress(); };
  window.addEventListener('resize', turned);
  const stopReleases = watchRelease((pointer) => {
    if (pointer === first) {
      first = null;
      othersClick = false; // Its click comes next.
    } else if (others.delete(pointer)) othersClick = true;
  }, forgetPress);
  /** False for a second pointer while the first is down. */
  const isFirst = (e: PointerEvent): boolean => first === null || first === pointerKey(e);
  entriesEl.addEventListener('pointerdown', (e) => {
    const pointer = pointerKey(e);
    if (!isFirst(e)) {
      others.add(pointer);
      e.stopImmediatePropagation(); // Nor does it start a long press.
      return;
    }
    first = pointer;
    others.delete(pointer);
    othersClick = false;
    pressedId = entryId(e.target);
    pressX = e.clientX;
    pressY = e.clientY;
    pressedBy = e.pointerType === 'touch' ? 'finger' : 'mouse';
    finger = pressedBy === 'finger' ? e.pointerId : undefined;
  });
  entriesEl.addEventListener('pointercancel', (e) => { if (isFirst(e)) pressedId = null; });

  // Context actions: right-click, or a touch long-press, on a row.
  let pressTimer: ReturnType<typeof setTimeout> | null = null;
  let longPressed = false;
  const cancelLongPress = (): void => {
    if (pressTimer !== null) clearTimeout(pressTimer);
    pressTimer = null;
  };
  if (opts.onContext) {
    entriesEl.addEventListener('contextmenu', (e) => {
      const id = entryId(e.target);
      if (!isThere(id)) return;
      e.preventDefault();
      if (longPressed || whole && !pressedHere) return; // Some phones send this for the same long press.
      cancelLongPress();
      const shown = opts.onContext?.(id, { by: pressedBy, x: e.clientX, y: e.clientY, pointer: finger }) === true;
      longPressed = shown && finger !== undefined;
    });
    entriesEl.addEventListener('pointerdown', (e) => {
      longPressed = false;
      if (e.pointerType !== 'touch') return;
      const id = entryId(e.target);
      if (id === null) return;
      cancelLongPress();
      pressTimer = setTimeout(() => {
        pressTimer = null;
        // Only a long-press that opened actions replaces the tap.
        longPressed = isThere(id) && opts.onContext?.(id, { by: 'finger', x: pressX, y: pressY, pointer: finger }) === true;
      }, LONG_PRESS_MS);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) {
      entriesEl.addEventListener(type, (e) => { if (isFirst(e)) cancelLongPress(); });
    }
  }

  entriesEl.addEventListener('click', (e) => {
    if (othersClick && e.detail > 0) { othersClick = false; return; }
    // A long-press already opened the context actions; do not also target.
    if (longPressed) { longPressed = false; pressedId = null; return; }
    // Keyboard and scripted clicks (detail 0) have no preceding press.
    const pressed = e.detail > 0 && pressedId !== null;
    const dragged = pressed && Math.hypot(e.clientX - pressX, e.clientY - pressY) > DRAG_CANCEL_PX;
    const id = dragged ? null : pressed ? pressedId : entryId(e.target);
    pressedId = null;
    if (isThere(id)) opts.onSelect(id, { by: e.detail > 0 ? pressedBy : 'mouse', x: e.clientX, y: e.clientY });
  });

  // A finger can stop anywhere. Once it is up and the list rests, whole rows are in view (on a phone only).
  const press = watchPress(entriesEl);
  let resting: ReturnType<typeof setTimeout> | undefined;
  const restSoon = (): void => {
    clearTimeout(resting);
    resting = setTimeout(() => {
      if (press.held) { restSoon(); return; }
      const row = entriesEl.querySelector<HTMLElement>('.entry');
      if (!row) return;
      const top = wholeRows(entriesEl, entriesEl.scrollTop, row.offsetHeight);
      if (Math.abs(top - entriesEl.scrollTop) > 1) entriesEl.scrollTop = top;
    }, REST_MS);
  };
  entriesEl.addEventListener('scroll', restSoon, { passive: true });

  const outOfView = (row: HTMLElement): boolean => {
    const list = entriesEl.getBoundingClientRect(), at = row.getBoundingClientRect();
    if (at.top < list.top || at.bottom > list.bottom) return true;
    // Half of the 3em fade is too faint to read (gamePanel.css).
    const faint = 1.5 * (parseFloat(getComputedStyle(entriesEl).fontSize) || 0), middle = at.top + at.height / 2;
    return entriesEl.scrollTop > 1 && middle < list.top + faint
      || entriesEl.scrollTop + entriesEl.clientHeight < entriesEl.scrollHeight - 1 && middle > list.bottom - faint;
  };
  const rows = new Map<number, ReturnType<typeof createRow>>();
  const empty = document.createElement('div');
  empty.className = 'empty';
  empty.textContent = 'No creatures';

  const setEntries = (entries: BattleEntry[], all = entries.length, still = false): void => {
    const visibleIds = new Set(entries.map(entry => entry.id));
    for (const [id, row] of rows) {
      if (!visibleIds.has(id)) {
        row.button.remove();
        rows.delete(id);
      }
    }
    total = all;
    if (whole && (!all || !phone())) setWhole(false);
    const label = ' · ' + total;
    if (count.textContent !== label) count.textContent = label;
    if (!entries.length) {
      moreEl.hidden = restEl.hidden = true;
      if (!empty.parentElement) entriesEl.appendChild(empty);
      return;
    }
    empty.remove();
    entries.forEach((entry, index) => {
      let row = rows.get(entry.id);
      if (!row) {
        row = createRow(entry.id);
        rows.set(entry.id, row);
      }
      const {button, line, name, markers, fill} = row;
      const current = entriesEl.children.item(index);
      if (current !== button) entriesEl.insertBefore(button, current);
      button.classList.toggle('gone', !!entry.gone);
      if (entry.gone) return; // It stays as large as it was.
      const label = entry.name || '???';
      if (name.textContent !== label) name.textContent = label;
      button.classList.toggle('targeted', entry.targeted);
      button.classList.toggle('followed', !!entry.followed);
      const markerLabel = creatureMarkerLabel(entry);
      if (markerLabel) {
        if (markers.textContent !== markerLabel) markers.textContent = markers.title = markerLabel;
        if (!markers.parentElement) line.append(markers);
      } else {
        markers.remove();
      }
      fill.style.width = `${Math.max(0, Math.min(100, entry.healthPercent))}%`;
      fill.style.background = healthColor(entry.healthPercent);
    });
    // A new target brings its row into view. A controller cannot scroll this list, so there the
    // row also comes back when the creatures around change places.
    const target = entries.find(entry => entry.targeted)?.id ?? null;
    if (target !== null && !still) {
      const row = rows.get(target)!.button;
      if (target !== targetedId || padInput() && outOfView(row)) keepInView(entriesEl, row);
    }
    if (!still) targetedId = target;
    countMore();
  };

  /** Says how many creatures are not in view: beside the title for a controller, which cannot scroll the list, and below the rows on a phone. */
  function countMore(): void {
    if (whole) {
      moreEl.hidden = restEl.hidden = true;
      // The open chat can take the room. With fewer than two rows the short list shows as much as this one.
      const row = rows.values().next().value?.button.offsetHeight ?? 0;
      if (entriesEl.clientHeight < Math.min(2, rows.size) * row) setWhole(false);
      return;
    }
    const expand = fitRows();
    const { scrollTop, clientHeight } = entriesEl;
    // Half a row is no row.
    const seen = [...rows.values()].filter(({ button }) => !button.classList.contains('gone') && button.offsetTop >= scrollTop - 1
      && button.offsetTop + button.offsetHeight <= scrollTop + clientHeight + 1).length;
    if (!expand) restEl.hidden = seen >= total;
    moreEl.hidden = !padInput() || restEl.hidden;
    const line = '+' + (total - seen);
    if (moreEl.textContent !== line) moreEl.textContent = line;
    const label = expand ? (total - seen) + ' more ›' : line;
    restEl.disabled = !expand;
    if (restEl.textContent !== label) restEl.textContent = label;
  }

  /** Is the rest a button that opens the whole list? On a phone the buttons of a party take the room of rows: the list never reaches the hotkeys or the chat (ui/phone.css). */
  function fitRows(): boolean {
    let expand = phone();
    // Only a phone has a number of rows.
    const most = Number(getComputedStyle(document.documentElement).getPropertyValue('--rows'));
    let value = '';
    el.classList.remove('tight'); // It hides a button that has to be measured.
    const root = document.documentElement;
    if (!el.offsetHeight || !(most > 0)) root.classList.remove(SWITCHES_LEFT);
    if (most > 0) {
      const height = ({ offsetHeight }: HTMLElement): number => offsetHeight && offsetHeight + 3; // With the gap below it.
      const leave = height(leaveBtn), shared = height(sharedExpBtn);
      // On an upright phone the two switches of the fight stand below the list, or at the left where even one row would have no room.
      if (el.offsetHeight) {
        const beside = root.classList.contains(SWITCHES_LEFT) ? SWITCHES_PX : 0;
        root.classList.toggle(SWITCHES_LEFT, !rowFits(parseFloat(getComputedStyle(el).maxHeight) - beside, leave + shared));
      }
      let room = parseFloat(getComputedStyle(el).maxHeight);
      // The inventory can stand directly below this list. Keep the way back to Battle clear.
      const inventory = expand && document.querySelector('.inventory-pane.open')?.getBoundingClientRect();
      if (inventory && inventory.height) room = Math.min(room, inventory.top - el.getBoundingClientRect().top - 4);
      const tight = shared > 0 && !rowFits(room, leave + shared);
      el.classList.toggle('tight', tight);
      const above = tight ? leave : leave + shared;
      let lost = rowsLost(most, room, above, expand);
      // A creature is worth more than the button. Upright the whole list has no more room than this one, and its head takes a row.
      if (expand && most - lost < (isUprightPhone() ? 3 : 2)) {
        expand = false;
        lost = rowsLost(most, room, above);
      }
      // Decide before reserving the last row, so an exact fit gets every row back.
      if (expand) {
        restEl.hidden = total <= most - lost;
        if (!restEl.hidden) lost++;
      }
      value = String(lost || '');
    }
    if (el.style.getPropertyValue('--rows-lost') !== value) el.style.setProperty('--rows-lost', value);
    return expand;
  }
  function showButton(button: HTMLElement, shown: boolean): void {
    const display = shown ? '' : 'none';
    if (button.style.display === display) return;
    button.style.display = display;
    countMore();
  }

  setEntries([]);

  return {
    el,
    setEntries,
    setInParty: (inParty) => showButton(leaveBtn, inParty),
    setSharedExpLabel: (label) => {
      if (label !== null && sharedExpBtn.textContent !== label) sharedExpBtn.textContent = label;
      showButton(sharedExpBtn, label !== null);
    },
    get visible() { return visible; },
    get whole() { return whole; },
    setVisible: (v) => {
      visible = v;
      // '' (not 'block') so the stylesheet's display:flex keeps clipping
      // the entries scroller — same pitfall as the skill pane.
      el.style.display = v ? '' : 'none';
      if (!v) { setWhole(false); forgetPress(); }
    },
    destroy: () => {
      slot.set(false);
      window.removeEventListener('resize', turned);
      stopFade();
      clearTimeout(resting);
      press.destroy();
      stopReleases();
      cancelLongPress();
      el.remove();
    },
  };
}
