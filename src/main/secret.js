// 一小段要保密的字存在哪。Mac 用系统自带的 security 存进“钥匙串”：撕啦没有苹果的开发者签名，
// 自己去存的话，每次更新后系统都当它是另一个 App，会弹出来要登录密码。Windows 用系统的加密，见 main.js。
import { spawn } from 'node:child_process';

/** file：换一个钥匙串文件，只有测试用 */
export function keychain({ service, account, file = '', bin = '/usr/bin/security' }) {
  const run = (args, input = '') => new Promise((resolve) => {
    const p = spawn(bin, args, { stdio: ['pipe', 'pipe', 'ignore'] });
    const out = [];
    p.stdout.on('data', (d) => out.push(d));
    p.on('error', () => resolve(null));
    p.on('close', (code) => resolve(code === 0 ? Buffer.concat(out).toString('utf8') : null));
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
  const where = file ? [file] : [];
  const it = {
    async load() {
      const got = await run(['find-generic-password', '-s', service, '-a', account, '-w', ...where]);
      return got === null ? null : Buffer.from(got.trim(), 'base64').toString('utf8');
    },
    /** 走标准输入，不写在命令行上：命令行别的程序看得见 */
    async save(text) {
      if (!text) { await run(['delete-generic-password', '-s', service, '-a', account, ...where]); return (await it.load()) === null; }
      const quote = (s) => `"${s.replace(/[\\"]/g, '\\$&')}"`;
      await run(['-i'], `add-generic-password -U -s ${quote(service)} -a ${quote(account)} -w ${Buffer.from(text).toString('base64')} ${where.map(quote).join('')}\n`);
      return (await it.load()) === text;
    },
  };
  return it;
}
