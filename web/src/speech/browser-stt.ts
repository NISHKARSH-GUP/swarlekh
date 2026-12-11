// Fallback ladder step 2: the browser's own SpeechRecognition, used only when no Sarvam key is set.
// Presence is not trusted: Firefox lacks it, Brave exposes it but never returns text. We judge by behaviour:
// an error (network / not-allowed / service-not-allowed) or 12 s of listening after speech starts with no
// result marks it broken for the session, and the app falls back to typed input.
import type { LanguageCode } from '../../../shared/types';

type Rec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  onspeechstart: (() => void) | null;
};

const Ctor = (): (new () => Rec) | undefined =>
  typeof window === 'undefined'
    ? undefined
    : ((window as unknown as { SpeechRecognition?: new () => Rec }).SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: new () => Rec }).webkitSpeechRecognition);

export class BrowserLiveStt {
  broken: string | null = null;
  private rec: Rec | null = null;
  private wanted = false;
  private gotResult = false;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  onBroken?: (reason: string) => void;

  private lastResultAt = 0;
  /** Our own VAD heard a piece of speech. If the browser returns nothing for it, the engine is not working. */
  heardSpeech() {
    if (this.broken) return;
    const at = performance.now();
    setTimeout(() => {
      if (!this.broken && this.lastResultAt < at - 1000 && (this.wanted || this.rec)) this.fail('no-results');
    }, 8000);
  }

  static exists() {
    return Boolean(Ctor());
  }

  private fail(reason: string) {
    if (this.broken) return;
    this.broken = reason;
    this.stop();
    this.onBroken?.(reason);
  }

  private make(lang: LanguageCode, continuous: boolean) {
    const C = Ctor();
    if (!C) {
      this.fail('unsupported');
      return null;
    }
    const r = new C();
    r.lang = lang;
    r.continuous = continuous;
    r.interimResults = false;
    r.onerror = (e) => {
      if (['network', 'not-allowed', 'service-not-allowed', 'language-not-supported', 'audio-capture'].includes(e.error)) this.fail(e.error);
    };
    r.onspeechstart = () => {
      if (this.gotResult || this.watchdog) return;
      this.watchdog = setTimeout(() => !this.gotResult && this.fail('no-results'), 12000);
    };
    return r;
  }

  /** Continuous dictation: each final result is one piece. */
  start(lang: LanguageCode, onFinal: (text: string) => void) {
    if (this.broken) return false;
    const r = this.make(lang, true);
    if (!r) return false;
    this.rec = r;
    this.wanted = true;
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal && res[0].transcript.trim()) {
          this.gotResult = true;
          this.lastResultAt = performance.now();
          if (this.watchdog) clearTimeout(this.watchdog);
          onFinal(res[0].transcript.trim());
        }
      }
    };
    r.onend = () => {
      // only the current recogniser restarts: one stopped for a spoken reply must not come back beside its successor
      if (this.wanted && !this.broken && this.rec === r) {
        try {
          r.start(); // Chrome ends continuous sessions after silence; keep going while listening is on
        } catch {
          /* already started */
        }
      }
    };
    try {
      r.start();
    } catch {
      this.fail('start-failed');
      return false;
    }
    return true;
  }

  stop() {
    this.wanted = false;
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = null;
    try {
      this.rec?.stop();
    } catch {
      /* ignore */
    }
    this.rec = null;
  }

  /** One command while C is held. Resolves with the final text ('' if none) after release. */
  private cmdText = '';
  private cmdDone: Promise<void> | null = null;
  startCommand(): boolean {
    if (this.broken) return false;
    const r = this.make('en-IN', false);
    if (!r) return false;
    this.cmdText = '';
    r.onresult = (e) => {
      const res = e.results[e.results.length - 1];
      if (res?.isFinal) {
        this.gotResult = true;
        this.lastResultAt = performance.now();
        this.cmdText = res[0].transcript;
      }
    };
    this.cmdDone = new Promise((resolve) => (r.onend = () => resolve()));
    this.rec = r;
    try {
      r.start();
    } catch {
      return false;
    }
    return true;
  }
  async stopCommand(): Promise<string> {
    const r = this.rec;
    this.rec = null;
    try {
      r?.stop();
    } catch {
      /* ignore */
    }
    await Promise.race([this.cmdDone, new Promise((res) => setTimeout(res, 2500))]);
    return this.cmdText.trim();
  }
}
