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
import { AI, SERVICES, toItems } from './ai.js';
import { keychain } from './secret.js';
import { formatDue, nextOccurrence, dayDiff, dayAt, dayKey, hourOf, parseTime, reread, rezone, setZone, toField, zoneId } from '../shared/time.js';
import { DAY } from '../shared/agenda.js';
import { FIRST, MOST as MOST_PAGES, homeOf, inOrder } from '../shared/pages.js';
import { clean, rewind } from '../shared/steps.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAC = process.platform === 'darwin';
const WIN = process.platform === 'win32';
const AUTHOR = 'Asea';
const HOME = 'https://github.com/SeaWaltz/sila';
const MARGIN = 20; // 纸外面留给阴影的一圈
const WIDTH = 264;
const FLAG = 19; // 有好几张纸时，纸顶上露出来的标签多高
const PAPERS = [['white', '白'], ['cream', '米黄'], ['blue', '浅蓝'], ['green', '豆绿'], ['pink', '浅粉'], ['dark', '深色']];
const NEWS = 4; // 哪一版的新东西说过了，只说一次
const SIZES = [['small', '小', 0.9], ['normal', '标准', 1], ['large', '大', 1.15], ['huge', '特大', 1.32]]; // 字的大小：整张纸一起放大缩小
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
let ai;
let tray;
let sheet;
let list;
let stage;
let quitting = false;
const alive = (w) => w && !w.isDestroyed();
const settings = () => store.local.settings;
const zoom = () => SIZES.find(([k]) => k === settings().size)?.[2] ?? 1;
const wide = () => Math.ceil((WIDTH + MARGIN * 2) * zoom());
/** 密码、钥匙加密了再存，只有这台电脑上的这个用户解得开。name：记在 local.json 的哪一项 */
const sealed = (name) => ({
  load() { try { return JSON.parse(safeStorage.decryptString(Buffer.from(store.local[name], 'base64'))); } catch { return null; } },
  save(x) {
    if (x) store.local[name] = safeStorage.encryptString(JSON.stringify(x)).toString('base64');
    else delete store.local[name];
    store.saveLocal();
  },
});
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
  phone: MAC ? reminders(path.join(process.resourcesPath, '../MacOS/sila-reminders')) : icloud({ request, vault: sealed('vault') }),
  ai: { http: (...args) => request(...args, 'ai', 75_000), secret: MAC ? keychain({ service: '撕啦 AI', account: 'key' }) : sealed('aiKey') },
  copy: (text) => clipboard.writeText(text),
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
} : { idle: () => 0, login: () => true, setLogin() {}, notify() {}, copied: '', copy(text) { system.copied = text; },
  ai: { http: async (method, url, ...rest) => { if (new URL(url).hostname !== '127.0.0.1') throw new Error('开发时不联网'); return request(method, url, ...rest, 'ai', 3000); }, secret: { kept: null, async load() { return this.kept; }, async save(x) { this.kept = x; } } },
  phone: { way: MAC ? 'reminders' : 'calendar', every: 60_000, connect: async () => ({ who: '（开发用的假手机）' }), pull: async () => [], push: async (put, remove, wrote) => { for (const x of put) wrote(x.key, x.key); for (const x of remove) wrote(x.key, null); } },
  update: { platform: process.platform, arch: process.arch, dir: path.join(app.getPath('userData'), 'update'), can: () => true, get: async () => { throw new Error('开发时不联网'); }, download: async () => {}, install() {}, page() {} } };

/** 只管把一个请求发出去，跳转交给 icloud.js 自己判断 */
function request(method, url, headers, body, part = 'icloud', wait = 20_000) {
  return new Promise((resolve, reject) => {
    const r = net.request({ method, url, redirect: 'manual', session: session.fromPartition(part), credentials: 'omit', cache: 'no-store' });
    const timer = setTimeout(() => { r.abort(); reject(new Error('等太久没回音')); }, wait);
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
  const m = MARGIN * zoom();
  const head = pages().length > 1 ? FLAG * zoom() : 0; // 标签别躲到菜单栏后面去
  return {
    width: b.width, height: b.height,
    x: Math.round(Math.min(Math.max(b.x, a.x - m), a.x + a.width - b.width + m)),
    y: Math.round(Math.max(Math.min(b.y, a.y + a.height - b.height + m), a.y - m + head)),
  };
}
/** 纸能长多高，看它在哪块屏幕上；字多大，看设置 */
const scaleNow = () => [zoom(), screen.getDisplayMatching(sheet.getBounds()).workArea.height];
let scaled = '';
function tellScale() {
  const now = scaleNow();
  if (now.join() === scaled) return;
  scaled = now.join();
  sheet.webContents.send('sila:scale', ...now);
}
/** 接上、拔掉屏幕，换了分辨率：纸回到自己放的地方。那块屏幕不在了，就先挪到还在的那块上 */
let placing;
function place() {
  stageDisplay = null;
  clearTimeout(placing);
  placing = setTimeout(() => {
    if (!alive(sheet)) return;
    if (tear || drags.has(sheet)) { place(); return; } // 手上正拿着纸，放下再说
    sheet.setBounds(onScreen({ ...sheet.getBounds(), ...store.local.sheet?.at }));
    tellScale();
  }, 400); // 系统会连着报好几次，等它摆好
}
/** 换了字的大小：贴着哪边屏幕的，还贴着哪边 */
function resize(from) {
  if (!alive(sheet)) return;
  const b = sheet.getBounds();
  const a = screen.getDisplayMatching(b).workArea;
  const grow = MARGIN * (zoom() - from);
  const width = wide();
  const right = b.x + b.width / 2 > a.x + a.width / 2;
  const at = { x: Math.round(right ? b.x + b.width - width + grow : b.x - grow), y: Math.round((store.local.sheet?.at?.y ?? b.y) - grow) };
  sheet.setBounds(onScreen({ ...b, ...at, width }));
  Object.assign((store.local.sheet ??= {}), { at, wide: width });
  store.saveLocal();
  tellScale();
}

function createSheet() {
  const a = screen.getPrimaryDisplay().workArea;
  const size = { width: wide(), height: 300 };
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
    width: Math.round(620 * zoom()), height: Math.round(600 * Math.min(1.2, zoom())), minWidth: 460, minHeight: 400, title: '撕啦', backgroundColor: '#f1f1ef',
    ...(MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 20 } } : { autoHideMenuBar: true }),
  });
  list.once('ready-to-show', () => list.show());
}

// ───────────────────────── 便签的增删改 ─────────────────────────

const having = (...status) => [...store.notes.values()].filter((n) => status.includes(n.status));
const activeNotes = () => having('desk');
const onPaper = () => having('desk', 'done'); // 没办的和办完了还没撕的，都在纸上

// ── 几张纸。只有一张的时候 pages() 是空的 ──
const pages = () => inOrder(having('page'));
/** 正摆在最上面的那张 */
const page = () => homeOf({ page: store.local.sheet?.page }, pages());
const here = (n) => homeOf(n, pages()) === page();
const paperNow = () => store.notes.get(page())?.paper ?? settings().paper;
function turnTo(id) {
  (store.local.sheet ??= {}).page = id;
  store.saveLocal();
  tell(); // 先让它知道有这张
  if (alive(sheet)) sheet.webContents.send('sila:turn', id);
}
/** 这件事在别的纸上，就换到那张 */
function reveal(id) { const n = store.notes.get(id); if (n && !here(n)) turnTo(homeOf(n, pages())); }
const byOrder = (a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || a.createdAt - b.createdAt;
/** 刚挪过来的排在那张纸的最后，照原来的先后 */
function lineUp(id, came) {
  const list = pages();
  const there = activeNotes().filter((n) => homeOf(n, list) === id && !came.includes(n.id)).sort(byOrder).map((n) => n.id);
  [...there, ...came].forEach((k, i) => { if (store.notes.get(k).order !== i) store.update(k, { order: i }); });
}
/** 新写的在哪张纸上 */
const onto = (x) => { const list = pages(); return list.length ? { page: list.some((p) => p.id === x?.page) ? x.page : page() } : {}; };
/**
 * 紧跟在 n 后面的 many 个位置：order 一样，写下的时间夹在它和下一件中间。
 * 不给别的重新排号：别的电脑上刚改、还没传过来的字，会被这边整份盖掉
 */
function after(n, many) {
  const same = (x) => (x.order ?? 1e9) === (n.order ?? 1e9) && homeOf(x, pages()) === homeOf(n, pages());
  const end = Math.min(n.createdAt + 1, ...activeNotes().filter((x) => x.createdAt > n.createdAt && same(x)).map((x) => x.createdAt));
  return Array.from({ length: many }, (_, i) => ({ order: n.order ?? null, createdAt: n.createdAt + ((end - n.createdAt) * (i + 1)) / (many + 1) }));
}
/** 从哪件里拿出来的，就还在那件的纸上 */
const beside = (n) => { const list = pages(); return list.length ? { page: homeOf(n, list) } : {}; };

/** 纸那边要知道的全部 */
const state = () => ({ notes: onPaper(), waiting: having('waiting'), torn: having('torn'), pages: pages(), tip: tipNow(), aid: ai.on ? { name: ai.name, busy: ai.doing } : null });
let refreshTimer;
function refresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(tell, 30);
}
function tell() {
  clearTimeout(refreshTimer);
  if (alive(sheet)) sheet.webContents.send('sila:notes', state());
  if (alive(list)) list.webContents.send('sila:changed');
  buildTray();
  phone?.poke();
}
const EDITABLE = ['text', 'due', 'repeat', 'timePhrase', 'dueMode', 'steps'];
const editable = (patch) => {
  const out = Object.fromEntries(Object.entries(patch ?? {}).filter(([k]) => EDITABLE.includes(k)));
  if (out.steps) out.steps = clean(out.steps);
  return out;
};

function patchNote(id, patch) {
  const n = store.update(id, patch);
  if (n) refresh();
  return n;
}

/** 整张纸写成一段字，好发给别人、贴进日报。再粘回撕啦，还是一件一件的 */
function asText() {
  const list = (...status) => having(...status).filter(here).sort((a, b) => (status[0] === 'done' ? b.doneAt - a.doneAt : byOrder(a, b)));
  const line = (mark) => (n) => [`${mark} ${n.text.trim().replace(/\s*\n\s*/g, '，')}${n.due && !n.timePhrase && n.status === 'desk' ? `（${formatDue(n.due)}）` : ''}`, ...(n.steps ?? []).map((s) => `    ${s.done ? '☑' : '□'} ${s.text}`)].join('\n');
  return [list('desk').map(line('□')), list('done').map(line('☑'))].filter((x) => x.length).map((x) => x.join('\n')).join('\n\n');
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
/** 一件事写着什么、办没办。撤销前比一比：后来又写过、勾过的就留着，不能把人写的字弄没了 */
const gist = (n) => n && JSON.stringify([n.text, n.status, n.due, (n.steps ?? []).map((s) => [s.text, s.done])]);
/** 那段字是哪天写的：“后天”从那天数起。后来改过字的，一天天试，看哪天写的才认成现在这个时间 */
function wroteAt(n) {
  if (n.dueMode === 'auto' && n.due) for (let t = n.createdAt, k = 0; t <= Date.now() && k < 400; t += DAY, k++) if (parseTime(n.text, t)?.due === n.due) return t;
  return n.createdAt;
}
/** 反悔的事在别的纸上：换过去，让人看见 */
const show = (id) => { if (undoing) reveal(id); };

/** 重复的事，新的一次从头来：上一次勾过的几步都放开。昨天吃过的药，今天还得吃 */
const anew = (n) => (n.steps ? { steps: n.steps.map((s) => ({ ...s, done: false })) } : {});

/** 打勾 = 办完了，留在纸上。重复的事：办完的是今天这一份，本体等下一次再回来。rang：在手机上响过了 */
function finish(id, rang = false) {
  const n = store.notes.get(id);
  if (n?.status !== 'desk') return false;
  const now = Date.now();
  const done = { status: 'done', doneAt: now, ringing: false, rang: n.ringing || rang };
  let mark = id;
  if (n.repeat) {
    const { id: _own, ...rest } = n;
    mark = store.create({ ...rest, ...done, repeat: null, from: { id, due: n.due, acked: !!n.acked } }).id;
    store.update(id, { status: 'waiting', ringing: false, acked: false, due: n.acked ? n.due : nextOccurrence(n.repeat, Math.max(now, n.due ?? 0)), ...anew(n) });
  } else store.update(id, done);
  undoable(() => unfinish(mark));
  show(mark);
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
    store.update(own.id, { status: 'desk', ...(n.rang ? { due: nextOccurrence(own.repeat, now), acked: true } : { due: n.from.due, acked: !!n.from.acked }), ...(own.steps ? { steps: own.steps.map((s) => ({ ...s, done: n.steps?.find((x) => x.id === s.id)?.done ?? s.done })) } : {}) }); // 步骤后来改过的，照新的，只把勾带回来
    store.remove(id);
    undoable(() => finish(own.id));
  } else {
    const past = n.rang || (n.status === 'torn' && n.due < now);
    store.update(id, { status: 'desk', doneAt: null, tornAt: null, batch: null, dropped: false, from: null, rang: false, due: !past ? n.due : n.repeat ? nextOccurrence(n.repeat, now) : null });
    undoable(() => finish(id));
  }
  show(own?.id ?? id);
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
  reveal(piece[0].id);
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
    show(id);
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
      store.update(n.id, { ringing: false, due, ...anew(n) });
    }
    if (n.ringing) {
      const k = nudges.get(n.id) ?? { n: 0, at: now };
      nudges.set(n.id, k);
      if (k.n < NUDGE_MAX && now - k.at >= NUDGE_EVERY) { k.n++; k.at = now; again.push(n); }
    } else {
      nudges.delete(n.id);
      if (n.due && n.due <= now && !(now < settled && now - n.due > MINUTE)) {
        nudges.set(n.id, { n: 0, at: now });
        fresh.push(store.update(n.id, { ringing: true, acked: false, status: 'desk', ...(n.acked ? anew(n) : {}) })); // acked：上一次已经响过、说过“知道了”，这是新的一次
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
  store.backup(toField(now).slice(0, 10), now);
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
  phone.poke();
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
  if (store.lost.length) return { kind: 'lost', n: store.lost.filter((x) => x.status !== 'page').length, cloud: !!(settings().dataDir || store.problem) };
  const up = updater.tip();
  if (up && up.kind !== 'update') return up; // 人点了更新，正等着呢
  if (!phone.broken) cutSeen = null;
  else if (cutSeen !== phone.fail) return { kind: 'cut', why: phone.fail };
  if (evening !== null) {
    const ids = sameDay(evening, Date.now()) ? loose(evening).map((x) => x.id) : [];
    if (ids.length) return { kind: 'evening', ids };
    evening = null;
  }
  if (store.local.news !== NEWS) return { kind: 'news' }; // 从旧版升上来的：新东西都收着，不说一声没人知道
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
    if (left.length && !left.some(([id]) => here(store.notes.get(id)))) reveal(left[0][0]);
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
  const ids = having('done').filter(here).map((n) => n.id);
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
  stage.webContents.send('sila:prime', { pixels, pw: real, ph: pixels.length / 4 / real, rect: mine.rect, seed: mine.seed, zoom: rect.zoom, edge: rect.edge, back: rect.back, fiber: rect.fiber, sound: settings().sound });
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
    if (win === sheet) return { ...state(), page: page(), peek: store.local.sheet?.peek ?? true, paper: settings().paper, zone: settings().zone, sound: settings().sound, zoom: zoom(), tall: screen.getDisplayMatching(win.getBounds()).workArea.height };
    if (win === stage) return { origin: { x: win.getBounds().x, y: win.getBounds().y } };
    return CALLS.all();
  },
  all: () => ({
    notes: [...store.notes.values()], tally: store.tallies(), settings: settings(), page: page(), paper: paperNow(), papers: PAPERS, sizes: SIZES, zoom: zoom(), missing: store.missing(), problem: store.problem, hotkeyOk: store.hotkeyOk !== false,
    openAtLogin: system.login(), dir: store.dir, version: app.getVersion(), author: AUTHOR, update: updater.view(), phone: phone.view(), ai: ai.view(),
  }),
  add(win, fields) {
    const n = store.create({ ...editable(fields), ...onto(fields), status: 'desk' });
    refresh();
    return n;
  },
  /** 一次粘进来好几件，打过勾的直接归到办完的里。撤销就整串拿走 */
  addMany(win, list) {
    const now = Date.now();
    const made = list.slice(0, 50).map((x, i) => store.create({ ...(x.done ? { text: String(x.text), ...(x.steps ? { steps: clean(x.steps) } : {}), status: 'done', doneAt: now - i } : { ...editable(x), status: 'desk' }), ...onto(x), createdAt: now + i }));
    const was = made.map((n) => [n.id, gist(n)]);
    undoable(() => {
      const left = was.filter(([id, g]) => gist(store.notes.get(id)) === g);
      for (const [id] of left) store.remove(id);
      refresh();
      return left.length > 0;
    });
    refresh();
    return made;
  },
  /** 刚粘进来的几件其实是一件：合起来 */
  join(win, ids, fields) {
    const parts = ids.map((id) => store.notes.get(id)).filter((n) => ['desk', 'done'].includes(n?.status)).map((n) => ({ ...n }));
    if (!parts.length) return;
    const whole = store.create({ ...editable(fields), ...beside(parts[0]), status: 'desk', createdAt: parts[0].createdAt, order: parts[0].order });
    for (const { id } of parts) store.remove(id);
    undoable(() => {
      const { text, status, steps = [] } = store.notes.get(whole.id) ?? {};
      if (text !== fields.text || status !== 'desk') return false;
      store.remove(whole.id);
      parts.forEach((n, i) => store.create({ ...n, ...(!i && steps.length ? { steps: [...(n.steps ?? []), ...steps] } : {}), updatedAt: Date.now() })); // 合起来以后又写的几步，跟着头一件
      refresh();
      return true;
    });
    refresh();
  },
  /** back：这一下能撤销 */
  update: (win, id, patch, back) => {
    const n = store.notes.get(id);
    if (!n) { refresh(); return; }
    const now = editable(patch);
    const was = { ...Object.fromEntries(Object.keys(now).map((k) => [k, n[k]])), ...('due' in now ? { acked: !!n.acked } : {}) };
    const moved = 'due' in now && now.due !== n.due; // 换了时间，就不算在响了
    store.update(id, { ...now, ...('due' in now ? { acked: false } : {}), ...(moved ? { ringing: false } : {}) });
    if (moved) calm();
    if (back) undoable(() => { const x = store.notes.get(id); if (!x || Object.keys(now).some((k) => x[k] !== now[k])) return false; store.update(id, was); show(id); refresh(); return true; });
    refresh();
  },
  tick: (win, id, on) => {
    if (on) return finish(id);
    const n = store.notes.get(id);
    unfinish(n?.status === 'waiting' ? having('done').findLast((x) => x.from?.id === id)?.id : id);
  },
  reorder: (win, ids) => { ids.forEach((id, i) => { if (store.notes.get(id)?.status === 'desk' && store.notes.get(id).order !== i) store.update(id, { order: i }); }); refresh(); },
  drop: (win, id) => discard(id),
  undo: () => undo(),

  // 一件事的几步
  /** back：这一下能撤销 */
  steps(win, id, list, back) {
    const n = store.notes.get(id);
    if (!n) return;
    const was = n.steps ?? [];
    const now = clean(list);
    store.update(id, { steps: now });
    if (back) undoable(() => {
      const cur = store.notes.get(id)?.steps;
      const old = cur && rewind(was, now, cur);
      if (!old || JSON.stringify(old) === JSON.stringify(cur)) return false;
      store.update(id, { steps: old });
      show(id);
      refresh();
      return true;
    });
    refresh();
  },
  fold: (win, id, on) => patchNote(id, { fold: !!on }),
  /** 一步单独拿出来，变成一件，排在原来那件后面 */
  apart(win, id, step) {
    const n = store.notes.get(id);
    const s = n?.steps?.find((x) => x.id === step);
    if (!s) return;
    const was = n.steps;
    const now = was.filter((x) => x !== s);
    const own = store.create({ text: s.text, ...beside(n), ...after(n, 1)[0], status: 'desk' });
    CALLS.steps(win, id, now);
    undoable(() => {
      const x = store.notes.get(own.id);
      const from = store.notes.get(id);
      if (x?.status !== 'desk' || x.text !== s.text || from?.status !== 'desk') return false;
      const steps = rewind(was, now, from.steps ?? []);
      steps.splice(steps.findIndex((y) => y.id === s.id) + 1, 0, ...(x.steps ?? [])); // 拿出来以后又写的几步，接在它后面
      store.remove(own.id);
      store.update(id, { steps });
      show(id);
      refresh();
      return true;
    });
    refresh();
  },

  // AI 帮忙。都是人点了才问，问的只有那一段字
  async aiOn(win, how) { const r = await ai.connect(how ?? {}); refresh(); return r; },
  aiOff: () => ai.off(),
  aiModel: (win, model) => ai.setModel(String(model)),
  aiPage: (win, id) => { const s = SERVICES.find((x) => x.id === id); if (s?.keys) shell.openExternal(s.keys); },
  /** 不等了。写了 id：人动手改这件了，正要理它的话就别理了；正在给它拆步骤的不碍事 */
  aiStop: (win, id) => { if (!id || (ai.doing?.id === id && ai.doing.kind === 'split')) ai.stop(); },
  aiReport: (win, text) => ai.ask('report', String(text)),
  /** 拆成几步，接在写好的几步后面 */
  async aiSteps(win, id) {
    const n = store.notes.get(id);
    if (n?.status !== 'desk') return {};
    const was = (n.steps ?? []).map((s) => s.text);
    const r = await ai.ask('steps', was.length ? `${n.text}\n\n已经写好的几步：\n${was.join('\n')}` : n.text, id);
    if (r.error) return r;
    const now = store.notes.get(id);
    if (now?.status !== 'desk') return { error: 'stopped' }; // 等的时候人已经勾了、不要了
    const got = toItems(r.text).flatMap((x) => [x, ...(x.steps ?? [])]).filter((x) => !was.includes(x.text)).map(({ text }) => ({ text }));
    if (!got.length) return { error: 'odd' };
    if (now.fold) store.update(id, { fold: false });
    CALLS.steps(win, id, [...(now.steps ?? []), ...got], true);
    return {};
  },
  /** 一大段话理成几件，顶替原来那件。撤销就变回原来那一段 */
  async aiSplit(win, id) {
    const n = store.notes.get(id);
    if (n?.status !== 'desk') return {};
    if (n.steps?.length) return { error: 'steps' };
    const { text } = n;
    const r = await ai.ask('split', text, id);
    if (r.error) return r;
    const old = { ...store.notes.get(id) };
    if (old.status !== 'desk' || old.text !== text || old.steps?.length) return { error: 'stopped' }; // 等的时候人改了，听人的
    const list = toItems(r.text);
    if (!list.length) return { error: 'odd' };
    if (list.length === 1) {
      if (!list[0].steps) return { error: 'one' };
      CALLS.steps(win, id, list[0].steps, true);
      return {};
    }
    const now = Date.now();
    const spots = [{}, ...after(old, list.length - 1)]; // 头一件就在原来的位置
    const since = wroteAt(old); // 昨天写的“后天”，说的是明天
    const said = parseTime(text, since)?.phrase;
    const { due, repeat, ringing, acked, dueMode } = old;
    const made = list.map((x, i) => {
      const t = parseTime(x.text, since);
      const same = t && t.phrase === said; // 原来那段认出来的就是这个时间：提醒原样带过来，自己改过的也算
      const soon = t && (t.due > now ? t.due : t.repeat ? nextOccurrence(t.repeat, now) : null); // 已经过去的，别一理完就响
      return store.create({ ...editable(x), ...(same ? { due, repeat, ringing, acked, dueMode } : { due: soon ?? null, repeat: t?.repeat ?? null }), timePhrase: t?.phrase ?? null, ...beside(old), status: 'desk', order: old.order ?? null, createdAt: old.createdAt, ...spots[i] });
    });
    if (due && dueMode === 'manual' && !made.some((x) => x.due === due) && !made[0].due) store.update(made[0].id, { due, repeat, ringing, acked, dueMode }); // 字里没写、自己定的时间，留给头一件
    store.update(id, { status: 'torn', tornAt: now, dropped: 'split', ringing: false }); // 原话收到纸底下，万一漏理了什么，还找得回来
    const was = made.map((x) => [x.id, gist(x)]);
    const back = () => {
      if (store.notes.get(id)?.status === 'desk') return false;
      for (const [k, g] of was) if (gist(store.notes.get(k)) === g) store.remove(k);
      if (store.notes.has(id)) store.update(id, { ...old, dropped: false }); else store.create({ ...old, updatedAt: Date.now() });
      show(id);
      refresh();
      return true;
    };
    back.tag = `split ${id}`;
    undoable(back);
    calm();
    refresh();
    return { back: back.tag };
  },

  // 几张纸
  turn(win, id) { (store.local.sheet ??= {}).page = id; store.saveLocal(); if (alive(list)) list.webContents.send('sila:changed'); },
  /** 加一张。头一回加，原来那张也得有个名字 */
  pageAdd() {
    const list = pages();
    if (list.length >= MOST_PAGES) return;
    if (!list.length) list.push(store.create({ id: FIRST, status: 'page', text: '待办', paper: settings().paper, order: 0 }));
    const used = list.map((p) => p.paper);
    const p = store.create({ status: 'page', text: '', paper: PAPERS.find(([k]) => k !== 'dark' && !used.includes(k))?.[0] ?? 'white', order: Math.max(...list.map((x) => x.order ?? 0)) + 1 });
    undoable(() => { if (!store.notes.has(p.id) || [...store.notes.values()].some((n) => n.page === p.id)) return false; CALLS.pageDrop(null, p.id); return true; });
    if (alive(sheet)) sheet.setBounds(onScreen(sheet.getBounds())); // 贴着屏幕顶的，让出标签的地方
    turnTo(p.id);
    sheet.webContents.send('sila:do', 'name', p.id);
  },
  pageName(win, id, name) {
    if (store.notes.get(id)?.status !== 'page') return;
    store.update(id, { text: String(name).replace(/\s+/g, ' ').trim().slice(0, 12) || `第 ${pages().findIndex((p) => p.id === id) + 1} 张` });
    refresh();
  },
  pagePaper(win, id, paper) {
    if (!PAPERS.some(([k]) => k === paper)) return;
    if (id === FIRST || !store.notes.has(id)) settings().paper = paper; // 只有一张的时候，纸色记在设置里
    if (store.notes.has(id)) store.update(id, { paper });
    store.saveLocal();
    if (alive(sheet)) sheet.webContents.send('sila:paper', paperNow());
    refresh();
  },
  pageShift(win, id, step) {
    const ids = pages().map((p) => p.id);
    const i = ids.indexOf(id);
    if (i < 0 || !ids[i + step]) return;
    [ids[i], ids[i + step]] = [ids[i + step], ids[i]];
    ids.forEach((x, k) => store.update(x, { order: k }));
    refresh();
  },
  /** 不要这张纸了。keep：没办的挪到旁边那张；不然就当都不要了。办完的照样撕下来 */
  pageDrop(win, id, keep = true) {
    const list = pages();
    const at = list.findIndex((p) => p.id === id);
    if (at < 0 || list.length < 2) return;
    const now = Date.now();
    const front = page() === id;
    const to = list[at ? at - 1 : 1].id;
    const own = { ...list[at] };
    const mine = [...store.notes.values()].filter((n) => ['desk', 'waiting', 'done'].includes(n.status) && homeOf(n, list) === id);
    const look = (n) => Object.fromEntries(['page', 'order', 'status', 'ringing', 'tornAt', 'batch', 'tape', 'dropped'].map((k) => [k, n[k]]));
    const was = new Map(mine.map((n) => [n.id, look(n)]));
    const seed = 1 + ((Math.random() * 2 ** 30) | 0);
    for (const n of mine) {
      if (n.status === 'done') store.update(n.id, { status: 'torn', tornAt: now, batch: `${now}-${seed}`, tape: seed });
      else if (!keep) store.update(n.id, { status: 'torn', tornAt: now, dropped: true, ringing: false });
      if (keep || n.status === 'done') store.update(n.id, { page: to });
    }
    store.remove(id);
    if (keep) lineUp(to, mine.filter((n) => n.status === 'desk').sort(byOrder).map((n) => n.id));
    const then = new Map(mine.map((n) => [n.id, look(n)]));
    const back = () => {
      if (store.notes.has(id)) return false;
      store.create({ ...own, updatedAt: Date.now() });
      for (const [k, old] of was) { // 后来又勾过、挪过的，照后来的
        const n = store.notes.get(k);
        if (n) store.update(k, Object.fromEntries(Object.entries(old).filter(([f]) => n[f] === then.get(k)[f])));
      }
      turnTo(id);
      refresh();
      return true;
    };
    back.tag = `page ${id}`;
    undoable(back);
    if (front) turnTo(to);
    calm();
    refresh();
  },
  /** 单撤销某一下，不管后来又做了什么：刚不要的那张纸拿回来，AI 理过的变回原来那段 */
  takeBack(win, tag) { const i = undos.findLastIndex((f) => f.tag === tag); if (i >= 0) undos.splice(i, 1)[0](); },
  pageMenu: (win, id) => pageMenu(id),
  /** 挪到另一张纸上 */
  move(win, id, to) {
    const n = store.notes.get(id);
    if (!n || !pages().some((p) => p.id === to) || homeOf(n, pages()) === to) return;
    const { page: from, order } = n;
    store.update(id, { page: to });
    if (n.status === 'desk') lineUp(to, [id]);
    undoable(() => { if (store.notes.get(id)?.page !== to) return false; store.update(id, { page: from, order }); show(id); refresh(); return true; });
    refresh();
  },

  snooze: (win, id, choice) => snooze(id, choice),
  tomorrow: (win, ids) => tomorrow(ids),
  /** 纸顶上那句话的回答。登录项可能被系统拦下，没设成要告诉人 */
  answer(win, kind, yes) {
    let ok = true;
    if (kind === 'missed') missed = false;
    if (kind === 'lost') { store[yes ? 'restore' : 'forget'](store.lost); }
    if (kind === 'cut') cutSeen = phone.fail;
    if (kind === 'news') { store.local.news = NEWS; store.saveLocal(); }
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
  /** 从备份里拿回来 */
  recover: (win, ids) => { store.restore(store.missing().filter((n) => ids.includes(n.id))); refresh(); },
  /** 字大一号、小一号，0 是回到标准 */
  zoom: (win, step) => CALLS.set(win, 'size', SIZES[step ? Math.min(SIZES.length - 1, Math.max(0, SIZES.findIndex(([k]) => k === settings().size) + Math.sign(step))) : 1][0]),
  restoreBatch: (win, batch) => restoreBatch(batch),
  erase: (win, ids) => { for (const id of ids) if (store.notes.get(id)?.status === 'torn') store.discard(store.notes.get(id)); refresh(); },
  emptyTorn: async (win) => {
    const torn = having('torn');
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning', message: `清空撕掉的 ${torn.length} 件？`, detail: '清空后就粘不回来了。', buttons: ['清空', '留着'], defaultId: 1, cancelId: 1,
    });
    if (response === 0) { for (const { id } of torn) { const n = store.notes.get(id); if (n?.status === 'torn') store.discard(n); } refresh(); } // 问的这会儿，有的可能又贴回去了
  },
  peek: (win, on) => { (store.local.sheet ??= {}).peek = !!on; store.saveLocal(); },
  openList: (win, view, at) => openList(view, at),
  /** 到纸上去看这件 */
  reveal(win, id) { showSheet(false); reveal(id); sheet.webContents.send('sila:do', 'look', id); },
  hide: () => sheet.hide(),
  /** far：日历里往后看的那几次，只是看看 */
  menu: (win, id, step, far) => sheetMenu(id, step, far),
  async set(win, key, value) {
    if (key === 'openAtLogin') { system.setLogin(!!value); store.local.askedLogin = true; }
    else if (key === 'hotkey') {
      const before = settings().hotkey;
      settings().hotkey = String(value);
      if (!bindHotkey()) { settings().hotkey = before; bindHotkey(); return { error: `「${value}」已经被别的软件占用了，换一个试试` }; }
    } else if (key === 'paper' && PAPERS.some(([p]) => p === value)) CALLS.pagePaper(win, page(), value);
    else if (key === 'zone') changeZone(value);
    else if (key === 'size' && SIZES.some(([k]) => k === value)) { const from = zoom(); settings().size = value; resize(from); }
    else if (['sound', 'onTop', 'morning', 'evening', 'updates', 'alarm'].includes(key)) settings()[key] = !!value;
    if (key === 'sound') sheet.webContents.send('sila:sound', !!value);
    if (key === 'onTop') float(sheet, !!value);
    if (key === 'alarm') phone.poke();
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
  copy: (win, text) => system.copy(String(text)),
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
    tellScale();
  },
  /** 纸长了短了，窗口跟着变 */
  size(win, h) {
    if (win !== sheet) return;
    const b = win.getBounds();
    const height = Math.min(Math.ceil(h), Math.ceil(screen.getDisplayMatching(b).workArea.height + MARGIN * 2 * zoom()));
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

const paperMenu = (id, now) => PAPERS.map(([paper, label]) => ({ label, type: 'radio', checked: now === paper, click: () => CALLS.pagePaper(sheet, id, paper) }));
function sheetMenu(id, step, far) {
  const n = store.notes.get(id);
  const say = (what) => () => sheet.webContents.send('sila:do', what, id);
  const list = pages();
  const s = n?.steps?.find((x) => x.id === step);
  Menu.buildFromTemplate([
    ...(s && n.status === 'desk' ? [
      { label: '这一步单独拿出来', click: () => CALLS.apart(sheet, id, step) },
      { label: '这一步不要了', click: () => CALLS.steps(sheet, id, n.steps.filter((x) => x !== s), true) },
      { type: 'separator' },
    ] : []),
    ...(far && ['desk', 'waiting'].includes(n?.status) ? [
      { label: '拷贝', click: () => system.copy(n.text) },
      { label: '以后都不用了', click: () => discard(id) },
      { type: 'separator' },
    ] : n?.status === 'desk' ? [
      { label: n.repeat ? '办完了，下次再来' : '办完了', click: say('tick') },
      { label: '改', click: say('edit') },
      { label: '提醒我…', click: say('remind') },
      { label: n.steps?.length ? '再加一步' : '拆成几步', click: say('step') },
      ...(ai.on ? [{ label: 'AI 帮忙', enabled: !ai.doing, submenu: [{ label: '拆成几步', click: say('aiSteps') }, { label: '理成几件', enabled: !n.steps?.length, click: say('aiSplit') }] }] : []),
      ...(list.length > 1 ? [{ label: '挪到', submenu: list.filter((p) => p.id !== homeOf(n, list)).map((p) => ({ label: p.text, click: () => CALLS.move(sheet, id, p.id) })) }] : []),
      { label: '拷贝', click: () => system.copy(n.text) },
      { label: n.repeat ? '以后都不用了' : '不要了', click: () => discard(id) },
      { type: 'separator' },
    ] : n?.status === 'done' ? [
      { label: '还没办完', click: () => unfinish(id) },
      { label: '拷贝', click: () => system.copy(n.text) },
      { type: 'separator' },
    ] : []),
    ...(having('done').some(here) ? [{ label: '把办完的撕掉', click: say('tear') }] : []),
    ...(undos.length ? [{ label: '撤销', click: undo }] : []),
    ...(onPaper().some(here) ? [{ label: '拷贝整张', click: () => system.copy(asText()) }] : []),
    ...(onPaper().some(here) || undos.length ? [{ type: 'separator' }] : []),
    { label: '日历', click: say('month') },
    { label: '统计', click: () => openList('count') },
    ...(list.length < MOST_PAGES ? [{ label: '加一张纸', click: () => CALLS.pageAdd() }] : []),
    { type: 'separator' },
    { label: '纸色', submenu: paperMenu(page(), paperNow()) },
    { label: '总在最前', type: 'checkbox', checked: settings().onTop, click: () => CALLS.set(sheet, 'onTop', !settings().onTop) },
    { label: '不用时收成一条', type: 'checkbox', checked: store.local.sheet?.peek ?? true, click: say('peek') },
    { type: 'separator' },
    { label: '撕掉的', click: () => openList('torn') },
    { label: '设置', click: () => openList('settings') },
    { label: '先收起来', click: () => sheet.hide() },
  ]).popup({ window: sheet });
}

/** 在纸顶上的标签上点右键 */
function pageMenu(id) {
  const list = pages();
  const i = list.findIndex((p) => p.id === id);
  if (i < 0) return;
  const say = (what) => () => sheet.webContents.send('sila:do', what, id);
  Menu.buildFromTemplate([
    { label: '改名字', click: say('name') },
    { label: '纸色', submenu: paperMenu(id, list[i].paper) },
    ...(i > 0 ? [{ label: '往左挪', click: () => CALLS.pageShift(sheet, id, -1) }] : []),
    ...(i < list.length - 1 ? [{ label: '往右挪', click: () => CALLS.pageShift(sheet, id, 1) }] : []),
    { type: 'separator' },
    { label: '不要这张纸了', click: say('pageDrop') },
    ...(list.length < MOST_PAGES ? [{ label: '再加一张', click: () => CALLS.pageAdd() }] : []),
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
    ...(lines.length ? [{ label: '接下来', enabled: false }, ...lines.map((l) => ({ label: l.label, click: () => CALLS.reveal(sheet, l.id) })), { type: 'separator' }] : []),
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
    { label: '纸', submenu: [{ label: '写一件', accelerator: 'Command+N', click: () => showSheet() }, { label: '加一张纸', click: () => { showSheet(false); CALLS.pageAdd(); } }, { type: 'separator' }, { label: '撕掉的', accelerator: 'Command+L', click: () => openList('torn') }, { label: '统计', click: () => openList('count') }, { role: 'close', label: '关闭窗口' }] },
    { label: '编辑', submenu: [{ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' }, { role: 'cut', label: '剪切' }, { role: 'copy', label: '拷贝' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' }] },
  ]) : null);
}

// ───────────────────────── 启动 ─────────────────────────

app.on('second-instance', () => showSheet());
app.on('activate', () => showSheet());
app.on('window-all-closed', () => {});
app.on('before-quit', () => { quitting = true; store?.flush(); if (store) { store.backedUp = 0; store.backup(toField(Date.now()).slice(0, 10)); } });
app.on('will-quit', () => { globalShortcut.unregisterAll(); store?.flush(); });

app.whenReady().then(async () => {
  protocol.handle('sila', (req) => {
    const file = path.normalize(path.join(SRC, decodeURIComponent(new URL(req.url).pathname)));
    if (!['renderer', 'shared', 'assets'].some((d) => file.startsWith(path.join(SRC, d) + path.sep))) return new Response('', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  store = new Store(app.getPath('userData'), refresh);
  setZone(settings().zone);
  store.backup(toField(Date.now()).slice(0, 10));
  if (!store.local.reread) { // 4.0 以前有些写法会认岔（“每天早晚 8 点”只记了早上），按现在的认法补正一次
    for (const n of [...store.notes.values()]) if (['desk', 'waiting'].includes(n.status)) { const fix = reread(n); if (fix) store.update(n.id, fix); }
    store.local.reread = 1;
    store.saveLocal();
  }
  updater = new Updater({ version: app.getVersion(), local: store.local, save: () => store.saveLocal(), kit: () => system.update, on: () => settings().updates, onChange: refresh });
  ai = new AI({ local: store.local, save: () => store.saveLocal(), http: (...args) => system.ai.http(...args), secret: system.ai.secret, onChange: refresh });
  phone = new Phone({
    local: store.local, save: () => store.saveLocal(), notes: () => [...store.notes.values()], driver: () => system.phone, alarm: () => settings().alarm,
    onDone: doneOnPhone, onMove: movedOnPhone, onChange: refresh,
  });
  appMenu();
  createStage();
  if (store.firstRun) {
    const t = Date.now();
    ['点左边的框，办完一件勾一件', '在下面写新的，按回车就记下'].forEach((text, i) => store.create({ text, createdAt: t + i }));
    ['捏住往下一扯，就收到纸底下', '办完的会划掉，放到这里'].forEach((text, i) => store.create({ text, status: 'done', createdAt: t - 2 + i, doneAt: t + i, demo: true })); // 演示用的，不算进统计
    store.local.sheet = {};
    store.local.news = NEWS;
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
  for (const e of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(e, place);
  if (process.env.SILA_TEST && !app.isPackaged) {
    store.local.lastEvening = dayKey(Date.now()); // 傍晚跑测试也别冒出来，要测的自己打开
    const { run } = await import(pathToFileURL(process.env.SILA_TEST).toString());
    run({ app, store, screen, activeNotes, onPaper, pages, asText, undo, windows: () => ({ sheet, list, stage }), CALLS, checkDue, wake, system, phone, updater, ai, request, download, lock: (on) => { locked = on; if (on) leave(Date.now()); }, showSheet, openList, tearState: () => tear });
  }
});
