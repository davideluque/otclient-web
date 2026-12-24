import type { GameClient } from './net/common/GameClient';
import type { QuestInfo } from './net/common/types';
import { openListWindow, type ListWindowHandle } from './listWindow';
import type { PanelButtonName } from './ui/gamePanel';

export interface QuestLogHandle { request(): void; destroy(): void }

/** The quests the character has begun, and the missions of one. Null on a server without a quest log. */
export function bindQuestLog(client: GameClient, buttonName: () => PanelButtonName | null): QuestLogHandle | null {
  const { quests: protocol, serverOpcodes: op } = client.getProtocol();
  if (!protocol || op.QuestLog === undefined || op.QuestMissions === undefined) return null;
  const { QuestLog, QuestMissions } = op;
  const dispatcher = client.getDispatcher();
  let shown: ListWindowHandle | null = null;
  let quests: QuestInfo[] = [];
  /** The row to come back to. */
  let at = 0;
  /** The quest that was asked for last; null once the player went on. */
  let asked: number | null = null;

  function close(): void { shown?.destroy(); shown = null; asked = null; }
  function showList(): void {
    close();
    shown = openListWindow({
      title: 'Quest log',
      text: quests.length ? undefined : 'You have not begun a quest yet.',
      rows: quests.map(quest => ({ label: quest.name, note: quest.completed ? 'Completed' : undefined })),
      selected: at,
      onSelect: row => { at = row; },
      open: row => {
        if (asked === quests[row].id) return;
        asked = quests[row].id;
        client.send(protocol!.buildRequestQuest(asked));
      },
      back: close, backLabel: 'Close',
    }, buttonName);
  }
  dispatcher.on(QuestLog, packet => { quests = protocol.parseLog(packet); at = 0; showList(); });
  dispatcher.on(QuestMissions, packet => {
    const { questId, missions } = protocol.parseQuest(packet);
    if (questId !== asked) return; // The player closed the log or chose another quest meanwhile.
    close();
    shown = openListWindow({
      title: quests.find(quest => quest.id === questId)?.name ?? 'Quest',
      text: missions.length ? undefined : 'Nothing is written here yet.',
      sections: missions.map(mission => ({ title: mission.name, text: mission.description })),
      back: showList, backLabel: 'Back',
    }, buttonName);
  });
  return {
    request: () => client.send(protocol.buildRequestLog()),
    destroy() { close(); dispatcher.off(QuestLog); dispatcher.off(QuestMissions); },
  };
}
