import { isSyntheticBack } from '../syntheticBack';
import { takesKeys } from '../typing';
import { topSurface } from '../ui/openWindows';

/** What a key does. A number is a hotkey: 0 to 5 in the set on screen, 6 to 11 in the second one. */
export function shortcutFor(code: string, modified: boolean, repeat: boolean, editing: boolean, shift = false) {
  if (modified || repeat || editing) return null;
  // Shift and not Ctrl, Cmd or Alt: browsers change tabs with those and a number.
  if (shift) return /^Digit[1-6]$/.test(code) ? Number(code[5]) + 5 : null;
  switch (code) {
    // The number row by its place on the keyboard: without Shift a French one types & é " there.
    case 'Digit1': case 'Digit2': case 'Digit3': case 'Digit4': case 'Digit5': case 'Digit6':
    case 'F1': case 'F2': case 'F3': case 'F4': case 'F5': case 'F6': return Number(code.slice(-1)) - 1;
    case 'KeyQ': return 'set';
    case 'KeyE': return 'target';
    case 'KeyI': return 'inventory';
    case 'KeyM': return 'map';
    case 'Enter': return 'chat';
    case 'F10': return 'help';
    case 'Escape': return 'stop';
    default: return null;
  }
}

/** What one key opens or does, besides hotkeys, chat and stop. */
export interface MoreShortcuts { target(): void; inventory(): void; map(): void }

export function bindDesktopShortcuts(hotkey: (number: number) => void, chat: () => void, stop: () => void = () => {}, nextSet: () => void = () => {}, more?: MoreShortcuts) {
  let help: HTMLDialogElement | null = null;
  function close() { help?.remove(); help = null; }
  function keydown(e: KeyboardEvent) {
    if (help && (e.code === 'Escape' || e.code === 'F10')) {
      e.preventDefault();
      if (!e.repeat) close();
      return;
    }
    const el = e.target instanceof HTMLElement ? e.target : null;
    const action = shortcutFor(e.code,e.ctrlKey || e.altKey || e.metaKey,e.repeat,takesKeys(el),e.shiftKey);
    // Escape belongs to an open sheet first; it only stops combat on a bare game screen.
    if (action === 'stop' && (e.defaultPrevented || isSyntheticBack(e) || document.querySelector('.action-sheet-backdrop'))) return;
    if (action === null || help || e.defaultPrevented || (action === 'chat' && el?.closest('button,a'))) return;
    // Nobody attacks from the menu or the list of friends. Beside a shop one can be attacked, so there E still helps.
    if ((action === 'target' || action === 'inventory' || action === 'map') && topSurface()?.matches('.game-menu-pane,.vip-list')) return;
    e.preventDefault();
    if (typeof action === 'number') hotkey(action);
    else if (action === 'set') nextSet();
    else if (action === 'stop') stop();
    else if (action === 'chat') chat();
    else if (action !== 'help') more?.[action]();
    else {
      help = document.createElement('dialog');
      help.setAttribute('aria-label','Keyboard controls');
      help.className = 'gp-panel';
      help.style.cssText = 'z-index:75;margin:0;bottom:auto;right:auto;top:20%;left:50%;transform:translateX(-50%)';
      const heading = document.createElement('strong');
      heading.className = 'gp-title';
      heading.textContent = 'Keyboard controls';
      const keys = document.createElement('p');
      keys.style.whiteSpace = 'pre-line';
      keys.textContent = 'Arrows or WASD   Walk\nNumpad   Walk, with 7 9 1 3 diagonally\nCtrl + arrow   Turn in place\nRight-click   Menu of a tile, Look first\nShift + click   Look at once\n1–6   Your hotkeys, as on the round buttons (F1–F6 too)\nShift + 1–6   The hotkeys of the second set\nQ   Next set of hotkeys\nE   Attack the next monster\nI   Inventory\nM   Large map\nEnter   Open chat\nEsc   Stop attacking, following and walking\nF10   Show controls';
      const done = document.createElement('button');
      done.className = 'gp-button';
      done.textContent = 'Close';
      done.onclick = close;
      help.append(heading,keys,done);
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
  return () => { window.removeEventListener('keydown',keydown); close(); };
}
