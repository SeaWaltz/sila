// 手机上也提醒：算出手机上该有哪几条，和已经放上去的比一比，差什么补什么、多什么拿掉。
// 怎么放上去由 driver 管：Mac 走“提醒事项”（reminders.js），Windows 走 iCloud 日历（icloud.js）。
//
// driver = {
//   way: 'reminders' | 'calendar',
//   every: 隔多久看一眼手机那边（毫秒）,
//   zone()                                响铃时间按哪个时区存的。存的就是准确时刻、不分时区的，不写这个
//   connect(...args) → { who }            第一次接通，失败就抛 PhoneError
//   pull() → [{ ref, title, due, done }]  手机上现在有的；整个列表都没了返回 null
//   alarms                                能不能让手机像闹钟一样响。能的话，puts 里的 alarm 是 true 响、false 不响、没写就不动它
//   push(puts, removes, wrote)            每办成一条就叫一次 wrote(key, ref, at)，拿掉的 ref 是 null。
//                                         返回响法设成了没有：'ok'、'none'（这台电脑设不了）、'fail'，没设就不返回
//   forget()                              关掉之后忘掉账号
// }
import { nextOccurrence } from '../shared/time.js';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const AHEAD = 14 * DAY; // 重复的事先往后排两周，电脑一直关着手机也会响
const RETRY = [MIN, 5 * MIN, 15 * MIN];
/** 这几种不会自己好，得人来处理 */
export const NEEDS_HAND = ['auth', 'access', 'ask', 'nocloud'];

export class PhoneError extends Error {
  constructor(code, message = code) { super(message); this.code = code; }
}

/** 手机上该有哪几条：「便签@时间」→ 内容 */
export function wanted(notes, now) {
  const out = new Map();
  for (const n of notes) {
    if (!['desk', 'waiting'].includes(n.status) || !n.due) continue;
    const [title, ...rest] = n.text.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!title) continue;
    const dues = [n.due];
    if (n.repeat) {
      const every = n.repeat.kind === 'every' && !n.repeat.span; // “每 2 小时”从上一次往后数，别的看日历
      const many = every ? 3 : Math.min(14, 7 * (1 + (n.repeat.more?.length ?? 0))); // 一天两次的排十四次，照样管一周
      for (let t = every ? n.due : Math.max(n.due, now); dues.length < many;) {
        t = nextOccurrence(n.repeat, t);
        if (!t || t > now + AHEAD) break;
        dues.push(t);
      }
    }
    const note = [...rest, ...(n.steps ?? []).map((s) => `${s.done ? '☑' : '□'} ${s.text}`)].join('\n').slice(0, 2000);
    for (const due of dues) out.set(`${n.id}@${due}`, { title: title.slice(0, 200), note, due });
  }
  return out;
}
const split = (key) => { const i = key.lastIndexOf('@'); return [key.slice(0, i), Number(key.slice(i + 1))]; };

export class Phone {
  /** local.phone 只留在本机：{ on, who, zone, alarm, weak, sent: { key: { ref, sig, at, gone } }, trial } */
  constructor({ local, save, notes, driver, alarm = () => false, onDone, onMove, onChange }) {
    Object.assign(this, { local, save, notes, driver, alarm, onDone, onMove, onChange });
    this.fail = null;
    this.at = null;
    this.fails = 0;
    this.nextLook = 0;
    this.looked = 0;
    this.running = null;
  }

  get on() { return !!this.local.phone?.on; }
  get broken() { return this.on && !!this.fail && NEEDS_HAND.includes(this.fail); }
  view() {
    const { who, trial, weak } = this.local.phone ?? {};
    return { way: this.driver().way, on: this.on, who, weak, trial: trial > Date.now() - 10 * MIN ? trial : null, tried: trial <= Date.now(), at: this.at, fail: this.fail };
  }

  /** 打开，或者断了以后重新接 */
  async connect(...args) {
    try {
      const { who } = await this.driver().connect(...args);
      this.local.phone = { sent: {}, ...this.local.phone, on: true, who };
      this.save();
    } catch (e) {
      if (this.on) this.fail = e.code ?? 'offline';
      this.onChange();
      return { error: e.code ?? 'offline' };
    }
    await this.sync(true);
    return this.fail ? { error: this.fail } : {};
  }

  /** 关掉：手机上排好的都拿掉，不然到点还会响 */
  async off() {
    await this.running;
    const old = Object.entries(this.local.phone?.sent ?? {}).filter(([, s]) => !s.gone);
    let left = old.length;
    try { if (left) await this.driver().push([], old.map(([key, s]) => ({ key, ref: s.ref })), () => { left--; }); } catch { /* 拿不掉就如实说剩几条 */ }
    clearTimeout(this.timer);
    delete this.local.phone;
    this.driver().forget?.();
    this.fail = this.at = null;
    this.save();
    this.onChange();
    return { left };
  }

  /** 两分钟后让手机响一下 */
  async trial() {
    this.local.phone.trial = Date.now() + 2 * MIN;
    await this.sync(true);
    return this.fail ? { error: this.fail } : {};
  }

  /** 纸上有变动 */
  poke() {
    if (!this.on) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync(false), 800);
  }
  /** 每隔几秒叫一次。urgent：有事正在响，看得勤一点 */
  beat(now, urgent) {
    if (!this.on || this.running) return;
    const soon = urgent && !this.fail && this.driver().way === 'reminders' ? this.looked + MIN / 2 : Infinity;
    if (now >= Math.min(this.nextLook, soon)) this.sync(true);
  }

  async sync(look) {
    if (!this.on) return;
    if (this.running) { this.again = true; this.lookAgain ||= look; return this.running; }
    this.running = this.run(look);
    await this.running;
  }
  async run(look) {
    const was = this.fail;
    const { weak } = this.local.phone;
    const asked = look;
    const before = JSON.stringify(this.local.phone);
    try {
      do {
        this.again = false;
        if (look || this.fail) await this.look();
        look = this.lookAgain;
        this.lookAgain = false;
        await this.push();
      } while (this.again && this.on);
      this.fail = null;
      this.fails = 0;
      this.at = Date.now();
      this.nextLook = this.at + this.driver().every;
    } catch (e) {
      this.fail = e.code ?? 'offline';
      this.nextLook = Date.now() + RETRY[Math.min(this.fails++, RETRY.length - 1)];
      if (!e.code) console.error('手机提醒没同步上', e.message);
    }
    this.looked = Date.now();
    this.running = null;
    if (JSON.stringify(this.local.phone) !== before) this.save();
    if (was !== this.fail || weak !== this.local.phone?.weak || asked) this.onChange();
  }

  /** 手机上那些响铃时间，还是不是按现在的时区存的。不是的话，读回来的时间不作数，得全部重放 */
  get sameZone() { return (this.local.phone.zone ?? null) === (this.driver().zone?.() ?? null); }

  /** 看看手机那边：打了勾的、改了时间的、删掉的 */
  async look() {
    const { sent } = this.local.phone;
    if (!Object.keys(sent).length) return;
    const { sameZone } = this;
    const there = await this.driver().pull();
    if (!there) { this.local.phone.sent = {}; return; } // 整个列表被删了：重新放一遍
    const byRef = new Map(there.map((x) => [x.ref, x]));
    for (const [key, s] of Object.entries(sent).sort((a, b) => split(a[0])[1] - split(b[0])[1])) {
      if (s.gone) continue;
      const [id, due] = split(key);
      const x = byRef.get(s.ref) ?? there.find((t) => t.title === s.sig.split('\n')[0] && Math.abs(t.due - s.at) < MIN);
      if (!x) { // 在手机上删掉的，不再放回去；纸上那件不动
        if (sameZone) s.gone = true; else delete sent[key]; // 也可能只是对不上时间：宁可多放一条，不能漏
        continue;
      }
      s.ref = x.ref;
      if (x.done) { s.gone = true; this.onDone(id, due); } else if (sameZone && x.due && Math.abs(x.due - s.at) >= MIN && x.due > Date.now()) {
        if (this.onMove(id, due, x.due)) { delete sent[key]; sent[`${id}@${x.due}`] = { ...s, at: x.due }; } else s.at = x.due;
      }
    }
  }

  async push() {
    const now = Date.now();
    const p = this.local.phone;
    const { sameZone } = this;
    const zone = this.driver().zone?.();
    const alarm = !!this.driver().alarms && this.alarm();
    const restyle = !!p.alarm !== alarm; // 响法换了：还没到点的都跟着换
    const want = wanted(this.notes(), now);
    if (p.trial) {
      if (now < p.trial + 10 * MIN) want.set(`trial@${p.trial}`, { title: '手机响了，就说明连上了', note: '这一条过一会儿会自己消失。', due: p.trial });
      else delete p.trial;
    }
    const puts = [];
    const removes = [];
    for (const [key, w] of want) {
      const s = p.sent[key];
      if (s ? !s.gone && (!sameZone || s.sig !== `${w.title}\n${w.note}` || (restyle && w.due > now)) : w.due > now - MIN) {
        puts.push({ key, ref: s?.ref ?? null, ...w });
        // 过了点的不碰，免得一设就响起来；放上去以后在手机上单独改过的，也不去改回来
        if (w.due > now && (s ? restyle : alarm)) puts.at(-1).alarm = alarm;
      }
    }
    for (const [key, s] of Object.entries(p.sent)) {
      if (want.has(key)) continue;
      if (s.gone) delete p.sent[key];
      else removes.push({ key, ref: s.ref });
    }
    const settle = () => { if (!sameZone) p.zone = zone; if (restyle) { p.alarm = alarm; if (!alarm) delete p.weak; } };
    if (!puts.length && !removes.length) { settle(); return; }
    try {
      const rang = await this.driver().push(puts, removes, (key, ref, at) => {
        if (ref === null) { delete p.sent[key]; return; }
        const w = want.get(key);
        p.sent[key] = { ref, sig: `${w.title}\n${w.note}`, at: at ?? w.due };
      });
      settle();
      if (rang === 'ok') delete p.weak; else if (rang && alarm) p.weak = rang;
    } catch (e) {
      if (e.code !== 'lost' || this.relaying) throw e;
      p.sent = {}; // 日历被删了：建一个新的，全部重新放
      this.relaying = true;
      try { await this.push(); } finally { this.relaying = false; }
    }
  }
}
