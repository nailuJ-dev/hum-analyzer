// Waterfall spectrogram: frequency on X (aligned with the scope), time on Y
// (newest at top). Fixed-size ring of intensity rows, rendered via an offscreen
// image scaled to the visible canvas. Columns are pushed at a throttled rate so
// the window spans tens of seconds.

const FBINS = 256; // frequency resolution across the view range
const TROWS = 160; // time slices held on screen
const DYN_DB = 45; // dynamic range above the floor mapped to full intensity

function buildColormap(): Uint8Array {
  // dark teal -> amber -> white, on the instrument palette.
  const lut = new Uint8Array(256 * 3);
  const stops: Array<[number, [number, number, number]]> = [
    [0.0, [10, 16, 20]],
    [0.25, [22, 70, 80]],
    [0.5, [63, 208, 224]],
    [0.72, [255, 176, 46]],
    [1.0, [248, 246, 240]],
  ];
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let a = stops[0], b = stops[stops.length - 1];
    for (let s = 0; s < stops.length - 1; s++) {
      if (t >= stops[s][0] && t <= stops[s + 1][0]) { a = stops[s]; b = stops[s + 1]; break; }
    }
    const span = b[0] - a[0] || 1;
    const u = (t - a[0]) / span;
    lut[i * 3] = Math.round(a[1][0] + (b[1][0] - a[1][0]) * u);
    lut[i * 3 + 1] = Math.round(a[1][1] + (b[1][1] - a[1][1]) * u);
    lut[i * 3 + 2] = Math.round(a[1][2] + (b[1][2] - a[1][2]) * u);
  }
  return lut;
}

export class Spectrogram {
  private rows = new Uint8Array(FBINS * TROWS); // ring of intensity bytes
  private head = 0; // index of the newest row
  private filled = 0;
  private lut = buildColormap();
  private off: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;
  private maxF = 2000;

  constructor() {
    this.off = document.createElement('canvas');
    this.off.width = FBINS;
    this.off.height = TROWS;
    const c = this.off.getContext('2d');
    if (!c) throw new Error('2D context indisponible');
    this.octx = c;
  }

  setRange(maxF: number): void { this.maxF = maxF; }
  reset(): void { this.rows.fill(0); this.head = 0; this.filled = 0; }

  /** Push one spectrum frame (dB) with the current floor for normalisation. */
  push(db: Float32Array, binHz: number, floor: number): void {
    this.head = (this.head + 1) % TROWS;
    const base = this.head * FBINS;
    for (let x = 0; x < FBINS; x++) {
      const f = (x / (FBINS - 1)) * this.maxF;
      const bin = Math.min(db.length - 1, Math.max(0, Math.round(f / binHz)));
      const norm = (db[bin] - floor) / DYN_DB;
      this.rows[base + x] = Math.max(0, Math.min(255, Math.round(norm * 255)));
    }
    if (this.filled < TROWS) this.filled++;
  }

  render(canvas: HTMLCanvasElement): void {
    const img = this.octx.createImageData(FBINS, TROWS);
    const d = img.data;
    for (let y = 0; y < TROWS; y++) {
      // y=0 is newest (top): walk back from head.
      const ring = (this.head - y + TROWS * 2) % TROWS;
      const src = ring * FBINS;
      const dst = y * FBINS * 4;
      for (let x = 0; x < FBINS; x++) {
        const v = this.rows[src + x];
        const o = dst + x * 4;
        d[o] = this.lut[v * 3];
        d[o + 1] = this.lut[v * 3 + 1];
        d[o + 2] = this.lut[v * 3 + 2];
        d[o + 3] = 255;
      }
    }
    this.octx.putImageData(img, 0, 0);

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || 320;
    const cssH = canvas.clientHeight || 140;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    const g = canvas.getContext('2d');
    if (!g) return;
    g.imageSmoothingEnabled = true;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.drawImage(this.off, 0, 0, FBINS, TROWS, 0, 0, canvas.width, canvas.height);
  }

  hasData(): boolean { return this.filled > 0; }
}
