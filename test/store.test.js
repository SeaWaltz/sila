import { test, expect, afterEach } from 'bun:test';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Store } from '../src/main/store.js';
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
  const dir = tmp(); const a = open(dir); const n = a.create({ text: '一' }); const stale = JSON.stringify({ ...n, text: '旧' });
  a.update(n.id, { text: '新' }); fs.writeFileSync(path.join(a.dir, `${n.id}.json`), stale); a.pull(); expect(a.notes.get(n.id).text).toBe('新');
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
