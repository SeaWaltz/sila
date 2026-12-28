// 办完过多少：给“统计”用。日子都是 time.js 里的“日子”（那天零点，当一个数用）。
import { dayDiff, dayName, dayOf } from './time.js';
import { homeOf } from './pages.js';
import { DAY } from './agenda.js';

export const WEEKS = 4;
/** 一周从周一算起 */
export const monday = (day) => day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;
const middle = (list) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)] : null);

/**
 * notes：现在有的全部。tally：文件已经清掉的，只剩件数，{ '2026-12-27': { 纸的编号: 几件 } }。
 * page：只看哪张纸，不写就全看
 */
export function count({ notes, tally = {}, pages = [], page = null, now = Date.now() }) {
  const mine = (id) => page === null || homeOf({ page: id }, pages) === page;
  const done = notes.filter((n) => (n.status === 'done' || n.status === 'torn') && !n.dropped && !n.demo && mine(n.page))
    .map((n) => ({ n, at: n.doneAt ?? n.tornAt })).sort((a, b) => a.at - b.at);
  const days = new Map(); // 日子 → { n: 几件, list: 其中还在的 }
  const on = (day) => { if (!days.has(day)) days.set(day, { n: 0, list: [] }); return days.get(day); };
  for (const x of done) { const d = on(dayOf(x.at)); d.n++; d.list.push(x.n); }
  for (const [key, by] of Object.entries(tally)) {
    const day = Date.parse(key);
    if (Number.isNaN(day)) continue;
    for (const [id, n] of Object.entries(by ?? {})) if (n > 0 && mine(id)) on(day).n += n;
  }
  const sum = (from, to) => { let n = 0; for (const [day, d] of days) if (day >= from && day <= to) n += d.n; return n; };

  const today = dayOf(now);
  const first = monday(today);
  const all = Array.from({ length: WEEKS * 7 }, (_, i) => { const day = first - (WEEKS - 1) * 7 * DAY + i * DAY; return { day, n: 0, list: [], ...days.get(day) }; });
  const late = done.filter((x) => dayOf(x.at) === today - 7 * DAY && x.at > now - 7 * DAY).length; // 上周的今天，比现在还晚的不算
  let run = 0;
  for (let day = days.has(today) ? today : today - DAY; days.has(day); day -= DAY) run++; // 今天还没办的，先看到昨天
  const recent = done.filter(({ n, at }) => dayOf(at) >= all[0].day && !n.from && !n.repeat && n.createdAt <= at).map(({ n, at }) => at - n.createdAt);
  const [oldest] = notes.filter((n) => n.status === 'desk' && !(n.due > now) && mine(n.page) && dayDiff(now, n.createdAt) >= 3).sort((a, b) => a.createdAt - b.createdAt);
  const best = all.reduce((a, b) => (b.n && b.n >= a.n ? b : a), { n: 0 });
  return {
    today, first,
    total: sum(-Infinity, Infinity), since: days.size ? Math.min(...days.keys()) : null,
    week: { n: sum(first, today), list: done.filter((x) => dayOf(x.at) >= first).map((x) => x.n) },
    before: sum(first - 7 * DAY, today - 7 * DAY) - late, // 上周到这时候
    last: { n: sum(first - 7 * DAY, first - DAY), list: done.filter((x) => dayOf(x.at) >= first - 7 * DAY && dayOf(x.at) < first).map((x) => x.n) },
    days: all,
    weeks: Array.from({ length: WEEKS }, (_, i) => { const from = all[i * 7].day; return { from, n: sum(from, from + 6 * DAY) }; }),
    best: best.n > 1 ? best : null,
    run: run > 2 ? run : 0,
    pace: recent.length > 2 ? middle(recent) : null, // 从写下到办完，一半的事不超过这么久
    oldest: oldest ? { n: oldest, days: dayDiff(now, oldest.createdAt) } : null,
  };
}

/** 说一段时间有多长：不到 1 小时、5 小时、3 天 */
export function span(ms) {
  const hours = ms / 3600e3;
  if (hours < 1) return '不到 1 小时';
  return hours < 24 ? `${Math.round(hours)} 小时` : `${Math.round(hours / 24)} 天`;
}

/** 一周办完的写成一段字，贴进周报用。from 是那周的周一 */
export function report(list, from, to, name = '') {
  const short = (day) => dayName(day).split('　')[0];
  const by = new Map();
  for (const n of list) { const day = dayOf(n.doneAt ?? n.tornAt); by.set(day, [...(by.get(day) ?? []), n]); }
  const line = (n) => `- ${n.text.trim().replace(/\s*\n\s*/g, '，')}`;
  return [`${name}${short(from)}到${short(to)}，办完 ${list.length} 件`, ...[...by].sort(([a], [b]) => a - b).map(([day, of]) => [dayName(day).replace('　', ' '), ...of.map(line)].join('\n'))].join('\n\n');
}
