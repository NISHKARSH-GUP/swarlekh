// Sarvam REST proxy. The key stays on the server. Verified against docs.sarvam.ai on 27 Nov 2026:
// STT  POST https://api.sarvam.ai/speech-to-text  (multipart: file, model, mode, language_code, keyterms)
// TTS  POST https://api.sarvam.ai/text-to-speech  (json: text, language_code, model, speaker, pace, ...)
const BASE = process.env.SARVAM_BASE_URL || 'https://api.sarvam.ai';

export const sarvamKey = (): string | undefined => {
  const k = process.env.SARVAM_API_KEY?.trim();
  return k && !k.startsWith('your-') ? k : undefined;
};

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
  const res = await fetch(`${BASE}/speech-to-text`, {
    method: 'POST',
    headers: { 'api-subscription-key': key },
    body: form,
    signal: AbortSignal.timeout(20000),
  });
  const ms = Math.round(performance.now() - t0);
  const raw = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg = (raw?.error as { message?: string })?.message || res.statusText;
    throw Object.assign(new Error(`Sarvam STT ${res.status}: ${msg}`), { status: res.status, raw });
  }
  return {
    transcript: String(raw.transcript ?? ''),
    languageCode: (raw.language_code as string) ?? null,
    requestId: (raw.request_id as string) ?? null,
    ms,
    raw,
  };
}

export async function sarvamTts(text: string, languageCode: string, pace = 1): Promise<Buffer> {
  const key = sarvamKey();
  if (!key) throw new KeyMissingError();
  const res = await fetch(`${BASE}/text-to-speech`, {
    method: 'POST',
    headers: { 'api-subscription-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({
      text: text.slice(0, 2500),
      language_code: languageCode,
      model: process.env.SARVAM_TTS_MODEL || 'bulbul:v3',
      speaker: process.env.SARVAM_TTS_SPEAKER || 'shubh',
      pace: Math.min(2, Math.max(0.5, pace)),
      speech_sample_rate: 22050,
      output_audio_codec: 'mp3',
    }),
    signal: AbortSignal.timeout(20000),
  });
  const raw = (await res.json().catch(() => ({}))) as { audios?: string[]; error?: { message?: string } };
  if (!res.ok || !raw.audios?.length) {
    throw Object.assign(new Error(`Sarvam TTS ${res.status}: ${raw.error?.message || 'no audio'}`), { status: res.status });
  }
  return Buffer.concat(raw.audios.map((a) => Buffer.from(a, 'base64')));
}
