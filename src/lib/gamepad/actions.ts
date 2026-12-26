import { parseHotkey } from '../hotkey';

/** Stable binding IDs live alongside existing spell words in the 24 saved slots. */
export const namedActions = [
  {id:'action:interact', action:'interact', label:'Climb, attack, interact'},
  {id:'action:tile-options', action:'tile-options', label:'Tile actions'},
  {id:'action:previous', action:'previous', label:'Previous target'},
  {id:'action:next', action:'next', label:'Next target'},
  {id:'action:stop', action:'stop', label:'Stop attacking'},
  {id:'action:inventory', action:'inventory', label:'Inventory'},
  {id:'action:map', action:'map', label:'Map'},
  {id:'action:quick-chat', action:'quick-chat', label:'Quick phrases'},
  {id:'action:chat', action:'full-chat', label:'Chat'},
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
