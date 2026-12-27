import { showActionSheet } from './actionSheet';
import { showPopup } from './ui/popup';

export interface Question {
  title: string;
  /** What the player should know before the answer. */
  note?: string;
  yes: string;
  /** What it says when it worked, if `run` does not say so itself. False from `run`: it did not work. */
  run(): void | boolean | Promise<boolean>;
  done?: string;
  failed?: string;
  /** Asked again at the yes: what the question was about may be gone. */
  still?: () => boolean;
}

/** Something that cannot be taken back, or that saves a file: it runs only after a yes, and then says that it is done (#962). */
export function askFirst({ title, note, yes, run, done, failed = 'That did not work.', still }: Question): void {
  const asked = document.activeElement as HTMLElement | null;
  const sheet = showActionSheet({
    title, note,
    actions: [{ label: yes, onSelect: () => {
      if (still && !still()) { showPopup('Nothing was changed: another controller is in use now.'); return; }
      const say = (worked: void | boolean) => { if (worked === false) showPopup(failed); else if (done) showPopup(done); };
      const worked = run();
      if (worked instanceof Promise) void worked.then(say, () => say(false)); else say(worked);
    } }],
    // Before the action runs: what it opens takes the selection from here.
    onClose: () => { if (asked?.isConnected) asked.focus({ preventScroll: true }); },
  });
  const buttons = [...sheet.el.querySelectorAll<HTMLButtonElement>('button')];
  const cancel = sheet.el.querySelector<HTMLButtonElement>('.cancel')!;
  cancel.dataset.padStart = '';
  cancel.focus(); // A press too many changes nothing.
  sheet.el.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(at + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
  });
  // A click beside the buttons takes the selection away, and Tab would then leave the question.
  sheet.el.addEventListener('mousedown', event => { if (!(event.target as Element).closest('button')) event.preventDefault(); });
}
