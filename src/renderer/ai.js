// 设置里“AI 帮忙”那一条：挑一家，填 API Key，连上。
import { h } from './h.js';
import { oops } from './oops.js';

const st = { form: null, busy: false, error: '', pick: 'zhipu' };
export const filling = () => !!st.form?.contains(document.activeElement) && document.activeElement.matches('input') && !st.busy;
/** 填错了：光标放回那一格，全选上，直接重填 */
export const again = (input) => { if (input?.isConnected) { input.focus({ preventScroll: true }); input.select(); } };

/** call：叫主进程做事。paint：只重画。load：重新要一遍数据再画 */
export function aiSet(data, { call, paint, load }) {
  const a = data.ai;
  const field = (label, props) => { const i = h('input', { type: 'text', spellcheck: false, autocomplete: 'off', ...props }); return [i, h('label', {}, label, i)]; };
  const connect = async (how) => {
    Object.assign(st, { busy: true, error: '' });
    paint();
    const { error = '' } = await call('aiOn', how).catch(() => ({ error: 'bad' }));
    Object.assign(st, { busy: false, error });
    if (!error) st.form = null;
    else if (st.form?.contains(document.activeElement)) document.activeElement.blur(); // 先把哪儿不对写出来
    await load();
    if (!error) document.getElementById('ai')?.scrollIntoView({ block: 'nearest' });
    return error;
  };
  function form(old = {}) {
    const s = a.services.find((x) => x.id === st.pick);
    const which = h('select', { 'aria-label': '用哪家的' }, ...a.services.map((x) => h('option', { value: x.id }, x.name)));
    which.value = st.pick;
    which.onchange = () => { st.pick = which.value; st.error = ''; st.form = form({ key: old.key }); paint(); st.form.querySelector('select').focus({ preventScroll: true }); };
    const [key, keyRow] = field('API Key', { type: 'password', placeholder: '拷过来的那一长串', value: old.key ?? '' });
    const [base, baseRow] = field('地址', { placeholder: 'https://…/v1', value: old.base ?? '' });
    const [model, modelRow] = field('模型', { placeholder: '不填就替你挑一个', value: old.model ?? '' });
    const other = s.id === 'other';
    const steps = [
      h('li', {}, '挑一家。', which, h('p', {}, s.note)),
      s.keys && h('li', {}, `登录${/^\w/.test(s.name) ? ' ' : ''}${s.name}，新建一个 API Key，拷下来。`, h('p', {}, '它像一串密码，让撕啦用你的账号去问。随时能在同一个网页上删掉。'), h('div', { className: 'btns' }, h('button', { type: 'button', className: 'btn', onclick: () => call('aiPage', s.id) }, '打开这个网页'))),
      h('li', {}, s.keyless ? '开着 Ollama，点“连上”。' : other ? '照那家的说明填。' : '粘到这里。', other && baseRow, !s.keyless && keyRow, other && modelRow, h('div', { className: 'btns' }, h('button', { className: 'btn go' }, st.busy ? '正在连…' : '连上'))),
    ].filter(Boolean);
    const f = h('form', { className: 'steps' }, h('ol', {}, ...steps));
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (st.busy) return;
      const error = await connect({ service: s.id, key: key.value, base: base.value, model: model.value });
      again({ auth: key, key, address: base, model }[error]);
    };
    return f;
  }
  const flip = async () => {
    if (st.busy) return;
    if (a.on) { await call('aiOff'); Object.assign(st, { form: null, error: '' }); await load(); return; }
    st.error = '';
    st.form = st.form ? null : form();
    paint();
    if (st.form) { document.getElementById('ai').scrollIntoView({ block: 'start' }); st.form.querySelector('select').focus({ preventScroll: true }); }
  };
  if (st.form) { st.form.querySelector('.go').textContent = st.busy ? '正在连…' : '连上'; st.form.querySelector('.go').disabled = st.busy; }
  const name = a.on ? a.name : a.services.find((x) => x.id === st.pick)?.name.replace('这台电脑上的 ', '').replace('别的', '');
  const gap = (s) => (/^\w/.test(s) ? ' ' : '') + s + (/\w$/.test(s) ? ' ' : '');
  const models = [...new Set([a.model, ...(a.models ?? [])])].filter(Boolean);
  let choose = null;
  if (a.on && models.length > 1) {
    choose = h('select', { 'aria-label': '用哪个模型', onchange: () => call('aiModel', choose.value) }, ...models.map((m) => h('option', { value: m }, m)));
    choose.value = a.model;
  }
  const local = a.service === 'ollama';
  return h('div', { className: 'set phone', id: 'ai' },
    h('div', {}, 'AI 帮忙',
      h('p', {}, a.on ? `连着${gap(name).trimEnd()}。右键点一件事，能“拆成几步”“理成几件”；统计里能“写成周报”。` : '一大段话理成几件，一件事拆成几步，这周办完的写成周报。用你自己的账号连一家；不连，纸上就没有这些。'),
      a.on && h('p', {}, local ? '字不出这台电脑。' : `只有你点的时候，才把那一段字发给${gap(name).trimEnd()}，别的都不发。`),
      choose && h('div', { className: 'btns' }, h('label', { className: 'which-model' }, '模型', choose)),
      st.form,
      st.form && !st.busy && st.error && h('p', { className: 'under bad', role: 'alert' }, oops(st.error, name)[0])),
    h('button', { className: 'switch', role: 'switch', 'aria-checked': String(a.on), 'aria-label': 'AI 帮忙', 'aria-busy': String(st.busy), onclick: flip }));
}

// ── 统计里的“写成周报” ──
let essay = null; // { page：哪张纸的, week：从几号起的那周, from：照着哪些写的, text, busy, error }
export const writing = () => !!essay?.node?.contains(document.activeElement);
/** 返回 { button, card }：旁边的按钮，写好的那片 */
export function weekly(data, { page, week, text, scrap, paper, call, paint }) {
  if (!data.ai.on) return {};
  const mine = essay && essay.page === page ? essay : null; // 又过了一周也还摆着，直到人说不要了
  const label = mine && mine.week !== week ? `${mine.week}那周的` : '';
  const write = async () => {
    const base = mine ? { page, week: mine.week, from: mine.from } : { page, week, from: text() };
    const it = (essay = { ...base, busy: true });
    paint();
    const { text: got, error } = await call('aiReport', base.from).catch(() => ({ error: 'bad' }));
    if (essay !== it) return;
    essay = { ...base, text: got, error };
    if (error === 'stopped') essay = null;
    paint();
  };
  if (!mine) return { button: ['写成周报', write] };
  const close = ['不要了', () => { if (essay.busy) call('aiStop'); essay = null; paint(); }];
  if (mine.busy) return { card: scrap(h('div', { className: 'essay wait', role: 'status' }, '正在写…'), 23, [close], paper, label) };
  if (mine.error) { const [why, fix] = oops(mine.error, data.ai.name); return { card: scrap(h('div', { className: 'essay wait', role: 'alert' }, why), 23, [['再写一遍', write], fix ? ['去设置', () => call('openList', 'settings', 'ai')] : close], paper, label) }; }
  if (!mine.node) {
    mine.node = h('div', { className: 'essay', role: 'textbox', 'aria-label': '周报，能直接改', textContent: mine.text });
    mine.node.contentEditable = 'plaintext-only';
  }
  const copy = h('button', { className: 'link', onclick: () => { call('copy', mine.node.innerText); copy.textContent = '拷好了'; } }, '拷贝');
  return { card: scrap(mine.node, 23, [copy, ['再写一遍', write], close], paper, label) };
}
