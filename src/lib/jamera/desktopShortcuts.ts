import { isSyntheticBack } from '../syntheticBack';

export function shortcutFor(code: string, modified: boolean, repeat: boolean, editing: boolean) {
  if (modified || repeat || editing) return null;
  switch (code) {
    case 'F1': return 0;
    case 'F2': return 1;
    case 'F3': return 2;
    case 'Enter': return 'chat';
    case 'F10': return 'help';
    case 'Escape': return 'stop';
    default: return null;
  }
}

export function bindDesktopShortcuts(cast: (slot: number) => void, chat: () => void, stop: () => void = () => {}) {
  let help: HTMLDialogElement | null = null;
  function close() { help?.remove(); help = null; }
  function keydown(e: KeyboardEvent) {
    if (help && (e.code === 'Escape' || e.code === 'F10')) {
      e.preventDefault();
      if (!e.repeat) close();
      return;
    }
    const el = e.target instanceof HTMLElement ? e.target : null;
    const editing = !!el && (el.isContentEditable || el.matches('textarea,input,select') || !!el.closest('dialog,[role="dialog"]'));
    const action = shortcutFor(e.code,e.ctrlKey || e.altKey || e.metaKey || e.shiftKey,e.repeat,editing);
    // Escape belongs to an open sheet first; it only stops combat on a bare game screen.
    if (action === 'stop' && (e.defaultPrevented || isSyntheticBack(e) || document.querySelector('.action-sheet-backdrop'))) return;
    if (action === null || help || e.defaultPrevented || (action === 'chat' && el?.closest('button,a'))) return;
    e.preventDefault();
    if (typeof action === 'number') cast(action);
    else if (action === 'stop') stop();
    else if (action === 'chat') chat();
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
      keys.textContent = 'Arrows or WASD   Walk\nNumpad 7 9 1 3   Walk diagonally\nCtrl + arrow   Turn in place\nRight-click   Menu of a tile, Look first\nShift + click   Look at once\nF1–F3   Cast spell slots 1–3\nEnter   Open chat\nEsc   Stop attacking, following and walking\nF10   Show controls';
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
