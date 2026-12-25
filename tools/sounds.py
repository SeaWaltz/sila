# 把真实撕纸的录音（全部 CC0，来自 freesound.org）剪成 src/renderer/paper.wav 和 paper-map.js。
# 用法：python tools/sounds.py <放 wav 的文件夹>   文件名是录音编号：367684 870033 392616 406402
import sys, wave, json, numpy as np
SR = 44100
src = sys.argv[1]
def load(i):
    w = wave.open(f'{src}/{i}.wav'); assert w.getframerate() == SR and w.getnchannels() == 1
    a = np.frombuffer(w.readframes(w.getnframes()), '<i2').astype(float) / 32768
    F = np.fft.rfft(a); f = np.fft.rfftfreq(len(a), 1 / SR); F *= 1 / np.sqrt(1 + (130 / np.maximum(f, 1)) ** 6)  # 去掉话筒的低频轰鸣
    return np.fft.irfft(F, len(a))
R = {i: load(i) for i in (367684, 870033, 392616, 406402)}
cut = lambda i, a, b: R[i][int(a * SR):int(b * SR)].copy()
rms = lambda a, ms: np.sqrt(np.convolve(a * a, np.ones(int(SR * ms / 1000)) / int(SR * ms / 1000), 'same') + 1e-12)
def level(a, ms=26, to=0.16):  # 把忽大忽小压平：多响由撕得多快说了算；细小的起伏留着
    return a / rms(a, ms) * to
def join(parts, ms=9):  # 首尾交叠着接起来，最后再跟开头接上，能一直循环
    n = int(SR * ms / 1000); q = np.sqrt(np.linspace(0, 1, n)); o = parts[0]
    for p in parts[1:]: o = np.concatenate([o[:-n], o[-n:] * q[::-1] + p[:n] * q, p[n:]])
    return np.concatenate([o[-n:] * q[::-1] + o[:n] * q, o[n:-n]])
def ticks():  # 慢慢撕时一粒一粒崩开的脆响
    out = []
    for i, a, b in ((870033, 2.45, 3.48), (870033, 4.0, 5.62), (870033, 6.25, 6.6), (392616, 0.2, 0.3), (392616, 2.85, 3.05)):
        x = cut(i, a, b); hp = np.diff(x, prepend=0); e = rms(hp, 1.2); base = np.median(e); k = 0
        order = np.argsort(-e); taken = []
        for p in order:
            if e[p] < base * 7: break
            if p < 200 or p > len(x) - 2400 or any(abs(p - t) < 1300 for t in taken): continue
            taken.append(p)
        for p in taken:
            s = max(0, p - 110); g = x[s:s + 2200].copy(); n = len(g)
            env = np.exp(-np.maximum(0, np.arange(n) - 500) / 420); env[:40] *= np.linspace(0, 1, 40)
            g *= env; g[-200:] *= np.linspace(1, 0, 200); out.append((e[p] / base, g / np.abs(g).max() * 0.7))
    out.sort(key=lambda t: -t[0]); return [g for _, g in out[:26]]
def once(i, a, b, fin=4, fout=30, peak=0.8):
    x = cut(i, a, b); n = int(SR * fin / 1000); m = int(SR * fout / 1000); x[:n] *= np.linspace(0, 1, n); x[-m:] *= np.linspace(1, 0, m) ** 2
    return x / np.abs(x).max() * peak
parts = {
    'fast': [join([level(cut(367684, 0.33, 0.62)), level(cut(367684, 3.49, 3.555)), level(cut(367684, 6.60, 6.665)), level(cut(392616, 2.0, 2.4)), level(cut(392616, 5.55, 5.95))])],
    'slow': [join([level(cut(870033, 7.55, 8.03), 60), level(cut(392616, 7.2, 7.7), 60), level(cut(392616, 3.3, 3.72), 60), level(cut(870033, 0.55, 1.1), 60)])],
    'tick': ticks(),
    'end': [once(870033, 5.675, 5.80), once(870033, 3.53, 3.68), once(870033, 1.27, 1.42)],
    'rustle': [once(406402, a, a + d, 6, 40, 0.5) for a, d in ((0.42, 0.13), (0.70, 0.12), (1.02, 0.14), (1.24, 0.13), (1.36, 0.12), (4.95, 0.12), (6.38, 0.13), (6.88, 0.14))],
}
gap = np.zeros(int(SR * 0.02)); buf = [gap]; at = len(gap); where = {}
for k, l in parts.items():
    where[k] = []
    for x in l: where[k].append([round(at / SR, 5), round(len(x) / SR, 5)]); buf += [x, gap]; at += len(x) + len(gap)
a = np.clip(np.concatenate(buf), -0.98, 0.98)
w = wave.open('src/renderer/paper.wav', 'w'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((a * 32767).astype('<i2').tobytes()); w.close()
open('src/renderer/paper-map.js', 'w').write('// 由 tools/sounds.py 生成：paper.wav 里每一段从第几秒开始、多长\nexport default ' + json.dumps(where) + ';\n')
print({k: len(v) for k, v in where.items()}, f'{at / SR:.2f}s', len(a) * 2 // 1024, 'KB')
