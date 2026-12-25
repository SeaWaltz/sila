import { guard, sleep, js, key, check, begin, shot } from './help.mjs';
const MIN = 60e3; const H = 3600e3;
// 离开又回来、傍晚清一次、开机自动打开
export const run = guard(async (c) => {
  const p = await begin(c, ['垫底的']); const { sheet } = p; const { system, store } = c; store.local.askedPhone = true; // 手机那句话在 phone 里单独测
  const real = Date.now; let skip = 0; Date.now = () => real() + skip;
  let rings = 0; const send = sheet.webContents.send.bind(sheet.webContents); sheet.webContents.send = (ch, ...a) => { if (ch === 'sila:ring') rings++; send(ch, ...a); };
  const tip = () => js(sheet, `document.querySelector('#tip').hidden?'':document.querySelector('#tip p').textContent+'|'+[...document.querySelectorAll('#tip button')].map(b=>b.textContent).join()`);
  const say = async (label) => { await js(sheet, `[...document.querySelectorAll('#tip button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`); await sleep(200); };
  const pass = async (ms, idle = 0) => { skip += ms; system.idle = () => idle; c.checkDue(); await sleep(120); };
  const add = (text, o = {}) => { c.CALLS.add(null, { text }); const n = [...store.notes.values()].at(-1); return store.update(n.id, o); };

  // ── 离开久了 ──
  const a = add('寄合同', { due: real() + 10 * MIN }); const b = add('回客户', { due: real() + 20 * MIN });
  await pass(6 * MIN, 360); check('人不在、没到点：不出声', rings === 0 && (await tip()) === '');
  await pass(5 * MIN, 660); await pass(10 * MIN, 1260); for (let i = 0; i < 9; i++) await pass(11 * MIN, 9999);
  const gone = rings; await pass(60 * MIN, 9999); check('叫够了次数就停', rings === gone, [gone, rings]);
  await pass(MIN, 0); check('一回来：两件合起来只响一声', rings === gone + 1, [gone, rings]);
  check('纸上说清楚错过了几件', (await tip()).startsWith('你不在的时候，2 件到点了|看到了'), await tip()); await shot(sheet, 'missed');
  await pass(11 * MIN, 0); check('回来以后还没理：接着每 10 分钟叫', rings === gone + 2, [gone, rings]);
  await say('看到了'); check('点“看到了”：那句话收掉，事情还标着', (await tip()) === '' && a.ringing && b.ringing);
  await pass(6 * MIN, 330); await pass(MIN, 0); const n1 = rings; check('离开时没再响过，回来就不啰嗦', (await tip()) === '' && n1 === gone + 2, [await tip(), n1]);
  await pass(5 * MIN, 400); await pass(20e3, 0); check('刚响过人就来了：不再响第二声', rings === n1 + 1 && (await tip()).startsWith('你不在'), [n1, rings, await tip()]);
  for (const n of [a, b]) c.CALLS.tick(null, n.id, true); await sleep(200); check('都办完了，那句话自己收掉', (await tip()) === '');
  c.lock(true); const d = add('锁屏时到点', { due: Date.now() + MIN }); await pass(2 * MIN, 0); const n2 = rings; await pass(5 * MIN, 0); check('锁着屏动鼠标，不算回来', rings === n2 && (await tip()) === '', [n2, rings, await tip()]);
  c.lock(false); await pass(1000, 0); check('解锁才算回来，再说一遍', rings === n2 + 1 && (await tip()).startsWith('你不在的时候，1 件'), [n2, rings, await tip()]); c.CALLS.tick(null, d.id, true);
  const e = add('睡着时到点', { due: Date.now() - 30 * MIN }); const f = add('也是', { due: Date.now() - 20 * MIN }); const n3 = rings; await pass(0, 0); check('电脑没开着时过了点的：一起说，只响一声', rings === n3 + 1 && (await tip()).startsWith('你不在的时候，2 件'), [n3, rings, await tip()]);
  for (const n of [e, f]) c.CALLS.tick(null, n.id, true); await sleep(900);

  // ── 傍晚 ──
  const noon = new Date(real()); noon.setHours(17, 50, 0, 0); skip = noon - real(); store.local.lastEvening = '';
  for (const n of c.onPaper()) store.remove(n.id);
  const old = Date.now() - 5 * H; const [x, y, z] = ['整理照片', '买猫粮', '问房租'].map((t) => add(t, { createdAt: old })); const timed = add('开会', { createdAt: old, due: Date.now() + 26 * H }); const fresh = add('刚写的', { createdAt: Date.now() - 10 * MIN });
  c.CALLS.update(null, 'none', {}); await pass(0); check('没到傍晚不问', (await tip()) === '');
  system.idle = () => 900; skip += 20 * MIN; c.checkDue(); await sleep(120); check('到了傍晚但人不在：先不问', (await tip()) === '' && store.local.lastEvening === '');
  const n4 = rings; await pass(MIN, 0); check('人回来了再问，不出声', (await tip()) === '今天没办完的，挪到明天？|都挪,先放着' && rings === n4, await tip());
  const asked = () => js(sheet, `[...document.querySelectorAll('#rows .row')].filter(r=>r.querySelector('.ask')).map(r=>r.querySelector('.txt').innerText).join()`);
  check('只问没写时间的，刚写的不问', (await asked()) === '整理照片,买猫粮,问房租', await asked()); await shot(sheet, 'evening');
  const hit = (text, label) => js(sheet, `[...document.querySelectorAll('#rows .row')].find(r=>r.querySelector('.txt').innerText===${JSON.stringify(text)}).querySelector('.ask').querySelectorAll('button')[${label === '明天' ? 0 : 1}].click()`);
  await hit('整理照片', '明天'); await sleep(200); const t = new Date(x.due); check('点“明天”：定到明早 9 点，不再问它', t.getHours() === 9 && Math.round((t - noon) / H) === 15 && (await asked()) === '买猫粮,问房租', [String(t), await asked()]);
  await hit('买猫粮', '不要了'); await sleep(200); check('点“不要了”：收进撕掉的', y.status === 'torn' && y.dropped && (await asked()) === '问房租');
  c.undo(); await sleep(150); c.undo(); await sleep(200); check('都能撤销', y.status === 'desk' && x.due === null && (await asked()) === '整理照片,买猫粮,问房租', [y.status, x.due, await asked()]);
  await say('都挪'); check('“都挪”：三件一起定到明早，那句话收掉', [x, y, z].every((n) => n.due === t.getTime()) && fresh.due == null && timed.due !== t.getTime() && (await tip()) === '');
  c.undo(); await sleep(150); check('一次撤销，三件都回来', [x, y, z].every((n) => n.due === null));
  await pass(H); check('一天只问一次', (await tip()) === '');
  store.local.lastEvening = ''; await pass(MIN); const again = await tip(); await say('先放着'); check('“先放着”：什么都不动', again !== '' && (await tip()) === '' && [x, y, z].every((n) => n.due === null && n.status === 'desk'));
  await c.CALLS.set(sheet, 'evening', false); store.local.lastEvening = ''; await pass(MIN); check('设置里关掉就不问', (await tip()) === ''); await c.CALLS.set(sheet, 'evening', true);
  await pass(MIN); check('重新打开又会问', (await tip()) !== ''); sheet.webContents.send('sila:do', 'peek'); await sleep(900);
  check('收成一条时，也看得出在问', (await js(sheet, `document.querySelector('#lift').classList.contains('alarm')?document.querySelector('#day').textContent:''`)) === '没办完的，挪到明天？' || (await js(sheet, `!document.querySelector('#lift').classList.contains('peek')`))); await shot(sheet, 'evening-strip');
  sheet.webContents.send('sila:do', 'peek'); await sleep(200); skip += 24 * H; store.local.lastEvening = new Date(Date.now()).toDateString(); c.checkDue(); await sleep(150); check('隔天了，昨天的话不留着', (await tip()) === '', await tip());

  // ── 开机自动打开 ──
  let on = false; let allow = true; const sets = []; Object.assign(system, { login: () => on, setLogin: (v) => { sets.push(v); if (allow) on = v; } }); delete store.local.askedLogin;
  c.CALLS.update(null, 'none', {}); await sleep(200); check('没开就问一次', (await tip()) === '开机就自动打开吗？不开着，到点叫不了你。|自动打开,不用', await tip()); await shot(sheet, 'login');
  await say('不用'); check('选“不用”：不动系统设置，以后不再问', sets.length === 0 && (await tip()) === '' && store.local.askedLogin === true);
  allow = false; delete store.local.askedLogin; c.CALLS.update(null, 'none', {}); await sleep(200); await say('自动打开'); check('系统没让打开：如实说，告诉人去哪加', sets.join() === 'true' && (await tip()).startsWith('系统没让它自动打开'), [sets, await tip()]); await shot(sheet, 'stuck'); await say('算了'); check('“算了”就收掉', (await tip()) === '');
  allow = true; delete store.local.askedLogin; c.CALLS.update(null, 'none', {}); await sleep(200); await say('自动打开'); check('选“自动打开”：真的设上了', on && (await tip()) === '');
  await key(sheet, 'Escape');
});
