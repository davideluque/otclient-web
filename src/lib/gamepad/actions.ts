/** Stable binding IDs live alongside existing spell words in the 24 saved slots. */
export const namedActions = [
  {id:'action:interact', action:'interact', label:'Interact with tile'},
  {id:'action:tile-options', action:'tile-options', label:'Tile actions'},
  {id:'action:next', action:'next', label:'Target next monster'},
  {id:'action:stop', action:'stop', label:'Stop attacking'},
] as const;

export function namedAction(binding: string) {
  return binding.startsWith('action:') ? namedActions.find(entry => entry.id === binding) : undefined;
}

export function bindingLabel(binding: string): string {
  return namedAction(binding)?.label ?? binding;
}
