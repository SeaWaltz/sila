// 从随手写的中文里认出时间。
// parseTime('明天下午三点开会', now) → { start, end, phrase, due, repeat }，认不出返回 null。

const DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const NUM = '(?:\\d{1,4}|[零〇一二两三四五六七八九十]{1,3})';
const DOW = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0, 末: 6 };
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function toNumber(s) {
  if (/^\d+$/.test(s)) return +s;
  if (s.includes('十')) {
    const [a, b] = s.split('十');
    return (a ? DIGIT[a] : 1) * 10 + (b ? DIGIT[b] : 0);
  }
  return [...s].reduce((n, c) => n * 10 + DIGIT[c], 0);
}

const PERIOD = '凌晨|清晨|清早|一早|早上|早晨|上午|中午|下午|傍晚|晚上|夜里|半夜|午夜|早|晚';
const PERIOD_HOUR = {
  凌晨: 1, 清晨: 7, 清早: 7, 一早: 8, 早上: 8, 早晨: 8, 早: 8, 上午: 10, 中午: 12,
  下午: 15, 傍晚: 18, 晚上: 20, 晚: 20, 夜里: 22, 半夜: 24, 午夜: 24,
};
// “三点建议”“以下几点”里的“点”不是钟点
const NOT_CLOCK = '(?!\\s*(?:建议|意见|原因|问题|要求|内容|注意|理由|想法|体会|感想|说明|好处|坏处|不同|儿|点|\\d))';
const NOT_DAY_NO = '(?!\\s*(?:线|楼|门|店|院|机|桌|室|位|仓|柜|球|电池|车|馆|厅|口|字|选手|文件|码))';

const CLOCK = `(?:(?<h>${NUM})\\s*(?:[:：](?<m1>[0-5]\\d)(?!\\d)|[点點时](?!间|候|代|尚|常|刻)(?:(?<half>半)|(?<quarter>[一三])刻|(?<m2>[0-5]?\\d|[零〇一二三四五]?十[一二三四五六七八九]?|[零〇][一二三四五六七八九])(?:分(?!钟)|(?!\\d|[个块元斤号月天次人份]))|整|钟)?${NOT_CLOCK}))`;
const TIME = `(?:(?<p>${PERIOD})\\s*(?:的\\s*)?${CLOCK}?|${CLOCK.replace(/\?<(\w+)>/g, '?<$1x>')})`;
const DATE = [
  '(?<rel>大后天|后天|明天|明日|今天|今日|今(?=早|晚)|明(?=早|晚))',
  '(?<wp>下下个?|下个?|这个?|本)?(?:周|星期|礼拜)(?<wd>[一二三四五六日天末])(?![年月天])',
  '(?:(?<y>20\\d\\d)\\s*[年\\-/.])\\s*(?<mo1>\\d{1,2})\\s*[月\\-/.]\\s*(?<d1>\\d{1,2})[日号]?',
  `(?<mo2>${NUM})月(?<d2>${NUM})[日号]?(?!\\d)`,
  `(?<nm>下个?月|这个?月|本月)?(?<d3>${NUM})[日号]${NOT_DAY_NO}`,
  '(?<nmEnd>下个?月|这个?月|本)?月底',
  '(?<nextWeek>下个?(?:周|星期|礼拜))',
  '(?<nextMonth>下个月)',
].join('|');
const REPEAT = [
  '每(?:天|日)',
  '每(?=早|晚)',
  '(?:每个?)?工作日(?:每天)?',
  '每个?(?:周|星期|礼拜)(?<rw>[一二三四五六日天末](?:[、,，和]?(?:周|星期)?[一二三四五六日天末])*)',
  `每个?月(?<rd>${NUM})[日号]`,
  `每年(?<ry>${NUM})月(?<ryd>${NUM})[日号]?`,
].join('|');

const RE_EVERY = new RegExp(`每隔?(?<n>${NUM}|半)?个?(?<u>分钟|小时|钟头)`, 'g');
const RE_REPEAT = new RegExp(`(?:${REPEAT})\\s*(?:的\\s*)?${TIME}?`, 'g');
const RE_AFTER = new RegExp(`(?:(?<n>${NUM})|(?<halfOnly>半))\\s*(?<ge>个)?(?<halfMid>半)?(?<u>秒钟?|分钟?|小时|钟头|天|周|星期|礼拜|月)(?<halfEnd>半)?\\s*(?:之后|以后|过后|后)(?!天)`, 'g');
const RE_DATE = new RegExp(`(?:${DATE})\\s*[,，]?\\s*(?:的\\s*)?${TIME}?`, 'g');
const RE_CLOCK = new RegExp(TIME, 'g');

function clockOf(g) {
  const h = g.h ?? g.hx;
  const p = g.p;
  if (h === undefined && !p) return null;
  if (h === undefined) return { hour: PERIOD_HOUR[p], min: 0, fixed: true };
  let hour = toNumber(h);
  const m1 = g.m1 ?? g.m1x;
  const m2 = g.m2 ?? g.m2x;
  const q = g.quarter ?? g.quarterx;
  const min = m1 ? +m1 : (g.half ?? g.halfx) ? 30 : q ? (q === '一' ? 15 : 45) : m2 ? toNumber(m2) : 0;
  if (hour > 24 || min > 59) return null;
  let fixed = hour > 12 || hour === 0 || /^0\d/.test(h);
  if (p) {
    fixed = true;
    if (/下午|傍晚/.test(p) && hour < 12) hour += 12;
    else if (p === '中午' && hour < 4) hour += 12;
    else if (/晚|夜/.test(p)) {
      if (hour === 12) hour = 24;
      else if (hour < 5) hour += 24; // 晚上一点，说的是后半夜
      else if (hour < 12) hour += 12;
    } else if (p === '凌晨' && hour === 12) hour = 0;
  }
  return { hour, min, fixed };
}

// ── 时区 ──
// “钟面”是一个 Date，它的 getUTC… 读出来就是选定时区里的年月日时分；“日子”是钟面上的零点。
// 真正的时刻只在 at() 里换算，所以别处不用管时差和夏令时。
let zone = null; // null：跟着电脑
let face = null;
/** 选时区。认不出的当作没选 */
export function setZone(id) {
  zone = null;
  if (!id) return;
  try {
    face = new Intl.DateTimeFormat('en-US', { timeZone: id, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    zone = id;
  } catch { /* 系统不认识这个名字 */ }
}
export const zoneId = () => zone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;
function offset(t) {
  if (!zone) return -new Date(t).getTimezoneOffset() * MIN;
  const p = {};
  for (const { type, value } of face.formatToParts(t)) p[type] = +value;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
}
const wall = (t) => new Date(+t + offset(+t));
/** 钟面 → 时刻。拨钟时重复的那一小时取前一次，跳过的那一小时往后顺 */
function moment(w) {
  const before = offset(w - DAY);
  const after = offset(w + DAY);
  for (const o of [before, after]) if (offset(w - o) === o) return w - o;
  return w - before;
}
const date = (y, m, d) => new Date(Date.UTC(y, m, d));
const startOfDay = (t) => { const d = wall(t); d.setUTCHours(0, 0, 0, 0); return d; };
const at = (day, hour, min = 0) => moment(+day + hour * HOUR + min * MIN);
const addDays = (day, n) => new Date(+day + n * DAY);
const validDate = (y, m, d) => { const x = date(y, m - 1, d); return x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? x : null; };

/** t 那天往后数 plus 天的几点 */
export const dayAt = (t, plus, hour, min = 0) => at(addDays(startOfDay(t), plus), hour, min);
export const hourOf = (t) => wall(t).getUTCHours();
/** 「Thu Dec 24 2026」，用来记今天说过没有 */
export const dayKey = (t) => { const [w, d, m, y] = wall(t).toUTCString().split(/,? /); return `${w} ${m} ${d} ${y}`; };
export const today = (t) => { const d = wall(t); return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日　周${'日一二三四五六'[d.getUTCDay()]}`; };
/** 和时间输入框来回换：「2026-12-24T15:00」 */
export const toField = (t) => wall(t).toISOString().slice(0, 16);
export const fromField = (s) => moment(Date.parse(`${s}Z`));

/** 只写了“3点”，没说上午下午：挑一个合理的 */
function settle(day, clock, now, isToday) {
  if (!clock) return null;
  const { hour, min, fixed } = clock;
  if (fixed) return at(day, hour, min);
  if (isToday) {
    for (const h of [hour, hour + 12]) {
      const t = at(day, h, min);
      if (t > now && h >= 6) return t;
    }
    return at(day, hour, min);
  }
  return at(day, hour >= 1 && hour <= 5 ? hour + 12 : hour, min);
}

function resolveDate(g, now) {
  const today = startOfDay(now);
  const clock = clockOf(g);
  const pick = (day) => settle(day, clock, now, +day === +today) ?? at(day, 9);

  if (g.rel) {
    const n = { 今天: 0, 今日: 0, 今: 0, 明天: 1, 明日: 1, 明: 1, 后天: 2, 大后天: 3 }[g.rel];
    const day = addDays(today, n);
    if (n === 0 && !clock) return at(day, 18) - now > 30 * MIN ? at(day, 18) : now + HOUR;
    return pick(day);
  }
  if (g.wd) {
    const dow = DOW[g.wd];
    const monday = addDays(today, -((today.getUTCDay() + 6) % 7));
    const inWeek = (dow + 6) % 7;
    if (g.wp) {
      const weeks = g.wp.startsWith('下下') ? 2 : g.wp.startsWith('下') ? 1 : 0;
      return pick(addDays(monday, inWeek + weeks * 7));
    }
    const day = addDays(monday, inWeek);
    const t = pick(day);
    return t > now ? t : pick(addDays(day, 7));
  }
  if (g.y) { const d = validDate(+g.y, +g.mo1, +g.d1); return d && pick(d); }
  if (g.mo2) {
    const y = today.getUTCFullYear();
    const mo = toNumber(g.mo2);
    const dd = toNumber(g.d2);
    const d = validDate(y, mo, dd);
    if (d && pick(d) > now) return pick(d);
    if (d && now - pick(d) < 60 * DAY) return null; // 刚过去不久的日期，多半是在记事
    const next = validDate(y + 1, mo, dd);
    return next && pick(next);
  }
  if (g.d3) {
    const dd = toNumber(g.d3);
    const offset = g.nm?.startsWith('下') ? 1 : 0;
    const y = today.getUTCFullYear();
    const m = today.getUTCMonth() + 1;
    const d = validDate(y, m + offset, dd) ?? (offset && m === 12 ? validDate(y + 1, 1, dd) : null);
    if (d && pick(d) > now) return pick(d);
    if (g.nm) return null;
    const next = m === 12 ? validDate(y + 1, 1, dd) : validDate(y, m + 1, dd);
    return next && pick(next);
  }
  if (g.nextWeek) return pick(addDays(today, 7 - ((today.getUTCDay() + 6) % 7)));
  if (g.nextMonth) return pick(date(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
  // 剩下的是“月底”
  const plus = g.nmEnd?.startsWith('下') ? 2 : 1;
  return pick(date(today.getUTCFullYear(), today.getUTCMonth() + plus, 0));
}

function resolveAfter(g, now) {
  const n = g.halfOnly ? 0.5 : toNumber(g.n) + (g.halfMid || g.halfEnd ? 0.5 : 0);
  if (!n) return null;
  const u = g.u;
  if (u.startsWith('秒')) return now + n * 1000;
  if (u.startsWith('分')) return now + n * MIN;
  if (u === '小时' || u === '钟头') return now + n * HOUR;
  if (u === '天') return n % 1 ? now + n * DAY : at(addDays(startOfDay(now), n), 9);
  if (u === '月') {
    if (!g.ge) return null;
    if (n % 1) return at(addDays(startOfDay(now), Math.round(n * 30)), 9);
    const d = wall(now);
    const last = date(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0).getUTCDate();
    return at(date(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), last)), 9);
  }
  return at(addDays(startOfDay(now), Math.round(n * 7)), 9);
}

function resolveRepeat(m) {
  const g = m.groups;
  const c = clockOf(g);
  let hour = c?.hour ?? 9;
  const min = c?.min ?? 0;
  if (c && !c.fixed && hour >= 1 && hour <= 5) hour += 12;
  hour %= 24;
  if (g.rw) return { kind: 'week', days: [...new Set([...g.rw].filter((x) => x in DOW).map((x) => DOW[x]))].sort(), hour, min };
  if (g.rd) return { kind: 'month', day: toNumber(g.rd), hour, min };
  if (g.ry) return { kind: 'year', month: toNumber(g.ry), day: toNumber(g.ryd), hour, min };
  if (m[0].includes('工作日')) return { kind: 'week', days: [1, 2, 3, 4, 5], hour, min };
  return { kind: 'day', hour, min };
}

/** 重复提醒的下一次时间（严格晚于 after） */
export function nextOccurrence(r, after) {
  if (r.kind === 'every') return after + r.ms;
  const base = startOfDay(after);
  for (let i = 0; i < 366 * 5; i++) {
    const d = addDays(base, i);
    const last = date(d.getUTCFullYear(), d.getUTCMonth() + 1, 0).getUTCDate();
    const hit =
      r.kind === 'day' ? true
      : r.kind === 'week' ? r.days.includes(d.getUTCDay())
      : r.kind === 'month' ? d.getUTCDate() === Math.min(r.day, last)
      : d.getUTCMonth() + 1 === r.month && d.getUTCDate() === Math.min(r.day, last);
    if (hit && at(d, r.hour, r.min) > after) return at(d, r.hour, r.min);
  }
  return null;
}

export function parseTime(text, now = Date.now()) {
  const found = [];
  const add = (m, due, repeat = null) => {
    if (!due || due <= now) return;
    const phrase = m[0].replace(/[\s,，的]+$/, '');
    found.push({ start: m.index, end: m.index + phrase.length, phrase, due, repeat });
  };

  for (const m of text.matchAll(RE_EVERY)) {
    const unit = m.groups.u === '分钟' ? MIN : HOUR;
    const n = m.groups.n === '半' ? 0.5 : m.groups.n ? toNumber(m.groups.n) : 1;
    const ms = n * unit;
    if (ms >= MIN) add(m, now + ms, { kind: 'every', ms });
  }
  for (const m of text.matchAll(RE_REPEAT)) {
    const repeat = resolveRepeat(m);
    add(m, nextOccurrence(repeat, now), repeat);
  }
  for (const m of text.matchAll(RE_AFTER)) add(m, resolveAfter(m.groups, now));
  for (const m of text.matchAll(RE_DATE)) {
    if (/[每上]$/.test(text.slice(0, m.index))) continue; // “上周五”是过去的事
    add(m, resolveDate(m.groups, now));
  }
  for (const m of text.matchAll(RE_CLOCK)) {
    const g = m.groups;
    const h = g.h ?? g.hx;
    if (!h) { // 单独一个“早”“晚”不算，“下午”“晚上”才算
      if (g.p.length < 2 || /^(半夜|午夜|夜里|一早)$/.test(g.p)) continue;
    } else if (!g.p) {
      const before = text.slice(0, m.index);
      const chinese = !/\d/.test(h);
      const precise = /[半刻整钟分:：]|点[\d零〇一二三四五十]/.test(m[0]);
      if (/[\d.:：第]$/.test(before)) continue;
      if (chinese && !precise && (h === '一' || /[有这那以下上前几第买快慢早晚多少差]$/.test(before))) continue;
      if (/[时時]/.test(m[0]) && !/分/.test(m[0]) && chinese) continue; // “一时”“四时”
    }
    const clock = clockOf(g);
    if (!clock) continue;
    const today = startOfDay(now);
    let due = settle(today, clock, now, true);
    if (due <= now) due = settle(addDays(today, 1), clock, now, false);
    add(m, due);
  }

  // 最靠前的优先；同一处，认得更完整的优先
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const best = found[0];
  if (!best) return null;
  // “今天”后面隔几个字才写“下午三点”：把钟点补给日期
  if (!best.repeat && /(天|日|号|[一二三四五六末])$/.test(best.phrase) && !/后$/.test(best.phrase)) {
    const later = found.find((f) => f.start >= best.end && f.start - best.end <= 12 && !f.repeat
      && /[点點:：]/.test(f.phrase) && !/[天日号周]/.test(f.phrase) && !/\n/.test(text.slice(best.end, f.start)));
    if (later) {
      const joined = parseTime(best.phrase + later.phrase, now);
      if (joined) return { ...best, due: joined.due, phrase: `${best.phrase}…${later.phrase}`, also: [later.start, later.end] };
    }
  }
  return best;
}

const pad = (n) => String(n).padStart(2, '0');
export const hhmm = (t) => { const d = wall(t); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
export const dayDiff = (a, b) => Math.round((startOfDay(a) - startOfDay(b)) / DAY);

export function formatDue(t, now = Date.now()) {
  const n = dayDiff(t, now);
  const d = wall(t);
  const names = { '-1': '昨天', 0: '今天', 1: '明天', 2: '后天' };
  const day = names[n]
    ?? (n > 0 && n < 7 ? `周${'日一二三四五六'[d.getUTCDay()]}`
      : `${d.getUTCFullYear() === wall(now).getUTCFullYear() ? '' : `${d.getUTCFullYear()}年`}${d.getUTCMonth() + 1}月${d.getUTCDate()}日`);
  return `${day} ${hhmm(t)}`;
}

export function formatRepeat(r) {
  const t = `${pad(r.hour ?? 0)}:${pad(r.min ?? 0)}`;
  if (r.kind === 'every') return r.ms % HOUR ? `每 ${Math.round(r.ms / MIN)} 分钟` : r.ms === HOUR ? '每小时' : `每 ${r.ms / HOUR} 小时`;
  if (r.kind === 'day') return `每天 ${t}`;
  if (r.kind === 'month') return `每月 ${r.day} 日 ${t}`;
  if (r.kind === 'year') return `每年 ${r.month} 月 ${r.day} 日 ${t}`;
  if (r.days.join() === '1,2,3,4,5') return `工作日 ${t}`;
  return `每周${[...r.days].sort((a, b) => (a || 7) - (b || 7)).map((d) => '日一二三四五六'[d]).join('')} ${t}`;
}

/**
 * 换了时区以后，写好的事该是什么时候：写的几点还是几点，“10 分钟后”这类不动。
 * from 是原来的时区。返回新的时刻；不用改就返回原来的
 */
export function rezone(n, from, now = Date.now()) {
  const to = zone;
  const within = (z, f) => { setZone(z); try { return f(); } finally { setZone(to); } };
  if (!n.due || n.ringing || n.due <= now || n.due % MIN || n.repeat?.kind === 'every') return n.due;
  if (n.repeat) return nextOccurrence(n.repeat, now);
  const read = () => parseTime(n.text, n.createdAt)?.due;
  if (n.dueMode === 'auto' && within(from, read) === n.due) { // 从字里认出来的：就当写的时候已经是新时区，重新认一遍
    const due = read();
    if (due > now) return due;
  }
  const due = fromField(within(from, () => toField(n.due)));
  return due > now ? due : n.due; // 换过去已经过点的，留着原来那一刻
}
