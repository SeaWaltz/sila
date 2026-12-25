import { app } from 'electron';
import fs from 'node:fs';
export const OUT = process.env.SILA_OUT ?? '/tmp/sila-shots';
fs.mkdirSync(OUT, { recursive: true });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(f, ms = 4000, what = '') { const t = Date.now(); while (Date.now() - t < ms) { const v = await f(); if (v) return v; await sleep(25); } throw new Error(`等不到：${what || f}`); }
export async function shot(win, name) { const i = await win.webContents.capturePage(); fs.writeFileSync(`${OUT}/${name}.png`, i.toPNG()); }
export const js = (win, code) => win.webContents.executeJavaScript(code, true);
export function mouse(win) {
  const wc = win.webContents;
  const send = (type, x, y, more = {}) => {
    const b = win.getBounds();
    wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), globalX: Math.round(b.x + x), globalY: Math.round(b.y + y), button: 'left', ...more });
  };
  return {
    move: (x, y, held) => send('mouseMove', x, y, held ? { modifiers: ['leftButtonDown'] } : { button: undefined }),
    down: (x, y, n = 1) => send('mouseDown', x, y, { clickCount: n }),
    up: (x, y, n = 1) => send('mouseUp', x, y, { clickCount: n }),
    async click(x, y, n = 1) { this.move(x, y); await sleep(20); this.down(x, y, n); this.up(x, y, n); await sleep(30); },
  };
}
export async function type(win, text) { for (const c of text) { if (c === '\n') { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' }); win.webContents.sendInputEvent({ type: 'char', keyCode: '\u000d' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' }); } else await win.webContents.insertText(c); await sleep(4); } await sleep(60); }
export async function key(win, keyCode, modifiers = []) { win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await sleep(40); }
export const checks = [];
export function check(name, ok, detail = '') { checks.push(ok); console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok ? '' : `  ${JSON.stringify(detail)}`}`); }
export function finish(app) { const bad = checks.filter((x) => !x).length; console.log(`${checks.length - bad} 过，${bad} 没过`); app.exit(bad ? 1 : 0); }
export const guard = (f) => async (c) => { try { await f(c); } catch (e) { console.log('  ✗ 中断：', e.stack); checks.push(false); } finish(c.app); };
export const p0 = {};
/** 每组测试都从一张干净的纸开始 */
/** 测试窗口就开在屏幕上，有人正用着电脑：不收真鼠标，免得混进来。sendInputEvent 送的照样收 */
function deaf(w) { w.setIgnoreMouseEvents(true); w.setIgnoreMouseEvents = () => {}; }
export async function begin(c, texts = []) {
  const { sheet, stage } = c.windows();
  for (const w of [sheet, stage]) w.webContents.on('console-message', (e) => { if (e.level !== 'info') console.log('[页面]', e.level, e.message, e.lineNumber); });
  await until(() => sheet.isVisible(), 8000, '纸'); await sleep(250);
  deaf(sheet); app.on('browser-window-created', (_, w) => deaf(w));
  sheet.webContents.debugger.attach('1.3'); await sheet.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  p0.peek = (await js(sheet, `document.querySelector('#lift').classList.contains('peek')`)); if (c.store.local.sheet.peek ?? true) { sheet.webContents.send('sila:do', 'peek'); await sleep(80); } // 收成一条另外测，别的都摊开着测
  p0.first = c.onPaper().map((n) => `${n.status}|${n.text}`);
  for (const n of c.onPaper()) c.store.remove(n.id);
  sheet.setBounds({ ...sheet.getBounds(), x: 700, y: 150 }); c.store.local.sheet.at = { x: 700, y: 150 };
  let k = 0; for (const t of texts) { c.CALLS.add(null, typeof t === 'string' ? { text: t } : t); c.store.update([...c.store.notes.values()].at(-1).id, { createdAt: Date.now() - 1000 + k++ }); }
  c.CALLS.update(null, 'none', {}); await sleep(500);
  const p = {
    sheet, stage, m: mouse(sheet),
    lines: () => js(sheet, `[...document.querySelectorAll('#rows .row')].map(r=>r.querySelector('.txt').innerText+'|'+(r.querySelector('.when').innerText||''))`),
    at: (i, fx = 0.5) => js(sheet, `(()=>{const r=document.querySelectorAll('#rows .row')[${i}].getBoundingClientRect();return [r.left+r.width*${fx},r.top+24]})()`),
    find: (text) => [...c.store.notes.values()].find((n) => n.text === text),
    idle: async () => { await until(() => !c.tearState()?.busy, 6000, '撕完'); await sleep(380); },
    /** 办完的那半截 */
    done: () => js(sheet, `document.querySelector('#done').hidden?[]:[...document.querySelectorAll('#items .row')].map(r=>r.querySelector('.txt').innerText)`),
    left: () => js(sheet, `document.querySelector('#left').textContent`),
    /** 点某件事左边的框 */
    async box(text, wait = 1100) { const at = await js(sheet, `(()=>{const r=[...document.querySelectorAll('.row')].find(r=>r.querySelector('.txt').innerText===${JSON.stringify(text)}).querySelector('.box').getBoundingClientRect();return [r.left+23,r.top+r.height/2]})()`); await p.m.click(...at); await sleep(wait); },
    async pull(fx, fy, dx, dy, ms) {
      const [x, y] = await js(sheet, `(()=>{const r=document.querySelector('#done').getBoundingClientRect();return [r.left+r.width*${fx},r.top+r.height*${fy}]})()`); p.m.move(x, y); await sleep(30); p.m.down(x, y); await sleep(10);
      const n = Math.max(2, Math.round(ms / 16)); for (let j = 1; j <= n; j++) { p.m.move(x + dx * j / n, y + dy * j / n, true); await sleep(16); }
      p.m.up(x + dx, y + dy);
    },
    async click(i, fx) { const [x, y] = await p.at(i, fx); await p.m.click(x, y); await sleep(200); },
    chip: async (label) => { await js(sheet, `[...document.querySelectorAll('.chips button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`); await sleep(180); },
    async write(text) { await js(sheet, `document.querySelector('#write').focus()`); await type(sheet, text); await key(sheet, 'Return'); await sleep(250); },
  };
  return p;
}
