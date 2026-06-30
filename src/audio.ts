// Audio input: live microphone, optional PCM recording, file decoding.
// All audio stays on the device; nothing is uploaded.

export interface MonoBuffer {
  samples: Float32Array;
  sampleRate: number;
}

export interface LiveMic {
  ctx: AudioContext;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  binHz: number;
  sampleRate: number;
  stop(): void;
}

type AudioCtor = typeof AudioContext;
function getAudioContextCtor(): AudioCtor {
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  const ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!ctor) throw new Error('Web Audio non supporté par ce navigateur.');
  return ctor;
}

export function micAvailable(): boolean {
  return window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
}

/** Open the microphone with all browser DSP off (echo/noise/AGC). Call from a gesture. */
export async function startMic(fftSize = 32768, smoothing = 0.3): Promise<LiveMic> {
  if (!micAvailable()) throw new Error('Micro indisponible : un contexte sécurisé (HTTPS) est requis.');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    video: false,
  });
  const Ctor = getAudioContextCtor();
  const ctx = new Ctor();
  if (ctx.state === 'suspended') await ctx.resume();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = fftSize;
  analyser.smoothingTimeConstant = smoothing;
  source.connect(analyser);
  return {
    ctx, source, analyser,
    binHz: ctx.sampleRate / analyser.fftSize,
    sampleRate: ctx.sampleRate,
    stop() {
      stream.getTracks().forEach((t) => t.stop());
      try { source.disconnect(); analyser.disconnect(); } catch { /* */ }
      ctx.close().catch(() => {});
    },
  };
}

/** Captures mono 16-bit PCM from a live mic for WAV export. Bounded in length. */
export class Recorder {
  private chunks: Int16Array[] = [];
  private node: ScriptProcessorNode | null = null;
  private mute: GainNode | null = null;
  private total = 0;
  private capped = false;
  readonly maxSamples: number;

  constructor(private readonly sampleRate: number, maxSeconds = 240) {
    this.maxSamples = Math.floor(sampleRate * maxSeconds);
  }

  start(ctx: AudioContext, source: AudioNode): void {
    const node = ctx.createScriptProcessor(4096, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    node.onaudioprocess = (e) => {
      if (this.capped) return;
      const input = e.inputBuffer.getChannelData(0);
      const n = input.length;
      const out = new Int16Array(n);
      for (let i = 0; i < n; i++) {
        const s = Math.max(-1, Math.min(1, input[i]));
        out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      this.chunks.push(out);
      this.total += n;
      if (this.total >= this.maxSamples) this.capped = true;
    };
    source.connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);
    this.node = node;
    this.mute = mute;
  }

  stop(): { pcm: Int16Array; sampleRate: number; seconds: number; capped: boolean } {
    try { this.node?.disconnect(); this.mute?.disconnect(); } catch { /* */ }
    if (this.node) this.node.onaudioprocess = null;
    const pcm = new Int16Array(this.total);
    let off = 0;
    for (const c of this.chunks) { pcm.set(c, off); off += c.length; }
    return { pcm, sampleRate: this.sampleRate, seconds: this.total / this.sampleRate, capped: this.capped };
  }

  get seconds(): number { return this.total / this.sampleRate; }
}

/** Decode an uploaded audio file to mono samples. */
export async function decodeFile(file: File): Promise<MonoBuffer> {
  const Ctor = getAudioContextCtor();
  const ctx = new Ctor();
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const ch0 = buf.getChannelData(0);
    let samples = ch0;
    if (buf.numberOfChannels > 1) {
      const ch1 = buf.getChannelData(1);
      samples = new Float32Array(ch0.length);
      for (let i = 0; i < ch0.length; i++) samples[i] = 0.5 * (ch0[i] + ch1[i]);
    }
    return { samples, sampleRate: buf.sampleRate };
  } finally {
    ctx.close().catch(() => {});
  }
}

/** Broadband level (dB) over a frequency band, from one dB spectrum frame. */
export function broadbandLevel(db: Float32Array, binHz: number, fa = 20, fb = 500): number {
  const i0 = Math.max(1, Math.round(fa / binHz));
  const i1 = Math.min(db.length - 1, Math.round(fb / binHz));
  let p = 0, n = 0;
  for (let i = i0; i <= i1; i++) { p += Math.pow(10, db[i] / 10); n++; }
  return 10 * Math.log10(p / Math.max(1, n) + 1e-12);
}
