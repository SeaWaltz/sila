// 统计：这周办完几件，像用笔画“正”字；最近四周每天一条小纸片，办完几件就有几道划掉的线。
import { WEEKS, count, report, span } from '../shared/count.js';
import { DAY } from '../shared/agenda.js';
import { dayName } from '../shared/time.js';
import { rng, tearEdge } from '../shared/tearpath.js';
import { weekly } from './ai.js';
import { h } from './h.js';

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const short = (day) => dayName(day).split('　')[0];
const full = (day) => dayName(day).replace('　', ' ');

// ── 正字，一件一笔 ──
const STROKES = [ // 按写字的先后
  [[6, 8.6], [15, 7.4], [34.5, 7.8]],
  [[20.6, 8], [21, 20], [20.4, 33.8]],
  [[21, 20.4], [26, 19.4], [32, 19.8]],
  [[10.6, 19], [11, 26], [10.4, 34]],
  [[3.4, 35], [18, 33.4], [37.4, 34.4]],
];
const MOST = 60; // 再多就不画了，数字在旁边写着
function tally(n, draw) {
  const box = h('div', { className: 'tally', 'aria-hidden': 'true' });
  const words = Math.min(MOST, Math.ceil(n / 5));
  if (words > 24) box.classList.add('many');
  let at = 0;
  for (let i = 0; i < words; i++) {
    const r = rng(i + 3); // 每个字都歪得不一样，像随手写的
    const lines = STROKES.slice(0, Math.min(5, n - i * 5)).map((p) => {
      const [a, b, c] = p.map(([x, y]) => `${(x + r() * 2.4 - 1.2).toFixed(1)} ${(y + r() * 2.4 - 1.2).toFixed(1)}`);
      const wait = draw ? ` style="animation-delay:${Math.round(at++ * Math.min(70, 900 / n))}ms"` : '';
      return `<path pathLength="1" d="M${a}Q${b} ${c}"${wait}/>`;
    });
    box.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 40 40">${lines.join('')}</svg>`);
  }
  box.classList.toggle('draw', !!draw);
  return box;
}

// ── 每天一条小纸片 ──
const TALL = 126; // 最长的一条多高
/** 一件一道线，线的长短照那件事写了多长；文件已经清掉的，不知道写了多长，就都一样 */
function slip(d, gap) {
  const lines = Array.from({ length: d.n }, (_, i) => { const n = d.list[i]; const e = h('i'); e.style.width = `${n ? Math.min(100, 38 + n.text.length * 5) : 70}%`; return e; });
  const paper = h('div', { className: 'slip' }, ...lines.reverse());
  const high = Math.round(d.n * gap + 7);
  paper.style.height = `${high}px`;
  paper.style.setProperty('--gap', `${gap}px`);
  const edge = tearEdge(d.day / DAY, 100, 24, 1.6).map(([x, y]) => `${x}% ${(1.6 + y).toFixed(1)}px`);
  paper.style.clipPath = `polygon(${edge.join(',')},100% 100%,0 100%)`;
  return paper;
}
function chart(c, paper) {
  const most = Math.max(...c.days.map((d) => d.n), 1);
  const gap = Math.min(9, (TALL - 7) / most);
  const box = h('div', { className: 'weeks', role: 'group', 'aria-label': '最近四周，每天办完几件' });
  box.dataset.paper = paper;
  box.style.setProperty('--high', `${Math.max(48, Math.round(most * gap) + 7 + 20)}px`); // 办得不多的时候，不留一大片空
  const note = h('div', { className: 'which', hidden: true });
  const tell = (e, d) => {
    note.replaceChildren(h('b', {}, d.n ? `办完 ${d.n} 件` : '没有'), h('span', {}, full(d.day)),
      ...d.list.slice(-5).map((n) => h('p', {}, n.text)), ...(d.n > Math.min(5, d.list.length) && d.list.length ? [h('p', { className: 'more' }, `另外 ${d.n - Math.min(5, d.list.length)} 件`)] : []));
    note.hidden = false;
    const x = e.offsetLeft + e.offsetWidth / 2;
    const half = note.offsetWidth / 2;
    note.style.left = `${Math.max(0, Math.min(box.offsetWidth - half * 2, x - half))}px`;
    note.style.bottom = `${box.offsetHeight - e.offsetTop - e.offsetHeight + (e.firstElementChild?.offsetHeight ?? 0) + 10}px`;
  };
  const hide = () => { note.hidden = true; };
  c.weeks.forEach((w, i) => {
    const slots = c.days.slice(i * 7, i * 7 + 7).map((d) => {
      const later = d.day > c.today;
      const e = h('div', { className: `slot${d.day === c.today ? ' today' : ''}` }, d.n > 0 && slip(d, gap), d === c.best && h('b', {}, String(d.n)));
      if (later) return e;
      e.tabIndex = d.day === c.today ? 0 : -1;
      e.dataset.day = d.day;
      e.setAttribute('role', 'img');
      e.setAttribute('aria-label', `${full(d.day)}，${d.n ? `办完 ${d.n} 件` : '没有办完的'}`);
      e.onmouseenter = e.onfocus = () => tell(e, d);
      e.onmouseleave = e.onblur = hide;
      return e;
    });
    const now = i === WEEKS - 1;
    box.append(h('div', { className: `week${now ? ' this' : ''}` }, h('div', { className: 'days' }, ...slots), h('div', { className: 'foot' }, h('span', {}, now ? '这周' : short(w.from)), h('span', {}, w.n ? `${w.n} 件` : ''))));
  });
  box.append(note);
  box.onkeydown = (e) => { // 左右键一天一天看
    const list = [...box.querySelectorAll('.slot[tabindex]')];
    const to = list[list.indexOf(document.activeElement) + ({ ArrowLeft: -1, ArrowRight: 1 }[e.key] ?? NaN)];
    if (!to) return;
    e.preventDefault();
    list.forEach((x) => { x.tabIndex = x === to ? 0 : -1; });
    to.focus();
  };
  return box;
}

/** 分了几张纸：上面一排标签，点哪张只看哪张 */
function filters(pages, only, base, pick) {
  const one = (id, name, paper) => {
    const b = h('button', { className: 'grain', role: 'tab', 'aria-selected': String(only === id), onclick: () => pick(id) }, name);
    b.dataset.paper = paper;
    return b;
  };
  return h('div', { className: 'papertabs', role: 'tablist', 'aria-label': '看哪张纸' }, one(null, '全部', base), ...pages.map((p) => one(p.id, p.text, p.paper ?? base)));
}

/**
 * data：主进程给的全部。only：只看哪张纸。draw：要不要一笔一笔画出来（刚翻到这页时）。
 * piece(node, seed, acts)：把一块内容摆在撕下来的纸片上。pick(id)：换一张纸看
 */
export function counted(data, { only, draw, pages, base, piece, pick, call, paint }) {
  const page = pages.some((p) => p.id === only) ? only : null;
  const paper = pages.find((p) => p.id === page)?.paper ?? base;
  const c = count({ notes: data.notes, tally: data.tally, pages, page });
  const top = pages.length > 1 ? [filters(pages, page, base, pick)] : [];
  if (!c.total) return [...top, h('p', { className: 'empty' }, '办完一件，这里就画一笔。')];

  const old = !c.week.n && c.last.n > 0; // 这周刚开始，先说上周的
  const show = old ? c.last : c.week;
  const from = old ? c.first - 7 * DAY : c.first;
  const to = old ? c.first - DAY : c.today;
  const text = () => report(show.list, from, to, page ? `${pages.find((p) => p.id === page).text}：` : '');
  const copy = h('button', { className: 'link', onclick: () => { call('copy', text()); copy.textContent = '拷好了'; setTimeout(() => { copy.textContent = '拷贝这几件'; }, 1600); } }, '拷贝这几件');
  const ai = show.list.length ? weekly(data, { page, week: short(from), text, scrap: piece, paper, call, paint }) : {};
  const card = piece(h('div', { className: 'sum' },
    h('h1', {}, old ? `上周办完 ${show.n} 件` : `这周办完 ${show.n} 件`),
    tally(show.n, draw && !calm.matches),
    h('p', {}, old ? '这周刚开始。' : c.before || c.last.n ? `上周到这时候 ${c.before} 件。` : '')), 11, [...(show.list.length ? [copy] : []), ...(ai.button ? [ai.button] : [])], paper);

  const facts = [
    c.best && ['最多的一天', `${full(c.best.day)}，${c.best.n} 件`],
    c.run && ['连着', `${c.run} 天都有办完的`],
    c.pace !== null && ['从写下到办完', c.pace < 3600e3 ? '一半的事不到 1 小时就办完了' : `一半的事 ${span(c.pace)}内办完`],
    c.oldest && ['放得最久的', h('span', {}, `${c.oldest.n.text.length > 24 ? `${c.oldest.n.text.slice(0, 24)}…` : c.oldest.n.text}，${c.oldest.days} 天了`, h('button', { className: 'link', onclick: () => call('reveal', c.oldest.n.id) }, '去看看'))],
    ['一共', `${c.total} 件，从 ${new Date(c.since).getUTCFullYear() === new Date(c.today).getUTCFullYear() ? '' : `${new Date(c.since).getUTCFullYear()}年`}${short(c.since)}算起`],
  ].filter(Boolean);
  return [...top, card, ...(ai.card ? [ai.card] : []), h('h2', {}, '最近四周'), chart(c, paper), h('dl', { className: 'facts' }, ...facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))];
}
