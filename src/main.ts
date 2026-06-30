// Application controller. Owns UI state, the live loop and persistence.

import './style.css';
import { welchSpectrum, SpectrumAverager, encodeWav } from './dsp';
import { diagnose } from './analyze';
import { drawSpectrum, freqAtPointer, drawTimeline } from './render';
import { Spectrogram } from './spectrogram';
import { startMic, decodeFile, micAvailable, Recorder, broadbandLevel, type LiveMic } from './audio';
import { EpisodeDetector, estimateCycleSeconds, formatDuration } from './episodes';
import { loadSettings, saveSettings, loadEpisodes, saveEpisodes } from './store';
import { exportReport, exportSpectrum, exportEpisodes, exportWav } from './exporters';
import type { Spectrum, Diagnosis, EpisodeRecord, Settings, ViewRange } from './types';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} introuvable`);
  return el as T;
};

const ui = {
  led: $('led'), status: $('statusTxt'),
  scope: $<HTMLCanvasElement>('scope'),
  hfFill: $('hffill'), hfVal: $('hfval'),
  specgram: $<HTMLCanvasElement>('specgram'),
  timeline: $<HTMLCanvasElement>('timeline'),
  levelFill: $('levelFill'), levelVal: $('levelVal'), epPill: $('epPill'),
  verdict: $('verdict'),
  mDom: $('mDom'), m50: $('m50'), m100: $('m100'), mMech: $('mMech'), mHf: $('mHf'), mTonal: $('mTonal'), mLock: $('mLock'),
  combNote: $('combNote'), peakTable: $('peakTable'),
  cycleNote: $('cycleNote'), logCount: $('logCount'), logList: $<HTMLUListElement>('logList'),
  selRange: $<HTMLSelectElement>('selRange'), chkAvg: $<HTMLInputElement>('chkAvg'),
  chkAuto: $<HTMLInputElement>('chkAuto'), rangeThresh: $<HTMLInputElement>('rangeThresh'), threshVal: $('threshVal'),
  btnFile: $<HTMLButtonElement>('btnFile'), btnMic: $<HTMLButtonElement>('btnMic'),
  btnRec: $<HTMLButtonElement>('btnRec'), btnStop: $<HTMLButtonElement>('btnStop'), file: $<HTMLInputElement>('file'),
  btnMark: $<HTMLButtonElement>('btnMark'), btnCopy: $<HTMLButtonElement>('btnCopy'), btnClear: $<HTMLButtonElement>('btnClear'),
  btnExpReport: $<HTMLButtonElement>('btnExpReport'), btnExpSpectrum: $<HTMLButtonElement>('btnExpSpectrum'),
  btnExpEpisodes: $<HTMLButtonElement>('btnExpEpisodes'), btnExpWav: $<HTMLButtonElement>('btnExpWav'),
};

let settings: Settings = loadSettings();
let episodes: EpisodeRecord[] = loadEpisodes();

let live: LiveMic | null = null;
let rafId = 0;
let averager: SpectrumAverager | null = null;
let instDb: Float32Array<ArrayBuffer> | null = null;
let peakDb: Float32Array<ArrayBuffer> | null = null;
let frame = 0;
let lastColMs = 0;
let lastTlMs = 0;
let levelHistory: Array<{ t: number; level: number }> = [];
let lastScopeSpec: Spectrum | null = null;
let lastDiag: Diagnosis | null = null;
let cursorFreq: number | null = null;
let wakeLock: WakeLockSentinel | null = null;
let recorder: Recorder | null = null;
let lastWav: ArrayBuffer | null = null;
let ongoing: EpisodeRecord | null = null;

const spectro = new Spectrogram();
const detector = new EpisodeDetector(settings.thresholdDb);

const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const fmt = (x: number): string => `${x >= 0 ? '+' : ''}${x.toFixed(0)} dB`;
const specRange = () => Math.min(settings.viewRangeHz, 2000);

function setStatus(state: 'idle' | 'live' | 'busy', text: string): void {
  ui.led.className = `led ${state}`;
  ui.status.textContent = text;
}

// ---- diagnosis UI ----
function updateDiagnosis(d: Diagnosis): void {
  lastDiag = d;
  ui.mDom.innerHTML = d.domRel < 8 ? '—' : `${Math.round(d.domFreq)} Hz <small>${fmt(d.domRel)} / fond</small>`;
  ui.m50.textContent = fmt(d.a50);
  ui.m100.textContent = fmt(d.a100);
  ui.mMech.textContent = fmt(d.broadband);
  ui.mHf.textContent = fmt(d.hfPeak);
  ui.mTonal.innerHTML = d.domRel < 8
    ? '—'
    : d.tonalProminence >= 9
      ? `<b class="hl">${fmt(d.tonalProminence)}</b> @ ${Math.round(d.tonalFreq)} Hz`
      : `${fmt(d.tonalProminence)} @ ${Math.round(d.tonalFreq)} Hz`;
  ui.mLock.innerHTML = d.domRel < 8
    ? '<span class="warn">signal trop faible</span>'
    : d.locked
      ? `verrouillé sur ${d.nearest50} Hz → <b class="hl">électrique</b>`
      : 'hors réseau → <b class="hl">mécanique</b>';
  ui.combNote.textContent = d.comb.note;

  ui.peakTable.innerHTML = d.peaks.length
    ? d.peaks.map((p) => `<tr><td>${Math.round(p.freq)} Hz</td><td>${fmt(p.rel)}</td></tr>`).join('')
    : '<tr><td colspan="2" class="empty">aucune raie</td></tr>';

  const hfPct = Math.max(0, Math.min(100, (d.hfPeak - 4) * 4));
  ui.hfFill.style.width = `${hfPct}%`;
  ui.hfVal.textContent = d.hfPeak < 6 ? 'négligeable' : fmt(d.hfPeak);

  if (d.weak) {
    ui.verdict.innerHTML = `<article class="cand top"><header class="cand-row"><span class="cand-name">Signal trop faible</span></header>
      <p class="cand-why">Rapproche le micro de la paroi qui vibre, enregistre en plein épisode, et coupe la réduction de bruit.</p></article>`;
    return;
  }
  ui.verdict.innerHTML = d.candidates.map((c, i) => `
    <article class="cand ${i === 0 ? 'top' : ''}">
      <header class="cand-row"><span class="cand-name">${c.name}</span><span class="cand-pct">${Math.round(c.score)}</span></header>
      <div class="meter"><i style="width:${Math.round(c.score)}%"></i></div>
      <p class="cand-why">${c.why}</p>
      ${i === 0 ? `<p class="cand-geste">→ ${c.geste}</p>` : ''}
    </article>`).join('');
}

// ---- episode UI + persistence ----
function persistEpisodes(): void { saveEpisodes(episodes); renderEpisodes(); }

function renderEpisodes(): void {
  ui.logCount.textContent = `${episodes.length}`;
  const cyc = estimateCycleSeconds(episodes.filter((e) => e.origin === 'auto'));
  ui.cycleNote.textContent = cyc ? `Cycle moyen ~ ${formatDuration(cyc)}` : 'Cycle : pas assez d\'épisodes';
  ui.logList.innerHTML = episodes.length
    ? episodes.slice(0, 60).map((e) => {
        const when = new Date(e.start).toLocaleString('fr-FR');
        const dur = e.end == null ? 'en cours' : e.durationS ? formatDuration(e.durationS) : 'instant';
        const tag = e.origin === 'auto' ? '●' : '○';
        return `<li>${tag} ${when} <span class="dur">${dur}</span></li>`;
      }).join('')
    : '<li class="empty">Aucun épisode noté.</li>';
}

function setPill(active: boolean): void {
  ui.epPill.textContent = active ? 'ÉPISODE EN COURS' : '—';
  ui.epPill.className = `pill ${active ? 'on' : ''}`;
}

// ---- wake lock ----
async function acquireWakeLock(): Promise<void> {
  try {
    const nav = navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<WakeLockSentinel> } };
    if (nav.wakeLock) wakeLock = await nav.wakeLock.request('screen');
  } catch { /* */ }
}
function releaseWakeLock(): void { wakeLock?.release().catch(() => {}); wakeLock = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && live) void acquireWakeLock(); });

// ---- live loop ----
function redrawScope(): void {
  if (!lastScopeSpec) return;
  drawSpectrum(ui.scope, lastScopeSpec, { maxF: settings.viewRangeHz, peakHold: peakDb, cursorFreq });
}

async function onMic(): Promise<void> {
  stopLive();
  setStatus('busy', 'OUVERTURE MICRO…');
  try {
    live = await startMic();
    void acquireWakeLock();
    const bins = live.analyser.frequencyBinCount;
    averager = new SpectrumAverager(bins, live.binHz, live.sampleRate);
    const bufferBytes = bins * Float32Array.BYTES_PER_ELEMENT;
    instDb = new Float32Array(new ArrayBuffer(bufferBytes));
    peakDb = new Float32Array(new ArrayBuffer(bufferBytes));
    peakDb.fill(-200);
    detector.reset(); detector.setThreshold(settings.thresholdDb);
    spectro.reset(); spectro.setRange(specRange());
    frame = 0; lastColMs = 0; lastTlMs = 0; levelHistory = [];
    drawTimeline(ui.timeline, levelHistory, episodes);
    ui.btnStop.disabled = false; ui.btnRec.disabled = false;
    ui.btnMic.disabled = true; ui.btnFile.disabled = true;
    setStatus('live', 'MICRO EN DIRECT');

    const loop = (): void => {
      if (!live || !instDb || !peakDb || !averager) return;
      live.analyser.getFloatFrequencyData(instDb);
      for (let i = 0; i < instDb.length; i++) if (instDb[i] > peakDb[i]) peakDb[i] = instDb[i];

      let scopeSpec: Spectrum;
      if (settings.averaging) { averager.add(instDb); scopeSpec = averager.spectrum(); }
      else scopeSpec = { db: instDb, binHz: live.binHz, sampleRate: live.sampleRate };
      lastScopeSpec = scopeSpec;
      drawSpectrum(ui.scope, scopeSpec, { maxF: settings.viewRangeHz, peakHold: peakDb, cursorFreq });

      const now = performance.now();
      if (now - lastColMs > 120) {
        lastColMs = now;
        const floor = lastDiag?.floor ?? -100;
        spectro.push(instDb, live.binHz, floor);
        spectro.render(ui.specgram);

        const level = broadbandLevel(instDb, live.binHz);
        const rel = level - (lastDiag?.floor ?? level);
        ui.levelFill.style.width = `${Math.max(0, Math.min(100, (level + 100) * 1.4))}%`;
        ui.levelVal.textContent = `${level.toFixed(0)} dB`;

        const tnow = Date.now();
        if (tnow - lastTlMs > 1000) {
          lastTlMs = tnow;
          levelHistory.push({ t: tnow, level });
          if (levelHistory.length > 2000) levelHistory.shift();
          drawTimeline(ui.timeline, levelHistory, episodes);
        }

        if (settings.autoEpisodes) {
          const ev = detector.update(level, Date.now());
          if (ev?.type === 'start') {
            ongoing = { id: uid(), start: ev.t, end: null, durationS: null, peakRel: 0, origin: 'auto' };
            episodes.unshift(ongoing); persistEpisodes(); setPill(true);
          } else if (ev?.type === 'end') {
            if (ongoing) { ongoing.end = ev.end; ongoing.durationS = ev.durationS; ongoing.peakRel = ev.peakRel; ongoing = null; }
            else episodes.unshift({ id: uid(), start: ev.start, end: ev.end, durationS: ev.durationS, peakRel: ev.peakRel, origin: 'auto' });
            persistEpisodes(); setPill(false);
          } else {
            setPill(detector.isActive());
          }
        }
        void rel;
      }

      if (frame++ % 25 === 0) updateDiagnosis(diagnose(scopeSpec));
      rafId = requestAnimationFrame(loop);
    };
    loop();
  } catch (err) {
    stopLive();
    setStatus('idle', 'EN ATTENTE');
    alert(`Micro indisponible : ${(err as Error).message}\nUtilise « Analyser un enregistrement » si besoin.`);
  }
}

function onRec(): void {
  if (!live) return;
  if (!recorder) {
    recorder = new Recorder(live.sampleRate);
    recorder.start(live.ctx, live.source);
    ui.btnRec.textContent = 'Stop enr.';
    ui.btnRec.classList.add('recording');
  } else {
    const { pcm, sampleRate, seconds, capped } = recorder.stop();
    recorder = null;
    ui.btnRec.textContent = 'Enregistrer';
    ui.btnRec.classList.remove('recording');
    if (pcm.length) {
      lastWav = encodeWav(pcm, sampleRate);
      ui.btnExpWav.disabled = false;
      if (capped) alert(`Enregistrement plafonné à ${Math.round(seconds)} s (limite mémoire).`);
    }
  }
}

function stopLive(): void {
  if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  if (recorder) { const r = recorder.stop(); recorder = null; if (r.pcm.length) { lastWav = encodeWav(r.pcm, r.sampleRate); ui.btnExpWav.disabled = false; } ui.btnRec.textContent = 'Enregistrer'; ui.btnRec.classList.remove('recording'); }
  if (ongoing) { ongoing.end = Date.now(); ongoing.durationS = (ongoing.end - ongoing.start) / 1000; ongoing = null; persistEpisodes(); }
  live?.stop(); live = null;
  averager = null; instDb = peakDb = null;
  releaseWakeLock();
  setPill(false);
  ui.btnStop.disabled = true; ui.btnRec.disabled = true;
  ui.btnMic.disabled = !micAvailable(); ui.btnFile.disabled = false;
  if (ui.status.textContent === 'MICRO EN DIRECT') setStatus('idle', 'EN ATTENTE');
}

// ---- file analysis ----
async function onFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  stopLive();
  setStatus('busy', 'ANALYSE…');
  try {
    const { samples, sampleRate } = await decodeFile(file);
    await new Promise((r) => setTimeout(r, 30));
    const spec = welchSpectrum(samples, sampleRate);
    lastScopeSpec = spec; peakDb = null;
    drawSpectrum(ui.scope, spec, { maxF: settings.viewRangeHz, peakHold: null, cursorFreq });
    updateDiagnosis(diagnose(spec));
    levelHistory = [];
    drawTimeline(ui.timeline, levelHistory, episodes);
    setStatus('idle', 'ANALYSE TERMINÉE');
  } catch (err) {
    setStatus('idle', 'EN ATTENTE');
    alert(`Fichier non lu : ${(err as Error).message}\nEssaie un export WAV ou MP3.`);
  } finally {
    input.value = '';
  }
}

// ---- settings ----
function applySettingsToUi(): void {
  ui.selRange.value = String(settings.viewRangeHz);
  ui.chkAvg.checked = settings.averaging;
  ui.chkAuto.checked = settings.autoEpisodes;
  ui.rangeThresh.value = String(settings.thresholdDb);
  ui.threshVal.textContent = `${settings.thresholdDb} dB`;
}

// ---- wiring ----
ui.btnMic.addEventListener('click', () => void onMic());
ui.btnRec.addEventListener('click', onRec);
ui.btnStop.addEventListener('click', stopLive);
ui.btnFile.addEventListener('click', () => ui.file.click());
ui.file.addEventListener('change', (e) => void onFile(e));

ui.selRange.addEventListener('change', () => {
  settings.viewRangeHz = Number(ui.selRange.value) as ViewRange;
  saveSettings(settings); spectro.setRange(specRange()); redrawScope();
});
ui.chkAvg.addEventListener('change', () => { settings.averaging = ui.chkAvg.checked; saveSettings(settings); averager?.reset(); });
ui.chkAuto.addEventListener('change', () => { settings.autoEpisodes = ui.chkAuto.checked; saveSettings(settings); });
ui.rangeThresh.addEventListener('input', () => {
  settings.thresholdDb = Number(ui.rangeThresh.value);
  ui.threshVal.textContent = `${settings.thresholdDb} dB`;
  detector.setThreshold(settings.thresholdDb); saveSettings(settings);
});

ui.btnMark.addEventListener('click', () => {
  episodes.unshift({ id: uid(), start: Date.now(), end: Date.now(), durationS: 0, peakRel: 0, origin: 'manual', note: 'manuel' });
  persistEpisodes();
});
ui.btnClear.addEventListener('click', () => {
  if (!episodes.length || !confirm('Effacer tout le journal des épisodes ?')) return;
  episodes = []; ongoing = null; persistEpisodes();
});
ui.btnCopy.addEventListener('click', async () => {
  if (!episodes.length) return;
  const txt = episodes.slice().reverse()
    .map((e) => `${new Date(e.start).toLocaleString('fr-FR')} — ${e.durationS != null ? formatDuration(e.durationS) : 'en cours'} (${e.origin})`)
    .join('\n');
  try { await navigator.clipboard.writeText(txt); ui.btnCopy.textContent = 'Copié ✓'; setTimeout(() => (ui.btnCopy.textContent = 'Copier'), 1200); }
  catch { alert(txt); }
});

ui.btnExpReport.addEventListener('click', () => { if (lastDiag && lastScopeSpec) exportReport(lastDiag, episodes, lastScopeSpec); else alert('Lance d\'abord une analyse.'); });
ui.btnExpSpectrum.addEventListener('click', () => { if (lastScopeSpec) exportSpectrum(lastScopeSpec, settings.viewRangeHz); else alert('Lance d\'abord une analyse.'); });
ui.btnExpEpisodes.addEventListener('click', () => { if (episodes.length) exportEpisodes(episodes); else alert('Aucun épisode à exporter.'); });
ui.btnExpWav.addEventListener('click', () => { if (lastWav) exportWav(lastWav); });

// scope tap cursor
function onScopePointer(ev: PointerEvent): void {
  cursorFreq = freqAtPointer(ui.scope, ev.clientX, settings.viewRangeHz);
  if (!live) redrawScope();
}
ui.scope.addEventListener('pointerdown', onScopePointer);
ui.scope.addEventListener('pointermove', (ev) => { if (ev.buttons) onScopePointer(ev); });
ui.scope.addEventListener('dblclick', () => { cursorFreq = null; if (!live) redrawScope(); });

window.addEventListener('beforeunload', stopLive);

// init
applySettingsToUi();
renderEpisodes();
setPill(false);
ui.btnExpWav.disabled = true;
if (!micAvailable()) { ui.btnMic.disabled = true; ui.btnMic.title = 'Le micro nécessite HTTPS (ou localhost).'; }
setStatus('idle', 'EN ATTENTE');
