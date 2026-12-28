import { test, expect } from 'bun:test';
import { brief, pieces, split, withoutTime } from '../src/shared/text.js';

const texts = (s) => split(s)?.map((x) => (x.done ? `✓${x.text}` : x.text));
const lists = {
  '买菜\n交电费\n\n回邮件': ['买菜', '交电费', '回邮件'],
  '1. 买菜\n2. 交电费\n3.回邮件': ['买菜', '交电费', '回邮件'],
  '1、买菜\r\n2、交电费': ['买菜', '交电费'],
  '（1）买菜\n（2）交电费': ['买菜', '交电费'],
  '① 买菜\n②交电费': ['买菜', '交电费'],
  '一、买菜\n二、交电费\n十一、回邮件': ['买菜', '交电费', '回邮件'],
  '- 买菜\n* 交电费\n• 回邮件\n·写周报': ['买菜', '交电费', '回邮件', '写周报'],
  '- [ ] 买菜\n- [x] 交电费\n[ ] 回邮件': ['买菜', '✓交电费', '回邮件'],
  '□ 买菜\n☑ 交电费\n✅回邮件\n☑️ 写周报': ['买菜', '✓交电费', '✓回邮件', '✓写周报'],
  '今天：\n1. 买菜\n2. 10:30 开会': ['今天：', '买菜', '10:30 开会'],
  '买菜\n——————\n交电费': ['买菜', '交电费'],
  '牛奶\t2 盒\n鸡蛋\t1 斤': ['牛奶 2 盒', '鸡蛋 1 斤'],
  // 编号像内容的，留着
  '3号交房租\n5、6月份报销\n1.5小时后取快递': ['3号交房租', '5、6月份报销', '1.5小时后取快递'],
  '-5 度，多穿点\n2.0 版上线': ['-5 度，多穿点', '2.0 版上线'],
  '一、二班的作业\n收快递': ['一、二班的作业', '收快递'],
  '2026 年终总结\n1. 写周报': ['2026 年终总结', '1. 写周报'],
};
for (const [s, want] of Object.entries(lists)) test(`拆成一行一件：${s.replace(/\r?\n/g, '⏎')}`, () => expect(texts(s)).toEqual(want));
test('缩进去的，是上面那件的一步', () => {
  const tree = (s) => split(s)?.map((x) => [`${x.done ? '✓' : ''}${x.text}`, ...(x.steps ?? []).map((y) => `${y.done ? '✓' : ''}${y.text}`)].join('>'));
  expect(tree('- 搬家\n  - [x] 约车\n  - [ ] 打包书\n- 交房租')).toEqual(['搬家>✓约车>打包书', '交房租']);
  expect(tree('1. 搬家\n   1) 约车\n   2) 打包书\n2. 交房租')).toEqual(['搬家>约车>打包书', '交房租']);
  expect(tree('1. 搬家\n   2. 约车')).toEqual(['搬家>约车']); // 上下各一行带编号，两行的编号都去掉
  expect(tree('□ 搬家\n　　□ 约车\n　　☑ 打包书')).toEqual(['搬家>约车>✓打包书']);
  expect(tree('搬家\n\t约车\n\t\t找老王\n交房租')).toEqual(['搬家>约车>找老王', '交房租']);
  expect(tree('　　第一段话\n　　第二段话')).toEqual(['第一段话', '第二段话']); // 每段开头都空两格，不是步骤
  expect(tree('    约车\n打包书')).toEqual(['约车', '打包书']);
  expect(tree('买菜\n 交电费')).toEqual(['买菜', '交电费']); // 只歪了一格的不算
});
test('只有一行、只有空行、长得不像清单的，不拆', () => {
  for (const s of ['买菜', '买菜\n\n', '1. 买菜', '', '\n---\n', Array.from({ length: 51 }, (_, i) => `第${i}段`).join('\n')]) expect(split(s)).toBeNull();
});

test('挑出网址，标点和后面的字不算在里面', () => {
  const links = (s) => pieces(s).filter((p) => p.href).map((p) => p.href);
  expect(pieces('看 https://a.cn/x 这篇')).toEqual([{ text: '看 ' }, { text: 'https://a.cn/x', href: 'https://a.cn/x' }, { text: ' 这篇' }]);
  expect(links('看https://a.cn/x这篇，还有（http://b.com/y?z=1&w=2）。www.c.org.')).toEqual(['https://a.cn/x', 'http://b.com/y?z=1&w=2', 'https://www.c.org']);
  expect(links('(https://en.wikipedia.org/wiki/Paper_(material))')).toEqual(['https://en.wikipedia.org/wiki/Paper_(material)']);
  expect(links('[文档](https://a.cn/b)')).toEqual(['https://a.cn/b']);
  expect(links('没有网址，https:// 也不算，a.com 也不算，javascript:alert(1) 更不算')).toEqual([]);
  for (const s of ['看 https://a.cn/x 这篇', 'https://a.cn', '没有', '']) expect(pieces(s).map((p) => p.text).join('')).toBe(s);
});
test('网址写短', () => {
  expect(brief('https://www.example.com/')).toBe('example.com');
  expect(brief('https://github.com/SeaWaltz/sila/releases/latest')).toBe('github.com/SeaWaltz…');
});
test('右边写了几点，左边就不重复：连着的“前”“左右”也收走，“前台”“后续”留着', () => {
  for (const [text, phrase, want] of [
    ['周五前交表', '周五', '交表'], ['周五之前交表', '周五', '交表'], ['下午三点左右取快递', '下午三点', '取快递'], ['8点以后给他打电话', '8点', '给他打电话'], ['明天，交报告', '明天', '交报告'], ['交报告 明天', '明天', '交报告'],
    ['周五前台值班', '周五', '前台值班'], ['明天后续跟进', '明天', '后续跟进'], ['前任的书 明天', '明天', '前任的书'], ['和老王明天见', '明天', '和老王明天见'], ['明天', '明天', '明天'], ['明天前', '明天', '明天前'], ['交表', null, '交表'], ['今天下午三点', '今天…下午三点', '今天下午三点'],
  ]) expect(withoutTime(text, phrase)).toBe(want);
});
