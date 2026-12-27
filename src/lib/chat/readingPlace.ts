import type { ChatMessage } from '../net/common/types';

/** The line at the upper edge of a list of messages, and how much of it is above that edge. */
export interface ReadingPlace { msg: ChatMessage; above: number }

/** What is marked in a text field: from, to. */
export type Caret = [from: number, to: number];

/** From the upper edge of the first line, also in a list that is not `position: relative`. */
const topOf = (log: HTMLElement, line: HTMLElement): number => line.offsetTop - (line.offsetParent === log ? 0 : log.offsetTop);

/** Where somebody reads; null at the newest line, which is followed. `rows` are the messages in the order of the lines. */
export function readingPlace(log: HTMLElement, rows: readonly ChatMessage[], near: number): ReadingPlace | null {
  if (log.scrollTop + log.clientHeight >= log.scrollHeight - near) return null;
  const lines = [...log.children] as HTMLElement[], from = log.scrollTop;
  const first = lines.findIndex(line => topOf(log, line) + line.offsetHeight > from);
  return first < 0 || !rows[first] ? null : { msg: rows[first], above: from - topOf(log, lines[first]) };
}

/** The same line at the upper edge again, also where the lines have another width. */
export function goToPlace(log: HTMLElement, rows: readonly ChatMessage[], place: ReadingPlace): boolean {
  const line = log.children[rows.indexOf(place.msg)] as HTMLElement | undefined;
  if (!line) return false;
  log.scrollTop = topOf(log, line) + Math.min(place.above, line.offsetHeight - 1);
  return true;
}
