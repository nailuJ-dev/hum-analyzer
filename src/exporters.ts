// Export helpers: diagnostic report, spectrum CSV, episode CSV, WAV download.

import type { Diagnosis, EpisodeRecord, Spectrum } from './types';
import { estimateCycleSeconds, formatDuration } from './episodes';

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

export function spectrumCsv(spec: Spectrum, maxF = 2000): string {
  const lines = ['freq_hz,level_db'];
  const maxBin = Math.min(spec.db.length - 1, Math.round(maxF / spec.binHz));
  for (let i = 1; i <= maxBin; i++) lines.push(`${(i * spec.binHz).toFixed(2)},${spec.db[i].toFixed(2)}`);
  return lines.join('\n');
}

export function episodesCsv(list: EpisodeRecord[]): string {
  const lines = ['debut_iso,fin_iso,duree_s,niveau_db,origine,note'];
  for (const e of list) {
    const start = new Date(e.start).toISOString();
    const end = e.end ? new Date(e.end).toISOString() : '';
    lines.push(`${start},${end},${e.durationS ?? ''},${e.peakRel.toFixed(1)},${e.origin},${(e.note ?? '').replace(/,/g, ';')}`);
  }
  return lines.join('\n');
}

export function diagnosticReport(d: Diagnosis, episodes: EpisodeRecord[], spec: Spectrum): string {
  const top = d.candidates[0];
  const cycle = estimateCycleSeconds(episodes);
  const L: string[] = [];
  L.push('RAPPORT DE DIAGNOSTIC — BRUIT BASSE FRÉQUENCE');
  L.push(`Généré le ${new Date().toLocaleString('fr-FR')}`);
  L.push(`Échantillonnage : ${spec.sampleRate} Hz · résolution ${spec.binHz.toFixed(2)} Hz/bin`);
  L.push('');
  L.push('— HYPOTHÈSE PRINCIPALE —');
  L.push(`${top.name} (confiance ${Math.round(top.score)}/100)`);
  L.push(top.why);
  L.push(`Action : ${top.geste.replace(/<\/?b>/g, '')}`);
  L.push('');
  L.push('— HYPOTHÈSES SECONDAIRES —');
  for (const c of d.candidates.slice(1)) L.push(`${c.name} : ${Math.round(c.score)}/100`);
  L.push('');
  L.push('— MESURES —');
  L.push(`Raie dominante : ${d.domRel < 8 ? 'aucune nette' : `${Math.round(d.domFreq)} Hz (+${d.domRel.toFixed(0)} dB / fond)`}`);
  L.push(`Verrouillage réseau : ${d.locked ? `oui (${d.nearest50} Hz, origine électrique)` : 'non (mécanique)'}`);
  L.push(`Niveau 50 Hz : +${d.a50.toFixed(0)} dB · 100 Hz : +${d.a100.toFixed(0)} dB`);
  L.push(`Large bande mécanique : +${d.broadband.toFixed(0)} dB · HF découpage : +${d.hfPeak.toFixed(0)} dB`);
  const tonal = d.tonalProminence >= 9 ? 'nettement audible' : d.tonalProminence >= 6 ? 'marginale' : 'faible';
  L.push(`Proéminence tonale : +${d.tonalProminence.toFixed(0)} dB à ${Math.round(d.tonalFreq)} Hz (audibilité ${tonal}).`);
  L.push(`Peigne harmonique : ${d.comb.note}`);
  if (d.peaks.length) {
    L.push('Raies détectées : ' + d.peaks.map((p) => `${Math.round(p.freq)} Hz (+${p.rel.toFixed(0)})`).join(', '));
  }
  L.push('');
  L.push('— ÉPISODES —');
  if (episodes.length) {
    L.push(`${episodes.length} épisode(s) enregistré(s).`);
    if (cycle) L.push(`Cycle moyen entre déclenchements : ${formatDuration(cycle)} → compatible avec une source à cyclage thermostatique.`);
    for (const e of episodes.slice(0, 20)) {
      const dur = e.durationS ? formatDuration(e.durationS) : 'en cours';
      L.push(`  ${new Date(e.start).toLocaleString('fr-FR')} — ${dur} (${e.origin})`);
    }
  } else {
    L.push('Aucun épisode enregistré.');
  }
  L.push('');
  L.push('Note : mesures relatives (non étalonnées en dB SPL). Outil d\'aide au diagnostic.');
  return L.join('\n');
}

export function exportReport(d: Diagnosis, episodes: EpisodeRecord[], spec: Spectrum): void {
  downloadBlob(`rapport-bruit-${stamp()}.txt`, new Blob([diagnosticReport(d, episodes, spec)], { type: 'text/plain;charset=utf-8' }));
}
export function exportSpectrum(spec: Spectrum, maxF: number): void {
  downloadBlob(`spectre-${stamp()}.csv`, new Blob([spectrumCsv(spec, maxF)], { type: 'text/csv;charset=utf-8' }));
}
export function exportEpisodes(list: EpisodeRecord[]): void {
  downloadBlob(`episodes-${stamp()}.csv`, new Blob([episodesCsv(list)], { type: 'text/csv;charset=utf-8' }));
}
export function exportWav(wav: ArrayBuffer): void {
  downloadBlob(`capture-${stamp()}.wav`, new Blob([wav], { type: 'audio/wav' }));
}
