import type { WirePosition } from '../net/common/types';
import type { Explained, ExplainedSettingsEntry, SettingsSlider } from '../settingsPane';
import { createSoundOutput } from './soundOutput';
import { showStorageNotice } from '../storageNotice';
import { createEffects } from '../audio/effects';
import type { startMusic } from '../audio/player';

const key = 'jamera.audio.v1';
const defaultVolume = 12;

export function bindSoundSettings(tv: boolean, position: () => WirePosition, world: string, refresh = () => {},
  controller: boolean | (() => boolean) = tv) {
  // Quiet on a TV, silent on a phone until the player wants them.
  const defaultEffects = tv ? 40 : 0;
  const values = {music: defaultVolume, effects: defaultEffects, mute: !tv, sounds: 1};
  const validVolume = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (saved && typeof saved.mute === 'boolean' && validVolume(saved.music) && validVolume(saved.effects)) {
      values.music = saved.music;
      // Before there were effects (#822) the slider had no use and saved 0 by itself.
      if (saved.sounds || saved.effects) values.effects = saved.effects;
      values.mute = saved.mute;
    }
  } catch { /* Device settings can be unavailable. */ }
  const effects = createEffects(() => values.effects);
  let player: ReturnType<typeof startMusic> | null = null;
  let pending: ReturnType<typeof createSoundOutput> | undefined;
  let generation = 0;
  let disposed = false;
  let toldToPress = false;

  function askForPress() {
    if (toldToPress) return;
    toldToPress = true;
    showStorageNotice(tv ? 'Press OK on the remote to start the music.' : 'Tap or press a key to start the music.');
  }

  function showCredit(text: string) {
    volume.hint = 'Now playing: ' + text;
    refresh();
  }
  function stop() {
    player?.destroy();
    player = null;
    pending?.destroy();
    pending = undefined;
    volume.hint = undefined;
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
      const {startMusic} = await import('../audio/player');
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
    kind: 'slider', section: 'Sound', label: 'Music volume', min: 0, max: 100, unit: '%', defaultValue: defaultVolume, obvious: true,
    get: () => values.music,
    set(value) { values.music = value; save(); },
  };
  const entries: ExplainedSettingsEntry[] = [
    {
      kind: 'toggle', section: 'Sound', label: 'Music', defaultValue: tv,
      hint: 'Music follows you between towns, the wilderness and dungeons.',
      get: () => !values.mute,
      set(enabled) { values.mute = !enabled; save(); },
    },
    volume,
    {
      kind: 'slider', section: 'Sound', label: 'Effects volume', min: 0, max: 100, unit: '%', defaultValue: defaultEffects,
      hint: 'Short, quiet sounds for hits, healing, spells, loot and a new level. 0% turns them off.',
      get: () => values.effects,
      set(value) { values.effects = value; save(); effects.play('loot'); }, // Hear how loud it is.
    },
  ];
  void update();
  return {entries, effects, destroy() { disposed = true; generation++; stop(); effects.destroy(); }};
}
