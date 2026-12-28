import { test, expect, afterEach } from 'bun:test';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Store } from '../src/main/store.js';
import { FIRST, homeOf, inOrder } from '../src/shared/pages.js';
import { setZone, toField } from '../src/shared/time.js';
const made = []; const stores = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sila-t-')); made.push(d); return d; };
const open = (dir, cb = () => {}) => { const s = new Store(dir, cb, 200); stores.push(s); return s; };
const until = async (f) => { for (let i = 0; i < 80; i++) { if (f()) return true; await Bun.sleep(25); } return false; };
afterEach(() => { for (const s of stores.splice(0)) { s.watcher?.close(); clearInterval(s.poller); s.flush(); } for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

test('关了再开，便签和位置都在', () => {
  const dir = tmp(); const a = open(dir); const n = a.create({ text: '买牛奶' });
  a.update(n.id, { text: '买两盒牛奶' }); a.local.sheet = { at: { x: 5, y: 6 } }; a.saveLocal(); a.flush();
  const b = open(dir); expect(b.notes.get(n.id).text).toBe('买两盒牛奶'); expect(b.local.sheet.at).toEqual({ x: 5, y: 6 });
});
test('坏文件、乱七八糟的文件不影响别的便签', () => {
  const dir = tmp(); const a = open(dir); const n = a.create({ text: '好的' });
  fs.writeFileSync(path.join(a.dir, 'bad.json'), '{"id":'); fs.writeFileSync(path.join(a.dir, 'x.json'), '{"id":"../../evil","text":"x","status":"desk"}'); fs.writeFileSync(path.join(a.dir, `${n.id} (冲突).json`), JSON.stringify(n));
  expect([...open(dir).notes.keys()]).toEqual([n.id]);
});
test('设置文件坏了，留一份备份再重来', () => {
  const dir = tmp(); fs.writeFileSync(path.join(dir, 'local.json'), '{oops'); const s = open(dir);
  expect(s.local.settings.sound).toBe(true); expect(fs.existsSync(path.join(dir, 'local.json.broken'))).toBe(true);
});
test('两台电脑共用一个文件夹：新写、修改、撕掉、彻底扔掉都会同步', async () => {
  const cloud = tmp(); const a = open(tmp()); const old = a.create({ text: '原来就有的' });
  let hits = 0; const b = open(tmp(), () => hits++);
  expect(a.moveTo(cloud)).toBeNull(); expect(b.moveTo(cloud)).toBeNull();
  expect(b.notes.get(old.id).text).toBe('原来就有的');
  const n = a.create({ text: '甲写的' }); expect(await until(() => b.notes.has(n.id))).toBe(true);
  b.update(n.id, { text: '乙改的' }); b.flush(); expect(await until(() => a.notes.get(n.id).text === '乙改的')).toBe(true);
  a.update(n.id, { status: 'torn', tornAt: Date.now() }); a.flush(); expect(await until(() => b.notes.get(n.id).status === 'torn')).toBe(true);
  b.remove(n.id); expect(await until(() => !a.notes.has(n.id))).toBe(true); expect(hits).toBeGreaterThan(1);
});
test('系统漏发变化通知，也能同步到', async () => {
  const cloud = tmp(); const a = open(tmp()); const b = open(tmp()); a.moveTo(cloud); b.moveTo(cloud); b.watcher.close();
  const n = a.create({ text: '甲' }); expect(await until(() => b.notes.has(n.id))).toBe(true);
});
test('旧内容不会盖掉新内容', () => {
  const dir = tmp(); const a = open(dir); const n = a.create({ text: '一' }); const stale = JSON.stringify({ ...n, text: '旧' }); const file = path.join(a.dir, `${n.id}.json`);
  a.update(n.id, { text: '新' }); fs.writeFileSync(file, stale); a.pull(); expect(a.notes.get(n.id).text).toBe('新');
  a.flush(); fs.writeFileSync(file, stale); a.pull(); expect(JSON.parse(fs.readFileSync(file, 'utf8')).text).toBe('新'); // 网盘拿旧的盖了新的：写回去，下次打开还是新的
});
test('打了勾的一直留着，不会被当成撕掉的清走', () => {
  const dir = tmp(); const a = open(dir); const n = a.create({ text: '办完了', status: 'done', doneAt: Date.now() - 90 * 864e5 });
  expect(open(dir).notes.get(n.id).status).toBe('done');
});
test('撕掉超过 30 天的自动清走，没到的留着', () => {
  const dir = tmp(); const a = open(dir); const day = 864e5;
  const x = a.create({ text: '旧', status: 'torn', tornAt: Date.now() - 31 * day }); const y = a.create({ text: '新', status: 'torn', tornAt: Date.now() - 29 * day });
  expect([...open(dir).notes.keys()]).toEqual([y.id]); expect(fs.existsSync(path.join(a.dir, `${x.id}.json`))).toBe(false);
});
test('同步文件夹打不开：退回本机并说明', () => {
  const s = open(tmp()); const f = path.join(tmp(), 'file'); fs.writeFileSync(f, ''); expect(s.moveTo(path.join(f, 'sub'))).toContain('打不开'); expect(s.dir).toBe(s.defaultDir); s.create({ text: '照样能写' }); expect(s.notes.size).toBe(1);
});
const T0 = Date.parse('2026-12-26T04:00:00Z');
const texts = (list) => list.map((n) => n.text).sort();
const wipe = (s, keep = () => false) => { for (const n of [...s.notes.values()]) if (!keep(n)) fs.rmSync(path.join(s.dir, `${n.id}.json`)); };
test('每天留一份备份：当天的只添不减，只留最近 14 天', () => {
  const s = open(tmp()); const a = s.create({ text: '甲' }); s.backup('2026-12-26', T0); s.create({ text: '乙' });
  s.backup('2026-12-26', T0 + 60_000); expect(texts(s.backups()[0].notes)).toEqual(['甲']); // 十分钟里不重复备
  s.remove(a.id); s.backup('2026-12-26', T0 + 11 * 60_000); expect(texts(s.backups()[0].notes)).toEqual(['乙', '甲'].sort());
  for (let d = 0; d < 20; d++) s.backup(new Date(T0 + (d + 1) * 864e5).toISOString().slice(0, 10), T0 + (d + 1) * 864e5);
  const days = s.backups().map((b) => b.day); expect(days.length).toBe(14); expect(days[0]).toBe('2027-01-15');
});
test('备份里找得回来的：弄丢的算，自己删的、撕掉的不算；拿回来还是原来那件', () => {
  const s = open(tmp()); const [a, b, c, d] = ['弄丢的', '自己删的', '撕掉的', '还在的'].map((text, i) => s.create({ text, createdAt: T0 + i, updatedAt: T0 + i, due: i ? null : T0 + 9e9, tz: 'Asia/Tokyo' }));
  s.update(c.id, { status: 'torn', tornAt: Date.now() }); s.flush(); s.backup('2026-12-26', T0); s.remove(b.id); wipe(s, (n) => n.id === d.id); s.pull();
  expect(texts(s.missing())).toEqual(['弄丢的']); expect(s.lost).toEqual([]); // 只少了一件，不嚷嚷
  s.restore(s.missing()); expect(s.notes.get(a.id)).toEqual(a); expect(s.missing()).toEqual([]); expect(open(path.dirname(s.localFile)).notes.get(a.id)).toEqual(a);
});
test('一下子没了好几件：说一声；拿回来就不说了，说了不要也不再问', () => {
  const s = open(tmp()); for (const t of ['一', '二', '三', '四']) s.create({ text: t }); s.backup('2026-12-26', T0); s.flush();
  wipe(s); s.pull(); expect(texts(s.lost)).toEqual(['一', '三', '二', '四'].sort());
  s.restore([s.lost.find((n) => n.text === '一')]); expect(s.lost.length).toBe(3); s.restore([s.lost[0]]); expect(s.lost.length).toBe(2); // 说到都有着落为止
  s.forget(s.lost); expect(s.lost).toEqual([]); expect(s.missing()).toEqual([]); s.flush(); s.pull(); expect(s.lost).toEqual([]);
});
test('网盘一件一件慢慢删，也看得出来；自己又回来了，就不说了', () => {
  const s = open(tmp()); const all = ['一', '二', '三'].map((text) => s.create({ text })); const kept = all.map((n) => [path.join(s.dir, `${n.id}.json`), JSON.stringify(n)]);
  for (const [f] of kept) { expect(s.lost).toEqual([]); fs.rmSync(f); s.pull(); }
  expect(s.lost.length).toBe(3); let told = 0; s.onExternal = () => told++; for (const [f, x] of kept) fs.writeFileSync(f, x); s.pull(); expect(s.lost).toEqual([]); expect(told).toBe(1);
});
test('没开着的时候丢的，打开就说；太久以前的备份不算', () => {
  const dir = tmp(); const day = (ago) => new Date(Date.now() - ago * 864e5).toISOString().slice(0, 10);
  for (const [ago, n] of [[1, 3], [20, 0]]) {
    const s = open(dir); for (const t of ['一', '二', '三']) s.create({ text: t }); fs.rmSync(s.backupDir, { recursive: true, force: true }); s.backup(day(ago)); s.flush(); wipe(s);
    const again = open(dir); expect(again.lost.length).toBe(n); again.forget(again.lost); again.flush(); expect(open(dir).lost).toEqual([]);
  }
});
test('两台电脑一起用：那台上删的，这台不当成弄丢的；那台反悔了，两边都有', async () => {
  const cloud = tmp(); const a = open(tmp()); const b = open(tmp()); a.moveTo(cloud); b.moveTo(cloud);
  const list = ['一', '二', '三', '四'].map((text) => a.create({ text })); expect(await until(() => b.notes.size === 4)).toBe(true); b.backup('2026-12-26', T0);
  for (const n of list) a.remove(n.id); a.flush(); expect(await until(() => !b.notes.size && !b.lost.length)).toBe(true); expect(b.missing()).toEqual([]);
  a.create({ ...list[0], updatedAt: Date.now() }); expect(await until(() => b.notes.size === 1)).toBe(true); a.flush(); expect(b.erased()[list[0].id]).toBeUndefined();
  expect(open(path.dirname(b.localFile)).notes.size).toBe(1); // 那份名单不会被当成一件事
});
test('文件坏了读不出来：用备份补上；刚动过的先等等，可能还没传完', () => {
  const dir = tmp(); const s = open(dir); const [a, b] = ['坏了很久', '正在传'].map((text) => s.create({ text })); s.backup('2026-12-26', T0); s.flush();
  for (const n of [a, b]) fs.writeFileSync(path.join(s.dir, `${n.id}.json`), ''); const old = new Date(Date.now() - 3600e3); fs.utimesSync(path.join(s.dir, `${a.id}.json`), old, old);
  const again = open(dir); expect(texts([...again.notes.values()])).toEqual(['坏了很久']); expect(JSON.parse(fs.readFileSync(path.join(s.dir, `${a.id}.json`), 'utf8')).text).toBe('坏了很久');
  expect(texts(again.missing())).toEqual(['正在传']);
});
test('一次改了好几件：错开写，都写得进去', async () => {
  const s = open(tmp()); const list = Array.from({ length: 12 }, (_, i) => s.create({ text: String(i) })); for (const n of list) s.update(n.id, { status: 'done', doneAt: 1 });
  expect(await until(() => !s.dirty.size)).toBe(true); for (const n of list) expect(JSON.parse(fs.readFileSync(path.join(s.dir, `${n.id}.json`), 'utf8')).status).toBe('done');
});
test('几张纸也是一个个文件：关了再开、换电脑都在；旧版写的事算头一张的', async () => {
  const cloud = tmp(); const a = open(tmp()); const b = open(tmp()); a.moveTo(cloud); b.moveTo(cloud);
  const first = a.create({ id: FIRST, status: 'page', text: '待办', order: 0 }); const home = a.create({ status: 'page', text: '家里', paper: 'cream', order: 1 }); const n = a.create({ text: '买灯泡', page: home.id }); const old = a.create({ text: '没写在哪张上' });
  expect(await until(() => b.notes.size === 4)).toBe(true); const pages = inOrder([...b.notes.values()].filter((x) => x.status === 'page')); expect(pages.map((p) => p.text)).toEqual(['待办', '家里']);
  expect(homeOf(b.notes.get(n.id), pages)).toBe(home.id); expect(homeOf(b.notes.get(old.id), pages)).toBe(first.id);
  expect(homeOf({ page: '早就不在了' }, pages)).toBe(first.id); expect(homeOf(old, [home])).toBe(home.id); expect(homeOf(old, [])).toBe(FIRST);
});
test('纸和事一起不见了：只数事，拿回来的时候纸也回来', () => {
  const s = open(tmp()); const p = s.create({ status: 'page', text: '家里' }); for (const t of ['一', '二']) s.create({ text: t, page: p.id }); s.backup('2026-12-26', T0); s.flush();
  wipe(s); s.pull(); expect(s.lost).toEqual([]); // 两件事加一张纸，不到三件
  s.restore([s.missing().find((n) => n.text === '一')]); expect(texts([...s.notes.values()])).toEqual(['一', '家里'].sort()); s.restore(s.missing()); expect(s.notes.size).toBe(3);
  s.create({ text: '三', page: p.id }); s.flush(); wipe(s); s.pull(); expect(s.lost.length).toBe(4); s.restore(s.lost); expect(s.notes.size).toBe(4); expect(s.lost).toEqual([]);
});
test('撕掉的清走以后，办完过多少还记得；几台电脑的加在一起，没办就不要了的不算', async () => {
  const day = 864e5; const at = Date.now() - 40 * day; const key = toField(at).slice(0, 10); const dir = tmp(); const a = open(dir);
  for (const more of [{}, {}, { dropped: true }]) a.create({ text: '旧', status: 'torn', doneAt: at, tornAt: Date.now() - 31 * day, ...more }); a.flush();
  const again = open(dir); expect(again.notes.size).toBe(0); expect(again.tallies()).toEqual({ [key]: { 'main-page': 2 } });
  const cloud = tmp(); const b = open(tmp()); again.moveTo(cloud); b.moveTo(cloud); again.flush(); expect(b.tallies()).toEqual({ [key]: { 'main-page': 2 } });
  for (const page of ['home', undefined]) b.discard(b.create({ text: '乙扔的', page, status: 'torn', doneAt: at, tornAt: Date.now() })); b.flush(); const both = { [key]: { 'main-page': 3, home: 1 } }; expect(b.tallies()).toEqual(both); expect(again.tallies()).toEqual(both); expect(open(path.dirname(b.localFile)).notes.size).toBe(0);
});
test('两台电脑清了同一件，只算一件；试用的那几件不算；按自己设的时区算在哪天', async () => {
  const cloud = tmp(); const a = open(tmp()); const b = open(tmp()); a.moveTo(cloud); b.moveTo(cloud); const at = Date.parse('2026-12-01T15:30:00Z'); // 东京已经是 2 号了
  a.local.settings.zone = 'Asia/Tokyo'; a.flush(); a.saveLocal(); a.flush(); setZone('Asia/Tokyo');
  const both = ['甲', '乙'].map((text) => a.create({ text, status: 'torn', doneAt: at, tornAt: at })); expect(await until(() => b.notes.size === 2)).toBe(true);
  for (const n of both) { a.discard(n); b.discard(n); } a.discard(a.create({ text: '试用的', demo: true, status: 'torn', doneAt: at, tornAt: at })); a.flush(); b.flush();
  expect(a.tallies()).toEqual({ '2026-12-02': { 'main-page': 2 } }); expect(b.tallies()).toEqual(a.tallies());
  const old = a.create({ text: '到日子了', status: 'torn', doneAt: at, tornAt: Date.now() - 31 * 864e5 }); a.flush(); setZone(null);
  const again = open(path.dirname(a.localFile)); expect(again.notes.has(old.id)).toBe(false); expect(again.tallies()).toEqual({ '2026-12-02': { 'main-page': 3 } }); setZone(null);
});
