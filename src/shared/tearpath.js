// 撕口的形状只由 seed 决定，同一条纸每次看都是同一道口子。
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 一条横着的撕口：从左到右每隔 step 像素一个点，返回上下起伏（像素） */
export function tearEdge(seed, w, step = 4, amp = 1.6) {
  const r = rng(seed);
  let drift = 0;
  return Array.from({ length: Math.ceil(w / step) + 1 }, (_, i) => {
    drift = drift * 0.8 + (r() - 0.5) * amp;
    return [Math.min(w, i * step), drift + (r() - 0.5) * amp * 0.9];
  });
}
