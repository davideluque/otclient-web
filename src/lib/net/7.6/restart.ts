/** Only a timed restart warning. A save, a cancellation or a time of day gives no restart deadline. */
const RESTART = /^(?:the )?server (?:restart|restarts|will restart) in ([1-9]\d*|[a-z]+) (minutes?|seconds?)[.!]?(?:\s+(?:please go to a safe place\.|log out now!))?$/;
const NUMBERS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

export function restartSeconds(text: string): number | undefined {
  const match = RESTART.exec(text.trim().toLowerCase());
  if (!match) return;
  const amount = Number(match[1]) || NUMBERS.indexOf(match[1]);
  const seconds = amount * (match[2].startsWith('minute') ? 60 : 1);
  if (seconds > 0 && Number.isSafeInteger(seconds * 1000 + Date.now())) return seconds;
}
