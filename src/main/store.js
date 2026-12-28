// 每件事一个 JSON 文件，放在可以换成网盘目录的文件夹里；窗口位置、设置只留在本机。
// 分成几张纸时，每张纸也是一个文件（status 是 page），跟着一起同步、备份。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { setZone, toField, zoneId } from '../shared/time.js';
import { FIRST } from '../shared/pages.js';

const DAY = 24 * 3600e3;
const KEEP_TORN = 30 * DAY;
const KEEP_BACKUPS = 14; // 备份留最近这么多天的
const BACKUP_EVERY = 10 * 60_000;
const SUDDEN = 3; // 几分钟里没了这么多件，又不是人删的，多半是出了岔子
const WHILE = 3 * 60_000;

/** 先写到旁边，落到盘上了再换过去：写到一半断电，原来那份还是好的 */
function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  const f = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(f, JSON.stringify(data, null, 1));
    try { fs.fsyncSync(f); } catch { /* 有的网盘不支持 */ }
  } finally { fs.closeSync(f); }
  fs.renameSync(tmp, file);
}
function readJSON(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
const isNote = (n) => n && typeof n.id === 'string' && /^[\w-]{6,40}$/.test(n.id) && typeof n.text === 'string' && ['desk', 'done', 'waiting', 'torn', 'page'].includes(n.status);
const things = (list) => list.filter((n) => n.status !== 'page'); // 只算事，不算纸

export const DEFAULT_SETTINGS = {
  paper: 'white',
  hotkey: 'Control+Alt+N',
  size: 'normal', // 字的大小
  sound: true,
  onTop: true,
  morning: true,
  evening: true,
  updates: true,
  alarm: true, // 手机像闹钟一样响
  zone: null, // null：跟着电脑
  dataDir: null,
};

export class Store {
  constructor(userData, onExternal, pollEvery = 5000) {
    this.localFile = path.join(userData, 'local.json');
    this.backupDir = path.join(userData, 'backups');
    this.defaultDir = path.join(userData, 'notes');
    this.onExternal = onExternal;
    fs.mkdirSync(userData, { recursive: true });
    let saved = readJSON(this.localFile);
    if (!saved && fs.existsSync(this.localFile)) { // 文件坏了：留一份备查，再从头开始
      fs.copyFileSync(this.localFile, `${this.localFile}.broken`);
    }
    saved ??= {};
    this.firstRun = !saved.sheet && !saved.pad;
    this.local = { lastDigest: '', ...saved, settings: { ...DEFAULT_SETTINGS, ...saved.settings } };
    this.notes = new Map();
    this.dirty = new Map();
    this.local.machine ??= crypto.randomUUID().slice(0, 8);
    this.gone = []; // 刚刚不见了的 { n, at }，还说不准
    this.lost = []; // 说得准是弄丢了的
    this.problem = null;
    setZone(this.local.settings.zone); // 打开时就会清旧的，算在哪天要按它
    this.open();
    const [last] = this.backups(); // 上次还在、这次打开没有的，也算
    if (last && Date.now() - Date.parse(last.day) < KEEP_BACKUPS * DAY) this.vanish(last.notes);
    this.poller = setInterval(() => this.poll(), pollEvery);
    this.poller.unref?.();
  }

  get dir() { return this.local.settings.dataDir || this.defaultDir; }

  open() {
    this.watcher?.close();
    this.watcher = null;
    this.problem = null;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
    } catch (e) {
      // 网盘没挂上时退回本机目录，不能让人写不了便签
      this.problem = `打不开同步文件夹「${this.dir}」，便签先存在本机`;
      this.local.settings.dataDir = null;
      fs.mkdirSync(this.dir, { recursive: true });
    }
    this.notes.clear();
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue;
      const n = readJSON(path.join(this.dir, f));
      if (isNote(n) && f === `${n.id}.json`) this.notes.set(n.id, n);
      else if (!n) this.heal(f);
    }
    for (const n of [...this.notes.values()]) {
      if (n.status === 'torn' && Date.now() - n.tornAt > KEEP_TORN) this.discard(n);
    }
    try {
      this.watcher = fs.watch(this.dir, () => { clearTimeout(this.rescan); this.rescan = setTimeout(() => this.pull(), 250); });
      this.watcher.on('error', () => {});
    } catch { /* 有的网盘不支持监听，靠下面的定时核对 */ }
    this.kept = null;
    this.seen = this.signature();
  }

  /** 系统的变化通知会漏，所以每隔几秒核对一次文件名和修改时间，变了才去读 */
  signature() {
    try {
      return fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')).map((f) => `${f}${fs.statSync(path.join(this.dir, f), { throwIfNoEntry: false })?.mtimeMs}`).join('|');
    } catch { return null; }
  }
  poll() {
    const now = this.signature();
    if (now === null || now === this.seen) return;
    this.seen = now;
    this.pull();
  }

  // ── 备份：每天一份，只放在这台电脑上，不跟着网盘走 ──
  /** 新的在前：[{ day, notes }] */
  backups() {
    let files = [];
    try { files = fs.readdirSync(this.backupDir).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().reverse(); } catch { /* 还没有过 */ }
    return files.map((f) => ({ day: f.slice(0, 10), notes: (readJSON(path.join(this.backupDir, f)) ?? []).filter(isNote) }));
  }
  /** 当天的那份只添不减：中途不见了的，备份里还在 */
  backup(day, now = Date.now()) {
    if (now - (this.backedUp ?? 0) < BACKUP_EVERY) return;
    this.backedUp = now;
    try {
      const file = path.join(this.backupDir, `${day}.json`);
      const old = readJSON(file) ?? [];
      const all = new Map(old.filter(isNote).map((n) => [n.id, n]));
      for (const n of this.notes.values()) all.set(n.id, n);
      const data = [...all.values()];
      if (!data.length || JSON.stringify(data) === JSON.stringify(old)) return;
      fs.mkdirSync(this.backupDir, { recursive: true });
      writeAtomic(file, data);
      for (const { day: d } of this.backups().slice(KEEP_BACKUPS)) fs.rmSync(path.join(this.backupDir, `${d}.json`), { force: true });
    } catch (e) { console.error('备份没存上', e.message); }
  }
  /** 备份里有、现在没有的。撕掉以后才没的，是到日子清走的，不算；人删的也不算 */
  missing() {
    const seen = new Set([...this.notes.keys(), ...Object.keys(this.erased())]);
    const out = [];
    for (const { notes } of this.backups()) for (const n of notes) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      if (n.status !== 'torn') out.push(n);
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }
  /** 拿回来。原来那张纸也不见了的，纸也一起拿回来 */
  restore(list) {
    const pages = this.missing().filter((p) => p.status === 'page' && list.some((n) => n.page === p.id));
    for (const n of [...pages, ...list]) if (!this.notes.has(n.id)) this.create(n);
    this.vanish();
  }
  /** 本来就不要了 */
  forget(list) {
    this.erase(list.map((n) => n.id));
    this.vanish();
  }
  /** 人删掉的：这台电脑记着的，加上一起用的电脑说的 */
  erased() {
    const all = { ...this.local.erased };
    if (this.local.settings.dataDir) try { for (const f of fs.readdirSync(this.dir)) if (/^erased-\w+\.json$/.test(f)) Object.assign(all, readJSON(path.join(this.dir, f))); } catch { /* 网盘不在 */ }
    return all;
  }
  /** 记下哪些是人删的，免得以后当成弄丢的 */
  erase(ids) {
    const old = Date.now() - (KEEP_BACKUPS + 2) * DAY;
    this.local.erased = { ...Object.fromEntries(Object.entries(this.local.erased ?? {}).filter(([, at]) => at > old)), ...Object.fromEntries(ids.map((id) => [id, Date.now()])) };
    this.told = false;
    this.saveLocal();
  }
  /** 这几件不见了。几分钟里没了好几件才算数；算数以后，一直说到每一件都有着落 */
  vanish(list = []) {
    const now = Date.now();
    this.gone.push(...list.filter((n) => n.status !== 'torn').map((n) => ({ n, at: now })));
    if (!this.gone.length) return;
    const erased = this.erased();
    this.gone = this.gone.filter(({ n, at }) => !this.notes.has(n.id) && !erased[n.id] && (this.lost.length || now - at < WHILE));
    const all = this.gone.map((g) => g.n);
    this.lost = things(all).length >= (this.lost.length ? 1 : SUDDEN) ? all : [];
  }
  // ── 办完过多少：文件删了，件数还留着，统计用 ──
  /** 撕掉的到日子清走，或者人扔掉了：记一笔再删。记的是编号的前八位，两台电脑同时清了同一件，也只算一件 */
  discard(n) {
    if (n.status === 'torn' && !n.dropped && !n.demo) {
      const day = toField(n.doneAt ?? n.tornAt).slice(0, 10);
      const by = ((this.local.tally ??= {})[day] ??= {});
      const page = n.page ?? FIRST;
      const key = n.id.slice(0, 8);
      if (!by[page]?.split(' ').includes(key)) by[page] = by[page] ? `${by[page]} ${key}` : key;
      this.told = false;
      this.saveLocal();
    }
    this.remove(n.id);
  }
  /** { '2026-12-27': { 纸的编号: 几件 } }，几台电脑记的合在一起 */
  tallies() {
    const all = {};
    const add = (tally) => { for (const [day, by] of Object.entries(tally ?? {})) for (const [page, keys] of Object.entries(by ?? {})) for (const k of String(keys).split(' ')) ((all[day] ??= {})[page] ??= new Set()).add(k); };
    add(this.local.tally);
    if (this.local.settings.dataDir) try { for (const f of fs.readdirSync(this.dir)) if (/^tally-\w+\.json$/.test(f)) add(readJSON(path.join(this.dir, f))); } catch { /* 网盘不在 */ }
    return Object.fromEntries(Object.entries(all).map(([day, by]) => [day, Object.fromEntries(Object.entries(by).map(([page, keys]) => [page, keys.size]))]));
  }
  /** 文件坏了读不出来（多半是写的时候断了电）：用备份里最近的那份补上 */
  heal(f) {
    const file = path.join(this.dir, f);
    try { if (Date.now() - fs.statSync(file).mtimeMs < 60_000) return; } catch { return; } // 刚动过的，可能网盘还没传完
    for (const { notes } of (this.kept ??= this.backups())) {
      const n = notes.find((x) => `${x.id}.json` === f);
      if (n) { this.notes.set(n.id, n); this.writeNote(n.id); return; }
    }
  }

  /** 看看别的电脑有没有改过文件 */
  pull() {
    let files;
    try { files = new Set(fs.readdirSync(this.dir).filter((f) => f.endsWith('.json'))); } catch { return; }
    const changed = [];
    for (const f of files) {
      const n = readJSON(path.join(this.dir, f));
      if (!isNote(n) || f !== `${n.id}.json`) continue;
      const mine = this.notes.get(n.id);
      if (!mine || n.updatedAt > mine.updatedAt) {
        clearTimeout(this.dirty.get(n.id));
        this.dirty.delete(n.id);
        this.notes.set(n.id, n);
        changed.push(n.id);
      } else if (n.updatedAt < mine.updatedAt && !this.dirty.has(n.id)) this.writeNote(n.id); // 网盘拿旧的盖了新的：再写一遍，不然下次打开就是旧的
    }
    const without = [];
    for (const [id, n] of [...this.notes]) {
      if (files.has(`${id}.json`) || this.dirty.has(id)) continue;
      this.notes.delete(id);
      changed.push(id);
      without.push(n);
    }
    const was = this.lost.length;
    this.vanish(without);
    if (changed.length || this.lost.length !== was) this.onExternal(changed);
  }

  moveTo(dir) {
    this.flush();
    const mine = [...this.notes.values()];
    this.local.settings.dataDir = dir;
    this.open();
    if (this.problem) return this.problem;
    for (const n of mine) {
      const there = this.notes.get(n.id);
      if (!there || n.updatedAt > there.updatedAt) { this.notes.set(n.id, n); this.writeNote(n.id); }
    }
    this.told = false;
    this.saveLocal();
    return null;
  }

  create(fields) {
    const now = Date.now();
    const note = {
      id: crypto.randomUUID(), text: '', status: 'desk', createdAt: now, updatedAt: now,
      due: null, repeat: null, timePhrase: null, dueMode: 'auto', ringing: false, tornAt: null, tape: null, ...fields,
    };
    if (note.due) note.tz ??= zoneId();
    if (this.local.erased?.[note.id]) { delete this.local.erased[note.id]; this.told = false; this.saveLocal(); } // 反悔了，又要了
    this.notes.set(note.id, note);
    this.writeNote(note.id);
    return note;
  }

  update(id, patch) {
    const n = this.notes.get(id);
    if (!n) return null;
    if (patch.due && patch.due !== n.due) n.tz = zoneId(); // 这个时间是按哪个时区定的，换时区时要用
    Object.assign(n, patch, { id, updatedAt: Math.max(Date.now(), n.updatedAt + 1) });
    clearTimeout(this.dirty.get(id));
    this.dirty.delete(id);
    this.dirty.set(id, setTimeout(() => this.writeNote(id), 300 + this.dirty.size * 15)); // 落盘要几毫秒，一次改了好几件就错开写，手上正撕着纸也不会顿
    return n;
  }

  writeNote(id) {
    clearTimeout(this.dirty.get(id));
    const n = this.notes.get(id);
    if (!n) { this.dirty.delete(id); return; }
    try {
      writeAtomic(path.join(this.dir, `${id}.json`), n);
      this.dirty.delete(id);
    } catch (e) {
      console.error('便签没存上，5 秒后再试', e.message);
      this.dirty.set(id, setTimeout(() => this.writeNote(id), 5000));
    }
  }

  /** 不要了，彻底删掉 */
  remove(id) {
    this.erase([id]);
    clearTimeout(this.dirty.get(id));
    this.dirty.delete(id);
    this.notes.delete(id);
    fs.rmSync(path.join(this.dir, `${id}.json`), { force: true });
  }

  saveLocal() {
    clearTimeout(this.localTimer);
    this.localTimer = setTimeout(() => this.writeLocal(), 300);
  }
  writeLocal() {
    clearTimeout(this.localTimer);
    this.localTimer = null;
    try { writeAtomic(this.localFile, this.local); } catch (e) { console.error('设置没存上', e.message); }
    if (this.told !== false || !this.local.settings.dataDir) return;
    try { // 几台电脑一起用：告诉别的电脑，这些是人删的；办完过多少也报一声
      for (const what of ['erased', 'tally']) if (this.local[what]) writeAtomic(path.join(this.dir, `${what}-${this.local.machine}.json`), this.local[what]);
      this.told = true;
    } catch { /* 下次再说 */ }
  }
  flush() {
    for (const id of [...this.dirty.keys()]) this.writeNote(id);
    if (this.localTimer) this.writeLocal();
  }
}
