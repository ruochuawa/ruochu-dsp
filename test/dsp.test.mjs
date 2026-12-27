import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  applyFilter,
  designBiquad,
  designFir,
  exportFilterHeader,
  fftRadix2,
  freqResponse,
  impulseResponse,
  isStable,
  magPhaseAt,
  parseHeaderCoeffs,
  parsevalEnergy,
  peakBin,
  pullPolesInside,
  spectrumDb,
  stabilizeFilter,
  synthesize,
  toneAmplitude,
} from '../src/dsp.js';

const root = path.dirname(fileURLToPath(import.meta.url));

test('Radix-2 FFT 单频峰值定位准确且满足 Parseval 能量守恒', () => {
  const fs = 1000;
  const n = 1024;
  const f0 = 125;
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.sin((2 * Math.PI * f0 * i) / fs);
  const spec = spectrumDb(x, fs);
  const k = peakBin(spec.magDb);
  const freq = (k * fs) / n;
  assert.equal(freq, f0);

  const energy = parsevalEnergy(x);
  assert.ok(Math.abs(energy.time - energy.freq) < 1e-9, `Parseval 误差 ${Math.abs(energy.time - energy.freq)}`);

  const re = Float64Array.from([1, 0, -1, 0]);
  const im = new Float64Array(4);
  fftRadix2(re, im);
  assert.ok(Math.abs(re[1] - 2) < 1e-12);
});

test('FIR 线性相位系数对称，低通对高频干扰衰减超过 25 dB', () => {
  const fir = designFir({ order: 31, fs: 1000, mode: 'lowpass', window: 'hamming', fc: 40 });
  for (let i = 0; i < fir.h.length; i++) {
    assert.ok(Math.abs(fir.h[i] - fir.h[fir.h.length - 1 - i]) < 1e-12, `系数 ${i} 应对称`);
  }

  const fs = 1000;
  const n = 2048;
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = Math.sin((2 * Math.PI * 8 * i) / fs) + Math.sin((2 * Math.PI * 180 * i) / fs);
  }
  const y = applyFilter(x, fir);
  const skip = 200;
  const xin = x.slice(skip);
  const yin = y.slice(skip);
  const aIn = toneAmplitude(xin, fs, 180);
  const aOut = toneAmplitude(yin, fs, 180);
  const atten = 20 * Math.log10(aIn / Math.max(aOut, 1e-12));
  assert.ok(atten > 25, `高频衰减应超过 25 dB，实测 ${atten}`);
});

test('IIR Notch 对 50 Hz 衰减超过 20 dB 且通带保持', () => {
  const fs = 1000;
  const notch = designBiquad({ fs, mode: 'notch', fc: 50, Q: 10 });
  const n = 4096;
  const mk = (f) => {
    const x = new Float64Array(n);
    for (let i = 0; i < n; i++) x[i] = Math.sin((2 * Math.PI * f * i) / fs);
    return x;
  };
  const y50 = applyFilter(mk(50), notch);
  const y12 = applyFilter(mk(12), notch);
  const skip = 800;
  const a50 = toneAmplitude(y50.slice(skip), fs, 50);
  const a12 = toneAmplitude(y12.slice(skip), fs, 12);
  const atten = -20 * Math.log10(Math.max(a50, 1e-12));
  const pass = 20 * Math.log10(Math.max(a12, 1e-12));
  assert.ok(atten > 20, `50 Hz 衰减应超过 20 dB，实测 ${atten}`);
  assert.ok(pass > -1.5, `通带 12 Hz 应基本保持，实测 ${pass} dB`);
});

test('Z 平面稳定性：|p| < 1 稳定，|p| >= 1 不稳定，并可拉回稳定区', () => {
  assert.equal(isStable([{ re: 0.4, im: 0.3 }, { re: 0.4, im: -0.3 }]), true);
  assert.equal(isStable([{ re: 1, im: 0 }]), false);
  assert.equal(isStable([{ re: 0.2, im: 1.1 }]), false);

  const pulled = pullPolesInside([{ re: 1.2, im: 0.3 }]);
  assert.ok(Math.hypot(pulled[0].re, pulled[0].im) < 1);

  const notch = designBiquad({ fs: 1000, mode: 'notch', fc: 50, Q: 8 });
  assert.equal(isStable(notch.poles), true);
  const unstable = {
    ...notch,
    poles: [{ re: 1.05, im: 0.1 }, { re: 1.05, im: -0.1 }],
  };
  const safe = stabilizeFilter({ ...notch, poles: unstable.poles, zeros: notch.zeros, biquad: notch.biquad, kind: 'iir', fs: 1000 });
  assert.equal(isStable(safe.poles), true);
});

test('C 头文件导出格式完整且系数与设计结果一致', () => {
  const fir = designFir({ order: 21, fs: 1000, mode: 'lowpass', window: 'hann', fc: 60 });
  const firH = exportFilterHeader(fir);
  assert.match(firH, /#ifndef RUOCHU_FILTER_COEFFS_H/);
  assert.match(firH, /fir_coeffs\[FIR_LEN\]/);
  assert.match(firH, /y\[n\] = h\[0\]\*x\[n\]/);
  const parsedFir = parseHeaderCoeffs(firH);
  assert.equal(parsedFir.h.length, fir.h.length);
  for (let i = 0; i < fir.h.length; i++) {
    assert.ok(Math.abs(parsedFir.h[i] - fir.h[i]) < 1e-7, `FIR 系数 ${i} 不一致`);
  }

  const iir = designBiquad({ fs: 1000, mode: 'notch', fc: 50, Q: 8 });
  const iirH = exportFilterHeader(iir);
  assert.match(iirH, /biquad_b0/);
  assert.match(iirH, /y\[n\] = b0\*x\[n\] \+ b1\*x\[n-1\] \+ b2\*x\[n-2\] - a1\*y\[n-1\] - a2\*y\[n-2\]/);
  const parsedIir = parseHeaderCoeffs(iirH);
  for (const key of ['b0', 'b1', 'b2', 'a1', 'a2']) {
    assert.ok(Math.abs(parsedIir.biquad[key] - iir.biquad[key]) < 1e-7, `${key} 不一致`);
  }
});

test('冲激响应频谱与解析频响一致，serve.mjs 默认监听 4190', async () => {
  const fir = designFir({ order: 31, fs: 1000, mode: 'lowpass', window: 'hamming', fc: 80 });
  const h = impulseResponse(fir, 256);
  const spec = spectrumDb(h, fir.fs);
  const resp = freqResponse(fir, 129);
  for (const f of [0, 40, 80, 160, 250]) {
    const k = Math.round((f * spec.n) / fir.fs);
    const magFft = 10 ** (spec.magDb[k] / 20) * spec.n;
    const magH = magPhaseAt(fir, f).mag;
    assert.ok(Math.abs(magFft - magH) < 0.08, `f=${f} 冲激频谱 ${magFft} 与频响 ${magH} 不一致`);
  }
  assert.ok(resp.magDb[0] > -0.2);

  const serveSrc = fs.readFileSync(path.join(root, '..', 'serve.mjs'), 'utf8');
  assert.match(serveSrc, /PORT \|\| 4190/);
  assert.match(serveSrc, /HOST \|\| '127\.0\.0\.1'/);

  const port = 4197;
  const child = spawn(process.execPath, ['serve.mjs'], {
    cwd: path.join(root, '..'),
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('preview 启动超时')), 4000);
      child.stdout.on('data', (buf) => {
        if (String(buf).includes(`:${port}`)) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`preview 提前退出 ${code}`));
      });
    });
    const home = await fetch(`http://127.0.0.1:${port}/`);
    const missing = await fetch(`http://127.0.0.1:${port}/no-such-file`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /若初数字信号处理/);
    assert.equal(missing.status, 404);
  } finally {
    child.kill();
  }
});

test('双音含噪信号同时包含有用低频与 50 Hz 工频分量', () => {
  const sig = synthesize('noisy', { fs: 1000, n: 2048, f0: 8, fMains: 50, noise: 0.05, seed: 3 });
  const a8 = toneAmplitude(sig.x, 1000, 8);
  const a50 = toneAmplitude(sig.x, 1000, 50);
  assert.ok(a8 > 0.7);
  assert.ok(a50 > 0.35);
});
