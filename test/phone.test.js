import { expect, test, beforeEach } from 'bun:test';
import { Phone, PhoneError, wanted } from '../src/main/phone.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { reminders } from '../src/main/reminders.js';
import { setZone } from '../src/shared/time.js';
import { icloud, looksRight, tags, toICS } from '../src/main/icloud.js';

const MIN = 60e3; const H = 60 * MIN; const DAY = 24 * H;
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
const note = (o) => ({ id: 'aaaaaa-1', text: '交房租', status: 'desk', due: at(24, 15), repeat: null, ...o });
const hours = (map) => [...map.values()].map((x) => { const d = new Date(x.due); return `${d.getDate()}日${d.getHours()}点`; }).join();

test('只有没办完、写了时间的才上手机', () => {
  const now = at(24, 10);
  expect(wanted([note()], now).size).toBe(1);
  for (const o of [{ due: null }, { status: 'done' }, { status: 'torn' }, { text: ' \n ' }]) expect(wanted([note(o)], now).size).toBe(0);
  expect([...wanted([note({ text: '\n交房租\n转给房东\n留截图' })], now).values()][0]).toEqual({ title: '交房租', note: '转给房东\n留截图', due: at(24, 15) });
});
test('重复的往后排好：每天七次、每周两周内、每月一次', () => {
  const now = at(24, 10);
  expect(hours(wanted([note({ due: at(25, 9), repeat: { kind: 'day', hour: 9, min: 0 } })], now))).toBe('25日9点,26日9点,27日9点,28日9点,29日9点,30日9点,31日9点');
  expect(wanted([note({ due: at(28, 9), repeat: { kind: 'week', days: [1], hour: 9, min: 0 } })], now).size).toBe(2);
  expect(wanted([note({ due: at(30, 9), repeat: { kind: 'month', day: 30, hour: 9, min: 0 } })], now).size).toBe(1);
});
test('隔几小时的从上一次数起，过一会儿再算还是同样几条', () => {
  const n = note({ due: at(24, 11), repeat: { kind: 'every', ms: 2 * H } });
  expect(hours(wanted([n], at(24, 10)))).toBe('24日11点,24日13点,24日15点');
  expect([...wanted([n], at(24, 12)).keys()]).toEqual([...wanted([n], at(24, 10)).keys()]);
});
test('一天好几次的也管够一周；只在某一段时间里的，夜里不响', () => {
  const twice = wanted([note({ due: at(24, 20), repeat: { kind: 'day', hour: 8, min: 0, more: [[20, 0]] } })], at(24, 10));
  expect(hours(twice)).toStartWith('24日20点,25日8点,25日20点,26日8点'); expect(hours(twice)).toEndWith('31日8点'); expect(twice.size).toBe(14);
  const work = wanted([note({ due: at(24, 17), repeat: { kind: 'every', ms: H, span: [9 * 60, 18 * 60], days: [1, 2, 3, 4, 5] } })], at(24, 16, 30));
  expect(hours(work)).toBe('24日17点,24日18点,25日9点,25日10点,25日11点,25日12点,25日13点'); // 24 号周四、25 号周五
});
test('电脑关了几天：中间过掉的不留，今天这次往后都在', () => {
  expect(hours(wanted([note({ due: at(20, 9), repeat: { kind: 'day', hour: 9, min: 0 } })], at(24, 10))).startsWith('20日9点,25日9点,26日9点')).toBe(true);
});

// ── 和手机对账 ──
let list; let log; let notes; let done; let moved; let phone; let trouble; let real; let clock;
const tick = () => new Promise((r) => setTimeout(r, 1));
beforeEach(() => {
  list = new Map(); log = []; notes = []; done = []; moved = []; trouble = null; let k = 0;
  real ??= Date.now; clock = at(24, 10); Date.now = () => clock;
  const driver = {
    way: 'reminders', every: 2 * MIN,
    connect: async () => { if (trouble) throw new PhoneError(trouble); return { who: 'iCloud' }; },
    pull: async () => { log.push('看'); if (trouble) throw new PhoneError(trouble); return list && [...list].map(([ref, x]) => ({ ref, ...x })); },
    push: async (puts, removes, wrote) => {
      if (trouble) throw new PhoneError(trouble);
      list ??= new Map();
      for (const p of puts) { const ref = p.ref ?? `r${++k}`; log.push(`${p.ref ? '改' : '放'}${p.title}`); list.set(ref, { title: p.title, due: p.due, done: false }); wrote(p.key, ref, p.due); }
      for (const x of removes) { log.push(`拿${list.get(x.ref)?.title ?? '空'}`); list.delete(x.ref); wrote(x.key, null); }
    },
  };
  phone = new Phone({ local: {}, save() {}, notes: () => notes, driver: () => driver, onDone: (id, due) => done.push([id, due]), onMove: (id, a, b) => { moved.push([id, a, b]); notes.find((n) => n.id === id).due = b; return true; }, onChange() {} });
});
const said = () => log.splice(0).filter((x) => x !== '看').join();
const the = (title) => [...list.values()].find((x) => x.title === title);

test('没打开就什么都不碰', async () => { notes = [note()]; phone.poke(); await phone.sync(true); phone.beat(clock); expect(log).toEqual([]); });
test('增、改字、改时间、办完、撤销都跟着变，没变就不打扰', async () => {
  notes = [note()]; expect(await phone.connect()).toEqual({}); expect(said()).toBe('放交房租');
  await phone.sync(false); expect(said()).toBe('');
  notes[0].text = '交房租和水电'; await phone.sync(false); expect(said()).toBe('改交房租和水电'); expect(list.size).toBe(1);
  notes[0].due = at(24, 18); await phone.sync(false); expect(said()).toBe('放交房租和水电,拿交房租和水电'); expect(the('交房租和水电').due).toBe(at(24, 18));
  notes[0].status = 'done'; await phone.sync(false); expect(list.size).toBe(0);
  notes[0].status = 'desk'; await phone.sync(false); expect(list.size).toBe(1);
});
test('过了点还没办的留在手机上；早就过了点的不补放', async () => {
  notes = [note()]; await phone.connect(); clock = at(24, 16); await phone.sync(true); expect(list.size).toBe(1);
  notes.push(note({ id: 'bbbbbb-1', text: '旧的', due: at(24, 9) })); await phone.sync(false); expect(list.size).toBe(1);
});
test('在手机上打勾：告诉纸上一次，不会又放回去', async () => {
  notes = [note()]; await phone.connect(); clock = at(24, 15, 1); the('交房租').done = true;
  await phone.sync(true); expect(done).toEqual([['aaaaaa-1', at(24, 15)]]); await phone.sync(true); expect(done.length).toBe(1); expect(list.size).toBe(1);
  notes[0].status = 'done'; await phone.sync(false); expect(phone.local.phone.sent).toEqual({}); expect(the('交房租').done).toBe(true);
});
test('在手机上删掉：不再放回去，改了时间才重新放', async () => {
  notes = [note()]; await phone.connect(); list.clear(); await phone.sync(true); expect(list.size).toBe(0); expect(done).toEqual([]);
  notes[0].due = at(24, 20); await phone.sync(false); expect(list.size).toBe(1);
});
test('在手机上改时间：纸上跟着改，手机上不多出一条', async () => {
  notes = [note()]; await phone.connect(); the('交房租').due = at(24, 16); await phone.sync(true);
  expect(moved).toEqual([['aaaaaa-1', at(24, 15), at(24, 16)]]); said(); await phone.sync(true); expect(said()).toBe(''); expect(moved.length).toBe(1); expect(list.size).toBe(1);
});
test('手机那边换了编号，按标题和时间认回来', async () => {
  notes = [note()]; await phone.connect(); const x = the('交房租'); list.clear(); list.set('new', x); await phone.sync(true); expect(Object.values(phone.local.phone.sent)[0].ref).toBe('new'); expect(list.size).toBe(1);
});
test('整个列表被删：重新放一遍', async () => { notes = [note()]; await phone.connect(); list = null; await phone.sync(true); expect(list.size).toBe(1); });
test('断网：过一会儿自己再试，不用人管；权限没了才算断开', async () => {
  notes = [note()]; await phone.connect(); notes.push(note({ id: 'bbbbbb-1', text: '后来写的' }));
  trouble = 'offline'; await phone.sync(false); expect(phone.fail).toBe('offline'); expect(phone.broken).toBe(false);
  phone.beat(clock + 30e3); await tick(); expect(phone.fail).toBe('offline');
  trouble = null; clock += 61e3; phone.beat(clock); await tick(); await phone.running; expect(phone.fail).toBe(null); expect(list.size).toBe(2);
  trouble = 'access'; await phone.sync(true); expect(phone.broken).toBe(true);
});
test('关掉：手机上排好的都拿走；拿不走如实说几条', async () => {
  notes = [note(), note({ id: 'bbbbbb-1', text: '别的' })]; await phone.connect(); expect(await phone.off()).toEqual({ left: 0 }); expect(list.size).toBe(0); expect(phone.on).toBe(false);
  await phone.connect(); trouble = 'offline'; expect(await phone.off()).toEqual({ left: 2 }); expect(phone.on).toBe(false);
});
test('试一下：两分钟后响，过十分钟自己收走', async () => {
  await phone.connect(); await phone.trial(); expect(list.size).toBe(1); expect([...list.values()][0].due).toBe(clock + 2 * MIN); expect(phone.view().trial).toBe(clock + 2 * MIN);
  clock += 13 * MIN; await phone.sync(false); expect(list.size).toBe(0); expect(phone.view().trial).toBe(null);
});
test('接通没成：说明原因，开关不会假装开着', async () => { trouble = 'access'; expect(await phone.connect()).toEqual({ error: 'access' }); expect(phone.on).toBe(false); });

// ── 换时区：“提醒事项”只记得住几点几分 ──
/** 和真的一样：存的时候丢掉时区，读的时候按当时的时区补回来 */
function wallClock(start) {
  const hours = { 'Asia/Shanghai': 8, 'America/Los_Angeles': -8 }; const d = phone.driver(); const { pull, push } = d; let z = start;
  d.zone = () => z;
  d.push = (puts, removes, wrote) => push(puts.map((p) => ({ ...p, due: p.due + hours[z] * H })), removes, (key, ref, at) => wrote(key, ref, at && at - hours[z] * H));
  d.pull = async () => (await pull())?.map((x) => ({ ...x, due: x.due - hours[z] * H })) ?? null;
  return { to: (to) => { z = to; }, rings: (title) => the(title).due - 8 * H }; // 手机在北京：到点的真正时刻
}
test('换了时区：手机上的全部重放，不会当成在手机上改过时间', async () => {
  const w = wallClock('America/Los_Angeles'); notes = [note(), note({ id: 'bbbbbb-1', text: '别的', due: at(24, 20) })]; await phone.connect();
  expect(w.rings('交房租')).not.toBe(at(24, 15)); w.to('Asia/Shanghai'); await phone.sync(true);
  expect(moved).toEqual([]); expect([w.rings('交房租'), w.rings('别的')]).toEqual([at(24, 15), at(24, 20)]); expect(list.size).toBe(2);
  said(); await phone.sync(true); expect(said()).toBe(''); expect(moved).toEqual([]);
  the('交房租').due += H; await phone.sync(true); expect(moved).toEqual([['aaaaaa-1', at(24, 15), at(24, 16)]]); // 真在手机上改的，照样认
});
test('从 3.9.0 更新上来：账本里没写时区，也重放一遍', async () => {
  const w = wallClock('America/Los_Angeles'); notes = [note()]; await phone.connect(); delete phone.local.phone.zone; w.to('Asia/Shanghai');
  await phone.sync(false); expect(w.rings('交房租')).toBe(at(24, 15)); expect(phone.local.phone.zone).toBe('Asia/Shanghai'); expect(list.size).toBe(1);
});
test('换时区的当口：手机上打的勾照样算数，对不上号的重新放，不会漏', async () => {
  const w = wallClock('America/Los_Angeles'); notes = [note(), note({ id: 'bbbbbb-1', text: '别的' })]; await phone.connect(); the('别的').done = true; list.delete([...list].find(([, x]) => x.title === '交房租')[0]);
  w.to('Asia/Shanghai'); await phone.sync(true); expect(done).toEqual([['bbbbbb-1', at(24, 15)]]); expect(w.rings('交房租')).toBe(at(24, 15));
});
test('重放时断网：下回接着放完', async () => {
  const w = wallClock('America/Los_Angeles'); notes = [note()]; await phone.connect(); w.to('Asia/Shanghai'); trouble = 'offline'; await phone.sync(true); expect(phone.fail).toBe('offline');
  trouble = null; await phone.sync(true); expect(w.rings('交房租')).toBe(at(24, 15)); expect(moved).toEqual([]);
});
test('和“提醒事项”传话的小程序，跑在选定的时区里', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sila-tool-')); const tool = path.join(dir, 'tool');
  writeFileSync(tool, '#!/bin/sh\ncat >/dev/null\nprintf \'{"items":[{"title":"%s"}]}\' "$TZ"\n', { mode: 0o755 });
  try { for (const z of ['Asia/Shanghai', 'America/New_York']) { setZone(z); const d = reminders(tool); expect(d.zone()).toBe(z); expect((await d.pull())[0].title).toBe(z); } } finally { setZone(null); rmSync(dir, { recursive: true }); }
});

// ── 像闹钟一样响 ──
/** 手机上每一条标没标“紧急”，和放的时候一样：没提的不动 */
function ringer(answer = () => 'ok') {
  const d = phone.driver(); const { push } = d; const urgent = new Map(); const asked = []; const s = { on: true };
  d.alarms = true; phone.alarm = () => s.on;
  d.push = async (puts, removes, wrote) => {
    await push(puts, removes, (key, ref, at) => { const p = puts.find((x) => x.key === key); if (p && 'alarm' in p) { urgent.set(p.title, p.alarm); asked.push(`${p.alarm ? '响' : '不响'}${p.title}`); } wrote(key, ref, at); });
    return puts.some((p) => 'alarm' in p) ? answer() : null;
  };
  return { s, urgent, asked: () => asked.splice(0).join() };
}
test('放上去就标成响；改字、再同步都不去动它', async () => {
  const r = ringer(); notes = [note()]; await phone.connect(); expect(r.asked()).toBe('响交房租'); expect(phone.view().weak).toBe(undefined);
  await phone.sync(true); notes[0].text = '交房租和水电'; await phone.sync(false); expect(r.asked()).toBe('');
  notes.push(note({ id: 'bbbbbb-1', text: '后来写的' })); await phone.sync(false); expect(r.asked()).toBe('响后来写的');
});
test('关掉、再打开：还没到点的跟着换，过了点的不碰', async () => {
  const r = ringer(); notes = [note(), note({ id: 'bbbbbb-1', text: '晚的', due: at(24, 20) })]; await phone.connect(); r.asked(); clock = at(24, 16);
  r.s.on = false; await phone.sync(false); expect(r.asked()).toBe('不响晚的'); notes.push(note({ id: 'cccccc-1', text: '新的', due: at(24, 21) })); await phone.sync(false); expect(r.asked()).toBe('');
  r.s.on = true; await phone.sync(false); expect(r.asked()).toBe('响晚的,响新的'); expect(list.size).toBe(3);
});
test('从旧版更新上来：已经放上去、还没到点的，补标成响', async () => {
  notes = [note(), note({ id: 'bbbbbb-1', text: '晚的', due: at(24, 20) })]; await phone.connect(); clock = at(24, 16); const r = ringer(); await phone.sync(true); expect(r.asked()).toBe('响晚的'); expect(moved).toEqual([]); expect(list.size).toBe(2);
});
test('设不了就照实说，提醒照样放；好了就不说了', async () => {
  let answer = 'none'; const r = ringer(() => answer); notes = [note()]; await phone.connect(); expect(list.size).toBe(1); expect(phone.view().weak).toBe('none'); expect(phone.fail).toBe(null);
  answer = 'ok'; notes.push(note({ id: 'bbbbbb-1', text: '别的' })); await phone.sync(false); expect(phone.view().weak).toBe(undefined);
  answer = 'fail'; await phone.trial(); expect(phone.view().weak).toBe('fail'); r.s.on = false; answer = 'ok'; await phone.sync(false); expect(phone.view().weak).toBe(undefined);
});
test('试响那条也像闹钟一样响', async () => { const r = ringer(); await phone.connect(); await phone.trial(); expect(r.asked()).toStartWith('响手机响了'); });
test('走日历的（Windows）不提这回事', async () => { notes = [note()]; phone.alarm = () => true; const d = phone.driver(); const { push } = d; let seen; d.push = (p, ...a) => { seen = p; return push(p, ...a); }; await phone.connect(); expect('alarm' in seen[0]).toBe(false); });

// ── 日历 ──
test('日历条目：时间、闹钟、特殊符号、长行折叠都对', () => {
  const ics = toICS({ uid: 'u', title: `买菜; 鸡蛋, 牛奶${'很长'.repeat(30)}`, note: '一\n二', due: Date.UTC(2026, 11, 24, 7) }, 0);
  expect(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
  const flat = ics.replace(/\r\n /g, '');
  expect(flat).toContain('DTSTART:20261224T070000Z\r\n'); expect(flat).toContain('TRIGGER:PT0S'); expect(flat).toContain('SUMMARY:买菜\\; 鸡蛋\\, 牛奶很长'); expect(flat).toContain('DESCRIPTION:一\\n二'); expect(flat).not.toContain('\uFFFD');
});
test('读得懂带前缀和不带前缀的回答', () => {
  expect(tags('<D:href>/a/</D:href><href xmlns="DAV:">/b/</href><x:href/>', 'href')).toEqual(['/a/', '/b/', '']);
  expect(tags('<response><responsedescription>x</responsedescription></response>', 'response')).toEqual(['<responsedescription>x</responsedescription>']);
});
test('Apple 账户本身的密码不收，一个请求都不发', async () => {
  for (const [p, ok] of [['abcd-efgh-ijkl-mnop', true], ['abcdefghijklmnop', true], [' abcd-efgh-ijkl-mnop ', true], ['Passw0rd!', false], ['', false]]) expect(looksRight(p)).toBe(ok);
  let sent = 0; const c = icloud({ request: async () => { sent++; }, vault: { save() {}, load() {} } });
  expect(await c.connect('a@b.c', 'Passw0rd!').catch((e) => e.code)).toBe('shape'); expect(sent).toBe(0);
});
test('跳到别人家的地址就停下，密码不跟过去', async () => {
  const went = []; const c = icloud({ vault: { save() {}, load() {} }, request: async (m, url) => { went.push(url); return { status: 302, headers: { location: 'https://icloud.com.evil.example/' }, text: '' }; } });
  expect(await c.connect('a@b.c', 'abcd-efgh-ijkl-mnop').catch((e) => e.message)).toContain('不是苹果'); expect(went).toEqual(['https://caldav.icloud.com/']);
});
test.serial('收尾', () => { Date.now = real; });
