// Mac：通过随附的小程序 sila-reminders 读写苹果自带的“提醒事项”，由系统同步到 iPhone。
import { spawn } from 'node:child_process';
import { PhoneError } from './phone.js';
import { zoneId } from '../shared/time.js';

const LIST = '撕啦';

function ask(tool, req, patience = 20_000) {
  return new Promise((resolve, reject) => {
    // “提醒事项”存响铃时间只记几点几分，不记时区，手机按自己的时区去响。所以小程序得在选定的时区里跑，存和读都按它算
    const p = spawn(tool, [], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, TZ: zoneId() } });
    const timer = setTimeout(() => p.kill(), patience);
    let out = '';
    p.stdout.setEncoding('utf8').on('data', (s) => { out += s; });
    p.stdin.on('error', () => {});
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', () => {
      clearTimeout(timer);
      let r;
      try { r = JSON.parse(out); } catch { return reject(new Error('“提醒事项”没有回应')); }
      if (r.error) reject(['access', 'ask', 'nocloud'].includes(r.error) ? new PhoneError(r.error) : new Error(r.error));
      else resolve(r);
    });
    p.stdin.end(JSON.stringify({ list: LIST, ...req }));
  });
}

export const reminders = (tool) => ({
  way: 'reminders',
  every: 2 * 60_000,
  zone: zoneId,
  alarms: true,
  connect: () => ask(tool, { op: 'ask' }, 5 * 60_000), // 系统会弹窗问人，慢慢等
  pull: async () => (await ask(tool, { op: 'pull' })).items ?? null,
  async push(put, remove, wrote) {
    const r = await ask(tool, { op: 'push', put, remove: remove.map((x) => x.ref) });
    for (const x of r.put) wrote(x.key, x.ref, x.due);
    for (const x of remove) wrote(x.key, null);
    return r.alarm;
  },
});
