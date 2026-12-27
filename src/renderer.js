const COLORS = {
  bg: '#040912',
  grid: 'rgba(120, 165, 220, 0.12)',
  text: '#8ca3bf',
  accent: '#38bdf8',
  amber: '#fbbf24',
  emerald: '#34d399',
  rose: '#fb7185',
  muted: '#94a3b8',
};

function fitCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (!canvas.dataset.ratio) canvas.dataset.ratio = String(canvas.height / Math.max(canvas.width, 1));
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(1, rect.width);
  const cssH = Math.max(1, cssW * Number(canvas.dataset.ratio));
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  canvas.style.height = `${cssH}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: cssW, h: cssH };
}

function clear(ctx, w, h) {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);
}

function drawGrid(ctx, w, h, nx = 8, ny = 4) {
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < nx; i++) {
    const x = (w * i) / nx;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let j = 1; j < ny; j++) {
    const y = (h * j) / ny;
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();
}

function strokeSeries(ctx, data, xOf, yOf, color, dash) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.setLineDash(dash || []);
  ctx.beginPath();
  for (let i = 0; i < data.length; i++) {
    const x = xOf(i);
    const y = yOf(data[i]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

export function drawTime(canvas, t, x, y) {
  const { ctx, w, h } = fitCanvas(canvas);
  clear(ctx, w, h);
  drawGrid(ctx, w, h, 8, 4);
  if (!x.length) return;
  let ymin = Infinity;
  let ymax = -Infinity;
  for (let i = 0; i < x.length; i++) {
    ymin = Math.min(ymin, x[i], y[i]);
    ymax = Math.max(ymax, x[i], y[i]);
  }
  if (ymin === ymax) {
    ymin -= 1;
    ymax += 1;
  }
  const pad = (ymax - ymin) * 0.12;
  ymin -= pad;
  ymax += pad;
  const xOf = (i) => 8 + (i / Math.max(x.length - 1, 1)) * (w - 16);
  const yOf = (v) => h - 10 - ((v - ymin) / (ymax - ymin)) * (h - 20);
  strokeSeries(ctx, x, xOf, yOf, COLORS.muted, [5, 4]);
  strokeSeries(ctx, y, xOf, yOf, COLORS.accent);
}

export function drawSpectrum(canvas, raw, filt) {
  const { ctx, w, h } = fitCanvas(canvas);
  clear(ctx, w, h);
  drawGrid(ctx, w, h, 8, 4);
  if (!raw.magDb.length) return;
  let ymin = -80;
  let ymax = 0;
  for (let i = 0; i < raw.magDb.length; i++) {
    ymax = Math.max(ymax, raw.magDb[i], filt.magDb[i]);
    ymin = Math.min(ymin, raw.magDb[i], filt.magDb[i]);
  }
  ymin = Math.max(ymin, -100);
  ymax += 6;
  const xOf = (i) => 8 + (i / Math.max(raw.magDb.length - 1, 1)) * (w - 16);
  const yOf = (v) => {
    const clamped = Math.max(ymin, Math.min(ymax, v));
    return h - 10 - ((clamped - ymin) / (ymax - ymin)) * (h - 20);
  };
  strokeSeries(ctx, raw.magDb, xOf, yOf, COLORS.muted, [5, 4]);
  strokeSeries(ctx, filt.magDb, xOf, yOf, COLORS.accent);
  ctx.fillStyle = COLORS.text;
  ctx.font = '11px sans-serif';
  ctx.fillText('dB', 8, 14);
}

export function zPlaneMap(canvas) {
  const rect = canvas.getBoundingClientRect();
  const w = rect.width;
  const h = rect.height;
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.38;
  return {
    rect,
    w,
    h,
    cx,
    cy,
    r,
    toCanvas(p) {
      return { x: cx + p.re * r, y: cy - p.im * r };
    },
    fromCanvas(x, y) {
      return { re: (x - cx) / r, im: (cy - y) / r };
    },
  };
}

export function drawZPlane(canvas, filter, drag) {
  const { ctx, w, h } = fitCanvas(canvas);
  clear(ctx, w, h);
  const map = zPlaneMap(canvas);
  ctx.strokeStyle = COLORS.grid;
  ctx.beginPath();
  ctx.moveTo(map.cx, 8);
  ctx.lineTo(map.cx, h - 8);
  ctx.moveTo(8, map.cy);
  ctx.lineTo(w - 8, map.cy);
  ctx.stroke();

  ctx.strokeStyle = COLORS.accent;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(map.cx, map.cy, map.r, 0, Math.PI * 2);
  ctx.stroke();

  const drawZero = (p) => {
    const c = map.toCanvas(p);
    ctx.strokeStyle = COLORS.emerald;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(c.x, c.y, 6, 0, Math.PI * 2);
    ctx.stroke();
  };
  const drawPole = (p) => {
    const c = map.toCanvas(p);
    const unstable = Math.hypot(p.re, p.im) >= 1;
    ctx.strokeStyle = unstable ? COLORS.rose : COLORS.amber;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(c.x - 6, c.y - 6);
    ctx.lineTo(c.x + 6, c.y + 6);
    ctx.moveTo(c.x + 6, c.y - 6);
    ctx.lineTo(c.x - 6, c.y + 6);
    ctx.stroke();
  };

  filter.zeros.forEach(drawZero);
  filter.poles.forEach(drawPole);

  if (drag) {
    ctx.strokeStyle = COLORS.rose;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(map.cx, map.cy, map.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.fillStyle = COLORS.text;
  ctx.font = '11px sans-serif';
  ctx.fillText('单位圆 |z| = 1', 10, 16);
}

export function hitZeroPole(canvas, filter, clientX, clientY) {
  const map = zPlaneMap(canvas);
  const x = clientX - map.rect.left;
  const y = clientY - map.rect.top;
  let best = null;
  let bestD = 14;
  const consider = (kind, index, p) => {
    const c = map.toCanvas(p);
    const d = Math.hypot(c.x - x, c.y - y);
    if (d < bestD) {
      bestD = d;
      best = { kind, index };
    }
  };
  filter.zeros.forEach((p, i) => consider('zero', i, p));
  if (filter.kind === 'iir') filter.poles.forEach((p, i) => consider('pole', i, p));
  return best;
}

export function drawResponse(canvas, resp, fs) {
  const { ctx, w, h } = fitCanvas(canvas);
  clear(ctx, w, h);
  const mid = h * 0.55;
  drawGrid(ctx, w, mid, 6, 3);
  if (!resp.magDb.length) return;

  let magMin = -60;
  let magMax = 6;
  for (let i = 0; i < resp.magDb.length; i++) {
    magMin = Math.min(magMin, resp.magDb[i]);
    magMax = Math.max(magMax, resp.magDb[i]);
  }
  magMin = Math.max(magMin, -80);
  const xOf = (i) => 8 + (i / Math.max(resp.magDb.length - 1, 1)) * (w - 16);
  const yMag = (v) => {
    const clamped = Math.max(magMin, Math.min(magMax, v));
    return 8 + ((magMax - clamped) / (magMax - magMin)) * (mid - 16);
  };
  const yPh = (v) => mid + 10 + ((180 - v) / 360) * (h - mid - 18);

  ctx.strokeStyle = 'rgba(251,191,36,0.7)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(8, yMag(-3));
  ctx.lineTo(w - 8, yMag(-3));
  ctx.stroke();
  ctx.setLineDash([]);

  strokeSeries(ctx, resp.magDb, xOf, yMag, COLORS.accent);
  strokeSeries(ctx, resp.phaseDeg, xOf, yPh, COLORS.amber);

  ctx.fillStyle = COLORS.text;
  ctx.font = '11px sans-serif';
  ctx.fillText('幅频 dB', w - 58, mid - 8);
  ctx.fillText('相频 °', w - 48, h - 8);
  ctx.fillStyle = COLORS.amber;
  ctx.fillText('−3 dB', 10, Math.max(14, yMag(-3) + 12));
  ctx.fillStyle = COLORS.text;
  ctx.fillText(`0 – ${(fs / 2).toFixed(0)} Hz`, 10, h - 8);
}
