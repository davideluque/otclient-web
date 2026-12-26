// Part of the page itself, which looks for a first touch before any controller support is loaded.

/** Chrome announces a controller when a stick is more than half way. Drift stays below that. */
const HALF_WAY = .5;
/**
 * Whether the left and the right stick are pushed. Known only for the standard
 * layout: elsewhere an axis can be a trigger or a hat.
 */
export const pushedSticks = (pad: Gamepad): [boolean, boolean] => {
  const pushed = (x: number) => pad.mapping === 'standard' && Math.max(Math.abs(pad.axes[x] ?? 0), Math.abs(pad.axes[x + 1] ?? 0)) > HALF_WAY;
  return [pushed(0), pushed(2)];
};
/** Whether the player touches this controller right now. */
export const inUse = (pad: Gamepad | null): boolean => !!pad
  && (pad.buttons.some(b => b.value > .5 || b.pressed && !b.value) || pushedSticks(pad).some(Boolean));
