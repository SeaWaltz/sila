import { afterEach, expect, test } from 'bun:test';
import { agenda, DAY, monthDays } from '../src/shared/agenda.js';
import { dayName, dayOf, onDay, parseTime, setZone } from '../src/shared/time.js';
afterEach(() => setZone(null));
const D = (y, m, d) => Date.UTC(y, m - 1, d);
const at = (y, m, d, h = 0, min = 0) => onDay(D(y, m, d), h, min);
const now = () => at(2026, 12, 27, 10);
const note = (text, more = {}) => { const r = parseTime(text, now()); return { id: text, text, status: 'desk', createdAt: now(), due: r?.due ?? null, repeat: r?.repeat ?? null, ...more }; };
const plan = (notes, from, to) => Object.fromEntries([...agenda(notes, from, to)].sort((a, b) => a[0] - b[0]).map(([day, list]) => [dayName(day).split('　')[0], list.map((x) => `${{ due: '', again: '↻', done: '✓' }[x.how]}${x.n.text}`).join()]));

for (const zone of [null, 'Asia/Shanghai', 'America/New_York', 'Pacific/Auckland']) test(`哪天有什么事，换了时区也对（${zone ?? '跟着电脑'}）`, () => {
  setZone(zone);
  const notes = [note('明天下午三点开会'), note('明天早上8点体检'), note('12月31日交表'), note('没写时间的'), note('每周三晚上7点上课'), note('每天早晚8点吃药', { status: 'waiting', due: at(2026, 12, 28, 8) }),
    { id: 'a', text: '办完的', status: 'done', doneAt: at(2026, 12, 26, 23, 59) }, { id: 'b', text: '撕了的', status: 'torn', tornAt: at(2026, 12, 27, 0, 1), doneAt: at(2026, 12, 26, 0, 0) }, { id: 'c', text: '不要的', status: 'torn', dropped: true, tornAt: at(2026, 12, 26, 9) }];
  expect(plan(notes, D(2026, 12, 25), D(2026, 12, 31))).toEqual({ '12月26日': '✓撕了的,✓办完的', '12月28日': '明天早上8点体检,↻每天早晚8点吃药,明天下午三点开会', '12月29日': '↻每天早晚8点吃药', '12月30日': '↻每天早晚8点吃药,每周三晚上7点上课', '12月31日': '↻每天早晚8点吃药,12月31日交表' });
});
test('重复的只往后排：头一次照实，后面几次按规矩；每两小时这种不往后排', () => {
  const list = [note('每月最后一天报销'), note('隔周五大扫除'), note('每2小时喝水')];
  const got = plan(list, D(2026, 12, 27), D(2027, 2, 28)); const of = (t) => Object.entries(got).filter(([, v]) => v.includes(t)).map(([k]) => k);
  expect(of('每月最后一天报销')).toEqual(['12月31日', '1月31日', '2月28日']); expect(of('隔周五大扫除')).toEqual(['1月1日', '1月15日', '1月29日', '2月12日', '2月26日']); expect(of('每2小时喝水')).toEqual(['12月27日']);
});
test('和提醒真正会响的日子对得上', async () => {
  const { nextOccurrence } = await import('../src/shared/time.js');
  for (const zone of ['Asia/Shanghai', 'America/New_York']) for (const text of ['每天9点', '每隔三天早上7点', '工作日9点半', '每周一三五晚上七点', '隔周五下午两点', '每月10号和20号', '每月31号', '每月第一个周一', '每年3月8日', '工作日9点到18点每小时', '每天早晚8点']) {
    setZone(zone); const n = note(text); const from = dayOf(now()); const to = from + 120 * DAY; const real = new Set(); for (let t = n.due; t && dayOf(t) <= to; t = nextOccurrence(n.repeat, t)) real.add(dayOf(t));
    expect([zone, text, [...agenda([n], from, to).keys()].sort()]).toEqual([zone, text, [...real].sort()]);
  }
});
test('一个月的格子：周一开头，补齐整周', () => {
  const show = (y, m) => { const d = monthDays(y, m); return [d.length, dayName(d[0]), dayName(d.at(-1))]; };
  expect(show(2026, 11)).toEqual([35, '11月30日　周一', '1月3日　周日']); expect(show(2027, 1)).toEqual([28, '2月1日　周一', '2月28日　周日']); expect(show(2027, 4)).toEqual([42, '4月26日　周一', '6月6日　周日']); expect(show(2026, 12)).toEqual([35, '12月28日　周一', '1月31日　周日']);
});
