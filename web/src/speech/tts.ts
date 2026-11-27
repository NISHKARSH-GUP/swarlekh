// Text-to-speech: Sarvam when the key is set, browser speechSynthesis otherwise, captions always.
import type { LanguageCode } from '../../../shared/types';

export interface TtsProvider {
  name: 'sarvam' | 'browser' | 'silent';
  /** Resolves when speech finishes or is stopped. */
  speak(text: string, lang: LanguageCode, pace: number, onStart?: () => void): Promise<void>;
  stop(): void;
}

export class BrowserTts implements TtsProvider {
  name = 'browser' as const;
  static available() {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }
  speak(text: string, lang: LanguageCode, pace: number, onStart?: () => void) {
    return new Promise<void>((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.onstart = () => onStart?.();
      u.lang = lang;
      u.rate = pace;
      const v = speechSynthesis.getVoices().find((x) => x.lang.replace('_', '-') === lang) ??
        speechSynthesis.getVoices().find((x) => x.lang.startsWith(lang.slice(0, 2)));
      if (v) u.voice = v;
      const done = () => resolve();
      u.onend = done;
      u.onerror = done;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
      // Safety: some browsers never fire onend
      setTimeout(done, 1500 + text.length * 120);
    });
  }
  stop() {
    if (BrowserTts.available()) speechSynthesis.cancel();
  }
}

/** No audio, timed like speech. For headless demo/tests; captions still show. */
export class SilentTts implements TtsProvider {
  name = 'silent' as const;
  private cancel?: () => void;
  constructor(private msPerChar = 0) {}
  speak(text: string, _lang?: LanguageCode, _pace?: number, onStart?: () => void) {
    onStart?.();
    return new Promise<void>((resolve) => {
      const t = setTimeout(resolve, this.msPerChar * text.length);
      this.cancel = () => { clearTimeout(t); resolve(); };
    });
  }
  stop() {
    this.cancel?.();
  }
}

export class SarvamTts implements TtsProvider {
  name = 'sarvam' as const;
  private audio: HTMLAudioElement | null = null;
  private finish?: () => void;
  private cache = new Map<string, string>();
  constructor(private fallback: TtsProvider) {}

  private async fetchUrl(text: string, lang: LanguageCode, pace: number) {
    const key = `${lang}|${pace}|${text}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, language: lang, pace }),
    });
    if (!res.ok) throw new Error(`tts ${res.status}`);
    const url = URL.createObjectURL(await res.blob());
    if (this.cache.size > 200) this.cache.clear();
    this.cache.set(key, url);
    return url;
  }

  private gen = 0;
  async speak(text: string, lang: LanguageCode, pace: number, onStart?: () => void) {
    const my = ++this.gen;
    let url: string;
    try {
      url = await this.fetchUrl(text, lang, pace);
    } catch {
      return this.fallback.speak(text, lang, pace, onStart);
    }
    if (my !== this.gen) return; // stopped while fetching
    await new Promise<void>((resolve) => {
      const a = new Audio(url);
      this.audio = a;
      this.finish = resolve;
      a.onplaying = () => onStart?.();
      a.onended = () => resolve();
      a.onerror = () => resolve();
      a.play().catch(() => resolve());
    });
    this.audio = null;
  }
  stop() {
    this.gen++;
    this.fallback.stop();
    if (this.audio) {
      this.audio.pause();
      this.audio = null;
      this.finish?.();
    }
  }
}
