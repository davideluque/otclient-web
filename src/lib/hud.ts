import './ui/gamePanel.css';
import { createIcon } from './ui/icon';
import type { HudFact } from './hudSkills';

/**
 * HUD — level, health, mana and experience. Self-contained component
 * following the joystick.ts pattern: factory function, injected styles,
 * explicit handle with update + destroy.
 *
 * The stats shape mirrors what the 7.6 server sends in AddPlayerStats
 * (0xA0): health/maxHealth, mana/maxMana, level and levelPercent, field for field.
 */

export interface HudStats {
  health: number;
  maxHealth: number;
  mana: number;
  maxMana: number;
  level: number;
  /** Progress to the next level, 0–100. */
  levelPercent: number;
}

export interface HudHandle {
  readonly el: HTMLElement;
  setStats(stats: HudStats): void;
  /** The line under the bars; empty takes it away. */
  setFacts(facts: readonly HudFact[]): void;
  setVisible(visible: boolean): void;
  destroy(): void;
}

/** At this share of health and below, the big screen warns. */
const LOW_HEALTH = 0.25;
const STYLE_ID = 'hud-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .hud {
      position: fixed; top: calc(8*var(--px) + var(--game-inset-top, env(safe-area-inset-top, 0px))); left: calc(8*var(--px) + var(--game-inset-left, env(safe-area-inset-left, 0px)));
      display: flex; align-items: center; color: var(--gp-text);
      font-family: var(--gp-font); font-feature-settings: "lnum","tnum"; z-index: 30;
      user-select: none; pointer-events: none;
    }
    /* Sibling margins stand in for flex gap, which the TV's Chromium 79 ignores. */
    .hud .hud-level {
      box-sizing: border-box; width: calc(38*var(--px)); height: calc(38*var(--px)); margin-right: calc(8*var(--px)); border-radius: 50%;
      background: var(--gp-surface); border: 2px solid var(--gp-frame);
      font-size: 1rem; font-weight: 700;
      display: flex; align-items: center; justify-content: center;
    }
    .hud .hud-bars > * + * { margin-top: calc(4*var(--px)); }
    .hud .hud-bar { position: relative; width: calc(142*var(--px)); height: calc(14*var(--px)); }
    .hud .hud-bar.xp { height: calc(5*var(--px)); }
    .hud .track {
      position: relative; box-sizing: border-box; width: 100%; height: 100%; overflow: hidden;
      background: rgba(18,12,8,0.8); border: 1px solid var(--gp-frame); border-radius: 2px;
    }
    .hud .fill, .hud .trail { position: absolute; top: 0; left: 0; width: 100%; height: 100%; transform-origin: 0 50%; transition: transform 0.2s ease; }
    .hud .trail { background: #f0d8c2; transition: transform 0.5s ease-in 0.35s; }
    .hud .hp .fill { background: #c9433b; }
    .hud .mp .fill { background: #4470cf; }
    .hud .xp .fill { background: #83a846; }
    .hud .num {
      position: absolute; top: 0; right: 0; bottom: 0; left: 0; text-align: center; white-space: pre;
      font-size: calc(11*var(--px)); line-height: calc(14*var(--px)); font-weight: 700; color: #fff; text-shadow: 0 1px 1px #000;
    }
    .hud .num small { font-size: inherit; }
    .hud .xp .num, .hud .hud-heart, .hud .hud-danger { display: none; }

    .hud .hud-facts { position: absolute; top: calc(100% + 3px); left: calc(46*var(--px)); white-space: nowrap; font-size: calc(12*var(--px)); line-height: calc(16*var(--px)); font-weight: 600; text-shadow: 0 0 3px #000, 0 1px 2px #000; }
    .hud .hud-facts b { font-weight: 800; color: #fff; }
    .hud .hud-facts span + span { margin-left: 1em; }

    /* The big screen (#693): no box, the numbers beside the bars. --hud-u is one
       pixel of a 1280 by 720 page at the medium text and bar sizes (tv.css). */
    .tv-layout .hud {
      display: block; width: calc(540 * var(--hud-u)); height: calc(70 * var(--hud-u)); text-shadow: 0 0 4px #000, 0 1px 3px #000;
      top: max(var(--game-inset-top, 0px), calc(20 * var(--gp-u))); left: max(var(--game-inset-left, 0px), calc(20 * var(--gp-u)));
    }
    .tv-layout .hud::before {
      content: ""; position: absolute; left: calc(-120 * var(--hud-u)); top: calc(-90 * var(--hud-u)); width: calc(720 * var(--hud-u)); height: calc(270 * var(--hud-u));
      background: radial-gradient(closest-side, rgba(6,6,10,.6), rgba(6,6,10,.42) 55%, rgba(6,6,10,0));
    }
    .tv-layout .hud .hud-level {
      position: absolute; left: 0; top: 0; width: calc(64 * var(--hud-u)); height: calc(66 * var(--hud-u)); margin: 0; background: none; border: 0; border-radius: 0;
      display: block; text-align: center; font: 700 calc(46 * var(--hud-u))/calc(40 * var(--hud-u)) var(--gp-title-font);
    }
    .tv-layout .hud .hud-level::after { content: "Level"; display: block; font: 700 calc(18 * var(--hud-u))/calc(24 * var(--hud-u)) var(--gp-font); }
    .tv-layout .hud .hud-bar { position: absolute; left: calc(78 * var(--hud-u)); width: calc(300 * var(--hud-u)); margin: 0; }
    .tv-layout .hud .hp { top: calc(5 * var(--hud-u)); height: calc(18 * var(--hud-u)); }
    .tv-layout .hud .mp { top: calc(36 * var(--hud-u)); height: calc(12 * var(--hud-u)); }
    .tv-layout .hud .xp { top: calc(61 * var(--hud-u)); height: calc(7 * var(--hud-u)); }
    /* Square corners: a rounded clip over a moving bar costs the TV an extra pass. */
    .tv-layout .hud .track { background: var(--gp-sunken); border: 0; border-radius: 0; box-shadow: 0 0 0 2px var(--gp-frame), 0 0 0 3px var(--gp-outline), var(--gp-shadow); }
    .tv-layout .hud .num {
      top: 50%; left: calc(314 * var(--hud-u)); right: auto; bottom: auto; transform: translateY(-50%); text-align: left; text-shadow: inherit; color: var(--gp-text);
      font-size: calc(21 * var(--hud-u)); line-height: calc(24 * var(--hud-u)); font-weight: 800; display: block;
    }
    .tv-layout .hud .hp .num { font-size: calc(26 * var(--hud-u)); }
    .tv-layout .hud .num small { font-size: calc(19 * var(--hud-u)); font-weight: 700; color: #ddd2ba; }
    .tv-layout .hud .hud-facts { top: calc(76 * var(--hud-u)); left: calc(76 * var(--hud-u)); font-size: calc(20 * var(--hud-u)); line-height: calc(26 * var(--hud-u)); color: #ddd2ba; text-shadow: inherit; }
    .tv-layout .hud .hud-heart {
      width: calc(26 * var(--hud-u)); height: calc(26 * var(--hud-u)); margin-left: calc(12 * var(--hud-u)); vertical-align: middle; color: #e2493d;
    }
    .tv-layout .hud.low .hud-heart { display: inline-block; animation: hud-pulse 1.2s ease-in-out infinite; }
    .tv-layout .hud.low .hp .track { box-shadow: 0 0 0 2px #fff, 0 0 0 4px #e2493d; }
    .tv-layout .hud.low .hud-danger {
      display: block; position: fixed; z-index: -1; top: 0; right: 0; bottom: 0; left: 0;
      background: radial-gradient(farthest-corner, rgba(150,10,16,0) 74%, rgba(150,10,16,.62));
    }
    @keyframes hud-pulse { 0%, 100% { opacity: 1 } 50% { opacity: .4 } }
    @media (prefers-reduced-motion: reduce) { .hud .fill, .hud .trail { transition: none } .tv-layout .hud.low .hud-heart { animation: none } }
  `;
  document.head.appendChild(style);
}

const HEART = [{ d: 'M12 21C5 15.5 2.5 12 2.5 8.3A5 5 0 0 1 12 6a5 5 0 0 1 9.5 2.3C21.5 12 19 15.500 12 21z' }];

export function createHud(initial: HudStats, parent: HTMLElement = document.body): HudHandle {
  ensureStyles();

  const el = document.createElement('div');
  el.className = 'hud';
  el.innerHTML = `
    <div class="hud-danger"></div>
    <div class="hud-level"></div>
    <div class="hud-bars">
      <div class="hud-bar hp"><div class="track"><div class="trail"></div><div class="fill"></div></div><div class="num"><b></b><small></small></div></div>
      <div class="hud-bar mp"><div class="track"><div class="fill"></div></div><div class="num"><b></b><small></small></div></div>
      <div class="hud-bar xp"><div class="track"><div class="fill"></div></div><div class="num"><b></b></div></div>
    </div>
    <div class="hud-facts"></div>
  `;
  el.querySelector('.hp .num')?.append(createIcon(HEART, 'hud-heart'));
  parent.appendChild(el);
  document.documentElement.classList.add('in-game');

  const levelEl = el.querySelector('.hud-level') as HTMLElement;
  const find = (selector: string): HTMLElement => el.querySelector(selector) as HTMLElement;
  const trail = find('.trail');
  const bars = { hp: barParts('.hp'), mp: barParts('.mp'), xp: barParts('.xp') };
  function barParts(bar: string) {
    return { fill: find(bar + ' .fill'), now: find(bar + ' b'), max: el.querySelector(bar + ' small') };
  }
  const share = (value: number, max: number): number => max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const text = (node: Element, value: string): void => { if (node.textContent !== value) node.textContent = value; };

  function setStats(stats: HudStats): void {
    const health = share(stats.health, stats.maxHealth);
    // The trail follows the same value later (its CSS delay), so a loss stays in view for a moment.
    bars.hp.fill.style.transform = trail.style.transform = `scaleX(${health})`;
    bars.mp.fill.style.transform = `scaleX(${share(stats.mana, stats.maxMana)})`;
    bars.xp.fill.style.transform = `scaleX(${share(stats.levelPercent, 100)})`;
    text(bars.hp.now, String(stats.health));
    text(bars.hp.max!, ` / ${stats.maxHealth}`);
    text(bars.mp.now, String(stats.mana));
    text(bars.mp.max!, ` / ${stats.maxMana}`);
    text(bars.xp.now, `${stats.levelPercent}% XP`);
    text(levelEl, String(stats.level));
    el.classList.toggle('low', stats.maxHealth > 0 && health <= LOW_HEALTH);
  }

  let factsShown = '';
  function setFacts(facts: readonly HudFact[]): void {
    const now = JSON.stringify(facts);
    if (now === factsShown) return;
    factsShown = now;
    find('.hud-facts').replaceChildren(...facts.map(({ name, value }) => {
      const fact = document.createElement('span');
      fact.append(name + ' ', Object.assign(document.createElement('b'), { textContent: value }));
      return fact;
    }));
    // What stands below the bars moves down by one line (tv.css, statusBar.ts).
    document.documentElement.classList.toggle('hud-has-facts', facts.length > 0);
  }

  setStats(initial);

  return {
    el,
    setStats,
    setFacts,
    setVisible: (visible) => { el.style.display = visible ? '' : 'none'; },
    destroy: () => { document.documentElement.classList.remove('hud-has-facts', 'in-game'); el.remove(); },
  };
}
