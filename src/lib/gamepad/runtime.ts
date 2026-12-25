import { createDevice, normalize, consumeProfileReset, forgetProfile, standardProfile, loadProfile, saveProfile, type Profile } from './device';
import type { Direction } from '../player';
import type { WalkDirection } from '../net/common/types';
import { loadGestures, saveGestures, getClassicSticks, setClassicSticks } from './gesturePreferences';
import { bindLootPanes } from './lootPanes';
import { cyclePane, type PaneParticipant } from './paneNavigation';
import { bindControllerWorld, type TalkTarget } from './worldControls';
import { tapVerb } from './itemVerb';
import { openInventoryScreen, type CarryIn, type InventoryHost, type InventoryScreen } from './inventoryScreen';
import { openUseWithAim, type Reach, type UseWithAim } from './useWithAim';
import { openMoveAim } from './moveAim';
import type { FloorItem } from '../jamera/interactions';
import { openNpcConversation, type Conversation, type HeardLine } from './npcConversation';

/** The NPC shop as the controller sees it: whose window is open, and closing it. */
/** Buttons a `data-pad-input` panel receives besides the D-pad, activate and back. */
const panelButtons = ['l1','r1','l2','r2','square','triangle'] as const;
export interface NpcShopHost {
  isOpen(): boolean;
  /** Whose shop is open, or null when none is or the server does not say (8.60). */
  owner(): string | null;
  close(): void;
}
import { gestureLabel, gestureNames } from './gestures';
import { activeFamily, buttonName, familyChoice, onFamilyChange, setDetectedPad, setFamilyChoice, slotNames, type FamilyChoice } from './buttonNames';
import { buttons, idle, mapFrame, STICK_REST, transferPaneFocus, type Button } from './mapping';
import { back, closeDialog, dialog, focusAction, focusStart, hasChoices, observeSurfaces, padInputTo, selectAndBack, topSurface } from './focus';
import { keyboardFrame, releaseKeyboard, textEntry } from './textKeyboard';
import { padInput, setMissingButtons, showHints, type PadInputDetail } from '../ui/gamePanel';
import { loadBindings, loadRepeatSlots, saveBindings, saveRepeatSlots } from './bindings';
import { createControllerHUD, type HudState } from './hud';
import { followInput, padUseEdges } from './inputSource';
import { DEAD_ZONE_FRACTION } from '../joystick';
import { openInputTester } from './inputTester';
import { calibrate } from './calibration';
import { nearbyNpc, openQuickPhrases } from './phrases';
import type { GameWorld } from '../GameWorld';
import { buttonFor, openBindings } from './editor';
import { loadVocation, whyNot, type HotkeyOwner } from './hotkeyOwner';
import { openNamePicker } from './namePicker';
import { parseHotkey, withName } from '../hotkey';
import type { Vocation } from '../spells';
import { gestureBinding, openPadLayout } from './padLayout';
import { createHoldRing, type HoldHint } from './holdRing';
import { loadHoldMs, saveHoldMs, type Holding } from '../holdTime';
import { createSpellSetsTip } from './spellSetsTip';
import type { CombatBindingHandle } from '../jamera/combatBinding';
import { launchAsksForMetrics, withLaunchMetrics } from '../jamera/launchMetrics';
import './controller.css';

export interface ControllerOptions {
  /** The pad whose press loaded controller support: it is connected at once. */
  firstPad?: number;
  /** The controller became, or stopped being, the input in use. */
  inputChanged?: (pad: boolean) => void;
  /** Speech meant for the NPC in the talk panel. */
  sayToNpc?: (text: string) => void;
  openMap?: () => void;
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
  /** A pad is there, works and is the input in use. `pad-input` alone also covers a TV with only its remote. */
  function markPlaying() {
    document.documentElement.classList.toggle('pad-playing', input.pad && id !== null && profile !== null && !controllerPaused);
  }
  const input = followInput(pad => {
    document.documentElement.classList.toggle('pad-input', pad);
    markPlaying();
    // Open panels follow now: this same press may already move or select in them.
    document.dispatchEvent(new Event('pad-input-changed'));
    if (!pad) reset();
    options.inputChanged?.(pad);
  }, tv);
  // The press that loaded controller support is pad use, even if it was released before the first frame.
  if (options.firstPad !== undefined) input.padUsed();
  document.documentElement.classList.toggle('pad-input', input.pad);
  const hint = document.createElement('p');
  hint.textContent = typeof navigator.getGamepads === 'function'
    ? 'Press any button on your controller.'
    : 'Gamepad API unavailable. Open device diagnostics to check controller inputs.';
  document.querySelector('.jamera-login')?.appendChild(hint);
  const words = loadBindings();
  let owner: HotkeyOwner | null = null;
  let vocation: Vocation | null = null;
  const repeatSlots = loadRepeatSlots();
  // A look applied when a walk stops can be overridden by the last step
  // the server still had queued; it is re-sent once that step settles.
  let pendingFace: { direction: Direction; until: number; retryAt: number } | null = null;
  /** The last turn sent, until the world shows it: a strike right after it lands where the character will face. */
  let turnSent: { direction: Direction; until: number } | null = null;
  // A flick can start and end between two looks of the walk controller: such a diagonal still owes its step.
  let unseenDiagonal: WalkDirection | null = null;
  let diagonalTaps: WalkDirection[] = [];
  let classic = getClassicSticks();
  const layouts = { classic: loadGestures(true), standard: loadGestures(false) };
  let gestures = classic ? layouts.classic : layouts.standard;
  let state = idle();
  /** Buttons first pressed in a menu and not let go since. */
  const menuPresses = new Set<Button>();
  let combat: CombatBindingHandle | null = null;
  let worldActions: ReturnType<typeof bindControllerWorld> | null = null;
  let chatWorld: {world: GameWorld; isNpc: (id: number) => boolean; listen?: (listener: (line: HeardLine) => void) => () => void;
    shop?: NpcShopHost; quiet?: (names: string[] | null) => void} | null = null;
  let conversation: Conversation | null = null;
  let inventoryHost: InventoryHost | null = null;
  let inventory: InventoryScreen | null = null;
  /** Aims an item that "Use with…" armed, from whichever pane. */
  let aim: UseWithAim | null = null;
  let aimDone: (() => void) | null = null;
  let aimAt: { root: Parameters<typeof bindControllerWorld>[0]; world: GameWorld; interactions: Parameters<typeof bindControllerWorld>[2]; reach(): Reach } | null = null;
  function followAim() {
    aim?.update();
    moving?.update();
    if (aimDone && !aim && !aimAt?.interactions.useWithArmed) { const done = aimDone; aimDone = null; done(); }
    if (aim || !aimAt?.interactions.useWithArmed || !input.pad || currentScope()) return;
    const { root, world, interactions } = aimAt;
    const item = interactions.useWithItem;
    for (const pane of panes) pane.leave();
    aim = openUseWithAim(root, world, interactions, {
      itemName: item === null ? null : inventoryHost?.nameOf(item) ?? null, targetId: combat?.targetId ?? 0,
      facing: world.getCreature(world.playerCreatureId)?.direction ?? null, reach: aimAt.reach, onClose: () => { aim = null; },
    });
  }
  let moving: ReturnType<typeof openMoveAim> | null = null;
  function startMove(item: FloorItem) {
    if (!aimAt) return;
    moving?.close();
    for (const pane of panes) pane.leave();
    moving = openMoveAim(aimAt.root, aimAt.world, aimAt.interactions, item,
      { itemName: inventoryHost?.nameOf(item.thingId) ?? null, onClose: () => { moving = null; } });
  }
  /** The large map belongs to the page, which also opens it with a mouse. */
  function showMap() {
    if (!options.openMap) return;
    for (const pane of panes) pane.leave();
    options.openMap();
  }
  /** The press that opened the inventory also closes it: the world's gestures rest while a panel is open. */
  function inventoryPressed(now: ReadonlySet<string>, before: ReadonlySet<string>): boolean {
    const l1 = now.has('l1');
    return (['touchpad', 'l3', 'r3'] as const).some(button => now.has(button) && !before.has(button)
      && gestures[button === 'touchpad' ? button : button === 'l3' ? l1 ? 'l1L3' : 'l3' : l1 ? 'l1R3' : 'r3'].press === 'action:inventory');
  }
  /** Some health is missing: circle never waits then (#832). */
  let hurt = false;
  /** The inventory is open for one item out of a container window. */
  let carrying = false;
  function showInventory(carry?: CarryIn) {
    if (inventory) { inventory.close(); return; }
    if (!inventoryHost) return;
    for (const pane of panes) pane.leave();
    const host = inventoryHost;
    inventory = openInventoryScreen({ ...host, closed: () => { inventory = null; carrying = false; },
      armUseWith: (from, done) => { host.armUseWith(from, done); aimDone = done; } }, carry);
    carrying = !!carry;
  }
  /**
   * Being attacked while talking or trading (#720 review): drop the amount
   * sheet, the shop and the conversation without saying anything, so the
   * pad is back on walking and spells at once.
   */
  function leaveTradeOnAttack() {
    if (exitOnDamage && options.closeMap?.()) {
      worldHint = 'Under attack: closed the map.';
      hintUntil = performance.now() + 2500;
    }
    if (inventory && exitOnDamage) {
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
  let lootPanes: ReturnType<typeof bindLootPanes> | null = null;
  const panes: PaneParticipant[] = [];
  const activePane = () => panes.find(pane => pane.activeKey !== null);
  let exitOnDamage = true;
  try { exitOnDamage = localStorage.getItem('jamera.padLootExitOnDamage') !== 'off'; } catch { /* session setting */ }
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
      listen: chatWorld?.listen,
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
    for (const name of gestureNames) {
      const l1 = (layer & 1) !== 0;
      if (l1 && (name === 'r3' || name === 'l3' || name === 'create') || !l1 && (name === 'l1R3' || name === 'l1L3' || name === 'l1Create')) continue;
      if (gestures[name].press === binding) return gestureLabel(name);
      if (gestures[name].hold === binding) return 'Hold ' + gestureLabel(name);
    }
    const offset = layer*6;
    for (let i=0; i<6; i++) if (words[offset+i] === binding) return slotNames()[i];
    return '';
  }
  /** The player's current gesture for a binding (its drawn name), or "" when nothing triggers it. */
  function gestureFor(binding: string) {
    for (const name of gestureNames) {
      if (gestures[name].press === binding) return gestureLabel(name);
      if (gestures[name].hold === binding) return 'Hold ' + gestureLabel(name);
    }
    return '';
  }
  let hud: ReturnType<typeof createControllerHUD> | null = null;
  let holdMs = loadHoldMs();
  /** The drawn button of a hold on its way, and what it will do. */
  function holdHint({button, binding, since}: Holding): HoldHint {
    const label = binding === 'pane:move' || binding === 'hold-cross' ? 'Move' : binding === 'pane:close' || binding === 'hold-circle' || binding === 'close-container' ? 'Close' : gestureBinding(binding);
    return {name: button === 'cross' || button === 'circle' ? buttonName(button) : gestureLabel(button), label, since};
  }
  const holdRing = createHoldRing(hold => hud?.holdHint(hold) ?? null);
  const hudState: HudState = {mana: null, manaCost: words => combat?.manaCost(words) ?? 0,
    usable: binding => whyNot(binding, vocation, owner?.level() ?? null) === null, pressed: new Set()};
  function showPrompt(pane: PaneParticipant | undefined, ui: HTMLElement | null, now: number) {
    if (now < hintUntil && worldHint) hud?.prompt(worldHint);
    else if (pane && !ui) hud?.prompt(pane.legend);
    else if (closeNewPane && !ui) hud?.prompt(buttonName('circle') + ' Close');
    else hud?.prompt('');
  }
  /** Closes the pane that was just opened from the menu, until the player does anything else (#813). */
  let closeNewPane: (() => void) | null = null;
  /** The menu it was opened from, which takes a moment to go. */
  let paneMenu: HTMLElement | null = null;
  /** Circle closed that pane: no hotkey until it is let go. */
  let swallowed = false;
  let sheet: ReturnType<typeof openPadLayout> | null = null;
  /** The one-time tip about the L1 / L2 spell sets (#695). */
  const spellTip = createSpellSetsTip();
  let editor: ReturnType<typeof openBindings> | null = null;
  let disconnectedPad: ReturnType<typeof dialog> | null = null;
  let closedGame: ReturnType<typeof dialog> | null = null;
  let wizard: ReturnType<typeof calibrate> | null = null;
  let tester: ReturnType<typeof openInputTester> | null = null;
  function showTester(returnTo?: HTMLElement) { tester?.close(); tester = openInputTester(returnTo); }
  function stampMenu() {
    const stamp = document.querySelector<HTMLMetaElement>('meta[name="tv-build"]')?.content;
    const menu = document.querySelector('.game-menu-pane');
    if (!tv || !stamp || !menu || menu.querySelector('.tv-build-stamp')) return;
    const label = document.createElement('small');
    label.className = 'tv-build-stamp';
    label.textContent = 'Build ' + stamp;
    menu.insertBefore(label, menu.querySelector('.game-menu-list'));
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
      document.documentElement.classList.toggle('tv-modal-open', !!scope);
      if (scope && padInput()) focusStart(scope);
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
  function reset() { releaseKeyboard(); clearTimeout(enterTimer); holdRing.stop(); padKeys.clear(); remoteKeys.clear(); diagonalTaps = []; unseenDiagonal = null; closeNewPane = null; state = idle(); dirty = true; markPlaying(); }
  function stopWizard() { wizard?.close(); wizard = null; reset(); }
  function startCalibration(returnTo?: HTMLElement) {
    if (!id) { showRescue(); return; }
    controllerPaused = false;
    stopWizard();
    wizard = calibrate((learned) => {
      if (id !== null) saveProfile(id, learned);
      useProfile(learned);
      stopWizard();
      if (returnTo?.isConnected) returnTo.focus();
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
    controllerPaused = true;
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
    const standard = panel.button('Use standard mapping', () => {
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
    noticeReturn = document.activeElement instanceof HTMLElement && document.activeElement.closest('.settings-pane.open')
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
  function showEditor(returnTo?: HTMLElement) {
    editor?.close();
    editor = openBindings(words, () => { saveBindings(words, owner?.id); saveRepeatSlots(repeatSlots, owner?.id); saveGestures(classic,gestures); }, false, repeatSlots, gestures, returnTo, owner);
    editor.onClose(() => { vocation = loadVocation(owner); });
  }
  function openSheet(returnTo?: HTMLElement) { spellTip.dismiss(); sheet = openPadLayout(words, repeatSlots, gestures, returnTo); }
  function showSheet() {
    if (sheet?.el.isConnected) { sheet.close(); sheet = null; }
    else if (!currentScope()) openSheet();
  }
  let lastSample = 0;
  const padUse = padUseEdges(DEAD_ZONE_FRACTION);
  // Without a profile (or while calibrating), any raw button with real travel is a press.
  const rawPressed = (pad: Gamepad) => pad.buttons.flatMap((b, i) => b.value > .5 || b.pressed && !b.value ? ['raw' + i] : []);
  const device = createDevice((pad, now, switching) => {
    if (document.hidden || suspended) { if (state.connected) reset(); return; }
    if ((pad?.id ?? null) !== id) {
      const hadPad = id !== null;
      id = pad?.id ?? null;
      setDetectedPad(id);
      deviceChanged();
      hint.hidden = id !== null;
      stopWizard();
      useProfile(pad ? loadProfile(pad) : null);
      if (pad && disconnectedPad) closePadNotice();
      // A TV asks the player to reconnect. A computer goes back to keyboard and mouse without a dialog (below).
      if (tv && !switching && !rescue && !closedGame && !controllerPaused && hadPad && !pad) padNotice();
      padUse.reset();
      if (!rescue && !closedGame && !controllerPaused && pad && !profile) startCalibration();
      if (rescue) showRescue();
    }
    // On a computer, no active pad means keyboard and mouse, even if it vanished before its first frame.
    if (!pad && !switching && !tv && input.pad) input.padLeft();
    if (retryOnPress && pad?.buttons.some(b => b.pressed)) { retryOnPress = false; startCalibration(); }
    const ui = currentScope();
    const snapshot = !wizard && !rescue && !controllerPaused && pad && profile ? normalize(pad, profile) : null;
    // Only a new press or stick push counts: a held shoulder must not fight the mouse.
    if (pad && padUse.sample(snapshot ? snapshot.pressed : rawPressed(pad), snapshot ? [snapshot.left, snapshot.right] : [])) input.padUsed();
    if (wizard && pad) { wizard.sample(pad, now); return; }
    if (snapshot && ui && Math.abs(snapshot.right[1]) > .35) {
      const history = ui.querySelector<HTMLElement>('[data-pad-scroll]');
      if (history) history.scrollTop += snapshot.right[1] * Math.min(50, now - lastSample) * .7;
    }
    const sampleMs = now - lastSample;
    lastSample = now;
    if (tester && !tester.el.isConnected) tester = null;
    if (tester && ui === tester.el) tester.update(snapshot);
    lootPanes?.checkReach();
    if (conversation && !conversation.el.isConnected) conversation = null;
    conversation?.update();
    inventory?.update(now);
    followAim();
    const bodies = worldActions?.bodies;
    bodies?.update(now);
    // The attack button goes to a monster before the body it opened.
    if (lootPanes?.looting && bodies?.monsterFirst()) lootPanes.leave();
    const focusedPane = activePane();
    const body = ui || !combat || focusedPane ? null : bodies?.next() ?? null;
    // A press made in a menu stays the menu's until it is let go, also after it closed the menu.
    for (const button of snapshot && ui ? snapshot.pressed : []) menuPresses.add(button);
    for (const button of menuPresses) if (!snapshot?.pressed.has(button)) menuPresses.delete(button);
    if (ui && ui !== paneMenu) closeNewPane = null; // Something else opened meanwhile.
    if (closeNewPane && !ui) {
      // Only the very next press can close it: fighting, walking or any other button gives circle back.
      const others = snapshot && [...snapshot.pressed].some(b => b !== 'circle' && !state.pressed.has(b)) 
        || !!snapshot && Math.max(Math.hypot(...snapshot.left), Math.hypot(...snapshot.right)) >= STICK_REST;
      const circle = snapshot?.pressed.has('circle') && !state.pressed.has('circle');
      if (!combat || combat.targetId || worldActions?.inFight(circle ? now : undefined) || focusedPane || others || state.held !== null) closeNewPane = null;
      else if (circle && state.connected) { closeNewPane(); closeNewPane = null; swallowed = true; }
    }
    if (!snapshot?.pressed.has('circle')) swallowed = false;
    const holds = (button: 'cross' | 'circle') => ui ? ui.dataset.padHolds?.split(' ').includes(button) ?? false : focusedPane?.holds?.(button) ?? true;
    const closable = ui || focusedPane || swallowed ? null : lootPanes?.closable ?? null;
    // Looking for a fight reads all creatures: only with a window to close, or while circle waits.
    const fight = (closable !== null || !!state.panePress?.circle) && !!worldActions?.inFight(now);
    const closing = {calm: !hurt && !combat?.targetId && !fight, window: closable};
    const next = mapFrame(state, snapshot, ui || !combat ? 'ui' : focusedPane ? 'pane' : 'game', swallowed ? words.map((word, i) => i % slotNames().length === 1 ? '' : word) : words, now, repeatSlots, gestures, !!body, holdMs, holds, closing);
    lootPanes?.offerClose(next.mode === 'game' && next.layer === 0 && closing.calm && closable !== null && !closeNewPane && !repeatSlots[1]);
    holdRing.update((next.holding ?? []).map(holdHint), holdMs, now);
    if (focusedPane && next.mode === 'pane' && state.mode === 'pane' &&
      next.pressed.has('cross') && !state.pressed.has('cross')) focusedPane.armPrimary?.();
    if (ui && next.mode === 'ui' && state.mode === 'ui' && next.panePress?.cross && !state.pressed.has('cross')) {
      clearTimeout(enterTimer); // The TV's own Enter for this press came first: it may become a hold.
      ui.dispatchEvent(new Event('pad-press'));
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
        if (typeof action === 'object' && 'paneMove' in action) padKeys.set(arrowKeys[action.paneMove], performance.now());
      }
    }
    if (inventory && ui === inventory.el && state.connected && state.mode === next.mode && inventoryPressed(next.pressed, state.pressed)) {
      state = next;
      inventory.close();
      return;
    }
    // Without a left stick the arrows move the map, and L1 and R1 change the floor.
    const arrowsMove = ui?.dataset.padStick !== undefined && (['leftX+', 'leftX-', 'leftY+', 'leftY-'] as const).some(way => !profile?.[way]);
    if (ui && arrowsMove && ui.dataset.padArrows === undefined) { ui.dataset.padArrows = ''; ui.dispatchEvent(new Event('pad-arrows')); }
    // The map moves with the stick itself, not in steps. The touchpad that opened it also closes it.
    if (ui?.dataset.padStick !== undefined && snapshot && state.connected && state.mode === next.mode) {
      if (next.pressed.has('touchpad') && !state.pressed.has('touchpad')) { state = next; goBack(ui); return; }
      const [x, y] = !arrowsMove ? snapshot.left
        : [Number(next.pressed.has('right')) - Number(next.pressed.has('left')), Number(next.pressed.has('down')) - Number(next.pressed.has('up'))];
      if (Math.hypot(x, y) >= STICK_REST) ui.dispatchEvent(new CustomEvent('pad-stick', { detail: { x, y, ms: Math.min(50, sampleMs) } }));
    }
    // The game's panels: shoulders change the tab, triggers the selected value.
    if (ui?.dataset.padInput !== undefined && state.connected && state.mode === next.mode) {
      const button = panelButtons.find(key => next.pressed.has(key) && !state.pressed.has(key));
      if (arrowsMove && (button === 'l1' || button === 'r1')) { state = next; padInputTo(ui, button === 'l1' ? 'up' : 'down', false); return; }
      if (button) heldPanelButton = {button, repeatAt: now + 400};
      else if (heldPanelButton && !next.pressed.has(heldPanelButton.button)) heldPanelButton = null;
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
    // A tap fires on release; the decision it carries out is the one shown when R3 went down.
    if (next.pressed.has('r3') && !state.pressed.has('r3') && !next.pressed.has('l1') && !ui && !activePane()) worldActions?.press();
    // Where R3 opened the panel (`data-pad-r3`), a new press of it also confirms, but not while the stick is used.
    const confirms = ui?.dataset.padR3 !== undefined && next.pressed.has('r3') && !state.pressed.has('r3')
      && state.connected && snapshot !== null && Math.hypot(...snapshot.right) < STICK_REST;
    if (next.held !== state.held) {
      if (unseenDiagonal !== null && next.mode === 'game') diagonalTaps.push(unseenDiagonal);
      unseenDiagonal = next.held !== null && next.held >= 4 ? next.held : null;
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
      const { text, ask, spell } = parseHotkey(binding);
      if (text !== undefined && !spell) return say(text);
      if (ask && spell) openNamePicker(spell, { people: owner?.people() ?? null, choose: name => combat?.cast(withName(spell.words, name)) });
      else if (facing === undefined) combat?.cast(text ?? binding); else combat?.cast(text ?? binding, facing);
    };
    for (const action of next.actions) {
      if (tester && ui === tester.el) {
        // Options + ○ in either order, including the same frame.
        if (action === 'back' && next.pressed.has('options') || action === 'menu' && next.pressed.has('circle')) tester.close();
        continue;
      }
      if (typeof action === 'object') {
        if ('cast' in action) castFacing(action.cast, turnSent?.direction ?? pendingFace?.direction);
        else if ('turn' in action) { turn(action.turn); turnSent = { direction: action.turn, until: now + TURN_KNOWN_MS }; }
        else if ('paneMove' in action) { if (!recentRemote(arrowKeys[action.paneMove])) focusedPane?.move(action.paneMove); }
        else if (ui?.dataset.padStick !== undefined && !(['up','right','down','left'] as const).some(button => next.pressed.has(button))) continue;
        else if (ui && !arrowsMove && !recentRemote(arrowKeys[action.focus])) focusAction(ui, action.focus, true, action.repeat);
      } else if (action === 'activate' && ui && !recentRemote('Enter')) focusAction(ui, action);
      else if (action === 'close-container') lootPanes?.closeLast();
      else if (action === 'hold-cross' || action === 'hold-circle') { if (ui) padInputTo(ui, action); }
      else if (action === 'back') goBack(ui);
      else if (action === 'menu') {
        if (!ui) document.querySelector<HTMLButtonElement>('.game-menu-btn')?.click();
        else if (combat) closeSurfaces();
      }
      else if (action === 'interact' && worldActions) {
        // A focused pane or an open surface owns the press, not the world behind it.
        if (!ui && !activePane()) { worldHint = worldActions.use(talk); hintUntil = now + 1200; }
      }
      else if (action === 'loot') {
        if (body && bodies?.calm(now) && !lootPanes?.resumeBody(body)) {
          worldActions?.openBody(body, (id, itemId) => lootPanes?.expectWorld(id, body, false, itemId, true));
        }
      }
      else if (action === 'focus-pane') {
        if (!cyclePane(panes)) { worldHint = 'No pane is open.'; hintUntil = now + 1500; }
      }
      else if (action.startsWith('pane:')) focusedPane?.action(action as import('./mapping').PaneAction);
      else if (action === 'tile-options') { if (!ui && !activePane()) worldActions?.options(talk); }
      else if (action === 'next') combat?.attackNextMonster();
      else if (action === 'previous') combat?.attackNextMonster(-1);
      else if (action === 'stop') combat?.stopAll();
      else if (action === 'sheet') showSheet();
      else if (action === 'inventory') { if (!ui) showInventory(); }
      else if (action === 'map') { if (!ui) showMap(); }
      else if (action === 'full-chat') { if (!ui) fullChat(); }
      else if (action === 'quick-chat') { if (!ui) openQuickPhrases(say,chatWorld ? nearbyNpc(chatWorld.world,chatWorld.isNpc) : null); }
    }
    if (combat && hud) {
      const pane = activePane(); // A press above can leave or enter a pane this frame.
      const prompt = worldActions?.update(!!snapshot && !ui && !pane, binding => interactionLabel(next.layer, binding), next.held !== null, now);
      showPrompt(pane, ui, now);
      hud.r3(prompt ?? '');
      // Buttons that act on a container or body light no spell; the others still cast.
      hud.loot(!!body && next.layer === 0 && !!snapshot && !pane && !!bodies?.calm(now));
      const taken = swallowed ? ['circle'] : pane ? ['cross', 'circle', ...next.layer === 0 ? ['square', 'triangle'] : []] : body && next.layer === 0 ? ['cross'] : [];
      hudState.pressed = new Set([...next.pressed].filter(b => !taken.includes(b) && !menuPresses.has(b)));
      hud.update(next.layer, words, combat.cooldownUntil, now, hudState);
      // Taught once, never in a fight or over a menu, pane or the input of another device.
      hud.tip(spellTip.update({calm: input.pad && !!snapshot && !ui && !pane && !worldActions?.inFight(), layer: next.layer, now}));
    }
  }, undefined, undefined, undefined, options.firstPad);
  function keydown(e: KeyboardEvent) {
    // Walking or typing on a keyboard or remote gives circle back as well.
    if (e.isTrusted && !currentScope() && (e.key.startsWith('Arrow') || e.key.length === 1)) closeNewPane = null;
    if (e.key === 'Escape' && currentScope()?.matches('[data-pad-dialog],[data-pad-input]')) {
      e.preventDefault(); e.stopImmediatePropagation(); goBack(currentScope());
    } else if (tv && e.keyCode === 404) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) showRescue();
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
      // even when every enumerated gamepad is still idle or unconfigured.
      if (e.target instanceof HTMLTextAreaElement || (direction === 1 || direction === 3)
        && e.target instanceof HTMLInputElement && ['text','password','search','number'].includes(e.target.type)) return;
      const rangeOK = e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type === 'range';
      const surface = direction >= 0 || rangeOK ? currentScope() : null;
      if (direction >= 0 && !surface && activePane()) {
        e.preventDefault(); e.stopImmediatePropagation();
        activePane()?.move(direction as 0|1|2|3);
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
  function beforeLootFocus() {
    for (const pane of panes) if (pane !== lootPanes) pane.leave();
    if (!state.connected || !profile || document.hidden || suspended || topSurface()) return;
    // The server can focus a corpse between gamepad frames. Consume buttons already
    // down at that boundary, so the first press after the slot appears is a fresh edge.
    const pad = device.readSelected();
    if (!pad) return;
    const snapshot = normalize(pad,profile);
    const now = performance.now();
    state = state.mode === 'pane' ? transferPaneFocus(state,snapshot,now)
      : mapFrame(state,snapshot,'pane',words,now,repeatSlots,gestures,false,holdMs);
  }
  function leave(notice: boolean) {
    lootPanes?.destroy(); lootPanes = null; panes.length = 0;
    worldActions?.destroy(); worldActions = null; worldHint = ''; chatWorld = null;
    conversation?.close(); conversation = null;
    inventory?.close(); inventory = null; inventoryHost = null;
    aim?.close(); aim = null; moving?.close(); aimAt = null; aimDone = null;
    hud?.destroy(); hud = null; combat = null;
    sheet?.close(); sheet = null;
    editor?.close(); editor = null;
    document.querySelectorAll('[data-pad-dialog]').forEach(closeDialog);
    stopWizard(); disconnectedPad = null; closedGame = null; rescue = null;
    reset();
    if (notice) networkNotice();
  }
  return { get heldDirection() { return state.held; }, get blocksMovement() { return !!currentScope() || document.hidden; },
    stillHolding(dir: WalkDirection) {
      if (state.held !== dir || !profile) return false;
      const pad = device.readSelected();
      if (!pad) return false;
      // Check the physical direction without consuming button edges before the next gamepad frame.
      // Use the mode a frame would choose now: a modal or pane may have changed since the last frame.
      const mode = currentScope() || !combat ? 'ui' : activePane() ? 'pane' : 'game';
      return mapFrame(state, normalize(pad,profile), mode, words, performance.now(), repeatSlots, gestures, false, holdMs).held === dir;
    },
    /** Diagonals that came and went since the last call. Call it at every look at heldDirection. */
    takeTaps() {
      const taps = diagonalTaps;
      diagonalTaps = []; unseenDiagonal = null;
      return taps;
    },
    /** `who`: whose hotkeys to use. */
    enter(binding: CombatBindingHandle, who: HotkeyOwner | null = null) {
      owner = who;
      vocation = loadVocation(who);
      words.splice(0, words.length, ...loadBindings(who?.id));
      repeatSlots.splice(0, repeatSlots.length, ...loadRepeatSlots(who?.id));
      combat = binding;
      hud?.destroy();
      hud = createControllerHUD(document.body, () => buttonFor('action:controls', words, gestures));
      reset();
    },
    /**
     * The world Quick chat searches for a nearby NPC to talk to, the chat
     * lines the NPC conversation shows, the NPC shop (whose it is; close it), and
     * whose lines the chat preview leaves out while the conversation shows them.
     */
    bindChat(world: GameWorld, isNpc: (id: number) => boolean, listen?: (listener: (line: HeardLine) => void) => () => void,
      shop?: NpcShopHost, quiet?: (names: string[] | null) => void) { chatWorld = {world,isNpc,listen,shop,quiet}; },
    bindWorld(...args: Parameters<typeof bindControllerWorld>) {
      worldActions?.destroy();
      worldActions = bindControllerWorld(...args);
      worldActions.moveWith(startMove);
      aim?.close(); moving?.close();
      aimAt = { root: args[0], world: args[1], interactions: args[2], reach: () => inventoryHost?.visibleTiles?.() ?? { left: 7, right: 7, top: 5, bottom: 5 } };
    },
    bindLoot(...args: [Parameters<typeof bindLootPanes>[0], Parameters<typeof bindLootPanes>[1],
      Parameters<typeof bindLootPanes>[2], Parameters<typeof bindLootPanes>[3], Parameters<typeof bindLootPanes>[4], NonNullable<Parameters<typeof bindLootPanes>[7]>,
      useVerb?: (itemId: number) => string | null]) {
      if (lootPanes) { panes.splice(panes.indexOf(lootPanes),1); lootPanes.destroy(); }
      lootPanes = bindLootPanes(args[0],args[1],args[2],args[3],args[4], message => { worldHint = message; hintUntil = performance.now() + 2700; },
        beforeLootFocus,args[5], () => showPrompt(activePane(), currentScope(), performance.now()),
        {nextPane: () => gestureFor('action:focus-pane'), useVerb: args[6], nameOf: id => inventoryHost?.nameOf(id) ?? null,
          tapVerb: id => inventoryHost ? tapVerb(inventoryHost,id) : args[6]?.(id) ?? null,
          pickUp: (from, back) => showInventory({...from, done: back})}, (position, since) => worldActions?.bodies.forget(position, since));
      panes.push(lootPanes);
    },
    /** What the inventory screen works with, for as long as the player is in the game. */
    bindInventory(host: InventoryHost) { inventoryHost = host; },
    showInventory: () => showInventory(),
    expectContainer(id:number,position:import('../net/common/types').WirePosition,all:boolean,itemId:number) {
      lootPanes?.expectWorld(id,position,all,itemId);
    },
    focusPane() {
      if (!cyclePane(panes)) {worldHint='No pane is open.';hintUntil=performance.now()+1500;}
    },
    get exitLootOnDamage() { return exitOnDamage; },
    changeExitLootOnDamage(on:boolean) {
      exitOnDamage = on;
      try {localStorage.setItem('jamera.padLootExitOnDamage',on ? 'on' : 'off');} catch { /* session setting */ }
    },
    refuseLoot(reason:string) { lootPanes?.refused(reason); },
    health(hp:number, max = 0) { hurt = hp < max; worldActions?.health(hp); },
    /**
     * An attacker in view gives the pad back to walking and spells. Poison
     * ticks for a minute: it must not keep a player from the potion in the backpack.
     */
    hitBy(attacker:string) {
      if (!worldActions?.enemyInView(attacker)) return;
      if (lootPanes?.attacked(exitOnDamage) || carrying && exitOnDamage) worldActions.bodies.interrupt();
      leaveTradeOnAttack();
    },
    mana(value: number | null) { hudState.mana = value; },
    get classicSticks() { return classic; },
    changeClassic(on: boolean) {
      classic = on;
      setClassicSticks(on);
      gestures = on ? layouts.classic : layouts.standard;
      reset();
    },
    /** Settings → Controller: how long a hold takes, in milliseconds. */
    get holdMs() { return holdMs; },
    changeHoldMs(ms: number) { holdMs = ms; saveHoldMs(ms); },
    get hasDevice() { return id !== null; },
    /** Settings → Controller → Button names: Automatic or one family. */
    get buttonNames(): FamilyChoice { return familyChoice(); },
    setButtonNames(choice: FamilyChoice) { setFamilyChoice(choice); },
    buttonName,
    /** The controller is the input used last (always on a TV). */
    get padInput() { return input.pad; },
    /** A pane was opened (with its close) or closed from the menu. */
    paneToggled(close: (() => void) | null) { closeNewPane = input.pad ? close : null; paneMenu = currentScope(); },
    /** The buttons that step through the targets, while the pad is in use. */
    targetKeys() { return input.pad ? { previous: buttonFor('action:previous', words, gestures), next: buttonFor('action:next', words, gestures) } : null; },
    /** Settings → Controller: teach the L1 / L2 spell sets again at the next calm moment. */
    showSpellTip() { spellTip.showAgain(); },
    useStandard, forgetCurrent, leave, showEditor, openSheet, startCalibration, showTester, stampMenu,
    destroy() {
      leave(false); clearTimeout(enterTimer); holdRing.stop(); device.destroy(); observer.disconnect(); hint.remove(); guide.remove(); stopGuideNames(); stopFamily(); input.destroy(); setMissingButtons([]);
      document.documentElement.classList.remove('tv-modal-open', 'pad-input', 'pad-playing');
      document.removeEventListener('pad-write', write);
      window.removeEventListener('keydown', keydown, true);
      window.removeEventListener('blur', blur);
      window.removeEventListener('focus', focus);
      clearTimeout(backTimer);
      document.removeEventListener('webOSRelaunch', relaunch);
      document.removeEventListener('visibilitychange', reset);
      document.documentElement.classList.remove('pad-active');
    },
  };
}

export type Controller = ReturnType<typeof mountController>;
