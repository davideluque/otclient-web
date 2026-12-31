import { createMapWalk } from './mapWalk';
import { loadMarkerEditor, openMapScreen, type MapScreen } from './mapScreen';
import { openMarkers } from '../map/markers';
import { bindSoundSettings } from './soundSettings';
import { askFirst, type Question } from '../askFirst';
import { defaults as deviceDefaults, deviceSetting, saveDeviceSetting } from '../deviceSettings';
import { familyChoice, familyChoiceLabels, familyChoices, setFamilyChoice } from '../gamepad/buttonNames';
import type { Controller } from '../gamepad/runtime';
import { isBodyItem } from '../bodyItem';
import { inUse } from '../firstTouch';
import { stopSafariZoom } from '../noZoom';
import { noFocusAfterFinger } from '../ui/fingerFocus';
import { recordFailure, enableDiagnosticsDownload, dismissDiagnostics, diagnosticsCount, saveDiagnostics } from '../diagnostics';
import { debugConsole } from '../debugConsole';
import { bindSelfRemoval } from './selfRemoval';
import { mountLoginScreen } from './loginScreen';
import { beforeLogin, keepPictures } from '../homeScreen/homeScreen';
import type { GameClient } from '../net/common/GameClient';
import type { CharacterInfo, WalkDirection } from '../net/common/types';
import { GameWorld } from '../GameWorld';
import type { SpriteAtlas } from '../spriteAtlas';
import { DESKTOP_SHEET_LIMITS, TV_SHEET_LIMITS } from '../webAssets/sheetStore';
import type { SpriteStream, StreamStats } from '../webAssets/streamingAtlas';
import { loadPlacePicture, recallPlacePicture, rememberPlacePicture, type PlaceOwner } from '../webAssets/placePictures';
import { mountPictureProgress } from './pictureProgress';
import { bindRenderer, liveCreatureDrawnAt } from './renderer';
import { bindViewportCover, getPlayArea, visibleTileExtent } from './viewport';
import { createSettingsPane, type ExplainedSettingsEntry, type SettingsPaneHandle } from '../settingsPane';
import { secureModeHint } from '../combat/strikeSafety';
import { buildFact } from '../buildStamp';
import { createMetricsOverlay, createSimpleMetrics, type MetricsOverlayHandle } from './metricsOverlay';
import { bindLaunchMetrics } from './launchMetrics';
import { initTelemetry, telemetry } from './telemetry';
import { renderItemThumbnail } from '../itemThumbnail';
import { createChangelogPane, type ChangelogPaneHandle } from '../changelogPane';
import { createWalkController } from './walkController';
import { createSolidAhead } from '../movement/solidAhead';
import { draftsFor, forgetSent } from '../chat/drafts';
import { bindChat, type ChatBindingHandle } from './chatBinding';
import { ChannelListRequests } from '../chat/channelListRequests';
import { leaveDeadGame, showDeathDialog } from '../deathDialog';
import { NPC_CHANNEL_ID, type ChatManager } from '../chat/ChatManager';
import { bindStats, type StatsBindingHandle } from './statsBinding';
import { bindInventory, type InventoryBindingHandle } from './inventoryBinding';
import { bindContainers, type ContainerBindingHandle } from './containerBinding';
import { bindShop, type ShopBindingHandle } from './shopBinding';
import { speak, tellNpc } from '../chat/ChatUI';
import { hearingOf, npcsInEarshot } from '../npcEarshot';
import { createShopkeeperGuess } from '../shopkeeper';
import { exploredMapKey } from '../exploredMap';
import { bindMinimap, type MapMemory, type MinimapBindingHandle } from './minimapBinding';
import type { PartyHost } from '../partyActions';
import { bindBattleList, type BattleBindingHandle } from './battleBinding';
import { bindOutfits, drawPortrait } from './outfitBinding';
import { createCharacterCard } from '../characterView';
import { forgetFound, inSpanish, openDiscover, tellFound } from '../discover/page';
import { watchArrivals } from '../discover/arrivals';
import { bindQuestLog, type QuestLogHandle } from '../questLog';
import { bindChoiceWindows } from '../choiceWindow';
import { bindQuiver, QUIVER_SLOT, type QuiverHandle } from '../quiver';
import { hotkeyOwnerId } from '../hotkeyStorage';
import { playersFor } from '../playersFor';
import { bindVip, type VipBindingHandle } from './vipBinding';
import { bindTouchHotkeys, loadHotkeyPages, type TouchHotkeysBinding } from './touchHotkeysBinding';
import { placeOf } from '../keyMap';
import { characterHotkeys } from '../gamepad/characterHotkeys';
import { LOOK_AT_SELF, loadVocation, vocationIn, type HotkeyOwner } from '../gamepad/hotkeyOwner';
import { bindCombatModes, type CombatModesBindingHandle } from './combatModesBinding';
import { fightingStyles, showCombatButtons } from '../combatButtons';
import { bindStatus, type StatusBindingHandle } from './statusBinding';
import { bindTextWindows, type TextWindowBindingHandle } from './textWindowBinding';
import { bindTrade, type TradeBindingHandle } from './tradeBinding';
import { pressHotkeyItem } from './pressHotkeyItem';
import { refreshHotkeyItems, setHotkeyItems } from '../items/hotkeyItems';
import { itemTitle, type ItemKinds } from '../items/itemVerb';
import { lootAction } from '../loot/lootList';
import { openLootPage } from '../loot/page';
import { bindInteractions, type InteractionsHandle, type ThingRef } from './interactions';
import { carriedThings } from './carriedThings';
import { bindDragItems } from './dragItems';
import { openCreatureMenu, openTileMenu, type TileMenuHost } from './tileMenu';
import { bindCombat, type CombatBindingHandle } from './combatBinding';
import { FIXED_BRIGHTNESS, NIGHT_BRIGHTNESS, indoorShade, levelsBelow, loadBrightness, loadLightMode, saveBrightness, saveLightMode } from '../lighting';
import { loadTapToWalk, saveTapToWalk } from './interactionPreferences';
import { LIGHT_PREF_EVENT } from './renderer';
import { serverStepMs } from '../render/motion/forward';
import {
  beginRoute, beginStep, cancelPrewalk, createPrewalk, flushPrewalk, leaveRoute, prewalkContinuation, prewalkServerTile, prewalkStateAt, stepDestination,
} from '../render/motion/prewalk';
import { resolveSelfMotionMode } from '../render/motion/selfMotion';
import { createJoystick } from '../joystick';
import { bindDesktopShortcuts } from './desktopShortcuts';
import { createMouseNotes } from './mouseNotes';
import { createKeyboard } from '../keyboard';
import { createLetters, type Letters } from '../letters/binding';
import { holdGame, lastPicture } from './heldGame';
import { checkLineOnReturn } from './returnCheck';
import { letterButtons } from '../letters/letters';
import { paneOpen } from '../openPanes';
import { topSurface } from '../ui/openWindows';
import { takesKeys } from '../typing';
import { DatAttr } from '../dat';
import { LOGIN_SCENE } from './loginSceneFile';
import { createAssetPipeline } from './assetPipeline';
import { Application, UPDATE_PRIORITY, type TextureSource } from 'pixi.js';
import { createFrameSpans, FRAME_PHASES, setFrameSpans, spanBegin, spanEnd, watchFrameSpans } from '../frameSpans';
import { onPageHost, resolveProxyOverride, resolveServer } from './proxyUrl';
import { serverOptions, serverPageUrl, versionName } from './serverChoice';
import { chosenSecondServer, secondServer, secondServerUrl } from '../secondServer';
import { parseRsaModulus } from '../net/createProtocol';
import { ownProfileVersion, resolveClientVersion } from '../clientVersion';
import { PROFILE_INFO } from '../net/profiles';
import { isDevServer } from '../devServer';
import { createLogoutIntent, type LogoutIntent } from './logoutIntent';
import { bindScreenWakeLock, loadKeepScreenAwake, type ScreenWakeLockHandle } from './screenWakeLock';
import { startPlaytest } from '../playtest/session';
import { padInput, padUsed } from '../ui/gamePanel';
import { createProxyProbe, serverPart } from '../net/common/proxyProbe';
import { createLagWatch, type LagWatch } from '../net/common/lagWatch';
import LagWorker from '../net/common/lagWorker?worker';
import { isStackableItem } from '../net/common/itemFlags';
import { inventorySlotPosition, isWornBackpackPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import { reportMetric } from './metrics';
import { battleSideSetting } from '../battleSide';
import { wasOpen } from '../openWindows';
import { hudSkillSettings } from '../hudSkills';
import {
  hasSizes, interfaceSizeSetting, isBigScreen, LAYOUT_EVENT, loadInterfaceSize, onRoomChange, saveInterfaceSize, type InterfaceSize,
} from '../screenLayout';
import { fixedPad, onPlayStyle, ownJoystick, playStyleSetting, showsJoystick } from '../playStyle';
import { chatStaysInView, keepChatInView } from '../chat/GlanceChatOverlay';
import { chatLevelsSetting } from '../chat/chatDom';
import { bindFullScreen } from './fullScreen';
import { keepBrowserOut } from './gameKeys';
import { showPopup } from '../ui/popup';
import { BAG, CHARACTER } from '../gameMenu';
import { canFillWorld, hasChatStrip, mouseComputer, STRIP_EVENT } from '../ui/chatStrip';
import { PANELS_EVENT, shownPlan } from '../ui/desktopPlan';
import { movedWindows, putWindowsBack } from '../draggable';
import { isUprightPhone, PHONE_CHAT_EVENT, phoneChatOpen } from '../ui/phoneScreen';
import '../ui/phone.css';
import { watchPresses } from '../ui/pressBounce';

let settingsPane: SettingsPaneHandle | null = null;
watchPresses();
enableDiagnosticsDownload(() => settingsPane?.refresh());

const root = document.getElementById('jamera-root');
if (!root) {
  throw new Error('play.html missing #jamera-root container');
}

const params = new URLSearchParams(window.location.search);
const tvFlag = params.get('tv');
const tvMode = tvFlag === '1' || (tvFlag !== '0' && /web0s/i.test(navigator.userAgent));
stopSafariZoom();
noFocusAfterFinger();
// A saved login can connect as soon as the screen is built.
beforeLogin(root, startGame);

function startGame(root: HTMLElement): void {
// ?gamepad=1 (and a TV) load controller support up front. Otherwise it
// loads on a pad's first button press (#707); ?gamepad=0 turns that off.
const padFlag = params.get('gamepad');
const padMode = tvMode || padFlag === '1';
let controller: Controller | null = null;
let closeLootPage: (() => void) | null = null;
function whatToLoot() {
  if (closeLootPage) return;
  closeLootPage = openLootPage(teardownCombatModes?.lootList, id => itemTitle(itemKinds, id), renderThumb,
    () => controller?.buttonName ?? null, () => { closeLootPage = null; });
}
/** Settings and the login page change it; the input in use does not. A phone and a very small window have none. */
let interfaceSize = loadInterfaceSize();
const sized = () => tvMode || hasSizes();
function showInterfaceSize() {
  // A phone loads the styles of the large arrangement only when it is wanted.
  if (!sized() && !isBigScreen()) return;
  // Nobody should see the page jump from the arrangement of a phone to this one.
  const root = document.documentElement;
  if (!isBigScreen()) root.classList.add('arranging');
  void import('../tv/bigScreen').then(({ showBigScreen }) => {
    showBigScreen(sized() ? interfaceSize : null, tvMode);
    settingsPane?.refresh();
    login.refresh();
  }).finally(() => root.classList.remove('arranging'));
}
function changeInterfaceSize(size: InterfaceSize) {
  interfaceSize = size;
  saveInterfaceSize(size);
  showInterfaceSize();
}
showInterfaceSize();
onRoomChange(showInterfaceSize);
const phoneInventory = () => !isBigScreen() && !padInput();
const redrawInventory = () => {
  if (padInput() || padUsed()) {
    // Close before the bodies leave their row, so they keep their windows.
    const wasOpen = teardownInventory?.redraw();
    // The press that loaded the controller can arrive before it has finished mounting.
    if (wasOpen) queueMicrotask(() => {
      if ((padInput() || padUsed()) && !controller?.inventoryOpen) controller?.showInventory();
    });
    teardownContainers?.redraw();
  } else {
    if (phoneInventory()) controller?.leaveInventory();
    teardownContainers?.redraw();
    teardownInventory?.redraw();
  }
};
window.addEventListener(LAYOUT_EVENT, redrawInventory);
// Side panels start with their windows open; over the world they start closed. What the player chose holds for both.
window.addEventListener(PANELS_EVENT, () => {
  if (!mouseComputer()) return;
  teardownBattle?.setVisible(wasOpen('battle'));
  teardownInventory?.restore();
  teardownContainers?.restore();
});
document.addEventListener('pad-input-changed', redrawInventory);
function makePartyHost(client: GameClient, world: GameWorld): PartyHost {
  const protocol = client.getProtocol();
  return {
    party: protocol.party,
    isPlayerId: protocol.creature.isPlayerId,
    selfShield: () => world.getCreature(world.playerCreatureId)?.shield,
    selfSharedExp: () => world.getCreature(world.playerCreatureId)?.sharedExp,
    send: (packet) => {
      try {
        client.send(packet as Parameters<GameClient['send']>[0]);
        return true;
      } catch (e) {
        debugConsole?.warn('[jamera] party send failed:', e instanceof Error ? e.message : e);
        return false;
      }
    },
  };
}

let bindPadWorld: (() => void) | null = null;
// Scoped to the outstanding logout exchange: a refused logout (#493) must
// not make a later, unrelated connection loss look deliberate.
let logoutIntent: LogoutIntent | null = null;
// Jamera closes the socket after a death; the death dialog already explains it.
let diedThisSession = false;
let removedThisSession = false;
/** Whose hotkeys the controller uses, also when it is connected in the middle of a game. */
let hotkeyOwner: HotkeyOwner | null = null;
// Issue #474: a server that drops the player's creature but keeps the socket
// open would otherwise strand the player on an empty world.
let teardownSelfRemoval: (() => void) | null = null;
/** A beginner gets hotkeys that work, and hears about the vocation's spells later (#909). */
function tellLevel(): void {
  const level = teardownStats?.level;
  if (!level) return;
  const text = controller ? controller.level(level) : characterHotkeys.level(level);
  if (text) teardownChat?.showGameMessage('statusSmall', text);
}
/** The server only says the vocation in the answer to "Look at yourself", so the game asks that once, and shows nothing of it (#966). */
const VOCATION_AGAIN_MS = 30_000, ANSWER_MS = 3000;
let vocationAsked = -Infinity, answerExpected = false;
function askVocation(selfId: number): void {
  const now = performance.now();
  if (now - vocationAsked < VOCATION_AGAIN_MS || !characterHotkeys.vocationMissing() || !teardownInteractions?.lookAtCreature(selfId)) return;
  vocationAsked = now;
  answerExpected = true;
}
function lookAnswered(text: string): boolean {
  if (!LOOK_AT_SELF.test(text)) return false;
  const vocation = vocationIn(text), asked = answerExpected && performance.now() - vocationAsked < ANSWER_MS;
  answerExpected = false;
  const news = vocation && characterHotkeys.vocationHeard(vocation);
  if (news) teardownChat?.showGameMessage('statusSmall', news);
  // A game master is told the rank instead.
  else if (!vocation) vocationAsked = Infinity;
  return asked;
}
function sayPhrase(text: string): void {
  // A phrase can carry a typed /pt verdict; keep it local.
  if (teardownChat?.manager.handleLocalCommand(text)) return;
  const { client } = login, protocol = client.getProtocol();
  if (teardownChat) speak(teardownChat.manager, protocol, packet => client.send(packet), text);
  else client.send(protocol.chat.buildSay(text));
}
let controllerLoading = false;
/** The pad whose press loads controller support, or came while it was on its way. */
let pressedPad: number | undefined;
function loadController(firstPad?: number) {
  pressedPad = firstPad ?? pressedPad;
  if (controllerLoading) return;
  controllerLoading = true;
  void import('../gamepad/runtime').then(({ mountController }) => {
    controller = mountController(tvMode, () => login.back(), text => {
      sayPhrase(text);
    },
    () => teardownChat?.presentation.openFull(),
    direction => login.client.send(login.client.getProtocol().movement.buildTurn(direction)),
    () => settingsPane?.refresh(), {sayToNpc: text => {
      if (teardownChat?.manager.handleLocalCommand(text)) return;
      const { client } = login, protocol = client.getProtocol();
      if (teardownChat) tellNpc(teardownChat.manager, protocol, packet => client.send(packet), text);
      else client.send(protocol.chat.buildSay(text));
    }, firstPad: pressedPad, letters, beforeInventory: () => teardownInventory?.closePage(),
    inputChanged: () => {
      if (fixedPad() === false && !isBigScreen()) redrawInventory();
      settingsPane?.refresh(); login.refresh(); touchHotkeys?.firstSet();
    }, openMap, closeMap, zoomMinimap: by => teardownMinimap?.minimap.zoom(by)});
    if (teardownCombat) { controller.enter(teardownCombat, hotkeyOwner, teardownCombatModes); tellLevel(); bindPadWorld?.(); }
    settingsPane?.refresh();
    login.refresh();
  });
}
// Who chose the look with a controller gets it without touching one.
onPlayStyle(() => {
  if (deviceSetting('fillWorld')) window.dispatchEvent(new Event(LAYOUT_EVENT));
  if (fixedPad() && padFlag !== '0') loadController();
  settingsPane?.refresh();
  login.refresh();
});
if (!padMode && fixedPad() && padFlag !== '0') loadController();
if (padMode) loadController();
else if (padFlag !== '0' && typeof navigator.getGamepads === 'function') {
  // Browsers announce a pad once it is touched, so players without one download nothing extra.
  // The event can also come from stick drift: only a pad with a button down or a stick well pushed is the one in use.
  const load = (pad: Gamepad | null) => {
    window.removeEventListener('gamepadconnected', first);
    loadController(pad && inUse(pad) ? pad.index : undefined);
  };
  const first = (event: Event) => load((event as GamepadEvent).gamepad);
  window.addEventListener('gamepadconnected', first);
  // Touched while the page was still loading: the browser does not announce it again.
  let there: (Gamepad | null)[] = [];
  try { there = Array.from(navigator.getGamepads()).filter(pad => pad?.connected); } catch { /* Not allowed here. */ }
  if (there.length) load(there.find(inUse) ?? there[0]);
}
// An explicit ?proxy= also names the diagnostics sinks (TV logs, telemetry, playtest).
const proxyUrl = resolveProxyOverride(params.get('proxy'));
const ownServer = resolveServer({
  search: window.location.search,
  location: window.location,
  isDev: import.meta.env.DEV,
  liveServer: import.meta.env.VITE_LIVE_SERVER as string | undefined,
  localServer: import.meta.env.VITE_LOCAL_SERVER as string | undefined,
  storage: deviceStorage(),
});
/** The page's second server, while it is the chosen one. */
const second = chosenSecondServer;
const server = { ...ownServer, ...second && { url: secondServerUrl(second, window.location), selected: 'second' as const } };
const servers = serverOptions(ownServer, versionName(PROFILE_INFO[ownProfileVersion()].wireVersion),
  secondServer && { name: secondServer.name, chosen: second !== null });
/** Where the music plays: the world the player is in, or null on the login screen. */
let musicWorld: { world: GameWorld; name: string } | null = null;
// One player from the first page to the last, so that a track can go on through the login.
const soundSettings = bindSoundSettings(
  tvMode, () => musicWorld && { x: musicWorld.world.playerX, y: musicWorld.world.playerY, z: musicWorld.world.playerZ },
  () => musicWorld?.name ?? '', () => settingsPane?.refresh(), () => controller !== null,
);
if (tvMode) {
  void import('../tv/setup').then(({ configureTV }) => configureTV());
}
if (tvMode && params.get('tvlogs') === '1' && proxyUrl) {
  void import('../tv/logs').then(({ startTVLogs }) => startTVLogs(proxyUrl));
}
const clientVersion = parseClientVersion(params.get('clientVersion'));
// One resolution picks the protocol profile, asset folder and .dat version
// (clientVersion.ts): VITE_CLIENT_VERSION per build, ?version= on dev
// servers only, else the Jamera profile (761).
const activeVersion = resolveClientVersion();
const profileVersion = activeVersion.profileVersion;
const rsaModulus = (isDevServer() ? parseRsaModulus(params.get('rsaModulus')) : undefined)
  // The build's key belongs to the page's own server.
  ?? parseRsaModulus(second ? undefined : import.meta.env.VITE_RSA_MODULUS as string | undefined);
const rendererPreference = params.get('renderer') === 'webgpu' ? 'webgpu' : 'webgl';
// Self-movement algorithm A/B switch (see motion/selfMotion.ts):
// ?selfmotion=playout falls back to the pre-prediction playout buffer.
const selfMotionMode = resolveSelfMotionMode(params.get('selfmotion'));
// Dev-server convenience: land straight in the game on every reload so
// changes are visible immediately. ?autologin=0 opts out (e.g. to test
// the login form itself); production builds never auto-login, and neither
// does the live server.
const autoLogin = import.meta.env.DEV && server.selected === 'local' && params.get('autologin') !== '0'
  ? { account: 1, password: '1' }
  : undefined;
// Dev telemetry: stream walk/render events to the proxy's /telemetry
// sink (same host/port as the game bridge) for offline aggregation.
// ?telemetry=0 opts out; production builds and the live server never stream.
if (import.meta.env.DEV && server.selected === 'local' && params.get('telemetry') !== '0' && proxyUrl) {
  // Diagnostics must never take the game down: a throwing init (e.g. a
  // secure-context-only API on plain http) would kill the whole module
  // graph from top level — exactly the failure telemetry exists to see.
  try {
    initTelemetry(proxyUrl);
  } catch (e) {
    debugConsole?.warn('[telemetry] init failed, continuing without:', e instanceof Error ? e.message : e);
  }
}

// ?playtest=1: in-game checklist + measurements for hardware playtests,
// saved by the proxy (src/lib/playtest/session.ts). Null when off.
const playtest = startPlaytest(params, { proxyUrl, tv: tvMode, gamepad: padMode });

// The launch's own metrics flag: a TV relaunch replaces it (#692), so read
// `launchMetrics.requested`, not `params`, after load.
const launchMetrics = bindLaunchMetrics({
  initial: params.get('metrics'),
  tv: tvMode,
  inGame: () => teardownChat !== null,
  setVisible: (on) => setMetricsVisible(on),
  onRequested: (on) => playtest?.metricsRequested(on),
});

// While a readout shows: split lag by hop. A worker times the way to the proxy
// and how busy this page is (lagWatch). The game socket's probe tells the way
// from the proxy to the server, and stands in where the worker cannot measure.
let lagWatch: LagWatch | null = null;
function watchLag(on: boolean): void {
  if (!on) {
    lagWatch?.destroy();
    lagWatch = null;
    return;
  }
  lagWatch ??= createLagWatch(() => new LagWorker(), server.url, (report) => {
    if (report.rttMs !== null) {
      reportMetric('proxyRtt', report.rttMs);
      if (launchMetrics.requested) playtest?.proxyRtt(report.rttMs);
    }
    if (report.busyWorstMs !== null) reportMetric('busyWorst', report.busyWorstMs);
    if (report.busyMs !== null) reportMetric('busy', report.busyMs);
    if (report.proxyBusyMs !== null) reportMetric('proxyBusy', report.proxyBusyMs);
  });
}
const proxyProbe = createProxyProbe({
  enabled: () => metricsShown !== null || launchMetrics.requested,
  onSample: (sample) => {
    const exact = lagWatch?.timesProxy === true;
    if (!exact) reportMetric('proxyRttRough', sample.rttMs);
    if (!sample.serverAnswers) reportMetric('serverRough', serverPart(sample));
    if (launchMetrics.requested) playtest?.proxyLatency(exact ? { ...sample, rttMs: null } : sample);
  },
  onServerPing: (ms) => reportMetric('serverTurn', ms),
});

// An app on a TV has no such keys, and nobody there could answer the question.
if (!tvMode) keepBrowserOut(() => teardownChat !== null);
const fullScreen = bindFullScreen({
  refused: text => showPopup(text, { ms: 8000 }),
  ended: text => teardownChat?.showGameMessage('consoleOrange', text), // The login page has the button in view.
  changed: () => login.refresh(),
});

/** Remembers how the player looks, for the character list. */
let noticeOutfit = (): void => {};
/** Set while a lost connection is on its way back and the game stays in view for it. */
let letGo: (() => void) | null = null;
/** Whether the inventory of a phone or a controller was open when the connection was lost. */
let inventoryBefore = false;
const buildStamp = tvMode || import.meta.env.MODE === 'tv' ? '' : import.meta.env.BUILD_STAMP;
let firstGame = true;
const login = mountLoginScreen(root, {
  buildStamp,
  // The page asks for it while this module still runs, before there is a pipeline.
  paintOutfit: (canvas, look, painted) => { void Promise.resolve().then(() => assetPipeline.withAtlas(canvas, atlas => drawPortrait(canvas, look, atlas, painted))); },
  // Only the converted sets have one, and only where they are private.
  sceneUrl: PROFILE_INFO[profileVersion].loginScene ? import.meta.env.BASE_URL + activeVersion.assetsDir + '/' + LOGIN_SCENE : undefined,
  proxyUrl: server.url,
  server: servers.length > 1 ? {
    label: servers[0].label,
    change: () => window.location.replace(serverPageUrl(window.location.href, servers[1].key)),
  } : undefined,
  corner: tvMode ? undefined : [
    ...fullScreen.supported ? [{ label: () => fullScreen.on ? 'Leave full screen' : 'Full screen', run: () => fullScreen.toggle() }] : [],
  ],
  settings: [
    { label: 'Interface size', entry: interfaceSizeSetting(() => interfaceSize, changeInterfaceSize, sized) },
    { label: 'Music', entry: soundSettings.music },
    { label: 'How are you playing?', entry: playStyleSetting(() => !tvMode) },
  ],
  savedLoginFor: second?.name,
  // Only where the game goes to the page's own server: the account is made there. A TV has no keyboard worth it: its player makes the account on a phone or computer.
  signupUrl: second || !onPageHost(server.url) || tvMode || import.meta.env.MODE === 'tv' ? undefined : '/signup',
  proxyProbe,
  // The build for a TV is for a private page, also in a browser.
  remember: tvMode || import.meta.env.MODE === 'tv' ? { password: import.meta.env.MODE === 'tv', device: tvMode ? 'TV' : 'device' } : undefined,
  // A browser reports a controller only after its first button press: no button is named before (#852).
  // Who fixed the look with a controller sees its hints all the same.
  buttonName: () => controller && (controller.hasDevice || fixedPad()) ? controller.buttonName : null,
  clientVersion,
  profileVersion,
  rsaModulus,
  autoLogin,
  // Gate game entry on the asset bundle: the first map packet lands
  // milliseconds after game login and needs the .dat-derived wire flags.
  // Calling assetPipeline.load() here also makes the gate self-retrying
  // after a failed attempt.
  waitForReady: async (report, character, abandoned) => {
    assetPipeline.onProgress(report);
    assetPipeline.load();
    try {
      await assetPipeline.ready();
    } finally {
      assetPipeline.onProgress(null);
    }
    await loadPlaceOf(character, report, abandoned);
  },
  // Context creation is one long task (~130 ms on a desktop CPU, several
  // times that on a TV). Run it, and the atlas upload, while the login
  // handshake and the character pick are in flight instead of at entry.
  // A task of its own: the status line paints first, and an autologin
  // that starts during this module's evaluation finds its state ready.
  onLoginStart: () => window.setTimeout(warmUpRenderer, 0),
  allowReconnect: () => !logoutIntent?.pending && !diedThisSession && !removedThisSession,
  onSessionOver: () => {
    forgetSent(); // Private messages are among them.
    if (!letGo) return;
    clearGame();
    uncoverWorld();
  },
  onLeaveGame: (reconnecting, explained) => {
    stopArrivals?.();
    forgetFound();
    teardownCombatModes?.discover?.destroy();
    teardownCombatModes?.frags?.destroy();
    closeLootPage?.();
    teardownCombatModes?.lootList?.destroy();
    // While the scene still exists: what it is drawn from is loaded first next time.
    savePlacePicture();
    window.clearInterval(placeTimer);
    placeOwner = null;
    noticeOutfit();
    noticeOutfit = () => {};
    if (!explained && !logoutIntent?.pending && !diedThisSession && !removedThisSession) {
      // The login screen has just become visible. Keep its recovery actions together.
      recordFailure('Connection unavailable');
    }
    playtest?.leaveGame();
    teardownSelfRemoval?.();
    teardownSelfRemoval = null;
    if (tvMode) document.querySelector('.tv-render-error')?.remove();
    const unexplained = !reconnecting && !explained && !(logoutIntent?.pending ?? false) && !diedThisSession;
    removedThisSession = false;
    logoutIntent?.dispose();
    logoutIntent = null;
    diedThisSession = false;
    // A game that is taken up again stays in view, and is cleared when it goes on (onEnterGame) or is given up (onSessionOver).
    if (!reconnecting) return clearGame(unexplained);
    if (!letGo) inventoryBefore = teardownInventory?.visible === true || controller?.inventoryOpen === true;
    letGo ??= holdGame();
    mapWalk?.stop();
    controller?.hold();
    screenWakeLock?.destroy();
    screenWakeLock = null;
    window.clearTimeout(coverTimer); // Lost again before the new picture came: the last one stays.
    // The browser puts these above everything, also above the way out.
    document.querySelectorAll<HTMLDialogElement>('dialog[open]').forEach(dialog => dialog.close());
  },
  onEnterGame: (client, character) => {
    if (firstGame) {
      firstGame = false;
      void keepPictures();
      // Get both panels before a new build replaces their files on the server.
      if (buildStamp) window.setTimeout(() => {
        void loadHotkeyPages().catch(() => {});
        void loadMarkerEditor().catch(() => {});
      }, 3000);
    }
    dismissDiagnostics();
    const goesOn = letGo !== null;
    const chatBefore = goesOn ? teardownChat?.manager : undefined, chatMode = goesOn ? teardownChat?.presentation.mode : undefined;
    const fightBefore = goesOn ? teardownCombat?.engaged ?? null : null, windowsBefore = goesOn ? teardownContainers?.manager.whatIsKnown : undefined;
    if (goesOn) {
      coverWorld();
      client.quietly(clearGame);
    }
    screenWakeLock?.destroy();
    screenWakeLock = bindScreenWakeLock();
    // Baseline consumers for the full 7.6 wire vocabulary — without
    // these, the first unhandled opcode in a frame silently drops the
    // rest of it. GameWorld registers after and overrides per opcode.
    // Channel-list replies go to whoever asked: the chat channel picker or
    // the attack's stop barrier (see ChannelListRequests).
    const channelLists = new ChannelListRequests();
    client.getProtocol().registerWireSkips(client.getDispatcher(), (channels) => channelLists.deliver(channels));
    // Death → dialog instead of a silent dump to the login form. Two
    // signals: standard 7.6 servers send ReloginWindow (0x28,
    // protocol76.cpp:2386), but Jamera's only call site is commented out
    // (player.cpp:3398) — it sends a 0xB4 "You are dead." text message
    // instead, hooked below via bindChat's onDeathMessage. The dialog is
    // deliberately NOT in onLeaveGame's teardown: death drops the
    // connection while it's showing and it must outlive the session.
    const onDeath = (): void => {
      diedThisSession = true;
      teardownCombat?.fightOver();
      touchHotkeys?.release();
      showDeathDialog({ onOk: () => character ? login.playAgain(character) : leaveDeadGame(client), onCancel: () => leaveDeadGame(client) });
    };
    client.getDispatcher().on(client.getProtocol().serverOpcodes.ReloginWindow, onDeath);
    logoutIntent?.dispose();
    logoutIntent = createLogoutIntent(client.getDispatcher());
    startPingLoop(client);
    assetPipeline.load();
    placeOwner = character ? { server: server.url, world: character.worldName, name: character.name } : null;
    window.clearInterval(placeTimer);
    placeTimer = window.setInterval(savePlacePicture, PLACE_SAVE_MS);
    const world = bindGameWorld(client);
    musicWorld = { world, name: character?.worldName ?? '' };
    teardownSelfRemoval?.();
    teardownSelfRemoval = bindSelfRemoval(world, () => {
      removedThisSession = true;
      // Death and a requested logout already explain why the world ended.
      client.disconnect(diedThisSession || logoutIntent?.pending ? undefined : 'The server removed your character. Log in again to continue.');
    });
    bindMovementInput(client, world);
    teardownCombat?.destroy();
    teardownCombatModes = bindCombatModes(client, () => {
      teardownChat?.showGameMessage('consoleOrange','Walking turned chase off.');
    }, () => readManualDirection() !== null, on => teardownStatus?.bar.setSecureOff(!on));
    teardownCombatModes.subscribe(() => settingsPane?.refresh());
    teardownCombatModes.lootList?.subscribe(() => settingsPane?.refresh());
    teardownCombat = bindCombat(client, world, () => controller?.padUsed ?? false, teardownCombatModes, channelLists, () => mapWalk?.stop(),
      text => teardownChat?.showGameMessage('statusSmall', text));
    teardownCombat.goOn(fightBefore, () => teardownStatus?.bar.inFight ?? false);
    teardownCombat.onTarget?.(() => { if (teardownCombat?.targetId) letters.did('attack'); });
    hotkeyOwner = character ? {
      id: hotkeyOwnerId(server.selected, activeVersion.profileVersion, character),
      level: () => teardownStats?.level ?? null,
      people: () => playersFor(world, client.getProtocol().creature.isPlayerId, teardownVip?.people() ?? []),
    } : null;
    characterHotkeys.enter(hotkeyOwner);
    vocationAsked = -Infinity;
    controller?.enter(teardownCombat, hotkeyOwner, teardownCombatModes);
    touchHotkeys?.destroy();
    touchHotkeys = bindTouchHotkeys({
      tips: letters.again, combat: () => teardownCombat, modes: teardownCombatModes, mana: () => teardownStats?.mana ?? null, say: sayPhrase,
      actions: {
        inventory: toggleInventory, map: openMap,
        'minimap-in': () => teardownMinimap?.minimap.zoom(1), 'minimap-out': () => teardownMinimap?.minimap.zoom(-1),
        'full-chat': () => teardownChat?.presentation.openFull(), 'quick-chat': () => teardownChat?.presentation.openQuick(true),
      },
    });
    teardownChat?.destroy();
    teardownVip?.destroy();
    teardownVip = bindVip(client);
    world.npcHears = client.getProtocol().chat.npcHears;
    const npcsAround = () => npcsInEarshot({x:world.playerX,y:world.playerY,z:world.playerZ},
      world.getAllCreatures(), client.getProtocol().creature.isNpcId, hearingOf(world).atMost);
    teardownChat = bindChat(client, document.body, {
      vip: teardownVip,
      before: chatBefore,
      onDeathMessage: onDeath,
      onSmallStatus: text => { teardownInteractions?.pushes.end(); controller?.refuseLoot(text); teardownContainers?.refused(); },
      onLook: lookAnswered,
      onUseAnswer: cannotUse => teardownInteractions?.useAnswered(cannotUse) ?? false,
      onHitBy: attacker => controller?.hitBy(attacker),
      isNpc: name => world.getAllCreatures().some(c => c.name === name && world.isNpc(c.id)),
      ownSender: () => ({ name: character?.name, level: teardownStats?.level }),
      isSelf: name => name === character?.name,
      // A player or NPC of the same name keeps its lines in the chat.
      isMonster: name => {
        const named = world.getAllCreatures().filter(c => c.name === name);
        return named.length > 0 && named.every(c => client.getProtocol().creature.isMonsterId(c.id));
      },
      channelLists,
      npcsNear: npcsAround,
      npcInView: () => world.getAllCreatures().some(c => c.z === world.playerZ && client.getProtocol().creature.isNpcId(c.id)),
      buttonName: () => controller?.buttonName ?? null,
      drafts: draftsFor(hotkeyOwner?.id ?? null),
      castSpell: words => teardownCombat?.cast(words) ?? false,
    });
    if (chatMode === 'full') teardownChat.presentation.openFull();
    else if (chatMode === 'quick') teardownChat.presentation.openQuick();
    // Whose shop opens when several NPCs stand near: the one that answered the player.
    const shopkeeper = createShopkeeperGuess();
    teardownChat.manager.subscribe(msg => { if (msg.toPlayer) shopkeeper.answeredBy(msg.senderName); });
    teardownChat.manager.subscribe(msg => { if (msg.position && msg.senderName === character?.name) teardownCombat?.said(msg); });
    teardownChat.manager.talk.subscribe(() => { if (teardownChat?.manager.talk.partners.length) letters.did('talk'); });
    teardownInventory?.destroy();
    // The atlas and the interactions may come later than the panes: everything here is read when a menu opens.
    const itemMenu = {
      ...itemKinds,
      isLight: (id: number) => assetPipeline.objectRoles?.lights?.has(id) === true,
      isRotatable: (id: number) => itemAttr(id, DatAttr.Rotatable) === true,
      armUseWith: (from: ThingRef) => teardownInteractions?.armUseWith(from),
      useOnSelf: (from: ThingRef) => useOnSelf(world, from),
      armTrade: (from: ThingRef) => teardownInteractions?.armTrade(from),
      offerItem: (from: ThingRef) => teardownInteractions?.offerItem(from) === true,
      isAiming: () => teardownInteractions?.isArmed === true,
      cancelAim: () => teardownInteractions?.cancelArmed(),
      oneButton: tvMode,
    };
    teardownInventory = bindInventory(client, document.body, {
      ...itemMenu,
      bags: () => teardownContainers?.bags() ?? [],
      move: (item, send) => teardownContainers?.move(item, send),
      use: (item, run) => teardownContainers?.use(item, run),
      nextContainerId: (wornBackpack, itemId) => {
        const manager = teardownContainers?.manager;
        return !manager || manager.showKept(itemId) !== null ? null : manager.nextFreeId(false, wornBackpack || quiver?.isQuiver(itemId));
      },
      // Lazy atlas read: the bundle may still be loading when the pane
      // binds; slots re-render on every 0x78, so thumbnails appear as
      // soon as the atlas exists.
      renderThumb,
    });
    teardownContainers?.destroy();
    teardownContainers = bindContainers(client, document.body, {
      ...itemMenu,
      // Same lazy atlas read as the inventory pane above: windows
      // re-render on every container packet, so thumbnails appear as
      // soon as the atlas exists.
      renderThumb,
      // Drop target: the tile under the player, read at selection time.
      playerPosition: () => ({ x: world.playerX, y: world.playerY, z: world.playerZ }),
      isWorn: slot => teardownInventory?.items.has(slot) === true,
      worn: () => teardownInventory?.items ?? new Map(),
      isBody,
      onPhone: phoneInventory,
      onField: (id, item) => { if (controller?.padUsed) controller.expectContainer(id, item, null); },
      onComputer: () => mouseComputer() && !padUsed() && !controller?.inventoryOpen,
      smallWindows: () => teardownInventory?.smallWindows() ?? null,
      isQuiver: id => quiver?.isQuiver(id) === true,
      onLost: itemGone,
    });
    teardownInventory.usePage({
      active: phoneInventory, controller: () => padInput() || padUsed() || !!controller?.inventoryOpen,
      name: character?.name ?? '', world, containers: teardownContainers,
      kinds: itemMenu, renderThumb, interactions: () => teardownInteractions,
      player: () => ({ x: world.playerX, y: world.playerY, z: world.playerZ }),
    });
    teardownInventory.subscribeItems(() => teardownContainers?.followMoves());
    const changed = () => {
      refreshHotkeyItems();
      letters.bags(teardownInventory?.items.get(PLAYER_BACKPACK_SLOT), teardownContainers?.manager.list ?? []);
    };
    teardownInventory.subscribeItems(changed);
    teardownContainers.manager.subscribe(changed);
    teardownContainers.manager.subscribeKept(refreshHotkeyItems);
    // The windows of the game before stay open until the player closes them. A controller has them in its inventory only.
    teardownContainers.closeLeftovers(goesOn || !(padInput() || padUsed()), windowsBefore);
    if (goesOn && inventoryBefore && (phoneInventory() || padInput() || padUsed())) {
      const bags = teardownContainers;
      const again = (): void => {
        if (teardownContainers !== bags || teardownInventory?.visible || controller?.inventoryOpen) return;
        if (controller?.padUsed) controller.inventoryAgain(); else toggleInventory();
      };
      // It asks for the backpack when that is not open: not before the server had the time to say that it is.
      window.setTimeout(() => { if (bags.manager.shown.length) again(); else window.setTimeout(again, 1000); });
    }
    itemDrag?.destroy();
    // The one button of a TV's pointer has the menu, and drags on the floor as a finger does.
    itemDrag = tvMode ? null : bindDragItems(client, {
      bags: teardownContainers, worn: () => teardownInventory?.items ?? new Map(), floor: () => teardownInteractions,
      isBag: itemKinds.isContainer, picture: renderThumb, onRefused: () => teardownChat?.showGameMessage('statusSmall', 'It cannot go there.'), onLost: itemGone,
    });
    quiver?.destroy();
    const sendUnasked = (packet: Parameters<typeof client.send>[0]) => { try { client.send(packet, false); } catch { /* The connection is gone. */ } };
    quiver = bindQuiver({
      containers: teardownContainers.manager,
      worn: slot => teardownInventory?.items.get(slot),
      subscribeWorn: teardownInventory.subscribeItems,
      open: (item, id) => sendUnasked(client.getProtocol().actions.buildUseItem(inventorySlotPosition(QUIVER_SLOT), item.id, QUIVER_SLOT, id)),
      close: id => { sendUnasked(client.getProtocol().containers.buildClose(id)); teardownContainers?.manager.markClosing(id); },
      changed: left => teardownStats?.setAmmunition(left),
      empty: () => teardownChat?.showGameMessage('warning', 'Your quiver is empty.'),
    });
    teardownShop?.destroy();
    teardownShop = bindShop(client, document.body, {
      // Same lazy atlas read as the container pane above.
      renderThumb,
      // Button names come from the controller once it has loaded, never imported up front.
      buttonName: () => controller?.buttonName ?? null,
      capacity: () => teardownStats?.capacity ?? null,
      npcName: () => shopkeeper.name(npcsAround()),
    });
    teardownStats?.destroy();
    teardownMinimap?.destroy();
    const mapWorld = exploredMapKey(server.url, character);
    teardownMinimap = bindMinimap(world, () => assetPipeline.atlas?.datIndex ?? null, document.body, mapWorld,
      () => assetPipeline.floorChangeIds ?? undefined, {
        openMap,
        walkTo: async position => {
          const why = await mapWalk?.start(position);
          if (why) teardownChat?.showGameMessage('statusSmall', why);
        },
      });
    bindMapWalk(client, world, teardownMinimap.memory);
    teardownBattle?.destroy();
    const partyHost = makePartyHost(client, world);
    teardownBattle = bindBattleList(world, () => teardownCombat, () => teardownInteractions, document.body, partyHost,
      (id, press, lookFirst) => { const host = menuHost(client, world); return host && openCreatureMenu(host, id, press, lookFirst); });
    teardownBattle.setVisible(wasOpen('battle'));
    outfits?.destroy();
    outfits = bindOutfits(client, () => assetPipeline.atlas, () => controller?.buttonName ?? null);
    questLog?.destroy();
    questLog = bindQuestLog(client, () => controller?.buttonName ?? null);
    choiceWindows?.destroy();
    choiceWindows = bindChoiceWindows(client, () => controller?.buttonName ?? null,
      () => logoutIntent?.request()); // Coming back at once would wake the character.

    teardownStatus?.destroy();
    teardownStatus = bindStatus(client);
    teardownStatus.bar.setSecureOff(!teardownCombatModes.modes.state.secure);
    teardownTextWindows?.destroy();
    teardownTextWindows = bindTextWindows(client, document.body, {
      isWritable: (id) => {
        const attrs = assetPipeline.atlas?.datIndex.get(id)?.attrs;
        return attrs?.has(DatAttr.Writable) === true || attrs?.has(DatAttr.WritableOnce) === true;
      },
    });
    teardownTrade?.destroy();
    teardownTrade = bindTrade(client, document.body, {
      renderThumb,
    });
    // Per-session: the toggles adapt the live combat binding; reading
    // through the teardownCombat reference keeps them pointing at the
    // current session even across re-logins.
    settingsPane?.destroy();
    /** The question is about the controller in use now: a second one may be picked up before the answer. */
    const askAboutPad = (question: Question) => {
      const about = controller?.device;
      askFirst({ ...question, still: () => controller?.device === about });
    };
    // Every option explains itself in one sentence or is marked obvious (ExplainedSettingsEntry).
    const settingsEntries: ExplainedSettingsEntry[] = [
      ...[
        { kind: 'choice' as const, section:'Gameplay' as const, group: 'Fighting', defaultValue:2, label: 'Fighting style',
          hint: 'Full attack hits harder, Full defense blocks more.',
          options: fightingStyles.map(([value, label]) => ({ value, label })),
          get: () => teardownCombatModes?.modes.state.fightMode ?? 2,
          set: (value: number) => teardownCombatModes?.update({fightMode: value === 1 || value === 3 ? value : 2}) },
        { kind: 'toggle' as const, section: 'Gameplay' as const, group: 'Fighting', defaultValue:false, label: 'Chase opponent',
          hint: 'You walk after the monster you attack.', get: () => teardownCombatModes?.modes.state.chase ?? false,
          set: (on: boolean) => teardownCombatModes?.update({chase:on}) },
      ],
      {kind:'toggle', section:'Gameplay', group:'Fighting', defaultValue:true, label:'Stop chasing when you walk',
        hint:'Chase stays off until you turn it on again.',
        get:()=>teardownCombatModes?.overrideEnabled ?? true,
        set:on=>teardownCombatModes?.setOverrideEnabled(on)},
      { kind: 'action', section: 'Gameplay', group: 'Fighting', label: 'What to loot',
        hint: 'Choose which items the loot button takes from nearby bodies.',
        visible: () => !!teardownCombatModes?.lootList?.offered, run: whatToLoot },
      {
        kind: 'toggle', section: 'Gameplay', group: 'Safety', defaultValue: true, label: 'Secure mode',
        getHint: () => secureModeHint(teardownCombatModes?.modes.state.secure ?? true, client.getProtocol().player.secureSparesPlayers ?? false),
        get: () => teardownCombatModes?.modes.state.secure ?? true,
        set: on => teardownCombatModes?.update({secure:on}),
      },
      interfaceSizeSetting(() => interfaceSize, changeInterfaceSize, sized),
      {
        kind: 'choice', section: 'Display', group: 'Size', label: 'World', defaultValue: 0, visible: canFillWorld,
        hint: 'Fill the screen: the world is as large as the window, with the windows and the chat over it.',
        options: [{ value: 0, label: 'Standard' }, { value: 1, label: 'Fill the screen' }],
        get: () => Number(deviceSetting('fillWorld')),
        set: value => {
          saveDeviceSetting('fillWorld', value === 1);
          window.dispatchEvent(new Event(LAYOUT_EVENT));
        },
      },
      {
        kind: 'choice', section: 'Display', group: 'Size', label: 'Side panels', defaultValue: 0, visible: hasChatStrip,
        hint: 'Automatic: where a wide window leaves room beside the world, your windows stand there. Never: they float over the world.',
        options: [{ value: 0, label: 'Automatic' }, { value: 1, label: 'Never' }],
        get: () => Number(!deviceSetting('sidePanels')),
        set: value => {
          saveDeviceSetting('sidePanels', value === 0);
          window.dispatchEvent(new Event(STRIP_EVENT));
        },
      },
      ...hudSkillSettings(() => teardownStats?.drawFacts()),
      ...soundSettings.entries,
      {
        kind: 'toggle',
        section: 'Display' as const, group: 'Screen', defaultValue:true, label: 'Show FPS and ping',
        hint: 'FPS: pictures per second. Ping: the time to the server and back.',
        get: () => metricsOverlay !== null,
        set: (on) => launchMetrics.setByPlayer(on),
      },
      ...(tvMode ? [] : [
      {
        kind: 'toggle' as const,
        section: 'Display' as const, group: 'Screen', defaultValue:true, label: 'Keep the screen awake',
        hint: 'While you play, if your browser allows it.',
        get: () => screenWakeLock?.enabled ?? loadKeepScreenAwake(),
        set: (on: boolean) => screenWakeLock?.setEnabled(on),
      }
      ]),
      {
        kind: 'choice', section: 'Display', group: 'Screen', label: 'Button names', defaultValue: 0, visible: () => controller?.hasDevice ?? false,
        hint: 'Automatic uses the names on your controller.',
        options: familyChoices.map((id, value) => ({ label: familyChoiceLabels[id], value })),
        get: () => familyChoices.indexOf(familyChoice()),
        set: value => setFamilyChoice(familyChoices[value] ?? 'auto'),
      },
      {
        kind: 'action', section: 'Advanced', group: 'Controller', label: 'Calibrate controller', visible: () => controller?.hasDevice ?? false,
        hint: 'When a button or a stick does the wrong thing: press each one once.',
        run: button => askAboutPad({ title: 'Calibrate the controller?', note: 'You press each button once.', yes: 'Start', run: () => controller?.startCalibration(button) }),
      },
      {
        kind: 'action', section: 'Advanced', group: 'Controller', label: 'Restore standard controls', visible: () => controller?.hasDevice ?? false,
        hint: 'Undoes a calibration. Your hotkeys stay.',
        run: () => askAboutPad({ title: 'Use the standard controls again?', yes: 'Restore', run: () => controller?.useStandard(), done: 'The standard controls are back.' }),
      },
      {
        kind: 'action', section: 'Advanced', group: 'Controller', label: 'Forget this controller', visible: () => controller?.hasDevice ?? false,
        hint: 'Its calibration is removed from this device. Your hotkeys stay.',
        run: () => askAboutPad({ title: 'Forget this controller?', note: 'Its next press starts the calibration.', yes: 'Forget it', run: () => controller?.forgetCurrent(), done: 'The controller is forgotten.' }),
      },
      {
        kind: 'action', section: 'Advanced', group: 'Map', label: 'Forget explored map',
        hint: 'Removes the map you explored in this world from this device.',
        run: () => askFirst({ title: 'Forget the explored map of this world?', note: 'You explore it again by walking.', yes: 'Forget it', run: () => teardownMinimap?.forget(), done: 'The explored map is forgotten. It starts again where you stand.', failed: 'The map could not be removed from this device.' }),
      },
      {
        kind: 'toggle', section: 'Advanced', group: 'For testers', defaultValue: false, label: 'Show Busy below the ping', visible: () => metricsShown === 'simple',
        hint: 'The longest this device kept the game waiting in the last seconds.',
        get: () => deviceSetting('showBusy'),
        set: on => saveDeviceSetting('showBusy', on),
      },
      {
        kind:'action', section:'Advanced', group:'For testers', label:'Save diagnostics',
        hint:'A small file about errors on this device, to send when something goes wrong. It asks first.',
        getValue:() => {
          const count = diagnosticsCount();
          return count + (count === 1 ? ' entry' : ' entries');
        },
        run: () => askFirst({ title: 'Save a file with the last errors?', note: 'It has their names and times. No password, no chat and no name of a character.',
          yes: 'Save the file', run: saveDiagnostics, done: 'The file is with your downloads.' }),
      },
      {
        kind: 'toggle', section: 'Gameplay', group: 'Movement', defaultValue: deviceDefaults.fullPace, label: 'Walk at full speed on a slow connection',
        hint: 'Your character may go a tile or two further after you let go.',
        get: () => deviceSetting('fullPace'),
        set: on => saveDeviceSetting('fullPace', on),
      },
      ...(tvMode ? [] : [{
        kind: 'toggle' as const,
        section: 'Gameplay' as const, group: 'Movement', defaultValue:true, label: 'Tap to walk', visible: () => !padUsed(),
        hint: 'Off: walk with the joystick. A tap still opens and uses things.',
        get: () => loadTapToWalk(),
        set: (on: boolean) => saveTapToWalk(on),
      }, {
        kind: 'toggle' as const,
        section: 'Gameplay' as const, group: 'Controls', defaultValue: deviceDefaults.classicControls, label: 'Classic controls', visible: () => !showsJoystick(),
        hint: 'For the mouse: left click only walks, right click uses and attacks. Ctrl + click opens the menu.',
        get: () => deviceSetting('classicControls'),
        set: (on: boolean) => saveDeviceSetting('classicControls', on),
      }]),
      playStyleSetting(() => !tvMode),
      {
        kind: 'toggle', section: 'Gameplay', group: 'New players', label: 'Hints', defaultValue: true,
        hint: 'Short tips appear beside the game while you learn.', get: letters.enabled, set: letters.enable,
      },
      {
        kind: 'action', section: 'Gameplay', group: 'New players', label: 'Show the tips again',
        hint: 'Mark your letters unread and start the hints over.', run: letters.again,
      },
      {
        kind: 'choice', section: 'Display', group: 'Lighting', defaultValue:1, label:'Day and night',
        options:[{value:1,label:'Follow the game'},{value:0,label:'Fixed'}],
        getHint: () => loadLightMode() === 'follow' ? 'Nights are dark, days are bright.'
          : 'Always the same brightness.',
        get: () => loadLightMode() === 'follow' ? 1 : 0,
        set: (follow) => {
          saveLightMode(follow === 1 ? 'follow' : 'fixed');
          window.dispatchEvent(new Event(LIGHT_PREF_EVENT));
        },
      },
      {
        kind: 'slider',
        section: 'Display' as const, group: 'Lighting', get defaultValue() { return loadLightMode() === 'follow' ? NIGHT_BRIGHTNESS : FIXED_BRIGHTNESS; }, label: 'Brightness at night',
        getLabel: () => loadLightMode() === 'follow' ? 'Brightness at night' : 'Brightness',
        getHint: () => loadLightMode() === 'follow' ? 'Also in caves. 0% is as dark as the game wants it.'
          : '',
        min: 0,
        max: 100,
        step: 5,
        unit: '%',
        // In Follow mode we save how dark a night may get.
        get: () => loadLightMode() === 'follow' ? 100 - loadBrightness() : loadBrightness(),
        set: (pct) => {
          saveBrightness(loadLightMode() === 'follow' ? 100 - pct : pct);
          window.dispatchEvent(new Event(LIGHT_PREF_EVENT));
        },
      },
      ...([['Levels below you', 'How bright they are. A little darker, and you see at once which level is yours.', levelsBelow],
        ['Shade inside houses', 'How dark it is under a roof, also by day.', indoorShade]] as const).map(([label, hint, share]) => ({
        kind: 'slider' as const, section: 'Display' as const, group: 'Lighting', get defaultValue() { return share.standard(); }, label, hint,
        min: 0, max: 100, step: 5, unit: '%', get: share.get,
        set: (pct: number) => {
          share.set(pct);
          window.dispatchEvent(new Event(LIGHT_PREF_EVENT));
        },
      })),
      {
        kind: 'toggle',
        section: 'Display' as const, group: 'Map and chat', defaultValue:true, label: 'Minimap', obvious: true,
        get: () => teardownMinimap?.visible ?? false,
        set: (on) => teardownMinimap?.setVisible(on),
      },
      {
        kind: 'toggle', section: 'Display', group: 'Map and chat', defaultValue:true, label: 'Keep chat in view', visible: () => !hasChatStrip(),
        hint: 'Off: the messages fade when nobody talks.',
        get: chatStaysInView,
        set: (on) => { keepChatInView(on); if (teardownChat) teardownChat.presentation.setMode(teardownChat.presentation.mode); },
      },
      chatLevelsSetting,
      battleSideSetting(),
      {
        kind: 'action', section: 'Display', group: 'Map and chat', label: 'Put all windows back', visible: () => mouseComputer() && !shownPlan(),
        hint: 'Each window opens at its first place again.',
        getValue: () => movedWindows() ? movedWindows() + ' moved' : 'None moved',
        run: putWindowsBack,
      },
    ];
    settingsPane = createSettingsPane(settingsEntries, document.body, {
      buttonName: () => controller?.buttonName ?? null, facts: [soundSettings.nowPlaying, buildFact],
    });
    // ?metrics=1 (or 0) decides for this launch only, e.g. before reporting
    // a lag trace; otherwise the saved Show FPS and ping choice applies. A TV
    // relaunch replaces the launch flag (launchMetrics.ts).
    launchMetrics.enterGame();
    const withPad = () => controller !== null;
    const { discover, frags } = teardownCombatModes;
    stopArrivals?.();
    stopArrivals = discover ? watchArrivals(discover, () => ({ x: world.playerX, y: world.playerY, z: world.playerZ }),
      (point, call) => tellFound(point, discover.spanish, call), inSpanish) : null;
    let levelSeen = 0, outfitSeen = '';
    noticeOutfit = () => {
      const look = world.getCreature(world.playerCreatureId)?.outfit;
      // Invisible, or turned into a thing: not how the player looks.
      if (!look?.lookType) return;
      const { lookType, head, body, legs, feet, addons = 0, mount = 0 } = look, seen = { lookType, head, body, legs, feet, addons, mount };
      if (JSON.stringify(seen) === outfitSeen) return;
      outfitSeen = JSON.stringify(seen);
      login.characterSeen({ look: seen });
    };
    world.onSelfOutfit = noticeOutfit;
    teardownStats = bindStats(client, document.body, [
      { label: 'Backpack', group: 'character', icon: BAG, visible: phoneInventory, onSelect: () => { if (phoneInventory() && !controller?.padUsed) teardownInventory?.toggleBags(); else toggleInventory(); } },
      { label: 'Inventory', group: 'character', icon: CHARACTER, onSelect: toggleInventory },
      { label: 'Map', group: 'character', onSelect: () => openMap() },
      { label: 'Quest log', group: 'character', visible: () => questLog !== null, onSelect: () => questLog?.request() },
      { label: 'Frags', group: 'character', visible: () => !!frags?.offered, onSelect: () => frags?.open(world, () => controller?.buttonName ?? null) },
      { label: 'Discover', group: 'character', visible: () => !!discover?.offered, onSelect: () => discover && openDiscover(discover, () => controller?.buttonName ?? null, () => ({ x: world.playerX, y: world.playerY, level: teardownStats?.level ?? null })) },
      { label: 'Letters', group: 'character', mark: letters.mark, onSelect: letters.open },
      { label: 'Battle', group: 'panes', on: () => teardownBattle?.visible ?? false, onSelect: () => {
        teardownBattle?.setOpen(!teardownBattle.visible);
        controller?.paneToggled(teardownBattle?.visible ? () => teardownBattle?.setOpen(false) : null, false);
      } },
      { label: 'Close containers', group: 'panes', visible: withPad, onSelect: () => teardownContainers?.closeAll() },
      { label: 'Chat', group: 'people', onSelect: () => teardownChat?.presentation.openFromMenu() },
      { label: 'VIP', group: 'people', onSelect: () => teardownVip?.list.open() },
      // With a controller the page shows its buttons, otherwise the round ones on the screen.
      { label: 'Hotkeys', group: 'setup', onSelect: () => { if (controller?.padUsed) controller.showEditor(); else void touchHotkeys?.edit(); } },
      { label: 'Settings', group: 'setup', onSelect: () => settingsPane?.open() },
      { label: 'Full screen', group: 'setup', visible: () => !tvMode && fullScreen.supported && !fullScreen.on, onSelect: () => fullScreen.toggle() },
      { label: 'Leave full screen', group: 'setup', visible: () => !tvMode && fullScreen.on, onSelect: () => fullScreen.toggle() },
      {
        label: 'Changelog',
        group: 'game',
        onSelect: () => {
          // Page-lifetime, lazily created: it's informational, not
          // session state — no teardown needed on logout.
          changelogPane ??= createChangelogPane();
          changelogPane.open();
        },
      },
      {
        label: 'Log out',
        group: 'game',
        onSelect: () => {
          try {
            client.send(client.getProtocol().actions.buildLogout());
            touchHotkeys?.release();
            logoutIntent?.request();
          } catch (e) {
            debugConsole?.warn('[jamera] logout send failed:', e instanceof Error ? e.message : e);
          }
          // The server saves and closes; the disconnect flows through
          // onLeaveGame, which tears every per-session surface down. If it
          // refuses, frames keep arriving and logoutIntent lapses.
        },
      },
    ], stats => {
      if (stats.level !== levelSeen) { levelSeen = stats.level; login.characterSeen({ level: stats.level }); tellLevel(); }
      askVocation(world.playerCreatureId);
      noticeOutfit();
      letters.health(stats.health, stats.maxHealth);
      controller?.health(stats.health, stats.maxHealth); controller?.mana(stats.mana); teardownShop?.refresh();
    }, () => controller?.buttonName ?? null, close => controller?.paneToggled(close), {
      top: () => createCharacterCard({ name: character?.name ?? '', level: teardownStats?.level ?? null, vocation: loadVocation(characterHotkeys.owner),
        paint: canvas => {
          const look = world.getCreature(world.playerCreatureId)?.outfit;
          if (look) assetPipeline.withAtlas(canvas, atlas => drawPortrait(canvas, { ...look, mount: 0 }, atlas));
        } }),
      before: [
        { label: 'Look at yourself', onSelect: () => teardownInteractions?.lookAtSelf() },
        { label: 'Outfit', onSelect: () => outfits?.request() },
      ],
      after: fightingStyles.map(([fightMode, label, hint, picture], i) => ({
        label, hint, picture, heading: i ? undefined : 'How you fight',
        chosen: () => (teardownCombatModes?.modes.state.fightMode ?? 2) === fightMode, onSelect: () => teardownCombatModes?.update({ fightMode }),
      })),
    });
    const { isMonsterId, isNpcId } = client.getProtocol().creature;
    letters.enter({ world, hotkeys: characterHotkeys.words, fighting: () => teardownStatus?.bar.inFight ?? false,
      targetId: () => teardownCombat?.targetId ?? 0, interactions: () => teardownInteractions,
      padTarget: () => controller?.hintTarget ?? null, canLoot: () => controller?.canLoot ?? false,
      isRope: id => assetPipeline.objectRoles?.ropes?.has(id) === true,
      isMonster: isMonsterId, isNpc: isNpcId, isBody, itemName: itemKinds.nameOf, level: () => teardownStats?.level ?? null });
    playtest?.enterGame({
      world,
      chat: teardownChat,
      battleVisible: () => teardownBattle?.visible ?? false,
      combat: teardownCombat ?? undefined,
      metricsParam: launchMetrics.requested,
      metricsOverlayVisible: metricsOverlay !== null,
    });
    if (import.meta.env.DEV) {
      // Dev hook for E2E assertions on bubbles/messages.
      (window as unknown as { jameraChat: typeof teardownChat }).jameraChat = teardownChat;
    }
    ensurePixiApp().then(attachPixiApp).catch((err) => {
      recordFailure('Game renderer failed to start');
      debugConsole?.warn('[jamera] PIXI bootstrap failed:', err);
    });
    void mountRenderer(world, teardownChat.manager, client);
  },
});

checkLineOnReturn(() => login.client, () => { login.wake(); });

/** Takes everything of a session that is over off the page. `notice`: a controller's player is told that the game ended. */
function clearGame(notice = false): void {
  letGo?.();
  letGo = null;
  if (tvMode) window.dispatchEvent(new Event('tv-world-left'));
  musicWorld = null; // Back to the login screen's music.
  controller?.leave(notice);
  // The per-session surfaces: no live joystick and chat may float over the login screen.
  // The atlas waiter goes too — the game can be entered before the
  // atlas finishes building, and a still-armed waiter would otherwise
  // retain the dead session's world and bind a renderer for it over
  // the login screen when the build lands.
  assetPipeline.onAtlasReady(null);
  teardownMovement?.();
  teardownChat?.destroy();
  teardownChat = null;
  teardownStats?.destroy();
  teardownStats = null;
  itemDrag?.destroy();
  itemDrag = null;
  teardownInventory?.destroy();
  teardownInventory = null;
  teardownContainers?.destroy();
  teardownContainers = null;
  teardownShop?.destroy();
  teardownShop = null;
  // The renderer too: its container and tinted-outfit textures belong
  // to the dead session (mountRenderer also bumps the epoch on the
  // next login, but freeing GPU resources shouldn't wait for one).
  bindPadWorld = null;
  teardownRenderer?.();
  teardownRenderer = null;
  teardownInteractions?.destroy();
  teardownInteractions = null;
  teardownCombat?.destroy();
  teardownCombat = null;
  settingsPane?.destroy();
  settingsPane = null;
  closeMap();
  mapWalk?.stop();
  mapWalk = null;
  teardownMinimap?.destroy();
  teardownMinimap = null;
  teardownBattle?.destroy();
  teardownBattle = null;
  teardownVip?.destroy();
  teardownVip = null;
  quiver?.destroy(); quiver = null;
  outfits?.destroy(); outfits = null;
  questLog?.destroy(); questLog = null;
  choiceWindows?.destroy(); choiceWindows = null;
  letters.leave();
  touchHotkeys?.destroy();
  touchHotkeys = null;
  setHotkeyItems(null);
  teardownCombatModes = null;
  teardownStatus?.destroy();
  teardownStatus = null;
  teardownTextWindows?.destroy();
  teardownTextWindows = null;
  teardownTrade?.destroy();
  teardownTrade = null;
  screenWakeLock?.destroy();
  screenWakeLock = null;
  setMetricsVisible(false);
  // Page-lifetime pane, but it must not stay open over the re-shown
  // login screen after a logout/kick.
  changelogPane?.close();
}

/**
 * Lazy-init a PIXI Application, at the latest on the first in_game
 * transition. warmUpRenderer starts it earlier, when a login begins;
 * the canvas joins the page and the ticker starts only on game entry
 * (attachPixiApp), so the login screen never shows or paints it.
 *
 * Page-lifetime singleton (unlike GameWorld, which is per-session): the
 * GPU context is expensive to spin up and there's no reason to tear it
 * down between login attempts on the same tab.
 *
 * Cache the in-flight Promise (not just the resolved Application) so
 * concurrent callers — e.g. a fast disconnect + re-login that fires
 * `onEnterGame` again before the first WebGPU init resolves — share a
 * single bootstrap and we don't end up with two canvases stacked in
 * the DOM. If init throws we clear the promise so the next caller can
 * retry instead of permanently inheriting the failure.
 */
let pixiPromise: Promise<Application> | null = null;
let pixiApp: Application | null = null;
let pixiAttached = false;

/** After a reconnect the last picture of the world hides the empty canvas until the new session has its first one. */
let worldCover: HTMLCanvasElement | null = null;
let coverTimer: number | undefined;
const COVER_MS = 5000;
function coverWorld(): void {
  if (!pixiApp || !pixiAttached) return;
  window.clearTimeout(coverTimer);
  worldCover ??= lastPicture(pixiApp);
  coverTimer = window.setTimeout(uncoverWorld, COVER_MS);
}
function uncoverWorld(): void {
  window.clearTimeout(coverTimer);
  worldCover?.remove();
  worldCover = null;
}
function gameShown(): void {
  login.gameShown();
  uncoverWorld();
}

function ensurePixiApp(): Promise<Application> {
  if (pixiPromise) return pixiPromise;
  pixiPromise = (async () => {
    try {
      const app = new Application();
      await app.init({
        background: '#000000',
        // visualViewport is the actually-visible area on mobile (post
        // URL-bar / status-bar layout); innerWidth/Height as fallback.
        // bindViewportCover corrects it on attach (a login keyboard may
        // be open while this runs).
        width: window.visualViewport?.width ?? window.innerWidth,
        height: window.visualViewport?.height ?? window.innerHeight,
        antialias: false,
        // webOS 6 reports DPR 3 for its 1280×720 viewport, which made the
        // Mali-G31 fill a 3840×2160 buffer (22 fps in game vs 55 idle).
        // The TV compositor upscales a CSS-pixel buffer instead.
        resolution: tvMode ? 1 : window.devicePixelRatio,
        autoDensity: true,
        // Pixi documents WebGPU as experimental and recommends WebGL for
        // production. The iPhone trace also showed WebGPU render-target and
        // event-system error storms. Keep ?renderer=webgpu for explicit A/Bs.
        preference: rendererPreference,
        // attachPixiApp starts the ticker; until then nothing is shown.
        autoStart: false,
      });
      telemetry('renderer-ready', {
        renderer: app.renderer.name,
        preference: rendererPreference,
        resolution: app.renderer.resolution,
      });
      debugConsole?.info(`[jamera] PIXI canvas ready (${app.renderer.name})`);
      if (import.meta.env.DEV || import.meta.env.VITE_PERF_HOOKS === '1') {
        (window as unknown as { jameraPixi: Application }).jameraPixi = app;
      }
      pixiApp = app;
      return app;
    } catch (err) {
      pixiPromise = null;
      throw err;
    }
  })();
  return pixiPromise;
}

/**
 * Long-frame attribution (#690): while a span collector is installed
 * (playtest in metrics mode, which a TV relaunch can switch), bracket
 * Pixi's own render listener (UPDATE_PRIORITY.LOW) so its time counts as
 * `render`. Without one the ticker carries no extra listeners.
 */
function timePixiRender(app: Application): void {
  let span = -1;
  const begin = (): void => {
    spanEnd(span); // a render that threw last frame
    span = spanBegin('render');
  };
  const end = (): void => {
    spanEnd(span);
    span = -1;
  };
  watchFrameSpans((on) => {
    app.ticker.remove(begin);
    app.ticker.remove(end);
    if (!on) return;
    app.ticker.add(begin, null, UPDATE_PRIORITY.LOW + 1);
    app.ticker.add(end, null, UPDATE_PRIORITY.LOW - 1);
  });
}

/** Show the canvas and start rendering. Idempotent. */
function attachPixiApp(app: Application): Application {
  if (pixiAttached) return app;
  pixiAttached = true;
  // Pixi's autoDensity writes the CSS size that maps its HiDPI backing
  // buffer back to viewport pixels. Assigning cssText here used to erase
  // that width/height, so an iPhone DPR=3 canvas became three times wider
  // and taller than the screen and looked severely zoomed/cropped.
  app.canvas.style.position = 'fixed';
  app.canvas.style.left = '0';
  app.canvas.style.top = '0';
  app.canvas.style.zIndex = '0';
  document.body.appendChild(app.canvas);
  // Cover-zoom + debounced resize/orientation tracking; the app is a
  // page-lifetime singleton so the binding never needs tearing down.
  bindViewportCover(app, tvMode ? undefined : () => window.devicePixelRatio);
  timePixiRender(app);
  app.start();
  return app;
}

/**
 * Create the renderer and upload the sprite atlas before game entry.
 * Failures are left for game entry, which retries and reports them
 * (including the TV's WebGL error notice).
 */
function warmUpRenderer(): void {
  ensurePixiApp()
    .then(async (app) => {
      await assetPipeline.ready();
      const atlas = assetPipeline.atlas;
      if (atlas) uploadAtlasPages(app, atlas);
    })
    .catch(() => {});
}

let atlasUploadStarted = false;

/**
 * Upload the atlas pages to the GPU one task at a time. Pixi otherwise
 * uploads every page the first frame draws from in that frame: five
 * 16 MB pages were one ~350 ms task at 6× CPU throttle. A page the game
 * draws before its turn here is simply uploaded by that frame instead.
 */
function uploadAtlasPages(app: Application, atlas: SpriteAtlas): void {
  if (atlas.stream) return startSheetUploads(app, atlas.stream);
  if (atlasUploadStarted) return;
  const textures = app.renderer.texture as { initSource?: (source: TextureSource) => unknown };
  if (typeof textures.initSource !== 'function') return;
  atlasUploadStarted = true;
  const sources = [...atlas.atlasTextures.pages.values()].map((page) => page.source);
  const next = (): void => {
    const source = sources.shift();
    if (!source) return;
    const span = spanBegin('upload');
    try {
      if (!source.destroyed) textures.initSource?.(source);
    } finally {
      spanEnd(span);
    }
    if (sources.length > 0) window.setTimeout(next, ATLAS_PAGE_UPLOAD_GAP_MS);
  };
  window.setTimeout(next, ATLAS_PAGE_UPLOAD_GAP_MS);
}

/** Sprite sheets that load on demand reach the GPU as they arrive, a few per frame. */
function startSheetUploads(app: Application, stream: SpriteStream): void {
  if (sheetUploadsStarted) return;
  sheetUploadsStarted = true;
  const { renderer } = app;
  stream.startUploads((source) => renderer.texture.initSource(source));
  renderer.runners.contextChange.add({ contextChange: () => stream.contextRestored() });
}
let sheetUploadsStarted = false;

/** Who is in the world: the pictures of where that character stands are remembered under this name (#847). */
let placeOwner: PlaceOwner | null = null;
let placeTimer: number | undefined;
let stopArrivals: (() => void) | null = null;
/** Often enough for a TV that is switched off without logging out. */
const PLACE_SAVE_MS = 10_000;

function savePlacePicture(): void {
  const need = placeOwner ? assetPipeline.atlas?.stream?.pictureNeed() : null;
  if (placeOwner && need) rememberPlacePicture(placeOwner, need);
}
window.addEventListener('pagehide', savePlacePicture);

/**
 * Before the game connection opens: load what the place this character comes back to is drawn
 * from. With the connection the character stands in the world, so nothing may load after it.
 */
async function loadPlaceOf(character: CharacterInfo, report: (progress: string) => void, abandoned: () => boolean): Promise<void> {
  const stream = assetPipeline.atlas?.stream;
  const need = stream ? recallPlacePicture({ server: server.url, world: character.worldName, name: character.name }) : null;
  if (!stream || !need) return;
  try {
    // The pictures go to the GPU. If the renderer cannot start, entering the game says so.
    startSheetUploads(await ensurePixiApp(), stream);
  } catch {
    return;
  }
  if (!abandoned()) await loadPlacePicture(stream, need, report, abandoned);
}

/** Pause between atlas page uploads, so input and frames run in between. */
const ATLAS_PAGE_UPLOAD_GAP_MS = 16;

/**
 * Spin up a GameWorld and register its handlers on the client's
 * dispatcher so server map / creature packets land in a live state
 * object. **Data-binding only — nothing is rendered yet.** The
 * renderer that consumes this state is a separate follow-up PR.
 *
 * Always builds a fresh GameWorld per in_game transition: a disconnect
 * + re-login on the same page would otherwise reuse the previous
 * session's stale tile/creature state, AND we *want* the new
 * registration to land — `PacketDispatcher.on()` is a Map.set, so
 * overwriting the previous closure's handler is exactly the right
 * thing here.
 */
function bindGameWorld(client: GameClient): GameWorld {
  const world = new GameWorld(client.getProtocol());
  world.registerHandlers(client.getDispatcher());
  debugConsole?.info('[jamera] GameWorld bound to dispatcher');
  if (import.meta.env.DEV || import.meta.env.VITE_PERF_HOOKS === '1') {
    // Hook for DevTools and scripts/perf-scenes.ts, so we can inspect live tiles /
    // creatures / player position. Replaced on each re-login so the
    // reference always points at the live world.
    Object.assign(window, { jameraWorld: world, jameraClient: login.client, perfSpans: { createFrameSpans, setFrameSpans, FRAME_PHASES } });
  }
  return world;
}

/**
 * Coordinate the three async deps (PIXI, asset atlas, fresh GameWorld)
 * and invoke `bindRenderer` once all are ready. PIXI and the atlas are
 * page-lifetime singletons; the world is per-session. On re-login we
 * tear down the previous renderer first so the old session's container
 * doesn't leak into the new stage.
 *
 * Atlas may arrive before or after this mount runs:
 *   - Already cached (re-login): the pipeline fires the waiter immediately.
 *   - Still loading: register a one-shot callback that the asset-load
 *     path fires once the atlas finishes building.
 */
let teardownRenderer: (() => void) | null = null;
// Monotonic mount generation. Every mountRenderer call claims a new epoch;
// any continuation (post-await resume, queued atlas callback) belonging to
// an older epoch is stale and must not bind. Without this, a re-login during
// the `ensurePixiApp` await — or an atlas that finishes building between two
// mounts — can bind a dead session's world and leak its container.
let mountEpoch = 0;

async function mountRenderer(world: GameWorld, chatManager?: ChatManager, client?: GameClient): Promise<void> {
  const epoch = ++mountEpoch;
  if (tvMode) document.querySelector('.tv-render-error')?.remove();
  teardownRenderer?.();
  teardownRenderer = null;
  // Cancel a waiter queued by a previous session — its world is dead.
  assetPipeline.onAtlasReady(null);

  let app: Application;
  try {
    app = await ensurePixiApp();
  } catch (err) {
    if (tvMode && epoch === mountEpoch && client?.getState() === 'in_game') {
      const message = err instanceof Error ? err.message : String(err);
      const notice = document.createElement('p');
      notice.className = 'tv-render-error';
      notice.setAttribute('role', 'alert');
      notice.textContent = 'WebGL initialization failed. ' + message;
      document.body.appendChild(notice);
      window.dispatchEvent(new CustomEvent('tv-render-error', { detail: { name: err instanceof Error ? err.name : '' } }));
    }
    debugConsole?.warn('[jamera] renderer: PIXI not ready, aborting:', err instanceof Error ? err.message : err);
    return;
  }
  if (epoch !== mountEpoch) return; // superseded while awaiting PIXI
  attachPixiApp(app);

  const mount = (atlas: SpriteAtlas): void => {
    if (epoch !== mountEpoch) return; // stale atlas callback
    teardownRenderer?.(); // never stack two bindings
    teardownInteractions?.destroy();
    if (atlas.stream) {
      startSheetUploads(app, atlas.stream);
      atlas.stream.onFirstPicture = (ms) => { reportMetric('firstPicture', ms); gameShown(); savePlacePicture(); };
    } else requestAnimationFrame(gameShown);
    // Stack-order classification for 0x6A inserts (top vs down items).
    world.setDatIndex(atlas.datIndex);
    teardownInteractions = client
      ? bindInteractions(client, world, app, atlas.datIndex, {
        // Client-chosen window id for 0x82: the first free one, so a
        // second container opens beside the first instead of over it.
        nextContainerId: (target,exclusive) => teardownContainers ? teardownContainers.manager.nextFreeId(exclusive, isWornBackpackPosition(target.position), target.position) : null,
        onTookOffFloor: (itemId, tile) => teardownContainers?.manager.tookOffFloor(itemId, tile),
        walkOnTransitions: assetPipeline.walkOnTransitions ?? undefined,
        sceneryIds: assetPipeline.sceneryIds ?? undefined,
        floorChangeIds: assetPipeline.floorChangeIds ?? undefined,
        useableIds: assetPipeline.useableIds ?? undefined,
        moveableIds: assetPipeline.moveableIds ?? undefined,
        onDropBeside: (item, event) => { itemDrag?.fromFloor(item, event); },
        objectRoles: assetPipeline.objectRoles ?? undefined,
        onCreatureTap: (id) => teardownCombat?.clickOn(id),
        carried: () => teardownContainers && teardownInventory ? carriedThings(teardownContainers.manager, teardownInventory.items) : [],
        onMenu: (position, press) => { const host = menuHost(client, world); return host && openTileMenu(host, position, press, itemKinds.nameOf); },
        onPerson: (id, press) => { const host = menuHost(client, world); return host && openCreatureMenu(host, id, press); },
        onTalk: (id) => { const npc = world.getCreature(id); if (npc) menuHost(client, world)?.people?.talk({ id, name: npc.name }); },
        onMouseNote: createMouseNotes(text => teardownChat?.showGameMessage('statusSmall', text)),
        onNoWay: () => teardownChat?.showGameMessage('statusSmall', 'There is no way.'),
        onServerWalk: () => leaveRoute(selfPrewalk, performance.now()),
        onUseWith: () => teardownContainers?.noteUse(),
        onItemUse: letters.used, onRope: letters.roped,
        oneButton: tvMode,
        onTooLate: itemGone,
        onCannotThrow: () => teardownChat?.showGameMessage('statusSmall', 'You cannot throw there.'),
        creatureDrawnAt: liveCreatureDrawnAt,
        // The camera renders the predicted position; taps must decode
        // against it, not the confirmed tile a route runs ahead of
        // (Codex review, #305).
        getSelfRenderPos: selfMotionMode !== 'prewalk'
          ? undefined
          : () => prewalkStateAt(selfPrewalk, performance.now()),
        // Tap-to-walk: predict the whole 0x64 route — the server walks
        // it without per-step sends, so this is the only place the
        // prediction chain can learn it.
        onTapWalk: () => mapWalk?.stop(),
        onManualRoute: () => { teardownCombat?.stopFollowing(); if (teardownCombat?.targetId) teardownCombatModes?.manualRoute(); },
        serverTile: () => prewalkServerTile(selfPrewalk, performance.now()),
        onRouteSent: selfMotionMode !== 'prewalk' ? undefined : (route) => {
          beginRoute(
            selfPrewalk,
            { x: world.playerX, y: world.playerY, z: world.playerZ },
            loadedPart(world, route),
            performance.now(),
            (to, diagonal) => selfStepMsInto(world, to, diagonal),
          );
          // Same idle-start wake as onStepSent: a tap from a still
          // scene arms no rAF loop and gets no world change until the
          // first confirmation (Codex review, #305).
          world.onChange?.();
        },
      })
      : null;
    askVocation(world.playerCreatureId);
    if (client) bindHotkeyItems(client, world);
    const buttons = teardownCombatModes && teardownInteractions
      ? showCombatButtons(teardownCombatModes, world, teardownInteractions.containersOn, isBody, whatToLoot) : null;
    if (buttons) app.ticker.add(buttons.updateLoot);
    const unbindRenderer = bindRenderer(
      world, atlas, app, chatManager,
      selfMotionMode === 'prewalk' ? selfPrewalk : undefined,
      () => teardownCombat?.targetId ?? 0,
      client ? (root, selfMoving, nameplateOf) => {
        bindPadWorld = () => {
          if (!controller || !teardownInteractions || !teardownCombat || !teardownContainers) return;
          controller.mana(teardownStats?.mana ?? null);
          controller.bindChat(world,client.getProtocol().creature.isNpcId,
            listener => teardownChat?.manager.subscribe(msg => { if (!msg.own) listener(msg); }) ?? (() => {}),
            {isOpen: () => !!teardownShop?.manager.current, owner: () => teardownShop?.manager.current?.owner ?? null,
              hasOpened: name => teardownShop?.hasOpened(name) === true, close: () => teardownShop?.close()},
            names => teardownChat?.manager.setQuietSpeakers(names),
            name => teardownChat?.lastAnswer(name) ?? null);
          if (teardownInventory) {
            const interactions = teardownInteractions;
            controller.bindInventory({
              client, containers: teardownContainers.manager, equipment: teardownInventory.items, subscribeEquipment: teardownInventory.subscribeItems,
              player: () => ({x:world.playerX,y:world.playerY,z:world.playerZ}),
              ...itemKinds, isStackable: isStackableItem,
              armUseWith: from => interactions.armUseWith(from), useOnSelf: from => useOnSelf(world, from),
              renderThumb,
              capacity: () => teardownStats?.capacity ?? null,
              visibleTiles: () => visibleTileExtent(app.screen.width, app.screen.height, getPlayArea(app), app.stage.scale.x || 1),
            }, { isBody, leaveOut: ids => teardownContainers?.leaveOut(ids) });
          }
          if (teardownStats?.health != null) controller.health(teardownStats.health, teardownStats.maxHealth ?? 0);
          controller.bindWorld(root,world,teardownInteractions,client.getProtocol().creature.isMonsterId,teardownCombat,
            (id,itemId,thing) => controller?.expectContainer(id,itemId,thing), selfMoving, makePartyHost(client, world),
            client.getProtocol().creature.isPlayerId, id => assetPipeline.itemNames?.get(id) ?? null, isBody, nameplateOf, itemKinds.lootAction);
          if (teardownBattle) controller.bindBattle(teardownBattle, name => teardownChat?.manager.openPrivateChannel(name, true));
        };
        bindPadWorld();
      } : undefined,
      () => teardownCombat?.followId ?? 0,
      () => controller?.markedId ?? 0,
    );
    const hideProgress = atlas.stream && mountPictureProgress(atlas.stream);
    teardownRenderer = () => {
      if (buttons) { app.ticker.remove(buttons.updateLoot); buttons.destroy(); }
      hideProgress?.();
      unbindRenderer();
    };
    if (tvMode) window.dispatchEvent(new Event('tv-world-ready'));
    debugConsole?.info('[jamera] renderer bound to GameWorld');
  };

  // Fires immediately when the atlas is already cached (re-login).
  assetPipeline.onAtlasReady(mount);
}

/**
 * Page-lifetime asset pipeline (.dat / .spr / .otb → wire flags, OTB id
 * sets, sprite atlas). Assets don't change between re-logins, so the
 * expensive sprite-decode + GPU upload only runs once per tab.
 */
const assetPipeline = createAssetPipeline({
  assetsDir: activeVersion.assetsDir,
  datVersion: activeVersion.datVersion,
  sheetLimits: tvMode ? TV_SHEET_LIMITS : DESKTOP_SHEET_LIMITS,
});

function renderThumb(id: number, subType = 0) {
  const { atlas } = assetPipeline;
  if (atlas?.stream) return atlas.stream.thumbnail(id, subType);
  return atlas ? renderItemThumbnail(id, atlas.datIndex, atlas.layout, atlas.atlasPages, subType) : null;
}

const itemAttr = (id: number, name: DatAttr) => assetPipeline.atlas?.datIndex.get(id)?.attrs.get(name);

/** What the client knows about items, for every menu of an item. Until the atlas is there it knows nothing. */
const itemKinds: ItemKinds = {
  lootAction: id => itemAttr(id, DatAttr.Pickupable) === true && !(itemKinds.isContainer(id) && isBody(id))
    ? lootAction(teardownCombatModes?.lootList, id) : undefined,
  onItemUse: id => letters.used(id),
  isContainer: id => itemAttr(id, DatAttr.Container) === true || quiver?.isQuiver(id) === true,
  needsTarget: id => itemAttr(id, DatAttr.MultiUse) === true,
  useVerb: id => teardownInteractions?.useVerbOf(id) ?? null,
  wornIn: id => {
    const slot = itemAttr(id, DatAttr.Cloth);
    // 0 is a two-handed weapon: it goes in the weapon hand.
    const usual = typeof slot === 'number' && slot <= 10 ? slot || 6 : null;
    return quiver ? quiver.wornIn(id, usual) : usual;
  },
  nameOf: id => assetPipeline.itemNames?.get(id) ?? null,
};

const itemGone = (): void => teardownChat?.showGameMessage('statusSmall', 'That is no longer possible.');

/** Null when the files do not say. */
const isBody = (id: number): boolean | null => isBodyItem(itemAttr(id, DatAttr.LyingCorpse) === true, itemKinds.nameOf(id));

/** What the menus of tiles and creatures act on; null while the game is not up. */
function menuHost(client: GameClient, world: GameWorld): TileMenuHost | null {
  const interactions = teardownInteractions, combat = teardownCombat, chat = teardownChat, inventory = teardownInventory;
  if (!interactions || !combat || !chat || !inventory) return null;
  const protocol = client.getProtocol();
  const { isMonsterId, isNpcId, isPlayerId } = protocol.creature;
  return {
    world, interactions, combat, isMonster: isMonsterId, party: makePartyHost(client, world), lootAction: itemKinds.lootAction,
    people: {
      isNpc: isNpcId, isPlayer: isPlayerId,
      talk: ({ id, name }) => {
        const npc = world.getCreature(id);
        if (!npc || npc.z !== world.playerZ || Math.max(Math.abs(npc.x - world.playerX), Math.abs(npc.y - world.playerY)) > hearingOf(world).surely) {
          chat.showGameMessage('statusSmall', 'Move closer to talk to ' + name + '.');
          return;
        }
        chat.manager.addChannel(NPC_CHANNEL_ID, 'NPCs', true);
        chat.presentation.openQuick();
        tellNpc(chat.manager, protocol, packet => { client.send(packet); }, 'hi');
      },
      // Open at once, without asking the server: what is typed next must go nowhere else.
      message: name => { chat.manager.openPrivateChannel(name, true); chat.presentation.openQuick(true); },
      trade: (id, name) => { inventory.show(); interactions.armPartner(id, name, () => inventory.visible); },
    },
  };
}

/** What items on hotkeys (#465) need from the game. */
function bindHotkeyItems(client: GameClient, world: GameWorld): void {
  setHotkeyItems({
    kinds: itemKinds, notice: showPopup,
    assigned: () => letters.did('hotkey'),
    putOnHotkey: choices => {
      if (controller?.padUsed) controller.showEditor(undefined, choices);
      else void touchHotkeys?.edit(undefined, choices);
    },
    picture: renderThumb,
    holdsFluid: id => itemAttr(id, DatAttr.FluidContainer) === true,
    special: (id, count) => !!client.getProtocol().actions.useOnItself?.(id, count),
    carried: () => {
      if (!teardownContainers || !teardownInventory) return [];
      // An open body can contain another pile of the same potions. The hotkey cannot take those.
      const { shown, kept } = teardownContainers.manager;
      const list = shown.filter(bag => !bag.field && !bag.onFloor && !isBody(bag.itemId));
      return carriedThings({ list, kept }, teardownInventory.items);
    },
    openBags: () => {
      if (!teardownContainers) return 0;
      const { shown, kept } = teardownContainers.manager, bags = shown.filter(bag => !bag.field && !bag.onFloor);
      return bags.length + Number(!!kept && !bags.includes(kept));
    },
    use: item => {
      const interactions = teardownInteractions;
      if (interactions && client.getState() === 'in_game') pressHotkeyItem(item, {
        actions: client.getProtocol().actions, send: packet => { if (client.send(packet)) letters.used(item.id); }, interactions,
        selfId: world.playerCreatureId, targetId: item.how === 'target' ? teardownCombat?.fairTargetId ?? 0 : 0,
        notice: showPopup, noteUse: () => teardownContainers?.noteUse(),
      });
    },
  });
}

function useOnSelf(world: GameWorld, from: ThingRef): void {
  teardownInteractions?.armUseWith(from);
  teardownInteractions?.useWithCreature(world.playerCreatureId);
}

/**
 * Keep-alive + end-to-end send() smoke test. Tibia 7.6 servers expect
 * a periodic Ping (client opcode `0x1E`) and treat long silence as
 * disconnect. Running this also exercises `GameClient.send()` against
 * the real jamera server every 30s, surfacing any wire-path regression
 * via a thrown send error long before it would otherwise show up.
 */
const PING_INTERVAL_MS = 30_000;

// Module-scoped so a re-entry into `in_game` (e.g. after a disconnect +
// re-login) can clear the old timer before starting a new one.
let pingIntervalId: ReturnType<typeof setInterval> | null = null;

function startPingLoop(client: GameClient): void {
  // Replace any existing loop first — back-to-back in_game transitions
  // should never stack two timers, and after a disconnect the previous
  // timer would otherwise keep firing send() against a dead client.
  if (pingIntervalId !== null) {
    clearInterval(pingIntervalId);
    pingIntervalId = null;
  }

  const sendPing = () => {
    // Self-teardown when the client leaves in_game (disconnect path).
    // GameClient.send() would throw on the next tick anyway; clearing
    // here just prevents the every-30s warning spam.
    if (client.getState() !== 'in_game') {
      if (pingIntervalId !== null) {
        clearInterval(pingIntervalId);
        pingIntervalId = null;
      }
      return;
    }
    try {
      client.ping();
    } catch (err) {
      debugConsole?.warn('[jamera] ping failed:', (err as Error).message);
    }
  };

  sendPing();
  pingIntervalId = setInterval(sendPing, PING_INTERVAL_MS);
}

/** localStorage, or null where the browser refuses it. */
function deviceStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

/**
 * Coerce a `?clientVersion=` query param to a U16-range positive integer,
 * or `undefined` to fall back to the default. The wire field is a U16, so
 * values outside `[1, 65535]` would wrap on serialisation and produce a
 * server-side version mismatch with a confusing error instead of falling
 * back to the default. Also guards `Number("bad") === NaN`.
 */
function parseClientVersion(raw: string | null): number | undefined {
  if (raw === null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0 || n > 0xffff) return undefined;
  return n;
}

// Kick the asset load immediately (not on first in_game): the .dat drives
// wire-format parsing (item count bytes), so it should be ready long
// before a human finishes typing credentials. onEnterGame calls this
// again, which retries if this first attempt failed and no-ops otherwise.
assetPipeline.load();

/**
 * Movement input: joystick (coarse-pointer devices) + keyboard feed a
 * walk controller that does server-confirmed stepping. Re-login tears
 * the previous session's input down first — two controllers would
 * double-send steps for the same hold.
 */
let teardownMovement: (() => void) | null = null;

// Self pre-walk prediction chain. Page-lifetime like the renderer's other
// cross-binding state, but flushed on every session (re)bind and teardown
// so a dead session's predictions never render into a new one. Fed by the
// walk controller (sends), reconciled and drawn by the renderer.
const selfPrewalk = createPrewalk();
if (import.meta.env.DEV) {
  // Dev-only hook: e2e compares the predicted glides with the paced mock.
  (window as unknown as { jameraPrewalk: typeof selfPrewalk }).jameraPrewalk = selfPrewalk;
}

/**
 * The step duration the server will charge for a step entering `to`:
 * that tile's ground speed over the player's current speed, exactly as
 * Creature::getStepDuration computes it once the player stands there
 * (#450). Before the atlas is ready there is no ground attribute to read;
 * serverStepMs falls back to its default ground.
 */
function selfStepMsInto(
  world: GameWorld,
  to: { x: number; y: number; z: number },
  diagonal: boolean,
): number {
  const speed = world.getCreature(world.playerCreatureId)?.speed ?? 0;
  const groundId = world.getTile(to.x, to.y, to.z)?.items[0]?.id;
  const groundAttr = groundId !== undefined && assetPipeline.atlas
    ? assetPipeline.atlas.datIndex.get(groundId)?.attrs.get(DatAttr.Ground)
    : undefined;
  return serverStepMs(speed, typeof groundAttr === 'number' ? groundAttr : 0, diagonal,
    world.diagonalStepCost(world.playerCreatureId), world.stepBeatMs);
}

/**
 * Duration for the NEXT held-direction step, which leaves the prediction
 * chain's continuation tile — not the (older) confirmed position — and
 * is charged for the tile it enters. prewalkContinuation skips a route's
 * tail that the server has not begun, which beginStep is about to drop (Codex review, #305).
 */
function predictedSelfStepMs(world: GameWorld, dir: WalkDirection, now: number): number {
  const from = prewalkContinuation(selfPrewalk, now)
    ?? { x: world.playerX, y: world.playerY, z: world.playerZ };
  return selfStepMsInto(world, stepDestination(from, dir), dir >= 4);
}

function bindMovementInput(client: GameClient, world: GameWorld): void {
  teardownMovement?.();
  flushPrewalk(selfPrewalk);
  // A new session is a new link: its round trip is measured afresh.
  selfPrewalk.roundTrips = [];
  selfPrewalk.answers = [];

  let joystickDir: WalkDirection | null = null;
  // A push that began and ended between two looks at the input, as `takeTaps` of the keyboard.
  let joystickSeen = true, joystickTaps: WalkDirection[] = [];
  const joystick = createJoystick({ onChange: (dir) => {
    if (dir === null && !joystickSeen && joystickDir !== null) joystickTaps.push(joystickDir);
    joystickDir = dir;
    joystickSeen = false;
  } });
  const joystickQuery = window.matchMedia('(pointer: coarse)');
  const applyJoystickVisibility = (): void => {
    document.documentElement.classList.toggle('own-joystick', !tvMode && ownJoystick());
    // On a phone held sideways the chat has that corner while it is open.
    joystick.setVisible(showsJoystick() && !(phoneChatOpen() && !isUprightPhone() && !isBigScreen()));
  };
  applyJoystickVisibility();
  joystickQuery.addEventListener('change', applyJoystickVisibility);
  const stopPlayStyle = onPlayStyle(applyJoystickVisibility);
  const joystickEvents = [PHONE_CHAT_EVENT, 'resize', LAYOUT_EVENT];
  for (const name of joystickEvents) window.addEventListener(name, applyJoystickVisibility);

  const keyboard = createKeyboard({
    blocked: takesKeys,
    hotkey: event => !!characterHotkeys.keys.binding(placeOf(event)),
    onTurn: dir => client.send(client.getProtocol().movement.buildTurn(dir)),
  });
  const stopShortcuts = bindDesktopShortcuts(number => touchHotkeys?.key(number),
    () => teardownChat?.presentation.openQuick(true),
    () => {
      const chat = teardownChat?.manager;
      if (chat?.talk.partners.length) tellNpc(chat, client.getProtocol(), packet => client.send(packet), 'bye');
      else teardownCombat?.stopAll();
    },
    {
      press: (binding, held) => touchHotkeys?.press(binding, held),
      set: () => touchHotkeys?.set ?? 0,
      cooldown: binding => teardownCombat?.cooldownUntil(binding) ?? 0,
    });

  // Pre-walk: predict the step the packet will cause so the renderer
  // glides from the send instant instead of standing out the
  // confirmation round-trip (the level-1 step-pause-step stutter).
  // In playout mode the hook stays unset — no chain is ever seeded.
  const predictStep = selfMotionMode !== 'prewalk' ? undefined : (dir: WalkDirection, now: number): void => {
    beginStep(
      selfPrewalk,
      { x: world.playerX, y: world.playerY, z: world.playerZ },
      dir,
      now,
      predictedSelfStepMs(world, dir, now),
    );
    // Wake the renderer: starting from idle there is no armed rAF loop
    // and no world change until the confirmation — exactly the round
    // trip the prediction exists to hide (Codex review, #303). The
    // update pass sees the live chain and keeps itself armed.
    world.onChange?.();
  };
  readManualDirection = () => {
    if (closeLootPage || settingsPane?.el.classList.contains('open')) return null;
    return joystickDir ?? keyboard.heldDirection ?? (controller?.blocksMovement ? null : controller?.heldDirection ?? null);
  };
  const ahead = createSolidAhead(() => ({
    world, dat: assetPipeline.atlas?.datIndex, floorChangeIds: assetPipeline.floorChangeIds ?? undefined, now: performance.now(),
  }));
  const walker = createWalkController({
    client,
    world,
    getHeldDirection: () => {
      const dir = readManualDirection();
      joystickSeen = true;
      if (dir !== null) { mapWalk?.stop(); teardownCombat?.stopFollowing(); }
      teardownCombatModes?.manualDirection(dir !== null,!!teardownCombat?.targetId);
      playtest?.sampleHeld(dir, joystickDir !== null ? 'stick' : keyboard.heldDirection !== null ? 'key' : 'pad');
      return dir;
    },
    takeTaps: () => {
      const taps = keyboard.takeTaps();
      const padTaps = controller?.takeTaps() ?? [], stickTaps = joystickTaps;
      joystickTaps = [];
      if (closeLootPage || settingsPane?.el.classList.contains('open')) return [];
      const walked = (dir: WalkDirection, from: 'key' | 'stick' | 'pad') => {
        mapWalk?.stop();
        teardownCombat?.stopFollowing();
        teardownCombatModes?.manualDirection(true, !!teardownCombat?.targetId);
        playtest?.sampleHeld(dir, from);
      };
      for (const dir of taps) walked(dir, 'key');
      for (const dir of stickTaps) walked(dir, 'stick');
      taps.push(...stickTaps);
      if (controller?.blocksMovement) return taps;
      for (const dir of padTaps) walked(dir, 'pad');
      return [...taps, ...padTaps];
    },
    // Joystick and keyboard directions update on input events. The pad is mapped once per frame.
    canRepeat: dir => joystickDir !== null || keyboard.heldDirection !== null || !!controller?.stillHolding(dir),
    // A step into a tree or a wall is asked for but not drawn ahead: the server refuses it,
    // and the picture would step out and jump back (#849).
    onStepSent: (dir, now, solid) => {
      playtest?.stepSent();
      if (!solid) predictStep?.(dir, now);
      // The walk ends a tap-to-walk route on the server, drawn or not.
      else leaveRoute(selfPrewalk, now);
    },
    solidAhead: ahead.solid,
    fullPace: () => deviceSetting('fullPace'),
    carefulAt: ahead.careful,
    onLost: () => cancelPrewalk(selfPrewalk, performance.now()),
    onRefused: ahead.refused,
    facing: () => world.getCreature(world.playerCreatureId)?.direction,
    // Paces the first lookahead so a tap is one step (#449).
    stepMs: destination => selfStepMsInto(world, destination, false),
    diagonalCost: () => world.diagonalStepCost(world.playerCreatureId),
    onBlocked: playtest ? (gate) => playtest.walkBlocked(gate) : undefined,
  });
  // GameWorld snaps the facing on 0xB5; the controller flushes its
  // pipeline so a rejected step stops the walk instantly. The wire
  // direction pins the suppression to the direction that actually hit
  // the wall. The prediction chain drops its unconfirmed steps; a glide
  // the server already confirmed keeps playing, since 0xB5 also aborts
  // routes and a jump back would move the camera (#688 review).
  world.onCancelWalk = (dir) => {
    walker.cancel(dir as WalkDirection, teardownChat?.afterSmallStatus());
    cancelPrewalk(selfPrewalk, performance.now());
    mapWalk?.refused(); // Last: it may send a new route, with steps of its own to show.
  };

  teardownMovement = () => {
    world.onCancelWalk = null;
    flushPrewalk(selfPrewalk);
    walker.destroy();
    joystickQuery.removeEventListener('change', applyJoystickVisibility);
    stopPlayStyle();
    for (const name of joystickEvents) window.removeEventListener(name, applyJoystickVisibility);
    joystick.destroy();
    keyboard.destroy();
    stopShortcuts();
    readManualDirection = () => null;
    teardownMovement = null;
  };
}

// Per-session chat binding — replaced on re-login like the renderer and
// movement input, so a dead session's handlers never feed the UI.
let teardownChat: ChatBindingHandle | null = null;

// Per-session HUD/skills binding, replaced on re-login like the rest.
let teardownStats: StatsBindingHandle | null = null;

// Per-session inventory binding, replaced on re-login like the rest.
let teardownInventory: InventoryBindingHandle | null = null;

// Per-session container windows (wire state + pane), same lifecycle.
let teardownContainers: ContainerBindingHandle | null = null;

// Per-session npc shop window (wire state + pane), same lifecycle.
let teardownShop: ShopBindingHandle | null = null;

// Per-session canvas interactions (look/use), replaced with the renderer.
let teardownInteractions: InteractionsHandle | null = null;
let itemDrag: ReturnType<typeof bindDragItems> | null = null;

// Per-session combat controls (casting and attacking).
let readManualDirection: () => WalkDirection | null = () => null;
let teardownCombat: CombatBindingHandle | null = null;
let screenWakeLock: ScreenWakeLockHandle | null = null;
let teardownMinimap: MinimapBindingHandle | null = null;
let mapWalk: ReturnType<typeof createMapWalk> | null = null;
let mapScreen: MapScreen | null = null;
let openMapFor: ((memory: MapMemory) => MapScreen) | null = null;

function bindMapWalk(client: GameClient, world: GameWorld, memory: MapMemory): void {
  mapWalk?.stop();
  mapWalk = createMapWalk({
    world,
    ground: memory.ground,
    seen: memory.seen,
    send: route => teardownInteractions?.walkRoute(route),
    halt: () => client.send(client.getProtocol().movement.buildStopAutoWalk()),
    ready: memory.ready,
    load: memory.need,
    hold: on => memory.hold('walk', on),
    gaveUp: message => teardownChat?.showGameMessage('statusSmall', message),
  });
  openMapFor = memory => openMapScreen({
    memory,
    markers: openMarkers(hotkeyOwner?.id ?? ''),
    player: () => ({ x: world.playerX, y: world.playerY, z: world.playerZ }),
    walkTo: position => mapWalk?.start(position) ?? Promise.resolve(null),
    buttonName: () => padInput() ? controller?.buttonName ?? null : null,
    closed: () => { mapScreen = null; mapWalk?.forgetSearch(); },
  });
}
/** With a controller its own screen, otherwise the pane at the side. */
function toggleInventory(): void {
  if (controller?.padUsed) controller.showInventory(); else teardownInventory?.toggle();
}
/** The large map (#777): from the menu, with M, or by holding the touchpad. */
function openMap(): void {
  const memory = teardownMinimap?.memory;
  if (memory && !mapScreen) {
    mapScreen = openMapFor?.(memory) ?? null;
    if (mapScreen) letters.did('map');
  }
}
function closeMap(): boolean {
  if (!mapScreen) return false;
  mapScreen.close();
  return true;
}
/** The first steps of a route, up to ground that is not loaded yet: how long a step there takes is unknown. */
function loadedPart(world: GameWorld, route: WalkDirection[]): WalkDirection[] {
  let x = world.playerX, y = world.playerY;
  const end = route.findIndex(direction => {
    x += [0, 1, 0, -1, 1, 1, -1, -1][direction];
    y += [-1, 0, 1, 0, -1, 1, 1, -1][direction];
    return !world.getTile(x, y, world.playerZ);
  });
  return end < 0 ? route : route.slice(0, end);
}
const letters: Letters = createLetters({
  way: () => padInput() ? 'pad' : showsJoystick() ? 'touch' : 'keys',
  buttons: way => letterButtons(way, characterHotkeys.words, controller?.letterButtons ?? null),
  buttonName: () => padInput() ? controller?.buttonName ?? null : null,
  free: () => !document.hidden && !phoneChatOpen() && !paneOpen() && !takesKeys(document.activeElement) && !topSurface()
    && (!teardownBattle?.visible || !!shownPlan()) && !controller?.occupied && !teardownInteractions?.isArmed,
});
characterHotkeys.onLearned = letters.spellsCame;
let teardownBattle: BattleBindingHandle | null = null;
let teardownTextWindows: TextWindowBindingHandle | null = null;
let teardownTrade: TradeBindingHandle | null = null;
let quiver: QuiverHandle | null = null;
let outfits: ReturnType<typeof bindOutfits> | null = null;
let questLog: QuestLogHandle | null = null;
let choiceWindows: ReturnType<typeof bindChoiceWindows> | null = null;
let teardownVip: VipBindingHandle | null = null;
let touchHotkeys: TouchHotkeysBinding | null = null;
let teardownCombatModes: CombatModesBindingHandle | null = null;
let teardownStatus: StatusBindingHandle | null = null;
let metricsOverlay: MetricsOverlayHandle | null = null;
let metricsShown: 'all' | 'simple' | null = null;

function streamReadout(s: StreamStats): string {
  const mb = (bytes: number) => (bytes / 1048576).toFixed(1);
  return `sheets ${s.sheetsLoaded} loaded · ${mb(s.bytes)} MiB · ${s.failures} failed\n`
    + `gpu ${s.texturesResident} sheets (peak ${s.texturesPeak}) + ${mb(s.poseBytes)} MiB creatures · ${s.evictions} evicted\n`
    + `first picture ${s.firstPictureMs === null ? '…' : Math.round(s.firstPictureMs) + 'ms'}`;
}

function setMetricsVisible(on: boolean): void {
  // The player's own choice shows frame rate and ping; the launch flag shows every number, for tests.
  const wanted = !on ? null : launchMetrics.requested ? 'all' : 'simple';
  if (metricsOverlay && wanted !== metricsShown) {
    metricsOverlay.destroy();
    metricsOverlay = null;
  }
  metricsShown = wanted;
  watchLag(on);
  if (wanted === 'simple' && !metricsOverlay) {
    metricsOverlay = createSimpleMetrics();
    proxyProbe.sampleNow();
  } else if (wanted && !metricsOverlay) {
    metricsOverlay = createMetricsOverlay(document.body, tvMode || assetPipeline.atlas?.stream ? () => {
      const stream = assetPipeline.atlas?.stream;
      if (stream) return streamReadout(stream.stats);
      const pages = assetPipeline.atlas?.atlasPages;
      const bytes = pages ? Array.from(pages.values()).reduce((total, page) => total + page.byteLength, 0) : 0;
      const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      return `heap ${memory ? (memory.usedJSHeapSize / 1048576).toFixed(1) + ' MiB' : 'unavailable'}\natlas ${pages?.size ?? 0} pages · ${bytes / 1048576} MiB CPU`;
    } : undefined);
    // The probe's first sample lands at game-socket connect, before the
    // overlay (mounted on game enter) is listening; fetch one now rather
    // than leave the net line blank for a whole probe interval.
    proxyProbe.sampleNow();
  }
}
let changelogPane: ChangelogPaneHandle | null = null;
}
