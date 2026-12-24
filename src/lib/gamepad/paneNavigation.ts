import { Direction } from '../player';

export function movePaneSlot(slot: number, direction: Direction, length: number, columns: number): number {
  if (length === 0) return 0;
  const last = length - 1;
  const current = Math.min(last, Math.max(0,slot));
  switch (direction) {
    case Direction.North: return current >= columns ? current-columns : current;
    case Direction.South: return Math.floor(current/columns) < Math.floor(last/columns) ? Math.min(last,current+columns) : current;
    case Direction.West: return current % columns ? current-1 : current;
    case Direction.East: return current % columns === columns-1 ? current : Math.min(last,current+1);
  }
}

export interface PaneParticipant {
  keys(): readonly string[];
  readonly activeKey: string | null;
  focus(key: string): void;
  leave(): void;
  move(direction: Direction): void;
  armPrimary?(): void;
  /** Whether holding this button does something else than a tap here; both do when it is left out. */
  holds?(button: 'cross' | 'circle'): boolean;
  action(action: import('./mapping').PaneAction): void;
  readonly legend: string;
}

export function cyclePane(participants: readonly PaneParticipant[]): boolean {
  const choices = participants.flatMap(pane => pane.keys().map(key => ({pane,key})));
  if (!choices.length) return false;
  const current = participants.find(pane => pane.activeKey !== null);
  const index = choices.findIndex(({key}) => key === current?.activeKey);
  const next = choices[(index+1) % choices.length];
  current?.leave();
  next.pane.focus(next.key);
  return true;
}
