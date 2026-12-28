// 一个月的格子。日历用它，给一件事挑日子也用它。
import { dayName, dayOf } from '../shared/time.js';
import { DAY, monthDays } from '../shared/agenda.js';

const ARROW = (d) => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
const RING = '<svg class="ring" viewBox="0 0 34 24" aria-hidden="true"><path d="M23.5 3.6C15.6.9 5.6 3.2 3.9 10.6 2.4 17.4 9.6 21.6 18 21.2c8-.4 13-4.6 12.3-10.4C29.7 5.2 22.8 2.3 13.6 3.4"/></svg>'; // 今天：圆珠笔随手圈的
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

/**
 * pick(day)：点了哪天。marks(from, to) → Map（日子 → { todo, done }）。past：过去的日子能不能点。
 * 返回 { box, show(day), paint() }；on 是选中的那天，改完叫一次 paint
 */
export function month({ pick, marks = () => new Map(), past = true }) {
  const box = make('div', 'month');
  const bar = make('div', 'bar');
  const name = make('span');
  const now = make('button', 'back', '回到今天');
  const [prev, next] = [['上个月', 'M10 3.5L5.5 8l4.5 4.5', -1], ['下个月', 'M6 3.5L10.5 8 6 12.5', 1]].map(([label, d, step]) => {
    const b = make('button', 'turn');
    b.innerHTML = ARROW(d);
    b.title = label;
    b.setAttribute('aria-label', label);
    b.onclick = () => flip(step);
    return b;
  });
  const head = make('div', 'grid week');
  for (const w of '一二三四五六日') head.append(make('span', '', w));
  const grid = make('div', 'grid');
  bar.append(name, now, prev, next);
  box.append(bar, head, grid);
  let y; let m;
  const it = { box, on: null, show, paint, flip };

  const today = () => dayOf(Date.now());
  now.onclick = () => { show(today()); paint(); };
  function show(day) { const d = new Date(day); y = d.getUTCFullYear(); m = d.getUTCMonth(); }
  function flip(step) { show(Date.UTC(y, m + step, 1)); paint(); }

  let look = '';
  function paint() {
    const days = monthDays(y, m);
    const t = today();
    const has = marks(days[0], days.at(-1));
    const list = days.map((day) => { const { todo = 0, done = 0 } = has.get(day) ?? {}; return [day, Math.min(3, todo), Math.min(3, done), todo, done]; });
    const now1 = JSON.stringify([list, t, it.on, y, m]);
    if (now1 === look) return;
    look = now1;
    name.textContent = `${y}年${m + 1}月`;
    now.hidden = days.includes(t);
    const focus = grid.contains(document.activeElement) && document.activeElement.dataset.day;
    grid.replaceChildren(...list.map(([day, a, b, todo, done]) => {
      const d = new Date(day);
      const e = make('button', 'd');
      const no = make('span', '', String(d.getUTCDate()));
      const dots = make('i');
      if (a) { const x = make('b'); x.style.setProperty('--n', a); dots.append(x); }
      if (b) { const x = make('b', 'over'); x.style.setProperty('--n', Math.min(b, 4 - a)); dots.append(x); }
      e.append(no, dots);
      e.classList.toggle('out', d.getUTCMonth() !== m);
      e.classList.toggle('past', day < t);
      if (day === t) no.insertAdjacentHTML('beforeend', RING);
      e.dataset.day = day;
      if (past || day >= t) { if (day >= t) e.dataset.drop = 'day'; } else e.disabled = true;
      e.setAttribute('aria-pressed', String(day === it.on));
      e.setAttribute('aria-label', `${day === t ? '今天，' : ''}${dayName(day).replace('　', ' ')}${todo ? `，${todo} 件` : ''}${done ? `，办完 ${done} 件` : ''}`);
      e.onclick = () => pick(day); // 点了旁边那个月的，也不翻页：格子留在鼠标底下，再点一下还是它
      return e;
    }));
    if (focus) grid.querySelector(`[data-day="${focus}"]`)?.focus();
  }
  grid.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const at = Number(e.target.dataset?.day);
    if (!step || !at || e.altKey) return;
    e.preventDefault();
    const day = at + step * DAY;
    if (!grid.querySelector(`[data-day="${day}"]:not(.out)`)) { show(day); paint(); }
    grid.querySelector(`[data-day="${day}"]`)?.focus();
  });
  show(today());
  return it;
}
