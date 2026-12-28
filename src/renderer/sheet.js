import { parseTime, formatDue, formatRepeat, clocks, dayDiff, dayName, dayOf, onDay, minuteOf, hhmm, setZone, today, dayAt, dayKey, hourOf } from '../shared/time.js';
import { tearEdge } from '../shared/tearpath.js';
import { split, withoutTime } from '../shared/text.js';
import { FIRST, homeOf } from '../shared/pages.js';
import { agenda } from '../shared/agenda.js';
import { month } from './month.js';
import { oops } from './oops.js';
import { linked } from './links.js';
import { chime, pen } from './sound.js';

const { sila } = window;
const $ = (s) => document.querySelector(s);
const [lift, sheet, top, rows, write, heard, undo, done, items, rest] = ['#lift', '#sheet', '#top', '#rows', '#write', '#heard', '#undo', '#done', '#items', '#rest'].map($);
const newRow = $('#new');
const [under, pull, scraps, tab] = ['#under', '#pull', '#scraps', '#tab'].map($);
const [flags, date, cal, ghost] = ['#flags', '#date', '#cal', '#ghost'].map($);
const M = 20;
const MAC = sila.platform === 'darwin';
/** 按的是左键。Mac 上按着 Control 点等于右键：菜单会把松手那一下吃掉，不能当成按住了 */
const leftDown = (e) => e.button === 0 && !(MAC && e.ctrlKey);
const W = 264;
const HEAD = 30; // 最上面那条多高
const LIP = 14; // 毛边占多高
const SHOW = 3; // 办完的平时露出最近几件
const SCRAP = 6; // 撕掉的每片露出几件
const boot = await sila.call('boot');
setZone(boot.zone);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const CLOCK = '<svg viewBox="0 0 20 24"><circle cx="10" cy="12" r="6.6"/><path d="M10 8.4v3.8l2.5 1.6"/></svg>';
const BOX = '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="16" height="16" rx="2.5"/><path d="M7 12.2l4.3 5.2L21.5 3.6"/></svg>';
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

let notes; // 没办的和办完了还没撕的，每张纸上的都在里面：id → 便签
let waiting; // 重复的事，等着下一次
let torn;
let pages; // 只有一张的时候是空的
let tip;
let aid; // 连着 AI：{ name, busy: 正在想哪件 }。没连就是 null
let { page, peek, sound } = boot;
let base = boot.paper; // 只有一张时的纸色
let hinge = 0; // 撕口离纸顶多远
let tearing = false; // 正在扯下半截
let pulled = false; // 底下的抽出来了
let sorting = null; // 正拖着换位置的那一行
let editing = null;
let all = false; // 办完的全部展开
const settling = new Map(); // 刚打了勾、还没挪下去的：id → 打勾前的样子
let day = null; // 日历里点着哪天，上半截就只摆那天的事
let painted = false; // 画过一遍了，之后挪了位置的要滑过去

function take(s) {
  notes = new Map(s.notes.map((n) => [n.id, n]));
  ({ waiting, torn, pages, tip, aid } = s);
  const was = page;
  page = homeOf({ page }, pages);
  if (page !== was) painted = false; // 摆着的那张没了
  dress();
}
const home = (n) => homeOf(n, pages);
const here = (n) => home(n) === page;
const nameOf = (id) => pages.find((p) => p.id === id)?.text ?? '';

// ── 纸 ──
function dress() { document.documentElement.dataset.paper = pages.find((p) => p.id === page)?.paper ?? base; }
take(boot);
/** 字的大小：整张纸一起放大缩小。getBoundingClientRect 和鼠标给的是屏幕上的尺寸，offset…、transform 用的是纸上的尺寸，差 Z 倍 */
let Z = 1;
function scale(z, tall) { Z = z; lift.style.zoom = z; document.documentElement.style.setProperty('--tall', `${tall / z}px`); }
scale(boot.zoom, boot.tall);
const cut = tearEdge(83, W, 3, 2.4).map(([, y]) => 5 - y); // 下半截的毛边，离底多高
{ // 最下面是从一卷纸上扯下来的毛边
  const pts = (seed, y0, to = W) => tearEdge(seed, W, 3, 2.4).filter(([x]) => x <= to).map(([x, y]) => `${x}px ${y0(y)}`).reverse().join(',');
  document.documentElement.style.setProperty('--deckle', `polygon(0 0, 100% 0, ${pts(41, (y) => `${(10 + y).toFixed(1)}px`)})`);
  document.documentElement.style.setProperty('--torn', `polygon(0 0, 100% 0, ${pts(83, (y) => `calc(100% - ${(5 - y).toFixed(1)}px)`)})`);
  document.documentElement.style.setProperty('--folded', `polygon(0 0, 100% 0, 100% calc(100% - 20px), ${W - 15}px calc(100% - 5px), ${pts(83, (y) => `calc(100% - ${(5 - y).toFixed(1)}px)`, W - 16)})`);
  const bit = (seed, y0) => tearEdge(seed, W - 10, 3, 1.8).map(([x, y]) => `${x}px ${y0((2 + y).toFixed(1))}`);
  document.documentElement.style.setProperty('--bit', `polygon(${[...bit(29, (y) => `${y}px`), ...bit(57, (y) => `calc(100% - ${y}px)`).reverse()].join(',')})`);
}

// ── 显示 ──
const shown = (n) => withoutTime(n.text, n.due && n.timePhrase);
const often = (r) => formatRepeat(r).replace(' 点', '\u00a0点').replace('–', '\u2060–\u2060'); // 折行的时候别把「9–18 点」拆开
function whenText(n, now = Date.now()) {
  if (n.again) return clocks(n.repeat?.span ? { hour: Math.floor(n.repeat.span[0] / 60), min: n.repeat.span[0] % 60 } : n.repeat);
  if (day !== null && !n.ringing) return hhmm(n.status === 'done' ? n.doneAt : n.due); // 日子就在上面写着
  if (n.status === 'done') return dayDiff(now, n.doneAt) === 0 ? hhmm(n.doneAt) : formatDue(n.doneAt, now).split(' ')[0];
  if (n.ringing) return '到点了';
  if (n.repeat && n.due) return often(n.repeat);
  if (n.due) return dayDiff(n.due, now) === 0 ? hhmm(n.due) : formatDue(n.due, now);
  const age = dayDiff(now, n.createdAt);
  return age > 0 ? `${age} 天了` : '';
}
/** 到点的在最上面，其余照自己排的先后，新写的在最后 */
function undone() {
  const list = [...notes.values()].filter((n) => n.status === 'desk' && !settling.has(n.id) && here(n));
  return [...list, ...settling.values()].sort((a, b) => !!b.ringing - !!a.ringing || (a.order ?? 1e9) - (b.order ?? 1e9) || a.createdAt - b.createdAt);
}
const settled = (n) => !settling.has(n.id) && !settling.has(n.from?.id);
const finished = () => [...notes.values()].filter((n) => n.status === 'done' && settled(n) && here(n)).sort((a, b) => b.doneAt - a.doneAt);
/** 日历要看的：每张纸上的，加上撕掉的和等着下一次的。刚打的勾还在原地，先当没打 */
const everything = () => [...[...notes.values(), ...waiting].filter(settled), ...settling.values(), ...torn];
/** 点着的那天有什么：重复的以后那几次只是看看，撕掉的也不能再点 */
const onThatDay = () => (agenda(everything(), day, day).get(day) ?? []).map(({ n, how }) => (how === 'again' ? { ...n, again: true } : n.status === 'torn' ? { ...n, status: 'done', doneAt: n.doneAt ?? n.tornAt, past: true } : n));

function build() {
  const row = el('div', 'row');
  const box = el('button', 'box');
  box.innerHTML = BOX;
  box.setAttribute('role', 'checkbox');
  box.onclick = () => { if (Date.now() - (row.auto ?? 0) > 700) tick(row); }; // 最后一步勾完，刚替他勾上，他自己也正好来点
  const when = el('button', 'when');
  when.onclick = () => toggleTime(row);
  row.append(box, el('div', 'txt'), when);
  return row;
}
function fill(row, n) {
  if (settling.has(n.id)) return;
  const isDone = n.status === 'done';
  const w = whenText(n);
  const late = n.ringing || (!isDone && !n.due && dayDiff(Date.now(), n.createdAt) >= 3);
  const ask = !isDone && tip?.kind === 'evening' && tip.ids.includes(n.id);
  const from = day !== null && pages.length > 1 ? nameOf(home(n)) : ''; // 看一天的事时，几张纸上的都在，写明是哪张
  const think = aid?.busy?.id === n.id && !isDone ? aid.busy.kind : '';
  const look = JSON.stringify([n.id, shown(n), w, late, isDone, n.ringing, !!n.due, editing === row, ask, n.again, n.past, from, n.steps, n.fold, think]);
  if (row.look === look) return; // 没变就不碰，免得动画从头来
  row.look = look;
  row.dataset.id = n.id;
  row.classList.toggle('ticked', isDone);
  row.classList.toggle('again', !!n.again);
  row.classList.toggle('past', !!n.past);
  const box = row.querySelector('.box');
  box.disabled = !!(n.again || n.past);
  box.setAttribute('aria-checked', String(isDone));
  box.setAttribute('aria-label', n.again ? `到时候再来：${n.text}` : `办完了：${n.text}`);
  box.title = n.again ? '重复的事，到时候自己回来' : n.past ? '已经撕掉了' : isDone ? '还没办完' : '办完了';
  if (editing !== row) { const ink = el('span', 'ink'); ink.append(...linked(shown(n))); row.querySelector('.txt').replaceChildren(ink); drawSteps(row, n); }
  drawThink(row, think);
  row.querySelector('.from')?.remove();
  if (from) row.querySelector('.when').before(el('span', 'from', from));
  const when = row.querySelector('.when');
  when.className = `when${w ? '' : ' none'}${late ? ' late' : ''}`;
  if (w) when.textContent = w; else when.innerHTML = CLOCK;
  when.disabled = isDone || !!n.again;
  when.title = isDone ? '办完的时间' : n.due ? '改提醒时间' : '加提醒';
  when.setAttribute('aria-label', isDone ? `${w}办完` : w ? `${w}，改提醒时间` : '加提醒');
  row.querySelector('.ask')?.remove();
  if (ask) { // 傍晚清一次：右边换成两个选择
    const box = el('div', 'ask');
    for (const [label, fn] of [['明天', () => sila.call('tomorrow', [n.id])], ['不要了', () => sila.call('drop', n.id)]]) { const b = el('button', '', label); b.setAttribute('aria-label', `${label}：${n.text}`); b.onclick = fn; box.append(b); }
    when.after(box);
  }
  if (isDone) closeChips(row);
  if (n.ringing && editing !== row && !row.querySelector('.chips.now')) ringChips(row, n.id);
  if (!n.ringing && row.classList.contains('now')) closeChips(row);
  row.classList.toggle('now', !!n.ringing);
}
/** 照 want 的先后摆好，在位子上的不碰。正改着字的那行不挪，挪别的绕开它：一挪，光标就跑了 */
function lay(box, want) {
  let at = box.firstElementChild;
  let pin = want.includes(editing) && editing.parentElement === box ? editing : null;
  for (const e of want) {
    if (e === pin) { at = e.nextElementSibling; pin = null; } else if (e === at) at = at.nextElementSibling;
    else if (e.isConnected) box.moveBefore(e, at); // 挪动时不丢焦点
    else box.insertBefore(e, at);
  }
}
function arrange(box, list, have, used) {
  lay(box, list.map((n) => {
    let row = have.get(n.id);
    if (!row && n.from) row = have.get(n.from.id); // 重复的事打了勾，留在纸上的是另一份，接着用同一行
    if (used.has(row)) row = null;
    row ??= build();
    used.add(row);
    fill(row, n);
    return row;
  }));
}
const rowOf = (id) => rows.querySelector(`:scope > [data-id="${id}"]`);

// ── 小步骤：挂在一件事下面，几步都勾了，这件就算办完 ──
const newStep = () => crypto.randomUUID().slice(0, 8);
function stepLine(s) {
  const e = el('div', 'step');
  e.dataset.step = s.id;
  const box = el('button', 'box');
  box.innerHTML = BOX;
  box.setAttribute('role', 'checkbox');
  box.onclick = () => tickStep(e);
  e.append(box, el('div', 'txt'));
  return e;
}
/** 那几步，和右边的“几分之几” */
function drawSteps(row, n) {
  const list = n.status === 'done' ? [] : n.steps ?? [];
  let part = row.querySelector('.part');
  let box = row.querySelector('.steps');
  const away = () => { if (box?.contains(document.activeElement)) row.querySelector('.box').focus({ preventScroll: true }); box?.remove(); };
  if (!list.length) { part?.remove(); away(); return; }
  if (!part) {
    part = el('button', 'part');
    part.onclick = () => fold(row);
    row.querySelector('.when').before(part);
  }
  part.textContent = `${list.filter((s) => s.done).length}/${list.length}`;
  part.title = n.fold ? '看看是哪几步' : '收起这几步';
  part.setAttribute('aria-expanded', String(!n.fold));
  part.setAttribute('aria-label', `${list.length} 步，办完 ${list.filter((s) => s.done).length} 步，${part.title}`);
  if (n.fold || n.again) { away(); return; }
  if (!box) {
    box = el('div', 'steps');
    const chips = row.querySelector('.chips');
    if (chips) chips.before(box); else row.append(box);
  }
  const have = new Map([...box.children].map((e) => [e.dataset.step, e]));
  const want = list.map((s) => {
    const e = have.get(s.id) ?? stepLine(s);
    const look = JSON.stringify([s.text, s.done]);
    if (e.look !== look) {
      e.look = look;
      e.classList.toggle('ticked', s.done);
      const b = e.querySelector('.box');
      b.setAttribute('aria-checked', String(s.done));
      b.setAttribute('aria-label', `这一步办完了：${s.text}`);
      const ink = el('span', 'ink');
      ink.append(...linked(s.text));
      e.querySelector('.txt').replaceChildren(ink);
      e.querySelector('.aid')?.remove();
    }
    return e;
  });
  for (const e of have.values()) if (!want.includes(e)) e.remove();
  lay(box, want);
}
// ── AI 帮忙：只有连上了才有，只在点的时候问 ──
const SCRIBBLE = '<svg viewBox="0 0 46 12" aria-hidden="true"><path pathLength="1" d="M2 8C5 1 8 1 8 6s3 5 5-1 5-4 4 1 3 5 5-1 5-4 4 1 3 5 5-1 5-4 4 1 3 4 7-2"/></svg>'; // 有人正在写
function drawThink(row, kind) {
  let e = row.querySelector('.think');
  if (!kind) { e?.remove(); return; }
  if (e) return;
  e = el('div', 'think');
  e.setAttribute('role', 'status');
  e.append(el('span', '', kind === 'split' ? '正在理成几件' : '正在拆成几步'));
  e.insertAdjacentHTML('beforeend', SCRIBBLE);
  const stop = el('button', '', '算了');
  stop.onclick = () => sila.call('aiStop');
  e.append(stop);
  row.append(e);
}
async function help(what, id) {
  const { error, back } = await sila.call(what, id).catch(() => ({ error: 'bad' })) ?? {};
  if (back) offer('变回原来那段', () => sila.call('takeBack', back));
  if (!error || error === 'stopped') return;
  const [text, fix] = oops(error, aid?.name);
  saying = [text, ...(fix ? [['去设置', () => sila.call('openList', 'settings', 'ai')]] : []), ['知道了', () => {}]];
  spread(true);
  paint();
}
/** 像是一口气写了好几件：够长，中间断开过两回以上 */
const wordy = (t) => t.length >= 16 && (t.match(/[，,。；;、！!？?\n]|还有|然后|另外|顺便|以及|再去|别忘/g)?.length ?? 0) >= 2;

function saveSteps(id, steps, back) {
  const n = noteOf(id);
  if (n) n.steps = steps;
  sila.call('steps', id, steps, !!back);
}
function fold(row) {
  const n = notes.get(row.dataset.id);
  if (!n) return;
  n.fold = !n.fold;
  sila.call('fold', n.id, n.fold);
  paint();
}
function tickStep(e) {
  const row = e.closest('.row');
  const { id } = row.dataset;
  const n = notes.get(id);
  if (!n || row.classList.contains('ticked')) return;
  const on = !e.classList.contains('ticked');
  if (on && sound) pen();
  saveSteps(id, n.steps.map((s) => (s.id === e.dataset.step ? { ...s, done: on } : s)), true);
  paint();
  const all = () => { const now = notes.get(id); return now?.status === 'desk' && now.steps?.length && now.steps.every((s) => s.done); };
  if (on && all()) setTimeout(() => { // 最后一步也勾了：让人看清，再替他勾上这件
    if (!all() || editing?.dataset.id === id) return; // 又接着写一步了，就先不勾
    const at = rowOf(id);
    if (at) { at.auto = Date.now(); tick(at); } else sila.call('tick', id, true); // 已经翻到别的纸上去了
  }, 420);
}
/** 接着写一步，排在 after 后面，不写就排最后 */
function addStep(row, after) {
  ending?.('blur');
  const n = notes.get(row.dataset.id);
  if (!n || n.status !== 'desk' || !row.isConnected) return;
  if (n.fold) { n.fold = false; sila.call('fold', n.id, false); }
  closeChips(row);
  drawSteps(row, n);
  const box = row.querySelector('.steps') ?? row.appendChild(el('div', 'steps'));
  const e = stepLine({ id: newStep() });
  if (aid && !aid.busy && !n.steps?.length) { // 头一步还没想好：让 AI 来拆
    const ask = el('button', 'aid', 'AI 来拆');
    ask.onmousedown = (ev) => ev.preventDefault();
    ask.onclick = () => { document.activeElement.blur(); help('aiSteps', n.id); };
    e.append(ask);
  }
  const prev = after && box.querySelector(`[data-step="${after}"]`);
  if (prev) prev.after(e); else box.append(e);
  writeStep(row, e);
}
function writeStep(row, e) {
  const { id } = row.dataset;
  const sid = e.dataset.step;
  const old = notes.get(id)?.steps?.find((s) => s.id === sid);
  hush(id);
  editing = row;
  row.look = e.look = null;
  const txt = e.querySelector('.txt');
  const over = (text, how, more = []) => {
    if (!noteOf(id)) { // 写的时候，这件事没了
      editing = null;
      if (how !== 'esc' && text && text !== old?.text) for (const x of [{ text }, ...more]) keepWords(x.text);
      paint();
      return;
    }
    const steps = [...(noteOf(id).steps ?? [])];
    const i = steps.findIndex((s) => s.id === sid);
    const at = i >= 0 ? i : 1 + steps.findIndex((s) => s.id === e.previousElementSibling?.dataset.step) || steps.length;
    const prev = steps[at - 1]?.id;
    editing = null;
    row.look = null;
    const extra = more.map((x) => ({ id: newStep(), text: x.text, done: x.done }));
    if (how !== 'esc' && (text || old) && (text !== old?.text || extra.length)) {
      steps.splice(at, i >= 0 ? 1 : 0, ...(text ? [{ ...old, id: sid, text, done: old?.done ?? false }] : []), ...extra);
      saveSteps(id, steps, !text);
    }
    paint();
    if (how === 'enter') { if (text) addStep(row, extra.at(-1)?.id ?? sid); else write.focus(); }
    if (how === 'back') { const up = prev && row.querySelector(`[data-step="${prev}"]`); if (up) writeStep(row, up); else edit(row); }
    spread(false);
  };
  const end = typeIn(txt, old?.text ?? '', over, true);
  txt.onpaste = (ev) => { // 粘进来好几行：一行一步
    const list = split(ev.clipboardData.getData('text/plain'))?.flatMap((x) => [x, ...(x.steps ?? [])]);
    if (!list) return;
    ev.preventDefault();
    document.execCommand('insertText', false, list[0].text);
    end('enter', list.slice(1));
  };
  fit();
  e.scrollIntoView({ block: 'nearest' });
}

/** 一起撕的归成一片，新撕的在前；没办就不要了的，一件算一片 */
function pieces() {
  const all = new Map();
  for (const n of torn.filter(here).sort((a, b) => b.tornAt - a.tornAt || (b.doneAt ?? 0) - (a.doneAt ?? 0))) {
    const k = (!n.dropped && n.batch) || n.id;
    all.set(k, [...(all.get(k) ?? []), n]);
  }
  return [...all];
}
function scrap([batch, list]) {
  const [first] = list;
  const box = el('div', 'scrap grain');
  const head = el('div', 'head');
  const back = el('button', '', first.dropped ? '拿回来' : '整片粘回来');
  back.onclick = () => (first.batch && !first.dropped ? sila.call('restoreBatch', batch) : sila.call('back', first.id));
  head.append(el('span', '', `${formatDue(first.tornAt)} ${first.dropped === 'split' ? '理成几件的原话' : first.dropped ? '不要的' : '撕的'}`), back);
  box.append(head);
  for (const n of list.slice(0, SCRAP)) {
    let row;
    if (n.dropped) { row = el('div', 'row plain'); const txt = el('div', 'txt'); txt.append(...linked(n.text)); row.append(txt); } else {
      row = build();
      fill(row, { ...n, status: 'done', doneAt: n.doneAt ?? n.tornAt });
      row.querySelector('.when').remove();
    }
    row.dataset.id = n.id;
    box.append(row);
  }
  if (list.length > SCRAP) { const more = el('button', 'over', `另外 ${list.length - SCRAP} 件`); more.onclick = () => sila.call('openList', 'torn'); box.append(more); }
  return box;
}
let scrapLook = '';
function paintUnder() {
  const mine = torn.filter(here);
  if (!mine.length) pulled = false;
  under.hidden = !mine.length || day !== null;
  $('#kept').textContent = pulled ? '塞回去' : `撕掉的 ${mine.length} 件`;
  tab.setAttribute('aria-expanded', String(pulled));
  under.classList.toggle('pulled', pulled);
  pull.hidden = !pulled;
  const look = pulled ? JSON.stringify([dayKey(Date.now()), mine.map((n) => [n.id, n.text, n.batch, n.dropped, n.updatedAt])]) : '';
  if (look === scrapLook) return;
  scrapLook = look;
  const at = scraps.scrollTop;
  scraps.replaceChildren(...(pulled ? pieces().slice(0, 8).map(scrap) : []));
  scraps.scrollTop = at;
}
tab.onclick = () => {
  pulled = !pulled;
  if (pulled && !cal.hidden) openCal(false);
  paintUnder();
  if (pulled && !calm.matches) pull.animate([{ transform: 'translateY(-46px)', clipPath: 'inset(46px 0 100%)' }, { transform: 'none', clipPath: 'inset(0 0 0)' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.3,1)' });
};
$('#whole').onclick = () => sila.call('openList', 'torn');

const TIPS = {
  lost: (t) => [`有 ${t.n} 件突然不见了，${t.cloud ? '多半是网盘出了岔子' : '不是在撕啦里删的'}。`, ['拿回来', true], ['本来就不要了', false]],
  missed: (t) => [`你不在的时候，${t.n} 件到点了`, ['看到了', false]],
  evening: (t) => [pages.length > 1 ? `几张纸上还有 ${t.ids.length} 件没办完，都挪到明天？` : '今天没办完的，挪到明天？', ['都挪', true], ['先放着', false]],
  news: () => ['这版多了几张纸、日历和统计，点右上角的“⋯”就有。在一件事上点右键，能拆成几步。', ['知道了', false]],
  login: () => ['开机就自动打开吗？不开着，到点叫不了你。', ['自动打开', true], ['不用', false]],
  cut: (t) => [t.why === 'ask' ? '撕啦更新过，手机提醒要重新允许一次。' : '手机提醒断开了，到点只有电脑会叫你。', [t.why === 'ask' ? '允许' : '去看看', true], ['先不管', false]],
  phone: () => ['到点时让 iPhone 也响吗？人不在电脑前也不会漏。', ['去打开', true], ['不用', false]],
  update: (t) => [`撕啦有新版 ${t.version} 了。`, ['更新', true], ['先不用', false]],
  getting: (t) => [`正在下载新版，${t.part}%`, ['取消', false]],
  ready: () => (MAC ? ['新版下好了。撕啦会先退出，把新图标拖进“应用程序”，选“替换”，再打开。', ['开始', true], ['以后再说', false]] : ['新版下好了。撕啦会关一下，装好自己打开。', ['现在装', true], ['以后再说', false]]),
  broke: () => ['新版没下载成，可以去网页上下载。', ['打开网页', true], ['算了', false]],
};
const STUCK = ['系统没让它自动打开。去“登录项”里把撕啦加上就行。', ['去设置', () => sila.call('loginSettings')], ['算了', () => {}]];
let saying = null; // 纸自己要问的一句，先说它：[话, [按钮, 做什么]…]
let tipLook = '';
/** 纸顶上的一句话 */
function paintTip() {
  const t = tip;
  const say = saying ?? (t && TIPS[t.kind](t));
  const look = JSON.stringify(say && [saying ? 'own' : t.kind, say]);
  if (look === tipLook) return;
  tipLook = look;
  const box = $('#tip');
  box.hidden = !say;
  if (!say) return;
  const [text, ...acts] = say;
  box.querySelector('p').replaceChildren(...text.split(/(?<=[，。；？！])/).map((s) => el('span', '', s)));
  box.querySelector('.acts').replaceChildren(...acts.map(([label, what]) => {
    const b = el('button', '', label);
    b.onclick = async () => {
      if (typeof what === 'function') { saying = null; what(); } else {
        tip = null;
        if (!(await sila.call('answer', t.kind, what))) saying = STUCK;
      }
      paint();
    };
    return b;
  }));
}

// ── 几张纸：纸顶上露出来的标签，点一下换到那张 ──
let flagLook = '';
let naming = null; // 正在给哪张起名字
function paintFlags() {
  const loud = [...notes.values()].filter((n) => n.ringing).map(home);
  const look = JSON.stringify([page, naming, pages.map((p) => [p.id, p.text, p.paper, loud.includes(p.id), undoneOn(p.id)])]);
  if (look === flagLook || naming) return;
  flagLook = look;
  flags.hidden = pages.length < 2;
  const focus = flags.contains(document.activeElement) && document.activeElement.dataset.page;
  flags.replaceChildren(...(pages.length < 2 ? [] : pages).map((p) => {
    const e = el('div', 'flag grain', p.text || '　');
    e.dataset.page = p.id;
    e.dataset.paper = p.paper ?? base;
    e.dataset.drop = 'page';
    e.tabIndex = p.id === page ? 0 : -1;
    e.setAttribute('role', 'tab');
    e.setAttribute('aria-selected', String(p.id === page));
    e.title = `${p.text}，${undoneOn(p.id) ? `还剩 ${undoneOn(p.id)} 件` : blank(p.id) ? '还没写' : '都办完了'}`;
    e.classList.toggle('loud', loud.includes(p.id) && p.id !== page);
    e.onclick = () => turn(p.id);
    e.ondblclick = () => nameFlag(p.id);
    return e;
  }));
  if (focus) flags.querySelector(`[data-page="${focus}"]`)?.focus();
  fitFlags();
}
/** 标签一排放不下，就从最长的截起，截在整个字上。正摆着的那张尽量写全 */
const ruler = document.createElement('canvas').getContext('2d');
function fitFlags() {
  ruler.font = `11.5px ${getComputedStyle(document.body).fontFamily}`;
  const wide = (t) => ruler.measureText(t).width;
  const cutTo = (e, name, most) => {
    let text = [...name];
    while (text.length > 1 && wide(text.join('')) + 10 > most) text = text.slice(0, -1);
    e.textContent = text.join('');
    e.classList.add('short');
  };
  const others = [...flags.children].filter((e) => e.dataset.page !== page).map((e) => [e, nameOf(e.dataset.page), wide(nameOf(e.dataset.page)) + 16]).sort((a, b) => a[2] - b[2]);
  let room = W - 12 - 2 * others.length;
  const name = nameOf(page);
  const own = Math.min(110, wide(name) + 18, room - 24 * others.length); // 别的至少留一个字的地方
  if (wide(name) + 16 > own) cutTo(flags.querySelector('[aria-selected="true"]'), name, own);
  room -= own;
  others.forEach(([e, name, need], i) => {
    const most = room / (others.length - i);
    room -= Math.min(need, most);
    if (need > most) cutTo(e, name, most);
  });
}
/** 刚加的纸，什么都没写过 */
const blank = (id) => ![...notes.values(), ...waiting, ...torn].some((n) => home(n) === id);
const undoneOn = (id) => [...notes.values()].filter((n) => n.status === 'desk' && home(n) === id).length;
/** 换一张纸摆在最上面 */
function turn(id, say = true) {
  ending?.('blur');
  if (id === page && day === null) return;
  const way = Math.sign(pages.findIndex((p) => p.id === id) - pages.findIndex((p) => p.id === page));
  settleNow();
  page = homeOf({ page: id }, pages);
  if (say) sila.call('turn', page);
  day = null;
  all = false;
  undo.hidden = true;
  dress();
  if (peek && !open) return; // 收着的，等展开再画
  painted = false; // 换了一张，不是行在挪
  scrapLook = '';
  paint();
  rows.scrollTop = 0;
  if (way && !calm.matches) for (const e of [sheet, under]) e.animate([{ transform: `translateX(${way * 9}px)`, opacity: 0.35 }, { transform: 'none', opacity: 1 }], { duration: 150, easing: 'cubic-bezier(.2,.8,.3,1)' });
}
function nameFlag(id) {
  if (naming === id) return;
  ending?.('blur');
  spread(true); // 收着的先展开，不然标签看不见
  const e = flags.querySelector(`[data-page="${id}"]`);
  if (!e) return;
  naming = id;
  e.classList.add('naming');
  const end = typeIn(e, nameOf(id), (text, how) => {
    naming = null;
    flagLook = '';
    e.classList.remove('naming');
    const p = pages.find((x) => x.id === id);
    if (p && (how !== 'esc' || !p.text)) { p.text = text || p.text || `第 ${pages.indexOf(p) + 1} 张`; sila.call('pageName', id, p.text); }
    paint();
    if (how === 'enter' || how === 'tab') caretEnd(write); else spread(false);
  });
  if (document.activeElement !== e) end('blur'); // 光标没过来，别一直等着
}

// ── 日历：点日期展开。点哪天，下面就只摆那天的事 ──
const grid = month({
  pick(d) { settleNow(); day = d === day ? null : d; rows.scrollTop = 0; painted = false; paint(); },
  marks: (from, to) => new Map([...agenda(everything(), from, to)].map(([d, list]) => { const done = list.filter((x) => x.how === 'done').length; return [d, { todo: list.length - done, done }]; })),
});
cal.append(grid.box);
cal.hidden = true;
function openCal(on) {
  settleNow();
  cal.hidden = !on;
  day = null;
  if (on) { pulled = false; grid.show(dayOf(Date.now())); } // 和抽出来的那叠一起摊开，没办的就没地方摆了
  paint();
  if (on && !calm.matches) grid.box.animate([{ clipPath: 'inset(0 0 100%)', transform: 'translateY(-10px)' }, { clipPath: 'inset(0 0 -4px)', transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.3,1)' });
}
/** 刚打的勾不等了，马上归位 */
function settleNow() { clearTimeout(settleTimer); settling.clear(); }

let pressed = false; // 鼠标正按着。这时候重画，按下去的那个按钮会被换掉、挪走，点了像没点
let owed = false; // 按着的时候该画没画
const release = () => { pressed = false; if (owed) setTimeout(() => { if (owed) paint(); }); }; // 等这一下点完了再补
window.addEventListener('pointerdown', (e) => { if (leftDown(e)) pressed = true; }, true);
for (const t of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(t, (e) => { if (e.target === window || t !== 'blur') release(); }, true);
window.addEventListener('pointermove', (e) => { if (pressed && !(e.buttons & 1)) release(); }, true);

/** must：等不得，按着也画 */
function paint(must = false) {
  if (tearing || sorting) return;
  if (pressed && !must) { owed = true; return; }
  owed = false;
  const now = Date.now();
  const closed = peek && !open && !roller; // 还在往回卷的，等卷完再换成一条
  if (closed) { cal.hidden = true; day = null; }
  const todo = day === null ? undone() : onThatDay();
  if (ending && editing && !todo.some((n) => n.id === editing.dataset.id)) { ending('blur'); paint(must); return; } // 正改着的这件要从眼前拿走了：先把写的收好
  const over = day === null ? finished() : [];
  const unroll = painted && !closed && lift.classList.contains('peek');
  const left = todo.length - settling.size;
  const next = closed && ([...notes.values()].find((n) => n.ringing) ?? todo.find((n) => !settling.has(n.id))); // 收着的时候，日期的位置写下一件事。别的纸上到点的也算
  $('#day').textContent = next ? `${next.due && dayDiff(next.due, now) === 0 ? `${hhmm(next.due)}　` : ''}${shown(next)}` : day === null ? today(now) : dayName(day);
  if (closed && tip?.kind === 'evening' && !next?.ringing) $('#day').textContent = '没办完的，挪到明天？';
  $('#left').textContent = left ? `${closed ? '' : '还剩 '}${left} 件` : blank(page) ? '' : '都办完了';
  if (day !== null) { const undid = todo.filter((n) => n.status !== 'done').length; $('#left').textContent = undid ? `${undid} 件` : todo.length ? `办完 ${todo.length} 件` : '没有事'; }
  lift.classList.toggle('alarm', !!next?.ringing || (closed && tip?.kind === 'evening'));
  date.setAttribute('aria-expanded', String(!cal.hidden));
  newRow.hidden = day !== null && day < dayOf(now);
  write.dataset.hint = day === null ? '写下一件事' : '这天要办的事';
  paintFlags();

  const els = [...rows.children, ...items.children];
  const have = new Map(els.map((r) => [r.dataset.id, r]));
  const y = (e) => e.getBoundingClientRect().top / Z;
  const doneWas = y(done.hidden ? $('#foot') : done);
  const first = done.hidden;
  const before = new Map([...els, newRow].map((e) => [e, y(e)]));
  for (const e of [...before.keys(), done]) { e.slide?.cancel(); e.slide = null; e.style.transform = ''; }

  lift.classList.toggle('peek', closed);
  paintTip();
  if (!cal.hidden) { grid.on = day; grid.paint(); }
  const used = new Set();
  arrange(rows, todo, have, used);
  arrange(items, all ? over : over.slice(0, SHOW), have, used);
  for (const r of els) if (!used.has(r)) r.remove();
  done.hidden = !over.length;
  $('#count').textContent = `办完的 ${over.length} 件`;
  if (over.length <= SHOW) all = false;
  rest.hidden = over.length <= SHOW;
  rest.textContent = all ? '收起来' : `另外 ${over.length - SHOW} 件`;
  items.classList.toggle('all', all);

  if (unroll) roll(true);
  else if (painted && !closed && !roller && !calm.matches) { // 换了位置就滑过去
    const slide = (e, d, ms = 230) => { if (Math.abs(d) > 0.5) e.slide = e.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: ms, easing: 'cubic-bezier(.3,.8,.3,1)' }); };
    const shift = done.hidden ? 0 : doneWas - y(done);
    const to = new Map([...before].filter(([e]) => e.isConnected).map(([e, was]) => [e, was - y(e) - (items.contains(e) ? shift : 0)]));
    for (const [e, d] of to) slide(e, d);
    slide(done, shift);
    if (first && !done.hidden) done.animate([{ clipPath: 'inset(-500px -40px 100%)' }, { clipPath: 'inset(-500px -40px -40px)' }], { duration: 230, easing: 'cubic-bezier(.3,.8,.3,1)' }); // 头一件：下半截从上面吐出来
    top.classList.toggle('moving', shift > 0);
    top.style.setProperty('--gap', `${Math.max(0, shift)}px`);
    done.slide?.finished.then(() => top.classList.remove('moving'), () => {});
  }
  painted = true;
  paintUnder();
  fit();
  if (peek && open && !hover) spread(false);
}

// ── 展开像从纸条后面抽出来，收起时再卷回去 ──
let roller = null;
function roll(out) {
  if (calm.matches) return false;
  if (!roller) {
    const far = done.hidden ? top.offsetHeight - HEAD : top.offsetHeight - HEAD + done.offsetHeight - LIP; // 整张纸要藏到纸条后面，得往上挪这么多
    lift.style.setProperty('--tuck', String((far + 24) / far)); // 压在底下的那截多挪一点，才藏得住
    lift.classList.add('rolling');
    const run = (roller = lift.animate({ '--roll': [`${far}px`, '0px'] }, { duration: 230, easing: 'cubic-bezier(.22,.8,.3,1)', fill: 'both' }));
    if (!out) run.currentTime = 230;
    run.onfinish = () => { roller = null; lift.classList.remove('rolling'); run.cancel(); if (!open) paint(); };
  }
  roller.playbackRate = out ? 1 : -1.3;
  roller.play();
  return true;
}
lift.addEventListener('pointerdown', () => { if (roller && open) roller.finish(); }, true); // 手已经点下来了，就别再动

// ── 打勾 ──
let settleTimer;
function tick(row) {
  const id = row.dataset.id;
  const n = notes.get(id);
  const on = !row.classList.contains('ticked');
  row.classList.toggle('ticked', on);
  row.look = null;
  row.querySelector('.box').setAttribute('aria-checked', String(on));
  sila.call('tick', id, on);
  if (on) {
    if (sound) pen();
    closeChips(row);
    if (!n) return;
    settling.set(id, n);
    if (!n.repeat) notes.set(id, { ...n, status: 'done', doneAt: Date.now(), ringing: false });
    const left = undone().length - settling.size;
    $('#left').textContent = left ? `还剩 ${left} 件` : '都办完了';
    // 先留在原地让人看清划掉的是哪件；连着勾几件时，等手停了再一起挪下去，免得行在鼠标底下乱跑
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { settling.clear(); paint(); }, 750);
    if (!cal.hidden) { grid.paint(); }
  } else {
    const was = settling.get(id);
    settling.delete(id);
    if (was) notes.set(id, was); else if (n?.from) notes.delete(id); else if (n) notes.set(id, { ...n, status: 'desk' });
    paint();
  }
}

// ── 窗口跟着纸的长短走 ──
let sizeTimer;
let sizeNow = 0;
function fit() {
  const h = (lift.offsetHeight + M * 2 + 6) * Z;
  clearTimeout(sizeTimer);
  if (h > sizeNow) { sizeNow = h; sila.send('size', h); } else if (h < sizeNow) sizeTimer = setTimeout(() => { if (!tearing) { sizeNow = h; sila.send('size', h); } }, 320);
}
new ResizeObserver(fit).observe(lift);

// ── 不用时收成一条，鼠标过来才展开 ──
let open = true; // 刚打开先摊开几秒，让人看见
let hover = false;
let closeTimer;
const greet = Date.now() + 5000;
const writing = () => document.hasFocus() && document.activeElement === write;
const busy = () => tearing || sorting || settling.size || editing || naming || writing() || pulled || aid?.busy?.id || !!rows.querySelector('.chips') || Date.now() < greet;
function spread(on) {
  clearTimeout(closeTimer);
  if (on) { if (!open) { open = true; if (peek && !(roller && roll(true))) paint(); } return; }
  const close = () => {
    if (hover || !open) return;
    if (busy()) { closeTimer = setTimeout(close, 500); return; } // 手上还有事，等办完再收
    open = false;
    if (peek && !roll(false)) paint();
  };
  closeTimer = setTimeout(close, 500);
}
let intent;
lift.addEventListener('mouseenter', () => { hover = true; clearTimeout(closeTimer); clearTimeout(intent); intent = setTimeout(() => { if (hover) spread(true); }, open || roller ? 0 : 130); }); // 只是路过就不展开；正往回卷的马上接住
document.addEventListener('mouseleave', () => { hover = false; spread(false); });
lift.addEventListener('mouseleave', () => { hover = false; spread(false); });

// ── 写 ──
const textOf = (e) => e.innerText.replace(/\u00a0/g, ' ').replace(/\n+$/, '').trim();
const caretEnd = (e) => { e.focus(); const s = getSelection(); s.selectAllChildren(e); s.collapseToEnd(); };
let ending = null; // 正在改的那处：叫它一声，就当写完了
/** 纸上的，加上重复的、等着下一次的 */
const noteOf = (id) => notes.get(id) ?? waiting.find((n) => n.id === id);
/** AI 正要把这件理成几件，人又动手改了：听人的 */
const hush = (id) => { if (aid) sila.call('aiStop', id); };
/** 正写着的那件没了（别的电脑上删了、AI 理完了），写的字另记一件，不能丢 */
const keepWords = (text) => sila.call('add', { text, page, ...timeOf(text) });
const typing = (e) => e.isComposing || e.keyCode === 229;
function timeOf(text, old) {
  const r = parseTime(text);
  if (old?.dueMode === 'manual') return {};
  if (r && r.phrase !== old?.timePhrase) return { due: r.due, repeat: r.repeat, timePhrase: r.phrase, dueMode: 'auto' };
  if (!r && old?.timePhrase && !text.includes(old.timePhrase.split('…')[0])) return { due: null, repeat: null, timePhrase: null, dueMode: 'auto' };
  return {};
}
/** 翻到哪天写的，就是哪天的事：没写日子的算那天，写了别的日子照写的来 */
function timeHere(text) {
  const got = timeOf(text);
  if (day === null || got.repeat) return got;
  const now = Date.now();
  if (day <= dayOf(now)) return got.due ? got : { due: parseTime('今天', now).due, repeat: null, timePhrase: null, dueMode: 'manual' };
  const r = parseTime(text, onDay(day, 0));
  if (r && !r.repeat && dayOf(r.due) === day) return { due: r.due, repeat: null, timePhrase: r.phrase, dueMode: 'auto' };
  return got.due ? got : { due: onDay(day, 9), repeat: null, timePhrase: null, dueMode: 'manual' };
}
write.addEventListener('input', () => {
  const r = textOf(write) && timeHere(textOf(write));
  heard.textContent = r?.due ? (r.repeat ? often(r.repeat) : formatDue(r.due)) : '';
  if (!textOf(write)) write.replaceChildren();
  undo.hidden = true;
  if (aid && !aid.busy && wordy(textOf(write))) { offer('理成几件', async () => { const row = await commit(); undo.hidden = true; if (row) help('aiSplit', row.dataset.id); }); clearTimeout(offerTimer); undo.classList.add('below'); } // 正写着：放到字的下面，不挤着字
});
async function commit() {
  const text = textOf(write);
  if (!text) return null;
  write.replaceChildren();
  heard.textContent = '';
  const n = await sila.call('add', { text, page, ...timeHere(text) });
  notes.set(n.id, n);
  paint();
  const row = rows.querySelector(`[data-id="${n.id}"]`);
  row?.scrollIntoView({ block: 'nearest' });
  if (aid && !aid.busy && wordy(text) && here(n)) offer('理成几件', () => help('aiSplit', n.id));
  return row;
}
write.addEventListener('keydown', async (e) => {
  if (e.shiftKey || typing(e)) return;
  if (e.key === 'Enter') { e.preventDefault(); commit(); }
  if (e.key === 'Tab' && textOf(write)) { e.preventDefault(); const row = await commit(); if (row) addStep(row); } // 接着写它的几步
});
/** 粘进来好几行：一行一件。其实是一件的，点一下合回去 */
write.addEventListener('paste', async (e) => {
  const list = split(e.clipboardData.getData('text/plain'));
  if (!list) return;
  e.preventDefault();
  list[0].text = textOf(write) + list[0].text;
  write.replaceChildren();
  heard.textContent = '';
  const made = await sila.call('addMany', list.map((x) => ({ ...x, page, ...timeHere(x.text) })));
  for (const n of made) notes.set(n.id, n);
  paint();
  rows.scrollTop = rows.scrollHeight;
  const text = list.flatMap((x) => [x.text, ...(x.steps ?? []).map((y) => y.text)]).join('\n');
  const time = timeHere(text);
  offer('合成一件', () => sila.call('join', made.map((n) => n.id), { text, ...time }));
});
write.addEventListener('blur', () => { commit(); spread(false); });
newRow.addEventListener('mousedown', (e) => { if (e.target !== write) e.preventDefault(); if (e.target !== write && e.target !== undo) caretEnd(write); });

/** 就地改字。回车、Tab、点到别处都算写完，Esc 不算。back：空着再按一下退格也算（按住不放的不算）。返回一个能替人写完的函数 */
function typeIn(txt, text, finish, back = false) {
  txt.textContent = text;
  txt.contentEditable = 'plaintext-only';
  caretEnd(txt);
  let over = false;
  const end = (how, ...more) => {
    if (over) return;
    over = true;
    ending = null;
    txt.onblur = txt.onkeydown = txt.onpaste = null;
    const now = textOf(txt);
    txt.removeAttribute('contenteditable');
    getSelection().removeAllRanges();
    finish(now, how, ...more);
  };
  txt.onblur = () => end('blur');
  txt.onkeydown = (e) => {
    if (typing(e) || (e.shiftKey && e.key !== 'Backspace')) return;
    const how = { Enter: 'enter', Tab: 'tab', Escape: 'esc' }[e.key] ?? (back && e.key === 'Backspace' && !e.repeat && !textOf(txt) ? 'back' : null);
    if (!how) return;
    e.preventDefault();
    e.stopPropagation();
    end(how);
  };
  ending = end;
  return end;
}
function edit(row) {
  if (row.querySelector('.txt').isContentEditable) return; // 正改着呢
  ending?.('blur');
  const n = notes.get(row.dataset.id);
  if (!n || n.status !== 'desk' || !row.isConnected) return;
  hush(n.id);
  editing = row;
  row.look = null;
  typeIn(row.querySelector('.txt'), n.text, (text, how) => {
    editing = null;
    row.look = null;
    const keep = how !== 'esc';
    if (!noteOf(n.id)) { if (keep && text && text !== n.text) keepWords(text); } else if (keep && !text) { notes.delete(n.id); sila.call('drop', n.id); } else if (keep && text !== n.text) {
      const patch = { text, ...timeOf(text, n) };
      Object.assign(noteOf(n.id), patch);
      sila.call('update', n.id, patch);
    }
    paint();
    spread(false);
    if (how === 'enter') write.focus();
    if (how === 'tab' && text) addStep(row);
  });
}

// ── 提醒时间 ──
function closeChips(row) { row.querySelector('.chips')?.remove(); fit(); }
function chips(row, list) {
  closeChips(row);
  const box = el('div', 'chips');
  for (const [label, fn] of list) { const b = el('button', '', label); b.onclick = fn; box.append(b); }
  row.append(box);
  return box;
}
function ringChips(row, id) {
  const box = chips(row, [['知道了', 'ok'], ['10 分钟后', 10], ['1 小时后', 60], ['明早', 'morning']].map(([label, c]) => [label, () => sila.call('snooze', id, c)]));
  box.classList.add('now');
}
const toggleTime = (row) => (row.querySelector('.chips') && !notes.get(row.dataset.id)?.ringing ? closeChips(row) : pickTime(row));
function pickTime(row) {
  const n = notes.get(row.dataset.id);
  if (!n || n.ringing) return;
  const now = Date.now();
  const set = (due) => { closeChips(row); const patch = { due, repeat: null, dueMode: due ? 'manual' : 'off' }; Object.assign(notes.get(n.id) ?? n, patch); sila.call('update', n.id, patch); paint(); };
  const box = chips(row, [
    ['1 小时后', () => set(now + 3600e3)],
    hourOf(now) < 19 ? ['今晚 8 点', () => set(dayAt(now, 0, 20))] : ['3 小时后', () => set(now + 3 * 3600e3)],
    ['明早 9 点', () => set(dayAt(now, 1, 9))],
    ['挑日子', () => (box.querySelector('.month') ? box.querySelectorAll('.month, .clock').forEach((e) => e.remove()) : pickDay())],
    ...(n.due ? [['不提醒', () => set(null)]] : []),
  ]);
  /** 自己挑哪天几点。双击那天，直接定下 */
  function pickDay() {
    const from = n.due > now ? n.due : dayAt(now, 1, 9);
    const line = el('div', 'clock');
    const input = el('input');
    input.type = 'time';
    input.setAttribute('aria-label', '几点');
    input.value = hhmm(from);
    const ok = el('button', '', '定好');
    const say = () => { ok.textContent = `定在${formatDue(time(), Date.now()).replace(/^\d+年/, '')}`; }; // 哪年，格子上面写着
    const time = () => { const [h, m] = (input.value || '09:00').split(':').map(Number); return onDay(m1.on, h, m); };
    const done = () => { if (time() > Date.now()) set(time()); else input.focus(); };
    const m1 = month({ past: false, pick(d) { const again = m1.on === d; m1.on = d; m1.paint(); say(); if (again) done(); } });
    m1.on = dayOf(from);
    m1.show(m1.on);
    m1.paint();
    say();
    input.oninput = say;
    input.onkeydown = (e) => { if (e.key === 'Enter' && !typing(e)) { e.preventDefault(); done(); } };
    ok.onclick = done;
    line.append(input, ok);
    box.append(m1.box, line);
    fit();
    row.scrollIntoView({ block: 'nearest' });
  }
  box.firstChild.focus();
  box.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeChips(row); } };
  row.scrollIntoView({ block: 'nearest' });
}

// ── 按住一行上下拖，换先后。拖到别的纸的标签上，就挪过去；拖到日历的某一天上，就定在那天 ──
function drop(id, target) {
  const n = notes.get(id);
  if (!n) return;
  if (target.dataset.drop === 'page') {
    const to = target.dataset.page;
    if (to === home(n)) return;
    n.page = to;
    n.order = null;
    sila.call('move', id, to);
    return;
  }
  const now = Date.now();
  const keep = n.due ? minuteOf(n.due) : 9 * 60;
  let due = onDay(Number(target.dataset.day), Math.floor(keep / 60), keep % 60);
  if (due <= now) due = parseTime('今天', now).due; // 今天的这个点已经过了
  if (due === n.due) return;
  const patch = n.repeat ? { due } : { due, dueMode: 'manual' }; // 重复的，只挪这一次
  Object.assign(n, patch, { ringing: false });
  sila.call('update', id, patch, true);
}
rows.addEventListener('pointerdown', (e) => {
  const row = e.target.closest('.row');
  if (!leftDown(e) || !row || row.matches('.ticked, .again, .past') || e.target.closest('button, input, .chips, a, [contenteditable]')) return;
  const step = e.target.closest('.step');
  const item = step ?? row;
  const box = item.parentElement;
  const y0 = e.clientY;
  const scroll0 = rows.scrollTop;
  let y = y0;
  let x = e.clientX;
  let list; let tops; let highs; let from; let to; let edge; let over = null;
  const place = () => {
    const d = (y - y0) / Z + rows.scrollTop - scroll0;
    const b = rows.getBoundingClientRect();
    const target = step ? null : document.elementsFromPoint(x, y).map((k) => k.closest('#flags [data-drop], #cal [data-drop]')).find(Boolean) ?? null; // 别的事正开着“挑日子”，那里的格子不收
    if (target !== over) { over?.classList.remove('over'); target?.classList.add('over'); over = target; }
    const away = !step && (!!target || y < b.top - 6 || (day !== null && Math.abs(d) > 3)); // 拿离了这一摞
    item.classList.toggle('away', away);
    ghost.hidden = !away;
    if (away) {
      const l = lift.getBoundingClientRect();
      ghost.style.translate = `${Math.min((x - l.left) / Z + 8, W - ghost.offsetWidth + 6)}px ${(y - l.top) / Z + 8}px`;
    }
    const head = tops[from] + d;
    const tail = head + highs[from];
    to = from;
    list.forEach((r, i) => {
      if (away) { r.style.transform = ''; return; }
      if (i === from) { r.style.transform = `translateY(${d}px)`; return; }
      const mid = tops[i] + highs[i] / 2;
      const move = i > from && tail > mid ? -1 : i < from && head < mid ? 1 : 0;
      to -= move;
      r.style.transform = move ? `translateY(${move * highs[from]}px)` : '';
    });
  };
  const begin = () => {
    if (editing) document.activeElement.blur();
    rows.setPointerCapture(e.pointerId);
    list = [...box.children].filter((r) => r.matches(step ? '.step' : '.row'));
    tops = list.map((r) => r.offsetTop);
    highs = list.map((r) => r.offsetHeight);
    from = to = list.indexOf(item);
    sorting = item;
    ghost.textContent = item.querySelector('.txt').innerText;
    lift.classList.add('sorting');
    item.classList.add('held');
    edge = setInterval(() => { // 拖到头了，跟着滚
      const b = rows.getBoundingClientRect();
      const go = over ? 0 : y < b.top + 24 && y > b.top - 6 ? -6 : y > b.bottom - 24 ? 6 : 0;
      if (go && rows.scrollHeight > rows.clientHeight) { rows.scrollTop += go; place(); }
    }, 16);
  };
  const move = (ev) => {
    ({ clientX: x, clientY: y } = ev);
    if (!sorting && Math.abs(y - y0) < 5) return;
    if (!sorting) begin();
    place();
  };
  const up = (ev) => {
    for (const [t, f] of [['pointermove', move], ['pointerup', up], ['pointercancel', up]]) window.removeEventListener(t, f);
    if (!sorting) {
      if (ev.type !== 'pointerup') return;
      if (owed) paint(); // 刚才在改别处，先归位
      if (!step) edit(row); else if (step.isConnected) { ending?.('blur'); writeStep(row, step); }
      return;
    }
    clearInterval(edge);
    sorting = null;
    ghost.hidden = true;
    over?.classList.remove('over');
    const { id } = row.dataset;
    if (over && ev.type === 'pointerup') drop(id, over);
    else if (to !== from) {
      list.splice(from, 1);
      list.splice(to, 0, item);
      if (step) { const at = list.map((r) => r.dataset.step); saveSteps(id, [...(notes.get(id)?.steps ?? [])].sort((a, b) => at.indexOf(a.id) - at.indexOf(b.id))); } else {
        const ids = list.map((r) => r.dataset.id);
        ids.forEach((k, i) => { const n = notes.get(k); if (n) n.order = i; });
        sila.call('reorder', ids);
      }
    }
    for (const r of list) r.style.transform = '';
    paint();
    lift.classList.remove('sorting');
    item.classList.remove('held', 'away');
  };
  for (const [t, f] of [['pointermove', move], ['pointerup', up], ['pointercancel', up]]) window.addEventListener(t, f);
});

// ── 扯：办完的那半截整片下来 ──
const frames = (k) => new Promise((r) => { const f = () => (k-- > 0 ? requestAnimationFrame(f) : r()); f(); });
async function prime() {
  done.classList.add('posing');
  await frames(2);
  const b = done.getBoundingClientRect();
  hinge = (b.y - lift.getBoundingClientRect().y) / Z;
  const css = getComputedStyle(done);
  return sila.call('prime', { x: b.x, y: b.y, w: b.width, h: b.height, zoom: Z, edge: cut, back: css.getPropertyValue('--back').trim(), fiber: css.getPropertyValue('--fiber').trim() });
}
/** 刚打的勾先挪下来，再一起扯 */
function gather() {
  roller?.finish();
  if (document.activeElement !== document.body) document.activeElement.blur();
  clearTimeout(settleTimer);
  if (settling.size) { settling.clear(); paint(true); }
  for (const e of [done, ...items.children]) { e.slide?.cancel(); e.slide = null; }
  tearing = true;
}
function letGo() { tearing = false; done.classList.remove('posing', 'lifted'); lift.classList.remove('lifting'); paint(true); }
done.addEventListener('pointerdown', (e) => {
  if (!leftDown(e) || tearing) return;
  const start = { x: e.screenX, y: e.screenY };
  if (!e.target.closest('button:enabled, a')) { grab(e, start); return; }
  // 按在框、字或网址上：原地松手算点它，挪开了算扯纸
  const move = (ev) => { if (Math.hypot(ev.screenX - start.x, ev.screenY - start.y) >= 5) { end(); if (!tearing) grab(ev, start); } };
  const end = () => { for (const [t, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) window.removeEventListener(t, f); };
  for (const [t, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) window.addEventListener(t, f);
});
function grab(e, start) {
  let last = { x: e.screenX, y: e.screenY };
  let pulling = last.x !== start.x || last.y !== start.y; // 手动了
  let ready = false; // 纸拍好了
  let live = false; // 舞台接手了
  let over = false;
  let sent = 0;
  lift.setPointerCapture(e.pointerId);
  gather();
  const go = () => { // 手动了，纸也备好了，才开始扯
    if (live || !pulling || !ready) return;
    live = true;
    if (pulled) { pulled = false; paintUnder(); }
    sila.send('tearStart', start);
    sila.send('tearMove', last);
    if (over) sila.send('tearEnd'); // 甩得太快，纸还没拍好手就松了：照样按扯出的距离算
  };
  prime().then((ok) => { // 一按下就先拍好，起手就不用等
    if (over && !pulling) return;
    if (!ok) { over = true; letGo(); return; }
    ready = true;
    go();
  });
  const move = (ev) => {
    last = { x: ev.screenX, y: ev.screenY };
    if (!pulling && Math.hypot(last.x - start.x, last.y - start.y) < 4) return;
    pulling = true;
    if (!live) { go(); return; }
    if (ev.timeStamp - sent < 4) return;
    sent = ev.timeStamp;
    sila.send('tearMove', last);
  };
  const up = () => {
    if (over) return;
    over = true;
    for (const t of ['pointerrawupdate', 'pointermove']) lift.removeEventListener(t, move);
    if (live) { sila.send('tearMove', last); sila.send('tearEnd'); } else if (!pulling) { sila.send('tearDrop'); letGo(); }
  };
  for (const t of ['pointerrawupdate', 'pointermove']) lift.addEventListener(t, move); // 前一个不等画面刷新就来，跟手更紧
  lift.addEventListener('lostpointercapture', up, { once: true });
}
async function autoTear() {
  if (tearing || done.hidden && !settling.size) return;
  gather();
  if (!(await prime())) { letGo(); return; }
  if (pulled) { pulled = false; paintUnder(); }
  const b = done.getBoundingClientRect();
  sila.send('tearStart', { x: window.screenX + b.right - 24, y: window.screenY + b.bottom - 24 }, { auto: true });
}
$('#rip').onclick = autoTear;
/** 撕的时候，留下的这半张也被扯着动，断开就弹回来；绕着撕口中间转 */
new BroadcastChannel('sila-tug').onmessage = ({ data }) => {
  if (!data) { lift.style.translate = lift.style.rotate = ''; return; }
  lift.style.transformOrigin = `50% ${hinge}px`;
  lift.style.translate = `${(data[0] / Z).toFixed(2)}px ${(data[1] / Z).toFixed(2)}px`;
  lift.style.rotate = `${data[2].toFixed(5)}rad`;
};
/** 写字那行的右边，放一会儿反悔的机会 */
let offerTimer;
function offer(label, fn) {
  undo.textContent = label;
  undo.classList.remove('below');
  undo.onclick = () => { undo.hidden = true; fn(); };
  undo.hidden = false;
  clearTimeout(offerTimer);
  offerTimer = setTimeout(() => { undo.hidden = true; }, 20_000);
}
sila.on('tear', (what, torn) => {
  if (!tearing) return;
  if (what === 'lifted') { // 下半截离开了，底下那截边跟上来，贴着剩下的纸
    done.classList.add('lifted');
    lift.style.setProperty('--up', `${14 - done.offsetHeight}px`);
    lift.classList.add('lifting');
  }
  if (what === 'healed') letGo();
  if (what === 'off') {
    for (const n of [...notes.values()]) if (n.status === 'done' && here(n)) notes.delete(n.id);
    done.classList.remove('taped');
    offer('整片粘回来', () => sila.call('restoreBatch', torn));
    letGo();
  }
});
rest.onclick = () => { all = !all; paint(); if (!all) items.scrollTop = 0; };

// ── 主进程来的消息 ──
sila.on('notes', (s) => { take(s); paint(); });
sila.on('turn', (id) => { ending?.('blur'); if (textOf(write)) commit(); turn(id, false); }); // 写到一半的，先记在原来那张
sila.on('taped', () => { // 整片从下面推上来，贴两截胶带
  undo.hidden = true;
  done.classList.add('taped');
  setTimeout(() => { if (!done.hidden && !calm.matches) { done.slide?.cancel(); done.slide = done.animate([{ transform: 'translateY(30px) rotate(1.2deg)' }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.3,1)' }); } }, 45);
});
sila.on('ring', (id, loud) => {
  const n = notes.get(id) ?? waiting.find((x) => x.id === id);
  if (n && !(writing() && textOf(write)) && !ending) turn(home(n)); // 在别的纸上的，换过去；正写着字就先不动，那张的标签会变黄
  spread(true);
  const row = rows.querySelector(`[data-id="${id}"]`);
  row?.scrollIntoView({ block: 'nearest' });
  lift.animate([{ transform: 'none' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }], { duration: 420, easing: 'ease-out' });
  if (loud) chime();
});
sila.on('open', () => spread(true));
sila.on('write', () => {
  ending?.('blur');
  if (newRow.hidden) { day = null; paint(); } // 正看着过去的某天，那儿没有写字的地方
  spread(true);
  caretEnd(write);
});
sila.on('paper', (name) => { if (!pages.length) base = name; else { const p = pages.find((x) => x.id === page); if (p) p.paper = name; } dress(); });
sila.on('scale', (z, tall) => { roller?.finish(); scale(z, tall); fit(); });
sila.on('zone', (id) => { setZone(id); for (const r of rows.querySelectorAll('.chips')) closeChips(r.closest('.row')); paint(); });
sila.on('sound', (on) => { sound = on; });
const act = {
  tick, edit, remind: pickTime, tear: autoTear, step: addStep,
  aiSteps: (row) => help('aiSteps', row.dataset.id), aiSplit: (row) => help('aiSplit', row.dataset.id),
  peek() { peek = !peek; sila.call('peek', peek); paint(); spread(hover); },
  month() { spread(true); openCal(cal.hidden); },
};
const pageAct = {
  name: nameFlag,
  /** 从别处点过来看这件：翻到它，亮一下 */
  look(id) {
    openCal(false);
    spread(true);
    const row = rows.querySelector(`[data-id="${id}"]`);
    row?.scrollIntoView({ block: 'nearest' });
    row?.animate([{ background: 'var(--mark)' }, { background: 'var(--mark)', offset: 0.4 }, { background: 'transparent' }], { duration: 1400 });
  },
  /** 不要这张纸了。上面还有没办的，先问一句 */
  pageDrop(id) {
    turn(id);
    const left = undoneOn(id) + waiting.filter((n) => home(n) === id).length;
    const name = nameOf(id);
    const i = pages.findIndex((p) => p.id === id);
    const drop = async (keep) => { await sila.call('pageDrop', id, keep); offer('把那张纸拿回来', () => sila.call('takeBack', `page ${id}`)); };
    if (!left) { drop(true); return; }
    saying = [`“${name}”上还有 ${left} 件没办。`, [`挪到“${nameOf(pages[i ? i - 1 : 1].id)}”`, () => drop(true)], ['一起不要了', () => drop(false)], ['先留着', () => {}]];
    paint();
  },
};
sila.on('do', (what, id) => { if (what !== 'edit') ending?.('blur'); if (pageAct[what]) pageAct[what](id); else if (!id) act[what]?.(); else { const row = rows.querySelector(`[data-id="${id}"]`); if (row && !row.matches('.again')) act[what]?.(row); } }); // .again：往后那几次只是看看

window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const flag = e.target.closest('.flag');
  if (flag) sila.call('pageMenu', flag.dataset.page);
  else sila.call('menu', e.target.closest('[data-id]')?.dataset.id ?? null, e.target.closest('.step')?.dataset.step ?? null, !!e.target.closest('.again'));
});
$('#more').onclick = () => sila.call('menu', null);
window.addEventListener('keydown', (e) => {
  if (typing(e)) return;
  if (e.key === 'Escape') { if (textOf(write)) { write.replaceChildren(); heard.textContent = ''; } else if (!cal.hidden) openCal(false); else sila.call('hide'); }
  if (e.target.closest?.('.flag') && ['ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(e.key) && !naming) { // 键盘换纸
    e.preventDefault();
    const at = pages.findIndex((p) => p.id === e.target.dataset.page) + ({ ArrowLeft: -1, ArrowRight: 1 }[e.key] ?? 0);
    if (pages[at]) { turn(pages[at].id); flags.querySelector('[aria-selected="true"]')?.focus(); }
  }
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && /^[1-9]$/.test(e.key) && pages[e.key - 1]) { e.preventDefault(); turn(pages[e.key - 1].id); }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !ending && !textOf(write) && !tearing) { e.preventDefault(); clearTimeout(settleTimer); settling.clear(); undo.hidden = true; sila.call('undo'); }
  if ((e.metaKey || e.ctrlKey) && !e.altKey && ['=', '+', '-', '0'].includes(e.key)) { e.preventDefault(); sila.call('zoom', { '-': -1, 0: 0 }[e.key] ?? 1); }
  const row = e.target.closest?.('#rows .row');
  if (e.altKey && row && !editing && day === null && ['ArrowUp', 'ArrowDown'].includes(e.key)) { // 键盘也能换先后
    e.preventDefault();
    const ids = [...rows.children].map((r) => r.dataset.id);
    const i = ids.indexOf(row.dataset.id);
    const j = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    ids.forEach((id, k) => { const n = notes.get(id); if (n) n.order = k; });
    sila.call('reorder', ids);
    paint();
  }
});

let turned = 0; // 按着 Ctrl 滚了多少
window.addEventListener('wheel', (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  turned = Math.sign(turned) === Math.sign(e.deltaY) ? turned + e.deltaY : e.deltaY;
  if (Math.abs(turned) >= 40) { sila.call('zoom', turned < 0 ? 1 : -1); turned = 0; }
}, { passive: false });

// 按住最上面那条拖动整张纸。按在日期上又没挪，算点它
$('header').addEventListener('pointerdown', (e) => {
  if (!leftDown(e) || e.target.closest('#more')) return;
  const node = e.currentTarget;
  const click = !!e.target.closest('#date') && !lift.classList.contains('peek');
  let moved = false;
  node.setPointerCapture(e.pointerId);
  const at = (ev) => ({ x: ev.screenX, y: ev.screenY });
  sila.send('dragStart', at(e));
  const move = (ev) => {
    if (!moved && Math.hypot(ev.screenX - e.screenX, ev.screenY - e.screenY) < 4) return;
    moved = true;
    sila.send('drag', at(ev));
  };
  node.addEventListener('pointermove', move);
  node.addEventListener('lostpointercapture', () => { node.removeEventListener('pointermove', move); sila.send('dragEnd'); if (click && !moved) openCal(cal.hidden); }, { once: true });
});
date.addEventListener('keydown', (e) => { if (['Enter', ' '].includes(e.key)) { e.preventDefault(); openCal(cal.hidden); } });

// 纸外面那圈透明的地方，让鼠标点得穿过去
let through = false;
window.addEventListener('mousemove', (e) => {
  if (e.buttons) return;
  const want = !document.elementsFromPoint(e.clientX, e.clientY).some((x) => x.closest('#sheet, .flag, #tab, .scrap, #whole'));
  if (want !== through) { through = want; sila.send('through', want); }
});

setInterval(() => { if (!busy()) paint(); }, 30_000);
paint();
