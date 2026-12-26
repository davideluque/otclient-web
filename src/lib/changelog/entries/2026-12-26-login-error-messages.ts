import type { ChangelogEntry } from '..';

export default {
  date: '2026-12-26',
  text: 'With a wrong account name or password, the login page on Canary now says so and waits for you. Before, it said that it cannot reach the server and kept trying. After too many tries, the message also tells you how long to wait.',
} satisfies ChangelogEntry;
