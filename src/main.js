import {
  applyFilter,
  designBiquad,
  designFir,
  exportFilterHeader,
  freqResponse,
  isStable,
  magPhaseAt,
  maxPoleRadius,
  moveZeroPole,
  spectrumDb,
  stabilizeFilter,
  synthesize,
} from './dsp.js';
import { drawResponse, drawSpectrum, drawTime, drawZPlane, hitZeroPole, zPlaneMap } from './renderer.js';
import {
  FROM_LABELS,
  buildLabUrl,
  mountSuiteSwitcher,
  parseDspHandoff,
  showHandoffBanner,
} from './suite.js';

const state = {
  preset: 'noisy',
  family: 'fir',
  firMode: 'lowpass',
  iirMode: 'notch',
  window: 'hamming',
  fs: 1000,
  f0: 8,
  fMains: 50,
  fNoise: 180,
  noise: 0.18,
  order: 31,
  fc: 80,
  fc2: 180,
  ifc: 50,
  Q: 8,
  filter: null,
  signal: null,
  output: null,
  drag: null,
};

function $(id) {
  return document.getElementById(id);
}

function currentMode() {
  return state.family === 'fir' ? state.firMode : state.iirMode;
}

function designCurrent() {
  if (state.family === 'fir') {
    return designFir({
      order: state.order,
      fs: state.fs,
      mode: state.firMode,
      window: state.window,
      fc: Math.min(state.fc, state.fs * 0.45),
      fc2: Math.min(state.fc2, state.fs * 0.48),
    });
  }
  return designBiquad({
    fs: state.fs,
    mode: state.iirMode,
    fc: Math.min(state.ifc, state.fs * 0.45),
    Q: state.Q,
  });
}

function targetFreq() {
  if (state.family === 'iir' && state.iirMode === 'notch') return state.ifc;
  if (state.family === 'fir' && (state.firMode === 'lowpass' || state.firMode === 'bandstop')) return state.fNoise;
  if (state.family === 'fir' && state.firMode === 'highpass') return state.f0;
  return state.fMains;
}

function recompute(keepFilter = false) {
  state.signal = synthesize(state.preset, {
    fs: state.fs,
    n: 1024,
    f0: state.f0,
    fMains: state.fMains,
    fNoise: state.fNoise,
    noise: state.noise,
  });
  if (!keepFilter || !state.filter) state.filter = designCurrent();
  state.filter.fs = state.fs;
  state.output = applyFilter(state.signal.x, state.filter);
  render();
}

function render() {
  const rawSpec = spectrumDb(state.signal.x, state.fs);
  const outSpec = spectrumDb(state.output, state.fs);
  const resp = freqResponse(state.filter, 240);
  drawTime($('time'), state.signal.t, state.signal.x, state.output);
  drawSpectrum($('spectrum'), rawSpec, outSpec);
  drawZPlane($('zplane'), state.filter, Boolean(state.drag));
  drawResponse($('response'), resp, state.fs);

  const peakK = rawSpec.magDb.reduce((best, v, i) => (i > 0 && v > rawSpec.magDb[best] ? i : best), 1);
  const peakF = rawSpec.freq[peakK];
  const fT = targetFreq();
  const atten = -magPhaseAt(state.filter, fT).magDb;
  const radius = maxPoleRadius(state.filter.poles);
  const stable = isStable(state.filter.poles);

  $('m-fs').textContent = `${state.fs} Hz`;
  $('m-peak').textContent = `${peakF.toFixed(1)} Hz`;
  $('m-atten').textContent = `${atten.toFixed(1)} dB`;
  $('m-radius').textContent = radius.toFixed(3);
  $('m-radius').classList.toggle('bad', !stable);
  $('scene-title').textContent =
    state.family === 'fir'
      ? `FIR ${state.firMode} · ${state.window} 窗 · N=${state.order}`
      : `IIR ${state.iirMode} · fc=${state.ifc} Hz · Q=${state.Q.toFixed(1)}`;
  $('scene-live').textContent = stable
    ? `输出峰值 ${Math.max(...state.output).toFixed(3)} · 稳定`
    : '极点已离开单位圆，系统不稳定 / 发散';
  $('status-text').textContent = stable
    ? '在右侧 Z 平面拖拽零点（○）或极点（×）。极点半径达到 1 时会标红。'
    : '检测到 |p| ≥ 1。可拖回单位圆内，或点击“拉回稳定区”。';
  $('status-text').classList.toggle('bad', !stable);
}

function syncLabels() {
  $('val-fs').textContent = String(state.fs);
  $('val-f0').textContent = String(state.f0);
  $('val-fmains').textContent = String(state.fMains);
  $('val-fnoise').textContent = String(state.fNoise);
  $('val-noise').textContent = state.noise.toFixed(2);
  $('val-order').textContent = String(state.order);
  $('val-fc').textContent = String(state.fc);
  $('val-fc2').textContent = String(state.fc2);
  $('val-ifc').textContent = String(state.ifc);
  $('val-q').textContent = state.Q.toFixed(1);
}

function setFamily(family) {
  state.family = family;
  $('family-btns').querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', b.dataset.family === family));
  $('fir-modes').classList.toggle('hidden', family !== 'fir');
  $('iir-modes').classList.toggle('hidden', family !== 'iir');
  $('fir-params').classList.toggle('hidden', family !== 'fir');
  $('iir-params').classList.toggle('hidden', family !== 'iir');
  recompute(false);
}

function bindUi() {
  $('preset-btns').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-preset]');
    if (!btn) return;
    state.preset = btn.dataset.preset;
    $('preset-btns').querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', b === btn));
    recompute(true);
  });
  $('family-btns').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-family]');
    if (btn) setFamily(btn.dataset.family);
  });
  $('fir-modes').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-mode]');
    if (!btn) return;
    state.firMode = btn.dataset.mode;
    $('fir-modes').querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', b === btn));
    recompute(false);
  });
  $('iir-modes').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-mode]');
    if (!btn) return;
    state.iirMode = btn.dataset.mode;
    $('iir-modes').querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', b === btn));
    recompute(false);
  });
  $('win-btns').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-win]');
    if (!btn) return;
    state.window = btn.dataset.win;
    $('win-btns').querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', b === btn));
    recompute(false);
  });

  const sliders = [
    ['sl-fs', 'fs', Number],
    ['sl-f0', 'f0', Number],
    ['sl-fmains', 'fMains', Number],
    ['sl-fnoise', 'fNoise', Number],
    ['sl-noise', 'noise', Number],
    ['sl-order', 'order', Number],
    ['sl-fc', 'fc', Number],
    ['sl-fc2', 'fc2', Number],
    ['sl-ifc', 'ifc', Number],
    ['sl-q', 'Q', Number],
  ];
  sliders.forEach(([id, key, cast]) => {
    $(id).addEventListener('input', () => {
      state[key] = cast($(id).value);
      syncLabels();
      const redesign = !['f0', 'fMains', 'fNoise', 'noise'].includes(key);
      recompute(!redesign);
    });
  });

  $('btn-run').addEventListener('click', () => recompute(false));
  $('btn-stable').addEventListener('click', () => {
    state.filter = stabilizeFilter(state.filter);
    recompute(true);
  });
  $('btn-copy').addEventListener('click', async () => {
    const text = exportFilterHeader(state.filter);
    try {
      await navigator.clipboard.writeText(text);
      $('scene-live').textContent = '已复制 filter_coeffs.h';
    } catch {
      $('scene-live').textContent = '复制失败，请改用下载';
    }
  });
  $('btn-download').addEventListener('click', () => {
    const blob = new Blob([exportFilterHeader(state.filter)], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'filter_coeffs.h';
    a.click();
    URL.revokeObjectURL(a.href);
  });
  $('btn-to-ctrl').addEventListener('click', () => {
    const fc = state.family === 'iir' ? state.ifc : state.fc;
    const type = currentMode();
    window.location.href = buildLabUrl('ruochu-ctrl', {
      from: 'dsp',
      filterFc: fc,
      filterOrder: state.family === 'fir' ? state.order : 2,
      filterType: type,
      label: `${state.family.toUpperCase()} ${type} fc=${fc} Hz`,
    });
  });
  $('btn-to-lab').addEventListener('click', () => {
    const fc = state.family === 'iir' ? state.ifc : state.fc;
    window.location.href = buildLabUrl('ruochu-lab', {
      from: 'dsp',
      tab: 'filter',
      fc,
      fs: state.fs,
      type: currentMode() === 'notch' ? 'bandstop' : currentMode(),
      taps: state.family === 'fir' ? state.order : 31,
      label: `${state.family.toUpperCase()} ${currentMode()}`,
    });
  });

  const zcanvas = $('zplane');
  zcanvas.addEventListener('pointerdown', (ev) => {
    const hit = hitZeroPole(zcanvas, state.filter, ev.clientX, ev.clientY);
    if (!hit) return;
    state.drag = hit;
    zcanvas.setPointerCapture(ev.pointerId);
  });
  zcanvas.addEventListener('pointermove', (ev) => {
    if (!state.drag) return;
    const map = zPlaneMap(zcanvas);
    const point = map.fromCanvas(ev.clientX - map.rect.left, ev.clientY - map.rect.top);
    state.filter = moveZeroPole(state.filter, state.drag.kind, state.drag.index, point);
    state.output = applyFilter(state.signal.x, state.filter);
    render();
  });
  const endDrag = () => {
    state.drag = null;
    render();
  };
  zcanvas.addEventListener('pointerup', endDrag);
  zcanvas.addEventListener('pointercancel', endDrag);
}

function applyHandoff() {
  const handoff = parseDspHandoff(window.location.search, state.fs);
  if (!handoff) return;
  state.family = 'iir';
  state.iirMode = handoff.type;
  state.ifc = Math.min(400, Math.max(5, Math.round(handoff.fc)));
  if (handoff.Q != null) state.Q = handoff.Q;
  $('sl-ifc').value = String(state.ifc);
  $('sl-q').value = String(state.Q);
  $('iir-modes').querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.iirMode));
  const src = FROM_LABELS[handoff.from] || handoff.from;
  const mappedNote = handoff.mapped || Math.abs(state.ifc - handoff.fc) >= 0.5
    ? `原 fc = ${Number(handoff.originalFc).toFixed(1)} Hz，已映射为 ${state.ifc} Hz`
    : `fc = ${state.ifc} Hz`;
  const qNote = handoff.Q != null ? `，Q = ${handoff.Q}` : '';
  showHandoffBanner(`🔗 已从 ${src} 导入：${handoff.label || handoff.type} ${mappedNote}${qNote}`);
}

function boot() {
  bindUi();
  mountSuiteSwitcher(document.querySelector('.top-actions'), 'ruochu-dsp');
  applyHandoff();
  syncLabels();
  setFamily(state.family);
}

boot();
