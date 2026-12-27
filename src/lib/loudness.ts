/**
 * An ear hears half as loud at about a third of the strength (10 dB less), so
 * "50%" must be .316 and not .5. The exponent is what gives exactly that.
 */
const EXPONENT = Math.log(10 ** -.5) / Math.log(.5);

/** The strength of the sound, 0 to 1, for a volume in percent. */
export const strengthOf = (percent: number): number => (Math.max(0, Math.min(100, percent)) / 100) ** EXPONENT;
/** The volume in percent that sounds as loud as this strength. */
export const percentOf = (strength: number): number => Math.round(100 * Math.max(0, Math.min(1, strength)) ** (1 / EXPONENT));
