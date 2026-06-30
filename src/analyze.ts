// Peak detection, harmonic-comb classification and source diagnosis. No DOM.

import type { Spectrum, Diagnosis, Candidate, Peak, Comb } from './types';

function median(db: Float32Array, a: number, b: number): number {
  const s: number[] = [];
  for (let i = a; i <= b && i < db.length; i++) s.push(db[i]);
  if (!s.length) return -120;
  s.sort((x, y) => x - y);
  return s[s.length >> 1];
}

function peakIn(db: Float32Array, binHz: number, f: number, tol: number): { level: number; freq: number } {
  const i0 = Math.max(1, Math.round((f - tol) / binHz));
  const i1 = Math.round((f + tol) / binHz);
  let m = -Infinity, mi = i0;
  for (let i = i0; i <= i1 && i < db.length; i++) if (db[i] > m) { m = db[i]; mi = i; }
  return { level: m, freq: mi * binHz };
}

function bandStat(db: Float32Array, binHz: number, fa: number, fb: number): number {
  const i0 = Math.round(fa / binHz), i1 = Math.round(fb / binHz);
  const vals: number[] = [];
  for (let i = i0; i <= i1 && i < db.length; i++) {
    const f = i * binHz;
    if (Math.abs(f - 50 * Math.round(f / 50)) > 5) vals.push(db[i]);
  }
  if (!vals.length) return -120;
  vals.sort((x, y) => x - y);
  return vals[vals.length >> 1];
}

/** Local maxima above the floor in 20..maxF Hz, strongest first. */
export function detectPeaks(spec: Spectrum, floor: number, maxF = 2000, minRel = 8, limit = 8): Peak[] {
  const { db, binHz } = spec;
  const i0 = Math.max(2, Math.round(20 / binHz));
  const i1 = Math.min(db.length - 2, Math.round(maxF / binHz));
  const peaks: Peak[] = [];
  for (let i = i0; i <= i1; i++) {
    if (db[i] > db[i - 1] && db[i] >= db[i + 1] && db[i] - floor > minRel) {
      // refine with a 3-point parabolic interpolation for sub-bin accuracy.
      const a = db[i - 1], b = db[i], c = db[i + 1];
      const denom = a - 2 * b + c;
      const delta = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
      const freq = (i + Math.max(-0.5, Math.min(0.5, delta))) * binHz;
      peaks.push({ freq, level: b, rel: b - floor });
      i++; // skip the immediate neighbour
    }
  }
  peaks.sort((x, y) => y.level - x.level);
  // de-duplicate peaks closer than 4 Hz, keeping the stronger.
  const kept: Peak[] = [];
  for (const p of peaks) {
    if (!kept.some((q) => Math.abs(q.freq - p.freq) < 4)) kept.push(p);
    if (kept.length >= limit) break;
  }
  return kept;
}

/** Classify the peak set as a mains comb, a mechanical comb, a pure tone, or nothing. */
export function detectComb(peaks: Peak[]): Comb {
  const strong = peaks.filter((p) => p.rel > 10).sort((a, b) => a.freq - b.freq);
  if (strong.length === 0) return { kind: 'none', f0: null, note: 'Aucune raie nette.' };

  const onGrid = strong.filter((p) => p.freq >= 40 && Math.abs(p.freq - 50 * Math.round(p.freq / 50)) <= 3);
  if (onGrid.length / strong.length >= 0.6 && onGrid.length >= 2) {
    return { kind: 'mains', f0: 50, note: 'Peigne harmonique calé sur 50 Hz → origine secteur (champ électromagnétique).' };
  }
  if (strong.length === 1) {
    const f = Math.round(strong[0].freq);
    return { kind: 'tone', f0: f, note: `Raie isolée à ${f} Hz, sans harmoniques nets → tonalité pure (résonance possible).` };
  }
  // Estimate fundamental from the median spacing between consecutive lines.
  const diffs: number[] = [];
  for (let i = 1; i < strong.length; i++) diffs.push(strong[i].freq - strong[i - 1].freq);
  diffs.sort((a, b) => a - b);
  const spacing = diffs[diffs.length >> 1];
  const f0 = Math.round(Math.min(spacing, strong[0].freq));
  return {
    kind: 'mechanical',
    f0,
    note: `Harmoniques espacées de ~${Math.round(spacing)} Hz, hors grille 50 Hz → origine mécanique (rotation, pompe).`,
  };
}

const clamp = (x: number) => Math.max(0, Math.min(100, x));

/**
 * Tonal prominence: how far a line rises above its local neighbourhood.
 * Approximates tonal audibility (the basis of low-frequency noise complaints):
 * compares the peak to the median of a ±50 Hz band around it, excluding ±6 Hz.
 */
function tonalProminence(db: Float32Array, binHz: number, freq: number): number {
  const peakBin = Math.round(freq / binHz);
  let peak = -Infinity;
  for (let i = peakBin - 1; i <= peakBin + 1; i++) if (i >= 0 && i < db.length && db[i] > peak) peak = db[i];
  const lo = Math.round((freq - 50) / binHz), hi = Math.round((freq + 50) / binHz);
  const exclude = Math.round(6 / binHz);
  const vals: number[] = [];
  for (let i = lo; i <= hi; i++) {
    if (i < 1 || i >= db.length) continue;
    if (Math.abs(i - peakBin) <= exclude) continue;
    vals.push(db[i]);
  }
  if (vals.length < 3) return 0;
  vals.sort((a, b) => a - b);
  return peak - vals[vals.length >> 1];
}

export function diagnose(spec: Spectrum): Diagnosis {
  const { db, binHz } = spec;
  const floor = median(db, Math.round(600 / binHz), Math.round(2000 / binHz));

  const h50 = peakIn(db, binHz, 50, 3);
  const h100 = peakIn(db, binHz, 100, 3);
  const h150 = peakIn(db, binHz, 150, 3);
  const h200 = peakIn(db, binHz, 200, 3);
  const a50 = h50.level - floor, a100 = h100.level - floor;
  const a150 = h150.level - floor, a200 = h200.level - floor;
  const nH = [a50, a100, a150, a200].filter((a) => a > 10).length;
  const mainsStrength = Math.max(a50, a100);

  const broadband = bandStat(db, binHz, 35, 480) - floor;

  let hfMax = -Infinity, hfFreq = 2000;
  const hi0 = Math.round(2000 / binHz), hi1 = Math.round(9000 / binHz);
  for (let i = hi0; i <= hi1 && i < db.length; i++) if (db[i] > hfMax) { hfMax = db[i]; hfFreq = i * binHz; }
  void hfFreq;
  const hfPeak = hfMax - floor;
  const hfBroad = bandStat(db, binHz, 2000, 9000) - floor;

  let dMax = -Infinity, dFreq = 0;
  const di0 = Math.round(20 / binHz), di1 = Math.round(2000 / binHz);
  for (let i = di0; i <= di1 && i < db.length; i++) if (db[i] > dMax) { dMax = db[i]; dFreq = i * binHz; }
  const domRel = dMax - floor;
  const nearest50 = 50 * Math.round(dFreq / 50);
  const locked = nearest50 > 0 && Math.abs(dFreq - nearest50) <= 2;

  let mains = clamp((mainsStrength - 8) * 3.0 + nH * 6 - Math.max(0, broadband - 4) * 6.0 - Math.max(0, hfPeak - 14) * 1.6);
  let mech = clamp(Math.max(0, broadband - 4) * 7.0 + (mainsStrength > 8 ? 14 : 0) - Math.max(0, hfPeak - 18) * 1.4);
  let sw = clamp((hfPeak - 10) * 3.6 + Math.max(0, hfBroad - 6) * 2.0);
  if (domRel < 8) { mains *= 0.35; mech *= 0.35; sw *= 0.5; }

  const coreDominant = a100 > a50 + 6;

  const candidates: Candidate[] = [
    {
      id: 'mains' as const,
      name: 'Ronflement secteur · électromagnétique',
      score: mains,
      why: coreDominant
        ? "Le 100 Hz domine le 50 Hz : magnétostriction d'un noyau ferromagnétique. Raies pures, fond large bande faible."
        : 'Raies à 50/100 Hz et harmoniques, fond large bande faible. Signature électrique pure.',
      geste: coreDominant
        ? '<b>Transformateur, ballast ou alimentation</b> dans une gaine proche de la chambre. Repère la boîte ou le conduit le long de la paroi qui vibre.'
        : '<b>Contacteur heures creuses, petit transformateur ou résistance.</b> Suis la gaine ou le tableau le long du mur qui vibre, coupe les départs un par un.',
    },
    {
      id: 'mech' as const,
      name: 'Moteur · compresseur · pompe',
      score: mech,
      why: 'Raie 50/100 Hz noyée dans un bruit mécanique large bande. Cohérent avec un cycle thermostatique de ~15 min.',
      geste:
        '<b>Compresseur voisin</b> (frigo, congélateur, clim, cave à vin, déshumidificateur) <b>ou circulateur ECS</b>. Mur mitoyen qui vibre → frappe chez le voisin. Canalisation qui vibre → bouclage collectif, saisis le syndic.',
    },
    {
      id: 'switch' as const,
      name: 'Électronique à découpage · HF',
      score: sw,
      why: "Énergie haute fréquence (kHz), grésillement aigu plutôt qu'un ronflement 50 Hz.",
      geste:
        "<b>Recharge VE, alimentation à découpage ou plaque à induction.</b> Corrèle les épisodes avec les nuits de recharge ou les créneaux de cuisson d'un voisin.",
    },
  ].sort((x, y) => y.score - x.score);

  const peaks = detectPeaks(spec, floor);
  const comb = detectComb(peaks);
  const prom = domRel >= 8 ? tonalProminence(db, binHz, dFreq) : 0;

  return {
    floor, a50, a100, broadband, hfPeak, hfBroad,
    domFreq: dFreq, domRel, locked, nearest50,
    weak: candidates[0].score < 18,
    tonalProminence: prom, tonalFreq: dFreq,
    candidates, peaks, comb,
  };
}
