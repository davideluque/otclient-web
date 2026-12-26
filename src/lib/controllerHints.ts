// Settings wording for controller options. Outside gamepad/ and without imports, so the
// game screen can explain controller options without loading the controller code.
// Button names come from the controller in use (gamepad/buttonNames.ts), never written here.

type ButtonName = (button: 'l1' | 'l2' | 'r1' | 'l3' | 'r3' | 'cross' | 'circle' | 'square' | 'triangle' | 'options' | 'create') => string;

/**
 * What "{r3} picks the target" does as it is now. It follows defaultGestures
 * (gamepad/gestures.ts) for both states; the tests hold it to that.
 * Settings draws `{r3}` as the button of the pad in use.
 */
export const stickTargetHint = (on: boolean): string => on
  ? '{r3} targets the next monster, {l3} stops attacking.'
  : '{r3} attacks the nearest monster or uses what is in front of you, {l3} targets the next monster.';

/** A spell set with nothing assigned (#695): where to fill it. */
export function emptySetHint(name: ButtonName): string {
  return 'No hotkeys here yet. ' + name('options') + ' → Hotkeys';
}

/** The one-time tip in the first fight. Null when no button picks the next target. */
export const attackTip = (next: string | undefined): string | null => next ? (next.startsWith('Hold ') ? '' : 'Press ') + next + ' to attack the nearest monster.' : null;

/** The one-time tip (#695): more spells sit behind the left shoulder and trigger. */
export function spellSetsTip(name: ButtonName, controls: string | undefined): string {
  const sets = 'Hold ' + name('l1') + ', ' + name('l2') + ' or both for more hotkeys. ';
  if (!controls) return sets + 'Go to Settings → Controller → View controls.';
  return sets + controls + (controls.startsWith('Hold ') ? ' for all controls.' : ' shows all controls.');
}
