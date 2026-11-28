// Microphone capture: dictation pieces cut at pauses (Silero VAD), and push-to-talk command clips.
import { MicVAD } from '@ricky0123/vad-web';
import { VAD_TUNING } from '../config/keys';
import { encodeWav } from './wav';

export interface CaptureEvents {
  onSpeechStart(): void;
  /** A finished dictation piece, as 16 kHz WAV. endedAt = performance.now() at end of speech. */
  onPiece(wav: Blob, durationMs: number, endedAt: number): void;
  onError(kind: 'denied' | 'unavailable', detail: string): void;
}

export class MicCapture {
  private stream: MediaStream | null = null;
  private vad: MicVAD | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private speechStartedAt = 0;
  private forceTimer: ReturnType<typeof setInterval> | null = null;
  dictating = false;

  constructor(private ev: CaptureEvents) {}

  private async ensureStream(): Promise<MediaStream> {
    if (this.stream && this.stream.getAudioTracks().some((t) => t.readyState === 'live')) return this.stream;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      return this.stream;
    } catch (e) {
      const name = (e as DOMException)?.name;
      const kind = name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable';
      this.ev.onError(kind, String(e));
      throw e;
    }
  }

  private async ensureVad(): Promise<MicVAD> {
    if (this.vad) return this.vad;
    const stream = await this.ensureStream();
    this.vad = await MicVAD.new({
      model: 'v5',
      baseAssetPath: '/vad/',
      onnxWASMBasePath: '/vad/',
      getStream: async () => stream,
      pauseStream: async () => {},
      resumeStream: async () => stream,
      startOnLoad: false,
      submitUserSpeechOnPause: true,
      redemptionMs: VAD_TUNING.redemptionMs,
      minSpeechMs: VAD_TUNING.minSpeechMs,
      preSpeechPadMs: VAD_TUNING.preSpeechPadMs,
      onSpeechStart: () => {
        this.speechStartedAt = performance.now();
        this.ev.onSpeechStart();
      },
      onSpeechEnd: (audio: Float32Array) => {
        this.speechStartedAt = 0;
        // speech actually ended redemptionMs ago; count feedback latency from then
        this.ev.onPiece(encodeWav(audio), Math.round((audio.length / 16000) * 1000), performance.now() - VAD_TUNING.redemptionMs);
      },
      onVADMisfire: () => {
        this.speechStartedAt = 0;
      },
    });
    return this.vad;
  }

  userSpeaking() {
    return this.dictating && this.speechStartedAt > 0;
  }

  /** Start cutting dictation at pauses. */
  async startDictation() {
    const vad = await this.ensureVad();
    void this.warmUp().catch(() => undefined);
    await vad.start();
    this.dictating = true;
    this.forceTimer ??= setInterval(() => {
      if (this.dictating && this.speechStartedAt && performance.now() - this.speechStartedAt > VAD_TUNING.maxPieceMs) {
        // forced cut: pausing submits the current segment, then carry on
        this.speechStartedAt = 0;
        void vad.pause().then(() => { if (this.dictating) return vad.start(); });
      }
    }, 250);
  }

  /** Stop dictation. Any speech in progress is submitted as a final piece. */
  async stopDictation() {
    this.dictating = false;
    if (this.forceTimer) clearInterval(this.forceTimer);
    this.forceTimer = null;
    await this.vad?.pause();
  }

  /** Temporarily pause (e.g. while the tool is speaking) without changing dictating. */
  async pauseVad() {
    await this.vad?.pause();
  }
  async resumeVad() {
    if (this.dictating) await this.vad?.start();
  }

  // ---- command clips: 16 kHz PCM from a tap that keeps the last half-second (pre-roll) ----
  // Recording starts a moment after C goes down; a word spoken at once would be clipped. The tap keeps the
  // most recent PRE_ROLL_MS in memory only (never stored or sent unless C is held) and puts it in front.
  private static PRE_ROLL_MS = 500;
  private tapCtx: AudioContext | null = null;
  private ring: Float32Array[] = [];
  private ringLen = 0;
  private cmd: Float32Array[] | null = null;
  private tapRate = 16000;
  private lastFrameAt = 0;
  /** The tap is only trusted while audio is actually arriving (some machines never start an AudioContext). */
  private tapHealthy() {
    return Boolean(this.tapCtx) && performance.now() - this.lastFrameAt < 1000;
  }

  /**
   * Start the microphone tap early so the first command already has pre-roll. With ifGranted, only when the
   * microphone is already allowed (never prompt for permission over the welcome).
   */
  async warmUp(opts: { ifGranted?: boolean } = {}) {
    if (this.tapCtx) return;
    if (opts.ifGranted) {
      const st = await navigator.permissions?.query({ name: 'microphone' as PermissionName }).catch(() => null);
      if (st?.state !== 'granted') return;
    }
    const stream = await this.ensureStream();
    try {
      const ctx = new AudioContext({ sampleRate: 16000 });
      this.tapRate = ctx.sampleRate;
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(1024, 1, 1);
      const mute = ctx.createGain();
      mute.gain.value = 0;
      const keep = Math.ceil((MicCapture.PRE_ROLL_MS / 1000) * this.tapRate);
      proc.onaudioprocess = (e) => {
        this.lastFrameAt = performance.now();
        const f = new Float32Array(e.inputBuffer.getChannelData(0));
        if (this.cmd) this.cmd.push(f);
        this.ring.push(f);
        this.ringLen += f.length;
        while (this.ring.length > 1 && this.ringLen - this.ring[0].length >= keep) this.ringLen -= this.ring.shift()!.length;
      };
      src.connect(proc);
      proc.connect(mute).connect(ctx.destination); // a processor only runs when connected
      this.tapCtx = ctx;
    } catch {
      this.tapCtx = null; // no tap: commands fall back to MediaRecorder without pre-roll
    }
  }

  /** preRollMs: how much of the buffered audio to put in front (0 when Swarlekh was just speaking). */
  async startCommand(opts: { preRollMs?: number } = {}) {
    await this.warmUp().catch(() => undefined);
    if (this.tapCtx && this.tapCtx.state === 'suspended') {
      // never wait long: on a machine with no working audio output, resume() may not settle
      await Promise.race([this.tapCtx.resume(), new Promise((r) => setTimeout(r, 300))]).catch(() => undefined);
    }
    if (!this.tapHealthy() && this.tapCtx) await new Promise((r) => setTimeout(r, 150)); // first frames after warm-up
    if (this.tapHealthy()) {
      const want = Math.round((Math.min(MicCapture.PRE_ROLL_MS, Math.max(0, opts.preRollMs ?? MicCapture.PRE_ROLL_MS)) / 1000) * this.tapRate);
      // take only the newest `want` samples from the ring
      const take: Float32Array[] = [];
      let got = 0;
      for (let k = this.ring.length - 1; k >= 0 && got < want; k--) {
        const f = this.ring[k];
        const need = want - got;
        take.unshift(f.length <= need ? f : f.subarray(f.length - need));
        got += Math.min(f.length, need);
      }
      this.cmd = take;
      return;
    }
    const stream = await this.ensureStream();
    this.chunks = [];
    const mime = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
    this.recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    this.recorder.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.recorder.start();
  }

  /** Resolves with the command clip, or null if nothing was recorded. */
  async stopCommand(): Promise<Blob | null> {
    if (this.cmd) {
      await new Promise((r) => setTimeout(r, 120)); // let the last buffer of speech arrive
      const parts = this.cmd;
      this.cmd = null;
      const n = parts.reduce((a, b) => a + b.length, 0);
      if (n < this.tapRate * 0.25) return null;
      const all = new Float32Array(n);
      let o = 0;
      for (const p of parts) {
        all.set(p, o);
        o += p.length;
      }
      return encodeWav(all, this.tapRate);
    }
    const r = this.recorder;
    this.recorder = null;
    if (!r || r.state === 'inactive') return null;
    return new Promise((resolve) => {
      r.onstop = () => {
        const b = new Blob(this.chunks, { type: r.mimeType || 'audio/webm' });
        resolve(b.size > 200 ? b : null);
      };
      r.stop();
    });
  }

  async destroy() {
    await this.tapCtx?.close().catch(() => undefined);
    this.tapCtx = null;
    await this.stopDictation();
    await this.vad?.destroy();
    this.vad = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }
}
