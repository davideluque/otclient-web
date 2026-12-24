import { ClientOp, ServerOp } from '../opcodes';

/** What Canary adds to 8.60. Question windows are borrowed from later versions; the quest log is 8.60's own. */
export const CanaryServerOp = {
  ...ServerOp,
  QuestLog: 0xf0,
  QuestMissions: 0xf1,
  ChoiceWindow: 0xfa,
} as const;

export const CanaryClientOp = {
  ...ClientOp,
  AnswerChoiceWindow: 0xf9,
} as const;
