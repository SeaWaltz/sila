import { afterEach, describe, expect, test } from 'bun:test';
import { dayAt, dayKey, formatDue, fromField, hhmm, hourOf, nextOccurrence, parseTime, rezone, setZone, toField, today, zoneId } from '../src/shared/time.js';
import { zoneChoices, zoneName, zoneOffset } from '../src/shared/zones.js';

afterEach(() => setZone(null));
const iso = (t) => new Date(t).toISOString().slice(0, 16);
const BJ = 'Asia/Shanghai'; const LA = 'America/Los_Angeles'; const NY = 'America/New_York';
const NOW = Date.UTC(2026, 11, 24, 18, 0); // 洛杉矶 24 日 10:00，北京 25 日 02:00
const within = (z, f) => { setZone(z); return f(); };

describe('按选定的时区认时间', () => {
  for (const [z, text, want] of [
    [BJ, '明天下午三点开会', '2026-12-26T07:00'], [LA, '明天下午三点开会', '2026-12-25T23:00'],
    [BJ, '今晚八点直播', '2026-12-25T12:00'], [BJ, '周五下午四点', '2026-12-25T08:00'], [BJ, '月底交房租', '2026-12-31T01:00'],
    [BJ, '10分钟后关火', '2026-12-24T18:10'], [LA, '10分钟后关火', '2026-12-24T18:10'], [BJ, '每天9点吃药', '2026-12-25T01:00'], ['Asia/Kathmandu', '明早8点', '2026-12-25T02:15'],
  ]) test(`${zoneName(z)}：${text}`, () => { setZone(z); expect(iso(parseTime(text, NOW).due)).toBe(want); });
});
test('显示、日期、几点都按选定的时区', () => {
  setZone(BJ); expect([today(NOW), hhmm(NOW), hourOf(NOW), dayKey(NOW), formatDue(NOW + 24 * 3600e3, NOW)]).toEqual(['12月25日　周五', '02:00', 2, 'Fri Dec 25 2026', '明天 02:00']);
  setZone(LA); expect([today(NOW), hhmm(NOW), hourOf(NOW), dayKey(NOW), formatDue(NOW + 24 * 3600e3, NOW)]).toEqual(['12月24日　周四', '10:00', 10, 'Thu Dec 24 2026', '明天 10:00']);
});
test('时间输入框来回换不走样', () => { for (const z of [BJ, LA, 'Asia/Kathmandu', 'Pacific/Auckland']) { setZone(z); expect(fromField(toField(NOW))).toBe(NOW); } setZone(BJ); expect(iso(fromField('2026-12-26T15:00'))).toBe('2026-12-26T07:00'); });
test('夏令时：每天 9 点前后都是 9 点；跳过的钟点往后顺，重复的取前一次', () => {
  setZone(NY); const day = { kind: 'day', hour: 9, min: 0 };
  let t = Date.UTC(2027, 2, 12, 20); const got = []; for (let i = 0; i < 4; i++) { t = nextOccurrence(day, t); got.push(`${hhmm(t)}|${iso(t).slice(11)}`); } expect(got).toEqual(['09:00|14:00', '09:00|13:00', '09:00|13:00', '09:00|13:00']);
  expect(hhmm(fromField('2027-03-14T02:30'))).toBe('03:30'); expect(iso(fromField('2026-11-01T01:30'))).toBe('2026-11-01T05:30');
  expect(iso(dayAt(Date.UTC(2026, 9, 31, 20), 1, 9))).toBe('2026-11-01T14:00');
});
test('不选就跟着电脑；认不出的名字当作没选', () => { const own = zoneId(); setZone('Mars/Base'); expect(zoneId()).toBe(own); setZone(BJ); expect(zoneId()).toBe(BJ); setZone(null); expect(zoneId()).toBe(own); });

describe('换时区，写好的事怎么变（洛杉矶 → 北京）', () => {
  const note = (text, o = {}) => within(LA, () => { const r = parseTime(text, NOW - 6e5); return { text, createdAt: NOW - 6e5, dueMode: 'auto', due: r?.due, repeat: r?.repeat ?? null, ...o }; });
  const to = (n) => { setZone(BJ); return iso(rezone(n, LA, NOW)); };
  test('写着“明天下午三点”：就是北京的明天下午三点', () => expect(to(note('明天下午三点开会'))).toBe('2026-12-26T07:00'));
  test('写着“今晚八点”：不会变成已经过去的时间', () => expect(to(note('今晚八点直播'))).toBe('2026-12-25T12:00'));
  test('“半小时后”不动', () => { const n = note('半小时后关火', { createdAt: NOW - 6e5 }); expect(to(n)).toBe(iso(n.due)); const m = note('写稿', { due: NOW + 3600e3 + 123, dueMode: 'manual' }); expect(to(m)).toBe(iso(m.due)); });
  test('自己定的 12 月 28 日 15:00：还是 28 日 15:00', () => expect(to(note('交材料', { due: Date.UTC(2026, 11, 28, 23), dueMode: 'manual' }))).toBe('2026-12-28T07:00'));
  test('写完又改过时间的：按改过的钟点', () => expect(to(note('明天下午三点开会', { due: Date.UTC(2026, 11, 30, 1) }))).toBe('2026-12-29T09:00'));
  test('每天九点：北京的九点', () => expect(to(note('每天9点吃药'))).toBe('2026-12-25T01:00'));
  test('每两小时、已经在响的：不动', () => { const a = note('每2小时喝水'); expect(to(a)).toBe(iso(a.due)); const b = note('明天下午三点开会', { ringing: true }); expect(to(b)).toBe(iso(b.due)); });
  test('换过去已经过点的：留着原来那一刻，不会一下子全响', () => { const n = note('取件', { due: Date.UTC(2026, 11, 24, 23), dueMode: 'manual' }); expect(to(n)).toBe('2026-12-24T23:00'); });
  test('算完时区还是选的那个', () => { to(note('明天下午三点开会')); expect(zoneId()).toBe(BJ); });
});

test('选单：四百多个都在，常用的是中文，时差写对', () => {
  const [[, common], [, rest]] = zoneChoices(NOW); const all = [...common, ...rest]; expect(all.length).toBeGreaterThan(400); expect(new Set(all.map(([id]) => id)).size).toBe(all.length);
  expect(common[0]).toEqual([BJ, '北京（UTC+8）']); expect(common.every(([, l]) => !/[A-Z][a-z]/.test(l))).toBe(true);
  for (const [id] of common) { setZone(id); expect(zoneId()).toBe(id); }
  expect([zoneOffset('Asia/Kathmandu', NOW), zoneOffset(NY, NOW), zoneOffset(NY, Date.UTC(2026, 6, 1)), zoneOffset('Europe/London', NOW)]).toEqual(['UTC+5:45', 'UTC-5', 'UTC-4', 'UTC+0']);
});
