import { parseTime, formatDue, formatRepeat, dayDiff, hhmm, setZone, today, dayAt, dayKey, hourOf, toField, fromField } from '../shared/time.js';
import { tearEdge } from '../shared/tearpath.js';
import { chime, pen } from './sound.js';

const { sila } = window;
const $ = (s) => document.querySelector(s);
const [lift, sheet, top, rows, write, heard, undo, done, items, rest] = ['#lift', '#sheet', '#top', '#rows', '#write', '#heard', '#undo', '#done', '#items', '#rest'].map($);
const newRow = $('#new');
const [under, pull, scraps, tab] = ['#under', '#pull', '#scraps', '#tab'].map($);
const M = 20;
const MAC = sila.platform === 'darwin';
const W = 264;
const SHOW = 3; // 办完的平时露出最近几件
const SCRAP = 6; // 撕掉的每片露出几件
const boot = await sila.call('boot');
setZone(boot.zone);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const CLOCK = '<svg viewBox="0 0 20 24"><circle cx="10" cy="12" r="6.6"/><path d="M10 8.4v3.8l2.5 1.6"/></svg>';
const BOX = '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="16" height="16" rx="2.5"/><path d="M7 12.2l4.3 5.2L21.5 3.6"/></svg>';
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

let notes = new Map(boot.notes.map((n) => [n.id, n]));
let { torn, tip } = boot;
let { peek, sound } = boot;
let hinge = 0; // 撕口离纸顶多远
let tearing = false; // 正在扯下半截
let pulled = false; // 底下的抽出来了
let sorting = null; // 正拖着换位置的那一行
let editing = null;
let all = false; // 办完的全部展开
const settling = new Map(); // 刚打了勾、还没挪下去的：id → 打勾前的样子

// ── 纸 ──
function paper(name) { document.documentElement.dataset.paper = name; }
paper(boot.paper);
document.documentElement.style.setProperty('--tall', `${boot.tall}px`);
const cut = tearEdge(83, W, 3, 2.4).map(([, y]) => 5 - y); // 下半截的毛边，离底多高
{ // 最下面是从一卷纸上扯下来的毛边
  const pts = (seed, y0, to = W) => tearEdge(seed, W, 3, 2.4).filter(([x]) => x <= to).map(([x, y]) => `${x}px ${y0(y)}`).reverse().join(',');
  document.documentElement.style.setProperty('--deckle', `polygon(0 0, 100% 0, ${pts(41, (y) => `${(9 + y).toFixed(1)}px`)})`);
  document.documentElement.style.setProperty('--torn', `polygon(0 0, 100% 0, ${pts(83, (y) => `calc(100% - ${(5 - y).toFixed(1)}px)`)})`);
  document.documentElement.style.setProperty('--folded', `polygon(0 0, 100% 0, 100% calc(100% - 20px), ${W - 15}px calc(100% - 5px), ${pts(83, (y) => `calc(100% - ${(5 - y).toFixed(1)}px)`, W - 16)})`);
  const bit = (seed, y0) => tearEdge(seed, W - 10, 3, 1.8).map(([x, y]) => `${x}px ${y0((2 + y).toFixed(1))}`);
  document.documentElement.style.setProperty('--bit', `polygon(${[...bit(29, (y) => `${y}px`), ...bit(57, (y) => `calc(100% - ${y}px)`).reverse()].join(',')})`);
}

// ── 显示 ──
/** 时间词在头尾就不重复显示（右边已经写了几点），夹在中间就原样留着 */
function shown(n) {
  const t = n.text.trim();
  const p = n.timePhrase;
  if (!p || !n.due || p.includes('…')) return t;
  const i = t.indexOf(p);
  if (i < 0) return t;
  const other = (t.slice(0, i) + t.slice(i + p.length)).replace(/^[\s,，、的]+|[\s,，、]+$/g, '');
  return other && (i === 0 || i + p.length === t.length) ? other : t;
}
function whenText(n, now = Date.now()) {
  if (n.status === 'done') return dayDiff(now, n.doneAt) === 0 ? hhmm(n.doneAt) : formatDue(n.doneAt, now).split(' ')[0];
  if (n.ringing) return '到点了';
  if (n.repeat && n.due) return formatRepeat(n.repeat);
  if (n.due) return dayDiff(n.due, now) === 0 ? hhmm(n.due) : formatDue(n.due, now);
  const age = dayDiff(now, n.createdAt);
  return age > 0 ? `${age} 天了` : '';
}
/** 到点的在最上面，其余照自己排的先后，新写的在最后 */
function undone() {
  const list = [...notes.values()].filter((n) => n.status === 'desk' && !settling.has(n.id));
  return [...list, ...settling.values()].sort((a, b) => !!b.ringing - !!a.ringing || (a.order ?? 1e9) - (b.order ?? 1e9) || a.createdAt - b.createdAt);
}
const finished = () => [...notes.values()].filter((n) => n.status === 'done' && !settling.has(n.id) && !settling.has(n.from?.id)).sort((a, b) => b.doneAt - a.doneAt);

function build() {
  const row = el('div', 'row');
  const box = el('button', 'box');
  box.innerHTML = BOX;
  box.setAttribute('role', 'checkbox');
  box.onclick = () => tick(row);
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
  const look = JSON.stringify([n.id, shown(n), w, late, isDone, n.ringing, !!n.due, editing === row, ask]);
  if (row.look === look) return; // 没变就不碰，免得动画从头来
  row.look = look;
  row.dataset.id = n.id;
  row.classList.toggle('ticked', isDone);
  const box = row.querySelector('.box');
  box.setAttribute('aria-checked', String(isDone));
  box.setAttribute('aria-label', `办完了：${n.text}`);
  box.title = isDone ? '还没办完' : '办完了';
  if (editing !== row) row.querySelector('.txt').replaceChildren(el('span', 'ink', shown(n)));
  const when = row.querySelector('.when');
  when.className = `when${w ? '' : ' none'}${late ? ' late' : ''}`;
  if (w) when.textContent = w; else when.innerHTML = CLOCK;
  when.disabled = isDone;
  when.title = isDone ? '办完的时间' : n.due ? '改提醒时间' : '加提醒';
  when.setAttribute('aria-label', isDone ? `${w}办完` : w ? `${w}，改提醒时间` : '加提醒');
  row.querySelector('.ask')?.remove();
  if (ask) { // 傍晚清一次：右边换成两个选择
    const box = el('div', 'ask');
    for (const [label, fn] of [['明天', () => sila.call('tomorrow', [n.id])], ['不要了', () => sila.call('drop', n.id)]]) { const b = el('button', '', label); b.setAttribute('aria-label', `${label}：${n.text}`); b.onclick = fn; box.append(b); }
    when.after(box);
  }
  if (isDone) closeChips(row);
  if (n.ringing && !row.classList.contains('now')) { row.classList.add('now'); ringChips(row, n.id); }
  if (!n.ringing && row.classList.contains('now')) { row.classList.remove('now'); closeChips(row); }
}
function arrange(box, list, have, used) {
  let at = box.firstElementChild;
  for (const n of list) {
    let row = have.get(n.id);
    if (!row && n.from) row = have.get(n.from.id); // 重复的事打了勾，留在纸上的是另一份，接着用同一行
    if (used.has(row)) row = null;
    row ??= build();
    used.add(row);
    fill(row, n);
    if (row === at) at = at.nextElementSibling;
    else if (row.isConnected) box.moveBefore(row, at); // 挪动时不丢焦点
    else box.insertBefore(row, at);
  }
}

/** 一起撕的归成一片，新撕的在前；没办就不要了的，一件算一片 */
function pieces() {
  const all = new Map();
  for (const n of [...torn].sort((a, b) => b.tornAt - a.tornAt || (b.doneAt ?? 0) - (a.doneAt ?? 0))) {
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
  head.append(el('span', '', `${formatDue(first.tornAt)} ${first.dropped ? '不要的' : '撕的'}`), back);
  box.append(head);
  for (const n of list.slice(0, SCRAP)) {
    let row;
    if (n.dropped) { row = el('div', 'row plain'); row.append(el('div', 'txt', n.text)); } else {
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
  if (!torn.length) pulled = false;
  under.hidden = !torn.length;
  $('#kept').textContent = pulled ? '塞回去' : `撕掉的 ${torn.length} 件`;
  tab.setAttribute('aria-expanded', String(pulled));
  under.classList.toggle('pulled', pulled);
  pull.hidden = !pulled;
  const look = pulled ? JSON.stringify([dayKey(Date.now()), torn.map((n) => [n.id, n.text, n.batch, n.dropped, n.updatedAt])]) : '';
  if (look === scrapLook) return;
  scrapLook = look;
  const at = scraps.scrollTop;
  scraps.replaceChildren(...(pulled ? pieces().slice(0, 8).map(scrap) : []));
  scraps.scrollTop = at;
}
tab.onclick = () => {
  pulled = !pulled;
  paintUnder();
  if (pulled && !calm.matches) pull.animate([{ transform: 'translateY(-46px)', clipPath: 'inset(46px 0 100%)' }, { transform: 'none', clipPath: 'inset(0 0 0)' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.3,1)' });
};
$('#whole').onclick = () => sila.call('openList', 'torn');

const TIPS = {
  missed: (t) => [`你不在的时候，${t.n} 件到点了`, ['看到了', false]],
  evening: () => ['今天没办完的，挪到明天？', ['都挪', true], ['先放着', false]],
  login: () => ['开机就自动打开吗？不开着，到点叫不了你。', ['自动打开', true], ['不用', false]],
  cut: (t) => [t.why === 'ask' ? '撕啦更新过，手机提醒要重新允许一次。' : '手机提醒断开了，到点只有电脑会叫你。', [t.why === 'ask' ? '允许' : '去看看', true], ['先不管', false]],
  phone: () => ['到点时让 iPhone 也响吗？人不在电脑前也不会漏。', ['去打开', true], ['不用', false]],
  update: (t) => [`撕啦有新版 ${t.version} 了。`, ['更新', true], ['先不用', false]],
  getting: (t) => [`正在下载新版，${t.part}%`, ['取消', false]],
  ready: () => (MAC ? ['新版下好了。撕啦会先退出，把新图标拖进“应用程序”，选“替换”，再打开。', ['开始', true], ['以后再说', false]] : ['新版下好了。撕啦会关一下，装好自己打开。', ['现在装', true], ['以后再说', false]]),
  broke: () => ['新版没下载成，可以去网页上下载。', ['打开网页', true], ['算了', false]],
  stuck: () => ['系统没让它自动打开。去“登录项”里把撕啦加上就行。', ['去设置', () => sila.call('loginSettings')], ['算了', () => {}]],
};
let stuck = false; // 自动打开没设成
let tipLook = '';
/** 纸顶上的一句话 */
function paintTip() {
  const t = stuck ? { kind: 'stuck' } : tip;
  const look = JSON.stringify(t && [t.kind, t.n, t.why, t.version, t.part]);
  if (look === tipLook) return;
  tipLook = look;
  const box = $('#tip');
  box.hidden = !t;
  if (!t) return;
  const [text, ...acts] = TIPS[t.kind](t);
  box.querySelector('p').textContent = text;
  box.querySelector('.acts').replaceChildren(...acts.map(([label, what]) => {
    const b = el('button', '', label);
    b.onclick = async () => {
      if (typeof what === 'function') { what(); stuck = false; } else {
        tip = null;
        stuck = !(await sila.call('answer', t.kind, what));
      }
      paint();
    };
    return b;
  }));
}

let painted = false;
function paint() {
  if (tearing || sorting) return;
  const now = Date.now();
  const todo = undone();
  const over = finished();
  const closed = peek && !open;
  const left = todo.length - settling.size;
  const next = closed && todo.find((n) => !settling.has(n.id)); // 收着的时候，日期的位置写下一件事
  $('#day').textContent = next ? `${next.due && dayDiff(next.due, now) === 0 ? `${hhmm(next.due)}　` : ''}${shown(next)}` : today(now);
  if (closed && tip?.kind === 'evening' && !next?.ringing) $('#day').textContent = '没办完的，挪到明天？';
  $('#left').textContent = left ? `${closed ? '' : '还剩 '}${left} 件` : '都办完了';
  lift.classList.toggle('alarm', !!next?.ringing || (closed && tip?.kind === 'evening'));

  const els = [...rows.children, ...items.children];
  const have = new Map(els.map((r) => [r.dataset.id, r]));
  const y = (e) => e.getBoundingClientRect().top;
  const doneWas = y(done.hidden ? $('#foot') : done);
  const first = done.hidden;
  const before = new Map([...els, newRow].map((e) => [e, y(e)]));
  for (const e of [...before.keys(), done]) { e.slide?.cancel(); e.slide = null; e.style.transform = ''; }

  lift.classList.toggle('peek', closed);
  paintTip();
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

  if (painted && !closed && !calm.matches) { // 换了位置就滑过去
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
  const h = lift.offsetHeight + M * 2 + 6;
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
const busy = () => tearing || sorting || settling.size || editing || writing() || pulled || !!rows.querySelector('.chips') || Date.now() < greet;
function spread(on) {
  clearTimeout(closeTimer);
  if (on) { if (!open) { open = true; if (peek) paint(); } return; }
  const close = () => {
    if (hover || !open) return;
    if (busy()) { closeTimer = setTimeout(close, 500); return; } // 手上还有事，等办完再收
    open = false;
    if (peek) paint();
  };
  closeTimer = setTimeout(close, 500);
}
let intent;
lift.addEventListener('mouseenter', () => { hover = true; clearTimeout(closeTimer); clearTimeout(intent); intent = setTimeout(() => { if (hover) spread(true); }, open ? 0 : 130); }); // 只是路过就不展开
document.addEventListener('mouseleave', () => { hover = false; spread(false); });
lift.addEventListener('mouseleave', () => { hover = false; spread(false); });

// ── 写 ──
const textOf = (e) => e.innerText.replace(/\u00a0/g, ' ').replace(/\n+$/, '').trim();
const caretEnd = (e) => { e.focus(); const s = getSelection(); s.selectAllChildren(e); s.collapseToEnd(); };
const typing = (e) => e.isComposing || e.keyCode === 229;
function timeOf(text, old) {
  const r = parseTime(text);
  if (old?.dueMode === 'manual') return {};
  if (r && r.phrase !== old?.timePhrase) return { due: r.due, repeat: r.repeat, timePhrase: r.phrase, dueMode: 'auto' };
  if (!r && old?.timePhrase && !text.includes(old.timePhrase.split('…')[0])) return { due: null, repeat: null, timePhrase: null, dueMode: 'auto' };
  return {};
}
write.addEventListener('input', () => {
  const r = parseTime(textOf(write));
  heard.textContent = r ? (r.repeat ? formatRepeat(r.repeat) : formatDue(r.due)) : '';
  if (!textOf(write)) write.replaceChildren();
  undo.hidden = true;
});
async function commit() {
  const text = textOf(write);
  if (!text) return;
  write.replaceChildren();
  heard.textContent = '';
  const n = await sila.call('add', { text, ...timeOf(text) });
  notes.set(n.id, n);
  paint();
  rows.querySelector(`[data-id="${n.id}"]`)?.scrollIntoView({ block: 'nearest' });
}
write.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !typing(e)) { e.preventDefault(); commit(); } });
write.addEventListener('blur', () => { commit(); spread(false); });
newRow.addEventListener('mousedown', (e) => { if (e.target !== write && e.target !== undo) { e.preventDefault(); caretEnd(write); } });

function edit(row) {
  if (editing === row) return;
  const n = notes.get(row.dataset.id);
  if (!n) return;
  editing = row;
  row.look = null;
  const txt = row.querySelector('.txt');
  txt.textContent = n.text;
  txt.contentEditable = 'plaintext-only';
  caretEnd(txt);
  const done = (keep) => {
    if (editing !== row) return;
    editing = null;
    row.look = null;
    txt.onblur = txt.onkeydown = null;
    const text = textOf(txt);
    txt.removeAttribute('contenteditable');
    getSelection().removeAllRanges();
    if (keep && !text) { notes.delete(n.id); sila.call('drop', n.id); } else if (keep && text !== n.text) {
      const patch = { text, ...timeOf(text, n) };
      Object.assign(notes.get(n.id) ?? n, patch);
      sila.call('update', n.id, patch);
    }
    paint();
    spread(false);
  };
  txt.onblur = () => done(true);
  txt.onkeydown = (e) => {
    if (typing(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(true); write.focus(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
  };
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
  chips(row, [['知道了', 'ok'], ['10 分钟后', 10], ['1 小时后', 60], ['明早', 'morning']].map(([label, c]) => [label, () => sila.call('snooze', id, c)]));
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
    ...(n.due ? [['不提醒', () => set(null)]] : []),
  ]);
  const input = el('input');
  input.type = 'datetime-local';
  input.setAttribute('aria-label', '自己定时间');
  input.value = toField(n.due ?? dayAt(now, 1, 9));
  const ok = el('button', '', '定好');
  ok.onclick = () => { const t = fromField(input.value); if (t > Date.now()) set(t); else input.focus(); };
  box.append(input, ok);
  box.firstChild.focus();
  box.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeChips(row); } };
  row.scrollIntoView({ block: 'nearest' });
}

// ── 按住一行上下拖，换先后 ──
rows.addEventListener('pointerdown', (e) => {
  const row = e.target.closest('.row');
  if (e.button !== 0 || !row || editing === row || row.classList.contains('ticked') || e.target.closest('button, input, .chips')) return;
  const y0 = e.clientY;
  const scroll0 = rows.scrollTop;
  let y = y0;
  let list; let tops; let highs; let from; let to; let edge;
  const place = () => {
    const d = y - y0 + rows.scrollTop - scroll0;
    const head = tops[from] + d;
    const tail = head + highs[from];
    to = from;
    list.forEach((r, i) => {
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
    list = [...rows.children];
    tops = list.map((r) => r.offsetTop);
    highs = list.map((r) => r.offsetHeight);
    from = to = list.indexOf(row);
    sorting = row;
    lift.classList.add('sorting');
    row.classList.add('held');
    edge = setInterval(() => { // 拖到头了，跟着滚
      const b = rows.getBoundingClientRect();
      const step = y < b.top + 24 ? -6 : y > b.bottom - 24 ? 6 : 0;
      if (step && rows.scrollHeight > rows.clientHeight) { rows.scrollTop += step; place(); }
    }, 16);
  };
  const move = (ev) => {
    y = ev.clientY;
    if (!sorting && Math.abs(y - y0) < 5) return;
    if (!sorting) begin();
    place();
  };
  const up = () => {
    for (const [t, f] of [['pointermove', move], ['pointerup', up], ['pointercancel', up]]) window.removeEventListener(t, f);
    if (!sorting) { edit(row); return; }
    clearInterval(edge);
    sorting = null;
    list.splice(from, 1);
    list.splice(to, 0, row);
    if (to !== from) {
      const ids = list.map((r) => r.dataset.id);
      ids.forEach((id, i) => { const n = notes.get(id); if (n) n.order = i; });
      sila.call('reorder', ids);
    }
    paint();
    lift.classList.remove('sorting');
    row.classList.remove('held');
  };
  for (const [t, f] of [['pointermove', move], ['pointerup', up], ['pointercancel', up]]) window.addEventListener(t, f);
});

// ── 扯：办完的那半截整片下来 ──
const frames = (k) => new Promise((r) => { const f = () => (k-- > 0 ? requestAnimationFrame(f) : r()); f(); });
async function prime() {
  done.classList.add('posing');
  await frames(2);
  const b = done.getBoundingClientRect();
  hinge = b.y - lift.getBoundingClientRect().y;
  const css = getComputedStyle(done);
  return sila.call('prime', { x: b.x, y: b.y, w: b.width, h: b.height, edge: cut, back: css.getPropertyValue('--back').trim(), fiber: css.getPropertyValue('--fiber').trim() });
}
/** 刚打的勾先挪下来，再一起扯 */
function gather() {
  if (document.activeElement !== document.body) document.activeElement.blur();
  clearTimeout(settleTimer);
  if (settling.size) { settling.clear(); paint(); }
  for (const e of [done, ...items.children]) { e.slide?.cancel(); e.slide = null; }
  tearing = true;
}
function letGo() { tearing = false; done.classList.remove('posing', 'lifted'); lift.classList.remove('lifting'); paint(); }
done.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || tearing) return;
  const start = { x: e.screenX, y: e.screenY };
  if (!e.target.closest('button:enabled')) { grab(e, start); return; }
  // 按在框或字上：原地松手算点它，挪开了算扯纸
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
  lift.style.translate = `${data[0].toFixed(2)}px ${data[1].toFixed(2)}px`;
  lift.style.rotate = `${data[2].toFixed(5)}rad`;
};
let undoTimer;
let batch = null;
sila.on('tear', (what, torn) => {
  if (!tearing) return;
  if (what === 'lifted') { // 下半截离开了，底下那截边跟上来，贴着剩下的纸
    done.classList.add('lifted');
    lift.style.setProperty('--up', `${14 - done.offsetHeight}px`);
    lift.classList.add('lifting');
  }
  if (what === 'healed') letGo();
  if (what === 'off') {
    for (const n of [...notes.values()]) if (n.status === 'done') notes.delete(n.id);
    done.classList.remove('taped');
    batch = torn;
    undo.hidden = false;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => { undo.hidden = true; }, 20_000);
    letGo();
  }
});
undo.onclick = () => { undo.hidden = true; sila.call('restoreBatch', batch); };
rest.onclick = () => { all = !all; paint(); if (!all) items.scrollTop = 0; };

// ── 主进程来的消息 ──
sila.on('notes', (list, off, say) => {
  notes = new Map(list.map((n) => [n.id, n]));
  torn = off;
  tip = say;
  paint();
});
sila.on('taped', () => { // 整片从下面推上来，贴两截胶带
  undo.hidden = true;
  done.classList.add('taped');
  setTimeout(() => { if (!done.hidden && !calm.matches) { done.slide?.cancel(); done.slide = done.animate([{ transform: 'translateY(30px) rotate(1.2deg)' }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.3,1)' }); } }, 45);
});
sila.on('ring', (id, loud) => {
  spread(true);
  const row = rows.querySelector(`[data-id="${id}"]`);
  row?.scrollIntoView({ block: 'nearest' });
  lift.animate([{ transform: 'none' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }], { duration: 420, easing: 'ease-out' });
  if (loud) chime();
});
sila.on('open', () => spread(true));
sila.on('write', () => { spread(true); caretEnd(write); });
sila.on('paper', paper);
sila.on('zone', (id) => { setZone(id); for (const r of rows.querySelectorAll('.chips')) closeChips(r.closest('.row')); paint(); });
sila.on('sound', (on) => { sound = on; });
const act = {
  tick, edit, remind: pickTime, tear: autoTear,
  peek() { peek = !peek; sila.call('peek', peek); paint(); spread(hover); },
};
sila.on('do', (what, id) => act[what]?.(id && rows.querySelector(`[data-id="${id}"]`)));

window.addEventListener('contextmenu', (e) => { e.preventDefault(); sila.call('menu', e.target.closest('[data-id]')?.dataset.id ?? null); });
$('#more').onclick = () => sila.call('menu', null);
window.addEventListener('keydown', (e) => {
  if (typing(e)) return;
  if (e.key === 'Escape') { if (textOf(write)) { write.replaceChildren(); heard.textContent = ''; } else sila.call('hide'); }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !editing && !textOf(write) && !tearing) { e.preventDefault(); clearTimeout(settleTimer); settling.clear(); undo.hidden = true; sila.call('undo'); }
  const row = e.target.closest?.('#rows .row');
  if (e.altKey && row && !editing && ['ArrowUp', 'ArrowDown'].includes(e.key)) { // 键盘也能换先后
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

// 按住最上面那条拖动整张纸
$('header').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button')) return;
  const node = e.currentTarget;
  node.setPointerCapture(e.pointerId);
  const at = (ev) => ({ x: ev.screenX, y: ev.screenY });
  sila.send('dragStart', at(e));
  const move = (ev) => sila.send('drag', at(ev));
  node.addEventListener('pointermove', move);
  node.addEventListener('lostpointercapture', () => { node.removeEventListener('pointermove', move); sila.send('dragEnd'); }, { once: true });
});

// 纸外面那圈透明的地方，让鼠标点得穿过去
let through = false;
window.addEventListener('mousemove', (e) => {
  if (e.buttons) return;
  const want = !document.elementsFromPoint(e.clientX, e.clientY).some((x) => x.closest('#sheet, #tab, .scrap, #whole'));
  if (want !== through) { through = want; sila.send('through', want); }
});

setInterval(() => { if (!busy()) paint(); }, 30_000);
paint();
