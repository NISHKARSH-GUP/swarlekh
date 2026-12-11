// Text-to-speech: Sarvam when the key is set, browser speechSynthesis otherwise, captions always.
import type { LanguageCode } from '../../../shared/types';
import { keyHeaders } from './browser-key';

export interface TtsProvider {
  name: 'sarvam' | 'browser' | 'silent';
  /** Resolves when speech finishes or is stopped. */
  speak(text: string, lang: LanguageCode, pace: number, onStart?: () => void): Promise<void>;
  stop(): void;
  /** Optional: fetch audio for text that will be spoken soon. */
  prefetch?(text: string, lang: LanguageCode): void;
}

/** Reading speeds the student can step through ("faster", "slower"). Screen-reader users often listen at 2x or more. */
export const SPEECH_RATES = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;
export const nextRate = (rate: number, dir: 1 | -1): number => {
  const i = SPEECH_RATES.findIndex((r) => r >= rate - 1e-9);
  const at = i === -1 ? SPEECH_RATES.length - 1 : i;
  return SPEECH_RATES[Math.min(SPEECH_RATES.length - 1, Math.max(0, at + dir))];
};
/** Faster or slower playback with the voice's pitch kept. */
function setRate(a: HTMLAudioElement, rate: number) {
  a.preservesPitch = true;
  a.playbackRate = rate;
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
      setTimeout(done, 1500 + (text.length * 120) / (pace || 1));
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
  speak(text: string, _lang?: LanguageCode, pace = 1, onStart?: () => void) {
    onStart?.();
    return new Promise<void>((resolve) => {
      const t = setTimeout(resolve, (this.msPerChar * text.length) / (pace || 1));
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
  // a sentence ends at . ? ! or । followed by a space or the end: "1.25", "9.8" and "Q.3" are not sentence ends
  const parts: string[] = [];
  const end = /[.?!।]+["”')\]]*(?=\s|$)/g;
  let start = 0;
  for (let m = end.exec(text); m; m = end.exec(text)) {
    parts.push(text.slice(start, m.index + m[0].length).trim());
    start = m.index + m[0].length;
  }
  if (start < text.length) parts.push(text.slice(start).trim());
  if (!parts.some(Boolean)) parts.push(text);
  const out: string[] = [];
  for (const p of parts.filter(Boolean)) {
    const last = out[out.length - 1];
    if (last !== undefined && (last.length < 40 || p.length < 12) && last.length + p.length + 1 <= max) out[out.length - 1] = `${last} ${p}`;
    else out.push(p.length > 2500 ? p.slice(0, 2500) : p);
  }
  return out;
}

/** Which voice language a chunk uses: Latin-script chunks are English prompts, others the answer language. */
export const chunkLang = (chunk: string, lang: LanguageCode): LanguageCode => (/[^\u0000-\u024F\u2000-\u206F]/.test(chunk) ? lang : 'en-IN');
/** Key for a pre-recorded clip: English text as-is, other languages prefixed with their code. */
export const clipKey = (text: string, lang: LanguageCode) => (lang === 'en-IN' ? text : `${lang}|${text}`);

export class SarvamTts implements TtsProvider {
  name = 'sarvam' as const;
  /** If the first sentence is not back by then, this reply uses the browser voice. */
  static DEADLINE_MS = 2500;
  private audio: HTMLAudioElement | null = null;
  private finish?: () => void;
  private cache = new Map<string, Promise<string>>();
  constructor(private fallback: TtsProvider) {}

  /**
   * Fetch (or reuse) the audio for one chunk. Always at Sarvam's normal pace: the student's speed is applied on
   * playback (playbackRate, pitch kept), so cached audio and pre-recorded clips work at any speed for no extra cost.
   */
  private fetchUrl(text: string, lang: LanguageCode, pace = 1): Promise<string> {
    const key = `${lang}|${pace}|${text}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const p = fetch('/api/tts', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...keyHeaders() },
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

  private play(url: string, onStart?: () => void, rate = 1) {
    return new Promise<void>((resolve) => {
      const a = new Audio(url);
      setRate(a, rate);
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
    const langOf = (c: string): LanguageCode => chunkLang(c, lang);
    const urls = chunks.map((c) => this.fetchUrl(c, langOf(c))); // all requested at once
    urls.forEach((u) => u.catch(() => undefined));
    let first: string | null;
    try {
      first = await Promise.race([urls[0], new Promise<null>((r) => setTimeout(() => r(null), SarvamTts.DEADLINE_MS))]);
    } catch {
      first = null;
    }
    if (my !== this.gen) return; // stopped while fetching
    if (first === null) return this.fallback.speak(text, lang, pace, onStart); // never mix voices within a reply
    await this.play(first, onStart, pace);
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
      await this.play(url, undefined, pace);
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
 * Plays pre-generated Sarvam audio (scripts/pregen-audio.ts, scripts/pregen-demo-audio.ts): a whole phrase if it
 * was recorded as one, or a reply stitched from recorded sentences. Anything not recorded goes to `inner`.
 */
export class PrerecordedTts implements TtsProvider {
  get name() {
    return this.inner.name;
  }
  private clips: Record<string, string> = {};
  private audio: HTMLAudioElement | null = null;
  private finish?: () => void;
  private gen = 0;
  constructor(private inner: TtsProvider, manifests = ['/audio/phrases/manifest.json']) {
    for (const url of manifests) {
      const dir = url.slice(0, url.lastIndexOf('/') + 1);
      fetch(url)
        .then((r) => (r.ok ? r.json() : {}))
        .then((m: Record<string, string>) => {
          for (const [k, f] of Object.entries(m)) this.clips[k] = dir + f;
        })
        .catch(() => undefined);
    }
  }
  /** Files for this text, or null if any part is not recorded. */
  private files(text: string, lang: LanguageCode): string[] | null {
    const whole = this.clips[clipKey(text, lang)];
    if (whole) return [whole];
    const parts = speechChunks(text).map((c) => this.clips[clipKey(c, chunkLang(c, lang))]);
    return parts.every(Boolean) ? (parts as string[]) : null;
  }
  has(text: string, lang: LanguageCode = 'en-IN') {
    return this.files(text, lang) !== null;
  }
  prefetch(text: string, lang: LanguageCode) {
    if (!this.has(text, lang)) this.inner.prefetch?.(text, lang);
  }
  private play(src: string, onStart?: () => void, rate = 1) {
    return new Promise<boolean>((resolve) => {
      const a = new Audio(src);
      setRate(a, rate);
      this.audio = a;
      this.finish = () => resolve(true);
      a.onplaying = () => onStart?.();
      a.onended = () => resolve(true);
      a.onerror = () => resolve(false);
      a.play().catch(() => resolve(false));
    });
  }
  async speak(text: string, lang: LanguageCode, pace: number, onStart?: () => void) {
    const files = this.files(text, lang);
    if (!files) return this.inner.speak(text, lang, pace, onStart);
    const my = ++this.gen;
    for (let k = 0; k < files.length; k++) {
      if (my !== this.gen) return;
      const ok = await this.play(files[k], k === 0 ? onStart : undefined, pace);
      if (!ok) {
        if (my === this.gen) await this.inner.speak(speechChunks(text).slice(k).join(' '), lang, pace);
        break;
      }
    }
    this.audio = null;
  }
  stop() {
    this.gen++;
    this.inner.stop();
    if (this.audio) {
      this.audio.pause();
      this.audio = null;
      this.finish?.();
    }
  }
}
