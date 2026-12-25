import { test, expect } from 'bun:test';
import { Tearing, EYE } from '../src/renderer/paper.js';
const rect = { x: 0, y: 0, w: 264, h: 130 };
const ways = [{ v: 150 }, {}, { v: 1500 }, { p: [40, 80], dir: [-1, 0.35] }, { p: [132, 60], dir: [0, 1] }, { p: [150, 20], dir: [0.2, 1] }, { dir: [0.9, -0.4] }, { dir: [0.6, 1] }, { dir: [-0.2, -1] }];
/** 从 p 往 dir 方向以每秒 v 像素扯，hz 是屏幕刷新率；扯到 far 停住，再捏着等 more 秒 */
function pull({ p = [220, 110], dir = [-0.3, 1], v = 600, hz = 100, far = 200, more = 0 }) {
  const t = new Tearing({ rect, seed: 77 }); t.start({ x: p[0], y: p[1] }); const m = Math.hypot(...dir); const { hand } = t;
  const [g, gx, gy] = t.grip.reduce((a, b) => (Math.hypot(a[1], a[2]) < Math.hypot(b[1], b[2]) ? a : b)); // 离手指最近的那个网格点
  let lag = 0; let end = 0; let jump = 0; let stretch = 0; let seam = 0; let offAt = null; let was = null;
  for (let f = 1; f <= hz * (far / v + more); f++) {
    const d = Math.min(far, v * f / hz); t.pointer = { x: p[0] + dir[0] / m * d, y: p[1] + dir[1] / m * d }; t.advance(1 / hz);
    const C = Math.cos(t.angle); const S = Math.sin(t.angle);
    const z = 1 - hand.show[g * 3 + 2] / EYE; const sx = t.eye.x + (hand.show[g * 3] - t.eye.x) / z; const sy = t.eye.y + (hand.show[g * 3 + 1] - t.eye.y) / z; // 画到屏幕上在哪
    end = Math.hypot(t.at.x + t.pointer.x - p[0] + gx * C - gy * S - sx, t.at.y + t.pointer.y - p[1] + gx * S + gy * C - sy);
    lag = Math.max(lag, end);
    for (let i = 0; i < hand.a.length; i++) if (hand.k[i] === 1) { const a = hand.a[i] * 3; const b = hand.b[i] * 3; const q = Math.hypot(hand.show[a] - hand.show[b], hand.show[a + 1] - hand.show[b + 1], hand.show[a + 2] - hand.show[b + 2]) / hand.len[i]; if (hand.a[i] > hand.cols && hand.b[i] > hand.cols) stretch = Math.max(stretch, q); else seam = Math.max(seam, q); }
    if (was) for (let i = 0; i < hand.n; i++) jump = Math.max(jump, Math.hypot(hand.show[i * 3] - was[i * 3], hand.show[i * 3 + 1] - was[i * 3 + 1]) - v / hz);
    was = hand.show.slice(); if (t.off) offAt ??= d;
  }
  return { t, lag, end, jump, stretch, seam, offAt };
}
const fly = (t, each = () => {}) => { t.release(); let n = 0; while (t.phase !== 'over' && n++ < 300) { t.advance(0.01); each(); } return n; };
const mid = (t) => t.hand.at(t.hand.cols >> 1, t.hand.rows >> 1) * 3;

/** 照人手的样子扯：先慢后快再慢，ms 毫秒走完 far 像素 */
function human({ p = [220, 110], dir = [-0.3, 1], far = 220, ms = 400, stop = 1 }) {
  const t = new Tearing({ rect, seed: 5 }); t.start({ x: p[0], y: p[1] }); const m = Math.hypot(...dir); const snaps = []; let tug = 0;
  for (let f = 1; f <= (ms / 10) * stop; f++) { const q = f * 10 / ms; const d = far * q * q * q * (10 - 15 * q + 6 * q * q); t.pointer = { x: p[0] + dir[0] / m * d, y: p[1] + dir[1] / m * d }; t.advance(0.01); if (t.just) snaps.push(t.just); tug = Math.max(tug, Math.hypot(t.tug.x, t.tug.y)); }
  return { t, snaps, tug };
}
test('真纸拉不长：往哪扯、扯多快，纸面都没有被拉开；齿孔那一排的纤维能让出几像素', () => { for (const o of ways) { const { stretch, seam } = pull(o); expect(stretch).toBeLessThan(1.2); expect(seam).toBeLessThan(1.65); } });
test('看得见在撕：裂口分好多下一路跑过去，不会两三帧就全断', () => {
  for (const o of ways) { const { t, snaps } = human(o); expect(t.off).toBe(true); expect(snaps.length).toBeGreaterThanOrEqual(8); expect(Math.max(...snaps)).toBeLessThan(t.ties.length * 0.45); }
  expect(human({ ms: 800 }).snaps.length).toBeGreaterThan(human({ ms: 300 }).snaps.length); // 慢慢扯就慢慢撕
});
test('留在桌上的那半张也被带动一点，断开以后回到原位', () => { for (const o of ways) { const { t, tug } = human(o); expect(tug).toBeGreaterThan(1.5); expect(tug).toBeLessThan(6); fly(t); expect(Math.hypot(t.tug.x, t.tug.y)).toBeLessThan(0.1); expect(Math.abs(t.tug.r)).toBeLessThan(0.001); } });
test('撕到一半手带着劲松开：顺势撕到底；手停住了再松：弹回去', () => {
  const { t } = human({ stop: 0.4 }); expect(t.off).toBe(false); expect(t.coast()).toBe(true); for (let i = 0; i < 20; i++) t.advance(0.01); expect(t.off).toBe(true);
  const h = pull({ far: 55, more: 0.4 }).t; expect(h.off).toBe(false); expect(h.coast()).toBe(false); fly(h); expect(h.result).toBe('healed');
});
test('跟手：绷着的时候最多差一点点，停下来就贴住手指', () => { for (const o of ways) { const { lag, end } = pull({ ...o, more: 0.3 }); expect(lag).toBeLessThan(28); expect(end).toBeLessThan(2.5); } });
test('扯一小段就断开；屏幕刷新率不同，断的地方差不多', () => { const at = [60, 100, 144].map((hz) => pull({ hz, v: 300 }).offAt); for (const d of at) { expect(d).toBeGreaterThan(60); expect(d).toBeLessThan(100); } expect(Math.max(...at) - Math.min(...at)).toBeLessThan(8); });
test('断开那一下是弹开的，不会整片瞬移', () => { for (const o of ways.filter((x) => x.v !== 1500)) expect(pull(o).jump).toBeLessThan(40); });
test('扯一半停住：停在那里不会自己裂完，松手弹回原样', () => {
  const { t } = pull({ far: 30, more: 1.5 }); expect(t.broken).toBeGreaterThan(2); expect(t.off).toBe(false);
  fly(t); expect(t.result).toBe('healed');
  for (let i = 0; i < t.hand.n; i++) { expect(t.hand.show[i * 3]).toBeCloseTo(t.hand.rest[i * 2], 1); expect(t.hand.show[i * 3 + 1]).toBeCloseTo(t.hand.rest[i * 2 + 1], 1); }
});
test('只扯了一点点：往哪边都不会整片掉下来，松手就弹回去', () => { for (const o of ways) { const { t } = pull({ ...o, far: 25, more: 0.6 }); expect(t.off).toBe(false); fly(t); expect(t.result).toBe('healed'); } });
test('松手：顺着甩的方向飞出去，一秒左右淡没', () => {
  for (const s of [-1, 1]) { const { t } = pull({ dir: [s, 0.2], v: 900, p: [132, 90] }); const i = mid(t); const x = t.hand.show[i]; const n = fly(t); expect(Math.sign(t.hand.show[i] - x)).toBe(s); expect(t.result).toBe('gone'); expect(n).toBeLessThan(120); expect(t.alpha).toBeLessThan(0.05); }
});
test('停住再松手：是飘下去的，比掉一块石头慢得多，也不会散架', () => {
  for (const o of ways) {
    const { t } = pull({ ...o, more: 0.6 }); const i = mid(t); const y = t.hand.show[i + 1]; let wide = 0;
    fly(t, () => { const { show, a, b, k, len } = t.hand; for (let j = 0; j < a.length; j++) if (k[j] === 1) wide = Math.max(wide, Math.hypot(show[a[j] * 3] - show[b[j] * 3], show[a[j] * 3 + 1] - show[b[j] * 3 + 1], show[a[j] * 3 + 2] - show[b[j] * 3 + 2]) / len[j]); });
    const fell = t.hand.show[i + 1] - y; expect(fell).toBeGreaterThan(40); expect(fell).toBeLessThan(420); expect(wide).toBeLessThan(1.25);
  }
});
test('纸没有弹性：断开后不来回晃，停手以后很快就稳住', () => {
  for (const o of ways.filter((x) => x.v !== 1500)) {
    const { t } = pull({ ...o, far: 160 }); expect(t.off).toBe(true); const i = mid(t); const { show } = t.hand; const seen = []; let sway = 0;
    for (let f = 0; f < 45; f++) { t.advance(0.01); seen.push([show[i], show[i + 1]]); sway = Math.max(sway, -(t.tug.x * t.o.x + t.tug.y * t.o.y) / Math.hypot(t.o.x, t.o.y)); }
    const late = seen.slice(25); for (const k of [0, 1]) expect(Math.max(...late.map((p) => p[k])) - Math.min(...late.map((p) => p[k]))).toBeLessThan(6);
    expect(sway).toBeLessThan(0.4); // 上半张不会冲过头再弹回来
  }
});
test('这么小的纸是挺的：捏着的时候只弯一点点，不会像布那样起波浪', () => {
  for (const o of ways) { const { t } = pull({ ...o, far: 180 }); const { hand } = t; expect(t.off).toBe(true); let flat = 1; for (let i = 0; i < hand.n; i++) flat = Math.min(flat, Math.abs(hand.normal[i * 3 + 2])); expect(flat).toBeGreaterThan(0.6); }
});
