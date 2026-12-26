/**
 * The fighting style, chasing the target and secure mode. The player changes them in Settings → Combat, on every
 * screen (#969); the host sends each change to the server.
 */
export interface CombatModesState {
  fightMode: 1 | 2 | 3; // 1 offensive, 2 balanced, 3 defensive
  chase: boolean;
  /** On: no attack on a player who is not marked. Area spells still hit. */
  secure: boolean;
}

export interface CombatModesHandle {
  readonly state: CombatModesState;
  setState(next: Partial<CombatModesState>): void;
}

function normalizeFightMode(value: unknown): 1 | 2 | 3 {
  return value === 1 || value === 2 || value === 3 ? value : 2;
}

function normalizeBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function createCombatModes(initial: Partial<CombatModesState> | null = {}): CombatModesHandle {
  const state: CombatModesState = {
    fightMode: normalizeFightMode(initial?.fightMode),
    chase: normalizeBool(initial?.chase, false),
    secure: normalizeBool(initial?.secure, true),
  };
  return {
    get state() { return { ...state }; },
    setState(next) {
      if (!next || typeof next !== 'object') return;
      if ('fightMode' in next) state.fightMode = normalizeFightMode(next.fightMode);
      if ('chase' in next) state.chase = normalizeBool(next.chase, state.chase);
      if ('secure' in next) state.secure = normalizeBool(next.secure, state.secure);
    },
  };
}
