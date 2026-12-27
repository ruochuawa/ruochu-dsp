/** 纯计算 DSP：信号合成、FIR/IIR 设计、FFT、零极点与 C 头文件导出。 */

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

export function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

export function db(mag, floor = 1e-12) {
  return 20 * Math.log10(Math.max(mag, floor));
}

class Lcg {
  constructor(seed = 1) {
    this.s = seed >>> 0;
  }
  next() {
    this.s = (1664525 * this.s + 1013904223) >>> 0;
    return this.s / 0x100000000;
  }
  signed() {
    return this.next() * 2 - 1;
  }
}

export function synthesize(preset, opt = {}) {
  const fs = opt.fs ?? 1000;
  const n = opt.n ?? 1024;
  const f0 = opt.f0 ?? 8;
  const fNoise = opt.fNoise ?? 180;
  const fMains = opt.fMains ?? 50;
  const noise = opt.noise ?? 0.18;
  const amp = opt.amp ?? 1;
  const rng = new Lcg(opt.seed ?? 7);
  const x = new Float64Array(n);
  const t = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const ti = i / fs;
    t[i] = ti;
    if (preset === 'impulse') {
      x[i] = i === 0 ? amp : 0;
    } else if (preset === 'chirp') {
      const f1 = opt.f1 ?? 20;
      const f2 = opt.f2 ?? 220;
      const T = n / fs;
      const k = (f2 - f1) / T;
      x[i] = amp * Math.sin(2 * Math.PI * (f1 * ti + 0.5 * k * ti * ti));
    } else if (preset === 'square') {
      const f = f0;
      let s = 0;
      for (let h = 1; h <= 9; h += 2) s += Math.sin(2 * Math.PI * h * f * ti) / h;
      x[i] = amp * (4 / Math.PI) * s;
    } else {
      x[i] =
        amp * Math.sin(2 * Math.PI * f0 * ti) +
        0.55 * Math.sin(2 * Math.PI * fMains * ti) +
        0.28 * Math.sin(2 * Math.PI * fNoise * ti) +
        noise * rng.signed();
    }
  }
  return { t, x, fs, n, preset };
}

export function windowFn(name, n, i) {
  if (n <= 1) return 1;
  const a = (2 * Math.PI * i) / (n - 1);
  if (name === 'hann') return 0.5 - 0.5 * Math.cos(a);
  if (name === 'hamming') return 0.54 - 0.46 * Math.cos(a);
  if (name === 'blackman') return 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a);
  return 1;
}

function sincNorm(fc, fs, k) {
  if (k === 0) return (2 * fc) / fs;
  return Math.sin((2 * Math.PI * fc * k) / fs) / (Math.PI * k);
}

function normalizeFir(h, mode) {
  const n = h.length;
  if (mode === 'highpass' || mode === 'bandstop') {
    let nyq = 0;
    for (let i = 0; i < n; i++) nyq += h[i] * (i % 2 === 0 ? 1 : -1);
    const g = Math.abs(nyq) < 1e-12 ? 1 : nyq;
    for (let i = 0; i < n; i++) h[i] /= g;
  } else if (mode === 'bandpass') {
    const mid = Math.floor(n / 2);
    let g = 0;
    const w = Math.PI / 2;
    for (let i = 0; i < n; i++) g += h[i] * Math.cos(w * (i - mid));
    if (Math.abs(g) > 1e-12) for (let i = 0; i < n; i++) h[i] /= g;
  } else {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += h[i];
    if (Math.abs(sum) > 1e-12) for (let i = 0; i < n; i++) h[i] /= sum;
  }
  return h;
}

export function designFir(opt = {}) {
  let n = Math.round(opt.order ?? 31);
  if (n % 2 === 0) n += 1;
  n = clamp(n, 9, 65);
  const fs = opt.fs ?? 1000;
  const mode = opt.mode ?? 'lowpass';
  const win = opt.window ?? 'hamming';
  const fc = clamp(opt.fc ?? 80, 1, fs * 0.49);
  const fc2 = clamp(opt.fc2 ?? Math.min(fs * 0.4, fc + 80), fc + 1, fs * 0.49);
  const m = (n - 1) / 2;
  const h = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const k = i - m;
    let hd = 0;
    if (mode === 'lowpass') hd = sincNorm(fc, fs, k);
    else if (mode === 'highpass') hd = (k === 0 ? 1 : 0) - sincNorm(fc, fs, k);
    else if (mode === 'bandpass') hd = sincNorm(fc2, fs, k) - sincNorm(fc, fs, k);
    else hd = (k === 0 ? 1 : 0) - (sincNorm(fc2, fs, k) - sincNorm(fc, fs, k));
    h[i] = hd * windowFn(win, n, i);
  }
  normalizeFir(h, mode);
  return {
    kind: 'fir',
    mode,
    window: win,
    order: n,
    fs,
    fc,
    fc2,
    h,
    poles: Array.from({ length: n - 1 }, () => ({ re: 0, im: 0 })),
    zeros: firZeros(h),
  };
}

export function designBiquad(opt = {}) {
  const fs = opt.fs ?? 1000;
  const mode = opt.mode ?? 'notch';
  const fc = clamp(opt.fc ?? 50, 1, fs * 0.49);
  const Q = Math.max(0.05, opt.Q ?? 8);
  const w0 = (2 * Math.PI * fc) / fs;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * Q);
  let b0;
  let b1;
  let b2;
  let a0;
  let a1;
  let a2;

  if (mode === 'highpass') {
    b0 = (1 + cos) / 2;
    b1 = -(1 + cos);
    b2 = (1 + cos) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  } else if (mode === 'bandpass') {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  } else if (mode === 'notch') {
    b0 = 1;
    b1 = -2 * cos;
    b2 = 1;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  } else {
    b0 = (1 - cos) / 2;
    b1 = 1 - cos;
    b2 = (1 - cos) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  }

  const biquad = { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  return biquadToFilter(biquad, { kind: 'iir', mode, fs, fc, Q });
}

export function biquadToFilter(biquad, meta = {}) {
  const zeros = quadRoots(biquad.b0, biquad.b1, biquad.b2);
  const poles = quadRoots(1, biquad.a1, biquad.a2);
  return {
    kind: 'iir',
    mode: meta.mode ?? 'custom',
    fs: meta.fs ?? 1000,
    fc: meta.fc ?? 50,
    Q: meta.Q ?? 8,
    biquad: { ...biquad },
    zeros,
    poles,
  };
}

export function quadRoots(a, b, c) {
  if (Math.abs(a) < 1e-18) {
    if (Math.abs(b) < 1e-18) return [];
    return [{ re: -c / b, im: 0 }];
  }
  const disc = b * b - 4 * a * c;
  if (disc >= 0) {
    const s = Math.sqrt(disc);
    return [
      { re: (-b + s) / (2 * a), im: 0 },
      { re: (-b - s) / (2 * a), im: 0 },
    ];
  }
  const re = -b / (2 * a);
  const im = Math.sqrt(-disc) / (2 * a);
  return [
    { re, im },
    { re, im: -im },
  ];
}

export function polyFromRoots(roots) {
  let coeffs = [{ re: 1, im: 0 }];
  for (const r of roots) {
    const next = Array.from({ length: coeffs.length + 1 }, () => ({ re: 0, im: 0 }));
    for (let i = 0; i < coeffs.length; i++) {
      next[i].re += coeffs[i].re;
      next[i].im += coeffs[i].im;
      next[i + 1].re += -(coeffs[i].re * r.re - coeffs[i].im * r.im);
      next[i + 1].im += -(coeffs[i].re * r.im + coeffs[i].im * r.re);
    }
    coeffs = next;
  }
  return coeffs.map((c) => c.re);
}

function evalPolyComplex(coeffs, z) {
  let re = coeffs[0];
  let im = 0;
  for (let i = 1; i < coeffs.length; i++) {
    const nr = re * z.re - im * z.im + coeffs[i];
    im = re * z.im + im * z.re;
    re = nr;
  }
  return { re, im };
}

function polyDeriv(coeffs) {
  const n = coeffs.length - 1;
  return coeffs.slice(0, n).map((c, i) => c * (n - i));
}

function cdiv(a, b) {
  const den = b.re * b.re + b.im * b.im || 1e-18;
  return { re: (a.re * b.re + a.im * b.im) / den, im: (a.im * b.re - a.re * b.im) / den };
}

function csqrt(z) {
  const r = Math.hypot(z.re, z.im);
  const re = Math.sqrt(Math.max(0, (r + z.re) / 2));
  const im = Math.sign(z.im || 1) * Math.sqrt(Math.max(0, (r - z.re) / 2));
  return { re, im };
}

function deflateRoot(coeffs, root) {
  const n = coeffs.length - 1;
  const out = new Array(n);
  out[0] = coeffs[0];
  for (let i = 1; i < n; i++) out[i] = coeffs[i] + out[i - 1] * root.re;
  if (Math.abs(root.im) < 1e-10) return out;
  const out2 = new Array(n - 1);
  const b = root.re;
  const c = root.re * root.re + root.im * root.im;
  out2[0] = coeffs[0];
  out2[1] = coeffs[1] + 2 * b * out2[0];
  for (let i = 2; i < n - 1; i++) out2[i] = coeffs[i] + 2 * b * out2[i - 1] - c * out2[i - 2];
  return out2;
}

function laguerreRoot(coeffs, start) {
  const n = coeffs.length - 1;
  const d1 = polyDeriv(coeffs);
  const d2 = polyDeriv(d1);
  let z = { ...start };
  for (let iter = 0; iter < 80; iter++) {
    const p = evalPolyComplex(coeffs, z);
    if (Math.hypot(p.re, p.im) < 1e-14) break;
    const dp = evalPolyComplex(d1, z);
    const ddp = evalPolyComplex(d2, z);
    const G = cdiv(dp, p);
    const H = { re: G.re * G.re - G.im * G.im - cdiv(ddp, p).re, im: 2 * G.re * G.im - cdiv(ddp, p).im };
    const disc = {
      re: (n - 1) * (n * H.re - (G.re * G.re - G.im * G.im)),
      im: (n - 1) * (n * H.im - 2 * G.re * G.im),
    };
    const sq = csqrt(disc);
    const den1 = { re: G.re + sq.re, im: G.im + sq.im };
    const den2 = { re: G.re - sq.re, im: G.im - sq.im };
    const den = Math.hypot(den1.re, den1.im) > Math.hypot(den2.re, den2.im) ? den1 : den2;
    const step = cdiv({ re: n, im: 0 }, den);
    z = { re: z.re - step.re, im: z.im - step.im };
    if (Math.hypot(step.re, step.im) < 1e-14) break;
  }
  return z;
}

export function polyRoots(realCoeffs) {
  let coeffs = realCoeffs.map(Number);
  while (coeffs.length > 1 && Math.abs(coeffs[0]) < 1e-18) coeffs = coeffs.slice(1);
  const n0 = coeffs.length - 1;
  if (n0 <= 0) return [];
  if (n0 === 1) return [{ re: -coeffs[1] / coeffs[0], im: 0 }];
  if (n0 === 2) return quadRoots(coeffs[0], coeffs[1], coeffs[2]);

  const roots = [];
  let work = coeffs.slice();
  let seed = 0;
  while (work.length > 3) {
    const ang = 0.37 + seed * 0.71;
    seed += 1;
    let root = laguerreRoot(work, { re: 0.85 * Math.cos(ang), im: 0.85 * Math.sin(ang) });
    for (let k = 0; k < 6; k++) {
      const p = evalPolyComplex(work, root);
      const dp = evalPolyComplex(polyDeriv(work), root);
      const step = cdiv(p, dp);
      root = { re: root.re - step.re, im: root.im - step.im };
    }
    if (Math.abs(root.im) < 1e-8) root.im = 0;
    roots.push(root);
    if (root.im !== 0) roots.push({ re: root.re, im: -root.im });
    work = deflateRoot(work, root);
    if (work.length < 2) break;
  }
  if (work.length === 3) roots.push(...quadRoots(work[0], work[1], work[2]));
  else if (work.length === 2) roots.push({ re: -work[1] / work[0], im: 0 });

  const d1 = polyDeriv(coeffs);
  return roots.slice(0, n0).map((z) => {
    let r = { ...z };
    for (let k = 0; k < 8; k++) {
      const step = cdiv(evalPolyComplex(coeffs, r), evalPolyComplex(d1, r));
      r = { re: r.re - step.re, im: r.im - step.im };
    }
    return { re: Number.isFinite(r.re) ? r.re : 0, im: Number.isFinite(r.im) ? r.im : 0 };
  });
}

export function firZeros(h) {
  let start = 0;
  let end = h.length - 1;
  while (start < end && Math.abs(h[start]) < 1e-15) start++;
  while (end > start && Math.abs(h[end]) < 1e-15) end--;
  const coeffs = Array.from(h.slice(start, end + 1));
  return polyRoots(coeffs);
}

export function magPhaseAt(filter, freq, fs = filter.fs) {
  const w = (2 * Math.PI * freq) / fs;
  if (filter.kind === 'fir') {
    let re = 0;
    let im = 0;
    for (let n = 0; n < filter.h.length; n++) {
      re += filter.h[n] * Math.cos(w * n);
      im -= filter.h[n] * Math.sin(w * n);
    }
    return packMp(re, im);
  }
  const { b0, b1, b2, a1, a2 } = filter.biquad;
  const c1 = Math.cos(w);
  const s1 = Math.sin(w);
  const c2 = Math.cos(2 * w);
  const s2 = Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2;
  const ni = -(b1 * s1 + b2 * s2);
  const dr = 1 + a1 * c1 + a2 * c2;
  const di = -(a1 * s1 + a2 * s2);
  const den = dr * dr + di * di || 1e-18;
  return packMp((nr * dr + ni * di) / den, (ni * dr - nr * di) / den);
}

function packMp(re, im) {
  const mag = Math.hypot(re, im);
  return { re, im, mag, magDb: db(mag), phase: Math.atan2(im, re), phaseDeg: (Math.atan2(im, re) * 180) / Math.PI };
}

export function freqResponse(filter, n = 256) {
  const fs = filter.fs;
  const freq = new Float64Array(n);
  const magDb = new Float64Array(n);
  const phaseDeg = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const f = (i / (n - 1)) * (fs / 2);
    const mp = magPhaseAt(filter, f, fs);
    freq[i] = f;
    magDb[i] = mp.magDb;
    phaseDeg[i] = mp.phaseDeg;
  }
  return { freq, magDb, phaseDeg };
}

export function applyFilter(x, filter) {
  const y = new Float64Array(x.length);
  if (filter.kind === 'fir') {
    const h = filter.h;
    for (let n = 0; n < x.length; n++) {
      let acc = 0;
      const m = Math.min(n + 1, h.length);
      for (let k = 0; k < m; k++) acc += h[k] * x[n - k];
      y[n] = acc;
    }
    return y;
  }
  const { b0, b1, b2, a1, a2 } = filter.biquad;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let n = 0; n < x.length; n++) {
    const yn = b0 * x[n] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    y[n] = yn;
    x2 = x1;
    x1 = x[n];
    y2 = y1;
    y1 = yn;
  }
  return y;
}

export function impulseResponse(filter, n = 128) {
  const x = new Float64Array(n);
  x[0] = 1;
  return applyFilter(x, filter);
}

export function fftRadix2(re, im) {
  const n = re.length;
  if (n !== im.length || (n & (n - 1)) !== 0) throw new Error('FFT 长度必须是 2 的幂');
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const uRe = re[i + k];
        const uIm = im[i + k];
        const vRe = re[i + k + len / 2] * wRe - im[i + k + len / 2] * wIm;
        const vIm = re[i + k + len / 2] * wIm + im[i + k + len / 2] * wRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + len / 2] = uRe - vRe;
        im[i + k + len / 2] = uIm - vIm;
        const nRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nRe;
      }
    }
  }
  return { re, im };
}

export function spectrumDb(x, fs) {
  const n = nextPow2(x.length);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(x);
  fftRadix2(re, im);
  const bins = n / 2 + 1;
  const freq = new Float64Array(bins);
  const magDb = new Float64Array(bins);
  for (let k = 0; k < bins; k++) {
    freq[k] = (k * fs) / n;
    magDb[k] = db(Math.hypot(re[k], im[k]) / n);
  }
  return { freq, magDb, n, re, im };
}

export function peakBin(mag) {
  let idx = 1;
  let best = -Infinity;
  for (let i = 1; i < mag.length; i++) {
    if (mag[i] > best) {
      best = mag[i];
      idx = i;
    }
  }
  return idx;
}

export function parsevalEnergy(x) {
  const n = nextPow2(x.length);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(x);
  let time = 0;
  for (let i = 0; i < n; i++) time += re[i] * re[i];
  fftRadix2(re, im);
  let freq = 0;
  for (let i = 0; i < n; i++) freq += re[i] * re[i] + im[i] * im[i];
  return { time, freq: freq / n, n };
}

export function poleRadius(p) {
  return Math.hypot(p.re, p.im);
}

export function isStable(poles) {
  return poles.every((p) => poleRadius(p) < 1);
}

export function maxPoleRadius(poles) {
  return poles.reduce((m, p) => Math.max(m, poleRadius(p)), 0);
}

export function pullPolesInside(poles, radius = 0.95) {
  return poles.map((p) => {
    const r = poleRadius(p);
    if (r < 1) return { ...p };
    const s = radius / (r || 1);
    return { re: p.re * s, im: p.im * s };
  });
}

function pairConjugate(points, index, next) {
  const out = points.map((p) => ({ ...p }));
  out[index] = { ...next };
  const src = points[index];
  if (Math.abs(src.im) > 1e-9) {
    const conj = points.findIndex((p, i) => i !== index && Math.abs(p.re - src.re) < 1e-6 && Math.abs(p.im + src.im) < 1e-6);
    if (conj >= 0) out[conj] = { re: next.re, im: -next.im };
  } else if (Math.abs(next.im) > 1e-9) {
    const mate = out.findIndex((p, i) => i !== index && Math.abs(p.im) < 1e-9);
    if (mate >= 0) out[mate] = { re: next.re, im: -next.im };
  }
  return out;
}

export function rebuildFromZerosPoles(filter, zeros, poles) {
  if (filter.kind === 'iir') {
    const z = zeros.length >= 2 ? zeros : filter.zeros;
    const p = poles.length >= 2 ? poles : filter.poles;
    const b = polyFromRoots(z.slice(0, 2));
    const a = polyFromRoots(p.slice(0, 2));
    const biquad = { b0: b[0], b1: b[1], b2: b[2], a1: a[1] / a[0], a2: a[2] / a[0] };
    const scale = biquad.b0 === 0 ? 1 : filter.biquad.b0 / biquad.b0;
    biquad.b0 *= scale;
    biquad.b1 *= scale;
    biquad.b2 *= scale;
    return biquadToFilter(biquad, filter);
  }

  const hRaw = polyFromRoots(zeros);
  const h = Float64Array.from(hRaw);
  const next = {
    ...filter,
    h,
    zeros: zeros.map((z) => ({ ...z })),
    poles: Array.from({ length: Math.max(0, h.length - 1) }, () => ({ re: 0, im: 0 })),
    order: h.length,
  };
  const dc = magPhaseAt({ ...next, kind: 'fir' }, filter.mode === 'highpass' ? filter.fs / 2 : 0).mag;
  const target = magPhaseAt(filter, filter.mode === 'highpass' ? filter.fs / 2 : 0).mag || 1;
  if (dc > 1e-12) {
    const g = target / dc;
    for (let i = 0; i < next.h.length; i++) next.h[i] *= g;
  }
  return next;
}

export function moveZeroPole(filter, kind, index, point) {
  if (kind === 'zero') {
    const zeros = pairConjugate(filter.zeros, index, point);
    return rebuildFromZerosPoles(filter, zeros, filter.poles);
  }
  if (filter.kind !== 'iir') return filter;
  const poles = pairConjugate(filter.poles, index, point);
  return rebuildFromZerosPoles(filter, filter.zeros, poles);
}

export function stabilizeFilter(filter) {
  if (filter.kind !== 'iir') return filter;
  return rebuildFromZerosPoles(filter, filter.zeros, pullPolesInside(filter.poles));
}

export function toneAmplitude(x, fs, freq) {
  let c = 0;
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const w = (2 * Math.PI * freq * i) / fs;
    c += x[i] * Math.cos(w);
    s += x[i] * Math.sin(w);
  }
  return (2 * Math.hypot(c, s)) / x.length;
}

export function exportFilterHeader(filter) {
  const lines = [
    '/* Ruochu DSP filter coefficients',
    ' * 可直接放入嵌入式工程。采样率与设计参数见注释。',
    ' */',
    '#ifndef RUOCHU_FILTER_COEFFS_H',
    '#define RUOCHU_FILTER_COEFFS_H',
    '',
    `#define FILTER_FS ${Number(filter.fs).toFixed(1)}f`,
  ];

  if (filter.kind === 'fir') {
    lines.push(`#define FIR_LEN ${filter.h.length}`);
    lines.push('static const float fir_coeffs[FIR_LEN] = {');
    const body = Array.from(filter.h, (v, i) => `  ${v.toExponential(8)}f${i === filter.h.length - 1 ? '' : ','}`);
    lines.push(...body);
    lines.push('};');
    lines.push('');
    lines.push('/* FIR 差分方程:');
    lines.push(' * y[n] = h[0]*x[n] + h[1]*x[n-1] + ... + h[FIR_LEN-1]*x[n-FIR_LEN+1]');
    lines.push(' */');
  } else {
    const { b0, b1, b2, a1, a2 } = filter.biquad;
    lines.push(`static const float biquad_b0 = ${b0.toExponential(8)}f;`);
    lines.push(`static const float biquad_b1 = ${b1.toExponential(8)}f;`);
    lines.push(`static const float biquad_b2 = ${b2.toExponential(8)}f;`);
    lines.push(`static const float biquad_a1 = ${a1.toExponential(8)}f;`);
    lines.push(`static const float biquad_a2 = ${a2.toExponential(8)}f;`);
    lines.push('');
    lines.push('/* IIR Biquad 直接 I 型差分方程:');
    lines.push(' * y[n] = b0*x[n] + b1*x[n-1] + b2*x[n-2] - a1*y[n-1] - a2*y[n-2]');
    lines.push(' */');
  }

  lines.push('');
  lines.push('#endif /* RUOCHU_FILTER_COEFFS_H */');
  lines.push('');
  return lines.join('\n');
}

export function parseHeaderCoeffs(text) {
  if (text.includes('fir_coeffs')) {
    const start = text.indexOf('{');
    const end = text.indexOf('}', start);
    const slice = text.slice(start, end);
    return { kind: 'fir', h: [...slice.matchAll(/([-+0-9.eE]+)f/g)].map((m) => Number(m[1])) };
  }
  const grab = (name) => {
    const m = text.match(new RegExp(`${name} = ([^f]+)f`));
    return m ? Number(m[1]) : NaN;
  };
  return {
    kind: 'iir',
    biquad: {
      b0: grab('biquad_b0'),
      b1: grab('biquad_b1'),
      b2: grab('biquad_b2'),
      a1: grab('biquad_a1'),
      a2: grab('biquad_a2'),
    },
  };
}
