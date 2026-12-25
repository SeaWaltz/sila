import { app, BrowserWindow, Menu, Notification, Tray, clipboard, dialog, globalShortcut, ipcMain, nativeImage, net, powerMonitor, protocol, safeStorage, screen, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Store } from './store.js';
import { Phone } from './phone.js';
import { reminders } from './reminders.js';
import { icloud } from './icloud.js';
import { PAGE, Updater } from './update.js';
import { formatDue, nextOccurrence, dayDiff, dayAt, dayKey, hourOf, rezone, setZone, zoneId } from '../shared/time.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAC = process.platform === 'darwin';
const WIN = process.platform === 'win32';
const AUTHOR = 'Asea';
const HOME = 'https://github.com/SeaWaltz/sila';
const MARGIN = 20; // 纸外面留给阴影的一圈
const WIDTH = 264;
const PAPERS = [['white', '白'], ['cream', '米黄'], ['blue', '浅蓝'], ['dark', '深色']];
const MINUTE = 60_000;
const NUDGE_EVERY = 10 * MINUTE;
const NUDGE_MAX = 6;
const AWAY = 5 * 60; // 键盘鼠标这么多秒没动，就当人不在
const EVENING = 18; // 傍晚几点清一次

app.setPath('userData', (!app.isPackaged && process.env.SILA_USER_DATA) || path.join(app.getPath('appData'), 'Sila'));
if (!app.requestSingleInstanceLock()) app.exit(0);

protocol.registerSchemesAsPrivileged([{ scheme: 'sila', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.commandLine.appendSwitch('process-per-site'); // 几个窗口共用一个渲染进程，省内存
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('lang', 'zh-CN');
if (WIN) app.setAppUserModelId('app.sila.notes');

let store;
let phone;
let updater;
let tray;
let sheet;
let list;
let stage;
let quitting = false;
const alive = (w) => w && !w.isDestroyed();
const settings = () => store.local.settings;
/** App 专用密码加密了再存，只有这台电脑上的这个用户解得开 */
const vault = {
  load() { try { return JSON.parse(safeStorage.decryptString(Buffer.from(store.local.vault, 'base64'))); } catch { return null; } },
  save(x) {
    if (x) store.local.vault = safeStorage.encryptString(JSON.stringify(x)).toString('base64');
    else delete store.local.vault;
    store.saveLocal();
  },
};
/** 向系统打听的事。没打包时一律用假的，免得开发和测试改到真电脑的登录项 */
const system = app.isPackaged ? {
  idle: () => powerMonitor.getSystemIdleTime(),
  login: () => app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin,
  setLogin: (on) => app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] }),
  notify(title, body, onClick) {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, silent: true });
    n.on('click', onClick);
    n.show();
  },
  phone: MAC ? reminders(path.join(process.resourcesPath, '../MacOS/sila-reminders')) : icloud({ request, vault }),
  update: {
    platform: process.platform,
    arch: app.runningUnderARM64Translation ? 'arm64' : process.arch,
    dir: path.join(app.getPath('temp'), 'sila-update'),
    /** Windows 上解压直接用的那种，旁边没有卸载程序，装了也不是更新它自己 */
    can: () => MAC || (WIN && fs.readdirSync(path.dirname(app.getPath('exe'))).some((f) => /^Uninstall .*\.exe$/i.test(f))),
    get: (url) => request('GET', url, { 'User-Agent': 'Sila', Accept: 'application/vnd.github+json' }, undefined, 'github'),
    download,
    install,
    page: () => shell.openExternal(PAGE),
  },
} : { idle: () => 0, login: () => true, setLogin() {}, notify() {}, phone: { way: MAC ? 'reminders' : 'calendar', every: 60_000, connect: async () => ({ who: '（开发用的假手机）' }), pull: async () => [], push: async (put, remove, wrote) => { for (const x of put) wrote(x.key, x.key); for (const x of remove) wrote(x.key, null); } },
  update: { platform: process.platform, arch: process.arch, dir: path.join(app.getPath('userData'), 'update'), can: () => true, get: async () => { throw new Error('开发时不联网'); }, download: async () => {}, install() {}, page() {} } };

/** 只管把一个请求发出去，跳转交给 icloud.js 自己判断 */
function request(method, url, headers, body, part = 'icloud') {
  return new Promise((resolve, reject) => {
    const r = net.request({ method, url, redirect: 'manual', session: session.fromPartition(part), credentials: 'omit', cache: 'no-store' });
    const timer = setTimeout(() => { r.abort(); reject(new Error('等太久没回音')); }, 20_000);
    const over = (f) => (x) => { clearTimeout(timer); f(x); };
    for (const [k, v] of Object.entries(headers)) r.setHeader(k, v);
    r.on('redirect', (status, _m, location) => over(resolve)({ status, headers: { location }, text: '' }));
    r.on('response', (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => over(resolve)({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString('utf8') }));
      res.on('error', over(reject));
    });
    r.on('error', over(reject));
    r.end(body);
  });
}

/** 边下边存。一分钟没动静就算断了 */
function download(url, file, { ok, onPart, signal }) {
  return new Promise((resolve, reject) => {
    const r = net.request({ url, redirect: 'manual', session: session.fromPartition('github'), credentials: 'omit', cache: 'no-store' });
    r.setHeader('User-Agent', 'Sila');
    let timer;
    let res;
    const fail = (e) => { clearTimeout(timer); reject(e); r.abort(); res?.destroy(e); };
    const wait = () => { clearTimeout(timer); timer = setTimeout(() => fail(new Error('等太久没回音')), 60_000); };
    signal.addEventListener('abort', () => fail(new Error('取消了')), { once: true });
    r.on('redirect', (_s, _m, to) => { if (ok(to)) { r.followRedirect(); wait(); } else fail(new Error('要去的不是 GitHub，停下了')); });
    r.on('error', fail);
    r.on('response', (x) => {
      res = x;
      if (res.statusCode !== 200) { fail(new Error(`GitHub 回了 ${res.statusCode}`)); return; }
      let n = 0;
      pipeline(res, async function* count(parts) { for await (const d of parts) { n += d.length; wait(); onPart(n); yield d; } }, fs.createWriteStream(file))
        .then(() => { clearTimeout(timer); resolve(); }, fail);
    });
    wait();
    r.end();
  });
}
/** Windows：安装程序会等撕啦退出，装好再打开。Mac：打开安装盘，人把图标拖进去 */
async function install(file) {
  if (MAC) {
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
    setTimeout(() => app.quit(), 1200); // 开着的时候“访达”不让替换
    return;
  }
  await new Promise((resolve, reject) => {
    const p = spawn(file, ['--updated', '--force-run'], { detached: true, stdio: 'ignore' });
    p.on('error', reject);
    p.on('spawn', () => { p.unref(); resolve(); });
  });
  app.quit();
}

// ───────────────────────── 窗口 ─────────────────────────

function createWindow(page, opts) {
  const win = new BrowserWindow({
    show: false,
    fullscreenable: false,
    ...opts,
    webPreferences: { preload: path.join(SRC, 'main/preload.cjs'), sandbox: true, contextIsolation: true, spellcheck: false, backgroundThrottling: false },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (opts.transparent) win.webContents.on('dom-ready', () => win.setBackgroundColor('#00000000')); // 共用进程的窗口会丢掉透明底，补一次
  win.loadURL(`sila://app/renderer/${page}`);
  return win;
}

function float(win, on) {
  win.setAlwaysOnTop(on, on ? 'floating' : 'normal');
  if (MAC) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: on, skipTransformProcessType: true });
}

/** 保证窗口落在某块屏幕里（换了显示器、拔了外接屏之后也看得见） */
function onScreen(b) {
  const a = screen.getDisplayMatching(b).workArea;
  return {
    width: b.width, height: b.height,
    x: Math.round(Math.min(Math.max(b.x, a.x - MARGIN), a.x + a.width - b.width + MARGIN)),
    y: Math.round(Math.min(Math.max(b.y, a.y - MARGIN), a.y + a.height - b.height + MARGIN)),
  };
}

function createSheet() {
  const a = screen.getPrimaryDisplay().workArea;
  const size = { width: WIDTH + MARGIN * 2, height: 300 };
  const saved = (store.local.sheet ??= {});
  if (saved.at && (saved.wide ?? 380) !== size.width) saved.at.x += (saved.wide ?? 380) - size.width; // 以前的纸宽一些，换窄了还贴着原来的右边
  saved.wide = size.width;
  store.saveLocal();
  const at = saved.at ?? { x: a.x + a.width - size.width, y: a.y };
  sheet = createWindow('sheet.html', {
    ...onScreen({ ...size, ...at }), title: '撕啦', frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, maximizable: false, minimizable: false, ...(MAC ? { type: 'panel' } : {}),
  });
  float(sheet, settings().onTop);
  sheet.on('close', (e) => { if (!quitting) { e.preventDefault(); sheet.hide(); } });
  sheet.once('ready-to-show', () => sheet.showInactive());
}

function showSheet(write = true) {
  if (!alive(sheet)) return;
  sheet.setBounds(onScreen(sheet.getBounds()));
  if (write) { sheet.show(); sheet.focus(); sheet.webContents.send('sila:write'); } else sheet.showInactive();
  sheet.moveTop();
}
function toggleSheet() {
  if (alive(sheet) && sheet.isVisible() && sheet.isFocused()) sheet.hide();
  else showSheet();
}

function openList(view = 'torn', at = '') {
  if (alive(list)) { list.show(); list.focus(); list.webContents.send('sila:view', view, at); return; }
  list = createWindow(`list.html?view=${view}&at=${at}`, {
    width: 620, height: 600, minWidth: 460, minHeight: 400, title: '撕啦', backgroundColor: '#f1f1ef',
    ...(MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 20 } } : { autoHideMenuBar: true }),
  });
  list.once('ready-to-show', () => list.show());
}

// ───────────────────────── 便签的增删改 ─────────────────────────

const having = (...status) => [...store.notes.values()].filter((n) => status.includes(n.status));
const activeNotes = () => having('desk');
const onPaper = () => having('desk', 'done'); // 没办的和办完了还没撕的，都在纸上

let refreshTimer;
function refresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (alive(sheet)) sheet.webContents.send('sila:notes', onPaper(), having('torn'), tipNow());
    if (alive(list)) list.webContents.send('sila:changed');
    buildTray();
    phone?.poke();
  }, 30);
}
const EDITABLE = ['text', 'due', 'repeat', 'timePhrase', 'dueMode'];
const editable = (patch) => Object.fromEntries(Object.entries(patch ?? {}).filter(([k]) => EDITABLE.includes(k)));

function patchNote(id, patch) {
  const n = store.update(id, patch);
  if (n) refresh();
  return n;
}

/** 能反悔的事都在这里排着，撤销一次退一步 */
const undos = [];
let undoing = false;
function undoable(fn) { if (!undoing) undos.push(fn); if (undos.length > 50) undos.shift(); }
function undo() {
  undoing = true;
  while (undos.length && undos.pop()() === false); // 已经用别的办法反悔过的，跳过
  undoing = false;
}

/** 打勾 = 办完了，留在纸上。重复的事：办完的是今天这一份，本体等下一次再回来。rang：在手机上响过了 */
function finish(id, rang = false) {
  const n = store.notes.get(id);
  if (n?.status !== 'desk') return false;
  const now = Date.now();
  const done = { status: 'done', doneAt: now, ringing: false, rang: n.ringing || rang };
  let mark = id;
  if (n.repeat) {
    const { id: _own, ...rest } = n;
    mark = store.create({ ...rest, ...done, repeat: null, from: { id, due: n.due } }).id;
    store.update(id, { status: 'waiting', ringing: false, acked: false, due: n.acked ? n.due : nextOccurrence(n.repeat, Math.max(now, n.due ?? 0)) });
  } else store.update(id, done);
  undoable(() => unfinish(mark));
  refresh();
  return true;
}

/** 还没办完：放回没办的里面。已经响过的提醒不再响第二遍 */
function unfinish(id) {
  const n = store.notes.get(id);
  if (!n || !['done', 'torn'].includes(n.status)) return false;
  const now = Date.now();
  const own = n.from && store.notes.get(n.from.id);
  if (own?.status === 'waiting') {
    store.update(own.id, { status: 'desk', ...(n.rang ? { due: nextOccurrence(own.repeat, now), acked: true } : { due: n.from.due }) });
    store.remove(id);
    undoable(() => finish(own.id));
  } else {
    const past = n.rang || (n.status === 'torn' && n.due < now);
    store.update(id, { status: 'desk', doneAt: null, tornAt: null, batch: null, dropped: false, from: null, rang: false, due: !past ? n.due : n.repeat ? nextOccurrence(n.repeat, now) : null });
    undoable(() => finish(id));
  }
  refresh();
  return true;
}

/** 把办完的整片撕掉，记住哪些是一起撕的，粘回来也一起 */
function tearOff(ids, seed) {
  const now = Date.now();
  const batch = `${now}-${seed}`;
  for (const id of ids) if (store.notes.get(id)?.status === 'done') store.update(id, { status: 'torn', tornAt: now, batch, tape: seed });
  undoable(() => restoreBatch(batch));
  refresh();
  return batch;
}
function restoreBatch(batch) {
  const piece = having('torn').filter((n) => n.batch === batch);
  if (!piece.length) return false;
  for (const n of piece) store.update(n.id, { status: 'done', doneAt: n.doneAt ?? n.tornAt, tornAt: null, batch: null });
  if (alive(sheet)) sheet.webContents.send('sila:taped');
  refresh();
  return true;
}

/** 没办，也不要了 */
function discard(id) {
  const n = store.notes.get(id);
  if (!n || n.status === 'torn') return;
  const { status, due, ringing } = n;
  store.update(id, { status: 'torn', tornAt: Date.now(), dropped: true, ringing: false });
  undoable(() => {
    if (!store.notes.get(id)?.dropped) return false;
    store.update(id, { status, due, ringing, tornAt: null, dropped: false });
    refresh();
    return true;
  });
  refresh();
}

function snooze(id, choice) {
  const n = store.notes.get(id);
  if (!n) return;
  const now = Date.now();
  if (choice === 'ok') {
    patchNote(id, { ringing: false, due: n.repeat ? nextOccurrence(n.repeat, now) : null, acked: !!n.repeat }); // 记住今天这次已经响过
  } else {
    patchNote(id, { ringing: false, due: choice === 'morning' ? dayAt(now, hourOf(now) >= 5 ? 1 : 0, 9) : now + choice * MINUTE });
  }
  calm();
}
/** 没有在响的了，纸就不用非得压在最上面 */
function calm() { if (alive(sheet) && !activeNotes().some((x) => x.ringing)) float(sheet, settings().onTop); }

// ───────────────────────── 到点提醒 ─────────────────────────

const nudges = new Map();
let settled = 0; // 刚醒来的这一会儿，先等手机那边的勾传过来，免得为已经办完的事再响
const SETTLE = 15_000;
function wake() {
  store.pull();
  if (phone.on && system.phone.way === 'reminders') {
    settled = Date.now() + SETTLE;
    for (const wait of [4000, SETTLE - 3000]) setTimeout(() => phone.sync(true), wait);
  } else phone.sync(true);
  checkDue();
}
const firstLine = (t) => t.split('\n').map((s) => s.trim()).find(Boolean) ?? '（空白便签）';

const notify = (...args) => system.notify(...args);

/** 几件一起到点只响一声、只弹一条 */
function ring(due, first) {
  if (!alive(sheet)) return;
  float(sheet, true);
  sheet.setBounds(onScreen(sheet.getBounds()));
  sheet.showInactive();
  sheet.moveTop();
  sheet.webContents.send('sila:ring', due[0].id, settings().sound);
  if (!first) return;
  const [n] = due;
  const late = Date.now() - n.due > 5 * MINUTE;
  if (!late && system.phone.way === 'reminders' && due.every((x) => phone.has(x.id, x.due))) return; // Mac 上“提醒事项”自己会弹一条，不弹两条
  if (due.length > 1) notify(late ? `错过了 ${due.length} 件` : `${due.length} 件事到点了`, due.map((x) => firstLine(x.text)).join('、'), () => showSheet(false));
  else notify(late ? `到点了（原定${formatDue(n.due)}）` : '到点了', firstLine(n.text), () => showSheet(false));
}

function checkDue() {
  const now = Date.now();
  const fresh = [];
  const again = [];
  for (const n of having('desk', 'waiting')) {
    if (n.ringing && n.repeat && n.repeat.kind !== 'every' && nextOccurrence(n.repeat, n.due) <= now) { // 上一次一直没理，又到了下一次：重新叫
      let { due } = n;
      for (let t = due; (t = nextOccurrence(n.repeat, t)) && t <= now;) due = t;
      store.update(n.id, { ringing: false, due });
    }
    if (n.ringing) {
      const k = nudges.get(n.id) ?? { n: 0, at: now };
      nudges.set(n.id, k);
      if (k.n < NUDGE_MAX && now - k.at >= NUDGE_EVERY) { k.n++; k.at = now; again.push(n); }
    } else {
      nudges.delete(n.id);
      if (n.due && n.due <= now && !(now < settled && now - n.due > MINUTE)) {
        nudges.set(n.id, { n: 0, at: now });
        fresh.push(store.update(n.id, { ringing: true, acked: false, status: 'desk' }));
      }
    }
  }
  if (fresh.length) {
    if (!store.local.rung) { store.local.rung = true; store.saveLocal(); }
    if (fresh.some((n) => now - n.due > 5 * MINUTE)) missed = true; // 到点时电脑没开着或者睡着了
    ring(fresh.sort((a, b) => a.due - b.due), true);
    refresh();
  } else if (again.length) ring(again, false);
  presence(now);
  morningDigest(now);
  eveningAsk(now);
  phone.beat(now, having('desk').some((n) => n.ringing));
  updater.beat(now);
}

// ── 手机上也提醒 ──
/** 在手机上打了勾。重复的事，勾的可能是电脑没开时的某一次 */
function doneOnPhone(id, due) {
  const n = store.notes.get(id);
  const now = Date.now();
  if (!n?.due || !(due === n.due || (n.repeat && due > n.due && due <= now))) return;
  if (n.status === 'waiting') { store.update(id, { due: nextOccurrence(n.repeat, Math.max(now, n.due)) }); refresh(); } else finish(id, due <= now);
  calm();
}
/** 在手机上改到了别的时间 */
function movedOnPhone(id, due, to) {
  const n = store.notes.get(id);
  if (n?.status !== 'desk' || n.repeat || n.due !== due) return false;
  patchNote(id, { due: to, ringing: false, acked: false, dueMode: 'manual' });
  calm();
  return true;
}
// ── 时区 ──
/** 写好的事也跟着换：写的几点还是几点。每件事记着自己是按哪个时区定的，几台电脑先后换也不会换两遍 */
function changeZone(id) {
  const was = zoneId();
  setZone(id);
  settings().zone = id && zoneId() === id ? id : null;
  for (const n of having('desk', 'waiting')) {
    const from = n.tz ?? was;
    if (from === zoneId()) continue;
    const due = rezone(n, from);
    if (due !== n.due) store.update(n.id, { due });
  }
  if (alive(sheet)) sheet.webContents.send('sila:zone', settings().zone);
}
let cutSeen = null; // 手机断开的事，这一回已经说过了

// ── 人在不在 ──
let away = null; // 从什么时候起不在的
let locked = false;
let missed = false;
function leave(at) { away ??= at; }
function presence(now) {
  const idle = system.idle();
  if (idle >= AWAY) leave(now - idle * 1000);
  else if (away !== null && !locked && idle < 20) back(now);
}
/** 人回来了：不在的时候响过、还没理的，合起来再说一遍，之后重新数 */
function back(now) {
  const since = away;
  away = null;
  const due = activeNotes().filter((n) => n.ringing && (nudges.get(n.id)?.at ?? 0) >= since).sort((a, b) => a.due - b.due);
  if (!due.length) return;
  const last = Math.max(...due.map((n) => nudges.get(n.id).at));
  for (const n of due) nudges.set(n.id, { n: 0, at: now });
  missed = true;
  if (now - last > 90_000) ring(due, true); // 刚响过就不再响一遍，多半就是听见了才过来的
  refresh();
}

// ── 纸顶上的一句话，一次只说一条 ──
let evening = null; // 今天傍晚问过、还没答：几点问的
const sameDay = (a, b) => dayDiff(a, b) === 0;
/** 没写时间、也不是刚写的：最容易一直放着 */
const loose = (at) => activeNotes().filter((n) => !n.due && !n.ringing && n.createdAt <= at - 2 * 60 * MINUTE);
function tipNow() {
  const n = activeNotes().filter((x) => x.ringing).length;
  if (!n) missed = false;
  if (missed) return { kind: 'missed', n };
  const up = updater.tip();
  if (up && up.kind !== 'update') return up; // 人点了更新，正等着呢
  if (!phone.broken) cutSeen = null;
  else if (cutSeen !== phone.fail) return { kind: 'cut', why: phone.fail };
  if (evening !== null) {
    const ids = sameDay(evening, Date.now()) ? loose(evening).map((x) => x.id) : [];
    if (ids.length) return { kind: 'evening', ids };
    evening = null;
  }
  if (!store.local.askedLogin && !system.login() && (!store.firstRun || [...store.notes.values()].some((x) => x.due))) return { kind: 'login' };
  if (up) return up;
  if (store.local.rung && !n && !phone.on && !store.local.askedPhone) return { kind: 'phone' }; // 在电脑上响过一回，才说得明白手机响有什么用
  return null;
}
function eveningAsk(now) {
  const h = hourOf(now);
  const today = dayKey(now);
  if (evening !== null && !sameDay(evening, now)) refresh(); // 隔天了，昨天的话收掉
  if (!settings().evening || h < EVENING || h >= 23 || away !== null || store.local.lastEvening === today) return;
  store.local.lastEvening = today;
  store.saveLocal();
  const { length } = loose(now);
  if (!length || !alive(sheet)) return;
  evening = now;
  sheet.showInactive(); // 安安静静露出来，不响，也不抢正在用的窗口
  notify(`还有 ${length} 件没办`, '要挪到明天，还是不要了？', () => { showSheet(false); sheet.webContents.send('sila:open'); });
  refresh();
}
function tomorrow(ids) {
  const at = dayAt(Date.now(), 1, 9);
  const was = [];
  for (const id of ids) {
    const n = store.notes.get(id);
    if (n?.status !== 'desk') continue;
    was.push([id, { due: n.due, repeat: n.repeat, dueMode: n.dueMode }]);
    store.update(id, { due: at, repeat: null, dueMode: 'manual', acked: false });
  }
  if (was.length) undoable(() => {
    const left = was.filter(([id]) => store.notes.get(id)?.status === 'desk' && store.notes.get(id).due === at);
    for (const [id, old] of left) store.update(id, old);
    refresh();
    return left.length > 0;
  });
  refresh();
}

/** 每天早上说一句还有几件没办，最旧的是哪件 */
function morningDigest(now) {
  const today = dayKey(now);
  if (!settings().morning || hourOf(now) < 9 || store.local.lastDigest === today) return;
  store.local.lastDigest = today;
  store.saveLocal();
  const old = activeNotes().filter((n) => dayDiff(now, n.createdAt) > 0).sort((a, b) => a.createdAt - b.createdAt);
  if (!old.length) return;
  notify(`还有 ${activeNotes().length} 件事没办`, `最旧的是 ${dayDiff(now, old[0].createdAt)} 天前的「${firstLine(old[0].text)}」`, () => showSheet(false));
}

// ───────────────────────── 撕纸的舞台 ─────────────────────────
// 一层盖住整块屏幕、鼠标点得穿的透明窗口。撕之前先把那张纸拍下来交给它演。

let tear = null;
let stageDisplay = null;

function createStage() {
  stage = createWindow('stage.html', {
    x: 0, y: 0, width: 100, height: 100, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, focusable: false, resizable: false,
    skipTaskbar: true, enableLargerThanScreen: true, ...(MAC ? { type: 'panel' } : {}),
  });
  stage.setIgnoreMouseEvents(true);
  stage.setAlwaysOnTop(true, 'screen-saver');
  if (MAC) stage.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
}
function placeStage(display) {
  if (stageDisplay === display.id) return;
  stageDisplay = display.id;
  stage.setBounds(display.bounds);
  const b = stage.getBounds();
  stage.webContents.send('sila:origin', { x: b.x, y: b.y });
}

async function primeTear(win, rect) {
  const ids = having('done').map((n) => n.id);
  if (tear?.busy || !ids.length) return false;
  const mine = (tear = { win, ids, busy: false });
  const wb = win.getBounds();
  const image = await win.webContents.capturePage({ x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.w), height: Math.round(rect.h) });
  if (tear !== mine || !alive(win)) return false;
  const scale = Math.max(...image.getScaleFactors());
  const size = image.getSize(scale);
  const pixels = image.toBitmap({ scaleFactor: scale });
  const w = Math.round(size.width * scale);
  const real = pixels.length === w * Math.round(size.height * scale) * 4 ? w : size.width;
  placeStage(screen.getDisplayMatching(wb));
  mine.seed = 1 + ((Math.random() * 2 ** 30) | 0);
  mine.rect = { x: wb.x + rect.x, y: wb.y + rect.y, w: rect.w, h: rect.h };
  stage.webContents.send('sila:prime', { pixels, pw: real, ph: pixels.length / 4 / real, rect: mine.rect, seed: mine.seed, edge: rect.edge, back: rect.back, fiber: rect.fiber, sound: settings().sound });
  return true;
}

const windowOf = (sender) => BrowserWindow.fromWebContents(sender);
function endTear() {
  clearTimeout(tear?.watchdog);
  tear = null;
  if (!alive(stage)) return;
  stage.webContents.send('sila:clear');
  setTimeout(() => {
    if (tear || !alive(stage)) return;
    stage.hide();
    stageDisplay = null; // 不用的时候缩成一小块，下次撕再铺满屏幕
    stage.setBounds({ ...stage.getBounds(), width: 100, height: 100 });
  }, 60);
}
/** 万一舞台没了回音，把纸还回去，不能让人再也撕不动 */
function watchTear() {
  const t = tear;
  clearTimeout(t.watchdog);
  t.watchdog = setTimeout(() => {
    if (tear !== t) return;
    if (alive(t.win) && !t.off) t.win.webContents.send('sila:tear', 'healed');
    endTear();
  }, 5000);
}

const TEAR_EVENTS = {
  /** 舞台画好第一帧：窗口里的那半截可以藏起来了 */
  drawn() { if (alive(tear.win)) tear.win.webContents.send('sila:tear', 'lifted'); },
  healed() {
    const { win } = tear;
    if (alive(win)) win.webContents.send('sila:tear', 'healed');
    setTimeout(endTear, 70);
  },
  /** 整片脱开了 */
  off() {
    tear.off = true;
    const batch = tearOff(tear.ids, tear.seed);
    if (alive(tear.win)) tear.win.webContents.send('sila:tear', 'off', batch);
  },
  gone() { endTear(); },
};

// ───────────────────────── 界面能调用的事 ─────────────────────────

const UPDATE_KINDS = ['update', 'getting', 'ready', 'broke'];
/** 更新的几句话，人点了哪个 */
async function update(kind, yes) {
  if (kind === 'getting') { if (!yes) updater.cancel(); return; }
  if (!yes) { updater.skip(); return; }
  if (kind === 'ready') {
    try { await updater.install(); } catch (e) { console.error('新版没打开', e.message); updater.set({ phase: 'broke' }); }
  } else if (kind === 'broke') { system.update.page(); updater.skip(); } else if (!(await updater.get())) { system.update.page(); updater.skip(); }
}
const PHONE_PAGES = {
  password: 'https://account.apple.com/account/manage',
  access: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders',
  account: 'x-apple.systempreferences:com.apple.systempreferences.AppleIDSettings',
};
const drags = new WeakMap();
const CALLS = {
  boot(win) {
    if (win === sheet) return { notes: onPaper(), torn: having('torn'), tip: tipNow(), peek: store.local.sheet?.peek ?? true, paper: settings().paper, zone: settings().zone, sound: settings().sound, tall: screen.getDisplayMatching(win.getBounds()).workArea.height };
    if (win === stage) return { origin: { x: win.getBounds().x, y: win.getBounds().y } };
    return CALLS.all();
  },
  all: () => ({
    notes: [...store.notes.values()], settings: settings(), papers: PAPERS, problem: store.problem, hotkeyOk: store.hotkeyOk !== false,
    openAtLogin: system.login(), dir: store.dir, version: app.getVersion(), author: AUTHOR, update: updater.view(), phone: phone.view(),
  }),
  add(win, fields) {
    const n = store.create({ ...editable(fields), status: 'desk' });
    refresh();
    return n;
  },
  update: (win, id, patch) => { store.update(id, { ...editable(patch), ...('due' in (patch ?? {}) ? { acked: false } : {}) }); refresh(); },
  tick: (win, id, on) => {
    if (on) return finish(id);
    const n = store.notes.get(id);
    unfinish(n?.status === 'waiting' ? having('done').findLast((x) => x.from?.id === id)?.id : id);
  },
  reorder: (win, ids) => { ids.forEach((id, i) => { if (store.notes.get(id)?.status === 'desk' && store.notes.get(id).order !== i) store.update(id, { order: i }); }); refresh(); },
  drop: (win, id) => discard(id),
  undo: () => undo(),
  snooze: (win, id, choice) => snooze(id, choice),
  tomorrow: (win, ids) => tomorrow(ids),
  /** 纸顶上那句话的回答。登录项可能被系统拦下，没设成要告诉人 */
  answer(win, kind, yes) {
    let ok = true;
    if (kind === 'missed') missed = false;
    if (kind === 'cut') cutSeen = phone.fail;
    if (kind === 'phone') { store.local.askedPhone = true; store.saveLocal(); }
    if (yes && kind === 'cut' && phone.fail === 'ask') phone.connect(); // 只差再点一次“允许”，直接弹出来
    else if (yes && (kind === 'cut' || kind === 'phone')) openList('settings', 'phone');
    if (kind === 'evening') { if (yes && evening !== null) tomorrow(loose(evening).map((n) => n.id)); evening = null; }
    if (kind === 'login') {
      if (yes) { system.setLogin(true); ok = system.login(); }
      store.local.askedLogin = true;
      store.saveLocal();
    }
    if (UPDATE_KINDS.includes(kind)) update(kind, yes);
    refresh();
    return ok;
  },
  loginSettings: () => { shell.openExternal(MAC ? 'x-apple.systempreferences:com.apple.LoginItems-Settings.extension' : 'ms-settings:startupapps'); },
  back: (win, id) => unfinish(id),
  restoreBatch: (win, batch) => restoreBatch(batch),
  erase: (win, ids) => { for (const id of ids) if (store.notes.get(id)?.status === 'torn') store.remove(id); refresh(); },
  emptyTorn: async (win) => {
    const torn = having('torn');
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning', message: `清空撕掉的 ${torn.length} 件？`, detail: '清空后就粘不回来了。', buttons: ['清空', '留着'], defaultId: 1, cancelId: 1,
    });
    if (response === 0) { for (const n of torn) store.remove(n.id); refresh(); }
  },
  peek: (win, on) => { (store.local.sheet ??= {}).peek = !!on; store.saveLocal(); },
  openList: (win, view) => openList(view),
  hide: () => sheet.hide(),
  menu: (win, id) => sheetMenu(id),
  async set(win, key, value) {
    if (key === 'openAtLogin') { system.setLogin(!!value); store.local.askedLogin = true; }
    else if (key === 'hotkey') {
      const before = settings().hotkey;
      settings().hotkey = String(value);
      if (!bindHotkey()) { settings().hotkey = before; bindHotkey(); return { error: `「${value}」已经被别的软件占用了，换一个试试` }; }
    } else if (key === 'paper' && PAPERS.some(([p]) => p === value)) { settings().paper = value; sheet.webContents.send('sila:paper', value); }
    else if (key === 'zone') changeZone(value);
    else if (['sound', 'onTop', 'morning', 'evening', 'updates'].includes(key)) settings()[key] = !!value;
    if (key === 'sound') sheet.webContents.send('sila:sound', !!value);
    if (key === 'onTop') float(sheet, !!value);
    store.saveLocal();
    refresh();
    return {};
  },
  async pickDir(win, reset) {
    let dir = null;
    if (!reset) {
      const r = await dialog.showOpenDialog(win, { title: '选一个网盘里的文件夹', buttonLabel: '用这个文件夹', properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled) return {};
      dir = path.join(r.filePaths[0], '撕啦便签');
      if (path.basename(r.filePaths[0]) === '撕啦便签') dir = r.filePaths[0];
    }
    const error = store.moveTo(dir);
    refresh();
    return error ? { error } : {};
  },
  updateCheck: () => updater.check(),
  updatePage: () => { system.update.page(); },
  home: () => { shell.openExternal(HOME); },
  revealDir: () => { shell.openPath(store.dir); },

  // 手机
  async phoneOn(win, user, pass) {
    const r = await phone.connect(user, pass);
    if (!r.error) { store.local.askedPhone = true; store.saveLocal(); }
    refresh();
    return r;
  },
  phoneOff: () => phone.off(),
  phoneTrial: () => (phone.on ? phone.trial() : {}),
  phonePage: (win, page) => { if (Object.hasOwn(PHONE_PAGES, page)) shell.openExternal(PHONE_PAGES[page]); },

  // 撕
  prime: (win, rect) => (win === sheet ? primeTear(win, rect) : false),
};

const SENDS = {
  dragStart(win, p) { drags.set(win, { p, b: win.getBounds() }); },
  drag(win, p) {
    const d = drags.get(win);
    if (d) win.setBounds({ ...win.getBounds(), x: d.b.x + Math.round(p.x - d.p.x), y: d.b.y + Math.round(p.y - d.p.y), width: d.b.width });
  },
  dragEnd(win) {
    if (!drags.delete(win) || win !== sheet) return;
    win.setBounds(onScreen(win.getBounds()));
    const b = win.getBounds();
    Object.assign((store.local.sheet ??= {}), { at: { x: b.x, y: b.y } });
    store.saveLocal();
  },
  /** 纸长了短了，窗口跟着变 */
  size(win, h) {
    if (win !== sheet) return;
    const b = win.getBounds();
    const height = Math.min(Math.ceil(h), screen.getDisplayMatching(b).workArea.height + MARGIN * 2);
    if (height === b.height) return;
    const at = store.local.sheet?.at?.y ?? b.y; // 长到底了会往上顶，短回来再落回原处
    win.setBounds(onScreen({ ...b, y: drags.has(win) ? b.y : at, height }));
  },
  through(win, on) { if (win !== stage) win.setIgnoreMouseEvents(!!on, { forward: true }); },

  tearStart(win, p, extra = {}) {
    if (!tear || tear.win !== win || tear.busy || !tear.rect) return;
    Object.assign(tear, { busy: true, auto: !!extra.auto });
    if (tear.auto) watchTear();
    stage.showInactive();
    stage.webContents.send('sila:start', { p, auto: tear.auto });
  },
  tearMove(win, p) {
    if (tear?.win !== win || !tear.busy) return;
    stage.webContents.send('sila:move', p);
  },
  /** 按下去又没扯：备好的纸不要了 */
  tearDrop(win) { if (tear?.win === win && !tear.busy) endTear(); },
  tearEnd(win) { if (tear?.win === win && tear.busy) { stage.webContents.send('sila:release'); watchTear(); } },
  tearEvent(win, name, data) {
    if (win !== stage || !tear?.busy || !Object.hasOwn(TEAR_EVENTS, name)) return;
    TEAR_EVENTS[name](data);
  },
};

function trusted(e) { return e.senderFrame?.url.startsWith('sila://app/') && e.senderFrame === e.sender.mainFrame; }
ipcMain.handle('call', (e, name, ...args) => {
  if (!trusted(e) || !Object.hasOwn(CALLS, name)) throw new Error('不认识的调用');
  return CALLS[name](windowOf(e.sender), ...args);
});
ipcMain.on('send', (e, name, ...args) => {
  const win = windowOf(e.sender);
  if (trusted(e) && win && Object.hasOwn(SENDS, name)) SENDS[name](win, ...args);
});

// ───────────────────────── 菜单、托盘、快捷键 ─────────────────────────

function sheetMenu(id) {
  const n = store.notes.get(id);
  const say = (what) => () => sheet.webContents.send('sila:do', what, id);
  Menu.buildFromTemplate([
    ...(n?.status === 'desk' ? [
      { label: n.repeat ? '办完了，下次再来' : '办完了', click: say('tick') },
      { label: '改', click: say('edit') },
      { label: '提醒我…', click: say('remind') },
      { label: '拷贝', click: () => clipboard.writeText(n.text) },
      { label: n.repeat ? '以后都不用了' : '不要了', click: () => discard(id) },
      { type: 'separator' },
    ] : n?.status === 'done' ? [
      { label: '还没办完', click: () => unfinish(id) },
      { label: '拷贝', click: () => clipboard.writeText(n.text) },
      { type: 'separator' },
    ] : []),
    ...(having('done').length ? [{ label: '把办完的撕掉', click: say('tear') }] : []),
    ...(undos.length ? [{ label: '撤销', click: undo }] : []),
    ...(having('done').length || undos.length ? [{ type: 'separator' }] : []),
    { label: '纸色', submenu: PAPERS.map(([paper, label]) => ({ label, type: 'radio', checked: settings().paper === paper, click: () => CALLS.set(sheet, 'paper', paper) })) },
    { label: '总在最前', type: 'checkbox', checked: settings().onTop, click: () => CALLS.set(sheet, 'onTop', !settings().onTop) },
    { label: '不用时收成一条', type: 'checkbox', checked: store.local.sheet?.peek ?? true, click: say('peek') },
    { type: 'separator' },
    { label: '撕掉的', click: () => openList('torn') },
    { label: '设置', click: () => openList('settings') },
    { label: '先收起来', click: () => sheet.hide() },
  ]).popup({ window: sheet });
}

const prettyKey = (k) => (MAC ? k.replace('Control', '⌃').replace('Alt', '⌥').replace('Shift', '⇧').replace('Command', '⌘').replaceAll('+', '') : k.replace('Control', 'Ctrl'));

let trayState = '';
function buildTray() {
  if (!tray) return;
  const desk = activeNotes();
  const next = having('desk', 'waiting').filter((n) => n.due && !n.ringing).sort((a, b) => a.due - b.due).slice(0, 3);
  const lines = next.map((n) => { const s = firstLine(n.text); return { id: n.id, label: `${formatDue(n.due)}　${s.length > 16 ? `${s.slice(0, 16)}…` : s}` }; });
  const state = JSON.stringify([desk.length, lines, settings().hotkey]);
  if (state === trayState) return;
  trayState = state;
  tray.setToolTip(desk.length ? `撕啦：还有 ${desk.length} 件没办` : '撕啦：都办完了');
  trayMenu = Menu.buildFromTemplate([
    { label: `写一件（${prettyKey(settings().hotkey)}）`, click: () => showSheet() },
    { type: 'separator' },
    ...(lines.length ? [{ label: '接下来', enabled: false }, ...lines.map((l) => ({ label: l.label, click: () => showSheet(false) })), { type: 'separator' }] : []),
    { label: '撕掉的', click: () => openList('torn') },
    { label: '设置', click: () => openList('settings') },
    { type: 'separator' },
    { label: '退出撕啦', click: () => app.quit() },
  ]);
  if (!WIN) tray.setContextMenu(trayMenu);
}
let trayMenu;

function createTray() {
  const icon = nativeImage.createFromPath(path.join(SRC, 'assets', MAC ? 'trayTemplate.png' : 'tray.ico'));
  tray = new Tray(icon);
  if (WIN) { tray.on('click', () => showSheet()); tray.on('right-click', () => tray.popUpContextMenu(trayMenu)); }
  buildTray();
}

function bindHotkey() {
  globalShortcut.unregisterAll();
  try { store.hotkeyOk = globalShortcut.register(settings().hotkey, toggleSheet); } catch { store.hotkeyOk = false; }
  return store.hotkeyOk;
}

function appMenu() {
  Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([
    { label: '撕啦', submenu: [{ role: 'about', label: '关于撕啦' }, { label: '设置…', accelerator: 'Command+,', click: () => openList('settings') }, { type: 'separator' }, { role: 'hide', label: '隐藏' }, { role: 'quit', label: '退出撕啦' }] },
    { label: '纸', submenu: [{ label: '写一件', accelerator: 'Command+N', click: () => showSheet() }, { label: '撕掉的', accelerator: 'Command+L', click: () => openList('torn') }, { role: 'close', label: '关闭窗口' }] },
    { label: '编辑', submenu: [{ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' }, { role: 'cut', label: '剪切' }, { role: 'copy', label: '拷贝' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' }] },
  ]) : null);
}

// ───────────────────────── 启动 ─────────────────────────

app.on('second-instance', () => showSheet());
app.on('activate', () => showSheet());
app.on('window-all-closed', () => {});
app.on('before-quit', () => { quitting = true; store?.flush(); });
app.on('will-quit', () => { globalShortcut.unregisterAll(); store?.flush(); });

app.whenReady().then(async () => {
  protocol.handle('sila', (req) => {
    const file = path.normalize(path.join(SRC, decodeURIComponent(new URL(req.url).pathname)));
    if (!['renderer', 'shared', 'assets'].some((d) => file.startsWith(path.join(SRC, d) + path.sep))) return new Response('', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  store = new Store(app.getPath('userData'), refresh);
  setZone(settings().zone);
  updater = new Updater({ version: app.getVersion(), local: store.local, save: () => store.saveLocal(), kit: () => system.update, on: () => settings().updates, onChange: refresh });
  phone = new Phone({
    local: store.local, save: () => store.saveLocal(), notes: () => [...store.notes.values()], driver: () => system.phone,
    onDone: doneOnPhone, onMove: movedOnPhone, onChange: refresh,
  });
  appMenu();
  createStage();
  if (store.firstRun) {
    const t = Date.now();
    ['点左边的框，办完一件勾一件', '在下面写新的，按回车就记下'].forEach((text, i) => store.create({ text, createdAt: t + i }));
    ['捏住往下一扯，就收到纸底下', '办完的会划掉，放到这里'].forEach((text, i) => store.create({ text, status: 'done', createdAt: t - 2 + i, doneAt: t + i }));
    store.local.sheet = {};
    store.saveLocal();
  }
  const draft = store.local.pad?.draft; // 上一版本子上没撕下来的草稿，也搬到纸上
  if (draft?.text?.trim() && !draft.text.startsWith('捏住右下角')) store.create({ ...editable(draft) });
  if (store.local.pad) { delete store.local.pad; delete store.local.layout; store.local.sheet ??= {}; store.saveLocal(); }
  createSheet();
  createTray();
  bindHotkey();
  setInterval(checkDue, 5000);
  setTimeout(() => (phone.on ? wake() : checkDue()), 1500);
  powerMonitor.on('suspend', () => leave(Date.now()));
  powerMonitor.on('lock-screen', () => { locked = true; leave(Date.now()); });
  powerMonitor.on('resume', wake);
  powerMonitor.on('unlock-screen', () => { locked = false; checkDue(); });
  sheet.webContents.on('render-process-gone', () => { // 界面进程崩了：内容都在盘上，重开就好
    store.flush();
    if (process.uptime() > 15) app.relaunch();
    app.exit(1);
  });
  screen.on('display-removed', () => { stageDisplay = null; if (alive(sheet)) sheet.setBounds(onScreen(sheet.getBounds())); });
  screen.on('display-metrics-changed', () => { stageDisplay = null; });
  if (process.env.SILA_TEST && !app.isPackaged) {
    store.local.lastEvening = dayKey(Date.now()); // 傍晚跑测试也别冒出来，要测的自己打开
    const { run } = await import(pathToFileURL(process.env.SILA_TEST).toString());
    run({ app, store, screen, activeNotes, onPaper, undo, windows: () => ({ sheet, list, stage }), CALLS, checkDue, wake, system, phone, updater, request, download, lock: (on) => { locked = on; if (on) leave(Date.now()); }, showSheet, openList, tearState: () => tear });
  }
});
