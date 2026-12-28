import { guard, begin, check, js, key, sleep, until } from './help.mjs';
export const run = guard(async (c) => {
  const p = await begin(c, ['一', '二', '三', '四', '五']); const { sheet } = p; await p.box('五');
  const hover = (on) => js(sheet, `document.querySelector('#lift').dispatchEvent(new MouseEvent('mouse${on ? 'enter' : 'leave'}'))`);
  const has = (k) => js(sheet, `document.querySelector('#lift').classList.contains('${k}')`);
  /** 一帧一帧记下来：藏着多长、下半截的底边在哪、抬头在哪、动画还剩几个 */
  const film = (ms) => js(sheet, `new Promise((ok)=>{const L=document.querySelector('#lift'),D=document.querySelector('#done'),H=document.querySelector('header'),R=document.querySelector('#rows'),out=[];const t0=performance.now();const f=(t)=>{out.push([Math.round(t-t0),L.className,D.getBoundingClientRect().bottom,H.getBoundingClientRect().top,R.getBoundingClientRect().top]);if(performance.now()-t0<${ms})requestAnimationFrame(f);else ok(out)};requestAnimationFrame(f)})`);
  const clean = async () => !(await has('rolling')) && (await js(sheet, `document.querySelector('#lift').getAnimations().length`)) === 0;
  const steady = (list, dir) => list.every((v, i) => !i || dir * (v - list[i - 1]) >= -0.5); const biggest = (list) => Math.max(...list.map((v, i) => (i ? Math.abs(v - list[i - 1]) : 0)));
  const still = () => js(sheet, `Promise.all(document.getAnimations().map((a)=>a.finished.catch(()=>{}))).then(()=>0)`); await still(); await sleep(350); // 挤的时候动画会晚一点停，停了再量
  const full = await js(sheet, `document.querySelector('#done').getBoundingClientRect().bottom`); const tall = sheet.getBounds().height;
  p.m.move(2, 2); await sleep(60); await hover(false); sheet.webContents.send('sila:do', 'peek'); await until(() => has('peek'), 9000, '收成一条'); await sleep(500); const low = sheet.getBounds().height; check('收成一条以后窗口也矮了，动画收拾干净', low < 95 && (await clean()), low);

  let run = film(650); await hover(true); let f = await run; let on = f.filter((x) => x[1].includes('rolling')); let foot = on.map((x) => x[2]);
  check('展开：下沿从纸条底下一路往下，不倒退、不跳', on.length >= 10 && foot[0] < 80 && steady(foot, 1) && biggest(foot) < (full - 50) * 0.45, foot);
  check('抬头一直不动，里面的字是从抬头后面出来的', on.every((x) => x[3] === 20) && on[0][4] < 0, on.slice(0, 3));
  check('展开完就干净了，和没收过一样高', (await clean()) && f.at(-1)[2] === full && sheet.getBounds().height === tall, [f.at(-1), full, tall]);
  run = film(1300); await hover(false); f = await run; on = f.filter((x) => x[1].includes('rolling')); foot = on.map((x) => x[2]);
  check('收起：原路卷回去，也不倒退', on.length >= 8 && steady(foot, -1) && foot.at(-1) < 110 && (await has('peek')) && (await clean()), foot); await sleep(500); check('卷完窗口跟着变矮', sheet.getBounds().height === low, sheet.getBounds());

  const half = async (t) => { await until(() => has('rolling'), 3000, '动起来'); await js(sheet, `(()=>{const a=document.querySelector('#lift').getAnimations()[0];a.currentTime=${t};return 0})()`); };
  await hover(true); await half(60); await js(sheet, `(()=>{const L=document.querySelector('#lift');L.dispatchEvent(new MouseEvent('mouseleave'));return 0})()`); await until(() => has('peek'), 4000, '又收回去'); await sleep(450); check('展到一半鼠标走开：过会儿收回去，不会卡在半路', (await clean()) && sheet.getBounds().height === low, sheet.getBounds());
  await hover(true); await sleep(600); await hover(false); await half(120); await hover(true); f = await film(400); check('卷到一半鼠标又回来：从那儿接着展开', !(await has('peek')) && (await clean()) && f.at(-1)[2] === full && steady(f.map((x) => x[2]), 1), f.map((x) => x[2]));
  await hover(false); await until(() => has('peek'), 4000, '收'); await sleep(400); await hover(true); await until(() => has('rolling'), 2000, '展开'); const [x, y] = await js(sheet, `[150, 45]`); p.m.move(x, y); p.m.down(x, y); await sleep(30); const now = await clean(); p.m.up(x, y); check('手已经点下来：马上摊平，不让人对着动的东西点', now); await key(sheet, 'Escape'); await sleep(200); await js(sheet, `document.activeElement.blur()`);
  await hover(false); await sleep(1500); await until(() => has('peek'), 6000, '收'); c.store.update(p.find('一').id, { due: Date.now() - 100 }); c.checkDue(); await sleep(700); check('到点了自己展开，响的在最上面', !(await has('peek')) && (await clean()) && (await p.lines())[0] === '一|到点了', await p.lines()); await p.chip('知道了');
  // 办完的都撕了：纸变短，底下还压着撕掉的那截边
  await hover(true); await sleep(700); await js(sheet, `document.querySelector('#rip').click()`); await sleep(300); await p.idle(); await still(); await sleep(500); const ends = () => js(sheet, `[document.querySelector('#foot'),document.querySelector('#tab')].map((e)=>e.getBoundingClientRect().bottom)`); const lie = await ends();
  await hover(false); await until(() => has('peek'), 6000, '收'); await sleep(450); run = js(sheet, `new Promise((ok)=>{const out=[];const q=(s)=>document.querySelector(s).getBoundingClientRect().bottom;const t0=performance.now();const f=()=>{if(document.querySelector('#lift').classList.contains('rolling'))out.push([q('#foot'),q('#tab')]);if(performance.now()-t0<700)requestAnimationFrame(f);else ok(out)};requestAnimationFrame(f)})`); await hover(true); f = await run;
  check('没有办完的、底下压着撕掉的：两截都从纸条后面出来，回到原位', f.length >= 10 && f[0][0] < 80 && f[0][1] < 80 && [0, 1].every((k) => steady(f.map((q) => q[k]), 1)) && (await ends()).join() === lie.join() && (await clean()), [f[0], f.at(-1), await ends(), lie]); await hover(false);
  await sheet.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); await until(() => has('peek'), 6000, '收'); run = film(400); await hover(true); f = await run; check('系统里关了动画的：直接摊开', f.every((q) => !q[1].includes('rolling')) && !(await has('peek')), f.map((q) => q[1]).filter((q, i, a) => q !== a[i - 1]));
});
