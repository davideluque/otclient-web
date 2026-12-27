import type { InputPacket } from '../../common/InputPacket';
import { OutputPacket } from '../../common/OutputPacket';
import type { CharacterStoreEvent, CharacterStoreProtocol, Vocation } from '../../common/types';
import { CanaryClientOp } from './opcodes';

/** 0x32 carries messages of many kinds; this one is the store. */
const STORE = 70;
/** A promoted character has the same number as before. */
const VOCATIONS: Readonly<Record<string, Vocation | undefined>> = {
  0: 'none', 1: 'sorcerer', 2: 'druid', 3: 'paladin', 4: 'knight', 9: 'monk',
};

function message(text: string): OutputPacket {
  const out = new OutputPacket();
  out.addU8(CanaryClientOp.CharacterStore);
  out.addU8(STORE);
  out.addString(text);
  return out;
}

/** Words with one space between them; the text of a part comes last and can have spaces itself. */
export function parseCharacterStore(packet: InputPacket): CharacterStoreEvent | null {
  const kind = packet.getU8(), said = packet.getString();
  if (kind !== STORE) return null;
  const [word, name = '', third = ''] = said.split(' ', 3);
  // The numbers have 13 digits: too many for 32 bits.
  const number = /^\d{1,15}$/.test(third) ? Number(third) : null;
  if (word === 'part' && number !== null) return { kind: 'part', name, number, text: said.slice(word.length + name.length + third.length + 3) };
  if (word === 'saved' && number !== null) return { kind: 'saved', name, number };
  if (word === 'refused') return { kind: 'refused', name, wait: third === 'wait' };
  if (word === 'food' && /^\d{1,7}$/.test(name)) return { kind: 'food', seconds: Number(name) };
  if (word === 'end' || word === 'vocation') return { kind: word, vocation: VOCATIONS[name] };
  return null;
}

export const characterStore: CharacterStoreProtocol = {
  maxText: 3500,
  buildGet: () => message('get'),
  buildPut: (name, number, text) => message(`put ${name} ${number} ${text}`),
  parse: parseCharacterStore,
};
