// 一件事拆成的几步：[{ id, text, done }]，跟着那件事存在一起。

const MOST = 300;
const newId = () => crypto.randomUUID().slice(0, 8);

export function clean(list) {
  const used = new Set();
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    const text = String(s?.text ?? '').trim();
    if (!text || out.length >= MOST) continue;
    const id = typeof s.id === 'string' && /^[\w-]{4,40}$/.test(s.id) && !used.has(s.id) ? s.id : newId();
    used.add(id);
    out.push({ id, text, done: !!s.done });
  }
  return out;
}

/** 把 was → now 那一下倒回去。之后又改过的别的步骤（cur 里的）不动 */
export function rewind(was, now, cur) {
  const before = new Map(was.map((s) => [s.id, s]));
  const after = new Map(now.map((s) => [s.id, s]));
  const added = (s) => !before.has(s.id) && after.get(s.id)?.text === s.text;
  const flipped = (s) => before.has(s.id) && after.has(s.id) && before.get(s.id).done !== after.get(s.id).done;
  const out = cur.filter((s) => !added(s)).map((s) => (flipped(s) ? { ...s, done: before.get(s.id).done } : s));
  was.forEach((s, i) => { if (!after.has(s.id) && !out.some((x) => x.id === s.id)) out.splice(Math.min(i, out.length), 0, s); });
  return out;
}
