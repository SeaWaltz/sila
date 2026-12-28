// 和字打交道的小事：挑出网址、把粘进来的一串拆成一件一件、把整张纸写成一段字。

const LINK = /(?:https?:\/\/|www\.)[!-~]+/gi;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/** 网址到哪儿为止：后面跟着的标点、括号、引号不算 */
function trim(s) {
  let t = s.replace(/["'<>`].*$/, '');
  const many = (re) => t.match(re)?.length ?? 0;
  while (/[.,;:!?]$/.test(t) || (/[)\]}]$/.test(t) && many(/[)\]}]/g) > many(/[([{]/g))) t = t.slice(0, -1); // 括号成对的才是网址自己的
  return t;
}

/** 「看 https://a.cn 这篇」→ [{ text: '看 ' }, { text: 'https://a.cn', href }, { text: ' 这篇' }] */
export function pieces(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(LINK)) {
    const url = trim(m[0]);
    if (!/^(?:https?:\/\/|www\.)[^/]*\w/i.test(url)) continue;
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: url, href: /^www/i.test(url) ? `https://${url}` : url });
    at = m.index + url.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
/** 网址写短些，免得占好几行 */
export function brief(url) {
  const s = url.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');
  return s.length > 20 ? `${s.slice(0, 19)}…` : s;
}
/** 网址、邮箱换成等长的空白字符：里面的数字不是时间 */
export const withoutLinks = (text) => text.replace(LINK, (s) => '\0'.repeat(trim(s).length) + s.slice(trim(s).length)).replace(EMAIL, (s) => '\0'.repeat(s.length));

/** 时间词在头尾就不重复写（右边已经写了几点），夹在中间就原样留着 */
export function withoutTime(text, phrase) {
  const t = text.trim();
  const i = phrase ? t.indexOf(phrase) : -1;
  if (i < 0 || (i > 0 && i + phrase.length < t.length)) return t;
  const rest = i ? t.slice(0, i) : t.slice(phrase.length).replace(/^\s*(?:[之以][前后]|左右|[前后](?![面门边端台进往天续勤备方援悔院排期任提言辈座果妈盖视妻夫男女]))/, ''); // 「周五前交表」的“前”也是时间，“前台”不是
  return rest.replace(/^[\s,，、的]+|[\s,，、]+$/g, '') || t;
}

const MOST = 50; // 再多就不像清单了，当一段字留着
const BULLET = /^(?:[-*+–—]\s+|[•·●○◦▪▫■◆◇‣]\s*)/;
const BOX = /^(?:\[(?<x>[ xX✓√]?)\]|(?<off>[□☐▢⬜◻])\uFE0F?|(?<on>[☑✅✔✓√])\uFE0F?)\s*/;
const NUMBER = /^(?:\d{1,3}[.、)）．](?!\d)|[(（]\d{1,3}[)）]|[①-⑳]|[一二三四五六七八九十]{1,3}、)\s*/;
const wide = (s) => [...s.replace(/\u3000/g, '  ')].reduce((n, c) => (c === '\t' ? n + 4 : n + 1), 0); // 前面空了多宽
/**
 * 粘进来的好几行 → 一行一件，去掉项目符号、编号和勾选框，打过勾的记作办完了。缩进去的，是上面那件的一步。
 * 只有一行、或者太长，返回 null
 */
export function split(text) {
  const lines = text.split(/\r\n?|\n/).map((s) => ({ in: wide(/^\s*/.exec(s)[0]), s: s.replace(/[\s\u00a0]+/g, ' ').trim() })).filter((x) => /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(x.s));
  if (lines.length < 2 || lines.length > MOST) return null;
  const edge = lines[0].in;
  for (const x of lines) x.sub = x.in >= edge + 2 && x !== lines[0];
  const plain = (s) => s.replace(BULLET, '').replace(BOX, '');
  const marked = lines.filter((x) => NUMBER.test(plain(x.s)));
  const numbered = [false, true].map((sub) => { const n = marked.filter((x) => x.sub === sub).length; return n > 1 || (n === 1 && marked.length > 1 && lines.filter((x) => x.sub === sub).length === 1); }); // 只有一行带的，多半是内容里的
  const out = [];
  for (const { s, sub } of lines) {
    const body = s.replace(BULLET, '');
    const box = BOX.exec(body)?.groups;
    const rest = (numbered[+sub] ? plain(s).replace(NUMBER, '') : plain(s)).trim();
    if (!rest) continue;
    const one = { text: rest, done: !!(box?.on || /[xX✓√]/.test(box?.x ?? '')) };
    if (sub && out.length) (out.at(-1).steps ??= []).push(one); else out.push(one);
  }
  return out.length > 1 || out[0]?.steps ? out : null;
}
