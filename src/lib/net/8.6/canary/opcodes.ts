import { ClientOp, ServerOp } from '../opcodes';

/** What Canary adds to 8.60. Question windows are borrowed from later versions; the quest log is 8.60's own. */
export const CanaryServerOp = {
  ...ServerOp,
  CharacterStore: 0x32,
  QuestLog: 0xf0,
  QuestMissions: 0xf1,
  ChoiceWindow: 0xfa,
} as const;

export const CanaryClientOp = {
  ...ClientOp,
  // Answered with Ping, 0x1E (Game::playerReceivePingBack).
  AskPing: 0x1d,
  CharacterStore: 0x32,
  AnswerChoiceWindow: 0xf9,
} as const;
