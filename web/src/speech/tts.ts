// Text-to-speech: Sarvam when the key is set, browser speechSynthesis otherwise, captions always.
import type { LanguageCode } from '../../../shared/types';

export interface TtsProvider {
  name: 'sarvam' | 'browser' | 'silent';
  /** Resolves when speech finishes or is stopped. */
  speak(text: string, lang: LanguageCode, pace: number, onStart?: () => void): Promise<void>;
  stop(): void;
  /** Optional: fetch audio for text that will be spoken soon. */
  prefetch?(text: string, lang: LanguageCode): void;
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

/**
 * Split speech into sentence-sized chunks so the first one comes back quickly (about 0.5 s) and plays while
 * the rest are fetched. Very short sentences are joined to the next so the voice keeps its phrasing.
 */
export function speechChunks(text: string, max = 240): string[] {
  const parts = text.match(/[^.?!।]+(?:[.?!।]+["”')\]]*|$)/g)?.map((x) => x.trim()).filter(Boolean) ?? [text];
  const out: string[] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (last !== undefined && (last.length < 40 || p.length < 12) && last.length + p.length + 1 <= max) out[out.length - 1] = `${last} ${p}`;
    else out.push(p.length > 2500 ? p.slice(0, 2500) : p);
  }
  return out;
}

export class SarvamTts implements TtsProvider {
  name = 'sarvam' as const;
  /** If the first sentence is not back by then, this reply uses the browser voice. */
  static DEADLINE_MS = 2500;
  private audio: HTMLAudioElement | null = null;
  private finish?: () => void;
  private cache = new Map<string, Promise<string>>();
  constructor(private fallback: TtsProvider) {}

  /** Fetch (or reuse) the audio for one chunk. Failed fetches are dropped from the cache. */
  private fetchUrl(text: string, lang: LanguageCode, pace: number): Promise<string> {
    const key = `${lang}|${pace}|${text}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const p = fetch('/api/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, language: lang, pace }),
    }).then(async (res) => {
      if (!res.ok) throw new Error(`tts ${res.status}`);
      return URL.createObjectURL(await res.blob());
    });
    p.catch(() => this.cache.delete(key));
    if (this.cache.size > 400) this.cache.clear();
    this.cache.set(key, p);
    return p;
  }

  /** Warm the cache for text that will be spoken soon (intro, questions). */
  prefetch(text: string, lang: LanguageCode, pace = 1) {
    for (const c of speechChunks(text)) this.fetchUrl(c, /[^\u0000-\u024F\u2000-\u206F]/.test(c) ? lang : 'en-IN', pace).catch(() => undefined);
  }

  private play(url: string, onStart?: () => void) {
    return new Promise<void>((resolve) => {
      const a = new Audio(url);
      this.audio = a;
      this.finish = resolve;
      a.onplaying = () => onStart?.();
      a.onended = () => resolve();
      a.onerror = () => resolve();
      a.play().catch(() => resolve());
    });
  }

  private gen = 0;
  async speak(text: string, lang: LanguageCode, pace: number, onStart?: () => void) {
    const my = ++this.gen;
    const chunks = speechChunks(text);
    // each sentence in its own language's voice: English prompts in English, answer text in the answer language
    const langOf = (c: string): LanguageCode => (/[^\u0000-\u024F\u2000-\u206F]/.test(c) ? lang : 'en-IN');
    const urls = chunks.map((c) => this.fetchUrl(c, langOf(c), pace)); // all requested at once
    urls.forEach((u) => u.catch(() => undefined));
    let first: string | null;
    try {
      first = await Promise.race([urls[0], new Promise<null>((r) => setTimeout(() => r(null), SarvamTts.DEADLINE_MS))]);
    } catch {
      first = null;
    }
    if (my !== this.gen) return; // stopped while fetching
    if (first === null) return this.fallback.speak(text, lang, pace, onStart); // never mix voices within a reply
    await this.play(first, onStart);
    for (let k = 1; k < chunks.length; k++) {
      if (my !== this.gen) return;
      let url: string;
      try {
        url = await urls[k];
      } catch {
        if (my !== this.gen) return;
        return this.fallback.speak(chunks.slice(k).join(' '), lang, pace); // finish the rest rather than drop it
      }
      if (my !== this.gen) return;
      await this.play(url);
    }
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
  prefetch(text: string, lang: LanguageCode) {
    if (!(lang === 'en-IN' && this.manifest[text])) (this.inner as { prefetch?: (t: string, l: LanguageCode) => void }).prefetch?.(text, lang);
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
