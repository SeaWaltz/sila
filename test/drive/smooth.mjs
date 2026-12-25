// 撕得顺不顺：量起手延迟、每一帧的间隔、手和纸差多远
import { guard, sleep, begin, js, check } from './help.mjs';
export const run = guard(async (c) => {
  const p = await begin(c, ['回客户邮件', '和老王过合同', '取快递', '买猫粮', '交报告', '订机票', '写周报', '还书']); const { sheet, stage } = p; const mark = {};
  for (const [w, k] of [[sheet, 'sheet'], [stage, 'stage']]) { const send = w.webContents.send.bind(w.webContents); w.webContents.send = (ch, ...a) => { mark[`${ch.slice(5)}${ch === 'sila:tear' ? `:${a[0]}` : ''}`] ??= Date.now(); send(ch, ...a); }; }
  await js(stage, `(()=>{window.__f=[];let l=0;const f=(t)=>{if(!document.hidden){__f.push([t,performance.timeOrigin+performance.now()])}requestAnimationFrame(f)};requestAnimationFrame(f);0})()`);
  await js(sheet, `(()=>{window.__long=[];new PerformanceObserver((l)=>{for(const e of l.getEntries())__long.push([Math.round(performance.timeOrigin+e.startTime),Math.round(e.duration)])}).observe({entryTypes:['longtask']});0})()`);
  const all = [];
  for (const [k, names] of [['第一次', ['回客户邮件', '取快递', '买猫粮']], ['第二次', ['交报告', '订机票']], ['第三次', ['写周报', '还书']]]) {
    for (const t of names) await p.box(t, 60); await sleep(1200); for (const x in mark) delete mark[x]; await js(stage, `__f.length=0`); await js(sheet, `__long.length=0`);
    const [x, y] = await js(sheet, `(()=>{const r=document.querySelector('#done').getBoundingClientRect();return [r.left+r.width*.8,r.bottom-24]})()`); p.m.move(x, y); await sleep(60); p.m.down(x, y); await sleep(90); const t0 = Date.now(); // 人按下到真正开始挪，至少也有这么久
    for (let j = 1; j <= 40; j++) { p.m.move(x - j, y + 3 * j, true); await sleep(16); } const up = Date.now(); p.m.up(x - 40, y + 120); await p.idle();
    const f = await js(stage, `__f`); const gaps = f.slice(1).map((v, i) => [v[0] - f[i][0], Math.round(v[1] - t0)]); const d = gaps.map((g) => g[0]).sort((a, b) => a - b); const q = (r) => d[Math.floor(d.length * r)]?.toFixed(1);
    const since = (n) => (mark[n] ? mark[n] - t0 : '无'); all.push({ start: since('tear:lifted'), slow: gaps.filter((g) => g[0] > 34).length, worst: d.at(-1) });
    console.log(`${k}: 拍好 ${since('prime')} 开始 ${since('start')} 纸动 ${since('tear:lifted')} 断开 ${since('tear:off')} 松手 ${up - t0} 收场 ${since('clear')} ms | 帧 ${d.length} 中位 ${q(0.5)} 95% ${q(0.95)} 最差 ${d.at(-1)?.toFixed(0)}ms | 卡顿处 ${gaps.filter((g) => g[0] > 25).map((g) => `${g[1]}:${g[0].toFixed(0)}`).join(' ')} | 长任务 ${(await js(sheet, `__long`)).map((l) => `${l[0] - t0}:${l[1]}`).join(' ')}`);
  }
  check('手一动，60 毫秒内纸就跟着动', all.every((a) => a.start < 60), all); check('扯的时候没有明显掉帧', all.every((a) => a.slow <= 1), all);
});
