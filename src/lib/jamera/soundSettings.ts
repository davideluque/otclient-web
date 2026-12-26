import type { WirePosition } from '../net/common/types';
import type { Explained, ExplainedSettingsEntry, SettingsFact, SettingsSlider, SettingsToggle } from '../settingsPane';
import { createSoundOutput, volumeKnown } from './soundOutput';
import { showStorageNotice } from '../storageNotice';
import type { startMusic } from '../audio/player';

const key = 'jamera.audio.v1';
const defaultVolume = 12;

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
  let toldToPress = false;

  function askForPress() {
    // The login screen asks for a press anyway, and that one starts the music.
    if (toldToPress || !position()) return;
    toldToPress = true;
    showStorageNotice(tv ? 'Press OK on the remote to start the music.' : 'Tap or press a key to start the music.');
  }

  /** The track being heard, or nothing. */
  let credit = '';
  const nowPlaying: SettingsFact = {section: 'Sound', text: () => credit ? 'Now playing: ' + credit : 'No music'};
  function showCredit(text: string) {
    credit = text;
    refresh();
  }
  function stop() {
    player?.destroy();
    player = null;
    pending?.destroy();
    pending = undefined;
    credit = '';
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
        player = startMusic(position, () => values.music, world, showCredit, controller, pending, askForPress);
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
