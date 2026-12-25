import { guard, sleep, js, check, begin, shot, until } from './help.mjs';
import { PhoneError } from '../../src/main/phone.js';
// Mac 这条路：假的“提醒事项”
const MIN = 60e3; const H = 3600e3; const DAY = 24 * H;

/** 假的“提醒事项” */
function fakeReminders() {
  let k = 0;
  const me = { way: 'reminders', every: 2 * MIN, alarms: true, rang: 'ok', items: new Map(), trouble: null, pulls: 0, asked: 0,
    ok() { if (me.trouble) throw new PhoneError(me.trouble); },
    async connect() { me.asked++; await sleep(150); me.ok(); return { who: 'iCloud' }; },
    async pull() { me.pulls++; me.ok(); return [...me.items].map(([ref, x]) => ({ ref, ...x })); },
    async push(put, remove, wrote) { me.ok(); for (const p of put) { const ref = p.ref ?? `r${++k}`; me.items.set(ref, { title: p.title, due: p.due, done: false, alarm: p.alarm ?? me.items.get(ref)?.alarm }); wrote(p.key, ref, p.due); } for (const x of remove) { me.items.delete(x.ref); wrote(x.key, null); } return put.some((p) => 'alarm' in p) ? me.rang : null; } };
  me.get = (title) => [...me.items.values()].find((x) => x.title === title);
  me.titles = () => [...me.items.values()].filter((x) => !x.done).map((x) => x.title).sort().join();
  return me;
}
export const run = guard(async (c) => {
  const p = await begin(c, ['垫底的']); const { sheet } = p; const { system, store, phone } = c;
  const real = Date.now; const nine = new Date(real()); nine.setHours(10, 0, 0, 0); let skip = nine - real(); Date.now = () => real() + skip; store.local.lastDigest = new Date(Date.now()).toDateString();
  const rem = fakeReminders(); system.phone = rem;
  let rings = 0; const send = sheet.webContents.send.bind(sheet.webContents); sheet.webContents.send = (ch, ...a) => { if (ch === 'sila:ring') rings++; send(ch, ...a); };
  let told = 0; system.notify = () => { told++; };
  const tip = () => js(sheet, `document.querySelector('#tip').hidden?'':document.querySelector('#tip p').textContent+'|'+[...document.querySelectorAll('#tip button')].map(b=>b.textContent).join()`);
  const say = async (label) => { await js(sheet, `[...document.querySelectorAll('#tip button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`); await sleep(250); };
  const add = (text, o = {}) => { c.CALLS.add(null, { text }); return store.update([...store.notes.values()].at(-1).id, o); };
  const pass = async (ms = 0) => { skip += ms; c.checkDue(); await sleep(150); };
  const synced = async () => { await sleep(900); await until(() => !phone.running, 5000, '同步完'); await sleep(60); };

  // ── 第一次 ──
  const a = add('寄合同', { due: Date.now() + 5 * MIN }); await synced();
  check('没打开之前，手机那边一次都不碰', rem.asked + rem.pulls + rem.items.size === 0 && (await tip()) === '');
  await pass(6 * MIN); c.CALLS.snooze(null, a.id, 60); await sleep(200);
  check('在电脑上响过一回，才问要不要让手机也响', (await tip()) === '到点时让 iPhone 也响吗？人不在电脑前也不会漏。|去打开,不用', await tip()); await shot(sheet, 'offer');
  await say('去打开'); const list = await until(() => c.windows().list?.isVisible() && c.windows().list, 6000, '设置'); await sleep(500);
  const text = () => js(list, `document.querySelector('#phone')?.innerText`);
  const press = async (label) => { await js(list, `[...document.querySelectorAll('#phone button')].find(b=>(b.getAttribute('aria-label')??b.textContent)===${JSON.stringify(label)}||b.textContent===${JSON.stringify(label)}).click()`); await sleep(120); };
  const isOn = () => js(list, `document.querySelector('#phone .switch').getAttribute('aria-checked')`);
  const seen = () => js(list, `(()=>{const r=document.querySelector('#phone').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight+1})()`);
  check('“去打开”：直接到设置里的那一处，以后不再问', (await seen()) && (await tip()) === '' && (await text()).includes('提醒事项')); await shot(list, 'mac-off');

  // ── Mac：提醒事项 ──
  rem.trouble = 'access'; await press('到点时 iPhone 也响'); check('等人点“允许”时有说明', (await text()).includes('点“允许”'), await text()); await sleep(300);
  check('没允许：说清楚去哪打开，开关不假装开着', (await text()).includes('隐私与安全性') && (await isOn()) === 'false', await text()); await shot(list, 'mac-denied');
  rem.trouble = null; await press('到点时 iPhone 也响'); await synced(); check('允许了：开关打开，写了时间的都放上去', (await isOn()) === 'true' && rem.titles() === '寄合同', [await isOn(), rem.titles()]); await shot(list, 'mac-on');
  await press('让手机响一下试试'); await synced(); check('试一下：说清楚几点会响', /手机 \d\d:\d\d 会响一下/.test(await text()) && rem.titles().includes('手机响了'), await text()); check('没响该看哪儿，逐条写明，也说清按哪里的时间', (await js(list, `[...document.querySelectorAll('#phone li')].map(l=>l.textContent.split('：')[0]).join()`)) === '没有“撕啦”列表,没弹出来,弹出来了，没像闹钟那样响,时间不对', await text());
  const ringing = () => js(list, `(()=>{const r=document.querySelector('#alarm');return r&&[r.querySelector('.switch').getAttribute('aria-checked'),r.querySelector('.bad')?.textContent??''].join('|')})()`);
  const flipAlarm = async () => { await js(list, `document.querySelector('#alarm .switch').click()`); await synced(); };
  check('默认像闹钟一样响，试响那条也是', (await ringing()) === 'true|' && [...rem.items.values()].filter((x) => x.due > Date.now()).every((x) => x.alarm === true), [await ringing(), [...rem.items.values()]]);
  await flipAlarm(); check('关掉：手机上的改回只弹通知，说明也跟着换', (await ringing()) === 'false|' && [...rem.items.values()].filter((x) => x.due > Date.now()).every((x) => x.alarm === false) && (await text()).includes('弹出来了，没声音'), [await ringing(), [...rem.items.values()]]);
  rem.rang = 'none'; await flipAlarm(); check('这台 Mac 设不了：照实说', (await ringing()).startsWith('true|这台 Mac 的系统设不了'), await ringing()); await js(list, `document.querySelector('#alarm').scrollIntoView({block:'end'})`); await sleep(200); await shot(list, 'mac-alarm-none');
  await flipAlarm(); rem.rang = 'ok'; await flipAlarm(); check('能设了：不再说', (await ringing()) === 'true|', await ringing()); await shot(list, 'mac-alarm'); await shot(list, 'mac-trial');
  const b = add('回客户', { due: Date.now() + 30 * MIN }); await synced(); check('新写的马上放上去', rem.titles().includes('回客户'));
  await p.box('回客户', 300); await synced(); check('在纸上打勾，手机上就没有了', !rem.titles().includes('回客户'), rem.titles());
  c.undo(); await synced(); check('撤销，手机上又有了', rem.titles().includes('回客户'));
  c.CALLS.snooze(null, b.id, 60); await synced(); check('推迟一小时，手机上也是新时间，只有一条', [...rem.items.values()].filter((x) => x.title === '回客户').map((x) => x.due).join() === String(b.due));
  const t0 = told; await pass(61 * MIN); check('到点电脑照样响，自己的通知也照样弹', b.ringing && told === t0 + 1, told - t0); rem.get('回客户').done = true; await pass(MIN); await synced();
  check('在手机上打勾，纸上也划掉，不再叫', b.status === 'done' && !b.ringing && (await p.done()).includes('回客户'), b.status);
  c.undo(); await sleep(200); check('那也能撤销，而且不会马上又响', b.status === 'desk' && !b.ringing && b.due === null, [b.status, b.due]);
  rem.get('寄合同') && (rem.get('寄合同').due = Date.now() + 3 * H); await pass(3 * MIN); await synced(); check('在手机上改了时间，纸上跟着改', Math.abs(a.due - Date.now() - 3 * H) < 5 * MIN && !a.ringing, a.due - Date.now());

  // ── 电脑没开着的时候 ──
  const nineToday = new Date(Date.now()); nineToday.setHours(9, 0, 0, 0); const day = { kind: 'day', hour: 9, min: 0 };
  const pill = add('吃药', { due: nineToday.getTime() + DAY, repeat: day }); const mail = add('取快递', { due: Date.now() + 2 * H }); await synced();
  check('每天的事，往后七天都排在手机上', [...rem.items.values()].filter((x) => x.title === '吃药').length === 7);
  skip += 3 * DAY; const r0 = rings; for (const x of rem.items.values()) if (x.title === '取快递' || (x.title === '吃药' && x.due <= Date.now())) x.done = true;
  c.wake(); await sleep(100); check('刚醒来：过了点的先等等手机那边的消息', rings === r0 && !mail.ringing);
  await phone.sync(true); await sleep(200); check('手机上办过的，电脑不再响', mail.status === 'done' && rings === r0, [mail.status, rings - r0]);
  check('每天的事：只记一次办完，本体等明天', pill.status === 'waiting' && pill.due === nineToday.getTime() + 4 * DAY && c.onPaper().filter((n) => n.text === '吃药').length === 1, [pill.status, new Date(pill.due).toString()]);
  const late = add('没人理的', { due: Date.now() - 10 * MIN }); await pass(16e3); check('手机上也没办的，等过之后照样响，也弹通知', late.ringing && rings === r0 + 1 && told > t0 + 1, [late.ringing, rings - r0]);
  for (const n of [late, a, pill]) c.CALLS.drop(null, n.id); await synced();
  const gym = add('拉伸', { due: Date.now() + MIN, repeat: { kind: 'day', hour: new Date(Date.now() + MIN).getHours(), min: new Date(Date.now() + MIN).getMinutes() } }); gym.due = Math.floor(gym.due / MIN) * MIN; await pass(2 * MIN); const r1 = rings; const first = gym.due; skip += DAY; await pass(1000); check('每天的事昨天没理，今天到点重新叫', gym.ringing && gym.due === first + DAY && rings === r1 + 1, [gym.due - first, rings - r1]); c.CALLS.drop(null, gym.id); await synced();

  // ── 断开 ──
  add('订机票', { due: Date.now() + 5 * H }); await synced(); rem.trouble = 'ask'; await phone.sync(true); await sleep(200); check('权限没了：纸上说一声', (await tip()) === '撕啦更新过，手机提醒要重新允许一次。|允许,先不管', await tip()); await shot(sheet, 'cut');
  rem.trouble = null; const n0 = rem.asked; await say('允许'); await synced(); check('点“允许”就地重新接上', rem.asked === n0 + 1 && phone.fail === null && (await tip()) === '');
  await press('到点时 iPhone 也响'); await sleep(300); check('关掉：手机上排好的都收走', rem.titles() === '' && (await isOn()) === 'false', rem.titles()); Date.now = real;
});
