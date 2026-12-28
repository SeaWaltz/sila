import fs from 'node:fs';
import path from 'node:path';
import { guard, begin, check, js, shot, sleep, until } from './help.mjs';
export const run = guard(async (c) => {
  const p = await begin(c, ['一', '二', '三', '四', '五']); const { sheet } = p; const { store } = c; const file = (t) => path.join(store.dir, `${p.find(t).id}.json`);
  const tip = () => js(sheet, `(()=>{const t=document.querySelector('#tip');return t.hidden?'':t.innerText.replace(/\\s+/g,' ')})()`);
  const press = async (win, label) => { await js(win, `[...document.querySelectorAll('button')].filter(b=>b.textContent==='${label}')[0].click()`); await sleep(400); };
  const names = async () => (await p.lines()).map((l) => l[0]).join('');
  check('头一回装的：不说“多了什么”', !(await tip()).includes('这版')); const told = store.local.news; delete store.local.news; c.CALLS.update(null, 'none', {}); await sleep(250); const news = await tip(); await shot(sheet, 'news'); await press(sheet, '知道了'); check('从旧版升上来的：说一次多了什么，点“知道了”就不再说', news.includes('⋯') && (await tip()) === '' && told && store.local.news === told, [news, await tip()]);
  store.backedUp = 0; store.backup('2026-12-26'); check('备份存在另一个文件夹里，不跟着网盘走', store.backups()[0].notes.length === 5 && !store.backupDir.startsWith(store.dir));
  fs.rmSync(file('一')); await until(async () => (await names()) === '二三四五', 8000, '少了一件'); check('少了一件：不嚷嚷', (await tip()) === '', await tip());
  for (const t of ['二', '三']) fs.rmSync(file(t)); await until(tip, 9000, '说一声'); check('一下子没了好几件：纸顶上说一声', (await tip()).includes('有 3 件突然不见了') && (await names()) === '四五', await tip());
  await press(sheet, '拿回来'); check('拿回来：都回来了，还在原来的先后', (await names()) === '一二三四五' && (await tip()) === '' && fs.existsSync(file('一')), [await names(), await tip()]);
  for (const t of ['一', '二', '三']) fs.rmSync(file(t)); await until(tip, 9000, '又说一声'); await press(sheet, '本来就不要了'); check('本来就不要了：不再问', (await tip()) === '' && (await names()) === '四五' && !store.missing().length, await tip());
  fs.rmSync(file('四')); await until(async () => (await names()) === '五', 8000, '少了四');
  c.openList('settings'); const list = () => c.windows().list; await until(() => list()?.isVisible(), 6000, '设置'); await sleep(500); const row = () => js(list(), `document.querySelector('#backup').innerText.replace(/\\s+/g,' ')`);
  check('设置里看得到少了哪件', /备份里有 1 件，现在找不到了： 四 拿回来/.test(await row()), await row()); await press(list(), '拿回来'); check('点一下就拿回来', (await names()) === '四五' && (await row()).includes('一件都没少'), [await names(), await row()]);
  { const n = p.find('五'); store.flush(); fs.writeFileSync(file('五'), '{"id":'); const bad = file('五'); const old = new Date(Date.now() - 3600e3); fs.utimesSync(bad, old, old); store.open(); check('文件写坏了：打开时用备份补上', store.notes.get(n.id)?.text === '五' && JSON.parse(fs.readFileSync(bad, 'utf8')).text === '五'); c.CALLS.update(null, 'none', {}); await sleep(200); }

  // 换屏幕。拿真屏幕的一角当“剩下的那块”
  const { screen } = c; const real = screen.getDisplayMatching; const whole = real(sheet.getBounds()); const area = whole.workArea; const small = { x: area.x, y: area.y, width: 620, height: 420 };
  const b = sheet.getBounds(); const at = { ...store.local.sheet.at }; const paper = () => js(sheet, `document.querySelector('#lift').getBoundingClientRect().bottom`);
  for (let i = 0; i < 14; i++) c.CALLS.add(null, { text: `凑数 ${i}` }); await sleep(600); const tall = sheet.getBounds().height;
  screen.getDisplayMatching = () => ({ ...whole, workArea: small }); screen.emit('display-removed', {}, whole); await sleep(1300); const in1 = sheet.getBounds();
  check('拔掉屏幕：纸挪到剩下的那块上，整张都在里面', in1.x >= small.x - 20 && in1.x + in1.width <= small.x + small.width + 20 && in1.y + (await paper()) <= small.y + small.height + 2 && in1.height < tall, [in1, await paper(), small]);
  check('写字那行还在', await js(sheet, `(()=>{const r=document.querySelector('#new').getBoundingClientRect();return r.height>30&&r.bottom<=innerHeight})()`)); check('原来放哪儿还记得', store.local.sheet.at.x === at.x && store.local.sheet.at.y === at.y, store.local.sheet.at);
  screen.getDisplayMatching = real; for (const e of ['display-added', 'display-metrics-changed', 'display-metrics-changed']) screen.emit(e, {}, whole, []); await sleep(1300); const out = sheet.getBounds();
  check('接回来：回到原来的地方，也长回去了', out.x === b.x && out.y === b.y && out.height === tall, [b, out, tall]);
});
