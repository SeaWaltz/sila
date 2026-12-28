// AI 帮忙：用人自己的账号，连一家“OpenAI 兼容”的服务（国内几家都是这个格式），或者自己电脑上跑的。
// 平时什么都不发。人点了“理成几件”“拆成几步”“写成周报”，才把那一段字发过去。
import { split } from '../shared/text.js';

/** extra：各家关掉“先想一大篇再答”的写法不一样。哪家不认，就去掉再问一次。cool、think 见 HOW：能调随意度的，先想再答试过管用的 */
export const SERVICES = [
  { id: 'zhipu', name: '智谱', base: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.7-flash', keys: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys', note: 'glm-4.7-flash 这个模型不收钱。', extra: { thinking: { type: 'disabled' } }, cool: true },
  { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com', model: 'deepseek-flash', keys: 'https://platform.deepseek.com/api_keys', note: '按用量收钱，要先充一点。', extra: { thinking: { type: 'disabled' } }, cool: true, think: { thinking: { type: 'enabled' } } },
  { id: 'qwen', name: '通义千问', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-flash', keys: 'https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key', note: '阿里云百炼，按用量收钱。', extra: { enable_thinking: false }, cool: true },
  { id: 'kimi', name: 'Kimi', base: 'https://api.moonshot.cn/v1', model: 'kimi-k3', keys: 'https://platform.kimi.com/console/api-keys', note: '按用量收钱，回得慢一些。', extra: { reasoning_effort: 'low' } },
  { id: 'ollama', name: '这台电脑上的 Ollama', base: 'http://127.0.0.1:11434/v1', model: '', keyless: true, note: '字不出这台电脑。要先装好 Ollama，下好一个模型。', extra: { reasoning_effort: 'none' }, cool: true },
  { id: 'other', name: '别的', base: '', model: '', note: '只要写着“兼容 OpenAI 接口”就行。' },
];

// 这几段是对着真的 DeepSeek 一句句试出来的，改之前先看 docs/development.md 里“改给 AI 的要求”。
// 要是没有例子，小模型会把一件事的时间安到旁边几件头上：出差那天才提醒订机票。
const TALK = {
  split: `你帮人把随手写的一段话理成待办清单。
只输出清单：一行一件，不编号，不加标题，不解释。
每件写短，用原话里的说法，单独看也要看得懂。要办的、要想的、到了日子的（开会、上线、谁生日）都别漏，也别加原话没有的事。已经办完的、发牢骚的不列。
时间只写给原话里说了时间的那一件：把时间原样写在它最前面，不要换算成日期。为它先做的准备、顺便办的，不写时间。明说几件都在同一个时候办的，才每件都写上。
补充的话（几个人、谁负责、什么时候到期）跟着那一件写在同一行，不单独成一件。

比如写的是：下周二去上海开会，先把车票买了，资料打印三份。今天下班去取蛋糕，再买点水果，要四个人的量。每周五交周报，停车证20号到期得续
就输出：
下周二去上海开会
买车票
资料打印三份
今天下班去取蛋糕
今天下班买水果，四个人的量
每周五交周报
20号前续停车证`,
  steps: `你帮人把一件事拆成几个小步骤，照着就能办完。
只输出步骤：一行一步，不编号，不加标题，不解释。
三到六步，每步十二个字以内，动词开头。
从头想到尾，按先后排：要提前约、提前问、提前备的在最前，收尾的在最后。
只写一般人办这件事都要做的。原话没说的细节别编，比如哪张表、写几段、发给谁。
别重复这件事本身，也别写“开始”“完成”这种空话。已经写好的几步不用再写，只补还缺的。

比如：周末请同事来家里吃饭
就输出：
定好时间和人数
问清楚谁有忌口
列菜单，买菜和饮料
收拾屋子
提前把菜备好`,
  report: `你帮人把一周办完的事写成一小段周报，能直接发给同事看。
只输出正文，不要标题，不用任何符号排版。
先用一句话说这周主要忙什么，再用两三句说清办成了哪些事，每件都要提到。相近的事归在一起说，别按周一、周二一天天排。
工作和家里的事混在一起时，家里的、自己的事（交房租、看病、给家人打电话）不写；全是家里的事，就照样写。
只说单子上有的：没写结果、数字、打算、谁夸了的，都不要编；也别写“推动”“赋能”“圆满”这类虚话。
口气平实，像自己写的。事情少就写短，最多两百字。`,
};
/** 理清单要照着原话来，随意度调低：不调的话，一百回里有三四回理错。写周报先想一想，才分得清哪些是家里的事，多等两三秒 */
const HOW = { split: (s) => s.cool && { temperature: 0.2 }, report: (s) => s.think };

class Oops extends Error { constructor(code) { super(code); this.code = code; } }
const LONG = 6000; // 一次最多这么多字。再长就不发，免得回来的少了一截，人没留意

/** 填的地址能不能用：要么加密（https），要么就在自己家里（这台电脑、局域网）。多抄了后半截的，去掉 */
export function address(s) {
  let u;
  try { u = new URL(String(s).trim()); } catch { return null; }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const home = /^(?:localhost|[\w-]+\.local|(?:127|10)(?:\.\d+){3}|192\.168(?:\.\d+){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d+){2}|::1|f[cd][0-9a-f]{2}:[0-9a-f:]*)$/i.test(host);
  if (u.username || u.password || !(u.protocol === 'https:' || (u.protocol === 'http:' && home))) return null;
  return u.origin + u.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|completions|models)$/, '').replace(/\/+$/, '');
}

/** 对方没答应，是为什么 */
export function why(status, text = '') {
  if (status >= 300 && status < 400) return 'address';
  if (status === 402 || /insufficient[ _-]?(?:\w+[ _-])?(?:balance|quota|credit|fund)|exceeded.{0,20}quota|account balance|arrearage|余额|欠费|充值|资源包/i.test(text)) return 'money';
  if (/model[_ ]?not[_ ]?(?:found|exist)|model.{0,60}(?:not (?:found|exist)|does not exist|no longer)|模型.{0,12}(?:不存在|没有权限|已下线)/i.test(text)) return 'model';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404 || status === 405) return 'address';
  if (status === 429 || status >= 500) return 'busy';
  return 'bad';
}

/** 去掉想的过程、代码框、加粗和标题的记号 */
export const polish = (s) => String(s).replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').replace(/^\s*```.*$/gm, '').replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/^\s*\n|\s+$/g, '');
/** 回来的几行 → [{ text, steps }]。“清单如下：”这种开场白不要 */
export function toItems(answer) {
  const lines = polish(answer).split('\n').filter((s) => s.trim());
  if (lines.length > 1 && /[：:]$/.test(lines[0].trim()) && !/^\s/.test(lines[1])) lines.shift();
  const text = lines.join('\n');
  const list = split(text) ?? split(`${text}\n${text}`)?.slice(0, 1) ?? [];
  return list.map(({ text: t, steps }) => ({ text: t, ...(steps ? { steps: steps.map((s) => ({ text: s.text, done: false })) } : {}) }));
}

const NOT = /embed|rerank|vision|[-_.]vl|ocr|audio|speech|tts|asr|image|video|draw|moderat|whisper|code|math|realtime|omni/i;
const LIGHT = /flash|turbo|lite|mini|air|small|instant/i; // 这几样活，小的就够了，又快又便宜
export const prefer = (names) => names.filter((m) => !NOT.test(m)).sort((a, b) => LIGHT.test(b) - LIGHT.test(a));

export class AI {
  /** http(method, url, headers, body) → { status, text }。secret：{ load(), save(字或 null) } */
  constructor({ local, save, http, secret, onChange = () => {} }) {
    Object.assign(this, { local, save, http, secret, onChange });
    this.key = null; // 取过一次就记着
    this.doing = null; // 正在问的：{ kind, id }
  }
  get on() { return !!this.local.ai; }
  get service() { return SERVICES.find((s) => s.id === this.local.ai?.service); }
  /** 给界面看的。钥匙不在里面 */
  view() {
    const { service, base, model, models = [] } = this.local.ai ?? {};
    return { on: this.on, service, base, model, models, name: this.name, services: SERVICES.map(({ id, name, note, keyless, keys }) => ({ id, name, note, keyless: !!keyless, keys: !!keys })) };
  }
  get name() { const s = this.service; return !s ? '' : s.id === 'other' ? new URL(this.local.ai.base).host : s.id === 'ollama' ? 'Ollama' : s.name; }

  async send({ base, key }, path, body) {
    let r;
    try {
      r = await this.http(body ? 'POST' : 'GET', base + path, { 'User-Agent': 'Sila', Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body && JSON.stringify(body));
    } catch (e) { throw new Oops(/等太久/.test(e.message) ? 'slow' : 'offline'); }
    if (r.status !== 200) throw new Oops(why(r.status, r.text));
    try { return JSON.parse(r.text); } catch { throw new Oops('address'); }
  }
  /** wanted：还等着听吗。人说了“算了”，就别再把那段字发第二遍 */
  async talk(cfg, system, user, wanted = () => true, how = () => null) {
    const body = { model: cfg.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], stream: false };
    const s = SERVICES.find((x) => x.id === cfg.service);
    const extra = s?.extra && { ...s.extra, ...how(s) };
    let r;
    try { r = await this.send(cfg, '/chat/completions', { ...body, ...extra }); } catch (e) {
      if (e.code !== 'bad' || !extra || !wanted()) throw e;
      r = await this.send(cfg, '/chat/completions', body);
    }
    const { message, finish_reason: end } = r?.choices?.[0] ?? {};
    const said = message?.content;
    const text = polish(Array.isArray(said) ? said.map((x) => x?.text ?? '').join('') : said ?? '');
    if (!text) throw new Oops('odd');
    return { text, cut: end === 'length' }; // cut：说到一半就停了
  }

  /** 连上之前真问一句：钥匙对不对、账户里有没有钱、模型还在不在，当场就知道 */
  async connect({ service, key = '', base = '', model = '' }) {
    const s = SERVICES.find((x) => x.id === service);
    if (!s) return { error: 'bad' };
    const cfg = { service, base: s.base || address(base), key: String(key).trim(), model: String(model).trim() || s.model };
    if (!cfg.base) return { error: 'address' };
    if (!s.keyless && s.base && !/^[\x21-\x7e]{8,500}$/.test(cfg.key)) return { error: 'key' };
    let models = [];
    try { models = ((await this.send(cfg, '/models'))?.data ?? []).map((m) => m?.id).filter((m) => typeof m === 'string' && m.length < 100).slice(0, 300); } catch (e) {
      if (['offline', 'slow'].includes(e.code)) return { error: e.code };
    } // 有的不让问有哪些模型，不要紧
    let error = 'model';
    for (const m of [...new Set([cfg.model, ...prefer(models)])].filter(Boolean).slice(0, 3)) {
      try {
        await this.talk({ ...cfg, model: m }, '只回一个字：好', '在吗');
        try { if ((await this.secret.save(cfg.key || null)) === false) return { error: 'store' }; } catch { return { error: 'store' }; } // 这家不用钥匙的，把上一家的删掉，免得以后发错地方
        this.key = cfg.key;
        this.local.ai = { service, base: cfg.base, model: m, models };
        this.save();
        this.onChange();
        return {};
      } catch (e) { error = e.code ?? 'bad'; if (error !== 'model') break; }
    }
    return { error };
  }
  async off() {
    this.stop();
    delete this.local.ai;
    this.key = null;
    this.save();
    this.onChange();
    await this.secret.save(null);
  }
  setModel(model) {
    if (!this.on || !/^[\x21-\x7e]{1,100}$/.test(model)) return;
    this.local.ai.model = model;
    this.save();
    this.onChange();
  }

  /** 问一句。一次只问一件。返回 { text } 或 { error } */
  async ask(kind, text, id = null) {
    if (!this.on) return { error: 'off' };
    if (this.doing) return { error: 'wait' };
    if (text.length > LONG) return { error: 'long' };
    const mine = (this.doing = { kind, id });
    this.onChange();
    try {
      if (!this.service?.keyless) this.key ??= await this.secret.load();
      if (this.key === null && this.service?.base && !this.service.keyless) throw new Oops('lost'); // 钥匙没取到，只能重新填
      const said = await this.talk({ ...this.local.ai, key: this.key }, TALK[kind], text, () => this.doing === mine, HOW[kind]);
      if (said.cut) throw new Oops('cut');
      return this.doing === mine ? { text: said.text } : { error: 'stopped' };
    } catch (e) {
      return { error: this.doing === mine ? e.code ?? 'bad' : 'stopped' };
    } finally {
      if (this.doing === mine) this.doing = null;
      this.onChange();
    }
  }
  /** 不等了 */
  stop() { if (this.doing) { this.doing = null; this.onChange(); } }
}
