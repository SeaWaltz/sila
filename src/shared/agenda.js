// 哪一天有什么事：给日历用。日子都是 time.js 里的“日子”（那天零点，当一个数用）。
import { dayOf, falls, minuteOf } from './time.js';

export const DAY = 24 * 3600e3;

/**
 * 从 from 到 to（都算上）→ Map（日子 → [{ n, how }]）
 * how：due 这天到点；again 重复的事，以后轮到的那几次；done 这天办完的
 */
export function agenda(notes, from, to) {
  const out = new Map();
  const add = (day, n, how) => {
    if (day < from || day > to) return;
    if (!out.has(day)) out.set(day, []);
    out.get(day).push({ n, how });
  };
  for (const n of notes) {
    if (n.status === 'desk' || n.status === 'waiting') {
      if (!n.due) continue;
      const first = dayOf(n.due);
      add(first, n, n.status === 'desk' ? 'due' : 'again');
      if (n.repeat) for (let d = Math.max(first + DAY, from); d <= to; d += DAY) if (falls(n.repeat, d)) add(d, n, 'again');
    } else if ((n.status === 'done' || n.status === 'torn') && !n.dropped) add(dayOf(n.doneAt ?? n.tornAt), n, 'done');
  }
  const clock = ({ n, how }) => (how === 'done' ? n.doneAt ?? n.tornAt : how === 'due' || !n.repeat ? minuteOf(n.due) : n.repeat.span?.[0] ?? n.repeat.hour * 60 + n.repeat.min);
  for (const list of out.values()) list.sort((a, b) => (a.how === 'done') - (b.how === 'done') || clock(a) - clock(b));
  return out;
}

/** 一个月的格子：从周一排起，头尾补齐整周。y 年 m 月，m 从 0 数起，超了自动进位 */
export function monthDays(y, m) {
  const first = Date.UTC(y, m, 1);
  const last = Date.UTC(y, m + 1, 0);
  const from = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY;
  const to = last + ((7 - new Date(last).getUTCDay()) % 7) * DAY;
  return Array.from({ length: (to - from) / DAY + 1 }, (_, i) => from + i * DAY);
}
