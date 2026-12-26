/**
 * Combat mode controls — the classic Tibia trio as compact circles on
 * the right edge above the spell bar: fight stance (offensive /
 * balanced / defensive — tap cycles), chase (follow opponent), and
 * secure mode (on = no attack on a player who is not marked; area spells still hit). The host
 * owns the wire side via onChange; the component is pure UI state.
 */

export interface CombatModesState {
  fightMode: 1 | 2 | 3; // 1 offensive, 2 balanced, 3 defensive
  chase: boolean;
  secure: boolean;
}

export interface CombatModesOptions {
  initial?: Partial<CombatModesState>;
  onChange(state: CombatModesState, changed: keyof CombatModesState): void;
}

export interface CombatModesHandle {
  readonly el: HTMLElement;
  readonly state: CombatModesState;
  setState(next: Partial<CombatModesState>): void;
  setVisible(visible: boolean): void;
  destroy(): void;
}

const FIGHT_ICONS: Record<1 | 2 | 3, { icon: string; title: string }> = {
  1: { icon: '⚔️', title: 'Offensive (full attack)' },
  2: { icon: '⚖️', title: 'Balanced' },
  3: { icon: '🛡️', title: 'Defensive (full defense)' },
};

const STYLE_ID = 'combat-modes-style';

function normalizeFightMode(value: unknown): 1 | 2 | 3 {
  return value === 1 || value === 2 || value === 3 ? value : 2;
}

function normalizeBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .combat-modes {
      /* Clears the hotkey arc below (its corner box tops out ~200px). */
      position: fixed; right: calc(8*var(--px) + var(--game-inset-right, env(safe-area-inset-right, 0px))); bottom: calc(216*var(--px) + var(--game-inset-bottom, env(safe-area-inset-bottom, 0px)));
      display: flex; flex-direction: column; z-index: 30;
    }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .combat-modes > * + * { margin-top: calc(6*var(--px)); }
    .combat-modes button {
      width: calc(40*var(--px)); height: calc(40*var(--px)); border-radius: 50%;
      background: var(--gp-raised); color: var(--gp-text);
      border: 2px solid var(--gp-frame); font-size: 1rem;
      cursor: pointer; touch-action: manipulation; padding: 0;
    }
    .combat-modes button.on { border-color: var(--gp-selected); background: var(--gp-selected-fill); }
    .combat-modes button:focus-visible { outline: 2px solid #888; outline-offset: 2px; }
  `;
  document.head.appendChild(style);
}

export function createCombatModes(opts: CombatModesOptions, parent: HTMLElement = document.body): CombatModesHandle {
  ensureStyles();
  const state: CombatModesState = {
    fightMode: normalizeFightMode(opts.initial?.fightMode),
    chase: normalizeBool(opts.initial?.chase, false),
    secure: normalizeBool(opts.initial?.secure, true),
  };

  const el = document.createElement('div');
  el.className = 'combat-modes';

  const fightBtn = document.createElement('button');
  fightBtn.type = 'button';
  fightBtn.dataset['role'] = 'fight';
  const chaseBtn = document.createElement('button');
  chaseBtn.type = 'button';
  chaseBtn.dataset['role'] = 'chase';
  chaseBtn.textContent = '👣';
  const secureBtn = document.createElement('button');
  secureBtn.type = 'button';
  secureBtn.dataset['role'] = 'secure';
  secureBtn.textContent = '🔒';
  el.append(fightBtn, chaseBtn, secureBtn);
  parent.appendChild(el);

  const render = (): void => {
    const f = FIGHT_ICONS[state.fightMode];
    fightBtn.textContent = f.icon;
    fightBtn.title = f.title;
    fightBtn.classList.toggle('on', state.fightMode === 1);
    chaseBtn.title = state.chase ? 'Chase opponent: on' : 'Chase opponent: off';
    chaseBtn.classList.toggle('on', state.chase);
    secureBtn.title = state.secure ? 'Secure mode: on. Area spells can still hit players.' : 'Secure mode: OFF. You can attack players.';
    secureBtn.classList.toggle('on', state.secure);
  };

  const commit = (changed: keyof CombatModesState): void => {
    render();
    opts.onChange({ ...state }, changed);
  };

  fightBtn.addEventListener('click', () => {
    state.fightMode = state.fightMode === 3 ? 1 : ((state.fightMode + 1) as 1 | 2 | 3);
    commit('fightMode');
  });
  chaseBtn.addEventListener('click', () => {
    state.chase = !state.chase;
    commit('chase');
  });
  secureBtn.addEventListener('click', () => {
    state.secure = !state.secure;
    commit('secure');
  });

  render();

  return {
    el,
    get state() { return { ...state }; },
    setState: (next) => {
      if (!next || typeof next !== 'object') return;
      if ('fightMode' in next) state.fightMode = normalizeFightMode(next.fightMode);
      if ('chase' in next) state.chase = normalizeBool(next.chase, state.chase);
      if ('secure' in next) state.secure = normalizeBool(next.secure, state.secure);
      render();
    },
    setVisible: (visible) => { el.style.display = visible ? 'flex' : 'none'; },
    destroy: () => el.remove(),
  };
}
