import { guard, sleep, until, js, check, begin } from './help.mjs';
import { parseTime } from '../../src/shared/time.js';
export const run = guard(async (c) => {
  const p = await begin(c, ['别的事']); const real = Date.now; let skip = 0; Date.now = () => real() + skip; const DAY = 24 * 3600e3;
  await p.write('每天早上8点吃药'); const n = p.find('每天早上8点吃药'); const copies = () => [...c.store.notes.values()].filter((x) => x.from?.id === n.id);
  check('认出每天重复', n.repeat?.kind === 'day' && (await p.lines()).includes('吃药|每天 08:00'), await p.lines());
  const due = n.due; await p.box('吃药');
  check('勾掉今天这次：留在办完的里，下次自己回来', n.status === 'waiting' && new Date(n.due).getHours() === 8 && n.due > due && (await p.done()).join() === '吃药' && (await p.lines()).length === 1, [n, await p.done()]);
  await p.box('吃药', 400);
  check('取消勾：回到原样，不会多出一份', n.status === 'desk' && n.due === due && copies().length === 0 && (await p.lines()).join() === '别的事|,吃药|每天 08:00' && (await p.done()).length === 0, await p.lines());
  await p.box('吃药', 150); await p.box('吃药', 400); check('勾错马上再点，也一样', n.status === 'desk' && n.due === due && copies().length === 0 && (await p.lines()).length === 2, await p.lines());
  await p.box('吃药'); const back = n.due; await js(p.sheet, `document.querySelector('#rip').click()`); await sleep(300); await p.idle(); check('办完的那次可以照样撕掉', copies()[0].status === 'torn' && n.status === 'waiting');
  skip = back - real() + 7200e3; c.checkDue(); await sleep(400);
  check('时间到了它回来了（晚开机两小时也补上）', n.status === 'desk' && n.ringing && (await p.lines())[0] === '吃药|到点了', await p.lines());
  c.CALLS.snooze(null, n.id, 'ok'); await sleep(250); const next = n.due; check('知道了：下次响是再下一天', next > Date.now() && next - Date.now() < DAY && !n.ringing);
  await p.box('吃药'); check('按过“知道了”再打勾：明天那次不会被跳过', n.status === 'waiting' && n.due === next, [new Date(n.due), new Date(next)]);
  skip = next - real() + 1000; c.checkDue(); await sleep(300); check('第二天照常回来', n.status === 'desk' && n.ringing); await p.box('吃药'); check('响着直接打勾：再下一天回来', n.status === 'waiting' && n.due - Date.now() < DAY && n.due > Date.now());
  c.CALLS.drop(null, n.id); await until(() => n.status === 'torn', 1000, '不再重复'); skip += 3 * DAY; c.checkDue(); check('“以后都不用了”：不会再回来', n.status === 'torn');
  // 一天两次：勾掉早上的，晚上那次当天就回来
  const eight = new Date(real()); eight.setDate(eight.getDate() + 1); eight.setHours(7, 0, 0, 0); skip = eight - real(); await p.write('每天早晚8点量血压'); const m = p.find('每天早晚8点量血压'); const hour = () => new Date(m.due).getHours();
  check('认出一天两次，下一次是早上', (await p.lines()).some((l) => /^量血压\|每天 8、20\s点$/.test(l)) && hour() === 8, [await p.lines(), new Date(m.due)]);
  skip = m.due - real() + 1000; c.checkDue(); await sleep(300); await p.box('量血压'); check('早上响了勾掉：晚上八点回来，不是明天', m.status === 'waiting' && hour() === 20 && m.due - Date.now() < DAY / 2 + 1000, new Date(m.due));
  skip = m.due - real() + 1000; c.checkDue(); await sleep(300); check('晚上那次照样响', m.status === 'desk' && m.ringing); await p.box('量血压'); check('晚上勾掉：明天早上再来', hour() === 8 && m.due - Date.now() < DAY / 2 + 1000, new Date(m.due)); c.CALLS.drop(null, m.id);
  // 分了几步的，每一次都从头来；没办完的那次撤销来撤销去，也不能跳过下一次
  const eat = parseTime('每天早上8点吃两样药'); const k = c.CALLS.add(null, { text: '每天早上8点吃两样药', due: eat.due, repeat: eat.repeat, timePhrase: eat.phrase, steps: [{ text: '降压药' }, { text: '维生素' }] }); const took = () => k.steps.map((s) => (s.done ? '✓' : '') + s.text).join(); const first = () => c.CALLS.steps(null, k.id, k.steps.map((s, i) => ({ ...s, done: !i }))); const nextTime = async () => { skip = Math.max(k.due - real(), k.ringing ? skip + DAY : 0) + 1000; c.checkDue(); await sleep(60); };
  first(); await nextTime(); check('没到点先办了一步：到点了还算数', k.ringing && took() === '✓降压药,维生素', took()); c.CALLS.snooze(null, k.id, 'ok'); await nextTime(); check('只办了一步就按了“知道了”：第二天从头来', k.ringing && took() === '降压药,维生素', [k.ringing, took()]); first(); await nextTime(); check('办了一步，响着没理：第二天也从头来', k.ringing && took() === '降压药,维生素', [k.ringing, took()]);
  c.CALLS.snooze(null, k.id, 'ok'); const then = k.due; c.CALLS.tick(null, k.id, true); c.undo(); const kept = k.status === 'desk' && k.due === then; c.CALLS.tick(null, k.id, true); check('“知道了”、打勾、撤销、再打勾：明天那次还在', kept && k.due === then && then - Date.now() < DAY, [new Date(k.due), new Date(then)]);
  await nextTime(); c.CALLS.snooze(null, k.id, 'ok'); const then2 = k.due; c.CALLS.update(null, k.id, { due: then2 + 2 * DAY }, true); c.undo(); c.CALLS.tick(null, k.id, true); check('“知道了”、改到别的日子、撤销、再打勾：也一样', k.due === then2, [new Date(k.due), new Date(then2)]); c.CALLS.drop(null, k.id);
  skip = 0; await sleep(3200); c.app.getAppMetrics(); await sleep(3000); const ms = c.app.getAppMetrics(); const cpu = ms.reduce((s, x) => s + x.cpu.percentCPUUsage, 0);
  check(`摆着不动不费电：CPU ${cpu.toFixed(1)}%，内存 ${(ms.reduce((s, x) => s + x.memory.workingSetSize, 0) / 1024).toFixed(0)}MB`, cpu < 2, cpu); console.log(`   CPU ${cpu.toFixed(1)}%`);
});
