// Windows：把到点的事写进 iCloud 日历里一个叫“撕啦”的日历（CalDAV），iPhone 自带的“日历”会响。
import crypto from 'node:crypto';
import { PhoneError } from './phone.js';

const NAME = '撕啦';
const BASES = ['https://caldav.icloud.com/', 'https://caldav.icloud.com.cn/'];
const isApple = (u) => u.protocol === 'https:' && /(^|\.)icloud\.com(\.cn)?$/.test(u.hostname);

const unescape = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(lt|gt|quot|apos|amp|#\d+|#x[\da-f]+);/gi, (m, e) => (
  { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e.toLowerCase()] ?? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1))));
/** 取出所有叫这个名字的标签里的内容，不管前缀是什么 */
export function tags(xml, name) {
  return [...xml.matchAll(new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`, 'g'))].map((m) => m[1] ?? '');
}
const href = (xml, name) => { const h = tags(tags(xml, name)[0] ?? '', 'href')[0]; return h && unescape(h).trim(); };

const utc = (t) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, '');
const text = (s) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
/** 一行最多 75 字节，长了折到下一行，不能把一个字切成两半 */
function fold(line) {
  const out = [];
  let now = '';
  let size = 0;
  for (const c of line) {
    const n = Buffer.byteLength(c);
    if (size + n > 74) { out.push(now); now = ' '; size = 1; }
    now += c;
    size += n;
  }
  return [...out, now].join('\r\n');
}
export function toICS({ uid, title, note, due }, now = Date.now()) {
  return `${[
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Sila//Sila//ZH', 'BEGIN:VEVENT',
    `UID:${uid}`, `DTSTAMP:${utc(now)}`, `DTSTART:${utc(due)}`, `DTEND:${utc(due + 15 * 60_000)}`,
    `SUMMARY:${text(title)}`, ...(note ? [`DESCRIPTION:${text(note)}`] : []), 'TRANSP:TRANSPARENT',
    'BEGIN:VALARM', `UID:${uid}-alarm`, 'ACTION:DISPLAY', `DESCRIPTION:${text(title)}`, 'TRIGGER:PT0S', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].map(fold).join('\r\n')}\r\n`;
}

/** App 专用密码：四组小写字母。别的多半是 Apple 账户本身的密码，不能收 */
export const looksRight = (pass) => /^[a-z]{4}(-?[a-z]{4}){3}$/.test(pass.trim());

/**
 * request(method, url, headers, body) → { status, headers, text }，不自己跟着跳转。
 * vault = { load(), save(x) }：账号加密存在本机。
 */
export function icloud({ request, vault, bases = BASES, allowed = isApple }) {
  async function dav(who, method, url, { depth, body, type = 'application/xml; charset=utf-8' } = {}) {
    for (let hop = 0; hop < 5; hop++) {
      if (!allowed(new URL(url))) throw new Error('要去的不是苹果的服务器，停下了'); // 密码只交给苹果
      const r = await request(method, url, {
        Authorization: `Basic ${Buffer.from(`${who.user}:${who.pass}`).toString('base64')}`, 'User-Agent': 'Sila',
        ...(depth === undefined ? {} : { Depth: String(depth) }), ...(body ? { 'Content-Type': type } : {}),
      }, body);
      if (r.status >= 300 && r.status < 400 && r.headers.location) { url = new URL(r.headers.location, url).href; continue; }
      if (r.status === 401) throw new PhoneError('auth');
      return { ...r, url };
    }
    throw new Error('苹果的服务器一直在跳转');
  }
  const good = (r, what) => { if (r.status < 200 || r.status >= 300) throw new Error(`${what}没成（${r.status}）`); return r; };
  const find = async (who, url, depth, props) => good(await dav(who, 'PROPFIND', url, {
    depth, body: `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>${props}</d:prop></d:propfind>`,
  }), '查日历');

  /** 一路问下去：你是谁 → 你的日历放哪 → 有没有“撕啦”，没有就建一个 */
  async function open(who) {
    let first;
    for (const base of bases) {
      try { first = await find(who, base, 0, '<d:current-user-principal/>'); break; } catch (e) { if (e.code !== 'auth' || base === bases.at(-1)) throw e; }
    }
    const me = href(first.text, 'current-user-principal');
    if (!me) throw new Error('苹果没有告诉日历在哪');
    const mine = await find(who, new URL(me, first.url).href, 0, '<c:calendar-home-set/>');
    const home = href(mine.text, 'calendar-home-set');
    if (!home) throw new PhoneError('nocloud');
    const all = await find(who, new URL(home, mine.url).href.replace(/\/?$/, '/'), 1, '<d:resourcetype/><d:displayname/>');
    for (const r of tags(all.text, 'response')) {
      if (tags(tags(r, 'resourcetype')[0] ?? '', 'calendar').length && unescape(tags(r, 'displayname')[0] ?? '').trim() === NAME) return new URL(unescape(tags(r, 'href')[0]).trim(), all.url).href.replace(/\/?$/, '/');
    }
    const url = `${all.url}sila-${crypto.randomUUID()}/`;
    good(await dav(who, 'MKCALENDAR', url, {
      body: `<?xml version="1.0" encoding="utf-8"?><c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:set><d:prop><d:displayname>${NAME}</d:displayname><a:calendar-color>#F5C521FF</a:calendar-color><c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>`,
    }), '建日历');
    return url;
  }
  const account = () => { const who = vault.load(); if (!who) throw new PhoneError('auth'); return who; };

  return {
    way: 'calendar',
    every: 30 * 60_000,
    async connect(user, pass) {
      const who = { user: String(user).trim(), pass: String(pass).trim() };
      if (!who.user || !looksRight(who.pass)) throw new PhoneError('shape');
      if (!who.pass.includes('-')) who.pass = who.pass.match(/.{4}/g).join('-');
      vault.save({ ...who, url: await open(who) });
      return { who: who.user };
    },
    async pull() {
      const who = account();
      const r = await dav(who, 'PROPFIND', who.url, { depth: 1, body: '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/></d:prop></d:propfind>' });
      if (r.status === 404 || r.status === 410) { vault.save({ ...who, url: await open(who) }); return null; }
      return tags(good(r, '看日历').text, 'href').map((h) => ({ ref: decodeURIComponent(unescape(h).trim().split('/').at(-1)) })).filter((x) => x.ref.endsWith('.ics'));
    },
    async push(puts, removes, wrote) {
      const who = account();
      let bad = null; // 有一条苹果不收，不能连累后面的
      for (const p of puts) { // 先放新的再拿旧的：半路断网，宁可多响一次也不漏
        const uid = `sila-${p.key.replace('@', '-')}`;
        const ref = `${uid}.ics`;
        const r = await dav(who, 'PUT', who.url + encodeURIComponent(ref), { body: toICS({ ...p, uid }), type: 'text/calendar; charset=utf-8' });
        if ([403, 404, 409, 410].includes(r.status) && !(await find(who, who.url, 0, '<d:resourcetype/>').catch((e) => { if (e.code) throw e; return null; }))) {
          vault.save({ ...who, url: await open(who) });
          throw new PhoneError('lost');
        }
        try { good(r, '写进日历'); wrote(p.key, ref); } catch (e) { bad = e; }
      }
      for (const x of removes) {
        const r = await dav(who, 'DELETE', who.url + encodeURIComponent(x.ref));
        if (![404, 410].includes(r.status)) good(r, '从日历拿掉');
        wrote(x.key, null);
      }
      if (bad) throw bad;
    },
    forget: () => vault.save(null),
  };
}
