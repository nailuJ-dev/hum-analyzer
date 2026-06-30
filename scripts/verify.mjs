// Offline verification of the DSP + diagnosis + episode + WAV logic.
// Mirrors the TS sources. Run: node scripts/verify.mjs

// ---------- DSP ----------
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const tr = re[i]; re[i] = re[j]; re[j] = tr; const ti = im[i]; im[i] = im[j]; im[j] = ti; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const vr = re[b] * cwr - im[b] * cwi, vi = re[b] * cwi + im[b] * cwr;
        re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
        const ncwr = cwr * wr - cwi * wi; cwi = cwr * wi + cwi * wr; cwr = ncwr;
      }
    }
  }
}
function hann(n) { const w = new Float32Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)); return w; }
function welch(samples, sr, N = 32768, maxW = 120) {
  const half = N >> 1, w = hann(N), power = new Float64Array(half), hop = half; let win = 0;
  for (let s = 0; s + N <= samples.length && win < maxW; s += hop) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = samples[s + i] * w[i];
    fft(re, im);
    for (let i = 0; i < half; i++) power[i] += re[i] * re[i] + im[i] * im[i];
    win++;
  }
  const db = new Float32Array(half);
  for (let i = 0; i < half; i++) db[i] = 10 * Math.log10(power[i] / win + 1e-12);
  return { db, binHz: sr / N, sampleRate: sr };
}
// ---------- analysis ----------
function median(db, a, b) { const s = []; for (let i = a; i <= b && i < db.length; i++) s.push(db[i]); s.sort((x, y) => x - y); return s[s.length >> 1]; }
function peakIn(db, bh, f, tol) { const i0 = Math.max(1, Math.round((f - tol) / bh)), i1 = Math.round((f + tol) / bh); let m = -Infinity, mi = i0; for (let i = i0; i <= i1 && i < db.length; i++) if (db[i] > m) { m = db[i]; mi = i; } return { level: m, freq: mi * bh }; }
function bandStat(db, bh, fa, fb) { const i0 = Math.round(fa / bh), i1 = Math.round(fb / bh), v = []; for (let i = i0; i <= i1 && i < db.length; i++) { const f = i * bh; if (Math.abs(f - 50 * Math.round(f / 50)) > 5) v.push(db[i]); } v.sort((x, y) => x - y); return v[v.length >> 1]; }
const clamp = x => Math.max(0, Math.min(100, x));
function detectPeaks(spec, floor, maxF = 2000, minRel = 8, limit = 8) {
  const { db, binHz } = spec, i0 = Math.max(2, Math.round(20 / binHz)), i1 = Math.min(db.length - 2, Math.round(maxF / binHz)), peaks = [];
  for (let i = i0; i <= i1; i++) {
    if (db[i] > db[i - 1] && db[i] >= db[i + 1] && db[i] - floor > minRel) {
      const a = db[i - 1], b = db[i], c = db[i + 1], denom = a - 2 * b + c, delta = denom !== 0 ? 0.5 * (a - c) / denom : 0;
      peaks.push({ freq: (i + Math.max(-0.5, Math.min(0.5, delta))) * binHz, level: b, rel: b - floor }); i++;
    }
  }
  peaks.sort((x, y) => y.level - x.level);
  const kept = [];
  for (const p of peaks) { if (!kept.some(q => Math.abs(q.freq - p.freq) < 4)) kept.push(p); if (kept.length >= limit) break; }
  return kept;
}
function detectComb(peaks) {
  const strong = peaks.filter(p => p.rel > 10).sort((a, b) => a.freq - b.freq);
  if (!strong.length) return { kind: 'none', f0: null };
  const onGrid = strong.filter(p => p.freq >= 40 && Math.abs(p.freq - 50 * Math.round(p.freq / 50)) <= 3);
  if (onGrid.length / strong.length >= 0.6 && onGrid.length >= 2) return { kind: 'mains', f0: 50 };
  if (strong.length === 1) return { kind: 'tone', f0: Math.round(strong[0].freq) };
  const diffs = []; for (let i = 1; i < strong.length; i++) diffs.push(strong[i].freq - strong[i - 1].freq);
  diffs.sort((a, b) => a - b); const spacing = diffs[diffs.length >> 1];
  return { kind: 'mechanical', f0: Math.round(Math.min(spacing, strong[0].freq)) };
}
function diagnose(spec) {
  const { db, binHz } = spec;
  const floor = median(db, Math.round(600 / binHz), Math.round(2000 / binHz));
  const a50 = peakIn(db, binHz, 50, 3).level - floor, a100 = peakIn(db, binHz, 100, 3).level - floor;
  const a150 = peakIn(db, binHz, 150, 3).level - floor, a200 = peakIn(db, binHz, 200, 3).level - floor;
  const nH = [a50, a100, a150, a200].filter(a => a > 10).length, mainsStrength = Math.max(a50, a100);
  const broadband = bandStat(db, binHz, 35, 480) - floor;
  let hfMax = -Infinity; const hi0 = Math.round(2000 / binHz), hi1 = Math.round(9000 / binHz);
  for (let i = hi0; i <= hi1 && i < db.length; i++) if (db[i] > hfMax) hfMax = db[i];
  const hfPeak = hfMax - floor, hfBroad = bandStat(db, binHz, 2000, 9000) - floor;
  let dMax = -Infinity, dFreq = 0; const di0 = Math.round(20 / binHz), di1 = Math.round(2000 / binHz);
  for (let i = di0; i <= di1 && i < db.length; i++) if (db[i] > dMax) { dMax = db[i]; dFreq = i * binHz; }
  const domRel = dMax - floor;
  let mains = clamp((mainsStrength - 8) * 3.0 + nH * 6 - Math.max(0, broadband - 4) * 6.0 - Math.max(0, hfPeak - 14) * 1.6);
  let mech = clamp(Math.max(0, broadband - 4) * 7.0 + (mainsStrength > 8 ? 14 : 0) - Math.max(0, hfPeak - 18) * 1.4);
  let sw = clamp((hfPeak - 10) * 3.6 + Math.max(0, hfBroad - 6) * 2.0);
  if (domRel < 8) { mains *= 0.35; mech *= 0.35; sw *= 0.5; }
  const cands = [['mains', mains], ['mech', mech], ['switch', sw]].sort((x, y) => y[1] - x[1]);
  const peaks = detectPeaks(spec, floor), comb = detectComb(peaks);
  return { top: cands[0][0], coreDominant: a100 > a50 + 6, comb, peaks, metrics: { a50, a100, broadband, hfPeak } };
}
function tonalProminence(db, binHz, freq) {
  const peakBin = Math.round(freq / binHz);
  let peak = -Infinity;
  for (let i = peakBin - 1; i <= peakBin + 1; i++) if (i >= 0 && i < db.length && db[i] > peak) peak = db[i];
  const lo = Math.round((freq - 50) / binHz), hi = Math.round((freq + 50) / binHz), exclude = Math.round(6 / binHz), vals = [];
  for (let i = lo; i <= hi; i++) { if (i < 1 || i >= db.length) continue; if (Math.abs(i - peakBin) <= exclude) continue; vals.push(db[i]); }
  if (vals.length < 3) return 0;
  vals.sort((a, b) => a - b);
  return peak - vals[vals.length >> 1];
}
// ---------- WAV ----------
function encodeWav(int16, sampleRate) {
  const dataLen = int16.length * 2, buf = new ArrayBuffer(44 + dataLen), v = new DataView(buf);
  const wstr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wstr(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); wstr(8, 'WAVE'); wstr(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  wstr(36, 'data'); v.setUint32(40, dataLen, true);
  let off = 44; for (let i = 0; i < int16.length; i++, off += 2) v.setInt16(off, int16[i], true);
  return buf;
}
// ---------- episodes ----------
class EpisodeDetector {
  constructor(enterDb = 8, exitDb = 5, minOnMs = 1500, minOffMs = 5000) { this.enterDb = enterDb; this.exitDb = exitDb; this.minOnMs = minOnMs; this.minOffMs = minOffMs; this.baseline = NaN; this.active = false; this.activeStart = 0; this.peakRel = 0; this.pendingStart = 0; this.pendingStop = 0; }
  update(level, t) {
    if (Number.isNaN(this.baseline)) { this.baseline = level; return null; }
    const rel = level - this.baseline;
    if (rel < this.enterDb * 0.5) this.baseline = this.baseline * 0.995 + level * 0.005;
    if (!this.active) {
      if (rel > this.enterDb) { if (!this.pendingStart) this.pendingStart = t; else if (t - this.pendingStart > this.minOnMs) { this.active = true; this.activeStart = this.pendingStart; this.peakRel = rel; this.pendingStart = 0; return { type: 'start', t: this.activeStart }; } }
      else this.pendingStart = 0;
    } else {
      if (rel > this.peakRel) this.peakRel = rel;
      if (rel < this.exitDb) { if (!this.pendingStop) this.pendingStop = t; else if (t - this.pendingStop > this.minOffMs) { const r = { type: 'end', start: this.activeStart, end: this.pendingStop, durationS: (this.pendingStop - this.activeStart) / 1000 }; this.active = false; this.pendingStop = 0; return r; } }
      else this.pendingStop = 0;
    }
    return null;
  }
}

// ================= signals =================
const SR = 48000, T = 3, NS = SR * T;
function gen(fn) { const x = new Float32Array(NS); for (let i = 0; i < NS; i++) x[i] = fn(i / SR, i); return x; }
const rnd = () => Math.random() * 2 - 1;

let pass = 0, total = 0;
const check = (cond, label) => { total++; if (cond) pass++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`); };

// ---- diagnosis ----
const sigMains = gen(t => 0.5 * Math.sin(2 * Math.PI * 50 * t) + 0.30 * Math.sin(2 * Math.PI * 100 * t) + 0.15 * Math.sin(2 * Math.PI * 150 * t) + 0.002 * rnd());
const dMains = diagnose(welch(sigMains, SR));
check(dMains.top === 'mains' && dMains.comb.kind === 'mains', `secteur pur → top=${dMains.top}, comb=${dMains.comb.kind}`);

const sigCore = gen(t => 0.18 * Math.sin(2 * Math.PI * 50 * t) + 0.6 * Math.sin(2 * Math.PI * 100 * t) + 0.002 * rnd());
const dCore = diagnose(welch(sigCore, SR));
check(dCore.top === 'mains' && dCore.coreDominant, `magnétostriction → top=${dCore.top}, core=${dCore.coreDominant}`);

let yv = 0;
const sigComp = gen(t => { yv = 0.97 * yv + 0.03 * rnd(); return 0.35 * Math.sin(2 * Math.PI * 100 * t) + 6.0 * yv; });
const dComp = diagnose(welch(sigComp, SR));
check(dComp.top === 'mech', `compresseur → top=${dComp.top} (bb=${dComp.metrics.broadband.toFixed(0)})`);

const sigSw = gen(t => 0.3 * Math.sin(2 * Math.PI * 5000 * t) + 0.002 * rnd());
const dSw = diagnose(welch(sigSw, SR));
check(dSw.top === 'switch', `découpage → top=${dSw.top} (hf=${dSw.metrics.hfPeak.toFixed(0)})`);

// ---- comb: mechanical (non-50 harmonics) ----
const f0 = 37;
const sigMech = gen(t => 0.5 * Math.sin(2 * Math.PI * f0 * t) + 0.4 * Math.sin(2 * Math.PI * 2 * f0 * t) + 0.3 * Math.sin(2 * Math.PI * 3 * f0 * t) + 0.002 * rnd());
const dMech = diagnose(welch(sigMech, SR));
check(dMech.comb.kind === 'mechanical', `peigne non-secteur (f0=${f0}) → comb=${dMech.comb.kind}, f0~${dMech.comb.f0}`);

// ---- peaks detected ----
check(dMains.peaks.length >= 3 && Math.abs(dMains.peaks.find(p => Math.abs(p.freq - 50) < 2)?.freq - 50) < 2, `raies détectées (${dMains.peaks.map(p => Math.round(p.freq)).join(',')})`);

// ---- WAV header + roundtrip ----
const pcm = new Int16Array([0, 16000, -16000, 32767, -32768, 1234]);
const wav = new Uint8Array(encodeWav(pcm, 48000));
const tag = String.fromCharCode(wav[0], wav[1], wav[2], wav[3]);
const dataTag = String.fromCharCode(wav[36], wav[37], wav[38], wav[39]);
const dv = new DataView(wav.buffer);
const rate = dv.getUint32(24, true), bits = dv.getUint16(34, true);
const s0 = dv.getInt16(44, true), s3 = dv.getInt16(44 + 6, true);
check(tag === 'RIFF' && dataTag === 'data' && rate === 48000 && bits === 16 && s0 === 0 && s3 === 32767, `WAV header + PCM roundtrip (rate=${rate}, bits=${bits})`);

// ---- episode detector: two pulses ----
const det = new EpisodeDetector(8, 5, 1500, 5000);
const events = [];
let tms = 0;
const feed = (lvl, ms) => { const steps = ms / 200; for (let k = 0; k < steps; k++) { tms += 200; const e = det.update(lvl + (Math.random() - 0.5), tms); if (e) events.push(e); } };
feed(-60, 8000);     // quiet baseline
feed(-45, 30000);    // episode 1 (~30s, +15 dB)
feed(-60, 12000);    // quiet
feed(-45, 20000);    // episode 2 (~20s)
feed(-60, 8000);     // quiet (closes episode 2)
const starts = events.filter(e => e.type === 'start').length;
const ends = events.filter(e => e.type === 'end').length;
check(starts === 2 && ends === 2, `détecteur d'épisodes → ${starts} starts, ${ends} ends`);

// ---- tonal prominence: strong line is prominent, broadband-only is not ----
const specMains = welch(sigMains, SR);
const promTone = tonalProminence(specMains.db, specMains.binHz, 50);
let yn = 0;
const sigNoise = gen(() => { yn = 0.97 * yn + 0.03 * rnd(); return 4.0 * yn; });
const specNoise = welch(sigNoise, SR);
const promNoise = tonalProminence(specNoise.db, specNoise.binHz, 100);
check(promTone > 15 && promNoise < 8, `proéminence tonale: raie=${promTone.toFixed(0)} dB, bruit=${promNoise.toFixed(0)} dB`);

console.log(`\n${pass}/${total} tests validés`);
process.exit(pass === total ? 0 : 1);
