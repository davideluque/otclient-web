import type { ChangelogEntry } from '..';

export default {
  date: '2026-12-23',
  text: 'Server messages no longer appear twice. Game messages (what you see, level and skill advances, warnings, "Sorry, not possible.") show only in the middle of the screen and no longer push what people said out of the chat preview on the left or add to the unread count; console messages show only on the left. Everything except short refusals is still in the full chat.',
} satisfies ChangelogEntry;
