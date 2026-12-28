// 字里的网址变成能点的。点了由主进程交给浏览器打开
import { brief, pieces } from '../shared/text.js';

export const linked = (text) => pieces(text).map((p) => {
  if (!p.href) return p.text;
  const a = document.createElement('a');
  Object.assign(a, { href: p.href, target: '_blank', textContent: brief(p.text), title: p.text, draggable: false });
  return a;
});
