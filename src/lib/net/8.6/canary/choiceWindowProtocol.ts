import type { InputPacket } from '../../common/InputPacket';
import { OutputPacket } from '../../common/OutputPacket';
import type { ChoiceOption, ChoiceWindow } from '../../common/types';
import { CanaryClientOp } from './opcodes';

function readOptions(packet: InputPacket): ChoiceOption[] {
  const options: ChoiceOption[] = [];
  for (let left = packet.getU8(); left > 0; left--) {
    const text = packet.getString();
    options.push({ text, id: packet.getU8() });
  }
  return options;
}

/** What a button that changes nothing is called. */
const DECLINES = /^(cancel|close|no|back|exit)$/i;

/** 0xFA: a question with buttons and a list. */
export function parseChoiceWindow(packet: InputPacket): ChoiceWindow {
  const windowId = packet.getU32();
  const title = packet.getString();
  const text = packet.getString();
  const buttons = readOptions(packet);
  const choices = readOptions(packet);
  let escapeButton = packet.getU8();
  let enterButton = packet.getU8();
  packet.getU8(); // priority: this client shows the newest question
  // The server's own question at a bed names the two the wrong way round: Escape would mean Okay there.
  const declines = (id: number): boolean => buttons.some(button => button.id === id && DECLINES.test(button.text));
  if (declines(enterButton) && !declines(escapeButton)) [escapeButton, enterButton] = [enterButton, escapeButton];
  return { windowId, title, text, buttons, choices, escapeButton, enterButton };
}

/** 0xF9 */
export function buildChoiceAnswer(windowId: number, button: number, choice: number): OutputPacket {
  const out = new OutputPacket();
  out.addU8(CanaryClientOp.AnswerChoiceWindow);
  out.addU32(windowId);
  out.addU8(button);
  out.addU8(choice);
  return out;
}
