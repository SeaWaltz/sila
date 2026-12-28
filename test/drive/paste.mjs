import { shell } from 'electron';
import { guard, begin, check, js, key, sleep, type, until } from './help.mjs';
import { split } from '../../src/shared/text.js';
export const run = guard(async (c) => {
  const p = await begin(c, ['原来就有的']); const { sheet } = p; const cmd = process.platform === 'darwin' ? 'cmd' : 'ctrl';
  const opened = []; shell.openExternal = async (u) => { opened.push(u); };
  const paste = async (text) => { const r = await js(sheet, `(()=>{const w=document.querySelector('#write');w.focus();const d=new DataTransfer();d.setData('text/plain',${JSON.stringify(text)});const e=new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true});w.dispatchEvent(e);return e.defaultPrevented})()`); await sleep(350); return r; };
  const offer = () => js(sheet, `(()=>{const u=document.querySelector('#undo');return u.hidden?'':u.textContent})()`);
  const back = async () => { await js(sheet, `document.activeElement.blur()`); await key(sheet, 'z', [cmd]); await sleep(350); };
  const three = async () => (await p.lines()).join() === '原来就有的|,买猫粮|,交报告|明天 15:00' && (await p.done()).join() === '回客户邮件';

  await paste('- [ ] 买猫粮\n- [x] 回客户邮件\n\n- [ ] 明天下午三点交报告\n');
  check('粘进来一串：一行一件，符号去掉，时间照样认，打过勾的归到办完的里', await three(), [await p.lines(), await p.done()]);
  check('问一句是不是其实是一件', (await offer()) === '合成一件' && !(await js(sheet, `document.querySelector('#write').innerText.trim()`)), await offer());
  await js(sheet, `document.querySelector('#undo').click()`); await sleep(350); const whole = p.find('买猫粮\n回客户邮件\n明天下午三点交报告');
  check('合成一件：几行都在一件里，时间还在', c.onPaper().length === 2 && new Date(whole?.due).getHours() === 15, c.onPaper().map((n) => n.text));
  await back(); check('撤销：又分成几件，打过勾的还是打着勾', await three(), [await p.lines(), await p.done()]);
  await back(); check('再撤销：整串拿走，原来的不动', (await p.lines()).join() === '原来就有的|' && !(await p.done()).length, await p.lines());
  await js(sheet, `document.querySelector('#write').focus()`); await type(sheet, '买'); await paste('1. 苹果\n2. 梨'); check('行里已经写了字：接在第一件前面', (await p.lines()).slice(1).join() === '买苹果|,梨|', await p.lines());
  c.CALLS.update(null, p.find('梨').id, { text: '梨，要脆的' }); await sleep(150); await back(); check('粘完又改过的，撤销时留着', (await p.lines()).join() === '原来就有的|,梨，要脆的|', await p.lines());
  check('只有一行：照平常粘贴', !(await paste('就一行字')) && c.onPaper().length === 2);
  await paste(Array.from({ length: 51 }, (_, i) => `第 ${i} 行`).join('\n')); check('太长的不拆，当一段字粘贴', c.onPaper().length === 2, c.onPaper().length);

  await p.write('看 https://a.example/2026/12/28/9?x=(1) 这篇'); const n = c.activeNotes().at(-1);
  const link = (sel = '#rows') => js(sheet, `(()=>{const a=document.querySelector('${sel} a');if(!a)return null;const r=a.getClientRects()[0];return {x:r.left+r.width/2,y:r.top+r.height/2,text:a.textContent,href:a.getAttribute('href')}})()`);
  const editing = () => js(sheet, `document.querySelector('[contenteditable].txt:not(#write)')?.innerText??''`);
  const a = await link(); check('网址能点，里面的数字不当成时间', a?.text === 'a.example/2026/12/2…' && a.href === 'https://a.example/2026/12/28/9?x=(1)' && !n.due, [a, n]);
  await p.m.click(a.x, a.y); await sleep(200); check('点网址：交给浏览器打开，不会变成改字', opened.join() === a.href && !(await editing()), [opened, await editing()]);
  await p.click(c.activeNotes().length - 1, 0.15); check('点旁边的字：照样改，看到的是完整网址', (await editing()) === n.text, await editing()); await key(sheet, 'Escape'); await sleep(150);
  c.CALLS.tick(null, n.id, true); await until(() => link('#items'), 3000, '归到办完的里'); await sleep(900); const d = await link('#items');
  await p.m.click(d.x, d.y); await sleep(250); check('办完的那半截里，网址也能点', opened.length === 2 && n.status === 'done', opened);
  p.m.move(d.x, d.y); await sleep(40); p.m.down(d.x, d.y); for (let k = 1; k <= 22; k++) { p.m.move(d.x - 2 * k, d.y + 9 * k, true); await sleep(16); } p.m.up(d.x - 44, d.y + 198); await p.idle();
  check('按住网址往下扯：是撕纸，不是点开', opened.length === 2 && n.status === 'torn', [opened, n.status]);

  c.CALLS.add(null, { text: '第一行\n第二行' }); c.CALLS.add(null, { text: '量体温' }); const own = p.find('量体温'); c.CALLS.update(null, own.id, { due: new Date(Date.now() + 3 * 864e5).setHours(7, 30, 0, 0), dueMode: 'manual' }); c.CALLS.add(null, { text: '打过勾的' }); c.CALLS.tick(null, p.find('打过勾的').id, true); await sleep(300);
  const text = c.asText(); const again = split(text);
  check('拷贝整张：没办的、办完的分开写，时间也带上', /^□ 原来就有的\n□ 梨，要脆的\n□ 第一行，第二行\n□ 量体温（[^）]+ 07:30）\n\n☑ 打过勾的$/.test(text), text);
  check('粘回来还是一件一件的，勾也在', again.map((x) => `${x.done ? '勾' : ''}${x.text[0]}`).join() === '原,梨,第,量,勾打', again);
});
