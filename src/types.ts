// Shared types for the hum analyzer.

export interface Spectrum {
  /** Magnitude spectrum in dB, one value per FFT bin (0 .. Nyquist). */
  db: Float32Array;
  /** Frequency width of one bin, in Hz. */
  binHz: number;
  sampleRate: number;
}

export type SourceId = 'mains' | 'mech' | 'switch';

export interface Candidate {
  id: SourceId;
  name: string;
  score: number;
  why: string;
  geste: string;
}

export interface Peak {
  freq: number;
  /** Absolute level in dB. */
  level: number;
  /** Level above the noise floor, in dB. */
  rel: number;
}

export type CombKind = 'mains' | 'mechanical' | 'tone' | 'none';

export interface Comb {
  kind: CombKind;
  /** Estimated fundamental / line spacing, Hz (null when undetermined). */
  f0: number | null;
  note: string;
}

export interface Diagnosis {
  floor: number;
  a50: number;
  a100: number;
  broadband: number;
  hfPeak: number;
  hfBroad: number;
  domFreq: number;
  domRel: number;
  locked: boolean;
  nearest50: number;
  weak: boolean;
  /** Dominant line's rise above its local neighbourhood (tonal audibility), dB. */
  tonalProminence: number;
  tonalFreq: number;
  candidates: Candidate[];
  peaks: Peak[];
  comb: Comb;
}

export interface EpisodeRecord {
  id: string;
  /** Epoch ms. */
  start: number;
  end: number | null;
  /** Seconds, null while ongoing. */
  durationS: number | null;
  /** Peak broadband level reached, dB above baseline. */
  peakRel: number;
  /** 'auto' (detector) or 'manual'. */
  origin: 'auto' | 'manual';
  note?: string;
}

export type ViewRange = 500 | 2000 | 8000;

export interface Settings {
  viewRangeHz: ViewRange;
  averaging: boolean;
  autoEpisodes: boolean;
  /** Episode trigger, dB above baseline. */
  thresholdDb: number;
}
