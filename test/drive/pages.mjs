import { guard, begin, check, js, key, sleep, type, until } from './help.mjs';
export const run = guard(async (c) => {
  const p = await begin(c, ['交报告', '回邮件', '买灯泡']); const { sheet } = p; const cmd = process.platform === 'darwin' ? 'cmd' : 'ctrl'; c.store.local.askedPhone = true;
  const names = async () => (await p.lines()).map((l) => l.split('|')[0]).join(); const flags = () => js(sheet, `document.querySelector('#flags').hidden?'':[...document.querySelectorAll('.flag')].map((f)=>(f.getAttribute('aria-selected')==='true'?'*':'')+f.textContent+(f.classList.contains('loud')?'!':'')).join()`);
  const color = () => js(sheet, `document.documentElement.dataset.paper`); const say = () => js(sheet, `document.querySelector('#tip').hidden?'':document.querySelector('#tip').innerText.replace(/\\s+/g,'|')`); const act = async (label) => { await js(sheet, `[...document.querySelectorAll('#tip button')].find((b)=>b.textContent===${JSON.stringify(label)}).click()`); await sleep(350); };
  const flag = async (i) => { await p.m.click(...await p.mid('.flag', i)); await sleep(250); }; const offer = () => js(sheet, `(()=>{const u=document.querySelector('#undo');return u.hidden?'':u.textContent})()`); const back = async () => { await js(sheet, `document.activeElement.blur()`); await key(sheet, 'z', [cmd]); await sleep(350); };
  check('只有一张纸：没有标签，和以前一样', (await flags()) === '' && !c.pages().length);

  sheet.setBounds({ ...sheet.getBounds(), y: 0 }); c.store.local.sheet.at.y = -1000; c.showSheet(false); await sleep(200); c.CALLS.pageAdd(); await sleep(400);
  const top = await js(sheet, `document.querySelector('.flag').getBoundingClientRect().top`); check('纸贴着屏幕顶：让出标签的地方，看得见', sheet.getBounds().y + top >= c.screen.getDisplayMatching(sheet.getBounds()).workArea.y - 1, [sheet.getBounds(), top]);
  check('加一张：原来那张叫“待办”，新的摆在最上面，等着起名字，颜色不一样', /^待办,\*/.test(await flags()) && (await names()) === '' && (await color()) === 'cream' && (await js(sheet, `document.activeElement.classList.contains('naming')`)), [await flags(), await names(), await color()]);
  await type(sheet, '家里'); await key(sheet, 'Return'); await sleep(250); check('起好名字：接着就能写', (await flags()) === '待办,*家里' && (await js(sheet, `document.activeElement.id`)) === 'write' && c.pages()[1].text === '家里', await flags());
  sheet.setBounds({ ...sheet.getBounds(), y: 150 }); c.store.local.sheet.at.y = 150;
  await type(sheet, '修水龙头'); await key(sheet, 'Return'); await sleep(250); await p.write('倒垃圾'); check('写的都在这张上', (await names()) === '修水龙头,倒垃圾' && (await p.left()) === '还剩 2 件', await names());
  await flag(0); check('点标签换回去：各是各的', (await flags()) === '*待办,家里' && (await names()) === '交报告,回邮件,买灯泡' && (await color()) === 'white' && (await p.left()) === '还剩 3 件', [await flags(), await names(), await color()]);

  let seen = ''; await p.drag(await p.at(2), await p.mid('.flag', 1), async () => { seen = await js(sheet, `[document.querySelector('.flag.over')?.textContent,document.querySelector('#ghost').hidden,document.querySelector('#ghost').textContent].join()`); });
  check('按住一件拖到标签上：标签亮起来，松手就挪过去', seen === '家里,false,买灯泡' && (await names()) === '交报告,回邮件' && c.pages()[1].id === p.find('买灯泡').page && (await js(sheet, `document.querySelector('#ghost').hidden&&!document.querySelector('.over,.held,.away')`)), [seen, await names()]);
  await back(); check('撤销：又回来了，还在原来的位置', (await names()) === '交报告,回邮件,买灯泡', await names()); c.CALLS.move(null, p.find('买灯泡').id, c.pages()[1].id); await sleep(200);

  await p.box('回邮件'); await key(sheet, '2', [cmd]); await sleep(250); await p.box('倒垃圾'); check('办完的也各归各的', (await p.done()).join() === '倒垃圾' && (await flags()) === '待办,*家里', await p.done());
  await js(sheet, `document.querySelector('#rip').click()`); await sleep(300); await p.idle(); const kept = () => js(sheet, `document.querySelector('#under').hidden?'':document.querySelector('#kept').textContent`);
  check('撕掉的只是这张上办完的', p.find('倒垃圾').status === 'torn' && p.find('回邮件').status === 'done' && (await kept()) === '撕掉的 1 件', [p.find('回邮件').status, await kept()]);
  await flag(0); check('那张的还在，底下也没有压着别的纸撕掉的', (await p.done()).join() === '回邮件' && (await kept()) === '', [await p.done(), await kept()]); await back(); check('撤销撕纸：先换到那张，再粘回来', (await flags()) === '待办,*家里' && (await p.done()).join() === '倒垃圾', [await flags(), await p.done()]);

  await flag(0); const due = (t, more = {}) => { c.store.update(p.find(t).id, { due: Date.now() - 100, ...more }); c.checkDue(); }; due('修水龙头'); await sleep(400);
  check('别的纸上到点了：自己换过去', (await flags()) === '待办,*家里' && (await p.lines())[0] === '修水龙头|到点了', [await flags(), await p.lines()]); await p.chip('知道了');
  await js(sheet, `document.querySelector('#write').focus()`); await type(sheet, '正写着'); due('交报告'); await sleep(400);
  check('正写着字：不打断，那张的标签变黄', (await flags()) === '待办!,*家里' && (await js(sheet, `document.querySelector('#write').innerText`)) === '正写着', await flags()); await key(sheet, 'Escape'); await flag(0); check('换过去就看到它在响', (await p.lines())[0] === '交报告|到点了', await p.lines()); await p.chip('知道了');

  const [fx, fy] = await p.mid('.flag', 1); await p.m.click(fx, fy); await p.m.click(fx, fy, 2); await sleep(150); await js(sheet, `getSelection().selectAllChildren(document.activeElement)`); await type(sheet, '家里的小事'); await js(sheet, `document.activeElement.blur()`); await sleep(250); check('双击标签：改名字', (await flags()) === '待办,*家里的小事', await flags());
  sheet.webContents.send('sila:do', 'name', c.pages()[1].id); await sleep(100); await type(sheet, '乱写'); await key(sheet, 'Escape'); await sleep(150); check('按 Esc 不改', (await flags()) === '待办,*家里的小事', await flags());
  check('拷贝整张：只拷这一张', c.asText() === '□ 修水龙头\n□ 买灯泡\n\n☑ 倒垃圾', c.asText());

  const id = c.pages()[1].id; sheet.webContents.send('sila:do', 'pageDrop', id); await sleep(250); check('不要这张纸了：上面有没办的，先问', (await say()) === '“家里的小事”上还有|2|件没办。|挪到“待办”|一起不要了|先留着', await say());
  await act('先留着'); check('先留着：什么都不动', c.pages().length === 2 && (await say()) === ''); sheet.webContents.send('sila:do', 'pageDrop', id); await sleep(200); await act('挪到“待办”');
  check('挪到旁边那张：没办的都过去，办完的撕下来；只剩一张，标签收起来', (await flags()) === '' && (await names()) === '交报告,修水龙头,买灯泡' && p.find('倒垃圾').status === 'torn' && (await offer()) === '把那张纸拿回来', [await flags(), await names(), await offer()]);
  await js(sheet, `document.querySelector('#undo').click()`); await sleep(350); check('拿回来：原样都在', (await flags()) === '待办,*家里的小事' && (await names()) === '修水龙头,买灯泡' && (await p.done()).join() === '倒垃圾', [await flags(), await names(), await p.done()]);
  sheet.webContents.send('sila:do', 'pageDrop', id); await sleep(200); await act('一起不要了'); check('一起不要了：没办的也收走', (await flags()) === '' && p.find('修水龙头').dropped && p.find('买灯泡').status === 'torn'); await back(); check('撤销键也能拿回来', (await names()) === '修水龙头,买灯泡' && !p.find('修水龙头').dropped, await names());

  c.CALLS.pageAdd(); await sleep(250); await key(sheet, 'Return'); await sleep(250); check('没起名字：给个“第几张”', (await flags()) === '待办,家里的小事,*第 3 张', await flags()); c.CALLS.pageShift(null, c.pages()[2].id, -1); await sleep(200); check('标签能换先后', (await flags()) === '待办,*第 3 张,家里的小事', await flags());
  sheet.webContents.send('sila:do', 'pageDrop', c.pages()[1].id); await sleep(400); check('空的那张：不用问，直接收走', (await flags()) === '*待办,家里的小事' && (await say()) === '', [await flags(), await say()]);

  const hover = (on) => js(sheet, `document.querySelector('#lift').dispatchEvent(new MouseEvent('mouse${on ? 'enter' : 'leave'}'))`); const see = () => js(sheet, `(()=>{const f=document.querySelector('.flag'),r=f.getBoundingClientRect(),s=document.querySelector('#sheet').getBoundingClientRect();return [r.height>10?'看得见':'没有',Math.round(s.top-r.bottom)]})()`); const was = await see();
  await js(sheet, `document.activeElement.blur()`); p.m.move(2, 2); await hover(false); sheet.webContents.send('sila:do', 'peek'); await until(() => js(sheet, `document.querySelector('#lift').classList.contains('peek')`), 9000, '收成一条'); check('收成一条时，标签也收起来', (await see())[0] === '没有', await see());
  due('修水龙头'); await sleep(700); check('收着的时候别的纸上到点：换过去再展开，标签也回来了', (await flags()) === '待办,*家里的小事' && (await p.lines())[0] === '修水龙头|到点了' && (await see()).join() === was.join(), [await flags(), await see(), was]); await p.chip('知道了'); sheet.webContents.send('sila:do', 'peek'); await sleep(300);

  c.store.local.lastEvening = null; const real = Date.now; const six = new Date(); six.setHours(20, 0, 0, 0); let skip = six - real(); Date.now = () => real() + skip; for (const n of c.activeNotes()) c.store.update(n.id, { createdAt: Date.now() - 864e5, due: null }); c.checkDue(); await sleep(300);
  check('傍晚清一次：几张纸上的一起问', /^几张纸上还有\|3\|件没办完，都挪到明天？/.test(await say()), await say()); await act('都挪'); check('都挪到了明天', c.activeNotes().every((n) => n.due > Date.now()), c.activeNotes().map((n) => n.due)); Date.now = real;

  await c.CALLS.set(sheet, 'paper', 'pink'); await sleep(150); check('纸色只换这一张的', (await color()) === 'pink' && c.pages()[1].paper === 'pink' && c.pages()[0].paper === 'white'); c.store.flush();
  const { Store } = await import('../../src/main/store.js'); const again = new Store(process.env.SILA_USER_DATA, () => {}); check('关了再开：几张纸、摆在最上面的那张都在', [...again.notes.values()].filter((n) => n.status === 'page').map((n) => n.text).sort().join() === '家里的小事,待办' && again.local.sheet.page === id); clearInterval(again.poller); again.watcher?.close();
});
