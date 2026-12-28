// 撕纸的舞台：把拍下来的那张纸贴在物理网格上，用 WebGL 画出来。
import { Tearing, EYE } from './paper.js';
import { load, warm, voice, whole } from './sound.js';

const { sila } = window;
const canvas = document.querySelector('canvas');
const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true });
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const VERT = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNormal; layout(location=2) in vec2 aUv; layout(location=3) in vec2 aEdge;
uniform vec2 uView, uCenter; uniform float uShadow;
out vec3 vN; out vec2 vUv; out vec2 vEdge; out float vZ;
void main() {
  vec3 p = aPos;
  p.xy = uCenter + (p.xy - uCenter) / (1.0 - p.z / ${EYE.toFixed(1)});
  if (uShadow > 0.5) p.xy += vec2(p.z * 0.16, 2.0 + p.z * 0.4);
  vN = aNormal; vUv = aUv; vEdge = aEdge; vZ = p.z;
  gl_Position = vec4(p.x / uView.x * 2.0 - 1.0, 1.0 - p.y / uView.y * 2.0, -p.z / 2000.0, 1.0);
}`;
const FRAG = `#version 300 es
precision highp float;
in vec3 vN; in vec2 vUv; in vec2 vEdge; in float vZ;
uniform sampler2D uTex; uniform vec2 uSize; uniform vec3 uBack, uFiber; uniform float uShadow, uSeed, uAlpha, uLean, uZoom;
out vec4 o;
float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float noise(float x) { float i = floor(x), f = fract(x); return mix(hash(i), hash(i + 1.0), f * f * (3.0 - 2.0 * f)); }
float grain(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float n = dot(i, vec2(1.0, 57.0)); return mix(mix(hash(n), hash(n + 1.0), f.x), mix(hash(n + 57.0), hash(n + 58.0), f.x), f.y); }
void main() {
  vec2 px = vUv * uSize / uZoom;                                                         // 字调大了，齿孔、纸毛跟着大
  float gap = vEdge.x / uZoom;
  vec4 t = texture(uTex, vUv).bgra;
  float torn = smoothstep(0.35, 0.65, vEdge.y);
  float x = px.x + uSeed;
  float cell = abs(fract(px.x / 9.0) - 0.5) * 9.0;                                      // 齿孔每 9 像素一个
  float hole = 1.0 - smoothstep(1.4, 2.5, cell);
  float hair = noise(x * 1.3) * noise(x * 0.37 + 9.0);                                   // 连着的地方扯出来的纸毛
  float bite = 1.1 + 2.0 * noise(x * 0.09) + 0.9 * noise(x * 0.8) + (0.7 + 1.5 * hash(floor(px.x / 9.0) + uSeed)) * hole - 1.9 * hair * (1.0 - hole);
  float a = mix(1.0, smoothstep(bite - 0.6, bite + 0.5, gap), torn);
  a *= uAlpha * smoothstep(0.5, 0.9, t.a);                                              // 纸下沿本来就是毛边，照着拍下来的形状裁
  if (a < 0.01) discard;
  if (uShadow > 0.5) { o = vec4(0.0, 0.0, 0.0, a * smoothstep(0.5, 12.0, vZ)); return; }              // 还贴着纸的地方没有影子
  vec3 print = t.a > 0.0 ? t.rgb / t.a : uBack;
  vec3 n = normalize(vN);
  vec3 c = print;
  if (gl_FrontFacing) { n = -n; c = mix(uBack, print, 0.13) * 0.985; }                  // y 轴朝下，正反跟平常相反；背面隐约透出字
  float wide = noise(x * 0.055 + 3.0);
  float core = bite + 1.2 + 6.5 * wide * wide + 1.6 * noise(x * 0.9 + 5.0) * (1.0 - hole * 0.7); // 表层揭掉、露出纸芯的那一条，有宽有窄
  float w = torn * (1.0 - smoothstep(core - 0.7, core + 0.5, gap));
  float lint = grain(vec2(x * 0.8, gap * 2.2));
  c = mix(c, uFiber * (0.93 + 0.07 * lint), w);
  c *= 1.0 - torn * 0.075 * exp(-pow((gap - core - 0.8) / 1.3, 2.0));                // 表层那道台阶的细影
  vec3 L = normalize(vec3(-0.36, -0.52, 0.78));
  float turn = dot(n, L) - L.z - uLean;                                                 // 整片歪着时别整片发灰，留着弯出来的明暗
  float light = 1.0 + (turn < 0.0 ? 0.62 : 0.3) * turn;
  light += (grain(px * 0.9) - 0.5) * 0.036 * smoothstep(0.02, 0.25, 1.0 - n.z);           // 斜着照才看得见的纸纹
  c *= clamp(light, 0.46, 1.05);
  o = vec4(min(c, 1.0) * a, a);
}`;
const QUAD = `#version 300 es
layout(location=0) in vec2 p; out vec2 uv; void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
const BLUR = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D uTex; uniform vec2 uDir; uniform float uGain; out vec4 o;
void main() {
  float s = 0.0, w = 0.0;
  for (int i = -9; i <= 9; i++) { float k = exp(-float(i * i) / 30.0); s += texture(uTex, uv + uDir * float(i)).a * k; w += k; }
  o = vec4(vec3(0.063, 0.125, 0.10) * (s / w) * uGain, (s / w) * uGain);
}`;

function program(v, f) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return new Proxy(p, { get: (t, k) => (k === 'p' ? t : gl.getUniformLocation(t, k)) });
}

let paperProg; let blurProg; let quad; let quadVao; let tex; let fbo;
if (gl) {
  paperProg = program(VERT, FRAG);
  blurProg = program(QUAD, BLUR);
  quadVao = gl.createVertexArray();
  gl.bindVertexArray(quadVao);
  quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  tex = gl.createTexture();
  fbo = [0, 1].map(() => ({ f: gl.createFramebuffer(), t: gl.createTexture() }));
}

let origin = { x: 0, y: 0 };
let job = null; // 当前这张纸
let running = false;
let W = 0; let H = 0; let sw = 0; let sh = 0;

function resize() {
  const d = window.devicePixelRatio;
  if (W === innerWidth && H === innerHeight && canvas.width === Math.round(W * d)) return;
  W = innerWidth; H = innerHeight;
  canvas.width = Math.round(W * d); canvas.height = Math.round(H * d);
  sw = Math.max(1, Math.round(W / 3)); sh = Math.max(1, Math.round(H / 3));
  for (const { f, t } of fbo) {
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, sw, sh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

function meshOf(s) {
  if (s.gpu) return s.gpu;
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const dyn = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, dyn);
  gl.bufferData(gl.ARRAY_BUFFER, s.n * 40, gl.DYNAMIC_DRAW);
  [[0, 3, 0], [1, 3, 12], [2, 2, 24], [3, 2, 32]].forEach(([loc, size, off]) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 40, off); });
  const ib = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, s.index, gl.STATIC_DRAW);
  return (s.gpu = { vao, dyn, ib, data: new Float32Array(s.n * 10) });
}
function upload(s) {
  const { dyn, data } = meshOf(s);
  for (let i = 0; i < s.n; i++) {
    const k = i * 10;
    data[k] = s.show[i * 3] - origin.x; data[k + 1] = s.show[i * 3 + 1] - origin.y; data[k + 2] = s.show[i * 3 + 2];
    data[k + 3] = s.normal[i * 3]; data[k + 4] = s.normal[i * 3 + 1]; data[k + 5] = s.normal[i * 3 + 2];
    data[k + 6] = s.uv[i * 2]; data[k + 7] = s.uv[i * 2 + 1]; data[k + 8] = s.edge[i]; data[k + 9] = s.torn[i];
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, dyn);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
}
function release(sim) { const s = sim.hand; if (s.gpu) { gl.deleteVertexArray(s.gpu.vao); gl.deleteBuffer(s.gpu.dyn); gl.deleteBuffer(s.gpu.ib); s.gpu = null; } }

function clear() {
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
}
function draw() {
  resize();
  const { sim, info } = job;
  const g = sim.hand;
  upload(g);
  const p = paperProg;
  // 整片朝哪边歪：平均受光，让光影主要说明纸怎么弯
  let lean = 0;
  for (let i = 0; i < g.n; i++) { const s = g.normal[i * 3 + 2] < 0 ? -1 : 1; lean += s * (-0.36 * g.normal[i * 3] - 0.52 * g.normal[i * 3 + 1] + 0.78 * g.normal[i * 3 + 2]) / 1.004; }
  lean = Math.min(0, lean / g.n - 0.777) * 0.6;
  const meshes = (shadow) => {
    gl.useProgram(p.p);
    gl.uniform2f(p.uView, W, H);
    gl.uniform2f(p.uCenter, sim.eye.x - origin.x, sim.eye.y - origin.y);
    gl.uniform2f(p.uSize, info.rect.w, info.rect.h);
    gl.uniform3fv(p.uBack, info.back);
    gl.uniform1f(p.uShadow, shadow);
    gl.uniform1f(p.uAlpha, sim.alpha);
    gl.uniform1f(p.uLean, lean);
    gl.uniform1f(p.uZoom, info.zoom ?? 1);
    gl.uniform3fv(p.uFiber, info.fiber);
    gl.uniform1f(p.uSeed, info.seed % 977);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindVertexArray(g.gpu.vao);
    gl.drawElements(gl.TRIANGLES, g.index.length, gl.UNSIGNED_SHORT, 0);
  };
  // 影子：先画剪影，再糊开
  const z = g.maxZ();
  gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
  gl.viewport(0, 0, sw, sh);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[0].f);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  meshes(1);
  gl.useProgram(blurProg.p);
  gl.bindVertexArray(quadVao);
  const spread = 0.42 + z * 0.011;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[1].f);
  gl.bindTexture(gl.TEXTURE_2D, fbo[0].t);
  gl.uniform2f(blurProg.uDir, spread / sw, 0); gl.uniform1f(blurProg.uGain, 1);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  clear();
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.bindTexture(gl.TEXTURE_2D, fbo[1].t);
  gl.uniform2f(blurProg.uDir, 0, spread / sh); gl.uniform1f(blurProg.uGain, 0.34);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  // 纸
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  meshes(0);
}

/** 点“撕掉”时，由程序代劳的手 */
function autoHand(j, t) {
  const q = Math.min(1, t / 0.4);
  const e = q * q * (1.6 - 0.6 * q); // 捏着右下角，往下、往里带，裂口才会一路跑过去
  j.sim.pointer = { x: j.p0.x - 34 * e, y: j.p0.y + 150 * e };
  if (q >= 1 && j.sim.off) finish(j);
}
function finish(j) {
  if (j.released) return;
  // 甩得快，手松了齿孔还没裂完：扯得够远就算撕开，剩下的让它崩断
  const { pointer, origin: from } = j.sim;
  j.sim.pull = Math.max(j.sim.pull, Math.hypot(pointer.x - from.x, pointer.y - from.y));
  if (j.sim.coast()) { j.letGo = true; return; }
  j.released = true;
  j.sim.release();
}

/** 告诉纸那边：被扯动了多少，跟着动 */
const pulse = new BroadcastChannel('sila-tug');
let still = true;
function tug(sim) {
  const t = sim?.tug;
  const on = !!t && Math.abs(t.x) + Math.abs(t.y) + Math.abs(t.r) * 200 > 0.05;
  if (!on && still) return;
  still = !on;
  pulse.postMessage(on ? [t.x, t.y, t.r] : null);
}

let last = 0;
function loop(now) {
  if (!job?.sim) { running = false; return; }
  const j = job;
  const dt = Math.min(Math.max(0, now - last) / 1000, 0.05); // 多少赫兹的屏都按真实时间走
  last = now;
  j.time += dt;
  if (j.auto) autoHand(j, j.time);
  j.sim.advance(dt);
  tug(j.sim);
  const { sim } = j;
  if (j.info.sound) (j.voice ??= voice())?.feed(dt, { just: sim.just, progress: sim.broken / sim.ties.length, right: sim.right, off: sim.off, flex: sim.flex, fade: sim.alpha });
  if (sim.off && !j.saidOff) { j.saidOff = true; sila.send('tearEvent', 'off'); }
  if (j.letGo && j.sim.off) finish(j);
  draw();
  if (!j.saidDrawn && ++j.frames >= 2) { j.saidDrawn = true; sila.send('tearEvent', 'drawn'); }
  if (j.sim.phase === 'over' && !j.saidOver) {
    j.saidOver = true;
    sila.send('tearEvent', j.sim.result);
  }
  requestAnimationFrame(loop);
}

sila.on('origin', (o) => { origin = o; });
/** 纸下沿外面拍进来的别的东西（底下露着的那截边）擦掉，只留这一片 */
function trim({ pixels, pw, ph, rect, edge, zoom }) {
  const px = new Uint8Array(pixels);
  const k = pw / rect.w * zoom;
  for (let x = 0; x < pw; x++) {
    const at = Math.min(edge.length - 1.001, x / k / 3);
    const i = Math.floor(at);
    const bottom = ph - (edge[i] + (edge[i + 1] - edge[i]) * (at - i)) * k;
    for (let y = Math.floor(bottom); y < ph; y++) {
      const keep = Math.max(0, Math.min(1, bottom - y));
      for (let c = 0; c < 4; c++) px[(y * pw + x) * 4 + c] *= keep;
    }
  }
  return px;
}
sila.on('prime', (info) => {
  if (job?.sim) release(job.sim);
  job?.voice?.stop();
  if (info.sound) warm(); // 一按下就把声卡叫醒，第一声才不会晚
  const rgb = (c) => { const m = /^#(..)(..)(..)$/.exec(c); return m ? m.slice(1).map((x) => parseInt(x, 16) / 255) : [1, 1, 1]; };
  info.back = rgb(info.back);
  info.fiber = rgb(info.fiber);
  job = { info };
  if (!gl) return;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, info.pw, info.ph, 0, gl.RGBA, gl.UNSIGNED_BYTE, trim(info));
  gl.generateMipmap(gl.TEXTURE_2D);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
});
sila.on('start', ({ p, auto }) => {
  if (!job) return;
  Object.assign(job, { p0: p, auto, time: 0, frames: 0 });
  if (!gl || calm.matches) { plain(job); return; }
  job.sim = new Tearing({ rect: job.info.rect, seed: job.info.seed });
  job.sim.start(p);
  last = performance.now();
  if (!running) { running = true; requestAnimationFrame(loop); }
});
sila.on('move', (p) => { if (job?.sim && !job.auto && !job.released && !job.letGo) job.sim.pointer = p; if (job) job.lastP = p; });
sila.on('release', () => { if (job?.sim) finish(job); else if (job?.plain) job.plain(); });
/** 撕完就把整屏大的画布和贴图缩到最小：不然一直占着两三百兆显存 */
function rest() {
  clear();
  W = H = 0;
  canvas.width = canvas.height = 1;
  for (const t of [tex, ...fbo.map((x) => x.t)]) {
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  gl.flush();
}
sila.on('clear', () => { tug(null); job?.voice?.stop(); if (job?.sim) release(job.sim); job = null; if (gl) rest(); });

/** 系统设了“减弱动态效果”，或显卡不支持：不演，直接办事 */
function plain(j) {
  const done = () => {
    const d = { x: (j.lastP ?? j.p0).x - j.p0.x, y: (j.lastP ?? j.p0).y - j.p0.y };
    if (!j.auto && Math.hypot(d.x, d.y) < 60) { sila.send('tearEvent', 'healed'); return; }
    sila.send('tearEvent', 'drawn');
    sila.send('tearEvent', 'off');
    if (j.info.sound) whole();
    sila.send('tearEvent', 'gone');
  };
  if (j.auto) done(); else j.plain = done;
}

load();
const boot = await sila.call('boot');
origin = boot.origin;

/** 刚打开就在没人看见的地方先画一次，让显卡把该准备的都准备好，第一次撕才不会顿一下 */
if (gl && !job) {
  const rect = { x: origin.x, y: origin.y, w: 60, h: 60 };
  const sim = new Tearing({ rect, seed: 1 });
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4).fill(255));
  sim.start({ x: rect.x + 50, y: rect.y + 50 });
  sim.pointer = { x: rect.x + 60, y: rect.y + 90 };
  job = { sim, info: { rect, seed: 1, back: [1, 1, 1], fiber: [1, 1, 1] } };
  for (let i = 0; i < 3; i++) { sim.advance(0.016); draw(); }
  release(sim);
  job = null;
  rest();
}
