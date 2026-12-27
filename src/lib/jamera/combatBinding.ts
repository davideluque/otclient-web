import { battleCandidates } from './battleBinding';
import { debugConsole } from '../debugConsole';
import { createSpellBar, type SpellBarHandle, type SpellDef as BarSpell } from '../spellBar';
import { loadSpellSlots, spellByWords, spellIconUrl, spellSymbol } from '../spells';
import { isReady, parseHotkey } from '../hotkey';
import { heldBackText, playerInTheWay } from '../combat/strikeSafety';
import { attackNeeds, SECURE_OFF_TEXT, toldAboutSkull, type AttackNeeds } from '../combat/playerAttack';
import type { GameClient } from '../net/common/GameClient';
import type { ChatMessage } from '../net/common/types';
import type { GameWorld } from '../GameWorld';
import { Direction } from '../player';
import type { ChannelListRequests } from '../chat/channelListRequests';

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
export interface NextMonster { id: number; name: string; x: number; y: number; distance: number }

export interface CombatBindingHandle {
  /** Re-read the configured spell slots (the customizer's apply hook). */
  reloadSpells(): void;
  confirmStop(): void;
  /**
   * Casts a spell from a slot or hotkey. `facing` is a turn sent just before, which the world does
   * not show yet. With secure mode on, a strike at a player who is not being fought is not cast.
   */
  cast(words: string, facing?: number): boolean;
  cooldownUntil(words: string): number;
  /** Mana the spell costs, 0 when it is not known. */
  manaCost(words: string): number;
  castSlot(index: number): void;
  /** Whether auto-attack is engaged (tests + the Settings toggle read this). */
  readonly attacking: boolean;
  /** The currently attacked creature id (0 = none) — battle list highlight. */
  readonly targetId: number;
  /** Programmatic engage/disengage — the Settings toggle's entry point. */
  setAttacking(on: boolean): void;
  /**
   * Attack a specific creature (battle list tap), independently of automatic targeting.
   * Keep the chosen target until it dies or leaves sight.
   * The same id again disengages. Returns false if the creature is no longer eligible.
   */
  attackTarget(id: number): boolean;
  /** What it takes to attack this creature now; 'never' also for one that is out of sight. */
  attackNeeds(id: number): AttackNeeds;
  /**
   * Attack exactly this creature, a player too, also with a controller. It never stops an attack.
   * `held`: the player held the button for it, so secure mode goes off until this fight is over.
   */
  fight(id: number, held?: boolean): boolean;
  /** The character died: the fight is over, and there is nobody to tell the server about. */
  fightOver(): void;
  /**
   * The next (1) monster by turns, the nearest first, or the one before it (-1). The Battle list shows its target
   * at the top and the others by distance; whose turn it was is not seen there.
   */
  attackNextMonster(step?: 1 | -1): void;
  /** The monster the next press would attack, of those at most `within` tiles away; null when there is none but the target. */
  nextMonster(within?: number): NextMonster | null;
  /** Told at once when another creature, or none, becomes the target. */
  onTarget?(changed: () => void): void;
  /**
   * Follow a creature (0xA2). The server clears the attack target when it
   * starts following, so the auto-attack toggle and target are released
   * locally without sending a separate Attack(0).
   */
  followTarget(id: number): boolean;
  /** Whom the character follows, 0 for nobody: the green mark. */
  readonly followId: number;
  /** Before the player walks: a server goes on following after each step, so it is told to stop, as the original client does. */
  stopFollowing(): void;
  /** The server echoed a message from this character. */
  said(message: ChatMessage): void;
  /** 0xBE — cancel attack, follow and walking; also releases auto-attack. */
  stopAll(): void;
  destroy(): void;
}

/** Changing the target again within this time goes on to the next monster; later it starts with the nearest. */
const TURNS_MS = 3000;
const RETARGET_MS = 500;
const CANCEL_RETRY_MS = 5000;
/** A cast that failed can be tried again after this; a longer cooldown counts once the server repeats the words. */
const UNCONFIRMED_MS = 4000;
/** A channel list not back by then is treated as lost, so auto-attack can't stall on it. */
const STOP_BARRIER_TIMEOUT_MS = 5000;

/** The configured right-side slots, resolved through the registry. */
function slotSpells(): BarSpell[] {
  return loadSpellSlots().map((words) => {
    const def = spellByWords(words);
    return {
      id: words,
      label: def ? `${spellSymbol(def)} ${def.name.split(' ')[0]}` : words,
      disabledReason: def?.parameter ? `Requires ${def.parameter}. Cast from chat.` : undefined,
      iconUrl: def ? spellIconUrl(def) : null,
      cooldownMs: def?.cooldownMs ?? 2000,
    };
  });
}

export function bindCombat(client: GameClient, world: GameWorld, restrict: boolean | (() => boolean) = false,
  chase?: { readonly movementRevision?: number; readonly modes?: { readonly state: { readonly chase: boolean; readonly secure?: boolean } }; beforeTarget(): void; deliberateTarget(): void; stopChase(): void;
    readonly secureLifted?: boolean; liftSecure?(): boolean; restoreSecure?(): void },
  channelLists?: ChannelListRequests, movesOtherwise?: () => void, notice?: (text: string) => void): CombatBindingHandle {
  const protocol = client.getProtocol();
  // A controller that loads mid-session starts restricting targets to monsters then.
  const restrictTargets = () => typeof restrict === 'function' ? restrict() : restrict;
  let attacking = false;
  let currentTarget = 0, targetName: string | undefined, followed = 0;
  let stopBeforeSelection = false;
  let awaitingChannelList = false;
  let queuedTarget: { id: number; deliberate: boolean; chosen: boolean; movementRevision?: number } | null = null;
  /** The player this fight is with while secure mode is off for it. */
  let foe = 0;
  const targetListeners: (() => void)[] = [];
  const endSecureOff = (): void => {
    if (!foe) return;
    foe = 0;
    chase?.restoreSecure?.();
  };
  const setTarget = (id: number): void => {
    // Whatever ended the fight or chose somebody else, it comes through here.
    if (id !== foe) endSecureOff();
    if (id === currentTarget) return;
    currentTarget = id;
    targetName = world.getCreature(id)?.name;
    world.onChange?.();
    for (const changed of targetListeners) changed();
  };
  /** The target is a player whom I would not attack like this any more: now in my party or guild, or somebody else who got the same id. */
  const turned = (): boolean => {
    const creature = currentTarget ? world.getCreature(currentTarget) : undefined;
    return !!creature && world.creatureKind(currentTarget) === 'player' && (creature.name !== targetName || attackNeeds(creature, 'player', false) === 'never');
  };
  const setFollowed = (id: number): void => {
    if (id === followed) return;
    followed = id;
    world.onChange?.();
    for (const changed of targetListeners) changed();
  };
  const retryAfter = new Map<number, number>();

  const send = (packet: { toUint8Array(): Uint8Array }): boolean => {
    try {
      return client.send(packet as Parameters<GameClient['send']>[0]);
    } catch (e) {
      debugConsole?.warn('[jamera] combat send failed:', e instanceof Error ? e.message : e);
      return false;
    }
  };

  const deadlines = new Map<string, { until: number; full: number }>();
  const cooldownUntil = (binding: string): number => deadlines.get(parseHotkey(binding).spell?.words ?? binding)?.until ?? 0;
  function cast(binding: string, facing?: number): boolean {
    const hotkey = parseHotkey(binding), { spell } = hotkey;
    const now = performance.now();
    if (!spell || !isReady(hotkey)) return false;
    if (turned()) retarget(); // The spell must not hit them because of a fight that is over.
    const { words } = spell;
    if (now < cooldownUntil(words) || client.getState() !== 'in_game') return false;
    const inTheWay = playerInTheWay({
      world, facing, foe: chase?.secureLifted ? foe : 0,
      // While it is off for one fight, no server spares the others.
      safety: chase?.secureLifted || !protocol.player.secureSparesPlayers && (chase?.modes?.state.secure ?? false),
      // A newly chosen target is not the server's until its attack is sent.
      targetId: queuedTarget ? 0 : currentTarget,
      isPlayerId: protocol.creature.isPlayerId, strikeFollowsTarget: protocol.player.strikesFollowTarget ?? false,
    }, spell);
    if (inTheWay) { notice?.(heldBackText(inTheWay)); return false; }
    if (!send(protocol.chat.buildSay(spell.parameter ? binding : words))) return false;
    const wait = Math.min(spell.cooldownMs, UNCONFIRMED_MS);
    const sent = performance.now();
    deadlines.set(words, { until: sent + wait, full: sent + spell.cooldownMs });
    bar.triggerCooldown(words, wait);
    return true;
  }
  function said(message: ChatMessage): void {
    // A server can show spells as orange speech instead, when the player chose that.
    if (message.messageType !== 'say' && message.messageType !== 'monsterSay' || !message.position || message.toPlayer) return;
    const words = message.text.split('"')[0].trim().toLowerCase();
    const deadline = deadlines.get(words), now = performance.now();
    if (!deadline || deadline.until <= now || deadline.until === deadline.full) return;
    deadline.until = deadline.full;
    bar.triggerCooldown(words, deadline.until - now);
  }
  const mountBar = () => createSpellBar({ spells: slotSpells(), onCast: words => cast(words), externalCooldown: true });
  let bar: SpellBarHandle = mountBar();

  // The auto-attack toggle is the bar's corner anchor — the big button
  // the spell slots fan around (the MOBA basic-attack position). The
  // circle text flips ⚔/✋ via the DOM.
  const attackBtn = document.createElement('button');
  attackBtn.type = 'button';
  attackBtn.className = 'anchor';
  attackBtn.textContent = '⚔';
  attackBtn.style.borderColor = '#555';
  bar.el.prepend(attackBtn);

  function nextTarget(): number {
    // Sticky: keep the engaged target while it's still a valid kill
    // (alive, same floor) — only re-acquire when it drops out.
    if (currentTarget !== 0 && !turned()) {
      const current = world.getAllCreatures().find((c) => c.id === currentTarget);
      if (current && current.z === world.playerZ && current.health > 0 && world.canSee(current)) return currentTarget;
    }
    if (!attacking) return 0;
    const now = performance.now();
    for (const [id, deadline] of retryAfter) {
      if (deadline <= now) retryAfter.delete(id);
    }
    return battleCandidates(world, protocol.creature.isMonsterId)
      .find(candidate => !retryAfter.has(candidate.id))?.id ?? 0;
  }

  /**
   * The monsters attacked lately, the last one at the end. The next target is one that had no turn yet, nearest first,
   * then the one whose turn is longest ago. By distance alone, two monsters that move would swap places and take turns.
   */
  let turns: number[] = [], turnsAt = -Infinity;
  // After a kill, or when the target went away, the nearest comes first again.
  const recentTurns = (): number[] => performance.now() - turnsAt < TURNS_MS && (world.getCreature(currentTarget)?.health ?? 0) > 0 ? turns : [];
  function tookTurn(id: number): void {
    if (id === currentTarget) return; // Only now sent to the server: its turn began when it was chosen.
    const recent = recentTurns();
    turns = [...recent.length ? recent : [currentTarget], id].filter((turn, i, all) => all.lastIndexOf(turn) === i);
    turnsAt = performance.now();
  }
  /** The server just refused an attack on it, or stopped one: the others come first. */
  const refused = (id: number): boolean => (retryAfter.get(id) ?? 0) > performance.now();
  /** Every monster but the target, in the order of their turns. Of two just as near, the one in front comes first. */
  function due(within = Infinity): NextMonster[] {
    const recent = recentTurns(), facing = world.getCreature(world.playerCreatureId)?.direction;
    const frontX = world.playerX + (facing === Direction.East ? 1 : facing === Direction.West ? -1 : 0);
    const frontY = world.playerY + (facing === Direction.South ? 1 : facing === Direction.North ? -1 : 0);
    return world.getAllCreatures()
      .filter(({ id, z, health }) => id !== currentTarget && z === world.playerZ && health > 0 && protocol.creature.isMonsterId(id))
      .filter(creature => world.canSee(creature))
      .map(({ id, name, x, y }) => ({ id, name, x, y, distance: Math.max(Math.abs(x - world.playerX), Math.abs(y - world.playerY)),
        turn: refused(id) ? recent.length : recent.indexOf(id), front: x === frontX && y === frontY }))
      .filter(({ distance }) => distance <= within)
      .sort((a, b) => a.turn - b.turn || a.distance - b.distance || Number(b.front) - Number(a.front));
  }

  // Attack refusals and successful stops have the same untagged reply.
  // Request the channel list only when a new selection follows a stop. Its
  // distinct response arrives after both cancellations on the ordered stream.
  function sendStop(): void {
    queuedTarget = null;
    if (send(protocol.actions.buildAttack(0))) stopBeforeSelection = true;
  }
  /** `chosen`: the player meant exactly this one, so it need not be a monster. */
  function submitTarget(id: number, deliberate: boolean, chosen = false): void {
    if (currentTarget && currentTarget !== id && !awaitingChannelList && !stopBeforeSelection) sendStop();
    tookTurn(id);
    setTarget(id);
    if (awaitingChannelList || stopBeforeSelection) {
      queuedTarget = { id, deliberate, chosen, movementRevision: chase?.movementRevision };
      if (!awaitingChannelList && requestBarrier()) {
        awaitingChannelList = true;
        stopBeforeSelection = false;
      }
      return;
    }
    chase?.beforeTarget();
    setFollowed(0); // The server drops it with the attack, not before: one that still waits may never be sent.
    if (send(protocol.actions.buildAttack(id)) && deliberate) chase?.deliberateTarget();
    if (chase?.modes?.state.chase) movesOtherwise?.(); // The chase walks now.
  }
  // Without a shared queue the host calls confirmStop on every channel list.
  let barrierTimer: ReturnType<typeof setTimeout> | undefined;
  function requestBarrier(): boolean {
    const request = (): boolean => send(protocol.chat.buildRequestChannels());
    if (!channelLists) return request();
    const withdraw = channelLists.request(request, () => confirmStop());
    if (!withdraw) return false;
    clearTimeout(barrierTimer);
    barrierTimer = setTimeout(() => {
      withdraw();
      confirmStop();
    }, STOP_BARRIER_TIMEOUT_MS);
    return true;
  }
  function confirmStop(): void {
    if (!awaitingChannelList) return;
    clearTimeout(barrierTimer);
    awaitingChannelList = false;
    const queued = queuedTarget;
    queuedTarget = null;
    if (!queued) return;
    const valid = !turned() && battleCandidates(world, restrictTargets() && !queued.chosen ? protocol.creature.isMonsterId : undefined)
      .some(candidate => candidate.id === queued.id);
    if (valid) submitTarget(queued.id, queued.deliberate && queued.movementRevision === chase?.movementRevision, queued.chosen);
    else setTarget(0);
  }

  const retarget = (): void => {
    // As the server does: following ends with the last sight of them, also when either changes the floor.
    if (followed) {
      const who = world.getCreature(followed);
      if (!who || who.health <= 0 || who.z !== world.playerZ || !world.canSee(who)) setFollowed(0);
    }
    if ((!attacking && !currentTarget) || client.getState() !== 'in_game') return;
    const target = nextTarget();
    if (target !== currentTarget) {
      if (target) submitTarget(target, false);
      else {
        setTarget(0);
        sendStop();
      }
    }
  };
  const timer = setInterval(retarget, RETARGET_MS);

  // One state function shared by every control surface (the ⚔ circle
  // and the menu's Settings toggle) so they can't drift apart.
  const setAttacking = (on: boolean, explicitStop = true): void => {
    if (!on) chase?.stopChase();
    if (on && attacking) return;
    attacking = on;
    attackBtn.textContent = attacking ? '✋' : '⚔';
    attackBtn.style.borderColor = attacking ? '#d9534f' : '#555';
    if (!attacking) {
      if (explicitStop || currentTarget) sendStop();
      setTarget(0);
    } else {
      retarget();
    }
  };

  const dispatcher = client.getDispatcher();
  dispatcher.on(protocol.serverOpcodes.CancelTarget, (p) => {
    protocol.player.parseCancelTarget?.(p);
    if (awaitingChannelList || stopBeforeSelection) return;
    setFollowed(0);
    // The same packet reports a refusal, death, or loss of sight and carries no ID.
    // Keep the player's auto-attack preference and let the next poll reacquire.
    if (currentTarget) retryAfter.set(currentTarget, performance.now() + CANCEL_RETRY_MS);
    setTarget(0);
  });

  attackBtn.addEventListener('click', () => setAttacking(!attacking));

  const attackTarget = (id: number): boolean => {
    if (id && currentTarget === id) {
      setAttacking(false); // tap the engaged target again = stop, whoever it is
      return true;
    }
    const include = restrictTargets() ? protocol.creature.isMonsterId : undefined;
    if (!battleCandidates(world, include).some(candidate => candidate.id === id)) return false;
    submitTarget(id, true);
    return true;
  };

  const needs = (id: number): AttackNeeds => {
    const creature = battleCandidates(world, other => other === id).length ? world.getCreature(id) : undefined;
    if (!creature) return 'never';
    const lifted = !!chase?.secureLifted;
    return attackNeeds(creature, world.creatureKind(id), lifted ? id !== foe || turned() : chase?.modes?.state.secure ?? false);
  };
  const fight = (id: number, held = false): boolean => {
    if (turned()) retarget(); // That fight is over. This is a new one, perhaps with the same id.
    const need = needs(id);
    if (need === 'never' || need === 'hold' && !held) return false;
    if (need === 'hold') {
      foe = id; // First: a fight with somebody else ends here without secure mode going on in between.
      if (chase?.liftSecure?.()) notice?.(SECURE_OFF_TEXT);
      toldAboutSkull();
    }
    // Already the target: with secure mode off again its blows go on.
    if (currentTarget !== id) submitTarget(id, true, true);
    return true;
  };

  const releaseAttack = (): void => {
    chase?.stopChase();
    attacking = false;
    attackBtn.textContent = '⚔';
    attackBtn.style.borderColor = '#555';
    queuedTarget = null;
    setTarget(0);
    setFollowed(0);
  };
  const followTarget = (id: number): boolean => {
    if (client.getState() !== 'in_game' || id === world.playerCreatureId || !world.getAllCreatures().some((c) => c.id === id)) return false;
    movesOtherwise?.();
    releaseAttack();
    // The answer to an earlier stop looks like a refusal of this: tell them apart, as for a new target.
    if (stopBeforeSelection && !awaitingChannelList && requestBarrier()) {
      awaitingChannelList = true;
      stopBeforeSelection = false;
    }
    if (!send(protocol.actions.buildFollow(id))) return false;
    setFollowed(id);
    return true;
  };
  const stopFollowing = (): void => {
    if (!followed) return;
    setFollowed(0);
    send(protocol.actions.buildFollow(0));
  };
  const stopAll = (): void => {
    movesOtherwise?.();
    releaseAttack();
    send(protocol.actions.buildCancelMove());
  };

  const reloadSpells = (): void => {
    // Rebuild the bar with the new slots; the ⚔ circle rides the bar,
    // so re-prepend it (it keeps its current visual state).
    bar.destroy();
    bar = mountBar();
    for (const [words, { until }] of deadlines) {
      const remaining = until - performance.now();
      if (remaining > 0) bar.triggerCooldown(words, remaining);
    }
    bar.el.prepend(attackBtn);
  };

  return {
    reloadSpells,
    confirmStop,
    cast,
    said,
    cooldownUntil,
    manaCost: binding => protocol.player.spellMana?.[parseHotkey(binding).spell?.words ?? binding] ?? 0,
    castSlot: index => bar.castSlot(index),
    get attacking() { return attacking; },
    get targetId() { return currentTarget; },
    setAttacking,
    attackTarget,
    attackNeeds: needs,
    fight,
    fightOver: releaseAttack,
    nextMonster: within => due(within)[0] ?? null,
    followTarget,
    get followId() { return followed; },
    stopFollowing,
    stopAll,
    onTarget: (changed) => { targetListeners.push(changed); },
    attackNextMonster(step = 1) {
      const candidates = battleCandidates(world, protocol.creature.isMonsterId);
      if (!candidates.length) {
        setAttacking(false, false);
        return;
      }
      const order = due().map(({ id }) => id);
      let next = order[0] ?? currentTarget;
      if (step < 0 && currentTarget && order.length) {
        // Back through the same order: this one is then the next to come.
        next = [...order].reverse().find(id => !refused(id)) ?? next;
        turns = [currentTarget, ...order.filter(id => id !== next)];
        turnsAt = performance.now();
      }
      if (next !== currentTarget) attackTarget(next);
      else if (awaitingChannelList || stopBeforeSelection) submitTarget(next, true);
      else chase?.deliberateTarget();
    },
    destroy: () => {
      dispatcher.off(protocol.serverOpcodes.CancelTarget);
      clearInterval(timer);
      clearTimeout(barrierTimer);
      if (currentTarget !== 0) send(protocol.actions.buildAttack(0));
      endSecureOff();
      bar.destroy();
    },
  };
}
