// Sarvam REST proxy. The key stays on the server. Verified against docs.sarvam.ai on 27 Nov 2026:
// STT  POST https://api.sarvam.ai/speech-to-text  (multipart: file, model, mode, language_code, keyterms)
// TTS  POST https://api.sarvam.ai/text-to-speech  (json: text, language_code, model, speaker, pace, ...)
const BASE = process.env.SARVAM_BASE_URL || 'https://api.sarvam.ai';

const envKey = (): string | undefined => {
  const k = process.env.SARVAM_API_KEY?.trim();
  return k && !k.startsWith('your-') ? k : undefined;
};
/** A key pasted into the app's Speech key page, kept only on this server (see store.ts). */
let savedKey: string | undefined;
export const setSavedKey = (k: string | undefined) => {
  savedKey = k?.trim() || undefined;
};
/** The .env key wins; otherwise the key saved through the app. */
export const sarvamKey = (): string | undefined => envKey() ?? savedKey;
export const keySource = (): 'env' | 'saved' | null => (envKey() ? 'env' : savedKey ? 'saved' : null);
export const keyHint = (): string | null => {
  const k = sarvamKey();
  return k ? `…${k.slice(-4)}` : null;
};

/**
 * Hedged request: if the first call has not answered within `hedgeMs`, start an identical second call and
 * take whichever succeeds first; the loser is aborted. Cuts Sarvam's slow tail at the cost of a second
 * call only when the first is already slow. HEDGE_MS=0 disables it.
 */
const HEDGE_MS = Number(process.env.HEDGE_MS ?? 1500);
async function hedged<T>(call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (!HEDGE_MS) return call(AbortSignal.timeout(20000));
  const ctrls = [new AbortController()];
  const run = (c: AbortController) => call(AbortSignal.any([c.signal, AbortSignal.timeout(20000)]));
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let failures = 0;
    let started = 1;
    const done = (winner: AbortController) => (v: T) => {
      if (settled) return;
      settled = true;
      ctrls.filter((c) => c !== winner).forEach((c) => c.abort());
      resolve(v);
    };
    const fail = (e: unknown) => {
      failures++;
      if (!settled && failures >= started && (started === 2 || (e as { status?: number })?.status)) {
        settled = true;
        reject(e);
      }
    };
    run(ctrls[0]).then(done(ctrls[0]), fail);
    setTimeout(() => {
      if (settled) return;
      const c = new AbortController();
      ctrls.push(c);
      started = 2;
      run(c).then(done(c), fail);
    }, HEDGE_MS);
  });
}

export class KeyMissingError extends Error {
  constructor() {
    super('SARVAM_API_KEY is not set');
  }
}

export interface SttResult {
  transcript: string;
  languageCode: string | null;
  requestId: string | null;
  ms: number;
  raw: unknown;
}

export async function sarvamStt(
  audio: Buffer,
  mime: string,
  opts: { languageCode?: string; keyterms?: string[] },
): Promise<SttResult> {
  const key = sarvamKey();
  if (!key) throw new KeyMissingError();
  const ext = mime.includes('wav') ? 'wav' : mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audio)], { type: mime }), `clip.${ext}`);
  form.append('model', process.env.SARVAM_STT_MODEL || 'saaras:v4');
  form.append('mode', 'transcribe'); // standard mode; "verbatim" would keep fillers
  if (opts.languageCode) form.append('language_code', opts.languageCode);
  const terms = (opts.keyterms ?? []).map((t) => t.trim().slice(0, 64)).filter(Boolean).slice(0, 50);
  if (terms.length) form.append('keyterms', JSON.stringify(terms));
  const t0 = performance.now();
  const raw = await hedged(async (signal) => {
    const res = await fetch(`${BASE}/speech-to-text`, { method: 'POST', headers: { 'api-subscription-key': key }, body: form, signal });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const msg = (body?.error as { message?: string })?.message || res.statusText;
      throw Object.assign(new Error(`Sarvam STT ${res.status}: ${msg}`), { status: res.status, raw: body });
    }
    return body;
  });
  const ms = Math.round(performance.now() - t0);
  return {
    transcript: String(raw.transcript ?? ''),
    languageCode: (raw.language_code as string) ?? null,
    requestId: (raw.request_id as string) ?? null,
    ms,
    raw,
  };
}

export async function sarvamTts(text: string, languageCode: string, pace = 1, keyOverride?: string): Promise<Buffer> {
  const key = keyOverride ?? sarvamKey();
  if (!key) throw new KeyMissingError();
  const payload = JSON.stringify({
    text: text.slice(0, 2500),
    language_code: languageCode,
    model: process.env.SARVAM_TTS_MODEL || 'bulbul:v3',
    speaker: process.env.SARVAM_TTS_SPEAKER || 'shubh',
    pace: Math.min(2, Math.max(0.5, pace)),
    speech_sample_rate: 22050,
    output_audio_codec: 'mp3',
  });
  const raw = await hedged(async (signal) => {
    const res = await fetch(`${BASE}/text-to-speech`, {
      method: 'POST',
      headers: { 'api-subscription-key': key, 'content-type': 'application/json' },
      body: payload,
      signal,
    });
    const b = (await res.json().catch(() => ({}))) as { audios?: string[]; error?: { message?: string } };
    if (!res.ok || !b.audios?.length) {
      throw Object.assign(new Error(`Sarvam TTS ${res.status}: ${b.error?.message || 'no audio'}`), { status: res.status });
    }
    return b as { audios: string[] };
  });
  return Buffer.concat(raw.audios.map((a) => Buffer.from(a, 'base64')));
}
