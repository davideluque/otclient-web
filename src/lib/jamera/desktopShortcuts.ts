import { characterHotkeys } from '../gamepad/characterHotkeys';
import { fixedKey, keyLabel, placeOf, ringNumber, type Layout } from '../keyMap';
import { isSyntheticBack } from '../syntheticBack';
import { behindWindow, closeLargeWindow, covered, takesEscape, takesKeys } from '../typing';
import { closeLastPane } from '../openPanes';
import { hasChatStrip, stripField } from '../ui/chatStrip';
import { dealtWith, inATab, keyboardLayout, TAB_KEEPS } from './gameKeys';
import { classicControls } from '../ui/mouseRules';

const { keys } = characterHotkeys;

/** A number presses a round button. Fixed walks and turns belong to keyboard.ts. */
export function shortcutFor(place: string, repeat = false, editing = false) {
  if (!place || repeat || editing) return null;
  const fixed = fixedKey(place, keys.mac);
  if (fixed) return ['chat', 'stay', 'help', 'stop'].includes(fixed) ? fixed : null;
  return ringNumber(place) ?? (keys.binding(place) || null);
}

interface DesktopHotkeys {
  press(binding: string, held: boolean): void;
  set?(): number;
  cooldown?(binding: string): number;
}

const descriptions = [
  ['action:next-set', 'Next set of hotkeys'], ['action:attack', 'Attack the next monster'],
  ['action:loot-nearby', 'Loot nearby'], ['action:inventory', 'Open and close your inventory'], ['action:map', 'Open the large map'],
];

const MOUSE = {
  today: 'Click   Walk, use, open or close, attack, talk\nRight-click   Menu of a tile or an item\nCtrl or Cmd + click   Open a bag in a new window',
  classic: 'Click   Walk there\nRight-click   Use, open or close, attack, talk\nCtrl or Cmd + click   Menu of a tile or an item',
};

export function bindDesktopShortcuts(hotkey: (number: number) => void, chat: () => void, stop: () => void = () => {}, game?: DesktopHotkeys) {
  const set = () => game?.set?.() ?? 0;
  const held = new Map<string, { place: string; binding: string; ring?: number }>();
  function repeat() {
    const field = document.activeElement;
    for (const [code, { place, binding, ring }] of held) {
      const strip = /^F[1-6]$/.test(place) && stripField(field);
      if (takesKeys(strip ? field.parentElement : field) || ring !== undefined && ring !== set()
        || keys.binding(place, set()) !== binding || !keys.repeats(place, set())) {
        held.delete(code);
      } else if ((game?.cooldown?.(binding) ?? 0) <= performance.now()) game?.press(binding, true);
    }
  }
  const timer = setInterval(repeat, 100);
  function blur() { held.clear(); spaceHeld = false; }
  let help: HTMLDialogElement | null = null;
  /** The player went to a button with Tab, and not with the mouse: then Space presses it. */
  let tabbed = false, spaceHeld = false;
  function pointerdown(event: PointerEvent) {
    tabbed = false;
    const field = document.activeElement;
    if (event.target instanceof HTMLCanvasElement && stripField(field)) field.blur();
  }
  /** Firefox presses a button when Space is let go, whatever became of the press. */
  function keyup(e: KeyboardEvent) {
    held.delete(e.code);
    if (e.code !== 'Space' || !spaceHeld) return;
    spaceHeld = false;
    e.preventDefault();
  }
  function close() { help?.remove(); help = null; }
  function keydown(e: KeyboardEvent) {
    // On a Mac a key released while Cmd is down can lose its keyup.
    if (e.metaKey || e.key === 'Meta') held.clear();
    if (e.code === 'Tab') tabbed = true;
    // Held, it goes on being the press it was: no scrolling, and no button.
    if (e.code === 'Space' && e.repeat && spaceHeld) { e.preventDefault(); return; }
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
    if ((e.code === 'Space' || e.key === 'Enter') && behindWindow(el)) { spaceHeld = e.code === 'Space'; e.preventDefault(); return; }
    // Settings leave the focus on the menu button. Enter is the chat's there, unless the player went to it with Tab.
    const left = !tabbed && !!el?.closest('.game-menu-btn,.quick-chat.strip button') && document.documentElement.classList.contains('computer') && !document.querySelector('.game-menu-pane.open');
    // Only the strip gives its function keys to the game. A window over it still takes them.
    const place = placeOf(e);
    const casting = /^F[1-6]$/.test(place) && stripField(el) && el === document.activeElement;
    const editing = e.code === 'Escape' ? takesEscape(el) : takesKeys(casting ? el.parentElement : el);
    const action = shortcutFor(place, false, e.isComposing || editing);
    // Escape belongs to an open sheet first; it only stops combat on a bare game screen.
    if (action === 'stop' && (e.defaultPrevented || isSyntheticBack(e) || document.querySelector('.action-sheet-backdrop'))) return;
    if (action === null || help || dealtWith(e) || ((action === 'chat' || action === 'stay') && !left && el?.closest('button,a'))) return;
    if (action === 'stay' && !hasChatStrip()) return;
    const binding = typeof action === 'number' ? keys.binding(place, set()) : action;
    if (['action:attack', 'action:next', 'action:inventory', 'action:map'].includes(binding) && document.querySelector('.game-menu-pane.open,.vip-list.open')) return;
    if (e.code === 'Space') {
      if (tabbed && el?.closest('button,a,[tabindex]')) return;
      spaceHeld = true;
    }
    e.preventDefault();
    if (e.repeat) return;
    if (keys.repeats(place, set())) {
      const ring = typeof action === 'number' && action < 6 ? set() : undefined;
      held.set(e.code, { place, binding, ring });
    }
    if (typeof action === 'number') hotkey(action);
    else if (action === 'stop') stop();
    else if (action === 'chat') chat();
    else if (action === 'stay') document.querySelector<HTMLButtonElement>('.quick-chat.strip.open .strip-mode')?.click();
    else if (action !== 'help') game?.press(action, false);
    else {
      help = document.createElement('dialog');
      help.setAttribute('aria-label','Keyboard controls');
      help.className = 'gp-panel keyboard-controls';
      help.style.cssText = 'z-index:75;margin:0;bottom:auto;right:auto;top:50%;left:50%;transform:translate(-50%,-50%)';
      const heading = document.createElement('strong');
      heading.className = 'gp-title';
      heading.textContent = 'Keyboard controls';
      const list = document.createElement('p');
      list.style.whiteSpace = 'pre-wrap';
      const strip = hasChatStrip();
      const chatKeys = strip ? 'Enter   Write in chat, then send and play\nShift + Enter   Keep chatting after sending, or return to play\nEsc   Keep draft, close window or stop talking, attacking, walking'
        : 'Enter   Open chat\nEsc   Close what is open, or stop talking, attacking, walking';
      const lines = 'Arrows or W A S D   Walk\nQ E Z C   Walk diagonally (numpad 7 9 1 3 too)\nShift + W A S D   Turn in place (Ctrl or Cmd + arrow too)\n' + MOUSE[classicControls() ? 'classic' : 'today'] + '\nShift + click   Look (Alt + click: attack)\nDrag   Move the whole pile (Shift: one, Ctrl or Cmd: ask)\n1–6   ' + (strip ? 'Your hotkeys (F1–F6 work while writing too)' : 'Your hotkeys, as on the round buttons (F1–F6 too)') + '\nShift + 1–6   The hotkeys of the second set';
      function show(layout?: Layout) {
        list.replaceChildren();
        function add(line: string, beside = false) {
          const [key, does] = line.split('   '), name = document.createElement('b');
          name.style.cssText = 'color:var(--gp-gold);margin-right:.5em';
          name.textContent = key;
          list.append(beside ? '    ' : list.childNodes.length ? '\n' : '', name, '   ' + does);
        }
        for (const line of lines.split('\n')) add(line);
        for (const [id, does] of descriptions) {
          const place = keys.find(id, set());
          if (place) add(keyLabel(place, layout) + '   ' + does, id === 'action:map' && !!keys.find('action:inventory', set()));
        }
        for (const line of chatKeys.split('\n')) add(line);
        add('F10   Show controls');
      }
      show();
      void keyboardLayout().then(layout => { if (layout && list.isConnected) show(layout); });
      const done = document.createElement('button');
      done.className = 'gp-button';
      done.textContent = 'Close';
      done.onclick = close;
      const browser = document.createElement('p');
      browser.style.cssText = 'margin:calc(10*var(--gp-u)) 0 calc(14*var(--gp-u));opacity:.8';
      browser.textContent = TAB_KEEPS;
      help.append(heading,list,...inATab() ? [browser] : [],done);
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
  window.addEventListener('blur',blur);
  window.addEventListener('keydown',keydown);
  window.addEventListener('keyup',keyup);
  window.addEventListener('pointerdown',pointerdown,true);
  return () => {
    clearInterval(timer);
    window.removeEventListener('blur',blur);
    window.removeEventListener('keydown',keydown);
    window.removeEventListener('keyup',keyup);
    window.removeEventListener('pointerdown',pointerdown,true);
    close();
  };
}
