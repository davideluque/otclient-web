import { showActionSheet } from './actionSheet';
import { showPopup } from './ui/popup';

/** Something that cannot be taken back, or that saves a file: it runs only after a yes, and then says that it is done (#962). */
export function askFirst({ title, yes, run, done }: { title: string; yes: string; run(): void; done?: string }): void {
  const sheet = showActionSheet({ title, actions: [{ label: yes, onSelect: () => { run(); if (done) showPopup(done); } }] });
  sheet.el.querySelector<HTMLButtonElement>('.cancel')?.focus(); // A press too many changes nothing.
}
