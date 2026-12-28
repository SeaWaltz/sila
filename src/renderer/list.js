import { formatDue, hhmm, setZone, today, zoneId } from '../shared/time.js';
import { zoneChoices, zoneName, zoneOffset } from '../shared/zones.js';
import { tearEdge } from '../shared/tearpath.js';
import { homeOf, inOrder } from '../shared/pages.js';
import { again, aiSet, filling, writing } from './ai.js';
import { counted } from './count.js';
import { h } from './h.js';
import { linked } from './links.js';

const { sila } = window;
const MAC = sila.platform === 'darwin';
document.body.classList.toggle('mac', MAC);
const main = document.querySelector('main');
const search = document.querySelector('input');
const tabs = [...document.querySelectorAll('nav button')];
let view = new URLSearchParams(location.search).get('view') ?? 'torn';
let data = await sila.call('boot');
const own = zoneId(); // 电脑自己的时区
setZone(data.settings.zone);
const scale = () => { document.documentElement.style.zoom = data.zoom; };
scale();
let hotkeyError = '';
let only = null; // 统计里只看哪张纸
let drawn = false; // 这回翻到统计，正字已经画过了
const pages = () => inOrder(data.notes.filter((n) => n.status === 'page'));
/** 这件事写在哪张纸上：[纸色, 有好几张时那张的名字] */
function paperOf(n) { const list = pages(); const p = list.find((x) => x.id === homeOf(n, list)); return [p?.paper ?? data.settings.paper, list.length > 1 ? p.text : '']; }

const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 12.2l4.3 5.2L21.5 3.6"/></svg>';

/** 撕下来的一片纸，上下都是毛边，旁边是能拿它怎么办 */
function scrap(inside, seed, acts, paper, label = '', tilt = 1) {
  const edge = (k) => tearEdge(k, 100, 1.4, 1.5);
  const top = edge(seed).map(([x, y]) => `${x}% ${(1.6 + y).toFixed(1)}px`);
  const low = edge(seed + 7).map(([x, y]) => `${x}% calc(100% - ${(1.6 + y).toFixed(1)}px)`).reverse();
  inside.classList.add('grain');
  inside.style.clipPath = `polygon(${[...top, ...low].join(',')})`;
  const bit = h('div', { className: 'bit' }, inside);
  bit.dataset.paper = paper;
  bit.style.setProperty('--tilt', `${(((seed % 13) - 6) / 9) * tilt}deg`);
  return h('div', { className: 'strip' }, bit, h('div', { className: 'side' }, label && h('span', {}, label), ...acts.map((a) => (Array.isArray(a) ? h('button', { className: 'link', onclick: a[1] }, a[0]) : a))));
}
/** 几件事摆在一片上。done：都是办完的 */
function piece(list, { done, acts, label }) {
  const [paper, name] = paperOf(list[0]);
  const inside = h('div', {}, ...list.map((n) => {
    const line = h('div', { className: done ? 'line done' : 'line' }, h('span', { className: 'txt' }, h('span', { className: 'ink' }, ...linked(n.text)), ...(n.steps ?? []).map((s) => h('span', { className: s.done ? 'sub did' : 'sub' }, h('span', { className: 'ink' }, ...linked(s.text))))),
      done && h('button', { className: 'link', onclick: () => sila.call('back', n.id), 'aria-label': `还没办完：${n.text}` }, '还没办完'));
    if (done) line.insertAdjacentHTML('afterbegin', TICK);
    return line;
  }));
  return scrap(inside, list[0].tape || 5, acts, paper, [label, name].filter(Boolean).join('　'), list.length > 4 ? 0.5 : 1);
}

function paint() {
  const q = search.value.trim().toLowerCase();
  const hit = (n) => !q || [n, ...(n.steps ?? [])].some((x) => x.text.toLowerCase().includes(q));
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.view === view));
  search.style.visibility = view === 'torn' ? '' : 'hidden';
  const scroll = main.scrollTop;
  const at = main.contains(document.activeElement) && document.activeElement.dataset.day; // 键盘正停在哪天的纸条上
  main.replaceChildren();
  if (view === 'settings') { main.append(settings()); main.scrollTop = scroll; return; }
  if (view === 'count') {
    main.append(...counted(data, { only, draw: !drawn, pages: pages(), base: pages().length > 1 ? 'white' : data.paper, piece: scrap, call: sila.call, paint, pick: (id) => { only = id; drawn = false; paint(); } }));
    drawn = true;
    main.scrollTop = scroll;
    if (at) main.querySelector(`[data-day="${at}"]`)?.focus({ preventScroll: true });
    return;
  }
  const waiting = data.notes.filter((n) => n.status === 'waiting' && hit(n)).sort((a, b) => a.due - b.due);
  const torn = data.notes.filter((n) => n.status === 'torn' && hit(n)).sort((a, b) => b.tornAt - a.tornAt);
  const pieces = new Map(); // 一起撕的放在一片上
  for (const n of torn) if (!n.dropped) { const k = n.batch ?? n.id; pieces.set(k, [...(pieces.get(k) ?? []), n]); }
  let day = '';
  for (const [batch, list] of pieces) {
    const [d, t] = formatDue(list[0].tornAt).split(' ');
    if (d !== day) main.append(h('h2', {}, `${(day = d)}撕的`));
    list.sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
    main.append(piece(list, { done: true, label: t, acts: [
      list[0].batch ? ['整片粘回来', () => sila.call('restoreBatch', batch)] : ['粘回来', () => sila.call('back', list[0].id)],
      ['扔掉', () => sila.call('erase', list.map((n) => n.id))],
    ] }));
  }
  for (const [title, own] of [['没办，不要了的', false], ['理成几件的原话', true]]) {
    const dropped = torn.filter((n) => n.dropped && (n.dropped === 'split') === own);
    if (dropped.length) main.append(h('h2', {}, title), ...dropped.map((n) => piece([n], { label: formatDue(n.tornAt).split(' ')[0], acts: [['拿回来', () => sila.call('back', n.id)], ['扔掉', () => sila.call('erase', [n.id])]] })));
  }
  if (waiting.length) main.append(h('h2', {}, '到时候自己回来'), ...waiting.map((n) => piece([n], { label: formatDue(n.due), acts: [['以后都不用了', () => sila.call('drop', n.id)]] })));
  if (!waiting.length && !torn.length) main.append(h('p', { className: 'empty' }, q ? `没有写着「${search.value.trim()}」的` : '办完的整片撕下来，会在这里留 30 天，随时能粘回来。'));
  else if (torn.length && !q) main.append(h('div', { className: 'tail' }, '撕掉的留 30 天', h('button', { className: 'link', onclick: () => sila.call('emptyTorn') }, '现在清空')));
  main.scrollTop = scroll;
}

const show = (at, block = 'center') => { if (at) document.getElementById(at)?.scrollIntoView({ block }); };
const pretty = (k) => (MAC
  ? k.replace('Control', '⌃').replace('Alt', '⌥').replace('Shift', '⇧').replace('Command', '⌘').replaceAll('+', '')
  : k.replace('Control', 'Ctrl').replace('Super', 'Win').replaceAll('+', ' + '));

// ── 手机也提醒 ──
const PHONE = {
  reminders: {
    intro: '用的是苹果自带的“提醒事项”。iPhone 和这台 Mac 登录同一个 Apple 账户就行，内容只经过你自己的 iCloud。手机上删掉过“提醒事项”的，先去 App Store 装回来。',
    on: '写了时间的事会放进“提醒事项”的“撕啦”列表，电脑关着手机也会响。在手机上打勾，这边也会勾掉。',
    quiet: () => [
      '没有“撕啦”列表：设置 → 你的名字 → iCloud，打开“提醒事项”。',
      '没弹出来：设置 → 通知 → 提醒事项，打开通知。专注模式开着也会挡住。',
      data.settings.alarm
        ? '弹出来了，没像闹钟那样响：手机要 iOS 26.2 或更新，再到 设置 → App → 提醒事项，打开“闹钟”。有几台苹果设备的，只有“查找”里代表你位置的那台会响。'
        : '弹出来了，没声音：关掉静音。再到 设置 → 声音与触感，调大铃声，看“提醒事项”选的是不是“无”。',
      `时间不对：手机的时区要和撕啦一样，撕啦现在按${zoneName(zoneId())}时间。`,
    ],
    left: (n) => `手机上还有 ${n} 条没拿掉，到点还会响。到“提醒事项”的“撕啦”列表里删掉就行。`,
    wait: '系统会问一句，点“允许”。',
    why: {
      access: ['系统没让撕啦用“提醒事项”。去“隐私与安全性”的“提醒事项”里打开撕啦，再回来打开这里。', ['去系统设置', 'access']],
      ask: ['还没点“允许”，手机现在不会响。', ['再问一次', null]],
      nocloud: ['这台 Mac 的“提醒事项”没连上 iCloud，手机收不到。在系统设置里点你的名字 → iCloud，打开“提醒事项”。', ['去系统设置', 'account']],
      offline: ['“提醒事项”没有回应，过一会儿会自己再试。'],
    },
  },
  calendar: {
    intro: '用的是 iPhone 自带的“日历”，手机上不用装别的，内容只经过你自己的 iCloud。',
    on: '写了时间的事会放进手机“日历”里的“撕啦”，电脑关着手机也会响。打勾、改时间还是在电脑上。',
    quiet: () => [
      '没有“撕啦”日历：设置 → 你的名字 → iCloud，打开“日历”。',
      '没弹出来：设置 → 通知 → 日历，打开通知。专注模式开着也会挡住。',
      '弹出来了，没声音：关掉静音。再到 设置 → 声音与触感，调大铃声，看“日历”选的是不是“无”。',
    ],
    left: (n) => `手机上还有 ${n} 条没拿掉，到点还会响。到“日历”里把“撕啦”删掉就行。`,
    wait: '正在连苹果的服务器。',
    why: {
      shape: ['这不像 App 专用密码。它是四组小写字母，像 abcd-efgh-ijkl-mnop。别填 Apple 账户本身的密码。'],
      auth: ['账户或密码不对。用手机号当账户的，换成账户里的邮箱试试；还不行就重新生成一个密码。'],
      nocloud: ['这个账户没有 iCloud 日历。先在手机上打开：设置 → 你的名字 → iCloud → 日历。'],
      offline: ['连不上苹果的服务器，看看网络，过一会儿再试。'],
    },
  },
};
const ph = { form: null, busy: false, error: '', left: 0 };
async function phoneOn(...args) {
  Object.assign(ph, { busy: true, error: '', left: 0 });
  paint();
  const { error } = await sila.call('phoneOn', ...args);
  Object.assign(ph, { busy: false, error: error ?? '' });
  if (!error) ph.form = null;
  else if (ph.form?.contains(document.activeElement)) document.activeElement.blur(); // 先把哪儿不对写出来
  await load();
  if (error) again(ph.form?.querySelector('[type=password]'));
}
/** 只有 Windows 要填：苹果不让别的电脑直接用“提醒事项” */
function phoneForm() {
  const field = (label, props) => { const i = h('input', { spellcheck: false, autocomplete: 'off', ...props }); return [i, h('label', {}, label, i)]; };
  const [user, userRow] = field('Apple 账户', { type: 'text', placeholder: '登录 iCloud 的邮箱' });
  const [pass, passRow] = field('App 专用密码', { type: 'password', placeholder: 'abcd-efgh-ijkl-mnop' });
  const form = h('form', { className: 'steps' },
    h('ol', {},
      h('li', {}, '打开苹果的账户网页，登录后点“App 专用密码”，生成一个，名字写“撕啦”。', h('p', {}, '这不是你 Apple 账户的密码，只给撕啦用，随时能在同一个网页上作废。它加密存在这台电脑上，只会发给苹果。'), h('div', { className: 'btns' }, h('button', { type: 'button', className: 'btn', onclick: () => sila.call('phonePage', 'password') }, '打开账户网页'))),
      h('li', {}, '把它和你的 Apple 账户填到这里。', userRow, passRow, h('div', { className: 'btns' }, h('button', { className: 'btn go' }, '连上')))),
);
  form.onsubmit = (e) => { e.preventDefault(); if (!ph.busy) phoneOn(user.value, pass.value); };
  return form;
}
function phoneSet() {
  const p = data.phone;
  const t = PHONE[p.way];
  const code = ph.error || p.fail;
  const [why, fix] = (code && (t.why[code] ?? t.why.offline)) || [];
  const flip = async () => {
    if (ph.busy) return;
    if (p.on) { const { left } = await sila.call('phoneOff'); Object.assign(ph, { error: '', left, form: null }); await load(); } else if (p.way === 'reminders') phoneOn();
    else { ph.form = ph.form ? null : phoneForm(); ph.error = ''; paint(); show('phone', 'start'); ph.form?.querySelector('input').focus({ preventScroll: true }); }
  };
  return h('div', { className: 'set phone', id: 'phone' },
    h('div', {}, '到点时 iPhone 也响',
      h('p', {}, p.on ? t.on : t.intro),
      p.on && data.settings.dataDir && h('p', {}, '几台电脑一起用的，只在一台上打开，免得手机响两遍。'),
      !ph.form && ph.busy && h('p', { role: 'status' }, t.wait),
      !ph.form && !ph.busy && why && h('p', { className: 'bad', role: 'alert' }, why),
      ph.left > 0 && h('p', { className: 'bad', role: 'alert' }, t.left(ph.left)),
      p.on && !why && p.trial && h('p', { role: 'status' }, p.tried ? `手机刚才 ${hhmm(p.trial)} 应该响过了。没响的话，在手机上看看：` : `手机 ${hhmm(p.trial)} 会响一下。没响的话，在手机上看看：`),
      p.on && !why && p.trial && h('ul', {}, ...t.quiet().map((x) => h('li', {}, x))),
      p.on && !why && !p.trial && p.at && h('p', {}, `${p.way === 'calendar' ? `账户 ${p.who}，` : ''}${formatDue(p.at)} 同步过。`),
      !ph.busy && (p.on || fix) && h('div', { className: 'btns' },
        fix && h('button', { className: 'btn', onclick: () => (fix[1] ? sila.call('phonePage', fix[1]) : phoneOn()) }, fix[0]),
        p.on && p.way === 'calendar' && p.fail === 'auth' && !ph.form && h('button', { className: 'btn', onclick: () => { ph.form = phoneForm(); paint(); } }, '重新填密码'),
        p.on && !why && h('button', { className: 'btn', onclick: async () => { await sila.call('phoneTrial'); await load(); } }, '让手机响一下试试')),
      ph.form,
      ph.form && ph.busy && h('p', { className: 'under', role: 'status' }, t.wait),
      ph.form && !ph.busy && ph.error && h('p', { className: 'under bad', role: 'alert' }, why)),
    h('button', { className: 'switch', role: 'switch', 'aria-checked': String(p.on), 'aria-label': '到点时 iPhone 也响', 'aria-busy': String(ph.busy), onclick: flip }));
}

const WEAK = { none: '这台 Mac 的系统设不了，手机上只弹通知。把 macOS 更新到最新再试。', fail: '刚才没设成，手机上可能只弹通知。关掉再打开试试。' };
function alarmSet(toggle) {
  const { on, way, weak } = data.phone;
  if (!on || way !== 'reminders') return null;
  const row = toggle('alarm', '像闹钟一样响', '手机静音也响，一直响到你关掉。手机第一次会问能不能用闹钟，点“允许”。关掉这里，就只弹通知。', data.settings.alarm);
  row.id = 'alarm';
  if (data.settings.alarm && weak) row.firstChild.append(h('p', { className: 'bad', role: 'alert' }, WEAK[weak]));
  return row;
}

// ── 时区 ──
let zones = null; // 四百来个，用到才算
function zoneSet(set) {
  const { zone } = data.settings;
  const pick = h('select', { 'aria-label': '时区' }, h('option', { value: '' }, `跟着电脑（${zoneName(own)}）`));
  zones ??= zoneChoices();
  for (const [label, list] of zones) pick.append(h('optgroup', { label }, ...list.map(([value, text]) => h('option', { value }, text))));
  pick.value = zone ?? '';
  pick.onchange = () => set('zone', pick.value || null);
  return h('div', { className: 'set' }, h('div', {}, '时区',
    h('p', {}, '写的时间、到点提醒都按它算。换了以后，写好的事写的几点还是几点。'),
    h('p', { className: 'now' }, nowLine())), pick);
}
const nowLine = () => { const t = Date.now(); return `${zoneName(zoneId())}现在是 ${today(t).replace('　', ' ')} ${hhmm(t)}（${zoneOffset(zoneId(), t)}）`; };
setInterval(() => { const p = document.querySelector('.now'); if (p && p.textContent !== nowLine()) p.textContent = nowLine(); }, 1000);

// ── 更新 ──
function updateSet(toggle) {
  const u = data.update;
  const [text, label, go] = u.phase === 'asking' ? ['正在看有没有新版。']
    : u.phase === 'getting' ? [`正在下载 ${u.version}，${u.part}%`, '取消', ['getting', false]]
    : u.phase === 'ready' ? [MAC ? `${u.version} 下好了。撕啦会先退出，把新图标拖进“应用程序”，选“替换”，再打开。` : `${u.version} 下好了。撕啦会关一下，装好自己打开。`, MAC ? '开始' : '现在装', ['ready', true]]
    : u.phase === 'broke' ? ['新版没下载成，可以去网页上下载。', '打开网页', ['broke', true]]
    : u.version ? [`有新版 ${u.version} 了，现在是 ${data.version}。`, u.self ? '更新' : '去网页下载', ['update', true]]
    : u.fail ? ['连不上 GitHub，过一会儿会自己再试。', '现在看看']
    : [u.at ? `已经是最新的，${formatDue(u.at)} 看过。` : '还没看过。', '现在看看'];
  const row = toggle('updates', '有新版就告诉我', '每天去 GitHub 看一次。只问最新版是多少，不传别的。', data.settings.updates);
  row.id = 'update';
  row.classList.add('top');
  row.firstChild.append(h('p', { role: 'status' }, text), h('div', { className: 'btns' },
    label && h('button', { className: 'btn', onclick: async () => { await (go ? sila.call('answer', ...go) : sila.call('updateCheck')); load(); } }, label),
    u.version && u.phase === 'idle' && h('button', { className: 'btn', onclick: () => sila.call('updatePage') }, '看看改了什么')));
  return row;
}

// ── 备份 ──
const SOME = 12;
function backupSet() {
  const { missing } = data;
  const take = (list) => () => sila.call('recover', list.map((n) => n.id));
  return h('div', { className: 'set', id: 'backup' }, h('div', {}, '自动备份',
    h('p', {}, '写的东西每天留一份，最近 14 天的都在，只放在这台电脑上。'),
    h('p', {}, missing.length ? `备份里有 ${missing.length} 件，现在找不到了：` : '对过了，一件都没少。'),
    missing.length > 0 && h('ul', { className: 'gone' }, ...missing.slice(0, SOME).map((n) => h('li', {}, h('span', {}, n.text), h('button', { className: 'link', 'aria-label': `拿回来：${n.text}`, onclick: take([n]) }, '拿回来'))),
      missing.length > SOME && h('li', {}, `另外 ${missing.length - SOME} 件`)),
    missing.length > 1 && h('div', { className: 'btns' }, h('button', { className: 'btn', onclick: take(missing) }, '都拿回来'))));
}

function settings() {
  const s = data.settings;
  const set = async (k, v) => { const r = await sila.call('set', k, v); await load(); return r; };
  const toggle = (key, title, note, on) => h('div', { className: 'set' }, h('div', {}, title, note && h('p', {}, note)),
    h('button', { className: 'switch', role: 'switch', 'aria-checked': String(on), 'aria-label': title, onclick: () => set(key, !on) }));

  const key = h('button', { className: 'btn key', 'aria-label': '改快捷键' }, pretty(s.hotkey));
  key.onclick = () => {
    key.classList.add('rec');
    key.textContent = '按下新的组合';
    const stop = () => { window.removeEventListener('keydown', onKey, true); key.onblur = null; paint(); };
    async function onKey(e) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return stop();
      const name = /^Key(.)$/.exec(e.code)?.[1] ?? /^Digit(.)$/.exec(e.code)?.[1] ?? (/^F\d+$/.test(e.code) ? e.code : e.code === 'Space' ? 'Space' : null);
      const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && (MAC ? 'Command' : 'Super')].filter(Boolean);
      if (!name || !mods.some((m) => m !== 'Shift')) return;
      window.removeEventListener('keydown', onKey, true);
      key.onblur = null;
      const r = await sila.call('set', 'hotkey', [...mods, name].join('+'));
      hotkeyError = r.error ?? '';
      await load();
    }
    key.onblur = stop;
    window.addEventListener('keydown', onKey, true);
  };
  const papers = h('div', { className: 'papers', role: 'radiogroup', 'aria-label': '纸色' }, ...data.papers.map(([name, label]) => {
    const b = h('button', { className: 'grain', role: 'radio', title: label, 'aria-label': label, 'aria-checked': String(data.paper === name), onclick: async () => { await sila.call('pagePaper', data.page, name); load(); } });
    b.dataset.paper = name;
    return b;
  }));
  const sizes = h('div', { className: 'sizes', role: 'radiogroup', 'aria-label': '字的大小' }, ...data.sizes.map(([name, label, z]) => {
    const b = h('button', { role: 'radio', title: label, 'aria-label': label, 'aria-checked': String(s.size === name), onclick: () => set('size', name) }, '字');
    b.style.fontSize = `${(15 * z ** 1.6).toFixed(1)}px`; // 差别画得比实际大一点，才看得出哪个是哪个
    return b;
  }));
  const bad = hotkeyError || (data.hotkeyOk ? '' : '这个组合被别的软件占用了，现在按了没反应，换一个吧');
  return h('div', { className: 'settings' },
    h('div', { className: 'set' }, h('div', {}, '随时写一件', h('p', { className: bad ? 'bad' : '' }, bad || '在任何软件里按下它，直接开始写；再按一次收起来。')), key),
    h('div', { className: 'set' }, h('div', {}, '纸色', pages().length > 1 && h('p', {}, `这是“${pages().find((p) => p.id === data.page)?.text ?? ''}”那张的。别的，在纸顶的标签上点右键换。`)), papers),
    h('div', { className: 'set' }, h('div', {}, '字的大小', h('p', {}, `整张纸跟着变。在纸上按 ${MAC ? '⌘' : 'Ctrl'} 和加号、减号也行。`)), sizes),
    zoneSet(set),
    toggle('openAtLogin', '开机就启动', '不开着它，到点就没法叫你。', data.openAtLogin),
    phoneSet(),
    alarmSet(toggle),
    aiSet(data, { call: sila.call, paint, load }),
    toggle('onTop', '总在最前', '不会被别的窗口盖住。', s.onTop),
    toggle('morning', '每天早上说一声', '早上 9 点后，告诉你还有几件没办、最旧的是哪件。', s.morning),
    toggle('evening', '傍晚清一次', '下午 6 点后，问你没写时间的事要不要挪到明天。', s.evening),
    toggle('sound', '声音', '打勾、撕纸和到点的声音。', s.sound),
    h('div', { className: 'set' }, h('div', {}, '几台电脑一起用',
      h('p', {}, '每台电脑都选同一个网盘文件夹（iCloud、OneDrive、坚果云都行），内容就会互相同步。'),
      h('p', { className: data.problem ? 'bad' : '' }, data.problem ?? `现在存在：${data.dir}`),
      h('div', { className: 'btns' },
        h('button', { className: 'btn', onclick: async () => { await sila.call('pickDir'); load(); } }, '选网盘文件夹'),
        s.dataDir && h('button', { className: 'btn', onclick: async () => { await sila.call('pickDir', true); load(); } }, '改回只存本机'),
        h('button', { className: 'btn', onclick: () => sila.call('revealDir') }, '打开这个文件夹')))),
    backupSet(),
    updateSet(toggle),
    h('p', { className: 'tail' }, `撕啦 ${data.version}`, h('span', {}, `原作者 ${data.author}`), h('button', { className: 'link', onclick: () => sila.call('home') }, '在 GitHub 上看')));
}

async function load() {
  data = await sila.call('all');
  setZone(data.settings.zone);
  scale();
  if ((view === 'settings' && filling()) || (view === 'count' && writing())) return; // 正在填、正在改，别打断
  if (view === 'settings' && ph.form?.contains(document.activeElement) && document.activeElement.matches('input') && !ph.busy) return;
  paint();
}
for (const t of tabs) t.onclick = () => { view = t.dataset.view; hotkeyError = ''; drawn = false; main.scrollTop = 0; paint(); };
search.oninput = paint;
window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); view = 'torn'; paint(); search.focus(); }
  if (e.key === 'Escape' && document.activeElement === search) { search.value = ''; paint(); }
});
sila.on('changed', load);
sila.on('view', (v, at) => { view = v; drawn = false; paint(); show(at); });
paint();
show(new URLSearchParams(location.search).get('at'));
