import { createHud, type HudHandle } from '../hud';
import { hudFacts, loadHudSkills } from '../hudSkills';
import { createSkillPane, SKILL_NAMES, type SkillName, type SkillPaneHandle } from '../skillPane';
import { createGameMenu, type GameMenuHandle, type GameMenuItem } from '../gameMenu';
import type { PanelButtonName } from '../ui/gamePanel';
import { somethingNewCarried } from '../items/hotkeyItems';
import type { GameClient } from '../net/common/GameClient';
import type { PlayerSkills, PlayerStats } from '../net/common/types';

/**
 * Feeds the HUD and skill pane from live player-state packets: 0xA0
 * stats land in the HUD bars, 0xA1 skills in the pane. The pane starts
 * hidden behind a game-menu entry — exactly the surface the gallery
 * prototyped. Registered after registerWireSkips so these override the
 * discard consumers.
 */
export interface StatsBindingHandle {
  readonly health: number | null;
  readonly maxHealth: number | null;
  readonly mana: number | null;
  /** Free capacity in whole ounces. */
  readonly capacity: number | null;
  readonly level: number | null;
  /** The choice of skills under the bars changed. */
  drawFacts(): void;
  /** Arrows and bolts left in the quiver, or null without one. */
  setAmmunition(left: number | null): void;
  destroy(): void;
}

/** 0xA1 wire order → gallery skill-pane display names. */
const WIRE_TO_PANE: ReadonlyArray<{ key: keyof PlayerSkills; name: (typeof SKILL_NAMES)[number] }> = [
  { key: 'fist', name: 'Fist' },
  { key: 'club', name: 'Club' },
  { key: 'sword', name: 'Sword' },
  { key: 'axe', name: 'Axe' },
  { key: 'distance', name: 'Distance' },
  { key: 'shielding', name: 'Shielding' },
  { key: 'fishing', name: 'Fishing' },
];

export function bindStats(
  client: GameClient,
  parent: HTMLElement = document.body,
  extraMenuItems: GameMenuItem[] = [],
  onStats?: (stats: PlayerStats) => void,
  /** Names the pad's buttons in the menu's line of hints. */
  buttonName?: () => PanelButtonName | null,
  /** The Skills pane was opened from the menu (with its close) or closed. */
  skillsToggled: (close: (() => void) | null) => void = () => {},
  /** What else the menu's Character entry offers, before Skills and after them. `top`: stands above it all. */
  { before = [], after: behind = [], top }: { before?: GameMenuItem[]; after?: GameMenuItem[]; top?: () => HTMLElement } = {},
): StatsBindingHandle {
  const protocol = client.getProtocol();
  const op = protocol.serverOpcodes;

  let health: number | null = null;
  let maxHealth: number | null = null;
  let mana: number | null = null;
  let capacity: number | null = null;
  let level: number | null = null;
  let hud: HudHandle | null = null;
  let pane: SkillPaneHandle | null = null;
  let paneOpen = false;
  let magicLevel = 0;
  const skillLevels = new Map<SkillName, number>();
  let ammunition: number | null = null;
  const drawFacts = () => hud?.setFacts([
    ...ammunition === null ? [] : [{ name: 'Ammo', value: String(ammunition) }],
    ...hudFacts(loadHudSkills(), { magicLevel, capacity: capacity ?? 0, skills: skillLevels }),
  ]);

  // The pane's own ✕ and the menu entry flip the SAME flag, so the next
  // menu tap re-opens instead of toggling into a hidden state.
  const makePane = (): SkillPaneHandle => {
    const created = createSkillPane(parent, {
      onClose: () => {
        paneOpen = false;
        created.setVisible(false);
      },
    });
    created.setVisible(paneOpen);
    return created;
  };

  const dispatcher = client.getDispatcher();
  dispatcher.on(op.PlayerStats, (p) => {
    const stats = protocol.player.parseStats(p);
    health = stats.health;
    maxHealth = stats.maxHealth;
    mana = stats.mana;
    if (capacity !== null && stats.capacity < capacity) somethingNewCarried();
    capacity = stats.capacity;
    level = stats.level;
    onStats?.(stats);
    if (!hud) hud = createHud(stats, parent);
    else hud.setStats(stats);
    magicLevel = stats.magicLevel;
    drawFacts();
    // The skills pane shows the character block from the same packet.
    if (!pane) pane = makePane();
    pane.setStats(stats);
  });
  dispatcher.on(op.PlayerSkills, (p) => {
    const skills = protocol.player.parseSkills(p);
    if (!pane) pane = makePane();
    for (const { key, name } of WIRE_TO_PANE) {
      pane.setSkill(name, skills[key].level, skills[key].percent);
      skillLevels.set(name, skills[key].level);
    }
    drawFacts();
  });

  const character: GameMenuItem = { label: 'Character', group: 'character', top, items: [...before, {
    label: 'Skills',
    on: () => paneOpen,
    onSelect: () => {
      paneOpen = !paneOpen;
      pane?.setVisible(paneOpen);
      skillsToggled(paneOpen ? () => { paneOpen = false; pane?.setVisible(false); } : null);
    },
  }, ...behind] };
  // What is opened most comes first: Inventory, Map, then Character.
  const after = extraMenuItems.findIndex(item => item.label === 'Map') + 1;
  const menu: GameMenuHandle = createGameMenu(
    [...extraMenuItems.slice(0, after), character, ...extraMenuItems.slice(after)], parent, buttonName);

  return {
    get health() { return health; },
    get maxHealth() { return maxHealth; },
    get mana() { return mana; },
    get capacity() { return capacity; },
    get level() { return level; },
    drawFacts,
    setAmmunition: left => { ammunition = left; drawFacts(); },
    destroy: () => {
      dispatcher.off(op.PlayerStats);
      dispatcher.off(op.PlayerSkills);
      hud?.destroy();
      pane?.destroy();
      menu.destroy();
    },
  };
}
