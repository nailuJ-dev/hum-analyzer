// Episode detection from a broadband-level stream, plus cycle estimation.
// An "episode" is a sustained rise above the rolling baseline — the temporal
// signature that distinguishes a cycling source (compressor, ~15 min) from a
// continuous one. No DOM.

import type { EpisodeRecord } from './types';

export type DetectorEvent =
  | { type: 'start'; t: number }
  | { type: 'end'; start: number; end: number; durationS: number; peakRel: number };

export class EpisodeDetector {
  private baseline = NaN;
  private active = false;
  private activeStart = 0;
  private peakRel = 0;
  private pendingStart = 0;
  private pendingStop = 0;

  constructor(
    private enterDb = 8,
    private exitDb = 5,
    private minOnMs = 1500,
    private minOffMs = 5000,
  ) {}

  setThreshold(enterDb: number): void {
    this.enterDb = enterDb;
    this.exitDb = Math.max(2, enterDb - 3);
  }

  /** Feed one broadband level (dB) at time t (epoch ms). */
  update(level: number, t: number): DetectorEvent | null {
    if (Number.isNaN(this.baseline)) { this.baseline = level; return null; }
    // Adapt the baseline only when quiet, so a long episode doesn't drag it up.
    const rel = level - this.baseline;
    if (rel < this.enterDb * 0.5) this.baseline = this.baseline * 0.995 + level * 0.005;

    if (!this.active) {
      if (rel > this.enterDb) {
        if (!this.pendingStart) this.pendingStart = t;
        else if (t - this.pendingStart > this.minOnMs) {
          this.active = true;
          this.activeStart = this.pendingStart;
          this.peakRel = rel;
          this.pendingStart = 0;
          return { type: 'start', t: this.activeStart };
        }
      } else {
        this.pendingStart = 0;
      }
    } else {
      if (rel > this.peakRel) this.peakRel = rel;
      if (rel < this.exitDb) {
        if (!this.pendingStop) this.pendingStop = t;
        else if (t - this.pendingStop > this.minOffMs) {
          const end = this.pendingStop;
          const start = this.activeStart;
          const peakRel = this.peakRel;
          this.active = false;
          this.pendingStop = 0;
          return { type: 'end', start, end, durationS: (end - start) / 1000, peakRel };
        }
      } else {
        this.pendingStop = 0;
      }
    }
    return null;
  }

  reset(): void {
    this.baseline = NaN; this.active = false; this.pendingStart = 0; this.pendingStop = 0; this.peakRel = 0;
  }
  isActive(): boolean { return this.active; }
}

/** Median interval between episode starts, in seconds (null if < 3 episodes). */
export function estimateCycleSeconds(episodes: EpisodeRecord[]): number | null {
  const starts = episodes.map((e) => e.start).sort((a, b) => a - b);
  if (starts.length < 3) return null;
  const diffs: number[] = [];
  for (let i = 1; i < starts.length; i++) diffs.push((starts[i] - starts[i - 1]) / 1000);
  diffs.sort((a, b) => a - b);
  return diffs[diffs.length >> 1];
}

export function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}
