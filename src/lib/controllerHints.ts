// Settings wording for controller options. Outside gamepad/ and without imports, so the
// game screen can explain controller options without loading the controller code.

/** Default names of the stick clicks; a controller may name them differently. */
const stickNames = {l3: 'L3', r3: 'R3'};

/**
 * What Classic sticks changes, in the words a player uses. It follows
 * defaultGestures (gestures.ts) for both states; the tests hold it to that.
 */
export function classicSticksHint(name: (button: 'l3' | 'r3') => string = button => stickNames[button]): string {
  const r3 = name('r3'), l3 = name('l3');
  return 'Off, best for most: ' + r3 + ' uses what is in front of you and ' + l3 + ' targets. ' +
    'On: ' + r3 + ' targets and ' + l3 + ' stops attacking; ' + r3 + ' no longer opens doors.';
}
