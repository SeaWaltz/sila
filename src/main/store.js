// 每张便签一个 JSON 文件，放在可以换成网盘目录的文件夹里；窗口位置、设置只留在本机。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { zoneId } from '../shared/time.js';

const KEEP_TORN = 30 * 24 * 3600e3;

function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}
function readJSON(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
const isNote = (n) => n && typeof n.id === 'string' && /^[\w-]{6,40}$/.test(n.id) && typeof n.text === 'string' && ['desk', 'done', 'waiting', 'torn'].includes(n.status);

export const DEFAULT_SETTINGS = {
  paper: 'white',
  hotkey: 'Control+Alt+N',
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
    this.problem = null;
    this.open();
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
    }
    for (const n of [...this.notes.values()]) {
      if (n.status === 'torn' && Date.now() - n.tornAt > KEEP_TORN) this.remove(n.id);
    }
    try {
      this.watcher = fs.watch(this.dir, () => { clearTimeout(this.rescan); this.rescan = setTimeout(() => this.pull(), 250); });
      this.watcher.on('error', () => {});
    } catch { /* 有的网盘不支持监听，靠下面的定时核对 */ }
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
      }
    }
    for (const id of [...this.notes.keys()]) {
      if (!files.has(`${id}.json`) && !this.dirty.has(id)) { this.notes.delete(id); changed.push(id); }
    }
    if (changed.length) this.onExternal(changed);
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
    this.saveLocal();
    return null;
  }

  create(fields) {
    const now = Date.now();
    const note = {
      id: crypto.randomUUID(), text: '', status: 'desk', createdAt: now, updatedAt: now,
      due: null, repeat: null, timePhrase: null, dueMode: 'auto', ringing: false, tornAt: null, tape: null, ...fields,
    };
    if (note.due) note.tz = zoneId();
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
    this.dirty.set(id, setTimeout(() => this.writeNote(id), 300));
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

  remove(id) {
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
  }
  flush() {
    for (const id of [...this.dirty.keys()]) this.writeNote(id);
    if (this.localTimer) this.writeLocal();
  }
}
