// Spectrum scope renderer. Frequency on X (view range configurable), with mains
// guides, optional peak-hold trace, dominant marker and a tap cursor readout.

import type { Spectrum } from './types';

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export interface ScopeOptions {
  maxF: number;
  peakHold: Float32Array | null;
  cursorFreq: number | null;
}

export function drawSpectrum(canvas: HTMLCanvasElement, spec: Spectrum, opts: ScopeOptions): void {
  const { maxF, peakHold, cursorFreq } = opts;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || 320;
  const cssH = canvas.clientHeight || 220;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const g = canvas.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);

  const W = cssW, H = cssH;
  const padL = 40, padR = 10, padT = 12, padB = 24;
  const pw = W - padL - padR, ph = H - padT - padB;
  g.clearRect(0, 0, W, H);

  const { db, binHz } = spec;
  const maxBin = Math.min(db.length - 1, Math.round(maxF / binHz));

  let lo = Infinity, hi = -Infinity;
  for (let i = 2; i <= maxBin; i++) {
    if (db[i] < lo) lo = db[i];
    if (db[i] > hi) hi = db[i];
    if (peakHold && peakHold[i] > hi) hi = peakHold[i];
  }
  if (!isFinite(lo) || !isFinite(hi) || hi - lo < 6) { hi = (isFinite(hi) ? hi : -20) + 3; lo = hi - 50; }
  const yp = (hi - lo) * 0.08; hi += yp; lo -= yp;

  const x = (f: number) => padL + (f / maxF) * pw;
  const y = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * ph;

  const grid = cssVar('--grid'), faint = cssVar('--faint');
  const amber = cssVar('--amber'), amberDim = cssVar('--amber-dim'), cyan = cssVar('--cyan'), ink = cssVar('--ink');

  // Frequency grid.
  const step = maxF <= 500 ? 100 : maxF <= 2000 ? 250 : 1000;
  g.strokeStyle = grid; g.lineWidth = 1; g.fillStyle = faint;
  g.font = '10px ui-monospace, monospace'; g.textBaseline = 'top';
  for (let f = 0; f <= maxF; f += step) {
    const xx = x(f);
    g.beginPath(); g.moveTo(xx, padT); g.lineTo(xx, padT + ph); g.stroke();
    g.textAlign = 'center';
    g.fillText(f === 0 ? '0' : f >= 1000 ? `${f / 1000}k` : `${f}`, xx, padT + ph + 6);
  }

  // Mains harmonic guides (only those within range, capped for clarity).
  g.strokeStyle = amberDim; g.fillStyle = amberDim; g.font = '9px ui-monospace, monospace';
  for (const f of [50, 100, 150, 200, 250, 300]) {
    if (f > maxF || (maxF > 2000 && f > 200)) continue;
    const xx = x(f);
    g.globalAlpha = 0.6; g.setLineDash([3, 4]);
    g.beginPath(); g.moveTo(xx, padT); g.lineTo(xx, padT + ph); g.stroke();
    g.setLineDash([]); g.globalAlpha = 1;
    g.textAlign = 'center'; g.fillText(`${f}`, xx, padT + 1);
  }
  g.textAlign = 'left';

  if (peakHold) {
    g.strokeStyle = cyan; g.globalAlpha = 0.5; g.lineWidth = 1; g.beginPath();
    for (let i = 2; i <= maxBin; i++) { const xx = x(i * binHz), yy = y(peakHold[i]); i === 2 ? g.moveTo(xx, yy) : g.lineTo(xx, yy); }
    g.stroke(); g.globalAlpha = 1;
  }

  g.strokeStyle = amber; g.lineWidth = 1.4; g.shadowColor = amber; g.shadowBlur = 6; g.beginPath();
  for (let i = 2; i <= maxBin; i++) { const xx = x(i * binHz), yy = y(db[i]); i === 2 ? g.moveTo(xx, yy) : g.lineTo(xx, yy); }
  g.stroke(); g.shadowBlur = 0;

  // Dominant peak marker.
  let dMax = -Infinity, dBin = 2;
  for (let i = Math.round(20 / binHz); i <= maxBin; i++) if (db[i] > dMax) { dMax = db[i]; dBin = i; }
  const px = x(dBin * binHz), py = y(dMax);
  g.fillStyle = ink;
  g.beginPath(); g.moveTo(px, py - 5); g.lineTo(px - 4, py - 11); g.lineTo(px + 4, py - 11); g.closePath(); g.fill();
  g.font = '10px ui-monospace, monospace'; g.textAlign = 'center';
  g.fillText(`${Math.round(dBin * binHz)} Hz`, px, py - 23);
  g.textAlign = 'left';

  // Tap cursor.
  if (cursorFreq != null && cursorFreq >= 0 && cursorFreq <= maxF) {
    const bin = Math.min(db.length - 1, Math.round(cursorFreq / binHz));
    const cx = x(cursorFreq);
    g.strokeStyle = cyan; g.globalAlpha = 0.9; g.lineWidth = 1;
    g.beginPath(); g.moveTo(cx, padT); g.lineTo(cx, padT + ph); g.stroke(); g.globalAlpha = 1;
    const label = `${Math.round(cursorFreq)} Hz  ${db[bin].toFixed(0)} dB`;
    g.font = '11px ui-monospace, monospace';
    const tw = g.measureText(label).width + 12;
    const bx = Math.min(W - padR - tw, Math.max(padL, cx + 6));
    g.fillStyle = 'rgba(12,17,22,0.9)';
    g.fillRect(bx, padT + 4, tw, 18);
    g.strokeStyle = cyan; g.strokeRect(bx, padT + 4, tw, 18);
    g.fillStyle = ink; g.textBaseline = 'middle';
    g.fillText(label, bx + 6, padT + 13);
    g.textBaseline = 'top';
  }
}

/** Map a pointer X (CSS px) on the canvas to a frequency for the given range. */
export function freqAtPointer(canvas: HTMLCanvasElement, clientX: number, maxF: number): number {
  const rect = canvas.getBoundingClientRect();
  const padL = 40, padR = 10;
  const pw = rect.width - padL - padR;
  const fx = (clientX - rect.left - padL) / pw;
  return Math.max(0, Math.min(maxF, fx * maxF));
}

/** Session level-vs-time strip with shaded episode bands. */
export function drawTimeline(
  canvas: HTMLCanvasElement,
  points: Array<{ t: number; level: number }>,
  episodes: Array<{ start: number; end: number | null; origin: string }>,
): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || 320;
  const cssH = canvas.clientHeight || 120;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const g = canvas.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = cssW, H = cssH, padL = 40, padR = 10, padT = 10, padB = 18;
  const pw = W - padL - padR, ph = H - padT - padB;
  g.clearRect(0, 0, W, H);

  const faint = cssVar('--faint'), grid = cssVar('--grid'), amber = cssVar('--amber'), dim = cssVar('--dim'), red = cssVar('--red');

  if (points.length < 2) {
    g.fillStyle = faint; g.font = '11px ui-monospace, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('niveau dans le temps — démarre le micro', W / 2, H / 2);
    return;
  }

  const t0 = points[0].t, t1 = points[points.length - 1].t;
  const span = Math.max(1000, t1 - t0);
  let lo = Infinity, hi = -Infinity;
  for (const p of points) { if (p.level < lo) lo = p.level; if (p.level > hi) hi = p.level; }
  if (hi - lo < 6) { hi += 3; lo -= 3; }
  const pad = (hi - lo) * 0.1; hi += pad; lo -= pad;

  const x = (t: number) => padL + ((t - t0) / span) * pw;
  const y = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * ph;

  // episode bands
  for (const e of episodes) {
    if (e.origin !== 'auto') continue;
    const s = Math.max(t0, e.start), en = Math.min(t1, e.end ?? t1);
    if (en <= t0 || s >= t1) continue;
    g.fillStyle = 'rgba(255,93,93,0.12)';
    g.fillRect(x(s), padT, Math.max(1, x(en) - x(s)), ph);
  }

  // baseline grid
  g.strokeStyle = grid; g.lineWidth = 1;
  g.beginPath(); g.moveTo(padL, padT + ph); g.lineTo(padL + pw, padT + ph); g.stroke();

  // level line
  g.strokeStyle = amber; g.lineWidth = 1.4; g.beginPath();
  points.forEach((p, i) => { const xx = x(p.t), yy = y(p.level); i === 0 ? g.moveTo(xx, yy) : g.lineTo(xx, yy); });
  g.stroke();

  // axis labels
  g.fillStyle = dim; g.font = '9px ui-monospace, monospace'; g.textBaseline = 'top';
  const mins = Math.round(span / 60000);
  g.textAlign = 'left'; g.fillText(mins >= 1 ? `−${mins} min` : `−${Math.round(span / 1000)} s`, padL, padT + ph + 4);
  g.textAlign = 'right'; g.fillText('maintenant', padL + pw, padT + ph + 4);
  g.fillStyle = faint; g.textAlign = 'right'; g.textBaseline = 'top';
  g.fillText(`${Math.round(hi)}`, padL - 4, padT);
  g.fillText(`${Math.round(lo)} dB`, padL - 4, padT + ph - 9);
  void red;
}
