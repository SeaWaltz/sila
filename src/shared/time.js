// 从随手写的中文里认出时间。
// parseTime('明天下午三点开会', now) → { start, end, phrase, due, repeat }，认不出返回 null。

import { withoutLinks } from './text.js';

const DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const NUM = '(?:\\d{1,4}|[零〇一二两三四五六七八九十]{1,3})';
const DOW = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0, 末: 6 };
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function toNumber(s) {
  if (/^\d+(?:\.\d+)?$/.test(s)) return +s;
  if (s.includes('十')) {
    const [a, b] = s.split('十');
    return (a ? DIGIT[a] : 1) * 10 + (b ? DIGIT[b] : 0);
  }
  return [...s].reduce((n, c) => n * 10 + DIGIT[c], 0);
}
/** “两三天”“三五个”是个大概数，不是 23、35。last：取后一个，不然取前一个 */
const about = (s, last) => toNumber(/^[一二两三四五六七八九]{2,}$/.test(s) ? s.at(last ? -1 : 0) : s);

const PERIOD = '(?:(?:早上|早晨|中午|晚上|早|晚)\\s*)?(?:(?<!午)[临入]?睡觉?前(?!故事)|下班[前后]|[早中午晚][饭餐][前后])|凌晨|清晨|清早|一早|早上|早晨|上午(?!茶)|中午|下午(?!茶)|傍晚|晚上|夜里|半夜|午夜|早|晚';
const PERIOD_HOUR = {
  凌晨: 1, 清晨: 7, 清早: 7, 一早: 8, 早上: 8, 早晨: 8, 早: 8, 上午: 10, 中午: 12,
  下午: 15, 傍晚: 18, 晚上: 20, 晚: 20, 夜里: 22, 半夜: 24, 午夜: 24,
  早饭前: 7, 早饭后: 8, 午饭前: 11.5, 午饭后: 13, 下班前: 17.5, 下班后: 18.5, 晚饭前: 18, 晚饭后: 19, 睡前: 22,
};
// 只写了“下午”“晚上”，那个钟点已经过了，可下午、晚上还没完：到几点算完
const PERIOD_END = { 上午: 12, 午饭前: 12.5, 中午: 14, 午饭后: 15, 下午: 18, 下班前: 18.5, 傍晚: 20, 晚饭前: 19.5, 晚饭后: 22, 下班后: 23, 晚上: 24, 晚: 24, 夜里: 24, 睡前: 24 };
/** “晚上睡觉前”就是“睡前”，“中餐后”就是“午饭后” */
const plain = (p) => (/[前后]$/.test(p) ? p.replace('餐', '饭').replace('中饭', '午饭').replace('觉', '').replace(/^.*(?=睡|下班|.饭)/, '') : p);
// “三点建议”“以下几点”里的“点”不是钟点
const NOT_CLOCK = '(?!\\s*(?:式|建议|意见|原因|问题|要求|内容|注意|理由|想法|体会|感想|说明|好处|坏处|不同|儿|点|\\d))';
// 「3号线」「3号门」不是日子，「3号门诊」「3号机场接人」是
const NOT_DAY_NO = '(?!\\s*(?:线(?!上[会开课直讲培面活考])|楼|门(?![诊票])|店(?!庆)|院|机(?![场票])|桌|室|位|仓|柜|球(?!赛)|电池|车(?![险票检展贷])|馆|厅|口(?![试腔语])|字|选手|文件|码|快递|包裹|箱|床|舱|铺|摊|栋|技师|方案))'; // 数字和汉字之间，有人习惯空一格：下面的 \\s? 都是为了它

const CLOCK = `(?:(?<h>${NUM})\\s*(?:[:：](?<m1>[0-5]\\d)(?!\\d)|[点點时](?!间|候|代|尚|常|刻)(?:(?<half>半)|(?<quarter>[一三])刻|(?<m2>[0-5]?\\d|[零〇一二三四五]?十[一二三四五六七八九]?|[零〇][一二三四五六七八九])(?:\\s?分(?!钟)|(?!\\d|[个块元斤号月天次人份]))|\\s(?<m3>[0-5]?\\d)\\s?分(?!钟)|整|钟)?${NOT_CLOCK}))`;
const TIME = `(?:(?<p>${PERIOD})\\s*(?:的\\s*)?${CLOCK}?|${CLOCK.replace(/\?<(\w+)>/g, '?<$1x>')})`;
const WEEK = '(?:周|星期|礼拜)';
const AND = '[、,，/和及跟与]';
const TO = '\\s*(?:到|至|[-~—–])\\s*';
const NOT_COUNT = '(?!\\s*(?:[次趟回个]|天(?!气)))'; // “每周一次”“每周五天”说的不是周几
const NOT_HOUR = '(?![点點时:：])'; // “每周一三点”是周一的三点
const NOT_DOWN = '(?<![楼线乡剩留])'; // “楼下周五停水”说的是楼下
const DATE = [
  '(?<rel>大后天|后天|明天|明日|今天|今日|今(?=早|晚)|明(?=早|晚))',
  `(?<wp>下下个?|${NOT_DOWN}下个?|这个?|本)?${WEEK}(?<wd>[一二三四五六日天末])(?![年月]|天(?!气))`,
  '(?:(?<y>20\\d\\d)\\s*[年\\-/.])\\s*(?<mo1>\\d{1,2})\\s*[月\\-/.]\\s*(?<d1>\\d{1,2})(?:\\s?[日号])?',
  `(?<mo2>${NUM})\\s?月\\s?(?<d2>${NUM})(?:\\s?[日号]|(?<=月${NUM})(?!\\d))`,
  `(?:(?<nm>下个?月|这个?月|本月)\\s?)?(?<d3>${NUM})\\s?(?:号|日(?!\\s*(?:[之以]?后|内|游)))${NOT_DAY_NO}`,
  '(?<nmEnd>下个?月?|这个?月?|本月?)?月[底末]',
  `(?<nextWeek>${NOT_DOWN}下个?${WEEK})`,
  '(?<nextMonth>下个月)',
].join('|');
const DAY1 = `[一二三四五六日末]${NOT_HOUR}`;
const REPEAT = [
  `每(?<dg>隔)?\\s?(?<dn>${NUM})\\s?[天日](?!后)`,
  '(?<dg2>隔)[天日](?:(?=一次)|(?<=^\\s*隔[天日])(?!了))', // “隔天浇花”是两天一次；“周五手术，隔天换药”是第二天
  '每(?:天|日)',
  '(?<![\\d一二三四五六七八九十月])一[天日](?=\\s*[两二三四2-4]\\s*[次回顿])',
  '每(?=[餐顿]饭?[前后])',
  '每(?=早|晚|凌晨|清晨|上午|中午|下午|傍晚)',
  '(?:每个?)?工作日(?:每天)?',
  // 隔周五、每两周的周一
  `(?:每(?<wg>隔)?\\s?(?<wn>${NUM})\\s?个?${WEEK}|每?(?<wg2>隔)(?:一?个?${WEEK})?)的?${WEEK}(?<gw>(?:${DAY1}|天)(?:${AND}?\\s*(?:${WEEK}(?:${DAY1}|天)|${DAY1}))*)${NOT_COUNT}`,
  `每个?${WEEK}(?<ra>[一二三四五六])${TO}${WEEK}?(?<rb>[二三四五六日天])${NOT_HOUR}${NOT_COUNT}`,
  `每个?${WEEK}(?<ran>[1-6])${TO}(?<rbn>[2-7])(?![\\d.])${NOT_HOUR}(?!\\s*[次个天回遍趟小分节篇公斤页组本件条份顿杯瓶包盒套场封张只双名人])`,
  `每个?${WEEK}(?<rw>(?:${DAY1}|天)(?:${AND}?\\s*(?:每?${WEEK}(?:${DAY1}|天)|${DAY1}))*)${NOT_COUNT}`,
  `每个?${WEEK}(?<rwn>[1-7](?:${AND}\\s*${WEEK}?[1-7])*)(?![\\d.到至~-])${NOT_HOUR}(?!\\s*[次个天回遍趟小分节篇公斤页组本件条份顿杯瓶包盒套场封张只双名人])`,
  '每个?月的?(?<rl>最后[一1]天|月?[底末])',
  `每个?月的?\\s?(?:第\\s?(?<nth>[一二三四五1-5])\\s?个?|最后一?个?)${WEEK}(?<nw>[一二三四五六日天])`,
  `每个?月的?\\s?(?<rd>${NUM}(?:\\s?[日号])?(?:\\s*(?:${AND}|(?<=[日号]))\\s*(?:每个?月)?${NUM}(?:\\s?[日号])?)*)(?<=[日号])`,
  `每年的?\\s?(?<ry>${NUM})\\s?月\\s?(?<ryd>${NUM})(?:\\s?[日号]|(?<=月${NUM}))`,
].join('|');
// 已经过去的日子。后面跟着的钟点也是过去的，不能当成今天的
const PAST = `(?:大前天|前天|前日|前晚|昨天|昨日|昨晚|昨夜|昨(?=早|晚)|上上?个?${WEEK}[一二三四五六日天末]?|上上?个?月(?:\\s?${NUM}\\s?[日号])?|去年(?:\\s?${NUM}\\s?月)?(?:\\s?${NUM}\\s?[日号])?)`;
// 要靠别的事才知道是哪天：“体检前一天晚上十点”“第二天早上”“活动当天八点”。后面的钟点不能当成今天明天的。same：前面写了日子的，说的就是那天
const THAT = '(?:(?<same>当[天日晚夜]|那[天晚]|同一?天|第[一1]天)|(?:前|后|头|第|最后)[一二两三四五六七八九十1-9]{1,2}[天晚]|头天|[次翌]日|[隔转]天|隔日)';
// 一段时长：两个半小时、1.5 小时、一刻钟
const SPAN = `(?:\\d{1,3}\\.\\d{1,2}|${NUM}|半)\\s*个?半?\\s*(?:秒钟?|分钟?|刻钟|小时|钟头|(?<=个)钟|天|日(?=\\s*[之以]?后)|周|星期|礼拜|月)半?`;

const RE_EVERY = new RegExp(`每隔?\\s*(?:(?<n>\\d{1,3}\\.\\d{1,2}|${NUM})|(?<only>半))?\\s*个?(?<half>半)?\\s*(?<u>分钟|小时|钟头|刻钟)`, 'g');
const RE_REPEAT = new RegExp(REPEAT, 'g');
const RE_WEEKDAYS = new RegExp(`(?<![上下这本每个])${WEEK}(?<ra>[一二三四五六])${TO}${WEEK}?(?<rb>[二三四五六日天])${NOT_HOUR}`, 'g');
const RE_AFTER = new RegExp(`(?<over>(?:^|(?<=[\\s,，。;；、!！])|(?<=再))过\\s*)?(?<all>${SPAN}(?:\\s*[零又]?\\s*${SPAN}){0,2})\\s*(?<post>之后|以后|过后|后(?!天))?`, 'g');
const RE_SPAN = new RegExp(`(?<n>\\d{1,3}\\.\\d{1,2}|${NUM}|半)\\s*(?<ge>个)?(?<half>半)?\\s*(?<u>秒|分|刻|小时|钟|天|日|周|星期|礼拜|月)(?:钟|头)?(?<half2>半)?`, 'g');
const RE_DATE = new RegExp(`(?:${DATE})\\s*[,，]?\\s*(?:的\\s*)?${TIME}?`, 'g');
const RE_PAST = new RegExp(`${PAST}\\s*[,，]?\\s*(?:的\\s*)?${TIME}?`, 'g');
const RE_THAT = new RegExp(`${THAT}\\s*[,，]?\\s*(?:的\\s*)?${TIME}?`, 'g');
const RE_CLOCK = new RegExp(TIME, 'g');
// “问一下周五行不行”“看一下周报”：里面没有“下周”。“万一下周五下雨”“高一下周考试”才有
const BRIEFLY = /(?<!万|统|唯|逐|之|第|高|初|大|十|周|星期|礼拜|(?<!调)研)一下(?=下|周|星期|礼拜|月[底末])/g;

/** 从 i 开始接着认：对得上就返回结果，对不上返回 null */
function next(re, text, i) { re.lastIndex = i; return re.exec(text); }
const HERE = {
  time: new RegExp(TIME, 'y'), clock: new RegExp(CLOCK, 'y'), and: new RegExp(`\\s*(?:${AND}\\s*)?`, 'y'), to: new RegExp(TO, 'y'),
  of: /\s*(?:的\s*)?/y, twice: /(早中晚|早午晚|早晚)\s*/y, times: /\s*(?:(?<n>[两二三四2-4])\s*[次回顿]|(?:三|(?<=每))(?<meal>[餐顿]饭?[前后]?))/y, within: /\s*(?:之间|期间|内|里)?\s*[,，]?\s*/y, every: new RegExp(RE_EVERY.source, 'y'),
};

function clockOf(g) {
  const h = g.h ?? g.hx;
  const p = g.p && plain(g.p);
  if (h === undefined && !p) return null;
  if (h === undefined) return { hour: Math.floor(PERIOD_HOUR[p]), min: PERIOD_HOUR[p] % 1 * 60, fixed: true, end: PERIOD_END[p] };
  let hour = about(h);
  const m1 = g.m1 ?? g.m1x;
  const m2 = g.m2 ?? g.m2x ?? g.m3 ?? g.m3x;
  const q = g.quarter ?? g.quarterx;
  const min = m1 ? +m1 : (g.half ?? g.halfx) ? 30 : q ? (q === '一' ? 15 : 45) : m2 ? toNumber(m2) : 0;
  if (!(hour <= 24 && min <= 59)) return null; // “四十点”，或者根本读不成数
  let fixed = hour > 12 || hour === 0 || /^0\d/.test(h);
  if (p) {
    fixed = true;
    if (/下午|傍晚|下班/.test(p) && hour < 12) hour += 12;
    else if (/中午|午饭/.test(p) && hour < 4) hour += 12;
    else if (/晚|夜|睡/.test(p)) {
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
/** 一天里的第几分钟 */
export const minuteOf = (t) => { const d = wall(t); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
/** 「Thu Dec 24 2026」，用来记今天说过没有 */
export const dayKey = (t) => { const [w, d, m, y] = wall(t).toUTCString().split(/,? /); return `${w} ${m} ${d} ${y}`; };
/** 「12月27日　周日」 */
export const dayName = (day) => { const d = new Date(+day); return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日　周${'日一二三四五六'[d.getUTCDay()]}`; };
export const today = (t) => dayName(wall(t));
/** 时刻 → 日子，当一个数用；和日子上的几点几分换回时刻 */
export const dayOf = (t) => +startOfDay(t);
export const onDay = (day, hour, min = 0) => at(new Date(+day), hour, min);
/** 和时间输入框来回换：「2026-12-24T15:00」 */
export const toField = (t) => wall(t).toISOString().slice(0, 16);
export const fromField = (s) => moment(Date.parse(`${s}Z`));

/** 说的就是这会儿到 end 点之间：一小时后，但别拖过去 */
const soon = (day, end, now) => Math.min(now + HOUR, at(day, Math.floor(end), end % 1 * 60) - MIN);
/** 只写了“3点”，没说上午下午：挑一个合理的 */
function settle(day, clock, now, isToday) {
  if (!clock) return null;
  const { hour, min, fixed, end } = clock;
  if (fixed) {
    const t = at(day, hour, min);
    return isToday && end && t <= now ? Math.max(t, soon(day, end, now)) : t; // 晚上八点半写“今晚……”，说的还是今晚
  }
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
    if (n === 0 && !clock) return at(day, 18) - now > 30 * MIN ? at(day, 18) : Math.max(now + MIN, soon(day, 24, now)); // 夜里十一点写的“今天”，也不能算到明天去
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

function resolveAfter(text, now) {
  const parts = [...text.matchAll(RE_SPAN)].map(({ groups: g }) => ({ u: g.u, ge: g.ge, n: (g.n === '半' ? 0.5 : about(g.n, true)) + (g.half || g.half2 ? 0.5 : 0) }));
  if (!parts.length || parts.some((p) => !p.n)) return null;
  const EACH = { 秒: 1000, 分: MIN, 刻: 15 * MIN, 小时: HOUR, 钟: HOUR, 天: DAY, 日: DAY, 周: 7 * DAY, 星期: 7 * DAY, 礼拜: 7 * DAY };
  if (parts.length > 1) return parts.every((p) => EACH[p.u]) ? now + parts.reduce((sum, p) => sum + p.n * EACH[p.u], 0) : null;
  const [{ n, u, ge }] = parts;
  if (u === '月') {
    if (!ge) return null;
    if (n % 1) return at(addDays(startOfDay(now), Math.round(n * 30)), 9);
    const d = wall(now);
    const last = date(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0).getUTCDate();
    return at(date(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), last)), 9);
  }
  if (EACH[u] < DAY || (u === '天' && n % 1)) return now + n * EACH[u];
  return at(addDays(startOfDay(now), Math.round(n * EACH[u] / DAY)), 9);
}

const SPREAD = { 2: [8, 20], 3: [8, 13, 19], 4: [8, 12, 16, 20] }; // 只说一天几次，就在醒着的时候匀开
/** 重复的事一天里的几个钟点：「早晚8点」「8点、20点」「早上8点和晚上9点」「三次」「三餐后」 */
function clocksAt(text, i) {
  const times = [];
  const many = next(HERE.times, text, i);
  if (many) { const { n, meal } = many.groups; return { times: (meal?.endsWith('前') ? [7, 11.5, 18] : SPREAD[n ? toNumber(n) : 3]).map((h) => [Math.floor(h), h % 1 * 60]), end: i + many[0].length }; }
  let end = next(HERE.of, text, i)[0].length + i;
  let vague = null; // 前一个只说了“晚上”，没说几点
  const add = (g) => {
    const exact = (g.h ?? g.hx) !== undefined;
    if (exact && vague && (!g.p || g.p[0] === vague[0])) { times.pop(); g = { ...g, p: g.p ?? vague }; } // 「每晚，8点」是一个钟点，不是两个
    vague = exact ? null : g.p;
    const c = clockOf(g);
    if (!c) return false;
    let { hour } = c;
    const before = times.at(-1)?.[0];
    if (!c.fixed && (before === undefined ? hour >= 1 && hour <= 5 : hour <= before && hour + 12 > before && hour < 12)) hour += 12;
    times.push([hour, c.min]);
    return true;
  };
  const both = next(HERE.twice, text, end);
  if (both) {
    end += both[0].length;
    const clock = both[1].length === 2 && next(HERE.clock, text, end);
    for (const p of both[1]) add({ ...(clock ? clock.groups : {}), p: { 早: '早', 晚: '晚' }[p] ?? '中午' });
    return { times, end: end + (clock ? clock[0].length : 0) };
  }
  for (let from = end; ;) {
    const m = next(HERE.time, text, from);
    if (!m || (times.length && /^\s*(?:之?前|以前)/.test(text.slice(from + m[0].length)))) break;
    const and = text.slice(end, from);
    if (times.length && !and.trim() && !m.groups.p) break; // 「早8点晚9点」中间可以什么都不写，「8点 9点」不行
    if (!add(m.groups)) break;
    end = from + m[0].length;
    from = end + next(HERE.and, text, end)[0].length;
  }
  return { times, end };
}

const WEEKDAY = '日一二三四五六';
const between = (a, b) => { const out = []; for (let d = a; ; d = (d + 1) % 7) { out.push(d); if (d === b || out.length > 6) return out.sort(); } };
const daysIn = (s) => [...new Set([...s].map((x) => DOW[x] ?? (/[1-7]/.test(x) ? x % 7 : null)).filter((x) => x !== null))].sort();
/** 哪些日子重复。认不出是哪天的返回 null */
function daysOf(g, phrase) {
  // 隔一天是每两天，隔三天多半说的是每三天；周也一样
  const gap = (hop, n) => { const k = n ? about(n, true) : 1; return hop && k === 1 ? 2 : k; };
  if (g.dn || g.dg2) { const n = gap(g.dg || g.dg2, g.dn); return n && { kind: 'day', ...(n > 1 ? { gap: n } : {}) }; }
  if (g.gw) { const n = gap(g.wg || g.wg2, g.wn); return n && { kind: 'week', days: daysIn(g.gw), ...(n > 1 ? { gap: n } : {}) }; }
  if (g.ra) return { kind: 'week', days: between(DOW[g.ra], DOW[g.rb]) };
  if (g.ran) return { kind: 'week', days: between(+g.ran, g.rbn % 7) };
  if (g.rw || g.rwn) return { kind: 'week', days: daysIn(g.rw ?? g.rwn) };
  if (g.rl) return { kind: 'month', day: 31, last: true };
  if (g.nw) return { kind: 'month', nth: g.nth ? about(g.nth) : -1, dow: DOW[g.nw] };
  if (g.rd) {
    const days = [...new Set(g.rd.match(new RegExp(NUM, 'g')).map(toNumber))].sort((a, b) => a - b);
    if (days.some((d) => d < 1 || d > 31)) return null;
    return { kind: 'month', day: days[0], ...(days.length > 1 ? { days } : {}) };
  }
  if (g.ry) return { kind: 'year', month: toNumber(g.ry), day: toNumber(g.ryd) };
  if (phrase.includes('工作日')) return { kind: 'week', days: [1, 2, 3, 4, 5] };
  return { kind: 'day' };
}
/** 配上钟点，从 now 往后定下第一次。隔几天、隔几周的从第一次开始数 */
function repeating(days, times, now) {
  const sorted = [...new Map((times.length ? times : [[9, 0]]).map(([h, m]) => [h % 24, m]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((t) => [t.join(), t])).values()];
  const [[hour, min], ...more] = sorted;
  const repeat = { ...days, hour, min, ...(more.length ? { more } : {}) };
  const { gap, ...plain } = repeat;
  const due = nextOccurrence(plain, now);
  if (gap && due) repeat.since = count(repeat.kind, startOfDay(due));
  if (repeat.nth && due) repeat.day = wall(due).getUTCDate(); // 几台电脑一起用、有一台还是旧版的，也认得出一个日子
  return { due, repeat };
}

/** 从头数第几天、第几周（周一算头一天） */
const count = (kind, day) => (kind === 'week' ? Math.floor((day / DAY + 3) / 7) : day / DAY);
/** 重复的事轮不轮得到这一天。“每 2 小时”这种从上一次往后数的，不看日子，都不算 */
export function falls(r, day) {
  const d = new Date(+day);
  if (r.kind === 'every') return !!r.span && (!r.days || r.days.includes(d.getUTCDay()));
  const no = d.getUTCDate();
  const last = date(d.getUTCFullYear(), d.getUTCMonth() + 1, 0).getUTCDate();
  const hit =
    r.kind === 'day' ? true
    : r.kind === 'week' ? r.days.includes(d.getUTCDay())
    : r.nth ? d.getUTCDay() === r.dow && (r.nth < 0 ? no + 7 > last : Math.ceil(no / 7) === r.nth)
    : r.kind === 'month' ? (r.days ?? [r.day]).some((x) => no === Math.min(x, last))
    : d.getUTCMonth() + 1 === r.month && no === Math.min(r.day, last);
  return hit && !(r.gap && (count(r.kind, d) - r.since) % r.gap);
}
/** 重复提醒的下一次时间（严格晚于 after） */
export function nextOccurrence(r, after) {
  if (r.kind === 'every' && !r.span) return after + r.ms;
  const base = startOfDay(after);
  const times = [[r.hour, r.min], ...(r.more ?? [])];
  for (let i = 0; i < 366 * 5; i++) {
    const d = addDays(base, i);
    if (!falls(r, d)) continue;
    if (r.span) { // 只在一天里的某一段：从开头起，每隔一阵一次
      const from = at(d, 0, r.span[0]);
      const t = from + Math.max(0, Math.floor((after - from) / r.ms) + 1) * r.ms;
      if (t <= at(d, 0, r.span[1])) return t;
      continue;
    }
    const t = times.map(([h, m]) => at(d, h, m)).find((x) => x > after);
    if (t) return t;
  }
  return null;
}

/** 「9点到18点每小时」：a 是前一个钟点。返回重复的规矩和头尾，不是这种写法返回 null */
function spanAt(text, a) {
  const to = next(HERE.to, text, a.index + a[0].length);
  const b = to && next(HERE.time, text, HERE.to.lastIndex);
  if (!b) return null;
  next(HERE.within, text, HERE.time.lastIndex);
  const every = next(HERE.every, text, HERE.within.lastIndex);
  const [c, d] = [clockOf(a.groups), clockOf(b.groups)];
  const ms = every && everyMs(every.groups);
  if (!ms || !c || !d) return null;
  const from = c.hour * 60 + c.min;
  let till = d.hour * 60 + d.min;
  if (till <= from && !d.fixed) till += 12 * 60;
  if (till <= from) return null;
  const head = /(?:每天|每日|(?<work>(?:每个?)?工作日|每?(?:周|星期|礼拜)一(?:到|至|-)(?:周|星期|礼拜)?五))\s*的?\s*[,，]?\s*$/.exec(text.slice(0, a.index));
  return { start: head?.index ?? a.index, end: every.index + every[0].length, repeat: { kind: 'every', ms, span: [from, till], ...(head?.groups.work ? { days: [1, 2, 3, 4, 5] } : {}) } };
}
function everyMs(g) {
  const n = (g.only ? 0.5 : g.n ? about(g.n, true) : 1) + (g.half ? 0.5 : 0);
  const ms = n * { 分钟: MIN, 刻钟: 15 * MIN }[g.u] || n * HOUR;
  return ms >= MIN ? ms : null;
}

/** 认不出、认岔了都不要紧，写的字得留下：出了错也只当没写时间 */
export function parseTime(text, now = Date.now()) {
  try { return read(text, now); } catch (e) { console.error('认时间出错了', e); return null; }
}
function read(raw, now, whole = true) {
  const text = withoutLinks(raw).replace(BRIEFLY, '\0\0');
  const found = [];
  const add = (start, end, due, repeat = null) => {
    if (!due || due <= now) return false;
    const phrase = raw.slice(start, end).replace(/[\s,，的]+$/, '');
    found.push({ start, end: start + phrase.length, phrase, due, repeat });
    return true;
  };
  const gone = []; // 说的是过去：这一段里的钟点不能单独拿出来当今天的
  const skip = (m) => gone.push([m.index, m.index + m[0].length]);
  const past = (m) => gone.some(([a, b]) => m.index >= a && m.index < b);

  for (const m of text.matchAll(RE_EVERY)) {
    const ms = everyMs(m.groups);
    if (ms) add(m.index, m.index + m[0].length, now + ms, { kind: 'every', ms });
  }
  const again = (m, days, clocks) => {
    if (!days) { skip(m); return; }
    const { due, repeat } = repeating(days, clocks.times, now);
    add(m.index, clocks.end, due, repeat);
  };
  for (const m of text.matchAll(RE_REPEAT)) again(m, daysOf(m.groups, m[0]), clocksAt(text, m.index + m[0].length));
  for (const m of text.matchAll(RE_WEEKDAYS)) { // 「周一到周五出差」是一趟，写了几点才是天天这样
    const clocks = clocksAt(text, m.index + m[0].length);
    if (clocks.times.length) again(m, daysOf(m.groups, m[0]), clocks);
  }
  for (const m of text.matchAll(RE_AFTER)) if (m.groups.over || m.groups.post) add(m.index, m.index + m[0].length, resolveAfter(m.groups.all, now));
  for (const m of text.matchAll(RE_PAST)) skip(m);
  for (const m of text.matchAll(RE_DATE)) {
    const before = text.slice(0, m.index);
    if (past(m) || /每$/.test(before)) continue;
    if (m.groups.wd && (/^\s*[次趟回]/.test(text.slice(m.index + m[0].length)) || (/[\d一二两三四五六七八九十几每]个?$/.test(before) && /^\s*个/.test(text.slice(m.index + m[0].length))))) continue; // “两周一次”“一周一个”
    if (!add(m.index, m.index + m[0].length, resolveDate(m.groups, now))) skip(m);
  }
  for (const m of text.matchAll(RE_THAT)) if (!m.groups.same || !found.some((f) => m.index >= f.end && m.index - f.end <= 12)) skip(m);
  for (const m of text.matchAll(RE_CLOCK)) {
    if (past(m)) continue;
    const span = spanAt(text, m);
    if (span) { add(span.start, span.end, nextOccurrence(span.repeat, now), span.repeat); continue; }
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
    add(m.index, m.index + m[0].length, due);
  }

  // 最靠前的优先；同一处，认得更完整的优先
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const best = found[0];
  if (!best) return null;
  // 「下周一开始每天8点」：重复是正事，前面那个日子只说从哪天起
  const then = !best.repeat && found.find((f) => f.repeat && /^\s*(?:开始|起)?\s*[,，]?\s*$/.test(text.slice(best.end, f.start)));
  if (then) {
    const { gap, since, ...plain } = then.repeat;
    const due = nextOccurrence(plain, startOfDay(best.due) > startOfDay(now) ? dayAt(best.due, 0, 0) - 1 : now);
    return { ...best, end: then.end, phrase: raw.slice(best.start, then.end), due, repeat: gap ? { ...then.repeat, since: count(plain.kind, startOfDay(due)) } : then.repeat };
  }
  // “今天”后面隔几个字才写“下午三点”：把钟点补给日期
  if (whole && !best.repeat && /(天|日|号|[一二三四五六末])$/.test(best.phrase) && !/后$/.test(best.phrase)) {
    const later = found.find((f) => f.start >= best.end && f.start - best.end <= 12 && !f.repeat
      && /[点點:：]/.test(f.phrase) && !/[天日号周]/.test(f.phrase) && !/\n/.test(text.slice(best.end, f.start)));
    if (later) {
      const joined = read(best.phrase + later.phrase, now, false);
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
      : `${d.getUTCFullYear() === wall(now).getUTCFullYear() || Math.abs(n) < 180 ? '' : `${d.getUTCFullYear()}年`}${d.getUTCMonth() + 1}月${d.getUTCDate()}日`); // 年底说「1月8日」，谁都知道是下个月的
  return `${day} ${hhmm(t)}`;
}

/** 几个钟点。整点的写短些：「8、20 点」 */
export function clocks(r) {
  const all = [[r.hour ?? 0, r.min ?? 0], ...(r.more ?? [])];
  if (all.length === 1) return all[0].map(pad).join(':');
  return all.every(([, m]) => !m) ? `${all.map(([h]) => h).join('、')} 点` : all.map(([h, m]) => `${h}:${pad(m)}`).join('、');
}
export function formatRepeat(r) {
  const week = (days) => {
    if (days.join() === '1,2,3,4,5') return '工作日';
    const list = [...days].sort((a, b) => (a || 7) - (b || 7));
    const run = list.length > 3 && list.every((d, i) => !i || (d || 7) === list[i - 1] + 1); // 连着的写头尾
    return `周${run ? `${WEEKDAY[list[0]]}到${WEEKDAY[list.at(-1)]}` : list.map((d) => WEEKDAY[d]).join('')}`;
  };
  if (r.kind === 'every') {
    const often = r.ms % HOUR ? `每 ${Math.round(r.ms / MIN)} 分钟` : r.ms === HOUR ? '每小时' : `每 ${r.ms / HOUR} 小时`;
    if (!r.span) return often;
    const whole = r.span.every((m) => !(m % 60));
    const [a, b] = r.span.map((m) => (whole ? m / 60 : `${Math.floor(m / 60)}:${pad(m % 60)}`));
    return `${r.days ? '工作日 ' : ''}${a}–${b} ${whole ? '点' : ''}${often.replace(/ /g, '')}`;
  }
  const day = r.kind === 'day' ? (r.gap === 2 ? '隔天' : r.gap ? `每 ${r.gap} 天` : '每天')
    : r.kind === 'week' ? (r.gap === 2 ? '隔' : r.gap ? `每 ${r.gap} 周` : week(r.days) === '工作日' ? '' : '每') + week(r.days)
    : r.nth ? `每月${r.nth < 0 ? '最后一个' : `第${WEEKDAY[r.nth]}个`}周${WEEKDAY[r.dow]}`
    : r.last ? '每月最后一天'
    : r.kind === 'month' ? `每月 ${(r.days ?? [r.day]).join('、')} 日`
    : `每年 ${r.month} 月 ${r.day} 日`;
  return `${day} ${clocks(r)}`;
}

/** 旧版认岔的，按现在的认法再认一遍：返回要改的几项，不用改返回 null。只在升级后用一次 */
export function reread(n, now = Date.now()) {
  if (n.dueMode !== 'auto' || !n.timePhrase || n.ringing || !(n.due > now) || (n.tz && n.tz !== zoneId())) return null;
  const r = parseTime(n.text, n.createdAt);
  const more = r && r.phrase.length > n.timePhrase.length && r.phrase.includes(n.timePhrase.split('…')[0]);
  const less = r && n.timePhrase === `下${r.phrase}`; // “问一下周五”以前当成了“下周五”，晚一个星期
  if (!more && !less && !(r?.phrase === n.timePhrase && !r.repeat && /[一二两三四五六七八九]{2}[个点秒分刻天周星礼小]/.test(r.phrase))) return null; // “两三天后”以前当成 23 天
  const due = r.repeat ? nextOccurrence(r.repeat, now) : r.due;
  const same = due === n.due && JSON.stringify(r.repeat) === JSON.stringify(n.repeat ?? null); // 下一次碰巧一样的，后面几次也可能不一样
  return due > now && !same ? { due, repeat: r.repeat, timePhrase: r.phrase } : null;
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
