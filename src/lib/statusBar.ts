import './ui/gamePanel.css';
import { createIcon, type IconShape } from './ui/icon';

/**
 * Player condition status bar — small chips under the HUD (top-left)
 * for the condition icons (0xA2 bitmask). 7.6 sends the first eight, 8.60
 * all sixteen; the bits they share mean the same (const76.h, const.h). The whole bar hides when no condition is active.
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
  // From here on 8.60 only.
  Drowning: 1 << 8,
  Freezing: 1 << 9,
  Dazzled: 1 << 10,
  Cursed: 1 << 11,
  Strengthened: 1 << 12,
  /** Red swords: attacked a player, so no protection zone until it is over. */
  ZoneBlocked: 1 << 13,
  /** The dove: nobody can fight here. */
  ProtectionZone: 1 << 14,
  Bleeding: 1 << 15,
  /** Not from the server: the player can hit players who did nothing. */
  SecureOff: 1 << 16,
} as const;

/** How long a new condition shows its name before only the icon stays. */
export const NAME_MS = 2000;
const NAME_FADE_MS = 300;
/** The dove comes and goes with every step into a town, so soon everybody knows it: then it needs no name (#954). */
const DOVE_NAMED = 3;
const doveKey = 'jamera.doveNamed';
let doveNamed = 0; // For a browser that saves nothing, or has no room left.
function namesDove(): boolean {
  let seen = doveNamed;
  try { seen = Math.max(seen, Number(localStorage.getItem(doveKey)) || 0); } catch { /* Counted while the page is open. */ }
  if (seen >= DOVE_NAMED) return false;
  doveNamed = seen + 1;
  try { localStorage.setItem(doveKey, String(doveNamed)); } catch { /* As above. */ }
  return true;
}

const LINE = 2.5;
const SWORDS = 'M4 3.500l12.500 12.500M20 3.500L7.500 16M13.500 19l5.500-5.500M10.500 19L5 13.500M17 17l3.500 3.500M7 17l-3.500 3.500';
const FIST = [4, 8, 12, 16].map(x => `M${x} 6a1.750 1.750 0 0 1 3.500 0v5h-3.500z`).join('')
  + 'M4 12h15.500v2.500c0 2-1 3.300-2.500 4.200V22H7v-3.300c-1.800-.9-3-2.400-3-4.200z';
const CHIPS: ReadonlyArray<{ bit: number; color: string; name: string; title?: string; icon: IconShape[] }> = [
  { bit: StatusIcon.SecureOff, name: 'Secure mode off', title: 'Secure mode is off: you can hit players', color: '#ff3b30', icon: [{ d: FIST }] },
  { bit: StatusIcon.Poison, name: 'Poisoned', color: '#8fd694', icon: [{ d: 'M12 2.5c-5.200 0-8.700 3.500-8.700 8.200 0 3 1.300 5 3.500 6.300v3.500h3v-2h1.200v2h2v-2h1.200v2h3V17c2.200-1.300 3.500-3.300 3.500-6.300 0-4.700-3.500-8.200-8.700-8.200zM8.500 9a2.200 2.200 0 1 1 0 4.400 2.200 2.200 0 0 1 0-4.400zm7 0a2.200 2.200 0 1 1 0 4.400 2.200 2.200 0 0 1 0-4.400z', evenOdd: true }] },
  { bit: StatusIcon.Burn, name: 'Burning', color: '#ff9a4d', icon: [{ d: 'M13 2c1 4 6 6.500 6 12a7 7 0 0 1-14 0c0-3 1.500-5 3-6.500 0 2 .8 3 2 3.500C9.500 7.500 11 4.500 13 2z' }] },
  { bit: StatusIcon.Energy, name: 'Electrified', color: '#c9a6ff', icon: [{ d: 'M14 2L5 13.500h5.500L9 22l10-12.500h-6z' }] },
  { bit: StatusIcon.Drunk, name: 'Drunk', color: '#f0c860', icon: [{ d: 'M4 7h11v14H4z' }, { d: 'M16 10h4v7h-4M4.500 5h10', line: LINE }] },
  { bit: StatusIcon.ManaShield, name: 'Mana shield', color: '#7ea8ff', icon: [{ d: 'M12 2l8 3v6.500c0 5-3.500 8.500-8 10.500-4.500-2-8-5.500-8-10.500V5z' }] },
  { bit: StatusIcon.Paralyze, name: 'Paralyzed', color: '#ff9086', icon: [{ d: 'M12 5l-7 7 7 7M20 5l-7 7 7 7', line: LINE }] },
  { bit: StatusIcon.Haste, name: 'Hasted', color: '#9cc4ff', icon: [{ d: 'M4 5l7 7-7 7M12 5l7 7-7 7', line: LINE }] },
  { bit: StatusIcon.InFight, name: 'In combat', title: 'In combat (logout blocked)', color: '#efe6d2',
    icon: [{ d: SWORDS, line: LINE }] },
  { bit: StatusIcon.ZoneBlocked, name: 'No protection zone', title: "You can't log out or enter a protection zone", color: '#ff5a4d', icon: [{ d: SWORDS, line: LINE }] },
  { bit: StatusIcon.ProtectionZone, name: 'Protection zone', color: '#f4f1e6',
    icon: [{ d: 'M2 5c4.500-.5 7.500 1.500 9.500 5 .5-4 3-6.500 7-6.500 2 0 3.300 1 3.500 2.700L24 7.500l-2.300.8c0 6-3.700 9.700-9.200 9.700H10l-4 4-2.500-.5 2.700-4.300C3.500 15 2 11 2 5z' }] },
  { bit: StatusIcon.Bleeding, name: 'Bleeding', color: '#e8483f', icon: [{ d: 'M12 2c3.500 5 6.500 8.500 6.500 12.500a6.500 6.500 0 0 1-13 0C5.500 10.500 8.500 7 12 2z' }] },
  { bit: StatusIcon.Drowning, name: 'Drowning', color: '#6fc3e8', icon: [{ d: 'M2.500 9c2.400-3 4.700-3 7 0s4.700 3 7 0c1.700-2 3.300-2.500 5-1.500M2.500 16c2.400-3 4.700-3 7 0s4.700 3 7 0c1.700-2 3.300-2.500 5-1.500', line: LINE }] },
  { bit: StatusIcon.Freezing, name: 'Freezing', color: '#bfe9ff', icon: [{ d: 'M12 2.500v19M3.800 7.250l16.400 9.500M20.200 7.250l-16.400 9.500M9 4l3 3 3-3M9 20l3-3 3 3', line: 2 }] },
  { bit: StatusIcon.Dazzled, name: 'Dazzled', color: '#ffe27a', icon: [{ d: 'M12 7.500a4.500 4.500 0 1 1 0 9 4.500 4.500 0 0 1 0-9z' }, { d: 'M12 1.500v3M12 19.500v3M1.500 12h3M19.500 12h3M4.600 4.600l2.100 2.100M17.300 17.300l2.100 2.100M19.400 4.600l-2.100 2.100M6.700 17.300l-2.100 2.100', line: 2 }] },
  { bit: StatusIcon.Cursed, name: 'Cursed', color: '#b79ad6', icon: [{ d: 'M12 2.500a7.500 7.500 0 0 0-7.500 7.500v11.500l2.500-2 2.500 2 2.500-2 2.500 2 2.500-2 2.500 2V10A7.500 7.500 0 0 0 12 2.500zM9 9a1.600 1.600 0 1 1 0 3.200A1.600 1.600 0 0 1 9 9zm6 0a1.600 1.600 0 1 1 0 3.200A1.600 1.600 0 0 1 15 9z', evenOdd: true }] },
  { bit: StatusIcon.Strengthened, name: 'Strengthened', color: '#a7e07a', icon: [{ d: 'M12 21V5M5 11.500l7-7 7 7', line: 3 }] },
];

export interface StatusBarHandle {
  readonly el: HTMLElement;
  setIcons(mask: number): void;
  /** The red fist, for as long as secure mode is off. */
  setSecureOff(off: boolean): void;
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
      position: fixed; top: calc(86*var(--px) + var(--game-inset-top, env(safe-area-inset-top, 0px))); left: calc(8*var(--px) + var(--game-inset-left, env(safe-area-inset-left, 0px)));
      max-width: calc(100vw - 16*var(--px) - var(--game-inset-left, env(safe-area-inset-left, 0px)) - var(--game-inset-right, env(safe-area-inset-right, 0px)));
      display: flex; z-index: 30; pointer-events: none;
    }
    .status-bar .chip {
      box-sizing: border-box; height: calc(28*var(--px)); padding: 0 calc(4*var(--px)); border-radius: 3px;
      background: var(--gp-raised); border: 1px solid var(--gp-frame); color: var(--gp-text);
      display: none; align-items: center; white-space: nowrap;
      /* Where many begin at once the names give way, never the icons. */
      flex: 0 1 auto; min-width: calc(28*var(--px));
      font: 700 0.85rem/1 var(--gp-font);
    }
    .status-bar .chip.on { display: flex; }
    .status-bar .chip canvas { display: block; flex: none; width: calc(18*var(--px)); height: calc(18*var(--px)); }
    .status-bar .chip b { display: none; min-width: 0; margin: 0 0 0 calc(6*var(--px)); overflow: hidden; text-overflow: ellipsis; }
    .status-bar .chip.named b { display: block; animation: chip-name ${NAME_FADE_MS}ms ${NAME_MS}ms both; }
    @keyframes chip-name { from { opacity: 1 } to { opacity: 0 } }
    /* Sibling margins, not flex gap (the TV's Chromium 79 ignores flex gap).
       Only shown chips count, so a hidden chip never leaves a space. */
    .status-bar .chip.on ~ .chip.on { margin-left: calc(4*var(--px)); }
    /* Big screen: under the bars of the HUD. */
    .tv-layout .status-bar {
      z-index: 31; /* Over the shade behind the bars. */
      top: calc(max(var(--game-inset-top, 0px), 20 * var(--gp-u)) + (83 + var(--hud-line, 0)) * var(--hud-u));
      left: calc(max(var(--game-inset-left, 0px), 20 * var(--gp-u)) + 76 * var(--hud-u));
      /* Up to the minimap and the menu button beside it. */
      max-width: calc(100vw - 2 * max(var(--game-inset-left, 0px), 20 * var(--gp-u)) - 76 * var(--hud-u) - 190 * var(--gp-u) - 56*var(--px));
    }
    .tv-layout .status-bar .chip {
      height: calc(38 * var(--hud-u)); min-width: calc(24 * var(--hud-u) + 10 * var(--hud-u) + 4px); padding: 0 calc(5 * var(--hud-u)); border-width: 2px; font-size: calc(21 * var(--hud-u));
      box-shadow: 0 0 0 1px var(--gp-outline), var(--gp-shadow);
    }
    .tv-layout .status-bar .chip canvas { width: calc(24 * var(--hud-u)); height: calc(24 * var(--hud-u)); }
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
    const picture = createIcon(icon);
    picture.style.color = color;
    chip.append(picture, Object.assign(document.createElement('b'), { textContent: name }));
    chip.title = title;
    chip.dataset['bit'] = String(bit);
    el.appendChild(chip);
    chips.push({ bit, node: chip });
  }
  parent.appendChild(el);

  let userVisible = true;
  let conditions = 0, secureOff = false;
  const show = (): void => {
    const mask = conditions | (secureOff ? StatusIcon.SecureOff : 0);
    let any = false;
    for (const chip of chips) {
      const { bit, node } = chip;
      const on = (mask & bit) !== 0;
      if (on !== node.classList.contains('on')) {
        node.classList.toggle('on', on);
        node.classList.toggle('named', on && (bit !== StatusIcon.ProtectionZone || namesDove()));
        clearTimeout(chip.timer);
        if (on) chip.timer = setTimeout(() => node.classList.remove('named'), NAME_MS + NAME_FADE_MS);
      }
      any = any || on;
    }
    el.style.display = any && userVisible ? 'flex' : 'none';
  };

  return {
    el,
    setIcons: (mask) => { conditions = mask; show(); },
    setSecureOff: (off) => { secureOff = off; show(); },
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
