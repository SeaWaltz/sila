import { guard, sleep, js, type, key, check, begin, until } from './help.mjs';
const H = 3600e3; const MIN = 60e3;
export const run = guard(async (c) => {
  const p = await begin(c, ['垫底的']); const { sheet } = p;
  const real = Date.now; let skip = 0; Date.now = () => real() + skip; // 主进程的时间往前跳
  await p.write('10分钟后关火'); const id = p.find('10分钟后关火').id; const get = () => c.store.notes.get(id);
  check('写的时候就认出时间', Math.abs(get().due - real() - 10 * MIN) < 5000);
  let rings = 0; const send = sheet.webContents.send.bind(sheet.webContents); sheet.webContents.send = (ch, ...a) => { if (ch === 'sila:ring') rings++; send(ch, ...a); };
  sheet.hide(); skip = 11 * MIN; c.checkDue(); const lit = () => js(sheet, `!!document.querySelector('#rows .row:first-child.now .ink')`); await until(lit, 3000, '划上荧光笔').catch(() => {}); await sleep(100);
  check('到点：收起来了也会自己出来，排到最上面，划上荧光笔', sheet.isVisible() && get().ringing && (await lit()) && rings === 1, [sheet.isVisible(), get().ringing, await lit(), rings]);
  check('给出四个选择', (await js(sheet, `[...document.querySelectorAll('.chips button')].map(b=>b.textContent).join()`)) === '知道了,10 分钟后,1 小时后,明早');
  c.checkDue(); skip += 11 * MIN; c.checkDue(); check('没理它，10 分钟后再晃一次', rings === 2, rings);
  for (let i = 0; i < 9; i++) { skip += 11 * MIN; c.checkDue(); } check('最多再晃 6 次', rings === 7, rings);
  await p.chip('10 分钟后'); check('选“10 分钟后”', !get().ringing && Math.abs(get().due - Date.now() - 10 * MIN) < 3000);
  skip += 11 * MIN; c.checkDue(); await sleep(250); check('到时真的又叫了', get().ringing);
  await p.box('关火'); check('响着的时候打勾：办完了，不再叫', get().status === 'done' && !get().ringing && (await p.done())[0] === '关火', [get(), await p.done()]); const was = rings; skip += 11 * MIN; c.checkDue(); check('办完的不会再响', rings === was && get().status === 'done');
  await p.box('关火', 400); skip += MIN; c.checkDue(); check('取消勾：回来了，响过的不再响第二遍', get().status === 'desk' && !get().ringing && get().due === null, get());
  c.CALLS.update(null, id, { due: Date.now() - 1000 }); c.checkDue(); await sleep(250);
  await p.chip('明早'); const d = new Date(get().due); check('选“明早”是早上 9 点', d.getHours() === 9 && d > Date.now(), String(d));
  c.CALLS.snooze(null, id, 'ok'); await sleep(150); check('选“知道了”就不再叫', get().due === null && !get().ringing && (await js(sheet, `!document.querySelector('.chips')`)));
  skip = 0; await p.write('明天早上9点交表'); const f = p.find('明天早上9点交表'); const fd = f.due; await p.box('交表'); await p.box('交表', 400); check('还没到点的勾了又取消：提醒还在', f.status === 'desk' && f.due === fd, f);
  const i = (await p.lines()).findIndex((l) => l.includes('关火')); await p.click(i, 0.2); await type(sheet, '，记得开窗'); await key(sheet, 'Return'); await sleep(250);
  check('之后改别的字，不会又冒出提醒', get().text.endsWith('开窗') && get().due === null, get());
  await p.write('明天下午三点开会'); const m = p.find('明天下午三点开会'); const due = m.due; const row = async () => (await p.lines()).findIndex((l) => l.startsWith('开会'));
  await p.click(await row(), 0.2); await type(sheet, '带合同'); await key(sheet, 'Return'); await sleep(200); check('改别的字，时间不动', m.due === due && m.text.endsWith('带合同'));
  await p.click(await row(), 0.9); check('点右边的时间：弹出选择', (await js(sheet, `[...document.querySelectorAll('.chips button')].map((b)=>b.textContent).join()`)).includes('明早 9 点,挑日子,不提醒'));
  await p.chip('1 小时后'); check('手动定时间', Math.abs(m.due - real() - H) < 5000 && m.dueMode === 'manual', m);
  await js(sheet, `(()=>{const r=document.querySelector('[data-id="${m.id}"] .when');r.focus();r.click()})()`); await sleep(100); await p.chip('不提醒'); check('不提醒：真的关了', m.due === null && m.dueMode === 'off');
});
