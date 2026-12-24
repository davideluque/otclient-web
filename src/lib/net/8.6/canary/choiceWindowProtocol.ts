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

/** The question at a bed, how to train while away. The server itself asks it, not a script. */
const BED_WINDOW = 0xffffffff;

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
  // That one names its two buttons the wrong way round: Escape would mean Okay there.
  const bed = windowId === BED_WINDOW;
  if (bed && escapeButton === 1 && enterButton === 0) [escapeButton, enterButton] = [enterButton, escapeButton];
  return { windowId, title, text, buttons, choices, escapeButton, enterButton, ...bed && { logoutButton: enterButton } };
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
