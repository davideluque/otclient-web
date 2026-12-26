import { createBattleList, type BattleListHandle } from '../battleList';
import type { GameWorld } from '../GameWorld';
import type { CombatBindingHandle } from './combatBinding';
import { showActionSheet, type ActionSheetHandle } from '../actionSheet';
import { buildPartyPacket, inParty, partyActionsFor, partySheetActions, sharedExpAction, type PartyHost } from '../partyActions';
import type { InteractionsHandle } from './interactions';
import { watchPress } from '../pressHold';

/**
 * Live battle list: visible creatures on the player's floor in one order
 * on every screen (see battleOrder), refreshed on a timer (the renderer
 * owns world.onChange).
 * Tapping an entry routes through the combat binding's attackTarget —
 * the ⚔ circle, the sticky retarget logic, and the highlight all stay
 * in sync because the combat binding owns the single source of truth.
 */
export interface BattleBindingHandle {
  readonly list: BattleListHandle;
  setVisible(visible: boolean): void;
  readonly visible: boolean;
  /** While a controller's mark is in the list, nobody changes places. New creatures join at the end. */
  holdOrder(hold: boolean): void;
  destroy(): void;
}

const REFRESH_MS = 500;

/** Living neighbours on this floor, nearest first. Ties keep world order. */
export function battleCandidates(world: GameWorld, include?: (id: number) => boolean) {
  return world.getAllCreatures()
    .filter((c) => c.id !== world.playerCreatureId && c.z === world.playerZ && c.health > 0 && world.canSee(c)
      && (!include || include(c.id)))
    .map((c) => ({
      id: c.id, name: c.name, healthPercent: c.health, skull: c.skull, shield: c.shield, sharedExp: c.sharedExp,
      dist: Math.max(Math.abs(c.x - world.playerX), Math.abs(c.y - world.playerY)),
    }))
    .sort((a, b) => a.dist - b.dist);
}

const PLACE = { monster: 1, player: 2, npc: 3 };

/** The order of the Battle list: the target, the other monsters, the players, the NPCs. Each group keeps the order given. */
export function battleOrder<T extends { id: number }>(near: T[], targetId: number, kind: (id: number) => keyof typeof PLACE): T[] {
  const place = ({ id }: T): number => id === targetId ? 0 : PLACE[kind(id)];
  return [...near].sort((a, b) => place(a) - place(b));
}

export function bindBattleList(
  world: GameWorld,
  combat: () => CombatBindingHandle | null,
  interactions: () => Pick<InteractionsHandle, 'useWithArmed' | 'useWithBattleTarget'> | null = () => null,
  parent: HTMLElement = document.body,
  party?: PartyHost,
): BattleBindingHandle {
  let sheet: ActionSheetHandle | null = null;
  const list = createBattleList({
    onContext: party ? (id) => {
      const creature = world.getCreature(id);
      if (!creature) return false;
      const actions = partySheetActions(party, partyActionsFor(creature, party.selfShield(), party.isPlayerId(id)));
      if (!actions.length) return false;
      sheet?.close();
      sheet = showActionSheet({ title: creature.name || 'Player', actions });
      return true;
    } : undefined,
    onLeaveParty: party ? () => {
      party.send(party.party.buildLeave());
    } : undefined,
    onToggleSharedExp: party ? () => {
      const [toggle] = sharedExpAction(party.party, party.selfShield(), party.selfSharedExp?.());
      if (toggle) party.send(buildPartyPacket(party.party, toggle));
    } : undefined,
    // With a rune/use-with item armed, the row is the target, not an attack.
    onSelect: (id) => {
      const use = interactions();
      if (use?.useWithArmed) use.useWithBattleTarget(id);
      else combat()?.attackTarget(id);
    },
    // The menu toggle reads `visible` back, so ✕ stays in sync for free.
    onClose: () => list.setVisible(false),
  }, parent);

  const press = watchPress(list.el);
  let marked = false;
  let shown: number[] = [];

  const refresh = (): void => {
    // Nobody changes places under a finger, the mouse or the controller's mark.
    const still = marked || press.held;
    const targetId = combat()?.targetId ?? 0, followId = combat()?.followId ?? 0;
    const near = battleCandidates(world);
    // The target and whoever is followed always have their row, also in a crowd.
    // The nearest of all kinds are in the list, so that a crowd of monsters pushes no player out of it.
    const entries = battleOrder(near, targetId, id => world.creatureKind(id))
      .filter((entry) => near.indexOf(entry) < 25 || entry.id === targetId || entry.id === followId || still && shown.includes(entry.id))
      .map((entry) => ({ ...entry, targeted: entry.id === targetId, followed: entry.id === followId }));
    if (still) {
      const place = ({ id }: { id: number }): number => shown.includes(id) ? shown.indexOf(id) : shown.length;
      entries.sort((a, b) => place(a) - place(b));
    }
    shown = entries.map(({ id }) => id);
    list.setEntries(entries, near.length, still);
    // The party's buttons stand above the rows and would push them down.
    if (party && !still) {
      const selfShield = party.selfShield();
      list.setInParty(inParty(selfShield));
      list.setSharedExpLabel(sharedExpAction(party.party, selfShield, party.selfSharedExp?.())[0]?.label ?? null);
    }
  };

  refresh();
  combat()?.onTarget?.(() => { if (list.visible) refresh(); });
  const timer = setInterval(() => {
    if (list.visible) refresh();
  }, REFRESH_MS);

  return {
    list,
    get visible() { return list.visible; },
    setVisible: (v) => list.setVisible(v),
    holdOrder: (hold) => {
      marked = hold;
      if (!hold && list.visible) refresh();
    },
    destroy: () => {
      clearInterval(timer);
      press.destroy();
      sheet?.close();
      list.destroy();
    },
  };
}
