/** Half of the bodies carry no mark in the game's files; there the name tells. Containers only. */
const BODY_NAME = /\b(dead|slain|lifeless|remains|corpse|carcass|cadaver|ashes|dust|residue|dissolved|skin)\b/i;
/** Whether a container is a body; null when the files do not say (7.6 has no names). */
export const isBodyItem = (marked: boolean, name: string | null): boolean | null => marked || (name ? BODY_NAME.test(name) : null);
