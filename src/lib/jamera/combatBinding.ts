import { debugConsole } from '../debugConsole';
import { createSpellBar, type SpellBarHandle } from '../spellBar';
import { loadSpellSlots, spellByWords, spellIconUrl } from '../spells';
import type { GameClient } from '../net/common/GameClient';
import type { GameWorld } from '../GameWorld';

/**
 * Combat controls: the gallery's spell-circle bar (bottom-right) wired
 * to real casting, plus a toggleable auto-attack.
 *
 * - Spells in 7.6 are cast by SAYING the words — onCast routes through
 *   the regular Say packet, so casts also appear in chat/bubbles like
 *   the original client.
 * - Auto-attack (⚔ toggle circle): acquire the nearest living monster
 *   on the player's floor and send 0xA1; the server keeps swinging at a
 *   set target on its own. The target is sticky — every 500ms it is
 *   only re-checked for validity (alive, same floor), and a new nearest
 *   is acquired when it drops, so a closer passer-by doesn't cause
 *   target dancing. Toggling off sends Attack(0) (stop).
 */
export interface CombatBindingHandle {
  /** Re-read the configured spell slots (the customizer's apply hook). */
  reloadSpells(): void;
  castSlot(index: number): void;
  /** Whether auto-attack is engaged (tests + the Settings toggle read this). */
  readonly attacking: boolean;
  /** The currently attacked creature id (0 = none) — battle list highlight. */
  readonly targetId: number;
  /** Programmatic engage/disengage — the Settings toggle's entry point. */
  setAttacking(on: boolean): void;
  /**
   * Attack a specific creature (battle list tap): engages auto-attack
   * with this exact target; the sticky logic keeps it until it dies.
   * The same id again disengages (classic battle-list toggle).
   */
  attackTarget(id: number): void;
  destroy(): void;
}

const RETARGET_MS = 500;
const CANCEL_RETRY_MS = 5000;

/** The configured right-side slots, resolved through the registry. */
function slotSpells(): Array<{ id: string; label: string; iconUrl: string | null; cooldownMs: number }> {
  return loadSpellSlots().map((words) => {
    const def = spellByWords(words);
    return {
      id: words,
      label: def ? `${def.icon} ${def.name.split(' ')[0]}` : words,
      iconUrl: def ? spellIconUrl(def) : null,
      cooldownMs: def?.cooldownMs ?? 2000,
    };
  });
}

export function bindCombat(client: GameClient, world: GameWorld): CombatBindingHandle {
  const protocol = client.getProtocol();
  let attacking = false;
  let currentTarget = 0;
  const retryAfter = new Map<number, number>();

  const send = (packet: { toUint8Array(): Uint8Array }): void => {
    try {
      client.send(packet as Parameters<GameClient['send']>[0]);
    } catch (e) {
      debugConsole?.warn('[jamera] combat send failed:', e instanceof Error ? e.message : e);
    }
  };

  let bar: SpellBarHandle = createSpellBar({
    spells: slotSpells(),
    onCast: (id) => send(protocol.chat.buildSay(id)),
  });

  // The auto-attack toggle is the bar's corner anchor — the big button
  // the spell slots fan around (the MOBA basic-attack position). The
  // circle text flips ⚔/✋ via the DOM.
  const attackBtn = document.createElement('button');
  attackBtn.type = 'button';
  attackBtn.className = 'anchor';
  attackBtn.textContent = '⚔';
  attackBtn.style.borderColor = '#555';
  bar.el.prepend(attackBtn);

  function nearestCreatureId(): number {
    // Sticky: keep the engaged target while it's still a valid kill
    // (alive, same floor) — only re-acquire when it drops out.
    if (currentTarget !== 0) {
      const current = world.getAllCreatures().find((c) => c.id === currentTarget);
      if (current && current.z === world.playerZ && current.health > 0) return currentTarget;
    }
    const now = performance.now();
    for (const [id, deadline] of retryAfter) {
      if (deadline <= now) retryAfter.delete(id);
    }
    let best = 0;
    let bestDist = Infinity;
    for (const c of world.getAllCreatures()) {
      if (retryAfter.has(c.id) || !protocol.creature.isMonsterId(c.id) || c.id === world.playerCreatureId || c.z !== world.playerZ || c.health <= 0) continue;
      const d = Math.max(Math.abs(c.x - world.playerX), Math.abs(c.y - world.playerY));
      if (d < bestDist) {
        bestDist = d;
        best = c.id;
      }
    }
    return best;
  }

  const retarget = (): void => {
    if (!attacking || client.getState() !== 'in_game') return;
    const target = nearestCreatureId();
    if (target !== currentTarget) {
      currentTarget = target;
      send(protocol.actions.buildAttack(target));
    }
  };
  const timer = setInterval(retarget, RETARGET_MS);

  // One state function shared by every control surface (the ⚔ circle
  // and the menu's Settings toggle) so they can't drift apart.
  const setAttacking = (on: boolean): void => {
    if (on === attacking) return;
    attacking = on;
    attackBtn.textContent = attacking ? '✋' : '⚔';
    attackBtn.style.borderColor = attacking ? '#d9534f' : '#555';
    if (!attacking && currentTarget !== 0) {
      currentTarget = 0;
      send(protocol.actions.buildAttack(0)); // stop
    } else {
      retarget();
    }
  };

  const dispatcher = client.getDispatcher();
  dispatcher.on(protocol.serverOpcodes.CancelTarget, () => {
    // The same packet reports a refusal, death, or loss of sight and carries no ID.
    // Keep the player's auto-attack preference and let the next poll reacquire.
    if (currentTarget) retryAfter.set(currentTarget, performance.now() + CANCEL_RETRY_MS);
    currentTarget = 0;
  });

  attackBtn.addEventListener('click', () => setAttacking(!attacking));

  const attackTarget = (id: number): void => {
    if (attacking && currentTarget === id) {
      setAttacking(false); // tap the engaged target again = stop
      return;
    }
    attacking = true;
    attackBtn.textContent = '✋';
    attackBtn.style.borderColor = '#d9534f';
    currentTarget = id;
    send(protocol.actions.buildAttack(id));
  };

  const reloadSpells = (): void => {
    // Rebuild the bar with the new slots; the ⚔ circle rides the bar,
    // so re-prepend it (it keeps its current visual state).
    bar.destroy();
    bar = createSpellBar({
      spells: slotSpells(),
      onCast: (id) => send(protocol.chat.buildSay(id)),
    });
    bar.el.prepend(attackBtn);
  };

  return {
    reloadSpells,
    castSlot: index => bar.castSlot(index),
    get attacking() { return attacking; },
    get targetId() { return attacking ? currentTarget : 0; },
    setAttacking,
    attackTarget,
    destroy: () => {
      dispatcher.off(protocol.serverOpcodes.CancelTarget);
      clearInterval(timer);
      if (attacking && currentTarget !== 0) send(protocol.actions.buildAttack(0));
      bar.destroy();
    },
  };
}
