import type { GameClient } from './net/common/GameClient';
import { openListWindow, type ListWindowHandle } from './listWindow';
import type { PanelButtonName } from './ui/gamePanel';

/**
 * Questions the server asks in a window. Does nothing on a server that never asks one.
 * `loggingOut`: the answer sent makes the server log the character out.
 */
export function bindChoiceWindows(client: GameClient, buttonName: () => PanelButtonName | null, loggingOut?: () => void): { destroy(): void } {
  const { choiceWindows: protocol, serverOpcodes: { ChoiceWindow: op } } = client.getProtocol();
  if (!protocol || op === undefined) return { destroy() {} };
  const dispatcher = client.getDispatcher();
  let shown: ListWindowHandle | null = null;
  function close(): void { shown?.destroy(); shown = null; }

  dispatcher.on(op, packet => {
    const { windowId, title, text, buttons, choices, escapeButton, enterButton, logoutButton } = protocol.parse(packet);
    close(); // The newest question is the one that counts.
    let choice = 0;
    const answer = (button: number): void => {
      close();
      client.send(protocol.buildAnswer(windowId, button, choices[choice]?.id ?? 0));
      if (button === logoutButton) loggingOut?.();
    };
    const escape = buttons.find(button => button.id === escapeButton);
    shown = openListWindow({
      title, text,
      rows: choices.map(option => ({ label: option.text })),
      onSelect: row => { choice = row; },
      buttons: buttons.map(button => ({ label: button.text, press: () => answer(button.id) })),
      selectedButton: buttons.findIndex(button => button.id === enterButton),
      // Without a button of its own, closing says nothing to the server.
      back: () => { if (escape) answer(escape.id); else close(); },
      backLabel: escape?.text ?? 'Close',
    }, buttonName);
  });
  return { destroy() { close(); dispatcher.off(op); } };
}
