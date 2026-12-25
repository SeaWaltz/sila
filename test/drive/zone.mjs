import { guard, sleep, js, check, begin, shot, until } from './help.mjs';
import { zoneId } from '../../src/shared/time.js';
import { zoneOffset } from '../../src/shared/zones.js';
const MIN = 60e3; const H = 3600e3;
// 自己选时区：电脑是哪个时区都一样，按选的算
export const run = guard(async (c) => {
  const p = await begin(c, []); const { sheet } = p; const { store, system, phone } = c; store.local.askedPhone = true;
  const iso = (t) => new Date(t).toISOString().slice(0, 16); const day = (z, t = Date.now(), o = {}) => new Intl.DateTimeFormat('en-CA', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit', ...o }).format(t);
  const head = (z) => { const [, m, d] = day(z).split('-').map(Number); return `${m}月${d}日`; };
  const shows = () => js(sheet, `document.querySelector('#day').textContent`);
  // 假的“提醒事项”和真的一样，只记几点几分，读的时候按当时的时区补回来
  const shift = (t) => { const [, s, h, m] = /UTC([+-])(\d+)(?::(\d+))?/.exec(zoneOffset(zoneId(), t)); return (s === '-' ? -1 : 1) * (+h * 60 + +(m ?? 0)) * MIN; }; const real = (x) => ({ ...x, due: x.wall - shift(x.wall) });
  const items = new Map(); let k = 0; const has = (t) => { const x = [...items.values()].find((i) => i.title === t); return x && real(x); };
  system.phone = { way: 'reminders', every: 60e3, zone: zoneId, connect: async () => ({ who: 'iCloud' }), pull: async () => [...items].map(([ref, x]) => ({ ref, ...real(x) })), push: async (put, remove, wrote) => { for (const x of put) { const ref = x.ref ?? `r${++k}`; items.set(ref, { title: x.title, wall: x.due + shift(x.due), done: false }); wrote(x.key, ref, x.due); } for (const x of remove) { items.delete(x.ref); wrote(x.key, null); } } };
  await phone.connect(); c.openList('settings'); const list = await until(() => c.windows().list?.isVisible() && c.windows().list, 6000, '设置'); await sleep(500);
  const choose = async (id) => { await js(list, `(()=>{const s=document.querySelector('select');s.value=${JSON.stringify(id)};s.dispatchEvent(new Event('change'))})()`); await sleep(500); };
  const now = () => js(list, `document.querySelector('.now').textContent`); const picked = () => js(list, `document.querySelector('select').selectedOptions[0].textContent`);
  check('一开始跟着电脑，并且写明是哪里的时间', (await picked()).startsWith('跟着电脑（') && /现在是 \d+月\d+日 周. \d\d:\d\d（UTC/.test(await now()), [await picked(), await now()]); await shot(list, 'zone-own');

  check('设置最下面写着原作者', /撕啦 [\d.]+\s*原作者 \S+\s*在 GitHub 上看/.test(await js(list, `document.querySelector('.settings .tail').innerText`)), await js(list, `document.querySelector('.settings .tail').innerText`));
  await choose('Asia/Shanghai'); check('选了北京：设置里、纸上都是北京的日期', (await picked()) === '北京（UTC+8）' && (await now()).startsWith(`北京现在是 ${head('Asia/Shanghai')}`) && (await shows()).startsWith(head('Asia/Shanghai')), [await picked(), await now(), await shows()]); await shot(list, 'zone-bj');
  await p.write('后天下午三点开会'); const meet = p.find('后天下午三点开会'); check('写“后天下午三点”：是北京的后天下午三点', iso(meet.due) === `${day('Asia/Shanghai', Date.now() + 48 * H)}T07:00`, iso(meet.due));
  await p.write('半小时后关火'); const fire = p.find('半小时后关火'); const f0 = fire.due; await p.write('每天早上9点吃药'); const pill = p.find('每天早上9点吃药');
  await p.write('交材料'); const paper = p.find('交材料'); sheet.webContents.send('sila:do', 'remind', paper.id); await sleep(200); const target = `${day('Asia/Shanghai', Date.now() + 72 * H)}T16:30`;
  await js(sheet, `document.querySelector('.chips input').value=${JSON.stringify(target)}`); await p.chip('定好'); check('自己填的时间也按北京算', iso(paper.due) === `${target.slice(0, 10)}T08:30`, iso(paper.due));
  check('纸上写的是北京的钟点', (await p.lines()).some((l) => l.startsWith('开会|') && l.includes('15:00')) && (await p.lines()).some((l) => l.startsWith('交材料|') && l.includes('16:30')), await p.lines()); await shot(sheet, 'zone-paper');
  await sleep(1000); check('手机上是同一个时刻', has('后天下午三点开会')?.due === meet.due && has('交材料')?.due === paper.due);

  await choose('America/New_York'); check('换到纽约：三点还是三点，四点半还是四点半', (await p.lines()).some((l) => l.startsWith('开会|') && l.includes('15:00')) && (await p.lines()).some((l) => l.startsWith('交材料|') && l.includes('16:30')) && iso(paper.due) !== `${target.slice(0, 10)}T08:30`, await p.lines());
  check('“半小时后”不动', fire.due === f0); check('每天 9 点：是纽约的 9 点', new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' }).format(pill.due) === '09:00', iso(pill.due));
  await sleep(1000); check('手机上跟着换，一件只有一条', has('后天下午三点开会')?.due === meet.due && has('交材料')?.due === paper.due && [...items.values()].filter((x) => x.title === '交材料').length === 1); check('没动时间的那件，手机上也按新时区重放', has('半小时后关火')?.due === f0 && fire.due === f0, [has('半小时后关火')?.due - f0, fire.due - f0]);
  await phone.sync(true); await sleep(200); check('看过手机以后，纸上的时间没被改掉', fire.due === f0 && has('后天下午三点开会')?.due === meet.due && (await p.lines()).some((l) => l.startsWith('开会|') && l.includes('15:00')));
  c.CALLS.tomorrow(null, [paper.id]); await sleep(150); check('“明早 9 点”是纽约的 9 点', (await p.lines()).some((l) => l.startsWith('交材料|') && l.includes('09:00')), await p.lines()); c.undo(); await sleep(150);
  const at = paper.due; store.update(paper.id, { due: at }); c.CALLS.set(null, 'zone', 'America/New_York'); await sleep(100); check('再选同一个，什么都不变', paper.due === at);
  await choose('Asia/Shanghai'); check('换回北京，回到原来的时刻', iso(meet.due).endsWith('T07:00') && iso(paper.due) === `${target.slice(0, 10)}T08:30`, [iso(meet.due), iso(paper.due)]);
  await choose('Asia/Katmandu'); check('不常用的也能选', (await picked()).includes('Katmandu') && (await now()).includes('UTC+5:45'), await picked());
  await c.CALLS.set(null, 'zone', 'Mars/Base'); check('乱填的不收，回到跟着电脑', store.local.settings.zone === null); await choose('Asia/Shanghai'); store.flush();
  check('记住了，下次打开还是它', store.local.settings.zone === 'Asia/Shanghai'); await choose(''); check('能改回跟着电脑', store.local.settings.zone === null && (await picked()).startsWith('跟着电脑'));
});
