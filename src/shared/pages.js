// 几张纸。每张纸也存成一个文件，和便签放在一起：{ id, status: 'page', text: 名字, paper: 纸色, order }。
// 只有一张的时候什么都不存，和以前一样。

export const FIRST = 'main-page'; // 头一张。没写在哪张纸上的，都是它的
export const MOST = 8;

export const inOrder = (list) => [...list].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.createdAt - b.createdAt);

/** 这件事在哪张纸上。那张纸已经不在了，就算头一张的 */
export function homeOf(n, pages) {
  const id = n.page ?? FIRST;
  return pages.some((p) => p.id === id) ? id : pages[0]?.id ?? FIRST;
}
