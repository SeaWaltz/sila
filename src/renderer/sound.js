// 撕纸用的是真实的撕纸录音（tools/sounds.py 剪出来的 paper.wav），跟着裂口的快慢现拼；写字和提醒是现算的。
import MAP from './paper-map.js';
let ctx;
let noise;
let rest;
function audio() {
  clearTimeout(rest);
  rest = setTimeout(() => ctx.suspend(), 2500); // 响完就关掉声卡：一直开着费电，还会让电脑睡不着
  if (!ctx) {
    ctx = new AudioContext();
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function grain(t, { freq, q = 0.9, gain, len, type = 'bandpass' }) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.0012);
  g.gain.exponentialRampToValueAtTime(0.0006, t + len);
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(t, Math.random() * 0.8, len + 0.01);
}

let bank;
/** 读好录音。用离线的声卡解码，不会真的打开喇叭 */
export function load() {
  bank ??= fetch('paper.wav').then((r) => r.arrayBuffer()).then((b) => new OfflineAudioContext(1, 1, 48000).decodeAudioData(b)).then((b) => (bank = b)).catch(() => (bank = null));
  return bank;
}
/** 叫醒声卡 */
export const warm = () => { audio(); load(); };

const any = (l) => l[Math.floor(Math.random() * l.length)];
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
/** 一张正在撕的纸。clock 是现在几点，out 接到哪；试听时可以换成离线的 */
export function tear(c, buf, out, clock = () => c.currentTime) {
  const pan = new StereoPannerNode(c);
  const bus = new GainNode(c, { gain: 0.85 });
  const tone = new BiquadFilterNode(c, { type: 'lowpass', frequency: 9000, Q: 0.3 });
  tone.connect(bus).connect(pan).connect(out);
  const bed = (name) => { // 一直转着的底子：平时没声，裂口在跑才放出来
    const [at, len] = MAP[name][0];
    const src = new AudioBufferSourceNode(c, { buffer: buf, loop: true, loopStart: at, loopEnd: at + len });
    const g = new GainNode(c, { gain: 0 });
    src.connect(g).connect(tone);
    src.start(clock(), at + Math.random() * len);
    return { src, g: g.gain };
  };
  const fast = bed('fast');
  const slow = bed('slow');
  const once = (name, t, gain, rate, to = bus) => {
    const [at, len] = any(MAP[name]);
    const src = new AudioBufferSourceNode(c, { buffer: buf, playbackRate: rate });
    src.connect(new GainNode(c, { gain })).connect(to);
    src.start(t, at, len);
  };
  let speed = 0; // 一秒崩开几格
  let ended = false;
  let dead = false;
  return {
    feed(dt, { just, progress, right, off, flex, fade }) {
      if (dead || dt <= 0) return;
      const t = clock() + 0.004;
      const now = just / dt;
      speed += (now - speed) * (1 - Math.exp(-dt / (now > speed ? 0.014 : 0.026)));
      if (ended) speed = 0;
      const v = clamp(speed / 330);
      const mix = clamp((speed - 60) / 170);
      const set = (p, x, tau) => p.setTargetAtTime(x, t, tau);
      set(fast.g, 1.15 * mix * v ** 0.8, ended ? 0.012 : 0.006); // 撕得快：连成一片的“嘶——”
      set(slow.g, 0.75 * clamp(speed / 90) ** 1.2 * (1 - 0.7 * mix), ended ? 0.012 : 0.008); // 撕得慢：一阵一阵的细响
      set(tone.frequency, 3800 + 15000 * v, 0.012); // 越快越亮
      for (const b of [fast, slow]) set(b.src.playbackRate, 0.9 + 0.2 * v + 0.14 * progress, 0.02); // 连着的越来越短，声音越来越尖
      set(pan.pan, clamp((right ? 1 : -1) * (0.5 - progress) * 0.5, -0.3, 0.3), 0.02); // 裂口跑到哪边，声音就偏到哪边
      for (let i = 0; i < just; i++) once('tick', t + Math.random() * dt, (0.16 + 0.6 * Math.random() ** 2) * (1 - 0.45 * mix), 0.88 + Math.random() * 0.3); // 每崩开一格，脆响一粒
      if (off && !ended) { ended = true; once('end', t, 0.6 + 0.35 * v, 0.95 + Math.random() * 0.12); } // 最后一下
      const f = clamp((flex - 0.5) / 5) * fade; // 纸面抖动的沙沙声
      if (Math.random() < f * dt * 26) once('rustle', t, 0.1 + 0.26 * f * Math.random(), 0.9 + Math.random() * 0.35);
    },
    stop() {
      if (dead) return;
      dead = true;
      const t = clock();
      for (const b of [fast, slow]) { b.g.cancelScheduledValues(t); b.g.setTargetAtTime(0, t, 0.02); b.src.stop(t + 0.2); }
    },
  };
}
/** 录音还没读好就先不出声 */
export function voice() {
  if (!(load() instanceof AudioBuffer)) return null;
  const v = tear(audio(), bank, audio().destination);
  return { ...v, feed(...a) { audio(); v.feed(...a); } }; // 手里还捏着纸，声卡就别睡
}
/** 不演动画时，只响一下：整张撕开 */
export async function whole() {
  await load();
  const v = voice();
  if (!v) return;
  for (let i = 0; i < 14; i++) { v.feed(0.01, { just: 2, progress: i / 14, right: true, off: i > 12, flex: 0, fade: 1 }); await new Promise((r) => setTimeout(r, 10)); }
  v.stop();
}

/** 打勾：笔在纸上划两下 */
export function pen() {
  const now = audio().currentTime + 0.01;
  for (const [at, len, freq, gain] of [[0, 0.05, 2300, 0.07], [0.06, 0.09, 3300, 0.09], [0.2, 0.2, 2700, 0.045]]) {
    for (let t = 0; t < len; t += 0.007) grain(now + at + t, { freq: freq + Math.random() * 900 + t * 6000, q: 1.6, gain: gain * (0.5 + Math.random() * 0.5) * Math.sin(Math.PI * (t / len) * 0.9 + 0.2), len: 0.016 });
  }
}

/** 到点了：三下木琴 */
export function chime() {
  const c = audio();
  [[0, 659.3], [0.16, 880], [0.32, 1318.5]].forEach(([at, f]) => {
    const t = c.currentTime + 0.02 + at;
    for (const [mult, amp, len] of [[1, 0.2, 0.7], [3.93, 0.05, 0.16], [9.2, 0.018, 0.06]]) {
      const o = c.createOscillator();
      const g = c.createGain();
      o.frequency.value = f * mult;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(amp, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0006, t + len);
      o.connect(g).connect(c.destination);
      o.start(t);
      o.stop(t + len + 0.02);
    }
  });
}
