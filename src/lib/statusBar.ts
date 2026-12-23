import './ui/gamePanel.css';

/**
 * Player condition status bar — small chips under the HUD (top-left)
 * for the 7.6 condition icons (0xA2 bitmask, values per the server's
 * const76.h). The whole bar hides when no condition is active.
 */

export const StatusIcon = {
  Poison: 1,
  Burn: 2,
  Energy: 4,
  Drunk: 8,
  ManaShield: 16,
  Paralyze: 32,
  Haste: 64,
  /** "Swords" — in combat, logout/protection-zone blocked. */
  InFight: 128,
} as const;

/** How long a new condition shows its name before only the icon stays. */
export const NAME_MS = 2000;
const NAME_FADE_MS = 300;

const line = 'fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"';
const CHIPS: ReadonlyArray<{ bit: number; color: string; name: string; title?: string; icon: string }> = [
  { bit: StatusIcon.Poison, name: 'Poisoned', color: '#8fd694', icon: '<path fill="currentColor" fill-rule="evenodd" d="M12 2.5c-5.200 0-8.700 3.500-8.700 8.200 0 3 1.300 5 3.500 6.300v3.500h3v-2h1.200v2h2v-2h1.200v2h3V17c2.200-1.300 3.500-3.300 3.500-6.300 0-4.700-3.500-8.200-8.700-8.200zM8.500 9a2.200 2.200 0 1 1 0 4.400 2.200 2.200 0 0 1 0-4.400zm7 0a2.200 2.200 0 1 1 0 4.400 2.200 2.200 0 0 1 0-4.400z"/>' },
  { bit: StatusIcon.Burn, name: 'Burning', color: '#ff9a4d', icon: '<path fill="currentColor" d="M13 2c1 4 6 6.500 6 12a7 7 0 0 1-14 0c0-3 1.500-5 3-6.500 0 2 .8 3 2 3.500C9.500 7.500 11 4.500 13 2z"/>' },
  { bit: StatusIcon.Energy, name: 'Electrified', color: '#c9a6ff', icon: '<path fill="currentColor" d="M14 2L5 13.500h5.500L9 22l10-12.500h-6z"/>' },
  { bit: StatusIcon.Drunk, name: 'Drunk', color: '#f0c860', icon: `<path fill="currentColor" d="M4 7h11v14H4z"/><path ${line} d="M16 10h4v7h-4M4.500 5h10"/>` },
  { bit: StatusIcon.ManaShield, name: 'Mana shield', color: '#7ea8ff', icon: '<path fill="currentColor" d="M12 2l8 3v6.500c0 5-3.500 8.500-8 10.500-4.500-2-8-5.500-8-10.500V5z"/>' },
  { bit: StatusIcon.Paralyze, name: 'Paralyzed', color: '#ff9086', icon: `<path ${line} d="M12 5l-7 7 7 7M20 5l-7 7 7 7"/>` },
  { bit: StatusIcon.Haste, name: 'Hasted', color: '#9cc4ff', icon: `<path ${line} d="M4 5l7 7-7 7M12 5l7 7-7 7"/>` },
  { bit: StatusIcon.InFight, name: 'In combat', title: 'In combat (logout blocked)', color: '#efe6d2',
    icon: `<path ${line} d="M4 3.500l12.500 12.500M20 3.500L7.500 16M13.500 19l5.500-5.500M10.500 19L5 13.500M17 17l3.500 3.500M7 17l-3.500 3.500"/>` },
];

export interface StatusBarHandle {
  readonly el: HTMLElement;
  setIcons(mask: number): void;
  setVisible(visible: boolean): void;
  destroy(): void;
}

const STYLE_ID = 'status-bar-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .status-bar {
      position: fixed; top: calc(86px + var(--game-inset-top, env(safe-area-inset-top, 0px))); left: calc(8px + var(--game-inset-left, env(safe-area-inset-left, 0px)));
      max-width: calc(100vw - 16px - var(--game-inset-left, env(safe-area-inset-left, 0px)) - var(--game-inset-right, env(safe-area-inset-right, 0px)));
      display: flex; z-index: 30; pointer-events: none;
    }
    .status-bar .chip {
      box-sizing: border-box; height: 28px; padding: 0 4px; border-radius: 3px;
      background: var(--gp-raised); border: 1px solid var(--gp-frame); color: var(--gp-text);
      display: none; align-items: center; white-space: nowrap;
      /* Where many begin at once the names give way, never the icons. */
      flex: 0 1 auto; min-width: 28px;
      font: 700 0.85rem/1 var(--gp-font);
    }
    .status-bar .chip.on { display: flex; }
    .status-bar .chip svg { display: block; flex: none; width: 18px; height: 18px; }
    .status-bar .chip b { display: none; min-width: 0; margin: 0 0 0 6px; overflow: hidden; text-overflow: ellipsis; }
    .status-bar .chip.named b { display: block; animation: chip-name ${NAME_FADE_MS}ms ${NAME_MS}ms both; }
    @keyframes chip-name { from { opacity: 1 } to { opacity: 0 } }
    /* Sibling margins, not flex gap (the TV's Chromium 79 ignores flex gap).
       Only shown chips count, so a hidden chip never leaves a space. */
    .status-bar .chip.on ~ .chip.on { margin-left: 4px; }
    /* Big screen: under the bars of the HUD. */
    .tv-layout .status-bar {
      z-index: 31; /* Over the shade behind the bars. */
      top: calc(max(var(--game-inset-top, 0px), 20 * var(--gp-u)) + 83 * var(--hud-u));
      left: calc(max(var(--game-inset-left, 0px), 20 * var(--gp-u)) + 76 * var(--hud-u));
      /* Up to the minimap and the menu button beside it. */
      max-width: calc(100vw - 2 * max(var(--game-inset-left, 0px), 20 * var(--gp-u)) - 76 * var(--hud-u) - 190 * var(--gp-u) - 56px);
    }
    .tv-layout .status-bar .chip {
      height: calc(38 * var(--hud-u)); min-width: calc(24 * var(--hud-u) + 10 * var(--hud-u) + 4px); padding: 0 calc(5 * var(--hud-u)); border-width: 2px; font-size: calc(21 * var(--hud-u));
      box-shadow: 0 0 0 1px var(--gp-outline), var(--gp-shadow);
    }
    .tv-layout .status-bar .chip svg { width: calc(24 * var(--hud-u)); height: calc(24 * var(--hud-u)); }
    .tv-layout .status-bar .chip.on ~ .chip.on { margin-left: calc(8 * var(--hud-u)); }
  `;
  document.head.appendChild(style);
}

export function createStatusBar(parent: HTMLElement = document.body): StatusBarHandle {
  ensureStyles();
  const el = document.createElement('div');
  el.className = 'status-bar';
  const chips: Array<{ bit: number; node: HTMLElement; timer?: ReturnType<typeof setTimeout> }> = [];
  for (const { bit, icon, name, title = name, color } of CHIPS) {
    const chip = document.createElement('div');
    chip.className = 'chip';
    chip.innerHTML = `<svg viewBox="0 0 24 24" style="color:${color}" aria-hidden="true">${icon}</svg><b>${name}</b>`;
    chip.title = title;
    chip.dataset['bit'] = String(bit);
    el.appendChild(chip);
    chips.push({ bit, node: chip });
  }
  parent.appendChild(el);

  let userVisible = true;

  return {
    el,
    setIcons: (mask) => {
      let any = false;
      for (const chip of chips) {
        const { bit, node } = chip;
        const on = (mask & bit) !== 0;
        if (on !== node.classList.contains('on')) {
          node.classList.toggle('on', on);
          node.classList.toggle('named', on);
          clearTimeout(chip.timer);
          if (on) chip.timer = setTimeout(() => node.classList.remove('named'), NAME_MS + NAME_FADE_MS);
        }
        any = any || on;
      }
      el.style.display = any && userVisible ? 'flex' : 'none';
    },
    setVisible: (visible) => {
      userVisible = visible;
      if (!visible) el.style.display = 'none';
    },
    destroy: () => {
      for (const { timer } of chips) clearTimeout(timer);
      el.remove();
    },
  };
}
