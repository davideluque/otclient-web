/**
 * Skill pane — the seven 7.6 skills with level + progress-to-next bars.
 * Self-contained component (joystick.ts pattern). The skill list and
 * (level, percent) pairs mirror the AddPlayerSkills wire layout (0xA1):
 * fist, club, sword, axe, distance, shielding, fishing — so wiring the
 * live packet later is a positional map.
 */
import { watchFade } from './ui/gamePanel';
import { makeDraggable } from './draggable';
import { dockedOr, paneSlot } from './openPanes';

export const SKILL_NAMES = [
  'Fist', 'Club', 'Sword', 'Axe', 'Distance', 'Shielding', 'Fishing',
] as const;

export type SkillName = (typeof SKILL_NAMES)[number];

/** Character stats shown above the skills (0xA0 AddPlayerStats fields). */
export interface CharacterStats {
  level: number;
  /** Progress to the next level, 0-100 — rendered as the RED bar. */
  levelPercent: number;
  experience: number;
  magicLevel: number;
  magicLevelPercent: number;
  capacity: number;
  soul: number;
}

export interface SkillPaneHandle {
  readonly el: HTMLElement;
  setSkill(name: SkillName, level: number, percent: number): void;
  /** Update the character block (level/xp/maglevel/cap/soul). */
  setStats(stats: CharacterStats): void;
  setVisible(visible: boolean): void;
  destroy(): void;
}

const STYLE_ID = 'skill-pane-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .skill-pane {
      /* Its places are in ui/phone.css, and below for a big screen. */
      position: fixed;
      width: calc(190*var(--px)); padding: calc(10*var(--px)) calc(12*var(--px));
      background: var(--gp-surface); color: var(--gp-text);
      border: 1px solid var(--gp-frame); border-radius: calc(4*var(--px));
      font-family: var(--gp-font); font-weight: 500; font-feature-settings: "lnum","tnum"; font-size: 0.87rem;
      z-index: 30; user-select: none;
      /* Compact: about the character block + four skills; the rest
         scrolls inside .skill-scroll. */
      max-height: min(48vh, 320*var(--px));
      display: flex; flex-direction: column; overflow: hidden;
    }
    .skill-pane .head {
      display: flex; justify-content: space-between; align-items: center;
      margin: 0 0 calc(8*var(--px));
    }
    .skill-pane h3 {
      margin: 0; font-family: var(--gp-title-font); font-size: 0.95rem; color: var(--gp-gold);
    }
    .skill-pane .head button {
      background: none; border: none; color: var(--gp-soft); font-size: 1.01rem;
      padding: 0 2px; cursor: pointer; line-height: 1;
    }
    .skill-pane .skill-scroll {
      overflow-y: auto; min-height: 0; overscroll-behavior: contain;
    }
    .skill-pane .skill { margin: calc(6*var(--px)) 0; }
    .skill-pane .skill .row {
      display: flex; justify-content: space-between; margin-bottom: 2px;
    }
    .skill-pane .skill .lvl { color: #fff; font-weight: bold; }
    .skill-pane .skill .bar {
      height: calc(5*var(--px)); border-radius: 3px; background: var(--gp-sunken);
      overflow: hidden;
    }
    .skill-pane .skill .bar .fill {
      height: 100%; background: #9a9a9a; transition: width 0.25s ease;
    }
    /* The character block above the skills. Level progress is THE red
       bar (Santiago's spec); magic level keeps the neutral fill. */
    .skill-pane .skill .bar .fill.level { background: #c0392b; }
    .skill-pane .statline {
      display: flex; justify-content: space-between; margin: 3px 0;
      color: var(--gp-soft);
    }
    .skill-pane .statline .val { color: #fff; font-weight: bold; }
    .skill-pane hr {
      border: none; border-top: 1px solid var(--gp-divider); margin: calc(8*var(--px)) 0;
    }
    /* No pointer to scroll it on a TV: everything fits, above the spell buttons. */
    /* Under the bars, and above the chat (#896). */
    /* With mouse and keyboard it can be moved. */
    .tv-layout:not(.computer) .skill-pane, .tv-layout.pad-input .skill-pane { top: var(--under-bars) !important; left: max(var(--game-inset-left, 0px), calc(20*var(--gp-u))) !important; right: auto !important; }
    .tv-layout .skill-pane { top: var(--under-bars); left: max(var(--game-inset-left, 0px), calc(20*var(--gp-u))); right: auto; transform: none; width: calc(230*var(--gp-u)); max-height: calc(100vh - var(--under-bars) - var(--game-inset-bottom, 0px) - 12*var(--gp-u)); padding: calc(8*var(--gp-u)) calc(14*var(--gp-u)); font-size: calc(18*var(--gp-u)); }
    .tv-layout .skill-pane h3 { font-size: calc(22*var(--gp-u)); }
    .tv-layout .skill-pane .skill { margin: calc(5*var(--gp-u)) 0; }
    /* Two columns: one would reach into the chat below. Clear of the character. */
    @media (min-width: 900px) and (min-height: 500px) {
      .tv-layout .skill-pane { width: calc(430*var(--gp-u)); }
      .tv-layout .skill-pane .skill-scroll { display: grid; grid-auto-flow: column; grid-template: repeat(6, auto) / 1fr 1fr; grid-column-gap: calc(24*var(--gp-u)); align-items: center; }
      .tv-layout .skill-pane hr { display: none; }
    }
  `;
  document.head.appendChild(style);
}

export interface SkillPaneOptions {
  /** Called when the header \u2715 is tapped — the owner flips its open state. */
  onClose?: () => void;
}

export function createSkillPane(
  parent: HTMLElement = document.body,
  opts: SkillPaneOptions = {},
): SkillPaneHandle {
  ensureStyles();

  const el = document.createElement('div');
  el.className = 'skill-pane';
  el.innerHTML = `
    <div class="head"><h3>Skills</h3><button type="button" class="gp-touch" aria-label="Close skills">\u2715</button></div>
    <div class="skill-scroll gp-list">
    <div class="skill" data-role="level">
      <div class="row"><span>Level</span><span class="lvl">—</span></div>
      <div class="bar"><div class="fill level" style="width:0%"></div></div>
    </div>
    <div class="statline"><span>Experience</span><span class="val" data-role="exp">—</span></div>
    <div class="skill" data-role="magic">
      <div class="row"><span>Magic</span><span class="lvl">—</span></div>
      <div class="bar"><div class="fill" style="width:0%"></div></div>
    </div>
    <div class="statline"><span>Capacity</span><span class="val" data-role="cap">—</span></div>
    <div class="statline"><span>Soul</span><span class="val" data-role="soul">—</span></div>
    <hr />
    </div>
  `;
  (el.querySelector('.head button') as HTMLButtonElement)
    .addEventListener('click', () => opts.onClose?.());

  const levelRow = el.querySelector('[data-role="level"]') as HTMLElement;
  const magicRow = el.querySelector('[data-role="magic"]') as HTMLElement;
  const expEl = el.querySelector('[data-role="exp"]') as HTMLElement;
  const capEl = el.querySelector('[data-role="cap"]') as HTMLElement;
  const soulEl = el.querySelector('[data-role="soul"]') as HTMLElement;

  const rows = new Map<SkillName, { lvl: HTMLElement; fill: HTMLElement }>();
  for (const name of SKILL_NAMES) {
    const div = document.createElement('div');
    div.className = 'skill';
    div.innerHTML = `
      <div class="row"><span>${name}</span><span class="lvl">10</span></div>
      <div class="bar"><div class="fill" style="width:0%"></div></div>
    `;
    (el.querySelector('.skill-scroll') as HTMLElement).appendChild(div);
    rows.set(name, {
      lvl: div.querySelector('.lvl') as HTMLElement,
      fill: div.querySelector('.fill') as HTMLElement,
    });
  }
  parent.appendChild(el);
  const stopFade = watchFade(el.querySelector('.skill-scroll') as HTMLElement);
  const stopDragging = makeDraggable(el, el.querySelector('.head') as HTMLElement, 'skills');
  // The battle list makes room at the left meanwhile (tv.css).
  const slot = paneSlot(() => opts.onClose?.(), dockedOr());
  const mark = (open: boolean) => document.documentElement.classList.toggle('skills-open', open);
  mark(true);

  const clampPct = (p: number): string => `${Math.max(0, Math.min(100, p))}%`;

  return {
    el,
    setStats: (stats) => {
      (levelRow.querySelector('.lvl') as HTMLElement).textContent = String(stats.level);
      (levelRow.querySelector('.fill') as HTMLElement).style.width = clampPct(stats.levelPercent);
      (magicRow.querySelector('.lvl') as HTMLElement).textContent = String(stats.magicLevel);
      (magicRow.querySelector('.fill') as HTMLElement).style.width = clampPct(stats.magicLevelPercent);
      expEl.textContent = stats.experience.toLocaleString();
      capEl.textContent = String(stats.capacity);
      soulEl.textContent = String(stats.soul);
    },
    setSkill: (name, level, percent) => {
      const row = rows.get(name);
      if (!row) return;
      row.lvl.textContent = String(level);
      row.fill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    },
    // '' (not 'block') so the stylesheet's display:flex — which the
    // scroll clipping depends on — survives a hide/show round trip.
    setVisible: (visible) => { el.style.display = visible ? '' : 'none'; mark(visible); slot.set(visible); },
    destroy: () => {
      slot.set(false);
      stopFade();
      stopDragging();
      mark(false);
      el.remove();
    },
  };
}
