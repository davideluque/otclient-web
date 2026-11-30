import type { WirePosition } from '../net/common/types';
import type { SettingsEntry } from '../settingsPane';
import type { startMusic } from '../audio/player';

const key = 'jamera.audio.v1';
export function bindSoundSettings(tv:boolean, position:() => WirePosition, world:string) {
  const values = {music:tv ? 12 : 0,effects:0,mute:false};
  const valid = (value:unknown):value is number => typeof value === 'number' && Number.isFinite(value) && value>=0 && value<=100;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (saved && typeof saved.mute === 'boolean' && valid(saved.music) && valid(saved.effects)) Object.assign(values,saved);
  } catch { /* Device settings can be unavailable. */ }
  let player: ReturnType<typeof startMusic> | null = null;
  let attribution = 'Music credits appear here during playback.';
  function showCredit(text:string) {
    attribution = text;
    const row = entries.find(entry => entry.label === 'Music volume');
    if (row) row.hint = text;
  }
  let generation = 0;
  let disposed = false;
  async function update() {
    const epoch = ++generation;
    if (!values.music || values.mute) { player?.destroy(); player = null; return; }
    if (player) { player.refreshVolume(); return; }
    try {
      const {startMusic} = await import('../audio/player');
      if (!disposed && epoch === generation) player = startMusic(position,() => values.music,world,showCredit);
    } catch { /* The game can run without the optional media module. */ }
  }
  function save() {
    try { localStorage.setItem(key,JSON.stringify(values)); } catch { /* Session settings still apply. */ }
    void update();
  }
  const entries:SettingsEntry[] = [
    {kind:'toggle',label:'Mute audio',get:()=>values.mute,set: v => {values.mute=v;save();}},
    {kind:'slider',label:'Music volume',min:0,max:100,unit:'%',hint:attribution,
      get:()=>values.music,set:v=>{values.music=v;save();}},
    {kind:'slider',label:'Effects volume',min:0,max:100,unit:'%',get:()=>values.effects,set:v=>{values.effects=v;save();}},
  ];
  void update();
  return {entries, destroy() {disposed = true; generation++; player?.destroy(); player=null;}};
}
