// Settings wording for controller options. Outside gamepad/ and without imports, so the
// game screen can explain controller options without loading the controller code.
// Button names come from the controller in use (gamepad/buttonNames.ts), never written here.

type ButtonName = (button: 'l1' | 'l2' | 'r1' | 'l3' | 'r3' | 'cross' | 'circle' | 'options' | 'create') => string;

/**
 * What Classic sticks changes, in the words a player uses. It follows
 * defaultGestures (gamepad/gestures.ts) for both states; the tests hold it to that.
 */
export function classicSticksHint(name: ButtonName): string {
  const r3 = name('r3'), l3 = name('l3');
  return 'Off, best for most: ' + r3 + ' uses what is in front of you and ' + l3 + ' targets. ' +
    'On: ' + r3 + ' targets and ' + l3 + ' stops attacking; ' + r3 + ' no longer opens doors.';
}

/** Leave loot on damage: the two pane buttons go back to their spells. */
export function leaveLootHint(name: ButtonName): string {
  return 'If you are hit while looting, ' + name('cross') + ' and ' + name('circle') + ' go back to casting spells.';
}

/** The NPC shop window's controller legend (#694): move, switch Buy / Sell, choose an amount, close. */
export function shopLegendHint(name: ButtonName): string {
  return 'D-pad Move · ' + name('l1') + ' Buy · ' + name('r1') + ' Sell · ' + name('cross') + ' Amount · ' + name('circle') + ' Close';
}

/** The HUD line while a container has focus (#699): the two spell buttons now act on it. */
export function lootFocusHint(name: ButtonName): string {
  return name('cross') + ' and ' + name('circle') + ' act on the container, not spells';
}

/** A spell set with nothing assigned (#695): where to fill it. */
export function emptySetHint(name: ButtonName): string {
  return 'No spells here yet. ' + name('options') + ' → Controller spells';
}

/** The one-time tip (#695): more spells sit behind the left shoulder and trigger. */
export function spellSetsTip(name: ButtonName): string {
  return 'Hold ' + name('l1') + ' or ' + name('l2') + ' (or both) for more spells. ' + name('create') + ' shows the full layout.';
}
