import { isSyntheticBack } from '../syntheticBack';
import { behindWindow, closeLargeWindow, covered, takesEscape, takesKeys } from '../typing';
import { closeLastPane } from '../openPanes';
import { hasChatStrip, stripField } from '../ui/chatStrip';
import { dealtWith, inATab, TAB_KEEPS } from './gameKeys';
import { classicControls } from '../ui/mouseRules';

/** What a key does. A number is a hotkey: 0 to 5 in the set on screen, 6 to 11 in the second one. */
export function shortcutFor(code: string, command: boolean, repeat: boolean, editing: boolean, shift = false, alt = false) {
  if (command || repeat || editing) return null;
  if (alt) return code === 'KeyQ' && !shift ? 'loot-nearby' : null;
  if (shift && code === 'Enter') return 'stay';
  // Shift and not Ctrl, Cmd or Alt: browsers change tabs with those and a number.
  if (shift) return /^Digit[1-6]$/.test(code) ? Number(code[5]) + 5 : null;
  switch (code) {
    // The number row by its place on the keyboard: without Shift a French one types & é " there.
    case 'Digit1': case 'Digit2': case 'Digit3': case 'Digit4': case 'Digit5': case 'Digit6':
    case 'F1': case 'F2': case 'F3': case 'F4': case 'F5': case 'F6': return Number(code.slice(-1)) - 1;
    case 'KeyR': return 'set';
    case 'Space': return 'target';
    case 'KeyI': return 'inventory';
    case 'KeyM': return 'map';
    case 'Enter': return 'chat';
    case 'F10': return 'help';
    case 'Escape': return 'stop';
    default: return null;
  }
}

const MOUSE = {
  today: 'Click   Walk, use, open or close, attack, talk\nRight-click   Menu of a tile or an item\nCtrl or Cmd + click   Open a bag in a new window',
  classic: 'Click   Walk there\nRight-click   Use, open or close, attack, talk\nCtrl or Cmd + click   Menu of a tile or an item',
};

export function bindDesktopShortcuts(hotkey: (number: number) => void, chat: () => void, stop: () => void = () => {}, nextSet: () => void = () => {}, nextMonster: () => void = () => {},
  inventory: () => void = () => {}, map: () => void = () => {}, lootNearby: () => void = () => {}) {
  let help: HTMLDialogElement | null = null;
  /** The player went to a button with Tab, and not with the mouse: then Space presses it. */
  let tabbed = false, attacked = false;
  function pointerdown(event: PointerEvent) {
    tabbed = false;
    const field = document.activeElement;
    if (event.target instanceof HTMLCanvasElement && stripField(field)) field.blur();
  }
  /** Firefox presses a button when Space is let go, whatever became of the press. */
  function keyup(e: KeyboardEvent) {
    if (e.code !== 'Space' || !attacked) return;
    attacked = false;
    e.preventDefault();
  }
  function close() { help?.remove(); help = null; }
  function keydown(e: KeyboardEvent) {
    if (e.code === 'Tab') tabbed = true;
    // Held, it goes on being the press it was: no scrolling, and no button.
    if (e.code === 'Space' && e.repeat && attacked) { e.preventDefault(); return; }
    if (help && (e.code === 'Escape' || e.code === 'F10')) {
      e.preventDefault();
      if (!e.repeat) close();
      return;
    }
    // The Hotkeys page and its choices go one step back. With a controller the game has done it before this is asked.
    if (e.code === 'Escape' && !(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing || e.defaultPrevented) && !isSyntheticBack(e)) {
      const pages = document.querySelectorAll('[data-pad-dialog]');
      const step = pages[pages.length - 1]?.querySelector<HTMLElement>('[data-pad-back],button[aria-label^="Close" i]');
      if (step && !document.querySelector('dialog[open],.death-dialog,.action-sheet-backdrop')) { e.preventDefault(); if (!e.repeat) step.click(); return; }
    }
    // First the large window on top, then always the pane that was opened last. From wherever the focus is: also from a
    // field or a button of another pane, and Safari on a Mac leaves it outside the window.
    if (e.code === 'Escape' && !(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.repeat || e.isComposing || e.defaultPrevented)
      && !isSyntheticBack(e) && !covered() && (closeLargeWindow() || closeLastPane())) { e.preventDefault(); return; }
    const el = e.target instanceof HTMLElement ? e.target : null;
    // Nor does a button of the game that still has the focus hear Space or Enter behind an open window.
    if ((e.code === 'Space' || e.key === 'Enter') && behindWindow(el)) { attacked = e.code === 'Space'; e.preventDefault(); return; }
    // Settings leave the focus on the menu button. Enter is the chat's there, unless the player went to it with Tab.
    const left = !tabbed && !!el?.closest('.game-menu-btn,.quick-chat.strip button') && document.documentElement.classList.contains('computer') && !document.querySelector('.game-menu-pane.open');
    // Only the strip gives its function keys to the game. A window over it still takes them.
    const casting = /^F[1-6]$/.test(e.code) && stripField(el) && el === document.activeElement;
    const editing = e.code === 'Escape' ? takesEscape(el) : takesKeys(casting ? el.parentElement : el);
    const action = shortcutFor(e.code,e.ctrlKey || e.metaKey,e.repeat && !casting,e.isComposing || editing,e.shiftKey,e.altKey);
    // Escape belongs to an open sheet first; it only stops combat on a bare game screen.
    if (action === 'stop' && (e.defaultPrevented || isSyntheticBack(e) || document.querySelector('.action-sheet-backdrop'))) return;
    if (action === null || help || dealtWith(e) || ((action === 'chat' || action === 'stay') && !left && el?.closest('button,a'))) return;
    if (action === 'stay' && !hasChatStrip()) return;
    // Nobody attacks from the menu or the list of friends, or opens something beside them.
    if ((action === 'target' || action === 'inventory' || action === 'map') && document.querySelector('.game-menu-pane.open,.vip-list.open')) return;
    if (action === 'target') {
      if (tabbed && el?.closest('button,a,[tabindex]')) return;
      attacked = true;
    }
    e.preventDefault();
    if (e.repeat) return; // A held function key in the field must not reach the browser either.
    if (typeof action === 'number') hotkey(action);
    else if (action === 'set') nextSet();
    else if (action === 'stop') stop();
    else if (action === 'target') nextMonster();
    else if (action === 'loot-nearby') lootNearby();
    else if (action === 'inventory') inventory();
    else if (action === 'map') map();
    else if (action === 'chat') chat();
    else if (action === 'stay') document.querySelector<HTMLButtonElement>('.quick-chat.strip.open .strip-mode')?.click();
    else {
      help = document.createElement('dialog');
      help.setAttribute('aria-label','Keyboard controls');
      help.className = 'gp-panel keyboard-controls';
      help.style.cssText = 'z-index:75;margin:0;bottom:auto;right:auto;top:50%;left:50%;transform:translate(-50%,-50%)';
      const heading = document.createElement('strong');
      heading.className = 'gp-title';
      heading.textContent = 'Keyboard controls';
      const keys = document.createElement('p');
      keys.style.whiteSpace = 'pre-wrap';
      const strip = hasChatStrip();
      const chatKeys = strip ? 'Enter   Write in chat, then send and play\nShift + Enter   Keep chatting after sending, or return to play\nEsc   Keep draft, close window or stop talking, attacking, walking'
        : 'Enter   Open chat\nEsc   Close what is open, or stop talking, attacking, walking';
      const lines = 'Arrows or W A S D   Walk\nQ E Z C   Walk diagonally (numpad 7 9 1 3 too)\nShift + W A S D   Turn in place (Ctrl or Cmd + arrow too)\n' + MOUSE[classicControls() ? 'classic' : 'today'] + '\nShift + click   Look (Alt + click: attack)\nDrag   Move the whole pile (Shift: one, Ctrl or Cmd: ask)\n1–6   ' + (strip ? 'Your hotkeys (F1–F6 work while writing too)' : 'Your hotkeys, as on the round buttons (F1–F6 too)') + '\nShift + 1–6   The hotkeys of the second set\nR   Next set of hotkeys\nSpace   Attack the next monster\nAlt + Q   Loot nearby (Option + Q on Mac)\nI   Open and close your inventory\nM   Open the large map\n' + chatKeys + '\nF10   Show controls';
      lines.split('\n').forEach((line, i) => {
        const [key, does] = line.split('   '), name = document.createElement('b');
        name.style.cssText = 'color:var(--gp-gold);margin-right:.5em';
        name.textContent = key;
        keys.append(key === 'M' ? '    ' : i ? '\n' : '', name, '   ' + does);
      });
      const done = document.createElement('button');
      done.className = 'gp-button';
      done.textContent = 'Close';
      done.onclick = close;
      const browser = document.createElement('p');
      browser.style.cssText = 'margin:calc(10*var(--gp-u)) 0 calc(14*var(--gp-u));opacity:.8';
      browser.textContent = TAB_KEEPS;
      help.append(heading,keys,...inATab() ? [browser] : [],done);
      document.body.appendChild(help);
      help.addEventListener('keydown', event => {
        // Let the focused button activate normally while keeping game input here.
        event.stopPropagation();
        if (event.code === 'Escape' || event.code === 'F10') keydown(event);
      });
      help.addEventListener('cancel',close);
      help.showModal();
      done.focus();
    }
  }
  window.addEventListener('keydown',keydown);
  window.addEventListener('keyup',keyup);
  window.addEventListener('pointerdown',pointerdown,true);
  return () => {
    window.removeEventListener('keydown',keydown);
    window.removeEventListener('keyup',keyup);
    window.removeEventListener('pointerdown',pointerdown,true);
    close();
  };
}
