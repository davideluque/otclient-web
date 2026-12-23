import type { ChangelogEntry } from '..';

export default {
  date: '2026-12-23',
  text: 'Monsters, NPCs and other players walk tile by tile at their real speed, also when the connection stutters: late steps are played one after the other instead of in one dash, and diagonal steps of monsters take as long as on the server. A tap hits a creature where you see it.',
} satisfies ChangelogEntry;
