// 纸的物理。真纸拉不长，只会弯：所以是一张由不可伸长的边组成的网，隔得远的点之间也拉着，弯起来是大弧，不是布那样的碎褶。
// 手捏着哪里，哪里就跟着鼠标；手挪多远，齿孔就裂到哪。坐标是屏幕像素，y 向下，z 朝向看的人。
import { rng } from '../shared/tearpath.js';

const DT = 1 / 240; // 每一小步多长。多少赫兹的屏都按真实时间走，零头用插值补上
const ITER = 16;
const START = 3; // 手挪出这么多就开始裂
const ENOUGH = 74; // 从开始裂到整片断开，手要走这么远：裂口一路跟着手跑，看得见在撕
const TUG = 5; // 留在桌上的那半张，最多被扯动这么多
const GROW = 1.02; // 绷紧时纸纤维能让出来的一点点
const LEAST = 28; // 挪得比这还少，绷得再紧也留几根连着，松手就能弹回去
const SLACK = 5; // 还连着的齿孔能被扯开多少
const GIVE = 8; // 纸绷紧以后手指还能滑出这么多，再多齿孔就吃不住，接着裂
const FLY = 1.05; // 松手后飘多久（秒）
const LEAD = 0.012; // 画面总比鼠标晚一两帧：照手的速度往前多走这么久，补回来
export const EYE = 900; // 眼睛离桌面多远：提起来的地方看着大一点

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const q = clamp((x - a) / (b - a), 0, 1); return q * q * (3 - 2 * q); };

class Sheet {
  constructor(rect) {
    const cols = (this.cols = Math.max(16, Math.round(rect.w / 9.5)));
    const rows = (this.rows = clamp(Math.round(rect.h / 9.5), 7, 26));
    const n = (this.n = (cols + 1) * (rows + 1));
    this.pos = new Float32Array(n * 3);
    this.rest = new Float32Array(n * 2);
    this.uv = new Float32Array(n * 2);
    this.edge = new Float32Array(n); // 离撕口多远（像素）
    this.torn = new Float32Array(n); // 这一处的齿孔断了没有
    this.normal = new Float32Array(n * 3);
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
      const i = this.at(c, r);
      this.uv.set([c / cols, r / rows], i * 2);
      this.rest.set([rect.x + (c / cols) * rect.w, rect.y + (r / rows) * rect.h], i * 2);
      this.pos.set([this.rest[i * 2], this.rest[i * 2 + 1], 0], i * 3);
      this.edge[i] = (r / rows) * rect.h;
      this.normal[i * 3 + 2] = 1;
    }
    this.prev = this.pos.slice();
    this.was = this.pos.slice(); // 上一小步的样子
    this.show = this.pos.slice(); // 画出来的样子：夹在上一小步和这一小步之间
    const links = [];
    const hard = [];
    const link = (c, r, dc, dr, k, firm = k) => {
      if (c + dc < 0 || c + dc > cols || r + dr > rows) return;
      const a = this.at(c, r); const b = this.at(c + dc, r + dr);
      links.push([a, b, Math.hypot(this.rest[a * 2] - this.rest[b * 2], this.rest[a * 2 + 1] - this.rest[b * 2 + 1]), k]);
      hard.push(firm);
    };
    // 先拉远的，再拉近的：近的最后说了算，纸才不会变长
    for (const [d, k, f] of [[8, 0.1, 0.42], [4, 0.22, 0.55], [2, 0.5, 0.8]]) for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) { link(c, r, d, 0, k, f); link(c, r, 0, d, k, f); link(c, r, d, d, k * 0.8, f * 0.9); link(c, r, -d, d, k * 0.8, f * 0.9); }
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) { link(c, r, 1, 1, 0.9); link(c, r, -1, 1, 0.9); link(c, r, 1, 0, 1); link(c, r, 0, 1, 1); }
    this.a = Int32Array.from(links, (l) => l[0]);
    this.b = Int32Array.from(links, (l) => l[1]);
    this.len = Float32Array.from(links, (l) => l[2]);
    this.k = Float32Array.from(links, (l) => l[3]);
    this.soft = this.k.slice();
    this.hard = Float32Array.from(hard);
    this.firm = 0;
    const idx = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) idx.push(this.at(c, r), this.at(c + 1, r), this.at(c, r + 1), this.at(c + 1, r), this.at(c + 1, r + 1), this.at(c, r + 1));
    this.index = Uint16Array.from(idx);
  }
  at(c, r) { return r * (this.cols + 1) + c; }
  /** 便签这么小的纸其实很挺。0 是能鼓能弯，1 是像张卡片，只肯弯出很浅的弧 */
  stiffen(q) {
    if (Math.abs(q - this.firm) < 0.02) return;
    this.firm = q;
    const { k, soft, hard } = this;
    for (let i = 0; i < k.length; i++) k[i] = soft[i] + (hard[i] - soft[i]) * q;
  }

  integrate(damp) {
    const { pos, prev } = this;
    for (let i = 0; i < pos.length; i++) {
      const v = clamp((pos[i] - prev[i]) * damp, -30, 30);
      prev[i] = pos[i];
      pos[i] += v;
    }
  }
  /** 空气：迎面推得动，侧着切过去几乎没阻力。纸会飘、会滑、会翻，全靠这一条 */
  air(gravity, face, side) {
    const { pos, prev, normal, n } = this;
    const f = 1 - Math.exp(-DT * face);
    const s = 1 - Math.exp(-DT * side);
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      const vx = pos[k] - prev[k]; const vy = pos[k + 1] - prev[k + 1]; const vz = pos[k + 2] - prev[k + 2];
      const d = (vx * normal[k] + vy * normal[k + 1] + vz * normal[k + 2]) * (f - s);
      prev[k] += normal[k] * d + vx * s;
      prev[k + 1] += normal[k + 1] * d + vy * s - gravity * DT * DT;
      prev[k + 2] += normal[k + 2] * d + vz * s;
    }
  }
  solve() {
    const { pos, a, b, len, k } = this;
    for (let i = 0; i < a.length; i++) {
      const p = a[i] * 3;
      const q = b[i] * 3;
      const dx = pos[q] - pos[p];
      const dy = pos[q + 1] - pos[p + 1];
      const dz = pos[q + 2] - pos[p + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
      const f = ((d - len[i]) / d) * 0.5 * k[i];
      pos[p] += dx * f; pos[p + 1] += dy * f; pos[p + 2] += dz * f;
      pos[q] -= dx * f; pos[q + 1] -= dy * f; pos[q + 2] -= dz * f;
    }
  }
  /** 往“平放、绕 at 转 angle、挪开 o”的样子靠拢 */
  toward(at, o, angle, z, k) {
    const { pos, rest } = this;
    const C = Math.cos(angle); const S = Math.sin(angle);
    for (let i = 0; i < this.n; i++) {
      const dx = rest[i * 2] - at.x; const dy = rest[i * 2 + 1] - at.y;
      pos[i * 3] += (at.x + o.x + dx * C - dy * S - pos[i * 3]) * k;
      pos[i * 3 + 1] += (at.y + o.y + dx * S + dy * C - pos[i * 3 + 1]) * k;
      pos[i * 3 + 2] += (z(dx, dy) - pos[i * 3 + 2]) * k;
    }
  }
  blend(q) { const { was, pos, show } = this; for (let i = 0; i < pos.length; i++) show[i] = was[i] + (pos[i] - was[i]) * q; }
  normals() {
    const { show: pos, normal, cols, rows } = this;
    let turn = 0;
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
      const l = this.at(Math.max(c - 1, 0), r) * 3; const q = this.at(Math.min(c + 1, cols), r) * 3;
      const t = this.at(c, Math.max(r - 1, 0)) * 3; const d = this.at(c, Math.min(r + 1, rows)) * 3;
      const ax = pos[q] - pos[l]; const ay = pos[q + 1] - pos[l + 1]; const az = pos[q + 2] - pos[l + 2];
      const bx = pos[d] - pos[t]; const by = pos[d + 1] - pos[t + 1]; const bz = pos[d + 2] - pos[t + 2];
      const nx = ay * bz - az * by; const ny = az * bx - ax * bz; const nz = ax * by - ay * bx;
      const m = Math.hypot(nx, ny, nz) || 1;
      const i = this.at(c, r) * 3;
      turn += Math.abs(nx / m - normal[i]) + Math.abs(ny / m - normal[i + 1]);
      normal[i] = nx / m; normal[i + 1] = ny / m; normal[i + 2] = nz / m;
    }
    this.turn = turn / this.n; // 这一帧纸面折来折去动了多少，沙沙声按它来
  }
  maxZ() { let z = 0; for (let i = 2; i < this.show.length; i += 3) z = Math.max(z, this.show[i]); return z; }
}

/** phase: held → (healing | flying) → over */
export class Tearing {
  constructor({ rect, seed }) {
    const r = (this.rand = rng(seed));
    this.rect = rect;
    this.hand = new Sheet(rect);
    this.jitter = Array.from({ length: this.hand.cols + 1 }, () => r());
    this.phase = 'held';
    this.t = 0;
    this.broken = 0;
    this.just = 0;
    this.pull = 0;
    this.gone = 0; // 裂到哪了，0..1
    this.angle = 0;
    this.spin = 0;
    this.v = { x: 0, y: 0 }; // 手的速度，松手时接着用
    this.owed = 0;
    this.slip = { x: 0, y: 0, z: 0, vx: 0, vy: 0 }; // 纸绷住了、跟不上手的那一点
    this.tug = { x: 0, y: 0, r: 0, vx: 0, vy: 0, vr: 0 }; // 留在桌上的那半张被扯动了多少
    this.mid = { x: rect.x + rect.w / 2, y: rect.y };
    this.debt = 0;
    this.flex = 0;
  }

  start(p) {
    const { hand, rect, jitter, rand: r } = this;
    const { cols } = hand;
    this.origin = p;
    this.pointer = { ...p };
    this.aim = { ...p };
    this.at = { x: clamp(p.x, rect.x + 4, rect.x + rect.w - 4), y: clamp(p.y, rect.y + 16, rect.y + rect.h - 6) };
    this.right = this.at.x > rect.x + rect.w / 2; // 从离手近的那头裂起
    this.eye = { x: this.right ? rect.x : rect.x + rect.w, y: rect.y }; // 眼睛正对着最后断的那一角
    this.ties = Array.from({ length: cols + 1 }, (_, c) => ({ c, i: hand.at(c, 0), order: (this.right ? cols - c : c) + jitter[c] * 1.2 })).sort((a, b) => a.order - b.order);
    const cx = rect.x + rect.w / 2 - this.at.x; const cy = rect.y + rect.h / 2 - this.at.y; const cl = Math.hypot(cx, cy);
    this.spine = cl > 12 ? { ax: cx / cl, ay: cy / cl } : { ax: 0, ay: 1 };
    let sum = 0; // 每根纤维结实程度不一样：有时卡一下，有时一连崩开几根
    for (const tie of this.ties) tie.need = sum += 0.35 + r() * 0.9 + (r() < 0.16 ? 1.9 : 0);
    for (const tie of this.ties) tie.need /= sum;
    this.anchor();
    this.grip = []; // 手指按住的一小块，越靠中间按得越牢
    for (let i = 0; i < hand.n; i++) {
      const dx = hand.rest[i * 2] - this.at.x;
      const dy = hand.rest[i * 2 + 1] - this.at.y;
      const d = Math.hypot(dx, dy);
      if (d < 20) this.grip.push([i, dx, dy, 1 - smooth(8, 24, d) * 0.7]);
    }
  }
  get off() { return this.broken >= this.ties.length; }
  get committed() { return this.pull >= ENOUGH; }
  get o() { return { x: this.aim.x - this.origin.x, y: this.aim.y - this.origin.y }; }

  /** 屏幕上的这一点，提到 z 那么高时实际在哪。这样画出来正好在鼠标底下 */
  under(x, y, z) { const { eye } = this; const q = 1 - z / EYE; return { x: eye.x + (x - eye.x) * q, y: eye.y + (y - eye.y) * q }; }
  /** 齿孔现在在哪：跟着桌上那半张一起被扯动 */
  anchor() {
    const { ties, hand: { rest }, tug, mid } = this;
    const C = Math.cos(tug.r); const S = Math.sin(tug.r);
    for (const tie of ties) {
      const dx = rest[tie.i * 2] - mid.x; const dy = rest[tie.i * 2 + 1] - mid.y;
      tie.x = mid.x + tug.x + dx * C - dy * S; tie.y = mid.y + tug.y + dx * S + dy * C;
    }
  }
  /** 桌上那半张：扯着的时候被带过去一点点；断开就干脆地回到原位，纸没有弹性，不会来回晃 */
  sway(D, o, held) {
    const { tug, at, mid, rect } = this;
    const on = held && !this.off;
    const m = on ? 1 - Math.exp(-D / 34) : 0;
    const x = on ? (o.x / (D || 1)) * m : 0; const y = on ? (o.y / (D || 1)) * m : 0;
    const turn = clamp(((at.x - mid.x) * y - (at.y - mid.y) * x) / (rect.w / 2), -1, 1) * 0.008;
    const w = 60; const c = 2 * w;
    for (const [k, v, to] of [['x', 'vx', x * TUG], ['y', 'vy', y * TUG], ['r', 'vr', turn]]) {
      tug[v] += ((to - tug[k]) * w * w - tug[v] * c) * DT;
      tug[k] += tug[v] * DT;
    }
  }
  /** 手松了还没断完：已经撕开不少、手上还带着劲，就顺势撕到底 */
  coast() {
    if (this.off) return false;
    if (this.committed || (this.broken > this.ties.length * 0.4 && Math.hypot(this.v.x, this.v.y) > 260)) { this.pull = Math.max(this.pull, ENOUGH); this.coasting = true; }
    return !!this.coasting;
  }

  release() {
    if (this.phase !== 'held') return;
    this.t = 0;
    if (!this.off) { this.phase = 'healing'; return; }
    this.phase = 'flying';
    this.phase0 = this.rand() * 6.28;
    const { hand, at, rand } = this;
    const o = this.o;
    const speed = Math.hypot(this.v.x, this.v.y);
    const k = Math.min(1, 1500 / (speed || 1));
    const vx = this.v.x * k; const vy = this.v.y * k;
    const turn = (this.right ? 1 : -1) * (1.1 + rand() * 0.8) + vx * 0.0012;
    const flip = 1.6 + rand() * 1.4; // 往后仰着翻
    const tilt = (rand() - 0.5) * 2.4;
    for (let i = 0; i < hand.n; i++) {
      const dx = hand.pos[i * 3] - at.x - o.x; const dy = hand.pos[i * 3 + 1] - at.y - o.y;
      hand.prev[i * 3] = hand.pos[i * 3] - (vx - dy * turn) * DT;
      hand.prev[i * 3 + 1] = hand.pos[i * 3 + 1] - (vy + dx * turn) * DT;
      hand.prev[i * 3 + 2] = hand.pos[i * 3 + 2] - (dy * flip + dx * tilt) * DT;
    }
  }

  /** 往前走 dt 秒。一帧里手挪动的路也分成小步走，不会一跳一跳 */
  advance(dt) {
    this.just = 0;
    this.owed = Math.min(this.owed + dt, 0.05);
    const n = Math.floor(this.owed / DT);
    const { x, y } = this.aim;
    if (this.coasting && this.phase === 'held') { this.pointer = { x: this.pointer.x + this.v.x * dt, y: this.pointer.y + this.v.y * dt }; }
    if (this.phase === 'held' && dt > 0) {
      const k = 1 - Math.exp(-dt * 70);
      this.last ??= { ...this.origin };
      this.v.x += ((this.pointer.x - this.last.x) / dt - this.v.x) * k;
      this.v.y += ((this.pointer.y - this.last.y) / dt - this.v.y) * k;
      this.last = { ...this.pointer };
    }
    const tx = this.pointer.x + this.v.x * LEAD; const ty = this.pointer.y + this.v.y * LEAD;
    for (let j = 1; j <= n && this.phase !== 'over'; j++) {
      if (this.phase === 'held') this.aim = { x: x + (tx - x) * (j / n), y: y + (ty - y) * (j / n) };
      this.hand.was.set(this.hand.pos);
      this.step();
      this.owed -= DT;
    }
    this.hand.blend(this.phase === 'over' ? 1 : clamp(this.owed / DT, 0, 1));
    this.hand.normals();
    if (dt > 0) this.flex += (this.hand.turn / dt - this.flex) * (1 - Math.exp(-dt * 60));
  }

  /** 手要去的地方，纸够不够得着：拉不长，所以离每个还连着的齿孔都不能比原来更远。返回够得着的地方，差多少记在 over 里 */
  reach(x, y, z) {
    const { ties, at, hand: { rest } } = this;
    const h = { x, y, z };
    for (let it = 0; it < 3; it++) for (let j = this.broken; j < ties.length; j++) {
      const { i, x: ax, y: ay } = ties[j];
      const dx = h.x - ax; const dy = h.y - ay;
      const d = Math.hypot(dx, dy, h.z);
      const m = Math.hypot(at.x - rest[i * 2], at.y - rest[i * 2 + 1]) * GROW + SLACK;
      if (d > m) { h.x = ax + (dx * m) / d; h.y = ay + (dy * m) / d; h.z *= m / d; }
    }
    h.over = Math.hypot(h.x - x, h.y - y);
    return h;
  }
  /** 手挪多远就裂到哪；纸绷得太紧，或者挪够了，就接着往下崩 */
  rip(z) {
    const { ties, hand } = this;
    if (this.off) return;
    const q = clamp((this.pull - START) / (ENOUGH - START), 0, 1);
    const goal = this.committed ? 1.01 : 0.93 * q; // 最后一角留着，扯到底才崩
    this.gone = Math.max(this.gone, Math.min(this.gone + DT * 14, this.gone + (goal - this.gone) * (1 - Math.exp(-DT * 170))));
    const snap = () => {
      const { c } = ties[this.broken++];
      for (let r = 0; r <= hand.rows; r++) hand.torn[hand.at(c, r)] = 1;
      this.just++;
    };
    while (this.broken < ties.length && ties[this.broken].need <= this.gone) snap();
    // 绷得越紧裂得越快，但裂口跑得再快也要时间
    const p = this.under(this.at.x + this.o.x, this.at.y + this.o.y, z);
    const { over } = this.reach(p.x, p.y, z);
    this.debt = over > GIVE ? this.debt + DT * (70 + 34 * (over - GIVE)) : 0;
    while (this.debt >= 1 && this.broken < ties.length * (this.pull < LEAST ? 0.85 : 1)) { this.debt--; snap(); }
    if (this.broken) this.gone = Math.max(this.gone, ties[this.broken - 1].need);
  }

  step() {
    this.t += DT;
    const { phase, hand, ties, at } = this;
    const { pos, rest } = hand;
    const o = this.o;
    const held = phase === 'held';
    const D = Math.hypot(o.x, o.y);
    const lift = Math.min(38, 6 + D * 0.75); // 捏着往自己这边提起来
    this.sway(D, o, held);
    this.anchor();
    if (held) { this.pull = Math.max(this.pull, D); this.rip(lift); }
    const free = this.off;

    if (phase === 'flying') { hand.air(980, 8.5, 0.9); this.ripple(); hand.integrate(1); } else hand.integrate(free ? 0.975 : 0.9);
    const { slip } = this;
    hand.stiffen(phase === 'flying' ? 0.7 : free ? 1 : 0.4 * (this.broken / ties.length));
    let gx = 0; let gy = 0; let gz = 0; // 手指捏住的那一点该在哪
    if (held) {
      const x = at.x + o.x; const y = at.y + o.y;
      const p = this.under(x, y, lift);
      const h = free ? { ...p, z: lift } : this.reach(p.x, p.y, lift);
      if (free) for (const [a, v] of [['x', 'vx'], ['y', 'vy']]) { slip[v] += (-slip[a] * 6400 - slip[v] * 160) * DT; slip[a] += slip[v] * DT; } // 断开就立刻回到手上，不冲过头
      else { const k = 1 - Math.exp(-DT * 160); slip.x += (h.x - p.x - slip.x) * k; slip.y += (h.y - p.y - slip.y) * k; }
      slip.z += (h.z - lift - slip.z) * (1 - Math.exp(-DT * 90));
      gx = p.x + slip.x; gy = p.y + slip.y; gz = lift + slip.z;
      let lean;
      if (free) {
        if (this.keep === undefined) { this.keep = this.angle = this.tilt(); this.spin *= 0.25; } // 断开时歪成什么样，捏在手里就还是什么样
        this.keep *= Math.exp(-DT * 1.1);
        lean = this.keep + clamp(this.v.x * 0.0002, -0.2, 0.2); // 空气拖着，往哪边甩就往哪边歪一点
      }
      else { // 只剩几根连着的时候，整片绕着那几根转
        const tie = ties[Math.min(ties.length - 1, this.broken)];
        const ax = at.x - rest[tie.i * 2]; const ay = at.y - rest[tie.i * 2 + 1]; const bx = h.x - tie.x; const by = h.y - tie.y;
        lean = clamp(Math.atan2(ax * by - ay * bx, ax * bx + ay * by), -0.6, 0.6) * smooth(0.45, 1, this.broken / ties.length);
      }
      this.spin += ((lean - this.angle) * (free ? 240 : 900) - this.spin * (free ? 31 : 55)) * DT;
      this.angle += this.spin * DT;
      if (free) { // 纸离开了，眼睛跟着纸走
        const m = hand.at(hand.cols >> 1, hand.rows >> 1) * 3; const k = 1 - Math.exp(-DT * 6);
        this.eye.x += (pos[m] - this.eye.x) * k; this.eye.y += (pos[m + 1] - this.eye.y) * k;
      }
    }
    if (held && !free && this.broken) this.curl();
    const C = Math.cos(this.angle); const S = Math.sin(this.angle);
    const kg = free ? 1 : 0.6;
    const n = phase === 'flying' ? 8 : ITER;
    for (let it = 0; it < n; it++) {
      if (held) for (const [i, dx, dy, w] of this.grip) {
        const k = kg * w;
        pos[i * 3] += (gx + dx * C - dy * S - pos[i * 3]) * k;
        pos[i * 3 + 1] += (gy + dx * S + dy * C - pos[i * 3 + 1]) * k;
        pos[i * 3 + 2] += (gz - pos[i * 3 + 2]) * k;
      }
      hand.solve();
      if (phase !== 'flying') for (let j = this.broken; j < ties.length; j++) this.tie(ties[j], pos);
    }
    if (held && free) { // 捏着一点，纸顺着“手指到纸心”这条线挺着，两边弯成很浅的一道弧：真纸只会朝一个方向弯
      const { ax, ay } = this.spine;
      hand.toward(at, { x: gx - at.x, y: gy - at.y }, this.angle, (dx, dy) => { const u = dx * ay - dy * ax; return gz - 4 + 0.0013 * u * u; }, 0.045);
    }
    if (phase === 'healing') {
      const q = Math.min(1, this.t / 0.2);
      hand.toward({ x: 0, y: 0 }, { x: 0, y: 0 }, 0, () => 0, 0.05 + 0.5 * q * q);
      if (this.t > 0.25) { hand.toward({ x: 0, y: 0 }, { x: 0, y: 0 }, 0, () => 0, 1); hand.torn.fill(0); this.phase = 'over'; this.result = 'healed'; }
    }
    if (phase === 'flying' && this.t >= FLY) { this.phase = 'over'; this.result = 'gone'; }
    if (phase !== 'flying') for (let i = 2; i < pos.length; i += 3) if (pos[i] < 0) pos[i] = 0;
  }
  /** 整片现在转了多少 */
  tilt() {
    const { pos, rest, n } = this.hand;
    let mx = 0; let my = 0; let c = 0; let s = 0;
    for (let i = 0; i < n; i++) { mx += pos[i * 3] / n; my += pos[i * 3 + 1] / n; }
    const rx = this.rect.x + this.rect.w / 2; const ry = this.rect.y + this.rect.h / 2;
    for (let i = 0; i < n; i++) { const ax = rest[i * 2] - rx; const ay = rest[i * 2 + 1] - ry; const bx = pos[i * 3] - mx; const by = pos[i * 3 + 1] - my; c += ax * bx + ay * by; s += ax * by - ay * bx; }
    return Math.atan2(s, c);
  }
  /** 刚撕开的那一段往人这边卷起来：离裂口越远，卷得越高 */
  curl() {
    const { hand, ties, broken, rect } = this;
    const tip = hand.rest[ties[broken < ties.length ? broken : broken - 1].i * 2];
    const { cols, rows, rest, pos, edge } = hand;
    for (let c = 0; c <= cols; c++) {
      const far = (this.right ? 1 : -1) * (rest[c * 2] - tip);
      if (far <= 0) continue;
      const up = 52 * (1 - Math.exp(-far / 90)) * Math.min(1, rect.h / 110);
      for (let r = 0; r <= rows; r++) {
        const i = hand.at(c, r);
        const k = 0.05 * Math.max(0, 1 - edge[i] / 62);
        if (k && pos[i * 3 + 2] < up) pos[i * 3 + 2] += (up - pos[i * 3 + 2]) * k;
      }
    }
  }
  /** 飘的时候气流一阵一阵托着纸面，边走边起伏 */
  ripple() {
    const { hand: { pos, normal, uv, n }, t, phase0 } = this;
    for (let i = 0; i < n; i++) {
      const f = 1100 * Math.sin(uv[i * 2] * 5 + uv[i * 2 + 1] * 2.4 - t * 11 + phase0) * DT * DT;
      pos[i * 3] += normal[i * 3] * f; pos[i * 3 + 1] += normal[i * 3 + 1] * f; pos[i * 3 + 2] += normal[i * 3 + 2] * f;
    }
  }
  /** 还没断的齿孔：能被扯开一点点，再多就拽住 */
  tie({ i, x, y }, pos) {
    const k = i * 3;
    const dx = pos[k] - x; const dy = pos[k + 1] - y; const dz = pos[k + 2];
    const d = Math.hypot(dx, dy, dz);
    const s = d > SLACK ? SLACK / d : 0.72;
    pos[k] = x + dx * s; pos[k + 1] = y + dy * s; pos[k + 2] = dz * s;
  }
  /** 飘到后半程慢慢淡掉 */
  get alpha() { return this.phase === 'flying' || this.result === 'gone' ? 1 - smooth(0.5, 1, this.t / FLY) : 1; }
}
