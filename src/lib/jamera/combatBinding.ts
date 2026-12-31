import { battleCreatures } from './battleBinding';
import { debugConsole } from '../debugConsole';
import { isReady, parseHotkey } from '../hotkey';
import { heldBackText, playerInTheWay } from '../combat/strikeSafety';
import { attackNeeds, NOT_YOUR_OWN_TEXT, SECURE_HOLDS_TEXT, SECURE_OFF_TEXT, toldAboutSkull, type AttackNeeds } from '../combat/playerAttack';
import type { GameClient } from '../net/common/GameClient';
import type { ChatMessage } from '../net/common/types';
import type { GameWorld } from '../GameWorld';
import { Direction } from '../player';
import type { ChannelListRequests } from '../chat/channelListRequests';

/**
 * Casting and attacking. What the player presses is elsewhere: touchHotkeysBinding.ts, gamepad/runtime.ts.
 *
 * - Spells in 7.6 are cast by SAYING the words: a cast goes out as
 *   the regular Say packet, so casts also appear in chat/bubbles like
 *   the original client.
 * - Attacking: one 0xA1 for a target, and the server keeps swinging at
 *   it on its own. Every 500ms the target is only re-checked for
 *   validity (alive, same floor). Nothing attacks the next monster by
 *   itself: that takes another press (#1127).
 */
export interface NextMonster { id: number; name: string; x: number; y: number; distance: number }

/** Whom the character fights or follows. `held`: secure mode is off for this fight. */
export interface Engaged { id: number; name: string | undefined; follow: boolean; held: boolean }

export interface CombatBindingHandle {
  confirmStop(): void;
  /** The fight or the follow of now, for the session after a lost connection. */
  readonly engaged: Engaged | null;
  /**
   * At the start of a session: goes on with this one as soon as it is in view. A character that stayed in the game fights on by
   * itself, and no server says whom: so without anybody to go on with, it is told to stop when the server shows that it is `fighting`.
   */
  goOn(before: Engaged | null, fighting: () => boolean): void;
  /**
   * Casts a spell from a slot or hotkey. `facing` is a turn sent just before, which the world does
   * not show yet. With secure mode on, a strike at a player who is not being fought is not cast.
   */
  cast(words: string, facing?: number): boolean;
  cooldownUntil(words: string): number;
  /** Mana the spell costs, 0 when it is not known. */
  manaCost(words: string): number;
  /** The currently attacked creature id (0 = none) — battle list highlight. */
  readonly targetId: number;
  /** Only a live attack, never a queued selection or a player now protected by secure mode. */
  readonly fairTargetId: number;
  /**
   * Attack a specific creature (battle list tap).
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
  /** A click on a monster or a player: attacks, and stops when it is the target. It never turns secure mode off, but says that it is on. */
  clickOn(id: number): void;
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
   * starts following, so the target is released locally without sending
   * a separate Attack(0).
   */
  followTarget(id: number): boolean;
  /** Whom the character follows, 0 for nobody: the green mark. */
  readonly followId: number;
  /** Before the player walks: a server goes on following after each step, so it is told to stop, as the original client does. */
  stopFollowing(): void;
  /** The server echoed a message from this character. */
  said(message: ChatMessage): void;
  /** 0xBE — cancel attack, follow and walking. */
  stopAll(): void;
  destroy(): void;
}

/** Changing the target again within this time goes on to the next monster; later it starts with the nearest. */
const TURNS_MS = 3000;
const TARGET_CHECK_MS = 500;
const CANCEL_RETRY_MS = 5000;
/** So often it looks for whom the character was fighting before the connection was lost. */
const LOOK_TRIES = 3;
/** A cast that failed can be tried again after this; a longer cooldown counts once the server repeats the words. */
const UNCONFIRMED_MS = 4000;
/** Tries closer together than this are one press: a held key repeats, and a quick second press belongs to the first. */
const SAME_PRESS_MS = 400;
/** A channel list not back by then is treated as lost, so an attack can't stall on it. */
const STOP_BARRIER_TIMEOUT_MS = 5000;

export function bindCombat(client: GameClient, world: GameWorld, restrict: boolean | (() => boolean) = false,
  chase?: { readonly modes?: { readonly state: { readonly chase: boolean; readonly secure?: boolean } }; beforeTarget(): void;
    readonly secureLifted?: boolean; liftSecure?(): boolean; restoreSecure?(): void },
  channelLists?: ChannelListRequests, movesOtherwise?: () => void, notice?: (text: string) => void): CombatBindingHandle {
  const protocol = client.getProtocol();
  // A controller that loads mid-session starts restricting targets to monsters then.
  const restrictTargets = () => typeof restrict === 'function' ? restrict() : restrict;
  let currentTarget = 0, targetName: string | undefined, followed = 0;
  let goingOn: Engaged | null = null, looks = 0, stillFighting: (() => boolean) | null = null;
  let stopBeforeSelection = false;
  let awaitingChannelList = false;
  let queuedTarget: { id: number; chosen: boolean } | null = null;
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

  /** `cast`: the server has said the words. */
  const deadlines = new Map<string, { until: number; full: number; cast?: true }>();
  const cooldownUntil = (binding: string): number => deadlines.get(parseHotkey(binding).spell?.words ?? binding)?.until ?? 0;
  /** When each spell was last tried, also in vain. */
  const tried = new Map<string, number>();
  /** The game holds a cast back itself: the same puff and white line that a server answers with, once for each press. */
  const holdBack = (words: string, why: string | null, now: number): false => {
    if (now - (tried.get(words) ?? -Infinity) > SAME_PRESS_MS) {
      world.puff();
      if (why) notice?.(why);
    }
    tried.set(words, now);
    return false;
  };
  function cast(binding: string, facing?: number): boolean {
    const hotkey = parseHotkey(binding), { spell } = hotkey;
    const now = performance.now();
    if (!spell || !isReady(hotkey)) return false;
    if (turned()) checkTarget(); // The spell must not hit them because of a fight that is over.
    const { words } = spell;
    if (client.getState() !== 'in_game') return false;
    if (now < cooldownUntil(words)) {
      // A cast that the server refused waits here too, for a reason that it has told already.
      return holdBack(words, deadlines.get(words)?.cast ? 'You are exhausted.' : null, now);
    }
    const inTheWay = playerInTheWay({
      world, facing, foe: chase?.secureLifted ? foe : 0,
      // While it is off for one fight, no server spares the others.
      safety: chase?.secureLifted || !protocol.player.secureSparesPlayers && (chase?.modes?.state.secure ?? false),
      // A newly chosen target is not the server's until its attack is sent.
      targetId: queuedTarget ? 0 : currentTarget,
      isPlayerId: protocol.creature.isPlayerId, strikeFollowsTarget: protocol.player.strikesFollowTarget ?? false,
    }, spell);
    if (inTheWay) return holdBack(words, heldBackText(inTheWay), now);
    if (!send(protocol.chat.buildSay(spell.parameter ? binding : words))) return false;
    const wait = Math.min(spell.cooldownMs, UNCONFIRMED_MS);
    const sent = performance.now();
    tried.set(words, sent);
    deadlines.set(words, { until: sent + wait, full: sent + spell.cooldownMs });
    return true;
  }
  function said(message: ChatMessage): void {
    // A server can show spells as orange speech instead, when the player chose that.
    if (message.messageType !== 'say' && message.messageType !== 'monsterSay' || !message.position || message.toPlayer) return;
    const words = message.text.split('"')[0].trim().toLowerCase();
    const deadline = deadlines.get(words), now = performance.now();
    if (!deadline || deadline.until <= now) return;
    deadline.cast = true;
    deadline.until = deadline.full;
  }

  /** The target is still a valid kill: alive, in sight and on the same floor. */
  function targetStands(): boolean {
    const current = turned() ? undefined : world.getAllCreatures().find((c) => c.id === currentTarget);
    return !!current && current.z === world.playerZ && current.health > 0 && world.canSee(current);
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
    return battleCreatures(world, { include: protocol.creature.isMonsterId })
      .filter(({ id }) => id !== currentTarget)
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
  function submitTarget(id: number, chosen = false): void {
    if (currentTarget && currentTarget !== id && !awaitingChannelList && !stopBeforeSelection) sendStop();
    tookTurn(id);
    setTarget(id);
    if (awaitingChannelList || stopBeforeSelection) {
      queuedTarget = { id, chosen };
      if (!awaitingChannelList && requestBarrier()) {
        awaitingChannelList = true;
        stopBeforeSelection = false;
      }
      return;
    }
    chase?.beforeTarget();
    setFollowed(0); // The server drops it with the attack, not before: one that still waits may never be sent.
    send(protocol.actions.buildAttack(id));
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
    const include = restrictTargets() && !queued.chosen ? protocol.creature.isMonsterId : undefined;
    const valid = !turned() && battleCreatures(world, { include, beyond: true })
      .some(candidate => candidate.id === queued.id);
    if (valid) submitTarget(queued.id, queued.chosen);
    else setTarget(0);
  }

  const checkTarget = (): void => {
    // As the server does: following ends with the last sight of them, also when either changes the floor.
    if (followed) {
      const who = world.getCreature(followed);
      if (!who || who.health <= 0 || who.z !== world.playerZ || !world.canSee(who)) setFollowed(0);
    }
    if (!currentTarget || client.getState() !== 'in_game' || targetStands()) return;
    setTarget(0);
    sendStop();
  };
  function lookForThem(): void {
    if (looks <= 0 || client.getState() !== 'in_game') return;
    if (currentTarget || followed) looks = 0; // The player was faster.
    if (!looks) { goingOn = null; return; }
    looks--;
    if (!goingOn) {
      if (stillFighting?.()) { looks = 0; sendStop(); }
      return;
    }
    const { id, name, follow, held } = goingOn;
    if (inView(id) && world.getCreature(id)?.name === name) {
      goingOn = null;
      if (follow) followTarget(id);
      else if (protocol.creature.isMonsterId(id)) submitTarget(id, true);
      else if (!fight(id, held)) sendStop();
    } else if (!looks) {
      goingOn = null;
      sendStop();
    }
  }
  const timer = setInterval(() => { lookForThem(); checkTarget(); }, TARGET_CHECK_MS);

  const stopAttack = (): void => {
    goingOn = null; looks = 0;
    if (currentTarget) sendStop();
    setTarget(0);
  };

  const dispatcher = client.getDispatcher();
  dispatcher.on(protocol.serverOpcodes.CancelTarget, (p) => {
    protocol.player.parseCancelTarget?.(p);
    if (awaitingChannelList || stopBeforeSelection) return;
    setFollowed(0);
    // The same packet reports a refusal, death, or loss of sight and carries no ID.
    if (currentTarget) retryAfter.set(currentTarget, performance.now() + CANCEL_RETRY_MS);
    setTarget(0);
  });

  const attackTarget = (id: number): boolean => {
    if (id && currentTarget === id) {
      stopAttack(); // tap the engaged target again = stop, whoever it is
      return true;
    }
    const include = restrictTargets() ? protocol.creature.isMonsterId : undefined;
    if (!battleCreatures(world, { include, beyond: true }).some(candidate => candidate.id === id)) return false;
    submitTarget(id);
    return true;
  };

  const inView = (id: number): boolean => battleCreatures(world, { include: other => other === id, beyond: true }).length > 0;
  const needs = (id: number): AttackNeeds => {
    const creature = inView(id) ? world.getCreature(id) : undefined;
    if (!creature) return 'never';
    const lifted = !!chase?.secureLifted;
    return attackNeeds(creature, world.creatureKind(id), lifted ? id !== foe || turned() : chase?.modes?.state.secure ?? false);
  };
  const fight = (id: number, held = false): boolean => {
    if (turned()) checkTarget(); // That fight is over. This is a new one, perhaps with the same id.
    const need = needs(id);
    if (need === 'never' || need === 'hold' && !held) return false;
    if (need === 'hold') {
      foe = id; // First: a fight with somebody else ends here without secure mode going on in between.
      if (chase?.liftSecure?.()) notice?.(SECURE_OFF_TEXT);
      toldAboutSkull();
    }
    // Already the target: with secure mode off again its blows go on.
    if (currentTarget !== id) submitTarget(id, true);
    return true;
  };

  const clickOn = (id: number): void => {
    if (currentTarget === id || protocol.creature.isMonsterId(id)) attackTarget(id);
    else if (!fight(id) && inView(id)) notice?.(needs(id) === 'hold' ? SECURE_HOLDS_TEXT : NOT_YOUR_OWN_TEXT);
  };

  const releaseAttack = (): void => {
    goingOn = null; looks = 0;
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
    const fighting = currentTarget !== 0;
    movesOtherwise?.();
    releaseAttack();
    if (send(protocol.actions.buildCancelMove()) && fighting) stopBeforeSelection = true; // The server answers this stop too.
  };

  return {
    confirmStop,
    get engaged() {
      const id = currentTarget || followed;
      return id ? { id, name: world.getCreature(id)?.name ?? targetName, follow: !currentTarget, held: id === foe } : goingOn;
    },
    goOn(before, fighting) {
      goingOn = before; stillFighting = fighting; looks = LOOK_TRIES;
      setTimeout(lookForThem); // The world comes with the message that begins the session.
    },
    cast,
    said,
    cooldownUntil,
    manaCost: binding => protocol.player.spellMana?.[parseHotkey(binding).spell?.words ?? binding] ?? 0,
    get targetId() { return currentTarget; },
    get fairTargetId() { return !queuedTarget && currentTarget && !turned() && needs(currentTarget) === 'press' ? currentTarget : 0; },
    attackTarget,
    attackNeeds: needs,
    fight,
    clickOn,
    fightOver: releaseAttack,
    nextMonster: within => due(within)[0] ?? null,
    followTarget,
    get followId() { return followed; },
    stopFollowing,
    stopAll,
    onTarget: (changed) => { targetListeners.push(changed); },
    attackNextMonster(step = 1) {
      const order = due().map(({ id }) => id);
      // The edge of the picture ends no fight with a monster. One with a player ends when no monster is there, as before.
      if (!order.length && !(targetStands() && protocol.creature.isMonsterId(currentTarget))) {
        stopAttack();
        return;
      }
      let next = order[0] ?? currentTarget;
      if (step < 0 && currentTarget && order.length) {
        // Back through the same order: this one is then the next to come.
        next = [...order].reverse().find(id => !refused(id)) ?? next;
        turns = [currentTarget, ...order.filter(id => id !== next)];
        turnsAt = performance.now();
      }
      if (next !== currentTarget) attackTarget(next);
      else if (awaitingChannelList || stopBeforeSelection) submitTarget(next);
    },
    destroy: () => {
      dispatcher.off(protocol.serverOpcodes.CancelTarget);
      clearInterval(timer);
      clearTimeout(barrierTimer);
      if (currentTarget !== 0) send(protocol.actions.buildAttack(0));
      endSecureOff();
    },
  };
}
