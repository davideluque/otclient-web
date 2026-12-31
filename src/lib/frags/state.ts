import type { OutputPacket } from '../net/common/OutputPacket';

export interface Frags {
  skull?: 'White' | 'Red' | 'Black';
  seconds: number;
  day: number;
  dayLimit: number;
  week: number;
  weekLimit: number;
  month: number;
  monthLimit: number;
  redDays: number;
  blackDays: number;
  kills: { ago: number; name: string }[];
}

export interface FragsProtocol {
  build(): OutputPacket;
  parse(text: string): 'offer' | 'later' | Frags | undefined;
}

const periods = [
  { name: 'day', title: 'Last 24 hours', seconds: 86400 },
  { name: 'week', title: 'Last 7 days', seconds: 604800 },
  { name: 'month', title: 'Last 30 days', seconds: 2592000 },
] as const;

/** Keep the server's totals, even when only the newest 100 names fit in the answer. */
export function countFrags(answer: Frags, elapsed: number) {
  const { skull } = answer;
  const target = skull === 'Black' ? undefined : skull === 'Red' ? 'black' : 'red';
  const rows = periods.map(({ name, title, seconds }) => {
    const limit = answer[`${name}Limit` as const] * (target === 'red' ? 1 : 2);
    let count = answer[name], next: number | undefined;
    for (const { ago } of answer.kills) {
      if (ago >= seconds) continue;
      const left = seconds - ago - elapsed;
      if (left <= 0) count = Math.max(0, count - 1);
      else next = left; // Newest first.
    }
    return { title, count, limit, next, left: Math.max(0, limit - count) };
  });
  const kills = answer.kills.map(({ name, ago }) => ({
    name, ago: ago + elapsed,
    counts: periods.filter(p => ago + elapsed < p.seconds).map(p => p.name).join(', '),
  })).filter(kill => kill.counts);
  return { skull, seconds: Math.max(0, answer.seconds - elapsed), target, rows, kills };
}

export function duration(seconds: number, round = Math.floor): string {
  if (seconds < 60) return 'less than a minute';
  const [size, unit]: [number, string] = seconds >= 86400 ? [86400, 'day'] : seconds >= 3600 ? [3600, 'hour'] : [60, 'minute'];
  const n = round(seconds / size);
  return n + ' ' + unit + (n === 1 ? '' : 's');
}
