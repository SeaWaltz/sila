// 设置里能选的时区。常用的写中文城市名，其余的都能选到，名字用系统给的。
const COMMON = [
  ['Asia/Shanghai', '北京'], ['Asia/Hong_Kong', '香港'], ['Asia/Taipei', '台北'], ['Asia/Tokyo', '东京'], ['Asia/Seoul', '首尔'],
  ['Asia/Singapore', '新加坡'], ['Asia/Kuala_Lumpur', '吉隆坡'], ['Asia/Bangkok', '曼谷'], ['Asia/Saigon', '胡志明市'], ['Asia/Jakarta', '雅加达'],
  ['Asia/Calcutta', '新德里'], ['Asia/Dubai', '迪拜'], ['Europe/Moscow', '莫斯科'], ['Europe/Istanbul', '伊斯坦布尔'], ['Africa/Cairo', '开罗'],
  ['Europe/Paris', '巴黎'], ['Europe/Berlin', '柏林'], ['Europe/Rome', '罗马'], ['Europe/Madrid', '马德里'], ['Europe/London', '伦敦'],
  ['America/New_York', '纽约'], ['America/Toronto', '多伦多'], ['America/Chicago', '芝加哥'], ['America/Denver', '丹佛'],
  ['America/Los_Angeles', '洛杉矶'], ['America/Vancouver', '温哥华'], ['Pacific/Honolulu', '檀香山'], ['America/Sao_Paulo', '圣保罗'],
  ['Australia/Sydney', '悉尼'], ['Australia/Melbourne', '墨尔本'], ['Australia/Perth', '珀斯'], ['Pacific/Auckland', '奥克兰'],
];
const NAMES = new Map(COMMON);
const part = (id, name, t) => new Intl.DateTimeFormat('zh-CN', { timeZone: id, timeZoneName: name }).formatToParts(t).find((p) => p.type === 'timeZoneName').value;

/** 「北京」；没有中文城市名的写成「尼泊尔时间 Kathmandu」 */
export function zoneName(id) {
  if (NAMES.has(id)) return NAMES.get(id);
  const city = id.split('/').at(-1).replaceAll('_', ' ');
  const area = part(id, 'longGeneric', Date.now());
  return area.includes(city) || /^GMT/.test(area) ? city : `${area} ${city}`;
}
const minutes = (id, t) => { const [, s, h, m] = /GMT(?:([+-])(\d+)(?::(\d+))?)?/.exec(part(id, 'shortOffset', t).replace('−', '-')) ?? []; return s ? (s === '-' ? -1 : 1) * (+h * 60 + +(m ?? 0)) : 0; };
/** 「UTC+8」，夏令时会跟着变 */
export function zoneOffset(id, t = Date.now()) {
  const n = minutes(id, t);
  const m = Math.abs(n) % 60;
  return `UTC${n < 0 ? '-' : '+'}${Math.floor(Math.abs(n) / 60)}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}
/** 选单里的两组：常用的按从东亚往外排，其余的按时差排 */
export function zoneChoices(t = Date.now()) {
  const label = (id) => [id, `${zoneName(id)}（${zoneOffset(id, t)}）`];
  const rest = Intl.supportedValuesOf('timeZone').filter((id) => !NAMES.has(id) && id.includes('/')).map((id) => [minutes(id, t), ...label(id)])
    .sort((a, b) => a[0] - b[0] || (a[2] < b[2] ? -1 : 1)).map(([, ...x]) => x);
  return [['常用', COMMON.map(([id]) => label(id))], ['其他地方', rest]];
}
