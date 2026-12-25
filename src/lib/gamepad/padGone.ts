/**
 * On a computer the game goes on with mouse and keyboard when a controller
 * disconnects (#858). This note says so without standing in the way: it goes
 * when the controller is back, or with the first click or key.
 */
export interface PadGoneNote { show(): void; hide(): void }

export function createPadGoneNote(): PadGoneNote {
  let note: HTMLElement | null = null;
  function hide(): void {
    note?.remove();
    note = null;
    window.removeEventListener('pointerdown', hide, true);
    window.removeEventListener('keydown', hide, true);
  }
  return {
    hide,
    show() {
      hide();
      note = document.createElement('p');
      note.className = 'gp-panel pad-gone';
      note.setAttribute('role', 'status');
      note.textContent = 'Controller disconnected. Connect it again and press a button, or go on with mouse and keyboard.';
      document.body.appendChild(note);
      window.addEventListener('pointerdown', hide, true);
      window.addEventListener('keydown', hide, true);
    },
  };
}
