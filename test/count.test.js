import { test, expect } from 'bun:test';
import { count, monday, report, span } from '../src/shared/count.js';
import { onDay } from '../src/shared/time.js';

const D = (d, m = 12) => Date.UTC(2026, m - 1, d);
const NOW = onDay(D(24), 15, 0); // 周四下午三点
let k = 0;
const did = (day, h = 10, more = {}) => ({ id: `n${k++}`, text: `事 ${k}`, status: 'torn', createdAt: onDay(day, h) - 7200e3, doneAt: onDay(day, h), tornAt: NOW, ...more });
const run = (notes, more = {}) => count({ notes, now: NOW, ...more });

test('这周从周一算起，和上周到这时候的比', () => {
  expect([20, 21, 24, 27, 28].map((d) => monday(D(d)))).toEqual([D(14), D(21), D(21), D(21), D(28)]);
  const c = run([did(D(20)), did(D(21)), did(D(24), 9, { status: 'done' }), did(D(14)), did(D(17), 14), did(D(17), 16), did(D(18))]);
  expect([c.week.n, c.before, c.last.n]).toEqual([2, 2, 5]); // 上周四下午四点的、周五的，这时候还没到
  expect(c.week.list.length).toBe(2);
  expect(c.weeks.map((w) => w.n)).toEqual([0, 0, 5, 2]);
  expect(c.days.length).toBe(28);
  expect([c.days[0].day, c.days.at(-1).day]).toEqual([D(30, 11), D(27)]);
});

test('不要了的、演示的不算；清走的只剩件数，也算', () => {
  const c = run([did(D(22)), did(D(22), 10, { dropped: true }), did(D(22), 10, { demo: true }), { id: 'x', text: '没办', status: 'desk', createdAt: NOW }], { tally: { '2026-12-22': { 'main-page': 2 }, '2026-09-01': { 'main-page': 7 }, 坏的: { a: 1 }, '2026-09-02': null } });
  expect([c.week.n, c.total, c.since]).toEqual([3, 10, D(1, 9)]);
  expect(c.days.find((d) => d.day === D(22))).toMatchObject({ n: 3 });
  expect(c.days.find((d) => d.day === D(22)).list.length).toBe(1);
});

test('分几张纸：只看一张的时候，别的都不算进来；没了的那张归头一张', () => {
  const pages = [{ id: 'main-page' }, { id: 'home' }];
  const notes = [did(D(22)), did(D(22), 10, { page: 'home' }), did(D(23), 10, { page: 'gone' })];
  const tally = { '2026-12-22': { 'main-page': 1, home: 5, gone: 1 } };
  expect([null, 'main-page', 'home'].map((page) => run(notes, { pages, page, tally }).week.n)).toEqual([10, 4, 6]);
});

test('最多的一天、连着几天', () => {
  const some = [did(D(18)), did(D(18)), did(D(21)), did(D(21)), did(D(22)), did(D(23))];
  const c = run(some);
  expect([c.best.day, c.best.n]).toEqual([D(21), 2]); // 一样多的，说近的那天
  expect(c.run).toBe(3); // 今天还没有，不算断
  expect(run([...some, did(D(24))]).run).toBe(4);
  expect(run([did(D(23)), did(D(24))]).run).toBe(0); // 两天说不上“连着”
  expect(run([did(D(24))]).best).toBe(null);
  expect(run([]).since).toBe(null);
});

test('从写下到办完多久：重复的、件数太少的不说', () => {
  const took = (h, more) => did(D(22), 12, { createdAt: onDay(D(22), 12) - h * 3600e3, ...more });
  expect(run([took(1), took(5)]).pace).toBe(null);
  expect(run([took(1), took(5), took(90)]).pace).toBe(5 * 3600e3);
  expect(run([took(1), took(5), took(90, { from: { id: 'a' } })]).pace).toBe(null);
  expect([0.2, 1.4, 23.2, 30, 24 * 9].map((h) => span(h * 3600e3))).toEqual(['不到 1 小时', '1 小时', '23 小时', '1 天', '9 天']);
});

test('放得最久的：三天以上、又不是以后才到点的', () => {
  const open = (id, days, more = {}) => ({ id, text: id, status: 'desk', createdAt: NOW - days * 864e5, due: null, ...more });
  expect(run([open('a', 2)]).oldest).toBe(null);
  expect(run([open('a', 5), open('b', 12), open('c', 30, { due: NOW + 1e6 }), open('d', 40, { status: 'waiting' })]).oldest).toMatchObject({ days: 12, n: { id: 'b' } });
});

test('写成一段字', () => {
  const list = [did(D(23), 9, { text: '回邮件\n和老王' }), did(D(21), 9, { text: '交表' }), did(D(23), 11, { text: '开会' })];
  expect(report(list, D(21), D(24))).toBe('12月21日到12月24日，办完 3 件\n\n12月21日 周一\n- 交表\n\n12月23日 周三\n- 回邮件，和老王\n- 开会');
  expect(report(list, D(21), D(24), '工作：')).toStartWith('工作：12月21日到');
});
