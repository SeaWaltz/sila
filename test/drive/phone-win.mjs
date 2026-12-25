import http from 'node:http';
import { guard, sleep, js, check, begin, shot, until } from './help.mjs';
import { icloud } from '../../src/main/icloud.js';
// Windows 这条路：真的发请求，对面是本机上仿苹果的日历服务器
const MIN = 60e3; const H = 3600e3;
const PASS = 'abcd-efgh-ijkl-mnop';

/** 仿苹果的日历服务器：要密码、会跳转、日历要先建 */
async function fakeApple() {
  const me = { cals: new Map(), seen: [], refuse: null };
  const server = http.createServer(async (q, r) => {
    let body = ''; for await (const d of q.setEncoding('utf8')) body += d;
    me.seen.push(`${q.method} ${q.url}`);
    const say = (status, text = '', headers = {}) => { r.writeHead(status, { 'Content-Type': 'text/xml', ...headers }); r.end(text); };
    const multi = (...rs) => say(207, `<?xml version="1.0"?><multistatus xmlns="DAV:">${rs.map(([h, p]) => `<response><href>${h}</href><propstat><prop>${p}</prop><status>HTTP/1.1 200 OK</status></propstat></response>`).join('')}</multistatus>`);
    if (q.url.startsWith('/world') || q.headers.authorization !== `Basic ${Buffer.from(`me@example.com:${PASS}`).toString('base64')}`) return say(401, '', { 'WWW-Authenticate': 'Basic realm="MMCalDav"' });
    if (me.refuse) return say(me.refuse);
    if (q.url === '/china/') return say(301, '', { Location: '/start/' });
    if (q.url === '/start/') return multi(['/', '<current-user-principal><href>/77/principal/</href></current-user-principal>']);
    if (q.url === '/77/principal/') return multi(['/77/principal/', `<calendar-home-set xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">http://127.0.0.1:${server.address().port}/77/calendars/</href></calendar-home-set>`]);
    if (q.url === '/77/calendars/') return multi(['/77/calendars/', '<resourcetype><collection/></resourcetype>'], ['/77/calendars/work/', '<resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype><displayname>工作</displayname>'], ...[...me.cals].map(([u, c]) => [u, `<resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype><displayname>${c.name}</displayname>`]));
    const [, cal, file] = /^(\/77\/calendars\/[^/]+\/)(.*)$/.exec(q.url);
    if (q.method === 'MKCALENDAR') { me.cals.set(cal, { name: /displayname>(.*?)</.exec(body)[1], events: new Map() }); return say(201); }
    const c = me.cals.get(cal);
    if (!c) return say(404);
    if (q.method === 'PUT') { c.events.set(file, body.replace(/\r\n /g, '')); return say(201); }
    if (q.method === 'DELETE') return say(c.events.delete(file) ? 204 : 404);
    return multi([cal, '<getetag/>'], ...(q.headers.depth === '1' ? [...c.events.keys()].map((f) => [cal + f, '<getetag>"1"</getetag>']) : []));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  me.url = `http://127.0.0.1:${server.address().port}`;
  me.events = () => [...me.cals.values()].flatMap((c) => [...c.events.values()]);
  me.titles = () => me.events().map((e) => /SUMMARY:(.*)\r/.exec(e)[1]).sort().join();
  me.stop = () => { server.closeAllConnections(); server.close(); };
  return me;
}

export const run = guard(async (c) => {
  const p = await begin(c, ['垫底的']); const { sheet } = p; const { system, store, phone } = c;
  const real = Date.now; const nine = new Date(real()); nine.setHours(10, 0, 0, 0); let skip = nine - real(); Date.now = () => real() + skip; store.local.lastDigest = new Date(Date.now()).toDateString();
 
  let rings = 0; const send = sheet.webContents.send.bind(sheet.webContents); sheet.webContents.send = (ch, ...a) => { if (ch === 'sila:ring') rings++; send(ch, ...a); };
  const tip = () => js(sheet, `document.querySelector('#tip').hidden?'':document.querySelector('#tip p').textContent+'|'+[...document.querySelectorAll('#tip button')].map(b=>b.textContent).join()`);
  const say = async (label) => { await js(sheet, `[...document.querySelectorAll('#tip button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`); await sleep(250); };
  const add = (text, o = {}) => { c.CALLS.add(null, { text }); return store.update([...store.notes.values()].at(-1).id, o); };
  const pass = async (ms = 0) => { skip += ms; c.checkDue(); await sleep(150); };
  const synced = async () => { await sleep(900); await until(() => !phone.running, 5000, '同步完'); await sleep(60); };

  // ── Windows：iCloud 日历 ──
  const apple = await fakeApple(); let kept = null;
  system.phone = icloud({ request: c.request, vault: { load: () => kept, save: (x) => { kept = x; } }, bases: [`${apple.url}/world/`, `${apple.url}/china/`], allowed: (u) => u.hostname === '127.0.0.1' });
  const m = add('交水电费；带卡, 现金', { due: Date.now() + 2 * H }); c.CALLS.update(null, 'none', {}); c.openList('settings', 'phone'); const list = await until(() => c.windows().list?.isVisible() && c.windows().list, 6000, '设置'); await sleep(500);
  const text = () => js(list, `document.querySelector('#phone')?.innerText`);
  const press = async (label) => { await js(list, `[...document.querySelectorAll('#phone button')].find(b=>(b.getAttribute('aria-label')??b.textContent)===${JSON.stringify(label)}||b.textContent===${JSON.stringify(label)}).click()`); await sleep(120); };
  const isOn = () => js(list, `document.querySelector('#phone .switch').getAttribute('aria-checked')`);
  check('Windows 上说的是日历', (await text()).includes('日历') && !(await text()).includes('提醒事项')); await press('到点时 iPhone 也响'); await sleep(200); await shot(list, 'win-form');
  const fill = async (user, pass) => { await js(list, `(()=>{const [u,w]=document.querySelectorAll('.steps input');u.value=${JSON.stringify(user)};w.value=${JSON.stringify(pass)};w.focus()})()`); await press('连上'); await sleep(900); };
  await js(list, `document.querySelectorAll('.steps input')[0].value='写到一半'`); await js(list, `document.querySelectorAll('.steps input')[0].focus()`); c.CALLS.update(null, m.id, { text: '交水电费；带卡, 现金' }); await sleep(250); check('正填着，别处有变动也不会清掉', (await js(list, `document.activeElement.value`)) === '写到一半');
  await fill('me@example.com', 'MyPassw0rd'); check('填成账户密码：不发出去，告诉人要哪个', apple.seen.length === 0 && (await text()).includes('四组小写字母'), await text()); await shot(list, 'win-shape');
  await fill('me@example.com', 'aaaa-bbbb-cccc-dddd'); check('密码不对：说得出原因', (await text()).includes('账户或密码不对') && kept === null, await text());
  await fill('me@example.com', PASS); await synced(); check('连上了：自己建好“撕啦”日历，事情放进去', (await isOn()) === 'true' && [...apple.cals.values()].map((x) => x.name).join() === '撕啦' && apple.events().length === 1 && apple.titles() === '交水电费；带卡\\, 现金', [await text(), apple.titles()]); await shot(list, 'win-on');
  check('到点的那一刻响', apple.events()[0].includes('TRIGGER:PT0S') && apple.events()[0].includes(`DTSTART:${new Date(m.due).toISOString().replace(/[-:]|\.\d+/g, '')}`));
  c.CALLS.update(null, m.id, { text: '交水电费' }); await synced(); check('改了字，还是那一条', apple.titles() === '交水电费', apple.titles());
  c.CALLS.snooze(null, m.id, 60); await synced(); check('改了时间，旧的拿走', apple.events().length === 1 && apple.events()[0].includes(new Date(m.due).toISOString().replace(/[-:]|\.\d+/g, '')));
  apple.cals.clear(); add('新的一件', { due: Date.now() + H }); await synced(); check('手机上把日历删了：重建，一件不少', apple.titles() === '交水电费,新的一件', apple.titles());
  apple.refuse = 503; add('断网时写的', { due: Date.now() + H }); await synced(); check('苹果那边出毛病：不吓人，自己再试', (await tip()) === '' && phone.fail === 'offline' && (await text()).includes('过一会儿再试'), [await tip(), phone.fail]);
  apple.refuse = null; await pass(2 * MIN); await synced(); check('好了就补上', apple.titles().includes('断网时写的') && phone.fail === null, apple.titles());
  await p.box('交水电费', 300); await synced(); check('打勾，手机日历上就没有了', !apple.titles().includes('交水电费'));
  kept = { ...kept, pass: 'zzzz-zzzz-zzzz-zzzz' }; await phone.sync(true); await sleep(250); check('密码被作废：纸上说一声', (await tip()) === '手机提醒断开了，到点只有电脑会叫你。|去看看,先不管', await tip());
  await say('去看看'); await press('重新填密码'); await fill('me@example.com', PASS); await synced(); check('重新填就接上，不多出重复的', phone.fail === null && apple.titles() === '断网时写的,新的一件' && (await tip()) === '', [phone.fail, apple.titles()]);
  await press('到点时 iPhone 也响'); await sleep(500); check('关掉：日历清空，密码也不留', apple.events().length === 0 && kept === null);
  check('存在本机的设置里没有明文密码', !JSON.stringify(store.local).includes(PASS)); apple.stop(); Date.now = real;
});
