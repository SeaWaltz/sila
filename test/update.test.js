import { beforeEach, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Updater, fileFor, isGitHub, newer } from '../src/main/update.js';

test('版本号比大小', () => {
  for (const [a, b, want] of [['3.9.0', '3.8.1', true], ['3.10.0', '3.9.9', true], ['4.0.0', '3.99.99', true], ['3.8.1', '3.8.1', false], ['3.8.0', '3.8.1', false]]) expect(newer(a, b)).toBe(want);
});
test('每种电脑拿对应的文件', () => expect([['win32', 'x64'], ['darwin', 'arm64'], ['darwin', 'x64'], ['linux', 'x64']].map((x) => fileFor('3.9.0', ...x))).toEqual(['Sila-3.9.0-win-setup.exe', 'Sila-3.9.0-mac-arm64.dmg', 'Sila-3.9.0-mac-x64.dmg', null]));
test('只认 GitHub 的地址', () => {
  for (const [u, ok] of [['https://api.github.com/x', true], ['https://github.com/x', true], ['https://release-assets.githubusercontent.com/x', true], ['http://github.com/x', false], ['https://github.com.evil.example/x', false], ['https://evilgithub.com/x', false], ['https://githubusercontent.com.cn/x', false], ['file:///etc/passwd', false]]) expect(isGitHub(u)).toBe(ok);
});

const BODY = Buffer.from('新版安装包'.repeat(500)); const SHA = crypto.createHash('sha256').update(BODY).digest('hex'); const HOUR = 3600e3;
let kit; let local; let asked; let up; let release; let clock; const real = Date.now;
const make = (version = '3.8.1') => new Updater({ version, local, save() {}, kit: () => kit, on: () => local.on !== false, onChange() {} });
beforeEach(() => {
  clock = real(); Date.now = () => clock; asked = []; local = {}; console.error = () => {};
  release = { tag_name: 'v3.9.0', assets: ['mac-arm64.dmg', 'win-setup.exe'].map((x) => ({ name: `Sila-3.9.0-${x}`, size: BODY.length, digest: `sha256:${SHA}`, browser_download_url: `https://github.com/SeaWaltz/sila/releases/download/v3.9.0/Sila-3.9.0-${x}` })) };
  kit = { platform: 'win32', arch: 'x64', dir: path.join(os.tmpdir(), `sila-up-${process.pid}`), can: () => true, installed: [],
    get: async (url) => { asked.push(url); if (!release) throw new Error('断网'); return release.to && asked.length === 1 ? { status: 301, headers: { location: release.to }, text: '' } : { status: release.status ?? 200, headers: {}, text: JSON.stringify(release) }; },
    download: async (url, file, { onPart }) => { onPart(BODY.length / 2); fs.writeFileSync(file, kit.body ?? BODY); onPart(BODY.length); }, install: (f) => kit.installed.push(f) };
  up = make();
});
const settle = () => new Promise((r) => setTimeout(r, 5));

test('打开一分钟后问一次，之后一天一次；关掉就不问', async () => {
  up.beat(clock); expect(asked.length).toBe(0); clock += 61e3; up.beat(clock); await settle(); expect(asked).toEqual(['https://api.github.com/repos/SeaWaltz/sila/releases/latest']);
  clock += 23 * HOUR; up.beat(clock); await settle(); expect(asked.length).toBe(1); clock += 2 * HOUR; up.beat(clock); await settle(); expect(asked.length).toBe(2);
  local.on = false; clock += 48 * HOUR; up.beat(clock); await settle(); expect(asked.length).toBe(2); expect(up.tip()).toBe(null);
});
test('没有新版、版本更旧、断网、GitHub 出错：都不吭声', async () => {
  for (const r of [{ tag_name: 'v3.8.1' }, { tag_name: 'v3.7.0' }, { tag_name: 'nightly' }, { status: 403 }, null]) { release = r; await up.check(); expect(up.tip()).toBe(null); expect(up.phase).toBe('idle'); }
  expect(up.fail).toBe(true);
});
test('断网一小时后再试', async () => { release = null; clock += 61e3; up.beat(clock); await settle(); clock += HOUR / 2; up.beat(clock); await settle(); expect(asked.length).toBe(1); clock += HOUR; up.beat(clock); await settle(); expect(asked.length).toBe(2); });
test('有新版就说；重新打开还记得；装上以后不再说', async () => { await up.check(); expect(up.tip()).toEqual({ kind: 'update', version: '3.9.0' }); expect(make().tip()).toEqual({ kind: 'update', version: '3.9.0' }); expect(make('3.9.0').tip()).toBe(null); });
test('先不用：一星期后再提，更新的版本马上提', async () => {
  await up.check(); up.skip(); expect(up.tip()).toBe(null); expect(make().tip()).toBe(null); expect(up.view().version).toBe('3.9.0'); clock += 8 * 24 * HOUR; expect(up.tip().kind).toBe('update');
  up.skip(); release.tag_name = 'v3.10.0'; await up.check(); expect(up.tip()).toEqual({ kind: 'update', version: '3.10.0' });
});
test('下载、核对、再等人点一下才装', async () => { await up.check(); expect(await up.get()).toBe(true); expect(up.tip()).toEqual({ kind: 'ready', version: '3.9.0' }); expect(kit.installed).toEqual([]); up.install(); expect(path.basename(kit.installed[0])).toBe('Sila-3.9.0-win-setup.exe'); });
test('内容被换过：不打开，删掉', async () => { await up.check(); kit.body = Buffer.from(BODY); kit.body[3] ^= 1; await up.get(); expect(up.tip()).toEqual({ kind: 'broke' }); up.install(); expect(kit.installed).toEqual([]); expect(fs.existsSync(kit.dir)).toBe(false); });
test('只下了一半：不算下好', async () => { await up.check(); kit.body = BODY.subarray(0, 99); await up.get(); expect(up.tip()).toEqual({ kind: 'broke' }); });
test('没有指纹、不是 GitHub 的地址、免安装的：不自己下，去开网页', async () => {
  for (const f of [() => { release.assets[1].digest = null; }, () => { release.assets[1].digest = `sha256:${SHA}`; release.assets[1].browser_download_url = 'https://evil.example/a.exe'; }, () => { release.assets = []; }]) { f(); await up.check(); expect(up.tip().kind).toBe('update'); expect(await up.get()).toBe(false); expect(up.phase).toBe('idle'); }
  kit.can = () => false; expect(up.view().self).toBe(false);
});
test('取消下载：停下来，不说没下成', async () => {
  await up.check(); kit.download = (u, f, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('取消了')))); const going = up.get(); await settle(); expect(up.tip()).toEqual({ kind: 'getting', part: 0 }); up.cancel(); await going; expect(up.phase).toBe('idle'); expect(up.tip()).toBe(null);
});
test('仓库改了名：跟着 GitHub 跳转，跳到别处就停', async () => {
  release.to = 'https://api.github.com/repositories/1/releases/latest'; await up.check(); expect(asked[1]).toBe(release.to); expect(up.tip().kind).toBe('update');
  asked = []; up = make(); local.update = {}; up.found = null; release.to = 'https://evil.example/'; await up.check(); expect(asked.length).toBe(1); expect(up.tip()).toBe(null);
});
test('收尾', () => { Date.now = real; });
