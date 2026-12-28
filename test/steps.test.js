import { test, expect } from 'bun:test';
import { clean, rewind } from '../src/shared/steps.js';

const s = (id, done = false, text = id) => ({ id, text, done });
const look = (list) => list.map((x) => `${x.done ? '✓' : ''}${x.text}`).join();

test('存之前收拾干净：空的不要，编号坏了、重了的换一个', () => {
  const got = clean([s('abcd'), s('abcd', true, '同一个编号'), { text: ' 没编号 ' }, { id: '../x', text: '坏编号' }, { id: 'efgh', text: '  ' }, null, 3, '字']);
  expect(look(got)).toBe('abcd,✓同一个编号,没编号,坏编号');
  expect(got[0].id).toBe('abcd');
  expect(new Set(got.map((x) => x.id)).size).toBe(4);
  expect(got.every((x) => /^[\w-]{4,40}$/.test(x.id))).toBe(true);
  for (const bad of [null, undefined, 'x', {}, 5]) expect(clean(bad)).toEqual([]);
  expect(clean(Array.from({ length: 80 }, (_, i) => s(`step-${i}`))).length).toBe(80);
  expect(clean([{ text: '字'.repeat(5000) }])[0].text.length).toBe(5000); // 写多长都留着
});

test('撤销一步：只倒回那一下，后来改过的不动', () => {
  const was = [s('a'), s('b'), s('c')];
  expect(look(rewind(was, [s('a', true), s('b'), s('c')], [s('a', true), s('b', true), s('c')]))).toBe('a,✓b,c'); // 勾 a，又勾了 b，撤销勾 a
  expect(look(rewind(was, [s('a'), s('c')], [s('a', true), s('c'), s('d')]))).toBe('✓a,b,c,d'); // 删了 b，又勾 a、加 d，撤销删
  expect(look(rewind(was, [...was, s('d')], [...was, s('d'), s('e')]))).toBe('a,b,c,e'); // 加了 d，又加 e，撤销加 d
  expect(look(rewind(was, [...was, s('d')], [...was, s('d', false, '改过的')]))).toBe('a,b,c,改过的'); // 加的那步后来改了字：留着
  expect(look(rewind([s('a')], [], []))).toBe('a');
});
