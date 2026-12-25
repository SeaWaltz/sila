import { guard, sleep, shot, until, js, mouse } from './help.mjs';
export const run = guard(async (c) => {
  const { sheet, stage } = c.windows();
  for (const w of [sheet, stage]) w.webContents.on('console-message', (e) => console.log('[页面]', e.message, e.sourceId?.split('/').pop(), e.lineNumber));
  await until(() => sheet.isVisible(), 8000, '纸'); c.store.local.sheet.at = { x: 900, y: 120 }; sheet.setBounds({ ...sheet.getBounds(), x: 900, y: 120 }); await sleep(500); await shot(sheet, 'first'); await sleep(5200); await shot(sheet, 'slip'); sheet.webContents.send('sila:do', 'peek'); await sleep(300);
  for (const n of c.onPaper()) c.store.remove(n.id);
  const { parseTime } = await import('../../src/shared/time.js');
  const D = 864e5; let k = 0; const add = (text, o = {}) => { const r = parseTime(text); c.CALLS.add(null, { text, due: r?.due, repeat: r?.repeat, timePhrase: r?.phrase }); const n = [...c.store.notes.values()].at(-1); c.store.update(n.id, { createdAt: Date.now() - 1000 + k++, ...o }); return n; };
  add('把上周的数据整理成表发给小李', { createdAt: Date.now() - 4 * D }); add('明天下午三点和老王过合同，记得带上补充协议和盖章页'); add('回客户邮件'); add('每天晚上9点吃药'); add('取快递 7-3-2041'); add('买猫粮');
  const done = (text, ago) => add(text, { status: 'done', doneAt: Date.now() - ago });
  await sleep(500); await shot(sheet, 'fresh');
  const m = mouse(sheet); const mid = (sel) => js(sheet, `(()=>{const r=${sel}.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`);
  const box = async (i) => m.click(...await mid(`document.querySelectorAll('#rows .row')[${i}].querySelector('.box')`));
  await box(2); for (const q of [90, 200]) { await sleep(q); await shot(sheet, `tick-${q}`); } await sleep(520); for (let i = 0; i < 5; i++) { await shot(sheet, `move-${i}`); await sleep(20); } await sleep(500); await shot(sheet, 'one');
  done('给妈妈回电话', 3600e3); done('报销上个月的打车票', 2 * 3600e3); done('把会议纪要发到群里，顺便问一下周五谁能去现场', D); await sleep(500); await shot(sheet, 'list');
  m.move(150, 330); await sleep(200); await shot(sheet, 'hover');
  const pull = async (fx, fy, path, name, want, ms = 700) => { const [x, y] = await js(sheet, `(()=>{const r=document.querySelector('#done').getBoundingClientRect();return [r.left+r.width*${fx},r.top+r.height*${fy}]})()`); m.move(x, y); await sleep(200); m.down(x, y); let q = 0; const n = Math.round(ms / 16); for (let j = 1; j <= n; j++) { const [dx, dy] = path(j / n); m.move(x + dx, y + dy, true); if (j / n >= want[q]) { await Promise.all([shot(stage, `${name}-${q}`), shot(sheet, `${name}s-${q}`)]); q++; } await sleep(16); } const [dx, dy] = path(1); m.up(x + dx, y + dy); for (let j = 0; j < 7; j++) { await sleep(40); await Promise.all([shot(stage, `${name}-${5 + j}`), shot(sheet, `${name}s-${5 + j}`)]); } await until(() => !c.tearState(), 5000, name); await sleep(450); await shot(sheet, `${name}-after`); };
  await pull(0.85, 0.8, (t) => [-40 * t, 130 * t], 'a', [0.12, 0.25, 0.38, 0.55, 1]);
  c.undo(); await sleep(700); await shot(sheet, 'taped');
  await pull(0.3, 0.6, (t) => [-200 * t, 80 * t], 'b', [0.08, 0.15, 0.22, 0.35, 1]);
  { const [x, y] = await mid(`document.querySelectorAll('#rows .row')[2].querySelector('.txt')`); m.move(x, y); m.down(x, y); for (let j = 1; j <= 8; j++) { m.move(x, y + 5 * j, true); await sleep(16); } await sleep(200); await shot(sheet, 'drag'); m.up(x, y + 40); await sleep(400); }
  c.CALLS.drop(null, c.activeNotes().find((n) => n.text.startsWith('取快递')).id); await box(3); await sleep(1200);
  c.store.update(c.activeNotes().find((n) => n.text === '买猫粮').id, { due: Date.now() - 100 }); c.checkDue(); await sleep(900); await shot(sheet, 'ring');
  await js(sheet, `document.querySelector('#tab').click()`); await sleep(500); await shot(sheet, 'pulled'); await c.CALLS.set(sheet, 'paper', 'dark'); await sleep(250); await shot(sheet, 'pulled-dark'); await c.CALLS.set(sheet, 'paper', 'white'); await js(sheet, `document.querySelector('#tab').click()`); await sleep(300);
  for (const v of ['torn', 'settings']) { c.openList(v); await until(() => c.windows().list?.isVisible()); await sleep(500); await shot(c.windows().list, `list-${v}`); }
  c.undo(); for (const n of c.activeNotes().slice(0, 2)) c.CALLS.tick(null, n.id, true); await sleep(500);
  for (const p of ['cream', 'blue', 'dark']) { await c.CALLS.set(sheet, 'paper', p); await sleep(250); await shot(sheet, p); }
});
