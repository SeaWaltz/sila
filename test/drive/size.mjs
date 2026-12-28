import { guard, begin, check, js, key, shot, sleep, until } from './help.mjs';
const Zs = { small: 0.9, normal: 1, large: 1.15, huge: 1.32 };
export const run = guard(async (c) => {
  const p = await begin(c, ['一', '二', '三', '四']); const { sheet, stage } = p; const cmd = process.platform === 'darwin' ? 'cmd' : 'ctrl'; const area = c.screen.getDisplayMatching(sheet.getBounds()).workArea;
  const real = c.screen.getDisplayMatching; const near = (a, b, d = 1.5) => Math.abs(a - b) <= d;
  /** 纸在屏幕上的左右边 */
  const edges = async () => { const b = sheet.getBounds(); const r = await js(sheet, `(()=>{const r=document.querySelector('#sheet').getBoundingClientRect();return [r.left,r.right,r.top]})()`); return [b.x + r[0], b.x + r[1], b.y + r[2]]; };
  const put = async (x) => { sheet.setBounds({ ...sheet.getBounds(), x }); c.store.local.sheet.at.x = x; await sleep(60); };
  const right = area.x + area.width - 500; await put(right); const was = await edges();
  await c.CALLS.set(sheet, 'size', 'huge'); await sleep(450); const big = await edges();
  check('字调大：整张纸一起大，靠右放的右边不动，顶上也不动', near(big[1], was[1]) && near(big[2], was[2]) && near(big[1] - big[0], 264 * Zs.huge), [was, big]);
  const text = () => js(sheet, `(()=>{const r=document.querySelector('#rows .txt').getBoundingClientRect(),l=document.querySelector('#lift').getBoundingClientRect();return [r.height,innerWidth-l.right,innerHeight-l.bottom]})()`);
  const [h, gx, gy] = await text(); check('窗口刚好装得下，字也跟着大', near(h, 34 * Zs.huge) && gx > 24 && gx < 28 && gy > 24 && gy < 40, [h, gx, gy]);
  await c.CALLS.set(sheet, 'size', 'normal'); await sleep(450); const same = await edges(); check('调回来：还在原来的地方', was.every((v, i) => near(v, same[i])), [was, same]);
  await put(area.x + 100); const left = await edges(); await c.CALLS.set(sheet, 'size', 'huge'); await sleep(450); const l2 = await edges(); check('靠左放的，左边不动', near(left[0], l2[0]) && near(left[2], l2[2]), [left, l2]);

  const size = () => c.store.local.settings.size;
  for (const [k, want] of [['0', 'normal'], ['=', 'large'], ['Plus', 'huge'], ['=', 'huge'], ['-', 'large'], ['-', 'normal'], ['-', 'small'], ['-', 'small'], ['0', 'normal']]) { await key(sheet, k, [cmd]); await sleep(120); if (size() !== want) { check(`按 ${k} 应该是 ${want}`, false, size()); return; } } check('在纸上按加号、减号、0，一档一档变，到头就停', true);
  await js(sheet, `(()=>{for(let i=0;i<5;i++)document.querySelector('#rows').dispatchEvent(new WheelEvent('wheel',{deltaY:-12,ctrlKey:true,bubbles:true,cancelable:true}))})()`); await sleep(200); check('按着 Ctrl 滚一下，大一档', size() === 'large', size());
  await js(sheet, `document.querySelector('#rows').dispatchEvent(new WheelEvent('wheel',{deltaY:-60,bubbles:true}))`); await sleep(150); check('不按 Ctrl 就只是滚', size() === 'large', size());

  // 最大的字下面，该能做的都能做
  await c.CALLS.set(sheet, 'size', 'huge'); sheet.setBounds({ ...sheet.getBounds(), x: 500, y: 120 }); c.store.local.sheet.at = { x: 500, y: 120 }; await sleep(450);
  const names = async () => (await p.lines()).map((l) => l[0]).join('');
  { const row = (i) => js(sheet, `(()=>{const r=document.querySelectorAll('#rows .row')[${i}].getBoundingClientRect();return [r.left+r.width*0.5,r.top+r.height/2,r.height]})()`);
    const [x, y, high] = await row(0); p.m.move(x, y); p.m.down(x, y); for (let k = 1; k <= 10; k++) { p.m.move(x, y + high * 2.1 * k / 10, true); await sleep(16); }
    await sleep(60); const held = (await row(0))[1] - y; check('按住一行拖：贴着鼠标走', near(held, high * 2.1, 2), [held, high * 2.1]); p.m.up(x, y + high * 2.1); await sleep(400); check('放下就换好先后', (await names()) === '二三一四', await names()); }
  await p.box('二', 60); await p.box('三', 1200); check('打勾', (await p.done()).join('') === '三二', await p.done());
  { const [x, y] = await js(sheet, `(()=>{const r=document.querySelector('#done').getBoundingClientRect();return [r.left+r.width*.8,r.top+r.height*.6]})()`); p.m.move(x, y); await sleep(30); p.m.down(x, y); await until(() => c.tearState()?.rect, 2000, '拍好');
    const r = c.tearState().rect; const b = sheet.getBounds(); const d = await js(sheet, `(()=>{const r=document.querySelector('#done').getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()`);
    check('撕的那片和纸上的一样大，位置对得上', near(r.x, b.x + d[0]) && near(r.y, b.y + d[1]) && near(r.w, d[2]) && near(r.h, d[3]) && near(r.w, 264 * Zs.huge), [r, b, d]);
    for (let k = 1; k <= 12; k++) { p.m.move(x - 2 * k, y + 5 * k, true); await sleep(16); } await Promise.all([shot(stage, 'tear-huge'), shot(sheet, 'tear-huge-sheet')]);
    for (let k = 1; k <= 12; k++) { p.m.move(x - 24 - 3 * k, y + 60 + 10 * k, true); await sleep(16); } p.m.up(x - 60, y + 180); await p.idle(); }
  check('撕得下来', !(await p.done()).length && p.find('二').status === 'torn' && (await names()) === '一四', [await p.done(), await names()]);
  await js(sheet, `document.querySelector('#undo').click()`); await sleep(600); check('粘得回来', (await p.done()).join('') === '三二', await p.done()); await shot(sheet, 'taped-huge');
  { const b = sheet.getBounds(); p.m.move(200, 45); p.m.down(200, 45); for (const d of [30, 80]) { sheet.webContents.sendInputEvent({ type: 'mouseMove', x: 200, y: 45, globalX: b.x + 200 - d, globalY: b.y + 45 + d, button: 'left', modifiers: ['leftButtonDown'] }); await sleep(30); } p.m.up(200, 45); await sleep(150); const a = sheet.getBounds(); check('拖得动，大小不变', a.x === b.x - 80 && a.y === b.y + 80 && a.width === b.width && a.height === b.height, [b, a]); }
  for (let i = 0; i < 40; i++) c.CALLS.add(null, { text: `凑数 ${i}` }); await sleep(700);
  { const b = sheet.getBounds(); const a = real(b).workArea; const [foot, pen] = await js(sheet, `[document.querySelector('#done').getBoundingClientRect().bottom,document.querySelector('#new').getBoundingClientRect().height]`); check('写得再多也不会长出屏幕，始终能写', pen > 40 && b.y + foot <= a.y + a.height + 2 && b.y + 20 * Zs.huge >= a.y - 1, { b, a, foot, pen }); }
  c.openList('settings'); const list = () => c.windows().list; await until(() => list()?.isVisible(), 6000, '设置'); await sleep(500);
  check('设置里选着特大，设置窗口的字也大，横着不会溢出', await js(list(), `document.querySelector('.sizes [aria-checked=true]').title==='特大'&&document.querySelector('.set').getBoundingClientRect().width>500&&document.documentElement.scrollWidth<=innerWidth+1`), await js(list(), `[document.querySelector('.sizes [aria-checked=true]').title,document.documentElement.scrollWidth,innerWidth]`));
  await js(list(), `document.querySelector('.sizes [title="标准"]').click()`); await sleep(500); check('点一下就换', size() === 'normal' && sheet.getBounds().width === 304, [size(), sheet.getBounds()]);
});
