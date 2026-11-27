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
  static DEADLINE_MS = 2500;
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
    let url: string | null;
    try {
      // Feedback must not wait on a slow voice: after the deadline this reply uses the browser voice,
      // while the Sarvam audio still lands in the cache for next time.
      const fetching = this.fetchUrl(text, lang, pace);
      fetching.catch(() => undefined);
      url = await Promise.race([fetching, new Promise<null>((r) => setTimeout(() => r(null), SarvamTts.DEADLINE_MS))]);
    } catch {
      url = null;
    }
    if (url === null) {
      if (my !== this.gen) return;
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

/**
 * Plays pre-generated audio for fixed English phrases (scripts/pregen-audio.ts), so help and common
 * replies sound the same and start at once, with or without a key. Anything else goes to `inner`.
 */
export class PrerecordedTts implements TtsProvider {
  get name() {
    return this.inner.name;
  }
  private manifest: Record<string, string> = {};
  private audio: HTMLAudioElement | null = null;
  private finish?: () => void;
  constructor(private inner: TtsProvider) {
    fetch('/audio/phrases/manifest.json')
      .then((r) => (r.ok ? r.json() : {}))
      .then((m) => (this.manifest = m))
      .catch(() => undefined);
  }
  has(text: string) {
    return Boolean(this.manifest[text]);
  }
  async speak(text: string, lang: LanguageCode, pace: number, onStart?: () => void) {
    const file = lang === 'en-IN' && pace === 1 ? this.manifest[text] : undefined;
    if (!file) return this.inner.speak(text, lang, pace, onStart);
    const ok = await new Promise<boolean>((resolve) => {
      const a = new Audio(`/audio/phrases/${file}`);
      this.audio = a;
      this.finish = () => resolve(true);
      a.onplaying = () => onStart?.();
      a.onended = () => resolve(true);
      a.onerror = () => resolve(false);
      a.play().catch(() => resolve(false));
    });
    this.audio = null;
    if (!ok) return this.inner.speak(text, lang, pace, onStart);
  }
  stop() {
    this.inner.stop();
    if (this.audio) {
      this.audio.pause();
      this.audio = null;
      this.finish?.();
    }
  }
}
