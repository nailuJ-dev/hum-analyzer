// Digital signal processing primitives. Pure functions, no DOM.

import type { Spectrum } from './types';

/** In-place iterative radix-2 FFT. Length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const vr = re[b] * cwr - im[b] * cwi;
        const vi = re[b] * cwi + im[b] * cwr;
        re[b] = re[a] - vr; im[b] = im[a] - vi;
        re[a] = re[a] + vr; im[a] = im[a] + vi;
        const ncwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = ncwr;
      }
    }
  }
}

/** Periodic Hann window of length N. */
export function hann(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}

/** Welch-averaged magnitude spectrum (dB) from mono samples. */
export function welchSpectrum(
  samples: Float32Array,
  sampleRate: number,
  fftSize = 32768,
  maxWindows = 120,
): Spectrum {
  const n = fftSize;
  const half = n >> 1;
  const w = hann(n);
  const power = new Float64Array(half);
  const hop = half;
  let windows = 0;

  if (samples.length >= n) {
    for (let s = 0; s + n <= samples.length && windows < maxWindows; s += hop) {
      const re = new Float64Array(n);
      const im = new Float64Array(n);
      for (let i = 0; i < n; i++) re[i] = samples[s + i] * w[i];
      fft(re, im);
      for (let i = 0; i < half; i++) power[i] += re[i] * re[i] + im[i] * im[i];
      windows++;
    }
  } else {
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    const len = samples.length;
    for (let i = 0; i < len; i++) re[i] = samples[i] * w[i];
    fft(re, im);
    for (let i = 0; i < half; i++) power[i] += re[i] * re[i] + im[i] * im[i];
    windows = 1;
  }

  const db = new Float32Array(half);
  for (let i = 0; i < half; i++) db[i] = 10 * Math.log10(power[i] / windows + 1e-12);
  return { db, binHz: sampleRate / n, sampleRate };
}

/**
 * Online accumulator for a true (unsmoothed) average spectrum, fed from the
 * analyser's per-frame dB data. More stable than the analyser's EMA over a
 * long capture, and the estimate keeps improving the longer you watch.
 */
export class SpectrumAverager {
  private power: Float64Array;
  private count = 0;
  constructor(public readonly bins: number, public readonly binHz: number, public readonly sampleRate: number) {
    this.power = new Float64Array(bins);
  }
  reset(): void { this.power.fill(0); this.count = 0; }
  /** Add one frame of dB values. */
  add(db: Float32Array): void {
    for (let i = 0; i < this.bins; i++) this.power[i] += Math.pow(10, db[i] / 10);
    this.count++;
  }
  spectrum(): Spectrum {
    const out = new Float32Array(this.bins);
    const c = Math.max(1, this.count);
    for (let i = 0; i < this.bins; i++) out[i] = 10 * Math.log10(this.power[i] / c + 1e-12);
    return { db: out, binHz: this.binHz, sampleRate: this.sampleRate };
  }
}

/** Encode mono 16-bit PCM as a WAV file. */
export function encodeWav(int16: Int16Array, sampleRate: number): ArrayBuffer {
  const dataLen = int16.length * 2;
  const buf = new ArrayBuffer(44 + dataLen);
  const v = new DataView(buf);
  const wstr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  wstr(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); wstr(8, 'WAVE');
  wstr(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  wstr(36, 'data'); v.setUint32(40, dataLen, true);
  let off = 44;
  for (let i = 0; i < int16.length; i++, off += 2) v.setInt16(off, int16[i], true);
  return buf;
}
