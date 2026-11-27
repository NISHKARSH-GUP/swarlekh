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

  async startCommand() {
    const stream = await this.ensureStream();
    this.chunks = [];
    const mime = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
    this.recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    this.recorder.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.recorder.start();
  }

  /** Resolves with the command clip, or null if nothing was recorded. */
  stopCommand(): Promise<Blob | null> {
    const r = this.recorder;
    this.recorder = null;
    if (!r || r.state === 'inactive') return Promise.resolve(null);
    return new Promise((resolve) => {
      r.onstop = () => {
        const b = new Blob(this.chunks, { type: r.mimeType || 'audio/webm' });
        resolve(b.size > 200 ? b : null);
      };
      r.stop();
    });
  }

  async destroy() {
    await this.stopDictation();
    await this.vad?.destroy();
    this.vad = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }
}
