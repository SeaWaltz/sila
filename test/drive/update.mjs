import http from 'node:http'; import crypto from 'node:crypto'; import fs from 'node:fs';
import { guard, sleep, js, check, begin, shot, until } from './help.mjs';
// 有新版：对面是本机上假的 GitHub，联网和下载走真的那一套
export const run = guard(async (c) => {
  const p = await begin(c, ['交房租', '买猫粮']); const { sheet } = p; const { system, store, updater } = c; store.local.askedPhone = true;
  const body = crypto.randomBytes(3e6); let served = body; let slow = 0; let down = false; const seen = []; let version = '9.9.9';
  const server = http.createServer(async (q, r) => {
    seen.push(q.url); const base = `http://127.0.0.1:${server.address().port}`;
    if (down) { r.writeHead(503); return r.end(); }
    if (q.url === '/latest') return r.end(JSON.stringify({ tag_name: `v${version}`, assets: [{ name: `Sila-${version}-win-setup.exe`, size: body.length, digest: `sha256:${crypto.createHash('sha256').update(body).digest('hex')}`, browser_download_url: `${base}/get/Sila-${version}-win-setup.exe` }] }));
    if (q.url.startsWith('/get/')) { r.writeHead(302, { Location: `${base}/store/x` }); return r.end(); }
    if (q.url === '/evil') { r.writeHead(302, { Location: `http://localhost:${server.address().port}/store/x` }); return r.end(); }
    r.writeHead(200, { 'Content-Length': served.length }); for (let i = 0; i < served.length && !r.destroyed; i += 1e5) { r.write(served.subarray(i, i + 1e5)); if (slow) await sleep(slow); } r.end();
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const installed = []; let pages = 0; const ok = (u) => new URL(u).hostname === '127.0.0.1';
  Object.assign(system.update, { platform: 'win32', arch: 'x64', allowed: ok, latest: `http://127.0.0.1:${server.address().port}/latest`, get: (url) => c.request('GET', url, { 'User-Agent': 'Sila' }, undefined, 'github'), download: c.download, install: (f) => { installed.push(fs.readFileSync(f)); }, page: () => { pages++; } });
  const tip = () => js(sheet, `document.querySelector('#tip').hidden?'':document.querySelector('#tip p').textContent+'|'+[...document.querySelectorAll('#tip button')].map(b=>b.textContent).join()`);
  const say = async (label, ms = 250) => { await js(sheet, `[...document.querySelectorAll('#tip button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`); await sleep(ms); };
  c.openList('settings', 'update'); const list = await until(() => c.windows().list?.isVisible() && c.windows().list, 6000, '设置'); await sleep(500);
  const row = () => js(list, `document.querySelector('#update').innerText`); const press = async (label, ms = 400) => { await js(list, `[...document.querySelectorAll('#update button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`); await sleep(ms); };

  check('没问过之前不吭声', (await tip()) === '' && (await row()).includes('还没看过'), await row());
  version = '0.0.1'; await press('现在看看'); check('已经是最新的：设置里说清楚，纸上不吭声', (await row()).includes('已经是最新的') && (await tip()) === '', await row());
  down = true; await press('现在看看'); check('连不上：设置里说一声，纸上不吭声', (await row()).includes('连不上 GitHub') && (await tip()) === '', await row()); down = false;
  version = '9.9.9'; await press('现在看看'); check('有新版：纸顶上说一句', (await tip()) === '撕啦有新版 9.9.9 了。|更新,先不用', await tip()); check('设置里也有“更新”', (await row()).includes('有新版 9.9.9 了，现在是') && (await row()).includes('更新'), await row()); await shot(sheet, 'up-found'); await shot(list, 'up-settings');
  await say('先不用'); check('“先不用”：收掉，设置里还能更新', (await tip()) === '' && (await row()).includes('有新版 9.9.9'));
  slow = 60; await press('更新', 450); const t1 = await tip(); await sleep(600); const t2 = await tip(); const pct = (t) => Number(/(\d+)%/.exec(t)?.[1]); check('点“更新”：看得到下载到哪了', pct(t2) > pct(t1), [t1, t2]); await shot(sheet, 'up-getting');
  await say('取消', 500); check('能取消，下了一半的不留', (await tip()) === '' && updater.phase === 'idle' && !fs.existsSync(system.update.dir), [await tip(), updater.phase]);
  slow = 0; const n = seen.length; await press('更新'); await until(() => updater.phase === 'ready', 5000, '下好'); await sleep(150); check('下好了先等人点，不会突然关掉', (await tip()).startsWith('新版下好了') && installed.length === 0, await tip()); check('下载会跟着 GitHub 跳转', seen.slice(n).join() === '/get/Sila-9.9.9-win-setup.exe,/store/x', seen.slice(n)); await shot(sheet, 'up-ready');
  await say('以后再说'); check('“以后再说”：收掉，设置里还能装', (await tip()) === '' && (await row()).includes('9.9.9 下好了')); await js(list, `[...document.querySelectorAll('#update .btn')][0].click()`); await sleep(300); check('点了才装，装的就是下载的那份', installed.length === 1 && installed[0].equals(body));
  updater.set({ phase: 'idle' }); await sleep(250); served = Buffer.from(body); served[1e6] ^= 1; await press('更新', 900); check('文件被换过：不装，说没下载成', (await tip()) === '新版没下载成，可以去网页上下载。|打开网页,算了' && installed.length === 1, await tip()); await say('打开网页'); check('“打开网页”就开下载页', pages === 1 && (await tip()) === '');
  served = body; updater.found = { ...updater.found, url: `http://127.0.0.1:${server.address().port}/evil` }; await press('更新', 700); check('半路要跳到别人家：停下', updater.phase === 'broke' && installed.length === 1); await say('算了');
  system.update.can = () => false; c.CALLS.update(null, 'none', {}); await sleep(200); await press('去网页下载'); check('免安装的那种：直接开网页', pages === 2 && updater.phase === 'idle');
  delete store.local.update.skip; c.CALLS.update(null, 'none', {}); await sleep(200); const shown = await tip(); await c.CALLS.set(null, 'updates', false); await sleep(200); check('设置里关掉就不再说', shown !== '' && (await tip()) === ''); await c.CALLS.set(null, 'updates', true);
  const due = p.find('交房租'); store.update(due.id, { due: Date.now() - 10 * 60e3 }); c.checkDue(); await sleep(300); check('有事到点时，先说到点的', (await tip()).startsWith('你不在的时候'), await tip());
  server.closeAllConnections(); server.close();
});
