import type { TextMessageEvent, TextMessageKind } from './types';

export function cannotUse(kind: TextMessageKind, text: string): boolean {
  return kind === 'statusSmall' && text === 'You cannot use this object.';
}

/** The number includes the one just used. A name on its own gives no count. */
export function usedItem(kind: TextMessageKind, text: string): TextMessageEvent['itemUse'] {
  if (kind !== 'statusDefault' && kind !== 'statusSmall' && kind !== 'eventDefault' && kind !== 'infoDescription') return;
  const match = /^Using (the last|one of)(?: ([1-9]\d*))? (.+?)\.{3}$/i.exec(text);
  if (!match) return;
  const [, how, number, name] = match;
  if (how.toLowerCase() === 'the last') return { name, left: 0 };
  return number ? { name, left: Number(number) - 1 } : { name };
}
