// AI 没帮上忙的时候说什么。返回 [话, 要不要去设置里弄]
const FIX = ['auth', 'lost', 'money', 'model', 'address', 'off', 'store'];
export function oops(code, service) {
  const own = service === 'Ollama';
  const who = !service ? '对方' : /[\w)]$/.test(service) ? `${service} ` : service;
  const text = {
    auth: `${who}说 API Key 不对，或者停用了。`,
    money: `${who}说账户里的钱或者额度用完了。`,
    model: own ? 'Ollama 里没有这个模型，先下好一个。' : `${who}没有这个模型了，换一个。`,
    address: '这个地址连不通，或者不是“兼容 OpenAI”的接口。',
    busy: `${who}那边正忙，过一会儿再试。`,
    slow: `等了半天，${who}没有回音。过一会儿再试。`,
    offline: own ? '连不上 Ollama，看看它开着没有。' : `连不上${/^\w/.test(who) ? ' ' : ''}${who.trim()}，看看网络。`,
    odd: `${who}回的是空的，再试一次。`,
    cut: `${who}只回了一半，没敢用。再试一次；还不行，先分成两段。`,
    one: '这看着就是一件事，不用理。',
    steps: '它已经分好几步了，不用再理。',
    long: '太长了，一次最多六千字。先分成两段。',
    lost: '存着的 API Key 没取到，重新连一次。',
    wait: '上一件还在想，等它好了再来。',
    off: 'AI 还没连上。',
    key: '这不像 API Key。它是一长串字母和数字，整串拷过来。',
    store: '钥匙没存进钥匙串，再试一次。',
  }[code] ?? `${who}没答应，再试一次。`;
  return [text, FIX.includes(code)];
}
