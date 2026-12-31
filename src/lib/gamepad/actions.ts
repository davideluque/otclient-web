import { parseHotkey } from '../hotkey';

/** Stable binding IDs live alongside existing spell words in the 24 saved slots. */
export const namedActions = [
  {id:'action:use', action:'use', label:'Use'},
  {id:'action:attack', action:'next', label:'Attack'},
  {id:'action:battle', action:'battle', label:'Battle list'},
  {id:'action:tile-options', action:'tile-options', label:'Tile actions'},
  {id:'action:previous', action:'previous', label:'Previous target'},
  {id:'action:next', action:'next', label:'Next target'},
  {id:'action:stop', action:'stop', label:'Stop attacking'},
  {id:'action:chase', action:'chase', label:'Chase'},
  {id:'action:secure', action:'secure', label:'Secure mode'},
  {id:'action:fighting-style', action:'fighting-style', label:'Fighting style'},
  {id:'action:loot-nearby', action:'loot-nearby', label:'Loot nearby'},
  {id:'action:inventory', action:'inventory', label:'Inventory'},
  {id:'action:map', action:'map', label:'Map'},
  {id:'action:minimap-in', action:'minimap-in', label:'Zoom small map in'},
  {id:'action:minimap-out', action:'minimap-out', label:'Zoom small map out'},
  {id:'action:quick-chat', action:'quick-chat', label:'Quick phrases'},
  {id:'action:chat', action:'full-chat', label:'Chat'},
  {id:'action:next-set', action:'next-set', label:'Next set'},
  {id:'action:next-preset', action:'next-preset', label:'Next preset'},
  {id:'action:controls', action:'sheet', label:'Hotkeys'},
] as const;
export type NamedAction = typeof namedActions[number]['action'];

export function namedAction(binding: string) {
  return binding.startsWith('action:') ? namedActions.find(entry => entry.id === binding) : undefined;
}

export function bindingLabel(binding: string): string {
  return namedAction(binding)?.label ?? parseHotkey(binding).label;
}
