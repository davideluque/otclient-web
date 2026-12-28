import type { WirePosition } from '../net/common/types';
import type { Explained, ExplainedSettingsEntry, SettingsFact, SettingsSlider, SettingsToggle } from '../settingsPane';
import { percentOf } from '../loudness';
import { createSoundOutput, volumeKnown } from './soundOutput';
import { hidePopup, showPopup } from '../ui/popup';
import type { startMusic } from '../audio/player';

const key = 'otclient.audio';
const defaultVolume = percentOf(.12);
/** On the login page most people click or type by themselves in this time. */
const TIME_TO_SIGN_IN_MS = 4000;

export function bindSoundSettings(tv: boolean, position: () => WirePosition | null, world: () => string, refresh = () => {},
  controller: boolean | (() => boolean) = tv) {
  const values = {music: defaultVolume, effects: 0, mute: false};
  const validVolume = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (saved && typeof saved.mute === 'boolean' && validVolume(saved.music) && validVolume(saved.effects)) {
      values.music = saved.music;
      values.effects = saved.effects;
      values.mute = saved.mute;
    }
  } catch { /* Device settings can be unavailable. */ }
  let player: ReturnType<typeof startMusic> | null = null;
  let pending: ReturnType<typeof createSoundOutput> | undefined;
  let generation = 0;
  let disposed = false;
  /** The browser wants a click or a key first. */
  let waits = false;
  /** What the player was told to do about it, once per visit. */
  let told = '';
  let telling: ReturnType<typeof setTimeout> | undefined;

  // A press on a controller does not count for every browser, so it is not named here.
  const howToStart = () => tv ? 'Press OK on the remote to start the music.'
    : matchMedia('(pointer: coarse)').matches ? 'Tap once to start the music.' : 'Click once or press a key to start the music.';
  /** Each try calls it with false, and a refusal with true right after. */
  function asked(blocked: boolean) {
    clearTimeout(telling);
    if (!blocked) return;
    if (!waits) { waits = true; refresh(); }
    if (told) return;
    telling = setTimeout(() => {
      if (document.hidden) return; // The player tries again when the page comes back.
      told = howToStart();
      const line = document.querySelector('.login-music');
      const place = line?.getBoundingClientRect();
      if (!line || !place?.height || place.bottom > innerHeight) { showPopup(told, {ms: 8000}); return; }
      line.textContent = told;
      line.classList.add('shown');
      for (const press of ['pointerdown', 'keydown']) addEventListener(press, hideLine, true);
    }, position() ? 0 : TIME_TO_SIGN_IN_MS);
  }
  /** The first press is all it asks for, also while the music still loads. */
  function hideLine() {
    for (const press of ['pointerdown', 'keydown']) removeEventListener(press, hideLine, true);
    document.querySelector('.login-music')?.classList.remove('shown');
  }
  function waitsNoMore() {
    waits = false;
    clearTimeout(telling);
    hideLine();
    if (told && document.querySelector('.gp-popup')?.textContent === told) hidePopup();
  }

  /** The track being heard, or nothing. */
  let credit = '';
  const nowPlaying: SettingsFact = {section: 'Sound', text: () => credit ? 'Now playing: ' + credit : waits ? howToStart() : 'No music'};
  function showCredit(text: string) {
    credit = text;
    if (text) waitsNoMore();
    refresh();
  }
  function stop() {
    player?.destroy();
    player = null;
    pending?.destroy();
    pending = undefined;
    credit = '';
    waitsNoMore();
  }
  async function update(gesture = false) {
    const epoch = ++generation;
    if (!values.music || values.mute) {
      stop();
      return;
    }
    if (player) {
      player.refreshVolume();
      return;
    }
    try {
      if (gesture && !pending) pending = createSoundOutput(true);
      const [{startMusic}] = await Promise.all([import('../audio/player'), volumeKnown]);
      if (!disposed && epoch === generation) {
        player = startMusic(position, () => values.music, world, showCredit, controller, pending, asked);
        pending = undefined;
      }
    } catch {
      if (epoch === generation) stop();
    }
  }
  function save() {
    try { localStorage.setItem(key, JSON.stringify(values)); } catch { /* Session settings still apply. */ }
    void update(true);
  }
  const volume: Explained<SettingsSlider> = {
    kind: 'slider', section: 'Sound', group: 'Music', label: 'Music volume', min: 0, max: 100, unit: '%', defaultValue: defaultVolume, obvious: true,
    get: () => values.music,
    // Who moves it wants to hear it, so it also switches the music on.
    set(value) { values.music = value; if (value) values.mute = false; save(); },
  };
  /** The login page offers it too. */
  const music: Explained<SettingsToggle> = {
    kind: 'toggle', section: 'Sound', group: 'Music', label: 'Play music', defaultValue: true,
    hint: 'It changes with the place you are in.',
    get: () => !values.mute,
    set(enabled) { values.mute = !enabled; save(); },
  };
  const entries: ExplainedSettingsEntry[] = [
    music,
    volume,
    {
      kind: 'slider', section: 'Sound', group: 'Sound effects', label: 'Effects volume', min: 0, max: 100, unit: '%', defaultValue: 0,
      hint: 'How loud the sound effects are.',
      visible: () => false, // Nothing uses it yet; the sound effects show it again (#822).
      get: () => values.effects,
      set(value) { values.effects = value; save(); },
    },
  ];
  void update();
  return {entries, music, nowPlaying, destroy() { disposed = true; generation++; stop(); }};
}
