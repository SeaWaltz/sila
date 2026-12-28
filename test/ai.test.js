import { test, expect } from 'bun:test';
import { AI, SERVICES, address, polish, prefer, toItems, why } from '../src/main/ai.js';

test('填的地址：要么 https，要么在自己家里', () => {
  expect(address(' https://api.x.cn/v1/ ')).toBe('https://api.x.cn/v1');
  expect(address('https://api.x.cn/v1/chat/completions')).toBe('https://api.x.cn/v1');
  expect(address('https://api.x.cn')).toBe('https://api.x.cn');
  for (const s of ['http://localhost:1234/v1', 'http://127.0.0.1:8080', 'http://192.168.1.9:11434/v1', 'http://10.0.0.2/v1', 'http://172.20.0.3/v1', 'http://nas.local:9/v1', 'http://[::1]:1/v1', 'http://[fd00::1]:1/v1']) expect(address(s)).toBe(s);
  for (const s of ['http://api.x.cn/v1', 'http://172.32.0.1/v1', 'http://localhost.evil.com/v1', 'http://10.evil.com', 'http://fd00.com', 'ftp://127.0.0.1', 'file:///etc/passwd', 'https://a:b@x.cn/v1', 'api.x.cn', '', null]) expect([s, address(s)]).toEqual([s, null]);
});

test('对方没答应，是为什么', () => {
  const all = [[401, '', 'auth'], [403, 'forbidden', 'auth'], [403, 'You have insufficient permissions for this operation.', 'auth'], [429, '{"error":{"type":"exceeded_current_quota_error","message":"please check your account balance"}}', 'money'], [429, 'insufficient_quota', 'money'], [402, 'Insufficient Balance', 'money'], [429, '{"error":{"code":"1113","message":"余额不足或无可用资源包,请充值。"}}', 'money'], [429, 'You exceeded your current quota', 'money'], [429, 'rate limit', 'busy'], [503, '', 'busy'], [400, '{"error":{"code":"1211","message":"模型不存在，请检查模型代码。"}}', 'model'], [404, 'The model `x` does not exist', 'model'], [404, 'model "qwen" not found, try pulling it first', 'model'], [404, 'page not found', 'address'], [302, '', 'address'], [400, 'unknown field thinking', 'bad']];
  for (const [status, text, code] of all) expect([status, text, why(status, text)]).toEqual([status, text, code]);
  // 四家真的回过的话（2026-12-27，填一个假的 API Key）
  for (const text of ['{"error":{"code":"401","message":"令牌已过期或验证不正确"}}', '{"error":{"message":"Authentication Fails, Your api key: ****0000 is invalid","type":"authentication_error","param":null,"code":"authentication_error"}}',
    '{"error":{"message":"Invalid API-key provided. For details, see: https://help.aliyun.com/zh/model-studio/error-code#apikey-error","type":"invalid_request_error","code":"invalid_api_key"}}', '{"error":{"message":"Invalid Authentication","type":"invalid_authentication_error"}}']) expect(why(401, text)).toBe('auth');
});

test('回来的几行变成几件：开场白、编号、想的过程都去掉', () => {
  expect(polish('<think>先想想\n想好了</think>\n\n```\n买菜\n```\n')).toBe('买菜');
  expect(polish('<think>没想完')).toBe('');
  expect(toItems('好的，清单如下：\n1. 明天下午三点和老王过合同\n2. 买猫粮\n3. **还信用卡**').map((x) => x.text)).toEqual(['明天下午三点和老王过合同', '买猫粮', '还信用卡']);
  expect(toItems('搬家\n    约车\n    打包\n买票')).toEqual([{ text: '搬家', steps: [{ text: '约车', done: false }, { text: '打包', done: false }] }, { text: '买票' }]);
  expect(toItems('- [x] 交表\n- 开会').map((x) => x.text)).toEqual(['交表', '开会']);
  expect(toItems('只有一件')).toEqual([{ text: '只有一件' }]);
  expect(toItems('- 只有一件')).toEqual([{ text: '只有一件' }]);
  expect(toItems('  \n')).toEqual([]);
  expect(toItems(Array.from({ length: 45 }, (_, i) => `事情 ${i}`).join('\n')).length).toBe(45);
});

test('挑模型：看图听声音的不要，小的在前', () => {
  expect(prefer(['big-max', 'text-embedding-3', 'x-vl-plus', 'x-flash', 'whisper-1', 'x-coder', 'x-turbo'])).toEqual(['x-flash', 'x-turbo', 'big-max']);
});

const kit = (answers) => {
  const sent = []; const kept = { v: null };
  const local = {};
  const ai = new AI({ local, save() {}, secret: { load: async () => kept.v, save: async (x) => { kept.v = x; } }, http: async (method, url, headers, body) => {
    sent.push({ method, url, headers, body: body && JSON.parse(body) });
    const a = answers(sent.at(-1), sent.length);
    if (a instanceof Error) throw a;
    return { status: 200, text: '', ...a };
  } });
  return { ai, sent, kept, local };
};
const say = (text) => ({ text: JSON.stringify({ choices: [{ message: { content: text } }] }) });
const KEY = 'sk-1234567890';

test('连上：真问一句才算数；钥匙另外存，界面和 local.json 里都没有', async () => {
  const k = kit(({ url }) => (url.endsWith('/models') ? { text: JSON.stringify({ data: [{ id: 'glm-4.7-flash' }, { id: 'glm-9' }, {}, null] }) } : say('好')));
  expect(await k.ai.connect({ service: 'zhipu', key: ` ${KEY}\n` })).toEqual({});
  expect(k.kept.v).toBe(KEY);
  expect(k.local.ai).toEqual({ service: 'zhipu', base: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.7-flash', models: ['glm-4.7-flash', 'glm-9'] });
  expect(JSON.stringify([k.ai.view(), k.local])).not.toContain(KEY);
  expect(k.sent.map((s) => [s.method, s.url])).toEqual([['GET', 'https://open.bigmodel.cn/api/paas/v4/models'], ['POST', 'https://open.bigmodel.cn/api/paas/v4/chat/completions']]);
  expect(k.sent[1].headers.Authorization).toBe(`Bearer ${KEY}`);
  expect(Object.keys(k.sent[1].body).sort()).toEqual(['messages', 'model', 'stream', 'thinking']);
  await k.ai.off();
  expect([k.kept.v, k.local.ai, k.ai.on]).toEqual([null, undefined, false]);
});

test('连不上：说清是哪儿不对，什么都不记', async () => {
  for (const [answer, code] of [[{ status: 401 }, 'auth'], [{ status: 402 }, 'money'], [new Error('net::ERR_INTERNET_DISCONNECTED'), 'offline'], [new Error('等太久没回音'), 'slow'], [say(''), 'odd'], [{ text: '<html>' }, 'address']]) {
    const k = kit(() => answer);
    expect(await k.ai.connect({ service: 'deepseek', key: KEY })).toEqual({ error: code });
    expect([k.kept.v, k.local.ai]).toEqual([null, undefined]);
  }
  const k = kit(() => say('好'));
  expect(await k.ai.connect({ service: 'deepseek', key: '你好' })).toEqual({ error: 'key' });
  expect(await k.ai.connect({ service: 'other', key: KEY, base: 'http://x.cn/v1' })).toEqual({ error: 'address' });
  expect(await k.ai.connect({ service: '没有的' })).toEqual({ error: 'bad' });
  expect(k.sent.length).toBe(0);
});

test('说好的模型没了，就从它有的里挑一个；没有模型列表也能连', async () => {
  const k = kit(({ url, body }) => (url.endsWith('/models') ? { text: JSON.stringify({ data: [{ id: 'new-vl' }, { id: 'new-max' }, { id: 'new-flash' }] }) } : body.model === 'new-flash' ? say('好') : { status: 404, text: 'model not found' }));
  expect(await k.ai.connect({ service: 'qwen', key: KEY })).toEqual({});
  expect(k.local.ai.model).toBe('new-flash');
  const o = kit(({ url }) => (url.endsWith('/models') ? { text: JSON.stringify({ data: [{ id: 'qwen3:4b' }] }) } : say('好')));
  expect(await o.ai.connect({ service: 'ollama' })).toEqual({});
  expect([o.local.ai.model, o.kept.v, o.sent[1].headers.Authorization]).toEqual(['qwen3:4b', null, undefined]);
  const n = kit(({ url }) => (url.endsWith('/models') ? { status: 404 } : say('好')));
  expect(await n.ai.connect({ service: 'kimi', key: KEY })).toEqual({});
  expect(n.local.ai.models).toEqual([]);
});

test('那家不认“别想那么久”的写法，去掉再问一次', async () => {
  const k = kit(({ url, body }) => (url.endsWith('/models') ? { status: 404 } : body.enable_thinking === undefined ? say('好') : { status: 400, text: 'unknown parameter' }));
  expect(await k.ai.connect({ service: 'qwen', key: KEY })).toEqual({});
  expect((await k.ai.ask('steps', '搬家')).text).toBe('好');
});

test('理清单把随意度调低，写周报先想一想；没试过的那几家不动', async () => {
  const asked = async (service, kind) => {
    const k = kit(({ url }) => (url.endsWith('/models') ? { status: 404 } : say('好')));
    expect(await k.ai.connect({ service, key: KEY, ...(service === 'other' ? { base: 'http://127.0.0.1:9/v1', model: 'm' } : {}) })).toEqual({});
    await k.ai.ask(kind, '明天交表');
    const { messages, model, stream, ...rest } = k.sent.at(-1).body;
    return rest;
  };
  const [off, on] = ['disabled', 'enabled'].map((type) => ({ thinking: { type } }));
  expect(await asked('deepseek', 'split')).toEqual({ ...off, temperature: 0.2 });
  expect(await asked('deepseek', 'steps')).toEqual(off);
  expect(await asked('deepseek', 'report')).toEqual(on);
  expect([await asked('zhipu', 'split'), await asked('zhipu', 'report')]).toEqual([{ ...off, temperature: 0.2 }, off]);
  expect([await asked('kimi', 'split'), await asked('kimi', 'report')]).toEqual([{ reasoning_effort: 'low' }, { reasoning_effort: 'low' }]);
  expect([await asked('other', 'split'), await asked('other', 'report')]).toEqual([{}, {}]);
  // 不认的，连同别的写法一起去掉再问一次
  const k = kit(({ url, body }) => (url.endsWith('/models') ? { status: 404 } : body.temperature === undefined ? say('好') : { status: 400, text: 'unsupported parameter' }));
  await k.ai.connect({ service: 'zhipu', key: KEY }); const n = k.sent.length;
  expect([(await k.ai.ask('split', '明天交表')).text, k.sent.length - n, Object.keys(k.sent.at(-1).body).sort().join()]).toEqual(['好', 2, 'messages,model,stream']);
});

test('说了“算了”，那段字就不再发第二遍；换到不用 API Key 的，把上一家的删掉', async () => {
  const k = kit(({ url, body }) => { if (url.endsWith('/models')) return { status: 404 }; if (body.messages.at(-1).content === '在吗') return say('好'); k.ai.stop(); return { status: 400, text: 'unknown parameter' }; });
  await k.ai.connect({ service: 'qwen', key: KEY }); const n = k.sent.length;
  expect(await k.ai.ask('split', '一大段')).toEqual({ error: 'stopped' }); expect(k.sent.length).toBe(n + 1);
  expect(k.kept.v).toBe(KEY); expect(await k.ai.connect({ service: 'other', base: 'http://127.0.0.1:9/v1', model: 'm' })).toEqual({}); expect(k.kept.v).toBe(null);
});

test('问一句：只发那一段字；同时只问一件；不等了就作数不了', async () => {
  let go; const k = kit(({ url, body }) => (url.endsWith('/models') ? { status: 404 } : say(body.messages.at(-1).content === '在吗' ? '好' : '约车\n打包')));
  expect(await k.ai.ask('steps', '搬家')).toEqual({ error: 'off' });
  await k.ai.connect({ service: 'zhipu', key: KEY });
  k.ai.key = null; // 重开了一次
  expect(await k.ai.ask('steps', '搬家')).toEqual({ text: '约车\n打包' });
  const { body } = k.sent.at(-1);
  expect(body.messages.map((m) => m.role)).toEqual(['system', 'user']);
  expect(body.messages[1].content).toBe('搬家');
  const http = k.ai.http; k.ai.http = () => new Promise((r) => { go = () => r({ status: 200, ...say('晚了') }); });
  const one = k.ai.ask('split', '一大段', 'n1'); await 0; await 0;
  expect(k.ai.doing).toEqual({ kind: 'split', id: 'n1' });
  expect(await k.ai.ask('steps', '别的')).toEqual({ error: 'wait' });
  k.ai.stop(); go();
  expect(await one).toEqual({ error: 'stopped' });
  k.ai.http = http; k.kept.v = null; k.ai.key = null; // 钥匙被人从钥匙串里删了
  expect(await k.ai.ask('steps', '搬家')).toEqual({ error: 'lost' });
  const n = k.sent.length; expect(await k.ai.ask('split', '长'.repeat(6001))).toEqual({ error: 'long' }); expect(k.sent.length).toBe(n);
  expect(k.ai.doing).toBe(null);
});

test('说到一半就停了的，不算数；连的时候只问一个字，停了也不要紧', async () => {
  const half = (text) => ({ text: JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'length' }] }) });
  const k = kit(({ url }) => (url.endsWith('/models') ? { status: 404 } : half('约车\n打')));
  expect(await k.ai.connect({ service: 'zhipu', key: KEY })).toEqual({});
  expect(await k.ai.ask('steps', '搬家')).toEqual({ error: 'cut' });
  expect(k.ai.doing).toBe(null);
});

test('几家的地址都是加密的，编号不重', () => {
  expect(new Set(SERVICES.map((s) => s.id)).size).toBe(SERVICES.length);
  for (const s of SERVICES) { if (s.base) expect(address(s.base)).toBe(s.base); if (s.keys) expect(s.keys).toStartWith('https://'); }
});
