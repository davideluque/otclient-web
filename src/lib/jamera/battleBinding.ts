import { createBattleList, type BattleListHandle } from '../battleList';
import type { GameWorld } from '../GameWorld';
import type { CombatBindingHandle } from './combatBinding';
import { showActionSheet, type ActionSheetHandle } from '../actionSheet';
import { buildPartyPacket, inParty, partyActionsFor, partySheetActions, sharedExpAction, type PartyHost } from '../partyActions';
import type { InteractionsHandle } from './interactions';

/**
 * Live battle list: visible creatures on the player's floor, sorted by
 * distance, refreshed on a timer (the renderer owns world.onChange).
 * Tapping an entry routes through the combat binding's attackTarget —
 * the ⚔ circle, the sticky retarget logic, and the highlight all stay
 * in sync because the combat binding owns the single source of truth.
 */
export interface BattleBindingHandle {
  readonly list: BattleListHandle;
  setVisible(visible: boolean): void;
  readonly visible: boolean;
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

  const refresh = (): void => {
    const targetId = combat()?.targetId ?? 0, followId = combat()?.followId ?? 0;
    const near = battleCandidates(world);
    // The target and whoever is followed always have their row, also in a crowd.
    const entries = near.filter((entry, i) => i < 25 || entry.id === targetId || entry.id === followId)
      .map((entry) => ({ ...entry, targeted: entry.id === targetId, followed: entry.id === followId }));
    list.setEntries(entries, near.length);
    if (party) {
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
    destroy: () => {
      clearInterval(timer);
      sheet?.close();
      list.destroy();
    },
  };
}
