import { createDevice, normalize, rawButtons, consumeProfileReset, forgetProfile, standardProfile, loadProfile, saveProfile, type Profile } from './device';
import type { Direction } from '../player';
import type { MapTileItem, WalkDirection } from '../net/common/types';
import { containerSlotPosition, inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import { gesturesSavedElsewhere, loadGestures, saveGestures } from './gesturePreferences';
import { showPopup } from '../ui/popup';
import { createLooting, type Looting } from './looting';
import { createLootRow } from './lootRow';
import { bindControllerWorld, type TalkTarget } from './worldControls';
import { openInventoryScreen, type InventoryHost, type InventoryScreen, type StartAt } from './inventoryScreen';
import { openUseWithAim, type Reach, type UseWithAim } from './useWithAim';
import { openMoveAim } from './moveAim';
import { openBattlePick, type BattlePick, type BattlePickHost } from './battlePick';
import type { FloorThing, OpenableThing, ThingRef } from '../jamera/interactions';
import { itemAmount } from '../items/itemAmount';
import { helpsYou, tapVerb } from '../items/itemVerb';
import { openNpcConversation, type Conversation, type HeardLine } from './npcConversation';

/** The NPC shop as the controller sees it: whose window is open, and closing it. */
/** Buttons a `data-pad-input` panel receives besides the D-pad, activate and back. */
const panelButtons = ['l1','r1','l2','r2','square','triangle'] as const;
export interface NpcShopHost {
  isOpen(): boolean;
  /** Whose shop is open, or null when none is or the server does not say (8.60). */
  owner(): string | null;
  /** Has a shop of this name opened since the login? */
  hasOpened(name: string): boolean;
  close(): void;
}
import { gestureBinding, gestureKey, gestureLabel, gestureNames, gestureThere, slotGesture } from './gestures';
import { activeFamily, buttonName, familyChoice, layerButtons, onFamilyChange, setDetectedPad, setFamilyChoice, slotButtons, slotCombo, slotNames } from './buttonNames';
import { buttons, idle, lootCloseButton, lootDropButton, lootUseButton, mapFrame, pickButtons, STICK_REST, type Button, type LootButton, type LootPad } from './mapping';
import { back, closeDialog, dialog, focusAction, focusStart, hasChoices, leaveAside, observeSurfaces, padInputTo, selectAndBack, topSurface } from './focus';
import { keyboardFrame, releaseKeyboard, textEntry } from './textKeyboard';
import { padUsed, setMissingButtons, showHints, type PadInputDetail } from '../ui/gamePanel';
import { loadLootButton, saveLootButton } from './bindings';
import { characterHotkeys } from './characterHotkeys';
import { createControllerHUD } from './hud';
import { showEmptyHotkeyHint, type HudState } from './hotkeySlots';
import { followInput, padUseEdges } from './inputSource';
import { DEAD_ZONE_FRACTION } from '../joystick';
import { openInputTester } from './inputTester';
import { calibrate } from './calibration';
import { nearbyNpc, openQuickPhrases } from './phrases';
import { createPadNews } from './padNews';
import type { GameWorld } from '../GameWorld';
import { hearingOf } from '../npcEarshot';
import { openBindings } from './editor';
import { loadVocation, whyNot, type HotkeyOwner } from './hotkeyOwner';
import { openNamePicker } from './namePicker';
import { parseHotkey, withName } from '../hotkey';
import { hotkeyName } from './hotkeyArt';
import { hotkeyItemHeals, useHotkeyItem } from '../items/hotkeyItems';
import { createHoldRing, type HoldHint } from './holdRing';
import { fixedPad, onPlayStyle } from '../playStyle';
import { loadHoldMs, saveHoldMs, type Holding } from '../holdTime';
import type { Letters } from '../letters/binding';
import type { CombatBindingHandle } from '../jamera/combatBinding';
import type { CombatModesBindingHandle } from '../jamera/combatModesBinding';
import { nextFightingStyle, toggleCombatMode } from '../combatButtons';
import { battleCandidates } from '../jamera/battleBinding';
import { launchAsksForMetrics, withLaunchMetrics } from '../jamera/launchMetrics';
import './controller.css';

/** The server opens a chest well within this, or not at all. */
const CHEST_MS = 1500;

export interface ControllerOptions {
  /** The pad whose press loaded controller support: it is connected at once. */
  firstPad?: number;
  letters?: Pick<Letters, 'ready' | 'ok' | 'again'>;
  /** The controller became, or stopped being, the input in use. */
  /** The controller took over or left, or the look changed. */
  inputChanged?: () => void;
  beforeInventory?: () => void;
  /** Speech meant for the NPC in the talk panel. */
  sayToNpc?: (text: string) => void;
  openMap?: () => void;
  /** The small map one step nearer or further. */
  zoomMinimap?: (by: 1 | -1) => void;
  /** Closes the large map. False when it was not open. */
  closeMap?: () => boolean;
}

/** How long a sent turn is trusted without the world showing it. */
const TURN_KNOWN_MS = 1500;

export function mountController(tv: boolean, cancelCharacterSelect: () => void, say: (text: string) => void, fullChat: () => void, turn: (direction: Direction) => void, deviceChanged: () => void,
  options: ControllerOptions = {}) {
  function relaunch(event: Event) {
    const detail = (event as CustomEvent).detail;
    if (String(detail?.resetPad) !== 'true') return;
    // The reload is this launch: carry its metrics flag, not the old page's (#692).
    const url = new URL(withLaunchMetrics(location.href, launchAsksForMetrics(detail)));
    url.searchParams.set('reset-pad','1');
    location.replace(url.href);
  }
  if (tv) {
    consumeProfileReset();
    document.addEventListener('webOSRelaunch', relaunch);
  }
  document.documentElement.classList.add('pad-active');
  let id: string | null = null;
  let profile: Profile | null = null;
  let controllerPaused = false;
  /**
   * A pad is there, works and is the input in use. `pad-input` alone also covers a TV with only its remote,
   * and a look the player fixed: without a press on the pad the buttons for a mouse or finger stay.
   */
  function markPlaying() {
    const root = document.documentElement;
    if (tv || fixedPad() === null) delete root.dataset.padUsed; else root.dataset.padUsed = input.used ? '1' : '0';
    root.classList.toggle('pad-playing', input.used && id !== null && profile !== null && !controllerPaused);
  }
  /** The controller just took over from the mouse or keyboard. */
  let tookOver = false;
  const input = followInput(pad => {
    document.documentElement.classList.toggle('pad-input', pad);
    markPlaying();
    // Open panels follow now: this same press may already move or select in them.
    document.dispatchEvent(new Event('pad-input-changed'));
    options.inputChanged?.();
  }, tv, window, escapeOfPad, { fixed: fixedPad, used: pad => { tookOver = pad; markPlaying(); if (!pad) reset(); options.inputChanged?.(); } });
  const otherTab = (event: StorageEvent) => {
    presets.savedElsewhere(event.key);
    if (gesturesSavedElsewhere(event.key)) Object.assign(gestures, loadGestures());
  };
  window.addEventListener('storage', otherTab);
  const stopPlayStyle = onPlayStyle(() => { markPlaying(); input.refresh(); });
  // The press that loaded controller support is pad use, even if it was released before the first frame.
  if (options.firstPad !== undefined) input.padUsed();
  document.documentElement.classList.toggle('pad-input', input.pad);
  markPlaying();
  const hint = document.createElement('p');
  hint.textContent = typeof navigator.getGamepads === 'function'
    ? 'Press any button on your controller.'
    : 'Gamepad API unavailable. Open device diagnostics to check controller inputs.';
  // A computer has mouse and keyboard, and a popup when a controller connects: there nothing is added to the page.
  if (tv) document.querySelector('.jamera-login')?.appendChild(hint);
  /** The hotkeys in use, and with which of them the game repeats. */
  const { words, repeat: repeatSlots, presets } = characterHotkeys;
  // A controller connected in the game uses what the player has there, also what could not be saved.
  if (!document.documentElement.classList.contains('in-game')) characterHotkeys.enter(null);
  let owner: HotkeyOwner | null = null;
  // A look applied when a walk stops can be overridden by the last step
  // the server still had queued; it is re-sent once that step settles.
  let pendingFace: { direction: Direction; until: number; retryAt: number } | null = null;
  /** The last turn sent, until the world shows it: a strike right after it lands where the character will face. */
  let turnSent: { direction: Direction; until: number } | null = null;
  // A short press can start and end between two looks of the walk controller: it still owes its step.
  let unseen: WalkDirection | null = null;
  let taps: WalkDirection[] = [];
  const gestures = loadGestures();
  let state = idle();
  /** Buttons first pressed in a menu and not let go since. */
  const menuPresses = new Set<Button>();
  let combat: CombatBindingHandle | null = null;
  let combatModes: CombatModesBindingHandle | null = null;
  let worldActions: ReturnType<typeof bindControllerWorld> | null = null;
  let chatWorld: {world: GameWorld; isNpc: (id: number) => boolean; listen?: (listener: (line: HeardLine) => void) => () => void;
    shop?: NpcShopHost; quiet?: (names: string[] | null) => void; lastAnswer?: (name: string) => string | null} | null = null;
  let conversation: Conversation | null = null;
  /** NPCs that opened no shop when asked, by name: they stay in mind until the page is loaded again. */
  const withoutShop = new Set<string>();
  let inventoryHost: InventoryHost | null = null;
  let inventory: InventoryScreen | null = null;
  /** Aims an item that "Use with…" armed, from whichever pane. */
  let aim: UseWithAim | null = null;
  let aimDone: (() => void) | null = null;
  let aimAt: { root: Parameters<typeof bindControllerWorld>[0]; world: GameWorld; interactions: Parameters<typeof bindControllerWorld>[2]; reach(): Reach } | null = null;
  /** Aiming from a body or the inventory: the original slot must still hold the item. */
  let aimValid: (() => boolean) | null = null;
  function followAim() {
    if (aimValid && !aimAt?.interactions.useWithArmed) aimValid = null;
    if (aimValid && !aimValid()) { aimValid = null; aimAt?.interactions.cancelUseWith(); }
    aim?.update();
    moving?.update();
    if (aimDone && !aim && !aimAt?.interactions.useWithArmed) { const done = aimDone; aimDone = null; done(); }
    if (aim || !aimAt?.interactions.useWithArmed || !input.used || currentScope()) return;
    const { root, world, interactions } = aimAt;
    const item = interactions.useWithItem;
    aim = openUseWithAim(root, world, interactions, {
      startOnSelf: !!aimDone, valid: aimValid,
      itemName: item === null ? null : inventoryHost?.nameOf(item) ?? null, targetId: combat?.targetId ?? 0,
      facing: world.getCreature(world.playerCreatureId)?.direction ?? null, reach: aimAt.reach, onClose: () => { aim = null; },
    });
  }
  let moving: ReturnType<typeof openMoveAim> | null = null;
  function startMove(item: FloorThing) {
    if (!aimAt) return;
    moving?.close();
    moving = openMoveAim(aimAt.root, aimAt.world, aimAt.interactions, item,
      { itemName: 'item' in item ? inventoryHost?.nameOf(item.thingId) ?? null : item.name, reach: aimAt.reach, onClose: () => { moving = null; } });
  }
  /** The large map belongs to the page, which also opens it with a mouse. */
  function showMap() {
    options.openMap?.();
  }
  /** The press that opened the inventory also closes it: the world's gestures rest while a panel is open. */
  function inventoryPressed(now: ReadonlySet<string>, before: ReadonlySet<string>): boolean {
    const l1 = now.has('l1');
    return (['touchpad', 'create', 'l3', 'r3'] as const).some(button => now.has(button) && !before.has(button)
      && gestures[gestureKey(button, l1, now.has('l2'))].press === 'action:inventory');
  }
  function showInventory(start?: StartAt, offer?: InventoryHost['offer'], again = false) {
    if (inventory) { inventory.close(); return; }
    if (!inventoryHost) return;
    const host = inventoryHost;
    options.beforeInventory?.();
    inventory = openInventoryScreen({ ...host, combatModes, offer, closed: () => { inventory = null; },
      aimDrop(drop) {
        if (!aimAt) { drop.done(null); return; }
        const { root, world, interactions, reach } = aimAt;
        aim = openUseWithAim(root, world, interactions, {
          drop, reach, itemName: null, targetId: 0, facing: null, onClose: () => { aim = null; },
        });
        return aim.close;
      },
      armUseWith: (from, done, valid) => { host.armUseWith(from, done); aimDone = done; aimValid = valid ?? null; } }, start, again);
  }
  /**
   * Being attacked while talking or trading (#720 review): drop the amount
   * sheet, the shop and the conversation without saying anything, so the
   * pad is back on walking and spells at once.
   */
  function leaveTradeOnAttack() {
    if (options.closeMap?.()) {
      worldHint = 'Under attack: closed the map.';
      hintUntil = performance.now() + 2500;
    }
    if (inventory) {
      inventory.close();
      worldHint = 'Under attack: closed the inventory.';
      hintUntil = performance.now() + 2500;
    }
    const shopOpen = chatWorld?.shop?.isOpen() === true;
    if (!conversation && !shopOpen) return;
    conversation?.close(); conversation = null;
    if (shopOpen) chatWorld?.shop?.close();
    worldHint = 'Under attack: left the conversation.';
    hintUntil = performance.now() + 2500;
    dirty = true;
  }
  let looting: Looting | null = null;
  let lootRow: ReturnType<typeof createLootRow> | null = null;
  /** What looting asks of the pad since the last frame. */
  let lootPad: LootPad | null = null;
  let lootButton: LootButton = loadLootButton();
  let isBody: (itemId: number) => boolean | null = () => null;
  /** A chest or bag that R3 opened: the inventory comes up with it. */
  let chest: { id: number; until: number } | null = null;
  /** The Battle list, and the mark in it while the D-pad has it (#946). */
  let battle: { list: BattlePickHost['battle']; openPrivate: (name: string) => void } | null = null;
  let pick: BattlePick | null = null;
  const pickPad: LootPad = { button: 'cross', press: 'pick', dpad: true };
  /** Whether a hold opens the list: the same people that would be in it. */
  const somebodyThere = (): boolean => !!battle && !!aimAt && battleCandidates(aimAt.world, combat ?? undefined).length > 0;
  function showBattle() {
    if (pick) { pick.close(); return; }
    const world = aimAt?.world, actions = worldActions;
    if (!actions) return;
    actions.release(); // A hold is not a tap.
    if (battle && world && combat) pick = openBattlePick({
      battle: battle.list, world, combat, tile: () => actions.options(talk), closed: () => { pick = null; },
      menu: id => actions.personMenu(id, {
        talk: npc => {
          if (actions.canHear(npc.id)) talk(npc);
          else { worldHint = 'Move closer to talk to ' + npc.name; hintUntil = performance.now() + 2500; }
        },
        message: name => { battle?.openPrivate(name); fullChat(); },
        trade: tradeWith,
      }),
    });
    if (!pick) actions.options(talk);
  }
  function tradeWith(id: number, name: string) {
    const interactions = aimAt?.interactions;
    inventory?.close();
    if (interactions) showInventory(undefined, { name, give: item => { interactions.armPartner(id, name); interactions.offerItem(item); } });
  }
  let hintUntil = 0;
  let worldHint = '';
  /** R3 on an NPC: the conversation panel greets it and keeps the replies one press away (#694). */
  const talk = (npc: TalkTarget) => {
    if (conversation?.el.isConnected && conversation.npc.id === npc.id) {
      conversation.focus();
      return;
    }
    conversation?.close();
    const self = chatWorld?.world.getCreature(chatWorld.world.playerCreatureId)?.name;
    chatWorld?.quiet?.([npc.name, ...self ? [self] : []]);
    conversation = openNpcConversation(npc, {
      say: options.sayToNpc ?? say,
      hears: chatWorld ? hearingOf(chatWorld.world).surely : undefined,
      listen: chatWorld?.listen,
      goOn: chatWorld?.lastAnswer?.(npc.name) ?? null,
      withoutShop,
      hasOpenedShop: name => chatWorld?.shop?.hasOpened(name) === true,
      shopOpen: () => chatWorld?.shop?.isOpen() === true,
      shopOwner: () => chatWorld?.shop?.owner() ?? null,
      distance: id => {
        const world = chatWorld?.world;
        const creature = world?.getCreature(id);
        if (!world || !creature || creature.z !== world.playerZ) return null;
        return Math.max(Math.abs(creature.x - world.playerX), Math.abs(creature.y - world.playerY));
      },
      closed: () => chatWorld?.quiet?.(null),
      ended: message => { worldHint = message; hintUntil = performance.now() + 2500; },
    });
  };
  function interactionLabel(layer: number, binding: string) {
    function taken(button: string) {
      if (layer || !lootPad || lootPad.press === 'none') return false;
      if (pick) return listButtons.has(button as Button);
      const loot = lootPad.button;
      if (button === loot) return true;
      return lootPad.press === 'take' && (button === lootCloseButton(loot) ||
        lootPad.use !== undefined && (button === lootUseButton(loot) || button === lootDropButton(loot)));
    }
    for (const name of gestureNames) {
      if (taken(name) || !gestureThere(name, (layer & 1) !== 0, (layer & 2) !== 0)) continue;
      if (gestures[name].press === binding) return gestureLabel(name);
      if (gestures[name].hold === binding) return 'Hold ' + gestureLabel(name);
    }
    const offset = layer * slotButtons.length;
    const slot = slotButtons.findIndex((button, i) => words[offset+i] === binding && !slotGesture(button, layer) && !taken(button));
    if (slot >= 0) return slotCombo(layer, slot);
    return '';
  }
  let hud: ReturnType<typeof createControllerHUD> | null = null;
  let holdMs = loadHoldMs();
  /** The drawn button of a hold on its way, and what it will do. */
  function holdHint({button, binding, since}: Holding): HoldHint {
    if (binding === 'action:battle' && !pick && !somebodyThere()) binding = 'action:tile-options';
    const label = binding === 'hold-cross' && currentScope()?.dataset.padHoldWord || (binding === 'hold-square' ? 'Choose the place' : binding === 'hold-cross' ? 'Move' : binding === 'hold-circle' ? 'Close' : parseHotkey(binding).item ? hotkeyName(binding) : gestureBinding(binding));
    return {name: button === 'cross' || button === 'circle' || button === 'square' ? buttonName(button) : gestureLabel(button), label, since};
  }
  const holdRing = createHoldRing(hold => hud?.holdHint(hold) ?? null);
  const hudState: HudState = {mana: null, manaCost: words => combat?.manaCost(words) ?? 0,
    usable: binding => whyNot(binding, loadVocation(owner), owner?.level() ?? null) === null, pressed: new Set(), taken: new Set()};
  const listButtons: ReadonlySet<Button> = new Set(pickButtons), noButtons: ReadonlySet<Button> = new Set();
  function showPrompt(ui: HTMLElement | null, now: number) {
    if (now < hintUntil && worldHint) hud?.prompt(worldHint);
    else if (closeNewPane && sayClose && !ui) hud?.prompt(buttonName('circle') + ' Close');
    else hud?.prompt('');
  }
  /** Closes the pane that was just opened from the menu, until the player does anything else (#813). */
  let closeNewPane: (() => void) | null = null, sayClose = true;
  /** The menu it was opened from, which takes a moment to go. */
  let paneMenu: HTMLElement | null = null;
  /** Circle closed that pane: no hotkey until it is let go. */
  let swallowed = false;
  let editor: ReturnType<typeof openBindings> | null = null;
  let disconnectedPad: ReturnType<typeof dialog> | null = null;
  const padNews = createPadNews(tv);
  let closedGame: ReturnType<typeof dialog> | null = null;
  let wizard: ReturnType<typeof calibrate> | null = null;
  let tester: ReturnType<typeof openInputTester> | null = null;
  function showTester(returnTo?: HTMLElement, holdChanged?: () => void) {
    tester?.close();
    tester = openInputTester(returnTo, { get: () => holdMs, set: ms => { holdMs = ms; saveHoldMs(ms); holdChanged?.(); } });
  }
  let scope: HTMLElement | null = null;
  let dirty = true;
  const arrowKeys = ['ArrowUp','ArrowRight','ArrowDown','ArrowLeft'];
  const configuredWindow = new URLSearchParams(location.search).get('padKeyMs');
  const duplicateMs = configuredWindow !== null && Number.isFinite(Number(configuredWindow))
    ? Math.max(0, Math.min(250, Number(configuredWindow))) : 80;
  const padKeys = new Map<string, number>();
  let heldPanelButton: { button: typeof panelButtons[number]; repeatAt: number } | null = null;
  const remoteKeys = new Map<string, number>();
  function recentRemote(key: string) {
    const at = remoteKeys.get(key);
    remoteKeys.delete(key);
    return duplicateMs > 0 && at !== undefined && performance.now()-at <= duplicateMs;
  }
  let lastCircle = -Infinity;
  let backTimer: ReturnType<typeof setTimeout> | undefined;
  let enterTimer: ReturnType<typeof setTimeout> | undefined;
  let suspended = false;
  const blur = () => { suspended = true; reset(); };
  const focus = () => { suspended = false; reset(); };
  let retryOnPress = false;
  let wasDown: readonly number[] = [], padDownAt = -Infinity;
  let rescue: ReturnType<typeof dialog> | null = null;

  // Drawn in the big-screen layout only (controller.css hides it elsewhere).
  const guide = document.createElement('aside');
  guide.className = 'tv-button-guide';
  // Panels outside the controller code redraw their button names on this.
  const stopFamily = onFamilyChange(() => { document.documentElement.dataset.padFamily = activeFamily(); });
  const guideLine = guide.appendChild(document.createElement('div'));
  guideLine.className = 'gp-hints';
  // A window of text has nothing to select.
  const drawGuide = () => showHints(guideLine, buttonName, !scope || hasChoices(scope) ? selectAndBack : [[['circle'],'Back']]);
  drawGuide();
  guideLine.addEventListener('pad-input', event => {
    event.preventDefault();
    const surface = currentScope(), { input } = (event as CustomEvent<PadInputDetail>).detail;
    if (input === 'back') goBack(surface);
    // Like the button itself, inside the panel in front: nothing there may be selected yet.
    else if (input === 'activate' && surface) focusAction(surface, 'activate');
  });
  const stopGuideNames = onFamilyChange(drawGuide);
  document.body.appendChild(guide);
  const observer = observeSurfaces(() => { dirty = true; });
  function currentScope() {
    if (dirty) {
      const top = topSurface();
      if (top !== scope) { scope?.removeAttribute('data-pad-top'); top?.setAttribute('data-pad-top',''); }
      scope = top;
      dirty = false;
      const own = !scope || scope.matches('[data-pad-dialog]') || scope.dataset.padInput !== undefined || !!scope.querySelector('.gp-hints'); // These carry their own hints.
      const card = scope?.querySelector('.gp-card');
      if (!own) (card ?? guide).appendChild(guideLine);
      if (scope?.contains(guideLine) || !own) drawGuide();
      guide.hidden = own || !!card;
      document.documentElement.classList.toggle('tv-modal-open', !!scope && !scope.matches('.quiet')); // The game stays as it was for a short reconnect.
      if (scope && padUsed()) focusStart(scope);
    }
    return scope;
  }
  function goBack(surface: HTMLElement | null) {
    const report = document.activeElement?.closest<HTMLElement>('[data-diagnostic-report]');
    if (report && surface?.contains(report)) report.querySelector<HTMLButtonElement>('[data-pad-back]')?.click();
    else if (surface?.matches('.jamera-login')) cancelCharacterSelect();
    else back(surface);
  }
  // Options toggles the game menu: from any depth it closes every open surface.
  // A surface may step back inside itself (the spell picker returns to its slot
  // grid), so keep going until nothing is open, within a fixed bound.
  function closeSurfaces() {
    for (let i = 0; i < 8; i++) {
      const top = topSurface();
      if (!top || top.matches('.jamera-login')) break;
      back(top);
    }
    dirty = true;
  }
  function reset() { releaseKeyboard(); clearTimeout(enterTimer); holdRing.stop(); padKeys.clear(); remoteKeys.clear(); taps = []; unseen = null; closeNewPane = null; state = idle(); dirty = true; worldActions?.showButton(false); markPlaying(); }
  function stopWizard() { wizard?.close(); wizard = null; reset(); }
  function startCalibration(returnTo?: HTMLElement) {
    if (!id) { showRescue(); return; }
    controllerPaused = retryOnPress = false;
    stopWizard();
    wizard = calibrate((learned) => {
      if (id !== null) saveProfile(id, learned);
      useProfile(learned);
      stopWizard();
      if (returnTo?.isConnected) { returnTo.focus(); showPopup('The controller is calibrated.'); }
      else showTester();
    }, () => {
      controllerPaused = !profile; retryOnPress = !tv && !profile; stopWizard();
      if (returnTo?.isConnected) returnTo.focus();
    });
  }
  function useProfile(next: Profile | null) {
    profile = next;
    markPlaying();
    setMissingButtons(next ? buttons.filter(button => !next[button]) : []);
    document.documentElement.dataset.padFamily = activeFamily(); // Open panels redraw their hints on this.
  }
  function useStandard() {
    if (!id) return;
    saveProfile(id,'standard');
    useProfile(standardProfile());
    controllerPaused = retryOnPress = false;
    reset();
  }
  function forgetCurrent() {
    if (id) forgetProfile(id);
    useProfile(null);
    controllerPaused = retryOnPress = true; // Its next press starts the calibration.
    reset();
  }
  function showRescue() {
    stopWizard();
    rescue?.close();
    closePadNotice();
    const panel = dialog('Controller recovery', null);
    rescue = panel;
    function close() { panel.close(); rescue = null; reset(); closedGame?.el.querySelector('button')?.focus(); }
    const calibrateButton = panel.button('Recalibrate', () => { close(); startCalibration(); });
    const standard = panel.button('Restore standard controls', () => {
      useStandard(); close();
    });
    const forget = panel.button('Forget this controller', () => {
      forgetCurrent(); close();
    });
    for (const button of [calibrateButton,standard,forget]) button.disabled = id === null;
    const without = panel.button('Continue without controller', () => { controllerPaused = true; close(); });
    without.dataset.padBack = '';
    (id ? calibrateButton : without).focus();
  }
  let noticeReturn: HTMLElement | null = null;
  function closePadNotice() {
    disconnectedPad?.close(); disconnectedPad = null; reset();
    if (noticeReturn?.isConnected && noticeReturn.getClientRects().length) noticeReturn.focus();
    noticeReturn = null;
  }
  function padNotice() {
    closePadNotice();
    noticeReturn = document.activeElement instanceof HTMLElement && document.activeElement.closest('.settings-pane.open,[data-pad-dialog]')
      ? document.activeElement : null;
    disconnectedPad = dialog('Controller disconnected. Reconnect and press a button.', null);
    const button = disconnectedPad.button('Continue without controller', closePadNotice);
    button.dataset.padBack = '';
    button.focus();
  }
  /** The game ended and nothing brings it back. While reconnecting, the login screen speaks for itself. */
  function networkNotice() {
    const panel = dialog('Game connection closed. Retry to return to login.', [[['cross'],'Select']]);
    closedGame = panel;
    const retry = panel.button('Retry', () => {
      panel.close(); closedGame = null; reset();
      if (id && !profile && !controllerPaused) startCalibration();
    });
    retry.dataset.padBack = '';
    retry.focus();
  }
  function nextPreset(now: number) {
    const several = presets.names().length > 1;
    presets.next();
    state = { ...state, repeatingSlots: 0 }; // A button still held was pressed for the other spell.
    worldHint = several ? 'Hotkeys: ' + presets.names()[presets.active] : 'You have one preset. Make more in Hotkeys.';
    hintUntil = now + 2000;
  }
  function showEditor(returnTo?: HTMLElement, itemChoices?: string[]) {
    editor?.close();
    editor = openBindings(words, () => { presets.save(); saveGestures(gestures); }, { repeatSlots, gestures, returnTo, owner, presets, itemChoices,
      loot: { get: () => lootButton, set: button => { lootButton = button; saveLootButton(button, owner?.id); } },
      // Without a controller there is nothing to test or to forget.
      controller: id === null ? undefined : { holdMs: () => holdMs, setHoldMs: ms => { holdMs = ms; saveHoldMs(ms); }, tips: () => options.letters?.again(), test: showTester,
        names: familyChoice, setNames: setFamilyChoice, calibrate: startCalibration, standard: useStandard, forget: forgetCurrent } });
  }
  function showSheet() {
    if (editor?.el.isConnected) editor.close();
    else if (!currentScope()) showEditor();
  }
  let lastSample = 0;
  const padUse = padUseEdges(DEAD_ZONE_FRACTION);
  // Without a profile (or while calibrating), any raw button with real travel is a press.
  const rawPressed = (pad: Gamepad) => rawButtons(pad).map(i => 'raw' + i);
  const device = createDevice((pad, now, switching, pads) => {
    // Some browsers do not say that the focus came back, for example after going to full screen.
    if (suspended && document.hasFocus()) suspended = false;
    if (document.hidden || suspended) { pick?.close(); if (state.connected) reset(); wizard?.pause(); return; }
    padNews(pads, pad);
    if ((pad?.id ?? null) !== id) {
      const hadPad = id !== null;
      pick?.close(); // Its mark holds the order of the list.
      id = pad?.id ?? null;
      setDetectedPad(id);
      deviceChanged();
      hint.hidden = id !== null;
      stopWizard();
      useProfile(pad ? loadProfile(pad) : null);
      if (pad && disconnectedPad) closePadNotice();
      // A TV asks the player to reconnect. A computer says it (padNews) and goes back to keyboard and mouse (below).
      if (tv && !switching && !rescue && !closedGame && !controllerPaused && hadPad && !pad) padNotice();
      padUse.reset();
      // The one that was not calibrated is gone: the next one starts fresh.
      if (retryOnPress) retryOnPress = controllerPaused = false;
      if (!rescue && !closedGame && !controllerPaused && pad && !profile) startCalibration();
      if (rescue) showRescue();
    }
    // On a computer, no active pad means keyboard and mouse, even if it vanished before its first frame.
    if (!pad && !switching && !tv) input.padLeft();
    // Only a new press asks again, not the one that was held to cancel.
    const down = pad ? rawButtons(pad) : [];
    if (retryOnPress && down.some(button => !wasDown.includes(button))) startCalibration();
    wasDown = down;
    if (down.length) padDownAt = performance.now();
    if (pick) dirty = true; // Its menu comes and goes with a press; the next one must meet the right window.
    const ui = currentScope();
    const seen = !wizard && !rescue && !controllerPaused && pad && profile ? normalize(pad, profile, state.pressed) : null;
    const snapshot = seen && owed ? {...seen, pressed: new Set([...seen.pressed, owed])} : seen;
    owed = null;
    // Only a new press or stick push counts: a held shoulder must not fight the mouse.
    if (pad && padUse.sample(snapshot ? snapshot.pressed : rawPressed(pad), snapshot ? [snapshot.left, snapshot.right] : [])) input.padUsed();
    // A click leaves its button selected, such as Full screen beside the login, or in Safari nothing at all.
    // The press that takes over then goes to where the panel starts and does nothing else, so it cannot press
    // that button again.
    const wentBack = tookOver && ui !== null && (leaveAside(ui) || focusStart(ui));
    if (tookOver) dirty = true; // The next frame selects something, if this press did not.
    tookOver = false;
    if (wizard && pad) { wizard.sample(pad, now); return; }
    if (snapshot && ui && Math.abs(snapshot.right[1]) > .35) {
      const history = ui.querySelector<HTMLElement>('[data-pad-scroll]');
      if (history) history.scrollTop += snapshot.right[1] * Math.min(50, now - lastSample) * .7;
    }
    const sampleMs = now - lastSample;
    lastSample = now;
    if (tester && !tester.el.isConnected) tester = null;
    if (tester && ui === tester.el) tester.update(snapshot, now);
    if (conversation && !conversation.el.isConnected) conversation = null;
    conversation?.update();
    inventory?.update(now);
    followAim();
    const bodies = worldActions?.bodies;
    bodies?.update(now);
    // What happened in the fight counts before the buttons of this frame (#766).
    const loot = looting?.update(now, lootButton) ?? null;
    if (pick && (ui?.isConnected && !pick.inMenu || !battle?.list.visible)) pick.close(); // Something else has the buttons now.
    lootPad = pick ? pickPad : loot;
    followChest(now);
    // A press made in a menu stays the menu's until it is let go, also after it closed the menu.
    for (const button of snapshot && ui ? snapshot.pressed : []) menuPresses.add(button);
    for (const button of menuPresses) if (!snapshot?.pressed.has(button)) menuPresses.delete(button);
    if (ui && ui !== paneMenu) closeNewPane = null; // Something else opened meanwhile.
    if (closeNewPane && !ui) {
      // Only the very next press can close it: fighting, walking or any other button gives circle back.
      const others = snapshot && [...snapshot.pressed].some(b => b !== 'circle' && !state.pressed.has(b)) 
        || !!snapshot && Math.max(Math.hypot(...snapshot.left), Math.hypot(...snapshot.right)) >= STICK_REST;
      const circle = snapshot?.pressed.has('circle') && !state.pressed.has('circle');
      if (!combat || combat.targetId || worldActions?.inFight(circle ? now : undefined) || others || state.held !== null) closeNewPane = null;
      else if (circle && state.connected) { closeNewPane(); closeNewPane = null; swallowed = true; }
    }
    if (!snapshot?.pressed.has('circle')) swallowed = false;
    const holds = (button: 'cross' | 'circle' | 'square') => ui ? ui.dataset.padHolds?.split(' ').includes(button) ?? false : true;
    // The press that closed a panel is used up, for looting too.
    if (swallowed && lootPad && !state.pressed.has('circle')) lootPad = { ...lootPad, press: 'none' };
    const next = mapFrame(state, snapshot, ui || !combat ? 'ui' : 'game', swallowed ? words.map((word, i) => i % slotNames().length === 1 ? '' : word) : words, now, repeatSlots, gestures, lootPad, holdMs, holds, options.letters?.ready());
    holdRing.update((next.holding ?? []).map(holdHint), holdMs, now);
    // Pressed as a hotkey: with a heal on it the next press may be one too.
    if (next.mode === 'game' && next.layer === 0 && next.pressed.has(lootButton) && !next.lootPresses?.has(lootButton)) looting?.buttonUsed(now);
    if (ui && next.mode === 'ui' && state.mode === 'ui' && next.uiPress?.cross && !state.pressed.has('cross')) {
      clearTimeout(enterTimer); // The TV's own Enter for this press came first: it may become a hold.
      ui.dispatchEvent(new Event('pad-press'));
    }
    if (ui && next.uiPress?.square && !state.pressed.has('square')) {
      ui.dispatchEvent(new CustomEvent('pad-press', { detail: 'square' }));
    }
    if (next.pressed.has('circle') && !state.pressed.has('circle')) {
      lastCircle = performance.now();
      clearTimeout(backTimer);
    }
    if (tv && next.connected && state.connected && next.mode === state.mode) {
      if (next.held !== null && next.held < 4 && next.held !== state.held) padKeys.set(arrowKeys[next.held], performance.now());
      if (next.pressed.has('cross') && !state.pressed.has('cross')) padKeys.set('Enter', performance.now());
      for (const action of next.actions) {
        if (typeof action === 'object' && 'focus' in action) padKeys.set(arrowKeys[action.focus], performance.now());
        if (typeof action === 'object' && 'lootMove' in action) padKeys.set(arrowKeys[action.lootMove], performance.now());
      }
    }
    if (inventory && ui === inventory.el && state.connected && state.mode === next.mode && inventoryPressed(next.pressed, state.pressed)) {
      state = next;
      inventory.close();
      return;
    }
    // The map moves with both sticks and the D-pad itself, not in steps. The touchpad that opened it also closes it.
    if (ui?.dataset.padStick !== undefined && snapshot && state.connected && state.mode === next.mode) {
      if (next.pressed.has('touchpad') && !state.pressed.has('touchpad')) { state = next; goBack(ui); return; }
      const arrows = [Number(next.pressed.has('right')) - Number(next.pressed.has('left')), Number(next.pressed.has('down')) - Number(next.pressed.has('up'))];
      const [x, y] = [snapshot.left, snapshot.right, arrows].reduce((most, way) => Math.hypot(way[0], way[1]) > Math.hypot(most[0], most[1]) ? way : most);
      if (Math.hypot(x, y) >= STICK_REST) ui.dispatchEvent(new CustomEvent('pad-stick', { detail: { x, y, ms: Math.min(50, sampleMs) } }));
    }
    // Hotkeys shows the set of the shoulder and trigger that are held. They do nothing else there.
    const layered = ui?.dataset.padLayer !== undefined;
    if (layered && ui!.dataset.padLayer !== String(next.layer)) {
      ui!.dataset.padLayer = String(next.layer);
      ui!.dispatchEvent(new CustomEvent('pad-layer', { detail: next.layer }));
    }
    // The game's panels: shoulders change the tab, triggers the selected value.
    if (ui?.dataset.padInput !== undefined && state.connected && state.mode === next.mode) {
      const button = panelButtons.find(key => !(key === 'square' && holds('square')) && next.pressed.has(key) && !state.pressed.has(key) && !(layered && layerButtons[3].includes(key)));
      if (button) heldPanelButton = {button, repeatAt: now + 400};
      // Held since the page before, L2 only shows its set here.
      else if (heldPanelButton && (!next.pressed.has(heldPanelButton.button) || layered && layerButtons[3].includes(heldPanelButton.button))) heldPanelButton = null;
      const repeat = !button && heldPanelButton !== null && now >= heldPanelButton.repeatAt
        && (heldPanelButton.button === 'l2' || heldPanelButton.button === 'r2');
      if (heldPanelButton && (button || repeat)) {
        if (repeat) heldPanelButton.repeatAt = now + 90;
        state = next;
        padInputTo(ui, heldPanelButton.button, repeat);
        return;
      }
    } else heldPanelButton = null;
    if (keyboardFrame(ui, next.pressed, now)) { state = next; return; }
    // A press that waits for release remembers the choice, whichever button carries it.
    const useDown = Object.values(next.gestures?.down ?? {}).find(down => !down.finished && gestures[down.key].press === 'action:use');
    if (useDown && useDown.since === now) worldActions?.press();
    const confirms = ui?.dataset.padR3 !== undefined && state.connected && snapshot !== null &&
      (['l3', 'r3'] as const).some(button => next.pressed.has(button) && !state.pressed.has(button)
        && gestures[button].press === 'action:use'
        && Math.hypot(...(button === 'l3' ? snapshot.left : snapshot.right)) < STICK_REST);
    if (next.held !== state.held) {
      // As with keys: a straight direction rolled through on the way to or from another one is no press of its own.
      // Some TVs send the D-pad as an arrow key too: then the key takes the step.
      if (unseen !== null && next.mode === 'game' && (unseen >= 4 || next.held === null && !recentRemote(arrowKeys[unseen]))) taps.push(unseen);
      unseen = next.held !== null && (next.held >= 4 || state.held === null) ? next.held : null;
    }
    state = next;
    if (confirms && ui) {
      focusAction(ui, 'activate');
      return;
    }
    if (next.faced !== undefined && next.faced !== null) pendingFace = { direction: next.faced, until: now + 1500, retryAt: now + 150 };
    if (pendingFace && (next.held !== null || next.mode === 'ui' || now > pendingFace.until)) pendingFace = null;
    if (pendingFace && now >= pendingFace.retryAt) {
      const facing = worldActions?.settledFacing(now);
      if (facing !== undefined && facing !== null && facing !== pendingFace.direction) {
        turn(pendingFace.direction);
        pendingFace.retryAt = now + 300;
      }
    }
    if (turnSent && (now > turnSent.until || next.walk !== null || worldActions?.settledFacing(now) === turnSent.direction)) turnSent = null;
    // A turn sent just before the cast is not in the world yet: the cast is told where it will face.
    const castFacing = (binding: string, facing?: Direction) => {
      const { text, ask, spell, item } = parseHotkey(binding);
      if (item) return useHotkeyItem(item);
      if (text !== undefined && !spell) return say(text);
      if (ask && spell) openNamePicker(spell, { people: owner?.people() ?? null, choose: name => combat?.cast(withName(spell.words, name)) });
      else if (facing === undefined) combat?.cast(text ?? binding); else combat?.cast(text ?? binding, facing);
    };
    for (const action of wentBack ? [] : next.actions) {
      if (tester && ui === tester.el) {
        // Options + ○ in either order, including the same frame.
        if (action === 'back' && next.pressed.has('options') || action === 'menu' && next.pressed.has('circle')) tester.close();
        continue;
      }
      if (typeof action === 'object') {
        if ('cast' in action) castFacing(action.cast, turnSent?.direction ?? pendingFace?.direction);
        else if ('empty' in action) { if (!(swallowed && action.empty === 'circle')) showEmptyHotkeyHint(); }
        else if ('turn' in action) { turn(action.turn); turnSent = { direction: action.turn, until: now + TURN_KNOWN_MS }; }
        else if ('lootMove' in action) { if (!recentRemote(arrowKeys[action.lootMove])) { if (pick) pick.move(action.lootMove, now, action.repeat); else looting?.move(action.lootMove, now); } }
        else if ('pick' in action) pick?.press(action.pick, now);
        else if (ui?.dataset.padStick !== undefined) continue;
        else if (ui && !recentRemote(arrowKeys[action.focus])) focusAction(ui, action.focus, true, action.repeat);
      } else if (action === 'activate' && ui && !recentRemote('Enter')) focusAction(ui, action);
      else if (action === 'hold-cross' || action === 'hold-circle' || action === 'hold-square' || action === 'square') { if (ui) padInputTo(ui, action); }
      else if (action === 'back') goBack(ui);
      else if (action === 'menu') {
        if (!ui) document.querySelector<HTMLButtonElement>('.game-menu-btn')?.click();
        else if (combat) closeSurfaces();
      }
      else if (action === 'letter') options.letters?.ok();
      else if (action === 'use' && worldActions && !ui) {
        worldHint = worldActions.use(talk);
        hintUntil = now + 1200;
      }
      else if (action === 'loot') looting?.loot(now);
      else if (action === 'loot-take') looting?.take(now);
      else if (action === 'loot-use') looting?.take(now, 'use');
      else if (action === 'loot-drop') looting?.take(now, 'drop');
      else if (action === 'loot-close') looting?.closeAll();
      else if (action === 'tile-options') { if (!ui) worldActions?.options(talk); }
      else if (action === 'next-preset') { if (!ui) nextPreset(now); }
      else if (action === 'battle') { if (!ui) showBattle(); }
      else if (action === 'next') combat?.attackNextMonster();
      else if (action === 'previous') combat?.attackNextMonster(-1);
      else if (action === 'stop') combat?.stopAll();
      else if (action === 'loot-nearby') combatModes?.lootNearby();
      else if (action === 'chase' || action === 'secure') { if (combatModes) toggleCombatMode(combatModes, action, true); }
      else if (action === 'fighting-style') { if (combatModes) nextFightingStyle(combatModes); }
      else if (action === 'sheet') showSheet();
      else if (action === 'inventory') { if (!ui) showInventory(selectedLoot()); }
      else if (action === 'map') { if (!ui) showMap(); }
      else if (action === 'minimap-in' || action === 'minimap-out') { if (!ui) options.zoomMinimap?.(action === 'minimap-in' ? 1 : -1); }
      else if (action === 'full-chat') { if (!ui) fullChat(); }
      else if (action === 'quick-chat') { if (!ui) openQuickPhrases(say,chatWorld ? nearbyNpc(chatWorld.world,chatWorld.isNpc) : null,options.sayToNpc); }
    }
    // After what was pressed in this frame: going back or choosing somebody else counts before a hold that is complete just now.
    pick?.update(now, next.mode === 'game' && !!next.lootPresses?.has('cross'));
    if (combat && hud) {
      if (!useDown) worldActions?.release();
      showPrompt(ui, now);
      // The buttons show what a press does now, also after what this frame's press did.
      if (pick) lootPad = pickPad; else if (next.lootPresses?.size) lootPad = looting?.update(now, lootButton) ?? null;
      const loots = snapshot && !ui && !pick ? lootPad : null;
      hud.loot(loots);
      const does = worldActions?.update(!!snapshot && !ui, binding => pick && binding === 'action:battle' ? '' : interactionLabel(next.layer, binding), next.held !== null, now);
      const r3 = next.layer === 0 && loots?.button === 'r3' && loots.press !== 'none' ? buttonName('r3') + ' · ' + (loots.press === 'loot' ? 'Loot' : 'Take') : does ?? '';
      hud.r3(r3);
      worldActions?.showButton(input.used && r3 === does, input.used && !pick ? interactionLabel(next.layer, 'action:attack') || interactionLabel(next.layer, 'action:next') : '');
      hudState.taken = pick && next.layer === 0 ? listButtons : noButtons;
      hudState.pressed = new Set([...next.pressed].filter(b => !(swallowed && b === 'circle') && !next.lootPresses?.has(b) && !menuPresses.has(b)));
      hud.update(next.layer, words, combat.cooldownUntil, now, hudState);
    }
  }, undefined, undefined, undefined, options.firstPad);
  /** A press that came with an Escape before any frame saw it: the next frame counts it, also when it is over by then. */
  let owed: 'circle' | 'options' | null = null;
  /** Programs such as Steam also send Escape for circle or Options. The press on the pad counts, not that key. */
  function escapeOfPad(e: KeyboardEvent): boolean {
    const pad = !tv && e.isTrusted && e.key === 'Escape' && profile && !wizard ? device.readSelected() : null;
    if (!pad) return false;
    const { pressed } = normalize(pad, profile!);
    return pressed.has('circle') || pressed.has('options');
  }
  /**
   * OK or Back while a TV calibrates. Some TVs send these for a button of the pad too, before or after the pad
   * reports it: then the button is the answer to the question, and the key does nothing.
   */
  function wizardKey(asked: NonNullable<typeof wizard>, ok: boolean) {
    const target = document.activeElement, sent = performance.now();
    clearTimeout(backTimer);
    backTimer = setTimeout(() => {
      const pad = device.readSelected();
      if (wizard !== asked || padDownAt > sent - 200 || pad && rawButtons(pad).length) return;
      if (!ok) goBack(asked.el);
      else if (target instanceof HTMLElement && asked.el.contains(target)) target.click();
    }, 100);
  }
  function keydown(e: KeyboardEvent) {
    if (escapeOfPad(e)) {
      e.preventDefault(); e.stopImmediatePropagation();
      const button = normalize(device.readSelected()!, profile!).pressed.has('circle') ? 'circle' : 'options';
      if (!e.repeat && !state.pressed.has(button)) owed = button;
      return;
    }
    // Walking or typing on a keyboard or remote gives circle back as well.
    if (e.isTrusted && !currentScope() && (e.key.startsWith('Arrow') || e.key.length === 1)) closeNewPane = null;
    if (e.key === 'Escape' && currentScope()?.matches('[data-pad-dialog],[data-pad-input]')) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) goBack(currentScope()); // One press is one step, however long it is held.
    } else if (tv && e.keyCode === 404) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) showRescue();
    } else if (tv && wizard && (e.key === 'Enter' || e.keyCode === 461)) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) wizardKey(wizard, e.key === 'Enter');
    } else if (tv && e.keyCode === 461) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat && performance.now()-lastCircle > 200) {
        clearTimeout(backTimer);
        backTimer = setTimeout(() => goBack(currentScope()), id !== null ? 100 : 0);
      }
    } else if (tv) {
      const recent = padKeys.get(e.key);
      if (duplicateMs > 0 && profile && !wizard && recent !== undefined && performance.now()-recent <= duplicateMs) {
        e.preventDefault(); e.stopImmediatePropagation();
        return;
      }
      const held = e.key === 'Enter' && profile && !wizard && duplicateMs > 0 ? currentScope() : null;
      if (held?.dataset.padHolds?.split(' ').includes('cross')) {
        // Cross can be held here, and some TVs send its Enter before the pad reports it.
        // A moment later it is clear whether this was the pad or a remote's OK.
        e.preventDefault(); e.stopImmediatePropagation();
        if (e.repeat || state.pressed.has('cross')) return;
        held.dispatchEvent(new Event('pad-press'));
        clearTimeout(enterTimer);
        enterTimer = setTimeout(() => {
          const pad = device.readSelected(); // A slow picture: the pad has it, but no frame has looked yet.
          if (pad && profile && normalize(pad,profile).pressed.has('cross')) return;
          if (currentScope() === held) padInputTo(held, 'activate');
        }, duplicateMs);
        return;
      }
      const direction = arrowKeys.indexOf(e.key);
      if (profile && !wizard && (direction >= 0 || e.key === 'Enter' && e.target instanceof HTMLElement && e.target.matches('button,.pad-field-target,[data-gp-list]'))) {
        remoteKeys.set(e.key, performance.now());
      }
      // Keep native horizontal caret movement. Vertical remote keys can leave a login field
      // even when every enumerated gamepad is still idle or unconfigured. A remote has no Shift: that is a keyboard.
      if (e.target instanceof HTMLTextAreaElement || (e.shiftKey || direction === 1 || direction === 3)
        && e.target instanceof HTMLInputElement && ['text','password','search','number'].includes(e.target.type)) return;
      const rangeOK = e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type === 'range';
      const surface = direction >= 0 || rangeOK ? currentScope() : null;
      if (direction >= 0 && !surface && (pick || looting?.open)) {
        // The TV's own arrow for the D-pad can come before the pad reports it.
        e.preventDefault(); e.stopImmediatePropagation();
        if (!e.repeat) (pick ?? looting)?.move(direction as 0|1|2|3, performance.now());
        return;
      }
      if (surface) {
        e.preventDefault(); e.stopImmediatePropagation();
        if (!rangeOK || !e.repeat) focusAction(surface, rangeOK ? 'activate' : direction as 0|1|2|3, false, e.repeat);
      }
    }
  }
  /** A panel asks for its field to be written at once; the event carries what to do when the keyboard closes. */
  function write(event: Event) {
    const field = event.target as HTMLInputElement, surface = topSurface();
    if (surface) textEntry(field, (event as CustomEvent<() => void>).detail);
  }
  document.addEventListener('pad-write', write);
  window.addEventListener('keydown', keydown, true);
  window.addEventListener('blur', blur);
  window.addEventListener('focus', focus);
  document.addEventListener('visibilitychange', reset);
  /** The item in hand, for the inventory to start on. */
  function selectedLoot(): StartAt | undefined {
    const selected = looting?.selected, id = selected?.window.id;
    return selected && typeof id === 'number' ? { place: id, index: selected.window.open!.items.indexOf(selected.item), closes: false } : undefined;
  }
  /** A chest or bag comes up in the inventory once the server opened it, unless a menu or a fight came first. */
  function followChest(now: number) {
    if (!chest) return;
    const { id, until } = chest;
    if (now >= until || currentScope() || worldActions?.bodies.danger(now)) chest = null;
    else if (inventoryHost?.containers.get(id)) { chest = null; showInventory({ place: id, index: 0, closes: true }); }
  }
  function describeItem(item: MapTileItem): string {
    const name = inventoryHost?.nameOf(item.id), many = inventoryHost ? itemAmount(item, inventoryHost.isStackable) : 1;
    if (name) return name.charAt(0).toUpperCase() + name.slice(1) + (many > 1 ? ' × ' + many : '');
    // Without names (7.6): say what the client can tell for certain.
    if (many > 1) return 'Stack of ' + many;
    const verb = inventoryHost?.useVerb(item.id);
    return inventoryHost?.isContainer(item.id) ? 'Bag' : verb === 'Eat' ? 'Food' : verb === 'Read' ? 'Something to read' : 'Item';
  }
  /** What cross does with an item in the inventory, done with one that still lies in a body (#947). */
  function useLoot(host: InventoryHost, id: number, index: number, item: MapTileItem, count: number) {
    const from: ThingRef = { position: containerSlotPosition(id, index), thingId: item.id, stackPos: index };
    const { actions } = host.client.getProtocol(), { position, thingId, stackPos } = from;
    if (host.isContainer(item.id)) {
      const bag = host.containers.nextFreeId(false, false, position);
      if (bag === null || host.containers.get(bag)) return; // Every number is taken.
      host.client.send(actions.buildUseItem(position, thingId, stackPos, bag));
      chest = { id: bag, until: performance.now() + CHEST_MS };
    } else if (actions.useOnItself?.(item.id, count)) host.client.send(actions.buildUseItemWith(position, thingId, stackPos, position, thingId, stackPos));
    else if (!host.needsTarget(item.id)) {
      if (host.client.send(actions.buildUseItem(position, thingId, stackPos, 0))) host.onItemUse?.(item.id);
    } else if (helpsYou(host.nameOf(item.id))) host.useOnSelf(from);
    else {
      // It is addressed by its place: gone or moved up by then, another item would be used.
      const { containers } = host;
      host.armUseWith(from, () => { aimValid = null; });
      aimValid = () => containers.get(id)?.items[index] === item && !containers.isClosing(id);
    }
  }
  function bindLooting(host: InventoryHost, leaveOut: (ids: ReadonlySet<number>) => void) {
    looting?.destroy(); lootRow?.destroy();
    const { client, containers } = host, protocol = client.getProtocol();
    const send = (packet: Parameters<typeof client.send>[0]) => {
      try { return client.send(packet) !== false; } catch { return false; }
    };
    const amount = (item: MapTileItem) => itemAmount(item, host.isStackable);
    lootRow = createLootRow({
      renderThumb: host.renderThumb, isStackable: host.isStackable, describe: describeItem,
      pick: (id, item) => looting?.pick(id, item, performance.now()), close: () => looting?.closeAll(),
    });
    looting = createLooting({
      containers, player: host.player,
      bodies: {
        danger: now => worldActions?.bodies.danger(now) ?? false,
        reachable: () => worldActions?.bodies.reachable() ?? [],
        forget: body => worldActions?.bodies.forget(body),
        at: thing => worldActions?.bodies.at(thing) ?? { position: thing.position, item: thing.item, at: performance.now(), mine: false },
        get lastKill() { return worldActions?.bodies.lastKill ?? -Infinity; },
      },
      open: (thing, asked) => aimAt?.interactions.openThing(thing, asked, 'automatic') ?? false,
      close: id => { send(protocol.containers.buildClose(id)); containers.markClosing(id); },
      take: (id, index, item) => send(protocol.actions.buildMoveThing(containerSlotPosition(id, index), item.id, index,
        inventorySlotPosition(PLAYER_BACKPACK_SLOT), amount(item))),
      drop: (id, index, item) => send(protocol.actions.buildMoveThing(containerSlotPosition(id, index), item.id, index, host.player(), amount(item))),
      use: (id, index, item) => useLoot(host, id, index, item, amount(item)),
      useOf: item => {
        const itself = protocol.actions.useOnItself?.(item.id, amount(item));
        const verb = itself ? itself.plain ? itself.label : null : tapVerb(host, item.id);
        return verb && verb.split(' ')[0]; // "Use with…" is too long for a button.
      },
      buttonHeals: () => {
        const gesture = slotGesture(lootButton, 0);
        const binding = gesture ? gestures[gesture].press : words[slotButtons.findIndex(button => button === lootButton)];
        const { spell, item } = parseHotkey(binding || '');
        return spell?.group === 'healing' || !!item && hotkeyItemHeals(item);
      },
      notice: text => { worldHint = text; hintUntil = performance.now() + 2700; },
      changed: view => {
        lootRow?.show(view);
        document.documentElement.classList.toggle('looting', view.windows.length > 0);
        leaveOut(new Set(view.windows.flatMap(window => window.id === null ? [] : [window.id])));
        worldActions?.markBody(view.selected?.window.position ?? null);
      },
    });
  }
  /** The game stops for a while: what it had open for the controller would keep the next presses from the message about it. */
  function hold() {
    pick?.close();
    conversation?.close(); conversation = null;
    inventory?.close(); inventory = null;
    aim?.close(); aim = null; moving?.close(); aimAt = null; aimDone = null; aimValid = null;
    editor?.close(); editor = null;
    document.querySelectorAll('[data-pad-dialog]').forEach(closeDialog);
    stopWizard(); disconnectedPad = null; closedGame = null; rescue = null;
    reset();
  }
  function leave(notice: boolean) {
    hold();
    battle = null;
    looting?.destroy(); looting = null; lootRow?.destroy(); lootRow = null; lootPad = null; chest = null;
    worldActions?.destroy(); worldActions = null; worldHint = ''; chatWorld = null;
    inventoryHost = null;
    hud?.destroy(); hud = null; combat = null; combatModes = null;
    reset();
    if (notice) networkNotice();
  }
  return { hold, get heldDirection() { return state.held; }, get blocksMovement() { return !!currentScope() || document.hidden; },
    stillHolding(dir: WalkDirection) {
      if (state.held !== dir || !profile) return false;
      const pad = device.readSelected();
      if (!pad) return false;
      // Check the physical direction without consuming button edges before the next gamepad frame.
      // Use the mode a frame would choose now: a modal or pane may have changed since the last frame.
      const mode = currentScope() || !combat ? 'ui' : 'game';
      return mapFrame(state, normalize(pad,profile,state.pressed), mode, words, performance.now(), repeatSlots, gestures,
        lootPad && { ...lootPad, dpad: !!pick || !!looting?.open }, holdMs, undefined, options.letters?.ready()).held === dir;
    },
    /** Directions that came and went since the last call. Call it at every look at heldDirection. */
    takeTaps() {
      const taken = taps;
      taps = []; unseen = null;
      return taken;
    },
    /**
     * The character's level, at the start and when it changes. A beginner without own hotkeys gets the two spells it
     * can cast. Hotkeys never change by themselves after that: the text says when there are better ones (#909).
     */
    level(level: number): string | null {
      return characterHotkeys.level(level);
    },
    /** `who`: whose hotkeys to use. */
    enter(binding: CombatBindingHandle, who: HotkeyOwner | null = null, modes: CombatModesBindingHandle | null = null) {
      pick?.close();
      owner = who;
      if (!who || characterHotkeys.owner !== who) characterHotkeys.enter(who);
      lootButton = loadLootButton(who?.id);
      combat = binding;
      combatModes = modes;
      hud?.destroy();
      hud = createControllerHUD(document.body, gestures);
      reset();
    },
    /**
     * The world Quick chat searches for a nearby NPC to talk to, the chat
     * lines the NPC conversation shows, the NPC shop (whose it is; close it), and
     * whose lines the chat preview leaves out while the conversation shows them.
     */
    bindChat(world: GameWorld, isNpc: (id: number) => boolean, listen?: (listener: (line: HeardLine) => void) => () => void,
      shop?: NpcShopHost, quiet?: (names: string[] | null) => void, lastAnswer?: (name: string) => string | null) { chatWorld = {world,isNpc,listen,shop,quiet,lastAnswer}; },
    /** `openPrivate`: makes a channel with this player the one that is written to. */
    bindBattle(list: BattlePickHost['battle'], openPrivate: (name: string) => void) { pick?.close(); battle = { list, openPrivate }; },
    /** Who the mark in the Battle list is on, or 0. */
    get markedId() { return pick?.markedId ?? 0; },
    bindWorld(...args: Parameters<typeof bindControllerWorld>) {
      pick?.close();
      worldActions?.destroy();
      worldActions = bindControllerWorld(...args);
      worldActions.moveWith(startMove);
      worldActions.listWith(somebodyThere);
      worldActions.resumeWith(thing => looting?.resume(thing, performance.now()) ?? false);
      aim?.close(); moving?.close();
      aimAt = { root: args[0], world: args[1], interactions: args[2], reach: () => inventoryHost?.visibleTiles?.() ?? { left: 7, right: 7, top: 5, bottom: 5 } };
    },
    /** What the inventory screen works with, for as long as the player is in the game. */
    bindInventory(host: InventoryHost, bodies: { isBody(itemId: number): boolean | null; leaveOut(ids: ReadonlySet<number>): void }) {
      inventoryHost = host;
      isBody = bodies.isBody;
      bindLooting(host, bodies.leaveOut);
    },
    showInventory: () => showInventory(selectedLoot()),
    /** After a lost connection, with the bags that were open in it. */
    inventoryAgain: () => showInventory(undefined, undefined, true),
    leaveInventory: () => inventory?.close(),
    get inventoryOpen() { return !!inventory; },
    /** R3 opened something: a body joins the row, anything else opens the inventory. */
    expectContainer(id: number, itemId: number, thing: OpenableThing | null) {
      const now = performance.now(), body = isBody(itemId);
      // Where the files do not say, a kill of the player's is one for certain.
      const known = () => worldActions?.bodies.reachable().some(other => other.thing.item === thing?.item);
      if (thing && (body ?? known())) looting?.expect(id, thing, now); else chest = { id, until: now + CHEST_MS };
    },
    refuseLoot(reason:string) { looting?.refused(reason); },
    health(hp:number, max = 0) { looting?.health(max > 0 ? hp / max : 1); worldActions?.health(hp); },
    /**
     * An attacker in view gives the pad back to walking and spells. Poison
     * ticks for a minute: it must not keep a player from the potion in the backpack.
     */
    hitBy(attacker:string) {
      const enemy = worldActions?.enemyInView(attacker) ?? null;
      if (enemy === null) return;
      worldActions?.bodies.attackedBy(enemy);
      chest = null;
      leaveTradeOnAttack();
    },
    mana(value: number | null) { hudState.mana = value; },
    get hintTarget() { return worldActions?.prompt ?? null; },
    get canLoot() { return lootPad?.press === 'loot'; },
    get letterButtons() { return { gestures, loot: lootButton }; },
    get occupied() { return !!pick || !!aim || !!moving || !!looting?.open; },
    get hasDevice() { return id !== null; },
    /** Which controller is in use, or null. */
    get device() { return id; },
    buttonName,
    /** The controller is the input used last (always on a TV), whatever look the player chose. */
    get padUsed() { return input.used; },
    /** A pane was opened (with its close) or closed from the menu. */
    /** `says`: write beside the hotkeys that circle closes it. */
    paneToggled(close: (() => void) | null, says = true) { sayClose = says; closeNewPane = input.used ? close : null; paneMenu = currentScope(); },
    useStandard, forgetCurrent, leave, showEditor, startCalibration, showTester,
    destroy() {
      leave(false); clearTimeout(enterTimer); holdRing.stop(); device.destroy(); observer.disconnect(); hint.remove(); guide.remove(); stopGuideNames(); stopFamily(); stopPlayStyle(); input.destroy(); setMissingButtons([]);
      document.documentElement.classList.remove('tv-modal-open', 'pad-input', 'pad-playing');
      delete document.documentElement.dataset.padUsed;
      document.removeEventListener('pad-write', write);
      window.removeEventListener('keydown', keydown, true);
      window.removeEventListener('blur', blur);
      window.removeEventListener('storage', otherTab);
      window.removeEventListener('focus', focus);
      clearTimeout(backTimer);
      document.removeEventListener('webOSRelaunch', relaunch);
      document.removeEventListener('visibilitychange', reset);
      document.documentElement.classList.remove('pad-active');
    },
  };
}

export type Controller = ReturnType<typeof mountController>;
