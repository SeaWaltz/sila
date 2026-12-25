// 有没有新版：每天去 GitHub 问一次最新版是多少，有就在纸顶上说一句。下载完核对过指纹才会打开。
// 真去联网、下载、安装的事由 kit 管，测试时换成假的：
// kit = { platform, arch, dir, can(), get(url) → { status, headers, text }, download(url, file, { ok, onPart, signal }), install(file), allowed?, latest? }
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const LATEST = 'https://api.github.com/repos/SeaWaltz/sila/releases/latest';
export const PAGE = 'https://github.com/SeaWaltz/sila/releases/latest';

/** 只跟 GitHub 自己的地址打交道 */
export function isGitHub(url) {
  const u = new URL(url);
  return u.protocol === 'https:' && /^((api\.)?github\.com|([\w-]+\.)+githubusercontent\.com)$/.test(u.hostname);
}
/** a 比 b 新 */
export function newer(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
export const fileFor = (version, platform, arch) => (platform === 'win32' ? `Sila-${version}-win-setup.exe` : platform === 'darwin' ? `Sila-${version}-mac-${arch === 'arm64' ? 'arm64' : 'x64'}.dmg` : null);

async function digest(file) {
  const h = crypto.createHash('sha256');
  for await (const part of fs.createReadStream(file)) h.update(part);
  return h.digest('hex');
}

export class Updater {
  /** local.update 只留在本机：{ at: 上次问到的时间, found: 问到的新版, skip: 先不用的那一版, until: 到什么时候再提 } */
  constructor({ version, local, save, kit, on, onChange }) {
    Object.assign(this, { version, local, save, kit, on, onChange });
    this.phase = 'idle'; // asking 正在问，getting 正在下载，ready 下好了，broke 没下载成
    const { found } = this.memo;
    this.found = found && newer(found.version, version) ? found : null; // 重新打开也还记得有新版
    this.fail = false;
    this.next = Date.now() + 60_000; // 刚打开时先忙别的
    this.later = false;
  }

  get memo() { return (this.local.update ??= {}); }
  set(patch) { Object.assign(this, patch); this.onChange(); }

  /** 每隔几秒叫一次，一天只真的去问一次 */
  beat(now) {
    if (!this.on() || this.phase !== 'idle' || now < this.next || now < (this.memo.at ?? 0) + DAY) return;
    this.check();
  }

  async check() {
    if (this.phase !== 'idle') return;
    this.set({ phase: 'asking' });
    try { fs.rmSync(this.kit().dir, { recursive: true, force: true }); } catch { /* 装完剩下的安装包，删不掉下次再删 */ }
    try {
      const { allowed = isGitHub, latest = LATEST, platform, arch } = this.kit();
      let url = latest;
      let r;
      for (let hop = 0; hop < 4; hop++) { // 仓库改过名会跳转
        if (!allowed(url)) throw new Error('要去的不是 GitHub，停下了');
        r = await this.kit().get(url);
        if (r.status < 300 || r.status >= 400 || !r.headers.location) break;
        url = new URL(r.headers.location, url).href;
      }
      if (r.status !== 200) throw new Error(`GitHub 回了 ${r.status}`);
      const d = JSON.parse(r.text);
      const version = /^v?(\d+\.\d+\.\d+)$/.exec(d.tag_name)?.[1];
      if (!version) throw new Error('看不懂版本号');
      const a = d.assets?.find((x) => x.name === fileFor(version, platform, arch));
      this.found = newer(version, this.version) ? { version, url: a?.browser_download_url, size: a?.size, sha: /^sha256:([\da-f]{64})$/.exec(a?.digest)?.[1] } : null;
      this.memo.at = Date.now();
      this.memo.found = this.found;
      this.save();
      this.fail = false;
    } catch (e) {
      console.error('没问到最新版', e.message);
      this.fail = true;
      this.next = Date.now() + HOUR;
    }
    this.set({ phase: 'idle' });
  }

  /** 能自己下载安装的就下载，不能的告诉外面去开网页 */
  async get() {
    const f = this.found;
    if (!f || !['idle', 'broke'].includes(this.phase)) return true;
    const { allowed = isGitHub, can, dir, download } = this.kit();
    if (!can() || !f.url || !f.sha || !allowed(f.url)) return false;
    this.stop = new AbortController();
    const { signal } = this.stop;
    this.set({ phase: 'getting', part: 0, later: false });
    let told = Date.now();
    const file = path.join(dir, path.basename(new URL(f.url).pathname));
    try {
      fs.rmSync(dir, { recursive: true, force: true }); // 上次下的不留
      fs.mkdirSync(dir, { recursive: true });
      await download(f.url, file, { ok: allowed, signal, onPart: (n) => { const part = Math.min(99, Math.floor((n / f.size) * 100)); if (part > this.part && Date.now() - told >= 250) { told = Date.now(); this.set({ part }); } } }); // 说得太密，界面反而来不及画
      if (signal.aborted) throw new Error('取消了');
      if (fs.statSync(file).size !== f.size || (await digest(file)) !== f.sha) throw new Error('下载的文件和发布的不一样');
      this.set({ phase: 'ready', file });
    } catch (e) {
      fs.rmSync(dir, { recursive: true, force: true });
      if (!signal.aborted) console.error('新版没下载成', e.message);
      if (this.stop?.signal === signal) this.set({ phase: signal.aborted ? 'idle' : 'broke' });
    }
    return true;
  }
  cancel() { this.stop?.abort(); this.skip(); }
  install() { if (this.phase === 'ready') return this.kit().install(this.file); }
  /** 先不用：一星期后再提，出了更新的版本马上提 */
  skip() {
    if (!this.found) return;
    Object.assign(this.memo, { skip: this.found.version, until: Date.now() + 7 * DAY });
    this.save();
    this.set({ later: true, phase: this.phase === 'broke' ? 'idle' : this.phase });
  }

  /** 纸顶上该说哪一句 */
  tip() {
    if (this.phase === 'getting') return { kind: 'getting', part: this.part };
    if (this.phase === 'ready' && !this.later) return { kind: 'ready', version: this.found.version };
    if (this.phase === 'broke') return { kind: 'broke' };
    const { skip, until } = this.memo;
    if (this.phase === 'ready' || !this.found || !this.on() || (skip === this.found.version && Date.now() < until)) return null;
    return { kind: 'update', version: this.found.version };
  }
  view() { return { phase: this.phase, part: this.part, version: this.found?.version ?? null, at: this.memo.at ?? null, fail: this.fail, self: this.kit().can() }; }
}
